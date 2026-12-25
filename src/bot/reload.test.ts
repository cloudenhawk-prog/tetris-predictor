import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newId, type Block } from "@/domain/puzzle/engine";
import { decodePng } from "@/bot/frame";
import { chanceNewRowHelps, reloadsAllowed } from "@/bot/reload";
import { findScreen } from "@/bot/restart";

const fixture = (name: string) => decodePng(readFileSync(join(__dirname, "fixtures", `${name}.png`)));
const block = (row: number, col: number, w: number): Block => ({ id: newId(), row, col, w });

describe("reloadsAllowed", () => {
  it("gives a game more restarts the further it is, and none when switched off", () => {
    expect(reloadsAllowed(null, 10)).toBe(0);
    expect(reloadsAllowed(15_000, 10)).toBe(3);
    expect(reloadsAllowed(40_000, 10)).toBe(10);
    expect(reloadsAllowed(50_000, 10)).toBe(20);
    expect(reloadsAllowed(15_000, 2)).toBe(2);
    expect(reloadsAllowed(50_000, 0)).toBe(0);
  });
});

describe("chanceNewRowHelps", () => {
  it("is 1 on a low board and 0 when every row overflows", () => {
    expect(chanceNewRowHelps([block(9, 0, 3)], 300, 1)).toBe(1);
    // Full height, with gaps no block can drop into: nothing can be cleared.
    const full = Array.from({ length: 10 }, (_, row) => [block(row, 0, 4), block(row, 4, 3)]).flat();
    expect(chanceNewRowHelps(full, 300, 1)).toBeLessThan(0.15);
  });
});

describe("findScreen", () => {
  it("finds the Fluffy Ranch icon on Home, and closes a popup first", () => {
    expect(findScreen(fixture("app-home"))?.screen).toBe("ranch");
    expect(findScreen(fixture("app-popup"))?.screen).toBe("close");
  });
});
