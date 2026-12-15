import type { Guide } from "./docs";
import { Note } from "./docs-bits";

/** The guide to Svelte, SvelteKit, Astro and Nuxt: what Voxium reads in their files and what it cannot tell. */
export const frameworks: Guide = {
  slug: "svelte-astro-nuxt",
  group: "Reference",
  icon: "terminal",
  title: "Svelte, Astro and Nuxt",
  summary: "What Voxium reads in .svelte and .astro files, how SvelteKit's $lib and Nuxt's auto imports resolve, and what it cannot tell.",
  sections: [
    ["svelte", "Svelte"],
    ["sveltekit", "SvelteKit"],
    ["astro", "Astro"],
    ["unreadable", "Markup that cannot be read"],
    ["nuxt", "Nuxt's auto imports"],
    ["limits", "Limits"],
  ],
  body: (
    <>
      <h2 id="svelte">Svelte</h2>
      <p>In a <code>.svelte</code> file, Voxium reads as code:</p>
      <ul>
        <li>
          every <code>&lt;script&gt;</code>, also <code>context=&quot;module&quot;</code> and <code>module</code>, in TypeScript with{" "}
          <code>lang=&quot;ts&quot;</code>, and the file a <code>&lt;script src&gt;</code> names;
        </li>
        <li>
          the expressions of the markup: <code>{"{ }"}</code> in text and in attribute values, also inside quotes, spreads, shorthands and directives
          such as <code>{"on:click={...}"}</code> and <code>{"use:action={...}"}</code>;
        </li>
        <li>
          the blocks <code>{"{#if}"}</code>, <code>{"{#each}"}</code>, <code>{"{#await}"}</code>, <code>{"{#key}"}</code>, <code>{"{#snippet}"}</code>,{" "}
          <code>{"{@html}"}</code>, <code>{"{@const}"}</code>, <code>{"{@render}"}</code>, <code>{"{@debug}"}</code> and <code>{"{@attach}"}</code>.
        </li>
      </ul>
      <p>The scripts and the markup share their names, as the compiler puts them into one module.</p>

      <h2 id="sveltekit">SvelteKit</h2>
      <p>
        <code>$lib</code> leads to the <code>src/lib</code> folder of the app: the nearest folder above the importing file with a{" "}
        <code>svelte.config</code>, as SvelteKit&apos;s Vite plugin resolves it. A <code>svelte.config</code> that sets <code>alias</code> or{" "}
        <code>files</code> gets a note: add those to <code>aliases</code> in your rules.
      </p>

      <h2 id="astro">Astro</h2>
      <p>In an <code>.astro</code> file, Voxium reads as code:</p>
      <ul>
        <li>
          the frontmatter between the <code>---</code> fences, as TypeScript;
        </li>
        <li>
          every <code>&lt;script&gt;</code>, which Astro bundles, and the file its <code>src</code> names, unless it has <code>is:inline</code>;
        </li>
        <li>
          the expressions of the markup: <code>{"{ }"}</code> in text and attributes, also with elements in them, spreads, shorthands and attributes in
          backticks.
        </li>
      </ul>
      <p>
        Quoted attribute values, comments, <code>&lt;style&gt;</code>, elements with <code>is:raw</code> and scripts of data such as JSON-LD are text.
        Fences whose reading by Astro cannot be told, such as a <code>---</code> line after text, make the file unparsed.
      </p>

      <h2 id="unreadable">Markup that cannot be read</h2>
      <p>
        Where an expression in the markup cannot be read as code, or where it cannot be told where something ends, anything after it that looks like it
        loads a module (<code>import(</code>, <code>require(</code>, <code>import.meta</code>) is reported as an opaque import, because a compiler may
        read it as code. A <code>&lt;script&gt;</code> after such a point makes the file unparsed, so a script is never taken for text.
      </p>
      <Note>An unparsed file makes the check an error, never a pass.</Note>

      <h2 id="nuxt">Nuxt&apos;s auto imports</h2>
      <p>
        In every folder with a <code>nuxt.config</code> file, and the layers in its <code>layers/</code> folder, with and without Nuxt 4&apos;s{" "}
        <code>app/</code> folder:
      </p>
      <ul>
        <li>
          An element of a Vue template leads to the component of <code>components/</code> that Nuxt names after it:{" "}
          <code>components/base/Button.vue</code> is <code>&lt;BaseButton&gt;</code> or <code>&lt;base-button&gt;</code>, also with <code>Lazy</code>{" "}
          in front. <code>&lt;Button&gt;</code> is a component; <code>&lt;button&gt;</code> is an element of HTML.
        </li>
        <li>
          A name used without being declared or imported leads to the file of <code>composables/</code>, <code>utils/</code> or{" "}
          <code>shared/utils</code> that exports it; in <code>server/</code>, to <code>server/utils</code> and <code>shared/utils</code>. Types do not
          count; enums do.
        </li>
        <li>
          <code>resolveComponent(&apos;Name&apos;)</code>, <code>is=&quot;vue:Name&quot;</code> and named imports from <code>#components</code> and{" "}
          <code>#imports</code> lead to the same files.
        </li>
        <li>All layers of an app share their auto imports.</li>
      </ul>
      <p>
        So a rule such as &quot;pages never use the data layer&quot; also catches a composable the page never imports by name.
      </p>

      <h2 id="limits">Limits</h2>
      <ul>
        <li>
          A <code>nuxt.config</code> that sets <code>components</code>, <code>imports</code>, <code>dir</code>, <code>srcDir</code>,{" "}
          <code>extends</code> or <code>modules</code> gets a note, since folders it adds are not read. Nuxt modules&apos; own auto imports are not
          seen.
        </li>
        <li>
          Names in a template are not scoped yet: a prop or a <code>v-for</code> alias named like a util leads to that util as well. That can only add a
          violation, never hide one.
        </li>
        <li>
          Middleware and layouts named in <code>definePageMeta</code> are not followed.
        </li>
        <li>A Vue file with a template in another language, such as pug, is unparsed in a Nuxt app.</li>
      </ul>
    </>
  ),
};
