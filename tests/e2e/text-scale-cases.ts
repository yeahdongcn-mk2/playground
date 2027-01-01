import type { Page, Route } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  expectNoNetworkCalls,
  installNetworkProbe,
  verifyNetworkProbe,
} from './network-probe';
import {
  REPORT_HISTORY_STORAGE_KEY,
  REPORT_HISTORY_VERSION,
} from '../../src/share/report-history';
import { DAILY_RECORD_STORAGE_KEY, DAILY_RECORD_VERSION } from '../../src/share/daily-record';
import { GHOST_LEDGER_STORAGE_KEY, GHOST_LEDGER_VERSION } from '../../src/share/ghost-ledger';
import {
  ACHIEVEMENT_PROGRESS_STORAGE_KEY,
  ACHIEVEMENT_PROGRESS_VERSION,
} from '../../src/share/achievements';
import { SAVE_FILE_KEY_PREFIX } from '../../src/share/save-file';
import { SETTINGS_STORAGE_KEYS } from '../../src/share/settings';
import { encodeReportLink } from '../../src/share/report-link';
import type { ReportCard } from '../../src/share/report-card';

/**
 * Issue #2398 large / xlarge text-scale matrix, shared by the desktop
 * Chromium, Pixel 7 and mobile-webkit projects.
 *
 * Every page (lobby, about, settings, records, achievements, daily's three
 * states, ghosts' three states, report's valid / unusable links, the unknown
 * route error and the lazy-route loading state) runs through the same matrix at
 * both `large` (20px root) and `xlarge` (24px root), in both the 1440x1000 and
 * 320x640 viewports. Each tier is compared against the real `normal` (16px
 * root) render of the same page and viewport, so the assertions cannot be
 * satisfied by a stylesheet that ignores the tier or by shrinking text:
 *
 * - `html[data-text-scale]` mirrors the seeded setting and the computed root /
 *   body font sizes are exactly 16 / 20 / 24px;
 * - representative text on the page reports a strictly larger computed
 *   `font-size` than the previous tier;
 * - the document never scrolls horizontally (`scrollWidth` stays within both
 *   `window.innerWidth` and the document client width);
 * - every key container stays horizontally inside the viewport, does not clip
 *   its own content sideways and keeps a non-empty box;
 * - sampled text keeps its full scroll box, key controls are at least 44x44,
 *   and every control has an uncovered centre point (bounding-box and
 *   `elementFromPoint` checks);
 * - the network probe stays at zero fetch / XHR / WebSocket calls and the
 *   document emits no console error.
 *
 * The existing normal-tier cases are not edited; the `normal` pass here only
 * measures the baseline each `large` / `xlarge` pass must exceed.
 *
 * `text-scale.spec.ts` (desktop Chromium), `text-scale.mobile.spec.ts`
 * (Chromium phone) and `text-scale.mobile.webkit.spec.ts` (WebKit phone) only
 * wire `defineTextScaleCases()` in.
 */

// The matrix measures layout and zero app network calls only; blocking service
// workers keeps the lazy report chunk a real request that the loading-state
// case can hold open deterministically in every project.
test.use({ timezoneId: 'UTC', serviceWorkers: 'block' });

/** Viewports the matrix covers in every Playwright project. */
const VIEWPORTS = [
  { width: 1440, height: 1000 },
  { width: 320, height: 640 },
] as const;

type Tier = 'normal' | 'large' | 'xlarge';

/** Root font size contract for each tier (settings.textScale). */
const TIER_ROOT_PX: Readonly<Record<Tier, number>> = {
  normal: 16,
  large: 20,
  xlarge: 24,
};

const LARGE_TIERS = ['large', 'xlarge'] as const satisfies readonly Tier[];

/** Allowed sub-pixel slack for layout and scroll comparisons. */
const SLACK_PX = 1;

/** Minimum touch target in CSS pixels. */
const MIN_TOUCH_TARGET_PX = 44;

/** Session flag that makes the invalid-date daily case override the clock. */
const INVALID_CLOCK_FLAG = '__text_scale_invalid_clock__';

/** Fixed local noon for the daily states (UTC is pinned for this module). */
const DAILY_DATE = '2026-12-08';
const DAILY_FIXED_TIME = new Date(`${DAILY_DATE}T12:00:00.000Z`);

/** Shell key that stores the selected text scale. */
const TEXT_SCALE_KEY = `${SAVE_FILE_KEY_PREFIX}${SETTINGS_STORAGE_KEYS.textScale}`;
const HISTORY_KEY = `${SAVE_FILE_KEY_PREFIX}${REPORT_HISTORY_STORAGE_KEY}`;
const DAILY_KEY = `${SAVE_FILE_KEY_PREFIX}${DAILY_RECORD_STORAGE_KEY}`;
const GHOST_KEY = `${SAVE_FILE_KEY_PREFIX}${GHOST_LEDGER_STORAGE_KEY}`;
const ACHIEVEMENT_KEY = `${SAVE_FILE_KEY_PREFIX}${ACHIEVEMENT_PROGRESS_STORAGE_KEY}`;

/** Valid Zhen Sha ghost runs shared by the lobby strip and the ghost wall. */
const GHOST_HISTORY = JSON.stringify({
  version: GHOST_LEDGER_VERSION,
  entries: [
    {
      game: 'zhen-sha',
      at: 1_798_453_800_000,
      run: {
        version: 1,
        seed: 7,
        firstTelegraphTicks: 180,
        inputs: [
          { action: 'block', tick: 180 },
          { action: 'block', tick: 360 },
          { action: 'block', tick: 540 },
          { action: 'charge', tick: 560 },
          { action: 'strike', tick: 570 },
        ],
        result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 3 },
      },
    },
    {
      game: 'zhen-sha',
      at: 1_798_451_400_000,
      run: {
        version: 1,
        seed: 11,
        firstTelegraphTicks: 270,
        inputs: [
          { action: 'block', tick: 270 },
          { action: 'charge', tick: 600 },
          { action: 'strike', tick: 720 },
        ],
        result: { status: 'lost', elapsedMs: 92_500, perfects: 0 },
      },
    },
  ],
});

/** Long card values stress wrapping, dates and numbers at both large tiers. */
const TODAY_CARD = {
  gameId: 'zhen-sha',
  gameTitle: '镇煞·长夜无尽试炼加时挑战赛',
  result: 'won',
  primaryNumber: 123_456_789,
  secondaryNumbers: [987_654, 12_345, 6789],
  timeLabel: '2026-12-08 23:59:59（第 128 届无尽杯决赛加时）',
  accent: '#f0abfc',
};
const PREVIOUS_CARD = {
  gameId: 'snake',
  gameTitle: '贪吃蛇·极速无尽模式周末挑战赛',
  result: 'lost',
  primaryNumber: 98_765,
  secondaryNumbers: [4321, 987],
  timeLabel: '2026-12-07 08:05:09（连续第 30 日打卡）',
  accent: '#4ade80',
};
const OLDER_CARD = {
  gameId: 'tetris',
  gameTitle: '俄罗斯方块·大师难度马拉松',
  result: 'ended',
  primaryNumber: 1_234_567,
  secondaryNumbers: [42, 18],
  timeLabel: '2026-12-06 00:00:00（跨年倒计时特别场）',
  accent: '#60a5fa',
};
const TODAY_ENTRY = { date: DAILY_DATE, game: 'zhen-sha', card: TODAY_CARD };
const PREVIOUS_ENTRY = { date: '2026-12-07', game: 'snake', card: PREVIOUS_CARD };
const OLDER_ENTRY = { date: '2026-12-06', game: 'tetris', card: OLDER_CARD };

function dailyHistory(entries: readonly unknown[]): string {
  return JSON.stringify({ version: DAILY_RECORD_VERSION, entries });
}

const LONG_HISTORY = JSON.stringify({
  version: REPORT_HISTORY_VERSION,
  entries: [
    { at: 1_798_504_800_000, card: TODAY_CARD },
    { at: 1_798_416_000_000, card: PREVIOUS_CARD },
    { at: 1_798_320_000_000, card: OLDER_CARD },
  ],
});

const LONG_BEST_SCORES: Readonly<Record<string, string>> = {
  [`${SAVE_FILE_KEY_PREFIX}snake.best.hard`]: '123456789',
  [`${SAVE_FILE_KEY_PREFIX}tetris.best.hard`]: '12345678',
  [`${SAVE_FILE_KEY_PREFIX}2048.best.hard`]: '123456',
  [`${SAVE_FILE_KEY_PREFIX}breakout.best.hard`]: '12345',
};

const ACHIEVEMENT_PROGRESS = JSON.stringify({
  version: ACHIEVEMENT_PROGRESS_VERSION,
  plays: {
    snake: 10,
    tetris: 1,
    '2048': 2,
    breakout: 0,
    minesweeper: 4,
    'zhen-sha': 1,
  },
  dailyDays: 3,
});

/** Card behind the valid report deep link. */
const REPORT_CARD: ReportCard = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 120,
  secondaryNumbers: [4, 132],
  timeLabel: '2026-12-03 21:25',
  accent: '#a3e635',
};
const REPORT_CODE = encodeReportLink(REPORT_CARD);
const REPORT_ROUTE = `#/report/snake/${REPORT_CODE}`;

/** Lazy chunk held open by the loading-state case. */
const REPORT_CHUNK_PATTERN = /\/assets\/report-page-[^/]+\.js$/;

const GAME_CARD_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
  'blank',
] as const;

type SeedMap = Readonly<Record<string, string>>;

interface SceneSpec {
  readonly id: string;
  readonly route: string;
  /** Use the fixed daily clock so seeded daily dates are deterministic. */
  readonly fixedClock?: boolean;
  /** Render the daily invalid-date state by making `new Date()` unusable. */
  readonly invalidClock?: boolean;
  /** Hold this lazy chunk so the route stays in its loading state. */
  readonly holdChunk?: RegExp;
  /** Extra localStorage entries on top of the selected text scale. */
  readonly seeds?: SeedMap;
  /** Wait until the scene has painted its complete state. */
  readonly wait: (page: Page) => Promise<void>;
  /** Key containers that must stay inside the viewport without clipping. */
  readonly containers: readonly string[];
  /** Representative text whose computed font-size must grow per tier. */
  readonly samples: readonly string[];
  /** Key controls that must keep a 44x44 uncovered target inside the viewport. */
  readonly targets: readonly string[];
}

/** Shell containers, sample and control checked on every page. */
const COMMON_CONTAINERS = ['.site-header', '.site-footer'] as const;
const COMMON_SAMPLES = ['.brand-text strong'] as const;
const COMMON_TARGETS = ['[data-testid="enter-settings"]'] as const;

const SCENES: readonly SceneSpec[] = [
  {
    id: 'lobby',
    route: '#/',
    seeds: { [GHOST_KEY]: GHOST_HISTORY },
    wait: async (page) => {
      await expect(page.locator('#app')).toHaveAttribute('data-route', 'home');
      for (const gameId of GAME_CARD_IDS) {
        await expect(
          page.getByTestId(`game-card-${gameId}`),
          `lobby card ${gameId}`,
        ).toBeVisible();
      }
      await expect(page.getByTestId('enter-daily')).toBeVisible();
      await expect(page.getByTestId('hub-ghost')).toBeVisible();
      await expect(page.getByTestId('enter-about')).toBeVisible();
      await expect(page.getByTestId('enter-online-minesweeper')).toBeVisible();
    },
    containers: [
      ...COMMON_CONTAINERS,
      '.hub',
      '.hero',
      '.hero-copy',
      '.hero-visual',
      '.hero-secondary-entries',
      '.hero-actions',
      '#games',
      '.game-grid',
      '.game-card',
      '.section-heading',
      '.section-note',
      '[data-testid="hub-ghost"]',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.lede',
      '.hero-made',
      '.game-card-genre',
      '.game-card-played',
      '.hub-ghost__meta',
      '.section-heading p',
    ],
    targets: [
      ...COMMON_TARGETS,
      '.hero-actions .button',
      '.hero-secondary-entries .button',
      '.game-card',
      '[data-testid="hub-ghost-replay"]',
      '[data-testid="enter-about"]',
    ],
  },
  {
    id: 'about',
    route: '#/about',
    wait: async (page) => {
      await expect(page.getByTestId('about-page')).toBeVisible();
      await expect(page.getByTestId('about-features')).toBeVisible();
      await expect(page.getByTestId('about-quick-start')).toBeVisible();
      await expect(page.getByTestId('about-next')).toBeVisible();
    },
    containers: [
      ...COMMON_CONTAINERS,
      '[data-testid="about-page"]',
      '.about-page__header',
      '[data-testid="about-features"]',
      '.feature-grid',
      '.feature-card',
      '[data-testid="about-quick-start"]',
      '.steps',
      '.code-card',
      '[data-testid="about-next"]',
      '.about-page__footer',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.about-page__lede',
      '.feature-card p',
      '.steps li span',
      '.section-note',
    ],
    targets: [
      ...COMMON_TARGETS,
      '[data-testid="about-home"]',
    ],
  },
  {
    id: 'settings',
    route: '#/settings',
    wait: async (page) => {
      await expect(page.getByTestId('settings-page')).toBeVisible();
      await expect(page.getByTestId('settings-text-large')).toBeAttached();
      await expect(page.getByTestId('settings-home')).toBeVisible();
    },
    containers: [
      ...COMMON_CONTAINERS,
      '[data-testid="settings-page"]',
      '.settings-page__header',
      '.settings-page__groups',
      '.settings-card',
      '.settings-page__footer',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.settings-page__lede',
      '.settings-card__hint',
      '.settings-choice__text',
    ],
    targets: [
      ...COMMON_TARGETS,
      '[data-testid="settings-sound"]',
      '[data-testid="settings-volume"]',
      '.settings-choice',
      '[data-testid="settings-reset"]',
      '[data-testid="settings-home"]',
    ],
  },
  {
    id: 'records',
    route: '#/records',
    seeds: { [HISTORY_KEY]: LONG_HISTORY, ...LONG_BEST_SCORES },
    wait: async (page) => {
      await expect(page.getByTestId('records-page')).toBeVisible();
      await expect(page.getByTestId('records-list')).toBeVisible();
      await expect(page.getByTestId('records-best')).toBeVisible();
    },
    containers: [
      ...COMMON_CONTAINERS,
      '[data-testid="records-page"]',
      '.records-page__header',
      '.records-page__actions',
      '[data-testid="records-best"]',
      '.records-page__best-game',
      '.records-page__list',
      '.records-page__item',
      '.records-page__entry',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.records-page__intro',
      '.records-page__title',
      '.records-page__time',
      '.records-page__best-value',
    ],
    targets: [
      ...COMMON_TARGETS,
      '.records-page__actions .button',
      '[data-testid="records-entry"]',
    ],
  },
  {
    id: 'achievements',
    route: '#/achievements',
    seeds: { [ACHIEVEMENT_KEY]: ACHIEVEMENT_PROGRESS },
    wait: async (page) => {
      await expect(page.getByTestId('achievements-page')).toBeVisible();
      await expect(page.getByTestId('achievements-summary')).toBeVisible();
      await expect(page.getByTestId('achievement-next')).toBeVisible();
      await expect(page.locator('.achievements-page__badge')).toHaveCount(18);
    },
    containers: [
      ...COMMON_CONTAINERS,
      '[data-testid="achievements-page"]',
      '.achievements-page__header',
      '[data-testid="achievement-next"]',
      '.achievements-page__groups',
      '.achievements-page__group',
      '.achievements-page__badges',
      '.achievements-page__badge',
      '.achievements-page__footer',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.achievements-page__intro',
      '[data-testid="achievements-summary"]',
      '.achievements-page__next-condition',
      '.achievements-page__badge-condition',
    ],
    targets: [
      ...COMMON_TARGETS,
      '[data-testid="achievements-home"]',
    ],
  },
  {
    id: 'daily-unplayed',
    route: '#/daily',
    fixedClock: true,
    seeds: { [DAILY_KEY]: dailyHistory([PREVIOUS_ENTRY, OLDER_ENTRY]) },
    wait: async (page) => {
      await expect(page.getByTestId('daily-page')).toBeVisible();
      await expect(page.getByTestId('daily-unplayed')).toBeVisible();
    },
    containers: [
      ...COMMON_CONTAINERS,
      '[data-testid="daily-page"]',
      '.daily-page__header',
      '[data-testid="daily-today"]',
      '[data-testid="daily-unplayed"]',
      '.daily-page__actions',
      '.daily-page__cta',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.daily-page__intro',
      '.daily-page__status-title',
      '[data-testid="daily-streak"]',
      '.daily-page__hint',
    ],
    targets: [
      ...COMMON_TARGETS,
      '[data-testid="daily-start"]',
      '[data-testid="daily-home"]',
    ],
  },
  {
    id: 'daily-played',
    route: '#/daily',
    fixedClock: true,
    seeds: {
      [DAILY_KEY]: dailyHistory([TODAY_ENTRY, PREVIOUS_ENTRY, OLDER_ENTRY]),
    },
    wait: async (page) => {
      await expect(page.getByTestId('daily-page')).toBeVisible();
      await expect(page.getByTestId('daily-played')).toBeVisible();
    },
    containers: [
      ...COMMON_CONTAINERS,
      '[data-testid="daily-page"]',
      '.daily-page__header',
      '[data-testid="daily-today"]',
      '[data-testid="daily-played"]',
      '[data-testid="daily-numbers"]',
      '.daily-page__card',
      '.daily-page__actions',
      '.daily-page__cta',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.daily-page__intro',
      '.daily-page__status-title',
      '[data-testid="daily-streak"]',
      '[data-testid="daily-result"]',
    ],
    targets: [
      ...COMMON_TARGETS,
      '[data-testid="daily-challenge"]',
      '[data-testid="daily-home"]',
    ],
  },
  {
    id: 'daily-invalid',
    route: '#/daily',
    invalidClock: true,
    wait: async (page) => {
      await expect(page.getByTestId('daily-page')).toBeVisible();
      await expect(page.getByTestId('daily-invalid')).toBeVisible();
    },
    containers: [
      ...COMMON_CONTAINERS,
      '[data-testid="daily-page"]',
      '.daily-page__header',
      '.daily-page__empty',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.daily-page__intro',
      '.daily-page__empty-title',
      '.daily-page__empty-text',
    ],
    targets: [
      ...COMMON_TARGETS,
      '[data-testid="daily-home"]',
    ],
  },
  {
    id: 'ghosts-empty',
    route: '#/ghosts',
    wait: async (page) => {
      await expect(page.getByTestId('ghosts-page')).toBeVisible();
      await expect(page.getByTestId('ghosts-empty')).toBeVisible();
    },
    containers: [
      ...COMMON_CONTAINERS,
      '[data-testid="ghosts-page"]',
      '.ghosts-page__header',
      '.ghosts-page__empty',
      '.ghosts-page__empty-actions',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.ghosts-page__intro',
      '.ghosts-page__empty-title',
      '.ghosts-page__empty-text',
    ],
    targets: [
      ...COMMON_TARGETS,
      '[data-testid="ghosts-start"]',
      '[data-testid="ghosts-home"]',
    ],
  },
  {
    id: 'ghosts-list',
    route: '#/ghosts',
    seeds: { [GHOST_KEY]: GHOST_HISTORY },
    wait: async (page) => {
      await expect(page.getByTestId('ghosts-page')).toBeVisible();
      await expect(page.getByTestId('ghosts-list')).toBeVisible();
      await expect(page.locator('[data-testid="ghosts-entry"]')).toHaveCount(2);
    },
    containers: [
      ...COMMON_CONTAINERS,
      '[data-testid="ghosts-page"]',
      '.ghosts-page__header',
      '.ghosts-page__list',
      '.ghosts-page__item',
      '.ghosts-page__entry',
      '.ghosts-page__actions',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.ghosts-page__intro',
      '[data-testid="ghosts-entry-time"]',
      '[data-testid="ghosts-entry-result"]',
      '[data-testid="ghosts-replay"]',
    ],
    targets: [
      ...COMMON_TARGETS,
      '[data-testid="ghosts-entry"]',
      '[data-testid="ghosts-clear"]',
      '[data-testid="ghosts-home"]',
    ],
  },
  {
    id: 'ghosts-confirm',
    route: '#/ghosts',
    seeds: { [GHOST_KEY]: GHOST_HISTORY },
    wait: async (page) => {
      await expect(page.getByTestId('ghosts-page')).toBeVisible();
      await expect(page.getByTestId('ghosts-list')).toBeVisible();
      await page.getByTestId('ghosts-clear').click();
      await expect(page.getByTestId('ghosts-clear-confirm')).toBeVisible();
      await expect(page.locator('[data-testid="ghosts-entry"]')).toHaveCount(2);
    },
    containers: [
      ...COMMON_CONTAINERS,
      '[data-testid="ghosts-page"]',
      '.ghosts-page__list',
      '.ghosts-page__actions',
      '[data-testid="ghosts-clear-confirm"]',
      '.ghosts-page__confirm-actions',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.ghosts-page__intro',
      '.ghosts-page__confirm-title',
      '.ghosts-page__confirm-text',
    ],
    targets: [
      ...COMMON_TARGETS,
      '[data-testid="ghosts-entry"]',
      '[data-testid="ghosts-clear"]',
      '[data-testid="ghosts-clear-confirm-yes"]',
      '[data-testid="ghosts-clear-cancel"]',
      '[data-testid="ghosts-home"]',
    ],
  },
  {
    id: 'report-valid',
    route: REPORT_ROUTE,
    wait: async (page) => {
      await expect(page.locator('.report-page')).toBeVisible();
      await expect(page.locator('.report-page__card')).toBeVisible();
    },
    containers: [
      ...COMMON_CONTAINERS,
      '.report-page',
      '.report-page__card',
      '.report-page__canvas',
      '.report-page__actions',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '#report-title',
      '.report-page__result',
      '.report-page__meta',
    ],
    targets: [
      ...COMMON_TARGETS,
      '[data-testid="report-play-again"]',
      '[data-testid="report-home"]',
    ],
  },
  {
    id: 'report-unavailable',
    route: '#/report/snake/AAAA',
    wait: async (page) => {
      await expect(page.locator('.report-page--error')).toBeVisible();
    },
    containers: [
      ...COMMON_CONTAINERS,
      '.report-page',
      '.report-page--error',
      '.report-page__error-detail',
      '.report-page__actions',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '#report-title',
      '.report-page__error-detail',
      '.report-page__meta',
    ],
    targets: [
      ...COMMON_TARGETS,
      '[data-testid="report-home"]',
    ],
  },
  {
    id: 'unknown-route',
    route: '#/not-a-real-route',
    wait: async (page) => {
      await expect(page.locator('.route-error')).toBeVisible();
      await expect(
        page.getByRole('heading', { name: '没有找到这个页面' }),
      ).toBeVisible();
    },
    containers: [
      ...COMMON_CONTAINERS,
      '.route-error',
      '.route-error-actions',
      '.route-error-hint',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.route-error-actions .button',
      '.route-error-hint',
    ],
    targets: [
      ...COMMON_TARGETS,
      '.route-error-actions .button',
    ],
  },
  {
    id: 'route-loading',
    route: REPORT_ROUTE,
    holdChunk: REPORT_CHUNK_PATTERN,
    wait: async (page) => {
      await expect(page.locator('.route-loading')).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('.route-loading p')).toBeVisible({ timeout: 15_000 });
    },
    containers: [
      ...COMMON_CONTAINERS,
      '.route-loading',
    ],
    samples: [
      ...COMMON_SAMPLES,
      '.route-loading p',
    ],
    targets: [...COMMON_TARGETS],
  },
];

/** Install the invalid-date clock hook; it only activates on the flagged document. */
async function installInvalidClockHook(page: Page): Promise<void> {
  await page.addInitScript((flagKey: string) => {
    let active = false;
    try {
      active = window.sessionStorage.getItem(flagKey) === '1';
    } catch {
      active = false;
    }
    if (!active) {
      return;
    }
    const NativeDate = Date;
    const invalidDate = new Proxy(NativeDate, {
      construct(target, args: unknown[]) {
        if (args.length === 0) {
          return new target(Number.NaN);
        }
        return Reflect.construct(target, args);
      },
      get(target, property, receiver) {
        if (property === 'now') {
          return () => Number.NaN;
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });
    (window as unknown as { Date: DateConstructor }).Date = invalidDate;
  }, INVALID_CLOCK_FLAG);
}

/**
 * Force WebKit to rebuild the whole style tree after a navigation.
 *
 * WebKit can leave the root font-size (and `rem` values inherited from it)
 * on the previous document's computed value until the next full layout even
 * though `html[data-text-scale]` already holds the new tier; an ordinary
 * `getComputedStyle` read can return that stale 16px value indefinitely.
 * Toggling the root's display forces the complete style recalc and layout,
 * after which every computed size reflects the seeded tier. Chromium already
 * resolves the tier at load, so this runs only on WebKit.
 */
async function settleStyles(page: Page): Promise<void> {
  const browserName = page.context().browser()?.browserType().name();
  if (browserName !== 'webkit') {
    return;
  }
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.display = 'none';
    void root.offsetHeight;
    root.style.removeProperty('display');
    void document.body.offsetHeight;
  });
}

/** Seed localStorage for one matrix cell and reload the target route. */
/** Result of one matrix cell: the page it ran on and how to release it. */
interface SceneVisit {
  readonly page: Page;
  release(): Promise<void>;
}

interface RunSceneContext {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
}

/** Seed localStorage and the invalid-clock flag for one matrix cell. */
async function seedStorage(
  page: Page,
  scene: SceneSpec,
  tier: Tier,
): Promise<void> {
  const seeds: SeedMap = {
    [TEXT_SCALE_KEY]: tier,
  };
  if (scene.seeds !== undefined) {
    Object.assign(seeds, scene.seeds);
  }
  await page.evaluate(
    ({ entries, invalidClock, flagKey }) => {
      localStorage.clear();
      for (const [key, value] of Object.entries(entries)) {
        localStorage.setItem(key, value);
      }
      sessionStorage.removeItem(flagKey);
      if (invalidClock) {
        sessionStorage.setItem(flagKey, '1');
      }
    },
    { entries: seeds, invalidClock: scene.invalidClock === true, flagKey: INVALID_CLOCK_FLAG },
  );
}

async function visitScene(
  basePage: Page,
  scene: SceneSpec,
  tier: Tier,
  combo: number,
  viewport: { width: number; height: number },
  runContext: RunSceneContext,
): Promise<SceneVisit> {
  let page = basePage;
  let openedPage: Page | undefined;
  let releaseHold: (() => void) | undefined;
  let handler: ((route: Route) => Promise<void>) | undefined;
  const routeDone: Promise<void>[] = [];
  let heldCount = 0;

  if (scene.holdChunk !== undefined) {
    // A fresh page per cell gives WebKit a fresh module/HTTP cache. Reusing
    // one page would serve the report chunk from memory on the second visit,
    // bypassing `page.route`, so the loading state would never render again.
    page = await basePage.context().newPage();
    openedPage = page;
    page.on('console', (message) => {
      if (message.type() === 'error') {
        runContext.consoleErrors.push(message.text());
      }
    });
    page.on('pageerror', (error) => {
      runContext.pageErrors.push(error.message);
    });
    await installNetworkProbe(page);
    if (scene.invalidClock === true) {
      await installInvalidClockHook(page);
    }
    if (scene.fixedClock === true) {
      await page.clock.setFixedTime(DAILY_FIXED_TIME);
    }
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/');
    await expect
      .poll(() => page.evaluate(() => window.innerWidth))
      .toBe(viewport.width);
  }

  await seedStorage(page, scene, tier);

  if (scene.holdChunk !== undefined) {
    const gate = new Promise<void>((resolve) => {
      releaseHold = resolve;
    });
    handler = (route: Route) => {
      heldCount += 1;
      const done = (async () => {
        // Keep the request unresolved (and Playwright awaiting this handler)
        // until the assertions for every matrix cell have run.
        await gate;
        await route.continue().catch(() => undefined);
      })();
      routeDone.push(done);
      return done;
    };
    await page.route(scene.holdChunk, handler);
  }

  await page.goto(`/?text-scale-matrix=${combo}${scene.route}`, {
    // A held lazy chunk keeps WebKit's `load` event pending; the route
    // loading state is ready once the shell has parsed and booted.
    waitUntil: scene.holdChunk === undefined ? 'load' : 'domcontentloaded',
  });
  await scene.wait(page);
  if (scene.holdChunk !== undefined) {
    await expect
      .poll(() => heldCount, {
        message: `${scene.id}: lazy chunk request must be held open`,
      })
      .toBeGreaterThan(0);
  }
  await settleStyles(page);

  return {
    page,
    async release() {
      releaseHold?.();
      if (handler !== undefined) {
        await Promise.all(routeDone);
      }
      if (openedPage !== undefined) {
        await openedPage.close().catch(() => undefined);
      }
    },
  };
}

/** Read the root mirror attributes and the computed root / body font sizes. */
async function expectRootMirror(
  page: Page,
  tier: Tier,
  label: string,
): Promise<void> {
  // WebKit can expose the pre-recalc 16px root for a moment right after the
  // shell writes `html[data-text-scale]`; poll until the attribute and both
  // computed sizes settle on the tier values.
  await expect
    .poll(
      () =>
        page.evaluate(() => ({
          attribute: document.documentElement.dataset.textScale,
          rootPx: Number.parseFloat(
            getComputedStyle(document.documentElement).fontSize,
          ),
          bodyPx: Number.parseFloat(getComputedStyle(document.body).fontSize),
        })),
      { message: `${label}: html[data-text-scale] and root/body font-size` },
    )
    .toEqual({
      attribute: tier,
      rootPx: TIER_ROOT_PX[tier],
      bodyPx: TIER_ROOT_PX[tier],
    });
}

/** Measured computed font size per sample selector on the current page. */
async function measureFontSizes(
  page: Page,
  selectors: readonly string[],
): Promise<Record<string, number>> {
  return page.evaluate((list) => {
    const sizes: Record<string, number> = {};
    for (const selector of list) {
      const elements = Array.from(
        document.querySelectorAll<HTMLElement>(selector),
      );
      const visible = elements.find((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          rect.width > 0 &&
          rect.height > 0
        );
      });
      if (visible === undefined) {
        throw new Error(`the matrix found no visible text for ${selector}`);
      }
      sizes[selector] = Number.parseFloat(getComputedStyle(visible).fontSize);
    }
    return sizes;
  }, [...selectors]);
}

/** Assert the document does not scroll horizontally at the active viewport. */
async function expectNoHorizontalScroll(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    overflow.scrollWidth,
    `${label}: documentElement.scrollWidth ${overflow.scrollWidth} must fit window.innerWidth ${overflow.innerWidth}`,
  ).toBeLessThanOrEqual(overflow.innerWidth + SLACK_PX);
  expect(
    overflow.scrollWidth,
    `${label}: documentElement.scrollWidth ${overflow.scrollWidth} must fit clientWidth ${overflow.clientWidth}`,
  ).toBeLessThanOrEqual(overflow.clientWidth + SLACK_PX);
}

/** Assert every key container stays inside the viewport without clipping content. */
async function expectContainersInside(
  page: Page,
  selectors: readonly string[],
  label: string,
): Promise<void> {
  const failures = await page.evaluate(
    ({ list, slack }) => {
      const problems: string[] = [];
      for (const selector of list) {
        const elements = Array.from(
          document.querySelectorAll<HTMLElement>(selector),
        ).filter((element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            rect.width > 0 &&
            rect.height > 0
          );
        });
        if (elements.length === 0) {
          problems.push(`${selector}: no visible container`);
          continue;
        }
        for (const [index, element] of elements.entries()) {
          const rect = element.getBoundingClientRect();
          if (rect.left < -slack) {
            problems.push(
              `${selector}[${index}]: left ${rect.left.toFixed(2)} is outside the viewport`,
            );
          }
          if (rect.right > window.innerWidth + slack) {
            problems.push(
              `${selector}[${index}]: right ${rect.right.toFixed(2)} exceeds ${window.innerWidth}`,
            );
          }
          const style = getComputedStyle(element);
          const scrollable =
            style.overflowX === 'auto' || style.overflowX === 'scroll';
          if (!scrollable && element.scrollWidth > element.clientWidth + slack) {
            problems.push(
              `${selector}[${index}]: content width ${element.scrollWidth} exceeds its ${element.clientWidth}px box`,
            );
          }
        }
      }
      return problems;
    },
    { list: [...selectors], slack: SLACK_PX },
  );
  expect(failures, `${label}: key containers`).toEqual([]);
}

/** Assert sampled text and buttons keep their whole content box (no clipping). */
async function expectSamplesNotClipped(
  page: Page,
  selectors: readonly string[],
  label: string,
): Promise<void> {
  const failures = await page.evaluate(
    ({ list, slack }) => {
      const problems: string[] = [];
      for (const selector of list) {
        const elements = Array.from(
          document.querySelectorAll<HTMLElement>(selector),
        ).filter((element) => {
          const style = getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          return (
            style.display !== 'none' &&
            style.visibility !== 'hidden' &&
            rect.width > 0 &&
            rect.height > 0
          );
        });
        if (elements.length === 0) {
          problems.push(`${selector}: no visible text`);
          continue;
        }
        for (const [index, element] of elements.entries()) {
          const rect = element.getBoundingClientRect();
          if (rect.left < -slack) {
            problems.push(
              `${selector}[${index}]: text box starts at ${rect.left.toFixed(2)} outside the viewport`,
            );
          }
          if (rect.right > window.innerWidth + slack) {
            problems.push(
              `${selector}[${index}]: text box ends at ${rect.right.toFixed(2)} beyond ${window.innerWidth}`,
            );
          }
          // Inline boxes report glyph-height scroll boxes that exceed their
          // line box without any clipping (overflow is visible); only a block
          // that actually declares clipping / scrolling can hide text.
          const style = getComputedStyle(element);
          if (style.display === 'inline') {
            continue;
          }
          if (
            style.overflowX !== 'visible' &&
            element.scrollWidth > element.clientWidth + slack
          ) {
            problems.push(
              `${selector}[${index}]: text width ${element.scrollWidth} exceeds its ${element.clientWidth}px box`,
            );
          }
          if (
            style.overflowY !== 'visible' &&
            element.scrollHeight > element.clientHeight + slack
          ) {
            problems.push(
              `${selector}[${index}]: text height ${element.scrollHeight} exceeds its ${element.clientHeight}px box`,
            );
          }
        }
      }
      return problems;
    },
    { list: [...selectors], slack: SLACK_PX },
  );
  expect(failures, `${label}: clipped text`).toEqual([]);
}

/** Assert key controls are at least 44x44, inside the width and uncovered. */
async function expectTouchTargets(
  page: Page,
  selectors: readonly string[],
  label: string,
): Promise<void> {
  for (const selector of selectors) {
    const locator = page.locator(selector);
    const count = await locator.count();
    let visible = 0;
    for (let index = 0; index < count; index += 1) {
      const target = locator.nth(index);
      if (!(await target.isVisible())) {
        continue;
      }
      visible += 1;
      // Centre the control in the viewport so the sticky shell header cannot
      // shadow it during the elementFromPoint check.
      await target.evaluate((element) => {
        element.scrollIntoView({ block: 'center', inline: 'nearest' });
      });
      const box = await target.boundingBox();
      const targetLabel = `${label}: ${selector}[${index}]`;
      expect(box, `${targetLabel} must render a box`).not.toBeNull();
      if (box === null) {
        continue;
      }
      expect(
        box.width,
        `${targetLabel} must be at least ${MIN_TOUCH_TARGET_PX}px wide`,
      ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
      expect(
        box.height,
        `${targetLabel} must be at least ${MIN_TOUCH_TARGET_PX}px tall`,
      ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
      expect(box.x, `${targetLabel} starts inside the viewport`).toBeGreaterThanOrEqual(
        -SLACK_PX,
      );
      expect(
        box.x + box.width,
        `${targetLabel} ends inside the viewport`,
      ).toBeLessThanOrEqual(
        (page.viewportSize()?.width ?? 0) + SLACK_PX,
      );

      const hitCheck = await target.evaluate((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        const left = Math.max(rect.left + 1, 1);
        const right = Math.min(rect.right - 1, window.innerWidth - 1);
        const top = Math.max(rect.top + 1, 1);
        const bottom = Math.min(rect.bottom - 1, window.innerHeight - 1);
        if (right <= left || bottom <= top) {
          return { inViewport: false, covered: false, hit: '' };
        }
        const hit = document.elementFromPoint(
          (left + right) / 2,
          (top + bottom) / 2,
        );
        const covered =
          hit !== null && !(hit === element || element.contains(hit));
        return {
          inViewport: true,
          covered,
          hit: hit === null
            ? '<none>'
            : `${hit.tagName.toLowerCase()}.${String(hit.className)}`,
          hidden: Number(style.opacity) === 0,
        };
      });
      expect(
        hitCheck.inViewport,
        `${targetLabel} must have a visible point inside the viewport`,
      ).toBe(true);
      if (!('hidden' in hitCheck && hitCheck.hidden)) {
        expect(
          hitCheck.covered,
          `${targetLabel} must not be covered by ${hitCheck.hit}`,
        ).toBe(false);
      }
    }
    expect(
      visible,
      `${label}: ${selector} must render at least one visible target`,
    ).toBeGreaterThan(0);
  }
}

/** Run the full large / xlarge matrix for one scene. */
async function runScene(page: Page, scene: SceneSpec): Promise<void> {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    pageErrors.push(error.message);
  });

  if (scene.invalidClock === true) {
    await installInvalidClockHook(page);
  }
  await installNetworkProbe(page);
  if (scene.fixedClock === true) {
    await page.clock.setFixedTime(DAILY_FIXED_TIME);
  }

  await page.goto('/');
  await verifyNetworkProbe(page);

  const runContext: RunSceneContext = { consoleErrors, pageErrors };
  let combo = 0;
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await expect
      .poll(() => page.evaluate(() => window.innerWidth))
      .toBe(viewport.width);
    const viewportLabel = `${viewport.width}x${viewport.height}`;

    // ---- normal baseline: measure the real 16px render ----
    let previous: Record<string, number> = {};
    const normalVisit = await visitScene(
      page,
      scene,
      'normal',
      combo,
      viewport,
      runContext,
    );
    combo += 1;
    try {
      const visitPage = normalVisit.page;
      await expectRootMirror(visitPage, 'normal', `${scene.id} ${viewportLabel} normal`);
      await expectNoHorizontalScroll(visitPage, `${scene.id} ${viewportLabel} normal`);
      previous = await measureFontSizes(visitPage, scene.samples);
      await expectNoNetworkCalls(visitPage, `${scene.id} ${viewportLabel} normal`);
    } finally {
      await normalVisit.release();
    }

    for (const tier of LARGE_TIERS) {
      const tierLabel = `${scene.id} ${viewportLabel} ${tier}`;
      const visit = await visitScene(
        page,
        scene,
        tier,
        combo,
        viewport,
        runContext,
      );
      combo += 1;
      try {
        const visitPage = visit.page;
        await expectRootMirror(visitPage, tier, tierLabel);

        const sizes = await measureFontSizes(visitPage, scene.samples);
        for (const [selector, size] of Object.entries(sizes)) {
          const baseline = previous[selector] ?? 0;
          expect(
            size,
            `${tierLabel}: ${selector} font-size must grow over the previous tier (${baseline}px)`,
          ).toBeGreaterThan(baseline + 0.25);
        }
        previous = sizes;

        await expectNoHorizontalScroll(visitPage, tierLabel);
        await expectContainersInside(visitPage, scene.containers, tierLabel);
        await expectSamplesNotClipped(visitPage, scene.samples, tierLabel);
        await expectTouchTargets(visitPage, scene.targets, tierLabel);
        await expectNoNetworkCalls(visitPage, tierLabel);
      } finally {
        await visit.release();
      }
    }
  }

  expect(consoleErrors, `${scene.id} console errors`).toEqual([]);
  expect(pageErrors, `${scene.id} page errors`).toEqual([]);
}

/** Wire the large / xlarge matrix into the calling Playwright project. */
export function defineTextScaleCases(): void {
  test.describe('large / xlarge text scale matrix', () => {
    for (const scene of SCENES) {
      test(`${scene.id} keeps large and xlarge text readable at 1440x1000 and 320x640`, async ({
        page,
      }) => {
        test.setTimeout(120_000);
        await runScene(page, scene);
      });
    }
  });
}
