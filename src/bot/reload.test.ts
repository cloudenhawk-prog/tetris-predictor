import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { newId, type Block } from "@/domain/puzzle/engine";
import { decodePng } from "@/bot/frame";
import { PLANNED_REDRAWS as PLANNED, restartsAllowed, HOPELESS, bellRow, chanceNewRowHelps, chanceToAvoidDeadlock, isDeadlock, restartNow, restartsNeeded, shouldRestart, targetReached } from "@/bot/reload";
import { classifyPage } from "@/bot/vision";
import type { Device } from "@/bot/device";
import { createRng, generateRow } from "@/domain/puzzle/row-generator";
import { NeuralBoardValueModel } from "@/infrastructure/puzzle/value-network/neural-board-value-model";
import { findScreen, miniGamePage, restartGame } from "@/bot/restart";

const fixture = (name: string) => decodePng(readFileSync(join(__dirname, "fixtures", `${name}.png`)));
const block = (row: number, col: number, w: number): Block => ({ id: newId(), row, col, w });

describe("shouldRestart", () => {
  const rules = { bellWorth: 10, recent: 0, chance: 0.5, bellAllowed: true };
  it("prefers restarts and uses a bell only when they would take too long", () => {
    expect(shouldRestart(rules)).toBe(true);
    expect(shouldRestart({ ...rules, chance: 0.08 })).toBe(false);
    // A board that keeps needing restarts.
    expect(shouldRestart({ ...rules, recent: 8 })).toBe(true);
    expect(shouldRestart({ ...rules, recent: 9 })).toBe(false);
  });

  it("has no limit without a bell, unless no row helps", () => {
    expect(shouldRestart({ ...rules, bellAllowed: false, recent: 500, chance: 0.05 })).toBe(true);
    expect(shouldRestart({ ...rules, bellAllowed: false, chance: 0 })).toBe(false);
    expect(shouldRestart({ ...rules, bellAllowed: false, bellWorth: 0 })).toBe(false);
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

describe("isDeadlock", () => {
  const parse = (rows: string[]): Block[] => rows.flatMap((line, i) => [...line.matchAll(/([a-z])\1*/g)].map((m) => block(10 - rows.length + i, m.index, m[0].length)));

  it("knows the board that lost Beta's game, a turn before it was lost", () => {
    // Turn 622: a 1-wide block in the second row, and still no Next Row could save it.
    const lost = parse(["aaaa....", "bbb..ccc", ".ddd.eee", "fffggg..", "hh.iijjj", "kkk.llll", "mmm..nnn", "oppqqqq.", "rrrssss."]);
    expect(isDeadlock(lost, 622, 1)).toBe(true);
    // Turn 621, with another row there was still a way out.
    const before = parse(["aaaa....", "bbb.....", "ccc.....", ".ddd.eee", "fffggg..", "hh.iijjj", "kkk.llll", "mmm..nnn", "oppqqqq."]);
    expect(isDeadlock(before, 621, 1)).toBe(false);
    expect(chanceToAvoidDeadlock(before, 621, 1)).toBeGreaterThan(0);
    // So that is the turn to restart, not the next one.
    expect(restartsNeeded(lost, 622, 1)).toBe(HOPELESS);
    expect(restartNow(before, 621, HOPELESS, 1).restart).toBe(true);
    expect(restartNow(before, 621, 0, 1, 10).restart).toBe(false);
  }, 30_000);

  it("isn't about small blocks at the bottom", () => {
    expect(isDeadlock([block(9, 0, 4), block(9, 4, 3)], 300, 1)).toBe(false);
  });
});

describe("bellRow", () => {
  it("tells good rows from bad ones on Recoil's stuck board of turn 647", () => {
    const model = NeuralBoardValueModel.fromFile(JSON.parse(readFileSync("src/infrastructure/puzzle/value-network/weights.json", "utf8")));
    const rows = ["aaaa.bbb", "ccc.ddd.", "eeefff..", "ggg.hhh.", "iii.jjjj", "kkkllll.", "mmm.nnnn", "oooo.ppp", ".qqrrrr."];
    const board = rows.flatMap((line, r) => [...line.matchAll(/([a-z])\1*/g)].map((m) => block(r + 1, m.index, m[0].length)));
    const row = (...cells: Array<[col: number, w: number]>) => cells.map(([col, w]) => ({ id: newId(), col, w }));
    const [bad, good] = [row([1, 3], [4, 4]), row([2, 3], [5, 3])].map((next) => bellRow(board, next, 647, model, 1, 48)) as [ReturnType<typeof bellRow>, ReturnType<typeof bellRow>];
    expect(good.value - bad.value).toBeGreaterThan(3);
    expect(bad.better).toBeGreaterThanOrEqual(0.6);
    expect(good.better).toBeLessThan(0.3);
  }, 30_000);
});

describe("restartGame", () => {
  it("gives up soon when the game closes itself while loading", async () => {
    vi.useFakeTimers();
    try {
      const launcher = { width: 1080, height: 1920, data: new Uint8Array(1080 * 1920 * 4) };
      const device = { stopApp: async () => {}, startApp: async () => {}, screenshot: async () => launcher, isInFront: async () => false };
      const started = Date.now();
      const failed = restartGame(device as unknown as Device, false, () => {}).catch((error: Error) => error.message);
      await vi.advanceTimersByTimeAsync(40_000);
      expect(await Promise.race([failed, "still waiting"])).toContain("closed itself while loading");
      expect(Date.now() - started).toBeLessThan(60_000);
    } finally {
      vi.useRealTimers();
    }
  }, 60_000);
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

describe("restarts allowed on a board", () => {
  const now = { possible: true, bellWorth: 10, targetReached: false, afterTarget: 2, tried: 0 };
  it("no limit before the target score, two per board after it", () => {
    expect(restartsAllowed({ ...now, tried: 50 })).toBe(PLANNED);
    expect([0, 1, 2, 3].map((tried) => restartsAllowed({ ...now, targetReached: true, tried }))).toEqual([2, 1, 0, 0]);
    expect(restartsAllowed({ ...now, targetReached: true, afterTarget: 0 })).toBe(0);
  });
  it("never in Trial Mode or when restarts are off", () => {
    expect(restartsAllowed({ ...now, possible: false })).toBe(0);
    expect(restartsAllowed({ ...now, bellWorth: 0 })).toBe(0);
  });
});
