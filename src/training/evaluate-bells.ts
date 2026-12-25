/**
 * How likely a model is to reach the goal: 56,000 points in one round, with at most
 * 10 Little Bells and 3 rounds in total (else the best single round counts).
 *
 *   npm run evaluate-bells -- --weights path/to/weights.json --games 28 --workers 11
 *   npm run evaluate-bells -- --restarts 0:0,5:5,5:-1      # restart settings to compare
 *
 * Plays whole simulated sessions as the bot does (src/bot/main.ts, src/bot/reload.ts): the
 * search counts on a bell only while one may be used (`rescueSplits`) and on the restarts the
 * settings allow (`redraws`); on a lost board it restarts for a new Next Row (`shouldRestart`),
 * then uses a bell, then restarts more; on a board that isn't lost yet but often loses it restarts
 * early (`newRowSafety`); from 56,000 on nothing is spent. A restart setting `first:after` is
 * restarts before a bell and more once no bell may be used (-1: no limit). Use the same
 * `--first-seed` to compare models.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cpus } from "node:os";
import { parseArgs } from "node:util";
import { type Block, HOLD, type RowCell, isRefillRequired, resolvePlayerMove, settle, splitBlock } from "@/domain/puzzle/engine";
import { BombClock, DEFAULT_ROW_GENERATION, createRng, generateRow } from "@/domain/puzzle/row-generator";
import { type SearchedMove, bestRescueSplit, searchMoves } from "@/application/puzzle/planning/move-search";
import { thresholdsFor } from "@/bot/safety";
import {
  MAX_EARLY_RESTARTS,
  MIN_SAFER,
  PLANNED_REDRAWS,
  RISKY,
  chanceNewRowHelps,
  newRowSafety,
} from "@/bot/reload";
import { refillUntilPlayable } from "@/training/game-simulation";
import { NeuralBoardValueModel, type ValueNetworkFile } from "@/infrastructure/puzzle/value-network/neural-board-value-model";

const { values: args } = parseArgs({
  options: {
    weights: { type: "string", default: "src/infrastructure/puzzle/value-network/weights.json" },
    games: { type: "string", default: "28" },
    workers: { type: "string", default: String(Math.max(1, cpus().length - 1)) },
    "first-seed": { type: "string", default: "1000" },
    /** Simulated futures per compared move on boards that aren't Very safe. */
    rounds: { type: "string", default: "20" },
    /** Simulated futures per compared move even on Very safe boards (the bot always thinks a while). */
    "min-rounds": { type: "string", default: "4" },
    /** Restart settings to compare, `first:after` (after -1: no limit). */
    restarts: { type: "string", default: "0:0,0:5,5:5,5:-1" },
    bells: { type: "string", default: "10" },
    attempts: { type: "string", default: "3" },
    /** Internal: play these `setting/seed` jobs and print one JSON line per session. */
    jobs: { type: "string" },
  },
});

/**
 * The bot's restart rules as of 25 December, 18:20 (kept here: the bot has since moved to a per-board
 * choice between a restart and a bell, `restartNow` / `bellRow` in reload.ts, which this doesn't follow yet).
 */
const UNLIMITED = -1;
const MIN_HELP = 0.1;
const MIN_HELP_NO_BELL = 0.01;
interface RestartRules {
  first: number;
  after: number;
}
function shouldRestart({ first, after }: RestartRules, tried: number, bellAllowed: boolean, chance: number): boolean {
  const limit = bellAllowed ? first : after === UNLIMITED ? Infinity : first + after;
  return tried < limit && chance >= (bellAllowed ? MIN_HELP : MIN_HELP_NO_BELL);
}

/** Real games score about 47.4 points per turn (45,476 in 959 turns). */
const POINTS_PER_TURN = 47.4;
const GOAL_TURNS = Math.ceil(56_000 / POINTS_PER_TURN);
const MAX_SPLITS_PER_TURN = 3;
/** Restarts on one lost board, standing for "no limit" (a row that fits nearly always comes well before). */
const MAX_RESTARTS_PER_BOARD = 1000;
/** A board's layout, to tell when restarts on it start again from 0 (as the bot does). */
const layoutKey = (blocks: Block[]) => blocks.map((b) => `${b.row},${b.col},${b.w}${b.bomb ? "b" : ""}`).sort().join(" ");

interface Session {
  setting: string;
  seed: number;
  /** Turns reached in each round played (capped at the goal). */
  rounds: number[];
  bells: number;
  /** Restarts on lost boards, and early ones. */
  restarts: number;
  early: number;
  /** In the first round: the turn of the first bell (or the round's end). */
  firstBell: number;
}

const parseRules = (text: string): RestartRules => {
  const [first, after] = text.split(":").map(Number);
  return { first: first ?? 0, after: after ?? 0 };
};
const label = ({ first, after }: RestartRules) =>
  first === 0 && after === 0 ? "no restarts" : `${first} before a bell, ${after === UNLIMITED ? "no limit" : after} after`;

function playSession(setting: string, seed: number, model: NeuralBoardValueModel, verySafe: number): Session {
  const rules = parseRules(setting);
  const pick = createRng(seed ^ 0x5bd1e995);
  const rows = DEFAULT_ROW_GENERATION;
  const session: Session = { setting, seed, rounds: [], bells: 0, restarts: 0, early: 0, firstBell: 0 };
  let bellsLeft = Number(args.bells);
  const [maxRounds, minRounds] = [Number(args.rounds), Number(args["min-rounds"])];

  for (let round = 0; round < Number(args.attempts); round++) {
    // The same games for every setting and model: the rows come from the seed and round alone.
    const rng = createRng(seed * 31 + round);
    const bombs = new BombClock(rng, rows);
    const nextRow = (turn: number) => generateRow(rng, turn, rows, bombs.isDue(turn));
    let { blocks, turn, lost } = refillUntilPlayable([], 0, rng, rows, bombs);
    let firstBell: number | null = null;
    /** Restarts tried on the current board (a new board starts again from 0, as in the bot). */
    const board = { key: "", tried: 0 };
    const triedHere = (b: Block[]) => {
      const key = `${turn} ${layoutKey(b)}`;
      if (board.key !== key) Object.assign(board, { key, tried: 0 });
      return board.tried;
    };

    while (!lost && turn < GOAL_TURNS) {
      // Asked once a turn: asking moves the clock on, and a restart must not lose the dog.
      const bombDue = bombs.isDue(turn);
      const redraw = () => generateRow(rng, turn, rows, bombDue);
      let incoming: RowCell[] = redraw();
      let splits = 0;
      let move: SearchedMove | null = null;
      for (;;) {
        const bellAllowed = bellsLeft > 0 && splits < MAX_SPLITS_PER_TURN;
        const redraws = Math.min(PLANNED_REDRAWS, bellAllowed ? rules.first : rules.after === UNLIMITED ? PLANNED_REDRAWS : rules.first + rules.after);
        const searchSeed = Math.floor(pick() * 2 ** 32);
        if (isRefillRequired(blocks, false)) break;
        let ranking: SearchedMove[] = [];
        let n = 0;
        // Thinks at least a little on every board, more when the network isn't sure it's safe.
        for (const latest of searchMoves(blocks, incoming, turn, model, searchSeed, { candidates: 6, depth: 3, rescueSplits: bellAllowed, redraws, searchAlone: true })) {
          ranking = latest;
          const best = ranking[0];
          if (n++ >= maxRounds || (n > minRounds && best && !best.result.lost && best.value >= verySafe)) break;
        }
        const best = ranking[0];
        if (best && !best.result.lost) {
          // Not lost, but often losing: restart while another row can still save the board.
          const risk = best.samples > 0 ? best.losses / best.samples : 0;
          if (redraws > 0 && risk >= RISKY) {
            const limit = Math.min(MAX_EARLY_RESTARTS, bellAllowed ? rules.first : rules.after === UNLIMITED ? Infinity : rules.first + rules.after);
            if (triedHere(blocks) < limit) {
              const { share } = newRowSafety(blocks, incoming, turn, model, searchSeed, { bells: bellAllowed, redraws, depth: 4 });
              if (share >= MIN_SAFER) {
                board.tried++;
                session.early++;
                incoming = redraw();
                continue;
              }
            }
          }
          move = best;
          break;
        }
        // Lost: restarts first, then a bell, then more restarts.
        const rescue = bellAllowed ? bestRescueSplit(blocks, incoming, turn, model, searchSeed) : null;
        const chance = rules.first > 0 || rules.after !== 0 ? chanceNewRowHelps(blocks, turn, searchSeed) : 0;
        if (triedHere(blocks) < MAX_RESTARTS_PER_BOARD && shouldRestart(rules, board.tried, rescue !== null, chance)) {
          board.tried++;
          session.restarts++;
          incoming = redraw();
          continue;
        }
        if (!rescue) {
          lost = true;
          break;
        }
        firstBell ??= turn;
        bellsLeft--;
        session.bells++;
        splits++;
        blocks = settle(splitBlock(blocks, rescue.block.id)).blocks;
      }
      if (lost) break;
      const firstRefill = turn + 1;
      const result = resolvePlayerMove(blocks, move?.move ?? HOLD, incoming, (i) => nextRow(firstRefill + i));
      blocks = result.blocks;
      lost = result.lost;
      turn += result.steps.length;
    }
    if (round === 0) session.firstBell = firstBell ?? turn;
    session.rounds.push(Math.min(turn, GOAL_TURNS));
    if (turn >= GOAL_TURNS) break;
  }
  return session;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const stderr = (xs: number[]) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((n, x) => n + (x - m) ** 2, 0) / Math.max(1, xs.length - 1) / Math.max(1, xs.length));
};

if (args.jobs) {
  const model = NeuralBoardValueModel.fromFile(JSON.parse(readFileSync(args.weights, "utf8")) as ValueNetworkFile);
  const { verySafe } = thresholdsFor(args.weights).thresholds;
  for (const job of args.jobs.split(",")) {
    const [setting, seed] = job.split("/");
    console.log(JSON.stringify(playSession(setting!, Number(seed), model, verySafe)));
  }
} else {
  const settings = args.restarts.split(",");
  const seeds = Array.from({ length: Number(args.games) }, (_, i) => Number(args["first-seed"]) + i);
  const jobs = settings.flatMap((s) => seeds.map((seed) => `${s}/${seed}`));
  const workers = Math.min(Number(args.workers), jobs.length);
  if (!thresholdsFor(args.weights).calibrated) console.log("No safety thresholds for these weights: run calibrate-safety first for a fair test.");
  const started = Date.now();
  const output = await Promise.all(
    Array.from({ length: workers }, async (_, w) => {
      const own = jobs.filter((_, i) => i % workers === w).join(",");
      const script = [fileURLToPath(import.meta.url), "--jobs", own, "--weights", args.weights, "--rounds", args.rounds, "--min-rounds", args["min-rounds"], "--bells", args.bells, "--attempts", args.attempts];
      const child = spawn(process.execPath, [...process.execArgv, ...script], { stdio: ["ignore", "pipe", "inherit"] });
      let text = "";
      child.stdout.setEncoding("utf8").on("data", (chunk: string) => (text += chunk));
      const code = await new Promise((done) => child.on("close", done));
      if (code !== 0) throw new Error(`A worker failed (exit code ${code})`);
      return text;
    }),
  );
  const sessions = output.join("").trim().split("\n").map((line) => JSON.parse(line) as Session);
  console.log(
    `${args.weights}: ${seeds.length} sessions per setting (seeds ${seeds[0]}-${seeds.at(-1)}), ${args.bells} bells, ${args.attempts} rounds,` +
      ` search ${args["min-rounds"]}-${args.rounds} rounds, ${((Date.now() - started) / 60_000).toFixed(1)} min`,
  );
  for (const setting of settings) {
    const own = sessions.filter((s) => s.setting === setting);
    const best = own.map((s) => Math.max(...s.rounds) * POINTS_PER_TURN);
    const reached = own.filter((s) => Math.max(...s.rounds) >= GOAL_TURNS).length;
    const pass375 = own.filter((s) => s.firstBell >= 375).length;
    console.log(
      `  ${label(parseRules(setting)).padEnd(32)} goal ${reached}/${own.length} (${Math.round((100 * reached) / own.length)}%),` +
        ` best round ${Math.round(mean(best))} ± ${Math.round(stderr(best))},` +
        ` ${mean(own.map((s) => s.bells)).toFixed(1)} bells, ${mean(own.map((s) => s.restarts)).toFixed(1)} restarts on lost boards + ${mean(own.map((s) => s.early)).toFixed(1)} early,` +
        ` ${mean(own.map((s) => s.rounds.length)).toFixed(1)} rounds; first bell past turn 375 in ${pass375}/${own.length}`,
    );
  }
}
