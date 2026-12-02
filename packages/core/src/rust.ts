import type { OpaqueImport } from "./imports.js";

/**
 * Rust: what a .rs file uses, and which files of the tree that is. Read with a tokenizer that knows Rust's comments
 * (nested), strings, raw strings with their hashes, byte and C strings, char literals and lifetimes, so text in a string or
 * a comment is never taken for a use. Paths resolve through the module tree, as rustc builds it: a crate's root is
 * src/lib.rs or src/main.rs, `mod a;` is a.rs or a/mod.rs next to it (or the file a #[path] names), and an inline
 * `mod a { … }` is in its own file. Each Cargo.toml of the tree is a crate, by its package name, with the dependencies it
 * lists. A path in the code (`crate::db::Order::new()`) counts as a use. `include!` of a literal path loads that file;
 * of anything else it is opaque. Code it cannot read to its end is unparsed: an error, never a pass. Pure.
 */

export interface RustUse {
  /** The path, by its segments: ["crate", "db", "Order"], ["super", "x"], ["serde", "Serialize"]. */
  path: string[];
  line: number;
}

export interface RustScan {
  uses: RustUse[];
  /** Paths written in the code with `::`, which may lead into the tree or to a crate outside. */
  refs: RustUse[];
  /** `mod a;` declarations, with the file a #[path] names, relative to the declaring file's folder. */
  mods: Array<{ name: string; path?: string; line: number }>;
  /** Inline modules, by their path inside the file: [["tests"], ["a", "b"]]. */
  inline: string[][];
  /** Files `include!` loads, relative to the file's folder. */
  includes: Array<{ path: string; line: number }>;
  opaque: OpaqueImport[];
  unparsed?: string;
}

const MAX_CODE = 4_000_000;
const MAX_FOUND = 5000;
const MAX_OPAQUE = 1000;

export const isRustPath = (p: string) => p.endsWith(".rs");
export const isCargoPath = (p: string) => p === "Cargo.toml" || p.endsWith("/Cargo.toml");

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
  const lines = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (code.charCodeAt(k) === 10) line++;
  };
  /** A "…" string from k (at the quote). Pushes its value; returns the index after it. */
  const quoted = (k: number): number => {
    let j = k + 1;
    let value = "";
    const at = line;
    for (;;) {
      if (j >= n) throw new Unreadable("a string that never closes");
      const c = code[j];
      if (c === '"') break;
      if (c === "\\") {
        value += code[j + 1] ?? "";
        if (code[j + 1] === "\n") line++;
        j += 2;
        continue;
      }
      if (c === "\n") line++;
      value += c;
      j++;
    }
    out.push({ t: "s", v: value, line: at });
    return j + 1;
  };
  /** A raw string from k (at the `r`): r"…", r#"…"#, with as many hashes to close as to open. */
  const raw = (k: number): number => {
    let j = k + 1;
    let hashes = 0;
    while (code[j] === "#") {
      hashes++;
      j++;
    }
    if (code[j] !== '"') return -1;
    const close = `"${"#".repeat(hashes)}`;
    const end = code.indexOf(close, j + 1);
    if (end === -1) throw new Unreadable("a raw string that never closes");
    out.push({ t: "s", v: code.slice(j + 1, end), line });
    lines(j, end);
    return end + close.length;
  };

  while (i < n) {
    const c = code[i];
    if (c === "\n") {
      line++;
      i++;
    } else if (c === " " || c === "\t" || c === "\r" || c === "\f") i++;
    else if (c === "/" && code[i + 1] === "/") {
      const end = code.indexOf("\n", i);
      i = end === -1 ? n : end;
    } else if (c === "/" && code[i + 1] === "*") {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (code[j] === "/" && code[j + 1] === "*") {
          depth++;
          j += 2;
        } else if (code[j] === "*" && code[j + 1] === "/") {
          depth--;
          j += 2;
        } else {
          if (code[j] === "\n") line++;
          j++;
        }
      }
      if (depth > 0) throw new Unreadable("a comment that never closes");
      i = j;
    } else if (c === '"') i = quoted(i);
    else if (c === "r" && code[i + 1] === "#" && ID_START.test(code[i + 2] ?? "")) {
      // A raw identifier, such as r#type.
      let j = i + 3;
      while (j < n && ID_PART.test(code[j])) j++;
      out.push({ t: "id", v: code.slice(i + 2, j), line });
      i = j;
    } else if ((c === "r" || ((c === "b" || c === "c") && code[i + 1] === "r")) && (code[i + (c === "r" ? 1 : 2)] === "#" || code[i + (c === "r" ? 1 : 2)] === '"')) {
      const end = raw(c === "r" ? i : i + 1);
      if (end === -1) {
        out.push({ t: "id", v: c, line });
        i++;
      } else i = end;
    } else if ((c === "b" || c === "c") && code[i + 1] === '"') i = quoted(i + 1);
    else if (c === "'" || (c === "b" && code[i + 1] === "'")) {
      // A char literal ('a', '\n', '\u{1F600}', b'x'), or a lifetime ('a, 'static) when no quote closes it.
      const q = c === "b" ? i + 1 : i;
      if (code[q + 1] === "\\") {
        const end = code.indexOf("'", code[q + 2] === "'" ? q + 3 : q + 2);
        if (end === -1 || end - q > 12) throw new Unreadable("a char literal that is not closed");
        i = end + 1;
      } else {
        const width = code.codePointAt(q + 1)! > 0xffff ? 2 : 1;
        if (code[q + 1 + width] === "'") i = q + 2 + width;
        else if (c === "b") throw new Unreadable("a byte literal that is not closed");
        else {
          // A lifetime: skip its name.
          let j = q + 1;
          while (j < n && ID_PART.test(code[j])) j++;
          i = j;
        }
      }
    } else if (ID_START.test(c)) {
      let j = i + 1;
      while (j < n && ID_PART.test(code[j])) j++;
      out.push({ t: "id", v: code.slice(i, j), line });
      i = j;
    } else if (c >= "0" && c <= "9") {
      let j = i + 1;
      while (j < n && (ID_PART.test(code[j]) || (code[j] === "." && code[j + 1] >= "0" && code[j + 1] <= "9"))) j++;
      i = j;
    } else if (c === ":" && code[i + 1] === ":") {
      out.push({ t: "p", v: "::", line });
      i += 2;
    } else {
      out.push({ t: "p", v: c, line });
      i++;
    }
  }
  return out;
}

export function scanRust(code: string): RustScan {
  const empty: RustScan = { uses: [], refs: [], mods: [], inline: [], includes: [], opaque: [] };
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

  const uses: RustUse[] = [];
  const refs: RustUse[] = [];
  const seenRefs = new Set<string>();
  const mods: RustScan["mods"] = [];
  const inline: string[][] = [];
  const includes: RustScan["includes"] = [];
  const opaque: OpaqueImport[] = [];
  /** Inline modules open now, with the brace depth inside them. */
  const stack: Array<{ name: string; depth: number }> = [];
  let depth = 0;
  let pathAttr: string | undefined;

  /** Read a use tree from k into paths under `prefix`; returns where it ends, or -1 when it cannot be read. */
  const tree = (k: number, prefix: string[], line: number): number => {
    let j = k;
    const segs = [...prefix];
    if (is(j, "p", "::")) {
      segs.push("::");
      j++;
    }
    for (;;) {
      if (is(j, "p", "*")) {
        if (uses.length < MAX_FOUND) uses.push({ path: segs, line });
        return j + 1;
      }
      if (is(j, "p", "{")) {
        j++;
        while (!is(j, "p", "}")) {
          const end = tree(j, segs, line);
          if (end === -1) return -1;
          j = end;
          if (is(j, "p", ",")) j++;
          else if (!is(j, "p", "}")) return -1;
        }
        return j + 1;
      }
      if (!is(j, "id")) return -1;
      segs.push(at(j).v);
      j++;
      if (is(j, "p", "::")) {
        j++;
        continue;
      }
      if (is(j, "id", "as") && is(j + 1, "id")) j += 2;
      // `self` in a group names the module the group is in.
      const path = segs[segs.length - 1] === "self" && segs.length > 1 ? segs.slice(0, -1) : segs;
      if (uses.length < MAX_FOUND) uses.push({ path, line });
      return j;
    }
  };

  for (let j = 0; j < toks.length; j++) {
    const tk = toks[j];
    if (tk.t === "p") {
      if (tk.v === "{") depth++;
      else if (tk.v === "}") {
        if (stack.length && stack[stack.length - 1].depth === depth) stack.pop();
        depth = Math.max(0, depth - 1);
      } else if (tk.v === "#" && is(j + 1, "p", "[") && is(j + 2, "id", "path") && is(j + 3, "p", "=") && is(j + 4, "s")) {
        pathAttr = at(j + 4).v;
        j += 5;
      }
      continue;
    }
    if (tk.t !== "id") continue;
    const afterPath = is(j - 1, "p", "::") || is(j - 1, "p", ".");
    if (tk.v === "use" && !afterPath) {
      const end = tree(j + 1, [], tk.line);
      if (end === -1 || !is(end, "p", ";")) return { ...empty, unparsed: `has a use on line ${tk.line} that cannot be read` };
      j = end;
      continue;
    }
    if (tk.v === "extern" && is(j + 1, "id", "crate") && is(j + 2, "id")) {
      if (uses.length < MAX_FOUND) uses.push({ path: ["::", at(j + 2).v], line: tk.line });
      j += 2;
      continue;
    }
    if (tk.v === "mod" && !afterPath && is(j + 1, "id")) {
      const name = at(j + 1).v;
      if (is(j + 2, "p", ";")) {
        if (stack.length === 0) mods.push({ name, line: tk.line, ...(pathAttr !== undefined ? { path: pathAttr } : {}) });
        else mods.push({ name: [...stack.map((s) => s.name), name].join("/"), line: tk.line, ...(pathAttr !== undefined ? { path: pathAttr } : {}) });
        pathAttr = undefined;
        j += 2;
        continue;
      }
      if (is(j + 2, "p", "{")) {
        stack.push({ name, depth: depth + 1 });
        inline.push(stack.map((s) => s.name));
        depth++;
        pathAttr = undefined;
        j += 2;
        continue;
      }
    }
    if (tk.v === "include" && is(j + 1, "p", "!") && is(j + 2, "p", "(")) {
      if (is(j + 3, "s") && is(j + 4, "p", ")")) {
        if (includes.length < MAX_FOUND) includes.push({ path: at(j + 3).v, line: tk.line });
      } else if (opaque.length < MAX_OPAQUE) opaque.push({ line: tk.line, kind: "require" });
      continue;
    }
    // A path in the code, such as crate::db::Order::new or serde_json::to_string: the resolver decides where it leads.
    if (!afterPath && is(j + 1, "p", "::") && is(j + 2, "id")) {
      const segs = [tk.v];
      let m = j + 1;
      while (is(m, "p", "::") && is(m + 1, "id")) {
        segs.push(at(m + 1).v);
        m += 2;
      }
      const key = segs.join("::");
      if (!seenRefs.has(key) && refs.length < MAX_FOUND) {
        seenRefs.add(key);
        refs.push({ path: segs, line: tk.line });
      }
      j = m - 1;
    }
  }
  return { uses, refs, mods, inline, includes, opaque };
}

/** A crate of the tree: its folder, its name as code names it, and the crates it depends on. */
export interface RustCrate {
  dir: string;
  name: string;
  deps: Set<string>;
}

/** The package name and the dependencies of a Cargo.toml: enough of TOML for these keys. */
export function parseCargo(text: string, dir: string): RustCrate {
  let section = "";
  let name = dir.split("/").pop() || "crate";
  const deps = new Set<string>();
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*$/, "").trim();
    const head = /^\[\s*([^\]]+?)\s*\]$/.exec(line);
    if (head) {
      section = head[1];
      continue;
    }
    const kv = /^([A-Za-z0-9_.-]+|"[^"]+")\s*=\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1].replace(/"/g, "");
    if (section === "package" && key === "name") {
      const v = /^"([^"]+)"/.exec(kv[2]);
      if (v) name = v[1];
    }
    if (/(^|\.)(dev-|build-)?dependencies$/.test(section) || /^target\..*\.(dev-|build-)?dependencies$/.test(section)) deps.add(key.split(".")[0].replace(/-/g, "_"));
    else if (/^(dev-|build-)?dependencies\.(.+)$/.test(section)) deps.add(section.replace(/^(dev-|build-)?dependencies\./, "").replace(/-/g, "_"));
  }
  return { dir, name: name.replace(/-/g, "_"), deps };
}

export interface RustIndex {
  crates: RustCrate[];
  /** Per crate folder: module path ("" for the root, "db::orders") to the file that holds it. */
  modules: Map<string, Map<string, string>>;
  /** Each file's crate and module path. */
  where: Map<string, { crate: RustCrate; path: string[] }>;
}

const STD = new Set(["std", "core", "alloc", "proc_macro", "test"]);
const parent = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const under = (dir: string, p: string) => (dir ? p.startsWith(`${dir}/`) : true);

/**
 * Where each file sits in its crate's module tree. A file under a crate's src/ has the path of its folders and name
 * (src/db/orders.rs and src/db/orders/mod.rs are db::orders; src/lib.rs and src/main.rs are the root). Inline modules
 * and #[path] attributes add paths that lead to their files.
 */
export function rustIndex(cargo: Array<{ path: string; text: string }>, files: Array<{ file: string; scan: Pick<RustScan, "mods" | "inline"> }>): RustIndex {
  const crates = cargo.map((c) => parseCargo(c.text, parent(c.path))).sort((a, b) => b.dir.length - a.dir.length);
  // Without a Cargo.toml, the repository is one crate.
  if (!crates.length) crates.push({ dir: "", name: "crate", deps: new Set() });
  const modules = new Map<string, Map<string, string>>();
  const where = new Map<string, { crate: RustCrate; path: string[] }>();
  for (const c of crates) modules.set(c.dir, new Map());
  const scans = new Map(files.map((f) => [f.file, f.scan]));
  for (const { file } of files) {
    const crate = crates.find((c) => under(c.dir, file))!;
    const rel = crate.dir ? file.slice(crate.dir.length + 1) : file;
    const parts = rel.split("/");
    let path: string[];
    if (parts[0] === "src" && parts[1] === "bin") path = parts.length === 3 ? [] : parts.slice(3).map((p) => p.replace(/\.rs$/, "")).filter((p) => p !== "mod" && p !== "main");
    else if (parts[0] === "src") {
      const inner = parts.slice(1);
      const last = inner[inner.length - 1];
      path = last === "lib.rs" || last === "main.rs" ? inner.slice(0, -1) : last === "mod.rs" ? inner.slice(0, -1) : [...inner.slice(0, -1), last.replace(/\.rs$/, "")];
      if (inner.length === 1 && (last === "lib.rs" || last === "main.rs")) path = [];
    } else path = []; // tests/, examples/, benches/, build.rs: each is a crate root of its own.
    where.set(file, { crate, path });
    const map = modules.get(crate.dir)!;
    const key = path.join("::");
    if (!map.has(key) || /\/(lib|main|mod)\.rs$/.test(file)) map.set(key, file);
  }
  for (const { file } of files) {
    const w = where.get(file)!;
    const map = modules.get(w.crate.dir)!;
    const scan = scans.get(file)!;
    for (const inl of scan.inline) map.set([...w.path, ...inl].join("::"), file);
    for (const m of scan.mods) {
      if (m.path === undefined) continue;
      const target = m.path.startsWith("/") ? m.path.slice(1) : [parent(file), m.path].filter(Boolean).join("/");
      map.set([...w.path, ...m.name.split("/")].join("::"), target.split("/").reduce<string[]>((acc, s) => (s === ".." ? acc.slice(0, -1) : s === "." ? acc : [...acc, s]), []).join("/"));
    }
  }
  return { crates, modules, where };
}

export interface RustResolved {
  files: string[];
  pkg?: string;
  unresolved?: boolean;
}

/** The package a path outside the tree names: its parts before the first that starts upper case. */
function packageOf(segs: string[]): string {
  const upper = segs.findIndex((s) => /^\p{Lu}/u.test(s));
  return (upper > 0 ? segs.slice(0, upper) : segs).join("::");
}

/** Where a path used in a file leads. `fromUse` is true for a `use`, which always names something; a path in the code may be a type's. */
export function resolveRustPath(index: RustIndex, file: string, path: string[], fromUse: boolean): RustResolved | null {
  const w = index.where.get(file);
  if (!w) return null;
  let crate = w.crate;
  let base: string[];
  let rest: string[];
  const segs = path[0] === "::" ? path.slice(1) : path;
  if (!segs.length) return null;
  const first = segs[0];
  const mods = index.modules.get(crate.dir)!;
  /** Whether the path starts with a crate's name rather than with a module of this crate. */
  let external = false;
  if (path[0] === "::") {
    external = true;
    base = [];
    rest = segs;
  } else if (first === "crate") {
    base = [];
    rest = segs.slice(1);
  } else if (first === "self" || first === "super") {
    base = [...w.path];
    let k = 0;
    while (segs[k] === "super") {
      if (!base.length) return fromUse ? { files: [], unresolved: true } : null;
      base.pop();
      k++;
    }
    if (segs[k] === "self") k++;
    rest = segs.slice(k);
  } else if (mods.has([...w.path, first].join("::"))) {
    // A module this one declares is in scope by its name.
    base = [...w.path];
    rest = segs;
  } else {
    base = [];
    rest = segs;
    external = true;
  }
  // A path that starts with a crate's name: another crate of the tree, or one from outside.
  if (external) {
    const other = index.crates.find((c) => c.name === segs[0]);
    if (other) {
      crate = other;
      rest = segs.slice(1);
    } else if (STD.has(segs[0]) || fromUse || crate.deps.has(segs[0])) return { files: [], pkg: packageOf(segs) };
    else return null;
  }
  const target = index.modules.get(crate.dir)!;
  const full = [...base, ...rest];
  // The longest module path that leads to a file: what follows is an item in it.
  for (let n = full.length; n >= base.length; n--) {
    const hit = target.get(full.slice(0, n).join("::"));
    if (hit !== undefined) return hit === file ? { files: [] } : { files: [hit] };
  }
  return fromUse ? { files: [], unresolved: true } : null;
}
