import type { OpaqueImport } from "./imports.js";

/**
 * PHP: what a .php file imports, and which files of the tree that is. Read with a tokenizer that knows PHP's open and
 * close tags (text outside them is not code), comments, single and double quoted strings with their interpolation,
 * heredocs and nowdocs, so text in a string or a comment is never taken for an import. A `use` names a class, function or
 * constant by its namespace, not a file, so it resolves through the namespaces and declarations of the tree's files
 * (Composer's PSR-4 layout needs nothing read). A qualified name in the code counts as an import, as do `require` and
 * `include` of a literal path. `new $class` and an include of a computed path are opaque. Code it cannot read to its end
 * is unparsed: an error, never a pass. Pure, and runs anywhere.
 */

export interface PhpUse {
  /** The full name, without a leading backslash: App\Models\User. */
  name: string;
  kind: "class" | "function" | "const";
  line: number;
}

export interface PhpScan {
  uses: PhpUse[];
  /** Qualified names written in the code, resolved to full names with the file's uses and namespace. */
  refs: Array<{ name: string; line: number }>;
  /** Paths that `require` or `include` load, relative to the repository. */
  includes: Array<{ path: string; line: number }>;
  namespaces: string[];
  /** Full names of what the file declares at the top: classes, interfaces, traits, enums, functions and constants. */
  declares: string[];
  opaque: OpaqueImport[];
  unparsed?: string;
}

const MAX_CODE = 4_000_000;
const MAX_FOUND = 5000;
const MAX_OPAQUE = 1000;

export const isPhpPath = (p: string) => p.endsWith(".php");

interface Tok {
  t: "id" | "p" | "s" | "var";
  v: string;
  line: number;
}

class Unreadable extends Error {}

const ID_START = /[\p{L}_\x80-￿]/u;
const ID_PART = /[\p{L}\p{N}_\x80-￿]/u;

function tokenize(code: string): Tok[] {
  const out: Tok[] = [];
  const n = code.length;
  let i = 0;
  let line = 1;
  const lines = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (code.charCodeAt(k) === 10) line++;
  };
  /** Skip text outside PHP tags from i; return where code starts, or n. */
  const html = (from: number): number => {
    const m = /<\?(php\b|=)?/gi;
    m.lastIndex = from;
    const hit = m.exec(code);
    if (!hit) {
      lines(from, n);
      return n;
    }
    lines(from, hit.index);
    return hit.index + hit[0].length;
  };
  /** Interpolation in a double quoted string or heredoc: `{$…}` and `${…}` hold code up to their closing brace. */
  const interpolate = (k: number): number => {
    let depth = 1;
    let j = k;
    while (j < n && depth > 0) {
      const c = code[j];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === "'" || c === '"') {
        j = str(j, c, false);
        continue;
      } else if (c === "\n") line++;
      j++;
    }
    if (depth > 0) throw new Unreadable("an interpolation that never closes");
    return j;
  };
  /** A quoted string from k; returns the index after it. Pushes the value of a plain single or double quoted string. */
  const str = (k: number, q: string, push: boolean): number => {
    let j = k + 1;
    let value = "";
    let plain = true;
    const at = line;
    for (;;) {
      if (j >= n) throw new Unreadable("a string that never closes");
      const c = code[j];
      if (c === q) break;
      if (c === "\\") {
        value += code[j + 1] ?? "";
        if (code[j + 1] === "\n") line++;
        j += 2;
        continue;
      }
      if (q !== "'" && ((c === "{" && code[j + 1] === "$") || (c === "$" && code[j + 1] === "{"))) {
        plain = false;
        j = interpolate(j + 2);
        continue;
      }
      if (q !== "'" && c === "$" && ID_START.test(code[j + 1] ?? "")) plain = false;
      if (c === "\n") line++;
      value += c;
      j++;
    }
    if (push && plain && q !== "`") out.push({ t: "s", v: value, line: at });
    return j + 1;
  };
  /** A heredoc or nowdoc from k (at `<<<`); returns the index after its closing identifier, or -1 when there is none. */
  const heredoc = (k: number): number => {
    const head = /^<<<[ \t]*(["']?)([\p{L}_][\p{L}\p{N}_]*)\1\r?\n/u.exec(code.slice(k, k + 200));
    if (!head) return -1;
    const nowdoc = head[1] === "'";
    const close = new RegExp(`^[ \\t]*${head[2]}(?![\\p{L}\\p{N}_])`, "u");
    let j = k + head[0].length;
    line++;
    let lineStart = true;
    while (j < n) {
      if (lineStart) {
        // The closing identifier: first on its line after any indentation, not followed by a name character.
        const hit = close.exec(code.slice(j, j + head[2].length + 200));
        if (hit) return j + hit[0].length;
        lineStart = false;
      }
      const c = code[j];
      if (c === "\n") {
        line++;
        lineStart = true;
        j++;
      } else if (!nowdoc && c === "\\") j += 2;
      else if (!nowdoc && ((c === "{" && code[j + 1] === "$") || (c === "$" && code[j + 1] === "{"))) j = interpolate(j + 2);
      else j++;
    }
    throw new Unreadable("a heredoc that never closes");
  };

  i = html(0);
  while (i < n) {
    const c = code[i];
    if (c === "\n") {
      line++;
      i++;
    } else if (c === " " || c === "\t" || c === "\r" || c === "\f" || c === "\v") i++;
    else if (c === "?" && code[i + 1] === ">") {
      // Out of PHP until the next open tag; the close tag also ends a statement.
      out.push({ t: "p", v: ";", line });
      i = html(i + 2);
    } else if ((c === "/" && code[i + 1] === "/") || (c === "#" && code[i + 1] !== "[")) {
      // A line comment ends at the line's end or at a close tag.
      let j = i;
      while (j < n && code[j] !== "\n" && !(code[j] === "?" && code[j + 1] === ">")) j++;
      i = j;
    } else if (c === "/" && code[i + 1] === "*") {
      const end = code.indexOf("*/", i + 2);
      if (end === -1) throw new Unreadable("a comment that never closes");
      lines(i, end);
      i = end + 2;
    } else if (c === "'" || c === '"' || c === "`") i = str(i, c, true);
    else if (c === "<" && code.startsWith("<<<", i)) {
      const end = heredoc(i);
      if (end === -1) {
        out.push({ t: "p", v: "<", line });
        i++;
      } else i = end;
    } else if (c === "$" && ID_START.test(code[i + 1] ?? "")) {
      let j = i + 2;
      while (j < n && ID_PART.test(code[j])) j++;
      out.push({ t: "var", v: code.slice(i + 1, j), line });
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

const KEYWORDS = new Set(["namespace", "use", "function", "fn", "static", "self", "parent", "class", "interface", "trait", "enum", "new", "return", "echo", "print", "if", "else", "elseif", "foreach", "for", "while", "do", "switch", "case", "default", "match", "throw", "try", "catch", "finally", "instanceof", "insteadof", "as", "extends", "implements", "public", "protected", "private", "abstract", "final", "readonly", "const", "var", "global", "array", "list", "isset", "unset", "empty", "exit", "die", "include", "include_once", "require", "require_once", "true", "false", "null", "and", "or", "xor", "clone", "yield", "from", "goto", "break", "continue", "declare", "enddeclare", "endif", "endforeach", "endfor", "endwhile", "endswitch"]);

/** The directory part of a repository path, and joining a relative path onto one. */
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
function joinPath(dir: string, rel: string): string | null {
  const parts = rel.startsWith("/") ? [] : dir ? dir.split("/") : [];
  for (const seg of rel.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join("/");
}

export function scanPhp(code: string, file = ""): PhpScan {
  const empty: PhpScan = { uses: [], refs: [], includes: [], namespaces: [], declares: [], opaque: [] };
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
  /** A name from k: `A\B\C`, `\A\B`, or `namespace\A`. Its text, whether it starts with a backslash, and where it ends. */
  const name = (k: number): { text: string; full: boolean; end: number } => {
    let j = k;
    const full = is(j, "p", "\\");
    if (full) j++;
    const parts: string[] = [];
    while (is(j, "id")) {
      parts.push(at(j).v);
      if (is(j + 1, "p", "\\") && is(j + 2, "id")) j += 2;
      else {
        j++;
        break;
      }
    }
    return { text: parts.join("\\"), full, end: j };
  };

  const uses: PhpUse[] = [];
  const aliases = new Map<string, string>();
  const refs: PhpScan["refs"] = [];
  const seenRefs = new Set<string>();
  const includes: PhpScan["includes"] = [];
  const namespaces = new Set<string>();
  const declares = new Set<string>();
  const opaque: OpaqueImport[] = [];
  let ns = "";
  let nsDepth = 0;
  let depth = 0;
  /** Brace depths at which a class, interface, trait or enum body is open, where `use` takes traits. */
  const classBodies: number[] = [];
  let pendingClass = false;

  /** The full name a name in the code stands for: through the file's aliases, or under its namespace. */
  const resolve = (text: string, full: boolean): string => {
    if (full) return text;
    if (text.startsWith("namespace\\")) return ns ? `${ns}\\${text.slice(10)}` : text.slice(10);
    const first = text.split("\\")[0].toLowerCase();
    const alias = aliases.get(first);
    if (alias) return text.includes("\\") ? `${alias}\\${text.slice(text.indexOf("\\") + 1)}` : alias;
    return ns ? `${ns}\\${text}` : text;
  };
  const addRef = (full: string, line: number) => {
    if (full && !seenRefs.has(full) && refs.length < MAX_FOUND) {
      seenRefs.add(full);
      refs.push({ name: full, line });
    }
  };

  for (let j = 0; j < toks.length; j++) {
    const tk = toks[j];
    if (tk.t === "p") {
      if (tk.v === "{") {
        depth++;
        if (pendingClass) {
          classBodies.push(depth);
          pendingClass = false;
        }
      } else if (tk.v === "}") {
        if (classBodies.length && classBodies[classBodies.length - 1] === depth) classBodies.pop();
        depth = Math.max(0, depth - 1);
        if (nsDepth && depth < nsDepth) {
          nsDepth = 0;
          ns = "";
        }
      }
      continue;
    }
    if (tk.t !== "id") continue;
    const member = is(j - 1, "p", ">") && is(j - 2, "p", "-") ? true : is(j - 1, "p", ":") && is(j - 2, "p", ":");
    if (member) continue;
    const word = tk.v.toLowerCase();
    const topLevel = depth === nsDepth && !classBodies.length;

    if (word === "namespace" && topLevel && !is(j + 1, "p", "\\")) {
      const d = name(j + 1);
      ns = d.text;
      if (ns) namespaces.add(ns);
      if (is(d.end, "p", "{")) {
        nsDepth = depth + 1;
        depth++;
        j = d.end;
      } else j = d.end - 1;
      continue;
    }
    if (word === "use" && topLevel && !is(j + 1, "p", "(")) {
      // use [function|const] A\B [as C], … ; or a group: use A\B\{C, D as E, function f};
      let m = j + 1;
      let kind: PhpUse["kind"] = "class";
      if (is(m, "id", "function") || is(m, "id", "const")) kind = at(m++).v.toLowerCase() as PhpUse["kind"];
      for (;;) {
        const d = name(m);
        if (!d.text) return { ...empty, unparsed: `has a use on line ${tk.line} that cannot be read` };
        m = d.end;
        const take = (full: string, k: PhpUse["kind"], alias?: string) => {
          if (uses.length < MAX_FOUND) uses.push({ name: full, kind: k, line: tk.line });
          if (k === "class") aliases.set((alias ?? full.split("\\").pop()!).toLowerCase(), full);
        };
        if (is(m, "p", "\\") && is(m + 1, "p", "{")) {
          m += 2;
          while (!is(m, "p", "}")) {
            let k = kind;
            if (is(m, "id", "function") || is(m, "id", "const")) k = at(m++).v.toLowerCase() as PhpUse["kind"];
            const part = name(m);
            if (!part.text) return { ...empty, unparsed: `has a use on line ${tk.line} that cannot be read` };
            m = part.end;
            let alias: string | undefined;
            if (is(m, "id", "as") && is(m + 1, "id")) {
              alias = at(m + 1).v;
              m += 2;
            }
            take(`${d.text}\\${part.text}`, k, alias);
            if (is(m, "p", ",")) m++;
            else if (!is(m, "p", "}")) return { ...empty, unparsed: `has a use on line ${tk.line} that cannot be read` };
          }
          m++;
        } else {
          let alias: string | undefined;
          if (is(m, "id", "as") && is(m + 1, "id")) {
            alias = at(m + 1).v;
            m += 2;
          }
          take(d.text, kind, alias);
        }
        if (is(m, "p", ",")) {
          m++;
          continue;
        }
        break;
      }
      j = m;
      continue;
    }
    if (word === "use" && classBodies.length && depth === classBodies[classBodies.length - 1]) {
      // Traits a class uses: names in the class's namespace, or through the file's aliases.
      let m = j + 1;
      for (;;) {
        const d = name(m);
        if (!d.text) break;
        addRef(resolve(d.text, d.full), tk.line);
        m = d.end;
        if (is(m, "p", ",")) m++;
        else break;
      }
      j = m - 1;
      continue;
    }
    if ((word === "class" || word === "interface" || word === "trait" || word === "enum") && !is(j - 1, "id", "new")) {
      if (is(j + 1, "id") && !(word === "enum" && is(j + 1, "id") && is(j + 2, "p", "(")) && topLevel) declares.add(ns ? `${ns}\\${at(j + 1).v}` : at(j + 1).v);
      pendingClass = true;
      continue;
    }
    if (word === "function" && topLevel && is(j + 1, "id") && is(j + 2, "p", "(")) {
      declares.add(ns ? `${ns}\\${at(j + 1).v}` : at(j + 1).v);
      continue;
    }
    if (word === "const" && topLevel && is(j + 1, "id")) {
      declares.add(ns ? `${ns}\\${at(j + 1).v}` : at(j + 1).v);
      continue;
    }
    if (word === "new" && is(j + 1, "var")) {
      if (opaque.length < MAX_OPAQUE) opaque.push({ line: tk.line, kind: "reflect" });
      continue;
    }
    if (word === "require" || word === "require_once" || word === "include" || word === "include_once") {
      // A literal path, or __DIR__ . 'literal', loads that file; anything else cannot be told.
      let m = j + 1;
      if (is(m, "p", "(")) m++;
      let path: string | null = null;
      if (is(m, "s") && (is(m + 1, "p", ";") || is(m + 1, "p", ")"))) path = joinPath(dirOf(file), at(m).v);
      else if (is(m, "id", "__DIR__") && is(m + 1, "p", ".") && is(m + 2, "s")) path = joinPath(dirOf(file), at(m + 2).v.replace(/^\/+/, ""));
      if (path !== null) {
        if (includes.length < MAX_FOUND) includes.push({ path, line: tk.line });
      } else if (opaque.length < MAX_OPAQUE) opaque.push({ line: tk.line, kind: "require" });
      continue;
    }
    // A qualified name in the code, such as \App\Models\User or Models\User: an import of what it names.
    if (!KEYWORDS.has(word) && (is(j + 1, "p", "\\") || is(j - 1, "p", "\\"))) {
      const start = is(j - 1, "p", "\\") ? j - 1 : j;
      const d = name(start);
      if (d.text.includes("\\") || d.full) addRef(resolve(d.text, d.full), tk.line);
      j = d.end - 1;
    }
  }
  return { uses, refs, includes, namespaces: [...namespaces], declares: [...declares], opaque };
}

export interface PhpIndex {
  /** Full names, lower case (PHP's names are not case sensitive), to the files that declare them. */
  declared: Map<string, string[]>;
  /** Every namespace of the tree and each of its parents, lower case. */
  known: Set<string>;
  roots: Set<string>;
}

export function phpIndex(files: Array<{ file: string; scan: Pick<PhpScan, "namespaces" | "declares"> }>): PhpIndex {
  const declared = new Map<string, string[]>();
  const known = new Set<string>();
  const roots = new Set<string>();
  for (const { file, scan } of files) {
    for (const d of scan.declares) {
      const key = d.toLowerCase();
      const list = declared.get(key) ?? declared.set(key, []).get(key)!;
      if (!list.includes(file)) list.push(file);
    }
    for (const ns of scan.namespaces) {
      const parts = ns.toLowerCase().split("\\");
      roots.add(parts[0]);
      for (let k = 1; k <= parts.length; k++) known.add(parts.slice(0, k).join("\\"));
    }
  }
  return { declared, known, roots };
}

/** Vendors whose namespaces are well known, so a qualified name under one is a package and not a mistake. */
const KNOWN_ROOTS = new Set(["illuminate", "symfony", "doctrine", "guzzlehttp", "psr", "monolog", "carbon", "laravel", "phpunit", "mockery", "league", "aws", "google", "stripe", "predis", "twig", "ramsey", "spatie", "livewire", "inertia", "filament", "nesbot", "firebase", "sentry", "pest"]);

export interface PhpResolved {
  files: string[];
  pkg?: string;
  unresolved?: boolean;
}

/** The namespace part of a full name, which is the package a name outside the tree belongs to. */
const namespaceOf = (full: string) => (full.includes("\\") ? full.slice(0, full.lastIndexOf("\\")) : full);

export function resolvePhpName(index: PhpIndex, full: string, fromUse: boolean): PhpResolved | null {
  const key = full.toLowerCase();
  const hit = index.declared.get(key);
  if (hit) return { files: hit };
  // A namespace imported as an alias (use App\Models;) names no file by itself.
  if (index.known.has(key)) return { files: [] };
  const parts = key.split("\\");
  for (let k = parts.length - 1; k >= 1; k--) if (index.known.has(parts.slice(0, k).join("\\"))) return fromUse ? { files: [], unresolved: true } : null;
  if (fromUse || KNOWN_ROOTS.has(parts[0])) return { files: [], pkg: namespaceOf(full) };
  return null;
}
