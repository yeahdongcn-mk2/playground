// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHub, type HubTodaySummary } from '../../src/app/hub';
import type { PlayHistoryReader } from '../../src/app/play-history';
import { dailyHref, parseRoute } from '../../src/app/router';
import { dailyPlanFor, formatDailyDateKey } from '../../src/share/daily';
import { ACHIEVEMENT_TOTAL } from '../../src/share/achievements';
import { findGame, games } from '../../src/games/registry';

const NO_HISTORY: PlayHistoryReader = { lastPlayed: () => null };
// Resolve from this file, not the process working directory: the test must
// keep reading the same sources even when Vitest is invoked from elsewhere.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HUB_SOURCE = readFileSync(join(REPO_ROOT, 'src', 'app', 'hub.ts'), 'utf8');
const APP_CSS = readFileSync(join(REPO_ROOT, 'src', 'styles', 'app.css'), 'utf8');
const ENTRY_MARKER = 'data-testid="enter-daily"';
/** The empty shell summary: today unplayed, no records, no badges. */
const EMPTY_TODAY: HubTodaySummary = {
  dailyPlayed: false,
  recordCount: 0,
  achievementUnlocked: 0,
  achievementTotal: ACHIEVEMENT_TOTAL,
};

/**
 * Noon local time on one calendar day. The local date key is the same in every
 * timezone, so the fixed-day assertions cannot drift around midnight or DST.
 */
function localNoon(year: number, month: number, day: number): number {
  return new Date(year, month - 1, day, 12, 0, 0).getTime();
}

/** 2026-12-08 rotates to zhen-sha in share/daily; 2026-12-10 rotates to tetris. */
const DEC_8 = localNoon(2026, 12, 8);
const DEC_10 = localNoon(2026, 12, 10);

/** The game title share/daily resolves for one injected instant. */
function expectedTitle(now: number): string {
  const dateKey = formatDailyDateKey(new Date(now));
  if (typeof dateKey !== 'string') {
    throw new Error('the fixed test instant must format as a local date key');
  }
  const plan = dailyPlanFor(dateKey);
  if (!plan.ok) {
    throw new Error('the fixed test instant must resolve a daily plan');
  }
  const game = findGame(plan.gameId);
  if (game === undefined) {
    throw new Error(`the registry is missing the daily game ${plan.gameId}`);
  }
  return game.meta.title;
}

/** The complete `<section class="hero">` block of one hub render. */
function heroBlock(html: string): string {
  const start = html.indexOf('<section class="hero"');
  const end = html.indexOf('</section>', start);
  if (start < 0 || end < 0) {
    throw new Error('rendered hub is missing the hero section');
  }
  return html.slice(start, end + '</section>'.length);
}

/** The complete `<a>` block of the daily entry. */
function entryBlock(html: string): string {
  const markerAt = html.indexOf(ENTRY_MARKER);
  if (markerAt < 0) {
    throw new Error('rendered hub is missing the daily entry');
  }
  const start = html.lastIndexOf('<a ', markerAt);
  const end = html.indexOf('</a>', markerAt);
  if (start < 0 || end < 0) {
    throw new Error('rendered hub has a malformed daily entry');
  }
  return html.slice(start, end + '</a>'.length);
}

/** The opening tag of the daily entry. */
function entryTag(html: string): string {
  const block = entryBlock(html);
  return block.slice(0, block.indexOf('>') + 1);
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('hub daily entry', () => {
  it('adds exactly one entry that points at the router daily href', () => {
    const html = renderHub(games, NO_HISTORY, DEC_8);
    const tag = entryTag(html);
    const block = entryBlock(html);

    expect(html.match(new RegExp(ENTRY_MARKER, 'g')) ?? []).toHaveLength(1);
    expect(heroBlock(html)).toContain(block);
    expect(tag).toContain(`href="${dailyHref()}"`);
    // The router helper owns the spelling; parseRoute is the shell contract.
    expect(dailyHref()).toBe('#/daily');
    expect(parseRoute(dailyHref())).toEqual({ kind: 'daily' });
    expect(block).toContain('今日一局 · 未打');
    expect(block).not.toContain('今日一局 · 已打');
    expect(block).toContain(expectedTitle(DEC_8));
  });

  it('shows the played state from the shell summary', () => {
    const html = renderHub(games, NO_HISTORY, DEC_8, undefined, undefined, {
      ...EMPTY_TODAY,
      dailyPlayed: true,
    });
    const block = entryBlock(html);

    expect(block).toContain('今日一局 · 已打');
    expect(block).not.toContain('今日一局 · 未打');
    // The state is additive: the entry still names today's game.
    expect(block).toContain(`<small>${expectedTitle(DEC_8)}</small>`);
  });

  it('shows the game share/daily rotates to for the injected clock', () => {
    const first = entryBlock(renderHub(games, NO_HISTORY, DEC_8));
    const second = entryBlock(renderHub(games, NO_HISTORY, DEC_10));

    const firstTitle = expectedTitle(DEC_8);
    const secondTitle = expectedTitle(DEC_10);
    expect(firstTitle).not.toBe(secondTitle);
    expect(first).toContain(firstTitle);
    expect(first).not.toContain(secondTitle);
    expect(second).toContain(secondTitle);
    expect(second).not.toContain(firstTitle);
    // The name comes from the caller's `games` metadata, not a hub-side table.
    expect(first).toContain(`<small>${firstTitle}</small>`);
  });

  it('renders a real anchor that keyboard focus can land on', () => {
    document.body.innerHTML = renderHub(games, NO_HISTORY, DEC_8);
    const entry = document.querySelector<HTMLAnchorElement>(
      '[data-testid="enter-daily"]',
    );

    expect(entry).not.toBeNull();
    expect(entry?.tagName).toBe('A');
    // A native link is in the tab order without any positive tabindex trick.
    expect(entry?.hasAttribute('tabindex')).toBe(false);
    expect(entry?.getAttribute('aria-disabled')).toBeNull();
    entry?.focus();
    expect(document.activeElement).toBe(entry);
  });

  it('reuses the shared button vocabulary and the compact records layout hook', () => {
    const tag = entryTag(renderHub(games, NO_HISTORY, DEC_8));

    expect(tag).toContain('class="button button--ghost hero-records-entry"');
    expect(tag).not.toContain('style=');
    expect(tag).not.toContain('button--primary');
    // The hero keeps its single primary button (the zhen-sha CTA); this entry
    // is a secondary pill like the records link.
    expect(heroBlock(renderHub(games, NO_HISTORY, DEC_8)).match(/button--primary/g) ?? [])
      .toHaveLength(1);

    // No app.css change is required: the reused class caps the width at the
    // container, and the shared button already provides the 44px touch target.
    expect(APP_CSS).toMatch(/\.hero-records-entry\s*\{[^}]*max-width:\s*100%/);
    expect(APP_CSS).toMatch(/\.button\s*\{[^}]*display:\s*inline-flex/);
    expect(APP_CSS).toMatch(/\.button\s*\{[^}]*min-height:\s*44px/);
  });

  it('keeps the daily and records entries in one hero row above the featured card', () => {
    document.body.innerHTML = renderHub(games, NO_HISTORY, DEC_8);
    const hero = document.querySelector<HTMLElement>('.hero');
    const visual = document.querySelector<HTMLElement>('.hero-visual');
    const daily = document.querySelector<HTMLElement>('[data-testid="enter-daily"]');
    const records = document.querySelector<HTMLElement>('[data-testid="enter-records"]');

    expect(hero).not.toBeNull();
    expect(visual).not.toBeNull();
    expect(daily).not.toBeNull();
    expect(records).not.toBeNull();
    expect(hero?.contains(daily)).toBe(true);
    expect(visual?.contains(daily)).toBe(true);

    // Both entries share one inline row: a single `.hero-visual` grid child
    // before the featured card, so the row reaches the first screen on a
    // phone. That keeps the pair in the 45.5px band the records link used alone
    // instead of adding a second row. jsdom has no layout engine, so the real
    // 320x640 geometry is checked in the browser; this test pins the structure
    // and the width contract (inline-flex buttons, max-width: 100%) that make
    // the pair fit.
    const row = daily?.parentElement;
    expect(row).not.toBeNull();
    expect(row).toBe(records?.parentElement);
    expect(row?.parentElement).toBe(visual);
    const visualChildren = Array.from(visual?.children ?? []);
    expect(visualChildren).toHaveLength(2);
    expect(visualChildren[0]).toBe(row);
    expect(visualChildren[1]).toBe(
      document.querySelector('[data-testid="game-card-zhen-sha"]'),
    );

    // At the <=860px breakpoint the arcade copy and its single primary CTA come
    // first because the copy is first in the DOM; the visual column (this row
    // plus the featured card) follows. No `order` override may put the 435px
    // card above the copy and hide the CTA below the 320x640 fold again.
    expect(APP_CSS).not.toMatch(
      /\.hero-(?:copy|visual)\s*\{[^}]*order:\s*-?\d/,
    );
    expect(APP_CSS).toMatch(/html\s*\{[^}]*min-width:\s*320px/);
  });

  it('omits the entry for an invalid injected instant instead of guessing a game', () => {
    const html = renderHub(games, NO_HISTORY, Number.NaN);

    expect(html).not.toContain(ENTRY_MARKER);
    expect(html).toContain('data-testid="enter-records"');
  });

  it('keeps the date and game rotation in share/daily, and storage out of the hub', () => {
    expect(HUB_SOURCE).toMatch(
      /import\s*\{[^}]*\bformatDailyDateKey\b[^}]*\}\s*from\s*'\.\.\/share\/daily'/,
    );
    expect(HUB_SOURCE).toMatch(
      /import\s*\{[^}]*\bdailyPlanFor\b[^}]*\}\s*from\s*'\.\.\/share\/daily'/,
    );
    expect(HUB_SOURCE).not.toMatch(
      /DAILY_GAME_IDS|DAILY_EPOCH_DATE_KEY|dailyGameId|dailySeed|dailyPlanFor\s*\(\s*['"]/,
    );
    // The lobby only builds the link: it never reads storage and never installs
    // the game debug handle. The shell owns the `DailyRecords` read.
    expect(HUB_SOURCE).not.toMatch(
      /localStorage|sessionStorage|createBrowserStorage|window\.__playground/,
    );
    expect(HUB_SOURCE).not.toMatch(/daily-record|report-history/);
  });
});
