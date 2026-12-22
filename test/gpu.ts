// WebGL without a browser: ANGLE, the shader compiler that Chrome uses, drawing on the CPU with SwiftShader.
import createGL from 'gl';
import { Renderer, type Clock } from '../src/render.ts';

export const CLOCK: Clock = { time: 1.25, delta: 1 / 60, frame: 75, mouse: [0.3, 0.6, 0, 0], date: [2026, 11, 22, 3600] };

export function makeContext(kind: 'webgl' | 'webgl2') {
  const context = createGL(16, 16, {}, { contextType: kind } as never);
  return context as unknown as WebGL2RenderingContext;
}

export const renderer = () => new Renderer(makeContext);
