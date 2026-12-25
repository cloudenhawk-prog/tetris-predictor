/**
 * How likely a model is to reach the goal: 56,000 points in one round, with at most
 * 10 Little Bells and 3 rounds in total (else the best single round counts).
 *
 *   npm run evaluate-bells -- --weights path/to/weights.json --games 28 --workers 8
 *
 * Plays simulated games with unlimited bells, using one only when nothing else survives,
 * and notes when each is needed. Attempts are then drawn from those games. Use the same
 * `--first-seed` to compare models. A game takes a minute or two per worker.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cpus } from "node:os";
import { parseArgs } from "node:util";
import { HOLD, isRefillRequired, resolvePlayerMove, settle, splitBlock } from "@/domain/puzzle/engine";
import { BombClock, DEFAULT_ROW_GENERATION, createRng, generateRow } from "@/domain/puzzle/row-generator";
import { type SearchedMove, bestRescueSplit, searchMoves } from "@/application/puzzle/planning/move-search";
import { thresholdsFor } from "@/bot/safety";
import { refillUntilPlayable } from "@/training/game-simulation";
import { NeuralBoardValueModel, type ValueNetworkFile } from "@/infrastructure/puzzle/value-network/neural-board-value-model";

const { values: args } = parseArgs({
  options: {
    weights: { type: "string", default: "src/infrastructure/puzzle/value-network/weights.json" },
    games: { type: "string", default: "28" },
    workers: { type: "string", default: String(Math.max(1, cpus().length - 1)) },
    "first-seed": { type: "string", default: "1000" },
    /** Simulated futures per compared move on boards that aren't Very safe. */
    rounds: { type: "string", default: "6" },
    bells: { type: "string", default: "10" },
    attempts: { type: "string", default: "3" },
    /** Internal: play these seeds and print one JSON line per game. */
    seeds: { type: "string" },
  },
});

/** Real games score about 47.4 points per turn (45,476 in 959 turns). */
const POINTS_PER_TURN = 47.4;
const GOAL_TURNS = Math.ceil(56_000 / POINTS_PER_TURN);
/** Played past the goal, so the last gap between bells is known. */
const MAX_TURNS = GOAL_TURNS + 120;
const MAX_SPLITS_PER_TURN = 3;

interface Game {
  seed: number;
  /** Rows survived with unlimited bells. */
  turns: number;
  /** Turns at which a bell was needed. */
  bells: number[];
}

function playWithBells(seed: number, model: NeuralBoardValueModel, verySafe: number, rounds: number): Game {
  const rng = createRng(seed);
  const pick = createRng(seed ^ 0x5bd1e995);
  const rows = DEFAULT_ROW_GENERATION;
  const bombs = new BombClock(rng, rows);
  const nextRow = (turn: number) => generateRow(rng, turn, rows, bombs.isDue(turn));
  let { blocks, turn, lost } = refillUntilPlayable([], 0, rng, rows, bombs);
  const bells: number[] = [];
  while (!lost && turn < MAX_TURNS) {
    const incoming = nextRow(turn);
    let move = HOLD;
    for (let splits = 0; !isRefillRequired(blocks, false); splits++) {
      const searchSeed = Math.floor(pick() * 2 ** 32);
      let ranking: SearchedMove[] = [];
      let round = 0;
      // Think only when the network isn't sure the board is safe, as the bot does.
      for (const latest of searchMoves(blocks, incoming, turn, model, searchSeed, { candidates: 6, depth: 3, rescueSplits: true })) {
        ranking = latest;
        const best = ranking[0];
        if (round++ >= rounds || (best && !best.result.lost && best.value >= verySafe)) break;
      }
      const best = ranking[0];
      if (best && !best.result.lost) {
        move = best.move;
        break;
      }
      const rescue = splits < MAX_SPLITS_PER_TURN ? bestRescueSplit(blocks, incoming, turn, model, searchSeed) : null;
      if (!rescue) return { seed, turns: turn, bells };
      bells.push(turn);
      blocks = settle(splitBlock(blocks, rescue.block.id)).blocks;
      move = HOLD;
    }
    const firstRefill = turn + 1;
    const result = resolvePlayerMove(blocks, move, incoming, (i) => nextRow(firstRefill + i));
    blocks = result.blocks;
    lost = result.lost;
    turn += result.steps.length;
  }
  return { seed, turns: turn, bells };
}

/** Chance of the goal and the mean best round, not using a bell before `from` except in the last round. */
function attempt(games: Game[], from: number, bellBudget: number, attempts: number, draws = 20_000) {
  const rng = createRng(4242);
  const pick = <T>(items: T[]) => items[Math.floor(rng() * items.length)]!;
  const firsts = games.map((g) => g.bells[0] ?? g.turns);
  const gaps = games.flatMap((g) => g.bells.map((t, i) => (g.bells[i + 1] ?? g.turns) - t));
  let reached = 0;
  let bestTurns = 0;
  for (let n = 0; n < draws; n++) {
    let bells = bellBudget;
    let best = 0;
    for (let left = attempts; left > 0 && best < GOAL_TURNS; left--) {
      let turn = pick(firsts);
      while (turn < GOAL_TURNS && bells > 0 && (left === 1 || turn >= from)) {
        bells--;
        turn += pick(gaps);
      }
      best = Math.max(best, Math.min(turn, GOAL_TURNS));
    }
    if (best >= GOAL_TURNS) reached++;
    bestTurns += best;
  }
  return { chance: reached / draws, bestScore: (bestTurns / draws) * POINTS_PER_TURN };
}

if (args.seeds) {
  const model = NeuralBoardValueModel.fromFile(JSON.parse(readFileSync(args.weights, "utf8")) as ValueNetworkFile);
  const { verySafe } = thresholdsFor(args.weights).thresholds;
  for (const seed of args.seeds.split(",").map(Number)) {
    console.log(JSON.stringify(playWithBells(seed, model, verySafe, Number(args.rounds))));
  }
} else {
  const workers = Math.min(Number(args.workers), Number(args.games));
  const seeds = Array.from({ length: Number(args.games) }, (_, i) => Number(args["first-seed"]) + i);
  if (!thresholdsFor(args.weights).calibrated) console.log("No safety thresholds for these weights: run calibrate-safety first for a fair test.");
  const output = await Promise.all(
    Array.from({ length: workers }, async (_, w) => {
      const own = seeds.filter((_, i) => i % workers === w).join(",");
      const script = [fileURLToPath(import.meta.url), "--seeds", own, "--weights", args.weights, "--rounds", args.rounds];
      const child = spawn(process.execPath, [...process.execArgv, ...script], { stdio: ["ignore", "pipe", "inherit"] });
      let text = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => (text += chunk));
      const code = await new Promise((done) => child.on("close", done));
      if (code !== 0) throw new Error(`A worker failed (exit code ${code})`);
      return text;
    }),
  );
  const games = output.join("").trim().split("\n").map((line) => JSON.parse(line) as Game);
  const needed = games.map((g) => g.bells.filter((t) => t < GOAL_TURNS).length).sort((a, b) => a - b);
  const mean = needed.reduce((a, b) => a + b, 0) / games.length;
  const error = Math.sqrt(needed.reduce((n, b) => n + (b - mean) ** 2, 0) / Math.max(1, games.length - 1) / games.length);
  console.log(`${games.length} games to turn ${GOAL_TURNS} (56,000 points): ${mean.toFixed(1)} ± ${error.toFixed(1)} bells each (${needed.join(" ")})`);
  if (games.some((g) => g.bells.length)) {
    const [budget, attempts] = [Number(args.bells), Number(args.attempts)];
    const options = [0, 100, 150, 200, 250, 300, 350, 400, 450, 500].map((from) => ({ from, ...attempt(games, from, budget, attempts) }));
    const best = options.reduce((a, b) => (b.chance > a.chance ? b : a));
    console.log(
      `With ${budget} bells and ${attempts} rounds: ${(100 * best.chance).toFixed(0)}% chance of the goal, best round ${Math.round(best.bestScore)} on average` +
        ` (no bells before turn ${best.from}, except in the last round)`,
    );
  }
}
