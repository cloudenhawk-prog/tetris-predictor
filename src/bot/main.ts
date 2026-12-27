/**
 * Plays the Fluffy Ranch mini game in BlueStacks with the trained model.
 *
 *   npm run bot                          # from the mini game's start page, Herd page or a running game
 *   npm run bot -- --trial               # tick Trial Mode first (no tickets used, nothing saved)
 *   npm run bot -- --instance "Wuwa 2"   # another BlueStacks instance, by its name in the Multi-Instance Manager
 *   npm run bot:pause                    # pause a running bot after its current move (or Ctrl+C in its terminal)
 *   npm run bot -- --dry-run             # read the board and print the move, don't touch anything
 *   npm run bot -- --turn 40             # joining a game in progress: rows pushed so far
 *   npm run bot -- --no-record           # don't write a recording
 *   npm run bot -- --on-split ask        # splits: ask (default), split, rescue (only to survive), play (never) or stop
 *   npm run bot -- --think 1500-5000     # think time per move: calm-danger range (or one number)
 *
 * --on-split: "ask" shows a dialog (split with the Little Bell / play the best move
 * anyway / stop); "split" uses the Little Bell without asking; "play" never splits and
 * plays on until the real game over (--no-split is the same); "stop" stops so you can
 * split by hand, then `npm run bot -- --resume`.
 *
 * Every game is recorded to recordings/<id>.json in the workbench's recording
 * format (see `bot/recording.ts`), with the "This Round" score read by OCR.
 *
 * When the game crashes, or something else than a game over covers the board, it reopens the
 * game and plays on. Every problem gets a folder in bot-logs/problems/ (see `problems.ts`).
 *
 * It stops (exit code 2) at game over, when it can't get back to the board, when the only way to survive is the split power-up
 * (it names the block; split it yourself, then run the bot again), or when the
 * board can't be read. Screenshots of every stop go to bot-logs/<session>/.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { type Block, type RowCell, resolvePlayerMove, settle } from "@/domain/puzzle/engine";
import { DEFAULT_PLANNER_OPTIONS, planMoves, refillRowSource } from "@/application/puzzle/planning/move-planner";
import {
  NeuralBoardValueModel,
  type ValueNetworkFile,
} from "@/infrastructure/puzzle/value-network/neural-board-value-model";
import { type Frame, darkest, encodePng } from "@/bot/frame";
import { BLUESTACKS_CONF, Device, parseBlueStacksConf, serialForInstance } from "@/bot/device";
import { dragPatiently } from "@/bot/drag";
import { isDog } from "@/bot/bombs";
import { saveFile } from "@/bot/save-file";
import { type Decision, decide, decideAmong } from "@/bot/decide";
import { BotRecording, type BotTurn, type Pause, unseenDog } from "@/bot/recording";
import { type EarlySplit, confirmSplit, rowsToGo } from "@/bot/decide";
import { modelId, thresholdsFor } from "@/bot/safety";
import { dangerLevel, formatRange, parseRange, strengthFor } from "@/bot/strength";
import { Control, type PanelBlock, type PanelMove, type SplitAnswer } from "@/bot/control";
import type { SearchedMove } from "@/application/puzzle/planning/move-search";
import { previewFrames } from "@/bot/preview";
import { ScoreReader } from "@/bot/score";
import {
  CELL_W,
  LAYOUT,
  type Page,
  blockCentreX,
  cellCentre,
  classifyPage,
  isBellPrompt,
  isGameOver,
  isTrialTicked,
  playAreaDiff,
  readBoard,
  readNextRowFrom,
  renderBoard,
} from "@/bot/vision";
import { readBells, readGifts } from "@/bot/bells";
import { GIFT_MODES, type GiftMode, doomedGift, giftBlocks, giftMove, isLost, lastGift } from "@/bot/gifts";
import { type PricedDecision, decideThreeWay, nextDogTurn, pricesNow } from "@/bot/three-way";
import { historyOf } from "@/domain/puzzle/row-generator";
import { BELL_WORTH, HOPELESS, MAX_BELL_ROW_RESTARTS, MAX_EARLY_RESTARTS, MIN_BETTER_ROWS, MIN_SAFER, RECENT_TURNS, RISKY, bellRow, chanceNewRowHelps, newRowSafety, isDeadlock, restartNow, restartsAllowed, restartsNeeded, shouldRestart, targetReached } from "@/bot/reload";
import { GAME_PACKAGE, RoundGone, miniGamePage, restartGame } from "@/bot/restart";
import { noteOutcome, reportProblem } from "@/bot/problems";
import { restartInstance } from "@/bot/instance";

const { values: args } = parseArgs({
  options: {
    adb: { type: "string", default: "C:\\Program Files\\BlueStacks_nxt\\HD-Adb.exe" },
    serial: { type: "string" },
    /** A BlueStacks instance by display name or id (port from bluestacks.conf). Default: Wuwa. */
    instance: { type: "string" },
    weights: { type: "string", default: "src/infrastructure/puzzle/value-network/weights.json" },
    /** Search time per move in ms: a number, or a range "calm-danger" picked by how risky the board is. */
    think: { type: "string", default: "1500-5000" },
    turn: { type: "string", default: "0" },
    moves: { type: "string" },
    "drag-ms": { type: "string", default: "500" },
    /** Matching screenshots in a row before the board counts as settled (one more is checked before each move). */
    settle: { type: "string", default: "3" },
    trial: { type: "boolean", default: false },
    "dry-run": { type: "boolean", default: false },
    "save-frames": { type: "boolean", default: false },
    "no-record": { type: "boolean", default: false },
    resume: { type: "boolean", default: false },
    "no-split": { type: "boolean", default: false },
    "on-split": { type: "string", default: "ask" },
    /** Most Little Bells to use in a game. Default: the 5 free ones in Trial Mode, else no limit. */
    "max-bells": { type: "string" },
    /** Little Bells never used without asking (also in the panel). */
    "keep-bells": { type: "string", default: "0" },
    /** From this score on, no bells and no restarts (0: no target). */
    "target-score": { type: "string", default: "0" },
    /** Restarts per board from the target score on (0: none). */
    "restarts-after-target": { type: "string", default: "2" },
    /** When a gift box decides the move, before the target score and from it on: never, safe, risky or always (gifts.ts). */
    gifts: { type: "string", default: "safe" },
    "gifts-after-target": { type: "string", default: "always" },
    /** Restarts for a new Next Row that a Little Bell is worth (0: never restart). */
    "bell-worth": { type: "string", default: String(BELL_WORTH) },
    /** Restart the game for a new Next Row once, before the first move (to test it). */
    "reload-now": { type: "boolean", default: false },
    /** Never reopen the game or BlueStacks: stop instead when the board is gone. */
    "no-reopen": { type: "boolean", default: false },
    /** What a restart costs, in turns (default: RESTART_PRICE). Higher when time is short: it restarts less. */
    "restart-price": { type: "string" },
    /** Lookahead rows and compared moves of the search (also adjustable in the panel). */
    depth: { type: "string", default: "3-4" },
    candidates: { type: "string", default: "6-8" },
    "no-panel": { type: "boolean", default: false },
    "panel-port": { type: "string", default: "4747" },
    /** Don't open the panel in the browser (it's still served). */
    "no-open": { type: "boolean", default: false },
    /** Also ask split questions in a Windows box (always, when there's no panel). */
    popup: { type: "boolean", default: false },
  },
});

const restartPrice = args["restart-price"] === undefined ? undefined : Number(args["restart-price"]);
if (restartPrice !== undefined && !(restartPrice > 0)) throw new Error("--restart-price must be a number above 0");

type OnSplit = "ask" | "split" | "rescue" | "play" | "stop";
const ON_SPLIT: OnSplit = args["no-split"] ? "play" : (args["on-split"] as OnSplit);
if (!["ask", "split", "rescue", "play", "stop"].includes(ON_SPLIT)) throw new Error(`--on-split must be ask, split, rescue, play or stop (got ${ON_SPLIT})`);
const giftMode = (value: string): GiftMode => {
  const mode = GIFT_MODES.find((m) => m === value);
  if (!mode) throw new Error(`--gifts must be ${GIFT_MODES.join(", ")} (got ${value})`);
  return mode;
};
/**
 * Live settings and state, shown and changed in the control panel (a local web page).
 * The search settings and the split mode are read from here before every move.
 */
const control = new Control(
  { thinkMs: parseRange(args.think), depth: parseRange(args.depth), candidates: parseRange(args.candidates), onSplit: ON_SPLIT, bellWorth: Number(args["bell-worth"]) || 0, keepBells: Number(args["keep-bells"]) || 0, targetScore: Number(args["target-score"]) || 0, restartsAfterTarget: Number(args["restarts-after-target"]) || 0, gifts: giftMode(args.gifts), giftsAfterTarget: giftMode(args["gifts-after-target"]) },
  { instance: args.instance ?? "Wuwa", device: "" },
);
// The panel's settings survive restarts (per instance): saved on every change, restored at start.
// A flag given on the command line wins over the saved value.
const SETTINGS_FILE = join("bot-logs", `settings-${(args.instance ?? "Wuwa").replace(/[^\w-]/g, "_")}.json`);
{
  const given = (flag: string) => process.argv.some((a) => a === `--${flag}` || a.startsWith(`--${flag}=`));
  try {
    const saved = JSON.parse(readFileSync(SETTINGS_FILE, "utf8")) as Record<string, unknown>;
    if (given("think")) delete saved.thinkMs;
    if (given("depth")) delete saved.depth;
    if (given("candidates")) delete saved.candidates;
    if (given("on-split") || given("no-split")) delete saved.onSplit;
    // Settings from before restarts and bells were weighed against each other.
    if (saved.bellWorth === undefined && (saved.restartsFirst || saved.restartsAfter)) saved.bellWorth = BELL_WORTH;
    if (given("bell-worth")) delete saved.bellWorth;
    if (given("target-score")) delete saved.targetScore;
    if (given("restarts-after-target")) delete saved.restartsAfterTarget;
    if (given("keep-bells")) delete saved.keepBells;
    if (given("gifts")) delete saved.gifts;
    if (given("gifts-after-target")) delete saved.giftsAfterTarget;
    control.restoreSettings(saved);
  } catch {
    // No saved settings yet (or unreadable): the command line's.
  }
  control.onSettingsChange = (settings) => {
    try {
      mkdirSync("bot-logs", { recursive: true });
      saveFile(SETTINGS_FILE, JSON.stringify(settings, null, 2));
    } catch {
      // Not saving them is no reason to stop playing.
    }
  };
}
const DRAG_MS = Number(args["drag-ms"]);
const MAX_MOVES = args.moves === undefined ? Infinity : Number(args.moves);
/** Consecutive screenshots that aren't the mini game before giving up (popups during effects are brief). */
const UNKNOWN_LIMIT = 3;
/** Most screenshots pooled into one reading (see `readSettled`). */
const MAX_POOLED = 6;
/**
 * Pixel change between two screenshots above which the board is animating (the hint hand
 * alone: ~1; most animation: 10+). Low, because one sheep falling slowly changes little,
 * and pooling it would read the sheep in both places.
 */
const ANIMATING = 2;
/** How long the hint hand may hide part of the Next Row on a still board before it's cleared. */
const HAND_PATIENCE_MS = 3000;
/** Consecutive identical readings for the board to count as settled. */
const SETTLED_READINGS = Math.max(2, Number(args.settle) || 3);
/** The board is looked at again before a move when the last look is older than this. */
const FRESH_MS = 3500;

const sessionDir = join("bot-logs", new Date().toISOString().replace(/[:.]/g, "-"));
mkdirSync(sessionDir, { recursive: true });
const logLines: string[] = [];
let lastLogAt = Date.now();
const log = (msg: string) => {
  lastLogAt = Date.now();
  const line = `[${new Date().toLocaleTimeString()}] ${msg}`;
  console.log(line);
  logLines.push(line);
  saveFile(join(sessionDir, "log.txt"), `${logLines.join("\n")}\n`);
  // The panel shows the first line (boards are drawn there instead).
  control.log(line.split("\n")[0]!);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function saveFrame(frame: Frame, name: string): string {
  const path = join(sessionDir, `${name}.png`);
  saveFile(path, encodePng(frame));
  return path;
}

/** Why the bot stopped: "asked" = by the user, "left" = the round is over, "split" = only a split survives. */
type StopKind = "asked" | "left" | "split" | "lost" | "other";

class Stop extends Error {
  constructor(
    message: string,
    readonly kind: StopKind,
    readonly frame?: Frame,
  ) {
    super(message);
  }
}

function stop(reason: string, frame?: Frame, kind: StopKind = "other"): never {
  const shot = frame ? ` (screenshot: ${saveFrame(frame, "stop")})` : "";
  log(`STOP: ${reason}${shot}`);
  throw new Stop(reason, kind, frame);
}

/**
 * Asks the person at the PC what to do when only a split survives: a Windows box (Yes =
 * split, No = play, Cancel = stop) and the same question in the panel. The first answer
 * counts; the other question is closed.
 */
const fmtRows = (value: number) => (rowsToGo(value) >= 150 ? "150+" : `~${Math.round(rowsToGo(value))}`);

/** Waiting vs. splitting now, in expected rows to go (both after the bell's cost). */
const describeOutlook = (early: EarlySplit) =>
  `Waiting: ${fmtRows(early.waitValue)} rows to go, ${Math.round(early.trouble * 100)}% of futures in trouble; ` +
  `splitting now: ${fmtRows(early.splitValue)} rows to go`;

async function askOnSplit(block: Block, turn: number, early?: EarlySplit, why?: string): Promise<SplitAnswer> {
  const text = early
    ? `Turn ${turn}: not lost yet, but in trouble. ${describeOutlook(early)}. Split ${describeBlock(block)} now?`
    : `Turn ${turn}: ${why ? `a Little Bell is advised, ${why}` : "no move survives the Next Row without a split: without it the game is over"}. Split ${describeBlock(block)}?`;
  let box: ReturnType<typeof spawn> | null = null;
  const fromBox = new Promise<SplitAnswer>((resolve) => {
    // The panel asks; the Windows box only with --popup, or when there's no panel to ask in.
    if (process.platform !== "win32" || (control.url && !args.popup)) return;
    const message =
      `${text}\n\n` +
      "Yes = split it with the Little Bell and keep playing\n" +
      (early
        ? "No = don't split now, play the best move (keeps the bell)\nCancel = stop the bot (continue later with: npm run bot -- --resume)"
        : "No = stop the bot (without a split the game is over; continue later with: npm run bot -- --resume)") +
      (control.url ? `\n\nYou can also answer in the panel: ${control.url}` : "");
    const quote = (t: string) => `'${t.replace(/'/g, "''")}'`;
    const script =
      "Add-Type -AssemblyName System.Windows.Forms; [System.Media.SystemSounds]::Exclamation.Play(); " +
      "$f = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; " +
      `[System.Windows.Forms.MessageBox]::Show($f, ${quote(message)}, 'Fluffy Ranch bot: split?', '${early ? "YesNoCancel" : "YesNo"}', 'Question')`;
    box = spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", script], { windowsHide: false });
    let out = "";
    box.stdout?.on("data", (d: Buffer) => (out += d.toString()));
    box.on("exit", () => {
      const answer = out.trim();
      // A box closed by us (the panel answered) prints nothing: never resolves then.
      if (answer) resolve(answer === "Yes" ? "split" : answer === "No" && early ? "play" : "stop");
    });
    box.on("error", () => undefined);
  });
  const fromPanel = control.ask(text, toPanelBlock(block), Boolean(early), fromBox);
  const answer = await Promise.race([fromBox, fromPanel.then((a) => a ?? fromBox)]);
  if (box && (box as { exitCode: number | null }).exitCode === null) (box as { kill: () => void }).kill();
  control.update({ question: null });
  return answer;
}

const toPanelBlock = (b: Block): PanelBlock => [b.row, b.col, b.w, b.bomb ? 1 : 0];

function toPanelMove(blocks: Block[], m: SearchedMove): PanelMove | null {
  const b = blocks.find((x) => x.id === m.move.blockId);
  if (!b) return null;
  const cols = b.w === 1 ? `col ${b.col + 1}` : `cols ${b.col + 1}-${b.col + b.w}`;
  return {
    text: `${b.w}-wide${b.bomb ? " dog" : ""}, row ${10 - b.row}, ${cols} → ${m.move.delta > 0 ? "right" : "left"} ${Math.abs(m.move.delta)}`,
    row: b.row,
    col: b.col,
    w: b.w,
    delta: m.move.delta,
    value: m.value,
    samples: m.samples,
    losses: m.losses,
    lost: m.result.lost,
  };
}

/** Little Bells left by the game's counter (null until read). */
let bellsLeft: number | null = null;
/** Reads the counter, and logs a free bell when it went up. */
function noteBells(frame: Frame, turn: number, score: number | null): number | null {
  const now = readBells(frame);
  if (now === null) return null;
  if (bellsLeft === null) log(`Little Bells left: ${now}`);
  else if (now > bellsLeft) log(`Free Little Bell: ${bellsLeft} -> ${now} at turn ${turn}, score ${score ?? "?"}`);
  bellsLeft = now;
  return now;
}

/** Bells Trial Mode gives for free. */
const TRIAL_BELLS = 5;
let maxBells = Infinity;
/** Set when tapping the Little Bell didn't bring up its prompt: none left. */
let bellsOut = false;
/** The target score is reached: no more bells, and only `restartsAfterTarget` restarts per board. */
const done = (): boolean => {
  const [previous = null, last = null] = control.state.history.flatMap((h) => h.score ?? []).slice(-2);
  return targetReached(control.settings.targetScore, last, previous);
};
/** The split setting, or "play" (don't split) once the bells that may be used are used up. */
const splitMode = (): OnSplit => {
  const { onSplit: mode, keepBells } = control.settings;
  if (done()) return "play";
  if (keepBells > 0 && (mode === "split" || mode === "rescue")) {
    if (bellsLeft === null) return "ask";
    if (bellsLeft <= keepBells) return "play";
  }
  return mode !== "stop" && (bellsOut || bellsLeft === 0 || control.state.bells.length >= maxBells) ? "play" : mode;
};

/** How long the game may take to react to a tap: with a busy PC it has taken over 6 s. */
const BELL_PATIENCE_MS = 40_000;

/**
 * Splits `block` with the Little Bell: tap the bell, wait for the game to ask for a block,
 * then tap the block. Returns the board read afterwards, or null when the game's counter
 * shows no bells left. In any other doubt (no prompt, another page, an unchanged board) it
 * stops with the board as it is: a losing move must never follow from a slow prompt.
 */
async function splitWithBell(block: Block, before: Reading, turn: number): Promise<Reading | null> {
  log(`Splitting ${describeBlock(block)} with the Little Bell`);
  await device.tap(LAYOUT.littleBell.x, LAYOUT.littleBell.y);
  await sleep(1200);
  const promptBy = Date.now() + BELL_PATIENCE_MS;
  let shot = await device.screenshot();
  while (!isBellPrompt(shot) && Date.now() < promptBy) {
    if (classifyPage(shot) === "playing" && readBells(shot) === 0) break;
    await sleep(400);
    shot = await device.screenshot();
  }
  saveFrame(shot, `bell-${pad(turn)}`);
  if (!isBellPrompt(shot)) {
    if (classifyPage(shot) === "playing" && readBells(shot) === 0) {
      bellsOut = true;
      log("No Little Bells left, by the game's counter. Playing on without splitting");
      return null;
    }
    // Nothing was split yet. Reopening the game closes a prompt that comes late, and the board is decided again.
    await recover("no-split-prompt", "The game didn't ask which block to split after the Little Bell was tapped.", shot);
    return readSettled();
  }
  const { x, y } = { x: blockCentreX(block.col, block.w), y: cellCentre(block.row, 0).y };
  await device.tap(x, y);
  await sleep(800);
  const splitBy = Date.now() + BELL_PATIENCE_MS;
  let after = await readSettled();
  while (layoutKey(after.blocks) === layoutKey(before.blocks) && Date.now() < splitBy) after = await readSettled();
  // Only an unchanged board means the bell failed: a same-sized block can be where the split
  // one was when a piece completed a row and the blocks above fell into its place.
  if (layoutKey(after.blocks) === layoutKey(before.blocks)) {
    await recover("no-split", `The Little Bell didn't split ${describeBlock(block)}.`, after.frame);
    const again = await readSettled();
    if (layoutKey(again.blocks) === layoutKey(before.blocks)) return again;
    after = again;
  }
  recording?.addSplit(turn, before.blocks, block, after.blocks);
  control.addBell(turn);
  bellsLeft = readBells(after.frame) ?? (bellsLeft === null ? null : bellsLeft - 1);
  log(`Split done\n${renderBoard(after.blocks, after.next)}`);
  return after;
}

/**
 * Tells the person at the PC that the bot stopped: a sound and a message box on top of
 * other windows (the bot often runs in the background, where the log isn't seen).
 * Detached, so the bot exits without waiting for the box to be closed.
 */
function notify(title: string, message: string): void {
  if (process.platform !== "win32") return;
  const quote = (text: string) => `'${text.replace(/'/g, "''")}'`;
  const script =
    "Add-Type -AssemblyName System.Windows.Forms; [System.Media.SystemSounds]::Exclamation.Play(); " +
    "$f = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; " +
    `[System.Windows.Forms.MessageBox]::Show($f, ${quote(message)}, ${quote(title)}) | Out-Null`;
  try {
    spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", script], { detached: true, stdio: "ignore" }).unref();
  } catch {
    // The log has it anyway.
  }
}

const SERIAL =
  args.serial ?? (args.instance ? serialForInstance(parseBlueStacksConf(readFileSync(BLUESTACKS_CONF, "utf8")), args.instance) : "127.0.0.1:5585");
const device = new Device(args.adb, SERIAL);

/**
 * Ctrl+C pauses: the move in progress is finished and recorded, then the bot exits
 * (continue with --resume). A second Ctrl+C quits at once.
 */
let pauseRequested = false;
/** `npm run bot:pause` creates this file; the bot pauses before its next move (and removes it). */
const PAUSE_FILE = join("bot-logs", "PAUSE");
rmSync(PAUSE_FILE, { force: true });
process.on("SIGINT", () => {
  if (pauseRequested) process.exit(130);
  pauseRequested = true;
  console.log("\nPausing after the current move (Ctrl+C again to quit now)...");
});
const model = NeuralBoardValueModel.fromFile(JSON.parse(readFileSync(args.weights, "utf8")) as ValueNetworkFile);
/** The model's own safety thresholds: each model has its own value scale (`npm run calibrate-safety`). */
const { thresholds, calibrated } = thresholdsFor(args.weights);
const MODEL_FILE = basename(args.weights);
const MODEL_ID = modelId(args.weights);
control.update({ model: MODEL_FILE, thresholds, priced: model.priced });
const isBomb = isDog;
const scores = new ScoreReader();
const RECORDINGS_DIR = "recordings";
/** The last screenshot that showed the board: the final score is read from it when the game ends. */
let lastPlayingShot: Frame | null = null;

/** The round is over, foreseen or not: keeps the board before the last move, and the last look with the final score. */
function keepLastBoard(before: Frame, turn: number): void {
  const board = saveFrame(before, `last-board-${pad(turn)}`);
  log(`The last board: ${board}${lastPlayingShot ? `, and the last look before the game-over popup: ${saveFrame(lastPlayingShot, "last-look")}` : ""}`);
}
let recording: BotRecording | null = null;
const pad = (n: number) => String(n).padStart(4, "0");

/**
 * A new game keeps showing the previous game's score until it first scores, so in
 * a game the bot started, that number counts as 0 until rows have been destroyed.
 */
let staleScore: number | null = null;

/**
 * The "This Round" score by OCR (the label is also saved as score-<name>.png); null when unreadable.
 * The number counts up for a moment after a clear, so the label is read again until two
 * readings agree (2 s at most; then the last readable one). `second`: a later screenshot, if there is one.
 */
let scoreShots = 0;
/** OCR of one frame's score label, saved under a name never used before (the OCR process may still hold older files open). */
async function ocrScore(frame: Frame, name: string): Promise<{ score: number | null; text: string | null }> {
  try {
    return await scores.read(frame, join(sessionDir, `score-${name}-${++scoreShots}.png`));
  } catch (error) {
    // A score that can't be read must never stop the game.
    return { score: null, text: `error: ${error instanceof Error ? error.message : String(error)}` };
  }
}

async function readScore(frame: Frame, name: string, second?: Frame): Promise<number | null> {
  let { score, text } = await ocrScore(frame, name);
  let last = score;
  for (let i = 0; i < 6 && !scores.failed; i++) {
    if (i > 0 || !second) await sleep(300);
    const again = await ocrScore(i === 0 && second ? second : await device.screenshot(), name);
    if (again.score !== null && again.score === score) break;
    ({ score, text } = again);
    if (score !== null) last = score;
  }
  if (last === null) log(`Couldn't read the score (OCR: ${text === null ? (scores.failed ?? "failed") : JSON.stringify(text)})`);
  const destroyed = recording?.session.turns.reduce((n, t) => n + t.rowsDestroyed, 0) ?? 0;
  return last !== null && last === staleScore && destroyed === 0 ? 0 : last;
}

/** "row 2 from the bottom, columns 3-5" (1-based, as a person counts on screen). */
function describeBlock(b: Block): string {
  const cols = b.w === 1 ? `column ${b.col + 1}` : `columns ${b.col + 1}-${b.col + b.w}`;
  return `the ${b.w}-wide ${b.bomb ? "bomb (dog) " : ""}block in row ${10 - b.row} from the bottom, ${cols} from the left`;
}

const rowKey = (cells: RowCell[]) => cells.map((c) => `${c.col}:${c.w}`).join(" ");
const readingKey = (r: Reading) => `${layoutKey(r.blocks)} | ${r.options.map(rowKey).join(" or ")}`;

/**
 * Whether a later screenshot still shows the board and Next Row that were read. False means
 * the reading was too early (lag, a pause inside an animation) or the board was touched.
 */
function stillAsRead(reading: Reading, shot: Frame): boolean {
  if (classifyPage(shot) !== "playing") return false;
  const { blocks } = readBoard(shot, isBomb);
  if (layoutKey(blocks) !== layoutKey(reading.blocks)) return false;
  // The hint hand can hide part of the Next Row: then any row that fits is fine.
  const seen = readNextRowFrom([shot]).options.map(rowKey);
  return reading.options.some((row) => seen.includes(rowKey(row)));
}

/** Get from the mini game's landing page into a running game. */
async function enterGame(): Promise<{ state: "new" | "running"; trialMode: boolean | null }> {
  let unknown = 0;
  let started = false;
  let trialMode: boolean | null = null;
  for (let attempt = 0; attempt < 30; attempt++) {
    const frame = await device.screenshot();
    const page: Page = miniGamePage(frame);
    if (page !== "unknown") unknown = 0;
    switch (page) {
      case "playing":
        return started ? { state: "new", trialMode } : { state: "running", trialMode: null };
      case "info":
        await device.tap(LAYOUT.infoOutside.x, LAYOUT.infoOutside.y);
        await sleep(800);
        break;
      case "start":
        if (args.trial && !isTrialTicked(frame)) {
          log("Ticking Trial Mode");
          await device.tap(LAYOUT.trialCheckbox.x, LAYOUT.trialCheckbox.y);
          await sleep(800);
          continue;
        }
        trialMode = isTrialTicked(frame);
        log(`Start page found (${trialMode ? "Trial Mode" : "normal game, uses a ticket"}): pressing Start`);
        await device.tap(LAYOUT.centreButton.x, LAYOUT.centreButton.y);
        await sleep(2000);
        break;
      case "trial-notice":
        log("Trial Mode notice: pressing OK");
        await device.tap(LAYOUT.trialOk.x, LAYOUT.trialOk.y);
        await sleep(1500);
        break;
      case "herd":
        // Continuing a game must never use up an attempt on a new one.
        if (args.resume) stop("The round to continue is over: the game offers a new one (Herd).", frame, "left");
        log("Pressing Herd");
        await device.tap(LAYOUT.centreButton.x, LAYOUT.centreButton.y);
        started = true;
        await sleep(2500);
        break;
      case "unknown":
        if (isGameOver(frame)) stop("Game over: the round was lost.", frame, "left");
        if (++unknown >= UNKNOWN_LIMIT && args.resume && !args.trial) {
          log("The game isn't on the board: reopening it");
          await reopenGame();
          unknown = 0;
          break;
        }
        if (unknown >= UNKNOWN_LIMIT) stop("This isn't the Fluffy Ranch mini game (start page, Herd button or board).", frame);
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

/** Saves a problem with all its context; the log says where. */
async function report(kind: string, reason: string, frame?: Frame, error?: unknown): Promise<string | null> {
  const { state } = control;
  const last = recording?.session.turns.at(-1);
  const folder = await reportProblem(
    {
      kind,
      reason,
      instance: args.instance ?? SERIAL.replace(/\W/g, "-"),
      frame,
      error,
      logLines,
      context: {
        Game: [
          `turn ${state.turn}, score ${state.score}, Little Bells ${bellsLeft ?? "unknown"}, status ${state.status} (${state.statusText})`,
          `page on the screenshot: ${frame ? (isGameOver(frame) ? "game over" : classifyPage(frame)) : "no screenshot"}`,
          `recording ${recording?.path ?? "none"}${last ? `, last recorded turn ${last.turn}` : ""}`,
          `model ${MODEL_FILE} (${MODEL_ID}), session ${sessionDir}`,
        ].join("\n"),
        "Board the bot had": renderBoard(
          state.board.map(([row, col, w, bomb], id) => ({ id, row, col, w, bomb: bomb === 1 })),
          state.next.map(([col, w], id) => ({ id, col, w })),
        ),
        Move: state.move ? `${state.move.text} (value ${state.move.value}, ${state.move.losses} of ${state.move.samples} futures lost)` : "none",
        Settings: JSON.stringify(control.settings),
      },
    },
    device,
  );
  if (folder) log(`Problem report: ${folder}`);
  return folder;
}

/** Recoveries so far, to know when a board read may be one move back. */
let recoveries = 0;
/** When the last ones were: something that keeps failing needs a person. */
const recentRecoveries: number[] = [];
const MAX_RECOVERIES_PER_HOUR = 6;
const REOPEN_TRIES = 6;

const instance = args.instance ? parseBlueStacksConf(readFileSync(BLUESTACKS_CONF, "utf8")).find((i) => i.name === args.instance || i.id === args.instance) : undefined;
/** When BlueStacks itself was restarted: more than a few times an hour doesn't help. */
const instanceRestarts: number[] = [];
let reviving = false;

/** Restarts this BlueStacks instance, at most three times an hour. False when it can't. */
async function reviveInstance(reason: string): Promise<boolean> {
  if (args["no-reopen"] || !instance || reviving || instanceRestarts.filter((at) => at > Date.now() - 3_600_000).length >= 3) return false;
  reviving = true;
  instanceRestarts.push(Date.now());
  log(`PROBLEM: ${reason}`);
  const folder = await report("instance", reason, device.recentShots().at(-1)?.frame);
  try {
    await restartInstance(instance, device, log);
    noteOutcome(folder, "BlueStacks was restarted and answers again");
    return true;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    log(why);
    noteOutcome(folder, `restarting BlueStacks failed: ${why}`);
    return false;
  } finally {
    reviving = false;
  }
}
device.revive = () => (args["dry-run"] ? Promise.resolve(false) : reviveInstance("BlueStacks no longer answers."));

/** Reopens the game until its board shows (six tries: it sometimes crashes while loading). Stops when the round is gone. */
async function reopenGame(): Promise<void> {
  if (args["no-reopen"]) stop("The board is gone, and --no-reopen is set. Go back to the board, then: npm run bot -- --resume", await device.screenshot().catch(() => undefined));
  for (let tries = 1; ; tries++) {
    try {
      return await restartGame(device, false, log);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      const shot = await device.screenshot().catch(() => undefined);
      if (error instanceof RoundGone) stop(`The round is over: ${why}`, shot, "left");
      await report("restart-failed", `Reopening the game failed (try ${tries} of ${REOPEN_TRIES}): ${why}`, shot, error);
      if (tries >= REOPEN_TRIES) stop(`Reopening the game failed: ${why} Go back to the board, then: npm run bot -- --resume`, shot);
      // Twice in a row: the instance itself may be the problem.
      if (tries % 2 === 0) await reviveInstance(`Reopening the game failed ${tries} times in a row.`);
    }
  }
}

/** The bot didn't play for a while: written to the recording once the board has been read again (`noteInterruption`). */
let interruption: { since: number; after: Pause["after"] } | null = null;

/** Writes the problem down and gets back to the board by reopening the game. Never starts a new round. */
async function recover(kind: string, reason: string, frame: Frame): Promise<void> {
  log(`PROBLEM: ${reason}`);
  const folder = await report(kind, reason, frame);
  const hourAgo = Date.now() - 3_600_000;
  const recent = recentRecoveries.filter((at) => at > hourAgo).length;
  if (args["dry-run"] || (recording?.session.trialMode ?? args.trial) || recent >= MAX_RECOVERIES_PER_HOUR) {
    noteOutcome(folder, "not recovered: stopped");
    stop(recent >= MAX_RECOVERIES_PER_HOUR ? `${reason} Already recovered ${recent} times in the last hour.` : reason, frame);
  }
  recentRecoveries.push(Date.now());
  control.setStatus("reading", "Something went wrong: reopening the game (about 2 minutes)");
  try {
    await reopenGame();
  } catch (error) {
    noteOutcome(folder, `not recovered: ${error instanceof Error ? error.message : String(error)}`);
    throw error;
  }
  recoveries++;
  interruption ??= { since: recentRecoveries.at(-1)!, after: "problem" };
  noteOutcome(folder, "back on the board after reopening the game");
  log("Recovered: back on the board");
}

/** How long another page of the game may cover the board (a slow popup, or someone looking around). */
const AWAY_MS = 45_000;

/** The board is gone: returns once it's back, reopening the game if needed, or stops when the round was lost. */
async function backToBoard(shot: Frame): Promise<void> {
  const until = Date.now() + AWAY_MS;
  let frame = shot;
  for (;;) {
    if (classifyPage(frame) === "playing" || control.pausing) return;
    if (isGameOver(frame)) stop("Game over: the round was lost.", frame, "left");
    const crashed = (await device.isInFront(GAME_PACKAGE)) === false;
    if (crashed) return recover("game-crashed", "The game closed itself.", frame);
    if (Date.now() > until) return recover("left-board", `The board has been gone for ${AWAY_MS / 1000} s (a popup or another page).`, frame);
    await sleep(1500);
    frame = await device.screenshot();
  }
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
  if (control.state.status !== "moving") control.setStatus("reading", "Reading the board");
  let deadline = Date.now() + timeoutMs;
  let previousKey = "";
  let agreeing = 0;
  let previousBoard = "";
  /** Screenshots since the board last animated, newest last. */
  let shots: Frame[] = [];
  let lastSensible: Reading | null = null;
  let hiddenSince = 0;
  let dismissed = 0;
  let unknown = 0;
  let recovered = false;
  let problem = "";
  const unreadable = (found: string) => {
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
    if (page !== "playing" && control.pausing) {
      // Paused in the panel and the board was left (to do something else in the game): not a
      // game over. Wait for Resume, then read the board again.
      log("Paused, and the game is off the board: waiting for Resume (go back to the board first)");
      const since = Date.now();
      await control.waitWhilePaused();
      interruption ??= { since, after: "panel" };
      deadline = Date.now() + timeoutMs;
      lastSensible = null;
      unknown = 0;
      previousKey = "";
      shots = [];
      continue;
    }
    if (page !== "playing") {
      if (++unknown >= UNKNOWN_LIMIT) {
        await backToBoard(shot);
        deadline = Date.now() + timeoutMs;
        lastSensible = null;
        unknown = 0;
      }
      previousKey = "";
      shots = [];
      await sleep(500);
    } else {
      unknown = 0;
      lastPlayingShot = shot;
      const last = shots[shots.length - 1];
      shots = last && playAreaDiff(last, shot) > ANIMATING ? [shot] : [...shots.slice(-(MAX_POOLED - 1)), shot];
      const frame = shots.reduce(darkest);
      const { blocks, warnings } = readBoard(frame, isBomb);
      const { cells: next, hidden, options } = readNextRowFrom(shots);
      const found = readingProblem(blocks, warnings, hidden ? (options[0] ?? next) : next);
      const board = layoutKey(blocks);
      const key = found || hidden ? "" : `${board} | ${next.map((c) => `${c.col}:${c.w}`).join(" ")}`;
      if (found) {
        unreadable(found);
        hiddenSince = 0;
      } else if (hidden) {
        unreadable("the hint hand hides part of the Next Row");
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
        // A short pause inside an animation (e.g. a row clear) can fool two readings: the check
        // before each move (`stillAsRead`) is one more.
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
      const reason = `The board didn't settle into a readable state in ${timeoutMs / 1000} s${problem ? ` (${problem})` : ""}.`;
      if (recovered) stop(reason, shot);
      recovered = true;
      await recover("unreadable-board", reason, shot);
      deadline = Date.now() + timeoutMs;
      previousKey = "";
      shots = [];
    }
  }
}

async function play(firstTurn: number, trialMode: boolean | null): Promise<void> {
  let turn = firstTurn;
  let seed = Date.now() >>> 0;
  let reading = await readSettled();
  if (trialMode !== null) {
    const shown = await readScore(reading.frame, pad(turn));
    staleScore = shown;
    if (shown) log(`The board still shows the previous game's score (${shown}): counting it as 0 until the first rows are destroyed`);
  }
  if (args.resume && !args["dry-run"] && !args["no-record"]) {
    recording = BotRecording.resumeLatest(RECORDINGS_DIR, turn, SERIAL, args.trial);
    if (!recording) stop(`--resume: no unfinished ${args.trial ? "trial game" : "real round"} from ${SERIAL} in ${RECORDINGS_DIR} to continue.`);
    turn = recording.nextTurn;
    log(`Continuing ${recording.path} at turn ${turn}`);
    recording.noteModel(turn, MODEL_FILE, MODEL_ID);
    interruption = recording.brokeOff;
    control.update({ recording: recording.path });
    // Bells used so far this game, and the history chart where the recording is (risk only
    // for turns that saved their search).
    for (const e of recording.session.events) if (e.type === "block-split") control.addBell(e.turn);
    for (const t of recording.session.turns.slice(-400)) {
      if (t.kind !== "player") continue;
      control.addHistory({
        turn: t.turn + 1 + (t.refillPushes ?? 0),
        score: t.scoreAfter ?? null,
        height: t.boardAfter.length ? 10 - Math.min(...t.boardAfter.map((b) => b[0])) : 0,
        risk: t.search && t.search.samples ? t.search.losses / t.search.samples : null,
      });
    }
  }
  if (args["max-bells"] !== undefined) maxBells = Number(args["max-bells"]);
  else if (trialMode ?? recording?.session.trialMode) maxBells = TRIAL_BELLS;
  if (!(maxBells >= 0)) throw new Error("--max-bells must be a number");
  if (maxBells !== Infinity) log(`Little Bells: at most ${maxBells} this game`);
  let score = await readScore(reading.frame, pad(turn));
  noteBells(reading.frame, turn, score);
  if (!recording && !args["dry-run"] && !args["no-record"]) {
    recording = new BotRecording(RECORDINGS_DIR, trialMode, turn, score, undefined, SERIAL);
    recording.noteModel(turn, MODEL_FILE, MODEL_ID);
    recording.noteRun(await device.gameRun(GAME_PACKAGE));
    control.update({ recording: recording.path, trialMode });
    log(`Recording to ${recording.path}${trialMode === null ? " (joined a running game)" : trialMode ? " (Trial Mode)" : ""}`);
  }
  let stuck = 0;
  /** The last move, recorded once a later screenshot confirms the board after it and its score. */
  let pending: { played: Omit<BotTurn, "boardAfter" | "scoreAfter">; expected: Block[] | null; risk: number | null } | null = null;
  const finishTurn = async (later: Frame) => {
    if (!pending) return;
    const { played, expected, risk } = pending;
    pending = null;
    const { frame, blocks } = reading;
    // Paused or stopped away from the board: the later screenshot says nothing about it.
    const shot = classifyPage(later) === "playing" ? later : frame;
    score = await readScore(frame, pad(turn), shot);
    control.update({ score });
    recording?.addTurn({ ...played, boardAfter: blocks, scoreAfter: score, bellsAfter: noteBells(shot, turn, score), gifts: readGifts(shot), ...(reading.options.length === 1 ? { upcoming: reading.next } : {}) });
    control.addHistory({ turn, score, height: blocks.length ? 10 - Math.min(...blocks.map((b) => b.row)) : 0, risk });
    if (expected && layoutKey(blocks) !== layoutKey(expected)) {
      log(
        `Note: the board differs from the prediction (a bomb in the pushed row, or a misread; screenshot ${saveFrame(frame, `differs-${turn}`)})\n` +
          `expected\n${renderBoard(expected)}\nread\n${renderBoard(blocks)}`,
      );
    }
  };
  /** False (and the board read again) when `shot` no longer shows what was read. */
  const confirmBoard = async (shot: Frame): Promise<boolean> => {
    if (stillAsRead(reading, shot)) return true;
    log(`The board changed after it was read (lag, or touched): reading it again (screenshot ${saveFrame(shot, `changed-${pad(turn)}`)})`);
    const before = reading;
    const recoveriesBefore = recoveries;
    try {
      reading = await readSettled();
      if (recoveries > recoveriesBefore && pending && layoutKey(reading.blocks) === layoutKey(pending.played.board)) {
        log("The last move was undone by the crash: making it again");
        turn = pending.played.turn;
        pending = null;
        return false;
      }
    } catch (error) {
      // The game ended after all: the last move still has to be recorded.
      if (error instanceof Stop && pending) {
        const { played } = pending;
        pending = null;
        if (error.kind === "left") keepLastBoard(before.frame, played.turn);
        const finalScore = lastPlayingShot ? await readScore(lastPlayingShot, "final") : null;
        recording?.addTurn({ ...played, boardAfter: null, lost: error.kind === "left", scoreAfter: finalScore });
        if (finalScore !== null) log(`Final score ${finalScore}`);
      }
      throw error;
    }
    // Only one screenshot was off (e.g. the hint hand over a block): the decision stands.
    return readingKey(reading) === readingKey(before);
  };
  let reloadNow = args["reload-now"];
  /** Restarts on this turn, and in the last turns (since the last bell). */
  /** Records the pause that just ended. With a move still to be recorded, the board and row can't be compared. */
  const noteInterruption = async () => {
    if (!interruption) return;
    const { since, after } = interruption;
    interruption = null;
    if (!recording) return;
    const pause = recording.addPause({
      turn,
      since,
      after,
      run: await device.gameRun(GAME_PACKAGE),
      board: pending ? null : reading.blocks,
      next: pending || reading.options.length !== 1 ? null : reading.next,
    });
    const said = (changed: boolean | null) => (changed === null ? "not known" : changed ? "changed" : "same");
    log(`Pause of ${Math.round(pause.ms / 1000)} s recorded (${pause.after}): restarted: ${pause.restarted ?? "not known"}; board: ${said(pause.boardChanged)}; Next Row: ${said(pause.nextRowChanged)}`);
  };
  const triedNow = () => recording?.reloadsAt(turn) ?? 0;
  const triedLately = () => recording?.reloadsAt(turn, turn - RECENT_TURNS + 1) ?? 0;
  /** Whether a Little Bell may still be used here ("Ask me" counts, until the bells to keep are reached). */
  const bellAllowed = () => {
    const mode = splitMode();
    const { keepBells } = control.settings;
    return mode !== "play" && mode !== "stop" && splitsThisTurn < MAX_SPLITS_PER_TURN && !(keepBells > 0 && bellsLeft !== null && bellsLeft <= keepBells);
  };
  /** Reopens the game and reads the same board with its new Next Row. */
  const reopenOnBoard = async (blocks: Block[], next: RowCell[]): Promise<void> => {
    control.setStatus("reading", "Restarting the game for a new Next Row (about 2 minutes)");
    await reopenGame();
    reading = await readSettled();
    if (layoutKey(reading.blocks) !== layoutKey(blocks)) reading = await readSettled();
    if (layoutKey(reading.blocks) !== layoutKey(blocks)) {
      const shown = await readScore(reading.frame, `reopened-${pad(turn)}`);
      const folder = await report("board-changed", `The board isn't the same after restarting the game (score ${score}, now ${shown}).`, reading.frame);
      if (shown === null || shown !== score) {
        noteOutcome(folder, "stopped: the score isn't the same either");
        stop("The board and score aren't the same after restarting the game. Check it, then: npm run bot -- --resume", reading.frame);
      }
      noteOutcome(folder, "same score, so the same round: went on with the board as it is now");
    }
    recording?.addReload(turn, next, reading.next);
    recording?.noteRun(await device.gameRun(GAME_PACKAGE));
    log(rowKey(reading.next) === rowKey(next) ? "The same Next Row came back" : "The board is the same, with a new Next Row");
  };
  /** Restarts allowed now, which the planning may count on per lost board. */
  const plannedRedraws = () => {
    const { bellWorth, restartsAfterTarget: afterTarget } = control.settings;
    return restartsAllowed({ possible: recording?.session.trialMode !== true, bellWorth, targetReached: done(), afterTarget, tried: triedNow() });
  };
  /** Bells the planning may count on: none while restarts come first, or it would treat a bell as free. */
  const plannedBells = () => bellAllowed() && plannedRedraws() === 0;
  /**
   * Not lost yet, but the best move often loses: restarts while another row can still save the
   * board. Once nothing survives, it may be too late for any row.
   */
  const restartEarly = async (blocks: Block[], next: RowCell[], move: SearchedMove): Promise<boolean> => {
    const redraws = plannedRedraws();
    const risk = move.samples > 0 ? move.losses / move.samples : 0;
    if (redraws === 0) return false;
    const percent = (share: number) => `${Math.round(100 * share)}%`;
    const { bellWorth } = control.settings;
    // Once restarts cost more than a bell, the bell gets its turn when the board needs it.
    const bell = bellAllowed();
    const allowed = !bell || triedLately() < bellWorth;
    const needed = Math.min(bell ? bellWorth : HOPELESS, restartsNeeded(move.result.blocks, turn + move.result.steps.length, seed++));
    if (needed >= 2) {
      const now = restartNow(blocks, turn, needed, seed++);
      const why = `After the best move, the next turn should take ${needed >= HOPELESS ? "endless" : `about ${needed.toFixed(1)}`} restarts${bell && needed === bellWorth ? " or a bell" : ""}; ${percent(now.better)} of new Next Rows at least halve that`;
      if (now.restart && allowed) {
        log(`${why}: restarting the game now (${triedNow() + 1} this turn, ${triedLately() + 1} lately)`);
        await reopenOnBoard(blocks, next);
        return true;
      }
      log(`${why}: not restarting for that`);
    }
    if (risk < RISKY) return false;
    const depth = Math.min(5, control.settings.depth[1]);
    const found = allowed && triedNow() < MAX_EARLY_RESTARTS ? newRowSafety(blocks, next, turn, model, seed++, { bells: plannedBells(), redraws, depth }) : { risk, share: 0 };
    const safer = found.share;
    const why = `The best move loses in ${Math.round(100 * risk)}% of its futures; ${Math.round(100 * safer)}% of new Next Rows halve that (compared equally: ${Math.round(100 * found.risk)}%)`;
    if (safer < MIN_SAFER) {
      log(`${why}: playing on after ${triedNow()} restarts`);
      return false;
    }
    log(`${why}: restarting the game early (${triedNow() + 1} of at most ${MAX_EARLY_RESTARTS})`);
    await reopenOnBoard(blocks, next);
    return true;
  };
  /** Restarts for a better row to use a bell with, on this turn. */
  const bellRowTries = { turn: -1, count: 0 };
  /** Reopens the game for a new Next Row when the settings allow it and it can help; true when it did. */
  const reloadForNewRow = async (blocks: Block[], next: RowCell[], bellHelps: boolean): Promise<boolean> => {
    if (recording?.session.trialMode === true) return false;
    const asked = reloadNow;
    if (!asked && plannedRedraws() === 0) return false;
    const bell = bellHelps && bellAllowed();
    const chance = chanceNewRowHelps(blocks, turn, seed++);
    const recent = triedLately();
    const outlook = `a new row helps ${Math.round(100 * chance)}% of the time, ${recent} restarts in the last ${RECENT_TURNS} turns`;
    if (!asked && !shouldRestart({ bellWorth: control.settings.bellWorth, recent, chance, bellAllowed: bell })) {
      // It's the bell's turn, but on a bad board the Next Row decides what the bell gives.
      if (bell && plannedRedraws() > 0) {
        if (bellRowTries.turn !== turn) Object.assign(bellRowTries, { turn, count: 0 });
        const row = bellRow(blocks, next, turn, model, seed++);
        const about = `value ${row.value.toFixed(1)} with a bell on this Next Row, ${Math.round(100 * row.better)}% of new ones are clearly better`;
        if (row.value < thresholds.verySafe && row.better >= MIN_BETTER_ROWS && bellRowTries.count < MAX_BELL_ROW_RESTARTS) {
          bellRowTries.count++;
          log(`No move survives without a bell (${about}): restarting the game for a better row first (${bellRowTries.count} of at most ${MAX_BELL_ROW_RESTARTS})`);
          await reopenOnBoard(blocks, next);
          return true;
        }
        log(`This Next Row will do for a bell: ${about}`);
      }
      log(`No move survives, and restarting isn't worth it (${outlook})${bell ? ": a Little Bell is next" : ""}`);
      return false;
    }
    reloadNow = false;
    log(`${asked ? "As asked" : "No move survives"}: restarting the game for a new Next Row (${outlook})`);
    await reopenOnBoard(blocks, next);
    return true;
  };
  // After a split the board is decided afresh, and that may be another split (needed or
  // early); declining an early split plays the move, so it isn't asked again that turn.
  // At most MAX_SPLITS_PER_TURN bells a turn, in case something keeps advising them.
  const MAX_SPLITS_PER_TURN = 3;
  let splitsThisTurn = 0;
  /** Share of lost futures of the last move played (null before the first or without a search). */
  let lastLoss: number | null = null;
  for (let moveNo = 1; moveNo <= MAX_MOVES; moveNo++) {
    if (existsSync(PAUSE_FILE)) {
      rmSync(PAUSE_FILE, { force: true });
      pauseRequested = true;
    }
    if (pauseRequested || control.stopRequested) {
      await finishTurn(await device.screenshot());
      log(`${control.stopRequested ? "Stopped from the panel" : "Paused"} at turn ${turn}. Continue with: npm run bot -- ${args.instance ? `--instance "${args.instance}" ` : ""}--resume`);
      // Stopped while paused: the board wasn't read again.
      if (interruption) recording?.addPause({ turn, ...interruption, run: await device.gameRun(GAME_PACKAGE), board: null, next: null });
      recording?.stop(control.stopRequested ? "stopped (panel)" : "paused (Ctrl+C)");
      return;
    }
    // Paused in the panel: wait, then read the board again (it may have been touched meanwhile).
    if (control.pausing) await finishTurn(await device.screenshot());
    const pausedAt = Date.now();
    if (await control.waitWhilePaused()) {
      interruption ??= { since: pausedAt, after: "panel" };
      if (control.stopRequested) {
        moveNo--;
        continue;
      }
      control.setStatus("reading", "Reading the board");
      reading = await readSettled();
    }
    await noteInterruption();
    const { frame, blocks, next, options } = reading;
    const settings = control.settings;
    // How hard to search: the network's quick value of the best move (milliseconds) and how
    // the last move's futures went place this board on the settings' ranges.
    // Models trained with prices also know what restarts and bells cost now, and when the next dog comes.
    const conditions = {
      ...pricesNow({ restarts: plannedRedraws() > 0, bells: bellAllowed(), bellWorth: settings.bellWorth, restartPrice }),
      nextDog: nextDogTurn(recording?.session.turns ?? [], turn),
    };
    model.conditions = conditions;
    model.history = historyOf(recording?.session.turns.slice(-10) ?? []);
    for (const b of giftBlocks(blocks, readGifts(frame))) b.gift = true;
    const quick = planMoves(blocks, next, turn, model, seed, { ...DEFAULT_PLANNER_OPTIONS, returnConfig: model.returnConfig }).filter((m) => !m.result.lost);
    const quickValue = quick.length ? Math.max(...quick.map((m) => m.value)) : null;
    const strength = strengthFor(settings, dangerLevel(quickValue, lastLoss, thresholds));
    // Shown before the search starts: it blocks the bot (and the panel's updates) while it thinks.
    await control.show({
      turn,
      score,
      board: blocks.map(toPanelBlock),
      next: next.map((c) => [c.col, c.w]),
      nextOptions: options.length,
      weighed: model.priced ? { play: quickValue, restart: conditions.restart === null ? null : model.evaluate(blocks, turn) - conditions.restart } : null,
      totals: recording?.totals() ?? null,
      bellsLeft,
      move: null,
      ranking: [],
      preview: null,
      status: "thinking",
      statusText: `Thinking (${(strength.thinkMs / 1000).toFixed(1)} s, lookahead ${strength.depth}, ${strength.candidates} candidates)`,
      strength,
    });
    if (args["save-frames"]) saveFrame(frame, `turn-${pad(turn)}`);
    // Taken while the search runs: the board has to be the same still.
    let lookedAt = Date.now();
    const look = device.screenshotMeanwhile();
    // Let ADB start before the search blocks this process.
    await sleep(0);
    const started = Date.now();
    // Early splits: only when the setting may split, and within the bells-per-turn limit.
    const earlySplits = (splitMode() === "ask" || splitMode() === "split") && splitsThisTurn < MAX_SPLITS_PER_TURN;
    const searchOptions = { thinkMs: strength.thinkMs, depth: strength.depth, candidates: strength.candidates, seed: seed++, earlySplits, bells: plannedBells(), redraws: plannedRedraws(), lowValue: thresholds.watch, history: historyOf(recording?.session.turns.slice(-10) ?? []) };
    const priced: PricedDecision | null = model.priced ? decideThreeWay(blocks, options, turn, model, conditions, triedNow(), searchOptions) : null;
    let decision: Decision =
      priced ? (priced.kind === "restart" ? { kind: "lost" } : priced) : options.length > 1 ? decideAmong(blocks, options, turn, model, searchOptions) : decide(blocks, next, turn, model, searchOptions);
    const shot = await look;
    if (!(await confirmBoard(shot))) {
      moveNo--;
      continue;
    }
    await finishTurn(shot);
    log(`Turn ${turn}, score ${score ?? "?"}\n${renderBoard(blocks, next)}${options.length > 1 ? `\n(or one of ${options.length - 1} other Next Rows: the hint hand hid part of it)` : ""}`);
    /** Looks once more when the last look is old (a long search, a question to the user). */
    const stillFresh = async () => {
      if (Date.now() - lookedAt <= FRESH_MS) return true;
      lookedAt = Date.now();
      return confirmBoard(await device.screenshot());
    };
    // Asked to pause or stop while thinking: do that first, not after a restart of 2 minutes.
    if (control.pausing || control.stopRequested) {
      moveNo--;
      continue;
    }
    if (priced && (priced.kind === "restart" || (reloadNow && options.length === 1))) {
      log(`Restarting the game for a new Next Row: ${reloadNow || priced.kind !== "restart" ? "as asked" : priced.why} (${triedNow() + 1} this turn, ${triedLately() + 1} lately)`);
      reloadNow = false;
      await reopenOnBoard(blocks, next);
      moveNo--;
      continue;
    }
    // Nothing survives this Next Row: another one may do, without a bell.
    if (!priced && (reloadNow || decision.kind === "lost" || (decision.kind === "split" && !decision.early)) && options.length === 1 && (await reloadForNewRow(blocks, next, decision.kind === "split"))) {
      moveNo--;
      continue;
    }
    // Not into a board that hardly any row can save, while another move avoids it.
    if (!priced && decision.kind === "move") {
      const after = (m: SearchedMove) => restartsNeeded(m.result.blocks, turn + m.result.steps.length, seed);
      const needed = after(decision.move);
      if (needed >= 4) {
        const others = decision.ranking.filter((m) => !m.result.lost).map((m) => ({ m, needed: after(m) }));
        const least = Math.min(...others.map((o) => o.needed));
        // The ranking's best of those that are about as good.
        const way = least <= needed / 2 ? others.find((o) => o.needed <= least + 1) : undefined;
        const block = way && blocks.find((b) => b.id === way.m.move.blockId);
        if (way && block) {
          log(`After the best move, only ${Math.round(100 / (needed + 1))}% of Next Rows can be survived: playing another one (${Math.round(100 / (way.needed + 1))}%)`);
          decision = { ...decision, block, move: way.m };
        }
      }
    }
    if (!priced && decision.kind === "move" && options.length === 1 && (await restartEarly(blocks, next, decision.move))) {
      moveNo--;
      continue;
    }
    // Splits are rare and costly: before asking or splitting, confirm the choice with a
    // longer, stronger search over every splittable block.
    if (!priced && decision.kind === "split" && ["ask", "split", "rescue"].includes(splitMode())) {
      const confirm = {
        thinkMs: Math.min(15_000, Math.max(8_000, 2 * settings.thinkMs[1])),
        depth: settings.depth[1],
        candidates: settings.candidates[1],
        seed: seed++,
        lowValue: thresholds.watch,
      };
      await control.show({
        status: "thinking",
        statusText: `Checking the split thoroughly (${confirm.thinkMs / 1000} s, lookahead ${confirm.depth}, ${confirm.candidates} candidates)`,
      });
      const first = decision;
      const confirmed = confirmSplit(blocks, options[0] ?? next, turn, model, first, confirm);
      if (!confirmed) {
        log(`Early split of ${describeBlock(first.block)} not advised after a closer look (${confirm.thinkMs / 1000} s): playing on`);
        decision = first.fallback ? { kind: "move", block: first.fallback.block, move: first.fallback.move, ranking: first.ranking ?? [first.fallback.move] } : first;
      } else if (confirmed.block.id !== first.block.id) {
        log(`A closer look (${confirm.thinkMs / 1000} s) prefers splitting ${describeBlock(confirmed.block)} instead of ${describeBlock(first.block)}`);
        decision = confirmed;
      } else {
        log(`A closer look (${confirm.thinkMs / 1000} s) confirms splitting ${describeBlock(first.block)}`);
        decision = confirmed;
      }
    }
    let playOn = false; // an early split declined: play the plain move instead
    if (decision.kind === "split" && decision.early) {
      const mode = splitMode();
      const { early } = decision;
      const why = describeOutlook(early);
      control.setStatus("asking", mode === "ask" ? "Early split advised: waiting for your answer" : "Early split advised");
      const choice = mode === "ask" ? await askOnSplit(decision.block, turn, early) : mode === "split" ? "split" : "play";
      log(`Splitting ${describeBlock(decision.block)} now is advised (${why}): ${choice === "split" ? "splitting it" : choice === "play" ? "playing on without splitting" : "stopping"}${mode === "ask" ? " (your choice)" : ` (split setting: ${mode})`}`);
      if (choice === "split") {
        if (!(await stillFresh())) {
          moveNo--;
          continue;
        }
        splitsThisTurn++;
        reading = (await splitWithBell(decision.block, reading, turn)) ?? reading;
        moveNo--;
        continue;
      }
      if (choice === "stop") stop(`Stopped at your request before an early split of ${describeBlock(decision.block)}. Continue with: npm run bot -- --resume`, frame, "asked");
      playOn = true;
    } else if (decision.kind === "split") {
      const mode = splitMode();
      control.setStatus("asking", mode === "ask" ? "Split needed: waiting for your answer" : "Split needed");
      const choice = splitsThisTurn >= MAX_SPLITS_PER_TURN ? "stop" : mode === "ask" ? await askOnSplit(decision.block, turn, undefined, priced?.kind === "split" ? priced.why : undefined) : mode === "rescue" ? "split" : mode;
      log(`${priced?.kind === "split" ? `A bell for ${describeBlock(decision.block)}, ${priced.why}` : `No move survives without splitting ${describeBlock(decision.block)}`}: ${choice === "split" ? "splitting it" : choice === "play" ? "playing the best move without splitting" : "stopping"}${mode === "ask" ? " (your choice)" : ` (split setting: ${mode})`}`);
      if (choice === "split") {
        if (!(await stillFresh())) {
          moveNo--;
          continue;
        }
        splitsThisTurn++;
        reading = (await splitWithBell(decision.block, reading, turn)) ?? reading;
        moveNo--;
        continue;
      }
      if (choice === "stop" || !decision.fallback) {
        stop(
          `No move survives the Next Row without the split power-up. Split ${describeBlock(decision.block)}, then run the bot again: npm run bot -- --resume`,
          frame,
          "split",
        );
      }
    }
    if (decision.kind === "lost") {
      if (control.settings.onSplit === "stop" || !decision.fallback) stop("No move survives the Next Row, even with a split: the game is lost.", frame, "lost");
      log("No move survives the Next Row, even with a split: playing the best move (likely game over)");
    }

    let { block, move } = decision.kind === "move" ? decision : decision.fallback!;
    const ranking = decision.kind === "move" ? decision.ranking : playOn && decision.kind === "split" && decision.ranking ? decision.ranking : [move];
    // Restarts and bells have had their turn by now. A gift only decides when it can't cost the round.
    const gifts = giftBlocks(blocks, readGifts(frame));
    if (gifts.length) {
      let chosen: SearchedMove | null = null;
      let why = "";
      if (move.result.lost && isLost(blocks, options)) {
        const last = lastGift(blocks, next, gifts);
        if (last) chosen = { ...move, move: last, result: resolvePlayerMove(blocks, last, next, () => next) };
        why = "The round is lost whatever is played";
      } else if (!move.result.lost && options.length === 1) {
        const doomed = (m: SearchedMove) => isDeadlock(m.result.blocks, turn + m.result.steps.length, seed);
        if (!bellAllowed()) {
          chosen = doomedGift(blocks, next, ranking, gifts, doomed);
          why = "No move can save the round any more";
        }
        if (!chosen) {
          const mode = done() ? settings.giftsAfterTarget : settings.gifts;
          chosen = giftMove(mode, blocks, next, move, ranking, gifts, doomed);
          why = `Gift boxes: ${mode}`;
        }
      }
      const giftBlock = chosen && blocks.find((b) => b.id === chosen.move.blockId);
      if (chosen && giftBlock && (chosen.move.blockId !== move.move.blockId || chosen.move.delta !== move.move.delta)) {
        log(`${why}: playing a move that breaks one, instead of ${describeBlock(block)} -> ${move.move.delta > 0 ? "right" : "left"} ${Math.abs(move.move.delta)}`);
        block = giftBlock;
        move = chosen;
      }
    }
    lastLoss = move.samples > 0 ? move.losses / move.samples : null;
    await control.show({
      move: toPanelMove(blocks, move),
      ranking: ranking.slice(0, 6).flatMap((m) => toPanelMove(blocks, m) ?? []),
      thinkMsUsed: Date.now() - started,
      preview: previewFrames(blocks, move.move, next),
      previewId: control.state.previewId + 1,
      status: "moving",
      statusText: "Moving the block, waiting for the fallout",
    });
    log(
      `Move: ${describeBlock(block)} -> ${move.move.delta > 0 ? "right" : "left"} ${Math.abs(move.move.delta)} ` +
        `(value ${move.value.toFixed(1)}, ${move.samples} futures, ${move.losses} lost, ${Date.now() - started} ms)`,
    );
    if (args["dry-run"]) return;
    if (!(await stillFresh())) {
      moveNo--;
      continue;
    }

    // The board and score before the round ends: the game-over popup hides them.
    if (move.result.lost) log(`This move probably ends the round (screenshot ${saveFrame(frame, `last-board-${pad(turn)}`)})`);

    const y = cellCentre(block.row, 0).y;
    const x1 = blockCentreX(block.col, block.w);
    const x2 = x1 + move.move.delta * CELL_W;
    // What the engine expects (bombs in the pushed row are unknown, so it can differ: then the board read wins).
    const expected = resolvePlayerMove(blocks, move.move, next, refillRowSource(seed, 0, turn + 1, DEFAULT_PLANNER_OPTIONS.rowGeneration));
    const dragged = await dragPatiently({
      drag: () => device.drag(x1, y, x2, y, DRAG_MS).catch((error: unknown) => log(`The drag failed (${error instanceof Error ? error.message.split("\n")[0] : String(error)}): checking whether it was made`)),
      hasChanged: async () => playAreaDiff(frame, await device.screenshot()) > 2,
      interrupted: () => control.pausing || control.stopRequested,
      log,
    });
    if (dragged !== "moved") {
      const now = await device.screenshot();
      const again = await readSettled();
      const seen = layoutKey(again.blocks);
      // Made after all, just now: carry on as usual.
      if (seen !== layoutKey(expected.blocks) || seen === layoutKey(blocks)) {
        if (dragged === "stuck") {
          if (++stuck >= 6) stop("The drag didn't move anything, six times in a row.", now);
          // The same board, so no misread: the game itself is stuck.
          if (seen === layoutKey(blocks)) {
            await recover("stuck", "The board hasn't moved for a minute.", now);
            reading = await readSettled();
          } else {
            log(`Nothing moved, and the board reads differently now: deciding again (screenshot ${saveFrame(now, `stuck-${pad(turn)}`)})`);
            reading = again;
          }
        } else reading = again;
        moveNo--;
        continue;
      }
    }
    stuck = 0;
    splitsThisTurn = 0;

    const played = {
      turn,
      board: blocks,
      block,
      move: move.move,
      next,
      refillPushes: expected.steps.length - 1,
      search: { value: Math.round(move.value * 100) / 100, samples: move.samples, losses: move.losses },
    };
    let after: Reading;
    const recoveriesBefore = recoveries;
    try {
      after = await readSettled();
      // Not what was expected: a bomb in the row usually, but it can be a pause in the fallout.
      if (expected.steps.length === 1 && layoutKey(after.blocks) !== layoutKey(expected.blocks)) {
        const again = await readSettled();
        if (layoutKey(again.blocks) !== layoutKey(after.blocks)) log("The board was still changing after it seemed settled: using the later reading");
        after = again;
      }
    } catch (error) {
      // The game ended (or the bot stopped) during the fallout: record the move with the engine's outcome.
      if (error instanceof Stop && error.kind === "left") keepLastBoard(frame, turn);
      if (error instanceof Stop && recording) {
        const finalScore = lastPlayingShot ? await readScore(lastPlayingShot, "final") : null;
        recording.addTurn({ ...played, boardAfter: null, lost: error.kind === "left", scoreAfter: finalScore });
        if (finalScore !== null) log(`Final score ${finalScore}`);
      }
      throw error;
    }
    if (recoveries > recoveriesBefore && layoutKey(after.blocks) === layoutKey(blocks)) {
      log("The move was undone by the crash: deciding again");
      reading = after;
      moveNo--;
      continue;
    }
    // A dog in the pushed row explains a different board; anything else is a misread or an unknown rule.
    const dogRow = expected.steps.length === 1 && layoutKey(after.blocks) !== layoutKey(expected.blocks) ? unseenDog(blocks, move.move, next, after.blocks) : null;
    if (dogRow) {
      log("A dog in the pushed row went off at once");
      played.next = dogRow;
    } else if (expected.steps.length === 1 && layoutKey(after.blocks) !== layoutKey(expected.blocks) && !after.blocks.some((b) => b.bomb) && !blocks.some((b) => b.bomb)) {
      await report("unexpected-board", `Turn ${turn} gave another board than expected, without a dog in sight (it may have gone off at once).\nExpected:\n${renderBoard(expected.blocks)}\nRead:\n${renderBoard(after.blocks)}`, after.frame);
    }
    turn += expected.steps.length;
    // The settled board right away; the score follows with the next look at the board.
    await control.show({
      turn,
      board: after.blocks.map(toPanelBlock),
      next: after.next.map((c) => [c.col, c.w]),
      nextOptions: after.options.length,
      move: null,
      ranking: [],
      preview: null,
      status: "reading",
      statusText: "Checking the board",
    });
    pending = {
      played,
      expected: expected.steps.length === 1 ? expected.blocks : null,
      risk: move.samples ? move.losses / move.samples : null,
    };
    reading = after;
  }
  await finishTurn(await device.screenshot());
  log(`Played ${MAX_MOVES} moves, stopping as asked (--moves).`);
}

async function main(): Promise<number> {
  const { thinkMs, depth, candidates, onSplit } = control.settings;
  log(`Session ${sessionDir}; device ${SERIAL}${args.instance ? ` (${args.instance})` : ""}; think ${formatRange(thinkMs)} ms, lookahead ${formatRange(depth)}, candidates ${formatRange(candidates)} (calm-danger), splits: ${onSplit}`);
  log(
    `Model ${MODEL_FILE} (${MODEL_ID}): Very safe from value ${thresholds.verySafe}, Watch below ${thresholds.watch}, Danger below ${thresholds.danger}` +
      (calibrated ? "" : " (not calibrated for this model: the first model's defaults; run npm run calibrate-safety)"),
  );
  const { bellWorth, keepBells, targetScore, restartsAfterTarget } = control.settings;
  log(
    `Restarts for a new Next Row: ${args.trial ? "not possible in Trial Mode" : bellWorth > 0 ? `on (a Little Bell is worth ${bellWorth})` : "OFF: a board that no move survives is lost without a bell"}; ` +
      `bells to keep: ${keepBells}; ${targetScore > 0 ? `from ${targetScore} points on no bells, and at most ${restartsAfterTarget} restarts per board` : "no target score"}`,
  );
  if (model.priced) log("This model chooses between playing on, a restart and a Little Bell itself (docs/model.md)");
  control.update({ device: SERIAL });
  if (!args["no-panel"] && !args["dry-run"]) {
    try {
      const url = await control.listen(Number(args["panel-port"]));
      log(`Control panel: ${url}`);
      if (!args["no-open"] && process.platform === "win32") spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    } catch (error) {
      log(`The control panel couldn't start (${error instanceof Error ? error.message : String(error)}); the bot plays on without it`);
    }
  }
  try {
    await device.connect();
    const probe = await device.screenshot();
    if (probe.width !== 1080 || probe.height !== 1920) {
      stop(`The screen is ${probe.width}x${probe.height}; the bot reads a 1080x1920 portrait screen (set the instance's display to 1080x1920 portrait).`, probe);
    }
    const { state, trialMode } = args["dry-run"] ? { state: "running", trialMode: null } : await enterGame();
    await play(state === "new" ? 0 : Number(args.turn), trialMode);
    if (pauseRequested || control.stopRequested) {
      control.setStatus("stopped", "Paused: continue with --resume");
      return 0;
    }
    recording?.stop("moves limit (--moves)");
    control.setStatus("stopped", "Finished");
    if (!args["dry-run"]) notify("Fluffy Ranch bot finished", `Played ${MAX_MOVES} moves as asked.`);
    return 0;
  } catch (error) {
    recording?.stop(error instanceof Error ? error.message : String(error));
    if (error instanceof Stop) {
      if (error.kind !== "asked") await report(error.kind === "left" ? "game-over" : "stopped", error.message, error.frame);
    } else {
      // Only when the instance still answers; the error itself matters most.
      const shot = await Promise.race([device.screenshot().catch(() => undefined), sleep(15_000).then(() => undefined)]);
      await report("crash", error instanceof Error ? error.message : String(error), shot, error);
    }
    control.setStatus("stopped", `Stopped: ${error instanceof Error ? error.message : String(error)}`);
    if (recording) log(`Recording saved: ${recording.path} (${recording.session.turns.length} turns)`);
    const turns = recording ? `\n\nRecorded turns: ${recording.session.turns.length}` : "";
    if (error instanceof Stop) {
      notify("Fluffy Ranch bot stopped", `${error.message}${turns}`);
      return 2;
    }
    log(`ERROR: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    notify("Fluffy Ranch bot crashed", `${error instanceof Error ? error.message : String(error)}\n\nSee bot-logs/ for details.${turns}`);
    return 1;
  } finally {
    scores.close();
    // Let the panel show the final state before the process (and its server) ends.
    await sleep(400);
    control.close();
  }
}

/** Nothing logged for this long, while nobody was asked anything: something hangs. */
const SILENCE_MS = 10 * 60_000;
let reportedSilence = "";
setInterval(() => {
  const last = logLines.at(-1) ?? "";
  const busy = control.state.status !== "paused" && control.state.status !== "asking" && control.state.status !== "stopped";
  if (busy && Date.now() - lastLogAt > SILENCE_MS && reportedSilence !== last) {
    reportedSilence = last;
    void report("silence", `Nothing happened for ${SILENCE_MS / 60_000} minutes (${control.state.statusText}).`, device.recentShots().at(-1)?.frame);
  }
}, 60_000).unref();

// Exit explicitly: an open panel tab keeps a connection (and so the process) alive otherwise.
process.exit(await main());
