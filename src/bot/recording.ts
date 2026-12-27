import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { saveFile } from "@/bot/save-file";
import {
  type Block,
  type Move,
  type RowCell,
  ROWS,
  applyMove,
  pushUp,
  resolvePlayerMove,
  settleWithPhases,
  splitBlock,
} from "@/domain/puzzle/engine";
import { bombCell } from "@/domain/puzzle/row-generator";
import { summarizeClears } from "@/domain/puzzle/clear-summary";
import {
  type GameRun,
  RECORDING_VERSION,
  type RecordedBlock,
  type RecordedCell,
  type RecordedMove,
  type RecordedTurn,
  type RecordingEvent,
  type RecordingSession,
  newSessionId,
  sameRecordedBoard,
  sumWidthCounts,
  toRecordedBlocks,
  toRecordedCells,
} from "@/features/puzzle/recording/game-recording";

/**
 * The Next Row as it was pushed, bombs included: bombs show only once the row is
 * in the grid, so they're taken from the board read after the push (bottom row,
 * same column and width). A row cleared at once keeps its bombs unknown (0).
 */
export function revealBombs(next: RowCell[], boardAfter: Block[]): RowCell[] {
  return next.map((cell) => {
    const landed = boardAfter.find((b) => b.row === ROWS - 1 && b.col === cell.col && b.w === cell.w);
    return landed?.bomb ? { ...cell, bomb: true } : { ...cell };
  });
}

/**
 * The Next Row with the dog that explains the board after it: one that went off as soon as it
 * was pushed is never seen. Null when a dog doesn't explain it.
 */
export function unseenDog(board: Block[], move: Move, next: RowCell[], after: Block[]): RowCell[] | null {
  const dog = bombCell(next);
  if (!dog) return null;
  const row = next.map((cell) => (cell === dog ? { ...cell, bomb: true } : { ...cell }));
  const key = (blocks: Block[]) => blocks.map((b) => `${b.row}:${b.col}:${b.w}`).sort().join(" ");
  const result = resolvePlayerMove(board, move, row, () => []);
  return result.steps.length === 1 && key(result.blocks) === key(after) ? row : null;
}

/** Clears of one move as the engine plays it: the move settles, then the row is pushed and settles. */
export function simulateClears(board: Block[], move: Move, pushed: RowCell[]) {
  const first = settleWithPhases(applyMove(board, move));
  const push = pushUp(first.blocks, pushed);
  const second = settleWithPhases(push.blocks);
  const clears = [
    ...summarizeClears(first.phases).map((c) => ({ ...c, stage: "move" as const })),
    ...summarizeClears(second.phases).map((c) => ({ ...c, stage: "push" as const })),
  ];
  const lost = push.overflow || second.blocks.some((b) => b.row === 0);
  return { clears, blocks: second.blocks, lost };
}

const recordedMove = (block: Block, move: Move): RecordedMove => ({
  row: block.row,
  fromCol: block.col,
  toCol: block.col + move.delta,
  w: block.w,
  bomb: Boolean(block.bomb),
});

export interface BotTurn {
  turn: number;
  board: Block[];
  block: Block;
  move: Move;
  /** The Next Row as read before the move (bombs unknown). */
  next: RowCell[];
  /** The board read once the fallout was over, or null when the game ended first. */
  boardAfter: Block[] | null;
  /** When `boardAfter` is null: whether the game was lost (the screen left the board). */
  lost?: boolean;
  /** Rows the game pushed by itself after the move because the board was nearly empty. */
  refillPushes: number;
  scoreAfter: number | null;
  /** Little Bells left after the turn, or null when unread. */
  bellsAfter?: number | null;
  /** Gift boxes seen after the turn. */
  gifts?: Array<[row: number, col: number]>;
  /** The Next Row after the turn, when it was read. */
  upcoming?: RowCell[];
  /** The search of the played move (value, simulated futures, how many lost). */
  search?: { value: number; samples: number; losses: number };
}

const MAX_GAP_MS = 10 * 60_000;

export type Pause = Extract<RecordingEvent, { type: "pause" }>;

/** What restarted between two looks at the game. */
export function restartedBetween(before: GameRun | null | undefined, now: GameRun | null): Pause["restarted"] {
  if (!before || !now) return null;
  if (before.boot !== now.boot) return "instance";
  return before.pid !== now.pid ? "game" : "nothing";
}

const sameRow = (a: RecordedCell[], b: RecordedCell[]) => a.map(([col, w]) => `${col}:${w}`).join() === b.map(([col, w]) => `${col}:${w}`).join();

/**
 * A bot game in the workbench's recording format (`recordings/<id>.json`, written
 * after every turn), so recorded games can later be compared with the row
 * generator and used for training.
 */
export class BotRecording {
  readonly session: RecordingSession;
  readonly path: string;
  private rowsDestroyed = 0;
  /** Splits since the last recorded turn (the next turn's `splits`). */
  private pendingSplits = 0;
  /** The board the next turn should start from: the last turn's, or the last split's, `boardAfter`. */
  private lastBoardAfter: RecordedBlock[] | null = null;
  /** A continued recording: when it was last saved, and whether the bot stopped by itself or was cut off. */
  readonly brokeOff: { since: number; after: "stop" | "cut-off" } | null = null;

  /**
   * Continues the newest recording in `dir` (after the bot stopped mid-game, e.g. for a
   * split): appends a "resumed" event. Null when there's none or it ended with a lost game.
   * `trial` picks the newest trial game or the newest real round: a paused real round stays
   * open while trials are played on the same device.
   */
  static resumeLatest(dir: string, turn: number, device?: string, trial = false): BotRecording | null {
    let files: string[];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
    } catch {
      return null;
    }
    // The newest recording from the same device (recordings from before `device` was saved match any).
    const session = files
      .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as RecordingSession)
      .filter((r) => r.source === "bot" && (!device || !r.device || r.device === device) && (r.trialMode === true) === trial)
      .at(-1);
    if (!session || session.turns.at(-1)?.lost) return null;
    return new BotRecording(dir, null, turn, null, session);
  }

  /** The turn after the last recorded one (refill pushes included). */
  get nextTurn(): number {
    const last = this.session.turns.at(-1);
    return last ? last.turn + 1 + (last.refillPushes ?? 0) : 0;
  }

  constructor(
    dir: string,
    trialMode: boolean | null,
    turn: number,
    score: number | null,
    resumed?: RecordingSession,
    device?: string,
  ) {
    if (resumed) {
      this.session = resumed;
      this.path = join(dir, `${resumed.id}.json`);
      this.rowsDestroyed = resumed.turns.at(-1)?.rowsDestroyedCounter ?? 0;
      this.brokeOff = { since: Date.parse(resumed.updatedAt), after: resumed.endedAt ? "stop" : "cut-off" };
      delete this.session.endedAt;
      this.session.events.push({ type: "resumed", at: new Date().toISOString(), turn: this.nextTurn });
      this.save();
      return;
    }
    const now = new Date();
    const id = newSessionId(now);
    this.path = join(dir, `${id}.json`);
    mkdirSync(dir, { recursive: true });
    this.session = {
      version: RECORDING_VERSION,
      id,
      source: "bot",
      trialMode,
      ...(device ? { device } : {}),
      startedAt: now.toISOString(),
      updatedAt: now.toISOString(),
      turns: [],
      events: [{ type: "started", at: now.toISOString(), turn, rowsDestroyed: 0, score }],
    };
    this.save();
  }

  addTurn(t: BotTurn): RecordedTurn {
    const previousAfter = this.lastBoardAfter ?? this.session.turns.at(-1)?.boardAfter ?? null;
    const board = toRecordedBlocks(t.board);
    const pushed = t.boardAfter ? revealBombs(t.next, t.boardAfter) : t.next;
    const sim = simulateClears(t.board, t.move, pushed);
    const rows = sim.clears.reduce((n, c) => n + c.rows, 0);
    this.rowsDestroyed += rows;
    const move = recordedMove(t.block, t.move);
    const turn: RecordedTurn = {
      index: this.session.turns.length,
      turn: t.turn,
      at: new Date().toISOString(),
      kind: "player",
      board,
      boardEdited: previousAfter ? !sameRecordedBoard(previousAfter, board) : false,
      ...(this.pendingSplits > 0 ? { splits: this.pendingSplits } : {}),
      move,
      moveSource: "bot",
      analysisRank: 1,
      analysisTop: move,
      nextRow: toRecordedCells(pushed),
      nextRowRandomized: false,
      clears: sim.clears,
      rowsDestroyed: rows,
      blocksDestroyed: sumWidthCounts(sim.clears),
      boardAfter: toRecordedBlocks(t.boardAfter ?? sim.blocks),
      ...(t.search ? { search: t.search } : {}),
      ...(t.bellsAfter != null ? { bellsAfter: t.bellsAfter } : {}),
      ...(t.gifts?.length ? { gifts: t.gifts } : {}),
      ...(t.boardAfter ? {} : { boardAfterPredicted: true }),
      ...(t.refillPushes > 0 ? { refillPushes: t.refillPushes } : {}),
      ...(t.boardAfter && t.refillPushes === 0 && !sameRecordedBoard(toRecordedBlocks(sim.blocks), toRecordedBlocks(t.boardAfter))
        ? { unexplained: true }
        : {}),
      lost: t.boardAfter ? false : (t.lost ?? sim.lost),
      rowsDestroyedCounter: this.rowsDestroyed,
      scoreAfter: t.scoreAfter,
    };
    this.session.turns.push(turn);
    if (t.upcoming) this.session.upcomingRow = toRecordedCells(t.upcoming);
    else delete this.session.upcomingRow;
    this.pendingSplits = 0;
    this.lastBoardAfter = null;
    this.save();
    return turn;
  }

  /**
   * The bot split `block` with the Little Bell before the move of turn `turn`; `boardAfter`
   * is the board read once it settled (the clears are the engine's).
   */
  /** Notes the model the bot plays with from `turn` on, when it differs from the last one noted. */
  noteModel(turn: number, file: string, id: string): void {
    const last = [...this.session.events].reverse().find((e) => e.type === "model");
    if (last?.type === "model" && last.id === id) return;
    this.session.events.push({ type: "model", at: new Date().toISOString(), turn, file, id });
    this.save();
  }

  /** Restarts already tried on this turn's board (a split makes it another board). */
  reloadsAt(turn: number, from = turn): number {
    let tried = 0;
    for (const e of this.session.events) {
      if ((e.type !== "block-split" && e.type !== "reload") || e.turn < from || e.turn > turn) continue;
      tried = e.type === "reload" ? tried + 1 : 0;
    }
    return tried;
  }

  /** What this round took so far. `playedMs` leaves out breaks: more than 10 minutes without a turn or restart. */
  totals(): { playedMs: number; restarts: number; bellsUsed: number } {
    const { events, turns } = this.session;
    const times = [...events, ...turns].map((e) => Date.parse(e.at)).filter(Number.isFinite).sort((a, b) => a - b);
    const playedMs = times.reduce((sum, t, i) => sum + (i > 0 && t - times[i - 1]! <= MAX_GAP_MS ? t - times[i - 1]! : 0), 0);
    return { playedMs, restarts: events.filter((e) => e.type === "reload").length, bellsUsed: events.filter((e) => e.type === "block-split").length };
  }

  addReload(turn: number, from: RowCell[], to: RowCell[]): void {
    this.session.events.push({ type: "reload", at: new Date().toISOString(), turn, from: toRecordedCells(from), to: toRecordedCells(to) });
    this.session.upcomingRow = toRecordedCells(to);
    this.save();
  }

  /** The game's run now, to compare with after the next pause. */
  noteRun(run: GameRun | null): void {
    if (!run) return;
    this.session.gameRun = run;
    this.save();
  }

  /** The bot didn't play from `since` until now. `board` and `next` are what it reads now, or null when that can't be compared. */
  addPause(p: { turn: number; since: number; after: Pause["after"]; run: GameRun | null; board: Block[] | null; next: RowCell[] | null }): Pause {
    const now = Date.now();
    const board = this.lastBoardAfter ?? this.session.turns.at(-1)?.boardAfter;
    const row = this.session.upcomingRow;
    const pause: Pause & { at: string } = {
      type: "pause",
      at: new Date(now).toISOString(),
      turn: p.turn,
      ms: Math.max(0, now - p.since),
      after: p.after,
      restarted: restartedBetween(this.session.gameRun, p.run),
      boardChanged: p.board && board ? !sameRecordedBoard(board, toRecordedBlocks(p.board)) : null,
      nextRowChanged: p.next && row ? !sameRow(row, toRecordedCells(p.next)) : null,
    };
    this.session.events.push(pause);
    if (p.run) this.session.gameRun = p.run;
    if (p.next) this.session.upcomingRow = toRecordedCells(p.next);
    this.save();
    return pause;
  }

  addSplit(turn: number, board: Block[], block: Block, boardAfter: Block[]): void {
    const settled = settleWithPhases(splitBlock(board, block.id));
    const clears = summarizeClears(settled.phases);
    this.rowsDestroyed += clears.reduce((n, c) => n + c.rows, 0);
    const [recorded] = toRecordedBlocks([block]);
    this.session.events.push({
      type: "block-split",
      at: new Date().toISOString(),
      turn,
      turnsRecorded: this.session.turns.length,
      block: recorded!,
      source: "advised",
      clears,
      boardAfter: toRecordedBlocks(boardAfter),
      rowsDestroyedCounter: this.rowsDestroyed,
    });
    this.pendingSplits++;
    this.lastBoardAfter = toRecordedBlocks(boardAfter);
    this.save();
  }

  stop(reason: string): void {
    const at = new Date().toISOString();
    this.session.events.push({ type: "stopped", at, reason });
    this.session.endedAt = at;
    this.save();
  }

  private save(): void {
    this.session.updatedAt = new Date().toISOString();
    saveFile(this.path, `${JSON.stringify(this.session, null, 2)}\n`);
  }
}
