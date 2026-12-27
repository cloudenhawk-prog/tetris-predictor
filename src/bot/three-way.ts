import { type Block, type RowCell } from "@/domain/puzzle/engine";
import { DEFAULT_ROW_GENERATION, DOG_GAP } from "@/domain/puzzle/row-generator";
import { DEFAULT_PLANNER_OPTIONS, type PlannedMove } from "@/application/puzzle/planning/move-planner";
import type { SearchedMove } from "@/application/puzzle/planning/move-search";
import { BELL_PRICE, type Conditions, RESTART_PRICE } from "@/application/puzzle/planning/prices";
import { bestRescueSplit, chooseThreeWay } from "@/application/puzzle/planning/three-way";
import type { NeuralBoardValueModel } from "@/infrastructure/puzzle/value-network/neural-board-value-model";
import { type Decision, type DecideOptions, type Fallback, decideAmong } from "@/bot/decide";
import { decideLostBoard } from "@/bot/lost-board";
import { MAX_EARLY_RESTARTS, chanceToAvoidDeadlock, isDeadlock } from "@/bot/reload";

/**
 * How the bot plays with a model trained with prices (docs/model.md): the model weighs playing on,
 * restarting and using a bell, the search picks the move. On a lost board the prices decide with measured
 * chances (`lost-board.ts`). Two rules stay as a safety net, and say so when
 * they overrule the model: never lose while a new row or a bell can help, and never move into a deadlock
 * while something else is possible.
 */

export type PricedDecision =
  | Extract<Decision, { kind: "move" | "lost" }>
  | (Extract<Decision, { kind: "split" }> & { why: string })
  | { kind: "restart"; why: string };

/** What restarts and bells cost now. `bellWorth`: restarts a bell is worth (0: no restarts). `restartPrice`: in turns, practised from 6.5 to 26. */
export const pricesNow = (o: { restarts: boolean; bells: boolean; bellWorth: number; restartPrice?: number }) => ({
  restart: o.restarts && o.bellWorth > 0 ? (o.restartPrice ?? RESTART_PRICE) : null,
  bell: o.bells ? (o.bellWorth > 0 ? RESTART_PRICE * o.bellWorth : BELL_PRICE) : null,
});

/** Dogs seen longer ago than this no longer tell when the next one comes. */
const DOG_MEMORY = 5 * DOG_GAP;

/**
 * The turn from which to count to the next dog (see `rowsUntilDog`): that of the last dog seen, or of a
 * game's first dog when it's still to come. Null when unknown. Some dogs go off unseen, but they keep their rhythm.
 */
export function nextDogTurn(turns: ReadonlyArray<{ turn: number; nextRow: ReadonlyArray<readonly [number, number, unknown?]> }>, turn: number): number | null {
  const last = [...turns].reverse().find((t) => t.nextRow.some(([, , dog]) => Boolean(dog)))?.turn;
  if (last !== undefined) return turn - last <= DOG_MEMORY ? last : null;
  return turn <= DEFAULT_ROW_GENERATION.firstBombTurn ? DEFAULT_ROW_GENERATION.firstBombTurn : null;
}

const n = (value: number) => value.toFixed(1);

export function decideThreeWay(
  blocks: Block[],
  rows: RowCell[][],
  turn: number,
  model: NeuralBoardValueModel,
  conditions: Conditions,
  /** Restarts already made this turn. */
  tried: number,
  options: DecideOptions,
): PricedDecision {
  model.conditions = conditions;
  const planner = { ...DEFAULT_PLANNER_OPTIONS, returnConfig: model.returnConfig };
  const [next] = rows;
  if (!next) return { kind: "lost" };
  const { restart, bell } = conditions;
  const { seed } = options;
  const canRestart = restart !== null;

  // With part of the row hidden, a restart or bell could be for a row that isn't there: only the move is chosen.
  const choice = rows.length === 1 ? chooseThreeWay(blocks, next, turn, model, conditions, seed, planner) : null;
  const unsearched = (planned: PlannedMove): Fallback | undefined => {
    const block = blocks.find((b) => b.id === planned.move.blockId);
    return block && { block, move: { ...planned, baseValue: planned.value, samples: 0, losses: 0, rescues: 0 } };
  };
  // Lost on this Next Row: another one, a bell or neither, by what they really cost here.
  if (choice && choice.planned.every((p) => p.result.lost)) {
    const lost = decideLostBoard(blocks, next, turn, model, conditions, tried, seed, planner);
    const fallback = unsearched(choice.planned.reduce((a, b) => (b.value > a.value ? b : a)));
    if (lost.kind === "restart") return { kind: "restart", why: lost.why };
    return lost.kind === "bell" ? { kind: "split", block: lost.block, fallback, why: lost.why } : { kind: "lost", fallback };
  }
  if (choice) {
    const compared = `playing on ${n(choice.planned.reduce((a, p) => Math.max(a, p.value), -Infinity))}, ${choice.kind === "restart" ? "a restart" : "a bell"} ${n(choice.value)}`;
    if (choice.kind === "restart" && tried < MAX_EARLY_RESTARTS) {
      return { kind: "restart", why: `the model prefers it (${compared})` };
    }
    if (choice.kind === "bell") return { kind: "split", block: choice.block, fallback: unsearched(choice.planned.reduce((a, b) => (b.value > a.value ? b : a))), why: `the model prefers it (${compared})` };
  }

  const decision = decideAmong(blocks, rows, turn, model, { ...options, earlySplits: false, bells: false, redraws: 0, conditions, planner });
  if (decision.kind !== "move") {
    // Only with part of the row hidden.
    const rescue = bell === null ? null : bestRescueSplit(blocks, next, turn, model, seed, planner);
    return rescue
      ? { kind: "split", block: rescue.block, fallback: decision.fallback, why: "no move survives without it (the model would have played on)" }
      : { kind: "lost", fallback: decision.fallback };
  }

  const deadlock = (m: SearchedMove) => isDeadlock(m.result.blocks, turn + m.result.steps.length, seed);
  if (!deadlock(decision.move)) return decision;
  const other = decision.ranking.find((m) => !m.result.lost && !deadlock(m));
  const block = other && blocks.find((b) => b.id === other.move.blockId);
  if (other && block) return { ...decision, block, move: other };
  if (rows.length === 1 && canRestart && chanceToAvoidDeadlock(blocks, turn, seed) > 0) {
    return { kind: "restart", why: "every move ends where no Next Row can save the board (the model would have played on)" };
  }
  return decision;
}
