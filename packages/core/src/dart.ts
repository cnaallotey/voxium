import type { OpaqueImport } from "./imports.js";

/**
 * Dart: what a .dart file imports, and which files of the tree that is. Read with a tokenizer that knows Dart's comments
 * (nested), single, triple and raw strings and the code in their `${…}`, so text in a string or a comment is never taken
 * for an import. Directives (`import`, `export`, `part`, `part of`) come before any other code, with each address of a
 * conditional import counted. A relative address resolves from the file, and `package:name/…` through the pubspec.yaml
 * files of the tree: the file's own package, a path dependency, or any package of the tree by its name; otherwise it is a
 * package from outside. `Isolate.spawnUri` is opaque. Code it cannot read to its end is unparsed: an error, never a pass.
 * Pure, and runs anywhere.
 */

export interface DartImport {
  /** The address as written: package:shop/data/orders.dart, ../orders.dart, dart:io. Or a library's name, for `part of`. */
  uri: string;
  kind: "import" | "export" | "part" | "part of" | "part of library";
  line: number;
}

export interface DartScan {
  imports: DartImport[];
  /** The name a `library` directive gives, which an old `part of shop.orders;` names. */
  library?: string;
  opaque: OpaqueImport[];
  unparsed?: string;
}

const MAX_CODE = 4_000_000;
const MAX_FOUND = 5000;
const MAX_OPAQUE = 1000;
/** Larger pubspec.yaml files, and longer lines in them, are not written by people. */
const MAX_PUBSPEC = 1_000_000;
const MAX_LINE = 16_384;
/** Past this many packages of one name, an address is looked up among the files they have instead of in each of them. */
const MAX_SAME_NAME = 50;

export const isDartPath = (p: string) => p.endsWith(".dart");
export const isPubspecPath = (p: string) => p === "pubspec.yaml" || p.endsWith("/pubspec.yaml");

/**
 * Files that code generators write (build_runner's json_serializable, freezed, injectable, auto_route and mockito, and
 * protobuf's). They are often not committed, so an import of one that is not there is not a mistake, and setup proposes to
 * leave the committed ones out of the check.
 */
const GENERATED = /\.(?:g|freezed|gr|config|mocks|gen|reflectable|chopper|swagger|pb|pbenum|pbgrpc|pbjson|pbserver)\.dart$/;
export const isGeneratedDart = (p: string) => GENERATED.test(p);

interface Tok {
  t: "id" | "p" | "s";
  v: string;
  line: number;
  /** A string with code in it, whose value is not known. */
  dyn?: boolean;
}

class Unreadable extends Error {}

const isIdStart = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c === 36;
const isIdPart = (c: number) => isIdStart(c) || (c >= 48 && c <= 57);

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", v: "\v" };

function tokenize(code: string): Tok[] {
  const out: Tok[] = [];
  const n = code.length;
  let i = 0;
  let line = 1;
  /** The strings whose `${…}` is being read, innermost last, each with the braces open in that code. */
  const open: Array<{ close: string; raw: boolean; tok: Tok; braces: number }> = [];
  /** Read a string's text from i up to its end, or to the code in it, which is then read as code. */
  const text = (close: string, raw: boolean, tok: Tok) => {
    const from = i;
    const parts: string[] = [];
    let done = from;
    for (;;) {
      if (i >= n) throw new Unreadable("a string that never closes");
      const c = code[i];
      if (c === close[0] && code.startsWith(close, i)) {
        parts.push(code.slice(done, i));
        i += close.length;
        tok.v += parts.join("");
        return;
      }
      if (c === "\n") {
        if (close.length === 1) throw new Unreadable("a string that never closes");
        line++;
      } else if (c === "\\" && !raw) {
        parts.push(code.slice(done, i), ESCAPES[code[i + 1]] ?? code[i + 1] ?? "");
        if (code[i + 1] === "\n") line++;
        i += 2;
        done = i;
        continue;
      } else if (c === "$" && !raw) {
        if (code[i + 1] === "{") {
          tok.dyn = true;
          i += 2;
          open.push({ close, raw, tok, braces: 0 });
          return;
        }
        if (isIdStart(code.charCodeAt(i + 1))) tok.dyn = true;
      }
      i++;
    }
  };
  if (code.charCodeAt(0) === 0xfeff) i = 1;
  while (i < n) {
    const c = code[i];
    const k = code.charCodeAt(i);
    if (c === "\n") {
      line++;
      i++;
    } else if (k <= 32) i++;
    else if (c === "/" && code[i + 1] === "/") {
      const end = code.indexOf("\n", i);
      i = end === -1 ? n : end;
    } else if (c === "/" && code[i + 1] === "*") {
      let depth = 1;
      i += 2;
      while (depth > 0) {
        if (i >= n) throw new Unreadable("a comment that never closes");
        if (code[i] === "*" && code[i + 1] === "/") {
          depth--;
          i += 2;
        } else if (code[i] === "/" && code[i + 1] === "*") {
          depth++;
          i += 2;
        } else {
          if (code[i] === "\n") line++;
          i++;
        }
      }
    } else if (c === "'" || c === '"' || (c === "r" && (code[i + 1] === "'" || code[i + 1] === '"'))) {
      const raw = c === "r";
      if (raw) i++;
      const q = code[i];
      const close = code.startsWith(q + q + q, i) ? q + q + q : q;
      i += close.length;
      const tok: Tok = { t: "s", v: "", line };
      out.push(tok);
      text(close, raw, tok);
    } else if (isIdStart(k)) {
      let j = i + 1;
      while (j < n && isIdPart(code.charCodeAt(j))) j++;
      out.push({ t: "id", v: code.slice(i, j), line });
      i = j;
    } else if (k >= 48 && k <= 57) {
      let j = i + 1;
      while (j < n && (isIdPart(code.charCodeAt(j)) || (code[j] === "." && code.charCodeAt(j + 1) >= 48 && code.charCodeAt(j + 1) <= 57))) j++;
      i = j;
    } else {
      const inner = open[open.length - 1];
      if (inner && c === "{") inner.braces++;
      else if (inner && c === "}" && inner.braces-- === 0) {
        // The end of the code in a string: its text goes on.
        open.pop();
        i++;
        text(inner.close, inner.raw, inner.tok);
        continue;
      }
      out.push({ t: "p", v: c, line });
      i++;
    }
  }
  if (open.length) throw new Unreadable("a string that never closes");
  return out;
}

export function scanDart(code: string): DartScan {
  const empty: DartScan = { imports: [], opaque: [] };
  if (code.length > MAX_CODE) return { ...empty, unparsed: "is too large to read" };
  let toks: Tok[];
  try {
    toks = tokenize(code);
  } catch (err) {
    if (err instanceof Unreadable) return { ...empty, unparsed: `has ${err.message}` };
    throw err;
  }
  const is = (k: number, t: Tok["t"], v?: string) => toks[k]?.t === t && (v === undefined || toks[k].v === v);
  const imports: DartImport[] = [];
  const opaque: OpaqueImport[] = [];
  let library: string | undefined;
  const add = (uri: string, kind: DartImport["kind"], line: number) => void imports.push({ uri, kind, line });
  const addOpaque = (line: number, kind: OpaqueImport["kind"]) => {
    if (opaque.length < MAX_OPAQUE) opaque.push({ line, kind });
  };
  /** After the bracket that closes the one at k. */
  const after = (k: number): number => {
    let depth = 0;
    for (let j = k; j < toks.length; j++) {
      if (toks[j].t !== "p") continue;
      if (toks[j].v === "(" || toks[j].v === "[" || toks[j].v === "{") depth++;
      else if ((toks[j].v === ")" || toks[j].v === "]" || toks[j].v === "}") && --depth === 0) return j + 1;
    }
    return toks.length;
  };
  /** An address from k: one or more string literals next to each other. Null when there is none that can be read. */
  const address = (k: number): { uri: string; end: number } | null => {
    let j = k;
    let uri = "";
    while (is(j, "s") && !toks[j].dyn) uri += toks[j++].v;
    return j === k || toks[j]?.t === "s" ? null : { uri, end: j };
  };

  // Directives, which come before everything else. What cannot be read of one makes the file unparsed.
  let j = 0;
  for (;;) {
    while (is(j, "p", "@")) {
      // An annotation: @Name, @prefix.Name or @Name(…).
      j++;
      while (is(j, "id") || is(j, "p", ".")) j++;
      if (is(j, "p", "(")) j = after(j);
    }
    const tk = toks[j];
    if (tk?.t !== "id") break;
    const word = tk.v === "augment" && (is(j + 1, "id", "import") || is(j + 1, "id", "library")) ? toks[++j].v : tk.v;
    const wrong = { ...empty, unparsed: `has ${word === "import" || word === "export" ? "an" : "a"} ${word} on line ${tk.line} that cannot be read` };
    if (word === "library") {
      j++;
      let name = "";
      while (is(j, "id") || is(j, "p", ".")) name += toks[j++].v;
      if (name) library = name;
      const base = is(j, "s") ? address(j) : null;
      if (is(j, "s") && !base) return wrong;
      if (base) {
        add(base.uri, "part of", tk.line);
        j = base.end;
      }
      if (!is(j, "p", ";")) return wrong;
      j++;
      continue;
    }
    if (word === "part" && is(j + 1, "id", "of")) {
      j += 2;
      const base = address(j);
      if (base) {
        add(base.uri, "part of", tk.line);
        j = base.end;
      } else {
        let name = "";
        while (is(j, "id") || is(j, "p", ".")) name += toks[j++].v;
        if (!name) return wrong;
        add(name, "part of library", tk.line);
      }
      if (!is(j, "p", ";")) return wrong;
      j++;
      continue;
    }
    if (word !== "import" && word !== "export" && word !== "part") break;
    // A declaration named like a directive, such as `part() => 1;`, starts the code.
    if (!is(j + 1, "s") && !is(j + 1, "id", "augment")) {
      if (is(j + 1, "p", "(") || is(j + 1, "p", "=") || is(j + 1, "p", "<")) break;
      return wrong;
    }
    j += is(j + 1, "id", "augment") ? 2 : 1;
    const first = address(j);
    if (!first) return wrong;
    add(first.uri, word, tk.line);
    j = first.end;
    while (is(j, "id", "if") && is(j + 1, "p", "(")) {
      const other = address(after(j + 1));
      if (!other) return wrong;
      add(other.uri, word, tk.line);
      j = other.end;
    }
    while (is(j, "id") || is(j, "p", ",")) j++;
    if (!is(j, "p", ";")) return wrong;
    j++;
    if (imports.length > MAX_FOUND) return { ...empty, unparsed: `has more than ${MAX_FOUND} imports` };
  }

  // The rest of the code loads a library only through an isolate started from an address, or through mirrors.
  const mirrors = imports.some((m) => m.uri === "dart:mirrors");
  for (; j < toks.length; j++) {
    if (toks[j].t !== "id" || !is(j - 1, "p", ".")) continue;
    const { v, line } = toks[j];
    if (v === "spawnUri" && is(j - 2, "id", "Isolate")) {
      // Isolate.spawnUri(Uri.parse('package:shop/worker.dart'), …) names its library; a relative address is taken from
      // the program that runs, which is not known here.
      const uri = is(j + 1, "p", "(") && is(j + 2, "id", "Uri") && is(j + 3, "p", ".") && is(j + 4, "id", "parse") && is(j + 5, "p", "(") ? address(j + 6) : null;
      if (uri?.uri.startsWith("package:") && is(uri.end, "p", ")")) add(uri.uri, "import", line);
      else addOpaque(line, "address");
    } else if (v === "loadUri" && mirrors) addOpaque(line, "address");
  }
  if (imports.length > MAX_FOUND) return { ...empty, unparsed: `has more than ${MAX_FOUND} imports` };
  return { imports, opaque, ...(library !== undefined ? { library } : {}) };
}

export interface Pubspec {
  /** The folder it is in, "" for the root. */
  dir: string;
  name?: string;
  /** Path dependencies, by package name, to folders of the tree. */
  paths: Map<string, string>;
}

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/** A relative path from a folder, or null when it leads out of the repository. */
function join(dir: string, rel: string): string | null {
  const parts = dir ? dir.split("/") : [];
  for (const seg of rel.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg !== "..") parts.push(seg);
    else if (!parts.length) return null;
    else parts.pop();
  }
  return parts.join("/");
}

/** A plain or quoted YAML value, without the comment behind it. */
function scalar(text: string): string {
  const t = text.trim();
  const q = t[0];
  if (q === '"' || q === "'") {
    const end = t.indexOf(q, 1);
    return end === -1 ? "" : t.slice(1, end);
  }
  const hash = t.startsWith("#") ? 0 : t.search(/\s#/);
  return (hash === -1 ? t : t.slice(0, hash)).trim();
}

/** What a pubspec.yaml says that imports need: the package's name, and where its path dependencies are. Nothing else is read. */
export function parsePubspec(text: string, dir: string): Pubspec {
  const out: Pubspec = { dir, paths: new Map() };
  if (text.length > MAX_PUBSPEC) return out;
  let section = "";
  let entry = "";
  let entryIndent = -1;
  for (const raw of text.split("\n")) {
    if (raw.length > MAX_LINE) continue;
    const body = raw.trimStart();
    const indent = raw.length - body.length;
    const colon = body.indexOf(":");
    if (!body.trim() || body[0] === "#" || body[0] === "-" || colon === -1) continue;
    const key = scalar(body.slice(0, colon));
    const value = body.slice(colon + 1);
    if (indent === 0) {
      section = key;
      entry = "";
      entryIndent = -1;
      if (key === "name" && /^\w+$/.test(scalar(value))) out.name = scalar(value);
      continue;
    }
    if (section !== "dependencies" && section !== "dev_dependencies" && section !== "dependency_overrides") continue;
    if (entryIndent === -1) entryIndent = indent;
    const take = (path: string) => {
      const to = path && !path.startsWith("/") ? join(dir, path) : null;
      if (entry && to !== null) out.paths.set(entry, to);
    };
    if (indent === entryIndent) {
      entry = key;
      // shop_core: {path: ../core}
      const flow = /[{,]\s*path\s*:([^,}]*)/.exec(value);
      if (flow) take(scalar(flow[1]));
    } else if (key === "path") take(scalar(value));
  }
  return out;
}

export interface DartIndex {
  byDir: Map<string, Pubspec>;
  byName: Map<string, Pubspec[]>;
  /** Files by the name their `library` directive gives. */
  libraries: Map<string, string[]>;
  /** The package each folder belongs to, once it was looked up. */
  nearest: Map<string, Pubspec | undefined>;
  /** For names that very many packages have: their files, by their path in lib. */
  inLib: Map<string, Map<string, string[]>>;
}

export function dartIndex(pubspecs: Array<{ path: string; text: string }>, files: Array<{ file: string; scan: Pick<DartScan, "library"> }>): DartIndex {
  const index: DartIndex = { byDir: new Map(), byName: new Map(), libraries: new Map(), nearest: new Map(), inLib: new Map() };
  for (const { path, text } of pubspecs) {
    const p = parsePubspec(text, dirOf(path));
    index.byDir.set(p.dir, p);
    if (p.name) index.byName.set(p.name, [...(index.byName.get(p.name) ?? []), p]);
  }
  for (const { file, scan } of files) if (scan.library) index.libraries.set(scan.library, [...(index.libraries.get(scan.library) ?? []), file]);
  for (const [name, all] of index.byName) if (all.length > MAX_SAME_NAME) index.inLib.set(name, new Map());
  for (const { file } of index.inLib.size ? files : []) {
    for (let dir = dirOf(file); dir; dir = dirOf(dir)) {
      if (dir !== "lib" && !dir.endsWith("/lib")) continue;
      const named = index.inLib.get(index.byDir.get(dirOf(dir))?.name ?? "");
      const path = file.slice(dir.length + 1);
      if (named) named.set(path, [...(named.get(path) ?? []), file]);
    }
  }
  return index;
}

/** The pubspec.yaml of the package a file belongs to: the nearest one above it. */
export function pubspecOf(index: DartIndex, file: string): Pubspec | undefined {
  const start = dirOf(file);
  if (!index.nearest.has(start)) {
    let dir = start;
    while (dir && !index.byDir.has(dir)) dir = dirOf(dir);
    index.nearest.set(start, index.byDir.get(dir));
  }
  return index.nearest.get(start);
}

export interface DartResolved {
  files: string[];
  pkg?: string;
  unresolved?: boolean;
  /** The address leads to a file of the tree that is no Dart file by its name, so what it holds was not read. */
  hidden?: boolean;
}

const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** What an address or library name stands for in a file. `exists` knows every path of the tree, read or not. */
export function resolveDart(index: DartIndex, fileSet: ReadonlySet<string>, exists: (p: string) => boolean, file: string, imp: Pick<DartImport, "uri" | "kind">): DartResolved {
  if (imp.kind === "part of library") {
    const own = pubspecOf(index, file);
    const all = (index.libraries.get(imp.uri) ?? []).filter((f) => f !== file);
    const here = all.filter((f) => pubspecOf(index, f) === own);
    const files = here.length ? here : all;
    return files.length ? { files } : { files: [], unresolved: true };
  }
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(imp.uri)?.[1].toLowerCase();
  if (scheme && scheme !== "package") return { files: [], pkg: imp.uri };
  /** The files of paths that are there. */
  const at = (paths: Array<string | null>): DartResolved => {
    const there = paths.filter((p): p is string => p !== null);
    const files = [...new Set(there.filter((p) => fileSet.has(p)))];
    if (files.length) return { files };
    if (there.some((p) => exists(p))) return { files: [], hidden: true };
    return { files: [], ...(there.length && there.every(isGeneratedDart) ? {} : { unresolved: true }) };
  };
  if (!scheme) return at([imp.uri.startsWith("/") ? null : join(dirOf(file), decoded(imp.uri))]);
  const rest = imp.uri.slice(imp.uri.indexOf(":") + 1);
  const slash = rest.indexOf("/");
  const name = slash === -1 ? rest : rest.slice(0, slash);
  const path = slash === -1 ? "" : decoded(rest.slice(slash + 1));
  const own = pubspecOf(index, file);
  const dirs = own?.name === name ? [own.dir] : own?.paths.has(name) ? [own.paths.get(name)!] : (index.byName.get(name) ?? []).map((p) => p.dir);
  if (!dirs.length) return { files: [], pkg: name || imp.uri };
  if (dirs.length > MAX_SAME_NAME) {
    // One that no file has under that path could still be one that was not read: not known, never a pass.
    const files = index.inLib.get(name)?.get(path);
    return files ? { files } : { files: [], hidden: true };
  }
  return at(dirs.map((d) => join(d, `lib/${path}`)));
}
