import type { Block, RowCell } from "@/domain/puzzle/engine";
import { type ClearStep, type WidthCounts, emptyWidthCounts } from "@/domain/puzzle/clear-summary";

/**
 * Data recorded while using the tool on a real game, to compare the real game's
 * rows (and bombs) with the generator the model is trained on.
 *
 * Boards are compact tuples: a block is `[row, col, width, bomb]` (row 0 is the
 * top, bomb is 0/1) and a Next Row cell is `[col, width, bomb]`.
 */
export const RECORDING_VERSION = 2;

export type RecordedBlock = [row: number, col: number, w: number, bomb: 0 | 1];
export type RecordedCell = [col: number, w: number, bomb: 0 | 1];

export interface RecordedMove {
  row: number;
  fromCol: number;
  toCol: number;
  w: number;
  bomb: boolean;
}

export interface RecordedTurn {
  /** Position in this session (0, 1, 2…), so gaps and reorderings are detectable. */
  index: number;
  /** Round number ("Turns survived") before this row was pushed. */
  turn: number;
  at: string;
  /** "player": a block was slid; "forced": a refill push with no move required. */
  kind: "player" | "forced";
  /** Decision-point board as entered, before the move (after any manual corrections). */
  board: RecordedBlock[];
  /**
   * True when `board` differs from the previous turn's `boardAfter` (the board was corrected by hand).
   * Splits are not edits: the board is compared with the last split's `boardAfter` instead.
   */
  boardEdited: boolean;
  /** Split power-ups used before this turn's move (see the "block-split" events). Absent when none. */
  splits?: number;
  move: RecordedMove | null;
  /** How the move was made: by hand, with "Apply & advance" on a ranked move, or by the BlueStacks bot. */
  moveSource: "manual" | "applied" | "none" | "bot";
  /** 1-based rank of the played move in the analysis shown at the time, if any. */
  analysisRank?: number;
  /** The analysis' top move at the time, if one was computed. */
  analysisTop?: RecordedMove;
  /** The Next Row that was pushed, bombs included. */
  nextRow: RecordedCell[];
  /** True if the Next Row came from "Random" (not from the real game). */
  nextRowRandomized: boolean;
  /** Each clear in order: first those caused by the move, then those after the push. */
  clears: Array<ClearStep & { stage: "move" | "push" }>;
  /** Rows destroyed this turn (the combo size, including cascades). */
  rowsDestroyed: number;
  /** Blocks destroyed this turn by width (1–4). */
  blocksDestroyed: WidthCounts;
  boardAfter: RecordedBlock[];
  /** The bot's search of the played move: its value and how many simulated futures lost. */
  search?: { value: number; samples: number; losses: number };
  /**
   * True when `boardAfter` (and the clears) are the engine's prediction rather than
   * what was seen: the bot's last turn when the game ended before the board could be read.
   */
  boardAfterPredicted?: boolean;
  /**
   * Bot recordings: refill rows the game pushed by itself right after this move (the
   * board was nearly empty). They aren't in `nextRow` or `clears`, but are in `boardAfter`,
   * and `turn` of the next recorded turn is higher by this much.
   */
  refillPushes?: number;
  /**
   * Bot recordings: `boardAfter` (as read) isn't what the engine gets from `board`,
   * `move` and `nextRow`, e.g. a bomb in the pushed row went off before it could be
   * seen, or a misread. `clears` are then the engine's guess, not what happened.
   */
  unexplained?: boolean;
  /**
   * Bot recordings: Little Bells left after this turn, from the game's counter. It goes up
   * when the game gives a free one. Absent when it couldn't be read.
   */
  bellsAfter?: number;
  /** Bot recordings: cells [row, col] of `boardAfter` that showed a gift box. Absent when none. */
  gifts?: Array<[row: number, col: number]>;
  lost: boolean;
  /** The "Rows destroyed" counter after this turn (resets on reload unless re-entered). */
  rowsDestroyedCounter: number;
  /**
   * The game's score after this turn: the Score counter when the row was pushed
   * (enter it before pushing), or null while score tracking is off. Hand-entered,
   * so it can be stale; see `scoreGains` for the per-turn points and which to trust.
   */
  scoreAfter: number | null;
}

/** One run of the game on the bot's device: `pid` changes when the game restarts, `boot` when the whole instance does. */
export interface GameRun {
  pid: string;
  boot: string;
}

export type RecordingEvent = { at: string } & (
  | { type: "started"; turn: number; rowsDestroyed: number; score: number | null }
  | { type: "page-loaded" }
  /** The bot continued this recording after stopping mid-game (`npm run bot -- --resume`), at `turn`. */
  | { type: "resumed"; turn: number }
  /**
   * The bot didn't play for `ms`, up to this event, before the move of `turn`. null: not known.
   * `after`: paused in the panel, the bot stopped, it was cut off (it may have missed a turn), or a problem.
   * `restarted`: what restarted meanwhile. What the player did in the game can't be seen.
   */
  | {
      type: "pause";
      turn: number;
      ms: number;
      after: "panel" | "stop" | "cut-off" | "problem";
      restarted: "nothing" | "game" | "instance" | null;
      boardChanged: boolean | null;
      nextRowChanged: boolean | null;
    }
  /** The bot reopened the game before `turn` to replace its Next Row (`from`) with a new one (`to`). */
  | { type: "reload"; turn: number; from: RecordedCell[]; to: RecordedCell[] }
  /** The value network the bot plays with from `turn` on (file name and a hash of its weights). */
  | { type: "model"; turn: number; file: string; id: string }
  | { type: "turn-set"; from: number; to: number }
  | { type: "rows-destroyed-set"; from: number; to: number }
  | { type: "board-cleared" }
  /** Recording ended; the bot says why (game over, split needed, ...). */
  | { type: "stopped"; reason?: string }
  /** The Score counter was edited (logged when the field loses focus), after `turnsRecorded` turns. */
  | { type: "score-set"; from: number; to: number; turnsRecorded: number }
  | { type: "score-tracking"; enabled: boolean; score: number }
  /**
   * The split power-up turned `block` into 1-wide blocks before the move of the
   * next recorded turn (`turnsRecorded` turns so far); the board then settled
   * through `clears` (not a turn) into `boardAfter`.
   */
  | {
      type: "block-split";
      turn: number;
      turnsRecorded: number;
      block: RecordedBlock;
      source: "manual" | "advised";
      clears: ClearStep[];
      boardAfter: RecordedBlock[];
      rowsDestroyedCounter: number;
    }
);

/**
 * One recording, from pressing Record to pressing Stop. It survives page
 * reloads: a reload appends a "page-loaded" event and keeps recording into the
 * same session, so a game is not split when the tool has to be reset.
 */
export interface RecordingSession {
  version: typeof RECORDING_VERSION;
  id: string;
  /** Who recorded it: the workbench (by hand, the default) or the BlueStacks bot (`npm run bot`). */
  source?: "workbench" | "bot";
  /** Bot recordings: whether it was a Trial Mode game (null when the bot joined a game already running). */
  trialMode?: boolean | null;
  /** Bot recordings: the ADB device played on (e.g. 127.0.0.1:5595), so --resume picks the right game. */
  device?: string;
  /** Bot recordings: the game's run when it was last checked, to see after a pause whether it restarted. */
  gameRun?: GameRun;
  /** Bot recordings: the Next Row after the last recorded turn. */
  upcomingRow?: RecordedCell[];
  startedAt: string;
  updatedAt: string;
  endedAt?: string;
  turns: RecordedTurn[];
  events: RecordingEvent[];
}

export const toRecordedBlocks = (blocks: Block[]): RecordedBlock[] =>
  [...blocks]
    .sort((a, b) => a.row - b.row || a.col - b.col)
    .map((b) => [b.row, b.col, b.w, b.bomb ? 1 : 0]);

export const toRecordedCells = (row: RowCell[]): RecordedCell[] =>
  [...row].sort((a, b) => a.col - b.col).map((c) => [c.col, c.w, c.bomb ? 1 : 0]);

export const sameRecordedBoard = (a: RecordedBlock[], b: RecordedBlock[]): boolean =>
  a.length === b.length && a.every((block, i) => block.join() === b[i]?.join());

export function newSessionId(now = new Date()): string {
  const stamp = now.toISOString().replace(/[:.]/g, "-").replace(/-\d{3}Z$/, "Z");
  return `${stamp}-${Math.random().toString(36).slice(2, 6)}`;
}

export function sumWidthCounts(steps: ClearStep[]): WidthCounts {
  const total = emptyWidthCounts();
  for (const step of steps) step.destroyedByWidth.forEach((n, i) => (total[i] = (total[i] ?? 0) + n));
  return total;
}

/**
 * Points scored on one turn, judged with what we know of the game: points come
 * only from destroyed rows, and destroying rows always scores.
 *
 * - "ok": `gained` is trustworthy (0 when no rows were destroyed).
 * - "missing": rows were destroyed but the score didn't change, so it wasn't updated.
 * - "catch-up": the first change after a missing update; `gained` lumps several turns.
 * - "inconsistent": the score changed without destroyed rows, or went down.
 * - "gap": turns are missing before this one (reload, re-entered round).
 * - "untracked": no score on this turn or the one before.
 */
export type ScoreGain =
  | { status: "ok" | "catch-up" | "inconsistent"; gained: number }
  | { status: "missing" | "gap" | "untracked" };

export function scoreGains(turns: RecordedTurn[], startScore: number | null = null): ScoreGain[] {
  let pending = false; // destroyed rows whose points haven't shown up in the score yet
  return turns.map((turn, i) => {
    const before = i === 0 ? startScore : (turns[i - 1]?.scoreAfter ?? null);
    const previousTurn = turns[i - 1];
    if (previousTurn && turn.turn !== previousTurn.turn + 1 + (previousTurn.refillPushes ?? 0)) {
      pending = false;
      return { status: "gap" };
    }
    if (turn.scoreAfter === null || before === null) {
      pending = false;
      return { status: "untracked" };
    }
    const gained = turn.scoreAfter - before;
    if (gained === 0) {
      if (turn.rowsDestroyed === 0) return { status: "ok", gained };
      pending = true;
      return { status: "missing" };
    }
    const status = pending ? "catch-up" : gained < 0 || turn.rowsDestroyed === 0 ? "inconsistent" : "ok";
    pending = false;
    return { status, gained };
  });
}
