/**
 * Compares the Next Rows of recorded real games with the row generator.
 *
 *   npm run compare-rows                 # all recordings/*.json
 *   npm run compare-rows -- --source bot # only bot recordings
 *
 * For every recorded row, the generator makes many rows for the same turn, so both
 * sides are compared at the same difficulty. It ends with a check of the bomb findings in
 * docs/game-findings.md; update that file when they no longer hold. Rows from "Random" are left out.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { COLS } from "@/domain/puzzle/engine";
import { bombCell, DEFAULT_ROW_GENERATION, type RowGenerationConfig, createRng, generateRow } from "@/domain/puzzle/row-generator";
import type { RecordedCell, RecordingSession } from "@/features/puzzle/recording/game-recording";

const { values: args } = parseArgs({
  options: {
    dir: { type: "string", default: "recordings" },
    source: { type: "string" },
    samples: { type: "string", default: "50" },
  },
});

export interface RowSample {
  turn: number;
  cells: RecordedCell[];
  /** The board after this row's push didn't match the engine (maybe a bomb went off unseen). */
  unexplained: boolean;
}

export function loadRows(dir: string, source?: string): RowSample[] {
  const rows: RowSample[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const session = JSON.parse(readFileSync(join(dir, file), "utf8")) as RecordingSession;
    if (source && (session.source ?? "workbench") !== source) continue;
    // Rows replaced by reopening the game were drawn like any other (whether they had a bomb is unknown);
    // the row that was played is in its turn.
    for (const e of session.events) {
      if (e.type === "reload" && e.from.join(" ") !== e.to.join(" ")) rows.push({ turn: e.turn, cells: e.from, unexplained: true });
    }
    for (const t of session.turns) {
      if (t.nextRowRandomized || t.nextRow.length === 0) continue;
      // On an unexplained turn a "new" bomb can be an old one that fell to the bottom row.
      rows.push({ turn: t.turn, cells: t.unexplained ? t.nextRow.map(([col, w]): RecordedCell => [col, w, 0]) : t.nextRow, unexplained: Boolean(t.unexplained) });
    }
  }
  return rows;
}

export interface RowStats {
  rows: number;
  emptyCounts: Map<number, number>;
  /** Of rows with 2 empty cells: how many have them side by side. */
  adjacentPairs: number;
  twoEmpty: number;
  emptyByCol: number[];
  widthsByBucket: Map<string, [number, number, number, number]>;
  bombRows: number;
  bombWidths: [number, number, number, number];
  /** Per row: its turn and its block widths, narrowest first. */
  mixes: Array<[turn: number, mix: string]>;
}

export const BUCKETS: Array<[string, number, number]> = [
  ["0-29", 0, 29],
  ["30-99", 30, 99],
  ["100-199", 100, 199],
  ["200-299", 200, 299],
  ["300+", 300, Infinity],
];
const bucketOf = (turn: number) => BUCKETS.find(([, lo, hi]) => turn >= lo && turn <= hi)![0];

export function rowStats(rows: Array<{ turn: number; cells: RecordedCell[] }>): RowStats {
  const stats: RowStats = {
    rows: rows.length,
    emptyCounts: new Map(),
    adjacentPairs: 0,
    twoEmpty: 0,
    emptyByCol: Array(COLS).fill(0),
    widthsByBucket: new Map(BUCKETS.map(([name]) => [name, [0, 0, 0, 0]])),
    bombRows: 0,
    bombWidths: [0, 0, 0, 0],
    mixes: rows.map(({ turn, cells }) => [turn, cells.map(([, w]) => w).sort().join("")]),
  };
  for (const { turn, cells } of rows) {
    const filled = Array(COLS).fill(false);
    for (const [col, w] of cells) for (let c = col; c < col + w; c++) filled[c] = true;
    const empty = filled.flatMap((f, c) => (f ? [] : [c]));
    stats.emptyCounts.set(empty.length, (stats.emptyCounts.get(empty.length) ?? 0) + 1);
    for (const c of empty) stats.emptyByCol[c]!++;
    if (empty.length === 2) {
      stats.twoEmpty++;
      if (empty[1]! - empty[0]! === 1) stats.adjacentPairs++;
    }
    const widths = stats.widthsByBucket.get(bucketOf(turn))!;
    for (const [, w] of cells) widths[Math.min(4, w) - 1]!++;
    const bomb = cells.find(([, , b]) => b === 1);
    if (bomb) {
      stats.bombRows++;
      stats.bombWidths[Math.min(4, bomb[1]) - 1]!++;
    }
  }
  return stats;
}

/** The generator's rows for the same turns as `rows`, `perRow` each. */
export function generatedLike(rows: RowSample[], perRow: number, config: RowGenerationConfig = DEFAULT_ROW_GENERATION) {
  const rng = createRng(12345);
  return rows.flatMap(({ turn }) =>
    Array.from({ length: perRow }, () => ({
      turn,
      cells: generateRow(rng, turn, config).map((c): RecordedCell => [c.col, c.w, c.bomb ? 1 : 0]),
    })),
  );
}

/** Checks the recorded bombs against the generator's rules: how far apart, and which block. */
function reportBombRules(dir: string, source?: string): void {
  const gaps = new Map<number, number>();
  let bombs = 0;
  let expected = 0;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const session = JSON.parse(readFileSync(join(dir, file), "utf8")) as RecordingSession;
    if (source && (session.source ?? "workbench") !== source) continue;
    let last: number | null = null;
    for (const t of session.turns) {
      const bomb = t.nextRow.find(([, , b]) => b === 1);
      if (!bomb || t.unexplained || t.nextRowRandomized) continue;
      bombs++;
      if (bombCell(t.nextRow.map(([col, w], id) => ({ id, col, w })))?.col === bomb[0]) expected++;
      if (last !== null) gaps.set(t.turn - last, (gaps.get(t.turn - last) ?? 0) + 1);
      last = t.turn;
    }
  }
  const sorted = [...gaps].sort((a, b) => a[0] - b[0]);
  const total = sorted.reduce((n, [, count]) => n + count, 0);
  const near = sorted.filter(([gap]) => Math.abs(gap - 24 * Math.max(1, Math.round(gap / 24))) <= 1).reduce((n, [, count]) => n + count, 0);
  console.log(`  rows between bombs: ${sorted.map(([gap, count]) => `${gap} (${count}x)`).join(", ")}`);
  console.log(`  within a row of 24 or a multiple of it: ${near} of ${total}`);
  console.log(`  leftmost of the narrowest blocks: ${expected} of ${bombs}`);
}

const pct = (n: number, total: number) => (total ? `${((100 * n) / total).toFixed(1)}%` : "-");

function report(real: RowStats, gen: RowStats, unexplained: number): void {
  console.log(`Rows: ${real.rows} recorded, ${gen.rows} generated for the same turns\n`);
  console.log("Empty cells per row      real      generator");
  for (const k of [...new Set([...real.emptyCounts.keys(), ...gen.emptyCounts.keys()])].sort()) {
    console.log(`  ${k}`.padEnd(25) + pct(real.emptyCounts.get(k) ?? 0, real.rows).padEnd(10) + pct(gen.emptyCounts.get(k) ?? 0, gen.rows));
  }
  console.log(`  2 empty side by side`.padEnd(25) + pct(real.adjacentPairs, real.twoEmpty).padEnd(10) + pct(gen.adjacentPairs, gen.twoEmpty));
  const realEmpty = real.emptyByCol.reduce((a, b) => a + b, 0);
  const genEmpty = gen.emptyByCol.reduce((a, b) => a + b, 0);
  console.log("\nWhere empty cells fall (column 1-8)");
  console.log(`  real       ${real.emptyByCol.map((n) => pct(n, realEmpty).padStart(6)).join("")}`);
  console.log(`  generator  ${gen.emptyByCol.map((n) => pct(n, genEmpty).padStart(6)).join("")}`);
  console.log("\nBlock widths 1/2/3/4 by turn");
  for (const [name] of BUCKETS) {
    const r = real.widthsByBucket.get(name)!;
    const g = gen.widthsByBucket.get(name)!;
    const rt = r.reduce((a, b) => a + b, 0);
    const gt = g.reduce((a, b) => a + b, 0);
    if (!rt) continue;
    console.log(`  ${name.padEnd(8)} real ${r.map((n) => pct(n, rt).padStart(6)).join("")}  (${rt} blocks)`);
    console.log(`  ${"".padEnd(8)} gen  ${g.map((n) => pct(n, gt).padStart(6)).join("")}`);
  }
  console.log("\nMost common combinations of block widths, real / generator");
  for (const [from, to] of [[0, 149], [150, 399], [400, 589], [590, 679], [680, 919], [920, Infinity]] as const) {
    const [r, g] = [real, gen].map((s) => s.mixes.filter(([turn]) => turn >= from && turn <= to).map(([, mix]) => mix)) as [string[], string[]];
    if (!r.length) continue;
    const share = (list: string[], mix: string) => (100 * list.filter((m) => m === mix).length) / list.length;
    const top = [...new Set(r)].sort((a, b) => share(r, b) - share(r, a)).slice(0, 8);
    console.log(`  ${from}-${to === Infinity ? "" : to}`.padEnd(11) + top.map((mix) => `${mix} ${share(r, mix).toFixed(0)}/${share(g, mix).toFixed(0)}%`).join("  "));
  }
  console.log("\nBombs");
  console.log(`  rows with a bomb: real ${real.bombRows} of ${real.rows} (1 per ${(real.rows / Math.max(1, real.bombRows)).toFixed(0)})` +
    `, plus ${unexplained} unexplained turns (maybe a bomb that went off unseen); generator 1 per ${(gen.rows / Math.max(1, gen.bombRows)).toFixed(0)}`);
  console.log(`  bomb widths 1/2/3/4: real ${real.bombWidths.join("/")}, generator ${gen.bombWidths.map((n) => pct(n, gen.bombRows)).join("/")}`);
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("compare-rows.ts")) {
  const rows = loadRows(args.dir, args.source);
  if (!rows.length) {
    console.log(`No recorded rows in ${args.dir}.`);
  } else {
    report(rowStats(rows), rowStats(generatedLike(rows, Number(args.samples))), rows.filter((r) => r.unexplained).length);
    reportBombRules(args.dir, args.source);
  }
}
