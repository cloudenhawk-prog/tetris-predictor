import { type Block, type RowCell, newId } from "@/domain/puzzle/engine";
import { ROW_LAYOUTS, ROW_STAGES } from "@/domain/puzzle/row-tables";

export type Rng = () => number;

/** Small deterministic PRNG (mulberry32) so simulations and training are reproducible. */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The turns over which a round gets harder early on. The model only sees how far along this it is. */
export interface DifficultySchedule {
  rampStartTurn: number;
  rampEndTurn: number;
}

export interface RowGenerationConfig {
  schedule: DifficultySchedule;
  /**
   * Chance that a row has a bomb when the caller doesn't know the game's bomb timing (no
   * `BombClock`). At most one per row: the leftmost of its narrowest blocks, as in all
   * 70 recorded bombs.
   */
  bombRowChance: number;
  /** The first bomb's usual turn; it varies like the gaps do. */
  firstBombTurn: number;
  /** Relative odds of the number of rows from one bomb to the next. */
  bombGaps: ReadonlyArray<readonly [rows: number, weight: number]>;
  /** How often each combination of block widths comes, from a turn on; in order of turns. */
  stages: typeof ROW_STAGES;
  /** The arrangements of each combination, gaps included. */
  layouts: typeof ROW_LAYOUTS;
  /**
   * Many wide rows (only 3- and 4-wide blocks) make the next one less likely, few make it more likely: each one
   * above what is normal for the turn, in the last `rows`, takes `strength` off its log odds.
   */
  balance: { rows: number; strength: number };
}

/**
 * Based on the findings in docs/game-findings.md: keep the two in step. The rows come from the recorded
 * games (`npm run calibrate-rows`); check them with `npm run compare-rows`.
 */
export const DEFAULT_ROW_GENERATION: RowGenerationConfig = {
  schedule: { rampStartTurn: 0, rampEndTurn: 257 },
  bombRowChance: 1 / 24,
  firstBombTurn: 21,
  // From 63 recorded gaps in 7 games; a gap of about 48, 72 or 96 counts as 2-4 gaps with
  // bombs that went off unseen. The 23s and 25s may partly be the bot's turn count slipping.
  bombGaps: [
    [23, 7],
    [24, 71],
    [25, 3],
  ],
  stages: ROW_STAGES,
  layouts: ROW_LAYOUTS,
  balance: { rows: 6, strength: 0.6 },
};

/** 0 before the ramp starts, 1 once it is capped. */
export function difficultyProgress(turn: number, schedule: DifficultySchedule): number {
  const span = schedule.rampEndTurn - schedule.rampStartTurn;
  if (span <= 0) return turn >= schedule.rampEndTurn ? 1 : 0;
  return Math.min(1, Math.max(0, (turn - schedule.rampStartTurn) / span));
}

/** The odds of each combination of block widths at `turn`. */
export function mixesAt(turn: number, stages: RowGenerationConfig["stages"]): Readonly<Record<string, number>> {
  let mixes = stages[0]!.mixes;
  for (const stage of stages) if (stage.fromTurn <= turn) mixes = stage.mixes;
  return mixes;
}

const isWide = (mix: string) => !/[12]/.test(mix);
const wideShares = new WeakMap<object, number>();
/** Share of rows with only 3- and 4-wide blocks among `mixes`. */
function wideShare(mixes: Readonly<Record<string, number>>): number {
  let share = wideShares.get(mixes);
  if (share === undefined) {
    const entries = Object.entries(mixes);
    const sum = (list: typeof entries) => list.reduce((total, [, weight]) => total + weight, 0);
    share = sum(entries.filter(([mix]) => isWide(mix))) / sum(entries);
    wideShares.set(mixes, share);
  }
  return share;
}

/** Share of rows at `turn` with only 3- and 4-wide blocks: how hard this stretch is. */
export const bigRowShare = (turn: number, config: RowGenerationConfig = DEFAULT_ROW_GENERATION): number => wideShare(mixesAt(turn, config.stages));

const sameRow = (a: ReadonlyArray<RowCell>, b: ReadonlyArray<RowCell>) => a.length === b.length && a.every((cell, i) => cell.col === b[i]!.col && cell.w === b[i]!.w);

/** The rows a game pushed lately, which change the odds of the next one. One per game. */
export class RowHistory {
  /** Per row, latest last: 1 when wide, minus the normal share of its turn. */
  private excess: number[] = [];
  last: ReadonlyArray<RowCell> | null = null;

  constructor(private readonly config: RowGenerationConfig = DEFAULT_ROW_GENERATION) {}

  /** Notes the row pushed at `turn`, and returns it. */
  push<T extends ReadonlyArray<RowCell>>(turn: number, row: T): T {
    this.excess.push((row.every((cell) => cell.w >= 3) ? 1 : 0) - wideShare(mixesAt(turn, this.config.stages)));
    if (this.excess.length > this.config.balance.rows) this.excess.shift();
    this.last = row;
    return row;
  }

  /** Big rows lately, above (or below) what is normal for their turns. */
  get extraBig(): number {
    return this.excess.reduce((sum, e) => sum + e, 0);
  }

  /** What the odds of a wide row are multiplied by now. */
  get wideOdds(): number {
    return Math.exp(-this.config.balance.strength * this.extraBig);
  }

  copy(): RowHistory {
    const copy = new RowHistory(this.config);
    copy.excess = [...this.excess];
    copy.last = this.last;
    return copy;
  }
}

/** The history of a recorded game from its latest turns, in order. */
export function historyOf(turns: ReadonlyArray<{ turn: number; nextRow: ReadonlyArray<readonly [col: number, w: number, dog?: unknown]> }>): RowHistory {
  const history = new RowHistory();
  for (const { turn, nextRow } of turns) if (nextRow.length) history.push(turn, nextRow.map(([col, w], id) => ({ id, col, w })));
  return history;
}

function pickWeighted(rng: Rng, weights: readonly number[]): number {
  const total = weights.reduce((sum, w) => sum + w, 0);
  let roll = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i] ?? 0;
    if (roll < 0) return i;
  }
  return weights.length - 1;
}

/**
 * When a game's bombs come: about every 24 rows, not at random. One per game; ask it once
 * for every pushed row, in order.
 */
export class BombClock {
  private next: number;

  /** A game from the start, or (startTurn > 0) one joined at a random point between two bombs, or at `next` when known. */
  constructor(
    private readonly rng: Rng,
    private readonly config: RowGenerationConfig = DEFAULT_ROW_GENERATION,
    startTurn = 0,
    next?: number,
  ) {
    const gap = this.gap();
    this.next = next ?? (startTurn > 0 ? startTurn + Math.floor(rng() * gap) : config.firstBombTurn + gap - 24);
  }

  private gap(): number {
    return this.config.bombGaps[pickWeighted(this.rng, this.config.bombGaps.map(([, weight]) => weight))]![0];
  }

  /** The turn whose row has the next bomb. */
  get nextTurn(): number {
    return this.next;
  }

  /** Whether the row pushed at `turn` has a bomb. Ask once a turn: a yes moves on to the next bomb. */
  isDue(turn: number): boolean {
    if (turn < this.next) return false;
    this.next = turn + this.gap();
    return true;
  }
}

/** The first gift box, and the rows between two. */
const FIRST_GIFT = 28;
const GIFT_GAP = 30.45;
/** Share of turns with a gift on the board in real games. */
const GIFT_ON_BOARD = 0.24;

/**
 * When a game's gift boxes come: on a clock like the dogs, always on a 1-wide block (82 of 82). We assume that a row
 * without one passes the gift on to the next row.
 */
export class GiftClock {
  private next = FIRST_GIFT;

  constructor(private readonly rng: Rng, startTurn = 0) {
    while (this.next < startTurn) this.next += GIFT_GAP;
  }

  /** The row pushed at `turn`, with its gift when one is due. Only for rows that are really pushed: players can't see it coming. */
  mark(turn: number, row: RowCell[]): RowCell[] {
    if (turn < this.next) return row;
    const single = this.pick(row);
    if (!single) return row;
    this.next += GIFT_GAP;
    return row.map((cell) => (cell === single ? { ...cell, gift: true } : cell));
  }

  /** Puts a gift on a board joined mid-game, as often as real boards have one. */
  markBoard(blocks: Block[]): Block[] {
    const single = this.rng() < GIFT_ON_BOARD ? this.pick(blocks) : undefined;
    return single ? blocks.map((b) => (b === single ? { ...b, gift: true } : b)) : blocks;
  }

  private pick<T extends { w: number }>(list: T[]): T | undefined {
    const singles = list.filter((b) => b.w === 1);
    return singles[Math.floor(this.rng() * singles.length)];
  }
}

/** Rows between two dogs, nearly always. */
export const DOG_GAP = 24;

/** Next Rows until the one with the dog (0: the coming one). A dog that has passed counts to the one after it. */
export const rowsUntilDog = (nextDog: number, turn: number): number =>
  nextDog >= turn ? nextDog - turn : (DOG_GAP - ((turn - nextDog) % DOG_GAP)) % DOG_GAP;

/** The block of a row that is the bomb when the row has one: the leftmost of the narrowest. */
export const bombCell = (row: RowCell[]): RowCell | undefined =>
  row.reduce<RowCell | undefined>((best, cell) => (!best || cell.w < best.w || (cell.w === best.w && cell.col < best.col) ? cell : best), undefined);

/**
 * A random incoming row: a combination of block widths by the odds of the turn, in one of its arrangements.
 * `bomb`: whether it has one (from a `BombClock`; random when left out). `history`: the game's earlier rows, which
 * change the odds; the same row hardly ever comes twice in a row.
 */
export function generateRow(
  rng: Rng,
  turn: number,
  config: RowGenerationConfig = DEFAULT_ROW_GENERATION,
  bomb: boolean = rng() < config.bombRowChance,
  history?: RowHistory,
): RowCell[] {
  const mixes = Object.entries(mixesAt(turn, config.stages));
  const wideOdds = history?.wideOdds ?? 1;
  const [mix] = mixes[pickWeighted(rng, mixes.map(([mix, weight]) => (isWide(mix) ? weight * wideOdds : weight)))]!;
  const layouts = config.layouts[mix]!;
  const [layout] = layouts[pickWeighted(rng, layouts.map(([, weight]) => weight))]!;
  const row: RowCell[] = [];
  let col = 0;
  for (const item of layout) {
    const w = Number(item);
    if (w > 0) row.push({ id: newId(), col, w });
    col += w || 1;
  }
  if (history?.last && sameRow(row, history.last)) return generateRow(rng, turn, config, bomb, Object.assign(history.copy(), { last: null }));
  if (bomb) {
    const cell = bombCell(row);
    if (cell) cell.bomb = true;
  }
  return row;
}
