import type { Page } from '@playwright/test';
import {
  GARBAGE_CELL,
  type DuelPlayerSnapshot,
  type TetrisDuelSnapshot,
} from '../../src/games/tetris/duel';
import { TetrisEngine, createSeededRng } from '../../src/games/tetris/engine';
import { expect, test } from './fixtures';
import {
  expectNoNetworkCalls,
  installNetworkProbe,
  snapshotLocalStorage,
  trackPageErrors,
  verifyNetworkProbe,
  writeLocalStorage,
} from './snake-helpers';
import {
  expectNoHorizontalOverflow,
  lockedCellCount,
  openTetris,
  openTetrisDuel,
  readDuelState,
  readState,
  readStatus,
  TETRIS_HEIGHT,
  TETRIS_WIDTH,
  type OpenTetrisDuelOptions,
} from './tetris-helpers';

/**
 * Shared two-player (duel) cases for the Tetris entries.
 *
 * The desktop Chromium entry (`tetris.spec.ts`) wires
 * `defineTetrisDuelDesktopCases()`: the duel is a keyboard mode reachable from
 * the ordinary READY overlay, so it enters through `tetris-duel-start`, drives
 * both players from the real key bindings, builds a two-line attack with the
 * #1820 debug seam, covers all three settlements, replay, the lobby return and
 * storage isolation. The two phone entries (`tetris.mobile.spec.ts` and
 * `tetris.mobile.webkit.spec.ts`) wire `defineTetrisDuelMobileCases()`: the
 * desktop-only entry must stay hidden and 320x640 must not scroll sideways
 * while the single-player phone controls keep working.
 */

const DUEL_SEED = 37;
const RUN_SAVE_SEED = 7;
const FIXED_NOW_MS = Date.parse('2026-12-22T12:00:00.000Z');
const BEST_GAME_IDS = ['snake', 'tetris', '2048', 'breakout'] as const;
const BEST_TIERS = ['easy', 'normal', 'hard'] as const;

const EMPTY_ROW = '.'.repeat(TETRIS_WIDTH);

function emptyBoard(): string[] {
  return Array.from({ length: TETRIS_HEIGHT }, () => EMPTY_ROW);
}

/** Two bottom rows with a two-cell gap so one O piece clears both at once. */
function twoLineGapBoard(): string[] {
  const bottom = `${'I'.repeat(TETRIS_WIDTH - 2)}${'.'.repeat(2)}`;
  return [
    ...Array.from({ length: TETRIS_HEIGHT - 2 }, () => EMPTY_ROW),
    bottom,
    bottom,
  ];
}

/**
 * A tall stack whose top two rows stay open for the spawning T piece. Every
 * stack row keeps column 9 empty, so locking the piece never clears a line but
 * blocks the next spawn: one hard drop finishes the round, and a replay starts
 * a fresh running round from the same opening.
 */
function tallStackBoard(): string[] {
  const bottom = `${'T'.repeat(TETRIS_WIDTH - 1)}.`;
  return [
    EMPTY_ROW,
    EMPTY_ROW,
    ...Array.from({ length: TETRIS_HEIGHT - 2 }, () => bottom),
  ];
}

function fullBoard(): string[] {
  return Array.from({ length: TETRIS_HEIGHT }, () =>
    'T'.repeat(TETRIS_WIDTH),
  );
}

/**
 * A complete, resumable single-player Tetris save. The saved round is a real
 * engine snapshot in the running state so the browser accepts it with
 * `parseTetrisRunState` instead of self-healing the key away.
 */
function seededTetrisRunSave(): string {
  const engine = new TetrisEngine({ rng: createSeededRng(RUN_SAVE_SEED) });
  engine.start();
  const snapshot = engine.snapshot();
  if (snapshot.rngState === null) {
    throw new Error('the seeded Tetris engine must expose a resumable RNG state');
  }
  return JSON.stringify({
    version: 1,
    gameId: 'tetris',
    mode: 'normal',
    savedAt: FIXED_NOW_MS,
    state: {
      difficulty: 'normal',
      roundSeed: RUN_SAVE_SEED,
      engine: snapshot,
      timing: { gravityClock: 0, softDropClock: 0 },
    },
  });
}

/** The complete seeded localStorage set the duel must leave untouched. */
function seededStorage(): Record<string, string> {
  const entries: Record<string, string> = {
    'playground:v1:tetris.run': seededTetrisRunSave(),
    'playground:v1:tetris.difficulty': 'easy',
    'playground:v1:tetris.lastPlayed': String(FIXED_NOW_MS),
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

async function requireDuelState(page: Page): Promise<TetrisDuelSnapshot> {
  const state = await readDuelState(page);
  if (state === null) {
    throw new Error('the two-player duel snapshot is unavailable');
  }
  return state;
}

/** Click the ordinary READY entry and wait for any armed fixed ticks. */
async function enterDuel(
  page: Page,
  fixedTicks?: number,
): Promise<TetrisDuelSnapshot> {
  const entry = page.getByTestId('tetris-duel-start');
  await expect(entry).toBeVisible();
  await entry.click();
  await expect(page.getByTestId('duel-hud')).toBeVisible();
  if (fixedTicks !== undefined) {
    await expect(page.getByTestId('tetris-game')).toHaveAttribute(
      'data-debug-ticks',
      String(fixedTicks),
    );
  }
  return requireDuelState(page);
}

function lockedDuelCells(player: DuelPlayerSnapshot): number {
  return player.board.flat().filter((cell) => cell !== null).length;
}

/**
 * Desktop Chromium cases: the duel is reachable from the normal entry, can be
 * steered with arrows / Space for player 1 and WASD / Enter for player 2,
 * turns a two-line clear into garbage on the opponent board, settles all three
 * outcomes, replays, returns to the lobby and never touches storage.
 */
export function defineTetrisDuelDesktopCases(): void {
  test.describe('tetris two-player duel on desktop', () => {
    test('starts from the ready entry and steers both players with arrows, Space, WASD and Enter', async ({
      page,
    }) => {
      const consoleErrors = await prepareDuelPage(page);
      await openTetrisDuel(page, {
        seed: DUEL_SEED,
        p1Piece: 'T',
        p2Piece: 'T',
        p1Next: ['O'],
        p2Next: ['I'],
        ticks: 12,
      });
      await expectNoNetworkCalls(page, 'loading the tetris ready entry');
      await verifyNetworkProbe(page);

      expect(await readDuelState(page)).toBeNull();
      const opening = await enterDuel(page, 12);
      expect(opening.status).toBe('running');
      expect(opening.winner).toBeNull();
      expect(opening.player1.active?.type).toBe('T');
      expect(opening.player2.active?.type).toBe('T');
      expect(opening.player1.next).toBe('O');
      expect(opening.player2.next).toBe('I');
      const p1Start = opening.player1.active;
      const p2Start = opening.player2.active;
      if (!p1Start || !p2Start) {
        throw new Error('both players must have an opening piece');
      }

      // Player 1: arrows move and rotate only player 1.
      await page.keyboard.press('ArrowLeft');
      await expect
        .poll(async () => (await requireDuelState(page)).player1.active?.x)
        .toBe(p1Start.x - 1);
      const afterLeft = await requireDuelState(page);
      expect(afterLeft.player2.active).toEqual(p2Start);
      await page.keyboard.press('ArrowRight');
      await expect
        .poll(async () => (await requireDuelState(page)).player1.active?.x)
        .toBe(p1Start.x);
      await page.keyboard.press('ArrowUp');
      await expect
        .poll(async () => (await requireDuelState(page)).player1.active?.rotation)
        .toBe((p1Start.rotation + 1) % 4);
      expect((await requireDuelState(page)).player2.active).toEqual(p2Start);

      // Player 2: WASD moves and rotates only player 2.
      await page.keyboard.press('KeyA');
      await expect
        .poll(async () => (await requireDuelState(page)).player2.active?.x)
        .toBe(p2Start.x - 1);
      const afterA = await requireDuelState(page);
      expect(afterA.player1.active?.x).toBe(p1Start.x);
      await page.keyboard.press('KeyD');
      await expect
        .poll(async () => (await requireDuelState(page)).player2.active?.x)
        .toBe(p2Start.x);
      await page.keyboard.press('KeyW');
      await expect
        .poll(async () => (await requireDuelState(page)).player2.active?.rotation)
        .toBe((p2Start.rotation + 1) % 4);
      expect((await requireDuelState(page)).player1.active?.x).toBe(p1Start.x);

      // Space hard-drops player 1 onto the board and spawns its next piece.
      const beforeP1Drop = await requireDuelState(page);
      await page.keyboard.press('Space');
      await expect
        .poll(async () => (await requireDuelState(page)).player1.active?.type)
        .toBe('O');
      const afterP1Drop = await requireDuelState(page);
      expect(lockedDuelCells(afterP1Drop.player1)).toBe(4);
      expect(lockedDuelCells(beforeP1Drop.player1)).toBe(0);
      expect(afterP1Drop.player2.active).toEqual(beforeP1Drop.player2.active);
      expect(lockedDuelCells(afterP1Drop.player2)).toBe(0);

      // Enter hard-drops player 2 onto the board and spawns its next piece.
      await page.keyboard.press('Enter');
      await expect
        .poll(async () => (await requireDuelState(page)).player2.active?.type)
        .toBe('I');
      const afterP2Drop = await requireDuelState(page);
      expect(lockedDuelCells(afterP2Drop.player2)).toBe(4);
      expect(afterP2Drop.player1.active).toEqual(afterP1Drop.player1.active);
      expect(lockedDuelCells(afterP1Drop.player1)).toBe(4);
      expect(afterP2Drop.player1.board).toEqual(afterP1Drop.player1.board);

      await expectNoNetworkCalls(page, 'steering the two-player duel');
      expect(consoleErrors).toEqual([]);
    });

    test('clears two lines with the debug seam and sends a 9 solid, 1 hole garbage row', async ({
      page,
    }) => {
      const consoleErrors = await prepareDuelPage(page);
      await openTetrisDuel(page, {
        seed: DUEL_SEED,
        p1Board: twoLineGapBoard(),
        p2Board: emptyBoard(),
        p1Piece: 'O',
        p2Piece: 'T',
        p1Next: ['T'],
        p2Next: ['I'],
        ticks: 12,
      });
      await expectNoNetworkCalls(page, 'loading the tetris ready entry');
      await verifyNetworkProbe(page);

      const opening = await enterDuel(page, 12);
      expect(opening.status).toBe('running');
      expect(opening.player1.active?.type).toBe('O');
      expect(opening.player1.next).toBe('T');
      expect(opening.player2.active?.type).toBe('T');
      expect(opening.player2.next).toBe('I');
      expect(opening.player1.board.flat().filter((cell) => cell !== null)).toHaveLength(
        (TETRIS_WIDTH - 2) * 2,
      );
      expect(opening.player2.board.flat().every((cell) => cell === null)).toBe(true);
      expect(opening.player1.lines).toBe(0);
      expect(opening.player2.pendingGarbage).toBe(0);

      for (let step = 0; step < 4; step += 1) {
        await page.keyboard.press('ArrowRight');
      }
      await expect
        .poll(async () => (await requireDuelState(page)).player1.active?.x)
        .toBe(8);
      expect((await requireDuelState(page)).player2.active).toEqual(
        opening.player2.active,
      );

      await page.keyboard.press('Space');
      await expect
        .poll(async () => (await requireDuelState(page)).player1.lines)
        .toBe(2);
      const afterAttack = await requireDuelState(page);
      expect(afterAttack.player1.score).toBe(300);
      expect(afterAttack.player1.active?.type).toBe('T');
      expect(afterAttack.player1.board.flat().every((cell) => cell === null)).toBe(true);
      expect(afterAttack.player2.active).toEqual(opening.player2.active);
      const bottom = afterAttack.player2.board[TETRIS_HEIGHT - 1];
      expect(bottom?.filter((cell) => cell === GARBAGE_CELL)).toHaveLength(
        TETRIS_WIDTH - 1,
      );
      expect(bottom?.filter((cell) => cell === null)).toHaveLength(1);
      expect(bottom?.every((cell) => cell === GARBAGE_CELL || cell === null)).toBe(
        true,
      );
      expect(
        afterAttack.player2.board[TETRIS_HEIGHT - 2]?.every(
          (cell) => cell === null,
        ),
      ).toBe(true);
      await expect(page.getByTestId('duel-player1-score')).toHaveText('300');
      await expect(page.getByTestId('duel-player1-lines')).toHaveText('2');
      await expect(page.getByTestId('duel-player2-lines')).toHaveText('0');

      await expectNoNetworkCalls(page, 'the two-line garbage attack');
      expect(consoleErrors).toEqual([]);
    });

    test('settles as player 1, player 2 and a same-tick draw with the three result labels', async ({
      page,
    }) => {
      const consoleErrors = await prepareDuelPage(page);
      const cases: readonly {
        readonly label: string;
        readonly winner: 'player1' | 'player2' | 'draw';
        readonly options: OpenTetrisDuelOptions;
      }[] = [
        {
          label: '玩家 1 胜',
          winner: 'player1',
          options: { p2Board: fullBoard() },
        },
        {
          label: '玩家 2 胜',
          winner: 'player2',
          options: { p1Board: fullBoard() },
        },
        {
          // Both openings are blocked, so both boards lose in the same tick.
          label: '平局',
          winner: 'draw',
          options: { p1Board: fullBoard(), p2Board: fullBoard() },
        },
      ];

      for (const [index, item] of cases.entries()) {
        if (index > 0) {
          await page.goto('/#/');
          await expect(page.getByTestId('game-card-tetris')).toBeVisible();
        }
        await openTetrisDuel(page, { seed: DUEL_SEED, ...item.options });
        await enterDuel(page);
        await expect
          .poll(async () => (await requireDuelState(page)).status)
          .toBe('over');
        const final = await requireDuelState(page);
        expect(final.winner).toBe(item.winner);
        await expect(page.getByTestId('tetris-duel-result')).toBeVisible();
        await expect(page.getByTestId('tetris-duel-result')).toContainText(
          item.label,
        );
        await expect(page.getByTestId('tetris-duel-result-title')).toHaveText(
          item.label,
        );
        await expect(page.getByTestId('duel-play-again')).toBeVisible();
        await expect(page.getByTestId('duel-play-again')).toContainText(
          '再来一局',
        );
        await expect(page.getByTestId('duel-back-to-lobby')).toContainText(
          '返回大厅',
        );
      }

      await expectNoNetworkCalls(page, 'the three tetris duel settlements');
      expect(consoleErrors).toEqual([]);
    });

    test('keeps seeded storage byte-for-byte intact across a duel, replay and lobby return', async ({
      page,
    }) => {
      const consoleErrors = await prepareDuelPage(page);
      await page.goto('/#/');
      await expect(page.getByTestId('game-card-tetris')).toBeVisible();
      const seed = seededStorage();
      await writeLocalStorage(page, seed);

      await openTetrisDuel(page, {
        seed: DUEL_SEED,
        p2Board: tallStackBoard(),
        p1Piece: 'T',
        p2Piece: 'T',
        p1Next: ['I'],
        p2Next: ['O'],
        ticks: 0,
      });
      await expectNoNetworkCalls(page, 'loading tetris with seeded storage');
      await verifyNetworkProbe(page);

      // The seeded single-player round stays resumable and its prompt is
      // visible until the duel starts.
      await expect(page.getByTestId('run-resume')).toBeVisible();
      await expect(page.getByTestId('run-resume')).toHaveText('继续上一局');
      await expect(page.getByTestId('run-discard')).toHaveText('重新开始');
      await expect(page.getByTestId('tetris-duel-start')).toBeVisible();
      const beforeDuel = await snapshotLocalStorage(page);
      expect(beforeDuel).toEqual(seed);

      await enterDuel(page, 0);
      // The single-player resume prompt is hidden for the whole duel.
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('run-resume')).toBeHidden();
      await expect(page.getByTestId('run-discard')).toHaveCount(0);
      expect(await snapshotLocalStorage(page)).toEqual(beforeDuel);

      await page.keyboard.press('Enter');
      await expect
        .poll(async () => (await requireDuelState(page)).status)
        .toBe('over');
      const win = await requireDuelState(page);
      expect(win.winner).toBe('player1');
      await expect(page.getByTestId('tetris-duel-result')).toBeVisible();
      await expect(page.getByTestId('tetris-duel-result')).toContainText(
        '玩家 1 胜',
      );
      await expect(page.getByTestId('tetris-duel-result-title')).toHaveText(
        '玩家 1 胜',
      );
      await expect(page.getByTestId('run-resume')).toBeHidden();
      expect(await snapshotLocalStorage(page)).toEqual(beforeDuel);

      await page.getByTestId('duel-play-again').click();
      await expect
        .poll(async () => (await requireDuelState(page))?.status)
        .toBe('running');
      const restarted = await requireDuelState(page);
      expect(restarted.winner).toBeNull();
      expect(restarted.player1.alive).toBe(true);
      expect(restarted.player2.alive).toBe(true);
      await expect(page.getByTestId('tetris-duel-result')).toBeHidden();
      await expect(page.getByTestId('run-resume')).toBeHidden();
      expect(await snapshotLocalStorage(page)).toEqual(beforeDuel);

      await page.keyboard.press('Enter');
      await expect
        .poll(async () => (await requireDuelState(page)).status)
        .toBe('over');
      expect((await requireDuelState(page)).winner).toBe('player1');
      expect(await snapshotLocalStorage(page)).toEqual(beforeDuel);

      await page.getByTestId('duel-back-to-lobby').click();
      await expect(page.getByTestId('game-card-tetris')).toBeVisible();
      await expect(page).toHaveURL(/#\/$/);
      expect(await snapshotLocalStorage(page)).toEqual(beforeDuel);

      // Re-entering Tetris still offers the seeded single-player round.
      await openTetrisDuel(page, { seed: DUEL_SEED });
      await expect(page.getByTestId('run-resume')).toBeVisible();
      await expect(page.getByTestId('run-resume')).toHaveText('继续上一局');
      await expect(page.getByTestId('run-discard')).toBeVisible();
      await expect(page.getByTestId('tetris-duel-start')).toBeVisible();
      expect(await snapshotLocalStorage(page)).toEqual(beforeDuel);

      await expectNoNetworkCalls(page, 'the duel storage flow');
      expect(consoleErrors).toEqual([]);
    });
  });
}

/**
 * Phone cases shared by Chromium Pixel 7 and mobile-webkit: the desktop-only
 * duel entry must never be visible on a phone, the narrowest viewport must not
 * scroll sideways, and the single-player touch controls keep working.
 */
export function defineTetrisDuelMobileCases(): void {
  test.describe('tetris two-player duel on phones', () => {
    test('hides the duel entry and keeps 320x640 free of horizontal overflow', async ({
      page,
    }) => {
      const consoleErrors = trackPageErrors(page);
      await openTetris(page, { piece: 'T' });
      const entry = page.getByTestId('tetris-duel-start');
      await expect(entry).toBeHidden();
      expect(await readDuelState(page)).toBeNull();

      await page.setViewportSize({ width: 320, height: 640 });
      await expect(entry).toBeHidden();
      await expectNoHorizontalOverflow(page);

      // Single-player stays playable on the same phone page.
      const controls = page.getByTestId('touch-controls');
      await expect(controls).toBeVisible();
      await controls.scrollIntoViewIfNeeded();
      const startX = (await readState(page)).active?.x ?? 0;
      await controls.locator('[data-action="left"]').click();
      await expect.poll(() => readStatus(page)).toBe('running');
      await expect
        .poll(async () => (await readState(page)).active?.x)
        .toBe(startX - 1);
      await controls.locator('[data-action="rotate"]').click();
      expect((await readState(page)).active?.rotation).toBe(1);
      await controls.locator('[data-action="hardDrop"]').click();
      await expect
        .poll(async () => lockedCellCount(await readState(page)))
        .toBe(4);
      await expectNoHorizontalOverflow(page);
      expect(consoleErrors).toEqual([]);
    });
  });
}
