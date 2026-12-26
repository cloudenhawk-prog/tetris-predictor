import type { PlayerMoveResult } from "@/domain/puzzle/engine";

/**
 * What the agent optimises: a reward for every row pushed without losing (plus
 * an optional bonus per cleared row), discounted per pushed row.
 */
export interface ReturnConfig {
  discount: number;
  survivalReward: number;
  clearReward: number;
  /** What losing costs on top of the turns that are missed (0 or left out in older models). */
  lossPrice?: number;
  /** What each gift box still on the board costs on top when the round is lost. */
  giftPrice?: number;
}

export const DEFAULT_RETURN_CONFIG: ReturnConfig = {
  discount: 0.98,
  survivalReward: 1,
  clearReward: 0,
};

/** Upper bound of the return: surviving forever. */
export const maxReturn = (config: ReturnConfig): number =>
  (config.survivalReward + config.clearReward) / (1 - config.discount);

/**
 * Discounted return of one player move, bootstrapped with `valueAfter`, the
 * estimated value of the decision point it ends on (ignored when the move loses, which costs `lossPrice`).
 */
export function moveReturn(result: PlayerMoveResult, valueAfter: number, config: ReturnConfig): number {
  let total = 0;
  let factor = 1;
  for (const step of result.steps) {
    if (step.lost) return total - factor * ((config.lossPrice ?? 0) + (config.giftPrice ?? 0) * (step.giftsLeft ?? 0));
    total += factor * (config.survivalReward + config.clearReward * step.cleared);
    factor *= config.discount;
  }
  return total + factor * valueAfter;
}
