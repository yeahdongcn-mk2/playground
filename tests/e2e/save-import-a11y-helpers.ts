import type { Page } from '@playwright/test';
import { DAILY_RECORD_VERSION } from '../../src/share/daily-record';
import { REPORT_HISTORY_VERSION } from '../../src/share/report-history';
import {
  SAVE_FILE_APP,
  SAVE_FILE_FORMAT,
  SAVE_FILE_KEY_PREFIX,
  SAVE_FILE_VERSION,
} from '../../src/share/save-file';
import {
  expect,
  installListenerProbe,
  listenerCount,
  test,
} from './fixtures';
import { openRecords } from './records-page';

/**
 * Browser-level accessibility cases for the save-import confirmation layer.
 *
 * `save-import.spec.ts` already proves the import data path (whole-namespace
 * replacement, cancel / Escape, rejection, geometry and zero network). This
 * module owns the interaction contract Issue #938 asks for in a real browser,
 * which jsdom cannot prove: `inert` actually blocks the page behind the
 * dialog, the document-level Tab trap survives a browser focus cycle, route
 * teardown removes the keydown listener, focus returns to the real import
 * button, and the polite live region keeps exactly one dialog layer.
 *
 * Every case seeds a real `playground:v1:` namespace and installs a
 * fetch / XHR / WebSocket probe before the app boots. The cases are wired in
 * once by `save-import-a11y.spec.ts` (desktop 1440x1000) and
 * `save-import-a11y.mobile.spec.ts` (Pixel 7), so the two projects cannot drift
 * into separately maintained assertions.
 */

const NAMESPACE = SAVE_FILE_KEY_PREFIX;
const HISTORY_KEY = `${NAMESPACE}report.history`;
const DAILY_KEY = `${NAMESPACE}daily.history`;
const SCORE_KEY = `${NAMESPACE}snake.highscore`;
/** A fourth namespaced key the save file does not carry. */
const STALE_KEY = `${NAMESPACE}snake.lastPlayed`;
const STALE_VALUE = '2026-11-30T09:00:00.000Z';
/** An unrelated key outside the save-file namespace, which must survive. */
const OUTSIDE_KEY = 'unrelated:keep';
const OUTSIDE_VALUE = 'untouched';

/** Noon UTC on the day the records page is pinned to. */
const FIXED_TIME = new Date('2026-12-09T12:00:00Z');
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

/** The three keys the import file carries, exactly as stored. */
const SAVE_KEYS: Readonly<Record<string, string>> = {
  [HISTORY_KEY]: HISTORY_VALUE,
  [DAILY_KEY]: DAILY_VALUE,
  [SCORE_KEY]: SCORE_VALUE,
};

/** A single-key file, used to prove a second selection cannot stack a layer. */
const ONE_KEY_SAVE_KEYS: Readonly<Record<string, string>> = {
  [SCORE_KEY]: '77',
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

/** The seeded pre-import state: an old record plus a stale namespaced key. */
const OLD_STATE: Readonly<Record<string, string>> = {
  [HISTORY_KEY]: OLD_HISTORY_VALUE,
  [DAILY_KEY]: OLD_DAILY_VALUE,
  [SCORE_KEY]: OLD_SCORE_VALUE,
  [STALE_KEY]: STALE_VALUE,
  [OUTSIDE_KEY]: OUTSIDE_VALUE,
};

interface SaveFileDocument {
  readonly format: string;
  readonly version: number;
  readonly app: string;
  readonly exportedAt: number;
  readonly keys: Record<string, string>;
}

/** Build a real save document so the app validates the actual contract. */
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

interface SelectedFile {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}

function selectedSaveFile(
  name: string,
  keys: Readonly<Record<string, string>>,
): SelectedFile {
  return {
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(saveFileText(keys), 'utf8'),
  };
}

const THREE_KEY_FILE = selectedSaveFile('a11y-three-keys.json', SAVE_KEYS);
const ONE_KEY_FILE = selectedSaveFile(
  'a11y-one-key.json',
  ONE_KEY_SAVE_KEYS,
);

type StorageSnapshot = ReadonlyArray<readonly [string, string]>;

interface NetworkProbeState {
  fetch: number;
  xhr: number;
  websocket: number;
  urls: string[];
}

interface NetworkProbeWindow extends Window {
  __saveImportA11yNetworkProbe?: NetworkProbeState;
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
    (window as unknown as NetworkProbeWindow).__saveImportA11yNetworkProbe =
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
      Reflect.apply(originalOpen, this, [
        method,
        url,
        async,
        username,
        password,
      ]);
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
      .__saveImportA11yNetworkProbe;
    if (!probe) {
      throw new Error('the save-import a11y network probe is not installed');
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
      .__saveImportA11yNetworkProbe;
    if (!probe) {
      throw new Error('the save-import a11y network probe is not installed');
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
    await fetch('data:text/plain,save-import-a11y-network-probe').catch(
      () => undefined,
    );
    try {
      const request = new XMLHttpRequest();
      request.open('GET', 'data:text/plain,save-import-a11y-network-probe');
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
async function readNamespaceSnapshot(page: Page): Promise<StorageSnapshot> {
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

async function expectStorageUnchanged(
  page: Page,
  before: StorageSnapshot,
  label: string,
): Promise<void> {
  expect(
    await readNamespaceSnapshot(page),
    `${label}: playground:v1: keys must stay byte-identical`,
  ).toEqual(before);
  expect(
    await page.evaluate((key) => localStorage.getItem(key), OUTSIDE_KEY),
    `${label}: a key outside the namespace must stay untouched`,
  ).toBe(OUTSIDE_VALUE);
}

/**
 * Open `#/records` from the hub, leaving a real history entry so a later
 * browser Back returns to the hub instead of leaving the app.
 */
async function openRecordsFromHub(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByTestId('enter-records')).toBeVisible();
  await page.getByTestId('enter-records').click();
  await expect(page.getByTestId('records-page')).toBeVisible();
  await expect(page).toHaveTitle('战绩册 · Playground Arcade');
}

interface PreparedPage {
  /** Active document keydown listeners once the records page is idle. */
  readonly documentKeydownBaseline: number;
}

/**
 * Seed the namespace, pin the clock, install the probes and open records.
 *
 * The network probe self-test runs before the first measured interaction, so a
 * later zero count proves the wrappers were actually installed.
 */
async function preparePage(
  page: Page,
  { fromHub = false }: { readonly fromHub?: boolean } = {},
): Promise<PreparedPage> {
  await page.clock.setFixedTime(FIXED_TIME);
  await installNetworkProbe(page);
  await installListenerProbe(page);
  await seedStorage(page, OLD_STATE);
  if (fromHub) {
    await openRecordsFromHub(page);
  } else {
    await openRecords(page);
  }
  await expect(page.getByTestId('records-entry')).toHaveCount(1);
  await expect(page.getByTestId('save-import-status')).toHaveText('');
  await verifyNetworkProbe(page);
  return {
    documentKeydownBaseline: await listenerCount(page, 'document', 'keydown'),
  };
}

/** Focus the real import button, select a file and wait for the layer. */
async function openConfirmation(
  page: Page,
  file: SelectedFile,
): Promise<void> {
  await page.getByTestId('save-import').focus();
  await page.setInputFiles('[data-testid="save-import-input"]', file);
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('save-import-cancel')).toBeFocused();
}

/** The overlay and its role=alertdialog must both be gone. */
async function expectNoConfirmationLayer(page: Page): Promise<void> {
  await expect(page.getByTestId('save-import-overlay')).toHaveCount(0);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(
    await page.locator('[inert]').count(),
    'no background node may stay inert after the layer closes',
  ).toBe(0);
}

async function documentKeydownCount(page: Page): Promise<number> {
  return listenerCount(page, 'document', 'keydown');
}

/** Assert the page behind the dialog is out of the accessibility tree. */
async function expectBackgroundInert(page: Page): Promise<void> {
  await expect(
    page.locator('#app'),
    '#app must be inert while the confirmation is open',
  ).toHaveAttribute('inert', '');
  expect(
    await page
      .getByTestId('save-import-overlay')
      .evaluate((overlay) => overlay.hasAttribute('inert')),
    'the overlay itself must stay interactive',
  ).toBe(false);
}

/** Move focus out of the dialog deliberately, as a browser focus bug would. */
async function blurActiveElement(page: Page): Promise<void> {
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
  });
}

export function defineSaveImportA11yCases(): void {
  test.use({ timezoneId: 'UTC' });

  test('inerts the page behind the alertdialog and traps Tab and Shift+Tab', async ({
    page,
  }) => {
    const { documentKeydownBaseline } = await preparePage(page);
    const cancel = page.getByTestId('save-import-cancel');
    const confirm = page.getByTestId('save-import-confirm');

    await openConfirmation(page, THREE_KEY_FILE);
    await expectBackgroundInert(page);
    expect(
      await documentKeydownCount(page),
      'opening the layer must add exactly one document keydown listener',
    ).toBe(documentKeydownBaseline + 1);

    await expect(cancel).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(cancel).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(confirm).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(cancel).toBeFocused();

    // The background is inert, so a real background control cannot take focus
    // even when focused programmatically.
    const backgroundFocused = await page
      .getByTestId('records-home')
      .evaluate((element) => {
        element.focus();
        return document.activeElement === element;
      });
    expect(
      backgroundFocused,
      'an inert background control must not take focus',
    ).toBe(false);
    await expect(cancel).toBeFocused();

    // If focus is forced outside the dialog (body here), the document-level
    // trap pulls it back instead of letting the page behind keep it.
    await blurActiveElement(page);
    await page.keyboard.press('Tab');
    await expect(cancel).toBeFocused();
    await blurActiveElement(page);
    await page.keyboard.press('Shift+Tab');
    await expect(confirm).toBeFocused();

    await page.keyboard.press('Escape');
    await expectNoConfirmationLayer(page);
    expect(
      await documentKeydownCount(page),
      'closing the layer must remove its document keydown listener',
    ).toBe(documentKeydownBaseline);
    await expectNoNetworkCalls(page, 'focus trap');
  });

  test('Escape and cancel clean up and leave the stored keys byte-identical', async ({
    page,
  }) => {
    const { documentKeydownBaseline } = await preparePage(page);
    const before = await readNamespaceSnapshot(page);

    await openConfirmation(page, THREE_KEY_FILE);
    await expectBackgroundInert(page);
    await page.keyboard.press('Escape');
    await expectNoConfirmationLayer(page);
    expect(await documentKeydownCount(page)).toBe(documentKeydownBaseline);
    await expect(page.getByTestId('save-import-status')).toHaveText(
      '已取消导入，本机数据未改变。',
    );
    await expect(page.getByTestId('save-import')).toBeFocused();
    await expectStorageUnchanged(page, before, 'Escape');
    await expect(page.getByTestId('records-entry')).toContainText(
      '旧设备贪食蛇',
    );

    // The「取消」button takes the same teardown path.
    await openConfirmation(page, THREE_KEY_FILE);
    await expectBackgroundInert(page);
    await page.getByTestId('save-import-cancel').click();
    await expectNoConfirmationLayer(page);
    expect(await documentKeydownCount(page)).toBe(documentKeydownBaseline);
    await expect(page.getByTestId('save-import-status')).toHaveText(
      '已取消导入，本机数据未改变。',
    );
    await expect(page.getByTestId('save-import')).toBeFocused();
    await expectStorageUnchanged(page, before, 'cancel');
    await expectNoNetworkCalls(page, 'Escape and cancel');
  });

  const routeScenarios = [
    {
      name: 'browser Back',
      leave: async (page: Page): Promise<void> => {
        await page.evaluate(() => {
          window.history.back();
        });
      },
    },
    {
      name: 'hashchange',
      leave: async (page: Page): Promise<void> => {
        await page.evaluate(() => {
          window.location.hash = '#/';
        });
      },
    },
    {
      name: 'the in-page 返回大厅 link',
      leave: async (page: Page): Promise<void> => {
        await page.evaluate(() => {
          document
            .querySelector<HTMLAnchorElement>('[data-testid="records-home"]')
            ?.click();
        });
      },
    },
  ] as const;

  for (const scenario of routeScenarios) {
    test(`cancels the open layer on ${scenario.name} and restores the page`, async ({
      page,
    }) => {
      const { documentKeydownBaseline } = await preparePage(page, {
        fromHub: true,
      });
      const before = await readNamespaceSnapshot(page);

      await openConfirmation(page, THREE_KEY_FILE);
      await expectBackgroundInert(page);
      expect(await documentKeydownCount(page)).toBe(
        documentKeydownBaseline + 1,
      );

      await scenario.leave(page);
      await expect(page.getByTestId('enter-records')).toBeVisible();
      await expectNoConfirmationLayer(page);
      expect(await documentKeydownCount(page)).toBe(documentKeydownBaseline);
      await expectStorageUnchanged(page, before, scenario.name);
      await expectNoNetworkCalls(page, `route change by ${scenario.name}`);
    });
  }

  test('announces the import count and focuses the repainted import button', async ({
    page,
  }) => {
    const { documentKeydownBaseline } = await preparePage(page);

    // Mark the button that exists before the import; the confirmed import
    // repaints the action area, so success must focus a brand-new button.
    expect(
      await page.evaluate(() => {
        const button = document.querySelector<HTMLElement>(
          '[data-testid="save-import"]',
        );
        if (button === null) {
          return false;
        }
        button.dataset.a11yOld = 'true';
        return true;
      }),
      'the pre-import import button must exist',
    ).toBe(true);

    await openConfirmation(page, THREE_KEY_FILE);
    await page.getByTestId('save-import-confirm').click();
    await expectNoConfirmationLayer(page);

    const status = page.getByTestId('save-import-status');
    await expect(status).toHaveAttribute('role', 'status');
    await expect(status).toHaveText('已导入 3 个键');
    await expect(status).toBeVisible();
    await expect(page.getByTestId('save-import-alert')).toHaveText('');

    // The repainted button is a new node, and focus must have landed on it.
    const repainted = page.getByTestId('save-import');
    await expect(repainted).not.toHaveAttribute('data-a11y-old', 'true');
    await expect(repainted).toBeFocused();
    expect(await documentKeydownCount(page)).toBe(documentKeydownBaseline);
    expect(await readNamespaceSnapshot(page)).toEqual(
      expectedSnapshot(SAVE_KEYS),
    );
    expect(
      await page.evaluate((key) => localStorage.getItem(key), OUTSIDE_KEY),
    ).toBe(OUTSIDE_VALUE);

    // A second import after success opens exactly one layer again.
    await openConfirmation(page, ONE_KEY_FILE);
    await expect(page.getByRole('alertdialog')).toHaveCount(1);
    await expect(page.getByRole('alertdialog')).toContainText(
      '将用存档里的 1 个键整份覆盖本机数据',
    );
    await page.getByTestId('save-import-cancel').click();
    await expectNoConfirmationLayer(page);
    await expectStorageUnchanged(page, expectedSnapshot(SAVE_KEYS), 're-import');
    await expectNoNetworkCalls(page, 'successful import and re-import');
  });

  test('ignores a second file selection while one confirmation layer is open', async ({
    page,
  }) => {
    await preparePage(page);
    const before = await readNamespaceSnapshot(page);
    const input = page.getByTestId('save-import-input');

    await openConfirmation(page, THREE_KEY_FILE);
    await expect(page.getByTestId('save-import-overlay')).toHaveCount(1);
    await expect(page.getByRole('alertdialog')).toContainText(
      '将用存档里的 3 个键整份覆盖本机数据',
    );

    // While the first confirmation is pending the page-scoped guard must
    // ignore the new file and reset the input without stacking a layer.
    await page.setInputFiles('[data-testid="save-import-input"]', ONE_KEY_FILE);
    await expect(input).toHaveValue('');
    await expect(page.getByRole('alertdialog')).toHaveCount(1);
    await expect(page.getByTestId('save-import-overlay')).toHaveCount(1);
    await expect(page.getByRole('alertdialog')).toContainText(
      '将用存档里的 3 个键整份覆盖本机数据',
    );

    await page.getByTestId('save-import-cancel').click();
    await expectNoConfirmationLayer(page);
    await expectStorageUnchanged(page, before, 'second selection while open');
    await expectNoNetworkCalls(page, 'second selection while open');
  });
}
