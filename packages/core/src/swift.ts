import type { OpaqueImport } from "./imports.js";

/**
 * Swift: what a .swift file imports, declares and names. Read with a tokenizer that knows Swift's comments (nested),
 * strings (multiline and with `#` delimiters) and the code in their `\(…)`, regex literals and names in backticks, so text
 * in a string or a comment is never taken for an import. Every form of import counts, whatever attribute or access level it
 * has. Files of one target see each other without an import, so the types a file names are kept too. A class looked up by a
 * name worked out when it runs is opaque. Code it cannot read to its end is unparsed: an error, never a pass. A
 * Package.swift is read for its targets and never run. swift-package.ts says which files an import is. Pure.
 */

export interface SwiftImport {
  /** The module: Core. */
  module: string;
  /** What `import struct Core.Order` names in it. */
  symbol?: string;
  line: number;
}

/** A target of a Package.swift, as far as it is written out. */
export interface SwiftTargetDef {
  name: string;
  kind: "target" | "test" | "plugin" | "other";
  path?: string;
  sources?: string[];
  exclude?: string[];
}

export interface SwiftManifest {
  targets: SwiftTargetDef[];
  /** Lines of targets whose name, path, sources or exclude list is worked out in code, so it is not known. */
  unread: number[];
}

export interface SwiftScan {
  imports: SwiftImport[];
  /** Types, functions and values the file declares outside any type. */
  declares: string[];
  /** Types it declares in another type, as Parent.Name. */
  nested: string[];
  /** Types it extends or declares, whose nested types it names without their parent. */
  opens: string[];
  /** Names that stand for something of this file only, as a generic parameter or an associated type does. */
  locals: string[];
  /** Names that begin with a capital and may be types, at their first use. `Core.Order` is kept with its first part. */
  names: Array<{ name: string; line: number }>;
  /** The targets of a Package.swift. */
  manifest?: SwiftManifest;
  opaque: OpaqueImport[];
  unparsed?: string;
}

const MAX_CODE = 4_000_000;
const MAX_FOUND = 5000;
const MAX_NAMES = 20_000;
const MAX_OPAQUE = 1000;

export const isSwiftPath = (p: string) => p.endsWith(".swift");
/** Package.swift, and the Package@swift-5.9.swift that a version of the tools reads instead. */
export const isSwiftManifestPath = (p: string) => /(?:^|\/)Package(?:@swift-\d[\d.]*)?\.swift$/.test(p);

interface Tok {
  t: "id" | "p" | "s";
  v: string;
  line: number;
  /** A string with code in it, whose value is not known. */
  dyn?: boolean;
  /** An identifier in backticks, which is never a keyword. */
  quoted?: boolean;
}

class Unreadable extends Error {}

const LETTER = /[\p{L}\p{M}\p{N}]/u;
/** Whether a character, by its code, starts or goes on in a name. Half of a pair, as in an emoji, counts as one. */
const starts = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || (c > 127 && ((c >= 0xd800 && c <= 0xdfff) || LETTER.test(String.fromCharCode(c))));
const goesOn = (c: number) => starts(c) || (c >= 48 && c <= 57);
/** After these a `/` starts a regex, as before any expression; after another name or a value it divides. */
const BEFORE_EXPRESSION = new Set(["return", "case", "in", "where", "if", "guard", "while", "switch", "throw", "try", "await", "else", "yield", "is", "as"]);

function tokenize(code: string): Tok[] {
  const out: Tok[] = [];
  const n = code.length;
  let i = 0;
  let line = 1;
  /** The strings whose `\(…)` is being read, innermost last, each with the brackets open in that code. */
  const open: Array<{ quote: string; hashes: string; tok: Tok; depth: number }> = [];
  /** Read a string's text from i up to its end, or to the code in it, which is then read as code. */
  const text = (quote: string, hashes: string, tok: Tok) => {
    const close = quote + hashes;
    const escape = `\\${hashes}`;
    const from = i;
    for (;;) {
      if (i >= n) throw new Unreadable("a string that never closes");
      const c = code[i];
      if (c === '"' && code.startsWith(close, i)) {
        tok.v += code.slice(from, i);
        i += close.length;
        return;
      }
      if (c === "\n") {
        if (quote.length === 1) throw new Unreadable("a string that never closes");
        line++;
        i++;
      } else if (c === "\\" && code.startsWith(escape, i)) {
        if (code[i + escape.length] === "(") {
          tok.dyn = true;
          i += escape.length + 1;
          open.push({ quote, hashes, tok, depth: 0 });
          return;
        }
        // The value of a string with an escape is not needed: no module or path is written with one.
        tok.dyn = true;
        i += escape.length;
        if (code[i] !== "\n") i++;
      } else i++;
    }
  };
  /** Where the regex literal `/…/` from k ends, or -1 when it is not one: it closes on its line. */
  const regex = (k: number): number => {
    if (/[\s/*]/.test(code[k + 1] ?? " ")) return -1;
    for (let j = k + 1; j < n && code[j] !== "\n"; j++) {
      if (code[j] === "\\") j++;
      else if (code[j] === "/") return /[ \t]/.test(code[j - 1]) ? -1 : j + 1;
    }
    return -1;
  };
  while (i < n) {
    const c = code[i];
    if (c === "\n") {
      line++;
      i++;
    } else if (c <= " " || c === "﻿") i++;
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
    } else if (c === '"' || c === "#") {
      let j = i;
      while (code[j] === "#") j++;
      const hashes = code.slice(i, j);
      if (code[j] === '"') {
        const quote = code.startsWith('"""', j) && (code[j + 3] !== hashes[0] || !hashes) ? '"""' : '"';
        const tok: Tok = { t: "s", v: "", line };
        out.push(tok);
        i = j + quote.length;
        text(quote, hashes, tok);
      } else if (code[j] === "/" && hashes) {
        // A regex in #/…/#, which may go over lines.
        const end = code.indexOf(`/${hashes}`, j + 1);
        if (end === -1) throw new Unreadable("a regex that never closes");
        for (let k = j; k < end; k++) if (code[k] === "\n") line++;
        i = end + 1 + hashes.length;
        out.push({ t: "s", v: "", line, dyn: true });
      } else {
        out.push({ t: "p", v: "#", line });
        i = j;
      }
    } else if (c === "`") {
      let j = i + 1;
      while (j < n && code[j] !== "`" && code[j] !== "\n") j++;
      if (code[j] !== "`") throw new Unreadable("a name in backticks that never closes");
      out.push({ t: "id", v: code.slice(i + 1, j), line, quoted: true });
      i = j + 1;
    } else if (starts(code.charCodeAt(i))) {
      let j = i + 1;
      while (j < n && goesOn(code.charCodeAt(j))) j++;
      out.push({ t: "id", v: code.slice(i, j), line });
      i = j;
    } else if (c >= "0" && c <= "9") {
      let j = i + 1;
      while (j < n && (goesOn(code.charCodeAt(j)) || (code[j] === "." && code[j + 1] >= "0" && code[j + 1] <= "9"))) j++;
      // A number is a value, so a `/` after it divides.
      out.push({ t: "s", v: "", line, dyn: true });
      i = j;
    } else {
      if (c === "/") {
        const prev = out[out.length - 1];
        const value = prev && (prev.t === "s" || (prev.t === "id" && (prev.quoted || !BEFORE_EXPRESSION.has(prev.v))) || (prev.t === "p" && (prev.v === ")" || prev.v === "]" || prev.v === "}")));
        const end = value ? -1 : regex(i);
        if (end !== -1) {
          out.push({ t: "s", v: "", line, dyn: true });
          i = end;
          continue;
        }
      }
      const inner = open[open.length - 1];
      if (inner && c === "(") inner.depth++;
      else if (inner && c === ")" && inner.depth-- === 0) {
        // The end of the code in a string: its text goes on.
        open.pop();
        i++;
        text(inner.quote, inner.hashes, inner.tok);
        continue;
      }
      out.push({ t: "p", v: c, line });
      i++;
    }
  }
  if (open.length) throw new Unreadable("a string that never closes");
  return out;
}

const KINDS = new Set(["typealias", "struct", "class", "enum", "protocol", "let", "var", "func", "actor"]);
const TYPES = new Set(["struct", "class", "enum", "actor", "protocol", "typealias", "extension"]);
/** Functions that look a class up by its name. */
const LOOKUPS = new Set(["NSClassFromString", "objc_getClass", "objc_lookUpClass", "objc_getRequiredClass", "_typeByName"]);

const TARGET_CALLS: Record<string, SwiftTargetDef["kind"]> = {
  target: "target",
  executableTarget: "target",
  macro: "target",
  testTarget: "test",
  plugin: "plugin",
  systemLibrary: "other",
  binaryTarget: "other",
};

/** The targets of a Package.swift, from its tokens: the arguments that are written out, or constants of strings. */
function readManifest(toks: Tok[], closes: Map<number, number>): SwiftManifest {
  const is = (k: number, t: Tok["t"], v?: string) => toks[k]?.t === t && (v === undefined || toks[k].v === v);
  /** `let core = "Core"`, by name. One given twice is not known. */
  const constants = new Map<string, string | null>();
  for (let j = 0; j < toks.length; j++) {
    if (!is(j, "id", "let") && !is(j, "id", "var")) continue;
    let m = j + 2;
    if (is(m, "p", ":") && is(m + 1, "id", "String")) m += 2;
    if (!is(j + 1, "id") || !is(m, "p", "=")) continue;
    const name = toks[j + 1].v;
    const plain = is(m + 1, "s") && !toks[m + 1].dyn && !(is(m + 2, "p") && /[+.?]/.test(toks[m + 2].v));
    constants.set(name, plain && !constants.has(name) && is(j, "id", "let") ? toks[m + 1].v : null);
  }
  /** A string written out, or a constant of one, that is the whole argument from k. */
  const value = (k: number): string | undefined => {
    if (!is(k + 1, "p", ",") && !is(k + 1, "p", ")") && !is(k + 1, "p", "]")) return undefined;
    if (is(k, "s") && !toks[k].dyn) return toks[k].v;
    return is(k, "id") ? (constants.get(toks[k].v) ?? undefined) : undefined;
  };
  const out: SwiftManifest = { targets: [], unread: [] };
  for (let j = 1; j < toks.length; j++) {
    if (!is(j, "id") || !Object.hasOwn(TARGET_CALLS, toks[j].v) || !is(j - 1, "p", ".") || !is(j + 1, "p", "(")) continue;
    const end = closes.get(j + 1);
    if (end === undefined) continue;
    const args = new Map<string, number>();
    for (let k = j + 2; k < end; k++) {
      if (is(k, "p") && closes.has(k)) k = closes.get(k)!;
      else if (is(k, "id") && is(k + 1, "p", ":") && (is(k - 1, "p", "(") || is(k - 1, "p", ","))) args.set(toks[k].v, k + 2);
    }
    const kind = TARGET_CALLS[toks[j].v];
    // `.plugin(name: "Lint", targets: […])` is a product, and `.plugin(name: "Lint", package: "Tools")` a use of one.
    if (!args.has("name") || (kind === "plugin" && !args.has("capability"))) continue;
    const name = value(args.get("name")!);
    if (name === undefined) {
      if (out.unread.length < MAX_FOUND) out.unread.push(toks[j].line);
      j = end;
      continue;
    }
    const def: SwiftTargetDef = { name, kind };
    let known = true;
    if (args.has("path")) {
      def.path = value(args.get("path")!);
      known = def.path !== undefined;
    }
    for (const key of ["sources", "exclude"] as const) {
      const at = args.get(key);
      if (at === undefined) continue;
      const list: string[] = [];
      let whole = is(at, "p", "[") && closes.has(at);
      for (let k = at + 1; whole && k < closes.get(at)!; k++) {
        if (is(k, "p", ",")) continue;
        const v = value(k);
        if (v === undefined) whole = false;
        else list.push(v);
      }
      // Files taken in or left out by code: the target is then taken as its whole folder.
      if (whole) def[key] = list;
      else known = false;
    }
    if (!known && out.unread.length < MAX_FOUND) out.unread.push(toks[j].line);
    if (out.targets.length < MAX_FOUND) out.targets.push(def);
    // The dependencies inside are `.target(name: …)` too, and no targets of their own.
    j = end;
  }
  return out;
}

export function scanSwift(code: string, file = ""): SwiftScan {
  const empty: SwiftScan = { imports: [], declares: [], nested: [], opens: [], locals: [], names: [], opaque: [] };
  if (code.length > MAX_CODE) return { ...empty, unparsed: "is too large to read" };
  let toks: Tok[];
  try {
    toks = tokenize(code);
  } catch (err) {
    if (err instanceof Unreadable) return { ...empty, unparsed: `has ${err.message}` };
    throw err;
  }
  const is = (k: number, t: Tok["t"], v?: string) => toks[k]?.t === t && (v === undefined || toks[k].v === v);
  const word = (k: number, v: string) => is(k, "id", v) && !toks[k].quoted;
  const imports: SwiftImport[] = [];
  const declares = new Set<string>();
  const nested = new Set<string>();
  const opens = new Set<string>();
  const locals = new Set<string>();
  const names = new Map<string, number>();
  const opaque: OpaqueImport[] = [];
  /** Where each bracket closes. */
  const closes = new Map<number, number>();
  /** The braces and brackets open, with the type whose body a brace is. */
  const stack: Array<{ at: number; type?: string }> = [];
  let pending: string | undefined;
  /** Whether the declaration at k is private to its file. */
  const hidden = (k: number): boolean => {
    for (let m = k - 1; m >= 0 && m > k - 6 && toks[m].t === "id"; m--) if (toks[m].v === "private" || toks[m].v === "fileprivate") return true;
    return false;
  };
  const addName = (name: string, line: number) => {
    if (!names.has(name)) names.set(name, line);
  };

  for (let j = 0; j < toks.length; j++) {
    const tk = toks[j];
    if (tk.t === "p") {
      if (tk.v === "{" || tk.v === "(" || tk.v === "[") {
        stack.push({ at: j, ...(tk.v === "{" && pending !== undefined ? { type: pending } : {}) });
        if (tk.v === "{") pending = undefined;
      } else if (tk.v === "}" || tk.v === ")" || tk.v === "]") {
        const last = stack.pop();
        if (last) closes.set(last.at, j);
      }
      continue;
    }
    if (tk.t !== "id") continue;
    const member = is(j - 1, "p", ".");
    if (!tk.quoted && !member) {
      if (tk.v === "import" && !stack.length) {
        // import Core, import struct Core.Order, with any attribute or access level before it.
        let m = j + 1;
        const kind = is(m, "id") && !toks[m].quoted && KINDS.has(toks[m].v) && is(m + 1, "id");
        if (kind) m++;
        if (!is(m, "id")) return { ...empty, unparsed: `has an import on line ${tk.line} that cannot be read` };
        const module = toks[m++].v;
        let last: string | undefined;
        while (is(m, "p", ".") && is(m + 1, "id")) {
          last = toks[m + 1].v;
          m += 2;
        }
        if (imports.length >= MAX_FOUND) return { ...empty, unparsed: `has more than ${MAX_FOUND} imports` };
        imports.push({ module, line: tk.line, ...(kind && last !== undefined ? { symbol: last } : {}) });
        j = m - 1;
        continue;
      }
      if (TYPES.has(tk.v) && is(j + 1, "id") && !(tk.v === "class" && /^(?:func|var|let|subscript)$/.test(toks[j + 1].v) && !toks[j + 1].quoted)) {
        let m = j + 2;
        let name = toks[j + 1].v;
        while (is(m, "p", ".") && is(m + 1, "id")) {
          name += `.${toks[m + 1].v}`;
          m += 2;
        }
        const last = name.slice(name.lastIndexOf(".") + 1);
        const outer = stack.length ? stack[stack.length - 1].type : undefined;
        if (tk.v === "extension") {
          opens.add(last);
          const first = name.split(".")[0];
          addName(first, tk.line);
          if (first !== name) addName(name.split(".").slice(0, 2).join("."), tk.line);
        } else {
          opens.add(name);
          if (!stack.length && !hidden(j)) declares.add(name);
          else {
            locals.add(name);
            if (outer !== undefined) nested.add(`${outer}.${name}`);
          }
        }
        if (is(m, "p", "<") && tk.v !== "extension") m = generics(m);
        // A type alias has no body, and a brace after one is something else's.
        pending = tk.v === "typealias" ? undefined : last;
        j = m - 1;
        continue;
      }
      if (tk.v === "func" || tk.v === "macro") {
        if (is(j + 1, "id")) {
          if (!stack.length) declares.add(toks[j + 1].v);
          j = is(j + 2, "p", "<") ? generics(j + 2) - 1 : j + 1;
          continue;
        }
      } else if (tk.v === "init" && is(j + 1, "p", "<")) {
        j = generics(j + 1) - 1;
        continue;
      } else if ((tk.v === "let" || tk.v === "var") && is(j + 1, "id")) {
        if (!stack.length) declares.add(toks[j + 1].v);
        j++;
        continue;
      } else if (tk.v === "associatedtype" && is(j + 1, "id")) {
        locals.add(toks[j + 1].v);
        j++;
        continue;
      } else if (LOOKUPS.has(tk.v) && is(j + 1, "p", "(") && !word(j - 1, "func")) {
        const m = is(j + 2, "id") && is(j + 3, "p", ":") ? j + 4 : j + 2;
        if (is(m, "s") && !toks[m].dyn && is(m + 1, "p", ")")) addName(toks[m].v, tk.line);
        else if (opaque.length < MAX_OPAQUE) opaque.push({ line: tk.line, kind: "reflect" });
        continue;
      }
    }
    // A name that may be a type: Order, or Core.Order with the module it is in.
    if (!member && tk.v[0] >= "A" && (tk.v[0] <= "Z" || tk.v[0] > "\x7f")) {
      addName(tk.v, tk.line);
      if (is(j + 1, "p", ".") && is(j + 2, "id") && /^\p{Lu}/u.test(toks[j + 2].v)) addName(`${tk.v}.${toks[j + 2].v}`, tk.line);
    }
  }
  /** Generic parameters from the `<` at k: their names, which stand for nothing outside the file. Returns where they end. */
  function generics(k: number): number {
    let depth = 0;
    for (let m = k; m < toks.length; m++) {
      const t = toks[m];
      if (t.t === "id" && depth === 1 && (is(m - 1, "p", "<") || is(m - 1, "p", ",") || is(m - 1, "id", "each"))) locals.add(t.v);
      else if (t.t === "id" && !is(m - 1, "p", ".")) addName(t.v, t.line);
      if (t.t !== "p") continue;
      if (t.v === "<") depth++;
      else if (t.v === ">" && !is(m - 1, "p", "-") && --depth === 0) return m + 1;
      else if (t.v === "{" || t.v === "}") return m;
    }
    return toks.length;
  }
  if (names.size > MAX_NAMES) return { ...empty, unparsed: `names more than ${MAX_NAMES} types` };
  return {
    imports,
    declares: [...declares],
    nested: [...nested],
    opens: [...opens],
    locals: [...locals],
    names: [...names].map(([name, line]) => ({ name, line })),
    ...(isSwiftManifestPath(file) ? { manifest: readManifest(toks, closes) } : {}),
    opaque,
  };
}
