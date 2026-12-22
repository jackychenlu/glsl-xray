// The awkward parts of the language, with the right answers worked out in JavaScript.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { read } from '../src/colour.ts';
import { CLOCK, renderer } from './gpu.ts';

const r = renderer();
const SIZE = 6;
const HEAD = '#version 300 es\nprecision highp float; precision highp int; out vec4 color; void main() { int x = int(gl_FragCoord.x), y = int(gl_FragCoord.y);';

type Expect = (x: number, y: number) => number | boolean | (number | boolean)[] | null;

/** Checks the probe `label` on 1-based `line` at every pixel. null means the pixel never got there. */
async function expect(source: string, checks: [line: number, label: string, hit: number, want: Expect, runs?: (x: number, y: number) => number][]) {
  const shader = await r.load(source);
  assert.ok(r.check(SIZE, SIZE, CLOCK, {}).same, 'final picture');
  for (const [line, label, hit, want, runs] of checks) {
    const probe = shader.probes.find((p) => p.line === line && p.label === label);
    assert.ok(probe, `no probe ${label} on line ${line}: ${shader.probes.map((p) => `${p.line}:${p.label}`)}`);
    const capture = r.capture(probe.id, hit, SIZE, SIZE, CLOCK, {});
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const got = read(capture, x, SIZE - 1 - y);
        const w = want(x, y);
        const where = `${label} on line ${line}, run ${hit}, pixel ${x},${y}`;
        assert.equal(got.reached, w !== null, where);
        if (w !== null) assert.deepEqual(got.values, [w].flat(), where);
        if (runs) assert.equal(got.runs, runs(x, y), `${where}: runs`);
      }
    }
  }
}
/** The same for statements inside main, counting lines from 2 as the first of them. */
const inMain = (text: string, checks: Parameters<typeof expect>[1]) => expect(
  `${HEAD}\n${text}\ncolor = vec4(1.0); }`, checks.map(([line, ...rest]) => [line + 1, ...rest]));

test('a loop can be looked at run by run', () => inMain(`int s = 0;
for (int i = 0; i < x; i++) {
  if (i == 2) continue;
  s += i;
}`, [
  [3, 'i', 0, (x) => (x ? x - 1 : null), (x) => x],
  [3, 'i', 2, (x) => (x >= 2 ? 1 : null)],
  [4, 'if', 3, (x) => (x >= 3 ? true : null)],
  [5, 's', 3, (x) => (x >= 4 ? 4 : null), (x) => x - (x > 2 ? 1 : 0)],
  [5, 's', 0, (x) => [null, 0, 1, 1, 4, 8][x]],
]));

test('branches without braces, else if and early return', () => inMain(`int a = 0;
if (x < 2) a = 10;
else if (x < 4)
  a = 20;
else a = 30;
if (y == 0) return;
a += y;`, [
  [3, 'if', 0, (x) => x < 2],
  [3, 'a', 0, (x) => (x < 2 ? 10 : null)],
  [4, 'if', 0, (x) => (x < 2 ? null : x < 4)],
  [5, 'a', 0, (x) => (x >= 2 && x < 4 ? 20 : null)],
  [6, 'a', 0, (x) => (x >= 4 ? 30 : null)],
  [8, 'a', 0, (x, y) => (y ? (x < 2 ? 10 : x < 4 ? 20 : 30) + y : null)],
]));

test('switch falls through', () => inMain(`int a = 0;
switch (x) {
  case 0:
    a += 1;
  case 1:
    a += 10; break;
  default:
    a = 99;
}`, [
  [3, 'switch', 0, (x) => x],
  [5, 'a', 0, (x) => (x === 0 ? 1 : null)],
  [7, 'a', 0, (x) => (x === 0 ? 11 : x === 1 ? 10 : null)],
  [9, 'a', 0, (x) => (x > 1 ? 99 : null)],
]));

test('while and do while', () => inMain(`int a = x;
while (a > 2) {
  a -= 2;
}
do {
  a++;
}
while (a < 3);`, [
  [3, 'while', 1, (x) => x > 2, (x) => Math.max(0, Math.ceil((x - 2) / 2)) + 1],
  [4, 'a', 0, (x) => (x > 2 ? 2 - (x % 2) : null)],
  [7, 'a', 0, () => 3],
  [9, 'while', 0, () => false],
]));

test('names that hide other names', () => inMain(`int a = 1;
{
  int a = a + 5;
  a++;
}
for (int a = 7; a < 8; a++) { int b = a; }
a += 100;`, [
  [4, 'a', 0, () => 6], [5, 'a', 0, () => 7], [7, 'a', 0, () => 7], [7, 'b', 0, () => 7], [8, 'a', 0, () => 101],
]));

test('several writes on one line', () => inMain(`int a = 1, b = a + 1, c;
a = b = c = x;
a++, b -= 2; --c;
c = a++ + b;`, [
  [2, 'a', 0, () => 1], [2, 'b', 0, () => 2],
  [3, 'a', 0, (x) => x], [3, 'b', 0, (x) => x], [3, 'c', 0, (x) => x],
  [4, 'a', 0, (x) => x + 1], [4, 'b', 0, (x) => x - 2], [4, 'c', 0, (x) => x - 1],
  [5, 'c', 0, (x) => 2 * x - 1], [5, 'a', 0, (x) => x + 2],
]));

test('parts of vectors, arrays, structs and matrices', async () => {
  await expect(`#version 300 es
precision highp float; precision highp int; out vec4 color;
struct Ray { vec3 at; ivec2 id[2]; };
void main() { int x = int(gl_FragCoord.x);
Ray ray;
ray.at = vec3(1, 2, 3);
ray.at.zx *= 2.0;
ray.id[1] = ivec2(x, -x);
ray.id[x > 2 ? 1 : 0].y = 5;
float list[3];
list[1] = float(x);
mat2 m = mat2(1.0);
m[1] = vec2(4, 5);
m[0][1] = 9.0;
int i = 0;
list[i++] = 3.0;
uint u = 4000000000u;
bvec2 test = bvec2(x > 1, true);
color = vec4(1.0); }`, [
    [6, 'ray.at', 0, () => [1, 2, 3]], [7, 'ray.at.zx', 0, () => [6, 2]], [8, 'ray.id[1]', 0, (x) => [x, x ? -x : 0]],
    [9, 'ray.id[x>2?1:0].y', 0, () => 5], [11, 'list[1]', 0, (x) => x], [13, 'm[1]', 0, () => [4, 5]], [14, 'm[0][1]', 0, () => 9],
    [16, 'i', 0, () => 1], [17, 'u', 0, () => 4000000000], [18, 'test', 0, (x) => [x > 1, true]],
  ]);
  assert.deepEqual(r.shader!.skipped, [{ line: 12, label: 'm', type: 'mat2' }]);
  assert.ok(!r.shader!.probes.some((p) => p.label === 'list[i++]'), 'reading list[i++] again would change i');
});

test('functions: parameters, out, inout, return and overloads', () => expect(`#version 300 es
precision highp float; precision highp int; out vec4 color;
int twice(int n) { return n * 2; }
float twice(float n) { return n * 2.0; }
void both(int n, out int up, inout int down) {
  up = n + 1;
  down -= n;
}
void main() { int x = int(gl_FragCoord.x);
int u, d = 10;
both(x, u, d);
both(twice(3), u, d);
float f = twice(1.5);
color = vec4(1.0); }`, [
  [3, 'n', 0, () => 3], [3, 'return', 0, () => 6, () => 1], [4, 'return', 0, () => 3],
  [5, 'n', 1, (x) => x, () => 2], [5, 'down', 2, (x) => 10 - x],
  [6, 'up', 1, (x) => x + 1], [6, 'up', 2, () => 7],
  [11, 'u', 0, (x) => x + 1], [11, 'd', 0, (x) => 10 - x], [12, 'd', 0, (x) => 4 - x],
]));

test('what ran before a discard is kept, even from a helper inside an endless loop', () => expect(`#version 300 es
precision highp float; precision highp int; out vec4 color;
int step_(int n, int limit) {
  if (n > limit) discard;
  return n + 1;
}
void main() { int x = int(gl_FragCoord.x);
int n = 0;
while (true) {
  n = step_(n, x);
  if (n == 4) break;
}
int after = n;
color = vec4(1.0); }`, [
  [4, 'if', 0, (x) => x < 3, (x) => (x < 3 ? x + 2 : 4)],
  [10, 'n', 0, (x) => (x < 3 ? x + 1 : 4), (x) => (x < 3 ? x + 1 : 4)],
  [13, 'after', 0, (x) => (x < 3 ? null : 4)],
  [0, '', 0, (x) => (x < 3 ? null : [1, 1, 1, 1])],
]));

test('macros and #if', () => expect(`#version 300 es
precision highp float; precision highp int; out vec4 color;
#define ADD(a, b) ((a) + (b))
#define LOOP(n) for (int i = 0; i < n; i++)
#define SET(v) v = ADD(v, \\
  1)
#define DEEP 3
#if defined(DEEP) && (DEEP > 2 || 0)
#define LOG c += 5
#else
#define LOG c += 50
#endif
#ifndef GL_ES
broken
#endif
void main() { int x = int(gl_FragCoord.x);
int c = ADD(x, /* , */ ADD(1, 2));
LOOP(DEEP) SET(c);
LOG;
color = vec4(1.0); }`, [
  [17, 'c', 0, (x) => x + 3], [18, 'c', 2, (x) => x + 5, () => 3], [18, 'i', 0, () => 2], [19, 'c', 0, (x) => x + 11],
]));

test('ES 1.00: old names, new keywords as names, globals from uniforms', () => expect(`precision highp float;
uniform vec2 u_resolution;
float wide = u_resolution.x * 2.0;
float round(float sample) { return floor(sample + 0.5); }
void main() {
  float x = floor(gl_FragCoord.x);
  float patch = round(x + 0.6);
  gl_FragColor = vec4(wide / 100.0);
  gl_FragColor.a = 1.0;
}`, [
  [3, 'wide', 0, () => 12], [4, 'sample', 0, (x) => Math.fround(x + Math.fround(0.6))], [7, 'patch', 0, (x) => x + 1], [9, 'gl_FragColor.a', 0, () => 1],
]));

test('NaN and infinity arrive as they are, and names like ours are avoided', () => inMain(`float xr_v = float(x - x), xr1_line = 1.0;
float bad = xr_v / xr_v;
float big = xr1_line / xr_v;
int exact = 16777217;`, [
  [3, 'bad', 0, () => NaN], [4, 'big', 0, () => Infinity], [5, 'exact', 0, () => 16777217],
]));

test('a wrong picture is caught', async () => {
  await r.load(`void mainImage(out vec4 c, vec2 p) { c = vec4(p.x / iResolution.x, iTime, 0, 1); }`);
  assert.ok(r.check(32, 32, { ...CLOCK, time: 0.5 }).same);
  const original = r.original.bind(r);
  r.original = (w, h, clock, values) => original(w, h, { ...clock, time: 0.6 }, values);
  assert.equal(r.check(32, 32, { ...CLOCK, time: 0.5 }).same, false);
  r.original = original;
});

/** Writes the same random program in GLSL and in JavaScript. The JavaScript one notes what every line held. */
function invent(seed: number) {
  let state = seed;
  const rnd = (n: number) => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return (state >>> 16) % n; };
  const glsl: string[] = [HEAD, 'int a = x, b = y, c = 3;'];
  const js: string[] = ['let a = x, b = y, c = 3;'];
  const vars = ['a', 'b', 'c'];
  const value = (depth = 0): string => (depth > 1 || rnd(3) === 0 ? (rnd(3) ? vars[rnd(vars.length)] : String(rnd(9)))
    : `(${value(depth + 1)} ${'+-*'[rnd(3)]} ${value(depth + 1)})`);
  // Small numbers only, so that both languages stay exact.
  const test_ = () => `${value(1)} ${['<', '>', '==', '!='][rnd(4)]} ${value(1)}`;
  let loops = 0;
  const line = (g: string, j: string) => { glsl.push(g); js.push(j); };
  const lines: { line: number; label: string }[] = [];
  const note = (label: string) => { lines.push({ line: glsl.length + 2, label }); return glsl.length + 2; };
  const block = (depth: number, inLoop: boolean) => {
    for (let n = 2 + rnd(3); n > 0; n--) {
      const pick = depth > 2 ? 0 : rnd(6);
      const v = vars[rnd(3)];
      if (pick <= 2) {
        const e = value();
        const at = note(v);
        line(`${v} = ${e} % 1000;`, `${v} = ${e} % 1000; log(${at}, ${v});`);
      } else if (pick === 3) {
        const e = test_();
        const at = note('if');
        line(`if (${e}) {`, `if (log(${at}, ${e})) {`);
        block(depth + 1, inLoop);
        if (rnd(2)) { line('} else {', '} else {'); block(depth + 1, inLoop); }
        line('}', '}');
      } else if (pick === 4) {
        const i = `i${loops++}`;
        const at = note(i);
        const times = 1 + rnd(4);
        line(`for (int ${i} = 0; ${i} < ${times}; ${i}++) {`, `for (let ${i} = 0; ${i} < ${times}; ${i}++) { log(${at}, ${i});`);
        vars.push(i);
        block(depth + 1, true);
        vars.pop();
        line('}', '}');
      } else if (inLoop) {
        const e = test_();
        const at = note('if');
        const word = rnd(2) ? 'break' : 'continue';
        line(`if (${e}) ${word};`, `if (log(${at}, ${e})) ${word};`);
      }
    }
  };
  block(0, false);
  block(0, false);
  glsl.push('color = vec4(float(a % 200) / 255.0, 0.0, 0.0, 1.0); }');
  // Remainder of a negative number is undefined in GLSL ES, so both sides use one that isn't.
  const rem = (text: string) => text.replace(/ = (.*) % 1000;/, (_, e) => ` = rem(${e});`);
  const source = [`#version 300 es`, `precision highp float; precision highp int; out vec4 color; int rem(int v) { return v < 0 ? -((-v) % 1000) : v % 1000; } ${HEAD.split('\n')[1].replace(/^.*(void main)/, '$1')}`, ...glsl.slice(1)].map(rem).join('\n');
  const run = new Function('x', 'y', 'log', 'rem', js.map(rem).join('\n')) as (x: number, y: number, log: unknown, rem: unknown) => void;
  return { source: source.replace('float(a % 200)', 'float(abs(a) % 200)'), run, lines };
}

test('60 invented programs: every line, every run, against JavaScript', async () => {
  let compared = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const { source, run, lines } = invent(seed * 7919);
    const shader = await r.load(source);
    assert.ok(r.check(4, 4, CLOCK).same, `program ${seed}`);
    const logs = Array.from({ length: 16 }, (_, i) => {
      const log = new Map<number, (number | boolean)[]>();
      run(i % 4, i >> 2, (at: number, v: number | boolean) => { log.set(at, [...(log.get(at) ?? []), v]); return v; },
        (v: number) => (v < 0 ? -(-v % 1000) : v % 1000) | 0);
      return log;
    });
    for (const { line, label } of lines) {
      const probe = shader.probes.find((p) => p.line === line && p.label === label);
      assert.ok(probe, `program ${seed} line ${line} ${label}\n${source}`);
      const most = Math.max(...logs.map((l) => l.get(line)?.length ?? 0));
      for (let hit = 0; hit <= Math.min(most + 1, 12); hit++) {
        const capture = r.capture(probe.id, hit, 4, 4, CLOCK);
        for (let i = 0; i < 16; i++) {
          const seen = logs[i].get(line) ?? [];
          const want = hit === 0 ? seen.at(-1) : seen[hit - 1];
          const got = read(capture, i % 4, 3 - (i >> 2));
          assert.equal(got.runs, seen.length, `program ${seed} line ${line} runs\n${source}`);
          assert.deepEqual(got.values, want === undefined ? [] : [want], `program ${seed} line ${line} run ${hit}\n${source}`);
          compared++;
        }
      }
    }
  }
  assert.ok(compared > 20_000, String(compared));
});
