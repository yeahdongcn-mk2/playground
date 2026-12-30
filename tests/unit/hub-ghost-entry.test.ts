// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHub } from '../../src/app/hub';
import type { PlayHistoryReader } from '../../src/app/play-history';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import { games } from '../../src/games/registry';
import type { GhostRun } from '../../src/share/ghost-contract';
import {
  GHOST_LEDGER_MAX_BYTES,
  GHOST_LEDGER_STORAGE_KEY,
  GHOST_LEDGER_VERSION,
  createGhostLedger,
  type GhostLedgerEntry,
} from '../../src/share/ghost-ledger';
import {
  GHOST_LINK_MAX_CODE_LENGTH,
  decodeGhostLink,
  ghostReplayHref,
} from '../../src/share/ghost-link';

const NO_HISTORY: PlayHistoryReader = { lastPlayed: () => null };
const NAMESPACE = 'playground:v1';
const STORAGE_KEY = `${NAMESPACE}:${GHOST_LEDGER_STORAGE_KEY}`;

/** Local noon, matching the other hub entry tests' deterministic clock. */
const NOW = new Date(2026, 11, 10, 12, 0, 0).getTime();

const NEWER_RUN: GhostRun = {
  version: 1,
  seed: 7,
  firstTelegraphTicks: 180,
  inputs: [
    { action: 'block', tick: 180 },
    { action: 'charge', tick: 560 },
    { action: 'strike', tick: 570 },
  ],
  result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 1 },
};

const OLDER_RUN: GhostRun = {
  ...NEWER_RUN,
  seed: 8,
  result: { status: 'lost', elapsedMs: 3200, perfects: 0 },
};

const NEWER_ENTRY: GhostLedgerEntry = {
  game: 'zhen-sha',
  at: 2_000,
  run: NEWER_RUN,
};

const OLDER_ENTRY: GhostLedgerEntry = {
  game: 'zhen-sha',
  at: 1_000,
  run: OLDER_RUN,
};

// Resolve from this file, not the process working directory: the source
// assertions must keep reading the same files when Vitest runs elsewhere.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HUB_SOURCE = readFileSync(join(REPO_ROOT, 'src', 'app', 'hub.ts'), 'utf8');
const APP_SOURCE = readFileSync(join(REPO_ROOT, 'src', 'app', 'app.ts'), 'utf8');
const APP_CSS = readFileSync(join(REPO_ROOT, 'src', 'styles', 'app.css'), 'utf8');

/** Minimal in-memory store that records every read and write. */
class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>();
  readonly reads: string[] = [];
  readonly writes: string[] = [];

  getItem(key: string): string | null {
    this.reads.push(key);
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.writes.push(key);
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.writes.push(key);
    this.values.delete(key);
  }
}

/** A store holding exactly the given ledger payload, written without the API. */
function storeWith(entries: readonly GhostLedgerEntry[]): MemoryStore {
  const store = new MemoryStore();
  store.values.set(
    STORAGE_KEY,
    JSON.stringify({ version: GHOST_LEDGER_VERSION, entries }),
  );
  return store;
}

/** The newest entry through the same ledger seam the shell uses. */
function latestOf(store: MemoryStore): GhostLedgerEntry | null {
  return createGhostLedger(new StorageService(store, NAMESPACE)).latest();
}

/** One legal run large enough that three of them exceed the ledger byte budget. */
function bigRun(seed: number): GhostRun {
  const inputs = Array.from({ length: 700 }, (_, tick) => ({
    action: 'block' as const,
    tick,
  }));
  return {
    version: 1,
    seed,
    firstTelegraphTicks: 180,
    inputs,
    result: { status: 'won', elapsedMs: 5_000, perfects: 0 },
  };
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

function renderWith(entry: GhostLedgerEntry | null): string {
  return renderHub(games, NO_HISTORY, NOW, undefined, entry);
}

function mount(html: string): void {
  document.body.innerHTML = html;
}

function ghostBlock(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="hub-ghost"]');
}

/** Encoded bytes whose base64url code is past the codec's ceiling. */
function oversizedEncodedBytes(): Uint8Array<ArrayBuffer> {
  // Four base64url characters per three bytes, so one byte past three quarters
  // of the 32768-character ceiling always encodes to a too-long code.
  const length = Math.floor((GHOST_LINK_MAX_CODE_LENGTH * 3) / 4) + 1;
  return new Uint8Array(new ArrayBuffer(length));
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('hub local ghost entry', () => {
  it('omits the whole block when the local ledger is empty', () => {
    const store = storeWith([]);
    const latest = latestOf(store);
    expect(latest).toBeNull();

    const html = renderWith(latest);

    expect(html).not.toContain('data-testid="hub-ghost"');
    expect(html).not.toContain('再打一局');
    mount(html);
    expect(ghostBlock()).toBeNull();
  });

  it('shows only the newest ledger entry, with its result and duration', () => {
    // Storage lists the older entry first, so a renderer that trusted
    // insertion order would show the older lost run; latest() picks the newer.
    const store = storeWith([OLDER_ENTRY, NEWER_ENTRY]);
    const latest = latestOf(store);
    expect(latest).toEqual(NEWER_ENTRY);

    const html = renderWith(latest);
    mount(html);
    const block = ghostBlock();

    expect(block).not.toBeNull();
    expect(html.match(/data-testid="hub-ghost"/g) ?? []).toHaveLength(1);
    expect(block?.dataset.result).toBe('won');
    expect(
      block?.querySelector('[data-testid="hub-ghost-result"]')?.textContent,
    ).toBe('胜利');
    expect(
      block?.querySelector('[data-testid="hub-ghost-duration"]')?.textContent,
    ).toBe('用时 4.76 秒');
    expect(
      block?.querySelector('[data-testid="hub-ghost-duration"]')
        ?.getAttribute('data-elapsed-ms'),
    ).toBe('4758.333333333333');
    // The older lost run is not a second row inside the block.
    expect(block?.textContent).not.toContain('失败');
    expect(
      block?.querySelectorAll('[data-testid="hub-ghost-replay"]'),
    ).toHaveLength(1);
  });

  it('labels a lost newest run and formats its duration', () => {
    const latest = latestOf(storeWith([OLDER_ENTRY]));

    mount(renderWith(latest));
    const block = ghostBlock();

    expect(block?.dataset.result).toBe('lost');
    expect(
      block?.querySelector('[data-testid="hub-ghost-result"]')?.textContent,
    ).toBe('失败');
    expect(
      block?.querySelector('[data-testid="hub-ghost-duration"]')?.textContent,
    ).toBe('用时 3.2 秒');
  });

  it('replays the newest run through the shared ghost link helper', () => {
    const latest = latestOf(storeWith([NEWER_ENTRY]));
    expect(latest).toEqual(NEWER_ENTRY);

    mount(renderWith(latest));
    const replay = document.querySelector<HTMLAnchorElement>(
      '[data-testid="hub-ghost-replay"]',
    );

    expect(replay).not.toBeNull();
    expect(replay?.tagName).toBe('A');
    const expected = ghostReplayHref(NEWER_RUN);
    expect(expected).toMatch(/^#\/games\/zhen-sha\?ghost=/);
    // A native anchor is the navigation target for click and Enter. jsdom does
    // not perform that navigation here, so assert the canonical href plus an
    // untrapped click (the default action is not prevented) and keyboard focus;
    // in a browser the native anchor follows the href.
    expect(replay?.getAttribute('href')).toBe(expected);
    expect(replay?.getAttribute('href')).not.toContain('#/ghosts');
    expect(decodeGhostLink(expected?.split('?ghost=')[1] ?? '')).toEqual({
      ok: true,
      run: NEWER_RUN,
    });
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    replay?.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);

    // A native anchor is in the tab order and focuses without a tabindex hack.
    expect(replay?.className).toBe('button button--ghost hub-ghost__replay');
    expect(replay?.hasAttribute('tabindex')).toBe(false);
    expect(replay?.getAttribute('aria-disabled')).toBeNull();
    expect(replay?.getAttribute('style')).toBeNull();
    replay?.focus();
    expect(document.activeElement).toBe(replay);
  });

  it('sits between the hero and the game grid without reordering them', () => {
    mount(renderWith(NEWER_ENTRY));

    const hub = document.querySelector<HTMLElement>('.hub');
    const children = [...(hub?.children ?? [])];
    const heroIndex = children.findIndex((child) =>
      child.classList.contains('hero'),
    );
    const ghostIndex = children.findIndex((child) =>
      child.matches('[data-testid="hub-ghost"]'),
    );
    const gamesIndex = children.findIndex((child) => child.id === 'games');
    expect(heroIndex).toBeGreaterThanOrEqual(0);
    expect(ghostIndex).toBe(heroIndex + 1);
    expect(gamesIndex).toBe(ghostIndex + 1);
    expect(
      document.querySelector('[data-testid="hub-ghost"] h2')?.textContent,
    ).toBe('本机幽灵');

    // The non-empty path must not touch the hero visual (feature card, daily
    // and records entries) or the six-card grid it sits between.
    const heroVisual = document.querySelector('.hero-visual')?.innerHTML;
    const gamesSection = document.querySelector('#games')?.innerHTML;
    mount(renderHub(games, NO_HISTORY, NOW));
    expect(document.querySelector('.hero-visual')?.innerHTML).toBe(heroVisual);
    expect(document.querySelector('#games')?.innerHTML).toBe(gamesSection);
  });

  it('hides the block when the newest run cannot be encoded', () => {
    // The ledger's own reader would drop an invalid run, but the hub is also
    // handed an entry by a seam; an unencodable recording must not paint a
    // dead replay control.
    const invalidEntry: GhostLedgerEntry = {
      ...NEWER_ENTRY,
      at: 3_000,
      run: { ...NEWER_RUN, seed: 1.5 },
    };
    expect(ghostReplayHref(invalidEntry.run)).toBeNull();
    mount(renderWith(invalidEntry));
    expect(ghostBlock()).toBeNull();

    // A legal run that still overflows the code ceiling takes the same path.
    const encode = vi
      .spyOn(TextEncoder.prototype, 'encode')
      .mockReturnValue(oversizedEncodedBytes());
    let oversizedHtml = '';
    try {
      expect(ghostReplayHref(NEWER_RUN)).toBeNull();
      oversizedHtml = renderWith(NEWER_ENTRY);
    } finally {
      encode.mockRestore();
    }
    mount(oversizedHtml);
    expect(ghostBlock()).toBeNull();
  });

  it('pins the removeItem self-heal a corrupt payload triggers through the home-route ledger seam', () => {
    const store = new MemoryStore();
    store.values.set(STORAGE_KEY, '{not json');

    // `latest()` is not a pure read for unusable data: the ledger clears the
    // corrupt key as its documented repair path. The hub must still omit the
    // block, and rendering the projection must not add another write.
    const latest = latestOf(store);
    expect(latest).toBeNull();
    expect(store.writes).toEqual([STORAGE_KEY]);
    expect(store.values.has(STORAGE_KEY)).toBe(false);

    mount(renderWith(latest));
    expect(ghostBlock()).toBeNull();
    expect(store.writes).toEqual([STORAGE_KEY]);
  });

  it('pins the setItem self-heal an oversized payload triggers through the home-route ledger seam', () => {
    const entries: GhostLedgerEntry[] = [
      { game: 'zhen-sha', at: 3_000, run: bigRun(101) },
      { game: 'zhen-sha', at: 2_000, run: bigRun(102) },
      { game: 'zhen-sha', at: 1_000, run: bigRun(103) },
    ];
    const store = storeWith(entries);
    expect(utf8Bytes(store.values.get(STORAGE_KEY) ?? '')).toBeGreaterThan(
      GHOST_LEDGER_MAX_BYTES,
    );

    // The reader trims an over-budget payload down to the newest entry/entries
    // and writes the trimmed list back, so this home read also mutates storage.
    const latest = latestOf(store);
    expect(latest).toEqual(entries[0]);
    expect(store.writes).toEqual([STORAGE_KEY]);
    const repaired = JSON.parse(store.values.get(STORAGE_KEY) ?? '');
    expect(repaired.entries.length).toBeLessThan(entries.length);
    expect(repaired.entries[0].at).toBe(3_000);
    expect(utf8Bytes(store.values.get(STORAGE_KEY) ?? '')).toBeLessThanOrEqual(
      GHOST_LEDGER_MAX_BYTES,
    );

    mount(renderWith(latest));
    expect(ghostBlock()).not.toBeNull();
    expect(store.writes).toEqual([STORAGE_KEY]);
  });

  it('projects a valid ledger without touching storage again while rendering', () => {
    const store = storeWith([OLDER_ENTRY, NEWER_ENTRY]);
    const latest = latestOf(store);
    expect(latest).toEqual(NEWER_ENTRY);
    // A valid, in-budget ledger takes only one read and performs no self-heal
    // write; rendering the projected entry afterwards must not touch the store
    // again either.
    expect(store.writes).toEqual([]);
    const readsAfterLedger = store.reads.length;

    mount(renderWith(latest));

    expect(ghostBlock()).not.toBeNull();
    expect(store.reads).toHaveLength(readsAfterLedger);
    expect(store.writes).toEqual([]);
    expect(JSON.parse(store.values.get(STORAGE_KEY) ?? '')).toEqual({
      version: GHOST_LEDGER_VERSION,
      entries: [OLDER_ENTRY, NEWER_ENTRY],
    });
  });

  it('reuses the shared replay helper instead of a second codec', () => {
    expect(HUB_SOURCE).toMatch(
      /import\s*\{[^}]*\bghostReplayHref\b[^}]*\}\s*from\s*'\.\.\/share\/ghost-link'/,
    );
    // The hub may only consume the shared helper: no private encoding, no
    // raw base64url and no storage access in the pure renderer.
    expect(HUB_SOURCE).not.toMatch(
      /tryEncodeGhostLink|encodeGhostLink|base64url|ghostHref\s*\(/,
    );
    expect(HUB_SOURCE).not.toMatch(
      /localStorage|sessionStorage|createBrowserStorage|createGhostLedger/,
    );
    // Only the shell reads the newest entry and passes it into the renderer.
    // The one shared clock now feeds the daily status and "last played" too,
    // and the trailing `today` summary carries the other local counts.
    expect(APP_SOURCE).toMatch(
      /const lastGhost = createGhostLedger\(this\.storage\)\.latest\(\);/,
    );
    expect(APP_SOURCE).toMatch(
      /renderHub\(\s*games,\s*this\.playHistory,\s*now\.getTime\(\),\s*progress,\s*lastGhost,\s*\{/,
    );
    expect(APP_SOURCE).toMatch(/achievementTotal:\s*ACHIEVEMENT_TOTAL/);
    // The new block reuses the shared button touch target and lives in the
    // shared stylesheet, not in inline styles.
    expect(APP_CSS).toContain('.hub-ghost');
    expect(APP_CSS).toMatch(/\.hub-ghost__replay\s*\{[^}]*flex:\s*none/);
    expect(APP_CSS).toMatch(
      /\.hub-ghost__duration\s*\{[^}]*tabular-nums/,
    );
    expect(APP_CSS).toMatch(/\.button\s*\{[^}]*min-height:\s*44px/);
  });

  it('builds the ghost strip from the shared card, button, label and duration helpers', () => {
    const importClause = /import\s*\{([^}]*)\}\s*from\s*'\.\/page-shared'/.exec(
      HUB_SOURCE,
    );
    expect(importClause, 'hub.ts must import from ./page-shared').not.toBeNull();
    const helpers = (importClause?.[1] ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);

    for (const [helper, callSite] of [
      ['buttonMarkup', /\bbuttonMarkup\s*\(/],
      ['cardMarkup', /\bcardMarkup\s*\(/],
      ['formatDuration', /\bformatDuration\s*\(/],
      ['resultLabel', /\bresultLabel\s*\(/],
    ] as const) {
      expect(helpers, `hub.ts must import ${helper}`).toContain(helper);
      expect(
        HUB_SOURCE,
        `${helper} must be used at a call site, not only imported`,
      ).toMatch(callSite);
    }

    // A local label ternary or hand-written ghost card/button markup would be
    // a behavior-equivalent duplicate the shared helpers already own.
    expect(HUB_SOURCE).not.toMatch(/const resultLabel = won/);
    expect(HUB_SOURCE).not.toContain("won ? '胜利' : '失败'");
    expect(HUB_SOURCE).not.toContain('<section class="hub-ghost"');
    expect(HUB_SOURCE).not.toContain('<a class="button');
    for (const helper of ['html', 'rawHtml', 'formatIsoDateTime']) {
      expect(helpers, `hub.ts must not import ${helper}`).not.toContain(helper);
    }
  });

  it('rejects negative or non-finite elapsedMs before any duration formatting', () => {
    // The shared replay codec validates the run first; an entry with an
    // invalid elapsedMs is omitted like any other unencodable run, so the
    // shared duration formatter never paints a dead replay control.
    for (const elapsedMs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const entry: GhostLedgerEntry = {
        ...NEWER_ENTRY,
        at: 3_000,
        run: {
          ...NEWER_RUN,
          result: { ...NEWER_RUN.result, elapsedMs },
        },
      };
      expect(ghostReplayHref(entry.run)).toBeNull();
      const markup = renderWith(entry);
      mount(markup);
      expect(ghostBlock(), `elapsedMs=${String(elapsedMs)}`).toBeNull();
      expect(markup).not.toContain('hub-ghost-duration');
      expect(markup).not.toContain('用时未知');
    }
  });
});
