// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHub, type HubTodaySummary } from '../../src/app/hub';
import type { PlayHistoryReader } from '../../src/app/play-history';
import { achievementsHref, parseRoute } from '../../src/app/router';
import { ACHIEVEMENT_TOTAL } from '../../src/share/achievements';
import { games } from '../../src/games/registry';

const NO_HISTORY: PlayHistoryReader = { lastPlayed: () => null };
// Resolve from this file, not the process working directory: the test must
// keep reading the same sources even when Vitest is invoked from elsewhere.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HUB_SOURCE = readFileSync(join(REPO_ROOT, 'src', 'app', 'hub.ts'), 'utf8');
const APP_SOURCE = readFileSync(join(REPO_ROOT, 'src', 'app', 'app.ts'), 'utf8');
const APP_CSS = readFileSync(join(REPO_ROOT, 'src', 'styles', 'app.css'), 'utf8');
const ENTRY_MARKER = 'data-testid="enter-achievements"';
/** Local noon on a fixed day, so the daily entry renders next to this one. */
const NOW = new Date(2026, 11, 10, 12, 0, 0).getTime();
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

/** The complete `<a>` block of the achievements entry. */
function entryBlock(html: string): string {
  const markerAt = html.indexOf(ENTRY_MARKER);
  if (markerAt < 0) {
    throw new Error('rendered hub is missing the achievements entry');
  }
  const start = html.lastIndexOf('<a ', markerAt);
  const end = html.indexOf('</a>', markerAt);
  if (start < 0 || end < 0) {
    throw new Error('rendered hub has a malformed achievements entry');
  }
  return html.slice(start, end + '</a>'.length);
}

/** The opening tag of the achievements entry. */
function entryTag(html: string): string {
  const block = entryBlock(html);
  return block.slice(0, block.indexOf('>') + 1);
}

/**
 * The `{...}` body of the base stylesheet rule whose selector starts a line.
 *
 * Comments are dropped first, so a commented-out rule or declaration cannot
 * satisfy an assertion that the live stylesheet still carries it. The selector
 * must also sit at brace depth 0: the narrow-screen `@media` overrides are
 * nested one level deeper, so deleting the base rule makes this helper throw
 * instead of silently reading an override that happens to contain the same
 * property.
 */
function baseCssBlock(css: string, selector: string): string {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^[ \\t]*${escaped}[ \\t]*\\{`, 'gm');
  let depth = 0;
  let cursor = 0;
  for (
    let match = pattern.exec(source);
    match !== null;
    match = pattern.exec(source)
  ) {
    while (cursor < match.index) {
      if (source[cursor] === '{') {
        depth += 1;
      } else if (source[cursor] === '}') {
        depth -= 1;
      }
      cursor += 1;
    }
    if (depth !== 0) {
      continue;
    }
    const open = match.index + match[0].lastIndexOf('{');
    let levels = 0;
    for (let index = open; index < source.length; index += 1) {
      if (source[index] === '{') {
        levels += 1;
      } else if (source[index] === '}') {
        levels -= 1;
        if (levels === 0) {
          return source.slice(open + 1, index);
        }
      }
    }
    throw new Error(`stylesheet block ${selector} has no closing brace`);
  }
  throw new Error(`stylesheet is missing the base block ${selector}`);
}

/** Render the lobby with one unlocked-badge count injected by the shell. */
function renderWithUnlocked(achievementUnlocked: number): string {
  return renderHub(games, NO_HISTORY, NOW, undefined, undefined, {
    ...EMPTY_TODAY,
    achievementUnlocked,
  });
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('hub achievements entry', () => {
  it('adds exactly one anchor inside the hero visual that points at achievementsHref()', () => {
    const html = renderHub(games, NO_HISTORY, NOW, undefined, undefined, {
      ...EMPTY_TODAY,
    });
    const tag = entryTag(html);
    const block = entryBlock(html);

    expect(html.match(new RegExp(ENTRY_MARKER, 'g')) ?? []).toHaveLength(1);
    expect(heroBlock(html)).toContain(block);
    expect(tag).toContain(`href="${achievementsHref()}"`);
    // The router helper owns the spelling; parseRoute is the shell contract.
    expect(achievementsHref()).toBe('#/achievements');
    expect(parseRoute(achievementsHref())).toEqual({ kind: 'achievements' });

    // The shared secondary row leads the visual column, ahead of the featured
    // card, and this entry keeps its order after the existing daily / records
    // links and before the ghost wall.
    const visual = heroVisualBlock(html);
    expect(visual).toContain('data-testid="game-card-zhen-sha"');
    expect(visual.indexOf(ENTRY_MARKER)).toBeLessThan(
      visual.indexOf('data-testid="game-card-zhen-sha"'),
    );
    expect(visual.indexOf('data-testid="enter-records"')).toBeLessThan(
      visual.indexOf(ENTRY_MARKER),
    );
    expect(visual.indexOf(ENTRY_MARKER)).toBeLessThan(
      visual.indexOf('data-testid="enter-ghosts"'),
    );
    expect(block).toContain('成就墙 · 0/18');
  });

  it('shows the unlocked count and the total supplied by the shell summary', () => {
    expect(ACHIEVEMENT_TOTAL).toBe(18);

    for (const unlocked of [0, 1, 5, ACHIEVEMENT_TOTAL]) {
      const block = entryBlock(renderWithUnlocked(unlocked));
      expect(block).toContain(`成就墙 · ${unlocked}/${ACHIEVEMENT_TOTAL}`);
    }

    // The shell owns the total it passes; the renderer formats it verbatim
    // instead of silently assuming today's 18.
    const customTotal = entryBlock(
      renderHub(games, NO_HISTORY, NOW, undefined, undefined, {
        ...EMPTY_TODAY,
        achievementUnlocked: 3,
        achievementTotal: 21,
      }),
    );
    expect(customTotal).toContain('成就墙 · 3/21');

    // The default zero state (legacy call shape) still paints the full total.
    const fallback = entryBlock(renderHub(games, NO_HISTORY, NOW));
    expect(fallback).toContain('成就墙 · 0/18');
  });

  it('renders a native anchor that focus and the default click path can reach', () => {
    document.body.innerHTML = renderWithUnlocked(5);
    const entry = document.querySelector<HTMLAnchorElement>(
      '[data-testid="enter-achievements"]',
    );

    expect(entry).not.toBeNull();
    expect(entry?.tagName).toBe('A');
    // A native link is in the tab order without any positive tabindex trick.
    expect(entry?.hasAttribute('tabindex')).toBe(false);
    expect(entry?.getAttribute('aria-disabled')).toBeNull();
    expect(entry?.getAttribute('href')).toBe('#/achievements');
    entry?.focus();
    expect(document.activeElement).toBe(entry);

    // No JS navigation: the anchor's own default action is left untouched.
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    entry?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });

  it('reuses the shared button vocabulary and the wrapping row', () => {
    const tag = entryTag(renderWithUnlocked(5));

    expect(tag).toContain('class="button button--ghost hero-records-entry"');
    expect(tag).not.toContain('style=');
    expect(tag).not.toContain('button--primary');
    // The touch target and the base wrap rule live in the shared stylesheet,
    // not in inline styles. Read the base blocks themselves: whole-file regexes
    // would also match the narrow-screen `@media` overrides and stay green
    // even if the base rule disappeared. The phone-width overrides are pinned
    // in hub-ghosts-entry.test.ts.
    expect(APP_CSS).toMatch(/\.button\s*\{[^}]*min-height:\s*44px/);
    expect(baseCssBlock(APP_CSS, '.hero-secondary-entries')).toMatch(
      /^\s*flex-wrap:\s*wrap/m,
    );
    expect(baseCssBlock(APP_CSS, '.hero-records-entry')).toMatch(
      /^\s*max-width:\s*100%/m,
    );
  });

  it('keeps the achievements wall and storage out of the hub module', () => {
    expect(HUB_SOURCE).toMatch(
      /import\s*\{[^}]*\bachievementsHref\b[^}]*\}\s*from\s*'\.\/router'/,
    );
    // The hub may only build the link: neither a static nor a dynamic import
    // may pull the page (and its catalogue projection/CSS) into the entry
    // chunk, and the shell owns every storage read.
    expect(HUB_SOURCE).not.toMatch(
      /(?:from|import\s*\()\s*['"][^'"]*achievements-page/,
    );
    expect(HUB_SOURCE).not.toMatch(
      /readAchievementProgress|achievement\.progress|localStorage|sessionStorage/,
    );
  });

  it('reads the today and achievement state in the shell and hands it to renderHub', () => {
    // The shell reads today's daily record, the record count and the unlocked
    // badge count, then passes the summary as renderHub's last argument.
    expect(APP_SOURCE).toMatch(
      /import\s*\{[^}]*\bformatDailyDateKey\b[^}]*\}\s*from\s*'\.\.\/share\/daily'/,
    );
    expect(APP_SOURCE).toMatch(
      /import\s*\{[^}]*\bDailyRecords\b[^}]*\}\s*from\s*'\.\.\/share\/daily-record'/,
    );
    expect(APP_SOURCE).toMatch(
      /import\s*\{[^}]*\bReportHistory\b[^}]*\}\s*from\s*'\.\.\/share\/report-history'/,
    );
    expect(APP_SOURCE).toMatch(
      /import\s*\{[^}]*\bunlockedAchievementCount\b[^}]*\}\s*from\s*'\.\.\/share\/achievements'/,
    );
    expect(APP_SOURCE).toMatch(/\bACHIEVEMENT_TOTAL\b/);
    expect(APP_SOURCE).toMatch(
      /new DailyRecords\(this\.storage\)\.find\(todayKey\)/,
    );
    expect(APP_SOURCE).toMatch(/new ReportHistory\(this\.storage\)\.list\(\)\.length/);
    expect(APP_SOURCE).toMatch(/unlockedAchievementCount\(progress\)/);
    expect(APP_SOURCE).toMatch(/achievementTotal:\s*ACHIEVEMENT_TOTAL/);
  });
});
