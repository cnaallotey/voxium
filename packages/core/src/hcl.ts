/*
 * A small reader of HCL, the language of Terraform files: enough to find the blocks (resource "aws_s3_bucket" "logs"
 * { ... }), their nested blocks and their attributes, with literal values read and everything else kept as an
 * expression. It never runs anything and never resolves variables: what is only known when Terraform runs is "expr".
 * Bounded by MAX_TOKENS and MAX_DEPTH, so no file makes it work without end.
 */

export type HclValue =
  | { t: "str"; v: string; /** Has ${...} in it, so the value is only partly known. */ interp: boolean }
  | { t: "num"; v: number }
  | { t: "bool"; v: boolean }
  | { t: "null" }
  | { t: "list"; items: HclValue[] }
  | { t: "map"; entries: Array<{ key: string; value: HclValue }> }
  | { t: "call"; name: string; args: HclValue[] }
  | { t: "expr"; text: string };

export interface HclBlock {
  type: string;
  labels: string[];
  line: number;
  attrs: Record<string, HclValue>;
  /** Line of each attribute. */
  attrLines: Record<string, number>;
  blocks: HclBlock[];
}

export type HclResult = { ok: true; blocks: HclBlock[] } | { ok: false; reason: string; line: number };

/** Every byte is at most one token, so this is reached only past MAX_TF_BYTES in infra.ts. */
const MAX_TOKENS = 1_000_001;
const MAX_DEPTH = 64;

type Tok =
  | { k: "id"; v: string; line: number }
  | { k: "str"; v: string; interp: boolean; line: number }
  | { k: "num"; v: number; line: number }
  | { k: "p"; v: string; line: number }
  | { k: "nl"; line: number };

class HclError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}

/** The text of a quoted string from its opening quote: its value, whether it has interpolations, and where it ends. */
function readString(text: string, at: number, line: number, depth = 0): { v: string; interp: boolean; end: number; lines: number } {
  if (depth > MAX_DEPTH) throw new HclError("nests strings too deep", line);
  let v = "";
  let interp = false;
  let lines = 0;
  for (let i = at + 1; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") throw new HclError("has a string that does not end on its line", line);
    if (c === "\\") {
      const n = text[i + 1];
      v += n === "n" ? "\n" : n === "t" ? "\t" : n === '"' ? '"' : n === "\\" ? "\\" : n === "r" ? "\r" : `\\${n ?? ""}`;
      i++;
      continue;
    }
    if (c === '"') return { v, interp, end: i + 1, lines };
    if ((c === "$" || c === "%") && text[i + 1] === c && text[i + 2] === "{") {
      // $${ and %%{ are a literal ${ and %{.
      v += `${c}{`;
      i += 2;
      continue;
    }
    if ((c === "$" || c === "%") && text[i + 1] === "{") {
      // A template sequence: skip to its closing brace, through nested braces and strings.
      interp = true;
      let depth = 0;
      let j = i + 1;
      for (; j < text.length; j++) {
        const d = text[j];
        if (d === "\n") lines++;
        if (d === "{") depth++;
        else if (d === "}" && --depth === 0) break;
        else if (d === '"') {
          const inner = readString(text, j, line + lines, depth + 1);
          lines += inner.lines;
          j = inner.end - 1;
        }
      }
      if (j >= text.length) throw new HclError("has a ${ that is never closed", line);
      v += text.slice(i, j + 1);
      i = j;
      continue;
    }
    v += c;
  }
  throw new HclError("ends inside a string", line);
}

function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  let line = 1;
  let i = 0;
  const push = (t: Tok) => {
    if (out.length >= MAX_TOKENS) throw new HclError("is too long to read", line);
    out.push(t);
  };
  while (i < text.length) {
    const c = text[i];
    if (c === "\n") {
      push({ k: "nl", line });
      line++;
      i++;
    } else if (c === " " || c === "\t" || c === "\r" || c === "﻿") i++;
    else if (c === "#" || (c === "/" && text[i + 1] === "/")) {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) throw new HclError("ends inside a comment", line);
      for (let j = i; j < end; j++) if (text[j] === "\n") line++;
      i = end + 2;
    } else if (c === '"') {
      const s = readString(text, i, line);
      push({ k: "str", v: s.v, interp: s.interp, line });
      line += s.lines;
      i = s.end;
    } else if (c === "<" && text[i + 1] === "<" && /^<<-?[A-Za-z_]\w*\r?\n/.test(text.slice(i, i + 80))) {
      // A heredoc: its lines up to the one that is only its marker.
      const m = /^<<(-?)([A-Za-z_]\w*)\r?\n/.exec(text.slice(i, i + 80))!;
      const start = i + m[0].length;
      const marker = new RegExp(String.raw`^[ \t]*${m[2]}[ \t]*\r?$`, "m");
      const rest = text.slice(start);
      const found = marker.exec(rest);
      if (!found) throw new HclError(`has a heredoc that never ends with ${m[2]}`, line);
      const body = rest.slice(0, found.index);
      push({ k: "str", v: body, interp: /[$%]\{/.test(body), line });
      for (let j = i; j < start + found.index + found[0].length; j++) if (text[j] === "\n") line++;
      i = start + found.index + found[0].length;
    } else if (/[0-9]/.test(c)) {
      const m = /^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i, i + 40))!;
      push({ k: "num", v: Number(m[0]), line });
      i += m[0].length;
    } else if (/[\p{L}_]/u.test(c)) {
      const m = /^[\p{L}_][\p{L}\p{N}_-]*/u.exec(text.slice(i, i + 300))!;
      push({ k: "id", v: m[0], line });
      i += m[0].length;
    } else {
      const two = text.slice(i, i + 3) === "..." ? "..." : ["==", "!=", "<=", ">=", "&&", "||", "=>"].find((op) => text.startsWith(op, i));
      const p = two ?? c;
      push({ k: "p", v: p, line });
      i += p.length;
    }
  }
  push({ k: "nl", line });
  return out;
}

const CLOSE: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

class Parser {
  i = 0;
  constructor(
    readonly toks: Tok[],
    readonly text: string,
  ) {}

  peek(skipNl = false): Tok | undefined {
    let j = this.i;
    if (skipNl) while (this.toks[j]?.k === "nl") j++;
    return this.toks[j];
  }
  skipNl(): void {
    while (this.toks[this.i]?.k === "nl") this.i++;
  }
  isP(t: Tok | undefined, v: string): boolean {
    return !!t && t.k === "p" && t.v === v;
  }

  body(depth: number, close: boolean): HclBlock & { attrs: Record<string, HclValue> } {
    if (depth > MAX_DEPTH) throw new HclError("nests blocks too deep", this.toks[this.i]?.line ?? 0);
    // No prototype, so an attribute called __proto__ is only an attribute.
    const block: HclBlock = { type: "", labels: [], line: 0, attrs: Object.create(null), attrLines: Object.create(null), blocks: [] };
    for (;;) {
      this.skipNl();
      const t = this.toks[this.i];
      if (!t) {
        if (close) throw new HclError("ends inside a block", this.toks[this.toks.length - 1]?.line ?? 0);
        return block;
      }
      if (this.isP(t, "}")) {
        if (!close) throw new HclError("has a } that closes nothing", t.line);
        this.i++;
        return block;
      }
      if (t.k !== "id") throw new HclError(`has something that is no attribute or block (${t.k === "p" ? t.v : t.k})`, t.line);
      this.i++;
      const next = this.toks[this.i];
      if (this.isP(next, "=")) {
        this.i++;
        block.attrs[t.v] = this.value(depth + 1, true);
        block.attrLines[t.v] = t.line;
        continue;
      }
      const labels: string[] = [];
      while (this.toks[this.i] && (this.toks[this.i].k === "str" || this.toks[this.i].k === "id")) labels.push((this.toks[this.i++] as { v: string }).v);
      if (!this.isP(this.toks[this.i], "{")) throw new HclError(`has a block ${t.v} without a {`, t.line);
      this.i++;
      const inner = this.body(depth + 1, true);
      block.blocks.push({ ...inner, type: t.v, labels, line: t.line });
    }
  }

  /**
   * A value up to the end of an attribute: the end of the line, a "," or a closing bracket. `top` says it ends at a line
   * break; inside brackets, line breaks do not end it.
   */
  value(depth: number, top: boolean): HclValue {
    if (depth > MAX_DEPTH) throw new HclError("nests values too deep", this.toks[this.i]?.line ?? 0);
    const start = this.i;
    const first = this.primary(depth, top);
    // At the top a line break ends the value; inside brackets it does not, so look past it.
    const t = top ? this.toks[this.i] : this.peek(true);
    const ends = !t || (t.k === "nl" ? top : this.isP(t, ",") || this.isP(t, ")") || this.isP(t, "]") || this.isP(t, "}"));
    if (ends && first) return first;
    // Anything more, such as an operator, an index or a conditional, makes it an expression.
    this.skipExpr(top);
    return { t: "expr", text: this.textOf(start, this.i) };
  }

  textOf(from: number, to: number): string {
    return this.toks
      .slice(from, to)
      .filter((t) => t.k !== "nl")
      .map((t) => (t.k === "str" ? JSON.stringify(t.v) : String((t as { v: unknown }).v)))
      .join(" ")
      .slice(0, 500);
  }

  /** Skips to where the value ends, through balanced brackets. */
  skipExpr(top: boolean): void {
    const stack: string[] = [];
    for (; this.i < this.toks.length; this.i++) {
      const t = this.toks[this.i];
      if (!stack.length) {
        if (t.k === "nl" && top) return;
        if (this.isP(t, ",") || this.isP(t, ")") || this.isP(t, "]") || this.isP(t, "}")) return;
      }
      if (t.k === "p" && CLOSE[t.v]) {
        if (stack.length > MAX_DEPTH) throw new HclError("nests values too deep", t.line);
        stack.push(CLOSE[t.v]);
      } else if (t.k === "p" && stack.length && t.v === stack[stack.length - 1]) stack.pop();
      else if (t.k === "p" && (t.v === ")" || t.v === "]" || t.v === "}")) throw new HclError(`has a ${t.v} that closes nothing`, t.line);
    }
    if (stack.length) throw new HclError("ends inside a value", this.toks[this.toks.length - 1]?.line ?? 0);
  }

  /** A literal, list, map or call, or null when what starts here is only part of a longer expression. */
  primary(depth: number, top: boolean): HclValue | null {
    const t = this.toks[this.i];
    if (!t || t.k === "nl") throw new HclError("has an attribute without a value", t?.line ?? 0);
    if (t.k === "str") {
      this.i++;
      return { t: "str", v: t.v, interp: t.interp };
    }
    if (t.k === "num") {
      this.i++;
      return { t: "num", v: t.v };
    }
    if (t.k === "p" && t.v === "-" && this.toks[this.i + 1]?.k === "num") {
      this.i += 2;
      return { t: "num", v: -(this.toks[this.i - 1] as { v: number }).v };
    }
    if (t.k === "id") {
      const next = this.toks[this.i + 1];
      if (t.v === "true" || t.v === "false" || t.v === "null") {
        this.i++;
        return t.v === "null" ? { t: "null" } : { t: "bool", v: t.v === "true" };
      }
      if (this.isP(next, "(")) {
        this.i += 2;
        const args: HclValue[] = [];
        for (;;) {
          this.skipNl();
          if (this.isP(this.toks[this.i], ")")) break;
          if (this.isP(this.toks[this.i], "...")) this.i++;
          args.push(this.value(depth + 1, false));
          this.skipNl();
          if (this.isP(this.toks[this.i], "...")) this.i++;
          if (this.isP(this.toks[this.i], ",")) this.i++;
          else if (!this.isP(this.toks[this.i], ")")) throw new HclError(`has a call to ${t.v} that is not closed`, t.line);
        }
        this.i++;
        return { t: "call", name: t.v, args };
      }
      return null;
    }
    if (this.isP(t, "[")) {
      const open = this.i++;
      this.skipNl();
      // A for expression is only known when Terraform runs.
      if (this.toks[this.i]?.k === "id" && (this.toks[this.i] as { v: string }).v === "for") return this.rest(open);
      const items: HclValue[] = [];
      for (;;) {
        this.skipNl();
        if (this.isP(this.toks[this.i], "]")) break;
        items.push(this.value(depth + 1, false));
        this.skipNl();
        if (this.isP(this.toks[this.i], ",")) this.i++;
        else if (!this.isP(this.toks[this.i], "]")) throw new HclError("has a list that is not closed", t.line);
      }
      this.i++;
      return { t: "list", items };
    }
    if (this.isP(t, "{")) {
      const open = this.i++;
      this.skipNl();
      if (this.toks[this.i]?.k === "id" && (this.toks[this.i] as { v: string }).v === "for") return this.rest(open);
      const entries: Array<{ key: string; value: HclValue }> = [];
      for (;;) {
        this.skipNl();
        const k = this.toks[this.i];
        if (this.isP(k, "}")) break;
        if (!k || (k.k !== "id" && k.k !== "str")) {
          // A key worked out when Terraform runs, such as (var.name) = 1: the whole map is an expression.
          return this.rest(open);
        }
        this.i++;
        if (!this.isP(this.toks[this.i], "=") && !this.isP(this.toks[this.i], ":")) return this.rest(open);
        this.i++;
        entries.push({ key: (k as { v: string }).v, value: this.value(depth + 1, true) });
        if (this.isP(this.toks[this.i], ",")) this.i++;
      }
      this.i++;
      return { t: "map", entries };
    }
    return null;
  }

  /** The whole of a bracket that is an expression, from the token that opens it, as an expression. */
  rest(open: number): HclValue {
    const line = this.toks[open].line;
    this.i = open + 1;
    const stack = [CLOSE[(this.toks[open] as { v: string }).v]];
    for (; this.i < this.toks.length && stack.length; this.i++) {
      const t = this.toks[this.i];
      if (t.k === "p" && CLOSE[t.v]) {
        if (stack.length > MAX_DEPTH) throw new HclError("nests values too deep", t.line);
        stack.push(CLOSE[t.v]);
      } else if (t.k === "p" && t.v === stack[stack.length - 1]) stack.pop();
    }
    if (stack.length) throw new HclError("ends inside a value", line);
    return { t: "expr", text: this.textOf(open, this.i) };
  }
}

/** The blocks of a Terraform file, or why it could not be read and on what line. */
export function parseHcl(text: string): HclResult {
  try {
    const p = new Parser(tokenize(text), text);
    return { ok: true, blocks: p.body(0, false).blocks };
  } catch (err) {
    if (err instanceof HclError) return { ok: false, reason: err.message, line: err.line };
    // The limits above keep recursion shallow; should a runtime's stack be smaller still, the file is unreadable, not the check.
    if (err instanceof RangeError) return { ok: false, reason: "nests too deep to read", line: 0 };
    throw err;
  }
}

/** The keys of a map value, and whether they are all of them: false when part of it is only known when Terraform runs. */
export function mapKeys(v: HclValue | undefined): { keys: string[]; complete: boolean } {
  if (!v) return { keys: [], complete: true };
  if (v.t === "map") return { keys: v.entries.map((e) => e.key), complete: true };
  // merge(a, { b = 1 }): the keys of the literal maps, complete only when every argument is one.
  if (v.t === "call" && v.name === "merge") {
    const parts = v.args.map(mapKeys);
    return { keys: parts.flatMap((p) => p.keys), complete: parts.every((p) => p.complete) };
  }
  if (v.t === "call" && v.name === "tomap" && v.args.length === 1) return mapKeys(v.args[0]);
  return { keys: [], complete: false };
}

/** The value of a map's key, if the map is a literal. */
export function mapValue(v: HclValue | undefined, key: string): HclValue | undefined {
  if (!v) return undefined;
  if (v.t === "map") return v.entries.find((e) => e.key === key)?.value;
  if (v.t === "call" && v.name === "merge") {
    for (let i = v.args.length - 1; i >= 0; i--) {
      const hit = mapValue(v.args[i], key);
      if (hit) return hit;
    }
  }
  return undefined;
}

/** The strings a value certainly holds: itself when a plain string, the items of a list of them. */
export function strings(v: HclValue | undefined): string[] {
  if (!v) return [];
  if (v.t === "str" && !v.interp) return [v.v];
  if (v.t === "list") return v.items.flatMap(strings);
  return [];
}
