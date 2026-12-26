import { type Block, resolvePlayerMove } from "@/domain/puzzle/engine";
import { BombClock, GiftClock, RowHistory, type Rng, createRng, generateRow } from "@/domain/puzzle/row-generator";
import type { MovePlannerOptions } from "@/application/puzzle/planning/move-planner";
import { BELL_PRICE, type Prices, RESTART_PRICE } from "@/application/puzzle/planning/prices";
import { moveReturn } from "@/application/puzzle/planning/return-model";
import { chooseThreeWay } from "@/application/puzzle/planning/three-way";
import type { NeuralBoardValueModel } from "@/infrastructure/puzzle/value-network/neural-board-value-model";
import { pickBest, refillUntilPlayable } from "@/training/game-simulation";
import { type RealBoard, toBlocks } from "@/training/real-boards";

/** Restarts on one board before it's played as it is, about what losing costs: a board that no row saves would go on forever. */
export const MAX_RESTARTS_PER_BOARD = 30;

const NO_RESTARTS = 0.25;
/** High, so it learns to get by without: bells are for later events, and rounds after the 56k one use none. */
const NO_BELLS = 0.8;
const between = (rng: Rng, low: number, high: number) => low * (high / low) ** rng();

/** Prices for one practice game: around the real ones, or not available, so one model fits every situation. */
export const randomPrices = (rng: Rng): Prices => ({
  restart: rng() < NO_RESTARTS ? null : between(rng, RESTART_PRICE / 2, RESTART_PRICE * 2),
  bell: rng() < NO_BELLS ? null : between(rng, BELL_PRICE / 2, BELL_PRICE * 2),
});

export interface PricedStart {
  seed: number;
  /** Starts from this board instead of an empty one. */
  board?: RealBoard;
}

export interface PricedResult {
  turns: number;
  restarts: number;
  bells: number;
  lost: boolean;
  /** Gift boxes still on the board when it was lost. */
  giftsLeft: number;
  /** Turns, minus what restarts, bells and losing cost: what models are compared on. */
  score: number;
  /** What the model expected minus what came, averaged over the boards of the game: near 0 on average. */
  bias: number;
}

/** One round played by the network alone with the three-way choice, for at most `maxTurns` turns. */
export function playPriced(model: NeuralBoardValueModel, planner: MovePlannerOptions, start: PricedStart, prices: Prices, maxTurns: number): PricedResult {
  const rng = createRng(start.seed);
  const rows = planner.rowGeneration;
  const from = start.board?.turn ?? 0;
  const bombs = new BombClock(rng, rows, from);
  const history = new RowHistory(rows);
  const gifts = new GiftClock(rng, from);
  let giftsLeft = 0;
  let blocks: Block[] = start.board ? toBlocks(start.board) : [];
  let turn = from;
  let lost = false;
  if (!start.board) ({ blocks, turn, lost } = refillUntilPlayable(blocks, turn, rng, rows, bombs, history));
  let restarts = 0;
  let bells = 0;
  /** Per board: the model's value, and the reward that followed given the value of the next board. */
  const steps: { expected: number; actual: (next: number) => number }[] = [];
  const look = () => {
    model.conditions = { ...prices, nextDog: bombs.nextTurn };
    model.history = history;
    return model.evaluate(blocks, turn);
  };

  while (!lost && turn - from < maxTurns) {
    const expected = look();
    const bombDue = bombs.isDue(turn);
    let paid = 0;
    for (let tried = 0; ; tried++) {
      const incoming = generateRow(rng, turn, rows, bombDue, history);
      const choice = chooseThreeWay(blocks, incoming, turn, model, prices, Math.floor(rng() * 2 ** 32), planner, (m) => pickBest(m, rng));
      if (!choice) throw new Error("A board without legal moves");
      if (choice.kind === "restart" && tried < MAX_RESTARTS_PER_BOARD) {
        restarts++;
        paid += prices.restart ?? 0;
        continue;
      }
      if (choice.kind === "bell") {
        bells++;
        paid += prices.bell ?? 0;
        blocks = choice.board;
      }
      const firstRefill = turn + 1;
      const pushed = gifts.mark(turn, history.push(turn, incoming));
      const result = resolvePlayerMove(blocks, choice.best.move, pushed, (i) => gifts.mark(firstRefill + i, history.push(firstRefill + i, generateRow(rng, firstRefill + i, rows, bombs.isDue(firstRefill + i), history))));
      const cost = paid;
      steps.push({ expected, actual: (next) => moveReturn(result, next, planner.returnConfig) - cost });
      blocks = result.blocks;
      turn += result.steps.length;
      lost = result.lost;
      giftsLeft = result.steps.at(-1)?.giftsLeft ?? 0;
      break;
    }
  }

  let actual = lost ? 0 : look();
  let bias = 0;
  for (const step of steps.reverse()) {
    actual = step.actual(actual);
    bias += step.expected - actual;
  }
  const turns = turn - from;
  const score = turns - restarts * (prices.restart ?? 0) - bells * (prices.bell ?? 0) - (lost ? planner.returnConfig.lossPrice ?? 0 : 0);
  return { turns, restarts, bells, lost, giftsLeft, score, bias: bias / Math.max(1, steps.length) };
}

/** Averages, and one line of text for the log. */
export function summarizePriced(results: PricedResult[]) {
  const mean = (of: (r: PricedResult) => number) => results.reduce((sum, r) => sum + of(r), 0) / Math.max(1, results.length);
  const [score, turns, restarts, bells, bias] = [mean((r) => r.score), mean((r) => r.turns), mean((r) => r.restarts), mean((r) => r.bells), mean((r) => r.bias)];
  const error = Math.sqrt(mean((r) => (r.score - score) ** 2) / Math.max(1, results.length - 1));
  const lost = mean((r) => Number(r.lost));
  const text =
    `score ${score.toFixed(0)} ± ${error.toFixed(0)}, ${turns.toFixed(0)} turns, ${(100 * lost).toFixed(0)}% lost, ` +
    `${restarts.toFixed(1)} restarts, ${bells.toFixed(1)} bells, ${(mean((r) => r.giftsLeft) / Math.max(lost, 1e-9)).toFixed(2)} gifts left per loss, expected ${bias >= 0 ? "+" : ""}${bias.toFixed(1)} too much`;
  return { score, error, turns, lost, restarts, bells, bias, text };
}
