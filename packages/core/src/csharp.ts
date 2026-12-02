import type { OpaqueImport } from "./imports.js";

/**
 * C#: what a .cs file imports, and which files of the tree that is. Read with a tokenizer that knows C#'s comments,
 * preprocessor lines, regular, verbatim, interpolated and raw strings and char literals, so text in a string or a comment
 * is never taken for an import. A `using` names a namespace (or, with `static` or an alias, a type), not a file, so it
 * resolves through the namespaces and top level types each file of the tree declares. A name written out in full, such
 * as Acme.Shop.Web.OrderController, counts as an import. Loading a type or an assembly by a name worked out at run time
 * is opaque. Code it cannot read to its end is unparsed: an error, never a pass. Pure, and runs anywhere.
 */

export interface CsUsing {
  /** The namespace or type named, without generic arguments. */
  name: string;
  static: boolean;
  line: number;
}

export interface CsScan {
  usings: CsUsing[];
  /** Dotted names written in the code, which may be namespaces or types of the tree or of a package outside. */
  refs: Array<{ name: string; line: number }>;
  /** The namespaces the file declares, and its top level types by their namespace: "Acme.Shop.Data.Orders". */
  namespaces: string[];
  types: string[];
  opaque: OpaqueImport[];
  unparsed?: string;
}

const MAX_CODE = 4_000_000;
const MAX_FOUND = 5000;
const MAX_OPAQUE = 1000;

export const isCsPath = (p: string) => p.endsWith(".cs");

interface Tok {
  t: "id" | "p" | "s";
  v: string;
  line: number;
}

class Unreadable extends Error {}

const ID_START = /[\p{L}_]/u;
const ID_PART = /[\p{L}\p{N}_]/u;

function tokenize(code: string): Tok[] {
  const out: Tok[] = [];
  const n = code.length;
  let i = 0;
  let line = 1;
  let lineStart = true;

  /** The code of an interpolation hole, up to the `}` that closes it. Returns the index of that brace. */
  const hole = (start: number): number => {
    let depth = 0;
    let k = start;
    while (k < n) {
      const c = code[k];
      if (c === "{" || c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") depth--;
      else if (c === "}") {
        if (depth === 0) return k;
        depth--;
      } else if (c === '"' || c === "'" || c === "@" || c === "$") {
        const end = literal(k);
        if (end > k) {
          k = end;
          continue;
        }
      } else if (c === "\n") line++;
      k++;
    }
    throw new Unreadable("an interpolated string that never closes");
  };

  /** Skip the string or char literal at k (with its prefixes), returning the index after it, or k when there is none. */
  const literal = (k: number): number => {
    let j = k;
    let dollars = 0;
    let verbatim = false;
    while (code[j] === "$" || code[j] === "@") {
      if (code[j] === "$") dollars++;
      else verbatim = true;
      j++;
    }
    if (code[j] === "'" && j === k) {
      // A char literal: a character or an escape, then the closing quote.
      let m = j + 1;
      if (code[m] === "\\") {
        m++;
        if (code[m] === "u") m += 5;
        else if (code[m] === "U") m += 9;
        else if (code[m] === "x") {
          m++;
          while (/[0-9a-fA-F]/.test(code[m]) && m < j + 7) m++;
        } else m++;
      } else m += code.codePointAt(m)! > 0xffff ? 2 : 1;
      if (code[m] !== "'") throw new Unreadable("a char literal that is not closed");
      return m + 1;
    }
    if (code[j] !== '"') return k;
    const at = line;
    // A raw string: three or more quotes, closed by as many.
    if (code.startsWith('"""', j)) {
      let q = 0;
      while (code[j + q] === '"') q++;
      const close = '"'.repeat(q);
      let m = j + q;
      for (;;) {
        if (m >= n) throw new Unreadable("a raw string that never closes");
        if (code.startsWith(close, m)) return m + q;
        if (code[m] === "\n") line++;
        m++;
      }
    }
    let m = j + 1;
    let value = "";
    let plain = dollars === 0;
    for (;;) {
      if (m >= n) throw new Unreadable("a string that never closes");
      const c = code[m];
      if (c === "\n" && !verbatim) throw new Unreadable("a string that never closes");
      if (c === '"') {
        if (verbatim && code[m + 1] === '"') {
          value += '"';
          m += 2;
          continue;
        }
        break;
      }
      if (c === "\\" && !verbatim) {
        value += code[m + 1] ?? "";
        m += 2;
        continue;
      }
      if (dollars && c === "{") {
        if (code[m + 1] === "{") {
          m += 2;
          continue;
        }
        plain = false;
        m = hole(m + 1) + 1;
        continue;
      }
      if (c === "\n") line++;
      value += c;
      m++;
    }
    if (plain) out.push({ t: "s", v: value, line: at });
    return m + 1;
  };

  while (i < n) {
    const c = code[i];
    if (c === "\n") {
      line++;
      i++;
      lineStart = true;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r" || c === "\f" || c === "\v") {
      i++;
      continue;
    }
    if (lineStart && c === "#") {
      // A preprocessor line, such as #if or #region with any text after it.
      const end = code.indexOf("\n", i);
      i = end === -1 ? n : end;
      continue;
    }
    lineStart = false;
    if (c === "/" && code[i + 1] === "/") {
      const end = code.indexOf("\n", i);
      i = end === -1 ? n : end;
    } else if (c === "/" && code[i + 1] === "*") {
      const end = code.indexOf("*/", i + 2);
      if (end === -1) throw new Unreadable("a comment that never closes");
      for (let k = i; k < end; k++) if (code[k] === "\n") line++;
      i = end + 2;
    } else if (c === '"' || c === "'" || ((c === "$" || c === "@") && /^[$@]*"/.test(code.slice(i, i + 8)))) {
      i = literal(i);
    } else if (c === "@" && ID_START.test(code[i + 1] ?? "")) {
      // A verbatim identifier, such as @class.
      let j = i + 2;
      while (j < n && ID_PART.test(code[j])) j++;
      out.push({ t: "id", v: code.slice(i + 1, j), line });
      i = j;
    } else if (ID_START.test(c)) {
      let j = i + 1;
      while (j < n && ID_PART.test(code[j])) j++;
      out.push({ t: "id", v: code.slice(i, j), line });
      i = j;
    } else if (c >= "0" && c <= "9") {
      let j = i + 1;
      while (j < n && (ID_PART.test(code[j]) || (code[j] === "." && code[j + 1] >= "0" && code[j + 1] <= "9"))) j++;
      i = j;
    } else {
      out.push({ t: "p", v: c, line });
      i++;
    }
  }
  return out;
}

const TYPE_WORDS = new Set(["class", "struct", "interface", "enum", "record"]);

export function scanCs(code: string): CsScan {
  const empty: CsScan = { usings: [], refs: [], namespaces: [], types: [], opaque: [] };
  if (code.length > MAX_CODE) return { ...empty, unparsed: "is too large to read" };
  let toks: Tok[];
  try {
    toks = tokenize(code);
  } catch (err) {
    if (err instanceof Unreadable) return { ...empty, unparsed: `has ${err.message}` };
    throw err;
  }
  const at = (k: number) => toks[k];
  const is = (k: number, t: Tok["t"], v?: string) => at(k)?.t === t && (v === undefined || at(k).v === v);
  const dotted = (k: number): { name: string; end: number } => {
    const parts: string[] = [];
    let j = k;
    // `global::Acme.X` names the same as Acme.X.
    if (is(j, "id", "global") && is(j + 1, "p", ":") && is(j + 2, "p", ":")) j += 3;
    while (is(j, "id")) {
      parts.push(at(j).v);
      if (is(j + 1, "p", ".") && is(j + 2, "id")) j += 2;
      else {
        j++;
        break;
      }
    }
    return { name: parts.join("."), end: j };
  };

  const usings: CsUsing[] = [];
  const refs: CsScan["refs"] = [];
  const seenRefs = new Set<string>();
  const namespaces = new Set<string>();
  const types = new Set<string>();
  const opaque: OpaqueImport[] = [];
  /** Open namespace blocks: their name and the brace depth inside them. */
  const stack: Array<{ name: string; depth: number }> = [];
  let fileScoped = "";
  let depth = 0;
  const current = () => [fileScoped, ...stack.map((s) => s.name)].filter(Boolean).join(".");
  /** At namespace level: not inside a type or a method, where `using` is a statement. */
  const atNamespaceLevel = () => depth === (stack.length ? stack[stack.length - 1].depth : 0);

  for (let j = 0; j < toks.length; j++) {
    const tk = toks[j];
    if (tk.t === "p") {
      if (tk.v === "{") depth++;
      else if (tk.v === "}") {
        if (stack.length && depth === stack[stack.length - 1].depth) stack.pop();
        depth = Math.max(0, depth - 1);
      }
      continue;
    }
    if (tk.t !== "id") continue;
    const prevDot = is(j - 1, "p", ".");
    if (tk.v === "namespace" && !prevDot && atNamespaceLevel()) {
      const d = dotted(j + 1);
      if (!d.name) return { ...empty, unparsed: `has a namespace on line ${tk.line} that cannot be read` };
      if (is(d.end, "p", ";")) {
        fileScoped = d.name;
        namespaces.add(d.name);
        j = d.end;
      } else if (is(d.end, "p", "{")) {
        stack.push({ name: d.name, depth: depth + 1 });
        namespaces.add(current());
        depth++;
        j = d.end;
      }
      continue;
    }
    if (tk.v === "using" && !prevDot && atNamespaceLevel()) {
      let m = j + 1;
      const isStatic = is(m, "id", "static");
      if (isStatic) m++;
      let alias = false;
      if (is(m, "id") && is(m + 1, "p", "=")) {
        alias = true;
        m += 2;
      }
      const d = dotted(m);
      // A directive ends at `;`, or at the generic arguments of an alias or a static using.
      if (d.name && (is(d.end, "p", ";") || ((alias || isStatic) && is(d.end, "p", "<")))) {
        if (usings.length < MAX_FOUND) usings.push({ name: d.name, static: isStatic || alias, line: tk.line });
        j = d.end;
        continue;
      }
      if (!d.name && !is(m, "p", "(") && !is(m, "id")) return { ...empty, unparsed: `has a using on line ${tk.line} that cannot be read` };
      continue;
    }
    // Top level types: those a namespace holds, which other files name.
    if (atNamespaceLevel() && !prevDot) {
      if (TYPE_WORDS.has(tk.v)) {
        let m = j + 1;
        if (tk.v === "record" && (is(m, "id", "struct") || is(m, "id", "class"))) m++;
        if (is(m, "id")) {
          const ns = current();
          types.add(ns ? `${ns}.${at(m).v}` : at(m).v);
        }
      } else if (tk.v === "delegate") {
        let m = j + 1;
        while (m < toks.length && !is(m, "p", "(") && !is(m, "p", ";")) m++;
        if (is(m - 1, "id")) {
          const ns = current();
          types.add(ns ? `${ns}.${at(m - 1).v}` : at(m - 1).v);
        }
      }
    }
    // Loading a type or an assembly by name (Type.GetType, Assembly.Load): a literal names a type, anything else
    // cannot be told.
    const method = is(j + 1, "p", ".") && is(j + 2, "id") ? at(j + 2).v : "";
    const loader = !prevDot && ((tk.v === "Type" && method === "GetType") || (tk.v === "Assembly" && /^Load(From|File)?$/.test(method)));
    if (loader && is(j + 3, "p", "(")) {
      if (is(j + 4, "s") && (is(j + 5, "p", ")") || is(j + 5, "p", ","))) {
        const name = at(j + 4).v.split(",")[0].trim();
        if (method === "GetType" && /^[\p{L}_][\p{L}\p{N}_]*(\.[\p{L}_][\p{L}\p{N}_]*)+$/u.test(name) && !seenRefs.has(name) && refs.length < MAX_FOUND) {
          seenRefs.add(name);
          refs.push({ name, line: tk.line });
        }
      } else if (opaque.length < MAX_OPAQUE) opaque.push({ line: tk.line, kind: "reflect" });
      j += 2;
      continue;
    }
    // A dotted name that starts here, such as Acme.Shop.Web.OrderController: the resolver decides what it names.
    if (!prevDot && is(j + 1, "p", ".") && is(j + 2, "id")) {
      const d = dotted(j);
      if (d.name.includes(".") && !seenRefs.has(d.name) && refs.length < MAX_FOUND) {
        seenRefs.add(d.name);
        refs.push({ name: d.name, line: tk.line });
      }
      j = d.end - 1;
    }
  }
  return { usings, refs, namespaces: [...namespaces], types: [...types], opaque };
}

export interface CsIndex {
  namespaces: Map<string, string[]>;
  types: Map<string, string[]>;
  /** Every namespace of the tree and each of its parents, which a using may name though no file declares it. */
  known: Set<string>;
  roots: Set<string>;
}

export function csIndex(files: Array<{ file: string; scan: Pick<CsScan, "namespaces" | "types"> }>): CsIndex {
  const namespaces = new Map<string, string[]>();
  const types = new Map<string, string[]>();
  const known = new Set<string>();
  const roots = new Set<string>();
  const add = (m: Map<string, string[]>, key: string, file: string) => {
    const list = m.get(key) ?? m.set(key, []).get(key)!;
    if (!list.includes(file)) list.push(file);
  };
  for (const { file, scan } of files) {
    for (const ns of scan.namespaces) {
      add(namespaces, ns, file);
      const parts = ns.split(".");
      roots.add(parts[0]);
      for (let n = 1; n <= parts.length; n++) known.add(parts.slice(0, n).join("."));
    }
    for (const t of scan.types) add(types, t, file);
  }
  return { namespaces, types, known, roots };
}

/** Roots of namespaces from outside the tree, so a dotted name starting with one is a package and not a variable. */
const KNOWN_ROOTS = new Set(["System", "Microsoft", "Azure", "Amazon", "Google", "Newtonsoft", "Dapper", "Npgsql", "MySql", "MySqlConnector", "Oracle", "MongoDB", "StackExchange", "Serilog", "NLog", "AutoMapper", "MediatR", "FluentValidation", "Polly", "Grpc", "Confluent", "RabbitMQ", "Hangfire", "Quartz", "Xunit", "NUnit", "Moq", "NSubstitute", "Swashbuckle", "Refit", "Humanizer"]);

export interface CsResolved {
  files: string[];
  pkg?: string;
  unresolved?: boolean;
}

/** The longest prefix of a dotted name that is a type, or else a namespace, of the tree. */
function inTree(index: CsIndex, parts: string[]): string[] | null {
  for (let n = parts.length; n >= 1; n--) {
    const hit = index.types.get(parts.slice(0, n).join("."));
    if (hit) return hit;
  }
  for (let n = parts.length; n >= 1; n--) {
    const hit = index.namespaces.get(parts.slice(0, n).join("."));
    if (hit) return hit;
  }
  return null;
}

export function resolveCsUsing(index: CsIndex, u: Pick<CsUsing, "name" | "static">): CsResolved {
  if (!u.static) {
    const files = index.namespaces.get(u.name);
    if (files) return { files };
    // A parent namespace that no file declares holds no types of the tree: nothing is imported.
    if (index.known.has(u.name)) return { files: [] };
  }
  const parts = u.name.split(".");
  const typeHit = (() => {
    for (let n = parts.length; n >= 1; n--) {
      const hit = index.types.get(parts.slice(0, n).join("."));
      if (hit) return hit;
    }
    return null;
  })();
  if (typeHit) return { files: typeHit };
  for (let n = parts.length; n >= 1; n--) if (index.known.has(parts.slice(0, n).join("."))) return { files: [], unresolved: true };
  return { files: [], pkg: u.static ? parts.slice(0, -1).join(".") || u.name : u.name };
}

/** A dotted name written in the code: a type or namespace of the tree, a namespace outside, or nothing to do with either. */
export function resolveCsRef(index: CsIndex, name: string): CsResolved | null {
  const parts = name.split(".");
  if (index.roots.has(parts[0])) {
    const hit = inTree(index, parts);
    return hit ? { files: hit } : null;
  }
  if (KNOWN_ROOTS.has(parts[0]) && parts.length >= 3) return { files: [], pkg: parts.slice(0, -1).join(".") };
  return null;
}
