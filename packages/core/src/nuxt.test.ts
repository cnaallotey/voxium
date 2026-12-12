import { describe, expect, it } from "vitest";
import { buildGraphFromFiles } from "./index.js";
import { componentName, splitByCase } from "./nuxt.js";

const edges = (files: Record<string, string>) =>
  buildGraphFromFiles(files)
    .edges.filter((e) => e.to && !e.specifier.startsWith("."))
    .map((e) => `${e.from}>${e.to} ${e.specifier}:${e.line}`);

describe("Nuxt's names for components", () => {
  it("splits words as Nuxt does", () => {
    expect(splitByCase("MyButton")).toEqual(["My", "Button"]);
    expect(splitByCase("my-button")).toEqual(["my", "button"]);
    expect(splitByCase("XMLParser")).toEqual(["XML", "Parser"]);
    expect(splitByCase("base/foo")).toEqual(["base", "foo"]);
  });

  it.each([
    ["components/Button.vue", "Button"],
    ["components/base/foo/Button.vue", "BaseFooButton"],
    ["components/base/BaseButton.vue", "BaseButton"],
    ["components/form/input/index.vue", "FormInput"],
    ["components/Map.client.vue", "Map"],
    ["components/my-card.vue", "MyCard"],
  ])("%s is %s", (file, name) => expect(componentName("components", file)).toBe(name));
});

describe("Nuxt auto imports", () => {
  const app = {
    "nuxt.config.ts": "export default defineNuxtConfig({})",
    "components/base/Button.vue": "<template><button/></template>",
    "components/Card.vue": "<template><div/></template>",
    "composables/useCart.ts": "export function useCart() { return 1 }\nexport const [useA, useB] = [1, 2]\nexport type Cart = {}",
    "composables/index.ts": "export * from './more'",
    "composables/more.ts": "export const useMore = () => 1",
    "utils/format.ts": "export default function () {}",
    "server/utils/db.ts": "export const db = {}",
  };

  it("leads from an element of a template to the component of that name", () => {
    expect(edges({ ...app, "pages/index.vue": "<template>\n<BaseButton/>\n<card></card>\n<base-button/>\n<LazyCard/>\n<button/>\n</template>" })).toEqual([
      "pages/index.vue>components/base/Button.vue <BaseButton>:2",
      "pages/index.vue>components/Card.vue <card>:3",
    ]);
  });

  it("leads from a name used without an import to the composable or util that exports it", () => {
    expect(edges({ ...app, "pages/a.vue": "<script setup>\nconst cart = useCart()\nconst b = useB\n</script>\n<template>{{ format(1) }}</template>" })).toEqual([
      "pages/a.vue>composables/useCart.ts useCart:2",
      "pages/a.vue>utils/format.ts format:5",
    ]);
    // Through export *, as well: both files export it.
    expect(edges({ ...app, "plugins/x.ts": "export default () => useMore()" }).sort()).toEqual(["plugins/x.ts>composables/index.ts useMore:1", "plugins/x.ts>composables/more.ts useMore:1"]);
    expect(edges({ ...app, "plugins/y.ts": "export default () => useB" })).toEqual(["plugins/y.ts>composables/useCart.ts useB:1"]);
  });

  it("leaves out names that the file declares or imports itself, and types", () => {
    expect(edges({ ...app, "pages/a.vue": "<script setup lang='ts'>\nfunction useCart() {}\nuseCart()\nlet x: Cart\n</script>" })).toEqual([]);
  });

  it("gives the server its own utils, and the app not those", () => {
    expect(edges({ ...app, "server/api/x.ts": "export default () => [db, useCart()]", "pages/b.ts": "export const x = db" })).toEqual(["server/api/x.ts>server/utils/db.ts db:1"]);
  });

  it("reads the app/ folder of Nuxt 4, layers, and apps in folders of their own", () => {
    expect(
      edges({
        "web/nuxt.config.ts": "",
        "web/app/components/Hero.vue": "<p/>",
        "web/layers/shop/composables/useShop.ts": "export const useShop = 1",
        "web/app/pages/index.vue": "<template><Hero/></template><script setup>useShop</script>",
        "pages/other.vue": "<template><Hero/></template>",
      }),
    ).toEqual(["web/app/pages/index.vue>web/layers/shop/composables/useShop.ts useShop:1", "web/app/pages/index.vue>web/app/components/Hero.vue <Hero>:1"]);
  });

  it("does nothing without a nuxt.config, and notes config that moves the folders", () => {
    expect(edges({ "components/Card.vue": "<p/>", "pages/a.vue": "<template><Card/></template>" })).toEqual([]);
    expect(buildGraphFromFiles({ "nuxt.config.ts": "export default { components: { dirs: ['~/ui'] } }" }).notes?.join()).toMatch(/nuxt\.config\.ts sets where Nuxt finds/);
  });
});

describe("Nuxt auto imports that an attack used", () => {
  const base = {
    "nuxt.config.ts": "export default defineNuxtConfig({})",
    "components/SecretPanel.vue": "<template><p/></template>",
    "composables/useCart.ts": "export const useCart = () => 1",
  };
  const to = (files: Record<string, string>, from: string) => edges(files).filter((e) => e.startsWith(`${from}>`)).map((e) => e.split(">")[1].split(" ")[0]).sort();

  it("follows resolveComponent with a name, and is=\"vue:Name\"", () => {
    expect(to({ ...base, "pages/a.vue": "<script setup>\nconst C = resolveComponent('SecretPanel')\n</script>\n<template><component :is=\"C\"/></template>" }, "pages/a.vue")).toEqual(["components/SecretPanel.vue"]);
    expect(to({ ...base, "pages/b.vue": "<template><div is=\"vue:SecretPanel\"/></template>" }, "pages/b.vue")).toEqual(["components/SecretPanel.vue"]);
  });

  it("follows imports from #components and #imports", () => {
    expect(to({ ...base, "pages/a.vue": "<script setup>\nimport { SecretPanel } from '#components'\nimport { useCart as c } from '#imports'\n</script>" }, "pages/a.vue")).toEqual([
      "components/SecretPanel.vue",
      "composables/useCart.ts",
    ]);
    expect(to({ ...base, "plugins/p.ts": "import * as all from '#components'\nexport default all" }, "plugins/p.ts")).toEqual(["components/SecretPanel.vue"]);
  });

  it("does not read a template in another language, and says so", () => {
    const g = buildGraphFromFiles({ ...base, "pages/a.vue": "<template lang=\"pug\">\nSecretPanel\n</template>" });
    expect(g.unparsed.map((u) => u.file)).toEqual(["pages/a.vue"]);
  });

  it("takes a layer with a nuxt.config of its own for a layer of the app, which shares with the others", () => {
    const files = {
      ...base,
      "layers/shop/nuxt.config.ts": "export default defineNuxtConfig({})",
      "layers/shop/pages/shop.vue": "<script setup>useCart()</script><template><SecretPanel/></template>",
      "layers/a/composables/useA.ts": "export const useA = () => useB()",
      "layers/b/composables/useB.ts": "export const useB = () => 1",
    };
    expect(to(files, "layers/shop/pages/shop.vue")).toEqual(["components/SecretPanel.vue", "composables/useCart.ts"]);
    expect(to(files, "layers/a/composables/useA.ts")).toEqual(["layers/b/composables/useB.ts"]);
  });

  it("imports enums, which are values", () => {
    expect(to({ ...base, "utils/enums.ts": "export enum Color { Red }\nexport const enum Size { S }", "pages/a.ts": "export const c = [Color.Red, Size.S]" }, "pages/a.ts")).toEqual(["utils/enums.ts"]);
  });

  it("reads re-exports and layers in time that grows with the files, not faster", () => {
    const n = 20;
    const fan: Record<string, string> = { "nuxt.config.ts": "", "composables/index.ts": Array.from({ length: n }, () => "export * from '../lib/x0'").join("\n") };
    for (let d = 0; d < 4; d++) fan[`lib/x${d}.ts`] = Array.from({ length: n }, () => `export * from './x${d + 1}'`).join("\n");
    fan["lib/x4.ts"] = "export const deep = 1";
    let started = performance.now();
    buildGraphFromFiles(fan);
    expect(performance.now() - started).toBeLessThan(1500);
    const layers: Record<string, string> = { "nuxt.config.ts": "" };
    for (let i = 0; i < 4000; i++) layers[`layers/l${i}/composables/u${i}.ts`] = `export const u${i} = 1`;
    started = performance.now();
    buildGraphFromFiles(layers);
    expect(performance.now() - started).toBeLessThan(4000);
  });
});

describe("SvelteKit's $lib", () => {
  it("leads to src/lib of the app, the nearest folder with a svelte.config", () => {
    const g = buildGraphFromFiles({
      "apps/web/svelte.config.js": "export default {}",
      "apps/web/src/routes/+page.svelte": "<script>import { s } from '$lib/server/secret'\nimport all from '$lib'</script>",
      "apps/web/src/lib/server/secret.ts": "export const s = 1",
      "apps/web/src/lib/index.ts": "export default 1",
      "other/x.ts": "import '$lib/server/secret'",
    });
    expect(g.edges.filter((e) => e.to).map((e) => `${e.from}>${e.to}`)).toEqual([
      "apps/web/src/routes/+page.svelte>apps/web/src/lib/server/secret.ts",
      "apps/web/src/routes/+page.svelte>apps/web/src/lib/index.ts",
    ]);
  });

  it("notes a config that may move it", () => {
    const g = buildGraphFromFiles({ "svelte.config.js": "export default { kit: { alias: { $db: 'src/db' } } }", "src/a.ts": "import '$lib/x'", "src/lib/x.ts": "" });
    expect(g.notes?.join()).toMatch(/svelte\.config\.js may set where \$lib/);
  });
});
