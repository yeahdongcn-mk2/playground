// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioService, SoundEvent } from '../../core/audio';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import type {
  GamepadEvent,
  GamepadListener,
  GamepadRuntime,
  GamepadSubscriptionOptions,
} from '../../core/gamepad';
import { StorageService, type KeyValueStore } from '../../core/storage';
import type { Canvas2DConfig, Canvas2DPoint } from '../../engine/canvas2d';
import {
  ACHIEVEMENT_GAME_IDS,
  ACHIEVEMENT_PROGRESS_STORAGE_KEY,
  ACHIEVEMENT_PROGRESS_VERSION,
  readAchievementProgress,
  type AchievementGameId,
  type AchievementProgress,
} from '../../share/achievements';
import { decodeChallengeLink } from '../../share/challenge-link';
import { dailyGameId } from '../../share/daily';
import {
  createDailyRecords,
  DAILY_RECORD_STORAGE_KEY,
} from '../../share/daily-record';
import {
  BEST_SCORE_LOCK_NAME,
  getBestScoreLockStatus,
  recordBestScore as recordLockedBestScore,
  resetBestScoreLockStatus,
  type BestScoreLockManager,
} from '../../share/best-score-lock';
import type { ReportCard } from '../../share/report-card';
import {
  createReportHistory,
  type ReportHistoryEntry,
} from '../../share/report-history';
import {
  gamepadControlsFor,
  gamepadHintFor,
  type GamepadAction,
} from '../../share/gamepad-controls';
import {
  announcerMessageFor,
  keyboardKeycapsFor,
} from '../../share/keyboard-controls';
import {
  createSeededRng,
  Game2048Engine,
  parseGame2048RunState,
  type Game2048Snapshot,
} from './engine';
import { mount2048 } from './view';

/**
 * The view test runs the real 2048 engine, view, DOM and shared save action.
 * The Canvas 2D runtime, its scene and the shared PNG renderer are replaced
 * seams: jsdom has no canvas renderer and no PNG encoder, so the fake runtime
 * becomes ready immediately and the renderer returns a small blob. Everything
 * else the test asserts (rules, overlay, summary, download flow, announcer) is
 * production code; `URL.createObjectURL` and the synthetic anchor click are
 * stubbed only because jsdom does not implement downloads.
 */

interface RuntimeMock {
  readonly width: number;
  readonly height: number;
  readonly pause: ReturnType<typeof vi.fn>;
  readonly resume: ReturnType<typeof vi.fn>;
  readonly destroy: ReturnType<typeof vi.fn>;
}

interface SceneMock {
  readonly attach: ReturnType<typeof vi.fn>;
  readonly update: ReturnType<typeof vi.fn>;
  readonly resize: ReturnType<typeof vi.fn>;
  readonly keyDown: ReturnType<typeof vi.fn>;
  readonly keyUp: ReturnType<typeof vi.fn>;
  readonly pointerDown: ReturnType<typeof vi.fn>;
  readonly pointerMove: ReturnType<typeof vi.fn>;
  readonly pointerUp: ReturnType<typeof vi.fn>;
  readonly pointerLeave: ReturnType<typeof vi.fn>;
  readonly notifyReady: ReturnType<typeof vi.fn>;
  readonly render: ReturnType<typeof vi.fn>;
  readonly destroy: ReturnType<typeof vi.fn>;
}

const viewHarness = vi.hoisted(() => ({
  configs: [] as Canvas2DConfig[],
  scenes: [] as SceneMock[],
  runtimes: [] as RuntimeMock[],
  rendered: [] as unknown[],
}));

const renderer = vi.hoisted(() => ({
  cards: [] as ReportCard[],
}));

/**
 * Runtime calls through the shared page-template helpers. Wrapping the real
 * helpers records each mount's wiring without changing the rendered markup.
 */
const sharedTemplateCalls = vi.hoisted(() => ({
  shell: [] as unknown[],
  heading: [] as unknown[],
  panel: [] as unknown[],
  overlay: [] as unknown[],
  difficulty: [] as unknown[],
  announcer: 0,
}));

vi.mock('../game-view-shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../game-view-shared')>();
  return {
    ...actual,
    announcerHtml: () => {
      sharedTemplateCalls.announcer += 1;
      return actual.announcerHtml();
    },
    difficultyButtonsHtml: (
      ...args: Parameters<typeof actual.difficultyButtonsHtml>
    ) => {
      sharedTemplateCalls.difficulty.push(args);
      return actual.difficultyButtonsHtml(...args);
    },
    gameHeadingHtml: (options: Parameters<typeof actual.gameHeadingHtml>[0]) => {
      sharedTemplateCalls.heading.push(options);
      return actual.gameHeadingHtml(options);
    },
    gameOverlayHtml: (options: Parameters<typeof actual.gameOverlayHtml>[0]) => {
      sharedTemplateCalls.overlay.push(options);
      return actual.gameOverlayHtml(options);
    },
    gamePageShellHtml: (
      options: Parameters<typeof actual.gamePageShellHtml>[0],
    ) => {
      sharedTemplateCalls.shell.push(options);
      return actual.gamePageShellHtml(options);
    },
    panelCardHtml: (options: Parameters<typeof actual.panelCardHtml>[0]) => {
      sharedTemplateCalls.panel.push(options);
      return actual.panelCardHtml(options);
    },
  };
});

vi.mock('../../share/report-card-renderer', () => ({
  exportReportCardPng: async (card: ReportCard): Promise<Blob> => {
    renderer.cards.push(card);
    return new Blob(['png'], { type: 'image/png' });
  },
}));

vi.mock('../../engine/canvas2d', () => ({
  createCanvas2D: (config: Canvas2DConfig) => {
    const runtime: RuntimeMock = {
      width: 480,
      height: 480,
      pause: vi.fn(),
      resume: vi.fn(),
      destroy: vi.fn(),
    };
    viewHarness.configs.push(config);
    viewHarness.runtimes.push(runtime);
    // The real runtime reports its initial size synchronously in its
    // constructor and fires onReady after the first painted frame.
    config.onResize?.({ width: 480, height: 480 });
    queueMicrotask(() => config.onReady?.());
    return runtime;
  },
}));

vi.mock('./scene', () => ({
  Game2048Scene: class {
    private readonly onReady: (() => void) | undefined;

    readonly attach = vi.fn();
    readonly update = vi.fn();
    readonly resize = vi.fn();
    readonly keyDown = vi.fn();
    readonly keyUp = vi.fn();
    readonly pointerDown = vi.fn();
    readonly pointerMove = vi.fn();
    readonly pointerUp = vi.fn();
    readonly pointerLeave = vi.fn();
    readonly notifyReady = vi.fn(() => {
      this.onReady?.();
    });
    readonly render = vi.fn((state: unknown) => {
      viewHarness.rendered.push(state);
    });
    readonly destroy = vi.fn();

    constructor(options: { onReady?: () => void } = {}) {
      this.onReady = options.onReady;
      viewHarness.scenes.push(this as unknown as SceneMock);
    }
  },
}));

const COLOR_BOARD = '2,4,8,16/32,64,128,256/512,1024,2048,./.,.,.,.';
const MERGE_BOARD = '2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.';
/** Full board whose first left press merges the top row and ends the run. */
const STUCK_BOARD = '2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8';
/** Full board without a single legal move, so mount is already game over. */
const DEAD_BOARD = '2,4,2,4/4,2,4,2/2,4,2,4/4,2,4,2';
const DEBUG_SEED = '135';
/**
 * Seeds whose opening board settles under the fixed left/down/left/right
 * cycle below. The first opens the mount round; the second is pinned as the
 * seed a restart draws, so a restarted run can itself reach game over.
 */
const CYCLE_START_SEED = 2749;
const CYCLE_RESTART_SEED = 2024;
const BEST_KEY = 'playground:v1:2048.best';
const BEST_TIER_KEYS = {
  easy: 'playground:v1:2048.best.easy',
  normal: 'playground:v1:2048.best.normal',
  hard: 'playground:v1:2048.best.hard',
} as const;

/** Comments removed, so prose cannot satisfy a declaration assertion. */
const OVERLAY_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', '2048', '2048.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** The shared save action owns the 44px touch target for its button. */
const SHARED_SAVE_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'report-save-action.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>();
  readonly sets: string[] = [];

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.sets.push(key);
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

/**
 * Injected fake of the shared gamepad runtime. It emits the same press / tap /
 * release edges and connection events as `GamepadService`, filters actions by
 * the subscription's gameId, and keeps a held action silent until release so
 * tests can drive the view without real hardware or internal game state.
 */
class FakeGamepadRuntime implements GamepadRuntime {
  private readonly listeners = new Set<{
    readonly listener: GamepadListener;
    readonly allowed: ReadonlySet<GamepadAction> | null;
  }>();
  private readonly connected = new Set<number>();
  private readonly held = new Map<number, Set<GamepadAction>>();
  private destroyed = false;

  get subscriberCount(): number {
    return this.listeners.size;
  }

  subscribe(
    listener: GamepadListener,
    options: GamepadSubscriptionOptions = {},
  ): () => void {
    if (this.destroyed) {
      return () => undefined;
    }
    const subscription = {
      listener,
      allowed:
        options.gameId === undefined
          ? null
          : new Set(
              gamepadControlsFor(options.gameId).map((control) => control.action),
            ),
    };
    this.listeners.add(subscription);
    for (const index of this.connectedIndices()) {
      listener({
        type: 'connection',
        index,
        connected: true,
        connectedIndices: this.connectedIndices(),
      });
    }
    return () => {
      this.listeners.delete(subscription);
    };
  }

  isPressed(index: number, action: GamepadAction): boolean {
    return this.held.get(index)?.has(action) ?? false;
  }

  pressedActions(index: number): readonly GamepadAction[] {
    return Object.freeze([...(this.held.get(index) ?? [])]);
  }

  connectedIndices(): readonly number[] {
    return Object.freeze(
      [...this.connected].sort((left, right) => left - right),
    );
  }

  destroy(): void {
    this.destroyed = true;
    this.listeners.clear();
    this.connected.clear();
    this.held.clear();
  }

  /** Attach one controller and emit the connection event. */
  connect(index: number): void {
    if (this.connected.has(index)) {
      return;
    }
    this.connected.add(index);
    this.emit({
      type: 'connection',
      index,
      connected: true,
      connectedIndices: this.connectedIndices(),
    });
  }

  /** Detach one controller, releasing everything it still held first. */
  disconnect(index: number): void {
    if (!this.connected.delete(index)) {
      return;
    }
    const actions = this.held.get(index);
    this.held.delete(index);
    if (actions !== undefined) {
      for (const action of actions) {
        this.emitAction(index, action, 'release', false);
      }
    }
    this.emit({
      type: 'connection',
      index,
      connected: false,
      connectedIndices: this.connectedIndices(),
    });
  }

  /**
   * Press one action. Only the first press while held emits the `press` / `tap`
   * edge pair; repeated presses and polls while held stay silent.
   */
  press(index: number, action: GamepadAction): void {
    if (!this.connected.has(index)) {
      throw new Error(`controller ${index} is not connected`);
    }
    const actions = this.held.get(index) ?? new Set<GamepadAction>();
    this.held.set(index, actions);
    if (actions.has(action)) {
      return;
    }
    actions.add(action);
    this.emitAction(index, action, 'press', true);
    this.emitAction(index, action, 'tap', true);
  }

  /** Release one held action; releasing an idle action is a no-op. */
  release(index: number, action: GamepadAction): void {
    const actions = this.held.get(index);
    if (actions === undefined || !actions.delete(action)) {
      return;
    }
    this.emitAction(index, action, 'release', false);
  }

  private emitAction(
    index: number,
    action: GamepadAction,
    phase: 'press' | 'release' | 'tap',
    pressed: boolean,
  ): void {
    const event: GamepadEvent = {
      type: 'action',
      index,
      action,
      phase,
      pressed,
    };
    for (const { listener, allowed } of this.listeners) {
      if (allowed !== null && !allowed.has(action)) {
        continue;
      }
      listener(event);
    }
  }

  private emit(event: GamepadEvent): void {
    for (const { listener } of this.listeners) {
      listener(event);
    }
  }
}

/** Store that records every operation, so snapshot reads can be ordered. */
class RecordingStore extends MemoryStore {
  readonly ops: string[] = [];

  override getItem(key: string): string | null {
    this.ops.push(`get:${key}`);
    return super.getItem(key);
  }

  override setItem(key: string, value: string): void {
    this.ops.push(`set:${key}`);
    super.setItem(key, value);
  }

  override removeItem(key: string): void {
    this.ops.push(`remove:${key}`);
    super.removeItem(key);
  }
}

/** Namespaced key that holds the shared achievement progress payload. */
const ACHIEVEMENT_KEY = `playground:v1:${ACHIEVEMENT_PROGRESS_STORAGE_KEY}`;

function seedAchievementProgress(
  store: MemoryStore,
  plays: Partial<Record<AchievementGameId, number>> = {},
  dailyDays = 0,
): void {
  const counts = {} as Record<AchievementGameId, number>;
  for (const gameId of ACHIEVEMENT_GAME_IDS) {
    counts[gameId] = plays[gameId] ?? 0;
  }
  const progress: AchievementProgress = {
    version: ACHIEVEMENT_PROGRESS_VERSION,
    plays: counts,
    dailyDays,
  };
  store.setItem(ACHIEVEMENT_KEY, JSON.stringify(progress));
}

function storedAchievementProgress(store: MemoryStore): AchievementProgress {
  return readAchievementProgress(new StorageService(store));
}

function achievementFeedback(root: ParentNode): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>(
      '[data-testid="achievement-feedback"]',
    ),
  ];
}

function unlockedAchievementItems(root: ParentNode): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>(
      '[data-testid^="achievement-unlocked-"]',
    ),
  ];
}

/** Achievement-key operations in the order the store saw them. */
function achievementOps(store: RecordingStore): string[] {
  return store.ops
    .filter((op) => op.slice(op.indexOf(':') + 1) === ACHIEVEMENT_KEY)
    .map((op) => op.slice(0, op.indexOf(':')));
}

/** Observable AudioService double: records every event the view plays. */
class RecordingAudio {
  readonly played: SoundEvent[] = [];
  readonly unlock = vi.fn();
  readonly play = vi.fn((event: SoundEvent) => {
    this.played.push(event);
  });
}

interface Mounted {
  readonly root: HTMLElement;
  readonly handle: GameHandle;
  readonly store: MemoryStore;
  readonly audio: RecordingAudio;
}

let mounted: Mounted | null = null;
let createObjectURL: ReturnType<typeof vi.fn>;

function closeMounted(): void {
  mounted?.handle.destroy();
  mounted?.root.remove();
  mounted = null;
}
let clickedAnchors: HTMLAnchorElement[];

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

/** Drain the promise chain of an asynchronous best-score write. */
async function flushBestScoreWrites(): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** Deterministic Web Locks manager that runs callbacks one at a time in order. */
class SerializingLockManager implements BestScoreLockManager {
  readonly requests: string[] = [];
  readonly events: string[] = [];
  private tail: Promise<void> = Promise.resolve();

  request<T>(name: string, callback: () => T | Promise<T>): Promise<T> {
    this.requests.push(name);
    const run = this.tail.then(async () => {
      this.events.push('enter');
      try {
        return await callback();
      } finally {
        this.events.push('leave');
      }
    });
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

/** Web Locks manager whose callbacks wait until the test releases them. */
class ManualLockManager implements BestScoreLockManager {
  readonly requests: string[] = [];
  private queued: Array<{
    readonly callback: () => unknown;
    readonly resolve: (value: unknown) => void;
    readonly reject: (reason: unknown) => void;
  }> = [];

  request<T>(name: string, callback: () => T | Promise<T>): Promise<T> {
    this.requests.push(name);
    return new Promise<T>((resolve, reject) => {
      this.queued.push({
        callback,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
    });
  }

  /** Run only the oldest currently queued lock callback. */
  async releaseNext(): Promise<void> {
    const next = this.queued.shift();
    if (!next) {
      return;
    }
    try {
      next.resolve(await next.callback());
    } catch (error) {
      next.reject(error);
    }
  }

  /** Run every currently queued lock callback one by one. */
  async releaseAll(): Promise<void> {
    while (this.queued.length > 0) {
      await this.releaseNext();
    }
  }
}

class RejectingLockManager implements BestScoreLockManager {
  readonly requests: string[] = [];

  request<T>(name: string): Promise<T> {
    this.requests.push(name);
    return Promise.reject(new Error('lock request denied'));
  }
}

function createServices(
  store: MemoryStore,
  gamepad?: GamepadRuntime,
  audio: RecordingAudio = new RecordingAudio(),
): GameServices {
  return {
    storage: new StorageService(store),
    audio: audio as unknown as AudioService,
    ...(gamepad === undefined ? {} : { gamepad }),
    reduceMotion: false,
  };
}

function gameHash(board: string): string {
  return `#/games/2048?debug=1&board=${board}&seed=${DEBUG_SEED}`;
}

async function mountHash(
  hash: string,
  store = new MemoryStore(),
  start?: GameStart,
  gamepad?: GamepadRuntime,
): Promise<HTMLElement> {
  window.location.hash = hash;
  const root = document.createElement('div');
  document.body.append(root);
  const audio = new RecordingAudio();
  const services = createServices(store, gamepad, audio);
  const handle = await mount2048(
    root,
    services,
    new AbortController().signal,
    start,
  );
  mounted = { root, handle, store, audio };
  return root;
}

/** Every sound event played by the mounted view, in order. */
function playedEvents(): SoundEvent[] {
  if (mounted === null) {
    throw new Error('the 2048 view should be mounted');
  }
  return [...mounted.audio.played];
}

/** Forget the start sound so a later action is the only recorded event. */
function clearPlayedEvents(): void {
  if (mounted === null) {
    throw new Error('the 2048 view should be mounted');
  }
  mounted.audio.played.length = 0;
}

async function mount(
  board: string,
  store = new MemoryStore(),
  start?: GameStart,
  gamepad?: GamepadRuntime,
): Promise<HTMLElement> {
  return mountHash(gameHash(board), store, start, gamepad);
}

function press(direction: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown'): void {
  window.dispatchEvent(
    new KeyboardEvent('keydown', {
      code: direction,
      key: direction,
      bubbles: true,
      cancelable: true,
    }),
  );
}

function keydownOn(
  target: EventTarget,
  code: string,
  key: string,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    code,
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

/**
 * Dispatch a legacy keydown whose object has no `code` property at all.
 * `KeyboardEvent` instances default `code` to an empty string, so shadow the
 * prototype getter with an own `undefined` value to model old event objects.
 */
function legacyKeydownOn(target: EventTarget, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(event, 'code', { value: undefined });
  target.dispatchEvent(event);
  return event;
}

/**
 * Simulate the browser's native activation for a focused button: Enter clicks
 * on keydown, Space clicks on keyup, and both clicks carry detail 0. The
 * keydown stays unprevented exactly as the view must leave it for interactive
 * controls.
 */
function pressButtonKey(
  target: HTMLElement,
  code: 'Enter' | 'Space',
): KeyboardEvent {
  const down = keydownOn(target, code, code === 'Space' ? ' ' : 'Enter');
  if (down.defaultPrevented) {
    return down;
  }
  if (code === 'Space') {
    const up = new KeyboardEvent('keyup', {
      code,
      key: ' ',
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(up);
    if (up.defaultPrevented) {
      return down;
    }
  }
  target.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }),
  );
  return down;
}

/** Read the live debug snapshot, including the current round's seed. */
function debugState(): {
  readonly board: readonly (number | null)[][];
  readonly score: number;
  readonly seed: number;
  readonly status: 'playing' | 'gameover';
} {
  const api = (
    window as unknown as {
      __playground?: {
        gameId?: string;
        getState?: () => {
          board: readonly (number | null)[][];
          score: number;
          seed: number;
          status: 'playing' | 'gameover';
        };
      };
    }
  ).__playground;
  if (api?.gameId !== '2048' || api.getState === undefined) {
    throw new Error('Expected the 2048 debug seam');
  }
  return api.getState();
}

/**
 * `Math.random()` value that makes the view's next `nextSeed()` draw return
 * `seed`: the view hashes `Date.now() ^ floor(Math.random() * 0xffffffff)`
 * under the fake clock, so solve that expression for the random draw.
 */
function randomForSeed(seed: number): number {
  return (((Date.now() ^ seed) >>> 0) + 0.5) / 0xffffffff;
}

/** Play a fixed four-direction cycle until the board has no legal move. */
function playSeededRunToGameOver(root: HTMLElement): void {
  const cycle = ['ArrowLeft', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;
  for (let move = 0; move < 400 && textOf(root, 'status') !== '已结束'; move += 1) {
    press(cycle[move % cycle.length] ?? 'ArrowLeft');
  }
  expect(textOf(root, 'status')).toBe('已结束');
}

function restartButton(root: HTMLElement): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>('[data-testid="restart-button"]');
  if (!button) {
    throw new Error('Expected the restart button');
  }
  return button;
}

function textOf(root: HTMLElement, testId: string): string {
  return root.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
    ?.textContent?.trim() ?? '';
}

function saveButtons(root: HTMLElement): NodeListOf<HTMLButtonElement> {
  return root.querySelectorAll<HTMLButtonElement>(
    '[data-testid="report-save-button"]',
  );
}

/** One decoded challenge carried by the settlement's read-only link field. */
type DecodedChallenge = Extract<
  ReturnType<typeof decodeChallengeLink>,
  { ok: true }
>;

function challengeActions(root: HTMLElement): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>('[data-testid="challenge-action"]'),
  ];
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

function overlays(root: HTMLElement): {
  readonly overlay: HTMLElement;
  readonly title: HTMLElement;
  readonly primary: HTMLButtonElement;
  readonly actions: HTMLElement;
} {
  const overlay = root.querySelector<HTMLElement>('[data-testid="overlay"]');
  const title = root.querySelector<HTMLElement>('[data-testid="overlay-title"]');
  const primary = root.querySelector<HTMLButtonElement>('[data-action="primary"]');
  const actions = root.querySelector<HTMLElement>(
    '[data-testid="overlay-actions"]',
  );
  if (!overlay || !title || !primary || !actions) {
    throw new Error('Expected the 2048 overlay, title, primary and actions');
  }
  return { overlay, title, primary, actions };
}

/** Read the report history the view wrote, through a fresh instance. */
function history(): ReportHistoryEntry[] {
  if (mounted === null) {
    throw new Error('the 2048 view should be mounted');
  }
  return createReportHistory(new StorageService(mounted.store)).list();
}

/** Namespaced key the shared daily record store writes to. */
const DAILY_STORAGE_KEY = `playground:v1:${DAILY_RECORD_STORAGE_KEY}`;

/** Read the daily records the view wrote, through a fresh instance. */
function dailyHistory() {
  if (mounted === null) {
    throw new Error('the 2048 view should be mounted');
  }
  return createDailyRecords(new StorageService(mounted.store)).list();
}

/** Raw stored daily payload, so a rewrite is detectable even if it is equal. */
function rawDailyHistory(): string | null {
  if (mounted === null) {
    throw new Error('the 2048 view should be mounted');
  }
  return mounted.store.getItem(DAILY_STORAGE_KEY);
}

/**
 * Press the first direction key and assert the deterministic game over.
 * The stuck board scores 4, so by default it is a new record for an empty
 * tier; pass the expected best and new-record state for pre-seeded tiers.
 */
function finishStuckRun(
  root: HTMLElement,
  expected: { best?: number; newRecord?: boolean } = {},
): void {
  const best = expected.best ?? 4;
  const newRecord = expected.newRecord ?? true;
  press('ArrowLeft');
  expect(textOf(root, 'status')).toBe('已结束');
  expect(textOf(root, 'overlay-title')).toBe(newRecord ? '新纪录！' : '无路可走');
  expect(textOf(root, 'overlay-body')).toBe(
    newRecord
      ? '这局刷新了你的最高分。'
      : '棋盘上没有可移动或合并的方块了。点击「再来一局」重新开始。',
  );
  expect(textOf(root, 'overlay-score')).toBe(
    `本局 4 分 · 最高 ${best} 分 · 最大方块 16`,
  );
}

/** Force the next sync to observe a settled run at the given score. */
function settleAtScore(score: number): void {
  const stateGetter = Object.getOwnPropertyDescriptor(
    Game2048Engine.prototype,
    'state',
  )?.get;
  if (!stateGetter) {
    throw new Error('Expected the 2048 engine state getter');
  }
  const spy = vi
    .spyOn(Game2048Engine.prototype, 'state', 'get')
    .mockImplementation(function (this: Game2048Engine) {
      const base = stateGetter.call(this) as Game2048Snapshot;
      return { ...base, score, status: 'gameover' as const };
    });
  try {
    press('ArrowLeft');
  } finally {
    spy.mockRestore();
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // The settlement label is formatted in local time and drops seconds.
  vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
  renderer.cards.length = 0;
  viewHarness.configs.length = 0;
  viewHarness.scenes.length = 0;
  viewHarness.runtimes.length = 0;
  viewHarness.rendered.length = 0;
  clickedAnchors = [];
  sharedTemplateCalls.shell.length = 0;
  sharedTemplateCalls.heading.length = 0;
  sharedTemplateCalls.panel.length = 0;
  sharedTemplateCalls.overlay.length = 0;
  sharedTemplateCalls.difficulty.length = 0;
  sharedTemplateCalls.announcer = 0;
  resetBestScoreLockStatus();

  createObjectURL = vi.fn(() => 'blob:2048-report');
  URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn();
  // jsdom would try to navigate on the synthetic `<a download>` click; every
  // other element keeps its native click so buttons stay usable.
  const nativeClick = HTMLElement.prototype.click;
  vi.spyOn(HTMLElement.prototype, 'click').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this instanceof HTMLAnchorElement) {
      clickedAnchors.push(this);
      return;
    }
    nativeClick.call(this);
  });
});

afterEach(() => {
  mounted?.handle.destroy();
  mounted?.root.remove();
  mounted = null;
  window.location.hash = '';
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  resetBestScoreLockStatus();
  vi.restoreAllMocks();
  vi.useRealTimers();
  if (originalCreateObjectURL) {
    URL.createObjectURL = originalCreateObjectURL;
  } else {
    Reflect.deleteProperty(URL, 'createObjectURL');
  }
  if (originalRevokeObjectURL) {
    URL.revokeObjectURL = originalRevokeObjectURL;
  } else {
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
});

describe('2048 report save action visibility', () => {
  it('shows no save button while the overlay is ready', async () => {
    const root = await mount(COLOR_BOARD);

    expect(textOf(root, 'overlay-title')).toBe('合并出 2048');
    expect(saveButtons(root)).toHaveLength(0);
    expect(overlays(root).primary.textContent?.trim()).toBe('开始游戏');
  });

  it('shows no save button while a run is in progress', async () => {
    const root = await mount(MERGE_BOARD);

    press('ArrowLeft');

    expect(textOf(root, 'status')).toBe('进行中');
    expect(saveButtons(root)).toHaveLength(0);
  });

  it('adds exactly one save button and pins the gameover status', async () => {
    const root = await mount(STUCK_BOARD);

    finishStuckRun(root);

    // The two-column CSS contract is keyed on this runtime attribute, so pin
    // its actual value: a wrong status string must fail here instead of
    // leaving the finished-run row on the single-column layout.
    expect(
      root.querySelector<HTMLElement>('[data-testid="2048-game"]')?.dataset.status,
    ).toBe('gameover');

    const buttons = saveButtons(root);
    expect(buttons).toHaveLength(1);
    const button = buttons[0];
    if (!button) {
      throw new Error('Expected the save button');
    }
    expect(button.textContent).toBe('保存战报');
    expect(button.getAttribute('aria-label')).toContain('1080×1440');
    expect(button.getAttribute('aria-label')).toContain('保存战报');
    expect(button.tabIndex).toBe(0);

    const { primary, actions } = overlays(root);
    expect(primary.textContent?.trim()).toBe('再来一局');
    // The save wrapper is the primary button's sibling inside the same row.
    expect(button.parentElement?.parentElement).toBe(actions);
    expect(primary.parentElement).toBe(actions);
    expect(actions.parentElement?.className).toContain('game-2048-overlay-card');
  });
});

describe('2048 report save action export', () => {
  it('exports the finished run summary and announces through the existing live region', async () => {
    const root = await mount(STUCK_BOARD);
    finishStuckRun(root);
    const button = saveButtons(root)[0];
    if (!button) {
      throw new Error('Expected the save button');
    }

    button.click();

    await vi.waitFor(() =>
      expect(textOf(root, 'announcer')).toBe('战报已保存'),
    );

    expect(renderer.cards).toHaveLength(1);
    expect(renderer.cards[0]).toEqual({
      gameId: '2048',
      gameTitle: '2048',
      result: 'lost',
      primaryNumber: 4,
      secondaryNumbers: [16, 0],
      timeLabel: '2026-12-04 08:05',
      accent: '#fbbf24',
    });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickedAnchors).toHaveLength(1);
    expect(clickedAnchors[0]?.download).toMatch(/^report-card-2048-\d+\.png$/);
    // The action uses the caller's existing announcer and adds no second one.
    expect(
      root.querySelector('[data-testid="report-save-status"]'),
    ).toBeNull();
  });

  it('keeps one button and the first settlement time when the same run syncs again', async () => {
    // This board is already game over at mount, so the next direction key
    // starts the run and calls sync() a second time for the same finished run.
    const root = await mount(DEAD_BOARD);
    expect(textOf(root, 'overlay-title')).toBe('无路可走');
    expect(saveButtons(root)).toHaveLength(1);

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    press('ArrowLeft');
    expect(saveButtons(root)).toHaveLength(1);

    saveButtons(root)[0]?.click();
    await vi.waitFor(() =>
      expect(textOf(root, 'announcer')).toBe('战报已保存'),
    );

    expect(renderer.cards).toHaveLength(1);
    expect(renderer.cards[0]?.timeLabel).toBe('2026-12-04 08:05');
  });
});

describe('2048 restart after a finished run', () => {
  it('removes the save action on restart and builds a new summary next game', async () => {
    vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
    const root = await mount(STUCK_BOARD);
    finishStuckRun(root);
    saveButtons(root)[0]?.click();
    await vi.waitFor(() =>
      expect(textOf(root, 'announcer')).toBe('战报已保存'),
    );
    expect(renderer.cards[0]?.timeLabel).toBe('2026-12-04 08:05');

    // Restart: the finished overlay and its save action go away, the score
    // resets and the board returns to the debug starting position.
    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    const restart = root.querySelector<HTMLButtonElement>(
      '[data-testid="restart-button"]',
    );
    if (!restart) {
      throw new Error('Expected the restart button');
    }
    restart.click();

    expect(saveButtons(root)).toHaveLength(0);
    expect(overlays(root).overlay.hidden).toBe(true);
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'status')).toBe('进行中');

    // The next finished run creates exactly one new button and exports the new
    // settlement time instead of reusing the first run's summary. The earlier
    // run already stored 4, so this score only ties the tier record.
    finishStuckRun(root, { best: 4, newRecord: false });
    expect(saveButtons(root)).toHaveLength(1);
    saveButtons(root)[0]?.click();
    await vi.waitFor(() =>
      expect(textOf(root, 'announcer')).toBe('战报已保存'),
    );
    expect(renderer.cards).toHaveLength(2);
    expect(renderer.cards[1]?.timeLabel).toBe('2026-12-04 09:30');
    expect(renderer.cards[1]?.primaryNumber).toBe(4);
  });

  it('rebuilds the save action when restart lands on another finished board', async () => {
    // A debug board can already be finished at mount. Restart then immediately
    // syncs back into gameover, which must still replace the action and get a
    // fresh settlement time instead of keeping the mount-time summary.
    const root = await mount(DEAD_BOARD);
    expect(saveButtons(root)).toHaveLength(1);

    // The restart button is disabled until the run starts; one direction key
    // starts this already-finished run without leaving gameover.
    press('ArrowLeft');
    expect(saveButtons(root)).toHaveLength(1);
    expect(textOf(root, 'overlay-title')).toBe('无路可走');

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    const restart = root.querySelector<HTMLButtonElement>(
      '[data-testid="restart-button"]',
    );
    if (!restart) {
      throw new Error('Expected the restart button');
    }
    restart.click();

    expect(saveButtons(root)).toHaveLength(1);
    expect(textOf(root, 'overlay-title')).toBe('无路可走');
    saveButtons(root)[0]?.click();
    await vi.waitFor(() =>
      expect(textOf(root, 'announcer')).toBe('战报已保存'),
    );

    expect(renderer.cards).toHaveLength(1);
    expect(renderer.cards[0]?.timeLabel).toBe('2026-12-04 09:30');
  });

  it('keeps restart and best-score behavior unchanged', async () => {
    const store = new MemoryStore();
    store.setItem(BEST_KEY, '100');
    const root = await mount(STUCK_BOARD, store);

    expect(textOf(root, 'best')).toBe('100');
    finishStuckRun(root, { best: 100, newRecord: false });
    expect(textOf(root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEY)).toBe('100');
    expect(textOf(root, 'score')).toBe('4');

    const restart = root.querySelector<HTMLButtonElement>(
      '[data-testid="restart-button"]',
    );
    if (!restart) {
      throw new Error('Expected the restart button');
    }
    expect(restart.disabled).toBe(false);
    restart.click();

    expect(restart.disabled).toBe(false);
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEY)).toBe('100');

    // A score below the stored best must not overwrite it.
    finishStuckRun(root, { best: 100, newRecord: false });
    expect(textOf(root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEY)).toBe('100');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBeNull();
  });

  it('records a new best score from the finished run', async () => {
    const store = new MemoryStore();
    const root = await mount(STUCK_BOARD, store);

    expect(textOf(root, 'best')).toBe('0');
    finishStuckRun(root);

    expect(textOf(root, 'best')).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('4');
    expect(store.getItem(BEST_KEY)).toBeNull();
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBeNull();
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBeNull();
  });
});

describe('2048 semantic move sounds', () => {
  const LEGACY_EVENTS = ['blip', 'reset'] as const;

  /** Click the READY primary action, then drop its start sound. */
  async function mountStarted(board: string): Promise<HTMLElement> {
    const root = await mount(board);
    overlays(root).primary.click();
    expect(textOf(root, 'status')).toBe('进行中');
    clearPlayedEvents();
    return root;
  }

  function expectNoLegacyEvents(events: readonly SoundEvent[]): void {
    for (const legacy of LEGACY_EVENTS) {
      expect(events).not.toContain(legacy);
    }
  }

  it('plays only slide for a valid move without a merge and stays silent on a no-op direction', async () => {
    const root = await mountStarted(COLOR_BOARD);
    const before = debugState().board;

    press('ArrowLeft');
    expect(debugState().board).toEqual(before);
    expect(playedEvents()).toEqual([]);

    press('ArrowRight');
    expect(debugState().board).not.toEqual(before);
    expect(Number(textOf(root, 'score'))).toBe(0);
    expect(playedEvents()).toEqual(['slide']);
    expectNoLegacyEvents(playedEvents());
  });

  it('plays only merge when a valid move merges tiles', async () => {
    const root = await mountStarted(MERGE_BOARD);

    press('ArrowLeft');
    expect(Number(textOf(root, 'score'))).toBeGreaterThan(0);
    expect(playedEvents()).toEqual(['merge']);
    expectNoLegacyEvents(playedEvents());
  });

  it('plays only gameOver when the move ends the run, even if it merged', async () => {
    const root = await mountStarted(STUCK_BOARD);

    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('已结束');
    expect(playedEvents()).toEqual(['gameOver']);
    expectNoLegacyEvents(playedEvents());
  });

  it('keeps slide, merge and gameOver pairwise distinct', async () => {
    const events: SoundEvent[] = [];
    const cases = [
      [COLOR_BOARD, 'ArrowRight'],
      [MERGE_BOARD, 'ArrowLeft'],
      [STUCK_BOARD, 'ArrowLeft'],
    ] as const;
    for (const [board, direction] of cases) {
      closeMounted();
      await mountStarted(board);
      press(direction);
      expect(playedEvents()).toHaveLength(1);
      events.push(...playedEvents());
    }
    expect(events).toEqual(['slide', 'merge', 'gameOver']);
    expect(new Set(events).size).toBe(events.length);
    expectNoLegacyEvents(events);
  });

  it('keeps start for starting, continuing and restarting a run', async () => {
    const store = new MemoryStore();
    const root = await mount(MERGE_BOARD, store);
    overlays(root).primary.click();
    expect(playedEvents()).toEqual(['start']);

    clearPlayedEvents();
    const openingBoard = debugState().board;
    press('ArrowLeft');
    expect(playedEvents()).toEqual(['merge']);
    const mergedBoard = debugState().board;
    expect(mergedBoard).not.toEqual(openingBoard);
    closeMounted();

    const resumed = await mount(MERGE_BOARD, store);
    overlays(resumed).primary.click();
    expect(textOf(resumed, 'status')).toBe('进行中');
    // Continuing must restore the saved merged run, not reopen the debug
    // board; the start sound alone cannot tell the two paths apart.
    expect(debugState().board).toEqual(mergedBoard);
    expect(playedEvents()).toEqual(['start']);

    clearPlayedEvents();
    keydownOn(window, 'KeyR', 'r');
    expect(textOf(resumed, 'status')).toBe('进行中');
    expect(playedEvents()).toEqual(['start']);
  });
});

describe('2048 overlay action CSS contract', () => {
  it('uses two equal columns only for the finished-run actions row', () => {
    // Ready / running keep the single full-width primary button.
    expect(OVERLAY_CSS).toMatch(
      /\.game-2048-overlay-actions\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*1fr/,
    );
    expect(OVERLAY_CSS).toMatch(
      /\.game-2048\[data-status="gameover"\] \.game-2048-overlay-actions\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
    );
  });

  it('keeps both action labels on one line and the save wrapper shrinkable', () => {
    expect(OVERLAY_CSS).toMatch(
      /\.game-2048-overlay-actions \.button\s*\{[^}]*white-space:\s*nowrap/,
    );
    expect(OVERLAY_CSS).toMatch(
      /\.game-2048-overlay-actions \.report-save-action\s*\{[^}]*display:\s*flex[^}]*min-width:\s*0/,
    );
  });

  it('keeps the shared save button at the 44px touch target', () => {
    expect(SHARED_SAVE_CSS).toMatch(
      /\.report-save-action__button\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/,
    );
  });

  it('lets the challenge action and its comparison span the finished-run row', () => {
    expect(OVERLAY_CSS).toMatch(
      /\.game-2048-overlay-actions \.challenge-settlement\s*\{[^}]*grid-column:\s*1 \/ -1/,
    );
  });

  it('lets the achievement feedback span the finished-run row without covering actions', () => {
    expect(OVERLAY_CSS).toMatch(
      /\.game-2048-overlay-actions \.achievement-settlement[^{]*\{[^}]*grid-column:\s*1 \/ -1/,
    );
  });
});

interface CssViewport {
  readonly width: number;
  readonly height: number;
}

interface ParsedCssRule {
  readonly media: string | null;
  readonly selectors: string[];
  readonly body: string;
}

/** Collapse formatting whitespace so a wrapped selector still compares. */
function normalizeCssSelector(selector: string): string {
  return selector.replace(/\s+/g, ' ').trim();
}

/**
 * Flatten top-level rules and @media blocks from the comment-stripped game
 * stylesheet. Each rule keeps its media query so the contract below evaluates
 * the query against real viewport sizes instead of only matching its text.
 */
function parseCssRules(css: string, media: string | null = null): ParsedCssRule[] {
  const rules: ParsedCssRule[] = [];
  let cursor = 0;
  while (cursor < css.length) {
    const open = css.indexOf('{', cursor);
    if (open < 0) {
      break;
    }
    const prelude = css.slice(cursor, open).trim();
    let depth = 1;
    let index = open + 1;
    while (index < css.length && depth > 0) {
      if (css[index] === '{') {
        depth += 1;
      } else if (css[index] === '}') {
        depth -= 1;
      }
      index += 1;
    }
    const body = css.slice(open + 1, index - 1);
    if (prelude.startsWith('@media')) {
      rules.push(...parseCssRules(body, prelude.slice('@media'.length).trim()));
    } else if (!prelude.startsWith('@')) {
      rules.push({
        media,
        selectors: prelude.split(',').map(normalizeCssSelector),
        body,
      });
    }
    cursor = index;
  }
  return rules;
}

/** Evaluate the width/height media features used by the 2048 stylesheet. */
function cssMediaMatches(query: string, viewport: CssViewport): boolean {
  return query.split(',').some((clause) =>
    clause
      .trim()
      .split(/\s+and\s+/i)
      .every((condition) => {
        const trimmed = condition.trim();
        if (trimmed === '' || trimmed === 'all' || trimmed === 'screen') {
          return true;
        }
        if (trimmed === 'print') {
          return false;
        }
        const match = /^\(\s*(min|max)-(width|height)\s*:\s*(\d+(?:\.\d+)?)px\s*\)$/i.exec(
          trimmed,
        );
        if (match === null) {
          // Unknown features (for example pointer/hover) are not part of this
          // viewport contract; only the width/height rules are asserted.
          return false;
        }
        const bound = match[1]?.toLowerCase();
        const axis = match[2]?.toLowerCase();
        const limit = Number(match[3]);
        if (
          (bound !== 'min' && bound !== 'max') ||
          (axis !== 'width' && axis !== 'height') ||
          !Number.isFinite(limit)
        ) {
          return false;
        }
        const size =
          axis === 'width' ? viewport.width : viewport.height;
        return bound === 'max' ? size <= limit : size >= limit;
      }),
  );
}

/** Declarations for one exact selector after matching media queries. */
function declarationsAt(
  css: string,
  selector: string,
  viewport: CssViewport,
): Map<string, string> {
  const declarations = new Map<string, string>();
  const wanted = normalizeCssSelector(selector);
  for (const rule of parseCssRules(css)) {
    if (rule.media !== null && !cssMediaMatches(rule.media, viewport)) {
      continue;
    }
    if (!rule.selectors.includes(wanted)) {
      continue;
    }
    for (const part of rule.body.split(';')) {
      const trimmed = part.trim();
      if (trimmed === '') {
        continue;
      }
      const colon = trimmed.indexOf(':');
      if (colon <= 0) {
        continue;
      }
      declarations.set(
        trimmed.slice(0, colon).trim(),
        trimmed.slice(colon + 1).trim(),
      );
    }
  }
  return declarations;
}

describe('2048 terminal overlay CSS contract', () => {
  const GAMEOVER_OVERLAY =
    '.game-2048[data-status="gameover"] .game-2048-overlay:not([hidden])';
  const GAMEOVER_CARD =
    '.game-2048[data-status="gameover"] .game-2048-overlay-card';
  const GAMEOVER_STAGE =
    '.game-2048[data-status="gameover"] .game-2048-stage';
  const LIVE_OVERLAY = '.game-2048-overlay';

  // Every viewport the task names, plus boundary and desktop-sidebar
  // extras. One authoritative list drives both the per-viewport contract and
  // the fixed / in-stage split below.
  const REQUIRED_VIEWPORTS = [
    { label: '320x640', width: 320, height: 640 },
    { label: '768x640', width: 768, height: 640 },
    { label: '667x375', width: 667, height: 375 },
    { label: '844x390', width: 844, height: 390 },
    { label: '1280x720', width: 1280, height: 720 },
    { label: '1024x768', width: 1024, height: 768 },
    { label: '861x800', width: 861, height: 800 },
  ] as const;

  const EXTRA_VIEWPORTS = [
    // Boundary viewports that trigger only the width or only the height half
    // of the combined query; the old 560px-only rule misses both.
    { label: '768x900 (width only)', width: 768, height: 900 },
    { label: '900x720 (height only)', width: 900, height: 720 },
    // Wider than 860 and taller than 720: the stage keeps the overlay inside
    // itself so the desktop side panel (and its restart action) stays clickable.
    { label: '1440x1000', width: 1440, height: 1000 },
  ] as const;

  const VIEWPORTS = [...REQUIRED_VIEWPORTS, ...EXTRA_VIEWPORTS] as const;
  const isFixedViewport = ({
    width,
    height,
  }: {
    width: number;
    height: number;
  }) => width <= 860 || height <= 720;
  const FIXED_VIEWPORTS = VIEWPORTS.filter(isFixedViewport);
  const IN_STAGE_VIEWPORTS = VIEWPORTS.filter(
    (viewport) => !isFixedViewport(viewport),
  );
  const WIDE_VIEWPORTS = VIEWPORTS.filter((viewport) => viewport.width > 560);

  it.each(VIEWPORTS)(
    'keeps the finished card reachable without stage clipping at $label',
    ({ width, height }) => {
      const viewport = { width, height };
      const overlay = declarationsAt(OVERLAY_CSS, GAMEOVER_OVERLAY, viewport);
      // Every viewport gets its own scroll container: either the
      // viewport-fixed layer or the in-stage scroller.
      expect(overlay.get('display')).toBe('flex');
      expect(overlay.get('flex-direction')).toBe('column');
      expect(overlay.get('align-items')).toBe('center');
      expect(overlay.get('justify-content')).toBe('flex-start');
      expect(overlay.get('overflow-x')).toBe('hidden');
      expect(overlay.get('overflow-y')).toBe('auto');
      expect(overlay.get('overscroll-behavior')).toBe('contain');
      expect(
        declarationsAt(OVERLAY_CSS, GAMEOVER_CARD, viewport).get('margin-block'),
      ).toBe('auto');
      expect(
        declarationsAt(OVERLAY_CSS, GAMEOVER_STAGE, viewport).get(
          'touch-action',
        ),
      ).toBe('pan-y');

      // Ready / playing keep the in-stage overlay unchanged.
      const live = declarationsAt(OVERLAY_CSS, LIVE_OVERLAY, viewport);
      expect(live.get('position')).toBe('absolute');
      expect(live.get('inset')).toBe('0');
      expect(live.get('display')).toBe('grid');
      expect(live.get('place-items')).toBe('center');
      expect(live.get('z-index')).toBe('3');

      if (isFixedViewport(viewport)) {
        // Narrow or short views promote the layer to a fixed viewport scroller
        // and lift the isolated stage above the sticky site header.
        expect(overlay.get('position')).toBe('fixed');
        expect(overlay.get('inset')).toBe('0');
        expect(overlay.get('z-index')).toBe('40');
        expect(overlay.get('padding')).toBe('12px');
        expect(
          declarationsAt(OVERLAY_CSS, GAMEOVER_STAGE, viewport).get('z-index'),
        ).toBe('30');
      } else {
        // No viewport-fixed overrides here: the base absolute in-stage overlay
        // keeps position / inset / z-index, and the sidebar stays uncovered so
        // the desktop e2e can still click its restart button while gameover
        // shows.
        expect(overlay.get('position')).toBeUndefined();
        expect(overlay.get('inset')).toBeUndefined();
        expect(overlay.get('z-index')).toBeUndefined();
        expect(
          declarationsAt(OVERLAY_CSS, GAMEOVER_STAGE, viewport).get('z-index'),
        ).toBeUndefined();
        expect(
          declarationsAt(OVERLAY_CSS, '.game-2048-stage', viewport).get(
            'z-index',
          ),
        ).toBeUndefined();
      }
    },
  );

  it('declares the scroller top level and gates only the fixed promotion', () => {
    const rules = parseCssRules(OVERLAY_CSS);
    // Restoring the old top-level CSS (no scrollable gameover overlay) or the
    // old 560px-only / 860x720-only media rule must fail here.
    const topLevelGameover = rules.filter(
      (rule) => rule.media === null && rule.selectors.includes(GAMEOVER_OVERLAY),
    );
    expect(
      topLevelGameover.some(
        (rule) =>
          /\bdisplay:\s*flex\b/.test(rule.body) &&
          /\boverflow-y:\s*auto\b/.test(rule.body),
      ),
    ).toBe(true);
    expect(
      topLevelGameover.some((rule) => /\bposition:\s*fixed\b/.test(rule.body)),
    ).toBe(false);
    expect(
      rules.some(
        (rule) =>
          rule.media === null &&
          rule.selectors.includes(GAMEOVER_CARD) &&
          /\bmargin-block:\s*auto\b/.test(rule.body),
      ),
    ).toBe(true);
    expect(
      rules.some(
        (rule) =>
          rule.media === null &&
          rule.selectors.includes(GAMEOVER_STAGE) &&
          /\btouch-action:\s*pan-y\b/.test(rule.body),
      ),
    ).toBe(true);

    // The new scroller declarations on the overlay / card / stage must stay
    // scoped to gameover; an unscoped rule would turn the ready / playing
    // overlay into a flex scroller without failing the literal-selector
    // assertions above.
    const scrollerDeclaration =
      /\b(?:display:\s*flex|overflow-y:\s*auto|margin-block:\s*auto|touch-action:\s*pan-y)\b/;
    const gameoverTarget =
      /\.game-2048-(?:overlay-card|overlay|stage)(?![-a-z0-9_])/;
    const scrollerRules = rules.filter(
      (rule) =>
        scrollerDeclaration.test(rule.body) &&
        rule.selectors.some((selector) => gameoverTarget.test(selector)),
    );
    expect(scrollerRules.length).toBeGreaterThan(0);
    // Large / xlarge body-text adaptation (Issue #2399) intentionally turns
    // the ready overlay into a viewport-level scroller too; those rules are
    // scoped to the root text-scale attribute and keep the normal 16px tier
    // gameover-only.
    const largeTextScoped = /^html\[data-text-scale="(?:large|xlarge)"\]\s+/;
    for (const rule of scrollerRules) {
      for (const selector of rule.selectors) {
        if (!gameoverTarget.test(selector) || largeTextScoped.test(selector)) {
          continue;
        }
        expect(selector).toContain('[data-status="gameover"]');
      }
    }

    const fixedGameoverRules = rules.filter(
      (rule) =>
        rule.selectors.includes(GAMEOVER_OVERLAY) &&
        /\bposition:\s*fixed\b/.test(rule.body),
    );
    expect(fixedGameoverRules.length).toBeGreaterThan(0);
    for (const rule of fixedGameoverRules) {
      expect(rule.media).not.toBeNull();
      for (const viewport of FIXED_VIEWPORTS) {
        expect(
          cssMediaMatches(rule.media as string, viewport),
          `${viewport.label} must receive the fixed viewport layer`,
        ).toBe(true);
      }
      for (const viewport of IN_STAGE_VIEWPORTS) {
        expect(
          cssMediaMatches(rule.media as string, viewport),
          `${viewport.label} must not receive the fixed viewport layer`,
        ).toBe(false);
      }
    }
  });

  it('keeps other narrow-screen rules inside the 560px query', () => {
    for (const viewport of WIDE_VIEWPORTS) {
      const stat = declarationsAt(OVERLAY_CSS, '.game-2048-stat', viewport);
      expect(stat.get('min-width')).toBe('78px');
      expect(stat.get('padding')).toBe('8px 13px');
      expect(
        declarationsAt(
          OVERLAY_CSS,
          '.game-2048-overlay-card',
          viewport,
        ).get('padding'),
      ).toBe('26px 22px');
    }

    for (const narrow of [
      { width: 320, height: 640 },
      { width: 560, height: 800 },
    ]) {
      expect(
        declarationsAt(OVERLAY_CSS, '.game-2048-stat', narrow).get('min-width'),
      ).toBe('0');
      expect(
        declarationsAt(OVERLAY_CSS, '.game-2048-stat', narrow).get('padding'),
      ).toBe('7px 10px');
      expect(
        declarationsAt(
          OVERLAY_CSS,
          '.game-2048-overlay-card',
          narrow,
        ).get('padding'),
      ).toBe('20px 16px');
    }
  });
});

describe('2048 settlement achievement feedback', () => {
  const DAILY_DATE = '1970-01-03';
  const DAILY_START: GameStart = {
    seed: 12345,
    config: { difficulty: 'normal' },
    daily: DAILY_DATE,
  };
  const FRIEND_CARD: ReportCard = {
    gameId: '2048',
    gameTitle: '2048',
    result: 'won',
    primaryNumber: 2,
    secondaryNumbers: [8, 4],
    timeLabel: '2026-12-05 20:00',
    accent: '#fbbf24',
  };

  it('shows the unlocked badge row and the next badge row after an ordinary settlement', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const root = await mount(STUCK_BOARD, store);

    finishStuckRun(root);

    const { actions } = overlays(root);
    const feedback = achievementFeedback(root);
    expect(feedback).toHaveLength(1);
    expect(feedback[0]?.parentElement).toBe(actions);
    // The block sits between the save action and the challenge action, so it
    // never replaces an existing action or becomes the only child.
    expect(feedback[0]?.previousElementSibling).toBe(
      actions.querySelector('.report-save-action'),
    );
    expect(feedback[0]?.nextElementSibling).toBe(challengeActions(root)[0]);

    const unlocked = unlockedAchievementItems(root);
    expect(unlocked).toHaveLength(1);
    expect(unlocked[0]?.dataset.testid).toBe('achievement-unlocked-2048.first');
    expect(unlocked[0]?.textContent).toContain('2048·首局');
    expect(textOf(root, 'achievement-next')).toContain('下一枚：');
    expect(textOf(root, 'achievement-next')).toContain('还差');
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
  });

  it('keeps the next badge row when this settlement unlocks nothing', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { '2048': 1 });
    const root = await mount(STUCK_BOARD, store);

    finishStuckRun(root);

    expect(achievementFeedback(root)).toHaveLength(1);
    expect(unlockedAchievementItems(root)).toHaveLength(0);
    expect(textOf(root, 'achievement-next')).toContain('下一枚：');
    expect(storedAchievementProgress(store).plays['2048']).toBe(2);
  });

  it('reads the progress before the writes and again after them', async () => {
    const store = new RecordingStore();
    seedAchievementProgress(store);
    store.ops.length = 0;
    const root = await mount(STUCK_BOARD, store);

    finishStuckRun(root);

    // before read -> recordReportCard's read/write -> after read.
    expect(achievementOps(store)).toEqual(['get', 'get', 'set', 'get']);
    expect(unlockedAchievementItems(root)).toHaveLength(1);
    expect(storedAchievementProgress(store).plays['2048']).toBe(1);
  });

  it('shows the feedback for a challenge-link settlement and keeps the comparison', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const root = await mount(STUCK_BOARD, store, {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
      challenge: { card: FRIEND_CARD },
    });

    finishStuckRun(root);

    const unlocked = unlockedAchievementItems(root);
    expect(unlocked).toHaveLength(1);
    expect(unlocked[0]?.dataset.testid).toBe('achievement-unlocked-2048.first');
    expect(
      root.querySelector('[data-testid="challenge-compare-view"]'),
    ).not.toBeNull();
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
  });

  it('shows the feedback for a daily settlement and reads the after snapshot after both writes', async () => {
    const store = new RecordingStore();
    seedAchievementProgress(store, {}, 2);
    store.ops.length = 0;
    const root = await mount(STUCK_BOARD, store, DAILY_START);

    finishStuckRun(root);

    // before read -> recordReportCard (play) -> recordDaily (daily day) -> after read.
    expect(achievementOps(store)).toEqual([
      'get',
      'get',
      'set',
      'get',
      'set',
      'get',
    ]);
    const unlocked = unlockedAchievementItems(root);
    expect(unlocked.map((item) => item.dataset.testid)).toEqual([
      'achievement-unlocked-2048.first',
      'achievement-unlocked-daily-3',
    ]);
    expect(dailyHistory()).toHaveLength(1);
    expect(storedAchievementProgress(store).plays['2048']).toBe(1);
    expect(storedAchievementProgress(store).dailyDays).toBe(3);
  });

  it('keeps one feedback node and advances the progress once across repeated syncs', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const root = await mount(DEAD_BOARD, store);
    const feedback = achievementFeedback(root)[0];
    expect(feedback).toBeTruthy();

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    press('ArrowLeft');
    press('ArrowLeft');

    expect(achievementFeedback(root)).toHaveLength(1);
    expect(achievementFeedback(root)[0]).toBe(feedback);
    expect(unlockedAchievementItems(root)).toHaveLength(1);
    expect(storedAchievementProgress(store).plays['2048']).toBe(1);
    expect(history()).toHaveLength(1);
  });

  it('clears the feedback on restart and destroy', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const root = await mount(STUCK_BOARD, store);
    finishStuckRun(root);
    expect(achievementFeedback(root)).toHaveLength(1);

    restartButton(root).click();
    expect(achievementFeedback(root)).toHaveLength(0);

    finishStuckRun(root, { best: 4, newRecord: false });
    expect(achievementFeedback(root)).toHaveLength(1);
    expect(storedAchievementProgress(store).plays['2048']).toBe(2);

    closeMounted();
    expect(achievementFeedback(root)).toHaveLength(0);
  });

  it('silently hides feedback when every achievement read fails without overwriting stored progress', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { '2048': 1, snake: 2 }, 1);
    const seededRaw = store.values.get(ACHIEVEMENT_KEY);
    const originalGet = store.getItem.bind(store);
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        throw new Error('achievement storage read failed');
      }
      return originalGet(key);
    });
    const root = await mount(STUCK_BOARD, store);

    finishStuckRun(root);
    await flushBestScoreWrites();

    expect(achievementFeedback(root)).toHaveLength(0);
    expect(unlockedAchievementItems(root)).toHaveLength(0);
    // Every read failed, so both achievement write paths must skip their
    // update and leave the stored progress exactly as it was seeded.
    expect(store.values.get(ACHIEVEMENT_KEY)).toBe(seededRaw);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(history()).toHaveLength(1);
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('4');
  });

  it('silently hides feedback when only the before achievement read fails', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { '2048': 1 });
    const originalGet = store.getItem.bind(store);
    let achievementReads = 0;
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        achievementReads += 1;
        if (achievementReads === 1) {
          throw new Error('only the before achievement read failed');
        }
      }
      return originalGet(key);
    });
    const root = await mount(STUCK_BOARD, store);

    finishStuckRun(root);
    await flushBestScoreWrites();

    // The after snapshot still records the second play, but without a valid
    // before snapshot the already-unlocked 2048·首局 must not reappear as new.
    expect(achievementReads).toBe(3);
    expect(achievementFeedback(root)).toHaveLength(0);
    expect(unlockedAchievementItems(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(history()).toHaveLength(1);
    expect(storedAchievementProgress(store).plays['2048']).toBe(2);
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('4');
  });

  it('hides feedback when only the before read fails even if the after state looks like a fresh write', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const originalGet = store.getItem.bind(store);
    let achievementReads = 0;
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        achievementReads += 1;
        if (achievementReads === 1) {
          throw new Error('only the before achievement read failed');
        }
      }
      return originalGet(key);
    });
    const root = await mount(STUCK_BOARD, store);

    finishStuckRun(root);

    // The after snapshot holds exactly this round's write, but a failed before
    // read still hides the feedback instead of reporting a new unlock.
    expect(achievementFeedback(root)).toHaveLength(0);
    expect(unlockedAchievementItems(root)).toHaveLength(0);
    expect(storedAchievementProgress(store).plays['2048']).toBe(1);
  });

  it('silently hides feedback when only the after achievement read fails', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { '2048': 1 });
    const originalGet = store.getItem.bind(store);
    let achievementReads = 0;
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        achievementReads += 1;
        if (achievementReads === 3) {
          throw new Error('only the after achievement read failed');
        }
      }
      return originalGet(key);
    });
    const root = await mount(STUCK_BOARD, store);

    finishStuckRun(root);
    await flushBestScoreWrites();

    // before read, recordReportCard read and write, then the after read fails:
    // the round is recorded, but no feedback may claim a new unlock.
    expect(achievementReads).toBe(3);
    expect(achievementFeedback(root)).toHaveLength(0);
    expect(unlockedAchievementItems(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(history()).toHaveLength(1);
    expect(storedAchievementProgress(store).plays['2048']).toBe(2);
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('4');
  });
});

describe('2048 automatic report history', () => {
  const SETTLEMENT_AT = new Date(2026, 11, 4, 8, 5, 30).getTime();

  it('appends exactly one loss record at the settlement time', async () => {
    const root = await mount(STUCK_BOARD);

    finishStuckRun(root);

    const entries = history();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.card).toMatchObject({
      gameId: '2048',
      result: 'lost',
      primaryNumber: 4,
      timeLabel: '2026-12-04 08:05',
    });
    expect(entries[0]?.at).toBe(SETTLEMENT_AT);
  });

  it('does not append when the same settlement syncs again', async () => {
    // This board is already game over at mount; the next direction key starts
    // the run and syncs the same finished state a second time.
    await mount(DEAD_BOARD);
    expect(history()).toHaveLength(1);

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    press('ArrowLeft');

    const entries = history();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.at).toBe(SETTLEMENT_AT);
  });

  it('does not append on restart before the next finished run', async () => {
    const root = await mount(STUCK_BOARD);
    finishStuckRun(root);
    expect(history()).toHaveLength(1);

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    const restart = root.querySelector<HTMLButtonElement>(
      '[data-testid="restart-button"]',
    );
    if (!restart) {
      throw new Error('Expected the restart button');
    }
    restart.click();
    expect(history()).toHaveLength(1);

    // A genuinely new finished run appends its own record; its score ties the
    // 4 stored by the previous run.
    finishStuckRun(root, { best: 4, newRecord: false });
    expect(history()).toHaveLength(2);
  });
});

describe('2048 daily check-in', () => {
  /** Fixed date whose rotation picks 2048 (1970-01-01 starts at snake). */
  const DAILY_DATE = '1970-01-03';
  const DAILY_START: GameStart = {
    seed: 12345,
    config: { difficulty: 'normal' },
    daily: DAILY_DATE,
  };
  /** Valid card for a challenge round that carries no daily date. */
  const FRIEND_CARD: ReportCard = {
    gameId: '2048',
    gameTitle: '2048',
    result: 'won',
    primaryNumber: 2,
    secondaryNumbers: [8, 4],
    timeLabel: '2026-12-05 20:00',
    accent: '#fbbf24',
  };

  it('writes one daily record that matches the finished run summary', async () => {
    expect(dailyGameId(DAILY_DATE)).toBe('2048');
    const root = await mount(STUCK_BOARD, new MemoryStore(), DAILY_START);

    finishStuckRun(root);

    const records = dailyHistory();
    expect(records).toHaveLength(1);
    expect(records[0]).toEqual({
      date: DAILY_DATE,
      game: '2048',
      card: {
        gameId: '2048',
        gameTitle: '2048',
        result: 'lost',
        primaryNumber: 4,
        secondaryNumbers: [16, 0],
        timeLabel: '2026-12-04 08:05',
        accent: '#fbbf24',
      },
    });
    const reports = history();
    expect(reports).toHaveLength(1);
    expect(records[0]?.card).toEqual(reports[0]?.card);
  });

  it('keeps the first daily payload when the same settlement syncs again', async () => {
    // This board is already game over at mount; the next direction key starts
    // the run and syncs the same finished state a second time.
    await mount(DEAD_BOARD, new MemoryStore(), DAILY_START);
    expect(dailyHistory()).toHaveLength(1);
    const first = rawDailyHistory();
    expect(first).not.toBeNull();

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    press('ArrowLeft');

    expect(dailyHistory()).toHaveLength(1);
    expect(rawDailyHistory()).toBe(first);
  });

  it('keeps the day record unchanged after a restart settles again', async () => {
    const root = await mount(STUCK_BOARD, new MemoryStore(), DAILY_START);
    finishStuckRun(root);
    const first = rawDailyHistory();
    expect(first).not.toBeNull();
    expect(history()).toHaveLength(1);

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    restartButton(root).click();
    finishStuckRun(root, { best: 4, newRecord: false });

    expect(dailyHistory()).toHaveLength(1);
    expect(dailyHistory()[0]?.card.timeLabel).toBe('2026-12-04 08:05');
    expect(rawDailyHistory()).toBe(first);
    // The ordinary report history still follows its own append rule.
    expect(history()).toHaveLength(2);
  });

  it('writes no daily record without a daily date', async () => {
    const root = await mount(STUCK_BOARD);
    finishStuckRun(root);
    expect(dailyHistory()).toHaveLength(0);
    expect(rawDailyHistory()).toBeNull();

    closeMounted();

    const challenge = await mount(STUCK_BOARD, new MemoryStore(), {
      seed: 135,
      config: { difficulty: 'normal' },
      challenge: { card: FRIEND_CARD },
    });
    finishStuckRun(challenge);
    expect(dailyHistory()).toHaveLength(0);
    expect(rawDailyHistory()).toBeNull();
  });

  it('opens the same board for the same daily start mounted twice', async () => {
    await mountHash('#/games/2048?debug=1', new MemoryStore(), DAILY_START);
    const first = debugState().board;

    closeMounted();

    await mountHash('#/games/2048?debug=1', new MemoryStore(), DAILY_START);
    expect(debugState().board).toEqual(first);
    expect(debugState().board).toEqual(
      new Game2048Engine({ rng: createSeededRng(DAILY_START.seed) }).board,
    );
  });
});

describe('2048 challenge settlement', () => {
  /** Weaker than this round's 4-point loss, so the player wins the comparison. */
  const FRIEND_CARD: ReportCard = {
    gameId: '2048',
    gameTitle: '2048',
    result: 'won',
    primaryNumber: 2,
    secondaryNumbers: [8, 4],
    timeLabel: '2026-12-05 20:00',
    accent: '#fbbf24',
  };

  it('adds exactly one 发起挑战 action carrying this round’s seed, config and card', async () => {
    const root = await mount(STUCK_BOARD);

    finishStuckRun(root);

    const decoded = decodeSettlementAction(root);
    expect(decoded.gameId).toBe('2048');
    expect(decoded.seed).toBe(Number(DEBUG_SEED));
    expect(decoded.config).toEqual({ difficulty: 'normal' });
    expect(decoded.card).toEqual({
      gameId: '2048',
      gameTitle: '2048',
      result: 'lost',
      primaryNumber: 4,
      secondaryNumbers: [16, 0],
      timeLabel: '2026-12-04 08:05',
      accent: '#fbbf24',
    });
    expect(
      root.querySelector('[data-testid="challenge-button"]')?.textContent,
    ).toBe('发起挑战');
  });

  it('normalizes an out-of-range debug seed instead of failing the link', async () => {
    // The engine has always applied `>>> 0`, so a negative debug seed opens
    // the same board; the settlement link must carry the normalized value
    // instead of throwing in the encoder.
    const root = await mountHash(
      `#/games/2048?debug=1&board=${STUCK_BOARD}&seed=-3`,
    );

    finishStuckRun(root);

    expect(decodeSettlementAction(root).seed).toBe((0 - 3) >>> 0);
    expect(saveButtons(root)).toHaveLength(1);
  });

  it('keeps debug params after a question mark inside an earlier value', async () => {
    await mountHash(`#/games/2048?debug=1&note=a?b&seed=${DEBUG_SEED}`);

    expect(debugState().seed).toBe(Number(DEBUG_SEED));
  });

  it('renders no friend comparison block for an ordinary opening', async () => {
    const root = await mount(STUCK_BOARD);

    finishStuckRun(root);

    expect(challengeActions(root)).toHaveLength(1);
    expect(
      root.querySelector('[data-testid="challenge-compare"]'),
    ).toBeNull();
    expect(
      root.querySelector('[data-testid="challenge-compare-view"]'),
    ).toBeNull();
  });

  it('renders the friend comparison block when the round came from a challenge link', async () => {
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
      challenge: { card: FRIEND_CARD },
    };
    const root = await mount(STUCK_BOARD, new MemoryStore(), start);

    finishStuckRun(root);

    const decoded = decodeSettlementAction(root);
    expect(decoded.seed).toBe(start.seed);
    expect(
      root.querySelector('[data-testid="challenge-compare-view"]'),
    ).not.toBeNull();
    expect(textOf(root, 'challenge-compare-outcome')).toBe('胜');
    expect(textOf(root, 'challenge-compare-yours-label')).toBe('你');
    expect(textOf(root, 'challenge-compare-target-label')).toBe('朋友');
  });

  it('keeps one challenge action when the same settlement syncs again', async () => {
    // This board is already game over at mount; the next direction key starts
    // the run and syncs the same finished state a second time.
    const root = await mount(DEAD_BOARD);
    const action = challengeActions(root)[0];
    const link = action?.querySelector<HTMLInputElement>(
      '[data-testid="challenge-link-input"]',
    )?.value;
    expect(link).toBeTruthy();

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    press('ArrowLeft');

    expect(challengeActions(root)).toHaveLength(1);
    expect(challengeActions(root)[0]).toBe(action);
    expect(
      action?.querySelector<HTMLInputElement>(
        '[data-testid="challenge-link-input"]',
      )?.value,
    ).toBe(link);
  });

  it('removes the old challenge action on restart and links the next round instead', async () => {
    const root = await mount(STUCK_BOARD);
    finishStuckRun(root);
    const firstAction = challengeActions(root)[0];
    const firstLink = firstAction?.querySelector<HTMLInputElement>(
      '[data-testid="challenge-link-input"]',
    )?.value;
    expect(firstLink).toBeTruthy();

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    const restart = root.querySelector<HTMLButtonElement>(
      '[data-testid="restart-button"]',
    );
    if (!restart) {
      throw new Error('Expected the restart button');
    }
    restart.click();

    expect(challengeActions(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);
    expect(firstAction?.isConnected).toBe(false);

    finishStuckRun(root, { best: 4, newRecord: false });

    expect(challengeActions(root)).toHaveLength(1);
    const decoded = decodeSettlementAction(root);
    expect(decoded.card.timeLabel).toBe('2026-12-04 09:30');
    const secondLink = challengeActions(root)[0]?.querySelector<HTMLInputElement>(
      '[data-testid="challenge-link-input"]',
    )?.value;
    expect(secondLink).not.toBe(firstLink);
  });
});

describe('2048 restart seed', () => {
  it('links the restarted run with its own seed and opens that same board', async () => {
    const root = await mountHash(
      `#/games/2048?debug=1&seed=${CYCLE_START_SEED}`,
    );
    expect(debugState().seed).toBe(CYCLE_START_SEED);
    playSeededRunToGameOver(root);
    const first = decodeSettlementAction(root);
    expect(first.seed).toBe(CYCLE_START_SEED);

    vi.spyOn(Math, 'random').mockReturnValue(randomForSeed(CYCLE_RESTART_SEED));
    restartButton(root).click();

    expect(debugState().seed).toBe(CYCLE_RESTART_SEED);
    expect(debugState().seed).not.toBe(first.seed);
    // The restarted run has no debug board injected, so its opening board is
    // exactly what a fresh engine built from the new seed draws. This is what
    // a friend following the settlement link will see.
    expect(debugState().board).toEqual(
      new Game2048Engine({ rng: createSeededRng(CYCLE_RESTART_SEED) }).board,
    );
    expect(challengeActions(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);

    playSeededRunToGameOver(root);

    expect(challengeActions(root)).toHaveLength(1);
    const second = decodeSettlementAction(root);
    expect(second.seed).toBe(CYCLE_RESTART_SEED);
    expect(second.seed).not.toBe(first.seed);
  });

  it('draws a new seed when a challenge round is naturally restarted', async () => {
    const start: GameStart = {
      seed: CYCLE_START_SEED,
      config: { difficulty: 'normal' },
    };
    const root = await mountHash(
      '#/games/2048?debug=1',
      new MemoryStore(),
      start,
    );
    playSeededRunToGameOver(root);
    expect(decodeSettlementAction(root).seed).toBe(start.seed);

    vi.spyOn(Math, 'random').mockReturnValue(randomForSeed(CYCLE_RESTART_SEED));
    restartButton(root).click();

    expect(debugState().seed).toBe(CYCLE_RESTART_SEED);
    expect(debugState().seed).not.toBe(start.seed);

    playSeededRunToGameOver(root);
    expect(decodeSettlementAction(root).seed).toBe(CYCLE_RESTART_SEED);
  });

  it('draws a fresh seed on every restart', async () => {
    const root = await mountHash(
      `#/games/2048?debug=1&seed=${CYCLE_START_SEED}`,
    );
    press('ArrowLeft');
    const seeds = [debugState().seed];
    const targets = [CYCLE_RESTART_SEED, 42, 777];
    const random = vi.spyOn(Math, 'random');
    for (const target of targets) {
      random.mockReturnValueOnce(randomForSeed(target));
    }

    for (const target of targets) {
      restartButton(root).click();
      expect(debugState().seed).toBe(target);
      expect(seeds).not.toContain(target);
      seeds.push(target);
    }
    expect(new Set(seeds).size).toBe(seeds.length);
  });
});

describe('2048 Canvas 2D wiring', () => {
  it('mounts the runtime on the board element and attaches the scene', async () => {
    const root = await mount(COLOR_BOARD);
    const config = viewHarness.configs[0];
    const scene = viewHarness.scenes[0];
    const runtime = viewHarness.runtimes[0];
    if (!config || !scene || !runtime) {
      throw new Error('Expected the 2048 view to create a runtime and scene');
    }

    expect(config.parent).toBe(root.querySelector('[data-testid="2048-board"]'));
    expect(config.ariaLabel).toBe('2048 棋盘');
    expect(scene.attach).toHaveBeenCalledTimes(1);
    expect(scene.attach).toHaveBeenCalledWith(runtime);
    expect(scene.resize).toHaveBeenCalledWith({ width: 480, height: 480 });
    expect(scene.notifyReady).toHaveBeenCalledTimes(1);
    expect(scene.render).toHaveBeenCalled();
    expect(viewHarness.rendered.at(-1)).toMatchObject({ status: 'playing' });
  });

  it('forwards update, resize, input and ready callbacks to the scene', async () => {
    await mount(COLOR_BOARD);
    const config = viewHarness.configs[0];
    const scene = viewHarness.scenes[0];
    if (!config || !scene) {
      throw new Error('Expected the 2048 view to create a runtime and scene');
    }

    config.onUpdate?.(123, 16);
    expect(scene.update).toHaveBeenCalledWith(123, 16);

    config.onResize?.({ width: 320, height: 200 });
    expect(scene.resize).toHaveBeenLastCalledWith({ width: 320, height: 200 });

    const keyDown = new KeyboardEvent('keydown', { code: 'ArrowLeft' });
    config.onKeyDown?.(keyDown);
    expect(scene.keyDown).toHaveBeenCalledWith(keyDown);
    const keyUp = new KeyboardEvent('keyup', { code: 'ArrowLeft' });
    config.onKeyUp?.(keyUp);
    expect(scene.keyUp).toHaveBeenCalledWith(keyUp);

    const point: Canvas2DPoint = { x: 12, y: 34 };
    const pointers = [
      new PointerEvent('pointerdown'),
      new PointerEvent('pointermove'),
      new PointerEvent('pointerup'),
      new PointerEvent('pointerleave'),
    ] as const;
    config.onPointerDown?.(point, pointers[0]);
    config.onPointerMove?.(point, pointers[1]);
    config.onPointerUp?.(point, pointers[2]);
    config.onPointerLeave?.(point, pointers[3]);
    expect(scene.pointerDown).toHaveBeenCalledWith(point, pointers[0]);
    expect(scene.pointerMove).toHaveBeenCalledWith(point, pointers[1]);
    expect(scene.pointerUp).toHaveBeenCalledWith(point, pointers[2]);
    expect(scene.pointerLeave).toHaveBeenCalledWith(point, pointers[3]);

    const readyCalls = scene.notifyReady.mock.calls.length;
    config.onReady?.();
    expect(scene.notifyReady).toHaveBeenCalledTimes(readyCalls + 1);
  });

  it('pauses and resumes with page visibility and tears both objects down', async () => {
    await mount(COLOR_BOARD);
    const scene = viewHarness.scenes[0];
    const runtime = viewHarness.runtimes[0];
    if (!scene || !runtime) {
      throw new Error('Expected the 2048 view to create a runtime and scene');
    }
    const hidden = vi.spyOn(document, 'hidden', 'get');
    hidden.mockReturnValue(false);

    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(runtime.pause).toHaveBeenCalledTimes(1);
    expect(runtime.resume).not.toHaveBeenCalled();

    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(runtime.resume).toHaveBeenCalledTimes(1);

    if (!mounted) {
      throw new Error('Expected the 2048 view to be mounted');
    }
    mounted.handle.destroy();
    expect(scene.destroy).toHaveBeenCalledTimes(1);
    expect(runtime.destroy).toHaveBeenCalledTimes(1);

    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(runtime.pause).toHaveBeenCalledTimes(1);
  });

  it('ignores the removed renderer query parameter', async () => {
    const root = await mountHash(`${gameHash(COLOR_BOARD)}&renderer=canvas`);

    expect(textOf(root, 'overlay-title')).toBe('合并出 2048');
    expect(viewHarness.configs[0]).toBeDefined();
    expect(viewHarness.configs[0]).not.toHaveProperty('renderer');
  });
});

describe('2048 difficulty selector', () => {
  const DIFFICULTY_KEY = 'playground:v1:2048.difficulty';

  function difficultyButton(
    root: HTMLElement,
    tier: 'easy' | 'normal' | 'hard',
  ): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>(
      `[data-testid="difficulty-selector"] button[data-difficulty="${tier}"]`,
    );
    if (!button) {
      throw new Error(`Expected the ${tier} difficulty button`);
    }
    return button;
  }

  function pressedTiers(root: HTMLElement): string[] {
    return Array.from(
      root.querySelectorAll<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty]',
      ),
    )
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.dataset.difficulty ?? '');
  }

  function tileCount(): number {
    return debugState().board.flat().filter((value) => value !== null).length;
  }

  it('renders the selector root with three labelled native buttons and one pressed tier', async () => {
    const root = await mount(COLOR_BOARD);

    const selector = root.querySelector<HTMLElement>(
      '[data-testid="difficulty-selector"]',
    );
    expect(selector).not.toBeNull();
    const buttons = Array.from(
      selector?.querySelectorAll<HTMLButtonElement>('button[data-difficulty]') ?? [],
    );
    expect(buttons.map((button) => button.dataset.difficulty)).toEqual([
      'easy',
      'normal',
      'hard',
    ]);
    expect(buttons.map((button) => button.textContent?.trim())).toEqual([
      '简单',
      '普通',
      '困难',
    ]);
    for (const button of buttons) {
      expect(button.tagName).toBe('BUTTON');
      expect(button.type).toBe('button');
      expect(button.disabled).toBe(false);
      expect(button.tabIndex).toBe(0);
    }
    expect(pressedTiers(root)).toEqual(['normal']);
  });

  it('switches tiers with native Enter and Space button activation', async () => {
    const root = await mount(COLOR_BOARD);

    const hard = difficultyButton(root, 'hard');
    hard.focus();
    const enter = pressButtonKey(hard, 'Enter');
    expect(enter.defaultPrevented).toBe(false);
    expect(pressedTiers(root)).toEqual(['hard']);
    expect(mounted?.store.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(textOf(root, 'status')).toBe('准备开始');

    const easy = difficultyButton(root, 'easy');
    easy.focus();
    const space = pressButtonKey(easy, 'Space');
    expect(space.defaultPrevented).toBe(false);
    expect(pressedTiers(root)).toEqual(['easy']);
    expect(mounted?.store.getItem(DIFFICULTY_KEY)).toBe('easy');
    expect(textOf(root, 'status')).toBe('准备开始');
  });

  it('persists a click and restarts a started round with score zero and the initial board', async () => {
    const root = await mount(MERGE_BOARD);

    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(Number(textOf(root, 'score'))).toBeGreaterThan(0);

    difficultyButton(root, 'hard').click();

    expect(mounted?.store.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(pressedTiers(root)).toEqual(['hard']);
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(tileCount()).toBe(8);
  });

  it('switches tier on the ready screen without starting and uses the new starting tile count', async () => {
    const root = await mountHash(`#/games/2048?debug=1&seed=${DEBUG_SEED}`);
    expect(textOf(root, 'status')).toBe('准备开始');
    expect(tileCount()).toBe(2);

    difficultyButton(root, 'hard').click();

    expect(mounted?.store.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(pressedTiers(root)).toEqual(['hard']);
    expect(textOf(root, 'status')).toBe('准备开始');
    expect(textOf(root, 'score')).toBe('0');
    expect(tileCount()).toBe(3);
  });

  it('restores the stored tier on a fresh mount and falls back to normal for invalid or missing values', async () => {
    const hash = `#/games/2048?debug=1&seed=${DEBUG_SEED}`;
    const store = new MemoryStore();
    let root = await mountHash(hash, store);

    difficultyButton(root, 'hard').click();
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(tileCount()).toBe(3);

    closeMounted();
    root = await mountHash(hash, store);
    expect(pressedTiers(root)).toEqual(['hard']);
    expect(tileCount()).toBe(3);

    closeMounted();
    const invalid = new MemoryStore();
    invalid.setItem(DIFFICULTY_KEY, 'insane');
    root = await mountHash(hash, invalid);
    expect(pressedTiers(root)).toEqual(['normal']);
    expect(tileCount()).toBe(2);

    closeMounted();
    root = await mountHash(hash, new MemoryStore());
    expect(pressedTiers(root)).toEqual(['normal']);
    expect(tileCount()).toBe(2);
  });

  it('uses start.config.difficulty over the local preference without writing it on enter, restart or finish', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'hard' },
    };
    const root = await mountHash('#/games/2048?debug=1', store, start);

    expect(pressedTiers(root)).toEqual(['hard']);
    expect(tileCount()).toBe(3);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');

    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('进行中');
    restartButton(root).click();
    expect(pressedTiers(root)).toEqual(['hard']);
    expect(tileCount()).toBe(3);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');

    closeMounted();
    const finished = await mount(STUCK_BOARD, store, start);
    finishStuckRun(finished);
    expect(decodeSettlementAction(finished).config).toEqual({ difficulty: 'hard' });
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
  });

  it('writes an explicit tier switch inside a challenge round, restarts at the new tier and links it', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    const start: GameStart = {
      seed: Number(DEBUG_SEED),
      config: { difficulty: 'hard' },
    };
    const root = await mountHash(
      `#/games/2048?debug=1&seed=${DEBUG_SEED}`,
      store,
      start,
    );
    expect(pressedTiers(root)).toEqual(['hard']);
    expect(tileCount()).toBe(3);

    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('进行中');
    difficultyButton(root, 'normal').click();
    expect(pressedTiers(root)).toEqual(['normal']);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'score')).toBe('0');
    expect(tileCount()).toBe(2);

    restartButton(root).click();
    expect(pressedTiers(root)).toEqual(['normal']);
    expect(tileCount()).toBe(2);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');

    closeMounted();
    const linkedStore = new MemoryStore();
    linkedStore.setItem(DIFFICULTY_KEY, 'easy');
    const linked = await mount(STUCK_BOARD, linkedStore, start);
    difficultyButton(linked, 'normal').click();
    expect(linkedStore.getItem(DIFFICULTY_KEY)).toBe('normal');
    finishStuckRun(linked);
    expect(decodeSettlementAction(linked).config).toEqual({ difficulty: 'normal' });
  });

  it('opens a daily round at normal without writing the saved preference and remembers an explicit switch', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'hard');
    const daily: GameStart = {
      seed: 12_345,
      config: { difficulty: 'normal' },
      daily: '1970-01-03',
    };
    const root = await mount(STUCK_BOARD, store, daily);
    expect(pressedTiers(root)).toEqual(['normal']);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');

    finishStuckRun(root);
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'normal' });
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');

    closeMounted();
    const switched = await mount(STUCK_BOARD, store, daily);
    difficultyButton(switched, 'easy').click();
    expect(pressedTiers(switched)).toEqual(['easy']);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
    finishStuckRun(switched);
    expect(decodeSettlementAction(switched).config).toEqual({ difficulty: 'easy' });
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
  });

  it('encodes the current tier in the settlement challenge link', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    const start: GameStart = {
      seed: Number(DEBUG_SEED),
      config: { difficulty: 'hard' },
    };
    const root = await mount(STUCK_BOARD, store, start);

    finishStuckRun(root);

    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'hard' });
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
  });

  it('encodes a tier switched during an ordinary round in its challenge link', async () => {
    const root = await mount(STUCK_BOARD);

    difficultyButton(root, 'hard').click();
    finishStuckRun(root);

    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'hard' });
  });
});

describe('2048 keyboard contract', () => {
  /** Tiles away from every edge, so each direction produces a real move. */
  const SPREAD_BOARD = '.,.,.,./.,2,.,./.,.,.,4/.,.,2,.';
  const NON_INTERACTIVE_KEYS = [
    { code: 'Enter', key: 'Enter', target: 'body' },
    { code: 'Space', key: ' ', target: 'window' },
  ] as const;

  function blurActiveElement(): void {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  function gameStatus(root: HTMLElement): string | undefined {
    return root.querySelector<HTMLElement>('[data-testid="2048-game"]')
      ?.dataset.status;
  }

  /** Dispatch a key event on a non-interactive target (body or window). */
  function dispatchNonInteractiveKey(
    target: 'body' | 'window',
    code: string,
    key: string,
  ): KeyboardEvent {
    return keydownOn(target === 'body' ? document.body : window, code, key);
  }

  function difficultyButton(
    root: HTMLElement,
    tier: 'easy' | 'normal' | 'hard',
  ): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>(
      `[data-testid="difficulty-selector"] button[data-difficulty="${tier}"]`,
    );
    if (!button) {
      throw new Error(`Expected the ${tier} difficulty button`);
    }
    return button;
  }

  it('renders every operation-panel keycap from the shared 2048 contract', async () => {
    const root = await mount(COLOR_BOARD);
    const panel = root.querySelector<HTMLElement>(
      '.game-2048-panel .control-list',
    );
    if (!panel) {
      throw new Error('Expected the 2048 control list');
    }
    const keycaps = [...panel.querySelectorAll('kbd')].map((key) => ({
      code: key.getAttribute('data-code'),
      keycap: key.textContent?.trim() ?? '',
    }));
    // Every shared keycap appears exactly once with its source code, so a
    // wrong code→label pairing cannot pass even if the labels are a multiset.
    const expectedKeycaps = keyboardKeycapsFor('2048')
      .map((entry) => ({ code: entry.code, keycap: entry.keycap }))
      .sort((left, right) => left.code.localeCompare(right.code));
    expect(
      [...keycaps].sort((left, right) =>
        (left.code ?? '').localeCompare(right.code ?? ''),
      ),
    ).toEqual(expectedKeycaps);
    const rows = [...panel.children].map((row) => ({
      keys: [...row.querySelectorAll('kbd')].map(
        (key) => key.textContent?.trim() ?? '',
      ),
      action: row.querySelector('dd')?.textContent?.trim() ?? '',
    }));
    // The direction row keeps the established W A S D display order while
    // every label still resolves from the shared contract.
    expect(rows).toEqual([
      {
        keys: ['↑', '↓', '←', '→', 'W', 'A', 'S', 'D'],
        action: '滑动并合并',
      },
      { keys: [], action: '在棋盘上滑动' },
      { keys: ['空格', 'Enter'], action: '开始 / 继续' },
      { keys: ['P', 'Esc'], action: '暂停 / 继续' },
      { keys: ['R'], action: '开始 / 重新开始' },
    ]);
    const text = panel.textContent ?? '';
    for (const action of ['开始 / 继续', '暂停 / 继续', '开始 / 重新开始']) {
      expect(text).toContain(action);
    }

    const viewSource = readFileSync(
      join(process.cwd(), 'src', 'games', '2048', 'view.ts'),
      'utf8',
    );
    expect(viewSource).toContain('keyboardKeycapFor(');
    expect(viewSource).toContain("keyboardKeycapsFor('2048')");
    expect(viewSource).toContain('data-code=');
    for (const [code, keycap] of [
      ['ArrowUp', '↑'],
      ['ArrowDown', '↓'],
      ['ArrowLeft', '←'],
      ['ArrowRight', '→'],
      ['KeyW', 'W'],
      ['KeyA', 'A'],
      ['KeyS', 'S'],
      ['KeyD', 'D'],
      ['KeyR', 'R'],
    ] as const) {
      expect(viewSource, code).not.toContain(`<kbd>${keycap}</kbd>`);
    }
    for (const action of ['开始 / 继续', '暂停 / 继续', '开始 / 重新开始']) {
      expect(viewSource).not.toContain(action);
    }
  });

  it.each(NON_INTERACTIVE_KEYS)(
    'starts a READY round with non-interactive $code on $target',
    async ({ code, key, target }) => {
      const root = await mount(MERGE_BOARD);
      const ready = overlays(root);
      expect(ready.primary.textContent?.trim()).toBe('开始游戏');
      expect(document.activeElement).toBe(ready.primary);
      blurActiveElement();
      expect(document.activeElement).toBe(document.body);

      const start = dispatchNonInteractiveKey(target, code, key);
      expect(start.defaultPrevented).toBe(true);
      expect(textOf(root, 'status')).toBe('进行中');
      expect(textOf(root, 'announcer')).toBe(
        announcerMessageFor('2048', 'start'),
      );
      expect(ready.overlay.hidden).toBe(true);

      // The started round accepts direction input and produces a board result.
      const opened = debugState().board;
      press('ArrowLeft');
      expect(textOf(root, 'status')).toBe('进行中');
      expect(debugState().board).not.toEqual(opened);
      expect(Number(textOf(root, 'score'))).toBeGreaterThan(0);
    },
  );

  it.each(NON_INTERACTIVE_KEYS)(
    'resumes a paused round with non-interactive $code on $target',
    async ({ code, key, target }) => {
      const root = await mount(MERGE_BOARD);
      press('ArrowLeft');
      expect(textOf(root, 'status')).toBe('进行中');
      expect(Number(textOf(root, 'score'))).toBeGreaterThan(0);
      const pausedBoard = debugState().board;
      const pausedScore = debugState().score;

      const pause = keydownOn(document.body, 'KeyP', 'p');
      expect(pause.defaultPrevented).toBe(true);
      expect(textOf(root, 'status')).toBe('已暂停');
      expect(textOf(root, 'announcer')).toBe(
        announcerMessageFor('2048', 'pause'),
      );
      press('ArrowDown');
      expect(debugState().board).toEqual(pausedBoard);
      expect(debugState().score).toBe(pausedScore);

      blurActiveElement();
      const resume = dispatchNonInteractiveKey(target, code, key);
      expect(resume.defaultPrevented).toBe(true);
      expect(textOf(root, 'status')).toBe('进行中');
      expect(textOf(root, 'announcer')).toBe(
        announcerMessageFor('2048', 'resume'),
      );

      // Direction input is effective again and changes the board.
      press('ArrowDown');
      expect(debugState().board).not.toEqual(pausedBoard);
      expect(textOf(root, 'status')).toBe('进行中');
    },
  );

  it('leaves Space / Enter native when focus owns an interactive control', async () => {
    const root = await mount(MERGE_BOARD);
    const backLink = root.querySelector<HTMLAnchorElement>('a[href]');
    if (!backLink) {
      throw new Error('Expected the back link');
    }
    const roleButton = document.createElement('div');
    roleButton.setAttribute('role', 'button');
    roleButton.tabIndex = 0;
    root.append(roleButton);
    try {
      for (const control of [backLink, roleButton]) {
        for (const { code, key } of NON_INTERACTIVE_KEYS) {
          control.focus();
          expect(document.activeElement).toBe(control);
          // Dispatch at window so only the focused interactive element tells
          // the view to preserve native activation, not the event target.
          const event = keydownOn(window, code, key);
          expect(event.defaultPrevented, `${control.tagName}:${code}`).toBe(false);
          expect(textOf(root, 'status')).toBe('准备开始');
          expect(overlays(root).overlay.hidden).toBe(false);
        }
      }
    } finally {
      roleButton.remove();
    }
  });

  it.each([
    [' ', 'Space'],
    ['Spacebar', 'Space'],
  ] as const)(
    'maps a code-less legacy %j key to Space',
    async (key, expectedCode) => {
      const root = await mount(SPREAD_BOARD);
      blurActiveElement();
      const start = keydownOn(window, '', key);
      expect(start.defaultPrevented, expectedCode).toBe(true);
      expect(textOf(root, 'status')).toBe('进行中');
      expect(textOf(root, 'announcer')).toBe(
        announcerMessageFor('2048', 'start'),
      );

      const pause = keydownOn(window, '', 'p');
      expect(pause.defaultPrevented).toBe(true);
      expect(textOf(root, 'status')).toBe('已暂停');
      const resume = dispatchNonInteractiveKey('body', '', key);
      expect(resume.defaultPrevented).toBe(true);
      expect(textOf(root, 'status')).toBe('进行中');
      expect(textOf(root, 'announcer')).toBe(
        announcerMessageFor('2048', 'resume'),
      );
    },
  );

  it('maps a code-less legacy Enter key to start and Escape to pause', async () => {
    const root = await mount(SPREAD_BOARD);
    blurActiveElement();
    const start = dispatchNonInteractiveKey('body', '', 'Enter');
    expect(start.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'start'),
    );

    const pause = keydownOn(window, '', 'Escape');
    expect(pause.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('已暂停');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'pause'),
    );
  });

  it('maps a code-less legacy arrow key to a direction move', async () => {
    const root = await mount(SPREAD_BOARD);
    const before = debugState().board;
    blurActiveElement();
    const event = keydownOn(window, '', 'ArrowLeft');
    expect(event.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'start'),
    );
    expect(debugState().board).not.toEqual(before);
  });

  it.each([
    ['w', 'KeyW'],
    ['a', 'KeyA'],
    ['s', 'KeyS'],
    ['d', 'KeyD'],
  ] as const)(
    'maps a code-less legacy %j key to %s direction move',
    async (key, expectedCode) => {
      const root = await mount(SPREAD_BOARD);
      const before = debugState().board;
      blurActiveElement();
      const event = keydownOn(window, '', key);
      expect(event.defaultPrevented, expectedCode).toBe(true);
      expect(textOf(root, 'status')).toBe('进行中');
      expect(textOf(root, 'announcer')).toBe(
        announcerMessageFor('2048', 'start'),
      );
      expect(debugState().board).not.toEqual(before);
    },
  );

  it('maps code-less legacy R and P keys to restart and pause', async () => {
    const root = await mount(MERGE_BOARD);
    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(Number(textOf(root, 'score'))).toBeGreaterThan(0);
    const startedBoard = debugState().board;

    const pause = keydownOn(window, '', 'p');
    expect(pause.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('已暂停');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'pause'),
    );
    press('ArrowLeft');
    expect(debugState().board).toEqual(startedBoard);

    const resume = keydownOn(window, '', 'P');
    expect(resume.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'resume'),
    );

    const restart = keydownOn(window, '', 'r');
    expect(restart.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'restart'),
    );
    expect(overlays(root).overlay.hidden).toBe(true);
  });

  it('maps legacy keydown events whose code property is undefined', async () => {
    const root = await mount(SPREAD_BOARD);
    blurActiveElement();

    // Space still starts a READY round; Escape pauses; Enter resumes.
    const start = legacyKeydownOn(window, ' ');
    expect(start.code).toBeUndefined();
    expect(start.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'start'),
    );
    const paused = legacyKeydownOn(window, 'Escape');
    expect(paused.code).toBeUndefined();
    expect(paused.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('已暂停');
    const resumed = legacyKeydownOn(window, 'Enter');
    expect(resumed.code).toBeUndefined();
    expect(resumed.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('进行中');

    // Letters and arrows still map to their contract codes and move tiles.
    const beforeLetter = debugState().board;
    const letter = legacyKeydownOn(window, 'w');
    expect(letter.code).toBeUndefined();
    expect(letter.defaultPrevented).toBe(true);
    expect(debugState().board).not.toEqual(beforeLetter);
    const beforeArrow = debugState().board;
    const arrow = legacyKeydownOn(window, 'ArrowLeft');
    expect(arrow.code).toBeUndefined();
    expect(arrow.defaultPrevented).toBe(true);
    expect(debugState().board).not.toEqual(beforeArrow);

    // P/R shortcuts and Space resume work without a code property too.
    const pause = legacyKeydownOn(window, 'p');
    expect(pause.code).toBeUndefined();
    expect(pause.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('已暂停');
    const spaceResume = legacyKeydownOn(window, ' ');
    expect(spaceResume.code).toBeUndefined();
    expect(spaceResume.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('进行中');
    const restart = legacyKeydownOn(window, 'r');
    expect(restart.code).toBeUndefined();
    expect(restart.defaultPrevented).toBe(true);
    expect(textOf(root, 'score')).toBe('0');
  });

  it('clears pause when R restarts the round so direction keys work again', async () => {
    const root = await mount(MERGE_BOARD);
    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(Number(textOf(root, 'score'))).toBeGreaterThan(0);

    const pause = keydownOn(window, 'KeyP', 'p');
    expect(pause.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('已暂停');
    const pausedBoard = debugState().board;
    press('ArrowDown');
    expect(debugState().board).toEqual(pausedBoard);
    expect(textOf(root, 'status')).toBe('已暂停');

    const restart = keydownOn(window, 'KeyR', 'r');
    expect(restart.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'restart'),
    );
    expect(overlays(root).overlay.hidden).toBe(true);

    const restartedBoard = debugState().board;
    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(debugState().board).not.toEqual(restartedBoard);
    expect(Number(textOf(root, 'score'))).toBeGreaterThan(0);
  });

  it('clears pause when switching difficulty mid-round so direction keys work again', async () => {
    const root = await mount(MERGE_BOARD);
    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('进行中');

    const pause = keydownOn(window, 'KeyP', 'p');
    expect(pause.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('已暂停');
    const pausedBoard = debugState().board;
    press('ArrowDown');
    expect(debugState().board).toEqual(pausedBoard);
    expect(textOf(root, 'status')).toBe('已暂停');

    const hard = difficultyButton(root, 'hard');
    hard.click();
    expect(hard.getAttribute('aria-pressed')).toBe('true');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'announcer')).toBe('难度已切换，游戏重新开始');
    expect(overlays(root).overlay.hidden).toBe(true);

    const switchedBoard = debugState().board;
    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(debugState().board).not.toEqual(switchedBoard);
    expect(Number(textOf(root, 'score'))).toBeGreaterThan(0);
  });

  it('does not pause from READY or after the round settles', async () => {
    const root = await mount(STUCK_BOARD);
    expect(textOf(root, 'status')).toBe('准备开始');
    const readyPause = keydownOn(window, 'KeyP', 'p');
    expect(readyPause.defaultPrevented).toBe(false);
    expect(textOf(root, 'status')).toBe('准备开始');
    expect(textOf(root, 'announcer')).toBe('');

    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('已结束');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'end'),
    );

    const settledPause = keydownOn(window, 'KeyP', 'p');
    expect(settledPause.defaultPrevented).toBe(false);
    expect(textOf(root, 'status')).toBe('已结束');
  });

  it('walks the full keyboard loop from ready through settlement and restart', async () => {
    const root = await mount(STUCK_BOARD);
    const ready = overlays(root);
    expect(ready.primary.textContent?.trim()).toBe('开始游戏');
    // READY focuses the primary action so keyboard users can start at once.
    expect(document.activeElement).toBe(ready.primary);

    // Enter on the focused native button starts without being swallowed by a
    // game shortcut; the keydown stays unprevented and the click runs once.
    const start = pressButtonKey(ready.primary, 'Enter');
    expect(start.defaultPrevented).toBe(false);
    expect(textOf(root, 'status')).toBe('进行中');
    expect(gameStatus(root)).toBe('playing');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'start'),
    );
    expect(overlays(root).overlay.hidden).toBe(true);

    // P pauses; direction keys are ignored while paused.
    const beforePause = debugState().board;
    const pause = keydownOn(window, 'KeyP', 'p');
    expect(pause.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('已暂停');
    expect(gameStatus(root)).toBe('paused');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'pause'),
    );
    press('ArrowLeft');
    expect(debugState().board).toEqual(beforePause);
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'status')).toBe('已暂停');

    // Space continues the paused round without discarding it.
    const resume = keydownOn(window, 'Space', ' ');
    expect(resume.defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('进行中');
    expect(gameStatus(root)).toBe('playing');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'resume'),
    );

    // A valid direction move settles the pinned stuck board.
    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('已结束');
    expect(gameStatus(root)).toBe('gameover');
    expect(textOf(root, 'announcer')).toBe(announcerMessageFor('2048', 'end'));

    // Focus lands on the visible settlement primary action and stays on a
    // visible control as the keyboard user reaches the settlement actions.
    const settled = overlays(root);
    expect(settled.overlay.hidden).toBe(false);
    expect(settled.primary.textContent?.trim()).toBe('再来一局');
    expect(document.activeElement).toBe(settled.primary);
    expect(document.activeElement?.closest('[hidden]')).toBeNull();

    const save = saveButtons(root)[0];
    if (!save) {
      throw new Error('Expected the settlement save button');
    }
    save.focus();
    expect(document.activeElement).toBe(save);
    expect(save.closest('[hidden]')).toBeNull();
    const activateSave = pressButtonKey(save, 'Enter');
    expect(activateSave.defaultPrevented).toBe(false);
    await vi.waitFor(() =>
      expect(textOf(root, 'announcer')).toBe('战报已保存'),
    );
    expect(renderer.cards).toHaveLength(1);

    // The settlement primary action is still focused in the Tab order; its
    // native activation restarts the round.
    settled.primary.focus();
    const restart = pressButtonKey(settled.primary, 'Enter');
    expect(restart.defaultPrevented).toBe(false);
    expect(textOf(root, 'status')).toBe('进行中');
    expect(gameStatus(root)).toBe('playing');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'restart'),
    );
    expect(overlays(root).overlay.hidden).toBe(true);
    // Restarting blurs the now-hidden overlay action instead of leaving
    // keyboard focus on an invisible control.
    expect(document.activeElement).toBe(document.body);
  });

  it('keeps a valid move, pause, continue and R restart reachable from the keyboard', async () => {
    const root = await mount(MERGE_BOARD);
    expect(document.activeElement).toBe(overlays(root).primary);

    // Direction keys still act while the READY primary button owns focus.
    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(gameStatus(root)).toBe('playing');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'start'),
    );
    expect(Number(textOf(root, 'score'))).toBeGreaterThan(0);

    expect(keydownOn(window, 'Escape', 'Escape').defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('已暂停');
    expect(gameStatus(root)).toBe('paused');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'pause'),
    );
    const pausedBoard = debugState().board;
    const pausedScore = debugState().score;
    press('ArrowDown');
    expect(debugState().board).toEqual(pausedBoard);
    expect(debugState().score).toBe(pausedScore);
    expect(textOf(root, 'status')).toBe('已暂停');

    expect(keydownOn(window, 'KeyP', 'p').defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('进行中');
    expect(gameStatus(root)).toBe('playing');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'resume'),
    );
    press('ArrowDown');
    expect(debugState().board).not.toEqual(pausedBoard);
    expect(debugState().score).toBeGreaterThanOrEqual(pausedScore);

    expect(keydownOn(window, 'KeyR', 'r').defaultPrevented).toBe(true);
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'restart'),
    );
    expect(overlays(root).overlay.hidden).toBe(true);
  });

  it('focuses both resume buttons and preserves native Space / Enter activation', async () => {
    const store = new MemoryStore();
    const first = await mount(MERGE_BOARD, store);
    expect(document.activeElement).toBe(overlays(first).primary);
    press('ArrowRight');
    expect(textOf(first, 'status')).toBe('进行中');
    closeMounted();

    const resumed = await mount(MERGE_BOARD, store);
    const { primary, actions, overlay } = overlays(resumed);
    expect(primary.dataset.testid).toBe('run-resume');
    expect(primary.textContent?.trim()).toBe('继续上一局');
    const discard = actions.querySelector<HTMLButtonElement>(
      '[data-testid="run-discard"]',
    );
    if (!discard) {
      throw new Error('Expected the resume discard button');
    }
    expect(discard.hidden).toBe(false);
    expect(document.activeElement).toBe(primary);

    discard.focus();
    expect(document.activeElement).toBe(discard);
    const space = pressButtonKey(discard, 'Space');
    expect(space.defaultPrevented).toBe(false);
    expect(textOf(resumed, 'status')).toBe('进行中');
    expect(textOf(resumed, 'score')).toBe('0');
    expect(overlay.hidden).toBe(true);
    expect(document.activeElement).toBe(document.body);
  });

  it('resumes the saved round through its focused primary button', async () => {
    const store = new MemoryStore();
    await mount(MERGE_BOARD, store);
    press('ArrowRight');
    closeMounted();

    const resumed = await mount(MERGE_BOARD, store);
    const { primary, overlay } = overlays(resumed);
    expect(primary.dataset.testid).toBe('run-resume');
    expect(primary.textContent?.trim()).toBe('继续上一局');
    expect(document.activeElement).toBe(primary);

    const enter = pressButtonKey(primary, 'Enter');
    expect(enter.defaultPrevented).toBe(false);
    expect(textOf(resumed, 'status')).toBe('进行中');
    expect(textOf(resumed, 'announcer')).toBe(
      announcerMessageFor('2048', 'resume'),
    );
    expect(overlay.hidden).toBe(true);
    expect(document.activeElement).toBe(document.body);
  });
});

describe('2048 per-difficulty best scores', () => {
  const DIFFICULTY_KEY = 'playground:v1:2048.difficulty';
  const TIERS = ['easy', 'normal', 'hard'] as const;
  type Tier = (typeof TIERS)[number];

  function difficultyButton(root: HTMLElement, tier: Tier): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>(
      `[data-testid="difficulty-selector"] button[data-difficulty="${tier}"]`,
    );
    if (!button) {
      throw new Error(`Expected the ${tier} difficulty button`);
    }
    return button;
  }

  function pressedTiers(root: HTMLElement): string[] {
    return Array.from(
      root.querySelectorAll<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty]',
      ),
    )
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.dataset.difficulty ?? '');
  }

  it('reads each tier independently and shows the legacy normal score only for normal', async () => {
    const store = new MemoryStore();
    store.setItem(BEST_KEY, '120');
    store.setItem(BEST_TIER_KEYS.normal, '80');
    store.setItem(BEST_TIER_KEYS.easy, '11');
    store.setItem(BEST_TIER_KEYS.hard, '33');

    store.setItem(DIFFICULTY_KEY, 'normal');
    let root = await mount(STUCK_BOARD, store);
    expect(textOf(root, 'best')).toBe('120');
    closeMounted();

    store.setItem(DIFFICULTY_KEY, 'easy');
    root = await mount(STUCK_BOARD, store);
    expect(textOf(root, 'best')).toBe('11');
    closeMounted();

    store.setItem(DIFFICULTY_KEY, 'hard');
    root = await mount(STUCK_BOARD, store);
    expect(textOf(root, 'best')).toBe('33');
  });

  it('falls back to the legacy normal score without rewriting it and starts easy and hard at zero', async () => {
    const store = new MemoryStore();
    store.setItem(BEST_KEY, '120');
    store.setItem(DIFFICULTY_KEY, 'normal');

    let root = await mount(STUCK_BOARD, store);
    expect(textOf(root, 'best')).toBe('120');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBeNull();
    finishStuckRun(root, { best: 120, newRecord: false });
    expect(textOf(root, 'best')).toBe('120');
    expect(store.getItem(BEST_KEY)).toBe('120');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBeNull();
    closeMounted();

    store.setItem(DIFFICULTY_KEY, 'easy');
    root = await mount(STUCK_BOARD, store);
    expect(textOf(root, 'best')).toBe('0');
    finishStuckRun(root);
    expect(textOf(root, 'best')).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('4');
    expect(store.getItem(BEST_KEY)).toBe('120');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBeNull();
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBeNull();
    closeMounted();

    store.setItem(DIFFICULTY_KEY, 'hard');
    root = await mount(STUCK_BOARD, store);
    expect(textOf(root, 'best')).toBe('0');
    finishStuckRun(root);
    expect(textOf(root, 'best')).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe('4');
    expect(store.getItem(BEST_KEY)).toBe('120');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBeNull();
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('4');
  });

  it('writes a new normal key above the legacy score while leaving the legacy and other tiers untouched', async () => {
    const store = new MemoryStore();
    store.setItem(BEST_KEY, '3');
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.sets.length = 0;
    const root = await mount(STUCK_BOARD, store);

    expect(textOf(root, 'best')).toBe('3');
    finishStuckRun(root);

    expect(textOf(root, 'best')).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('4');
    expect(store.getItem(BEST_KEY)).toBe('3');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBeNull();
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBeNull();
    expect(store.sets.filter((key) => key.includes('.best.'))).toEqual([
      BEST_TIER_KEYS.normal,
    ]);
  });

  it('switches tiers immediately to that tier record and restarts a started round without writing best keys', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.easy, '11');
    store.setItem(BEST_TIER_KEYS.normal, '500');
    store.setItem(BEST_TIER_KEYS.hard, '33');
    store.sets.length = 0;
    const root = await mount(MERGE_BOARD, store);

    expect(textOf(root, 'best')).toBe('500');
    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'score')).toBe('60');
    // 60 is below the stored normal record, so the merge does not write.
    expect(textOf(root, 'best')).toBe('500');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('500');

    difficultyButton(root, 'hard').click();
    expect(pressedTiers(root)).toEqual(['hard']);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(textOf(root, 'best')).toBe('33');
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'status')).toBe('进行中');

    difficultyButton(root, 'easy').click();
    expect(pressedTiers(root)).toEqual(['easy']);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
    expect(textOf(root, 'best')).toBe('11');
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'status')).toBe('进行中');

    difficultyButton(root, 'normal').click();
    expect(pressedTiers(root)).toEqual(['normal']);
    expect(textOf(root, 'best')).toBe('500');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('11');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('500');
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe('33');
    expect(store.getItem(BEST_KEY)).toBeNull();
    expect(store.sets.filter((key) => key.includes('.best.'))).toEqual([]);
  });

  it('switches tiers on the ready screen and displays each tier record without starting', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.easy, '11');
    store.setItem(BEST_TIER_KEYS.normal, '22');
    store.setItem(BEST_TIER_KEYS.hard, '33');
    store.sets.length = 0;
    const root = await mountHash(`#/games/2048?debug=1&seed=${DEBUG_SEED}`, store);

    expect(textOf(root, 'status')).toBe('准备开始');
    expect(textOf(root, 'best')).toBe('22');

    difficultyButton(root, 'easy').click();
    expect(textOf(root, 'status')).toBe('准备开始');
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'best')).toBe('11');

    difficultyButton(root, 'hard').click();
    expect(textOf(root, 'status')).toBe('准备开始');
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'best')).toBe('33');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('11');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('22');
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe('33');
    expect(store.sets.filter((key) => key.includes('.best.'))).toEqual([]);
  });

  it('immediately records a score above the current tier best while the round is in progress', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.easy, '99');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    store.setItem(BEST_TIER_KEYS.hard, '88');
    store.sets.length = 0;
    const root = await mount(MERGE_BOARD, store);

    expect(textOf(root, 'best')).toBe('10');
    press('ArrowLeft');

    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'score')).toBe('60');
    expect(textOf(root, 'best')).toBe('60');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('60');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('99');
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe('88');
    expect(store.getItem(BEST_KEY)).toBeNull();
    expect(store.sets.filter((key) => key.includes('.best.'))).toEqual([
      BEST_TIER_KEYS.normal,
    ]);
  });

  it('keeps the new-record flag when the same score syncs again after this run wrote its own best', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    const root = await mount(MERGE_BOARD, store);

    press('ArrowLeft');
    expect(textOf(root, 'score')).toBe('60');
    expect(textOf(root, 'best')).toBe('60');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('60');

    // A second left press leaves the score at 60 and triggers another sync;
    // the stored record this run just wrote must stay this run's own record.
    store.sets.length = 0;
    press('ArrowLeft');
    expect(textOf(root, 'score')).toBe('60');
    expect(textOf(root, 'best')).toBe('60');
    expect(store.sets).not.toContain(BEST_TIER_KEYS.normal);

    settleAtScore(60);
    expect(textOf(root, 'status')).toBe('已结束');
    expect(textOf(root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(root, 'overlay-score')).toContain('本局 60 分 · 最高 60 分');
  });

  it('follows a higher stored record when another tab raises it after this run wrote its own best', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    store.setItem(BEST_TIER_KEYS.easy, '99');
    store.setItem(BEST_TIER_KEYS.hard, '88');
    const root = await mount(MERGE_BOARD, store);

    press('ArrowLeft');
    expect(textOf(root, 'score')).toBe('60');
    expect(textOf(root, 'best')).toBe('60');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('60');

    // Another tab raises this tier's record after this run already wrote 60;
    // a later sync without a higher score must still follow the stored record.
    store.setItem(BEST_TIER_KEYS.normal, '100');
    store.sets.length = 0;
    press('ArrowLeft');

    expect(textOf(root, 'score')).toBe('60');
    expect(textOf(root, 'best')).toBe('100');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('100');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('99');
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe('88');
    expect(store.getItem(BEST_KEY)).toBeNull();
    expect(store.sets).not.toContain(BEST_TIER_KEYS.normal);

    settleAtScore(60);
    expect(textOf(root, 'status')).toBe('已结束');
    expect(textOf(root, 'overlay-title')).toBe('无路可走');
    expect(textOf(root, 'overlay-body')).toBe(
      '棋盘上没有可移动或合并的方块了。点击「再来一局」重新开始。',
    );
    expect(textOf(root, 'overlay-score')).toContain('本局 60 分 · 最高 100 分');
  });

  it('follows a higher stored record when another tab raises it after the write is verified', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    const originalGetItem = store.getItem.bind(store);
    const originalSetItem = store.setItem.bind(store);
    let wroteBest = false;
    let readsAfterWrite = 0;
    vi.spyOn(store, 'setItem').mockImplementation((key, value) => {
      originalSetItem(key, value);
      if (key === BEST_TIER_KEYS.normal) {
        wroteBest = true;
      }
    });
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (wroteBest && key === BEST_TIER_KEYS.normal) {
        readsAfterWrite += 1;
        // recordBestScore's verification read is the first read after the
        // write; raise the stored record before sync's post-write re-read.
        if (readsAfterWrite === 2) {
          store.values.set(key, '100');
        }
      }
      return originalGetItem(key);
    });
    const root = await mount(MERGE_BOARD, store);
    store.sets.length = 0;

    press('ArrowLeft');
    await flushBestScoreWrites();

    expect(wroteBest).toBe(true);
    expect(readsAfterWrite).toBeGreaterThanOrEqual(2);
    expect(store.sets).toContain(BEST_TIER_KEYS.normal);
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('100');
    expect(textOf(root, 'score')).toBe('60');
    expect(textOf(root, 'best')).toBe('100');

    settleAtScore(60);
    expect(textOf(root, 'overlay-title')).toBe('无路可走');
    expect(textOf(root, 'overlay-score')).toContain('本局 60 分 · 最高 100 分');
  });

  it('keeps the in-memory best when a failed write is later tied by another tab', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '5');
    const originalSetItem = store.setItem.bind(store);
    const setItem = vi
      .spyOn(store, 'setItem')
      .mockImplementation((key, value) => {
        if (key === BEST_TIER_KEYS.normal) {
          throw new Error('quota');
        }
        originalSetItem(key, value);
      });

    const root = await mount(MERGE_BOARD, store);
    press('ArrowLeft');
    expect(textOf(root, 'score')).toBe('60');
    expect(textOf(root, 'best')).toBe('60');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('5');
    await flushBestScoreWrites();

    setItem.mockRestore();
    // Storage is readable again and another tab now holds exactly this run's
    // score. The tie must not trigger a rewrite or drop the HUD below 60.
    originalSetItem(BEST_TIER_KEYS.normal, '60');
    store.sets.length = 0;
    press('ArrowLeft');
    await flushBestScoreWrites();

    expect(textOf(root, 'score')).toBe('60');
    expect(textOf(root, 'best')).toBe('60');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('60');
    expect(store.sets).not.toContain(BEST_TIER_KEYS.normal);

    settleAtScore(60);
    expect(textOf(root, 'overlay-title')).toBe('无路可走');
    expect(textOf(root, 'overlay-body')).toBe(
      '棋盘上没有可移动或合并的方块了。点击「再来一局」重新开始。',
    );
    expect(textOf(root, 'overlay-score')).toContain('本局 60 分 · 最高 60 分');
    expect(store.sets).not.toContain(BEST_TIER_KEYS.normal);
  });

  it('does not rewrite the current tier key when the score only equals its record', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '60');
    store.sets.length = 0;
    const root = await mount(MERGE_BOARD, store);

    press('ArrowLeft');

    expect(textOf(root, 'score')).toBe('60');
    expect(textOf(root, 'best')).toBe('60');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('60');
    expect(store.getItem(BEST_KEY)).toBeNull();
    expect(store.sets.filter((key) => key.includes('.best.'))).toEqual([]);
  });

  it('records each tier on settlement and keeps the record across restart and refresh', async () => {
    for (const tier of TIERS) {
      const store = new MemoryStore();
      store.setItem(DIFFICULTY_KEY, tier);
      store.setItem(BEST_TIER_KEYS[tier], '3');

      let root = await mount(STUCK_BOARD, store);
      expect(textOf(root, 'best')).toBe('3');
      finishStuckRun(root);
      expect(textOf(root, 'best')).toBe('4');
      expect(store.getItem(BEST_TIER_KEYS[tier])).toBe('4');
      expect(store.getItem(BEST_KEY)).toBeNull();
      for (const other of TIERS) {
        if (other !== tier) {
          expect(store.getItem(BEST_TIER_KEYS[other])).toBeNull();
        }
      }

      restartButton(root).click();
      expect(textOf(root, 'score')).toBe('0');
      expect(textOf(root, 'best')).toBe('4');
      expect(store.getItem(BEST_TIER_KEYS[tier])).toBe('4');
      closeMounted();

      root = await mount(STUCK_BOARD, store);
      expect(textOf(root, 'best')).toBe('4');
      expect(store.getItem(BEST_TIER_KEYS[tier])).toBe('4');
      closeMounted();
    }
  });

  it('re-reads the current tier record from storage when restarting', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.easy, '99');
    store.setItem(BEST_TIER_KEYS.normal, '3');
    store.setItem(BEST_TIER_KEYS.hard, '88');
    const root = await mount(STUCK_BOARD, store);

    finishStuckRun(root);
    expect(textOf(root, 'best')).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('4');

    // Another tab can update the current tier between settlement and restart.
    // The in-memory record is stale after that external write, so restarting
    // must read the current tier's stored value rather than keep the old one.
    store.setItem(BEST_TIER_KEYS.normal, '27');
    store.sets.length = 0;
    restartButton(root).click();

    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'best')).toBe('27');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('27');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('99');
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe('88');
    expect(store.getItem(BEST_KEY)).toBeNull();
    expect(store.sets.filter((key) => key.includes('.best.'))).toEqual([]);
  });

  it('reads and records the challenge start tier without overwriting the local preference or other tiers', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_TIER_KEYS.easy, '77');
    store.setItem(BEST_TIER_KEYS.normal, '88');
    store.setItem(BEST_TIER_KEYS.hard, '3');
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'hard' },
    };
    const root = await mount(STUCK_BOARD, store, start);

    expect(pressedTiers(root)).toEqual(['hard']);
    expect(textOf(root, 'best')).toBe('3');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');

    finishStuckRun(root);
    expect(textOf(root, 'best')).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('77');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('88');
    expect(store.getItem(BEST_KEY)).toBeNull();
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');

    restartButton(root).click();
    expect(pressedTiers(root)).toEqual(['hard']);
    expect(textOf(root, 'best')).toBe('4');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
    closeMounted();

    const refreshed = await mount(STUCK_BOARD, store, start);
    expect(pressedTiers(refreshed)).toEqual(['hard']);
    expect(textOf(refreshed, 'best')).toBe('4');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
  });

  it('opens a daily round at normal and records the normal tier without overwriting the saved preference', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'hard');
    store.setItem(BEST_TIER_KEYS.easy, '60');
    store.setItem(BEST_TIER_KEYS.normal, '3');
    store.setItem(BEST_TIER_KEYS.hard, '50');
    const daily: GameStart = {
      seed: 12_345,
      config: { difficulty: 'normal' },
      daily: '1970-01-03',
    };
    const root = await mount(STUCK_BOARD, store, daily);

    expect(pressedTiers(root)).toEqual(['normal']);
    expect(textOf(root, 'best')).toBe('3');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');

    finishStuckRun(root);
    expect(textOf(root, 'best')).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('60');
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe('50');
    expect(store.getItem(BEST_KEY)).toBeNull();
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');

    restartButton(root).click();
    expect(pressedTiers(root)).toEqual(['normal']);
    expect(textOf(root, 'best')).toBe('4');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
  });

  it('switches to the chosen tier record inside a challenge round and records only that tier', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_TIER_KEYS.easy, '2');
    store.setItem(BEST_TIER_KEYS.hard, '30');
    const start: GameStart = {
      seed: Number(DEBUG_SEED),
      config: { difficulty: 'hard' },
    };
    const root = await mount(STUCK_BOARD, store, start);

    expect(pressedTiers(root)).toEqual(['hard']);
    expect(textOf(root, 'best')).toBe('30');

    difficultyButton(root, 'easy').click();
    expect(pressedTiers(root)).toEqual(['easy']);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
    expect(textOf(root, 'best')).toBe('2');
    expect(textOf(root, 'score')).toBe('0');

    finishStuckRun(root);
    expect(textOf(root, 'best')).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe('30');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBeNull();
    expect(store.getItem(BEST_KEY)).toBeNull();
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
  });

  it('serialises new-best writes through navigator.locks so a concurrent higher tab write is not lost', async () => {
    const locks = new SerializingLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    store.sets.length = 0;
    const root = await mount(MERGE_BOARD, store);
    const otherTab = new StorageService(store);

    press('ArrowLeft');
    const otherWrite = recordLockedBestScore(otherTab, '2048', 'normal', 100);
    await otherWrite;
    await flushBestScoreWrites();

    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('100');
    expect(store.sets).toEqual([
      'playground:v1:2048.run',
      BEST_TIER_KEYS.normal,
      BEST_TIER_KEYS.normal,
    ]);
    expect(locks.requests).toEqual([
      BEST_SCORE_LOCK_NAME,
      BEST_SCORE_LOCK_NAME,
    ]);
    expect(locks.events).toEqual(['enter', 'leave', 'enter', 'leave']);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });

    // A later sync follows the higher stored record instead of keeping this
    // run's stale optimistic 60, and settlement is no longer a new record.
    press('ArrowLeft');
    expect(textOf(root, 'best')).toBe('100');
    settleAtScore(60);
    expect(textOf(root, 'overlay-title')).toBe('无路可走');
    expect(textOf(root, 'overlay-score')).toContain(
      '本局 60 分 · 最高 100 分',
    );
  });

  it('follows an external higher record written before the locked write reads storage', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    const root = await mount(MERGE_BOARD, store);

    press('ArrowLeft');
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    // Another tab raises the record after this view's sync pre-read but before
    // the locked critical section reads the stored value.
    store.values.set(BEST_TIER_KEYS.normal, '100');
    store.sets.length = 0;
    await locks.releaseAll();
    await flushBestScoreWrites();

    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('100');
    expect(store.sets).toEqual([]);
    expect(textOf(root, 'best')).toBe('100');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });

    settleAtScore(60);
    expect(textOf(root, 'overlay-title')).toBe('无路可走');
    expect(textOf(root, 'overlay-score')).toContain(
      '本局 60 分 · 最高 100 分',
    );
  });

  it('persists through the lock-free fallback when Web Locks is unavailable and reports the status', async () => {
    vi.stubGlobal('navigator', {});
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    const root = await mount(MERGE_BOARD, store);

    press('ArrowLeft');
    await flushBestScoreWrites();

    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('60');
    expect(textOf(root, 'best')).toBe('60');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'unsupported',
      degradedAttempts: 1,
    });
  });

  it('degrades to lock-free persistence when the lock request fails and exposes the reason', async () => {
    const locks = new RejectingLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    const root = await mount(MERGE_BOARD, store);

    press('ArrowLeft');
    await flushBestScoreWrites();

    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('60');
    expect(textOf(root, 'best')).toBe('60');
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'lock-request-failed',
      degradedAttempts: 1,
    });
  });

  it('does not submit duplicate writes when sync repeats before an asynchronous write settles', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    const root = await mount(MERGE_BOARD, store);

    press('ArrowLeft');
    // The in-memory record is shown while the lock write is still pending.
    expect(textOf(root, 'best')).toBe('60');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('10');
    press('ArrowLeft');

    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('10');

    await locks.releaseAll();
    await flushBestScoreWrites();

    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('60');
    expect(textOf(root, 'best')).toBe('60');
    settleAtScore(60);
    expect(textOf(root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(root, 'overlay-score')).toContain('本局 60 分 · 最高 60 分');
  });

  it('keeps the HUD on the newer maximum when a queued lower write settles first', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    const root = await mount(
      '2,2,4,4/2,2,4,4/.,.,.,./.,.,.,.',
      store,
    );

    press('ArrowLeft');
    expect(textOf(root, 'score')).toBe('24');
    expect(textOf(root, 'best')).toBe('24');
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('10');

    // The same run reaches a higher maximum while the 24 write is queued.
    press('ArrowDown');
    expect(textOf(root, 'score')).toBe('48');
    expect(textOf(root, 'best')).toBe('48');
    expect(locks.requests).toEqual([
      BEST_SCORE_LOCK_NAME,
      BEST_SCORE_LOCK_NAME,
    ]);

    // Settling the older 24 write must not lower the HUD to 24 or enqueue a
    // duplicate write for the 48 that is already waiting in the lock queue.
    await locks.releaseNext();
    await flushBestScoreWrites();

    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('24');
    expect(textOf(root, 'score')).toBe('48');
    expect(textOf(root, 'best')).toBe('48');
    expect(locks.requests).toEqual([
      BEST_SCORE_LOCK_NAME,
      BEST_SCORE_LOCK_NAME,
    ]);

    await locks.releaseAll();
    await flushBestScoreWrites();

    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('48');
    expect(textOf(root, 'best')).toBe('48');
    settleAtScore(48);
    expect(textOf(root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(root, 'overlay-score')).toContain('本局 48 分 · 最高 48 分');
  });

  it('keeps the new tier HUD when an earlier tier write settles after a tier switch', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    store.setItem(BEST_TIER_KEYS.easy, '99');
    store.setItem(BEST_TIER_KEYS.hard, '33');
    const root = await mount(MERGE_BOARD, store);

    press('ArrowLeft');
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    difficultyButton(root, 'hard').click();
    expect(textOf(root, 'best')).toBe('33');
    expect(pressedTiers(root)).toEqual(['hard']);

    await locks.releaseAll();
    await flushBestScoreWrites();

    // The old tier's score still persists, but it cannot overwrite the HUD of
    // the newly selected tier.
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('60');
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe('33');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('99');
    expect(textOf(root, 'best')).toBe('33');
    expect(pressedTiers(root)).toEqual(['hard']);
  });

  it('follows a restarted run when the previous round write settles after restart', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '10');
    const root = await mount(MERGE_BOARD, store);

    press('ArrowLeft');
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    restartButton(root).click();
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'best')).toBe('10');

    await locks.releaseAll();
    await flushBestScoreWrites();

    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('60');
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'best')).toBe('60');
    expect(textOf(root, 'overlay-title')).toBe('合并出 2048');
  });

  it('ignores a best-score callback after the view is destroyed', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_TIER_KEYS.normal, '3');
    const root = await mount(STUCK_BOARD, store);

    press('ArrowLeft');
    expect(saveButtons(root)).toHaveLength(1);
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    closeMounted();
    expect(saveButtons(root)).toHaveLength(0);

    await locks.releaseAll();
    await flushBestScoreWrites();

    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('4');
    // A late completion must not rebuild settlement actions or rewrite history.
    expect(saveButtons(root)).toHaveLength(0);
  });

  it('shows the in-memory record and new-record copy when storage is unavailable', async () => {
    const store = new MemoryStore();
    vi.spyOn(store, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    vi.spyOn(store, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    const root = await mount(STUCK_BOARD, store);

    press('ArrowLeft');
    await flushBestScoreWrites();

    expect(textOf(root, 'status')).toBe('已结束');
    expect(textOf(root, 'score')).toBe('4');
    expect(textOf(root, 'best')).toBe('4');
    expect(textOf(root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(root, 'overlay-score')).toBe(
      '本局 4 分 · 最高 4 分 · 最大方块 16',
    );
  });

  it('records challenge and daily rounds through the lock on their owned tier with the new-record copy', async () => {
    const locks = new SerializingLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_TIER_KEYS.easy, '77');
    store.setItem(BEST_TIER_KEYS.normal, '88');
    store.setItem(BEST_TIER_KEYS.hard, '3');
    const challenge: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'hard' },
    };
    let root = await mount(STUCK_BOARD, store, challenge);

    press('ArrowLeft');
    await flushBestScoreWrites();

    expect(textOf(root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(root, 'overlay-score')).toBe(
      '本局 4 分 · 最高 4 分 · 最大方块 16',
    );
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe('4');
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('77');
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('88');
    expect(store.getItem(BEST_KEY)).toBeNull();
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
    closeMounted();

    const dailyStore = new MemoryStore();
    dailyStore.setItem(DIFFICULTY_KEY, 'hard');
    dailyStore.setItem(BEST_TIER_KEYS.normal, '3');
    dailyStore.setItem(BEST_TIER_KEYS.hard, '50');
    const daily: GameStart = {
      seed: 12_345,
      config: { difficulty: 'normal' },
      daily: '1970-01-03',
    };
    root = await mount(STUCK_BOARD, dailyStore, daily);

    press('ArrowLeft');
    await flushBestScoreWrites();

    expect(textOf(root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(root, 'overlay-score')).toBe(
      '本局 4 分 · 最高 4 分 · 最大方块 16',
    );
    expect(dailyStore.getItem(BEST_TIER_KEYS.normal)).toBe('4');
    expect(dailyStore.getItem(BEST_TIER_KEYS.hard)).toBe('50');
    expect(dailyStore.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(pressedTiers(root)).toEqual(['normal']);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });
    expect(locks.requests).toEqual([
      BEST_SCORE_LOCK_NAME,
      BEST_SCORE_LOCK_NAME,
    ]);
  });
});

describe('2048 difficulty selector CSS contract', () => {
  it('keeps the three buttons touch-friendly and narrow-screen safe', () => {
    expect(OVERLAY_CSS).toMatch(
      /\.game-2048-difficulty\s*\{[^}]*min-width:\s*0/,
    );
    expect(OVERLAY_CSS).toMatch(
      /\.game-2048-difficulty-buttons\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)[^}]*min-width:\s*0/,
    );
    expect(OVERLAY_CSS).toMatch(
      /\.game-2048-difficulty-button\s*\{[^}]*min-width:\s*0[^}]*min-height:\s*44px/,
    );
  });
});


describe('2048 resume save', () => {
  const RUN_KEY = 'playground:v1:2048.run';
  const OTHER_RUN_KEY = 'playground:v1:breakout.run';
  const DIFFICULTY_KEY = 'playground:v1:2048.difficulty';
  const FRIEND_CARD: ReportCard = {
    gameId: '2048',
    gameTitle: '2048',
    result: 'won',
    primaryNumber: 2,
    secondaryNumbers: [8, 4],
    timeLabel: '2026-12-05 20:00',
    accent: '#fbbf24',
  };
  interface StoredEnvelope {
    version: number;
    gameId: string;
    mode: string;
    daily?: string;
    savedAt: number;
    state: {
      version: number;
      difficulty: string;
      seed: number;
      engine: {
        version: number;
        board: (number | null)[][];
        score: number;
        status: string;
        fourChance: number;
        initialTiles: number;
        initialBoard: unknown;
        rngState: number;
      };
    };
  }

  function readEnvelope(store: MemoryStore): StoredEnvelope {
    const raw = store.getItem(RUN_KEY);
    if (raw === null) {
      throw new Error('Expected a stored 2048 run save');
    }
    return JSON.parse(raw) as StoredEnvelope;
  }

  function pressedDifficulty(root: HTMLElement): string[] {
    return [
      ...root.querySelectorAll<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty]',
      ),
    ]
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.dataset.difficulty ?? '');
  }

  async function remount(
    board: string,
    store: MemoryStore,
    start?: GameStart,
  ): Promise<HTMLElement> {
    closeMounted();
    return mount(board, store, start);
  }

  it('saves after the first valid move, restores the round and tier on reload, and keeps playing', async () => {
    const store = new MemoryStore();
    const root = await mount(MERGE_BOARD, store);
    root
      .querySelector<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty="hard"]',
      )
      ?.click();
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(textOf(root, 'overlay-title')).toBe('合并出 2048');
    expect(overlays(root).primary.textContent?.trim()).toBe('开始游戏');
    expect(overlays(root).primary.dataset.testid).toBeUndefined();
    expect(
      root.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')?.hidden,
    ).toBe(true);

    press('ArrowRight');
    expect(store.getItem(RUN_KEY)).not.toBeNull();
    const first = readEnvelope(store);
    expect(first.version).toBe(1);
    expect(first.gameId).toBe('2048');
    expect(first.mode).toBe('normal');
    expect(first.daily).toBeUndefined();
    expect(first.state.difficulty).toBe('hard');
    expect(first.state.engine.fourChance).toBe(0.2);
    expect(first.state.engine.initialTiles).toBe(3);
    expect(first.state.engine.status).toBe('playing');
    expect(first.state.engine.board).toEqual(debugState().board);

    press('ArrowLeft');
    const second = readEnvelope(store);
    expect(second.state.engine.board).toEqual(debugState().board);
    expect(second.state.engine.board).not.toEqual(first.state.engine.board);
    const savedDebug = debugState();

    // The stored tier must win over the preference when the round resumes.
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_TIER_KEYS.hard, '120');
    store.setItem(BEST_TIER_KEYS.easy, '5');
    const reloaded = await remount(MERGE_BOARD, store);
    expect(overlays(reloaded).overlay.hidden).toBe(false);
    expect(overlays(reloaded).primary.textContent?.trim()).toBe('继续上一局');
    expect(overlays(reloaded).primary.dataset.testid).toBe('run-resume');
    expect(overlays(reloaded).primary.dataset.action).toBe('primary');
    const discard = reloaded.querySelector<HTMLButtonElement>(
      '[data-testid="run-discard"]',
    );
    expect(discard?.hidden).toBe(false);
    expect(discard?.textContent?.trim()).toBe('重新开始');
    expect(
      reloaded.querySelector<HTMLElement>('[data-testid="2048-game"]')?.dataset
        .runSave,
    ).toBe('resume');
    // The ready prompt itself must show the saved tier's selector and best
    // score, not the local preference stored above.
    expect(pressedDifficulty(reloaded)).toEqual(['hard']);
    expect(textOf(reloaded, 'best')).toBe('120');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');

    overlays(reloaded).primary.click();
    expect(overlays(reloaded).overlay.hidden).toBe(true);
    expect(textOf(reloaded, 'status')).toBe('进行中');
    expect(pressedDifficulty(reloaded)).toEqual(['hard']);
    expect(textOf(reloaded, 'best')).toBe('120');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
    expect(debugState()).toEqual(savedDebug);
    expect(
      reloaded.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')
        ?.hidden,
    ).toBe(true);

    press('ArrowDown');
    const continued = readEnvelope(store);
    expect(continued.state.difficulty).toBe('hard');
    expect(continued.state.engine.board).toEqual(debugState().board);
    expect(continued.state.engine.status).toBe('playing');
  });

  it('discards only the target key and opens a fresh round', async () => {
    const store = new RecordingStore();
    await mount(MERGE_BOARD, store);
    const freshDebug = debugState();
    press('ArrowRight');
    expect(readEnvelope(store).state.engine.board).not.toEqual(freshDebug.board);
    closeMounted();

    store.setItem(OTHER_RUN_KEY, 'other-game-run');
    store.setItem(BEST_TIER_KEYS.normal, '42');
    store.setItem(DIFFICULTY_KEY, 'easy');
    const reloaded = await mount(MERGE_BOARD, store);
    expect(overlays(reloaded).primary.dataset.testid).toBe('run-resume');
    store.ops.length = 0;

    reloaded
      .querySelector<HTMLButtonElement>('[data-testid="run-discard"]')
      ?.click();
    expect(store.values.get(RUN_KEY) ?? null).toBeNull();
    expect(store.ops.filter((op) => op.endsWith(`:${RUN_KEY}`))).toEqual([
      `remove:${RUN_KEY}`,
    ]);
    expect(
      store.ops.filter((op) => op.startsWith('set:') || op.startsWith('remove:')),
    ).toEqual([`remove:${RUN_KEY}`]);
    expect(store.values.get(OTHER_RUN_KEY)).toBe('other-game-run');
    expect(store.values.get(BEST_TIER_KEYS.normal)).toBe('42');
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');

    expect(overlays(reloaded).overlay.hidden).toBe(true);
    expect(textOf(reloaded, 'status')).toBe('进行中');
    expect(debugState().score).toBe(0);
    expect(debugState().board).toEqual(freshDebug.board);
    expect(debugState().seed).toBe(freshDebug.seed);

    press('ArrowRight');
    expect(store.getItem(RUN_KEY)).not.toBeNull();
    expect(readEnvelope(store).state.engine.board).toEqual(debugState().board);
  });

  it('self-heals a corrupt snapshot without touching other keys and remains playable', async () => {
    const store = new RecordingStore();
    const corruptValues = [
      '{not-json',
      JSON.stringify({
        version: 1,
        gameId: '2048',
        mode: 'normal',
        savedAt: 1,
        state: {
          version: 1,
          difficulty: 'normal',
          seed: 1,
          engine: { version: 1, board: null },
        },
      }),
    ];
    for (const corrupt of corruptValues) {
      store.setItem(RUN_KEY, corrupt);
      store.setItem(OTHER_RUN_KEY, 'keep-other');
      store.setItem(BEST_TIER_KEYS.normal, '77');
      store.setItem(DIFFICULTY_KEY, 'hard');
      store.ops.length = 0;
      const root = await mount(MERGE_BOARD, store);

      expect(store.getItem(RUN_KEY)).toBeNull();
      expect(store.ops).toContain(`remove:${RUN_KEY}`);
      expect(
        store.ops.filter(
          (op) => op.startsWith('set:') || op.startsWith('remove:'),
        ),
      ).toEqual([`remove:${RUN_KEY}`]);
      expect(store.getItem(OTHER_RUN_KEY)).toBe('keep-other');
      expect(store.getItem(BEST_TIER_KEYS.normal)).toBe('77');
      expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
      expect(overlays(root).primary.textContent?.trim()).toBe('开始游戏');
      expect(overlays(root).primary.dataset.testid).toBeUndefined();
      expect(
        root.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')
          ?.hidden,
      ).toBe(true);

      press('ArrowRight');
      expect(store.getItem(RUN_KEY)).not.toBeNull();
      expect(readEnvelope(store).state.engine.status).toBe('playing');
      closeMounted();
    }
  });

  it('ignores daily/mode mismatches without deleting, and resumes only the matching day', async () => {
    const store = new MemoryStore();
    const dailyA: GameStart = {
      seed: 12_345,
      config: { difficulty: 'normal' },
      daily: '2026-12-18',
    };
    const dailyB: GameStart = { ...dailyA, daily: '2026-12-19' };
    await mount(MERGE_BOARD, store, dailyA);
    press('ArrowRight');
    const envelope = readEnvelope(store);
    expect(envelope.mode).toBe('daily');
    expect(envelope.daily).toBe('2026-12-18');
    const raw = store.getItem(RUN_KEY);
    const savedDebug = debugState();
    closeMounted();

    const wrongDay = await mount(MERGE_BOARD, store, dailyB);
    expect(overlays(wrongDay).primary.textContent?.trim()).toBe('开始游戏');
    expect(overlays(wrongDay).primary.dataset.testid).toBeUndefined();
    expect(
      wrongDay.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')
        ?.hidden,
    ).toBe(true);
    expect(store.getItem(RUN_KEY)).toBe(raw);
    closeMounted();

    const normal = await mount(MERGE_BOARD, store);
    expect(overlays(normal).primary.textContent?.trim()).toBe('开始游戏');
    expect(store.getItem(RUN_KEY)).toBe(raw);
    closeMounted();

    const matching = await mount(MERGE_BOARD, store, dailyA);
    expect(overlays(matching).primary.textContent?.trim()).toBe('继续上一局');
    expect(overlays(matching).primary.dataset.testid).toBe('run-resume');
    overlays(matching).primary.click();
    expect(debugState()).toEqual(savedDebug);
  });

  it('never reads, writes or clears the run key during challenge rounds', async () => {
    const store = new RecordingStore();
    store.setItem(RUN_KEY, 'challenge-sentinel');
    store.ops.length = 0;
    const challenge: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'hard' },
      challenge: { card: FRIEND_CARD },
    };
    const root = await mount(STUCK_BOARD, store, challenge);
    const runOps = (): string[] =>
      store.ops.filter((op) => op.endsWith(`:${RUN_KEY}`));
    expect(runOps()).toEqual([]);
    expect(store.values.get(RUN_KEY)).toBe('challenge-sentinel');

    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('已结束');
    expect(runOps()).toEqual([]);
    expect(store.values.get(RUN_KEY)).toBe('challenge-sentinel');

    overlays(root).primary.click();
    expect(runOps()).toEqual([]);
    expect(store.values.get(RUN_KEY)).toBe('challenge-sentinel');

    root
      .querySelector<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty="easy"]',
      )
      ?.click();
    expect(runOps()).toEqual([]);
    expect(store.values.get(RUN_KEY)).toBe('challenge-sentinel');

    root
      .querySelector<HTMLButtonElement>('[data-testid="run-discard"]')
      ?.click();
    expect(runOps()).toEqual([]);
    expect(store.values.get(RUN_KEY)).toBe('challenge-sentinel');
  });

  it('never reads, writes or clears the run key during ghost rounds', async () => {
    const store = new RecordingStore();
    store.setItem(RUN_KEY, 'ghost-sentinel');
    store.ops.length = 0;
    const ghost: GameStart = {
      seed: 7_777_002,
      config: { difficulty: 'normal' },
      ghost: {
        version: 1,
        seed: 5,
        firstTelegraphTicks: 180,
        inputs: [],
        result: { status: 'lost', elapsedMs: 0, perfects: 0 },
      },
    };
    const root = await mount(STUCK_BOARD, store, ghost);
    const runOps = (): string[] =>
      store.ops.filter((op) => op.endsWith(`:${RUN_KEY}`));
    expect(runOps()).toEqual([]);
    expect(store.values.get(RUN_KEY)).toBe('ghost-sentinel');

    press('ArrowLeft');
    expect(textOf(root, 'status')).toBe('已结束');
    expect(runOps()).toEqual([]);
    expect(store.values.get(RUN_KEY)).toBe('ghost-sentinel');

    overlays(root).primary.click();
    expect(runOps()).toEqual([]);
    expect(store.values.get(RUN_KEY)).toBe('ghost-sentinel');

    root
      .querySelector<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty="easy"]',
      )
      ?.click();
    expect(runOps()).toEqual([]);
    expect(store.values.get(RUN_KEY)).toBe('ghost-sentinel');
  });

  it('continues a restored round through settlement, best score and achievement writes', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    await mount(MERGE_BOARD, store);
    press('ArrowRight');
    const savedScore = readEnvelope(store).state.engine.score;
    expect(savedScore).toBeGreaterThan(0);
    closeMounted();

    const resumed = await mount(MERGE_BOARD, store);
    expect(overlays(resumed).primary.dataset.testid).toBe('run-resume');
    overlays(resumed).primary.click();
    expect(debugState().score).toBe(savedScore);
    expect(textOf(resumed, 'status')).toBe('进行中');

    playSeededRunToGameOver(resumed);

    const finalScore = Number(textOf(resumed, 'score'));
    expect(finalScore).toBeGreaterThanOrEqual(savedScore);
    expect(textOf(resumed, 'best')).toBe(String(finalScore));
    expect(store.getItem(BEST_TIER_KEYS.normal)).toBe(String(finalScore));
    expect(storedAchievementProgress(store).plays['2048']).toBe(1);
    expect(
      unlockedAchievementItems(resumed).map((item) => item.dataset.testid),
    ).toContain('achievement-unlocked-2048.first');
    expect(store.getItem(RUN_KEY)).toBeNull();
  });

  it('resumes a saved round from direction keys, swipes and R instead of discarding it', async () => {
    const tapKey = (code: string, key: string): void => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code,
          key,
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    const swipeLeft = (root: HTMLElement): void => {
      const stage = root.querySelector<HTMLElement>('[data-testid="2048-stage"]');
      if (!stage) {
        throw new Error('Expected the 2048 stage');
      }
      const down = new Event('pointerdown', { bubbles: true });
      Object.assign(down, {
        isPrimary: true,
        pointerId: 1,
        clientX: 120,
        clientY: 100,
      });
      stage.dispatchEvent(down);
      const up = new Event('pointerup', { bubbles: true });
      Object.assign(up, {
        isPrimary: true,
        pointerId: 1,
        clientX: 40,
        clientY: 100,
      });
      stage.dispatchEvent(up);
    };
    const triggers: Array<{
      readonly name: string;
      readonly move: boolean;
      readonly act: (root: HTMLElement) => void;
    }> = [
      { name: 'direction key', move: true, act: () => press('ArrowLeft') },
      { name: 'swipe', move: true, act: swipeLeft },
      { name: 'R key', move: false, act: () => tapKey('KeyR', 'r') },
    ];

    for (const trigger of triggers) {
      const store = new MemoryStore();
      await mount(MERGE_BOARD, store);
      press('ArrowRight');
      press('ArrowLeft');
      const savedEnvelope = readEnvelope(store);
      const savedDebug = debugState();
      expect(savedDebug.score, trigger.name).toBeGreaterThan(0);
      expect(
        savedEnvelope.state.engine.board,
        `${trigger.name}: the two-step save must differ from the opening board`,
      ).toEqual(savedDebug.board);
      closeMounted();

      const reloaded = await mount(MERGE_BOARD, store);
      expect(overlays(reloaded).primary.dataset.testid, trigger.name).toBe(
        'run-resume',
      );
      trigger.act(reloaded);

      expect(overlays(reloaded).overlay.hidden, trigger.name).toBe(true);
      expect(textOf(reloaded, 'status'), trigger.name).toBe('进行中');
      expect(
        reloaded.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')
          ?.hidden,
        trigger.name,
      ).toBe(true);
      expect(
        reloaded.querySelector<HTMLElement>('[data-testid="2048-game"]')?.dataset
          .runSave,
        trigger.name,
      ).toBeUndefined();

      if (trigger.move) {
        const savedRun = parseGame2048RunState(savedEnvelope.state.engine);
        if (savedRun === null) {
          throw new Error(`${trigger.name}: expected a valid saved run`);
        }
        const expected = Game2048Engine.fromRunState(savedRun);
        expected.move('left');
        expect(debugState().board, trigger.name).toEqual(expected.state.board);
        expect(debugState().score, trigger.name).toBe(expected.state.score);
      } else {
        expect(debugState().board, trigger.name).toEqual(savedDebug.board);
        expect(debugState().score, trigger.name).toBe(savedDebug.score);
      }
      expect(debugState().status, trigger.name).toBe('playing');
      const continued = readEnvelope(store);
      expect(continued.state.difficulty, trigger.name).toBe('normal');
      expect(continued.state.engine.board, trigger.name).toEqual(
        debugState().board,
      );
      expect(continued.state.engine.score, trigger.name).toBe(debugState().score);
      expect(continued.state.engine.status, trigger.name).toBe('playing');
      expect(textOf(reloaded, 'score'), trigger.name).toBe(
        String(debugState().score),
      );
      closeMounted();
    }
  });

  it('keeps the restored tier on the settlement challenge link when the preference differs', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const root = await mount(MERGE_BOARD, store);
    root
      .querySelector<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty="hard"]',
      )
      ?.click();
    press('ArrowRight');
    const envelope = readEnvelope(store);
    expect(envelope.state.difficulty).toBe('hard');
    closeMounted();

    // The local preference now disagrees with the saved round's tier.
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_TIER_KEYS.easy, '5');
    const reloaded = await mount(MERGE_BOARD, store);
    expect(overlays(reloaded).primary.dataset.testid).toBe('run-resume');
    expect(pressedDifficulty(reloaded)).toEqual(['hard']);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
    overlays(reloaded).primary.click();
    expect(pressedDifficulty(reloaded)).toEqual(['hard']);

    playSeededRunToGameOver(reloaded);

    const finalScore = Number(textOf(reloaded, 'score'));
    expect(finalScore).toBeGreaterThan(0);
    expect(textOf(reloaded, 'best')).toBe(String(finalScore));
    expect(store.getItem(BEST_TIER_KEYS.hard)).toBe(String(finalScore));
    expect(store.getItem(BEST_TIER_KEYS.easy)).toBe('5');
    expect(storedAchievementProgress(store).plays['2048']).toBe(1);
    expect(
      unlockedAchievementItems(reloaded).map((item) => item.dataset.testid),
    ).toContain('achievement-unlocked-2048.first');
    expect(decodeSettlementAction(reloaded).config).toEqual({ difficulty: 'hard' });
    expect(store.getItem(RUN_KEY)).toBeNull();
  });

  it('clears the saved round on settlement and restart', async () => {
    const store = new MemoryStore();
    const cycle = ['ArrowLeft', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;
    const root = await mountHash(
      `#/games/2048?debug=1&seed=${CYCLE_START_SEED}`,
      store,
    );
    for (let move = 0; move < 400 && textOf(root, 'status') !== '已结束'; move += 1) {
      press(cycle[move % cycle.length] ?? 'ArrowLeft');
      if (move === 0) {
        expect(store.getItem(RUN_KEY)).not.toBeNull();
      }
    }
    expect(textOf(root, 'status')).toBe('已结束');
    expect(store.getItem(RUN_KEY)).toBeNull();
    closeMounted();

    const restartStore = new MemoryStore();
    const restartRoot = await mount(MERGE_BOARD, restartStore);
    press('ArrowRight');
    expect(restartStore.getItem(RUN_KEY)).not.toBeNull();
    restartButton(restartRoot).click();
    expect(restartStore.getItem(RUN_KEY)).toBeNull();
    expect(textOf(restartRoot, 'status')).toBe('进行中');
    expect(textOf(restartRoot, 'score')).toBe('0');
  });

  it('clears the saved round when switching difficulty from play or the ready screen', async () => {
    const store = new MemoryStore();
    const root = await mount(MERGE_BOARD, store);
    press('ArrowRight');
    expect(store.getItem(RUN_KEY)).not.toBeNull();
    root
      .querySelector<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty="hard"]',
      )
      ?.click();
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(textOf(root, 'status')).toBe('进行中');
    closeMounted();

    const readyStore = new MemoryStore();
    await mount(MERGE_BOARD, readyStore);
    press('ArrowRight');
    expect(readyStore.getItem(RUN_KEY)).not.toBeNull();
    closeMounted();
    const reloaded = await mount(MERGE_BOARD, readyStore);
    expect(overlays(reloaded).primary.dataset.testid).toBe('run-resume');
    reloaded
      .querySelector<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty="easy"]',
      )
      ?.click();
    expect(readyStore.getItem(RUN_KEY)).toBeNull();
    expect(overlays(reloaded).primary.textContent?.trim()).toBe('开始游戏');
    expect(overlays(reloaded).primary.dataset.testid).toBeUndefined();
    expect(
      reloaded.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')
        ?.hidden,
    ).toBe(true);
  });

  it('does not write 2048.run before the first valid move', async () => {
    const store = new RecordingStore();
    const root = await mount(MERGE_BOARD, store);
    // Pressing the primary start button starts the round without creating a
    // saved run: the save begins only with the first move that changes the board.
    overlays(root).primary.click();
    expect(textOf(root, 'status')).toBe('进行中');
    expect(store.getItem(RUN_KEY)).toBeNull();

    // Moving up on MERGE_BOARD compacts and merges nothing, so the board does
    // not change and no save may be written yet.
    press('ArrowUp');
    expect(store.getItem(RUN_KEY)).toBeNull();

    press('ArrowLeft');
    expect(store.getItem(RUN_KEY)).not.toBeNull();
    expect(readEnvelope(store).state.engine.board).toEqual(debugState().board);
  });

  it('leaves a waiting saved round untouched on pagehide and hidden visibility', async () => {
    const store = new RecordingStore();
    await mount(MERGE_BOARD, store);
    press('ArrowRight');
    const savedDebug = debugState();
    const rawSaved = store.getItem(RUN_KEY);
    expect(rawSaved).not.toBeNull();
    closeMounted();

    // Mount into the ready resume prompt, then clear the operation log so only
    // events occurring while the player has not chosen an action are observed.
    const reloaded = await mount(MERGE_BOARD, store);
    expect(overlays(reloaded).primary.dataset.testid).toBe('run-resume');
    store.ops.length = 0;

    vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 40));
    window.dispatchEvent(new Event('pagehide'));
    expect(store.ops.filter((op) => op.endsWith(`:${RUN_KEY}`))).toEqual([]);
    expect(store.values.get(RUN_KEY)).toBe(rawSaved);

    vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 50));
    const hidden = vi.spyOn(document, 'hidden', 'get');
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(store.ops.filter((op) => op.endsWith(`:${RUN_KEY}`))).toEqual([]);
    expect(store.values.get(RUN_KEY)).toBe(rawSaved);
    expect(overlays(reloaded).primary.dataset.testid).toBe('run-resume');
    expect(textOf(reloaded, 'status')).toBe('准备开始');
    expect(overlays(reloaded).overlay.hidden).toBe(false);

    // The unchanged save still restores the exact round the prompt offered.
    overlays(reloaded).primary.click();
    expect(debugState()).toEqual(savedDebug);
  });

  it('never touches the run key from pagehide or hidden visibility in challenge and ghost rounds', async () => {
    const rounds: ReadonlyArray<{
      readonly name: string;
      readonly start: GameStart;
    }> = [
      {
        name: 'challenge',
        start: {
          seed: 7_777_001,
          config: { difficulty: 'hard' },
          challenge: { card: FRIEND_CARD },
        },
      },
      {
        name: 'ghost',
        start: {
          seed: 7_777_002,
          config: { difficulty: 'normal' },
          ghost: {
            version: 1,
            seed: 5,
            firstTelegraphTicks: 180,
            inputs: [],
            result: { status: 'lost', elapsedMs: 0, perfects: 0 },
          },
        },
      },
    ];
    for (const round of rounds) {
      const store = new RecordingStore();
      store.setItem(RUN_KEY, 'sentinel-run');
      store.ops.length = 0;
      const root = await mount(MERGE_BOARD, store, round.start);
      press('ArrowRight');
      expect(textOf(root, 'status'), round.name).toBe('进行中');

      window.dispatchEvent(new Event('pagehide'));
      const hidden = vi.spyOn(document, 'hidden', 'get');
      hidden.mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      hidden.mockRestore();

      expect(
        store.ops.filter((op) => op.endsWith(`:${RUN_KEY}`)),
        round.name,
      ).toEqual([]);
      expect(store.values.get(RUN_KEY), round.name).toBe('sentinel-run');
      closeMounted();
    }
  });

  it('refreshes savedAt on pagehide and page visibility without changing the round', async () => {
    const store = new MemoryStore();
    const root = await mount(MERGE_BOARD, store);
    press('ArrowRight');
    const before = readEnvelope(store);
    vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 40));
    window.dispatchEvent(new Event('pagehide'));
    const afterHide = readEnvelope(store);
    expect(afterHide.savedAt).toBeGreaterThan(before.savedAt);
    expect(afterHide.state.engine).toEqual(before.state.engine);

    vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 50));
    const hidden = vi.spyOn(document, 'hidden', 'get');
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    const afterHidden = readEnvelope(store);
    expect(afterHidden.savedAt).toBeGreaterThan(afterHide.savedAt);
    expect(afterHidden.state.engine).toEqual(before.state.engine);
    expect(root.querySelector<HTMLElement>('[data-testid="2048-game"]')).not.toBeNull();
  });

  it('keeps the ready overlay structure, resume test ids and 44px CSS layout contract', async () => {
    const store = new MemoryStore();
    const root = await mount(MERGE_BOARD, store);
    const readyButtons = [
      ...overlays(root).actions.querySelectorAll<HTMLButtonElement>('button'),
    ];
    expect(readyButtons.map((button) => button.dataset.action)).toEqual([
      'primary',
      'run-discard',
    ]);
    expect(readyButtons[0]?.textContent?.trim()).toBe('开始游戏');
    expect(readyButtons[0]?.dataset.testid).toBeUndefined();
    expect(readyButtons[1]?.hidden).toBe(true);
    expect(readyButtons[1]?.dataset.testid).toBe('run-discard');
    expect(readyButtons[1]?.textContent?.trim()).toBe('重新开始');
    press('ArrowRight');
    closeMounted();

    const reloaded = await mount(MERGE_BOARD, store);
    const actions = overlays(reloaded).actions;
    const resumeButtons = [
      ...actions.querySelectorAll<HTMLButtonElement>('button'),
    ];
    expect(resumeButtons).toHaveLength(2);
    expect(resumeButtons.map((button) => button.dataset.testid)).toEqual([
      'run-resume',
      'run-discard',
    ]);
    expect(resumeButtons.map((button) => button.textContent?.trim())).toEqual([
      '继续上一局',
      '重新开始',
    ]);
    expect(resumeButtons[0]?.dataset.action).toBe('primary');
    expect(resumeButtons[0]?.type).toBe('button');
    expect(resumeButtons[1]?.dataset.action).toBe('run-discard');
    expect(resumeButtons[1]?.type).toBe('button');
    expect(resumeButtons[1]?.hidden).toBe(false);
    expect(resumeButtons[0]?.nextElementSibling).toBe(resumeButtons[1]);
    expect(
      reloaded.querySelector<HTMLElement>('[data-testid="2048-game"]')?.dataset
        .runSave,
    ).toBe('resume');
    expect(
      reloaded.querySelector<HTMLElement>('[data-testid="2048-game"]')?.dataset
        .status,
    ).toBe('ready');

    expect(OVERLAY_CSS).toMatch(
      /\.game-2048\[data-status="ready"\]\[data-run-save="resume"\]\s+\.game-2048-overlay-actions\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(OVERLAY_CSS).toMatch(
      /\.game-2048-overlay-actions\s+\[hidden\]\s*\{[^}]*display:\s*none/,
    );
    expect(OVERLAY_CSS).toMatch(
      /\.game-2048-overlay-actions\s+\.button\s*\{[^}]*width:\s*100%[^}]*min-width:\s*44px[^}]*min-height:\s*44px/,
    );
    expect(OVERLAY_CSS).toMatch(
      /@media\s*\(max-width:\s*560px\)[\s\S]*\.game-2048\[data-status="ready"\]\[data-run-save="resume"\]\s+\.game-2048-overlay-actions\s+\.button\s*\{[^}]*padding-inline:\s*8px[^}]*font-size:\s*0\.84rem/,
    );
  });
});

describe('2048 gamepad contract', () => {
  const SPREAD_BOARD = '.,.,.,./.,2,.,./.,.,.,4/.,.,2,.';
  const GAMEPAD_HINT_TEXT = gamepadHintFor('2048');

  function blurActiveElement(): void {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }

  function gamepadHintElements(root: ParentNode): HTMLElement[] {
    return [
      ...root.querySelectorAll<HTMLElement>('[data-testid="gamepad-hint"]'),
    ];
  }

  async function mountGamepadHash(
    hash: string,
    runtime: FakeGamepadRuntime,
    options: { store?: MemoryStore; signal?: AbortSignal } = {},
  ): Promise<HTMLElement> {
    const store = options.store ?? new MemoryStore();
    const audio = new RecordingAudio();
    window.location.hash = hash;
    const root = document.createElement('div');
    document.body.append(root);
    const handle = await mount2048(
      root,
      createServices(store, runtime, audio),
      options.signal ?? new AbortController().signal,
    );
    mounted = { root, handle, store, audio };
    return root;
  }

  async function mountGamepad(
    board: string,
    runtime: FakeGamepadRuntime,
    options: { store?: MemoryStore; signal?: AbortSignal } = {},
  ): Promise<HTMLElement> {
    return mountGamepadHash(gameHash(board), runtime, options);
  }

  it('renders exactly one connection hint only while a controller is connected', async () => {
    expect(GAMEPAD_HINT_TEXT).not.toBeNull();

    const keyboardOnly = await mount(SPREAD_BOARD);
    expect(gamepadHintElements(keyboardOnly)).toHaveLength(0);
    closeMounted();

    const runtime = new FakeGamepadRuntime();
    const root = await mountGamepad(SPREAD_BOARD, runtime);
    expect(gamepadHintElements(root)).toHaveLength(0);

    runtime.connect(0);
    const hints = gamepadHintElements(root);
    expect(hints).toHaveLength(1);
    expect(hints[0]?.textContent?.trim()).toBe(GAMEPAD_HINT_TEXT);
    expect(hints[0]?.closest('.game-2048-panel')).not.toBeNull();

    runtime.connect(1);
    expect(gamepadHintElements(root)).toHaveLength(1);
    runtime.disconnect(0);
    expect(gamepadHintElements(root)).toHaveLength(1);
    runtime.disconnect(1);
    expect(gamepadHintElements(root)).toHaveLength(0);

    runtime.connect(0);
    expect(gamepadHintElements(root)).toHaveLength(1);
    closeMounted();

    // A controller that was already connected when the view subscribed also
    // produces exactly one hint from the shared copy.
    const alreadyConnected = new FakeGamepadRuntime();
    alreadyConnected.connect(2);
    const reloaded = await mountGamepad(SPREAD_BOARD, alreadyConnected);
    const initialHints = gamepadHintElements(reloaded);
    expect(initialHints).toHaveLength(1);
    expect(initialHints[0]?.textContent?.trim()).toBe(GAMEPAD_HINT_TEXT);
  });

  it('consumes only the first connectable controller and the next one after it disconnects', async () => {
    const runtime = new FakeGamepadRuntime();
    const root = await mountGamepad(MERGE_BOARD, runtime);
    runtime.connect(0);
    runtime.connect(1);

    const before = debugState();
    runtime.press(1, 'left');
    runtime.release(1, 'left');
    runtime.press(1, 'primary');
    runtime.release(1, 'primary');
    expect(textOf(root, 'status')).toBe('准备开始');
    expect(debugState()).toEqual(before);

    runtime.press(0, 'left');
    runtime.release(0, 'left');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(Number(textOf(root, 'score'))).toBeGreaterThan(0);

    runtime.disconnect(0);
    runtime.press(1, 'pause');
    runtime.release(1, 'pause');
    expect(textOf(root, 'status')).toBe('已暂停');
    closeMounted();

    // Controller list order, not connection order, decides who is first.
    const runtime2 = new FakeGamepadRuntime();
    const root2 = await mountGamepad(MERGE_BOARD, runtime2);
    runtime2.connect(3);
    runtime2.connect(1);
    runtime2.press(3, 'left');
    runtime2.release(3, 'left');
    expect(textOf(root2, 'status')).toBe('准备开始');
    runtime2.press(1, 'left');
    runtime2.release(1, 'left');
    expect(textOf(root2, 'status')).toBe('进行中');
  });

  it.each([
    ['up', 'ArrowUp'],
    ['down', 'ArrowDown'],
    ['left', 'ArrowLeft'],
    ['right', 'ArrowRight'],
  ] as const)(
    'slides %s like the keyboard %s key',
    async (action, arrow) => {
      const keyboardRoot = await mount(SPREAD_BOARD);
      blurActiveElement();
      press(arrow);
      const keyboardState = debugState();
      const keyboardStatus = textOf(keyboardRoot, 'status');
      const keyboardAnnouncer = textOf(keyboardRoot, 'announcer');
      closeMounted();

      const runtime = new FakeGamepadRuntime();
      const gamepadRoot = await mountGamepad(SPREAD_BOARD, runtime);
      runtime.connect(0);
      blurActiveElement();
      runtime.press(0, action);
      runtime.release(0, action);
      expect(debugState()).toEqual(keyboardState);
      expect(textOf(gamepadRoot, 'status')).toBe(keyboardStatus);
      expect(textOf(gamepadRoot, 'announcer')).toBe(keyboardAnnouncer);
    },
  );

  it('maps A to Space / Enter: starts from READY and resumes a paused round', async () => {
    const runtime = new FakeGamepadRuntime();
    const root = await mountGamepad(SPREAD_BOARD, runtime);
    runtime.connect(0);
    blurActiveElement();

    runtime.press(0, 'primary');
    runtime.release(0, 'primary');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'start'),
    );
    expect(overlays(root).overlay.hidden).toBe(true);

    runtime.press(0, 'pause');
    runtime.release(0, 'pause');
    expect(textOf(root, 'status')).toBe('已暂停');
    runtime.press(0, 'primary');
    runtime.release(0, 'primary');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'resume'),
    );
  });

  it('maps Y to R: starts from READY, restarts a run and restarts after game over', async () => {
    const runtime = new FakeGamepadRuntime();
    const root = await mountGamepad(MERGE_BOARD, runtime);
    runtime.connect(0);
    blurActiveElement();

    runtime.press(0, 'restart');
    runtime.release(0, 'restart');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'start'),
    );

    runtime.press(0, 'left');
    runtime.release(0, 'left');
    expect(Number(textOf(root, 'score'))).toBeGreaterThan(0);
    runtime.press(0, 'pause');
    runtime.release(0, 'pause');
    expect(textOf(root, 'status')).toBe('已暂停');

    runtime.press(0, 'restart');
    runtime.release(0, 'restart');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'score')).toBe('0');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'restart'),
    );
    expect(overlays(root).overlay.hidden).toBe(true);
    closeMounted();

    const stuckRuntime = new FakeGamepadRuntime();
    const stuckRoot = await mountGamepad(STUCK_BOARD, stuckRuntime);
    stuckRuntime.connect(0);
    blurActiveElement();
    stuckRuntime.press(0, 'left');
    stuckRuntime.release(0, 'left');
    expect(textOf(stuckRoot, 'status')).toBe('已结束');
    stuckRuntime.press(0, 'restart');
    stuckRuntime.release(0, 'restart');
    expect(textOf(stuckRoot, 'status')).toBe('进行中');
    expect(textOf(stuckRoot, 'announcer')).toBe(
      announcerMessageFor('2048', 'restart'),
    );
    expect(overlays(stuckRoot).overlay.hidden).toBe(true);
  });

  it('maps Start to P / Escape: pauses and resumes only while playing', async () => {
    const runtime = new FakeGamepadRuntime();
    const root = await mountGamepad(MERGE_BOARD, runtime);
    runtime.connect(0);
    blurActiveElement();

    runtime.press(0, 'pause');
    runtime.release(0, 'pause');
    expect(textOf(root, 'status')).toBe('准备开始');

    runtime.press(0, 'primary');
    runtime.release(0, 'primary');
    runtime.press(0, 'left');
    runtime.release(0, 'left');
    runtime.press(0, 'pause');
    runtime.release(0, 'pause');
    expect(textOf(root, 'status')).toBe('已暂停');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'pause'),
    );

    const pausedBoard = debugState().board;
    runtime.press(0, 'down');
    runtime.release(0, 'down');
    expect(debugState().board).toEqual(pausedBoard);

    runtime.press(0, 'pause');
    runtime.release(0, 'pause');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'announcer')).toBe(
      announcerMessageFor('2048', 'resume'),
    );
  });

  it('triggers a direction once per press edge and ignores the paired tap and release', async () => {
    const runtime = new FakeGamepadRuntime();
    await mountGamepad(SPREAD_BOARD, runtime);
    runtime.connect(0);
    blurActiveElement();
    const move = vi.spyOn(Game2048Engine.prototype, 'move');

    // The shared runtime emits a `press` / `tap` pair for one edge and nothing
    // further while the action stays held; that no-repeat guarantee belongs to
    // `GamepadService` (covered in src/core/gamepad.test.ts), not the view.
    // Here the view must act once on the press and ignore the paired tap and
    // the release edge.
    runtime.press(0, 'left');
    expect(move).toHaveBeenCalledTimes(1);

    runtime.release(0, 'left');
    expect(move).toHaveBeenCalledTimes(1);
    runtime.press(0, 'left');
    expect(move).toHaveBeenCalledTimes(2);
    runtime.release(0, 'left');
    expect(move).toHaveBeenCalledTimes(2);
  });

  it('stops responding to gamepad input after destroy', async () => {
    const runtime = new FakeGamepadRuntime();
    const root = await mountGamepad(MERGE_BOARD, runtime);
    runtime.connect(0);
    runtime.press(0, 'left');
    runtime.release(0, 'left');
    expect(textOf(root, 'status')).toBe('进行中');
    const score = textOf(root, 'score');
    const announcer = textOf(root, 'announcer');
    expect(gamepadHintElements(root)).toHaveLength(1);

    mounted?.handle.destroy();
    mounted = null;
    expect(runtime.subscriberCount).toBe(0);
    expect(gamepadHintElements(root)).toHaveLength(0);

    runtime.press(0, 'restart');
    runtime.release(0, 'restart');
    runtime.press(0, 'left');
    runtime.release(0, 'left');
    runtime.press(0, 'pause');
    runtime.release(0, 'pause');
    expect(textOf(root, 'status')).toBe('进行中');
    expect(textOf(root, 'score')).toBe(score);
    expect(textOf(root, 'announcer')).toBe(announcer);
    root.remove();
  });

  it('stops responding to gamepad input once the route signal aborts', async () => {
    const runtime = new FakeGamepadRuntime();
    const controller = new AbortController();
    const root = await mountGamepad(MERGE_BOARD, runtime, {
      signal: controller.signal,
    });
    runtime.connect(0);
    runtime.press(0, 'left');
    runtime.release(0, 'left');
    const status = textOf(root, 'status');
    const score = textOf(root, 'score');
    const announcer = textOf(root, 'announcer');

    controller.abort();
    expect(runtime.subscriberCount).toBe(0);
    runtime.press(0, 'restart');
    runtime.release(0, 'restart');
    runtime.press(0, 'pause');
    runtime.release(0, 'pause');
    expect(textOf(root, 'status')).toBe(status);
    expect(textOf(root, 'score')).toBe(score);
    expect(textOf(root, 'announcer')).toBe(announcer);
  });

  it('can finish a seeded run from READY using only gamepad input', async () => {
    const runtime = new FakeGamepadRuntime();
    const root = await mountGamepadHash(
      `#/games/2048?debug=1&seed=${CYCLE_START_SEED}`,
      runtime,
    );
    runtime.connect(0);
    runtime.connect(1);
    blurActiveElement();

    const cycle = ['left', 'down', 'left', 'right'] as const;
    for (
      let move = 0;
      move < 400 && textOf(root, 'status') !== '已结束';
      move += 1
    ) {
      const action = cycle[move % cycle.length] ?? 'left';
      runtime.press(0, action);
      runtime.release(0, action);
    }
    expect(textOf(root, 'status')).toBe('已结束');
    expect(textOf(root, 'overlay-kicker')).toBe('GAME OVER');
    expect(overlays(root).overlay.hidden).toBe(false);
    expect(gamepadHintElements(root)).toHaveLength(1);
    await flushBestScoreWrites();
  });

  it('drives play without keyboard events, clicks, new storage keys or network requests', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const webSocketSpy = vi.fn();
    vi.stubGlobal('WebSocket', webSocketSpy);
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const events: string[] = [];
    const record = (event: Event): void => {
      events.push(event.type);
    };
    const types = [
      'keydown',
      'keyup',
      'keypress',
      'click',
      'pointerdown',
      'pointerup',
    ];
    for (const type of types) {
      window.addEventListener(type, record);
    }
    try {
      const runtime = new FakeGamepadRuntime();
      const store = new MemoryStore();
      const root = await mountGamepad(MERGE_BOARD, runtime, { store });
      runtime.connect(0);
      blurActiveElement();

      runtime.press(0, 'primary');
      runtime.release(0, 'primary');
      runtime.press(0, 'left');
      runtime.release(0, 'left');
      runtime.press(0, 'pause');
      runtime.release(0, 'pause');
      runtime.press(0, 'pause');
      runtime.release(0, 'pause');
      runtime.press(0, 'restart');
      runtime.release(0, 'restart');
      runtime.press(0, 'left');
      runtime.release(0, 'left');
      expect(textOf(root, 'status')).toBe('进行中');

      expect(events).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(webSocketSpy).not.toHaveBeenCalled();
      expect(xhrOpen).not.toHaveBeenCalled();

      // Only the existing 2048 run-save and best-score keys are written.
      const allowedKeys = new Set([
        'playground:v1:2048.best.normal',
        'playground:v1:2048.run',
      ]);
      expect(store.sets.length).toBeGreaterThan(0);
      for (const key of store.sets) {
        expect(allowedKeys.has(key), key).toBe(true);
      }
    } finally {
      for (const type of types) {
        window.removeEventListener(type, record);
      }
    }
  });
});

describe('2048 shared view skeleton integration', () => {
  function pressedDifficulties(root: ParentNode): string[] {
    return Array.from(
      root.querySelectorAll<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty]',
      ),
    )
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.dataset.difficulty ?? '');
  }

  it('reinserts the single gamepad hint while a controller stays connected and removes it on destroy', async () => {
    const runtime = new FakeGamepadRuntime();
    const root = await mount(MERGE_BOARD, new MemoryStore(), undefined, runtime);
    runtime.connect(0);
    const hint = root.querySelector<HTMLElement>('[data-testid="gamepad-hint"]');
    if (!hint) {
      throw new Error('Expected the gamepad connection hint');
    }
    hint.remove();

    // A connection event asks the shared helper to reconcile the hint again.
    runtime.connect(1);
    const hints = root.querySelectorAll<HTMLElement>(
      '[data-testid="gamepad-hint"]',
    );
    expect(hints).toHaveLength(1);
    expect(hints[0]?.textContent?.trim()).toBe(gamepadHintFor('2048'));
    expect(hints[0]?.closest('.game-2048-panel')).not.toBeNull();

    closeMounted();
    expect(
      root.querySelectorAll('[data-testid="gamepad-hint"]'),
    ).toHaveLength(0);
    expect(runtime.subscriberCount).toBe(0);
  });

  it('keeps the shared resume entry and difficulty selector tied to the saved round tier', async () => {
    const store = new MemoryStore();
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'hard' },
    };
    let root = await mount(MERGE_BOARD, store, start);
    expect(pressedDifficulties(root)).toEqual(['hard']);
    press('ArrowRight');
    expect(textOf(root, 'status')).toBe('进行中');
    closeMounted();

    root = await mount(MERGE_BOARD, store, start);
    expect(pressedDifficulties(root)).toEqual(['hard']);
    expect(overlays(root).primary.dataset.testid).toBe('run-resume');
    const discard = root.querySelector<HTMLButtonElement>(
      '[data-testid="run-discard"]',
    );
    expect(discard?.hidden).toBe(false);
    expect(
      root.querySelector<HTMLElement>('[data-testid="2048-game"]')?.dataset
        .runSave,
    ).toBe('resume');

    discard?.click();
    expect(pressedDifficulties(root)).toEqual(['hard']);
    expect(overlays(root).primary.dataset.testid).toBeUndefined();
    expect(
      root.querySelector<HTMLElement>('[data-testid="2048-game"]')?.dataset
        .runSave,
    ).toBeUndefined();
  });
});

describe('2048 shared page template wiring', () => {
  const viewSource = readFileSync(
    join(process.cwd(), 'src', 'games', '2048', 'view.ts'),
    'utf8',
  );

  it('composes the page shell, heading, cards, overlay, difficulty and announcer through the shared helpers', async () => {
    await mount(MERGE_BOARD);

    expect(sharedTemplateCalls.shell).toEqual([
      expect.objectContaining({
        className: 'game-2048',
        testId: '2048-game',
        status: 'loading',
        headingHtml: expect.stringContaining('2048'),
        contentHtml: expect.stringContaining('data-testid="2048-stage"'),
      }),
    ]);
    expect(sharedTemplateCalls.heading).toEqual([
      {
        prefix: 'game-2048',
        eyebrow: '2D · 益智 · Canvas 2D',
        title: '2048',
        englishTitle: 'Twenty Forty-Eight',
        stats: [
          { label: '得分', value: '0', testId: 'score' },
          { label: '最高分', value: '0', testId: 'best' },
          { label: '状态', value: '准备开始', testId: 'status' },
        ],
      },
    ]);
    expect(sharedTemplateCalls.panel).toEqual([
      expect.objectContaining({ kicker: 'CONTROLS', title: '操作' }),
      expect.objectContaining({ kicker: 'STATUS', title: '本局' }),
      expect.objectContaining({
        kicker: 'DIFFICULTY',
        title: '难度',
        className: 'game-2048-difficulty',
        titleId: 'game-2048-difficulty-title',
        testId: 'difficulty-selector',
        role: 'group',
      }),
    ]);
    expect(sharedTemplateCalls.overlay).toEqual([
      expect.objectContaining({
        prefix: 'game-2048',
        kicker: 'LOADING',
        title: '正在准备棋盘',
        body: '引擎加载中，马上开始。',
        actionsHtml: expect.stringContaining(
          'data-action="primary" disabled>开始游戏</button>',
        ),
      }),
    ]);
    expect(
      (sharedTemplateCalls.overlay[0] as { actionsHtml?: string })
        .actionsHtml,
    ).toContain('data-testid="run-discard" hidden>重新开始</button>');
    expect(sharedTemplateCalls.difficulty).toEqual([
      [null, 'button button--ghost game-2048-difficulty-button', { testIds: false }],
    ]);
    expect(sharedTemplateCalls.announcer).toBe(1);
  });

  it('keeps the rendered heading, cards, overlay, difficulty and announcer DOM contract', async () => {
    const root = await mount(MERGE_BOARD);

    const shell = root.querySelector<HTMLElement>('[data-testid="2048-game"]');
    expect(shell?.tagName).toBe('SECTION');
    expect(shell?.className).toBe('game-2048');
    expect(shell?.dataset.status).toBe('ready');
    expect(
      [...(shell?.children ?? [])].map((child) => child.className),
    ).toEqual(['game-heading', 'game-2048-layout']);

    const heading = root.querySelector<HTMLElement>('.game-heading');
    expect(
      [...(heading?.children ?? [])].map((child) => child.tagName),
    ).toEqual(['A', 'DIV', 'DL']);
    expect(
      heading?.querySelector<HTMLAnchorElement>('.back-link')?.getAttribute(
        'href',
      ),
    ).toBe('#/');
    expect(
      heading
        ?.querySelector('.eyebrow')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim(),
    ).toBe('2D · 益智 · Canvas 2D');
    expect(
      heading?.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim(),
    ).toBe('2048 Twenty Forty-Eight');
    const hud = heading?.querySelector<HTMLElement>('.game-2048-hud');
    expect(hud?.getAttribute('aria-label')).toBe('游戏数据');
    expect(
      [...(hud?.querySelectorAll<HTMLElement>('.game-2048-stat') ?? [])].map(
        (stat) => ({
          label: stat.querySelector('dt')?.textContent?.trim() ?? '',
          testId: stat.querySelector('dd')?.dataset.testid ?? '',
          value: stat.querySelector('dd')?.textContent?.trim() ?? '',
        }),
      ),
    ).toEqual([
      { label: '得分', testId: 'score', value: '0' },
      { label: '最高分', testId: 'best', value: '0' },
      { label: '状态', testId: 'status', value: '准备开始' },
    ]);

    const aside = root.querySelector<HTMLElement>('aside.game-2048-panel');
    expect(aside?.getAttribute('aria-label')).toBe('操作与状态');
    const cards = [...(aside?.children ?? [])].filter((child) =>
      child.classList.contains('panel-card'),
    );
    expect(
      cards.map((card) => ({
        kicker: card.querySelector('.panel-kicker')?.textContent?.trim() ?? '',
        title: card.querySelector('h2')?.textContent?.trim() ?? '',
      })),
    ).toEqual([
      { kicker: 'CONTROLS', title: '操作' },
      { kicker: 'STATUS', title: '本局' },
      { kicker: 'DIFFICULTY', title: '难度' },
    ]);
    const difficulty = cards[2];
    expect(difficulty?.className).toBe('panel-card game-2048-difficulty');
    expect(difficulty?.getAttribute('data-testid')).toBe(
      'difficulty-selector',
    );
    expect(difficulty?.getAttribute('role')).toBe('group');
    expect(difficulty?.getAttribute('aria-labelledby')).toBe(
      'game-2048-difficulty-title',
    );
    expect(difficulty?.querySelector('h2')?.id).toBe(
      'game-2048-difficulty-title',
    );
    const buttons = [
      ...(difficulty?.querySelectorAll<HTMLButtonElement>(
        'button[data-difficulty]',
      ) ?? []),
    ];
    expect(buttons.map((button) => button.dataset.difficulty)).toEqual([
      'easy',
      'normal',
      'hard',
    ]);
    expect(buttons.map((button) => button.textContent)).toEqual([
      '简单',
      '普通',
      '困难',
    ]);
    expect(buttons.map((button) => button.dataset.testid)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(buttons.map((button) => button.type)).toEqual([
      'button',
      'button',
      'button',
    ]);
    expect(
      buttons.every((button) =>
        button.classList.contains('game-2048-difficulty-button'),
      ),
    ).toBe(true);

    const overlay = root.querySelector<HTMLElement>(
      '.game-2048-stage > [data-testid="overlay"]',
    );
    expect(overlay?.className).toBe('game-2048-overlay');
    expect(overlay?.getAttribute('role')).toBe('group');
    expect(overlay?.getAttribute('aria-labelledby')).toBe(
      'game-2048-overlay-title',
    );
    expect(overlay?.querySelector('.game-2048-overlay-card')).not.toBeNull();
    expect(
      overlay?.querySelector('[data-testid="overlay-title"]')?.id,
    ).toBe('game-2048-overlay-title');
    expect(
      overlay?.querySelector('[data-testid="overlay-kicker"]')?.className,
    ).toBe('panel-kicker');
    expect(
      overlay?.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.className,
    ).toBe('game-2048-overlay-body');
    const overlayScore = overlay?.querySelector<HTMLElement>(
      '[data-testid="overlay-score"]',
    );
    expect(overlayScore?.className).toBe('game-2048-overlay-score');
    expect(overlayScore?.hidden).toBe(true);
    const actionButtons = [
      ...(overlay?.querySelectorAll<HTMLButtonElement>(
        '[data-testid="overlay-actions"] > button',
      ) ?? []),
    ];
    expect(actionButtons.map((button) => button.dataset.action)).toEqual([
      'primary',
      'run-discard',
    ]);
    expect(actionButtons.map((button) => button.textContent?.trim())).toEqual([
      '开始游戏',
      '重新开始',
    ]);
    expect(actionButtons[1]?.hidden).toBe(true);

    const announcer = root.querySelector<HTMLElement>(
      '[data-testid="announcer"]',
    );
    expect(announcer?.tagName).toBe('P');
    expect(announcer?.className).toBe('sr-only');
    expect(announcer?.getAttribute('aria-live')).toBe('polite');
    expect(announcer?.parentElement).toBe(aside);
    expect(aside?.lastElementChild).toBe(announcer);
    expect(
      announcer?.previousElementSibling?.classList.contains('game-2048-hint'),
    ).toBe(true);
  });

  it('drops the local duplicate markup and wires the shared helpers', () => {
    for (const name of [
      'announcerHtml',
      'difficultyButtonsHtml',
      'gameHeadingHtml',
      'gameOverlayHtml',
      'gamePageShellHtml',
      'panelCardHtml',
    ]) {
      expect(viewSource).toMatch(
        new RegExp(
          `import \\{[^}]*\\b${name}\\b[^}]*\\} from '\\.\\./game-view-shared';`,
        ),
      );
    }
    for (const removed of [
      'const VIEW_HTML',
      'const DIFFICULTY_SELECTOR_HTML',
      '<section class="game-2048"',
      '<div class="game-heading">',
      '<div class="game-heading-copy">',
      '<dl class="game-2048-hud"',
      '<div class="game-2048-stat"',
      '<div class="panel-card',
      '<p class="panel-kicker">',
      '<div class="game-2048-overlay"',
      '<div class="game-2048-overlay-card">',
      '<p class="game-2048-overlay-body"',
      '<div class="game-2048-overlay-actions"',
      '<p class="sr-only" data-testid="announcer"',
      'DIFFICULTY_LABELS',
    ]) {
      expect(viewSource).not.toContain(removed);
    }
  });
});
