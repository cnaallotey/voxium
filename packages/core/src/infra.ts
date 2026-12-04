import { compileGlobs } from "./glob.js";
import { mapKeys, mapValue, parseHcl, strings, type HclBlock, type HclValue } from "./hcl.js";
import type { ProjectGraph, Rule } from "./types.js";

/*
 * Infrastructure rules: guardrails on the Terraform code of a repository, read without running Terraform. A check can
 * ask that resources carry tags, such as the service that owns them; forbid storage and databases open to the public;
 * forbid firewall rules open to the whole internet, except on ports it lists; and forbid resource types outright. What
 * is only known when Terraform runs, such as a variable, is not guessed: tags set that way are a warning, and other
 * checks pass over it. A Terraform file that cannot be read fails the rule, since what it creates is not known.
 */

export type InfraCheck =
  /** Resources whose type matches `resources` set each of `tags` (labels on Google Cloud), with one of `values` if given. */
  | { kind: "require_tags"; resources: string[]; tags: string[]; values?: Record<string, string[]> }
  /** No bucket, container or database open to the public. */
  | { kind: "deny_public" }
  /** No firewall or security group rule open to the whole internet, except on these ports. */
  | { kind: "deny_open_ingress"; ports?: number[] }
  /** No resource of these types. */
  | { kind: "deny_resources"; resources: string[] };

export type InfraRule = Extract<Rule, { type: "infra" }>;
export const INFRA_CHECK_KINDS = ["require_tags", "deny_public", "deny_open_ingress", "deny_resources"] as const;
/** Limits of a rule, so that a check costs what the rules can afford. */
export const MAX_INFRA_CHECKS = 20;
export const MAX_INFRA_ENTRIES = 50;
/** The most Terraform blocks kept for a repository, and the largest file read. */
const MAX_BLOCKS = 20_000;
export const MAX_TF_BYTES = 1_000_000;

/** A Terraform file of the tree. Not those Terraform downloads into .terraform, nor anything under node_modules. */
export function isInfraPath(p: string): boolean {
  return /\.tf$/i.test(p) && !p.split("/").some((s) => s === "node_modules" || s === ".git" || s === ".terraform");
}

/** A resource or provider block of a Terraform file. */
export interface TfBlock {
  file: string;
  kind: "resource" | "provider";
  /** The resource type, such as aws_s3_bucket, or the provider's name, such as aws. */
  type: string;
  /** The resource's name in the code; for a provider, its alias or "". */
  name: string;
  line: number;
  block: HclBlock;
}

export interface TerraformGraph {
  blocks: TfBlock[];
  /** Terraform files that could not be read, with why. */
  unparsed: Array<{ file: string; reason: string }>;
  /** Terraform files of the tree whose contents were not fetched. */
  unread: string[];
}

/** The resource and provider blocks of every Terraform file in `input`, and the Terraform files of `paths` not in it. */
export function terraformOf(input: Record<string, string>, paths: Iterable<string> | null): { terraform?: TerraformGraph } {
  const files = Object.keys(input).filter(isInfraPath).sort();
  const unread = paths ? [...paths].filter((p) => isInfraPath(p) && !Object.hasOwn(input, p)).sort().slice(0, 200) : [];
  if (!files.length && !unread.length) return {};
  const blocks: TfBlock[] = [];
  const unparsed: TerraformGraph["unparsed"] = [];
  for (const file of files) {
    const text = input[file];
    if (text.length > MAX_TF_BYTES) {
      unparsed.push({ file, reason: "is too large to read" });
      continue;
    }
    const parsed = parseHcl(text);
    if (!parsed.ok) {
      unparsed.push({ file, reason: `${parsed.reason} on line ${parsed.line}` });
      continue;
    }
    for (const b of parsed.blocks) {
      if (blocks.length >= MAX_BLOCKS) break;
      if (b.type === "resource" && b.labels.length === 2) blocks.push({ file, kind: "resource", type: b.labels[0], name: b.labels[1], line: b.line, block: b });
      else if (b.type === "provider" && b.labels.length === 1) {
        const alias = b.attrs.alias;
        blocks.push({ file, kind: "provider", type: b.labels[0], name: alias?.t === "str" ? alias.v : "", line: b.line, block: b });
      }
    }
  }
  return { terraform: { blocks, unparsed, unread } };
}

export interface InfraFinding {
  key: string;
  severity?: "warn";
  file: string;
  line?: number;
  message: string;
  fix: string;
}

const dir = (file: string) => (file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "");
const at = (b: TfBlock) => `${b.type}.${b.name}`;
const str = (v: HclValue | undefined) => (v?.t === "str" && !v.interp ? v.v : undefined);
const bool = (v: HclValue | undefined) => (v?.t === "bool" ? v.v : v?.t === "str" && !v.interp && /^(?:true|false)$/.test(v.v) ? v.v === "true" : undefined);
const num = (v: HclValue | undefined) => (v?.t === "num" ? v.v : v?.t === "str" && !v.interp && /^\d+$/.test(v.v) ? Number(v.v) : undefined);
const lineOf = (b: TfBlock, attr: string) => b.block.attrLines[attr] ?? b.line;

/** Every string anywhere in a value: in lists, maps and calls. */
function allStrings(v: HclValue | undefined, out: string[] = []): string[] {
  if (!v || out.length > 2000) return out;
  if (v.t === "str") out.push(v.v);
  else if (v.t === "list") v.items.forEach((x) => allStrings(x, out));
  else if (v.t === "map") v.entries.forEach((e) => allStrings(e.value, out));
  else if (v.t === "call") v.args.forEach((x) => allStrings(x, out));
  return out;
}

/** Every string in a block: its attributes and those of the blocks in it. */
function blockStrings(b: HclBlock, out: string[] = []): string[] {
  for (const v of Object.values(b.attrs)) allStrings(v, out);
  for (const inner of b.blocks) blockStrings(inner, out);
  return out;
}

const PUBLIC_ACLS = new Set(["public-read", "public-read-write", "authenticated-read"]);
const ALL_USERS = new Set(["allUsers", "allAuthenticatedUsers"]);
const ANYWHERE = new Set(["0.0.0.0/0", "::/0", "*", "Internet", "Any", "any"]);

/**
 * Whether a policy, as JSON text or as jsonencode of a map, allows anyone: a statement with Effect Allow, Principal "*"
 * and no Condition, which usually limits it to a VPC, an account or a source.
 */
function policyIsPublic(v: HclValue | undefined): boolean {
  let doc: unknown;
  if (v?.t === "str") {
    // Interpolations, such as an ARN, are only known when Terraform runs; inside a JSON string they do not change its shape.
    const text = v.interp ? v.v.replace(/[$%]\{[^{}"]*\}/g, "x") : v.v;
    try {
      doc = JSON.parse(text);
    } catch {
      return false;
    }
  } else if (v?.t === "call" && v.name === "jsonencode" && v.args.length === 1) doc = toPlain(v.args[0]);
  else return false;
  const statements = (doc as { Statement?: unknown })?.Statement;
  const list = Array.isArray(statements) ? statements : statements ? [statements] : [];
  return list.some((s) => {
    if (!s || typeof s !== "object") return false;
    const st = s as Record<string, unknown>;
    if (st.Effect !== "Allow" || st.Condition !== undefined) return false;
    const p = st.Principal;
    const anyone = (x: unknown) => x === "*" || (Array.isArray(x) && x.includes("*"));
    return anyone(p) || (!!p && typeof p === "object" && anyone((p as Record<string, unknown>).AWS));
  });
}

/** A literal value as plain data; what is only known when Terraform runs becomes undefined. */
function toPlain(v: HclValue): unknown {
  switch (v.t) {
    case "str":
      return v.interp ? undefined : v.v;
    case "num":
    case "bool":
      return v.v;
    case "null":
      return null;
    case "list":
      return v.items.map(toPlain);
    case "map":
      return Object.fromEntries(v.entries.map((e) => [e.key, toPlain(e.value)]));
    default:
      return undefined;
  }
}

/** Why a resource is open to the public, or null. */
function publicReason(b: TfBlock): { attr: string; why: string } | null {
  const a = b.block.attrs;
  switch (b.type) {
    case "aws_s3_bucket":
    case "aws_s3_bucket_acl": {
      const acl = str(a.acl);
      if (acl && PUBLIC_ACLS.has(acl)) return { attr: "acl", why: `its acl is ${acl}` };
      if (blockStrings(b.block).some((s) => s.includes("acs.amazonaws.com/groups/global/AllUsers") || s.includes("acs.amazonaws.com/groups/global/AuthenticatedUsers"))) {
        return { attr: "acl", why: "it grants access to all users" };
      }
      return null;
    }
    case "aws_s3_bucket_public_access_block":
    case "aws_s3_account_public_access_block": {
      const off = ["block_public_acls", "block_public_policy", "ignore_public_acls", "restrict_public_buckets"].filter((k) => bool(a[k]) === false);
      return off.length ? { attr: off[0], why: `it turns off ${off.join(", ")}` } : null;
    }
    case "aws_s3_bucket_policy":
    case "aws_s3_access_point":
    case "aws_sqs_queue_policy":
    case "aws_sns_topic_policy":
      return policyIsPublic(a.policy) ? { attr: "policy", why: "its policy allows any principal (\"*\")" } : null;
    case "aws_db_instance":
    case "aws_rds_cluster_instance":
    case "aws_redshift_cluster":
      return bool(a.publicly_accessible) ? { attr: "publicly_accessible", why: "it is publicly accessible" } : null;
    case "google_storage_bucket_iam_member":
    case "google_storage_bucket_iam_binding":
    case "google_cloud_run_service_iam_member":
    case "google_cloud_run_v2_service_iam_member":
    case "google_cloudfunctions_function_iam_member": {
      const who = [...strings(a.member), ...strings(a.members)].find((m) => ALL_USERS.has(m));
      return who ? { attr: a.member ? "member" : "members", why: `it grants a role to ${who}` } : null;
    }
    case "google_storage_bucket_acl":
    case "google_storage_default_object_acl":
    case "google_storage_object_acl": {
      const entry = strings(a.role_entity).find((e) => ALL_USERS.has(e.slice(e.indexOf(":") + 1)));
      return entry ? { attr: "role_entity", why: `it grants ${entry}` } : null;
    }
    case "google_storage_bucket_access_control":
    case "google_storage_object_access_control":
    case "google_storage_default_object_access_control": {
      const entity = str(a.entity);
      return entity && ALL_USERS.has(entity) ? { attr: "entity", why: `it grants access to ${entity}` } : null;
    }
    case "google_sql_database_instance":
      return blockStrings(b.block).includes("0.0.0.0/0") ? { attr: "settings", why: "it lets 0.0.0.0/0 connect" } : null;
    case "azurerm_storage_container": {
      const type = str(a.container_access_type);
      return type === "blob" || type === "container" ? { attr: "container_access_type", why: `its access type is ${type}` } : null;
    }
    case "azurerm_storage_account":
      if (bool(a.allow_nested_items_to_be_public) === true) return { attr: "allow_nested_items_to_be_public", why: "it allows public containers" };
      if (bool(a.allow_blob_public_access) === true) return { attr: "allow_blob_public_access", why: "it allows public blobs" };
      return null;
    default:
      return null;
  }
}

/** A protocol as text: Terraform takes -1 as a number or a string. */
const protocolOf = (v: HclValue | undefined) => (v?.t === "num" ? String(v.v) : str(v)?.toLowerCase());

/** The ingress rules written inside a resource: as blocks, as dynamic blocks and as a list of maps in an attribute. */
function inlineRules(b: HclBlock, name: string): Array<Record<string, HclValue | undefined>> {
  const out: Array<Record<string, HclValue | undefined>> = [];
  for (const inner of b.blocks) {
    if (inner.type === name) out.push(inner.attrs);
    // dynamic "ingress" { content { ... } }: what the content says literally still counts.
    else if (inner.type === "dynamic" && inner.labels[0] === name) for (const c of inner.blocks) if (c.type === "content") out.push(c.attrs);
  }
  const listed = b.attrs[name];
  if (listed?.t === "list") for (const item of listed.items) if (item.t === "map") out.push(Object.fromEntries(item.entries.map((e) => [e.key, e.value])));
  return out;
}

/** A port range open to anyone, as [from, to], for each part of a resource that opens one. Unknown ports are passed over. */
function openIngress(b: TfBlock): Array<{ attr: string; from: number; to: number }> {
  const a = b.block.attrs;
  const out: Array<{ attr: string; from: number; to: number }> = [];
  // Through lists and calls too, so concat(["0.0.0.0/0"], var.extra) counts.
  const anywhere = (...vals: Array<HclValue | undefined>) => vals.some((v) => allStrings(v).some((s) => ANYWHERE.has(s)));
  const range = (from: HclValue | undefined, to: HclValue | undefined, protocol?: HclValue) => {
    const p = protocolOf(protocol);
    if (p === "-1" || p === "all") return [0, 65535] as const;
    const f = num(from);
    const t = num(to);
    if (f === undefined || t === undefined) return null;
    return f <= t ? ([f, t] as const) : ([t, f] as const);
  };
  /** Port specs such as 443, "443" or "8000-8080", or null when one of them is only known when Terraform runs. */
  const portRanges = (v: HclValue | undefined): Array<[number, number]> | null => {
    const items = v?.t === "list" ? v.items : v ? [v] : [];
    const ranges: Array<[number, number]> = [];
    for (const item of items) {
      if (item.t === "num") ranges.push([item.v, item.v]);
      else if (item.t === "str" && !item.interp && item.v === "*") ranges.push([0, 65535]);
      else {
        const m = item.t === "str" && !item.interp ? /^(\d+)(?:-(\d+))?$/.exec(item.v.trim()) : null;
        if (!m) return null;
        ranges.push([Number(m[1]), Number(m[2] ?? m[1])]);
      }
    }
    return ranges;
  };
  const awsRules = (attr: string, rules: Array<Record<string, HclValue | undefined>>) => {
    for (const r of rules) {
      if (!anywhere(r.cidr_blocks, r.ipv6_cidr_blocks)) continue;
      const found = range(r.from_port, r.to_port, r.protocol);
      if (found) out.push({ attr, from: found[0], to: found[1] });
    }
  };
  const azureRule = (attr: string, r: Record<string, HclValue | undefined>) => {
    if (str(r.direction)?.toLowerCase() !== "inbound" || str(r.access)?.toLowerCase() !== "allow" || !anywhere(r.source_address_prefix, r.source_address_prefixes)) return;
    const ports = [...(portRanges(r.destination_port_range) ?? []), ...(portRanges(r.destination_port_ranges) ?? [])];
    for (const [from, to] of ports) out.push({ attr, from, to });
  };
  switch (b.type) {
    case "aws_security_group":
    case "aws_default_security_group":
      awsRules("ingress", inlineRules(b.block, "ingress"));
      break;
    case "aws_security_group_rule":
      if (str(a.type) === "ingress") awsRules("cidr_blocks", [a]);
      break;
    case "aws_vpc_security_group_ingress_rule":
      if (anywhere(a.cidr_ipv4, a.cidr_ipv6)) {
        const r = range(a.from_port, a.to_port, a.ip_protocol);
        if (r) out.push({ attr: a.cidr_ipv4 ? "cidr_ipv4" : "cidr_ipv6", from: r[0], to: r[1] });
      }
      break;
    case "google_compute_firewall": {
      const direction = str(a.direction) ?? "INGRESS";
      if (direction !== "INGRESS" || bool(a.disabled) === true || !anywhere(a.source_ranges)) break;
      for (const allow of b.block.blocks.filter((x) => x.type === "allow")) {
        const p = protocolOf(allow.attrs.protocol);
        if (p !== undefined && p !== "all" && p !== "tcp" && p !== "udp" && p !== "sctp") continue;
        if (allow.attrs.ports === undefined) {
          out.push({ attr: "source_ranges", from: 0, to: 65535 });
          continue;
        }
        for (const [from, to] of portRanges(allow.attrs.ports) ?? []) out.push({ attr: "source_ranges", from, to });
      }
      break;
    }
    case "azurerm_network_security_rule":
      azureRule("source_address_prefix", a);
      break;
    case "azurerm_network_security_group":
      for (const r of inlineRules(b.block, "security_rule")) azureRule("security_rule", r);
      break;
  }
  return out;
}

/** The tag keys the providers of a folder add to every resource of theirs: aws default_tags. */
function defaultTags(blocks: TfBlock[]): Map<string, { keys: string[]; complete: boolean }> {
  const out = new Map<string, { keys: string[]; complete: boolean }>();
  for (const b of blocks) {
    if (b.kind !== "provider" || b.type !== "aws") continue;
    const inner = b.block.blocks.find((x) => x.type === "default_tags");
    if (!inner) continue;
    const found = mapKeys(inner.attrs.tags);
    const key = `${dir(b.file)}\0aws`;
    const was = out.get(key);
    // Several aws providers in one folder: a resource may use any of them, so only keys they all add count.
    out.set(key, was ? { keys: was.keys.filter((k) => found.keys.includes(k)), complete: was.complete && found.complete } : found);
  }
  return out;
}

/** The default tags of the nearest folder, at or above a file's, with a provider of that name. */
function providerDefaults(defaults: Map<string, { keys: string[]; complete: boolean }>, file: string, provider: string): { keys: string[]; complete: boolean } {
  for (let d = dir(file); ; d = dir(d)) {
    const found = defaults.get(`${d}\0${provider}`);
    if (found) return found;
    if (!d) return { keys: [], complete: true };
  }
}

/** What breaks an infra rule. */
export function infraFindings(rule: InfraRule, graph: ProjectGraph, ignored: (f: string) => boolean): InfraFinding[] {
  const tf = graph.terraform;
  if (!tf) return [];
  const inScope = compileGlobs(rule.files?.length ? rule.files : ["**"]);
  const scoped = (f: string) => !ignored(f) && inScope(f);
  const blocks = tf.blocks.filter((b) => scoped(b.file));
  const resources = blocks.filter((b) => b.kind === "resource");
  const out: InfraFinding[] = [];
  const seen = new Set<string>();
  const add = (f: InfraFinding) => {
    if (seen.has(f.key)) return;
    seen.add(f.key);
    out.push(f);
  };

  // Ids never hold the position of a check, so adding or moving a check keeps the ids of what is already found.
  // Missing tags of several require_tags checks are one finding a resource.
  const missingTags = new Map<string, { b: TfBlock; attr: string; missing: Set<string>; unsure: boolean; provider: string }>();
  rule.checks.forEach((check) => {
    const tag = check.kind;
    if (check.kind === "require_tags") {
      const applies = compileGlobs(check.resources);
      const defaults = defaultTags(blocks);
      for (const b of resources) {
        if (!applies(b.type)) continue;
        const attr = b.type.startsWith("google_") ? "labels" : "tags";
        const own = mapKeys(b.block.attrs[attr]);
        const given = b.block.attrs[attr] === undefined ? { keys: [], complete: true } : own;
        const provider = b.type.split("_")[0];
        const fromProvider = providerDefaults(defaults, b.file, provider);
        const keys = new Set([...given.keys, ...fromProvider.keys]);
        const missing = check.tags.filter((t) => !keys.has(t));
        if (missing.length) {
          const unsure = !given.complete || !fromProvider.complete;
          const key = `${b.file}->${at(b)}:${tag}`;
          const was = missingTags.get(key);
          if (was) {
            missing.forEach((m) => was.missing.add(m));
            was.unsure &&= unsure;
          } else missingTags.set(key, { b, attr, missing: new Set(missing), unsure, provider });
          continue;
        }
        for (const [name, allowed] of Object.entries(check.values ?? {})) {
          const value = str(mapValue(b.block.attrs[attr], name));
          if (value === undefined || allowed.includes(value)) continue;
          add({
            key: `${b.file}->${at(b)}:${tag}:${name}`,
            file: b.file,
            line: lineOf(b, attr),
            message: `${b.file}: ${at(b)} has the ${attr === "labels" ? "label" : "tag"} ${name} = "${value}", which is not one of ${allowed.join(", ")}.`,
            fix: `Set ${name} to one of ${allowed.join(", ")}.`,
          });
        }
      }
    } else if (check.kind === "deny_public") {
      for (const b of resources) {
        const why = publicReason(b);
        if (!why) continue;
        add({
          key: `${b.file}->${at(b)}:${tag}`,
          file: b.file,
          line: lineOf(b, why.attr),
          message: `${b.file}: ${at(b)} is open to the public: ${why.why}.`,
          fix: `Keep ${at(b)} private and serve its contents through something that checks who asks, such as signed URLs or a CDN with its own access control. If it must be public, record an exception with its owner and reason.`,
        });
      }
    } else if (check.kind === "deny_open_ingress") {
      const ports = new Set(check.ports ?? []);
      for (const b of resources) {
        for (const open of openIngress(b)) {
          if (open.from === open.to && ports.has(open.from)) continue;
          const what = open.from === open.to ? `port ${open.from}` : open.from === 0 && open.to === 65535 ? "every port" : `ports ${open.from} to ${open.to}`;
          add({
            key: `${b.file}->${at(b)}:${tag}:${open.from}-${open.to}`,
            file: b.file,
            line: lineOf(b, open.attr),
            message: `${b.file}: ${at(b)} opens ${what} to the whole internet.`,
            fix: ports.size
              ? `Limit it to the addresses that need it, or open only ${[...ports].sort((x, y) => x - y).join(", ")}.`
              : `Limit it to the addresses that need it, such as a load balancer's security group or the office VPN's range.`,
          });
        }
      }
    } else if (check.kind === "deny_resources") {
      const denied = compileGlobs(check.resources);
      for (const b of resources) {
        if (!denied(b.type)) continue;
        add({
          key: `${b.file}->${at(b)}:${tag}`,
          file: b.file,
          line: b.line,
          message: `${b.file}: ${at(b)} is a ${b.type}, which rule ${rule.id} does not allow here.`,
          fix: `Use what the team provides instead of a ${b.type}, or ask a Team Leader to change rule ${rule.id}.`,
        });
      }
    }
  });

  for (const [key, { b, attr, missing: set, unsure, provider }] of missingTags) {
    const missing = [...set];
    add({
      key,
      file: b.file,
      line: lineOf(b, attr),
      ...(unsure ? { severity: "warn" as const } : {}),
      message: unsure
        ? `${b.file}: ${at(b)} sets its ${attr} in a way that is only known when Terraform runs, so Voxium cannot tell whether it has ${missing.join(", ")}.`
        : `${b.file}: ${at(b)} has no ${attr === "labels" ? "label" : "tag"} ${missing.join(", ")}.`,
      fix: unsure
        ? `Write ${missing.join(", ")} into the ${attr} of ${at(b)} as literal keys, for example with merge(var.${attr}, { ${missing[0]} = "..." }).`
        : `Add ${missing.map((m) => `${m} = "..."`).join(", ")} to the ${attr} of ${at(b)}${attr === "tags" && provider === "aws" ? ", or to default_tags in the aws provider" : ""}.`,
    });
  }

  for (const u of tf.unparsed) {
    if (!scoped(u.file)) continue;
    add({ key: `unread:${u.file}`, file: u.file, message: `${u.file} ${u.reason}, so what it creates is not checked.`, fix: `Fix the Terraform in ${u.file}, or add it to "ignore" if it is not used.` });
  }
  for (const file of tf.unread) {
    if (!scoped(file)) continue;
    add({ key: `unread:${file}`, file, message: `${file} could not be fetched, so what it creates is not checked.`, fix: `Make ${file} smaller than ${MAX_TF_BYTES / 1_000_000} MB, or split it.` });
  }
  return out;
}

/** The checks of an infra rule, in words, for agents and for summaries of changes. */
export function describeInfraCheck(check: InfraCheck): string {
  switch (check.kind) {
    case "require_tags":
      return `${check.resources.join(", ")} resources set the tags ${check.tags.join(", ")}${check.values ? ` (${Object.entries(check.values).map(([k, v]) => `${k}: ${v.join(" or ")}`).join("; ")})` : ""}`;
    case "deny_public":
      return "no bucket, container or database is open to the public";
    case "deny_open_ingress":
      return `no firewall rule is open to the whole internet${check.ports?.length ? ` except on ports ${check.ports.join(", ")}` : ""}`;
    case "deny_resources":
      return `no ${check.resources.join(", ")} resources`;
  }
}
