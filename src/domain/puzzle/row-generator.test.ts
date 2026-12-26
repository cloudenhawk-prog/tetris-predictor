import { describe, expect, test } from "vitest";
import { COLS } from "@/domain/puzzle/engine";
import { BombClock,
  DEFAULT_ROW_GENERATION,
  createRng,
  difficultyProgress,
  generateRow,
  widthWeightsAt,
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

  test("larger blocks get more likely between ramp start and cap", () => {
    const { schedule } = DEFAULT_ROW_GENERATION;
    expect(difficultyProgress(0, schedule)).toBe(0);
    expect(difficultyProgress(schedule.rampEndTurn + 100, schedule)).toBe(1);
    expect(widthWeightsAt(0, schedule)).toEqual(schedule.earlyWidthWeights);
    expect(widthWeightsAt(599, schedule)).toEqual(schedule.lateWidthWeights);
    expect(widthWeightsAt(600, schedule)).toEqual(schedule.lastStage?.widthWeights);

    const meanWidth = (turn: number) => {
      const rng = createRng(11);
      const widths = Array.from({ length: 3000 }, () => generateRow(rng, turn)).flat().map((c) => c.w);
      return widths.reduce((a, b) => a + b, 0) / widths.length;
    };
    expect(meanWidth(schedule.rampEndTurn)).toBeGreaterThan(meanWidth(0) + 0.2);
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
