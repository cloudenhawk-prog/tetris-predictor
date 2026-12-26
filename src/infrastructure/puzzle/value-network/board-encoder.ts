import { type Block, COLS, ROWS } from "@/domain/puzzle/engine";
import { DOG_GAP, type DifficultySchedule, type RowHistory, bigRowShare, difficultyProgress, rowsUntilDog } from "@/domain/puzzle/row-generator";
import { BELL_PRICE, type Conditions, NO_CONDITIONS, RESTART_PRICE } from "@/application/puzzle/planning/prices";

const CELLS = ROWS * COLS;
const CELL_CHANNELS = 4; // occupied, bomb, block starts here, block width / 4
const SUMMARY_FEATURES = COLS + ROWS + 5;

export const BOARD_INPUT_SIZE = CELLS * CELL_CHANNELS + SUMMARY_FEATURES;

/** Share of blocks per width (4), next dog (known, rows until), restart and bell (available, price). */
const CONDITION_FEATURES = 10;
/** Inputs of models trained with prices: the board's, then the conditions. Older models have only the board's. */
export const PRICED_INPUT_SIZE = BOARD_INPUT_SIZE + CONDITION_FEATURES;

/** Share of big rows now and later (3), big rows lately, gifts (how many, and how deep and how open the lowest one's row is). */
const AWARE_FEATURES = 7;
/** Inputs of models that also know what rows to expect, and the gift boxes. */
export const AWARE_INPUT_SIZE = PRICED_INPUT_SIZE + AWARE_FEATURES;
/** Turns ahead at which the share of big rows is given: a hard stretch lasts 40 to 90 turns. */
const LOOK_AHEAD = [0, 20, 50];

/**
 * Turns a decision-point board into the network input. The raw grid carries
 * block identity (edges, widths, bombs) so the network can learn which blocks
 * are movable; a few generic summaries (heights, row fill, gaps) speed up
 * learning without encoding any strategy. With room for them in `out`
 * (`PRICED_INPUT_SIZE`), the mix of block widths and the conditions follow.
 */
export function encodeBoard(
  blocks: Block[],
  turn: number,
  schedule: DifficultySchedule,
  out: Float32Array = new Float32Array(BOARD_INPUT_SIZE),
  conditions: Conditions = NO_CONDITIONS,
  history: RowHistory | null = null,
): Float32Array {
  out.fill(0);
  const rowFill = new Array<number>(ROWS).fill(0);
  for (const b of blocks) {
    if (b.row < 0 || b.row >= ROWS) continue;
    rowFill[b.row] = (rowFill[b.row] ?? 0) + b.w;
    for (let c = b.col; c < b.col + b.w; c++) {
      const cell = b.row * COLS + c;
      out[cell] = 1;
      if (b.bomb) out[CELLS + cell] = 1;
      out[3 * CELLS + cell] = b.w / 4;
    }
    out[2 * CELLS + b.row * COLS + b.col] = 1;
  }

  let offset = CELLS * CELL_CHANNELS;
  let holes = 0;
  let maxHeight = 0;
  let bumpiness = 0;
  let previous = -1;
  for (let c = 0; c < COLS; c++) {
    let top = ROWS;
    for (let r = 0; r < ROWS; r++) {
      if (out[r * COLS + c]) {
        top = r;
        break;
      }
    }
    for (let r = top + 1; r < ROWS; r++) if (!out[r * COLS + c]) holes++;
    const height = ROWS - top;
    maxHeight = Math.max(maxHeight, height);
    if (previous >= 0) bumpiness += Math.abs(height - previous);
    previous = height;
    out[offset++] = height / ROWS;
  }
  let occupiedRows = 0;
  for (let r = 0; r < ROWS; r++) {
    const fill = rowFill[r] ?? 0;
    if (fill > 0) occupiedRows++;
    out[offset++] = fill / COLS;
  }
  out[offset++] = holes / 20;
  out[offset++] = bumpiness / 20;
  out[offset++] = maxHeight / ROWS;
  out[offset++] = occupiedRows / ROWS;
  out[offset++] = difficultyProgress(turn, schedule);
  if (out.length < PRICED_INPUT_SIZE) return out;

  for (const b of blocks) out[offset + b.w - 1] = (out[offset + b.w - 1] ?? 0) + 1 / blocks.length;
  offset += 4;
  const { nextDog, restart, bell } = conditions;
  out[offset++] = nextDog === null ? 0 : 1;
  out[offset++] = nextDog === null ? 0 : rowsUntilDog(nextDog, turn) / DOG_GAP;
  out[offset++] = restart === null ? 0 : 1;
  out[offset++] = restart === null ? 0 : restart / RESTART_PRICE;
  out[offset++] = bell === null ? 0 : 1;
  out[offset++] = bell === null ? 0 : bell / BELL_PRICE;
  if (out.length < AWARE_INPUT_SIZE) return out;

  for (const ahead of LOOK_AHEAD) out[offset++] = bigRowShare(turn + ahead);
  out[offset++] = (history?.extraBig ?? 0) / 3;
  const gifts = blocks.filter((b) => b.gift);
  const lowest = gifts.length ? Math.max(...gifts.map((b) => b.row)) : 0;
  out[offset++] = gifts.length / 2;
  out[offset++] = gifts.length ? (lowest + 1) / ROWS : 0;
  out[offset++] = gifts.length ? 1 - (rowFill[lowest] ?? 0) / COLS : 0;
  return out;
}
