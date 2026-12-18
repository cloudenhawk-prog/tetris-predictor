import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Block, RowCell } from "@/domain/puzzle/engine";
import { BotRecording, revealBombs } from "@/bot/recording";
import type { RecordingSession } from "@/features/puzzle/recording/game-recording";

const block = (id: number, row: number, col: number, w: number, bomb = false): Block => ({ id, row, col, w, bomb });

describe("bot recording", () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  it("takes bombs in the pushed row from the board read after the push", () => {
    const next: RowCell[] = [{ id: 10, col: 0, w: 2 }, { id: 11, col: 4, w: 1 }];
    const after = [block(1, 9, 0, 2), block(2, 9, 4, 1, true), block(3, 8, 4, 1, true)];
    expect(revealBombs(next, after)).toEqual([{ id: 10, col: 0, w: 2 }, { id: 11, col: 4, w: 1, bomb: true }]);
  });

  it("writes turns with simulated clears, the score and the stop reason", () => {
    const dir = mkdtempSync(join(tmpdir(), "bot-rec-"));
    dirs.push(dir);
    const rec = new BotRecording(dir, true, 0, 0);
    const board = [block(1, 9, 0, 4), block(2, 9, 4, 3), block(3, 8, 0, 1)];
    const next: RowCell[] = [{ id: 10, col: 0, w: 4 }, { id: 11, col: 4, w: 4 }];
    const boardAfter = [block(1, 8, 0, 4), block(2, 8, 4, 3), block(3, 7, 1, 1)];
    // The pushed row is full, so it's cleared and blocks drop back.
    rec.addTurn({ turn: 0, board, block: board[2]!, move: { blockId: 3, delta: 1 }, next, boardAfter, scoreAfter: 30, refillPushes: 0 });
    rec.stop("Left the mini game board");
    const saved = JSON.parse(readFileSync(rec.path, "utf8")) as RecordingSession;
    expect(saved.source).toBe("bot");
    expect(saved.trialMode).toBe(true);
    expect(saved.turns).toHaveLength(1);
    const turn = saved.turns[0]!;
    expect(turn.move).toEqual({ row: 8, fromCol: 0, toCol: 1, w: 1, bomb: false });
    expect(turn.moveSource).toBe("bot");
    expect(turn.rowsDestroyed).toBe(1);
    expect(turn.clears[0]).toMatchObject({ rows: 1, stage: "push" });
    expect(turn.scoreAfter).toBe(30);
    expect(turn.lost).toBe(false);
    expect(saved.events.at(-1)).toMatchObject({ type: "stopped", reason: "Left the mini game board" });
    expect(saved.endedAt).toBeDefined();
  });
});
