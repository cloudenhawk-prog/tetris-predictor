import { describe, expect, it } from "vitest";
import { type SearchRanges, dangerLevel, parseRange, strengthFor } from "@/bot/strength";

const ranges: SearchRanges = { thinkMs: [1500, 6000], depth: [3, 5], candidates: [6, 6] };

describe("search strength by danger", () => {
  it("uses the low ends when very safe and the high ends from Watch on", () => {
    expect(dangerLevel(52, 0)).toBe(0);
    expect(dangerLevel(43, 0)).toBe(1);
    expect(dangerLevel(52, 0.1)).toBe(1); // the last move lost 10% of its futures
    expect(dangerLevel(null, null)).toBe(1); // every move loses
    expect(strengthFor(ranges, 0)).toEqual({ level: 0, thinkMs: 1500, depth: 3, candidates: 6 });
    expect(strengthFor(ranges, 1)).toEqual({ level: 1, thinkMs: 6000, depth: 5, candidates: 6 });
  });

  it("scales in between while Safe", () => {
    const level = dangerLevel(46.7, 0);
    expect(level).toBeCloseTo(0.5, 1);
    expect(strengthFor(ranges, 0.5)).toEqual({ level: 0.5, thinkMs: 3800, depth: 4, candidates: 6 });
  });

  it("reads a number or a range", () => {
    expect(parseRange("1500")).toEqual([1500, 1500]);
    expect(parseRange("1500-6000")).toEqual([1500, 6000]);
    expect(parseRange("5-3")).toEqual([3, 5]);
    expect(() => parseRange("fast")).toThrow();
  });
});
