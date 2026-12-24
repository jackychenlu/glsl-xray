// Is the picture beside a line really what the shader held there? For the examples, a second shader is
// made by plain text insertion, with none of this project's parsing, and compared pixel by pixel.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXAMPLES } from '../src/examples.ts';
import { CHANNEL_UNIFORMS, SHADERTOY_UNIFORMS } from '../src/instrument.ts';
import { builtIn, type BuiltIn } from '../src/pictures.ts';
import type { Capture } from '../src/render.ts';
import { CLOCK, makeContext, renderer } from './gpu.ts';

const W = 48;
const H = 27;
const VALUES = { zoom: [0.2], glow: [0.5] };
const ours = renderer();
const gl = makeContext('webgl2');

const WIDEN = `vec4 T_ = vec4(0.0); int N_ = 0; uniform int K_;
vec4 w_(float v) { return vec4(v, 0, 0, 0); } vec4 w_(vec2 v) { return vec4(v, 0, 0); }
vec4 w_(vec3 v) { return vec4(v, 0); } vec4 w_(vec4 v) { return v; }
vec4 w_(int v) { return vec4(v, 0, 0, 0); } vec4 w_(bool v) { return vec4(v, 0, 0, 0); }
`;
const NOTE = (v: string) => `N_++; if (K_ == 0 || N_ == K_) T_ = w_(${v});`;

/** The line with a note about its value stuck on, or null when the line has no plain value. */
function annotate(line: string, note: (v: string) => string): { label: string; text: string } | null {
  const code = line.replace(/\/\/.*/, '');
  let m = /^\s*(?:float|int|bool|vec[234]) (\w+) = [^;]*;\s*$/.exec(code);
  if (m) return { label: m[1], text: `${code} ${note(m[1])}` };
  m = /^\s*([\w.]+) [-+*/]?= [^;]*;\s*$/.exec(code);
  if (m) return { label: m[1], text: `${code} ${note(m[1])}` };
  m = /^\s*(?:}\s*)?if \((.*)\) (?:\{|break;|discard;|return \w+;)\s*$/.exec(code);
  if (m) return { label: 'if', text: `{ ${note(m[1])} } ${code}` };
  m = /^\s*return ([^;]*);\s*$/.exec(code);
  if (m) return { label: 'return', text: `${note(m[1])} ${code}` };
  return null;
}

/** Turns any of the three dialects into ES 3.00 with text replacement only. */
function shell(source: string, finish: string): string {
  const toy = source.includes('void mainImage(');
  const body = source.replace(/#version.*/, '').replace(/\bvarying\b/g, 'in')
    .replace(/void main\(\)/, 'void user_()').replace(/gl_FragColor/g, 'color').replace(/^out vec4 color;/m, '');
  return `#version 300 es
precision highp float; precision highp int;
layout(location = 0) out vec4 T_out; vec4 color;
${WIDEN}${toy ? SHADERTOY_UNIFORMS + CHANNEL_UNIFORMS : ''}
${body}
void main() { ${toy ? 'mainImage(color, gl_FragCoord.xy)' : 'user_()'}; ${finish} }`;
}

const extension = gl.getExtension('EXT_color_buffer_float');
const texture = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, texture);
gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, W, H);
const fbo = gl.createFramebuffer();

const PICTURES: Record<string, BuiltIn> = { iChannel0: 'noise', iChannel1: 'stones' };
Object.values(PICTURES).forEach((id, unit) => {
  const p = builtIn(id);
  gl.activeTexture(gl.TEXTURE1 + unit);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, p.width, p.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, p.data);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
});
gl.activeTexture(gl.TEXTURE0);

function draw(fragment: string, hit: number): Float32Array {
  const program = gl.createProgram()!;
  const vertex = `#version 300 es
out vec2 vUv; void main() { vec2 p = vec2(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1); vUv = p * 0.5 + 0.5; gl_Position = vec4(p, 0, 1); }`;
  for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    assert.ok(gl.getShaderParameter(shader, gl.COMPILE_STATUS), `${gl.getShaderInfoLog(shader)}\n${text}`);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  assert.ok(gl.getProgramParameter(program, gl.LINK_STATUS), String(gl.getProgramInfoLog(program)));
  gl.useProgram(program);
  const at = (name: string) => gl.getUniformLocation(program, name);
  for (const name of ['iTime', 'u_time', 'time']) gl.uniform1f(at(name), CLOCK.time);
  gl.uniform2f(at('u_resolution'), W, H);
  gl.uniform3f(at('iResolution'), W, H, 1);
  gl.uniform4f(at('iMouse'), CLOCK.mouse[0] * W, CLOCK.mouse[1] * H, 0, 0);
  gl.uniform1f(at('zoom'), VALUES.zoom[0]);
  gl.uniform1f(at('glow'), VALUES.glow[0]);
  gl.uniform1i(at('K_'), hit);
  Object.keys(PICTURES).forEach((name, unit) => gl.uniform1i(at(name), 1 + unit));
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.viewport(0, 0, W, H);
  gl.clearColor(-777, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const pixels = new Float32Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, pixels);
  gl.deleteProgram(program);
  return pixels;
}

function decode(c: Capture, i: number, channel: number): number {
  const group = c.meta[i + 3] >> 3;
  return group === 1 ? new Float32Array(c.bits.buffer, (i + channel) * 4, 1)[0] : c.bits[i + channel] | 0;
}

/** Same number, allowing for the last few bits that a compiler may round another way. */
const close = (a: number, b: number) => (Number.isNaN(a) && Number.isNaN(b)) || a === b || Math.abs(a - b) <= 2e-5 * Math.max(1, Math.abs(a), Math.abs(b));

test('the checking context can hold float pixels', () => assert.ok(extension));

for (const example of EXAMPLES) {
  test(`every line of "${example.id}" shows what it held`, async () => {
    const shader = await ours.load(example.source);
    for (const name of ours.pictures.keys()) ours.pictures.set(name, builtIn(PICTURES[name]));
    const lines = example.source.split('\n');
    const covered = new Set<number>();
    let entry = 0;
    let depth = 0;
    for (let n = 0; n < lines.length; n++) {
      if (/^void main/.test(lines[n])) entry = 1;
      const depthBefore = depth;
      depth += (lines[n].match(/{/g)?.length ?? 0) - (lines[n].match(/}/g)?.length ?? 0);
      if (depthBefore === 0) continue;
      const marked = annotate(lines[n], NOTE);
      if (!marked || shader.skipped.some((k) => k.line === n + 1)) continue;
      const probe = shader.probes.find((p) => p.line === n + 1 && p.label === marked.label);
      assert.ok(probe, `line ${n + 1} has no probe for ${marked.label}`);
      covered.add(probe.id);
      const put = (text: string) => lines.map((l, i) => (i === n ? text : l)).join('\n');

      for (const hit of [0, 1, 2, 5]) {
        const want = draw(shell(put(marked.text), 'T_out = N_ == 0 || (K_ > 0 && N_ < K_) ? vec4(-555) : T_;'), hit);
        const got = ours.capture(probe.id, hit, W, H, CLOCK, VALUES);
        for (let i = 0; i < want.length; i += 4) {
          // Discarded: this way of checking lost the pixel, the next one below covers it.
          if (want[i] === -777) { assert.equal(got.meta[i + 2], 1); continue; }
          assert.equal(got.meta[i + 1], want[i] === -555 ? 0 : 1, `line ${n + 1}, run ${hit}: reached`);
          if (want[i] === -555) continue;
          for (let c = 0; c < 4; c++) {
            assert.ok(close(decode(got, i, c), want[i + c]), `line ${n + 1} run ${hit} pixel ${i / 4}.${c}: ${decode(got, i, c)} but ${want[i + c]}`);
          }
        }
      }

      // The strictest version for lines straight in main: a shader that really stops there.
      if (entry && depthBefore === 1) {
        const stop = annotate(lines[n], (v) => `{ T_out = w_(${v}); if (true) return; }`)!;
        const cut = shell(put(stop.text), '');
        const want = draw(cut, 0);
        const got = ours.capture(probe.id, 0, W, H, CLOCK, VALUES);
        for (let i = 0; i < want.length; i += 4) {
          assert.equal(got.meta[i + 1], want[i] === -777 ? 0 : 1, `line ${n + 1} cut short: reached`);
          if (want[i] === -777) continue;
          for (let c = 0; c < 4; c++) assert.ok(close(decode(got, i, c), want[i + c]), `line ${n + 1} cut short, pixel ${i / 4}`);
        }
      }
    }
    // Everything that isn't checked here is one of these, which semantics.test.ts covers by hand.
    const left = shader.probes.filter((p) => !covered.has(p.id) && !['final', 'param', 'global', 'loop'].includes(p.kind));
    assert.deepEqual(left.map((p) => `${example.id}:${p.label}`).filter((l) => !['tiles:c', 'tiles:s', 'march:return', 'mandelbrot:return', 'flower:p'].includes(l)), []);
  });

  test(`probes leave the picture of "${example.id}" alone`, async () => {
    await ours.load(example.source);
    for (const time of [0, 1.25, 60]) {
      const check = ours.check(160, 90, { ...CLOCK, time }, VALUES);
      assert.equal(check.share, 0, `t=${time}: off by ${check.worst} of 255`);
    }
  });
}
