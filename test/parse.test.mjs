/** Markdown link parser tests. */
import assert from 'node:assert/strict';
import { extractLinks, extractHeadings, slugify, classify } from '../lib/parse.js';

let n = 0;
const test = (name, fn) => {
  try { fn(); console.log(`ok   ${name}`); n++; }
  catch (e) { console.error(`FAIL ${name}\n     ${e.stack}`); process.exitCode = 1; }
};

test('classify target kinds', () => {
  assert.equal(classify('#sec'), 'anchor');
  assert.equal(classify('https://x.com'), 'http');
  assert.equal(classify('mailto:a@b.c'), 'mailto');
  assert.equal(classify('./a.md'), 'path');
  assert.equal(classify('//cdn.x/a'), 'protocol-relative');
  assert.equal(classify(''), 'empty');
  assert.equal(classify('ftp://x'), 'scheme');
});

test('inline link', () => {
  const { links } = extractLinks('See [docs](./docs.md) here.');
  assert.equal(links.length, 1);
  assert.equal(links[0].target, './docs.md');
  assert.equal(links[0].text, 'docs');
  assert.equal(links[0].line, 1);
  assert.equal(links[0].kind, 'path');
});

test('image link', () => {
  const { links } = extractLinks('![alt](img.png)');
  assert.equal(links.length, 1);
  assert.equal(links[0].target, 'img.png');
  assert.equal(links[0].text, 'alt');
});

test('link with title', () => {
  const { links } = extractLinks('[x](./a.md "Title")');
  assert.equal(links[0].target, './a.md');
});

test('angle-bracket destination with spaces', () => {
  const { links } = extractLinks('[x](<./my file.md>)');
  assert.equal(links[0].target, './my file.md');
});

test('autolinks', () => {
  const { links } = extractLinks('<https://example.com> and <mailto:a@b.com>');
  assert.equal(links.length, 2);
  assert.equal(links[0].kind, 'http');
  assert.equal(links[1].kind, 'mailto');
});

test('reference link resolves definition', () => {
  const md = '[docs][ref]\n\n[ref]: ./reference.md';
  const { links, definitions } = extractLinks(md);
  assert.equal(definitions.get('ref'), './reference.md');
  assert.equal(links.length, 1);
  assert.equal(links[0].target, './reference.md');
  assert.equal(links[0].kind, 'path');
});

test('collapsed reference link', () => {
  const md = '[docs][]\n\n[docs]: page.md';
  const { links } = extractLinks(md);
  assert.equal(links[0].target, 'page.md');
});

test('unresolved reference is reported', () => {
  const { links } = extractLinks('[x][missing]');
  assert.equal(links[0].unresolvedRef, 'missing');
  assert.equal(links[0].kind, 'reference');
});

test('links inside fenced code are ignored', () => {
  const md = 'Intro [real](a.md)\n\n```md\n[code](fake.md)\n```\n\n[x](b.md)';
  const { links } = extractLinks(md);
  assert.deepEqual(links.map((l) => l.target), ['a.md', 'b.md']);
});

test('links inside inline code are ignored', () => {
  const { links } = extractLinks('Use `[x](fake.md)` but see [real](a.md)');
  assert.deepEqual(links.map((l) => l.target), ['a.md']);
});

test('line and column are 1-based', () => {
  const { links } = extractLinks('first line\nabc [link](t.md)');
  assert.equal(links[0].line, 2);
  assert.ok(links[0].col > 4);
});

test('slugify basics', () => {
  assert.equal(slugify('Hello World'), 'hello-world');
  assert.equal(slugify('  Hello, World!  '), 'hello-world');
  assert.equal(slugify('a_b c'), 'a_b-c');
});

test('slugify keeps CJK', () => {
  assert.equal(slugify('安装 指南'), '安装-指南');
});

test('slugify strips markdown emphasis', () => {
  assert.equal(slugify('**Bold** and `code`'), 'bold-and-code');
});

test('duplicate headings get numeric suffixes', () => {
  const seen = new Map();
  assert.equal(slugify('Intro', seen), 'intro');
  assert.equal(slugify('Intro', seen), 'intro-1');
  assert.equal(slugify('Intro', seen), 'intro-2');
});

test('extractHeadings finds ATX headings', () => {
  const md = '# Title\n\n## Section One\n\n### Deep\n';
  const hs = extractHeadings(md);
  assert.deepEqual(hs.map((h) => h.slug), ['title', 'section-one', 'deep']);
  assert.deepEqual(hs.map((h) => h.depth), [1, 2, 3]);
});

test('extractHeadings finds setext headings', () => {
  const hs = extractHeadings('Title\n=====\n\nSub\n---\n');
  assert.deepEqual(hs.map((h) => [h.text, h.depth]), [['Title', 1], ['Sub', 2]]);
});

test('extractHeadings ignores fenced code', () => {
  const hs = extractHeadings('# Real\n\n```\n# Fake\n```\n');
  assert.deepEqual(hs.map((h) => h.text), ['Real']);
});

test('heading line numbers are accurate', () => {
  const hs = extractHeadings('# A\ntext\n\n## B\n');
  assert.deepEqual(hs.map((h) => h.line), [1, 4]);
});

test('multiple links on one line', () => {
  const { links } = extractLinks('[a](1.md) and [b](2.md) and ![c](3.png)');
  assert.deepEqual(links.map((l) => l.target), ['1.md', '2.md', '3.png']);
});
