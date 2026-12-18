import { describe, expect, it } from "vitest";
import type { Block, RowCell } from "@/domain/puzzle/engine";
import { previewFrames } from "@/bot/preview";

const block = (id: number, row: number, col: number, w: number): Block => ({ id, row, col, w });

describe("move preview frames", () => {
  it("plays the slide, the clear, and the push with ids kept", () => {
    // Row 9 is full but for col 7; sliding the lone block on row 8 there completes it.
    const board = [block(1, 9, 0, 4), block(2, 9, 4, 3), block(3, 8, 6, 1)];
    const next: RowCell[] = [{ id: 10, col: 0, w: 2 }];
    const frames = previewFrames(board, { blockId: 3, delta: 1 }, next);
    expect(frames[0]!.blocks).toHaveLength(3);
    expect(frames[1]!.blocks.find((b) => b[4] === 3)).toEqual([8, 7, 1, 0, 3]); // slid
    expect(frames[2]!.blocks.find((b) => b[4] === 3)).toEqual([9, 7, 1, 0, 3]); // fell
    expect(frames[3]!.clearing?.sort()).toEqual([1, 2, 3]); // row 9 flashes
    expect(frames[4]!.blocks).toHaveLength(0); // cleared
    expect(frames[5]!.blocks).toEqual([[9, 0, 2, 0, 10]]); // the Next Row pushed in
  });
});
