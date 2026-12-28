// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as networkProbe from '../e2e/network-probe';
import {
  NETWORK_PROBE_STORAGE_KEY,
  expectNoNetworkCalls,
  installNetworkProbe,
  readNetworkProbe,
  resetNetworkProbe,
  verifyNetworkProbe,
} from '../e2e/network-probe';
import * as recordsPage from '../e2e/records-page';
import * as snakeHelpers from '../e2e/snake-helpers';

/**
 * Guard the shared e2e network probe contract (#2153, #2155, #2157).
 *
 * Settings, snake and clear-local-data were the first three modules moved to
 * the shared fetch / XHR / WebSocket probe; #2155 moved sixteen more and #2157
 * the final four (records-page, save-export, save-import and zhen-sha) so every
 * zero-network e2e flow uses the same persistent helper. These tests lock the
 * shared helper API, forbid local probe implementations from creeping back into
 * any of the twenty-three modules, and prove in a jsdom document that the
 * sessionStorage counters survive reloads and route switches.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const HELPER_PATH = 'tests/e2e/network-probe.ts';

const CONSUMERS = [
  {
    path: 'tests/e2e/settings-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/snake-helpers.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/clear-local-data-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/about-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/achievements-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/achievements-entry.spec.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/achievements-page.spec.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/challenge-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/classic-keyboard-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/daily-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'resetNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/ghosts-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/minesweeper-keyboard-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/pwa-update-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/records-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/save-import-a11y-helpers.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/save-transfer-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/settlement-achievement-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe'],
  },
  {
    path: 'tests/e2e/zhen-sha-ghost.spec.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/zhen-sha-keyboard-cases.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/records-page.ts',
    imports: ['installNetworkProbe', 'readNetworkProbe', 'resetNetworkProbe'],
  },
  {
    path: 'tests/e2e/save-export.spec.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'resetNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/save-import.spec.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
  {
    path: 'tests/e2e/zhen-sha.spec.ts',
    imports: ['expectNoNetworkCalls', 'installNetworkProbe', 'verifyNetworkProbe'],
  },
] as const;

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

/** Patterns that only exist when a module still owns a private probe copy. */
const LOCAL_PROBE_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  {
    pattern: /\bXMLHttpRequest\.prototype\b/u,
    reason: 'must not replace XMLHttpRequest.prototype',
  },
  {
    pattern: /\bwindow\.fetch\s*=/u,
    reason: 'must not wrap window.fetch',
  },
  {
    pattern: /\bwindow\.WebSocket\s*=/u,
    reason: 'must not wrap window.WebSocket',
  },
  {
    pattern: /\bNativeWebSocket\b/u,
    reason: 'must not proxy the native WebSocket',
  },
  {
    pattern: /\b(?:NetworkProbeState|NetworkProbeWindow)\b/u,
    reason: 'must not declare a local probe state type',
  },
  {
    pattern: /__\w*NetworkProbe\b/u,
    reason: 'must not keep a window-scoped probe global',
  },
  {
    pattern: /\bfunction\s+(?:install|read|reset|verify)NetworkProbe\s*\(/u,
    reason: 'must not define a local probe function',
  },
  {
    pattern: /\bfunction\s+expectNoNetworkCalls\s*\(/u,
    reason: 'must not define a local expectNoNetworkCalls function',
  },
];

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

interface FakePage {
  readonly page: Page;
  /** Simulate loading a new document: fresh globals, same sessionStorage. */
  openDocument(): void;
  readonly baseFetch: ReturnType<typeof vi.fn>;
  readonly baseXhrOpen: ReturnType<typeof vi.fn>;
}

/**
 * Build the minimal `Page` surface the probe needs. `addInitScript` captures
 * the exact function Playwright serializes; `openDocument` restores the native
 * globals and re-runs it, which is what a reload or cross-document route switch
 * does in a real browser.
 */
function createFakePage(): FakePage {
  const baseFetch = vi.fn(() => Promise.resolve({ ok: true } as Response));
  const baseXhrOpen = vi.fn();

  class BaseWebSocket {
    constructor(url?: string | URL) {
      if (url === undefined) {
        throw new TypeError('WebSocket URL is required');
      }
    }
  }

  let initScript: { fn: (arg: unknown) => void; arg: unknown } | undefined;

  const page = {
    addInitScript: async (fn: (arg: unknown) => void, arg: unknown) => {
      initScript = { fn, arg };
    },
    evaluate: async (fn: (arg: unknown) => unknown, arg?: unknown) => fn(arg),
  } as unknown as Page;

  const openDocument = (): void => {
    if (initScript === undefined) {
      throw new Error('installNetworkProbe must register an init script first');
    }
    Object.defineProperty(window, 'fetch', {
      configurable: true,
      writable: true,
      value: baseFetch,
    });
    XMLHttpRequest.prototype.open =
      baseXhrOpen as unknown as typeof XMLHttpRequest.prototype.open;
    Object.defineProperty(window, 'WebSocket', {
      configurable: true,
      writable: true,
      value: BaseWebSocket,
    });
    initScript.fn(initScript.arg);
  };

  return { page, openDocument, baseFetch, baseXhrOpen };
}

describe('shared e2e network probe helper', () => {
  it('exports the five shared probe functions', () => {
    for (const name of [
      'installNetworkProbe',
      'readNetworkProbe',
      'resetNetworkProbe',
      'verifyNetworkProbe',
      'expectNoNetworkCalls',
    ] as const) {
      expect(
        typeof networkProbe[name],
        `${name} must be exported from ${HELPER_PATH}`,
      ).toBe('function');
    }
    expect(typeof NETWORK_PROBE_STORAGE_KEY).toBe('string');
    expect(NETWORK_PROBE_STORAGE_KEY.length).toBeGreaterThan(0);
  });

  it('routes all twenty-three migrated modules through the shared helper', () => {
    expect(CONSUMERS, 'guard every migrated module').toHaveLength(23);
    expect(
      new Set(CONSUMERS.map((consumer) => consumer.path)).size,
      'each migrated module must appear once',
    ).toBe(23);
    for (const consumer of CONSUMERS) {
      const source = read(consumer.path);
      const clause = /import\s*\{([^}]*)\}\s*from\s*'\.\/network-probe'/u.exec(
        source,
      );
      expect(
        clause,
        `${consumer.path} must import from ./network-probe`,
      ).not.toBeNull();
      const imported = new Set(
        (clause?.[1] ?? '')
          .split(',')
          .map((entry) => entry.trim())
          .filter((entry) => entry.length > 0),
      );
      for (const name of consumer.imports) {
        expect(
          imported.has(name),
          `${consumer.path} must import ${name} from ./network-probe`,
        ).toBe(true);
      }
    }
    expect(
      snakeHelpers.installNetworkProbe,
      'snake-helpers must re-export the shared installNetworkProbe',
    ).toBe(installNetworkProbe);
    expect(
      snakeHelpers.verifyNetworkProbe,
      'snake-helpers must re-export the shared verifyNetworkProbe',
    ).toBe(verifyNetworkProbe);
    expect(
      snakeHelpers.expectNoNetworkCalls,
      'snake-helpers must re-export the shared expectNoNetworkCalls',
    ).toBe(expectNoNetworkCalls);
    expect(
      recordsPage.installNetworkProbe,
      'records-page must re-export the shared installNetworkProbe',
    ).toBe(installNetworkProbe);
    expect(
      recordsPage.resetNetworkProbe,
      'records-page must re-export the shared resetNetworkProbe',
    ).toBe(resetNetworkProbe);
    expect(
      typeof recordsPage.readNetworkCalls,
      'records-page must keep readNetworkCalls as an exported function',
    ).toBe('function');
  });

  it('leaves no local probe implementation in the twenty-three modules', () => {
    for (const consumer of CONSUMERS) {
      const source = stripComments(read(consumer.path));
      for (const { pattern, reason } of LOCAL_PROBE_PATTERNS) {
        expect(
          pattern.test(source),
          `${consumer.path} ${reason}`,
        ).toBe(false);
      }
      // Reading the shared probe's counters (`probe.fetch`) is allowed; wrapping
      // or calling the network APIs is not.
      expect(
        /\b(?:XMLHttpRequest|WebSocket)\b|\bfetch\s*\(/u.test(source),
        `${consumer.path} must not wrap or call fetch / XHR / WebSocket itself`,
      ).toBe(false);
    }
  });

  it('stores counters in sessionStorage so new documents keep them', async () => {
    const helperSource = read(HELPER_PATH);
    expect(helperSource).toContain('sessionStorage.getItem(probeKey)');
    expect(helperSource).toContain(
      'sessionStorage.setItem(probeKey, JSON.stringify(probe))',
    );
    expect(helperSource).toContain('addInitScript');
    expect(helperSource).not.toMatch(/__(?:settings|snake|clear_local_data)\w*NetworkProbe/u);
  });
});

describe('shared e2e network probe behaviour', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('keeps counts across a document reload and resets them on demand', async () => {
    const fake = createFakePage();
    await installNetworkProbe(fake.page);
    fake.openDocument();

    await window.fetch('/one');
    new XMLHttpRequest().open('GET', '/two');
    new window.WebSocket('ws://example.test/socket');

    const beforeReload = await readNetworkProbe(fake.page);
    expect(beforeReload).toEqual({
      fetch: 1,
      xhr: 1,
      websocket: 1,
      urls: ['/one', '/two', 'ws://example.test/socket'],
    });

    // A hash-only game route switch stays in the same document and keeps the
    // persisted counters; a fresh document for a new route must keep them too.
    window.location.hash = '#/games/snake';
    expect(await readNetworkProbe(fake.page)).toEqual(beforeReload);
    fake.openDocument();
    expect(await readNetworkProbe(fake.page)).toEqual(beforeReload);

    await window.fetch('/three');
    expect(await readNetworkProbe(fake.page)).toEqual({
      fetch: 2,
      xhr: 1,
      websocket: 1,
      urls: ['/one', '/two', 'ws://example.test/socket', '/three'],
    });

    await resetNetworkProbe(fake.page);
    expect(await readNetworkProbe(fake.page)).toEqual({
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    });

    // records-page keeps its three exports for downstream records cases: the
    // install/reset pair is the shared helper and readNetworkCalls sums all
    // three counters rather than keeping a private probe.
    const recordsFake = createFakePage();
    await recordsPage.installNetworkProbe(recordsFake.page);
    recordsFake.openDocument();
    await window.fetch('/records-one');
    new XMLHttpRequest().open('GET', '/records-two');
    new window.WebSocket('ws://example.test/records');
    expect(
      await recordsPage.readNetworkCalls(recordsFake.page),
      'records-page readNetworkCalls must sum fetch + XHR + WebSocket',
    ).toBe(3);
    await recordsPage.resetNetworkProbe(recordsFake.page);
    expect(await recordsPage.readNetworkCalls(recordsFake.page)).toBe(0);
  });

  it('self-tests all three wrappers and rejects a recorded network call', async () => {
    const fake = createFakePage();
    await installNetworkProbe(fake.page);
    fake.openDocument();

    await verifyNetworkProbe(fake.page);
    expect(await readNetworkProbe(fake.page)).toEqual({
      fetch: 0,
      xhr: 0,
      websocket: 0,
      urls: [],
    });
    await expectNoNetworkCalls(fake.page, 'clean flow');

    await window.fetch('/leak');
    await expect(
      expectNoNetworkCalls(fake.page, 'leaky flow'),
    ).rejects.toThrow('leaky flow: the app must not call fetch (/leak)');
  });

  it('starts clean from malformed persisted state and refuses reads before install', async () => {
    const uninstalled = createFakePage();
    await expect(readNetworkProbe(uninstalled.page)).rejects.toThrow(
      'the network probe is not installed',
    );

    const fake = createFakePage();
    await installNetworkProbe(fake.page);
    sessionStorage.setItem(NETWORK_PROBE_STORAGE_KEY, 'not-json');
    fake.openDocument();
    await window.fetch('/fresh');
    expect(await readNetworkProbe(fake.page)).toEqual({
      fetch: 1,
      xhr: 0,
      websocket: 0,
      urls: ['/fresh'],
    });
  });
});
