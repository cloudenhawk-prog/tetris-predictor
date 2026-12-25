import { type Block, type RowCell, legalMoves, resolvePlayerMove } from "@/domain/puzzle/engine";
import { createRng, generateRow } from "@/domain/puzzle/row-generator";
import type { BoardValueModel } from "@/application/puzzle/contracts/move-analysis";
import { searchMovesFor } from "@/application/puzzle/planning/move-search";

/**
 * Reopening the game gives a new Next Row on the same board (docs/game-findings.md). It takes
 * about two minutes, so it's only for boards where no move survives the row that's coming.
 */

/** As a number of restarts: no limit. */
export const UNLIMITED = -1;
/** With a bell to fall back on, a restart must help at least this often to be worth its time. */
export const MIN_HELP = 0.1;
/** Without one it's a restart or a lost game: only not when a new row (nearly) never helps. */
export const MIN_HELP_NO_BELL = 0.01;

export interface RestartRules {
  /** Restarts to try on a lost board before a Little Bell. */
  first: number;
  /** More restarts when no bell may be used (`UNLIMITED`: until a row fits). */
  after: number;
}

/** Whether to restart (again) on a board that no move survives; otherwise it's the bell's turn, or over. */
export function shouldRestart({ first, after }: RestartRules, tried: number, bellAllowed: boolean, chance: number): boolean {
  const limit = bellAllowed ? first : after === UNLIMITED ? Infinity : first + after;
  return tried < limit && chance >= (bellAllowed ? MIN_HELP : MIN_HELP_NO_BELL);
}

/** Share of random Next Rows for this turn that at least one move survives. */
export function chanceNewRowHelps(blocks: Block[], turn: number, seed: number, rows = 200): number {
  const rng = createRng(seed);
  const moves = legalMoves(blocks);
  let survivable = 0;
  for (let i = 0; i < rows; i++) {
    const row = generateRow(rng, turn, undefined, false);
    if (moves.some((move) => !resolvePlayerMove(blocks, move, row, () => row).lost)) survivable++;
  }
  return survivable / rows;
}

/**
 * Whether the target score is reached (0 = no target): from then on no bell or restart is spent.
 * A jump of thousands in one turn is a misread score, which must not switch them off.
 */
export function targetReached(target: number, score: number | null, previous: number | null): boolean {
  return target > 0 && score !== null && score >= target && previous !== null && previous >= target - 2000;
}

/**
 * A deadlock: a board that isn't lost yet, but that no Next Row can save any more. It can only be
 * avoided a turn earlier, so the bot never moves into one while another move or row avoids it.
 * Checked by trying every move against many rows, not by a rule about block sizes: a clear of an
 * older row, or a block falling through a gap, can save a board without small blocks at the bottom.
 */
export const isDeadlock = (blocks: Block[], turn: number, seed: number): boolean => chanceNewRowHelps(blocks, turn, seed) === 0;

/** Share of random Next Rows with a move that survives and doesn't end in a deadlock. */
export function chanceToAvoidDeadlock(blocks: Block[], turn: number, seed: number, rows = 40): number {
  const rng = createRng(seed);
  const moves = legalMoves(blocks);
  let safe = 0;
  for (let i = 0; i < rows; i++) {
    const row = generateRow(rng, turn, undefined, false);
    const found = moves.some((move) => {
      const result = resolvePlayerMove(blocks, move, row, () => row);
      return !result.lost && chanceNewRowHelps(result.blocks, turn + 1, seed + i, 25) > 0;
    });
    if (found) safe++;
  }
  return safe / rows;
}

/** Restarts the planning counts on per lost board: enough to stand for "no limit", and quick to simulate. */
export const PLANNED_REDRAWS = 8;
/** Share of a move's futures that are lost from which another Next Row is worth a look. */
export const RISKY = 0.2;
/** Most restarts on one board that isn't lost yet. */
export const MAX_EARLY_RESTARTS = 10;

/** Share of new Next Rows that must be clearly safer for a restart on a board that isn't lost yet. */
export const MIN_SAFER = 0.3;

/**
 * Whether another Next Row is likely to be clearly better, on a board that isn't lost yet but
 * where the best move often loses. Restarting can't change the board, so it has to come while
 * some row can still save it. The row on screen and the random ones get the same search:
 * looking further ahead always finds more losses. `share`: random rows that halve the risk.
 */
export function newRowSafety(
  blocks: Block[],
  next: RowCell[],
  turn: number,
  model: BoardValueModel,
  seed: number,
  { bells, redraws, depth }: { bells: boolean; redraws: number; depth: number },
  rows = 10,
): { risk: number; share: number } {
  const rng = createRng(seed);
  const riskOf = (row: RowCell[], rounds: number) => {
    const [best] = searchMovesFor(rounds, blocks, row, turn, model, seed, { candidates: 3, depth, rescueSplits: bells, redraws, searchAlone: true });
    return !best || best.result.lost ? 1 : best.losses / Math.max(1, best.samples);
  };
  const risk = riskOf(next, 40);
  if (risk < RISKY / 2) return { risk, share: 0 };
  let safer = 0;
  for (let i = 0; i < rows; i++) if (riskOf(generateRow(rng, turn, undefined, false), 20) <= risk / 2) safer++;
  return { risk, share: safer / rows };
}
