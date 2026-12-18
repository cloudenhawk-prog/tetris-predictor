import { deflateSync, inflateSync } from "node:zlib";

/** A screenshot as 8-bit RGBA, row by row (what `adb exec-out screencap` gives). */
export interface Frame {
  width: number;
  height: number;
  data: Uint8Array;
}

export type Rgb = [number, number, number];

export function rgbAt(frame: Frame, x: number, y: number): Rgb {
  const i = (Math.round(y) * frame.width + Math.round(x)) * 4;
  return [frame.data[i] ?? 0, frame.data[i + 1] ?? 0, frame.data[i + 2] ?? 0];
}

/** Hue in degrees (0-360), saturation and value on 0-255, like OpenCV's HSV but with full-range hue. */
export function hsv([r, g, b]: Rgb): { h: number; s: number; v: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) * 60;
    else if (max === g) h = ((b - r) / d) * 60 + 120;
    else h = ((r - g) / d) * 60 + 240;
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : (d / max) * 255, v: max };
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Share of pixels in `rect` (sampled every `step` px) that pass `test`. */
export function share(frame: Frame, rect: Rect, test: (px: Rgb) => boolean, step = 2): number {
  let hits = 0;
  let total = 0;
  for (let y = Math.round(rect.y0); y < rect.y1; y += step) {
    for (let x = Math.round(rect.x0); x < rect.x1; x += step) {
      total++;
      if (test(rgbAt(frame, x, y))) hits++;
    }
  }
  return total === 0 ? 0 : hits / total;
}

export function meanRgb(frame: Frame, rect: Rect, step = 2): Rgb {
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.round(rect.y0); y < rect.y1; y += step) {
    for (let x = Math.round(rect.x0); x < rect.x1; x += step) {
      const px = rgbAt(frame, x, y);
      sum[0]! += px[0];
      sum[1]! += px[1];
      sum[2]! += px[2];
      n++;
    }
  }
  return sum.map((s) => (n === 0 ? 0 : s / n)) as Rgb;
}

/** Mean absolute channel difference of two frames inside `rect` (sampled). */
export function frameDiff(a: Frame, b: Frame, rect: Rect, step = 4): number {
  if (a.width !== b.width || a.height !== b.height) return 255;
  let sum = 0;
  let n = 0;
  for (let y = Math.round(rect.y0); y < rect.y1; y += step) {
    for (let x = Math.round(rect.x0); x < rect.x1; x += step) {
      const i = (y * a.width + x) * 4;
      sum +=
        Math.abs((a.data[i] ?? 0) - (b.data[i] ?? 0)) +
        Math.abs((a.data[i + 1] ?? 0) - (b.data[i + 1] ?? 0)) +
        Math.abs((a.data[i + 2] ?? 0) - (b.data[i + 2] ?? 0));
      n += 3;
    }
  }
  return n === 0 ? 0 : sum / n;
}

/**
 * Per-pixel darkest of two frames. The game's hint hand is a white, translucent
 * overlay that only brightens what it covers and keeps moving, so on a still
 * board this removes it wherever it moved between the two screenshots.
 */
export function darkest(a: Frame, b: Frame): Frame {
  const data = new Uint8Array(a.data.length);
  for (let i = 0; i < data.length; i += 4) {
    const sa = (a.data[i] ?? 0) + (a.data[i + 1] ?? 0) + (a.data[i + 2] ?? 0);
    const sb = (b.data[i] ?? 0) + (b.data[i + 1] ?? 0) + (b.data[i + 2] ?? 0);
    const src = sa <= sb ? a.data : b.data;
    data[i] = src[i] ?? 0;
    data[i + 1] = src[i + 1] ?? 0;
    data[i + 2] = src[i + 2] ?? 0;
    data[i + 3] = 255;
  }
  return { width: a.width, height: a.height, data };
}

/**
 * Raw `screencap` output: little-endian width, height, pixel format (1 = RGBA_8888)
 * and, on newer Android versions, a color space, followed by the pixels.
 */
export function decodeRawScreencap(buffer: Buffer): Frame {
  const width = buffer.readUInt32LE(0);
  const height = buffer.readUInt32LE(4);
  const format = buffer.readUInt32LE(8);
  if (format !== 1) throw new Error(`Unsupported screencap pixel format ${format} (expected 1 = RGBA_8888)`);
  const header = buffer.length - width * height * 4;
  if (header !== 12 && header !== 16) {
    throw new Error(`Unexpected screencap size: ${buffer.length} bytes for ${width}x${height}`);
  }
  return { width, height, data: new Uint8Array(buffer.buffer, buffer.byteOffset + header, width * height * 4) };
}

// --- PNG (fixtures in tests, screenshots in reports) ---------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Decodes an 8-bit, non-interlaced RGB or RGBA PNG (what Android's `screencap -p` writes). */
export function decodePng(file: Buffer): Frame {
  if (!file.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("Not a PNG file");
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  while (offset < file.length) {
    const length = file.readUInt32BE(offset);
    const type = file.toString("latin1", offset + 4, offset + 8);
    const body = file.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      const colorType = body[9];
      const interlace = body[12];
      if (depth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
        throw new Error(`Unsupported PNG (depth ${depth}, color type ${colorType}, interlace ${interlace})`);
      }
      channels = colorType === 6 ? 4 : 3;
    } else if (type === "IDAT") {
      idat.push(body);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const pixels = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[src + x] ?? 0;
      const left = x >= channels ? (pixels[dst + x - channels] ?? 0) : 0;
      const up = y > 0 ? (pixels[dst - stride + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= channels ? (pixels[dst - stride + x - channels] ?? 0) : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predicted = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      pixels[dst + x] = (value + predicted) & 0xff;
    }
  }

  if (channels === 4) return { width, height, data: pixels };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < pixels.length; i += 3, j += 4) {
    rgba[j] = pixels[i] ?? 0;
    rgba[j + 1] = pixels[i + 1] ?? 0;
    rgba[j + 2] = pixels[i + 2] ?? 0;
    rgba[j + 3] = 255;
  }
  return { width, height, data: rgba };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (const byte of data) c = (CRC_TABLE[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

export function encodePng(frame: Frame): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(frame.width, 0);
  ihdr.writeUInt32BE(frame.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = frame.width * 4;
  const raw = Buffer.alloc((stride + 1) * frame.height);
  for (let y = 0; y < frame.height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(frame.data.buffer, frame.data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
