// Puts the program into site/index.html. The result is one file that works anywhere, even from disk.
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const result = await build({ entryPoints: ['src/app.ts'], bundle: true, format: 'iife', target: 'es2022', charset: 'utf8', write: false });
const page = await readFile('site/index.html', 'utf8');
const marker = '/* APP */';
if (!page.includes(marker)) throw new Error(`site/index.html has no ${marker}`);
const script = result.outputFiles[0].text.replaceAll('</script', '<\\/script');
await mkdir('dist', { recursive: true });
await writeFile('dist/index.html', page.replace(marker, () => script));
console.log(`dist/index.html: ${Math.round((page.length + script.length) / 1024)} KB`);
