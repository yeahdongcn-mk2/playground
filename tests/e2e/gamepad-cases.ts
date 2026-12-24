import type { Page } from '@playwright/test';
import { gamepadHintFor } from '../../src/share/gamepad-controls';
import { decodeGhostLink } from '../../src/share/ghost-link';
import { expect, test } from './fixtures';
import {
  NEAR_STUCK_BOARD,
  bestScoreKey as best2048ScoreKey,
  open2048,
  readState as read2048State,
  readStatus as read2048Status,
  readStoredBestScore as readStored2048BestScore,
} from './2048-helpers';
import {
  bestScoreKey as bestSnakeScoreKey,
  expectNoHorizontalOverflow,
  openSnake,
  readDuelState as readSnakeDuelState,
  readState as readSnakeState,
  readStatus as readSnakeStatus,
  snapshotLocalStorage,
  trackPageErrors,
  installNetworkProbe,
  verifyNetworkProbe,
  expectNoNetworkCalls,
} from './snake-helpers';
import {
  openTetris,
  openTetrisDuel,
  lockedCellCount,
  readDuelState as readTetrisDuelState,
  readState as readTetrisState,
  readStatus as readTetrisStatus,
  TETRIS_HEIGHT,
  TETRIS_WIDTH,
  type OpenTetrisDuelOptions,
} from './tetris-helpers';
import {
  openBreakout,
  readState as readBreakoutState,
} from './breakout-helpers';
import {
  WIN_MINES,
  cellLocator,
  openMinesweeper,
  readState as readMinesweeperState,
  readStatus as readMinesweeperStatus,
} from './minesweeper-helpers';
import {
  openDebugGame,
  readState as readZhenShaState,
} from './zhen-sha-helpers';
import {
  endTouch,
  moveTouch,
  startTouch,
} from './touch-input';

/**
 * Shared fake-gamepad cases.
 *
 * `gamepad.spec.ts` (desktop Chromium) wires `defineGamepadDesktopCases()`,
 * while the Chromium `mobile` and WebKit `mobile-webkit` entries wire
 * `defineGamepadMobileCases()`. Every gameplay assertion stays in this shared
 * module so the two phone entries cannot drift, and the tests drive games
 * only by mutating a fake standard gamepad through `navigator.getGamepads` —
 * never by calling game internals or writing engine state.
 */

const GAMEPAD_BUTTONS = {
  primary: 0,
  flag: 2,
  restart: 3,
  pause: 9,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;

type GamepadAction = keyof typeof GAMEPAD_BUTTONS;

const FAKE_PAD_ID = 'Fake Standard Gamepad';
const FIXED_NOW_MS = Date.parse('2026-12-22T12:00:00.000Z');

interface FakeGamepadButton {
  pressed: boolean;
  touched: boolean;
  value: number;
}

interface FakeGamepadPad {
  id: string;
  index: number;
  connected: boolean;
  mapping: 'standard';
  timestamp: number;
  axes: number[];
  buttons: FakeGamepadButton[];
}

interface FakeGamepadApi {
  pads: FakeGamepadPad[];
  setButton(index: number, button: number, pressed: boolean): void;
  setAxis(index: number, axis: number, value: number): void;
  connect(index: number): void;
  disconnect(index: number): void;
}

interface FakeGamepadWindow extends Window {
  __gamepadE2e?: FakeGamepadApi;
}

/**
 * Install four deterministic, standard-mapped fake gamepads before the first
 * navigation. Each pad exposes all 17 standard buttons and 4 axes, and starts
 * connected only for the requested indices.
 */
async function installFakeGamepads(
  page: Page,
  connectedIndices: readonly number[] = [],
): Promise<void> {
  await page.addInitScript(
    ({ connected, padId }) => {
      const BUTTON_COUNT = 17;
      const AXIS_COUNT = 4;
      const SLOT_COUNT = 4;
      const pads: FakeGamepadPad[] = Array.from(
        { length: SLOT_COUNT },
        (_, index) => ({
          id: `${padId} ${index + 1}`,
          index,
          connected: connected.includes(index),
          mapping: 'standard' as const,
          timestamp: 0,
          axes: Array.from({ length: AXIS_COUNT }, () => 0),
          buttons: Array.from({ length: BUTTON_COUNT }, () => ({
            pressed: false,
            touched: false,
            value: 0,
          })),
        }),
      );

      const requirePad = (index: number): FakeGamepadPad => {
        const pad = pads[index];
        if (pad === undefined) {
          throw new Error(`fake gamepad ${index} does not exist`);
        }
        return pad;
      };

      const dispatch = (
        type: 'gamepadconnected' | 'gamepaddisconnected',
        pad: FakeGamepadPad,
      ): void => {
        const event = new Event(type);
        Object.defineProperty(event, 'gamepad', { value: pad });
        window.dispatchEvent(event);
      };

      const api: FakeGamepadApi = {
        pads,
        setButton(index, button, pressed) {
          const pad = requirePad(index);
          const state = pad.buttons[button];
          if (state === undefined) {
            throw new Error(`fake gamepad ${index} has no button ${button}`);
          }
          state.pressed = pressed;
          state.touched = pressed;
          state.value = pressed ? 1 : 0;
          pad.timestamp += 1;
        },
        setAxis(index, axis, value) {
          const pad = requirePad(index);
          if (pad.axes[axis] === undefined) {
            throw new Error(`fake gamepad ${index} has no axis ${axis}`);
          }
          pad.axes[axis] = value;
          pad.timestamp += 1;
        },
        connect(index) {
          const pad = requirePad(index);
          if (pad.connected) {
            return;
          }
          pad.connected = true;
          pad.timestamp += 1;
          dispatch('gamepadconnected', pad);
        },
        disconnect(index) {
          const pad = requirePad(index);
          if (!pad.connected) {
            return;
          }
          pad.connected = false;
          pad.timestamp += 1;
          dispatch('gamepaddisconnected', pad);
        },
      };

      (window as unknown as FakeGamepadWindow).__gamepadE2e = api;
      Object.defineProperty(navigator, 'getGamepads', {
        configurable: true,
        value: () => pads.slice(),
      });
    },
    { connected: connectedIndices, padId: FAKE_PAD_ID },
  );
}

/**
 * Freeze the wall clock, performance clock and RNG before the app boots so
 * gamepad-driven and keyboard-driven runs settle byte-identically.
 */
async function installDeterministicEnvironment(page: Page): Promise<void> {
  await page.addInitScript((fixedNow) => {
    const NativeDate = Date;
    const FixedDate = new Proxy(NativeDate, {
      construct(target, args) {
        if (args.length === 0) {
          return new target(fixedNow);
        }
        return Reflect.construct(target, args);
      },
      apply() {
        return new NativeDate(fixedNow).toString();
      },
      get(target, property, receiver) {
        if (property === 'now') {
          return () => fixedNow;
        }
        return Reflect.get(target, property, receiver);
      },
    });
    window.Date = FixedDate;
    Object.defineProperty(Math, 'random', {
      configurable: true,
      value: () => 0.5,
    });
    Object.defineProperty(window.performance, 'now', {
      configurable: true,
      value: () => 0,
    });
  }, FIXED_NOW_MS);
}

async function settleFrames(page: Page, frames = 2): Promise<void> {
  await page.evaluate(async (count) => {
    for (let index = 0; index < count; index += 1) {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      });
    }
  }, frames);
}

async function setGamepadButton(
  page: Page,
  index: number,
  action: GamepadAction,
  pressed: boolean,
): Promise<void> {
  await page.evaluate(
    ({ padIndex, button, nextPressed }) => {
      const api = (window as unknown as FakeGamepadWindow).__gamepadE2e;
      if (api === undefined) {
        throw new Error('fake gamepad API is not installed');
      }
      api.setButton(padIndex, button, nextPressed);
    },
    { padIndex: index, button: GAMEPAD_BUTTONS[action], nextPressed: pressed },
  );
  await settleFrames(page);
}

async function pressAction(
  page: Page,
  index: number,
  action: GamepadAction,
): Promise<void> {
  await setGamepadButton(page, index, action, true);
}

async function releaseAction(
  page: Page,
  index: number,
  action: GamepadAction,
): Promise<void> {
  await setGamepadButton(page, index, action, false);
}

async function tapAction(
  page: Page,
  index: number,
  action: GamepadAction,
): Promise<void> {
  await pressAction(page, index, action);
  await releaseAction(page, index, action);
}

async function setStick(
  page: Page,
  index: number,
  axis: number,
  value: number,
): Promise<void> {
  await page.evaluate(
    ({ padIndex, axisIndex, axisValue }) => {
      const api = (window as unknown as FakeGamepadWindow).__gamepadE2e;
      if (api === undefined) {
        throw new Error('fake gamepad API is not installed');
      }
      api.setAxis(padIndex, axisIndex, axisValue);
    },
    { padIndex: index, axisIndex: axis, axisValue: value },
  );
  await settleFrames(page);
}

async function releaseStick(
  page: Page,
  index: number,
  axis: number,
): Promise<void> {
  await setStick(page, index, axis, 0);
}

async function connectGamepad(page: Page, index = 0): Promise<void> {
  await page.evaluate((padIndex) => {
    const api = (window as unknown as FakeGamepadWindow).__gamepadE2e;
    if (api === undefined) {
      throw new Error('fake gamepad API is not installed');
    }
    api.connect(padIndex);
  }, index);
  await settleFrames(page);
}

async function disconnectGamepad(page: Page, index = 0): Promise<void> {
  await page.evaluate((padIndex) => {
    const api = (window as unknown as FakeGamepadWindow).__gamepadE2e;
    if (api === undefined) {
      throw new Error('fake gamepad API is not installed');
    }
    api.disconnect(padIndex);
  }, index);
  await settleFrames(page);
}

async function prepareDesktopPage(
  page: Page,
  connectedIndices: readonly number[] = [0],
): Promise<string[]> {
  const consoleErrors = trackPageErrors(page);
  await installNetworkProbe(page);
  await installFakeGamepads(page, connectedIndices);
  await installDeterministicEnvironment(page);
  return consoleErrors;
}

/** Leave the game view, let its unmount finish, then start the next run clean. */
async function resetForNextRun(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('game-card-snake')).toBeVisible();
  await page.evaluate(() => localStorage.clear());
}

function tallStackBoard(): string[] {
  const emptyRow = '.'.repeat(TETRIS_WIDTH);
  const bottom = `${'T'.repeat(TETRIS_WIDTH - 1)}.`;
  return [
    emptyRow,
    emptyRow,
    emptyRow,
    ...Array.from({ length: TETRIS_HEIGHT - 3 }, () => bottom),
  ];
}

function occupiedCellCount(
  board: readonly (readonly (string | null)[])[],
): number {
  return board.flat().filter((cell) => cell !== null).length;
}

function requireSnakeDuel(state: Awaited<ReturnType<typeof readSnakeDuelState>>) {
  if (state === null) {
    throw new Error('snake duel snapshot is unavailable');
  }
  return state;
}

function requireTetrisDuel(state: Awaited<ReturnType<typeof readTetrisDuelState>>) {
  if (state === null) {
    throw new Error('tetris duel snapshot is unavailable');
  }
  return state;
}

async function enterSnakeDuel(page: Page) {
  const entry = page.getByTestId('snake-duel-start');
  await expect(entry).toBeVisible();
  await entry.click();
  await expect(page.getByTestId('duel-hud')).toBeVisible();
  return requireSnakeDuel(await readSnakeDuelState(page));
}

async function enterTetrisDuel(page: Page, fixedTicks: number) {
  const entry = page.getByTestId('tetris-duel-start');
  await expect(entry).toBeVisible();
  await entry.click();
  await expect(page.getByTestId('duel-hud')).toBeVisible();
  await expect(page.getByTestId('tetris-game')).toHaveAttribute(
    'data-debug-ticks',
    String(fixedTicks),
  );
  return requireTetrisDuel(await readTetrisDuelState(page));
}

async function activeCellTestId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) {
      return null;
    }
    const testId = active.getAttribute('data-testid');
    return testId?.startsWith('cell-') === true ? testId : null;
  });
}

async function tabToBoardCell(page: Page): Promise<string> {
  for (let index = 0; index < 60; index += 1) {
    const focused = await activeCellTestId(page);
    if (focused !== null) {
      return focused;
    }
    await page.keyboard.press('Tab');
  }
  throw new Error('Tab never reached a Minesweeper board cell');
}

async function stepZhenSha(page: Page, ticks: number): Promise<void> {
  await page.evaluate((count) => {
    const api = (
      window as unknown as {
        __playground?: {
          gameId?: string;
          step?: (ticks: number) => void;
        };
      }
    ).__playground;
    if (api?.gameId !== 'zhen-sha' || api.step === undefined) {
      throw new Error('zhen-sha debug API is not available');
    }
    api.step(count);
  }, ticks);
}

async function readZhenShaRecordedInputs(
  page: Page,
): Promise<Array<{ action: string; tick: number }>> {
  const raw = await page.getByTestId('ghost-link-input').inputValue();
  const hashIndex = raw.indexOf('#');
  const hash = hashIndex >= 0 ? raw.slice(hashIndex) : raw;
  const queryIndex = hash.indexOf('?');
  const query = queryIndex >= 0 ? hash.slice(queryIndex + 1) : '';
  const decoded = decodeGhostLink(
    new URLSearchParams(query).get('ghost') ?? '',
  );
  expect(
    decoded.ok,
    'the gamepad duel should be recorded as a decodable ghost link',
  ).toBe(true);
  if (!decoded.ok) {
    throw new Error(decoded.message);
  }
  return decoded.run.inputs.map((input) => ({
    action: input.action,
    tick: input.tick,
  }));
}

interface HintGame {
  readonly id: string;
  readonly open: (page: Page) => Promise<void>;
}

const HINT_GAMES: readonly HintGame[] = [
  {
    id: 'snake',
    open: (page) => openSnake(page, { seed: 7, food: '11,10' }),
  },
  { id: 'tetris', open: (page) => openTetris(page, { piece: 'T' }) },
  { id: '2048', open: (page) => open2048(page, { seed: 135 }) },
  { id: 'breakout', open: (page) => openBreakout(page, { seed: 7 }) },
  { id: 'minesweeper', open: (page) => openMinesweeper(page, { seed: 7 }) },
  { id: 'zhen-sha', open: async (page) => openDebugGame(page) },
];

/**
 * Desktop Chromium cases: a fake standard gamepad drives every game through
 * its real READY entry, settles rounds, restarts, pauses, plays both duels,
 * matches the equivalent keyboard run's state and storage, and never calls
 * the network or logs a console error.
 */
export function defineGamepadDesktopCases(): void {
  test.describe('shared gamepad controls', () => {
    test('exposes standard fake pads and toggles the shared hint on connect and disconnect', async ({
      page,
    }) => {
      const consoleErrors = await prepareDesktopPage(page, []);
      await openSnake(page, { seed: 7, food: '11,10' });

      const contract = await page.evaluate(() => {
        const pads = Array.from(navigator.getGamepads());
        const pad = pads[0];
        return {
          count: pads.length,
          connected: pad?.connected,
          mapping: pad?.mapping,
          axes: pad?.axes.length,
          buttons: pad?.buttons.length,
          everyButtonHasShape: pad
            ? Array.from(pad.buttons).every(
                (button) =>
                  typeof button.pressed === 'boolean' &&
                  typeof button.touched === 'boolean' &&
                  typeof button.value === 'number',
              )
            : false,
          axesAreNumbers: pad?.axes.every((value) => typeof value === 'number'),
        };
      });
      expect(contract).toEqual({
        count: 4,
        connected: false,
        mapping: 'standard',
        axes: 4,
        buttons: 17,
        everyButtonHasShape: true,
        axesAreNumbers: true,
      });

      await expectNoNetworkCalls(page, 'loading the gamepad hint check');
      await verifyNetworkProbe(page);

      for (const game of HINT_GAMES) {
        await game.open(page);
        const hint = page.getByTestId('gamepad-hint');
        await expect(
          hint,
          `${game.id} should not show a gamepad hint without a controller`,
        ).toHaveCount(0);

        await connectGamepad(page);
        await expect(hint, `${game.id} should show its hint on connect`).toBeVisible();
        await expect(hint).toHaveText(gamepadHintFor(game.id) ?? '');
        await expect(hint).toHaveCount(1);

        await disconnectGamepad(page);
        await expect(
          hint,
          `${game.id} should remove its hint on disconnect`,
        ).toHaveCount(0);

        await connectGamepad(page);
        await expect(hint, `${game.id} should show its hint again`).toBeVisible();
        await disconnectGamepad(page);
      }

      await expectNoNetworkCalls(page, 'the gamepad hint check');
      expect(consoleErrors).toEqual([]);
    });

    test('plays a whole snake round with the gamepad and matches the keyboard run', async ({
      page,
    }) => {
      const consoleErrors = await prepareDesktopPage(page);

      const runGamepad = async () => {
        await openSnake(page, { seed: 7, food: '11,10' });
        await expect(page.getByTestId('gamepad-hint')).toBeVisible();
        await expectNoNetworkCalls(page, 'loading the snake gamepad round');
        await verifyNetworkProbe(page);

        await tapAction(page, 0, 'primary');
        await expect.poll(() => readSnakeStatus(page)).toBe('running');
        await expect
          .poll(async () => (await readSnakeState(page)).score)
          .toBe(10);

        await tapAction(page, 0, 'pause');
        await expect.poll(() => readSnakeStatus(page)).toBe('paused');
        await tapAction(page, 0, 'primary');
        await expect.poll(() => readSnakeStatus(page)).toBe('running');

        // Steer with the left stick (axis 1 negative is up).
        await setStick(page, 0, 1, -1);
        await expect
          .poll(async () => (await readSnakeState(page)).direction)
          .toBe('up');
        await releaseStick(page, 0, 1);
        await expect
          .poll(() => readSnakeStatus(page), { timeout: 15_000 })
          .toBe('gameover');

        const state = await readSnakeState(page);
        expect(state.status).toBe('gameover');
        expect(state.score).toBe(10);
        await expect(page.getByTestId('overlay-title')).toHaveText('新纪录！');
        const title = await page.getByTestId('overlay-title').textContent();
        await expect
          .poll(async () => (await snapshotLocalStorage(page))[bestSnakeScoreKey('normal')])
          .toBe('10');
        const storage = await snapshotLocalStorage(page);

        await tapAction(page, 0, 'restart');
        await expect.poll(() => readSnakeStatus(page)).toBe('running');
        expect((await readSnakeState(page)).score).toBe(0);
        await expectNoNetworkCalls(page, 'the snake gamepad round');
        return {
          result: { status: state.status, score: state.score, title },
          storage,
        };
      };

      const gamepad = await runGamepad();
      await resetForNextRun(page);

      const runKeyboard = async () => {
        await openSnake(page, { seed: 7, food: '11,10' });
        await expectNoNetworkCalls(page, 'loading the snake keyboard round');
        await verifyNetworkProbe(page);

        await page.keyboard.press('Space');
        await expect.poll(() => readSnakeStatus(page)).toBe('running');
        await expect
          .poll(async () => (await readSnakeState(page)).score)
          .toBe(10);

        await page.keyboard.press('KeyP');
        await expect.poll(() => readSnakeStatus(page)).toBe('paused');
        await page.keyboard.press('Space');
        await expect.poll(() => readSnakeStatus(page)).toBe('running');

        await page.keyboard.press('ArrowUp');
        await expect
          .poll(async () => (await readSnakeState(page)).direction)
          .toBe('up');
        await expect
          .poll(() => readSnakeStatus(page), { timeout: 15_000 })
          .toBe('gameover');

        const state = await readSnakeState(page);
        expect(state.status).toBe('gameover');
        const title = await page.getByTestId('overlay-title').textContent();
        await expect
          .poll(async () => (await snapshotLocalStorage(page))[bestSnakeScoreKey('normal')])
          .toBe('10');
        const storage = await snapshotLocalStorage(page);

        await page.keyboard.press('KeyR');
        await expect.poll(() => readSnakeStatus(page)).toBe('running');
        expect((await readSnakeState(page)).score).toBe(0);
        await expectNoNetworkCalls(page, 'the snake keyboard round');
        return {
          result: { status: state.status, score: state.score, title },
          storage,
        };
      };

      const keyboard = await runKeyboard();
      expect(keyboard.result).toEqual(gamepad.result);
      expect(keyboard.storage).toEqual(gamepad.storage);
      expect(consoleErrors).toEqual([]);
    });

    test('runs a snake duel with two gamepads bound to player 1 and player 2', async ({
      page,
    }) => {
      const consoleErrors = await prepareDesktopPage(page, [0, 1]);
      await openSnake(page, { seed: 37 });
      await expect(page.getByTestId('gamepad-hint')).toBeVisible();
      await expectNoNetworkCalls(page, 'loading the snake two-pad duel');
      await verifyNetworkProbe(page);

      const opening = await enterSnakeDuel(page);
      expect(opening.player1.direction).toBe('right');
      expect(opening.player2.direction).toBe('left');
      const openingY = opening.player1.snake[0]?.y ?? 0;

      // Queue both turns at once: the duel applies them on consecutive ticks,
      // turning player 1 up and then right away from the top wall.
      await tapAction(page, 0, 'up');
      await tapAction(page, 0, 'right');
      await tapAction(page, 1, 'down');
      await expect
        .poll(async () => requireSnakeDuel(await readSnakeDuelState(page)).player1.direction)
        .toBe('right');
      await expect
        .poll(async () => requireSnakeDuel(await readSnakeDuelState(page)).player2.direction)
        .toBe('down');
      await expect
        .poll(async () => requireSnakeDuel(await readSnakeDuelState(page)).player1.snake[0]?.y)
        .toBeLessThan(openingY);

      await expect
        .poll(async () => requireSnakeDuel(await readSnakeDuelState(page)).status)
        .toBe('over');
      const final = requireSnakeDuel(await readSnakeDuelState(page));
      expect(final.winner).toBe('player1');
      expect(final.player1.alive).toBe(true);
      expect(final.player2.alive).toBe(false);
      await expect(page.getByTestId('duel-result-title')).toHaveText('玩家 1 胜');

      await expectNoNetworkCalls(page, 'the snake two-pad duel');
      expect(consoleErrors).toEqual([]);
    });

    test('keeps keyboard steering for snake player 2 when only one gamepad is connected', async ({
      page,
    }) => {
      const consoleErrors = await prepareDesktopPage(page, [0]);
      await openSnake(page, { seed: 37 });
      await expect(page.getByTestId('gamepad-hint')).toBeVisible();
      await expectNoNetworkCalls(page, 'loading the single-pad snake duel');
      await verifyNetworkProbe(page);

      const opening = await enterSnakeDuel(page);
      const openingY = opening.player1.snake[0]?.y ?? 0;

      await tapAction(page, 0, 'up');
      await tapAction(page, 0, 'right');
      await page.keyboard.press('KeyW');
      await expect
        .poll(async () => requireSnakeDuel(await readSnakeDuelState(page)).player1.direction)
        .toBe('right');
      await expect
        .poll(async () => requireSnakeDuel(await readSnakeDuelState(page)).player2.direction)
        .toBe('up');
      await expect
        .poll(async () => requireSnakeDuel(await readSnakeDuelState(page)).player1.snake[0]?.y)
        .toBeLessThan(openingY);

      await expect
        .poll(async () => requireSnakeDuel(await readSnakeDuelState(page)).status)
        .toBe('over');
      const final = requireSnakeDuel(await readSnakeDuelState(page));
      expect(final.winner).toBe('player1');
      await expect(page.getByTestId('duel-result-title')).toHaveText('玩家 1 胜');

      await expectNoNetworkCalls(page, 'the single-pad snake duel');
      expect(consoleErrors).toEqual([]);
    });

    test('plays a whole tetris round with the gamepad and matches the keyboard run', async ({
      page,
    }) => {
      const consoleErrors = await prepareDesktopPage(page);
      const board = tallStackBoard();

      const runGamepad = async () => {
        await openTetris(page, { piece: 'T', board });
        await expect(page.getByTestId('gamepad-hint')).toBeVisible();
        await expectNoNetworkCalls(page, 'loading the tetris gamepad round');
        await verifyNetworkProbe(page);

        const initial = await readTetrisState(page);
        expect(lockedCellCount(initial)).toBeGreaterThan(0);

        await tapAction(page, 0, 'primary');
        await expect.poll(() => readTetrisStatus(page)).toBe('running');

        await tapAction(page, 0, 'pause');
        await expect.poll(() => readTetrisStatus(page)).toBe('paused');
        await expect(page.getByTestId('overlay-title')).toHaveText('已暂停');
        await tapAction(page, 0, 'pause');
        await expect.poll(() => readTetrisStatus(page)).toBe('running');

        const spawnX = initial.active?.x ?? 0;
        await tapAction(page, 0, 'left');
        await expect
          .poll(async () => (await readTetrisState(page)).active?.x)
          .toBe(spawnX - 1);
        await tapAction(page, 0, 'right');
        await expect
          .poll(async () => (await readTetrisState(page)).active?.x)
          .toBe(spawnX);
        await tapAction(page, 0, 'up');
        await expect
          .poll(async () => (await readTetrisState(page)).active?.rotation)
          .toBe(1);

        await tapAction(page, 0, 'primary');
        await expect.poll(() => readTetrisStatus(page)).toBe('gameover');
        await expect(page.getByTestId('overlay-title')).toHaveText('堆到顶了');

        await tapAction(page, 0, 'restart');
        await expect.poll(() => readTetrisStatus(page)).toBe('running');
        const restarted = await readTetrisState(page);
        expect(restarted.score).toBe(0);
        expect(lockedCellCount(restarted)).toBe(lockedCellCount(initial));

        // Hold the gamepad soft-drop button until the piece locks and the next
        // spawn is blocked by the tall stack.
        await pressAction(page, 0, 'down');
        await expect
          .poll(() => readTetrisStatus(page), { timeout: 10_000 })
          .toBe('gameover');
        await releaseAction(page, 0, 'down');
        await expect(page.getByTestId('overlay-title')).toHaveText('堆到顶了');

        const state = await readTetrisState(page);
        const storage = await snapshotLocalStorage(page);
        await expectNoNetworkCalls(page, 'the tetris gamepad round');
        return { state, storage };
      };

      const gamepad = await runGamepad();
      await resetForNextRun(page);

      const runKeyboard = async () => {
        await openTetris(page, { piece: 'T', board });
        await expectNoNetworkCalls(page, 'loading the tetris keyboard round');
        await verifyNetworkProbe(page);
        const initial = await readTetrisState(page);

        await page.keyboard.press('Space');
        await expect.poll(() => readTetrisStatus(page)).toBe('running');

        await page.keyboard.press('KeyP');
        await expect.poll(() => readTetrisStatus(page)).toBe('paused');
        await page.keyboard.press('KeyP');
        await expect.poll(() => readTetrisStatus(page)).toBe('running');

        await page.keyboard.press('ArrowLeft');
        await expect
          .poll(async () => (await readTetrisState(page)).active?.x)
          .toBe((initial.active?.x ?? 0) - 1);
        await page.keyboard.press('ArrowRight');
        await expect
          .poll(async () => (await readTetrisState(page)).active?.x)
          .toBe(initial.active?.x);
        await page.keyboard.press('ArrowUp');
        await expect
          .poll(async () => (await readTetrisState(page)).active?.rotation)
          .toBe(1);

        await page.keyboard.press('Space');
        await expect.poll(() => readTetrisStatus(page)).toBe('gameover');
        await expect(page.getByTestId('overlay-title')).toHaveText('堆到顶了');

        await page.keyboard.press('KeyR');
        await expect.poll(() => readTetrisStatus(page)).toBe('running');
        expect((await readTetrisState(page)).score).toBe(0);

        await page.keyboard.down('ArrowDown');
        await expect
          .poll(() => readTetrisStatus(page), { timeout: 10_000 })
          .toBe('gameover');
        await page.keyboard.up('ArrowDown');

        const state = await readTetrisState(page);
        const storage = await snapshotLocalStorage(page);
        await expectNoNetworkCalls(page, 'the tetris keyboard round');
        return { state, storage };
      };

      const keyboard = await runKeyboard();
      expect(keyboard.state).toEqual(gamepad.state);
      expect(keyboard.storage).toEqual(gamepad.storage);
      expect(consoleErrors).toEqual([]);
    });

    test('runs a tetris duel with two gamepads bound to player 1 and player 2', async ({
      page,
    }) => {
      const consoleErrors = await prepareDesktopPage(page, [0, 1]);
      const options: OpenTetrisDuelOptions = {
        seed: 37,
        p2Board: tallStackBoard(),
        p1Piece: 'T',
        p2Piece: 'T',
        p1Next: ['O'],
        p2Next: ['O'],
        ticks: 0,
      };
      await openTetrisDuel(page, options);
      await expect(page.getByTestId('gamepad-hint')).toBeVisible();
      await expectNoNetworkCalls(page, 'loading the tetris two-pad duel');
      await verifyNetworkProbe(page);

      const opening = await enterTetrisDuel(page, 0);
      const p1Start = opening.player1.active;
      const p2Start = opening.player2.active;
      if (p1Start === null || p2Start === null) {
        throw new Error('tetris duel pieces should be active');
      }

      await tapAction(page, 0, 'left');
      await expect
        .poll(async () => requireTetrisDuel(await readTetrisDuelState(page)).player1.active?.x)
        .toBe(p1Start.x - 1);
      expect(requireTetrisDuel(await readTetrisDuelState(page)).player2.active).toEqual(
        p2Start,
      );
      await tapAction(page, 0, 'up');
      await expect
        .poll(async () => requireTetrisDuel(await readTetrisDuelState(page)).player1.active?.rotation)
        .toBe(1);
      expect(requireTetrisDuel(await readTetrisDuelState(page)).player2.active).toEqual(
        p2Start,
      );

      await tapAction(page, 1, 'left');
      await expect
        .poll(async () => requireTetrisDuel(await readTetrisDuelState(page)).player2.active?.x)
        .toBe(p2Start.x - 1);
      await tapAction(page, 1, 'up');
      await expect
        .poll(async () => requireTetrisDuel(await readTetrisDuelState(page)).player2.active?.rotation)
        .toBe(1);
      const afterSteering = requireTetrisDuel(await readTetrisDuelState(page));
      expect(afterSteering.player1.active?.x).toBe(p1Start.x - 1);
      expect(afterSteering.player1.active?.rotation).toBe(1);

      await tapAction(page, 0, 'primary');
      await expect
        .poll(async () => requireTetrisDuel(await readTetrisDuelState(page)).player1.active?.type)
        .toBe('O');
      const afterP1Drop = requireTetrisDuel(await readTetrisDuelState(page));
      expect(occupiedCellCount(afterP1Drop.player1.board)).toBe(
        occupiedCellCount(opening.player1.board) + 4,
      );
      expect(occupiedCellCount(afterP1Drop.player2.board)).toBe(
        occupiedCellCount(opening.player2.board),
      );
      expect(afterP1Drop.player2.alive).toBe(true);
      expect(afterP1Drop.status).toBe('running');

      await tapAction(page, 1, 'primary');
      await expect
        .poll(async () => requireTetrisDuel(await readTetrisDuelState(page)).status)
        .toBe('over');
      const final = requireTetrisDuel(await readTetrisDuelState(page));
      expect(final.winner).toBe('player1');
      expect(final.player1.alive).toBe(true);
      expect(final.player2.alive).toBe(false);
      await expect(page.getByTestId('tetris-duel-result-title')).toHaveText(
        '玩家 1 胜',
      );

      await expectNoNetworkCalls(page, 'the tetris two-pad duel');
      expect(consoleErrors).toEqual([]);
    });

    test('keeps keyboard controls for tetris player 2 when only one gamepad is connected', async ({
      page,
    }) => {
      const consoleErrors = await prepareDesktopPage(page, [0]);
      await openTetrisDuel(page, {
        seed: 37,
        p2Board: tallStackBoard(),
        p1Piece: 'T',
        p2Piece: 'T',
        p1Next: ['O'],
        p2Next: ['O'],
        ticks: 0,
      });
      await expect(page.getByTestId('gamepad-hint')).toBeVisible();
      await expectNoNetworkCalls(page, 'loading the single-pad tetris duel');
      await verifyNetworkProbe(page);

      const opening = await enterTetrisDuel(page, 0);
      const p1Start = opening.player1.active;
      const p2Start = opening.player2.active;
      if (p1Start === null || p2Start === null) {
        throw new Error('tetris duel pieces should be active');
      }

      await tapAction(page, 0, 'left');
      await expect
        .poll(async () => requireTetrisDuel(await readTetrisDuelState(page)).player1.active?.x)
        .toBe(p1Start.x - 1);
      expect(requireTetrisDuel(await readTetrisDuelState(page)).player2.active).toEqual(
        p2Start,
      );

      await page.keyboard.press('KeyA');
      await expect
        .poll(async () => requireTetrisDuel(await readTetrisDuelState(page)).player2.active?.x)
        .toBe(p2Start.x - 1);
      expect(
        requireTetrisDuel(await readTetrisDuelState(page)).player1.active?.x,
      ).toBe(p1Start.x - 1);

      await page.keyboard.press('KeyW');
      await expect
        .poll(async () => requireTetrisDuel(await readTetrisDuelState(page)).player2.active?.rotation)
        .toBe(1);
      expect(
        requireTetrisDuel(await readTetrisDuelState(page)).player1.active?.x,
      ).toBe(p1Start.x - 1);

      await page.keyboard.press('Enter');
      await expect
        .poll(async () => requireTetrisDuel(await readTetrisDuelState(page)).status)
        .toBe('over');
      const final = requireTetrisDuel(await readTetrisDuelState(page));
      expect(final.winner).toBe('player1');
      await expect(page.getByTestId('tetris-duel-result-title')).toHaveText(
        '玩家 1 胜',
      );

      await expectNoNetworkCalls(page, 'the single-pad tetris duel');
      expect(consoleErrors).toEqual([]);
    });

    test('plays a whole 2048 round with the gamepad and matches the keyboard run', async ({
      page,
    }) => {
      const consoleErrors = await prepareDesktopPage(page);

      const runGamepad = async () => {
        await open2048(page, { board: NEAR_STUCK_BOARD, seed: 135 });
        await expect(page.getByTestId('gamepad-hint')).toBeVisible();
        await expectNoNetworkCalls(page, 'loading the 2048 gamepad round');
        await verifyNetworkProbe(page);
        await expect(page.getByTestId('status')).toHaveText('准备开始');

        await tapAction(page, 0, 'primary');
        await expect(page.getByTestId('status')).toHaveText('进行中');

        await tapAction(page, 0, 'pause');
        await expect(page.getByTestId('status')).toHaveText('已暂停');
        await tapAction(page, 0, 'primary');
        await expect(page.getByTestId('status')).toHaveText('进行中');

        await tapAction(page, 0, 'restart');
        await expect(page.getByTestId('status')).toHaveText('进行中');
        const restarted = await read2048State(page);
        expect(restarted.score).toBe(0);
        expect(restarted.board).toEqual(NEAR_STUCK_BOARD);

        // Slide left with the left stick; the single merge ends the round.
        await setStick(page, 0, 0, -1);
        await expect.poll(() => read2048Status(page)).toBe('gameover');
        await releaseStick(page, 0, 0);
        await expect(page.getByTestId('overlay-title')).toHaveText('新纪录！');
        await expect(page.getByTestId('status')).toHaveText('已结束');

        const state = await read2048State(page);
        expect(state.score).toBe(4);
        await expect
          .poll(() => readStored2048BestScore(page, 'normal'))
          .toBe('4');
        const storage = await snapshotLocalStorage(page);
        expect(storage[best2048ScoreKey('normal')]).toBe('4');
        await expectNoNetworkCalls(page, 'the 2048 gamepad round');
        return { state, storage };
      };

      const gamepad = await runGamepad();
      await resetForNextRun(page);

      const runKeyboard = async () => {
        await open2048(page, { board: NEAR_STUCK_BOARD, seed: 135 });
        await expectNoNetworkCalls(page, 'loading the 2048 keyboard round');
        await verifyNetworkProbe(page);
        await expect(page.getByTestId('status')).toHaveText('准备开始');

        await page.keyboard.press('Space');
        await expect(page.getByTestId('status')).toHaveText('进行中');

        await page.keyboard.press('KeyP');
        await expect(page.getByTestId('status')).toHaveText('已暂停');
        await page.keyboard.press('Space');
        await expect(page.getByTestId('status')).toHaveText('进行中');

        await page.keyboard.press('KeyR');
        await expect(page.getByTestId('status')).toHaveText('进行中');
        expect((await read2048State(page)).score).toBe(0);

        await page.keyboard.press('ArrowLeft');
        await expect.poll(() => read2048Status(page)).toBe('gameover');
        await expect(page.getByTestId('overlay-title')).toHaveText('新纪录！');

        const state = await read2048State(page);
        expect(state.score).toBe(4);
        await expect
          .poll(() => readStored2048BestScore(page, 'normal'))
          .toBe('4');
        const storage = await snapshotLocalStorage(page);
        await expectNoNetworkCalls(page, 'the 2048 keyboard round');
        return { state, storage };
      };

      const keyboard = await runKeyboard();
      expect(keyboard.state).toEqual(gamepad.state);
      expect(keyboard.storage).toEqual(gamepad.storage);
      expect(consoleErrors).toEqual([]);
    });

    test('plays a whole breakout round with the gamepad and matches the keyboard run', async ({
      page,
    }) => {
      const consoleErrors = await prepareDesktopPage(page);

      const runGamepad = async () => {
        await openBreakout(page, { seed: 7, lives: 1, speed: 680 });
        await expect(page.getByTestId('gamepad-hint')).toBeVisible();
        await expectNoNetworkCalls(page, 'loading the breakout gamepad round');
        await verifyNetworkProbe(page);
        await expect(page.getByTestId('status')).toHaveText('待开始');

        await pressAction(page, 0, 'right');
        await expect
          .poll(async () => (await readBreakoutState(page)).paddle.x, {
            timeout: 5_000,
          })
          .toBeGreaterThan(430);
        await releaseAction(page, 0, 'right');
        expect((await readBreakoutState(page)).paddle.x).toBeCloseTo(432, 0);

        await tapAction(page, 0, 'primary');
        await expect(page.getByTestId('status')).toHaveText('进行中');
        await tapAction(page, 0, 'pause');
        await expect(page.getByTestId('status')).toHaveText('已暂停');
        await expect(page.getByTestId('overlay-title')).toHaveText('已暂停');
        await tapAction(page, 0, 'primary');
        await expect(page.getByTestId('status')).toHaveText('进行中');

        await expect
          .poll(async () => (await readBreakoutState(page)).status, {
            timeout: 15_000,
          })
          .toBe('gameover');
        await expect(page.getByTestId('status')).toHaveText('已结束');
        await expect(page.getByTestId('overlay')).toBeVisible();

        const state = await readBreakoutState(page);
        expect(state.status).toBe('gameover');
        const title = await page.getByTestId('overlay-title').textContent();
        const storage = await snapshotLocalStorage(page);
        await expectNoNetworkCalls(page, 'the breakout gamepad round');

        await tapAction(page, 0, 'restart');
        await expect(page.getByTestId('status')).toHaveText('进行中');
        expect((await readBreakoutState(page)).score).toBe(0);
        return {
          result: {
            status: state.status,
            score: state.score,
            lives: state.lives,
            level: state.level,
            title,
          },
          storage,
        };
      };

      const gamepad = await runGamepad();
      await resetForNextRun(page);

      const runKeyboard = async () => {
        await openBreakout(page, { seed: 7, lives: 1, speed: 680 });
        await expectNoNetworkCalls(page, 'loading the breakout keyboard round');
        await verifyNetworkProbe(page);
        await expect(page.getByTestId('status')).toHaveText('待开始');

        await page.keyboard.down('ArrowRight');
        await expect
          .poll(async () => (await readBreakoutState(page)).paddle.x, {
            timeout: 5_000,
          })
          .toBeGreaterThan(430);
        await page.keyboard.up('ArrowRight');
        expect((await readBreakoutState(page)).paddle.x).toBeCloseTo(432, 0);

        await page.keyboard.press('Space');
        await expect(page.getByTestId('status')).toHaveText('进行中');
        await page.keyboard.press('KeyP');
        await expect(page.getByTestId('status')).toHaveText('已暂停');
        await page.keyboard.press('Space');
        await expect(page.getByTestId('status')).toHaveText('进行中');

        await expect
          .poll(async () => (await readBreakoutState(page)).status, {
            timeout: 15_000,
          })
          .toBe('gameover');
        await expect(page.getByTestId('status')).toHaveText('已结束');
        const state = await readBreakoutState(page);
        expect(state.status).toBe('gameover');
        const title = await page.getByTestId('overlay-title').textContent();
        const storage = await snapshotLocalStorage(page);
        await expectNoNetworkCalls(page, 'the breakout keyboard round');

        await page.keyboard.press('KeyR');
        await expect(page.getByTestId('status')).toHaveText('进行中');
        expect((await readBreakoutState(page)).score).toBe(0);
        return {
          result: {
            status: state.status,
            score: state.score,
            lives: state.lives,
            level: state.level,
            title,
          },
          storage,
        };
      };

      const keyboard = await runKeyboard();
      expect(keyboard.result).toEqual(gamepad.result);
      expect(keyboard.storage).toEqual(gamepad.storage);
      expect(consoleErrors).toEqual([]);
    });

    test('flags, moves focus, reveals with the gamepad and matches the keyboard run', async ({
      page,
    }) => {
      const consoleErrors = await prepareDesktopPage(page);

      const runGamepad = async () => {
        await openMinesweeper(page, { mines: WIN_MINES, seed: 7 });
        await expect(page.getByTestId('gamepad-hint')).toBeVisible();
        await expectNoNetworkCalls(page, 'loading the minesweeper gamepad round');
        await verifyNetworkProbe(page);

        await tapAction(page, 0, 'flag');
        await expect
          .poll(async () => (await readMinesweeperState(page)).flaggedCount)
          .toBe(1);
        await expect
          .poll(async () => (await readMinesweeperState(page)).remainingMines)
          .toBe(9);
        await tapAction(page, 0, 'flag');
        await expect
          .poll(async () => (await readMinesweeperState(page)).flaggedCount)
          .toBe(0);

        for (let step = 0; step < 8; step += 1) {
          await tapAction(page, 0, 'down');
        }
        for (let step = 0; step < 8; step += 1) {
          await tapAction(page, 0, 'right');
        }
        await expect(cellLocator(page, 8, 8)).toBeFocused();

        await tapAction(page, 0, 'primary');
        await expect.poll(() => readMinesweeperStatus(page)).toBe('won');
        await expect(page.getByTestId('overlay')).toBeVisible();

        const state = await readMinesweeperState(page);
        expect(state.flaggedCount).toBe(0);
        expect(state.remainingMines).toBe(10);
        const storage = await snapshotLocalStorage(page);
        await expectNoNetworkCalls(page, 'the minesweeper gamepad round');

        await tapAction(page, 0, 'restart');
        await expect.poll(() => readMinesweeperStatus(page)).toBe('ready');
        const restarted = await readMinesweeperState(page);
        expect(restarted.flaggedCount).toBe(0);
        expect(restarted.remainingMines).toBe(10);
        return { state, storage };
      };

      const gamepad = await runGamepad();
      await resetForNextRun(page);

      const runKeyboard = async () => {
        await openMinesweeper(page, { mines: WIN_MINES, seed: 7 });
        await expectNoNetworkCalls(page, 'loading the minesweeper keyboard round');
        await verifyNetworkProbe(page);

        expect(await tabToBoardCell(page)).toBe('cell-0-0');
        await page.keyboard.press('KeyF');
        await expect
          .poll(async () => (await readMinesweeperState(page)).flaggedCount)
          .toBe(1);
        await page.keyboard.press('KeyF');
        await expect
          .poll(async () => (await readMinesweeperState(page)).flaggedCount)
          .toBe(0);

        for (let step = 0; step < 8; step += 1) {
          await page.keyboard.press('ArrowDown');
        }
        for (let step = 0; step < 8; step += 1) {
          await page.keyboard.press('ArrowRight');
        }
        await expect(cellLocator(page, 8, 8)).toBeFocused();

        await page.keyboard.press('Enter');
        await expect.poll(() => readMinesweeperStatus(page)).toBe('won');
        await expect(page.getByTestId('overlay')).toBeVisible();

        const state = await readMinesweeperState(page);
        expect(state.flaggedCount).toBe(0);
        expect(state.remainingMines).toBe(10);
        const storage = await snapshotLocalStorage(page);
        await expectNoNetworkCalls(page, 'the minesweeper keyboard round');
        return { state, storage };
      };

      const keyboard = await runKeyboard();
      expect(keyboard.state).toEqual(gamepad.state);
      expect(keyboard.storage).toEqual(gamepad.storage);
      expect(consoleErrors).toEqual([]);
    });

    test('charges and strikes zhen-sha with the gamepad and matches the keyboard run', async ({
      page,
    }) => {
      const consoleErrors = await prepareDesktopPage(page);

      const runGamepad = async () => {
        await openDebugGame(page);
        await expect(page.getByTestId('gamepad-hint')).toBeVisible();
        await expectNoNetworkCalls(page, 'loading the zhen-sha gamepad duel');
        await verifyNetworkProbe(page);
        expect((await readZhenShaState(page)).status).toBe('playing');

        await stepZhenSha(page, 180);
        await tapAction(page, 0, 'primary');
        await stepZhenSha(page, 1);
        expect((await readZhenShaState(page)).perfects).toBe(1);
        await expect(page.getByTestId('judgement')).toHaveText('完美格挡');

        await stepZhenSha(page, 179);
        await tapAction(page, 0, 'primary');
        await stepZhenSha(page, 1);
        expect((await readZhenShaState(page)).perfects).toBe(2);

        await stepZhenSha(page, 179);
        await tapAction(page, 0, 'primary');
        await stepZhenSha(page, 1);
        expect((await readZhenShaState(page)).perfects).toBe(3);
        await expect(page.getByTestId('judgement')).toContainText('破防');

        await pressAction(page, 0, 'primary');
        await expect(page.getByTestId('zhen-sha-stage')).toHaveClass(
          /is-pressed/u,
        );
        await stepZhenSha(page, 26);
        expect((await readZhenShaState(page)).charging).toBe(false);
        await stepZhenSha(page, 1);
        expect((await readZhenShaState(page)).charging).toBe(true);
        await releaseAction(page, 0, 'primary');
        await expect(page.getByTestId('zhen-sha-stage')).not.toHaveClass(
          /is-pressed/u,
        );
        await stepZhenSha(page, 1);

        expect((await readZhenShaState(page)).status).toBe('won');
        await expect(page.getByTestId('overlay-title')).toHaveText('一棍定魂');
        await expect(page.getByTestId('announcer')).toHaveText(
          '你赢了，一棍定魂',
        );
        await expect(page.getByTestId('overlay')).toBeVisible();
        await expect(page.getByTestId('settlement')).toBeVisible();

        const state = await readZhenShaState(page);
        const recorded = await readZhenShaRecordedInputs(page);
        const storage = await snapshotLocalStorage(page);
        await expectNoNetworkCalls(page, 'the zhen-sha gamepad duel');

        await tapAction(page, 0, 'restart');
        await expect
          .poll(async () => (await readZhenShaState(page)).status)
          .toBe('playing');
        const restarted = await readZhenShaState(page);
        expect(restarted.step).toBe(0);
        expect(restarted.settlement).toBeNull();
        return { state, recorded, storage };
      };

      const gamepad = await runGamepad();
      await resetForNextRun(page);

      const runKeyboard = async () => {
        await openDebugGame(page);
        await expectNoNetworkCalls(page, 'loading the zhen-sha keyboard duel');
        await verifyNetworkProbe(page);

        await stepZhenSha(page, 180);
        await page.keyboard.press('Space');
        await stepZhenSha(page, 1);
        await stepZhenSha(page, 179);
        await page.keyboard.press('Space');
        await stepZhenSha(page, 1);
        await stepZhenSha(page, 179);
        await page.keyboard.press('Space');
        await stepZhenSha(page, 1);
        await expect(page.getByTestId('judgement')).toContainText('破防');

        await page.keyboard.down('Space');
        await expect(page.getByTestId('zhen-sha-stage')).toHaveClass(
          /is-pressed/u,
        );
        await stepZhenSha(page, 26);
        expect((await readZhenShaState(page)).charging).toBe(false);
        await stepZhenSha(page, 1);
        expect((await readZhenShaState(page)).charging).toBe(true);
        await page.keyboard.up('Space');
        await expect(page.getByTestId('zhen-sha-stage')).not.toHaveClass(
          /is-pressed/u,
        );
        await stepZhenSha(page, 1);

        expect((await readZhenShaState(page)).status).toBe('won');
        await expect(page.getByTestId('overlay-title')).toHaveText('一棍定魂');
        const state = await readZhenShaState(page);
        const recorded = await readZhenShaRecordedInputs(page);
        const storage = await snapshotLocalStorage(page);
        await expectNoNetworkCalls(page, 'the zhen-sha keyboard duel');
        return { state, recorded, storage };
      };

      const keyboard = await runKeyboard();
      expect(keyboard.state).toEqual(gamepad.state);
      expect(keyboard.recorded).toEqual(gamepad.recorded);
      expect(keyboard.storage).toEqual(gamepad.storage);
      expect(consoleErrors).toEqual([]);
    });
  });
}

/**
 * Shared phone cases for Pixel 7 Chromium and iPhone SE WebKit. With no
 * controller connected, every game must keep its gamepad hint absent, keep its
 * existing touch / keyboard entry working, and fit 320x640 without horizontal
 * overflow. No test-level skip is introduced.
 */
export function defineGamepadMobileCases(): void {
  test.describe('gamepad phone cases', () => {
    test('keeps phone entries working without a gamepad and fits 320x640', async ({
      page,
    }) => {
      const consoleErrors = trackPageErrors(page);
      await page.setViewportSize({ width: 320, height: 640 });

      // Snake: the keyboard starts the round and the touch d-pad still
      // pauses and resumes it without a controller.
      await page.goto('/#/games/snake');
      await expect(page.getByTestId('snake-board').locator('canvas')).toBeVisible();
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      const dpad = page.getByTestId('dpad');
      await expect(dpad).toBeVisible();
      await page.keyboard.press('Space');
      await expect(page.getByTestId('snake-game')).toHaveAttribute(
        'data-status',
        'running',
      );
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      await dpad.locator('.snake-key--center').click();
      await expect(page.getByTestId('snake-game')).toHaveAttribute(
        'data-status',
        'paused',
      );
      await dpad.locator('.snake-key--center').click();
      await expect(page.getByTestId('snake-game')).toHaveAttribute(
        'data-status',
        'running',
      );
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);

      // Tetris: the touch controls start and move the piece, and the keyboard
      // pause / resume shortcut keeps working.
      await page.goto('/#/games/tetris');
      await expect(page.getByTestId('tetris-game')).toBeVisible();
      await expect(page.locator('[data-testid="tetris-board"] canvas')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('堆出你的最高分');
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      const tetrisControls = page.getByTestId('touch-controls');
      await expect(tetrisControls).toBeVisible();
      await tetrisControls.locator('[data-action="left"]').click();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await page.keyboard.press('KeyP');
      await expect(page.getByTestId('status')).toHaveText('已暂停');
      await page.keyboard.press('KeyP');
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);

      // 2048: the swipe hint and start button entry are intact.
      await page.goto('/#/games/2048');
      await expect(page.getByTestId('2048-game')).toBeVisible();
      await expect(page.locator('[data-testid="2048-board"] canvas')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('合并出 2048');
      await expect(page.getByTestId('swipe-hint')).toBeVisible();
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      await page
        .getByTestId('overlay')
        .getByRole('button', { name: '开始游戏' })
        .click();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await page.keyboard.press('KeyP');
      await expect(page.getByTestId('status')).toHaveText('已暂停');
      await page.keyboard.press('KeyP');
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);

      // Breakout: the touch hint and start button entry are intact, and the
      // keyboard pause / resume shortcut keeps working.
      await page.goto('/#/games/breakout');
      await expect(page.getByTestId('breakout-game')).toBeVisible();
      await expect(page.locator('[data-testid="breakout-board"] canvas')).toBeVisible();
      await expect(page.getByTestId('touch-hint')).toBeVisible();
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      await expect(page.getByTestId('overlay-title')).toHaveText('击碎整面砖墙');
      await page
        .getByTestId('overlay')
        .getByRole('button', { name: '开始游戏' })
        .click();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await page.keyboard.press('KeyP');
      await expect(page.getByTestId('status')).toHaveText('已暂停');
      await page.keyboard.press('KeyP');
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);

      // Minesweeper: tapping the first safe cell starts the round.
      await page.goto('/#/games/minesweeper');
      await expect(page.getByTestId('minesweeper-game')).toBeVisible();
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      await expect(cellLocator(page, 0, 0)).toBeVisible();
      await cellLocator(page, 0, 0).click();
      await expect(page.getByTestId('status')).not.toHaveText('待开始');
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);

      // Zhen-sha: the touch gesture hints and pressed stage state are intact.
      await page.goto('/#/games/zhen-sha');
      await expect(page.getByTestId('zhen-sha-game')).toBeVisible();
      await expect(page.getByTestId('gesture-hints')).toBeVisible();
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      const stage = page.getByTestId('zhen-sha-stage');
      const box = await stage.boundingBox();
      if (box === null) {
        throw new Error('zhen-sha stage has no bounding box');
      }
      const touch = await startTouch(page, {
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
      });
      await moveTouch(touch, {
        x: box.x + box.width / 2 + 4,
        y: box.y + box.height / 2,
      });
      await expect(stage).toHaveClass(/is-pressed/u);
      await endTouch(touch);
      await expect(page.getByTestId('gamepad-hint')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);

      expect(consoleErrors).toEqual([]);
    });
  });
}
