import type { OpaqueImport } from "./imports.js";

/**
 * Java and Kotlin: what a .java or .kt file imports, and which files of the tree that is. Read with a tokenizer that
 * knows their comments (nested in Kotlin), strings, text blocks, raw strings with their templates and char literals, so
 * text in a string or a comment is never taken for an import. An import names a package and a type, not a file, so it
 * resolves through what each file of the tree declares: its package and its top level types (and, in Kotlin, its top
 * level functions and properties). A name written out in full in the code, such as com.acme.ui.Button, counts as an
 * import. Loading a class by a name worked out at run time is opaque. Code it cannot read to its end is unparsed: an
 * error, never a pass. Pure, and runs anywhere.
 */

export interface JvmImport {
  /** The dotted name, without a trailing `.*`. */
  name: string;
  wildcard: boolean;
  static: boolean;
  line: number;
}

export interface JvmScan {
  pkg: string;
  imports: JvmImport[];
  /** Dotted names written in the code, which may be types of the tree or of a package outside. */
  refs: Array<{ name: string; line: number }>;
  /** What the file declares at its top level. */
  declares: string[];
  opaque: OpaqueImport[];
  unparsed?: string;
}

const MAX_CODE = 4_000_000;
const MAX_FOUND = 5000;
const MAX_OPAQUE = 1000;

export const isJvmPath = (p: string) => p.endsWith(".java") || p.endsWith(".kt") || p.endsWith(".kts");

/** Languages whose imports name dotted packages or namespaces, so a package rule also covers the ones under it. */
export const dottedPackages = (p: string) => isJvmPath(p) || p.endsWith(".cs");

interface Tok {
  t: "id" | "p" | "s";
  v: string;
  line: number;
}

class Unreadable extends Error {}

const ID_START = /[\p{L}_$]/u;
const ID_PART = /[\p{L}\p{N}_$]/u;

/** The tokens of a file: identifiers, punctuation and plain string literals. Comments and other literals are dropped. */
function tokenize(code: string, kotlin: boolean): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = 1;
  const n = code.length;
  const newlines = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (code.charCodeAt(k) === 10) line++;
  };
  /** Kotlin: the code of a `${ … }` template, read as code up to its closing brace. Returns where it ends. */
  const template = (start: number): number => {
    let depth = 1;
    let k = start;
    while (k < n && depth > 0) {
      const c = code[k];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === '"' || c === "'" || (c === "/" && (code[k + 1] === "/" || code[k + 1] === "*"))) {
        // A string or a comment inside a template: skip it with the same rules.
        const sub = readOne(k);
        k = sub;
        continue;
      } else if (c === "\n") line++;
      k++;
    }
    if (depth > 0) throw new Unreadable("a ${ template that never closes");
    return k;
  };
  /** Skip the string, char or comment that starts at k; return the index after it. Pushes a plain string's value. */
  const readOne = (k: number): number => {
    const c = code[k];
    if (c === "/" && code[k + 1] === "/") {
      const end = code.indexOf("\n", k);
      return end === -1 ? n : end;
    }
    if (c === "/" && code[k + 1] === "*") {
      let depth = 1;
      let j = k + 2;
      while (j < n && depth > 0) {
        if (code[j] === "*" && code[j + 1] === "/") {
          depth--;
          j += 2;
        } else if (kotlin && code[j] === "/" && code[j + 1] === "*") {
          depth++;
          j += 2;
        } else {
          if (code[j] === "\n") line++;
          j++;
        }
      }
      if (depth > 0) throw new Unreadable("a comment that never closes");
      return j;
    }
    if (c === '"' && code.startsWith('"""', k)) {
      let j = k + 3;
      for (;;) {
        if (j >= n) throw new Unreadable("a text block that never closes");
        if (code.startsWith('"""', j)) {
          j += 3;
          while (code[j] === '"') j++;
          return j;
        }
        if (kotlin && code[j] === "$" && code[j + 1] === "{") {
          j = template(j + 2);
          continue;
        }
        if (!kotlin && code[j] === "\\") j++;
        if (code[j] === "\n") line++;
        j++;
      }
    }
    if (c === '"') {
      let j = k + 1;
      let value = "";
      let plain = true;
      const at = line;
      for (;;) {
        if (j >= n || code[j] === "\n") throw new Unreadable("a string that never closes");
        const d = code[j];
        if (d === '"') break;
        if (d === "\\") {
          value += code[j + 1] ?? "";
          j += 2;
          continue;
        }
        if (kotlin && d === "$" && code[j + 1] === "{") {
          plain = false;
          j = template(j + 2);
          continue;
        }
        if (kotlin && d === "$" && ID_START.test(code[j + 1] ?? "")) plain = false;
        value += d;
        j++;
      }
      if (plain) out.push({ t: "s", v: value, line: at });
      return j + 1;
    }
    // A char literal: a character or an escape, then the closing quote.
    let j = k + 1;
    if (code[j] === "\\") {
      j++;
      if (code[j] === "u") while (code[j + 1] === "u") j++;
      j += code[j] === "u" ? 5 : 1;
    } else j += code.codePointAt(j)! > 0xffff ? 2 : 1;
    if (code[j] !== "'") throw new Unreadable("a char literal that is not closed");
    return j + 1;
  };

  while (i < n) {
    const c = code[i];
    if (c === "\n") {
      line++;
      i++;
    } else if (c === " " || c === "\t" || c === "\r" || c === "\f") i++;
    else if (c === "/" && (code[i + 1] === "/" || code[i + 1] === "*")) i = readOne(i);
    else if (c === '"' || c === "'") i = readOne(i);
    else if (kotlin && c === "`") {
      const end = code.indexOf("`", i + 1);
      if (end === -1 || code.slice(i, end).includes("\n")) throw new Unreadable("a `name` that never closes");
      out.push({ t: "id", v: code.slice(i + 1, end), line });
      i = end + 1;
    } else if (ID_START.test(c) || (c >= "\ud800" && c <= "\udbff" && ID_START.test(code.slice(i, i + 2)))) {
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

const startsLower = (s: string) => /^[\p{Ll}_]/u.test(s);
const startsUpper = (s: string) => /^\p{Lu}/u.test(s);

/** Read the imports, package, declarations and dotted names of a Java or Kotlin file. */
export function scanJvm(code: string, kotlin: boolean): JvmScan {
  const empty: JvmScan = { pkg: "", imports: [], refs: [], declares: [], opaque: [] };
  if (code.length > MAX_CODE) return { ...empty, unparsed: "is too large to read" };
  let toks: Tok[];
  try {
    toks = tokenize(code, kotlin);
  } catch (err) {
    if (err instanceof Unreadable) return { ...empty, unparsed: `has ${err.message}` };
    throw err;
  }
  const at = (k: number) => toks[k];
  const is = (k: number, t: Tok["t"], v?: string) => at(k)?.t === t && (v === undefined || at(k).v === v);
  /** A dotted name from k: its text and where it ends. */
  const dotted = (k: number): { name: string; end: number } => {
    const parts: string[] = [];
    let j = k;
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
  /** Skip an annotation at k (`@Name`, `@file:Name`, with arguments in brackets). */
  const skipAnnotation = (k: number): number => {
    let j = k + 1;
    if (is(j, "id") && is(j + 1, "p", ":")) j += 2;
    j = dotted(j).end;
    if (is(j, "p", "(")) {
      let depth = 0;
      for (; j < toks.length; j++) {
        if (is(j, "p", "(")) depth++;
        else if (is(j, "p", ")") && --depth === 0) return j + 1;
      }
    }
    return j;
  };

  let k = 0;
  let pkg = "";
  const imports: JvmImport[] = [];
  for (;;) {
    if (is(k, "p", ";")) k++;
    else if (is(k, "p", "@") && !(is(k + 1, "id", "interface"))) k = skipAnnotation(k);
    else break;
  }
  if (is(k, "id", "package")) {
    const d = dotted(k + 1);
    if (!d.name) return { ...empty, unparsed: "has a package line that cannot be read" };
    pkg = d.name;
    k = d.end;
  }
  for (;;) {
    if (is(k, "p", ";")) {
      k++;
      continue;
    }
    if (!is(k, "id", "import")) break;
    const line = at(k).line;
    let j = k + 1;
    const isStatic = !kotlin && is(j, "id", "static");
    if (isStatic) j++;
    const d = dotted(j);
    if (!d.name) return { ...empty, unparsed: `has an import on line ${line} that cannot be read` };
    j = d.end;
    let wildcard = false;
    if (is(j, "p", ".") && is(j + 1, "p", "*")) {
      wildcard = true;
      j += 2;
    }
    if (kotlin && is(j, "id", "as") && is(j + 1, "id")) j += 2;
    if (imports.length < MAX_FOUND) imports.push({ name: d.name, wildcard, static: isStatic, line });
    k = j;
  }

  const refs: JvmScan["refs"] = [];
  const seenRefs = new Set<string>();
  const declares = new Set<string>();
  const opaque: OpaqueImport[] = [];
  let depth = 0;
  let paren = 0;
  const TYPE_WORDS = kotlin ? new Set(["class", "interface", "object", "typealias"]) : new Set(["class", "interface", "enum", "record"]);
  for (let j = k; j < toks.length; j++) {
    const tk = toks[j];
    if (tk.t === "p") {
      if (tk.v === "{") depth++;
      else if (tk.v === "}") depth = Math.max(0, depth - 1);
      else if (tk.v === "(") paren++;
      else if (tk.v === ")") paren = Math.max(0, paren - 1);
      continue;
    }
    if (tk.t !== "id") continue;
    const prevDot = is(j - 1, "p", ".");
    // Top level declarations: the names other files import.
    if (depth === 0 && paren === 0 && !prevDot) {
      if (TYPE_WORDS.has(tk.v) && is(j + 1, "id") && !(tk.v === "record" && !(is(j + 2, "p", "(") || is(j + 2, "p", "<")))) declares.add(at(j + 1).v);
      if (!kotlin && tk.v === "interface" && is(j - 1, "p", "@") && is(j + 1, "id")) declares.add(at(j + 1).v);
      if (kotlin && (tk.v === "fun" || tk.v === "val" || tk.v === "var")) {
        // The name is the last identifier before the parameters or the type, after any type parameters and receiver,
        // as in fun <T> List<T>.second() or val String?.initial.
        let last: string | undefined;
        for (let m = j + 1; m < toks.length; ) {
          if (is(m, "id")) {
            last = at(m).v;
            m++;
          } else if (is(m, "p", "<")) {
            let angle = 0;
            for (; m < toks.length; m++) {
              if (is(m, "p", "<")) angle++;
              else if (is(m, "p", ">") && --angle === 0) break;
            }
            m++;
          } else if (is(m, "p", ".") || is(m, "p", "?")) m++;
          else break;
        }
        if (last) declares.add(last);
      }
    }
    // Loading a class by name: a literal names a class, anything else cannot be told.
    if ((tk.v === "forName" && is(j - 2, "id", "Class") && prevDot) || (tk.v === "loadClass" && prevDot)) {
      if (is(j + 1, "p", "(")) {
        if (is(j + 2, "s") && (is(j + 3, "p", ")") || is(j + 3, "p", ","))) {
          const name = at(j + 2).v;
          if (/^[\p{L}_$][\p{L}\p{N}_$]*(\.[\p{L}_$][\p{L}\p{N}_$]*)+$/u.test(name) && !seenRefs.has(name) && refs.length < MAX_FOUND) {
            seenRefs.add(name);
            refs.push({ name: name.replace(/\$/g, "."), line: tk.line });
          }
        } else if (opaque.length < MAX_OPAQUE) opaque.push({ line: tk.line, kind: "reflect" });
      }
      continue;
    }
    // A dotted name that starts here, such as com.acme.ui.Button: the resolver decides whether it names a type.
    if (!prevDot && startsLower(tk.v) && is(j + 1, "p", ".") && is(j + 2, "id")) {
      const d = dotted(j);
      const parts = d.name.split(".");
      if (parts.length >= 3 && parts.some(startsUpper) && !seenRefs.has(d.name) && refs.length < MAX_FOUND) {
        seenRefs.add(d.name);
        refs.push({ name: d.name, line: tk.line });
      }
      j = d.end - 1;
    }
  }
  return { pkg, imports, refs, declares: [...declares], opaque };
}

export interface JvmIndex {
  /** Package to the files that declare it. */
  packages: Map<string, string[]>;
  /** `package.Name` to the files that declare that top level name. */
  types: Map<string, string[]>;
  /** The first parts of the tree's packages, such as "com" and "org". */
  roots: Set<string>;
}

export function jvmIndex(files: Array<{ file: string; scan: Pick<JvmScan, "pkg" | "declares"> }>): JvmIndex {
  const packages = new Map<string, string[]>();
  const types = new Map<string, string[]>();
  const roots = new Set<string>();
  const add = (m: Map<string, string[]>, key: string, file: string) => (m.get(key) ?? m.set(key, []).get(key)!).push(file);
  for (const { file, scan } of files) {
    add(packages, scan.pkg, file);
    if (scan.pkg) roots.add(scan.pkg.split(".")[0]);
    for (const name of scan.declares) add(types, scan.pkg ? `${scan.pkg}.${name}` : name, file);
    // A Java file is named after its public type, which the declarations may have missed (as with a nested generic).
    const stem = file.split("/").pop()!.replace(/\.(java|kts?)$/, "");
    if (file.endsWith(".java") && !scan.declares.includes(stem)) add(types, scan.pkg ? `${scan.pkg}.${stem}` : stem, file);
  }
  return { packages, types, roots };
}

/** Roots that name packages outside the tree, so that a dotted name starting with one is a package and not a variable. */
const KNOWN_ROOTS = new Set(["java", "javax", "jakarta", "kotlin", "kotlinx", "android", "androidx", "com", "org", "net", "io", "dev", "edu", "gov", "me", "app", "co", "ai", "uk", "de", "fr", "nl", "ch", "se", "jp", "cn", "ru", "lombok", "reactor", "okhttp3", "retrofit2", "graphql", "scala", "groovy", "junit", "springfox"]);

export interface JvmResolved {
  files: string[];
  /** A package outside the tree. */
  pkg?: string;
  /** A name inside the tree's packages that no file declares, as generated code would be. */
  unresolved?: boolean;
}

/** The longest prefix of a dotted name that a file of the tree declares as a top level name. */
function typeOf(index: JvmIndex, parts: string[]): string[] | null {
  for (let n = parts.length; n >= 1; n--) {
    const hit = index.types.get(parts.slice(0, n).join("."));
    if (hit) return hit;
  }
  return null;
}

/** The package part of a dotted name outside the tree: the parts before the first that starts upper case. */
function packagePart(parts: string[], wildcard: boolean): string {
  const upper = parts.findIndex(startsUpper);
  if (upper > 0) return parts.slice(0, upper).join(".");
  return wildcard || parts.length === 1 ? parts.join(".") : parts.slice(0, -1).join(".");
}

export function resolveJvmImport(index: JvmIndex, imp: Pick<JvmImport, "name" | "wildcard" | "static">): JvmResolved {
  const parts = imp.name.split(".");
  if (imp.wildcard && !imp.static && index.packages.has(imp.name)) return { files: index.packages.get(imp.name)! };
  const hit = typeOf(index, parts);
  if (hit) return { files: hit };
  // Inside one of the tree's packages but declared by no file of it: generated code, or a name that is wrong.
  for (let n = parts.length; n >= 1; n--) if (index.packages.has(parts.slice(0, n).join("."))) return { files: [], unresolved: true };
  return { files: [], pkg: packagePart(parts, imp.wildcard) };
}

/** A dotted name written in the code: a type of the tree, a package outside, or (most often) nothing to do with either. */
export function resolveJvmRef(index: JvmIndex, name: string): JvmResolved | null {
  const parts = name.split(".");
  const hit = typeOf(index, parts);
  if (hit) return { files: hit };
  const upper = parts.findIndex(startsUpper);
  if (upper < 2 || !parts.slice(0, upper).every(startsLower)) return null;
  const pkg = parts.slice(0, upper).join(".");
  if (index.packages.has(pkg)) return { files: [], unresolved: true };
  return KNOWN_ROOTS.has(parts[0]) || index.roots.has(parts[0]) ? { files: [], pkg } : null;
}
