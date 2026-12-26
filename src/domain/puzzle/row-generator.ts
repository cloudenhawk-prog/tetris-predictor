import { COLS, type RowCell, newId } from "@/domain/puzzle/engine";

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

/** Relative odds of block widths 1, 2, 3 and 4. */
export type WidthWeights = readonly [number, number, number, number];

/**
 * Difficulty ramps linearly from `earlyWidthWeights` (before `rampStartTurn`)
 * to `lateWidthWeights` (capped from `rampEndTurn` on). A turn is one pushed row.
 */
export interface DifficultySchedule {
  rampStartTurn: number;
  rampEndTurn: number;
  earlyWidthWeights: WidthWeights;
  lateWidthWeights: WidthWeights;
  /** Another step up, late in a round: these weights from this turn on. */
  lastStage?: { fromTurn: number; widthWeights: WidthWeights };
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
  /** Relative odds of a row leaving 1 or 2 empty cells (used when `emptyLayouts` is absent). */
  emptyCellWeights: readonly [one: number, two: number];
  /**
   * Relative odds of each set of empty columns (0-based). Replaces `emptyCellWeights` and
   * uniform positions: the real game favours gaps at the edges and side by side.
   */
  emptyLayouts?: ReadonlyArray<readonly [cols: readonly number[], weight: number]>;
  /**
   * Odds multiplier for a block that exactly fills the free run it starts (run of 4 or less).
   * The real game mostly fills a 2-, 3- or 4-cell run with one block. 1 = no preference.
   */
  exactFitBonus?: number;
}

/**
 * Based on the findings in docs/game-findings.md: keep the two in step.
 * Fitted to 10 recorded real games (3,503 rows, 25 December 2026) with `npm run calibrate-rows`;
 * check with `npm run compare-rows`. Refit as more games are recorded.
 */
export const DEFAULT_ROW_GENERATION: RowGenerationConfig = {
  schedule: {
    rampStartTurn: 0,
    rampEndTurn: 257,
    earlyWidthWeights: [0.407, 0.349, 0.117, 0.128],
    lateWidthWeights: [0.046, 0.302, 0.266, 0.385],
    lastStage: { fromTurn: 600, widthWeights: [0.012, 0.179, 0.385, 0.424] },
  },
  bombRowChance: 1 / 24,
  firstBombTurn: 21,
  // From 63 recorded gaps in 7 games; a gap of about 48, 72 or 96 counts as 2-4 gaps with
  // bombs that went off unseen. The 23s and 25s may partly be the bot's turn count slipping.
  bombGaps: [
    [23, 7],
    [24, 71],
    [25, 3],
  ],
  emptyCellWeights: [0.5, 0.5],
  exactFitBonus: 3,
  // Counts of each set of empty columns in the recorded rows, +0.5 so none is impossible.
  emptyLayouts: [
    [[0], 458.5],
    [[0, 1], 207.5],
    [[0, 2], 9.5],
    [[0, 3], 61.5],
    [[0, 4], 78.5],
    [[0, 5], 68.5],
    [[0, 6], 21.5],
    [[0, 7], 136.5],
    [[1], 116.5],
    [[1, 2], 11.5],
    [[1, 3], 11.5],
    [[1, 4], 4.5],
    [[1, 5], 11.5],
    [[1, 6], 6.5],
    [[1, 7], 8.5],
    [[2], 177.5],
    [[2, 3], 73.5],
    [[2, 4], 6.5],
    [[2, 5], 36.5],
    [[2, 6], 4.5],
    [[2, 7], 77.5],
    [[3], 211.5],
    [[3, 4], 107.5],
    [[3, 5], 10.5],
    [[3, 6], 9.5],
    [[3, 7], 93.5],
    [[4], 241.5],
    [[4, 5], 94.5],
    [[4, 6], 14.5],
    [[4, 7], 74.5],
    [[5], 140.5],
    [[5, 6], 35.5],
    [[5, 7], 9.5],
    [[6], 137.5],
    [[6, 7], 223.5],
    [[7], 528.5],
  ],
};

/** 0 before the ramp starts, 1 once it is capped. */
export function difficultyProgress(turn: number, schedule: DifficultySchedule): number {
  const span = schedule.rampEndTurn - schedule.rampStartTurn;
  if (span <= 0) return turn >= schedule.rampEndTurn ? 1 : 0;
  return Math.min(1, Math.max(0, (turn - schedule.rampStartTurn) / span));
}

export function widthWeightsAt(turn: number, schedule: DifficultySchedule): WidthWeights {
  if (schedule.lastStage && turn >= schedule.lastStage.fromTurn) return schedule.lastStage.widthWeights;
  const t = difficultyProgress(turn, schedule);
  const [a, b] = [schedule.earlyWidthWeights, schedule.lateWidthWeights];
  return [0, 1, 2, 3].map((i) => (a[i] ?? 0) * (1 - t) + (b[i] ?? 0) * t) as unknown as WidthWeights;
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

/** Rows between two dogs, nearly always. */
export const DOG_GAP = 24;

/** Next Rows until the one with the dog (0: the coming one). A dog that has passed counts to the one after it. */
export const rowsUntilDog = (nextDog: number, turn: number): number =>
  nextDog >= turn ? nextDog - turn : (DOG_GAP - ((turn - nextDog) % DOG_GAP)) % DOG_GAP;

/** The block of a row that is the bomb when the row has one: the leftmost of the narrowest. */
export const bombCell = (row: RowCell[]): RowCell | undefined =>
  row.reduce<RowCell | undefined>((best, cell) => (!best || cell.w < best.w || (cell.w === best.w && cell.col < best.col) ? cell : best), undefined);

/** A random incoming row with 1–2 empty cells, sized for the given turn's difficulty. `bomb`: whether it has one (from a `BombClock`; random when left out). */
export function generateRow(
  rng: Rng,
  turn: number,
  config: RowGenerationConfig = DEFAULT_ROW_GENERATION,
  bomb: boolean = rng() < config.bombRowChance,
): RowCell[] {
  const empty = new Set<number>();
  if (config.emptyLayouts?.length) {
    const layout = config.emptyLayouts[pickWeighted(rng, config.emptyLayouts.map(([, weight]) => weight))]!;
    for (const col of layout[0]) empty.add(col);
  } else {
    const emptyCount = pickWeighted(rng, config.emptyCellWeights) + 1;
    while (empty.size < emptyCount) empty.add(Math.floor(rng() * COLS));
  }

  const widths = widthWeightsAt(turn, config.schedule);
  const row: RowCell[] = [];
  let col = 0;
  while (col < COLS) {
    if (empty.has(col)) {
      col++;
      continue;
    }
    let room = 0;
    while (col + room < COLS && !empty.has(col + room)) room++;
    const odds = widths.slice(0, Math.min(room, 4));
    if (config.exactFitBonus !== undefined && room <= 4) odds[room - 1] = (odds[room - 1] ?? 0) * config.exactFitBonus;
    const w = pickWeighted(rng, odds) + 1;
    row.push({ id: newId(), col, w });
    col += w;
  }
  if (bomb) {
    const cell = bombCell(row);
    if (cell) cell.bomb = true;
  }
  return row;
}
