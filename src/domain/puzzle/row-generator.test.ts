import { describe, expect, test } from "vitest";
import { COLS } from "@/domain/puzzle/engine";
import { BombClock,
  DEFAULT_ROW_GENERATION,
  createRng,
  difficultyProgress,
  generateRow,
  mixesAt,
  RowHistory,
} from "@/domain/puzzle/row-generator";

describe("generateRow", () => {
  test("rows leave one or two empty cells and never overlap", () => {
    const rng = createRng(7);
    for (let i = 0; i < 2000; i++) {
      const row = generateRow(rng, i % 300);
      const cells = new Set<number>();
      for (const cell of row) {
        expect(cell.w).toBeGreaterThanOrEqual(1);
        expect(cell.w).toBeLessThanOrEqual(4);
        for (let c = cell.col; c < cell.col + cell.w; c++) {
          expect(c).toBeLessThan(COLS);
          expect(cells.has(c)).toBe(false);
          cells.add(c);
        }
      }
      expect([COLS - 1, COLS - 2]).toContain(cells.size);
    }
  });

  test("is deterministic for a seed", () => {
    const strip = (seed: number) => generateRow(createRng(seed), 0).map(({ col, w, bomb }) => ({ col, w, bomb }));
    expect(strip(3)).toEqual(strip(3));
  });

  test("rows follow the stages of the real game, which don't only get harder", () => {
    const { schedule, stages, layouts } = DEFAULT_ROW_GENERATION;
    expect(difficultyProgress(0, schedule)).toBe(0);
    expect(difficultyProgress(schedule.rampEndTurn + 100, schedule)).toBe(1);
    expect(mixesAt(589, stages)).not.toBe(mixesAt(590, stages));
    expect(mixesAt(5000, stages)).toBe(stages.at(-1)!.mixes);
    for (const { mixes } of stages) for (const mix of Object.keys(mixes)) expect(layouts[mix]?.length).toBeGreaterThan(0);

    /** Share of rows with only 3- and 4-wide blocks. */
    const wide = (turn: number) => {
      const rng = createRng(11);
      return Array.from({ length: 3000 }, () => generateRow(rng, turn)).filter((row) => row.every((c) => c.w >= 3)).length / 3000;
    };
    // Rows we never saw stay possible, but rare.
    expect(layouts["133"]?.every(([, weight]) => weight === 0.5)).toBe(true);
    expect(wide(20)).toBeLessThan(0.12);
    expect(wide(300)).toBeCloseTo(0.25, 1);
    expect(wide(630)).toBeCloseTo(0.59, 1);
    // Real games: 0.30 and 0.56, but only three of them, so the generator follows them loosely.
    expect(wide(710)).toBeGreaterThan(0.3);
    expect(wide(710)).toBeLessThan(0.38);
    expect(wide(850)).toBeGreaterThan(0.45);
    expect(wide(850)).toBeLessThan(0.54);
  });

  test("many wide rows make the next one less likely, and the same row seldom comes twice", () => {
    const history = new RowHistory();
    const wide = [{ id: 1, col: 0, w: 3 }, { id: 2, col: 4, w: 3 }];
    const share = () => {
      const rng = createRng(3);
      const rows = Array.from({ length: 3000 }, () => generateRow(rng, 500, undefined, false, history));
      return rows.filter((row) => row.every((c) => c.w >= 3)).length / rows.length;
    };
    expect(share()).toBeCloseTo(0.35, 1);
    for (let i = 0; i < 5; i++) history.push(500 + i, wide);
    // Real games: 6% after far more wide rows than normal in the last 5.
    expect(share()).toBeLessThan(0.12);
    const rng = createRng(5);
    let twice = 0;
    for (let i = 0; i < 5000; i++) {
      const row = generateRow(rng, 500, undefined, false, history);
      if (row.length === history.last!.length && row.every((c, j) => c.col === history.last![j]!.col && c.w === history.last![j]!.w)) twice++;
      history.push(500, row);
    }
    expect(twice).toBeLessThan(25);
  });

  test("a bomb is the leftmost of the narrowest blocks, one per row, in about 1 of 24 rows", () => {
    const rng = createRng(21);
    const rows = Array.from({ length: 40_000 }, (_, i) => generateRow(rng, i % 400));
    const withBomb = rows.filter((row) => row.some((cell) => cell.bomb));
    expect(withBomb.length / rows.length).toBeCloseTo(1 / 24, 2);
    for (const row of withBomb) {
      const narrowest = Math.min(...row.map((cell) => cell.w));
      const first = row.filter((cell) => cell.w === narrowest).sort((a, b) => a.col - b.col)[0];
      expect(row.filter((cell) => cell.bomb)).toEqual([first]);
    }
  });

  test("a game's bombs come 23-25 rows apart, the first around turn 21", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const clock = new BombClock(createRng(seed));
      const turns = Array.from({ length: 500 }, (_, turn) => turn).filter((turn) => clock.isDue(turn));
      expect(turns[0]).toBeGreaterThanOrEqual(20);
      expect(turns[0]).toBeLessThanOrEqual(22);
      for (let i = 1; i < turns.length; i++) expect([23, 24, 25]).toContain(turns[i]! - turns[i - 1]!);
    }
  });

  test("a game joined midway has its next bomb within 25 rows", () => {
    for (let seed = 1; seed <= 50; seed++) {
      const clock = new BombClock(createRng(seed), undefined, 300);
      expect(Array.from({ length: 25 }, (_, i) => clock.isDue(300 + i)).some(Boolean)).toBe(true);
    }
  });
});
