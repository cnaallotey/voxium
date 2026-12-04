import { describe, expect, it } from "vitest";
import { describeRuleChanges } from "./changes.js";
import { checkArchitecture } from "./check.js";
import { renderAgentRules } from "./generate.js";
import { buildGraphFromFiles } from "./graph.js";
import { mapKeys, parseHcl } from "./hcl.js";
import { isInfraPath } from "./infra.js";
import { orgRuleErrors } from "./org.js";
import { validateArchitecture } from "./schema.js";
import type { Architecture, Rule } from "./types.js";

describe("reading HCL", () => {
  it("reads blocks, labels, attributes and nested blocks", () => {
    const r = parseHcl(`
# a comment
resource "aws_s3_bucket" "logs" {
  bucket = "acme-logs" // another
  force_destroy = true
  count = 2
  tags = {
    service = "billing"
    "team"  = "money"
  }
  /* a block
     comment */
  lifecycle {
    prevent_destroy = false
  }
}
provider "aws" {
  region = var.region
  default_tags {
    tags = merge(local.tags, { owner = "ops" })
  }
}
`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const [bucket, provider] = r.blocks;
    expect(bucket).toMatchObject({ type: "resource", labels: ["aws_s3_bucket", "logs"], line: 3 });
    expect(bucket.attrs.bucket).toEqual({ t: "str", v: "acme-logs", interp: false });
    expect(bucket.attrs.force_destroy).toEqual({ t: "bool", v: true });
    expect(bucket.attrs.count).toEqual({ t: "num", v: 2 });
    expect(mapKeys(bucket.attrs.tags)).toEqual({ keys: ["service", "team"], complete: true });
    expect(bucket.attrLines.tags).toBe(7);
    expect(bucket.blocks[0]).toMatchObject({ type: "lifecycle", attrs: { prevent_destroy: { t: "bool", v: false } } });
    expect(provider.attrs.region.t).toBe("expr");
    expect(mapKeys(provider.blocks[0].attrs.tags)).toEqual({ keys: ["owner"], complete: false });
  });

  it("reads strings with templates, heredocs, lists over lines and expressions", () => {
    const r = parseHcl(`
locals {
  name   = "\${var.env}-logs"
  esc    = "a \\"quoted\\" $\${not} word"
  list   = [
    "a",
    "b",
  ]
  cond   = var.x ? "a" : "b"
  each   = [for s in var.list : upper(s)]
  idx    = var.map["k"]
  neg    = -1
  policy = <<EOT
{"Statement": []}
EOT
  after  = "still read"
}
`);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const a = r.blocks[0].attrs;
    expect(a.name).toEqual({ t: "str", v: "${var.env}-logs", interp: true });
    expect(a.esc).toMatchObject({ t: "str", interp: false });
    expect(a.list).toEqual({ t: "list", items: [{ t: "str", v: "a", interp: false }, { t: "str", v: "b", interp: false }] });
    expect(a.cond.t).toBe("expr");
    expect(a.each.t).toBe("expr");
    expect(a.idx.t).toBe("expr");
    expect(a.neg).toEqual({ t: "num", v: -1 });
    expect(a.policy).toEqual({ t: "str", v: '{"Statement": []}\n', interp: false });
    expect(a.after).toMatchObject({ v: "still read" });
  });

  it("says why a file cannot be read, and on what line", () => {
    expect(parseHcl('resource "a" "b" {\n  x = "never ends\n}')).toMatchObject({ ok: false, line: 2 });
    expect(parseHcl('resource "a" "b" {\n  x = 1\n')).toMatchObject({ ok: false, reason: "ends inside a block" });
    expect(parseHcl("}\n")).toMatchObject({ ok: false, reason: "has a } that closes nothing", line: 1 });
    expect(parseHcl("x = <<EOT\nno end\n")).toMatchObject({ ok: false });
    expect(parseHcl("/* open")).toMatchObject({ ok: false, reason: "ends inside a comment" });
    // Deep nesting stops, rather than running out of stack.
    expect(parseHcl(`x = ${"[".repeat(5000)}${"]".repeat(5000)}`)).toMatchObject({ ok: false });
    expect(parseHcl("a {".repeat(200) + "}".repeat(200))).toMatchObject({ ok: false, reason: "nests blocks too deep" });
  });
});

const rule = (checks: unknown[], extra: Record<string, unknown> = {}): Rule => ({ id: "INFRA01", type: "infra", checks, description: "d", rationale: "r", severity: "block", ...extra }) as Rule;
const arch = (r: Rule): Architecture => ({ version: 1, modules: { app: { paths: ["src/**"] } }, layers: ["app"], rules: [r], exceptions: [] });
const check = (r: Rule, files: Record<string, string>, paths?: string[]) => checkArchitecture(arch(r), buildGraphFromFiles(files, paths ? { paths } : {})).violations.filter((v) => v.ruleId === r.id);

describe("infra rules", () => {
  it("knows Terraform files, but not those Terraform downloads", () => {
    expect(isInfraPath("infra/main.tf")).toBe(true);
    expect(isInfraPath("infra/.terraform/modules/x/main.tf")).toBe(false);
    expect(isInfraPath("infra/vars.tfvars")).toBe(false);
  });

  it("requires tags, from the resource or the aws provider's default tags", () => {
    const r = rule([{ kind: "require_tags", resources: ["aws_*", "google_storage_bucket"], tags: ["service", "team"], values: { service: ["billing", "orders"] } }]);
    const found = check(r, {
      "infra/main.tf": `
resource "aws_s3_bucket" "ok" {
  tags = { service = "billing", team = "money" }
}
resource "aws_s3_bucket" "none" {
  bucket = "x"
}
resource "aws_sqs_queue" "half" {
  tags = { service = "orders" }
}
resource "aws_s3_bucket" "wrong" {
  tags = { service = "payments", team = "money" }
}
resource "aws_s3_bucket" "unknown" {
  tags = var.tags
}
resource "google_storage_bucket" "g" {
  labels = { service = "billing" }
}
resource "azurerm_resource_group" "rg" {}
`,
      "infra/other/main.tf": `
provider "aws" {
  default_tags {
    tags = { team = "ops" }
  }
}
resource "aws_s3_bucket" "defaults" {
  tags = { service = "orders" }
}
`,
    });
    const byKey = Object.fromEntries(found.map((v) => [v.id.replace("INFRA01:", ""), v]));
    expect(Object.keys(byKey).sort()).toEqual([
      "infra/main.tf->aws_s3_bucket.none:require_tags",
      "infra/main.tf->aws_s3_bucket.unknown:require_tags",
      "infra/main.tf->aws_s3_bucket.wrong:require_tags:service",
      "infra/main.tf->aws_sqs_queue.half:require_tags",
      "infra/main.tf->google_storage_bucket.g:require_tags",
    ]);
    expect(byKey["infra/main.tf->aws_s3_bucket.none:require_tags"]).toMatchObject({ severity: "block", line: 5 });
    expect(byKey["infra/main.tf->aws_s3_bucket.none:require_tags"].message).toContain("has no tag service, team");
    expect(byKey["infra/main.tf->aws_s3_bucket.unknown:require_tags"]).toMatchObject({ severity: "warn" });
    expect(byKey["infra/main.tf->aws_s3_bucket.wrong:require_tags:service"].message).toContain('service = "payments"');
    expect(byKey["infra/main.tf->google_storage_bucket.g:require_tags"].message).toContain("has no label team");
  });

  it("finds storage and databases open to the public", () => {
    const r = rule([{ kind: "deny_public" }]);
    const found = check(r, {
      "main.tf": `
resource "aws_s3_bucket_acl" "a" {
  acl = "public-read"
}
resource "aws_s3_bucket_acl" "private" {
  acl = "private"
}
resource "aws_s3_bucket_public_access_block" "b" {
  block_public_acls   = true
  block_public_policy = false
}
resource "aws_s3_bucket_policy" "c" {
  policy = jsonencode({
    Statement = [{ Effect = "Allow", Principal = "*", Action = "s3:GetObject" }]
  })
}
resource "aws_s3_bucket_policy" "deny_insecure" {
  policy = jsonencode({
    Statement = [{ Effect = "Deny", Principal = "*", Action = "s3:*" }]
  })
}
resource "aws_s3_bucket_policy" "text" {
  policy = <<POLICY
{"Statement": [{"Effect": "Allow", "Principal": {"AWS": "*"}, "Action": "s3:GetObject"}]}
POLICY
}
resource "aws_db_instance" "d" {
  publicly_accessible = true
}
resource "google_storage_bucket_iam_member" "e" {
  member = "allUsers"
}
resource "azurerm_storage_container" "f" {
  container_access_type = "blob"
}
`,
    });
    expect(found.map((v) => v.id.replace("INFRA01:main.tf->", "")).sort()).toEqual([
      "aws_db_instance.d:deny_public",
      "aws_s3_bucket_acl.a:deny_public",
      "aws_s3_bucket_policy.c:deny_public",
      "aws_s3_bucket_policy.text:deny_public",
      "aws_s3_bucket_public_access_block.b:deny_public",
      "azurerm_storage_container.f:deny_public",
      "google_storage_bucket_iam_member.e:deny_public",
    ]);
    expect(found.find((v) => v.id.includes("public_access_block"))).toMatchObject({ line: 10, message: expect.stringContaining("turns off block_public_policy") });
  });

  it("finds rules open to the whole internet, except on the ports it allows", () => {
    const r = rule([{ kind: "deny_open_ingress", ports: [443] }]);
    const found = check(r, {
      "net.tf": `
resource "aws_security_group" "web" {
  ingress {
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = ["10.0.0.0/8"]
  }
}
resource "aws_security_group_rule" "all" {
  type        = "ingress"
  from_port   = 0
  to_port     = 0
  protocol    = "-1"
  cidr_blocks = ["0.0.0.0/0"]
}
resource "google_compute_firewall" "ssh" {
  source_ranges = ["0.0.0.0/0"]
  allow {
    protocol = "tcp"
    ports    = ["22", "8000-8080"]
  }
}
`,
    });
    const messages = found.map((v) => v.message);
    expect(found.map((v) => v.id.replace("INFRA01:net.tf->", "")).sort()).toEqual([
      "aws_security_group.web:deny_open_ingress:22-22",
      "aws_security_group_rule.all:deny_open_ingress:0-65535",
      "google_compute_firewall.ssh:deny_open_ingress:22-22",
      "google_compute_firewall.ssh:deny_open_ingress:8000-8080",
    ]);
    expect(messages).toContain("net.tf: aws_security_group_rule.all opens every port to the whole internet.");
  });

  it("forbids resource types, only in the files it is about, and fails on Terraform it cannot read", () => {
    const r = rule([{ kind: "deny_resources", resources: ["aws_iam_user", "aws_iam_access_key"] }], { files: ["infra/**"] });
    const found = check(
      r,
      {
        "infra/iam.tf": 'resource "aws_iam_user" "bot" {\n  name = "bot"\n}\n',
        "sandbox/iam.tf": 'resource "aws_iam_user" "play" {}\n',
        "infra/broken.tf": 'resource "x" "y" {\n',
      },
      ["infra/iam.tf", "sandbox/iam.tf", "infra/broken.tf", "infra/huge.tf"],
    );
    expect(found.map((v) => v.id).sort()).toEqual([
      "INFRA01:infra/iam.tf->aws_iam_user.bot:deny_resources",
      "INFRA01:unread:infra/broken.tf",
      "INFRA01:unread:infra/huge.tf",
    ]);
    expect(found.find((v) => v.file === "infra/broken.tf")!.message).toContain("ends inside a block");
  });

  it("honours ignore and exceptions, like any rule", () => {
    const r = rule([{ kind: "deny_public" }]);
    const files = { "infra/a.tf": 'resource "aws_db_instance" "d" {\n  publicly_accessible = true\n}\n' };
    const a = { ...arch(r), exceptions: [{ rule: "INFRA01", file: "infra/a.tf", owner: "ana", reason: "demo database", expires: "2099-01-01" }] };
    expect(checkArchitecture(a, buildGraphFromFiles(files)).violations.find((v) => v.ruleId === "INFRA01")?.excepted).toBe(true);
    expect(checkArchitecture({ ...arch(r), ignore: ["infra/**"] }, buildGraphFromFiles(files)).violations.filter((v) => v.ruleId === "INFRA01")).toEqual([]);
  });

  it("validates the rule, and may be an organization rule", () => {
    const errors = (checks: unknown[], extra = {}) => validateArchitecture(arch(rule(checks, extra))).errors.join("\n");
    expect(errors([{ kind: "require_tags", resources: ["aws_*"], tags: ["service"], values: { service: ["a"] } }, { kind: "deny_public" }, { kind: "deny_open_ingress", ports: [80, 443] }, { kind: "deny_resources", resources: ["aws_iam_user"] }])).toBe("");
    expect(errors([])).toMatch(/needs 1 to 20 checks/);
    expect(errors([{ kind: "nope" }])).toMatch(/has the kind "nope"/);
    expect(errors([{ kind: "deny_public", extra: 1 }])).toMatch(/does not take extra/);
    expect(errors([{ kind: "require_tags", resources: ["aws_*"], tags: [] }])).toMatch(/tags is a list/);
    expect(errors([{ kind: "require_tags", resources: ["a b"], tags: ["x"] }])).toMatch(/resources is a list/);
    expect(errors([{ kind: "require_tags", resources: ["aws_*"], tags: ["x"], values: { y: ["1"] } }])).toMatch(/values names the tag y/);
    expect(errors([{ kind: "deny_open_ingress", ports: [70000] }])).toMatch(/ports is a list/);
    expect(errors([{ kind: "deny_public" }], { files: [] })).toMatch(/files is a list/);
    const org = { ...rule([{ kind: "deny_public" }]), id: "ORG-NO-PUBLIC" };
    expect(orgRuleErrors([org])).toEqual([]);
  });

  it("tells agents the guardrails and says what a change does to them", () => {
    const r = rule([{ kind: "require_tags", resources: ["aws_*"], tags: ["service"] }, { kind: "deny_open_ingress", ports: [443] }], { files: ["infra/**"] });
    expect(renderAgentRules(arch(r))).toContain("### Infrastructure (Terraform)\n* INFRA01 in infra/**: aws_* resources set the tags service; no firewall rule is open to the whole internet except on ports 443.");
    const ARCH = "voxium/architecture.json";
    const before = arch(rule([{ kind: "deny_public" }]));
    const lines = describeRuleChanges({ [ARCH]: JSON.stringify(before) }, { [ARCH]: JSON.stringify(arch(r)) }, [ARCH]).join("\n");
    expect(lines).toContain("INFRA01");
  });
});
