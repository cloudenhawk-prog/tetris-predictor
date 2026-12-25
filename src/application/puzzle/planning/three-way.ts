import { type Block, HOLD, type RowCell, isRefillRequired, settle, splitBlock } from "@/domain/puzzle/engine";
import type { BoardValueModel } from "@/application/puzzle/contracts/move-analysis";
import { DEFAULT_PLANNER_OPTIONS, type MovePlannerOptions, type PlannedMove, planMove, planMoves } from "@/application/puzzle/planning/move-planner";
import type { Prices } from "@/application/puzzle/planning/prices";
import { maxReturn } from "@/application/puzzle/planning/return-model";

export type Choice =
  | { kind: "play"; value: number; best: PlannedMove; planned: PlannedMove[] }
  | { kind: "restart"; value: number; best: PlannedMove; planned: PlannedMove[] }
  | { kind: "bell"; value: number; best: PlannedMove; planned: PlannedMove[]; block: Block; board: Block[] };

const highest = (moves: PlannedMove[]) => moves.reduce<PlannedMove | undefined>((a, b) => (a && a.value >= b.value ? a : b), undefined);

/**
 * The split that saves a doomed decision point: of every block worth splitting,
 * the one whose settled board has the best surviving move. Null when none saves it.
 * `block` is the block to split, as it was before the split.
 */
export function bestRescueSplit(
  blocks: Block[],
  incoming: RowCell[],
  turn: number,
  valueModel: BoardValueModel,
  seed: number,
  planner: MovePlannerOptions = DEFAULT_PLANNER_OPTIONS,
): { block: Block; board: Block[]; planned: PlannedMove } | null {
  let rescue: { block: Block; board: Block[]; planned: PlannedMove } | null = null;
  for (const block of blocks) {
    if (block.w <= 1) continue;
    const board = settle(splitBlock(blocks, block.id)).blocks;
    const options = isRefillRequired(board, false)
      ? [planMove(board, HOLD, incoming, turn, valueModel, seed, planner)]
      : planMoves(board, incoming, turn, valueModel, seed, planner);
    for (const planned of options) {
      if (!planned.result.lost && (!rescue || planned.value > rescue.planned.value)) rescue = { block, board, planned };
    }
  }
  return rescue;
}

/**
 * Play, restart or use a bell, whichever is worth most (docs/next-model.md). The model values a board
 * before its Next Row is known, which is what a restart gives back: that value minus the price.
 * `value` of the choice is also the training target of the board: averaged over rows it is what the
 * board is worth to a player who chooses like this. All three come from the network alone, so they
 * compare equally. With `kind: "bell"`, `best` is the move on `board`, after the split.
 * Null when there is no legal move.
 */
export function chooseThreeWay(
  blocks: Block[],
  incoming: RowCell[],
  turn: number,
  model: BoardValueModel,
  prices: Prices,
  seed: number,
  planner: MovePlannerOptions,
  pick: (moves: PlannedMove[]) => PlannedMove | undefined = highest,
): Choice | null {
  const planned = planMoves(blocks, incoming, turn, model, seed, planner);
  const best = pick(planned);
  if (!best) return null;
  let choice: Choice = { kind: "play", value: best.value, best, planned };
  if (prices.restart !== null) {
    const value = model.evaluate(blocks, turn) - prices.restart;
    if (value > choice.value) choice = { kind: "restart", value, best, planned };
  }
  // Even a perfect board after the split is worth at most `maxReturn`: skip the costly look when that can't win.
  if (prices.bell !== null && maxReturn(planner.returnConfig) - prices.bell > choice.value) {
    const split = bestRescueSplit(blocks, incoming, turn, model, seed, planner);
    if (split && split.planned.value - prices.bell > choice.value) {
      choice = { kind: "bell", value: split.planned.value - prices.bell, best: split.planned, planned, block: split.block, board: split.board };
    }
  }
  return choice;
}
