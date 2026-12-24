import { CompileError, ProbeError, Unsupported, type CompileMessage } from './errors.ts';
import { CHANNEL_UNIFORMS, instrument, SHADERTOY_UNIFORMS, usesChannels, type Instrumented, type Input } from './instrument.ts';
import { builtIn, firstGuess, type Picture } from './pictures.ts';

export type GL = WebGL2RenderingContext;
/** Makes a drawing context. Tests pass one that runs without a browser. */
export type MakeContext = (kind: 'webgl' | 'webgl2') => WebGLRenderingContext | WebGL2RenderingContext | null;

export interface Clock { time: number; delta: number; frame: number; mouse: [number, number, number, number]; date: [number, number, number, number] }
export type Values = Record<string, number[]>;

/** What one line did, for every pixel of a picture. Row 0 is the bottom, as in GL. */
export interface Capture {
  width: number;
  height: number;
  /** Four 32-bit slots a pixel: the exact bits the shader held. */
  bits: Uint32Array;
  /** Four slots a pixel: times the line ran, whether the asked-for run happened, whether the pixel was discarded, the type. */
  meta: Uint32Array;
}

export interface Check { same: boolean; worst: number; share: number }

/** Uniforms that common tools fill in by themselves, by name. Null means the page asks for a value. */
export function automatic(input: Input): 'time' | 'resolution' | 'mouse' | 'mouse01' | 'frame' | 'delta' | 'date' | 'rate' | null {
  const { name, type } = input;
  if (type === 'float' && /^(?:[iu]_?)?(?:Global)?time$/i.test(name)) return 'time';
  if (/^vec[23]$/.test(type) && /^(?:[iu]_?)?resolution$/i.test(name)) return 'resolution';
  if (type === 'vec2' && name === 'mouse') return 'mouse01';
  if (/^vec[24]$/.test(type) && /^[iu]_?mouse$/i.test(name)) return 'mouse';
  if (type === 'int' && /^(?:[iu]_?)?frame$/i.test(name)) return 'frame';
  if (type === 'float' && name === 'iTimeDelta') return 'delta';
  if (type === 'float' && name === 'iFrameRate') return 'rate';
  if (type === 'vec4' && name === 'iDate') return 'date';
  return null;
}

export class Renderer {
  gl: GL;
  gl1: WebGLRenderingContext | null = null;
  make: MakeContext;
  shader: Instrumented | null = null;
  source = '';
  derivatives = false;
  #probe: WebGLProgram | null = null;
  #plain: { gl: WebGLRenderingContext; program: WebGLProgram } | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  /** What each texture shows, by its name in the shader. */
  pictures = new Map<string, Picture>();
  /** One GL texture for each picture, in each of the two contexts. */
  #uploads = new Map<unknown, Map<Picture, WebGLTexture>>();
  #targets = new Map<string, { fbo: WebGLFramebuffer; textures: WebGLTexture[] }>();

  constructor(make: MakeContext) {
    this.make = make;
    const gl = make('webgl2') as GL | null;
    if (!gl) throw new Error('webgl2');
    this.gl = gl;
  }

  /** Compiles the shader as pasted, then with probes. Throws CompileError, Unsupported or ProbeError. */
  load(source: string): Promise<Instrumented> {
    // One at a time, so that a slow shader can't land on top of the one pasted after it.
    const turn = this.#queue.then(() => this.#load(source));
    this.#queue = turn.catch(() => {});
    return turn;
  }

  async #load(source: string): Promise<Instrumented> {
    this.unload();
    this.source = source;
    // Derivatives are an extension in ES 1.00, and #ifdef can ask whether it is there.
    const wantsOld = !/^\s*#\s*version\s+300\s+es/m.test(source) && /\bvoid\s+main\s*\(/.test(source);
    if (wantsOld && !this.gl1) {
      this.gl1 = this.make('webgl') as WebGLRenderingContext | null;
      this.derivatives = !!this.gl1?.getExtension('OES_standard_derivatives');
    }
    let shader: Instrumented | undefined;
    let refusal: unknown;
    try {
      shader = instrument(source, { derivatives: this.derivatives });
    } catch (e) {
      refusal = e;
    }
    // The compiler's own message is better than ours when the shader is simply wrong.
    const plainText = shader ? plain(source, shader) : null;
    if (shader && plainText) {
      const gl = shader.dialect === 'es1' ? this.gl1 : this.gl;
      if (!gl) throw new Error('webgl');
      this.#plain = { gl: gl as WebGLRenderingContext, program: await build(gl as GL, vertex(shader, shader.dialect === 'es1'), plainText) };
    } else {
      const unread = refusal instanceof Unsupported && !['syntax', 'no-main', 'outputs'].includes(refusal.code);
      const messages = unread ? [] : this.tryCompile(source, wantsOld);
      if (messages.length) throw new CompileError(messages);
      throw refusal;
    }
    try {
      this.#probe = await build(this.gl, vertex(shader, false), shader.code);
    } catch (e) {
      if (e instanceof CompileError) throw new ProbeError(e.message);
      throw e;
    }
    this.shader = shader;
    this.pictures = new Map(shader.textures.map((t) => [t.name, builtIn(firstGuess(t.name))]));
    return shader;
  }

  /** For a shader we couldn't read: does the real compiler refuse it too? */
  tryCompile(source: string, old: boolean): CompileMessage[] {
    const gl = (old ? this.gl1 : this.gl) as GL | null;
    if (!gl) return [];
    const toy = !/\bvoid\s+main\s*\(/.test(source) && /\bvoid\s+mainImage\s*\(/.test(source);
    if (!toy && !/\bvoid\s+main\s*\(/.test(source)) return [];
    const shader = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(shader, toy ? toyShell(source) : source);
    gl.compileShader(shader);
    const ok = gl.getShaderParameter(shader, gl.COMPILE_STATUS);
    const messages = ok ? [] : readLog(gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return messages;
  }

  unload() {
    if (this.#probe) this.gl.deleteProgram(this.#probe);
    if (this.#plain) this.#plain.gl.deleteProgram(this.#plain.program);
    this.#probe = this.#plain = this.shader = null;
  }

  /** Runs the whole shader and returns what `probe` held at its `hit`-th run. 0 is the last run. */
  capture(probe: number, hit: number, width: number, height: number, clock: Clock, values: Values = {}): Capture {
    const { gl, shader } = this;
    if (!shader || !this.#probe) throw new Error('nothing loaded');
    const target = this.#target(width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.#probe);
    setUniforms(gl, this.#probe, shader, width, height, clock, values);
    this.#bind(gl, this.#probe, shader, clock);
    gl.uniform1i(gl.getUniformLocation(this.#probe, `${shader.prefix}_line`), probe);
    gl.uniform1ui(gl.getUniformLocation(this.#probe, `${shader.prefix}_hit`), hit);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const bits = new Uint32Array(width * height * 4);
    const meta = new Uint32Array(width * height * 4);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, width, height, gl.RGBA_INTEGER, gl.UNSIGNED_INT, bits);
    gl.readBuffer(gl.COLOR_ATTACHMENT1);
    gl.readPixels(0, 0, width, height, gl.RGBA_INTEGER, gl.UNSIGNED_INT, meta);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { width, height, bits, meta };
  }

  /** The untouched shader, as the screen would show it: 8 bits a channel, alpha 0 where discarded or transparent. */
  original(width: number, height: number, clock: Clock, values: Values = {}): Uint8Array {
    if (!this.#plain || !this.shader) throw new Error('nothing loaded');
    const { gl, program } = this.#plain;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    setUniforms(gl as GL, program, this.shader, width, height, clock, values);
    this.#bind(gl as GL, program, this.shader, clock);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(texture);
    return pixels;
  }

  /** Compares the final picture with probes in against the untouched shader. */
  check(width: number, height: number, clock: Clock, values: Values = {}): Check {
    const want = this.original(width, height, clock, values);
    const got = this.capture(0, 0, width, height, clock, values);
    const floats = new Float32Array(got.bits.buffer);
    let worst = 0;
    let wrong = 0;
    for (let p = 0; p < width * height; p++) {
      let off = 0;
      for (let c = 0; c < 4; c++) {
        const v = got.meta[p * 4 + 2] ? 0 : floats[p * 4 + c];
        // What NaN turns into on screen is up to the GPU, so there is nothing to compare.
        if (Number.isNaN(v)) continue;
        const missing = !got.meta[p * 4 + 2] && c >= size(this.shader!.probes[0].type);
        const shown = missing ? want[p * 4 + c] : Math.min(1, Math.max(0, v)) * 255;
        off = Math.max(off, Math.abs(shown - want[p * 4 + c]));
      }
      worst = Math.max(worst, off);
      if (off > 2) wrong++;
    }
    const share = wrong / (width * height);
    return { same: share <= 0.005, worst, share };
  }

  /** Puts each picture on its own unit and points the shader at it. */
  #bind(gl: GL, program: WebGLProgram, shader: Instrumented, clock: Clock) {
    const { textures, prefix } = shader;
    if (!textures.length) return;
    const sizes = new Float32Array(12);
    let unit = 0;
    for (const { name } of textures) {
      const picture = this.pictures.get(name)!;
      const channel = shader.dialect === 'shadertoy' ? /^iChannel(\d)$/.exec(name) : null;
      if (channel) sizes.set([picture.width, picture.height, 1], Number(channel[1]) * 3);
      const where = gl.getUniformLocation(program, name) ?? gl.getUniformLocation(program, `${prefix}_u_${name}`);
      // There are few units, 16 on many devices. A texture that is declared and never read takes none.
      if (!where) continue;
      gl.activeTexture(gl.TEXTURE0 + unit);
      this.#upload(gl, picture, shader.dialect === 'es1');
      gl.uniform1i(where, unit++);
    }
    // Everything else here works on the first unit.
    gl.activeTexture(gl.TEXTURE0);
    const resolution = gl.getUniformLocation(program, 'iChannelResolution[0]');
    if (resolution) gl.uniform3fv(resolution, sizes);
    const time = gl.getUniformLocation(program, 'iChannelTime[0]');
    if (time) gl.uniform1fv(time, new Float32Array(4).fill(clock.time));
  }

  #upload(gl: GL, picture: Picture, old: boolean) {
    let mine = this.#uploads.get(gl);
    if (!mine) this.#uploads.set(gl, mine = new Map());
    const even = [picture.width, picture.height].every((n) => (n & (n - 1)) === 0);
    let texture = mine.get(picture);
    if (!texture) {
      // Pictures come and go as people try files. Nothing refers to the old ones any more.
      for (const [other, gone] of mine) {
        if (![...this.pictures.values()].includes(other)) { gl.deleteTexture(gone); mine.delete(other); }
      }
      texture = gl.createTexture()!;
      mine.set(picture, texture);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, picture.width, picture.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, picture.data);
      if (even || 'drawBuffers' in gl) gl.generateMipmap(gl.TEXTURE_2D);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, texture);
    }
    // WebGL1 can only repeat and shrink pictures whose sides are powers of two. A shader written for it
    // has to look the same here, also in the WebGL2 context that takes it apart.
    const free = !old || even;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, free ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, free ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  }

  #target(width: number, height: number) {
    const key = `${width}x${height}`;
    const found = this.#targets.get(key);
    if (found) return found;
    const { gl } = this;
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const textures = [gl.RGBA32UI, gl.RGBA16UI].map((format, i) => {
      const texture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, width, height);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0);
      return texture;
    });
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer');
    const made = { fbo, textures };
    this.#targets.set(key, made);
    return made;
  }
}

export function size(type: string): number {
  return Number(/\d$/.exec(type)?.[0] ?? 1);
}

/** `#line 1` keeps the compiler's line numbers on the pasted code. */
function toyShell(source: string): string {
  return `#version 300 es
precision highp float;
precision highp int;
${SHADERTOY_UNIFORMS}${usesChannels(source) ? CHANNEL_UNIFORMS : ''}out vec4 xr_final;
#line 1
${source.replace(/^(\s*)#\s*version[^\n]*/, '$1')}
void main() {
  vec4 c = vec4(0.0, 0.0, 0.0, 1.0);
  mainImage(c, gl_FragCoord.xy);
  xr_final = c;
}
`;
}

function plain(source: string, shader: Instrumented): string {
  return shader.dialect === 'shadertoy' ? toyShell(source) : source;
}

/** One triangle over the whole picture, with each input set to 0..1 across it. */
function vertex(shader: Instrumented, old: boolean): string {
  const lines: string[] = [];
  const sets: string[] = [];
  for (const v of shader.varyings) {
    lines.push(`${old ? 'varying' : 'out'} vec2 ${v.name};`);
    sets.push(`${v.name} = p * 0.5 + 0.5;`);
  }
  const head = old ? '' : '#version 300 es\n';
  const attribute = old ? 'attribute float n;' : '';
  // WebGL1 has no gl_VertexID, so the corner number comes from a buffer.
  const n = old ? 'n' : 'float(gl_VertexID)';
  return `${head}precision highp float;
${attribute}
${lines.join('\n')}
void main() {
  vec2 p = vec2(${n} == 1.0 ? 3.0 : -1.0, ${n} == 2.0 ? 3.0 : -1.0);
  ${sets.join(' ')}
  gl_Position = vec4(p, 0.0, 1.0);
}
`;
}

async function build(gl: GL, vs: string, fs: string): Promise<WebGLProgram> {
  const program = gl.createProgram()!;
  const shaders = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([kind, text]) => {
    const shader = gl.createShader(kind as number)!;
    gl.shaderSource(shader, text as string);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  gl.bindAttribLocation(program, 0, 'n');
  gl.linkProgram(program);
  // Asking for the result blocks, so wait until the driver says it is ready where it can.
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  while (parallel && !gl.isContextLost() && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {
    await new Promise((resolve) => setTimeout(resolve, 8));
  }
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getShaderParameter(shaders[1], gl.COMPILE_STATUS)
      ? gl.getShaderInfoLog(shaders[0]) || gl.getProgramInfoLog(program) : gl.getShaderInfoLog(shaders[1]);
    gl.deleteProgram(program);
    for (const s of shaders) gl.deleteShader(s);
    throw new CompileError(readLog(log));
  }
  for (const s of shaders) gl.deleteShader(s);
  if (!('drawBuffers' in gl)) corners(gl as unknown as WebGLRenderingContext);
  return program;
}

function corners(gl: WebGLRenderingContext) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 1, 2]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 1, gl.FLOAT, false, 0, 0);
}

export function readLog(log: string | null): CompileMessage[] {
  const found = [...(log ?? '').matchAll(/^ERROR:\s*\d+:(\d+):\s*(.*)$/gm)].map((m) => ({ line: Number(m[1]), text: m[2].trim() }));
  return found.length ? found : [{ line: 0, text: (log ?? '').replaceAll('\0', '').trim() || 'The GPU driver gave no reason.' }];
}

function setUniforms(gl: GL, program: WebGLProgram, shader: Instrumented, width: number, height: number, clock: Clock, values: Values) {
  for (const input of shader.uniforms) {
    const where = gl.getUniformLocation(program, input.name)
      ?? gl.getUniformLocation(program, `${shader.prefix}_u_${input.name}`);
    if (!where) continue;
    const n = size(input.type);
    const v = {
      time: () => [clock.time], delta: () => [clock.delta], frame: () => [clock.frame], date: () => clock.date,
      rate: () => [clock.delta ? 1 / clock.delta : 60], resolution: () => [width, height, 1].slice(0, n),
      // The pointer is kept as 0..1, so that it means the same place in a small and a large picture.
      mouse: () => clock.mouse.map((m, i) => m * (i % 2 ? height : width)).slice(0, n),
      mouse01: () => clock.mouse.slice(0, 2),
      own: () => Array.from({ length: n }, (_, i) => values[input.name]?.[i] ?? 0),
    }[automatic(input) ?? 'own']();
    if (/^(?:float|vec)/.test(input.type)) (gl as any)[`uniform${n}fv`](where, v);
    else if (/^u/.test(input.type)) (gl as any)[`uniform${n}uiv`](where, v);
    else (gl as any)[`uniform${n}iv`](where, v);
  }
}
