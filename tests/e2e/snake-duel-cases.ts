import type { Page } from '@playwright/test';
import { SNAKE_DIFFICULTY_CONFIGS } from '../../src/games/snake/difficulty';
import type { SnakeDuelSnapshot } from '../../src/games/snake/duel';
import { createSeededRng, SnakeEngine } from '../../src/games/snake/engine';
import { expect, test } from './fixtures';
import {
  expectNoHorizontalOverflow,
  expectNoNetworkCalls,
  installNetworkProbe,
  openSnake,
  readDuelState,
  readState,
  readStatus,
  snapshotLocalStorage,
  trackPageErrors,
  verifyNetworkProbe,
  writeLocalStorage,
} from './snake-helpers';

/**
 * Shared two-player (duel) cases for the Snake entries.
 *
 * The desktop Chromium entry (`snake.spec.ts`) wires
 * `defineSnakeDuelDesktopCases()`: the duel is a keyboard mode reachable from
 * the ordinary READY overlay, so it drives both snakes from the real debug
 * opening, covers all three settlements, replay, the lobby return and storage
 * isolation. The two phone entries (`snake.mobile.spec.ts` and
 * `snake.mobile.webkit.spec.ts`) wire `defineSnakeDuelMobileCases()`: the
 * desktop-only entry must stay hidden and 320x640 must not scroll sideways
 * while the single-player phone controls keep working.
 */

const DUEL_SEED = 37;
const RUN_SAVE_SEED = 7;
const FIXED_NOW_MS = Date.parse('2026-12-22T12:00:00.000Z');
const BEST_GAME_IDS = ['snake', 'tetris', '2048', 'breakout'] as const;
const BEST_TIERS = ['easy', 'normal', 'hard'] as const;

/**
 * A complete, resumable single-player Snake save. The saved round is a real
 * engine snapshot (already running for two ticks) so the browser accepts it
 * with `parseSnakeRunState` instead of self-healing the key away.
 */
function seededSnakeRunSave(): string {
  const engine = new SnakeEngine({
    ...SNAKE_DIFFICULTY_CONFIGS.normal,
    rng: createSeededRng(RUN_SAVE_SEED),
  });
  engine.start();
  engine.step();
  engine.step();
  return JSON.stringify({
    version: 1,
    gameId: 'snake',
    mode: 'normal',
    savedAt: FIXED_NOW_MS,
    state: {
      difficulty: 'normal',
      roundSeed: RUN_SAVE_SEED,
      engine: engine.snapshot(),
      timing: { accumulator: 0 },
    },
  });
}

/** The complete seeded localStorage set the duel must leave untouched. */
function seededStorage(): Record<string, string> {
  const entries: Record<string, string> = {
    'playground:v1:snake.run': seededSnakeRunSave(),
    'playground:v1:snake.difficulty': 'easy',
    'playground:v1:snake.lastPlayed': String(FIXED_NOW_MS),
    'playground:v1:report.history': '{"version":1,"entries":[]}',
    'playground:v1:achievement.progress':
      '{"version":1,"plays":{},"dailyDays":0}',
    'playground:v1:daily.history': '{"version":1,"entries":[]}',
    'playground:v1:ghost.history': '{"version":1,"entries":[]}',
  };
  let score = 11;
  for (const game of BEST_GAME_IDS) {
    for (const tier of BEST_TIERS) {
      entries[`playground:v1:${game}.best.${tier}`] = String(score);
      score += 1;
    }
  }
  return entries;
}

/**
 * Attach the console listener and network probe, freeze `Date.now()` so the
 * shell's play-history timestamp stays byte-identical across navigations.
 */
async function prepareDuelPage(page: Page): Promise<string[]> {
  const consoleErrors = trackPageErrors(page);
  await installNetworkProbe(page);
  await page.addInitScript((now) => {
    Date.now = () => now;
  }, FIXED_NOW_MS);
  return consoleErrors;
}

async function requireDuelState(page: Page): Promise<SnakeDuelSnapshot> {
  const state = await readDuelState(page);
  if (state === null) {
    throw new Error('the two-player duel snapshot is unavailable');
  }
  return state;
}

/** Click the ordinary READY entry and capture the opening round immediately. */
async function enterDuel(page: Page): Promise<SnakeDuelSnapshot> {
  const entry = page.getByTestId('snake-duel-start');
  await expect(entry).toBeVisible();
  await entry.click();
  // The duel advances every 150 ms; callers steer right after this read so
  // the first input lands on the opening ticks regardless of test-runner load.
  return requireDuelState(page);
}

function headPosition(state: SnakeDuelSnapshot, player: 'player1' | 'player2') {
  const head = state[player].snake[0];
  if (!head) {
    throw new Error(`${player} has no head cell`);
  }
  return head;
}

/**
 * Desktop Chromium cases: the duel is reachable from the normal entry, can be
 * steered with arrows for player 1 and WASD for player 2, settles all three
 * outcomes, replays, returns to the lobby and never touches storage.
 */
export function defineSnakeDuelDesktopCases(): void {
  test.describe('snake two-player duel on desktop', () => {
    test('starts from the ready entry and steers both players with arrows and WASD', async ({
      page,
    }) => {
      const consoleErrors = await prepareDuelPage(page);
      await openSnake(page, { seed: DUEL_SEED });
      await expectNoNetworkCalls(page, 'loading the snake ready entry');
      await verifyNetworkProbe(page);

      const opening = await enterDuel(page);
      expect(opening.status).toBe('running');
      expect(opening.winner).toBeNull();
      expect(opening.player1.direction).toBe('right');
      expect(opening.player2.direction).toBe('left');
      const opening1 = headPosition(opening, 'player1');
      const opening2 = headPosition(opening, 'player2');

      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('KeyW');
      await expect(page.getByTestId('duel-hud')).toBeVisible();
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect
        .poll(async () => {
          const state = await readDuelState(page);
          return `${state?.player1.direction ?? 'missing'}/${state?.player2.direction ?? 'missing'}`;
        })
        .toBe('up/up');

      const steered = await requireDuelState(page);
      expect(steered.player1.direction).toBe('up');
      expect(steered.player2.direction).toBe('up');
      const steered1 = headPosition(steered, 'player1');
      const steered2 = headPosition(steered, 'player2');
      expect(steered1).not.toEqual(opening1);
      expect(steered2).not.toEqual(opening2);
      expect(steered1.y).toBeLessThan(opening1.y);
      expect(steered2.y).toBeLessThan(opening2.y);

      await expectNoNetworkCalls(page, 'steering the two-player duel');
      expect(consoleErrors).toEqual([]);
    });

    test('leaves seeded storage byte-for-byte intact across a draw, replay and lobby return', async ({
      page,
    }) => {
      const consoleErrors = await prepareDuelPage(page);
      await page.goto('/#/');
      await expect(page.getByTestId('game-card-snake')).toBeVisible();
      const seed = seededStorage();
      await writeLocalStorage(page, seed);

      await openSnake(page, { seed: DUEL_SEED });
      await expectNoNetworkCalls(page, 'loading snake with seeded storage');
      await verifyNetworkProbe(page);
      await expect(page.getByTestId('run-resume')).toBeVisible();
      await expect(page.getByTestId('run-resume')).toHaveText('继续上一局');
      await expect(page.getByTestId('snake-duel-start')).toBeVisible();
      const beforeDuel = await snapshotLocalStorage(page);
      expect(beforeDuel).toEqual(seed);

      await enterDuel(page);
      // The seeded single-player round stays intact and its resume prompt is
      // hidden for the whole duel.
      await expect(page.getByTestId('duel-hud')).toBeVisible();
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      expect(await snapshotLocalStorage(page)).toEqual(beforeDuel);

      // No steering: both snakes meet head-on, which is a draw.
      await expect
        .poll(async () => (await readDuelState(page))?.status)
        .toBe('over');
      const draw = await requireDuelState(page);
      expect(draw.winner).toBe('draw');
      await expect(page.getByTestId('duel-overlay')).toBeVisible();
      await expect(page.getByTestId('duel-result-title')).toHaveText('平局');
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      expect(await snapshotLocalStorage(page)).toEqual(beforeDuel);

      await page.getByTestId('duel-play-again').click();
      const restarted = await requireDuelState(page);
      expect(restarted.status).toBe('running');
      expect(restarted.winner).toBeNull();
      expect(restarted.player1.alive).toBe(true);
      expect(restarted.player2.alive).toBe(true);
      await expect(page.getByTestId('duel-overlay')).toBeHidden();

      // The replay is a fresh round and settles as a draw again.
      await expect
        .poll(async () => (await readDuelState(page))?.status)
        .toBe('over');
      expect((await requireDuelState(page)).winner).toBe('draw');
      await expect(page.getByTestId('duel-result-title')).toHaveText('平局');

      await page.getByTestId('duel-back-to-lobby').click();
      await expect(page.getByTestId('game-card-snake')).toBeVisible();
      expect(await snapshotLocalStorage(page)).toEqual(beforeDuel);

      // Re-entering Snake still offers the seeded single-player round.
      await openSnake(page, { seed: DUEL_SEED });
      await expect(page.getByTestId('run-resume')).toBeVisible();
      await expect(page.getByTestId('run-resume')).toHaveText('继续上一局');
      await expect(page.getByTestId('snake-duel-start')).toBeVisible();
      expect(await snapshotLocalStorage(page)).toEqual(beforeDuel);

      await expectNoNetworkCalls(page, 'the duel storage flow');
      expect(consoleErrors).toEqual([]);
    });

    test('settles as a player 1 win when player 2 crashes into the wall', async ({
      page,
    }) => {
      const consoleErrors = await prepareDuelPage(page);
      await openSnake(page, { seed: DUEL_SEED });
      await expectNoNetworkCalls(page, 'loading the snake ready entry');
      await verifyNetworkProbe(page);

      const opening = await enterDuel(page);
      await page.keyboard.press('KeyW');
      await expect(page.getByTestId('duel-hud')).toBeVisible();
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect
        .poll(async () => (await readDuelState(page))?.player2.direction)
        .toBe('up');
      const steered = await requireDuelState(page);
      expect(steered.player2.direction).toBe('up');
      expect(headPosition(steered, 'player2')).not.toEqual(
        headPosition(opening, 'player2'),
      );

      await expect
        .poll(async () => (await readDuelState(page))?.status)
        .toBe('over');
      const final = await requireDuelState(page);
      expect(final.winner).toBe('player1');
      expect(final.player1.alive).toBe(true);
      expect(final.player2.alive).toBe(false);
      await expect(page.getByTestId('duel-overlay')).toBeVisible();
      await expect(page.getByTestId('duel-result-title')).toHaveText('玩家 1 胜');
      await expect(page.getByTestId('duel-player1-score')).toHaveText(
        String(final.player1.score),
      );
      await expect(page.getByTestId('duel-player2-score')).toHaveText(
        String(final.player2.score),
      );

      await expectNoNetworkCalls(page, 'the player 1 win duel');
      expect(consoleErrors).toEqual([]);
    });

    test('settles as a player 2 win when player 1 crashes into the wall', async ({
      page,
    }) => {
      const consoleErrors = await prepareDuelPage(page);
      await openSnake(page, { seed: DUEL_SEED });
      await expectNoNetworkCalls(page, 'loading the snake ready entry');
      await verifyNetworkProbe(page);

      const opening = await enterDuel(page);
      await page.keyboard.press('ArrowUp');
      await expect(page.getByTestId('duel-hud')).toBeVisible();
      await expect(page.getByTestId('run-resume')).toHaveCount(0);
      await expect
        .poll(async () => (await readDuelState(page))?.player1.direction)
        .toBe('up');
      const steered = await requireDuelState(page);
      expect(steered.player1.direction).toBe('up');
      expect(headPosition(steered, 'player1')).not.toEqual(
        headPosition(opening, 'player1'),
      );

      await expect
        .poll(async () => (await readDuelState(page))?.status)
        .toBe('over');
      const final = await requireDuelState(page);
      expect(final.winner).toBe('player2');
      expect(final.player1.alive).toBe(false);
      expect(final.player2.alive).toBe(true);
      await expect(page.getByTestId('duel-overlay')).toBeVisible();
      await expect(page.getByTestId('duel-result-title')).toHaveText('玩家 2 胜');
      await expect(page.getByTestId('duel-player1-score')).toHaveText(
        String(final.player1.score),
      );
      await expect(page.getByTestId('duel-player2-score')).toHaveText(
        String(final.player2.score),
      );

      await expectNoNetworkCalls(page, 'the player 2 win duel');
      expect(consoleErrors).toEqual([]);
    });
  });
}

/**
 * Phone cases shared by Chromium Pixel 7 and mobile-webkit: the duel entry may
 * stay in the DOM for the desktop stylesheet, but it must never be visible on
 * a phone and the narrowest viewport must not scroll sideways.
 */
export function defineSnakeDuelMobileCases(): void {
  test.describe('snake two-player duel on phones', () => {
    test('hides the duel entry and keeps 320x640 free of horizontal overflow', async ({
      page,
    }) => {
      const consoleErrors = trackPageErrors(page);
      await openSnake(page);
      const entry = page.getByTestId('snake-duel-start');
      await expect(entry).toBeHidden();
      expect(await readDuelState(page)).toBeNull();

      await page.setViewportSize({ width: 320, height: 640 });
      await expect(entry).toBeHidden();
      await expectNoHorizontalOverflow(page);

      // Single-player stays playable on the same phone page.
      await expect(page.getByTestId('dpad')).toBeVisible();
      await page
        .getByTestId('dpad')
        .locator('[data-direction="up"]')
        .click();
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect.poll(async () => (await readState(page)).direction).toBe('up');
      await expectNoHorizontalOverflow(page);
      expect(consoleErrors).toEqual([]);
    });
  });
}
