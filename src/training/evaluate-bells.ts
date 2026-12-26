/**
 * How likely a model is to reach the goal: 56,000 points in one round, with at most
 * 10 Little Bells and 3 rounds in total (else the best single round counts).
 *
 *   npm run evaluate-bells -- --weights path/to/weights.json --games 28 --workers 11
 *   npm run evaluate-bells -- --rules bot,none     # rules to compare
 *
 * Plays whole simulated sessions with the bot's search. Rules:
 * - `bot`: today's rules (src/bot/main.ts, src/bot/reload.ts): restart on a lost board while that's
 *   cheaper than a bell, restart early when the next turn or the search looks bad, and look for a
 *   better row before a bell.
 * - `three-way`: the model weighs playing, a restart and a bell by their prices (docs/model.md);
 *   only for models trained with prices, and their default.
 * - `none`: bells only, on a lost board.
 * `--from recording.json` continues a real game from its last board, to compare what each model spends.
 * From 56,000 on nothing is spent. Use the same `--first-seed` to compare models.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cpus } from "node:os";
import { parseArgs } from "node:util";
import { type Block, HOLD, ROWS, type RowCell, isRefillRequired, resolvePlayerMove, settle, splitBlock } from "@/domain/puzzle/engine";
import { BombClock, GiftClock, DEFAULT_ROW_GENERATION, createRng, generateRow, historyOf, rowsUntilDog } from "@/domain/puzzle/row-generator";
import { DEFAULT_PLANNER_OPTIONS } from "@/application/puzzle/planning/move-planner";
import { type MoveSearchOptions, type SearchedMove, bestRescueSplit, searchMoves } from "@/application/puzzle/planning/move-search";
import { BELL_PRICE, RESTART_PRICE } from "@/application/puzzle/planning/prices";
import { chooseThreeWay } from "@/application/puzzle/planning/three-way";
import { thresholdsFor } from "@/bot/safety";
import {
  BELL_WORTH,
  HOPELESS,
  MAX_BELL_ROW_RESTARTS,
  MAX_EARLY_RESTARTS,
  MIN_BETTER_ROWS,
  MIN_SAFER,
  PLANNED_REDRAWS,
  RECENT_TURNS,
  RISKY,
  bellRow,
  chanceNewRowHelps,
  newRowSafety,
  restartNow,
  restartsNeeded,
  shouldRestart,
} from "@/bot/reload";
import { decideLostBoard } from "@/bot/lost-board";
import { nextDogTurn } from "@/bot/three-way";
import type { RecordingSession } from "@/features/puzzle/recording/game-recording";
import { refillUntilPlayable } from "@/training/game-simulation";
import { type RealBoard, toBlocks } from "@/training/real-boards";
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
    /** Rules to compare: bot, three-way, none. Default: three-way for models with prices, else bot. */
    rules: { type: "string" },
    bells: { type: "string", default: "10" },
    attempts: { type: "string", default: "3" },
    /** Points that count as reached; lower it for a quick check. */
    goal: { type: "string", default: "56000" },
    /** Continue this real game from its last board, instead of whole rounds (use with --attempts 1). */
    from: { type: "string" },
    /** Restart price a priced model is told, to restart sooner (lower) or later. The total cost still counts the real price. */
    "restart-price": { type: "string", default: String(RESTART_PRICE) },
    /** Internal: play these `rules/seed` jobs and print one JSON line per session. */
    jobs: { type: "string" },
  },
});

type Rules = "bot" | "three-way" | "none";
const RULES: Record<Rules, string> = { bot: "today's bot rules", "three-way": "three-way choice", none: "no restarts" };

/** Real games score about 47.4 points per turn (45,476 in 959 turns). */
const POINTS_PER_TURN = 47.4;
const FROM = args.from ? lastBoard(args.from) : null;
const GOAL_TURNS = (FROM?.turn ?? 0) + Math.ceil((Number(args.goal) - (FROM?.score ?? 0)) / POINTS_PER_TURN);
const MAX_SPLITS_PER_TURN = 3;
/** Restarts on one turn, standing for "no limit" (a row that fits nearly always comes well before). */
const MAX_RESTARTS_PER_TURN = 1000;
/** Measured in real games. */
const SECONDS_PER_TURN = 12;
const SECONDS_PER_RESTART = 136;

/** Where a recorded game stands: its last board, turn, score and next dog. */
function lastBoard(path: string) {
  const { turns } = JSON.parse(readFileSync(path, "utf8")) as RecordingSession;
  const last = turns.at(-1)!;
  const turn = last.turn + 1 + (last.refillPushes ?? 0);
  const score = [...turns].reverse().find((t) => t.scoreAfter != null)?.scoreAfter ?? 0;
  const dog = nextDogTurn(turns, turn);
  return { board: last.boardAfter, rows: turns.slice(-10), turn, score, nextDog: dog === null ? undefined : turn + rowsUntilDog(dog, turn) };
}

const TOLD_PRICE = Number(args["restart-price"]);
if (!(TOLD_PRICE > 0)) throw new Error("--restart-price must be above 0");

interface Session {
  rules: Rules;
  seed: number;
  /** Turns reached in each round played (capped at the goal). */
  rounds: number[];
  /** Turns played in all rounds. */
  turns: number;
  bells: number;
  /** Restarts on lost boards, and early ones. */
  restarts: number;
  early: number;
  /** In the first round: the turn of the first bell (or the round's end). */
  firstBell: number;
  /** The bad stretches: most restarts on one board, and turns with the stack at 9 rows or more. */
  worstBoard: number;
  highTurns: number;
}

function playSession(rules: Rules, seed: number, model: NeuralBoardValueModel, verySafe: number): Session {
  const pick = createRng(seed ^ 0x5bd1e995);
  const newSeed = () => Math.floor(pick() * 2 ** 32);
  const rows = DEFAULT_ROW_GENERATION;
  const planner = { ...DEFAULT_PLANNER_OPTIONS, returnConfig: model.returnConfig };
  const session: Session = { rules, seed, rounds: [], turns: 0, bells: 0, restarts: 0, early: 0, firstBell: 0, worstBoard: 0, highTurns: 0 };
  let bellsLeft = Number(args.bells);
  const [maxRounds, minRounds] = [Number(args.rounds), Number(args["min-rounds"])];
  /** Thinks at least a little on every board, more when the network isn't sure it's safe. */
  let history = historyOf([]);
  const think = (blocks: Block[], incoming: RowCell[], turn: number, options: Partial<MoveSearchOptions>): SearchedMove | undefined => {
    let ranking: SearchedMove[] = [];
    let n = 0;
    for (const latest of searchMoves(blocks, incoming, turn, model, newSeed(), { candidates: 6, depth: 3, searchAlone: true, history, ...options }, planner)) {
      ranking = latest;
      const best = ranking[0];
      if (n++ >= maxRounds || (n > minRounds && best && !best.result.lost && best.value >= verySafe)) break;
    }
    return ranking[0];
  };

  for (let round = 0; round < Number(args.attempts); round++) {
    // The same games for all rules and models: the rows come from the seed and round alone.
    const rng = createRng(seed * 31 + round);
    const bombs = new BombClock(rng, rows, FROM?.turn ?? 0, FROM?.nextDog);
    history = historyOf(FROM?.rows ?? []);
    const gifts = new GiftClock(rng, FROM?.turn ?? 0);
    let { blocks, turn, lost } = refillUntilPlayable(FROM ? toBlocks({ turn: FROM.turn, blocks: FROM.board as RealBoard["blocks"] }) : [], FROM?.turn ?? 0, rng, rows, bombs, history);
    let firstBell: number | null = null;
    /** The turns of this round's restarts. */
    let restartTurns: number[] = [];
    const recent = () => restartTurns.filter((t) => t > turn - RECENT_TURNS).length;

    while (!lost && turn < GOAL_TURNS) {
      const nextDog = bombs.nextTurn;
      // Asked once a turn: asking moves the clock on, and a restart must not lose the dog.
      const bombDue = bombs.isDue(turn);
      let incoming: RowCell[] = generateRow(rng, turn, rows, bombDue, history);
      let splits = 0;
      let bellRowTries = 0;
      let move: SearchedMove | null = null;
      const triedNow = () => restartTurns.filter((t) => t === turn).length;
      const restart = (kind: "restarts" | "early") => {
        restartTurns.push(turn);
        session[kind]++;
        incoming = generateRow(rng, turn, rows, bombDue, history);
      };
      const ringBell = (block: Block) => {
        firstBell ??= turn;
        bellsLeft--;
        session.bells++;
        splits++;
        // Restarts before a bell don't count towards the next one.
        restartTurns = [];
        blocks = settle(splitBlock(blocks, block.id)).blocks;
      };

      for (;;) {
        const bellAllowed = bellsLeft > 0 && splits < MAX_SPLITS_PER_TURN;
        if (isRefillRequired(blocks, false)) break;

        if (rules === "three-way") {
          const conditions = { restart: TOLD_PRICE, bell: bellAllowed ? BELL_PRICE : null, nextDog };
          model.conditions = conditions;
          model.history = history;
          const choice = chooseThreeWay(blocks, incoming, turn, model, conditions, newSeed(), planner);
          if (!choice || choice.planned.every((p) => p.result.lost)) {
            // As in src/bot/three-way.ts.
            const best = decideLostBoard(blocks, incoming, turn, model, conditions, triedNow(), newSeed(), planner);
            if (best.kind === "restart") {
              restart("restarts");
              continue;
            }
            if (best.kind === "bell") {
              ringBell(best.block);
              continue;
            }
            lost = true;
            break;
          }
          if (choice.kind === "bell") {
            ringBell(choice.block);
            continue;
          }
          if (choice.kind === "restart" && triedNow() < MAX_EARLY_RESTARTS) {
            restart("early");
            continue;
          }
          const best = think(blocks, incoming, turn, { conditions });
          move = best && !best.result.lost ? best : null;
          lost = move === null;
          break;
        }

        const redraws = rules === "bot" ? PLANNED_REDRAWS : 0;
        const best = think(blocks, incoming, turn, { rescueSplits: bellAllowed && redraws === 0, redraws });
        const allowed = redraws > 0 && (!bellAllowed || recent() < BELL_WORTH);
        if (best && !best.result.lost) {
          if (allowed) {
            // As restartEarly in main.ts.
            const needed = Math.min(bellAllowed ? BELL_WORTH : HOPELESS, restartsNeeded(best.result.blocks, turn + best.result.steps.length, newSeed()));
            const risk = best.samples > 0 ? best.losses / best.samples : 0;
            if (
              triedNow() < MAX_RESTARTS_PER_TURN &&
              ((needed >= 2 && restartNow(blocks, turn, needed, newSeed()).restart) ||
                (risk >= RISKY &&
                  triedNow() < MAX_EARLY_RESTARTS &&
                  newRowSafety(blocks, incoming, turn, model, newSeed(), { bells: false, redraws, depth: 4 }).share >= MIN_SAFER))
            ) {
              restart("early");
              continue;
            }
          }
          move = best;
          break;
        }
        // Lost, as reloadForNewRow in main.ts.
        const rescue = bellAllowed ? bestRescueSplit(blocks, incoming, turn, model, newSeed(), planner) : null;
        if (redraws > 0 && triedNow() < MAX_RESTARTS_PER_TURN) {
          const chance = chanceNewRowHelps(blocks, turn, newSeed());
          if (shouldRestart({ bellWorth: BELL_WORTH, recent: recent(), chance, bellAllowed: rescue !== null })) {
            restart("restarts");
            continue;
          }
          if (rescue && bellRowTries < MAX_BELL_ROW_RESTARTS) {
            const row = bellRow(blocks, incoming, turn, model, newSeed());
            if (row.value < verySafe && row.better >= MIN_BETTER_ROWS) {
              bellRowTries++;
              restart("restarts");
              continue;
            }
          }
        }
        if (!rescue) {
          lost = true;
          break;
        }
        ringBell(rescue.block);
      }
      session.worstBoard = Math.max(session.worstBoard, triedNow());
      if (lost) break;
      if (blocks.some((b) => b.row <= ROWS - 9)) session.highTurns++;
      const firstRefill = turn + 1;
      const pushed = gifts.mark(turn, history.push(turn, incoming));
      const result = resolvePlayerMove(blocks, move?.move ?? HOLD, pushed, (i) => gifts.mark(firstRefill + i, history.push(firstRefill + i, generateRow(rng, firstRefill + i, rows, bombs.isDue(firstRefill + i), history))));
      blocks = result.blocks;
      lost = result.lost;
      turn += result.steps.length;
    }
    if (round === 0) session.firstBell = firstBell ?? turn;
    session.rounds.push(Math.min(turn, GOAL_TURNS));
    session.turns += turn - (FROM?.turn ?? 0);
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
    const [rules, seed] = job.split("/");
    console.log(JSON.stringify(playSession(rules as Rules, Number(seed), model, verySafe)));
  }
} else {
  const { priced } = NeuralBoardValueModel.fromFile(JSON.parse(readFileSync(args.weights, "utf8")) as ValueNetworkFile);
  const settings = (args.rules ?? (priced ? "three-way" : "bot")).split(",") as Rules[];
  for (const rules of settings) {
    if (!(rules in RULES)) throw new Error(`Unknown rules "${rules}": use ${Object.keys(RULES).join(", ")}`);
    if (rules === "three-way" && !priced) throw new Error("three-way needs a model trained with prices (npm run train -- --priced)");
  }
  const seeds = Array.from({ length: Number(args.games) }, (_, i) => Number(args["first-seed"]) + i);
  const jobs = settings.flatMap((s) => seeds.map((seed) => `${s}/${seed}`));
  const workers = Math.min(Number(args.workers), jobs.length);
  if (!thresholdsFor(args.weights).calibrated) console.log("No safety thresholds for these weights: run calibrate-safety first for a fair test.");
  const started = Date.now();
  const output = await Promise.all(
    Array.from({ length: workers }, async (_, w) => {
      const own = jobs.filter((_, i) => i % workers === w).join(",");
      const script = [fileURLToPath(import.meta.url), "--jobs", own, "--weights", args.weights, "--rounds", args.rounds, "--min-rounds", args["min-rounds"], "--bells", args.bells, "--attempts", args.attempts, "--goal", args.goal, "--restart-price", args["restart-price"], ...(args.from ? ["--from", args.from] : [])];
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
    `${args.weights}: ${seeds.length} sessions per rule set (seeds ${seeds[0]}-${seeds.at(-1)}), ${args.bells} bells, ${args.attempts} rounds,` +
      ` search ${args["min-rounds"]}-${args.rounds} rounds, told restart price ${TOLD_PRICE}, ${((Date.now() - started) / 60_000).toFixed(1)} min`,
  );
  for (const setting of settings) {
    const own = sessions.filter((s) => s.rules === setting);
    const best = own.map((s) => (FROM?.score ?? 0) + (Math.max(...s.rounds) - (FROM?.turn ?? 0)) * POINTS_PER_TURN);
    const reached = own.filter((s) => Math.max(...s.rounds) >= GOAL_TURNS).length;
    const hours = own.map((s) => (s.turns * SECONDS_PER_TURN + (s.restarts + s.early) * SECONDS_PER_RESTART) / 3600);
    // What it all cost in turns: the measure to compare models by, among those that reach the goal.
    const cost = own.map((s) => s.turns + (s.restarts + s.early) * RESTART_PRICE + s.bells * BELL_PRICE);
    console.log(
      `  ${RULES[setting].padEnd(18)} goal ${reached}/${own.length} (${Math.round((100 * reached) / own.length)}%),` +
        ` total cost ${Math.round(mean(cost))} ± ${Math.round(stderr(cost))} turns,` +
        ` best round ${Math.round(mean(best))} ± ${Math.round(stderr(best))},` +
        ` ${mean(own.map((s) => s.bells)).toFixed(1)} bells, ${mean(own.map((s) => s.restarts)).toFixed(1)} restarts on lost boards + ${mean(own.map((s) => s.early)).toFixed(1)} early,` +
        ` ${mean(own.map((s) => s.rounds.length)).toFixed(1)} rounds, ${mean(hours).toFixed(1)} hours of play; first bell at turn ${Math.round(mean(own.map((s) => s.firstBell)))}`,
    );
    const at = (list: number[], share: number) => Math.round([...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(share * list.length))] ?? 0);
    const worst = own.map((s) => s.worstBoard);
    const high = (100 * mean(own.map((s) => s.highTurns))) / Math.max(1, mean(own.map((s) => s.turns)));
    console.log(
      `    bad stretches: middle session cost ${at(cost, 0.5)}, worst tenth ${at(cost, 0.9)} or more; most restarts on one board: ${at(worst, 0.5)} in the middle session, ${at(worst, 1)} at worst;` +
        ` stack at 9 rows or more in ${high.toFixed(1)}% of turns`,
    );
  }
}
