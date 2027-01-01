import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  expectNoNetworkCalls,
  installNetworkProbe,
  verifyNetworkProbe,
} from './network-probe';

/**
 * Closed loop for the settings page (`#/settings`), shared by the desktop
 * Chromium, Pixel 7 and mobile-webkit (iPhone SE (3rd gen)) projects.
 *
 * Every assertion lives in this module:
 *
 * - the lobby top-bar `enter-settings` link opens `#/settings`, shows the
 *   contract defaults (sound on, volume 100, motion system, text scale 标准),
 *   keeps accessible names and >=44px touch targets, fits 320 x 640 without
 *   horizontal scroll, and returns to the lobby through `settings-home`;
 * - changing volume, motion and sound writes the three
 *   `playground:v1:settings.*` keys, keeps them across a reload, and keeps the
 *   header `sound-toggle` `aria-pressed` in sync with the settings switch from
 *   either side;
 * - the effective motion value covers `motion=system` / `motion=reduce` with
 *   media `no-preference` / `reduce`, asserting the root `data-motion`
 *   attribute and a representative transition duration;
 * - the effective volume is observed through a recording `AudioContext` stub
 *   installed before the app boots: the same sound at volume 50 and 100 has a
 *   half-peak gain at 50, and volume 0 never creates an oscillator;
 * - the 正文大小 three-tier radios start at 标准 (`data-text-scale="normal"`,
 *   16px root), switch immediately to 大 / 特大 (`large` / `xlarge`, 20 / 24px
 *   root) with representative text scaling proportionally, persist across a
 *   reload, write only `settings.textScale`, work with arrow keys, expose a
 *   visible focus ring and legend / label associations, keep >=44px hit targets
 *   and stay clear of every sibling card and the return entry without
 *   horizontal scroll at 320 x 640;
 * - the whole flow stays local: the fetch / XHR / WebSocket probe self-tests
 *   first and then stays at zero, and no console error is emitted.
 *
 * `settings.spec.ts` (desktop Chromium), `settings.mobile.spec.ts` (Chromium
 * phone) and `settings.mobile.webkit.spec.ts` (WebKit phone) only wire
 * `defineSettingsCases()` in; every assertion stays in this module so the three
 * projects cannot drift into separately maintained copies.
 */

/** The three settings keys written by the shared settings contract. */
const STORAGE_KEYS = {
  sound: 'playground:v1:settings.sound',
  volume: 'playground:v1:settings.volume',
  motion: 'playground:v1:settings.motion',
  textScale: 'playground:v1:settings.textScale',
} as const;

type TextScaleTier = 'normal' | 'large' | 'xlarge';

const TEXT_SCALE_TIERS: ReadonlyArray<{
  readonly tier: TextScaleTier;
  readonly testId: string;
  readonly label: string;
  readonly rootPx: number;
}> = [
  { tier: 'normal', testId: 'settings-text-normal', label: '标准', rootPx: 16 },
  { tier: 'large', testId: 'settings-text-large', label: '大', rootPx: 20 },
  { tier: 'xlarge', testId: 'settings-text-xlarge', label: '特大', rootPx: 24 },
];

/** Minimum touch target, in CSS pixels, for every settings control. */
const MIN_TOUCH_TARGET = 44;

/** The documented minimum viewport for the settings closed loop. */
const NARROW_VIEWPORT = { width: 320, height: 640 } as const;

/** Allowed sub-pixel slack for a scroll-width comparison. */
const SCROLL_SLACK_PX = 1;

/** Reduced-effects transition duration enforced by the global CSS rule. */
const REDUCED_DURATION_MS = 0.001;

/** Tolerance for reading the 0.001ms reduced transition back as seconds. */
const REDUCED_DURATION_TOLERANCE_MS = 0.0001;

interface AudioGainPeak {
  value: number;
}

interface AudioProbeState {
  oscillators: number;
  gainPeaks: AudioGainPeak[];
}

interface AudioProbeWindow extends Window {
  __settingsAudioProbe?: AudioProbeState;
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

/**
 * Install a recording `AudioContext` stub before the app boots.
 *
 * The stub keeps the real AudioService and game logic untouched: it only
 * records how many oscillators the app creates and the peak value reached by
 * each gain envelope, so the effective volume can be observed without playing
 * actual sound or adding audio assets.
 */
async function installAudioProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: AudioProbeState = { oscillators: 0, gainPeaks: [] };
    (window as unknown as AudioProbeWindow).__settingsAudioProbe = probe;

    class FakeAudioParam {
      private readonly onSet: (value: number) => void;
      private readonly onRamp: (value: number) => void;

      constructor(
        onSet: (value: number) => void,
        onRamp: (value: number) => void,
      ) {
        this.onSet = onSet;
        this.onRamp = onRamp;
      }

      setValueAtTime(value: number): void {
        this.onSet(value);
      }

      linearRampToValueAtTime(value: number): void {
        this.onRamp(value);
      }

      exponentialRampToValueAtTime(value: number): void {
        this.onRamp(value);
      }
    }

    class FakeGainNode {
      readonly gain: FakeAudioParam;

      constructor(peak: AudioGainPeak) {
        this.gain = new FakeAudioParam(
          (value) => {
            peak.value = Math.max(peak.value, value);
          },
          (value) => {
            peak.value = Math.max(peak.value, value);
          },
        );
      }

      connect(): void {}

      disconnect(): void {}
    }

    class FakeOscillatorNode {
      type = 'sine';
      readonly frequency = new FakeAudioParam(
        () => undefined,
        () => undefined,
      );

      connect(): void {}

      disconnect(): void {}

      start(): void {}

      stop(): void {}

      addEventListener(): void {}
    }

    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      readonly destination = {};

      createOscillator(): FakeOscillatorNode {
        probe.oscillators += 1;
        return new FakeOscillatorNode();
      }

      createGain(): FakeGainNode {
        const peak: AudioGainPeak = { value: 0 };
        probe.gainPeaks.push(peak);
        return new FakeGainNode(peak);
      }

      resume(): Promise<void> {
        return Promise.resolve();
      }

      close(): Promise<void> {
        return Promise.resolve();
      }
    }

    const AudioCtor = FakeAudioContext as unknown as typeof AudioContext;
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: AudioCtor,
    });
  });
}

/** Clear the audio probe before one measured sound. */
async function resetAudioProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe = (window as unknown as AudioProbeWindow)
      .__settingsAudioProbe;
    if (!probe) {
      throw new Error('the audio probe is not installed');
    }
    probe.oscillators = 0;
    probe.gainPeaks.length = 0;
  });
}

/** Read the recorded oscillators and per-gain envelope peaks. */
function readAudioProbe(
  page: Page,
): Promise<{ oscillators: number; gainPeaks: number[] }> {
  return page.evaluate(() => {
    const probe = (window as unknown as AudioProbeWindow)
      .__settingsAudioProbe;
    if (!probe) {
      throw new Error('the audio probe is not installed');
    }
    return {
      oscillators: probe.oscillators,
      gainPeaks: probe.gainPeaks.map((peak) => peak.value),
    };
  });
}

/** Assert a control keeps the 44px minimum on both axes. */
async function expectTouchTarget(target: Locator, label: string): Promise<void> {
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
  await expect(page.getByTestId('enter-settings')).toHaveCount(1);
}

/** Wait until the lazy settings page owns the screen. */
async function expectSettingsPage(page: Page): Promise<void> {
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.locator('#app')).toHaveAttribute('data-route', 'settings');
  await expect(page.locator('#view')).toHaveClass(/view--settings/);
  await expect(page).toHaveTitle('设置 · Playground Arcade');
  await expect(page.getByTestId('settings-page')).toBeVisible();
}

/** Read one settings key as the browser stores it. */
function readSetting(page: Page, key: string): Promise<string | null> {
  return page.evaluate((storageKey) => localStorage.getItem(storageKey), key);
}

/** Set a range input through real keyboard interaction. */
async function setRangeByKeyboard(
  page: Page,
  testId: string,
  value: number,
): Promise<void> {
  const range = page.getByTestId(testId);
  await range.focus();
  await range.press('Home');
  for (let step = 0; step < value; step += 1) {
    await range.press('ArrowRight');
  }
}

/** Read the computed transition durations (in ms) of one representative element. */
async function transitionDurationsMs(
  page: Page,
  selector: string,
): Promise<number[]> {
  return page.locator(selector).evaluate((element) => {
    const value = getComputedStyle(element).transitionDuration;
    return value.split(',').map((entry) => {
      const trimmed = entry.trim();
      const number = Number.parseFloat(trimmed);
      return trimmed.endsWith('ms') ? number : number * 1000;
    });
  });
}

/** Assert every transition duration is the reduced-motion 0.001ms value. */
async function expectReducedTransition(page: Page, label: string): Promise<void> {
  const durations = await transitionDurationsMs(page, '.settings-switch__track');
  expect(durations.length, `${label}: a transition must be declared`).toBeGreaterThan(0);
  for (const duration of durations) {
    expect(
      duration,
      `${label}: every transition must collapse to ${REDUCED_DURATION_MS}ms`,
    ).toBeLessThanOrEqual(REDUCED_DURATION_MS + REDUCED_DURATION_TOLERANCE_MS);
  }
}

/** Assert the representative transition keeps its normal duration. */
async function expectNormalTransition(page: Page, label: string): Promise<void> {
  const durations = await transitionDurationsMs(page, '.settings-switch__track');
  expect(durations.length, `${label}: a transition must be declared`).toBeGreaterThan(0);
  for (const duration of durations) {
    expect(
      duration,
      `${label}: transitions must keep their declared duration`,
    ).toBeGreaterThan(100);
  }
}

/** Assert every settings control has a 44px target and an accessible name. */
async function expectControlTargetsAndNames(
  page: Page,
  label: string,
): Promise<void> {
  const enterSettings = page.getByTestId('enter-settings');
  await expect(enterSettings, `${label}: settings entry must be visible`).toBeVisible();
  await expect(enterSettings, `${label}: settings entry accessible name`).toHaveAccessibleName(
    '设置',
  );
  await expectTouchTarget(enterSettings, `${label}: enter-settings`);

  const sound = page.getByTestId('settings-sound');
  await expect(sound, `${label}: sound switch accessible name`).toHaveAccessibleName(
    '音效',
  );
  await expectTouchTarget(sound, `${label}: settings-sound`);

  const volume = page.getByTestId('settings-volume');
  await expect(volume, `${label}: volume slider accessible name`).toHaveAccessibleName(
    '音量',
  );
  await expectTouchTarget(volume, `${label}: settings-volume`);

  for (const [testId, name] of [
    ['settings-motion-system', '跟随系统'],
    ['settings-motion-reduce', '始终减弱'],
  ] as const) {
    const radio = page.getByTestId(testId);
    await expect(radio, `${label}: ${testId} accessible name`).toHaveAccessibleName(
      name,
    );
    // The real radio is visually hidden; its wrapping label is the touch target.
    const choice = page.locator('label', { has: radio });
    await expectTouchTarget(choice, `${label}: ${testId} choice target`);
  }

  const home = page.getByTestId('settings-home');
  await expect(home, `${label}: settings-home accessible name`).toHaveAccessibleName(
    '返回大厅',
  );
  await expectTouchTarget(home, `${label}: settings-home`);
}

/** Assert the controls and the header button agree on the expected settings. */
async function expectSettingsControls(
  page: Page,
  expected: { volume: string; motion: 'system' | 'reduce'; sound: 'on' | 'off' },
  label: string,
): Promise<void> {
  const sound = page.getByTestId('settings-sound');
  const soundOn = expected.sound === 'on';
  await expect(sound, `${label}: sound checked`).toBeChecked({ checked: soundOn });
  await expect(sound, `${label}: sound aria-checked`).toHaveAttribute(
    'aria-checked',
    String(soundOn),
  );
  await expect(page.getByTestId('sound-toggle'), `${label}: header sound-toggle`).toHaveAttribute(
    'aria-pressed',
    String(soundOn),
  );

  await expect(page.getByTestId('settings-volume'), `${label}: volume slider`).toHaveValue(
    expected.volume,
  );
  await expect(
    page.getByTestId('settings-volume-value'),
    `${label}: volume output`,
  ).toHaveText(expected.volume);

  const reduce = expected.motion === 'reduce';
  await expect(
    page.getByTestId('settings-motion-system'),
    `${label}: motion system radio`,
  ).toBeChecked({ checked: !reduce });
  await expect(
    page.getByTestId('settings-motion-reduce'),
    `${label}: motion reduce radio`,
  ).toBeChecked({ checked: reduce });
}

/** Assert the persisted settings and the controls agree. */
async function expectPersistedSettings(
  page: Page,
  expected: { volume: string; motion: 'system' | 'reduce'; sound: 'on' | 'off' },
  label: string,
): Promise<void> {
  expect(
    await readSetting(page, STORAGE_KEYS.volume),
    `${label}: settings.volume`,
  ).toBe(expected.volume);
  expect(
    await readSetting(page, STORAGE_KEYS.motion),
    `${label}: settings.motion`,
  ).toBe(expected.motion);
  expect(
    await readSetting(page, STORAGE_KEYS.sound),
    `${label}: settings.sound`,
  ).toBe(expected.sound);
  await expectSettingsControls(page, expected, label);
}

/** Click the visible motion choice wrapping one hidden radio. */
async function chooseMotion(
  page: Page,
  value: 'system' | 'reduce',
): Promise<void> {
  await page
    .locator('label', { has: page.getByTestId(`settings-motion-${value}`) })
    .click();
  await expect(page.getByTestId(`settings-motion-${value}`)).toBeChecked();
}

/** Click the visible sound switch wrapping the hidden checkbox. */
async function toggleSoundSwitch(page: Page): Promise<void> {
  await page.locator('label.settings-switch').click();
}

/** Read the settings keys currently stored in this fresh browser context. */
function readAppStorage(
  page: Page,
): Promise<Array<readonly [string, string]>> {
  return page.evaluate(() => {
    const entries: Array<readonly [string, string]> = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      const value = key === null ? null : localStorage.getItem(key);
      if (key !== null && value !== null) {
        entries.push([key, value] as const);
      }
    }
    return entries.sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
  });
}

/** Read the computed root font size in CSS pixels. */
function rootFontSizePx(page: Page): Promise<number> {
  return page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
  );
}

/** Read the computed font size of the representative settings-page lede. */
function representativeFontSizePx(page: Page): Promise<number> {
  return page
    .locator('.settings-page__lede')
    .evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).fontSize),
    );
}

/** Assert the persisted text-scale key is the only stored app key. */
async function expectOnlyTextScaleStored(
  page: Page,
  tier: TextScaleTier,
  label: string,
): Promise<void> {
  expect(await readAppStorage(page), `${label}: stored settings keys`).toEqual([
    [STORAGE_KEYS.textScale, tier],
  ]);
}

/** Assert one text-scale tier's root attribute, root size, text scale and radios. */
async function expectTextScaleState(
  page: Page,
  tier: TextScaleTier,
  label: string,
  checkStorage = true,
): Promise<void> {
  const expected = TEXT_SCALE_TIERS.find((entry) => entry.tier === tier);
  if (expected === undefined) {
    throw new Error(`unknown text scale tier: ${tier}`);
  }
  await expect(
    page.locator('html'),
    `${label}: root data-text-scale`,
  ).toHaveAttribute('data-text-scale', tier);
  await expect.poll(
    () => rootFontSizePx(page),
    { message: `${label}: root font size` },
  ).toBe(expected.rootPx);
  await expect.poll(
    () => representativeFontSizePx(page),
    { message: `${label}: representative lede font size` },
  ).toBeCloseTo(expected.rootPx * 0.95, 1);
  for (const entry of TEXT_SCALE_TIERS) {
    await expect(
      page.getByTestId(entry.testId),
      `${label}: ${entry.testId} checked`,
    ).toBeChecked({ checked: entry.tier === tier });
  }
  if (checkStorage) {
    await expectOnlyTextScaleStored(page, tier, label);
  }
}

/** Assert the legend, labels and group association of the 正文大小 fieldset. */
async function expectTextScaleSemantics(page: Page, label: string): Promise<void> {
  await expect(
    page.locator('fieldset.settings-text-scale legend'),
    `${label}: text scale legend`,
  ).toHaveText('正文大小');
  for (const entry of TEXT_SCALE_TIERS) {
    const radio = page.getByTestId(entry.testId);
    await expect(
      radio,
      `${label}: ${entry.testId} accessible name`,
    ).toHaveAccessibleName(entry.label);
    const association = await radio.evaluate((element) => {
      const input = element as HTMLInputElement;
      const fieldset = input.closest('fieldset');
      return {
        id: input.id,
        name: input.name,
        labelFor: Array.from(input.labels ?? []).map((item) =>
          item.getAttribute('for'),
        ),
        labelText: Array.from(input.labels ?? []).map(
          (item) => item.textContent?.trim() ?? '',
        ),
        fieldsetClass: fieldset?.className ?? '',
        legendText: fieldset?.querySelector('legend')?.textContent?.trim() ?? '',
      };
    });
    expect(association.id, `${label}: ${entry.testId} id`).not.toBe('');
    expect(
      association.labelFor,
      `${label}: ${entry.testId} label for`,
    ).toEqual([association.id]);
    expect(
      association.labelText,
      `${label}: ${entry.testId} label text`,
    ).toEqual([entry.label]);
    expect(association.name, `${label}: ${entry.testId} radio group`).toBe(
      'settings-text-scale',
    );
    expect(
      association.fieldsetClass,
      `${label}: ${entry.testId} fieldset`,
    ).toBe('settings-text-scale');
    expect(
      association.legendText,
      `${label}: ${entry.testId} legend`,
    ).toBe('正文大小');
  }
}

/** Click the visible radio row wrapping one hidden text-scale radio. */
async function chooseTextScale(
  page: Page,
  tier: TextScaleTier,
): Promise<void> {
  const entry = TEXT_SCALE_TIERS.find((candidate) => candidate.tier === tier);
  if (entry === undefined) {
    throw new Error(`unknown text scale tier: ${tier}`);
  }
  await page
    .locator('label', { has: page.getByTestId(entry.testId) })
    .click();
  await expect(page.getByTestId(entry.testId)).toBeChecked();
}

/** The test id of the currently focused element, if it has one. */
function activeTestId(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const element = document.activeElement;
    return element instanceof HTMLElement
      ? element.getAttribute('data-testid')
      : null;
  });
}

/** Move keyboard focus to the checked text-scale radio with real Tab presses. */
async function focusTextScaleRadioByTab(page: Page): Promise<Locator> {
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
  });
  const radioIds = new Set(TEXT_SCALE_TIERS.map((entry) => entry.testId));
  for (let presses = 0; presses <= 80; presses += 1) {
    const active = await activeTestId(page);
    if (active !== null && radioIds.has(active)) {
      return page.getByTestId(active);
    }
    await page.keyboard.press('Tab');
  }
  const active = await activeTestId(page);
  throw new Error(`Tab did not reach a 正文大小 radio (active: ${active})`);
}

/** Assert the visible dot of the focused radio shows the focus outline. */
async function expectTextScaleFocusRing(
  page: Page,
  testId: string,
  label: string,
): Promise<void> {
  await expect
    .poll(() => activeTestId(page), { message: `${label}: focused radio` })
    .toBe(testId);
  const style = await page.getByTestId(testId).evaluate((element) => {
    const dot = element.parentElement?.querySelector('.settings-choice__dot');
    if (!(dot instanceof HTMLElement)) {
      return null;
    }
    const computed = getComputedStyle(dot);
    return {
      outlineStyle: computed.outlineStyle,
      outlineWidth: Number.parseFloat(computed.outlineWidth),
      outlineColor: computed.outlineColor,
    };
  });
  expect(style, `${label}: the radio dot must exist`).not.toBeNull();
  if (style === null) {
    return;
  }
  expect(style.outlineStyle, `${label}: focus outline style`).not.toBe('none');
  expect(style.outlineWidth, `${label}: focus outline width`)
    .toBeGreaterThanOrEqual(2);
  expect(style.outlineColor, `${label}: focus outline colour`).not.toBe(
    'rgba(0, 0, 0, 0)',
  );
}

/** Assert keyboard focus follows the selected radio after an arrow switch. */
async function expectTextScaleFocused(
  page: Page,
  testId: string,
  label: string,
): Promise<void> {
  await expect
    .poll(() => activeTestId(page), { message: `${label}: focused radio` })
    .toBe(testId);
}

/** Assert every 正文大小 radio row keeps the 44px minimum hit target. */
async function expectTextScaleTargets(page: Page, label: string): Promise<void> {
  for (const entry of TEXT_SCALE_TIERS) {
    // The real radio is visually hidden; its wrapping label row is the touch
    // target, matching the existing motion radio contract.
    await expectTouchTarget(
      page.locator('label', { has: page.getByTestId(entry.testId) }),
      `${label}: ${entry.testId} hit target`,
    );
  }
}

/**
 * Assert the 正文大小 card and its radios do not overlap any sibling card or
 * the settings return entry and that the card itself stays inside the active
 * viewport at the current tier. Rects stay viewport-relative so the card
 * bounds compare directly with `document.documentElement.clientWidth`.
 */
async function expectTextScaleNoOverlap(page: Page, label: string): Promise<void> {
  const result = await page.evaluate(() => {
    interface LayoutRect {
      readonly left: number;
      readonly top: number;
      readonly right: number;
      readonly bottom: number;
    }
    const rectOf = (element: Element): LayoutRect => {
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      };
    };
    const overlaps = (left: LayoutRect, right: LayoutRect): boolean =>
      left.left < right.right &&
      left.right > right.left &&
      left.top < right.bottom &&
      left.bottom > right.top;
    const fieldset = document.querySelector('fieldset.settings-text-scale');
    const textCard = fieldset?.closest('.settings-card') ?? null;
    if (fieldset === null || textCard === null) {
      return {
        missing: true,
        collisions: [] as string[],
        overflows: [] as string[],
      };
    }
    const obstacles: Array<{ name: string; rect: LayoutRect }> = [];
    const cards = Array.from(document.querySelectorAll('.settings-card'));
    cards.forEach((card, index) => {
      if (card !== textCard) {
        obstacles.push({ name: `settings-card-${index}`, rect: rectOf(card) });
      }
    });
    const home = document.querySelector('[data-testid="settings-home"]');
    if (home !== null) {
      obstacles.push({ name: 'settings-home', rect: rectOf(home) });
    }
    const collisions: string[] = [];
    const overflows: string[] = [];
    const viewportWidth = document.documentElement.clientWidth;
    const textCardRect = rectOf(textCard);
    if (
      textCardRect.left < -1 ||
      textCardRect.right > viewportWidth + 1
    ) {
      overflows.push(
        `text-scale-card spans ${textCardRect.left.toFixed(1)}..${textCardRect.right.toFixed(1)} in ${viewportWidth}px`,
      );
    }
    if (textCard.scrollWidth > textCard.clientWidth + 1) {
      overflows.push(
        `text-scale-card content overflows (${textCard.scrollWidth}px > ${textCard.clientWidth}px)`,
      );
    }
    for (const obstacle of obstacles) {
      if (overlaps(textCardRect, obstacle.rect)) {
        collisions.push(`text-scale-card overlaps ${obstacle.name}`);
      }
    }
    for (const testId of [
      'settings-text-normal',
      'settings-text-large',
      'settings-text-xlarge',
    ]) {
      const radio = document.querySelector(`[data-testid="${testId}"]`);
      if (radio === null) {
        collisions.push(`${testId} is missing`);
        continue;
      }
      const radioRect = rectOf(radio);
      if (radioRect.left < -1 || radioRect.right > viewportWidth + 1) {
        overflows.push(
          `${testId} spans ${radioRect.left.toFixed(1)}..${radioRect.right.toFixed(1)} in ${viewportWidth}px`,
        );
      }
      for (const obstacle of obstacles) {
        if (overlaps(radioRect, obstacle.rect)) {
          collisions.push(`${testId} overlaps ${obstacle.name}`);
        }
      }
    }
    return { missing: false, collisions, overflows };
  });
  expect(result.missing, `${label}: the text scale card must exist`).toBe(false);
  expect(result.collisions, `${label}: text scale layout collisions`).toEqual(
    [],
  );
  expect(result.overflows, `${label}: text scale card overflow`).toEqual([]);
}

/**
 * Shared settings cases.
 *
 * Four cases per project: the full closed loop (defaults, edits, reload,
 * header sync, 320 x 640 layout), the effective motion matrix, the effective
 * volume observed through the recording AudioContext stub, and the 正文大小
 * three-tier text-scale flow.
 */
export function defineSettingsCases(): void {
  test.describe('settings closed loop', () => {
    test('lobby top bar enters settings, edits persist, and the page fits 320x640', async ({
      page,
    }) => {
      test.setTimeout(120_000);

      const consoleErrors = watchConsole(page);
      await installNetworkProbe(page);

      await page.goto('/');
      await expectLobby(page);
      await expectNoHorizontalScroll(page, 'the lobby at the project viewport');
      const entry = page.getByTestId('enter-settings');
      await expect(entry, 'the lobby needs one settings entry').toHaveCount(1);
      await expect(entry, 'the settings entry must be visible').toBeVisible();
      await expect(entry, 'the settings entry must open #/settings').toHaveAttribute(
        'href',
        '#/settings',
      );
      await expect(entry, 'the settings entry accessible name').toHaveAccessibleName(
        '设置',
      );
      await expectTouchTarget(entry, 'the lobby settings entry');
      await expectNoNetworkCalls(page, 'loading the lobby');
      await verifyNetworkProbe(page);

      await entry.click();
      await expectSettingsPage(page);
      await expectNoNetworkCalls(page, 'the lobby → #/settings leg');
      await expectNoHorizontalScroll(page, 'the #/settings page at the project viewport');
      await expectControlTargetsAndNames(page, 'default settings');
      await expectSettingsControls(
        page,
        { volume: '100', motion: 'system', sound: 'on' },
        'default settings',
      );
      for (const [name, key] of Object.entries(STORAGE_KEYS)) {
        expect(
          await readSetting(page, key),
          `default settings.${name} must not be written on read`,
        ).toBeNull();
      }
      await expect(page.getByTestId('settings-home')).toHaveAttribute('href', '#/');
      await expect(page.getByTestId('settings-home')).toHaveText('返回大厅');

      // Change all three controls through the real settings page.
      await setRangeByKeyboard(page, 'settings-volume', 50);
      await chooseMotion(page, 'reduce');
      await toggleSoundSwitch(page);
      await expectPersistedSettings(
        page,
        { volume: '50', motion: 'reduce', sound: 'off' },
        'after edits',
      );
      await expectNoNetworkCalls(page, 'editing settings');

      // Reload the settings route: the stored values must survive.
      await page.reload();
      await expectSettingsPage(page);
      await expectPersistedSettings(
        page,
        { volume: '50', motion: 'reduce', sound: 'off' },
        'after reload',
      );
      await expectControlTargetsAndNames(page, 'after reload');
      await expectNoNetworkCalls(page, 'reloading the settings page');
      await verifyNetworkProbe(page);

      // The header sound toggle and the settings switch stay in sync, and
      // either side can change the shared preference.
      const soundToggle = page.getByTestId('sound-toggle');
      await soundToggle.click();
      await expectPersistedSettings(
        page,
        { volume: '50', motion: 'reduce', sound: 'on' },
        'header sound toggle turns sound on',
      );
      await toggleSoundSwitch(page);
      await expectPersistedSettings(
        page,
        { volume: '50', motion: 'reduce', sound: 'off' },
        'settings switch turns sound off',
      );
      await expectNoNetworkCalls(page, 'sound toggle sync');

      // The return link goes back to the lobby.
      await page.getByTestId('settings-home').click();
      await expectLobby(page);
      await expect(page).toHaveURL(/#\/$/);
      await expectNoHorizontalScroll(page, 'the lobby after returning');
      await expectNoNetworkCalls(page, 'the #/settings → lobby leg');

      // Second leg at the documented 320 x 640 minimum.
      await page.setViewportSize(NARROW_VIEWPORT);
      await expect
        .poll(() => page.evaluate(() => window.innerWidth))
        .toBe(NARROW_VIEWPORT.width);
      await expectNoHorizontalScroll(page, 'the 320x640 lobby');
      const narrowEntry = page.getByTestId('enter-settings');
      await expect(narrowEntry).toBeVisible();
      await expectTouchTarget(narrowEntry, 'the 320x640 lobby settings entry');
      await narrowEntry.click();
      await expectSettingsPage(page);
      await expectNoHorizontalScroll(page, 'the 320x640 #/settings page');
      await expectControlTargetsAndNames(page, 'the 320x640 #/settings page');
      await expectPersistedSettings(
        page,
        { volume: '50', motion: 'reduce', sound: 'off' },
        'the 320x640 #/settings page',
      );
      await expectNoNetworkCalls(page, 'the 320x640 lobby → #/settings leg');

      await page.getByTestId('settings-home').click();
      await expectLobby(page);
      await expectNoHorizontalScroll(page, 'the 320x640 lobby after returning');
      await expectNoNetworkCalls(page, 'the whole 320x640 settings closed loop');

      expect(consoleErrors, 'settings page console errors').toEqual([]);
    });

    test('motion preference drives root data-motion and reduced transitions', async ({
      page,
    }) => {
      test.setTimeout(120_000);

      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.goto('/#/settings');
      await expectSettingsPage(page);

      // motion=system + media no-preference: no reduced motion.
      await expect(page.locator('html')).toHaveAttribute('data-motion', 'system');
      await expect(page.getByTestId('settings-motion-system')).toBeChecked();
      await expectNormalTransition(page, 'system + no-preference');

      // motion=system + media reduce: the system preference applies immediately.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
      await expect(page.getByTestId('settings-motion-system')).toBeChecked();
      await expectReducedTransition(page, 'system + media reduce');

      // motion=reduce + media no-preference: the stored choice applies even when
      // the system preference is no-preference.
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect(page.locator('html')).toHaveAttribute('data-motion', 'system');
      await chooseMotion(page, 'reduce');
      await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
      await expect(page.getByTestId('settings-motion-reduce')).toBeChecked();
      expect(
        await readSetting(page, STORAGE_KEYS.motion),
        'settings.motion after choosing reduce',
      ).toBe('reduce');
      await expectReducedTransition(page, 'reduce + no-preference');

      // motion=reduce + media reduce: both paths agree on reduce.
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');
      await expectReducedTransition(page, 'reduce + media reduce');

      // Switching back to system under media no-preference restores normal
      // transitions without a reload.
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await chooseMotion(page, 'system');
      await expect(page.locator('html')).toHaveAttribute('data-motion', 'system');
      expect(
        await readSetting(page, STORAGE_KEYS.motion),
        'settings.motion after choosing system',
      ).toBe('system');
      await expectNormalTransition(page, 'back to system + no-preference');
    });

    test('正文大小 three tiers drive root data-text-scale, persist and fit 320x640', async ({
      page,
    }) => {
      test.setTimeout(180_000);

      const consoleErrors = watchConsole(page);
      await installNetworkProbe(page);

      await page.goto('/#/settings');
      await expectSettingsPage(page);
      await verifyNetworkProbe(page);

      // Fresh settings default to 标准: normal root attribute, 16px root and
      // no stored key until the user actually changes the tier.
      await expect(page.locator('html')).toHaveAttribute(
        'data-text-scale',
        'normal',
      );
      await expectTextScaleState(
        page,
        'normal',
        'default text scale',
        false,
      );
      expect(
        await readAppStorage(page),
        'reading the default text scale must not write a key',
      ).toEqual([]);
      await expectTextScaleSemantics(page, 'default text scale');

      // 大: immediate root attribute / 20px root / proportional lede text and
      // only the settings.textScale key in storage.
      await chooseTextScale(page, 'large');
      await expectTextScaleState(page, 'large', 'after choosing 大');
      await page.reload();
      await expectSettingsPage(page);
      await expectTextScaleState(page, 'large', 'after reloading 大');

      // 特大: immediate root attribute / 24px root / proportional lede text and
      // the same single stored key.
      await chooseTextScale(page, 'xlarge');
      await expectTextScaleState(page, 'xlarge', 'after choosing 特大');
      await page.reload();
      await expectSettingsPage(page);
      await expectTextScaleState(page, 'xlarge', 'after reloading 特大');

      // Keyboard: Tab reaches the checked radio, the dot shows a visible focus
      // ring, and arrow keys move the selection through every tier.
      const focusedRadio = await focusTextScaleRadioByTab(page);
      const focusedId = await focusedRadio.getAttribute('data-testid');
      expect(focusedId, 'Tab must focus the checked 特大 radio').toBe(
        'settings-text-xlarge',
      );
      await expectTextScaleFocusRing(page, 'settings-text-xlarge', '特大 radio');
      await page.keyboard.press('ArrowLeft');
      await expectTextScaleState(page, 'large', 'ArrowLeft to 大');
      await expectTextScaleFocused(page, 'settings-text-large', 'ArrowLeft to 大');
      await page.keyboard.press('ArrowLeft');
      await expectTextScaleState(page, 'normal', 'ArrowLeft to 标准');
      await expectTextScaleFocused(
        page,
        'settings-text-normal',
        'ArrowLeft to 标准',
      );
      // The explicit normal selection is persisted too: reloading keeps the
      // stored key, the radio, the root attribute and the 16px root.
      await page.reload();
      await expectSettingsPage(page);
      await expectTextScaleState(page, 'normal', 'after reloading 标准');
      await focusTextScaleRadioByTab(page);
      await expectTextScaleFocusRing(
        page,
        'settings-text-normal',
        '标准 radio after reload',
      );
      await page.keyboard.press('ArrowRight');
      await expectTextScaleState(page, 'large', 'ArrowRight to 大');
      await expectTextScaleFocused(page, 'settings-text-large', 'ArrowRight to 大');
      await page.keyboard.press('ArrowRight');
      await expectTextScaleState(page, 'xlarge', 'ArrowRight to 特大');
      await expectTextScaleFocused(
        page,
        'settings-text-xlarge',
        'ArrowRight to 特大',
      );

      // 320 x 640: the default tier keeps the no-horizontal-scroll contract;
      // every tier keeps >=44px radio hit targets while the text-scale card
      // itself never overflows or overlaps another card or the return entry.
      // The xlarge header/nav overflow belongs to a follow-up (#2398) and is
      // deliberately not asserted here.
      await page.setViewportSize(NARROW_VIEWPORT);
      await expect
        .poll(() => page.evaluate(() => window.innerWidth))
        .toBe(NARROW_VIEWPORT.width);
      for (const tier of ['normal', 'large', 'xlarge'] as const) {
        await chooseTextScale(page, tier);
        await expectTextScaleState(page, tier, `320x640 ${tier}`);
        if (tier === 'normal') {
          await expectNoHorizontalScroll(
            page,
            'the 320x640 settings page (normal)',
          );
        }
        await expectTextScaleTargets(page, `320x640 ${tier}`);
        await expectTextScaleNoOverlap(page, `320x640 ${tier}`);
      }
      await expectTextScaleSemantics(page, '320x640 特大');

      await expectNoNetworkCalls(page, 'the whole 正文大小 flow');
      expect(consoleErrors, '正文大小 console errors').toEqual([]);
    });

    test('effective volume sets AudioContext gain and mutes at zero', async ({
      page,
    }) => {
      test.setTimeout(120_000);

      await installAudioProbe(page);
      await page.goto('/#/settings');
      await expectSettingsPage(page);
      await expectSettingsControls(
        page,
        { volume: '100', motion: 'system', sound: 'on' },
        'fresh audio settings',
      );
      for (const key of Object.values(STORAGE_KEYS)) {
        expect(
          await readSetting(page, key),
          'fresh settings must not write defaults on read',
        ).toBeNull();
      }

      // The header sound toggle plays the real `blip` through AudioService.
      // At volume 100 it creates one oscillator whose gain envelope peaks at
      // the full tone gain.
      await resetAudioProbe(page);
      await page.getByTestId('sound-toggle').click();
      await page.getByTestId('sound-toggle').click();
      const at100 = await readAudioProbe(page);
      expect(at100.oscillators, 'volume 100 creates one blip oscillator').toBe(1);
      expect(at100.gainPeaks, 'volume 100 records one blip gain').toHaveLength(1);
      const peak100 = at100.gainPeaks[0] ?? 0;
      expect(peak100, 'volume 100 gain must be positive').toBeGreaterThan(0);

      // Volume 50 through the settings slider: the same blip peaks at half.
      await setRangeByKeyboard(page, 'settings-volume', 50);
      expect(
        await readSetting(page, STORAGE_KEYS.volume),
        'settings.volume after slider change',
      ).toBe('50');
      await resetAudioProbe(page);
      await page.getByTestId('sound-toggle').click();
      await page.getByTestId('sound-toggle').click();
      const at50 = await readAudioProbe(page);
      expect(at50.oscillators, 'volume 50 creates one blip oscillator').toBe(1);
      expect(at50.gainPeaks, 'volume 50 records one blip gain').toHaveLength(1);
      const peak50 = at50.gainPeaks[0] ?? 0;
      expect(
        peak50,
        `volume 50 gain (${peak50}) must be half of volume 100 (${peak100})`,
      ).toBeCloseTo(peak100 / 2, 6);

      // Volume 0: the same sound produces no oscillator at all.
      await setRangeByKeyboard(page, 'settings-volume', 0);
      expect(
        await readSetting(page, STORAGE_KEYS.volume),
        'settings.volume after muting',
      ).toBe('0');
      await resetAudioProbe(page);
      await page.getByTestId('sound-toggle').click();
      await page.getByTestId('sound-toggle').click();
      const atZero = await readAudioProbe(page);
      expect(atZero.oscillators, 'volume 0 must not create an oscillator').toBe(0);
      expect(atZero.gainPeaks, 'volume 0 must not create a gain envelope').toEqual([]);
      await expectSettingsControls(
        page,
        { volume: '0', motion: 'system', sound: 'on' },
        'after volume checks',
      );
      expect(
        await readSetting(page, STORAGE_KEYS.volume),
        'settings.volume after volume checks',
      ).toBe('0');
      expect(
        await readSetting(page, STORAGE_KEYS.sound),
        'settings.sound after toggling sound on',
      ).toBe('on');
    });
  });
}
