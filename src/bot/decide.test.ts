import { describe, expect, test } from "vitest";
import type { BoardValueModel } from "@/application/puzzle/contracts/move-analysis";
import { type Block, ROWS, reserveIds, settle, splitBlock } from "@/domain/puzzle/engine";
import { planMoves } from "@/application/puzzle/planning/move-planner";
import { decide } from "@/bot/decide";

reserveIds(1000);
const lowStack: BoardValueModel = { evaluate: (blocks) => Math.min(...blocks.map((b) => b.row), ROWS) };
const B = ROWS - 1;

describe("decide", () => {
  test("picks a surviving move on an ordinary board", () => {
    const board: Block[] = [
      { id: 1, row: B, col: 0, w: 2 },
      { id: 2, row: B, col: 4, w: 3 },
    ];
    const decision = decide(board, [{ id: 10, col: 2, w: 2 }], 0, lowStack, { thinkMs: 0, seed: 1 });
    expect(decision.kind).toBe("move");
    if (decision.kind !== "move") return;
    expect(decision.move.result.lost).toBe(false);
    expect(board).toContainEqual(decision.block);
    expect(decision.move.move.delta).not.toBe(0);
  });

  // The doomed late-game board from split-search.test.ts: every move tops out, a split saves it.
  const doomedBoard: Block[] = [
    [9, 0, 3], [9, 4, 1], [9, 5, 3], [8, 0, 4], [8, 5, 1], [8, 7, 1], [7, 3, 1], [7, 0, 2], [7, 2, 1],
    [7, 4, 3], [6, 0, 3], [6, 5, 3], [6, 4, 1], [5, 1, 3], [5, 6, 1], [5, 7, 1], [4, 2, 3], [4, 5, 3],
    [3, 0, 3], [3, 3, 1], [3, 5, 2], [2, 1, 3], [2, 4, 4], [1, 0, 4], [1, 4, 2], [1, 6, 1],
  ].map(([row, col, w], i) => ({ id: 200 + i, row: row!, col: col!, w: w! }));
  const row = [{ id: 300, col: 1, w: 2 }, { id: 301, col: 4, w: 3 }, { id: 302, col: 7, w: 1 }];

  test("asks for the split (and names a block that really saves it) when no plain move survives", () => {
    expect(planMoves(doomedBoard, row, 300, lowStack, 1).every((m) => m.result.lost)).toBe(true);
    const decision = decide(doomedBoard, row, 300, lowStack, { thinkMs: 0, seed: 1 });
    expect(decision.kind).toBe("split");
    if (decision.kind !== "split") return;
    expect(decision.block.w).toBeGreaterThan(1);
    const afterSplit = settle(splitBlock(doomedBoard, decision.block.id)).blocks;
    expect(planMoves(afterSplit, row, 300, lowStack, 1).some((m) => !m.result.lost)).toBe(true);
  });

  test("reports a lost game when not even a split helps", () => {
    // Full to the top except one gap, and the incoming row pushes everything out.
    const full: Block[] = Array.from({ length: ROWS - 1 }, (_, r) => [
      { id: 500 + r * 2, row: r + 1, col: 0, w: 1 },
      { id: 501 + r * 2, row: r + 1, col: 2, w: 1 },
    ]).flat();
    const decision = decide(full, [{ id: 600, col: 0, w: 1 }, { id: 601, col: 2, w: 1 }], 300, lowStack, { thinkMs: 0, seed: 1 });
    expect(decision.kind).toBe("lost");
  });
});
