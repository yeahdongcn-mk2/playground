import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  expectNoNetworkCalls,
  installNetworkProbe,
  verifyNetworkProbe,
} from './network-probe';

/**
 * Closed loop for the about page (`#/about`), shared by the desktop Chromium,
 * Pixel 7 and mobile-webkit (iPhone SE (3rd gen)) projects.
 *
 * The lobby keeps exactly one framework entry: the `enter-about` link carrying
 * 「这个街机厅是怎么造的」. Following it must render the lazy about page with
 * 「共享框架做了什么」「三步跑起来」 and the `about-next-game` placeholder card,
 * and the page's own 「返回大厅」 link must come back to the same lobby. The
 * whole flow must stay local: no page-level fetch / XHR / WebSocket, no console
 * error, at least 44px touch targets for the entry and the return link, and no
 * horizontal scroll at 320 x 640.
 *
 * `about.spec.ts` (desktop Chromium), `about.mobile.spec.ts` (Chromium phone)
 * and `about.mobile.webkit.spec.ts` (WebKit phone) only wire
 * `defineAboutCases()` in; every assertion stays in this module so the three
 * projects cannot drift into separately maintained copies.
 */

/** Canonical about-page route. */
const ABOUT_HREF = '#/about';

/** Canonical lobby route the return link must restore. */
const HOME_HREF = '#/';

/** Copy on the lobby's only framework entry. */
const ABOUT_ENTRY_LABEL = '这个街机厅是怎么造的';

/** Minimum touch target, in CSS pixels, for the entry and the return link. */
const MIN_TOUCH_TARGET = 44;

/** The documented minimum viewport for the about-page closed loop. */
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;

/** Allowed sub-pixel slack for a scroll-width comparison. */
const SCROLL_SLACK_PX = 1;

/** Collect console errors emitted by the app during one case. */
function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  return errors;
}

/** Assert a control keeps the 44px minimum on both axes. */
async function expectTouchTarget(
  target: Locator,
  label: string,
): Promise<void> {
  const box = await target.boundingBox();
  expect(box, `${label} must render a box`).not.toBeNull();
  if (box === null) {
    return;
  }
  expect(
    box.width,
    `${label} must be at least ${MIN_TOUCH_TARGET}px wide`,
  ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
  expect(
    box.height,
    `${label} must be at least ${MIN_TOUCH_TARGET}px tall`,
  ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
}

/** Assert the document does not scroll horizontally at the active viewport. */
async function expectNoHorizontalScroll(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    overflow.scrollWidth - overflow.clientWidth,
    `${label} must not scroll horizontally (${overflow.scrollWidth}px content in ${overflow.clientWidth}px)`,
  ).toBeLessThanOrEqual(SCROLL_SLACK_PX);
}

/** Wait until the lobby projection has painted. */
async function expectLobby(page: Page): Promise<void> {
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'home');
  await expect(page.getByTestId('game-card-blank')).toBeVisible();
  await expect(page.getByTestId('enter-about')).toHaveCount(1);
}

/** Wait until the lazy about page owns the screen, then check its content. */
async function expectAboutPage(page: Page): Promise<void> {
  await expect(page).toHaveURL(/#\/about$/);
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'about');
  await expect(page.locator('#view')).toHaveClass(/view--about/);
  await expect(page).toHaveTitle('这个街机厅是怎么造的 · Playground Arcade');
  await expect(page.getByTestId('about-page')).toBeVisible();

  await expect(
    page.getByRole('heading', { name: '共享框架做了什么' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: '三步跑起来' })).toBeVisible();
  await expect(page.getByTestId('about-features')).toBeVisible();
  await expect(page.getByTestId('about-quick-start')).toBeVisible();

  const nextGame = page.getByTestId('about-next-game');
  await expect(nextGame).toBeVisible();
  await expect(nextGame).toHaveAttribute('aria-label', '更多游戏即将加入');
  await expect(nextGame).toContainText('你的游戏');
  await expect(nextGame).toContainText('等待接入');
}

/** Assert the lobby's only framework entry points at `#/about` as promised. */
async function expectAboutEntry(page: Page, label: string): Promise<Locator> {
  const entry = page.getByTestId('enter-about');
  await expect(entry, `${label}: the lobby needs one about entry`).toHaveCount(1);
  await expect(entry, `${label}: the about entry must be visible`).toBeVisible();
  await expect(entry, `${label}: the about entry must open #/about`).toHaveAttribute(
    'href',
    ABOUT_HREF,
  );
  await expect(entry, `${label}: the about entry must name the page`).toContainText(
    ABOUT_ENTRY_LABEL,
  );
  await expectTouchTarget(entry, `${label}: the lobby about entry`);
  return entry;
}

/** Assert the about page's return link and its target. */
async function expectHomeLink(page: Page, label: string): Promise<Locator> {
  const home = page.getByTestId('about-home');
  await expect(home, `${label}: the about page needs one return link`).toHaveCount(1);
  await expect(home, `${label}: the return link must be visible`).toBeVisible();
  await expect(home, `${label}: the return link must target the lobby`).toHaveAttribute(
    'href',
    HOME_HREF,
  );
  await expect(home, `${label}: the return link must say 返回大厅`).toHaveText(
    '返回大厅',
  );
  await expectTouchTarget(home, `${label}: the about page return link`);
  return home;
}

/**
 * Shared about-page cases.
 *
 * One case per project: it runs the loop at the project viewport and then again
 * at the documented 320 x 640 minimum, so the desktop and both phone projects
 * assert the same narrow-screen contract from one source of truth.
 */
export function defineAboutCases(): void {
  test.describe('about page closed loop', () => {
    test('lobby → #/about → back stays local and fits 320x640', async ({ page }) => {
      test.setTimeout(120_000);

      const consoleErrors = watchConsole(page);
      await installNetworkProbe(page);

      // ---- First leg at the project viewport ----
      await page.goto('/');
      await expectLobby(page);
      await expectNoHorizontalScroll(page, 'the lobby at the project viewport');
      const entry = await expectAboutEntry(page, 'the lobby at the project viewport');
      // Assert the initial navigation and hub render before the self-test
      // resets the counters, so a load-time request cannot be discarded.
      await expectNoNetworkCalls(page, 'loading the lobby');
      await verifyNetworkProbe(page);

      await entry.click();
      await expectAboutPage(page);
      await expectNoNetworkCalls(page, 'the lobby → #/about leg');
      const home = await expectHomeLink(page, '#/about at the project viewport');
      await expectNoHorizontalScroll(page, 'the #/about page at the project viewport');

      await home.click();
      await expectLobby(page);
      await expect(page).toHaveURL(/#\/$/);
      await expectNoNetworkCalls(page, 'the #/about → lobby leg');

      // ---- Second leg at the documented 320 x 640 minimum ----
      await page.setViewportSize(NARROW_VIEWPORT);
      await expect
        .poll(() => page.evaluate(() => window.innerWidth))
        .toBe(NARROW_VIEWPORT.width);
      await expectNoHorizontalScroll(page, 'the 320x640 lobby');
      const narrowEntry = await expectAboutEntry(page, 'the 320x640 lobby');

      await narrowEntry.click();
      await expectAboutPage(page);
      await expectNoHorizontalScroll(page, 'the 320x640 #/about page');
      const narrowHome = await expectHomeLink(page, 'the 320x640 #/about page');
      await expectNoNetworkCalls(page, 'the 320x640 lobby → #/about leg');

      await narrowHome.click();
      await expectLobby(page);
      await expectNoHorizontalScroll(page, 'the 320x640 lobby after returning');
      await expectNoNetworkCalls(page, 'the whole 320x640 closed loop');

      expect(consoleErrors, 'about page console errors').toEqual([]);
    });
  });
}
