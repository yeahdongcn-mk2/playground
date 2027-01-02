// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REPORT_CARD_HEIGHT,
  REPORT_CARD_WIDTH,
  type ReportCard,
} from '../share/report-card';
import {
  REPORT_LINK_MAX_CODE_LENGTH,
  REPORT_LINK_VERSION,
  encodeReportLink,
} from '../share/report-link';
import { REPORT_SUMMARY_GAME_IDS } from '../share/report-summary';
import {
  REPORT_PAGE_ERROR_TITLE,
  renderReportPage,
  resolveReportPageState,
} from './report-page';

const TIME_LABEL = '2026-12-03 21:25';

/** One complete card per reportable game, in registry order. */
const FIXTURES = [
  {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'won',
    primaryNumber: 120,
    secondaryNumbers: [4, 132],
    accent: '#a3e635',
  },
  {
    gameId: 'tetris',
    gameTitle: '俄罗斯方块',
    result: 'lost',
    primaryNumber: 2400,
    secondaryNumbers: [12, 2],
    accent: '#c084fc',
  },
  {
    gameId: '2048',
    gameTitle: '2048',
    result: 'won',
    primaryNumber: 12345,
    secondaryNumbers: [2048, 5],
    accent: '#fbbf24',
  },
  {
    gameId: 'breakout',
    gameTitle: '打砖块',
    result: 'lost',
    primaryNumber: 1250,
    secondaryNumbers: [3, 2],
    accent: '#22d3ee',
  },
  {
    gameId: 'minesweeper',
    gameTitle: '扫雷',
    result: 'won',
    primaryNumber: 42.5,
    secondaryNumbers: [10, 81, 0],
    accent: '#f472b6',
  },
  {
    gameId: 'zhen-sha',
    gameTitle: '镇煞',
    result: 'ended',
    primaryNumber: 7,
    secondaryNumbers: [42, 0.5, 3],
    accent: '#f6c453',
  },
] as const satisfies readonly Omit<ReportCard, 'timeLabel'>[];

const RESULT_LABELS: Readonly<Record<ReportCard['result'], string>> = {
  won: '胜利',
  lost: '失败',
  ended: '结束',
};

function cardFor(fixture: (typeof FIXTURES)[number]): ReportCard {
  return {
    ...fixture,
    secondaryNumbers: [...fixture.secondaryNumbers],
    timeLabel: TIME_LABEL,
  };
}

const SNAKE = cardFor(FIXTURES[0]);
const SNAKE_HASH = `#/report/snake/${encodeReportLink(SNAKE)}`;

const BLANK_CARD: ReportCard = {
  gameId: 'blank',
  gameTitle: '空白画布',
  result: 'ended',
  primaryNumber: 0,
  secondaryNumbers: [],
  timeLabel: TIME_LABEL,
  accent: '#94a3b8',
};

// Resolve repository files from this test's own location so the checks do not
// depend on the working directory Vitest was started from.
const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');
const APP_CSS = readFileSync(join(REPO_ROOT, 'src/styles/app.css'), 'utf8');
const REPORT_PAGE_SOURCE = readFileSync(join(TEST_DIR, 'report-page.ts'), 'utf8');

/** Encode arbitrary JSON the way a hostile or stale client could. */
function rawCode(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

const VALID_PAYLOAD = {
  version: REPORT_LINK_VERSION,
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 120,
  secondaryNumbers: [4, 132],
  timeLabel: TIME_LABEL,
  accent: '#a3e635',
};

interface FakeCanvas {
  readonly calls: string[];
  restore(): void;
}

/**
 * Install a recording 2D context so the real shared renderer can run in jsdom.
 *
 * jsdom ships `getContext` without a Canvas implementation; the fake records
 * the primitive calls instead, which also proves `drawReportCard` was used.
 */
function installFakeCanvas(): FakeCanvas {
  const calls: string[] = [];
  const original = Object.getOwnPropertyDescriptor(
    HTMLCanvasElement.prototype,
    'getContext',
  );
  const context: Record<string, unknown> = {
    fillRect: (...args: number[]) => calls.push(`fillRect:${args.join(',')}`),
    fillText: (...args: unknown[]) => calls.push(`fillText:${String(args[0])}`),
    beginPath: () => calls.push('beginPath'),
    arc: () => calls.push('arc'),
    stroke: () => calls.push('stroke'),
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    clearRect: (...args: number[]) => calls.push(`clearRect:${args.join(',')}`),
    scale: (...args: number[]) => calls.push(`scale:${args.join(',')}`),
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
      Object.defineProperty(
        HTMLCanvasElement.prototype,
        'getContext',
        original,
      );
    },
  };
}

/** The report page's own stylesheet block, bounded by the next section. */
function reportCssBlock(): string {
  const start = APP_CSS.indexOf('/* ---------- report page ---------- */');
  const end = APP_CSS.indexOf('/* ---------- responsive ---------- */', start);
  if (start < 0 || end < 0) {
    throw new Error('src/styles/app.css is missing the report page block');
  }
  return APP_CSS.slice(start, end);
}

let canvas: FakeCanvas;

beforeEach(() => {
  document.body.replaceChildren();
  window.localStorage.clear();
  canvas = installFakeCanvas();
});

afterEach(() => {
  canvas.restore();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('report page ready state', () => {
  it('renders one h1, the game result and both CTAs', () => {
    const page = renderReportPage(SNAKE_HASH);

    expect(page.state.kind).toBe('ready');
    expect(page.element.querySelectorAll('h1')).toHaveLength(1);
    expect(page.element.querySelector('h1')?.textContent).toBe('贪食蛇');
    expect(page.element.textContent).toContain(`结果：${RESULT_LABELS.won}`);
    expect(page.element.textContent).toContain(`分享时间：${TIME_LABEL}`);

    const playAgain = page.element.querySelector<HTMLAnchorElement>(
      '[data-testid="report-play-again"]',
    );
    expect(playAgain?.textContent).toBe('再玩一局');
    expect(playAgain?.getAttribute('href')).toBe('#/games/snake');
    // Anchors are keyboard operable unless an explicit negative tabindex
    // removes them from the tab order.
    expect(playAgain?.getAttribute('tabindex')).not.toBe('-1');

    const home = page.element.querySelector<HTMLAnchorElement>(
      '[data-testid="report-home"]',
    );
    expect(home?.textContent).toBe('返回大厅');
    expect(home?.getAttribute('href')).toBe('#/');
    expect(home?.getAttribute('tabindex')).not.toBe('-1');

    expect(page.title).toBe('贪食蛇 战报');
  });

  it('paints the shared card on a 1080x1440 canvas with a text alternative', () => {
    const page = renderReportPage(SNAKE_HASH);
    const drawn = page.canvas;

    expect(drawn).not.toBeNull();
    expect(drawn?.width).toBe(REPORT_CARD_WIDTH);
    expect(drawn?.height).toBe(REPORT_CARD_HEIGHT);
    expect(drawn?.getAttribute('role')).toBe('img');

    const label = drawn?.getAttribute('aria-label') ?? '';
    expect(label).toContain('贪食蛇');
    expect(label).toContain(RESULT_LABELS.won);
    expect(label).toContain(String(SNAKE.primaryNumber));
    // Supporting numbers exist only on the canvas, so the text alternative
    // has to repeat them for screen readers.
    expect(label).toContain(`附加数字 ${SNAKE.secondaryNumbers.join('、')}`);
    expect(label).toContain(TIME_LABEL);

    // The shared renderer really ran: it starts with save + clearRect and
    // paints the game title and the result badge.
    expect(canvas.calls[0]).toBe('getContext:2d');
    expect(canvas.calls).toContain('save');
    expect(canvas.calls).toContain(
      `clearRect:0,0,${REPORT_CARD_WIDTH},${REPORT_CARD_HEIGHT}`,
    );
    expect(canvas.calls).toContain('fillText:贪食蛇');
    expect(canvas.calls).toContain('fillText:胜');
  });

  it('formats text-alternative numbers like the painted card', () => {
    const precise: ReportCard = {
      ...SNAKE,
      primaryNumber: 0.3333333333333333,
      secondaryNumbers: [1.23456, 2, 3],
    };
    const page = renderReportPage(
      `#/report/snake/${encodeReportLink(precise)}`,
    );
    const label = page.canvas?.getAttribute('aria-label') ?? '';

    expect(label).toContain('主数字 0.333，');
    expect(label).toContain('附加数字 1.235、2、3');
    expect(label).not.toContain('0.3333333333333333');
  });

  it('omits the supporting-number phrase when a card has none', () => {
    const noSecondary: ReportCard = { ...SNAKE, secondaryNumbers: [] };
    const page = renderReportPage(
      `#/report/snake/${encodeReportLink(noSecondary)}`,
    );
    const label = page.canvas?.getAttribute('aria-label') ?? '';

    expect(label).not.toContain('附加数字');
    expect(label).toContain('主数字 120');
  });

  it.each(FIXTURES)('renders the $gameId card and its play-again link', (fixture) => {
    const card = cardFor(fixture);
    const page = renderReportPage(
      `#/report/${fixture.gameId}/${encodeReportLink(card)}`,
    );

    expect(page.state.kind).toBe('ready');
    expect(page.element.querySelector('h1')?.textContent).toBe(
      fixture.gameTitle,
    );
    expect(page.element.textContent).toContain(
      `结果：${RESULT_LABELS[fixture.result]}`,
    );
    expect(
      page.element
        .querySelector('[data-testid="report-play-again"]')
        ?.getAttribute('href'),
    ).toBe(`#/games/${fixture.gameId}`);
    expect(page.canvas?.getAttribute('aria-label')).toContain(
      `附加数字 ${card.secondaryNumbers.join('、')}`,
    );
  });

  it('escapes a hostile card title and time label instead of injecting HTML', () => {
    const hostile: ReportCard = {
      ...SNAKE,
      gameTitle: '<img src=x onerror=alert(1)>',
      timeLabel: '</h1><script>bad()</script>',
    };
    const page = renderReportPage(
      `#/report/snake/${encodeReportLink(hostile)}`,
    );

    expect(page.state.kind).toBe('ready');
    expect(page.element.querySelector('img')).toBeNull();
    expect(page.element.querySelector('script')).toBeNull();
    expect(page.element.querySelector('h1')?.textContent).toBe(
      hostile.gameTitle,
    );
    expect(page.element.textContent).toContain(hostile.timeLabel);
  });
});

describe('report page canvas fallback', () => {
  it('renders the summary as visible text when the 2D context is unavailable', () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value: () => null,
    });

    const page = renderReportPage(SNAKE_HASH);

    expect(page.state.kind).toBe('ready');
    expect(page.title).toBe('贪食蛇 战报');
    expect(page.canvas).toBeNull();
    expect(page.element.querySelector('canvas')).toBeNull();
    expect(page.element.querySelector('h1')?.textContent).toBe('贪食蛇');
    expect(page.element.textContent).toContain(`结果：${RESULT_LABELS.won}`);

    const summary = page.element.querySelector<HTMLElement>(
      '[data-testid="report-text-summary"]',
    );
    expect(summary).not.toBeNull();
    // Same numbers and time the painted card (and its aria-label) would show.
    expect(summary?.textContent).toContain('主数字 120');
    expect(summary?.textContent).toContain('附加数字 4、132');
    expect(summary?.textContent).toContain('时间 2026-12-03 21:25');

    // The fallback keeps both CTAs.
    expect(
      page.element
        .querySelector('[data-testid="report-play-again"]')
        ?.getAttribute('href'),
    ).toBe('#/games/snake');
    expect(
      page.element
        .querySelector('[data-testid="report-home"]')
        ?.getAttribute('href'),
    ).toBe('#/');
    expect(consoleWarn).toHaveBeenCalled();
  });

  it('omits the supporting-number phrase in the fallback too', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value: () => null,
    });

    const noSecondary: ReportCard = { ...SNAKE, secondaryNumbers: [] };
    const page = renderReportPage(
      `#/report/snake/${encodeReportLink(noSecondary)}`,
    );
    const summary = page.element.querySelector(
      '[data-testid="report-text-summary"]',
    );

    expect(summary?.textContent).not.toContain('附加数字');
    expect(summary?.textContent).toContain('主数字 120');
  });

  it('escapes a hostile game title inside the fallback summary', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value: () => null,
    });

    const hostile: ReportCard = {
      ...SNAKE,
      gameTitle: '<img src=x onerror=alert(1)>',
    };
    const page = renderReportPage(
      `#/report/snake/${encodeReportLink(hostile)}`,
    );
    const summary = page.element.querySelector<HTMLElement>(
      '[data-testid="report-text-summary"]',
    );

    expect(page.canvas).toBeNull();
    expect(summary).not.toBeNull();
    // The fallback builds its summary with a template string, so dropping
    // escapeHtml at this one call site would inject a live img node here.
    expect(summary?.querySelector('img')).toBeNull();
    expect(summary?.textContent).toContain(hostile.gameTitle);
  });
});

describe('report page error state', () => {
  it('renders the Chinese error state when the report path cannot be parsed', () => {
    const page = renderReportPage('#/report/');

    expect(page.state).toMatchObject({ kind: 'error', reason: 'invalid-route' });
    expect(page.title).toBe(REPORT_PAGE_ERROR_TITLE);
    expect(page.canvas).toBeNull();
    expect(page.element.querySelectorAll('h1')).toHaveLength(1);
    expect(page.element.querySelector('h1')?.textContent).toBe(
      REPORT_PAGE_ERROR_TITLE,
    );
    expect(page.element.textContent).toContain('战报链接格式不正确');
    expect(page.element.querySelector('canvas')).toBeNull();
    expect(
      page.element
        .querySelector('[data-testid="report-home"]')
        ?.getAttribute('href'),
    ).toBe('#/');
    expect(canvas.calls).toEqual([]);
  });

  const MALFORMED: ReadonlyArray<readonly [string, string, string]> = [
    ['missing code', '#/report', 'invalid-route'],
    ['empty path', '#/report/', 'invalid-route'],
    ['missing code after game', '#/report/snake', 'invalid-route'],
    ['empty code', '#/report/snake/', 'invalid-route'],
    ['extra segment', '#/report/snake/abc/def', 'invalid-route'],
    ['uppercase game id', '#/report/SNAKE/abc', 'invalid-route'],
    ['invalid base64url', '#/report/snake/$$$$', 'unreadable-link'],
    ['truncated base64url', '#/report/snake/abcde', 'unreadable-link'],
    [
      'too long',
      `#/report/snake/${'a'.repeat(REPORT_LINK_MAX_CODE_LENGTH + 1)}`,
      'unreadable-link',
    ],
    [
      'non-JSON',
      `#/report/snake/${Buffer.from('not json', 'utf8').toString('base64url')}`,
      'unreadable-link',
    ],
    [
      'unknown game payload',
      `#/report/pacman/${rawCode({ ...VALID_PAYLOAD, gameId: 'pacman' })}`,
      'unreadable-link',
    ],
    [
      'route game id differs from the card',
      `#/report/snake/${encodeReportLink(cardFor(FIXTURES[1]))}`,
      'game-mismatch',
    ],
    [
      'blank game has no report',
      `#/report/blank/${encodeReportLink(BLANK_CARD)}`,
      'unsupported-game',
    ],
  ];

  it.each(MALFORMED)(
    'renders a Chinese error state for %s without throwing',
    (_name, hash, reason) => {
      const page = renderReportPage(hash);

      expect(page.state).toMatchObject({ kind: 'error', reason });
      expect(page.title).toBe(REPORT_PAGE_ERROR_TITLE);
      expect(page.element.querySelectorAll('h1')).toHaveLength(1);
      expect(page.element.querySelector('h1')?.textContent).toBe(
        REPORT_PAGE_ERROR_TITLE,
      );
      expect(page.element.querySelector('canvas')).toBeNull();
      expect(page.canvas).toBeNull();
      expect(page.element.textContent).toContain('返回大厅');
      expect(canvas.calls).toEqual([]);
    },
  );

  it('never throws for a pathological hash', () => {
    expect(() => resolveReportPageState(`#/report/snake/${'x'.repeat(5000)}`)).not
      .toThrow();
    expect(() => resolveReportPageState('#/report/\u0000/\u0000')).not.toThrow();
    expect(() => renderReportPage('#/report/snake/%')).not.toThrow();
  });
});

describe('report page shared game-id predicate', () => {
  it('accepts every legal id from the shared report-summary registry', () => {
    // Drive the loop from the shared registry so a newly added report-summary
    // game fails here until the page's fixture and narrowing stay in sync.
    for (const gameId of REPORT_SUMMARY_GAME_IDS) {
      const fixture = FIXTURES.find((candidate) => candidate.gameId === gameId);
      if (fixture === undefined) {
        throw new Error(`missing report-page fixture for ${gameId}`);
      }
      const state = resolveReportPageState(
        `#/report/${gameId}/${encodeReportLink(cardFor(fixture))}`,
      );

      expect(state).toMatchObject({
        kind: 'ready',
        card: { gameId },
      });
    }
  });

  it('keeps unknown ids on the existing error paths', () => {
    // An id outside the report-card registry still fails while decoding.
    const unknownPayload = rawCode({ ...VALID_PAYLOAD, gameId: 'pacman' });
    expect(resolveReportPageState(`#/report/pacman/${unknownPayload}`)).toEqual({
      kind: 'error',
      reason: 'unreadable-link',
      message: '战报链接中的游戏暂不支持战报。',
    });

    // A known id with no report summary still reaches the shared predicate.
    expect(
      resolveReportPageState(
        `#/report/blank/${encodeReportLink(BLANK_CARD)}`,
      ),
    ).toEqual({
      kind: 'error',
      reason: 'unsupported-game',
      message: '战报链接中的游戏暂不支持战报。',
    });
  });

  it('keeps a non-string game id as an unreadable link', () => {
    for (const gameId of [42, null, true, ['snake'], { id: 'snake' }]) {
      const payload = rawCode({ ...VALID_PAYLOAD, gameId });

      expect(
        resolveReportPageState(`#/report/snake/${payload}`),
      ).toEqual({
        kind: 'error',
        reason: 'unreadable-link',
        message: '战报链接内容不完整或格式有误。',
      });
    }
  });
});

describe('report page shared helpers', () => {
  it('imports and calls the shared report-summary game-id predicate', () => {
    const sharedImport =
      /import\s*\{([^}]*)\}\s*from\s*'\.\.\/share\/report-summary';/.exec(
        REPORT_PAGE_SOURCE,
      );
    expect(sharedImport, 'report-page.ts must import ../share/report-summary')
      .not.toBeNull();
    expect(sharedImport?.[1] ?? '').toMatch(/\bisReportSummaryGameId\b/);
    expect(REPORT_PAGE_SOURCE).not.toMatch(
      /\bfunction\s+isReportSummaryGameId\b/,
    );
    // The imported predicate must guard the resolved card, not merely appear
    // in the import list.
    expect(REPORT_PAGE_SOURCE).toMatch(
      /\bif\s*\(\s*!isReportSummaryGameId\s*\(\s*card\.gameId\s*\)\s*\)/,
    );
  });

  it('imports and calls the shared page helpers instead of local templates', () => {
    const sharedImport =
      /import\s*\{([^}]*)\}\s*from\s*'\.\/page-shared';/.exec(
        REPORT_PAGE_SOURCE,
      );
    expect(sharedImport, 'report-page.ts must import ./page-shared').not
      .toBeNull();
    const bindings = sharedImport?.[1] ?? '';
    for (const helper of [
      'actionsMarkup',
      'buttonMarkup',
      'canvasTextAlternative',
      'cardMarkup',
      'requireDocument',
      'resultLabel',
    ]) {
      expect(bindings, `report-page.ts must import ${helper}`).toMatch(
        new RegExp(`\\b${helper}\\b`),
      );
    }
    // page-shared is reachable from the eager shell, so pulling its generic
    // html/rawHtml template helpers into this lazy page would retain their
    // implementation in the entry chunk and push total JS over the budget.
    expect(bindings).not.toMatch(/\bhtml\b/);
    expect(bindings).not.toMatch(/\brawHtml\b/);

    // Call sites, not just names in the import list, prove the shared helpers
    // actually build the page, its cards/buttons and the text fallback.
    for (const call of [
      /\brequireDocument\s*\(/,
      /\bcardMarkup\s*\(/,
      /\bbuttonMarkup\s*\(/,
      /\bactionsMarkup\s*\(/,
      /\bcanvasTextAlternative\s*\(/,
      /\bresultLabel\s*\(/,
    ]) {
      expect(REPORT_PAGE_SOURCE, `missing shared call ${call}`).toMatch(call);
    }

    expect(REPORT_PAGE_SOURCE).toContain("from '../core/dom'");
    expect(REPORT_PAGE_SOURCE).toContain('escapeHtml(');
    expect(REPORT_PAGE_SOURCE).not.toContain('class="button');
    expect(REPORT_PAGE_SOURCE).not.toContain('<section class="report-page');
    expect(REPORT_PAGE_SOURCE).not.toContain('data-testid="report-');
  });
});

describe('report page read-only contract', () => {
  it('reads only the link and never storage', () => {
    // jsdom implements Storage through a Proxy, so spying on the instance
    // never sees `window.localStorage.getItem(...)`; the shared prototype is
    // the only observation point that can fail on a real read.
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');

    renderReportPage(SNAKE_HASH);
    renderReportPage('#/report/snake/$$$$');

    expect(getItem).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });

  it('proves the storage probe observes a real read', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem');

    window.localStorage.getItem('playground:v1:snake.highscore');

    expect(getItem).toHaveBeenCalledWith('playground:v1:snake.highscore');
  });

  it('keeps storage, game mounting and clocks out of the page source', () => {
    expect(REPORT_PAGE_SOURCE).not.toMatch(
      /localStorage|sessionStorage|createBrowserStorage/,
    );
    expect(REPORT_PAGE_SOURCE).not.toMatch(/findGame|\.mount\(/);
    expect(REPORT_PAGE_SOURCE).not.toMatch(/Date\.now|Math\.random|fetch\(/);
  });

  // Static guard only: this sees the CSS text, not a laid-out 320x640 page.
  // Real horizontal-overflow coverage lives in the browser screenshot suite
  // (#632), so do not read this test as proof that the layout does not scroll.
  it('keeps the static report-page CSS guardrails', () => {
    const block = reportCssBlock();

    // Rule-scoped checks: touching another rule's declaration must not satisfy
    // these guards.
    expect(block).toMatch(/\.report-page\s*\{[^}]*min-width:\s*0/);
    expect(block).toMatch(/\.report-page__actions\s*\{[^}]*flex-wrap:\s*wrap/);
    expect(block).toMatch(
      /\.report-page__actions \.button\s*\{[^}]*overflow-wrap:\s*anywhere/,
    );
    expect(block).toMatch(/\.report-page__card\s*\{[^}]*width:\s*100%/);
    // The text fallback sits inside the existing card frame, so it must not
    // add a second border/background of its own, and long text must wrap.
    expect(block).toMatch(
      /\.report-page__fallback\s*\{[^}]*min-width:\s*0[^}]*padding:\s*clamp/,
    );
    expect(block).not.toMatch(/\.report-page__fallback\s*\{[^}]*border:/);
    expect(block).toMatch(
      /\.report-page__fallback-summary\s*\{[^}]*overflow-wrap:\s*anywhere/,
    );
    expect(block).not.toMatch(/animation|@keyframes/);
    // The shared reduced-motion override still disables transitions globally.
    expect(APP_CSS).toContain('@media (prefers-reduced-motion: reduce)');
  });
});
