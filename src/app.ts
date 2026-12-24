import { format, paint, read, summarize, type Summary, type View } from './colour.ts';
import { CompileError, ProbeError, Unsupported } from './errors.ts';
import { EXAMPLES } from './examples.ts';
import { WORDS, type Words } from './i18n.ts';
import type { Probe } from './instrument.ts';
import { stripComments } from './lex.ts';
import { BUILT_IN, builtIn, firstGuess, fitted, isBuiltIn, upright } from './pictures.ts';
import { automatic, Renderer, size, type Capture, type Clock, type Values } from './render.ts';
import { fromShared, sharedPictures, toCode, toHash } from './share.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const SMALL = [144, 81] as const;
const LARGE = [480, 270] as const;
const LOOP = 60;
const SAVED = 'glsl-xray';
/** Milliseconds of small pictures between two screen updates. */
const BUDGET = 10;

interface Row { line: number; probe: Probe; canvas: HTMLCanvasElement; note: HTMLElement; button: HTMLButtonElement; seen: boolean; drawn: number }

let words: Words = WORDS.en;
let language: 'en' | 'zh' = 'en';
let renderer: Renderer | null = null;
let source = EXAMPLES[0].source;
let example = EXAMPLES[0].id;
let problem: unknown = null;
/** Share of the final picture that taking the shader apart changed, or 0. */
let differs = 0;
let trusted = false;
let rows: Row[] = [];
let picked = 0;
let view: View = 'fit';
/** Which run to show, for each probe that isn't on its last one. */
let hits = new Map<number, number>();
let values: Values = {};
/** What each texture shows: a built-in picture by name, or `file:` and the name of the person's own. */
let chosen: Record<string, string> = {};
let playing = false;
let time = 0;
let frame = 0;
let delta = 1 / 60;
let mouse: [number, number] = [0.5, 0.5];
let pixel: [number, number] | null = null;
let last: Capture | null = null;
/** Goes up when anything that changes the pictures does. */
let version = 1;
let bigDrawn = 0;
let nextRow = 0;
let checkedAt = 0;
let loading = 0;
let toast: (() => string) | null = null;

const probes = () => renderer?.shader?.probes ?? [];
const showing = () => !!renderer?.shader && !problem && (trusted || !differs);
const dirty = () => { version++; };

function clock(): Clock {
  const now = new Date();
  const seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  return { time, delta, frame, mouse: [mouse[0], mouse[1], 0, 0], date: [now.getFullYear(), now.getMonth(), now.getDate(), seconds] };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
}

// Loading

function makeContext(kind: 'webgl' | 'webgl2') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  canvas.addEventListener('webglcontextlost', () => {
    renderer = null;
    problem = 'lost';
    refresh();
  });
  return canvas.getContext(kind, { antialias: false, depth: false, powerPreference: 'high-performance' }) as WebGL2RenderingContext | null;
}

async function load(text: string, from = '', pictures: Record<string, string> = {}) {
  const mine = ++loading;
  source = text;
  example = from;
  chosen = {};
  save(pictures);
  problem = null;
  differs = 0;
  trusted = false;
  picked = 0;
  hits = new Map();
  pixel = null;
  last = null;
  $('say').textContent = words.loading;
  try {
    renderer ??= new Renderer(makeContext);
    const shader = await renderer.load(text);
    if (mine !== loading) return;
    values = Object.fromEntries(shader.uniforms.filter((u) => !automatic(u)).map((u) => [
      u.name, Array.from({ length: size(u.type) }, () => (/^(?:float|vec)/.test(u.type) ? 0.5 : 1)),
    ]));
    const wanted = { ...EXAMPLES.find((x) => x.id === from)?.pictures, ...pictures };
    for (const { name } of shader.textures) {
      const id = Object.hasOwn(wanted, name) && isBuiltIn(wanted[name]) ? wanted[name] : firstGuess(name);
      chosen[name] = id;
      renderer.pictures.set(name, builtIn(id));
    }
    check();
  } catch (e) {
    if (mine !== loading) return;
    problem = e;
  }
  dirty();
  refresh();
}

/** Only the built-in ones. A file can't be saved or sent by its name. */
const named = () => Object.fromEntries(Object.entries(chosen).filter(([, id]) => isBuiltIn(id)));

function save(pictures = named()) {
  try { localStorage.setItem(SAVED, JSON.stringify({ source, example, pictures })); } catch { /* Private windows can refuse. */ }
}

async function usePicture(name: string, file: File) {
  const mine = loading;
  try {
    const bitmap = await createImageBitmap(file);
    const [w, h] = fitted(bitmap.width, bitmap.height);
    const canvas = el('canvas', { width: w, height: h });
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0, w, h);
    const picture = upright(w, h, context.getImageData(0, 0, w, h).data);
    if (mine !== loading || !renderer?.shader) return;
    renderer.pictures.set(name, picture);
    chosen[name] = `file:${file.name}`;
    toast = null;
  } catch {
    toast = () => words.badPicture;
    toastCode = '';
  }
  save();
  dirty();
  refresh();
}

function check() {
  if (!renderer?.shader) return;
  const result = renderer.check(160, 90, clock(), values);
  differs = result.same ? 0 : result.share;
  checkedAt = version;
}

// Drawing

function draw(canvas: HTMLCanvasElement, capture: Capture, summary: Summary, how: View) {
  const context = canvas.getContext('2d')!;
  const image = context.createImageData(capture.width, capture.height);
  paint(capture, summary, how, image.data);
  context.putImageData(image, 0, 0);
}

/** What goes to the screen is drawn as the screen would. */
const viewOf = (probe: Probe): View => (view === 'fit' && probe.screen ? 'raw' : view);

function capture(probe: Probe, [w, h]: readonly [number, number]): Capture {
  return renderer!.capture(probe.id, hits.get(probe.id) ?? 0, w, h, clock(), values);
}

function drawBig() {
  const probe = probes()[picked];
  last = capture(probe, LARGE);
  const how = viewOf(probe);
  const summary = summarize(last, how);
  draw($<HTMLCanvasElement>('big'), last, summary, how);
  bigDrawn = version;
  describe(probe, summary);
}

function drawRow(row: Row) {
  const small = capture(row.probe, SMALL);
  const how = viewOf(row.probe);
  const summary = summarize(small, how);
  draw(row.canvas, small, summary, how);
  row.drawn = version;
  const note = summary.reached === 0 ? (hits.get(row.probe.id) ? words.notThisRun : words.nobody) : numbers(summary);
  if (row.note.textContent !== note) row.note.textContent = note;
}

function numbers(s: Summary): string {
  if (s.broken && s.min > s.max) return words.broken(s.broken);
  if (s.type.startsWith('b')) return s.min === s.max ? words.range(String(!!s.min), String(!!s.min)) : words.range('false', 'true');
  return words.range(format(s.min), format(s.max));
}

function describe(probe: Probe, s: Summary) {
  const say = $('say');
  const parts: string[] = [];
  if (s.reached === 0) {
    parts.push(hits.get(probe.id) ? words.notThisRun : words.nobody);
  } else if (viewOf(probe) !== 'runs') {
    parts.push(numbers(s));
    if (s.scaled) parts.push(words.scaled);
  }
  if (s.maxRuns > 1) parts.push(words.most(s.maxRuns));
  if (s.reached > 0 && s.reached < 1) parts.push(words.reached(percent(s.reached)));
  if (s.broken && s.min <= s.max) parts.push(words.broken(s.broken));
  const title = probe.id === 0 ? el('b', {}, words.final) : el('b', {}, probe.label);
  say.replaceChildren(title, probe.id === 0 ? ' ' : ` ${s.type || probe.type}, ${words.line(probe.line)} `, el('span', { className: 'quiet' }, parts.join(language === 'zh' ? '，' : ', ')));

  const many = s.maxRuns > 1;
  $('runs').hidden = !many;
  if (many) {
    const slider = $<HTMLInputElement>('hit');
    const hit = hits.get(probe.id) ?? 0;
    slider.max = String(Math.max(s.maxRuns, hit));
    slider.value = hit ? String(hit) : slider.max;
    $('hitNow').textContent = hit ? `${hit} / ${slider.max}` : '';
    $('lastRun').setAttribute('aria-pressed', String(!hit));
  }
  readPixel();
}

function percent(share: number): string {
  const p = share * 100;
  return p < 1 ? '<1%' : p > 99 ? '>99%' : `${Math.round(p)}%`;
}

function readPixel() {
  const dot = $('dot');
  dot.hidden = !pixel || !showing();
  if (!pixel || !last || !showing()) {
    $('pixel').textContent = showing() ? words.tap : '';
    return;
  }
  const canvas = $('big');
  dot.style.left = `${canvas.offsetLeft + pixel[0] * canvas.offsetWidth}px`;
  dot.style.top = `${canvas.offsetTop + pixel[1] * canvas.offsetHeight}px`;
  const at = read(last, Math.min(last.width - 1, Math.floor(pixel[0] * last.width)), Math.min(last.height - 1, Math.floor(pixel[1] * last.height)));
  const parts: string[] = [];
  if (at.reached) parts.push(at.values.length > 1 ? `(${at.values.map(format).join(', ')})` : at.values.map(format).join());
  if (at.runs !== 1 && at.runs > 0) parts.push(words.ran(at.runs));
  if (at.runs === 0 && picked) parts.push(words.never);
  if (at.discarded) parts.push(words.thrown);
  $('pixel').textContent = `${words.here}: ${parts.join(' · ')}`;
}

let before = 0;
function tick(now: number) {
  requestAnimationFrame(tick);
  if (playing) {
    delta = Math.min(0.1, Math.max(0.001, (now - before) / 1000));
    time = (time + delta) % LOOP;
    frame++;
    $<HTMLInputElement>('time').value = String(time);
    $('now').textContent = time.toFixed(2);
    dirty();
  }
  before = now;
  if (!showing() || document.hidden) return;
  // While it plays, look again now and then: a picture can match at one moment and not at another.
  if (version - checkedAt > 120 || (!playing && checkedAt !== version)) {
    check();
    if (differs && !trusted) { refresh(); return; }
  }
  if (bigDrawn !== version) drawBig();
  const start = performance.now();
  for (let n = 0; n < rows.length && performance.now() - start < BUDGET; n++) {
    nextRow = (nextRow + 1) % rows.length;
    const row = rows[nextRow];
    if (row.seen && row.drawn !== version) drawRow(row);
  }
}

// The page

function highlight(line: string, clean: string): (Node | string)[] {
  // Comments were blanked out in `clean`, so what differs is a comment.
  const out: (Node | string)[] = [];
  const pattern = /(#\s*\w+|\b(?:const|in|out|inout|uniform|varying|precision|highp|mediump|lowp|if|else|for|while|do|switch|case|default|break|continue|return|discard|struct|void|float|int|uint|bool|true|false|[iub]?vec[234]|mat[234](?:x[234])?)\b)|(\b\d+\.?\d*(?:e[+-]?\d+)?\b|\.\d+)/g;
  let comment = clean.length;
  while (comment > 0 && clean[comment - 1] === ' ') comment--;
  if (line.trimEnd().length <= comment) comment = line.length;
  const code = line.slice(0, comment);
  let at = 0;
  for (const m of code.matchAll(pattern)) {
    out.push(code.slice(at, m.index), el('span', { className: m[1] ? 'k' : 'd' }, m[0]));
    at = m.index + m[0].length;
  }
  out.push(code.slice(at));
  if (comment < line.length) out.push(el('span', { className: 'c' }, line.slice(comment)));
  return out;
}

const watcher = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    const row = rows.find((r) => r.canvas === e.target);
    if (row) row.seen = e.isIntersecting;
  }
}, { rootMargin: '120px' }) : null;

function trouble(): { title: string; items: { line: number; text: string }[]; anyway?: boolean } | null {
  if (!problem) return differs && !trusted ? { title: words.differs(percent(differs)), items: [], anyway: true } : null;
  if (problem === 'lost') return { title: words.lost, items: [] };
  if (problem instanceof CompileError) {
    const items = problem.messages.slice(0, 8);
    const es3 = !/^\s*#\s*version/m.test(source) && /\bvoid\s+main\s*\(/.test(source) && /\bout\s+(?:\w+\s+)?vec4\b|\btexture\s*\(/.test(source);
    const cube = /\biChannel\d/.test(source) && items.some((i) => /no matching overloaded function/.test(i.text));
    const hint = es3 ? words.es3 : cube ? words.cube : '';
    return { title: words.compile, items: hint ? [{ line: 0, text: hint }, ...items] : items };
  }
  if (problem instanceof Unsupported) return { title: words.refuse, items: [{ line: problem.line, text: words.why[problem.code](problem.detail) }] };
  if (problem instanceof ProbeError) return { title: words.probe, items: [{ line: 0, text: problem.message }] };
  return { title: words.noGl, items: [] };
}

function refresh() {
  for (const node of document.querySelectorAll<HTMLElement>('[data-t]')) node.textContent = words[node.dataset.t as keyof Words] as string;
  document.documentElement.lang = language === 'zh' ? 'zh-Hant' : 'en';
  $('colour').setAttribute('aria-label', words.view);
  $('time').setAttribute('aria-label', words.time);
  $('source').setAttribute('aria-label', words.editor);
  $('big').setAttribute('aria-label', words.tap);
  $('big').setAttribute('role', 'img');
  $('play').textContent = playing ? words.pause : words.play;
  $('now').textContent = time.toFixed(2);

  const select = $<HTMLSelectElement>('example');
  select.setAttribute('aria-label', words.example);
  select.replaceChildren(...(example ? [] : [el('option', { value: '' }, words.own)]), ...EXAMPLES.map((e) => el('option', { value: e.id }, e[language])));
  select.value = example;

  const wrong = trouble();
  const alert = $('alert');
  alert.hidden = !wrong;
  if (wrong) {
    alert.replaceChildren(el('p', {}, el('b', {}, wrong.title)), ...wrong.items.map((i) => el('p', {}, i.line ? `${words.line(i.line)}: ${i.text}` : i.text)));
    if (wrong.anyway) alert.append(el('button', { type: 'button', onclick: () => { trusted = true; dirty(); refresh(); } }, words.anyway));
  }
  const badLines = new Set(wrong?.items.map((i) => i.line));

  const on = showing();
  $('view').classList.toggle('off', !on);
  for (const id of ['colour', 'final', 'clock']) $(id).hidden = !on;
  if (!on) {
    $('runs').hidden = true;
    $('names').replaceChildren();
    $('say').textContent = '';
    $<HTMLCanvasElement>('big').getContext('2d')?.clearRect(0, 0, ...LARGE);
  }
  listCode(on, badLines);
  listValues(on);
  listPictures(on);
  select_(picked);
  readPixel();
  showToast();
}

function listCode(on: boolean, bad: Set<number>) {
  watcher?.disconnect();
  const clean = stripComments(source).split('\n');
  const text = source.replace(/\n+$/, '').split('\n');
  const skipped = on ? renderer!.shader!.skipped : [];
  rows = [];
  $('code').replaceChildren(...text.map((line, i) => {
    const here = on ? probes().filter((p) => p.line === i + 1 && p.id) : [];
    const code = el('pre', {}, ...highlight(line, clean[i] ?? ''));
    const number = el('span', { className: 'n' }, String(i + 1));
    const note = el('small');
    const body = el('div', {}, code, note);
    if (!here.length) {
      const why = skipped.find((s) => s.line === i + 1);
      if (why) note.textContent = words.noPicture(why.type);
      else note.remove();
      const row = el('div', { className: `ln${bad.has(i + 1) ? ' wrong' : ''}` }, el('span'), number, body);
      return el('li', {}, row);
    }
    // The last value on a line is the one the line is usually about.
    const probe = here.at(-1)!;
    const canvas = el('canvas', { width: SMALL[0], height: SMALL[1] });
    const button = el('button', { type: 'button', className: 'ln', onclick: () => { select_(probe.id); } }, canvas, number, body);
    const row: Row = { line: i + 1, probe, canvas, note, button, seen: !watcher, drawn: 0 };
    rows.push(row);
    watcher?.observe(canvas);
    return el('li', {}, button);
  }));
}

function select_(id: number) {
  picked = id;
  bigDrawn = 0;
  const probe = probes()[id];
  for (const row of rows) row.button.setAttribute('aria-pressed', String(!!id && row.line === probe?.line));
  $('final').setAttribute('aria-pressed', String(!id));
  for (const b of $('colour').children) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.view === view));
  const same = showing() && id ? probes().filter((p) => p.id && p.line === probe.line) : [];
  $('names').replaceChildren(...(same.length < 2 ? [] : same.map((p) => {
    const button = el('button', { type: 'button', onclick: () => select_(p.id) }, el('code', {}, p.label));
    button.setAttribute('aria-pressed', String(p.id === id));
    return button;
  })));
}

function listValues(on: boolean) {
  const own = on ? renderer!.shader!.uniforms.filter((u) => !automatic(u)) : [];
  $('values').hidden = !own.length;
  $('values').replaceChildren(el('h2', {}, words.values), ...own.flatMap((u) => values[u.name].map((_, c) => {
    const name = size(u.type) > 1 ? `${u.name}.${'xyzw'[c]}` : u.name;
    const set = (v: number) => { if (Number.isFinite(v)) { values[u.name][c] = v; dirty(); } };
    if (u.type.startsWith('b')) {
      return el('label', {}, el('code', {}, name), el('input', { type: 'checkbox', checked: !!values[u.name][c], onchange: (e) => set(+(e.target as HTMLInputElement).checked) }));
    }
    const step = /^(?:float|vec)/.test(u.type) ? '0.01' : '1';
    const range = el('input', { type: 'range', min: '0', max: step === '1' ? '10' : '1', step, value: String(values[u.name][c]) });
    const box = el('input', { type: 'number', step: step === '1' ? '1' : 'any', value: String(values[u.name][c]) });
    box.setAttribute('aria-label', name);
    range.oninput = () => { box.value = range.value; set(Number(range.value)); };
    box.oninput = () => { if (box.value) { range.value = box.value; set(step === '1' ? Math.trunc(Number(box.value)) : Number(box.value)); } };
    return el('label', {}, el('code', {}, name), range, box);
  })));
}

function listPictures(on: boolean) {
  const textures = on ? renderer!.shader!.textures : [];
  $('pictures').hidden = !textures.length;
  $('pictures').replaceChildren(el('h2', {}, words.pictures), ...textures.map(({ name }) => {
    const now = chosen[name];
    const file = el('input', { type: 'file', accept: 'image/*', hidden: true });
    const pick = el('select', {},
      ...BUILT_IN.map((id) => el('option', { value: id }, words.picture[id])),
      ...(isBuiltIn(now) ? [] : [el('option', { value: now }, now.slice(5))]),
      el('option', { value: '' }, words.ownPicture));
    pick.value = now;
    pick.setAttribute('aria-label', name);
    pick.onchange = () => {
      const id = pick.value;
      if (isBuiltIn(id)) {
        chosen[name] = id;
        renderer!.pictures.set(name, builtIn(id));
        save();
        dirty();
        refresh();
        document.querySelector<HTMLElement>(`#pictures select[aria-label="${name}"]`)?.focus();
      } else if (!id) {
        // Closing the file window without a choice sends no event, so go back to the truth right away.
        pick.value = now;
        file.click();
      }
    };
    file.onchange = () => { if (file.files?.[0]) void usePicture(name, file.files[0]); };
    return el('div', { className: 'row' }, el('code', {}, name), pick, file);
  }), ...(textures.some(({ name }) => !isBuiltIn(chosen[name])) ? [el('p', { className: 'quiet' }, words.pictureNote)] : []));
}

let toastCode = '';
function showToast() {
  $('toast').hidden = !toast;
  if (!toast) return;
  $('toast').replaceChildren(toast());
  if (toastCode) {
    const box = el('textarea', { readOnly: true, value: toastCode });
    box.onfocus = () => box.select();
    $('toast').append(box);
  }
}

function editing(on: boolean) {
  $('editor').hidden = !on;
  $('code').hidden = on;
  if (on) {
    const box = $<HTMLTextAreaElement>('source');
    box.value = source;
    box.focus();
    const line = probes()[picked]?.line ?? 0;
    const at = source.split('\n').slice(0, Math.max(0, line - 1)).join('\n').length;
    box.setSelectionRange(at, at);
  }
}

async function open(text: string) {
  let shared: string | null = null;
  try {
    shared = await fromShared(text);
  } catch {
    toast = () => words.badShare;
    toastCode = '';
    showToast();
    return false;
  }
  toast = null;
  await load(shared ?? text, '', shared === null ? {} : sharedPictures(text));
  return true;
}

async function share() {
  // Inside another page the address isn't this page's own.
  const framed = window.top !== window;
  const text = framed ? await toCode(source, named()) : location.href.replace(/#.*/, '') + (await toHash(source, named()));
  let copied = true;
  try { await navigator.clipboard.writeText(text); } catch { copied = false; }
  toast = () => (framed ? (copied ? words.codeCopied : words.codeBy) : copied ? words.copied : words.copyBy);
  toastCode = framed || !copied ? text : '';
  if (!framed) history.replaceState(null, '', text);
  showToast();
}

function setPlaying(on: boolean) {
  playing = on;
  $('play').textContent = on ? words.pause : words.play;
  // Numbers that change every frame would never let a screen reader finish.
  $('say').setAttribute('aria-live', on ? 'off' : 'polite');
}

function start() {
  $<HTMLSelectElement>('example').onchange = (e) => {
    const next = EXAMPLES.find((x) => x.id === (e.target as HTMLSelectElement).value);
    toast = null;
    editing(false);
    if (next) void load(next.source, next.id);
  };
  $('lang').onclick = () => { language = language === 'en' ? 'zh' : 'en'; words = WORDS[language]; dirty(); refresh(); };
  $('edit').onclick = () => editing(true);
  $('cancel').onclick = () => editing(false);
  $('share').onclick = () => { void share(); };
  $('editor').onsubmit = (e) => {
    e.preventDefault();
    void open($<HTMLTextAreaElement>('source').value).then((ok) => { if (ok) editing(false); });
  };
  $('source').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $<HTMLFormElement>('editor').requestSubmit(); };
  $('play').onclick = () => setPlaying(!playing);
  $('time').oninput = (e) => {
    setPlaying(false);
    time = Number((e.target as HTMLInputElement).value);
    $('now').textContent = time.toFixed(2);
    dirty();
  };
  $('final').onclick = () => select_(0);
  for (const b of $('colour').children) (b as HTMLElement).onclick = () => { view = (b as HTMLElement).dataset.view as View; dirty(); select_(picked); };
  $('hit').oninput = (e) => { hits.set(picked, Number((e.target as HTMLInputElement).value)); dirty(); };
  $('lastRun').onclick = () => { hits.delete(picked); dirty(); };
  const big = $('big');
  const point = (e: PointerEvent) => {
    const box = big.getBoundingClientRect();
    const inside = (v: number) => Math.min(0.9999, Math.max(0, v));
    pixel = [inside((e.clientX - box.left) / box.width), inside((e.clientY - box.top) / box.height)];
    mouse = [pixel[0], 1 - pixel[1]];
    if (renderer?.shader?.uniforms.some((u) => automatic(u)?.startsWith('mouse'))) dirty();
    readPixel();
  };
  big.addEventListener('pointerdown', (e) => { big.setPointerCapture?.(e.pointerId); point(e); });
  big.addEventListener('pointermove', (e) => { if (e.buttons) point(e); });
  addEventListener('resize', readPixel);
  addEventListener('hashchange', () => { if (location.hash.startsWith('#s=')) void open(location.hash); });

  if (/^zh/i.test(navigator.language)) { language = 'zh'; words = WORDS.zh; }
  refresh();
  requestAnimationFrame(tick);
  void begin();
}

async function begin() {
  if (location.hash.startsWith('#s=') && await open(location.hash)) return;
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? 'null');
    if (typeof saved?.source === 'string') {
      const known = EXAMPLES.find((e) => e.id === saved.example);
      await load(known?.source ?? saved.source, known?.id ?? '', saved.pictures && typeof saved.pictures === 'object' ? saved.pictures : {});
      return;
    }
  } catch { /* Nothing usable was saved. */ }
  await load(EXAMPLES[0].source, EXAMPLES[0].id);
}

start();
