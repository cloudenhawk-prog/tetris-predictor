/**
 * Plays the Fluffy Ranch mini game in BlueStacks with the trained model.
 *
 *   npm run bot                          # from the mini game's start page, Herd page or a running game
 *   npm run bot -- --trial               # tick Trial Mode first (no tickets used, nothing saved)
 *   npm run bot -- --dry-run             # read the board and print the move, don't touch anything
 *   npm run bot -- --turn 40             # joining a game in progress: rows pushed so far
 *
 * It stops (exit code 2) when the screen is no longer the mini game (game over,
 * a popup, another page), when the only way to survive is the split power-up
 * (it names the block; split it yourself, then run the bot again), or when the
 * board can't be read. Screenshots of every stop go to bot-logs/<session>/.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type Block, type RowCell, resolvePlayerMove, settle } from "@/domain/puzzle/engine";
import { DEFAULT_PLANNER_OPTIONS, refillRowSource } from "@/application/puzzle/planning/move-planner";
import {
  NeuralBoardValueModel,
  type ValueNetworkFile,
} from "@/infrastructure/puzzle/value-network/neural-board-value-model";
import { type Frame, darkest, encodePng } from "@/bot/frame";
import { Device } from "@/bot/device";
import { loadBombTemplates, templateBombDetector, BOMB_DIR } from "@/bot/bombs";
import { decide, decideAmong } from "@/bot/decide";
import {
  CELL_W,
  LAYOUT,
  type Page,
  blockCentreX,
  cellCentre,
  classifyPage,
  isTrialTicked,
  playAreaDiff,
  readBoard,
  readNextRowFrom,
  renderBoard,
} from "@/bot/vision";

const { values: args } = parseArgs({
  options: {
    adb: { type: "string", default: "C:\\Program Files\\BlueStacks_nxt\\HD-Adb.exe" },
    serial: { type: "string", default: "127.0.0.1:5585" },
    weights: { type: "string", default: "src/infrastructure/puzzle/value-network/weights.json" },
    think: { type: "string", default: "1500" },
    turn: { type: "string", default: "0" },
    moves: { type: "string" },
    "drag-ms": { type: "string", default: "500" },
    trial: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    "save-frames": { type: "boolean", default: false },
  },
});

const THINK_MS = Number(args.think);
const DRAG_MS = Number(args["drag-ms"]);
const MAX_MOVES = args.moves === undefined ? Infinity : Number(args.moves);
/** Consecutive screenshots that aren't the mini game before giving up (popups during effects are brief). */
const UNKNOWN_LIMIT = 3;
/** Most screenshots pooled into one reading (see `readSettled`). */
const MAX_POOLED = 6;
/** Pixel change between two screenshots above which the board is animating (the hint hand alone: ~1; animation: 10+). */
const ANIMATING = 4;
/** How long the hint hand may hide part of the Next Row on a still board before it's cleared. */
const HAND_PATIENCE_MS = 3000;
/** Consecutive identical readings for the board to count as settled. */
const SETTLED_READINGS = 3;

const sessionDir = join("bot-logs", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(sessionDir, { recursive: true });
const logLines: string[] = [];
const log = (msg: string) => {
  const line = `[${new Date().toLocaleTimeString()}] ${msg}`;
  console.log(line);
  logLines.push(line);
  writeFileSync(join(sessionDir, "log.txt"), `${logLines.join("\n")}\n`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function saveFrame(frame: Frame, name: string): string {
  const path = join(sessionDir, `${name}.png`);
  writeFileSync(path, encodePng(frame));
  return path;
}

class Stop extends Error {}

function stop(reason: string, frame?: Frame): never {
  const shot = frame ? ` (screenshot: ${saveFrame(frame, "stop")})` : "";
  log(`STOP: ${reason}${shot}`);
  throw new Stop(reason);
}

const device = new Device(args.adb, args.serial);
const model = NeuralBoardValueModel.fromFile(JSON.parse(readFileSync(args.weights, "utf8")) as ValueNetworkFile);
const bombTemplates = loadBombTemplates();
const isBomb = templateBombDetector(bombTemplates);

/** "row 2 from the bottom, columns 3-5" (1-based, as a person counts on screen). */
function describeBlock(b: Block): string {
  const cols = b.w === 1 ? `column ${b.col + 1}` : `columns ${b.col + 1}-${b.col + b.w}`;
  return `the ${b.w}-wide ${b.bomb ? "bomb (dog) " : ""}block in row ${10 - b.row} from the bottom, ${cols} from the left`;
}

/** Get from the mini game's landing page into a running game. */
async function enterGame(): Promise<"new" | "running"> {
  let unknown = 0;
  let started = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    const frame = await device.screenshot();
    const page: Page = classifyPage(frame);
    if (page !== "unknown") unknown = 0;
    switch (page) {
      case "playing":
        return started ? "new" : "running";
      case "start":
        if (args.trial && !isTrialTicked(frame)) {
          log("Ticking Trial Mode");
          await device.tap(LAYOUT.trialCheckbox.x, LAYOUT.trialCheckbox.y);
          await sleep(800);
          continue;
        }
        log(`Start page found (${isTrialTicked(frame) ? "Trial Mode" : "normal game, uses a ticket"}): pressing Start`);
        await device.tap(LAYOUT.centreButton.x, LAYOUT.centreButton.y);
        await sleep(2000);
        break;
      case "trial-notice":
        log("Trial Mode notice: pressing OK");
        await device.tap(LAYOUT.trialOk.x, LAYOUT.trialOk.y);
        await sleep(1500);
        break;
      case "herd":
        log("Pressing Herd");
        await device.tap(LAYOUT.centreButton.x, LAYOUT.centreButton.y);
        started = true;
        await sleep(2500);
        break;
      case "unknown":
        if (++unknown >= UNKNOWN_LIMIT) stop("This isn't the Fluffy Ranch mini game (start page, Herd button or board).", frame);
        await sleep(1000);
        break;
    }
  }
  stop("Couldn't get into a game after 30 tries.");
}

const layoutKey = (blocks: { row: number; col: number; w: number; bomb?: boolean }[]) =>
  blocks
    .map((b) => `${b.row}:${b.col}:${b.w}${b.bomb ? "*" : ""}`)
    .sort()
    .join(" ");

interface Reading {
  frame: Frame;
  blocks: Block[];
  next: RowCell[];
  /** Every Next Row that fits what was seen: more than one only when the hint hand hid part of it. */
  options: RowCell[][];
}

/**
 * Opening and closing the Information popup ("i", top left) makes the hint hand
 * go away for a while. The popup is closed by tapping the scenery above it, and
 * only once it is confirmed open.
 */
async function dismissHand(): Promise<void> {
  log("The hint hand hides part of the Next Row: opening and closing Information to clear it");
  await device.tap(LAYOUT.infoButton.x, LAYOUT.infoButton.y);
  for (let i = 0; i < 8; i++) {
    await sleep(300);
    if (classifyPage(await device.screenshot()) === "info") {
      await device.tap(LAYOUT.infoOutside.x, LAYOUT.infoOutside.y);
      await sleep(800);
      return;
    }
  }
  log("The Information popup didn't open; going on");
}

/** Why a reading can't be a settled board, or null when it looks fine. */
function readingProblem(blocks: Block[], warnings: string[], next: RowCell[]): string | null {
  const nextCells = next.reduce((n, c) => n + c.w, 0);
  if (warnings.length) return warnings.join("; ");
  if (layoutKey(settle(blocks).blocks) !== layoutKey(blocks)) return "floating blocks or a full row";
  if (nextCells === 0 || nextCells >= 8) return `a Next Row with ${nextCells} filled cells`;
  return null;
}

/**
 * Waits for the fallout to end and returns the board.
 *
 * The game's hint hand keeps moving over an idle board and hides what it covers
 * (never adds anything), so readings pool the screenshots taken since the board
 * stopped animating: the board from their darkest-pixel blend, the Next Row with
 * hand pixels ignored. A big pixel change between two screenshots is animation
 * (the hand alone changes ~1), which starts the pool over. Settled = two
 * consecutive readings agree, make sense and nothing is hidden by the hand.
 *
 * When the hand keeps hiding part of the Next Row, it is cleared with the
 * Information popup (twice at most); after that the reading is returned with
 * every Next Row that fits, and the move is chosen to suit all of them.
 *
 * Failsafe: the fallout is always over within `timeoutMs`. If no reading was
 * confirmed by then, the latest sensible one is used; only when there is none
 * at all does the bot stop.
 */
async function readSettled(timeoutMs = 20_000): Promise<Reading> {
  const deadline = Date.now() + timeoutMs;
  let previousKey = "";
  let agreeing = 0;
  let previousBoard = "";
  /** Screenshots since the board last animated, newest last. */
  let shots: Frame[] = [];
  let lastSensible: Reading | null = null;
  let hiddenSince = 0;
  let dismissed = 0;
  let unknown = 0;
  let problem = "";
  const report = (found: string) => {
    if (found !== problem) log(`Board not readable yet (${found}), looking again`);
    problem = found;
  };
  for (;;) {
    const shot = await device.screenshot();
    const page = classifyPage(shot);
    if (page === "info") {
      // Our own Information popup (or one left open): close it.
      await device.tap(LAYOUT.infoOutside.x, LAYOUT.infoOutside.y);
      await sleep(800);
      shots = [];
      continue;
    }
    if (page !== "playing") {
      if (++unknown >= UNKNOWN_LIMIT) stop("Left the mini game board (game over, a popup or another page).", shot);
      previousKey = "";
      shots = [];
      await sleep(500);
    } else {
      unknown = 0;
      const last = shots[shots.length - 1];
      shots = last && playAreaDiff(last, shot) > ANIMATING ? [shot] : [...shots.slice(-(MAX_POOLED - 1)), shot];
      const frame = shots.reduce(darkest);
      const { blocks, warnings } = readBoard(frame, isBomb);
      const { cells: next, hidden, options } = readNextRowFrom(shots);
      const found = readingProblem(blocks, warnings, hidden ? (options[0] ?? next) : next);
      const board = layoutKey(blocks);
      const key = found || hidden ? "" : `${board} | ${next.map((c) => `${c.col}:${c.w}`).join(" ")}`;
      if (found) {
        report(found);
        hiddenSince = 0;
      } else if (hidden) {
        report("the hint hand hides part of the Next Row");
        if (board !== previousBoard || !hiddenSince) hiddenSince = Date.now();
        else if (Date.now() - hiddenSince > HAND_PATIENCE_MS) {
          if (dismissed < 2) {
            dismissed++;
            await dismissHand();
            shots = [];
            hiddenSince = 0;
          } else if (options.length > 0) {
            log(`Next Row partly hidden; deciding for all ${options.length} rows that fit`);
            return { frame, blocks, next: options[0]!, options };
          }
        }
      } else {
        agreeing = key === previousKey ? agreeing + 1 : 1;
        // Three agreeing readings: a short pause inside an animation (e.g. a row clear) can fool two.
        if (agreeing >= SETTLED_READINGS && shots.length >= SETTLED_READINGS) return { frame, blocks, next, options: [next] };
        lastSensible = { frame, blocks, next, options: [next] };
      }
      previousKey = key;
      previousBoard = found ? "" : board;
    }
    if (Date.now() > deadline) {
      if (lastSensible) {
        log(`Readings didn't agree within ${timeoutMs / 1000} s; going on with the latest sensible one`);
        return lastSensible;
      }
      stop(`The board didn't settle into a readable state in ${timeoutMs / 1000} s${problem ? ` (${problem})` : ""}.`, shot);
    }
  }
}

async function play(firstTurn: number): Promise<void> {
  let turn = firstTurn;
  let seed = Date.now() >>> 0;
  for (let moveNo = 1; moveNo <= MAX_MOVES; moveNo++) {
    const { frame, blocks, next, options } = await readSettled();
    if (args["save-frames"]) saveFrame(frame, `turn-${String(turn).padStart(4, "0")}`);
    log(`Turn ${turn}\n${renderBoard(blocks, next)}${options.length > 1 ? `\n(or one of ${options.length - 1} other Next Rows: the hint hand hid part of it)` : ""}`);

    const started = Date.now();
    const decision =
      options.length > 1
        ? decideAmong(blocks, options, turn, model, { thinkMs: THINK_MS, seed: seed++ })
        : decide(blocks, next, turn, model, { thinkMs: THINK_MS, seed: seed++ });
    if (decision.kind === "split") {
      stop(
        `No move survives the Next Row without the split power-up. Split ${describeBlock(decision.block)}, then run the bot again (--turn ${turn}).`,
        frame,
      );
    }
    if (decision.kind === "lost") stop("No move survives the Next Row, even with a split: the game is lost.", frame);

    const { block, move } = decision;
    log(
      `Move: ${describeBlock(block)} -> ${move.move.delta > 0 ? "right" : "left"} ${Math.abs(move.move.delta)} ` +
        `(value ${move.value.toFixed(1)}, ${move.samples} futures, ${move.losses} lost, ${Date.now() - started} ms)`,
    );
    if (args["dry-run"]) return;

    const y = cellCentre(block.row, 0).y;
    const x1 = blockCentreX(block.col, block.w);
    const x2 = x1 + move.move.delta * CELL_W;
    let changed = false;
    for (let tries = 0; tries < 2 && !changed; tries++) {
      await device.drag(x1, y, x2, y, DRAG_MS);
      for (let i = 0; i < 4 && !changed; i++) changed = playAreaDiff(frame, await device.screenshot()) > 2;
      if (!changed) log("Nothing moved after the drag, trying again");
    }
    if (!changed) stop("The drag didn't move anything.", await device.screenshot());

    // What the engine expects (bombs in the pushed row are unknown, so it can differ: then the board read wins).
    const expected = resolvePlayerMove(blocks, move.move, next, refillRowSource(seed, 0, turn + 1, DEFAULT_PLANNER_OPTIONS.rowGeneration));
    turn += expected.steps.length;
    const after = await readSettled();
    if (expected.steps.length === 1 && layoutKey(after.blocks) !== layoutKey(expected.blocks)) {
      log(
        `Note: the board differs from the prediction (a bomb in the pushed row, or a misread; screenshot ${saveFrame(after.frame, `differs-${turn}`)})\n` +
          `expected\n${renderBoard(expected.blocks)}\nread\n${renderBoard(after.blocks)}`,
      );
    }
  }
  log(`Played ${MAX_MOVES} moves, stopping as asked (--moves).`);
}

async function main(): Promise<number> {
  log(`Session ${sessionDir}; device ${args.serial}; think ${THINK_MS} ms`);
  if (bombTemplates.length === 0) {
    log(`No dog (bomb) images in ${BOMB_DIR}: bombs on the board won't be recognised.`);
  } else {
    log(`Bomb images: ${bombTemplates.map((t) => t.name).join(", ")}`);
  }
  try {
    await device.connect();
    const state = args["dry-run"] ? "running" : await enterGame();
    await play(state === "new" ? 0 : Number(args.turn));
    return 0;
  } catch (error) {
    if (error instanceof Stop) return 2;
    log(`ERROR: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    return 1;
  }
}

process.exitCode = await main();
