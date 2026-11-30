import { parse as parseYaml } from "yaml";
import { PROTECTED_FILES, type ProtectedContents } from "./protect.js";

/*
 * Contracts: API and message definitions other services depend on (OpenAPI, protobuf, JSON Schema). A repository lists
 * them in voxium/architecture.json, from the base branch, so a change cannot drop one to slip past. A pull request that
 * changes a listed contract in a way that can break the services using it needs approval of that exact commit, like a
 * change to the rules. Additive changes pass.
 *
 * What counts as breaking is judged from the people who use the contract: for an API, its clients; for a message or a
 * JSON Schema, the code that reads it. Anything Voxium cannot read or cannot compare counts as breaking, never as a pass.
 */

export type ContractKind = "openapi" | "protobuf" | "jsonschema";
export const CONTRACT_KINDS: readonly ContractKind[] = ["openapi", "protobuf", "jsonschema"];

export interface ContractDef {
  /** Repo relative path of the contract file. */
  path: string;
  /** What the file is. Without it, a .proto file is protobuf, and a JSON or YAML file is OpenAPI when it says so, else JSON Schema. */
  kind?: ContractKind;
  /** The module that serves or owns the contract. */
  owner?: string;
  /**
   * Who depends on it: names in words, or services of the organization's system map with the repository they live in.
   * Shown to the approver.
   */
  consumers?: Array<string | ContractConsumer>;
  /** Set on a contract taken from the organization's system map, with the version it came from. */
  system?: { version: number };
}

export type Channel = "http" | "grpc" | "event";
export const CHANNELS: readonly Channel[] = ["http", "grpc", "event"];

/** A service of the system map that uses a contract. */
export interface ContractConsumer {
  service: string;
  /** The repository the service lives in, "owner/name". */
  repo?: string;
  channel?: Channel;
}

export const MAX_CONSUMERS = 20;

/** A consumer as one line for people: "billing (acme/billing) over grpc". */
export function consumerName(c: string | ContractConsumer): string {
  if (typeof c === "string") return c;
  return `${c.service}${c.repo ? ` (${c.repo})` : ""}${c.channel ? ` over ${c.channel}` : ""}`;
}

/** A service name: a letter or digit, then letters, digits, ".", "_" or "-", up to 64 characters. */
export const serviceNameOk = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v);

/** A repository as GitHub or GitLab names it: "owner/name", or a GitLab group path, at most 200 characters. */
export const repoNameOk = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 200 && /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+){1,9}$/.test(v) && !v.split("/").some((p) => p === "." || p === "..");

export const MAX_CONTRACTS = 20;
/** A contract larger than this is not read, and so a change to it counts as breaking. */
export const MAX_CONTRACT_BYTES = 1_000_000;
const MAX_REASONS = 50;
/** Schema nodes compared per contract, so a deep or self-referencing schema cannot make a check run long. */
const MAX_WORK = 200_000;
const MAX_DEPTH = 24;

/** What is left to spend on one comparison, and the pairs of named schemas already compared. */
interface Work {
  left: number;
  seen: Set<string>;
}

export interface ContractDiff {
  /** Changes that can break someone who uses the contract. Approval is needed when there is any. */
  breaking: string[];
  /** Changes that only add. */
  additive: string[];
}

export const CONTRACT_LABEL = " (breaking contract change)";
export const contractLabel = (path: string) => `${path}${CONTRACT_LABEL}`;
export const isContractLabel = (label: string) => label.endsWith(CONTRACT_LABEL);
export const contractPathOf = (label: string) => label.slice(0, -CONTRACT_LABEL.length);

/**
 * What stands for a contract file that exists but cannot be read as text: larger than MAX_CONTRACT_BYTES, a directory, a
 * link out of the repository. Followed by the file's blob hash, so that two versions are the same only when the hash is.
 * Any change to such a file counts as breaking.
 */
export const CONTRACT_UNREADABLE = "\u0000voxium:unreadable:";

/** One line of printable text, of at most max characters. */
export const plainLine = (v: unknown, max: number): v is string => typeof v === "string" && !!v.trim() && v.length <= max && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);

/** A repo relative file path: no leading "/", no "\\", no empty, "." or ".." parts, and not a file the rules protect already. */
export function contractPathOk(p: unknown): p is string {
  return plainLine(p, 300) && !p.includes("\\") && !(PROTECTED_FILES as readonly string[]).includes(p) && p.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/**
 * The contracts a set of rules lists, those with a path that is safe to read. Rules that do not parse list none: they
 * fail the check on their own.
 */
export function contractsOf(archText: string | null | undefined): ContractDef[] {
  if (!archText) return [];
  try {
    const list = (JSON.parse(archText) as { contracts?: unknown } | null)?.contracts;
    if (!Array.isArray(list)) return [];
    return list.filter((c): c is ContractDef => !!c && typeof c === "object" && contractPathOk((c as ContractDef).path)).slice(0, MAX_CONTRACTS);
  } catch {
    return [];
  }
}

/**
 * Contracts a change really alters in a breaking way, as approval labels. A file counts as changed when it differs from
 * the point the change branched from and from the current base, as protected files do, and is judged against the point
 * it branched from, which is what its author changed.
 */
export function findContractChanges(defs: readonly ContractDef[], base: ProtectedContents, mergeBase: ProtectedContents, head: ProtectedContents): string[] {
  const get = (c: ProtectedContents, p: string) => c[p] ?? null;
  const out: string[] = [];
  for (const def of defs) {
    const h = get(head, def.path);
    if (h === get(mergeBase, def.path) || h === get(base, def.path)) continue;
    if (diffContract(def, get(mergeBase, def.path), h).breaking.length) out.push(contractLabel(def.path));
  }
  return out;
}

/** What changed in a contract between two versions of its file. Null means the file does not exist. */
export function diffContract(def: ContractDef, before: string | null, after: string | null): ContractDiff {
  const out: ContractDiff = { breaking: [], additive: [] };
  if (before === after) return out;
  if (after === null) return { breaking: ["Removes the contract file."], additive: [] };
  if (before === null) return { breaking: [], additive: ["Adds the contract file."] };
  if (after.startsWith(CONTRACT_UNREADABLE) || before.startsWith(CONTRACT_UNREADABLE)) {
    return { breaking: [`Is larger than ${MAX_CONTRACT_BYTES} bytes or is not a plain file, so it cannot be compared and counts as breaking.`], additive: [] };
  }
  try {
    const kind = def.kind ?? guessKind(def.path, after);
    const work: Work = { left: MAX_WORK, seen: new Set() };
    if (kind === "protobuf") diffProto(parseProto(before), parseProto(after), out);
    else {
      const a = readDocument(before);
      const b = readDocument(after);
      if (kind === "openapi") diffOpenApi(a, b, out, work);
      else compareSchema(new Refs(a), new Refs(b), a, b, "consume", "the schema", out, work, 0);
    }
  } catch (err) {
    return { breaking: [`Cannot be compared, so it counts as breaking: ${clean((err as Error).message)}`], additive: [] };
  }
  return { breaking: uniq(out.breaking).slice(0, MAX_REASONS), additive: uniq(out.additive).slice(0, MAX_REASONS) };
}

function guessKind(path: string, text: string): ContractKind {
  if (/\.proto$/i.test(path)) return "protobuf";
  const doc = readDocument(text);
  return doc && typeof doc === "object" && ("openapi" in doc || "swagger" in doc) ? "openapi" : "jsonschema";
}

/** A JSON or YAML document. YAML aliases are capped, so a small file cannot expand into a huge one. */
function readDocument(text: string): unknown {
  if (text.length > MAX_CONTRACT_BYTES) throw new Error(`the file is larger than ${MAX_CONTRACT_BYTES} characters`);
  const t = text.replace(/^\uFEFF/, "");
  if (/^\s*[{[]/.test(t)) return JSON.parse(t);
  return parseYaml(t, { maxAliasCount: 50, uniqueKeys: true, prettyErrors: false });
}

/** One line of plain text from a name in a contract, which anyone can write. */
const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);
const uniq = (list: string[]) => [...new Set(list)];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const keys = (v: unknown) => (isObj(v) ? Object.keys(v) : []);

// ---------------------------------------------------------------------------------------------------------------------
// OpenAPI and JSON Schema

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

/** Follows local $refs ("#/components/schemas/X", "#/definitions/X"). Other refs cannot be followed, so they are opaque. */
class Refs {
  constructor(private readonly doc: unknown) {}
  resolve(node: unknown): unknown {
    let n = node;
    for (let i = 0; i < 32 && isObj(n) && typeof n.$ref === "string"; i++) {
      const ref = n.$ref;
      if (!ref.startsWith("#/")) throw new Error(`a reference outside the file (${clean(ref)}) cannot be followed`);
      n = ref
        .slice(2)
        .split("/")
        .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"))
        .reduce<unknown>((at, p) => (isObj(at) || Array.isArray(at) ? (at as Record<string, unknown>)[p] : undefined), this.doc);
      if (n === undefined) throw new Error(`the reference ${clean(ref)} points nowhere`);
    }
    return n;
  }
}

interface Operation {
  label: string;
  params: Map<string, { name: string; required: boolean; schema: unknown }>;
  body: { required: boolean; media: Map<string, unknown> } | null;
  responses: Map<string, Map<string, unknown>>;
  security: unknown;
}

/** Operations of an OpenAPI 2 or 3 document, keyed by method and path with parameter names left out. */
function operations(doc: unknown, refs: Refs, work: Work): Map<string, Operation> {
  if (!isObj(doc) || !(typeof doc.openapi === "string" || typeof doc.swagger === "string")) throw new Error("it is not an OpenAPI document");
  const v2 = typeof doc.swagger === "string";
  const out = new Map<string, Operation>();
  const paths = isObj(doc.paths) ? doc.paths : {};
  for (const [path, rawItem] of Object.entries(paths)) {
    const item = refs.resolve(rawItem);
    if (!isObj(item)) continue;
    for (const method of METHODS) {
      const op = refs.resolve(item[method]);
      if (!isObj(op)) continue;
      if (--work.left < 0) throw new Error("it has too many operations to compare");
      const key = `${method.toUpperCase()} ${path.replace(/\{[^}]*\}/g, "{}")}`;
      const params = new Map<string, { name: string; required: boolean; schema: unknown }>();
      let body: Operation["body"] = null;
      for (const raw of [...(Array.isArray(item.parameters) ? item.parameters : []), ...(Array.isArray(op.parameters) ? op.parameters : [])]) {
        const p = refs.resolve(raw);
        if (!isObj(p) || typeof p.name !== "string" || typeof p.in !== "string") continue;
        if (v2 && p.in === "body") {
          body = { required: p.required === true, media: new Map([["*", p.schema]]) };
          continue;
        }
        const name = p.in === "header" ? p.name.toLowerCase() : p.name;
        params.set(`${p.in}:${name}`, { name: `${p.in} parameter ${p.name}`, required: p.required === true || p.in === "path", schema: v2 ? p : p.schema });
      }
      if (!v2) {
        const rb = refs.resolve(op.requestBody);
        if (isObj(rb)) body = { required: rb.required === true, media: new Map(Object.entries(isObj(rb.content) ? rb.content : {}).map(([t, m]) => [t, isObj(m) ? m.schema : undefined])) };
      }
      const responses = new Map<string, Map<string, unknown>>();
      for (const [code, rawResp] of Object.entries(isObj(op.responses) ? op.responses : {})) {
        const r = refs.resolve(rawResp);
        if (!isObj(r)) continue;
        responses.set(code, v2 ? new Map([["*", r.schema]]) : new Map(Object.entries(isObj(r.content) ? r.content : {}).map(([t, m]) => [t, isObj(m) ? m.schema : undefined])));
      }
      out.set(key, { label: `${method.toUpperCase()} ${path}`, params, body, responses, security: op.security ?? doc.security ?? null });
    }
  }
  return out;
}

function diffOpenApi(a: unknown, b: unknown, out: ContractDiff, work: Work) {
  const ra = new Refs(a);
  const rb = new Refs(b);
  const before = operations(a, ra, work);
  const after = operations(b, rb, work);
  for (const [key, op] of before) {
    const next = after.get(key);
    if (!next) {
      out.breaking.push(`Removes ${clean(op.label)}.`);
      continue;
    }
    const at = clean(next.label);
    for (const [k, p] of next.params) {
      const was = op.params.get(k);
      if (!was && p.required) out.breaking.push(`${at}: adds the required ${clean(p.name)}.`);
      else if (!was) out.additive.push(`${at}: adds the optional ${clean(p.name)}.`);
      else {
        if (p.required && !was.required) out.breaking.push(`${at}: makes the ${clean(p.name)} required.`);
        compareSchema(ra, rb, was.schema, p.schema, "send", `${at}, ${clean(p.name)}`, out, work, 0);
      }
    }
    for (const [k, p] of op.params) if (!next.params.has(k)) out.additive.push(`${at}: stops reading the ${clean(p.name)}.`);
    if (next.body) {
      if (!op.body && next.body.required) out.breaking.push(`${at}: now requires a request body.`);
      else if (op.body) {
        if (next.body.required && !op.body.required) out.breaking.push(`${at}: makes the request body required.`);
        for (const [type, schema] of op.body.media) {
          if (!next.body.media.has(type)) out.breaking.push(`${at}: no longer accepts a ${clean(type)} request body.`);
          else compareSchema(ra, rb, schema, next.body.media.get(type), "send", `${at}, request body`, out, work, 0);
        }
      }
    }
    for (const [code, media] of op.responses) {
      const nextMedia = next.responses.get(code);
      if (!nextMedia) {
        if (/^2/.test(code) || code === "default") out.breaking.push(`${at}: no longer returns ${clean(code)}.`);
        else out.additive.push(`${at}: no longer documents ${clean(code)}.`);
        continue;
      }
      for (const [type, schema] of media) {
        if (!nextMedia.has(type)) out.breaking.push(`${at}: response ${clean(code)} no longer comes as ${clean(type)}.`);
        else compareSchema(ra, rb, schema, nextMedia.get(type), "consume", `${at}, response ${clean(code)}`, out, work, 0);
      }
    }
    for (const code of next.responses.keys()) if (!op.responses.has(code)) out.additive.push(`${at}: documents response ${clean(code)}.`);
    if (JSON.stringify(op.security) !== JSON.stringify(next.security) && next.security !== null) {
      out.breaking.push(`${at}: changes what it requires to be authorized.`);
    }
  }
  for (const [key, op] of after) if (!before.has(key)) out.additive.push(`Adds ${clean(op.label)}.`);
}

const typesOf = (s: Record<string, unknown>): string[] => {
  const t = s.type;
  const list = Array.isArray(t) ? t.filter((x): x is string => typeof x === "string") : typeof t === "string" ? [t] : [];
  if (s.nullable === true && !list.includes("null")) list.push("null");
  return list.sort();
};

/**
 * Compares two schemas from the side of someone who sends values ("send": a client calling the API, so the schema may
 * only accept more) or who receives them ("consume": a client reading a response, or code reading a message, so the
 * schema may only promise more).
 */
function compareSchema(ra: Refs, rb: Refs, rawA: unknown, rawB: unknown, side: "send" | "consume", at: string, out: ContractDiff, work: Work, depth: number) {
  if (--work.left < 0) throw new Error("its schemas are too large or too deep to compare");
  if (depth > MAX_DEPTH) return;
  if (isObj(rawA) && isObj(rawB) && typeof rawA.$ref === "string" && typeof rawB.$ref === "string") {
    // A named schema is compared once per side: schemas that refer to themselves would otherwise be walked again and again.
    const key = `${side}\u0000${rawA.$ref}\u0000${rawB.$ref}`;
    if (work.seen.has(key)) return;
    work.seen.add(key);
  }
  const a = ra.resolve(rawA);
  const b = rb.resolve(rawB);
  if (a === undefined && b === undefined) return;
  if (!isObj(a) || !isObj(b)) {
    if (a === undefined) out.additive.push(`${at}: now has a schema.`);
    else if (b === undefined) (side === "consume" ? out.breaking : out.additive).push(`${at}: no longer has a schema.`);
    else if (JSON.stringify(a) !== JSON.stringify(b)) out.breaking.push(`${at}: the schema changed in a way Voxium cannot compare.`);
    return;
  }
  for (const k of ["oneOf", "anyOf", "allOf", "not"]) {
    if (k in a || k in b) {
      if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) out.breaking.push(`${at}: changes a ${k} schema, which Voxium cannot tell is safe.`);
    }
  }
  const ta = typesOf(a);
  const tb = typesOf(b);
  if (ta.join() !== tb.join() && ta.length && tb.length) {
    const widened = side === "send" ? ta.every((t) => tb.includes(t) || (t === "integer" && tb.includes("number"))) : tb.every((t) => ta.includes(t) || (t === "integer" && ta.includes("number")));
    if (widened) out.additive.push(`${at}: allows ${clean(tb.join(" or "))} where it allowed ${clean(ta.join(" or "))}.`);
    else out.breaking.push(`${at}: changes the type from ${clean(ta.join(" or "))} to ${clean(tb.join(" or "))}.`);
  }
  if (a.format !== b.format && (a.format !== undefined || b.format !== undefined)) {
    if (a.format === undefined && side === "consume") out.additive.push(`${at}: now names a format.`);
    else out.breaking.push(`${at}: changes the format from ${clean(String(a.format ?? "none"))} to ${clean(String(b.format ?? "none"))}.`);
  }
  if (Array.isArray(a.enum) || Array.isArray(b.enum)) {
    const ea = Array.isArray(a.enum) ? a.enum.map((x) => JSON.stringify(x)) : null;
    const eb = Array.isArray(b.enum) ? b.enum.map((x) => JSON.stringify(x)) : null;
    if (side === "send" && eb && (!ea || ea.some((x) => !eb.includes(x)))) out.breaking.push(`${at}: accepts fewer values than before.`);
    if (side === "consume" && eb && ea && eb.some((x) => !ea.includes(x))) out.breaking.push(`${at}: can return values it did not before (${clean(eb.filter((x) => !ea.includes(x)).join(", "))}).`);
    if (side === "consume" && ea && !eb) out.breaking.push(`${at}: no longer limits its values.`);
  }
  if (side === "send") {
    const tighter = (k: string, smaller: boolean) =>
      typeof b[k] === "number" && (typeof a[k] !== "number" || (smaller ? (b[k] as number) < (a[k] as number) : (b[k] as number) > (a[k] as number)));
    for (const [k, smaller] of [["maxLength", true], ["maximum", true], ["maxItems", true], ["minLength", false], ["minimum", false], ["minItems", false]] as const) {
      if (tighter(k, smaller)) out.breaking.push(`${at}: tightens ${k} to ${b[k]}.`);
    }
    if (typeof b.pattern === "string" && b.pattern !== a.pattern) out.breaking.push(`${at}: changes the pattern values must match.`);
  }
  const reqA = new Set(Array.isArray(a.required) ? a.required.filter((x): x is string => typeof x === "string") : []);
  const reqB = new Set(Array.isArray(b.required) ? b.required.filter((x): x is string => typeof x === "string") : []);
  const propsA = isObj(a.properties) ? a.properties : {};
  const propsB = isObj(b.properties) ? b.properties : {};
  for (const name of keys(propsA)) {
    const where = `${at}, field ${clean(name)}`;
    if (!(name in propsB)) {
      if (side === "consume") out.breaking.push(`${where}: removed.`);
      else out.additive.push(`${where}: no longer read.`);
      continue;
    }
    if (side === "consume" && reqA.has(name) && !reqB.has(name)) out.breaking.push(`${where}: no longer always present.`);
    compareSchema(ra, rb, propsA[name], propsB[name], side, where, out, work, depth + 1);
  }
  for (const name of keys(propsB)) {
    if (name in propsA) continue;
    if (side === "send" && reqB.has(name)) out.breaking.push(`${at}, field ${clean(name)}: added as required.`);
    else out.additive.push(`${at}, field ${clean(name)}: added.`);
  }
  if (side === "send") for (const name of reqB) if (!reqA.has(name) && name in propsA) out.breaking.push(`${at}, field ${clean(name)}: now required.`);
  if (side === "send" && b.additionalProperties === false && a.additionalProperties !== false) out.breaking.push(`${at}: no longer accepts fields it does not list.`);
  if (a.items !== undefined || b.items !== undefined) compareSchema(ra, rb, a.items, b.items, side, `${at}, items`, out, work, depth + 1);
}

// ---------------------------------------------------------------------------------------------------------------------
// Protobuf

interface ProtoField {
  name: string;
  type: string;
  label: string;
  oneof: string;
}
interface ProtoFile {
  pkg: string;
  messages: Map<string, Map<number, ProtoField>>;
  enums: Map<string, Map<number, string>>;
  services: Map<string, Map<string, string>>;
}

type Tok = { t: "id" | "num" | "str" | "sym"; v: string };

function tokenizeProto(text: string): Tok[] {
  if (text.length > MAX_CONTRACT_BYTES) throw new Error(`the file is larger than ${MAX_CONTRACT_BYTES} characters`);
  const out: Tok[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) i++;
    else if (text.startsWith("//", i)) {
      const e = text.indexOf("\n", i);
      i = e < 0 ? text.length : e;
    } else if (text.startsWith("/*", i)) {
      const e = text.indexOf("*/", i + 2);
      if (e < 0) throw new Error("a comment is not closed");
      i = e + 2;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      if (j >= text.length) throw new Error("a string is not closed");
      out.push({ t: "str", v: text.slice(i + 1, j) });
      i = j + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(text.slice(i, i + 512))!;
      out.push({ t: "id", v: m[0] });
      i += m[0].length;
    } else if (/[0-9]/.test(c) || (c === "-" && /[0-9]/.test(text[i + 1] ?? ""))) {
      const m = /^-?(?:0[xX][0-9a-fA-F]+|[0-9]+(?:\.[0-9]*)?(?:[eE][+-]?[0-9]+)?)/.exec(text.slice(i, i + 64))!;
      out.push({ t: "num", v: m[0] });
      i += m[0].length;
    } else if (c === "." && /[A-Za-z_]/.test(text[i + 1] ?? "")) {
      const m = /^\.[A-Za-z_][A-Za-z0-9_.]*/.exec(text.slice(i, i + 512))!;
      out.push({ t: "id", v: m[0] });
      i += m[0].length;
    } else if ("{}[]()<>=;,:".includes(c)) {
      out.push({ t: "sym", v: c });
      i++;
    } else throw new Error(`unexpected character ${JSON.stringify(c)}`);
    if (out.length > 400_000) throw new Error("the file has too many tokens");
  }
  return out;
}

/** A protobuf file as far as compatibility goes. A form it does not know (extend, group) makes the file unreadable. */
function parseProto(text: string): ProtoFile {
  const toks = tokenizeProto(text);
  const file: ProtoFile = { pkg: "", messages: new Map(), enums: new Map(), services: new Map() };
  let i = 0;
  const peek = () => toks[i];
  const next = () => {
    const t = toks[i++];
    if (!t) throw new Error("the file ends too early");
    return t;
  };
  const expect = (v: string) => {
    const t = next();
    if (t.v !== v) throw new Error(`expected "${v}" but found "${clean(t.v)}"`);
  };
  const skipStatement = () => {
    let depth = 0;
    while (i < toks.length) {
      const t = next();
      if (t.v === "{" || t.v === "[" || t.v === "(") depth++;
      else if (t.v === "}" || t.v === "]" || t.v === ")") depth--;
      else if (t.v === ";" && depth <= 0) return;
      if (depth < 0) throw new Error("brackets do not match");
    }
  };
  const skipOptions = () => {
    if (peek()?.v !== "[") return;
    let depth = 0;
    do {
      const t = next();
      if (t.v === "[") depth++;
      else if (t.v === "]") depth--;
    } while (depth > 0);
  };
  const num = (t: Tok) => {
    if (t.t !== "num") throw new Error(`expected a number but found "${clean(t.v)}"`);
    const n = Number(t.v);
    if (!Number.isInteger(n)) throw new Error("a field number is not a whole number");
    return n;
  };
  const field = (label: string, type: string, oneof: string, fields: Map<number, ProtoField>) => {
    const name = next();
    if (name.t !== "id") throw new Error("a field has no name");
    expect("=");
    const n = num(next());
    skipOptions();
    expect(";");
    if (fields.has(n)) throw new Error(`field number ${n} is used twice`);
    fields.set(n, { name: name.v, type, label, oneof });
  };
  const message = (scope: string) => {
    const name = next();
    const full = scope ? `${scope}.${name.v}` : name.v;
    const fields = new Map<number, ProtoField>();
    file.messages.set(full, fields);
    expect("{");
    body(full, fields, "");
  };
  const body = (full: string, fields: Map<number, ProtoField>, oneof: string) => {
    for (;;) {
      const t = next();
      if (t.v === "}") return;
      if (t.v === ";") continue;
      if (t.v === "message") message(full);
      else if (t.v === "enum") enumDef(full);
      else if (t.v === "option" || t.v === "reserved" || t.v === "extensions") skipStatement();
      else if (t.v === "oneof") {
        const name = next();
        expect("{");
        body(full, fields, name.v);
      } else if (t.v === "map") {
        expect("<");
        const k = next().v;
        expect(",");
        const v = next().v;
        expect(">");
        field("map", `map<${k},${v}>`, oneof, fields);
      } else if (t.v === "extend" || t.v === "group" || (t.t === "id" && peek()?.v === "group")) throw new Error(`"${t.v}" is not supported`);
      else if (t.v === "optional" || t.v === "required" || t.v === "repeated") field(t.v === "repeated" ? "repeated" : "singular", next().v, oneof, fields);
      else if (t.t === "id") field("singular", t.v, oneof, fields);
      else throw new Error(`unexpected "${clean(t.v)}" in message ${clean(full)}`);
    }
  };
  const enumDef = (scope: string) => {
    const name = next();
    const full = scope ? `${scope}.${name.v}` : name.v;
    const values = new Map<number, string>();
    file.enums.set(full, values);
    expect("{");
    for (;;) {
      const t = next();
      if (t.v === "}") return;
      if (t.v === ";") continue;
      if (t.v === "option" || t.v === "reserved") {
        skipStatement();
        continue;
      }
      expect("=");
      const n = num(next());
      skipOptions();
      expect(";");
      if (!values.has(n)) values.set(n, t.v);
    }
  };
  const service = () => {
    const name = next().v;
    const rpcs = new Map<string, string>();
    file.services.set(name, rpcs);
    expect("{");
    for (;;) {
      const t = next();
      if (t.v === "}") return;
      if (t.v === ";") continue;
      if (t.v === "option") {
        skipStatement();
        continue;
      }
      if (t.v !== "rpc") throw new Error(`unexpected "${clean(t.v)}" in service ${clean(name)}`);
      const rpc = next().v;
      expect("(");
      let inStream = false;
      if (peek()?.v === "stream") {
        next();
        inStream = true;
      }
      const input = next().v;
      expect(")");
      expect("returns");
      expect("(");
      let outStream = false;
      if (peek()?.v === "stream") {
        next();
        outStream = true;
      }
      const output = next().v;
      expect(")");
      if (peek()?.v === "{") {
        next();
        let depth = 1;
        while (depth > 0) {
          const x = next();
          if (x.v === "{") depth++;
          else if (x.v === "}") depth--;
        }
        if (peek()?.v === ";") next();
      } else expect(";");
      rpcs.set(rpc, `${inStream ? "stream " : ""}${input} -> ${outStream ? "stream " : ""}${output}`);
    }
  };
  while (i < toks.length) {
    const t = next();
    if (t.v === ";") continue;
    if (t.v === "syntax" || t.v === "edition" || t.v === "import" || t.v === "option") skipStatement();
    else if (t.v === "package") {
      file.pkg = next().v;
      expect(";");
    } else if (t.v === "message") message("");
    else if (t.v === "enum") enumDef("");
    else if (t.v === "service") service();
    else throw new Error(`"${clean(t.v)}" is not supported at the top of the file`);
  }
  return file;
}

function diffProto(a: ProtoFile, b: ProtoFile, out: ContractDiff) {
  if (a.pkg !== b.pkg) out.breaking.push(`Changes the package from ${clean(a.pkg || "none")} to ${clean(b.pkg || "none")}.`);
  for (const [name, fields] of a.messages) {
    const nextFields = b.messages.get(name);
    if (!nextFields) {
      out.breaking.push(`Removes message ${clean(name)}.`);
      continue;
    }
    for (const [n, f] of fields) {
      const g = nextFields.get(n);
      const at = `Message ${clean(name)}, field ${clean(f.name)} = ${n}`;
      if (!g) out.breaking.push(`${at}: removed.`);
      else {
        if (g.type !== f.type) out.breaking.push(`${at}: type changed from ${clean(f.type)} to ${clean(g.type)}.`);
        if (g.name !== f.name) out.breaking.push(`${at}: renamed to ${clean(g.name)}.`);
        if (g.label !== f.label) out.breaking.push(`${at}: changes from ${f.label} to ${g.label}.`);
        if (g.oneof !== f.oneof) out.breaking.push(`${at}: moves ${g.oneof ? `into oneof ${clean(g.oneof)}` : "out of its oneof"}.`);
      }
    }
    for (const [n, g] of nextFields) if (!fields.has(n)) out.additive.push(`Message ${clean(name)}: adds field ${clean(g.name)} = ${n}.`);
  }
  for (const name of b.messages.keys()) if (!a.messages.has(name)) out.additive.push(`Adds message ${clean(name)}.`);
  for (const [name, values] of a.enums) {
    const nextValues = b.enums.get(name);
    if (!nextValues) {
      out.breaking.push(`Removes enum ${clean(name)}.`);
      continue;
    }
    for (const [n, v] of values) {
      const w = nextValues.get(n);
      if (w === undefined) out.breaking.push(`Enum ${clean(name)}: removes ${clean(v)} = ${n}.`);
      else if (w !== v) out.breaking.push(`Enum ${clean(name)}: renames ${clean(v)} = ${n} to ${clean(w)}.`);
    }
    for (const [n, w] of nextValues) if (!values.has(n)) out.additive.push(`Enum ${clean(name)}: adds ${clean(w)} = ${n}.`);
  }
  for (const name of b.enums.keys()) if (!a.enums.has(name)) out.additive.push(`Adds enum ${clean(name)}.`);
  for (const [name, rpcs] of a.services) {
    const nextRpcs = b.services.get(name);
    if (!nextRpcs) {
      out.breaking.push(`Removes service ${clean(name)}.`);
      continue;
    }
    for (const [rpc, sig] of rpcs) {
      const s = nextRpcs.get(rpc);
      if (s === undefined) out.breaking.push(`Service ${clean(name)}: removes ${clean(rpc)}.`);
      else if (s !== sig) out.breaking.push(`Service ${clean(name)}, ${clean(rpc)}: changes from ${clean(sig)} to ${clean(s)}.`);
    }
    for (const rpc of nextRpcs.keys()) if (!rpcs.has(rpc)) out.additive.push(`Service ${clean(name)}: adds ${clean(rpc)}.`);
  }
  for (const name of b.services.keys()) if (!a.services.has(name)) out.additive.push(`Adds service ${clean(name)}.`);
}
