import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readBells } from "@/bot/bells";
import { decodePng } from "@/bot/frame";

const fixture = (name: string) => decodePng(readFileSync(join(__dirname, "fixtures", `${name}.png`)));

describe("readBells", () => {
  it.each([
    ["bells-42", 42],
    ["bells-0", 0],
    ["board-1", 5],
    ["bell-prompt", null],
    ["start", null],
  ])("%s shows %s", (name, bells) => {
    expect(readBells(fixture(name))).toBe(bells);
  });
});
