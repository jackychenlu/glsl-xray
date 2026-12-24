import type { BuiltIn } from './pictures.ts';

/** Every shader here was written for this project. */
export interface Example {
  id: string; en: string; zh: string; source: string;
  /** Textures that don't start with the usual picture. */
  pictures?: Record<string, BuiltIn>;
}

export const EXAMPLES: Example[] = [
  {
    id: 'ripple', en: 'Ripple: where a wave comes from', zh: '漣漪：波紋怎麼來的',
    source: `// Pick a line to see the picture at that moment.
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 p = uv - 0.5;
  p.x *= iResolution.x / iResolution.y;

  float d = length(p);
  float wave = sin(d * 40.0 - iTime * 4.0);
  float fade = exp(-d * 5.0);
  float height = wave * fade;

  vec3 col = mix(vec3(0.02, 0.10, 0.25), vec3(0.55, 0.90, 1.0), height * 0.5 + 0.5);
  col *= 1.0 - d * 0.6;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    id: 'moon', en: 'Moon: shapes from distances', zh: '月亮：用距離畫形狀',
    source: `#ifdef GL_ES
precision mediump float;
#endif

uniform vec2 u_resolution;
uniform float u_time;
uniform float glow;

float disc(vec2 p, float r) {
  return length(p) - r;
}

void main() {
  vec2 p = (2.0 * gl_FragCoord.xy - u_resolution.xy) / u_resolution.y;
  p.y += 0.06 * sin(u_time);

  float outer = disc(p, 0.7);
  float bite = disc(p - vec2(0.35, 0.18), 0.6);
  float moon = max(outer, -bite);

  float shape = 1.0 - smoothstep(0.0, 0.02, moon);
  float halo = 0.12 / (0.15 + max(moon, 0.0) * 6.0);
  halo *= 0.3 + glow;

  vec3 col = vec3(0.05, 0.06, 0.16);
  col += vec3(0.35, 0.40, 0.70) * halo;
  col = mix(col, vec3(1.0, 0.95, 0.78), shape);
  gl_FragColor = vec4(col, 1.0);
}
`,
  },
  {
    id: 'tiles', en: 'Tiles: one tile, many times', zh: '磁磚：一塊變很多塊',
    source: `#version 300 es
precision highp float;

uniform vec2 u_resolution;
uniform float u_time;
out vec4 color;

mat2 turn(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, -s, s, c);
}

void main() {
  vec2 p = gl_FragCoord.xy / u_resolution.y * 5.0;
  vec2 cell = floor(p);
  vec2 q = fract(p) - 0.5;

  bool odd = mod(cell.x + cell.y, 2.0) > 0.5;
  if (odd) {
    q *= turn(u_time);
  } else {
    q *= turn(-u_time * 0.5);
  }

  float box = max(abs(q.x), abs(q.y));
  float ring = abs(box - 0.28);
  float line = 1.0 - smoothstep(0.03, 0.06, ring);

  vec3 base = odd ? vec3(0.93, 0.43, 0.32) : vec3(0.13, 0.32, 0.38);
  color = vec4(mix(base, vec3(0.98, 0.93, 0.82), line), 1.0);
}
`,
  },
  {
    id: 'clouds', en: 'Clouds: a loop adds detail', zh: '雲：迴圈一層一層加細節',
    source: `// Pick a line inside the loop, then move the "run" slider.
float hash(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1137));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(hash(i), hash(i + vec2(1, 0)), f.x);
  float b = mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x);
  return mix(a, b, f.y);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = fragCoord / iResolution.y * 3.0;
  p.x += iTime * 0.2;

  float sum = 0.0;
  float size = 0.5;
  for (int i = 0; i < 5; i++) {
    float layer = noise(p);
    sum += layer * size;
    p = p * 2.03 + 17.0;
    size *= 0.5;
  }

  float cloud = smoothstep(0.35, 0.75, sum);
  vec3 sky = mix(vec3(0.62, 0.80, 0.95), vec3(0.18, 0.42, 0.78), fragCoord.y / iResolution.y);
  fragColor = vec4(mix(sky, vec3(1.0), cloud), 1.0);
}
`,
  },
  {
    id: 'march', en: 'Ray march: walking to a surface', zh: '光線步進：一步一步走到表面',
    source: `// Switch to "Runs" on a line in the loop: edges cost the most steps.
float scene(vec3 p) {
  float ball = length(p - vec3(0.0, 0.1 * sin(iTime), 0.0)) - 1.0;
  float ground = p.y + 1.0;
  return min(ball, ground);
}

vec3 slope(vec3 p) {
  vec2 e = vec2(0.002, 0.0);
  return normalize(vec3(
    scene(p + e.xyy) - scene(p - e.xyy),
    scene(p + e.yxy) - scene(p - e.yxy),
    scene(p + e.yyx) - scene(p - e.yyx)));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
  vec3 eye = vec3(0.0, 0.4, -3.2);
  vec3 dir = normalize(vec3(uv, 1.7));

  float t = 0.0;
  bool hit = false;
  for (int i = 0; i < 64; i++) {
    float d = scene(eye + dir * t);
    if (d < 0.002) {
      hit = true;
      break;
    }
    t += d;
    if (t > 20.0) break;
  }

  vec3 col = mix(vec3(0.95, 0.72, 0.55), vec3(0.35, 0.50, 0.75), uv.y * 0.5 + 0.5);
  if (hit) {
    vec3 p = eye + dir * t;
    vec3 n = slope(p);
    float sun = max(dot(n, normalize(vec3(0.6, 0.8, -0.5))), 0.0);
    vec3 paint = p.y > -0.99 ? vec3(0.90, 0.30, 0.22) : vec3(0.75);
    vec3 lit = paint * (0.2 + 0.8 * sun);
    col = mix(lit, col, smoothstep(4.0, 18.0, t));
  }
  fragColor = vec4(sqrt(col), 1.0);
}
`,
  },
  {
    id: 'mandelbrot', en: 'Mandelbrot: pixels that leave early', zh: '曼德博集合：有些像素提早離開',
    source: `#version 300 es
precision highp float;

uniform vec2 u_resolution;
uniform float zoom;
out vec4 color;

int escape(vec2 c) {
  vec2 z = vec2(0.0);
  for (int i = 0; i < 80; i++) {
    z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c;
    if (dot(z, z) > 4.0) return i;
  }
  return 80;
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
  vec2 c = p * mix(2.6, 0.4, zoom) + mix(vec2(-0.6, 0.0), vec2(-0.75, 0.2), zoom);

  int steps = escape(c);
  float s = float(steps) / 80.0;

  vec3 col = vec3(0.0);
  if (steps < 80) {
    col = 0.5 + 0.5 * cos(6.2832 * (s * 2.0 + vec3(0.55, 0.65, 0.75)));
  }
  color = vec4(col, 1.0);
}
`,
  },
  {
    id: 'flower', en: 'Flower: folding space', zh: '花：把空間折起來',
    source: `const float PETALS = 7.0;
#define TAU 6.2831853

void rotate(inout vec2 p, float a) {
  float c = cos(a);
  float s = sin(a);
  p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
  rotate(p, iTime * 0.2);

  float r = length(p);
  float angle = atan(p.y, p.x);
  float wedge = TAU / PETALS;
  float folded = abs(mod(angle, wedge) - wedge * 0.5);

  float edge = 0.45 + 0.35 * cos(folded * PETALS * 0.5 * 2.0 + 3.1416);
  float petal = 1.0 - smoothstep(-0.02, 0.02, r - edge);
  float vein = (1.0 - smoothstep(0.0, 0.03, abs(folded - wedge * 0.5))) * petal;
  float heart = 1.0 - smoothstep(0.15, 0.17, r);

  vec3 col = vec3(0.10, 0.25, 0.18);
  col = mix(col, mix(vec3(0.98, 0.55, 0.65), vec3(0.80, 0.15, 0.40), r), petal);
  col -= vein * 0.12;
  col = mix(col, vec3(1.0, 0.80, 0.20), heart);
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    id: 'cutout', en: 'Cutout: pixels thrown away', zh: '剪紙：被丟掉的像素',
    source: `// Lines after "discard" are striped where a pixel never got that far.
precision mediump float;

varying vec2 vUv;
uniform float time;

void main() {
  vec2 grid = vUv * vec2(8.0, 4.5);
  vec2 cell = fract(grid) - 0.5;
  float hole = 0.32 + 0.12 * sin(time + floor(grid.x) + floor(grid.y));

  float d = length(cell);
  if (d < hole) discard;

  float rim = 1.0 - smoothstep(0.0, 0.08, d - hole);
  vec3 paper = mix(vec3(0.95, 0.90, 0.80), vec3(0.85, 0.75, 0.62), vUv.y);
  gl_FragColor = vec4(paper - rim * 0.35, 1.0);
}
`,
  },
  {
    id: 'plasma', en: 'Plasma: four waves, one colour ramp', zh: '電漿：四道波加一條色帶',
    source: `vec3 ramp(float t) {
  vec3 shift = vec3(0.0, 0.33, 0.67);
  return 0.5 + 0.5 * cos(6.2832 * (t + shift));
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = fragCoord / iResolution.y * 6.0;
  vec2 mouse = iMouse.xy / iResolution.y * 6.0;

  float v = 0.0;
  v += sin(p.x + iTime);
  v += sin(p.y * 1.3 - iTime * 0.7);
  v += sin((p.x + p.y) * 0.8 + iTime * 0.5);
  v += sin(length(p - mouse) * 1.5);

  float bands = v * 0.25;
  vec3 col = ramp(bands);
  col = pow(col, vec3(1.4));
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    id: 'broken', en: 'Broken on purpose: find the bad line', zh: '故意寫壞：找出錯的那一行',
    source: `// The black disc shouldn't be there. Magenta marks NaN: which line has it first?
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = (2.0 * fragCoord - iResolution.xy) / iResolution.y;
  float r = length(p);

  float bowl = 1.0 - r * r;
  float rim = r * r - 0.25;
  float shade = sqrt(rim);
  float light = max(bowl, 0.0) * 0.6;

  vec3 col = vec3(0.20, 0.45, 0.60) * light;
  col += vec3(0.95, 0.75, 0.45) * shade * 0.4;
  fragColor = vec4(col, 1.0);
}
`,
  },
  {
    id: 'frost', en: 'Frosted glass: a picture bent by noise', zh: '毛玻璃：用雜訊折彎一張圖',
    source: `// Two pictures: iChannel0 is noise, iChannel1 is the one behind the glass. Change them above this code.
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 uv = fragCoord / iResolution.xy;
  vec2 wide = uv * vec2(iResolution.x / iResolution.y, 1.0);

  vec2 grain = texture(iChannel0, wide * 0.25).xy - 0.5;
  float pane = smoothstep(0.30, 0.31, abs(uv.x - 0.5));
  vec2 bent = wide + grain * 0.12 * (1.0 - pane);

  vec3 behind = texture(iChannel1, bent + iTime * 0.02).rgb;
  float light = 0.85 + 0.5 * grain.x;
  vec3 col = mix(behind * light + 0.10, behind, pane);
  fragColor = vec4(col, 1.0);
}
`,
    pictures: { iChannel1: 'stones' },
  },
];
