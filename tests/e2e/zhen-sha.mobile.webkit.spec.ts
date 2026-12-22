import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { defineZhenShaKeyboardCases } from './zhen-sha-keyboard-cases';
import { defineZhenShaResumeCases } from './zhen-sha-resume-cases';
import { defineZhenShaSettlementAchievementCases } from './settlement-achievement-cases';
import {
  expectSettlementNotOccluded,
  openDebugGame,
  playFixedWin,
} from './zhen-sha-helpers';

test.use({ viewport: { width: 375, height: 667 } });

/**
 * Count `URL.revokeObjectURL` calls before the app boots. The save flow must
 * release the blob URL it creates; if WebKit only reads the blob after the
 * download starts, an early revoke cancels the download instead.
 */
async function installRevokeProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe = window as unknown as { __revokedObjectUrls?: number };
    probe.__revokedObjectUrls = 0;
    const nativeRevoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url: string): void => {
      probe.__revokedObjectUrls = (probe.__revokedObjectUrls ?? 0) + 1;
      nativeRevoke(url);
    };
  });
}

async function revokedObjectUrlCount(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __revokedObjectUrls?: number }).__revokedObjectUrls ?? 0,
  );
}

/**
 * Non-Chromium coverage for the settlement screen (issue #468 t1). The spec is
 * collected by the existing `mobile-webkit` project via `*.webkit.spec.ts`; it
 * runs the same fixed input sequence as `zhen-sha.spec.ts` at the iPhone SE
 * (3rd gen) viewport, so WebKit proves the result is readable, fits the first
 * screen and can save the battle seal.
 */
test('shows the settlement above the sticky header after a fixed win', async ({
  page,
  browserName,
}) => {
  expect(browserName).toBe('webkit');
  await openDebugGame(page);
  const state = await playFixedWin(page);

  expect(state.status).toBe('won');
  expect(state.perfects).toBe(3);
  await expect(page.getByTestId('overlay')).toBeVisible();
  await expect(page.getByTestId('settlement')).toBeVisible();
  await expect(page.getByTestId('overlay-title')).toHaveText('一棍定魂');
  await expect(page.getByTestId('settlement-canvas')).toBeVisible();

  // Hit-test every readout and action instead of only comparing rects: the
  // sticky site header used to paint over the top of the card even though the
  // whole settlement was inside the viewport.
  await expectSettlementNotOccluded(page);
});

test('keeps the settlement card and all actions inside the 375x667 first screen', async ({
  page,
}) => {
  await openDebugGame(page);
  await playFixedWin(page);

  const metrics = await page.evaluate(() => {
    const box = (selector: string) => {
      const element = document.querySelector(selector) as HTMLElement;
      const rect = element.getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
      };
    };
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      card: box('[data-testid="settlement"]'),
      restart: box('[data-testid="overlay-restart"]'),
      save: box('[data-testid="overlay-save-seal"]'),
      lobby: box('[data-testid="overlay-lobby"]'),
      challenge: box('[data-testid="challenge-action"]'),
      challengeButton: box('[data-testid="challenge-button"]'),
    };
  });

  expect(metrics.viewport).toEqual({ width: 375, height: 667 });
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);

  // The result must be operable without scrolling: assert the geometry of the
  // card and every action, including the challenge row, not just that they are
  // technically visible.
  for (const [label, rect] of [
    ['settlement card', metrics.card],
    ['restart action', metrics.restart],
    ['save action', metrics.save],
    ['lobby action', metrics.lobby],
    ['challenge action', metrics.challenge],
    ['challenge button', metrics.challengeButton],
  ] as const) {
    expect(rect.top, `${label} starts inside the 375x667 first screen`).toBeGreaterThanOrEqual(0);
    expect(rect.bottom, `${label} ends inside the 375x667 first screen`).toBeLessThanOrEqual(
      metrics.viewport.height,
    );
    expect(rect.left, `${label} starts inside the 375x667 first screen`).toBeGreaterThanOrEqual(0);
    expect(rect.right, `${label} ends inside the 375x667 first screen`).toBeLessThanOrEqual(
      metrics.viewport.width,
    );
  }

  for (const [label, rect] of [
    ['restart action', metrics.restart],
    ['save action', metrics.save],
    ['lobby action', metrics.lobby],
    ['challenge button', metrics.challengeButton],
  ] as const) {
    expect(rect.width, `${label} keeps a 44px touch target`).toBeGreaterThanOrEqual(44);
    expect(rect.height, `${label} keeps a 44px touch target`).toBeGreaterThanOrEqual(44);
  }

  for (const testId of [
    'settlement-perfects',
    'settlement-elapsed',
    'settlement-slashes',
    'settlement-boss',
    'overlay-restart',
    'overlay-save-seal',
    'overlay-lobby',
    'challenge-action',
    'challenge-button',
  ]) {
    await expect(page.getByTestId(testId)).toBeVisible();
  }
});

test.describe('touch save', () => {
  test.use({ hasTouch: true });

  test('taps 保存战绩符 to download a non-empty 1080x1440 PNG and releases the object URL', async ({
    page,
    browserName,
  }) => {
    expect(browserName).toBe('webkit');
    await installRevokeProbe(page);
    await openDebugGame(page);
    await playFixedWin(page);
    await expect(page.getByTestId('overlay-save-seal')).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('overlay-save-seal').tap();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toMatch(/^zhen-sha-seal-\d+\.png$/);
    expect(await download.failure()).toBeNull();
    const downloadPath = await download.path();
    if (downloadPath === null) {
      throw new Error('the download has no local path');
    }

    const png = readFileSync(downloadPath);
    expect(png.byteLength).toBeGreaterThan(0);
    // PNG signature followed by the IHDR chunk width/height, big-endian.
    expect([...png.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
    expect(png.readUInt32BE(16)).toBe(1080);
    expect(png.readUInt32BE(20)).toBe(1440);

    // The object URL must still be released, so WebKit does not leak it; the
    // release-after-export contract is covered by settlement.test.ts.
    await expect
      .poll(() => revokedObjectUrlCount(page), {
        message: 'the download object URL should be revoked after saving',
      })
      .toBeGreaterThanOrEqual(1);
  });
});

// The settlement achievement feedback runs on all three browser entries.
defineZhenShaSettlementAchievementCases();
// The resume-save cases run on all three browser entries too.
defineZhenShaResumeCases();
// The shared keyboard closed loop runs on all three browser entries.
defineZhenShaKeyboardCases();
