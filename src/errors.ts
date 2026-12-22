/** Something this tool can't take apart. Shown instead of a preview, never alongside a guessed one. */
export class Unsupported extends Error {
  code: UnsupportedCode;
  line: number;
  detail: string;
  constructor(code: UnsupportedCode, line: number, detail = '') {
    super(`${code}${detail ? ` (${detail})` : ''} at line ${line}`);
    this.code = code;
    this.line = line;
    this.detail = detail;
  }
}

export type UnsupportedCode =
  | 'texture' | 'uniform-type' | 'uniform-block' | 'input' | 'outputs' | 'output-type'
  | 'version' | 'extension' | 'directive' | 'builtin' | 'overload' | 'syntax' | 'no-main' | 'too-long';

export interface CompileMessage { line: number; text: string }

/** The shader itself doesn't compile, before this tool has touched it. */
export class CompileError extends Error {
  messages: CompileMessage[];
  constructor(messages: CompileMessage[]) {
    super(messages.map((m) => `${m.line}: ${m.text}`).join('\n'));
    this.messages = messages;
  }
}

/** The shader compiles, but the version with probes in it doesn't. A bug in this tool or a limit of the GPU. */
export class ProbeError extends Error {}
