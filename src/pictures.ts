/** Pictures for the textures a shader reads. The built-in ones are worked out here, so no file is loaded. */
export interface Picture {
  width: number;
  height: number;
  /** RGBA, 8 bits each. Row 0 is the bottom, as in GL. */
  data: Uint8Array;
}

export const BUILT_IN = ['noise', 'grey', 'stones', 'checker', 'uv'] as const;
export type BuiltIn = (typeof BUILT_IN)[number];
export const isBuiltIn = (id: unknown): id is BuiltIn => (BUILT_IN as readonly unknown[]).includes(id);

const SIZE = 256;

/** The same "random" byte for the same place, everywhere. */
function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h = Math.imul(h ^ (h >>> 16), 1540483477);
  return ((h ^ (h >>> 15)) >>> 0) & 255;
}

const PAINT: Record<BuiltIn, (x: number, y: number) => [number, number, number, number]> = {
  noise: (x, y) => [hash(x, y, 0), hash(x, y, 1), hash(x, y, 2), hash(x, y, 3)],
  grey: (x, y) => { const v = hash(x, y, 4); return [v, v, v, 255]; },
  checker: (x, y) => { const v = ((x >> 5) + (y >> 5)) % 2 ? 230 : 40; return [v, v, v, 255]; },
  // Red grows to the right and green upwards, with a line at every eighth. Shows what the coordinates do.
  uv: (x, y) => (x % 32 && y % 32 ? [x, y, 60, 255] : [255, 255, 255, 255]),
  stones(x, y) {
    // Nearest and second nearest of one point in each cell. It wraps, so the picture tiles.
    const cell = 32;
    const cells = SIZE / cell;
    let near = Infinity;
    let next = Infinity;
    let which = 0;
    for (let cy = -1; cy <= 1; cy++) {
      for (let cx = -1; cx <= 1; cx++) {
        const gx = Math.floor(x / cell) + cx;
        const gy = Math.floor(y / cell) + cy;
        const wx = (gx + cells) % cells;
        const wy = (gy + cells) % cells;
        const d = Math.hypot((gx + hash(wx, wy, 5) / 256) * cell - x, (gy + hash(wx, wy, 6) / 256) * cell - y);
        if (d < near) { next = near; near = d; which = hash(wx, wy, 7); } else if (d < next) next = d;
      }
    }
    const edge = Math.min(1, (next - near) / 6);
    const shade = (0.45 + 0.55 * edge) * (0.75 + 0.25 * (hash(x, y, 8) / 255));
    const tone = 110 + which * 0.45;
    return [tone * shade, tone * 0.9 * shade, tone * 0.78 * shade, 255];
  },
};

const made = new Map<BuiltIn, Picture>();

export function builtIn(id: BuiltIn): Picture {
  let picture = made.get(id);
  if (!picture) {
    const data = new Uint8Array(SIZE * SIZE * 4);
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) data.set(PAINT[id](x, y), (y * SIZE + x) * 4);
    picture = { width: SIZE, height: SIZE, data };
    made.set(id, picture);
  }
  return picture;
}

/** What a texture starts with, going by its name. */
export const firstGuess = (name: string): BuiltIn => (/^iChannel\d$|noise|rand/i.test(name) ? 'noise' : 'stones');

/** Largest side of a picture from a file. Every line draws with it, so a photo straight off a phone would crawl. */
export const MAX_SIDE = 1024;

/** The size to draw a file at: no side above the limit, same shape. */
export function fitted(width: number, height: number): [number, number] {
  const shrink = Math.min(1, MAX_SIDE / Math.max(width, height));
  return [Math.max(1, Math.round(width * shrink)), Math.max(1, Math.round(height * shrink))];
}

/** Pixels from a canvas start at the top. GL starts at the bottom. */
export function upright(width: number, height: number, pixels: ArrayLike<number>): Picture {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let i = 0; i < width * 4; i++) data[(height - 1 - y) * width * 4 + i] = pixels[y * width * 4 + i];
  }
  return { width, height, data };
}
