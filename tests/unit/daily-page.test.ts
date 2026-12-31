// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DAILY_PAGE_TITLE,
  dailyStartHref,
  renderDailyPage,
  type RenderedDailyPage,
} from '../../src/app/daily-page';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import { findGame } from '../../src/games/registry';
import {
  challengeHref,
  encodeChallengeLink,
} from '../../src/share/challenge-link';
import { dailyPlanFor, type DailyPlan } from '../../src/share/daily';
import {
  DAILY_RECORD_STORAGE_KEY,
  createDailyRecords,
} from '../../src/share/daily-record';
import {
  REPORT_CARD_HEIGHT,
  REPORT_CARD_WIDTH,
  type ReportCard,
} from '../../src/share/report-card';

const NAMESPACE = 'test:v1';
const STORAGE_KEY = `${NAMESPACE}:${DAILY_RECORD_STORAGE_KEY}`;
const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');

/** 2026-12-07 rotates to minesweeper; neighbouring days rotate to other games. */
const TODAY = '2026-12-07';
const PREVIOUS_1 = '2026-12-06';
const PREVIOUS_2 = '2026-12-05';
/** 2026-12-08 rotates to zhen-sha, a different game and date. */
const OTHER_TODAY = '2026-12-08';

const TODAY_CARD_TIME = '2026-12-07 21:00';

class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

function storage(store: MemoryStore): StorageService {
  return new StorageService(store, NAMESPACE);
}

/** The plan for one date; fail loudly instead of rendering a test fixture wrong. */
function planFor(date: string): DailyPlan {
  const plan = dailyPlanFor(date);
  if (!plan.ok) {
    throw new Error(`fixture date ${date} should resolve, got ${plan.code}`);
  }
  return plan;
}

function gameTitleFor(plan: DailyPlan): string {
  const title = findGame(plan.gameId)?.meta.title;
  if (title === undefined) {
    throw new Error(`fixture game ${plan.gameId} should be in the registry`);
  }
  return title;
}

function cardFor(
  plan: DailyPlan,
  overrides: Partial<ReportCard> = {},
): ReportCard {
  return {
    gameId: plan.gameId,
    gameTitle: gameTitleFor(plan),
    result: 'won',
    primaryNumber: 42.5,
    secondaryNumbers: [10, 81, 0],
    timeLabel: TODAY_CARD_TIME,
    accent: '#38bdf8',
    ...overrides,
  };
}

/** Persist one day's first card through the real daily record store. */
function addDay(store: MemoryStore, date: string): ReportCard {
  const plan = planFor(date);
  const card = cardFor(plan, {
    timeLabel: `${date} 21:00`,
  });
  const added = createDailyRecords(storage(store)).add(
    date,
    plan.gameId,
    card,
  );
  if (!added) {
    throw new Error(`fixture day ${date} should be accepted`);
  }
  return card;
}

function render(
  store: MemoryStore,
  today = TODAY,
): RenderedDailyPage {
  return renderDailyPage({ today, storage: storage(store), document });
}

/** Visible text with runs of whitespace collapsed, for stable assertions. */
function text(element: Element, selector: string): string | null {
  const found = element.querySelector(selector);
  const value = found?.textContent?.replace(/\s+/g, ' ').trim();
  return value === undefined || value === '' ? null : value;
}

function href(element: Element, selector: string): string | null {
  const found = element.querySelector<HTMLAnchorElement>(selector);
  return found?.getAttribute('href') ?? null;
}

/** Full control attributes of the `.daily-page__actions` row, in DOM order. */
function actionControls(element: Element) {
  const actions = element.querySelector('.daily-page__actions');
  return Array.from(actions?.children ?? []).map((control) => ({
    tag: control.tagName,
    className: control.getAttribute('class'),
    testId: control.getAttribute('data-testid'),
    href: control.getAttribute('href'),
    text: control.textContent,
  }));
}

interface RenderedSnapshot {
  readonly kind: RenderedDailyPage['state']['kind'];
  readonly title: string;
  readonly h1: string | null;
  readonly date: string | null;
  readonly game: string | null;
  readonly status: string | null;
  readonly streak: string | null;
  readonly result: string | null;
  readonly numbers: readonly string[];
  readonly startHref: string | null;
  readonly challengeHref: string | null;
  readonly homeHrefs: readonly (string | null)[];
  readonly canvas: {
    readonly width: number;
    readonly height: number;
    readonly label: string | null;
  } | null;
}

/**
 * Deterministic view of one rendered page.
 *
 * Every value is read back from the DOM the page built, so the three-state
 * snapshot below pins what a player and assistive technology actually see,
 * independently of template whitespace.
 */
function snapshot(page: RenderedDailyPage): RenderedSnapshot {
  const { element } = page;
  return {
    kind: page.state.kind,
    title: page.title,
    h1: text(element, 'h1'),
    date:
      element
        .querySelector('[data-testid="daily-date"] time')
        ?.getAttribute('datetime') ?? null,
    game: text(element, '[data-testid="daily-game"]'),
    status: text(element, '.daily-page__status-title'),
    streak: text(element, '[data-testid="daily-streak"]'),
    result: text(element, '[data-testid="daily-result"]'),
    numbers: [
      ...element.querySelectorAll(
        '[data-testid="daily-numbers"] .daily-page__number',
      ),
    ].map((number) => number.textContent?.replace(/\s+/g, ' ').trim() ?? ''),
    startHref: href(element, '[data-testid="daily-start"]'),
    challengeHref: href(element, '[data-testid="daily-challenge"]'),
    homeHrefs: [
      ...element.querySelectorAll<HTMLAnchorElement>('[data-testid="daily-home"]'),
    ].map((link) => link.getAttribute('href')),
    canvas:
      page.canvas === null
        ? null
        : {
            width: page.canvas.width,
            height: page.canvas.height,
            label: page.canvas.getAttribute('aria-label'),
          },
  };
}

interface FakeCanvas {
  readonly calls: string[];
  restore(): void;
}

/**
 * Install a recording 2D context so the real shared renderer can run in jsdom.
 *
 * jsdom ships `getContext` without a Canvas implementation; the fake records
 * the primitive calls, which also proves {@link drawReportCard} was used
 * instead of a second card renderer.
 */
function installFakeCanvas(): FakeCanvas {
  const calls: string[] = [];
  const original = Object.getOwnPropertyDescriptor(
    HTMLCanvasElement.prototype,
    'getContext',
  );
  const context: Record<string, unknown> = {
    fillRect: () => calls.push('fillRect'),
    fillText: (...args: unknown[]) => calls.push(`fillText:${String(args[0])}`),
    beginPath: () => calls.push('beginPath'),
    arc: () => calls.push('arc'),
    stroke: () => calls.push('stroke'),
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    clearRect: () => calls.push('clearRect'),
    scale: () => calls.push('scale'),
    moveTo: () => calls.push('moveTo'),
    lineTo: () => calls.push('lineTo'),
  };

  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value(this: HTMLCanvasElement, kind: string) {
      calls.push(`getContext:${kind}`);
      return kind === '2d'
        ? (context as unknown as CanvasRenderingContext2D)
        : null;
    },
  });

  return {
    calls,
    restore() {
      if (original === undefined) {
        delete (HTMLCanvasElement.prototype as Partial<HTMLCanvasElement>)
          .getContext;
        return;
      }
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', original);
    },
  };
}

let canvas: FakeCanvas;

beforeEach(() => {
  document.body.replaceChildren();
  canvas = installFakeCanvas();
});

afterEach(() => {
  canvas.restore();
  document.body.replaceChildren();
});

describe('daily page unplayed state', () => {
  it('shows the injected date, game and prior streak with a start CTA', () => {
    const store = new MemoryStore();
    addDay(store, PREVIOUS_2);
    addDay(store, PREVIOUS_1);

    const page = render(store);
    const plan = planFor(TODAY);

    expect(page.title).toBe(DAILY_PAGE_TITLE);
    expect(page.element.querySelectorAll('h1')).toHaveLength(1);
    expect(page.canvas).toBeNull();
    expect(snapshot(page)).toEqual({
      kind: 'unplayed',
      title: '每日一局',
      h1: '每日一局',
      date: TODAY,
      game: '扫雷',
      status: '今天还没打',
      streak: '连续 2 天',
      result: null,
      numbers: [],
      startHref: '#/games/minesweeper?daily=2026-12-07',
      challengeHref: null,
      homeHrefs: ['#/'],
      canvas: null,
    });
    expect(page.state).toMatchObject({
      kind: 'unplayed',
      date: TODAY,
      gameId: plan.gameId,
      streak: 2,
    });

    expect(actionControls(page.element)).toEqual([
      {
        tag: 'A',
        className: 'button button--primary daily-page__cta',
        testId: 'daily-start',
        href: '#/games/minesweeper?daily=2026-12-07',
        text: '开打今天这一局',
      },
      {
        tag: 'A',
        className: 'button button--ghost',
        testId: 'daily-home',
        href: '#/',
        text: '返回大厅',
      },
    ]);
  });

  it('uses the caller date for the game and the start link', () => {
    const store = new MemoryStore();
    const page = render(store, OTHER_TODAY);

    expect(page.state).toMatchObject({
      kind: 'unplayed',
      date: OTHER_TODAY,
      gameId: 'zhen-sha',
      gameTitle: '镇煞',
      streak: 0,
      startHref: dailyStartHref('zhen-sha', OTHER_TODAY),
    });
    expect(page.element.querySelector('[data-testid="daily-game"]')?.textContent).toBe(
      '镇煞',
    );
    expect(
      page.element
        .querySelector('[data-testid="daily-date"] time')
        ?.getAttribute('datetime'),
    ).toBe(OTHER_TODAY);
    expect(href(page.element, '[data-testid="daily-start"]')).toBe(
      '#/games/zhen-sha?daily=2026-12-08',
    );
    const todaySection = page.element.querySelector(
      '[data-testid="daily-today"]',
    );
    expect(todaySection?.getAttribute('data-date')).toBe(OTHER_TODAY);
    expect(todaySection?.getAttribute('data-game-id')).toBe('zhen-sha');
  });

  it('treats corrupt storage as the playable empty state and clears the key', () => {
    const store = new MemoryStore();
    store.setItem(STORAGE_KEY, '{"version":1,"entries":[{"date":');

    const page = render(store);

    expect(snapshot(page)).toEqual({
      kind: 'unplayed',
      title: '每日一局',
      h1: '每日一局',
      date: TODAY,
      game: '扫雷',
      status: '今天还没打',
      streak: '今天开个头，明天就能连起来',
      result: null,
      numbers: [],
      startHref: '#/games/minesweeper?daily=2026-12-07',
      challengeHref: null,
      homeHrefs: ['#/'],
      canvas: null,
    });
    expect(store.values.has(STORAGE_KEY)).toBe(false);
  });

  it('renders an invalid date as an explicit unusable state', () => {
    const page = renderDailyPage({
      today: '2026-02-30',
      storage: storage(new MemoryStore()),
      document,
    });

    expect(page.state.kind).toBe('invalid-date');
    expect(page.element.querySelectorAll('h1')).toHaveLength(1);
    const invalid = page.element.querySelector('[data-testid="daily-invalid"]');
    expect(invalid).not.toBeNull();
    expect(invalid?.getAttribute('role')).toBe('status');
    // The invalid state keeps its original direct-child structure: title,
    // detail and one home link, with no shared empty-actions wrapper.
    expect(
      Array.from(invalid?.children ?? []).map((child) => child.tagName),
    ).toEqual(['P', 'P', 'A']);
    expect(
      Array.from(invalid?.children ?? []).map((child) => child.className),
    ).toEqual([
      'daily-page__empty-title',
      'daily-page__empty-text',
      'button button--ghost',
    ]);
    const home = invalid?.querySelector<HTMLAnchorElement>(
      '[data-testid="daily-home"]',
    );
    expect(home?.textContent).toBe('返回大厅');
    expect(home?.getAttribute('href')).toBe('#/');
    expect(page.canvas).toBeNull();
  });
});

describe('daily page played state', () => {
  it('shows the saved score, the injected streak and a challenge link', () => {
    const store = new MemoryStore();
    addDay(store, PREVIOUS_2);
    addDay(store, PREVIOUS_1);
    const card = addDay(store, TODAY);
    const plan = planFor(TODAY);
    const expectedChallenge = challengeHref(
      'minesweeper',
      encodeChallengeLink({
        gameId: 'minesweeper',
        seed: plan.seed,
        config: plan.config,
        card,
      }),
    );

    const page = render(store);

    expect(page.state).toMatchObject({
      kind: 'played',
      date: TODAY,
      gameId: 'minesweeper',
      streak: 3,
      challengeHref: expectedChallenge,
    });
    expect(snapshot(page)).toEqual({
      kind: 'played',
      title: '每日一局',
      h1: '每日一局',
      date: TODAY,
      game: '扫雷',
      status: '今天已打',
      streak: '连续 3 天',
      result: '胜利',
      numbers: ['主数字 42.5', '附加数字 10、81、0', '时间 2026-12-07 21:00'],
      startHref: null,
      challengeHref: expectedChallenge,
      homeHrefs: ['#/'],
      canvas: {
        width: REPORT_CARD_WIDTH,
        height: REPORT_CARD_HEIGHT,
        label:
          '扫雷战报：结果胜利，主数字 42.5，附加数字 10、81、0，时间 2026-12-07 21:00',
      },
    });
    const challengeLink = page.element.querySelector<HTMLAnchorElement>(
      '[data-testid="daily-challenge"]',
    );
    expect(challengeLink?.textContent).toBe('再去挑战朋友');
    expect(challengeLink?.getAttribute('href')).toBe(expectedChallenge);
    expect(challengeLink?.getAttribute('tabindex')).not.toBe('-1');
    expect(actionControls(page.element)).toEqual([
      {
        tag: 'A',
        className: 'button button--primary daily-page__cta',
        testId: 'daily-challenge',
        href: expectedChallenge,
        text: '再去挑战朋友',
      },
      {
        tag: 'A',
        className: 'button button--ghost',
        testId: 'daily-home',
        href: '#/',
        text: '返回大厅',
      },
    ]);
  });

  it('paints the shared report card with the existing renderer', () => {
    const store = new MemoryStore();
    addDay(store, TODAY);

    render(store);

    expect(canvas.calls[0]).toBe('getContext:2d');
    expect(canvas.calls).toContain('save');
    expect(canvas.calls).toContain('clearRect');
    expect(canvas.calls).toContain('fillText:扫雷');
    expect(canvas.calls).toContain('fillText:胜');
  });

  it('escapes stored card text instead of interpreting it as markup', () => {
    const store = new MemoryStore();
    const plan = planFor(TODAY);
    createDailyRecords(storage(store)).add(TODAY, plan.gameId, cardFor(plan, {
      gameTitle: '<img src=x onerror="alert(1)">扫雷',
      timeLabel: '<script>alert(2)</script>',
    }));

    const page = render(store);

    expect(page.element.querySelector('img')).toBeNull();
    expect(page.element.querySelector('script')).toBeNull();
    expect(page.canvas?.getAttribute('aria-label')).toContain(
      '<img src=x onerror="alert(1)">扫雷',
    );
    expect(page.element.textContent).toContain('<script>alert(2)</script>');
  });

  it('keeps the played page usable when the challenge link cannot be encoded', () => {
    const store = new MemoryStore();
    const plan = planFor(TODAY);
    // A hand-edited record can pair a valid card with another game's id; the
    // challenge codec rejects that mismatch, so the page must drop only the link.
    createDailyRecords(storage(store)).add(
      TODAY,
      plan.gameId,
      cardFor(plan, { gameId: 'snake', gameTitle: '贪食蛇' }),
    );

    const page = render(store);

    expect(page.state.kind).toBe('played');
    expect(page.element.querySelector('[data-testid="daily-challenge"]')).toBeNull();
    expect(page.element.querySelector('[data-testid="daily-result"]')).not.toBeNull();
    expect(actionControls(page.element)).toEqual([
      {
        tag: 'A',
        className: 'button button--ghost',
        testId: 'daily-home',
        href: '#/',
        text: '返回大厅',
      },
    ]);
  });
});

/** Named bindings imported from `./page-shared`, ignoring `type` and aliases. */
function sharedPageImports(source: string): string[] {
  const names: string[] = [];
  for (const match of source.matchAll(
    /import\s*\{([^}]*)\}\s*from\s*'\.\/page-shared'/g,
  )) {
    for (const entry of match[1]?.split(',') ?? []) {
      const name = entry
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]
        ?.trim();
      if (name !== undefined && name.length > 0) {
        names.push(name);
      }
    }
  }
  return names;
}

describe('daily page source constraints', () => {
  const source = readFileSync(join(REPO_ROOT, 'src/app/daily-page.ts'), 'utf8');
  const css = readFileSync(join(REPO_ROOT, 'src/app/daily-page.css'), 'utf8');

  it('never reads a clock and derives the date from the caller', () => {
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bnew\s+Date\b/);
    expect(source).not.toMatch(/\bperformance\s*\.\s*now\b/);
    expect(source).toContain('dailyPlanFor(');
    expect(source).toContain('createDailyRecords(');
  });

  it('does not fetch, open a socket or install the playground global', () => {
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/\bXMLHttpRequest\b/);
    expect(source).not.toMatch(/\bWebSocket\b/);
    // The doc comment names the global it must not install; what matters is
    // that no code assigns it.
    expect(source).not.toMatch(/(?:window\.)?__playground\s*=/);
    expect(source).not.toMatch(/window\s*\[/);
  });

  it('reuses the shared page helpers instead of keeping local copies', () => {
    const imports = sharedPageImports(source);
    for (const helper of [
      'requireDocument',
      'reportNumberParts',
      'pageElement',
      'homeButtonMarkup',
      'resultLabel',
      'canvasTextAlternative',
      'actionsMarkup',
      'buttonMarkup',
    ]) {
      expect(imports, `daily-page should import shared ${helper}`).toContain(
        helper,
      );
      expect(
        source,
        `daily-page should call shared ${helper}`,
      ).toMatch(new RegExp(`\\b${helper}\\s*\\(`));
      expect(
        source,
        `daily-page should not keep a local ${helper}`,
      ).not.toMatch(
        new RegExp(`\\b(?:function|const|let|var)\\s+${helper}\\b`),
      );
    }
    expect(source).not.toContain('RESULT_LABELS');
    // All page buttons go through buttonMarkup; no hand-written button template
    // may creep back in and drift from the shared class/attribute contract.
    expect(source).not.toContain('class="button');
    expect(source).not.toMatch(/<a\s/);
    expect(
      (source.match(/\bbuttonMarkup\s*\(/g) ?? []).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      (source.match(/\bhomeButtonMarkup\s*\(/g) ?? []).length,
    ).toBeGreaterThanOrEqual(3);
  });

  it('reuses the shared report-card renderer and imports its own stylesheet', () => {
    expect(source).toContain('drawReportCard');
    expect(source).toContain("import './daily-page.css'");
    expect(source).not.toMatch(/createElement\(['"]canvas['"]\)/);
  });

  it('keeps a 44px-or-larger CTA and narrow-screen overflow rules', () => {
    expect(css).toContain('.daily-page__cta');
    expect(css).toMatch(/min-height:\s*(?:4[4-9]|[5-9]\d)px/);
    expect(css).toContain('min-width: 0');
    expect(css).toContain('overflow-wrap: anywhere');
    expect(css).toMatch(/@media \(max-width: 560px\)/);
    expect(css).toContain('.daily-page__actions');
    expect(css).toContain('.daily-page__canvas');
  });
});
