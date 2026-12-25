import { type Block, COLS, ROWS, type RowCell, newId } from "@/domain/puzzle/engine";
import { type Frame, type Rect, type Rgb, frameDiff, hsv, meanRgb, share } from "@/bot/frame";

/**
 * Screen geometry of the Fluffy Ranch mini game on a 1080x1920 portrait screen.
 * Everything is a fixed position: the board doesn't scroll or scale.
 */
export const LAYOUT = {
  width: 1080,
  height: 1920,
  board: { x0: 45, y0: 438, x1: 1035, y1: 1675 },
  /** Centre line of the Next Row bar under the board. */
  nextRowY: 1735,
  /** Start (landing page) and Herd (board page) share this centre. */
  centreButton: { x: 540, y: 1030 },
  trialOk: { x: 540, y: 1127 },
  trialCheckbox: { x: 430, y: 1208 },
  /** The "i" (Information) button top left; tapping outside the popup it opens (the scenery above it) closes it. */
  infoButton: { x: 38, y: 112 },
  infoOutside: { x: 540, y: 200 },
  /** The Little Bell power-up (splits a block into 1-wide blocks), top right above the board. */
  littleBell: { x: 753, y: 320 },
  /** The Next Row bar, without the frame around it. */
  nextRow: { x0: 48, y0: 1724, x1: 1032, y1: 1748 },
} as const;

export const CELL_W = (LAYOUT.board.x1 - LAYOUT.board.x0) / COLS;
export const CELL_H = (LAYOUT.board.y1 - LAYOUT.board.y0) / ROWS;

export const cellRect = (row: number, col: number, inset = 0): Rect => ({
  x0: LAYOUT.board.x0 + col * CELL_W + inset,
  y0: LAYOUT.board.y0 + row * CELL_H + inset,
  x1: LAYOUT.board.x0 + (col + 1) * CELL_W - inset,
  y1: LAYOUT.board.y0 + (row + 1) * CELL_H - inset,
});

export const cellCentre = (row: number, col: number) => ({
  x: LAYOUT.board.x0 + (col + 0.5) * CELL_W,
  y: LAYOUT.board.y0 + (row + 0.5) * CELL_H,
});

/** Screen x of the centre of a block that starts at `col` and is `w` wide. */
export const blockCentreX = (col: number, w: number) => LAYOUT.board.x0 + (col + w / 2) * CELL_W;

// --- Pages -----------------------------------------------------------------------------

export type Page = "start" | "trial-notice" | "herd" | "playing" | "info" | "unknown";

interface RegionCheck {
  rect: Rect;
  /** The region's mean colour: one of these. */
  rgb: Rgb[];
}

const REGIONS = {
  frameLeft: { x0: 26, y0: 450, x1: 38, y1: 1660 },
  frameBottom: { x0: 60, y0: 1683, x1: 1020, y1: 1693 },
  centre: { x0: 520, y0: 1010, x1: 560, y1: 1050 },
  ok: { x0: 500, y0: 1110, x1: 580, y1: 1140 },
  back: { x0: 40, y0: 1820, x1: 110, y1: 1880 },
  infoTitle: { x0: 420, y0: 325, x1: 660, y1: 375 },
  infoClose: { x0: 950, y0: 315, x1: 995, y1: 355 },
} satisfies Record<string, Rect>;

/**
 * What each page looks like, as mean colours of fixed UI regions (measured on
 * the fixtures). Loose on purpose: a page only has to be roughly right, while a
 * popup (game over, rewards, anything) dims or covers these regions.
 */
const FRAME_BEIGE: Rgb = [233, 217, 199];
const FRAME_PINK: Rgb = [233, 167, 151];

const PAGES: Record<Exclude<Page, "unknown">, RegionCheck[]> = {
  // The board frame is beige, or pink while the stack is close to the top (danger warning).
  playing: [
    { rect: REGIONS.frameLeft, rgb: [FRAME_BEIGE, FRAME_PINK] },
    { rect: REGIONS.frameBottom, rgb: [FRAME_BEIGE, FRAME_PINK] },
    { rect: REGIONS.back, rgb: [[161, 126, 90]] },
  ],
  herd: [
    { rect: REGIONS.frameLeft, rgb: [[117, 109, 100]] },
    { rect: REGIONS.frameBottom, rgb: [[117, 109, 100]] },
    { rect: REGIONS.centre, rgb: [[182, 144, 67]] },
    { rect: REGIONS.back, rgb: [[161, 126, 90]] },
  ],
  start: [
    { rect: REGIONS.frameBottom, rgb: [[219, 209, 184]] },
    { rect: REGIONS.centre, rgb: [[176, 137, 58]] },
    { rect: REGIONS.back, rgb: [[161, 126, 90]] },
  ],
  // The Information popup ("i" button): opening and closing it makes the hint hand go away for a while.
  info: [
    { rect: REGIONS.frameLeft, rgb: [[70, 57, 49]] },
    { rect: REGIONS.infoTitle, rgb: [[218, 200, 175]] },
    { rect: REGIONS.infoClose, rgb: [[166, 111, 88]] },
  ],
  "trial-notice": [
    { rect: REGIONS.frameLeft, rgb: [[48, 43, 39]] },
    { rect: REGIONS.centre, rgb: [[231, 225, 211]] },
    { rect: REGIONS.ok, rgb: [[130, 156, 128]] },
  ],
};

/** Largest per-channel difference of a region's mean colour that still counts as a match. */
export const PAGE_TOLERANCE = 40;

const colourDistance = (a: Rgb, b: Rgb) => Math.max(...a.map((v, i) => Math.abs(v - (b[i] ?? 0))));

export function classifyPage(frame: Frame): Page {
  if (frame.width !== LAYOUT.width || frame.height !== LAYOUT.height) return "unknown";
  for (const [page, checks] of Object.entries(PAGES) as [Exclude<Page, "unknown">, RegionCheck[]][]) {
    if (checks.every((c) => {
        const mean = meanRgb(frame, c.rect, 3);
        return c.rgb.some((rgb) => colourDistance(mean, rgb) <= PAGE_TOLERANCE);
      })) return page;
  }
  return "unknown";
}

/**
 * Whether the game asks which block to split ("Please select the flock to be separated"),
 * after a tap on the Little Bell: the board as usual, under a dimmed banner with white text.
 */
export function isBellPrompt(frame: Frame): boolean {
  if (classifyPage(frame) !== "playing") return false;
  const banner = meanRgb(frame, { x0: 300, y0: 95, x1: 1000, y1: 165 });
  const text = share(frame, { x0: 220, y0: 180, x1: 860, y1: 285 }, ([r, g, b]) => r > 235 && g > 235 && b > 235);
  return colourDistance(banner, [102, 113, 107]) <= PAGE_TOLERANCE && text > 0.07;
}

/**
 * Whether the round was lost: "Some sheep have escaped" (End / Use Items) or "Game Over" (Over /
 * Try Again). Both are a red button left and a green one right, over the darkened board.
 */
export function isGameOver(frame: Frame): boolean {
  if (frame.width !== LAYOUT.width || frame.height !== LAYOUT.height || classifyPage(frame) !== "unknown") return false;
  const red = share(frame, { x0: 200, y0: 1160, x1: 440, y1: 1190 }, ([r, g, b]) => r > 110 && r > 1.7 * g && r > 1.5 * b);
  const green = share(frame, { x0: 650, y0: 1160, x1: 880, y1: 1190 }, ([r, g, b]) => g > 80 && g > 1.3 * r && g > 1.1 * b);
  const dark = Math.max(...meanRgb(frame, { x0: 60, y0: 1500, x1: 1020, y1: 1660 }, 6)) < 90;
  return red > 0.4 && green > 0.4 && dark;
}

/** Whether Trial Mode is ticked on the start page (green tick vs empty brown box). */
export function isTrialTicked(frame: Frame): boolean {
  const { x, y } = LAYOUT.trialCheckbox;
  const [r, g, b] = meanRgb(frame, { x0: x - 6, y0: y - 6, x1: x + 6, y1: y + 6 }, 1);
  return g > r + 20 && g > b;
}

// --- Board -----------------------------------------------------------------------------

/** Dark outline/soil pixels: only blocks have them, never the grass or dirt background. */
const isDark = (px: Rgb) => Math.max(...px) < 90;
const isBarYellow = (px: Rgb) => {
  const { s, v } = hsv(px);
  return s > 120 && v > 150;
};

export const THRESHOLDS = {
  /** Share of dark pixels for a cell to hold a block (empty cells ~0.00, blocks 0.08-0.25). */
  occupied: 0.04,
  /** `boundaryGap` above this: two blocks meet here (between 0.93-1.00, inside one block ≤0.27). */
  boundaryGap: 0.6,
};

export interface CellFeatures {
  dark: number;
}

export function cellFeatures(frame: Frame, row: number, col: number): CellFeatures {
  return { dark: share(frame, cellRect(row, col, 5), isDark) };
}

/**
 * How strongly boundary `col` (between col-1 and col) separates two blocks: where
 * two blocks meet, their outlines draw a dark vertical line through the soil band
 * at the bottom of the cell; inside one block the soil is continuous mid-brown.
 * Returns the darkest pixel column's dark share (between blocks ~1, inside ≤0.3).
 */
export function boundaryGap(frame: Frame, row: number, col: number): number {
  const x0 = Math.round(LAYOUT.board.x0 + col * CELL_W) - 8;
  const y0 = Math.round(LAYOUT.board.y0 + (row + 0.78) * CELL_H);
  const y1 = Math.round(LAYOUT.board.y0 + (row + 0.9) * CELL_H);
  let best = 0;
  for (let x = x0; x <= x0 + 16; x++) {
    best = Math.max(best, share(frame, { x0: x, y0, x1: x + 1, y1 }, isDark, 1));
  }
  return best;
}

export type BombDetector = (frame: Frame, block: { row: number; col: number; w: number }) => boolean;

export interface BoardReading {
  blocks: Block[];
  /** Anything that looked off (e.g. a block wider than the game allows). */
  warnings: string[];
}

export const MAX_BLOCK_WIDTH = 4;

export function readBoard(frame: Frame, isBomb: BombDetector = () => false): BoardReading {
  const blocks: Block[] = [];
  const warnings: string[] = [];
  for (let row = 0; row < ROWS; row++) {
    let start = -1;
    const close = (end: number) => {
      if (start < 0) return;
      const w = end - start;
      if (w > MAX_BLOCK_WIDTH) warnings.push(`row ${row}: ${w}-wide block at col ${start}`);
      const block: Block = { id: newId(), row, col: start, w };
      if (isBomb(frame, block)) block.bomb = true;
      blocks.push(block);
      start = -1;
    };
    for (let col = 0; col < COLS; col++) {
      const occupied = cellFeatures(frame, row, col).dark >= THRESHOLDS.occupied;
      if (!occupied) {
        close(col);
        continue;
      }
      if (start >= 0 && boundaryGap(frame, row, col) >= THRESHOLDS.boundaryGap) close(col);
      if (start < 0) start = col;
    }
    close(COLS);
  }
  return { blocks, warnings };
}

/**
 * In the Next Row bar there is only saturated yellow (s ~180, v ~217) and the dark
 * track (v ~44). Anything else is the game's hint hand: its whitish body (s 25-65,
 * v 220+) or its grey outline and shadow (v ~90-120).
 */
const isHandLike = (px: Rgb) => !isBarYellow(px) && hsv(px).v > 70;

type Verdict = "yes" | "no" | "unknown";

const isTrack = (px: Rgb) => hsv(px).v <= 70;

/**
 * Whether `rect` is yellow in the bar, judged over several screenshots and only on
 * pixels the hand doesn't touch. "yes": one screenshot shows at least `need` yellow
 * among them (the hand hides yellow but never makes any, so that wins). "no": one
 * shows at least `track` of the dark track, which the hand never looks like.
 */
function barYellow(frames: Frame[], rect: Rect, need: number, track: number, step: number): Verdict {
  let verdict: Verdict = "unknown";
  for (const frame of frames) {
    const hand = share(frame, rect, isHandLike, step);
    const yellow = share(frame, rect, isBarYellow, step);
    if (hand < 0.6 && yellow / (1 - hand) >= need) return "yes";
    if (share(frame, rect, isTrack, step) >= track) verdict = "no";
  }
  return verdict;
}

export interface NextRowReading {
  /** The row, taking anything the hand hides as empty/split (use `options` when `hidden`). */
  cells: RowCell[];
  /** Some column or segment boundary was hidden by the hint hand in every screenshot. */
  hidden: boolean;
  /** Every row that fits what could be seen (just `cells` when nothing is hidden). */
  options: RowCell[][];
}

/** Rows (filled 1-7 cells) from per-column fill and per-boundary join verdicts, unknowns tried both ways. */
function rowsFrom(fill: Verdict[], join: Verdict[]): RowCell[][] {
  const unknowns = [...fill.map((v, i) => (v === "unknown" ? `f${i}` : "")), ...join.map((v, i) => (v === "unknown" ? `j${i}` : ""))].filter(Boolean);
  const rows = new Map<string, RowCell[]>();
  for (let mask = 0; mask < 1 << Math.min(unknowns.length, 6); mask++) {
    const pick = (kind: "f" | "j", i: number, v: Verdict) => (v === "unknown" ? Boolean(mask & (1 << unknowns.indexOf(`${kind}${i}`))) : v === "yes");
    const cells: RowCell[] = [];
    let start = -1;
    const close = (end: number) => {
      if (start >= 0) cells.push({ id: 0, col: start, w: end - start });
      start = -1;
    };
    for (let col = 0; col < COLS; col++) {
      if (!pick("f", col, fill[col]!)) {
        close(col);
        continue;
      }
      if (start >= 0 && !pick("j", col, join[col]!)) close(col);
      if (start < 0) start = col;
    }
    close(COLS);
    const filled = cells.reduce((n, c) => n + c.w, 0);
    const key = cells.map((c) => `${c.col}:${c.w}`).join(" ");
    if (filled >= 1 && filled <= COLS - 1 && !rows.has(key)) rows.set(key, cells.map((c) => ({ ...c, id: newId() })));
  }
  return [...rows.values()];
}

/**
 * The Next Row bar: yellow rounded segments, one per incoming block. Bombs aren't
 * shown. Pass several screenshots of the same (still) board to see past the hint
 * hand, which moves over the bar.
 */
export function readNextRowFrom(frames: Frame[]): NextRowReading {
  const y = LAYOUT.nextRowY;
  const fill: Verdict[] = [];
  // join[col]: the boundary between col-1 and col is inside one segment (no dark gap).
  const join: Verdict[] = ["no"];
  for (let col = 0; col < COLS; col++) {
    const x = LAYOUT.board.x0 + (col + 0.5) * CELL_W;
    fill.push(barYellow(frames, { x0: x - 20, y0: y - 4, x1: x + 20, y1: y + 5 }, 0.6, 0.5, 2));
    if (col > 0) {
      // Segments are separated by a narrow (~6 px) dark gap exactly at the column boundary.
      const b = LAYOUT.board.x0 + col * CELL_W;
      join.push(barYellow(frames, { x0: b - 6, y0: y - 1, x1: b + 7, y1: y + 2 }, 0.95, 0.15, 1));
    }
  }
  const sure = (v: Verdict): Verdict => (v === "unknown" ? "no" : v);
  const cells = rowsFrom(fill.map(sure), join.map(sure))[0] ?? [];
  // A boundary only matters between two filled columns.
  const relevantJoin = join.map((v, col) => (col > 0 && fill[col] !== "no" && fill[col - 1] !== "no" ? v : "no"));
  const hidden = fill.includes("unknown") || relevantJoin.includes("unknown");
  return { cells, hidden, options: hidden ? rowsFrom(fill, relevantJoin) : [cells] };
}

export const readNextRow = (frame: Frame): RowCell[] => readNextRowFrom([frame]).cells;

/**
 * How much the board and Next Row changed between two frames (0 = identical). The frame
 * around the board is left out: it blinks pink when the stack is close to the top.
 */
export const playAreaDiff = (a: Frame, b: Frame) => {
  const area = ({ x0, y0, x1, y1 }: Rect) => (x1 - x0) * (y1 - y0);
  const rects = [LAYOUT.board, LAYOUT.nextRow];
  return rects.reduce((sum, rect) => sum + frameDiff(a, b, rect) * area(rect), 0) / rects.reduce((sum, rect) => sum + area(rect), 0);
};

/** Text picture of a board and the next row, for logs. Bombs are `*`, blocks use letters. */
export function renderBoard(blocks: Block[], next?: RowCell[]): string {
  const grid = Array.from({ length: ROWS }, () => new Array<string>(COLS).fill("."));
  blocks.forEach((b, i) => {
    const ch = b.bomb ? "*" : String.fromCharCode(97 + (i % 26));
    for (let c = b.col; c < b.col + b.w; c++) grid[b.row]![c] = ch;
  });
  const lines = grid.map((r, i) => `${String(i).padStart(2)} |${r.join("")}|`);
  if (next) {
    const bar = new Array<string>(COLS).fill(" ");
    next.forEach((cell, i) => {
      for (let c = cell.col; c < cell.col + cell.w; c++) bar[c] = String(i + 1);
    });
    lines.push(`   +${"-".repeat(COLS)}+`, ` > |${bar.join("")}|  next row`);
  }
  return lines.join("\n");
}
