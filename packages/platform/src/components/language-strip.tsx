/*
 * The languages Voxium reads, on the home page under the dashboard: a heading, then one quiet row of the languages'
 * marks (language-logos.tsx) and names. The file types the check reads are listed for screen readers. The file types must match what the checker reads (SOURCE_EXT in
 * @voxium/core); language-strip.test.ts fails if they drift apart.
 */

import { LOGOS } from "./language-logos";
import { SectionHead } from "./marketing";

export type Language = { name: string; exts: string[]; note?: string };

export const LANGUAGES: Language[] = [
  { name: "TypeScript", exts: [".ts", ".mts", ".cts"] },
  { name: "JavaScript", exts: [".js", ".mjs", ".cjs"] },
  { name: "React", exts: [".jsx", ".tsx"] },
  { name: "Vue", exts: [".vue"], note: "single file, Nuxt" },
  { name: "Svelte", exts: [".svelte"] },
  { name: "Astro", exts: [".astro"] },
  { name: "Python", exts: [".py"] },
  { name: "Go", exts: [".go"] },
  { name: "Java", exts: [".java"] },
  { name: "Kotlin", exts: [".kt", ".kts"] },
  { name: "C#", exts: [".cs"] },
  { name: "PHP", exts: [".php"] },
  { name: "Rust", exts: [".rs"] },
  { name: "Ruby", exts: [".rb", ".rake"] },
  { name: "Swift", exts: [".swift"] },
  { name: "Dart", exts: [".dart"] },
];

/* The row's set is repeated so that half of the track is always wider than the screen and the loop never shows a gap. */
const COPIES = 4;

const extsOf = (l: Language) => (l.note ? `${l.exts.join(" ")} · ${l.note}` : l.exts.join(" "));

export function LanguageStrip() {
  return (
    <div className="mk-langs">
      <div className="mk-wrap">
        <SectionHead
          label="Languages"
          title={
            <>
              Sixteen languages.
              <br />
              One set of rules.
            </>
          }
          sub="Voxium reads imports with a real parser or tokenizer for each one. A file that cannot be read fails the check instead of passing."
        />
      </div>
      <ul className="mk-visually-hidden">
        {LANGUAGES.map((l) => (
          <li key={l.name}>
            {l.name}: {extsOf(l)}
          </li>
        ))}
      </ul>
      <div className="mk-lang-row" aria-hidden="true">
        <div className="mk-lang-track">
          {Array.from({ length: COPIES }, (_, c) =>
            LANGUAGES.map((l) => (
              <span key={`${c}-${l.name}`} className="mk-lang">
                <svg viewBox="0 0 100 100">{LOGOS[l.name]}</svg>
                {l.name}
              </span>
            )),
          )}
        </div>
      </div>
    </div>
  );
}
