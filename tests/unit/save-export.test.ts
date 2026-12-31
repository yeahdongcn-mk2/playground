// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  SAVE_EXPORT_MIME,
  downloadSaveFile,
  exportCurrentSave,
  probeSaveStorage,
  saveFileName,
  type SaveExportFailure,
  type SaveExportResult,
  type SaveExportSuccess,
} from '../../src/app/save-export';
import { StorageService } from '../../src/core/storage';
import {
  BEST_SCORE_GAME_IDS,
  readBestScore,
  readBestScores,
  type BestScoreDifficulty,
  type BestScoreGameId,
} from '../../src/share/best-scores';
import { DIFFICULTY_TIERS } from '../../src/share/difficulty';
import {
  SAVE_FILE_APP,
  SAVE_FILE_FORMAT,
  SAVE_FILE_KEY_PREFIX,
  SAVE_FILE_VERSION,
  applySaveFile,
  type SaveFileStorage,
} from '../../src/share/save-file';

const PREFIX = SAVE_FILE_KEY_PREFIX;
/** Local 2026-01-02 03:04:05; every field is single-digit except day 02. */
const EXPORTED_AT = new Date(2026, 0, 2, 3, 4, 5).getTime();

class MemoryStorage implements SaveFileStorage {
  readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null;
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

class ThrowingStorage implements SaveFileStorage {
  get length(): number {
    throw new Error('storage unavailable');
  }

  key(): string | null {
    throw new Error('storage unavailable');
  }

  getItem(): string | null {
    throw new Error('storage unavailable');
  }

  setItem(): void {
    throw new Error('storage unavailable');
  }

  removeItem(): void {
    throw new Error('storage unavailable');
  }
}

/** Records every mutation so "export writes nothing" is asserted directly. */
class RecordingStorage extends MemoryStorage {
  readonly writes: string[] = [];

  override setItem(key: string, value: string): void {
    this.writes.push(`set:${key}`);
    super.setItem(key, value);
  }

  override removeItem(key: string): void {
    this.writes.push(`remove:${key}`);
    super.removeItem(key);
  }
}

interface ClickedState {
  readonly anchor: HTMLAnchorElement;
  readonly connected: boolean;
  readonly parent: Element | null;
  readonly display: string;
}

interface DownloadHarness {
  readonly document: Document;
  readonly createObjectURL: Mock<(blob: Blob) => string>;
  readonly revokeObjectURL: Mock<(url: string) => void>;
  readonly clicked: HTMLAnchorElement[];
  readonly clickStates: ClickedState[];
  readonly clickSpy: ReturnType<typeof vi.spyOn>;
}

/**
 * Seam harness: a real jsdom document, inert `URL` seams and a click spy.
 *
 * The spy replaces the real click, so jsdom never tries to navigate to the
 * synthetic `blob:` URL, and it still records the anchor the module clicked.
 * `clickStates` captures the anchor exactly as it looked at click time, which
 * lets a test assert that it was mounted and hidden before the click ran.
 */
function installDownloadHarness(
  objectUrl = 'blob:save-export',
  onClick?: (anchor: HTMLAnchorElement) => void,
): DownloadHarness {
  const clicked: HTMLAnchorElement[] = [];
  const clickStates: ClickedState[] = [];
  const createObjectURL = vi.fn<(blob: Blob) => string>(() => objectUrl);
  const revokeObjectURL = vi.fn<(url: string) => void>();
  const clickSpy = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
      clickStates.push({
        anchor: this,
        connected: this.isConnected,
        parent: this.parentElement,
        display: this.style.display,
      });
      onClick?.(this);
    });
  return {
    document,
    createObjectURL,
    revokeObjectURL,
    clicked,
    clickStates,
    clickSpy,
  };
}

function seed(
  storage: MemoryStorage,
  entries: ReadonlyArray<readonly [string, string]>,
): void {
  for (const [key, value] of entries) {
    storage.values.set(key, value);
  }
}

const BEST_SCORE_VALUES: Readonly<
  Record<BestScoreGameId, Readonly<Record<BestScoreDifficulty, number>>>
> = {
  snake: { easy: 111, normal: 222, hard: 333 },
  tetris: { easy: 444, normal: 555, hard: 666 },
  '2048': { easy: 777, normal: 888, hard: 999 },
  breakout: { easy: 1001, normal: 2002, hard: 3003 },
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

function expectFailure<T extends { readonly ok: boolean }>(
  result: T,
): Extract<T, { readonly ok: false }> {
  expect(result.ok).toBe(false);
  if (result.ok) {
    throw new Error('expected a failure result');
  }
  return result as Extract<T, { readonly ok: false }>;
}

function expectSuccess(result: SaveExportResult): SaveExportSuccess {
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error(result.reason);
  }
  return result;
}

function exportOptions(harness: DownloadHarness) {
  return {
    exportedAt: EXPORTED_AT,
    document: harness.document,
    createObjectURL: harness.createObjectURL,
    revokeObjectURL: harness.revokeObjectURL,
  } as const;
}

function downloadedBlob(harness: DownloadHarness): Blob {
  const blob = harness.createObjectURL.mock.calls[0]?.[0] as Blob | undefined;
  if (blob === undefined) {
    throw new Error('the export did not create an object URL');
  }
  return blob;
}

async function downloadedPayload(
  harness: DownloadHarness,
): Promise<Record<string, unknown>> {
  return JSON.parse(await downloadedBlob(harness).text()) as Record<
    string,
    unknown
  >;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('save-export shared local time helper', () => {
  const SAVE_SOURCE = readFileSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      '..',
      '..',
      'src',
      'app',
      'save-export.ts',
    ),
    'utf8',
  );

  it('reuses page-shared localDateTimeParts instead of keeping local padding', () => {
    expect(SAVE_SOURCE).toMatch(
      /import\s*\{[^}]*\blocalDateTimeParts\b[^}]*\}\s*from\s*'\.\/page-shared'/,
    );
    expect(SAVE_SOURCE).toMatch(/\blocalDateTimeParts\s*\(/);
    expect(SAVE_SOURCE).not.toMatch(/\bfunction\s+pad2\b/);
    expect(SAVE_SOURCE).not.toContain(".padStart(2, '0')");
  });
});

describe('saveFileName', () => {
  it('formats a local timestamp with zero-padded fields', () => {
    expect(saveFileName(EXPORTED_AT)).toBe(
      'playground-arcade-save-20260102-030405.json',
    );
  });

  it('keeps two-digit fields and pads the remaining single digits', () => {
    const instant = new Date(2026, 10, 9, 8, 7, 6).getTime();
    expect(saveFileName(instant)).toBe(
      'playground-arcade-save-20261109-080706.json',
    );
  });

  it('derives every field from the local clock', () => {
    const instant = new Date(2027, 11, 31, 23, 59, 58);
    const pad = (value: number) => String(value).padStart(2, '0');
    const expected =
      `playground-arcade-save-${instant.getFullYear()}` +
      `${pad(instant.getMonth() + 1)}${pad(instant.getDate())}` +
      `-${pad(instant.getHours())}${pad(instant.getMinutes())}` +
      `${pad(instant.getSeconds())}.json`;

    expect(saveFileName(instant.getTime())).toBe(expected);
  });

  it('formats a fixed instant in an explicitly pinned timezone', () => {
    const originalTz = process.env.TZ;
    // Date.UTC(2026, 0, 2, 3, 4, 5) is 11:04:05 in Asia/Shanghai but 03:04:05
    // in UTC, so a UTC-getter implementation fails here even when CI itself
    // runs in UTC. Setting process.env.TZ at runtime works on Node/POSIX; the
    // getHours sanity check turns a platform that ignores the switch into a
    // loud failure instead of a silently tautological assertion.
    process.env.TZ = 'Asia/Shanghai';
    try {
      expect(new Date(Date.UTC(2026, 0, 2, 3, 4, 5)).getHours()).toBe(11);
      expect(saveFileName(Date.UTC(2026, 0, 2, 3, 4, 5))).toBe(
        'playground-arcade-save-20260102-110405.json',
      );
    } finally {
      if (originalTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = originalTz;
      }
    }
  });

  it('rejects a timestamp that cannot name a local instant', () => {
    expect(() => saveFileName(Number.NaN)).toThrow(TypeError);
    expect(() => saveFileName(Number.POSITIVE_INFINITY)).toThrow(TypeError);
    expect(() => saveFileName(Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
  });
});

describe('exportCurrentSave', () => {
  it('downloads one JSON blob, clicks the anchor and revokes the URL', async () => {
    const storage = new MemoryStorage();
    seed(storage, [
      [`${PREFIX}snake.highscore`, '12'],
      [`${PREFIX}report.history`, '{"version":1,"entries":[]}'],
    ]);
    const harness = installDownloadHarness();

    const result = expectSuccess(
      exportCurrentSave(storage, exportOptions(harness)),
    );

    // The release must not happen inline: Firefox and WebKit may start reading
    // the blob only after the synthetic click returns, so revoking here would
    // cancel the download or leave an empty file.
    expect(harness.revokeObjectURL).not.toHaveBeenCalled();

    expect(result.filename).toBe(saveFileName(EXPORTED_AT));
    expect(result.keyCount).toBe(2);

    expect(harness.clicked).toHaveLength(1);
    const anchor = harness.clicked[0];
    if (anchor === undefined) {
      throw new Error('the export did not click an anchor');
    }
    expect(anchor.download).toBe(result.filename);
    expect(anchor.getAttribute('href')).toBe('blob:save-export');
    expect(document.body.contains(anchor)).toBe(false);

    expect(harness.createObjectURL).toHaveBeenCalledTimes(1);
    // Independent oracle for the MIME requirement: asserting the exported
    // constant against itself would keep passing if it drifted to text/plain.
    expect(SAVE_EXPORT_MIME).toBe('application/json');
    expect(downloadedBlob(harness).type).toBe('application/json');

    const payload = await downloadedPayload(harness);
    expect(payload).toMatchObject({
      format: SAVE_FILE_FORMAT,
      version: SAVE_FILE_VERSION,
      app: SAVE_FILE_APP,
      exportedAt: EXPORTED_AT,
      keys: {
        [`${PREFIX}report.history`]: '{"version":1,"entries":[]}',
        [`${PREFIX}snake.highscore`]: '12',
      },
    });

    await vi.waitFor(() => {
      expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1);
    });
    expect(harness.revokeObjectURL).toHaveBeenCalledWith('blob:save-export');
  });

  it('serializes the injected exportedAt value', async () => {
    const storage = new MemoryStorage();
    const harness = installDownloadHarness();
    const injected = Date.UTC(2030, 5, 6, 7, 8, 9);

    expectSuccess(
      exportCurrentSave(storage, { ...exportOptions(harness), exportedAt: injected }),
    );

    expect((await downloadedPayload(harness)).exportedAt).toBe(injected);
  });

  it('falls back to the injected clock when exportedAt is omitted', async () => {
    const storage = new MemoryStorage();
    const harness = installDownloadHarness();
    const now = vi.fn<() => number>(() => EXPORTED_AT);

    const result = expectSuccess(
      exportCurrentSave(storage, {
        document: harness.document,
        createObjectURL: harness.createObjectURL,
        revokeObjectURL: harness.revokeObjectURL,
        now,
      }),
    );

    expect(now).toHaveBeenCalledTimes(1);
    expect(result.exportedAt).toBe(EXPORTED_AT);
    expect((await downloadedPayload(harness)).exportedAt).toBe(EXPORTED_AT);
  });

  it('prefers exportedAt over the injected clock', () => {
    const storage = new MemoryStorage();
    const harness = installDownloadHarness();
    const now = vi.fn(() => {
      throw new Error('the injected clock must not be read');
    });

    const result = expectSuccess(
      exportCurrentSave(storage, { ...exportOptions(harness), now }),
    );

    expect(now).not.toHaveBeenCalled();
    expect(result.exportedAt).toBe(EXPORTED_AT);
  });

  it('exports an empty store as a legal empty save', async () => {
    const harness = installDownloadHarness();

    const result = expectSuccess(
      exportCurrentSave(new MemoryStorage(), exportOptions(harness)),
    );

    expect(result.keyCount).toBe(0);
    const payload = await downloadedPayload(harness);
    expect(payload.keys).toEqual({});
    await vi.waitFor(() => {
      expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1);
    });
  });

  it('leaves every storage key byte-for-byte unchanged', () => {
    const storage = new RecordingStorage();
    seed(storage, [
      [`${PREFIX}snake.highscore`, '12'],
      [`${PREFIX}daily.history`, '{"version":1,"entries":[]}'],
      ['other:key', 'keep me'],
      ['playground:v2:future', 'not mine'],
    ]);
    const before = new Map(storage.values);
    const harness = installDownloadHarness();

    expectSuccess(exportCurrentSave(storage, exportOptions(harness)));

    expect(storage.writes).toEqual([]);
    expect(new Map(storage.values)).toEqual(before);
  });

  it('downloads all four games and three tiers of best-score keys and round-trips them', async () => {
    const fetchSpy =
      typeof globalThis.fetch === 'function'
        ? vi.spyOn(globalThis, 'fetch')
        : null;
    const xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const xhrSendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const webSocketSendSpy = vi.spyOn(WebSocket.prototype, 'send');
    const storage = new RecordingStorage();
    seed(storage, bestScoreEntries());
    const before = new Map(storage.values);
    const harness = installDownloadHarness();

    const result = expectSuccess(
      exportCurrentSave(storage, exportOptions(harness)),
    );

    expect(result.filename).toBe('playground-arcade-save-20260102-030405.json');
    expect(result.keyCount).toBe(12);
    expect(storage.writes).toEqual([]);
    expect(new Map(storage.values)).toEqual(before);

    const blobText = await downloadedBlob(harness).text();
    const payload = JSON.parse(blobText) as {
      readonly format: string;
      readonly version: number;
      readonly app: string;
      readonly exportedAt: number;
      readonly keys: Record<string, string>;
    };
    expect(payload).toMatchObject({
      format: SAVE_FILE_FORMAT,
      version: SAVE_FILE_VERSION,
      app: SAVE_FILE_APP,
      exportedAt: EXPORTED_AT,
    });
    const expected = sortedBestScoreEntries();
    expect(Object.keys(payload.keys)).toEqual(expected.map(([key]) => key));
    expect(payload.keys).toEqual(Object.fromEntries(expected));

    const target = new MemoryStorage();
    seed(target, [
      [`${PREFIX}snake.best.easy`, '1'],
      ['other:key', 'keep me'],
    ]);
    const applied = applySaveFile(target, blobText, { mode: 'replace' });
    expect(applied).toEqual({ ok: true, written: 12, removed: 1 });
    expect(target.getItem('other:key')).toBe('keep me');
    expect(
      [...target.values.entries()].filter(([key]) => key.startsWith(PREFIX)),
    ).toEqual(expected);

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

    await vi.waitFor(() => {
      expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1);
    });
    if (fetchSpy !== null) {
      expect(fetchSpy).not.toHaveBeenCalled();
    }
    expect(xhrOpenSpy).not.toHaveBeenCalled();
    expect(xhrSendSpy).not.toHaveBeenCalled();
    expect(webSocketSendSpy).not.toHaveBeenCalled();
  });

  it('reports unreadable storage without starting a download', () => {
    const harness = installDownloadHarness();

    const failed: SaveExportFailure = expectFailure(
      exportCurrentSave(new ThrowingStorage(), exportOptions(harness)),
    );

    expect(failed.code).toBe('storage-unavailable');
    expect(failed.reason.length).toBeGreaterThan(0);
    expect(harness.createObjectURL).not.toHaveBeenCalled();
    expect(harness.clicked).toEqual([]);
  });

  it('reports null storage without starting a download', () => {
    const harness = installDownloadHarness();

    const failed = expectFailure(
      exportCurrentSave(null, exportOptions(harness)),
    );

    expect(failed.code).toBe('storage-unavailable');
    expect(harness.createObjectURL).not.toHaveBeenCalled();
    expect(harness.clicked).toEqual([]);
  });

  it('reports an invalid exportedAt without starting a download', () => {
    const harness = installDownloadHarness();

    const failed = expectFailure(
      exportCurrentSave(new MemoryStorage(), {
        ...exportOptions(harness),
        exportedAt: 1.5,
      }),
    );

    expect(failed.code).toBe('invalid-exported-at');
    expect(failed.reason.length).toBeGreaterThan(0);
    expect(harness.createObjectURL).not.toHaveBeenCalled();
    expect(harness.clicked).toEqual([]);
  });

  it('reports an unreadable clock without starting a download', () => {
    const harness = installDownloadHarness();

    const failed = expectFailure(
      exportCurrentSave(new MemoryStorage(), {
        document: harness.document,
        createObjectURL: harness.createObjectURL,
        revokeObjectURL: harness.revokeObjectURL,
        now: () => {
          throw new Error('clock unavailable');
        },
      }),
    );

    expect(failed.code).toBe('invalid-input');
    expect(harness.createObjectURL).not.toHaveBeenCalled();
    expect(harness.clicked).toEqual([]);
  });

  it('reports a missing document without starting a download', () => {
    const harness = installDownloadHarness();

    const failed = expectFailure(
      exportCurrentSave(new MemoryStorage(), {
        ...exportOptions(harness),
        document: null,
      }),
    );

    expect(failed.code).toBe('download-unavailable');
    expect(harness.createObjectURL).not.toHaveBeenCalled();
  });

  it('reports a null createObjectURL seam without creating a URL or anchor', () => {
    const harness = installDownloadHarness();

    const failed = expectFailure(
      exportCurrentSave(new MemoryStorage(), {
        ...exportOptions(harness),
        createObjectURL: null,
      }),
    );

    expect(failed.code).toBe('download-unavailable');
    expect(failed.reason.length).toBeGreaterThan(0);
    expect(harness.createObjectURL).not.toHaveBeenCalled();
    expect(harness.clicked).toEqual([]);
    expect(document.querySelectorAll('a')).toHaveLength(0);
  });

  it('reports a null revokeObjectURL seam without creating a URL or anchor', () => {
    const harness = installDownloadHarness();

    const failed = expectFailure(
      exportCurrentSave(new MemoryStorage(), {
        ...exportOptions(harness),
        revokeObjectURL: null,
      }),
    );

    expect(failed.code).toBe('download-unavailable');
    expect(failed.reason.length).toBeGreaterThan(0);
    // All seams are validated before anything is created, so no URL can leak.
    expect(harness.createObjectURL).not.toHaveBeenCalled();
    expect(harness.clicked).toEqual([]);
    expect(document.querySelectorAll('a')).toHaveLength(0);
  });

  it('mounts the anchor on documentElement when the body is null', () => {
    const harness = installDownloadHarness();
    const bodyDescriptor = Object.getOwnPropertyDescriptor(document, 'body');
    // Shadow the jsdom body getter so the helper has to fall back to
    // documentElement while every other part of the document stays real.
    Object.defineProperty(document, 'body', {
      configurable: true,
      get: () => null,
    });

    try {
      expectSuccess(
        exportCurrentSave(new MemoryStorage(), exportOptions(harness)),
      );

      const clickState = harness.clickStates[0];
      if (clickState === undefined) {
        throw new Error('the export did not click an anchor');
      }
      // The anchor must already be mounted, hidden, when click() runs.
      expect(clickState.connected).toBe(true);
      expect(clickState.parent).toBe(document.documentElement);
      expect(clickState.display).toBe('none');
      expect(document.documentElement.querySelectorAll('a')).toHaveLength(0);
    } finally {
      if (bodyDescriptor === undefined) {
        Reflect.deleteProperty(document, 'body');
      } else {
        Object.defineProperty(document, 'body', bodyDescriptor);
      }
    }
  });

  it('returns a failure instead of throwing when the click throws', async () => {
    const storage = new MemoryStorage();
    const harness = installDownloadHarness('blob:save-export', () => {
      throw new Error('click blocked');
    });

    const failed = expectFailure(
      exportCurrentSave(storage, exportOptions(harness)),
    );

    expect(failed.code).toBe('download-unavailable');
    expect(failed.reason.length).toBeGreaterThan(0);
    // The anchor was mounted for the failed click, then removed.
    expect(harness.clickStates[0]?.connected).toBe(true);
    expect(document.querySelectorAll('a')).toHaveLength(0);
    // The release must not happen inline, and must happen exactly once on the
    // next macrotask even though the click failed.
    expect(harness.revokeObjectURL).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1);
    });
    expect(harness.revokeObjectURL).toHaveBeenCalledWith('blob:save-export');
  });

  it('defaults to the browser URL object when the seams are omitted', async () => {
    const storage = new MemoryStorage();
    const harness = installDownloadHarness();
    const originalCreate = Object.getOwnPropertyDescriptor(
      URL,
      'createObjectURL',
    );
    const originalRevoke = Object.getOwnPropertyDescriptor(
      URL,
      'revokeObjectURL',
    );
    const createObjectURL = vi.fn<(blob: Blob) => string>(
      () => 'blob:global-url',
    );
    const revokeObjectURL = vi.fn<(url: string) => void>();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });

    try {
      expectSuccess(
        exportCurrentSave(storage, {
          exportedAt: EXPORTED_AT,
          document: harness.document,
        }),
      );

      expect(createObjectURL).toHaveBeenCalledTimes(1);
      // Wait before restoring the URL descriptor: the module reads the global
      // `URL.revokeObjectURL` from the scheduled task, not at call time.
      await vi.waitFor(() => {
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:global-url');
      });
    } finally {
      if (originalCreate === undefined) {
        Reflect.deleteProperty(URL, 'createObjectURL');
      } else {
        Object.defineProperty(URL, 'createObjectURL', originalCreate);
      }
      if (originalRevoke === undefined) {
        Reflect.deleteProperty(URL, 'revokeObjectURL');
      } else {
        Object.defineProperty(URL, 'revokeObjectURL', originalRevoke);
      }
    }
  });

  it('never calls fetch, XHR or WebSocket', () => {
    const fetchSpy =
      typeof globalThis.fetch === 'function'
        ? vi.spyOn(globalThis, 'fetch')
        : null;
    const xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const xhrSendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const webSocketSendSpy = vi.spyOn(WebSocket.prototype, 'send');
    const harness = installDownloadHarness();

    expectSuccess(
      exportCurrentSave(new MemoryStorage(), exportOptions(harness)),
    );

    if (fetchSpy !== null) {
      expect(fetchSpy).not.toHaveBeenCalled();
    }
    expect(xhrOpenSpy).not.toHaveBeenCalled();
    expect(xhrSendSpy).not.toHaveBeenCalled();
    expect(webSocketSendSpy).not.toHaveBeenCalled();
  });

  it('exposes downloadSaveFile as the same action', () => {
    expect(downloadSaveFile).toBe(exportCurrentSave);
  });
});

describe('probeSaveStorage', () => {
  it('returns the storage when a read succeeds', () => {
    const storage = new MemoryStorage();
    seed(storage, [[`${PREFIX}snake.highscore`, '12']]);

    const probe = probeSaveStorage(storage);

    expect(probe.available).toBe(true);
    if (probe.available) {
      expect(probe.storage).toBe(storage);
    }
  });

  it('reports null storage as unavailable with a reason', () => {
    const probe = probeSaveStorage(null);

    expect(probe.available).toBe(false);
    if (!probe.available) {
      expect(probe.storage).toBeNull();
      expect(probe.reason.length).toBeGreaterThan(0);
    }
  });

  it('reports unreadable storage as unavailable with a reason', () => {
    const probe = probeSaveStorage(new ThrowingStorage());

    expect(probe.available).toBe(false);
    if (!probe.available) {
      expect(probe.storage).toBeNull();
      expect(probe.reason.length).toBeGreaterThan(0);
    }
  });

  it('probes the ambient localStorage by default', () => {
    const ambient = new MemoryStorage();
    seed(ambient, [[`${PREFIX}snake.highscore`, '12']]);
    vi.stubGlobal('localStorage', ambient);

    const probe = probeSaveStorage();

    expect(probe.available).toBe(true);
    if (probe.available) {
      expect(probe.storage).toBe(ambient);
    }
  });

  it('reports a missing ambient localStorage as unavailable', () => {
    vi.stubGlobal('localStorage', undefined);

    const probe = probeSaveStorage();

    expect(probe.available).toBe(false);
    if (!probe.available) {
      expect(probe.storage).toBeNull();
      expect(probe.reason.length).toBeGreaterThan(0);
    }
  });
});
