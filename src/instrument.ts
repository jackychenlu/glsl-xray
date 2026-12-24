import { Unsupported } from './errors.ts';
import { preprocess, type Token } from './lex.ts';

export type Dialect = 'shadertoy' | 'es1' | 'es3';

export interface Probe {
  id: number;
  /** Line in the pasted source. */
  line: number;
  /** What is shown, as written in the source: `col`, `p.xz`, `return`, `if`. */
  label: string;
  type: string;
  kind: 'value' | 'return' | 'condition' | 'param' | 'loop' | 'global' | 'final';
  /** Goes straight to the screen, so it is drawn as the screen would, never rescaled. */
  screen: boolean;
}

export interface Input { name: string; type: string; line: number }
/** A line with a value that has no single picture: a matrix, an array or a struct. */
export interface Skipped { line: number; label: string; type: string }

export interface Instrumented {
  dialect: Dialect;
  code: string;
  prefix: string;
  probes: Probe[];
  skipped: Skipped[];
  uniforms: Input[];
  varyings: Input[];
  /** Every flat picture the shader reads: `iChannel0`, or a sampler2D of its own. */
  textures: Input[];
  /** True when a `discard` was turned into an early exit, so what ran before it can still be shown. */
  discards: boolean;
}

export const MAX_PROBES = 500;

export const SHADERTOY_UNIFORMS = `uniform vec3 iResolution;
uniform float iTime;
uniform float iTimeDelta;
uniform float iFrameRate;
uniform int iFrame;
uniform vec4 iMouse;
uniform vec4 iDate;
`;

/** Declared only when a shader names one, so that others can use these words as they like. */
export const CHANNEL_UNIFORMS = `uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;
uniform vec3 iChannelResolution[4];
uniform float iChannelTime[4];
`;
export const usesChannels = (source: string) => /\biChannel(?:[0-3]|Time|Resolution)\b/.test(source);

interface Type { base: string; dims: number }
type Scope = Map<string, { type: Type } | { struct: Map<string, Type> }>;

interface Node {
  kind: 'name' | 'number' | 'paren' | 'member' | 'index' | 'call' | 'unary' | 'binary' | 'choice' | 'assign' | 'comma';
  from: number;
  to: number;
  op?: string;
  kids: Node[];
}

const QUALIFIERS = new Set(['const', 'in', 'out', 'inout', 'uniform', 'varying', 'attribute', 'highp', 'mediump', 'lowp',
  'flat', 'smooth', 'centroid', 'invariant']);
const VALUE_TYPE = /^(?:float|int|uint|bool|[iub]?vec[234])$/;
const BUILTIN_TYPE = /^(?:void|float|int|uint|bool|[iub]?vec[234]|mat[234](?:x[234])?|[iu]?sampler\w+)$/;
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '<<=', '>>=', '&=', '^=', '|=']);
const BINARY: Record<string, number> = {
  '||': 1, '^^': 2, '&&': 3, '|': 4, '^': 5, '&': 6, '==': 7, '!=': 7, '<': 8, '>': 8, '<=': 8, '>=': 8,
  '<<': 9, '>>': 9, '+': 10, '-': 10, '*': 11, '/': 11, '%': 11,
};
/** Words that ES 1.00 lets you use as names and ES 3.00 doesn't. */
const NEW_WORDS = new Set(('layout centroid flat smooth case uint uvec2 uvec3 uvec4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 '
  + 'mat4x2 mat4x3 mat4x4 sampler3D samplerCubeShadow sampler2DShadow sampler2DArray sampler2DArrayShadow isampler2D '
  + 'isampler3D isamplerCube isampler2DArray usampler2D usampler3D usamplerCube usampler2DArray coherent restrict readonly '
  + 'writeonly resource atomic_uint noperspective patch sample subroutine common partition active filter').split(' '));
const NEW_FUNCTIONS = new Set(('sinh cosh tanh asinh acosh atanh trunc round roundEven modf isnan isinf floatBitsToInt '
  + 'floatBitsToUint intBitsToFloat uintBitsToFloat packSnorm2x16 unpackSnorm2x16 packUnorm2x16 unpackUnorm2x16 '
  + 'packHalf2x16 unpackHalf2x16 outerProduct transpose determinant inverse textureSize texture textureProj textureLod '
  + 'textureOffset texelFetch texelFetchOffset textureGrad dFdx dFdy fwidth').split(' '));
const OLD_FUNCTIONS = new Set(('radians degrees sin cos tan asin acos atan pow exp log exp2 log2 sqrt inversesqrt abs sign '
  + 'floor ceil fract mod min max clamp mix step smoothstep length distance dot cross normalize faceforward reflect refract '
  + 'matrixCompMult lessThan lessThanEqual greaterThan greaterThanEqual equal notEqual any all not texture2D texture2DProj '
  + 'texture2DLod texture2DProjLod textureCube textureCubeLod').split(' '));

/** Which kind of shader this is. Plain GLSL without a #version line is ES 1.00, as the language says. */
export function detectDialect(tokens: Token[], version: 100 | 300 | null): Dialect {
  let depth = 0;
  let toy = 0;
  for (let i = 0; i < tokens.length; i++) {
    const { text } = tokens[i];
    if (text === '{' || text === '(') depth++;
    else if (text === '}' || text === ')') depth--;
    else if (depth === 0 && tokens[i - 1]?.text === 'void' && tokens[i + 1]?.text === '(') {
      if (text === 'main') return version === 300 ? 'es3' : 'es1';
      if (text === 'mainImage') toy = tokens[i].line;
    }
  }
  if (toy) return 'shadertoy';
  throw new Unsupported('no-main', tokens.at(-1)?.line ?? 1);
}

export function instrument(source: string, options: { derivatives?: boolean } = {}): Instrumented {
  const first = preprocess(source, defines(options.derivatives), 100);
  const dialect = detectDialect(first.tokens, first.version);
  // The dialect decides __VERSION__, which decides which code is there at all.
  const { tokens } = dialect === 'es1' ? first : preprocess(source, defines(false), 300);
  return new Instrumenter(tokens, dialect).run();
}

function defines(derivatives = false): Record<string, string> {
  return { GL_ES: '1', GL_FRAGMENT_PRECISION_HIGH: '1', ...(derivatives ? { GL_OES_standard_derivatives: '1' } : {}) };
}

class Instrumenter {
  at = 0;
  tokens: Token[];
  dialect: Dialect;
  x: string;
  scopes: Scope[] = [new Map()];
  /** For each function name, the argument positions that can be written to. */
  writes = new Map<string, Set<number>>([['modf', new Set([1])]]);
  renames = new Map<string, string>();
  probes: Probe[] = [];
  skipped: Skipped[] = [];
  uniforms: Input[] = [];
  varyings: Input[] = [];
  textures: Input[] = [];
  channels = false;
  output: { name: string; type: string } | null = null;
  globals: string[] = [];
  returns: { text: string; type: Type } | null = null;
  helperDiscard = false;
  discards = false;
  entry: string;

  constructor(tokens: Token[], dialect: Dialect) {
    this.tokens = tokens;
    this.dialect = dialect;
    this.entry = dialect === 'shadertoy' ? 'mainImage' : 'main';
    const names = new Set(tokens.map((t) => t.text));
    let x = 'xr';
    for (let n = 1; [...names].some((name) => name.startsWith(`${x}_`)); n++) x = `xr${n}`;
    this.x = x;
    this.renames.set('main', `${x}_main`);
    this.scan();
  }

  /** A first look for what has to be known before the first function is written out. */
  scan() {
    let depth = 0;
    let current = '';
    for (let i = 0; i < this.tokens.length; i++) {
      const { text, line, kind } = this.tokens[i];
      if (depth === 0 && kind === 'id' && this.tokens[i + 1]?.text === '(' && this.tokens[i - 1]?.kind === 'id') {
        current = text;
        if (this.dialect === 'es1') {
          if (OLD_FUNCTIONS.has(text)) throw new Unsupported('overload', line, text);
          if (NEW_FUNCTIONS.has(text)) this.renames.set(text, `${this.x}_u_${text}`);
        }
      }
      if (text === '{') depth++;
      if (text === '}') depth--;
      if (text === 'discard') {
        this.discards = true;
        if (current !== this.entry) this.helperDiscard = true;
      }
      if (this.dialect === 'es1' && NEW_WORDS.has(text)) this.renames.set(text, `${this.x}_u_${text}`);
      if (this.dialect === 'shadertoy' && usesChannels(text)) {
        this.channels = true;
        if (/\d$/.test(text) && !this.textures.some((t) => t.name === text)) this.textures.push({ name: text, type: 'sampler2D', line });
      }
      if (/^gl_(?:PointCoord|FragDepthEXT|FragData|MaxDrawBuffers)$/.test(text)) throw new Unsupported('builtin', line, text);
    }
    if (this.dialect === 'es1') {
      this.renames.set('texture2D', 'texture');
      this.renames.set('texture2DProj', 'textureProj');
      this.renames.set('gl_FragColor', `${this.x}_col`);
      this.output = { name: 'gl_FragColor', type: 'vec4' };
      this.scopes[0].set('gl_FragColor', { type: { base: 'vec4', dims: 0 } });
    }
    this.scopes[0].set('gl_FragDepth', { type: { base: 'float', dims: 0 } });
  }

  run(): Instrumented {
    const { x } = this;
    if (this.dialect === 'shadertoy') {
      for (const m of SHADERTOY_UNIFORMS.matchAll(/uniform (\w+) (\w+);/g)) {
        this.uniforms.push({ type: m[1], name: m[2], line: 0 });
        this.scopes[0].set(m[2], { type: { base: m[1], dims: 0 } });
      }
      if (this.channels) {
        for (const m of CHANNEL_UNIFORMS.matchAll(/uniform (\w+) (\w+)(\[4\])?;/g)) {
          this.scopes[0].set(m[2], { type: { base: m[1], dims: m[3] ? 1 : 0 } });
        }
      }
    }
    const body: string[] = [];
    while (this.at < this.tokens.length) body.push(this.topLevel());
    if (this.probes.length > MAX_PROBES) throw new Unsupported('too-long', 1, String(this.probes.length));

    let result = '';
    let call = `${x}_main();`;
    if (this.dialect === 'shadertoy') {
      result = `${x}_col`;
      call = `mainImage(${x}_col, gl_FragCoord.xy);`;
    } else if (this.output) {
      result = this.write(this.output.name);
    } else {
      throw new Unsupported('outputs', 1, '0');
    }
    this.probes.unshift({ id: 0, line: 0, label: '', type: this.output?.type ?? 'vec4', kind: 'final', screen: true });

    const code = `#version 300 es
${this.helpers()}${this.dialect === 'shadertoy' ? `precision highp float;\nprecision highp int;\n${SHADERTOY_UNIFORMS}${this.channels ? CHANNEL_UNIFORMS : ''}` : ''}
${body.join('\n')}
void main() {
  ${x}_v = uvec4(0u); ${x}_n = 0u; ${x}_got = 0u; ${x}_dead = false;
  ${this.globals.join('\n  ')}
  ${call}
  if (!${x}_dead) ${x}_c(0, ${result});
  ${x}_out0 = ${x}_v;
  ${x}_out1 = uvec4(min(${x}_n, 65535u), ${x}_got, ${x}_dead ? 1u : 0u, ${x}_t);
}
`;
    return {
      dialect: this.dialect, code, prefix: x, probes: this.probes, skipped: this.skipped, uniforms: this.uniforms,
      varyings: this.varyings, textures: this.textures, discards: this.discards,
    };
  }

  /** The recorder. Everything says highp, so that no default precision leaks into the pasted code. */
  helpers(): string {
    const { x } = this;
    const kinds: [string, number, (v: string) => string][] = [
      ['float', 1, (v) => `floatBitsToUint(${v})`],
      ['int', 2, (v) => `uint(${v})`],
      ['uint', 3, (v) => v],
      ['bool', 4, (v) => `uint(${v})`],
    ];
    const vec: Record<string, string> = { float: 'vec', int: 'ivec', uint: 'uvec', bool: 'bvec' };
    let code = `layout(location = 0) out highp uvec4 ${x}_out0;
layout(location = 1) out highp uvec4 ${x}_out1;
uniform highp int ${x}_line;
uniform highp uint ${x}_hit;
highp uvec4 ${x}_v;
highp uint ${x}_n;
highp uint ${x}_got;
highp uint ${x}_t;
bool ${x}_dead;
`;
    for (const [type, group, bits] of kinds) {
      for (let size = 1; size <= 4; size++) {
        const name = size === 1 ? type : vec[type] + size;
        const parts = [...'xyzw'].map((c, i) => (i >= size ? '0u' : bits(size === 1 ? 'v' : `v.${c}`)));
        code += `void ${x}_c(highp int id, ${type === 'bool' ? '' : 'highp '}${name} v) { `
          + `if (${x}_line == id && !${x}_dead) { ${x}_n++; if (${x}_hit == 0u || ${x}_n == ${x}_hit) { `
          + `${x}_v = uvec4(${parts.join(', ')}); ${x}_got = 1u; ${x}_t = ${group * 8 + size}u; } } }\n`;
      }
    }
    code += `bool ${x}_b(highp int id, bool v) { ${x}_c(id, v); return v; }\n`;
    code += `highp int ${x}_i(highp int id, highp int v) { ${x}_c(id, v); return v; }\n`;
    code += `highp uint ${x}_i(highp int id, highp uint v) { ${x}_c(id, v); return v; }\n`;
    if (this.dialect !== 'es3') code += `highp vec4 ${x}_col = vec4(0.0, 0.0, 0.0, ${this.dialect === 'es1' ? '0.0' : '1.0'});\n`;
    return code;
  }

  // Tokens

  get text() { return this.tokens[this.at]?.text; }
  get line() { return (this.tokens[this.at] ?? this.tokens.at(-1))?.line ?? 1; }
  is(text: string) { return this.text === text; }
  take(text: string) { if (!this.is(text)) return false; this.at++; return true; }
  need(text: string) { if (!this.take(text)) throw this.bad(); }
  bad() { return new Unsupported('syntax', this.line, this.text ?? ''); }
  name() {
    const t = this.tokens[this.at];
    if (t?.kind !== 'id') throw this.bad();
    this.at++;
    return t.text;
  }
  write(name: string) { return this.renames.get(name) ?? name; }
  emit(from: number, to: number) { return this.tokens.slice(from, to).map((t) => this.write(t.text)).join(' '); }
  source(from: number, to: number) { return this.tokens.slice(from, to).map((t) => t.text).join(''); }

  // Names and types

  find(name: string) {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const found = this.scopes[i].get(name);
      if (found) return found;
    }
  }
  isType(name: string | undefined): boolean {
    if (!name) return false;
    const found = this.find(name);
    return BUILTIN_TYPE.test(name) || (!!found && 'struct' in found);
  }
  /** Does a declaration start here, rather than an expression such as `vec3(1.0)`? */
  startsDeclaration(): boolean {
    if (QUALIFIERS.has(this.text) || this.is('struct') || this.is('layout')) return true;
    if (!this.isType(this.text)) return false;
    let i = this.at + 1;
    if (this.tokens[i]?.text === '[') {
      while (i < this.tokens.length && this.tokens[i].text !== ']') i++;
      i++;
    }
    return this.tokens[i]?.kind === 'id';
  }
  declare(name: string, type: Type) { this.scopes.at(-1)!.set(name, { type }); }
  scoped<T>(work: () => T): T {
    this.scopes.push(new Map());
    try { return work(); } finally { this.scopes.pop(); }
  }

  /** `[3]` or `[]`, any number of times. */
  dims(): number {
    let n = 0;
    while (this.take('[')) {
      if (!this.is(']')) this.expression();
      this.need(']');
      n++;
    }
    return n;
  }

  /** A type name with an optional struct body. */
  typeName(): Type {
    if (this.take('struct')) {
      const name = this.is('{') ? `struct@${this.at}` : this.name();
      const members = new Map<string, Type>();
      this.need('{');
      while (!this.take('}')) {
        while (QUALIFIERS.has(this.text)) this.at++;
        const type = this.typeName();
        do {
          const member = this.name();
          members.set(member, { base: type.base, dims: type.dims + this.dims() });
        } while (this.take(','));
        this.need(';');
      }
      this.scopes.at(-1)!.set(name, { struct: members });
      return { base: name, dims: 0 };
    }
    if (!this.isType(this.text)) throw this.bad();
    return { base: this.name(), dims: this.dims() };
  }

  /** Records a value to look at, and returns the code that does it. Empty when it has no picture. */
  probe(line: number, label: string, type: Type | null, kind: Probe['kind'], code: string, screen = false): string {
    if (!type) return '';
    if (type.dims || !VALUE_TYPE.test(type.base)) {
      const shown = type.base.startsWith('struct@') ? 'struct' : type.base;
      this.skipped.push({ line, label, type: shown + '[]'.repeat(type.dims) });
      return '';
    }
    return `${this.x}_c(${this.id(line, label, type.base, kind, screen)}, ${code});`;
  }
  id(line: number, label: string, type: string, kind: Probe['kind'], screen = false): number {
    const id = this.probes.length + 1;
    this.probes.push({ id, line, label, type, kind, screen });
    return id;
  }

  // Outside functions

  topLevel(): string {
    const from = this.at;
    if (this.take(';')) return '';
    if (this.take('precision')) {
      while (!this.take(';')) this.at++;
      return this.emit(from, this.at);
    }
    const line = this.line;
    const qualifiers: string[] = [];
    while (QUALIFIERS.has(this.text) || this.is('layout')) {
      if (this.take('layout')) {
        while (!this.take(')')) this.at++;
      } else {
        qualifiers.push(this.name());
      }
    }
    if (this.is(';')) { this.at++; return ''; }
    const has = (q: string) => qualifiers.includes(q);
    if (has('invariant') && this.tokens[this.at + 1]?.text === ';') { this.at += 2; return ''; }
    if (has('uniform') && this.tokens[this.at + 1]?.text === '{') throw new Unsupported('uniform-block', line, this.text);

    const typeFrom = this.at;
    const type = this.typeName();
    const typeTo = this.at;
    if (this.take(';')) return this.emit(from, this.at);
    if (this.tokens[this.at + 1]?.text === '(') {
      const precision = qualifiers.filter((q) => /p$/.test(q)).join(' ');
      return this.func(`${precision} ${this.emit(typeFrom, typeTo)}`, type);
    }

    const parts: string[] = [];
    const precision = qualifiers.filter((q) => /^(?:highp|mediump|lowp)$/.test(q)).join(' ');
    let declared = this.emit(typeFrom, typeTo);
    do {
      const nameLine = this.line;
      const nameFrom = this.at;
      const name = this.name();
      const full = { base: type.base, dims: type.dims + this.dims() };
      const named = `${declared} ${this.emit(nameFrom, this.at)}`;
      // A struct body is written once, with the first name.
      if (this.tokens[typeFrom].text === 'struct') declared = this.write(type.base);
      this.declare(name, full);
      const input = { name, type: full.base, line: nameLine };
      if (has('uniform')) {
        if (/sampler/.test(full.base)) {
          if (full.dims || full.base !== 'sampler2D') throw new Unsupported('texture', nameLine, `${full.base}${'[]'.repeat(full.dims)} ${name}`);
          this.textures.push(input);
          parts.push(`uniform ${precision} ${named};`);
          continue;
        }
        if (full.dims || !VALUE_TYPE.test(full.base)) throw new Unsupported('uniform-type', nameLine, `${full.base}${'[]'.repeat(full.dims)} ${name}`);
        this.uniforms.push(input);
        parts.push(`uniform ${precision} ${named};`);
      } else if (has('in') || has('varying')) {
        if (full.dims || full.base !== 'vec2' || !/uv|tex|coord/i.test(name)) throw new Unsupported('input', nameLine, `${full.base} ${name}`);
        this.varyings.push(input);
        parts.push(`${has('flat') ? 'flat ' : ''}in ${precision} ${named};`);
      } else if (has('out')) {
        if (this.output) throw new Unsupported('outputs', nameLine, '2');
        if (full.dims || !/^(?:float|vec[234])$/.test(full.base)) throw new Unsupported('output-type', nameLine, `${full.base} ${name}`);
        this.output = { name, type: full.base };
        parts.push(`${precision} ${named};`);
        continue;
      } else {
        let value = '';
        const known = this.is('=');
        if (this.take('=')) {
          const e = this.assignment();
          value = this.emit(e.from, e.to);
        }
        // ES 1.00 allows a global to start from a uniform. ES 3.00 doesn't, so that moves to the top of main.
        if (known && !has('const') && this.dialect === 'es1' && !full.dims) {
          parts.push(`${precision} ${named};`);
          this.globals.push(`${this.write(name)} = ${value};`);
        } else {
          parts.push(`${has('const') ? 'const ' : ''}${precision} ${named}${known ? ` = ${value}` : ''};`);
        }
        if (!known) continue;
      }
      this.globals.push(this.probe(nameLine, name, full, 'global', this.write(name)));
    } while (this.take(','));
    this.need(';');
    return parts.join('\n');
  }

  func(returns: string, type: Type): string {
    const name = this.name();
    this.need('(');
    const params: { name: string; type: Type; line: number; read: boolean }[] = [];
    const from = this.at;
    if (this.is('void') && this.tokens[this.at + 1]?.text === ')') this.at++;
    while (!this.is(')')) {
      let read = true;
      let written = false;
      while (QUALIFIERS.has(this.text)) {
        const q = this.name();
        if (q === 'out') read = false;
        if (q === 'out' || q === 'inout') written = true;
      }
      const base = this.typeName();
      if (written) {
        if (!this.writes.has(name)) this.writes.set(name, new Set());
        this.writes.get(name)!.add(params.length);
      }
      const paramLine = this.line;
      const param = this.tokens[this.at].kind === 'id' ? this.name() : '';
      params.push({ name: param, type: { base: base.base, dims: base.dims + this.dims() }, line: paramLine, read });
      if (!this.take(',') && !this.is(')')) throw this.bad();
    }
    const list = this.emit(from, this.at);
    this.need(')');
    const head = `${returns} ${this.write(name)}(${list})`;
    if (this.take(';')) return `${head};`;

    return this.scoped(() => {
      const start: string[] = [];
      for (const p of params) {
        if (!p.name) continue;
        this.declare(p.name, p.type);
        if (!p.read && this.dialect === 'shadertoy' && name === this.entry) this.canvas = p.name;
        if (p.read) start.push(this.probe(p.line, p.name, p.type, 'param', this.write(p.name)));
      }
      this.returns = { text: returns, type };
      return `${head} ${this.block(start, name !== this.entry)}`;
    });
  }

  helper = false;
  /** The `out` parameter of mainImage. */
  canvas = '';

  /** `{ ... }`, with extra code at the top. Shares the caller's scope for function bodies, as GLSL does. */
  block(start: string[] = [], helper = this.helper): string {
    const before = this.helper;
    this.helper = helper;
    this.need('{');
    const out = [...start];
    while (!this.take('}')) {
      if (this.at >= this.tokens.length) throw this.bad();
      out.push(this.statement());
    }
    this.helper = before;
    return `{\n${out.filter(Boolean).join('\n')}\n}`;
  }

  // Statements

  /** The body of an if or a loop. Always gets braces, so that a probe can follow a lone statement. */
  body(start: string[] = []): string {
    return this.scoped(() => (this.is('{') ? this.block(start) : `{\n${[...start, this.statement()].filter(Boolean).join('\n')}\n}`));
  }

  loopBody(start: string[] = []): string {
    // A helper that discarded can't leave its caller's loop by itself.
    return this.body(this.helperDiscard ? [`if (${this.x}_dead) break;`, ...start] : start);
  }

  condition(kind: string, line: number, wrap: 'b' | 'i' = 'b'): string {
    this.need('(');
    if (this.startsDeclaration()) throw this.bad();
    const e = this.expression();
    this.need(')');
    const id = this.id(line, kind, wrap === 'b' ? 'bool' : 'int', 'condition');
    return `(${this.x}_${wrap}(${id}, ${this.emit(e.from, e.to)}))`;
  }

  statement(): string {
    const line = this.line;
    const from = this.at;
    if (this.is('{')) return this.scoped(() => this.block());
    if (this.take(';')) return ';';
    if (this.take('if')) {
      let code = `if ${this.condition('if', line)} ${this.body()}`;
      if (this.take('else')) code += ` else ${this.is('if') ? this.elseIf() : this.body()}`;
      return code;
    }
    if (this.take('for')) return this.scoped(() => this.forLoop());
    if (this.take('while')) return this.scoped(() => `while ${this.condition('while', line)} ${this.loopBody()}`);
    if (this.take('do')) {
      const body = this.loopBody();
      const whileLine = this.line;
      this.need('while');
      const code = `do ${body} while ${this.condition('while', whileLine)};`;
      this.need(';');
      return code;
    }
    if (this.take('switch')) {
      const head = this.condition('switch', line, 'i');
      return this.scoped(() => `switch ${head} ${this.block()}`);
    }
    if (this.take('case')) {
      const e = this.expression();
      this.need(':');
      return `case ${this.emit(e.from, e.to)}:`;
    }
    if (this.is('default') && this.tokens[this.at + 1]?.text === ':') { this.at += 2; return 'default:'; }
    if (this.take('break') || this.take('continue')) { this.need(';'); return this.emit(from, this.at); }
    if (this.take('discard')) { this.need(';'); return this.discard(); }
    if (this.take('return')) return this.returnValue(line);
    if (this.take('precision')) {
      while (!this.take(';')) this.at++;
      return this.emit(from, this.at);
    }
    if (this.startsDeclaration()) {
      const probes = this.declaration();
      return `${this.emit(from, this.at)}\n${probes.map((p) => p()).join(' ')}`;
    }
    const e = this.expression();
    this.need(';');
    return `${this.emit(from, this.at)}\n${this.written(e).join(' ')}`;
  }

  elseIf(): string {
    // Braces keep each condition's own scope without changing what runs.
    return `{\n${this.statement()}\n}`;
  }

  forLoop(): string {
    const line = this.line;
    this.need('(');
    const from = this.at;
    const watch: { name: string; type: Type }[] = [];
    if (this.startsDeclaration()) {
      this.declaration((name, type) => watch.push({ name, type }));
    } else {
      if (!this.is(';')) {
        for (const t of this.targets(this.expression())) {
          const type = this.typeOf(t);
          if (type && t.kind === 'name') watch.push({ name: this.source(t.from, t.to), type });
        }
      }
      this.need(';');
    }
    if (!this.is(';')) {
      if (this.startsDeclaration()) throw this.bad();
      this.expression();
    }
    this.need(';');
    if (!this.is(')')) this.expression();
    const head = this.emit(from, this.at);
    this.need(')');
    const probes = watch.map((w) => this.probe(line, w.name, w.type, 'loop', this.write(w.name)));
    return `for (${head}) ${this.loopBody(probes)}`;
  }

  /** Parses a declaration through its `;` and returns a probe for each name that got a value. */
  declaration(each?: (name: string, type: Type) => void): (() => string)[] {
    while (QUALIFIERS.has(this.text)) this.at++;
    const type = this.typeName();
    const probes: (() => string)[] = [];
    while (!this.is(';')) {
      const line = this.line;
      const name = this.name();
      const full = { base: type.base, dims: type.dims + this.dims() };
      if (this.take('=')) {
        // The new name isn't visible in its own initial value.
        const e = this.assignment();
        if (each) each(name, full);
        else probes.push(...this.written(e).map((code) => () => code));
        this.declare(name, full);
        if (!each) {
          const code = this.probe(line, name, full, 'value', this.write(name));
          probes.push(() => code);
        }
      } else {
        this.declare(name, full);
      }
      if (!this.take(',') && !this.is(';')) throw this.bad();
    }
    this.need(';');
    return probes;
  }

  returnValue(line: number): string {
    if (this.take(';')) return 'return;';
    const e = this.expression();
    this.need(';');
    const value = this.emit(e.from, e.to);
    const code = this.probe(line, 'return', this.returns!.type, 'return', `${this.x}_r`);
    return code ? `{ ${this.returns!.text} ${this.x}_r = ${value}; ${code} return ${this.x}_r; }` : `return ${value};`;
  }

  /** Leaves the function instead of the shader, so that what was recorded before it still gets out. */
  discard(): string {
    const { x } = this;
    const back = this.helper && this.returns!.type.base !== 'void' ? `${this.returns!.text} ${x}_z; return ${x}_z;` : 'return;';
    return `{ ${x}_dead = true; ${back} }`;
  }

  // Expressions

  expression(): Node {
    const from = this.at;
    const kids = [this.assignment()];
    while (this.take(',')) kids.push(this.assignment());
    return kids.length === 1 ? kids[0] : { kind: 'comma', from, to: this.at, kids };
  }

  assignment(): Node {
    const from = this.at;
    const left = this.binary(1);
    if (this.take('?')) {
      const yes = this.expression();
      this.need(':');
      const no = this.assignment();
      return { kind: 'choice', from, to: this.at, kids: [left, yes, no] };
    }
    if (ASSIGN.has(this.text)) {
      const op = this.tokens[this.at++].text;
      const right = this.assignment();
      return { kind: 'assign', op, from, to: this.at, kids: [left, right] };
    }
    return left;
  }

  binary(level: number): Node {
    const from = this.at;
    let left = this.unary();
    for (let p = BINARY[this.text]; p >= level; p = BINARY[this.text]) {
      const op = this.tokens[this.at++].text;
      const right = this.binary(p + 1);
      left = { kind: 'binary', op, from, to: this.at, kids: [left, right] };
    }
    return left;
  }

  unary(): Node {
    const from = this.at;
    if (['+', '-', '!', '~', '++', '--'].includes(this.text)) {
      const op = this.tokens[this.at++].text;
      const kid = this.unary();
      return { kind: op.length === 2 ? 'assign' : 'unary', op, from, to: this.at, kids: [kid] };
    }
    let node: Node;
    if (this.take('(')) {
      const kid = this.expression();
      this.need(')');
      node = { kind: 'paren', from, to: this.at, kids: [kid] };
    } else {
      const t = this.tokens[this.at++];
      if (!t || t.kind === 'op') { this.at--; throw this.bad(); }
      node = { kind: t.kind === 'num' ? 'number' : 'name', from, to: this.at, kids: [] };
    }
    for (;;) {
      if (this.take('.')) {
        this.name();
        node = { kind: 'member', from, to: this.at, kids: [node] };
      } else if (this.take('[')) {
        const kids = [node];
        if (!this.is(']')) kids.push(this.expression());
        this.need(']');
        node = { kind: 'index', from, to: this.at, kids };
      } else if (this.take('(')) {
        const kids = [node];
        if (this.is('void') && this.tokens[this.at + 1]?.text === ')') this.at++;
        while (!this.is(')')) {
          kids.push(this.assignment());
          if (!this.take(',') && !this.is(')')) throw this.bad();
        }
        this.need(')');
        node = { kind: 'call', from, to: this.at, kids };
      } else if (this.is('++') || this.is('--')) {
        const op = this.tokens[this.at++].text;
        node = { kind: 'assign', op, from, to: this.at, kids: [node] };
      } else {
        return node;
      }
    }
  }

  /** Every place this expression certainly writes to, in reading order. */
  targets(node: Node, found: Node[] = []): Node[] {
    if (node.kind === 'choice' || (node.kind === 'binary' && (node.op === '&&' || node.op === '||'))) {
      return this.targets(node.kids[0], found);
    }
    if (node.kind === 'assign') found.push(node.kids[0]);
    if (node.kind === 'call') {
      const written = this.writes.get(this.source(node.kids[0].from, node.kids[0].to));
      node.kids.slice(1).forEach((arg, i) => { if (written?.has(i) && this.isPlace(arg)) found.push(arg); });
    }
    for (const kid of node.kids) this.targets(kid, found);
    return found;
  }

  isPlace(node: Node): boolean {
    return node.kind === 'name' || (['member', 'index', 'paren'].includes(node.kind) && this.isPlace(node.kids[0]));
  }

  /** Probes for everything a finished expression statement wrote. */
  written(e: Node): string[] {
    const targets = this.targets(e);
    const bases = new Set(targets.map((t) => this.tokens[t.from].text));
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of targets) {
      const label = this.source(t.from, t.to);
      if (seen.has(label) || !this.steady(t, bases)) continue;
      seen.add(label);
      let base = t;
      while (base.kids.length) base = base.kids[0];
      const name = this.source(base.from, base.to);
      const screen = name === (this.dialect === 'shadertoy' ? !this.helper && this.canvas : this.output?.name);
      out.push(this.probe(this.tokens[t.from].line, label, this.typeOf(t), 'value', this.emit(t.from, t.to), screen));
    }
    return out;
  }

  /** False when reading this place again could do something, or could read a different element. */
  steady(node: Node, changed: Set<string>): boolean {
    if (node.kind === 'index') {
      const index = node.kids[1];
      for (let i = index.from; i < index.to; i++) {
        const { text, kind } = this.tokens[i];
        if (text === '(' || text === '++' || text === '--' || ASSIGN.has(text) || (kind === 'id' && changed.has(text))) return false;
      }
    }
    return node.kids.length === 0 || this.steady(node.kids[0], changed);
  }

  typeOf(node: Node): Type | null {
    if (node.kind === 'paren') return this.typeOf(node.kids[0]);
    if (node.kind === 'name') {
      const found = this.find(this.tokens[node.from].text);
      return found && 'type' in found ? found.type : null;
    }
    if (node.kind !== 'member' && node.kind !== 'index') return null;
    const inner = this.typeOf(node.kids[0]);
    if (!inner) return null;
    if (node.kind === 'index') {
      if (inner.dims) return { base: inner.base, dims: inner.dims - 1 };
      const mat = /^mat(\d)(?:x(\d))?$/.exec(inner.base);
      if (mat) return { base: `vec${mat[2] ?? mat[1]}`, dims: 0 };
      return { base: scalar(inner.base), dims: 0 };
    }
    const field = this.tokens[node.to - 1].text;
    const found = this.find(inner.base);
    if (found && 'struct' in found) return found.struct.get(field) ?? null;
    if (!/vec\d$/.test(inner.base)) return null;
    return { base: field.length === 1 ? scalar(inner.base) : inner.base.slice(0, -1) + field.length, dims: 0 };
  }
}

function scalar(type: string): string {
  return ({ v: 'float', i: 'int', u: 'uint', b: 'bool' } as Record<string, string>)[type[0]];
}
