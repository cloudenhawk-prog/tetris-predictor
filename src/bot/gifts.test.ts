import { describe, expect, it } from "vitest";
import { type Block, type Move, type RowCell, legalMoves, playTurn, resolvePlayerMove } from "@/domain/puzzle/engine";
import type { SearchedMove } from "@/application/puzzle/planning/move-search";
import { breaksGift, doomedGift, equallySafeGift, giftBlocks, giftMove, isLost, lastGift } from "@/bot/gifts";

const block = (id: number, row: number, col: number, w: number): Block => ({ id, row, col, w });
const next: RowCell[] = [{ id: 90, col: 0, w: 3 }, { id: 91, col: 4, w: 3 }];

/** Bottom row full but for column 8; the 1-wide block on top fills it when it slides there. */
const clearing = [block(1, 9, 0, 4), block(2, 9, 4, 3), block(3, 8, 0, 1), block(4, 8, 2, 3)];
const fill: Move = { blockId: 3, delta: 7 };

/** Ten rows high, with one gap a row that nothing fits in: lost whatever is played. */
const tower = (): Block[] => Array.from({ length: 10 }, (_, row) => [block(10 + row, row, 0, 4), block(30 + row, row, 4, 3)]).flat();

const searched = (blocks: Block[], move: Move, value: number, losses = 0, samples = 100): SearchedMove => ({
  move, value, baseValue: value, samples, losses, rescues: 0, result: resolvePlayerMove(blocks, move, next, () => next),
});

describe("gift boxes", () => {
  it("finds the block under a gift, on any of its cells", () => {
    expect(giftBlocks(clearing, [[9, 6]]).map((b) => b.id)).toEqual([2]);
    expect(giftBlocks(clearing, [[8, 1]])).toEqual([]);
  });

  it("knows which moves break one, before or after the Next Row", () => {
    expect(breaksGift(clearing, fill, next, [clearing[1]!])).toBe(2);
    expect(breaksGift(clearing, fill, next, [clearing[3]!])).toBe(0);
    expect(breaksGift(clearing, { blockId: 3, delta: 1 }, next, [clearing[1]!])).toBe(0);
  });

  it("doesn't count a block pushed off the top as broken", () => {
    const blocks = tower();
    const top = blocks.filter((b) => b.row === 0);
    for (const move of legalMoves(blocks)) expect(breaksGift(blocks, move, next, top)).toBe(0);
    expect(isLost(blocks, [next])).toBe(true);
    expect(lastGift(blocks, next, top)).toBeNull();
  });

  it("takes the gift on a lost board", () => {
    // Rows 0-8 lost to the push; the bottom row can still be cleared with the 1-wide block above it.
    const blocks = [...Array.from({ length: 9 }, (_, row) => [block(10 + row, row, 0, 3), block(30 + row, row, 3, 2)]).flat(), block(1, 9, 0, 4), block(2, 9, 4, 3), block(3, 8, 5, 1)];
    const move = lastGift(blocks, next, [blocks.find((b) => b.id === 1)!]);
    expect(move).toEqual({ blockId: 3, delta: 2 });
  });

  it("isn't lost while one move or one possible row survives", () => {
    expect(isLost(clearing, [next])).toBe(false);
    expect(legalMoves(clearing).some((m) => !playTurn(clearing, m, next).lost)).toBe(true);
    expect(isLost(clearing, [])).toBe(false);
  });

  it("prefers a gift only between moves that are about equally safe", () => {
    const gifts = [clearing[1]!];
    const best = searched(clearing, { blockId: 3, delta: 1 }, 30, 5);
    const pick = (value: number, losses: number, samples = 100) => equallySafeGift(clearing, next, best, [best, searched(clearing, fill, value, losses, samples)], gifts);
    expect(pick(29, 5)?.move).toEqual(fill);
    expect(pick(29, 6)).toBeNull(); // loses more often
    expect(pick(27, 5)).toBeNull(); // clearly worth less
    expect(pick(29, 0, 5)).toBeNull(); // hardly searched
    expect(equallySafeGift(clearing, next, best, [best, searched(clearing, fill, 30)], [])).toBeNull();
  });

  it("puts gifts first as much as the setting says", () => {
    const gifts = [clearing[1]!];
    const pick = (mode: Parameters<typeof giftMove>[0], bestLosses: number, value: number, losses: number, doomed = false) => {
      const best = searched(clearing, { blockId: 3, delta: 1 }, 30, bestLosses);
      return giftMove(mode, clearing, next, best, [best, searched(clearing, fill, value, losses)], gifts, () => doomed)?.move ?? null;
    };
    // A clearly less safe gift, while the round goes well.
    expect((["never", "safe", "risky", "always"] as const).map((mode) => pick(mode, 0, 20, 10))).toEqual([null, null, null, fill]);
    // The same when close to losing.
    expect((["never", "safe", "risky", "always"] as const).map((mode) => pick(mode, 15, 20, 30))).toEqual([null, null, fill, fill]);
    // Equally safe.
    expect((["never", "safe", "risky", "always"] as const).map((mode) => pick(mode, 0, 30, 0))).toEqual([null, fill, fill, fill]);
    // Not into a board nothing can save.
    expect(pick("always", 0, 20, 10, true)).toBeNull();
  });

  it("takes a gift when no surviving move can save the board, but not while one can", () => {
    const ranking = [searched(clearing, { blockId: 3, delta: 1 }, -90, 100), searched(clearing, fill, -120, 100)];
    expect(doomedGift(clearing, next, ranking, [clearing[1]!], () => true)?.move).toEqual(fill);
    expect(doomedGift(clearing, next, ranking, [clearing[1]!], (m) => m !== ranking[0])).toBeNull();
  });
});
