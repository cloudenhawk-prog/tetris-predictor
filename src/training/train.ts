/**
 * Self-play TD training for the board value network.
 *
 *   npm run train                    # continue improving the app's model (60 min)
 *   npm run train -- --minutes 10    # shorter session
 *   npm run train -- --fresh         # start over from random weights
 *   npm run train -- --late-start 0.6   # more late-game practice
 *   npm run train -- --priced --out path/to/new.json   # the new design (docs/model.md)
 *
 * Workers play games with the current network (ε-greedy) and produce TD
 * targets; the main thread fits the network on a replay buffer and broadcasts
 * the new weights every iteration. The best network by evaluation score (mean
 * turns in full games plus in games starting at turn --eval-late-turn) is
 * written to --out (the file the app loads).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_ROW_GENERATION, createRng } from "@/domain/puzzle/row-generator";
import { DEFAULT_PLANNER_OPTIONS } from "@/application/puzzle/planning/move-planner";
import { BELL_PRICE, GIFT_PRICE, LOSS_PRICE, type Prices, RESTART_PRICE } from "@/application/puzzle/planning/prices";
import {
  DEFAULT_HIDDEN_LAYERS,
  NeuralBoardValueModel,
  type ValueNetworkFile,
} from "@/infrastructure/puzzle/value-network/neural-board-value-model";
import { AdamTrainer, Mlp } from "@/infrastructure/puzzle/value-network/mlp";
import { AWARE_INPUT_SIZE, BOARD_INPUT_SIZE } from "@/infrastructure/puzzle/value-network/board-encoder";
import { type PricedStart, summarizePriced } from "@/training/priced-play";
import { loadRealBoards } from "@/training/real-boards";
import { ReplayBuffer } from "@/training/replay-buffer";
import type { SelfPlayConfig } from "@/training/self-play";
import { summarize } from "@/training/game-simulation";
import { WorkerPool } from "@/training/worker-pool";

export const DEFAULT_WEIGHTS_PATH = "src/infrastructure/puzzle/value-network/weights.json";

const { values: args } = parseArgs({
  options: {
    iterations: { type: "string", default: "100000" },
    minutes: { type: "string", default: "60" },
    workers: { type: "string", default: String(Math.max(1, cpus().length - 1)) },
    decisions: { type: "string", default: "8192" },
    batch: { type: "string", default: "128" },
    "replay-ratio": { type: "string", default: "2" },
    buffer: { type: "string", default: "150000" },
    /** Defaults to 5e-4 for a fresh model, 1e-4 when continuing. */
    lr: { type: "string" },
    "lr-end": { type: "string", default: "0.00005" },
    "epsilon-start": { type: "string", default: "0.1" },
    "epsilon-end": { type: "string", default: "0.01" },
    "eval-every": { type: "string", default: "25" },
    "eval-games": { type: "string", default: "110" },
    "eval-max-turns": { type: "string", default: "3000" },
    /** Games starting late (0 = judge on full games only), and their start turn. */
    "eval-late-games": { type: "string", default: "110" },
    "eval-late-turn": { type: "string", default: "300" },
    /** Share of episodes starting at full difficulty, between the end of the ramp and --late-max-turn. Default 0 (priced: 0.25). */
    "late-start": { type: "string" },
    "late-max-turn": { type: "string", default: "1100" },
    /** Share of the other episodes starting at a random early turn. */
    "random-start": { type: "string", default: "0.5" },
    /**
     * The new design (docs/model.md): the model knows and weighs the prices of a restart, a bell and losing.
     * Continues from an older model by adding the new inputs. Changes the defaults of the options marked (priced).
     */
    priced: { type: "boolean", default: false },
    "loss-price": { type: "string", default: String(LOSS_PRICE) },
    /** Share of episodes starting on a board from a real game. (priced: 0.33) */
    "real-start": { type: "string" },
    /** How far the playing network moves towards the trained one per iteration; 1 is all the way. (priced: 0.2) */
    average: { type: "string" },
    hidden: { type: "string", default: DEFAULT_HIDDEN_LAYERS.join(",") },
    out: { type: "string", default: DEFAULT_WEIGHTS_PATH },
    checkpoint: { type: "string", default: "training-output/latest.json" },
    fresh: { type: "boolean", default: false },
    /** Model to continue from; defaults to --out. */
    from: { type: "string" },
    seed: { type: "string", default: String(Date.now() % 1_000_000) },
  },
});

const num = (key: keyof typeof args) => Number(args[key]);
const seed = num("seed");
const rng = createRng(seed);
const startedAt = Date.now();
const deadline = startedAt + num("minutes") * 60_000;
const iterations = num("iterations");

const priced = args.priced;
/** An option whose default depends on the design. */
const either = (key: "late-start" | "real-start" | "average", plain: number, withPrices: number) => (args[key] === undefined ? (priced ? withPrices : plain) : Number(args[key]));
const returnConfig = priced ? { ...DEFAULT_PLANNER_OPTIONS.returnConfig, lossPrice: num("loss-price"), giftPrice: GIFT_PRICE } : DEFAULT_PLANNER_OPTIONS.returnConfig;

const config: SelfPlayConfig = {
  planner: { ...DEFAULT_PLANNER_OPTIONS, rowGeneration: DEFAULT_ROW_GENERATION, returnConfig },
  maxEpisodeTurns: 2000,
  randomStartChance: num("random-start"),
  maxStartTurn: DEFAULT_ROW_GENERATION.schedule.rampEndTurn + 50,
  maxRandomStartRows: 4,
  lateStartChance: either("late-start", 0, 0.25),
  lateStartTurns: [DEFAULT_ROW_GENERATION.schedule.rampEndTurn, num("late-max-turn")],
  priced,
  realStartChance: either("real-start", 0, 0.33),
  realBoards: either("real-start", 0, 0.33) > 0 ? loadRealBoards(false) : [],
};

function loadStartingModel(): NeuralBoardValueModel | null {
  const path = args.from ?? args.out;
  if (args.fresh || !existsSync(path)) return null;
  try {
    const loaded = NeuralBoardValueModel.fromFile(JSON.parse(readFileSync(path, "utf8")) as ValueNetworkFile);
    // Keep the network, but train against the current game config.
    console.log(`Continuing from ${path}`);
    const network = priced && loaded.network.inputSize < AWARE_INPUT_SIZE ? loaded.network.widenInput(AWARE_INPUT_SIZE) : loaded.network;
    return new NeuralBoardValueModel(network, config.planner.returnConfig, config.planner.rowGeneration.schedule);
  } catch (error) {
    console.log(`Cannot continue from ${path} (${(error as Error).message}); starting fresh`);
    return null;
  }
}
const continued = loadStartingModel();
const model =
  continued ??
  NeuralBoardValueModel.create(args.hidden.split(",").map(Number), rng, config.planner.returnConfig, config.planner.rowGeneration.schedule, priced ? AWARE_INPUT_SIZE : BOARD_INPUT_SIZE);
if (model.priced !== priced) throw new Error(priced ? "The model has no inputs for prices" : "This model was trained with prices: use --priced");
/** Plays the games, is evaluated and saved: follows the trained network slowly, so its own value estimates can't run away. */
const player = new NeuralBoardValueModel(new Mlp([...model.network.sizes], model.network.params.slice()), model.returnConfig, model.schedule);
const averageRate = either("average", 1, 0.2);
const startLr = args.lr === undefined ? (continued ? 1e-4 : 5e-4) : Number(args.lr);

const trainer = new AdamTrainer(model.network, startLr);
const buffer = new ReplayBuffer(num("buffer"), model.network.inputSize);
const pool = await WorkerPool.start(num("workers"), seed, config, model.toFile());
const evalSeeds = Array.from({ length: num("eval-games") }, (_, i) => 1_000_000 + i);
const batchIndices = new Uint32Array(num("batch"));
const lateSeeds = Array.from({ length: num("eval-late-games") }, (_, i) => 2_000_000 + i);
const evalSettings = { games: evalSeeds.length, maxTurns: num("eval-max-turns"), lateGames: lateSeeds.length, lateTurn: num("eval-late-turn") };

/** Rounds to the goal from an empty board, and the next 300 turns from boards of real games the model never saw. */
const GOAL_TURNS = 1182;
const heldOut = priced ? loadRealBoards(true).filter((board) => board.turn >= config.planner.rowGeneration.schedule.rampEndTurn) : [];
const REAL_PRICES: Prices = { restart: RESTART_PRICE, bell: BELL_PRICE };

/** The three-way choice at the real prices, and with nothing to spend. The score is work saved: see `playPriced`. */
const evaluatePriced = async (label: string) => {
  const full: PricedStart[] = evalSeeds.map((s) => ({ seed: s }));
  const real: PricedStart[] = lateSeeds.map((s, i) => ({ seed: s, board: heldOut[Math.floor(((i + 0.5) * heldOut.length) / lateSeeds.length)]! }));
  const rounds = summarizePriced(await pool.evaluatePriced(full, REAL_PRICES, GOAL_TURNS));
  const boards = summarizePriced(await pool.evaluatePriced(real, REAL_PRICES, 300));
  const bare = summarizePriced(await pool.evaluatePriced(full, { restart: null, bell: null }, GOAL_TURNS));
  console.log(`  ${label}: ${rounds.text}\n    300 turns from real boards: ${boards.text}\n    nothing to spend: ${bare.text}`);
  return { rounds, boards, bare, score: rounds.score + boards.score };
};

/** Full games, and games from the late start turn; the score is the sum of both means. */
const evaluateNetwork = async (label: string): Promise<{ score: number } & Record<string, unknown>> => {
  if (priced) return evaluatePriced(label);
  const summary = summarize(await pool.evaluate("network", evalSeeds, num("eval-max-turns")));
  const late = lateSeeds.length
    ? summarize(await pool.evaluate("network", lateSeeds, num("eval-max-turns"), undefined, num("eval-late-turn")))
    : null;
  console.log(
    `  ${label}: mean ${summary.meanTurns.toFixed(1)} turns, median ${summary.medianTurns}, ` +
      `cleared ${summary.meanCleared.toFixed(1)}, reached cap ${summary.survivedToCap}/${summary.games}` +
      (late ? ` | from turn ${num("eval-late-turn")}: mean ${late.meanTurns.toFixed(1)} more, median ${late.medianTurns}` : ""),
  );
  return { ...summary, late, score: summary.meanTurns + (late?.meanTurns ?? 0) };
};

/**
 * Score of the model currently at --out under today's settings, so a worse run
 * never replaces it. Skipped when the architecture differs (deliberate change).
 */
async function baselineScore(): Promise<number> {
  if (!existsSync(args.out)) return -Infinity;
  let params: Float32Array;
  try {
    params = NeuralBoardValueModel.fromFile(JSON.parse(readFileSync(args.out, "utf8")) as ValueNetworkFile).network.params;
  } catch {
    return -Infinity;
  }
  if (params.length !== model.network.params.length) return -Infinity;
  await pool.setWeights(params);
  const summary = await evaluateNetwork(`baseline ${args.out}`);
  await pool.setWeights(player.network.params);
  return summary.score;
}
let bestScore = await baselineScore();

const save = (path: string, notes: Record<string, unknown>) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(player.toFile(notes)));
};

console.log(`Training with ${pool.size} workers, ${num("decisions")} decisions/iteration, seed ${seed}`);

for (let it = 1; it <= iterations && Date.now() < deadline; it++) {
  const progress = Math.min(1, Math.max((Date.now() - startedAt) / (deadline - startedAt), it / iterations));
  const epsilon = num("epsilon-start") + (num("epsilon-end") - num("epsilon-start")) * progress;
  trainer.learningRate = num("lr-end") + 0.5 * (startLr - num("lr-end")) * (1 + Math.cos(Math.PI * progress));

  const t0 = Date.now();
  const generated = await pool.generate(Math.ceil(num("decisions") / pool.size), epsilon);
  const t1 = Date.now();
  let fresh = 0;
  const episodes = generated.flatMap((g) => g.episodes);
  const late = generated.reduce((a, g) => a + g.lateDecisions, 0);
  const restarts = generated.reduce((a, g) => a + g.restarts, 0);
  const bells = generated.reduce((a, g) => a + g.bells, 0);
  for (const g of generated) {
    buffer.add(g.inputs, g.targets);
    fresh += g.targets.length;
  }

  const steps = Math.ceil((fresh * num("replay-ratio")) / batchIndices.length);
  let loss = 0;
  for (let s = 0; s < steps; s++) {
    loss += trainer.trainBatch(buffer.inputs, buffer.targets, buffer.sampleIndices(batchIndices.length, rng, batchIndices));
  }
  const { params } = player.network;
  for (let i = 0; i < params.length; i++) params[i]! += averageRate * (model.network.params[i]! - params[i]!);
  await pool.setWeights(params);
  const t2 = Date.now();

  const fromStart = episodes.filter((e) => e.startTurn <= 3);
  const meanLen = fromStart.reduce((a, e) => a + e.turns, 0) / Math.max(1, fromStart.length);
  console.log(
    `it ${it} | loss ${(loss / steps).toExponential(2)} | ε ${epsilon.toFixed(3)} | lr ${trainer.learningRate.toExponential(1)}` +
      ` | episodes ${episodes.length} (from start: ${fromStart.length}, mean ${meanLen.toFixed(0)} turns)` +
      ` | late ${((100 * late) / Math.max(1, fresh)).toFixed(0)}%${restarts ? `, ${restarts} restarts (${((1000 * restarts) / Math.max(1, fresh)).toFixed(1)} per 1000 moves), ${bells} bells` : ""}` +
      ` | play ${((t1 - t0) / 1000).toFixed(1)}s train ${((t2 - t1) / 1000).toFixed(1)}s`,
  );

  const lastIteration = it === iterations || Date.now() >= deadline;
  if (it % num("eval-every") === 0 || lastIteration) {
    const summary = await evaluateNetwork("eval");
    const score = summary.score;
    const notes = { iteration: it, seed, eval: summary, evalSettings };
    save(args.checkpoint, notes);
    if (score > bestScore) {
      bestScore = score;
      save(args.out, notes);
      console.log(`  saved best model to ${args.out}`);
    }
  }
}

await pool.close();
