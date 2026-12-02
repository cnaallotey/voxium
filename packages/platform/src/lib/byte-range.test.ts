import { describe, expect, it } from "vitest";
import { byteRange } from "./byte-range";

describe("byte ranges for video", () => {
  it("serves the ranges browsers ask for, and refuses the rest", () => {
    expect(byteRange("bytes=0-1", 1000)).toEqual({ start: 0, end: 1 });
    expect(byteRange("bytes=500-", 1000)).toEqual({ start: 500, end: 999 });
    expect(byteRange("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
    expect(byteRange("bytes=900-5000", 1000)).toEqual({ start: 900, end: 999 });
    expect([byteRange("bytes=1000-", 1000), byteRange("bytes=5-2", 1000), byteRange("bytes=-", 1000), byteRange("items=0-1", 1000), byteRange("bytes=0-1,5-9", 1000), byteRange(null, 1000)]).toEqual([null, null, null, null, null, null]);
  });
});
