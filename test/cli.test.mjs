/** CLI end-to-end tests: real process, real files, real exit codes. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'cli.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-linkcheck-cli-'));

let n = 0;
const test = (name, fn) => {
  try { fn(); console.log(`ok   ${name}`); n++; }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1; }
};

const put = (rel, text) => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text, 'utf8');
  return p;
};

const run = (...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
};

put('README.md', [
  '# Top',
  '',
  '[ok](./docs/a.md)',
  '[bad](./missing.md)',
  '[self](#top)',
  '[broken](#no-such-heading)',
].join('\n'));
put('docs/a.md', '# A\n\n## Section\n');
put('docs/.cache/ignored.md', '[bad](./nowhere.md)');

test('exits 0 when all links are valid', () => {
  const p = put('clean.md', '# Clean\n\n[ok](./docs/a.md#section)\n');
  const r = run(p, '--root', dir);
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /0 个断链/);
});

test('exits 1 and reports broken links', () => {
  const r = run(path.join(dir, 'README.md'), '--root', dir);
  assert.equal(r.code, 1);
  assert.match(r.out, /missing-file/);
  assert.match(r.out, /anchor/);
  assert.match(r.out, /2 个断链/);
});

test('directory scanning finds markdown recursively', () => {
  const r = run(dir, '--root', dir);
  assert.equal(r.code, 1);
  assert.match(r.out, /扫描 3 个文件/);
});

test('default ignore skips .git-like directories', () => {
  const r = run(dir, '--root', dir);
  assert.doesNotMatch(r.out, /ignored\.md/);
});

test('--json emits parseable summary', () => {
  const r = run(path.join(dir, 'README.md'), '--root', dir, '--json');
  const j = JSON.parse(r.out);
  assert.equal(j.ok, false);
  assert.equal(j.broken.length, 2);
  assert.equal(j.filesScanned, 1);
  assert.ok(j.linksChecked > 0);
  // The README has 4 local links, all checked, none skipped. Skipped links
  // must NOT also be counted as checked — dogfooding on a README full of
  // GitHub URLs exposed `linksChecked === skipped` for an all-HTTP document.
  assert.equal(j.linksChecked, 4);
  assert.equal(j.skipped, 0);
  const httpDoc = put('http-only.md', '# H\n\n[a](https://one.invalid)\n[b](https://two.invalid)\n');
  const hj = JSON.parse(run(httpDoc, '--root', dir, '--json').out);
  assert.equal(hj.linksChecked, 0, 'HTTP links are not checked unless --http is set');
  assert.equal(hj.skipped, 2);
});

test('--quiet still prints broken links', () => {
  const r = run(path.join(dir, 'README.md'), '--root', dir, '--quiet');
  assert.equal(r.code, 1);
  assert.match(r.out, /missing-file/);
  assert.doesNotMatch(r.out, /扫描 \d+ 个文件/);
});

test('HTTP links are skipped by default without network', () => {
  const p = put('net.md', '# Net\n\n[x](https://example.invalid)\n');
  const r = run(p, '--root', dir);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /跳过 1 个/);
});

test('unknown option exits 2', () => {
  const r = run('--bogus');
  assert.equal(r.code, 2);
  assert.match(r.err, /未知选项/);
});

test('missing path exits 2', () => {
  const r = run();
  assert.equal(r.code, 2);
  assert.match(r.err, /至少指定/);
});

test('nonexistent path exits 2', () => {
  const r = run(path.join(dir, 'nope.md'));
  assert.equal(r.code, 2);
  assert.match(r.err, /路径不存在/);
});

test('--version prints version from package.json', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(run('--version').out.trim(), pkg.version);
});

test('--help lists commands and options', () => {
  const r = run('--help');
  assert.equal(r.code, 0);
  for (const o of ['--http', '--json', '--root', '--quiet']) assert.match(r.out, new RegExp(o.replace(/[-]/g, '\\-')));
});

test('non-markdown file is rejected', () => {
  const p = put('note.txt', 'hello');
  const r = run(p);
  assert.equal(r.code, 2);
  assert.match(r.err, /不是 Markdown/);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${n} passed${process.exitCode ? ', some FAILED' : ', 0 failed'}`);
