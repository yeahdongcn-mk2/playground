/**
 * Static HTML renderer for the build-time playbook (#2164 t2).
 *
 * `renderPlaybookPage({ content, basePath })` turns a `PlaybookContent` value
 * into one complete, self-contained HTML document. It only walks the content
 * contract from `./types`: it never checks facts, never fills in missing
 * entries and never mutates the input. Chapters and entries are emitted in the
 * canonical `sortPlaybookChapters` / `sortPlaybookEntries` order, every content
 * string is escaped, and the page carries its styles inline so it needs no
 * client script, external stylesheet, font or network request.
 *
 * The return-to-arcade link is built from `basePath` (default `/`) using the
 * same validation and normalization as the Pages deployment contract, so a
 * `/playground/` build keeps that link inside the published base. Content
 * links are rebased into the same base and rejected when they would leave it;
 * SPA hash routes (`#/...`) are emitted as `${basePath}#/...` so they land on
 * the site's SPA entry under any deployment base, while table of contents and
 * in-page anchor links stay as `#id` fragments. Output is a pure function of
 * the arguments: no timestamps, random numbers, absolute paths or module state
 * can change the bytes between two renders.
 */

import { resolvePagesBasePath } from '../lib/pages-deploy.mjs';
import {
  playbookAnchorHref,
  sortPlaybookChapters,
  sortPlaybookEntries,
  type PlaybookBodyBlock,
  type PlaybookChapter,
  type PlaybookContent,
  type PlaybookEntry,
} from './types';

/** Input accepted by {@link renderPlaybookPage}. */
export interface RenderPlaybookPageOptions {
  /** Content to render; the value is read but never mutated. */
  readonly content: PlaybookContent;
  /**
   * Deployment base path for site links. Defaults to `/`, and accepts the
   * same values as `PAGES_BASE_PATH` (for example `/playground/`).
   */
  readonly basePath?: string;
}

/** Raised when the renderer receives a value outside the content contract. */
export class PlaybookRenderError extends Error {
  /** @param {string} message */
  constructor(message: string) {
    super(message);
    this.name = 'PlaybookRenderError';
  }
}

/** Fixed document title; `PlaybookContent` deliberately has no title field. */
const PAGE_TITLE = '玩法手册';

/** Fixed label used for the table of contents heading and landmark. */
const TOC_LABEL = '目录';

/** Dummy origin used only to resolve and validate internal content links. */
const LINK_VALIDATION_ORIGIN = 'https://playbook.invalid';

/** Visible label of the link back to the arcade hub. */
const BACK_LINK_LABEL = '返回街机厅';

/**
 * Inline skeleton styles; no external stylesheet, font or asset reference.
 *
 * The palette is the app's dark theme (same tokens as `src/styles/app.css`)
 * unconditionally, so the page is dark regardless of `prefers-color-scheme`.
 * Narrow viewports (down to 320px) rely on `overflow-wrap` so titles, the
 * table of contents and prose wrap instead of widening the page, while tables
 * and code scroll horizontally inside their own wrappers.
 */
const STYLES = `:root {
  color-scheme: dark;
  --bg: #070b14;
  --bg-deep: #04070e;
  --surface: #0b1220;
  --surface-2: #0f1a2c;
  --border: rgba(148, 163, 184, 0.14);
  --border-strong: rgba(148, 163, 184, 0.26);
  --text: #e2e8f0;
  --muted: #94a3b8;
  --accent: #67e8f9;
  --note-bg: rgba(34, 211, 238, 0.08);
  --note-border: rgba(34, 211, 238, 0.5);
  --code-bg: #0f1a2c;
}
* {
  box-sizing: border-box;
}
html {
  background: var(--bg);
  -webkit-text-size-adjust: 100%;
}
body {
  margin: 0;
  min-height: 100vh;
  color: var(--text);
  background:
    radial-gradient(circle at 12% -10%, rgba(34, 211, 238, 0.16), transparent 34rem),
    radial-gradient(circle at 92% 4%, rgba(240, 171, 252, 0.12), transparent 30rem),
    radial-gradient(circle at 50% 120%, rgba(163, 230, 53, 0.05), transparent 40rem),
    var(--bg);
  font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont,
    "Segoe UI", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif;
  line-height: 1.7;
  overflow-wrap: anywhere;
  word-break: break-word;
  -webkit-font-smoothing: antialiased;
}
.playbook-header,
.playbook-main {
  width: min(100%, 72rem);
  max-width: 100%;
  margin: 0 auto;
  padding: 1.25rem;
}
.playbook-header {
  padding-bottom: 0.25rem;
}
.playbook-back {
  color: var(--accent);
  text-decoration: none;
}
.playbook-back:hover,
.playbook-back:focus-visible {
  text-decoration: underline;
}
.playbook-header h1 {
  margin: 0.5rem 0 0;
  font-size: clamp(1.75rem, 4vw, 2.5rem);
  line-height: 1.25;
  overflow-wrap: anywhere;
}
.playbook-toc {
  max-width: 100%;
  margin: 0 0 2rem;
  padding: 1rem 1.25rem;
  border: 1px solid var(--border);
  border-radius: 0.75rem;
  background: var(--surface);
}
.playbook-toc h2 {
  margin: 0 0 0.5rem;
  font-size: 1rem;
  color: var(--muted);
}
.playbook-toc ol,
.playbook-toc ul {
  margin: 0;
  padding-left: 1.25rem;
}
.playbook-toc a {
  color: var(--accent);
  overflow-wrap: anywhere;
}
.playbook-chapter {
  margin: 0 0 2.5rem;
  padding-top: 0.5rem;
  border-top: 1px solid var(--border);
}
.playbook-chapter > h2 {
  margin: 0.75rem 0 0.5rem;
  font-size: 1.5rem;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.playbook-summary {
  margin: 0 0 1rem;
  color: var(--muted);
}
.playbook-entry {
  margin: 1.25rem 0;
  padding: 0 0 0 1rem;
  border-left: 3px solid var(--border);
}
.playbook-entry > h3 {
  margin: 0 0 0.5rem;
  font-size: 1.15rem;
  overflow-wrap: anywhere;
}
.playbook-entry p {
  margin: 0.6rem 0;
  overflow-wrap: anywhere;
}
.playbook-list,
.playbook-links {
  margin: 0.6rem 0;
  padding-left: 1.5rem;
}
.playbook-links a {
  color: var(--accent);
}
.playbook-table-wrap {
  max-width: 100%;
  margin: 0.75rem 0;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}
.playbook-table {
  width: 100%;
  border-collapse: collapse;
  background: var(--surface);
}
.playbook-table caption {
  margin-bottom: 0.4rem;
  color: var(--muted);
  text-align: left;
}
.playbook-table th,
.playbook-table td {
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
}
.playbook-code {
  max-width: 100%;
  margin: 0.75rem 0;
  padding: 0.75rem 1rem;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  border-radius: 0.5rem;
  background: var(--code-bg);
  font-size: 0.9rem;
  line-height: 1.5;
}
.playbook-code code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.playbook-note {
  margin: 0.75rem 0;
  padding: 0.6rem 0.9rem;
  border-left: 4px solid var(--note-border);
  border-radius: 0.25rem;
  background: var(--note-bg);
  overflow-wrap: anywhere;
}
@media (max-width: 40rem) {
  .playbook-header,
  .playbook-main {
    padding: 0.9rem;
  }
  .playbook-toc {
    padding: 0.85rem 0.9rem;
  }
  .playbook-toc ol,
  .playbook-toc ul {
    padding-left: 1rem;
  }
  .playbook-entry {
    padding-left: 0.75rem;
  }
  .playbook-table th,
  .playbook-table td {
    padding: 0.35rem 0.45rem;
  }
}`;

/**
 * Escape one content string for use in HTML text or a quoted attribute.
 *
 * `&` is replaced first so ampersands introduced by the later replacements
 * are never escaped a second time.
 */
export function escapePlaybookHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Canonical, sorted chapter + entry pairs without touching the input. */
interface OrderedPlaybookChapter {
  readonly chapter: PlaybookChapter;
  readonly entries: readonly PlaybookEntry[];
}

function orderChapters(content: PlaybookContent): readonly OrderedPlaybookChapter[] {
  if (!Array.isArray(content?.chapters)) {
    throw new PlaybookRenderError('playbook content must provide a chapters array');
  }
  return sortPlaybookChapters(content.chapters).map((chapter) => ({
    chapter,
    entries: sortPlaybookEntries(chapter.entries),
  }));
}

/** Whether one resolved pathname stays inside the deployment base. */
function isWithinBase(basePath: string, pathname: string): boolean {
  if (pathname === basePath) return true;
  if (basePath !== '/' && pathname === basePath.slice(0, -1)) return true;
  return pathname.startsWith(basePath);
}

/**
 * Validate one candidate link by resolving it like a browser would.
 *
 * The resolved target must stay on the validation origin (so scheme tricks,
 * protocol-relative URLs and backslash forms cannot leave the site) and its
 * pathname must stay under the deployment base (so `..` or percent-encoded
 * dot segments cannot climb out).
 */
function assertSiteTarget(
  href: string,
  candidate: string,
  basePath: string,
): void {
  let resolved: URL;
  try {
    resolved = new URL(
      candidate,
      `${LINK_VALIDATION_ORIGIN}${basePath}playbook/`,
    );
  } catch {
    throw new PlaybookRenderError(
      `playbook links must stay inside the site: ${href}`,
    );
  }
  if (
    resolved.origin !== LINK_VALIDATION_ORIGIN ||
    !isWithinBase(basePath, resolved.pathname)
  ) {
    throw new PlaybookRenderError(
      `playbook links must stay inside the site: ${href}`,
    );
  }
}

/**
 * Resolve one content link href into a safe, base-aware target.
 *
 * - Hash routes (`#/...`) address the site's SPA entry and are emitted as
 *   `${basePath}#/...`, so `/` and `/playground/` builds both land on the
 *   same shell route instead of a fragment of the static playbook page.
 * - Other in-page fragments (`#...`, for example `#game-snake`) stay on the
 *   playbook page unchanged.
 * - Root-relative site paths are rebased under the deployment base path.
 * - Relative paths stay relative (they resolve inside the page's base).
 * - Protocol-relative URLs, any scheme (`https:`, `javascript:`, ...) and
 *   paths that escape the base through `..` segments are rejected because
 *   `PlaybookLink` is defined as an internal link.
 */
function resolvePlaybookHref(href: string, basePath: string): string {
  if (href.startsWith('#/')) return `${basePath}${href}`;
  if (href.startsWith('#')) return href;
  if (href.startsWith('//')) {
    throw new PlaybookRenderError(
      `playbook links must stay inside the site: ${href}`,
    );
  }
  if (href.startsWith('/')) {
    let candidate = href;
    if (basePath !== '/') {
      const baseWithoutTrailingSlash = basePath.slice(0, -1);
      if (href === baseWithoutTrailingSlash) {
        candidate = basePath;
      } else if (!href.startsWith(basePath)) {
        candidate = `${basePath}${href.slice(1)}`;
      }
    }
    assertSiteTarget(href, candidate, basePath);
    return candidate;
  }
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(href.trimStart());
  if (scheme) {
    throw new PlaybookRenderError(
      `playbook links must stay inside the site: ${href}`,
    );
  }
  assertSiteTarget(href, href, basePath);
  return href;
}

/** Render one block as a list of structural HTML lines. */
function renderBlockLines(block: PlaybookBodyBlock, basePath: string): string[] {
  switch (block.kind) {
    case 'paragraph':
      return [`<p>${escapePlaybookHtml(block.text)}</p>`];
    case 'list': {
      const tag = block.ordered === true ? 'ol' : 'ul';
      const lines = [`<${tag} class="playbook-list">`];
      for (const item of block.items) {
        lines.push(`  <li>${escapePlaybookHtml(item)}</li>`);
      }
      lines.push(`</${tag}>`);
      return lines;
    }
    case 'links': {
      const lines = ['<ul class="playbook-links">'];
      for (const link of block.items) {
        const href = resolvePlaybookHref(link.href, basePath);
        lines.push(
          `  <li><a href="${escapePlaybookHtml(href)}">${escapePlaybookHtml(link.label)}</a></li>`,
        );
      }
      lines.push('</ul>');
      return lines;
    }
    case 'table': {
      const lines = ['<div class="playbook-table-wrap">', '<table class="playbook-table">'];
      if (block.caption !== undefined) {
        lines.push(`  <caption>${escapePlaybookHtml(block.caption)}</caption>`);
      }
      lines.push('  <thead>');
      const headers = block.columns
        .map((column) => `<th scope="col">${escapePlaybookHtml(column)}</th>`)
        .join('');
      lines.push(`    <tr>${headers}</tr>`);
      lines.push('  </thead>');
      lines.push('  <tbody>');
      for (const row of block.rows) {
        const cells = row
          .map((cell) => `<td>${escapePlaybookHtml(cell)}</td>`)
          .join('');
        lines.push(`    <tr>${cells}</tr>`);
      }
      lines.push('  </tbody>');
      lines.push('</table>');
      lines.push('</div>');
      return lines;
    }
    case 'code':
      return [
        `<pre class="playbook-code"><code>${escapePlaybookHtml(block.text)}</code></pre>`,
      ];
    case 'note':
      return [`<aside class="playbook-note">${escapePlaybookHtml(block.text)}</aside>`];
    default: {
      const unsupported: never = block;
      throw new PlaybookRenderError(
        `unsupported playbook block kind: ${JSON.stringify(unsupported)}`,
      );
    }
  }
}

function appendBlock(
  lines: string[],
  block: PlaybookBodyBlock,
  indent: string,
  basePath: string,
): void {
  for (const line of renderBlockLines(block, basePath)) {
    lines.push(`${indent}${line}`);
  }
}

function appendTableOfContents(
  lines: string[],
  chapters: readonly OrderedPlaybookChapter[],
): void {
  lines.push(`  <nav class="playbook-toc" aria-label="${TOC_LABEL}">`);
  lines.push(`    <h2>${TOC_LABEL}</h2>`);
  lines.push('    <ol class="playbook-toc-list">');
  for (const { chapter, entries } of chapters) {
    const chapterLink = `<a href="${escapePlaybookHtml(playbookAnchorHref(chapter.id))}">${escapePlaybookHtml(chapter.title)}</a>`;
    if (entries.length === 0) {
      lines.push(`      <li>${chapterLink}</li>`);
      continue;
    }
    lines.push(`      <li>${chapterLink}`);
    lines.push('        <ul class="playbook-toc-entries">');
    for (const entry of entries) {
      lines.push(
        `          <li><a href="${escapePlaybookHtml(playbookAnchorHref(entry.id))}">${escapePlaybookHtml(entry.title)}</a></li>`,
      );
    }
    lines.push('        </ul>');
    lines.push('      </li>');
  }
  lines.push('    </ol>');
  lines.push('  </nav>');
}

function appendChapter(
  lines: string[],
  { chapter, entries }: OrderedPlaybookChapter,
  basePath: string,
): void {
  lines.push(
    `    <section class="playbook-chapter" id="${escapePlaybookHtml(chapter.id)}">`,
  );
  lines.push(`      <h2>${escapePlaybookHtml(chapter.title)}</h2>`);
  if (chapter.summary !== undefined) {
    lines.push(
      `      <p class="playbook-summary">${escapePlaybookHtml(chapter.summary)}</p>`,
    );
  }
  for (const entry of entries) {
    lines.push(
      `      <section class="playbook-entry" id="${escapePlaybookHtml(entry.id)}">`,
    );
    lines.push(`        <h3>${escapePlaybookHtml(entry.title)}</h3>`);
    for (const block of entry.blocks) {
      appendBlock(lines, block, '        ', basePath);
    }
    lines.push('      </section>');
  }
  lines.push('    </section>');
}

/**
 * Render one complete static playbook page.
 *
 * @param options content and deployment base path
 * @returns the complete HTML document as one deterministic string
 */
export function renderPlaybookPage(options: RenderPlaybookPageOptions): string {
  const { content, basePath } = options;
  const resolvedBasePath = resolvePagesBasePath({
    PAGES_BASE_PATH: basePath ?? '',
  });
  const chapters = orderChapters(content);

  const lines: string[] = [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    `  <title>${PAGE_TITLE}</title>`,
    '  <style>',
    STYLES,
    '  </style>',
    '</head>',
    '<body>',
    '  <header class="playbook-header">',
    `    <a class="playbook-back" href="${escapePlaybookHtml(resolvedBasePath)}">← ${BACK_LINK_LABEL}</a>`,
    `    <h1>${PAGE_TITLE}</h1>`,
    '  </header>',
    '  <main class="playbook-main">',
  ];
  appendTableOfContents(lines, chapters);
  lines.push('    <div class="playbook-chapters">');
  for (const ordered of chapters) {
    appendChapter(lines, ordered, resolvedBasePath);
  }
  lines.push('    </div>');
  lines.push('  </main>');
  lines.push('</body>');
  lines.push('</html>');
  return `${lines.join('\n')}\n`;
}
