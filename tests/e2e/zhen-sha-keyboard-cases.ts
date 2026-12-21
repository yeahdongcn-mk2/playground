import type { Page } from '@playwright/test';
import {
  keyboardActionForCode,
  keyboardControlsFor,
} from '../../src/share/keyboard-controls';
import { expect, test } from './fixtures';
import {
  openDebugGame,
  readState,
  type ZhenShaDebugApiWithSettlement,
} from './zhen-sha-helpers';

/**
 * Shared keyboard duel cases for the desktop Chromium entry
 * (`zhen-sha.spec.ts`), the Pixel 7 entry (`zhen-sha.mobile.spec.ts`) and the
 * WebKit entry (`zhen-sha.mobile.webkit.spec.ts`).
 *
 * The whole duel is played with `Space` / `Enter` only. The debug seam only
 * advances fixed ticks (`step`); every game action comes from a real keydown /
 * keyup event, never from `page.evaluate` writing engine state. The case also
 * locks the shared-contract operation copy, the 375x667 settlement first screen
 * and its existing actions, zero fetch / XHR / WebSocket and no console error.
 */

const VIEWPORT = { width: 375, height: 667 } as const;
const MIN_TOUCH_TARGET = 44;

interface NetworkProbe {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface ProbeWindow extends Window {
  __zhenShaKeyboardNetwork?: NetworkProbe;
}

interface DebugSeamHost {
  __playground?: ZhenShaDebugApiWithSettlement;
}

/** Count page-level fetch / XHR / WebSocket use before the app boots. */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: NetworkProbe = { fetch: 0, xhr: 0, websocket: 0, urls: [] };
    (window as unknown as ProbeWindow).__zhenShaKeyboardNetwork = probe;

    const originalFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      probe.fetch += 1;
      probe.urls.push(String(input));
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
      probe.xhr += 1;
      probe.urls.push(String(url));
      Reflect.apply(originalOpen, this, [method, url, async, username, password]);
    } as typeof XMLHttpRequest.prototype.open;

    const NativeWebSocket = window.WebSocket;
    window.WebSocket = new Proxy(NativeWebSocket, {
      construct(target, args) {
        probe.websocket += 1;
        probe.urls.push(String(args[0]));
        return Reflect.construct(target, args);
      },
    });
  });
}

async function readNetworkProbe(page: Page): Promise<NetworkProbe> {
  return page.evaluate(() => {
    const probe = (window as unknown as ProbeWindow).__zhenShaKeyboardNetwork;
    if (probe === undefined) {
      throw new Error('the zhen-sha keyboard network probe is not installed');
    }
    return {
      fetch: probe.fetch,
      xhr: probe.xhr,
      websocket: probe.websocket,
      urls: [...probe.urls],
    };
  });
}

async function expectNoNetworkCalls(page: Page, label: string): Promise<void> {
  const probe = await readNetworkProbe(page);
  expect(probe.fetch, `${label}: must not call fetch (${probe.urls.join(', ')})`).toBe(0);
  expect(probe.xhr, `${label}: must not open an XHR (${probe.urls.join(', ')})`).toBe(0);
  expect(
    probe.websocket,
    `${label}: must not open a WebSocket (${probe.urls.join(', ')})`,
  ).toBe(0);
}

/** Collect page-level console errors emitted by the app during one case. */
function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  return errors;
}

/** Advance fixed ticks through the debug seam; never queues an engine input. */
async function stepGame(page: Page, ticks: number): Promise<void> {
  await page.evaluate((count) => {
    const api = (window as unknown as DebugSeamHost).__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    api.step(count);
  }, ticks);
}

export function defineZhenShaKeyboardCases(): void {
  test.describe('zhen-sha keyboard duel', () => {
    test('plays a full Space / Enter duel, settles and restarts without network or console errors', async ({
      page,
    }) => {
      const consoleErrors = watchConsole(page);
      await installNetworkProbe(page);
      await page.setViewportSize(VIEWPORT);

      await openDebugGame(page);

      const pressCopy = keyboardActionForCode('zhen-sha', 'Space', 'press');
      const releaseCopy = keyboardActionForCode('zhen-sha', 'Space', 'release');
      expect(pressCopy).not.toBeNull();
      expect(releaseCopy).not.toBeNull();
      const codes = [
        ...new Set(keyboardControlsFor('zhen-sha').map((control) => control.code)),
      ];
      const labels = codes.join(' / ');
      expect(labels).toContain('Space');
      expect(labels).toContain('Enter');

      const hints = page.getByTestId('gesture-hints');
      await expect(hints).toBeVisible();
      await expect(hints.locator('li')).toHaveCount(3);
      await expect(hints.locator('span')).toHaveText([
        '轻点 / 长按 / 松手',
        labels,
        labels,
      ]);
      await expect(hints).toContainText(pressCopy ?? '');
      await expect(hints).toContainText(releaseCopy ?? '');
      await expect(hints).not.toContainText('按下按下');
      await expect(hints).not.toContainText('松开松开');
      const hintsBox = await hints.boundingBox();
      expect(hintsBox).not.toBeNull();
      expect(hintsBox!.y).toBeGreaterThanOrEqual(0);
      expect(hintsBox!.y + hintsBox!.height).toBeLessThanOrEqual(VIEWPORT.height);
      const controls = page.getByTestId('control-list');
      await expect(controls.locator('dt').nth(3)).toHaveText(labels);
      await expect(controls.locator('dt').nth(4)).toHaveText(labels);
      await expect(controls).toContainText(pressCopy ?? '');
      await expect(controls).toContainText(releaseCopy ?? '');
      await expect(controls).not.toContainText('按下按下');
      await expect(controls).not.toContainText('松开松开');

      // The app focuses the route view, so Space / Enter belong to the duel.
      await expect(page.locator('#view')).toBeFocused();
      const stage = page.getByTestId('zhen-sha-stage');

      await stepGame(page, 180);
      await expect(page.getByTestId('judgement')).toContainText('杀招将至');

      // First perfect parry with Space: keydown blocks, short keyup only blocks.
      await page.keyboard.down('Space');
      await expect(stage).toHaveClass(/is-pressed/);
      await stepGame(page, 1);
      await page.keyboard.up('Space');
      await expect(stage).not.toHaveClass(/is-pressed/);
      await expect(page.getByTestId('judgement')).toHaveText('完美格挡');
      await expect(page.getByTestId('perfects')).toHaveText('1');
      await expect(page.getByTestId('score')).toHaveText('300');
      await expect(page.getByTestId('momentum')).toHaveAttribute('data-filled', '1');

      // Second perfect parry with Enter.
      await stepGame(page, 179);
      await page.keyboard.down('Enter');
      await stepGame(page, 1);
      await page.keyboard.up('Enter');
      await expect(page.getByTestId('perfects')).toHaveText('2');

      // Third perfect parry breaks the guard.
      await stepGame(page, 179);
      await page.keyboard.down('Space');
      await stepGame(page, 1);
      await page.keyboard.up('Space');
      await expect(page.getByTestId('perfects')).toHaveText('3');
      await expect(page.getByTestId('score')).toHaveText('900');
      await expect(page.getByTestId('momentum')).toHaveAttribute('data-filled', '3');
      await expect(page.getByTestId('judgement')).toContainText('破防');

      // A short key press during the break must not strike or end the duel.
      await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      await stepGame(page, 1);
      let state = await readState(page);
      expect(state.status).toBe('playing');
      expect(state.charging).toBe(false);

      // Holding Space charges at the 220 ms threshold, then keyup strikes.
      await page.keyboard.down('Space');
      await expect(stage).toHaveClass(/is-pressed/);
      await stepGame(page, 26);
      state = await readState(page);
      expect(state.charging).toBe(false);
      await stepGame(page, 1);
      state = await readState(page);
      expect(state.charging).toBe(true);
      await page.keyboard.up('Space');
      await expect(stage).not.toHaveClass(/is-pressed/);
      await stepGame(page, 1);
      state = await readState(page);
      expect(state.status).toBe('won');
      expect(state.perfects).toBe(3);

      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('一棍定魂');
      await expect(page.getByTestId('status')).toHaveText('胜利');
      await expect(page.getByTestId('judgement')).toHaveText('一棍定魂');
      await expect(page.getByTestId('score')).toHaveText('1900');
      await expect(page.getByTestId('announcer')).toHaveText('你赢了，一棍定魂');

      // The settlement keeps the documented 375x667 first-screen actions.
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
      expect(metrics.viewport).toEqual(VIEWPORT);
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
      for (const [label, rect] of [
        ['settlement card', metrics.card],
        ['restart action', metrics.restart],
        ['save action', metrics.save],
        ['lobby action', metrics.lobby],
        ['challenge action', metrics.challenge],
        ['challenge button', metrics.challengeButton],
      ] as const) {
        expect(rect.top, `${label} starts inside the 375x667 first screen`).toBeGreaterThanOrEqual(
          0,
        );
        expect(
          rect.bottom,
          `${label} ends inside the 375x667 first screen`,
        ).toBeLessThanOrEqual(VIEWPORT.height);
        expect(rect.left, `${label} starts inside the 375x667 first screen`).toBeGreaterThanOrEqual(
          0,
        );
        expect(rect.right, `${label} ends inside the 375x667 first screen`).toBeLessThanOrEqual(
          VIEWPORT.width,
        );
      }
      for (const [label, rect] of [
        ['restart action', metrics.restart],
        ['save action', metrics.save],
        ['lobby action', metrics.lobby],
        ['challenge button', metrics.challengeButton],
      ] as const) {
        expect(rect.width, `${label} keeps a 44px touch target`).toBeGreaterThanOrEqual(
          MIN_TOUCH_TARGET,
        );
        expect(rect.height, `${label} keeps a 44px touch target`).toBeGreaterThanOrEqual(
          MIN_TOUCH_TARGET,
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

      // The focused modal button keeps its native Enter activation: it restarts
      // the duel instead of being treated as a game press.
      const restartButton = page.getByTestId('overlay-restart');
      await expect(restartButton).toBeFocused();
      await page.keyboard.down('Enter');
      await expect(stage).not.toHaveClass(/is-pressed/);
      await page.keyboard.up('Enter');
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.locator('#view')).toBeFocused();

      expect(consoleErrors, 'keyboard duel console errors').toEqual([]);
      await expectNoNetworkCalls(page, 'keyboard duel');
    });
  });
}
