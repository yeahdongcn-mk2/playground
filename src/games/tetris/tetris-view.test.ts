// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from '../../core/audio';
import type { GameHandle, GameServices } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import { exportReportCardPng } from '../../share/report-card-renderer';
import {
  createReportHistory,
  type ReportHistoryEntry,
} from '../../share/report-history';
import { formatReportTimeLabel } from '../report-save-action';
import { toReportSummary } from '../report-summary';
import { mountTetris } from './tetris-view';

/**
 * The scene owns Phaser drawing and keyboard input, which jsdom cannot run.
 * This stand-in records the callbacks the view passes in, so a test can fire a
 * gravity tick (`onStep`) exactly like the real scene would.
 */
const sceneState = vi.hoisted(() => ({
  callbacks: null as null | {
    onAction: (action: string) => void;
    onStep: (result: string) => void;
    onReady?: () => void;
  },
}));

vi.mock('./scene', () => ({
  TetrisScene: class {
    constructor(
      _engine: unknown,
      callbacks: NonNullable<typeof sceneState.callbacks>,
    ) {
      sceneState.callbacks = callbacks;
      queueMicrotask(() => callbacks.onReady?.());
    }

    resetRunState(): void {}

    flashClear(): void {}
  },
}));

vi.mock('../../engine/phaser2d', () => ({
  createPhaser2DGame: () => ({
    game: { loop: { sleep: () => {}, wake: () => {} } },
    destroy: () => {},
  }),
}));

/** The real shared action is exercised; only the PNG raster step is replaced. */
vi.mock('../../share/report-card-renderer', () => ({
  exportReportCardPng: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
}));

vi.mock('../report-summary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../report-summary')>();
  return { ...actual, toReportSummary: vi.fn(actual.toReportSummary) };
});

const WIDTH = 10;
const HEIGHT = 20;

/** A ready-with-full-board debug URL: every spawn collides, so the round is over. */
function fullBoardHash(): string {
  const rows = Array.from({ length: HEIGHT }, () => 'I'.repeat(WIDTH));
  return `#/games/tetris?debug=1&board=${rows.join('/')}`;
}

/** A normal debug URL with the default empty board (ready state). */
const READY_HASH = '#/games/tetris?debug=1';

class MemoryStore implements KeyValueStore {
  private readonly values = new Map<string, string>();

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

function createServices(store: MemoryStore): GameServices {
  const storage = new StorageService(store);
  return { storage, audio: new AudioService(storage), reduceMotion: true };
}

interface MountedView {
  readonly root: HTMLElement;
  readonly handle: GameHandle;
  readonly store: MemoryStore;
}

let mounted: MountedView | null = null;

async function mountView(
  hash: string,
  store = new MemoryStore(),
): Promise<MountedView> {
  window.location.hash = hash;
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await mountTetris(
    root,
    createServices(store),
    new AbortController().signal,
  );
  mounted = { root, handle, store };
  return mounted;
}

/** Read the report history the view wrote, through a fresh instance. */
function history(view: MountedView): ReportHistoryEntry[] {
  return createReportHistory(new StorageService(view.store)).list();
}

function saveButtons(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-testid="report-save-button"]')];
}

function announcerOf(root: HTMLElement): HTMLElement {
  return root.querySelector<HTMLElement>('[data-testid="announcer"]')!;
}

/** Drive the real engine through hard drops until the stack tops out. */
function playUntilGameOver(view: MountedView): void {
  for (let drop = 0; drop < 500; drop += 1) {
    if (
      view.root.querySelector('[data-testid="tetris-game"]')?.getAttribute(
        'data-status',
      ) === 'gameover'
    ) {
      return;
    }
    sceneState.callbacks?.onAction('hardDrop');
  }
  throw new Error('Tetris did not reach gameover within 500 hard drops');
}

const originalCreateObjectURL = Object.getOwnPropertyDescriptor(
  URL,
  'createObjectURL',
);
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(
  URL,
  'revokeObjectURL',
);

beforeEach(() => {
  // Fake only the clock, so `formatReportTimeLabel(new Date())` is controllable
  // while the shared action's deferred object-URL release still uses real timers.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-04T02:09:00.000Z'));
  vi.mocked(toReportSummary).mockClear();
  vi.mocked(exportReportCardPng).mockClear();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => 'blob:report-card'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

afterEach(() => {
  mounted?.handle.destroy();
  mounted?.root.remove();
  mounted = null;
  sceneState.callbacks = null;
  if (originalCreateObjectURL) {
    Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
  }
  if (originalRevokeObjectURL) {
    Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('tetris report save action', () => {
  it('is absent in ready, running and paused states', async () => {
    const view = await mountView(READY_HASH);
    const game = view.root.querySelector<HTMLElement>('[data-testid="tetris-game"]')!;

    expect(game.dataset.status).toBe('ready');
    expect(saveButtons(view.root)).toHaveLength(0);

    view.root
      .querySelector<HTMLButtonElement>('[data-testid="overlay"] [data-action="primary"]')!
      .click();
    expect(game.dataset.status).toBe('running');
    expect(saveButtons(view.root)).toHaveLength(0);

    view.root.querySelector<HTMLButtonElement>('[data-testid="pause-button"]')!.click();
    expect(game.dataset.status).toBe('paused');
    expect(saveButtons(view.root)).toHaveLength(0);
  });

  it('adds exactly one save button beside 再来一局 on the gameover overlay', async () => {
    const view = await mountView(fullBoardHash());
    const overlay = view.root.querySelector<HTMLElement>('[data-testid="overlay"]')!;
    const actions = view.root.querySelector<HTMLElement>(
      '[data-testid="overlay-actions"]',
    )!;

    expect(overlay.hidden).toBe(false);
    expect(actions.textContent).toContain('再来一局');
    expect(actions.textContent).toContain('保存战报');

    const buttons = saveButtons(view.root);
    expect(buttons).toHaveLength(1);
    const button = buttons[0]!;
    expect(button).toBe(actions.querySelector('[data-testid="report-save-button"]'));
    expect(button.getAttribute('aria-label')).toContain('1080×1440');
    expect(button.tabIndex).toBe(0);
    expect(toReportSummary).toHaveBeenCalledTimes(1);
    expect(toReportSummary).toHaveBeenCalledWith(
      'tetris',
      expect.objectContaining({ status: 'gameover' }),
      formatReportTimeLabel(new Date('2026-12-04T02:09:00.000Z')),
    );
  });

  it('exports through the shared action and announces into the page announcer', async () => {
    const view = await mountView(fullBoardHash());
    const announcer = announcerOf(view.root);
    const button = saveButtons(view.root)[0]!;

    button.click();

    await vi.waitFor(() =>
      expect(announcer.textContent).toBe('战报已保存'),
    );
    expect(exportReportCardPng).toHaveBeenCalledTimes(1);
    expect(exportReportCardPng).toHaveBeenCalledWith(
      expect.objectContaining({
        gameId: 'tetris',
        result: 'lost',
        primaryNumber: 0,
      }),
      expect.anything(),
    );
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1));
  });

  it('keeps one button and the original settlement time across repeated syncs', async () => {
    const view = await mountView(fullBoardHash());
    const firstButton = saveButtons(view.root)[0]!;
    const firstLabel = vi.mocked(toReportSummary).mock.calls[0]![2];

    vi.setSystemTime(new Date('2026-12-04T02:29:00.000Z'));
    sceneState.callbacks?.onStep('idle');
    sceneState.callbacks?.onStep('idle');

    expect(saveButtons(view.root)).toHaveLength(1);
    expect(saveButtons(view.root)[0]).toBe(firstButton);
    expect(toReportSummary).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toReportSummary).mock.calls[0]![2]).toBe(firstLabel);
  });

  it('restarts from 再来一局 and builds a new summary for the next settlement', async () => {
    const view = await mountView(READY_HASH);
    playUntilGameOver(view);

    const firstButton = saveButtons(view.root)[0]!;
    const firstLabel = vi.mocked(toReportSummary).mock.calls[0]![2];
    expect(firstButton).toBeDefined();

    vi.setSystemTime(new Date('2026-12-04T03:09:00.000Z'));
    view.root
      .querySelector<HTMLButtonElement>('[data-testid="overlay"] [data-action="primary"]')!
      .click();

    const game = view.root.querySelector<HTMLElement>('[data-testid="tetris-game"]')!;
    expect(game.dataset.status).toBe('running');
    expect(saveButtons(view.root)).toHaveLength(0);

    playUntilGameOver(view);
    const secondButtons = saveButtons(view.root);
    expect(secondButtons).toHaveLength(1);
    expect(secondButtons[0]).not.toBe(firstButton);
    expect(toReportSummary).toHaveBeenCalledTimes(2);
    const secondLabel = vi.mocked(toReportSummary).mock.calls[1]![2];
    expect(secondLabel).toBe(formatReportTimeLabel(new Date('2026-12-04T03:09:00.000Z')));
    expect(secondLabel).not.toBe(firstLabel);
  });

  it('rebuilds the settlement when a full board ends again immediately after 再来一局', async () => {
    const view = await mountView(fullBoardHash());
    const firstButton = saveButtons(view.root)[0]!;
    const firstLabel = vi.mocked(toReportSummary).mock.calls[0]![2];
    expect(saveButtons(view.root)).toHaveLength(1);

    vi.setSystemTime(new Date('2026-12-04T02:39:00.000Z'));
    view.root
      .querySelector<HTMLButtonElement>('[data-testid="overlay"] [data-action="primary"]')!
      .click();

    // The full debug board tops out again on the first spawn, so this restart
    // stays in `gameover` and the generic "left gameover" cleanup never runs.
    // Only the pre-restart clear can replace the old button and summary here.
    const game = view.root.querySelector<HTMLElement>('[data-testid="tetris-game"]')!;
    expect(game.dataset.status).toBe('gameover');
    const buttons = saveButtons(view.root);
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).not.toBe(firstButton);
    expect(firstButton.isConnected).toBe(false);
    expect(toReportSummary).toHaveBeenCalledTimes(2);
    const secondLabel = vi.mocked(toReportSummary).mock.calls[1]![2];
    expect(secondLabel).toBe(
      formatReportTimeLabel(new Date('2026-12-04T02:39:00.000Z')),
    );
    expect(secondLabel).not.toBe(firstLabel);
  });

  it('keeps focusing 再来一局 when the round ends', async () => {
    const view = await mountView(READY_HASH);
    playUntilGameOver(view);

    const primary = view.root.querySelector<HTMLButtonElement>(
      '[data-testid="overlay"] [data-action="primary"]',
    )!;
    expect(primary.textContent?.trim()).toBe('再来一局');
    expect(document.activeElement).toBe(primary);
  });
});

describe('tetris automatic report history', () => {
  it('appends exactly one gameover record at the settlement time', async () => {
    const settledAt = new Date(2026, 11, 4, 10, 9, 0);
    vi.setSystemTime(settledAt);
    const view = await mountView(fullBoardHash());

    const entries = history(view);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.card).toMatchObject({
      gameId: 'tetris',
      result: 'lost',
      primaryNumber: 0,
      timeLabel: '2026-12-04 10:09',
    });
    expect(entries[0]?.at).toBe(settledAt.getTime());
  });

  it('does not append when the same settlement syncs again', async () => {
    const view = await mountView(fullBoardHash());
    expect(history(view)).toHaveLength(1);

    vi.setSystemTime(new Date('2026-12-04T02:29:00.000Z'));
    sceneState.callbacks?.onStep('idle');
    sceneState.callbacks?.onStep('idle');

    const entries = history(view);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.at).toBe(
      new Date('2026-12-04T02:09:00.000Z').getTime(),
    );
  });

  it('does not append on restart before the next finished round', async () => {
    const view = await mountView(READY_HASH);
    playUntilGameOver(view);
    expect(history(view)).toHaveLength(1);

    view.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!
      .click();

    const game = view.root.querySelector<HTMLElement>(
      '[data-testid="tetris-game"]',
    )!;
    expect(game.dataset.status).toBe('running');
    expect(history(view)).toHaveLength(1);
  });
});
