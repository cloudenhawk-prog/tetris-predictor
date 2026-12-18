import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";

/**
 * Where a model's values mark the panel's safety levels. Each model has its own value
 * scale (a model trained on harder rows expects fewer rows to go on the same board), so
 * the thresholds are calibrated per model on real boards (`npm run calibrate-safety`):
 * - verySafe: at or above it (and no future lost) a move is Very safe; the search uses
 *   the low ends of its ranges.
 * - watch: below it a move is Watch or worse; the search uses the high ends, and early
 *   splits are weighed.
 * - danger: below it a move is Danger.
 * In between verySafe and watch a move is Safe.
 */
export interface SafetyThresholds {
  verySafe: number;
  watch: number;
  danger: number;
}

/** The first model's thresholds (value 50 is "forever"; 43.4 about 100 rows; 27.7 about 40). */
export const DEFAULT_THRESHOLDS: SafetyThresholds = { verySafe: 49.5, watch: 43.4, danger: 27.7 };


export const THRESHOLDS_FILE = "src/infrastructure/puzzle/value-network/safety-thresholds.json";

/** Saved per model, keyed by the weights' contents (so a copied or renamed file keeps them). */
export interface SavedThresholds extends SafetyThresholds {
  /** The weights file it was calibrated from, for people reading the file. */
  file: string;
  boards: number;
}

/** A short fingerprint of a weights file's contents. */
export const modelId = (weightsPath: string): string =>
  createHash("sha1").update(readFileSync(weightsPath)).digest("hex").slice(0, 12);

/** The calibrated thresholds for a weights file, and whether they were found (else the defaults). */
export function thresholdsFor(weightsPath: string, file = THRESHOLDS_FILE): { thresholds: SafetyThresholds; calibrated: boolean } {
  try {
    const all = JSON.parse(readFileSync(file, "utf8")) as Record<string, SavedThresholds>;
    const saved = all[modelId(weightsPath)];
    if (saved) return { thresholds: { verySafe: saved.verySafe, watch: saved.watch, danger: saved.danger }, calibrated: true };
  } catch {
    // No file yet.
  }
  return { thresholds: DEFAULT_THRESHOLDS, calibrated: false };
}

export const modelName = (weightsPath: string) => `${basename(weightsPath)} (${modelId(weightsPath)})`;
