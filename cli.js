#!/usr/bin/env node
/**
 * md-linkcheck — 零依赖的 Markdown 链接检查器。
 *
 * Finds broken local links and anchors across a markdown tree:
 *   - missing files / directories without README.md
 *   - broken #anchors (same-file and cross-file, GitHub slug rules)
 *   - unresolved reference links and empty targets
 *   - optional HTTP(S) checking
 *
 * External URLs and mailto: are skipped by default (use --http to check them).
 */
import fs from 'node:fs';
import path from 'node:path';
import { resolveAll } from './lib/resolve.js';

const VERSION = '0.1.0';

const HELP = `md-linkcheck ${VERSION} — 零依赖的 Markdown 链接检查器

用法:
  md-linkcheck [路径...] [选项]

选项:
  -r, --root <dir>      根目录(用于解析 /absolute 链接及 --json 的相对路径)
      --http            同时检查 http(s) 链接(默认跳过外网)
      --timeout <ms>    HTTP 超时(默认 8000)
      --json            JSON 输出
      --quiet           只输出失败项
      --no-ignore       不跳过默认忽略目录
      --version         显示版本
  -h, --help            显示帮助

默认忽略: node_modules/ .git/ vendor/ dist/ build/ .next/ .cache/

退出码:
  0 无断链 / 1 发现断链 / 2 用法错误

示例:
  md-linkcheck . --root .
  md-linkcheck docs/ --http --timeout 5000
  md-linkcheck README.md docs/guide.md --json
`;

const DEFAULT_IGNORE = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', '.next', '.cache', '.dsh-tmp']);

class UsageError extends Error {}

function parseArgs(argv) {
  const opts = { root: process.cwd(), http: false, timeout: 8000, json: false, quiet: false, noIgnore: false, help: false, version: false };
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--version' || a === '-v') opts.version = true;
    else if (a === '--http') opts.http = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--quiet') opts.quiet = true;
    else if (a === '--no-ignore') opts.noIgnore = true;
    else if (a === '-r' || a === '--root') { opts.root = argv[++i]; if (!opts.root) throw new UsageError('--root 需要一个值'); }
    else if (a === '--timeout') { opts.timeout = Number(argv[++i]); if (!Number.isFinite(opts.timeout) || opts.timeout <= 0) throw new UsageError('--timeout 需要正数'); }
    else if (a.startsWith('-')) throw new UsageError(`未知选项: ${a}`);
    else files.push(a);
  }
  return { opts, files };
}

/** Expand files/directories to the markdown files actually to scan. */
function collect(files, opts) {
  const out = [];
  const seen = new Set();
  const add = (p) => {
    const abs = path.resolve(p);
    if (seen.has(abs)) return;
    seen.add(abs);
    out.push(abs);
  };
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch (e) { throw new UsageError(`无法读取目录 ${dir}: ${e.message}`); }
    for (const e of entries) {
      if (!opts.noIgnore && e.isDirectory() && DEFAULT_IGNORE.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && /\.(md|markdown|mdown)$/i.test(e.name)) add(p);
    }
  };
  for (const f of files) {
    let st;
    try { st = fs.statSync(f); }
    catch { throw new UsageError(`路径不存在: ${f}`); }
    if (st.isDirectory()) walk(f);
    else if (/\.(md|markdown|mdown)$/i.test(f)) add(f);
    else throw new UsageError(`不是 Markdown 文件: ${f}`);
  }
  return out;
}

function short(file, root) {
  const rel = path.relative(root, file);
  return rel && !rel.startsWith('..') ? rel.replace(/\\/g, '/') : file;
}

async function main() {
  let parsed;
  try { parsed = parseArgs(process.argv.slice(2)); }
  catch (e) {
    if (e instanceof UsageError) { console.error(`错误: ${e.message}\n\n${HELP}`); process.exitCode = 2; return; }
    throw e;
  }
  const { opts, files } = parsed;
  if (opts.version) { console.log(VERSION); return; }
  if (opts.help) { console.log(HELP); return; }
  if (files.length === 0) { console.error(`错误: 至少指定一个 Markdown 文件或目录\n\n${HELP}`); process.exitCode = 2; return; }

  let targets;
  try { targets = collect(files, opts); }
  catch (e) { console.error(`错误: ${e.message}`); process.exitCode = 2; return; }

  if (targets.length === 0) {
    console.error('没有找到 Markdown 文件。');
    process.exitCode = 2;
    return;
  }

  const root = path.resolve(opts.root);
  const result = await resolveAll(targets, {
    root,
    checkHttp: opts.http,
    timeoutMs: opts.timeout,
  });

  const display = result.broken.map((b) => ({
    ...b,
    file: short(b.file, root),
    location: `${short(b.file, root)}:${b.line}${b.col ? `:${b.col}` : ''}`,
  }));

  if (opts.json) {
    console.log(JSON.stringify({
      ok: result.broken.length === 0,
      filesScanned: result.filesScanned,
      linksChecked: result.checked,
      skipped: result.skipped.length,
      broken: display,
    }, null, 2));
  } else {
    for (const b of display) {
      console.log(`✗ ${b.location}  ${b.reason}: ${b.message}`);
      console.log(`   ${b.target}`);
    }
    if (!opts.quiet) {
      console.log(`\n扫描 ${result.filesScanned} 个文件,检查 ${result.checked} 个链接,` +
        `发现 ${result.broken.length} 个断链,跳过 ${result.skipped.length} 个。`);
    }
  }
  if (result.broken.length > 0) process.exitCode = 1;
}

await main();
