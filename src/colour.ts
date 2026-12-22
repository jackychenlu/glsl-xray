import type { Capture } from './render.ts';

export type View = 'fit' | 'raw' | 'runs';

export interface Summary {
  type: string;
  /** Lowest and highest value over every channel, leaving out NaN and infinity. */
  min: number;
  max: number;
  /** Share of pixels that got to this line, 0..1. */
  reached: number;
  /** Pixels holding NaN or infinity. */
  broken: number;
  maxRuns: number;
  /** True when the picture was rescaled to fit, so its colours aren't the values. */
  scaled: boolean;
}

export interface Reading { runs: number; reached: boolean; discarded: boolean; values: (number | boolean)[] }

const GROUPS: Record<number, [string, string]> = { 1: ['float', 'vec'], 2: ['int', 'ivec'], 3: ['uint', 'uvec'], 4: ['bool', 'bvec'] };

function typeAt(capture: Capture): { group: number; size: number; type: string } {
  for (let i = 0; i < capture.meta.length; i += 4) {
    if (!capture.meta[i + 1]) continue;
    const group = capture.meta[i + 3] >> 3;
    const size = capture.meta[i + 3] & 7;
    return { group, size, type: size === 1 ? GROUPS[group][0] : GROUPS[group][1] + size };
  }
  return { group: 1, size: 1, type: '' };
}

function numbers(capture: Capture, group: number): Float32Array | Int32Array | Uint32Array {
  const { buffer } = capture.bits;
  return group === 1 ? new Float32Array(buffer) : group === 2 ? new Int32Array(buffer) : capture.bits;
}

export function summarize(capture: Capture, view: View): Summary {
  const { group, size, type } = typeAt(capture);
  const v = numbers(capture, group);
  let min = Infinity;
  let max = -Infinity;
  let reached = 0;
  let broken = 0;
  let maxRuns = 0;
  for (let i = 0; i < v.length; i += 4) {
    maxRuns = Math.max(maxRuns, capture.meta[i]);
    if (!capture.meta[i + 1]) continue;
    reached++;
    let bad = false;
    for (let c = 0; c < size; c++) {
      if (!Number.isFinite(v[i + c])) { bad = true; continue; }
      if (v[i + c] < min) min = v[i + c];
      if (v[i + c] > max) max = v[i + c];
    }
    if (bad) broken++;
  }
  const scaled = view === 'fit' && group !== 4 && (min < 0 || max > 1);
  return { type, min, max, reached: reached / (v.length / 4), broken, maxRuns, scaled };
}

/** Colours a capture, top row first, ready for a canvas. */
export function paint(capture: Capture, summary: Summary, view: View, out: Uint8ClampedArray): void {
  const { width, height, meta } = capture;
  const { group, size } = typeAt(capture);
  const v = numbers(capture, group);
  const { min, max, scaled, maxRuns } = summary;
  const reach = Math.max(Math.abs(min), Math.abs(max));
  const stripe = Math.max(3, Math.round(width / 40));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = ((height - 1 - y) * width + x) * 4;
      const o = (y * width + x) * 4;
      let r: number;
      let g: number;
      let b: number;
      if (view === 'runs') {
        [r, g, b] = heat(maxRuns ? meta[i] / maxRuns : 0);
      } else if (!meta[i + 1]) {
        r = g = b = (x + y) % (stripe * 2) < stripe ? 70 : 105;
      } else {
        let bad = false;
        for (let c = 0; c < size; c++) if (!Number.isFinite(v[i + c])) bad = true;
        if (bad) {
          r = 255; g = 0; b = 200;
        } else if (size === 1) {
          const n = v[i];
          if (scaled && min < 0) {
            // Below zero is blue and above is orange, so the edge of a distance field stands out.
            const s = n / reach;
            [r, g, b] = s < 0 ? [-s * 40, -s * 150, -s * 255] : [s * 255, s * 150, s * 50];
          } else {
            r = g = b = (scaled ? n / reach : n) * 255;
          }
        } else {
          const at = (c: number) => (c >= size ? 0 : !scaled ? v[i + c] : min < 0 ? 0.5 + (0.5 * v[i + c]) / reach : v[i + c] / reach);
          r = at(0) * 255; g = at(1) * 255; b = at(2) * 255;
        }
      }
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255;
    }
  }
}

/** Dark to light, one brightness step at a time, so more runs always looks brighter. */
function heat(t: number): [number, number, number] {
  return [255 * Math.min(1, t * 1.8), 255 * Math.max(0, Math.min(1, t * 1.7 - 0.45)), 255 * (t < 0.35 ? t * 1.2 : Math.max(0.42 - (t - 0.35), (t - 0.8) * 4))];
}

/** The exact numbers at one pixel. x and y count from the top left. */
export function read(capture: Capture, x: number, y: number): Reading {
  const { group, size } = typeAt(capture);
  const v = numbers(capture, group);
  const i = ((capture.height - 1 - y) * capture.width + x) * 4;
  const reached = !!capture.meta[i + 1];
  return {
    runs: capture.meta[i], reached, discarded: !!capture.meta[i + 2],
    values: reached ? Array.from(v.subarray(i, i + size), (n) => (group === 4 ? !!n : n)) : [],
  };
}

export function format(n: number | boolean): string {
  if (typeof n === 'boolean' || !Number.isFinite(n)) return String(n);
  if (Number.isInteger(n)) return String(n);
  const a = Math.abs(n);
  return a >= 1e5 || a < 1e-3 ? n.toExponential(2) : String(Number(n.toPrecision(4)));
}
