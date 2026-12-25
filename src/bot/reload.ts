import { type Block, legalMoves, resolvePlayerMove } from "@/domain/puzzle/engine";
import { createRng, generateRow } from "@/domain/puzzle/row-generator";

/**
 * Reopening the game gives a new Next Row on the same board (docs/game-findings.md). It takes
 * about two minutes, so it's only for boards where no move survives the row that's coming.
 */

/** Points that earn one reload: a promising game gets more tries than a short one. */
export const POINTS_PER_RELOAD = 4000;
/** From here the game is close enough to 56,000 to allow twice the setting. */
export const CLOSE_TO_GOAL = 45_000;
/** Below this chance that a new row helps, reloading is a waste of time. */
export const MIN_HELP = 0.15;

/** How many reloads a game may have used in total at this score. */
export function reloadsAllowed(score: number | null, max: number): number {
  const points = score ?? 0;
  return points >= CLOSE_TO_GOAL ? 2 * max : Math.min(max, Math.floor(points / POINTS_PER_RELOAD));
}

/** Share of random Next Rows for this turn that at least one move survives. */
export function chanceNewRowHelps(blocks: Block[], turn: number, seed: number, rows = 60): number {
  const rng = createRng(seed);
  const moves = legalMoves(blocks);
  let survivable = 0;
  for (let i = 0; i < rows; i++) {
    const row = generateRow(rng, turn, undefined, false);
    if (moves.some((move) => !resolvePlayerMove(blocks, move, row, () => row).lost)) survivable++;
  }
  return survivable / rows;
}
