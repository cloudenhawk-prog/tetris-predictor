import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readBells, readGifts } from "@/bot/bells";
import { decodePng } from "@/bot/frame";

const fixture = (name: string) => decodePng(readFileSync(join(__dirname, "fixtures", `${name}.png`)));

describe("readBells", () => {
  it.each([
    ["bells-42", 42],
    ["bells-0", 0],
    // The bell was tapped, but a busy PC hadn't shown the prompt yet: bells are left.
    ["bell-late", 3],
    ["board-1", 5],
    ["bell-prompt", null],
    ["start", null],
  ])("%s shows %s", (name, bells) => {
    expect(readBells(fixture(name))).toBe(bells);
  });
});

describe("readGifts", () => {
  it("finds the gift box on a block, and none on boards without one", () => {
    expect(readGifts(fixture("bell-late"))).toEqual([[4, 7]]);
    for (const name of ["board-1", "board-2", "board-danger", "dog-1", "bells-42"]) expect(readGifts(fixture(name)), name).toEqual([]);
  });
});
