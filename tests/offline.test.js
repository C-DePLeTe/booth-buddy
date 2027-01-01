import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const sw = fs.readFileSync(new URL('sw.js', root), 'utf8');
const files = [...sw.match(/FILES = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map(match => match[1]);

test('sw.js lists every file the page needs', () => {
  const html = fs.readFileSync(new URL('index.html', root), 'utf8');
  const needed = [
    ...[...html.matchAll(/(?:href|src)="([^"]+)"/g)].map(match => match[1]),
    ...fs.readdirSync(new URL('js/', root)).map(name => `js/${name}`),
  ];
  assert.deepEqual(needed.filter(file => !files.includes(file)), []);
});

test('sw.js has a new VERSION when a file changed', () => {
  const hash = createHash('sha256');
  for (const file of files) {
    const bytes = fs.readFileSync(new URL(file === './' ? 'index.html' : file, root));
    // Git may store text with other line ends than this PC has.
    hash.update(file.endsWith('.png') ? bytes : bytes.toString().replaceAll('\r\n', '\n'));
  }
  const version = hash.digest('hex').slice(0, 8);
  assert.ok(sw.includes(`VERSION = '${version}'`), `put this in sw.js: const VERSION = '${version}';`);
});
