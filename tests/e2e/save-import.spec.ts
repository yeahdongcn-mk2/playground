import type { FileChooser, Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import {
  SAVE_FILE_APP,
  SAVE_FILE_FORMAT,
  SAVE_FILE_KEY_PREFIX,
  SAVE_FILE_VERSION,
} from '../../src/share/save-file';
import { REPORT_HISTORY_VERSION } from '../../src/share/report-history';
import { DAILY_RECORD_VERSION } from '../../src/share/daily-record';

// The fixed instant below is noon UTC; pinning the timezone keeps the derived
// `#/daily` date independent of the machine running the spec.
test.use({ timezoneId: 'UTC' });

/**
 * Save-file import on the records page (`#/records`).
 *
 * This spec only matches the Chromium desktop project: the file name does not
 * end in `.mobile.spec.ts` or `.webkit.spec.ts`, so the mobile and mobile-webkit
 * projects skip it. It drives the real `#902` flow through the hidden file
 * input and the real confirmation layer created by `src/app/save-import.ts`:
 * a valid three-key save replaces the whole `playground:v1:` namespace, then
 * `#/records` shows the imported record and `#/daily` the imported streak, and
 * the three stored keys equal the file's values byte-for-byte. The same spec
 * covers cancel (button and Escape), rejection (corrupt JSON and an
 * out-of-namespace key), both required viewports and both keyboard paths.
 *
 * Every case installs a fetch / XHR / WebSocket probe before the app boots, so
 * the import is proven to be a purely local operation.
 */

const NAMESPACE = SAVE_FILE_KEY_PREFIX;
const HISTORY_KEY = `${NAMESPACE}report.history`;
const DAILY_KEY = `${NAMESPACE}daily.history`;
const SCORE_KEY = `${NAMESPACE}snake.highscore`;
/** A fourth namespaced key the save file does not carry; replace must delete it. */
const STALE_KEY = `${NAMESPACE}snake.lastPlayed`;
const STALE_VALUE = '2026-11-30T09:00:00.000Z';
/** An unrelated key outside the save-file namespace, which must survive. */
const OUTSIDE_KEY = 'unrelated:keep';
const OUTSIDE_VALUE = 'untouched';

/** Noon UTC on the rotation day pinned by this spec (`timezoneId: 'UTC'`). */
const FIXED_TIME = new Date('2026-12-09T12:00:00Z');
/** The packaged save file's own timestamp. */
const EXPORTED_AT = Date.UTC(2026, 11, 9, 12, 0, 0);

const IMPORTED_CARD = {
  gameId: 'tetris',
  gameTitle: '俄罗斯方块',
  result: 'won',
  primaryNumber: 4321,
  secondaryNumbers: [42, 7.5],
  timeLabel: '2026-12-09 21:30',
  accent: '#f0abfc',
} as const;

const OLD_CARD = {
  gameId: 'snake',
  gameTitle: '旧设备贪食蛇',
  result: 'lost',
  primaryNumber: 3,
  secondaryNumbers: [1],
  timeLabel: '2026-12-01 08:00',
  accent: '#22d3ee',
} as const;

/** Three consecutive days ending on the fixed day, so the streak is 3. */
const DAILY_DATES = ['2026-12-09', '2026-12-08', '2026-12-07'] as const;

const HISTORY_VALUE = JSON.stringify({
  version: REPORT_HISTORY_VERSION,
  entries: [{ at: EXPORTED_AT, card: IMPORTED_CARD }],
});

const DAILY_VALUE = JSON.stringify({
  version: DAILY_RECORD_VERSION,
  entries: DAILY_DATES.map((date) => ({
    date,
    game: 'snake',
    card: { ...IMPORTED_CARD, timeLabel: `${date} 21:30` },
  })),
});

const SCORE_VALUE = '321';

/** The three keys the packaged save file carries, exactly as stored. */
const SAVE_KEYS: Readonly<Record<string, string>> = {
  [HISTORY_KEY]: HISTORY_VALUE,
  [DAILY_KEY]: DAILY_VALUE,
  [SCORE_KEY]: SCORE_VALUE,
};

const OLD_HISTORY_VALUE = JSON.stringify({
  version: REPORT_HISTORY_VERSION,
  entries: [{ at: Date.UTC(2026, 11, 1, 8, 0, 0), card: OLD_CARD }],
});
const OLD_DAILY_VALUE = JSON.stringify({
  version: DAILY_RECORD_VERSION,
  entries: [],
});
const OLD_SCORE_VALUE = '7';

interface SaveFileDocument {
  readonly format: string;
  readonly version: number;
  readonly app: string;
  readonly exportedAt: number;
  readonly keys: Record<string, string>;
}

/** Build a real `#902` save document so the app validates the actual contract. */
function saveFileText(keys: Readonly<Record<string, string>>): string {
  const saveDocument: SaveFileDocument = {
    format: SAVE_FILE_FORMAT,
    version: SAVE_FILE_VERSION,
    app: SAVE_FILE_APP,
    exportedAt: EXPORTED_AT,
    keys: { ...keys },
  };
  return JSON.stringify(saveDocument);
}

const VALID_SAVE_TEXT = saveFileText(SAVE_KEYS);

interface NetworkProbeWindow {
  __saveImportNetworkCalls?: number;
}

/** Count fetch, XHR and WebSocket usage from before the app boots. */
async function installNetworkProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe = window as unknown as NetworkProbeWindow;
    probe.__saveImportNetworkCalls = 0;

    const target = window as unknown as {
      fetch?: (...args: unknown[]) => Promise<unknown>;
    };
    const fetchImpl = target.fetch;
    if (typeof fetchImpl === 'function') {
      target.fetch = (...args: unknown[]) => {
        probe.__saveImportNetworkCalls =
          (probe.__saveImportNetworkCalls ?? 0) + 1;
        return fetchImpl(...args);
      };
    }

    const xhr = XMLHttpRequest.prototype as unknown as {
      open: (...args: unknown[]) => void;
    };
    const originalOpen = xhr.open;
    xhr.open = function (this: XMLHttpRequest, ...args: unknown[]): void {
      probe.__saveImportNetworkCalls =
        (probe.__saveImportNetworkCalls ?? 0) + 1;
      originalOpen.apply(this, args);
    };

    const NativeWebSocket = window.WebSocket;
    if (typeof NativeWebSocket === 'function') {
      const CountingWebSocket = function (
        this: WebSocket,
        url: string | URL,
        protocols?: string | string[],
      ): WebSocket {
        probe.__saveImportNetworkCalls =
          (probe.__saveImportNetworkCalls ?? 0) + 1;
        return new NativeWebSocket(url, protocols);
      } as unknown as typeof WebSocket;
      CountingWebSocket.prototype = NativeWebSocket.prototype;
      window.WebSocket = CountingWebSocket;
    }
  });
}

async function readNetworkCalls(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as NetworkProbeWindow).__saveImportNetworkCalls ?? -1,
  );
}

type StorageSnapshot = ReadonlyArray<readonly [string, string]>;

/** Write the seeded keys before any app script runs on the first navigation. */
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

/** Every namespaced key with its exact stored string, in stable order. */
async function readPlaygroundSnapshot(page: Page): Promise<StorageSnapshot> {
  return page.evaluate((prefix) => {
    const entries: Array<[string, string]> = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key === null || !key.startsWith(prefix)) {
        continue;
      }
      entries.push([key, localStorage.getItem(key) ?? '']);
    }
    entries.sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    );
    return entries;
  }, NAMESPACE);
}

/** The same snapshot shape the import must leave behind. */
function expectedSnapshot(
  values: Readonly<Record<string, string>>,
): StorageSnapshot {
  return Object.entries(values).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

/** The seeded pre-import state: old record, no daily entries, low score, a
 * stale fourth namespaced key and one key outside the namespace. */
const OLD_STATE: Readonly<Record<string, string>> = {
  [HISTORY_KEY]: OLD_HISTORY_VALUE,
  [DAILY_KEY]: OLD_DAILY_VALUE,
  [SCORE_KEY]: OLD_SCORE_VALUE,
  [STALE_KEY]: STALE_VALUE,
  [OUTSIDE_KEY]: OUTSIDE_VALUE,
};

const VALID_FILE = {
  name: 'playground-arcade-save-20261209-120000.json',
  mimeType: 'application/json',
  buffer: Buffer.from(VALID_SAVE_TEXT, 'utf8'),
};

/** Open the records page with fixed clock, network probe and seeded state. */
async function openSeededRecords(page: Page): Promise<void> {
  await page.clock.setFixedTime(FIXED_TIME);
  await installNetworkProbe(page);
  await seedStorage(page, OLD_STATE);
  await page.goto('/#/records');
  await expect(page.getByTestId('records-page')).toBeVisible();
  await expect(page.getByTestId('records-entry')).toHaveCount(1);
}

/** Upload one file through the hidden input; the caller waits for its outcome. */
async function importThroughInput(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<void> {
  await page.setInputFiles('[data-testid="save-import-input"]', file);
}

/** Assert a target's box is fully inside the current viewport. */
async function expectInsideViewport(
  page: Page,
  target: Locator,
  label: string,
): Promise<{ height: number }> {
  const box = await target.boundingBox();
  const viewport = page.viewportSize();
  if (box === null || viewport === null) {
    throw new Error(`${label}: the target or the viewport has no box`);
  }
  expect(box.x, `${label}: left edge`).toBeGreaterThanOrEqual(-0.5);
  expect(box.y, `${label}: top edge`).toBeGreaterThanOrEqual(-0.5);
  expect(box.x + box.width, `${label}: right edge`).toBeLessThanOrEqual(
    viewport.width + 0.5,
  );
  expect(box.y + box.height, `${label}: bottom edge`).toBeLessThanOrEqual(
    viewport.height + 0.5,
  );
  return { height: box.height };
}

/** Assert a target is fully in the viewport and at least 44px tall. */
async function expectTouchTarget(
  page: Page,
  testId: string,
  label: string,
): Promise<void> {
  const target = page.getByTestId(testId);
  await expect(target, `${label}: ${testId} should be visible`).toBeVisible();
  await expect(
    target,
    `${label}: ${testId} should be fully in the viewport`,
  ).toBeInViewport({ ratio: 1 });
  const box = await expectInsideViewport(page, target, `${label}: ${testId}`);
  expect(box.height, `${label}: ${testId} height`).toBeGreaterThanOrEqual(44);
}

/** The document must never scroll horizontally at the current viewport. */
async function expectNoHorizontalScroll(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${label}: the page must not scroll horizontally`,
  ).toBe(metrics.clientWidth);
}

/** The overlay must be gone and the background `inert` state cleared. */
async function expectNoConfirmationLayer(page: Page): Promise<void> {
  await expect(page.getByTestId('save-import-overlay')).toHaveCount(0);
  await expect(page.locator('[inert]')).toHaveCount(0);
}

test('a valid save imports three keys and updates records and the daily streak', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openSeededRecords(page);

  // A stale fourth namespaced key plus the old record prove the import
  // replaced the whole namespace rather than appending to it.
  await expect(page.getByTestId('records-entry')).toContainText('旧设备贪食蛇');

  await importThroughInput(page, VALID_FILE);

  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('将用存档里的 3 个键整份覆盖本机数据');
  await expect(page.getByTestId('save-import-cancel')).toBeFocused();

  await page.getByTestId('save-import-confirm').click();
  await expectNoConfirmationLayer(page);

  // The redesigned body already shows the imported history.
  await expect(page.getByTestId('records-entry')).toHaveCount(1);
  await expect(page.getByTestId('records-entry')).toContainText('俄罗斯方块');
  await expect(page.getByTestId('records-entry')).toHaveAttribute(
    'data-game-id',
    'tetris',
  );
  await expect(page.getByTestId('save-import-status')).toHaveText(
    '已导入 3 个键',
  );
  await expect(page.getByTestId('save-import-alert')).toHaveText('');

  // Whole-namespace replacement: exactly the file's three keys, byte-for-byte.
  expect(await readPlaygroundSnapshot(page)).toEqual(
    expectedSnapshot(SAVE_KEYS),
  );
  // Nothing outside `playground:v1:` is touched.
  expect(await page.evaluate((key) => localStorage.getItem(key), OUTSIDE_KEY)).toBe(
    OUTSIDE_VALUE,
  );
  expect(await page.evaluate(() => window.location.hash)).toBe('#/records');

  // The imported daily history drives the real streak on `#/daily`.
  await page.goto('/#/daily');
  await expect(page.getByTestId('daily-today')).toBeVisible();
  await expect(page.getByTestId('daily-streak')).toHaveText('连续 3 天');
  await expect(page.getByTestId('daily-played')).toBeVisible();
  await expect(page.getByTestId('daily-date')).toContainText('2026-12-09');

  expect(await readNetworkCalls(page)).toBe(0);
});

test('cancel and Escape leave the stored namespace byte-identical', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openSeededRecords(page);
  const before = await readPlaygroundSnapshot(page);

  // The default action is「取消」, and clicking it writes nothing.
  await importThroughInput(page, VALID_FILE);
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await expect(page.getByTestId('save-import-cancel')).toBeFocused();
  await page.getByTestId('save-import-cancel').click();
  await expectNoConfirmationLayer(page);
  await expect(page.getByTestId('save-import-status')).toHaveText(
    '已取消导入，本机数据未改变。',
  );
  await expect(page.getByTestId('save-import-alert')).toHaveText('');
  expect(await readPlaygroundSnapshot(page)).toEqual(before);
  await expect(page.getByTestId('records-entry')).toContainText('旧设备贪食蛇');

  // Escape closes the same layer and also writes nothing.
  await importThroughInput(page, VALID_FILE);
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expectNoConfirmationLayer(page);
  await expect(page.getByTestId('save-import-status')).toHaveText(
    '已取消导入，本机数据未改变。',
  );
  expect(await readPlaygroundSnapshot(page)).toEqual(before);
  await expect(page.getByTestId('records-entry')).toContainText('旧设备贪食蛇');
  expect(await readNetworkCalls(page)).toBe(0);
});

test('corrupt JSON and an out-of-namespace key are rejected without writing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openSeededRecords(page);
  const before = await readPlaygroundSnapshot(page);

  const corrupt = {
    name: 'corrupt.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{"format": "playground-arcade-save",', 'utf8'),
  };
  await importThroughInput(page, corrupt);
  const alert = page.getByTestId('save-import-alert');
  await expect(alert).toBeVisible();
  await expect(alert).toHaveAttribute('role', 'alert');
  await expect(alert).toContainText('不是有效的 JSON');
  await expectNoConfirmationLayer(page);
  expect(await readPlaygroundSnapshot(page)).toEqual(before);

  // A save carrying one valid key plus `other:key` must be rejected whole.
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
  await expectNoConfirmationLayer(page);
  // No partial write: even the valid key in that same file was not applied.
  expect(await readPlaygroundSnapshot(page)).toEqual(before);
  expect(await readNetworkCalls(page)).toBe(0);
});

test('the import button, dialog and both confirmation actions fit 1440x1000 and 320x640', async ({
  page,
}) => {
  await page.clock.setFixedTime(FIXED_TIME);
  await installNetworkProbe(page);
  await seedStorage(page, OLD_STATE);

  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 320, height: 640 },
  ]) {
    const label = `${viewport.width}x${viewport.height}`;
    await page.setViewportSize(viewport);
    await page.goto('/#/records');
    await expect(page.getByTestId('records-page')).toBeVisible();

    await expectTouchTarget(page, 'save-import', label);
    await expectNoHorizontalScroll(page, label);

    await importThroughInput(page, VALID_FILE);
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await expect(page.getByRole('alertdialog')).toContainText(
      '将用存档里的 3 个键整份覆盖本机数据',
    );
    await expect(page.getByTestId('save-import-cancel')).toBeFocused();
    // The whole confirmation layer, not only its buttons, must fit the screen.
    await expectInsideViewport(
      page,
      page.getByRole('alertdialog'),
      `${label}: dialog`,
    );
    await expectTouchTarget(page, 'save-import-cancel', label);
    await expectTouchTarget(page, 'save-import-confirm', label);
    await expectNoHorizontalScroll(page, `${label} with dialog`);
    expect(await readNetworkCalls(page)).toBe(0);

    await page.getByTestId('save-import-cancel').click();
    await expectNoConfirmationLayer(page);
  }
});

test('keyboard opens the picker and completes both cancel and confirm', async ({
  page,
}) => {
  // Keep one persistent `filechooser` listener for the whole test: the event is
  // intercepted lazily by Playwright, and arming it per key press races the
  // browser's default action. A single early listener makes both keyboard
  // openings deterministic.
  const choosers: FileChooser[] = [];
  page.on('filechooser', (chooser) => choosers.push(chooser));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await openSeededRecords(page);
  const before = await readPlaygroundSnapshot(page);

  async function openPickerWithKeyboard(): Promise<FileChooser> {
    const seen = choosers.length;
    await page.getByTestId('save-import').press('Enter');
    await expect
      .poll(() => choosers.length, { timeout: 5_000 })
      .toBeGreaterThan(seen);
    const chooser = choosers[seen];
    if (chooser === undefined) {
      throw new Error('the file chooser event did not arrive');
    }
    return chooser;
  }

  // Path 1: Enter on the focused import button opens the picker; Enter on the
  // default「取消」closes it without writing.
  await (await openPickerWithKeyboard()).setFiles(VALID_FILE);
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await expect(page.getByTestId('save-import-cancel')).toBeFocused();
  await page.keyboard.press('Enter');
  await expectNoConfirmationLayer(page);
  await expect(page.getByTestId('save-import-status')).toHaveText(
    '已取消导入，本机数据未改变。',
  );
  expect(await readPlaygroundSnapshot(page)).toEqual(before);

  // Path 2: the same keyboard opening, then Tab to「确认导入」and Enter.
  await (await openPickerWithKeyboard()).setFiles(VALID_FILE);
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('save-import-confirm')).toBeFocused();
  await page.keyboard.press('Enter');
  await expectNoConfirmationLayer(page);
  await expect(page.getByTestId('save-import-status')).toHaveText(
    '已导入 3 个键',
  );
  expect(await readPlaygroundSnapshot(page)).toEqual(
    expectedSnapshot(SAVE_KEYS),
  );
  expect(await readNetworkCalls(page)).toBe(0);
});
