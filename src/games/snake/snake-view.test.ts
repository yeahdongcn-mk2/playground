// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioService, SoundEvent } from '../../core/audio';
import type { Canvas2DConfig } from '../../engine/canvas2d';
import type {
  GamepadEvent,
  GamepadListener,
  GamepadRuntime,
  GamepadSubscriptionOptions,
} from '../../core/gamepad';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import {
  BEST_SCORE_LOCK_NAME,
  getBestScoreLockStatus,
  resetBestScoreLockStatus,
  subscribeBestScoreLockStatus,
  type BestScoreLockManager,
  type BestScoreLockStatus,
} from '../../share/best-score-lock';
import { decodeChallengeLink } from '../../share/challenge-link';
import { ACHIEVEMENT_PROGRESS_STORAGE_KEY } from '../../share/achievements';
import { dailyGameId } from '../../share/daily';
import {
  DAILY_RECORD_STORAGE_KEY,
  createDailyRecords,
  type DailyRecordEntry,
} from '../../share/daily-record';
import type { ReportCard } from '../../share/report-card';
import {
  createReportHistory,
  type ReportHistoryEntry,
} from '../../share/report-history';
import {
  createSeededRng,
  SnakeEngine,
  type SnakeEngineSnapshot,
  type SnakeSnapshot,
  type StepResult,
} from './engine';
import { snakeConfigForDifficulty } from './difficulty';
import type { SnakeScene, SnakeSceneCallbacks } from './scene';
import { SnakeDuel } from './duel';
import {
  DUEL_CLASS_NAMES,
  DUEL_TEST_IDS,
} from './duel-view-contract';
import {
  DUEL_ACTION_LABELS,
  DUEL_ENTRY_LABEL,
  DUEL_PLAYER_LABELS,
  DUEL_RESULT_LABELS,
} from './duel-view-copy';
import {
  keyboardKeycapFor,
  keyboardKeycapsFor,
} from '../../share/keyboard-controls';
import {
  gamepadControlsFor,
  gamepadHintFor,
  type GamepadAction,
} from '../../share/gamepad-controls';
import { formatReportTimeLabel } from '../report-save-action';
import { mountSnake } from './snake-view';

/**
 * The Canvas 2D runtime and scene are replaced with recording stand-ins so the
 * view can run in jsdom: the tests hold the real engine and drive the scene's
 * callbacks exactly like the runtime would on a frame. The fake runtime also
 * mirrors the real window keydown/keyup bridge so listener cleanup is observable.
 * The shared PNG renderer is replaced too, because jsdom has no Canvas 2D
 * context; the shared action's own test covers the bitmap, and these tests
 * cover which summary the view hands it.
 */
const harness = vi.hoisted(() => ({
  scenes: [] as Array<unknown>,
  exportedCards: [] as Array<unknown>,
  forwardKeys: false,
}));

const runtimeState = vi.hoisted(() => ({
  config: null as Canvas2DConfig | null,
  pause: null as ReturnType<typeof vi.fn> | null,
  resume: null as ReturnType<typeof vi.fn> | null,
  destroy: null as ReturnType<typeof vi.fn> | null,
  waiters: [] as Array<(config: Canvas2DConfig) => void>,
  createError: null as Error | null,
  returnMissingRuntime: false,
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

vi.mock('./scene', async () => {
  const actual = await vi.importActual<typeof import('./scene')>('./scene');
  return {
    SnakeScene: class {
      readonly callbacks: SnakeSceneCallbacks;
      /** Fields read by the real keyboard handler when forwardKeys is enabled. */
      readonly disposed = false;
      readonly handledKeyEvents = new WeakSet<KeyboardEvent>();
      readonly attach = vi.fn();
      readonly update = vi.fn();
      readonly resize = vi.fn();
      readonly keyDown = vi.fn((event: KeyboardEvent): void => {
        if (harness.forwardKeys) {
          actual.SnakeScene.prototype.keyDown.call(
            this as unknown as SnakeScene,
            event,
          );
        }
      });
      readonly keyUp = vi.fn();
      readonly pointerDown = vi.fn();
      readonly pointerMove = vi.fn();
      readonly pointerUp = vi.fn();
      readonly pointerLeave = vi.fn();
      readonly resetRunState = vi.fn();
      readonly readTiming = vi.fn(() => ({ accumulator: 0 }));
      readonly restoreTiming = vi.fn();
      readonly requestFixedTicks = vi.fn();
      readonly destroy = vi.fn();
      readonly notifyReady = vi.fn((): void => {
        this.callbacks.onReady?.();
      });

      constructor(engine: unknown, callbacks: SnakeSceneCallbacks) {
        this.callbacks = callbacks;
        harness.scenes.push({ engine, callbacks, scene: this });
      }
    },
  };
});

vi.mock('../../engine/canvas2d', () => ({
  cssColor: (color: number, alpha = 1): string =>
    `rgba(${(color >> 16) & 0xff}, ${(color >> 8) & 0xff}, ${color & 0xff}, ${alpha})`,
  createCanvas2D: (config: Canvas2DConfig) => {
    if (runtimeState.createError) {
      throw runtimeState.createError;
    }
    if (runtimeState.returnMissingRuntime) {
      runtimeState.config = config;
      for (const resolve of runtimeState.waiters.splice(0)) {
        resolve(config);
      }
      return undefined;
    }
    const canvas = document.createElement('canvas');
    canvas.setAttribute('data-testid', 'snake-canvas');
    config.parent.appendChild(canvas);
    const onKeyDown = (event: KeyboardEvent): void => config.onKeyDown?.(event);
    const onKeyUp = (event: KeyboardEvent): void => config.onKeyUp?.(event);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    const pause = vi.fn();
    const resume = vi.fn();
    const destroy = vi.fn((): void => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      canvas.remove();
    });
    runtimeState.config = config;
    runtimeState.pause = pause;
    runtimeState.resume = resume;
    runtimeState.destroy = destroy;
    // The real runtime sizes synchronously in its constructor and reports ready
    // only after its first painted frame.
    config.onResize?.({ width: 480, height: 480 });
    for (const resolve of runtimeState.waiters.splice(0)) {
      resolve(config);
    }
    return {
      canvas,
      width: 480,
      height: 480,
      pause,
      resume,
      destroy,
      clear: vi.fn(),
      drawRoundedRect: vi.fn(),
      drawRect: vi.fn(),
      drawCircle: vi.fn(),
      drawEllipse: vi.fn(),
    };
  },
}));

vi.mock('../../share/report-card-renderer', () => ({
  exportReportCardPng: (card: unknown): Promise<Blob> => {
    harness.exportedCards.push(card);
    return Promise.resolve(new Blob(['png'], { type: 'image/png' }));
  },
}));

/** Comments removed, so prose cannot satisfy a declaration assertion. */
const SNAKE_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'snake', 'snake.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

/** The shared save action owns the 44px touch target for its button. */
const SHARED_SAVE_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'report-save-action.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

interface SceneSpies {
  readonly attach: ReturnType<typeof vi.fn>;
  readonly update: ReturnType<typeof vi.fn>;
  readonly resize: ReturnType<typeof vi.fn>;
  readonly keyDown: ReturnType<typeof vi.fn>;
  readonly keyUp: ReturnType<typeof vi.fn>;
  readonly pointerDown: ReturnType<typeof vi.fn>;
  readonly pointerMove: ReturnType<typeof vi.fn>;
  readonly pointerUp: ReturnType<typeof vi.fn>;
  readonly pointerLeave: ReturnType<typeof vi.fn>;
  readonly resetRunState: ReturnType<typeof vi.fn>;
  readonly readTiming: ReturnType<typeof vi.fn>;
  readonly restoreTiming: ReturnType<typeof vi.fn>;
  readonly requestFixedTicks: ReturnType<typeof vi.fn>;
  readonly destroy: ReturnType<typeof vi.fn>;
  readonly notifyReady: ReturnType<typeof vi.fn>;
}

interface CapturedScene {
  readonly engine: SnakeEngine;
  readonly callbacks: SnakeSceneCallbacks;
  readonly scene: SceneSpies;
}

interface MountedView {
  readonly root: HTMLElement;
  readonly handle: GameHandle;
  readonly scene: CapturedScene;
}

class MemoryStore implements KeyValueStore {
  readonly values = new Map<string, string>();
  readonly sets: string[] = [];
  readonly removes: string[] = [];

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.sets.push(key);
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.removes.push(key);
    this.values.delete(key);
  }
}

/**
 * Injected fake gamepad runtime: no hardware, no browser Gamepad API. It emits
 * the same connection / action shapes as `GamepadService` (press + tap on a
 * new press edge, one release on release, filtered by the subscribed game id).
 * Like `GamepadService.subscribe()`, subscribing polls immediately and emits a
 * connection event for every controller that is already connected.
 */
class FakeGamepadRuntime implements GamepadRuntime {
  readonly subscriptions: Array<{
    readonly listener: GamepadListener;
    readonly options: GamepadSubscriptionOptions;
    active: boolean;
  }> = [];
  private readonly connected: number[] = [];
  private readonly held = new Map<number, Set<GamepadAction>>();

  subscribe(
    listener: GamepadListener,
    options: GamepadSubscriptionOptions = {},
  ): () => void {
    const record = { listener, options, active: true };
    this.subscriptions.push(record);
    for (const index of this.connectedIndices()) {
      this.emit({
        type: 'connection',
        index,
        connected: true,
        connectedIndices: this.connectedIndices(),
      });
    }
    return () => {
      record.active = false;
    };
  }

  isPressed(index: number, action: GamepadAction): boolean {
    return this.held.get(index)?.has(action) ?? false;
  }

  pressedActions(index: number): readonly GamepadAction[] {
    const held = this.held.get(index);
    return held === undefined ? Object.freeze([]) : Object.freeze([...held]);
  }

  connectedIndices(): readonly number[] {
    return Object.freeze([...this.connected].sort((a, b) => a - b));
  }

  destroy(): void {
    this.connected.length = 0;
    this.held.clear();
    for (const subscription of this.subscriptions) {
      subscription.active = false;
    }
  }

  activeListenerCount(): number {
    return this.subscriptions.filter((subscription) => subscription.active)
      .length;
  }

  connect(index: number): void {
    if (!this.connected.includes(index)) {
      this.connected.push(index);
    }
    this.emit({
      type: 'connection',
      index,
      connected: true,
      connectedIndices: this.connectedIndices(),
    });
  }

  disconnect(index: number): void {
    const position = this.connected.indexOf(index);
    if (position >= 0) {
      this.connected.splice(position, 1);
    }
    for (const action of this.pressedActions(index)) {
      this.release(index, action);
    }
    this.emit({
      type: 'connection',
      index,
      connected: false,
      connectedIndices: this.connectedIndices(),
    });
  }

  /** Start a fresh press edge; holding does not repeat until `release`. */
  press(index: number, action: GamepadAction): void {
    let held = this.held.get(index);
    if (held === undefined) {
      held = new Set<GamepadAction>();
      this.held.set(index, held);
    }
    if (held.has(action)) {
      return;
    }
    held.add(action);
    this.emit({
      type: 'action',
      index,
      action,
      phase: 'press',
      pressed: true,
    });
    this.emit({
      type: 'action',
      index,
      action,
      phase: 'tap',
      pressed: true,
    });
  }

  release(index: number, action: GamepadAction): void {
    const held = this.held.get(index);
    if (held === undefined || !held.delete(action)) {
      return;
    }
    this.emit({
      type: 'action',
      index,
      action,
      phase: 'release',
      pressed: false,
    });
  }

  private emit(event: GamepadEvent): void {
    for (const subscription of this.subscriptions) {
      if (!subscription.active) {
        continue;
      }
      if (event.type === 'action') {
        const gameId = subscription.options.gameId;
        if (
          gameId !== undefined &&
          !gamepadControlsFor(gameId).some(
            (control) => control.action === event.action,
          )
        ) {
          continue;
        }
      }
      subscription.listener(event);
    }
  }
}

/** Press and release one action like a complete standard-gamepad tap. */
function tapGamepadAction(
  gamepad: FakeGamepadRuntime,
  index: number,
  action: GamepadAction,
): void {
  gamepad.press(index, action);
  gamepad.release(index, action);
}

function gamepadHintElement(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-testid="gamepad-hint"]');
}

/**
 * Web Locks stand-in that holds every request until the test releases it, so
 * the view's pending-write races (duplicate syncs, tier switch, restart, game
 * over, destroy) are deterministic.
 */
class ControllableLockManager implements BestScoreLockManager {
  /** Every lock name requested, in call order (pending requests included). */
  readonly requestedNames: string[] = [];
  /** Requests not released yet. */
  readonly requests: Array<{
    readonly name: string;
    readonly callback: () => unknown | Promise<unknown>;
    readonly resolve: (value: unknown) => void;
    readonly reject: (reason?: unknown) => void;
  }> = [];

  /** Resolutions of callbacks that ran while their request stayed unresolved. */
  private readonly heldResolutions: Array<() => void> = [];

  request<T>(name: string, callback: () => T | Promise<T>): Promise<T> {
    this.requestedNames.push(name);
    return new Promise<T>((resolve, reject) => {
      this.requests.push({
        name,
        callback: callback as () => unknown | Promise<unknown>,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
    });
  }

  /** Run the next queued callback but keep its request promise unresolved. */
  async runNextCallback(): Promise<void> {
    const pending = this.requests.shift();
    if (!pending) {
      throw new Error('Expected a pending Web Locks request');
    }
    try {
      const outcome = await pending.callback();
      this.heldResolutions.push(() => pending.resolve(outcome));
    } catch (error) {
      this.heldResolutions.push(() => pending.reject(error));
    }
  }

  /** Resolve the request whose callback was run by `runNextCallback`. */
  resolveNext(): void {
    const settle = this.heldResolutions.shift();
    if (!settle) {
      throw new Error('Expected a held Web Locks resolution');
    }
    settle();
  }

  async releaseNext(): Promise<void> {
    await this.runNextCallback();
    this.resolveNext();
  }
}

/** Web Locks stand-in whose request promise rejects before the callback runs. */
class RejectingLockManager implements BestScoreLockManager {
  readonly requests: string[] = [];

  request<T>(name: string): Promise<T> {
    this.requests.push(name);
    return Promise.reject(new Error('lock request denied'));
  }
}

/** Drain the promise chain of an async best-score write and its view callback. */
async function flushBestScoreWrites(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) {
    await Promise.resolve();
  }
}

const NOW = new Date(2026, 11, 4, 10, 0, 0).getTime();
const HIGH_SCORE_KEY = 'playground:v1:snake.highscore';
const RUN_SAVE_KEY = 'playground:v1:snake.run';

/** Storage writes other than the new resume save, preserving old assertions. */
function nonRunSaveWrites(): string[] {
  return store.sets.filter((key) => key !== RUN_SAVE_KEY);
}
const BEST_SCORE_KEYS = {
  easy: 'playground:v1:snake.best.easy',
  normal: 'playground:v1:snake.best.normal',
  hard: 'playground:v1:snake.best.hard',
} as const;

let mounted: MountedView | null = null;
let clickedAnchors: HTMLAnchorElement[] = [];
let services: GameServices;
let store: MemoryStore;
let audio: RecordingAudio;

/** Observable AudioService double: records every event the view plays. */
class RecordingAudio {
  readonly played: SoundEvent[] = [];
  readonly unlock = vi.fn();
  readonly play = vi.fn((event: SoundEvent) => {
    this.played.push(event);
  });
  get enabled(): boolean {
    throw new Error('the snake view must not read audio.enabled');
  }
}

function createServices(current: RecordingAudio = audio): GameServices {
  return {
    storage: new StorageService(store),
    audio: current as unknown as AudioService,
    reduceMotion: true,
  };
}

function createServicesWithGamepad(gamepad: GamepadRuntime): GameServices {
  return { ...createServices(audio), gamepad };
}

/** Every sound event the mounted view asked the AudioService stub to play. */
function playedEvents(): SoundEvent[] {
  return [...audio.played];
}

/** Forget earlier sounds so a later action is the only recorded event. */
function clearPlayedEvents(): void {
  audio.played.length = 0;
  audio.play.mockClear();
  audio.unlock.mockClear();
}

function sceneState(): CapturedScene {
  const captured = harness.scenes.at(-1) as CapturedScene | undefined;
  if (!captured) {
    throw new Error('the snake view should construct one scene');
  }
  return captured;
}

function prepareRuntimeConfig(): Promise<Canvas2DConfig> {
  // A fresh mount must wait for its own runtime config, not the previous
  // test's still-resolved one.
  runtimeState.config = null;
  runtimeState.pause = null;
  runtimeState.resume = null;
  runtimeState.destroy = null;
  return new Promise<Canvas2DConfig>((resolve) => {
    runtimeState.waiters.push(resolve);
  });
}

async function beginMount(
  root: HTMLElement,
  signal: AbortSignal,
  start?: GameStart,
  hash = '#/games/snake?debug=1',
): Promise<{ config: Canvas2DConfig; promise: Promise<GameHandle> }> {
  window.location.hash = hash;
  const configPromise = prepareRuntimeConfig();
  const promise = mountSnake(root, services, signal, start);
  const config = await new Promise<Canvas2DConfig>((resolve, reject) => {
    configPromise.then(resolve);
    promise.then(
      () => {
        reject(new Error('the snake view mounted without creating a Canvas 2D runtime'));
      },
      (error: unknown) => {
        reject(error);
      },
    );
  });
  return { config, promise };
}

async function mount(
  hash = '#/games/snake?debug=1',
  start?: GameStart,
): Promise<MountedView> {
  const root = document.createElement('div');
  document.body.append(root);
  const { config, promise } = await beginMount(
    root,
    new AbortController().signal,
    start,
    hash,
  );
  // Simulate the runtime's first painted frame and its ready handshake.
  config.onUpdate?.(16, 16);
  config.onReady?.();
  const handle = await promise;
  const view = { root, handle, scene: sceneState() };
  mounted = view;
  return view;
}

interface ListenerTracker {
  windowCount(type: string): number;
  documentCount(type: string): number;
}

function trackListeners(): ListenerTracker {
  const windowAdd = vi.spyOn(window, 'addEventListener');
  const windowRemove = vi.spyOn(window, 'removeEventListener');
  const documentAdd = vi.spyOn(document, 'addEventListener');
  const documentRemove = vi.spyOn(document, 'removeEventListener');
  const count = (
    add: { mock: { calls: ReadonlyArray<readonly unknown[]> } },
    remove: { mock: { calls: ReadonlyArray<readonly unknown[]> } },
    type: string,
  ): number =>
    add.mock.calls.filter((call) => call[0] === type).length -
    remove.mock.calls.filter((call) => call[0] === type).length;
  return {
    windowCount: (type) => count(windowAdd, windowRemove, type),
    documentCount: (type) => count(documentAdd, documentRemove, type),
  };
}

function button(root: HTMLElement, selector: string): HTMLButtonElement {
  const element = root.querySelector<HTMLButtonElement>(selector);
  if (!element) {
    throw new Error(`Expected button ${selector}`);
  }
  return element;
}

function press(element: HTMLButtonElement): void {
  // Dispatch instead of `.click()` because the anchor download is stubbed on
  // HTMLElement.prototype and must not swallow the view's real click listener.
  element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}

function saveButtons(root: HTMLElement): HTMLButtonElement[] {
  return Array.from(
    root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="report-save-button"]',
    ),
  );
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

function overlayActions(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-testid="overlay-actions"]');
}

function overlayTitle(root: HTMLElement): string {
  return root.querySelector<HTMLElement>('[data-testid="overlay-title"]')
    ?.textContent ?? '';
}

function announcerText(root: HTMLElement): string {
  return root.querySelector<HTMLElement>('[data-testid="announcer"]')
    ?.textContent ?? '';
}

/** Advance exactly one real engine tick and notify the view like the scene does. */
function stepOnce(scene: CapturedScene): StepResult {
  const result = scene.engine.step();
  scene.callbacks.onStep(result);
  return result;
}

/** Step the real engine until it reports game over, calling the view's hook. */
function dieAgainstTopWall(scene: CapturedScene): void {
  scene.engine.turn('up');
  for (let step = 0; step < 100; step += 1) {
    if (scene.engine.currentStatus !== 'running') {
      break;
    }
    const result: StepResult = scene.engine.step();
    scene.callbacks.onStep(result);
  }
  expect(scene.engine.currentStatus).toBe('gameover');
}

/**
 * `Math.random()` value that makes the view's next `nextSeed()` draw return
 * `seed`: the view hashes `Date.now() ^ floor(Math.random() * 0xffffffff)`
 * under the fake clock, so solve that expression for the random draw.
 */
function randomForSeed(seed: number): number {
  return (((Date.now() ^ seed) >>> 0) + 0.5) / 0xffffffff;
}

/** Flush the click handler's export promise and its deferred URL release. */
async function settleSave(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

function exportedCard(index: number): ReportCard {
  const card = harness.exportedCards[index] as ReportCard | undefined;
  if (!card) {
    throw new Error(`Expected exported card #${index}`);
  }
  return card;
}

/** Read the report history the view wrote, through a fresh instance. */
function history(): ReportHistoryEntry[] {
  return createReportHistory(new StorageService(store)).list();
}

/** A fixed date whose daily rotation is snake. */
const DAILY_DATE = '1970-01-01';
const DAILY_KEY = `playground:v1:${DAILY_RECORD_STORAGE_KEY}`;

/** A deterministic daily start for the snake rotation. */
function dailyStart(): GameStart {
  return { seed: 7_777_001, config: { difficulty: 'normal' }, daily: DAILY_DATE };
}

/** Read the daily check-ins the view wrote, through a fresh instance. */
function dailyRecords(): DailyRecordEntry[] {
  return createDailyRecords(new StorageService(store)).list();
}

/** Raw stored daily payload, for the first-write-wins byte comparison. */
function rawDaily(): string | null {
  return store.values.get(DAILY_KEY) ?? null;
}

const ACHIEVEMENT_KEY = `playground:v1:${ACHIEVEMENT_PROGRESS_STORAGE_KEY}`;

interface StoredAchievementProgress {
  version: number;
  plays: Record<string, number>;
  dailyDays: number;
}

/** Seed one validated achievement payload before mounting the view. */
function seedAchievementProgress(
  plays: Partial<Record<string, number>> = {},
  dailyDays = 0,
): void {
  store.setItem(
    ACHIEVEMENT_KEY,
    JSON.stringify({ version: 1, plays, dailyDays }),
  );
}

function storedAchievementProgress(): StoredAchievementProgress {
  const raw = store.values.get(ACHIEVEMENT_KEY);
  if (raw === undefined) {
    throw new Error('expected stored achievement progress');
  }
  return JSON.parse(raw) as StoredAchievementProgress;
}

function achievementFeedbacks(root: HTMLElement): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>(
      '[data-testid="achievement-feedback"]',
    ),
  ];
}

function unlockedAchievementIds(root: HTMLElement): string[] {
  return [
    ...root.querySelectorAll<HTMLElement>(
      '[data-testid^="achievement-unlocked-"]',
    ),
  ].map(
    (item) =>
      item.dataset.testid?.slice('achievement-unlocked-'.length) ?? '',
  );
}

function achievementNextText(root: HTMLElement): string {
  return (
    root.querySelector<HTMLElement>('[data-testid="achievement-next"]')
      ?.textContent ?? ''
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  harness.scenes.length = 0;
  harness.exportedCards.length = 0;
  harness.forwardKeys = false;
  runtimeState.config = null;
  runtimeState.pause = null;
  runtimeState.resume = null;
  runtimeState.destroy = null;
  runtimeState.waiters.length = 0;
  runtimeState.createError = null;
  runtimeState.returnMissingRuntime = false;
  clickedAnchors = [];
  sharedTemplateCalls.shell.length = 0;
  sharedTemplateCalls.heading.length = 0;
  sharedTemplateCalls.panel.length = 0;
  sharedTemplateCalls.overlay.length = 0;
  sharedTemplateCalls.difficulty.length = 0;
  sharedTemplateCalls.announcer = 0;
  store = new MemoryStore();
  audio = new RecordingAudio();
  services = createServices(audio);
  resetBestScoreLockStatus();

  // jsdom has no object URL support, and a real anchor click would attempt a
  // navigation. Record the synthetic download instead.
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => 'blob:snake-report'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  vi.spyOn(HTMLElement.prototype, 'click').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this instanceof HTMLAnchorElement) {
      clickedAnchors.push(this);
    }
  });
});

afterEach(() => {
  mounted?.handle.destroy();
  mounted?.root.remove();
  mounted = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.location.hash = '';
  Reflect.deleteProperty(URL, 'createObjectURL');
  Reflect.deleteProperty(URL, 'revokeObjectURL');
});

describe('snake terminal report save action', () => {
  it('shows no save button while ready, running or paused', async () => {
    const { root } = await mount();
    expect(saveButtons(root)).toHaveLength(0);

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(sceneState().engine.currentStatus).toBe('running');
    expect(saveButtons(root)).toHaveLength(0);
    expect(overlayActions(root)?.classList.contains('snake-overlay-actions--split'))
      .toBe(false);

    press(button(root, '[data-action="pause"]'));
    expect(sceneState().engine.currentStatus).toBe('paused');
    expect(overlayTitle(root)).toBe('已暂停');
    expect(saveButtons(root)).toHaveLength(0);
  });

  it('adds exactly one 1080×1440 save action on game over and exports the round', async () => {
    // Pin the fruit away from the straight-up death path: a random first fruit
    // landing on (10,9)…(10,0) would be eaten and change score/title.
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    const buttons = saveButtons(root);
    expect(buttons).toHaveLength(1);
    expect(root.querySelectorAll('[data-testid="report-save-action"]')).toHaveLength(
      1,
    );
    expect(overlayTitle(root)).toBe('撞上了');
    expect(overlayActions(root)?.classList.contains('snake-overlay-actions--split'))
      .toBe(true);
    // "再来一局", exactly one save action, one challenge action and one
    // achievement feedback block, in that order.
    const actions = overlayActions(root)?.children;
    expect(actions).toHaveLength(4);
    expect(actions?.[0]).toBe(
      button(root, '[data-testid="overlay"] [data-action="primary"]'),
    );
    expect(
      actions?.[1]?.querySelector('[data-testid="report-save-button"]'),
    ).not.toBeNull();
    expect(
      actions?.[2]?.querySelector('[data-testid="challenge-button"]'),
    ).not.toBeNull();
    expect(
      actions?.[3]?.matches('[data-testid="achievement-feedback"]'),
    ).toBe(true);
    // The terminal overlay still moves focus to the primary replay action.
    expect(document.activeElement).toBe(
      button(root, '[data-testid="overlay"] [data-action="primary"]'),
    );

    const label = buttons[0]?.getAttribute('aria-label') ?? '';
    expect(label).toContain('保存战报');
    expect(label).toContain('1080×1440');
    expect(label).toContain('PNG');
    buttons[0]?.focus();
    expect(document.activeElement).toBe(buttons[0]);

    press(buttons[0] as HTMLButtonElement);
    await settleSave();

    expect(harness.exportedCards).toHaveLength(1);
    expect(exportedCard(0)).toMatchObject({
      gameId: 'snake',
      gameTitle: '贪食蛇',
      result: 'lost',
      primaryNumber: 0,
      timeLabel: formatReportTimeLabel(new Date(NOW)),
    });
    expect(clickedAnchors).toHaveLength(1);
    expect(clickedAnchors[0]?.download).toMatch(/^report-card-snake-\d+\.png$/);
    expect(clickedAnchors[0]?.getAttribute('href')).toBe('blob:snake-report');
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:snake-report');
    expect(announcerText(root)).toBe('战报已保存');
  });

  it('downloads without issuing any network request', async () => {
    const fetchSpy = vi.fn();
    const socketSpy = vi.fn();
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('WebSocket', socketSpy);
    try {
      const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');

      press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
      dieAgainstTopWall(scene);
      press(saveButtons(root)[0] as HTMLButtonElement);
      await settleSave();

      expect(announcerText(root)).toBe('战报已保存');
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(socketSpy).not.toHaveBeenCalled();
      expect(xhrOpen).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps one button and the settlement time across repeated terminal syncs', async () => {
    const { root, scene } = await mount();
    const firstLabel = formatReportTimeLabel(new Date(NOW));

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    const saveButton = saveButtons(root)[0];
    expect(saveButton).toBeDefined();

    // A later terminal sync (visibility change, duplicate step callback, ...)
    // must reuse the action created at settlement, not recreate it at a new
    // time or append a second button.
    vi.setSystemTime(NOW + 60_000);
    for (let repeat = 0; repeat < 3; repeat += 1) {
      scene.callbacks.onStep('idle');
    }
    expect(saveButtons(root)).toHaveLength(1);
    expect(saveButtons(root)[0]).toBe(saveButton);

    // A user who tabbed to the save action keeps focus there across the
    // duplicate terminal sync; only entering the terminal state moves focus.
    saveButton?.focus();
    scene.callbacks.onStep('idle');
    expect(document.activeElement).toBe(saveButton);

    press(saveButton as HTMLButtonElement);
    await settleSave();
    expect(harness.exportedCards).toHaveLength(1);
    expect(exportedCard(0).timeLabel).toBe(firstLabel);
  });

  it('clears the action on restart and exports a fresh summary next round', async () => {
    store.setItem(HIGH_SCORE_KEY, '70');
    // The fixed first fruit sits directly in front of the starting snake, so
    // round one can score while round two dies immediately with score 0. The
    // seed pins every fruit spawned after the first one.
    const { root, scene } = await mount('#/games/snake?debug=1&food=11,10&seed=7');
    const firstLabel = formatReportTimeLabel(new Date(NOW));

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(root.querySelector('[data-testid="score"]')?.textContent).toBe('10');
    dieAgainstTopWall(scene);
    expect(root.querySelector('[data-testid="best"]')?.textContent).toBe('70');
    press(saveButtons(root)[0] as HTMLButtonElement);
    await settleSave();
    expect(exportedCard(0)).toMatchObject({
      result: 'lost',
      timeLabel: firstLabel,
    });
    // The random fruit after the first one may or may not be eaten on the way
    // to the wall, but round one must have scored where round two does not.
    expect(exportedCard(0).primaryNumber).toBeGreaterThan(0);

    // "再来一局" still restarts the round and removes the finished round's
    // action; the stored best score is untouched.
    vi.setSystemTime(NOW + 120_000);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');
    expect(saveButtons(root)).toHaveLength(0);
    expect(root.querySelector('[data-testid="overlay"]')?.hasAttribute('hidden'))
      .toBe(true);

    // The split grid belongs to the finished round: pausing the new round must
    // show the single-column overlay again, not a stale two-column layout with
    // a half-width "继续游戏" button.
    press(button(root, '[data-action="pause"]'));
    expect(scene.engine.currentStatus).toBe('paused');
    expect(
      overlayActions(root)?.classList.contains('snake-overlay-actions--split'),
    ).toBe(false);
    expect(saveButtons(root)).toHaveLength(0);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');

    dieAgainstTopWall(scene);
    expect(saveButtons(root)).toHaveLength(1);
    expect(root.querySelector('[data-testid="best"]')?.textContent).toBe('70');

    press(saveButtons(root)[0] as HTMLButtonElement);
    await settleSave();
    expect(harness.exportedCards).toHaveLength(2);
    // A new round's summary, not a rebuilt copy of round one's payload.
    expect(exportedCard(1)).toMatchObject({
      primaryNumber: 0,
      secondaryNumbers: [3, 150],
      timeLabel: formatReportTimeLabel(new Date(NOW + 120_000)),
    });
    expect(exportedCard(1).timeLabel).not.toBe(firstLabel);
  });

  it('treats a won final state like game over and reports the win', async () => {
    const { root, scene } = await mount();
    const won: SnakeSnapshot = {
      ...scene.engine.state,
      status: 'won',
      score: 40,
    };
    Object.defineProperty(scene.engine, 'state', {
      configurable: true,
      get: () => won,
    });

    scene.callbacks.onStep('won');

    expect(overlayTitle(root)).toBe('全盘制胜');
    expect(announcerText(root)).toBe('你赢了，棋盘已被填满');
    expect(saveButtons(root)).toHaveLength(1);
    expect(
      overlayActions(root)?.classList.contains('snake-overlay-actions--split'),
    ).toBe(true);
    // A won round keeps the same terminal-overlay focus behavior as a loss.
    expect(document.activeElement).toBe(
      button(root, '[data-testid="overlay"] [data-action="primary"]'),
    );

    press(saveButtons(root)[0] as HTMLButtonElement);
    await settleSave();

    expect(harness.exportedCards).toHaveLength(1);
    expect(exportedCard(0)).toMatchObject({
      gameId: 'snake',
      result: 'won',
      primaryNumber: 40,
      timeLabel: formatReportTimeLabel(new Date(NOW)),
    });
    expect(announcerText(root)).toBe('战报已保存');

    // A won round is a terminal state too, so it appends exactly one record.
    const entries = history();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.card).toMatchObject({
      gameId: 'snake',
      result: 'won',
      primaryNumber: 40,
      timeLabel: formatReportTimeLabel(new Date(NOW)),
    });
    expect(entries[0]?.at).toBe(NOW);
  });
});

describe('snake automatic report history', () => {
  it('appends exactly one loss record at the settlement time', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    const entries = history();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.card).toMatchObject({
      gameId: 'snake',
      result: 'lost',
      primaryNumber: 0,
      timeLabel: formatReportTimeLabel(new Date(NOW)),
    });
    expect(entries[0]?.at).toBe(NOW);
  });

  it('does not append when the finished round syncs again', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    expect(history()).toHaveLength(1);

    // A later terminal sync (visibility change, duplicate step callback, ...)
    // reuses the action and the settlement time, so no second record appears.
    vi.setSystemTime(NOW + 60_000);
    for (let repeat = 0; repeat < 3; repeat += 1) {
      scene.callbacks.onStep('idle');
    }
    expect(history()).toHaveLength(1);
    expect(history()[0]?.at).toBe(NOW);
  });

  it('does not append on restart before the next finished round', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    expect(history()).toHaveLength(1);

    // "再来一局" starts a fresh round; restarting itself is not a settlement.
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');
    expect(history()).toHaveLength(1);
  });
});

describe('snake daily check-in', () => {
  /** A valid friend card so a challenge start without `daily` can be mounted. */
  const CHALLENGE_CARD: ReportCard = {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'lost',
    primaryNumber: 0,
    secondaryNumbers: [3, 150],
    timeLabel: '2026-12-05 20:00',
    accent: '#a3e635',
  };

  it('writes one daily record for the finished daily round', async () => {
    expect(dailyGameId(DAILY_DATE)).toBe('snake');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=0,0&seed=7',
      dailyStart(),
    );

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    const entries = dailyRecords();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.date).toBe(DAILY_DATE);
    expect(entries[0]?.game).toBe('snake');
    expect(entries[0]?.card).toEqual(decodeSettlementAction(root).card);
    expect(entries[0]?.card).toMatchObject({
      gameId: 'snake',
      result: 'lost',
      primaryNumber: 0,
      timeLabel: formatReportTimeLabel(new Date(NOW)),
    });
    // The daily write is an addition: the report history still records this
    // settlement under its existing rules.
    expect(history()).toHaveLength(1);
    expect(history()[0]?.card).toEqual(entries[0]?.card);
  });

  it('does not rewrite the day when the same terminal state syncs again', async () => {
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=0,0',
      dailyStart(),
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    const firstRaw = rawDaily();
    expect(firstRaw).not.toBeNull();

    vi.setSystemTime(NOW + 60_000);
    for (let repeat = 0; repeat < 3; repeat += 1) {
      scene.callbacks.onStep('idle');
    }

    expect(dailyRecords()).toHaveLength(1);
    expect(rawDaily()).toBe(firstRaw);
  });

  it('keeps the mount date and the first card after a restart settles again', async () => {
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=0,0',
      dailyStart(),
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    const firstRaw = rawDaily();
    const firstCard = dailyRecords()[0]?.card;
    expect(firstRaw).not.toBeNull();
    expect(firstCard).toBeDefined();

    vi.setSystemTime(NOW + 120_000);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');
    dieAgainstTopWall(scene);

    // The restarted round settles again (a second history card at the new
    // time) but still belongs to the mount date, whose first write wins.
    expect(history()).toHaveLength(2);
    expect(dailyRecords()).toHaveLength(1);
    expect(dailyRecords()[0]?.date).toBe(DAILY_DATE);
    expect(dailyRecords()[0]?.card).toEqual(firstCard);
    expect(rawDaily()).toBe(firstRaw);
  });

  it('writes nothing for a normal or challenge start without daily', async () => {
    const normal = await mount('#/games/snake?debug=1&food=0,0');
    press(button(normal.root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(normal.scene);
    expect(history()).toHaveLength(1);
    expect(rawDaily()).toBeNull();
    expect(dailyRecords()).toHaveLength(0);

    normal.handle.destroy();
    normal.root.remove();

    const challenge = await mount('#/games/snake?debug=1&food=0,0', {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
      challenge: { card: CHALLENGE_CARD },
    });
    press(button(challenge.root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(challenge.scene);
    expect(rawDaily()).toBeNull();
    expect(dailyRecords()).toHaveLength(0);
  });

  it('opens the same initial position for the same daily start twice', async () => {
    const start = dailyStart();
    const first = await mount('#/games/snake?debug=1&seed=7', start);
    const firstState = first.scene.engine.state;
    expect(firstState).toEqual(
      new SnakeEngine({ rng: createSeededRng(start.seed) }).state,
    );

    first.handle.destroy();
    first.root.remove();

    const second = await mount('#/games/snake?debug=1&seed=7', start);
    expect(second.scene.engine.state).toEqual(firstState);
  });
});

describe('snake challenge settlement', () => {
  /** Weaker than this round's 10-point win, so the player wins the comparison. */
  const FRIEND_CARD: ReportCard = {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'lost',
    primaryNumber: 0,
    secondaryNumbers: [3, 150],
    timeLabel: '2026-12-05 20:00',
    accent: '#a3e635',
  };

  it('adds one 发起挑战 action carrying this round’s seed, config and card', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0&seed=7');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    const decoded = decodeSettlementAction(root);
    expect(decoded.gameId).toBe('snake');
    expect(decoded.seed).toBe(7);
    expect(decoded.config).toEqual({ difficulty: 'normal' });
    expect(decoded.card).toEqual({
      gameId: 'snake',
      gameTitle: '贪食蛇',
      result: 'lost',
      primaryNumber: 0,
      secondaryNumbers: [3, 150],
      timeLabel: formatReportTimeLabel(new Date(NOW)),
      accent: '#a3e635',
    });
    expect(
      root.querySelector('[data-testid="challenge-button"]')?.textContent,
    ).toBe('发起挑战');
    expect(saveButtons(root)).toHaveLength(1);
    // An ordinary opening has no friend card, so no comparison block.
    expect(
      root.querySelector('[data-testid="challenge-compare"]'),
    ).toBeNull();
    expect(
      root.querySelector('[data-testid="challenge-compare-view"]'),
    ).toBeNull();
  });

  it('renders the friend comparison block for a weaker challenge card', async () => {
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
      challenge: { card: FRIEND_CARD },
    };
    const { root, scene } = await mount(
      // The challenge start must win over this debug seed.
      '#/games/snake?debug=1&food=11,10&seed=7',
      start,
    );

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(root.querySelector('[data-testid="score"]')?.textContent).toBe('10');
    dieAgainstTopWall(scene);

    const decoded = decodeSettlementAction(root);
    expect(decoded.seed).toBe(start.seed);
    expect(decoded.card.primaryNumber).toBeGreaterThan(
      FRIEND_CARD.primaryNumber,
    );
    expect(
      root.querySelector('[data-testid="challenge-compare-view"]'),
    ).not.toBeNull();
    expect(
      root.querySelector('[data-testid="challenge-compare-view"]')?.getAttribute('role'),
    ).toBe('status');
    expect(textOf(root, 'challenge-compare-outcome')).toBe('胜');
    expect(textOf(root, 'challenge-compare-yours-label')).toBe('你');
    expect(textOf(root, 'challenge-compare-target-label')).toBe('朋友');
  });

  it('keeps one challenge action when the same settlement syncs again', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0&seed=7');
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    const action = challengeActions(root)[0];
    const link = challengeLink(root);
    expect(link).toBeTruthy();

    vi.setSystemTime(NOW + 60_000);
    for (let repeat = 0; repeat < 3; repeat += 1) {
      scene.callbacks.onStep('idle');
    }

    expect(challengeActions(root)).toHaveLength(1);
    expect(challengeActions(root)[0]).toBe(action);
    expect(challengeLink(root)).toBe(link);
  });

  it('removes the settlement actions on restart and links the next round', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0&seed=7');
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    const firstAction = challengeActions(root)[0];
    const firstLink = challengeLink(root);
    expect(firstLink).toBeTruthy();

    vi.setSystemTime(NOW + 120_000);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');
    expect(challengeActions(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);
    expect(firstAction?.isConnected).toBe(false);

    dieAgainstTopWall(scene);
    expect(challengeActions(root)).toHaveLength(1);
    expect(decodeSettlementAction(root).card.timeLabel).toBe(
      formatReportTimeLabel(new Date(NOW + 120_000)),
    );
    expect(challengeLink(root)).not.toBe(firstLink);
  });

  it('removes the settlement action on destroy', async () => {
    const { root, scene, handle } = await mount(
      '#/games/snake?debug=1&food=0,0&seed=7',
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    const action = challengeActions(root)[0];
    expect(action).toBeDefined();

    handle.destroy();

    expect(action?.isConnected).toBe(false);
    expect(challengeActions(root)).toHaveLength(0);
  });
});

describe('snake challenge start seed', () => {
  it('drives the engine RNG from the seed in the challenge start', async () => {
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
    };
    // No debug food: the opening fruit and every redraw come from the engine
    // RNG, so comparing several successive draws makes an unrelated seed
    // effectively impossible to pass by coincidence.
    const { scene } = await mount('#/games/snake?debug=1&seed=7', start);
    const reference = new SnakeEngine({ rng: createSeededRng(start.seed) });
    for (let draw = 0; draw < 3; draw += 1) {
      expect(scene.engine.state).toEqual(reference.state);
      scene.engine.restart();
      reference.restart();
    }
  });
});

describe('snake restart seed', () => {
  /** Mount seed pinned through the debug seam. */
  const START_SEED = 99;
  /** Challenge start seed; it must beat the debug seed at mount. */
  const CHALLENGE_SEED = 7_777_001;
  /**
   * Seed the mocked `Math.random()` makes the restart draw.
   *
   * Seed 1 opens with a fruit at (11,12). A restart that kept the previous RNG
   * instead of rebuilding it would continue that round's stream: seed 99's next
   * fruit is (2,16) and the challenge round's is (0,13), so the fresh-engine
   * comparison below fails when `engine.restart(roundSeed)` is changed back to
   * `engine.restart()`.
   */
  const RESTART_SEED = 1;

  function restartButton(root: HTMLElement): HTMLButtonElement {
    return button(root, '[data-action="restart"]');
  }

  /**
   * A fresh engine opened with `seed`. These debug URLs carry no `food` or
   * snake options, so the view's restarted engine uses the same default options
   * as this reference; a pinned debug fruit would skip the opening RNG roll and
   * make the comparison meaningless.
   */
  function referenceRound(seed: number): SnakeEngine {
    return new SnakeEngine({ rng: createSeededRng(seed) });
  }

  it('links the restarted round with its own seed and replays its first fruit', async () => {
    const { root, scene } = await mount(`#/games/snake?debug=1&seed=${START_SEED}`);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    expect(decodeSettlementAction(root).seed).toBe(START_SEED);
    const firstAction = challengeActions(root)[0];
    expect(firstAction).toBeDefined();

    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(RESTART_SEED));
    press(restartButton(root));
    // One restart draws exactly one seed; a second draw would silently replace
    // the seed the reference below reproduces.
    expect(random).toHaveBeenCalledTimes(1);

    expect(scene.engine.currentStatus).toBe('running');
    expect(challengeActions(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);
    expect(firstAction?.isConnected).toBe(false);

    const reference = referenceRound(RESTART_SEED);
    // The restart rebuilt the RNG from the new seed, so its opening fruit,
    // body and direction match a fresh engine opened from that same seed.
    expect(scene.engine.state.food).toEqual(reference.state.food);
    expect(scene.engine.state.snake).toEqual(reference.state.snake);
    expect(scene.engine.state.direction).toBe(reference.state.direction);
    expect(reference.state.food).toEqual({ x: 11, y: 12 });

    dieAgainstTopWall(scene);

    const secondAction = challengeActions(root)[0];
    expect(challengeActions(root)).toHaveLength(1);
    expect(secondAction).not.toBe(firstAction);
    expect(saveButtons(root)).toHaveLength(1);
    const decoded = decodeSettlementAction(root);
    expect(decoded.seed).toBe(RESTART_SEED);
    expect(decoded.seed).not.toBe(START_SEED);

    // Repeated syncs of the restarted round's settlement still reuse the one
    // action built on its first gameover sync.
    scene.callbacks.onStep('idle');
    scene.callbacks.onStep('idle');
    expect(challengeActions(root)).toHaveLength(1);
    expect(challengeActions(root)[0]).toBe(secondAction);
  });

  it('draws a new seed when a challenge round is restarted', async () => {
    const start: GameStart = {
      seed: CHALLENGE_SEED,
      config: { difficulty: 'normal' },
    };
    const { root, scene } = await mount(
      `#/games/snake?debug=1&seed=${START_SEED}`,
      start,
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    // Mount priority is unchanged: the challenge seed beats the debug seed.
    expect(decodeSettlementAction(root).seed).toBe(CHALLENGE_SEED);
    const firstAction = challengeActions(root)[0];

    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(RESTART_SEED));
    press(restartButton(root));
    expect(random).toHaveBeenCalledTimes(1);

    expect(challengeActions(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);
    expect(firstAction?.isConnected).toBe(false);

    const reference = referenceRound(RESTART_SEED);
    expect(scene.engine.state.food).toEqual(reference.state.food);
    expect(scene.engine.state.snake).toEqual(reference.state.snake);
    expect(scene.engine.state.direction).toBe(reference.state.direction);

    dieAgainstTopWall(scene);
    expect(challengeActions(root)).toHaveLength(1);
    const decoded = decodeSettlementAction(root);
    expect(decoded.seed).toBe(RESTART_SEED);
    expect(decoded.seed).not.toBe(CHALLENGE_SEED);
  });
});

describe('snake difficulty selector', () => {
  const DIFFICULTY_KEY = 'playground:v1:snake.difficulty';

  function difficultyButtons(root: HTMLElement): HTMLButtonElement[] {
    return Array.from(
      root.querySelectorAll<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty]',
      ),
    );
  }

  function pressedDifficulty(root: HTMLElement): string[] {
    return difficultyButtons(root)
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.dataset.difficulty ?? '');
  }

  it('renders three labelled buttons with a single pressed tier', async () => {
    const { root, scene } = await mount();
    const selector = root.querySelector('[data-testid="difficulty-selector"]');
    expect(selector).not.toBeNull();
    expect(selector?.getAttribute('role')).toBe('group');

    const buttons = difficultyButtons(root);
    expect(buttons.map((item) => item.dataset.difficulty)).toEqual([
      'easy',
      'normal',
      'hard',
    ]);
    expect(buttons.map((item) => item.textContent)).toEqual([
      '简单',
      '普通',
      '困难',
    ]);
    for (const item of buttons) {
      expect(item.tagName).toBe('BUTTON');
      expect(item.type).toBe('button');
      expect(item.disabled).toBe(false);
    }
    expect(pressedDifficulty(root)).toEqual(['normal']);
    expect(scene.engine.state.stepMs).toBe(150);
  });

  it('keeps native Enter and Space activation on every difficulty button', async () => {
    harness.forwardKeys = true;
    const { root, scene } = await mount();
    const [easy, , hard] = difficultyButtons(root);
    expect(easy).toBeDefined();
    expect(hard).toBeDefined();

    hard?.focus();
    expect(document.activeElement).toBe(hard);
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      code: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    hard?.dispatchEvent(enter);
    // The view and the scene never swallow Space/Enter on the focused button;
    // the browser's native click activation is what switches the tier.
    expect(enter.defaultPrevented).toBe(false);
    press(hard as HTMLButtonElement);
    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(scene.engine.state.stepMs).toBe(115);

    easy?.focus();
    const space = new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true,
    });
    easy?.dispatchEvent(space);
    expect(space.defaultPrevented).toBe(false);
    press(easy as HTMLButtonElement);
    expect(pressedDifficulty(root)).toEqual(['easy']);
    expect(scene.engine.state.stepMs).toBe(190);
  });

  it('reads a valid stored preference and falls back to normal for invalid values', async () => {
    store.setItem(DIFFICULTY_KEY, 'hard');
    const hard = await mount();
    expect(pressedDifficulty(hard.root)).toEqual(['hard']);
    expect(hard.scene.engine.state.stepMs).toBe(115);

    hard.handle.destroy();
    hard.root.remove();
    mounted = null;

    store.setItem(DIFFICULTY_KEY, 'insane');
    const invalid = await mount();
    expect(pressedDifficulty(invalid.root)).toEqual(['normal']);
    expect(invalid.scene.engine.state.stepMs).toBe(150);
    expect(store.values.get(DIFFICULTY_KEY)).toBe('insane');
  });

  it('rebuilds the engine RNG from the new round seed when switching difficulty', async () => {
    /** Mount seed; its opening fruit pins the old RNG stream. */
    const MOUNT_SEED = 99;
    /** Seed the mocked `Math.random()` makes the difficulty switch draw. */
    const SWITCH_SEED = 1;
    // No debug food: the opening fruit comes from the engine RNG, so a switch
    // that keeps the old RNG stream lands on seed 99's next fruit instead of
    // the fresh round seed's opening fruit.
    const { root, scene } = await mount(
      `#/games/snake?debug=1&seed=${MOUNT_SEED}`,
    );

    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(SWITCH_SEED));
    press(
      button(
        root,
        '[data-testid="difficulty-selector"] [data-difficulty="hard"]',
      ),
    );
    expect(random).toHaveBeenCalledTimes(1);

    const reference = new SnakeEngine({
      ...snakeConfigForDifficulty('hard'),
      rng: createSeededRng(SWITCH_SEED),
    });
    expect(scene.engine.state.food).toEqual(reference.state.food);
    expect(scene.engine.state.snake).toEqual(reference.state.snake);
    expect(scene.engine.state.direction).toBe(reference.state.direction);
    expect(scene.engine.state.stepMs).toBe(reference.state.stepMs);
    // Seed 1 opens with fruit (11,12); keeping seed 99's stream would instead
    // draw its next fruit (2,16), so the assertions above fail if
    // `setConfig` stops rebuilding the RNG from the new round seed.
    expect(reference.state.food).toEqual({ x: 11, y: 12 });
    const switched = scene.engine.state;

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    const decoded = decodeSettlementAction(root);
    expect(decoded.seed).toBe(SWITCH_SEED);
    expect(decoded.config).toEqual({ difficulty: 'hard' });
    if (!('difficulty' in decoded.config)) {
      throw new Error('Expected a difficulty challenge config');
    }
    const replay = new SnakeEngine({
      ...snakeConfigForDifficulty(decoded.config.difficulty),
      rng: createSeededRng(decoded.seed),
    });
    expect(replay.state.food).toEqual(switched.food);
    expect(replay.state.snake).toEqual(switched.snake);
    expect(replay.state.direction).toBe(switched.direction);
    expect(replay.state.stepMs).toBe(switched.stepMs);
  });

  it('persists a clicked tier, resets the round, and survives a remount', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&food=11,10');
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(scene.engine.state.score).toBe(10);
    expect(scene.engine.state.snake).toHaveLength(4);

    press(button(root, '[data-testid="difficulty-selector"] [data-difficulty="hard"]'));
    expect(store.values.get(DIFFICULTY_KEY)).toBe('hard');
    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(scene.engine.state.status).toBe('ready');
    expect(scene.engine.state.score).toBe(0);
    expect(scene.engine.state.snake).toHaveLength(3);
    expect(scene.engine.state.stepMs).toBe(115);
    expect(scene.engine.state.baseStepMs).toBe(115);
    expect(textOf(root, 'score')).toBe('0');

    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;

    const remounted = await mount('#/games/snake?debug=1');
    expect(pressedDifficulty(remounted.root)).toEqual(['hard']);
    expect(remounted.scene.engine.state.stepMs).toBe(115);
  });

  it('prefers start.config.difficulty and never writes the saved preference on enter, restart or finish', async () => {
    store.setItem(DIFFICULTY_KEY, 'easy');
    const start: GameStart = {
      seed: 9_001,
      config: { difficulty: 'hard' },
    };
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0', start);
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(scene.engine.state.stepMs).toBe(115);

    // Restarting the challenge round keeps its tier and leaves the preference
    // untouched.
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    press(button(root, '[data-action="restart"]'));
    expect(scene.engine.state.status).toBe('running');
    expect(scene.engine.state.stepMs).toBe(115);
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');

    // Finishing the challenge round still does not write the preference, and
    // the settlement link carries the round tier.
    dieAgainstTopWall(scene);
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'hard' });
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
  });

  it('writes an explicit tier switch inside a challenge round, restarts at the new tier and links it', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    const start: GameStart = {
      seed: 9_003,
      config: { difficulty: 'hard' },
    };
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0', start);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.state.status).toBe('running');

    press(button(root, '[data-testid="difficulty-selector"] [data-difficulty="easy"]'));
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    expect(pressedDifficulty(root)).toEqual(['easy']);
    expect(scene.engine.state.status).toBe('ready');
    expect(scene.engine.state.stepMs).toBe(190);
    expect(scene.engine.state.score).toBe(0);

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'easy' });
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');

    // Restarting the challenge round keeps the explicitly chosen tier.
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.state.status).toBe('running');
    expect(scene.engine.state.stepMs).toBe(190);
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
  });

  it('opens a daily round at its start tier without writing the saved preference and remembers an explicit switch', async () => {
    store.setItem(DIFFICULTY_KEY, 'hard');
    const daily = await mount('#/games/snake?debug=1&food=0,0', dailyStart());
    expect(pressedDifficulty(daily.root)).toEqual(['normal']);
    expect(daily.scene.engine.state.stepMs).toBe(150);
    expect(store.values.get(DIFFICULTY_KEY)).toBe('hard');

    press(button(daily.root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(daily.scene);
    expect(decodeSettlementAction(daily.root).config).toEqual({
      difficulty: 'normal',
    });
    expect(store.values.get(DIFFICULTY_KEY)).toBe('hard');

    daily.handle.destroy();
    daily.root.remove();
    mounted = null;

    const switched = await mount('#/games/snake?debug=1&food=0,0', dailyStart());
    press(button(switched.root, '[data-testid="difficulty-selector"] [data-difficulty="easy"]'));
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    expect(pressedDifficulty(switched.root)).toEqual(['easy']);
    expect(switched.scene.engine.state.stepMs).toBe(190);

    press(button(switched.root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(switched.scene);
    expect(decodeSettlementAction(switched.root).config).toEqual({
      difficulty: 'easy',
    });
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
  });

  it('encodes the active difficulty in the round challenge link', async () => {
    const start: GameStart = {
      seed: 9_002,
      config: { difficulty: 'hard' },
    };
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0', start);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'hard' });

    // An ordinary round that switches tier also links the current tier.
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
    store.values.clear();
    const ordinary = await mount('#/games/snake?debug=1&food=0,0');
    press(button(ordinary.root, '[data-testid="difficulty-selector"] [data-difficulty="easy"]'));
    press(button(ordinary.root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(ordinary.scene);
    expect(decodeSettlementAction(ordinary.root).config).toEqual({
      difficulty: 'easy',
    });
  });
});

describe('snake per-difficulty best scores', () => {
  const DIFFICULTY_KEY = 'playground:v1:snake.difficulty';
  /**
   * Restart seed pinned through `Math.random()` so the second fruit stays off
   * the straight-up death path: with a debug opening fruit restored as-is,
   * the restarted round reliably scores only that fruit before hitting the top
   * wall. An unpinned draw could land the second fruit on the path and turn a
   * tie into an accidental new record.
   */
  const RESTART_SEED = 1;

  function pressedDifficulty(root: HTMLElement): string[] {
    return Array.from(
      root.querySelectorAll<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty]',
      ),
    )
      .filter((item) => item.getAttribute('aria-pressed') === 'true')
      .map((item) => item.dataset.difficulty ?? '');
  }

  function difficultyButton(
    root: HTMLElement,
    tier: keyof typeof BEST_SCORE_KEYS,
  ): HTMLButtonElement {
    return button(
      root,
      `[data-testid="difficulty-selector"] [data-difficulty="${tier}"]`,
    );
  }

  async function unmount(): Promise<void> {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
  }

  it('reads the best score of the active local difficulty tier on entry', async () => {
    store.setItem(BEST_SCORE_KEYS.easy, '30');
    store.setItem(BEST_SCORE_KEYS.normal, '20');
    store.setItem(BEST_SCORE_KEYS.hard, '10');

    for (const [tier, expected] of [
      ['easy', '30'],
      ['normal', '20'],
      ['hard', '10'],
    ] as const) {
      store.setItem(DIFFICULTY_KEY, tier);
      const view = await mount('#/games/snake?debug=1');
      expect(pressedDifficulty(view.root)).toEqual([tier]);
      expect(textOf(view.root, 'best')).toBe(expected);
      await unmount();
    }
  });

  it('starts each tier at 0 when its own record is missing', async () => {
    for (const tier of ['easy', 'normal', 'hard'] as const) {
      store.setItem(DIFFICULTY_KEY, tier);
      const view = await mount('#/games/snake?debug=1');
      expect(textOf(view.root, 'best')).toBe('0');
      await unmount();
    }
  });

  it('falls back to the legacy snake.highscore only for normal and leaves it untouched', async () => {
    store.setItem(HIGH_SCORE_KEY, '70');

    for (const tier of ['easy', 'hard'] as const) {
      store.setItem(DIFFICULTY_KEY, tier);
      const view = await mount('#/games/snake?debug=1');
      expect(textOf(view.root, 'best')).toBe('0');
      await unmount();
    }

    store.setItem(DIFFICULTY_KEY, 'normal');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(textOf(root, 'best')).toBe('70');
    store.sets.length = 0;

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('70');
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);

    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('撞上了');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('70');
    expect(store.values.has(BEST_SCORE_KEYS.normal)).toBe(false);
    expect(store.values.has(BEST_SCORE_KEYS.easy)).toBe(false);
    expect(store.values.has(BEST_SCORE_KEYS.hard)).toBe(false);
  });

  it('switches to the selected tier record immediately without cross-writing tiers', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    store.setItem(BEST_SCORE_KEYS.easy, '30');
    store.setItem(BEST_SCORE_KEYS.hard, '50');
    store.setItem(HIGH_SCORE_KEY, '1');

    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(textOf(root, 'best')).toBe('5');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');

    press(difficultyButton(root, 'hard'));
    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(store.values.get(DIFFICULTY_KEY)).toBe('hard');
    expect(scene.engine.currentStatus).toBe('ready');
    expect(scene.engine.state.score).toBe(0);
    expect(textOf(root, 'best')).toBe('50');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('30');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('50');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('1');

    press(difficultyButton(root, 'easy'));
    expect(pressedDifficulty(root)).toEqual(['easy']);
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    expect(scene.engine.currentStatus).toBe('ready');
    expect(scene.engine.state.score).toBe(0);
    expect(textOf(root, 'best')).toBe('30');
  });

  it('switches to a tier without a stored record and shows 0 immediately', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    store.setItem(BEST_SCORE_KEYS.hard, '50');

    const { root } = await mount('#/games/snake?debug=1');
    expect(textOf(root, 'best')).toBe('5');

    press(difficultyButton(root, 'hard'));
    expect(textOf(root, 'best')).toBe('50');

    press(difficultyButton(root, 'easy'));
    expect(pressedDifficulty(root)).toEqual(['easy']);
    expect(textOf(root, 'best')).toBe('0');
    expect(store.values.has(BEST_SCORE_KEYS.easy)).toBe(false);

    press(difficultyButton(root, 'normal'));
    expect(textOf(root, 'best')).toBe('5');
  });

  it('records only the current tier while running and keeps the record across restart and remount', async () => {
    store.setItem(DIFFICULTY_KEY, 'hard');
    store.setItem(BEST_SCORE_KEYS.easy, '30');
    store.setItem(BEST_SCORE_KEYS.normal, '20');
    store.setItem(BEST_SCORE_KEYS.hard, '5');
    store.setItem(HIGH_SCORE_KEY, '70');

    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(textOf(root, 'best')).toBe('5');
    store.sets.length = 0;

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('10');
    expect(store.sets).toContain(BEST_SCORE_KEYS.hard);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.easy);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(store.sets).not.toContain(HIGH_SCORE_KEY);
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('30');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('20');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('70');

    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(RESTART_SEED));
    press(button(root, '[data-action="restart"]'));
    expect(random).toHaveBeenCalledTimes(1);
    expect(scene.engine.currentStatus).toBe('running');
    expect(scene.engine.state.score).toBe(0);
    expect(textOf(root, 'best')).toBe('10');

    dieAgainstTopWall(scene);
    expect(textOf(root, 'best')).toBe('10');

    await unmount();
    const remounted = await mount('#/games/snake?debug=1');
    expect(pressedDifficulty(remounted.root)).toEqual(['hard']);
    expect(textOf(remounted.root, 'best')).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('30');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('20');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('70');
  });

  it('records the easy tier record while running and keeps it across restart and remount', async () => {
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_SCORE_KEYS.easy, '5');
    store.setItem(BEST_SCORE_KEYS.normal, '20');
    store.setItem(BEST_SCORE_KEYS.hard, '30');
    store.setItem(HIGH_SCORE_KEY, '70');

    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(pressedDifficulty(root)).toEqual(['easy']);
    expect(textOf(root, 'best')).toBe('5');
    store.sets.length = 0;

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('10');
    expect(store.sets).toContain(BEST_SCORE_KEYS.easy);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.hard);
    expect(store.sets).not.toContain(HIGH_SCORE_KEY);
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('20');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('30');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('70');

    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(textOf(root, 'overlay-score')).toBe('本局 10 分 · 最高 10 分');
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('10');

    store.sets.length = 0;
    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(RESTART_SEED));
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(random).toHaveBeenCalledTimes(1);
    expect(scene.engine.currentStatus).toBe('running');
    expect(scene.engine.state.score).toBe(0);
    expect(textOf(root, 'best')).toBe('10');
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.easy);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.hard);
    expect(store.sets).not.toContain(HIGH_SCORE_KEY);
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('10');

    await unmount();
    const remounted = await mount('#/games/snake?debug=1');
    expect(pressedDifficulty(remounted.root)).toEqual(['easy']);
    expect(textOf(remounted.root, 'best')).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('20');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('30');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('70');
  });

  it('writes only the normal tier key when a run beats the legacy value', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(HIGH_SCORE_KEY, '5');
    store.setItem(BEST_SCORE_KEYS.easy, '30');
    store.setItem(BEST_SCORE_KEYS.hard, '40');

    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(textOf(root, 'best')).toBe('5');
    store.sets.length = 0;

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('10');
    expect(store.sets).toContain(BEST_SCORE_KEYS.normal);
    expect(store.sets).not.toContain(HIGH_SCORE_KEY);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.easy);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.hard);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('5');

    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(textOf(root, 'best')).toBe('10');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('5');
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('30');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('40');
  });

  it('does not report a new record or write when a run ties or trails the tier record', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '10');
    const tied = await mount('#/games/snake?debug=1&food=11,10&seed=7');
    expect(textOf(tied.root, 'best')).toBe('10');
    store.sets.length = 0;

    press(button(tied.root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(tied.scene)).toBe('ate');
    expect(textOf(tied.root, 'best')).toBe('10');
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    dieAgainstTopWall(tied.scene);
    expect(overlayTitle(tied.root)).toBe('撞上了');
    await unmount();

    store.setItem(BEST_SCORE_KEYS.normal, '100');
    const trailing = await mount('#/games/snake?debug=1&food=11,10&seed=7');
    expect(textOf(trailing.root, 'best')).toBe('100');
    store.sets.length = 0;

    press(
      button(
        trailing.root,
        '[data-testid="overlay"] [data-action="primary"]',
      ),
    );
    expect(stepOnce(trailing.scene)).toBe('ate');
    expect(textOf(trailing.root, 'best')).toBe('100');
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    dieAgainstTopWall(trailing.scene);
    expect(overlayTitle(trailing.root)).toBe('撞上了');
  });

  it('does not report a new record again when a restarted round only ties the record', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');

    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(RESTART_SEED));
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(random).toHaveBeenCalledTimes(1);
    expect(scene.engine.currentStatus).toBe('running');
    expect(stepOnce(scene)).toBe('ate');
    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('撞上了');
    expect(textOf(root, 'best')).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');
  });

  it('keeps HUD and settlement copy consistent when storage rejects writes', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const originalSetItem = store.setItem.bind(store);
    let bestWriteAttempts = 0;
    const setItem = vi
      .spyOn(store, 'setItem')
      .mockImplementation((key, value) => {
        if (key === BEST_SCORE_KEYS.normal) {
          bestWriteAttempts += 1;
          throw new Error('quota');
        }
        originalSetItem(key, value);
      });

    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(textOf(root, 'best')).toBe('5');
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('10');
    expect(bestWriteAttempts).toBe(1);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('5');

    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(textOf(root, 'best')).toBe('10');
    expect(textOf(root, 'overlay-score')).toBe('本局 10 分 · 最高 10 分');
    expect(bestWriteAttempts).toBe(1);
    setItem.mockRestore();
  });

  it('keeps the HUD and settlement at a stored record raised by another tab mid-run', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(textOf(root, 'best')).toBe('5');

    // Simulate another tab raising this tier's stored record after mount.
    store.setItem(BEST_SCORE_KEYS.normal, '100');
    store.sets.length = 0;

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('100');
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('100');

    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('撞上了');
    expect(textOf(root, 'best')).toBe('100');
    expect(textOf(root, 'overlay-score')).toBe('本局 10 分 · 最高 100 分');
  });

  it('does not report a new record when a run ties a stored record raised by another tab mid-run', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(textOf(root, 'best')).toBe('5');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));

    // Another tab raises this tier's stored record mid-run exactly to the
    // score this run is about to reach.
    store.setItem(BEST_SCORE_KEYS.normal, '10');
    store.sets.length = 0;

    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('10');
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');

    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('撞上了');
    expect(textOf(root, 'best')).toBe('10');
    expect(textOf(root, 'overlay-score')).toBe('本局 10 分 · 最高 10 分');
  });

  it('drops a new-record settlement when another tab raises the stored record after this run wrote its own best', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(textOf(root, 'best')).toBe('5');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');

    // Another tab raises this tier's record after this run already wrote 10.
    store.setItem(BEST_SCORE_KEYS.normal, '100');
    store.sets.length = 0;

    dieAgainstTopWall(scene);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('100');
    expect(textOf(root, 'best')).toBe('100');
    expect(overlayTitle(root)).toBe('撞上了');
    expect(textOf(root, 'overlay-score')).toBe('本局 10 分 · 最高 100 分');
  });

  it('follows a higher stored record when another tab raises it after the write is verified', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(textOf(root, 'best')).toBe('5');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));

    // recordBestScore writes 10 and its verification read must still see 10;
    // another tab raises the stored record to 100 before sync's post-write
    // re-read (the second tier-key read after the write). The write was
    // recorded, yet the HUD and settlement must follow the now-higher stored
    // record and not claim a new record.
    const originalGetItem = store.getItem.bind(store);
    const originalSetItem = store.setItem.bind(store);
    let wroteBest = false;
    let readsAfterWrite = 0;
    vi.spyOn(store, 'setItem').mockImplementation((key, value) => {
      originalSetItem(key, value);
      if (key === BEST_SCORE_KEYS.normal) {
        wroteBest = true;
      }
    });
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (wroteBest && key === BEST_SCORE_KEYS.normal) {
        readsAfterWrite += 1;
        if (readsAfterWrite === 2) {
          store.values.set(key, '100');
        }
      }
      return originalGetItem(key);
    });
    store.sets.length = 0;

    expect(stepOnce(scene)).toBe('ate');
    await flushBestScoreWrites();
    expect(wroteBest).toBe(true);
    expect(readsAfterWrite).toBeGreaterThanOrEqual(2);
    expect(store.sets).toContain(BEST_SCORE_KEYS.normal);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('100');
    expect(textOf(root, 'best')).toBe('100');

    store.sets.length = 0;
    dieAgainstTopWall(scene);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(overlayTitle(root)).toBe('撞上了');
    expect(textOf(root, 'best')).toBe('100');
    expect(textOf(root, 'overlay-score')).toBe('本局 10 分 · 最高 100 分');
  });

  it('does not report a new record when another tab raises the record between the pre-read and the write check', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(textOf(root, 'best')).toBe('5');

    // Install the spy before starting so it wraps every sync, then raise only
    // once the run has reached 10: that lands between the score-10 sync's
    // pre-read (which still sees 5) and recordBestScore's own read. The write
    // check then observes the raised record without writing, and the run must
    // neither report a new record nor drop the HUD back to the stale best.
    const originalGetItem = store.getItem.bind(store);
    let raised = false;
    let scoreWhenRaised = -1;
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      const value = originalGetItem(key);
      if (
        !raised &&
        key === BEST_SCORE_KEYS.normal &&
        scene.engine.state.score === 10
      ) {
        raised = true;
        scoreWhenRaised = scene.engine.state.score;
        store.values.set(key, '10');
      }
      return value;
    });
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    store.sets.length = 0;

    expect(stepOnce(scene)).toBe('ate');
    await flushBestScoreWrites();
    expect(raised).toBe(true);
    expect(scoreWhenRaised).toBe(10);
    expect(textOf(root, 'best')).toBe('10');
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');

    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('撞上了');
    expect(textOf(root, 'best')).toBe('10');
    expect(textOf(root, 'overlay-score')).toBe('本局 10 分 · 最高 10 分');
  });

  it('does not report a new record when another tab ties a score whose write failed', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const originalSetItem = store.setItem.bind(store);
    const setItem = vi
      .spyOn(store, 'setItem')
      .mockImplementation((key, value) => {
        if (key === BEST_SCORE_KEYS.normal) {
          throw new Error('quota');
        }
        originalSetItem(key, value);
      });

    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    await flushBestScoreWrites();
    expect(textOf(root, 'best')).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('5');

    setItem.mockRestore();
    // Storage is readable again and another tab has raised the record to this
    // run's score, so the in-memory best is now only a tie.
    store.setItem(BEST_SCORE_KEYS.normal, '10');
    store.sets.length = 0;

    dieAgainstTopWall(scene);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(overlayTitle(root)).toBe('撞上了');
    expect(textOf(root, 'best')).toBe('10');
    expect(textOf(root, 'overlay-score')).toBe('本局 10 分 · 最高 10 分');
  });

  it('records a tier best at settlement as well', async () => {
    store.setItem(DIFFICULTY_KEY, 'hard');
    store.setItem(BEST_SCORE_KEYS.hard, '30');
    const { root, scene } = await mount('#/games/snake?debug=1');
    const won: SnakeSnapshot = {
      ...scene.engine.state,
      status: 'won',
      score: 40,
    };
    Object.defineProperty(scene.engine, 'state', {
      configurable: true,
      get: () => won,
    });

    scene.callbacks.onStep('won');

    expect(overlayTitle(root)).toBe('全盘制胜');
    expect(textOf(root, 'best')).toBe('40');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('40');
    expect(store.values.has(BEST_SCORE_KEYS.easy)).toBe(false);
    expect(store.values.has(BEST_SCORE_KEYS.normal)).toBe(false);
    expect(store.values.has(HIGH_SCORE_KEY)).toBe(false);
  });

  it('reads and writes the challenge start tier without writing the preference or other tier keys', async () => {
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_SCORE_KEYS.easy, '30');
    store.setItem(BEST_SCORE_KEYS.normal, '20');
    store.setItem(BEST_SCORE_KEYS.hard, '5');
    store.setItem(HIGH_SCORE_KEY, '99');
    const start: GameStart = {
      seed: 9_001,
      config: { difficulty: 'hard' },
    };

    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
      start,
    );
    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(textOf(root, 'best')).toBe('5');
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    store.sets.length = 0;

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('10');
    expect(store.sets).toContain(BEST_SCORE_KEYS.hard);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.easy);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(store.sets).not.toContain(HIGH_SCORE_KEY);
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('30');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('20');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('99');

    dieAgainstTopWall(scene);
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'hard' });
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
  });

  it('reads and writes the daily normal tier without writing the preference or other tier keys', async () => {
    store.setItem(DIFFICULTY_KEY, 'hard');
    store.setItem(BEST_SCORE_KEYS.easy, '30');
    store.setItem(BEST_SCORE_KEYS.hard, '40');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    store.setItem(HIGH_SCORE_KEY, '3');

    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
      dailyStart(),
    );
    expect(pressedDifficulty(root)).toEqual(['normal']);
    expect(textOf(root, 'best')).toBe('5');
    expect(store.values.get(DIFFICULTY_KEY)).toBe('hard');
    store.sets.length = 0;

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('10');
    expect(store.sets).toContain(BEST_SCORE_KEYS.normal);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.easy);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.hard);
    expect(store.sets).not.toContain(HIGH_SCORE_KEY);
    expect(store.values.get(DIFFICULTY_KEY)).toBe('hard');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('30');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('40');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('3');

    dieAgainstTopWall(scene);
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'normal' });
    expect(store.values.get(DIFFICULTY_KEY)).toBe('hard');
  });

  it('writes the preference and reloads best on an explicit switch inside a start round', async () => {
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.easy, '30');
    store.setItem(BEST_SCORE_KEYS.normal, '20');
    store.setItem(BEST_SCORE_KEYS.hard, '5');
    const start: GameStart = {
      seed: 9_003,
      config: { difficulty: 'hard' },
    };

    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
      start,
    );
    expect(textOf(root, 'best')).toBe('5');
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');

    press(difficultyButton(root, 'easy'));
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    expect(pressedDifficulty(root)).toEqual(['easy']);
    expect(scene.engine.currentStatus).toBe('ready');
    expect(scene.engine.state.score).toBe(0);
    expect(textOf(root, 'best')).toBe('30');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('5');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('20');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('30');
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('30');
    dieAgainstTopWall(scene);
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'easy' });
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
  });

  it('writes the preference and reloads best on an explicit switch inside a daily round', async () => {
    store.setItem(DIFFICULTY_KEY, 'hard');
    store.setItem(BEST_SCORE_KEYS.easy, '30');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    store.setItem(BEST_SCORE_KEYS.hard, '40');

    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
      dailyStart(),
    );
    expect(textOf(root, 'best')).toBe('5');
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');

    press(difficultyButton(root, 'easy'));
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    expect(pressedDifficulty(root)).toEqual(['easy']);
    expect(scene.engine.currentStatus).toBe('ready');
    expect(scene.engine.state.score).toBe(0);
    expect(textOf(root, 'best')).toBe('30');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('5');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('40');
  });

  it('serialises concurrent snake writes so a lower score cannot overwrite a higher one', async () => {
    const locks = new ControllableLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');

    let first: MountedView | undefined;
    let second: MountedView | undefined;
    try {
      first = await mount('#/games/snake?debug=1&food=11,10&seed=7');
      press(
        button(
          first.root,
          '[data-testid="overlay"] [data-action="primary"]',
        ),
      );
      expect(stepOnce(first.scene)).toBe('ate');

      // A second tab on the same shared storage reaches a higher score while
      // the first tab's lock request is still queued. Drop the first tab's
      // unfinished-round save so the second tab opens a fresh round instead of
      // the resume prompt; this test is about the cross-tab best-score lock.
      store.values.delete(RUN_SAVE_KEY);
      second = await mount('#/games/snake?debug=1&food=11,10&seed=7');
      const secondState: SnakeSnapshot = {
        ...second.scene.engine.state,
        status: 'running',
        score: 20,
      };
      Object.defineProperty(second.scene.engine, 'state', {
        configurable: true,
        get: () => secondState,
      });
      second.scene.callbacks.onStep('ate');

      expect(locks.requestedNames).toEqual([
        BEST_SCORE_LOCK_NAME,
        BEST_SCORE_LOCK_NAME,
      ]);
      expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('5');

      // The queued requests run one at a time in lock order: 10 is persisted,
      // then the locked writer re-reads it and writes the higher 20 over it.
      await locks.releaseNext();
      await flushBestScoreWrites();
      expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');
      expect(textOf(first.root, 'best')).toBe('10');

      await locks.releaseNext();
      await flushBestScoreWrites();
      expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('20');
      expect(textOf(second.root, 'best')).toBe('20');

      // The first tab's next sync follows the cross-tab record and drops its
      // own stale new-record claim.
      first.scene.callbacks.onStep('ate');
      expect(textOf(first.root, 'best')).toBe('20');
      expect(getBestScoreLockStatus()).toEqual({
        degraded: false,
        fallbackReason: null,
        degradedAttempts: 0,
      });
    } finally {
      first?.handle.destroy();
      first?.root.remove();
      second?.handle.destroy();
      second?.root.remove();
      if (mounted === first || mounted === second) {
        mounted = null;
      }
    }
  });

  it('follows a higher score written by another tab between the view pre-read and the locked write', async () => {
    const locks = new ControllableLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    expect(textOf(root, 'best')).toBe('5');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    // The view's pre-read saw 5 and queued a write of 10. Before the lock
    // callback runs, another tab stores a higher record.
    expect(locks.requests).toHaveLength(1);
    expect(textOf(root, 'best')).toBe('10');
    store.values.set(BEST_SCORE_KEYS.normal, '100');
    store.sets.length = 0;

    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('100');
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(textOf(root, 'best')).toBe('100');

    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('撞上了');
    expect(textOf(root, 'overlay-body')).toBe('再来一局，冲一次最高分。');
    expect(textOf(root, 'overlay-score')).toBe('本局 10 分 · 最高 100 分');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('100');
  });

  it('queues one write when sync repeats before the lock request settles', async () => {
    const locks = new ControllableLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('10');
    expect(locks.requestedNames).toHaveLength(1);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('5');
    store.sets.length = 0;

    // Repeated step / terminal syncs before the promise settles must not
    // request or perform the same write again.
    scene.callbacks.onStep('ate');
    scene.callbacks.onStep('ate');
    expect(locks.requestedNames).toHaveLength(1);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);

    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(locks.requestedNames).toHaveLength(1);
    expect(nonRunSaveWrites()).toEqual([BEST_SCORE_KEYS.normal]);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');

    scene.callbacks.onStep('ate');
    expect(locks.requestedNames).toHaveLength(1);
    expect(nonRunSaveWrites()).toEqual([BEST_SCORE_KEYS.normal]);
    expect(textOf(root, 'best')).toBe('10');
  });

  it('coalesces an in-flight write for the same tier and score after a tier round trip', async () => {
    const locks = new ControllableLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    store.setItem(BEST_SCORE_KEYS.hard, '50');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(locks.requestedNames).toHaveLength(1);
    expect(textOf(root, 'best')).toBe('10');

    // Leave normal while its score-10 write is still in flight, then come back.
    press(difficultyButton(root, 'hard'));
    expect(scene.engine.currentStatus).toBe('ready');
    press(difficultyButton(root, 'normal'));
    expect(scene.engine.currentStatus).toBe('ready');
    expect(textOf(root, 'best')).toBe('5');

    // A new round reaching the same score must reuse the pending write rather
    // than queue a second lock request for the same tier and score.
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(textOf(root, 'best')).toBe('10');
    expect(locks.requestedNames).toHaveLength(1);
    store.sets.length = 0;

    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(locks.requestedNames).toHaveLength(1);
    expect(nonRunSaveWrites()).toEqual([BEST_SCORE_KEYS.normal]);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');

    // The new round started at 5 and raised the record to 10 through the
    // coalesced write, so its settlement must still claim the new record.
    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(textOf(root, 'overlay-body')).toBe('这局刷新了你的最高分。');
  });

  it('ignores a previous tier write that settles after switching difficulty', async () => {
    const locks = new ControllableLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    store.setItem(BEST_SCORE_KEYS.hard, '50');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(locks.requests).toHaveLength(1);

    press(difficultyButton(root, 'hard'));
    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(scene.engine.currentStatus).toBe('ready');
    expect(textOf(root, 'best')).toBe('50');
    store.sets.length = 0;

    await locks.releaseNext();
    await flushBestScoreWrites();
    // The old tier's achieved score still persists there, but the settled
    // callback must not overwrite the newly selected tier's HUD or flags.
    expect(nonRunSaveWrites()).toEqual([BEST_SCORE_KEYS.normal]);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('50');
    expect(textOf(root, 'best')).toBe('50');
    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(scene.engine.currentStatus).toBe('ready');
  });

  it('keeps a restarted round from claiming the previous round write as its own record', async () => {
    const locks = new ControllableLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(locks.requests).toHaveLength(1);

    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(RESTART_SEED));
    press(button(root, '[data-action="restart"]'));
    expect(random).toHaveBeenCalledTimes(1);
    expect(scene.engine.currentStatus).toBe('running');
    expect(scene.engine.state.score).toBe(0);
    expect(textOf(root, 'best')).toBe('10');

    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');
    expect(textOf(root, 'best')).toBe('10');

    store.sets.length = 0;
    expect(stepOnce(scene)).toBe('ate');
    dieAgainstTopWall(scene);
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(overlayTitle(root)).toBe('撞上了');
    expect(textOf(root, 'best')).toBe('10');
    expect(textOf(root, 'overlay-score')).toBe('本局 10 分 · 最高 10 分');
  });

  it('reconciles the finished overlay when a pending write settles after game over', async () => {
    const locks = new ControllableLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    dieAgainstTopWall(scene);
    expect(scene.engine.currentStatus).toBe('gameover');
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);

    // Another tab wins the lock first and stores a higher record.
    store.values.set(BEST_SCORE_KEYS.normal, '100');
    store.sets.length = 0;
    await locks.releaseNext();
    await flushBestScoreWrites();

    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('100');
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(textOf(root, 'best')).toBe('100');
    expect(overlayTitle(root)).toBe('撞上了');
    expect(textOf(root, 'overlay-body')).toBe('再来一局，冲一次最高分。');
    expect(textOf(root, 'overlay-score')).toBe('本局 10 分 · 最高 100 分');
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
  });

  it('ignores a pending write callback after the view is destroyed', async () => {
    const locks = new ControllableLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const view = await mount('#/games/snake?debug=1&food=11,10&seed=7');
    press(button(view.root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(view.scene)).toBe('ate');
    expect(locks.requests).toHaveLength(1);
    expect(textOf(view.root, 'best')).toBe('10');

    view.handle.destroy();
    // Keep the root in the DOM so a late callback's DOM write would show.
    store.values.set(BEST_SCORE_KEYS.normal, '100');
    store.sets.length = 0;
    await locks.releaseNext();
    await flushBestScoreWrites();

    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('100');
    expect(store.sets).not.toContain(BEST_SCORE_KEYS.normal);
    expect(textOf(view.root, 'best')).toBe('10');

    // A scene callback firing after destroy must be ignored before it can
    // reconcile with storage or repaint the last shown score.
    const snapshot = view.root.outerHTML;
    view.scene.callbacks.onStep('ate');
    expect(view.root.outerHTML).toBe(snapshot);
  });

  it('uses the documented lock-free fallback and exposes the degradation when Web Locks is unavailable', async () => {
    vi.stubGlobal('navigator', {});
    const statuses: BestScoreLockStatus[] = [];
    const unsubscribe = subscribeBestScoreLockStatus((status) => {
      statuses.push(status);
    });
    try {
      store.setItem(DIFFICULTY_KEY, 'easy');
      store.setItem(BEST_SCORE_KEYS.easy, '5');
      const { root, scene } = await mount(
        '#/games/snake?debug=1&food=11,10&seed=7',
      );
      press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
      expect(stepOnce(scene)).toBe('ate');
      await flushBestScoreWrites();

      expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('10');
      expect(store.values.has(BEST_SCORE_KEYS.normal)).toBe(false);
      expect(store.values.has(BEST_SCORE_KEYS.hard)).toBe(false);
      expect(store.values.has(HIGH_SCORE_KEY)).toBe(false);
      expect(textOf(root, 'best')).toBe('10');
      expect(getBestScoreLockStatus()).toEqual({
        degraded: true,
        fallbackReason: 'unsupported',
        degradedAttempts: 1,
      });
      expect(statuses.at(-1)).toEqual(getBestScoreLockStatus());

      dieAgainstTopWall(scene);
      expect(overlayTitle(root)).toBe('新纪录！');
      expect(textOf(root, 'overlay-body')).toBe('这局刷新了你的最高分。');
      expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('10');
    } finally {
      unsubscribe();
    }
  });

  it('falls back to a lock-free write and exposes the failure when the lock request rejects', async () => {
    const locks = new RejectingLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'hard');
    store.setItem(BEST_SCORE_KEYS.hard, '5');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    await flushBestScoreWrites();

    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(store.sets).toContain(BEST_SCORE_KEYS.hard);
    expect(store.sets).not.toContain(HIGH_SCORE_KEY);
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('10');
    expect(store.values.has(BEST_SCORE_KEYS.normal)).toBe(false);
    expect(textOf(root, 'best')).toBe('10');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'lock-request-failed',
      degradedAttempts: 1,
    });

    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(textOf(root, 'overlay-body')).toBe('这局刷新了你的最高分。');
  });

  it('keeps challenge tier ownership and new-record copy on the Web Locks path', async () => {
    const locks = new ControllableLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_SCORE_KEYS.easy, '30');
    store.setItem(BEST_SCORE_KEYS.normal, '20');
    store.setItem(BEST_SCORE_KEYS.hard, '5');
    store.setItem(HIGH_SCORE_KEY, '99');
    const start: GameStart = {
      seed: 9_001,
      config: { difficulty: 'hard' },
    };
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
      start,
    );
    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(textOf(root, 'best')).toBe('5');
    store.sets.length = 0;

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(locks.requests).toHaveLength(1);
    await locks.releaseNext();
    await flushBestScoreWrites();

    expect(nonRunSaveWrites()).toEqual([BEST_SCORE_KEYS.hard]);
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('30');
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('20');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('99');
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    expect(textOf(root, 'best')).toBe('10');

    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(textOf(root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'hard' });
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });
  });

  it('keeps daily normal tier ownership and new-record copy on the Web Locks path', async () => {
    const locks = new ControllableLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'hard');
    store.setItem(BEST_SCORE_KEYS.easy, '30');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    store.setItem(BEST_SCORE_KEYS.hard, '40');
    store.setItem(HIGH_SCORE_KEY, '3');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
      dailyStart(),
    );
    expect(pressedDifficulty(root)).toEqual(['normal']);
    expect(textOf(root, 'best')).toBe('5');
    store.sets.length = 0;

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(locks.requests).toHaveLength(1);
    await locks.releaseNext();
    await flushBestScoreWrites();

    expect(nonRunSaveWrites()).toEqual([BEST_SCORE_KEYS.normal]);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');
    expect(store.values.get(BEST_SCORE_KEYS.easy)).toBe('30');
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('40');
    expect(store.values.get(HIGH_SCORE_KEY)).toBe('3');
    expect(store.values.get(DIFFICULTY_KEY)).toBe('hard');
    expect(textOf(root, 'best')).toBe('10');

    dieAgainstTopWall(scene);
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(textOf(root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'normal' });
    expect(store.values.get(DIFFICULTY_KEY)).toBe('hard');
    const entries = dailyRecords();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.date).toBe(DAILY_DATE);
    expect(entries[0]?.game).toBe('snake');
  });

  it('does not revive a new-record claim when a lower recorded write settles after another tab ties the current score', async () => {
    const locks = new ControllableLockManager();
    vi.stubGlobal('navigator', { locks });
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_SCORE_KEYS.normal, '5');
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(locks.requestedNames).toHaveLength(1);

    // The locked callback writes this run's 10 successfully, but its request
    // promise is still unresolved, so the view's completion callback is late.
    await locks.runNextCallback();
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');

    // Before that callback runs, the run reaches 20, another tab ties 20 and
    // the game finishes on that tied score.
    const tiedState: SnakeSnapshot = {
      ...scene.engine.state,
      status: 'gameover',
      score: 20,
    };
    Object.defineProperty(scene.engine, 'state', {
      configurable: true,
      get: () => tiedState,
    });
    store.values.set(BEST_SCORE_KEYS.normal, '20');
    scene.callbacks.onStep('died');
    expect(textOf(root, 'best')).toBe('20');
    expect(overlayTitle(root)).toBe('撞上了');

    // Settling the earlier lower 10 write must not turn the tied 20 into this
    // run's new record.
    locks.resolveNext();
    await flushBestScoreWrites();
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('20');
    expect(textOf(root, 'best')).toBe('20');
    expect(overlayTitle(root)).toBe('撞上了');
    expect(textOf(root, 'overlay-score')).toBe('本局 20 分 · 最高 20 分');
  });
});

describe('snake settlement achievement feedback', () => {
  const CHALLENGE_CARD: ReportCard = {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'lost',
    primaryNumber: 0,
    secondaryNumbers: [3, 150],
    timeLabel: '2026-12-05 20:00',
    accent: '#a3e635',
  };

  /** Record the achievement storage reads and writes in invocation order. */
  function trackAchievementStorage(): string[] {
    const events: string[] = [];
    const originalGet = store.getItem.bind(store);
    const originalSet = store.setItem.bind(store);
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      const value = originalGet(key);
      if (key === ACHIEVEMENT_KEY) {
        const parsed =
          value === null
            ? null
            : (JSON.parse(value) as StoredAchievementProgress);
        events.push(
          `get:${parsed?.plays.snake ?? 'absent'}:${parsed?.dailyDays ?? 'absent'}`,
        );
      }
      return value;
    });
    vi.spyOn(store, 'setItem').mockImplementation((key, value) => {
      if (key === ACHIEVEMENT_KEY) {
        const parsed = JSON.parse(String(value)) as StoredAchievementProgress;
        events.push(`set:${parsed.plays.snake}:${parsed.dailyDays}`);
      }
      originalSet(key, value);
    });
    return events;
  }

  it('shows the badge unlocked by an ordinary settlement and the next badge', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    const feedbacks = achievementFeedbacks(root);
    expect(feedbacks).toHaveLength(1);
    expect(feedbacks[0]?.parentElement).toBe(overlayActions(root));
    expect(unlockedAchievementIds(root)).toEqual(['snake.first']);
    expect(feedbacks[0]?.textContent).toContain('新解锁：贪食蛇·首局');
    expect(achievementNextText(root)).toMatch(
      /^下一枚：.+，还差 \d+ (局|天|款)$/,
    );
    expect(storedAchievementProgress().plays.snake).toBe(1);
  });

  it('still shows the next badge line when the settlement unlocks nothing', async () => {
    seedAchievementProgress({ snake: 5 });
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    expect(achievementFeedbacks(root)).toHaveLength(1);
    expect(unlockedAchievementIds(root)).toEqual([]);
    const next = root.querySelector<HTMLElement>(
      '[data-testid="achievement-next"]',
    );
    expect(next).not.toBeNull();
    expect(next?.dataset.state).toBeUndefined();
    expect(next?.textContent).toBe('下一枚：俄罗斯方块·首局，还差 1 局');
    expect(storedAchievementProgress().plays.snake).toBe(6);
  });

  it('shows feedback with a challenge-linked settlement and keeps the challenge action', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0&seed=7', {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
      challenge: { card: CHALLENGE_CARD },
    });

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(achievementFeedbacks(root)).toHaveLength(1);
    expect(unlockedAchievementIds(root)).toEqual(['snake.first']);
  });

  it('reads progress before the settlement writes and after the daily writes', async () => {
    seedAchievementProgress({ snake: 0 }, 2);
    const events = trackAchievementStorage();
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=0,0&seed=7',
      dailyStart(),
    );

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    // The view's snapshot surrounds the existing report and daily writes:
    // first read is before any achievement write, last read is after both the
    // play increment and the accepted daily check-in increment.
    expect(events[0]).toBe('get:0:2');
    expect(events.at(-1)).toBe('get:1:3');
    expect(events.indexOf('set:1:2')).toBeGreaterThan(0);
    expect(events.indexOf('set:1:3')).toBeGreaterThan(
      events.indexOf('set:1:2'),
    );
    expect(events.indexOf('set:1:3')).toBeLessThan(events.length - 1);
    expect(unlockedAchievementIds(root)).toEqual(['snake.first', 'daily-3']);
    expect(achievementFeedbacks(root)).toHaveLength(1);
  });

  it('keeps one feedback node and does not advance progress on repeated terminal syncs', async () => {
    seedAchievementProgress({ snake: 9 });
    const events = trackAchievementStorage();
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    const firstFeedback = achievementFeedbacks(root)[0];
    expect(firstFeedback).toBeDefined();
    expect(unlockedAchievementIds(root)).toEqual(['snake.ten', 'plays-10']);
    const storedOnce = store.values.get(ACHIEVEMENT_KEY);
    const eventCount = events.length;

    vi.setSystemTime(NOW + 60_000);
    for (let repeat = 0; repeat < 3; repeat += 1) {
      scene.callbacks.onStep('idle');
    }

    expect(achievementFeedbacks(root)).toHaveLength(1);
    expect(achievementFeedbacks(root)[0]).toBe(firstFeedback);
    expect(unlockedAchievementIds(root)).toEqual(['snake.ten', 'plays-10']);
    expect(store.values.get(ACHIEVEMENT_KEY)).toBe(storedOnce);
    expect(events).toHaveLength(eventCount);
  });

  it('clears the feedback on restart and builds a fresh one for the next round', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0&seed=7');
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    const firstFeedback = achievementFeedbacks(root)[0];
    expect(firstFeedback).toBeDefined();
    expect(unlockedAchievementIds(root)).toEqual(['snake.first']);

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');
    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(firstFeedback?.isConnected).toBe(false);

    dieAgainstTopWall(scene);
    const feedbacks = achievementFeedbacks(root);
    expect(feedbacks).toHaveLength(1);
    expect(feedbacks[0]).not.toBe(firstFeedback);
    expect(unlockedAchievementIds(root)).toEqual([]);
    expect(achievementNextText(root)).toMatch(/^下一枚：/);
    expect(storedAchievementProgress().plays.snake).toBe(2);
  });

  it('clears the feedback when the view is destroyed on leaving for the lobby', async () => {
    const { root, scene, handle } = await mount(
      '#/games/snake?debug=1&food=0,0&seed=7',
    );
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    const feedback = achievementFeedbacks(root)[0];
    expect(feedback).toBeDefined();

    handle.destroy();

    expect(feedback?.isConnected).toBe(false);
    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);
    expect(challengeActions(root)).toHaveLength(0);
  });

  it('clears the feedback when switching difficulty at the settlement', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    const feedback = achievementFeedbacks(root)[0];
    expect(feedback).toBeDefined();

    press(
      button(
        root,
        '[data-testid="difficulty-selector"] [data-difficulty="hard"]',
      ),
    );

    expect(feedback?.isConnected).toBe(false);
    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);
    expect(challengeActions(root)).toHaveLength(0);
  });

  it('hides feedback when only the before snapshot read fails and keeps progress', async () => {
    seedAchievementProgress({ snake: 4, tetris: 2 }, 1);
    const originalGet = store.getItem.bind(store);
    let achievementReads = 0;
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        achievementReads += 1;
        if (achievementReads === 1) {
          throw new Error('achievement storage read failed before writes');
        }
      }
      return originalGet(key);
    });
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    dieAgainstTopWall(scene);

    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(unlockedAchievementIds(root)).toEqual([]);
    expect(overlayActions(root)?.textContent).not.toContain('新解锁');
    // The settlement's own write still reads and advances the existing
    // progress instead of replacing it with empty counts.
    const progress = storedAchievementProgress();
    expect(progress.plays.snake).toBe(5);
    expect(progress.plays.tetris).toBe(2);
    expect(progress.dailyDays).toBe(1);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(overlayActions(root)?.children).toHaveLength(3);
    expect(history()).toHaveLength(1);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');
  });

  it('hides feedback when only the after snapshot read fails and keeps progress', async () => {
    seedAchievementProgress({ snake: 4, tetris: 2 }, 1);
    let achievementWritten = false;
    const originalGet = store.getItem.bind(store);
    const originalSet = store.setItem.bind(store);
    vi.spyOn(store, 'setItem').mockImplementation((key, value) => {
      originalSet(key, value);
      if (key === ACHIEVEMENT_KEY) {
        achievementWritten = true;
      }
    });
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY && achievementWritten) {
        throw new Error('achievement storage read failed after writes');
      }
      return originalGet(key);
    });
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    dieAgainstTopWall(scene);

    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(unlockedAchievementIds(root)).toEqual([]);
    expect(overlayActions(root)?.textContent).not.toContain('新解锁');
    const progress = storedAchievementProgress();
    expect(progress.plays.snake).toBe(5);
    expect(progress.plays.tetris).toBe(2);
    expect(progress.dailyDays).toBe(1);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(overlayActions(root)?.children).toHaveLength(3);
    expect(history()).toHaveLength(1);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');
  });

  it('hides feedback and preserves existing progress when every progress read fails', async () => {
    seedAchievementProgress({ snake: 4, tetris: 2 }, 1);
    const originalStored = store.values.get(ACHIEVEMENT_KEY);
    const originalGet = store.getItem.bind(store);
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        throw new Error('achievement storage read failed');
      }
      return originalGet(key);
    });
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    dieAgainstTopWall(scene);

    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(unlockedAchievementIds(root)).toEqual([]);
    expect(overlayActions(root)?.textContent).not.toContain('新解锁');
    // A failed read must skip the achievement write, so the previous counts
    // stay untouched instead of being overwritten with empty progress.
    expect(store.values.get(ACHIEVEMENT_KEY)).toBe(originalStored);
    expect(storedAchievementProgress().plays.snake).toBe(4);
    expect(storedAchievementProgress().plays.tetris).toBe(2);
    expect(storedAchievementProgress().dailyDays).toBe(1);
    // Existing save, challenge, history and best-score writes still happen.
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(overlayActions(root)?.children).toHaveLength(3);
    expect(history()).toHaveLength(1);
    expect(store.values.get(BEST_SCORE_KEYS.normal)).toBe('10');
  });

  it('silently hides feedback when progress reads fail without blocking a daily check-in', async () => {
    seedAchievementProgress({ snake: 1 }, 0);
    const originalStored = store.values.get(ACHIEVEMENT_KEY);
    const originalGet = store.getItem.bind(store);
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        throw new Error('achievement storage read failed');
      }
      return originalGet(key);
    });
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=0,0&seed=7',
      dailyStart(),
    );

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);

    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(unlockedAchievementIds(root)).toEqual([]);
    expect(store.values.get(ACHIEVEMENT_KEY)).toBe(originalStored);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(history()).toHaveLength(1);
    expect(dailyRecords()).toHaveLength(1);
    expect(rawDaily()).not.toBeNull();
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
function parseSnakeCssRules(
  css: string,
  media: string | null = null,
): ParsedCssRule[] {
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
      rules.push(...parseSnakeCssRules(body, prelude.slice('@media'.length).trim()));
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

/**
 * Evaluate the width/height media features used by snake.css against a
 * concrete viewport. Unknown features (hover/pointer) never match, so only the
 * geometry gating the settlement overlay is asserted.
 */
function snakeMediaMatches(query: string, viewport: CssViewport): boolean {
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
        const match =
          /^\(\s*(min|max)-(width|height)\s*:\s*(\d+(?:\.\d+)?)px\s*\)$/i.exec(
            trimmed,
          );
        if (match === null) {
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
        const size = axis === 'width' ? viewport.width : viewport.height;
        return bound === 'max' ? size <= limit : size >= limit;
      }),
  );
}

/** Declarations for one exact selector after matching media queries. */
function snakeDeclarationsAt(
  selector: string,
  viewport: CssViewport,
): Map<string, string> {
  const declarations = new Map<string, string>();
  const wanted = normalizeCssSelector(selector);
  for (const rule of parseSnakeCssRules(SNAKE_CSS)) {
    if (rule.media !== null && !snakeMediaMatches(rule.media, viewport)) {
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

describe('snake run save resume', () => {
  const TEST_HASH = '#/games/snake?debug=1&food=11,10&seed=7';
  /**
   * Switching difficulty opens a new round with a fresh random seed. These
   * seeds pin what the engine spawns after the opening debug fruit at (11,10)
   * is eaten: seed 1 spawns it at (12,12), off the next straight-ahead cell,
   * while seed 6 spawns it directly ahead at (12,10).
   */
  const SAFE_SWITCH_SEED = 1;
  const DIRECT_HIT_SWITCH_SEED = 6;
  const DIFFICULTY_KEY = 'playground:v1:snake.difficulty';
  const CHALLENGE_CARD: ReportCard = {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'lost',
    primaryNumber: 0,
    secondaryNumbers: [3, 150],
    timeLabel: '2026-12-05 20:00',
    accent: '#a3e635',
  };

  interface StoredRunEnvelope {
    version: number;
    gameId: string;
    mode: 'normal' | 'daily';
    daily?: string;
    savedAt: number;
    state: {
      engine: SnakeEngineSnapshot;
      timing: { accumulator: number };
      difficulty: string;
      roundSeed: number;
    };
  }

  function rawRunSave(): string | null {
    return store.values.get(RUN_SAVE_KEY) ?? null;
  }

  function storedRun(): StoredRunEnvelope | null {
    const raw = rawRunSave();
    return raw === null ? null : (JSON.parse(raw) as StoredRunEnvelope);
  }

  function pressedTier(root: HTMLElement): string[] {
    return Array.from(
      root.querySelectorAll<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[aria-pressed="true"]',
      ),
    ).map((element) => element.dataset.difficulty ?? '');
  }

  function difficultyButton(root: HTMLElement, tier: string): HTMLButtonElement {
    return button(root, `[data-testid="difficulty-selector"] [data-difficulty="${tier}"]`);
  }

  function overlayActionChildren(root: HTMLElement): Element[] {
    return Array.from(overlayActions(root)?.children ?? []);
  }

  async function unmount(view: MountedView): Promise<void> {
    view.handle.destroy();
    view.root.remove();
    if (mounted === view) {
      mounted = null;
    }
    await flushBestScoreWrites();
  }

  it('writes snake.run on the first valid direction that starts a round', async () => {
    const { scene } = await mount(TEST_HASH);
    expect(rawRunSave()).toBeNull();

    // The opening snake faces right, so a left turn is rejected without
    // starting the round or touching storage.
    scene.callbacks.onDirection('left');
    expect(scene.engine.currentStatus).toBe('ready');
    expect(rawRunSave()).toBeNull();

    scene.callbacks.onDirection('up');
    expect(scene.engine.currentStatus).toBe('running');
    const saved = storedRun();
    expect(saved?.mode).toBe('normal');
    expect(saved?.state.engine.status).toBe('running');
    expect(saved?.state.engine.turnQueue).toEqual(['up']);
  });

  it('updates snake.run on tick, input, pause, visibilitychange and pagehide', async () => {
    const { root, scene } = await mount(TEST_HASH);
    expect(rawRunSave()).toBeNull();
    scene.scene.readTiming.mockReturnValue({ accumulator: 37 });

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    let saved = storedRun();
    expect(saved).not.toBeNull();
    expect(saved?.version).toBe(1);
    expect(saved?.gameId).toBe('snake');
    expect(saved?.mode).toBe('normal');
    expect(saved?.daily).toBeUndefined();
    expect(saved?.savedAt).toBe(NOW);
    expect(saved?.state.engine.status).toBe('running');
    expect(saved?.state.engine.score).toBe(0);
    expect(saved?.state.timing).toEqual({ accumulator: 37 });
    expect(saved?.state.difficulty).toBe('normal');
    expect(saved?.state.roundSeed).toBe(7);

    expect(stepOnce(scene)).toBe('ate');
    saved = storedRun();
    expect(saved?.state.engine.score).toBe(10);
    expect(saved?.state.engine.snake).toEqual(scene.engine.state.snake);

    scene.callbacks.onDirection('up');
    expect(storedRun()?.state.engine.turnQueue).toEqual(['up']);

    vi.setSystemTime(NOW + 5_000);
    window.dispatchEvent(new Event('pagehide'));
    expect(storedRun()?.savedAt).toBe(NOW + 5_000);
    expect(storedRun()?.state.engine.turnQueue).toEqual(['up']);

    press(button(root, '[data-action="pause"]'));
    expect(scene.engine.currentStatus).toBe('paused');
    expect(storedRun()?.state.engine.status).toBe('paused');

    vi.setSystemTime(NOW + 6_000);
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true,
    });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      Reflect.deleteProperty(document, 'hidden');
    }
    expect(scene.engine.currentStatus).toBe('paused');
    expect(storedRun()?.savedAt).toBe(NOW + 6_000);
  });

  it('shows the resume prompt after reload and continues the exact round through settlement', async () => {
    const first = await mount(TEST_HASH);
    // The tier switch draws a fresh round seed; pin it so the post-eat fruit
    // is not directly ahead and the resumed step is a plain move. The
    // direct-hit path is covered by the dedicated resume test below.
    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(SAFE_SWITCH_SEED));
    press(difficultyButton(first.root, 'hard'));
    expect(random).toHaveBeenCalledTimes(1);
    expect(pressedTier(first.root)).toEqual(['hard']);
    first.scene.scene.readTiming.mockReturnValue({ accumulator: 123 });
    press(
      button(first.root, '[data-testid="overlay"] [data-action="primary"]'),
    );
    expect(stepOnce(first.scene)).toBe('ate');
    const beforeState = first.scene.engine.state;
    expect(beforeState.food).toEqual({ x: 12, y: 12 });
    const beforeSnapshot = first.scene.engine.snapshot();
    const savedRoundSeed = storedRun()?.state.roundSeed;
    expect(typeof savedRoundSeed).toBe('number');
    await flushBestScoreWrites();
    // Simulate a round whose live best-score write was lost while its run
    // snapshot survived, so resuming must still raise and persist the record.
    store.setItem(BEST_SCORE_KEYS.hard, '5');
    await unmount(first);

    // A different local preference must not replace the saved round's tier,
    // and merely restoring the prompt must not overwrite that preference.
    store.setItem(DIFFICULTY_KEY, 'easy');
    const second = await mount(TEST_HASH);
    expect(pressedTier(second.root)).toEqual(['hard']);
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    // The ready prompt keeps a fresh ready engine and HUD so the existing
    // first-screen readiness contract and debug seam stay untouched until the
    // player chooses to continue.
    expect(second.scene.engine.currentStatus).toBe('ready');
    expect(second.scene.engine.state.score).toBe(0);
    expect(second.scene.engine.state.snake).toHaveLength(3);
    expect(
      (
        window as unknown as { __playground?: { getState(): SnakeSnapshot } }
      ).__playground?.getState().status,
    ).toBe('ready');
    expect(textOf(second.root, 'score')).toBe('0');
    expect(textOf(second.root, 'length')).toBe('3');
    expect(textOf(second.root, 'best')).toBe('5');
    expect(
      second.root
        .querySelector('[data-testid="snake-game"]')
        ?.getAttribute('data-status'),
    ).toBe('ready');

    const resume = button(second.root, '[data-testid="run-resume"]');
    const discard = button(second.root, '[data-testid="run-discard"]');
    expect(resume.textContent?.trim()).toBe('继续上一局');
    expect(resume.getAttribute('data-action')).toBe('primary');
    expect(resume).toBe(
      button(second.root, '[data-testid="overlay"] [data-action="primary"]'),
    );
    expect(discard.textContent?.trim()).toBe('重新开始');
    // The ready resume prompt lands focus on the primary continue action and
    // both buttons are native, tabbable controls.
    expect(document.activeElement).toBe(resume);
    discard.focus();
    expect(document.activeElement).toBe(discard);
    resume.focus();
    expect(document.activeElement).toBe(resume);
    expect(overlayActions(second.root)?.classList.contains('snake-overlay-actions--resume')).toBe(
      true,
    );
    expect(overlayActionChildren(second.root)).toEqual([resume, discard]);
    expect(
      second.root.querySelector('[data-testid="overlay"]')?.hasAttribute('hidden'),
    ).toBe(false);

    press(resume);
    const resumed = sceneState();
    expect(resumed).not.toBe(second.scene);
    expect(second.scene.scene.destroy).toHaveBeenCalledTimes(1);
    expect(resumed.scene.restoreTiming).toHaveBeenCalledWith({
      accumulator: 123,
    });
    expect(resumed.engine.currentStatus).toBe('running');
    expect(announcerText(second.root)).toBe('游戏继续');
    expect(resumed.engine.snapshot()).toEqual(beforeSnapshot);
    expect(resumed.engine.state).toEqual(beforeState);
    expect(
      second.root.querySelector('[data-testid="overlay"]')?.hasAttribute('hidden'),
    ).toBe(true);
    expect(second.root.querySelector('[data-testid="run-resume"]')).toBeNull();
    expect(second.root.querySelector('[data-testid="run-discard"]')).toBeNull();
    expect(overlayActions(second.root)?.classList.contains('snake-overlay-actions--resume')).toBe(
      false,
    );
    expect(textOf(second.root, 'score')).toBe('10');

    const beforeStep = resumed.engine.state;
    stepOnce(resumed);
    expect(resumed.engine.state.snake).not.toEqual(beforeStep.snake);
    expect(resumed.engine.state.score).toBe(10);
    await flushBestScoreWrites();
    expect(store.values.get(BEST_SCORE_KEYS.hard)).toBe('10');

    dieAgainstTopWall(resumed);
    expect(resumed.engine.currentStatus).toBe('gameover');
    expect(overlayTitle(second.root)).toBe('新纪录！');
    expect(history()).toHaveLength(1);
    expect(rawRunSave()).toBeNull();
    expect(storedAchievementProgress().plays.snake).toBe(1);
    expect(decodeSettlementAction(second.root).seed).toBe(savedRoundSeed);
    expect(decodeSettlementAction(second.root).config).toEqual({
      difficulty: 'hard',
    });
  });

  it('restores the exact round when the post-eat fruit lies directly ahead', async () => {
    const first = await mount(TEST_HASH);
    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(DIRECT_HIT_SWITCH_SEED));
    press(difficultyButton(first.root, 'hard'));
    expect(random).toHaveBeenCalledTimes(1);
    press(
      button(first.root, '[data-testid="overlay"] [data-action="primary"]'),
    );
    expect(stepOnce(first.scene)).toBe('ate');
    expect(first.scene.engine.state.score).toBe(10);
    // The pinned seed spawns the next fruit directly ahead of the head, so
    // the next step legitimately eats again and raises the score to 20.
    expect(first.scene.engine.state.food).toEqual({ x: 12, y: 10 });
    const beforeState = first.scene.engine.state;
    const beforeSnapshot = first.scene.engine.snapshot();
    expect(storedRun()?.state.engine).toEqual(beforeSnapshot);
    await flushBestScoreWrites();
    await unmount(first);

    const second = await mount(TEST_HASH);
    expect(second.scene.engine.currentStatus).toBe('ready');
    press(button(second.root, '[data-testid="run-resume"]'));
    const resumed = sceneState();
    expect(resumed.engine.snapshot()).toEqual(beforeSnapshot);
    expect(resumed.engine.state).toEqual(beforeState);

    const reference = new SnakeEngine({
      ...snakeConfigForDifficulty('hard'),
      rng: createSeededRng(DIRECT_HIT_SWITCH_SEED),
      initialFood: { x: 11, y: 10 },
    });
    reference.start();
    expect(reference.step()).toBe('ate');
    expect(reference.step()).toBe('ate');
    expect(stepOnce(resumed)).toBe('ate');
    expect(resumed.engine.state.score).toBe(20);
    // Matching the reference after the second meal proves the restored RNG
    // progress, not only the saved food position, continued the round.
    expect(resumed.engine.state).toEqual(reference.state);
    await flushBestScoreWrites();
  });

  it('restores an auto-paused round to the paused overlay and lets the player continue', async () => {
    const first = await mount(TEST_HASH);
    press(
      button(first.root, '[data-testid="overlay"] [data-action="primary"]'),
    );
    expect(stepOnce(first.scene)).toBe('ate');
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true,
    });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      Reflect.deleteProperty(document, 'hidden');
    }
    expect(first.scene.engine.currentStatus).toBe('paused');
    expect(storedRun()?.state.engine.status).toBe('paused');
    const pausedScore = first.scene.engine.state.score;
    await unmount(first);

    const second = await mount(TEST_HASH);
    expect(
      button(second.root, '[data-testid="run-resume"]').textContent?.trim(),
    ).toBe('继续上一局');
    expect(second.scene.engine.currentStatus).toBe('ready');
    press(button(second.root, '[data-testid="run-resume"]'));
    const resumed = sceneState();
    expect(resumed.engine.currentStatus).toBe('paused');
    expect(announcerText(second.root)).toBe('游戏已暂停');
    expect(textOf(second.root, 'overlay-title')).toBe('已暂停');
    expect(textOf(second.root, 'overlay-kicker')).toBe('PAUSED');
    const primary = button(
      second.root,
      '[data-testid="overlay"] [data-action="primary"]',
    );
    expect(primary.textContent?.trim()).toBe('继续游戏');
    expect(primary.getAttribute('data-testid')).toBeNull();
    expect(textOf(second.root, 'score')).toBe(String(pausedScore));
    expect(storedRun()?.state.engine.status).toBe('paused');

    press(primary);
    expect(resumed.engine.currentStatus).toBe('running');
    expect(resumed.engine.state.score).toBe(pausedScore);
    expect(announcerText(second.root)).toBe('游戏继续');
    expect(storedRun()?.state.engine.status).toBe('running');
  });

  it('restarts a fresh round from the resume prompt, deleting only snake.run', async () => {
    const first = await mount(TEST_HASH);
    press(
      button(first.root, '[data-testid="overlay"] [data-action="primary"]'),
    );
    expect(stepOnce(first.scene)).toBe('ate');
    const oldRaw = rawRunSave();
    await unmount(first);
    store.setItem('playground:v1:snake.unrelated', 'keep');
    store.setItem('playground:v1:tetris.run', '{"keep":true}');
    store.removes.length = 0;

    const second = await mount(TEST_HASH);
    const discard = button(second.root, '[data-testid="run-discard"]');
    expect(discard.textContent?.trim()).toBe('重新开始');
    press(discard);

    expect(store.removes).toContain(RUN_SAVE_KEY);
    expect(second.scene.engine.currentStatus).toBe('running');
    expect(announcerText(second.root)).toBe('游戏重新开始');
    expect(second.scene.engine.state.score).toBe(0);
    expect(second.scene.engine.state.snake).toHaveLength(3);
    expect(textOf(second.root, 'score')).toBe('0');
    expect(rawRunSave()).not.toBe(oldRaw);
    const fresh = storedRun();
    expect(fresh?.state.engine.status).toBe('running');
    expect(fresh?.state.engine.score).toBe(0);
    expect(fresh?.state.engine.snake).toHaveLength(3);
    expect(store.values.get('playground:v1:snake.unrelated')).toBe('keep');
    expect(store.values.get('playground:v1:tetris.run')).toBe('{"keep":true}');
    expect(second.root.querySelector('[data-testid="run-resume"]')).toBeNull();
    expect(second.root.querySelector('[data-testid="run-discard"]')).toBeNull();
    expect(overlayActions(second.root)?.classList.contains('snake-overlay-actions--resume')).toBe(
      false,
    );
  });

  it('clears snake.run on settlement', async () => {
    const { root, scene } = await mount(TEST_HASH);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(rawRunSave()).not.toBeNull();
    store.removes.length = 0;

    dieAgainstTopWall(scene);
    expect(rawRunSave()).toBeNull();
    expect(store.removes).toContain(RUN_SAVE_KEY);
    expect(root.querySelector('[data-testid="run-resume"]')).toBeNull();
    expect(root.querySelector('[data-testid="run-discard"]')).toBeNull();
  });

  it('clears the old round and saves the fresh one on restart', async () => {
    const { root, scene } = await mount(TEST_HASH);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    const oldRaw = rawRunSave();
    store.removes.length = 0;

    press(button(root, '[data-action="restart"]'));
    expect(store.removes).toContain(RUN_SAVE_KEY);
    expect(scene.engine.currentStatus).toBe('running');
    expect(scene.engine.state.score).toBe(0);
    expect(scene.engine.state.snake).toHaveLength(3);
    expect(rawRunSave()).not.toBe(oldRaw);
    const fresh = storedRun();
    expect(fresh?.state.engine.status).toBe('running');
    expect(fresh?.state.engine.score).toBe(0);
  });

  it('clears snake.run when switching difficulty', async () => {
    const { root, scene } = await mount(TEST_HASH);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).toBe('ate');
    expect(rawRunSave()).not.toBeNull();
    store.removes.length = 0;

    press(difficultyButton(root, 'hard'));
    expect(scene.engine.currentStatus).toBe('ready');
    expect(rawRunSave()).toBeNull();
    expect(store.removes).toContain(RUN_SAVE_KEY);
    expect(root.querySelector('[data-testid="run-resume"]')).toBeNull();
    expect(root.querySelector('[data-testid="run-discard"]')).toBeNull();
    expect(
      button(root, '[data-testid="overlay"] [data-action="primary"]').textContent?.trim(),
    ).toBe('开始游戏');
    expect(overlayActionChildren(root)).toHaveLength(1);
  });

  it('clears snake.run when a round settles as won', async () => {
    // Build a legal Hamiltonian-path round one food away from filling the
    // board, so stepping once wins through the real engine.
    const path: Array<{ x: number; y: number }> = [];
    for (let y = 0; y < 20; y += 1) {
      for (let offset = 0; offset < 20; offset += 1) {
        path.push({ x: y % 2 === 0 ? offset : 19 - offset, y });
      }
    }
    const food = path[0];
    const head = path[1];
    if (!food || !head) {
      throw new Error('expected a 400-cell path');
    }
    const body = path.slice(2);
    const config = snakeConfigForDifficulty('normal');
    const winningEngine = SnakeEngine.fromSnapshot({
      config,
      initialSnake: null,
      initialDirection: 'left',
      initialFood: null,
      snake: [head, ...body],
      food,
      direction: 'left',
      turnQueue: [],
      status: 'running',
      score: 0,
      stepMs: config.initialStepMs,
      rngState: 1,
    });
    store.setItem(
      RUN_SAVE_KEY,
      JSON.stringify({
        version: 1,
        gameId: 'snake',
        mode: 'normal',
        savedAt: NOW,
        state: {
          engine: winningEngine.snapshot(),
          timing: { accumulator: 0 },
          difficulty: 'normal',
          roundSeed: 7,
        },
      }),
    );
    const view = await mount(TEST_HASH);
    const resume = button(view.root, '[data-testid="run-resume"]');
    expect(resume.textContent?.trim()).toBe('继续上一局');
    expect(view.scene.engine.currentStatus).toBe('ready');
    press(resume);
    const resumed = sceneState();
    expect(resumed.engine.currentStatus).toBe('running');
    expect(rawRunSave()).not.toBeNull();
    store.removes.length = 0;

    const result = resumed.engine.step();
    expect(result).toBe('won');
    resumed.callbacks.onStep(result);

    expect(rawRunSave()).toBeNull();
    expect(store.removes).toContain(RUN_SAVE_KEY);
    expect(overlayTitle(view.root)).toBe('全盘制胜');
    expect(view.root.querySelector('[data-testid="run-resume"]')).toBeNull();
    expect(view.root.querySelector('[data-testid="run-discard"]')).toBeNull();
    expect(
      button(view.root, '[data-testid="overlay"] [data-action="primary"]').textContent?.trim(),
    ).toBe('再来一局');
  });

  it('keeps snake.run byte-for-byte untouched while the resume prompt waits', async () => {
    const first = await mount(TEST_HASH);
    press(button(first.root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(first.scene)).toBe('ate');
    await unmount(first);
    const promptRaw = rawRunSave();
    expect(promptRaw).not.toBeNull();
    store.setItem('playground:v1:snake.unrelated', 'keep');
    store.setItem('playground:v1:tetris.run', '{"keep":true}');
    store.setItem(DIFFICULTY_KEY, 'easy');

    const second = await mount(TEST_HASH);
    expect(
      button(second.root, '[data-testid="run-resume"]').textContent?.trim(),
    ).toBe('继续上一局');
    expect(second.scene.engine.currentStatus).toBe('ready');
    expect(rawRunSave()).toBe(promptRaw);
    store.sets.length = 0;
    store.removes.length = 0;

    vi.setSystemTime(NOW + 2_000);
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true,
    });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      Reflect.deleteProperty(document, 'hidden');
    }
    vi.setSystemTime(NOW + 3_000);
    window.dispatchEvent(new Event('pagehide'));
    expect(rawRunSave()).toBe(promptRaw);
    expect(store.sets).not.toContain(RUN_SAVE_KEY);
    expect(store.removes).not.toContain(RUN_SAVE_KEY);
    vi.setSystemTime(NOW + 4_000);
    second.handle.destroy();
    expect(rawRunSave()).toBe(promptRaw);
    expect(store.sets).not.toContain(RUN_SAVE_KEY);
    expect(store.removes).not.toContain(RUN_SAVE_KEY);
    expect(second.scene.engine.currentStatus).toBe('ready');
    expect(second.root.querySelector('[data-testid="run-resume"]')).not.toBeNull();
    expect(
      second.root.querySelector('[data-testid="overlay"]')?.hasAttribute('hidden'),
    ).toBe(false);
    expect(store.values.get('playground:v1:snake.unrelated')).toBe('keep');
    expect(store.values.get('playground:v1:tetris.run')).toBe('{"keep":true}');
    expect(store.values.get(DIFFICULTY_KEY)).toBe('easy');
    second.root.remove();
    mounted = null;
  });

  it('resets the resume prompt state when switching difficulty', async () => {
    const first = await mount(TEST_HASH);
    press(button(first.root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(first.scene)).toBe('ate');
    await unmount(first);
    store.removes.length = 0;

    const second = await mount(TEST_HASH);
    expect(
      button(second.root, '[data-testid="run-resume"]').textContent?.trim(),
    ).toBe('继续上一局');
    expect(second.scene.engine.currentStatus).toBe('ready');

    press(difficultyButton(second.root, 'hard'));

    expect(second.scene.engine.currentStatus).toBe('ready');
    expect(rawRunSave()).toBeNull();
    expect(store.removes).toContain(RUN_SAVE_KEY);
    expect(second.root.querySelector('[data-testid="run-resume"]')).toBeNull();
    expect(second.root.querySelector('[data-testid="run-discard"]')).toBeNull();
    expect(overlayActionChildren(second.root)).toHaveLength(1);
    expect(
      overlayActions(second.root)?.classList.contains('snake-overlay-actions--resume'),
    ).toBe(false);
    expect(
      button(second.root, '[data-testid="overlay"] [data-action="primary"]').textContent?.trim(),
    ).toBe('开始游戏');
    expect(
      second.root.querySelector('[data-testid="snake-game"]')?.getAttribute('data-status'),
    ).toBe('ready');
    expect(
      button(second.root, '[data-testid="dpad-center"]').getAttribute('aria-label'),
    ).toBe('开始游戏');

    // The cleared round must not be revived when the start button is pressed.
    press(button(second.root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(second.scene.engine.currentStatus).toBe('running');
    expect(second.scene.engine.state.score).toBe(0);
    expect(second.scene.engine.state.snake).toHaveLength(3);
  });

  it('ignores pause toggles while the resume prompt waits', async () => {
    const first = await mount(TEST_HASH);
    press(button(first.root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(first.scene)).toBe('ate');
    await unmount(first);
    const promptRaw = rawRunSave();
    expect(promptRaw).not.toBeNull();

    const second = await mount(TEST_HASH);
    expect(storedRun()?.state.engine.status).toBe('running');
    expect(second.scene.engine.currentStatus).toBe('ready');
    expect(second.scene.engine.state.status).toBe('ready');
    store.sets.length = 0;
    store.removes.length = 0;
    vi.setSystemTime(NOW + 1_000);

    second.scene.callbacks.onPauseToggle();

    expect(second.scene.engine.currentStatus).toBe('ready');
    expect(second.scene.engine.state.status).toBe('ready');
    expect(rawRunSave()).toBe(promptRaw);
    expect(store.sets).not.toContain(RUN_SAVE_KEY);
    expect(store.removes).not.toContain(RUN_SAVE_KEY);
    expect(second.root.querySelector('[data-testid="run-resume"]')).not.toBeNull();
    expect(second.root.querySelector('[data-testid="run-discard"]')).not.toBeNull();
    expect(
      second.root.querySelector('[data-testid="overlay"]')?.hasAttribute('hidden'),
    ).toBe(false);
    expect(
      button(second.root, '[data-testid="dpad-center"]').getAttribute('aria-label'),
    ).toBe('继续上一局');
  });

  it('ignores direction input while the resume prompt waits', async () => {
    const first = await mount(TEST_HASH);
    press(button(first.root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(first.scene)).toBe('ate');
    await unmount(first);
    const promptRaw = rawRunSave();
    expect(promptRaw).not.toBeNull();

    const second = await mount(TEST_HASH);
    expect(second.scene.engine.currentStatus).toBe('ready');
    const readySnapshot = second.scene.engine.snapshot();
    store.sets.length = 0;
    store.removes.length = 0;

    // Keyboard / swipe directions arrive through the scene callback while the
    // D-pad buttons call handleDirection directly; neither may start the fresh
    // ready engine or overwrite the saved round behind the prompt.
    second.scene.callbacks.onDirection('up');
    press(button(second.root, '[data-direction="up"]'));

    expect(second.scene.engine.currentStatus).toBe('ready');
    expect(second.scene.engine.snapshot()).toEqual(readySnapshot);
    expect(
      (
        window as unknown as { __playground?: { getState(): SnakeSnapshot } }
      ).__playground?.getState().status,
    ).toBe('ready');
    expect(rawRunSave()).toBe(promptRaw);
    expect(store.sets).not.toContain(RUN_SAVE_KEY);
    expect(store.removes).not.toContain(RUN_SAVE_KEY);
    expect(second.root.querySelector('[data-testid="run-resume"]')).not.toBeNull();
    expect(second.root.querySelector('[data-testid="run-discard"]')).not.toBeNull();
    expect(
      second.root.querySelector('[data-testid="overlay"]')?.hasAttribute('hidden'),
    ).toBe(false);
  });

  it('arms debug fixed ticks when resuming a round', async () => {
    const first = await mount(TEST_HASH);
    press(button(first.root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(first.scene)).toBe('ate');
    await unmount(first);

    const second = await mount(`${TEST_HASH}&ticks=4`);
    expect(second.scene.scene.requestFixedTicks).not.toHaveBeenCalled();
    expect(runtimeState.resume).not.toHaveBeenCalled();

    press(button(second.root, '[data-testid="run-resume"]'));
    const resumed = sceneState();
    expect(resumed.scene.requestFixedTicks).toHaveBeenCalledWith(4);
    expect(runtimeState.resume).toHaveBeenCalledTimes(1);
    // Fixed-tick rounds freeze after the capture sequence; a blur must not
    // pause the resumed round before those ticks are advanced.
    window.dispatchEvent(new Event('blur'));
    expect(resumed.engine.currentStatus).toBe('running');

    resumed.callbacks.onFixedTicks?.(4);
    expect(
      second.root.querySelector<HTMLElement>('[data-testid="snake-game"]')?.dataset
        .debugTicks,
    ).toBe('4');
  });

  it('persists the latest scene timing and clock when the view is destroyed', async () => {
    const { root, scene, handle } = await mount(TEST_HASH);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');
    const initial = storedRun();
    expect(initial?.state.timing).toEqual({ accumulator: 0 });
    expect(initial?.savedAt).toBe(NOW);

    scene.scene.readTiming.mockReturnValue({ accumulator: 77 });
    vi.setSystemTime(NOW + 4_000);
    handle.destroy();

    const after = storedRun();
    expect(after?.state.timing).toEqual({ accumulator: 77 });
    expect(after?.savedAt).toBe(NOW + 4_000);
    expect(after?.state.engine.status).toBe('running');
    expect(after?.state.engine.snake).toEqual(scene.engine.state.snake);
    root.remove();
    mounted = null;
  });

  it('self-heals corrupted snake.run payloads without touching other keys', async () => {
    const running = new SnakeEngine({ rng: createSeededRng(7) });
    running.start();
    const runningSnapshot = running.snapshot();
    const ready = new SnakeEngine({ rng: createSeededRng(7) });
    const envelope = (state: Record<string, unknown>): string =>
      JSON.stringify({
        version: 1,
        gameId: 'snake',
        mode: 'normal',
        savedAt: 123,
        state,
      });
    const validState = {
      engine: runningSnapshot,
      timing: { accumulator: 0 },
      difficulty: 'normal',
      roundSeed: 7,
    };
    const payloads = [
      '{not valid json',
      envelope({
        engine: {},
        timing: { accumulator: 0 },
        difficulty: 'normal',
        roundSeed: 7,
      }),
      envelope({ ...validState, timing: { accumulator: -5 } }),
      // Difficulty tier not in the selectable set.
      envelope({ ...validState, difficulty: 'insane' }),
      // roundSeed must be an integer in the uint32 range.
      envelope({ ...validState, roundSeed: '7' }),
      envelope({ ...validState, roundSeed: 1.5 }),
      envelope({ ...validState, roundSeed: -1 }),
      envelope({ ...validState, roundSeed: 0x1_0000_0000 }),
      // Scene timing must be a plain object with a non-negative finite number.
      envelope({ ...validState, timing: null }),
      envelope({ ...validState, timing: '0' }),
      // The pre-contract shape keyed scene timing as `scene` is not accepted.
      envelope({
        difficulty: 'normal',
        roundSeed: 7,
        engine: runningSnapshot,
        scene: { accumulator: 0 },
      }),
      envelope({ ...validState, timing: { accumulator: '0' } }),
      envelope({ ...validState, timing: { accumulator: null } }),
      envelope({ ...validState, timing: { accumulator: '__INF__' } }).replace(
        '"__INF__"',
        '1e999',
      ),
      // Finished and idle engine snapshots are not resumable.
      envelope({ ...validState, engine: ready.snapshot() }),
      envelope({
        ...validState,
        engine: { ...runningSnapshot, status: 'gameover' },
      }),
      envelope({
        ...validState,
        engine: { ...runningSnapshot, status: 'won', food: null },
      }),
      // Stored tier disagrees with the snapshot's engine config.
      envelope({ ...validState, difficulty: 'hard' }),
    ];
    const preserved: Record<string, string> = {
      [DIFFICULTY_KEY]: 'normal',
      [BEST_SCORE_KEYS.normal]: '12',
      [HIGH_SCORE_KEY]: '7',
      'playground:v1:tetris.run': '{"keep":true}',
      'playground:v1:snake.unrelated': 'keep',
    };
    for (const [key, value] of Object.entries(preserved)) {
      store.setItem(key, value);
    }

    for (const payload of payloads) {
      store.setItem(RUN_SAVE_KEY, payload);
      store.removes.length = 0;
      const view = await mount(TEST_HASH);
      expect(rawRunSave()).toBeNull();
      expect(store.removes).toContain(RUN_SAVE_KEY);
      expect(
        button(view.root, '[data-testid="overlay"] [data-action="primary"]').textContent?.trim(),
      ).toBe('开始游戏');
      expect(view.root.querySelector('[data-testid="run-resume"]')).toBeNull();
      expect(view.root.querySelector('[data-testid="run-discard"]')).toBeNull();
      expect(overlayActionChildren(view.root)).toHaveLength(1);
      expect(
        overlayActions(view.root)?.classList.contains('snake-overlay-actions--resume'),
      ).toBe(false);
      for (const [key, value] of Object.entries(preserved)) {
        expect(store.values.get(key)).toBe(value);
      }
      await unmount(view);
    }
  });

  it('offers no resume on daily date or mode mismatch and keeps the saved round untouched', async () => {
    const first = await mount(TEST_HASH, dailyStart());
    press(
      button(first.root, '[data-testid="overlay"] [data-action="primary"]'),
    );
    expect(stepOnce(first.scene)).toBe('ate');
    expect(storedRun()?.mode).toBe('daily');
    expect(storedRun()?.daily).toBe(DAILY_DATE);
    await unmount(first);
    const dailyRaw = rawRunSave();
    expect(dailyRaw).not.toBeNull();

    // A normal start expects a normal envelope; the stored daily round stays.
    store.removes.length = 0;
    const normalView = await mount(TEST_HASH);
    expect(rawRunSave()).toBe(dailyRaw);
    expect(store.removes).not.toContain(RUN_SAVE_KEY);
    expect(
      button(normalView.root, '[data-testid="overlay"] [data-action="primary"]')
        .textContent?.trim(),
    ).toBe('开始游戏');
    expect(normalView.root.querySelector('[data-testid="run-resume"]')).toBeNull();
    expect(normalView.root.querySelector('[data-testid="run-discard"]')).toBeNull();
    expect(overlayActionChildren(normalView.root)).toHaveLength(1);
    await unmount(normalView);

    // A daily start on another day must not resume or delete the old day.
    const otherDay: GameStart = { ...dailyStart(), daily: '1970-01-02' };
    store.removes.length = 0;
    const otherView = await mount(TEST_HASH, otherDay);
    expect(rawRunSave()).toBe(dailyRaw);
    expect(store.removes).not.toContain(RUN_SAVE_KEY);
    expect(otherView.root.querySelector('[data-testid="run-resume"]')).toBeNull();
    expect(otherView.root.querySelector('[data-testid="run-discard"]')).toBeNull();
    expect(
      button(otherView.root, '[data-testid="overlay"] [data-action="primary"]')
        .textContent?.trim(),
    ).toBe('开始游戏');
    expect(overlayActionChildren(otherView.root)).toHaveLength(1);
    await unmount(otherView);

    // The matching day shows the prompt and continues the daily round.
    const sameDay = await mount(TEST_HASH, dailyStart());
    const resume = button(sameDay.root, '[data-testid="run-resume"]');
    expect(resume.textContent?.trim()).toBe('继续上一局');
    expect(sameDay.scene.engine.currentStatus).toBe('ready');
    press(resume);
    const resumed = sceneState();
    expect(resumed.engine.currentStatus).toBe('running');
    expect(resumed.engine.state.score).toBe(10);
    expect(storedRun()?.mode).toBe('daily');
    expect(storedRun()?.daily).toBe(DAILY_DATE);
  });

  it.each([
    [
      'challenge',
      {
        seed: 7,
        config: { difficulty: 'normal' },
        challenge: { card: CHALLENGE_CARD },
      } satisfies GameStart,
    ],
    [
      'ghost',
      {
        seed: 7,
        config: { difficulty: 'normal' },
        ghost: {} as NonNullable<GameStart['ghost']>,
      } satisfies GameStart,
    ],
  ])('never reads, writes or clears snake.run for a %s start', async (_label, start) => {
    const seeded = await mount(TEST_HASH);
    press(button(seeded.root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(seeded.scene)).toBe('ate');
    await unmount(seeded);
    // Corrupt JSON would be self-healed by any read, so it staying byte-for-byte
    // intact proves the challenge/ghost mount never touched the key.
    store.setItem(RUN_SAVE_KEY, '{broken');
    const rawBefore = rawRunSave();
    store.sets.length = 0;
    store.removes.length = 0;

    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=0,0&seed=7',
      start,
    );
    expect(root.querySelector('[data-testid="run-resume"]')).toBeNull();
    expect(root.querySelector('[data-testid="run-discard"]')).toBeNull();
    expect(overlayActionChildren(root)).toHaveLength(1);

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(stepOnce(scene)).not.toBe('idle');
    scene.callbacks.onDirection('up');
    press(button(root, '[data-action="pause"]'));
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true,
    });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      Reflect.deleteProperty(document, 'hidden');
    }
    window.dispatchEvent(new Event('pagehide'));
    expect(rawRunSave()).toBe(rawBefore);
    expect(store.sets).not.toContain(RUN_SAVE_KEY);
    expect(store.removes).not.toContain(RUN_SAVE_KEY);

    // Resume, finish the round, restart and switch difficulty: none of them
    // may write or clear the key.
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    dieAgainstTopWall(scene);
    expect(rawRunSave()).toBe(rawBefore);
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');
    press(difficultyButton(root, 'hard'));
    expect(scene.engine.currentStatus).toBe('ready');
    expect(rawRunSave()).toBe(rawBefore);
    expect(store.sets).not.toContain(RUN_SAVE_KEY);
    expect(store.removes).not.toContain(RUN_SAVE_KEY);
  });
});

describe('snake keyboard accessibility', () => {
  it('drives every control-panel keycap from the shared Snake table', async () => {
    const { root } = await mount();
    const panel = root.querySelector<HTMLElement>('[data-testid="snake-controls"]');
    expect(panel).not.toBeNull();
    const rendered = [...(panel?.querySelectorAll('kbd') ?? [])].map((kbd) => ({
      code: kbd.dataset.code ?? '',
      keycap: kbd.textContent?.trim() ?? '',
    }));
    const shared = keyboardKeycapsFor('snake');
    expect(rendered).toHaveLength(shared.length);
    expect(new Set(rendered.map((item) => item.code))).toEqual(
      new Set(shared.map((item) => item.code)),
    );
    for (const item of rendered) {
      expect(item.keycap).toBe(keyboardKeycapFor('snake', item.code));
    }
    expect(rendered.some((item) => item.keycap === '')).toBe(false);

    // The panel must not keep a second hard-coded copy of the keycap copy.
    const viewSource = readFileSync(
      join(process.cwd(), 'src', 'games', 'snake', 'snake-view.ts'),
      'utf8',
    );
    for (const { keycap } of shared) {
      expect(viewSource).not.toContain(`<kbd>${keycap}</kbd>`);
    }
  });

  it('keeps the ready-to-settlement keyboard loop reachable in the current view', async () => {
    harness.forwardKeys = true;
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');
    const dispatchKey = (
      target: EventTarget,
      code: string,
      key: string,
    ): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', {
        code,
        key,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event;
    };
    const focusedKey = (code: string, key: string): KeyboardEvent => {
      const target =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : document.body;
      return dispatchKey(target, code, key);
    };

    // Ready: the primary start action owns focus and native Enter/Space is not
    // intercepted by the view or the scene.
    const start = button(
      root,
      '[data-testid="overlay"] [data-action="primary"]',
    );
    expect(document.activeElement).toBe(start);
    expect(start.textContent?.trim()).toBe('开始游戏');
    expect(focusedKey('Enter', 'Enter').defaultPrevented).toBe(false);
    press(start);
    expect(scene.engine.currentStatus).toBe('running');
    expect(announcerText(root)).toBe('游戏开始');
    expect(root.querySelector('[data-testid="overlay"]')?.hasAttribute('hidden'))
      .toBe(true);
    expect(document.activeElement).not.toBe(start);

    // A valid operation key reaches the running engine.
    const turn = focusedKey('ArrowUp', 'ArrowUp');
    expect(turn.defaultPrevented).toBe(true);
    expect(scene.engine.snapshot().turnQueue).toEqual(['up']);

    // Pause moves focus to the visible continue action and announces it.
    expect(focusedKey('KeyP', 'p').defaultPrevented).toBe(true);
    expect(scene.engine.currentStatus).toBe('paused');
    expect(announcerText(root)).toBe('游戏已暂停');
    const resume = button(
      root,
      '[data-testid="overlay"] [data-action="primary"]',
    );
    expect(resume.textContent?.trim()).toBe('继续游戏');
    expect(document.activeElement).toBe(resume);

    // Continue: native Enter activates the focused button, the hidden overlay
    // releases focus and the shared resume announcement is used.
    expect(focusedKey('Enter', 'Enter').defaultPrevented).toBe(false);
    press(resume);
    expect(scene.engine.currentStatus).toBe('running');
    expect(announcerText(root)).toBe('游戏继续');
    expect(root.querySelector('[data-testid="overlay"]')?.hasAttribute('hidden'))
      .toBe(true);
    expect(document.activeElement).not.toBe(resume);

    // A paused round restarted by R or the restart button is a fresh round, so
    // its announcement must be restart rather than resume or start.
    expect(focusedKey('KeyP', 'p').defaultPrevented).toBe(true);
    expect(scene.engine.currentStatus).toBe('paused');
    expect(focusedKey('KeyR', 'r').defaultPrevented).toBe(true);
    expect(scene.engine.currentStatus).toBe('running');
    expect(announcerText(root)).toBe('游戏重新开始');
    expect(focusedKey('KeyP', 'p').defaultPrevented).toBe(true);
    expect(scene.engine.currentStatus).toBe('paused');
    press(button(root, '[data-action="restart"]'));
    expect(scene.engine.currentStatus).toBe('running');
    expect(announcerText(root)).toBe('游戏重新开始');

    // Finish the round: settlement announces the end and focuses replay while
    // every settlement action is focusable and keeps native activation.
    dieAgainstTopWall(scene);
    expect(announcerText(root)).toBe('游戏结束');
    const replay = button(
      root,
      '[data-testid="overlay"] [data-action="primary"]',
    );
    expect(replay.textContent?.trim()).toBe('再来一局');
    expect(document.activeElement).toBe(replay);
    const save = saveButtons(root)[0];
    expect(save).toBeDefined();
    const challenge = root.querySelector<HTMLButtonElement>(
      '[data-testid="challenge-button"]',
    );
    expect(challenge).not.toBeNull();
    save?.focus();
    expect(document.activeElement).toBe(save);
    expect(focusedKey('Enter', 'Enter').defaultPrevented).toBe(false);
    press(save as HTMLButtonElement);
    await settleSave();
    expect(harness.exportedCards).toHaveLength(1);
    expect(announcerText(root)).toBe('战报已保存');

    // Replaying from the focused primary action starts a clean round.
    replay.focus();
    expect(document.activeElement).toBe(replay);
    expect(focusedKey('Enter', 'Enter').defaultPrevented).toBe(false);
    press(replay);
    expect(scene.engine.currentStatus).toBe('running');
    expect(saveButtons(root)).toHaveLength(0);
    expect(announcerText(root)).toBe('游戏重新开始');
    expect(document.activeElement).not.toBe(replay);
  });
});

describe('snake terminal overlay CSS contract', () => {
  const GAMEOVER_OVERLAY =
    '.snake-game[data-status="gameover"] .snake-overlay';
  const WON_OVERLAY = '.snake-game[data-status="won"] .snake-overlay';
  const GAMEOVER_CARD =
    '.snake-game[data-status="gameover"] .snake-overlay-card';
  const WON_CARD = '.snake-game[data-status="won"] .snake-overlay-card';
  const GAMEOVER_STAGE = '.snake-game[data-status="gameover"] .snake-stage';
  const WON_STAGE = '.snake-game[data-status="won"] .snake-stage';
  const LIVE_OVERLAY = '.snake-overlay';
  const LIVE_STAGE = '.snake-stage';

  /**
   * Every settlement viewport from the issue: the 320px phone, the 561-860px
   * and short-window ranges, and the roomy edge viewports (1024x768, 861x800)
   * that the narrower max-width: 860px / max-height: 720px query missed.
   * The extra boundary cases isolate width-only, height-only and just-past
   * trigger conditions so no fixed breakpoint can pass by coincidence.
   */
  const TERMINAL_VIEWPORTS = [
    { label: '320x640', width: 320, height: 640 },
    { label: '768x640', width: 768, height: 640 },
    { label: '667x375', width: 667, height: 375 },
    { label: '1280x720', width: 1280, height: 720 },
    { label: '1024x768', width: 1024, height: 768 },
    { label: '861x800', width: 861, height: 800 },
    { label: 'width-only 768x900', width: 768, height: 900 },
    { label: 'width boundary 860x900', width: 860, height: 900 },
    { label: 'width edge 861x900', width: 861, height: 900 },
    { label: 'height-only 900x720', width: 900, height: 720 },
    { label: 'height edge 900x721', width: 900, height: 721 },
    { label: 'roomy 1280x900', width: 1280, height: 900 },
  ] as const;

  it('puts the finished actions in two equal columns, not the live overlays', () => {
    // Ready / running / paused keep the single full-width primary button.
    expect(SNAKE_CSS).toMatch(
      /\.snake-overlay-actions\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*1fr/,
    );
    expect(SNAKE_CSS).toMatch(
      /\.snake-overlay-actions--split\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
    );
  });

  it('keeps the ready resume actions in two shrinkable 44px columns at 320px', () => {
    expect(SNAKE_CSS).toMatch(
      /\.snake-overlay-actions--resume\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(SNAKE_CSS).toMatch(
      /\.snake-overlay-actions--resume \.button\s*\{[^}]*min-width:\s*0[^}]*min-height:\s*44px/,
    );
    expect(SNAKE_CSS).toMatch(
      /\.snake-overlay-actions--resume \.button\s*\{[^}]*padding-inline:\s*12px[^}]*font-size:\s*0\.86rem/,
    );
  });

  it('gives the challenge action its own full-width row', () => {
    expect(SNAKE_CSS).toMatch(
      /\.snake-overlay-actions \.challenge-settlement\s*\{[^}]*grid-column:\s*1 \/ -1/,
    );
  });

  it('gives the achievement feedback its own shrinkable full-width row', () => {
    expect(SNAKE_CSS).toMatch(
      /\.snake-overlay-actions \.achievement-settlement\s*\{[^}]*grid-column:\s*1 \/ -1[^}]*min-width:\s*0[^}]*max-width:\s*100%/,
    );
    expect(SNAKE_CSS).not.toMatch(
      /\.snake-overlay-actions \.achievement-settlement\s*\{[^}]*position:\s*(?:absolute|fixed)/,
    );
  });

  it('keeps the shared save wrapper shrinkable inside the 320px card', () => {
    expect(SNAKE_CSS).toMatch(
      /\.snake-overlay-actions \.report-save-action\s*\{[^}]*display:\s*flex[^}]*min-width:\s*0/,
    );
  });

  it('uses the shared save button 44px touch target', () => {
    expect(SHARED_SAVE_CSS).toMatch(
      /\.report-save-action__button\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/,
    );
  });

  it.each(TERMINAL_VIEWPORTS)(
    'keeps terminal settlements in the viewport-level scrollable layer at $label',
    ({ width, height }) => {
      const viewport = { width, height };
      // Only the terminal statuses get the fixed, scrollable full-viewport
      // overlay; the same rule must also cover a filled-board win.
      for (const overlaySelector of [GAMEOVER_OVERLAY, WON_OVERLAY]) {
        const overlay = snakeDeclarationsAt(overlaySelector, viewport);
        expect(overlay.get('position'), `${overlaySelector} position`).toBe('fixed');
        expect(overlay.get('inset'), `${overlaySelector} inset`).toBe('0');
        expect(overlay.get('z-index'), `${overlaySelector} z-index`).toBe('40');
        expect(overlay.get('display'), `${overlaySelector} display`).toBe('flex');
        expect(overlay.get('flex-direction'), `${overlaySelector} direction`).toBe(
          'column',
        );
        expect(overlay.get('align-items'), `${overlaySelector} align-items`).toBe(
          'center',
        );
        expect(
          overlay.get('justify-content'),
          `${overlaySelector} justify-content`,
        ).toBe('flex-start');
        expect(overlay.get('overflow-x'), `${overlaySelector} overflow-x`).toBe(
          'hidden',
        );
        expect(overlay.get('overflow-y'), `${overlaySelector} overflow-y`).toBe(
          'auto',
        );
        expect(
          overlay.get('overscroll-behavior'),
          `${overlaySelector} overscroll-behavior`,
        ).toBe('contain');
      }

      // Short cards centre; a taller card starts at the top and scrolls.
      expect(
        snakeDeclarationsAt(GAMEOVER_CARD, viewport).get('margin-block'),
      ).toBe('auto');
      expect(snakeDeclarationsAt(WON_CARD, viewport).get('margin-block')).toBe(
        'auto',
      );

      // `isolation: isolate` already forms a stacking context, so the stage
      // itself must outrank the sticky header (z-index 20) for the fixed overlay
      // to paint above it.
      expect(snakeDeclarationsAt(GAMEOVER_STAGE, viewport).get('z-index')).toBe(
        '30',
      );
      expect(snakeDeclarationsAt(WON_STAGE, viewport).get('z-index')).toBe('30');
      expect(
        snakeDeclarationsAt(LIVE_STAGE, viewport).get('z-index'),
      ).toBeUndefined();

      // READY / playing / paused keep the in-stage, absolutely positioned
      // overlay.
      const liveOverlay = snakeDeclarationsAt(LIVE_OVERLAY, viewport);
      expect(liveOverlay.get('position')).toBe('absolute');
      expect(liveOverlay.get('inset')).toBe('0');
      expect(liveOverlay.get('z-index')).toBe('3');
    },
  );

  it('keeps the terminal viewport layer unconditional at the top level', () => {
    // Issue #1473: the fallback to a max-width/max-height media query clipped
    // the card at roomy edge viewports; the fixed layer must not be nested in
    // any @media block.
    const terminalOverlayRules = parseSnakeCssRules(SNAKE_CSS).filter((rule) =>
      rule.selectors.some(
        (selector) => selector === GAMEOVER_OVERLAY || selector === WON_OVERLAY,
      ),
    );
    expect(terminalOverlayRules.length).toBeGreaterThan(0);
    for (const rule of terminalOverlayRules) {
      expect(rule.media, rule.selectors.join(', ')).toBeNull();
    }
  });

  it('keeps the other 560px phone rules at the narrow breakpoint only', () => {
    const phone = { width: 320, height: 640 };
    const wide = { width: 768, height: 640 };
    const landscape = { width: 667, height: 375 };
    const expectations: ReadonlyArray<
      readonly [selector: string, property: string, narrow: string, regular: string]
    > = [
      ['.snake-hud', 'gap', '6px', '8px'],
      ['.snake-stat', 'min-width', '0', '78px'],
      ['.snake-stat', 'padding', '7px 10px', '8px 13px'],
      ['.snake-overlay-card', 'padding', '20px 16px', '28px 24px'],
      ['.snake-overlay-card h2', 'font-size', '1.35rem', '1.6rem'],
      ['.snake-overlay-actions', 'gap', '8px', '10px'],
      [
        '.snake-dpad',
        'grid-template-columns',
        'repeat(3, 52px)',
        'repeat(3, 56px)',
      ],
      [
        '.snake-panel',
        'grid-template-columns',
        '1fr',
        'repeat(2, minmax(0, 1fr))',
      ],
    ];
    for (const [selector, property, narrow, regular] of expectations) {
      const label = `${selector} ${property}`;
      expect(snakeDeclarationsAt(selector, phone).get(property), label).toBe(
        narrow,
      );
      expect(snakeDeclarationsAt(selector, wide).get(property), label).toBe(
        regular,
      );
      expect(snakeDeclarationsAt(selector, landscape).get(property), label).toBe(
        regular,
      );
    }
  });

  it('never makes the live overlays fixed', () => {
    // READY / playing / paused keep the in-stage, absolutely positioned
    // overlay and the existing phone look.
    expect(SNAKE_CSS).not.toMatch(
      /^\s*\.snake-overlay\s*\{[^}]*position:\s*fixed/m,
    );
    expect(SNAKE_CSS).not.toMatch(/^\s*\.snake-stage\s*\{[^}]*z-index:\s*30/m);
  });
});

describe('snake difficulty selector CSS contract', () => {
  it('keeps three shrinkable buttons with 44px touch targets at 320px', () => {
    expect(SNAKE_CSS).toMatch(
      /\.snake-difficulty\s*\{[^}]*min-width:\s*0/,
    );
    expect(SNAKE_CSS).toMatch(
      /\.snake-difficulty-selector\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)[^}]*min-width:\s*0/,
    );
    expect(SNAKE_CSS).toMatch(
      /\.snake-difficulty__button\s*\{[^}]*min-width:\s*0[^}]*min-height:\s*44px/,
    );
  });
});

describe('snake Canvas 2D runtime seam', () => {
  it('drives the scene through the runtime and releases listeners on destroy', async () => {
    const windowAdd = vi.spyOn(window, 'addEventListener');
    const windowRemove = vi.spyOn(window, 'removeEventListener');
    const documentAdd = vi.spyOn(document, 'addEventListener');
    const documentRemove = vi.spyOn(document, 'removeEventListener');
    const count = (
      add: { mock: { calls: ReadonlyArray<readonly unknown[]> } },
      remove: { mock: { calls: ReadonlyArray<readonly unknown[]> } },
      type: string,
    ): number =>
      add.mock.calls.filter((call) => call[0] === type).length -
      remove.mock.calls.filter((call) => call[0] === type).length;
    const keydownBaseline = count(windowAdd, windowRemove, 'keydown');
    const keyupBaseline = count(windowAdd, windowRemove, 'keyup');
    const blurBaseline = count(windowAdd, windowRemove, 'blur');
    const visibilityBaseline = count(
      documentAdd,
      documentRemove,
      'visibilitychange',
    );

    const { root, scene } = await mount();

    const config = runtimeState.config;
    expect(config?.onUpdate).toBeTypeOf('function');
    expect(config?.onResize).toBeTypeOf('function');
    expect(config?.onReady).toBeTypeOf('function');
    expect(config?.onKeyDown).toBeTypeOf('function');
    expect(config?.onKeyUp).toBeTypeOf('function');
    expect(config?.onPointerDown).toBeTypeOf('function');
    expect(config?.onPointerMove).toBeTypeOf('function');
    expect(config?.onPointerUp).toBeTypeOf('function');
    expect(config?.onPointerLeave).toBeTypeOf('function');
    expect(root.querySelector('canvas')).not.toBeNull();
    expect(scene.scene.attach).toHaveBeenCalledTimes(1);
    expect(scene.scene.update).toHaveBeenCalledWith(16, 16);
    expect(scene.scene.notifyReady).toHaveBeenCalledTimes(1);

    const keyEvent = new KeyboardEvent('keydown', { code: 'ArrowLeft' });
    config?.onKeyDown?.(keyEvent);
    expect(scene.scene.keyDown).toHaveBeenCalledWith(keyEvent);
    config?.onKeyUp?.(keyEvent);
    expect(scene.scene.keyUp).toHaveBeenCalledWith(keyEvent);
    config?.onResize?.({ width: 320, height: 640 });
    expect(scene.scene.resize).toHaveBeenCalledWith({ width: 320, height: 640 });

    const pointerEvent = {} as PointerEvent;
    const pointer = { x: 12, y: 34 };
    config?.onPointerDown?.(pointer, pointerEvent);
    config?.onPointerMove?.(pointer, pointerEvent);
    config?.onPointerUp?.(pointer, pointerEvent);
    config?.onPointerLeave?.(pointer, pointerEvent);
    expect(scene.scene.pointerDown).toHaveBeenCalledWith(pointer, pointerEvent);
    expect(scene.scene.pointerMove).toHaveBeenCalledWith(pointer, pointerEvent);
    expect(scene.scene.pointerUp).toHaveBeenCalledWith(pointer, pointerEvent);
    expect(scene.scene.pointerLeave).toHaveBeenCalledWith(pointer, pointerEvent);

    // The runtime bridges window key events into the scene callback.
    const keyCallsBefore = scene.scene.keyDown.mock.calls.length;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR' }));
    expect(scene.scene.keyDown).toHaveBeenCalledTimes(keyCallsBefore + 1);

    expect(count(windowAdd, windowRemove, 'keydown')).toBeGreaterThan(
      keydownBaseline,
    );
    expect(count(windowAdd, windowRemove, 'keyup')).toBeGreaterThan(
      keyupBaseline,
    );
    expect(count(windowAdd, windowRemove, 'blur')).toBeGreaterThan(blurBaseline);
    expect(count(documentAdd, documentRemove, 'visibilitychange')).toBeGreaterThan(
      visibilityBaseline,
    );

    // Starting the round and hiding the tab pauses the engine and the runtime.
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true,
    });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(scene.engine.currentStatus).toBe('paused');
      expect(runtimeState.pause).toHaveBeenCalledTimes(1);
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: false,
      });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(runtimeState.resume).toHaveBeenCalledTimes(1);
      expect(scene.engine.currentStatus).toBe('paused');
    } finally {
      Reflect.deleteProperty(document, 'hidden');
    }

    // Leave the round running before teardown, so a leftover blur or
    // visibility listener would visibly pause the engine after destroy.
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(scene.engine.currentStatus).toBe('running');
    const enginePause = vi.spyOn(scene.engine, 'pause');
    const pauseCalls = runtimeState.pause?.mock.calls.length ?? 0;
    const resumeCalls = runtimeState.resume?.mock.calls.length ?? 0;

    const runtimeDestroy = runtimeState.destroy;
    mounted?.handle.destroy();
    expect(runtimeDestroy).toHaveBeenCalledTimes(1);
    expect(scene.scene.destroy).toHaveBeenCalledTimes(1);
    expect(root.querySelector('canvas')).toBeNull();
    expect(count(windowAdd, windowRemove, 'keydown')).toBe(keydownBaseline);
    expect(count(windowAdd, windowRemove, 'keyup')).toBe(keyupBaseline);

    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true,
    });
    try {
      window.dispatchEvent(new Event('blur'));
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      Reflect.deleteProperty(document, 'hidden');
    }
    expect(enginePause).not.toHaveBeenCalled();
    expect(runtimeState.pause?.mock.calls).toHaveLength(pauseCalls);
    expect(runtimeState.resume?.mock.calls).toHaveLength(resumeCalls);
    expect(scene.engine.currentStatus).toBe('running');
  });

  it('destroys the scene and runtime when ready times out', async () => {
    const listeners = trackListeners();
    const keydownBaseline = listeners.windowCount('keydown');
    const keyupBaseline = listeners.windowCount('keyup');
    const root = document.createElement('div');
    document.body.append(root);
    try {
      const { promise } = await beginMount(
        root,
        new AbortController().signal,
      );
      // Flush jsdom's hashchange task so only the view's ready timeout remains.
      await vi.advanceTimersByTimeAsync(0);
      const scene = sceneState();
      expect(root.querySelector('canvas')).not.toBeNull();
      const rejection = expect(promise).rejects.toThrow(
        'The Snake 2D runtime did not become ready in time.',
      );
      await vi.advanceTimersByTimeAsync(12_000);
      await rejection;
      expect(scene.scene.destroy).toHaveBeenCalledTimes(1);
      expect(runtimeState.destroy).toHaveBeenCalledTimes(1);
      expect(root.querySelector('canvas')).toBeNull();
      expect(listeners.windowCount('keydown')).toBe(keydownBaseline);
      expect(listeners.windowCount('keyup')).toBe(keyupBaseline);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      root.remove();
    }
  });

  it('destroys the scene and runtime when the mount aborts after creation', async () => {
    const listeners = trackListeners();
    const keydownBaseline = listeners.windowCount('keydown');
    const keyupBaseline = listeners.windowCount('keyup');
    const root = document.createElement('div');
    document.body.append(root);
    try {
      const controller = new AbortController();
      const { promise } = await beginMount(root, controller.signal);
      // Flush jsdom's hashchange task so only the view's ready timeout remains.
      await vi.advanceTimersByTimeAsync(0);
      const scene = sceneState();
      expect(root.querySelector('canvas')).not.toBeNull();
      controller.abort();
      await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
      expect(scene.scene.destroy).toHaveBeenCalledTimes(1);
      expect(runtimeState.destroy).toHaveBeenCalledTimes(1);
      expect(root.querySelector('canvas')).toBeNull();
      expect(listeners.windowCount('keydown')).toBe(keydownBaseline);
      expect(listeners.windowCount('keyup')).toBe(keyupBaseline);
      expect(listeners.documentCount('visibilitychange')).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      root.remove();
    }
  });

  it('destroys the scene when runtime creation throws', async () => {
    const listeners = trackListeners();
    const root = document.createElement('div');
    document.body.append(root);
    try {
      runtimeState.createError = new Error('canvas unavailable');
      const promise = mountSnake(
        root,
        services,
        new AbortController().signal,
      );
      await expect(promise).rejects.toThrow('canvas unavailable');
      expect(sceneState().scene.destroy).toHaveBeenCalledTimes(1);
      expect(runtimeState.destroy).toBeNull();
      expect(root.querySelector('canvas')).toBeNull();
      expect(listeners.windowCount('keydown')).toBe(0);
      expect(listeners.windowCount('keyup')).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      root.remove();
    }
  });

  it('destroys the scene when the runtime factory returns nothing', async () => {
    const listeners = trackListeners();
    const root = document.createElement('div');
    document.body.append(root);
    try {
      runtimeState.returnMissingRuntime = true;
      const { config, promise } = await beginMount(
        root,
        new AbortController().signal,
      );
      // Flush jsdom's hashchange task so only the view's ready timeout remains.
      await vi.advanceTimersByTimeAsync(0);
      const scene = sceneState();
      config.onReady?.();
      await expect(promise).rejects.toThrow(
        'The Snake 2D runtime failed to initialize.',
      );
      expect(scene.scene.destroy).toHaveBeenCalledTimes(1);
      expect(runtimeState.destroy).toBeNull();
      expect(root.querySelector('canvas')).toBeNull();
      expect(listeners.windowCount('keydown')).toBe(0);
      expect(listeners.windowCount('keyup')).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      root.remove();
    }
  });

  it('wires debug fixed ticks and the completion marker through the scene', async () => {
    const { root, scene } = await mount('#/games/snake?debug=1&ticks=5');
    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));

    expect(scene.scene.requestFixedTicks).toHaveBeenCalledWith(5);
    expect(runtimeState.resume).toHaveBeenCalledTimes(1);

    scene.callbacks.onFixedTicks?.(5);
    expect(
      root.querySelector<HTMLElement>('[data-testid="snake-game"]')?.dataset
        .debugTicks,
    ).toBe('5');
  });
});

describe('snake duel view', () => {
  const DUEL_HASH = '#/games/snake?debug=1&seed=37';
  /** Seed 37 places the opening fruit at (6, 10), on player 1's path. */
  const DUEL_SEED = 37;
  const DUEL_FOOD = { x: 6, y: 10 };

  function playground(): NonNullable<Window['__playground']> {
    const api = window.__playground;
    if (!api) {
      throw new Error('the debug seam should be installed');
    }
    return api;
  }

  function duelState() {
    const state = playground().getDuelState?.();
    if (!state) {
      throw new Error('a duel should be active');
    }
    return state;
  }

  function pressKey(code: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        code,
        bubbles: true,
        cancelable: true,
      }),
    );
  }

  /** Advance `times` simultaneous duel ticks through the runtime update seam. */
  function tick(times = 1): void {
    for (let index = 0; index < times; index += 1) {
      runtimeState.config?.onUpdate?.(1_000 + index * 150, 150);
    }
  }

  function duelRoot(root: HTMLElement): HTMLElement {
    const gameRoot = root.querySelector<HTMLElement>(
      '[data-testid="snake-game"]',
    );
    if (!gameRoot) {
      throw new Error('the snake root should exist');
    }
    return gameRoot;
  }

  async function startDuelFromReady(
    hash = DUEL_HASH,
  ): Promise<MountedView> {
    const view = await mount(hash);
    press(button(view.root, `[data-testid="${DUEL_TEST_IDS.start}"]`));
    return view;
  }

  it('renders the desktop duel entry in the ready layer and starts the duel', async () => {
    const view = await mount(DUEL_HASH);
    const entry = button(
      view.root,
      `[data-testid="${DUEL_TEST_IDS.start}"]`,
    );
    expect(entry.textContent).toBe(DUEL_ENTRY_LABEL);
    expect(entry.classList.contains(DUEL_CLASS_NAMES.start)).toBe(true);
    expect(
      entry.closest(`.${DUEL_CLASS_NAMES.entry}`),
    ).not.toBeNull();
    // The shared CSS contract hides this entry at <=560px and on coarse
    // pointers; the ready layer must still wire the exact contract node.
    expect(entry.hidden).toBe(false);
    expect(playground().getDuelState?.()).toBeNull();

    press(entry);
    expect(duelState().status).toBe('running');
    expect(
      textOf(view.root, DUEL_TEST_IDS.player1Label),
    ).toBe(DUEL_PLAYER_LABELS.player1);
    expect(
      textOf(view.root, DUEL_TEST_IDS.player2Label),
    ).toBe(DUEL_PLAYER_LABELS.player2);
    expect(textOf(view.root, DUEL_TEST_IDS.player1Score)).toBe('0');
    expect(textOf(view.root, DUEL_TEST_IDS.player2Score)).toBe('0');
    expect(
      view.root.querySelector<HTMLElement>(
        `[data-testid="${DUEL_TEST_IDS.hud}"]`,
      )?.hidden,
    ).toBe(false);
    expect(
      view.root.querySelector<HTMLElement>(
        `[data-testid="${DUEL_TEST_IDS.overlay}"]`,
      )?.hidden,
    ).toBe(true);
    expect(
      view.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(
      button(view.root, `[data-testid="${DUEL_TEST_IDS.pause}"]`).textContent,
    ).toBe('暂停');
  });

  it('reproduces the same duel opening for a fixed debug seed', async () => {
    const first = await startDuelFromReady();
    const opening = duelState();
    expect(opening.food).toEqual(DUEL_FOOD);
    const expected = new SnakeDuel({ seed: DUEL_SEED });
    expected.start();
    expect(opening).toEqual(expected.snapshot());

    first.handle.destroy();
    first.root.remove();
    mounted = null;

    await startDuelFromReady();
    expect(duelState()).toEqual(opening);
  });

  it('routes arrow keys to player 1 and WASD to player 2', async () => {
    const view = await startDuelFromReady();
    const opening = duelState();

    pressKey('ArrowDown');
    tick();
    const afterArrow = duelState();
    expect(afterArrow.player1.direction).toBe('down');
    expect(afterArrow.player1.snake[0]).toEqual({
      x: opening.player1.snake[0]!.x,
      y: opening.player1.snake[0]!.y + 1,
    });
    expect(afterArrow.player2.direction).toBe('left');
    expect(afterArrow.player2.snake[0]).toEqual({
      x: opening.player2.snake[0]!.x - 1,
      y: opening.player2.snake[0]!.y,
    });

    pressKey('KeyS');
    tick();
    const afterWasd = duelState();
    expect(afterWasd.player2.direction).toBe('down');
    expect(afterWasd.player2.snake[0]).toEqual({
      x: afterArrow.player2.snake[0]!.x,
      y: afterArrow.player2.snake[0]!.y + 1,
    });
    // Player 1 was not steered by the WASD key.
    expect(afterWasd.player1.direction).toBe('down');
    expect(textOf(view.root, DUEL_TEST_IDS.player1Score)).toBe('0');
  });

  it('pauses and resumes with P, Escape and the pause button', async () => {
    const view = await startDuelFromReady();
    const gameRoot = duelRoot(view.root);
    const pauseButton = button(
      view.root,
      `[data-testid="${DUEL_TEST_IDS.pause}"]`,
    );

    pressKey('KeyP');
    expect(gameRoot.dataset.status).toBe('paused');
    expect(pauseButton.textContent).toBe('继续');
    const paused = duelState();
    expect(paused.status).toBe('running');
    tick(5);
    expect(duelState()).toEqual(paused);

    pressKey('KeyP');
    expect(gameRoot.dataset.status).toBe('running');
    expect(pauseButton.textContent).toBe('暂停');
    tick();
    expect(duelState().player1.snake[0]).not.toEqual(paused.player1.snake[0]);

    pressKey('Escape');
    expect(gameRoot.dataset.status).toBe('paused');
    const escapedPause = duelState();
    tick(4);
    expect(duelState()).toEqual(escapedPause);
    pressKey('Escape');
    expect(gameRoot.dataset.status).toBe('running');
    tick();
    expect(duelState().player1.snake[0]).not.toEqual(
      escapedPause.player1.snake[0],
    );

    press(pauseButton);
    expect(gameRoot.dataset.status).toBe('paused');
    press(pauseButton);
    expect(gameRoot.dataset.status).toBe('running');
  });

  it('restarts with R, resetting scores, positions and pause state', async () => {
    const view = await startDuelFromReady();
    const gameRoot = duelRoot(view.root);
    tick(2);
    expect(textOf(view.root, DUEL_TEST_IDS.player1Score)).toBe('10');
    pressKey('KeyP');
    expect(gameRoot.dataset.status).toBe('paused');

    pressKey('KeyR');
    const restarted = duelState();
    expect(restarted.status).toBe('running');
    expect(restarted.player1.score).toBe(0);
    expect(restarted.player2.score).toBe(0);
    expect(restarted.player1.snake[0]).toEqual({ x: 5, y: 10 });
    expect(restarted.player2.snake[0]).toEqual({ x: 14, y: 10 });
    expect(textOf(view.root, DUEL_TEST_IDS.player1Score)).toBe('0');
    expect(textOf(view.root, DUEL_TEST_IDS.player2Score)).toBe('0');
    expect(gameRoot.dataset.status).toBe('running');
    expect(
      button(view.root, `[data-testid="${DUEL_TEST_IDS.pause}"]`).textContent,
    ).toBe('暂停');
  });

  it.each([
    ['player1', 'KeyW', DUEL_RESULT_LABELS.player1, '10'],
    ['player2', 'ArrowUp', DUEL_RESULT_LABELS.player2, '0'],
    ['draw', '', DUEL_RESULT_LABELS.draw, '0'],
  ] as const)(
    'shows the %s settlement copy with both actions',
    async (_winner, keyCode, label, player1Score) => {
      const view = await startDuelFromReady();
      if (keyCode === '') {
        pressKey('ArrowUp');
        pressKey('KeyW');
      } else {
        pressKey(keyCode);
      }
      tick(30);

      const state = duelState();
      expect(state.status).toBe('over');
      expect(
        view.root.querySelector<HTMLElement>(
          `[data-testid="${DUEL_TEST_IDS.overlay}"]`,
        )?.hidden,
      ).toBe(false);
      expect(textOf(view.root, DUEL_TEST_IDS.resultTitle)).toBe(label);
      expect(textOf(view.root, DUEL_TEST_IDS.player1Score)).toBe(
        player1Score,
      );
      const playAgain = button(
        view.root,
        `[data-testid="${DUEL_TEST_IDS.playAgain}"]`,
      );
      const backToLobby = button(
        view.root,
        `[data-testid="${DUEL_TEST_IDS.backToLobby}"]`,
      );
      expect(playAgain.textContent).toBe(DUEL_ACTION_LABELS.playAgain);
      expect(backToLobby.textContent).toBe(DUEL_ACTION_LABELS.backToLobby);
      expect(playAgain.hidden).toBe(false);
      expect(backToLobby.hidden).toBe(false);
    },
  );

  it('plays again from the settlement and returns to the lobby', async () => {
    const view = await startDuelFromReady();
    pressKey('KeyW');
    tick(30);
    expect(textOf(view.root, DUEL_TEST_IDS.resultTitle)).toBe(
      DUEL_RESULT_LABELS.player1,
    );

    press(button(view.root, `[data-testid="${DUEL_TEST_IDS.playAgain}"]`));
    expect(duelState().status).toBe('running');
    expect(duelState().player1.score).toBe(0);
    expect(duelState().player2.score).toBe(0);
    expect(textOf(view.root, DUEL_TEST_IDS.player1Score)).toBe('0');
    expect(textOf(view.root, DUEL_TEST_IDS.player2Score)).toBe('0');
    expect(
      view.root.querySelector<HTMLElement>(
        `[data-testid="${DUEL_TEST_IDS.overlay}"]`,
      )?.hidden,
    ).toBe(true);
    expect(duelRoot(view.root).dataset.status).toBe('running');

    pressKey('KeyW');
    tick(30);
    expect(duelState().status).toBe('over');
    press(
      button(view.root, `[data-testid="${DUEL_TEST_IDS.backToLobby}"]`),
    );
    expect(window.location.hash).toBe('#/');
  });

  it('never reads or writes storage while the duel is active', async () => {
    const view = await mount(DUEL_HASH);
    const seeded = new Map<string, string>([
      [RUN_SAVE_KEY, '{"version":1,"mode":"normal","savedAt":1,"state":{}}'],
      ['playground:v1:snake.best.easy', '11'],
      ['playground:v1:snake.best.normal', '22'],
      ['playground:v1:snake.best.hard', '33'],
      ['playground:v1:snake.difficulty', 'hard'],
      ['playground:v1:report.history', '{"version":1,"entries":[]}'],
      ['playground:v1:achievement.progress', '{"version":1,"plays":{},"dailyDays":0}'],
      ['playground:v1:daily.history', '{"version":1,"entries":{}}'],
      ['playground:v1:ghost.history', '{"version":1,"entries":[]}'],
    ]);
    for (const [key, value] of seeded) {
      store.values.set(key, value);
    }
    store.sets.length = 0;
    store.removes.length = 0;
    const reads = vi.spyOn(store, 'getItem');

    press(button(view.root, `[data-testid="${DUEL_TEST_IDS.start}"]`));
    tick(2);
    expect(textOf(view.root, DUEL_TEST_IDS.player1Score)).toBe('10');
    pressKey('KeyP');
    tick(3);
    pressKey('Escape');
    pressKey('KeyR');
    tick(30);
    press(button(view.root, `[data-testid="${DUEL_TEST_IDS.playAgain}"]`));
    pressKey('KeyW');
    tick(30);
    expect(duelState().status).toBe('over');

    expect(reads).not.toHaveBeenCalled();
    expect(store.sets).toEqual([]);
    expect(store.removes).toEqual([]);
    for (const [key, value] of seeded) {
      expect(store.values.get(key)).toBe(value);
    }
  });

  it('exposes a read-only duel snapshot without changing getState()', async () => {
    const view = await mount(DUEL_HASH);
    const singleKeys = Object.keys(playground().getState()).sort();
    expect(playground().getDuelState?.()).toBeNull();
    press(button(view.root, `[data-testid="${DUEL_TEST_IDS.start}"]`));

    const snapshot = duelState();
    expect(snapshot.status).toBe('running');
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.player1)).toBe(true);
    expect(Object.isFrozen(snapshot.player1.snake)).toBe(true);
    expect(Object.isFrozen(snapshot.player1.snake[0])).toBe(true);

    const original = JSON.stringify(snapshot);
    expect(() => {
      (snapshot as unknown as { status: string }).status = 'over';
    }).toThrow(TypeError);
    expect(() => {
      (snapshot.player1.snake[0] as unknown as { x: number }).x = 99;
    }).toThrow(TypeError);
    expect(JSON.stringify(duelState())).toBe(original);

    const single = playground().getState();
    expect(Object.keys(single).sort()).toEqual(singleKeys);
    expect(single.status).toBe('ready');
    expect('player1' in single).toBe(false);
    expect('player2' in single).toBe(false);
    expect('winner' in single).toBe(false);
  });
});

describe('snake gamepad input', () => {
  const DUEL_HASH = '#/games/snake?debug=1&seed=37';

  function duelState() {
    const snapshot = window.__playground?.getDuelState?.();
    if (snapshot === null || snapshot === undefined) {
      throw new Error('Expected a running duel snapshot');
    }
    return snapshot;
  }

  function tickDuel(times = 1): void {
    for (let index = 0; index < times; index += 1) {
      runtimeState.config?.onUpdate?.(1_000 + index * 150, 150);
    }
  }

  function pressKey(code: string): void {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        code,
        bubbles: true,
        cancelable: true,
      }),
    );
  }

  it('subscribes for snake and renders exactly one hint while a controller is connected', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    const { root, handle } = await mount();

    expect(gamepad.subscriptions).toHaveLength(1);
    expect(gamepad.subscriptions[0]?.options).toEqual({ gameId: 'snake' });
    expect(gamepadHintElement(root)).toBeNull();
    expect(
      root.querySelectorAll('[data-testid="gamepad-hint"]'),
    ).toHaveLength(0);

    gamepad.connect(4);
    const hint = gamepadHintElement(root);
    expect(hint).not.toBeNull();
    expect(hint?.textContent).toBe(gamepadHintFor('snake'));
    expect(hint?.closest('.snake-panel')).not.toBeNull();
    expect(
      root.querySelectorAll('[data-testid="gamepad-hint"]'),
    ).toHaveLength(1);

    gamepad.connect(7);
    expect(
      root.querySelectorAll('[data-testid="gamepad-hint"]'),
    ).toHaveLength(1);

    gamepad.disconnect(4);
    expect(
      root.querySelectorAll('[data-testid="gamepad-hint"]'),
    ).toHaveLength(1);
    gamepad.disconnect(7);
    expect(gamepadHintElement(root)).toBeNull();

    gamepad.connect(0);
    expect(
      root.querySelectorAll('[data-testid="gamepad-hint"]'),
    ).toHaveLength(1);
    handle.destroy();
    expect(gamepadHintElement(root)).toBeNull();
    expect(gamepad.activeListenerCount()).toBe(0);
  });

  it('renders no gamepad hint without a gamepad service', async () => {
    const { root } = await mount();
    expect(gamepadHintElement(root)).toBeNull();
    expect(
      root.querySelectorAll('[data-testid="gamepad-hint"]'),
    ).toHaveLength(0);
  });

  it('drives start / turn / pause / resume / restart from the first controller', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(0);
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');
    expect(scene.engine.currentStatus).toBe('ready');
    expect(gamepadHintElement(root)?.textContent).toBe(gamepadHintFor('snake'));

    tapGamepadAction(gamepad, 0, 'primary');
    expect(scene.engine.currentStatus).toBe('running');
    expect(announcerText(root)).toBe('游戏开始');

    tapGamepadAction(gamepad, 0, 'up');
    stepOnce(scene);
    expect(scene.engine.state.direction).toBe('up');
    expect(scene.engine.state.snake[0]).toEqual({ x: 10, y: 9 });

    tapGamepadAction(gamepad, 0, 'pause');
    expect(scene.engine.currentStatus).toBe('paused');
    expect(announcerText(root)).toBe('游戏已暂停');
    tapGamepadAction(gamepad, 0, 'pause');
    expect(scene.engine.currentStatus).toBe('running');

    tapGamepadAction(gamepad, 0, 'primary');
    expect(scene.engine.currentStatus).toBe('paused');
    tapGamepadAction(gamepad, 0, 'primary');
    expect(scene.engine.currentStatus).toBe('running');

    stepOnce(scene);
    expect(scene.engine.state.snake[0]).not.toEqual({ x: 10, y: 10 });
    tapGamepadAction(gamepad, 0, 'restart');
    expect(scene.engine.currentStatus).toBe('running');
    expect(scene.engine.state.score).toBe(0);
    expect(scene.engine.state.snake[0]).toEqual({ x: 10, y: 10 });
    expect(scene.engine.state.direction).toBe('right');
  });

  it('starts a single-player round from READY with a direction press', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(0);
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');
    expect(scene.engine.currentStatus).toBe('ready');

    tapGamepadAction(gamepad, 0, 'up');
    expect(scene.engine.currentStatus).toBe('running');
    expect(announcerText(root)).toBe('游戏开始');

    stepOnce(scene);
    expect(scene.engine.state.direction).toBe('up');
    expect(scene.engine.state.snake[0]).toEqual({ x: 10, y: 9 });
  });

  it('plays a full round from READY to settlement with gamepad input only', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(2);
    const { root, scene } = await mount('#/games/snake?debug=1&food=0,0');

    tapGamepadAction(gamepad, 2, 'primary');
    expect(scene.engine.currentStatus).toBe('running');
    tapGamepadAction(gamepad, 2, 'up');
    for (let step = 0; step < 100; step += 1) {
      if (scene.engine.currentStatus !== 'running') {
        break;
      }
      stepOnce(scene);
    }
    expect(scene.engine.currentStatus).toBe('gameover');
    expect(overlayTitle(root)).toBe('撞上了');
    expect(saveButtons(root)).toHaveLength(1);

    tapGamepadAction(gamepad, 2, 'primary');
    expect(scene.engine.currentStatus).toBe('running');
    expect(scene.engine.state.score).toBe(0);
  });

  it('turns once per press edge and ignores release between presses', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(0);
    const { scene } = await mount('#/games/snake?debug=1&food=0,0');
    tapGamepadAction(gamepad, 0, 'primary');

    gamepad.press(0, 'down');
    stepOnce(scene);
    expect(scene.engine.state.direction).toBe('down');
    gamepad.release(0, 'down');
    stepOnce(scene);
    expect(scene.engine.state.direction).toBe('down');

    gamepad.press(0, 'left');
    stepOnce(scene);
    expect(scene.engine.state.direction).toBe('left');
    gamepad.release(0, 'left');

    gamepad.press(0, 'pause');
    expect(scene.engine.currentStatus).toBe('paused');
    gamepad.release(0, 'pause');
    expect(scene.engine.currentStatus).toBe('paused');
    gamepad.press(0, 'pause');
    expect(scene.engine.currentStatus).toBe('running');
    gamepad.release(0, 'pause');
  });

  it('keeps keyboard input working alongside the gamepad without preemption', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(0);
    harness.forwardKeys = true;
    const { scene } = await mount('#/games/snake?debug=1&food=0,0');

    tapGamepadAction(gamepad, 0, 'primary');
    pressKey('ArrowUp');
    stepOnce(scene);
    expect(scene.engine.state.direction).toBe('up');

    tapGamepadAction(gamepad, 0, 'left');
    stepOnce(scene);
    expect(scene.engine.state.direction).toBe('left');

    pressKey('ArrowDown');
    stepOnce(scene);
    expect(scene.engine.state.direction).toBe('down');
  });

  it('consumes only the first connected controller in single-player', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(2);
    gamepad.connect(5);
    const { scene } = await mount('#/games/snake?debug=1&food=0,0');

    tapGamepadAction(gamepad, 5, 'primary');
    expect(scene.engine.currentStatus).toBe('ready');
    tapGamepadAction(gamepad, 5, 'up');
    expect(scene.engine.currentStatus).toBe('ready');

    tapGamepadAction(gamepad, 2, 'primary');
    expect(scene.engine.currentStatus).toBe('running');
    tapGamepadAction(gamepad, 5, 'pause');
    expect(scene.engine.currentStatus).toBe('running');
    tapGamepadAction(gamepad, 5, 'up');
    stepOnce(scene);
    expect(scene.engine.state.direction).toBe('right');
    tapGamepadAction(gamepad, 2, 'pause');
    expect(scene.engine.currentStatus).toBe('paused');
  });

  it('uses the first connected controller by list order in single-player', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(3);
    gamepad.connect(1);
    const { scene } = await mount('#/games/snake?debug=1&food=0,0');

    tapGamepadAction(gamepad, 3, 'primary');
    expect(scene.engine.currentStatus).toBe('ready');
    tapGamepadAction(gamepad, 1, 'primary');
    expect(scene.engine.currentStatus).toBe('running');
  });

  it('stops responding after destroy, even to a stale runtime callback', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(0);
    const { root, scene, handle } = await mount();
    const liveListener = gamepad.subscriptions.find(
      (subscription) => subscription.active,
    )?.listener;
    expect(liveListener).toBeTypeOf('function');

    tapGamepadAction(gamepad, 0, 'primary');
    expect(scene.engine.currentStatus).toBe('running');
    handle.destroy();
    expect(gamepadHintElement(root)).toBeNull();
    expect(gamepad.activeListenerCount()).toBe(0);

    const stateBefore = JSON.stringify(scene.engine.state);
    liveListener?.({
      type: 'action',
      index: 0,
      action: 'pause',
      phase: 'tap',
      pressed: true,
    });
    liveListener?.({
      type: 'action',
      index: 0,
      action: 'restart',
      phase: 'tap',
      pressed: true,
    });
    liveListener?.({
      type: 'action',
      index: 0,
      action: 'up',
      phase: 'tap',
      pressed: true,
    });
    liveListener?.({
      type: 'connection',
      index: 0,
      connected: true,
      connectedIndices: [0],
    });
    expect(scene.engine.currentStatus).toBe('running');
    expect(JSON.stringify(scene.engine.state)).toBe(stateBefore);
    expect(gamepadHintElement(root)).toBeNull();
  });

  it('does not dispatch keyboard or click events, add storage keys or issue network requests', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    const fetchSpy = vi.fn();
    const socketSpy = vi.fn();
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('WebSocket', socketSpy);
    const { scene } = await mount('#/games/snake?debug=1&food=0,0');
    const windowDispatch = vi.spyOn(window, 'dispatchEvent');
    const documentDispatch = vi.spyOn(document, 'dispatchEvent');
    const click = vi.mocked(HTMLElement.prototype.click);
    click.mockClear();

    gamepad.connect(0);
    tapGamepadAction(gamepad, 0, 'primary');
    tapGamepadAction(gamepad, 0, 'up');
    for (let step = 0; step < 100; step += 1) {
      if (scene.engine.currentStatus !== 'running') {
        break;
      }
      stepOnce(scene);
    }
    expect(scene.engine.currentStatus).toBe('gameover');
    tapGamepadAction(gamepad, 0, 'restart');
    expect(scene.engine.currentStatus).toBe('running');

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(socketSpy).not.toHaveBeenCalled();
    expect(xhrOpen).not.toHaveBeenCalled();
    expect(windowDispatch).not.toHaveBeenCalled();
    expect(documentDispatch).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();

    const allowedKeys = new Set([
      RUN_SAVE_KEY,
      HIGH_SCORE_KEY,
      BEST_SCORE_KEYS.easy,
      BEST_SCORE_KEYS.normal,
      BEST_SCORE_KEYS.hard,
      'playground:v1:report.history',
      'playground:v1:achievement.progress',
    ]);
    for (const key of new Set(store.sets)) {
      expect(allowedKeys.has(key), key).toBe(true);
    }
    for (const key of store.values.keys()) {
      expect(allowedKeys.has(key), key).toBe(true);
    }
  });

  it('assigns the first two duel controllers to player 1 and player 2', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(0);
    gamepad.connect(1);
    const { root } = await mount(DUEL_HASH);
    press(button(root, `[data-testid="${DUEL_TEST_IDS.start}"]`));
    expect(duelState().status).toBe('running');
    expect(gamepadHintElement(root)?.textContent).toBe(
      gamepadHintFor('snake'),
    );
    const opening = duelState();

    tapGamepadAction(gamepad, 0, 'down');
    tickDuel();
    const afterPlayer1 = duelState();
    expect(afterPlayer1.player1.direction).toBe('down');
    expect(afterPlayer1.player1.snake[0]).toEqual({
      x: opening.player1.snake[0]!.x,
      y: opening.player1.snake[0]!.y + 1,
    });
    expect(afterPlayer1.player2.direction).toBe(opening.player2.direction);
    // Player 2 kept moving left without controller 1 steering it.
    expect(afterPlayer1.player2.snake[0]).toEqual({
      x: opening.player2.snake[0]!.x - 1,
      y: opening.player2.snake[0]!.y,
    });

    tapGamepadAction(gamepad, 1, 'down');
    tickDuel();
    const afterPlayer2 = duelState();
    expect(afterPlayer2.player2.direction).toBe('down');
    expect(afterPlayer2.player2.snake[0]).toEqual({
      x: afterPlayer1.player2.snake[0]!.x,
      y: afterPlayer1.player2.snake[0]!.y + 1,
    });
    expect(afterPlayer2.player1.direction).toBe('down');
    expect(afterPlayer2.player1.snake[0]).toEqual({
      x: afterPlayer1.player1.snake[0]!.x,
      y: afterPlayer1.player1.snake[0]!.y + 1,
    });
  });

  it('seats duel controllers by list order and re-seats after disconnect', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(3);
    gamepad.connect(1);
    const { root } = await mount(DUEL_HASH);
    press(button(root, `[data-testid="${DUEL_TEST_IDS.start}"]`));
    expect(duelState().status).toBe('running');
    const opening = duelState();

    tapGamepadAction(gamepad, 3, 'down');
    tickDuel();
    const afterFirstTap = duelState();
    expect(afterFirstTap.player2.direction).toBe('down');
    expect(afterFirstTap.player1.direction).toBe(opening.player1.direction);

    tapGamepadAction(gamepad, 1, 'up');
    tickDuel();
    const afterSecondTap = duelState();
    expect(afterSecondTap.player1.direction).toBe('up');
    expect(afterSecondTap.player2.direction).toBe('down');

    gamepad.disconnect(1);
    tapGamepadAction(gamepad, 3, 'left');
    tickDuel();
    expect(duelState().player1.direction).toBe('left');
  });

  it('keeps player 2 on the keyboard when the duel has one gamepad', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(0);
    harness.forwardKeys = true;
    const { root } = await mount(DUEL_HASH);
    press(button(root, `[data-testid="${DUEL_TEST_IDS.start}"]`));
    const opening = duelState();

    tapGamepadAction(gamepad, 0, 'down');
    pressKey('KeyS');
    tickDuel();
    const state = duelState();
    expect(state.player1.direction).toBe('down');
    expect(state.player1.snake[0]).toEqual({
      x: opening.player1.snake[0]!.x,
      y: opening.player1.snake[0]!.y + 1,
    });
    expect(state.player2.direction).toBe('down');
    expect(state.player2.snake[0]).toEqual({
      x: opening.player2.snake[0]!.x,
      y: opening.player2.snake[0]!.y + 1,
    });
  });

  it('lets either duel controller pause, resume and restart the shared round', async () => {
    const gamepad = new FakeGamepadRuntime();
    services = createServicesWithGamepad(gamepad);
    gamepad.connect(0);
    gamepad.connect(1);
    const { root } = await mount(DUEL_HASH);
    press(button(root, `[data-testid="${DUEL_TEST_IDS.start}"]`));
    const gameRoot = root.querySelector<HTMLElement>(
      '[data-testid="snake-game"]',
    );
    expect(gameRoot).not.toBeNull();
    tickDuel(2);
    expect(duelState().player1.score).toBeGreaterThan(0);

    // A (primary) has no duel keyboard equivalent: Space / Enter are unmapped
    // there, so neither controller may pause or restart the shared round.
    const beforePrimary = duelState();
    tapGamepadAction(gamepad, 0, 'primary');
    expect(gameRoot?.dataset.status).toBe('running');
    tapGamepadAction(gamepad, 1, 'primary');
    expect(gameRoot?.dataset.status).toBe('running');
    expect(duelState()).toEqual(beforePrimary);

    tapGamepadAction(gamepad, 1, 'pause');
    expect(gameRoot?.dataset.status).toBe('paused');
    const paused = duelState();
    tapGamepadAction(gamepad, 0, 'primary');
    expect(gameRoot?.dataset.status).toBe('paused');
    tapGamepadAction(gamepad, 1, 'primary');
    expect(gameRoot?.dataset.status).toBe('paused');
    tapGamepadAction(gamepad, 0, 'up');
    tapGamepadAction(gamepad, 1, 'down');
    tickDuel(2);
    expect(duelState()).toEqual(paused);

    tapGamepadAction(gamepad, 0, 'pause');
    expect(gameRoot?.dataset.status).toBe('running');
    tickDuel();
    expect(duelState().player1.direction).toBe(paused.player1.direction);
    expect(duelState().player2.direction).toBe(paused.player2.direction);
    expect(duelState().player1.snake[0]).not.toEqual(
      paused.player1.snake[0],
    );

    tapGamepadAction(gamepad, 1, 'restart');
    expect(duelState().player1.score).toBe(0);
    expect(duelState().status).toBe('running');
    tickDuel();
    tapGamepadAction(gamepad, 0, 'restart');
    expect(duelState().player1.score).toBe(0);
    expect(duelState().status).toBe('running');
  });
});

describe('snake shared page template wiring', () => {
  const viewSource = readFileSync(
    join(process.cwd(), 'src', 'games', 'snake', 'snake-view.ts'),
    'utf8',
  );

  it('composes the page shell, heading, cards, overlay, difficulty and announcer through the shared helpers', async () => {
    await mount();

    expect(sharedTemplateCalls.shell).toEqual([
      expect.objectContaining({
        className: 'snake-game',
        testId: 'snake-game',
        status: 'ready',
        headingHtml: expect.stringContaining('贪食蛇'),
        contentHtml: expect.stringContaining('data-testid="snake-board"'),
      }),
    ]);
    expect(sharedTemplateCalls.heading).toEqual([
      {
        prefix: 'snake',
        eyebrow: '2D · 街机 · Canvas 2D',
        title: '贪食蛇',
        englishTitle: 'Snake',
        stats: [
          { label: '得分', value: '0', testId: 'score' },
          { label: '最高分', value: '0', testId: 'best' },
          { label: '长度', value: '3', testId: 'length' },
        ],
      },
    ]);
    expect(sharedTemplateCalls.panel).toEqual([
      expect.objectContaining({ kicker: 'CONTROLS', title: '操作' }),
      expect.objectContaining({
        kicker: 'DIFFICULTY',
        title: '难度',
        className: 'snake-difficulty',
        titleId: 'snake-difficulty-title',
      }),
      expect.objectContaining({ kicker: 'STATUS', title: '本局' }),
    ]);
    expect(sharedTemplateCalls.overlay).toEqual([
      expect.objectContaining({
        prefix: 'snake',
        kicker: 'LOADING',
        title: '正在准备棋盘',
        body: '引擎加载中，马上开始。',
        actionsHtml: expect.stringContaining(
          'data-action="primary" disabled>开始游戏</button>',
        ),
        afterActionsHtml: expect.stringContaining(
          `data-testid="${DUEL_TEST_IDS.start}"`,
        ),
      }),
    ]);
    expect(sharedTemplateCalls.difficulty).toEqual([
      ['normal', 'button button--ghost snake-difficulty__button'],
    ]);
    expect(sharedTemplateCalls.announcer).toBe(1);
  });

  it('keeps the rendered heading, cards, overlay, difficulty, announcer and retained duel markup contract', async () => {
    const { root } = await mount();

    const shell = root.querySelector<HTMLElement>('[data-testid="snake-game"]');
    expect(shell?.tagName).toBe('SECTION');
    expect(shell?.className).toBe('snake-game');
    expect(shell?.dataset.status).toBe('ready');
    expect(
      [...(shell?.children ?? [])].map((child) => child.className),
    ).toEqual(['game-heading', 'snake-layout']);

    const heading = root.querySelector<HTMLElement>('.game-heading');
    expect(
      [...(heading?.children ?? [])].map((child) => child.tagName),
    ).toEqual(['A', 'DIV', 'DL']);
    expect(
      heading
        ?.querySelector('.eyebrow')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim(),
    ).toBe('2D · 街机 · Canvas 2D');
    expect(
      heading?.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim(),
    ).toBe('贪食蛇 Snake');
    const hud = heading?.querySelector<HTMLElement>('.snake-hud');
    expect(hud?.getAttribute('aria-label')).toBe('游戏数据');
    expect(
      [...(hud?.querySelectorAll<HTMLElement>('.snake-stat') ?? [])].map(
        (stat) => ({
          label: stat.querySelector('dt')?.textContent?.trim() ?? '',
          testId: stat.querySelector('dd')?.dataset.testid ?? '',
          value: stat.querySelector('dd')?.textContent?.trim() ?? '',
        }),
      ),
    ).toEqual([
      { label: '得分', testId: 'score', value: '0' },
      { label: '最高分', testId: 'best', value: '0' },
      { label: '长度', testId: 'length', value: '3' },
    ]);

    // The duel HUD and duel result overlay keep their own markup.
    const duelHud = root.querySelector<HTMLElement>(
      `[data-testid="${DUEL_TEST_IDS.hud}"]`,
    );
    expect(duelHud?.className).toBe(DUEL_CLASS_NAMES.hud);
    expect(duelHud?.hidden).toBe(true);
    expect(
      duelHud?.querySelector(`[data-testid="${DUEL_TEST_IDS.player1}"]`)
        ?.className,
    ).toBe(
      `${DUEL_CLASS_NAMES.player} ${DUEL_CLASS_NAMES.player1}`,
    );
    expect(
      duelHud?.querySelector(`[data-testid="${DUEL_TEST_IDS.pause}"]`)
        ?.textContent,
    ).toBe('暂停');
    const duelOverlay = root.querySelector<HTMLElement>(
      `[data-testid="${DUEL_TEST_IDS.overlay}"]`,
    );
    expect(duelOverlay?.className).toBe(DUEL_CLASS_NAMES.overlay);
    expect(duelOverlay?.getAttribute('role')).toBe('group');
    expect(duelOverlay?.getAttribute('aria-labelledby')).toBe(
      'duel-result-title',
    );
    expect(duelOverlay?.hidden).toBe(true);
    expect(
      duelOverlay?.querySelector(`[data-testid="${DUEL_TEST_IDS.result}"]`)
        ?.className,
    ).toBe(DUEL_CLASS_NAMES.result);
    expect(
      duelOverlay?.querySelector(`[data-testid="${DUEL_TEST_IDS.resultTitle}"]`)
        ?.id,
    ).toBe('duel-result-title');
    expect(
      duelOverlay
        ?.querySelector(`[data-testid="${DUEL_TEST_IDS.playAgain}"]`)
        ?.textContent,
    ).toBe(DUEL_ACTION_LABELS.playAgain);
    expect(
      duelOverlay
        ?.querySelector(`[data-testid="${DUEL_TEST_IDS.backToLobby}"]`)
        ?.textContent,
    ).toBe(DUEL_ACTION_LABELS.backToLobby);

    const overlay = root.querySelector<HTMLElement>(
      '.snake-stage > [data-testid="overlay"]',
    );
    expect(overlay?.className).toBe('snake-overlay');
    expect(overlay?.getAttribute('role')).toBe('group');
    expect(overlay?.getAttribute('aria-labelledby')).toBe(
      'snake-overlay-title',
    );
    expect(overlay?.querySelector('.snake-overlay-card')).not.toBeNull();
    expect(
      overlay?.querySelector('[data-testid="overlay-kicker"]')?.className,
    ).toBe('panel-kicker');
    expect(overlay?.querySelector('[data-testid="overlay-title"]')?.id).toBe(
      'snake-overlay-title',
    );
    expect(
      overlay?.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.className,
    ).toBe('snake-overlay-body');
    const overlayScore = overlay?.querySelector<HTMLElement>(
      '[data-testid="overlay-score"]',
    );
    expect(overlayScore?.className).toBe('snake-overlay-score');
    expect(overlayScore?.hidden).toBe(true);
    const actions = overlay?.querySelector<HTMLElement>(
      '[data-testid="overlay-actions"]',
    );
    expect(actions?.className).toBe('snake-overlay-actions');
    expect(
      actions?.querySelector<HTMLButtonElement>('[data-action="primary"]')
        ?.disabled,
    ).toBe(false);
    const entry = overlay?.querySelector<HTMLElement>(
      `.${DUEL_CLASS_NAMES.entry}`,
    );
    expect(entry?.previousElementSibling).toBe(actions);
    const start = entry?.querySelector<HTMLButtonElement>(
      `[data-testid="${DUEL_TEST_IDS.start}"]`,
    );
    expect(start?.className).toBe(DUEL_CLASS_NAMES.start);
    expect(start?.textContent).toBe(DUEL_ENTRY_LABEL);

    const aside = root.querySelector<HTMLElement>('aside.snake-panel');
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
      { kicker: 'DIFFICULTY', title: '难度' },
      { kicker: 'STATUS', title: '本局' },
    ]);
    const difficulty = cards[1];
    expect(difficulty?.className).toBe('panel-card snake-difficulty');
    expect(difficulty?.getAttribute('aria-labelledby')).toBe(
      'snake-difficulty-title',
    );
    expect(difficulty?.querySelector('h2')?.id).toBe(
      'snake-difficulty-title',
    );
    const selector = difficulty?.querySelector<HTMLElement>(
      '.snake-difficulty-selector',
    );
    expect(selector?.dataset.testid).toBe('difficulty-selector');
    expect(selector?.getAttribute('role')).toBe('group');
    expect(selector?.getAttribute('aria-label')).toBe('难度');
    const buttons = [
      ...(selector?.querySelectorAll<HTMLButtonElement>(
        'button[data-difficulty]',
      ) ?? []),
    ];
    expect(buttons.map((button) => button.dataset.difficulty)).toEqual([
      'easy',
      'normal',
      'hard',
    ]);
    expect(buttons.map((button) => button.dataset.testid)).toEqual([
      'difficulty-easy',
      'difficulty-normal',
      'difficulty-hard',
    ]);
    expect(buttons.map((button) => button.textContent)).toEqual([
      '简单',
      '普通',
      '困难',
    ]);
    expect(
      buttons.map((button) => button.classList.contains('snake-difficulty__button')),
    ).toEqual([true, true, true]);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
    ]);

    const announcer = root.querySelector<HTMLElement>(
      '[data-testid="announcer"]',
    );
    expect(announcer?.tagName).toBe('P');
    expect(announcer?.className).toBe('sr-only');
    expect(announcer?.getAttribute('aria-live')).toBe('polite');
    expect(announcer?.parentElement).toBe(aside);
    expect(aside?.lastElementChild).toBe(announcer);
    expect(
      announcer?.previousElementSibling?.classList.contains('snake-hint'),
    ).toBe(true);
  });

  it('drops the local duplicate template markup and difficulty buttons helper', () => {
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
      'function difficultyButtonsHtml',
      '<section class="snake-game"',
      '<div class="game-heading">',
      '<div class="game-heading-copy">',
      '<dl class="snake-hud"',
      '<div class="snake-stat"',
      '<div class="panel-card',
      '<p class="panel-kicker">CONTROLS</p>',
      '<p class="panel-kicker">DIFFICULTY</p>',
      '<p class="panel-kicker">STATUS</p>',
      '<div class="snake-overlay"',
      '<p class="snake-overlay-body"',
      '<div class="snake-overlay-actions"',
      '<p class="sr-only" data-testid="announcer"',
      'DIFFICULTY_LABELS',
      'DIFFICULTY_TIERS',
    ]) {
      expect(viewSource).not.toContain(removed);
    }
  });
});

describe('snake semantic action sounds', () => {
  const LEGACY_ACTION_EVENTS = ['blip', 'reset'] as const;

  function expectNoLegacyActionEvents(events: readonly SoundEvent[]): void {
    for (const legacy of LEGACY_ACTION_EVENTS) {
      expect(events).not.toContain(legacy);
    }
  }

  /** Start a fresh round and drop its opening start tone. */
  async function mountStarted(
    hash = '#/games/snake?debug=1&food=11,10&seed=7',
  ): Promise<MountedView> {
    clearPlayedEvents();
    const view = await mount(hash);
    press(
      button(view.root, '[data-testid="overlay"] [data-action="primary"]'),
    );
    expect(playedEvents()).toEqual(['start']);
    clearPlayedEvents();
    return view;
  }

  it('plays eat when eating fruit instead of blip', async () => {
    const { scene } = await mountStarted();
    expect(stepOnce(scene)).toBe('ate');
    expect(playedEvents()).toEqual(['eat']);
    expectNoLegacyActionEvents(playedEvents());
    expect(audio.play).toHaveBeenCalledTimes(1);
    expect(audio.play).toHaveBeenCalledWith('eat');
    expect(audio.play).not.toHaveBeenCalledWith('blip');
  });

  it('plays die on a fatal collision instead of reset', async () => {
    const { scene } = await mountStarted('#/games/snake?debug=1&food=0,0');
    dieAgainstTopWall(scene);
    expect(playedEvents()).toEqual(['die']);
    expectNoLegacyActionEvents(playedEvents());
    expect(audio.play).toHaveBeenCalledWith('die');
    expect(audio.play).not.toHaveBeenCalledWith('reset');
  });

  it('plays win for a won round instead of start', async () => {
    const { scene } = await mountStarted();
    const won: SnakeSnapshot = {
      ...scene.engine.state,
      status: 'won',
      score: 40,
    };
    Object.defineProperty(scene.engine, 'state', {
      configurable: true,
      get: () => won,
    });
    scene.callbacks.onStep('won');
    expect(playedEvents()).toEqual(['win']);
    expect(playedEvents()).not.toContain('start');
    expectNoLegacyActionEvents(playedEvents());
  });

  it('keeps start for starting, continuing and restarting a run', async () => {
    const started = await mountStarted();
    expect(stepOnce(started.scene)).toBe('ate');
    const beforeState = started.scene.engine.state;
    await flushBestScoreWrites();
    started.handle.destroy();
    started.root.remove();
    mounted = null;

    // Reloading offers the saved round; continuing it replays start.
    const resumed = await mount('#/games/snake?debug=1&food=11,10&seed=7');
    expect(
      resumed.root.querySelector('[data-testid="run-resume"]'),
    ).not.toBeNull();
    clearPlayedEvents();
    press(button(resumed.root, '[data-testid="run-resume"]'));
    expect(sceneState().engine.state).toEqual(beforeState);
    expect(playedEvents()).toEqual(['start']);

    clearPlayedEvents();
    press(button(resumed.root, '[data-action="restart"]'));
    expect(sceneState().engine.currentStatus).toBe('running');
    expect(playedEvents()).toEqual(['start']);
    expectNoLegacyActionEvents(playedEvents());
  });

  it('stays silent on rejected turns and pause', async () => {
    const { root, scene } = await mount(
      '#/games/snake?debug=1&food=11,10&seed=7',
    );
    clearPlayedEvents();

    // The opening snake faces right, so a left turn is rejected while ready.
    press(button(root, '[data-direction="left"]'));
    expect(scene.engine.currentStatus).toBe('ready');
    expect(playedEvents()).toEqual([]);

    press(button(root, '[data-testid="overlay"] [data-action="primary"]'));
    expect(playedEvents()).toEqual(['start']);
    clearPlayedEvents();

    // The same reversal is rejected while running.
    press(button(root, '[data-direction="left"]'));
    expect(playedEvents()).toEqual([]);

    press(button(root, '[data-action="pause"]'));
    expect(scene.engine.currentStatus).toBe('paused');
    expect(playedEvents()).toEqual([]);
    expect(audio.play).not.toHaveBeenCalled();
  });

  it('keeps eat, die, win and start pairwise distinct', async () => {
    const events: SoundEvent[] = [];

    const eating = await mountStarted();
    expect(stepOnce(eating.scene)).toBe('ate');
    events.push(...playedEvents());
    eating.handle.destroy();
    eating.root.remove();
    store.removeItem(RUN_SAVE_KEY);
    mounted = null;

    const dying = await mountStarted('#/games/snake?debug=1&food=0,0');
    dieAgainstTopWall(dying.scene);
    events.push(...playedEvents());
    dying.handle.destroy();
    dying.root.remove();
    store.removeItem(RUN_SAVE_KEY);
    mounted = null;

    const winning = await mountStarted();
    const won: SnakeSnapshot = {
      ...winning.scene.engine.state,
      status: 'won',
      score: 40,
    };
    Object.defineProperty(winning.scene.engine, 'state', {
      configurable: true,
      get: () => won,
    });
    winning.scene.callbacks.onStep('won');
    events.push(...playedEvents());
    winning.handle.destroy();
    winning.root.remove();
    mounted = null;

    clearPlayedEvents();
    const starting = await mount('#/games/snake?debug=1&food=11,10&seed=7');
    press(
      button(starting.root, '[data-testid="overlay"] [data-action="primary"]'),
    );
    events.push(...playedEvents());

    expect(events).toEqual(['eat', 'die', 'win', 'start']);
    expect(new Set(events).size).toBe(events.length);
    expectNoLegacyActionEvents(events);
  });
});
