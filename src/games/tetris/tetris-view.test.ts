// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from '../../core/audio';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import { decodeChallengeLink } from '../../share/challenge-link';
import { dailyGameId } from '../../share/daily';
import {
  DAILY_RECORD_STORAGE_KEY,
  createDailyRecords,
  type DailyRecordEntry,
} from '../../share/daily-record';
import { exportReportCardPng } from '../../share/report-card-renderer';
import type { ReportCard } from '../../share/report-card';
import { TetrisEngine, createSeededRng } from './engine';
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
  engine: null as null | unknown,
}));

vi.mock('./scene', () => ({
  TetrisScene: class {
    constructor(
      engine: unknown,
      callbacks: NonNullable<typeof sceneState.callbacks>,
    ) {
      sceneState.engine = engine;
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
  start?: GameStart,
): Promise<MountedView> {
  window.location.hash = hash;
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await mountTetris(
    root,
    createServices(store),
    new AbortController().signal,
    start,
  );
  mounted = { root, handle, store };
  return mounted;
}

/** Read the report history the view wrote, through a fresh instance. */
function history(view: MountedView): ReportHistoryEntry[] {
  return createReportHistory(new StorageService(view.store)).list();
}

/** A fixed date whose daily rotation is tetris. */
const DAILY_DATE = '1970-01-02';
const DAILY_KEY = `playground:v1:${DAILY_RECORD_STORAGE_KEY}`;

/** A deterministic daily start for the tetris rotation. */
function dailyStart(): GameStart {
  return { seed: 7_777_001, config: { difficulty: 'normal' }, daily: DAILY_DATE };
}

/** Read the daily check-ins the view wrote, through a fresh instance. */
function dailyRecords(view: MountedView): DailyRecordEntry[] {
  return createDailyRecords(new StorageService(view.store)).list();
}

/** Raw stored daily payload, for the first-write-wins byte comparison. */
function rawDaily(view: MountedView): string | null {
  return view.store.getItem(DAILY_KEY);
}

function saveButtons(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-testid="report-save-button"]')];
}

function textOf(root: HTMLElement, testId: string): string {
  return (
    root.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.textContent?.trim() ??
    ''
  );
}

/** One decoded challenge carried by the settlement's read-only link field. */
type DecodedChallenge = Extract<
  ReturnType<typeof decodeChallengeLink>,
  { ok: true }
>;

function challengeActions(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-testid="challenge-action"]')];
}

/**
 * The settlement owns exactly one challenge action; decode the absolute URL in
 * its read-only field so the test checks the bytes a friend would open.
 */
function decodeSettlementAction(root: HTMLElement): DecodedChallenge {
  const actions = challengeActions(root);
  expect(actions).toHaveLength(1);
  const input = actions[0]?.querySelector<HTMLInputElement>(
    '[data-testid="challenge-link-input"]',
  );
  expect(input).not.toBeNull();
  const url = new URL(input?.value ?? '');
  const query = url.hash.includes('?')
    ? url.hash.slice(url.hash.indexOf('?') + 1)
    : '';
  const code = new URLSearchParams(query).get('challenge');
  expect(code).not.toBeNull();
  const decoded = decodeChallengeLink(code ?? '');
  expect(decoded.ok).toBe(true);
  if (!decoded.ok) {
    throw new Error(decoded.message);
  }
  return decoded;
}

/** The read-only link field of the current (single) settlement action. */
function challengeLink(root: HTMLElement): string | undefined {
  return challengeActions(root)[0]?.querySelector<HTMLInputElement>(
    '[data-testid="challenge-link-input"]',
  )?.value;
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
  sceneState.engine = null;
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

describe('tetris challenge settlement', () => {
  /** Weaker than the forced 500-point round, so the player wins. */
  const FRIEND_CARD: ReportCard = {
    gameId: 'tetris',
    gameTitle: '俄罗斯方块',
    result: 'lost',
    primaryNumber: 0,
    secondaryNumbers: [0, 1],
    timeLabel: '2026-12-05 20:00',
    accent: '#c084fc',
  };

  it('adds one 发起挑战 action carrying this round’s seed, config and card', async () => {
    const view = await mountView(`${fullBoardHash()}&seed=7`);

    const decoded = decodeSettlementAction(view.root);
    expect(decoded.gameId).toBe('tetris');
    expect(decoded.seed).toBe(7);
    expect(decoded.config).toEqual({ difficulty: 'normal' });
    expect(decoded.card).toEqual({
      gameId: 'tetris',
      gameTitle: '俄罗斯方块',
      result: 'lost',
      primaryNumber: 0,
      secondaryNumbers: [0, 1],
      timeLabel: formatReportTimeLabel(new Date('2026-12-04T02:09:00.000Z')),
      accent: '#c084fc',
    });
    expect(
      view.root.querySelector('[data-testid="challenge-button"]')?.textContent,
    ).toBe('发起挑战');
    expect(saveButtons(view.root)).toHaveLength(1);
    // An ordinary opening has no friend card, so no comparison block.
    expect(
      view.root.querySelector('[data-testid="challenge-compare"]'),
    ).toBeNull();
    expect(
      view.root.querySelector('[data-testid="challenge-compare-view"]'),
    ).toBeNull();
  });

  it('prefers the challenge start seed over the debug seed', async () => {
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
    };
    const view = await mountView(
      `${fullBoardHash()}&seed=7`,
      new MemoryStore(),
      start,
    );

    expect(decodeSettlementAction(view.root).seed).toBe(start.seed);
    // The link's seed must also be the RNG that drove this round: if the view
    // fell back to Math.random, the decoded seed would still match while the
    // piece bag diverged from the friend's reopen. A fresh engine seeded with
    // the recorded seed must produce the same preview.
    const engine = sceneState.engine as TetrisEngine;
    const reference = new TetrisEngine({ rng: createSeededRng(start.seed) });
    expect(engine.state.next).toBe(reference.state.next);
    expect(
      view.root
        .querySelector('[data-testid="next"]')
        ?.getAttribute('data-piece'),
    ).toBe(reference.state.next);
  });

  it('renders the friend comparison block for a weaker challenge card', async () => {
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
      challenge: { card: FRIEND_CARD },
    };
    const view = await mountView(READY_HASH, new MemoryStore(), start);

    // Drive the view's own settlement path with a finished round. The real
    // engine has no scoring seam reachable from this harness, so expose its
    // snapshot as a gameover state, exactly like the snake "won" test does.
    const engine = sceneState.engine as TetrisEngine;
    const base = engine.state;
    Object.defineProperty(engine, 'state', {
      configurable: true,
      get: () => ({
        ...base,
        status: 'gameover' as const,
        score: 500,
        lines: 4,
        level: 2,
      }),
    });
    sceneState.callbacks?.onStep('idle');

    const decoded = decodeSettlementAction(view.root);
    expect(decoded.seed).toBe(start.seed);
    expect(decoded.card.primaryNumber).toBe(500);
    expect(
      view.root.querySelector('[data-testid="challenge-compare-view"]'),
    ).not.toBeNull();
    expect(
      view.root
        .querySelector('[data-testid="challenge-compare-view"]')
        ?.getAttribute('role'),
    ).toBe('status');
    expect(textOf(view.root, 'challenge-compare-outcome')).toBe('胜');
    expect(textOf(view.root, 'challenge-compare-yours-label')).toBe('你');
    expect(textOf(view.root, 'challenge-compare-target-label')).toBe('朋友');
  });

  it('keeps one challenge action when the same settlement syncs again', async () => {
    const view = await mountView(fullBoardHash());
    const action = challengeActions(view.root)[0];
    const link = challengeLink(view.root);
    expect(link).toBeTruthy();

    vi.setSystemTime(new Date('2026-12-04T02:29:00.000Z'));
    sceneState.callbacks?.onStep('idle');
    sceneState.callbacks?.onStep('idle');

    expect(challengeActions(view.root)).toHaveLength(1);
    expect(challengeActions(view.root)[0]).toBe(action);
    expect(challengeLink(view.root)).toBe(link);
  });

  it('removes the settlement actions on restart and links the next round', async () => {
    const view = await mountView(READY_HASH);
    playUntilGameOver(view);
    const firstAction = challengeActions(view.root)[0];
    const firstLink = challengeLink(view.root);
    expect(firstLink).toBeTruthy();

    vi.setSystemTime(new Date('2026-12-04T03:09:00.000Z'));
    view.root
      .querySelector<HTMLButtonElement>('[data-testid="overlay"] [data-action="primary"]')!
      .click();

    const game = view.root.querySelector<HTMLElement>('[data-testid="tetris-game"]')!;
    expect(game.dataset.status).toBe('running');
    expect(challengeActions(view.root)).toHaveLength(0);
    expect(saveButtons(view.root)).toHaveLength(0);
    expect(firstAction?.isConnected).toBe(false);

    playUntilGameOver(view);
    expect(challengeActions(view.root)).toHaveLength(1);
    expect(
      decodeSettlementAction(view.root).card.timeLabel,
    ).toBe(formatReportTimeLabel(new Date('2026-12-04T03:09:00.000Z')));
    expect(challengeLink(view.root)).not.toBe(firstLink);
  });

  it('removes the settlement action on destroy', async () => {
    const view = await mountView(fullBoardHash());
    const action = challengeActions(view.root)[0];
    expect(action).toBeDefined();

    view.handle.destroy();

    expect(action?.isConnected).toBe(false);
    expect(challengeActions(view.root)).toHaveLength(0);
  });
});

describe('tetris restart seed', () => {
  /** Mount seed pinned through the debug seam. */
  const START_SEED = 99;
  /** Challenge start seed; it must beat the debug seed at mount. */
  const CHALLENGE_SEED = 7_777_001;
  /**
   * Seed the mocked `Math.random()` makes the restart draw.
   *
   * Seed 1 opens with the O piece and previews J. A restart that kept the
   * previous RNG instead of rebuilding it would continue that round's stream:
   * after the seed-99 round it deals S with L next, and after the challenge
   * round it deals O with L next. Both differ from this seed's opening, so the
   * fresh-engine comparison below fails when `engine.restart(roundSeed)` is
   * changed back to `engine.restart()`.
   */
  const RESTART_SEED = 1;

  /**
   * `Math.random()` value that makes the view's next `nextSeed()` draw return
   * `seed`: the view hashes `Date.now() ^ floor(Math.random() * 0xffffffff)`
   * under the fake clock, so solve that expression for the random draw.
   */
  function randomForSeed(seed: number): number {
    return (((Date.now() ^ seed) >>> 0) + 0.5) / 0xffffffff;
  }

  function restartButton(root: HTMLElement): HTMLButtonElement {
    return root.querySelector<HTMLButtonElement>('[data-testid="restart-button"]')!;
  }

  /**
   * A fresh engine opened with `seed`. These debug URLs carry no `board` or
   * `piece` options, so the view's engine uses the same default options as this
   * reference.
   */
  function referenceRound(seed: number): TetrisEngine {
    const engine = new TetrisEngine({ rng: createSeededRng(seed) });
    engine.start();
    return engine;
  }

  it('links the restarted round with its own seed and replays its first pieces', async () => {
    const view = await mountView(`#/games/tetris?debug=1&seed=${START_SEED}`);
    playUntilGameOver(view);

    expect(decodeSettlementAction(view.root).seed).toBe(START_SEED);
    const firstAction = challengeActions(view.root)[0];
    expect(firstAction).toBeDefined();

    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(RESTART_SEED));
    restartButton(view.root).click();
    // One restart draws exactly one seed; a second draw would silently replace
    // the seed the reference below reproduces.
    expect(random).toHaveBeenCalledTimes(1);

    const game = view.root.querySelector<HTMLElement>('[data-testid="tetris-game"]')!;
    expect(game.dataset.status).toBe('running');
    expect(challengeActions(view.root)).toHaveLength(0);
    expect(saveButtons(view.root)).toHaveLength(0);
    expect(firstAction?.isConnected).toBe(false);

    const engine = sceneState.engine as TetrisEngine;
    const reference = referenceRound(RESTART_SEED);
    // The restart rebuilt the RNG from the new seed, so its first active piece
    // and next preview match a fresh engine opened from that same seed.
    expect(engine.state.active).toEqual(reference.state.active);
    expect(engine.state.next).toBe(reference.state.next);
    expect(reference.state.active?.type).toBe('O');
    expect(reference.state.next).toBe('J');

    playUntilGameOver(view);
    const secondAction = challengeActions(view.root)[0];
    expect(challengeActions(view.root)).toHaveLength(1);
    expect(secondAction).not.toBe(firstAction);
    expect(saveButtons(view.root)).toHaveLength(1);
    const decoded = decodeSettlementAction(view.root);
    expect(decoded.seed).toBe(RESTART_SEED);
    expect(decoded.seed).not.toBe(START_SEED);

    // Repeated syncs of the restarted round's settlement still reuse the one
    // action built on its first gameover sync.
    sceneState.callbacks?.onStep('idle');
    sceneState.callbacks?.onStep('idle');
    expect(challengeActions(view.root)).toHaveLength(1);
    expect(challengeActions(view.root)[0]).toBe(secondAction);
  });

  it('draws a new seed when a challenge round is restarted', async () => {
    const start: GameStart = {
      seed: CHALLENGE_SEED,
      config: { difficulty: 'normal' },
    };
    const view = await mountView(
      `#/games/tetris?debug=1&seed=${START_SEED}`,
      new MemoryStore(),
      start,
    );
    playUntilGameOver(view);

    // Mount priority is unchanged: the challenge seed beats the debug seed.
    expect(decodeSettlementAction(view.root).seed).toBe(CHALLENGE_SEED);
    const firstAction = challengeActions(view.root)[0];

    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(RESTART_SEED));
    restartButton(view.root).click();
    expect(random).toHaveBeenCalledTimes(1);

    expect(challengeActions(view.root)).toHaveLength(0);
    expect(firstAction?.isConnected).toBe(false);

    const engine = sceneState.engine as TetrisEngine;
    const reference = referenceRound(RESTART_SEED);
    expect(engine.state.active).toEqual(reference.state.active);
    expect(engine.state.next).toBe(reference.state.next);

    playUntilGameOver(view);
    expect(challengeActions(view.root)).toHaveLength(1);
    const decoded = decodeSettlementAction(view.root);
    expect(decoded.seed).toBe(RESTART_SEED);
    expect(decoded.seed).not.toBe(CHALLENGE_SEED);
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

describe('tetris daily check-in', () => {
  /** A valid friend card so a challenge start without `daily` can be mounted. */
  const CHALLENGE_CARD: ReportCard = {
    gameId: 'tetris',
    gameTitle: '俄罗斯方块',
    result: 'lost',
    primaryNumber: 0,
    secondaryNumbers: [0, 1],
    timeLabel: '2026-12-05 20:00',
    accent: '#c084fc',
  };

  it('writes one daily record for the finished daily round', async () => {
    expect(dailyGameId(DAILY_DATE)).toBe('tetris');
    const view = await mountView(fullBoardHash(), new MemoryStore(), dailyStart());

    const entries = dailyRecords(view);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.date).toBe(DAILY_DATE);
    expect(entries[0]?.game).toBe('tetris');
    expect(entries[0]?.card).toEqual(decodeSettlementAction(view.root).card);
    expect(entries[0]?.card).toMatchObject({
      gameId: 'tetris',
      result: 'lost',
      primaryNumber: 0,
      timeLabel: formatReportTimeLabel(new Date('2026-12-04T02:09:00.000Z')),
    });
    // The daily write is an addition: the report history still records this
    // settlement under its existing rules.
    expect(history(view)).toHaveLength(1);
    expect(history(view)[0]?.card).toEqual(entries[0]?.card);
  });

  it('does not rewrite the day when the same terminal state syncs again', async () => {
    const view = await mountView(fullBoardHash(), new MemoryStore(), dailyStart());
    const firstRaw = rawDaily(view);
    expect(firstRaw).not.toBeNull();

    vi.setSystemTime(new Date('2026-12-04T02:29:00.000Z'));
    sceneState.callbacks?.onStep('idle');
    sceneState.callbacks?.onStep('idle');

    expect(dailyRecords(view)).toHaveLength(1);
    expect(rawDaily(view)).toBe(firstRaw);
  });

  it('keeps the mount date and the first card after a restart settles again', async () => {
    const view = await mountView(fullBoardHash(), new MemoryStore(), dailyStart());
    const firstRaw = rawDaily(view);
    const firstCard = dailyRecords(view)[0]?.card;
    expect(firstRaw).not.toBeNull();
    expect(firstCard).toBeDefined();

    vi.setSystemTime(new Date('2026-12-04T02:39:00.000Z'));
    view.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!
      .click();

    // The full debug board tops out again immediately, so this restart settles
    // a second time on the same mount date.
    const game = view.root.querySelector<HTMLElement>('[data-testid="tetris-game"]')!;
    expect(game.dataset.status).toBe('gameover');
    expect(history(view)).toHaveLength(2);
    expect(dailyRecords(view)).toHaveLength(1);
    expect(dailyRecords(view)[0]?.date).toBe(DAILY_DATE);
    expect(dailyRecords(view)[0]?.card).toEqual(firstCard);
    expect(rawDaily(view)).toBe(firstRaw);
  });

  it('writes nothing for a normal or challenge start without daily', async () => {
    const normal = await mountView(fullBoardHash());
    expect(history(normal)).toHaveLength(1);
    expect(rawDaily(normal)).toBeNull();
    expect(dailyRecords(normal)).toHaveLength(0);

    normal.handle.destroy();
    normal.root.remove();

    const challenge = await mountView(fullBoardHash(), new MemoryStore(), {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
      challenge: { card: CHALLENGE_CARD },
    });
    expect(rawDaily(challenge)).toBeNull();
    expect(dailyRecords(challenge)).toHaveLength(0);
  });

  it('opens the same initial position for the same daily start twice', async () => {
    const start = dailyStart();
    const first = await mountView(READY_HASH, new MemoryStore(), start);
    const firstEngine = sceneState.engine as TetrisEngine;
    const reference = new TetrisEngine({ rng: createSeededRng(start.seed) });
    expect(firstEngine.state.active).toEqual(reference.state.active);
    expect(firstEngine.state.next).toBe(reference.state.next);

    const firstActive = firstEngine.state.active;
    const firstNext = firstEngine.state.next;
    first.handle.destroy();
    first.root.remove();

    await mountView(READY_HASH, new MemoryStore(), start);
    const secondEngine = sceneState.engine as TetrisEngine;
    expect(secondEngine.state.active).toEqual(firstActive);
    expect(secondEngine.state.next).toBe(firstNext);
  });
});
