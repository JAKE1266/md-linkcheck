/** Link resolution tests with a temporary markdown fixture tree. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveAll, splitTarget } from '../lib/resolve.js';

let n = 0;
// Run tests sequentially: several fixtures share one temp directory, so a
// later test creating a file must not race an earlier async resolution.
const pending = [];
const test = (name, fn) => {
  pending.push(() => (async () => {
    try { await fn(); console.log(`ok   ${name}`); n++; }
    catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1; }
  })());
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-linkcheck-'));
const put = (rel, text) => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, 'utf8');
  return p;
};

put('README.md', [
  '# Home',
  '',
  '## Install Guide',
  '',
  '[good](./docs/guide.md)',
  '[missing](./nope.md)',
  '[anchor](#install-guide)',
  '[bad anchor](#does-not-exist)',
  '[external](https://example.com)',
  '[mail](mailto:a@b.com)',
  '[dir](./docs)',
  '[dir bad anchor](./docs#nope)',
].join('\n'));
put('docs/guide.md', '# Guide\n\n## Setup Steps\n\n[back](../README.md#install-guide)\n');
put('docs/README.md', '# Docs Index\n\n## Docs Section\n');

test('splitTarget separates pathname, fragment, query', () => {
  assert.deepEqual(splitTarget('./a.md#sec?x=1'), { pathname: './a.md', fragment: 'sec', query: 'x=1' });
  assert.deepEqual(splitTarget('#top'), { pathname: '', fragment: 'top', query: '' });
});

const result = await resolveAll([path.join(dir, 'README.md')], { root: dir });

test('resolves a good relative link', () => {
  assert.ok(!result.broken.some((b) => b.target === './docs/guide.md'));
});

test('reports a missing file', () => {
  const b = result.broken.find((x) => x.target === './nope.md');
  assert.ok(b);
  assert.equal(b.reason, 'missing-file');
  assert.equal(b.line, 6);
});

test('accepts a valid same-file anchor', () => {
  assert.ok(!result.broken.some((b) => b.target === '#install-guide'));
});

test('reports a broken same-file anchor', () => {
  const b = result.broken.find((x) => x.target === '#does-not-exist');
  assert.ok(b);
  assert.equal(b.reason, 'anchor');
});

test('skips HTTP when checkHttp is off', () => {
  assert.ok(result.skipped.some((x) => x.reason === 'http-not-requested' && x.target === 'https://example.com'));
  assert.ok(!result.broken.some((x) => x.target === 'https://example.com'));
});

test('skips mailto', () => {
  assert.ok(result.skipped.some((x) => x.reason === 'mailto'));
});

test('accepts a directory link that has README.md', () => {
  assert.ok(!result.broken.some((b) => b.target === './docs'));
});

test('reports a broken anchor inside a directory README', () => {
  const b = result.broken.find((x) => x.target === './docs#nope');
  assert.ok(b);
  assert.equal(b.reason, 'anchor');
});

test('checks anchors in other markdown files', async () => {
  const r = await resolveAll([path.join(dir, 'docs/guide.md')], { root: dir });
  assert.ok(!r.broken.some((b) => b.reason === 'anchor'));
});

test('detects an unresolved reference link', async () => {
  const p = put('refs.md', '[x][undefined-ref]\n');
  const r = await resolveAll([p], { root: dir });
  assert.ok(r.broken.some((b) => b.reason === 'unresolved-reference'));
});

test('detects empty link target', async () => {
  const p = put('empty.md', '[x]()\n');
  const r = await resolveAll([p], { root: dir });
  assert.ok(r.broken.some((b) => b.reason === 'empty'));
});

test('reports unreadable file', async () => {
  const r = await resolveAll([path.join(dir, 'gone.md')], { root: dir });
  assert.ok(r.broken.some((b) => b.reason === 'unreadable'));
});

test('checked counter counts validated links', () => {
  assert.ok(result.checked >= 5);
});

for (const run of pending) await run();
fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`);
