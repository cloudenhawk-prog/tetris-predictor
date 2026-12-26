import { type Block, type Move, type RowCell, applyMove, legalMoves, playTurn, pushUp, settle } from "@/domain/puzzle/engine";
import type { SearchedMove } from "@/application/puzzle/planning/move-search";

/**
 * Gift boxes sit on a block and may hold a Little Bell (docs/game-findings.md). They get broken in normal
 * play. On a lost board the bot always takes one; before that, the setting says how much it wants them.
 */

/**
 * When a move that breaks a gift goes before the best move. never: only on a lost board; safe: when it's about
 * equally safe; risky: also when the best move often loses; always: as soon as a move can, if it survives.
 */
export const GIFT_MODES = ["never", "safe", "risky", "always"] as const;
export type GiftMode = (typeof GIFT_MODES)[number];

/** The blocks that carry a gift, from the cells `readGifts` found. */
export const giftBlocks = (blocks: ReadonlyArray<Block>, cells: ReadonlyArray<readonly [row: number, col: number]>): Block[] =>
  blocks.filter((b) => cells.some(([row, col]) => row === b.row && col >= b.col && col < b.col + b.w));

/**
 * How well `move` breaks one of `gifts`: 2 before the Next Row comes, 1 only after it, 0 not at all. Before is
 * better on a lost board, as the game may end when the row comes. Blocks pushed off the top aren't broken.
 */
export function breaksGift(blocks: Block[], move: Move, next: RowCell[], gifts: ReadonlyArray<Block>): 0 | 1 | 2 {
  const has = (list: ReadonlyArray<Block>, id: number) => list.some((b) => b.id === id);
  const moved = settle(applyMove(blocks, move)).blocks;
  if (gifts.some((g) => !has(moved, g.id))) return 2;
  const pushed = pushUp(moved, next).blocks;
  const after = settle(pushed).blocks;
  return gifts.some((g) => has(pushed, g.id) && !has(after, g.id)) ? 1 : 0;
}

/** Whether every move loses, whichever of `rows` the Next Row is. */
export const isLost = (blocks: Block[], rows: ReadonlyArray<RowCell[]>): boolean =>
  rows.length > 0 && legalMoves(blocks).every((move) => rows.every((row) => playTurn(blocks, move, row).lost));

/** On a lost board: the move that breaks a gift, if there is one. */
export function lastGift(blocks: Block[], next: RowCell[], gifts: ReadonlyArray<Block>): Move | null {
  if (!gifts.length) return null;
  const moves = legalMoves(blocks).map((move) => ({ move, breaks: breaksGift(blocks, move, next, gifts) }));
  return (moves.find((m) => m.breaks === 2) ?? moves.find((m) => m.breaks === 1))?.move ?? null;
}

/** Futures a move needs before it counts as equally safe. */
const MIN_SAMPLES = 20;
/** Most value (in turns) to give up for a gift. */
const MAX_VALUE_DROP = 2;

/** The best move that breaks a gift and is about as safe as `best`: no more lost futures, and hardly less value. */
export function equallySafeGift(blocks: Block[], next: RowCell[], best: SearchedMove, ranking: ReadonlyArray<SearchedMove>, gifts: ReadonlyArray<Block>): SearchedMove | null {
  if (!gifts.length || best.samples < MIN_SAMPLES || breaksGift(blocks, best.move, next, gifts)) return null;
  const lossShare = (m: SearchedMove) => m.losses / m.samples;
  return (
    ranking.find(
      (m) => !m.result.lost && m.samples >= MIN_SAMPLES && lossShare(m) <= lossShare(best) && m.value >= best.value - MAX_VALUE_DROP && breaksGift(blocks, m.move, next, gifts) > 0,
    ) ?? null
  );
}

/** Share of lost futures of the best move from which the round is close to lost. */
const CLOSE_TO_LOSING = 0.1;

/**
 * The move to play for a gift instead of `best`, by the setting. Never one after which no Next Row can save the
 * board (`isDoomed`): a longer round brings more gifts than this one.
 */
export function giftMove(mode: GiftMode, blocks: Block[], next: RowCell[], best: SearchedMove, ranking: ReadonlyArray<SearchedMove>, gifts: ReadonlyArray<Block>, isDoomed: (m: SearchedMove) => boolean): SearchedMove | null {
  if (mode === "never" || !gifts.length || breaksGift(blocks, best.move, next, gifts)) return null;
  const closeToLosing = best.samples > 0 && best.losses / best.samples >= CLOSE_TO_LOSING;
  if (mode === "always" || (mode === "risky" && closeToLosing)) {
    // The least losses first among the searched ones; the ranking's order settles the rest.
    const loss = (m: SearchedMove) => (m.samples > 0 ? m.losses / m.samples : 1);
    const found = ranking.filter((m) => !m.result.lost && breaksGift(blocks, m.move, next, gifts) > 0 && !isDoomed(m)).sort((a, b) => loss(a) - loss(b))[0];
    return found ?? null;
  }
  return equallySafeGift(blocks, next, best, ranking, gifts);
}

/** When every move that survives now ends where nothing can save the board: the best of them that breaks a gift. */
export function doomedGift(blocks: Block[], next: RowCell[], ranking: ReadonlyArray<SearchedMove>, gifts: ReadonlyArray<Block>, isDoomed: (m: SearchedMove) => boolean): SearchedMove | null {
  if (!gifts.length) return null;
  const alive = ranking.filter((m) => !m.result.lost);
  const found = alive.find((m) => breaksGift(blocks, m.move, next, gifts) > 0);
  return found && alive.every(isDoomed) ? found : null;
}
