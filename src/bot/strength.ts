import { LOW_VALUE } from "@/bot/decide";

/** A search setting as a range: [calm, danger]. Equal ends make it fixed. */
export type Range = [min: number, max: number];

export interface SearchRanges {
  thinkMs: Range;
  depth: Range;
  candidates: Range;
}

export interface Strength {
  /** 0 = very safe (the low ends), 1 = watch or worse (the high ends). */
  level: number;
  thinkMs: number;
  depth: number;
  candidates: number;
}

/** Value 50 is "survives forever" (the panel's Very safe). */
export const SAFE_VALUE = 50;
/** Share of lost futures from where a move is no longer Safe (the panel's Watch). */
export const WATCH_LOSS = 0.05;

/**
 * How much danger the bot is in, from 0 to 1, matching the panel's safety levels:
 * Very safe (value 50+) is 0; Watch or worse (value under 43.4, about 100 rows to go,
 * or 5% of the last move's futures lost) is 1; Safe lies in between, by value.
 * `value` is the network's quick value of the best move here (null when every move
 * loses), `lastLoss` the share of futures the previous move lost (null if unknown).
 */
export function dangerLevel(value: number | null, lastLoss: number | null): number {
  if (value === null) return 1;
  if (lastLoss !== null && lastLoss >= WATCH_LOSS) return 1;
  return Math.min(1, Math.max(0, (SAFE_VALUE - value) / (SAFE_VALUE - LOW_VALUE)));
}

const lerp = ([min, max]: Range, t: number) => min + (max - min) * t;

/** The search settings for this danger level: the low ends when calm, the high ends in danger. */
export function strengthFor(ranges: SearchRanges, level: number): Strength {
  return {
    level,
    thinkMs: Math.round(lerp(ranges.thinkMs, level) / 100) * 100,
    depth: Math.round(lerp(ranges.depth, level)),
    candidates: Math.round(lerp(ranges.candidates, level)),
  };
}

/** "1500" or "1500-4000" (either order) as a range. */
export function parseRange(text: string): Range {
  const parts = text.split(/\s*[-–]\s*|\s*\.\.\s*/).map(Number);
  const [a, b = a] = parts;
  if (a === undefined || !Number.isFinite(a) || !Number.isFinite(b) || parts.length > 2) {
    throw new Error(`Expected a number or a range like 1500-4000 (got "${text}")`);
  }
  return a <= b ? [a, b] : [b, a];
}

export const formatRange = ([min, max]: Range, unit = (v: number) => String(v)) =>
  min === max ? unit(min) : `${unit(min)}–${unit(max)}`;
