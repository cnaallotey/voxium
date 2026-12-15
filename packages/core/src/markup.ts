/**
 * Finds the code in .svelte and .astro components: their scripts, Astro's frontmatter, and the {expressions} of their
 * markup. What a compiler would take for code is looked for generously, so that nothing is left out. Where it cannot be
 * told how a compiler reads something, a component says so with `unsure`, and imports.ts then also reports what looks
 * like it loads a module anywhere outside the code that it could read.
 */
import type { TemplateExpression } from "./vue.js";

/** A script of a component, or Astro's frontmatter. The same shape as a Vue script, so imports.ts reads both alike. */
export interface MarkupScript {
  tag: number;
  start: number;
  end: number;
  lang: string;
  certain: boolean;
  src?: string;
  problem?: string;
}

export interface MarkupParts {
  blocks: MarkupScript[];
  expressions: TemplateExpression[];
  /** Expressions are read as TypeScript, and in Astro with elements in them. */
  grammar: { ts: boolean; jsx: boolean };
  /** It cannot be told where something ends, or a compiler may read the markup otherwise. */
  unsure: boolean;
  /** Why what the component loads cannot be told at all. */
  unparsed?: string;
}

const isLetter = (c: string | undefined) => c !== undefined && /[a-z]/i.test(c);
/** JavaScript's white space, at which Svelte also ends the name of a tag. */
const isSpace = (c: string | undefined) => c !== undefined && /\s/.test(c);
/** The name of a tag, from the character after "<". */
const tagName = (text: string, at: number) => /^[^\s/>{]*/.exec(text.slice(at, at + 200))![0];
/** Elements whose content HTML reads as text, where compilers may differ on a "<script" or a comment inside. */
const RAW_TEXT = new Set(["textarea", "title", "xmp", "iframe", "noembed", "noframes", "plaintext"]);
const SCRIPT_TAG = /<script(?=[\s/>])/i;
/** After these words an expression starts, so "/" starts a regular expression and "<" an element. */
const BEFORE_EXPRESSION = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await", "extends"]);
/** Elements with no content, which Astro closes by themselves. */
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

type Frame = { kind: "code" } | { kind: "template" } | { kind: "tag"; name: string } | { kind: "children"; name: string };

/**
 * The position of the "}" that closes the "{" at `at`, or -1 when it does not close. Strings, template literals, comments
 * and regular expressions are stepped over, and with `jsx` also elements, whose text may hold anything.
 */
export function braceEnd(text: string, at: number, jsx: boolean): number {
  return codeEnd(text, at + 1, jsx, [{ kind: "code" }]);
}

/** The position of the "`" that ends the template literal that starts at `at`, or -1. */
function templateEnd(text: string, at: number, jsx: boolean): number {
  return codeEnd(text, at + 1, jsx, [{ kind: "template" }]);
}

/** Where the outermost of some frames ends, from p on. */
function codeEnd(text: string, from: number, jsx: boolean, stack: Frame[]): number {
  let operand = true;
  // After "." or "?.", a word is the name of a property, never a keyword.
  let dot = false;
  for (let p = from; p < text.length; ) {
    const frame = stack[stack.length - 1];
    const c = text[p];
    if (frame.kind === "template") {
      if (c === "\\") p += 2;
      else if (c === "`") {
        stack.pop();
        if (!stack.length) return p;
        operand = false;
        p++;
      } else if (c === "$" && text[p + 1] === "{") {
        stack.push({ kind: "code" });
        operand = true;
        p += 2;
      } else p++;
      continue;
    }
    if (frame.kind === "tag") {
      if (c === '"' || c === "'") {
        const close = text.indexOf(c, p + 1);
        if (close === -1) return -1;
        p = close + 1;
      } else if (c === "{") {
        stack.push({ kind: "code" });
        operand = true;
        p++;
      } else if (c === "/" && text[p + 1] === ">") {
        stack.pop();
        operand = false;
        p += 2;
      } else if (c === ">") {
        stack.pop();
        if (VOID.has(frame.name.toLowerCase())) operand = false;
        else stack.push({ kind: "children", name: frame.name });
        p++;
      } else p++;
      continue;
    }
    if (frame.kind === "children") {
      if (c === "{") {
        stack.push({ kind: "code" });
        operand = true;
        p++;
      } else if (text.startsWith("<!--", p)) {
        const close = text.indexOf("-->", p + 4);
        if (close === -1) return -1;
        p = close + 3;
      } else if (c === "<" && text[p + 1] === "/") {
        const close = text.indexOf(">", p);
        if (close === -1) return -1;
        stack.pop();
        operand = false;
        p = close + 1;
      } else if (c === "<" && (isLetter(text[p + 1]) || text[p + 1] === ">")) {
        const name = tagName(text, p + 1);
        stack.push({ kind: "tag", name });
        p += 1 + name.length;
      } else p++;
      continue;
    }
    // Code.
    if (isSpace(c)) {
      p++;
      continue;
    }
    if (c === "/" && text[p + 1] === "/") {
      const close = text.indexOf("\n", p);
      if (close === -1) return -1;
      p = close + 1;
      continue;
    }
    if (c === "/" && text[p + 1] === "*") {
      const close = text.indexOf("*/", p + 2);
      if (close === -1) return -1;
      p = close + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      const close = stringEnd(text, p);
      if (close === -1) return -1;
      p = close;
      operand = false;
      continue;
    }
    if (c === "`") {
      stack.push({ kind: "template" });
      p++;
      continue;
    }
    if (c === "{") {
      stack.push({ kind: "code" });
      operand = true;
      p++;
      continue;
    }
    if (c === "}") {
      stack.pop();
      if (!stack.length) return p;
      operand = false;
      p++;
      continue;
    }
    if (c === "/" && operand) {
      const close = regexEnd(text, p);
      if (close === -1) return -1;
      p = close;
      operand = false;
      continue;
    }
    if (c === "<" && jsx && operand && (isLetter(text[p + 1]) || text[p + 1] === ">")) {
      const name = tagName(text, p + 1);
      stack.push({ kind: "tag", name });
      p += 1 + name.length;
      continue;
    }
    if (/[\w$#@\\]/.test(c)) {
      const word = /^[\w$#@\\]+/.exec(text.slice(p, p + 200))![0];
      // Svelte's {#if, {:else if, {@html and the like are followed by an expression too.
      operand = !dot && (BEFORE_EXPRESSION.has(word) || /^[#@]/.test(word) || word === "if");
      dot = false;
      p += word.length;
      continue;
    }
    dot = c === "." && text[p - 1] !== "." && text[p + 1] !== ".";
    if (c === ")" || c === "]") operand = false;
    else if ((c === "+" || c === "-") && text[p + 1] === c) {
      p += 2;
      continue;
    } else operand = c !== ".";
    p++;
  }
  return -1;
}

/** After a string that starts at p, or -1. A line ends it, as in JavaScript, unless it is escaped. */
function stringEnd(text: string, p: number): number {
  const quote = text[p];
  for (let i = p + 1; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i += text[i + 1] === "\r" && text[i + 2] === "\n" ? 2 : 1;
    else if (c === quote) return i + 1;
    else if (c === "\n" || c === "\r") return -1;
  }
  return -1;
}

/** After a regular expression that starts at p, or -1. */
function regexEnd(text: string, p: number): number {
  let inClass = false;
  for (let i = p + 1; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (c === "\n" || c === "\r") return -1;
    else if (inClass) inClass = c !== "]";
    else if (c === "[") inClass = true;
    else if (c === "/") return /^[a-z]*/i.exec(text.slice(i + 1, i + 20))![0].length + i + 1;
  }
  return -1;
}

/** Where the raw text of a <script> or <style> ends. Svelte looks for "</script>" in lower case, HTML in any case. */
function rawEnd(text: string, name: string, from: number): { end: number; certain: boolean } {
  const strict = new RegExp(`</${name}\\s*>`, "g");
  const loose = new RegExp(`</${name}(?=[ \\n\\t\\r\\f/>])`, "gi");
  strict.lastIndex = from;
  loose.lastIndex = from;
  const a = strict.exec(text)?.index ?? -1;
  const b = loose.exec(text)?.index ?? -1;
  return { end: Math.max(a, b), certain: a === b };
}

interface Attribute {
  name: string;
  value?: string;
  at: number;
}

interface Tag {
  name: string;
  attributes: Attribute[];
  end: number;
  closed: boolean;
  /** An unquoted value ends in "/" right before ">": Svelte closes the tag there, HTML keeps the "/" in the value. */
  slashEnd?: boolean;
}

/** One expression, at where its text starts. Svelte keeps character references in them. */
const expression = (kind: TemplateExpression["kind"], text: string, at: number): TemplateExpression => ({ kind, text, at, unknown: false });

/**
 * The tag at "<", its expressions put into `out`, or null when it does not end. Svelte reads {expressions} in quoted values
 * as well; Astro reads a quoted value as text, and a value in backticks as a template literal.
 */
function readTag(text: string, at: number, astro: boolean, out: TemplateExpression[], unsure: { value: boolean }): Tag | null {
  let p = at + 1;
  const name = tagName(text, p);
  p += name.length;
  const attributes: Attribute[] = [];
  let slashEnd = false;
  const braced = (kind: TemplateExpression["kind"], attribute: string): number => {
    const close = braceEnd(text, p, astro);
    if (close === -1) return -1;
    const inner = text.slice(p + 1, close);
    const spread = /^\s*\.\.\./.exec(inner);
    if (spread) out.push(expression("expression", inner.slice(spread[0].length), p + 1 + spread[0].length));
    else if (/^\s*@attach\b/.test(inner)) out.push(expression("expression", inner.replace(/^\s*@attach/, (m) => " ".repeat(m.length)), p + 1));
    else out.push(expression(kind, inner, p + 1));
    attributes.push({ name: attribute, at: p + 1 });
    return close + 1;
  };
  for (;;) {
    while (isSpace(text[p]) || (text[p] === "/" && text[p + 1] !== ">")) p++;
    if (p >= text.length) return null;
    if (text[p] === ">") return { name, attributes, end: p + 1, closed: false, slashEnd };
    if (text[p] === "/" && text[p + 1] === ">") return { name, attributes, end: p + 2, closed: true, slashEnd };
    if (text[p] === "{") {
      p = braced("expression", "");
      if (p === -1) return null;
      continue;
    }
    const attribute = /^[^ \n\t\r\f=/>{"']*/.exec(text.slice(p, p + 500))![0] || text[p];
    p += attribute.length;
    let q = p;
    while (isSpace(text[q])) q++;
    if (text[q] !== "=") {
      attributes.push({ name: attribute, at: p });
      continue;
    }
    for (p = q + 1; isSpace(text[p]); ) p++;
    const kind = attribute.startsWith("let:") ? "slot" : "expression";
    const c = text[p];
    if (c === "{") {
      p = braced(kind, attribute);
      if (p === -1) return null;
    } else if (c === '"' || c === "'") {
      const start = p + 1;
      if (astro) {
        // Astro reads a quoted value as text.
        const close = text.indexOf(c, start);
        if (close === -1) return null;
        p = close + 1;
      } else if (/^(?:script|style)$/i.test(name)) {
        // Svelte reads the values of a <script> or <style> at the top as text, and those of one inside an element as
        // any other: what reads as an expression is read, and what does not is text.
        const close = text.indexOf(c, start);
        if (close === -1) return null;
        for (p = start; p < close; ) {
          if (text[p] !== "{") {
            p++;
            continue;
          }
          const end = braceEnd(text, p, false);
          if (end === -1 || end > close) break;
          out.push(expression(kind, text.slice(p + 1, end), p + 1));
          p = end + 1;
        }
        p = close + 1;
      } else {
        // Svelte: "a {b} c", where an expression may hold the quote.
        for (p = start; text[p] !== c; ) {
          if (p >= text.length) return null;
          if (text[p] === "{") {
            p = braced(kind, attribute);
            if (p === -1) return null;
          } else p++;
        }
        p++;
      }
      attributes.push({ name: attribute, value: text.slice(start, p - 1), at: start });
    } else if (c === "`" && astro) {
      // A template literal, read as one.
      const close = templateEnd(text, p, true);
      if (close === -1) return null;
      out.push(expression("expression", text.slice(p, close + 1), p));
      attributes.push({ name: attribute, at: p });
      p = close + 1;
    } else {
      const start = p;
      while (p < text.length && !isSpace(text[p]) && text[p] !== ">") {
        if (text[p] === "/" && text[p + 1] === ">") {
          slashEnd = true;
          // Svelte ends the value there and closes the tag.
          if (!astro) break;
        }
        if (text[p] === "{" && !astro) {
          p = braced(kind, attribute);
          if (p === -1) return null;
        } else p++;
      }
      if (text.slice(start, p).includes("{") && astro) unsure.value = true;
      attributes.push({ name: attribute, value: text.slice(start, p), at: start });
    }
  }
}

/** A script's language: "ts", "js", or what it says when that is not known. */
function languageOf(tag: Tag): { lang: string; problem?: string } {
  const lang = tag.attributes.find((a) => a.name.toLowerCase() === "lang")?.value?.trim().toLowerCase();
  const type = tag.attributes.find((a) => a.name.toLowerCase() === "type")?.value?.trim().toLowerCase();
  if (lang !== undefined) {
    if (/^(?:ts|typescript)$/.test(lang)) return { lang: "ts" };
    if (/^(?:js|javascript|)$/.test(lang)) return { lang: "js" };
    return { lang, problem: "has a <script> in a language that is not known" };
  }
  if (type === undefined || /^(?:module|text\/javascript|application\/javascript|)$/.test(type)) return { lang: "js" };
  if (/typescript/.test(type)) return { lang: "ts" };
  // Data such as JSON, or a template: the browser does not run it, and no compiler reads it.
  return { lang: "data" };
}

/** Where the "(" of the key of an {#each} is, when its text ends with a ")" that closes it, or -1. */
function keyStart(text: string): number {
  const end = text.trimEnd().length - 1;
  if (text[end] !== ")") return -1;
  for (let i = end, depth = 0; i >= 0; i--) {
    if (text[i] === ")") depth++;
    else if (text[i] === "(" && --depth === 0) return /\S/.test(text.slice(0, i)) ? i : -1;
  }
  return -1;
}

/** Svelte's {#block}, {:block}, {@tag} and {/block}, as expressions. */
function svelteBlock(inner: string, at: number, out: TemplateExpression[]): void {
  const m = /^([#:@])([a-z]+)(?:(?<=:else)\s+if\b)?/i.exec(inner);
  if (!m) return void out.push(expression("expression", inner, at));
  const rest = inner.slice(m[0].length);
  const from = at + m[0].length;
  const word = `${m[1]}${m[2]}${/\bif$/.test(m[0]) ? " if" : ""}`.toLowerCase();
  const split = (re: RegExp): [string, string, number] | null => {
    const found = re.exec(rest);
    return found ? [rest.slice(0, found.index), rest.slice(found.index + found[0].length), found.index + found[0].length] : null;
  };
  switch (word) {
    case ":else":
      return;
    case "#each": {
      const parts = split(/\sas\s/);
      if (!parts) return void out.push(expression("expression", rest, from));
      out.push(expression("expression", parts[0], from));
      // "item, i (key)": the key is an expression, the rest the names of each item.
      const open = keyStart(parts[1]);
      const names = open === -1 ? parts[1] : parts[1].slice(0, open);
      if (names.trim()) out.push(expression("slot", names, from + parts[2]));
      if (open !== -1) out.push(expression("expression", parts[1].slice(open + 1, parts[1].trimEnd().length - 1), from + parts[2] + open + 1));
      return;
    }
    case "#await": {
      const parts = split(/\s(?:then|catch)(?=\s|$)/);
      out.push(expression("expression", parts ? parts[0] : rest, from));
      if (parts?.[1].trim()) out.push(expression("slot", parts[1], from + parts[2]));
      return;
    }
    case ":then": case ":catch":
      if (rest.trim()) out.push(expression("slot", rest, from));
      return;
    case "@const":
      return void out.push(expression("on", `const${rest}`, from - 5));
    case "#snippet":
      return void out.push(expression("expression", `function${rest} {}`, from - 8));
    case "#if": case ":else if": case "#key": case "@html": case "@render": case "@debug": case "@attach":
      return void out.push(expression("expression", rest, from));
    default:
      // A block that is not known: read as it is, so that what it loads is reported.
      out.push(expression("expression", inner, at));
  }
}

/**
 * The scripts and expressions of the markup from `from` on. Svelte and Astro read "{" in text as the start of an
 * expression, and "<script>" and "<style>" as text that ends at their end tag. Comments are left out. Where the markup
 * cannot be followed, what comes after is unsure, and a <script> in it makes the component unparsed: a script that is
 * not read must never be taken for no script.
 */
function readMarkup(text: string, from: number, astro: boolean, parts: MarkupParts): void {
  const unsure = { value: false };
  const lost = (at: number, why: string): void => {
    parts.unsure = true;
    if (SCRIPT_TAG.test(text.slice(at))) parts.unparsed ??= `${why}, and a <script> after it`;
  };
  // The next "<" and "{", found again only once passed, so that reading stays linear in the size of the file.
  let lt = -1;
  let brace = -1;
  for (let p = from; ; ) {
    const next = (c: string) => (text.indexOf(c, p) + 1 || text.length + 1) - 1;
    if (lt < p) lt = next("<");
    if (brace < p) brace = next("{");
    if (lt === text.length && brace === text.length) break;
    if (brace < lt) {
      // {/if}. Svelte reads "{/*" and "{//" as an expression that starts with a comment.
      if (!astro && /^\{\s*\/(?![*/])/.test(text.slice(brace, brace + 40))) {
        const close = text.indexOf("}", brace);
        if (close === -1) return lost(brace, "has a block that does not end");
        p = close + 1;
        continue;
      }
      const close = braceEnd(text, brace, astro);
      if (close === -1) {
        parts.expressions.push(expression("expression", text.slice(brace + 1), brace + 1));
        return lost(brace, "has an expression of which it cannot be told where it ends");
      }
      const inner = text.slice(brace + 1, close);
      const lead = /^\s*/.exec(inner)![0].length;
      if (!astro && /^[#:@]/.test(inner.slice(lead))) svelteBlock(inner.slice(lead), brace + 1 + lead, parts.expressions);
      else parts.expressions.push(expression("expression", inner, brace + 1));
      p = close + 1;
      continue;
    }
    if (text.startsWith("<!--", lt)) {
      const close = text.indexOf("-->", lt + 4);
      if (close === -1) return lost(lt, "has a comment that does not end");
      p = close + 3;
      continue;
    }
    // <!doctype ...>, whose attributes Svelte reads as those of an element.
    const doctype = text[lt + 1] === "!" && isLetter(text[lt + 2]);
    if (!doctype && (text[lt + 1] === "/" || text[lt + 1] === "!" || text[lt + 1] === "?")) {
      const close = text.indexOf(">", lt);
      if (close === -1) return lost(lt, "has a tag that does not end");
      p = close + 1;
      continue;
    }
    if (!doctype && !isLetter(text[lt + 1])) {
      p = lt + 1;
      continue;
    }
    const tag = readTag(text, lt, astro, parts.expressions, unsure);
    if (!tag) {
      parts.expressions.push(expression("expression", text.slice(lt), lt));
      return lost(lt, "has a tag that does not end");
    }
    p = tag.end;
    const name = tag.name.toLowerCase();
    const raw = astro && tag.attributes.some((a) => a.name === "is:raw");
    const rawText = RAW_TEXT.has(name);
    if (tag.slashEnd && astro && (raw || rawText || name === "script" || name === "style")) {
      return void (parts.unparsed ??= `has a <${name}> that may or may not close itself`);
    }
    if (tag.closed) continue;
    if (rawText) {
      // Text up to its end tag, with expressions in it. A script, style or comment there is read otherwise by HTML than
      // by Svelte, so it cannot be told what runs.
      const endTag = new RegExp(`</${name}(?=[\\s/>])`, "gi");
      endTag.lastIndex = tag.end;
      const close = endTag.exec(text)?.index ?? text.length;
      if (/<script|<style|<!--|-->/i.test(text.slice(tag.end, close))) return void (parts.unparsed ??= `has a <${name}> with a script, style or comment in it`);
      continue;
    }
    if (name !== "script" && name !== "style" && !raw) continue;
    const { end, certain } = rawEnd(text, raw ? name.replace(/[^\w-]/g, "\\$&") : name, tag.end);
    if (end === -1) return void (parts.unparsed = `has a <${name}> that does not end`);
    if (!certain) return void (parts.unparsed = `has a <${name}> of which it is not certain where it ends`);
    if (name === "script") {
      const src = tag.attributes.find((a) => a.name.toLowerCase() === "src");
      const inline = tag.attributes.some((a) => a.name === "is:inline");
      const { lang, problem } = languageOf(tag);
      if (astro) {
        // Astro leaves a script of data, such as JSON-LD, to the browser. Any other is read as TypeScript.
        if (lang !== "data") parts.blocks.push({ tag: lt, start: tag.end, end, lang: "ts", certain: true, ...(src?.value !== undefined && !inline ? { src: src.value.trim() } : {}) });
      } else {
        // Svelte compiles a <script> at the top whatever its type, and leaves one inside an element to the browser. A
        // script of data is read when it reads as code, so that one at the top is never missed.
        parts.blocks.push({
          tag: lt,
          start: tag.end,
          end,
          lang: lang === "data" ? "js" : lang,
          certain: lang !== "data",
          ...(src?.value !== undefined ? { src: src.value.trim() } : {}),
          ...(problem ? { problem } : {}),
        });
      }
    }
    p = text.indexOf(">", end) + 1 || text.length;
  }
  if (unsure.value) parts.unsure = true;
}

/** The scripts and expressions of a .svelte component. */
export function svelteParts(content: string): MarkupParts {
  const parts: MarkupParts = { blocks: [], expressions: [], grammar: { ts: false, jsx: false }, unsure: false };
  readMarkup(content, 0, false, parts);
  parts.grammar.ts = parts.blocks.some((b) => b.lang === "ts");
  return parts;
}

/** Where Astro's frontmatter is: "---" first in the file, up to the next line that starts with "---". */
const FENCE = /^\s*---/;
const CLOSING_FENCE = /^[ \t]*---/m;
/** A line of "---" alone. */
const FENCE_LINE = /^[ \t]*---[ \t]*\r?$/m;
/** A script with a src inside an expression, which Astro may load as one at the top. */
const SCRIPT_SRC = /<script\b[^>]{0,500}?\ssrc\s*=\s*(["'])([^"'\n]{1,500})\1/gi;

/** Whether the file starts with comments, and then "---". */
function fenceAfterComments(content: string): boolean {
  let p = 0;
  for (;;) {
    while (isSpace(content[p])) p++;
    if (!content.startsWith("<!--", p)) return false;
    const close = content.indexOf("-->", p + 4);
    if (close === -1) return false;
    p = close + 3;
    while (isSpace(content[p])) p++;
    if (content.startsWith("---", p)) return true;
  }
}

/** The frontmatter, scripts and expressions of an .astro component. Its code is TypeScript. */
export function astroParts(content: string): MarkupParts {
  const parts: MarkupParts = { blocks: [], expressions: [], grammar: { ts: true, jsx: true }, unsure: false };
  let from = 0;
  const open = FENCE.exec(content);
  // A fence after a comment: whether Astro still takes it for frontmatter cannot be told.
  if (!open && fenceAfterComments(content)) return { ...parts, unparsed: "has a --- fence after a comment, which may start frontmatter" };
  // Where Astro's compiler takes a fence that is not alone on its line, or not first, cannot be told.
  if (!open && FENCE_LINE.test(content)) return { ...parts, unparsed: "has a --- line after the start, which may be frontmatter" };
  if (open) {
    const start = open[0].length;
    const close = CLOSING_FENCE.exec(content.slice(start));
    if (!close) return { ...parts, unparsed: "has frontmatter that does not end" };
    const end = start + close.index;
    const lineEnd = (at: number) => (content.indexOf("\n", at) + 1 || content.length + 1) - 1;
    if (/\S/.test(content.slice(start, lineEnd(start))) || /\S/.test(content.slice(end + close[0].length, lineEnd(end)))) {
      return { ...parts, unparsed: "has a --- fence with more on its line" };
    }
    if (content.slice(start, end).includes("---")) return { ...parts, unparsed: "has --- inside its frontmatter, where Astro may end it" };
    // Up to the first such line: when it is in a string or a comment there, the code before it cannot be read.
    parts.blocks.push({ tag: open.index, start, end, lang: "ts", certain: true });
    from = end + close[0].length;
  }
  readMarkup(content, from, true, parts);
  for (const e of parts.expressions) {
    for (const m of e.text.matchAll(SCRIPT_SRC)) parts.blocks.push({ tag: e.at + m.index, start: e.at + m.index, end: e.at + m.index, lang: "ts", certain: true, src: m[2].trim() });
  }
  return parts;
}
