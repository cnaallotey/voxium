import { describe, expect, it } from "vitest";
import { scanFile } from "./imports.js";
import { braceEnd } from "./markup.js";
import { buildGraphFromFiles, isSourcePath } from "./index.js";

const modules = (path: string, content: string) => {
  const { imports, unparsed } = scanFile(path, content);
  expect(unparsed, content).toBeUndefined();
  return imports.map((i) => `${i.specifier}:${i.line}`);
};
const opaqueLines = (path: string, content: string) => scanFile(path, content).opaque.map((o) => o.line);

describe("the end of a {braced} expression", () => {
  it.each([
    ["{a}", 2],
    ["{ '}' + a }", 10],
    ['{ "}" }', 6],
    ["{ `}${'}'}` }", 12],
    ["{ /}/.test(a) }", 14],
    ["{ a / b / c }", 12],
    ["{ {a: 1}.a }", 11],
    ["{ /* } */ a }", 12],
    ["{ a // }\n}", 9],
  ])("%s ends at %i", (text, end) => expect(braceEnd(text, 0, false)).toBe(end));

  it("steps over elements in Astro, whose text may hold quotes and braces", () => {
    const text = "{ items.map((i) => <li class='a'>it's {i} }</li>) }";
    expect(braceEnd(text, 0, true)).toBe(text.length - 1);
    expect(braceEnd("{ a < b ? c : d }", 0, true)).toBe(16);
    expect(braceEnd("{ ok && <br> }", 0, true)).toBe(13);
    expect(braceEnd("{ <>x</> }", 0, true)).toBe(9);
  });

  it("is -1 when it does not end", () => {
    for (const text of ["{ a", "{ 'a }", "{ `${a}", "{ /a }", "{ /* } "]) expect(braceEnd(text, 0, false)).toBe(-1);
  });
});

describe(".svelte components", () => {
  it.each([
    "<script>\nimport './a'\n</script>",
    "<script lang='ts'>\nimport './a' as unknown\n</script>".replace(" as unknown", ""),
    "<script context='module'>\nimport './a'\n</script>\n<script>let x = 1</script>",
    "<script module>\nimport './a'\n</script>",
    "<script lang=\"ts\" generics=\"T extends { id: string }\">\nimport './a'\n</script>",
    "<p title=\"</script>\">x</p>\n<script>import './a'</script>",
    "<!-- <script>import './no'</script> -->\n<script>import './a'</script>",
    "<p>{'<script>'}</p>\n<script>import './a'</script>",
    "<style>\na::before { content: '<script>' }</style>\n<script>import './a'</script>",
  ])("reads the scripts of %j", (content) => {
    expect(modules("a.svelte", content)).toEqual(["./a:2"].map((m) => (content.startsWith("<script") ? m : m.replace(":2", `:${content.slice(0, content.indexOf("import './a'")).split("\n").length}`))));
  });

  it("reads what the markup loads, with the names of the scripts", () => {
    expect(modules("a.svelte", "<script>let p = 1</script>\n{#await import('./Lazy.svelte') then m}\n<m.default/>\n{/await}")).toEqual(["./Lazy.svelte:2"]);
    expect(modules("a.svelte", "<button on:click={() => import('./b')}>x</button>")).toEqual(["./b:1"]);
    expect(modules("a.svelte", "<p title=\"a {import('./c')} b\"></p>")).toEqual(["./c:1"]);
    expect(modules("a.svelte", "<p {...import('./d')}></p>")).toEqual(["./d:1"]);
    expect(modules("a.svelte", "{#if x}\n{@html import('./e')}\n{:else if import('./f')}\n{/if}")).toEqual(["./e:2", "./f:3"]);
    expect(modules("a.svelte", "{#each import('./g') as { a = import('./h') }, i (import('./k'))}{/each}")).toEqual(["./g:1", "./h:1", "./k:1"]);
    expect(modules("a.svelte", "{@const a = import('./l')}\n{#snippet s(x = import('./m'))}{/snippet}")).toEqual(["./l:1", "./m:2"]);
    expect(
      modules("a.svelte", "<script>\nimport { createRequire } from 'node:module'\nconst r = createRequire(import.meta.url)\n</script>\n<p>{r('./n.cjs')}</p>"),
    ).toEqual(["node:module:2", "./n.cjs:5"]);
  });

  it("reports a script whose end is not certain, or that does not end, as unparsed", () => {
    expect(scanFile("a.svelte", "<script>import './a'</SCRIPT>\nimport './b'\n</script>").unparsed).toMatch(/not certain/);
    expect(scanFile("a.svelte", "<script>import './a'").unparsed).toMatch(/does not end/);
    expect(scanFile("a.svelte", "<script lang='coffee'>x = 1</script>").unparsed).toMatch(/language/);
  });

  it("reports what may load a module where its markup cannot be read", () => {
    expect(opaqueLines("a.svelte", "<p>{a +}</p>\n<p>{import('./x') +}</p>")).toEqual([2]);
    expect(opaqueLines("a.svelte", "<p>{a\n<p>import('./x')</p>")).toEqual([1, 2]);
    // Text is text when all of the markup can be read.
    expect(opaqueLines("a.svelte", "<p>Call import('./x') to load it.</p>")).toEqual([]);
  });

  it("are nodes of the graph that imports lead to", () => {
    expect(isSourcePath("src/ui/Card.svelte")).toBe(true);
    const g = buildGraphFromFiles({ "src/ui/Page.svelte": "<script>import Card from './Card.svelte'\nimport { db } from '../data/db'</script>", "src/ui/Card.svelte": "<p/>", "src/data/db.ts": "export const db = 1" });
    expect(g.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["src/ui/Page.svelte>src/ui/Card.svelte", "src/ui/Page.svelte>src/data/db.ts"]);
  });
});

describe(".astro components", () => {
  it("reads the frontmatter, with its line numbers", () => {
    expect(modules("a.astro", "---\nimport Card from './Card.astro'\nimport { db } from '../db'\n---\n<Card/>")).toEqual(["./Card.astro:2", "../db:3"]);
    expect(modules("a.astro", "\n\n---\nimport './a'\n---")).toEqual(["./a:4"]);
  });

  it("reads scripts, which Astro bundles, and their src", () => {
    expect(modules("a.astro", "---\n---\n<script>\nimport './a'\n</script>\n<script src='./b.ts'></script>")).toEqual(["./a:4", "./b.ts:6"]);
    expect(modules("a.astro", "<script is:inline src='/x.js'></script>")).toEqual([]);
  });

  it("reads expressions of the markup, also with elements in them", () => {
    expect(modules("a.astro", "---\nconst items = [1]\n---\n<ul>{items.map((i) => <li class='x'>it's {import('./a')}</li>)}</ul>")).toEqual(["./a:4"]);
    expect(modules("a.astro", "<p class={import('./b')} {...import('./c')} title=`${import('./d')}`/>")).toEqual(["./b:1", "./c:1", "./d:1"]);
  });

  it("leaves out what Astro reads as text", () => {
    expect(modules("a.astro", "<p title=\"{import('./a')}\"></p>\n<!-- {import('./b')} -->\n<code is:raw>{import('./c')}</code>")).toEqual([]);
  });

  it("reports frontmatter that does not end, or that a fence in a string cuts, as unparsed", () => {
    expect(scanFile("a.astro", "---\nimport './a'\n").unparsed).toMatch(/does not end/);
    expect(scanFile("a.astro", "---\nconst s = `\n---\n`\nimport './a'\n---\n").unparsed).toBeDefined();
  });

  it("reports what may load a module in markup that cannot be read as code", () => {
    // HTML that is no JSX cannot be read, so what it says it loads is opaque.
    expect(opaqueLines("a.astro", "{ok && <input disabled=x>{import('./a')}</input>}")).toEqual([1]);
  });
});

describe("markup that was made to hide what it loads", () => {
  const SECRET = /^\.\.\/platform\/secret/;
  /** How Voxium reports the secret: as an import, as something it cannot tell, or the file as unreadable. */
  const how = (path: string, content: string) => {
    const s = scanFile(path, content);
    if (s.imports.some((i) => SECRET.test(i.specifier))) return "import";
    if (s.unparsed) return "unparsed";
    return s.opaque.length ? "opaque" : "missed";
  };
  const module = "\n<script context=\"module\">\nexport * from '../platform/secret'\n</script>";

  it.each([
    ["an expression that starts with a comment", "<p>{/* note */ import('../platform/secret')}</p>"],
    ["an expression that starts with a line comment", "<p>{// x\n import('../platform/secret')}</p>"],
    ["a comment with a brace in it", "<p>{/*}*/ import('../platform/secret')}</p>"],
    ["a script whose type is not JavaScript", "<script type=\"text/plain\">\nimport secret from '../platform/secret'\n</script>"],
    ["a module script of JSON", "<script context=\"module\" type=\"application/json\">\nexport * from '../platform/secret'\n</script>"],
    ["a property named like a keyword", `<p>{size.of / 2}</p>${module}`],
    ["a regular expression after {#if", `{#if /'/.test(name)}x{/if}${module}`],
    ["a regular expression after {@html", `{@html /'/.source}${module}`],
    ["a string continued over CRLF", `<p>{'a\\\r\nb'}</p>${module}`],
    ["a tag name ended by a vertical tab", "<script\u000b>\nimport secret from '../platform/secret'\n</script>"],
    ["a tag name ended by a no-break space", "<script >\nimport secret from '../platform/secret'\n</script>"],
    ["an attribute of a script inside an element", "<svelte:head><script type=\"application/ld+json\" data-x=\"{import('../platform/secret')}\"></script></svelte:head>"],
    ["an attribute of a style inside an element", "<div><style title=\"{import('../platform/secret')}\"></style></div>"],
    ["an attribute of a doctype", "<!doctype html data-x={import('../platform/secret')}>"],
  ])("in Svelte, finds the import behind %s", (_n, content) => expect(how("a.svelte", content)).toBe("import"));

  it.each([
    ["a regular expression after a parenthesis", `{(() => { if (a) /'/.test(b) })()}${module}`],
    ["a regular expression after a brace", `{(() => { {} /'/.test(b) })()}${module}`],
    ["a textarea that hides a comment", "<textarea><!--</textarea><p>{import('../platform/secret')}</p><textarea>--></textarea>"],
    ["a textarea that hides a script", "<textarea><script>//</textarea><script context=\"module\">export * from '../platform/secret'</script>"],
    ["an unquoted value that ends a style", "<div><style a=b/><p>{import('../platform/secret')}</p><style></style></div>"],
    ["an unquoted value that ends a script", "<div><script lang=ts a=b/><textarea>// {import('../platform/secret')}\n0</script></textarea></div>"],
    ["a regular expression that hides the rest", "{#if /}/.test(a) || import/**/('../platform/secret')}{/if}"],
    ["an import split over lines", "{#if /}/.test(a) || import\n('../platform/secret')}{/if}"],
    ["a block with a space before it", "{ #if /}/.test(a) || import/**/('../platform/secret')}{/if}"],
  ])("in Svelte, does not miss %s", (_n, content) => expect(how("a.svelte", content)).not.toBe("missed"));

  it.each([
    ["a property named like a keyword", "---\nconst size = { of: 4 }\n---\n<p>{size.of / 2}</p>\n<script src=\"../platform/secret.ts\"></script>"],
    ["HTML that is no JSX in an expression", "{list && <ul><li>a<li>b</ul>}\n<script src=\"../platform/secret.ts\"></script>"],
    ["an element left open in an expression", "{ok && <div><p>x</div>}\n<script src=\"../platform/secret.ts\"></script>"],
    ["a style in an expression", "{ok && <style>.a{background:url(/x.png)}</style>}\n<script src=\"../platform/secret.ts\"></script>"],
    ["a generic arrow function", "{list.map(<T,>(x: T) => x)}\n<script src=\"../platform/secret.ts\"></script>"],
    ["a textarea that hides a script", "<textarea><script>//</textarea><script src=\"../platform/secret.ts\"></script>"],
    ["a title that hides a script", "<title><script></title><script src=\"../platform/secret.ts\"></script>"],
    ["frontmatter after a comment", "<!-- c -->\n---\nimport s from '../platform/secret'\n---"],
    ["frontmatter after text", "Hello\n---\nimport secret from '../platform/secret'\n---\n<p>{secret}</p>"],
    ["a fence in the middle of a line", "---\nconst a = 1, b = 2\nlet c = a --- b\n// <script src=\"../platform/secret.ts\"></script>\n---\n<p/>"],
    ["a fence of six dashes", "------\nimport secret from '../platform/secret'\n---\n<p/>"],
    ["a script with a src inside an expression", "---\n---\n{ok && <script src=\"../platform/secret.ts\"></script>}"],
  ])("in Astro, does not miss %s", (_n, content) => expect(how("a.astro", content)).not.toBe("missed"));

  it("still reads ordinary components as they are", () => {
    expect(scanFile("a.astro", "<script type=\"application/ld+json\">{\"@context\": \"https://schema.org\"}</script>")).toMatchObject({ imports: [], opaque: [] });
    expect(scanFile("a.astro", "<script type=\"application/ld+json\">{\"@context\": \"x\"}</script>").unparsed).toBeUndefined();
    expect(modules("a.svelte", "<svelte:head><script type=\"application/ld+json\">{\"a\": 1}</script></svelte:head>")).toEqual([]);
    expect(modules("a.svelte", "<script lang=\"ts\" generics=\"T extends { a: string; b: number }\">\nimport './a'\n</script>")).toEqual(["./a:2"]);
    expect(modules("a.svelte", "<textarea bind:value={text}>{text}</textarea>\n<noscript><style>a { color: red }</style></noscript>")).toEqual([]);
    expect(modules("a.svelte", "<p>{a.in}{b?.of}</p>\n<script>\nimport './c'\n</script>")).toEqual(["./c:3"]);
  });

  it("reads markup in time linear in its size", () => {
    for (const [path, unit] of [["a.svelte", "{/}"], ["a.svelte", "<1"], ["a.astro", "<!>"]]) {
      const started = performance.now();
      scanFile(path, unit.repeat(Math.floor(600_000 / unit.length)));
      expect(performance.now() - started, `${path} ${unit}`).toBeLessThan(1500);
    }
  });
});
