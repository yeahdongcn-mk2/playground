import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { DEFAULT_MINESWEEPER_CONFIG } from '../../src/games/minesweeper/engine';
import {
  CHALLENGE_GAME_IDS,
  challengeHref,
  encodeChallengeLink,
  type ChallengeGameId,
  type ChallengeLinkPayload,
} from '../../src/share/challenge-link';

/*
 * One `?challenge=` link per challenge-enabled game. The wire format is owned
 * by the share codec, so the spec encodes the same payload production links
 * carry instead of hard-coding base64.
 */
const TIME_LABEL = '2026-12-06 12:00';

/**
 * The minesweeper challenge carries a board that deliberately differs from the
 * classic 9x9 / 10 beginner default. A dropped `start` would silently fall back
 * to that default, so asserting the snapshot's `rows` / `cols` / `mineCount`
 * against these values catches the regression that two equal fallbacks hide.
 */
const MINESWEEPER_BOARD = {
  rows: 10,
  cols: 12,
  mines: 20,
  firstClickSafe: true,
} as const;

const CHALLENGES: Readonly<Record<ChallengeGameId, ChallengeLinkPayload>> = {
  snake: {
    gameId: 'snake',
    seed: 0x1234abcd,
    config: { difficulty: 'normal' },
    card: {
      gameId: 'snake',
      gameTitle: '贪食蛇',
      result: 'won',
      primaryNumber: 120,
      secondaryNumbers: [4, 132],
      timeLabel: TIME_LABEL,
      accent: '#a3e635',
    },
  },
  tetris: {
    gameId: 'tetris',
    seed: 0x0badf00d,
    config: { difficulty: 'hard' },
    card: {
      gameId: 'tetris',
      gameTitle: '俄罗斯方块',
      result: 'lost',
      primaryNumber: 2400,
      secondaryNumbers: [12, 2],
      timeLabel: TIME_LABEL,
      accent: '#c084fc',
    },
  },
  '2048': {
    gameId: '2048',
    seed: 0x0000c0de,
    config: { difficulty: 'easy' },
    card: {
      gameId: '2048',
      gameTitle: '2048',
      result: 'won',
      primaryNumber: 12345,
      secondaryNumbers: [2048, 5],
      timeLabel: TIME_LABEL,
      accent: '#fbbf24',
    },
  },
  breakout: {
    gameId: 'breakout',
    seed: 0xdeadbeef,
    config: { difficulty: 'normal' },
    card: {
      gameId: 'breakout',
      gameTitle: '打砖块',
      result: 'lost',
      primaryNumber: 1250,
      secondaryNumbers: [3, 2],
      timeLabel: TIME_LABEL,
      accent: '#22d3ee',
    },
  },
  minesweeper: {
    gameId: 'minesweeper',
    seed: 0x5eed5eed,
    config: {
      board: MINESWEEPER_BOARD,
    },
    card: {
      gameId: 'minesweeper',
      gameTitle: '扫雷',
      result: 'won',
      primaryNumber: 42.5,
      secondaryNumbers: [
        MINESWEEPER_BOARD.mines,
        MINESWEEPER_BOARD.rows * MINESWEEPER_BOARD.cols,
        0,
      ],
      timeLabel: TIME_LABEL,
      accent: '#f472b6',
    },
  },
  'zhen-sha': {
    gameId: 'zhen-sha',
    seed: 0x7f7f7f7f,
    config: { difficulty: 'hard' },
    card: {
      gameId: 'zhen-sha',
      gameTitle: '镇煞',
      result: 'ended',
      primaryNumber: 7,
      secondaryNumbers: [42, 0.5, 3],
      timeLabel: TIME_LABEL,
      accent: '#f6c453',
    },
  },
};

/** The fixed deterministic steps requested through each game's debug seam. */
const SNAKE_TICKS = 5;
const BREAKOUT_STEPS = 120;
const ZHEN_SHA_STEPS = 30;

/**
 * Whether the debug seam is installed after the opening mount. The five
 * ready-state games wait for the player; Zhen Sha starts playing immediately.
 */
const OPENING_STATUS: Readonly<Record<ChallengeGameId, string>> = {
  snake: 'ready',
  tetris: 'ready',
  '2048': 'ready',
  breakout: 'ready',
  minesweeper: 'ready',
  'zhen-sha': 'playing',
};

/** The status a normal (no `debug=1`) challenge opening reaches once started. */
const RUNNING_STATUS: Readonly<Record<ChallengeGameId, string>> = {
  snake: 'running',
  tetris: 'running',
  '2048': 'playing',
  breakout: 'running',
  minesweeper: 'playing',
  'zhen-sha': 'playing',
};

/**
 * Extra query appended to the challenge link. Snake and Breakout own URL
 * step seams (`ticks` / `steps`); Zhen Sha exposes `step(n)` on the seam; the
 * other three are advanced by a fixed synchronous input sequence.
 */
const DEBUG_QUERY: Readonly<Record<ChallengeGameId, string>> = {
  snake: `debug=1&ticks=${SNAKE_TICKS}`,
  tetris: 'debug=1',
  '2048': 'debug=1',
  breakout: `debug=1&steps=${BREAKOUT_STEPS}`,
  minesweeper: 'debug=1',
  'zhen-sha': 'debug=1',
};

/** Build the hash a real challenge link uses, plus the requested debug query. */
function challengeRoute(gameId: ChallengeGameId, query: string): string {
  const href = challengeHref(gameId, encodeChallengeLink(CHALLENGES[gameId]));
  return query === '' ? `/${href}` : `/${href}&${query}`;
}

interface DebugSeam {
  readonly gameId?: string;
  readonly getState?: () => unknown;
  readonly step?: (ticks: number) => void;
}

/** Navigate to a challenge link and wait until the game has mounted. */
async function openChallenge(
  page: Page,
  gameId: ChallengeGameId,
  query: string,
): Promise<void> {
  await page.goto(challengeRoute(gameId, query));
  const root = page.getByTestId(`${gameId}-game`);
  await expect(root).toBeVisible();
  await expect(root).toHaveAttribute('data-status', OPENING_STATUS[gameId], {
    timeout: 20_000,
  });
}

/** Wait until the mounted game has installed its `window.__playground` seam. */
async function waitForDebugSeam(
  page: Page,
  gameId: ChallengeGameId,
): Promise<void> {
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const api = (window as unknown as { __playground?: DebugSeam })
          .__playground;
        return api?.gameId ?? null;
      }),
    )
    .toBe(gameId);
}

/** Read the current game snapshot through the debug seam. */
function readState(page: Page): Promise<unknown> {
  return page.evaluate(() => {
    const api = (window as unknown as { __playground?: DebugSeam })
      .__playground;
    if (!api?.getState) {
      throw new Error('window.__playground is not available');
    }
    return api.getState();
  });
}

/**
 * Start the round and click the overlay's primary button. The same control is
 * used by the normal entry, so the challenge run goes through the real opening.
 */
async function startFromOverlay(
  page: Page,
  gameId: ChallengeGameId,
): Promise<void> {
  await page
    .getByTestId('overlay')
    .getByRole('button', { name: '开始游戏' })
    .click();
  await expect(page.getByTestId(`${gameId}-game`)).toHaveAttribute(
    'data-status',
    RUNNING_STATUS[gameId],
  );
}

/**
 * Advance one game by a fixed amount, then read its snapshot. Snake, Breakout
 * and Zhen Sha use their existing step seams; the remaining games dispatch a
 * fixed synchronous input sequence inside one evaluate so no animation frame
 * can interleave between the inputs and the read.
 */
async function advanceAndRead(
  page: Page,
  gameId: ChallengeGameId,
): Promise<unknown> {
  switch (gameId) {
    case 'snake': {
      await startFromOverlay(page, gameId);
      await expect(page.getByTestId('snake-game')).toHaveAttribute(
        'data-debug-ticks',
        String(SNAKE_TICKS),
      );
      return readState(page);
    }
    case 'breakout': {
      await startFromOverlay(page, gameId);
      await expect(page.getByTestId('breakout-game')).toHaveAttribute(
        'data-debug-steps',
        String(BREAKOUT_STEPS),
      );
      return readState(page);
    }
    case 'zhen-sha':
      return page.evaluate((ticks) => {
        const api = (window as unknown as { __playground?: DebugSeam })
          .__playground;
        const step = api?.step;
        const getState = api?.getState;
        if (!step || !getState) {
          throw new Error('the Zhen Sha debug seam is not available');
        }
        step(ticks);
        return getState();
      }, ZHEN_SHA_STEPS);
    case 'tetris':
      return page.evaluate(() => {
        const api = (window as unknown as { __playground?: DebugSeam })
          .__playground;
        const getState = api?.getState;
        if (!getState) {
          throw new Error('the Tetris debug seam is not available');
        }
        const fireKey = (code: string): void => {
          window.dispatchEvent(
            new KeyboardEvent('keydown', {
              code,
              bubbles: true,
              cancelable: true,
            }),
          );
        };
        // Starting through the overlay and then hard-dropping the first piece
        // is one synchronous task, so no gravity frame can run in between.
        document
          .querySelector<HTMLButtonElement>(
            '[data-testid="overlay"] [data-action="primary"]',
          )
          ?.click();
        fireKey('Space');
        return getState();
      });
    case '2048':
      return page.evaluate(() => {
        const api = (window as unknown as { __playground?: DebugSeam })
          .__playground;
        const getState = api?.getState;
        if (!getState) {
          throw new Error('the 2048 debug seam is not available');
        }
        const fireKey = (code: string): void => {
          window.dispatchEvent(
            new KeyboardEvent('keydown', {
              code,
              bubbles: true,
              cancelable: true,
            }),
          );
        };
        // The first direction starts the run; every move and spawned tile is
        // applied synchronously by the DOM keydown handler.
        fireKey('ArrowLeft');
        fireKey('ArrowUp');
        fireKey('ArrowRight');
        fireKey('ArrowDown');
        return getState();
      });
    case 'minesweeper':
      return page.evaluate(() => {
        const api = (window as unknown as { __playground?: DebugSeam })
          .__playground;
        const getState = api?.getState;
        if (!getState) {
          throw new Error('the Minesweeper debug seam is not available');
        }
        const reveal = (row: number, col: number): void => {
          document
            .querySelector<HTMLButtonElement>(
              `[data-testid="cell-${row}-${col}"]`,
            )
            ?.click();
        };
        // The challenge board is a first-click-safe 10x12 board, and both
        // pages plant the same seeded mine layout, so these four reveals are
        // deterministic.
        reveal(0, 0);
        reveal(0, 1);
        reveal(1, 0);
        reveal(2, 2);
        return getState();
      });
    default: {
      throw new Error(`no debug advance for ${String(gameId)}`);
    }
  }
}

/** Start a normal (no `debug=1`) challenge opening and wait for it to run. */
async function startNormalOpening(
  page: Page,
  gameId: ChallengeGameId,
): Promise<void> {
  switch (gameId) {
    case 'minesweeper':
      await page.getByTestId('cell-0-0').click();
      break;
    case 'zhen-sha':
      // Zhen Sha starts its duel immediately when it mounts.
      break;
    default:
      await page
        .getByTestId('overlay')
        .getByRole('button', { name: '开始游戏' })
        .click();
      break;
  }

  await expect(page.getByTestId(`${gameId}-game`)).toHaveAttribute(
    'data-status',
    RUNNING_STATUS[gameId],
  );
}

/** Count the locked cells in a board-style snapshot (Tetris result guard). */
function lockedCellCount(state: unknown): number {
  const board = (state as { board?: unknown }).board;
  if (!Array.isArray(board)) {
    return 0;
  }
  let count = 0;
  for (const row of board) {
    if (!Array.isArray(row)) {
      continue;
    }
    for (const cell of row) {
      if (cell !== null && cell !== undefined) {
        count += 1;
      }
    }
  }
  return count;
}

/**
 * Assert the snapshot proves the challenge's `start` argument reached the game.
 *
 * Two equal fallbacks would still compare equal, so the deep equality alone
 * cannot catch a dropped `start` for a game whose fallback is deterministic.
 * This pins the three games with deterministic fallbacks to a value only the
 * challenge start can produce: the custom board for Minesweeper, the replay
 * seed for Zhen Sha and the opening seed for 2048.
 */
function expectChallengeStart(gameId: ChallengeGameId, state: unknown): void {
  switch (gameId) {
    case 'minesweeper':
      // A default board here would make the assertions below pass even after
      // a dropped `start`, so keep the fixture provably non-default.
      expect(
        MINESWEEPER_BOARD,
        'the fixture board must stay different from the minesweeper default',
      ).not.toEqual(DEFAULT_MINESWEEPER_CONFIG);
      expect(
        state,
        'the board must come from the challenge start, not the default board',
      ).toMatchObject({
        rows: MINESWEEPER_BOARD.rows,
        cols: MINESWEEPER_BOARD.cols,
        mineCount: MINESWEEPER_BOARD.mines,
      });
      break;
    case 'zhen-sha':
      expect(
        (state as { seed?: unknown }).seed,
        'the replay seed must come from the challenge start, not the debug fallback',
      ).toBe(CHALLENGES[gameId].seed);
      break;
    case 'snake':
    case 'tetris':
    case 'breakout':
      // Their ordinary opening falls back to a per-mount random source, so a
      // dropped `start` already makes the two snapshots differ.
      break;
    case '2048':
      // The debug snapshot exposes the seed that opened the round, so a
      // dropped `start` falls back to the debug default 1 instead of the
      // challenge seed.
      expect(
        (state as { seed?: unknown }).seed,
        'the opening seed must come from the challenge start, not the debug fallback',
      ).toBe(CHALLENGES[gameId].seed);
      break;
    default: {
      // A new challenge game must decide how its start is pinned instead of
      // silently inheriting an unasserted snapshot.
      const unhandled: never = gameId;
      throw new Error(`no challenge-start assertion for ${String(unhandled)}`);
    }
  }
}

test.describe('challenge link deterministic round', () => {
  for (const gameId of CHALLENGE_GAME_IDS) {
    test(`${gameId}: two fresh pages reach the same state after fixed steps`, async ({
      page,
    }) => {
      test.setTimeout(120_000);

      const secondPage = await page.context().newPage();
      const secondPageErrors: string[] = [];
      secondPage.on('pageerror', (error) => {
        secondPageErrors.push(error.message);
      });

      try {
        await openChallenge(page, gameId, DEBUG_QUERY[gameId]);
        await waitForDebugSeam(page, gameId);
        const firstOpening = await readState(page);
        const first = await advanceAndRead(page, gameId);
        expect(first, 'the fixed steps must change the snapshot').not.toEqual(
          firstOpening,
        );
        expectChallengeStart(gameId, first);
        if (gameId === 'tetris') {
          expect(
            lockedCellCount(first),
            'the hard drop must lock the first piece',
          ).toBeGreaterThan(0);
        }

        await openChallenge(secondPage, gameId, DEBUG_QUERY[gameId]);
        await waitForDebugSeam(secondPage, gameId);
        const second = await advanceAndRead(secondPage, gameId);
        expectChallengeStart(gameId, second);

        expect(second, 'both pages must reach the same snapshot').toEqual(first);
        expect(secondPageErrors, 'the second page must not throw').toEqual([]);
      } finally {
        await secondPage.close();
      }
    });
  }
});

test.describe('challenge link normal entry', () => {
  for (const gameId of CHALLENGE_GAME_IDS) {
    test(`${gameId}: no debug seam is exposed and the round can start`, async ({
      page,
    }) => {
      test.setTimeout(90_000);

      await openChallenge(page, gameId, '');

      expect(
        await page.evaluate(() => {
          const api = (window as unknown as { __playground?: DebugSeam })
            .__playground;
          return api?.gameId ?? null;
        }),
        'the normal entry must not install window.__playground',
      ).toBeNull();

      await startNormalOpening(page, gameId);

      expect(
        await page.evaluate(() => {
          const api = (window as unknown as { __playground?: DebugSeam })
            .__playground;
          return api?.gameId ?? null;
        }),
        'starting the round must not install window.__playground',
      ).toBeNull();
    });
  }
});
