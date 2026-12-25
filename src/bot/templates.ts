import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Frame, type Rect, decodePng } from "@/bot/frame";

/**
 * Finding small images on a screenshot, like bluestacks-manager's `bsm/vision.py`: the shape
 * is compared in grey, then the average colour, so a button dimmed by a popup doesn't match.
 */
interface Grey {
  width: number;
  height: number;
  data: Float32Array;
}

export interface Found {
  x: number;
  y: number;
  score: number;
}

const COARSE = 4;

function grey(frame: Frame): Grey {
  const data = new Float32Array(frame.width * frame.height);
  for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = 0.299 * frame.data[j]! + 0.587 * frame.data[j + 1]! + 0.114 * frame.data[j + 2]!;
  return { width: frame.width, height: frame.height, data };
}

function shrink(image: Grey): Grey {
  const width = Math.floor(image.width / COARSE);
  const height = Math.floor(image.height / COARSE);
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let dy = 0; dy < COARSE; dy++) for (let dx = 0; dx < COARSE; dx++) sum += image.data[(y * COARSE + dy) * image.width + x * COARSE + dx]!;
      data[y * width + x] = sum / (COARSE * COARSE);
    }
  }
  return { width, height, data };
}

/** Similarity of `small` with the part of `big` at (x, y): 1 = the same shape, whatever the brightness. */
function similarity(big: Grey, small: Grey, x: number, y: number): number {
  const n = small.data.length;
  let a = 0;
  let b = 0;
  let aa = 0;
  let bb = 0;
  let ab = 0;
  for (let dy = 0; dy < small.height; dy++) {
    let i = (y + dy) * big.width + x;
    let j = dy * small.width;
    for (let dx = 0; dx < small.width; dx++, i++, j++) {
      const p = big.data[i]!;
      const q = small.data[j]!;
      a += p;
      b += q;
      aa += p * p;
      bb += q * q;
      ab += p * q;
    }
  }
  const spread = (aa - (a * a) / n) * (bb - (b * b) / n);
  return spread <= 1e-6 ? 0 : (ab - (a * b) / n) / Math.sqrt(spread);
}

function meanColour(frame: Frame, x0: number, y0: number, w: number, h: number): [number, number, number] {
  const sum: [number, number, number] = [0, 0, 0];
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) for (let c = 0; c < 3; c++) sum[c]! += frame.data[(y * frame.width + x) * 4 + c]!;
  }
  return sum.map((v) => v / (w * h)) as [number, number, number];
}

interface Template {
  frame: Frame;
  grey: Grey;
  coarse: Grey;
}
const cache = new Map<string, Template>();
function load(file: string): Template {
  let template = cache.get(file);
  if (!template) {
    const frame = decodePng(readFileSync(join(import.meta.dirname, "templates", `${file}.png`)));
    const full = grey(frame);
    template = { frame, grey: full, coarse: shrink(full) };
    cache.set(file, template);
  }
  return template;
}

export interface TemplateSpec {
  /** Variants: any of them counts. */
  files: string[];
  /** Where to look; the whole screen when left out. */
  region?: Rect;
  threshold?: number;
  colour?: number;
}

/** A screenshot prepared once for looking up several images. */
export class Lookup {
  private readonly full: Grey;
  private readonly coarse: Grey;
  constructor(private readonly frame: Frame) {
    this.full = grey(frame);
    this.coarse = shrink(this.full);
  }

  /** The centre of the best match, or null. */
  find({ files, region, threshold = 0.85, colour = 20 }: TemplateSpec): Found | null {
    const area = region ?? { x0: 0, y0: 0, x1: this.frame.width, y1: this.frame.height };
    let best: Found | null = null;
    for (const file of files) {
      const { frame, grey: small, coarse } = load(file);
      const maxX = Math.min(area.x1, this.frame.width) - frame.width;
      const maxY = Math.min(area.y1, this.frame.height) - frame.height;
      // Coarsely first, then exactly around the most promising spots.
      const spots: Found[] = [];
      for (let y = Math.floor(area.y0 / COARSE); y * COARSE <= maxY && y + coarse.height <= this.coarse.height; y++) {
        for (let x = Math.floor(area.x0 / COARSE); x * COARSE <= maxX && x + coarse.width <= this.coarse.width; x++) {
          const score = similarity(this.coarse, coarse, x, y);
          if (score > 0.5) spots.push({ x, y, score });
        }
      }
      spots.sort((p, q) => q.score - p.score);
      for (const spot of spots.slice(0, 8)) {
        for (let y = Math.max(area.y0, (spot.y - 1) * COARSE); y <= Math.min(maxY, (spot.y + 1) * COARSE); y++) {
          for (let x = Math.max(area.x0, (spot.x - 1) * COARSE); x <= Math.min(maxX, (spot.x + 1) * COARSE); x++) {
            const score = similarity(this.full, small, x, y);
            if (score < threshold || (best && score <= best.score)) continue;
            const [here, wanted] = [meanColour(this.frame, x, y, frame.width, frame.height), meanColour(frame, 0, 0, frame.width, frame.height)];
            if (here.some((v, c) => Math.abs(v - wanted[c]!) > colour)) continue;
            best = { x: x + frame.width / 2, y: y + frame.height / 2, score };
          }
        }
      }
    }
    return best;
  }
}
