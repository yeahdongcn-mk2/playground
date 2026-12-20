import type { Locator, Page } from '@playwright/test';
import {
  ACHIEVEMENT_PROGRESS_VERSION,
  type AchievementGameId,
} from '../../src/share/achievements';
import {
  BALL_UNDER_FIRST_BRICK,
  expectNoHorizontalOverflow,
  forceMiss,
  openBreakout,
  readState as readBreakoutState,
  readStatus as readBreakoutStatus,
  readStoredBestScore as readStoredBreakoutBestScore,
  startGame as startBreakout,
} from './breakout-helpers';
import { expect, test } from './fixtures';
import {
  cellLocator,
  openMinesweeper,
  WIN_CLICK,
  WIN_MINES,
} from './minesweeper-helpers';
import {
  NEAR_STUCK_BOARD,
  open2048,
  readState as read2048State,
  readStatus as read2048Status,
  readStoredBestScore as readStored2048BestScore,
  startGame as start2048,
} from './2048-helpers';
import {
  openSnake,
  readState as readSnakeState,
  readStatus as readSnakeStatus,
  readStoredBestScore as readStoredSnakeBestScore,
  startGame as startSnake,
} from './snake-helpers';
import {
  boardWithBottomGap,
  openTetris,
  readState as readTetrisState,
  readStatus as readTetrisStatus,
  readStoredBestScore as readStoredTetrisBestScore,
  startGame as startTetris,
} from './tetris-helpers';
import {
  openDebugGame,
  playFixedWin,
} from './zhen-sha-helpers';

const ACHIEVEMENT_STORAGE_KEY = 'playground:v1:achievement.progress';
const ACHIEVEMENT_SEED_MARKER_PREFIX = 'playground:e2e:settlement-achievement-seeded:';

type SettlementAchievementGameId = Extract<
  AchievementGameId,
  'snake' | 'tetris' | '2048' | 'breakout' | 'minesweeper' | 'zhen-sha'
>;

/**
 * Hard-coded `achievement-next` copy for the two fixed seeded states: preseed
 * 0 plays settled to 1, and preseed 1 play settled to 2. Neither state unlocks
 * this game's ten-round badge, so the closest locked badge is the next game's
 * first badge in catalogue order (or `tetris.first` once `snake.first` unlocked)
 * with one round remaining. These expectations intentionally do not call the
 * production `nextAchievement()` selector.
 */
const EXPECTED_NEXT_BADGE_TEXT: Readonly<
  Record<SettlementAchievementGameId, Readonly<Record<1 | 2, string>>>
> = {
  snake: {
    1: '下一枚：俄罗斯方块·首局，还差 1 局',
    2: '下一枚：俄罗斯方块·首局，还差 1 局',
  },
  tetris: {
    1: '下一枚：贪食蛇·首局，还差 1 局',
    2: '下一枚：贪食蛇·首局，还差 1 局',
  },
  '2048': {
    1: '下一枚：贪食蛇·首局，还差 1 局',
    2: '下一枚：贪食蛇·首局，还差 1 局',
  },
  breakout: {
    1: '下一枚：贪食蛇·首局，还差 1 局',
    2: '下一枚：贪食蛇·首局，还差 1 局',
  },
  minesweeper: {
    1: '下一枚：贪食蛇·首局，还差 1 局',
    2: '下一枚：贪食蛇·首局，还差 1 局',
  },
  'zhen-sha': {
    1: '下一枚：贪食蛇·首局，还差 1 局',
    2: '下一枚：贪食蛇·首局，还差 1 局',
  },
};

interface StoredAchievementProgress {
  readonly version: number;
  readonly plays: Partial<Record<AchievementGameId, number>>;
  readonly dailyDays: number;
}

interface UnlockedBadgeExpectation {
  readonly id: string;
  readonly title: string;
}

interface CompleteRoundOptions {
  /** Use the ordinary ready overlay and start the round instead of a fast one. */
  readonly readyStart?: boolean;
}

interface GameSettlementAdapter {
  readonly gameId: SettlementAchievementGameId;
  readonly firstBadgeTitle: string;
  readonly restartControl: (page: Page) => Locator;
  /** Selector for every settlement action control inside the overlay. */
  readonly actionButtonSelector?: string;
  /** Count fetch / XHR / WebSocket calls for the whole case. */
  readonly assertZeroNetwork?: boolean;
  completeRound(page: Page, options?: CompleteRoundOptions): Promise<void>;
  expectReloadedReady(page: Page): Promise<void>;
  /** Classic games persist an async best score through these readers. */
  readScore?(page: Page): Promise<number>;
  readStoredBest?(page: Page): Promise<string | null>;
  /**
   * Extra sync / redraw pass after the settlement rendered, proving repeated
   * rendering never appends a second feedback node or counts again.
   */
  resyncSettlement?(page: Page): Promise<void>;
  /** Game-specific settlement actions; defaults to the classic four-game set. */
  expectSettlementActions?(page: Page): Promise<void>;
  /** Game-specific first-screen contract beyond the shared 320x640 layout. */
  expectFirstScreen?(page: Page): Promise<void>;
}

interface SettlementLayoutMeasurement {
  readonly label: string;
  readonly height: number;
  readonly visibleHeight: number;
  readonly isButton: boolean;
  readonly hitTarget: boolean;
}

/**
 * Seed the shared achievement progress once per browser context before a view
 * mounts. The sessionStorage marker keeps a reload from resetting the progress
 * the round just recorded.
 */
async function seedAchievementPlays(
  page: Page,
  gameId: AchievementGameId,
  plays: number,
): Promise<void> {
  await page.addInitScript(
    ({ key, marker, version, id, count }) => {
      if (sessionStorage.getItem(marker) !== null) {
        return;
      }
      localStorage.setItem(
        key,
        JSON.stringify({ version, plays: { [id]: count }, dailyDays: 0 }),
      );
      sessionStorage.setItem(marker, '1');
    },
    {
      key: ACHIEVEMENT_STORAGE_KEY,
      marker: `${ACHIEVEMENT_SEED_MARKER_PREFIX}${gameId}:${plays}`,
      version: ACHIEVEMENT_PROGRESS_VERSION,
      id: gameId,
      count: plays,
    },
  );
}

async function readStoredProgress(
  page: Page,
): Promise<StoredAchievementProgress | null> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw === null
      ? null
      : (JSON.parse(raw) as StoredAchievementProgress);
  }, ACHIEVEMENT_STORAGE_KEY);
}

async function expectStoredPlays(
  page: Page,
  gameId: AchievementGameId,
  expected: number,
): Promise<void> {
  await expect
    .poll(async () => {
      const stored = await readStoredProgress(page);
      return stored?.plays[gameId] ?? null;
    })
    .toBe(expected);
  const stored = await readStoredProgress(page);
  expect(stored?.version).toBe(ACHIEVEMENT_PROGRESS_VERSION);
  expect(stored?.dailyDays).toBe(0);
}

/** Expected `achievement-next` copy for the fixed seeded states. */
function expectedNextBadgeText(
  gameId: SettlementAchievementGameId,
  plays: 1 | 2,
): string {
  return EXPECTED_NEXT_BADGE_TEXT[gameId][plays];
}

/** Wait for one frame so an async best-score write's post-write render settles. */
async function waitForAsyncSync(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      }),
  );
}

interface NetworkProbeCounters {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface NetworkProbeWindow extends Window {
  __settlementNetworkProbe?: NetworkProbeCounters;
}

/** Count every network entry point before the app boots, like the ghosts e2e. */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const network: NetworkProbeCounters = {
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    };
    (window as NetworkProbeWindow).__settlementNetworkProbe = network;

    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      network.fetch += 1;
      network.urls.push(String(input));
      return originalFetch(input, init);
    };

    const originalOpen = XMLHttpRequest.prototype.open as (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null,
    ) => void;
    XMLHttpRequest.prototype.open = function (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      async = true,
      username?: string | null,
      password?: string | null,
    ): void {
      network.xhr += 1;
      network.urls.push(String(url));
      Reflect.apply(originalOpen, this, [method, url, async, username, password]);
    } as typeof XMLHttpRequest.prototype.open;

    const NativeWebSocket = window.WebSocket;
    window.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args) {
        network.websocket += 1;
        network.urls.push(String(args[0]));
        return Reflect.construct(target, args);
      },
    });
  });
}

async function expectZeroNetwork(page: Page, label: string): Promise<void> {
  const network = await page.evaluate(() => {
    const probe = (window as NetworkProbeWindow).__settlementNetworkProbe;
    if (probe === undefined) {
      throw new Error('the settlement network probe is not installed');
    }
    return {
      fetch: probe.fetch,
      xhr: probe.xhr,
      websocket: probe.websocket,
      urls: [...probe.urls],
    };
  });
  const detail = network.urls.length > 0 ? ` (${network.urls.join(', ')})` : '';
  expect(network.fetch, `${label} must not call fetch${detail}`).toBe(0);
  expect(network.xhr, `${label} must not open an XMLHttpRequest${detail}`).toBe(0);
  expect(network.websocket, `${label} must not open a WebSocket${detail}`).toBe(0);
}

async function expectBestPersisted(
  page: Page,
  adapter: GameSettlementAdapter,
): Promise<void> {
  const readScore = adapter.readScore;
  const readStoredBest = adapter.readStoredBest;
  if (readScore === undefined || readStoredBest === undefined) {
    throw new Error(`${adapter.gameId} does not expose best-score readers`);
  }
  const score = await readScore(page);
  expect(
    score,
    'the settlement score must be positive so the async best-score sync runs',
  ).toBeGreaterThan(0);
  await expect.poll(() => readStoredBest(page)).toBe(String(score));
}

async function expectFeedback(
  page: Page,
  gameId: SettlementAchievementGameId,
  plays: 1 | 2,
  unlocked: readonly UnlockedBadgeExpectation[],
): Promise<void> {
  const feedback = page.getByTestId('achievement-feedback');
  await expect(feedback).toBeVisible();
  await expect(feedback).toHaveCount(1);
  await expect(
    page.locator('[data-testid^="achievement-unlocked-"]'),
  ).toHaveCount(unlocked.length);
  for (const badge of unlocked) {
    const row = page.getByTestId(`achievement-unlocked-${badge.id}`);
    await expect(row).toHaveCount(1);
    await expect(row).toBeVisible();
    await expect(row).toHaveText(`新解锁：${badge.title}`);
  }
  const next = page.getByTestId('achievement-next');
  await expect(next).toHaveCount(1);
  await expect(next).toBeVisible();
  await expect(next).toHaveText(expectedNextBadgeText(gameId, plays));
}

const CLASSIC_SETTLEMENT_ACTION_BUTTON_SELECTOR =
  '[data-testid="overlay-actions"] button:not([hidden])';

async function expectClassicSettlementActions(
  page: Page,
  adapter: GameSettlementAdapter,
): Promise<void> {
  const save = page.getByTestId('report-save-button');
  await expect(save).toHaveCount(1);
  await expect(save).toBeVisible();
  await expect(save).toHaveText('保存战报');
  const challenge = page.getByTestId('challenge-button');
  await expect(challenge).toHaveCount(1);
  await expect(challenge).toBeVisible();
  await expect(challenge).toHaveText('发起挑战');
  await expect(
    page.getByTestId('overlay').getByRole('button', { name: '再来一局' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /返回大厅/ })).toBeVisible();
  const restart = adapter.restartControl(page);
  await expect(restart).toBeVisible();
  await expect(restart).toBeEnabled();
  await expect(restart).toContainText('重开');
}

interface SettlementLayoutOptions {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly buttonSelector: string;
  readonly label: string;
}

/**
 * Assert the shared settlement layout at a narrow viewport: no horizontal
 * scroll, the feedback block does not cover any action button, the feedback
 * rows and buttons are fully visible, and button height stays >=44px.
 */
async function expectSettlementLayout(
  page: Page,
  options: SettlementLayoutOptions,
): Promise<void> {
  await page.setViewportSize(options.viewport);
  await expectNoHorizontalOverflow(page);
  const measurement = await page.evaluate((buttonSelector) => {
    const overlay = document.querySelector<HTMLElement>(
      '[data-testid="overlay"]',
    );
    if (overlay === null) {
      throw new Error('settlement overlay is missing');
    }
    const feedback = overlay.querySelector<HTMLElement>(
      '[data-testid="achievement-feedback"]',
    );
    if (feedback === null) {
      throw new Error('settlement achievement feedback is missing');
    }
    const targets: Array<{
      label: string;
      element: HTMLElement;
      isButton: boolean;
    }> = [];
    for (const element of feedback.querySelectorAll<HTMLElement>(
      '[data-testid^="achievement-unlocked-"]',
    )) {
      targets.push({
        label: element.dataset.testid ?? 'unlocked badge',
        element,
        isButton: false,
      });
    }
    const next = feedback.querySelector<HTMLElement>(
      '[data-testid="achievement-next"]',
    );
    if (next === null) {
      throw new Error('settlement achievement next-badge row is missing');
    }
    targets.push({ label: 'achievement-next', element: next, isButton: false });
    const buttons = Array.from(
      overlay.querySelectorAll<HTMLElement>(buttonSelector),
    ).filter((element) => element.closest('[hidden]') === null);
    if (buttons.length === 0) {
      throw new Error('settlement action buttons are missing');
    }
    for (const element of buttons) {
      targets.push({
        label: `action button ${element.textContent?.trim() ?? ''}`,
        element,
        isButton: true,
      });
    }

    const feedbackRect = feedback.getBoundingClientRect();
    const overlapsButton = buttons.some((button) => {
      const rect = button.getBoundingClientRect();
      return !(
        rect.right <= feedbackRect.left ||
        rect.left >= feedbackRect.right ||
        rect.bottom <= feedbackRect.top ||
        rect.top >= feedbackRect.bottom
      );
    });

    const measurements: SettlementLayoutMeasurement[] = [];
    for (const { label, element, isButton } of targets) {
      const rect = element.getBoundingClientRect();
      let top = 0;
      let bottom = window.innerHeight;
      for (
        let node = element.parentElement;
        node !== null;
        node = node.parentElement
      ) {
        const style = getComputedStyle(node);
        const nodeRect = node.getBoundingClientRect();
        if (style.overflowY !== 'visible') {
          top = Math.max(top, nodeRect.top);
          bottom = Math.min(bottom, nodeRect.bottom);
        }
        if (style.position === 'fixed') {
          break;
        }
      }
      const visibleTop = Math.max(rect.top, top);
      const visibleBottom = Math.min(rect.bottom, bottom);
      const visibleHeight = Math.max(0, visibleBottom - visibleTop);
      const centerY = (visibleTop + visibleBottom) / 2;
      const centerX = rect.left + rect.width / 2;
      const hit =
        visibleHeight > 0 ? document.elementFromPoint(centerX, centerY) : null;
      measurements.push({
        label,
        height: rect.height,
        visibleHeight,
        isButton,
        hitTarget: hit === element || element.contains(hit),
      });
    }

    return {
      measurements,
      overlapsButton,
      overlayHorizontalOverflow: overlay.scrollWidth - overlay.clientWidth,
      documentHorizontalOverflow:
        document.documentElement.scrollWidth - window.innerWidth,
    };
  }, options.buttonSelector);

  expect(
    measurement.documentHorizontalOverflow,
    `the page must not scroll horizontally at ${options.label}`,
  ).toBeLessThanOrEqual(1);
  expect(
    measurement.overlayHorizontalOverflow,
    'the settlement overlay must not scroll horizontally',
  ).toBeLessThanOrEqual(1);
  expect(
    measurement.overlapsButton,
    'the achievement feedback must not cover any settlement button',
  ).toBe(false);
  for (const item of measurement.measurements) {
    expect(item.height, `${item.label} height`).toBeGreaterThan(0);
    expect(
      item.visibleHeight,
      `${item.label} must be fully visible at ${options.label}`,
    ).toBeGreaterThanOrEqual(item.height - 1);
    if (item.isButton) {
      expect(
        item.height,
        `${item.label} must keep a 44px touch target`,
      ).toBeGreaterThanOrEqual(44);
      expect(
        item.visibleHeight,
        `${item.label} must keep a 44px visible touch target`,
      ).toBeGreaterThanOrEqual(44);
    }
    expect(
      item.hitTarget,
      `${item.label} must be the visible hit target`,
    ).toBe(true);
  }
}

const snakeAdapter: GameSettlementAdapter = {
  gameId: 'snake',
  firstBadgeTitle: '贪食蛇·首局',
  restartControl: (page) => page.locator('[data-action="restart"]'),
  async completeRound(page) {
    await openSnake(page, { food: '11,10' });
    await expect(page.getByTestId('snake-game')).toHaveAttribute(
      'data-status',
      'ready',
    );
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText(
      '吃掉果实，别撞墙',
    );
    await startSnake(page);
    await expect(page.getByTestId('score')).toHaveText('10', {
      timeout: 8000,
    });
    await page.keyboard.press('ArrowUp');
    await expect
      .poll(() => readSnakeStatus(page), { timeout: 12000 })
      .toBe('gameover');
    await expect(page.getByTestId('overlay')).toBeVisible();
  },
  async expectReloadedReady(page) {
    await expect(
      page.locator('[data-testid="snake-board"] canvas'),
    ).toBeVisible();
    await expect.poll(() => readSnakeStatus(page)).toBe('ready');
    await expect(page.getByTestId('snake-game')).toHaveAttribute(
      'data-status',
      'ready',
    );
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText(
      '吃掉果实，别撞墙',
    );
  },
  async readScore(page) {
    return (await readSnakeState(page)).score;
  },
  readStoredBest(page) {
    return readStoredSnakeBestScore(page, 'normal');
  },
};

const tetrisAdapter: GameSettlementAdapter = {
  gameId: 'tetris',
  firstBadgeTitle: '俄罗斯方块·首局',
  restartControl: (page) => page.getByTestId('restart-button'),
  async completeRound(page) {
    await openTetris(page, { piece: 'O', board: boardWithBottomGap() });
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('status')).toHaveText('待开始');
    await startTetris(page);
    for (let step = 0; step < 4; step += 1) {
      await page.keyboard.press('ArrowRight');
    }
    await expect
      .poll(async () => (await readTetrisState(page)).active?.x)
      .toBe(8);
    await page.keyboard.press('Space');
    await expect(page.getByTestId('score')).toHaveText('100');
    await expect(page.getByTestId('lines')).toHaveText('1');
    for (let step = 0; step < 40; step += 1) {
      if ((await readTetrisStatus(page)) === 'gameover') {
        break;
      }
      await page.evaluate(() => {
        const button = document.querySelector<HTMLButtonElement>(
          '[data-testid="touch-controls"] [data-action="hardDrop"]',
        );
        if (button === null) {
          throw new Error('Tetris hard-drop control is missing');
        }
        button.click();
      });
    }
    await expect.poll(() => readTetrisStatus(page)).toBe('gameover');
    await expect(page.getByTestId('overlay')).toBeVisible();
  },
  async expectReloadedReady(page) {
    await expect(
      page.locator('[data-testid="tetris-board"] canvas'),
    ).toBeVisible();
    await expect.poll(() => readTetrisStatus(page)).toBe('ready');
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText(
      '堆出你的最高分',
    );
    await expect(page.getByTestId('status')).toHaveText('待开始');
  },
  async readScore(page) {
    return (await readTetrisState(page)).score;
  },
  readStoredBest(page) {
    return readStoredTetrisBestScore(page, 'normal');
  },
};

const game2048Adapter: GameSettlementAdapter = {
  gameId: '2048',
  firstBadgeTitle: '2048·首局',
  restartControl: (page) => page.getByTestId('restart-button'),
  actionButtonSelector:
    '[data-testid="overlay-actions"] button:not([hidden])',
  async completeRound(page) {
    await open2048(page, { board: NEAR_STUCK_BOARD, seed: 135 });
    await expect(page.getByTestId('2048-game')).toBeVisible();
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('合并出 2048');
    await expect(page.getByTestId('status')).toHaveText('准备开始');
    await start2048(page);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => read2048Status(page)).toBe('gameover');
    await expect(page.getByTestId('overlay')).toBeVisible();
  },
  async expectReloadedReady(page) {
    await expect(
      page.locator('[data-testid="2048-board"] canvas'),
    ).toBeVisible();
    await expect(page.getByTestId('2048-game')).toBeVisible();
    await expect.poll(() => read2048Status(page)).toBe('playing');
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('合并出 2048');
    await expect(page.getByTestId('status')).toHaveText('准备开始');
  },
  async readScore(page) {
    return (await read2048State(page)).score;
  },
  readStoredBest(page) {
    return readStored2048BestScore(page, 'normal');
  },
  async expectSettlementActions(page) {
    await expectClassicSettlementActions(page, game2048Adapter);
    // The ready-only run-discard button stays in the overlay DOM with
    // `[hidden]` at settlement; it must remain hidden and never be counted as
    // a visible layout action.
    const discard = page.getByTestId('run-discard');
    await expect(discard).toHaveCount(1);
    await expect(discard).toBeHidden();
  },
};

const breakoutAdapter: GameSettlementAdapter = {
  gameId: 'breakout',
  firstBadgeTitle: '打砖块·首局',
  restartControl: (page) => page.getByTestId('restart-button'),
  async completeRound(page, options = {}) {
    if (options.readyStart === true) {
      await openBreakout(page, { lives: 1, speed: 680, seed: 7 });
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText(
        '击碎整面砖墙',
      );
      await expect(page.getByTestId('status')).toHaveText('待开始');
      await expect(page.getByTestId('lives')).toHaveText('1');
      await startBreakout(page);
      await forceMiss(page);
    } else {
      await openBreakout(page, {
        lives: 1,
        speed: 680,
        bricks: [
          { row: 0, col: 0 },
          { row: 0, col: 1 },
        ],
        ball: {
          x: BALL_UNDER_FIRST_BRICK.x,
          y: BALL_UNDER_FIRST_BRICK.y,
          vx: BALL_UNDER_FIRST_BRICK.vx,
          vy: -680,
        },
      });
    }
    await expect
      .poll(() => readBreakoutStatus(page), { timeout: 10000 })
      .toBe('gameover');
    await expect(page.getByTestId('overlay')).toBeVisible();
  },
  async expectReloadedReady(page) {
    await expect(
      page.locator('[data-testid="breakout-board"] canvas'),
    ).toBeVisible();
    await expect(page.getByTestId('breakout-game')).toBeVisible();
    await expect.poll(() => readBreakoutStatus(page)).toBe('ready');
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText(
      '击碎整面砖墙',
    );
    await expect(page.getByTestId('status')).toHaveText('待开始');
    await expect(page.getByTestId('lives')).toHaveText('1');
  },
  async readScore(page) {
    return (await readBreakoutState(page)).score;
  },
  readStoredBest(page) {
    return readStoredBreakoutBestScore(page, 'normal');
  },
};

const minesweeperAdapter: GameSettlementAdapter = {
  gameId: 'minesweeper',
  firstBadgeTitle: '扫雷·首局',
  restartControl: (page) => page.getByTestId('restart-button'),
  actionButtonSelector: '[data-testid="overlay-actions"] button',
  assertZeroNetwork: true,
  async completeRound(page) {
    await openMinesweeper(page, { mines: WIN_MINES });
    await expect(page.getByTestId('status')).toHaveText('待开始');
    await expect(page.getByTestId('overlay')).toBeHidden();
    await cellLocator(page, WIN_CLICK.row, WIN_CLICK.col).click();
    await expect(page.getByTestId('status')).toHaveText('胜利');
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('扫雷成功');
    await expect(page.getByTestId('overlay-primary')).toHaveText('再来一局');
  },
  async expectReloadedReady(page) {
    await expect(page.getByTestId('minesweeper-game')).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __playground?: { gameId?: string } })
              .__playground?.gameId ?? null,
        ),
      )
      .toBe('minesweeper');
    await expect(page.getByTestId('minesweeper-board')).toBeVisible();
    await expect(page.locator('[data-cell]')).toHaveCount(81);
    await expect(page.getByTestId('status')).toHaveText('待开始');
    await expect(page.getByTestId('overlay')).toBeHidden();
  },
  async resyncSettlement(page) {
    await page.evaluate(() => {
      const api = (
        window as unknown as {
          __playground?: { gameId?: string; sync?: () => void };
        }
      ).__playground;
      if (api?.gameId !== 'minesweeper' || api.sync === undefined) {
        throw new Error('minesweeper debug sync seam is not available');
      }
      api.sync();
      api.sync();
      api.sync();
    });
    await expect(page.getByTestId('status')).toHaveText('胜利');
  },
  async expectSettlementActions(page) {
    const primary = page.getByTestId('overlay-primary');
    await expect(primary).toHaveCount(1);
    await expect(primary).toBeVisible();
    await expect(primary).toHaveText('再来一局');
    const save = page.getByTestId('report-save-button');
    await expect(save).toHaveCount(1);
    await expect(save).toBeVisible();
    await expect(save).toHaveText('保存战报');
    const challenge = page.getByTestId('challenge-button');
    await expect(challenge).toHaveCount(1);
    await expect(challenge).toBeVisible();
    await expect(challenge).toHaveText('发起挑战');
    await expect(page.getByRole('link', { name: /返回大厅/ })).toBeVisible();
    const restart = page.getByTestId('restart-button');
    await expect(restart).toBeVisible();
    await expect(restart).toBeEnabled();
    await expect(restart).toContainText('重开');
  },
};

const zhenShaAdapter: GameSettlementAdapter = {
  gameId: 'zhen-sha',
  firstBadgeTitle: '镇煞·首局',
  restartControl: (page) => page.getByTestId('restart-button'),
  actionButtonSelector:
    '.zhen-sha-overlay-actions button, .zhen-sha-overlay-actions a.button',
  assertZeroNetwork: true,
  async completeRound(page) {
    await openDebugGame(page);
    const state = await playFixedWin(page);
    expect(state.status).toBe('won');
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('一棍定魂');
    await expect(page.getByTestId('settlement')).toBeVisible();
  },
  async expectReloadedReady(page) {
    await expect(page.getByTestId('zhen-sha-game')).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __playground?: { gameId?: string } })
              .__playground?.gameId ?? null,
        ),
      )
      .toBe('zhen-sha');
    await expect(page.getByTestId('status')).toHaveText('进行中');
    await expect(page.getByTestId('overlay')).toBeHidden();
  },
  async resyncSettlement(page) {
    await page.evaluate(() => {
      const api = (
        window as unknown as {
          __playground?: { gameId?: string; step?: (ticks: number) => void };
        }
      ).__playground;
      if (api?.gameId !== 'zhen-sha' || api.step === undefined) {
        throw new Error('zhen-sha debug step seam is not available');
      }
      api.step(20);
      api.step(20);
      api.step(20);
    });
    await expect(page.getByTestId('overlay')).toBeVisible();
    await expect(page.getByTestId('overlay-title')).toHaveText('一棍定魂');
  },
  async expectSettlementActions(page) {
    const restart = page.getByTestId('overlay-restart');
    await expect(restart).toHaveCount(1);
    await expect(restart).toBeVisible();
    await expect(restart).toHaveText('再来一局');
    const save = page.getByTestId('overlay-save-seal');
    await expect(save).toHaveCount(1);
    await expect(save).toBeVisible();
    await expect(save).toHaveText('保存战绩符');
    const lobby = page.getByTestId('overlay-lobby');
    await expect(lobby).toHaveCount(1);
    await expect(lobby).toBeVisible();
    await expect(lobby).toHaveText('返回大厅');
    const challenge = page.getByTestId('challenge-button');
    await expect(challenge).toHaveCount(1);
    await expect(challenge).toBeVisible();
    await expect(challenge).toHaveText('发起挑战');
    // Zhen Sha saves through the seal canvas, not the classic report button.
    await expect(page.getByTestId('report-save-button')).toHaveCount(0);
    const restartControl = page.getByTestId('restart-button');
    await expect(restartControl).toBeVisible();
    await expect(restartControl).toBeEnabled();
    await expect(restartControl).toContainText('重开');
  },
  async expectFirstScreen(page) {
    await expectSettlementLayout(page, {
      viewport: { width: 375, height: 667 },
      buttonSelector:
        '.zhen-sha-overlay-actions > button, .zhen-sha-overlay-actions > a.button',
      label: '375x667',
    });
  },
};

function defineSettlementAchievementCases(
  adapter: GameSettlementAdapter,
): void {
  test.describe(`${adapter.gameId} settlement achievement feedback`, () => {
    async function seedAndProbe(page: Page, plays: number): Promise<void> {
      if (adapter.assertZeroNetwork === true) {
        await installNetworkProbe(page);
      }
      await seedAchievementPlays(page, adapter.gameId, plays);
    }

    async function settleRound(
      page: Page,
      options: { requireBestScore: boolean },
    ): Promise<void> {
      // The settlement renders once when the round ends, then classic games
      // run an async best-score write and their post-write render/sync pass.
      // Newer games expose their own repeated sync/redraw seam below. After
      // those real second passes the settlement must still own exactly one
      // feedback node.
      if (
        options.requireBestScore &&
        adapter.readScore !== undefined &&
        adapter.readStoredBest !== undefined
      ) {
        await expectBestPersisted(page, adapter);
      }
      await waitForAsyncSync(page);
      if (adapter.resyncSettlement !== undefined) {
        await adapter.resyncSettlement(page);
        await waitForAsyncSync(page);
      }
    }

    async function checkActions(page: Page): Promise<void> {
      if (adapter.expectSettlementActions !== undefined) {
        await adapter.expectSettlementActions(page);
      } else {
        await expectClassicSettlementActions(page, adapter);
      }
    }

    async function checkLayout(page: Page): Promise<void> {
      await expectSettlementLayout(page, {
        viewport: { width: 320, height: 640 },
        buttonSelector:
          adapter.actionButtonSelector ??
          CLASSIC_SETTLEMENT_ACTION_BUTTON_SELECTOR,
        label: '320x640',
      });
      if (adapter.expectFirstScreen !== undefined) {
        await adapter.expectFirstScreen(page);
      }
    }

    async function checkZeroNetwork(
      page: Page,
      label: string,
    ): Promise<void> {
      if (adapter.assertZeroNetwork === true) {
        await expectZeroNetwork(page, label);
      }
    }

    test('unlocks the first badge, shows the next badge and renders one feedback node after resync', async ({
      page,
    }) => {
      await seedAndProbe(page, 0);
      await adapter.completeRound(page);
      await settleRound(page, { requireBestScore: true });
      await expectFeedback(page, adapter.gameId, 1, [
        {
          id: `${adapter.gameId}.first`,
          title: adapter.firstBadgeTitle,
        },
      ]);
      await checkActions(page);
      await expect(
        page.locator('[data-testid^="achievement-unlocked-"]'),
      ).toHaveCount(1);
      await expect(page.getByTestId('achievement-next')).toHaveCount(1);
      await expect(page.getByTestId('achievement-feedback')).toHaveCount(1);
      await expectStoredPlays(page, adapter.gameId, 1);
      await checkLayout(page);
      await checkZeroNetwork(page, `${adapter.gameId} first settlement`);
    });

    test('shows only the next badge when a finished round unlocks nothing new', async ({
      page,
    }) => {
      await seedAndProbe(page, 1);
      await adapter.completeRound(page);
      await settleRound(page, { requireBestScore: true });
      await expectFeedback(page, adapter.gameId, 2, []);
      await expect(
        page.locator('[data-testid^="achievement-unlocked-"]'),
      ).toHaveCount(0);
      await expect(page.getByTestId('achievement-feedback')).toHaveCount(1);
      await checkActions(page);
      await expectStoredPlays(page, adapter.gameId, 2);
      await checkLayout(page);
      await checkZeroNetwork(page, `${adapter.gameId} no-unlock settlement`);
    });

    test('keeps progress across reload without counting a round twice', async ({
      page,
    }) => {
      await seedAndProbe(page, 0);
      await adapter.completeRound(page, { readyStart: true });
      await settleRound(page, { requireBestScore: false });
      await expectFeedback(page, adapter.gameId, 1, [
        {
          id: `${adapter.gameId}.first`,
          title: adapter.firstBadgeTitle,
        },
      ]);
      await expectStoredPlays(page, adapter.gameId, 1);
      await expect(page.getByTestId('achievement-feedback')).toHaveCount(1);
      await checkZeroNetwork(page, `${adapter.gameId} before reload`);

      await page.reload();
      await adapter.expectReloadedReady(page);
      await expectStoredPlays(page, adapter.gameId, 1);
      await expect(page.getByTestId('achievement-feedback')).toHaveCount(0);
      await checkZeroNetwork(page, `${adapter.gameId} after reload`);
    });
  });
}

export function defineSnakeSettlementAchievementCases(): void {
  defineSettlementAchievementCases(snakeAdapter);
}

export function defineTetrisSettlementAchievementCases(): void {
  defineSettlementAchievementCases(tetrisAdapter);
}

export function define2048SettlementAchievementCases(): void {
  defineSettlementAchievementCases(game2048Adapter);
}

export function defineBreakoutSettlementAchievementCases(): void {
  defineSettlementAchievementCases(breakoutAdapter);
}

export function defineMinesweeperSettlementAchievementCases(): void {
  defineSettlementAchievementCases(minesweeperAdapter);
}

export function defineZhenShaSettlementAchievementCases(): void {
  defineSettlementAchievementCases(zhenShaAdapter);
}
