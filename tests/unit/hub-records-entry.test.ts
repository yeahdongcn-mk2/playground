// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHub, type HubTodaySummary } from '../../src/app/hub';
import type { PlayHistoryReader } from '../../src/app/play-history';
import { parseRoute, recordsHref } from '../../src/app/router';
import { ACHIEVEMENT_TOTAL } from '../../src/share/achievements';
import { games } from '../../src/games/registry';

const NO_HISTORY: PlayHistoryReader = { lastPlayed: () => null };
// Resolve from this file, not the process working directory: the test must
// keep reading the same sources even when Vitest is invoked from elsewhere.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HUB_SOURCE = readFileSync(join(REPO_ROOT, 'src', 'app', 'hub.ts'), 'utf8');
const APP_SOURCE = readFileSync(join(REPO_ROOT, 'src', 'app', 'app.ts'), 'utf8');
const APP_CSS = readFileSync(join(REPO_ROOT, 'src', 'styles', 'app.css'), 'utf8');
const ENTRY_MARKER = 'data-testid="enter-records"';
/** The empty shell summary: today unplayed, no records, no badges. */
const EMPTY_TODAY: HubTodaySummary = {
  dailyPlayed: false,
  recordCount: 0,
  achievementUnlocked: 0,
  achievementTotal: ACHIEVEMENT_TOTAL,
};

/** The complete `<section class="hero">` block of one hub render. */
function heroBlock(html: string): string {
  const start = html.indexOf('<section class="hero"');
  const end = html.indexOf('</section>', start);
  if (start < 0 || end < 0) {
    throw new Error('rendered hub is missing the hero section');
  }
  return html.slice(start, end + '</section>'.length);
}

/** The complete `<div class="hero-visual">` block of one hub render. */
function heroVisualBlock(html: string): string {
  const opening = '<div class="hero-visual">';
  const start = html.indexOf(opening);
  if (start < 0) {
    throw new Error('rendered hub is missing the hero visual column');
  }
  let depth = 1;
  let cursor = start + opening.length;
  while (depth > 0) {
    const nextOpen = html.indexOf('<div', cursor);
    const nextClose = html.indexOf('</div>', cursor);
    if (nextClose < 0) {
      throw new Error('rendered hub has an unclosed hero visual column');
    }
    if (nextOpen >= 0 && nextOpen < nextClose) {
      depth += 1;
      cursor = nextOpen + '<div'.length;
    } else {
      depth -= 1;
      cursor = nextClose + '</div>'.length;
      if (depth === 0) {
        return html.slice(start, cursor);
      }
    }
  }
  throw new Error('rendered hub has a malformed hero visual column');
}

/** The complete `<a>` block of the records entry. */
function entryBlock(html: string): string {
  const markerAt = html.indexOf(ENTRY_MARKER);
  if (markerAt < 0) {
    throw new Error('rendered hub is missing the records entry');
  }
  const start = html.lastIndexOf('<a ', markerAt);
  const end = html.indexOf('</a>', markerAt);
  if (start < 0 || end < 0) {
    throw new Error('rendered hub has a malformed records entry');
  }
  return html.slice(start, end + '</a>'.length);
}

/** The opening tag of the records entry. */
function entryTag(html: string): string {
  const block = entryBlock(html);
  return block.slice(0, block.indexOf('>') + 1);
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('hub records entry', () => {
  it('adds exactly one entry inside the hero visual that points at recordsHref()', () => {
    const html = renderHub(games, NO_HISTORY);
    const tag = entryTag(html);
    const block = entryBlock(html);

    expect(html.match(new RegExp(ENTRY_MARKER, 'g')) ?? []).toHaveLength(1);
    expect(heroBlock(html)).toContain(block);
    // The secondary row leads the visual column, before the featured card. At
    // <=860px the hero copy and primary CTA still come first in the DOM, so
    // this row sits between the CTA and the card and stays inside the 320x640
    // first screen; evidence/plan-1134/ records the real geometry and the
    // shared 320x640 first-screen e2e assertion is covered by
    // `defineHubGhostEntryCases()` (#1195).
    const visual = heroVisualBlock(html);
    expect(visual).toContain('data-testid="game-card-zhen-sha"');
    expect(visual.indexOf(ENTRY_MARKER)).toBeLessThan(
      visual.indexOf('data-testid="game-card-zhen-sha"'),
    );
    expect(tag).toContain(`href="${recordsHref()}"`);
    // The router helper owns the spelling; parseRoute is the shell contract.
    expect(recordsHref()).toBe('#/records');
    expect(parseRoute(recordsHref())).toEqual({ kind: 'records' });
    expect(block).toContain('战绩册 · 0 条');
  });

  it('shows the record count from the shell summary', () => {
    for (const recordCount of [1, 2, 30]) {
      const block = entryBlock(
        renderHub(games, NO_HISTORY, undefined, undefined, undefined, {
          ...EMPTY_TODAY,
          recordCount,
        }),
      );
      expect(block).toContain(`战绩册 · ${recordCount} 条`);
    }
  });

  it('degrades an unusable count to exactly zero and floors fractions', () => {
    for (const recordCount of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const block = entryBlock(
        renderHub(games, NO_HISTORY, undefined, undefined, undefined, {
          ...EMPTY_TODAY,
          recordCount,
        }),
      );
      expect(block).toContain('战绩册 · 0 条');
      expect(block).not.toContain('NaN');
      expect(block).not.toContain('Infinity');
    }

    // A fractional count is still usable; the display floors it rather than
    // painting "2.7 条".
    const fractional = entryBlock(
      renderHub(games, NO_HISTORY, undefined, undefined, undefined, {
        ...EMPTY_TODAY,
        recordCount: 2.7,
      }),
    );
    expect(fractional).toContain('战绩册 · 2 条');
  });

  it('renders an anchor that keyboard focus can land on', () => {
    document.body.innerHTML = renderHub(games, NO_HISTORY);
    const entry = document.querySelector<HTMLAnchorElement>(
      '[data-testid="enter-records"]',
    );

    expect(entry).not.toBeNull();
    expect(entry?.tagName).toBe('A');
    // A native link is in the tab order without any positive tabindex trick.
    expect(entry?.hasAttribute('tabindex')).toBe(false);
    expect(entry?.getAttribute('aria-disabled')).toBeNull();
    entry?.focus();
    expect(document.activeElement).toBe(entry);
  });

  it('reuses the shared ghost button vocabulary without inline styles', () => {
    const tag = entryTag(renderHub(games, NO_HISTORY));

    expect(tag).toContain('class="button button--ghost hero-records-entry"');
    expect(tag).not.toContain('style=');
    expect(tag).not.toContain('button--primary');
    // The new layout hook lives in the shared stylesheet, not in markup.
    expect(APP_CSS).toContain('.hero-records-entry');
  });

  it('keeps the records page out of the hub module', () => {
    expect(HUB_SOURCE).toMatch(
      /import\s*\{[^}]*\brecordsHref\b[^}]*\}\s*from\s*'\.\/router'/,
    );
    // The hub may only build the link: neither a static nor a dynamic import
    // may pull the page (and its history reader/CSS) into the entry chunk.
    expect(HUB_SOURCE).not.toMatch(/(?:from|import\s*\()\s*['"][^'"]*records-page/);
  });

  it('loads the records page only through the shell lazy dispatch', () => {
    expect(APP_SOURCE).toMatch(/await import\('\.\/records-page'\)/);
    expect(APP_SOURCE).not.toMatch(
      /(?:^|\n)\s*import\s[^;\n]*['"][^'"]*records-page/,
    );
    expect(APP_SOURCE).toMatch(/pageRoute\('records', '战绩册'\)/);
  });

  it('reads the record count in the shell, not the hub', () => {
    expect(APP_SOURCE).toMatch(
      /import\s*\{[^}]*\bReportHistory\b[^}]*\}\s*from\s*'\.\.\/share\/report-history'/,
    );
    expect(APP_SOURCE).toMatch(/new ReportHistory\(this\.storage\)\.list\(\)\.length/);
    // The renderer only formats the count the shell hands it: it never imports
    // or constructs the history reader (the type comment may name it).
    expect(HUB_SOURCE).not.toMatch(
      /(?:from|import\s*\()\s*['"][^'"]*report-history/,
    );
    expect(HUB_SOURCE).not.toMatch(/new ReportHistory/);
  });
});
