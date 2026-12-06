import type { Page } from '@playwright/test';
import type {
  ZhenShaDebugApiWithSettlement,
  ZhenShaDebugStateWithSettlement,
} from '../../src/games/zhen-sha/zhen-sha-view';
import { expect } from './fixtures';

export type { ZhenShaDebugApiWithSettlement, ZhenShaDebugStateWithSettlement };

/** Open Zhen Sha with the `?debug=1` seam and wait until the API is installed. */
export async function openDebugGame(page: Page): Promise<void> {
  await page.goto('/#/games/zhen-sha?debug=1');
  await expect(page.getByTestId('zhen-sha-game')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __playground?: ZhenShaDebugApiWithSettlement }).__playground?.gameId ?? null),
    )
    .toBe('zhen-sha');
}

/** Read the settlement-aware debug state, failing when the seam is missing. */
export async function readState(page: Page): Promise<ZhenShaDebugStateWithSettlement> {
  return page.evaluate(() => {
    const api = (window as unknown as { __playground?: ZhenShaDebugApiWithSettlement }).__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    return api.getState();
  });
}

/** Fixed input sequence: three perfect parries at ticks 180 / 360 / 540, then
 * charge + strike inside the break. Every tap lands exactly on its impact tick,
 * so the snapshot depends only on the tick schedule, never on frame pacing. */
export async function playFixedWin(page: Page): Promise<ZhenShaDebugStateWithSettlement> {
  return page.evaluate(() => {
    const api = (window as unknown as { __playground?: ZhenShaDebugApiWithSettlement }).__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    api.step(180);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.step(179);
    api.input('block');
    api.step(1);
    api.input('charge');
    api.step(1);
    api.input('strike');
    api.step(1);
    return api.getState();
  });
}

/** Fixed loss: never tap. The third unparried move ends the duel at tick 595. */
export async function playFixedLoss(page: Page): Promise<ZhenShaDebugStateWithSettlement> {
  return page.evaluate(() => {
    const api = (window as unknown as { __playground?: ZhenShaDebugApiWithSettlement }).__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    api.step(600);
    return api.getState();
  });
}

/**
 * Hit-test the settlement content instead of trusting bounding boxes: the fixed
 * layer used to live inside the stage's stacking context, so the sticky site
 * header painted over the top of the card even though every rect was inside the
 * viewport. Every sample must resolve to an element inside `[data-testid=
 * "settlement"]`, and at least one sample must sit in the header band so the
 * occlusion this check exists to catch cannot silently lose coverage.
 */
export async function expectSettlementNotOccluded(page: Page): Promise<void> {
  const occlusion = await page.evaluate(() => {
    const header = document.querySelector('.site-header') as HTMLElement;
    const ids = [
      'overlay-kicker',
      'overlay-title',
      'settlement-canvas',
      'settlement-perfects',
      'settlement-elapsed',
      'settlement-slashes',
      'settlement-boss',
      'overlay-restart',
      'overlay-save-seal',
      'overlay-lobby',
      'challenge-action',
      'challenge-button',
    ] as const;
    const samples = ids.flatMap((testId) => {
      const element = document.querySelector(`[data-testid="${testId}"]`) as HTMLElement;
      const rect = element.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      return [
        { testId, x, y: rect.top + 1 },
        { testId, x, y: rect.top + rect.height / 2 },
      ];
    });
    return {
      headerBottom: header.getBoundingClientRect().bottom,
      samples: samples.map(({ testId, x, y }) => {
        const hit = document.elementFromPoint(x, y) as HTMLElement | null;
        return {
          testId,
          x: Math.round(x),
          y: Math.round(y),
          hitTestId: hit?.dataset.testid ?? null,
          insideSettlement: Boolean(hit?.closest('[data-testid="settlement"]')),
          insideHeader: Boolean(hit?.closest('.site-header')),
        };
      }),
    };
  });

  // At least one sample must sit in the header band; otherwise this case could
  // silently stop covering the occlusion it is meant to catch.
  expect(
    occlusion.samples.filter((sample) => sample.y < occlusion.headerBottom).length,
    'samples must exercise the header band',
  ).toBeGreaterThan(0);
  for (const sample of occlusion.samples) {
    expect(
      sample.insideSettlement,
      `${sample.testId} at (${sample.x}, ${sample.y}) is covered by ` +
        `"${sample.hitTestId ?? 'unknown'}" instead of the settlement`,
    ).toBe(true);
    expect(
      sample.insideHeader,
      `${sample.testId} at (${sample.x}, ${sample.y}) is covered by the site header`,
    ).toBe(false);
  }
}
