import { type Block, type RowCell, freeRows } from "@/domain/puzzle/engine";
import type { BoardValueModel } from "@/application/puzzle/contracts/move-analysis";
import { bestRescueSplit, type SearchedMove, searchMoves } from "@/application/puzzle/planning/move-search";
import type { RowHistory } from "@/domain/puzzle/row-generator";
import { type MovePlannerOptions, type PlannedMove, planMoves } from "@/application/puzzle/planning/move-planner";
import type { Conditions } from "@/application/puzzle/planning/prices";
import {
  DEFAULT_SPLIT_POLICY,
  type SplitAnalysis,
  adviseSplit,
  netValue,
  searchSplits,
  troubleRisk,
} from "@/application/puzzle/planning/split-search";

export type Decision =
  /** Slide `block` by `move.move.delta` columns. */
  | { kind: "move"; block: Block; move: SearchedMove; ranking: SearchedMove[] }
  /**
   * Split `block` first. Without `early`: no plain move survives the Next Row, only a
   * split does. With `early`: a plain move survives (`fallback`, with `ranking`), but the
   * position is in trouble and splitting now is expected to do clearly better.
   */
  | { kind: "split"; block: Block; fallback?: Fallback; early?: EarlySplit; ranking?: SearchedMove[] }
  /** Nothing survives the Next Row, not even after a split. */
  | { kind: "lost"; fallback?: Fallback };

export interface EarlySplit {
  /** Share of the futures that lose or need a last-resort split if the bot waits. */
  trouble: number;
  /** Value of waiting, and of splitting now (both after split costs). */
  waitValue: number;
  splitValue: number;
  /** `splitValue - waitValue`. */
  advantage: number;
}

/** Value turned back into expected rows to survive (Infinity for 50 and up). */
export const rowsToGo = (value: number): number =>
  value >= 49.5 ? Infinity : Math.log(1 - Math.max(0, value) / 50) / Math.log(0.98);

/** The best plain move (it loses unless the split is early), for playing on without splitting. */
export interface Fallback {
  block: Block;
  move: SearchedMove;
}

export interface DecideOptions {
  /** Time for the Monte Carlo search after the network's ranking (0 = network only). */
  thinkMs: number;
  seed: number;
  /** Rows of lookahead in each simulated future (default 3). */
  depth?: number;
  /** Best moves by the network that the search compares (default 6). */
  candidates?: number;
  /**
   * Also consider splitting before the Next Row forces it (default false). Only checked
   * when the stack is high and the chosen move gets into trouble often; that check gets
   * its own `thinkMs`.
   */
  earlySplits?: boolean;
  /** Whether a Little Bell may still be used: the futures count on one only then (default true). */
  bells?: boolean;
  /** Restarts for another Next Row the futures may count on, per lost board (default 0). */
  redraws?: number;
  /** The model's value below which a move is Watch or worse (its calibrated threshold). */
  lowValue?: number;
  /** For models trained with prices (see src/bot/three-way.ts): the choices the futures may make, and the return to plan for. */
  conditions?: Conditions;
  /** The rows pushed before this one: they change the odds of the rows to come. */
  history?: RowHistory;
  planner?: MovePlannerOptions;
}

/**
 * Below this value the model expects fewer than about 100 more rows (value is rows to
 * survive, each counting 2% less than the one before: 50 is "forever").
 */
export const LOW_VALUE = 43.4;

/**
 * Whether to weigh splitting now: the board is crowded and the chosen move looks weak,
 * by its value (likely to lose before long) or by its futures (they often lose or need a
 * last-resort split). The split search then decides whether splitting clearly pays.
 */
export function worthCheckingSplits(blocks: Block[], best: SearchedMove, lowValue = LOW_VALUE): boolean {
  if (freeRows(blocks) >= DEFAULT_SPLIT_POLICY.maxFreeRows) return false;
  if (best.value < lowValue) return true;
  return best.samples > 0 && (best.losses + best.rescues) / best.samples >= DEFAULT_SPLIT_POLICY.minTroubleRisk;
}

/**
 * One fresh prediction for the board as it is now. Bombs on the board are known
 * (they were revealed when their row was pushed); bombs in the Next Row are not,
 * so the planner hides them, and the next reading of the board shows what really
 * happened.
 */
export function decide(
  blocks: Block[],
  incoming: RowCell[],
  turn: number,
  model: BoardValueModel,
  { thinkMs, seed, depth = 3, candidates = 6, earlySplits = false, bells = true, redraws = 0, lowValue = LOW_VALUE, conditions, history, planner }: DecideOptions,
): Decision {
  const deadline = Date.now() + thinkMs;
  let ranking: SearchedMove[] = [];
  for (const latest of searchMoves(blocks, incoming, turn, model, seed, { candidates, depth, rescueSplits: bells, redraws, searchAlone: true, conditions, history }, planner)) {
    ranking = latest;
    if (Date.now() >= deadline) break;
  }

  const best = ranking[0];
  if (best && !best.result.lost) {
    const block = blocks.find((b) => b.id === best.move.blockId);
    if (!block) throw new Error(`Planned move for unknown block ${best.move.blockId}`);
    if (earlySplits && worthCheckingSplits(blocks, best, lowValue)) {
      const splitDeadline = Date.now() + thinkMs;
      let analysis: SplitAnalysis | null = null;
      for (const latest of searchSplits(blocks, incoming, turn, model, seed, { candidates, depth, splits: 4 })) {
        analysis = latest;
        if (Date.now() >= splitDeadline) break;
      }
      const policy = { ...DEFAULT_SPLIT_POLICY, lowValue };
      const advice = analysis && adviseSplit(analysis, policy);
      if (analysis && advice?.kind === "preempt" && advice.option.block) {
        return {
          kind: "split",
          block: advice.option.block,
          fallback: { block, move: best },
          ranking,
          early: {
            trouble: troubleRisk(analysis.baseline),
            waitValue: netValue(analysis.baseline, policy),
            splitValue: netValue(advice.option, policy),
            advantage: advice.advantage,
          },
        };
      }
    }
    return { kind: "move", block, move: best, ranking };
  }

  const fallbackBlock = best && blocks.find((b) => b.id === best.move.blockId);
  const fallback = best && fallbackBlock ? { block: fallbackBlock, move: best } : undefined;
  const rescue = bestRescueSplit(blocks, incoming, turn, model, seed, planner);
  return rescue ? { kind: "split", block: rescue.block, fallback } : { kind: "lost", fallback };
}

/**
 * Like `decide`, when the Next Row is only known to be one of `rows` (the hint
 * hand hid part of it): the move with the best average value over all of them
 * among those that survive every one. With no such move it falls back to
 * `decide` on the first row (split or lost).
 */
export function decideAmong(
  blocks: Block[],
  rows: RowCell[][],
  turn: number,
  model: BoardValueModel,
  options: DecideOptions,
): Decision {
  const [first] = rows;
  if (!first) return { kind: "lost" };
  if (rows.length === 1) return decide(blocks, first, turn, model, options);

  const byMove = new Map<string, { planned: PlannedMove; total: number; lost: boolean }>();
  for (const row of rows) {
    for (const planned of planMoves(blocks, row, turn, model, options.seed, options.planner)) {
      const key = `${planned.move.blockId}:${planned.move.delta}`;
      const entry = byMove.get(key) ?? { planned, total: 0, lost: false };
      entry.total += planned.value;
      entry.lost ||= planned.result.lost;
      byMove.set(key, entry);
    }
  }
  const safe = [...byMove.values()].filter((e) => !e.lost).sort((a, b) => b.total - a.total);
  const best = safe[0];
  if (!best) return decide(blocks, first, turn, model, options);
  const block = blocks.find((b) => b.id === best.planned.move.blockId);
  if (!block) throw new Error(`Planned move for unknown block ${best.planned.move.blockId}`);
  const move: SearchedMove = { ...best.planned, value: best.total / rows.length, baseValue: best.total / rows.length, samples: 0, losses: 0, rescues: 0 };
  return { kind: "move", block, move, ranking: [move] };
}

export interface ConfirmOptions {
  thinkMs: number;
  depth: number;
  candidates: number;
  seed: number;
  lowValue?: number;
}

/**
 * A second, stronger look before a split (they're rare and costly): every splittable
 * block gets simulated futures, with the given (high) settings. Returns the split to
 * make, or null when the stronger search no longer advises one (an early split only;
 * a needed split is kept even if the search can't find a surviving one).
 */
export function confirmSplit(
  blocks: Block[],
  incoming: RowCell[],
  turn: number,
  model: BoardValueModel,
  decision: Extract<Decision, { kind: "split" }>,
  { thinkMs, depth, candidates, seed, lowValue = LOW_VALUE }: ConfirmOptions,
): Extract<Decision, { kind: "split" }> | null {
  const deadline = Date.now() + thinkMs;
  const splits = blocks.filter((b) => b.w > 1).length;
  let analysis: SplitAnalysis | null = null;
  for (const latest of searchSplits(blocks, incoming, turn, model, seed, { candidates, depth, splits })) {
    analysis = latest;
    if (Date.now() >= deadline) break;
  }
  if (!analysis) return decision;
  const policy = { ...DEFAULT_SPLIT_POLICY, lowValue };
  const advice = adviseSplit(analysis, policy);
  if (!decision.early) {
    return advice.kind === "rescue" && advice.option.block ? { ...decision, block: advice.option.block } : decision;
  }
  if (advice.kind !== "preempt" || !advice.option.block) return null;
  return {
    ...decision,
    block: advice.option.block,
    early: {
      trouble: troubleRisk(analysis.baseline),
      waitValue: netValue(analysis.baseline, policy),
      splitValue: netValue(advice.option, policy),
      advantage: advice.advantage,
    },
  };
}
