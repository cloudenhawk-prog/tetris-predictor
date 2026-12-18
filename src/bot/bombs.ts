import { type Frame, type Rgb, hsv, share } from "@/bot/frame";
import { type BombDetector, CELL_H, CELL_W, LAYOUT } from "@/bot/vision";

/**
 * Bombs are shepherd dogs instead of sheep. Every sheep pen stands on green grass;
 * a dog lies on a wooden plank floor (with a glowing yellow outline). So a block
 * whose floor has (almost) no grass is a dog. Measured: dog 0.00, sheep pens 0.32-0.82.
 */
export const BOMB_MAX_GRASS = 0.12;

const isGrass = (px: Rgb) => {
  const { h, s, v } = hsv(px);
  return h >= 70 && h <= 110 && s >= 90 && v >= 110;
};

/** Share of grass on a block's floor: the lower part of the pen, inside its outline. */
export function floorGrass(frame: Frame, block: { row: number; col: number; w: number }): number {
  return share(frame, {
    x0: LAYOUT.board.x0 + block.col * CELL_W + 8,
    y0: LAYOUT.board.y0 + (block.row + 0.55) * CELL_H,
    x1: LAYOUT.board.x0 + (block.col + block.w) * CELL_W - 8,
    y1: LAYOUT.board.y0 + (block.row + 0.85) * CELL_H,
  }, isGrass);
}

export const isDog: BombDetector = (frame, block) => floorGrass(frame, block) <= BOMB_MAX_GRASS;
