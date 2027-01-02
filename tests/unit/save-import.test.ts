// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  importSaveFile,
  saveImportFailureMessage,
  type SaveImportFile,
  type SaveImportOptions,
} from '../../src/app/save-import';
import { StorageService } from '../../src/core/storage';
import {
  BEST_SCORE_GAME_IDS,
  readBestScore,
  readBestScores,
  type BestScoreDifficulty,
  type BestScoreGameId,
} from '../../src/share/best-scores';
import { createDailyRecords } from '../../src/share/daily-record';
import { DIFFICULTY_TIERS } from '../../src/share/difficulty';
import type { ReportCard } from '../../src/share/report-card';
import { createReportHistory } from '../../src/share/report-history';
import {
  SAVE_FILE_APP,
  SAVE_FILE_FORMAT,
  SAVE_FILE_KEY_PREFIX,
  SAVE_FILE_MAX_BYTES,
  SAVE_FILE_MAX_KEYS,
  SAVE_FILE_VERSION,
  exportSaveFile,
  type SaveFileErrorCode,
  type SaveFileStorage,
} from '../../src/share/save-file';

const PREFIX = SAVE_FILE_KEY_PREFIX;
const NOW = Date.UTC(2026, 11, 9, 3, 30);
const EXPORTED_AT = Date.UTC(2026, 11, 8, 1, 15);

/** In-memory `SaveFileStorage` that also records every mutation. */
class MemoryStorage implements SaveFileStorage {
  readonly values = new Map<string, string>();
  readonly mutations: string[] = [];

  get length(): number {
    return this.values.size;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.mutations.push(`set:${key}`);
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.mutations.push(`remove:${key}`);
    this.values.delete(key);
  }

  snapshot(): Map<string, string> {
    return new Map(this.values);
  }
}

/** Storage that fails exactly one write, as a full quota would. */
class WriteFailingStorage extends MemoryStorage {
  failKey: string | null = null;

  override setItem(key: string, value: string): void {
    if (key === this.failKey) {
      throw new Error('quota exceeded');
    }
    super.setItem(key, value);
  }
}

function card(overrides: Partial<ReportCard> = {}): ReportCard {
  return {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'won',
    primaryNumber: 42,
    secondaryNumbers: [1, 2],
    timeLabel: '2026-12-08 09:15',
    accent: '#4caf50',
    ...overrides,
  };
}

const REPORT_ENTRY = { at: EXPORTED_AT, card: card() };
const DAILY_ENTRY = { date: '2026-12-08', game: 'snake', card: card() };

/** The three representative keys the acceptance criteria read back. */
const KEY_VALUES: Readonly<Record<string, string>> = {
  [`${PREFIX}report.history`]: JSON.stringify({
    version: 1,
    entries: [REPORT_ENTRY],
  }),
  [`${PREFIX}daily.history`]: JSON.stringify({
    version: 1,
    entries: [DAILY_ENTRY],
  }),
  [`${PREFIX}snake.highscore`]: '42',
};

const BEST_SCORE_VALUES: Readonly<
  Record<BestScoreGameId, Readonly<Record<BestScoreDifficulty, number>>>
> = {
  snake: { easy: 121, normal: 232, hard: 343 },
  tetris: { easy: 454, normal: 565, hard: 676 },
  '2048': { easy: 787, normal: 898, hard: 909 },
  breakout: { easy: 1111, normal: 2222, hard: 3333 },
};

function bestScoreKey(
  gameId: BestScoreGameId,
  tier: BestScoreDifficulty,
): string {
  return `${PREFIX}${gameId}.best.${tier}`;
}

function bestScoreEntries(): Array<readonly [string, string]> {
  const entries: Array<readonly [string, string]> = [];
  for (const gameId of BEST_SCORE_GAME_IDS) {
    for (const tier of DIFFICULTY_TIERS) {
      entries.push([
        bestScoreKey(gameId, tier),
        String(BEST_SCORE_VALUES[gameId][tier]),
      ]);
    }
  }
  return entries;
}

function sortedBestScoreEntries(): Array<readonly [string, string]> {
  return [...bestScoreEntries()].sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

interface SavePayload {
  readonly keys: Readonly<Record<string, string>>;
  readonly format?: string;
  readonly version?: number;
  readonly app?: string;
  readonly exportedAt?: number;
}

function saveText(payload: SavePayload): string {
  return JSON.stringify({
    format: payload.format ?? SAVE_FILE_FORMAT,
    version: payload.version ?? SAVE_FILE_VERSION,
    app: payload.app ?? SAVE_FILE_APP,
    exportedAt: payload.exportedAt ?? EXPORTED_AT,
    keys: payload.keys,
  });
}

type TestFile = SaveImportFile & {
  readonly text: Mock<() => Promise<string>>;
};

/** Fake selected file; its size defaults to the real UTF-8 byte length. */
function fileFor(
  content: string,
  options: { size?: number; read?: () => Promise<string> } = {},
): TestFile {
  return {
    size: options.size ?? new TextEncoder().encode(content).length,
    text: vi.fn(options.read ?? (async () => content)),
  };
}

function importOptions(
  storage: SaveFileStorage | null,
  overrides: Partial<SaveImportOptions> = {},
): SaveImportOptions {
  return {
    storage,
    document,
    now: () => NOW,
    ...overrides,
  };
}

/** Wait until the module has mounted its confirmation layer. */
async function openDialog(): Promise<HTMLElement> {
  return vi.waitFor(() => {
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]');
    if (dialog === null) {
      throw new Error('confirmation layer is not open');
    }
    return dialog;
  });
}

function control(which: 'cancel' | 'confirm'): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(
    `[data-testid="save-import-${which}"]`,
  );
  if (button === null) {
    throw new Error(`missing ${which} control`);
  }
  return button;
}

/** Dispatch one keydown from the focused element, as a browser would. */
function pressKey(key: string, init: KeyboardEventInit = {}): void {
  const target: EventTarget = document.activeElement ?? document;
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );
}

beforeEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = '';
});

afterEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('importSaveFile confirmation', () => {
  it('writes the file only after confirm and reports the key count', async () => {
    const storage = new MemoryStorage();
    storage.setItem(`${PREFIX}old.data`, 'old');
    storage.setItem('other:key', 'keep');
    storage.mutations.length = 0;

    const file = fileFor(saveText({ keys: KEY_VALUES }));
    const pending = importSaveFile(file, importOptions(storage));
    await openDialog();
    expect(
      document.querySelector('[data-testid="save-import-overlay"]'),
    ).not.toBeNull();
    expect(storage.mutations).toEqual([]);

    control('confirm').click();
    const result = await pending;

    expect(result).toEqual({
      ok: true,
      keyCount: 3,
      removed: 1,
      importedAt: NOW,
    });
    expect(storage.getItem(`${PREFIX}old.data`)).toBeNull();
    expect(storage.getItem('other:key')).toBe('keep');
    for (const [key, value] of Object.entries(KEY_VALUES)) {
      expect(storage.getItem(key)).toBe(value);
    }
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(
      document.querySelector('[data-testid="save-import-overlay"]'),
    ).toBeNull();
  });

  it('describes the whole replacement in an alertdialog', async () => {
    const storage = new MemoryStorage();
    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage),
    );
    const dialog = await openDialog();

    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain(
      '将用存档里的 3 个键整份覆盖本机数据',
    );
    expect(control('cancel').textContent).toBe('取消');
    expect(control('confirm').textContent).toBe('确认导入');

    control('cancel').click();
    await pending;
  });

  it('focuses the cancel action by default', async () => {
    const storage = new MemoryStorage();
    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage),
    );
    await openDialog();

    expect(document.activeElement).toBe(control('cancel'));

    control('cancel').click();
    await pending;
  });

  it('cancel leaves every stored key unchanged and restores focus', async () => {
    const storage = new MemoryStorage();
    storage.setItem(`${PREFIX}keep`, 'same');
    const before = storage.snapshot();
    storage.mutations.length = 0;

    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();

    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage),
    );
    await openDialog();
    control('cancel').click();
    const result = await pending;

    expect(result).toMatchObject({ ok: false, code: 'cancelled' });
    expect(storage.snapshot()).toEqual(before);
    expect(storage.mutations).toEqual([]);
    expect(document.activeElement).toBe(opener);
  });

  it('restores focus in an injected cross-realm document', async () => {
    const storage = new MemoryStorage();
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const frameDocument = frame.contentDocument;
    if (frameDocument === null) {
      throw new Error('iframe document is unavailable');
    }
    // Guard the premise: the injected document must have its own window and
    // HTMLElement constructor from a different realm than the host global, or
    // this test proves nothing.
    const frameWindow = frameDocument.defaultView;
    if (frameWindow === null) {
      throw new Error('iframe window is unavailable');
    }
    expect(frameWindow.HTMLElement).not.toBe(HTMLElement);

    const opener = frameDocument.createElement('button');
    frameDocument.body.append(opener);
    opener.focus();

    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage, { document: frameDocument }),
    );
    await vi.waitFor(() => {
      if (frameDocument.querySelector('[role="alertdialog"]') === null) {
        throw new Error('confirmation layer is not open');
      }
    });
    const cancel = frameDocument.querySelector<HTMLElement>(
      '[data-testid="save-import-cancel"]',
    );
    expect(cancel).not.toBeNull();
    expect(frameDocument.activeElement).toBe(cancel);

    cancel?.click();
    const result = await pending;

    expect(result).toMatchObject({ ok: false, code: 'cancelled' });
    expect(frameDocument.activeElement).toBe(opener);
  });

  it('opens and cancels in an injected document without a window', async () => {
    const storage = new MemoryStorage();
    const windowless = document.implementation.createHTMLDocument('windowless');
    expect(windowless.defaultView).toBeNull();
    // The no-window fallback records the host-realm active element (body) as
    // the focus to restore; losing it would throw and surface as invalid-input.
    const restoreFocus = vi.spyOn(windowless.body, 'focus');

    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage, { document: windowless }),
    );
    await vi.waitFor(() => {
      if (windowless.querySelector('[role="alertdialog"]') === null) {
        throw new Error('confirmation layer is not open');
      }
    });
    const cancel = windowless.querySelector<HTMLElement>(
      '[data-testid="save-import-cancel"]',
    );
    expect(cancel).not.toBeNull();

    cancel?.click();
    const result = await pending;

    expect(result).toMatchObject({ ok: false, code: 'cancelled' });
    expect(windowless.querySelector('[role="alertdialog"]')).toBeNull();
    expect(restoreFocus).toHaveBeenCalledTimes(1);
    expect(storage.mutations).toEqual([]);
  });

  it('Escape cancels without writing', async () => {
    const storage = new MemoryStorage();
    storage.setItem(`${PREFIX}keep`, 'same');
    const before = storage.snapshot();
    storage.mutations.length = 0;

    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage),
    );
    await openDialog();
    control('cancel').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    const result = await pending;

    expect(result).toMatchObject({ ok: false, code: 'cancelled' });
    expect(storage.snapshot()).toEqual(before);
    expect(storage.mutations).toEqual([]);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('does not read the clock before the player confirms', async () => {
    const storage = new MemoryStorage();
    const now = vi.fn(() => NOW);
    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage, { now }),
    );
    await openDialog();
    expect(now).not.toHaveBeenCalled();

    control('cancel').click();
    await pending;
    expect(now).not.toHaveBeenCalled();
  });

  it('cycles Tab and Shift+Tab only between the dialog controls', async () => {
    const storage = new MemoryStorage();
    const opener = document.createElement('button');
    opener.textContent = '背景按钮';
    document.body.append(opener);

    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage),
    );
    await openDialog();

    const cancel = control('cancel');
    const confirm = control('confirm');
    expect(document.activeElement).toBe(cancel);
    expect(opener.hasAttribute('inert')).toBe(true);

    pressKey('Tab');
    expect(document.activeElement).toBe(confirm);
    pressKey('Tab');
    expect(document.activeElement).toBe(cancel);
    pressKey('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(confirm);
    pressKey('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(cancel);

    // Even if focus starts outside the dialog, the next Tab pulls it back in
    // rather than letting the page behind the overlay keep it.
    opener.focus();
    pressKey('Tab');
    expect(document.activeElement).toBe(cancel);
    opener.focus();
    pressKey('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(confirm);

    cancel.click();
    await pending;
  });

  it('inerts every background body node while open and restores exact values', async () => {
    const storage = new MemoryStorage();
    const app = document.createElement('div');
    app.id = 'app';
    const alreadyInert = document.createElement('div');
    alreadyInert.id = 'already-inert';
    alreadyInert.setAttribute('inert', 'true');
    document.body.append(app, alreadyInert);

    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage),
    );
    await openDialog();

    const overlay = document.querySelector<HTMLElement>(
      '[data-testid="save-import-overlay"]',
    );
    expect(overlay).not.toBeNull();
    expect(app.getAttribute('inert')).toBe('');
    expect(alreadyInert.getAttribute('inert')).toBe('');
    expect(overlay?.hasAttribute('inert')).toBe(false);

    control('cancel').click();
    await pending;

    expect(app.hasAttribute('inert')).toBe(false);
    expect(alreadyInert.getAttribute('inert')).toBe('true');
    expect(
      document.querySelector('[data-testid="save-import-overlay"]'),
    ).toBeNull();
  });

  it('aborting while open closes the layer, removes its listeners and never writes', async () => {
    const storage = new MemoryStorage();
    storage.setItem(`${PREFIX}keep`, 'same');
    const before = storage.snapshot();
    storage.mutations.length = 0;

    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();

    const controller = new AbortController();
    const removeKeydown = vi.spyOn(document, 'removeEventListener');
    const removeAbort = vi.spyOn(controller.signal, 'removeEventListener');

    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage, { signal: controller.signal }),
    );
    await openDialog();
    expect(opener.hasAttribute('inert')).toBe(true);
    expect(storage.mutations).toEqual([]);

    controller.abort();
    const result = await pending;

    expect(result).toMatchObject({ ok: false, code: 'cancelled' });
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(
      document.querySelector('[data-testid="save-import-overlay"]'),
    ).toBeNull();
    expect(opener.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(storage.snapshot()).toEqual(before);
    expect(storage.mutations).toEqual([]);
    expect(removeKeydown).toHaveBeenCalledWith(
      'keydown',
      expect.any(Function),
    );
    expect(removeAbort).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('leaves the DOM untouched when the signal is already aborted', async () => {
    const storage = new MemoryStorage();
    storage.setItem(`${PREFIX}keep`, 'same');
    const before = storage.snapshot();
    storage.mutations.length = 0;
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const controller = new AbortController();
    controller.abort();

    const result = await importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage, { signal: controller.signal }),
    );

    expect(result).toMatchObject({ ok: false, code: 'cancelled' });
    expect(
      document.querySelector('[data-testid="save-import-overlay"]'),
    ).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(opener.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(storage.snapshot()).toEqual(before);
    expect(storage.mutations).toEqual([]);
  });

  it('settles exactly once when cancel, confirm and Escape are repeated', async () => {
    const storage = new MemoryStorage();
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const focus = vi.spyOn(opener, 'focus');

    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage),
    );
    await openDialog();

    const cancel = control('cancel');
    const confirm = control('confirm');
    let settled = 0;
    void pending.then(() => {
      settled += 1;
    });

    cancel.click();
    cancel.click();
    confirm.click();
    pressKey('Escape');

    const result = await pending;

    expect(result).toMatchObject({ ok: false, code: 'cancelled' });
    expect(settled).toBe(1);
    expect(focus).toHaveBeenCalledTimes(1);
    expect(
      document.querySelector('[data-testid="save-import-overlay"]'),
    ).toBeNull();
    expect(storage.mutations).toEqual([]);
  });
});

describe('importSaveFile validation', () => {
  const invalidCases: ReadonlyArray<{
    readonly name: string;
    readonly payload: SavePayload;
    readonly code: SaveFileErrorCode;
    readonly reason: string;
  }> = [
    {
      name: 'a foreign format',
      payload: { keys: KEY_VALUES, format: 'other-app-save' },
      code: 'invalid-format',
      reason: '格式',
    },
    {
      name: 'an unsupported version',
      payload: { keys: KEY_VALUES, version: SAVE_FILE_VERSION + 1 },
      code: 'unsupported-version',
      reason: '版本',
    },
    {
      name: 'a key outside the namespace',
      payload: { keys: { 'other:key': 'x' } },
      code: 'invalid-key',
      reason: PREFIX,
    },
    {
      name: 'a non-string value',
      payload: {
        keys: { [`${PREFIX}bad.value`]: 42 as unknown as string },
      },
      code: 'invalid-value',
      reason: '字符串',
    },
    {
      name: 'too many keys',
      payload: {
        keys: Object.fromEntries(
          Array.from({ length: SAVE_FILE_MAX_KEYS + 1 }, (_, index) => [
            `${PREFIX}key.${index}`,
            'x',
          ]),
        ),
      },
      code: 'too-many-keys',
      reason: `${SAVE_FILE_MAX_KEYS}`,
    },
  ];

  it.each(invalidCases)(
    'rejects $name without touching storage or showing the layer',
    async ({ payload, code, reason }) => {
      const storage = new MemoryStorage();
      storage.setItem(`${PREFIX}old.data`, 'old');
      const before = storage.snapshot();
      storage.mutations.length = 0;

      const result = await importSaveFile(
        fileFor(saveText(payload)),
        importOptions(storage),
      );

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe(code);
        expect(result.reason).toContain(reason);
      }
      expect(storage.snapshot()).toEqual(before);
      expect(storage.mutations).toEqual([]);
      expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    },
  );

  it('rejects invalid JSON without touching storage', async () => {
    const storage = new MemoryStorage();
    storage.setItem(`${PREFIX}old.data`, 'old');
    const before = storage.snapshot();
    storage.mutations.length = 0;

    const result = await importSaveFile(
      fileFor('{not json'),
      importOptions(storage),
    );

    expect(result).toMatchObject({ ok: false, code: 'invalid-json' });
    if (!result.ok) {
      expect(result.reason).toContain('JSON');
    }
    expect(storage.snapshot()).toEqual(before);
    expect(storage.mutations).toEqual([]);
  });

  it('rejects an oversized file before reading it', async () => {
    const storage = new MemoryStorage();
    const file = fileFor(saveText({ keys: KEY_VALUES }), {
      size: SAVE_FILE_MAX_BYTES + 1,
    });

    const result = await importSaveFile(file, importOptions(storage));

    expect(result).toMatchObject({ ok: false, code: 'too-large' });
    if (!result.ok) {
      expect(result.reason).toContain(`${SAVE_FILE_MAX_BYTES}`);
    }
    expect(file.text).not.toHaveBeenCalled();
    expect(storage.mutations).toEqual([]);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('still rejects an oversized text when the file under-reports its size', async () => {
    const storage = new MemoryStorage();
    const hugeText = saveText({
      keys: { [`${PREFIX}blob`]: 'x'.repeat(SAVE_FILE_MAX_BYTES + 1) },
    });
    const file = fileFor(hugeText, { size: 1 });

    const result = await importSaveFile(file, importOptions(storage));

    expect(result).toMatchObject({ ok: false, code: 'too-large' });
    expect(file.text).toHaveBeenCalledTimes(1);
    expect(storage.mutations).toEqual([]);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('rejects a missing file without touching storage', async () => {
    const storage = new MemoryStorage();
    const result = await importSaveFile(null, importOptions(storage));

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(storage.mutations).toEqual([]);
  });

  it('reports a file the browser cannot read', async () => {
    const storage = new MemoryStorage();
    const file = fileFor('', {
      read: async () => {
        throw new Error('file moved');
      },
    });

    const result = await importSaveFile(file, importOptions(storage));

    expect(result).toMatchObject({ ok: false, code: 'file-unreadable' });
    expect(storage.mutations).toEqual([]);
  });
});

describe('importSaveFile storage contract', () => {
  it('writes report.history, daily.history and snake.highscore in their original formats', async () => {
    const storage = new MemoryStorage();
    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage),
    );
    await openDialog();
    control('confirm').click();
    const result = await pending;
    expect(result.ok).toBe(true);

    for (const [key, value] of Object.entries(KEY_VALUES)) {
      expect(storage.getItem(key)).toBe(value);
    }

    const service = new StorageService(storage);
    expect(createReportHistory(service).list()).toEqual([REPORT_ENTRY]);
    expect(createDailyRecords(service).list()).toEqual([DAILY_ENTRY]);
    expect(service.getNumber('snake.highscore', 0)).toBe(42);
  });

  it('round-trips exported best-score keys for four games and three tiers byte-for-byte', async () => {
    const fetchSpy =
      typeof globalThis.fetch === 'function'
        ? vi.spyOn(globalThis, 'fetch')
        : null;
    const xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const xhrSendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const webSocketSendSpy = vi.spyOn(WebSocket.prototype, 'send');

    const source = new MemoryStorage();
    for (const [key, value] of bestScoreEntries()) {
      source.setItem(key, value);
    }
    const exported = exportSaveFile(source, { exportedAt: EXPORTED_AT });
    expect(exported.ok).toBe(true);
    if (!exported.ok) {
      throw new Error(exported.reason);
    }

    const target = new MemoryStorage();
    target.setItem(`${PREFIX}old.best`, 'old');
    target.setItem('other:key', 'keep');
    target.mutations.length = 0;

    const pending = importSaveFile(
      fileFor(exported.text),
      importOptions(target),
    );
    await openDialog();
    control('confirm').click();
    const result = await pending;

    expect(result).toMatchObject({ ok: true, keyCount: 12, removed: 1 });
    expect(target.getItem(`${PREFIX}old.best`)).toBeNull();
    expect(target.getItem('other:key')).toBe('keep');
    expect(
      [...target.snapshot().entries()].filter(([key]) =>
        key.startsWith(PREFIX),
      ),
    ).toEqual(sortedBestScoreEntries());

    const service = new StorageService(target);
    for (const gameId of BEST_SCORE_GAME_IDS) {
      expect(readBestScores(service, gameId)).toEqual(
        BEST_SCORE_VALUES[gameId],
      );
      for (const tier of DIFFICULTY_TIERS) {
        const key = bestScoreKey(gameId, tier);
        const expectedValue = String(BEST_SCORE_VALUES[gameId][tier]);
        expect(target.getItem(key)).toBe(expectedValue);
        expect(readBestScore(service, gameId, tier)).toBe(
          BEST_SCORE_VALUES[gameId][tier],
        );
      }
    }
    for (const [key] of sortedBestScoreEntries()) {
      expect(target.mutations).toContain(`set:${key}`);
    }
    if (fetchSpy !== null) {
      expect(fetchSpy).not.toHaveBeenCalled();
    }
    expect(xhrOpenSpy).not.toHaveBeenCalled();
    expect(xhrSendSpy).not.toHaveBeenCalled();
    expect(webSocketSendSpy).not.toHaveBeenCalled();
  });

  it('restores legacy snake and 2048 best scores to the normal tier only', async () => {
    const storage = new MemoryStorage();
    const keys = {
      [`${PREFIX}snake.highscore`]: '42',
      [`${PREFIX}2048.best`]: '2048',
    };

    const pending = importSaveFile(
      fileFor(saveText({ keys })),
      importOptions(storage),
    );
    await openDialog();
    control('confirm').click();
    const result = await pending;

    expect(result).toMatchObject({ ok: true, keyCount: 2, removed: 0 });
    expect([...storage.snapshot().entries()].sort()).toEqual(
      Object.entries(keys).sort(),
    );

    const service = new StorageService(storage);
    expect(readBestScores(service, 'snake')).toEqual({
      easy: 0,
      normal: 42,
      hard: 0,
    });
    expect(readBestScores(service, '2048')).toEqual({
      easy: 0,
      normal: 2048,
      hard: 0,
    });
    expect(readBestScores(service, 'tetris')).toEqual({
      easy: 0,
      normal: 0,
      hard: 0,
    });
    expect(readBestScores(service, 'breakout')).toEqual({
      easy: 0,
      normal: 0,
      hard: 0,
    });
    for (const [gameId, expected] of [
      ['snake', 42],
      ['2048', 2048],
    ] as const) {
      expect(readBestScore(service, gameId, 'normal')).toBe(expected);
      expect(readBestScore(service, gameId, 'easy')).toBe(0);
      expect(readBestScore(service, gameId, 'hard')).toBe(0);
    }
  });

  it('preserves invalid and negative best-score bytes while readers fall back to 0', async () => {
    const invalidValues = [
      '-1',
      '-99',
      '',
      'abc',
      '1.5',
      ' 7 ',
      '9007199254740992',
    ];
    const keys: Record<string, string> = {};
    let index = 0;
    for (const gameId of BEST_SCORE_GAME_IDS) {
      for (const tier of DIFFICULTY_TIERS) {
        keys[bestScoreKey(gameId, tier)] =
          invalidValues[index % invalidValues.length] ?? '';
        index += 1;
      }
    }
    keys[`${PREFIX}snake.highscore`] = '-5';
    keys[`${PREFIX}2048.best`] = 'not-a-number';

    const storage = new MemoryStorage();
    const pending = importSaveFile(
      fileFor(saveText({ keys })),
      importOptions(storage),
    );
    await openDialog();
    control('confirm').click();
    const result = await pending;

    expect(result).toMatchObject({
      ok: true,
      keyCount: Object.keys(keys).length,
      removed: 0,
    });
    for (const [key, value] of Object.entries(keys)) {
      expect(storage.getItem(key)).toBe(value);
    }
    const service = new StorageService(storage);
    for (const gameId of BEST_SCORE_GAME_IDS) {
      expect(readBestScores(service, gameId)).toEqual({
        easy: 0,
        normal: 0,
        hard: 0,
      });
      for (const tier of DIFFICULTY_TIERS) {
        expect(readBestScore(service, gameId, tier)).toBe(0);
      }
    }
  });

  it('keeps the previous data and reports storage-unavailable when a write fails', async () => {
    const storage = new WriteFailingStorage();
    storage.setItem(`${PREFIX}old.data`, 'old');
    storage.setItem('other:key', 'keep');
    storage.mutations.length = 0;
    storage.failKey = `${PREFIX}daily.history`;

    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage),
    );
    await openDialog();
    control('confirm').click();
    const result = await pending;

    expect(result).toMatchObject({ ok: false, code: 'storage-unavailable' });
    expect(storage.getItem(`${PREFIX}old.data`)).toBe('old');
    expect(storage.getItem(`${PREFIX}daily.history`)).toBeNull();
    expect(storage.getItem('other:key')).toBe('keep');
  });

  it('never reads or writes the ambient localStorage', async () => {
    window.localStorage.setItem(`${PREFIX}ambient`, 'keep');
    const storage = new MemoryStorage();

    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage),
    );
    await openDialog();
    control('confirm').click();
    await pending;

    expect(window.localStorage.getItem(`${PREFIX}ambient`)).toBe('keep');
    expect(window.localStorage.length).toBe(1);
    expect(storage.getItem(`${PREFIX}ambient`)).toBeNull();
  });

  it('reports a failing clock without writing', async () => {
    const storage = new MemoryStorage();
    storage.setItem(`${PREFIX}old.data`, 'old');
    const before = storage.snapshot();
    storage.mutations.length = 0;

    const pending = importSaveFile(
      fileFor(saveText({ keys: KEY_VALUES })),
      importOptions(storage, {
        now: () => {
          throw new Error('no clock');
        },
      }),
    );
    await openDialog();
    control('confirm').click();
    const result = await pending;

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(storage.snapshot()).toEqual(before);
    expect(storage.mutations).toEqual([]);
  });
});

describe('saveImportFailureMessage', () => {
  it('maps every save-contract code to non-empty Chinese copy', () => {
    const codes: readonly SaveFileErrorCode[] = [
      'storage-unavailable',
      'invalid-input',
      'invalid-json',
      'invalid-format',
      'unsupported-version',
      'invalid-app',
      'invalid-exported-at',
      'invalid-keys',
      'invalid-key',
      'prototype-key',
      'invalid-value',
      'too-many-keys',
      'too-large',
      'unsupported-mode',
    ];
    for (const code of codes) {
      expect(saveImportFailureMessage(code).length).toBeGreaterThan(0);
    }
    expect(
      saveImportFailureMessage('constructor' as SaveFileErrorCode),
    ).toBe('导入存档失败，请重试。');
  });
});
