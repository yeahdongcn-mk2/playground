import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  PlaybookRenderError,
  escapePlaybookHtml,
  renderPlaybookPage,
} from '../../scripts/playbook/render';
import { PLAYBOOK_GAMES_CONTENT } from '../../scripts/playbook/content/games';
import { PLAYBOOK_SYSTEM_CONTENT } from '../../scripts/playbook/content/system';
import { PagesDeployError } from '../../scripts/lib/pages-deploy.mjs';
import {
  PLAYBOOK_BODY_BLOCK_KINDS,
  type PlaybookBodyBlock,
  type PlaybookContent,
} from '../../scripts/playbook/types';

/**
 * Contract tests for the playbook static HTML renderer (#2164 t2).
 *
 * The renderer is a pure function from `PlaybookContent` plus a base path to
 * one complete, self-contained HTML document. These assertions pin the empty
 * skeleton, the six game and seven system anchors, the canonical chapter and
 * entry order, every body block kind, HTML escaping of every content string,
 * base-path containment, the absence of script or external resources, the
 * unconditional dark palette and narrow-screen wrap/scroll rules, and
 * byte-identical repeat renders.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const EMPTY_CONTENT: PlaybookContent = { chapters: [] };

const ALL_SKELETON_CONTENT: PlaybookContent = {
  chapters: [
    ...PLAYBOOK_GAMES_CONTENT.chapters,
    ...PLAYBOOK_SYSTEM_CONTENT.chapters,
  ],
};

const EXPECTED_GAME_CHAPTER_IDS = [
  'game-snake',
  'game-tetris',
  'game-2048',
  'game-breakout',
  'game-minesweeper',
  'game-zhen-sha',
] as const;

const EXPECTED_SYSTEM_CHAPTER_IDS = [
  'system-daily',
  'system-records',
  'system-achievements',
  'system-ghosts',
  'system-save',
  'system-settings',
  'system-offline',
] as const;

/** Raw `href` attribute values in document order. */
function extractHrefs(html: string): string[] {
  return [...html.matchAll(/\shref="([^"]*)"/g)].map((match) => match[1] ?? '');
}

/** Section ids of one class in document order, independent of attribute order. */
function extractSectionIds(html: string, className: string): string[] {
  return [
    ...html.matchAll(
      new RegExp(`<section\\b[^>]*class="${className}"[^>]*>`, 'g'),
    ),
  ].map((match) => /\bid="([^"]+)"/.exec(match[0])?.[1] ?? '');
}

/** Chapter section ids in document order. */
function extractChapterIds(html: string): string[] {
  return extractSectionIds(html, 'playbook-chapter');
}

/** Entry section ids in document order. */
function extractEntryIds(html: string): string[] {
  return extractSectionIds(html, 'playbook-entry');
}

/** The table of contents fragment, without the surrounding document. */
function extractToc(html: string): string {
  const start = html.indexOf('<nav class="playbook-toc"');
  const end = html.indexOf('</nav>', start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return html.slice(start, end);
}

/** Assert the document loads no script, stylesheet, font or network target. */
function expectSelfContainedDocument(html: string): void {
  expect(html).toMatch(/<style>[\s\S]*<\/style>/);
  expect(html).not.toMatch(/<script/i);
  expect(html).not.toMatch(/<link\b/i);
  expect(html).not.toMatch(/<iframe\b/i);
  expect(html).not.toMatch(/@import\b/i);
  expect(html).not.toMatch(/url\s*\(/i);
  expect(html).not.toMatch(/https?:\/\//i);
  expect(html).not.toMatch(/\bfetch\b/i);
  expect(html).not.toMatch(/XMLHttpRequest/);
}

/** The single inline `<style>` contents of a rendered document. */
function extractStyles(html: string): string {
  const match = /<style>([\s\S]*?)<\/style>/.exec(html);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The body of one top-level CSS rule, selected by its exact selector text. */
function cssRule(styles: string, selector: string): string {
  const match = new RegExp(`(?:^|\\n)${escapeRegExp(selector)} \\{`).exec(styles);
  expect(match).not.toBeNull();
  const start = match?.index ?? 0;
  const end = styles.indexOf('}', start);
  expect(end).toBeGreaterThan(start);
  return styles.slice(start, end + 1);
}

/** Value of one CSS custom property declaration, or undefined when absent. */
function cssVariable(css: string, name: string): string | undefined {
  return new RegExp(`${escapeRegExp(name)}:\\s*([^;]+);`).exec(css)?.[1]?.trim();
}

describe('playbook renderer empty skeleton', () => {
  it('renders a complete self-contained document with inline styles and back link', () => {
    const html = renderPlaybookPage({ content: EMPTY_CONTENT, basePath: '/' });

    expect(html.startsWith('<!DOCTYPE html>\n')).toBe(true);
    expect(html.trimEnd().endsWith('</html>')).toBe(true);
    expect(html).toContain('<html lang="zh-CN">');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain(
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
    );
    expect(html).toMatch(/<title>[^<]*玩法手册[^<]*<\/title>/);
    expect(html).toContain('<style>');
    expect(html).toContain('</style>');
    expect(html).toContain('<h1>玩法手册</h1>');
    expect(html).toContain('class="playbook-back" href="/"');
    expect(html).toContain('返回街机厅');
    expect(html).toContain('<main class="playbook-main">');
    expect(html).toContain('aria-label="目录"');
    expect(html).not.toContain('<section');
  });

  it('defaults the base path to / and keeps the complete empty document deterministic', () => {
    const withoutBase = renderPlaybookPage({ content: EMPTY_CONTENT });
    const rootBase = renderPlaybookPage({ content: EMPTY_CONTENT, basePath: '/' });

    expect(withoutBase).toBe(rootBase);
    expect(withoutBase).toContain('class="playbook-back" href="/"');
  });
});

describe('playbook renderer anchors and table of contents', () => {
  it('renders all six game and seven system chapter anchors', () => {
    const html = renderPlaybookPage({
      content: ALL_SKELETON_CONTENT,
      basePath: '/',
    });

    for (const id of [...EXPECTED_GAME_CHAPTER_IDS, ...EXPECTED_SYSTEM_CHAPTER_IDS]) {
      expect(html).toContain(`id="${id}"`);
      expect(html).toContain(`href="#${id}"`);
    }
    expect(extractChapterIds(html)).toEqual([
      'game-snake',
      'system-daily',
      'game-tetris',
      'system-records',
      'game-2048',
      'system-achievements',
      'game-breakout',
      'system-ghosts',
      'game-minesweeper',
      'system-save',
      'game-zhen-sha',
      'system-settings',
      'system-offline',
    ]);
  });

  it('links every chapter and entry from the table of contents', () => {
    const content: PlaybookContent = {
      chapters: [
        {
          id: 'game-snake',
          order: 0,
          title: '贪食蛇',
          entries: [
            { id: 'game-snake-controls', order: 0, title: '键位', blocks: [] },
            { id: 'game-snake-score', order: 1, title: '计分', blocks: [] },
          ],
        },
        {
          id: 'system-save',
          order: 1,
          title: '存档',
          entries: [],
        },
      ],
    };
    const html = renderPlaybookPage({ content, basePath: '/' });
    const toc = extractToc(html);

    for (const id of [
      'game-snake',
      'game-snake-controls',
      'game-snake-score',
      'system-save',
    ]) {
      expect(toc).toContain(`href="#${id}"`);
      expect(html).toContain(`id="${id}"`);
    }
  });
});

describe('playbook renderer canonical ordering', () => {
  const unsortedContent: PlaybookContent = {
    chapters: [
      {
        id: 'chapter-b',
        order: 1,
        title: '章节 B',
        entries: [
          { id: 'entry-b', order: 1, title: '条目 B', blocks: [] },
          { id: 'entry-a', order: 1, title: '条目 A', blocks: [] },
          { id: 'entry-zero', order: 0, title: '条目 0', blocks: [] },
        ],
      },
      { id: 'chapter-c', order: 1, title: '章节 C', entries: [] },
      { id: 'chapter-a', order: 0, title: '章节 A', entries: [] },
    ],
  };

  it('sorts chapters and entries by order then id without mutating the input', () => {
    const before = structuredClone(unsortedContent);
    const html = renderPlaybookPage({ content: unsortedContent, basePath: '/' });

    expect(extractChapterIds(html)).toEqual([
      'chapter-a',
      'chapter-b',
      'chapter-c',
    ]);
    expect(extractEntryIds(html)).toEqual([
      'entry-zero',
      'entry-a',
      'entry-b',
    ]);
    expect(structuredClone(unsortedContent)).toEqual(before);
    expect(unsortedContent.chapters.map((chapter) => chapter.id)).toEqual([
      'chapter-b',
      'chapter-c',
      'chapter-a',
    ]);
    expect(unsortedContent.chapters[0]?.entries.map((entry) => entry.id)).toEqual([
      'entry-b',
      'entry-a',
      'entry-zero',
    ]);
  });

  it('renders the same sorted order in the table of contents as in the chapters', () => {
    const html = renderPlaybookPage({ content: unsortedContent, basePath: '/' });
    const toc = extractToc(html);
    const tocHrefs = extractHrefs(toc);

    expect(tocHrefs).toEqual([
      '#chapter-a',
      '#chapter-b',
      '#entry-zero',
      '#entry-a',
      '#entry-b',
      '#chapter-c',
    ]);
  });
});

describe('playbook renderer HTML escaping', () => {
  const hostile = `<script>alert("x")</script> & 'A' > B`;
  const escapedHostile = escapePlaybookHtml(hostile);

  it('escapes the ampersand, angle brackets and both quote characters', () => {
    expect(escapePlaybookHtml(`<>"'&`)).toBe('&lt;&gt;&quot;&#39;&amp;');
    expect(escapedHostile).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;A&#39; &gt; B',
    );
    expect(escapePlaybookHtml('&lt;')).toBe('&amp;lt;');
  });

  it('escapes every content string in titles, summaries, prose, tables, links and blocks', () => {
    const content: PlaybookContent = {
      chapters: [
        {
          id: 'chapter-escape',
          order: 0,
          title: `chapter ${hostile}`,
          summary: `summary ${hostile}`,
          entries: [
            {
              id: 'entry-escape',
              order: 0,
              title: `entry ${hostile}`,
              blocks: [
                { kind: 'paragraph', text: `paragraph ${hostile}` },
                { kind: 'list', items: [`list ${hostile}`] },
                {
                  kind: 'links',
                  items: [
                    {
                      href: `/go?q=${hostile}`,
                      label: `link ${hostile}`,
                    },
                  ],
                },
                {
                  kind: 'table',
                  caption: `caption ${hostile}`,
                  columns: [`column ${hostile}`],
                  rows: [[`cell ${hostile}`]],
                },
                { kind: 'code', text: `code ${hostile}` },
                { kind: 'note', text: `note ${hostile}` },
              ],
            },
          ],
        },
      ],
    };
    const html = renderPlaybookPage({ content, basePath: '/' });

    for (const prefix of [
      'chapter ',
      'summary ',
      'entry ',
      'paragraph ',
      'list ',
      'link ',
      'caption ',
      'column ',
      'cell ',
      'code ',
      'note ',
    ]) {
      expect(html).toContain(`${prefix}${escapedHostile}`);
    }
    expect(html).toContain(
      `href="${escapePlaybookHtml(`/go?q=${hostile}`)}"`,
    );
    expect(html).not.toContain(hostile);
    expect(html).not.toContain('<script');
  });

  it('prevents a hostile href from breaking out of the attribute', () => {
    const content: PlaybookContent = {
      chapters: [
        {
          id: 'chapter-href',
          order: 0,
          title: '链接',
          entries: [
            {
              id: 'entry-href',
              order: 0,
              title: '链接',
              blocks: [
                {
                  kind: 'links',
                  items: [
                    {
                      href: 'x" onmouseover="alert(1)',
                      label: '点我',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const html = renderPlaybookPage({ content, basePath: '/' });

    expect(html).toContain(
      'href="x&quot; onmouseover=&quot;alert(1)"',
    );
    expect(html).not.toMatch(/\sonmouseover="[^"]*"/);
  });
});

describe('playbook renderer body blocks', () => {
  const blocks: readonly PlaybookBodyBlock[] = [
    { kind: 'paragraph', text: '一段正文' },
    { kind: 'list', items: ['无序一', '无序二'] },
    { kind: 'list', ordered: true, items: ['步骤一', '步骤二'] },
    {
      kind: 'links',
      items: [
        { href: '#/games/snake', label: '去玩贪食蛇' },
        { href: '#game-2048', label: '看 2048' },
      ],
    },
    {
      kind: 'table',
      caption: '键位',
      columns: ['按键', '动作'],
      rows: [
        ['↑', '向上'],
        ['↓', '向下'],
      ],
    },
    { kind: 'code', text: 'npm run build\n<code>' },
    { kind: 'note', text: '说明' },
  ];

  function contentWith(blockList: readonly PlaybookBodyBlock[]): PlaybookContent {
    return {
      chapters: [
        {
          id: 'chapter-blocks',
          order: 0,
          title: '块类型',
          entries: [
            {
              id: 'entry-blocks',
              order: 0,
              title: '全部块',
              blocks: blockList,
            },
          ],
        },
      ],
    };
  }

  it('covers every declared body block kind', () => {
    expect(new Set(blocks.map((block) => block.kind))).toEqual(
      new Set(PLAYBOOK_BODY_BLOCK_KINDS),
    );
    const html = renderPlaybookPage({ content: contentWith(blocks), basePath: '/' });
    for (const marker of [
      '<p>一段正文</p>',
      '<ul class="playbook-list">',
      '<ol class="playbook-list">',
      '<ul class="playbook-links">',
      '<table class="playbook-table">',
      '<pre class="playbook-code">',
      '<aside class="playbook-note">',
    ]) {
      expect(html).toContain(marker);
    }
  });

  it('renders paragraph, unordered list, ordered list and links blocks', () => {
    const html = renderPlaybookPage({ content: contentWith(blocks), basePath: '/' });

    expect(html).toContain('<p>一段正文</p>');
    expect(html).toContain('<ul class="playbook-list">');
    expect(html).toContain('<li>无序一</li>');
    expect(html).toContain('<li>无序二</li>');
    expect(html).toContain('<ol class="playbook-list">');
    expect(html).toContain('<li>步骤一</li>');
    expect(html).toContain('<li>步骤二</li>');
    expect(html).toContain(
      '<li><a href="/#/games/snake">去玩贪食蛇</a></li>',
    );
    expect(html).toContain('<li><a href="#game-2048">看 2048</a></li>');
  });

  it('renders table, code and note blocks with their content escaped', () => {
    const html = renderPlaybookPage({ content: contentWith(blocks), basePath: '/' });

    expect(html).toContain('<table class="playbook-table">');
    expect(html).toContain('<caption>键位</caption>');
    expect(html).toContain('<th scope="col">按键</th>');
    expect(html).toContain('<th scope="col">动作</th>');
    expect(html).toContain('<td>↑</td>');
    expect(html).toContain('<td>向下</td>');
    expect(html).toContain(
      '<pre class="playbook-code"><code>npm run build\n&lt;code&gt;</code></pre>',
    );
    expect(html).toContain(
      '<aside class="playbook-note">说明</aside>',
    );
  });

  it('renders the blocks in their declared order and omits an absent table caption', () => {
    const html = renderPlaybookPage({ content: contentWith(blocks), basePath: '/' });
    const markers = [
      '<p>一段正文</p>',
      '<ul class="playbook-list">',
      '<ol class="playbook-list">',
      '<ul class="playbook-links">',
      '<table class="playbook-table">',
      '<pre class="playbook-code">',
      '<aside class="playbook-note">',
    ];
    const positions = markers.map((marker) => {
      const position = html.indexOf(marker);
      expect(position).toBeGreaterThanOrEqual(0);
      return position;
    });
    expect(positions).toEqual([...positions].sort((a, b) => a - b));

    const noCaptionHtml = renderPlaybookPage({
      content: contentWith([
        {
          kind: 'table',
          columns: ['列'],
          rows: [['值']],
        },
      ]),
      basePath: '/',
    });
    expect(noCaptionHtml).toContain('<table class="playbook-table">');
    expect(noCaptionHtml).not.toContain('<caption>');
  });

  it('rejects an unknown block kind with a named render error', () => {
    const unknown = {
      kind: 'video',
      src: 'clip.webm',
    } as unknown as PlaybookBodyBlock;
    expect(() =>
      renderPlaybookPage({ content: contentWith([unknown]), basePath: '/' }),
    ).toThrow(PlaybookRenderError);
  });

  it('rejects content that does not provide a chapters array', () => {
    expect(() =>
      renderPlaybookPage({
        content: { chapters: null } as unknown as PlaybookContent,
        basePath: '/',
      }),
    ).toThrow(PlaybookRenderError);
  });

  it('omits the summary paragraph when a chapter has no summary', () => {
    const html = renderPlaybookPage({ content: contentWith(blocks), basePath: '/' });

    expect(html).not.toContain('class="playbook-summary"');
  });
});

describe('playbook renderer base path', () => {
  function linksContent(
    items: readonly { readonly href: string; readonly label: string }[],
  ): PlaybookContent {
    return {
      chapters: [
        {
          id: 'game-snake',
          order: 0,
          title: '贪食蛇',
          entries: [
            {
              id: 'game-snake-play',
              order: 0,
              title: '开始游戏',
              blocks: [{ kind: 'links', items }],
            },
          ],
        },
      ],
    };
  }

  const contentWithLinks = linksContent([
    { href: '#/games/snake', label: '去玩贪食蛇' },
    { href: '#game-snake', label: '回到贪食蛇章节' },
    { href: '/games/snake', label: '贪食蛇根路径' },
    { href: 'games/snake', label: '贪食蛇相对路径' },
  ]);

  for (const basePath of ['/', '/playground/'] as const) {
    it(`keeps every site link inside ${basePath}`, () => {
      const html = renderPlaybookPage({
        content: contentWithLinks,
        basePath,
      });
      const hrefs = extractHrefs(html);

      expect(hrefs).toContain(basePath);
      expect(hrefs.length).toBeGreaterThan(1);
      for (const href of hrefs) {
        expect(href).not.toMatch(/^[a-z][a-z0-9+.-]*:/i);
        expect(href.startsWith('//')).toBe(false);
        const resolved = new URL(
          href,
          `https://pages.invalid${basePath}playbook/`,
        );
        expect(resolved.origin).toBe('https://pages.invalid');
        expect(resolved.pathname.startsWith(basePath)).toBe(true);
      }
      expect(hrefs).toContain(
        basePath === '/' ? '/games/snake' : `${basePath}games/snake`,
      );
    });
  }

  it('rebases root paths and SPA hash routes while leaving in-page fragments and relative links intact', () => {
    const html = renderPlaybookPage({
      content: linksContent([
        { href: '#game-snake', label: '章节' },
        { href: '#/games/snake', label: '路由' },
        { href: '/games/snake', label: '根路径' },
        { href: '/playground/games/snake', label: '已有 base' },
        { href: '/playground', label: '无斜杠 base' },
        { href: '/', label: '站点根' },
        { href: 'games/snake', label: '相对路径' },
        { href: '?tab=controls', label: '查询' },
      ]),
      basePath: '/playground/',
    });
    const hrefs = extractHrefs(html);

    expect(hrefs).toContain('#game-snake');
    expect(hrefs).toContain('/playground/#/games/snake');
    expect(hrefs).toContain('/playground/games/snake');
    expect(hrefs).toContain('/playground/');
    expect(hrefs).toContain('games/snake');
    expect(hrefs).toContain('?tab=controls');
    expect(hrefs).not.toContain('/games/snake');
    expect(hrefs).not.toContain('#/games/snake');
    expect(hrefs).not.toContain('/playground');
  });

  const SPA_ROUTE_HREFS = [
    '#/daily',
    '#/records',
    '#/achievements',
    '#/ghosts',
    '#/settings',
    '#/about',
    '#/games/snake',
    '#/games/tetris',
    '#/games/2048',
    '#/games/breakout',
    '#/games/minesweeper',
    '#/games/zhen-sha',
  ] as const;

  const IN_PAGE_ANCHOR_HREFS = [
    '#system-daily',
    '#system-records',
    '#system-save',
    '#system-settings',
    '#game-snake',
    '#game-2048',
  ] as const;

  for (const basePath of ['/', '/playground/'] as const) {
    it(`resolves SPA hash routes under ${basePath} and keeps in-page anchors unchanged`, () => {
      const html = renderPlaybookPage({
        content: linksContent([
          ...SPA_ROUTE_HREFS.map((href) => ({ href, label: `route ${href}` })),
          ...IN_PAGE_ANCHOR_HREFS.map((href) => ({ href, label: `anchor ${href}` })),
        ]),
        basePath,
      });
      const hrefs = extractHrefs(html);

      for (const route of SPA_ROUTE_HREFS) {
        expect(hrefs).toContain(`${basePath}${route}`);
        expect(hrefs).not.toContain(route);
      }
      for (const anchor of IN_PAGE_ANCHOR_HREFS) {
        expect(hrefs).toContain(anchor);
      }
      expect(hrefs).toContain(basePath);
      for (const href of hrefs) {
        expect(href).not.toMatch(/^[a-z][a-z0-9+.-]*:/i);
        expect(href.startsWith('//')).toBe(false);
        const resolved = new URL(
          href,
          `https://pages.invalid${basePath}playbook/`,
        );
        expect(resolved.origin).toBe('https://pages.invalid');
        expect(resolved.pathname.startsWith(basePath)).toBe(true);
      }
    });
  }

  it('keeps SPA route prefixing deterministic and escapes route hrefs', () => {
    const content = linksContent([
      { href: '#/games/snake?q="x"', label: '带引号的路由' },
      { href: '#game-snake', label: '页内锚点' },
    ]);
    const first = renderPlaybookPage({ content, basePath: '/playground/' });
    const second = renderPlaybookPage({ content, basePath: '/playground/' });

    expect(second).toBe(first);
    expect(first).toContain(
      'href="/playground/#/games/snake?q=&quot;x&quot;"',
    );
    expect(first).toContain('href="#game-snake"');
  });

  it('rejects content links that leave the site', () => {
    for (const href of [
      'https://example.com/games/snake',
      'http://example.com/',
      '//example.com/games/snake',
      ' /games/snake',
      ' //evil.com/playground/games/snake',
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(1)',
      'java\nscript:alert(1)',
      'ht\ntps://evil.com/playground/games/snake',
      '\\\\evil.com/playground/games/snake',
      'data:text/html,<script>alert(1)</script>',
      'mailto:someone@example.com',
      '/../secret',
      '/playground/../secret',
      '/playground/%2e%2e/secret',
      '../../outside',
    ]) {
      expect(() =>
        renderPlaybookPage({
          content: linksContent([{ href, label: '外链' }]),
          basePath: '/playground/',
        }),
      ).toThrow(PlaybookRenderError);
    }

    const internal = renderPlaybookPage({
      content: linksContent([{ href: '/games/snake', label: '内部' }]),
      basePath: '/',
    });
    expect(internal).toContain('href="/games/snake"');
  });

  it('normalizes the base path like PAGES_BASE_PATH and rejects unsafe values', () => {
    const normalized = renderPlaybookPage({
      content: contentWithLinks,
      basePath: 'playground',
    });
    expect(normalized).toContain('class="playbook-back" href="/playground/"');
    expect(normalized).toContain('href="/playground/games/snake"');
    expect(
      renderPlaybookPage({ content: EMPTY_CONTENT, basePath: '/playground' }),
    ).toContain('class="playbook-back" href="/playground/"');
    for (const invalid of ['https://example.com/', '//example.com/', '/../']) {
      expect(() =>
        renderPlaybookPage({ content: EMPTY_CONTENT, basePath: invalid }),
      ).toThrow(PagesDeployError);
    }
  });
});

describe('playbook renderer safety and determinism', () => {
  const richContent: PlaybookContent = {
    chapters: [
      {
        id: 'chapter-safety',
        order: 0,
        title: '安全',
        summary: '摘要',
        entries: [
          {
            id: 'entry-safety',
            order: 0,
            title: '条目',
            blocks: [
              { kind: 'paragraph', text: '正文' },
              { kind: 'list', items: ['列表'] },
              { kind: 'list', ordered: true, items: ['有序'] },
              {
                kind: 'links',
                items: [
                  { href: '#/games/snake', label: '去玩' },
                  { href: '/games/snake', label: '贪食蛇' },
                ],
              },
              {
                kind: 'table',
                caption: '表',
                columns: ['列'],
                rows: [['值']],
              },
              { kind: 'code', text: 'npm run build' },
              { kind: 'note', text: '注意' },
            ],
          },
        ],
      },
    ],
  };

  it('uses inline styles and contains no script, external resource or network words', () => {
    const html = renderPlaybookPage({
      content: ALL_SKELETON_CONTENT,
      basePath: '/playground/',
    });

    expectSelfContainedDocument(html);
  });

  it('stays self-contained with entries, every block kind and base-prefixed links', () => {
    const html = renderPlaybookPage({
      content: richContent,
      basePath: '/playground/',
    });

    expectSelfContainedDocument(html);
    expect(html).toContain('href="/playground/games/snake"');
    expect(html).toContain('href="/playground/#/games/snake"');
  });

  it('renders byte-identical output for the same input', () => {
    const first = renderPlaybookPage({
      content: ALL_SKELETON_CONTENT,
      basePath: '/playground/',
    });
    const second = renderPlaybookPage({
      content: ALL_SKELETON_CONTENT,
      basePath: '/playground/',
    });

    expect(second).toBe(first);
    expect(first).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
    expect(first).not.toContain(ROOT);
  });

  it('does not depend on module state across fresh evaluations', async () => {
    vi.resetModules();
    const firstModule = await import('../../scripts/playbook/render');
    const first = firstModule.renderPlaybookPage({
      content: ALL_SKELETON_CONTENT,
      basePath: '/playground/',
    });

    vi.resetModules();
    const secondModule = await import('../../scripts/playbook/render');
    const second = secondModule.renderPlaybookPage({
      content: ALL_SKELETON_CONTENT,
      basePath: '/playground/',
    });

    expect(second).toBe(first);
  });
});

describe('playbook renderer dark theme', () => {
  const html = renderPlaybookPage({ content: EMPTY_CONTENT, basePath: '/' });
  const styles = extractStyles(html);
  const appCss = readFileSync(resolve(ROOT, 'src/styles/app.css'), 'utf8');

  it('renders the app dark palette unconditionally, never waiting for prefers-color-scheme', () => {
    expect(styles).toContain('color-scheme: dark;');
    expect(styles).not.toContain('prefers-color-scheme');
    expect(styles).not.toContain('color-scheme: light');

    for (const [playbookVariable, appVariable] of [
      ['--bg', '--bg'],
      ['--surface', '--surface'],
      ['--surface-2', '--surface-2'],
      ['--text', '--text'],
      ['--muted', '--muted'],
      ['--border', '--border'],
      ['--accent', '--cyan-bright'],
    ] as const) {
      const value = cssVariable(styles, playbookVariable);
      expect(value).toBeDefined();
      expect(value).toBe(cssVariable(appCss, appVariable));
    }
    expect(cssRule(styles, 'body')).toMatch(/background:/);
    expect(cssVariable(styles, '--bg')).toBe('#070b14');
  });
});

describe('playbook renderer narrow-screen readability', () => {
  const narrowContent: PlaybookContent = {
    chapters: [
      {
        id: 'game-snake',
        order: 0,
        title: '很长的章节标题 with-a-very-long-unbroken-token-at-320px',
        summary: '章节摘要 '.repeat(4),
        entries: [
          {
            id: 'game-snake-controls',
            order: 0,
            title: '很长的条目标题 with-another-long-token',
            blocks: [
              {
                kind: 'paragraph',
                text: '正文 with-a-very-long-unbroken-token '.repeat(3),
              },
              { kind: 'list', items: ['列表项 with-a-long-token'] },
              {
                kind: 'table',
                caption: '键位',
                columns: ['按键与说明', '动作与结果'],
                rows: [
                  ['很长的表格单元格 with-a-long-token', '另一格内容 '.repeat(4)],
                ],
              },
              { kind: 'code', text: `const longLine = '${'x'.repeat(160)}';` },
              { kind: 'note', text: '注意 with-a-very-long-unbroken-token' },
            ],
          },
        ],
      },
    ],
  };
  const html = renderPlaybookPage({ content: narrowContent, basePath: '/playground/' });
  const styles = extractStyles(html);

  it('wraps titles, the table of contents, prose and notes instead of widening the page', () => {
    expect(cssRule(styles, 'body')).toMatch(/overflow-wrap:\s*anywhere/);
    expect(cssRule(styles, 'body')).toMatch(/word-break:\s*break-word/);
    for (const selector of [
      '.playbook-header h1',
      '.playbook-toc a',
      '.playbook-chapter > h2',
      '.playbook-entry > h3',
      '.playbook-entry p',
      '.playbook-note',
    ]) {
      expect(cssRule(styles, selector)).toMatch(/overflow-wrap:\s*anywhere/);
    }
    expect(styles).not.toContain('white-space: nowrap');
  });

  it('keeps table and code overflow inside their own scroll containers', () => {
    const tableWrap = cssRule(styles, '.playbook-table-wrap');
    expect(tableWrap).toMatch(/overflow-x:\s*auto/);
    expect(tableWrap).toMatch(/max-width:\s*100%/);
    const code = cssRule(styles, '.playbook-code');
    expect(code).toMatch(/overflow-x:\s*auto/);
    expect(code).toMatch(/max-width:\s*100%/);
    expect(html).toMatch(
      /<div class="playbook-table-wrap">\s*<table class="playbook-table">/,
    );
    expect(html).toMatch(/<\/table>\s*<\/div>/);
    expect(html).toContain(
      '<pre class="playbook-code"><code>const longLine = &#39;',
    );
  });

  it('tightens spacing below 640px, which covers the 320x640 target viewport', () => {
    const breakpoint = /@media \(max-width: (\d+(?:\.\d+)?)rem\)/.exec(styles);
    expect(breakpoint).not.toBeNull();
    expect(Number(breakpoint?.[1]) * 16).toBeGreaterThanOrEqual(320);
    const narrowStyles = styles.slice(styles.indexOf('@media (max-width:'));
    expect(narrowStyles).toContain('padding: 0.9rem;');
    expect(narrowStyles).toMatch(/\.playbook-toc\s*\{[^}]*padding:/);
    expect(narrowStyles).toMatch(/\.playbook-entry\s*\{[^}]*padding-left:/);
    expect(narrowStyles).toMatch(
      /\.playbook-table th,\s*\.playbook-table td\s*\{[^}]*padding:/,
    );
  });

  it('points the back link at the deployment base and stays fully readable without scripts', () => {
    expect(html).toContain('<a class="playbook-back" href="/playground/">');
    expect(renderPlaybookPage({ content: narrowContent, basePath: '/' })).toContain(
      '<a class="playbook-back" href="/">',
    );
    expectSelfContainedDocument(html);
    expect(html).not.toContain('<script');
    expect(html).toContain('<h1>玩法手册</h1>');
    expect(html).toContain('很长的章节标题 with-a-very-long-unbroken-token-at-320px');
    expect(html).toContain('很长的条目标题 with-another-long-token');
    expect(html).toContain('正文 with-a-very-long-unbroken-token');
    expect(html).toContain('<td>很长的表格单元格 with-a-long-token</td>');
    expect(html).toContain('const longLine = &#39;');
    expect(html).toContain('href="#game-snake"');
  });
});
