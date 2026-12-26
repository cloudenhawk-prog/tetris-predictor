import { type Block, type RowCell } from "@/domain/puzzle/engine";
import { createRng, generateRow } from "@/domain/puzzle/row-generator";
import type { BoardValueModel } from "@/application/puzzle/contracts/move-analysis";
import { type MovePlannerOptions, planMoves } from "@/application/puzzle/planning/move-planner";
import type { Prices } from "@/application/puzzle/planning/prices";
import { bestRescueSplit } from "@/application/puzzle/planning/three-way";
import { MIN_HELP_NO_BELL } from "@/bot/reload";

/**
 * What to do on a board that no move survives, by price like everything else (docs/model.md). Another row costs
 * a restart each time, so on average `restart / chance` until one helps. That is weighed against a bell, and without
 * one against starting the round over (`MIN_HELP_NO_BELL`). There is no fixed cap: a board most rows save is worth
 * many tries, one that hardly any row saves isn't worth ten.
 */
export type LostBoard = { kind: "restart"; why: string } | { kind: "bell"; block: Block; board: Block[]; why: string } | { kind: "lost"; why: string };

/** Rows tried to measure the chance, and how many of those that help are valued. */
const ROWS = 200;
const VALUED = 20;
/** The measured chance counts as this many tries, so restarts that didn't help lower it: a wrong estimate can't go on forever. */
const CONFIDENCE = 50;

/** The chance that the next restart helps, after `tried` that didn't. */
export const chanceAfter = (measured: number, tried: number): number => (measured * CONFIDENCE) / (CONFIDENCE + tried);

export function decideLostBoard(
  blocks: Block[],
  incoming: RowCell[],
  turn: number,
  model: BoardValueModel,
  prices: Prices,
  /** Restarts already made on this board. */
  tried: number,
  seed: number,
  planner: MovePlannerOptions,
): LostBoard {
  const rng = createRng(seed);
  let helps = 0;
  let total = 0;
  for (let i = 0; i < ROWS && prices.restart !== null; i++) {
    const row = generateRow(rng, turn, planner.rowGeneration, false, model.history ?? undefined);
    const alive = planMoves(blocks, row, turn, model, seed, planner).filter((m) => !m.result.lost);
    if (!alive.length) continue;
    if (helps++ < VALUED) total += Math.max(...alive.map((m) => m.value));
  }
  const chance = chanceAfter(helps / ROWS, tried);
  const outlook = prices.restart === null ? "no restarts" : `a new row helps ${(100 * chance).toFixed(chance < 0.1 ? 1 : 0)}% of the time`;
  const restart = prices.restart !== null && chance >= MIN_HELP_NO_BELL ? total / Math.min(helps, VALUED) - prices.restart / chance : null;

  const rescue = prices.bell === null ? null : bestRescueSplit(blocks, incoming, turn, model, seed, planner);
  const bell = rescue && prices.bell !== null ? rescue.planned.value - prices.bell : null;
  if (rescue && bell !== null && (restart === null || bell > restart)) {
    return { kind: "bell", block: rescue.block, board: rescue.board, why: `no move survives, and a bell is cheaper than more restarts (${outlook})` };
  }
  if (restart !== null) return { kind: "restart", why: `no move survives, ${outlook}` };
  return { kind: "lost", why: `no move survives, ${outlook}` };
}
