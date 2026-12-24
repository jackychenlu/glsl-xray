// What can't be shown has to be said, with the right line, and never half shown.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CompileError, Unsupported } from '../src/errors.ts';
import { fromShared, pack, toCode, toHash, unpack } from '../src/share.ts';
import { EXAMPLES } from '../src/examples.ts';
import { renderer } from './gpu.ts';

const r = renderer();
const TOY = 'void mainImage(out vec4 c, in vec2 p) {\n';
const ES3 = '#version 300 es\nprecision highp float;\n';
const ES1 = 'precision highp float;\n';

const REFUSED: [string, number, string][] = [
  [`${ES1}uniform samplerCube sky;\nvoid main() { gl_FragColor = textureCube(sky, vec3(1.0)); }`, 2, 'texture'],
  [`${ES3}uniform sampler2D maps[2];\nout vec4 c;\nvoid main() { c = texture(maps[0], vec2(0)); }`, 3, 'texture'],
  [`${ES1}uniform mat4 view;\nvoid main() { gl_FragColor = view[0]; }`, 2, 'uniform-type'],
  [`${ES1}uniform float list[3];\nvoid main() { gl_FragColor = vec4(list[0]); }`, 2, 'uniform-type'],
  [`${ES3}uniform Block { vec4 a; };\nout vec4 c;\nvoid main() { c = a; }`, 3, 'uniform-block'],
  [`${ES1}varying vec3 vNormal;\nvoid main() { gl_FragColor = vec4(vNormal, 1.0); }`, 2, 'input'],
  [`${ES3}layout(location=0) out vec4 a;\nlayout(location=1) out vec4 b;\nvoid main() { a = b = vec4(1); }`, 4, 'outputs'],
  [`${ES3}out ivec4 a;\nvoid main() { a = ivec4(1); }`, 3, 'output-type'],
  ['#version 330 core\nout vec4 c;\nvoid main() { c = vec4(1); }', 1, 'version'],
  [`#extension GL_EXT_frag_depth : enable\n${ES1}void main() { gl_FragColor = vec4(1.0); }`, 1, 'extension'],
  [`${ES1}void main() {\ngl_FragData[0] = vec4(1.0); }`, 3, 'builtin'],
  [`${ES1}void main() {\ngl_FragColor = vec4(gl_PointCoord, 0.0, 1.0); }`, 3, 'builtin'],
  [`${ES1}int mod(int a, int b) { return a - a / b * b; }\nvoid main() { gl_FragColor = vec4(mod(5, 2)); }`, 2, 'overload'],
  [`${TOY}c = vec4(__LINE__); }`, 2, 'directive'],
  ['float f() { return 1.0; }', 1, 'no-main'],
];

for (const [source, line, code] of REFUSED) {
  test(`refuses ${code} on line ${line}: ${source.split('\n')[line - 1].slice(0, 40)}`, async () => {
    await assert.rejects(r.load(source), (e) => {
      assert.ok(e instanceof Unsupported, String(e));
      assert.deepEqual([e.code, e.line], [code, line]);
      return true;
    });
    assert.equal(r.shader, null);
    assert.throws(() => r.capture(0, 0, 4, 4, { time: 0, delta: 0, frame: 0, mouse: [0, 0, 0, 0], date: [0, 0, 0, 0] }));
  });
}

test("a broken shader gets the compiler's own message, on the pasted line", async () => {
  for (const source of [
    `${TOY}float a = 1.0;\nc = vec4(b); }`,
    `${ES3}out vec4 c;\nvoid main() { c = vec4(b); }`,
    `${ES1}\nvoid main() {\ngl_FragColor = vec4(b); }`,
  ]) {
    const line = source.split('\n').findIndex((l) => l.includes('vec4(b)')) + 1;
    await assert.rejects(r.load(source), (e) => {
      assert.ok(e instanceof CompileError);
      assert.equal(e.messages[0].line, line);
      assert.match(e.messages[0].text, /'b'/);
      return true;
    });
  }
  await assert.rejects(r.load(`${TOY}c = vec4(1.0;\n}`), CompileError);
  await assert.rejects(r.load(`${TOY}c = @; }`), CompileError);
});

test('a refused shader leaves the next one working', async () => {
  await assert.rejects(r.load(REFUSED[0][0]));
  assert.ok((await r.load(EXAMPLES[0].source)).probes.length > 5);
});

test('two loads in a row end on the second', async () => {
  const [, second] = await Promise.all([r.load(EXAMPLES[1].source), r.load(EXAMPLES[2].source)]);
  assert.equal(r.shader, second);
  assert.equal(r.source, EXAMPLES[2].source);
});

test('share links bring every example back exactly', async () => {
  for (const { source } of [...EXAMPLES, { source: '// 中文註解 ✓\nvoid mainImage(out vec4 c, vec2 p) {}' }]) {
    assert.equal(await fromShared(await toHash(source)), source);
    assert.equal(await fromShared(`https://example.com/x/${await toHash(source)}\n`), source);
    assert.equal(await fromShared(await toCode(source)), source);
    assert.match(await pack(source), /^[\w-]+$/);
  }
  assert.equal(await fromShared(EXAMPLES[0].source), null);
});

test('a damaged link or one that unpacks to too much is refused', async () => {
  await assert.rejects(unpack('AAAA'));
  await assert.rejects(unpack((await pack(EXAMPLES[0].source)).slice(0, 40)));
  await assert.rejects(unpack(await pack('x'.repeat(5_000_000))), /too large/);
});
