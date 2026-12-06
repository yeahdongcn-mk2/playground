import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  challengeHref,
  decodeChallengeLink,
  encodeChallengeLink,
} from '../../src/share/challenge-link';
import {
  createSeededRng,
  SnakeEngine,
} from '../../src/games/snake/engine';

/*
 * Closed loop for a deterministic challenge link.
 *
 * Snake is the representative game: its start layout is fixed, its first fruit
 * comes from the round seed, and one wall crash settles the round. `FIXTURE_SEED`
 * is chosen so that the first fruit sits directly in front of the opening snake,
 * which means the challenge replay needs no steering at all — the same fixed
 * "start and wait" action produces the same score on every run.
 *
 * The first round is opened with `?debug=1&seed=<FIXTURE_SEED>` only to pin the
 * seed; the generated challenge link itself must carry no `debug` query, and the
 * page it opens must never install `window.__playground`.
 */

/** Seed whose first fruit is directly in front of the opening snake. */
const FIXTURE_SEED = 6;

/** The deterministic first fruit for {@link FIXTURE_SEED}. */
const FIRST_FRUIT = { x: 11, y: 10 } as const;

/** Score of the fixed loss used as the friend's target. */
const FRIEND_SCORE = 0;

/** Score the challenge replay must reach without any steering input. */
const REPLAY_SCORE = 10;

/**
 * Encode a valid challenge code for the fixture round, then damage it.
 *
 * Dropping the final base64url character leaves a string the codec cannot
 * decode, so the test proves the notice comes from a corrupt code rather than
 * from a missing or cross-game parameter.
 */
function damagedChallengeCode(): string {
  const valid = encodeChallengeLink({
    gameId: 'snake',
    seed: FIXTURE_SEED,
    config: { difficulty: 'normal' },
    card: {
      gameId: 'snake',
      gameTitle: '贪食蛇',
      result: 'lost',
      primaryNumber: FRIEND_SCORE,
      secondaryNumbers: [3, 150],
      timeLabel: '2026-12-06 12:00',
      accent: '#a3e635',
    },
  });
  return valid.slice(0, -1);
}

interface DebugSeam {
  readonly gameId?: string;
  readonly getState?: () => unknown;
}

/** Whether the page exposed the debug seam under `window.__playground`. */
function debugGameId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const api = (window as unknown as { __playground?: DebugSeam })
      .__playground;
    return api?.gameId ?? null;
  });
}

/** Open Snake with the fixed debug seed and wait until its overlay is ready. */
async function openSeededSnake(page: Page): Promise<void> {
  await page.goto(`/#/games/snake?debug=1&seed=${FIXTURE_SEED}`);
  await expect(page.getByTestId('snake-game')).toHaveAttribute(
    'data-status',
    'ready',
    { timeout: 20_000 },
  );
  await expect(
    page.locator('[data-testid="snake-board"] canvas'),
  ).toBeVisible();
}

/**
 * Finish the pinned round as a zero-score loss.
 *
 * Pressing an allowed direction while the snake is still ready starts the run
 * facing that way. Turning up on the first tick drives straight into the top
 * wall before the snake can reach the fruit, so the settled card is always 0.
 */
async function playFixedLoss(page: Page): Promise<void> {
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('snake-game')).toHaveAttribute(
    'data-status',
    'gameover',
    { timeout: 15_000 },
  );
  await expect(page.getByTestId('overlay-score')).toContainText(
    `本局 ${FRIEND_SCORE} 分`,
  );
}

/** Read the challenge link out of the settlement action. */
async function readChallengeLink(page: Page): Promise<string> {
  const status = page.getByTestId('challenge-settlement-status');
  await expect(status).toHaveText(
    /挑战链接已复制|剪贴板不可用，已为你选中挑战链接，请手动复制/,
  );

  const linkInput = page.getByTestId('challenge-link-input');
  const link = await linkInput.inputValue();

  // The clipboard path is the primary action; when it announced success the
  // same absolute link must be on the clipboard. Otherwise the fallback field
  // is the visible manual-copy path.
  if ((await status.textContent()) === '挑战链接已复制') {
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(link);
  } else {
    await expect(linkInput).toBeVisible();
  }

  return link;
}

/** Assert a clicked challenge link is exactly the canonical absolute link. */
function expectCanonicalChallengeLink(
  link: string,
  pageUrl: string,
): string {
  const pageUrlObject = new URL(pageUrl);
  const linkObject = new URL(link);

  expect(linkObject.origin, 'challenge links are absolute').toBe(
    pageUrlObject.origin,
  );
  expect(linkObject.search, 'the copied link drops the round debug query').toBe(
    '',
  );

  const hash = linkObject.hash;
  expect(hash).toMatch(/^#\/games\/snake\?challenge=/);
  expect(hash).not.toContain('debug');
  const code = hash.slice(hash.indexOf('challenge=') + 'challenge='.length);
  expect(hash).toBe(challengeHref('snake', code));

  const decoded = decodeChallengeLink(code);
  if (!decoded.ok) {
    throw new Error(
      `the copied challenge code must decode: ${decoded.code} ${decoded.message}`,
    );
  }
  expect(decoded.gameId).toBe('snake');
  expect(decoded.seed).toBe(FIXTURE_SEED);
  expect(decoded.config).toEqual({ difficulty: 'normal' });
  expect(decoded.card.primaryNumber).toBe(FRIEND_SCORE);
  return code;
}

test.describe('challenge closed loop', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('a settled round hands over a link that replays the seed and wins the comparison', async ({
    page,
  }) => {
    test.setTimeout(120_000);

    // Guard the fixture itself: if an engine change moves the first fruit, the
    // replay script below would no longer eat it without steering.
    const fixtureEngine = new SnakeEngine({
      rng: createSeededRng(FIXTURE_SEED),
    });
    expect(
      fixtureEngine.state.food,
      'FIXTURE_SEED must keep the first fruit directly in front of the snake',
    ).toEqual(FIRST_FRUIT);

    // 1. Play a deterministic round to a fixed loss and open its settlement.
    await openSeededSnake(page);
    await playFixedLoss(page);

    const challengeRow = page
      .getByTestId('overlay-actions')
      .getByTestId('challenge-action');
    await expect(challengeRow).toBeVisible();
    const challengeButton = page.getByTestId('challenge-button');
    await expect(challengeButton).toBeVisible();
    await expect(challengeButton).toHaveText('发起挑战');

    // 2. Click it and take the absolute link from the clipboard / fallback field.
    await challengeButton.click();
    const link = await readChallengeLink(page);
    expectCanonicalChallengeLink(link, page.url());

    // 3. Open the link in a fresh page. It must not expose the debug seam.
    const friendPage = await page.context().newPage();
    const friendPageErrors: string[] = [];
    friendPage.on('pageerror', (error) => {
      friendPageErrors.push(error.message);
    });

    try {
      await friendPage.goto(link);
      await expect(friendPage.getByTestId('snake-game')).toHaveAttribute(
        'data-status',
        'ready',
        { timeout: 20_000 },
      );
      expect(
        await debugGameId(friendPage),
        'a copied challenge link must not expose window.__playground',
      ).toBeNull();

      // 4. Replay with a fixed action: start and wait. The seeded fruit is
      //    directly ahead, so the snake eats it, then crashes into the wall.
      await friendPage
        .getByTestId('overlay')
        .getByRole('button', { name: '开始游戏' })
        .click();
      await expect(friendPage.getByTestId('score')).toHaveText(
        String(REPLAY_SCORE),
        { timeout: 10_000 },
      );
      await expect(friendPage.getByTestId('snake-game')).toHaveAttribute(
        'data-status',
        'gameover',
        { timeout: 15_000 },
      );
      expect(
        await debugGameId(friendPage),
        'finishing a challenge round must not expose the debug seam',
      ).toBeNull();

      // 5. The comparison block is the accessible "you / friend / win" result.
      const compare = friendPage.getByTestId('challenge-compare-view');
      await expect(compare).toBeVisible();
      await expect(compare).toHaveAttribute('role', 'status');
      await expect(compare).toHaveAttribute('data-outcome', 'win');
      await expect(compare).toContainText('你');
      await expect(compare).toContainText('朋友');
      await expect(
        friendPage.getByTestId('challenge-compare-outcome'),
      ).toHaveText('胜');
      await expect(
        friendPage.getByTestId('challenge-compare-yours-primary'),
      ).toHaveText(String(REPLAY_SCORE));
      await expect(
        friendPage.getByTestId('challenge-compare-target-primary'),
      ).toHaveText(String(FRIEND_SCORE));
      await expect(
        friendPage.getByTestId('overlay-actions').getByTestId('challenge-action'),
      ).toBeVisible();

      // 6. The minimum viewport must keep the settled result free of sideways
      //    scrolling, with the comparison still readable.
      await friendPage.setViewportSize({ width: 320, height: 640 });
      await expect(compare).toBeVisible();
      const overflow = await friendPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.innerWidth).toBe(320);
      expect(
        overflow.scrollWidth,
        'the 320×640 settlement must not scroll horizontally',
      ).toBeLessThanOrEqual(overflow.clientWidth);

      expect(friendPageErrors, 'the challenge page must not throw').toEqual([]);
    } finally {
      await friendPage.close();
    }
  });

  test('a corrupt code explains the fallback and still opens a normal round', async ({
    page,
  }) => {
    test.setTimeout(90_000);

    const corruptCode = damagedChallengeCode();
    expect(
      decodeChallengeLink(corruptCode).ok,
      'the damaged code must be unusable',
    ).toBe(false);

    await page.goto(`/#/games/snake?challenge=${corruptCode}`);

    const notice = page.getByTestId('challenge-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('挑战链接不可用');
    await expect(notice).toContainText('挑战码已损坏');
    await expect(notice).toContainText('已按普通随机开局');

    // The game still mounts through its ordinary opening and reads no debug
    // seam, so a corrupted link cannot silently turn into a challenge round.
    await expect(page.getByTestId('snake-game')).toHaveAttribute(
      'data-status',
      'ready',
      { timeout: 20_000 },
    );
    expect(await debugGameId(page)).toBeNull();
    await expect(page.getByTestId('challenge-compare')).toHaveCount(0);

    await page
      .getByTestId('overlay')
      .getByRole('button', { name: '开始游戏' })
      .click();
    await expect(page.getByTestId('snake-game')).toHaveAttribute(
      'data-status',
      'running',
    );
  });
});
