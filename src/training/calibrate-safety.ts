/**
 * Calibrates a model's safety thresholds (see `src/bot/safety.ts`) on the real boards of
 * the bot's recordings, and saves them under a hash of its weights:
 *
 *   npm run calibrate-safety -- --weights src/infrastructure/puzzle/value-network/weights-after-real-rows.json
 *
 * Each model has its own value scale, so thresholds are matched to a reference model
 * (default: the first one, `weights-before-real-rows.json`, whose thresholds are the
 * defaults): on the same real boards, each of the model's thresholds flags the same share
 * of boards as the reference's does. A level then means as much (and comes as often) with
 * either model. The value of a board is the network's value of its best surviving move.
 * It also prints how often each threshold flags the turns just before a split.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_PLANNER_OPTIONS, planMoves } from "@/application/puzzle/planning/move-planner";
import { BELL_PRICE, RESTART_PRICE } from "@/application/puzzle/planning/prices";
import type { Block } from "@/domain/puzzle/engine";
import { DEFAULT_THRESHOLDS, type SafetyThresholds, type SavedThresholds, THRESHOLDS_FILE, modelId } from "@/bot/safety";
import type { RecordingSession } from "@/features/puzzle/recording/game-recording";
import {
  NeuralBoardValueModel,
  type ValueNetworkFile,
} from "@/infrastructure/puzzle/value-network/neural-board-value-model";

const DIR = "src/infrastructure/puzzle/value-network/";
const { values: args } = parseArgs({
  options: {
    weights: { type: "string", default: `${DIR}weights.json` },
    reference: { type: "string", default: `${DIR}weights-before-real-rows.json` },
    recordings: { type: "string", default: "recordings" },
    "dry-run": { type: "boolean", default: false },
  },
});

interface Board {
  blocks: Block[];
  next: { id: number; col: number; w: number }[];
  turn: number;
  beforeSplit: boolean;
}

/** Every recorded bot board, and whether a split came within 3 turns after it. */
const boards: Board[] = [];
for (const name of readdirSync(args.recordings).filter((f) => f.endsWith(".json"))) {
  const session = JSON.parse(readFileSync(join(args.recordings, name), "utf8")) as RecordingSession;
  if (session.source !== "bot") continue;
  const splits = session.events.flatMap((e) => (e.type === "block-split" ? [e.turn] : []));
  for (const t of session.turns) {
    if (t.kind !== "player") continue;
    boards.push({
      blocks: t.board.map(([row, col, w, bomb], i) => ({ id: i + 1, row, col, w, bomb: Boolean(bomb) })),
      next: t.nextRow.map(([col, w], i) => ({ id: 100 + i, col, w })),
      turn: t.turn,
      beforeSplit: splits.some((s) => s >= t.turn && s - t.turn <= 3),
    });
  }
}
const ordinaryCount = boards.filter((b) => !b.beforeSplit).length;
if (ordinaryCount < 100) throw new Error(`Only ${ordinaryCount} recorded boards: too few to calibrate.`);

function valuesOf(weights: string): { ordinary: number[]; beforeSplit: number[] } {
  const model = NeuralBoardValueModel.fromFile(JSON.parse(readFileSync(weights, "utf8")) as ValueNetworkFile);
  // Models trained with prices are judged as the bot uses them.
  model.conditions = { restart: RESTART_PRICE, bell: BELL_PRICE, nextDog: null };
  const planner = { ...DEFAULT_PLANNER_OPTIONS, returnConfig: model.returnConfig };
  const ordinary: number[] = [];
  const beforeSplit: number[] = [];
  for (const b of boards) {
    const moves = planMoves(b.blocks, b.next, b.turn, model, 1, planner).filter((m) => !m.result.lost);
    const value = moves.length ? Math.max(...moves.map((m) => m.value)) : -(model.returnConfig.lossPrice ?? 0);
    (b.beforeSplit ? beforeSplit : ordinary).push(value);
  }
  return { ordinary: ordinary.sort((a, b) => a - b), beforeSplit };
}

const share = (values: number[], below: number) => values.filter((v) => v < below).length / values.length;
const round = (v: number) => Math.round(v * 10) / 10;
const pct = (v: number) => `${Math.round(v * 100)}%`;
const KEYS = ["verySafe", "watch", "danger"] as const;

const target = valuesOf(args.weights);
let thresholds: SafetyThresholds;
if (modelId(args.weights) === modelId(args.reference)) {
  thresholds = DEFAULT_THRESHOLDS;
} else {
  const reference = valuesOf(args.reference);
  // The value below which the same share of boards falls as below the reference's threshold.
  const matched = (key: (typeof KEYS)[number]) => {
    const p = share(reference.ordinary, DEFAULT_THRESHOLDS[key]);
    return target.ordinary[Math.min(target.ordinary.length - 1, Math.round(p * target.ordinary.length))] as number;
  };
  thresholds = { verySafe: round(matched("verySafe")), watch: round(matched("watch")), danger: round(matched("danger")) };
}

console.log(
  `${basename(args.weights)} (${modelId(args.weights)}), matched to ${basename(args.reference)}: ` +
    `${target.ordinary.length} boards (median value ${round(target.ordinary[target.ordinary.length >> 1] as number)}), ` +
    `${target.beforeSplit.length} within 3 turns before a split`,
);
for (const key of KEYS) {
  console.log(
    `  ${key.padEnd(8)} ${String(thresholds[key]).padStart(5)}  below it: ${pct(share(target.ordinary, thresholds[key]))} of boards, ` +
      `${pct(share(target.beforeSplit, thresholds[key]))} of those just before a split`,
  );
}

if (!args["dry-run"]) {
  const all = existsSync(THRESHOLDS_FILE) ? (JSON.parse(readFileSync(THRESHOLDS_FILE, "utf8")) as Record<string, SavedThresholds>) : {};
  all[modelId(args.weights)] = { file: basename(args.weights), boards: target.ordinary.length, ...thresholds };
  writeFileSync(THRESHOLDS_FILE, `${JSON.stringify(all, null, 2)}\n`);
  console.log(`Saved to ${THRESHOLDS_FILE}`);
}
