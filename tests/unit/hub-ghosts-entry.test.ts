// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHub } from '../../src/app/hub';
import type { PlayHistoryReader } from '../../src/app/play-history';
import { ghostsHref } from '../../src/app/router';
import { games } from '../../src/games/registry';
import type { GhostRun } from '../../src/share/ghost-contract';
import type { GhostLedgerEntry } from '../../src/share/ghost-ledger';

const NO_HISTORY: PlayHistoryReader = { lastPlayed: () => null };
// Local noon on a fixed day, so the daily entry always renders in the same row
// regardless of the machine timezone.
const NOW = new Date(2026, 11, 10, 12, 0, 0).getTime();
// Resolve from this file, not the process working directory: the test must
// keep reading the same sources even when Vitest is invoked from elsewhere.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HUB_SOURCE = readFileSync(join(REPO_ROOT, 'src', 'app', 'hub.ts'), 'utf8');
const APP_SOURCE = readFileSync(join(REPO_ROOT, 'src', 'app', 'app.ts'), 'utf8');
const APP_CSS = readFileSync(join(REPO_ROOT, 'src', 'styles', 'app.css'), 'utf8');
const ENTRY_MARKER = 'data-testid="enter-ghosts"';

/** One valid, encodable run, so the seeded-ledger render has a real entry. */
const SAVED_RUN: GhostRun = {
  version: 1,
  seed: 7,
  firstTelegraphTicks: 180,
  inputs: [
    { action: 'block', tick: 180 },
    { action: 'charge', tick: 560 },
    { action: 'strike', tick: 570 },
  ],
  result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 1 },
};
const SAVED_ENTRY: GhostLedgerEntry = {
  game: 'zhen-sha',
  at: 2_000,
  run: SAVED_RUN,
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
  const start = html.indexOf('<div class="hero-visual">');
  const markerAt = html.indexOf(ENTRY_MARKER, start);
  const entryEnd = markerAt < 0 ? -1 : html.indexOf('</a>', markerAt) + '</a>'.length;
  const end = entryEnd < 0 ? -1 : html.indexOf('</div>', entryEnd);
  if (start < 0 || markerAt < 0 || end < 0) {
    throw new Error('rendered hub is missing the hero visual column');
  }
  return html.slice(start, end + '</div>'.length);
}

/** The complete `<a>` block of the ghosts entry. */
function entryBlock(html: string): string {
  const markerAt = html.indexOf(ENTRY_MARKER);
  if (markerAt < 0) {
    throw new Error('rendered hub is missing the ghosts entry');
  }
  const start = html.lastIndexOf('<a ', markerAt);
  const end = html.indexOf('</a>', markerAt);
  if (start < 0 || end < 0) {
    throw new Error('rendered hub has a malformed ghosts entry');
  }
  return html.slice(start, end + '</a>'.length);
}

/** The opening tag of the ghosts entry. */
function entryTag(html: string): string {
  const block = entryBlock(html);
  return block.slice(0, block.indexOf('>') + 1);
}

/** One entry's `<a>` element after mounting a render in jsdom. */
function mountedEntry(testId: string): HTMLAnchorElement | null {
  return document.querySelector<HTMLAnchorElement>(`[data-testid="${testId}"]`);
}

/**
 * The `{...}` body of the first block whose selector (or at-rule header)
 * starts with `marker`.
 *
 * Brace matching keeps the assertions independent of the stylesheet's block
 * order, so inserting an unrelated `@media` rule cannot silently change what
 * the test reads.
 */
function cssBlock(css: string, marker: string): string {
  const at = css.indexOf(marker);
  if (at < 0) {
    throw new Error(`stylesheet is missing ${marker}`);
  }
  const open = css.indexOf('{', at);
  if (open < 0) {
    throw new Error(`stylesheet block ${marker} has no opening brace`);
  }
  let depth = 0;
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === '{') {
      depth += 1;
    } else if (css[index] === '}') {
      depth -= 1;
      if (depth === 0) {
        return css.slice(open + 1, index);
      }
    }
  }
  throw new Error(`stylesheet block ${marker} has no closing brace`);
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('hub ghosts entry', () => {
  it('adds exactly one entry inside the hero visual that points at ghostsHref()', () => {
    const html = renderHub(games, NO_HISTORY, NOW);
    const tag = entryTag(html);
    const block = entryBlock(html);

    expect(html.match(new RegExp(ENTRY_MARKER, 'g')) ?? []).toHaveLength(1);
    expect(heroBlock(html)).toContain(block);

    // The entry follows the featured card in the same visual column. The
    // arcade copy stays first in the DOM after #1140/#1151 (no `order: -1`
    // override), so on a 320x640 phone this row follows the copy and card
    // below the first screen; the real geometry is measured in
    // evidence/plan-1134/ and tests/e2e/framework-mobile-cases.ts.
    expect(html.indexOf('<div class="hero-copy">')).toBeLessThan(
      html.indexOf('<div class="hero-visual">'),
    );
    expect(APP_CSS).not.toMatch(
      /\.hero-(?:copy|visual)\s*\{[^}]*order:\s*-?\d/,
    );
    const visual = heroVisualBlock(html);
    expect(visual).toContain('data-testid="game-card-zhen-sha"');
    expect(visual.indexOf('data-testid="game-card-zhen-sha"')).toBeLessThan(
      visual.indexOf(ENTRY_MARKER),
    );
    expect(tag).toContain('href="#/ghosts"');
    expect(ghostsHref()).toBe('#/ghosts');
    expect(block).toContain('幽灵墙');
  });

  it('shares the secondary row with the daily, records and achievements entries, in order', () => {
    document.body.innerHTML = renderHub(games, NO_HISTORY, NOW);
    const daily = mountedEntry('enter-daily');
    const records = mountedEntry('enter-records');
    const achievements = mountedEntry('enter-achievements');
    const ghosts = mountedEntry('enter-ghosts');

    expect(daily).not.toBeNull();
    expect(records).not.toBeNull();
    expect(achievements).not.toBeNull();
    expect(ghosts).not.toBeNull();

    // The hero visual keeps its two-child shape: the featured card plus one
    // secondary-row wrapper. Adding the fourth link must not add another grid
    // row after the featured card.
    const wrapper = ghosts?.parentElement;
    expect(wrapper).not.toBeNull();
    expect(wrapper?.classList.contains('hero-secondary-entries')).toBe(true);
    expect(wrapper?.parentElement?.classList.contains('hero-visual')).toBe(true);
    expect(document.querySelector('.hero-visual')?.children).toHaveLength(2);
    expect(wrapper?.querySelectorAll('a')).toHaveLength(4);

    // Appending the new links must not reorder the existing two; the
    // achievements entry sits between records and the ghost wall.
    const ids = [...(wrapper?.querySelectorAll<HTMLElement>('[data-testid]') ?? [])]
      .map((element) => element.dataset.testid);
    expect(ids).toEqual([
      'enter-daily',
      'enter-records',
      'enter-achievements',
      'enter-ghosts',
    ]);
    expect(daily?.parentElement).toBe(wrapper);
    expect(records?.parentElement).toBe(wrapper);
    expect(achievements?.parentElement).toBe(wrapper);
  });

  it('renders a native anchor that focus and the default click path can reach', () => {
    document.body.innerHTML = renderHub(games, NO_HISTORY, NOW);
    const entry = mountedEntry('enter-ghosts');

    expect(entry).not.toBeNull();
    expect(entry?.tagName).toBe('A');
    // A native link is in the tab order without any positive tabindex trick.
    expect(entry?.hasAttribute('tabindex')).toBe(false);
    expect(entry?.getAttribute('aria-disabled')).toBeNull();
    expect(entry?.getAttribute('href')).toBe('#/ghosts');
    entry?.focus();
    expect(document.activeElement).toBe(entry);

    // No JS navigation: the anchor's own default action is left untouched.
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    entry?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });

  it('reuses the shared ghost button vocabulary and the narrow-screen rule', () => {
    const tag = entryTag(renderHub(games, NO_HISTORY, NOW));

    expect(tag).toContain('class="button button--ghost hero-records-entry"');
    expect(tag).not.toContain('style=');
    expect(tag).not.toContain('button--primary');
    // The touch target and the compact-row hook live in the shared stylesheet,
    // not in inline styles.
    expect(APP_CSS).toMatch(/\.button\s*\{[^}]*min-height:\s*44px/);

    const narrow = cssBlock(APP_CSS, '@media (max-width: 420px)');
    const row = cssBlock(narrow, '.hero-secondary-entries {');
    expect(row).toContain('display: flex');
    // Four longer labels wrap inside the 320px viewport instead of forcing a
    // horizontal scrollbar; each anchor keeps its 44px touch height.
    expect(row).toContain('flex-wrap: wrap');
    expect(row).toContain('gap: 4px');
    const compact = cssBlock(
      narrow,
      '.hero-secondary-entries .hero-records-entry {',
    );
    expect(compact).toContain('padding-inline: 4px');
    expect(compact).toContain('gap: 4px');
    expect(compact).toContain('white-space: nowrap');
  });

  it('keeps the ghost wall out of the hub module', () => {
    expect(HUB_SOURCE).toMatch(
      /import\s*\{[^}]*\bghostsHref\b[^}]*\}\s*from\s*'\.\/router'/,
    );
    // The hub may only build the link: neither a static nor a dynamic import
    // may pull the page (and its ledger projection/CSS) into the entry chunk.
    expect(HUB_SOURCE).not.toMatch(/(?:from|import\s*\()\s*['"][^'"]*ghosts-page/);
    expect(APP_SOURCE).toMatch(/await import\('\.\/ghosts-page'\)/);
    expect(APP_SOURCE).not.toMatch(
      /(?:^|\n)\s*import\s[^;\n]*['"][^'"]*ghosts-page/,
    );
  });

  it('renders the entry for an empty ledger and for a seeded ledger', () => {
    for (const lastGhost of [null, SAVED_ENTRY]) {
      const html = renderHub(games, NO_HISTORY, NOW, undefined, lastGhost);
      expect(html.match(new RegExp(ENTRY_MARKER, 'g')) ?? []).toHaveLength(1);

      document.body.replaceChildren();
      document.body.innerHTML = html;
      const entry = mountedEntry('enter-ghosts');
      expect(entry).not.toBeNull();
      expect(entry?.getAttribute('href')).toBe('#/ghosts');
      // The seeded render keeps the conditional「本机幽灵」strip, but the wall
      // entry itself is not conditional on a saved run.
      expect(document.querySelectorAll('[data-testid="hub-ghost"]')).toHaveLength(
        lastGhost === null ? 0 : 1,
      );
    }
  });
});
