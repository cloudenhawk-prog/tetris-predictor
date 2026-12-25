import { type Frame, type Rect, rgbAt, share } from "@/bot/frame";
import { cellCentre } from "@/bot/vision";

/** The red badge with the number of Little Bells left (white digits). */
const BADGE: Rect = { x0: 772, y0: 254, x1: 814, y1: 286 };
const GRID_W = 8;
const GRID_H = 12;

const isRed = ([r, g, b]: number[]) => r! > 110 && g! < 70 && b! < 70;
const isWhite = ([r, g, b]: number[]) => r! > 190 && g! > 150 && b! > 150;

/** The badge's digits, left to right, each as an 8x12 grid of "#" and ".". */
export function badgeGlyphs(frame: Frame): string[] {
  const { x0, y0, x1, y1 } = BADGE;
  let red = 0;
  const columns: number[][] = [];
  for (let x = x0; x < x1; x++) {
    const ys: number[] = [];
    for (let y = y0; y < y1; y++) {
      const px = rgbAt(frame, x, y);
      if (isRed(px)) red++;
      else if (isWhite(px)) ys.push(y);
    }
    columns.push(ys);
  }
  // Not the badge (hidden under the split prompt, or another page).
  if (red < (x1 - x0) * (y1 - y0) * 0.3) return [];
  const glyphs: string[] = [];
  for (let i = 0; i < columns.length; i++) {
    if (!columns[i]!.length) continue;
    let end = i;
    while (end + 1 < columns.length && columns[end + 1]!.length) end++;
    const ys = columns.slice(i, end + 1).flat();
    const top = Math.min(...ys);
    const height = Math.max(...ys) - top + 1;
    const width = end - i + 1;
    if (height >= 10 && width >= 4) {
      let grid = "";
      for (let gy = 0; gy < GRID_H; gy++) {
        for (let gx = 0; gx < GRID_W; gx++) {
          const x = x0 + i + Math.floor(((gx + 0.5) * width) / GRID_W);
          const y = top + Math.floor(((gy + 0.5) * height) / GRID_H);
          grid += isWhite(rgbAt(frame, x, y)) ? "#" : ".";
        }
      }
      glyphs.push(grid);
    }
    i = end;
  }
  return glyphs;
}

/** A 0 on its own, drawn a little differently than in "30". */
const LONE_ZERO =
  "...#.....##..##..##..##." +
  "##...##.##...##.##...##." +
  "##...#####...##.##...##." +
  "##...##..##..##...###...";

/** Each digit as `badgeGlyphs` sees it, from real screenshots. */
const DIGITS: Record<string, string> = {
  "0":
    "....#....##..##..##..##." +
    ".##...##.##...##.##...##" +
    "###...##.##...##.##...##" +
    ".##...##.##..##...####..",
  "1":
    "..####....####....####.." +
    "..####....####....####.." +
    "..####....####....####.." +
    "..####....####..########",
  "2":
    "...#....###.###.##...##." +
    "##...##.....###.....###." +
    "....###....###....##...." +
    ".###.....###....########",
  "3":
    "...##....##..##.###..##." +
    "###..##......##....####." +
    "...####......##..#...###" +
    "##...##.###..##..#####..",
  "4":
    "....#......##......##..." +
    "...##.....##.##..##..##." +
    ".##..##..##..##.########" +
    ".....##......##......##.",
  "5":
    ".######..##......#......" +
    "##......######...##.###." +
    ".....##......###.#...###" +
    "##...######.###..#####..",
  "6":
    "....###...##.....###...." +
    ".##.....###.....#######." +
    "###.###.##....####....##" +
    "##....##.######..######.",
  "7":
    "########.#....##.#....#." +
    ".....##.....###.....##.." +
    "...###....###.....###..." +
    "..##......##......###...",
  "8":
    "...##....##..##.###..##." +
    "##...##..##..##..#####.." +
    ".######.###..##.##...###" +
    "##...######..##..#####..",
  "9":
    "...##....##..##..##..###" +
    ".##..###.##...##.##...##" +
    "..######.....###.....##." +
    "....###....###....#.....",
};

const distance = (a: string, b: string) => {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
};

/** Little Bells left, as the badge shows, or null when it can't be read for certain. */
export function readBells(frame: Frame): number | null {
  const glyphs = badgeGlyphs(frame);
  if (glyphs.length < 1 || glyphs.length > 3) return null;
  let text = "";
  for (const glyph of glyphs) {
    const [best, second] = Object.entries(DIGITS)
      .map(([digit, shape]) => ({ digit, off: digit === "0" ? Math.min(distance(glyph, shape), distance(glyph, LONE_ZERO)) : distance(glyph, shape) }))
      .sort((a, b) => a.off - b.off);
    if (!best || !second || best.off > 20 || second.off - best.off < 3) return null;
    text += best.digit;
  }
  return Number(text);
}

/** Cells [row, col] that show a red gift box: likely where free Little Bells come from (real rounds only). */
export function readGifts(frame: Frame): Array<[row: number, col: number]> {
  const gifts: Array<[number, number]> = [];
  for (let row = 0; row < 10; row++) {
    for (let col = 0; col < 8; col++) {
      const { x, y } = cellCentre(row, col);
      const rect = { x0: Math.round(x - 42), y0: Math.round(y - 47), x1: Math.round(x + 42), y1: Math.round(y + 32) };
      // A gift covers about a third of it in this red, anything else none of it.
      if (share(frame, rect, ([r, g, b]) => r > 140 && r - g > 90 && r - b > 90 && g < 90, 3) > 0.16) gifts.push([row, col]);
    }
  }
  return gifts;
}
