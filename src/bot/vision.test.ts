import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { darkest, decodePng, encodePng } from "@/bot/frame";
import { isDog } from "@/bot/bombs";
import { classifyPage, isBellPrompt, isGameOver, isTrialTicked, playAreaDiff, readBoard, readNextRow, readNextRowFrom } from "@/bot/vision";

const fixture = (name: string) => decodePng(readFileSync(join(__dirname, "fixtures", `${name}.png`)));
const layout = (blocks: { row: number; col: number; w: number }[]) =>
  blocks.map(({ row, col, w }) => [row, col, w]).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
const cells = (row: { col: number; w: number }[]) => row.map(({ col, w }) => [col, w]);

describe("pages", () => {
  it.each([
    ["start", "start"],
    ["trial-notice", "trial-notice"],
    ["herd", "herd"],
    ["board-1", "playing"],
    ["board-2", "playing"],
    ["board-danger", "playing"],
    ["info", "info"],
    ["app-home", "unknown"],
    ["app-popup", "unknown"],
  ])("%s is %s", (name, page) => {
    expect(classifyPage(fixture(name))).toBe(page);
  });

  it("tells a lost round from a crash or a popup", () => {
    for (const name of ["game-over", "lost-notice"]) expect(isGameOver(fixture(name)), name).toBe(true);
    for (const name of ["start", "trial-notice", "herd", "board-1", "board-danger", "bell-prompt", "info", "app-home", "app-popup"]) {
      expect(isGameOver(fixture(name)), name).toBe(false);
    }
  });

  it("sees the Little Bell's prompt, and nothing else as one", () => {
    expect(isBellPrompt(fixture("bell-prompt"))).toBe(true);
    for (const name of ["start", "trial-notice", "herd", "board-1", "board-2", "board-danger", "info", "app-home", "app-popup"]) {
      expect(isBellPrompt(fixture(name)), name).toBe(false);
    }
  });

  it("sees Trial Mode ticked", () => {
    expect(isTrialTicked(fixture("start"))).toBe(true);
  });
});

describe("board", () => {
  it("reads blocks and their widths", () => {
    const { blocks, warnings } = readBoard(fixture("board-1"));
    expect(warnings).toEqual([]);
    expect(layout(blocks)).toEqual([
      [8, 2, 1],
      [8, 3, 2],
      [8, 5, 3],
      [9, 0, 1],
      [9, 1, 2],
      [9, 4, 4],
    ]);
  });

  it("reads the board after a move and a pushed row", () => {
    const { blocks } = readBoard(fixture("board-2"));
    expect(layout(blocks)).toEqual([
      [7, 0, 1],
      [7, 3, 2],
      [7, 5, 3],
      [8, 0, 1],
      [8, 1, 2],
      [8, 4, 4],
      [9, 0, 2],
      [9, 3, 2],
      [9, 5, 1],
      [9, 6, 1],
    ]);
  });

  it("reads the next row, splitting touching segments", () => {
    expect(cells(readNextRow(fixture("board-1")))).toEqual([
      [0, 2],
      [3, 2],
      [5, 1],
      [6, 1],
    ]);
    expect(cells(readNextRow(fixture("board-2")))).toEqual([
      [1, 1],
      [2, 3],
      [5, 2],
      [7, 1],
    ]);
  });

  it("reads through the hint hand with the darkest of two screenshots", () => {
    const clean = fixture("board-1");
    // A translucent white blob (like the hint hand) over the 4-wide block's right end.
    const covered = { ...clean, data: Uint8Array.from(clean.data) };
    for (let y = 1560; y < 1680; y++) {
      for (let x = 880; x < 1040; x++) {
        const i = (y * covered.width + x) * 4;
        for (let ch = 0; ch < 3; ch++) covered.data[i + ch] = Math.round(covered.data[i + ch]! * 0.3 + 255 * 0.7);
      }
    }
    expect(layout(readBoard(covered).blocks)).not.toEqual(layout(readBoard(clean).blocks));
    expect(layout(readBoard(darkest(covered, clean)).blocks)).toEqual(layout(readBoard(clean).blocks));
  });

  it("tells changed boards from identical ones", () => {
    const a = fixture("board-1");
    expect(playAreaDiff(a, a)).toBe(0);
    expect(playAreaDiff(a, fixture("board-2"))).toBeGreaterThan(3);
  });

  it("ignores the board's frame, which blinks pink near game over", () => {
    const a = fixture("board-danger");
    const blinked = { ...a, data: new Uint8Array(a.data) };
    for (let y = 420; y < 1700; y++) {
      for (let x = 22; x < 1058; x++) {
        if (x >= 45 && x < 1035 && y >= 438 && y < 1675) continue;
        blinked.data.set([255, 90, 90], (y * a.width + x) * 4);
      }
    }
    expect(playAreaDiff(a, blinked)).toBe(0);
    expect(readBoard(blinked).blocks.length).toBe(readBoard(a).blocks.length);
  });
});

describe("png", () => {
  it("round-trips", () => {
    const frame = fixture("herd");
    const again = decodePng(encodePng(frame));
    expect(again.width).toBe(frame.width);
    expect(Buffer.from(again.data).equals(Buffer.from(frame.data))).toBe(true);
  });
});

describe("hint hand over the Next Row", () => {
  // The hand sweeps over the right segment (really columns 5-7) in both screenshots.
  it("flags a single covered screenshot instead of misreading it", () => {
    expect(readNextRowFrom([fixture("hand-1")]).hidden).toBe(true);
  });

  it("never misreads: the true row is among the options when the hand keeps a boundary hidden", () => {
    const reading = readNextRowFrom([fixture("hand-1"), fixture("hand-2")]);
    expect(reading.hidden).toBe(true);
    expect(reading.options.map(cells)).toContainEqual([
      [0, 3],
      [4, 3],
    ]);
  });

  it("reads the row once the hand is cleared (Information popup opened and closed)", () => {
    const reading = readNextRowFrom([fixture("hand-cleared")]);
    expect(reading.hidden).toBe(false);
    expect(cells(reading.cells)).toEqual([
      [0, 3],
      [4, 3],
    ]);
  });

  it("still counts as playing", () => {
    expect(classifyPage(fixture("hand-1"))).toBe("playing");
  });
});

describe("dogs (bombs)", () => {
  it("reads the dog's pen as one block and as a bomb, and no sheep as a bomb", () => {
    const { blocks } = readBoard(fixture("dog-1"), isDog);
    expect(blocks.filter((b) => b.bomb).map((b) => [b.row, b.col, b.w])).toEqual([[8, 6, 2]]);
    for (const name of ["board-1", "board-2", "board-danger", "hand-cleared"]) {
      expect(readBoard(fixture(name), isDog).blocks.some((b) => b.bomb)).toBe(false);
    }
  });
});
