import type { Page } from '@playwright/test';
import { decodeGhostLink } from '../../src/share/ghost-link';
import { expect, test } from './fixtures';
import {
  expectSettlementNotOccluded,
  openDebugGame,
  readState,
  type ZhenShaDebugApiWithSettlement,
} from './zhen-sha-helpers';

/**
 * Shared Zhen Sha keyboard closed loop.
 *
 * `zhen-sha.spec.ts` (desktop Chromium), `zhen-sha.mobile.spec.ts` (Pixel 7)
 * and `zhen-sha.mobile.webkit.spec.ts` (iPhone SE, WebKit) only wire
 * `defineZhenShaKeyboardCases()` in; every assertion stays in this module so
 * the three projects cannot drift into separate keyboard contracts.
 *
 * Every duel input is a real Playwright keyboard event. The `?debug=1` seam
 * only advances fixed ticks and reads snapshots / recorded inputs; this module
 * never calls `api.input()` or writes engine state through `page.evaluate`.
 * The single synthetic `repeat` keydown probe mirrors the browser's repeat
 * flag without being a gameplay input.
 */

const FIXED_STEP_MS = 1000 / 120;
/** Must match `HOLD_TO_CHARGE_MS` in `zhen-sha-view.ts`. */
const HOLD_TO_CHARGE_MS = 220;
const FIRST_TELEGRAPH_TICKS = 180;
const TELEGRAPH_TICKS = 108;
const RECOVERY_TICKS = 72;
const SECOND_IMPACT_TICKS =
  FIRST_TELEGRAPH_TICKS + TELEGRAPH_TICKS + RECOVERY_TICKS;
/** Fixed ticks needed to turn a held press into `charge` (27 ticks, 225ms). */
const TICKS_TO_CHARGE = Math.ceil(HOLD_TO_CHARGE_MS / FIXED_STEP_MS);
/** Steps between the tail of one perfect parry and the next impact tick. */
const BETWEEN_PERFECT_STEPS = TELEGRAPH_TICKS + RECOVERY_TICKS - 1;
const KEYBOARD_VIEWPORT = { width: 375, height: 667 } as const;
const MIN_TOUCH_TARGET = 44;

interface NetworkProbe {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface NetworkProbeWindow extends Window {
  __zhenShaKeyboardNetworkProbe?: NetworkProbe;
}

interface KeyboardProbeWindow extends Window {
  __zhenShaKeyboardClicks?: number;
  __zhenShaKeyboardKeydowns?: Array<{
    code: string;
    repeat: boolean;
    defaultPrevented: boolean;
  }>;
}

interface RecordedInput {
  action: string;
  tick: number;
}

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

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

/** Install fetch / XHR / WebSocket counters before the first navigation. */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: NetworkProbe = {
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    };
    (window as unknown as NetworkProbeWindow).__zhenShaKeyboardNetworkProbe =
      probe;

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

/** Read the counters of the probe installed by {@link installNetworkProbe}. */
function readNetworkProbe(page: Page): Promise<NetworkProbe> {
  return page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow)
      .__zhenShaKeyboardNetworkProbe;
    if (!probe) {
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

/** Clear the counters after the probe self-test. */
async function resetNetworkProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow)
      .__zhenShaKeyboardNetworkProbe;
    if (!probe) {
      throw new Error('the zhen-sha keyboard network probe is not installed');
    }
    probe.fetch = 0;
    probe.xhr = 0;
    probe.websocket = 0;
    probe.urls.length = 0;
  });
}

/**
 * Prove all three counters are wired before measuring the flow. The `data:`
 * fetch and XHR `open` stay local; constructing WebSocket without arguments is
 * rejected synchronously by WebIDL after the proxy has counted it, so no
 * socket or console error is created.
 */
async function verifyNetworkProbe(page: Page): Promise<void> {
  await resetNetworkProbe(page);
  const websocketRejected = await page.evaluate(async () => {
    await fetch('data:text/plain,zhen-sha-keyboard-probe').catch(
      () => undefined,
    );
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,zhen-sha-keyboard-probe');
    } catch {
      // Counting happens in `open`; a platform rejecting the data: URL still
      // proves the wrapper ran.
    }
    try {
      Reflect.construct(window.WebSocket as unknown as Function, []);
      return false;
    } catch {
      return true;
    }
  });
  expect(
    websocketRejected,
    'the WebSocket self-test must fail before it can connect',
  ).toBe(true);
  const probe = await readNetworkProbe(page);
  expect(probe.fetch, 'the fetch probe must count the self-test fetch').toBe(1);
  expect(probe.xhr, 'the XHR probe must count the self-test open').toBe(1);
  expect(
    probe.websocket,
    'the WebSocket probe must count the self-test construction',
  ).toBe(1);
  await resetNetworkProbe(page);
}

/** Assert no page-level fetch, XHR or WebSocket happened since the last reset. */
async function expectNoNetworkCalls(page: Page, label: string): Promise<void> {
  const probe = await readNetworkProbe(page);
  expect(
    probe.fetch,
    `${label}: the app must not call fetch (${probe.urls.join(', ')})`,
  ).toBe(0);
  expect(
    probe.xhr,
    `${label}: the app must not open an XHR (${probe.urls.join(', ')})`,
  ).toBe(0);
  expect(
    probe.websocket,
    `${label}: the app must not open a WebSocket (${probe.urls.join(', ')})`,
  ).toBe(0);
}

/**
 * Open the game with the zero-network probe, console watcher and self-tested
 * network counters already armed.
 */
async function prepareKeyboardPage(page: Page): Promise<string[]> {
  const consoleErrors = watchConsole(page);
  await installNetworkProbe(page);
  await openDebugGame(page);
  await expectNoNetworkCalls(page, 'loading the keyboard duel');
  await verifyNetworkProbe(page);
  return consoleErrors;
}

/** Advance exact fixed ticks through the `?debug=1` seam (time only, no inputs). */
async function stepFixed(page: Page, ticks: number): Promise<void> {
  await page.evaluate((count) => {
    const api = (window as unknown as { __playground?: ZhenShaDebugApiWithSettlement })
      .__playground;
    if (api?.gameId !== 'zhen-sha') {
      throw new Error('Playwright zhen-sha debug API is not available');
    }
    api.step(count);
  }, ticks);
}

/** Read the settled ghost link's recorded inputs, as a proof of the input log. */
async function readRecordedInputs(page: Page): Promise<RecordedInput[]> {
  const raw = await page.getByTestId('ghost-link-input').inputValue();
  const hashIndex = raw.indexOf('#');
  const hash = hashIndex >= 0 ? raw.slice(hashIndex) : raw;
  const queryIndex = hash.indexOf('?');
  const query = queryIndex >= 0 ? hash.slice(queryIndex + 1) : '';
  const decoded = decodeGhostLink(new URLSearchParams(query).get('ghost') ?? '');
  expect(
    decoded.ok,
    'the keyboard duel should be recorded as a decodable ghost link',
  ).toBe(true);
  if (!decoded.ok) {
    throw new Error(decoded.message);
  }
  return decoded.run.inputs.map((input) => ({
    action: input.action,
    tick: input.tick,
  }));
}

/**
 * The settlement's three primary actions (重开 / 保存战绩符 / 返回大厅) and the
 * challenge row stay fully inside the 375x667 first screen and keep 44px touch
 * targets; the existing settlement actions are still rendered.
 */
async function expectSettlementFirstScreen(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
      })),
    )
    .toEqual({ width: KEYBOARD_VIEWPORT.width, height: KEYBOARD_VIEWPORT.height });

  const metrics = await page.evaluate(() => {
    const box = (testId: string): Box => {
      const element = document.querySelector<HTMLElement>(
        `[data-testid="${testId}"]`,
      );
      if (element === null) {
        throw new Error(`missing settlement element: ${testId}`);
      }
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
      card: box('settlement'),
      restart: box('overlay-restart'),
      save: box('overlay-save-seal'),
      lobby: box('overlay-lobby'),
      challenge: box('challenge-action'),
      challengeButton: box('challenge-button'),
    };
  });

  expect(metrics.viewport).toEqual({
    width: KEYBOARD_VIEWPORT.width,
    height: KEYBOARD_VIEWPORT.height,
  });
  expect(
    metrics.scrollWidth,
    'the keyboard settlement must not scroll horizontally',
  ).toBeLessThanOrEqual(metrics.clientWidth);

  for (const [label, rect] of [
    ['settlement card', metrics.card],
    ['restart action', metrics.restart],
    ['save action', metrics.save],
    ['lobby action', metrics.lobby],
    ['challenge action', metrics.challenge],
    ['challenge button', metrics.challengeButton],
  ] as const) {
    expect(
      rect.top,
      `${label} starts inside the 375x667 first screen`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      rect.bottom,
      `${label} ends inside the 375x667 first screen`,
    ).toBeLessThanOrEqual(metrics.viewport.height);
    expect(
      rect.left,
      `${label} starts inside the 375x667 first screen`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      rect.right,
      `${label} ends inside the 375x667 first screen`,
    ).toBeLessThanOrEqual(metrics.viewport.width);
  }

  for (const [label, rect] of [
    ['restart action', metrics.restart],
    ['save action', metrics.save],
    ['lobby action', metrics.lobby],
    ['challenge button', metrics.challengeButton],
  ] as const) {
    expect(
      rect.width,
      `${label} keeps a 44px touch target`,
    ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
    expect(
      rect.height,
      `${label} keeps a 44px touch target`,
    ).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET);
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
    'ghost-action',
    'ghost-button',
    'ghost-replay',
    'achievement-feedback',
  ]) {
    await expect(
      page.getByTestId(testId),
      `${testId} should stay visible in the keyboard settlement`,
    ).toBeVisible();
  }
}

export function defineZhenShaKeyboardCases(): void {
  test.describe('zhen-sha keyboard controls', () => {
    test('plays the whole duel with the keyboard and keeps the 375x667 settlement in the first screen', async ({
      page,
    }) => {
      await page.setViewportSize(KEYBOARD_VIEWPORT);
      const consoleErrors = await prepareKeyboardPage(page);

      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('judgement')).toHaveText(
        '杀招将至 · 看准再点',
      );
      await expect(page.getByTestId('announcer')).toHaveText('');

      // First perfect parry: Space tap at the fixed impact tick 180.
      await stepFixed(page, FIRST_TELEGRAPH_TICKS);
      await page.keyboard.press('Space');
      await stepFixed(page, 1);
      await expect(page.getByTestId('perfects')).toHaveText('1');
      await expect(page.getByTestId('judgement')).toHaveText('完美格挡');
      await expect(page.getByTestId('momentum')).toHaveAttribute(
        'aria-label',
        '势 1 / 3',
      );

      // Second perfect parry: Enter tap at impact tick 360.
      await stepFixed(page, BETWEEN_PERFECT_STEPS);
      await page.keyboard.press('Enter');
      await stepFixed(page, 1);
      await expect(page.getByTestId('perfects')).toHaveText('2');
      await expect(page.getByTestId('judgement')).toHaveText('完美格挡');
      await expect(page.getByTestId('momentum')).toHaveAttribute(
        'aria-label',
        '势 2 / 3',
      );

      // Third perfect parry breaks the guard at tick 540.
      await stepFixed(page, BETWEEN_PERFECT_STEPS);
      await page.keyboard.press('Space');
      await stepFixed(page, 1);
      await expect(page.getByTestId('perfects')).toHaveText('3');
      await expect(page.getByTestId('momentum')).toHaveAttribute(
        'aria-label',
        '势 3 / 3',
      );
      await expect(page.getByTestId('judgement')).toHaveText(
        '破防 2.0s · 松手终结',
      );
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('announcer')).toHaveText('');

      // Hold Enter for 27 fixed ticks (225ms >= 220ms) to charge, then release
      // to strike at tick 568.
      await page.keyboard.down('Enter');
      await expect(page.getByTestId('zhen-sha-stage')).toHaveClass(
        /is-pressed/u,
      );
      await stepFixed(page, TICKS_TO_CHARGE - 1);
      expect(
        (await readState(page)).charging,
        'the hold must not charge before 220ms',
      ).toBe(false);
      await stepFixed(page, 1);
      expect(
        (await readState(page)).charging,
        'holding at least 220ms must charge the staff',
      ).toBe(true);
      await expect(page.getByTestId('judgement')).toHaveText(
        '破防 1.8s · 松手终结',
      );
      await page.keyboard.up('Enter');
      await expect(page.getByTestId('zhen-sha-stage')).not.toHaveClass(
        /is-pressed/u,
      );
      await stepFixed(page, 1);

      await expect(page.getByTestId('status')).toHaveText('胜利');
      await expect(page.getByTestId('judgement')).toHaveText('一棍定魂');
      await expect(page.getByTestId('announcer')).toHaveText(
        '你赢了，一棍定魂',
      );
      await expect(page.getByTestId('overlay')).toBeVisible();
      await expect(page.getByTestId('overlay-title')).toHaveText('一棍定魂');
      await expect(page.getByTestId('settlement')).toBeVisible();
      await expect(page.getByTestId('settlement-perfects')).toHaveText('3');
      await expect(page.getByTestId('settlement-elapsed')).toHaveText('4.7s');
      await expect(page.getByTestId('settlement-slashes')).toHaveText('6 道');
      await expect(page.getByTestId('settlement-boss')).toHaveText(
        '黑煞 · 第 1 阶段',
      );
      expect(await readRecordedInputs(page)).toEqual([
        { action: 'block', tick: 180 },
        { action: 'block', tick: 360 },
        { action: 'block', tick: 540 },
        { action: 'block', tick: 541 },
        { action: 'charge', tick: 567 },
        { action: 'strike', tick: 568 },
      ]);
      await expectSettlementNotOccluded(page);
      await expectSettlementFirstScreen(page);

      // The settlement opens with focus on 再来一局; Enter activates it
      // natively instead of feeding the duel.
      await expect(page.getByTestId('overlay-restart')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      const restarted = await readState(page);
      expect(restarted.step).toBe(0);
      expect(restarted.settlement).toBeNull();

      await expectNoNetworkCalls(page, 'keyboard-only duel');
      expect(consoleErrors, 'keyboard-only duel console errors').toEqual([]);
    });

    test('short press only blocks while a held key charges and strikes', async ({
      page,
    }) => {
      const consoleErrors = await prepareKeyboardPage(page);

      await stepFixed(page, FIRST_TELEGRAPH_TICKS);
      await page.keyboard.press('Space');
      await stepFixed(page, 1);
      await stepFixed(page, BETWEEN_PERFECT_STEPS);
      await page.keyboard.press('Enter');
      await stepFixed(page, 1);
      await stepFixed(page, BETWEEN_PERFECT_STEPS);
      await page.keyboard.press('Space');
      await stepFixed(page, 1);
      await expect(page.getByTestId('perfects')).toHaveText('3');
      await expect(page.getByTestId('judgement')).toHaveText(
        '破防 2.0s · 松手终结',
      );

      // A short press inside the break only blocks. If it had struck, the
      // duel would be won long before the following 27 fixed ticks finish.
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('zhen-sha-stage')).not.toHaveClass(
        /is-pressed/u,
      );
      await stepFixed(page, TICKS_TO_CHARGE);
      const afterShortPress = await readState(page);
      expect(afterShortPress.status).toBe('playing');
      expect(afterShortPress.charging).toBe(false);
      expect(afterShortPress.perfects).toBe(3);
      expect(afterShortPress.settlement).toBeNull();
      await expect(page.getByTestId('status')).toHaveText('进行中');
      await expect(page.getByTestId('overlay')).toBeHidden();
      await expect(page.getByTestId('judgement')).toContainText('破防');
      await expect(page.getByTestId('announcer')).toHaveText('');

      // The same key held for at least 220ms charges and then strikes.
      await page.keyboard.down('Enter');
      await stepFixed(page, TICKS_TO_CHARGE);
      expect((await readState(page)).charging).toBe(true);
      await page.keyboard.up('Enter');
      await stepFixed(page, 1);

      await expect(page.getByTestId('status')).toHaveText('胜利');
      await expect(page.getByTestId('announcer')).toHaveText(
        '你赢了，一棍定魂',
      );
      expect(await readRecordedInputs(page)).toEqual([
        { action: 'block', tick: 180 },
        { action: 'block', tick: 360 },
        { action: 'block', tick: 540 },
        { action: 'block', tick: 541 },
        { action: 'block', tick: 568 },
        { action: 'charge', tick: 594 },
        { action: 'strike', tick: 595 },
      ]);

      await expectNoNetworkCalls(page, 'short press and charged strike');
      expect(consoleErrors, 'short press console errors').toEqual([]);
    });

    test('does not repeat block or charge on repeated keydown', async ({
      page,
    }) => {
      const consoleErrors = await prepareKeyboardPage(page);

      // A synthetic repeat keydown while nothing is held must be swallowed
      // (prevented) and must not start a block press.
      const syntheticPrevented = await page.evaluate(() => {
        const event = new KeyboardEvent('keydown', {
          code: 'Space',
          key: ' ',
          repeat: true,
          bubbles: true,
          cancelable: true,
        });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      });
      expect(
        syntheticPrevented,
        'a repeat keydown during play must be prevented',
      ).toBe(true);
      await expect(page.getByTestId('zhen-sha-stage')).not.toHaveClass(
        /is-pressed/u,
      );
      await stepFixed(page, 1);
      const afterIdleRepeat = await readState(page);
      expect(afterIdleRepeat.lastJudgement).toBeNull();
      expect(afterIdleRepeat.perfects).toBe(0);
      expect(afterIdleRepeat.hits).toBe(0);

      // Real keyboard auto-repeat: Playwright marks the second down as
      // repeat=true. It must not reset the held press or queue another block.
      await page.evaluate(() => {
        const probe = window as unknown as KeyboardProbeWindow;
        probe.__zhenShaKeyboardKeydowns = [];
        window.addEventListener('keydown', (event) => {
          probe.__zhenShaKeyboardKeydowns?.push({
            code: event.code,
            repeat: event.repeat,
            defaultPrevented: event.defaultPrevented,
          });
        });
      });
      await stepFixed(page, FIRST_TELEGRAPH_TICKS - 1);
      await page.keyboard.down('Space');
      await page.keyboard.down('Space');
      const keydowns = await page.evaluate(
        () =>
          (window as unknown as KeyboardProbeWindow).__zhenShaKeyboardKeydowns ??
          [],
      );
      expect(keydowns).toEqual([
        { code: 'Space', repeat: false, defaultPrevented: true },
        { code: 'Space', repeat: true, defaultPrevented: true },
      ]);

      await stepFixed(page, 1);
      const afterPerfect = await readState(page);
      expect(afterPerfect.perfects).toBe(1);
      expect(afterPerfect.lastJudgement).toBe('perfect');
      // One fixed tick was already consumed for the perfect parry, so 25 more
      // ticks keep the hold at 26 ticks (216.7ms) before the 27th charges it.
      await stepFixed(page, TICKS_TO_CHARGE - 2);
      expect((await readState(page)).charging).toBe(false);
      await stepFixed(page, 1);
      expect(
        (await readState(page)).charging,
        'the repeated keydown must not reset the 220ms hold',
      ).toBe(true);
      await page.keyboard.up('Space');
      await stepFixed(page, 1);

      // Finish the duel with the keyboard so the recorded input log proves the
      // repeats added no inputs.
      const beforeSecondImpact = await readState(page);
      await stepFixed(page, SECOND_IMPACT_TICKS - beforeSecondImpact.step);
      await page.keyboard.press('Enter');
      await stepFixed(page, 1);
      await expect(page.getByTestId('perfects')).toHaveText('2');
      await stepFixed(page, BETWEEN_PERFECT_STEPS);
      await page.keyboard.press('Space');
      await stepFixed(page, 1);
      await expect(page.getByTestId('perfects')).toHaveText('3');
      await page.keyboard.down('Enter');
      await stepFixed(page, TICKS_TO_CHARGE - 1);
      await stepFixed(page, 1);
      expect((await readState(page)).charging).toBe(true);
      await page.keyboard.up('Enter');
      await stepFixed(page, 1);
      await expect(page.getByTestId('status')).toHaveText('胜利');

      expect(await readRecordedInputs(page)).toEqual([
        { action: 'block', tick: 180 },
        { action: 'charge', tick: 206 },
        { action: 'strike', tick: 207 },
        { action: 'block', tick: 360 },
        { action: 'block', tick: 540 },
        { action: 'block', tick: 541 },
        { action: 'charge', tick: 567 },
        { action: 'strike', tick: 568 },
      ]);
      await expect(page.getByTestId('announcer')).toHaveText(
        '你赢了，一棍定魂',
      );

      await expectNoNetworkCalls(page, 'repeated keydown duel');
      expect(consoleErrors, 'repeated keydown console errors').toEqual([]);
    });

    test('preserves native activation for focused buttons and links', async ({
      page,
    }) => {
      const consoleErrors = await prepareKeyboardPage(page);

      await page.evaluate(() => {
        const probe = window as unknown as KeyboardProbeWindow;
        probe.__zhenShaKeyboardClicks = 0;
        probe.__zhenShaKeyboardKeydowns = [];
        const restart = document.querySelector<HTMLElement>(
          '[data-testid="restart-button"]',
        );
        if (restart === null) {
          throw new Error('the restart button is missing');
        }
        restart.addEventListener('click', () => {
          probe.__zhenShaKeyboardClicks =
            (probe.__zhenShaKeyboardClicks ?? 0) + 1;
        });
        window.addEventListener('keydown', (event) => {
          probe.__zhenShaKeyboardKeydowns?.push({
            code: event.code,
            repeat: event.repeat,
            defaultPrevented: event.defaultPrevented,
          });
        });
      });

      const restart = page.getByTestId('restart-button');
      await restart.focus();
      await expect(restart).toBeFocused();
      await page.keyboard.press('Space');
      await page.keyboard.press('Enter');
      expect(
        await page.evaluate(
          () =>
            (window as unknown as KeyboardProbeWindow).__zhenShaKeyboardClicks ??
            0,
        ),
        'Space then Enter on a focused button must keep native activation',
      ).toBe(2);
      await expect(page.getByTestId('zhen-sha-stage')).not.toHaveClass(
        /is-pressed/u,
      );
      await stepFixed(page, 1);
      const afterButton = await readState(page);
      expect(
        afterButton.lastJudgement,
        'a focused button must not send a block into the duel',
      ).toBeNull();
      expect(afterButton.perfects).toBe(0);
      expect(afterButton.hits).toBe(0);
      expect(afterButton.status).toBe('playing');

      const backLink = page.locator('.back-link');
      await backLink.focus();
      await expect(backLink).toBeFocused();
      await page.keyboard.press('Space');
      const keydowns = await page.evaluate(
        () =>
          (window as unknown as KeyboardProbeWindow).__zhenShaKeyboardKeydowns ??
          [],
      );
      expect(keydowns.at(-1)).toEqual({
        code: 'Space',
        repeat: false,
        defaultPrevented: false,
      });
      await stepFixed(page, 1);
      expect(
        (await readState(page)).lastJudgement,
        'Space on a focused link must not send a block into the duel',
      ).toBeNull();

      // Enter on the focused link follows its native href back to the lobby.
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/#\/$/u);
      await expect(page.getByTestId('game-card-zhen-sha')).toBeVisible();

      await expectNoNetworkCalls(page, 'focused control activation');
      expect(consoleErrors, 'focused control console errors').toEqual([]);
    });
  });
}
