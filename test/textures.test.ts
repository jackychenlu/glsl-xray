// Textures: the numbers a line shows are checked against the picture itself, read in JavaScript.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { read } from '../src/colour.ts';
import { BUILT_IN, builtIn, firstGuess, fitted, upright, type Picture } from '../src/pictures.ts';
import { CLOCK, renderer } from './gpu.ts';

const r = renderer();
const SIZE = 8;
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 2e-3, `${what}: ${a} instead of ${b}`);

/** The picture at a pixel, wrapped, as 0 to 1. */
function texel(p: Picture, x: number, y: number): number[] {
  const at = (((y % p.height) + p.height) % p.height * p.width + ((x % p.width) + p.width) % p.width) * 4;
  return [...p.data.subarray(at, at + 4)].map((v) => v / 255);
}

/** Checks what `label` on `line` held at every pixel. */
async function expect(source: string, set: Record<string, Picture>, line: number, label: string, want: (x: number, y: number) => number[]) {
  const shader = await r.load(source);
  for (const [name, picture] of Object.entries(set)) r.pictures.set(name, picture);
  const check = r.check(SIZE, SIZE, CLOCK, {});
  assert.ok(check.same, `final picture: ${check.share} differs`);
  const probe = shader.probes.find((p) => p.line === line && p.label === label);
  assert.ok(probe, shader.probes.map((p) => `${p.line}:${p.label}`).join());
  const capture = r.capture(probe.id, 0, SIZE, SIZE, CLOCK, {});
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const got = read(capture, x, SIZE - 1 - y).values as number[];
      want(x, y).forEach((v, c) => near(got[c], v, `${label} at ${x},${y}.${c}`));
    }
  }
}

const small = (width: number, height: number): Picture => ({ width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) => (i * 37 + (i >> 4) * 11) & 255) });

test('Shadertoy channels: texture, texelFetch, size, resolution and time', async () => {
  const a = small(16, 8);
  const b = small(5, 3); // not a power of two
  const toy = (line: string) => `void mainImage(out vec4 c, in vec2 p) {\n${line}\nc = vec4(v) * 0.0 + 1.0; }`;
  // Sampling at the middle of a pixel, one for one, gives that pixel exactly.
  await expect(toy('vec4 v = texture(iChannel0, p / iChannelResolution[0].xy);'), { iChannel0: a }, 2, 'v', (x, y) => texel(a, x, y));
  await expect(toy('vec4 v = texture(iChannel2, p / iChannelResolution[2].xy);'), { iChannel2: b }, 2, 'v', (x, y) => texel(b, x, y));
  await expect(toy('vec4 v = texelFetch(iChannel1, ivec2(p), 0);'), { iChannel1: a }, 2, 'v', (x, y) => (y < 8 && x < 16 ? texel(a, x, y) : [0]));
  await expect(toy('vec2 v0 = vec2(textureSize(iChannel0, 0)); vec4 v = v0.xyxy;'), { iChannel0: b }, 2, 'v', () => [5, 3, 5, 3]);
  await expect(toy('vec4 v = vec4(iChannelTime[3], iChannelResolution[3]) + texture(iChannel3, p) * 0.0;'), { iChannel3: b }, 2, 'v', () => [CLOCK.time, 5, 3, 1]);
});

test('two channels at once, through a function and a macro', async () => {
  const [a, b] = [small(8, 8), small(16, 16)];
  await expect(`#define MAP iChannel1
vec3 get(sampler2D s, vec2 at) {
  vec3 v = textureLod(s, at, 0.0).rgb;
  return v;
}
void mainImage(out vec4 c, in vec2 p) {
  vec3 one = get(iChannel0, p / 8.0);
  vec3 two = get(MAP, p / 16.0);
  c = vec4(one - two, 1.0);
}`, { iChannel0: a, iChannel1: b }, 8, 'two', (x, y) => texel(b, x, y).slice(0, 3));
  assert.ok(r.shader!.skipped.some((s) => s.type === 'sampler2D' && s.line === 2));
});

test('textures that are declared and never read do not use up the units', async () => {
  const picture = small(8, 8);
  const unused = Array.from({ length: 70 }, (_, i) => `uniform sampler2D u_spare${i};`).join('\n');
  await expect(`precision highp float;\n${unused}
uniform sampler2D u_photo;
void main() {
  vec4 v = texture2D(u_photo, gl_FragCoord.xy / 8.0);
  gl_FragColor = v;
}`, { u_photo: picture }, 74, 'v', (x, y) => texel(picture, x, y));
});

test('WebGL1 texture2D, also with a picture WebGL1 may not repeat', async () => {
  const source = `precision highp float;
uniform sampler2D u_photo;
uniform vec2 u_resolution;
void main() {
  vec4 v = texture2D(u_photo, gl_FragCoord.xy / SIZE);
  vec4 far = texture2D(u_photo, gl_FragCoord.xy / SIZE + 3.0);
  gl_FragColor = v + far * 0.01;
}`;
  const even = small(8, 8);
  await expect(source.replaceAll('SIZE', '8.0'), { u_photo: even }, 5, 'v', (x, y) => texel(even, x, y));
  await expect(source.replaceAll('SIZE', '8.0'), { u_photo: even }, 6, 'far', (x, y) => texel(even, x, y));
  const odd = small(9, 7);
  const inside = (x: number, y: number) => texel(odd, Math.min(x, 8), Math.min(y, 6));
  await expect(source.replaceAll('SIZE', 'vec2(9.0, 7.0)'), { u_photo: odd }, 5, 'v', inside);
  await expect(source.replaceAll('SIZE', 'vec2(9.0, 7.0)'), { u_photo: odd }, 6, 'far', () => texel(odd, 8, 6)); // held at the edge
});

test('WebGL2 sampler2D under any name', async () => {
  const a = small(8, 8);
  await expect(`#version 300 es
precision highp float;
uniform highp sampler2D common;
out vec4 color;
void main() {
  vec4 v = texture(common, gl_FragCoord.xy / 8.0);
  color = v;
}`.replace(/common/g, 'art'), { art: a }, 6, 'v', (x, y) => texel(a, x, y));
});

test('the built-in pictures hold the final picture together at real sizes', async () => {
  await r.load(`void mainImage(out vec4 c, in vec2 p) {
  vec2 uv = p / iResolution.xy;
  vec4 blur = texture(iChannel0, uv * 7.0);
  for (int i = 0; i < 4; i++) blur += texture(iChannel1, uv + float(i) * 0.01, 1.0);
  c = blur / 5.0;
}`);
  for (const id of BUILT_IN) {
    r.pictures.set('iChannel0', builtIn(id));
    assert.equal(r.check(160, 90, CLOCK).same, true, id);
  }
});

test('iChannel is an ordinary name outside Shadertoy shaders', async () => {
  const shader = await r.load('precision highp float;\nvoid main() { float iChannel0 = 0.5; gl_FragColor = vec4(iChannel0); }');
  assert.deepEqual(shader.textures, []);
});

test('pictures: same every time, tile without a seam, and files are turned upright', () => {
  for (const id of BUILT_IN) {
    const p = builtIn(id);
    assert.equal(p.data.length, 256 * 256 * 4);
    assert.ok(new Set(p.data).size > 2, id);
  }
  // Stones are smooth inside, so a seam would show as a jump between the first and last column.
  const stones = builtIn('stones');
  let jump = 0;
  let inside = 0;
  for (let y = 0; y < 256; y++) {
    jump += Math.abs(texel(stones, 0, y)[0] - texel(stones, -1, y)[0]);
    inside += Math.abs(texel(stones, 100, y)[0] - texel(stones, 99, y)[0]);
  }
  assert.ok(jump < inside * 2.5, `${jump} against ${inside}`);
  assert.deepEqual([...upright(1, 2, [1, 2, 3, 4, 5, 6, 7, 8]).data], [5, 6, 7, 8, 1, 2, 3, 4]);
  assert.deepEqual([fitted(4000, 3000), fitted(300, 200), fitted(9000, 1)], [[1024, 768], [300, 200], [1024, 1]]);
  assert.deepEqual(['iChannel0', 'u_noiseTex', 'u_photo'].map(firstGuess), ['noise', 'noise', 'stones']);
});
