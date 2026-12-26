/**
 * Rebuilds the row generator's tables from the recorded real games:
 *
 *   npm run calibrate-rows      # writes src/domain/puzzle/row-tables.ts
 *
 * The game deals from a limited set of rows, and how often each combination of block sizes comes depends
 * only on the turn, in stages (docs/game-findings.md). So the tables hold the rows as recorded: per stage
 * how often each combination comes, and per combination its arrangements. The edges of the stages are set
 * by hand below; check them when games get further, then run `npm run compare-rows`.
 *
 * We only have a few dozen games, so what we saw is made more likely, never the only thing possible: every row
 * that fits the rules can come, and stages with few rows are pulled towards the average.
 */
import { writeFileSync } from "node:fs";
import { COLS } from "@/domain/puzzle/engine";
import type { RecordedCell } from "@/features/puzzle/recording/game-recording";
import { loadRows } from "@/training/compare-rows";

const EDGES = [0, 5, 35, 50, 70, 75, 135, 150, 170, 205, 215, 250, 400, 590, 680, 740, 780, 820, 880, 920];
/** From here on stages have few rows: only the share of wide rows is their own, the rest is taken from all of them. */
const POOLED_FROM = 400;
/** Rows of the average mix added to each stage. More for the late ones: they come from few games. */
const PRIOR = 10;
const LATE_PRIOR = 100;
/** Times each possible arrangement counts as seen beforehand. Best at 0.2 to 1 when predicting games left out. */
const UNSEEN = 0.5;

/** The row as a string of its 8 columns, left to right: a block's width, or 0 for a gap ("30040" is 3, gap, gap, 4, gap). */
const layoutOf = (cells: RecordedCell[]): string => {
  let text = "";
  let col = 0;
  for (const [c, w] of [...cells].sort((a, b) => a[0] - b[0])) {
    text += "0".repeat(c - col) + w;
    col = c + w;
  }
  return text + "0".repeat(COLS - col);
};
const mixOf = (layout: string) => [...layout].filter((c) => c !== "0").sort().join("");
const isWide = (mix: string) => !/[12]/.test(mix);

const rows = loadRows("recordings").map(({ turn, cells }) => ({ turn, layout: layoutOf(cells) }));
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const tally = (keys: string[]) => {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
};
const layouts = new Map<string, Array<[string, number]>>();
for (const [layout, n] of [...tally(rows.map((r) => r.layout))].sort()) {
  layouts.set(mixOf(layout), [...(layouts.get(mixOf(layout)) ?? []), [layout, n]]);
}
/** Every way to order `items`. */
const orders = (items: string): string[] =>
  items.length < 2 ? [items] : [...new Set(items)].flatMap((item) => orders(items.replace(item, "")).map((rest) => item + rest));
/** Every combination of widths that leaves one or two gaps, narrowest first. */
const combinations = (left: number, from = 1): string[] =>
  left === 0 ? [""] : [1, 2, 3, 4].filter((w) => w >= from && w <= left).flatMap((w) => combinations(left - w, w).map((rest) => w + rest));
const mixes = [1, 2].flatMap((gaps) => combinations(COLS - gaps)).sort();
for (const mix of mixes) {
  const seen = new Map(layouts.get(mix));
  const width = sum([...mix].map(Number));
  layouts.set(mix, orders(mix + "0".repeat(COLS - width)).sort().map((layout) => [layout, (seen.get(layout) ?? 0) + UNSEEN]));
}
const shares = (from: number, to: number) => {
  const inside = rows.filter((r) => r.turn >= from && r.turn < to);
  const counts = tally(inside.map((r) => mixOf(r.layout)));
  return { n: inside.length, of: (mix: string) => (counts.get(mix) ?? 0) / Math.max(1, inside.length) };
};
const stages = EDGES.map((from, i) => {
  const to = EDGES[i + 1] ?? Infinity;
  const own = shares(from, to);
  const pooled = from >= POOLED_FROM;
  const around = pooled ? shares(POOLED_FROM, Infinity) : shares(EDGES[i - 2] ?? 0, EDGES[i + 3] ?? POOLED_FROM);
  const aroundWide = sum(mixes.filter(isWide).map(around.of));
  const ownWide = sum(mixes.filter(isWide).map(own.of));
  const wide = (ownWide * own.n + aroundWide * LATE_PRIOR) / (own.n + LATE_PRIOR);
  const mix = mixes.map((m): [string, number] => {
    const share = pooled ? around.of(m) * (isWide(m) ? wide / aroundWide : (1 - wide) / (1 - aroundWide)) : (own.of(m) * own.n + around.of(m) * PRIOR) / (own.n + PRIOR);
    return [m, Math.max(1, Math.round(share * 10_000))];
  });
  console.log(`from turn ${String(from).padStart(4)}: ${String(own.n).padStart(5)} rows, ${(100 * ownWide).toFixed(0)}% only 3 and 4 wide${pooled ? `, used as ${(100 * wide).toFixed(0)}%` : ""}`);
  return `  { fromTurn: ${from}, mixes: { ${mix.map(([m, w]) => `"${m}": ${w}`).join(", ")} } },`;
});

writeFileSync(
  "src/domain/puzzle/row-tables.ts",
  [
    `/** Written by \`npm run calibrate-rows\` from ${rows.length} recorded rows: don't edit by hand. */`,
    "",
    "/** How often each combination of block widths comes (narrowest first), from a turn on. */",
    "export const ROW_STAGES: ReadonlyArray<{ fromTurn: number; mixes: Readonly<Record<string, number>> }> = [",
    ...stages,
    "];",
    "",
    "/** The arrangements of each combination, with how often they came: a digit is a block's width, 0 a gap. Never seen: 0.5. */",
    "export const ROW_LAYOUTS: Readonly<Record<string, ReadonlyArray<readonly [layout: string, weight: number]>>> = {",
    ...[...layouts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([mix, list]) => `  "${mix}": [${list.map(([l, n]) => `["${l}", ${n}]`).join(", ")}],`),
    "};",
    "",
  ].join("\n"),
);
console.log("Written to src/domain/puzzle/row-tables.ts");
