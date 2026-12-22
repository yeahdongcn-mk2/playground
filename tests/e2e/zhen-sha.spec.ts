import { readFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { defineZhenShaKeyboardCases } from './zhen-sha-keyboard-cases';
import { defineZhenShaResumeCases } from './zhen-sha-resume-cases';
import { defineZhenShaSettlementAchievementCases } from './settlement-achievement-cases';
import {
  expectSettlementNotOccluded,
  openDebugGame,
  playFixedLoss,
  playFixedWin,
  readState,
  type ZhenShaDebugApiWithSettlement,
} from './zhen-sha-helpers';

test.use({ viewport: { width: 320, height: 640 } });

/**
 * Count every window.fetch / XMLHttpRequest call. Installed before navigation so
 * the save flow can prove it never touches the network, even while offline.
 */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe = window as unknown as { __networkCalls?: number };
    probe.__networkCalls = 0;

    const fetchImpl = (window as unknown as { fetch?: (...args: unknown[]) => Promise<unknown> })
      .fetch;
    if (typeof fetchImpl === 'function') {
      (window as unknown as { fetch: (...args: unknown[]) => Promise<unknown> }).fetch = (
        ...args: unknown[]
      ) => {
        probe.__networkCalls = (probe.__networkCalls ?? 0) + 1;
        return fetchImpl(...args);
      };
    }

    const xhr = XMLHttpRequest.prototype as unknown as {
      open: (...args: unknown[]) => void;
    };
    const originalOpen = xhr.open;
    xhr.open = function (this: XMLHttpRequest, ...args: unknown[]): void {
      probe.__networkCalls = (probe.__networkCalls ?? 0) + 1;
      originalOpen.apply(this, args);
    };
  });
}

const WIN_EVENT_STEPS = [180, 360, 540, 540, 542, 542] as const;

/**
 * 320x640 is the documented minimum viewport. The stage may extend past the
 * fold, but the three gesture hints are the onboarding copy and must be read
 * without scrolling (issue #250 t2 review).
 */
test('shows the three gesture hints inside the 320x640 first screen', async ({ page }) => {
  await page.goto('/#/games/zhen-sha');

  const hints = page.getByTestId('gesture-hints');
  await expect(hints).toBeVisible();
  await expect(hints.locator('li')).toHaveCount(3);

  const hintsBox = await hints.boundingBox();
  expect(hintsBox).not.toBeNull();
  expect(hintsBox!.y).toBeGreaterThanOrEqual(0);
  expect(hintsBox!.y + hintsBox!.height).toBeLessThanOrEqual(640);

  // On phones the hints lead the stage so they are not pushed below the fold by
  // the tall play area.
  const stageBox = await page.getByTestId('zhen-sha-stage').boundingBox();
  expect(stageBox).not.toBeNull();
  expect(stageBox!.y).toBeGreaterThanOrEqual(hintsBox!.y + hintsBox!.height);
});

test('settles a fixed win into the battle seal and restarts from boss 1 phase 1', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openDebugGame(page);

  const state = await playFixedWin(page);
  expect(state.status).toBe('won');
  expect(state.perfects).toBe(3);
  expect(state.score).toBe(1900);
  expect(state.hits).toBe(0);
  expect(state.elapsedMs).toBeCloseTo(4525, 6);
  expect(state.boss).toEqual({ name: '黑煞', phase: 1, guard: 'broken' });

  const settlement = state.settlement;
  expect(settlement).not.toBeNull();
  if (settlement === null) {
    return;
  }
  expect(settlement.perfects).toBe(3);
  expect(settlement.elapsedMs).toBeCloseTo(4525, 6);
  expect(settlement.boss).toEqual({ name: '黑煞', phase: 1 });
  expect(settlement.slashes.map((slash) => slash.step)).toEqual([...WIN_EVENT_STEPS]);

  const overlay = page.getByTestId('overlay');
  await expect(overlay).toBeVisible();
  await expect(page.getByTestId('settlement')).toBeVisible();
  await expect(page.getByTestId('settlement-perfects')).toHaveText('3');
  await expect(page.getByTestId('settlement-elapsed')).toHaveText('4.5s');
  await expect(page.getByTestId('settlement-slashes')).toHaveText('6 道');
  await expect(page.getByTestId('settlement-boss')).toHaveText('黑煞 · 第 1 阶段');
  await expect(page.getByTestId('overlay-title')).toHaveText('一棍定魂');
  await expect(page.getByTestId('settlement-canvas')).toHaveAttribute('data-stamps', '1');

  // Later renders keep the very same settlement object and stamp count.
  const stable = await page.evaluate(() => {
    const api = (window as unknown as { __playground?: ZhenShaDebugApiWithSettlement }).__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    const first = api.getState().settlement;
    api.step(20);
    const second = api.getState().settlement;
    const canvas = document.querySelector(
      '[data-testid="settlement-canvas"]',
    ) as HTMLCanvasElement | null;
    return { same: first === second, stamps: canvas?.dataset.stamps ?? null };
  });
  expect(stable).toEqual({ same: true, stamps: '1' });

  const desktop = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(desktop.scrollWidth).toBeLessThanOrEqual(desktop.clientWidth);

  await page.getByTestId('overlay-restart').click();
  await expect(overlay).toBeHidden();
  const reset = await readState(page);
  expect(reset.status).toBe('playing');
  expect(reset.step).toBe(0);
  expect(reset.perfects).toBe(0);
  expect(reset.settlement).toBeNull();
  expect(reset.boss).toEqual({ name: '黑煞', phase: 1, guard: 'up' });

  // A second duel settles from scratch: six arcs, not twelve.
  const again = await playFixedWin(page);
  expect(again.settlement?.slashes).toHaveLength(WIN_EVENT_STEPS.length);
  await expect(overlay).toBeVisible();
  await expect(page.getByTestId('settlement-canvas')).toHaveAttribute('data-stamps', '1');

  await page.getByTestId('overlay-restart').click();
  expect((await readState(page)).status).toBe('playing');
  expect((await readState(page)).settlement).toBeNull();
});

test('settles a fixed loss with the frozen boss phase and no perfects', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openDebugGame(page);

  const state = await playFixedLoss(page);
  expect(state.status).toBe('lost');
  expect(state.hits).toBe(3);
  expect(state.perfects).toBe(0);
  expect(state.elapsedMs).toBeCloseTo(595 * (1000 / 120), 6);
  expect(state.boss).toEqual({ name: '黑煞', phase: 1, guard: 'up' });
  expect(state.settlement?.slashes).toHaveLength(4);

  await expect(page.getByTestId('overlay')).toBeVisible();
  await expect(page.getByTestId('overlay-title')).toHaveText('被黑煞击倒');
  await expect(page.getByTestId('settlement-perfects')).toHaveText('0');
  await expect(page.getByTestId('settlement-elapsed')).toHaveText('5.0s');
  await expect(page.getByTestId('settlement-slashes')).toHaveText('4 道');
  await expect(page.getByTestId('settlement-boss')).toHaveText('黑煞 · 第 1 阶段');
  await expectSettlementNotOccluded(page);
});

test('saves the battle seal as a 1080x1440 PNG while offline', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await installNetworkProbe(page);
  await openDebugGame(page);
  await playFixedWin(page);

  await context.setOffline(true);
  try {
    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('overlay-save-seal').click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toMatch(/^zhen-sha-seal-\d+\.png$/);
    const downloadPath = await download.path();
    if (downloadPath === null) {
      throw new Error('the download has no local path');
    }
    const png = readFileSync(downloadPath);

    // PNG signature followed by the IHDR width/height, big-endian.
    expect([...png.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(png.readUInt32BE(16)).toBe(1080);
    expect(png.readUInt32BE(20)).toBe(1440);

    // The same native button is keyboard operable and downloads again.
    await page.getByTestId('overlay-save-seal').focus();
    const keyboardDownload = page.waitForEvent('download');
    await page.keyboard.press('Enter');
    expect((await keyboardDownload).suggestedFilename()).toMatch(
      /^zhen-sha-seal-\d+\.png$/,
    );

    const networkCalls = await page.evaluate(
      () => (window as unknown as { __networkCalls?: number }).__networkCalls ?? 0,
    );
    expect(networkCalls).toBe(0);
  } finally {
    await context.setOffline(false);
  }
});

test('returns from the settlement to the lobby and re-enters with a fresh duel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openDebugGame(page);
  await playFixedWin(page);

  await page.getByTestId('overlay-lobby').click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByTestId('game-card-zhen-sha')).toBeVisible();

  await page.getByTestId('game-card-zhen-sha').click();
  await expect(page).toHaveURL(/#\/games\/zhen-sha$/);
  await expect(page.getByTestId('zhen-sha-game')).toBeVisible();
  await expect(page.getByTestId('status')).toHaveText('进行中');
  await expect(page.getByTestId('perfects')).toHaveText('0');
  await expect(page.getByTestId('overlay')).toBeHidden();
  // The normal entry never installs the debug seam.
  expect(
    await page.evaluate(() => (window as unknown as { __playground?: ZhenShaDebugApiWithSettlement }).__playground),
  ).toBeUndefined();
});

test('keeps the settlement readable: all actions inside the 320x640 first screen', async ({
  page,
}) => {
  await openDebugGame(page);
  await playFixedWin(page);

  const metrics = await page.evaluate(() => {
    const canvas = document.querySelector(
      '[data-testid="settlement-canvas"]',
    ) as HTMLCanvasElement;
    const card = document.querySelector('[data-testid="settlement"]') as HTMLElement;
    const restart = document.querySelector(
      '[data-testid="overlay-restart"]',
    ) as HTMLElement;
    const save = document.querySelector('[data-testid="overlay-save-seal"]') as HTMLElement;
    const lobby = document.querySelector('[data-testid="overlay-lobby"]') as HTMLElement;
    const challenge = document.querySelector(
      '[data-testid="challenge-action"]',
    ) as HTMLElement;
    const challengeButton = document.querySelector(
      '[data-testid="challenge-button"]',
    ) as HTMLElement;
    const stat = document.querySelector(
      '[data-testid="settlement-perfects"]',
    ) as HTMLElement;
    const box = (element: HTMLElement) => {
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
      card: box(card),
      canvasWidth: box(canvas).width,
      restart: box(restart),
      save: box(save),
      lobby: box(lobby),
      challenge: box(challenge),
      challengeButton: box(challengeButton),
      statFontSize: Number.parseFloat(getComputedStyle(stat).fontSize),
    };
  });

  expect(metrics.viewport).toEqual({ width: 320, height: 640 });
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
  expect(metrics.card.width).toBeLessThanOrEqual(320);
  expect(metrics.canvasWidth).toBeGreaterThan(120);
  expect(metrics.restart.height).toBeGreaterThanOrEqual(44);
  expect(metrics.save.height).toBeGreaterThanOrEqual(44);
  expect(metrics.lobby.height).toBeGreaterThanOrEqual(44);
  expect(metrics.challengeButton.width).toBeGreaterThanOrEqual(44);
  expect(metrics.challengeButton.height).toBeGreaterThanOrEqual(44);
  expect(metrics.statFontSize).toBeGreaterThanOrEqual(12);

  // The result must be operable on the documented minimum viewport without
  // scrolling: assert the geometry, not just non-zero visibility. With the
  // mobile overlay falling back to `position: absolute`, the card and all
  // four actions (including the challenge row) land below 640px and these
  // bounds fail.
  for (const [label, rect] of [
    ['settlement card', metrics.card],
    ['restart action', metrics.restart],
    ['save action', metrics.save],
    ['lobby action', metrics.lobby],
    ['challenge action', metrics.challenge],
    ['challenge button', metrics.challengeButton],
  ] as const) {
    expect(rect.top, `${label} starts inside the 320x640 first screen`).toBeGreaterThanOrEqual(0);
    expect(rect.bottom, `${label} ends inside the 320x640 first screen`).toBeLessThanOrEqual(
      metrics.viewport.height,
    );
    expect(rect.left, `${label} starts inside the 320x640 first screen`).toBeGreaterThanOrEqual(0);
    expect(rect.right, `${label} ends inside the 320x640 first screen`).toBeLessThanOrEqual(
      metrics.viewport.width,
    );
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

  await expectSettlementNotOccluded(page);
});

test.describe('touch input', () => {
  test.use({ hasTouch: true });

  test('saves the battle seal with a touch tap at 320x640', async ({ page }) => {
    await openDebugGame(page);
    await playFixedWin(page);

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('overlay-save-seal').tap();
    expect((await downloadPromise).suggestedFilename()).toMatch(
      /^zhen-sha-seal-\d+\.png$/,
    );
  });
});

/** Whether keyboard focus currently sits inside the settlement overlay. */
async function focusInsideOverlay(page: Page): Promise<boolean> {
  return page
    .getByTestId('overlay')
    .evaluate((overlay) => overlay.contains(document.activeElement));
}

async function hasInert(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => element.hasAttribute('inert'));
}

/** Click the visual center of an element with a real pointer event. */
async function clickCenter(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox();
  expect(box, 'pointer target must be visible').not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

test('traps focus in the settlement dialog and restores the page shell on restart', async ({
  page,
}) => {
  await openDebugGame(page);
  // The app focuses the game view after mounting; the modal must restore that
  // focus when restart closes it.
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.id ?? ''))
    .toBe('view');
  await playFixedWin(page);

  const overlay = page.getByTestId('overlay');
  await expect(overlay).toBeVisible();
  const overlayRestart = page.getByTestId('overlay-restart');
  const title = page.getByTestId('overlay-title');
  const header = page.locator('header.site-header');
  const brand = header.locator('.brand');
  const navLinks = header.locator('.site-nav a[href]');
  const soundToggle = header.getByTestId('sound-toggle');
  const githubLink = header.locator('.site-nav a.icon-button');

  // The overlay is a modal dialog whose accessible name comes from its heading.
  const titleText = (await title.textContent())?.trim() ?? '';
  expect(titleText).not.toBe('');
  await expect(page.getByRole('dialog', { name: titleText })).toBeVisible();
  await expect(overlay).toHaveAttribute('aria-modal', 'true');
  const labelledBy = await overlay.getAttribute('aria-labelledby');
  expect(labelledBy, 'the dialog must be named by its heading').not.toBeNull();
  await expect(title).toHaveAttribute('id', labelledBy!);
  const describedBy = await overlay.getAttribute('aria-describedby');
  expect(describedBy, 'the dialog must be described by the settlement content').not.toBeNull();
  await expect(page.locator(`#${describedBy!}`)).toBeVisible();

  // Opening the settlement inerts the page shell and moves focus into the
  // dialog's first action.
  const footer = page.locator('footer.site-footer');
  await expect(header).toHaveAttribute('inert', '');
  await expect(footer).toHaveAttribute('inert', '');
  await expect(overlayRestart).toBeFocused();

  // Tab and Shift+Tab cycle inside the dialog instead of reaching the shell.
  for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab'] as const) {
    await page.keyboard.press(key);
    expect(await focusInsideOverlay(page), `${key} must keep focus inside the dialog`).toBe(
      true,
    );
  }

  // Inert also blocks programmatic focus, not just the Tab order. The text nav
  // links are display:none at 320px; the brand, sound toggle and GitHub link
  // are the shell focus targets that are visible here.
  const shellFocusTargets = [brand, ...(await navLinks.all()), soundToggle];
  for (const [index, target] of shellFocusTargets.entries()) {
    const focused = await target.evaluate((element) => {
      element.focus();
      return document.activeElement === element;
    });
    expect(focused, `page shell focus target ${index} must stay unfocusable`).toBe(false);
  }
  expect(
    await focusInsideOverlay(page),
    'shell focus attempts must leave focus in the dialog',
  ).toBe(true);

  // A real pointer click on the header must not navigate away from the game.
  await clickCenter(page, brand);
  await expect(page).toHaveURL(/#\/games\/zhen-sha\?debug=1/);
  await expect(overlay).toBeVisible();

  // Inert blocks activation as well as focus: the GitHub link must receive no
  // click event and must not open its new page. Pointer input dispatches the
  // click synchronously, so a broken inert reaches the counter at once; a
  // fixed popup timeout could instead pass after a late popup.
  await page.evaluate(() => {
    const link = document.querySelector('header.site-header .site-nav a.icon-button');
    const state = window as unknown as { __githubLinkClicks?: number };
    state.__githubLinkClicks = 0;
    document.addEventListener(
      'click',
      (event) => {
        if (link !== null && event.composedPath().includes(link)) {
          state.__githubLinkClicks = (state.__githubLinkClicks ?? 0) + 1;
        }
      },
      true,
    );
  });
  const popups: Page[] = [];
  page.context().on('page', (popup) => popups.push(popup));
  await clickCenter(page, githubLink);
  const linkClicks = await page.evaluate(
    () => (window as unknown as { __githubLinkClicks?: number }).__githubLinkClicks ?? 0,
  );
  expect(linkClicks, 'inert header links must not receive click events').toBe(0);
  expect(popups, 'inert header links must not open a new page').toHaveLength(0);
  await expect(page).toHaveURL(/#\/games\/zhen-sha\?debug=1/);
  await expect(overlay).toBeVisible();

  // Even if the inert click blurred the dialog action, Tab goes back inside.
  await page.keyboard.press('Tab');
  expect(await focusInsideOverlay(page), 'Tab must re-enter the dialog').toBe(true);

  // Restart closes the dialog, removes the background inert and returns focus
  // to the game view that held it before the settlement opened.
  await overlayRestart.click();
  await expect(overlay).toBeHidden();
  expect(await hasInert(header), 'header inert must be removed after restart').toBe(false);
  expect(await hasInert(footer), 'footer inert must be removed after restart').toBe(false);
  await expect(page.getByTestId('status')).toHaveText('进行中');
  await expect(page.locator('#view')).toBeFocused();

  // The shell is part of the Tab order again: skip link, brand, then nav.
  await page.locator('.skip-link').focus();
  await expect(page.locator('.skip-link')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(brand).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(soundToggle).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(githubLink).toBeFocused();
});

// The settlement achievement feedback runs on all three browser entries.
defineZhenShaSettlementAchievementCases();
// The resume-save cases run on all three browser entries too.
defineZhenShaResumeCases();
// The shared keyboard closed loop runs on all three browser entries.
defineZhenShaKeyboardCases();
