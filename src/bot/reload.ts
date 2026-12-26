import { type Block, type RowCell, legalMoves, resolvePlayerMove } from "@/domain/puzzle/engine";
import { createRng, generateRow } from "@/domain/puzzle/row-generator";
import type { BoardValueModel } from "@/application/puzzle/contracts/move-analysis";
import { bestRescueSplit, searchMovesFor } from "@/application/puzzle/planning/move-search";

/**
 * Reopening the game gives a new Next Row on the same board (docs/game-findings.md). It takes
 * about two minutes, so it's only for boards where no move survives the row that's coming.
 */

/** Restarts a Little Bell is worth by default (about 25 minutes): bells are the last resort. */
export const BELL_WORTH = 10;
/**
 * Without a bell it's a restart or a lost game: only not when a new row (nearly) never helps. At 1% it takes about
 * 100 restarts, or 1,300 turns of work, which is what playing a new round to 56,000 costs.
 */
export const MIN_HELP_NO_BELL = 0.01;
/** Restarts of the last this many turns count towards a bell: a board that keeps needing them is a bad one. */
export const RECENT_TURNS = 10;

/**
 * Whether to restart (again) on a board that no move survives; otherwise it's the bell's turn, or over.
 * A bell is only used when restarts would cost more than it's worth: those of the last turns, plus the
 * expected number until a row fits. Without a bell there is no limit.
 */
export function shouldRestart(o: { bellWorth: number; recent: number; chance: number; bellAllowed: boolean }): boolean {
  if (o.bellWorth <= 0 || o.chance < MIN_HELP_NO_BELL) return false;
  return !o.bellAllowed || o.recent + 1 / o.chance <= o.bellWorth;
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
 * Whether the target score is reached (0 = no target): from then on no bell is spent, and few restarts.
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

/** Expected restarts of a board that (nearly) no row can save. */
export const HOPELESS = 200;

/** Restarts to expect on this board until a Next Row lets a move survive (0: any row does). */
export function restartsNeeded(blocks: Block[], turn: number, seed: number, rows = 200): number {
  const chance = chanceNewRowHelps(blocks, turn, seed, rows);
  return chance > 0 ? Math.min(HOPELESS, 1 / chance - 1) : HOPELESS;
}

/**
 * Restart now, or play on and restart next turn? Playing on is expected to take `needed` restarts next
 * turn. A restart now costs one for every row that's no better, plus what a better row still needs.
 * `better`: share of new rows with a move that at least halves `needed`. This keeps a board from ever
 * getting to where no row can save it, which takes acting a turn earlier.
 */
export function restartNow(blocks: Block[], turn: number, needed: number, seed: number, rows = 40): { restart: boolean; better: number; cost: number } {
  const rng = createRng(seed);
  const moves = legalMoves(blocks);
  let better = 0;
  let sum = 0;
  for (let i = 0; i < rows; i++) {
    const row = generateRow(rng, turn, undefined, false);
    let least = Infinity;
    for (const move of moves) {
      const result = resolvePlayerMove(blocks, move, row, () => row);
      if (!result.lost) least = Math.min(least, restartsNeeded(result.blocks, turn + result.steps.length, seed + i, 25));
      if (least < 0.5) break;
    }
    if (least > needed / 2) continue;
    better++;
    sum += least;
  }
  const cost = better > 0 ? rows / better + sum / better : Infinity;
  return { restart: cost + 1 <= needed, better: better / rows, cost };
}

/** Restarts per turn to get a better Next Row for a bell. */
export const MAX_BELL_ROW_RESTARTS = 3;
/** Share of new rows that must be clearly better for that (under 2 restarts on average). */
export const MIN_BETTER_ROWS = 0.6;
/** Clearly better, in rows to go by the network. */
const CLEARLY_BETTER = 3;

/**
 * How good a bell is with this Next Row, and the share of new rows that are clearly better for one
 * (or need none). On 8 bad boards, the 12 turns after a bell took 3.4 restarts with a row from the
 * worst third, 2.1 from the middle and 1.4 from the best: worth leaving a bad row, not worth waiting
 * for the best. On boards that a bell makes safe anyway, the row made no difference.
 */
export function bellRow(blocks: Block[], next: RowCell[], turn: number, model: BoardValueModel, seed: number, rows = 24): { value: number; better: number } {
  const withBell = (row: RowCell[]) => bestRescueSplit(blocks, row, turn, model, seed)?.planned.value ?? 0;
  const value = withBell(next);
  const rng = createRng(seed);
  const moves = legalMoves(blocks);
  let better = 0;
  for (let i = 0; i < rows; i++) {
    const row = generateRow(rng, turn, undefined, false);
    if (withBell(row) >= value + CLEARLY_BETTER || moves.some((move) => !resolvePlayerMove(blocks, move, row, () => row).lost)) better++;
  }
  return { value, better: better / rows };
}

/** Restarts the planning counts on per lost board: enough to stand for "no limit", and quick to simulate. */
export const PLANNED_REDRAWS = 8;

/**
 * Restarts the bot may still make on this board. From the target score on only `afterTarget` per board:
 * the round has done its job, so it plays on for more points without fighting endlessly against losing.
 */
export function restartsAllowed(o: { possible: boolean; bellWorth: number; targetReached: boolean; afterTarget: number; tried: number }): number {
  if (!o.possible || o.bellWorth <= 0) return 0;
  return o.targetReached ? Math.max(0, o.afterTarget - o.tried) : PLANNED_REDRAWS;
}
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
