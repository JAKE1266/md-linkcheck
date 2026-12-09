/**
 * Link resolution — decide which extracted links are broken.
 *
 * Rules:
 *   anchors          slug must exist in the target file's heading list
 *   relative paths   resolve against the containing file; check existence
 *   absolute paths   resolve against the scan root
 *   http/https       optionally checked with fetch (off by default)
 *   mailto/other     reported as "skipped" (nothing sensible to verify)
 *
 * Zero dependencies. Files are read once and cached.
 */

import fs from 'node:fs';
import path from 'node:path';
import { classify, extractHeadings } from './parse.js';

/** Strip a fragment and/or query from a filesystem target. */
export function splitTarget(target) {
  const s = String(target ?? '');
  const hash = s.indexOf('#');
  const query = s.indexOf('?');
  const cut = Math.min(
    hash === -1 ? s.length : hash,
    query === -1 ? s.length : query,
  );
  // Extract each trailing component independently so both URL order
  // (`path?query#fragment`) and markdown order (`path#anchor?x=1`) work.
  const queryEnd = hash === -1 ? s.length : hash;
  const queryValue = query === -1 ? '' : s.slice(query + 1, queryEnd > query ? queryEnd : undefined);
  const fragEnd = query === -1 ? s.length : query;
  const fragRaw = hash === -1 ? '' : s.slice(hash + 1, fragEnd > hash ? fragEnd : undefined);
  const fragment = decodeURIComponent(fragRaw.split('&')[0]);
  return { pathname: s.slice(0, cut), fragment, query: queryValue };
}

/**
 * Resolve links found in `files`.
 *
 * @param {string[]} files absolute paths of the markdown files to scan
 * @param {object} opts
 *   root            base directory for `/absolute` style paths (default cwd)
 *   checkHttp       whether to fetch http(s) links (default false)
 *   timeoutMs       fetch timeout when checkHttp is on
 * @returns { broken[], skipped[], checked, filesScanned }
 */
export async function resolveAll(files, opts = {}) {
  const root = path.resolve(opts.root ?? process.cwd());
  const checkHttp = opts.checkHttp === true;
  const timeoutMs = opts.timeoutMs ?? 8000;

  const contents = new Map();
  const headingsCache = new Map();
  const inScope = new Set(files.map((f) => path.resolve(f)));

  for (const file of files) {
    try {
      contents.set(path.resolve(file), fs.readFileSync(file, 'utf8'));
    } catch (e) {
      contents.set(path.resolve(file), null);
    }
  }
  const headingsOf = (file) => {
    if (!headingsCache.has(file)) {
      const text = contents.get(file);
      headingsCache.set(file, new Set(text === null ? [] : extractHeadings(text).map((h) => h.slug)));
    }
    return headingsCache.get(file);
  };

  const broken = [];
  const skipped = [];
  let checked = 0;

  for (const file of files) {
    const abs = path.resolve(file);
    const text = contents.get(abs);
    if (text === null) {
      broken.push({ file, line: 1, target: '(file)', reason: 'unreadable', message: '文件无法读取' });
      continue;
    }
    const { links } = await import('./parse.js').then((m) => m.extractLinks(text));
    for (const link of links) {
      const base = { file, line: link.line, col: link.col, target: link.target, text: link.text };

      if (link.kind === 'reference' && link.unresolvedRef) {
        broken.push({ ...base, reason: 'unresolved-reference', message: `未定义的引用 [${link.unresolvedRef}]` });
        continue;
      }
      if (link.kind === 'empty') {
        broken.push({ ...base, reason: 'empty', message: '空的链接目标' });
        continue;
      }
      if (link.kind === 'mailto' || link.kind === 'scheme' || link.kind === 'protocol-relative') {
        skipped.push({ ...base, reason: link.kind });
        continue;
      }

      if (link.kind === 'http') {
        if (!checkHttp) {
          skipped.push({ ...base, reason: 'http-not-requested' });
          continue;
        }
        checked++;
        const result = await probeHttp(link.target, timeoutMs);
        if (!result.ok) broken.push({ ...base, reason: 'http', message: result.message });
        continue;
      }

      if (link.kind === 'anchor') {
        checked++;
        const slug = link.target.slice(1);
        if (!headingsOf(abs).has(slug)) {
          broken.push({ ...base, reason: 'anchor', message: `本文档中没有锚点 #${slug}` });
        }
        continue;
      }

      // path (relative or absolute)
      checked++;
      const { pathname, fragment } = splitTarget(link.target);
      if (pathname === '' && fragment) {
        // `#anchor` was already handled; a bare `#` is empty.
        if (!headingsOf(abs).has(fragment)) {
          broken.push({ ...base, reason: 'anchor', message: `本文档中没有锚点 #${fragment}` });
        }
        continue;
      }
      const resolved = path.resolve(pathname.startsWith('/') ? path.join(root, pathname) : path.dirname(abs), pathname || '.');
      let stat = null;
      try { stat = fs.statSync(resolved); } catch { /* handled below */ }
      if (!stat) {
        broken.push({ ...base, reason: 'missing-file', message: `文件不存在: ${path.relative(root, resolved) || resolved}` });
        continue;
      }
      if (stat.isDirectory()) {
        // Directory links usually mean README.md inside it.
        const readme = path.join(resolved, 'README.md');
        if (!fs.existsSync(readme)) {
          broken.push({ ...base, reason: 'directory', message: `目录链接且无 README.md: ${path.relative(root, resolved)}` });
          continue;
        }
        const targetFile = path.resolve(readme);
        if (fragment && !headingsOf(targetFile).has(fragment)) {
          broken.push({ ...base, reason: 'anchor', message: `${path.relative(root, targetFile)} 中没有锚点 #${fragment}` });
        }
        continue;
      }
      // Target is a file. Verify anchor when both sides are markdown.
      const isMarkdown = /\.(md|markdown|mdown)$/i.test(resolved);
      if (fragment && isMarkdown) {
        let targetFile = path.resolve(resolved);
        if (!inScope.has(targetFile)) {
          // Read on demand, outside the initial scan set.
          try { contents.set(targetFile, fs.readFileSync(targetFile, 'utf8')); }
          catch { contents.set(targetFile, null); }
        }
        if (!headingsOf(targetFile).has(fragment)) {
          broken.push({ ...base, reason: 'anchor', message: `${path.relative(root, targetFile)} 中没有锚点 #${fragment}` });
        }
      }
    }
  }

  return { broken, skipped, checked, filesScanned: files.length };
}

/** HEAD then GET fallback; returns { ok, message }. */
async function probeHttp(target, timeoutMs) {
  for (const method of ['HEAD', 'GET']) {
    try {
      const res = await fetch(target, {
        method,
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'User-Agent': 'md-linkcheck/0.1' },
      });
      if (res.ok) { try { await res.body?.cancel(); } catch {} return { ok: true }; }
      if (method === 'HEAD' && (res.status === 405 || res.status === 403)) continue;
      return { ok: false, message: `HTTP ${res.status}` };
    } catch (e) {
      if (method === 'HEAD') continue;
      return { ok: false, message: `请求失败: ${e.message}` };
    }
  }
  return { ok: false, message: '请求失败' };
}
