/** What a restart (new Next Row, same board) and a Little Bell cost, in turns of work. Null: not available. */
export interface Prices {
  restart: number | null;
  bell: number | null;
}

/** 136 s against about 12 s a turn. */
export const RESTART_PRICE = 13;
/** Ten restarts: bells are the last resort. */
export const BELL_PRICE = 130;
/** Losing the round. Far above a bell; a first guess. */
export const LOSS_PRICE = 400;
/** A gift box left on a lost board: a 20% chance of a bell, counted as 30% for the small rewards. */
export const GIFT_PRICE = 40;

/** What a model may know besides the board and the turn. */
export interface Conditions extends Prices {
  /** The turn whose Next Row should have the dog, or null when unknown. */
  nextDog: number | null;
}

export const NO_CONDITIONS: Conditions = { restart: null, bell: null, nextDog: null };
