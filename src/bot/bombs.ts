import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Frame, decodePng } from "@/bot/frame";
import { type BombDetector, CELL_H, CELL_W, LAYOUT, THRESHOLDS } from "@/bot/vision";

/**
 * Bombs are dogs instead of sheep. A bomb is recognised by template: every PNG in
 * `src/bot/bombs/` is a crop of a dog (crop it from a screenshot, tight around the
 * dog's head/body, leaving out the grass where possible). A block is a bomb when
 * any template matches somewhere inside it.
 *
 * Matching is grayscale normalised cross-correlation at 1/SCALE resolution:
 * cheap enough to run on every block of every board.
 */
export const BOMB_DIR = fileURLToPath(new URL("./bombs", import.meta.url));
const SCALE = 3;

interface Gray {
  width: number;
  height: number;
  data: Float32Array;
}

function toGray(frame: Frame, x0: number, y0: number, w: number, h: number): Gray {
  const width = Math.floor(w / SCALE);
  const height = Math.floor(h / SCALE);
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dy = 0; dy < SCALE; dy++) {
        for (let dx = 0; dx < SCALE; dx++) {
          const px = Math.round(x0) + x * SCALE + dx;
          const py = Math.round(y0) + y * SCALE + dy;
          const i = (py * frame.width + px) * 4;
          sum += 0.299 * (frame.data[i] ?? 0) + 0.587 * (frame.data[i + 1] ?? 0) + 0.114 * (frame.data[i + 2] ?? 0);
        }
      }
      data[y * width + x] = sum / (SCALE * SCALE);
    }
  }
  return { width, height, data };
}

interface Template extends Gray {
  name: string;
  /** Zero-mean values and their norm, precomputed. */
  centred: Float32Array;
  norm: number;
}

function prepare(name: string, gray: Gray): Template {
  let mean = 0;
  for (const v of gray.data) mean += v;
  mean /= gray.data.length;
  const centred = gray.data.map((v) => v - mean);
  let norm = 0;
  for (const v of centred) norm += v * v;
  return { ...gray, name, centred, norm: Math.sqrt(norm) };
}

/** Best normalised cross-correlation (-1..1) of `t` anywhere inside `img`. */
function bestMatch(img: Gray, t: Template): number {
  let best = -1;
  const n = t.width * t.height;
  for (let oy = 0; oy + t.height <= img.height; oy++) {
    for (let ox = 0; ox + t.width <= img.width; ox++) {
      let sum = 0;
      for (let y = 0; y < t.height; y++) {
        for (let x = 0; x < t.width; x++) sum += img.data[(oy + y) * img.width + ox + x]!;
      }
      const mean = sum / n;
      let dot = 0;
      let norm = 0;
      for (let y = 0; y < t.height; y++) {
        for (let x = 0; x < t.width; x++) {
          const v = img.data[(oy + y) * img.width + ox + x]! - mean;
          dot += v * t.centred[y * t.width + x]!;
          norm += v * v;
        }
      }
      if (norm > 0 && t.norm > 0) best = Math.max(best, dot / (Math.sqrt(norm) * t.norm));
    }
  }
  return best;
}

export function loadBombTemplates(dir = BOMB_DIR): Template[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith(".png"))
    .map((f) => {
      const frame = decodePng(readFileSync(join(dir, f)));
      return prepare(f, toGray(frame, 0, 0, frame.width, frame.height));
    });
}

/** The best template score for a block (for logs and tuning). */
export function bombScore(templates: Template[], frame: Frame, block: { row: number; col: number; w: number }): number {
  // A dog can overhang its pen a little, so search a few pixels beyond the block.
  const pad = 6;
  const x0 = Math.max(0, LAYOUT.board.x0 + block.col * CELL_W - pad);
  const y0 = Math.max(0, LAYOUT.board.y0 + block.row * CELL_H - pad);
  const img = toGray(frame, x0, y0, block.w * CELL_W + 2 * pad, CELL_H + 2 * pad);
  let best = -1;
  for (const t of templates) {
    if (t.width <= img.width && t.height <= img.height) best = Math.max(best, bestMatch(img, t));
  }
  return best;
}

export function templateBombDetector(templates: Template[], threshold = THRESHOLDS.bomb): BombDetector {
  if (templates.length === 0) return () => false;
  return (frame, block) => bombScore(templates, frame, block) >= threshold;
}
