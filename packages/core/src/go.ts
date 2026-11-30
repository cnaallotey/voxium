/**
 * Go: what a .go file imports, and which files of the tree that is. Read with a tokenizer that knows Go's comments,
 * interpreted and raw strings and runes, so text in a string or a comment is never taken for an import. An import path
 * resolves through the go.mod above the file: under its module path it is a package folder of the tree, also through a
 * local replace directive or a vendor folder, and anything else is a package from outside. Code it cannot read to its
 * end is unparsed: an error, never a pass. Pure, and runs anywhere.
 */
import { MAX_CODE, TOO_LARGE } from "./parse.js";
import type { OpaqueImport } from "./imports.js";

export interface GoImport {
  path: string;
  line: number;
}

export interface GoScan {
  imports: GoImport[];
  opaque: OpaqueImport[];
  unparsed?: string;
}

const MAX_FOUND = 5000;
const MAX_OPAQUE = 1000;

class Unreadable extends Error {}

/** The value of an interpreted string literal of an import path, or an error for an escape Voxium does not read. */
function unquote(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c !== "\\") {
      out += c;
      continue;
    }
    const n = raw[++i];
    const simple: Record<string, string> = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", '"': '"' };
    if (n in simple) out += simple[n];
    else if (n === "x" && /^[0-9a-fA-F]{2}$/.test(raw.slice(i + 1, i + 3))) {
      out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 3), 16));
      i += 2;
    } else if ((n === "u" || n === "U") && new RegExp(`^[0-9a-fA-F]{${n === "u" ? 4 : 8}}$`).test(raw.slice(i + 1, i + 1 + (n === "u" ? 4 : 8)))) {
      const len = n === "u" ? 4 : 8;
      out += String.fromCodePoint(parseInt(raw.slice(i + 1, i + 1 + len), 16));
      i += len;
    } else if (/^[0-7]{3}$/.test(raw.slice(i, i + 3))) {
      out += String.fromCharCode(parseInt(raw.slice(i, i + 3), 8));
      i += 2;
    } else throw new Unreadable("has an import path with an escape that cannot be read");
  }
  return out;
}

type Tok = { t: "word" | "str" | "op"; v: string; line: number };

const KEYWORDS = new Set(["break", "case", "chan", "const", "continue", "default", "defer", "else", "fallthrough", "for", "func", "go", "goto", "if", "import", "interface", "map", "package", "range", "return", "select", "struct", "switch", "type", "var"]);
/** The keywords after which a line end ends a statement. */
const ENDS = new Set(["break", "continue", "fallthrough", "return"]);

/**
 * Go ends a statement at a line end after a name, a literal, a closing bracket or one of four keywords, and only then:
 * after "import" the path may be on the next line.
 */
function endsStatement(last: Tok | undefined): boolean {
  return !!last && (last.t === "str" || (last.t === "op" && ")]}".includes(last.v)) || (last.t === "word" && (!KEYWORDS.has(last.v) || ENDS.has(last.v))));
}

/** What a Go file imports. A file that imports "plugin", or links to another package's names, loads code it does not name. */
export function scanGo(code: string): GoScan {
  const out: GoScan = { imports: [], opaque: [] };
  if (code.length > MAX_CODE) return { ...out, unparsed: TOO_LARGE };
  const src = code.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const toks: Tok[] = [];
  const opaque = (line: number) => out.opaque.length < MAX_OPAQUE && out.opaque.push({ line, kind: "import" });
  let i = 0;
  let line = 1;
  try {
    while (i < src.length) {
      const c = src[i];
      if (c === "\n") {
        if (endsStatement(toks[toks.length - 1])) toks.push({ t: "op", v: ";", line });
        line++;
        i++;
        continue;
      }
      if (c === " " || c === "\t" || c === "\f" || c === "\v") {
        i++;
        continue;
      }
      if (src.startsWith("//", i)) {
        const end = src.indexOf("\n", i);
        const text = src.slice(i, end === -1 ? src.length : end);
        // go:linkname reaches the unexported names of another package, past what its imports say.
        if (/^\/\/go:linkname\b/.test(text)) opaque(line);
        i = end === -1 ? src.length : end;
        continue;
      }
      if (src.startsWith("/*", i)) {
        const end = src.indexOf("*/", i + 2);
        if (end === -1) throw new Unreadable("has a comment that is not closed");
        const body = src.slice(i, end + 2);
        const lines = body.split("\n").length - 1;
        // A comment over lines acts like a line end, so it ends a statement only where a line end would.
        if (lines && endsStatement(toks[toks.length - 1])) toks.push({ t: "op", v: ";", line });
        line += lines;
        i = end + 2;
        continue;
      }
      if (c === '"') {
        let j = i + 1;
        while (j < src.length && src[j] !== '"') {
          if (src[j] === "\n") throw new Unreadable("has a string that is not closed");
          j += src[j] === "\\" ? 2 : 1;
        }
        if (j >= src.length) throw new Unreadable("has a string that is not closed");
        toks.push({ t: "str", v: src.slice(i + 1, j), line });
        i = j + 1;
        continue;
      }
      if (c === "`") {
        const end = src.indexOf("`", i + 1);
        if (end === -1) throw new Unreadable("has a raw string that is not closed");
        const body = src.slice(i + 1, end);
        toks.push({ t: "str", v: `\u0000${body}`, line });
        line += body.split("\n").length - 1;
        i = end + 1;
        continue;
      }
      if (c === "'") {
        let j = i + 1;
        while (j < src.length && src[j] !== "'") {
          if (src[j] === "\n") throw new Unreadable("has a rune that is not closed");
          j += src[j] === "\\" ? 2 : 1;
        }
        if (j >= src.length) throw new Unreadable("has a rune that is not closed");
        toks.push({ t: "str", v: "", line });
        i = j + 1;
        continue;
      }
      if (/[\p{L}_]/u.test(c)) {
        let j = i + 1;
        while (j < src.length && /[\p{L}\p{Nd}_]/u.test(src[j])) j++;
        toks.push({ t: "word", v: src.slice(i, j), line });
        i = j;
        continue;
      }
      toks.push({ t: "op", v: c, line });
      i++;
    }
    if (toks.length && toks[toks.length - 1].v !== ";") toks.push({ t: "op", v: ";", line });

    const pathOf = (t: Tok): string => (t.v.startsWith("\u0000") ? t.v.slice(1) : unquote(t.v));
    const add = (t: Tok) => {
      if (out.imports.length === MAX_FOUND) throw new Unreadable("has too many imports to be read");
      const path = pathOf(t);
      if (!path || /[\s\\]/.test(path)) throw new Unreadable("has an import path that is not valid");
      out.imports.push({ path, line: t.line });
      if (path === "plugin") opaque(t.line);
    };
    /** One import spec: an optional name, ".", or "_", then the path. */
    const spec = (k: number): number => {
      let t = toks[k];
      if (t?.t === "word" || (t?.t === "op" && t.v === ".")) t = toks[++k];
      if (t?.t !== "str") throw new Unreadable("has an import that names no path");
      add(t);
      return k + 1;
    };
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k];
      if (t.t !== "word" || t.v !== "import") continue;
      // `import` is a keyword: it starts an import declaration wherever it is.
      const next = toks[k + 1];
      if (next?.t === "op" && next.v === "(") {
        let j = k + 2;
        for (;;) {
          const n = toks[j];
          if (!n) throw new Unreadable("has an import block that is not closed");
          if (n.t === "op" && n.v === ")") break;
          if (n.t === "op" && n.v === ";") {
            j++;
            continue;
          }
          j = spec(j);
          const after = toks[j];
          if (!(after?.t === "op" && (after.v === ";" || after.v === ")"))) throw new Unreadable("has an import block that cannot be read");
        }
        k = j;
      } else {
        k = spec(k + 1) - 1;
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
function normalize(p: string): string | null {
  const out: string[] = [];
  for (const part of p.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(part);
  }
  return out.join("/");
}

/** go.mod and go.work, which say what a Go import path stands for. Go reads them in any folder, node_modules too, but not in vendor. */
export const isGoModPath = (p: string) => /(?:^|\/)go\.(?:mod|work)$/.test(p) && !p.split("/").slice(0, -1).some((d) => d === "vendor" || d === ".git");

type ModTok = { v: string; punct?: true };

/** The tokens of one line of a go.mod or go.work, as Go's modfile reads them: words, quoted strings and brackets. */
function modTokens(line: string): ModTok[] {
  const out: ModTok[] = [];
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (line.startsWith("//", i)) break;
    if ("()[]{},".includes(c)) {
      out.push({ v: c, punct: true });
      i++;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < line.length && line[j] !== '"') j += line[j] === "\\" ? 2 : 1;
      if (j >= line.length) throw new Unreadable("has a string that is not closed");
      out.push({ v: unquote(line.slice(i + 1, j)) });
      i = j + 1;
      continue;
    }
    if (c === "`") {
      const end = line.indexOf("`", i + 1);
      if (end === -1) throw new Unreadable("has a string that is not closed");
      out.push({ v: line.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    let j = i;
    while (j < line.length && !/\s/.test(line[j]) && !"()[]{},\"`".includes(line[j]) && !line.startsWith("//", j)) j++;
    out.push({ v: line.slice(i, j) });
    i = j;
  }
  return out;
}

/** The lines of a go.mod or go.work, each with the verb of its block in front when it is in one: `use(` as `use (`. */
function modLines(text: string): ModTok[][] {
  const out: ModTok[][] = [];
  let block: ModTok | null = null;
  const is = (t: ModTok | undefined, v: string) => !!t?.punct && t.v === v;
  for (const raw of text.split("\n")) {
    const toks = modTokens(raw);
    if (!toks.length) continue;
    if (block) {
      if (toks.length === 1 && is(toks[0], ")")) block = null;
      else out.push([block, ...toks]);
      continue;
    }
    if (toks.length >= 2 && !toks[0].punct && is(toks[1], "(")) {
      if (toks.length === 2) block = toks[0];
      else if (!(toks.length === 3 && is(toks[2], ")"))) throw new Unreadable("has a block that cannot be read");
      continue;
    }
    out.push(toks);
  }
  if (block) throw new Unreadable("has a block that is not closed");
  return out;
}

/** What a replace directive puts in place of a module path: a folder of the tree, another module path, or a folder that cannot be found. */
export interface GoReplace {
  from: string;
  /** The folder of the tree that replaces it. */
  dir?: string;
  /** The module path that replaces it: a package from outside. */
  to?: string;
  /** Why the folder that replaces it is not one of the tree. */
  problem?: string;
}

/** Go's modfile.IsDirectoryPath: a replacement that is a folder, in Unix or Windows syntax, rather than a module path. */
const isDirectoryPath = (t: string) => t === "." || t === ".." || /^\.\.?[/\\]/.test(t) || /^[/\\]/.test(t) || /^[A-Za-z]:/.test(t);

/** A folder named in a go.mod or go.work, as a folder of the tree, or why it is not one. */
function localDir(target: string, dir: string): { dir: string } | { problem: string } {
  if (/^[/\\]|^[A-Za-z]:/.test(target) || target.includes("\\")) return { problem: `${target}, an absolute or Windows path, which cannot be found in the project` };
  const local = normalize(join(dir, target));
  return local === null ? { problem: `${target}, a folder outside the project` } : { dir: local };
}

/** One replace directive, `from [version] => to [version]`. Null when it is not one. */
function parseReplace(args: ModTok[], dir: string): GoReplace | null {
  if (args.some((t) => t.punct)) return null;
  const words = args.map((t) => t.v);
  const at = words.indexOf("=>");
  const right = words.length - at - 1;
  if (at < 1 || at > 2 || right < 1 || right > 2) return null;
  const target = words[at + 1];
  if (!isDirectoryPath(target)) return { from: words[0], to: target };
  return { from: words[0], ...localDir(target, dir) };
}

export interface GoMod {
  module: string;
  /** Its replace directives, in order. */
  replace: GoReplace[];
}

/** The module path and the replace directives of a go.mod. Null when it names no module or cannot be read. */
export function parseGoMod(text: string, dir: string): GoMod | null {
  try {
    let module: string | null = null;
    const replace: GoReplace[] = [];
    for (const [verb, ...args] of modLines(text)) {
      if (verb.punct) continue;
      if (verb.v === "module") {
        if (args.length !== 1 || args[0].punct) return null;
        module = args[0].v;
      } else if (verb.v === "replace") {
        const r = parseReplace(args, dir);
        if (!r) return null;
        replace.push(r);
      }
    }
    return module ? { module, replace } : null;
  } catch (err) {
    if (err instanceof Unreadable) return null;
    throw err;
  }
}

export interface GoWork {
  /** The module folders of the tree it uses. */
  use: string[];
  /** Its replace directives, which come before those of each go.mod. */
  replace: GoReplace[];
  /** Why it uses a folder that is not one of the tree. */
  problem?: string;
}

/** The module folders and the replace directives of a go.work. Null when it cannot be read. */
export function parseGoWork(text: string, dir: string): GoWork | null {
  try {
    const work: GoWork = { use: [], replace: [] };
    for (const [verb, ...args] of modLines(text)) {
      if (verb.punct) continue;
      if (verb.v === "use") {
        if (args.length !== 1 || args[0].punct) return null;
        const local = localDir(args[0].v, dir);
        if ("dir" in local) work.use.push(local.dir);
        else work.problem ??= `uses ${local.problem}`;
      } else if (verb.v === "replace") {
        const r = parseReplace(args, dir);
        if (!r) return null;
        work.replace.push(r);
      }
    }
    return work;
  } catch (err) {
    if (err instanceof Unreadable) return null;
    throw err;
  }
}

export interface GoResolved {
  /** The Go files the import loads, sorted. */
  files: string[];
  /** The package folder of the tree they are in. */
  dir?: string;
  /** The import path as a package, for deny_external: for a path from outside, and one that a replace, a workspace or a vendor folder resolves. */
  pkg?: string;
  /** The module path a replace directive puts in its place, also a package. */
  also?: string;
  /** Why the import names no package Go could build, so that what the file imports is not known. */
  problem?: string;
}

/** The Go files of a folder, not of its sub folders, without the tests: what importing the package loads. */
function packageFiles(goFiles: ReadonlyMap<string, string[]>, dir: string): string[] {
  return (goFiles.get(dir) ?? []).filter((f) => !f.endsWith("_test.go"));
}

export interface GoContext {
  /** Go files by folder, each list sorted. */
  byDir: Map<string, string[]>;
  /** Each go.mod of the tree by its folder, null when it cannot be read. */
  mods: Map<string, GoMod | null>;
  /** Each go.work by its folder, null when it cannot be read. */
  works: Map<string, GoWork | null>;
}

function addModFile(ctx: Pick<GoContext, "mods" | "works">, p: string, text: string | undefined): void {
  if (p.endsWith("go.work")) ctx.works.set(dirOf(p), text === undefined ? null : parseGoWork(text, dirOf(p)));
  else ctx.mods.set(dirOf(p), text === undefined ? null : parseGoMod(text, dirOf(p)));
}

export function goContext(paths: Iterable<string>, read: (p: string) => string | undefined): GoContext {
  const ctx: GoContext = { byDir: new Map(), mods: new Map(), works: new Map() };
  for (const p of paths) {
    if (p.endsWith(".go") && !p.startsWith(".git/") && !p.includes("/.git/")) {
      const d = dirOf(p);
      const list = ctx.byDir.get(d);
      if (list) list.push(p);
      else ctx.byDir.set(d, [p]);
    }
    if (isGoModPath(p)) addModFile(ctx, p, read(p));
  }
  // In path order, so that edges and what is reported of them do not depend on the order the paths came in.
  for (const list of ctx.byDir.values()) list.sort();
  return ctx;
}

/** The same Go files, with the go.mod and go.work files of other contents, such as those of the commit a change started from. */
export function goContextWith(ctx: GoContext, files: Record<string, string>): GoContext {
  const out: GoContext = { byDir: ctx.byDir, mods: new Map(), works: new Map() };
  for (const p of Object.keys(files).sort()) if (isGoModPath(p)) addModFile(out, p, files[p]);
  return out;
}

/** The go.mod that a Go file belongs to: the nearest above it. Undefined when there is none. */
export function modOf(ctx: GoContext, file: string): { dir: string; mod: GoMod | null } | undefined {
  for (let d = dirOf(file); ; d = dirOf(d)) {
    if (ctx.mods.has(d)) return { dir: d, mod: ctx.mods.get(d)! };
    if (!d) return undefined;
  }
}

/** The go.work above a folder, as go looks for one. Undefined when there is none; null when it cannot be read. */
export function workOf(ctx: GoContext, dir: string): GoWork | null | undefined {
  for (let d = dir; ; d = dirOf(d)) {
    if (ctx.works.has(d)) return ctx.works.get(d)!;
    if (!d) return undefined;
  }
}

/** The module of a Go file, with what its imports resolve through, or why they cannot be resolved. */
export function goModuleOf(ctx: GoContext, file: string): { dir: string; mod: GoMod } | { problem: string; noMod?: true } {
  const found = modOf(ctx, file);
  if (!found) return { problem: "has no go.mod above it, so its imports cannot be resolved", noMod: true };
  if (!found.mod) return { problem: "is in a module whose go.mod could not be read" };
  const work = workOf(ctx, found.dir);
  if (work === null) return { problem: "is in a workspace whose go.work could not be read" };
  if (work?.problem) return { problem: `is in a workspace whose go.work ${work.problem}` };
  for (const d of work?.use ?? []) {
    // Go refuses a workspace with a module it cannot load, and its module path could be any import.
    const m = ctx.mods.get(d);
    if (m === null) return { problem: `is in a workspace that uses ${d || "."}, whose go.mod could not be read` };
    if (m === undefined) return { problem: `is in a workspace that uses ${d || "."}, which has no go.mod` };
  }
  return { dir: found.dir, mod: found.mod };
}

/**
 * The files an import path loads, for a file of a module. Of the module paths that cover the path (the file's module,
 * the modules of the workspace, and replace directives, those of go.work before those of each go.mod), the longest
 * decides, as in Go. A path that it puts in a folder of the tree with no Go files, or in a folder that cannot be found,
 * is a problem: Go would not build it.
 */
export function resolveGo(ctx: GoContext, mod: { dir: string; mod: GoMod }, path: string): GoResolved {
  const under = (prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
  const rest = (prefix: string) => path.slice(prefix.length).replace(/^\//, "");
  type Covers = { prefix: string; dir?: string; to?: string; problem?: string; replaced?: true; module?: true };
  const all: Covers[] = [{ prefix: mod.mod.module, dir: mod.dir, module: true }];
  const work = workOf(ctx, mod.dir) ?? undefined;
  const used = (work?.use ?? []).flatMap((dir) => {
    const m = ctx.mods.get(dir);
    return m ? [{ dir, m }] : [];
  });
  for (const { dir, m } of used) all.push({ prefix: m.module, dir });
  for (const r of [...(work?.replace ?? []), ...mod.mod.replace, ...used.filter((u) => u.dir !== mod.dir).flatMap((u) => u.m.replace)])
    all.push({ prefix: r.from, dir: r.dir, to: r.to, problem: r.problem, replaced: true });
  let best: Covers | undefined;
  for (const c of all) if (under(c.prefix) && (!best || c.prefix.length > best.prefix.length)) best = c;
  if (!best) {
    // A vendored package is code of the tree, and still the package it is.
    const dir = join(join(mod.dir, "vendor"), path);
    const files = packageFiles(ctx.byDir, dir);
    return { files, pkg: path, ...(files.length ? { dir } : {}) };
  }
  // Through a replace directive or a workspace, the path is still the package it names, so deny_external sees it.
  const pkg = best.module ? {} : { pkg: path };
  if (best.problem) return { files: [], ...pkg, problem: `imports "${path}", which a replace directive puts in ${best.problem}` };
  if (best.to !== undefined) return { files: [], pkg: path, also: join(best.to, rest(best.prefix)) };
  const dir = join(best.dir!, rest(best.prefix));
  const files = packageFiles(ctx.byDir, dir);
  if (!files.length) return { files: [], ...pkg, problem: `imports "${path}", which is in module ${best.prefix}${best.replaced ? " (replaced)" : ""} but names no folder with Go files (${dir || "."})` };
  return { files, dir, ...pkg };
}
