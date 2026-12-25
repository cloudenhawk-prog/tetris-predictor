/**
 * Fits the row generator to recorded real games and prints the fitted config.
 *
 *   npm run calibrate-rows
 *
 * Gap layouts are taken from the data (smoothed). Bomb timing is kept as it is (see
 * `bombGaps`; `compare-rows` checks it); the block width odds
 * (early and late), the exact-fit bonus and the difficulty ramp are searched so that
 * generated rows for the recorded turns match the real ones. Paste the result into
 * DEFAULT_ROW_GENERATION (row-generator.ts), then check with `npm run compare-rows`.
 */
import { COLS } from "@/domain/puzzle/engine";
import { DEFAULT_ROW_GENERATION, type RowGenerationConfig, type WidthWeights, createRng, generateRow } from "@/domain/puzzle/row-generator";
import type { RecordedCell } from "@/features/puzzle/recording/game-recording";
import { BUCKETS, type RowSample, loadRows } from "@/training/compare-rows";

const bucketIndex = (turn: number) => BUCKETS.findIndex(([, lo, hi]) => turn >= lo && turn <= hi);

interface Shape {
  /** Width shares per bucket. */
  widths: number[][];
  blocks: number[];
  /** For free runs of 2, 3 and 4 cells: share filled by a single block. */
  exactFit: number[];
}

function shape(rows: Array<{ turn: number; cells: RecordedCell[] }>): Shape {
  const counts = BUCKETS.map(() => [0, 0, 0, 0]);
  const runs = [0, 0, 0];
  const single = [0, 0, 0];
  for (const { turn, cells } of rows) {
    const b = counts[bucketIndex(turn)]!;
    for (const [, w] of cells) b[Math.min(4, w) - 1]!++;
    const filled = Array(COLS).fill(false);
    for (const [col, w] of cells) for (let c = col; c < col + w; c++) filled[c] = true;
    let c = 0;
    while (c < COLS) {
      if (!filled[c]) {
        c++;
        continue;
      }
      let run = 0;
      while (c + run < COLS && filled[c + run]) run++;
      if (run >= 2 && run <= 4) {
        runs[run - 2]!++;
        if (cells.some(([col, w]) => col === c && w === run)) single[run - 2]!++;
      }
      c += run;
    }
  }
  return {
    widths: counts.map((b) => {
      const total = b.reduce((a, n) => a + n, 0) || 1;
      return b.map((n) => n / total);
    }),
    blocks: counts.map((b) => b.reduce((a, n) => a + n, 0)),
    exactFit: single.map((n, i) => n / (runs[i] || 1)),
  };
}

function emptyLayoutsFrom(rows: RowSample[]): Array<[number[], number]> {
  const counts = new Map<string, number>();
  for (const { cells } of rows) {
    const filled = Array(COLS).fill(false);
    for (const [col, w] of cells) for (let c = col; c < col + w; c++) filled[c] = true;
    const key = filled.flatMap((f, c) => (f ? [] : [c])).join(",");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  // Every layout of 1 or 2 empty cells keeps a small chance (+0.5), so none is impossible.
  const layouts: Array<[number[], number]> = [];
  for (let a = 0; a < COLS; a++) {
    layouts.push([[a], (counts.get(`${a}`) ?? 0) + 0.5]);
    for (let b = a + 1; b < COLS; b++) layouts.push([[a, b], (counts.get(`${a},${b}`) ?? 0) + 0.5]);
  }
  return layouts;
}

function score(real: Shape, gen: Shape): number {
  let err = 0;
  real.widths.forEach((shares, b) => {
    const weight = Math.sqrt(real.blocks[b]!);
    shares.forEach((share, w) => (err += weight * (share - gen.widths[b]![w]!) ** 2));
  });
  real.exactFit.forEach((share, i) => (err += 20 * (share - gen.exactFit[i]!) ** 2));
  return err;
}

const rows = loadRows("recordings");
if (!rows.length) {
  console.log("No recorded rows in recordings/.");
  process.exit(0);
}
const real = shape(rows);
const base: RowGenerationConfig = {
  ...DEFAULT_ROW_GENERATION,
  emptyLayouts: emptyLayoutsFrom(rows),
};

interface Params {
  early: number[];
  late: number[];
  bonus: number;
  rampStart: number;
  rampEnd: number;
}
const toConfig = (p: Params): RowGenerationConfig => ({
  ...base,
  exactFitBonus: p.bonus,
  schedule: {
    rampStartTurn: p.rampStart,
    rampEndTurn: p.rampEnd,
    earlyWidthWeights: p.early.map((w) => Number(w.toFixed(3))) as unknown as WidthWeights,
    lateWidthWeights: p.late.map((w) => Number(w.toFixed(3))) as unknown as WidthWeights,
  },
});
const evaluate = (p: Params, perRow = 60) => {
  const rng = createRng(777);
  const config = toConfig(p);
  const generated = rows.flatMap(({ turn }) =>
    Array.from({ length: perRow }, () => ({
      turn,
      cells: generateRow(rng, turn, config).map((c): RecordedCell => [c.col, c.w, c.bomb ? 1 : 0]),
    })),
  );
  return score(real, shape(generated));
};

let best: Params = { early: [0.35, 0.3, 0.2, 0.15], late: [0.15, 0.25, 0.3, 0.3], bonus: 3, rampStart: 0, rampEnd: 200 };
let bestErr = evaluate(best);
console.log(`start error ${bestErr.toFixed(4)}`);
for (const step of [0.5, 0.25, 0.12, 0.06]) {
  for (let pass = 0; pass < 3; pass++) {
    const tries: Array<(p: Params, dir: number) => Params> = [];
    for (const key of ["early", "late"] as const) {
      for (let i = 0; i < 4; i++) {
        tries.push((p, dir) => ({ ...p, [key]: p[key].map((w, j) => (j === i ? Math.max(0.005, w * Math.exp(dir * step)) : w)) }));
      }
    }
    tries.push((p, dir) => ({ ...p, bonus: Math.max(1, p.bonus * Math.exp(dir * step)) }));
    tries.push((p, dir) => ({ ...p, rampEnd: Math.max(p.rampStart + 20, Math.round(p.rampEnd * Math.exp(dir * step))) }));
    tries.push((p, dir) => ({ ...p, rampStart: Math.max(0, Math.min(p.rampEnd - 20, p.rampStart + dir * Math.round(40 * step))) }));
    for (const move of tries) {
      for (const dir of [1, -1]) {
        const candidate = move(best, dir);
        const err = evaluate(candidate);
        if (err < bestErr) {
          best = candidate;
          bestErr = err;
        }
      }
    }
  }
  console.log(`step ${step}: error ${bestErr.toFixed(4)}`);
}
const norm = (ws: number[]) => {
  const total = ws.reduce((a, b) => a + b, 0);
  return ws.map((w) => w / total);
};
best = { ...best, early: norm(best.early), late: norm(best.late), bonus: Number(best.bonus.toFixed(2)) };
console.log(`final error ${evaluate(best, 150).toFixed(4)} (from ${rows.length} rows)\n`);
const config = toConfig(best);
const { emptyLayouts, ...rest } = config;
console.log("export const DEFAULT_ROW_GENERATION: RowGenerationConfig = " + JSON.stringify(rest).replace(/"(\w+)":/g, "$1:").replace(/}$/, ","));
console.log("  emptyLayouts: [");
for (const [cols, weight] of emptyLayouts ?? []) console.log(`    [[${cols.join(", ")}], ${weight}],`);
console.log("  ],\n};");
