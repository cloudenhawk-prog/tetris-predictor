import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import { createHash } from "node:crypto";
import { PANEL_HTML } from "@/bot/panel-page";
import { GIFT_MODES, type GiftMode } from "@/bot/gifts";
import type { PreviewFrame } from "@/bot/preview";
import { type Range, type Strength, formatRange } from "@/bot/strength";
import { DEFAULT_THRESHOLDS, type SafetyThresholds } from "@/bot/safety";

/** What the bot does when only a split survives. */
/**
 * ask: ask about every split (needed or early); split: split whenever advised; rescue: split
 * only when nothing else survives (no early splits); play: never split; stop: stop the bot
 * when a split is needed (command line only).
 */
export type OnSplit = "ask" | "split" | "rescue" | "play" | "stop";
export type SplitAnswer = "split" | "play" | "stop";

/**
 * The search settings are ranges, [calm, danger]: the bot uses the low end when very
 * safe and the high end from Watch on (see `strength.ts`). Equal ends: a fixed value.
 */
export interface Settings {
  /** Search time per move. */
  thinkMs: Range;
  /** Rows of lookahead in each simulated future. */
  depth: Range;
  /** Best moves by the network the search compares. */
  candidates: Range;
  onSplit: OnSplit;
  /** Restarts for a new Next Row that a Little Bell is worth (0: never restart); see `reload.ts`. */
  bellWorth: number;
  /** Little Bells that are never used without asking. */
  keepBells: number;
  /** From this score on, no bells and few restarts: the game ends when it ends (0 = no target). */
  targetScore: number;
  /** Restarts per board from the target score on (0: none). */
  restartsAfterTarget: number;
  /** How much a gift box may decide the move (see `gifts.ts`), before the target score and from it on. */
  gifts: GiftMode;
  giftsAfterTarget: GiftMode;
}

export const SETTING_LIMITS = {
  thinkMs: [200, 15_000],
  depth: [1, 6],
  candidates: [2, 12],
} as const;
const COUNT_LIMITS = { bellWorth: [0, 99], keepBells: [0, 99], targetScore: [0, 999_999], restartsAfterTarget: [0, 99] } as const;

/** A block on the board: [row, col, width, bomb]. Row 0 is the top. */
export type PanelBlock = [row: number, col: number, w: number, bomb: 0 | 1];

export interface PanelMove {
  text: string;
  row: number;
  col: number;
  w: number;
  delta: number;
  value: number;
  samples: number;
  losses: number;
  lost: boolean;
}

export interface HistoryPoint {
  turn: number;
  score: number | null;
  /** Occupied rows (10 = top reached). */
  height: number;
  /** Share of simulated futures of the chosen move that were lost (0-1), null when not searched. */
  risk: number | null;
}

export interface PanelState {
  /** The page's version: an open tab reloads itself when a restarted bot serves a newer page. */
  page: string;
  instance: string;
  device: string;
  recording: string | null;
  trialMode: boolean | null;
  status: "starting" | "reading" | "thinking" | "moving" | "paused" | "asking" | "stopped";
  statusText: string;
  paused: boolean;
  turn: number | null;
  score: number | null;
  board: PanelBlock[];
  next: Array<[col: number, w: number]>;
  /** Other Next Rows that fit when the hint hand hid part of it. */
  nextOptions: number;
  move: PanelMove | null;
  ranking: PanelMove[];
  thinkMsUsed: number | null;
  /** The settings picked for the current move from the ranges, by danger. */
  strength: Strength | null;
  /** The model in use and its safety thresholds (for the panel's levels). */
  model: string;
  /** The model weighs playing on, restarts and bells itself (bot/three-way.ts): the page shows what applies then. */
  priced: boolean;
  /** What such a model thinks of this board: playing on, and a restart with its price taken off (null: not allowed now). */
  weighed: { play: number | null; restart: number | null } | null;
  /** What this round took so far, over every time the bot was started. */
  totals: { playedMs: number; restarts: number; bellsUsed: number } | null;
  bellsLeft: number | null;
  thresholds: SafetyThresholds;
  /** The engine's frames of the chosen move, animated in the panel (null when there's none). */
  preview: PreviewFrame[] | null;
  /** Changes with every new preview, so the page starts each animation once. */
  previewId: number;
  history: HistoryPoint[];
  /** Turns at which a Little Bell was used this game (one entry per bell). */
  bells: number[];
  /**
   * A split question. `early`: not lost yet, so playing on without splitting is an answer
   * too; otherwise not splitting means game over, so only split or stop are offered.
   */
  question: { id: number; text: string; block: PanelBlock; early: boolean; answers: SplitAnswer[] } | null;
  log: string[];
  settings: Settings;
}

/**
 * The bot's live state and controls, served as a small web page (see panel-page.ts):
 * GET / (page), GET /events (state stream), POST /pause, /resume, /stop, /settings, /answer.
 */
export class Control {
  readonly state: PanelState;
  stopRequested = false;
  private clients = new Set<ServerResponse>();
  private pending: { id: number; resolve: (answer: SplitAnswer) => void } | null = null;
  private nextQuestionId = 1;
  private wake: (() => void) | null = null;
  private broadcastTimer: NodeJS.Timeout | null = null;
  url: string | null = null;
  private server: ReturnType<typeof createServer> | null = null;

  constructor(settings: Settings, info: { instance: string; device: string }) {
    this.state = {
      page: createHash("sha1").update(PANEL_HTML).digest("hex").slice(0, 12),
      ...info,
      recording: null,
      trialMode: null,
      status: "starting",
      statusText: "Starting",
      paused: false,
      turn: null,
      score: null,
      board: [],
      next: [],
      nextOptions: 0,
      move: null,
      ranking: [],
      thinkMsUsed: null,
      strength: null,
      model: "",
      priced: false,
      weighed: null,
      totals: null,
      bellsLeft: null,
      thresholds: DEFAULT_THRESHOLDS,
      preview: null,
      previewId: 0,
      history: [],
      bells: [],
      question: null,
      log: [],
      settings,
    };
  }

  get settings(): Settings {
    return this.state.settings;
  }

  update(partial: Partial<PanelState>): void {
    Object.assign(this.state, partial);
    this.broadcast();
  }

  /**
   * Applies `partial` and sends it to the page right away, then yields once so the data
   * leaves before the bot blocks (the move search runs synchronously for its think time).
   */
  async show(partial: Partial<PanelState>): Promise<void> {
    Object.assign(this.state, partial);
    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer);
      this.broadcastTimer = null;
    }
    this.send();
    if (this.clients.size) await new Promise((r) => setImmediate(r));
  }

  private send(): void {
    const data = `data: ${JSON.stringify(this.state)}\n\n`;
    for (const client of this.clients) client.write(data);
  }

  setStatus(status: PanelState["status"], statusText: string): void {
    this.update({ status, statusText });
  }

  log(line: string): void {
    this.state.log.push(line);
    if (this.state.log.length > 120) this.state.log.splice(0, this.state.log.length - 120);
    this.broadcast();
  }

  addBell(turn: number): void {
    this.state.bells.push(turn);
    this.broadcast();
  }

  addHistory(point: HistoryPoint): void {
    this.state.history.push(point);
    if (this.state.history.length > 400) this.state.history.shift();
    this.broadcast();
  }

  /** Resolves once the bot isn't paused (immediately when it isn't). True if it had to wait. */
  /** Whether Pause was pressed in the panel (and Resume not yet). */
  get pausing(): boolean {
    return this.state.paused && !this.stopRequested;
  }

  async waitWhilePaused(): Promise<boolean> {
    if (!this.state.paused || this.stopRequested) return false;
    const before = { status: this.state.status, statusText: this.state.statusText };
    this.setStatus("paused", "Paused: press Resume to continue");
    while (this.state.paused && !this.stopRequested) await new Promise<void>((r) => (this.wake = r));
    this.setStatus(before.status, before.statusText);
    return true;
  }

  /** Puts a split question on the page; resolves with the answer, or null when `cancel` fires first. */
  ask(text: string, block: PanelBlock, early: boolean, cancel: Promise<unknown>): Promise<SplitAnswer | null> {
    const id = this.nextQuestionId++;
    const answers: SplitAnswer[] = early ? ["split", "play", "stop"] : ["split", "stop"];
    this.update({ question: { id, text, block, early, answers } });
    return new Promise<SplitAnswer | null>((resolve) => {
      const done = (answer: SplitAnswer | null) => {
        if (this.pending?.id === id) this.pending = null;
        if (this.state.question?.id === id) this.update({ question: null });
        resolve(answer);
      };
      this.pending = { id, resolve: done };
      void cancel.then(() => done(null));
    });
  }

  /** Called with the new settings whenever they change (the bot saves them for its next start). */
  onSettingsChange: ((settings: Settings) => void) | null = null;

  /** Applies saved settings at start (the same checks as the panel's, without the log line). */
  restoreSettings(input: Record<string, unknown>): void {
    this.applySettings(input, true);
  }

  private applySettings(input: Record<string, unknown>, quiet = false): void {
    const s = { ...this.state.settings };
    // A number sets both ends; [min, max] a range.
    const clamp = (key: keyof typeof SETTING_LIMITS, v: unknown) => {
      const ends = (Array.isArray(v) ? v : [v, v]).map(Number);
      if (ends.length !== 2 || !ends.every(Number.isFinite)) return;
      const [lo, hi] = SETTING_LIMITS[key];
      const [a, b] = ends.map((n) => Math.round(Math.min(hi, Math.max(lo, n)))) as [number, number];
      s[key] = a <= b ? [a, b] : [b, a];
    };
    if ("thinkMs" in input) clamp("thinkMs", input.thinkMs);
    if ("depth" in input) clamp("depth", input.depth);
    if ("candidates" in input) clamp("candidates", input.candidates);
    if (typeof input.onSplit === "string" && ["ask", "split", "rescue", "play", "stop"].includes(input.onSplit)) {
      s.onSplit = input.onSplit as OnSplit;
    }
    for (const key of ["bellWorth", "keepBells", "targetScore", "restartsAfterTarget"] as const) {
      const n = typeof input[key] === "number" ? Math.round(input[key]) : NaN;
      if (Number.isFinite(n)) s[key] = Math.min(COUNT_LIMITS[key][1], Math.max(COUNT_LIMITS[key][0], n));
    }
    for (const key of ["gifts", "giftsAfterTarget"] as const) if (GIFT_MODES.includes(input[key] as GiftMode)) s[key] = input[key] as GiftMode;
    const show = (v: Settings[keyof Settings]) => (Array.isArray(v) ? formatRange(v) : v);
    const changed = (Object.keys(s) as Array<keyof Settings>).filter((k) => String(s[k]) !== String(this.state.settings[k]));
    this.state.settings = s;
    if (changed.length) this.onSettingsChange?.(s);
    if (changed.length && !quiet) this.log(`[${new Date().toLocaleTimeString()}] [panel] Settings: ${changed.map((k) => `${k} ${show(s[k])}`).join(", ")} (from the next move)`);
    this.broadcast();
  }

  private broadcast(): void {
    if (this.broadcastTimer) return;
    // At most ~10 updates a second.
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      this.send();
    }, 100);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(PANEL_HTML);
      return;
    }
    if (req.method === "GET" && url.pathname === "/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
      res.write(`data: ${JSON.stringify(this.state)}\n\n`);
      this.clients.add(res);
      req.on("close", () => this.clients.delete(res));
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(404).end();
      return;
    }
    // Only the page itself may post (no other site can drive the bot from a browser tab).
    const origin = req.headers.origin;
    const own = (o: string) => {
      try {
        const u = new URL(o);
        return ["localhost", "127.0.0.1"].includes(u.hostname) && this.url !== null && new URL(this.url).port === u.port;
      } catch {
        return false;
      }
    };
    if (origin && !own(origin)) {
      res.writeHead(403).end();
      return;
    }
    let body: Record<string, unknown> = {};
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const text = Buffer.concat(chunks).toString("utf8");
      body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      res.writeHead(400).end();
      return;
    }
    switch (url.pathname) {
      case "/pause":
        if (!this.state.paused) this.log(`[${new Date().toLocaleTimeString()}] [panel] Pause: the bot holds before its next move`);
        this.state.paused = true;
        break;
      case "/resume":
        if (this.state.paused) this.log(`[${new Date().toLocaleTimeString()}] [panel] Resume`);
        this.state.paused = false;
        this.wake?.();
        break;
      case "/stop":
        this.log(`[${new Date().toLocaleTimeString()}] [panel] Stop: the bot finishes its move, saves the recording and exits (continue with --resume)`);
        this.stopRequested = true;
        this.state.paused = false;
        this.wake?.();
        break;
      case "/settings":
        this.applySettings(body);
        break;
      case "/answer": {
        const answer = body.answer as SplitAnswer;
        const offered = this.state.question?.answers ?? [];
        if (this.pending && body.id === this.pending.id && offered.includes(answer)) {
          this.log(`[${new Date().toLocaleTimeString()}] [panel] Split question answered: ${answer}`);
          this.pending.resolve(answer);
        }
        break;
      }
      default:
        res.writeHead(404).end();
        return;
    }
    this.broadcast();
    res.writeHead(204).end();
  }

  /** Serves the panel on localhost from `port` (or the next free port). Returns its URL. */
  listen(port: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => void this.handle(req, res));
      this.server = server;
      let tries = 0;
      server.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE" && tries++ < 10) server.listen(port + tries, "127.0.0.1");
        else reject(error);
      });
      server.on("listening", () => {
        const address = server.address();
        this.url = `http://localhost:${typeof address === "object" && address ? address.port : port}`;
        resolve(this.url);
      });
      server.unref();
      server.listen(port, "127.0.0.1");
    });
  }

  close(): void {
    for (const client of this.clients) client.end();
    this.clients.clear();
    this.server?.close();
  }
}
