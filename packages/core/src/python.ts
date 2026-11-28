/**
 * Python: what a .py file imports, and which files of the tree that is. Read with a tokenizer that knows Python's
 * strings (with their prefixes, triple quotes and the nested expressions of f-strings), comments, brackets and line
 * joining, so that text in a string or a comment is never taken for an import. Code it cannot read to its end, such as
 * a string or bracket that never closes or an import statement that is cut short, is unparsed: an error, never a pass.
 * Pure, and runs anywhere.
 */
import { MAX_CODE, TOO_LARGE } from "./parse.js";
import type { OpaqueImport } from "./imports.js";

export interface PyImport {
  /** Leading dots: 0 for an absolute import. */
  level: number;
  /** The dotted module after the dots, possibly empty for `from . import x`. */
  module: string;
  /** For `from M import a, b`: the names, which may be submodules. `*` is left out. */
  names: string[];
  line: number;
}

export interface PyScan {
  imports: PyImport[];
  opaque: OpaqueImport[];
  unparsed?: string;
}

/** The most imports and opaque uses one file keeps. More would say nothing new. */
const MAX_FOUND = 5000;
const MAX_OPAQUE = 1000;

type Tok = { t: "name" | "op" | "str" | "nl" | "num"; v: string; line: number };

const NAME_START = /[\p{L}\p{Nl}_]/u;
const NAME_PART = /[\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}_]/u;
const STRING_PREFIX = /^(?:r|u|b|br|rb|f|fr|rf|t|tr|rt)$/i;

class Unreadable extends Error {}

const MAX_NESTED = 200;

/**
 * The encodings a coding declaration may name that read every ASCII character as ASCII, as the text Voxium is given
 * does. Another, such as utf-7, could spell an import in other bytes, so a file that declares one cannot be read.
 */
const KNOWN_CODING = /^(?:utf[-_]?8(?:[-_]sig)?|u8|ascii|us[-_]ascii|latin[-_]?1|iso[-_]?8859[-_]?(?:1|15)|l1|cp1252|windows[-_]1252)$/i;

/** The encoding the first two lines declare, as Python looks for it, or undefined. */
function codingOf(code: string): string | undefined {
  for (const line of code.split("\n", 2)) {
    if (!/^[ \t\f]*(?:#|$)/.test(line)) break;
    const m = /^[ \t\f]*#.*?coding[:=][ \t]*([-\w.]+)/.exec(line);
    if (m) return m[1];
  }
  return undefined;
}

/** The tokens of the code, with a "nl" token at the end of each logical line, and the lines where an f-string's fields load code. */
function tokenize(code: string): { toks: Tok[]; inner: number[] } {
  const out: Tok[] = [];
  /** Lines where a name in an f-string's field loads a module or runs text, which no statement shows. */
  const inner: number[] = [];
  let i = 0;
  let line = 1;
  let depth = 0;
  /** How deep f-strings are nested in f-strings, which is read with recursion. */
  let nested = 0;
  const n = code.length;
  const push = (t: Tok["t"], v: string, at = line) => {
    out.push({ t, v, line: at });
  };

  /** Skip a string that starts at i with its quote. fmt: an f- or t-string, whose braces hold code. raw: backslashes are text. */
  const string = (fmt: boolean, raw = false): void => {
    const q = code[i];
    const triple = code.startsWith(q.repeat(3), i);
    const end = triple ? q.repeat(3) : q;
    i += end.length;
    for (;;) {
      if (i >= n) throw new Unreadable("has a string that is not closed");
      const c = code[i];
      if (c === "\\") {
        // In an f-string a backslash never hides a brace: `\{` still opens a field, as Python reads it. Only the named
        // escape \N{...} of a string that is not raw holds braces that are not code.
        if (fmt && code[i + 1] === "{") {
          i++;
          continue;
        }
        if (fmt && !raw && code[i + 1] === "N" && code[i + 2] === "{") {
          const close = /^[A-Za-z0-9 \-]{1,100}\}/.exec(code.slice(i + 3, i + 110));
          if (!close) throw new Unreadable("has a \\N escape that is not closed");
          i += 3 + close[0].length;
          continue;
        }
        if (code[i + 1] === "\n") line++;
        i += 2;
        continue;
      }
      if (code.startsWith(end, i)) {
        i += end.length;
        return;
      }
      if (c === "\n") {
        if (!triple) throw new Unreadable("has a string that is not closed");
        line++;
        i++;
        continue;
      }
      if (fmt && c === "{") {
        if (code[i + 1] === "{") {
          i += 2;
          continue;
        }
        i++;
        expression(q, triple, raw);
        continue;
      }
      i++;
    }
  };

  /**
   * Read the field in braces of an f-string, up to its closing brace: code, with its own strings and brackets, then from a
   * colon at its top a format spec, which is text with nested fields. A name in it that loads a module is noted, since
   * no statement shows it.
   */
  const expression = (quote: string, triple: boolean, raw: boolean): void => {
    if (++nested > MAX_NESTED) throw new Unreadable("is nested too deeply");
    let brackets = 0;
    for (;;) {
      if (i >= n) throw new Unreadable("has an f-string that is not closed");
      const c = code[i];
      if (c === "\n") line++;
      if ("([{".includes(c)) brackets++;
      else if (")]}".includes(c)) {
        if (brackets === 0) {
          if (c !== "}") throw new Unreadable("has an f-string field that closes a bracket that was not opened");
          i++;
          break;
        }
        brackets--;
      } else if (c === ":" && brackets === 0) {
        // The format spec: text up to the field's end, where only braces mean something.
        i++;
        spec(quote, triple, raw);
        break;
      } else if (c === "'" || c === '"') {
        string(false);
        continue;
      } else if (NAME_START.test(c)) {
        const start = i;
        while (i < n && NAME_PART.test(code[i])) i++;
        const word = code.slice(start, i);
        if ((code[i] === "'" || code[i] === '"') && STRING_PREFIX.test(word)) {
          string(/[ft]/i.test(word), /r/i.test(word));
            continue;
        }
        const name = /^[\x00-\x7f]*$/.test(word) ? word : word.normalize("NFKC");
        if (DYNAMIC.has(name) || RUNS_TEXT.has(name) || (name === "path" && /\bsys\s*\.\s*$/.test(code.slice(Math.max(0, start - 40), start)))) inner.push(line);
        continue;
      } else if (c === "#") throw new Unreadable("has a comment inside an f-string expression");
      else if (c === "\\" && !raw) throw new Unreadable("has a backslash inside an f-string expression");
      i++;
    }
    nested--;
  };

  /** The format spec of a field, after its colon: text and nested fields, to the field's closing brace. */
  const spec = (quote: string, triple: boolean, raw: boolean): void => {
    for (;;) {
      if (i >= n) throw new Unreadable("has an f-string that is not closed");
      const c = code[i];
      if (c === "}") {
        i++;
        return;
      }
      if (c === "{") {
        i++;
        expression(quote, triple, raw);
        continue;
      }
      if (c === "\n") {
        if (!triple) throw new Unreadable("has a string that is not closed");
        line++;
      }
      // The f-string's own quote cannot be in its format spec: what follows is not text Voxium can be sure of.
      if (c === quote && (!triple || code.startsWith(quote.repeat(3), i))) throw new Unreadable("has an f-string whose format spec is not closed");
      if (c === "\\") {
        if (code[i + 1] === "\n") line++;
        i += 2;
        continue;
      }
      i++;
    }
  };

  while (i < n) {
    const c = code[i];
    if (c === "\n") {
      if (depth === 0 && out.length && out[out.length - 1].t !== "nl") push("nl", "\n");
      line++;
      i++;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r" || c === "\f" || c === "\v") {
      i++;
      continue;
    }
    if (c === "#") {
      while (i < n && code[i] !== "\n") i++;
      continue;
    }
    if (c === "\\") {
      // Joins this line to the next.
      const next = code.slice(i + 1).match(/^\r?\n/);
      if (!next) throw new Unreadable("has a backslash outside a string that does not end a line");
      i += 1 + next[0].length;
      line++;
      continue;
    }
    if (c === "'" || c === '"') {
      const at = line;
      string(false);
      push("str", "", at);
      continue;
    }
    if (NAME_START.test(c)) {
      const start = i;
      i++;
      while (i < n && NAME_PART.test(code[i])) i++;
      const word = code.slice(start, i);
      if ((code[i] === "'" || code[i] === '"') && STRING_PREFIX.test(word)) {
        const at = line;
        string(/[ft]/i.test(word), /r/i.test(word));
        push("str", "", at);
        continue;
      }
      // Python reads names in NFKC, so a name in other letters that read the same is the same name, keywords too.
      push("name", /^[\x00-\x7f]*$/.test(word) ? word : word.normalize("NFKC"));
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(code[i + 1] ?? ""))) {
      const m = /^(?:0[xXoObB][\da-fA-F_]+|[\d_]*\.?[\d_]+(?:[eE][+-]?\d+)?[jJ]?|\d[\d_]*\.)/.exec(code.slice(i, i + 200));
      i += m ? m[0].length : 1;
      push("num", "");
      continue;
    }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) {
      if (depth === 0) throw new Unreadable("closes a bracket that was not opened");
      depth--;
    }
    push("op", c);
    i++;
  }
  if (depth !== 0) throw new Unreadable("has a bracket that is not closed");
  push("nl", "\n");
  return { toks: out, inner };
}

const IDENT = /^[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}_]*$/u;
/** Functions that load a module by a name worked out when the code runs. Naming one at all is opaque, as an alias can call it. */
const DYNAMIC = new Set(["__import__", "import_module", "spec_from_file_location", "spec_from_loader", "module_from_spec", "run_module", "run_path", "load_source", "load_module", "SourceFileLoader", "find_spec"]);
/** Builtins that run code from a string, which may import anything. Only a call of the builtin itself counts. */
const RUNS_TEXT = new Set(["exec", "eval", "compile"]);

/** What a Python file imports. */
export function scanPython(code: string): PyScan {
  const out: PyScan = { imports: [], opaque: [] };
  if (code.length > MAX_CODE) return { ...out, unparsed: TOO_LARGE };
  const coding = codingOf(code.replace(/^﻿/, "").replace(/\r\n?/g, "\n"));
  if (coding !== undefined && !KNOWN_CODING.test(coding)) return { ...out, unparsed: `declares the encoding ${coding.slice(0, 40)}, which Voxium cannot read` };
  let toks: Tok[];
  try {
    const read = tokenize(code.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"));
    toks = read.toks;
    for (const line of read.inner) if (out.opaque.length < MAX_OPAQUE) out.opaque.push({ line, kind: "import" });
  } catch (err) {
    if (err instanceof Unreadable) return { ...out, unparsed: err.message };
    throw err;
  }
  let k = 0;
  const peek = (d = 0) => toks[k + d];
  const isOp = (t: Tok | undefined, v: string) => t?.t === "op" && t.v === v;
  const fail = (why: string): never => {
    throw new Unreadable(why);
  };
  const dotted = (): string => {
    const parts: string[] = [];
    for (;;) {
      const t = peek();
      if (t?.t !== "name" || !IDENT.test(t.v)) fail("has an import that names no module");
      parts.push(t.v);
      k++;
      if (!isOp(peek(), ".")) return parts.join(".");
      k++;
    }
  };
  const alias = () => {
    if (peek()?.t === "name" && peek().v === "as") {
      k++;
      if (peek()?.t !== "name") fail("has an import with an alias that is not a name");
      k++;
    }
  };
  const add = (imp: PyImport) => {
    // Leaving some out would hide them, so a file with more is not read at all.
    if (out.imports.length === MAX_FOUND) fail("has too many imports to be read");
    out.imports.push(imp);
  };

  try {
    for (; k < toks.length; k++) {
      const t = toks[k];
      const prev = toks[k - 1];
      const starts = !prev || prev.t === "nl" || isOp(prev, ";") || isOp(prev, ":");
      const attribute = isOp(prev, ".");
      const own = attribute && ["self", "cls"].includes(toks[k - 2]?.v ?? "");
      const defined = prev?.t === "name" && (prev.v === "def" || prev.v === "class");
      const dynamic = t.t === "name" && !own && !defined && (DYNAMIC.has(t.v) || (!attribute && RUNS_TEXT.has(t.v) && isOp(toks[k + 1], "(")));
      // sys.path changed: an import may then load any folder.
      const searchPath = t.t === "name" && t.v === "path" && attribute && toks[k - 2]?.v === "sys" && (isOp(toks[k + 1], "[") || isOp(toks[k + 1], "=") || isOp(toks[k + 1], "+") || (isOp(toks[k + 1], ".") && ["insert", "append", "extend", "clear", "remove", "pop"].includes(toks[k + 2]?.v ?? "")));
      if (dynamic || searchPath) {
        if (out.opaque.length < MAX_OPAQUE) out.opaque.push({ line: t.line, kind: "import" });
        if (!starts) continue;
      }
      if (!starts || t.t !== "name") continue;
      if (t.v === "import") {
        k++;
        for (;;) {
          add({ level: 0, module: dotted(), names: [], line: t.line });
          alias();
          if (!isOp(peek(), ",")) break;
          k++;
        }
        if (peek()?.t !== "nl" && !isOp(peek(), ";")) fail("has an import statement that does not end where it should");
        k--;
        continue;
      }
      if (t.v === "from") {
        // `from` starts a statement only as an import; anywhere else it is part of yield from or raise ... from.
        k++;
        let level = 0;
        while (isOp(peek(), ".")) {
          level++;
          k++;
        }
        const module = peek()?.t === "name" && peek().v !== "import" ? dotted() : "";
        if (!level && !module) fail("has a from-import that names no module");
        if (peek()?.t !== "name" || peek().v !== "import") fail("has a from statement without import");
        k++;
        const names: string[] = [];
        if (isOp(peek(), "*")) k++;
        else {
          const paren = isOp(peek(), "(");
          if (paren) k++;
          for (;;) {
            if (paren && isOp(peek(), ")")) break;
            const nm = peek();
            if (nm?.t !== "name" || !IDENT.test(nm.v)) fail("has a from-import that names nothing");
            names.push(nm.v);
            k++;
            alias();
            if (!isOp(peek(), ",")) break;
            k++;
          }
          if (paren) {
            if (!isOp(peek(), ")")) fail("has a from-import whose bracket is not closed");
            k++;
          }
          if (!names.length) fail("has a from-import that names nothing");
        }
        if (peek()?.t !== "nl" && !isOp(peek(), ";")) fail("has an import statement that does not end where it should");
        add({ level, module, names, line: t.line });
        if (names.some((nm) => DYNAMIC.has(nm) || RUNS_TEXT.has(nm)) && out.opaque.length < MAX_OPAQUE) out.opaque.push({ line: t.line, kind: "import" });
        k--;
      }
    }
  } catch (err) {
    if (err instanceof Unreadable) return { ...out, unparsed: err.message };
    throw err;
  }
  return out;
}

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const join = (a: string, b: string) => (a && b ? `${a}/${b}` : a || b);

/** The file a dotted module name is under a folder: a module file, or a package's __init__.py. */
function moduleFile(fileSet: ReadonlySet<string>, dir: string, dottedName: string): string | undefined {
  const base = join(dir, dottedName.split(".").join("/"));
  if (!base) return fileSet.has("__init__.py") ? "__init__.py" : undefined;
  if (fileSet.has(`${base}.py`)) return `${base}.py`;
  if (fileSet.has(`${base}/__init__.py`)) return `${base}/__init__.py`;
  return undefined;
}

/** The folders of a tree that hold Python code, at any depth, worked out once a tree. */
const dirsOf = new WeakMap<ReadonlySet<string>, Set<string>>();
/** Whether a folder of the tree holds Python code, as a namespace package without an __init__.py does. */
function hasPackage(fileSet: ReadonlySet<string>, prefix: string): boolean {
  let dirs = dirsOf.get(fileSet);
  if (!dirs) {
    dirs = new Set();
    for (const f of fileSet) {
      if (!f.endsWith(".py")) continue;
      for (let d = dirOf(f); d && !dirs.has(d); d = dirOf(d)) dirs.add(d);
    }
    dirsOf.set(fileSet, dirs);
  }
  return dirs.has(prefix);
}

/** The folders that hold a top level package, worked out once a tree. */
const packageRootsOf = new WeakMap<ReadonlySet<string>, string[]>();
/**
 * The folders Python would be run from, for the packages they hold: each folder with a package (a folder with an
 * __init__.py) that is not itself in a package, such as backend/ for backend/app/__init__.py. Without them, a project in
 * a sub folder would import its own code by names taken for packages from outside, and its rules would not be checked.
 */
function packageRoots(fileSet: ReadonlySet<string>): string[] {
  let roots = packageRootsOf.get(fileSet);
  if (!roots) {
    const found = new Set<string>();
    for (const f of fileSet) {
      if (!f.endsWith("/__init__.py")) continue;
      const pkg = dirOf(f);
      const parent = dirOf(pkg);
      if (!fileSet.has(join(parent, "__init__.py"))) found.add(parent);
    }
    roots = [...found].sort();
    packageRootsOf.set(fileSet, roots);
  }
  return roots;
}

export interface PyResolved {
  /** Files of the tree it loads. */
  files: string[];
  /** The top level name of a package from outside the tree, when it is not in the tree. */
  pkg?: string;
  /** A relative import, or one into a package of the tree, that leads to no file. */
  unresolved: boolean;
}

/**
 * The files an import loads. An absolute name is looked for under each root (the repository, src/, and each folder that
 * holds a top level package), a relative one
 * from the file's package. `from M import a` loads M and, when they are modules, M.a. A name found under no root is a
 * package from outside, by its first part, unless a folder of that name holds Python code, when it is unresolved.
 */
export function resolvePython(fileSet: ReadonlySet<string>, from: string, imp: PyImport, roots: string[]): PyResolved {
  const files = new Set<string>();
  const bases: string[] = [];
  if (imp.level > 0) {
    let dir = dirOf(from);
    for (let up = 1; up < imp.level; up++) {
      if (!dir) return { files: [], unresolved: true };
      dir = dirOf(dir);
    }
    bases.push(dir);
  } else {
    // Run as a script, a file finds the modules next to it first. That counts too, so it cannot be used to hide one.
    bases.push(...new Set([...roots, ...packageRoots(fileSet), dirOf(from)]));
  }
  let found = false;
  for (const dir of bases) {
    const target = imp.module ? moduleFile(fileSet, dir, imp.module) : imp.level > 0 ? (fileSet.has(join(dir, "__init__.py")) ? join(dir, "__init__.py") : undefined) : undefined;
    if (target) {
      files.add(target);
      found = true;
    }
    const pkgDir = join(dir, imp.module.split(".").join("/"));
    const namespace = imp.module || imp.level > 0 ? (pkgDir ? hasPackage(fileSet, pkgDir) : true) : false;
    if (namespace) found = true;
    for (const name of imp.names) {
      const sub = moduleFile(fileSet, pkgDir, name);
      if (sub) {
        files.add(sub);
        found = true;
      }
    }
  }
  files.delete(from);
  if (found || files.size) return { files: [...files].sort(), unresolved: false };
  if (imp.level > 0) return { files: [], unresolved: true };
  const top = imp.module.split(".")[0];
  if (bases.some((r) => moduleFile(fileSet, r, top) !== undefined || hasPackage(fileSet, join(r, top)))) return { files: [], unresolved: true };
  return { files: [], pkg: top, unresolved: false };
}

/**
 * What a Python file that is a link to another stands for: an import of the file it leads to, by its dotted name from
 * the root of the repository. Where that is not a name Python could import, the file cannot be read, so the link is an
 * error and never a way around the rules.
 */
export function pythonLinkText(target: string): string {
  const parts = target.replace(/\.py$/, "").split("/");
  if (parts[parts.length - 1] === "__init__") parts.pop();
  return parts.length && parts.every((p) => IDENT.test(p)) ? `import ${parts.join(".")}\n` : "(\n";
}
