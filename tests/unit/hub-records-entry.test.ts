// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHub } from '../../src/app/hub';
import type { PlayHistoryReader } from '../../src/app/play-history';
import { recordsHref } from '../../src/app/router';
import { games } from '../../src/games/registry';

const NO_HISTORY: PlayHistoryReader = { lastPlayed: () => null };
// Resolve from this file, not the process working directory: the test must
// keep reading the same sources even when Vitest is invoked from elsewhere.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HUB_SOURCE = readFileSync(join(REPO_ROOT, 'src', 'app', 'hub.ts'), 'utf8');
const APP_SOURCE = readFileSync(join(REPO_ROOT, 'src', 'app', 'app.ts'), 'utf8');
const APP_CSS = readFileSync(join(REPO_ROOT, 'src', 'styles', 'app.css'), 'utf8');
const ENTRY_MARKER = 'data-testid="enter-records"';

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
  const start = html.indexOf('<div class="hero-visual">');
  const markerAt = html.indexOf(ENTRY_MARKER, start);
  const entryEnd = markerAt < 0 ? -1 : html.indexOf('</a>', markerAt) + '</a>'.length;
  const end = entryEnd < 0 ? -1 : html.indexOf('</div>', entryEnd);
  if (start < 0 || markerAt < 0 || end < 0) {
    throw new Error('rendered hub is missing the hero visual column');
  }
  return html.slice(start, end + '</div>'.length);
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
    // The entry follows the featured card in the same visual column. At
    // <=860px the hero copy and primary CTA come first, so this row sits below
    // the 320x640 first screen; tests/e2e/records-cases.ts and
    // framework-mobile-cases.ts assert the real geometry in the browser.
    const visual = heroVisualBlock(html);
    expect(visual).toContain('data-testid="game-card-zhen-sha"');
    expect(visual.indexOf('data-testid="game-card-zhen-sha"')).toBeLessThan(
      visual.indexOf(ENTRY_MARKER),
    );
    expect(tag).toContain(`href="${recordsHref()}"`);
    expect(block).toContain('战绩册');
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
    expect(APP_SOURCE).toMatch(/view view--records/);
  });
});
