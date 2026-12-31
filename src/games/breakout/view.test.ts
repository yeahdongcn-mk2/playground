// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { AudioService, SoundEvent } from '../../core/audio';
import type {
  GamepadEvent,
  GamepadListener,
  GamepadRuntime,
  GamepadSubscriptionOptions,
} from '../../core/gamepad';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import type { Canvas2DRuntime } from '../../engine/canvas2d';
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
import { gamepadHintFor, type GamepadAction } from '../../share/gamepad-controls';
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
import {
  createReportHistory,
  type ReportHistoryEntry,
} from '../../share/report-history';
import {
  announcerMessageFor,
  keyboardKeycapFor,
  keyboardKeycapsFor,
} from '../../share/keyboard-controls';
import {
  BreakoutEngine,
  createSeededRng,
  DEFAULT_BREAKOUT_CONFIG,
  type BreakoutEngineSnapshot,
  type BreakoutSnapshot,
  type BreakoutStatus,
  type BreakoutUpdate,
} from './engine';
import { mountBreakout } from './view';

/**
 * The view test runs the real Breakout engine, view and shared save action.
 * The Canvas 2D runtime and the scene are replaced seams (jsdom has no real
 * canvas), so the mocked runtime records the callbacks the view wires and the
 * mocked scene records the engine, callbacks and forwarded runtime calls. The
 * shared PNG renderer stays real: jsdom's canvas is replaced with a fake 2D
 * context and a `toBlob` that encodes a minimal 1080x1440 PNG header, so the
 * test asserts the actual exported bitmap size instead of a mocked constant.
 */

interface FakeCanvas2DConfig {
  readonly onReady?: () => void;
  readonly onUpdate?: (time: number, delta: number) => void;
  readonly onResize?: (size: { readonly width: number; readonly height: number }) => void;
  readonly onKeyDown?: (event: KeyboardEvent) => void;
  readonly onKeyUp?: (event: KeyboardEvent) => void;
  readonly onPointerDown?: (point: { readonly x: number; readonly y: number }, event: PointerEvent) => void;
  readonly onPointerMove?: (point: { readonly x: number; readonly y: number }, event: PointerEvent) => void;
  readonly onPointerUp?: (point: { readonly x: number; readonly y: number }, event: PointerEvent) => void;
  readonly onPointerLeave?: (point: { readonly x: number; readonly y: number }, event: PointerEvent) => void;
}

interface FakeCanvas2DRuntime {
  readonly width: number;
  readonly height: number;
  readonly time: { readonly now: number };
  readonly ready: Promise<void>;
  readonly pause: Mock;
  readonly resume: Mock;
  readonly destroy: Mock;
}

const sceneState = vi.hoisted(() => ({
  engine: null as BreakoutEngine | null,
  callbacks: null as null | {
    onStep: (result: BreakoutUpdate) => void;
    onReady?: () => void;
    onFixedSteps?: (steps: number) => void;
    onPrimaryAction?: () => void;
    onPauseToggle?: () => void;
    onRestart?: () => void;
  },
  attached: null as unknown,
  fixedSteps: [] as number[],
  releaseInputs: 0,
  releasePointers: 0,
  destroys: 0,
  calls: [] as string[],
  advanceOnUpdate: false,
}));

const runtimeState = vi.hoisted(() => ({
  configs: [] as FakeCanvas2DConfig[],
  runtimes: [] as FakeCanvas2DRuntime[],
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

vi.mock('./scene', () => ({
  BreakoutScene: class {
    constructor(
      engine: BreakoutEngine,
      callbacks: NonNullable<typeof sceneState.callbacks>,
    ) {
      sceneState.engine = engine;
      sceneState.callbacks = callbacks;
    }

    attach(runtime: Canvas2DRuntime): void {
      sceneState.attached = runtime;
      sceneState.calls.push('attach');
    }

    update(time: number, delta: number): void {
      sceneState.calls.push(`update:${time}:${delta}`);
      if (sceneState.advanceOnUpdate) {
        sceneState.engine?.update(delta);
      }
    }

    resize(size: { readonly width: number; readonly height: number }): void {
      sceneState.calls.push(`resize:${size.width}x${size.height}`);
    }

    keyDown(event: KeyboardEvent): void {
      sceneState.calls.push(`keydown:${event.code}`);
    }

    keyUp(event: KeyboardEvent): void {
      sceneState.calls.push(`keyup:${event.code}`);
    }

    pointerDown(point: { readonly x: number; readonly y: number }, event: PointerEvent): void {
      sceneState.calls.push(`pointerdown:${point.x},${point.y}:${event.pointerId}`);
    }

    pointerMove(point: { readonly x: number; readonly y: number }, event: PointerEvent): void {
      sceneState.calls.push(`pointermove:${point.x},${point.y}:${event.pointerId}`);
    }

    pointerUp(point: { readonly x: number; readonly y: number }, event: PointerEvent): void {
      sceneState.calls.push(`pointerup:${point.x},${point.y}:${event.pointerId}`);
    }

    pointerLeave(point: { readonly x: number; readonly y: number }, event: PointerEvent): void {
      sceneState.calls.push(`pointerleave:${point.x},${point.y}:${event.pointerId}`);
    }

    notifyReady(): void {
      sceneState.calls.push('notifyReady');
      sceneState.callbacks?.onReady?.();
    }

    requestFixedSteps(steps: number): void {
      sceneState.fixedSteps.push(steps);
    }

    releaseInput(): void {
      sceneState.releaseInputs += 1;
    }

    releasePointer(): void {
      sceneState.releasePointers += 1;
    }

    setPaused(paused: boolean): void {
      sceneState.calls.push(`setPaused:${paused}`);
    }

    destroy(): void {
      sceneState.destroys += 1;
    }
  },
}));

vi.mock('../../engine/canvas2d', () => ({
  createCanvas2D: (config: FakeCanvas2DConfig) => {
    let resolveReady: (() => void) | null = null;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const runtime: FakeCanvas2DRuntime = {
      width: 480,
      height: 720,
      time: { now: 0 },
      ready,
      pause: vi.fn(),
      resume: vi.fn(),
      destroy: vi.fn(() => {
        resolveReady = null;
      }),
    };
    runtimeState.configs.push(config);
    runtimeState.runtimes.push(runtime);
    queueMicrotask(() => {
      const resolve = resolveReady;
      resolveReady = null;
      resolve?.();
      config.onReady?.();
    });
    return runtime;
  },
}));

const GAMEOVER_HASH = '#/games/breakout?debug=1&lives=1&ball=240,700,0,600';
const LEVELCLEAR_HASH = '#/games/breakout?debug=1&bricks=0,0&ball=44,130,0,-600';

/** The shared save action owns the 44px touch target for its button. */
const SHARED_SAVE_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'report-save-action.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

const BREAKOUT_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'breakout', 'breakout.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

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
const clickedAnchors: HTMLAnchorElement[] = [];
const renderedTexts: string[] = [];
const requestedCanvases: Array<{ width: number; height: number }> = [];
let fetchSpy: ReturnType<typeof vi.spyOn> | null = null;
let xhrOpenSpy: ReturnType<typeof vi.spyOn>;
let xhrSendSpy: ReturnType<typeof vi.spyOn>;
let webSocketSendSpy: ReturnType<typeof vi.spyOn>;

const originalCreateObjectURL = Object.getOwnPropertyDescriptor(
  URL,
  'createObjectURL',
);
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(
  URL,
  'revokeObjectURL',
);
const originalGetContext = HTMLCanvasElement.prototype.getContext;
const originalToBlob = HTMLCanvasElement.prototype.toBlob;

function createServices(
  store: MemoryStore,
  audio: RecordingAudio = new RecordingAudio(),
  gamepad?: GamepadRuntime,
): GameServices {
  return {
    storage: new StorageService(store),
    audio: audio as unknown as AudioService,
    reduceMotion: false,
    ...(gamepad === undefined ? {} : { gamepad }),
  };
}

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

/** Read the report history the mounted view wrote, through a fresh instance. */
function history(): ReportHistoryEntry[] {
  if (mounted === null) {
    throw new Error('Expected a mounted Breakout view');
  }
  return createReportHistory(new StorageService(mounted.store)).list();
}

/** Namespaced key the shared daily record store writes to. */
const DAILY_STORAGE_KEY = `playground:v1:${DAILY_RECORD_STORAGE_KEY}`;

/** Read the daily records the mounted view wrote, through a fresh instance. */
function dailyHistory() {
  if (mounted === null) {
    throw new Error('Expected a mounted Breakout view');
  }
  return createDailyRecords(new StorageService(mounted.store)).list();
}

/** Raw stored daily payload, so a rewrite is detectable even if it is equal. */
function rawDailyHistory(): string | null {
  if (mounted === null) {
    throw new Error('Expected a mounted Breakout view');
  }
  return mounted.store.getItem(DAILY_STORAGE_KEY);
}

/** Read the live debug snapshot, including the current round's seed. */
function debugState(): BreakoutSnapshot & { seed: number } {
  const api = (
    window as unknown as {
      __playground?: {
        gameId?: string;
        getState?: () => BreakoutSnapshot & { seed: number };
      };
    }
  ).__playground;
  if (api?.gameId !== 'breakout' || api.getState === undefined) {
    throw new Error('Expected the breakout debug seam');
  }
  return api.getState();
}

async function mount(
  hash: string,
  store: MemoryStore = new MemoryStore(),
  start?: GameStart,
): Promise<HTMLElement> {
  window.location.hash = hash;
  const root = document.createElement('div');
  document.body.append(root);
  const audio = new RecordingAudio();
  const handle = await mountBreakout(
    root,
    createServices(store, audio),
    new AbortController().signal,
    start,
  );
  mounted = { root, handle, store, audio };
  return root;
}

/** Every sound event played by the mounted view, in order. */
function playedEvents(): SoundEvent[] {
  if (mounted === null) {
    throw new Error('Expected a mounted Breakout view');
  }
  return [...mounted.audio.played];
}

/** Forget earlier sounds so a later action is the only recorded event. */
function clearPlayedEvents(): void {
  if (mounted === null) {
    throw new Error('Expected a mounted Breakout view');
  }
  mounted.audio.played.length = 0;
  mounted.audio.play.mockClear();
}

function gameRoot(root: HTMLElement): HTMLElement {
  const element = root.querySelector<HTMLElement>('[data-testid="breakout-game"]');
  if (!element) {
    throw new Error('Expected the Breakout game root');
  }
  return element;
}

function overlayTitle(root: HTMLElement): string {
  return (
    root.querySelector<HTMLElement>('[data-testid="overlay-title"]')?.textContent ??
    ''
  );
}

function textOf(root: HTMLElement, testId: string): string {
  return (
    root.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.textContent?.trim() ??
    ''
  );
}

function saveButtons(root: HTMLElement): HTMLButtonElement[] {
  return [
    ...root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="report-save-button"]',
    ),
  ];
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

function challengeLink(root: HTMLElement): string | undefined {
  return challengeActions(root)[0]?.querySelector<HTMLInputElement>(
    '[data-testid="challenge-link-input"]',
  )?.value;
}

function primaryButton(root: HTMLElement): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(
    '[data-testid="overlay"] [data-action="primary"]',
  );
  if (!button) {
    throw new Error('Expected the overlay primary button');
  }
  return button;
}

function announcerText(root: HTMLElement): string {
  return (
    root.querySelector<HTMLElement>('[data-testid="announcer"]')?.textContent ?? ''
  );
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
  const key = code === 'Space' ? ' ' : 'Enter';
  const down = new KeyboardEvent('keydown', {
    key,
    code,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(down);
  if (down.defaultPrevented) {
    return down;
  }
  if (code === 'Space') {
    const up = new KeyboardEvent('keyup', {
      key,
      code,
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

function requireEngine(): BreakoutEngine {
  const engine = sceneState.engine;
  if (!engine) {
    throw new Error('Expected the mocked scene to receive the engine');
  }
  return engine;
}

/** Advance the real engine until it reaches `status`, syncing like a frame. */
function advanceUntil(status: BreakoutStatus): void {
  const engine = requireEngine();
  for (let step = 0; step < 2_000; step += 1) {
    const result = engine.update(1000 / 120);
    sceneState.callbacks?.onStep(result);
    if (engine.currentStatus === status) {
      return;
    }
  }
  throw new Error(`Breakout did not reach ${status}`);
}

/** Minimal valid PNG: signature plus an IHDR for the given dimensions. */
function pngBytes(width: number, height: number): Uint8Array {
  const type = new TextEncoder().encode('IHDR');
  const data = new Uint8Array(13);
  const dataView = new DataView(data.buffer);
  dataView.setUint32(0, width);
  dataView.setUint32(4, height);
  data[8] = 8;
  data[9] = 6;
  const crcInput = new Uint8Array(type.length + data.length);
  crcInput.set(type, 0);
  crcInput.set(data, type.length);
  const chunk = new Uint8Array(4 + type.length + data.length + 4);
  const chunkView = new DataView(chunk.buffer);
  chunkView.setUint32(0, data.length);
  chunk.set(type, 4);
  chunk.set(data, 8);
  chunkView.setUint32(8 + data.length, crc32(crcInput));
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const bytes = new Uint8Array(signature.length + chunk.length);
  bytes.set(signature, 0);
  bytes.set(chunk, signature.length);
  return bytes;
}

/** Fake 2D context: every method is a no-op that records painted text. */
function createFakeContext(): CanvasRenderingContext2D {
  const target: Record<PropertyKey, unknown> = {};
  return new Proxy(target, {
    get(object, property) {
      if (property in object) {
        return object[property];
      }
      const value = (...args: unknown[]): undefined => {
        if (property === 'fillText' && typeof args[0] === 'string') {
          renderedTexts.push(args[0]);
        }
        return undefined;
      };
      object[property] = value;
      return value;
    },
    set(object, property, value) {
      object[property] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
  sceneState.engine = null;
  sceneState.callbacks = null;
  sceneState.attached = null;
  sceneState.fixedSteps.length = 0;
  sceneState.releaseInputs = 0;
  sceneState.releasePointers = 0;
  sceneState.destroys = 0;
  sceneState.calls.length = 0;
  sceneState.advanceOnUpdate = false;
  runtimeState.configs.length = 0;
  runtimeState.runtimes.length = 0;
  sharedTemplateCalls.shell.length = 0;
  sharedTemplateCalls.heading.length = 0;
  sharedTemplateCalls.panel.length = 0;
  sharedTemplateCalls.overlay.length = 0;
  sharedTemplateCalls.announcer = 0;
  clickedAnchors.length = 0;
  renderedTexts.length = 0;
  requestedCanvases.length = 0;
  resetBestScoreLockStatus();

  createObjectURL = vi.fn(() => 'blob:breakout-report');
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });

  HTMLCanvasElement.prototype.getContext = vi.fn(function (
    this: HTMLCanvasElement,
  ) {
    requestedCanvases.push({ width: this.width, height: this.height });
    return createFakeContext();
  }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.toBlob = function (
    this: HTMLCanvasElement,
    callback: BlobCallback,
  ): void {
    const png = pngBytes(this.width, this.height);
    callback(new Blob([png.buffer as ArrayBuffer], { type: 'image/png' }));
  };

  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clickedAnchors.push(this);
  });

  fetchSpy =
    typeof globalThis.fetch === 'function'
      ? vi.spyOn(globalThis, 'fetch')
      : null;
  xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
  xhrSendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send');
  webSocketSendSpy = vi.spyOn(WebSocket.prototype, 'send');
});

afterEach(() => {
  mounted?.handle.destroy();
  mounted?.root.remove();
  mounted = null;
  sceneState.engine = null;
  sceneState.callbacks = null;
  window.location.hash = '';
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  resetBestScoreLockStatus();

  if (originalCreateObjectURL) {
    Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
  } else {
    Reflect.deleteProperty(URL, 'createObjectURL');
  }
  if (originalRevokeObjectURL) {
    Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
  } else {
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  HTMLCanvasElement.prototype.toBlob = originalToBlob;

  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('breakout semantic action sounds', () => {
  const LEGACY_ACTION_EVENTS = ['blip', 'reset', 'start'] as const;

  function step(overrides: Partial<BreakoutUpdate> = {}): BreakoutUpdate {
    return {
      destroyedBricks: [],
      scoreGained: 0,
      lifeLost: false,
      levelCleared: false,
      gameOver: false,
      paddleHit: false,
      status: 'running',
      steps: 1,
      ...overrides,
    };
  }

  function brick(id: number): BreakoutUpdate['destroyedBricks'][number] {
    return {
      id,
      row: 0,
      col: id,
      x: 24 + id * 44,
      y: 72,
      width: 40,
      height: 24,
      colorTier: 0,
      points: 10,
    };
  }

  /** Deliver one update result to the view's step handler. */
  function emit(result: BreakoutUpdate): void {
    sceneState.callbacks?.onStep(result);
  }

  async function mountStarted(): Promise<HTMLElement> {
    const root = await mount('#/games/breakout');
    primaryButton(root).click();
    expect(textOf(root, 'status')).toBe('进行中');
    clearPlayedEvents();
    return root;
  }

  function expectNoLegacyActionEvents(events: readonly SoundEvent[]): void {
    for (const legacy of LEGACY_ACTION_EVENTS) {
      expect(events).not.toContain(legacy);
    }
  }

  it('maps every action result to its own semantic sound and stays silent on an inert step', async () => {
    await mountStarted();

    emit(step());
    expect(playedEvents()).toEqual([]);

    const cases: ReadonlyArray<readonly [BreakoutUpdate, SoundEvent]> = [
      [step({ paddleHit: true }), 'paddleHit'],
      [step({ destroyedBricks: [brick(0)], scoreGained: 10 }), 'brickHit'],
      [step({ lifeLost: true, status: 'ready' }), 'lifeLost'],
      [step({ levelCleared: true, status: 'levelclear' }), 'levelClear'],
      [
        step({ gameOver: true, lifeLost: true, status: 'gameover' }),
        'gameOver',
      ],
    ];
    const events: SoundEvent[] = [];
    for (const [result, expected] of cases) {
      clearPlayedEvents();
      emit(result);
      expect(playedEvents()).toEqual([expected]);
      events.push(...playedEvents());
    }

    expect(events).toEqual([
      'paddleHit',
      'brickHit',
      'lifeLost',
      'levelClear',
      'gameOver',
    ]);
    expect(new Set(events).size).toBe(events.length);
    expectNoLegacyActionEvents(events);
  });

  it('plays brickHit only once when one update destroys several bricks', async () => {
    await mountStarted();

    emit(
      step({
        destroyedBricks: [brick(0), brick(1), brick(2)],
        scoreGained: 30,
      }),
    );
    expect(playedEvents()).toEqual(['brickHit']);
    expect(mounted?.audio.play).toHaveBeenCalledTimes(1);
    expectNoLegacyActionEvents(playedEvents());
  });

  it('plays at most one sound and prefers the terminal or level outcome', async () => {
    await mountStarted();

    const cases: ReadonlyArray<readonly [BreakoutUpdate, SoundEvent]> = [
      [
        step({
          destroyedBricks: [brick(0)],
          scoreGained: 10,
          levelCleared: true,
          status: 'levelclear',
        }),
        'levelClear',
      ],
      [
        step({
          destroyedBricks: [brick(1)],
          scoreGained: 10,
          paddleHit: true,
        }),
        'brickHit',
      ],
      [
        step({
          destroyedBricks: [brick(2)],
          scoreGained: 10,
          lifeLost: true,
          status: 'ready',
        }),
        'lifeLost',
      ],
      [
        step({
          destroyedBricks: [brick(3)],
          scoreGained: 10,
          lifeLost: true,
          gameOver: true,
          status: 'gameover',
        }),
        'gameOver',
      ],
    ];
    for (const [result, expected] of cases) {
      clearPlayedEvents();
      emit(result);
      expect(playedEvents()).toEqual([expected]);
      expect(mounted?.audio.play).toHaveBeenCalledTimes(1);
      expectNoLegacyActionEvents(playedEvents());
    }
  });

  it('skips the unthrottled run-save sync on a paddle-hit-only update', async () => {
    const store = new RecordingStore();
    const root = await mount('#/games/breakout', store);
    primaryButton(root).click();
    clearPlayedEvents();
    store.ops.length = 0;

    emit(step({ paddleHit: true }));
    expect(playedEvents()).toEqual(['paddleHit']);
    // sync() would at least read the stored best score, so no storage access
    // proves the paddle-only path skipped it instead of deduping the write.
    expect(store.ops).toEqual([]);
  });

  it('keeps start for starting and restarting a run', async () => {
    const root = await mount('#/games/breakout');
    primaryButton(root).click();
    expect(playedEvents()).toEqual(['start']);
    clearPlayedEvents();

    root.querySelector<HTMLButtonElement>('[data-testid="restart-button"]')?.click();
    expect(textOf(root, 'status')).toBe('进行中');
    expect(playedEvents()).toEqual(['start']);
  });
});

describe('breakout report save action visibility and focus', () => {
  it('shows no save button while the run is in progress', async () => {
    const root = await mount(GAMEOVER_HASH);

    expect(gameRoot(root).dataset.status).toBe('running');
    expect(saveButtons(root)).toHaveLength(0);
  });

  it('adds exactly one focusable save button on the game-over overlay', async () => {
    const root = await mount(GAMEOVER_HASH);

    advanceUntil('gameover');

    expect(gameRoot(root).dataset.status).toBe('gameover');
    expect(overlayTitle(root)).toBe('生命用完了');
    const buttons = saveButtons(root);
    expect(buttons).toHaveLength(1);
    const button = buttons[0];
    if (!button) {
      throw new Error('Expected the save button');
    }
    expect(button.textContent).toBe('保存战报');
    expect(button.getAttribute('aria-label')).toContain('保存战报');
    expect(button.getAttribute('aria-label')).toContain('1080×1440');
    expect(button.tabIndex).toBe(0);
    button.focus();
    expect(document.activeElement).toBe(button);

    const actions = root.querySelector<HTMLElement>(
      '[data-testid="overlay-actions"]',
    );
    expect(actions).not.toBeNull();
    expect(actions?.contains(primaryButton(root))).toBe(true);
    expect(actions?.contains(button)).toBe(true);
  });

  it('adds a save button on the level-clear overlay and drops it next level', async () => {
    const root = await mount(LEVELCLEAR_HASH);

    advanceUntil('levelclear');

    expect(overlayTitle(root)).toBe('第 1 关清空');
    expect(saveButtons(root)).toHaveLength(1);
    expect(primaryButton(root).textContent?.trim()).toBe('进入第 2 关');

    primaryButton(root).click();

    expect(gameRoot(root).dataset.status).toBe('running');
    expect(saveButtons(root)).toHaveLength(0);
  });

  it('keeps the existing primary focus and restart behavior', async () => {
    const root = await mount(GAMEOVER_HASH);
    advanceUntil('gameover');

    const primary = primaryButton(root);
    expect(document.activeElement).toBe(primary);

    primary.click();

    expect(gameRoot(root).dataset.status).toBe('running');
    expect(saveButtons(root)).toHaveLength(0);
  });

  it('keeps the shared 44px touch target and the stacked action row', () => {
    expect(SHARED_SAVE_CSS).toMatch(
      /\.report-save-action__button\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/,
    );
    expect(BREAKOUT_CSS).toMatch(
      /\.breakout-overlay-actions\s*\{[^}]*display:\s*grid/,
    );
  });
});

describe('breakout settlement achievement feedback', () => {
  const DAILY_DATE = '1970-01-04';
  const DAILY_START: GameStart = {
    seed: 12345,
    config: { difficulty: 'normal' },
    daily: DAILY_DATE,
  };
  const SCORE_GAMEOVER_HASH =
    '#/games/breakout?debug=1&seed=99&lives=1&bricks=0,0;0,1&ball=44,130,0,-600';
  const FRIEND_CARD = {
    gameId: 'breakout',
    gameTitle: '打砖块',
    result: 'won',
    primaryNumber: 100,
    secondaryNumbers: [3, 2],
    timeLabel: '2026-12-05 20:00',
    accent: '#22d3ee',
  } as const;

  it('shows the unlocked badge row and the next badge row after an ordinary settlement', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const root = await mount(GAMEOVER_HASH, store);

    advanceUntil('gameover');

    const actions = root.querySelector<HTMLElement>(
      '[data-testid="overlay-actions"]',
    );
    const feedback = achievementFeedback(root);
    expect(feedback).toHaveLength(1);
    expect(feedback[0]?.parentElement).toBe(actions);
    // The block follows the existing save and challenge actions, so it never
    // replaces an existing action or becomes the only child.
    expect(feedback[0]?.previousElementSibling).toBe(challengeActions(root)[0]);

    const unlocked = unlockedAchievementItems(root);
    expect(unlocked).toHaveLength(1);
    expect(unlocked[0]?.dataset.testid).toBe(
      'achievement-unlocked-breakout.first',
    );
    expect(unlocked[0]?.textContent).toContain('打砖块·首局');
    expect(textOf(root, 'achievement-next')).toContain('下一枚：');
    expect(textOf(root, 'achievement-next')).toContain('还差');
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
  });

  it('keeps the next badge row when this settlement unlocks nothing', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { breakout: 1 });
    const root = await mount(GAMEOVER_HASH, store);

    advanceUntil('gameover');

    expect(achievementFeedback(root)).toHaveLength(1);
    expect(unlockedAchievementItems(root)).toHaveLength(0);
    expect(textOf(root, 'achievement-next')).toContain('下一枚：');
    expect(storedAchievementProgress(store).plays.breakout).toBe(2);
  });

  it('shows the complete state once all 18 badges are unlocked', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(
      store,
      {
        snake: 10,
        tetris: 10,
        '2048': 10,
        breakout: 10,
        minesweeper: 10,
        'zhen-sha': 10,
      },
      30,
    );
    const root = await mount(GAMEOVER_HASH, store);

    advanceUntil('gameover');

    const next = root.querySelector<HTMLElement>(
      '[data-testid="achievement-next"]',
    );
    expect(next?.dataset.state).toBe('complete');
    expect(next?.textContent).toContain('18 枚徽章已全部解锁');
    expect(unlockedAchievementItems(root)).toHaveLength(0);
  });

  it('reads the progress before the writes and again after them', async () => {
    const store = new RecordingStore();
    seedAchievementProgress(store);
    store.ops.length = 0;
    const root = await mount(GAMEOVER_HASH, store);

    advanceUntil('gameover');

    // before read -> recordReportCard's read/write -> after read.
    expect(achievementOps(store)).toEqual(['get', 'get', 'set', 'get']);
    expect(unlockedAchievementItems(root)).toHaveLength(1);
    expect(storedAchievementProgress(store).plays.breakout).toBe(1);
  });

  it('shows the feedback for a challenge-link settlement and keeps the comparison', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const root = await mount(GAMEOVER_HASH, store, {
      seed: 99,
      config: { difficulty: 'normal' },
      challenge: { card: FRIEND_CARD },
    });

    advanceUntil('gameover');

    const unlocked = unlockedAchievementItems(root);
    expect(unlocked).toHaveLength(1);
    expect(unlocked[0]?.dataset.testid).toBe(
      'achievement-unlocked-breakout.first',
    );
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
    const root = await mount(GAMEOVER_HASH, store, DAILY_START);

    advanceUntil('gameover');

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
      'achievement-unlocked-breakout.first',
      'achievement-unlocked-daily-3',
    ]);
    expect(dailyHistory()).toHaveLength(1);
    expect(storedAchievementProgress(store).plays.breakout).toBe(1);
    expect(storedAchievementProgress(store).dailyDays).toBe(3);
  });

  it('keeps one feedback node and advances the progress once across repeated syncs', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const root = await mount(GAMEOVER_HASH, store);
    advanceUntil('gameover');
    const feedback = achievementFeedback(root)[0];
    expect(feedback).toBeTruthy();

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    advanceUntil('gameover');

    expect(achievementFeedback(root)).toHaveLength(1);
    expect(achievementFeedback(root)[0]).toBe(feedback);
    expect(unlockedAchievementItems(root)).toHaveLength(1);
    expect(storedAchievementProgress(store).plays.breakout).toBe(1);
    expect(history()).toHaveLength(1);
  });

  it('shows no feedback on a cleared level and never advances progress there', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const root = await mount(LEVELCLEAR_HASH, store);

    advanceUntil('levelclear');

    expect(achievementFeedback(root)).toHaveLength(0);
    expect(storedAchievementProgress(store).plays.breakout).toBe(0);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);

    primaryButton(root).click();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(achievementFeedback(root)).toHaveLength(0);
  });

  it('clears the feedback on restart and destroy', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const root = await mount(GAMEOVER_HASH, store);
    advanceUntil('gameover');
    expect(achievementFeedback(root)).toHaveLength(1);

    primaryButton(root).click();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(achievementFeedback(root)).toHaveLength(0);

    advanceUntil('gameover');
    expect(achievementFeedback(root)).toHaveLength(1);
    expect(storedAchievementProgress(store).plays.breakout).toBe(2);

    mounted?.handle.destroy();
    expect(achievementFeedback(root)).toHaveLength(0);
  });

  it('silently hides feedback when every achievement read fails without overwriting stored progress', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { breakout: 2, snake: 1 }, 1);
    const originalGet = store.getItem.bind(store);
    const seededRaw = originalGet(ACHIEVEMENT_KEY);
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        throw new Error('achievement storage read failed');
      }
      return originalGet(key);
    });
    const root = await mount(SCORE_GAMEOVER_HASH, store);

    advanceUntil('gameover');
    await flushBestScoreWrites();

    expect(achievementFeedback(root)).toHaveLength(0);
    expect(unlockedAchievementItems(root)).toHaveLength(0);
    // Every read failed, so both achievement write paths must skip their
    // update and leave the stored progress exactly as it was seeded.
    expect(originalGet(ACHIEVEMENT_KEY)).toBe(seededRaw);
    const preserved = JSON.parse(
      originalGet(ACHIEVEMENT_KEY) ?? '{}',
    ) as AchievementProgress;
    expect(preserved.plays.breakout).toBe(2);
    expect(preserved.plays.snake).toBe(1);
    expect(preserved.dailyDays).toBe(1);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(history()).toHaveLength(1);
    expect(store.getItem('playground:v1:breakout.best.normal')).toBe('10');
  });

  it('silently hides feedback when only the before achievement read fails', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { breakout: 2, snake: 1 }, 1);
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
    const root = await mount(SCORE_GAMEOVER_HASH, store);

    advanceUntil('gameover');
    await flushBestScoreWrites();

    // Read 1 is the failed before snapshot; recordReportCard then reads and
    // writes one breakout play. The seeded snake count and dailyDays survive
    // instead of being replaced by this round's write, and no feedback may
    // claim a new unlock.
    expect(achievementReads).toBe(2);
    expect(achievementFeedback(root)).toHaveLength(0);
    expect(unlockedAchievementItems(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(history()).toHaveLength(1);
    const progress = storedAchievementProgress(store);
    expect(progress.plays.breakout).toBe(3);
    expect(progress.plays.snake).toBe(1);
    expect(progress.dailyDays).toBe(1);
    expect(store.getItem('playground:v1:breakout.best.normal')).toBe('10');
  });

  it('hides feedback when only the before read fails even if the persisted progress looks like a fresh write', async () => {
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
    const root = await mount(SCORE_GAMEOVER_HASH, store);

    advanceUntil('gameover');
    await flushBestScoreWrites();

    // Read 1 is the failed before snapshot; recordReportCard then reads and
    // writes one breakout play. The after snapshot is skipped because the
    // before snapshot is unavailable, and no feedback may claim a new unlock.
    expect(achievementReads).toBe(2);
    expect(achievementFeedback(root)).toHaveLength(0);
    expect(unlockedAchievementItems(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(history()).toHaveLength(1);
    expect(storedAchievementProgress(store).plays.breakout).toBe(1);
    expect(store.getItem('playground:v1:breakout.best.normal')).toBe('10');
  });

  it('silently hides feedback when only the after achievement read fails', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { breakout: 1 });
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
    const root = await mount(SCORE_GAMEOVER_HASH, store);

    advanceUntil('gameover');
    await flushBestScoreWrites();

    // before read, then recordReportCard's read/write, then the after read
    // fails: the round is recorded, but no feedback may claim a new unlock.
    expect(achievementReads).toBe(3);
    expect(achievementFeedback(root)).toHaveLength(0);
    expect(unlockedAchievementItems(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(history()).toHaveLength(1);
    expect(storedAchievementProgress(store).plays.breakout).toBe(2);
    expect(store.getItem('playground:v1:breakout.best.normal')).toBe('10');
  });

  it('lays the feedback out in-flow and promotes settlement overlays to the viewport layer', () => {
    expect(BREAKOUT_CSS).toMatch(
      /\.breakout-overlay-actions \.achievement-settlement[^{]*\{[^}]*grid-column:\s*1 \/ -1/,
    );
    expect(BREAKOUT_CSS).toMatch(
      /\.breakout-overlay-actions \.achievement-settlement[^{]*\{[^}]*min-width:\s*0/,
    );
    expect(BREAKOUT_CSS).toMatch(
      /\.breakout-game\[data-status="gameover"\] \.breakout-overlay:not\(\[hidden\]\)[^{]*\{[^}]*position:\s*fixed[^}]*overflow-y:\s*auto/,
    );
    expect(BREAKOUT_CSS).toMatch(
      /\.breakout-game\[data-status="levelclear"\] \.breakout-overlay:not\(\[hidden\]\)/,
    );
  });
});

describe('breakout report save action export', () => {
  it('exports a non-empty 1080x1440 PNG with the game id in the filename', async () => {
    const root = await mount(GAMEOVER_HASH);
    advanceUntil('gameover');
    const button = saveButtons(root)[0];
    if (!button) {
      throw new Error('Expected the save button');
    }

    button.click();

    await vi.waitFor(() =>
      expect(announcerText(root)).toBe('战报已保存'),
    );

    // The real shared renderer asked for a 1080x1440 offscreen canvas and
    // painted the Breakout summary onto it.
    expect(requestedCanvases).toContainEqual({ width: 1080, height: 1440 });
    expect(renderedTexts).toContain('breakout');
    expect(renderedTexts).toContain('打砖块');
    expect(renderedTexts).toContain('2026-12-04 08:05');

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(blob.size).toBeGreaterThan(0);
    expect(blob.type).toBe('image/png');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(Array.from(bytes.slice(0, 8))).toEqual([
      137, 80, 78, 71, 13, 10, 26, 10,
    ]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(16)).toBe(1080);
    expect(view.getUint32(20)).toBe(1440);

    expect(clickedAnchors).toHaveLength(1);
    expect(clickedAnchors[0]?.download).toMatch(
      /^report-card-breakout-\d+\.png$/,
    );
    await vi.waitFor(() =>
      expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1),
    );

    // Exporting a card is a local canvas operation: no network at all.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpenSpy).not.toHaveBeenCalled();
    expect(xhrSendSpy).not.toHaveBeenCalled();
    expect(webSocketSendSpy).not.toHaveBeenCalled();
  });

  it('replaces the settlement action on a later run instead of reusing it', async () => {
    const root = await mount(GAMEOVER_HASH);
    advanceUntil('gameover');
    const firstButton = saveButtons(root)[0];
    if (!firstButton) {
      throw new Error('Expected the first save button');
    }

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    primaryButton(root).click();
    expect(saveButtons(root)).toHaveLength(0);

    advanceUntil('gameover');
    const secondButton = saveButtons(root)[0];
    expect(secondButton).toBeDefined();
    expect(secondButton).not.toBe(firstButton);
    expect(firstButton.isConnected).toBe(false);

    secondButton?.click();
    await vi.waitFor(() =>
      expect(announcerText(root)).toBe('战报已保存'),
    );
    expect(renderedTexts).toContain('2026-12-04 09:30');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });
});

describe('breakout automatic report history', () => {
  it('appends exactly one loss record at the settlement time', async () => {
    await mount(GAMEOVER_HASH);

    advanceUntil('gameover');

    const entries = history();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.card).toMatchObject({
      gameId: 'breakout',
      result: 'lost',
      primaryNumber: requireEngine().state.score,
      timeLabel: '2026-12-04 08:05',
    });
    expect(entries[0]?.at).toBe(new Date(2026, 11, 4, 8, 5, 30).getTime());
  });

  it('never writes a record for a cleared level', async () => {
    const root = await mount(LEVELCLEAR_HASH);

    advanceUntil('levelclear');

    // The cleared level keeps its manual save button, but it is not terminal.
    expect(saveButtons(root)).toHaveLength(1);
    expect(history()).toHaveLength(0);

    primaryButton(root).click();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(history()).toHaveLength(0);
  });

  it('does not append on repeated terminal sync or restart', async () => {
    const root = await mount(GAMEOVER_HASH);
    advanceUntil('gameover');
    expect(history()).toHaveLength(1);
    expect(saveButtons(root)).toHaveLength(1);

    // A later clock catches a recreated settlement that content dedupe would
    // otherwise hide at the same minute.
    vi.setSystemTime(new Date(2026, 11, 4, 8, 25, 0));
    advanceUntil('gameover');
    expect(saveButtons(root)).toHaveLength(1);
    expect(history()).toHaveLength(1);

    primaryButton(root).click();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(history()).toHaveLength(1);
  });
});

describe('breakout daily check-in', () => {
  /** Fixed date whose rotation picks breakout (1970-01-01 starts at snake). */
  const DAILY_DATE = '1970-01-04';
  const DAILY_START: GameStart = {
    seed: 12345,
    config: { difficulty: 'normal' },
    daily: DAILY_DATE,
  };
  /** Valid card for a challenge round that carries no daily date. */
  const FRIEND_CARD = {
    gameId: 'breakout',
    gameTitle: '打砖块',
    result: 'won',
    primaryNumber: 100,
    secondaryNumbers: [3, 2],
    timeLabel: '2026-12-05 20:00',
    accent: '#22d3ee',
  } as const;

  it('writes one daily record that matches the finished run summary', async () => {
    expect(dailyGameId(DAILY_DATE)).toBe('breakout');
    await mount(GAMEOVER_HASH, new MemoryStore(), DAILY_START);

    advanceUntil('gameover');

    const state = requireEngine().state;
    const records = dailyHistory();
    expect(records).toHaveLength(1);
    expect(records[0]).toEqual({
      date: DAILY_DATE,
      game: 'breakout',
      card: {
        gameId: 'breakout',
        gameTitle: '打砖块',
        result: 'lost',
        primaryNumber: state.score,
        secondaryNumbers: [state.level, state.lives],
        timeLabel: '2026-12-04 08:05',
        accent: '#22d3ee',
      },
    });
    const reports = history();
    expect(reports).toHaveLength(1);
    expect(records[0]?.card).toEqual(reports[0]?.card);
  });

  it('never writes a daily record for a cleared level', async () => {
    const root = await mount(LEVELCLEAR_HASH, new MemoryStore(), DAILY_START);

    advanceUntil('levelclear');

    // A cleared level keeps its manual save button, but it is not the run's end.
    expect(saveButtons(root)).toHaveLength(1);
    expect(dailyHistory()).toHaveLength(0);
    expect(rawDailyHistory()).toBeNull();

    primaryButton(root).click();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(dailyHistory()).toHaveLength(0);
  });

  it('keeps the first daily payload when the same settlement syncs again', async () => {
    await mount(GAMEOVER_HASH, new MemoryStore(), DAILY_START);
    advanceUntil('gameover');
    const first = rawDailyHistory();
    expect(first).not.toBeNull();

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    advanceUntil('gameover');

    expect(dailyHistory()).toHaveLength(1);
    expect(rawDailyHistory()).toBe(first);
  });

  it('keeps the day record unchanged after a restart settles again', async () => {
    const root = await mount(GAMEOVER_HASH, new MemoryStore(), DAILY_START);
    advanceUntil('gameover');
    const first = rawDailyHistory();
    expect(first).not.toBeNull();
    expect(history()).toHaveLength(1);

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    primaryButton(root).click();
    expect(gameRoot(root).dataset.status).toBe('running');
    advanceUntil('gameover');

    expect(dailyHistory()).toHaveLength(1);
    expect(dailyHistory()[0]?.card.timeLabel).toBe('2026-12-04 08:05');
    expect(rawDailyHistory()).toBe(first);
    // The ordinary report history still follows its own append rule.
    expect(history()).toHaveLength(2);
  });

  it('writes no daily record without a daily date', async () => {
    await mount(GAMEOVER_HASH);
    advanceUntil('gameover');
    expect(dailyHistory()).toHaveLength(0);
    expect(rawDailyHistory()).toBeNull();

    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;

    await mount(GAMEOVER_HASH, new MemoryStore(), {
      seed: 99,
      config: { difficulty: 'normal' },
      challenge: { card: FRIEND_CARD },
    });
    advanceUntil('gameover');
    expect(dailyHistory()).toHaveLength(0);
    expect(rawDailyHistory()).toBeNull();
  });

  it('opens the same court for the same daily start mounted twice', async () => {
    await mount('#/games/breakout?debug=1', new MemoryStore(), DAILY_START);
    const first = debugState();

    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;

    await mount('#/games/breakout?debug=1', new MemoryStore(), DAILY_START);
    expect(debugState()).toEqual(first);
    // The opening is exactly what a fresh engine built from the daily seed
    // produces, matching the existing restart assertions.
    const fresh = new BreakoutEngine({
      rng: createSeededRng(DAILY_START.seed),
    });
    expect(debugState()).toEqual({ ...fresh.state, seed: DAILY_START.seed });
  });
});

describe('breakout challenge settlement', () => {
  /** A pinned debug seed so the recorded challenge seed is observable. */
  const SETTLEMENT_HASH = '#/games/breakout?debug=1&seed=99&lives=1&ball=240,740,0,50';
  /** Higher than this round's score, so the friend comparison is a loss. */
  const FRIEND_CARD = {
    gameId: 'breakout',
    gameTitle: '打砖块',
    result: 'won',
    primaryNumber: 100,
    secondaryNumbers: [3, 2],
    timeLabel: '2026-12-05 20:00',
    accent: '#22d3ee',
  } as const;

  it('adds exactly one 发起挑战 action carrying this round’s seed, config and card', async () => {
    const root = await mount(SETTLEMENT_HASH);

    advanceUntil('gameover');

    const state = requireEngine().state;
    const decoded = decodeSettlementAction(root);
    expect(decoded.gameId).toBe('breakout');
    expect(decoded.seed).toBe(99);
    expect(decoded.config).toEqual({ difficulty: 'normal' });
    expect(decoded.card).toEqual({
      gameId: 'breakout',
      gameTitle: '打砖块',
      result: 'lost',
      primaryNumber: state.score,
      secondaryNumbers: [state.level, state.lives],
      timeLabel: '2026-12-04 08:05',
      accent: '#22d3ee',
    });
    expect(
      root.querySelector('[data-testid="challenge-button"]')?.textContent,
    ).toBe('发起挑战');
  });

  it('renders no friend comparison block for an ordinary opening', async () => {
    const root = await mount(SETTLEMENT_HASH);

    advanceUntil('gameover');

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
      seed: 99,
      config: { difficulty: 'normal' },
      challenge: { card: FRIEND_CARD },
    };
    const root = await mount(SETTLEMENT_HASH, new MemoryStore(), start);

    advanceUntil('gameover');

    const decoded = decodeSettlementAction(root);
    expect(decoded.seed).toBe(start.seed);
    expect(
      root.querySelector('[data-testid="challenge-compare-view"]'),
    ).not.toBeNull();
    expect(
      root.querySelector<HTMLElement>(
        '[data-testid="challenge-compare-outcome"]',
      )?.textContent,
    ).toBe('负');
    expect(
      root.querySelector<HTMLElement>(
        '[data-testid="challenge-compare-yours-label"]',
      )?.textContent,
    ).toBe('你');
    expect(
      root.querySelector<HTMLElement>(
        '[data-testid="challenge-compare-target-label"]',
      )?.textContent,
    ).toBe('朋友');
  });

  it('keeps one challenge action when the same settlement syncs again', async () => {
    const root = await mount(SETTLEMENT_HASH);
    advanceUntil('gameover');
    const action = challengeActions(root)[0];
    const link = challengeLink(root);
    expect(link).toBeTruthy();

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    advanceUntil('gameover');

    expect(challengeActions(root)).toHaveLength(1);
    expect(challengeActions(root)[0]).toBe(action);
    expect(challengeLink(root)).toBe(link);
  });

  it('drops the challenge action when the cleared level advances', async () => {
    const root = await mount(LEVELCLEAR_HASH);

    advanceUntil('levelclear');
    expect(challengeActions(root)).toHaveLength(1);
    expect(decodeSettlementAction(root).card.result).toBe('won');
    const action = challengeActions(root)[0];

    primaryButton(root).click();

    expect(gameRoot(root).dataset.status).toBe('running');
    expect(challengeActions(root)).toHaveLength(0);
    expect(action?.isConnected).toBe(false);
  });

  it('replaces the challenge action on restart with the new settlement’s link', async () => {
    const root = await mount(SETTLEMENT_HASH);
    advanceUntil('gameover');
    const firstAction = challengeActions(root)[0];
    const firstLink = challengeLink(root);
    expect(firstLink).toBeTruthy();

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    primaryButton(root).click();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(challengeActions(root)).toHaveLength(0);

    advanceUntil('gameover');

    expect(challengeActions(root)).toHaveLength(1);
    expect(firstAction?.isConnected).toBe(false);
    expect(decodeSettlementAction(root).card.timeLabel).toBe('2026-12-04 09:30');
    expect(challengeLink(root)).not.toBe(firstLink);
  });
});

describe('breakout restart seed', () => {
  /** Mount seed pinned through the debug seam. */
  const START_SEED = 99;
  /**
   * Seed the mocked `Math.random()` makes the first restart draw.
   *
   * The value is part of the tests' falsifiability: a restart must serve from
   * the new seed, so it must differ from what the buggy "keep the old RNG"
   * restart would serve. The mount `start()` consumes seed 99's first draw
   * (0.2605, toward -1); continuing that stream on restart uses draw 2
   * (0.8048, toward +1), while seed 100's first draw (0.2044) serves toward
   * -1. With equal directions the state comparison below would pass even when
   * the engine kept the old RNG.
   */
  const RESTART_SEED = 100;

  /**
   * `Math.random()` value that makes the view's next `nextSeed()` draw return
   * `seed`: the view hashes `Date.now() ^ floor(Math.random() * 0xffffffff)`
   * under the fake clock, so solve that expression for the random draw.
   */
  function randomForSeed(seed: number): number {
    return (((Date.now() ^ seed) >>> 0) + 0.5) / 0xffffffff;
  }

  function restartButton(root: HTMLElement): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>(
      '[data-testid="restart-button"]',
    );
    if (!button) {
      throw new Error('Expected the restart button');
    }
    return button;
  }

  it('links the restarted round with its own seed after a settlement', async () => {
    // The injected ball falls past the paddle, so the round settles quickly.
    const root = await mount(
      `#/games/breakout?debug=1&seed=${START_SEED}&lives=1&ball=240,700,0,600`,
    );
    expect(debugState().seed).toBe(START_SEED);

    advanceUntil('gameover');
    expect(decodeSettlementAction(root).seed).toBe(START_SEED);

    vi.spyOn(Math, 'random').mockReturnValue(randomForSeed(RESTART_SEED));
    restartButton(root).click();

    expect(debugState().seed).toBe(RESTART_SEED);
    expect(debugState().seed).not.toBe(START_SEED);
    // A restart drops the previous settlement before the new round runs.
    expect(challengeActions(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);

    advanceUntil('gameover');

    expect(challengeActions(root)).toHaveLength(1);
    expect(decodeSettlementAction(root).seed).toBe(RESTART_SEED);
    expect(decodeSettlementAction(root).seed).not.toBe(START_SEED);
  });

  it('serves the restarted round from the new seed like a fresh engine', async () => {
    const root = await mount(`#/games/breakout?debug=1&seed=${START_SEED}`);
    primaryButton(root).click();
    expect(gameRoot(root).dataset.status).toBe('running');

    vi.spyOn(Math, 'random').mockReturnValue(randomForSeed(RESTART_SEED));
    restartButton(root).click();

    expect(gameRoot(root).dataset.status).toBe('running');
    // Without an injected debug ball the restart lets `start()` serve, so the
    // first observable state is the serve direction drawn from the new seed.
    // A fresh engine built from that seed must open the same serve.
    const fresh = new BreakoutEngine({ rng: createSeededRng(RESTART_SEED) });
    expect(fresh.start()).toBe(true);
    expect(debugState()).toEqual({ ...fresh.state, seed: RESTART_SEED });
    // Pin the direction the new seed draws: seed 100 serves toward -1, while a
    // restart that kept the seed-99 RNG would continue with draw 2 (toward +1).
    // Without this seed choice both implementations would agree here.
    expect(Math.sign(debugState().ball.vx)).toBe(-1);
  });

  it('draws a new seed when a challenge round is naturally restarted', async () => {
    const card = {
      gameId: 'breakout',
      gameTitle: '打砖块',
      result: 'won',
      primaryNumber: 100,
      secondaryNumbers: [3, 2],
      timeLabel: '2026-12-05 20:00',
      accent: '#22d3ee',
    } as const;
    const start: GameStart = {
      seed: START_SEED,
      config: { difficulty: 'normal' },
      challenge: { card },
    };
    const root = await mount(
      '#/games/breakout?debug=1&lives=1&ball=240,700,0,600',
      new MemoryStore(),
      start,
    );

    advanceUntil('gameover');
    expect(decodeSettlementAction(root).seed).toBe(start.seed);

    vi.spyOn(Math, 'random').mockReturnValue(randomForSeed(RESTART_SEED));
    restartButton(root).click();

    expect(debugState().seed).toBe(RESTART_SEED);
    expect(debugState().seed).not.toBe(start.seed);

    advanceUntil('gameover');
    expect(decodeSettlementAction(root).seed).toBe(RESTART_SEED);
  });

  it('draws a distinct seed on every restart', async () => {
    const root = await mount(
      `#/games/breakout?debug=1&seed=${START_SEED}&lives=1&ball=240,700,0,600`,
    );
    const seeds = [debugState().seed];
    const targets = [RESTART_SEED, 42, 777];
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

  it('links a cleared level with the current round seed', async () => {
    const root = await mount(
      `#/games/breakout?debug=1&seed=${START_SEED}&bricks=0,0&ball=44,130,0,-600`,
    );
    advanceUntil('levelclear');
    expect(decodeSettlementAction(root).seed).toBe(START_SEED);

    vi.spyOn(Math, 'random').mockReturnValue(randomForSeed(RESTART_SEED));
    restartButton(root).click();

    expect(debugState().seed).toBe(RESTART_SEED);
    expect(challengeActions(root)).toHaveLength(0);

    advanceUntil('levelclear');
    expect(decodeSettlementAction(root).seed).toBe(RESTART_SEED);
  });
});

describe('breakout Canvas 2D runtime wiring', () => {
  function lastRuntime(): FakeCanvas2DRuntime {
    const runtime = runtimeState.runtimes.at(-1);
    if (!runtime) {
      throw new Error('Expected createCanvas2D to be called');
    }
    return runtime;
  }

  function lastConfig(): FakeCanvas2DConfig {
    const config = runtimeState.configs.at(-1);
    if (!config) {
      throw new Error('Expected createCanvas2D to receive a config');
    }
    return config;
  }

  it('wires scene primary action and restart callbacks to the view actions', async () => {
    const startSeed = 99;
    const restartSeed = 100;
    const root = await mount(`#/games/breakout?debug=1&seed=${startSeed}`);
    expect(gameRoot(root).dataset.status).toBe('ready');
    expect(debugState().seed).toBe(startSeed);

    sceneState.callbacks?.onPrimaryAction?.();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(requireEngine().currentStatus).toBe('running');

    const restartNow = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(restartNow);
    const random = vi.spyOn(Math, 'random').mockReturnValue(
      (((restartNow ^ restartSeed) >>> 0) + 0.5) / 0xffffffff,
    );
    sceneState.callbacks?.onRestart?.();
    random.mockRestore();
    now.mockRestore();
    expect(debugState().seed).toBe(restartSeed);
    expect(debugState().score).toBe(0);
    expect(gameRoot(root).dataset.status).toBe('running');
  });

  it('releases an active drag pointer only when the round leaves running', async () => {
    const root = await mount(GAMEOVER_HASH);
    expect(gameRoot(root).dataset.status).toBe('running');
    // The mount sync ran while running, so it must not have dropped the drag.
    expect(sceneState.releasePointers).toBe(0);

    advanceUntil('gameover');
    expect(gameRoot(root).dataset.status).toBe('gameover');
    expect(sceneState.releasePointers).toBe(1);

    primaryButton(root).click();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(sceneState.releasePointers).toBe(1);

    const engine = requireEngine();
    expect(engine.currentStatus).toBe('running');
    sceneState.callbacks?.onStep(engine.update(1000 / 120));
    expect(sceneState.releasePointers).toBe(1);
  });

  it('forwards every runtime callback to the scene', async () => {
    const root = await mount('#/games/breakout?debug=1');
    const config = lastConfig();
    const runtime = lastRuntime();
    expect(sceneState.attached).toBe(runtime);
    expect(sceneState.calls).toContain('attach');
    expect(sceneState.calls).toContain('notifyReady');
    expect(gameRoot(root).querySelector('canvas')).toBeNull();

    config.onUpdate?.(123, 16);
    config.onResize?.({ width: 320, height: 480 });
    config.onKeyDown?.(new KeyboardEvent('keydown', { code: 'ArrowLeft' }));
    config.onKeyUp?.(new KeyboardEvent('keyup', { code: 'ArrowLeft' }));
    const down = new PointerEvent('pointerdown', { pointerId: 4 });
    const move = new PointerEvent('pointermove', { pointerId: 4 });
    const up = new PointerEvent('pointerup', { pointerId: 4 });
    const leave = new PointerEvent('pointerleave', { pointerId: 4 });
    config.onPointerDown?.({ x: 120, y: 200 }, down);
    config.onPointerMove?.({ x: 130, y: 210 }, move);
    config.onPointerUp?.({ x: 140, y: 220 }, up);
    config.onPointerLeave?.({ x: 150, y: 230 }, leave);

    expect(sceneState.calls).toEqual(
      expect.arrayContaining([
        'update:123:16',
        'resize:320x480',
        'keydown:ArrowLeft',
        'keyup:ArrowLeft',
        'pointerdown:120,200:4',
        'pointermove:130,210:4',
        'pointerup:140,220:4',
        'pointerleave:150,230:4',
      ]),
    );
  });

  it('pauses on blur and page hide, resumes on focus and show, and clears held input', async () => {
    await mount('#/games/breakout?debug=1');
    const runtime = lastRuntime();
    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hidden = false;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });

    try {
      window.dispatchEvent(new Event('blur'));
      expect(runtime.pause).toHaveBeenCalledTimes(1);
      expect(sceneState.releaseInputs).toBe(1);

      window.dispatchEvent(new Event('focus'));
      expect(runtime.resume).toHaveBeenCalledTimes(1);

      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(runtime.pause).toHaveBeenCalledTimes(2);
      expect(sceneState.releaseInputs).toBe(2);

      window.dispatchEvent(new Event('blur'));
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      // Still blurred: showing the page must not resume the loop.
      expect(runtime.resume).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new Event('focus'));
      expect(runtime.resume).toHaveBeenCalledTimes(2);
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        Reflect.deleteProperty(document, 'hidden');
      }
    }
  });

  it('requests fixed steps, sets the capture marker and never wakes after debug steps', async () => {
    const root = await mount('#/games/breakout?debug=1&steps=5');
    const runtime = lastRuntime();
    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hidden = false;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });

    try {
      primaryButton(root).click();
      expect(sceneState.fixedSteps).toEqual([5]);
      expect(gameRoot(root).dataset.status).toBe('running');

      sceneState.callbacks?.onFixedSteps?.(5);
      expect(gameRoot(root).dataset.debugSteps).toBe('5');

      window.dispatchEvent(new Event('blur'));
      expect(runtime.pause).toHaveBeenCalledTimes(1);
      window.dispatchEvent(new Event('focus'));
      expect(runtime.resume).not.toHaveBeenCalled();

      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(runtime.resume).not.toHaveBeenCalled();
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        Reflect.deleteProperty(document, 'hidden');
      }
    }
  });

  it('destroys the scene, runtime and listeners and clears the debug seam', async () => {
    const root = await mount('#/games/breakout?debug=1');
    const runtime = lastRuntime();
    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hidden = false;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });

    try {
      mounted?.handle.destroy();
      expect(sceneState.destroys).toBe(1);
      expect(runtime.destroy).toHaveBeenCalledTimes(1);
      expect(
        (window as unknown as { __playground?: unknown }).__playground,
      ).toBeUndefined();

      const pauses = runtime.pause.mock.calls.length;
      const resumes = runtime.resume.mock.calls.length;
      const releases = sceneState.releaseInputs;
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(runtime.pause).toHaveBeenCalledTimes(pauses);
      expect(runtime.resume).toHaveBeenCalledTimes(resumes);
      expect(sceneState.releaseInputs).toBe(releases);

      mounted?.handle.destroy();
      expect(sceneState.destroys).toBe(1);
      expect(runtime.destroy).toHaveBeenCalledTimes(1);
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        Reflect.deleteProperty(document, 'hidden');
      }
    }
    expect(root.querySelector('[data-testid="breakout-game"]')).not.toBeNull();
  });
});

describe('breakout difficulty selector', () => {
  const DIFFICULTY_KEY = 'playground:v1:breakout.difficulty';
  const TIERS = [
    { tier: 'easy', lives: 5, paddleWidth: 128, ballSpeed: 280 },
    { tier: 'normal', lives: 3, paddleWidth: 96, ballSpeed: 320 },
    { tier: 'hard', lives: 2, paddleWidth: 72, ballSpeed: 380 },
  ] as const;

  function difficultyButtons(root: HTMLElement): HTMLButtonElement[] {
    return Array.from(
      root.querySelectorAll<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty]',
      ),
    );
  }

  function difficultyButton(
    root: HTMLElement,
    tier: 'easy' | 'normal' | 'hard',
  ): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>(
      `[data-testid="difficulty-selector"] [data-difficulty="${tier}"]`,
    );
    if (!button) {
      throw new Error(`Expected the ${tier} difficulty button`);
    }
    return button;
  }

  function pressedDifficulty(root: HTMLElement): string[] {
    return difficultyButtons(root)
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.dataset.difficulty ?? '');
  }

  async function remount(
    hash: string,
    store: MemoryStore,
    start?: GameStart,
  ): Promise<HTMLElement> {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
    return mount(hash, store, start);
  }

  it('renders three labelled buttons with a single pressed tier and normal pacing', async () => {
    const root = await mount('#/games/breakout?debug=1&seed=99');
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
      expect(item.classList.contains('button')).toBe(true);
      expect(item.classList.contains('button--ghost')).toBe(true);
      expect(item.classList.contains('breakout-difficulty__button')).toBe(true);
      expect(item.dataset.testid).toBe(`difficulty-${item.dataset.difficulty}`);
    }
    expect(pressedDifficulty(root)).toEqual(['normal']);

    const state = requireEngine().state;
    expect(state).toMatchObject({ lives: 3, ballSpeed: 320, status: 'ready' });
    expect(state.paddle.width).toBe(96);
    expect(state).toEqual(new BreakoutEngine({ rng: createSeededRng(99) }).state);
  });

  it('applies each tier initial lives, paddle width and ball speed', async () => {
    for (const expected of TIERS) {
      const store = new MemoryStore();
      store.setItem(DIFFICULTY_KEY, expected.tier);
      const root = await remount('#/games/breakout?debug=1&seed=99', store);

      expect(pressedDifficulty(root)).toEqual([expected.tier]);
      const state = requireEngine().state;
      expect(state.lives).toBe(expected.lives);
      expect(state.paddle.width).toBe(expected.paddleWidth);
      expect(state.ballSpeed).toBe(expected.ballSpeed);
      expect(root.querySelector('[data-testid="lives"]')?.textContent).toBe(
        String(expected.lives),
      );
      expect(root.querySelector('[data-testid="speed"]')?.textContent).toBe(
        String(expected.ballSpeed),
      );
    }
  });

  it('keeps the debug speed override and clamps it to the active tier cap', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    const easyRoot = await mount(
      '#/games/breakout?debug=1&seed=99&speed=650',
      store,
    );

    expect(pressedDifficulty(easyRoot)).toEqual(['easy']);
    expect(requireEngine().state).toMatchObject({
      lives: 5,
      ballSpeed: 600,
      status: 'ready',
    });
    expect(
      easyRoot.querySelector('[data-testid="speed"]')?.textContent,
    ).toBe('600');

    store.setItem(DIFFICULTY_KEY, 'hard');
    const hardRoot = await remount(
      '#/games/breakout?debug=1&seed=99&speed=650',
      store,
    );

    expect(pressedDifficulty(hardRoot)).toEqual(['hard']);
    expect(requireEngine().state).toMatchObject({
      lives: 2,
      ballSpeed: 650,
      status: 'ready',
    });
    expect(
      hardRoot.querySelector('[data-testid="speed"]')?.textContent,
    ).toBe('650');
  });

  it('activates the selector with the keyboard and resets to a ready round', async () => {
    const store = new MemoryStore();
    const root = await mount('#/games/breakout', store);
    const hard = difficultyButton(root, 'hard');
    hard.focus();
    expect(document.activeElement).toBe(hard);
    hard.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
      }),
    );

    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
    const hardState = requireEngine().state;
    expect(hardState).toMatchObject({
      status: 'ready',
      score: 0,
      level: 1,
      lives: 2,
      ballSpeed: 380,
    });
    expect(hardState.paddle.width).toBe(72);
    expect(root.querySelector('[data-testid="lives"]')?.textContent).toBe('2');
    expect(root.querySelector('[data-testid="speed"]')?.textContent).toBe('380');

    const easy = difficultyButton(root, 'easy');
    easy.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        bubbles: true,
      }),
    );
    expect(pressedDifficulty(root)).toEqual(['easy']);
    const easyState = requireEngine().state;
    expect(easyState).toMatchObject({ status: 'ready', lives: 5, ballSpeed: 280 });
    expect(easyState.paddle.width).toBe(128);
  });

  it('restarts an in-progress ordinary round at the new tier ready state', async () => {
    const root = await mount('#/games/breakout');
    primaryButton(root).click();
    expect(gameRoot(root).dataset.status).toBe('running');

    difficultyButton(root, 'easy').click();

    expect(pressedDifficulty(root)).toEqual(['easy']);
    expect(gameRoot(root).dataset.status).toBe('ready');
    expect(overlayTitle(root)).toBe('击碎整面砖墙');
    expect(requireEngine().state).toMatchObject({
      status: 'ready',
      score: 0,
      level: 1,
      lives: 5,
      ballSpeed: 280,
    });
    expect(requireEngine().state.paddle.width).toBe(128);
  });

  it('resets score and level when clicking another tier in a settled round', async () => {
    const root = await mount(
      '#/games/breakout?debug=1&seed=99&bricks=0,0&ball=44,130,0,-600',
    );
    advanceUntil('levelclear');
    expect(requireEngine().state.score).toBeGreaterThan(0);
    expect(challengeActions(root)).toHaveLength(1);
    expect(saveButtons(root)).toHaveLength(1);

    difficultyButton(root, 'hard').click();

    expect(pressedDifficulty(root)).toEqual(['hard']);
    const state = requireEngine().state;
    expect(state).toMatchObject({
      score: 0,
      level: 1,
      lives: 2,
      ballSpeed: 380,
      status: 'running',
    });
    expect(state.paddle.width).toBe(72);
    expect(root.querySelector('[data-testid="score"]')?.textContent).toBe('0');
    expect(challengeActions(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);
  });

  it('persists an ordinary selection across remounts and falls back for invalid values', async () => {
    const store = new MemoryStore();
    let root = await mount('#/games/breakout?debug=1&seed=99', store);
    difficultyButton(root, 'hard').click();
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');

    root = await remount('#/games/breakout?debug=1&seed=99', store);
    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(requireEngine().state).toMatchObject({ lives: 2, ballSpeed: 380 });
    expect(requireEngine().state.paddle.width).toBe(72);

    store.setItem(DIFFICULTY_KEY, 'insane');
    root = await remount('#/games/breakout?debug=1&seed=99', store);
    expect(pressedDifficulty(root)).toEqual(['normal']);
    expect(requireEngine().state).toMatchObject({ lives: 3, ballSpeed: 320 });
    expect(requireEngine().state.paddle.width).toBe(96);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('insane');
  });

  it('encodes the current tier in a settled challenge link', async () => {
    const root = await mount(
      '#/games/breakout?debug=1&seed=99&bricks=0,0&ball=44,130,0,-600',
    );
    difficultyButton(root, 'hard').click();
    advanceUntil('levelclear');
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'hard' });

    difficultyButton(root, 'easy').click();
    advanceUntil('levelclear');
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'easy' });
  });

  it('honours start.config over local preference, writes an explicit switch and keeps the tier on restart', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    const start: GameStart = { seed: 7, config: { difficulty: 'hard' } };
    const root = await mount(
      '#/games/breakout?debug=1&seed=99&bricks=0,0&ball=44,130,0,-600',
      store,
      start,
    );

    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(requireEngine().state).toMatchObject({ lives: 2, ballSpeed: 380 });
    expect(requireEngine().state.paddle.width).toBe(72);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');

    advanceUntil('levelclear');
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'hard' });
    expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');

    root.querySelector<HTMLButtonElement>('[data-testid="restart-button"]')?.click();
    expect(pressedDifficulty(root)).toEqual(['hard']);
    expect(requireEngine().state).toMatchObject({ lives: 2, ballSpeed: 380 });
    expect(requireEngine().state.paddle.width).toBe(72);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');

    difficultyButton(root, 'easy').click();
    expect(pressedDifficulty(root)).toEqual(['easy']);
    expect(requireEngine().state).toMatchObject({ lives: 5, ballSpeed: 280 });
    expect(requireEngine().state.paddle.width).toBe(128);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');

    advanceUntil('levelclear');
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'easy' });
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
  });

  it('does not write or overwrite local preference when a daily start is entered or finished', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'hard');
    const dailyStart: GameStart = {
      seed: 7,
      config: { difficulty: 'normal' },
      daily: '1970-01-04',
    };
    const root = await mount('#/games/breakout?debug=1', store, dailyStart);

    expect(pressedDifficulty(root)).toEqual(['normal']);
    expect(requireEngine().state).toMatchObject({ lives: 3, ballSpeed: 320 });
    expect(requireEngine().state.paddle.width).toBe(96);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');

    // Finish the same daily start from a deterministic debug ball; the debug
    // lives override only shortens the run and leaves the tier untouched.
    const finished = await remount(GAMEOVER_HASH, store, dailyStart);
    primaryButton(finished).click();
    advanceUntil('gameover');
    expect(decodeSettlementAction(finished).config).toEqual({
      difficulty: 'normal',
    });
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
  });
});

describe('breakout per-difficulty best score', () => {
  const STORAGE_PREFIX = 'playground:v1:';
  const DIFFICULTY_KEY = `${STORAGE_PREFIX}breakout.difficulty`;
  const bestKey = (tier: 'easy' | 'normal' | 'hard'): string =>
    `${STORAGE_PREFIX}breakout.best.${tier}`;
  /**
   * Two bricks: the ball at x=44 hits the col-0 brick first, which leaves the
   * col-1 brick in play so the round keeps running with score 10.
   */
  const LIVE_HASH =
    '#/games/breakout?debug=1&seed=99&bricks=0,0;0,1&ball=44,130,0,-600';
  /** Same two bricks, but one life so the run settles after scoring 10. */
  const LIVE_LIVES_ONE_HASH =
    '#/games/breakout?debug=1&seed=99&lives=1&bricks=0,0;0,1&ball=44,130,0,-600';
  const CROSS_LEVEL_HASH =
    '#/games/breakout?debug=1&seed=99&lives=9&bricks=0,0&ball=44,130,0,-600';

  class TrackingStore extends MemoryStore {
    readonly writes: Array<{ key: string; value: string }> = [];

    override setItem(key: string, value: string): void {
      this.writes.push({ key, value });
      super.setItem(key, value);
    }

    /** Simulate another tab changing storage without logging a view write. */
    prime(key: string, value: string): void {
      super.setItem(key, value);
    }
  }

  function bestText(root: HTMLElement): string {
    return root.querySelector<HTMLElement>('[data-testid="best"]')?.textContent ?? '';
  }

  function tierButton(
    root: HTMLElement,
    tier: 'easy' | 'normal' | 'hard',
  ): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>(
      `[data-testid="difficulty-selector"] [data-difficulty="${tier}"]`,
    );
    if (!button) {
      throw new Error(`Expected the ${tier} difficulty button`);
    }
    return button;
  }

  async function remount(
    hash: string,
    store: MemoryStore,
    start?: GameStart,
  ): Promise<HTMLElement> {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
    return mount(hash, store, start);
  }

  function advanceUntilScoreAtLeast(target: number): void {
    const engine = requireEngine();
    for (let step = 0; step < 2_000; step += 1) {
      if (engine.state.score >= target) {
        return;
      }
      const result = engine.update(1000 / 120);
      sceneState.callbacks?.onStep(result);
    }
    throw new Error(`Breakout did not reach a score of ${target}`);
  }

  function bestWriteKeys(store: TrackingStore): string[] {
    return store.writes
      .map((write) => write.key)
      .filter((key) => key.includes('.best'));
  }

  it('renders the 最高分 stat beside score, lives and level and starts every tier at zero', async () => {
    const store = new TrackingStore();
    // Breakout has no legacy single-score key: an old-style key must be ignored
    // and left untouched.
    const legacyKey = `${STORAGE_PREFIX}breakout.best`;
    store.setItem(legacyKey, '999');
    store.writes.length = 0;
    const root = await mount('#/games/breakout?debug=1&seed=99', store);

    const best = root.querySelector<HTMLElement>('[data-testid="best"]');
    expect(best).not.toBeNull();
    expect(best?.textContent).toBe('0');
    expect(best?.textContent).toMatch(/^\d+$/);
    expect(best?.closest('.breakout-stat')?.querySelector('dt')?.textContent).toBe(
      '最高分',
    );
    const hud = best?.closest('.breakout-hud');
    expect(hud).not.toBeNull();
    for (const id of ['score', 'lives', 'level', 'best']) {
      expect(hud?.querySelector(`[data-testid="${id}"]`)).not.toBeNull();
    }

    for (const tier of ['easy', 'normal', 'hard'] as const) {
      tierButton(root, tier).click();
      expect(bestText(root)).toBe('0');
      expect(store.getItem(bestKey(tier))).toBeNull();
    }
    expect(store.getItem(legacyKey)).toBe('999');
    expect(bestWriteKeys(store)).toEqual([]);
  });

  it('reads each tier record independently and shows it immediately on an explicit switch', async () => {
    const store = new TrackingStore();
    store.setItem(bestKey('easy'), '120');
    store.setItem(bestKey('normal'), '45');
    store.setItem(bestKey('hard'), '90');
    store.writes.length = 0;

    let root = await mount('#/games/breakout?debug=1&seed=99', store);
    // Ordinary entry reads the local preference tier (normal by default).
    expect(bestText(root)).toBe('45');
    expect(store.getItem(DIFFICULTY_KEY)).toBeNull();

    tierButton(root, 'hard').click();
    expect(bestText(root)).toBe('90');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');

    tierButton(root, 'easy').click();
    expect(bestText(root)).toBe('120');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');

    // A refresh reads the remembered tier again without rewriting any record.
    root = await remount('#/games/breakout?debug=1&seed=99', store);
    expect(bestText(root)).toBe('120');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
    expect(store.getItem(bestKey('easy'))).toBe('120');
    expect(store.getItem(bestKey('normal'))).toBe('45');
    expect(store.getItem(bestKey('hard'))).toBe('90');
    expect(bestWriteKeys(store)).toEqual([]);
  });

  it('records the current tier live while playing and keeps it across refresh and restart', async () => {
    const store = new TrackingStore();
    store.setItem(bestKey('easy'), '120');
    store.setItem(bestKey('normal'), '5');
    store.setItem(bestKey('hard'), '90');
    store.writes.length = 0;

    let root = await mount(LIVE_HASH, store);
    expect(bestText(root)).toBe('5');
    expect(requireEngine().currentStatus).toBe('running');

    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(requireEngine().state.score).toBe(10);
    expect(requireEngine().currentStatus).toBe('running');
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(store.getItem(bestKey('easy'))).toBe('120');
    expect(store.getItem(bestKey('hard'))).toBe('90');
    expect(bestWriteKeys(store)).toEqual([bestKey('normal')]);

    // A refresh keeps the record for the same tier. Discard the debug round's
    // resume snapshot so this test keeps exercising a fresh auto-running debug
    // opening instead of the ready-screen resume flow.
    store.removeItem('playground:v1:breakout.run');
    root = await remount(LIVE_HASH, store);
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');

    // Matching the record is not strictly greater, so it is not rewritten.
    advanceUntilScoreAtLeast(10);
    expect(requireEngine().state.score).toBe(10);
    expect(bestText(root)).toBe('10');
    expect(bestWriteKeys(store)).toEqual([bestKey('normal')]);

    // A restart keeps the record and does not rewrite an equal score.
    root.querySelector<HTMLButtonElement>('[data-testid="restart-button"]')?.click();
    expect(requireEngine().state.score).toBe(0);
    expect(bestText(root)).toBe('10');
    advanceUntilScoreAtLeast(10);
    expect(requireEngine().state.score).toBe(10);
    await flushBestScoreWrites();
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(bestWriteKeys(store)).toEqual([bestKey('normal')]);
    expect(store.getItem(bestKey('easy'))).toBe('120');
    expect(store.getItem(bestKey('hard'))).toBe('90');
  });

  it('keeps a cross-level accumulated score on the same tier record', async () => {
    const store = new TrackingStore();
    store.setItem(bestKey('easy'), '100');
    store.setItem(bestKey('normal'), '5');
    store.setItem(bestKey('hard'), '100');
    store.writes.length = 0;

    const root = await mount(CROSS_LEVEL_HASH, store);
    advanceUntil('levelclear');
    await flushBestScoreWrites();
    const firstScore = requireEngine().state.score;
    expect(firstScore).toBe(10);
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');

    primaryButton(root).click();
    expect(requireEngine().state.level).toBe(2);
    expect(requireEngine().state.score).toBe(10);
    advanceUntilScoreAtLeast(firstScore + 1);
    await flushBestScoreWrites();
    const secondScore = requireEngine().state.score;
    expect(secondScore).toBeGreaterThan(firstScore);
    expect(requireEngine().state.level).toBe(2);
    expect(bestText(root)).toBe(String(secondScore));
    expect(store.getItem(bestKey('normal'))).toBe(String(secondScore));
    expect(store.getItem(bestKey('easy'))).toBe('100');
    expect(store.getItem(bestKey('hard'))).toBe('100');
    expect(new Set(bestWriteKeys(store))).toEqual(new Set([bestKey('normal')]));
  });

  it('reports a new record at settlement when this run strictly raises the stored record', async () => {
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;

    const root = await mount(LIVE_LIVES_ONE_HASH, store);
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');

    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.textContent,
    ).toBe('这局刷新了你的最高分。');
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');
  });

  it('drops a new-record settlement when another tab raises the stored record after this run wrote its own best', async () => {
    const store = new TrackingStore();
    store.setItem(bestKey('easy'), '120');
    store.setItem(bestKey('normal'), '5');
    store.setItem(bestKey('hard'), '90');
    store.writes.length = 0;

    const root = await mount(LIVE_LIVES_ONE_HASH, store);
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(requireEngine().currentStatus).toBe('running');
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');

    // Another tab raises this tier's record after this run already wrote 10.
    store.prime(bestKey('normal'), '100');
    store.writes.length = 0;

    advanceUntil('gameover');
    expect(bestText(root)).toBe('100');
    expect(overlayTitle(root)).toBe('生命用完了');
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.textContent,
    ).toBe('按 R 或点击按钮，再来一局。');
    expect(store.getItem(bestKey('normal'))).toBe('100');
    expect(bestWriteKeys(store)).toEqual([]);
    expect(store.getItem(bestKey('easy'))).toBe('120');
    expect(store.getItem(bestKey('hard'))).toBe('90');
  });

  it('follows a higher stored record when another tab raises it after the write is verified', async () => {
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;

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
      if (key === bestKey('normal')) {
        wroteBest = true;
      }
    });
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (wroteBest && key === bestKey('normal')) {
        readsAfterWrite += 1;
        if (readsAfterWrite === 2) {
          store.prime(key, '100');
        }
      }
      return originalGetItem(key);
    });

    const root = await mount(LIVE_LIVES_ONE_HASH, store);
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(requireEngine().currentStatus).toBe('running');
    expect(wroteBest).toBe(true);
    expect(readsAfterWrite).toBeGreaterThanOrEqual(2);
    expect(bestWriteKeys(store)).toContain(bestKey('normal'));
    expect(store.getItem(bestKey('normal'))).toBe('100');
    expect(bestText(root)).toBe('100');

    store.writes.length = 0;
    advanceUntil('gameover');
    expect(bestText(root)).toBe('100');
    expect(overlayTitle(root)).toBe('生命用完了');
    expect(bestWriteKeys(store)).toEqual([]);
    expect(store.getItem(bestKey('normal'))).toBe('100');
  });

  it('does not report a new record when another tab ties a score whose write failed', async () => {
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;
    const originalSetItem = store.setItem.bind(store);
    const setItem = vi
      .spyOn(store, 'setItem')
      .mockImplementation((key, value) => {
        if (key === bestKey('normal')) {
          throw new Error('quota');
        }
        originalSetItem(key, value);
      });

    const root = await mount(LIVE_LIVES_ONE_HASH, store);
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    // The failed write still counts in memory; the stored record stays at 5.
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('5');

    setItem.mockRestore();
    // Storage is readable again and another tab has raised the record to this
    // run's score, so the in-memory best is now only a tie.
    store.prime(bestKey('normal'), '10');
    store.writes.length = 0;

    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('生命用完了');
    expect(bestText(root)).toBe('10');
    expect(bestWriteKeys(store)).toEqual([]);
    expect(store.getItem(bestKey('normal'))).toBe('10');
  });

  it('reports a new record after switching to a tier whose record is below the new score even when the previous tier was higher', async () => {
    const store = new TrackingStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(bestKey('easy'), '500');
    store.setItem(bestKey('hard'), '5');
    store.writes.length = 0;

    const root = await mount(LIVE_LIVES_ONE_HASH, store);
    expect(bestText(root)).toBe('500');

    // Switching tiers moves the run baseline from easy's 500 to hard's 5.
    tierButton(root, 'hard').click();
    expect(bestText(root)).toBe('5');
    expect(requireEngine().state.score).toBe(0);

    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('hard'))).toBe('10');
    expect(store.getItem(bestKey('easy'))).toBe('500');

    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.textContent,
    ).toBe('这局刷新了你的最高分。');
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('hard'))).toBe('10');
    expect(store.getItem(bestKey('easy'))).toBe('500');
  });

  it('does not report a new record after restarting from a run whose failed write left an in-memory best', async () => {
    const store = new TrackingStore();
    // A zero stored record means the restart sync at score 0 cannot clear the
    // stale flag on its own, so only the restart reset keeps the next
    // settlement from claiming the inherited in-memory best as a new record.
    store.setItem(bestKey('normal'), '0');
    store.writes.length = 0;
    const originalSetItem = store.setItem.bind(store);
    const setItem = vi
      .spyOn(store, 'setItem')
      .mockImplementation((key, value) => {
        if (key === bestKey('normal')) {
          throw new Error('quota');
        }
        originalSetItem(key, value);
      });

    const root = await mount(LIVE_LIVES_ONE_HASH, store);
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('0');

    setItem.mockRestore();
    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('新纪录！');

    // The failed write left an in-memory best of 10 while storage stayed at 0.
    // Restarting must start the new run from the in-memory best instead of
    // carrying the previous run's new-record flag into the next settlement.
    root.querySelector<HTMLButtonElement>('[data-testid="restart-button"]')?.click();
    expect(requireEngine().state.score).toBe(0);
    expect(bestText(root)).toBe('10');

    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(requireEngine().state.score).toBe(10);
    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('生命用完了');
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.textContent,
    ).toBe('按 R 或点击按钮，再来一局。');
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('0');
  });

  it('does not report a new record after a normal ready-state restart from a failed-write run', async () => {
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '0');
    store.writes.length = 0;
    const originalSetItem = store.setItem.bind(store);
    const setItem = vi
      .spyOn(store, 'setItem')
      .mockImplementation((key, value) => {
        if (key === bestKey('normal')) {
          throw new Error('quota');
        }
        originalSetItem(key, value);
      });

    // No injected ball: the engine serves from the paddle and a restart resets
    // to the ready state, so the restart reset happens in startRun().
    const root = await mount(
      '#/games/breakout?debug=1&seed=99&lives=1&bricks=0,0;5,0',
      store,
    );
    primaryButton(root).click();
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('0');

    setItem.mockRestore();
    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('新纪录！');

    const restartSeed = 99;
    const restartNow = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(restartNow);
    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValue((((restartNow ^ restartSeed) >>> 0) + 0.5) / 0xffffffff);
    root.querySelector<HTMLButtonElement>('[data-testid="restart-button"]')?.click();
    random.mockRestore();
    now.mockRestore();

    expect(requireEngine().state.score).toBe(0);
    expect(bestText(root)).toBe('10');

    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(requireEngine().state.score).toBe(10);
    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('生命用完了');
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('0');
  });

  it('does not report a new record when another tab ties the score between the pre-read and the write', async () => {
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;

    // At score 10, sync's pre-read sees 5, then the second tier-key read inside
    // recordBestScore observes a foreign write of exactly 10, so recordBestScore
    // returns false without writing and the post-write re-read also sees 10.
    const originalGetItem = store.getItem.bind(store);
    let scoreTenReads = 0;
    const getItem = vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (
        key === bestKey('normal') &&
        sceneState.engine?.state.score === 10
      ) {
        scoreTenReads += 1;
        if (scoreTenReads === 2) {
          store.prime(key, '10');
        }
      }
      return originalGetItem(key);
    });

    const root = await mount(LIVE_LIVES_ONE_HASH, store);
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(requireEngine().currentStatus).toBe('running');
    expect(scoreTenReads).toBeGreaterThanOrEqual(3);
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(bestWriteKeys(store)).toEqual([]);
    getItem.mockRestore();

    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('生命用完了');
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.textContent,
    ).toBe('按 R 或点击按钮，再来一局。');
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(bestWriteKeys(store)).toEqual([]);
  });

  it('does not report a new record for a tied race score even if the tied stored record is later removed', async () => {
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;

    const originalGetItem = store.getItem.bind(store);
    let scoreTenReads = 0;
    const getItem = vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (
        key === bestKey('normal') &&
        sceneState.engine?.state.score === 10
      ) {
        scoreTenReads += 1;
        if (scoreTenReads === 2) {
          store.prime(key, '10');
        }
      }
      return originalGetItem(key);
    });

    const root = await mount(LIVE_LIVES_ONE_HASH, store);
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(scoreTenReads).toBeGreaterThanOrEqual(3);
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(bestWriteKeys(store)).toEqual([]);
    getItem.mockRestore();

    // The other tab's tied record disappears before this run settles; the
    // earlier tie must still not flip into a new record.
    store.removeItem(bestKey('normal'));
    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('生命用完了');
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBeNull();
    expect(bestWriteKeys(store)).toEqual([]);
  });

  it('reads and writes the start tier for challenge and daily rounds without touching the preference', async () => {
    const store = new TrackingStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(bestKey('easy'), '120');
    store.setItem(bestKey('normal'), '45');
    store.setItem(bestKey('hard'), '5');
    store.writes.length = 0;

    // Challenge start: hard round reads / writes the hard key.
    let root = await mount(LIVE_HASH, store, {
      seed: 7,
      config: { difficulty: 'hard' },
    });
    expect(bestText(root)).toBe('5');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('hard'))).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('45');
    expect(store.getItem(bestKey('easy'))).toBe('120');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');
    expect(bestWriteKeys(store)).toEqual([bestKey('hard')]);

    // Daily start: normal round while the local preference is hard.
    store.setItem(DIFFICULTY_KEY, 'hard');
    store.setItem(bestKey('easy'), '120');
    store.setItem(bestKey('normal'), '5');
    store.setItem(bestKey('hard'), '100');
    store.writes.length = 0;

    root = await remount(LIVE_HASH, store, {
      seed: 7,
      config: { difficulty: 'normal' },
      daily: '1970-01-04',
    });
    expect(bestText(root)).toBe('5');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(store.getItem(bestKey('hard'))).toBe('100');
    expect(store.getItem(bestKey('easy'))).toBe('120');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(bestWriteKeys(store)).toEqual([bestKey('normal')]);

    // An explicit switch inside a start round still writes the preference and
    // shows the newly selected tier's record.
    tierButton(root, 'easy').click();
    expect(bestText(root)).toBe('120');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
    expect(requireEngine().state.score).toBe(0);
    expect(bestWriteKeys(store)).toEqual([bestKey('normal')]);
  });

  it('serialises new-best writes through navigator.locks so a concurrent higher tab write is not lost', async () => {
    const locks = new SerializingLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;
    const root = await mount(LIVE_LIVES_ONE_HASH, store);
    const otherTab = new StorageService(store);

    advanceUntilScoreAtLeast(10);
    const otherWrite = recordLockedBestScore(otherTab, 'breakout', 'normal', 100);
    await otherWrite;
    await flushBestScoreWrites();

    expect(store.getItem(bestKey('normal'))).toBe('100');
    expect(bestWriteKeys(store)).toEqual([bestKey('normal'), bestKey('normal')]);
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

    // The next sync follows the higher stored record instead of keeping this
    // run's stale optimistic 10, and settlement is no longer a new record.
    advanceUntil('gameover');
    expect(bestText(root)).toBe('100');
    expect(overlayTitle(root)).toBe('生命用完了');
    expect(store.getItem(bestKey('normal'))).toBe('100');
  });

  it('follows an external higher record written before the locked write reads storage and does not report a new record', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;
    const root = await mount(LIVE_LIVES_ONE_HASH, store);

    advanceUntilScoreAtLeast(10);
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    // The in-memory record is shown immediately while the lock write waits.
    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('5');

    // Another tab raises the record after this view's sync pre-read but before
    // the locked critical section reads the stored value.
    store.prime(bestKey('normal'), '100');
    store.writes.length = 0;
    await locks.releaseAll();
    await flushBestScoreWrites();

    expect(store.getItem(bestKey('normal'))).toBe('100');
    expect(bestWriteKeys(store)).toEqual([]);
    expect(bestText(root)).toBe('100');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });

    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('生命用完了');
    expect(bestText(root)).toBe('100');
  });

  it('does not report a new record when another tab ties the score before the locked write reads storage', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;
    const root = await mount(LIVE_LIVES_ONE_HASH, store);

    advanceUntilScoreAtLeast(10);
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    store.prime(bestKey('normal'), '10');
    store.writes.length = 0;
    await locks.releaseAll();
    await flushBestScoreWrites();

    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(bestWriteKeys(store)).toEqual([]);
    expect(bestText(root)).toBe('10');

    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('生命用完了');
    expect(bestWriteKeys(store)).toEqual([]);
  });

  it('persists through the lock-free fallback when Web Locks is unavailable and reports the status', async () => {
    vi.stubGlobal('navigator', {});
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;
    const root = await mount(LIVE_LIVES_ONE_HASH, store);

    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();

    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(bestText(root)).toBe('10');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'unsupported',
      degradedAttempts: 1,
    });
  });

  it('degrades to lock-free persistence when the lock request fails and exposes the reason', async () => {
    const locks = new RejectingLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;
    const root = await mount(LIVE_LIVES_ONE_HASH, store);

    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();

    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(bestText(root)).toBe('10');
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'lock-request-failed',
      degradedAttempts: 1,
    });
  });

  it('keeps the HUD on the newer maximum when a queued lower write settles first', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;
    const root = await mount(CROSS_LEVEL_HASH, store);

    advanceUntil('levelclear');
    expect(requireEngine().state.score).toBe(10);
    expect(bestText(root)).toBe('10');
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(store.getItem(bestKey('normal'))).toBe('5');

    // The same run reaches a higher maximum while the 10 write is queued.
    primaryButton(root).click();
    advanceUntilScoreAtLeast(20);
    await flushBestScoreWrites();
    const higherScore = requireEngine().state.score;
    expect(higherScore).toBeGreaterThan(10);
    expect(bestText(root)).toBe(String(higherScore));
    expect(locks.requests).toEqual([
      BEST_SCORE_LOCK_NAME,
      BEST_SCORE_LOCK_NAME,
    ]);
    expect(store.getItem(bestKey('normal'))).toBe('5');

    // Settling the older 10 write must not lower the HUD to 10 or enqueue a
    // duplicate write for the higher score already waiting in the lock queue.
    await locks.releaseNext();
    await flushBestScoreWrites();

    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(bestText(root)).toBe(String(higherScore));
    expect(locks.requests).toEqual([
      BEST_SCORE_LOCK_NAME,
      BEST_SCORE_LOCK_NAME,
    ]);

    await locks.releaseAll();
    await flushBestScoreWrites();

    expect(store.getItem(bestKey('normal'))).toBe(String(higherScore));
    expect(bestText(root)).toBe(String(higherScore));
  });

  it('keeps the new tier HUD when an earlier tier write settles after a tier switch', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new TrackingStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(bestKey('normal'), '5');
    store.setItem(bestKey('easy'), '99');
    store.setItem(bestKey('hard'), '33');
    store.writes.length = 0;
    const root = await mount(LIVE_LIVES_ONE_HASH, store);

    advanceUntilScoreAtLeast(10);
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(store.getItem(bestKey('normal'))).toBe('5');
    tierButton(root, 'hard').click();
    expect(bestText(root)).toBe('33');
    expect(tierButton(root, 'hard').getAttribute('aria-pressed')).toBe('true');
    expect(tierButton(root, 'normal').getAttribute('aria-pressed')).toBe('false');

    await locks.releaseAll();
    await flushBestScoreWrites();

    // The old tier's score still persists, but it cannot overwrite the HUD of
    // the newly selected tier.
    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(store.getItem(bestKey('hard'))).toBe('33');
    expect(store.getItem(bestKey('easy'))).toBe('99');
    expect(bestText(root)).toBe('33');
    expect(tierButton(root, 'hard').getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps the new-record claim when a round-trip tier switch reaches the same score as a pending write', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new TrackingStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;
    const root = await mount(LIVE_LIVES_ONE_HASH, store);

    advanceUntilScoreAtLeast(10);
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(store.getItem(bestKey('normal'))).toBe('5');

    // Round-trip normal -> hard -> normal while the first round's 10 write is
    // still queued. The new normal round starts from the stored record 5 and
    // reaches the same 10 before the old write lands.
    tierButton(root, 'hard').click();
    tierButton(root, 'normal').click();
    expect(bestText(root)).toBe('5');
    advanceUntilScoreAtLeast(10);
    expect(requireEngine().state.score).toBe(10);

    await locks.releaseAll();
    await flushBestScoreWrites();

    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(bestText(root)).toBe('10');

    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.textContent,
    ).toBe('这局刷新了你的最高分。');
  });

  it('follows a restarted run when the previous round write settles after restart', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;
    const root = await mount(LIVE_HASH, store);

    advanceUntilScoreAtLeast(10);
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(store.getItem(bestKey('normal'))).toBe('5');
    root
      .querySelector<HTMLButtonElement>('[data-testid="restart-button"]')
      ?.click();
    expect(requireEngine().state.score).toBe(0);
    expect(bestText(root)).toBe('10');

    await locks.releaseAll();
    await flushBestScoreWrites();

    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(requireEngine().state.score).toBe(0);
    expect(bestText(root)).toBe('10');
    expect(gameRoot(root).dataset.status).toBe('running');
  });

  it('ignores a best-score callback after the view is destroyed', async () => {
    const locks = new ManualLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new TrackingStore();
    store.setItem(bestKey('normal'), '5');
    store.writes.length = 0;
    const root = await mount(LIVE_LIVES_ONE_HASH, store);

    advanceUntilScoreAtLeast(10);
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(store.getItem(bestKey('normal'))).toBe('5');
    advanceUntil('gameover');
    expect(saveButtons(root)).toHaveLength(1);
    mounted?.handle.destroy();
    expect(saveButtons(root)).toHaveLength(0);

    await locks.releaseAll();
    await flushBestScoreWrites();

    expect(store.getItem(bestKey('normal'))).toBe('10');
    // A late completion must not rebuild settlement actions or rewrite history.
    expect(saveButtons(root)).toHaveLength(0);
    expect(bestText(root)).toBe('10');
  });

  it('shows the in-memory record and new-record copy when storage is unavailable', async () => {
    const store = new TrackingStore();
    vi.spyOn(store, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    vi.spyOn(store, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    const root = await mount(LIVE_LIVES_ONE_HASH, store);

    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();

    expect(bestText(root)).toBe('10');
    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.textContent,
    ).toBe('这局刷新了你的最高分。');
    expect(bestText(root)).toBe('10');
  });

  it('records challenge and daily rounds through the lock on their owned tier with the new-record copy', async () => {
    const locks = new SerializingLockManager();
    vi.stubGlobal('navigator', { locks });
    const store = new TrackingStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(bestKey('easy'), '77');
    store.setItem(bestKey('normal'), '88');
    store.setItem(bestKey('hard'), '3');
    store.writes.length = 0;

    let root = await mount(LIVE_LIVES_ONE_HASH, store, {
      seed: 7,
      config: { difficulty: 'hard' },
    });
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();

    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('hard'))).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('88');
    expect(store.getItem(bestKey('easy'))).toBe('77');
    expect(store.getItem(`${STORAGE_PREFIX}breakout.best`)).toBeNull();
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
    expect(bestWriteKeys(store)).toEqual([bestKey('hard')]);
    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.textContent,
    ).toBe('这局刷新了你的最高分。');
    expect(bestText(root)).toBe('10');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });

    store.setItem(DIFFICULTY_KEY, 'hard');
    store.setItem(bestKey('normal'), '3');
    store.setItem(bestKey('hard'), '50');
    store.writes.length = 0;
    root = await remount(LIVE_LIVES_ONE_HASH, store, {
      seed: 7,
      config: { difficulty: 'normal' },
      daily: '1970-01-04',
    });
    advanceUntilScoreAtLeast(10);
    await flushBestScoreWrites();

    expect(bestText(root)).toBe('10');
    expect(store.getItem(bestKey('normal'))).toBe('10');
    expect(store.getItem(bestKey('hard'))).toBe('50');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(tierButton(root, 'normal').getAttribute('aria-pressed')).toBe('true');
    expect(tierButton(root, 'hard').getAttribute('aria-pressed')).toBe('false');
    expect(bestWriteKeys(store)).toEqual([bestKey('normal')]);
    advanceUntil('gameover');
    expect(overlayTitle(root)).toBe('新纪录！');
    expect(bestText(root)).toBe('10');
    expect(locks.requests).toEqual([
      BEST_SCORE_LOCK_NAME,
      BEST_SCORE_LOCK_NAME,
    ]);
  });
});

describe('breakout difficulty selector CSS contract', () => {
  it('keeps the HUD stats shrinkable so four stats fit at 320px', () => {
    expect(BREAKOUT_CSS).toMatch(/\.breakout-hud\s*\{[^}]*display:\s*flex/);
    expect(BREAKOUT_CSS).toMatch(
      /@media \(max-width: 560px\)[\s\S]*\.breakout-stat\s*\{[^}]*min-width:\s*0[^}]*flex:\s*1/,
    );
  });

  it('keeps three shrinkable buttons with 44px touch targets at 320px', () => {
    expect(BREAKOUT_CSS).toMatch(
      /\.breakout-difficulty\s*\{[^}]*min-width:\s*0/,
    );
    expect(BREAKOUT_CSS).toMatch(
      /\.breakout-difficulty-selector\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)[^}]*min-width:\s*0/,
    );
    expect(BREAKOUT_CSS).toMatch(
      /\.breakout-difficulty__button\s*\{[^}]*min-width:\s*0[^}]*min-height:\s*44px/,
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
 * Flatten top-level rules and @media blocks from the comment-stripped breakout
 * stylesheet. Each rule keeps its media query so the contract below evaluates
 * the real media conditions against viewport sizes instead of only matching
 * source text.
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

/** Evaluate the width/height media features used by the breakout stylesheet. */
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
        const size = axis === 'width' ? viewport.width : viewport.height;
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

describe('breakout terminal overlay CSS contract', () => {
  const GAMEOVER_OVERLAY =
    '.breakout-game[data-status="gameover"] .breakout-overlay:not([hidden])';
  const LEVELCLEAR_OVERLAY =
    '.breakout-game[data-status="levelclear"] .breakout-overlay:not([hidden])';
  const GAMEOVER_CARD =
    '.breakout-game[data-status="gameover"] .breakout-overlay-card';
  const LEVELCLEAR_CARD =
    '.breakout-game[data-status="levelclear"] .breakout-overlay-card';
  const GAMEOVER_STAGE =
    '.breakout-game[data-status="gameover"] .breakout-stage';
  const LEVELCLEAR_STAGE =
    '.breakout-game[data-status="levelclear"] .breakout-stage';
  const LIVE_OVERLAY = '.breakout-overlay';

  const VIEWPORTS = [
    { label: '768x640', width: 768, height: 640 },
    { label: '667x375', width: 667, height: 375 },
    { label: '1280x720', width: 1280, height: 720 },
    { label: '1024x768', width: 1024, height: 768 },
    { label: '861x800', width: 861, height: 800 },
    // Width-only at the old 860px width threshold with a tall viewport.
    { label: 'width-only boundary 861x900', width: 861, height: 900 },
    // Height-only at the old 720px height threshold with a wide viewport.
    { label: 'height-only boundary 1440x720', width: 1440, height: 720 },
    // The terminal layer is not limited to a breakpoint; roomy screens that
    // need more height than the stage still scroll instead of clipping.
    { label: 'roomy 1440x1000', width: 1440, height: 1000 },
  ] as const;

  it.each(VIEWPORTS)(
    'keeps settlement overlays off the clipped stage at $label',
    ({ width, height }) => {
      const viewport = { width, height };
      for (const overlaySelector of [GAMEOVER_OVERLAY, LEVELCLEAR_OVERLAY]) {
        const overlay = declarationsAt(BREAKOUT_CSS, overlaySelector, viewport);
        expect(overlay.get('position')).toBe('fixed');
        expect(overlay.get('inset')).toBe('0');
        expect(overlay.get('z-index')).toBe('40');
        expect(overlay.get('display')).toBe('flex');
        expect(overlay.get('flex-direction')).toBe('column');
        expect(overlay.get('justify-content')).toBe('flex-start');
        expect(overlay.get('overflow-x')).toBe('hidden');
        expect(overlay.get('overflow-y')).toBe('auto');
        expect(overlay.get('overscroll-behavior')).toBe('contain');
      }

      // Short cards centre; a taller card starts at the top and scrolls.
      for (const cardSelector of [GAMEOVER_CARD, LEVELCLEAR_CARD]) {
        expect(
          declarationsAt(BREAKOUT_CSS, cardSelector, viewport).get('margin-block'),
        ).toBe('auto');
      }
      // The stage stays a stacking context; it must outrank the sticky header.
      for (const stageSelector of [GAMEOVER_STAGE, LEVELCLEAR_STAGE]) {
        expect(
          declarationsAt(BREAKOUT_CSS, stageSelector, viewport).get('z-index'),
        ).toBe('30');
      }

      // Ready / running keep the in-stage overlay and base hidden contract.
      const live = declarationsAt(BREAKOUT_CSS, LIVE_OVERLAY, viewport);
      expect(live.get('position')).toBe('absolute');
      expect(live.get('inset')).toBe('0');
      expect(live.get('z-index')).toBe('3');
      expect(
        declarationsAt(BREAKOUT_CSS, '.breakout-overlay[hidden]', viewport).get(
          'display',
        ),
      ).toBe('none');
    },
  );

  it('falsifies restoring the single 560px breakpoint rule', () => {
    // With the old rule the promotion only applies at <=560px, so 768x640
    // (and every wider listed viewport) keeps the stage-clipped absolute
    // overlay. The viewport assertions above would all fail for those sizes.
    const belowOldBreakpoint = declarationsAt(BREAKOUT_CSS, GAMEOVER_OVERLAY, {
      width: 320,
      height: 640,
    });
    expect(belowOldBreakpoint.get('position')).toBe('fixed');
    const aboveOldBreakpoint = declarationsAt(BREAKOUT_CSS, GAMEOVER_OVERLAY, {
      width: 768,
      height: 640,
    });
    expect(aboveOldBreakpoint.get('position')).toBe('fixed');
  });

  it('keeps the other 560px narrow-screen rules unchanged and width-only', () => {
    for (const viewport of [
      { width: 768, height: 640 },
      { width: 1024, height: 768 },
    ]) {
      const label = `${viewport.width}x${viewport.height}`;
      const hud = declarationsAt(BREAKOUT_CSS, '.breakout-hud', viewport);
      expect(hud.get('gap'), label).toBe('8px');
      const stat = declarationsAt(BREAKOUT_CSS, '.breakout-stat', viewport);
      expect(stat.get('min-width'), label).toBe('78px');
      expect(stat.get('padding'), label).toBe('8px 13px');
      expect(
        declarationsAt(BREAKOUT_CSS, '.breakout-overlay-card', viewport).get(
          'padding',
        ),
        label,
      ).toBe('26px 22px');
    }

    const narrow = { width: 560, height: 800 };
    expect(
      declarationsAt(BREAKOUT_CSS, '.breakout-hud', narrow).get('gap'),
    ).toBe('6px');
    const narrowStat = declarationsAt(BREAKOUT_CSS, '.breakout-stat', narrow);
    expect(narrowStat.get('min-width')).toBe('0');
    expect(narrowStat.get('padding')).toBe('7px 10px');
    expect(
      declarationsAt(BREAKOUT_CSS, '.breakout-overlay-card', narrow).get(
        'padding',
      ),
    ).toBe('20px 16px');
    expect(
      declarationsAt(BREAKOUT_CSS, '.breakout-panel', narrow).get(
        'grid-template-columns',
      ),
    ).toBe('1fr');
  });
});


describe('breakout resume save', () => {
  const RUN_KEY = 'playground:v1:breakout.run';
  const OTHER_RUN_KEY = 'playground:v1:2048.run';
  const DIFFICULTY_KEY = 'playground:v1:breakout.difficulty';
  const READY_HASH = '#/games/breakout?debug=1&seed=99';
  const LIVE_HASH =
    '#/games/breakout?debug=1&seed=99&bricks=0,0;0,1&ball=44,130,0,-600';
  const DAILY_A: GameStart = {
    seed: 12_345,
    config: { difficulty: 'normal' },
    daily: '2026-12-18',
  };
  const DAILY_B: GameStart = { ...DAILY_A, daily: '2026-12-19' };
  const CHALLENGE_CARD = {
    gameId: 'breakout',
    gameTitle: '打砖块',
    result: 'won',
    primaryNumber: 100,
    secondaryNumbers: [3, 2],
    timeLabel: '2026-12-05 20:00',
    accent: '#22d3ee',
  } as const;
  const CHALLENGE_START: GameStart = {
    seed: 99,
    config: { difficulty: 'normal' },
    challenge: { card: CHALLENGE_CARD },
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
      engine: BreakoutEngineSnapshot;
    };
  }

  function readEnvelope(store: MemoryStore): StoredEnvelope {
    const raw = store.getItem(RUN_KEY);
    if (raw === null) {
      throw new Error('Expected a stored Breakout run save');
    }
    return JSON.parse(raw) as StoredEnvelope;
  }

  function closeMount(): void {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
  }

  async function remount(
    hash: string,
    store: MemoryStore,
    start?: GameStart,
  ): Promise<HTMLElement> {
    closeMount();
    return mount(hash, store, start);
  }

  function tick(delta: number): BreakoutUpdate {
    const result = requireEngine().update(delta);
    sceneState.callbacks?.onStep(result);
    return result;
  }

  function advanceScore(target: number): void {
    const engine = requireEngine();
    for (let step = 0; step < 2_000; step += 1) {
      if (engine.state.score >= target) {
        return;
      }
      tick(1000 / 120);
    }
    throw new Error(`Breakout did not reach a score of ${target}`);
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

  function runKeyOps(store: RecordingStore): string[] {
    return store.ops.filter(
      (op) => op.slice(op.indexOf(':') + 1) === RUN_KEY,
    );
  }

  it('writes after serve, refreshes on tick/pause/hide/pagehide, and resumes the exact round', async () => {
    const store = new RecordingStore();
    store.setItem(OTHER_RUN_KEY, 'keep-other');
    const root = await mount(READY_HASH, store);
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(primaryButton(root).textContent?.trim()).toBe('开始游戏');
    expect(primaryButton(root).dataset.testid).toBeUndefined();
    expect(
      root.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')?.hidden,
    ).toBe(true);

    const t0 = Date.now();
    primaryButton(root).click();
    expect(gameRoot(root).dataset.status).toBe('running');
    const first = readEnvelope(store);
    expect(first).toMatchObject({
      version: 1,
      gameId: 'breakout',
      mode: 'normal',
      savedAt: t0,
    });
    expect(first.daily).toBeUndefined();
    expect(first.state).toMatchObject({
      version: 1,
      difficulty: 'normal',
      seed: 99,
    });
    expect(first.state.engine.status).toBe('running');
    expect(first.state.engine.accumulatorMs).toBe(0);

    // A partial tick changes the accumulator and ball position and persists
    // the exact engine snapshot on the state-change sync.
    tick(5);
    const afterTick = readEnvelope(store);
    expect(afterTick.state.engine.accumulatorMs).toBe(5);
    expect(requireEngine().snapshot()).toEqual(afterTick.state.engine);

    // Pausing, hiding and pagehide each force a fresh savedAt even when the
    // visible state did not change.
    vi.setSystemTime(t0 + 1000);
    window.dispatchEvent(new Event('blur'));
    const afterBlur = readEnvelope(store);
    expect(afterBlur.savedAt).toBe(t0 + 1000);
    expect(afterBlur.state.engine).toEqual(afterTick.state.engine);

    vi.setSystemTime(t0 + 2000);
    window.dispatchEvent(new Event('pagehide'));
    expect(readEnvelope(store).savedAt).toBe(t0 + 2000);

    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    try {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => true,
      });
      vi.setSystemTime(t0 + 3000);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(readEnvelope(store).savedAt).toBe(t0 + 3000);
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        Reflect.deleteProperty(document, 'hidden');
      }
    }

    const expected = requireEngine().snapshot();
    closeMount();
    const reloaded = await remount(READY_HASH, store);
    expect(gameRoot(reloaded).dataset.status).toBe('ready');
    expect(gameRoot(reloaded).dataset.runSave).toBe('resume');
    expect(overlayTitle(reloaded)).toBe('击碎整面砖墙');
    const resume = primaryButton(reloaded);
    expect(resume.textContent?.trim()).toBe('继续上一局');
    expect(resume.dataset.testid).toBe('run-resume');
    expect(resume.dataset.action).toBe('primary');
    expect(resume.type).toBe('button');
    const discard = reloaded.querySelector<HTMLButtonElement>(
      '[data-testid="run-discard"]',
    );
    expect(discard?.textContent?.trim()).toBe('重新开始');
    expect(discard?.hidden).toBe(false);
    expect(discard?.type).toBe('button');
    expect(resume.nextElementSibling).toBe(discard);
    const actions = reloaded.querySelector<HTMLElement>(
      '[data-testid="overlay-actions"]',
    );
    expect(actions?.contains(resume)).toBe(true);
    expect(actions?.contains(discard ?? null)).toBe(true);
    expect(
      reloaded.querySelector<HTMLButtonElement>('[data-testid="restart-button"]')
        ?.disabled,
    ).toBe(true);

    // Focus and visibility wake-ups cannot bypass the resume choice.
    const resumedRuntime = runtimeState.runtimes.at(-1);
    expect(resumedRuntime?.resume).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(resumedRuntime?.resume).not.toHaveBeenCalled();

    resume.click();
    expect(gameRoot(reloaded).dataset.status).toBe('running');
    expect(overlayTitle(reloaded)).toBe('击碎整面砖墙');
    expect(
      reloaded.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(requireEngine().snapshot()).toEqual(expected);
    expect(requireEngine().currentStatus).toBe('running');
    expect(store.getItem(RUN_KEY)).not.toBeNull();
    expect(store.getItem(OTHER_RUN_KEY)).toBe('keep-other');
    // The restored round remains playable and keeps persisting its progress.
    const before = requireEngine().snapshot();
    tick(1000 / 120);
    expect(requireEngine().snapshot()).not.toEqual(before);
    expect(readEnvelope(store).state.engine).toEqual(requireEngine().snapshot());
  });

  it('persists the moved engine snapshot from a running onUpdate frame', async () => {
    const store = new RecordingStore();
    const root = await mount(READY_HASH, store);
    primaryButton(root).click();
    const config = runtimeState.configs.at(-1);
    if (!config?.onUpdate) {
      throw new Error('Expected the runtime to wire an onUpdate callback');
    }
    const before = readEnvelope(store);
    expect(before.state.engine.status).toBe('running');
    const ballBefore = before.state.engine.ball;
    store.ops.length = 0;
    sceneState.advanceOnUpdate = true;
    config.onUpdate(1_000, 16);
    const after = readEnvelope(store);
    const engine = requireEngine();
    expect(sceneState.calls).toContain('update:1000:16');
    expect(engine.state.ball).not.toEqual(ballBefore);
    expect(after.state.engine).toEqual(engine.snapshot());
    expect(after.state.engine).not.toEqual(before.state.engine);
    expect(runKeyOps(store)).toContain(`set:${RUN_KEY}`);
  });

  it('throttles per-frame onUpdate saves inside the window and writes after it', async () => {
    const store = new RecordingStore();
    const root = await mount(READY_HASH, store);
    primaryButton(root).click();
    const config = runtimeState.configs.at(-1);
    if (!config?.onUpdate) {
      throw new Error('Expected the runtime to wire an onUpdate callback');
    }
    const engine = requireEngine();
    const snapshotSpy = vi.spyOn(engine, 'snapshot');
    const stringifySpy = vi.spyOn(JSON, 'stringify');
    const runSaveStringifyCalls = (): number =>
      stringifySpy.mock.calls.filter((call) => {
        const value: unknown = call[0];
        if (typeof value !== 'object' || value === null) {
          return false;
        }
        const record = value as Record<string, unknown>;
        const nested = record.state;
        return (
          'engine' in record ||
          (typeof nested === 'object' &&
            nested !== null &&
            'engine' in (nested as Record<string, unknown>))
        );
      }).length;

    sceneState.advanceOnUpdate = true;
    store.ops.length = 0;
    const t0 = Date.now();

    // The first frame writes the moved snapshot and starts the window.
    config.onUpdate(t0, 16);
    expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
    const firstFrame = readEnvelope(store);
    expect(firstFrame.savedAt).toBe(t0);
    expect(firstFrame.state.engine).toEqual(engine.snapshot());
    const movedState = engine.snapshot();

    // Consecutive frames inside the window keep advancing the engine without
    // snapshotting, serializing or writing breakout.run again.
    store.ops.length = 0;
    snapshotSpy.mockClear();
    stringifySpy.mockClear();
    for (const offset of [16, 50, 100, 200]) {
      vi.setSystemTime(t0 + offset);
      config.onUpdate(t0 + offset, 16);
    }
    expect(runKeyOps(store)).toEqual([]);
    expect(snapshotSpy).not.toHaveBeenCalled();
    expect(runSaveStringifyCalls()).toBe(0);
    expect(engine.snapshot()).not.toEqual(movedState);
    expect(readEnvelope(store)).toEqual(firstFrame);
    store.ops.length = 0;

    // Once the throttle window has elapsed the next frame saves the latest
    // snapshot again.
    vi.setSystemTime(t0 + 500);
    config.onUpdate(t0 + 500, 16);
    expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
    const afterWindow = readEnvelope(store);
    expect(afterWindow.savedAt).toBe(t0 + 500);
    expect(afterWindow.state.engine).toEqual(engine.snapshot());
    expect(afterWindow.state.engine).not.toEqual(movedState);
  });

  it('forces the latest snapshot on pause, hidden and pagehide inside the throttle window', async () => {
    const store = new RecordingStore();
    const root = await mount(READY_HASH, store);
    primaryButton(root).click();
    const config = runtimeState.configs.at(-1);
    if (!config?.onUpdate) {
      throw new Error('Expected the runtime to wire an onUpdate callback');
    }
    const engine = requireEngine();
    sceneState.advanceOnUpdate = true;
    store.ops.length = 0;
    const t0 = Date.now();

    // One frame opens the throttle window.
    config.onUpdate(t0, 16);
    expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
    store.ops.length = 0;

    // A frame inside the window advances state without writing, then blur
    // pauses and force-saves that latest snapshot.
    vi.setSystemTime(t0 + 50);
    config.onUpdate(t0 + 50, 16);
    expect(runKeyOps(store)).toEqual([]);
    const beforePause = engine.snapshot();
    vi.setSystemTime(t0 + 80);
    window.dispatchEvent(new Event('blur'));
    expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
    const paused = readEnvelope(store);
    expect(paused.savedAt).toBe(t0 + 80);
    expect(paused.state.engine).toEqual(beforePause);
    store.ops.length = 0;

    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    try {
      // Another in-window frame is skipped; hiding the tab flushes it.
      vi.setSystemTime(t0 + 120);
      config.onUpdate(t0 + 120, 16);
      expect(runKeyOps(store)).toEqual([]);
      const beforeHide = engine.snapshot();
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => true,
      });
      vi.setSystemTime(t0 + 150);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
      const hiddenEnvelope = readEnvelope(store);
      expect(hiddenEnvelope.savedAt).toBe(t0 + 150);
      expect(hiddenEnvelope.state.engine).toEqual(beforeHide);
      store.ops.length = 0;

      // pagehide force-saves the latest in-window frame too.
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => false,
      });
      vi.setSystemTime(t0 + 200);
      config.onUpdate(t0 + 200, 16);
      expect(runKeyOps(store)).toEqual([]);
      const beforePageHide = engine.snapshot();
      vi.setSystemTime(t0 + 230);
      window.dispatchEvent(new Event('pagehide'));
      expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
      const pageHidden = readEnvelope(store);
      expect(pageHidden.savedAt).toBe(t0 + 230);
      expect(pageHidden.state.engine).toEqual(beforePageHide);
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        Reflect.deleteProperty(document, 'hidden');
      }
    }
  });

  it('keeps hiding and restoring a resumed round working and force-saves its latest snapshot', async () => {
    const store = new RecordingStore();
    const root = await mount(READY_HASH, store);
    primaryButton(root).click();
    const config = runtimeState.configs.at(-1);
    if (!config?.onUpdate) {
      throw new Error('Expected the runtime to wire an onUpdate callback');
    }
    sceneState.advanceOnUpdate = true;
    const t0 = Date.now();
    config.onUpdate(t0, 48);
    closeMount();

    const reloaded = await remount(READY_HASH, store);
    expect(primaryButton(reloaded).dataset.testid).toBe('run-resume');
    primaryButton(reloaded).click();
    expect(gameRoot(reloaded).dataset.status).toBe('running');
    const runtime = runtimeState.runtimes.at(-1);
    if (!runtime) {
      throw new Error('Expected createCanvas2D to create a runtime');
    }
    const resumedConfig = runtimeState.configs.at(-1);
    if (!resumedConfig?.onUpdate) {
      throw new Error('Expected the runtime to wire an onUpdate callback');
    }
    const engine = requireEngine();
    sceneState.advanceOnUpdate = true;
    store.ops.length = 0;

    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    try {
      // The resumed round starts a fresh throttle window for its frames.
      vi.setSystemTime(t0 + 1000);
      resumedConfig.onUpdate(t0 + 1000, 16);
      expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
      store.ops.length = 0;

      // An in-window frame advances state without saving; hiding the page
      // pauses the loop and force-saves that latest snapshot.
      vi.setSystemTime(t0 + 1100);
      resumedConfig.onUpdate(t0 + 1100, 16);
      expect(runKeyOps(store)).toEqual([]);
      const latestBeforeHide = engine.snapshot();
      const pausesBefore = runtime.pause.mock.calls.length;
      const resumesBefore = runtime.resume.mock.calls.length;
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => true,
      });
      vi.setSystemTime(t0 + 1150);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(runtime.pause).toHaveBeenCalledTimes(pausesBefore + 1);
      expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
      const hiddenEnvelope = readEnvelope(store);
      expect(hiddenEnvelope.savedAt).toBe(t0 + 1150);
      expect(hiddenEnvelope.state.engine).toEqual(latestBeforeHide);
      store.ops.length = 0;

      // Showing the page resumes the loop and keeps the saved round intact.
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => false,
      });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(runtime.resume).toHaveBeenCalledTimes(resumesBefore + 1);
      expect(gameRoot(reloaded).dataset.status).toBe('running');
      expect(readEnvelope(store).state.engine).toEqual(latestBeforeHide);
      expect(store.getItem(RUN_KEY)).not.toBeNull();
      store.ops.length = 0;

      // The restored round keeps persisting after the window elapses.
      vi.setSystemTime(t0 + 1500);
      resumedConfig.onUpdate(t0 + 1500, 16);
      expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
      expect(readEnvelope(store).state.engine).toEqual(engine.snapshot());
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        Reflect.deleteProperty(document, 'hidden');
      }
    }
  });

  it('resets the throttle window when a restart clears the saved round', async () => {
    const store = new RecordingStore();
    const root = await mount(READY_HASH, store);
    primaryButton(root).click();
    const config = runtimeState.configs.at(-1);
    if (!config?.onUpdate) {
      throw new Error('Expected the runtime to wire an onUpdate callback');
    }
    const engine = requireEngine();
    sceneState.advanceOnUpdate = true;
    store.ops.length = 0;
    const t0 = Date.now();

    // A frame opens the throttle window for the round.
    config.onUpdate(t0, 16);
    expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);

    // Restarting inside the window clears the save and starts a new round; the
    // next frame must save that new round instead of being held back by the
    // previous round's throttle timestamp.
    vi.setSystemTime(t0 + 100);
    root.querySelector<HTMLButtonElement>('[data-testid="restart-button"]')?.click();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(readEnvelope(store).savedAt).toBe(t0 + 100);
    store.ops.length = 0;

    vi.setSystemTime(t0 + 150);
    config.onUpdate(t0 + 150, 16);
    expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
    const restarted = readEnvelope(store);
    expect(restarted.savedAt).toBe(t0 + 150);
    expect(restarted.state.engine).toEqual(engine.snapshot());
  });

  it('restarts the throttle window after a forced pause save', async () => {
    const store = new RecordingStore();
    const root = await mount(READY_HASH, store);
    primaryButton(root).click();
    const config = runtimeState.configs.at(-1);
    if (!config?.onUpdate) {
      throw new Error('Expected the runtime to wire an onUpdate callback');
    }
    const engine = requireEngine();
    sceneState.advanceOnUpdate = true;
    store.ops.length = 0;
    const t0 = Date.now();

    // A frame opens the window. A blur save after the window refreshes the
    // stored snapshot and restarts the throttle window from that forced save.
    config.onUpdate(t0, 16);
    expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
    store.ops.length = 0;
    vi.setSystemTime(t0 + 400);
    const beforeBlur = engine.snapshot();
    window.dispatchEvent(new Event('blur'));
    expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
    const forced = readEnvelope(store);
    expect(forced.savedAt).toBe(t0 + 400);
    expect(forced.state.engine).toEqual(beforeBlur);
    store.ops.length = 0;

    // A frame within 300ms of the forced save is skipped.
    vi.setSystemTime(t0 + 500);
    config.onUpdate(t0 + 500, 16);
    expect(runKeyOps(store)).toEqual([]);
    expect(engine.snapshot()).not.toEqual(beforeBlur);

    // The window measured from the forced save elapses and frames persist again.
    vi.setSystemTime(t0 + 700);
    config.onUpdate(t0 + 700, 16);
    expect(runKeyOps(store)).toEqual([`set:${RUN_KEY}`]);
    const afterWindow = readEnvelope(store);
    expect(afterWindow.savedAt).toBe(t0 + 700);
    expect(afterWindow.state.engine).toEqual(engine.snapshot());
  });

  it('skips scene updates and leaves the saved snapshot untouched while the resume prompt is open', async () => {
    const store = new RecordingStore();
    const root = await mount(READY_HASH, store);
    primaryButton(root).click();
    closeMount();
    const reloaded = await remount(READY_HASH, store);
    expect(primaryButton(reloaded).dataset.testid).toBe('run-resume');
    const config = runtimeState.configs.at(-1);
    if (!config?.onUpdate) {
      throw new Error('Expected the runtime to wire an onUpdate callback');
    }
    const rawBefore = store.getItem(RUN_KEY);
    const freshBefore = requireEngine().snapshot();
    const updateCallsBefore = sceneState.calls.filter((call) =>
      call.startsWith('update:'),
    ).length;
    store.ops.length = 0;
    sceneState.advanceOnUpdate = true;
    config.onUpdate(1_000, 16);
    expect(
      sceneState.calls.filter((call) => call.startsWith('update:')).length,
    ).toBe(updateCallsBefore);
    expect(requireEngine().snapshot()).toEqual(freshBefore);
    expect(store.getItem(RUN_KEY)).toBe(rawBefore);
    expect(
      runKeyOps(store).filter(
        (op) => op.startsWith('set:') || op.startsWith('remove:'),
      ),
    ).toEqual([]);
  });

  it('wakes the loop after a blur while choosing and continuing the saved round', async () => {
    const store = new RecordingStore();
    const root = await mount(READY_HASH, store);
    primaryButton(root).click();
    closeMount();
    const reloaded = await remount(READY_HASH, store);
    expect(primaryButton(reloaded).textContent?.trim()).toBe('继续上一局');
    const runtime = runtimeState.runtimes.at(-1);
    if (!runtime) {
      throw new Error('Expected createCanvas2D to create a runtime');
    }
    expect(runtime.resume).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('blur'));
    expect(runtime.pause).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('focus'));
    expect(runtime.resume).not.toHaveBeenCalled();
    primaryButton(reloaded).click();
    expect(runtime.resume).toHaveBeenCalledTimes(1);
    expect(gameRoot(reloaded).dataset.status).toBe('running');
  });

  it('wakes the loop after a tab switch while choosing and starting a fresh round', async () => {
    const store = new RecordingStore();
    const root = await mount(READY_HASH, store);
    primaryButton(root).click();
    closeMount();
    const reloaded = await remount(READY_HASH, store);
    const runtime = runtimeState.runtimes.at(-1);
    if (!runtime) {
      throw new Error('Expected createCanvas2D to create a runtime');
    }
    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hidden = false;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    try {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(runtime.pause).toHaveBeenCalledTimes(1);
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(runtime.resume).not.toHaveBeenCalled();
      reloaded
        .querySelector<HTMLButtonElement>('[data-testid="run-discard"]')
        ?.click();
      expect(runtime.resume).toHaveBeenCalledTimes(1);
      expect(gameRoot(reloaded).dataset.status).toBe('running');
      expect(store.getItem(RUN_KEY)).not.toBeNull();
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        Reflect.deleteProperty(document, 'hidden');
      }
    }
  });

  it('restores a ready life-lost round, its score, tier and paused state', async () => {
    const store = new RecordingStore();
    store.setItem(OTHER_RUN_KEY, 'keep-other');
    const hardStart: GameStart = {
      seed: 99,
      config: { difficulty: 'hard' },
    };
    // A downward debug ball misses the centre paddle and loses one life.
    const READY_LOSS_HASH =
      '#/games/breakout?debug=1&seed=99&ball=44,20,0,600';
    // First verify a score/brick round produced by LIVE_HASH under hard tier.
    const liveRoot = await mount(LIVE_HASH, store, hardStart);
    expect(difficultyButton(liveRoot, 'hard').getAttribute('aria-pressed')).toBe(
      'true',
    );
    advanceScore(10);
    const expectedLive = requireEngine().snapshot();
    expect(expectedLive.score).toBeGreaterThanOrEqual(10);
    expect(expectedLive.lives).toBe(2);
    expect(expectedLive.config.paddleWidth).toBe(72);
    expect(expectedLive.config.ballSpeed).toBe(380);
    closeMount();

    const liveReload = await remount(LIVE_HASH, store, hardStart);
    expect(difficultyButton(liveReload, 'hard').getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(primaryButton(liveReload).textContent?.trim()).toBe('继续上一局');
    primaryButton(liveReload).click();
    expect(requireEngine().snapshot()).toEqual(expectedLive);
    expect(difficultyButton(liveReload, 'hard').getAttribute('aria-pressed')).toBe(
      'true',
    );
    // Continue through the settlement path after resuming.
    const ball = requireEngine();
    for (let step = 0; step < 6_000; step += 1) {
      tick(1000 / 120);
      if (ball.currentStatus === 'levelclear' || ball.currentStatus === 'gameover') {
        break;
      }
      if (ball.currentStatus === 'ready') {
        primaryButton(liveReload).click();
      }
    }
    expect(['levelclear', 'gameover']).toContain(ball.currentStatus);
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(store.getItem(OTHER_RUN_KEY)).toBe('keep-other');
    closeMount();

    // A saved ready state (life lost) resumes back to that state and serves
    // again through the existing primary action.
    const readyStore = new MemoryStore();
    await mount(READY_LOSS_HASH, readyStore);
    advanceUntil('ready');
    expect(requireEngine().currentStatus).toBe('ready');
    const readySnapshot = requireEngine().snapshot();
    expect(readySnapshot.lives).toBe(2);
    expect(readEnvelope(readyStore).state.engine.status).toBe('ready');
    closeMount();

    const readyReload = await remount(READY_LOSS_HASH, readyStore);
    expect(primaryButton(readyReload).textContent?.trim()).toBe('继续上一局');
    primaryButton(readyReload).click();
    expect(gameRoot(readyReload).dataset.status).toBe('ready');
    expect(overlayTitle(readyReload)).toBe('漏球了');
    expect(primaryButton(readyReload).textContent?.trim()).toBe('继续发球');
    expect(requireEngine().snapshot()).toEqual(readySnapshot);
    primaryButton(readyReload).click();
    expect(gameRoot(readyReload).dataset.status).toBe('running');
    expect(readEnvelope(readyStore).state.engine.status).toBe('running');
    expect(difficultyButton(readyReload, 'normal').getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('discards only breakout.run and starts a fresh round', async () => {
    const store = new RecordingStore();
    store.setItem(OTHER_RUN_KEY, 'keep-other');
    store.setItem('playground:v1:breakout.best.normal', '42');
    store.setItem(DIFFICULTY_KEY, 'easy');
    await mount(LIVE_HASH, store);
    advanceScore(10);
    const oldEnvelope = readEnvelope(store);
    expect(oldEnvelope.state.engine.score).toBeGreaterThanOrEqual(10);
    closeMount();

    const reloaded = await remount(LIVE_HASH, store);
    expect(primaryButton(reloaded).dataset.testid).toBe('run-resume');
    expect(store.ops.filter((op) => op === `remove:${RUN_KEY}`)).toHaveLength(0);
    store.ops.length = 0;

    reloaded.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')?.click();
    const writeOps = store.ops.filter(
      (op) => op.startsWith('set:') || op.startsWith('remove:'),
    );
    expect(writeOps).toEqual([`remove:${RUN_KEY}`, `set:${RUN_KEY}`]);
    expect(
      store.ops
        .filter((op) => op.startsWith('remove:'))
        .every((op) => op === `remove:${RUN_KEY}`),
    ).toBe(true);
    expect(store.getItem(OTHER_RUN_KEY)).toBe('keep-other');
    expect(store.getItem('playground:v1:breakout.best.normal')).toBe('42');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');

    const fresh = readEnvelope(store);
    expect(fresh.state.difficulty).toBe('easy');
    expect(fresh.state.engine.score).toBe(0);
    expect(fresh.state.engine.status).toBe('running');
    expect(fresh.state.engine.ball).not.toEqual(oldEnvelope.state.engine.ball);
    expect(
      reloaded.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(gameRoot(reloaded).dataset.status).toBe('running');
  });

  it('self-heals corrupt snapshots without touching other keys and stays playable', async () => {
    const baselineStore = new MemoryStore();
    const baselineRoot = await mount(READY_HASH, baselineStore);
    primaryButton(baselineRoot).click();
    const baseline = readEnvelope(baselineStore);
    closeMount();

    const corruptValues = [
      '{not-json',
      JSON.stringify({
        version: 1,
        gameId: 'breakout',
        mode: 'normal',
        savedAt: 1,
        state: { version: 1, difficulty: 'normal', seed: 1, engine: {} },
      }),
      JSON.stringify({ ...baseline, version: 2 }),
      JSON.stringify({
        ...baseline,
        state: {
          ...baseline.state,
          engine: {
            ...baseline.state.engine,
            config: { ...baseline.state.engine.config, lives: 5 },
          },
        },
      }),
      JSON.stringify({
        ...baseline,
        state: {
          ...baseline.state,
          engine: {
            ...baseline.state.engine,
            config: { ...baseline.state.engine.config, paddleWidth: 120 },
          },
        },
      }),
      JSON.stringify({
        ...baseline,
        state: {
          ...baseline.state,
          engine: {
            ...baseline.state.engine,
            config: { ...baseline.state.engine.config, ballSpeed: 280 },
          },
        },
      }),
    ];
    for (const corrupt of corruptValues) {
      const store = new RecordingStore();
      store.setItem(RUN_KEY, corrupt);
      store.setItem(OTHER_RUN_KEY, 'keep-other');
      store.setItem('playground:v1:breakout.best.normal', '77');
      store.setItem(DIFFICULTY_KEY, 'hard');
      store.ops.length = 0;
      const root = await mount(READY_HASH, store);
      const writeOps = store.ops.filter(
        (op) => op.startsWith('set:') || op.startsWith('remove:'),
      );
      expect(writeOps).toEqual([`remove:${RUN_KEY}`]);
      expect(store.getItem(RUN_KEY)).toBeNull();
      expect(store.getItem(OTHER_RUN_KEY)).toBe('keep-other');
      expect(store.getItem('playground:v1:breakout.best.normal')).toBe('77');
      expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
      expect(primaryButton(root).textContent?.trim()).toBe('开始游戏');
      expect(primaryButton(root).dataset.testid).toBeUndefined();
      expect(
        root.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')?.hidden,
      ).toBe(true);

      primaryButton(root).click();
      expect(store.getItem(RUN_KEY)).not.toBeNull();
      expect(readEnvelope(store).state.engine.status).toBe('running');
      closeMount();
    }
  });

  it('does not resume or delete on mode or daily-date mismatch and resumes only the matching day', async () => {
    // Daily round saved for DAILY_A.
    const dailyStore = new RecordingStore();
    const dailyRoot = await mount(READY_HASH, dailyStore, DAILY_A);
    primaryButton(dailyRoot).click();
    const dailyEnvelopeRaw = dailyStore.getItem(RUN_KEY);
    const dailyEnvelope = readEnvelope(dailyStore);
    expect(dailyEnvelope.mode).toBe('daily');
    expect(dailyEnvelope.daily).toBe(DAILY_A.daily);
    expect(dailyEnvelope.state.difficulty).toBe('normal');
    closeMount();

    const wrongDay = await remount(READY_HASH, dailyStore, DAILY_B);
    expect(dailyStore.getItem(RUN_KEY)).toBe(dailyEnvelopeRaw);
    expect(primaryButton(wrongDay).textContent?.trim()).toBe('开始游戏');
    expect(primaryButton(wrongDay).dataset.testid).toBeUndefined();
    expect(
      wrongDay.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')
        ?.hidden,
    ).toBe(true);
    expect(gameRoot(wrongDay).dataset.status).toBe('ready');
    closeMount();

    const sameDay = await remount(READY_HASH, dailyStore, DAILY_A);
    expect(primaryButton(sameDay).textContent?.trim()).toBe('继续上一局');
    expect(primaryButton(sameDay).dataset.testid).toBe('run-resume');
    expect(primaryButton(sameDay).dataset.action).toBe('primary');
    closeMount();

    // A normal run never resumes as daily and a daily run never resumes as
    // normal; both mismatches leave the stored key untouched for its owner.
    const normalStore = new RecordingStore();
    const normalRoot = await mount(READY_HASH, normalStore);
    primaryButton(normalRoot).click();
    const normalRaw = normalStore.getItem(RUN_KEY);
    expect(readEnvelope(normalStore).mode).toBe('normal');
    closeMount();

    const normalAsDaily = await remount(READY_HASH, normalStore, DAILY_A);
    expect(normalStore.getItem(RUN_KEY)).toBe(normalRaw);
    expect(primaryButton(normalAsDaily).textContent?.trim()).toBe('开始游戏');
    expect(primaryButton(normalAsDaily).dataset.testid).toBeUndefined();
    closeMount();

    const dailyAsNormal = await remount(READY_HASH, dailyStore);
    expect(dailyStore.getItem(RUN_KEY)).toBe(dailyEnvelopeRaw);
    expect(primaryButton(dailyAsNormal).textContent?.trim()).toBe('开始游戏');
    expect(primaryButton(dailyAsNormal).dataset.testid).toBeUndefined();
    expect(
      dailyAsNormal.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')
        ?.hidden,
    ).toBe(true);
  });

  it('never reads, writes or clears breakout.run in a challenge round', async () => {
    const store = new RecordingStore();
    store.setItem(RUN_KEY, 'keep-challenge-run');
    store.setItem(OTHER_RUN_KEY, 'keep-other');
    store.ops.length = 0;
    const root = await mount(GAMEOVER_HASH, store, CHALLENGE_START);
    expect(runKeyOps(store)).toEqual([]);
    expect(store.getItem(RUN_KEY)).toBe('keep-challenge-run');
    expect(store.getItem(OTHER_RUN_KEY)).toBe('keep-other');
    store.ops.length = 0;

    advanceUntil('gameover');
    expect(requireEngine().currentStatus).toBe('gameover');
    expect(runKeyOps(store)).toEqual([]);
    expect(store.getItem(RUN_KEY)).toBe('keep-challenge-run');
    store.ops.length = 0;

    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('pagehide'));
    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    try {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => true,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        Reflect.deleteProperty(document, 'hidden');
      }
    }
    expect(runKeyOps(store)).toEqual([]);
    expect(store.getItem(RUN_KEY)).toBe('keep-challenge-run');
    expect(store.getItem(OTHER_RUN_KEY)).toBe('keep-other');
    expect(
      root.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')?.hidden,
    ).toBe(true);
    expect(primaryButton(root).dataset.testid).toBeUndefined();
  });

  it('clears breakout.run on settlement, restart and difficulty switch', async () => {
    // Game over clears the key, and the next round writes a fresh running save.
    const gameoverStore = new RecordingStore();
    gameoverStore.setItem(OTHER_RUN_KEY, 'keep-other');
    const gameoverRoot = await mount(GAMEOVER_HASH, gameoverStore);
    expect(gameoverStore.getItem(RUN_KEY)).not.toBeNull();
    advanceUntil('gameover');
    expect(primaryButton(gameoverRoot).textContent?.trim()).toBe('再来一局');
    expect(gameoverStore.getItem(RUN_KEY)).toBeNull();
    expect(gameoverStore.getItem(OTHER_RUN_KEY)).toBe('keep-other');
    gameoverStore.ops.length = 0;
    primaryButton(gameoverRoot).click();
    expect(gameoverStore.getItem(RUN_KEY)).not.toBeNull();
    expect(readEnvelope(gameoverStore).state.engine.status).toBe('running');
    expect(gameoverStore.getItem(OTHER_RUN_KEY)).toBe('keep-other');
    expect(
      gameoverStore.ops.filter((op) => op.startsWith('remove:')),
    ).toEqual([`remove:${RUN_KEY}`]);
    closeMount();

    // Level clear clears the key, and entering the next level writes a new
    // running save without touching other keys.
    const levelStore = new RecordingStore();
    levelStore.setItem(OTHER_RUN_KEY, 'keep-other');
    const levelRoot = await mount(LEVELCLEAR_HASH, levelStore);
    advanceUntil('levelclear');
    expect(levelStore.getItem(RUN_KEY)).toBeNull();
    expect(levelStore.getItem(OTHER_RUN_KEY)).toBe('keep-other');
    primaryButton(levelRoot).click();
    expect(levelStore.getItem(RUN_KEY)).not.toBeNull();
    expect(readEnvelope(levelStore).state.engine.status).toBe('running');
    expect(levelStore.getItem(OTHER_RUN_KEY)).toBe('keep-other');
    closeMount();

    // An explicit restart clears then writes the fresh round.
    const restartStore = new RecordingStore();
    restartStore.setItem(OTHER_RUN_KEY, 'keep-other');
    const restartRoot = await mount(LIVE_HASH, restartStore);
    advanceScore(10);
    expect(readEnvelope(restartStore).state.engine.score).toBeGreaterThanOrEqual(10);
    restartStore.ops.length = 0;
    restartRoot
      .querySelector<HTMLButtonElement>('[data-testid="restart-button"]')
      ?.click();
    expect(restartStore.getItem(RUN_KEY)).not.toBeNull();
    expect(readEnvelope(restartStore).state.engine.score).toBe(0);
    expect(
      restartStore.ops.filter(
        (op) => op.startsWith('set:') || op.startsWith('remove:'),
      ),
    ).toEqual([`remove:${RUN_KEY}`, `set:${RUN_KEY}`]);
    expect(restartStore.getItem(OTHER_RUN_KEY)).toBe('keep-other');
    closeMount();

    // Switching difficulty resets to a fresh ready round and drops the key.
    const difficultyStore = new RecordingStore();
    difficultyStore.setItem(OTHER_RUN_KEY, 'keep-other');
    const difficultyRoot = await mount(READY_HASH, difficultyStore);
    primaryButton(difficultyRoot).click();
    expect(difficultyStore.getItem(RUN_KEY)).not.toBeNull();
    difficultyButton(difficultyRoot, 'easy').click();
    expect(difficultyStore.getItem(RUN_KEY)).toBeNull();
    expect(primaryButton(difficultyRoot).textContent?.trim()).toBe('开始游戏');
    expect(primaryButton(difficultyRoot).dataset.testid).toBeUndefined();
    expect(difficultyButton(difficultyRoot, 'easy').getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(difficultyStore.getItem(OTHER_RUN_KEY)).toBe('keep-other');
    closeMount();

    // A pending resume choice is also abandoned by a difficulty switch.
    const pendingStore = new RecordingStore();
    const pendingRoot = await mount(READY_HASH, pendingStore);
    primaryButton(pendingRoot).click();
    closeMount();
    const pendingReload = await remount(READY_HASH, pendingStore);
    expect(primaryButton(pendingReload).textContent?.trim()).toBe('继续上一局');
    difficultyButton(pendingReload, 'hard').click();
    expect(pendingStore.getItem(RUN_KEY)).toBeNull();
    expect(primaryButton(pendingReload).textContent?.trim()).toBe('开始游戏');
    expect(primaryButton(pendingReload).dataset.testid).toBeUndefined();
    expect(
      pendingReload.querySelector<HTMLButtonElement>('[data-testid="run-discard"]')
        ?.hidden,
    ).toBe(true);
  });

  it('publishes the resume action layout and 44px touch target contract', () => {
    expect(BREAKOUT_CSS).toMatch(
      /\.breakout-overlay-actions\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/,
    );
    expect(BREAKOUT_CSS).toMatch(
      /\.breakout-overlay-actions\s+\[hidden\]\s*\{[^}]*display:\s*none/,
    );
    expect(BREAKOUT_CSS).toMatch(
      /\.breakout-overlay-card\s+\.breakout-overlay-actions\s+\.button\s*\{[^}]*width:\s*100%[^}]*min-width:\s*44px[^}]*min-height:\s*44px/,
    );
  });
});


describe('breakout keyboard contract', () => {
  const READY_HASH = '#/games/breakout?debug=1&seed=99';
  const ONE_LIFE_HASH = '#/games/breakout?debug=1&seed=99&lives=1';

  function closeMounted(): void {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
  }

  function expectFocusNotHidden(root: HTMLElement): void {
    const active = document.activeElement;
    expect(active === null || active === document.body || root.contains(active)).toBe(true);
    if (active instanceof HTMLElement) {
      expect(active.closest('[hidden]')).toBeNull();
    }
  }

  function difficultyButtons(root: HTMLElement): HTMLButtonElement[] {
    return [
      ...root.querySelectorAll<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty]',
      ),
    ];
  }

  it('drives every operation-panel keycap from the shared Breakout contract', async () => {
    const root = await mount(READY_HASH);
    const panel = root.querySelector<HTMLElement>('.breakout-panel .control-list');
    if (!panel) {
      throw new Error('Expected the Breakout control list');
    }
    const shared = keyboardKeycapsFor('breakout');
    const sharedByCode = new Map(
      shared.map(({ code, keycap }) => [code, keycap]),
    );
    const keycaps = [...panel.querySelectorAll<HTMLElement>('kbd')].map((key) => ({
      code: key.dataset.code ?? '',
      keycap: key.textContent?.trim() ?? '',
    }));
    // Labels and codes match the shared table item by item, in the established
    // panel order; only the shared table's reserved up/down codes are omitted.
    expect(keycaps.map(({ code }) => code)).toEqual([
      'ArrowLeft',
      'ArrowRight',
      'KeyA',
      'KeyD',
      'Space',
      'Enter',
      'KeyP',
      'Escape',
      'KeyR',
    ]);
    for (const item of keycaps) {
      expect(sharedByCode.has(item.code), item.code).toBe(true);
      expect(item.keycap, item.code).toBe(
        keyboardKeycapFor('breakout', item.code),
      );
      expect(item.keycap, item.code).toBe(sharedByCode.get(item.code));
    }
    const renderedCodes = new Set(keycaps.map(({ code }) => code));
    const omittedCodes = shared
      .map(({ code }) => code)
      .filter((code) => !renderedCodes.has(code));
    expect(omittedCodes).toEqual(['ArrowUp', 'ArrowDown', 'KeyW', 'KeyS']);

    const rows = [...panel.children].map((row) => ({
      keys: [...row.querySelectorAll('kbd')].map(
        (key) => key.textContent?.trim() ?? '',
      ),
      action: row.querySelector('dd')?.textContent?.trim() ?? '',
    }));
    expect(rows).toEqual([
      { keys: ['←', '→', 'A', 'D'], action: '移动挡板' },
      { keys: ['空格', 'Enter'], action: '发球 / 继续' },
      { keys: ['P', 'Esc'], action: '暂停 / 继续' },
      { keys: ['R'], action: '重新开始' },
      { keys: [], action: '在球场上拖动挡板' },
    ]);

    const viewSource = readFileSync(
      join(process.cwd(), 'src', 'games', 'breakout', 'view.ts'),
      'utf8',
    );
    expect(viewSource).toContain('keyboardKeycapFor(');
    expect(viewSource).toContain("keyboardKeycapsFor('breakout')");
    expect(viewSource).toContain('data-code=');
    // Every literal <kbd> must interpolate its label from the shared table; a
    // hard-coded keycap would survive a rendered-output comparison whenever it
    // happens to match the table, so inspect the source template instead.
    const kbdTemplates = [...viewSource.matchAll(/<kbd\b[^>]*>([^<]*)<\/kbd>/g)];
    expect(kbdTemplates.length).toBeGreaterThan(0);
    for (const template of kbdTemplates) {
      const label = template[1] ?? '';
      expect(label, template[0]).toMatch(/^\$\{[A-Za-z_$][A-Za-z0-9_$]*\}$/);
      for (const { keycap } of shared) {
        expect(label, `${template[0]} must not hard-code ${keycap}`).not.toContain(
          keycap,
        );
      }
    }
  });

  it('preserves the life-lost and level-clear announcer messages', async () => {
    const lifeLost = await mount('#/games/breakout?debug=1&seed=99&ball=44,20,0,600');
    advanceUntil('ready');
    expect(requireEngine().state.lives).toBe(2);
    expect(announcerText(lifeLost)).toBe('漏球了，还剩 2 条命');
    closeMounted();

    const levelClear = await mount(LEVELCLEAR_HASH);
    advanceUntil('levelclear');
    expect(announcerText(levelClear)).toBe('第 1 关清空');
  });

  it('walks ready → operation → pause/continue → gameover → replay and settlement actions from the keyboard', async () => {
    const root = await mount(ONE_LIFE_HASH);
    expect(gameRoot(root).dataset.status).toBe('ready');
    const start = primaryButton(root);
    expect(start.textContent?.trim()).toBe('开始游戏');
    expect(document.activeElement).toBe(start);

    const startKey = pressButtonKey(start, 'Enter');
    expect(startKey.defaultPrevented).toBe(false);
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(announcerText(root)).toBe(announcerMessageFor('breakout', 'start'));
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expectFocusNotHidden(root);

    // A gameplay key reaches the scene through the runtime's keyboard bridge.
    const config = runtimeState.configs.at(-1);
    config?.onKeyDown?.(
      new KeyboardEvent('keydown', {
        code: 'ArrowLeft',
        key: 'ArrowLeft',
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(sceneState.calls).toContain('keydown:ArrowLeft');

    // KeyP / Escape route through the scene's onPauseToggle callback.
    sceneState.callbacks?.onPauseToggle?.();
    const runtime = runtimeState.runtimes.at(-1);
    expect(runtime?.pause).toHaveBeenCalled();
    expect(gameRoot(root).dataset.status).toBe('paused');
    expect(textOf(root, 'status')).toBe('已暂停');
    expect(overlayTitle(root)).toBe('已暂停');
    expect(textOf(root, 'overlay-kicker')).toBe('PAUSED');
    expect(textOf(root, 'overlay-body')).toBe(
      '按 P、Esc、空格或点击按钮继续。',
    );
    expect(announcerText(root)).toBe(
      announcerMessageFor('breakout', 'pause'),
    );
    const pausedOverlay = root.querySelector<HTMLElement>(
      '[data-testid="overlay"]',
    );
    expect(pausedOverlay?.hidden).toBe(false);
    const continueButton = primaryButton(root);
    expect(continueButton.textContent?.trim()).toBe('继续游戏');
    expect(document.activeElement).toBe(continueButton);

    const resumeKey = pressButtonKey(continueButton, 'Space');
    expect(resumeKey.defaultPrevented).toBe(false);
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(announcerText(root)).toBe(
      announcerMessageFor('breakout', 'resume'),
    );
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(runtime?.resume).toHaveBeenCalled();
    expectFocusNotHidden(root);

    advanceUntil('gameover');
    expect(gameRoot(root).dataset.status).toBe('gameover');
    expect(announcerText(root)).toBe(announcerMessageFor('breakout', 'end'));
    const replay = primaryButton(root);
    expect(replay.textContent?.trim()).toBe('再来一局');
    expect(document.activeElement).toBe(replay);
    expectFocusNotHidden(root);

    // Settlement actions are focusable and activate with native Enter/Space.
    const save = saveButtons(root)[0];
    const challenge = root.querySelector<HTMLButtonElement>(
      '[data-testid="challenge-button"]',
    );
    expect(save).toBeDefined();
    expect(challenge).not.toBeNull();
    if (!save || !challenge) {
      throw new Error('Expected settlement actions');
    }
    save.focus();
    expect(document.activeElement).toBe(save);
    const saveKey = pressButtonKey(save, 'Enter');
    expect(saveKey.defaultPrevented).toBe(false);
    await vi.waitFor(() => expect(announcerText(root)).toBe('战报已保存'));

    challenge.focus();
    expect(document.activeElement).toBe(challenge);
    const challengeKey = pressButtonKey(challenge, 'Enter');
    expect(challengeKey.defaultPrevented).toBe(false);
    const challengeStatus = root.querySelector<HTMLElement>(
      '[data-testid="challenge-settlement-status"]',
    );
    await vi.waitFor(() =>
      expect(challengeStatus?.textContent?.trim() ?? '').not.toBe(''),
    );

    replay.focus();
    expect(document.activeElement).toBe(replay);
    const replayKey = pressButtonKey(replay, 'Enter');
    expect(replayKey.defaultPrevented).toBe(false);
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(announcerText(root)).toBe(announcerMessageFor('breakout', 'start'));
    expect(saveButtons(root)).toHaveLength(0);
    expect(challengeActions(root)).toHaveLength(0);
    expectFocusNotHidden(root);
  });

  it('resumes a KeyP / Escape pause through the scene callback and notifies the scene and runtime', async () => {
    const root = await mount(ONE_LIFE_HASH);
    pressButtonKey(primaryButton(root), 'Enter');
    const runtime = runtimeState.runtimes.at(-1);
    const config = runtimeState.configs.at(-1);
    sceneState.calls.length = 0;
    clearPlayedEvents();

    sceneState.callbacks?.onPauseToggle?.();
    expect(gameRoot(root).dataset.status).toBe('paused');
    expect(runtime?.pause).toHaveBeenCalledTimes(1);
    expect(sceneState.calls).toContain('setPaused:true');
    expect(announcerText(root)).toBe(announcerMessageFor('breakout', 'pause'));
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(false);
    expect(document.activeElement).toBe(primaryButton(root));

    // Paused runtime frames must not advance the scene.
    config?.onUpdate?.(2_000, 16);
    expect(sceneState.calls.filter((call) => call.startsWith('update:'))).toEqual(
      [],
    );

    // A second KeyP / Escape toggle resumes without restarting the round.
    const resumesBefore = runtime?.resume.mock.calls.length ?? 0;
    sceneState.callbacks?.onPauseToggle?.();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(runtime?.resume.mock.calls.length).toBe(resumesBefore + 1);
    expect(sceneState.calls).toContain('setPaused:false');
    expect(announcerText(root)).toBe(announcerMessageFor('breakout', 'resume'));
    // Resuming only unlocks audio and announces; it must not replay start.
    expect(playedEvents()).toEqual([]);
    expect(
      root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expectFocusNotHidden(root);

    // Running frames reach the scene again.
    config?.onUpdate?.(2_016, 16);
    expect(sceneState.calls).toContain('update:2016:16');
  });

  it('keeps a view-paused round paused across focus and visibility wake-ups', async () => {
    const root = await mount(ONE_LIFE_HASH);
    pressButtonKey(primaryButton(root), 'Enter');
    const runtime = runtimeState.runtimes.at(-1);
    sceneState.callbacks?.onPauseToggle?.();
    expect(gameRoot(root).dataset.status).toBe('paused');
    expect(sceneState.calls).toContain('setPaused:true');
    const resumesBefore = runtime?.resume.mock.calls.length ?? 0;

    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hidden = false;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    try {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
      expect(runtime?.resume.mock.calls.length).toBe(resumesBefore);
      expect(gameRoot(root).dataset.status).toBe('paused');

      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(runtime?.resume.mock.calls.length).toBe(resumesBefore);
      expect(gameRoot(root).dataset.status).toBe('paused');
      expect(announcerText(root)).toBe(
        announcerMessageFor('breakout', 'pause'),
      );
      expect(sceneState.calls.at(-1)).toBe('setPaused:true');
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        Reflect.deleteProperty(document, 'hidden');
      }
    }
  });

  it('announces a fresh restart after pause → restart, button restart or difficulty switch', async () => {
    const root = await mount(ONE_LIFE_HASH);
    pressButtonKey(primaryButton(root), 'Enter');
    const pause = (): void => {
      sceneState.callbacks?.onPauseToggle?.();
      expect(gameRoot(root).dataset.status).toBe('paused');
      expect(announcerText(root)).toBe(
        announcerMessageFor('breakout', 'pause'),
      );
    };

    // KeyR / scene onRestart while paused.
    pause();
    sceneState.callbacks?.onRestart?.();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(requireEngine().state.score).toBe(0);
    expect(announcerText(root)).toBe(
      announcerMessageFor('breakout', 'restart'),
    );
    expectFocusNotHidden(root);

    // Operation-panel restart button while paused.
    pause();
    const restart = root.querySelector<HTMLButtonElement>(
      '[data-testid="restart-button"]',
    );
    expect(restart).not.toBeNull();
    restart?.click();
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(announcerText(root)).toBe(
      announcerMessageFor('breakout', 'restart'),
    );
    expectFocusNotHidden(root);

    // Difficulty switch while paused resets to a fresh ready round.
    pause();
    const easy = difficultyButtons(root).find(
      (button) => button.dataset.difficulty === 'easy',
    );
    if (!easy) {
      throw new Error('Expected the easy difficulty button');
    }
    easy.click();
    expect(gameRoot(root).dataset.status).toBe('ready');
    expect(primaryButton(root).textContent?.trim()).toBe('开始游戏');
    expect(announcerText(root)).toBe(
      announcerMessageFor('breakout', 'restart'),
    );
    expectFocusNotHidden(root);

    const startKey = pressButtonKey(primaryButton(root), 'Enter');
    expect(startKey.defaultPrevented).toBe(false);
    expect(gameRoot(root).dataset.status).toBe('running');
    expect(announcerText(root)).toBe(announcerMessageFor('breakout', 'start'));
  });

  it('focuses the resume primary and activates both resume buttons from the keyboard', async () => {
    const store = new MemoryStore();
    const first = await mount(READY_HASH, store);
    const start = primaryButton(first);
    expect(document.activeElement).toBe(start);
    pressButtonKey(start, 'Enter');
    expect(gameRoot(first).dataset.status).toBe('running');
    closeMounted();

    const reloaded = await mount(READY_HASH, store);
    const resume = primaryButton(reloaded);
    const discard = reloaded.querySelector<HTMLButtonElement>(
      '[data-testid="run-discard"]',
    );
    expect(resume.dataset.testid).toBe('run-resume');
    expect(resume.textContent?.trim()).toBe('继续上一局');
    expect(document.activeElement).toBe(resume);
    expect(discard).not.toBeNull();
    expect(discard?.hidden).toBe(false);
    expect(discard?.tabIndex).toBe(0);

    if (!discard) {
      throw new Error('Expected the discard button');
    }
    discard.focus();
    expect(document.activeElement).toBe(discard);
    const discardKey = pressButtonKey(discard, 'Space');
    expect(discardKey.defaultPrevented).toBe(false);
    expect(gameRoot(reloaded).dataset.status).toBe('running');
    expect(announcerText(reloaded)).toBe(
      announcerMessageFor('breakout', 'start'),
    );
    expectFocusNotHidden(reloaded);
    closeMounted();

    const resumed = await mount(READY_HASH, store);
    const resumePrimary = primaryButton(resumed);
    expect(resumePrimary.textContent?.trim()).toBe('继续上一局');
    expect(document.activeElement).toBe(resumePrimary);
    const resumeKey = pressButtonKey(resumePrimary, 'Enter');
    expect(resumeKey.defaultPrevented).toBe(false);
    expect(gameRoot(resumed).dataset.status).toBe('running');
    expect(announcerText(resumed)).toBe(
      announcerMessageFor('breakout', 'resume'),
    );
    expect(
      resumed.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(
      resumed.querySelector<HTMLElement>('[data-testid="run-discard"]')?.hidden,
    ).toBe(true);
    expectFocusNotHidden(resumed);
  });

  it('restores focus to the ready primary when a saved round cannot be restored', async () => {
    const store = new MemoryStore();
    const first = await mount(READY_HASH, store);
    pressButtonKey(primaryButton(first), 'Enter');
    closeMounted();

    const reloaded = await mount(READY_HASH, store);
    const resumePrimary = primaryButton(reloaded);
    expect(resumePrimary.textContent?.trim()).toBe('继续上一局');
    expect(document.activeElement).toBe(resumePrimary);

    const restore = vi
      .spyOn(BreakoutEngine, 'fromSnapshot')
      .mockImplementationOnce(() => {
        throw new Error('corrupt snapshot');
      });
    try {
      const resumeKey = pressButtonKey(resumePrimary, 'Enter');
      expect(resumeKey.defaultPrevented).toBe(false);
    } finally {
      restore.mockRestore();
    }

    const fallback = primaryButton(reloaded);
    expect(fallback.textContent?.trim()).toBe('开始游戏');
    expect(gameRoot(reloaded).dataset.status).toBe('ready');
    expect(document.activeElement).toBe(fallback);
    expect(store.getItem('playground:v1:breakout.run')).toBeNull();
    expectFocusNotHidden(reloaded);
  });

  it('reaches every difficulty button and activates it with the keyboard', async () => {
    const root = await mount(READY_HASH);
    const buttons = difficultyButtons(root);
    expect(buttons.map((button) => button.dataset.difficulty)).toEqual([
      'easy',
      'normal',
      'hard',
    ]);
    for (const button of buttons) {
      expect(button.tabIndex).toBe(0);
      button.focus();
      expect(document.activeElement).toBe(button);
    }

    const hard = buttons.find((button) => button.dataset.difficulty === 'hard');
    const easy = buttons.find((button) => button.dataset.difficulty === 'easy');
    if (!hard || !easy) {
      throw new Error('Expected difficulty buttons');
    }
    hard.focus();
    const hardKey = pressButtonKey(hard, 'Enter');
    expect(hardKey.defaultPrevented).toBe(true);
    expect(hard.getAttribute('aria-pressed')).toBe('true');
    expect(requireEngine().state).toMatchObject({
      status: 'ready',
      lives: 2,
      ballSpeed: 380,
    });

    easy.focus();
    const easyKey = pressButtonKey(easy, 'Space');
    expect(easyKey.defaultPrevented).toBe(true);
    expect(easy.getAttribute('aria-pressed')).toBe('true');
    expect(requireEngine().state).toMatchObject({
      status: 'ready',
      lives: 5,
      ballSpeed: 280,
    });
    expectFocusNotHidden(root);
  });
});

/** Minimal gamepad runtime double for the shared view subscription wiring. */
class FakeBreakoutGamepadRuntime implements GamepadRuntime {
  connected: readonly number[] = [];
  connectedReads = 0;
  readonly subscriptions = new Map<
    GamepadListener,
    GamepadSubscriptionOptions | undefined
  >();
  readonly unsubscribed: GamepadListener[] = [];

  subscribe(
    listener: GamepadListener,
    options?: GamepadSubscriptionOptions,
  ): () => void {
    this.subscriptions.set(listener, options);
    return () => {
      this.unsubscribed.push(listener);
      this.subscriptions.delete(listener);
    };
  }

  isPressed(): boolean {
    return false;
  }

  pressedActions(): readonly GamepadAction[] {
    return [];
  }

  connectedIndices(): readonly number[] {
    this.connectedReads += 1;
    return this.connected;
  }

  destroy(): void {
    this.subscriptions.clear();
  }

  emit(event: GamepadEvent): void {
    for (const listener of this.subscriptions.keys()) {
      listener(event);
    }
  }
}

describe('breakout shared view skeleton wiring', () => {
  const viewSource = readFileSync(
    join(process.cwd(), 'src', 'games', 'breakout', 'view.ts'),
    'utf8',
  );

  function closeMounted(): void {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
  }

  // Explanatory guard only: runtime behaviour of the shared skeleton is covered
  // by the settlement, best-score, resume, difficulty and gamepad tests in this
  // file and gamepad.test.ts.
  it('drops the local duplicate implementations already owned by the shared module', () => {
    for (const removed of [
      'function ensureSettlementActions',
      'function clearSettlementActions',
      'function readAchievementSnapshot',
      'function persistBestScore',
      'function applyBestScoreWrite',
      'function syncGamepadHint',
      'function onGamepadEvent',
      'function syncDifficultySelector',
      'function difficultyButtonsHtml',
      'function debugWindow',
      'function readDebugInt',
      'function openingSeed',
      'interface BreakoutDebugWindow',
      'DIFFICULTY_LABELS',
      'new AbortController()',
      'onMountAbort',
      'controller.abort',
      'unsubscribeGamepad',
      'disposeGamepadView',
      'services.gamepad.subscribe',
      'debugWindow',
      '__playground',
      'readRunSave(',
      'writeRunSave(',
      'clearRunSave(',
      'recordBestScore(',
      'createAchievementSettlement(',
      'createChallengeSettlement(',
      'createReportSaveAction(',
      'toReportSummary(',
      'const VIEW_HTML',
      '<section class="breakout-game"',
      '<div class="game-heading">',
      '<div class="game-heading-copy">',
      '<dl class="breakout-hud"',
      '<div class="breakout-stat">',
      '<div class="panel-card',
      '<p class="panel-kicker">',
      '<div class="breakout-overlay"',
      '<div class="breakout-overlay-card">',
      '<p class="breakout-overlay-body"',
      '<div class="breakout-overlay-actions"',
      '<p class="sr-only" data-testid="announcer"',
    ]) {
      expect(viewSource).not.toContain(removed);
    }
  });

  it('wires the page templates, difficulty, gamepad and lifecycle helpers to the shared modules', () => {
    for (const name of [
      'announcerHtml',
      'connectGamepadView',
      'difficultyButtonsHtml',
      'gameHeadingHtml',
      'gameOverlayHtml',
      'gamePageShellHtml',
      'panelCardHtml',
    ]) {
      expect(viewSource).toMatch(
        new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '\\.\\./game-view-shared';`),
      );
    }
    for (const name of [
      'createMountSignal',
      'installDebugApi',
      'resolveDebugInt',
      'resolveOpeningSeed',
    ]) {
      expect(viewSource).toMatch(
        new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '\\.\\./view-runtime';`),
      );
    }
    expect(viewSource).toMatch(
      /debugEnabled\(\)\s*\?\s*resolveDebugInt\(debugParams\(\)\.get\('seed'\), 0, 0xffff_ffff\)\s*:\s*undefined/,
    );
    expect(viewSource).toContain(
      "'button button--ghost breakout-difficulty__button'",
    );
    expect(viewSource).toContain(
      'const [listenerSignal, disposeListenerSignal] = createMountSignal(mountSignal);',
    );
    expect(viewSource).toMatch(
      /connectGamepadView\(\s*createGamepadView\([\s\S]*?services\.gamepad,\s*'breakout',\s*listenerSignal,\s*\);/,
    );
    expect(viewSource).toContain('installDebugApi<BreakoutDebugApi>(');
  });

  it('subscribes through connectGamepadView and tears down on abort and destroy', async () => {
    expect(gamepadHintFor('breakout')).not.toBeNull();
    window.location.hash = '#/games/breakout?debug=1';
    const root = document.createElement('div');
    document.body.append(root);
    const runtime = new FakeBreakoutGamepadRuntime();
    runtime.connected = [0];
    const controller = new AbortController();
    const handle = await mountBreakout(
      root,
      createServices(new MemoryStore(), new RecordingAudio(), runtime),
      controller.signal,
    );
    try {
      expect([...runtime.subscriptions.values()]).toEqual([
        { gameId: 'breakout' },
      ]);
      expect(runtime.connectedReads).toBe(1);
      const hints = () =>
        root.querySelectorAll<HTMLElement>('[data-testid="gamepad-hint"]');
      expect(hints()).toHaveLength(1);
      expect(hints()[0]?.textContent?.trim()).toBe(gamepadHintFor('breakout'));
      expect(
        hints()[0]?.previousElementSibling?.classList.contains('breakout-hint'),
      ).toBe(true);

      // Route abort stops the gamepad subscription and removes its hint even
      // before the shell calls destroy on the returned handle.
      controller.abort();
      expect(runtime.subscriptions.size).toBe(0);
      expect(runtime.unsubscribed).toHaveLength(1);
      expect(hints()).toHaveLength(0);
      runtime.emit({
        type: 'connection',
        index: 0,
        connected: false,
        connectedIndices: [],
      });
      expect(hints()).toHaveLength(0);
    } finally {
      handle.destroy();
      root.remove();
    }
    expect(runtime.unsubscribed).toHaveLength(1);
  });

  it('stops DOM listeners when the mount signal aborts before destroy', async () => {
    window.location.hash = '#/games/breakout?debug=1';
    const root = document.createElement('div');
    document.body.append(root);
    const controller = new AbortController();
    const handle = await mountBreakout(
      root,
      createServices(new MemoryStore()),
      controller.signal,
    );
    const runtime = runtimeState.runtimes.at(-1);
    if (!runtime) {
      throw new Error('Expected a Breakout Canvas 2D runtime');
    }
    try {
      controller.abort();
      const pauses = runtime.pause.mock.calls.length;
      const resumes = runtime.resume.mock.calls.length;
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      expect(runtime.pause).toHaveBeenCalledTimes(pauses);
      expect(runtime.resume).toHaveBeenCalledTimes(resumes);
    } finally {
      handle.destroy();
      root.remove();
    }
  });

  it('installs the debug seam through installDebugApi and clears only its own mount', async () => {
    vi.stubEnv('DEV', false);
    const seam = () =>
      (window as unknown as { __playground?: { gameId?: string } }).__playground;
    const signal = () => new AbortController().signal;
    const roots: HTMLElement[] = [];
    const handles: GameHandle[] = [];
    try {
      window.location.hash = '#/games/breakout';
      const plainRoot = document.createElement('div');
      roots.push(plainRoot);
      document.body.append(plainRoot);
      const plainHandle = await mountBreakout(
        plainRoot,
        createServices(new MemoryStore()),
        signal(),
      );
      handles.push(plainHandle);
      expect(seam()).toBeUndefined();
      plainHandle.destroy();
      handles.pop();
      plainRoot.remove();

      window.location.hash = '#/games/breakout?debug=1';
      const firstRoot = document.createElement('div');
      const secondRoot = document.createElement('div');
      roots.push(firstRoot, secondRoot);
      document.body.append(firstRoot, secondRoot);
      const firstHandle = await mountBreakout(
        firstRoot,
        createServices(new MemoryStore()),
        signal(),
      );
      handles.push(firstHandle);
      const firstApi = seam();
      expect(firstApi?.gameId).toBe('breakout');
      const secondHandle = await mountBreakout(
        secondRoot,
        createServices(new MemoryStore()),
        signal(),
      );
      handles.push(secondHandle);
      const secondApi = seam();
      expect(secondApi?.gameId).toBe('breakout');
      expect(secondApi).not.toBe(firstApi);

      firstHandle.destroy();
      handles.pop();
      expect(seam()).toBe(secondApi);
      secondHandle.destroy();
      handles.pop();
      expect(seam()).toBeUndefined();
    } finally {
      for (const handle of handles) {
        handle.destroy();
      }
      for (const root of roots) {
        root.remove();
      }
      vi.unstubAllEnvs();
    }
  });

  it('keeps debug step bounds and ignores whitespace-only step counts', async () => {
    const zero = await mount('#/games/breakout?debug=1&steps=0');
    primaryButton(zero).click();
    expect(sceneState.fixedSteps).toEqual([0]);
    closeMounted();

    sceneState.fixedSteps.length = 0;
    const blank = await mount('#/games/breakout?debug=1&steps=%20');
    primaryButton(blank).click();
    expect(sceneState.fixedSteps).toEqual([]);
    closeMounted();

    sceneState.fixedSteps.length = 0;
    const over = await mount('#/games/breakout?debug=1&steps=100001');
    primaryButton(over).click();
    expect(sceneState.fixedSteps).toEqual([]);
  });

  it('resolves debug seeds through the shared parser including trim fallback', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(0);
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    const freshSeed = Math.floor(0.25 * 0xffffffff) >>> 0;

    await mount('#/games/breakout?debug=1&seed=%20');
    expect(debugState().seed).toBe(freshSeed);
    closeMounted();

    await mount('#/games/breakout?debug=1&seed=%2099%20');
    expect(debugState().seed).toBe(99);
    closeMounted();

    await mount('#/games/breakout?debug=1&seed=4294967296');
    expect(debugState().seed).toBe(freshSeed);
  });

  it('parses debug bricks, ball and level while ignoring out-of-range overrides', async () => {
    await mount(
      '#/games/breakout?debug=1&seed=99&level=2&lives=99&speed=700&bricks=0,0;0,0;2,3&ball=100,200,0,-300',
    );
    const parsed = debugState();
    expect(parsed.status).toBe('running');
    expect(parsed.level).toBe(2);
    expect(parsed.lives).toBe(DEFAULT_BREAKOUT_CONFIG.lives);
    expect(parsed.ballSpeed).toBe(
      DEFAULT_BREAKOUT_CONFIG.ballSpeed + DEFAULT_BREAKOUT_CONFIG.ballSpeedGain,
    );
    expect(parsed.ball).toMatchObject({ x: 100, y: 200, vx: 0, vy: -300 });
    expect(parsed.bricks.map((brick) => [brick.row, brick.col])).toEqual([
      [0, 0],
      [2, 3],
    ]);
    closeMounted();

    await mount('#/games/breakout?debug=1&bricks=0,0;0&ball=100,200,0');
    const malformed = debugState();
    expect(malformed.status).toBe('ready');
    expect(malformed.level).toBe(1);
    expect(malformed.bricks).toHaveLength(
      DEFAULT_BREAKOUT_CONFIG.brickColumns *
        DEFAULT_BREAKOUT_CONFIG.brickRows,
    );
    closeMounted();

    await mount('#/games/breakout?debug=1&bricks=8,0&ball=100,200,0,0');
    const invalidBall = debugState();
    expect(invalidBall.status).toBe('ready');
    expect(invalidBall.bricks).toHaveLength(
      DEFAULT_BREAKOUT_CONFIG.brickColumns *
        DEFAULT_BREAKOUT_CONFIG.brickRows,
    );
  });

  it('keeps the terminal settlement action DOM order save -> challenge -> achievement', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store);
    const root = await mount(GAMEOVER_HASH, store);
    advanceUntil('gameover');

    const actions = root.querySelector<HTMLElement>(
      '[data-testid="overlay-actions"]',
    );
    const settlement = [...(actions?.children ?? [])].filter(
      (child) =>
        !child.matches(
          '[data-action="primary"], [data-testid="run-discard"]',
        ),
    );
    const save = saveButtons(root)[0];
    expect(save).toBeDefined();
    expect(settlement[0]?.contains(save ?? null)).toBe(true);
    expect(settlement[1]).toBe(challengeActions(root)[0]);
    expect(settlement[2]).toBe(achievementFeedback(root)[0]);
    expect(settlement).toHaveLength(3);
  });
});

describe('breakout shared page template wiring', () => {
  const READY_HASH = '#/games/breakout?debug=1&seed=99';

  it('composes the page shell, heading, cards, overlay and announcer through the shared helpers', async () => {
    await mount(READY_HASH);

    expect(sharedTemplateCalls.shell).toEqual([
      expect.objectContaining({
        className: 'breakout-game',
        testId: 'breakout-game',
        status: 'loading',
        headingHtml: expect.stringContaining('打砖块'),
        contentHtml: expect.stringContaining(
          'data-testid="breakout-stage"',
        ),
      }),
    ]);
    expect(sharedTemplateCalls.heading).toEqual([
      {
        prefix: 'breakout',
        eyebrow: '2D · 街机 · Canvas 2D',
        title: '打砖块',
        englishTitle: 'Breakout',
        stats: [
          { label: '得分', value: '0', testId: 'score' },
          { label: '生命', value: '3', testId: 'lives' },
          { label: '关卡', value: '1', testId: 'level' },
          { label: '最高分', value: '0', testId: 'best' },
        ],
      },
    ]);
    expect(sharedTemplateCalls.panel).toEqual([
      expect.objectContaining({ kicker: 'CONTROLS', title: '操作' }),
      expect.objectContaining({
        kicker: 'DIFFICULTY',
        title: '难度',
        className: 'breakout-difficulty',
        titleId: 'breakout-difficulty-title',
      }),
      expect.objectContaining({ kicker: 'STATUS', title: '本局' }),
    ]);
    expect(sharedTemplateCalls.overlay).toEqual([
      expect.objectContaining({
        prefix: 'breakout',
        kicker: 'LOADING',
        title: '正在准备球场',
        body: '引擎加载中，马上开始。',
        actionsHtml: expect.stringContaining('data-testid="run-discard"'),
      }),
    ]);
    expect(sharedTemplateCalls.announcer).toBe(1);
  });

  it('keeps the rendered heading, cards, overlay and announcer DOM contract', async () => {
    const root = await mount(READY_HASH);

    const shell = root.querySelector<HTMLElement>(
      '[data-testid="breakout-game"]',
    );
    expect(shell?.tagName).toBe('SECTION');
    expect(shell?.className).toBe('breakout-game');
    expect(
      [...(shell?.children ?? [])].map((child) => child.className),
    ).toEqual(['game-heading', 'breakout-layout']);

    const heading = root.querySelector<HTMLElement>('.game-heading');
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
    ).toBe('2D · 街机 · Canvas 2D');
    expect(
      heading?.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim(),
    ).toBe('打砖块 Breakout');
    const hud = heading?.querySelector<HTMLElement>('.breakout-hud');
    expect(hud?.getAttribute('aria-label')).toBe('游戏数据');
    const stats = [
      ...(hud?.querySelectorAll<HTMLElement>('.breakout-stat') ?? []),
    ].map((stat) => ({
      label: stat.querySelector('dt')?.textContent?.trim() ?? '',
      testId: stat.querySelector('dd')?.dataset.testid ?? '',
      value: stat.querySelector('dd')?.textContent?.trim() ?? '',
    }));
    expect(stats).toEqual([
      { label: '得分', testId: 'score', value: '0' },
      { label: '生命', testId: 'lives', value: '3' },
      { label: '关卡', testId: 'level', value: '1' },
      { label: '最高分', testId: 'best', value: '0' },
    ]);

    const panel = root.querySelector<HTMLElement>('aside.breakout-panel');
    expect(panel?.getAttribute('aria-label')).toBe('操作与状态');
    const cards = [...(panel?.children ?? [])].filter((child) =>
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
    expect(difficulty?.className).toBe('panel-card breakout-difficulty');
    expect(difficulty?.querySelector('h2')?.id).toBe(
      'breakout-difficulty-title',
    );
    expect(difficulty?.getAttribute('aria-labelledby')).toBe(
      'breakout-difficulty-title',
    );
    expect(
      difficulty?.querySelector(
        '[data-testid="difficulty-selector"][role="group"][aria-label="难度"]',
      ),
    ).not.toBeNull();

    const overlay = root.querySelector<HTMLElement>(
      '.breakout-stage > [data-testid="overlay"]',
    );
    expect(overlay?.className).toBe('breakout-overlay');
    expect(overlay?.getAttribute('role')).toBe('group');
    expect(overlay?.getAttribute('aria-labelledby')).toBe(
      'breakout-overlay-title',
    );
    expect(overlay?.querySelector('.breakout-overlay-card')).not.toBeNull();
    expect(
      overlay?.querySelector('[data-testid="overlay-title"]')?.id,
    ).toBe('breakout-overlay-title');
    expect(
      overlay?.querySelector('[data-testid="overlay-kicker"]')?.className,
    ).toBe('panel-kicker');
    expect(
      overlay?.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.className,
    ).toBe('breakout-overlay-body');
    const overlayScore = overlay?.querySelector<HTMLElement>(
      '[data-testid="overlay-score"]',
    );
    expect(overlayScore?.className).toBe('breakout-overlay-score');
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
    expect(actionButtons[1]?.hidden).toBe(true);

    const announcer = root.querySelector<HTMLElement>(
      '[data-testid="announcer"]',
    );
    expect(announcer?.tagName).toBe('P');
    expect(announcer?.className).toBe('sr-only');
    expect(announcer?.getAttribute('aria-live')).toBe('polite');
    expect(announcer?.parentElement).toBe(panel);
    expect(panel?.lastElementChild).toBe(announcer);
    expect(
      announcer?.previousElementSibling?.classList.contains('breakout-hint'),
    ).toBe(true);
  });
});
