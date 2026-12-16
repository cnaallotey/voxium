import type { OpaqueImport } from "./imports.js";
import { tokenizeRuby, UnreadableRuby, type RubyTok } from "./ruby-tokens.js";

/**
 * Ruby: what a .rb or .rake file loads, names and declares. Read with the tokenizer in ruby-tokens.ts, so text in a
 * string, a heredoc or a comment is never taken for an import. `require`, `require_relative`, `load` and `autoload` of a
 * path that is written out load that file. With Rails' autoloading (Zeitwerk) there are no such lines: a constant in the
 * code is the import, so every constant is kept with the modules and classes it is written in, which decide what it
 * means. A path worked out when it runs, and `constantize` or `const_get` of a name that is not written out, are opaque.
 * Code it cannot read to its end is unparsed: an error, never a pass. ruby-resolve.ts says which files these are. Pure.
 */

/** A path as far as it is known from one file: on the load path, from the repository's root, the project's, or where Ruby was started. */
export interface RubyPath {
  at: "load" | "repo" | "root" | "cwd";
  path: string;
}

export interface RubyRequire extends RubyPath {
  line: number;
  /** As written, for a message. */
  spec: string;
  /** `load` takes the name as it is, without adding .rb. */
  exact?: boolean;
}

export interface RubyScan {
  requires: RubyRequire[];
  /** Constants named in the code, each with the index in `nests` of the modules and classes around it. -1: from the top, as ::Order is. */
  refs: Array<{ name: string; nest: number; line: number }>;
  /** Full names of the modules and classes around some code, innermost first. */
  nests: string[][];
  /** Full names of the classes, modules and constants the file declares. */
  declares: string[];
  /** Those modules and classes of which it has only other modules and classes in them: a namespace, opened to declare them. */
  spaces: string[];
  /** Folders the file adds to what is autoloaded, or to the load path. `names` is the module they stand under. */
  roots: Array<RubyPath & { kind: "autoload" | "load"; names?: string }>;
  /** It sets up a Rails application. */
  rails?: boolean;
  opaque: OpaqueImport[];
  unparsed?: string;
}

const MAX_CODE = 4_000_000;
const MAX_FOUND = 5000;
const MAX_REFS = 10_000;
const MAX_OPAQUE = 1000;
/** Classes inside classes. Each constant is looked for in all those around it. */
const MAX_NEST = 30;
/** The longest full name that is read. */
const MAX_NAME = 1000;

export const isRubyPath = (p: string) => p.endsWith(".rb") || p.endsWith(".rake");
/** Files that say which gems a project uses and where a gem keeps its code. */
export const isRubyConfigPath = (p: string) => /(?:^|\/)(?:Gemfile|[^/]+\.gemspec)$/.test(p);

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/** A path from a folder. Null when it leads out of the repository. */
export function joinRuby(dir: string, rel: string): string | null {
  const parts = dir ? dir.split("/") : [];
  for (const seg of rel.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg !== "..") parts.push(seg);
    else if (!parts.length) return null;
    else parts.pop();
  }
  return parts.join("/");
}

const LOADERS = new Set(["require", "require_relative", "load", "autoload", "autoload_relative"]);
/** Methods that call another by its name. */
const SENDERS = new Set(["send", "__send__", "public_send", "method", "public_method", "instance_method"]);
/** Settings that list folders to autoload from. */
const ROOT_LISTS = new Set(["autoload_paths", "eager_load_paths", "autoload_once_paths"]);
/** Keywords that end an expression on their line when one is before them. */
const MODIFIERS = new Set(["if", "unless", "while", "until"]);
const CONST_PATH = /^(?:::)?\p{Lu}[\p{L}\p{N}_]*(?:::\p{Lu}[\p{L}\p{N}_]*)*$/u;

export function scanRuby(code: string, file = ""): RubyScan {
  const empty: RubyScan = { requires: [], refs: [], nests: [], declares: [], spaces: [], roots: [], opaque: [] };
  if (code.length > MAX_CODE) return { ...empty, unparsed: "is too large to read" };
  let toks: RubyTok[];
  try {
    toks = tokenizeRuby(code);
  } catch (err) {
    if (err instanceof UnreadableRuby) return { ...empty, unparsed: `has ${err.message}` };
    throw err;
  }
  const is = (k: number, t: RubyTok["t"], v?: string) => toks[k]?.t === t && (v === undefined || toks[k].v === v);
  const punct = (k: number, ...v: string[]) => toks[k]?.t === "p" && v.includes(toks[k].v);
  /** Called on something: x.name or x&.name. */
  const member = (k: number) => punct(k - 1, ".", "&.") || (punct(k - 1, "::") && toks[k]?.t === "id");
  const here = dirOf(file);

  const requires: RubyRequire[] = [];
  const roots: RubyScan["roots"] = [];
  const opaque: OpaqueImport[] = [];
  const marked = new Set<string>();
  const addOpaque = (line: number, kind: OpaqueImport["kind"]) => {
    if (opaque.length >= MAX_OPAQUE || marked.has(`${kind}:${line}`)) return;
    marked.add(`${kind}:${line}`);
    opaque.push({ line, kind });
  };
  const refs = new Map<string, RubyScan["refs"][number]>();
  const declares = new Map<string, boolean>();
  const nests: string[][] = [[]];
  let rails = false;

  /** What is open and waits for its `end`. A class or module has its name, the nest around it, and whether it holds more than other classes. */
  interface Block {
    name?: string;
    outer: number;
    own?: boolean;
    inner?: boolean;
  }
  const blocks: Block[] = [];
  /** The class or module whose body the code is directly in. */
  const scopes: Block[] = [];
  let nest = 0;
  let tooLong = false;
  const addRef = (name: string, line: number, from = nest) => {
    const top = name.startsWith("::");
    const plain = top ? name.slice(2) : name;
    const key = `${top ? -1 : from}:${plain}`;
    if (!refs.has(key)) refs.set(key, { name: plain, nest: top ? -1 : from, line });
  };
  const declare = (name: string, own: boolean) => void declares.set(name, (declares.get(name) ?? false) || own);
  const fullName = (name: string) => (name.startsWith("::") ? name.slice(2) : nests[nest].length ? `${nests[nest][0]}::${name}` : name);

  /** A path as an expression gives it so far. "file" is the path of this file, whose folder is one ".." away. */
  type Value = { at: "none" | "repo" | "root" | "cwd"; path: string };
  const variables = new Map<string, Value | null>();

  /** Where the bracket at k closes. */
  const closes = new Map<number, number>();
  const brackets: number[] = [];
  for (const [k, t] of toks.entries()) {
    if (t.t !== "p") continue;
    if (t.v === "(" || t.v === "[" || t.v === "{") brackets.push(k);
    else if ((t.v === ")" || t.v === "]" || t.v === "}") && brackets.length) closes.set(brackets.pop()!, k);
  }

  const joined = (base: Value, rel: string): Value | null => {
    if (base.at !== "repo") return { at: base.at, path: `${base.path}/${rel.replace(/^\/+/, "")}` };
    const path = joinRuby(base.path, rel);
    return path === null ? null : { at: "repo", path };
  };
  /** A string's text as a path: plain, or with the code of a known folder at its start, as in "#{__dir__}/x". */
  const stringPath = (tok: RubyTok, textOf = tok.v, sub = 0, depth = 0): Value | null => {
    if (textOf.includes("\x01")) return null;
    if (!textOf.includes("\0")) return { at: "none", path: textOf };
    if (textOf[0] !== "\0" || textOf.indexOf("\0", 1) !== -1 || !tok.subs?.[sub]) return null;
    const [from, to] = tok.subs[sub];
    const base = pathAt(from, depth + 1);
    return base && base.end === to ? joined(base, textOf.slice(1)) : null;
  };
  /** The arguments of a call, from its opening bracket or the first argument: each a path, or null. */
  const pathArgs = (open: number, depth: number): { args: Array<Value | null>; end: number } | null => {
    const close = closes.get(open);
    if (close === undefined) return null;
    const args: Array<Value | null> = [];
    for (let k = open + 1; k < close; ) {
      if (is(k, "nl")) {
        k++;
        continue;
      }
      const a = pathAt(k, depth + 1);
      if (!a || !(a.end === close || punct(a.end, ",") || is(a.end, "nl"))) return null;
      args.push(a);
      k = punct(a.end, ",") ? a.end + 1 : a.end;
    }
    return { args, end: close + 1 };
  };
  /** The path that the expression from k gives, when it can be told without running it, and where it ends. */
  function pathAt(k: number, depth = 0): (Value & { end: number }) | null {
    if (depth > 8) return null;
    let v: Value | null = null;
    let end = k;
    const tk = toks[k];
    if (!tk) return null;
    if (tk.t === "s" && (tk.kind === "str" || tk.kind === "sym")) {
      v = stringPath(tk, tk.v, 0, depth);
      end = tk.subs ? tk.subs[tk.subs.length - 1][1] + 1 : k + 1;
      if (is(end, "s") && !is(end, "nl")) return null; // "a" "b"
    } else if (is(k, "id", "__dir__")) {
      v = { at: "repo", path: here };
      end = k + 1;
    } else if (is(k, "id", "__FILE__")) {
      v = { at: "repo", path: file };
      end = k + 1;
    } else if (is(k, "const", "File") && punct(k + 1, ".") && toks[k + 2]?.t === "id") {
      const call = toks[k + 2].v;
      let got: { args: Array<Value | null>; end: number } | null = null;
      if (punct(k + 3, "(") && !toks[k + 3].sp) got = pathArgs(k + 3, depth);
      else if (call === "dirname" || call === "expand_path" || call === "join") {
        // File.dirname __FILE__, or File.expand_path "../lib", __FILE__
        const args: Value[] = [];
        let m = k + 3;
        for (;;) {
          const a = pathAt(m, depth + 1);
          if (!a) return null;
          args.push(a);
          m = a.end;
          if (!punct(m, ",")) break;
          m++;
        }
        got = { args, end: m };
      }
      if (!got || !got.args.length || got.args.some((a) => !a)) return null;
      const [a, b] = got.args as Value[];
      if (call === "dirname" && got.args.length === 1) v = joined(a, "..");
      else if (call === "expand_path" && got.args.length <= 2) v = a.at !== "none" ? a : a.path.startsWith("/") ? null : b ? (b.at === "none" ? null : joined(b, a.path)) : { at: "cwd", path: a.path };
      else if (call === "realpath" && got.args.length === 1) v = a;
      else if (call === "join") v = (got.args.slice(1) as Value[]).reduce<Value | null>((x, y) => (x && y.at === "none" ? joined(x, y.path) : null), a);
      end = got.end;
    } else if ((is(k, "const", "Pathname") && punct(k + 1, "(")) || (is(k, "const", "Pathname") && punct(k + 1, ".") && is(k + 2, "id", "new") && punct(k + 3, "("))) {
      const got = pathArgs(punct(k + 1, "(") ? k + 1 : k + 3, depth);
      if (got?.args.length !== 1) return null;
      v = got.args[0];
      end = got.end;
    } else if (is(k, "const", "Dir") && punct(k + 1, ".") && is(k + 2, "id", "pwd")) {
      v = { at: "cwd", path: "" };
      end = k + 3;
    } else {
      // The folder of the application or engine: Rails.root, config.root, Rails.application.root, Shop::Engine.root.
      let m = k;
      while ((is(m, "const") && punct(m + 1, "::") && is(m + 2, "const")) || ((is(m, "const") || is(m, "id", "config") || is(m, "id", "application") || is(m, "id", "app") || is(m, "id", "self")) && punct(m + 1, ".") && is(m + 2, "id"))) m += 2;
      if (is(m, "id", "root") && !punct(m + 1, "(") && !(m === k && variables.has("root"))) {
        v = { at: "root", path: "" };
        end = m + 1;
      } else if (tk.t === "id" && m === k) {
        v = variables.get(tk.v) ?? null;
        end = k + 1;
      }
    }
    while (v) {
      if (punct(end, ".") && toks[end + 1]?.t === "id") {
        const call = toks[end + 1].v;
        if (call === "join" && punct(end + 2, "(")) {
          const got = pathArgs(end + 2, depth);
          if (!got || !got.args.length) return null;
          for (const a of got.args) v = v && a?.at === "none" ? joined(v, a.path) : null;
          end = got.end;
        } else if (call === "to_s" || call === "to_path" || call === "expand_path" || call === "realpath" || call === "cleanpath" || call === "freeze") {
          if (punct(end + 2, "(") && !punct(end + 3, ")")) return null;
          end += punct(end + 2, "(") ? 4 : 2;
        } else if (call === "parent" || call === "dirname") {
          v = joined(v, "..");
          end += 2;
        } else return null;
      } else if (punct(end, "+", "/") && is(end + 1, "s")) {
        const more = stringPath(toks[end + 1], undefined, 0, depth);
        v = more?.at === "none" && !toks[end + 1].subs ? joined(v, more.path) : null;
        end += 2;
      } else break;
    }
    return v && { ...v, end };
  }
  /** Whether an argument ends at k, so that all of it was read. */
  const ends = (k: number) => !toks[k] || is(k, "nl") || punct(k, ")", ",", ";", "}", "]") || (is(k, "id") && /^(?:if|unless|rescue|and|or|while|until|end)$/.test(toks[k].v));

  const addRequire = (v: Value, line: number, spec: string, exact: boolean) => {
    const path = v.path.replace(/^\.\//, "");
    if (v.at !== "none") requires.push({ at: v.at, path: v.path, line, spec, ...(exact ? { exact } : {}) });
    // "./x" and "../x" are from where Ruby was started, not on the load path.
    else if (/^\.\.?\//.test(v.path)) requires.push({ at: "cwd", path, line, spec, ...(exact ? { exact } : {}) });
    else requires.push({ at: "load", path, line, spec, ...(exact ? { exact } : {}) });
  };

  /** require, require_relative, load and autoload at k. */
  const loader = (k: number) => {
    const tk = toks[k];
    const bracket = punct(k + 1, "(") && !toks[k + 1].sp;
    let m = k + 1 + (bracket || punct(k + 1, "(") ? 1 : 0);
    while (is(m, "nl") && m > k + 1) m++;
    const arg = toks[m];
    // A variable, a method or a key that happens to have the name.
    if (!arg || arg.t === "nl" || arg.t === "p" || arg.t === "label" || (arg.t === "id" && ends(m)) || (arg.t === "id" && /^(?:do|then|in|end)$/.test(arg.v))) {
      if (bracket && arg && !punct(m, ")")) addOpaque(tk.line, "require");
      return;
    }
    if (tk.v === "autoload" || tk.v === "autoload_relative") {
      const name = (is(m, "s") && !arg.subs ? arg.v : "") || "";
      if (name.length > MAX_NAME || !CONST_PATH.test(name)) return addOpaque(tk.line, "require");
      declare(fullName(name), false);
      if (!punct(m + 1, ",")) {
        // ActiveSupport's autoload works the path out from the name: Shop::Invoice is shop/invoice.
        requires.push({ at: "load", path: underscore(fullName(name)), line: tk.line, spec: name });
        return;
      }
      m += 2;
      while (is(m, "nl")) m++;
    }
    const v = pathAt(m);
    if (!v || !v.path || !ends(v.end)) return addOpaque(tk.line, "require");
    const spec = is(m, "s") && !toks[m].subs ? toks[m].v : v.path;
    if (tk.v === "require_relative" || tk.v === "autoload_relative") {
      const path = v.at === "none" ? joinRuby(here, v.path) : v.at === "repo" ? v.path : null;
      if (path === null) return addOpaque(tk.line, "require");
      requires.push({ at: "repo", path, line: tk.line, spec });
    } else addRequire(v, tk.line, spec, tk.v === "load");
  };

  /** The folders that a list from k on adds: one path, some in brackets or in %w(…), or what Dir[…] matches. False when it cannot be told. */
  const addRoots = (k: number, kind: "autoload" | "load", names?: string): boolean => {
    const put = (v: Value | null): boolean => {
      if (!v) return false;
      const at = v.at === "none" ? "root" : v.at;
      roots.push({ at, path: v.path, kind, ...(names ? { names } : {}) });
      return true;
    };
    let m = k;
    if (punct(m, "(")) m++;
    if (punct(m, "*")) m++;
    while (is(m, "nl")) m++;
    const tk = toks[m];
    if (!tk) return false;
    if (tk.t === "s" && tk.kind === "words") {
      let sub = 0;
      return tk.v.split(/\s+/).filter(Boolean).every((w) => {
        const v = stringPath(tk, w, sub);
        sub += w.split("\0").length - 1;
        return put(v);
      });
    }
    if (is(m, "const", "Dir") && (punct(m + 1, "[") || (punct(m + 1, ".") && is(m + 2, "id", "glob") && punct(m + 3, "(")))) {
      const got = pathArgs(punct(m + 1, "[") ? m + 1 : m + 3, 0);
      return !!got && got.args.every(put) && ends(got.end);
    }
    if (punct(m, "[")) {
      const got = pathArgs(m, 0);
      return !!got && got.args.every(put);
    }
    for (;;) {
      const v = pathAt(m);
      if (!v || !ends(v.end) || !put(v)) return false;
      if (!punct(v.end, ",") || is(v.end + 1, "label")) return true;
      m = v.end + 1;
    }
  };

  /** The `do` of a while, until or for, which has no `end` of its own, and the brackets open where it is. */
  let loop: number | null = null;
  let depth = 0;

  for (let j = 0; j < toks.length; j++) {
    const tk = toks[j];
    const scope = scopes[scopes.length - 1];
    if (tk.t === "nl") {
      // The condition of a loop goes on behind an `or` or another operator.
      if (loop === depth && endsValue(j - 1)) loop = null;
      continue;
    }
    if (tk.t === "p") {
      if (tk.v === "(" || tk.v === "[" || tk.v === "{") depth++;
      else if (tk.v === ")" || tk.v === "]" || tk.v === "}") depth--;
      else if (tk.v === ";" && loop === depth) loop = null;
      else if (tk.v === "&" && is(j + 1, "s") && toks[j + 1].kind === "sym") {
        // map(&:constantize)
        if (/^(?:safe_)?constantize$|^const_get$/.test(toks[j + 1].v)) addOpaque(tk.line, "reflect");
        else if (LOADERS.has(toks[j + 1].v)) addOpaque(tk.line, "require_value");
      }
      if (scope && tk.v !== ";") scope.own = true;
      continue;
    }

    if (tk.t === "id" && !member(j)) {
      const v = tk.v;
      if (v === "end") {
        const b = blocks.pop();
        if (!b) return { ...empty, unparsed: `has an end on line ${tk.line} that closes nothing` };
        if (b.name !== undefined) {
          scopes.pop();
          declare(b.name, b.own === true || !b.inner);
          nest = b.outer;
        }
        continue;
      }
      if (v === "class" && punct(j + 1, "<<")) {
        // class << self: the same names are around its code.
        blocks.push({ outer: nest });
        if (scope) scope.own = true;
        continue;
      }
      if (v === "class" || v === "module") {
        let m = j + 1;
        let name = punct(m, "::") ? "::" : "";
        if (name) m++;
        while (is(m, "const")) {
          name += toks[m++].v;
          if (!punct(m, "::")) break;
          name += "::";
          m++;
        }
        name = name.replace(/(.)::$/, "$1");
        const full = fullName(name);
        if (scope) scope.inner = true;
        if (!name || name === "::") {
          blocks.push({ outer: nest }); // class self::Name, whose name is not known
          continue;
        }
        if (full.length > MAX_NAME) return { ...empty, unparsed: `has a name of more than ${MAX_NAME} characters` };
        const b: Block = { name: full, outer: nest };
        if (v === "class" && punct(m, "<")) {
          // Its parent is named outside of it: up to the end of the line.
          b.own = true;
          m++;
          while (toks[m] && !is(m, "nl") && !punct(m, ";")) {
            if (is(m, "const") && !punct(m - 1, "::")) m = constant(m);
            else if (is(m, "id") && (toks[m].v === "do" || toks[m].v === "constantize" || toks[m].v === "const_get")) break;
            else m++;
          }
        }
        blocks.push(b);
        scopes.push(b);
        if (nests[nest].length >= MAX_NEST) return { ...empty, unparsed: `nests more than ${MAX_NEST} classes in each other` };
        nests.push([full, ...nests[nest]]);
        nest = nests.length - 1;
        j = m - 1;
        continue;
      }
      if (scope) scope.own = true;
      if (v === "def") {
        let m = j + 1;
        if (!is(m, "name")) while (toks[m] && !is(m, "name") && !is(m, "nl")) m++;
        if (is(m, "name")) {
          const after = punct(m + 1, "(") ? (closes.get(m + 1) ?? m) + 1 : m + 1;
          // def total = …, which has no end
          if (!punct(after, "=")) blocks.push({ outer: nest });
          if (is(j + 1, "const")) addRef(toks[j + 1].v, tk.line);
          j = m;
        } else blocks.push({ outer: nest });
        continue;
      }
      if (v === "begin" || v === "case") {
        blocks.push({ outer: nest });
        continue;
      }
      if (v === "do") {
        if (loop === depth) loop = null;
        else blocks.push({ outer: nest });
        continue;
      }
      if (MODIFIERS.has(v) || v === "for") {
        if (v !== "for" && endsValue(j - 1)) continue;
        blocks.push({ outer: nest });
        if (v !== "if" && v !== "unless") loop = depth;
        continue;
      }
      if (LOADERS.has(v)) {
        if (!is(j - 1, "id", "alias") && !is(j - 2, "id", "alias")) loader(j);
        continue;
      }
      // root = File.expand_path("..", __dir__), for the paths made from it. One set twice is not known.
      if (punct(j + 1, "=")) {
        const value = pathAt(j + 2);
        variables.set(v, value && ends(value.end) && !variables.has(v) ? value : null);
        continue;
      }
    } else if (scope) scope.own = true;

    if (tk.t === "const") {
      if (punct(j - 1, "::") && !(j < 2 || toks[j - 1].sp || !endsValue(j - 2))) continue; // x::Name, of a value
      const end = constant(j);
      // Kernel.require "x", Zeitwerk::Loader.for_gem and Shop.autoload :Invoice, "shop/invoice"
      if (punct(end, ".") && is(end + 1, "id")) {
        const called = toks[end + 1].v;
        if (tk.v === "Kernel" && LOADERS.has(called)) loader(end + 1);
        else if (called === "autoload" && !is(end + 2, "nl") && !punct(end + 2, "=")) {
          const at = punct(end + 2, "(") ? end + 3 : end + 2;
          if (is(at, "s")) loader(end + 1);
        } else if (is(end - 1, "const", "Loader") && (called === "for_gem" || called === "for_gem_extension")) roots.push({ at: "repo", path: here, kind: "autoload" });
      }
      j = end - 1;
      continue;
    }
    if (tk.t === "label") {
      // has_many :orders, class_name: "Billing::Order"
      if (tk.v === "class_name" && is(j + 1, "s") && !toks[j + 1].subs && CONST_PATH.test(toks[j + 1].v)) addRef(toks[j + 1].v, tk.line);
      continue;
    }
    if (tk.t === "var" && (tk.v === "$LOAD_PATH" || tk.v === "$:")) {
      const m = punct(j + 1, "<<", "+=") ? j + 2 : punct(j + 1, ".") && is(j + 2, "id") && /^(?:unshift|push|prepend|append|concat)$/.test(toks[j + 2].v) ? j + 3 : -1;
      if (m !== -1 && !addRoots(m, "load")) addOpaque(tk.line, "require");
      continue;
    }
    if (tk.t !== "id") continue;

    const { v } = tk;
    if (v === "constantize" || v === "safe_constantize") {
      if (!member(j)) continue;
      const of = toks[j - 2];
      if (of?.t === "s" && CONST_PATH.test(of.v)) addRef(`::${of.v.replace(/^::/, "")}`, tk.line);
      else addOpaque(tk.line, "reflect");
    } else if (v === "const_get") {
      const m = punct(j + 1, "(") ? j + 2 : j + 1;
      const arg = toks[m];
      if (!arg || arg.t === "nl") continue;
      if (arg.t !== "s" || arg.subs || !CONST_PATH.test(arg.v)) {
        addOpaque(tk.line, "reflect");
        continue;
      }
      // Billing.const_get(:Invoice) is Billing::Invoice, and Object.const_get("Invoice") is ::Invoice.
      let from = j - 2;
      while (member(j) && is(from, "const") && punct(from - 1, "::") && is(from - 2, "const")) from -= 2;
      const of = member(j) && is(from, "const") ? toks.slice(from, j - 1).map((t) => t.v).join("") : "";
      addRef(of === "Object" || of === "Kernel" ? `::${arg.v}` : of ? `${of}::${arg.v}` : arg.v, tk.line);
    } else if (SENDERS.has(v)) {
      const m = punct(j + 1, "(") ? j + 2 : j + 1;
      if (!is(m, "s") || toks[m].subs) continue;
      if (LOADERS.has(toks[m].v)) addOpaque(tk.line, "require_value");
      else if (/^(?:safe_)?constantize$|^const_get$/.test(toks[m].v)) addOpaque(tk.line, "reflect");
    } else if (v === "alias" || v === "alias_method") {
      // Another name for require: what is called by it is not followed. A class may well have a load of its own.
      const m = v === "alias" ? j + 2 : punct(j + 1, "(") ? j + 4 : j + 3;
      if (toks[m]?.v === "require" || toks[m]?.v === "require_relative") addOpaque(tk.line, "require_value");
    } else if (ROOT_LISTS.has(v) && member(j)) {
      const m = punct(j + 1, "<<", "+=", "=") ? j + 2 : punct(j + 1, ".") && is(j + 2, "id") && /^(?:unshift|push|prepend|append|concat|<<)$/.test(toks[j + 2].v) ? j + 3 : -1;
      if (m !== -1 && !addRoots(m, "autoload")) addOpaque(tk.line, "glob");
    } else if ((v === "autoload_lib" || v === "autoload_lib_once") && member(j)) roots.push({ at: "root", path: "lib", kind: "autoload" });
    else if (v === "push_dir" && member(j)) {
      // loader.push_dir(Rails.root.join("app/services"), namespace: Services)
      const close = punct(j + 1, "(") ? (closes.get(j + 1) ?? j) : j;
      let names: string | undefined;
      for (let m = j + 2; m < close; m++) if (is(m, "label", "namespace") && is(m + 1, "const")) names = toks.slice(m + 1, close).map((t) => t.v).join("");
      if (names !== undefined && !CONST_PATH.test(names)) addOpaque(tk.line, "glob");
      else if (!addRoots(j + 1, "autoload", names?.replace(/^::/, ""))) addOpaque(tk.line, "glob");
    } else if (v === "add" && member(j) && is(j - 2, "id", "paths") && punct(j + 1, "(", "") && is(j + 2, "s")) {
      // config.paths.add "lib", eager_load: true
      const close = closes.get(j + 1) ?? j;
      for (let m = j + 2; m < close; m++) if (is(m, "label", "eager_load") || is(m, "label", "autoload")) if (!addRoots(j + 1, "autoload")) addOpaque(tk.line, "glob");
    }
  }
  if (tooLong) return { ...empty, unparsed: `has a name of more than ${MAX_NAME} characters` };
  if (blocks.length) return { ...empty, unparsed: "has a class, method or block without its end" };
  if (roots.length > MAX_FOUND) return { ...empty, unparsed: `adds more than ${MAX_FOUND} folders to load from` };
  if (requires.length > MAX_FOUND) return { ...empty, unparsed: `has more than ${MAX_FOUND} requires` };
  if (refs.size > MAX_REFS) return { ...empty, unparsed: `names more than ${MAX_REFS} constants` };
  return {
    requires,
    refs: [...refs.values()],
    nests,
    declares: [...declares.keys()],
    spaces: [...declares].filter(([, own]) => !own).map(([name]) => name),
    roots,
    ...(rails ? { rails } : {}),
    opaque,
  };

  /** A constant from k, with the parts behind it: Billing::Invoice::LIMIT. Takes it as named or declared, and returns where it ends. */
  function constant(k: number): number {
    const { line } = toks[k];
    // ::Order is from the top, unless the `::` is behind a value.
    let name = punct(k - 1, "::") ? "::" : "";
    let m = k;
    for (;;) {
      name += toks[m++].v;
      if (!punct(m, "::") || !is(m + 1, "const") || name.length > MAX_NAME) break;
      name += "::";
      m++;
    }
    // Retries = 3, Order = Struct.new(:id)
    if (punct(m, "=", "||=") && !punct(k - 1, ",", "|", "(")) declare(fullName(name), true);
    else addRef(name, line);
    if (/^(?:::)?Rails::Application$/.test(name)) rails = true;
    if (name.length > MAX_NAME) tooLong = true;
    return m;
  }
  /** Whether the token at k ends a value, so that an `if` behind it is its condition. */
  function endsValue(k: number): boolean {
    const t = toks[k];
    if (!t || t.t === "nl" || t.t === "label") return false;
    if (t.t === "p") return t.v === ")" || t.v === "]" || t.v === "}";
    if (t.t !== "id" || member(k)) return true;
    return !/^(?:if|unless|while|until|and|or|not|when|in|do|then|else|elsif|case|begin|ensure|rescue|for|defined\?)$/.test(t.v);
  }
}

/** The path that autoloading looks for a constant at: Billing::HTTPClient is billing/http_client. */
export function underscore(name: string): string {
  const s = name.replace(/::/g, "/");
  const upper = (c: string | undefined) => c !== undefined && c >= "A" && c <= "Z";
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const before = s[i - 1];
    if (upper(c) && /[a-z\d]/.test(before ?? "")) out += "_";
    else if (upper(c) && upper(before) && /[a-z]/.test(s[i + 1] ?? "")) out += "_";
    out += c.toLowerCase();
  }
  return out;
}
