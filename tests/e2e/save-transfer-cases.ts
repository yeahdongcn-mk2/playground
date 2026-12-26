import { readFileSync } from 'node:fs';
import type { BrowserContextOptions, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { openRecords } from './records-page';
import { DAILY_RECORD_VERSION } from '../../src/share/daily-record';
import { REPORT_HISTORY_VERSION } from '../../src/share/report-history';
import {
  SAVE_FILE_APP,
  SAVE_FILE_FORMAT,
  SAVE_FILE_KEY_PREFIX,
  SAVE_FILE_VERSION,
} from '../../src/share/save-file';
import {
  BEST_SCORE_GAME_IDS,
  bestScoreStorageKey,
  type BestScoreGameId,
} from '../../src/share/best-scores';
import {
  DIFFICULTY_GAME_IDS,
  DIFFICULTY_TIERS,
  difficultyKey,
  expectDifficultyTier,
  type DifficultyTier,
} from './difficulty-e2e';
import { SETTINGS_STORAGE_KEYS } from '../../src/share/settings';

/**
 * Browser-level save transfer, shared by every Playwright project that wires
 * `defineSaveTransferCases()` in.
 *
 * The first case is the whole product story: context A starts with a real
 * `report.history`, a three-day `daily.history`, a `snake.highscore`, the four
 * games' `difficulty` preferences and all four games × three tiers of
 * `playground:v1:<gameId>.best.<difficulty>` keys, changes the three
 * `settings.volume` / `settings.motion` / `settings.sound` keys through the
 * real settings page, exports everything from `#/records` through the real
 * download path, and a brand-new context B with the same origin and empty
 * storage imports that exact file. B's `#/records`
 * then shows the imported record, the twelve `records-best-<gameId>-<difficulty>`
 * values match the imported per-tier keys item by item, `#/settings` shows the
 * imported volume / motion / sound preferences restored, `#/daily` shows the
 * imported three-day streak, all four game pages read the imported difficulty
 * preference back, the Snake page reads the imported tier selected by its
 * difficulty key back while the legacy key stays stored, and all stored keys
 * are byte-for-byte the exported values. The same context B
 * then imports a legacy save carrying only `snake.highscore` and `2048.best` to
 * prove normal-tier fallback only, and an invalid / negative save to prove every
 * best-score board value falls back to `0`; export, imports and readbacks stay
 * at zero network.
 *
 * The second case keeps proving the rejection contract from a populated store:
 * a truncated JSON file and a structurally valid file that carries a key
 * outside `playground:v1:` are both refused with their specific Chinese alert,
 * and every stored key stays byte-identical.
 *
 * Every page gets a fetch / XMLHttpRequest / WebSocket counter installed before
 * it boots, and each case self-tests those counters before measuring the flow,
 * so "zero network" means the probes ran, not that they were never exercised.
 *
 * `save-transfer.spec.ts` (desktop Chromium) only wires this function in; later
 * mobile and WebKit entries must do the same instead of copying an assertion.
 */

const NAMESPACE = SAVE_FILE_KEY_PREFIX;
const HISTORY_KEY = `${NAMESPACE}report.history`;
const DAILY_KEY = `${NAMESPACE}daily.history`;
const SCORE_KEY = `${NAMESPACE}snake.highscore`;

/** Noon UTC on the day the seeded daily records end; the transfer case pins to it. */
const FIXED_TIME = new Date('2026-12-09T12:00:00Z');
const TODAY = '2026-12-09';
/** Three consecutive days ending on {@link TODAY}, so the imported streak is 3. */
const DAILY_DATES = ['2026-12-09', '2026-12-08', '2026-12-07'] as const;
/** A plausible best score; the Snake page must read exactly this back. */
const HIGH_SCORE = 321;

const SNAKE_CARD = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 42,
  secondaryNumbers: [12.5, 3],
  timeLabel: '2026-12-09 12:00',
  accent: '#22d3ee',
} as const;

/** A real report-history payload, as `src/share/report-history.ts` writes it. */
const HISTORY_VALUE = JSON.stringify({
  version: REPORT_HISTORY_VERSION,
  entries: [{ at: Date.UTC(2026, 11, 9, 12, 0, 0), card: SNAKE_CARD }],
});

/** A real daily-record payload whose newest day is {@link TODAY}. */
const DAILY_VALUE = JSON.stringify({
  version: DAILY_RECORD_VERSION,
  entries: DAILY_DATES.map((date) => ({
    date,
    game: 'snake',
    card: { ...SNAKE_CARD, timeLabel: `${date} 12:00` },
  })),
});

const SCORE_VALUE = String(HIGH_SCORE);

/** One non-default tier per difficulty game, covering all three tiers. */
const DIFFICULTY_VALUES: Readonly<Record<(typeof DIFFICULTY_GAME_IDS)[number], DifficultyTier>> = {
  snake: 'easy',
  tetris: 'normal',
  '2048': 'hard',
  breakout: 'hard',
};

const DIFFICULTY_KEYS: Readonly<Record<string, string>> = Object.fromEntries(
  DIFFICULTY_GAME_IDS.map((gameId) => [
    difficultyKey(gameId),
    DIFFICULTY_VALUES[gameId],
  ]),
);

/** One distinct best score per game and tier, covering all 4 × 3 keys. */
const BEST_SCORE_VALUES: Readonly<
  Record<BestScoreGameId, Readonly<Record<DifficultyTier, number>>>
> = {
  snake: { easy: 101, normal: 654, hard: 901 },
  tetris: { easy: 112, normal: 223, hard: 334 },
  '2048': { easy: 445, normal: 556, hard: 667 },
  breakout: { easy: 778, normal: 889, hard: 990 },
};

type BestScoreBoard = Readonly<
  Record<BestScoreGameId, Readonly<Record<DifficultyTier, number>>>
>;

/** The Snake page must show the imported best score for its selected tier. */
const SNAKE_BEST_VALUE = String(
  BEST_SCORE_VALUES.snake[DIFFICULTY_VALUES.snake],
);

/** The 2048 legacy single best-score key, still owned by the save namespace. */
const LEGACY_2048_KEY = `${NAMESPACE}2048.best`;

function bestScoreKey(
  gameId: BestScoreGameId,
  difficulty: DifficultyTier,
): string {
  return `${NAMESPACE}${bestScoreStorageKey(gameId, difficulty)}`;
}

/** The twelve per-tier best-score keys exactly as they exist in context A. */
const BEST_SCORE_KEYS: Readonly<Record<string, string>> = Object.fromEntries(
  BEST_SCORE_GAME_IDS.flatMap((gameId) =>
    DIFFICULTY_TIERS.map((difficulty): readonly [string, string] => [
      bestScoreKey(gameId, difficulty),
      String(BEST_SCORE_VALUES[gameId][difficulty]),
    ]),
  ),
);

/** All transfer keys exactly as they exist in context A. */
const SEEDED_KEYS: Readonly<Record<string, string>> = {
  [HISTORY_KEY]: HISTORY_VALUE,
  [DAILY_KEY]: DAILY_VALUE,
  [SCORE_KEY]: SCORE_VALUE,
  ...DIFFICULTY_KEYS,
  ...BEST_SCORE_KEYS,
};

/** The three settings keys changed through the settings page before export. */
const SETTINGS_KEYS: Readonly<Record<string, string>> = {
  [`${NAMESPACE}${SETTINGS_STORAGE_KEYS.volume}`]: '37',
  [`${NAMESPACE}${SETTINGS_STORAGE_KEYS.motion}`]: 'reduce',
  [`${NAMESPACE}${SETTINGS_STORAGE_KEYS.sound}`]: 'off',
};

/** Everything context A exports: the seeded catalogue plus the settings keys. */
const TRANSFERRED_KEYS: Readonly<Record<string, string>> = {
  ...SEEDED_KEYS,
  ...SETTINGS_KEYS,
};

const TRANSFERRED_KEY_COUNT = Object.keys(TRANSFERRED_KEYS).length;

/** A legacy save carries only the two old single best-score keys. */
const LEGACY_SNAKE_SCORE = 4321;
const LEGACY_2048_SCORE = 8765;
const LEGACY_SAVE_KEYS: Readonly<Record<string, string>> = {
  [SCORE_KEY]: String(LEGACY_SNAKE_SCORE),
  [LEGACY_2048_KEY]: String(LEGACY_2048_SCORE),
};

const LEGACY_EXPECTED_BEST_SCORES: BestScoreBoard = {
  snake: { easy: 0, normal: LEGACY_SNAKE_SCORE, hard: 0 },
  tetris: { easy: 0, normal: 0, hard: 0 },
  '2048': { easy: 0, normal: LEGACY_2048_SCORE, hard: 0 },
  breakout: { easy: 0, normal: 0, hard: 0 },
};

const ZERO_BEST_SCORES: BestScoreBoard = {
  snake: { easy: 0, normal: 0, hard: 0 },
  tetris: { easy: 0, normal: 0, hard: 0 },
  '2048': { easy: 0, normal: 0, hard: 0 },
  breakout: { easy: 0, normal: 0, hard: 0 },
};

/** Non-canonical, non-numeric, negative and unsafe values all display as 0. */
const INVALID_BEST_SCORE_VALUES = [
  '-1',
  '-99',
  '',
  'abc',
  '1.5',
  ' 7 ',
  '9007199254740992',
] as const;

function invalidBestScoreSaveKeys(): Record<string, string> {
  const keys: Record<string, string> = {};
  let index = 0;
  for (const gameId of BEST_SCORE_GAME_IDS) {
    for (const difficulty of DIFFICULTY_TIERS) {
      keys[bestScoreKey(gameId, difficulty)] =
        INVALID_BEST_SCORE_VALUES[index % INVALID_BEST_SCORE_VALUES.length] ??
        '';
      index += 1;
    }
  }
  keys[SCORE_KEY] = '-5';
  keys[LEGACY_2048_KEY] = 'not-a-number';
  return keys;
}

const INVALID_SAVE_KEYS = invalidBestScoreSaveKeys();

interface SaveFileDocument {
  readonly format: string;
  readonly version: number;
  readonly app: string;
  readonly exportedAt: number;
  readonly keys: Record<string, string>;
}

/** Build one real save document, including deliberately bad key sets. */
function saveFileText(keys: Readonly<Record<string, string>>): string {
  const saveDocument: SaveFileDocument = {
    format: SAVE_FILE_FORMAT,
    version: SAVE_FILE_VERSION,
    app: SAVE_FILE_APP,
    exportedAt: Date.UTC(2026, 11, 9, 12, 0, 0),
    keys: { ...keys },
  };
  return JSON.stringify(saveDocument);
}

type StorageSnapshot = ReadonlyArray<readonly [string, string]>;

interface SelectedFile {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}

/** Write the seeded keys before any app script runs on every navigation. */
async function seedStorage(
  page: Page,
  values: Readonly<Record<string, string>>,
): Promise<void> {
  await page.addInitScript((entries) => {
    for (const [key, value] of entries) {
      localStorage.setItem(key, value);
    }
  }, Object.entries(values));
}

/**
 * Every localStorage entry whose key starts with `prefix`, in stable key order.
 *
 * The default empty prefix snapshots the whole store, which is what the
 * rejection case needs; passing {@link NAMESPACE} reads only the keys a save
 * file owns.
 */
async function readStorageSnapshot(
  page: Page,
  prefix = '',
): Promise<StorageSnapshot> {
  return page.evaluate((keyPrefix) => {
    const entries: Array<[string, string]> = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key === null || !key.startsWith(keyPrefix)) {
        continue;
      }
      entries.push([key, localStorage.getItem(key) ?? '']);
    }
    entries.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return entries;
  }, prefix);
}

/** The snapshot shape {@link seedStorage} should produce, in stable order. */
function expectedSnapshot(
  values: Readonly<Record<string, string>>,
): StorageSnapshot {
  return Object.entries(values).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

interface NetworkProbeState {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface NetworkProbeWindow extends Window {
  __saveTransferNetworkProbe?: NetworkProbeState;
}

/** Count fetch, XMLHttpRequest and WebSocket from before the app boots. */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe: NetworkProbeState = {
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    };
    (window as unknown as NetworkProbeWindow).__saveTransferNetworkProbe = probe;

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

function readNetworkProbe(page: Page): Promise<NetworkProbeState> {
  return page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow)
      .__saveTransferNetworkProbe;
    if (!probe) {
      throw new Error('the save-transfer network probe is not installed');
    }
    return {
      fetch: probe.fetch,
      xhr: probe.xhr,
      websocket: probe.websocket,
      urls: [...probe.urls],
    };
  });
}

/** Clear counters so only the driven flow is measured. */
async function resetNetworkProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe = (window as unknown as NetworkProbeWindow)
      .__saveTransferNetworkProbe;
    if (!probe) {
      throw new Error('the save-transfer network probe is not installed');
    }
    probe.fetch = 0;
    probe.xhr = 0;
    probe.websocket = 0;
    probe.urls.length = 0;
  });
}

/**
 * Prove the counters are wired before the measured window starts: a `data:`
 * fetch, an XHR open and a syntactically invalid WebSocket URL exercise all
 * three wrappers without touching the network.
 */
async function verifyNetworkProbe(page: Page): Promise<void> {
  await resetNetworkProbe(page);
  await page.evaluate(async () => {
    await fetch('data:text/plain,save-transfer-network-probe').catch(
      () => undefined,
    );
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,save-transfer-network-probe');
    } catch {
      // Counting happens in `open`; a rejected data: URL still proves it ran.
    }
    try {
      // Invalid on purpose: the proxy counts the construction before the
      // browser rejects the URL, so no connection is attempted.
      new WebSocket('not-a-url');
    } catch {
      // The constructor throw is expected and is why no socket escapes.
    }
  });
  const probe = await readNetworkProbe(page);
  expect(
    probe.fetch,
    'the fetch probe must count the self-test fetch',
  ).toBe(1);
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

/** Open the records page with the network probe, seed and self-test installed. */
async function openSeededTransferPage(page: Page): Promise<void> {
  await installNetworkProbe(page);
  await seedStorage(page, SEEDED_KEYS);
  await openRecords(page);
  await expect(page.getByTestId('records-entry')).toHaveCount(1);
  await verifyNetworkProbe(page);
}

/**
 * Change volume, motion and sound through the real settings page so the app
 * writes the three `settings.*` keys itself before the export.
 */
async function changeTransferSettings(page: Page): Promise<void> {
  await page.goto('/#/settings');
  await expect(page.getByTestId('settings-page')).toBeVisible();
  const volume = page.getByTestId('settings-volume');
  await volume.focus();
  await volume.press('Home');
  for (let step = 0; step < 37; step += 1) {
    await volume.press('ArrowRight');
  }
  await page
    .locator('label', { has: page.getByTestId('settings-motion-reduce') })
    .click();
  await page.locator('label.settings-switch').click();
  await expect(page.getByTestId('settings-volume-value')).toHaveText('37');
  await expect(page.getByTestId('settings-motion-reduce')).toBeChecked();
  await expect(page.getByTestId('settings-sound')).not.toBeChecked();
  for (const [key, value] of expectedSnapshot(SETTINGS_KEYS)) {
    expect(
      await page.evaluate((storageKey) => localStorage.getItem(storageKey), key),
      `${key} after the settings edit`,
    ).toBe(value);
  }
  await expectNoNetworkCalls(page, 'context A settings edit');
}

interface CapturedSave {
  readonly filename: string;
  readonly text: string;
}

/** Click 「导出存档」 and read the real browser download as text. */
async function captureExportDownload(page: Page): Promise<CapturedSave> {
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('save-export').click();
  const download = await downloadPromise;
  expect(await download.failure()).toBeNull();

  const downloadPath = await download.path();
  if (downloadPath === null) {
    throw new Error('the save export download has no local path');
  }
  return {
    filename: download.suggestedFilename(),
    text: readFileSync(downloadPath, 'utf8'),
  };
}

/** Select one file through the records page's hidden file input. */
async function importThroughInput(
  page: Page,
  file: SelectedFile,
): Promise<void> {
  await page.setInputFiles('[data-testid="save-import-input"]', file);
}

/** Import a save document through the real input and confirmation dialog. */
async function importSaveKeys(
  page: Page,
  filename: string,
  keys: Readonly<Record<string, string>>,
): Promise<void> {
  const keyCount = Object.keys(keys).length;
  await importThroughInput(page, {
    name: filename,
    mimeType: 'application/json',
    buffer: Buffer.from(saveFileText(keys), 'utf8'),
  });
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(
    `将用存档里的 ${keyCount} 个键整份覆盖本机数据`,
  );
  await page.getByTestId('save-import-confirm').click();
  await expect(page.getByTestId('save-import-status')).toHaveText(
    `已导入 ${keyCount} 个键`,
  );
  await expect(page.getByTestId('save-import-overlay')).toHaveCount(0);
}

/** Assert all twelve rendered best-score values match the expected board. */
async function expectBestScoreBoard(
  page: Page,
  expected: BestScoreBoard,
): Promise<void> {
  for (const gameId of BEST_SCORE_GAME_IDS) {
    for (const difficulty of DIFFICULTY_TIERS) {
      await expect(
        page.getByTestId(`records-best-${gameId}-${difficulty}`),
        `records best score for ${gameId} ${difficulty}`,
      ).toHaveText(String(expected[gameId][difficulty]));
    }
  }
}

/**
 * Build the context B options from the running project.
 *
 * The new context is outside the built-in `page` fixture, so it must repeat the
 * project's base URL, viewport and device flags itself; a later mobile entry
 * then gets the same viewport and touch flags as the project it belongs to.
 * The timezone is pinned so `#/daily` always derives {@link TODAY}.
 */
function cleanContextOptions(): BrowserContextOptions {
  const use = test.info().project.use;
  const baseURL = use.baseURL;
  if (typeof baseURL !== 'string') {
    throw new Error('the Playwright project must define a baseURL');
  }

  const options: BrowserContextOptions = { baseURL, timezoneId: 'UTC' };
  if (use.viewport) {
    options.viewport = use.viewport;
  }
  if (typeof use.deviceScaleFactor === 'number') {
    options.deviceScaleFactor = use.deviceScaleFactor;
  }
  if (typeof use.isMobile === 'boolean') {
    options.isMobile = use.isMobile;
  }
  if (typeof use.hasTouch === 'boolean') {
    options.hasTouch = use.hasTouch;
  }
  if (typeof use.userAgent === 'string') {
    options.userAgent = use.userAgent;
  }
  if (typeof use.reducedMotion === 'string') {
    options.reducedMotion = use.reducedMotion;
  }
  if (typeof use.locale === 'string') {
    options.locale = use.locale;
  }
  if (typeof use.colorScheme === 'string') {
    options.colorScheme = use.colorScheme;
  }
  if (use.serviceWorkers === 'allow' || use.serviceWorkers === 'block') {
    options.serviceWorkers = use.serviceWorkers;
  }
  // `storageState` is deliberately not copied: context B must start with empty
  // storage, which is the premise of the transfer case.
  return options;
}

export function defineSaveTransferCases(): void {
  // Context A runs in the project's browser context, so pin the zone there too:
  // a future date-sensitive assertion must not depend on the CI host.
  test.use({ timezoneId: 'UTC' });

  test('exports from a seeded context and restores records, streak and tiered best scores in a clean context', async ({
    browser,
    page,
  }) => {
    test.slow();

    await page.clock.setFixedTime(FIXED_TIME);
    await openSeededTransferPage(page);
    await expect(page.getByTestId('records-entry')).toContainText('贪食蛇');
    await expectBestScoreBoard(page, BEST_SCORE_VALUES);
    await changeTransferSettings(page);
    await openRecords(page);
    await expect(page.getByTestId('records-entry')).toContainText('贪食蛇');
    const before = await readStorageSnapshot(page);
    expect(before, 'context A transfers the seeded keys plus settings').toEqual(
      expectedSnapshot(TRANSFERRED_KEYS),
    );

    const saved = await captureExportDownload(page);
    expect(saved.filename).toMatch(
      /^playground-arcade-save-\d{8}-\d{6}\.json$/,
    );
    const save = JSON.parse(saved.text) as SaveFileDocument;
    expect(save.format).toBe(SAVE_FILE_FORMAT);
    expect(save.version).toBe(SAVE_FILE_VERSION);
    expect(save.app).toBe(SAVE_FILE_APP);
    expect(Number.isInteger(save.exportedAt)).toBe(true);
    expect(Object.keys(save.keys).sort()).toEqual(
      Object.keys(TRANSFERRED_KEYS).sort(),
    );
    expect(Object.keys(save.keys)).toEqual(
      expect.arrayContaining([
        ...Object.keys(BEST_SCORE_KEYS),
        ...Object.keys(SETTINGS_KEYS),
      ]),
    );
    for (const [key, value] of expectedSnapshot(TRANSFERRED_KEYS)) {
      expect(save.keys[key], `exported value for ${key}`).toBe(value);
    }

    // Exporting is read-only: the seeded storage and records list stay put.
    expect(await readStorageSnapshot(page)).toEqual(before);
    await expect(page.getByTestId('records-entry')).toHaveCount(1);
    await expect(page.getByTestId('save-export-status')).toHaveText(
      `已导出 ${TRANSFERRED_KEY_COUNT} 个键`,
    );
    await expectNoNetworkCalls(page, 'context A export');

    // Context B is brand new: same origin, but no transferred key yet.
    const contextB = await browser.newContext(cleanContextOptions());
    const pageB = await contextB.newPage();
    const pageErrors: string[] = [];
    pageB.on('pageerror', (error) => pageErrors.push(error.message));
    try {
      await pageB.clock.setFixedTime(FIXED_TIME);
      await installNetworkProbe(pageB);
      await openRecords(pageB);
      await expect(pageB.getByTestId('records-empty')).toBeVisible();
      await expect(pageB.getByTestId('records-entry')).toHaveCount(0);
      expect(
        await readStorageSnapshot(pageB),
        'context B must start with empty storage',
      ).toEqual([]);
      for (const key of Object.keys(TRANSFERRED_KEYS)) {
        expect(
          await pageB.evaluate((storageKey) => localStorage.getItem(storageKey), key),
          `${key} must be empty before the import`,
        ).toBeNull();
      }

      await verifyNetworkProbe(pageB);

      await importThroughInput(pageB, {
        name: saved.filename,
        mimeType: 'application/json',
        buffer: Buffer.from(saved.text, 'utf8'),
      });
      const dialog = pageB.getByRole('alertdialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(
        `将用存档里的 ${TRANSFERRED_KEY_COUNT} 个键整份覆盖本机数据`,
      );
      await pageB.getByTestId('save-import-confirm').click();
      await expect(pageB.getByTestId('save-import-status')).toHaveText(
        `已导入 ${TRANSFERRED_KEY_COUNT} 个键`,
      );
      await expect(pageB.getByTestId('save-import-overlay')).toHaveCount(0);

      // The imported record is visible, and the stored namespace is exactly the
      // exported keys, byte-for-byte, including every tiered best score.
      await expect(pageB.getByTestId('records-entry')).toHaveCount(1);
      await expect(pageB.getByTestId('records-entry')).toContainText('贪食蛇');
      expect(await readStorageSnapshot(pageB, NAMESPACE)).toEqual(
        expectedSnapshot(TRANSFERRED_KEYS),
      );
      for (const [key, value] of expectedSnapshot(BEST_SCORE_KEYS)) {
        expect(
          await pageB.evaluate((storageKey) => localStorage.getItem(storageKey), key),
          `${key} must match the exported bytes`,
        ).toBe(value);
      }
      for (const [key, value] of expectedSnapshot(SETTINGS_KEYS)) {
        expect(
          await pageB.evaluate((storageKey) => localStorage.getItem(storageKey), key),
          `${key} must match the exported bytes`,
        ).toBe(value);
      }
      await expectBestScoreBoard(pageB, BEST_SCORE_VALUES);
      await expectNoNetworkCalls(pageB, 'context B import');

      // The imported settings are visible on the real settings page.
      await pageB.goto('/#/settings');
      await expect(pageB.getByTestId('settings-page')).toBeVisible();
      await expect(pageB.getByTestId('settings-volume')).toHaveValue('37');
      await expect(pageB.getByTestId('settings-volume-value')).toHaveText('37');
      await expect(pageB.getByTestId('settings-motion-reduce')).toBeChecked();
      await expect(pageB.getByTestId('settings-motion-system')).not.toBeChecked();
      const restoredSound = pageB.getByTestId('settings-sound');
      await expect(restoredSound).not.toBeChecked();
      await expect(restoredSound).toHaveAttribute('aria-checked', 'false');
      expect(await readStorageSnapshot(pageB, NAMESPACE)).toEqual(
        expectedSnapshot(TRANSFERRED_KEYS),
      );
      await expectNoNetworkCalls(pageB, 'context B settings readback');

      // The imported daily history drives the real streak on `#/daily`.
      await pageB.goto('/#/daily');
      await expect(pageB.getByTestId('daily-page')).toBeVisible();
      await expect(pageB.getByTestId('daily-played')).toBeVisible();
      await expect(pageB.getByTestId('daily-streak')).toHaveText('连续 3 天');
      await expect(pageB.getByTestId('daily-date')).toContainText(TODAY);
      await expect(pageB.getByTestId('daily-today')).toHaveAttribute(
        'data-date',
        TODAY,
      );
      await expectNoNetworkCalls(pageB, 'context B daily readback');

      // The imported difficulty preference and that tier's best score are
      // read back by the real Snake page; the legacy key stays stored.
      await pageB.goto('/#/games/snake?debug=1');
      await expect(pageB.getByTestId('snake-game')).toBeVisible();
      await expect(pageB.getByTestId('best')).toHaveText(SNAKE_BEST_VALUE, {
        timeout: 20_000,
      });
      await expect
        .poll(() =>
          pageB.evaluate(
            () =>
              (window as unknown as { __playground?: { gameId?: string } })
                .__playground?.gameId ?? null,
          ),
        )
        .toBe('snake');
      await expectDifficultyTier(pageB, 'snake', DIFFICULTY_VALUES.snake);
      expect(
        await pageB.evaluate(
          (storageKey) => localStorage.getItem(storageKey),
          SCORE_KEY,
        ),
        'the imported best score must stay stored',
      ).toBe(SCORE_VALUE);
      await expectNoNetworkCalls(pageB, 'context B snake readback');

      // Every imported difficulty key drives its game page and stays stored.
      for (const gameId of DIFFICULTY_GAME_IDS) {
        if (gameId === 'snake') {
          continue;
        }
        await pageB.goto(`/#/games/${gameId}?debug=1`);
        await expect(pageB.getByTestId(`${gameId}-game`)).toBeVisible();
        await expect
          .poll(() =>
            pageB.evaluate(
              () =>
                (
                  window as unknown as {
                    __playground?: { gameId?: string };
                  }
                ).__playground?.gameId ?? null,
            ),
          )
          .toBe(gameId);
        await expectDifficultyTier(
          pageB,
          gameId,
          DIFFICULTY_VALUES[gameId],
        );
        expect(
          await pageB.evaluate(
            (storageKey) => localStorage.getItem(storageKey),
            difficultyKey(gameId),
          ),
          `${gameId} imported difficulty must stay stored`,
        ).toBe(DIFFICULTY_VALUES[gameId]);
        await expectNoNetworkCalls(pageB, `context B ${gameId} readback`);
      }

      // Back on `#/records`, a legacy save restores only the normal tiers of
      // Snake and 2048 while every other game/tier falls back to 0.
      await openRecords(pageB);
      await expectBestScoreBoard(pageB, BEST_SCORE_VALUES);
      await importSaveKeys(
        pageB,
        'legacy-best-scores.json',
        LEGACY_SAVE_KEYS,
      );
      await expect(pageB.getByTestId('records-empty')).toBeVisible();
      expect(await readStorageSnapshot(pageB, NAMESPACE)).toEqual(
        expectedSnapshot(LEGACY_SAVE_KEYS),
      );
      await expectBestScoreBoard(pageB, LEGACY_EXPECTED_BEST_SCORES);
      await expectNoNetworkCalls(pageB, 'context B legacy import');

      // Invalid and negative stored values are preserved in storage but every
      // rendered best-score value falls back to 0.
      await importSaveKeys(pageB, 'invalid-best-scores.json', INVALID_SAVE_KEYS);
      expect(await readStorageSnapshot(pageB, NAMESPACE)).toEqual(
        expectedSnapshot(INVALID_SAVE_KEYS),
      );
      await expectBestScoreBoard(pageB, ZERO_BEST_SCORES);
      await expectNoNetworkCalls(
        pageB,
        'context B invalid best-score import',
      );

      await expectNoNetworkCalls(pageB, 'context B import and readback');
      expect(pageErrors, 'context B must not throw').toEqual([]);
    } finally {
      await contextB.close();
    }
  });

  test('rejects a corrupt file and an out-of-namespace key without changing storage', async ({
    page,
  }) => {
    await openSeededTransferPage(page);
    const before = await readStorageSnapshot(page);

    const alert = page.getByTestId('save-import-alert');
    await importThroughInput(page, {
      name: 'corrupt.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"format": "playground-arcade-save",', 'utf8'),
    });
    await expect(alert).toBeVisible();
    await expect(alert).toHaveAttribute('role', 'alert');
    await expect(alert).toContainText('不是有效的 JSON');
    await expect(page.getByTestId('save-import-overlay')).toHaveCount(0);
    expect(await readStorageSnapshot(page)).toEqual(before);

    // Structurally valid, but one key is outside `playground:v1:`: reject the
    // whole file, including its valid keys, and leave storage byte-identical.
    const outOfNamespace = saveFileText({
      [SCORE_KEY]: '999',
      'other:key': 'value',
    });
    await importThroughInput(page, {
      name: 'out-of-namespace.json',
      mimeType: 'application/json',
      buffer: Buffer.from(outOfNamespace, 'utf8'),
    });
    await expect(alert).toBeVisible();
    await expect(alert).toHaveAttribute('role', 'alert');
    await expect(alert).toContainText('本应用之外的键');
    await expect(page.getByTestId('save-import-overlay')).toHaveCount(0);
    expect(await readStorageSnapshot(page)).toEqual(before);

    await expect(page.getByTestId('records-entry')).toHaveCount(1);
    await expectNoNetworkCalls(page, 'rejected imports');
  });
}
