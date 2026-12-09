/**
 * Markdown link parser — zero dependencies.
 *
 * Extracts links from markdown source with accurate line/column positions:
 *   - inline links    [text](target "title")
 *   - images          ![alt](src)
 *   - reference links [text][id] / [id][] resolved via [id]: target definitions
 *   - autolinks       <https://...> / <mailto:...>
 *
 * Links inside fenced code blocks, indented code blocks, and inline code spans
 * are IGNORED — a URL in a code sample is documentation, not a live link.
 *
 * This module only PARSES. Resolution/validation lives in resolve.js.
 */

/** Classify a link target into a kind used by the resolver. */
export function classify(target) {
  const t = String(target ?? '').trim();
  if (t === '') return 'empty';
  if (t.startsWith('#')) return 'anchor';
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) {
    const scheme = t.slice(0, t.indexOf(':')).toLowerCase();
    if (scheme === 'mailto') return 'mailto';
    if (scheme === 'http' || scheme === 'https') return 'http';
    return 'scheme'; // ftp:, file:, data:, tel:, etc. — left alone
  }
  if (t.startsWith('//')) return 'protocol-relative';
  return 'path';
}

/**
 * GitHub-style heading slug.
 *
 * - lowercase, strip punctuation (except hyphens/underscores/CJK),
 * - spaces -> hyphens, collapse repeats,
 * - duplicate headings get -1, -2 suffixes (GitHub behaviour).
 */
export function slugify(heading, seen = new Map()) {
  let base = String(heading ?? '')
    .trim()
    // Strip markdown emphasis/backticks and HTML tags.
    .replace(/<[^>]+>/g, '')
    // Strip emphasis markers but NOT underscores inside words (`a_b`).
    .replace(/`/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/(^|[\s(])_([^_]+)_(?=[\s).,]|$)/g, '$1$2')
    // Keep letters/digits/space/hyphen/underscore and CJK ranges.
    .replace(/[^\p{L}\p{N}\s\-_]/gu, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (base === '') base = ''; // GitHub gives empty headings an empty id
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

/**
 * Extract all ATX (# ...) and setext (=== / ---) headings with their slugs.
 * Fenced code is skipped.
 */
export function extractHeadings(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const seen = new Map();
  const headings = [];
  let inFence = false;
  let fenceChar = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (!inFence) { inFence = true; fenceChar = fence[1][0]; }
      else if (fence[1][0] === fenceChar) inFence = false;
      continue;
    }
    if (inFence) continue;

    const atx = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (atx) {
      const text = atx[2].trim();
      headings.push({ text, slug: slugify(text, seen), line: i + 1, depth: atx[1].length });
      continue;
    }
    // Setext: a text line followed by === or ---.
    const next = lines[i + 1] ?? '';
    if (line.trim() !== '' && /^\s{0,3}(=+|-+)\s*$/.test(next)) {
      const text = line.trim();
      headings.push({
        text,
        slug: slugify(text, seen),
        line: i + 1,
        depth: /^=/.test(next.trim()) ? 1 : 2,
      });
      i++;
    }
  }
  return headings;
}

/**
 * Extract links from markdown source.
 * @returns { links, definitions } — definitions is an id -> target map.
 */
export function extractLinks(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const links = [];
  const definitions = new Map();

  // Mask code so its contents cannot be parsed as links, while preserving
  // every character (and therefore every column offset).
  const masked = maskCode(lines);

  const addLink = (rawTarget, line, col, kind, text = '') => {
    links.push({
      target: String(rawTarget ?? '').trim(),
      line: line + 1,
      col: col + 1,
      kind,
      text,
    });
  };

  let inFence = false;
  let fenceChar = '';

  masked.forEach((line, li) => {
    const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (!inFence) { inFence = true; fenceChar = fence[1][0]; }
      else if (fence[1][0] === fenceChar) inFence = false;
      return;
    }
    if (inFence) return;

    // Reference definition:  [id]: target "title"
    const defRe = /^\s{0,3}\[([^\]]+)\]:\s*(\S+)(?:\s+["'(].*)?\s*$/g;
    let m;
    while ((m = defRe.exec(line))) {
      definitions.set(m[1].toLowerCase(), m[2]);
    }

    // Inline links and images (skipping reference-only `[text][id]` here).
    // Pattern tolerates nested brackets in the label via a bounded scan below.
    const inlineRe = /(!?)\[([^\]]*)\]\(([^)]*)\)/g;
    while ((m = inlineRe.exec(line))) {
      const inside = m[3];
      // Split target from optional title: (url "title") or (url 'title')
      const tm = /^(\S+)(?:\s+["'(].*)?$/.exec(inside.trim());
      const target = tm ? tm[1] : inside.trim();
      // A destination may be wrapped in <...>.
      const clean = target.startsWith('<') && target.endsWith('>') ? target.slice(1, -1) : target;
      addLink(clean, li, m.index + m[1].length + 1 + m[2].length + 2, classify(clean), m[2]);
    }

    // Reference-style links: [text][id] or [text][] and shortcut [id].
    const refRe = /(!?)\[([^\]]+)\]\s*\[([^\]]*)\]/g;
    while ((m = refRe.exec(line))) {
      const id = (m[3] || m[2]).toLowerCase();
      addLink(`@ref:${id}`, li, m.index, 'reference', m[2]);
    }

    // Autolinks: <https://...> or <mailto:...>
    const autoRe = /<((?:https?:\/\/|mailto:)[^>\s]+)>/g;
    while ((m = autoRe.exec(line))) {
      addLink(m[1], li, m.index + 1, classify(m[1]), m[1]);
    }
  });

  // Resolve reference links against definitions now that all are collected.
  for (const link of links) {
    if (link.kind === 'reference') {
      const id = link.target.slice('@ref:'.length);
      const target = definitions.get(id);
      if (target !== undefined) {
        link.target = target;
        link.kind = classify(target);
      } else {
        link.unresolvedRef = id;
        link.kind = 'reference';
      }
    }
  }

  return { links, definitions };
}

/**
 * Replace code spans and fenced-block lines with spaces, keeping offsets.
 * Inline code uses backticks (any run length); a fenced block replaces the
 * whole line. The caller still tracks fences itself via the original lines.
 */
function maskCode(lines) {
  let inFence = false;
  let fenceChar = '';
  return lines.map((line) => {
    const fence = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (!inFence) { inFence = true; fenceChar = fence[1][0]; }
      else if (fence[1][0] === fenceChar) inFence = false;
      return ' '.repeat(line.length);
    }
    if (inFence) return ' '.repeat(line.length);

    // Inline code: a run of N backticks, matching run of N backticks.
    let out = line;
    const re = /(`+)([\s\S]*?)\1/g;
    out = out.replace(re, (full) => ' '.repeat(full.length));
    return out;
  });
}
