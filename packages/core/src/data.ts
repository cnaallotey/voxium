import { compileGlobs } from "./glob.js";
import { findOrmWrites, isPrismaPath, modelTables } from "./orm.js";
import { findOrmReads, findReceives, findTableReads } from "./reads.js";
import { findSends, sameTarget } from "./sends.js";
import type { DataOwnership, ProjectGraph, Rule, TableWrite } from "./types.js";

/*
 * Data ownership: which service may write each table. Writes are found in SQL, in .sql files and in the strings of the
 * code, by the statement that changes a table: INSERT, UPDATE, DELETE, MERGE, TRUNCATE, COPY ... FROM, and CREATE, ALTER
 * or DROP TABLE. Only tables a rule lists are judged, so SQL about anything else costs nothing but the reading.
 */

export const DATA_KINDS = ["table", "topic", "bucket"] as const;
export type DataKind = (typeof DATA_KINDS)[number];
/** The most data items a map or a rule may list. */
export const MAX_DATA = 500;
/** The most writes kept for one file, and the most SQL files reported as unread. */
const MAX_WRITES_PER_FILE = 200;
const MAX_UNREAD_SQL = 200;

/** Test files: what they write sets up a test, which runs against no service's real data. */
export const TEST_FILE = /(?:^|\/)__tests__\/|\.(?:test|spec)\.[^/]+$/;

/** A table as SQL names one: up to three identifiers joined by dots, such as billing.invoices. */
export const tableNameOk = (v: unknown): v is string =>
  typeof v === "string" && v.length <= 128 && /^[A-Za-z_][A-Za-z0-9_$]*(?:\.[A-Za-z_][A-Za-z0-9_$]*){0,2}$/.test(v);

/** The name of a table, topic or bucket. Topics and buckets take letters, digits and . _ - : / up to 255 characters. */
export function dataNameOk(kind: unknown, v: unknown): v is string {
  if (kind === "table") return tableNameOk(v);
  return typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,254}$/.test(v);
}

/** A SQL file of the tree, which may change tables. */
export function isSqlPath(p: string): boolean {
  return /\.sql$/i.test(p) && !p.split("/").some((s) => s === "node_modules" || s === ".git");
}

/** A file the data_ownership rules read beyond the code: SQL, and Prisma schemas, which say which table a model is. */
export const isDataPath = (p: string): boolean => isSqlPath(p) || isPrismaPath(p);

const IDENT = String.raw`(?:"[^"\n]{1,128}"|\x60[^\x60\n]{1,128}\x60|\[[^\]\n]{1,128}\]|[A-Za-z_][A-Za-z0-9_$]*)`;
const NAME = String.raw`${IDENT}(?:\s*\.\s*${IDENT}){0,2}`;
const VERBS = [
  String.raw`insert\s+(?:ignore\s+)?into`,
  String.raw`(?:replace|upsert|merge)\s+into`,
  String.raw`delete\s+from`,
  String.raw`update(?:\s+only)?`,
  String.raw`truncate(?:\s+table)?(?:\s+only)?`,
  String.raw`create(?:\s+or\s+replace)?(?:\s+(?:global|local))?(?:\s+(?:temporary|temp|unlogged))?\s+table(?:\s+if\s+not\s+exists)?`,
  String.raw`alter\s+table(?:\s+if\s+exists)?(?:\s+only)?`,
  String.raw`drop\s+table(?:\s+if\s+exists)?`,
  String.raw`copy`,
].join("|");
const WRITE = new RegExp(String.raw`(?<![\w$.])(${VERBS})\s+(${NAME})`, "gi");
/** A part of the name worked out at run time: ${x}, {x} or {}, %s, %(x)s, or the end of a string joined to something. */
const DYNAMIC = String.raw`(?:\$\{[^}\n]{1,100}\}|\{[A-Za-z_][\w.]{0,60}\}|\{\}|%s|%\([A-Za-z_]\w{0,60}\)s|["'\x60]\s*\+)`;
const UNCLEAR = new RegExp(String.raw`(?<![\w$.])(${VERBS})\s+${DYNAMIC}(\s*\.\s*(${IDENT}))?`, "gi");
/** UPDATE t SET, with an alias or not: without SET it is a word, as in "update orders later". */
const THEN_SET = /^\s+(?:(?:as\s+)?[A-Za-z_]\w*\s+)?set\b/i;
/** COPY t FROM writes the table; COPY t TO reads it. */
const THEN_FROM = /^\s*(?:\([^)]{0,2000}\))?\s*from\b/i;
const COMMENT_LINE = /^\s*(?:\/\/|--|#|\*|\/\*)/;

/** A written table name, as the rules compare it: lower case, without quotes. */
function plainName(raw: string): string {
  return raw
    .split(/\s*\.\s*/)
    .map((p) => p.replace(/^["`[]|["`\]]$/g, ""))
    .join(".")
    .toLowerCase();
}

/**
 * The tables a file writes, by the SQL in it: a .sql file, or the strings of code. Lines that are comments are passed
 * over. A table named by a value the code works out, such as INSERT INTO ${table}, is not seen.
 */
export function findTableWrites(file: string, text: string): TableWrite[] {
  if (!/\b(?:into|update|from|truncate|table|copy)\b/i.test(text)) return [];
  const out: TableWrite[] = [];
  let line = 1;
  let at = 0;
  WRITE.lastIndex = 0;
  for (let m = WRITE.exec(text); m && out.length < MAX_WRITES_PER_FILE; m = WRITE.exec(text)) {
    for (; at < m.index; at++) if (text.charCodeAt(at) === 10) line++;
    const verb = m[1].toLowerCase().split(/\s+/)[0];
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 2100);
    if (verb === "update" && !THEN_SET.test(after)) continue;
    if (verb === "copy" && !THEN_FROM.test(after)) continue;
    const start = text.lastIndexOf("\n", m.index - 1) + 1;
    if (COMMENT_LINE.test(text.slice(start, m.index))) continue;
    out.push({ file, line, table: plainName(m[2]), op: verb.toUpperCase() });
  }
  return out;
}

/**
 * SQL that changes a table whose name the code works out at run time, by its verb. A known table after a part that is
 * worked out, as in ${schema}.orders, is a write to that table, which findTableWrites leaves to this.
 */
export function findUnclearWrites(file: string, text: string): { writes: TableWrite[]; unclear: Array<{ file: string; line: number; op: string }> } {
  const writes: TableWrite[] = [];
  const unclear: Array<{ file: string; line: number; op: string }> = [];
  if (!/\$\{|\{|%s|%\(|\+/.test(text)) return { writes, unclear };
  let line = 1;
  let at = 0;
  UNCLEAR.lastIndex = 0;
  for (let m = UNCLEAR.exec(text); m && writes.length + unclear.length < MAX_WRITES_PER_FILE; m = UNCLEAR.exec(text)) {
    for (; at < m.index; at++) if (text.charCodeAt(at) === 10) line++;
    const verb = m[1].toLowerCase().split(/\s+/)[0];
    if (verb === "copy") continue;
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 2100);
    // UPDATE needs its SET to be SQL; a name joined from pieces of strings cannot show it, so it is passed over.
    if (verb === "update" && (/["'\x60]\s*\+$/.test(m[0]) || !THEN_SET.test(after))) continue;
    const start = text.lastIndexOf("\n", m.index - 1) + 1;
    if (COMMENT_LINE.test(text.slice(start, m.index))) continue;
    if (m[3]) writes.push({ file, line, table: plainName(m[3]), op: verb.toUpperCase() });
    else unclear.push({ file, line, op: verb.toUpperCase() });
  }
  return { writes, unclear };
}

/**
 * What the data_ownership rules read: the tables every SQL and source file writes, through SQL or an ORM, the writes
 * whose table is worked out at run time, the literals of calls that publish or write to buckets, and the SQL and Prisma
 * files of the tree that were not read.
 */
export function tableWritesOf(input: Record<string, string>, sources: string[], paths: Iterable<string> | null): Pick<ProjectGraph, "writes" | "unclearWrites" | "sends" | "reads" | "receives" | "unreadSql"> {
  const writes: TableWrite[] = [];
  const reads: TableWrite[] = [];
  const receives: NonNullable<ProjectGraph["receives"]> = [];
  const unclearWrites: NonNullable<ProjectGraph["unclearWrites"]> = [];
  const sends: NonNullable<ProjectGraph["sends"]> = [];
  const sql = Object.keys(input).filter(isSqlPath).sort();
  const prisma = Object.keys(input).filter(isPrismaPath).sort();
  const models = modelTables(Object.fromEntries([...sources, ...prisma].map((f) => [f, input[f]])));
  for (const file of [...sources, ...sql]) {
    const text = input[file];
    writes.push(...findTableWrites(file, text));
    reads.push(...findTableReads(file, text));
    const unclear = findUnclearWrites(file, text);
    writes.push(...unclear.writes);
    unclearWrites.push(...unclear.unclear);
  }
  for (const file of sources) {
    writes.push(...findOrmWrites(file, input[file], models));
    sends.push(...findSends(file, input[file]));
    reads.push(...findOrmReads(file, input[file], models));
    receives.push(...findReceives(file, input[file]));
  }
  const unread: string[] = [];
  if (paths) for (const p of paths) if (isDataPath(p) && !Object.hasOwn(input, p) && unread.length < MAX_UNREAD_SQL) unread.push(p);
  return {
    ...(writes.length ? { writes } : {}),
    ...(unclearWrites.length ? { unclearWrites } : {}),
    ...(sends.length ? { sends } : {}),
    ...(reads.length ? { reads } : {}),
    ...(receives.length ? { receives } : {}),
    ...(unread.length ? { unreadSql: unread.sort() } : {}),
  };
}

/** Whether a written name is the listed table: their last parts agree, as far as both go. orders is public.orders. */
export function sameTable(listed: string, written: string): boolean {
  const a = listed.toLowerCase().split(".");
  const b = written.split(".");
  for (let i = 1; i <= Math.min(a.length, b.length); i++) if (a[a.length - i] !== b[b.length - i]) return false;
  return true;
}

/**
 * For each file in no service, the services whose code reaches it: those that import it, directly or through other files
 * in no service, as bits. Each file's set only grows, so this costs at most one pass a file for each service.
 */
export function servicesReaching(
  graph: ProjectGraph,
  serviceOf: (f: string) => string | undefined,
  bit: Map<string, number>,
  ignored: (f: string) => boolean,
): Map<string, number> {
  const reach = new Map<string, number>();
  const imported = new Map<string, string[]>();
  const queue: string[] = [];
  for (const e of graph.edges) {
    if (!e.to || ignored(e.from) || ignored(e.to) || serviceOf(e.to)) continue;
    const from = serviceOf(e.from);
    if (from) {
      if (!reach.has(e.to)) queue.push(e.to);
      reach.set(e.to, (reach.get(e.to) ?? 0) | bit.get(from)!);
    } else (imported.get(e.from) ?? imported.set(e.from, []).get(e.from)!).push(e.to);
  }
  while (queue.length) {
    const f = queue.pop()!;
    for (const to of imported.get(f) ?? []) {
      const next = (reach.get(to) ?? 0) | reach.get(f)!;
      if (next !== reach.get(to)) {
        reach.set(to, next);
        queue.push(to);
      }
    }
  }
  return reach;
}

/**
 * For each file in no service, the services its code leads to through other files in no service, as bits: the other way
 * round from servicesReaching.
 */
export function servicesLedTo(
  graph: ProjectGraph,
  serviceOf: (f: string) => string | undefined,
  bit: Map<string, number>,
  ignored: (f: string) => boolean,
): Map<string, number> {
  const reach = new Map<string, number>();
  const importers = new Map<string, string[]>();
  const queue: string[] = [];
  for (const e of graph.edges) {
    if (!e.to || ignored(e.from) || ignored(e.to) || serviceOf(e.from)) continue;
    const to = serviceOf(e.to);
    if (to) {
      if (!reach.has(e.from)) queue.push(e.from);
      reach.set(e.from, (reach.get(e.from) ?? 0) | bit.get(to)!);
    } else (importers.get(e.to) ?? importers.set(e.to, []).get(e.to)!).push(e.from);
  }
  while (queue.length) {
    const f = queue.pop()!;
    for (const p of importers.get(f) ?? []) {
      const next = (reach.get(p) ?? 0) | reach.get(f)!;
      if (next !== reach.get(p)) {
        reach.set(p, next);
        queue.push(p);
      }
    }
  }
  return reach;
}

export type DataRule = Extract<Rule, { type: "data_ownership" }>;

/**
 * Whose code a file is, for the rules about services: the service whose folders hold it, or, for a file in no service,
 * the services whose code imports it, directly or through other files in no service. With one service, every file is
 * its code. `exact` is false for a file no service's code reaches, which may be any of them.
 */
export function codeOwners(
  services: Array<{ name: string; paths?: string[] }>,
  graph: ProjectGraph,
  ignored: (f: string) => boolean,
): (file: string) => { own?: string; writers: string[]; exact: boolean } {
  const names = services.map((s) => s.name);
  const one = names.length === 1;
  const matchers = services.map((s) => ({ name: s.name, match: compileGlobs(s.paths ?? []) }));
  const memo = new Map<string, string | undefined>();
  const serviceOf = (f: string) => (one ? names[0] : memo.has(f) ? memo.get(f) : memo.set(f, matchers.find((m) => m.match(f))?.name).get(f));
  const bit = new Map(names.map((n, i) => [n, 1 << i]));
  let reach: Map<string, number> | undefined;
  return (file) => {
    const own = serviceOf(file);
    if (own) return { own, writers: [own], exact: true };
    reach ??= servicesReaching(graph, serviceOf, bit, ignored);
    const mask = reach.get(file) ?? 0;
    const writers = names.filter((n) => mask & bit.get(n)!);
    return { writers, exact: writers.length > 0 };
  };
}

export interface DataFinding {
  key: string;
  /** A finding that only warns, whatever the rule's severity: a table Voxium cannot name. */
  severity?: "warn";
  file: string;
  line?: number;
  message: string;
  fix: string;
}

/**
 * What breaks a data_ownership rule. A file of a service may write only the tables that service owns. A file in no
 * service, such as shared database code, is judged as every service whose code imports it; one no service's code
 * imports, such as a migration in a shared folder, may write a table owned by any of the repository's services. With one
 * service, every file of the repository is its code. A SQL file that could not be read breaks it, since what it writes
 * is not known. An item that lists its readers may be read only by its owner and those readers, judged the same way.
 */
export function dataFindings(rule: DataRule, graph: ProjectGraph, ignored: (f: string) => boolean): DataFinding[] {
  const out: DataFinding[] = [];
  const names = rule.services.map((s) => s.name);
  const writersOf = codeOwners(rule.services, graph, ignored);
  const sys = !!rule.system;
  const where = sys ? " in the system map" : "";
  const fixFor = (owner: string, kind: string, name: string) =>
    sys
      ? `Ask the ${owner} service to make this change through its API or an event, or ask an Owner or Team Leader to change who owns the ${kind} ${name} on the organization's System page.`
      : `Ask the ${owner} service to make this change through its API or an event, or change the owner of the ${kind} ${name} in rule ${rule.id}.`;
  const skip = (file: string) => ignored(file) || TEST_FILE.test(file);

  const seen = new Set<string>();
  /** One use of an owned item: a violation unless the code that does it is its owner's. */
  const judge = (file: string, line: number, kind: "table" | "topic" | "bucket", item: { name: string; owner: string }, did: string, how: string) => {
    const key = kind === "table" ? `${file}->${item.name}` : `${file}->${kind}:${item.name}`;
    if (seen.has(key)) return;
    const { own, writers, exact } = writersOf(file);
    const doing = `${did} the ${kind} ${item.name} (${how})`;
    let message: string;
    if (exact) {
      const others = writers.filter((s) => s !== item.owner);
      if (!others.length) return;
      message = own
        ? `${file} ${doing}, which the ${item.owner} service owns${where}, not ${own}.`
        : `${file} ${doing} and is imported by the code of ${others.join(", ")}, but the ${item.owner} service owns ${item.name}${where}.`;
    } else {
      // Code no service imports, such as a shared migration folder: the item must be one of this repository's.
      if (names.includes(item.owner)) return;
      message = `${file} ${doing}, which the ${item.owner} service owns${where}. This repository is ${names.join(", ")}.`;
    }
    seen.add(key);
    out.push({ key, file, line, message, fix: fixFor(item.owner, kind, item.name) });
  };

  const tables = rule.tables ?? [];
  if (tables.length) {
    for (const w of graph.writes ?? []) {
      if (skip(w.file)) continue;
      for (const t of tables) if (sameTable(t.name, w.table)) judge(w.file, w.line, "table", t, "writes to", w.op);
    }
  }
  for (const s of graph.sends ?? []) {
    if (skip(s.file)) continue;
    const items = s.kind === "topic" ? (rule.topics ?? []) : (rule.buckets ?? []);
    for (const t of items) if (sameTarget(t.name, s.target)) judge(s.file, s.line, s.kind, t, s.kind === "topic" ? "publishes to" : "writes to", s.via);
  }
  if (tables.length) {
    // A table worked out at run time could be any; a warning, once a file, since it may well be the service's own.
    const warned = new Set<string>();
    for (const u of graph.unclearWrites ?? []) {
      if (skip(u.file) || warned.has(u.file)) continue;
      warned.add(u.file);
      const { writers } = writersOf(u.file);
      out.push({
        key: `${u.file}->?`,
        file: u.file,
        line: u.line,
        severity: "warn",
        message: `${u.file} writes to a table whose name is worked out at run time (${u.op}), so Voxium cannot tell whether ${writers.length ? writers.join(", ") : "this repository"} owns it.`,
        fix: "Name the table in the SQL itself, or, if this code only writes its own service's tables, record that with an exception and its reason.",
      });
    }
  }
  // Reads, of the items that list their readers: only the owner and the readers may read them.
  const readFix = (item: DataOwnership, kind: string) =>
    sys
      ? `Get this data from the ${item.owner} service's API or events, or ask an Owner or Team Leader to add this service as a reader of the ${kind} ${item.name} on the organization's System page.`
      : `Get this data from the ${item.owner} service's API or events, or add this service to the readers of the ${kind} ${item.name} in rule ${rule.id}.`;
  const judgeRead = (file: string, line: number, kind: "table" | "topic" | "bucket", item: DataOwnership, did: string, how: string) => {
    const may = new Set([item.owner, ...(item.readers ?? [])]);
    const key = kind === "table" ? `${file}->read:${item.name}` : `${file}->read:${kind}:${item.name}`;
    if (seen.has(key)) return;
    const { own, writers, exact } = writersOf(file);
    const doing = `${did} the ${kind} ${item.name} (${how})`;
    const readers = item.readers?.length ? `; its readers are ${item.readers.join(", ")}` : "; no other service may read it";
    let message: string;
    if (exact) {
      const others = writers.filter((s) => !may.has(s));
      if (!others.length) return;
      message = own
        ? `${file} ${doing}, which the ${item.owner} service owns${where}${readers}, not ${own}.`
        : `${file} ${doing} and is imported by the code of ${others.join(", ")}, but the ${item.owner} service owns ${item.name}${where}${readers}.`;
    } else {
      if (names.some((n) => may.has(n))) return;
      message = `${file} ${doing}, which the ${item.owner} service owns${where}${readers}. This repository is ${names.join(", ")}.`;
    }
    seen.add(key);
    out.push({ key, file, line, message, fix: readFix(item, kind) });
  };
  const limited = (items: DataOwnership[] | undefined) => (items ?? []).filter((t) => t.readers !== undefined);
  const readTables = limited(rule.tables);
  if (readTables.length) {
    for (const r of graph.reads ?? []) {
      if (skip(r.file)) continue;
      for (const t of readTables) if (sameTable(t.name, r.table)) judgeRead(r.file, r.line, "table", t, "reads", r.op);
    }
  }
  const readTopics = limited(rule.topics);
  const readBuckets = limited(rule.buckets);
  if (readTopics.length || readBuckets.length) {
    for (const r of graph.receives ?? []) {
      if (skip(r.file)) continue;
      for (const t of r.kind === "topic" ? readTopics : readBuckets) if (sameTarget(t.name, r.target)) judgeRead(r.file, r.line, r.kind, t, r.kind === "topic" ? "consumes from" : "reads from", r.via);
    }
  }
  for (const file of graph.unreadSql ?? []) {
    if (ignored(file)) continue;
    out.push({
      key: `unread:${file}`,
      file,
      message: `${file} could not be read, so what it says about the tables other services own is not known.`,
      fix: `Make ${file} smaller, or split it, so that it can be read.`,
    });
  }
  return out;
}
