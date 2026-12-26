import { type Block, type RowCell, resolvePlayerMove } from "@/domain/puzzle/engine";
import { type RowHistory, createRng, generateRow, rowsUntilDog } from "@/domain/puzzle/row-generator";
import type { BoardValueModel } from "@/application/puzzle/contracts/move-analysis";
import {
  DEFAULT_PLANNER_OPTIONS,
  type MovePlannerOptions,
  type PlannedMove,
  planMoves,
  refillRowSource,
} from "@/application/puzzle/planning/move-planner";
import type { Conditions } from "@/application/puzzle/planning/prices";
import { moveReturn } from "@/application/puzzle/planning/return-model";
import { bestRescueSplit, chooseThreeWay } from "@/application/puzzle/planning/three-way";

export { bestRescueSplit };

export interface MoveSearchOptions {
  /** How many of the best one-step moves get searched deeper. */
  candidates: number;
  /** Player moves simulated after the candidate (1 = best reply to one sampled row). */
  depth: number;
  /**
   * Search even when only one move survives. Ranking alone doesn't need it, but
   * comparing boards (`searchSplits`) needs every board's value and loss risk.
   */
  searchAlone?: boolean;
  /**
   * The simulated player may use the split power-up once per future, as a last
   * resort: when no reply survives a sampled row (see `bestRescueSplit`).
   */
  rescueSplits?: boolean;
  /**
   * Other rows the simulated player may draw when no reply survives a sampled one (the bot
   * restarts the game for that), before a last-resort split.
   */
  redraws?: number;
  /**
   * For models trained with prices, instead of the two above: the simulated player chooses between
   * playing, a restart and a bell at every step, and pays for them. The model must have the same conditions.
   */
  conditions?: Conditions | undefined;
  /** The rows pushed before this one: they change the odds of the rows to come. */
  history?: RowHistory | undefined;
}

export const DEFAULT_SEARCH_OPTIONS: MoveSearchOptions = { candidates: 6, depth: 3 };

export interface SearchedMove extends PlannedMove {
  /** One-step value from the network alone. */
  baseValue: number;
  /** Simulated futures averaged into `value` (0 = not searched). */
  samples: number;
  /** Simulated futures in which the game was lost within the lookahead. */
  losses: number;
  /** Simulated futures that needed a last-resort split (with `rescueSplits`). */
  rescues: number;
}

/**
 * Anytime Monte Carlo lookahead from the current board. Each round samples one
 * possible future (the incoming rows after this move) and plays it out for every
 * candidate: `depth` player moves chosen greedily by the network, then valued by
 * the network. Candidates share each round's rows, so their averages compare
 * like for like. Yields the updated ranking after every round; stop iterating
 * whenever the time or sample budget runs out.
 *
 * Searched candidates rank above unsearched moves: they were the best one-step
 * moves to begin with, and their values come from a different estimator.
 */
export function* searchMoves(
  blocks: Block[],
  incoming: RowCell[],
  turn: number,
  valueModel: BoardValueModel,
  seed: number,
  options: MoveSearchOptions = DEFAULT_SEARCH_OPTIONS,
  planner: MovePlannerOptions = DEFAULT_PLANNER_OPTIONS,
): Generator<SearchedMove[], void, void> {
  const moves: SearchedMove[] = planMoves(blocks, incoming, turn, valueModel, seed, planner).map((p) => ({
    ...p,
    baseValue: p.value,
    samples: 0,
    losses: 0,
    rescues: 0,
  }));
  const ranked = () =>
    [...moves].sort((a, b) =>
      a.samples > 0 !== b.samples > 0 ? (a.samples > 0 ? -1 : 1) : b.value - a.value,
    );
  yield ranked();

  const candidates = moves
    .filter((m) => !m.result.lost)
    .sort((a, b) => b.baseValue - a.baseValue)
    .slice(0, options.candidates);
  if (candidates.length < (options.searchAlone ? 1 : 2) || options.depth < 1) return;

  const replyPlanner: MovePlannerOptions = { ...planner, refillSamples: 1 };
  const { discount } = planner.returnConfig;
  const { conditions } = options;
  const dogAt = (t: number) => (conditions && conditions.nextDog !== null ? rowsUntilDog(conditions.nextDog, t) === 0 : undefined);
  const totals = new Map<SearchedMove, number>();
  const known = valueModel.history;

  for (let round = 0; ; round++) {
    const roundSeed = (seed ^ Math.imul(round + 1, 0x9e3779b1)) >>> 0;
    for (const candidate of candidates) {
      const rows = createRng(roundSeed);
      let board = candidate.result.blocks;
      let t = turn + candidate.result.steps.length;
      let future = 0;
      let factor = 1;
      let rescued = false;
      const history = (options.history ?? known)?.copy();
      history?.push(turn, incoming);
      if (known) valueModel.history = history ?? null;
      for (let d = 0; d < options.depth; d++) {
        let row = generateRow(rows, t, planner.rowGeneration, dogAt(t), history);
        const choice = conditions ? chooseThreeWay(board, row, t, valueModel, conditions, roundSeed + d, replyPlanner) : null;
        if (choice && choice.kind !== "play") {
          // What the board is worth after paying is already in the choice's value.
          if (choice.kind === "bell") candidate.rescues++;
          future += factor * choice.value;
          break;
        }
        const reply = () => planMoves(board, row, t, valueModel, roundSeed + d, replyPlanner).reduce((a, b) => (b.value > a.value ? b : a));
        let best = choice?.best ?? reply();
        // From their own sequence: the rows after these stay the same for every candidate.
        const others = best.result.lost && options.redraws ? createRng(roundSeed + 7919 * (d + 1)) : null;
        for (let i = 0; others && best.result.lost && i < options.redraws!; i++) {
          row = generateRow(others, t, planner.rowGeneration, false, history);
          best = reply();
        }
        if (best.result.lost && options.rescueSplits && !rescued) {
          const rescue = bestRescueSplit(board, row, t, valueModel, roundSeed + d, replyPlanner);
          if (rescue) {
            rescued = true;
            candidate.rescues++;
            board = rescue.board;
            best = rescue.planned;
          }
        }
        // The reply was chosen without seeing bombs; play it against the real row.
        if (row.some((cell) => cell.bomb)) {
          best.result = resolvePlayerMove(board, best.move, row, refillRowSource(roundSeed + d, 0, t + 1, planner.rowGeneration));
        }
        if (d === options.depth - 1 || best.result.lost) {
          future += factor * best.value;
          if (best.result.lost) candidate.losses++;
          break;
        }
        future += factor * moveReturn(best.result, 0, planner.returnConfig);
        factor *= discount ** best.result.steps.length;
        board = best.result.blocks;
        history?.push(t, row);
        t += best.result.steps.length;
      }
      const total = (totals.get(candidate) ?? 0) + moveReturn(candidate.result, future, planner.returnConfig);
      totals.set(candidate, total);
      candidate.samples = round + 1;
      candidate.value = total / candidate.samples;
    }
    if (known) valueModel.history = known;
    yield ranked();
  }
}

/** Runs the search for a fixed number of rounds and returns the final ranking. */
export function searchMovesFor(
  rounds: number,
  ...args: Parameters<typeof searchMoves>
): SearchedMove[] {
  let latest: SearchedMove[] = [];
  let i = 0;
  for (const ranking of searchMoves(...args)) {
    latest = ranking;
    if (i++ >= rounds) break;
  }
  return latest;
}
