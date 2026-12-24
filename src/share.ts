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

/** Built-in pictures travel by name: `&t=iChannel1.stones`. A picture from a file stays with the person who chose it. */
const tail = (pictures: Record<string, string>) => {
  const list = Object.entries(pictures).map(([name, id]) => `${name}.${id}`).join('~');
  return list ? `&t=${list}` : '';
};
export const toHash = async (source: string, pictures: Record<string, string> = {}) => `#s=${await pack(source)}${tail(pictures)}`;
export const toCode = async (source: string, pictures: Record<string, string> = {}) => `${MARK}${await pack(source)}${tail(pictures)}`;

const TAIL = '(?:&t=([\\w.~]*))?';
const match = (text: string) => new RegExp(`^(?:https?:\\S*)?#s=([\\w-]+)${TAIL}$`).exec(text.trim()) ?? new RegExp(`^${MARK}([\\w-]+)${TAIL}$`).exec(text.trim());

/** The pictures a link or code asks for. Whoever uses them checks that the names exist. */
export function sharedPictures(text: string): Record<string, string> {
  const list = match(text)?.[2]?.split('~') ?? [];
  return Object.fromEntries(list.map((item) => item.split('.')).filter((pair) => pair.length === 2 && pair[0] && pair[1]));
}

/** Reads a share link's hash, a whole link or a share code. Null when it is none of those. */
export async function fromShared(text: string): Promise<string | null> {
  const m = match(text);
  return m ? unpack(m[1]) : null;
}
