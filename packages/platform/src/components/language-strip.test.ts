import { describe, expect, it } from "vitest";
import { SOURCE_EXT } from "@voxium/core";
import { LOGOS } from "./language-logos";
import { LANGUAGES } from "./language-strip";

describe("the languages on the home page", () => {
  it("list exactly the file types the checker reads", () => {
    const shown = LANGUAGES.flatMap((l) => l.exts).sort();
    expect(shown).toEqual([...SOURCE_EXT].sort());
  });

  it("show each file type once", () => {
    const shown = LANGUAGES.flatMap((l) => l.exts);
    expect(new Set(shown).size).toBe(shown.length);
  });

  it("give every language a mark", () => {
    expect(LANGUAGES.filter((l) => !LOGOS[l.name]).map((l) => l.name)).toEqual([]);
  });
});
