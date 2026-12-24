// The finished page, run in jsdom with real WebGL underneath. This checks what it does, not how it looks.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import createGL from 'gl';
import { JSDOM } from 'jsdom';
import { EXAMPLES } from '../src/examples.ts';
import { toCode, toHash } from '../src/share.ts';

const html = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8');
const open: JSDOM[] = [];
after(() => { for (const dom of open) dom.window.close(); setTimeout(() => process.exit(), 200).unref(); });

interface Page { window: any; $: (id: string) => any; copied: string[]; pictures: Map<any, Uint8ClampedArray> }

async function page({ hash = '', language = 'en' } = {}): Promise<Page> {
  const copied: string[] = [];
  const pictures = new Map<any, Uint8ClampedArray>();
  const errors: unknown[] = [];
  const dom = new JSDOM(html, {
    url: `https://example.test/${hash}`, runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(window: any) {
      window.HTMLCanvasElement.prototype.getContext = function (this: any, kind: string) {
        if (kind !== '2d') return createGL(8, 8, {}, { contextType: kind } as never);
        return {
          createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
          putImageData: (image: any) => { pictures.set(this, image.data); }, clearRect: () => pictures.delete(this), drawImage() {},
          getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => [i < w * 4 ? 0 : 255, 0, i < w * 4 ? 255 : 0, 255][i % 4]) }),
        };
      };
      for (const name of ['CompressionStream', 'DecompressionStream', 'TextEncoder', 'TextDecoder', 'Blob', 'Uint8Array', 'Uint32Array', 'Float32Array', 'Int32Array', 'ArrayBuffer']) {
        window[name] = (globalThis as any)[name];
      }
      Object.defineProperty(window.navigator, 'language', { value: language });
      Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: async (t: string) => { copied.push(t); } } });
      window.addEventListener('error', (e: any) => errors.push(e.error ?? e.message));
    },
  });
  open.push(dom);
  const { window } = dom;
  const $ = (id: string): any => window.document.getElementById(id);
  const p = { window, $, copied, pictures };
  await until(() => $('code').children.length > 0 && (pictures.size > 1 || !$('alert').hidden), 'page start');
  assert.deepEqual(errors, []);
  return p;
}

async function until(done: () => boolean, what: string) {
  for (let i = 0; i < 400; i++) {
    if (done()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`timed out: ${what}`);
}

const rowOf = (p: Page, text: string) => [...p.$('code').querySelectorAll('button.ln')].find((b: any) => b.textContent.includes(text)) as any;
const press = (p: Page, node: any) => node.dispatchEvent(new p.window.MouseEvent('click', { bubbles: true }));
const choose = async (p: Page, id: string) => {
  const old = p.$('code').firstChild;
  p.$('example').value = id;
  p.$('example').dispatchEvent(new p.window.Event('change'));
  await until(() => p.$('code').firstChild !== old, id);
};
const type = async (p: Page, source: string) => {
  press(p, p.$('edit'));
  p.$('source').value = source;
  p.$('editor').dispatchEvent(new p.window.Event('submit', { cancelable: true }));
  await until(() => p.$('editor').hidden || !p.$('toast').hidden, 'run');
};

test('every example opens with a picture on each line that has a value', async () => {
  const p = await page();
  for (const e of EXAMPLES) {
    await choose(p, e.id);
    assert.ok(p.$('alert').hidden, `${e.id}: ${p.$('alert').textContent}`);
    const canvases = [...p.$('code').querySelectorAll('canvas')];
    await until(() => canvases.every((c) => p.pictures.has(c)), `${e.id} pictures`);
    assert.ok(canvases.length >= 8, e.id);
    assert.ok(rowOf(p, '').querySelector('small').textContent, 'numbers under the line');
  }
});

test('picking a line, a run and a pixel', async () => {
  const p = await page();
  await choose(p, 'clouds');
  const row = rowOf(p, 'sum += layer * size;');
  press(p, row);
  await until(() => p.$('say').textContent.includes('sum'), 'selected');
  assert.equal(row.getAttribute('aria-pressed'), 'true');
  assert.match(p.$('say').textContent, /sum float, Line 25 .*up to 5 runs a pixel/);
  assert.equal(p.$('runs').hidden, false);
  assert.equal(p.$('hit').max, '5');
  const before = p.pictures.get(p.$('big'))!.slice();
  p.$('hit').value = '1';
  p.$('hit').dispatchEvent(new p.window.Event('input'));
  await until(() => p.$('hitNow').textContent === '1 / 5', 'first run');
  assert.notDeepEqual(p.pictures.get(p.$('big')), before);

  p.$('big').setPointerCapture = () => {};
  p.$('big').getBoundingClientRect = () => ({ left: 0, top: 0, width: 480, height: 270 });
  p.$('big').dispatchEvent(new p.window.MouseEvent('pointerdown', { clientX: 10, clientY: 10 }));
  assert.match(p.$('pixel').textContent, /^This pixel: 0\.\d+ · ran 5 times$/);
});

test('one line with several values offers each of them', async () => {
  const p = await page();
  await choose(p, 'tiles');
  press(p, rowOf(p, 'float c = cos(a), s = sin(a);'));
  const names = [...p.$('names').children] as any[];
  assert.deepEqual(names.map((n) => n.textContent), ['c', 's']);
  press(p, names[0]);
  await until(() => /^c float/.test(p.$('say').textContent), 'c');
});

test('NaN is called out where it starts', async () => {
  const p = await page();
  await choose(p, 'broken');
  press(p, rowOf(p, 'float shade'));
  await until(() => /pixels are NaN or infinite/.test(p.$('say').textContent), 'NaN');
  const big = p.pictures.get(p.$('big'))!;
  const middle = (135 * 480 + 240) * 4;
  assert.deepEqual([...big.slice(middle, middle + 3)], [255, 0, 200]);
  press(p, rowOf(p, 'float rim'));
  await until(() => p.$('say').textContent.startsWith('rim'), 'rim');
  assert.doesNotMatch(p.$('say').textContent, /NaN/);
});

test('sliders for the values a shader asks for change the pictures', async () => {
  const p = await page();
  await choose(p, 'moon');
  assert.equal(p.$('values').hidden, false);
  const [range] = p.$('values').querySelectorAll('input[type=range]');
  await until(() => p.pictures.has(p.$('big')), 'first');
  const before = p.pictures.get(p.$('big'))!.slice();
  range.value = '1';
  range.dispatchEvent(new p.window.Event('input'));
  await until(() => p.pictures.get(p.$('big'))!.some((v: number, i: number) => v !== before[i]), 'brighter');
});

test('shaders with trouble show the reason and no pictures', async () => {
  const p = await page();
  await type(p, 'precision highp float;\nuniform samplerCube sky;\nvoid main() { gl_FragColor = textureCube(sky, vec3(1.0)); }');
  assert.match(p.$('alert').textContent, /can.t be taken apart.*Line 2: It reads “samplerCube sky”/);
  assert.equal(p.$('code').querySelectorAll('canvas').length, 0);
  assert.ok(p.$('code').querySelector('.wrong').textContent.includes('samplerCube'));
  await type(p, 'void mainImage(out vec4 c, in vec2 p) {\n  c = texture(iChannel0, vec3(1.0));\n}');
  assert.match(p.$('alert').textContent, /always a flat picture/);
  await type(p, 'void mainImage(out vec4 c, in vec2 p) {\n  c = vec4(nope);\n}');
  assert.match(p.$('alert').textContent, /doesn.t compile.*Line 2: 'nope'/);
  await type(p, 'precision highp float;\nout vec4 c;\nvoid main() { c = vec4(1); }');
  assert.match(p.$('alert').textContent, /#version 300 es/);
  await choose(p, 'plasma');
  assert.ok(p.$('alert').hidden);
});

test('code is shown as text, never as markup', async () => {
  const p = await page();
  await type(p, '// <img src=x onerror=alert(1)>\nvoid mainImage(out vec4 c, in vec2 p) { c = vec4(1); }');
  assert.equal(p.window.document.querySelector('img'), null);
  assert.ok(p.$('code').textContent.includes('<img'));
});

test('a shared link opens the same shader, and so does a pasted code', async () => {
  const p = await page();
  await choose(p, 'flower');
  press(p, p.$('share'));
  await until(() => p.copied.length > 0, 'copied');
  assert.equal(p.copied[0], `https://example.test/${await toHash(EXAMPLES[6].source)}`);
  const other = await page({ hash: new URL(p.copied[0]).hash });
  assert.ok(other.$('code').textContent.includes('PETALS'));
  await type(other, await toCode(EXAMPLES[8].source));
  assert.ok(other.$('code').textContent.includes('ramp(bands)'));
  await type(other, 'glsl-xray:AAAA');
  assert.match(other.$('toast').textContent, /damaged/);
});

test('pictures: pick a built-in one, use a file, and share only what can be shared', async () => {
  const p = await page();
  await choose(p, 'frost');
  const selects = () => [...p.$('pictures').querySelectorAll('select')] as any[];
  assert.deepEqual(selects().map((s) => s.value), ['noise', 'stones']);
  press(p, rowOf(p, 'vec3 behind'));
  await until(() => p.$('say').textContent.startsWith('behind'), 'behind');
  const before = p.pictures.get(p.$('big'))!.slice();
  selects()[1].value = 'uv';
  selects()[1].dispatchEvent(new p.window.Event('change'));
  await until(() => p.pictures.get(p.$('big'))!.some((v: number, i: number) => v !== before[i]), 'another picture');
  assert.ok(p.$('alert').hidden);

  // jsdom can't read picture files, so this one is handed over ready made: red, top row blue.
  p.window.createImageBitmap = async () => ({ width: 4, height: 4 });
  const file = p.$('pictures').querySelector('input[type=file]');
  Object.defineProperty(file, 'files', { value: [{ name: 'me.png' }] });
  file.dispatchEvent(new p.window.Event('change'));
  await until(() => /me\.png/.test(p.$('pictures').textContent), 'own picture');
  assert.match(p.$('pictures').textContent, /stays in this browser/);
  press(p, rowOf(p, 'vec2 grain'));
  await until(() => /^grain/.test(p.$('say').textContent) && /0\.5/.test(p.$('say').textContent), 'grain');

  press(p, p.$('share'));
  await until(() => p.copied.length > 0, 'copied');
  assert.match(p.copied[0], /&t=iChannel1\.uv$/);
  const other = await page({ hash: new URL(p.copied[0]).hash });
  assert.deepEqual([...other.$('pictures').querySelectorAll('select')].map((s: any) => s.value), ['noise', 'uv']);
  p.window.createImageBitmap = async () => { throw new Error('no'); };
  const again = p.$('pictures').querySelector('input[type=file]');
  Object.defineProperty(again, 'files', { value: [{ name: 'notes.txt' }] });
  again.dispatchEvent(new p.window.Event('change'));
  await until(() => /can.t be opened as a picture/.test(p.$('toast').textContent), 'bad file');
});

test('Chinese, and every label filled in', async () => {
  const p = await page({ language: 'zh-TW' });
  assert.equal(p.window.document.documentElement.lang, 'zh-Hant');
  assert.equal(p.$('edit').textContent, '編輯');
  press(p, p.$('lang'));
  assert.equal(p.$('edit').textContent, 'Edit');
  for (const node of p.window.document.querySelectorAll('[data-t]')) assert.ok(node.textContent && node.textContent !== 'undefined', node.dataset.t);
});

test('playing moves time, and moving the slider stops it', async () => {
  const p = await page();
  press(p, p.$('play'));
  await until(() => Number(p.$('now').textContent) > 0.1, 'time');
  p.$('time').value = '30';
  p.$('time').dispatchEvent(new p.window.Event('input'));
  assert.equal(p.$('now').textContent, '30.00');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(p.$('now').textContent, '30.00');
});
