import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type Block, isRefillRequired, newId } from "@/domain/puzzle/engine";
import type { RecordingSession } from "@/features/puzzle/recording/game-recording";

/** A board from a real game: `[row, col, width, dog]` per block, as in the recordings. */
export interface RealBoard {
  turn: number;
  blocks: [number, number, number, number][];
}

/** Two long games no model trains on, to test on boards it can't have seen. */
export const HELD_OUT = ["2026-12-25T18-21-39Z-nc4v.json", "2026-12-25T13-53-08Z-gjal.json"];

/** Every board the bot decided on, from the recordings that are (or aren't) held out. */
export function loadRealBoards(heldOut: boolean, folder = "recordings"): RealBoard[] {
  return readdirSync(folder)
    .filter((name) => name.endsWith(".json") && HELD_OUT.includes(name) === heldOut)
    .sort()
    .flatMap((name) => {
      const session = JSON.parse(readFileSync(join(folder, name), "utf8")) as RecordingSession;
      if (session.source !== "bot") return [];
      return session.turns
        .filter((t) => t.kind === "player")
        .map((t) => ({ turn: t.turn, blocks: t.board.map(([row, col, w, dog]) => [row, col, w, dog ? 1 : 0] as RealBoard["blocks"][number]) }))
        .filter((board) => !isRefillRequired(toBlocks(board), false));
    });
}

export const toBlocks = (board: RealBoard): Block[] =>
  board.blocks.map(([row, col, w, dog]) => ({ id: newId(), row, col, w, bomb: Boolean(dog) }));
