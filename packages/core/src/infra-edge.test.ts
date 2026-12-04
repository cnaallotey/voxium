import { describe, expect, it } from "vitest";
import { checkArchitecture } from "./check.js";
import { buildGraphFromFiles } from "./graph.js";
import { parseHcl } from "./hcl.js";
import type { Architecture } from "./types.js";

/* Cases an attack on the HCL parser and the infra checks found: Terraform that was misread, missed or wrongly blocked. */

const attrs = (body: string) => {
  const r = parseHcl(`locals {\n${body}}\n`);
  if (!r.ok) throw new Error(`${r.reason} on line ${r.line}`);
  return r.blocks[0].attrs;
};

const findings = (tf: string, checks: unknown[], files: Record<string, string> = {}) => {
  const graph = buildGraphFromFiles({ "infra/main.tf": tf, ...files });
  const arch = {
    version: 1,
    modules: {},
    layers: [],
    exceptions: [],
    rules: [{ id: "INFRA01", type: "infra", checks, description: "d", rationale: "r", severity: "block" }],
  } as unknown as Architecture;
  return checkArchitecture(arch, graph).violations.map((v) => v.id.replace("INFRA01:infra/main.tf->", ""));
};

describe("reading HCL that the parser used to refuse", () => {
  it("reads multi-line for expressions and maps with computed, numeric or non-ASCII keys", () => {
    expect(attrs("x = [\n  for s in var.l : upper(s)\n]\ny = 1\n")).toMatchObject({ x: { t: "expr" }, y: { t: "num", v: 1 } });
    expect(attrs("x = {\n for k, v in m : k => v\n}\ny = 2\n")).toMatchObject({ x: { t: "expr" }, y: { v: 2 } });
    expect(attrs('x = {\n  Name = "x"\n  (var.k) = "y"\n}\nz = 3\n')).toMatchObject({ x: { t: "expr" }, z: { v: 3 } });
    expect(attrs("x = { a = 1, 2 = 3 }\n").x.t).toBe("expr");
    expect(attrs("café = 1\n")).toMatchObject({ café: { v: 1 } });
  });

  it("reads $${ and %%{ as literal text, and keeps __proto__ an attribute", () => {
    expect(attrs('x = "$${a} %%{b}"\n').x).toEqual({ t: "str", v: "${a} %{b}", interp: false });
    expect(Object.getPrototypeOf(attrs("__proto__ = { a = 1 }\n"))).toBe(null);
  });

  it("calls a file nested past its limits unreadable instead of crashing, and reads a file up to the size limit", () => {
    const deep = `x = "${'${"'.repeat(20000)}${'"}'.repeat(20000)}"\n`;
    expect(parseHcl(deep)).toMatchObject({ ok: false });
    expect(parseHcl("a = 1\n".repeat(160_000)).ok).toBe(true);
  });
});

describe("infra checks on Terraform written in other ways", () => {
  it("keeps ids when checks are added, and merges the missing tags of several checks", () => {
    const tf = 'resource "aws_s3_bucket" "b" {\n}\n';
    const one = findings(tf, [{ kind: "require_tags", resources: ["aws_*"], tags: ["owner"] }]);
    const more = findings(tf, [
      { kind: "deny_public" },
      { kind: "require_tags", resources: ["aws_*"], tags: ["owner"] },
      { kind: "require_tags", resources: ["aws_s3_*"], tags: ["env"] },
    ]);
    expect(one).toEqual(["aws_s3_bucket.b:require_tags"]);
    expect(more).toEqual(one);
  });

  it("takes default_tags from a provider in a folder above", () => {
    const provider = 'provider "aws" {\n  default_tags {\n    tags = { owner = "x" }\n  }\n}\n';
    const module = { "infra/modules/x/main.tf": 'resource "aws_s3_bucket" "m" {\n}\n' };
    expect(findings(provider, [{ kind: "require_tags", resources: ["aws_*"], tags: ["owner"] }], module)).toEqual([]);
  });

  it("finds open ingress in default groups, dynamic blocks, attribute lists, concat and inline Azure rules", () => {
    const tf = `resource "aws_default_security_group" "d" {
  ingress {
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = concat(["0.0.0.0/0"], var.extra)
  }
}
resource "aws_security_group" "y" {
  dynamic "ingress" {
    for_each = var.p
    content {
      from_port   = 3306
      to_port     = 3306
      protocol    = "tcp"
      cidr_blocks = ["0.0.0.0/0"]
    }
  }
}
resource "aws_security_group" "z" {
  ingress = [{ from_port = 5432, to_port = 5432, protocol = "tcp", cidr_blocks = ["0.0.0.0/0"] }]
}
resource "aws_security_group_rule" "all" {
  type        = "ingress"
  from_port   = 0
  to_port     = 0
  protocol    = -1
  cidr_blocks = ["::/0"]
}
resource "azurerm_network_security_group" "n" {
  security_rule {
    direction              = "Inbound"
    access                 = "Allow"
    source_address_prefix  = "*"
    destination_port_range = "22"
  }
}
`;
    expect(findings(tf, [{ kind: "deny_open_ingress" }])).toEqual([
      "aws_default_security_group.d:deny_open_ingress:22-22",
      "aws_security_group.y:deny_open_ingress:3306-3306",
      "aws_security_group.z:deny_open_ingress:5432-5432",
      "aws_security_group_rule.all:deny_open_ingress:0-65535",
      "azurerm_network_security_group.n:deny_open_ingress:22-22",
    ]);
  });

  it("lets Google firewalls pass on allowed numeric ports, unknown ports and when disabled", () => {
    const tf = `resource "google_compute_firewall" "web" {
  source_ranges = ["0.0.0.0/0"]
  allow {
    protocol = "tcp"
    ports    = [443]
  }
}
resource "google_compute_firewall" "unknown" {
  source_ranges = ["0.0.0.0/0"]
  allow {
    protocol = "tcp"
    ports    = var.ports
  }
}
resource "google_compute_firewall" "off" {
  disabled      = true
  source_ranges = ["0.0.0.0/0"]
  allow {
    protocol = "tcp"
  }
}
`;
    expect(findings(tf, [{ kind: "deny_open_ingress", ports: [443] }])).toEqual([]);
  });

  it("finds public access through heredoc policies, authenticated-read, string booleans and Google ACL lists", () => {
    const tf = `resource "aws_s3_bucket_policy" "heredoc" {
  policy = <<EOF
{"Statement":[{"Effect":"Allow","Principal":"*","Action":"s3:GetObject","Resource":"\${aws_s3_bucket.b.arn}/*"}]}
EOF
}
resource "aws_s3_bucket_policy" "vpce" {
  policy = jsonencode({ Statement = [{ Effect = "Allow", Principal = "*", Action = "s3:GetObject", Condition = { StringEquals = { "aws:SourceVpce" = "vpce-1" } } }] })
}
resource "aws_s3_bucket_acl" "a" {
  acl = "authenticated-read"
}
resource "aws_db_instance" "d" {
  publicly_accessible = "true"
}
resource "google_storage_bucket_acl" "g" {
  role_entity = ["READER:allUsers"]
}
`;
    expect(findings(tf, [{ kind: "deny_public" }])).toEqual([
      "aws_s3_bucket_policy.heredoc:deny_public",
      "aws_s3_bucket_acl.a:deny_public",
      "aws_db_instance.d:deny_public",
      "google_storage_bucket_acl.g:deny_public",
    ]);
  });
});
