import { Unsupported } from './errors.ts';

export interface Token {
  kind: 'id' | 'num' | 'op';
  text: string;
  /** 1-based line in the pasted source. Macro bodies take the line that uses the macro. */
  line: number;
  /** Macros that must not expand here again. */
  hide?: ReadonlySet<string>;
}

interface Macro { params: string[] | null; body: Token[] }

const TOKEN = /\s*(?:([A-Za-z_]\w*)|(0[xX][\da-fA-F]+[uU]?|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[uUfF]?)|(<<=|>>=|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||\^\^|[-+*/%&|^]=|[-+*/%<>=!~&|^?:;,.(){}[\]#]))/y;

export function tokenize(text: string, line: number): Token[] {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  let end = text.length;
  while (end > 0 && /\s/.test(text[end - 1])) end--;
  while (TOKEN.lastIndex < end) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(text);
    if (!m) throw new Unsupported('syntax', line, text.slice(at).trim()[0]);
    tokens.push({ kind: m[1] ? 'id' : m[2] ? 'num' : 'op', text: m[1] ?? m[2] ?? m[3], line });
  }
  return tokens;
}

/** Blanks comments out, keeping every newline so that lines still match. */
export function stripComments(source: string): string {
  return source.replace(/\/\/(?:\\\r?\n|[^\n])*|\/\*[\s\S]*?(?:\*\/|$)/g, (c) => c.replace(/[^\n]+/g, ' '));
}

export interface Preprocessed { tokens: Token[]; version: 100 | 300 | null }

/** Runs the GLSL ES preprocessor: conditionals and macros, with every token keeping its source line. */
export function preprocess(source: string, defines: Record<string, string>, fallback: 100 | 300): Preprocessed {
  const lines = stripComments(source.replace(/\r\n?/g, '\n')).split('\n');
  const macros = new Map<string, Macro>();
  let version: 100 | 300 | null = null;
  const define = (name: string, value: string) => macros.set(name, { params: null, body: tokenize(value, 0) });
  for (const [name, value] of Object.entries(defines)) define(name, value);
  define('__VERSION__', String(fallback));

  const out: Token[] = [];
  let pending: Token[] = [];
  const flush = () => {
    for (const t of expand(pending, macros)) out.push(t);
    pending = [];
  };
  // One entry per open #if: whether this branch runs, and whether any branch has.
  const stack: { on: boolean; taken: boolean; outer: boolean }[] = [];
  const active = () => stack.every((s) => s.on);

  for (let i = 0; i < lines.length; i++) {
    const line = i + 1;
    let text = lines[i];
    while (text.endsWith('\\') && i + 1 < lines.length) text = text.slice(0, -1) + lines[++i];
    const directive = /^\s*#\s*(\w*)\s*(.*)$/.exec(text);
    if (!directive) {
      if (active()) for (const t of tokenize(text, line)) pending.push(t);
      continue;
    }
    flush();
    const [, name, rest] = directive;
    const test = (words: string) => evaluate(words, macros, line);
    if (name === 'if' || name === 'ifdef' || name === 'ifndef') {
      const outer = active();
      const on = outer && (name === 'if' ? test(rest) : macros.has(rest.trim()) === (name === 'ifdef'));
      stack.push({ on, taken: on, outer });
    } else if (name === 'elif' || name === 'else') {
      const top = stack.at(-1);
      if (!top) throw new Unsupported('syntax', line, `#${name}`);
      top.on = top.outer && !top.taken && (name === 'else' || test(rest));
      top.taken ||= top.on;
    } else if (name === 'endif') {
      if (!stack.pop()) throw new Unsupported('syntax', line, '#endif');
    } else if (!active() || name === '' || name === 'pragma') {
      // Nothing to do.
    } else if (name === 'define') {
      const m = /^([A-Za-z_]\w*)(\(([^)]*)\))?(.*)$/.exec(rest);
      if (!m) throw new Unsupported('syntax', line, '#define');
      if (/##/.test(m[4])) throw new Unsupported('directive', line, '##');
      const params = m[2] ? m[3].split(',').map((p) => p.trim()).filter(Boolean) : null;
      macros.set(m[1], { params, body: tokenize(m[4], line) });
    } else if (name === 'undef') {
      macros.delete(rest.trim());
    } else if (name === 'version') {
      const v = rest.trim();
      if (v === '300 es') version = 300;
      else if (v === '100') version = 100;
      else throw new Unsupported('version', line, v);
      define('__VERSION__', String(version));
    } else if (name === 'extension') {
      const [ext, behaviour = ''] = rest.split(':').map((w) => w.trim());
      const harmless = ext === 'GL_OES_standard_derivatives' || behaviour === 'disable' || behaviour === 'warn';
      if (!harmless) throw new Unsupported('extension', line, ext);
    } else {
      throw new Unsupported('directive', line, `#${name}`);
    }
  }
  flush();
  return { tokens: out, version };
}

function expand(input: Token[], macros: Map<string, Macro>): Token[] {
  const out: Token[] = [];
  const queue = input.slice().reverse();
  while (queue.length) {
    const t = queue.pop()!;
    if (t.kind === 'id' && t.text === '__LINE__') throw new Unsupported('directive', t.line, '__LINE__');
    const macro = t.kind === 'id' && !t.hide?.has(t.text) ? macros.get(t.text) : undefined;
    if (!macro || (macro.params && queue.at(-1)?.text !== '(')) {
      out.push(t);
      continue;
    }
    let body = macro.body;
    if (macro.params) {
      queue.pop();
      const args: Token[][] = [[]];
      for (let depth = 1; ;) {
        const a = queue.pop();
        if (!a) throw new Unsupported('syntax', t.line, t.text);
        if (a.text === '(' || a.text === '[') depth++;
        if (a.text === ')' || a.text === ']') depth--;
        if (depth === 0) break;
        if (a.text === ',' && depth === 1) args.push([]);
        else args.at(-1)!.push(a);
      }
      const { params } = macro;
      if (args.length !== params.length && !(params.length === 0 && args[0].length === 0 && args.length === 1)) {
        throw new Unsupported('syntax', t.line, t.text);
      }
      const ready = args.map((a) => expand(a, macros));
      body = body.flatMap((b) => {
        const n = b.kind === 'id' ? params.indexOf(b.text) : -1;
        return n < 0 ? [b] : ready[n];
      });
    }
    const hide = new Set([...(t.hide ?? []), t.text]);
    for (let i = body.length - 1; i >= 0; i--) {
      const b = body[i];
      queue.push({ ...b, line: t.line, hide: b.hide ? new Set([...b.hide, ...hide]) : hide });
    }
  }
  return out;
}

function evaluate(words: string, macros: Map<string, Macro>, line: number): boolean {
  const known = words.replace(/\bdefined\s*(?:\(\s*(\w+)\s*\)|(\w+))/g, (_, a, b) => (macros.has(a ?? b) ? '1' : '0'));
  const tokens = expand(tokenize(known, line), macros);
  let at = 0;
  const bad = () => new Unsupported('syntax', line, '#if');
  const LEVELS = [['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='], ['<<', '>>'], ['+', '-'], ['*', '/', '%']];
  const unary = (): number => {
    const t = tokens[at++];
    if (!t) throw bad();
    if (t.text === '!') return +!unary();
    if (t.text === '-') return -unary();
    if (t.text === '+') return unary();
    if (t.text === '~') return ~unary();
    if (t.text === '(') {
      const v = level(0);
      if (tokens[at++]?.text !== ')') throw bad();
      return v;
    }
    // An unknown name is an error in GLSL ES, not 0 as in C.
    if (t.kind !== 'num') throw bad();
    return parseInt(t.text);
  };
  const level = (n: number): number => {
    if (n === LEVELS.length) return unary();
    let a = level(n + 1);
    while (LEVELS[n].includes(tokens[at]?.text)) {
      const op = tokens[at++].text;
      const b = level(n + 1);
      a = {
        '||': () => +(!!a || !!b), '&&': () => +(!!a && !!b), '|': () => a | b, '^': () => a ^ b, '&': () => a & b,
        '==': () => +(a === b), '!=': () => +(a !== b), '<': () => +(a < b), '>': () => +(a > b),
        '<=': () => +(a <= b), '>=': () => +(a >= b), '<<': () => a << b, '>>': () => a >> b,
        '+': () => a + b, '-': () => a - b, '*': () => a * b, '/': () => Math.trunc(a / b), '%': () => a % b,
      }[op]!();
    }
    return a;
  };
  const value = level(0);
  if (at !== tokens.length) throw bad();
  return value !== 0;
}
