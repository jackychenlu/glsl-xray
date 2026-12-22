/** Shaders in links: deflated, then base64 for URLs. Nothing is uploaded anywhere. */
const MARK = 'glsl-xray:';
const LIMIT = 200_000;

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    // A short link can unpack to gigabytes, so stop as soon as it is too much.
    if (total > limit) { await reader.cancel(); throw new Error('too large'); }
    parts.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { all.set(part, at); at += part.length; }
  return all;
}

export async function pack(source: string): Promise<string> {
  const bytes = await through(new TextEncoder().encode(source), new CompressionStream('deflate-raw'));
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function unpack(packed: string): Promise<string> {
  const text = atob(packed.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = await through(Uint8Array.from(text, (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw'), LIMIT);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export const toHash = async (source: string) => `#s=${await pack(source)}`;
export const toCode = async (source: string) => `${MARK}${await pack(source)}`;

/** Reads a share link's hash, a whole link or a share code. Null when it is none of those. */
export async function fromShared(text: string): Promise<string | null> {
  const m = /^(?:https?:\S*)?#s=([\w-]+)$/.exec(text.trim()) ?? new RegExp(`^${MARK}([\\w-]+)$`).exec(text.trim());
  return m ? unpack(m[1]) : null;
}
