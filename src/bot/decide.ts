import { type Block, type RowCell } from "@/domain/puzzle/engine";
import type { BoardValueModel } from "@/application/puzzle/contracts/move-analysis";
import { bestRescueSplit, type SearchedMove, searchMoves } from "@/application/puzzle/planning/move-search";
import { type PlannedMove, planMoves } from "@/application/puzzle/planning/move-planner";

export type Decision =
  /** Slide `block` by `move.move.delta` columns. */
  | { kind: "move"; block: Block; move: SearchedMove; ranking: SearchedMove[] }
  /** No plain move survives the Next Row, but splitting `block` first does: the player has to do that. */
  | { kind: "split"; block: Block; fallback?: Fallback }
  /** Nothing survives the Next Row, not even after a split. */
  | { kind: "lost"; fallback?: Fallback };

/** The best plain move even though it loses, for playing a game to its end. */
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
  { thinkMs, seed, depth = 3, candidates = 6 }: DecideOptions,
): Decision {
  const deadline = Date.now() + thinkMs;
  let ranking: SearchedMove[] = [];
  for (const latest of searchMoves(blocks, incoming, turn, model, seed, { candidates, depth, rescueSplits: true })) {
    ranking = latest;
    if (Date.now() >= deadline) break;
  }

  const best = ranking[0];
  if (best && !best.result.lost) {
    const block = blocks.find((b) => b.id === best.move.blockId);
    if (!block) throw new Error(`Planned move for unknown block ${best.move.blockId}`);
    return { kind: "move", block, move: best, ranking };
  }

  const fallbackBlock = best && blocks.find((b) => b.id === best.move.blockId);
  const fallback = best && fallbackBlock ? { block: fallbackBlock, move: best } : undefined;
  const rescue = bestRescueSplit(blocks, incoming, turn, model, seed);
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
    for (const planned of planMoves(blocks, row, turn, model, options.seed)) {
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
