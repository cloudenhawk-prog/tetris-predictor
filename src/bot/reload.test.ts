import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newId, type Block } from "@/domain/puzzle/engine";
import { decodePng } from "@/bot/frame";
import { UNLIMITED, chanceNewRowHelps, shouldRestart, targetReached } from "@/bot/reload";
import { classifyPage } from "@/bot/vision";
import { findScreen, miniGamePage } from "@/bot/restart";

const fixture = (name: string) => decodePng(readFileSync(join(__dirname, "fixtures", `${name}.png`)));
const block = (row: number, col: number, w: number): Block => ({ id: newId(), row, col, w });

describe("shouldRestart", () => {
  it("restarts X times, leaves it to the bell, and goes on only without one", () => {
    const rules = { first: 3, after: 2 };
    expect(shouldRestart(rules, 2, true, 0.5)).toBe(true);
    expect(shouldRestart(rules, 3, true, 0.5)).toBe(false);
    expect(shouldRestart(rules, 3, false, 0.5)).toBe(true);
    expect(shouldRestart(rules, 5, false, 0.5)).toBe(false);
    expect(shouldRestart({ first: 0, after: UNLIMITED }, 500, false, 0.5)).toBe(true);
    expect(shouldRestart({ first: 0, after: 0 }, 0, false, 0.5)).toBe(false);
  });

  it("doesn't waste time when a new row rarely helps", () => {
    const rules = { first: 3, after: UNLIMITED };
    expect(shouldRestart(rules, 0, true, 0.05)).toBe(false);
    expect(shouldRestart(rules, 0, false, 0.05)).toBe(true);
    expect(shouldRestart(rules, 0, false, 0)).toBe(false);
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

describe("miniGamePage", () => {
  it("isn't fooled by Home with all events open, which has the colours of the Herd page", () => {
    const home = fixture("home-all-events");
    expect(classifyPage(home)).toBe("herd");
    expect(miniGamePage(home)).toBe("unknown");
    expect(findScreen(home)?.screen).toBe("ranch");
    for (const page of ["herd", "start"]) expect(miniGamePage(fixture(page))).toBe(page);
    expect(miniGamePage(fixture("board-1"))).toBe("playing");
  });
});

describe("findScreen", () => {
  it("finds the Fluffy Ranch icon on Home, and closes a popup first", () => {
    expect(findScreen(fixture("app-home"))?.screen).toBe("ranch");
    expect(findScreen(fixture("app-popup"))?.screen).toBe("close");
  });
});

describe("targetReached", () => {
  it("is true from the target on, but not for a misread score or without a target", () => {
    expect(targetReached(56_000, 55_990, 55_900)).toBe(false);
    expect(targetReached(56_000, 56_010, 55_900)).toBe(true);
    expect(targetReached(56_000, 58_000, 57_950)).toBe(true);
    expect(targetReached(56_000, 80_500, 20_500)).toBe(false);
    expect(targetReached(0, 58_000, 57_950)).toBe(false);
  });
});
