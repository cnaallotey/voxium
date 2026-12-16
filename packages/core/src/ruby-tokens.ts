/**
 * The tokens of Ruby code, for ruby.ts. Knows Ruby's comments (with =begin and =end, and __END__), every form of string
 * (quotes, %q %Q %w %W %i %I %s %r %x with any delimiter, heredocs, character literals, backticks, symbols, regexes) and
 * the code in their `#{…}`, which is read as code in its place. Whether a `/`, `%`, `<<` or `?` starts a literal depends
 * on what is before it, and on which names were assigned, as Ruby's own reader decides it. One pass, without recursion.
 */

export interface RubyTok {
  /**
   * id: a name or keyword; const: a name with a capital; name: what `def` defines; label: `key:`; s: a string, symbol,
   * regex or list of words; e: the end of a string that has code in it, whose tokens are between the two; var: $x and @x;
   * num: a number; nl: the end of a line; p: anything else.
   */
  t: "id" | "const" | "name" | "label" | "s" | "e" | "var" | "num" | "nl" | "p";
  v: string;
  line: number;
  /** Space before it. */
  sp?: boolean;
  /** For a string: its text has "\0" where code is, and this is which kind it is. */
  kind?: "str" | "sym" | "words" | "other";
  /** For a string with code in it: where the code of each "\0" starts and ends among the tokens. */
  subs?: Array<[from: number, to: number]>;
}

export class UnreadableRuby extends Error {}

const isWordStart = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c > 127;
const isDigit = (c: number) => c >= 48 && c <= 57;
const isWord = (c: number) => isWordStart(c) || isDigit(c);

/** Keywords after which an expression starts, so that a `/` there starts a regex. */
const BEFORE_EXPRESSION = new Set(["if", "unless", "while", "until", "and", "or", "not", "return", "when", "in", "do", "then", "else", "elsif", "case", "begin", "rescue", "ensure", "break", "next", "for", "module", "class", "undef", "alias", "defined?", "BEGIN", "END"]);
/** Keywords that are values themselves. */
const VALUES = new Set(["end", "self", "true", "false", "nil", "__FILE__", "__LINE__", "__dir__", "__method__", "__ENCODING__", "redo", "retry"]);

const OPERATORS = ["**=", "<=>", "===", "<<=", ">>=", "&&=", "||=", "...", "**", "==", "=~", "=>", "!~", "!=", "<<", ">>", "<=", ">=", "&&", "||", "&.", "::", "->", "..", "+=", "-=", "*=", "/=", "%=", "|=", "&=", "^="];
const BY_FIRST = new Map<string, string[]>();
for (const op of OPERATORS) BY_FIRST.set(op[0], [...(BY_FIRST.get(op[0]) ?? []), op]);

const PAIRS: Record<string, string> = { "(": ")", "[": "]", "{": "}", "<": ">" };
/** What a method may be called besides a word, after `def` or in a symbol. */
const OPERATOR_NAME = /(?:\[\]=?|\*\*|<=>|===?|=~|![=~]?|<<|>>|<=|>=|[+-]@|[+\-*/%<>&|^~`])/y;

interface Literal {
  tok: RubyTok;
  close: string;
  /** The opening bracket, which nests, for delimiters that come in pairs. */
  open: string;
  depth: number;
  /** Whether it can have code in it. */
  code: boolean;
  regex: boolean;
  /** For a heredoc: where its text ends and where the code goes on behind its closing line. */
  end?: number;
  next?: number;
  parts: string[];
}

interface Heredoc {
  tok: RubyTok;
  id: string;
  indented: boolean;
  code: boolean;
}

export function tokenizeRuby(code: string): RubyTok[] {
  const out: RubyTok[] = [];
  const n = code.length;
  let i = code.charCodeAt(0) === 0xfeff ? 1 : 0;
  let line = 1;
  let space = false;
  /** Heredocs whose text starts on the next line. */
  let pending: Heredoc[] = [];
  /** Those whose text is being read, the next one last. */
  let reading: Heredoc[] = [];
  /** Strings whose `#{…}` is being read, innermost last, with the braces open in it and the heredocs that wait outside it. */
  const open: Array<{ literal: Literal; braces: number; pending: Heredoc[]; reading: Heredoc[] }> = [];
  /** Names that were assigned or are parameters, so that `x /2` divides. */
  const assigned = new Set<string>();
  /** The ternary `?` that wait for their `:`. */
  let ternaries = 0;
  let params = "none" as "none" | "def" | "pipe";
  let parens = 0;
  /** How many tokens there are when the brackets of a method's parameters close: its code starts there. */
  let body = -1;

  const push = (t: RubyTok["t"], v: string, more?: Partial<RubyTok>): RubyTok => {
    const tok: RubyTok = { t, v, line, ...(space ? { sp: true } : {}), ...more };
    out.push(tok);
    space = false;
    return tok;
  };
  const last = () => out[out.length - 1];
  /** Whether an expression may start after the last token, rather than an operator follow it. */
  const starts = (): boolean => {
    const p = last();
    if (!p || out.length === body) return true;
    if (p.t === "nl" || p.t === "label") return true;
    if (p.t === "p") return p.v !== ")" && p.v !== "]" && p.v !== "}";
    if (p.t === "id") return BEFORE_EXPRESSION.has(p.v) && !afterDot(out.length - 1);
    return false;
  };
  const afterDot = (k: number) => out[k - 1]?.t === "p" && (out[k - 1].v === "." || out[k - 1].v === "&.");
  /** Whether the last token may be a method called without brackets, whose argument starts here: `puts /x/`, with no space behind. */
  const command = (): boolean => {
    const p = last();
    if (p?.t !== "id" || !space || /\s/.test(code[i + 1] ?? " ")) return false;
    return !VALUES.has(p.v) && (afterDot(out.length - 1) || !assigned.has(p.v));
  };

  let lineStarts: { exact: Map<string, number[]>; trimmed: Map<string, number[]> } | undefined;
  /** Where the line that closes a heredoc starts, from a position on, or -1. */
  const closing = (id: string, indented: boolean, from: number): number => {
    if (!lineStarts) {
      lineStarts = { exact: new Map(), trimmed: new Map() };
      for (let at = 0; at <= n; ) {
        let end = code.indexOf("\n", at);
        if (end === -1) end = n;
        if (end - at <= 300) {
          const text = code.slice(at, end).replace(/\r$/, "");
          for (const [map, key] of [[lineStarts.exact, text], [lineStarts.trimmed, text.trimStart()]] as const) {
            if (!key) continue;
            const list = map.get(key);
            if (list) list.push(at);
            else map.set(key, [at]);
          }
        }
        at = end + 1;
      }
    }
    const list = (indented ? lineStarts.trimmed : lineStarts.exact).get(id);
    if (!list) return -1;
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid] < from) lo = mid + 1;
      else hi = mid;
    }
    return lo < list.length ? list[lo] : -1;
  };

  /** Read a literal's text from i to its end (true), or to the code in it (false), which is then read as code. */
  const text = (l: Literal): boolean => {
    let from = i;
    const take = () => void (l.parts.length < 1000 && l.parts.push(code.slice(from, i)));
    for (;;) {
      if (l.end !== undefined ? i >= l.end : i >= n) {
        if (l.end === undefined) throw new UnreadableRuby("a string that never closes");
        take();
        i = l.next!;
        line++;
        return true;
      }
      const c = code[i];
      if (c === "\\") {
        // In a plain string only the delimiter and the backslash are escaped. A heredoc without code has no escapes.
        if (l.end !== undefined && !l.code) {
          i++;
          continue;
        }
        take();
        i++;
        if (i >= n) continue;
        if (code[i] === "\n") line++;
        from = i;
        if (l.code && /[a-zA-Z0-9\n]/.test(code[i])) {
          // An escape such as \n or A, which no path has.
          l.parts.push("\x01");
          from = i + 1;
        }
        i++;
        continue;
      }
      if (c === "\n") line++;
      if (l.end === undefined) {
        if (l.open && c === l.open) l.depth++;
        else if (c === l.close && l.depth-- === 0) {
          take();
          i++;
          return true;
        }
      }
      if (c === "#" && l.code) {
        if (code[i + 1] === "{") {
          take();
          l.parts.push("\0");
          i += 2;
          space = false;
          // A token of its own, so that the code after it is not taken to follow a value.
          push("p", "#{");
          (l.tok.subs ??= []).push([out.length, out.length]);
          open.push({ literal: l, braces: 0, pending, reading });
          pending = [];
          reading = [];
          return false;
        }
        if (code[i + 1] === "@" || code[i + 1] === "$") {
          take();
          l.parts.push("\x01");
          from = i;
        }
      }
      i++;
    }
  };
  const finish = (l: Literal) => {
    l.tok.v = l.parts.join("");
    if (l.regex) while (i < n && /[a-z]/.test(code[i])) i++;
    space = false;
    if (l.tok.subs) push("e", "");
  };
  /** Start a literal whose text is from i. */
  const literal = (close: string, opening: string, withCode: boolean, kind: RubyTok["kind"], regex = false) => {
    const l: Literal = { tok: push("s", "", { kind }), close, open: opening, depth: 0, code: withCode, regex, parts: [] };
    if (text(l)) finish(l);
  };
  /** Read the heredocs that start here, at the beginning of a line. Stops at code in one, and goes on after it. */
  const heredocs = () => {
    if (pending.length && !reading.length) {
      reading = pending.reverse();
      pending = [];
    }
    while (reading.length) {
      const h = reading.pop()!;
      const end = closing(h.id, h.indented, i);
      if (end === -1) throw new UnreadableRuby("a heredoc that never closes");
      const after = code.indexOf("\n", end);
      const l: Literal = { tok: h.tok, close: "", open: "", depth: 0, code: h.code, regex: false, end, next: after === -1 ? n : after + 1, parts: [] };
      if (!text(l)) return;
      finishHeredoc(l);
    }
  };
  const finishHeredoc = (l: Literal) => {
    l.tok.v = l.parts.join("");
    space = false;
  };

  while (i < n) {
    const c = code[i];
    const k = code.charCodeAt(i);
    if (c === "\n") {
      // A call goes on behind a dot.
      if (!afterDot(out.length)) push("nl", "");
      if (params === "def" && parens === 0) params = "none";
      ternaries = 0;
      line++;
      i++;
      heredocs();
      if (code[i] === "=" && code[i - 1] === "\n" && /^=begin(?:\s|$)/.test(code.slice(i, i + 7))) comment();
      else if (code[i] === "_" && code[i - 1] === "\n" && /^__END__\r?(?:\n|$)/.test(code.slice(i, i + 9))) break;
      continue;
    }
    if (k <= 32) {
      space = true;
      i++;
      continue;
    }
    if (i === 0 && code.startsWith("=begin")) {
      comment();
      continue;
    }
    if (c === "#") {
      const end = code.indexOf("\n", i);
      i = end === -1 ? n : end;
      continue;
    }
    if (c === "\\" && /^\\\r?\n/.test(code.slice(i, i + 3))) {
      // The line goes on.
      i = code.indexOf("\n", i) + 1;
      line++;
      space = true;
      continue;
    }
    if (last()?.t === "id" && last().v === "def" && !afterDot(out.length - 1)) {
      if (defName()) continue;
    }
    if (aliased()) {
      // alias / +
      OPERATOR_NAME.lastIndex = i;
      const op = OPERATOR_NAME.exec(code);
      if (op) {
        push("name", op[0]);
        i += op[0].length;
        continue;
      }
    }
    if (isWordStart(k)) {
      word();
      continue;
    }
    if (isDigit(k)) {
      let j = i + 1;
      while (j < n && (isWord(code.charCodeAt(j)) || (code[j] === "." && isDigit(code.charCodeAt(j + 1))) || (/[+-]/.test(code[j]) && /^\d[\d_.]*[eE]$/.test(code.slice(Math.max(i, j - 40), j)) && isDigit(code.charCodeAt(j + 1))))) j++;
      push("num", "");
      i = j;
      continue;
    }
    if (c === "@" || c === "$") {
      let j = i + 1;
      if (c === "@" && code[j] === "@") j++;
      if (isWord(code.charCodeAt(j))) while (j < n && isWord(code.charCodeAt(j))) j++;
      else if (c === "$") j += code[j] === "-" ? 2 : 1;
      push("var", code.slice(i, j));
      i = j;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const call = c === "`" && afterDot(out.length);
      i++;
      if (call) push("id", "`");
      else literal(c, "", c !== "'", c === "`" ? "other" : "str");
      continue;
    }
    if (c === ":" && code[i + 1] !== ":") {
      const next = code[i + 1];
      // `"key":` and the colon of a ternary are no symbols.
      const glued = !space && (last()?.t === "s" || last()?.t === "e");
      if (!glued && (next === '"' || next === "'")) {
        i += 2;
        literal(next, "", next === '"', "sym");
        continue;
      }
      if (!glued && isWordStart(code.charCodeAt(i + 1)) && (starts() || space)) {
        let j = i + 2;
        while (j < n && isWord(code.charCodeAt(j))) j++;
        if ((code[j] === "?" || code[j] === "!" || code[j] === "=") && !/[=~>]/.test(code[j + 1] ?? "")) j++;
        push("s", code.slice(i + 1, j), { kind: "sym" });
        i = j;
        continue;
      }
      OPERATOR_NAME.lastIndex = i + 1;
      const op = !glued && (starts() || (space && !ternaries)) ? OPERATOR_NAME.exec(code) : null;
      if (op) {
        push("s", op[0], { kind: "sym" });
        i += 1 + op[0].length;
        continue;
      }
      if (!glued && next === "@" && (starts() || (space && !ternaries))) {
        let j = i + 2;
        while (j < n && (code[j] === "@" || isWord(code.charCodeAt(j)))) j++;
        push("s", code.slice(i + 1, j), { kind: "sym" });
        i = j;
        continue;
      }
      if (ternaries) ternaries--;
      push("p", ":");
      i++;
      continue;
    }
    const dotted = afterDot(out.length);
    if (c === "/" && !dotted && (starts() || (command() && code[i + 1] !== "=" && closesOnLine(i + 1, "/")))) {
      i++;
      literal("/", "", true, "other", true);
      continue;
    }
    if (c === "%" && !dotted && (starts() || command())) {
      const m = /^%([qQwWiIsrx]?)([^\w\s\x80-￿])/.exec(code.slice(i, i + 3));
      if (m && !(m[2] === "=" && !starts())) {
        i += m[0].length;
        const close = PAIRS[m[2]] ?? m[2];
        const kind = /[wWiI]/.test(m[1] || "-") ? "words" : m[1] === "s" ? "sym" : m[1] === "r" || m[1] === "x" ? "other" : "str";
        literal(close, PAIRS[m[2]] ? m[2] : "", !/[qwis]/.test(m[1] || "-"), kind, m[1] === "r");
        continue;
      }
    }
    if (c === "<" && code[i + 1] === "<" && !dotted && !(last()?.t === "id" && last().v === "class")) {
      const m = /^<<([~-]?)(?:(["'`])([^\n]{1,200}?)\2|([A-Za-z_\x80-￿][\w\x80-￿]*))/.exec(code.slice(i, i + 220));
      if (m && (starts() || (space && (m[1] === "~" || last()?.t === "id") && !(last()?.t === "id" && assigned.has(last().v) && !afterDot(out.length - 1))))) {
        const id = m[3] ?? m[4];
        const eol = code.indexOf("\n", i);
        if (eol !== -1 && closing(id, m[1] !== "", eol + 1) !== -1) {
          pending.push({ tok: push("s", "", { kind: "other" }), id, indented: m[1] !== "", code: m[2] !== "'" });
          i += m[0].length;
          continue;
        }
        if (m[1] === "~") throw new UnreadableRuby("a heredoc that never closes");
      }
    }
    if (c === "?" && !dotted && (starts() || command())) {
      // A character: ?a, ?\n. With a word behind it, it is something else.
      const m = /^\?(?:\\(?:u\{[^}\n]{0,20}\}|u[\da-fA-F]{4}|x[\da-fA-F]{1,2}|(?:[CM]-|c)+\\?.|[^\n])|[^\s\\])/u.exec(code.slice(i, i + 40));
      if (m && !isWord(code.charCodeAt(i + m[0].length))) {
        push("s", "", { kind: "other" });
        i += m[0].length;
        continue;
      }
    }
    if (c === "?") ternaries++;
    if (c === "{" || c === "}") {
      const inner = open[open.length - 1];
      if (inner && c === "{") inner.braces++;
      else if (inner && inner.braces-- === 0) {
        // The end of the code in a string: its text goes on.
        open.pop();
        i++;
        const subs = inner.literal.tok.subs!;
        subs[subs.length - 1][1] = out.length;
        for (const h of pending) inner.pending.push(h);
        pending = inner.pending;
        reading = inner.reading;
        if (text(inner.literal)) {
          if (inner.literal.end !== undefined) {
            finishHeredoc(inner.literal);
            heredocs();
          } else finish(inner.literal);
        }
        continue;
      }
      push("p", c);
      i++;
      continue;
    }
    let op = BY_FIRST.get(c)?.find((o) => code.startsWith(o, i)) ?? c;
    // `{ || x }` and `do || x` have no parameters; `[a, *b]` and `&.` stay as they are.
    if (op === "&." && !isWordStart(code.charCodeAt(i + 2)) && code[i + 2] !== "(") op = "&";
    if (/^(?:[^=!<>]{0,2}=)$/.test(op) && last()?.t === "id") assigned.add(last().v);
    if (op === "|" && params !== "pipe" && (last()?.t === "p" && last().v === "{" || (last()?.t === "id" && last().v === "do"))) params = "pipe";
    else if (op === "|" && params === "pipe") params = "none";
    if (op === "(" && params === "def") parens++;
    else if (op === ")" && params === "def" && --parens <= 0) {
      params = "none";
      body = out.length + 1;
    }
    push("p", op);
    i += op.length;
  }
  if (open.length) throw new UnreadableRuby("a string that never closes");
  if (pending.length) throw new UnreadableRuby("a heredoc that never closes");
  return out;

  /** A comment from =begin to the line that starts with =end. */
  function comment(): void {
    for (;;) {
      const end = code.indexOf("\n", i);
      if (end === -1) throw new UnreadableRuby("a comment that never closes");
      i = end + 1;
      line++;
      if (code.startsWith("=end", i) && !isWord(code.charCodeAt(i + 4))) break;
    }
    const end = code.indexOf("\n", i);
    i = end === -1 ? n : end;
  }
  function closesOnLine(from: number, close: string): boolean {
    for (let j = from; j < n && code[j] !== "\n"; j++) {
      if (code[j] === "\\") j++;
      else if (code[j] === close) return true;
    }
    return false;
  }
  /** The name after `def`, which may be a keyword or an operator. False when what follows is the object it is defined on. */
  function defName(): boolean {
    let j = i;
    if (isWordStart(k0())) {
      while (j < n && isWord(code.charCodeAt(j))) j++;
      if (code[j] === "." || (code[j] === ":" && code[j + 1] === ":")) {
        // def self.name: the object, then its method.
        const from = i;
        push(/^[A-Z]/.test(code.slice(from, j)) ? "const" : "id", code.slice(from, j));
        push("p", ".");
        i = j + (code[j] === "." ? 1 : 2);
        j = i;
        while (j < n && isWord(code.charCodeAt(j))) j++;
      }
    }
    if (j > i) {
      if ((code[j] === "?" || code[j] === "!") && code[j + 1] !== "=") j++;
      else if (code[j] === "=" && !/[=~>]/.test(code[j + 1] ?? "")) j++;
    } else {
      OPERATOR_NAME.lastIndex = i;
      const op = OPERATOR_NAME.exec(code);
      if (!op) return false;
      j = i + op[0].length;
    }
    push("name", code.slice(i, j));
    i = j;
    params = "def";
    parens = 0;
    return true;
  }
  /** Whether what comes is one of the two names of an `alias`, or that of an `undef`. */
  function aliased(): boolean {
    const a = out[out.length - 1];
    const b = out[out.length - 2];
    return (a?.t === "id" && (a.v === "alias" || a.v === "undef") && !afterDot(out.length - 1)) || (b?.t === "id" && b.v === "alias" && a.t !== "nl" && !afterDot(out.length - 2));
  }
  function k0(): number {
    return code.charCodeAt(i);
  }
  function word(): void {
    let j = i + 1;
    while (j < n && isWord(code.charCodeAt(j))) j++;
    if ((code[j] === "?" || code[j] === "!") && (code[j + 1] !== "=" || /[=~>]/.test(code[j + 2] ?? ""))) j++;
    const v = code.slice(i, j);
    const upper = (v[0] >= "A" && v[0] <= "Z") || (v.charCodeAt(0) > 127 && /^\p{Lu}/u.test(v));
    const inParams = params !== "none";
    // `key: value`, but not the `a ? b : c` of a ternary, nor A::B.
    if (code[j] === ":" && code[j + 1] !== ":" && !afterDot(out.length) && !(ternaries && !/\s/.test(code[j - 1]) && last()?.t === "p" && last().v === "?")) {
      push("label", v);
      if (inParams) assigned.add(v);
      i = j + 1;
      return;
    }
    if (inParams && !upper) assigned.add(v);
    push(upper && !/[?!]$/.test(v) ? "const" : "id", v);
    i = j;
  }
}
