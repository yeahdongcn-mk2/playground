// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService, type SoundEvent } from '../../core/audio';
import type {
  GamepadActionEvent,
  GamepadEvent,
  GamepadListener,
  GamepadRuntime,
  GamepadSubscriptionOptions,
} from '../../core/gamepad';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import { StorageService, type KeyValueStore } from '../../core/storage';
import { decodeChallengeLink } from '../../share/challenge-link';
import { ACHIEVEMENT_PROGRESS_STORAGE_KEY } from '../../share/achievements';
import {
  GHOST_MAX_INPUTS,
  validateGhostRun,
  type GhostAction,
  type GhostRun,
} from '../../share/ghost-contract';
import { decodeGhostLink } from '../../share/ghost-link';
import { createGhostLedger, GHOST_LEDGER_STORAGE_KEY } from '../../share/ghost-ledger';
import { gamepadHintFor, type GamepadAction } from '../../share/gamepad-controls';
import {
  keyboardActionForCode,
  keyboardKeycapsFor,
} from '../../share/keyboard-controls';
import { RUN_SAVE_MAX_BYTES } from '../../share/run-save';
import { dailyGameId, dailySeed } from '../../share/daily';
import {
  createDailyRecords,
  DAILY_RECORD_STORAGE_KEY,
} from '../../share/daily-record';
import type { ReportCard } from '../../share/report-card';
import { formatReportTimeLabel } from '../../share/report-time';
import {
  createReportHistory,
  type ReportHistoryEntry,
} from '../../share/report-history';
import { findGame } from '../registry';
import {
  FIRST_TELEGRAPH_TICKS,
  FIXED_STEP_MS,
  MAX_HITS,
  MOMENTUM_FOR_BREAK,
  RECOVERY_TICKS,
  TELEGRAPH_TICKS,
  ZhenShaEngine,
  type ZhenShaAction,
} from './engine';
import { GhostReplayError } from './ghost';
import { createGhostSession } from './ghost-session';
import { ALL_ACHIEVEMENTS_UNLOCKED_TEXT } from '../achievement-settlement';
import { zhenShaGame } from './index';
import {
  HOLD_TO_CHARGE_MS,
  MAX_PERSISTED_DUEL_EVENTS,
  mountZhenSha,
  type ZhenShaDebugApiWithSettlement,
  type ZhenShaDebugStateWithSettlement,
} from './zhen-sha-view';
import type { ZhenShaDebugWindow } from './debug';
import {
  formatSettlementElapsed,
  SETTLEMENT_HEIGHT,
  SETTLEMENT_WIDTH,
} from './settlement';
import {
  TUTORIAL_DONE,
  TUTORIAL_FIRST_TELEGRAPH_TICKS,
  TUTORIAL_HINT_TEXT,
  TUTORIAL_STORAGE_KEY,
} from './tutorial';

/**
 * Controllable failure injected into the ghost session's `finishLocal`, so the
 * settlement's contract-error boundary can be exercised directly. The default
 * is `null`, leaving every other test on the real session behaviour.
 */
const ghostFinishError = vi.hoisted(() => ({ current: null as unknown }));

type SettlementExtraFactory = (context: {
  readonly state: {
    readonly status: 'won' | 'lost';
    readonly settlement: {
      readonly elapsedMs: number;
      readonly perfects: number;
    };
  };
  readonly settledAt: Date;
}) => unknown;

/** The view's settlement extra-action wiring captured from the shared controller. */
const settlementExtraActions = vi.hoisted(() => ({
  current: null as SettlementExtraFactory | null,
  recoverable: null as ((error: unknown) => boolean) | null,
}));

vi.mock('./ghost-session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ghost-session')>();
  return {
    ...actual,
    createGhostSession: (
      options?: Parameters<typeof actual.createGhostSession>[0],
    ) => {
      const session = actual.createGhostSession(options);
      return new Proxy(session, {
        get(target, property) {
          if (
            property === 'finishLocal' &&
            ghostFinishError.current !== null
          ) {
            const error = ghostFinishError.current;
            return () => {
              throw error;
            };
          }
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    },
  };
});

vi.mock('../game-view-shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../game-view-shared')>();
  return {
    ...actual,
    createSettlementActions: (...args: unknown[]) => {
      const options = args[6] as
        | {
            createExtraActions?: unknown;
            isRecoverableExtraActionError?: unknown;
          }
        | undefined;
      if (typeof options?.createExtraActions === 'function') {
        settlementExtraActions.current =
          options.createExtraActions as SettlementExtraFactory;
      }
      if (typeof options?.isRecoverableExtraActionError === 'function') {
        settlementExtraActions.recoverable =
          options.isRecoverableExtraActionError as (error: unknown) => boolean;
      }
      return (
        actual.createSettlementActions as (...params: unknown[]) => unknown
      )(...args);
    },
  };
});

/**
 * Explicit budget for the long-input recording and ghost-replay cases. These
 * drive thousands of synchronous inputs or exchanges through the real debug
 * seam, settling and persisting the run on each input, so a loaded host can
 * exceed Vitest's default 5000ms budget even when the behaviour is correct.
 * Their assertions and production budgets are unchanged; this only widens how
 * long each case may take.
 */
const LONG_DUEL_CASE_TIMEOUT_MS = 30_000;

class MemoryStore implements KeyValueStore {
  private readonly values = new Map<string, string>();

  /** Every key written, so tests can prove one settlement writes only once. */
  readonly writes: string[] = [];

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.writes.push(key);
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  /** Copy of every stored pair, for byte-for-byte comparisons of unrelated keys. */
  dump(): Map<string, string> {
    return new Map(this.values);
  }
}

interface TestServices extends GameServices {
  readonly store: MemoryStore;
}

/**
 * Existing view tests run as a returning player (`tutorialDone`), so they keep
 * the original 180-tick opening. First-visit tests pass `false`.
 */
function createServices(reduceMotion = false, tutorialDone = true): TestServices {
  const store = new MemoryStore();
  const storage = new StorageService(store);
  if (tutorialDone) {
    storage.set(TUTORIAL_STORAGE_KEY, TUTORIAL_DONE);
  }
  return { storage, audio: new AudioService(storage), reduceMotion, store };
}

interface QuadraticCurveCall {
  readonly controlX: number;
  readonly controlY: number;
  readonly x: number;
  readonly y: number;
}

interface FakeContext {
  readonly calls: string[];
  readonly quadraticCurves: QuadraticCurveCall[];
  /** Every string passed to fillText, so the seal readout can be asserted. */
  readonly texts: string[];
  /** `strokeStyle` captured at each `stroke()` call, in call order. */
  readonly strokeStyles: string[];
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  globalAlpha: number;
  lineCap: string;
  lineJoin: string;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  save: () => void;
  restore: () => void;
  scale: () => void;
  clearRect: () => void;
  fillRect: () => void;
  strokeRect: () => void;
  beginPath: () => void;
  arc: () => void;
  fill: () => void;
  stroke: () => void;
  closePath: () => void;
  moveTo: () => void;
  lineTo: () => void;
  quadraticCurveTo: (controlX: number, controlY: number, x: number, y: number) => void;
  fillText: (text: string) => void;
}

/** Minimal 2D context stub: records every call so the test can prove drawing ran. */
function createFakeContext(): FakeContext {
  const calls: string[] = [];
  const quadraticCurves: QuadraticCurveCall[] = [];
  const texts: string[] = [];
  const strokeStyles: string[] = [];
  const record =
    (name: string) =>
    (): void => {
      calls.push(name);
    };
  const context: FakeContext = {
    calls,
    quadraticCurves,
    texts,
    strokeStyles,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '10px serif',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save: record('save'),
    restore: record('restore'),
    scale: record('scale'),
    clearRect: record('clearRect'),
    fillRect: record('fillRect'),
    strokeRect: record('strokeRect'),
    beginPath: record('beginPath'),
    arc: record('arc'),
    fill: record('fill'),
    stroke: () => {
      calls.push('stroke');
      strokeStyles.push(context.strokeStyle);
    },
    closePath: record('closePath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    quadraticCurveTo: (controlX, controlY, x, y) => {
      calls.push('quadraticCurveTo');
      quadraticCurves.push({ controlX, controlY, x, y });
    },
    fillText: (value: string): void => {
      calls.push('fillText');
      texts.push(value);
    },
  };
  return context;
}

const canvasContexts = new WeakMap<HTMLCanvasElement, FakeContext>();

/** One fake 2D context per canvas, so a test can tell the seal from the scene. */
function contextFor(canvas: HTMLCanvasElement): FakeContext {
  let context = canvasContexts.get(canvas);
  if (context === undefined) {
    context = createFakeContext();
    canvasContexts.set(canvas, context);
  }
  return context;
}

const ORIGINAL_REQUEST_ANIMATION_FRAME = Object.getOwnPropertyDescriptor(
  window,
  'requestAnimationFrame',
);
const ORIGINAL_CANCEL_ANIMATION_FRAME = Object.getOwnPropertyDescriptor(
  window,
  'cancelAnimationFrame',
);
const ORIGINAL_GET_CONTEXT = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);
const ORIGINAL_POINTER_EVENT = Object.getOwnPropertyDescriptor(window, 'PointerEvent');

let frameNow = 0;
let nextRafId = 1;
let pendingFrames = new Map<number, FrameRequestCallback>();

function installFrameStub(): void {
  frameNow = 0;
  nextRafId = 1;
  pendingFrames = new Map();
  Object.defineProperty(window, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: (callback: FrameRequestCallback): number => {
      const id = nextRafId;
      nextRafId += 1;
      pendingFrames.set(id, callback);
      return id;
    },
  });
  Object.defineProperty(window, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: (id: number): void => {
      pendingFrames.delete(id);
    },
  });
}

/** Run every frame callback queued right now with an advanced timestamp. */
function flushFrame(deltaMs = 1000 / 60): void {
  frameNow += deltaMs;
  const callbacks = [...pendingFrames.values()];
  pendingFrames.clear();
  for (const callback of callbacks) {
    callback(frameNow);
  }
}

function advanceMs(ms: number): void {
  let remaining = ms;
  while (remaining > 1e-9) {
    const chunk = Math.min(250, remaining);
    flushFrame(chunk);
    remaining -= chunk;
  }
}

/**
 * Advance exactly `ticks` fixed steps. The tiny epsilon beats floating-point
 * accumulation so a 180-tick schedule really lands on impact tick 180.
 */
function advanceTicks(ticks: number): void {
  advanceMs(ticks * FIXED_STEP_MS + 1e-6);
}

function primeLoop(): void {
  flushFrame(0);
}

class MinimalPointerEvent extends MouseEvent {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly isPrimary: boolean;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'mouse';
    this.isPrimary = init.isPrimary ?? true;
  }
}

function installPointerEventFallback(): void {
  if (typeof window.PointerEvent !== 'function') {
    Object.defineProperty(window, 'PointerEvent', {
      configurable: true,
      writable: true,
      value: MinimalPointerEvent as unknown as typeof PointerEvent,
    });
  }
}

function restoreProperty(
  target: object,
  name: string,
  descriptor: PropertyDescriptor | undefined,
): void {
  if (descriptor === undefined) {
    Reflect.deleteProperty(target, name);
  } else {
    Object.defineProperty(target, name, descriptor);
  }
}

interface ListenerRegistration {
  readonly target: EventTarget;
  readonly type: string;
  readonly handler: EventListenerOrEventListenerObject | null;
}

interface ListenerLog {
  readonly added: ListenerRegistration[];
  readonly removed: ListenerRegistration[];
}

/**
 * Record every add/removeEventListener call so cleanup can be checked against
 * the exact handler reference the view registered, not just `any Function`.
 * Must be installed before mountView().
 */
function recordListenerCalls(): ListenerLog {
  const added: ListenerRegistration[] = [];
  const removed: ListenerRegistration[] = [];
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;

  vi.spyOn(EventTarget.prototype, 'addEventListener').mockImplementation(function (
    this: EventTarget,
    type: string,
    handler: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void {
    added.push({ target: this, type, handler });
    add.call(this, type, handler, options);
  });
  vi.spyOn(EventTarget.prototype, 'removeEventListener').mockImplementation(function (
    this: EventTarget,
    type: string,
    handler: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void {
    removed.push({ target: this, type, handler });
    remove.call(this, type, handler, options);
  });

  return { added, removed };
}

function listenerRegistrations(
  log: ListenerLog,
  kind: keyof ListenerLog,
  target: EventTarget,
  type: string,
): ListenerRegistration[] {
  return log[kind].filter((entry) => entry.target === target && entry.type === type);
}

/** Assert every tracked listener is removed with the same function reference. */
function expectTrackedListenersRemoved(
  log: ListenerLog,
  expected: readonly (readonly [EventTarget, string])[],
): void {
  for (const [target, type] of expected) {
    const added = listenerRegistrations(log, 'added', target, type);
    expect(added, `${type} listener should be registered once`).toHaveLength(1);
    const removed = listenerRegistrations(log, 'removed', target, type);
    expect(
      removed.map((entry) => entry.handler),
      `${type} listener should be removed by reference`,
    ).toContain(added[0]?.handler);
  }
}

interface MountedView {
  readonly root: HTMLElement;
  readonly stage: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly handle: GameHandle;
  readonly context: FakeContext;
}

let mounted: MountedView | null = null;

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`Expected element not found: ${selector}`);
  }
  return element;
}

function mountView(
  signal: AbortSignal = new AbortController().signal,
  services: GameServices = createServices(),
  start?: GameStart,
): MountedView {
  const root = document.createElement('div');
  document.body.append(root);
  return mountAt(root, signal, services, start);
}

/** Mount into a root that is already attached to the document. */
function mountAt(
  root: HTMLElement,
  signal: AbortSignal,
  services: GameServices = createServices(),
  start?: GameStart,
): MountedView {
  const handle = mountZhenSha(root, services, signal, start);
  const canvas = required<HTMLCanvasElement>(root, '[data-testid="zhen-sha-canvas"]');
  const view: MountedView = {
    root,
    stage: required<HTMLElement>(root, '[data-testid="zhen-sha-stage"]'),
    canvas,
    handle,
    context: contextFor(canvas),
  };
  mounted = view;
  return view;
}

function text(testId: string): string {
  if (mounted === null) {
    throw new Error('no mounted view');
  }
  return required<HTMLElement>(mounted.root, `[data-testid="${testId}"]`).textContent?.trim() ?? '';
}

function debugApi(): ZhenShaDebugApiWithSettlement | undefined {
  return (window as unknown as ZhenShaDebugWindow).__playground as
    | ZhenShaDebugApiWithSettlement
    | undefined;
}

/** Mount with the `?debug=1` hash route, which pauses the frame loop. */
function mountDebugView(
  signal: AbortSignal = new AbortController().signal,
  services: GameServices = createServices(),
  start?: GameStart,
): MountedView {
  window.location.hash = '#/games/zhen-sha?debug=1';
  return mountView(signal, services, start);
}

/** Mount the debug seam with an explicit `?seed=` value and an optional start. */
function mountDebugSeed(seed: number, start?: GameStart): MountedView {
  window.location.hash = `#/games/zhen-sha?debug=1&seed=${seed}`;
  return mountView(undefined, createServices(), start);
}

/**
 * The fixed win sequence used by both the jsdom tests and the Playwright e2e:
 * three perfect taps at impact ticks 180 / 360 / 540, then charge + strike in
 * the break. Every tap resolves on its tick, so no real frame timing leaks in.
 */
const WIN_EVENT_STEPS = [180, 360, 540, 540, 542, 542] as const;

function playWin(api: ZhenShaDebugApiWithSettlement): ZhenShaDebugStateWithSettlement {
  api.step(FIRST_TELEGRAPH_TICKS);
  api.input('block');
  api.step(1);
  api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
  api.input('block');
  api.step(1);
  api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
  api.input('block');
  api.step(1);
  api.input('charge');
  api.step(1);
  api.input('strike');
  api.step(1);
  return api.getState();
}

function overlay(): HTMLElement {
  if (mounted === null) {
    throw new Error('no mounted view');
  }
  return required<HTMLElement>(mounted.root, '[data-testid="overlay"]');
}

function settlementCanvas(): HTMLCanvasElement {
  if (mounted === null) {
    throw new Error('no mounted view');
  }
  return required<HTMLCanvasElement>(mounted.root, '[data-testid="settlement-canvas"]');
}

/** The 2D context of the settlement canvas, distinct from the scene canvas. */
function sealContext(): FakeContext {
  return contextFor(settlementCanvas());
}

/**
 * Stub the browser download primitives so clicking the save button can be
 * observed without a real canvas encoder or navigation. jsdom has no
 * createObjectURL, so both URL methods are installed and restored here.
 */
function installDownloadHarness(
  options: { readonly blob?: Blob | null; readonly dataUrl?: string } = {},
) {
  const canvases: HTMLCanvasElement[] = [];
  const anchors: HTMLAnchorElement[] = [];
  const blobs: Blob[] = [];

  const toBlob = vi
    .spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementation(function (this: HTMLCanvasElement, callback: BlobCallback, type?: string) {
      canvases.push(this);
      const blob =
        options.blob === undefined
          ? new Blob(['seal'], { type: type ?? 'image/png' })
          : options.blob;
      callback(blob);
    });
  const toDataURL = vi
    .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
    .mockImplementation(function (this: HTMLCanvasElement) {
      canvases.push(this);
      return options.dataUrl ?? 'data:image/png;base64,iVBORw0KGgo=';
    });

  const previousCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const previousRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  const createObjectURL = vi.fn((blob: Blob): string => {
    blobs.push(blob);
    return 'blob:zhen-sha-seal';
  });
  const revokeObjectURL = vi.fn();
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

  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      anchors.push(this);
    });

  return {
    canvases,
    anchors,
    blobs,
    toBlob,
    toDataURL,
    createObjectURL,
    revokeObjectURL,
    restore: () => {
      click.mockRestore();
      toBlob.mockRestore();
      toDataURL.mockRestore();
      if (previousCreate === undefined) {
        Reflect.deleteProperty(URL, 'createObjectURL');
      } else {
        Object.defineProperty(URL, 'createObjectURL', previousCreate);
      }
      if (previousRevoke === undefined) {
        Reflect.deleteProperty(URL, 'revokeObjectURL');
      } else {
        Object.defineProperty(URL, 'revokeObjectURL', previousRevoke);
      }
    },
  };
}

function saveSealButton(): HTMLButtonElement {
  if (mounted === null) {
    throw new Error('no mounted view');
  }
  return required<HTMLButtonElement>(mounted.root, '[data-testid="overlay-save-seal"]');
}

function unmountView(view: MountedView): void {
  view.handle.destroy();
  view.root.remove();
  if (mounted === view) {
    mounted = null;
  }
}

/**
 * Flash strokes are the only ones drawn in this gold, so their presence proves
 * a flash effect survived the step and reached the canvas.
 */
function goldFlashStrokes(context: FakeContext, from = 0): string[] {
  return context.strokeStyles
    .slice(from)
    .filter((style) => style.startsWith('rgba(255, 233, 168,'));
}

function pointerEvent(type: string): PointerEvent {
  return new window.PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
    buttons: type === 'pointerdown' ? 1 : 0,
    clientX: 180,
    clientY: 300,
  });
}

function tap(): void {
  if (mounted === null) {
    throw new Error('no mounted view');
  }
  mounted.stage.dispatchEvent(pointerEvent('pointerdown'));
  mounted.stage.dispatchEvent(pointerEvent('pointerup'));
}

function momentum(): HTMLElement {
  if (mounted === null) {
    throw new Error('no mounted view');
  }
  return required<HTMLElement>(mounted.root, '[data-testid="momentum"]');
}

/** The most recent quadraticCurveTo call belonging to the staff arc. */
function latestStaffArc(context: FakeContext): QuadraticCurveCall {
  const call = context.quadraticCurves.findLast(
    (curve) => curve.controlX === 178 && curve.x === 318,
  );
  if (call === undefined) {
    throw new Error('the staff arc was not stroked on the canvas');
  }
  return call;
}

beforeEach(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value(this: HTMLCanvasElement) {
      return contextFor(this);
    },
  });
  installFrameStub();
  installPointerEventFallback();
});

afterEach(() => {
  mounted?.handle.destroy();
  mounted?.root.remove();
  mounted = null;
  // Settlement modal tests mount inside a page-shell fixture; clear it so the
  // next test starts with an empty body.
  document.body.replaceChildren();
  delete (window as unknown as ZhenShaDebugWindow).__playground;
  vi.restoreAllMocks();
  window.location.hash = '';
  restoreProperty(window, 'requestAnimationFrame', ORIGINAL_REQUEST_ANIMATION_FRAME);
  restoreProperty(window, 'cancelAnimationFrame', ORIGINAL_CANCEL_ANIMATION_FRAME);
  restoreProperty(HTMLCanvasElement.prototype, 'getContext', ORIGINAL_GET_CONTEXT);
  restoreProperty(window, 'PointerEvent', ORIGINAL_POINTER_EVENT);
});

/** A stand-in for the app shell around the mounted game. */
interface SettlementShell {
  readonly view: HTMLElement;
  readonly header: HTMLElement;
  readonly footer: HTMLElement;
  readonly skipLink: HTMLAnchorElement;
  readonly navLink: HTMLAnchorElement;
}

/**
 * Mount the game inside a stand-in for the app shell so the modal's background
 * (`skip-link`, `header`, `footer`) is present. This is a copy kept in sync
 * with App's `SHELL_HTML`, not a rendering of it, so extend this fixture when
 * that template gains focusable regions or changes their nesting.
 */
function installSettlementShell(): SettlementShell {
  document.body.innerHTML = `
    <div id="app">
      <a class="skip-link" href="#/">跳到主要内容</a>
      <header class="site-header">
        <a class="brand" href="#/">Playground Arcade</a>
        <nav class="site-nav" aria-label="站点导航">
          <a class="nav-link" id="nav-link" href="#/">大厅</a>
          <button class="icon-button" type="button" id="sound-toggle" aria-label="关闭音效">音效</button>
        </nav>
      </header>
      <main id="view" class="view" tabindex="-1"></main>
      <footer class="site-footer">
        <a id="footer-link" href="https://github.com/yeahdongcn-mk2/playground">GitHub</a>
      </footer>
    </div>
  `;
  return {
    view: required<HTMLElement>(document.body, '#view'),
    header: required<HTMLElement>(document.body, '.site-header'),
    footer: required<HTMLElement>(document.body, '.site-footer'),
    skipLink: required<HTMLAnchorElement>(document.body, '.skip-link'),
    navLink: required<HTMLAnchorElement>(document.body, '#nav-link'),
  };
}

function mountDebugInShell(
  shell: SettlementShell,
  signal: AbortSignal = new AbortController().signal,
): MountedView {
  window.location.hash = '#/games/zhen-sha?debug=1';
  const root = document.createElement('div');
  root.className = 'game-mount';
  shell.view.append(root);
  return mountAt(root, signal);
}

function pressTab(shiftKey = false): KeyboardEvent {
  const target =
    document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

describe('zhen-sha view', () => {
  it('renders the canvas scene, HUD and the three gesture hints', () => {
    const view = mountView();
    primeLoop();

    expect(text('status')).toBe('进行中');
    expect(text('perfects')).toBe('0');
    expect(text('hits')).toBe(`0 / ${MAX_HITS}`);
    expect(momentum().dataset.filled).toBe('0');
    expect(required<HTMLElement>(view.root, '[data-testid="zhen-sha-game"]').dataset.status).toBe(
      'playing',
    );

    const keycapLabel = keyboardKeycapsFor('zhen-sha')
      .map((entry) => entry.keycap)
      .join(' / ');
    expect(keycapLabel).toBe('空格 / Enter');
    const hints = view.root.querySelectorAll('[data-testid="gesture-hints"] li');
    expect(hints).toHaveLength(3);
    expect(Array.from(hints, (hint) => hint.textContent?.trim())).toEqual([
      '轻点 / 长按 / 松手格挡 / 蓄势 / 棍击',
      `${keycapLabel}${keyboardActionForCode('zhen-sha', 'Space', 'press')}`,
      `${keycapLabel}${keyboardActionForCode('zhen-sha', 'Space', 'release')}`,
    ]);
    expect(
      Array.from(
        view.root.querySelectorAll('[data-testid="gesture-hints"] li span'),
        (label) => label.textContent?.trim(),
      ),
    ).toEqual(['轻点 / 长按 / 松手', '空格 / Enter', '空格 / Enter']);
    const controls = required<HTMLElement>(view.root, '[data-testid="control-list"]');
    const controlLabels = Array.from(
      controls.querySelectorAll('dt'),
      (label) => label.textContent?.trim(),
    );
    expect(controlLabels).toEqual([
      '轻点',
      '长按',
      '松手',
      '空格 / Enter',
      '空格 / Enter',
    ]);
    const controlDescriptions = Array.from(
      controls.querySelectorAll('dd'),
      (description) => description.textContent?.trim(),
    );
    expect(controlDescriptions).toEqual([
      '格挡杀招',
      '蓄起金棍',
      '一棍击出',
      '按下：格挡并开始蓄势',
      '松开：蓄势后棍击，短按只格挡',
    ]);
    expect(controls.textContent).not.toContain('按下按下');
    expect(controls.textContent).not.toContain('松开松开');

    // Drawing must actually run through the 2D context, not be skipped.
    expect(view.canvas.width).toBe(360);
    expect(view.canvas.height).toBe(560);
    expect(view.context.calls).toContain('clearRect');
    expect(view.context.calls).toContain('quadraticCurveTo');
  });

  it('lifts the CSS gold edge and the canvas arc by the same amount while charging', () => {
    const view = mountView();
    primeLoop();

    // The CSS gold edge is a class toggle; the polygon geometry lives in
    // zhen-sha.css and is locked by marks.test.ts. These literals are the
    // staff arc's anchors in the 360x560 logical canvas.
    const [controlY, endY, lift, endLiftRatio] = [420, 456, 34, 0.4];
    expect(view.stage.classList.contains('is-arc-lifted')).toBe(false);
    const restingArc = latestStaffArc(view.context);
    expect(restingArc.controlY).toBe(controlY);
    expect(restingArc.y).toBe(endY);

    view.stage.dispatchEvent(pointerEvent('pointerdown'));
    advanceMs(250);

    expect(view.stage.classList.contains('is-arc-lifted')).toBe(true);

    // The recorded quadraticCurveTo arguments prove the canvas applies the
    // lift to both anchors; removing `- lift` or `- lift * ratio` from
    // drawStaff fails here instead of only changing pixels.
    const chargingArc = latestStaffArc(view.context);
    expect(chargingArc.controlY).toBe(controlY - lift);
    expect(chargingArc.y).toBe(endY - lift * endLiftRatio);

    view.stage.dispatchEvent(pointerEvent('pointerup'));
    advanceMs(1000);
    expect(view.stage.classList.contains('is-arc-lifted')).toBe(false);
    const settledArc = latestStaffArc(view.context);
    expect(settledArc.controlY).toBe(controlY);
    expect(settledArc.y).toBe(endY);
  });

  it('refuses to render when the mount signal is already aborted', () => {
    const controller = new AbortController();
    controller.abort();
    const root = document.createElement('div');

    expect(() => mountZhenSha(root, createServices(), controller.signal)).toThrowError(
      expect.objectContaining({ name: 'AbortError' }),
    );
    expect(root.childElementCount).toBe(0);
  });

  it('keeps the view out of the shell bundle and registers the game', async () => {
    expect(findGame('zhen-sha')).toBe(zhenShaGame);
    expect(zhenShaGame.meta.engine).toBe('dom');

    const source = readFileSync(
      join(process.cwd(), 'src', 'games', 'zhen-sha', 'index.ts'),
      'utf8',
    );
    expect(source).toMatch(/await import\(['"]\.\/zhen-sha-view['"]\)/);
    expect(source).not.toMatch(/^\s*import[^\n]*from\s+['"]\.\/zhen-sha-view['"]/m);

    const controller = new AbortController();
    controller.abort();
    const root = document.createElement('div');
    await expect(
      zhenShaGame.mount(root, createServices(), controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(root.childElementCount).toBe(0);
  });

  it('maps a tap to a block and updates the HUD from the engine snapshot', () => {
    mountView();
    primeLoop();
    advanceTicks(FIRST_TELEGRAPH_TICKS);
    expect(text('judgement')).toBe('杀招将至 · 看准再点');

    tap();
    advanceTicks(2);

    expect(text('judgement')).toBe('完美格挡');
    expect(text('perfects')).toBe('1');
    expect(text('score')).toBe('300');
    expect(momentum().dataset.filled).toBe('1');
    expect(momentum().querySelectorAll('.zhen-sha-pip.is-filled')).toHaveLength(1);
  });

  it('maps an early tap to a normal parry and an off-band tap to a whiff', () => {
    mountView();
    primeLoop();
    // Tap 12 ticks before impact: inside the normal band, outside perfect.
    advanceTicks(FIRST_TELEGRAPH_TICKS - 12);
    tap();
    advanceTicks(2);
    expect(text('judgement')).toBe('普通格挡');
    expect(text('score')).toBe('100');
    expect(text('perfects')).toBe('0');
    expect(momentum().dataset.filled).toBe('0');

    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;

    mountView();
    primeLoop();
    // Tap far too early: the whiff commits the move, so it lands a hit later.
    advanceTicks(30);
    tap();
    advanceTicks(2);
    expect(text('judgement')).toBe('落空');
    expect(text('hits')).toBe(`0 / ${MAX_HITS}`);
    advanceTicks(FIRST_TELEGRAPH_TICKS);
    expect(text('hits')).toBe(`1 / ${MAX_HITS}`);
    expect(text('score')).toBe('0');
  });

  it('charges on a long press, strikes on release and wins after three perfects', () => {
    mountView();
    primeLoop();

    const nextImpact = TELEGRAPH_TICKS + RECOVERY_TICKS - 2;
    advanceTicks(FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(2);
    expect(text('perfects')).toBe('1');

    advanceTicks(nextImpact);
    tap();
    advanceTicks(2);
    expect(text('perfects')).toBe('2');

    advanceTicks(nextImpact);
    tap();
    advanceTicks(2);
    expect(text('perfects')).toBe('3');
    expect(momentum().dataset.filled).toBe(String(MOMENTUM_FOR_BREAK));
    expect(text('judgement')).toContain('破防');

    // Hold: a frame longer than the charge threshold queues `charge`, then the
    // release queues `strike`; the broken guard turns that strike into the win.
    mounted?.stage.dispatchEvent(pointerEvent('pointerdown'));
    advanceTicks(1);
    advanceMs(250);
    mounted?.stage.dispatchEvent(pointerEvent('pointerup'));
    advanceTicks(2);

    expect(text('status')).toBe('胜利');
    expect(text('judgement')).toBe('一棍定魂');
    expect(text('score')).toBe(String(3 * 300 + 1000));
    expect(required<HTMLElement>(mounted!.root, '[data-testid="overlay"]').hidden).toBe(false);

    required<HTMLButtonElement>(mounted!.root, '[data-testid="restart-button"]').click();
    expect(text('status')).toBe('进行中');
    expect(text('perfects')).toBe('0');
    expect(text('score')).toBe('0');
    expect(required<HTMLElement>(mounted!.root, '[data-testid="overlay"]').hidden).toBe(true);
  });

  it('loses after three unblocked strikes and restarts from the overlay', () => {
    mountView();
    primeLoop();

    // First wind-up is 180 ticks, later ones 108 with a 72-tick recovery: the
    // third unblocked impact lands well inside 600 ticks.
    advanceTicks(600);

    expect(text('status')).toBe('失败');
    expect(text('hits')).toBe(`3 / ${MAX_HITS}`);
    const overlay = required<HTMLElement>(mounted!.root, '[data-testid="overlay"]');
    expect(overlay.hidden).toBe(false);
    expect(text('overlay-kicker')).toBe('DEFEAT');
    expect(text('overlay-title')).toBe('被黑煞击倒');

    required<HTMLButtonElement>(mounted!.root, '[data-testid="overlay-restart"]').click();

    expect(text('status')).toBe('进行中');
    expect(text('hits')).toBe(`0 / ${MAX_HITS}`);
    expect(text('perfects')).toBe('0');
    expect(overlay.hidden).toBe(true);
    expect(pendingFrames.size).toBe(1);
  });

  it('releases a held press when pointer capture is lost', () => {
    const view = mountView();
    primeLoop();
    advanceTicks(FIRST_TELEGRAPH_TICKS);
    view.stage.dispatchEvent(pointerEvent('pointerdown'));
    expect(view.stage.classList.contains('is-pressed')).toBe(true);

    const drawCalls = view.context.calls.length;
    view.stage.dispatchEvent(pointerEvent('lostpointercapture'));

    expect(view.stage.classList.contains('is-pressed')).toBe(false);
    expect(view.context.calls.length).toBeGreaterThan(drawCalls);

    // Without the reset the stale pointerDown flag would swallow this press.
    view.stage.dispatchEvent(pointerEvent('pointerdown'));
    expect(view.stage.classList.contains('is-pressed')).toBe(true);
    view.stage.dispatchEvent(pointerEvent('pointerup'));
  });

  it('removes the exact registered handlers and cancels rAF on destroy', () => {
    const log = recordListenerCalls();
    const controller = new AbortController();
    const signalAdd = vi.spyOn(controller.signal, 'addEventListener');
    const signalRemove = vi.spyOn(controller.signal, 'removeEventListener');
    const view = mountView(controller.signal);
    primeLoop();
    advanceTicks(3);

    const restartButton = required<HTMLButtonElement>(
      view.root,
      '[data-testid="restart-button"]',
    );
    const overlayRestart = required<HTMLButtonElement>(
      view.root,
      '[data-testid="overlay-restart"]',
    );
    const saveSeal = required<HTMLButtonElement>(
      view.root,
      '[data-testid="overlay-save-seal"]',
    );
    const expected: readonly (readonly [EventTarget, string])[] = [
      [view.stage, 'pointerdown'],
      [view.stage, 'pointerup'],
      [view.stage, 'pointercancel'],
      [view.stage, 'lostpointercapture'],
      [document, 'visibilitychange'],
      [restartButton, 'click'],
      [overlayRestart, 'click'],
      [saveSeal, 'click'],
    ];
    for (const [target, type] of expected) {
      expect(
        listenerRegistrations(log, 'added', target, type),
        `${type} listener should be registered`,
      ).toHaveLength(1);
    }
    const abortHandler = signalAdd.mock.calls.find(([type]) => type === 'abort')?.[1];
    expect(abortHandler).toBeTypeOf('function');

    const cancelAnimationFrame = vi.spyOn(window, 'cancelAnimationFrame');

    expect(pendingFrames.size).toBeGreaterThan(0);
    view.handle.destroy();
    view.handle.destroy();

    expect(cancelAnimationFrame).toHaveBeenCalled();
    expect(pendingFrames.size).toBe(0);
    expectTrackedListenersRemoved(log, expected);
    expect(signalRemove).toHaveBeenCalledWith('abort', abortHandler);

    const drawCalls = view.context.calls.length;
    const judgementBefore = text('judgement');
    advanceTicks(5);
    view.stage.dispatchEvent(pointerEvent('pointerdown'));
    view.stage.dispatchEvent(pointerEvent('pointerup'));
    expect(view.context.calls.length).toBe(drawCalls);
    expect(pendingFrames.size).toBe(0);
    expect(text('judgement')).toBe(judgementBefore);
  });

  it('stops the loop and detaches listeners when the mount signal aborts', () => {
    const log = recordListenerCalls();
    const controller = new AbortController();
    const signalAdd = vi.spyOn(controller.signal, 'addEventListener');
    const signalRemove = vi.spyOn(controller.signal, 'removeEventListener');
    const view = mountView(controller.signal);
    primeLoop();
    advanceTicks(2);
    const abortHandler = signalAdd.mock.calls.find(([type]) => type === 'abort')?.[1];
    expect(abortHandler).toBeTypeOf('function');

    expect(pendingFrames.size).toBe(1);

    controller.abort();

    expect(pendingFrames.size).toBe(0);
    expectTrackedListenersRemoved(log, [
      [view.stage, 'pointerdown'],
      [view.stage, 'pointerup'],
      [view.stage, 'pointercancel'],
      [view.stage, 'lostpointercapture'],
      [document, 'visibilitychange'],
    ]);
    expect(signalRemove).toHaveBeenCalledWith('abort', abortHandler);

    const drawCalls = view.context.calls.length;
    advanceTicks(5);
    view.stage.dispatchEvent(pointerEvent('pointerdown'));
    view.stage.dispatchEvent(pointerEvent('pointerup'));
    expect(view.context.calls.length).toBe(drawCalls);
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
  });

  it('pauses the frame loop while the page is hidden and resumes when visible', () => {
    mountView();
    primeLoop();
    advanceTicks(2);
    expect(pendingFrames.size).toBe(1);

    const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(pendingFrames.size).toBe(0);

      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(pendingFrames.size).toBe(1);
    } finally {
      restoreProperty(document, 'hidden', originalHidden);
    }
  });
});

describe('zhen-sha settlement', () => {
  it('shows the battle seal on a win with the same numbers as the snapshot and events', () => {
    const view = mountDebugView();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    const state = playWin(api);

    expect(state.status).toBe('won');
    expect(state.perfects).toBe(3);
    expect(state.score).toBe(1900);
    expect(state.elapsedMs).toBeCloseTo(543 * FIXED_STEP_MS, 9);
    expect(state.boss).toEqual({ name: '黑煞', phase: 1, guard: 'broken' });

    const settlement = state.settlement;
    expect(settlement).not.toBeNull();
    if (settlement === null) {
      return;
    }
    // The settlement is a projection of this snapshot and this event order.
    expect(settlement.perfects).toBe(state.perfects);
    expect(settlement.elapsedMs).toBe(state.elapsedMs);
    expect(settlement.boss).toEqual({ name: state.boss.name, phase: state.boss.phase });
    expect(settlement.slashes.map((slash) => slash.step)).toEqual([...WIN_EVENT_STEPS]);

    expect(overlay().hidden).toBe(false);
    expect(text('settlement-perfects')).toBe('3');
    expect(text('settlement-elapsed')).toBe(formatSettlementElapsed(state.elapsedMs));
    expect(text('settlement-elapsed')).toBe('4.5s');
    expect(text('settlement-slashes')).toBe('6 道');
    expect(text('settlement-boss')).toBe('黑煞 · 第 1 阶段');
    expect(text('overlay-title')).toBe('一棍定魂');

    // The seal canvas was painted once, with the original seal face and the
    // snapshot-derived readout.
    expect(settlementCanvas().dataset.stamps).toBe('1');
    // The seal has its own canvas/context; painting it on the scene canvas would
    // bump the stamp counter but leave the visible preview blank.
    expect(sealContext().texts).toContain('镇');
    expect(sealContext().texts).toContain('煞');
    expect(sealContext().texts).toContain('完美 3 次');
    expect(sealContext().texts).toContain('用时 4.5s');
    expect(sealContext().texts).toContain('黑煞 · 第 1 阶段');
    expect(view.context).not.toBe(sealContext());
  });

  it('stamps the settlement once and never regenerates it on later frames', () => {
    mountDebugView();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    const settlement = playWin(api).settlement;
    expect(settlement).not.toBeNull();

    const seal = sealContext();
    const textCalls = seal.texts.length;
    const fillCalls = seal.calls.filter((call) => call === 'fillRect').length;
    api.step(12);

    expect(api.getState().settlement).toBe(settlement);
    expect(settlementCanvas().dataset.stamps).toBe('1');
    expect(seal.texts.length).toBe(textCalls);
    expect(seal.calls.filter((call) => call === 'fillRect').length).toBe(fillCalls);
    expect(overlay().hidden).toBe(false);
    expect(text('settlement-perfects')).toBe('3');
  });

  it('keeps the stamp counter on the seal canvas, not the settlement card', () => {
    mountDebugView();

    expect(settlementCanvas().dataset.stamps).toBe('0');
    const card = required<HTMLElement>(mounted!.root, '[data-testid="settlement"]');
    expect(card.hasAttribute('data-stamps')).toBe(false);
  });

  it('saves the settled seal as a 1080x1440 PNG and releases the object URL', async () => {
    mountDebugView();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    const save = saveSealButton();
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');

    const harness = installDownloadHarness();
    try {
      // With no settlement there is nothing to export.
      save.click();
      await Promise.resolve();
      expect(harness.canvases).toHaveLength(0);

      playWin(api);
      save.click();
      await vi.waitFor(() => expect(harness.anchors).toHaveLength(1));

      const [exportCanvas] = harness.canvases;
      expect(exportCanvas?.width).toBe(SETTLEMENT_WIDTH);
      expect(exportCanvas?.height).toBe(SETTLEMENT_HEIGHT);

      const [anchor] = harness.anchors;
      expect(anchor?.download).toMatch(/^zhen-sha-seal-\d+\.png$/);
      expect(anchor?.getAttribute('href')).toBe('blob:zhen-sha-seal');
      expect(anchor?.isConnected).toBe(false);

      expect(harness.createObjectURL).toHaveBeenCalledTimes(1);
      // The download helper releases the object URL on the next macrotask so
      // WebKit/Firefox can still read the blob after the synthetic click.
      await vi.waitFor(() => expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1));
      expect(harness.revokeObjectURL).toHaveBeenCalledWith('blob:zhen-sha-seal');
      expect(harness.blobs[0]).toBeInstanceOf(Blob);
      // The seal export never needs a data URL when toBlob works, and it never
      // reaches the network.
      expect(harness.toDataURL).not.toHaveBeenCalled();
      expect(xhrOpen).not.toHaveBeenCalled();

      expect(save.hasAttribute('aria-disabled')).toBe(false);
      expect(save.hasAttribute('aria-busy')).toBe(false);
      expect(text('announcer')).toBe('战绩符已保存');
    } finally {
      harness.restore();
    }
  });

  it('falls back to toDataURL when the canvas cannot encode a blob', async () => {
    mountDebugView();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    const harness = installDownloadHarness({
      blob: null,
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });
    try {
      saveSealButton().click();
      await vi.waitFor(() => expect(harness.anchors).toHaveLength(1));

      expect(harness.toBlob).toHaveBeenCalledTimes(1);
      expect(harness.toDataURL).toHaveBeenCalledTimes(1);
      expect(harness.anchors[0]?.download).toMatch(/^zhen-sha-seal-\d+\.png$/);
      expect(harness.blobs[0]?.type).toBe('image/png');
      await vi.waitFor(() => expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1));
    } finally {
      harness.restore();
    }
  });

  it('announces a failed save and restores the button', async () => {
    mountDebugView();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    const harness = installDownloadHarness();
    harness.createObjectURL.mockImplementation(() => {
      throw new Error('object URLs unavailable');
    });
    try {
      const save = saveSealButton();
      save.click();
      await vi.waitFor(() =>
        expect(text('announcer')).toBe('战绩符保存失败，请重试'),
      );

      expect(harness.anchors).toHaveLength(0);
      expect(save.hasAttribute('aria-disabled')).toBe(false);
      expect(save.hasAttribute('aria-busy')).toBe(false);
    } finally {
      harness.restore();
    }
  });

  it('does not start a second download while one save is in flight', async () => {
    mountDebugView();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    let releaseBlob: (blob: Blob | null) => void = () => {};
    const harness = installDownloadHarness();
    harness.toBlob.mockImplementation(function (
      this: HTMLCanvasElement,
      callback: BlobCallback,
    ) {
      harness.canvases.push(this);
      releaseBlob = callback;
    });
    try {
      const save = saveSealButton();
      save.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      save.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await vi.waitFor(() => expect(save.getAttribute('aria-disabled')).toBe('true'));
      // A second click while the first export is paused must not start another
      // export; without the guard two canvases/toBlob calls would appear here.
      expect(harness.canvases).toHaveLength(1);
      expect(harness.toBlob).toHaveBeenCalledTimes(1);
      releaseBlob(new Blob(['seal'], { type: 'image/png' }));
      await vi.waitFor(() => expect(harness.anchors).toHaveLength(1));
      expect(harness.createObjectURL).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1));
    } finally {
      harness.restore();
    }
  });

  it('does not announce a save that finishes after a restart', async () => {
    mountDebugView();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    let releaseBlob: (blob: Blob | null) => void = () => {};
    const harness = installDownloadHarness();
    harness.toBlob.mockImplementation(function (
      this: HTMLCanvasElement,
      callback: BlobCallback,
    ) {
      harness.canvases.push(this);
      releaseBlob = callback;
    });
    try {
      const beforeRestart = text('announcer');
      saveSealButton().click();
      await vi.waitFor(() =>
        expect(saveSealButton().getAttribute('aria-busy')).toBe('true'),
      );

      required<HTMLButtonElement>(mounted!.root, '[data-testid="overlay-restart"]').click();
      releaseBlob(new Blob(['seal'], { type: 'image/png' }));
      await vi.waitFor(() => expect(harness.anchors).toHaveLength(1));

      // The old duel's completion must not overwrite the new duel's message.
      expect(beforeRestart).toBe('你赢了，一棍定魂');
      expect(text('announcer')).toBe(beforeRestart);
      expect(saveSealButton().hasAttribute('aria-busy')).toBe(false);
      expect(saveSealButton().hasAttribute('aria-disabled')).toBe(false);
      await vi.waitFor(() => expect(harness.revokeObjectURL).toHaveBeenCalledTimes(1));
    } finally {
      harness.restore();
    }
  });

  it('shows the defeat seal and restart clears it back to boss 1 phase 1', () => {
    mountDebugView();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }

    api.step(600);
    const lost = api.getState();
    expect(lost.status).toBe('lost');
    expect(lost.hits).toBe(MAX_HITS);
    expect(lost.perfects).toBe(0);
    expect(lost.boss).toEqual({ name: '黑煞', phase: 1, guard: 'up' });
    expect(lost.settlement?.slashes).toHaveLength(4);
    expect(lost.settlement?.perfects).toBe(lost.perfects);
    expect(lost.settlement?.elapsedMs).toBe(lost.elapsedMs);

    expect(overlay().hidden).toBe(false);
    expect(text('overlay-title')).toBe('被黑煞击倒');
    expect(text('settlement-perfects')).toBe('0');
    expect(text('settlement-elapsed')).toBe('5.0s');
    expect(text('settlement-slashes')).toBe('4 道');
    expect(text('settlement-boss')).toBe('黑煞 · 第 1 阶段');
    expect(settlementCanvas().dataset.stamps).toBe('1');

    required<HTMLButtonElement>(mounted!.root, '[data-testid="overlay-restart"]').click();
    const reset = api.getState();
    expect(reset.status).toBe('playing');
    expect(reset.step).toBe(0);
    expect(reset.settlement).toBeNull();
    expect(reset.boss).toEqual({ name: '黑煞', phase: 1, guard: 'up' });
    expect(overlay().hidden).toBe(true);
    expect(settlementCanvas().dataset.stamps).toBe('0');

    // A second duel stamps once from scratch; the old six arcs never stack.
    const won = playWin(api);
    expect(won.status).toBe('won');
    expect(won.settlement?.slashes).toHaveLength(6);
    expect(settlementCanvas().dataset.stamps).toBe('1');
    expect(text('settlement-slashes')).toBe('6 道');

    required<HTMLButtonElement>(mounted!.root, '[data-testid="restart-button"]').click();
    expect(api.getState().status).toBe('playing');
    expect(api.getState().settlement).toBeNull();
  });

  it('remounts a fresh duel after the settlement returns to the lobby', () => {
    const first = mountDebugView();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);
    expect(first.root.querySelector('[data-testid="settlement"]')).not.toBeNull();

    // The shell unmounts the game on the route change; mirror that teardown.
    first.handle.destroy();
    first.root.remove();
    mounted = null;
    window.location.hash = '#/';
    expect(debugApi()).toBeUndefined();

    const second = mountDebugView();
    const fresh = debugApi();
    if (fresh === undefined) {
      throw new Error('the debug seam should be reinstalled on re-entry');
    }
    const state = fresh.getState();
    expect(state.status).toBe('playing');
    expect(state.step).toBe(0);
    expect(state.settlement).toBeNull();
    expect(state.boss).toEqual({ name: '黑煞', phase: 1, guard: 'up' });
    expect(required<HTMLElement>(second.root, '[data-testid="overlay"]').hidden).toBe(true);
  });

  it('exposes the settlement only through the debug seam and removes it on destroy', () => {
    window.location.hash = '#/games/zhen-sha';
    const normal = mountView();
    expect(debugApi()).toBeUndefined();
    normal.handle.destroy();
    normal.root.remove();
    mounted = null;

    const debugView = mountDebugView();
    const api = debugApi();
    expect(api).toBeDefined();
    expect(api?.getState().settlement).toBeNull();

    api?.destroy();
    expect(debugApi()).toBeUndefined();
    debugView.root.remove();
    mounted = null;
  });
});

describe('zhen-sha challenge settlement', () => {
  const NOW = new Date('2026-12-04T02:09:00.000Z');

  /** Weaker than this round's three perfect parries, so the player wins. */
  const FRIEND_CARD: ReportCard = {
    gameId: 'zhen-sha',
    gameTitle: '镇煞',
    result: 'lost',
    primaryNumber: 0,
    secondaryNumbers: [2.1, 1, 4],
    timeLabel: '2026-12-05 20:00',
    accent: '#f6c453',
  };

  /** One decoded challenge carried by the settlement's read-only link field. */
  type DecodedChallenge = Extract<
    ReturnType<typeof decodeChallengeLink>,
    { ok: true }
  >;

  function challengeActions(root: HTMLElement): HTMLElement[] {
    return [...root.querySelectorAll<HTMLElement>('[data-testid="challenge-action"]')];
  }

  /**
   * The settlement owns exactly one challenge action; decode the absolute URL
   * in its read-only field so the test checks the bytes a friend would open.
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

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('adds one 发起挑战 action carrying this round’s seed, config and card', () => {
    const view = mountDebugSeed(7);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    const decoded = decodeSettlementAction(view.root);
    expect(decoded.gameId).toBe('zhen-sha');
    expect(decoded.seed).toBe(7);
    expect(decoded.config).toEqual({ difficulty: 'normal' });
    expect(decoded.card).toEqual({
      gameId: 'zhen-sha',
      gameTitle: '镇煞',
      result: 'won',
      primaryNumber: 3,
      secondaryNumbers: [4.5, 1, 6],
      timeLabel: formatReportTimeLabel(NOW),
      accent: '#f6c453',
    });
    expect(
      view.root.querySelector('[data-testid="challenge-button"]')?.textContent,
    ).toBe('发起挑战');
    // Exactly one challenge action, and the existing save entry still stands.
    expect(challengeActions(view.root)).toHaveLength(1);
    expect(
      view.root.querySelectorAll('[data-testid="overlay-save-seal"]'),
    ).toHaveLength(1);
    // An ordinary opening has no friend card, so no comparison block.
    expect(view.root.querySelector('[data-testid="challenge-compare"]')).toBeNull();
    expect(
      view.root.querySelector('[data-testid="challenge-compare-view"]'),
    ).toBeNull();
  });

  it('prefers the challenge start seed and config over the debug seed', () => {
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'hard' },
    };
    const view = mountDebugSeed(7, start);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    const decoded = decodeSettlementAction(view.root);
    expect(decoded.seed).toBe(start.seed);
    expect(decoded.config).toEqual({ difficulty: 'hard' });
    expect(api.getState().seed).toBe(start.seed);
  });

  it('renders 你 / 朋友 and the win-loss-tie comparison for a friend card', () => {
    const cases = [
      { primaryNumber: 0, outcome: '胜' },
      { primaryNumber: 5, outcome: '负' },
      { primaryNumber: 3, outcome: '平' },
    ] as const;

    for (const { primaryNumber, outcome } of cases) {
      const start: GameStart = {
        seed: 7,
        config: { difficulty: 'normal' },
        challenge: { card: { ...FRIEND_CARD, primaryNumber } },
      };
      const view = mountDebugSeed(7, start);
      const api = debugApi();
      if (api === undefined) {
        throw new Error('the debug seam should be installed');
      }
      playWin(api);

      const compare = view.root.querySelector<HTMLElement>(
        '[data-testid="challenge-compare-view"]',
      );
      expect(compare).not.toBeNull();
      expect(compare?.getAttribute('role')).toBe('status');
      expect(text('challenge-compare-outcome')).toBe(outcome);
      expect(text('challenge-compare-yours-label')).toBe('你');
      expect(text('challenge-compare-target-label')).toBe('朋友');

      unmountView(view);
    }
  });

  it('keeps one challenge action when the same settlement syncs again', () => {
    const view = mountDebugSeed(7);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    const action = challengeActions(view.root)[0];
    const link = challengeLink(view.root);
    expect(link).toBeTruthy();

    vi.setSystemTime(new Date(NOW.getTime() + 60_000));
    api.step(12);
    api.step(12);

    expect(challengeActions(view.root)).toHaveLength(1);
    expect(challengeActions(view.root)[0]).toBe(action);
    expect(challengeLink(view.root)).toBe(link);
  });

  it('removes the action on restart and links the next finished duel', () => {
    const view = mountDebugSeed(7);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    const firstAction = challengeActions(view.root)[0];
    const firstLink = challengeLink(view.root);
    expect(firstLink).toBeTruthy();

    vi.setSystemTime(new Date(NOW.getTime() + 120_000));
    required<HTMLButtonElement>(
      view.root,
      '[data-testid="overlay-restart"]',
    ).click();

    expect(api.getState().status).toBe('playing');
    expect(overlay().hidden).toBe(true);
    expect(challengeActions(view.root)).toHaveLength(0);
    expect(firstAction?.isConnected).toBe(false);

    playWin(api);
    expect(challengeActions(view.root)).toHaveLength(1);
    expect(decodeSettlementAction(view.root).card.timeLabel).toBe(
      formatReportTimeLabel(new Date(NOW.getTime() + 120_000)),
    );
    expect(challengeLink(view.root)).not.toBe(firstLink);
  });

  it('removes the challenge action on destroy', () => {
    const view = mountDebugSeed(7);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    const action = challengeActions(view.root)[0];
    expect(action).toBeDefined();

    view.handle.destroy();

    expect(action?.isConnected).toBe(false);
    expect(challengeActions(view.root)).toHaveLength(0);
  });

  it('removes the challenge action when the mount aborts', () => {
    window.location.hash = '#/games/zhen-sha?debug=1&seed=7';
    const controller = new AbortController();
    const view = mountView(controller.signal);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    const action = challengeActions(view.root)[0];
    expect(action).toBeDefined();

    controller.abort();

    expect(action?.isConnected).toBe(false);
    expect(challengeActions(view.root)).toHaveLength(0);
  });
});

/**
 * Rank a flat selector by id / class / type count, e.g. `(0,2,0)` -> 200.
 * Enough to compare the two class-only overlay rules pinned below.
 */
function specificity(selector: string): number {
  const ids = selector.match(/#[\w-]+/g)?.length ?? 0;
  const classes = selector.match(/\.[\w-]+/g)?.length ?? 0;
  const types = selector.match(/(?:^|[\s>+~])[a-z][\w-]*/gi)?.length ?? 0;
  return ids * 10_000 + classes * 100 + types;
}

describe('zhen-sha challenge action layout', () => {
  it('wraps the action group and gives the challenge action its own row', () => {
    const css = readFileSync(
      join(process.cwd(), 'src', 'games', 'zhen-sha', 'zhen-sha.css'),
      'utf8',
    );
    // At 320px the three fixed actions keep the first row and the challenge
    // action wraps onto its own full-width row instead of overflowing.
    expect(css).toMatch(
      /\.zhen-sha-overlay-actions\s*\{[^}]*flex-wrap:\s*wrap/,
    );
    expect(css).toMatch(
      /\.zhen-sha-overlay-actions \.challenge-settlement\s*\{[^}]*flex:\s*1 1 100%[^}]*min-width:\s*0[^}]*max-width:\s*100%/,
    );
  });

  it('keeps both ghost settlement actions at a 44px tap target at 320px', () => {
    const css = readFileSync(
      join(process.cwd(), 'src', 'games', 'zhen-sha', 'zhen-sha.css'),
      'utf8',
    );
    // Both ghost actions carry `.button` (see ghost-link-action.ts), so the
    // shared overlay rule would drop them to `min-width: 0` and let a 320px
    // viewport shrink either tap target. This more specific rule is the only
    // thing that restores 44px, so deleting it must fail here.
    const shared = /\.zhen-sha-overlay-actions \.button\s*\{([^}]*)\}/.exec(css);
    const ghost =
      /\.zhen-sha-overlay-actions \.ghost-link-action \.button\s*\{([^}]*)\}/.exec(css);
    expect(shared?.[1]).toMatch(/min-width:\s*0\s*;/);
    expect(ghost?.[1]).toMatch(/min-width:\s*44px\s*;/);
    // The 44px declaration only wins because its selector outranks the shared
    // `.button` rule (0,3,0 vs 0,2,0); weakening the selector would silently
    // bring the tap targets back below 44px at 320px.
    expect(
      specificity('.zhen-sha-overlay-actions .ghost-link-action .button'),
    ).toBeGreaterThan(specificity('.zhen-sha-overlay-actions .button'));
  });

  it('shrinks the seal on short phone viewports so the extra rows still fit', () => {
    const css = readFileSync(
      join(process.cwd(), 'src', 'games', 'zhen-sha', 'zhen-sha.css'),
      'utf8',
    );
    // The challenge row, the recorded-duel ghost share row and the shared
    // achievement feedback each take a full-width row and push the 320x640 /
    // 375x667 first screens over with the full-size seal; short phones must
    // cap the canvas at 150px instead of scrolling the result.
    expect(css).toMatch(
      /@media \(max-width: 560px\) and \(max-height: 680px\) \{\s*\.zhen-sha-settlement-canvas\s*\{[^}]*max-width:\s*150px/,
    );
  });
});

describe('zhen-sha settlement modal', () => {
  function winInShell(): {
    readonly shell: SettlementShell;
    readonly view: MountedView;
    readonly api: ZhenShaDebugApiWithSettlement;
  } {
    const shell = installSettlementShell();
    const view = mountDebugInShell(shell);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);
    return { shell, view, api };
  }

  it('opens with dialog semantics named and described by the settlement content', () => {
    const { shell } = winInShell();
    const overlay = required<HTMLElement>(shell.view, '[data-testid="overlay"]');
    const title = required<HTMLElement>(shell.view, '[data-testid="overlay-title"]');
    const body = required<HTMLElement>(shell.view, '#zhen-sha-overlay-body');
    expect(overlay.hidden).toBe(false);
    expect(overlay.getAttribute('role')).toBe('dialog');
    expect(overlay.getAttribute('aria-modal')).toBe('true');
    expect(overlay.getAttribute('aria-labelledby')).toBe('zhen-sha-overlay-title');
    expect(overlay.getAttribute('aria-describedby')).toBe('zhen-sha-overlay-body');
    expect(title.id).toBe('zhen-sha-overlay-title');
    expect(title.textContent?.trim()).toBe('一棍定魂');
    expect(body.id).toBe('zhen-sha-overlay-body');
    expect(body.textContent).toContain('4.5s');
    expect(body.textContent).toContain('黑煞');
  });

  it('moves focus into the dialog and keeps Tab / Shift+Tab inside it', () => {
    const shell = installSettlementShell();
    const view = mountDebugInShell(shell);
    const panelRestart = required<HTMLButtonElement>(
      view.root,
      '[data-testid="restart-button"]',
    );
    panelRestart.focus();
    expect(document.activeElement).toBe(panelRestart);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    const overlayRestart = required<HTMLButtonElement>(
      view.root,
      '[data-testid="overlay-restart"]',
    );
    const saveSeal = required<HTMLButtonElement>(
      view.root,
      '[data-testid="overlay-save-seal"]',
    );
    const lobby = required<HTMLAnchorElement>(view.root, '[data-testid="overlay-lobby"]');
    const challengeButton = required<HTMLButtonElement>(
      view.root,
      '[data-testid="challenge-button"]',
    );
    // The settled recording also offers the ghost actions right after the
    // challenge action, so both join the trapped tab cycle.
    const ghostReplay = required<HTMLAnchorElement>(
      view.root,
      '[data-testid="ghost-replay"]',
    );
    const ghostButton = required<HTMLButtonElement>(
      view.root,
      '[data-testid="ghost-button"]',
    );
    expect(document.activeElement).toBe(overlayRestart);

    for (const expected of [
      saveSeal,
      lobby,
      challengeButton,
      ghostReplay,
      ghostButton,
      overlayRestart,
    ]) {
      const event = pressTab();
      expect(event.defaultPrevented, 'Tab is trapped').toBe(true);
      expect(document.activeElement).toBe(expected);
    }
    for (const expected of [
      ghostButton,
      ghostReplay,
      challengeButton,
      lobby,
      saveSeal,
      overlayRestart,
    ]) {
      const event = pressTab(true);
      expect(event.defaultPrevented, 'Shift+Tab is trapped').toBe(true);
      expect(document.activeElement).toBe(expected);
    }
    // The focus must not land on the now-inert shell or the game panel.
    expect(document.activeElement).not.toBe(shell.navLink);
    expect(document.activeElement).not.toBe(panelRestart);
  });

  it('inerts the page shell while open and clears it on restart and destroy', () => {
    const shell = installSettlementShell();
    const view = mountDebugInShell(shell);
    const overlay = required<HTMLElement>(shell.view, '[data-testid="overlay"]');
    const background: readonly HTMLElement[] = [shell.header, shell.footer, shell.skipLink];
    for (const element of background) {
      expect(element.hasAttribute('inert')).toBe(false);
    }
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    expect(overlay.hidden).toBe(false);
    for (const element of background) {
      expect(element.hasAttribute('inert')).toBe(true);
    }
    // The modal's container and every ancestor stay interactive.
    expect(overlay.hasAttribute('inert')).toBe(false);
    expect(view.root.hasAttribute('inert')).toBe(false);
    expect(shell.view.hasAttribute('inert')).toBe(false);

    required<HTMLButtonElement>(view.root, '[data-testid="overlay-restart"]').click();
    expect(text('status')).toBe('进行中');
    expect(overlay.hidden).toBe(true);
    for (const element of background) {
      expect(element.hasAttribute('inert')).toBe(false);
    }

    // A reopened settlement re-applies the background contract.
    playWin(api);
    expect(overlay.hidden).toBe(false);
    for (const element of background) {
      expect(element.hasAttribute('inert')).toBe(true);
    }

    view.handle.destroy();
    for (const element of background) {
      expect(element.hasAttribute('inert')).toBe(false);
    }
  });

  it('restores the pre-open focus on restart and destroy', () => {
    const shell = installSettlementShell();
    const view = mountDebugInShell(shell);
    const panelRestart = required<HTMLButtonElement>(
      view.root,
      '[data-testid="restart-button"]',
    );
    const overlayRestart = required<HTMLButtonElement>(
      view.root,
      '[data-testid="overlay-restart"]',
    );
    panelRestart.focus();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);
    expect(document.activeElement).toBe(overlayRestart);

    overlayRestart.click();
    expect(text('status')).toBe('进行中');
    expect(document.activeElement).toBe(panelRestart);

    playWin(api);
    expect(document.activeElement).toBe(overlayRestart);

    view.handle.destroy();
    expect(document.activeElement).toBe(panelRestart);
  });

  it('falls back to the back link when the pre-open focus element is gone', () => {
    const shell = installSettlementShell();
    const view = mountDebugInShell(shell);
    const panelRestart = required<HTMLButtonElement>(
      view.root,
      '[data-testid="restart-button"]',
    );
    const overlayRestart = required<HTMLButtonElement>(
      view.root,
      '[data-testid="overlay-restart"]',
    );
    panelRestart.focus();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);
    expect(document.activeElement).toBe(overlayRestart);

    panelRestart.remove();
    overlayRestart.click();

    const backLink = required<HTMLAnchorElement>(view.root, '.back-link');
    expect(text('status')).toBe('进行中');
    expect(document.activeElement).toBe(backLink);
  });

  it('does not inert the page shell while the match is playing', () => {
    const shell = installSettlementShell();
    mountDebugInShell(shell);
    const overlay = required<HTMLElement>(shell.view, '[data-testid="overlay"]');
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    api.step(180);

    expect(text('status')).toBe('进行中');
    expect(overlay.hidden).toBe(true);
    for (const element of [shell.header, shell.footer, shell.skipLink]) {
      expect(element.hasAttribute('inert')).toBe(false);
    }
  });
});

describe('zhen-sha debug seam', () => {
  it('stays off on a normal entry and leaves the wall-clock loop running', () => {
    window.location.hash = '#/games/zhen-sha';
    mountView();
    primeLoop();

    expect(debugApi()).toBeUndefined();
    expect(pendingFrames.size).toBe(1);
  });

  it('does not start rAF and replays the same seed + inputs deterministically', () => {
    window.location.hash =
      '#/games/zhen-sha?debug=1&seed=7&inputs=block@180,block@360,block@540,charge@541,strike@542';
    const first = mountView();
    const api = debugApi();
    expect(api?.gameId).toBe('zhen-sha');
    expect(pendingFrames.size).toBe(0);

    api!.step(543);
    const replay = api!.getState();
    expect(replay).toMatchObject({
      seed: 7,
      status: 'won',
      perfects: 3,
      score: 1900,
    });
    expect(text('status')).toBe('胜利');
    expect(text('perfects')).toBe('3');
    expect(text('score')).toBe('1900');
    expect(required<HTMLElement>(first.root, '[data-testid="overlay"]').hidden).toBe(false);

    // Restart re-arms the URL schedule, so the same run can be replayed again.
    api!.restart();
    expect(api!.getState()).toMatchObject({ status: 'playing', perfects: 0, score: 0 });
    api!.step(543);
    expect(api!.getState()).toEqual(replay);

    unmountView(first);
    const second = mountView();
    const callsBefore = second.context.calls.length;
    const strokesBefore = second.context.strokeStyles.length;
    debugApi()!.step(543);
    expect(debugApi()!.getState()).toEqual(replay);
    // The step must render synchronously, and the winning flash raised on the
    // last tick must still be drawn instead of being aged out by all 543 ticks.
    expect(second.context.calls.length).toBeGreaterThan(callsBefore);
    expect(goldFlashStrokes(second.context, strokesBefore).length).toBeGreaterThan(0);
  });

  it('ignores a pending first-visit tutorial so debug replays stay state-independent', () => {
    window.location.hash =
      '#/games/zhen-sha?debug=1&seed=7&inputs=block@180,block@360,block@540,charge@541,strike@542';
    const services = createServices(false, false);
    const view = mountView(undefined, services);
    expect(required<HTMLElement>(view.root, '[data-testid="tutorial-hint"]').hidden).toBe(
      true,
    );

    const api = debugApi()!;
    api.step(543);
    const replay = api.getState();
    expect(replay).toMatchObject({ status: 'won', perfects: 3, score: 1900 });
    // A debug perfect must never mark a real first visitor's tutorial done.
    expect(services.store.getItem('playground:v1:zhen-sha.tutorial')).toBeNull();

    // Restart must keep the same opening even if the debug run had persisted
    // something, so the URL schedule stays a complete description of the run.
    api.restart();
    api.step(543);
    expect(api.getState()).toEqual(replay);
    expect(services.store.getItem('playground:v1:zhen-sha.tutorial')).toBeNull();
  });

  it('ages the flash from its event tick instead of the whole step span', () => {
    window.location.hash = '#/games/zhen-sha?debug=1&inputs=block@180';
    const view = mountView();
    const api = debugApi()!;

    // One call spans 181 ticks but the perfect parry lands on the last one, so
    // its flash must be almost full rather than already expired.
    api.step(181);
    expect(api.getState()).toMatchObject({ status: 'playing', perfects: 1 });
    expect(goldFlashStrokes(view.context).length).toBeGreaterThan(0);

    const strokesBeforeDecay = view.context.strokeStyles.length;
    api.step(60);
    expect(goldFlashStrokes(view.context, strokesBeforeDecay)).toHaveLength(0);
  });

  it('steps 180 ticks then lands three blocks and the 541/542 finisher', () => {
    window.location.hash = '#/games/zhen-sha?debug=1&seed=9';
    mountView();
    const api = debugApi()!;

    api.step(180);
    api.input('block');
    api.step(180);
    api.input('block');
    api.step(180);
    api.input('block');
    api.step(1);
    expect(api.getState()).toMatchObject({ perfects: 3, score: 900 });
    expect(api.getState().breakTicksLeft).toBeGreaterThan(0);

    api.input('charge', 541);
    api.step(1);
    api.input('strike', 542);
    api.step(1);

    expect(api.getState()).toMatchObject({
      seed: 9,
      status: 'won',
      perfects: 3,
      score: 1900,
      step: 543,
    });
  });

  it('edges a held press by fixed steps so tick 27 charges it', () => {
    window.location.hash = '#/games/zhen-sha?debug=1&inputs=block@180,block@360,block@540';
    const view = mountView();
    const api = debugApi()!;
    api.step(541);
    expect(api.getState().breakTicksLeft).toBeGreaterThan(0);

    view.stage.dispatchEvent(pointerEvent('pointerdown'));
    api.step(26);
    expect(api.getState().charging).toBe(false);
    api.step(1);
    expect(api.getState().charging).toBe(true);

    view.stage.dispatchEvent(pointerEvent('pointerup'));
    api.step(1);
    expect(api.getState()).toMatchObject({ status: 'won', charging: false, score: 1900 });
  });

  it('loses after 600 input-free fixed ticks', () => {
    window.location.hash = '#/games/zhen-sha?debug=1';
    mountView();
    const api = debugApi()!;

    api.step(600);

    expect(api.getState()).toMatchObject({ status: 'lost', hits: MAX_HITS, seed: 1 });
    expect(text('status')).toBe('失败');
    expect(text('hits')).toBe(`3 / ${MAX_HITS}`);
  });

  it('removes __playground and the exact listeners on destroy', () => {
    window.location.hash = '#/games/zhen-sha?debug=1';
    const log = recordListenerCalls();
    const view = mountView();
    expect(debugApi()?.gameId).toBe('zhen-sha');

    const restartButton = required<HTMLButtonElement>(
      view.root,
      '[data-testid="restart-button"]',
    );
    const overlayRestart = required<HTMLButtonElement>(
      view.root,
      '[data-testid="overlay-restart"]',
    );
    const saveSeal = required<HTMLButtonElement>(
      view.root,
      '[data-testid="overlay-save-seal"]',
    );
    const expected: readonly (readonly [EventTarget, string])[] = [
      [view.stage, 'pointerdown'],
      [view.stage, 'pointerup'],
      [view.stage, 'pointercancel'],
      [view.stage, 'lostpointercapture'],
      [document, 'visibilitychange'],
      [restartButton, 'click'],
      [overlayRestart, 'click'],
      [saveSeal, 'click'],
    ];

    view.handle.destroy();
    view.handle.destroy();

    expect(debugApi()).toBeUndefined();
    expectTrackedListenersRemoved(log, expected);
  });

  it('removes __playground when the mount signal aborts', () => {
    window.location.hash = '#/games/zhen-sha?debug=1';
    const controller = new AbortController();
    mountView(controller.signal);
    expect(debugApi()?.gameId).toBe('zhen-sha');

    controller.abort();

    expect(debugApi()).toBeUndefined();
  });
});

describe('first-visit tutorial', () => {
  function mountFirstVisit(reduceMotion = false): {
    view: MountedView;
    services: TestServices;
  } {
    const services = createServices(reduceMotion, false);
    const view = mountView(undefined, services);
    return { view, services };
  }

  function hint(root: ParentNode): HTMLElement {
    return required<HTMLElement>(root, '[data-testid="tutorial-hint"]');
  }

  function note(root: ParentNode, testId: string): HTMLElement {
    return required<HTMLElement>(root, `[data-testid="${testId}"]`);
  }

  /** Destroy the current view and mount a fresh one over the same storage. */
  function remount(services: GameServices): MountedView {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
    const view = mountView(undefined, services);
    primeLoop();
    return view;
  }

  it('shows a short hint, hides the long notes and stretches the opening wind-up', () => {
    const { view } = mountFirstVisit();
    primeLoop();

    const tutorial = hint(view.root);
    expect(tutorial.hidden).toBe(false);
    expect(tutorial.dataset.motion).toBe('animated');
    const copy =
      required<HTMLElement>(view.root, '[data-testid="tutorial-copy"]').textContent?.trim() ?? '';
    expect(copy).toBe(TUTORIAL_HINT_TEXT);
    expect((copy.match(/[\u4e00-\u9fff]/g) ?? []).length).toBeLessThanOrEqual(6);
    expect(note(view.root, 'gesture-note').hidden).toBe(true);
    expect(note(view.root, 'sidebar-note').hidden).toBe(true);

    // The opening impact sits at the stretched wind-up (>= 1.5x baseline). At
    // the ordinary 180-tick impact a tap would be 90 ticks late and miss.
    advanceTicks(TUTORIAL_FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(1);
    expect(text('judgement')).toBe('完美格挡');
  });

  it('pulses the hint ring only when reduce motion is off', () => {
    const animated = mountFirstVisit();
    const animatedRing = required<HTMLElement>(
      animated.view.root,
      '[data-testid="tutorial-ring"]',
    );
    expect(animatedRing.style.getPropertyValue('animation')).toBe(
      'zhen-sha-tutorial-pulse 1100ms ease-in-out infinite',
    );
    unmountView(animated.view);

    const reduced = mountFirstVisit(true);
    const reducedRing = required<HTMLElement>(
      reduced.view.root,
      '[data-testid="tutorial-ring"]',
    );
    expect(reducedRing.style.getPropertyValue('animation')).toBe('');
  });

  it('hides the hint immediately and persists done on the first perfect parry', () => {
    const { view, services } = mountFirstVisit();
    primeLoop();
    const tutorial = hint(view.root);

    advanceTicks(TUTORIAL_FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(1);

    expect(text('judgement')).toBe('完美格挡');
    expect(tutorial.hidden).toBe(true);
    expect(services.store.getItem('playground:v1:zhen-sha.tutorial')).toBe(TUTORIAL_DONE);
    expect(services.storage.getString(TUTORIAL_STORAGE_KEY, '')).toBe(TUTORIAL_DONE);
    // The long notes come back once the tutorial is over.
    expect(note(view.root, 'gesture-note').hidden).toBe(false);
    expect(note(view.root, 'sidebar-note').hidden).toBe(false);
  });

  it('keeps the tutorial pending after a normal parry', () => {
    const { view, services } = mountFirstVisit();
    primeLoop();
    const tutorial = hint(view.root);

    // Tap 10 ticks before impact: inside the normal band, outside perfect.
    advanceTicks(TUTORIAL_FIRST_TELEGRAPH_TICKS - 10);
    tap();
    advanceTicks(2);

    expect(text('judgement')).toBe('普通格挡');
    expect(text('perfects')).toBe('0');
    expect(momentum().dataset.filled).toBe('0');
    // Only a perfect parry finishes the first-visit tutorial.
    expect(tutorial.hidden).toBe(false);
    expect(note(view.root, 'gesture-note').hidden).toBe(true);
    expect(services.store.getItem('playground:v1:zhen-sha.tutorial')).toBeNull();
    expect(services.storage.getString(TUTORIAL_STORAGE_KEY, '')).toBe('');

    // The next killing move is still perfect, and that perfect ends it.
    advanceTicks(TELEGRAPH_TICKS + RECOVERY_TICKS - 2);
    tap();
    advanceTicks(2);

    expect(text('judgement')).toBe('完美格挡');
    expect(tutorial.hidden).toBe(true);
    expect(services.store.getItem('playground:v1:zhen-sha.tutorial')).toBe(TUTORIAL_DONE);
  });

  it('re-reads a cleared tutorial key on restart while still mounted', () => {
    const { view, services } = mountFirstVisit();
    primeLoop();
    const tutorial = hint(view.root);

    advanceTicks(TUTORIAL_FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(2);
    expect(tutorial.hidden).toBe(true);
    expect(services.storage.getString(TUTORIAL_STORAGE_KEY, '')).toBe(TUTORIAL_DONE);

    // Clearing the key while mounted must not require a remount: the restart
    // entry itself re-reads storage.
    services.storage.remove(TUTORIAL_STORAGE_KEY);
    required<HTMLButtonElement>(view.root, '[data-testid="restart-button"]').click();
    primeLoop();

    expect(tutorial.hidden).toBe(false);
    expect(note(view.root, 'gesture-note').hidden).toBe(true);
    expect(note(view.root, 'sidebar-note').hidden).toBe(true);

    // The re-read state also restores the stretched opening: the original
    // 180-tick impact is a whiff, and the 270-tick impact is perfect.
    advanceTicks(FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(2);
    expect(text('judgement')).toBe('落空');

    required<HTMLButtonElement>(view.root, '[data-testid="restart-button"]').click();
    primeLoop();
    advanceTicks(TUTORIAL_FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(1);

    expect(text('judgement')).toBe('完美格挡');
    expect(tutorial.hidden).toBe(true);
    expect(services.store.getItem('playground:v1:zhen-sha.tutorial')).toBe(TUTORIAL_DONE);
  });

  it('stays hidden across both restart entries and a remount', () => {
    const { view, services } = mountFirstVisit();
    primeLoop();
    const tutorial = hint(view.root);

    advanceTicks(TUTORIAL_FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(2);
    expect(tutorial.hidden).toBe(true);

    // The restart button starts a normal duel: a tap on the original 180-tick
    // impact is perfect again, so the opening stretch is gone.
    required<HTMLButtonElement>(view.root, '[data-testid="restart-button"]').click();
    primeLoop();
    advanceTicks(FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(2);
    expect(text('judgement')).toBe('完美格挡');
    expect(tutorial.hidden).toBe(true);

    // Lose, then use the settlement overlay's restart entry.
    advanceTicks(800);
    expect(text('status')).toBe('失败');
    const overlay = required<HTMLElement>(view.root, '[data-testid="overlay"]');
    expect(overlay.hidden).toBe(false);
    required<HTMLButtonElement>(view.root, '[data-testid="overlay-restart"]').click();
    expect(tutorial.hidden).toBe(true);

    // A fresh mount over the same storage is still quiet.
    const remounted = remount(services);
    expect(hint(remounted.root).hidden).toBe(true);
    expect(note(remounted.root, 'gesture-note').hidden).toBe(false);
  });

  it('shows the tutorial again after the done key is cleared', () => {
    const { view, services } = mountFirstVisit();
    primeLoop();
    advanceTicks(TUTORIAL_FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(2);
    expect(hint(view.root).hidden).toBe(true);

    services.storage.remove(TUTORIAL_STORAGE_KEY);
    expect(services.store.getItem('playground:v1:zhen-sha.tutorial')).toBeNull();

    const remounted = remount(services);
    // The previous unfinished duel is offered for resume on the remount; pick
    // a fresh start to reach the tutorial's stretched opening again.
    const discard = remounted.root.querySelector<HTMLButtonElement>(
      '[data-testid="run-discard"]',
    );
    expect(discard).not.toBeNull();
    discard?.click();
    // The discard started a fresh wall-clock loop; prime its zero-delta frame
    // exactly as the remount helper does before advancing ticks.
    primeLoop();
    const tutorial = hint(remounted.root);
    expect(tutorial.hidden).toBe(false);
    expect(note(remounted.root, 'gesture-note').hidden).toBe(true);

    // The cleared state also restores the stretched opening wind-up.
    advanceTicks(TUTORIAL_FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(1);
    expect(text('judgement')).toBe('完美格挡');
  });

  it('uses the static hint branch when reduce motion is requested', () => {
    const { view } = mountFirstVisit(true);
    primeLoop();

    const tutorial = hint(view.root);
    expect(tutorial.hidden).toBe(false);
    expect(tutorial.dataset.motion).toBe('static');

    // The static contour still marks the timing: the perfect tap works.
    advanceTicks(TUTORIAL_FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(1);
    expect(text('judgement')).toBe('完美格挡');
  });

  it('keeps gestures and settlement working while the hint is visible', () => {
    const { view } = mountFirstVisit();
    primeLoop();
    const tutorial = hint(view.root);
    expect(tutorial.hidden).toBe(false);

    // An early tap is still judged (a whiff) and leaves the hint in place.
    tap();
    advanceTicks(2);
    expect(text('judgement')).toBe('落空');
    expect(tutorial.hidden).toBe(false);

    // A long press charges and the release strikes without the hint layer
    // intercepting the pointer events.
    view.stage.dispatchEvent(pointerEvent('pointerdown'));
    expect(view.stage.classList.contains('is-pressed')).toBe(true);
    advanceMs(250);
    view.stage.dispatchEvent(pointerEvent('pointerup'));
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
    expect(tutorial.hidden).toBe(false);

    // Three unparried moves still settle the duel while the tutorial is
    // pending; the defeat overlay wins over the hint.
    advanceTicks(800);
    expect(text('status')).toBe('失败');
    expect(tutorial.hidden).toBe(true);
    expect(required<HTMLElement>(view.root, '[data-testid="overlay"]').hidden).toBe(false);

    // Restarting keeps the still-pending tutorial visible.
    required<HTMLButtonElement>(view.root, '[data-testid="overlay-restart"]').click();
    expect(tutorial.hidden).toBe(false);
  });
});

describe('audio wiring', () => {
  /** The nine sounding engine events, each mapped to its own semantic tone. */
  const SEMANTIC_SOUND_EVENTS: readonly SoundEvent[] = [
    'perfect',
    'normal',
    'miss',
    'hit',
    'strike',
    'break',
    'finisher',
    'win',
    'lose',
  ];

  /** Observable AudioService double: records every event the view plays. */
  class RecordingAudio {
    readonly played: SoundEvent[] = [];
    readonly play = vi.fn((event: SoundEvent) => {
      this.played.push(event);
    });
    readonly unlock = vi.fn();

    clear(): void {
      this.played.length = 0;
      this.play.mockClear();
      this.unlock.mockClear();
    }
  }

  function createSoundServices(): {
    services: GameServices;
    audio: RecordingAudio;
  } {
    const store = new MemoryStore();
    const storage = new StorageService(store);
    storage.set(TUTORIAL_STORAGE_KEY, TUTORIAL_DONE);
    const audio = new RecordingAudio();
    return {
      services: {
        storage,
        audio: audio as unknown as AudioService,
        reduceMotion: false,
      },
      audio,
    };
  }

  function closeSoundView(): void {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
    delete (window as unknown as ZhenShaDebugWindow).__playground;
  }

  /**
   * Mount a fresh debug round with the recording audio stub, apply one input
   * schedule, and return the tones it asked for plus the resulting snapshot.
   * The view is always torn down so cases cannot leak into one another.
   */
  function runSoundRound(
    schedule: readonly (readonly [ZhenShaAction, number])[],
    ticks: number,
  ): {
    readonly sounds: SoundEvent[];
    readonly state: ZhenShaDebugStateWithSettlement;
  } {
    const { services, audio } = createSoundServices();
    mountDebugView(undefined, services);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('expected the zhen-sha debug seam to be installed');
    }
    try {
      for (const [action, tick] of schedule) {
        api.input(action, tick);
      }
      api.step(ticks);
      return { sounds: [...audio.played], state: api.getState() };
    } finally {
      closeSoundView();
    }
  }

  it('plays the perfect tone for a tap at the impact tick and unlocks audio', () => {
    const { services, audio } = createSoundServices();
    mountView(undefined, services);
    primeLoop();

    advanceTicks(FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(2);

    expect(audio.played).toEqual(['perfect']);
    expect(audio.unlock).toHaveBeenCalled();
  });

  it('maps the nine sounding engine events to their same-named semantic tones', () => {
    const cases: readonly {
      readonly name: string;
      readonly schedule: readonly (readonly [ZhenShaAction, number])[];
      readonly ticks: number;
      readonly sounds: readonly SoundEvent[];
    }[] = [
      {
        name: 'perfect',
        schedule: [['block', 180]],
        ticks: 181,
        sounds: ['perfect'],
      },
      {
        name: 'normal',
        schedule: [['block', 190]],
        ticks: 191,
        sounds: ['normal'],
      },
      {
        name: 'miss',
        schedule: [['block', 0]],
        ticks: 1,
        sounds: ['miss'],
      },
      { name: 'hit', schedule: [], ticks: 199, sounds: ['hit'] },
      {
        name: 'strike',
        schedule: [
          ['charge', 0],
          ['strike', 1],
        ],
        ticks: 2,
        sounds: ['strike'],
      },
      {
        name: 'break',
        schedule: [
          ['block', 180],
          ['block', 360],
          ['block', 540],
        ],
        ticks: 541,
        sounds: ['perfect', 'perfect', 'perfect', 'break'],
      },
      {
        name: 'finisher and win',
        schedule: [
          ['block', 180],
          ['block', 360],
          ['block', 540],
          ['charge', 541],
          ['strike', 542],
        ],
        ticks: 543,
        sounds: ['perfect', 'perfect', 'perfect', 'break', 'finisher', 'win'],
      },
      {
        name: 'lose',
        schedule: [],
        ticks: 595,
        sounds: ['hit', 'hit', 'hit', 'lose'],
      },
    ];

    const seen: SoundEvent[] = [];
    for (const testCase of cases) {
      const { sounds } = runSoundRound(testCase.schedule, testCase.ticks);
      expect(sounds, testCase.name).toEqual(testCase.sounds);
      seen.push(...sounds);
    }

    // All nine sounding events are covered, each with its own semantic event,
    // and no generic legacy tone (blip / flag / mine / reset / start) leaks in.
    expect([...new Set(seen)]).toEqual(SEMANTIC_SOUND_EVENTS);
  });

  it('stays silent when the break ends', () => {
    const { sounds, state } = runSoundRound(
      [
        ['block', 180],
        ['block', 360],
        ['block', 540],
      ],
      780,
    );

    // The break-end engine event has no tone: only the three perfects and the
    // break itself sounded, never the old `start` mapping.
    expect(sounds).toEqual(['perfect', 'perfect', 'perfect', 'break']);
    expect(sounds).not.toContain('start');
    expect(state).toMatchObject({
      status: 'playing',
      momentum: 0,
      breakTicksLeft: 0,
    });
  });

  it('keeps restarting on reset without replaying an engine tone', () => {
    const { services, audio } = createSoundServices();
    const view = mountDebugView(undefined, services);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('expected the zhen-sha debug seam to be installed');
    }

    // The panel restart is not an engine action: it keeps the shared reset.
    required<HTMLButtonElement>(view.root, '[data-testid="restart-button"]').click();
    expect(audio.played).toEqual(['reset']);

    audio.clear();
    playWin(api);
    expect(audio.played.at(-1)).toBe('win');

    // The settlement restart keeps the same reset cue and never a semantic
    // action tone borrowed from the finished round.
    audio.clear();
    required<HTMLButtonElement>(view.root, '[data-testid="overlay-restart"]').click();
    expect(audio.played).toEqual(['reset']);
  });
});

describe('zhen-sha automatic report history', () => {
  function reportEntries(services: TestServices): ReportHistoryEntry[] {
    return createReportHistory(services.storage).list();
  }

  it('appends exactly one won record with the perfect count', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
      const services = createServices();
      mountDebugView(undefined, services);
      const api = debugApi();
      if (api === undefined) {
        throw new Error('the debug seam should be installed');
      }

      playWin(api);

      const entries = reportEntries(services);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.card).toMatchObject({
        gameId: 'zhen-sha',
        result: 'won',
        primaryNumber: 3,
        timeLabel: '2026-12-04 08:05',
      });
      expect(entries[0]?.at).toBe(
        new Date(2026, 11, 4, 8, 5, 30).getTime(),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('appends one lost record and never appends on later steps or restart', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
      const services = createServices();
      mountDebugView(undefined, services);
      const api = debugApi();
      if (api === undefined) {
        throw new Error('the debug seam should be installed');
      }

      api.step(600);
      expect(api.getState().status).toBe('lost');

      const entries = reportEntries(services);
      expect(entries).toHaveLength(1);
      expect(entries[0]?.card).toMatchObject({
        gameId: 'zhen-sha',
        result: 'lost',
        primaryNumber: 0,
      });

      // Later frames reuse the frozen settlement instead of appending again.
      // Advancing the clock catches a recreated settlement that same-minute
      // content dedupe would otherwise hide.
      vi.setSystemTime(new Date(2026, 11, 4, 8, 25, 0));
      api.step(12);
      expect(reportEntries(services)).toHaveLength(1);

      required<HTMLButtonElement>(
        mounted!.root,
        '[data-testid="overlay-restart"]',
      ).click();
      expect(api.getState().status).toBe('playing');
      expect(reportEntries(services)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('zhen-sha daily settlement', () => {
  // 1970-01-06 is the sixth day of the rotation, so it selects Zhen Sha and
  // keeps this suite independent of the current local date.
  const DAILY_DATE = '1970-01-06';
  const DAILY_STORAGE_KEY = `playground:v1:${DAILY_RECORD_STORAGE_KEY}`;

  /** The fixed daily opening the daily link hands to the game. */
  function dailyStart(): GameStart {
    const seed = dailySeed(DAILY_DATE, 'zhen-sha');
    if (typeof seed !== 'number') {
      throw new Error(`Expected ${DAILY_DATE} to rotate to zhen-sha`);
    }
    return { seed, config: { difficulty: 'normal' }, daily: DAILY_DATE };
  }

  /** The raw namespaced daily-history value, or null when nothing was written. */
  function dailyRaw(services: TestServices): string | null {
    return services.store.getItem(DAILY_STORAGE_KEY);
  }

  /** Decode the settlement's shared action to read this round's summary card. */
  function settlementSummary(root: HTMLElement): ReportCard {
    const input = root.querySelector<HTMLInputElement>(
      '[data-testid="challenge-link-input"]',
    );
    if (input === null) {
      throw new Error('Expected the settlement challenge link');
    }
    const url = new URL(input.value);
    const query = url.hash.includes('?')
      ? url.hash.slice(url.hash.indexOf('?') + 1)
      : '';
    const code = new URLSearchParams(query).get('challenge');
    const decoded = decodeChallengeLink(code ?? '');
    if (!decoded.ok) {
      throw new Error(decoded.message);
    }
    return decoded.card;
  }

  function requiredApi(): ZhenShaDebugApiWithSettlement {
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    return api;
  }

  it('records exactly one daily check-in for a won daily round', () => {
    expect(dailyGameId(DAILY_DATE)).toBe('zhen-sha');
    const services = createServices();
    const view = mountDebugView(undefined, services, dailyStart());

    const state = playWin(requiredApi());
    expect(state.status).toBe('won');

    const summary = settlementSummary(view.root);
    expect(summary).toMatchObject({
      gameId: 'zhen-sha',
      result: 'won',
      primaryNumber: 3,
    });
    expect(createDailyRecords(services.storage).list()).toEqual([
      { date: DAILY_DATE, game: 'zhen-sha', card: summary },
    ]);
    // The daily check-in does not replace the existing report-history rule.
    const report = createReportHistory(services.storage).list();
    expect(report).toHaveLength(1);
    expect(report[0]?.card).toEqual(summary);
  });

  it('records exactly one daily check-in for a lost daily round', () => {
    const services = createServices();
    const view = mountDebugView(undefined, services, dailyStart());
    const api = requiredApi();

    api.step(600);
    expect(api.getState().status).toBe('lost');

    const summary = settlementSummary(view.root);
    expect(summary).toMatchObject({
      gameId: 'zhen-sha',
      result: 'lost',
      primaryNumber: 0,
    });
    expect(createDailyRecords(services.storage).list()).toEqual([
      { date: DAILY_DATE, game: 'zhen-sha', card: summary },
    ]);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('keeps the first daily check-in when the finished settlement syncs again', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
      const services = createServices();
      mountDebugView(undefined, services, dailyStart());
      const api = requiredApi();
      playWin(api);

      const raw = dailyRaw(services);
      expect(raw).not.toBeNull();

      // Later frames reuse the frozen settlement instead of writing again.
      // Advancing the clock catches a recreated settlement that same-minute
      // content dedupe would otherwise hide.
      vi.setSystemTime(new Date(2026, 11, 4, 8, 25, 0));
      api.step(12);
      api.step(12);

      expect(dailyRaw(services)).toBe(raw);
      expect(createDailyRecords(services.storage).list()).toHaveLength(1);
      expect(createReportHistory(services.storage).list()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reuses the same date and keeps the first check-in after a restart settles', () => {
    const services = createServices();
    const view = mountDebugView(undefined, services, dailyStart());
    const api = requiredApi();
    playWin(api);
    expect(api.getState().status).toBe('won');
    const firstRaw = dailyRaw(services);
    expect(firstRaw).not.toBeNull();

    required<HTMLButtonElement>(
      view.root,
      '[data-testid="overlay-restart"]',
    ).click();
    expect(api.getState().status).toBe('playing');
    api.step(600);
    expect(api.getState().status).toBe('lost');

    // The same date is still used, and first-write-wins leaves the stored
    // payload byte-identical to the first round's.
    expect(dailyRaw(services)).toBe(firstRaw);
    const entries = createDailyRecords(services.storage).list();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.card.result).toBe('won');
    // The report history keeps following its existing rules: the lost round
    // has a different card, so it is recorded too.
    expect(createReportHistory(services.storage).list()).toHaveLength(2);
  });

  it('never writes daily history for an ordinary round', () => {
    const services = createServices();
    mountDebugView(undefined, services);
    playWin(requiredApi());

    expect(dailyRaw(services)).toBeNull();
    expect(createDailyRecords(services.storage).list()).toEqual([]);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('never writes daily history for a challenge round without a daily date', () => {
    const friendCard: ReportCard = {
      gameId: 'zhen-sha',
      gameTitle: '镇煞',
      result: 'lost',
      primaryNumber: 0,
      secondaryNumbers: [2.1, 1, 4],
      timeLabel: '2026-12-05 20:00',
      accent: '#f6c453',
    };
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
      challenge: { card: friendCard },
    };
    const services = createServices();
    mountDebugView(undefined, services, start);
    playWin(requiredApi());

    expect(dailyRaw(services)).toBeNull();
    expect(createDailyRecords(services.storage).list()).toEqual([]);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('opens and settles the same daily round from the same daily start twice', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
      const first = mountDebugView(undefined, createServices(), dailyStart());
      const firstInitial = requiredApi().getState();
      const firstState = playWin(requiredApi());
      const firstSummary = settlementSummary(first.root);
      unmountView(first);

      const second = mountDebugView(undefined, createServices(), dailyStart());
      const secondInitial = requiredApi().getState();
      const secondState = playWin(requiredApi());
      const secondSummary = settlementSummary(second.root);

      // The same daily start replays the same opening and the same settlement.
      expect(secondInitial).toEqual(firstInitial);
      expect(secondState).toEqual(firstState);
      expect(secondState.seed).toBe(firstState.seed);
      expect(secondSummary).toEqual(firstSummary);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('zhen-sha ghost race wiring', () => {
  /** The same winning schedule the debug-play helper applies, in engine ticks. */
  const GHOST_WIN_INPUTS: readonly { action: GhostAction; tick: number }[] = [
    { action: 'block', tick: 180 },
    { action: 'block', tick: 360 },
    { action: 'block', tick: 540 },
    { action: 'charge', tick: 541 },
    { action: 'strike', tick: 542 },
  ];

  /**
   * The same win, but the finisher lands 59 ticks later than the local
   * `playWin()` run, so the local player is faster by exactly 0.5 s.
   */
  const SLOWER_GHOST_INPUTS: readonly { action: GhostAction; tick: number }[] = [
    { action: 'block', tick: 180 },
    { action: 'block', tick: 360 },
    { action: 'block', tick: 540 },
    { action: 'charge', tick: 600 },
    { action: 'strike', tick: 601 },
  ];

  /** Record one deterministic ghost run through the real session API. */
  function recordGhostRun(
    inputs: readonly { action: GhostAction; tick: number }[],
    firstTelegraphTicks = FIRST_TELEGRAPH_TICKS,
  ): GhostRun {
    const session = createGhostSession({ firstTelegraphTicks });
    const engine = new ZhenShaEngine(undefined, { firstTelegraphTicks });
    for (const input of inputs) {
      engine.input(input.action, input.tick);
      session.recordInput(input.action, input.tick);
    }
    while (engine.currentStatus === 'playing') {
      engine.step();
    }
    const snapshot = engine.snapshot();
    if (snapshot.status === 'playing') {
      throw new Error('ghost engine did not settle');
    }
    return session.finishLocal({
      status: snapshot.status,
      elapsedMs: snapshot.elapsedMs,
      perfects: snapshot.perfects,
    });
  }

  function ghostStart(run: GhostRun): GameStart {
    return { seed: 7, config: { difficulty: 'normal' }, ghost: run };
  }

  function ghostActions(root: HTMLElement): HTMLElement[] {
    return [...root.querySelectorAll<HTMLElement>('[data-testid="ghost-action"]')];
  }

  /** The "再打这个影子" replay links of the current settlement. */
  function ghostReplays(root: HTMLElement): HTMLAnchorElement[] {
    return [
      ...root.querySelectorAll<HTMLAnchorElement>('[data-testid="ghost-replay"]'),
    ];
  }

  function requiredApi(): ZhenShaDebugApiWithSettlement {
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    return api;
  }

  /** Decode the one copy-ghost action's read-only field into a GhostRun. */
  function decodeGhostAction(root: HTMLElement): GhostRun {
    const actions = ghostActions(root);
    expect(actions).toHaveLength(1);
    const input = actions[0]?.querySelector<HTMLInputElement>(
      '[data-testid="ghost-link-input"]',
    );
    expect(input).not.toBeNull();
    const url = new URL(input?.value ?? '');
    const query = url.hash.includes('?')
      ? url.hash.slice(url.hash.indexOf('?') + 1)
      : '';
    const code = new URLSearchParams(query).get('ghost');
    expect(code).not.toBeNull();
    const decoded = decodeGhostLink(code ?? '');
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      throw new Error(decoded.message);
    }
    return decoded.run;
  }

  /** A validated recording must replay to the recorded result on a fresh session. */
  function expectReplayReproduces(run: GhostRun): void {
    expect(validateGhostRun(run).ok).toBe(true);
    const session = createGhostSession({ run });
    expect(session.finishLocal(run.result).result).toEqual(run.result);
  }

  it('records the engine-applied absolute ticks into a valid shareable run', () => {
    const view = mountDebugSeed(7);
    const api = requiredApi();
    const state = playWin(api);

    // A recording session observes no ghost yet.
    expect(api.getState().ghost).toEqual({
      mode: 'recording',
      snapshot: null,
      display: null,
      comparison: null,
    });
    expect(required<HTMLElement>(view.root, '[data-testid="ghost-compare"]').hidden).toBe(
      true,
    );

    const run = decodeGhostAction(view.root);
    expect(run.inputs).toEqual([
      { action: 'block', tick: 180 },
      { action: 'block', tick: 360 },
      { action: 'block', tick: 540 },
      { action: 'charge', tick: 541 },
      { action: 'strike', tick: 542 },
    ]);
    expect(run.firstTelegraphTicks).toBe(FIRST_TELEGRAPH_TICKS);
    expect(run.result).toEqual({
      status: 'won',
      elapsedMs: state.elapsedMs,
      perfects: state.perfects,
    });
    expect(validateGhostRun(run).ok).toBe(true);
    // The recording is also the only mode that offers the share action.
    expect(
      required<HTMLElement>(view.root, '[data-testid="ghost-button"]').textContent,
    ).toBe('复制幽灵链接');
  });

  it('offers 再打这个影子 beside 复制幽灵链接, linked to this run, exactly once', () => {
    const view = mountDebugSeed(7);
    const api = requiredApi();
    playWin(api);

    const actions = ghostActions(view.root);
    const replays = ghostReplays(view.root);
    expect(actions).toHaveLength(1);
    expect(replays).toHaveLength(1);
    const action = actions[0];
    const replay = replays[0];
    if (action === undefined || replay === undefined) {
      throw new Error('the settlement should offer both ghost actions');
    }
    // Both actions belong to the one settlement element the view appends and
    // clears through its existing slot.
    expect(action.contains(replay)).toBe(true);
    expect(
      required<HTMLElement>(action, '[data-testid="ghost-button"]').textContent,
    ).toBe('复制幽灵链接');
    expect(replay.textContent).toBe('再打这个影子');
    expect(replay.getAttribute('href')).toMatch(
      /^#\/games\/zhen-sha\?ghost=[A-Za-z0-9_-]+$/,
    );

    // The href is the canonical ghost route for the very run the copy action
    // carries, so "再打这个影子" replays this settlement rather than another.
    const recorded = decodeGhostAction(view.root);
    const href = replay.getAttribute('href') ?? '';
    const code = new URLSearchParams(href.split('?').at(1) ?? '').get('ghost');
    const decoded = decodeGhostLink(code ?? '');
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      throw new Error(decoded.message);
    }
    expect(decoded.run).toEqual(recorded);

    // Later terminal syncs reuse the frozen settlement instead of appending a
    // second pair of actions.
    api.step(1);
    api.step(1);
    expect(ghostActions(view.root)).toEqual([action]);
    expect(ghostReplays(view.root)).toEqual([replay]);
  });

  it('records the pre-scheduled ?inputs= schedule at its absolute ticks', () => {
    window.location.hash =
      '#/games/zhen-sha?debug=1&seed=7&inputs=block@180,block@360,block@540,charge@541,strike@542,block@700';
    const view = mountView();
    const api = requiredApi();

    // The trailing `block@700` is scheduled past the winning tick 542; the
    // engine never applies it and the frozen run must not carry it.
    api.step(543);
    expect(api.getState()).toMatchObject({ status: 'won', perfects: 3, step: 543 });

    const run = decodeGhostAction(view.root);
    // The URL schedule is applied before the first tick (engine step 0), so a
    // recorder that used `engine.state.step` would collapse every tick to 0.
    expect(run.inputs).toEqual([
      { action: 'block', tick: 180 },
      { action: 'block', tick: 360 },
      { action: 'block', tick: 540 },
      { action: 'charge', tick: 541 },
      { action: 'strike', tick: 542 },
    ]);
    // An independent engine applying the same absolute schedule reaches the
    // recorded terminal result, so the ticks describe the duel that ran.
    const reference = new ZhenShaEngine(undefined, {
      firstTelegraphTicks: run.firstTelegraphTicks,
    });
    for (const input of run.inputs) {
      reference.input(input.action, input.tick);
    }
    while (reference.currentStatus === 'playing') {
      reference.step();
    }
    const referenceState = reference.snapshot();
    expect(run.result).toEqual({
      status: referenceState.status,
      elapsedMs: referenceState.elapsedMs,
      perfects: referenceState.perfects,
    });
    expectReplayReproduces(run);
  });

  it('records a future tick at its absolute tick and clamps an expired one', () => {
    window.location.hash = '#/games/zhen-sha?debug=1&seed=7';
    const view = mountView();
    const api = requiredApi();

    // A future tick supplied before stepping must keep 180, not the step (0).
    api.input('block', 180);
    api.step(180);
    // At engine step 180 the engine clamps a past tick to the current step.
    api.input('block', 100);
    api.step(1);
    api.input('block', 360);
    api.step(180);
    api.input('block', 540);
    api.step(180);
    api.input('charge', 541);
    api.step(1);
    api.input('strike', 542);
    api.step(1);

    expect(api.getState()).toMatchObject({ status: 'won', step: 543 });
    const run = decodeGhostAction(view.root);
    expect(run.inputs).toEqual([
      { action: 'block', tick: 180 },
      { action: 'block', tick: 180 },
      { action: 'block', tick: 360 },
      { action: 'block', tick: 540 },
      { action: 'charge', tick: 541 },
      { action: 'strike', tick: 542 },
    ]);
    expectReplayReproduces(run);
  });

  it('records the first-visit 270-tick opening into a replayable run', () => {
    const services = createServices(false, false);
    window.location.hash = '#/games/zhen-sha';
    const view = mountView(undefined, services);
    primeLoop();

    // First visit: the opening impact is stretched to 270 ticks, not 180.
    advanceTicks(TUTORIAL_FIRST_TELEGRAPH_TICKS);
    tap();
    advanceTicks(1);
    advanceTicks(179);
    tap();
    advanceTicks(1);
    advanceTicks(179);
    tap();
    advanceTicks(1);
    // Charge during the break, then release to the finisher.
    view.stage.dispatchEvent(pointerEvent('pointerdown'));
    advanceMs(250);
    view.stage.dispatchEvent(pointerEvent('pointerup'));
    advanceTicks(1);

    expect(text('status')).toBe('胜利');
    expect(overlay().hidden).toBe(false);
    const run = decodeGhostAction(view.root);
    // Hard-coding the returning-player 180 here would desynchronise a friend's
    // replay on its very first input, so this is the asserted contract.
    expect(run.firstTelegraphTicks).toBe(TUTORIAL_FIRST_TELEGRAPH_TICKS);
    expect(run.firstTelegraphTicks).not.toBe(FIRST_TELEGRAPH_TICKS);
    expect(run.result).toMatchObject({ status: 'won', perfects: 3 });
    expect(text('settlement-elapsed')).toBe(
      formatSettlementElapsed(run.result.elapsedMs),
    );
    expectReplayReproduces(run);
  });

  it('steps the replay by the local ticks and shows a ghost that is ahead', () => {
    const view = mountDebugSeed(7, ghostStart(recordGhostRun(GHOST_WIN_INPUTS)));
    const api = requiredApi();
    expect(api.getState().ghost.mode).toBe('replay');

    api.step(181);
    const state = api.getState();
    expect(state.step).toBe(181);
    expect(state.ghost.snapshot?.step).toBe(181);
    expect(state.ghost.snapshot?.score).toBe(300);
    expect(state.ghost.display).toMatchObject({
      state: 'ghost-ahead',
      visible: true,
      opacity: 1,
    });
    expect(required<HTMLElement>(view.root, '[data-testid="ghost-row"]').hidden).toBe(false);
    expect(text('ghost-status')).toBe('幽灵领先，你在追');
    expect(view.canvas.getAttribute('aria-label')).toContain('幽灵领先，你在追');
  });

  it('hides the ghost after the local score overtakes it', () => {
    // A single normal parry scores 100 on tick 190, so a local perfect on 180
    // leaves the local player ahead before the ghost has scored at all.
    const run = recordGhostRun([{ action: 'block', tick: 190 }]);
    mountDebugSeed(7, ghostStart(run));
    const api = requiredApi();

    api.step(180);
    expect(api.getState().ghost.display).toMatchObject({ state: 'level', visible: true });

    api.input('block');
    api.step(1);
    const state = api.getState();
    expect(state.score).toBe(300);
    expect(state.ghost.snapshot?.score).toBe(0);
    expect(state.ghost.display).toMatchObject({
      state: 'ghost-overtaken',
      visible: false,
      opacity: 0,
    });
    expect(text('ghost-status')).toBe('你已反超幽灵');
  });

  it('writes the live ghost label only when the race state changes', () => {
    window.location.hash = '#/games/zhen-sha?debug=1&seed=7';
    const view = mountView(
      undefined,
      createServices(),
      ghostStart(recordGhostRun([{ action: 'block', tick: 190 }])),
    );
    const api = requiredApi();
    api.step(180);

    const status = required<HTMLElement>(view.root, '[data-testid="ghost-status"]');
    expect(status.textContent).toBe('与幽灵并驾齐驱');
    const observer = new MutationObserver(() => {});
    observer.observe(status, { childList: true, characterData: true, subtree: true });
    observer.observe(view.canvas, { attributes: true, attributeFilter: ['aria-label'] });

    // Same race state for another frame: the live region and the canvas aria
    // label must not be rewritten (~60 times a second would re-announce).
    api.step(1);
    expect(observer.takeRecords()).toHaveLength(0);

    // A real state change still updates the same two places exactly once.
    api.input('block');
    api.step(1);
    expect(api.getState().ghost.display).toMatchObject({ state: 'ghost-overtaken' });
    expect(text('ghost-status')).toBe('你已反超幽灵');
    expect(view.canvas.getAttribute('aria-label')).toContain('你已反超幽灵');
    expect(observer.takeRecords().length).toBeGreaterThan(0);
    observer.disconnect();
  });

  it('settles a replay with the time difference and never offers a copy action', () => {
    const view = mountDebugSeed(7, ghostStart(recordGhostRun(SLOWER_GHOST_INPUTS)));
    const api = requiredApi();
    playWin(api);

    expect(api.getState().status).toBe('won');
    expect(text('ghost-compare')).toBe('你比他快 0.5 秒');
    expect(required<HTMLElement>(view.root, '[data-testid="ghost-compare"]').hidden).toBe(
      false,
    );
    expect(api.getState().ghost.comparison).toMatchObject({
      outcome: 'faster',
      label: '你比他快 0.5 秒',
    });
    // Replay mode is single-mode: it compares but records no local run.
    expect(ghostActions(view.root)).toHaveLength(0);
    expect(ghostReplays(view.root)).toHaveLength(0);
    expect(view.root.querySelector('[data-testid="ghost-button"]')).toBeNull();
    expect(view.root.querySelector('[data-testid="ghost-replay"]')).toBeNull();
  });

  it('reports the fallen comparison when the ghost lasted a shorter time', () => {
    // The ghost records no inputs and falls on its third hit; the local player
    // parries once and survives longer, so the ghost fell first.
    const run = recordGhostRun([]);
    mountDebugSeed(7, ghostStart(run));
    const api = requiredApi();

    api.step(190);
    api.input('block');
    api.step(1);
    api.step(1000);

    expect(api.getState().status).toBe('lost');
    expect(text('ghost-compare')).toBe('他先倒下');
    expect(api.getState().ghost.comparison).toMatchObject({ outcome: 'ghost-down' });
  });

  it('replays the recorded opening instead of a tutorial-stretched one', () => {
    // A ghost recorded with the first-visit 270-tick opening must replay at
    // 270 even when this viewer is a first visitor with the tutorial pending.
    const run = recordGhostRun(
      [
        { action: 'block', tick: 270 },
        { action: 'block', tick: 450 },
        { action: 'block', tick: 630 },
        { action: 'charge', tick: 650 },
        { action: 'strike', tick: 650 },
      ],
      270,
    );
    const services = createServices(false, false);
    window.location.hash = '#/games/zhen-sha?debug=1&seed=7';
    const view = mountView(undefined, services, ghostStart(run));
    const api = requiredApi();

    api.step(270);
    api.input('block');
    api.step(1);
    const state = api.getState();
    expect(state.ghost.snapshot?.perfects).toBe(1);
    expect(state.perfects).toBe(1);
    expect(state.ghost.display).toMatchObject({ state: 'level', visible: true });
    // The tutorial overlay still owns the hint, but the opening came from the
    // run so both engines hit their first impact together.
    expect(api.getState().ghost.snapshot?.step).toBe(271);
    expect(required<HTMLElement>(view.root, '[data-testid="status"]').textContent).toBe(
      '进行中',
    );
  });

  it('resets the replay to tick 0 on restart', () => {
    const view = mountDebugSeed(7, ghostStart(recordGhostRun(GHOST_WIN_INPUTS)));
    const api = requiredApi();
    api.step(181);
    expect(api.getState().ghost.snapshot?.step).toBe(181);
    expect(api.getState().ghost.display).toMatchObject({ state: 'ghost-ahead' });
    expect(text('ghost-status')).toBe('幽灵领先，你在追');
    expect(view.canvas.getAttribute('aria-label')).toContain('幽灵领先，你在追');

    api.restart();
    const state = api.getState();
    expect(state.step).toBe(0);
    expect(state.ghost.mode).toBe('replay');
    expect(state.ghost.snapshot?.step).toBe(0);
    expect(state.ghost.display).toMatchObject({ state: 'level', visible: true });
    // Restart must also refresh the live region and the canvas aria label.
    expect(text('ghost-status')).toBe('与幽灵并驾齐驱');
    expect(view.canvas.getAttribute('aria-label')).toContain('与幽灵并驾齐驱');
  });

  it('removes the ghost action and resets the session on restart and destroy', () => {
    const view = mountDebugSeed(7);
    const api = requiredApi();
    playWin(api);
    const firstAction = ghostActions(view.root)[0];
    const firstReplay = ghostReplays(view.root)[0];
    expect(firstAction).toBeDefined();
    expect(firstReplay).toBeDefined();
    expect(validateGhostRun(decodeGhostAction(view.root)).ok).toBe(true);

    required<HTMLButtonElement>(view.root, '[data-testid="overlay-restart"]').click();
    expect(firstAction?.isConnected).toBe(false);
    expect(firstReplay?.isConnected).toBe(false);
    expect(ghostActions(view.root)).toHaveLength(0);
    expect(ghostReplays(view.root)).toHaveLength(0);
    expect(api.getState().ghost).toEqual({
      mode: 'recording',
      snapshot: null,
      display: null,
      comparison: null,
    });

    playWin(api);
    const secondAction = ghostActions(view.root)[0];
    const secondReplay = ghostReplays(view.root)[0];
    expect(secondAction).toBeDefined();
    expect(secondReplay).toBeDefined();
    expect(secondAction).not.toBe(firstAction);
    expect(secondReplay).not.toBe(firstReplay);
    expect(secondAction?.contains(secondReplay ?? null)).toBe(true);
    expect(validateGhostRun(decodeGhostAction(view.root)).ok).toBe(true);

    view.handle.destroy();
    expect(secondAction?.isConnected).toBe(false);
    expect(secondReplay?.isConnected).toBe(false);
    expect(ghostActions(view.root)).toHaveLength(0);
    expect(ghostReplays(view.root)).toHaveLength(0);
  });

  it('removes the ghost action when the mount aborts', () => {
    window.location.hash = '#/games/zhen-sha?debug=1&seed=7';
    const controller = new AbortController();
    const view = mountView(controller.signal);
    const api = requiredApi();
    playWin(api);
    const action = ghostActions(view.root)[0];
    const replay = ghostReplays(view.root)[0];
    expect(action).toBeDefined();
    expect(replay).toBeDefined();

    controller.abort();

    expect(action?.isConnected).toBe(false);
    expect(replay?.isConnected).toBe(false);
    expect(ghostActions(view.root)).toHaveLength(0);
    expect(ghostReplays(view.root)).toHaveLength(0);
  });

  it('paints the reduced-motion ghost staff only while the race shows it', () => {
    const services = createServices(true);
    window.location.hash = '#/games/zhen-sha?debug=1&seed=7';
    const view = mountView(
      undefined,
      services,
      ghostStart(recordGhostRun([{ action: 'block', tick: 190 }])),
    );
    const api = requiredApi();

    const ghostStrokes = (): number =>
      view.context.strokeStyles.filter((style) => style === 'rgba(255, 233, 168, 0.72)')
        .length;
    const ghostArcs = (): number =>
      view.context.quadraticCurves.filter(
        (curve) => curve.controlX === 178 && curve.x === 306,
      ).length;

    const strokesBefore = ghostStrokes();
    const arcsBefore = ghostArcs();
    api.step(180);
    expect(api.getState().ghost.display).toMatchObject({
      state: 'level',
      visible: true,
    });
    expect(text('ghost-status')).toBe('与幽灵并驾齐驱');
    // Reduced motion keeps the static body: exactly one ghost staff stroke and
    // one ghost arc must appear in this visible frame.
    expect(ghostStrokes() - strokesBefore).toBe(1);
    expect(ghostArcs() - arcsBefore).toBe(1);

    // A local perfect on 180 overtakes a ghost that only scores on 190, so the
    // overtaken display must stop painting the second staff entirely.
    api.input('block');
    api.step(1);
    expect(api.getState().ghost.display).toMatchObject({
      state: 'ghost-overtaken',
      visible: false,
    });
    expect(ghostStrokes()).toBe(strokesBefore + 1);
    expect(ghostArcs()).toBe(arcsBefore + 1);
    expect(text('ghost-status')).toBe('你已反超幽灵');
  });

  it('keeps the duel playable and hides the copy action past the recorder limit', () => {
    window.location.hash = '#/games/zhen-sha?debug=1&seed=7';
    const view = mountView();
    const api = requiredApi();

    // One tick can apply many queued actions; the recorder rejects the input
    // past its contract limit with a RangeError.
    for (let index = 0; index < GHOST_MAX_INPUTS + 1; index += 1) {
      api.input('block', 180);
    }
    expect(() => api.step(181)).not.toThrow();
    expect(api.getState().status).toBe('playing');

    // The duel still settles normally; only the shareable run is dropped.
    api.step(900);
    expect(api.getState().status).toBe('lost');
    expect(overlay().hidden).toBe(false);
    expect(ghostActions(view.root)).toHaveLength(0);
    expect(required<HTMLElement>(view.root, '[data-testid="ghost-row"]').hidden).toBe(true);
    expect(
      required<HTMLButtonElement>(view.root, '[data-testid="overlay-save-seal"]')
        .disabled,
    ).toBe(false);
  }, LONG_DUEL_CASE_TIMEOUT_MS);

  it('offers a decodable copy action for a long recording below the link ceiling', () => {
    window.location.hash = '#/games/zhen-sha?debug=1&seed=7';
    const view = mountView();
    const api = requiredApi();

    // 1500 inputs stay under GHOST_MAX_INPUTS and, after the ceiling was raised
    // to cover the worst legal run, also under GHOST_LINK_MAX_CODE_LENGTH. A
    // long-but-legal duel must therefore stay shareable: the action must be
    // present and its link must decode back to this exact run.
    const longInputs = Array.from({ length: 1500 }, () => ({
      action: 'block' as const,
      tick: FIRST_TELEGRAPH_TICKS,
    }));
    for (const input of longInputs) {
      api.input(input.action, input.tick);
    }
    api.step(181);
    api.step(900);

    expect(api.getState().status).toBe('lost');
    expect(overlay().hidden).toBe(false);
    const decoded = decodeGhostAction(view.root);
    expect(decoded).toEqual(recordGhostRun(longInputs));
    expectReplayReproduces(decoded);
    expect(
      required<HTMLButtonElement>(view.root, '[data-testid="overlay-save-seal"]')
        .disabled,
    ).toBe(false);
  }, LONG_DUEL_CASE_TIMEOUT_MS);

  it('keeps the result page but hides the race when a carried ghost cannot be verified', () => {
    const run = recordGhostRun(GHOST_WIN_INPUTS);
    // Shape-valid but unreproducible: a replay settles to a different elapsed
    // time than the recording claims, so finishLocal throws a GhostReplayError.
    const unverifiable: GhostRun = {
      ...run,
      result: { ...run.result, elapsedMs: run.result.elapsedMs + 1000 },
    };
    window.location.hash = '#/games/zhen-sha?debug=1&seed=7';
    const view = mountView(undefined, createServices(), ghostStart(unverifiable));
    const api = requiredApi();

    expect(() => playWin(api)).not.toThrow();
    expect(api.getState().status).toBe('won');
    expect(overlay().hidden).toBe(false);
    // `compareLocal()` alone would happily render a comparison from the
    // unreproducible run; the hidden row proves finishLocal ran and rejected it.
    expect(api.getState().ghost.comparison).toBeNull();
    expect(required<HTMLElement>(view.root, '[data-testid="ghost-compare"]').hidden).toBe(
      true,
    );
    expect(ghostActions(view.root)).toHaveLength(0);
  });

  describe('ghost ledger settlement', () => {
    const NAMESPACE = 'playground:v1';
    const LEDGER_KEY = `${NAMESPACE}:${GHOST_LEDGER_STORAGE_KEY}`;
    // The sixth day of the rotation selects Zhen Sha, keeping the daily case
    // independent of the current local date.
    const DAILY_DATE = '1970-01-06';

    /** A store whose ghost.history write fails while every other key works. */
    class LedgerWriteThrowingStore extends MemoryStore {
      override setItem(key: string, value: string): void {
        if (key === LEDGER_KEY) {
          throw new Error('quota exceeded');
        }
        super.setItem(key, value);
      }
    }

    function servicesWith(store: MemoryStore): TestServices {
      const storage = new StorageService(store);
      storage.set(TUTORIAL_STORAGE_KEY, TUTORIAL_DONE);
      return {
        storage,
        audio: new AudioService(storage),
        reduceMotion: false,
        store,
      };
    }

    /** Mount the debug seam over a caller-supplied store and optional start. */
    function mountWith(store: MemoryStore, start?: GameStart): MountedView {
      window.location.hash = '#/games/zhen-sha?debug=1&seed=7';
      return mountView(undefined, servicesWith(store), start);
    }

    function dailyStart(): GameStart {
      const seed = dailySeed(DAILY_DATE, 'zhen-sha');
      if (typeof seed !== 'number') {
        throw new Error(`Expected ${DAILY_DATE} to rotate to zhen-sha`);
      }
      return { seed, config: { difficulty: 'normal' }, daily: DAILY_DATE };
    }

    function ledgerEntries(services: TestServices) {
      return createGhostLedger(services.storage).list();
    }

    function raw(services: TestServices, key: string): string | null {
      return services.store.getItem(`${NAMESPACE}:${key}`);
    }

    function ledgerWrites(services: TestServices): number {
      return services.store.writes.filter((key) => key === LEDGER_KEY).length;
    }

    it('appends one entry with the frozen run at the report-card time', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
        const services = createServices();
        const view = mountWith(services.store);
        playWin(requiredApi());

        const run = decodeGhostAction(view.root);
        const entries = ledgerEntries(services);
        expect(entries).toEqual([{ game: 'zhen-sha', at: Date.now(), run }]);
        expect(ledgerWrites(services)).toBe(1);
        expect(raw(services, GHOST_LEDGER_STORAGE_KEY)).not.toBeNull();

        // The ledger entry and the battle report share the settlement instant.
        const report = createReportHistory(services.storage).list();
        expect(report).toHaveLength(1);
        expect(report[0]?.at).toBe(entries[0]?.at);
        expect(text('settlement-elapsed')).toBe(
          formatSettlementElapsed(run.result.elapsedMs),
        );
        expect(settlementCanvas().dataset.stamps).toBe('1');
      } finally {
        vi.useRealTimers();
      }
    });

    it('appends a second entry after a restart settles a different round', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
        const services = createServices();
        const view = mountWith(services.store);
        const api = requiredApi();
        playWin(api);
        const firstRun = decodeGhostAction(view.root);
        const firstAt = Date.now();

        vi.setSystemTime(new Date(2026, 11, 4, 8, 6, 30));
        required<HTMLButtonElement>(
          view.root,
          '[data-testid="overlay-restart"]',
        ).click();
        api.step(600);
        expect(api.getState().status).toBe('lost');

        const entries = ledgerEntries(services);
        expect(entries).toHaveLength(2);
        expect(entries[0]).toEqual({
          game: 'zhen-sha',
          at: Date.now(),
          run: decodeGhostAction(view.root),
        });
        expect(entries[0]?.run.result.status).toBe('lost');
        expect(entries[1]).toEqual({
          game: 'zhen-sha',
          at: firstAt,
          run: firstRun,
        });
        expect(ledgerWrites(services)).toBe(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not append when replaying a carried ghost', () => {
      const services = createServices();
      mountWith(services.store, ghostStart(recordGhostRun(GHOST_WIN_INPUTS)));
      const api = requiredApi();
      expect(api.getState().ghost.mode).toBe('replay');

      playWin(api);

      expect(api.getState().status).toBe('won');
      expect(ledgerEntries(services)).toEqual([]);
      expect(raw(services, GHOST_LEDGER_STORAGE_KEY)).toBeNull();
      expect(ledgerWrites(services)).toBe(0);
      // The replay still settles normally and records one report card.
      expect(overlay().hidden).toBe(false);
      expect(createReportHistory(services.storage).list()).toHaveLength(1);
    });

    it('does not append when the recorder stopped before the settlement', () => {
      const services = createServices();
      mountWith(services.store);
      const api = requiredApi();

      // More inputs than the ghost contract allows: the recorder rejects them
      // and drops the shareable run, while the duel itself keeps playing.
      for (let index = 0; index < GHOST_MAX_INPUTS + 1; index += 1) {
        api.input('block', 180);
      }
      api.step(181);
      expect(api.getState().status).toBe('playing');
      api.step(900);
      expect(api.getState().status).toBe('lost');

      expect(overlay().hidden).toBe(false);
      expect(ledgerEntries(services)).toEqual([]);
      expect(raw(services, GHOST_LEDGER_STORAGE_KEY)).toBeNull();
      expect(ledgerWrites(services)).toBe(0);
    }, LONG_DUEL_CASE_TIMEOUT_MS);

    it('keeps one write and every other key byte-identical on later terminal syncs', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
        const services = createServices();
        const view = mountWith(services.store);
        const api = requiredApi();
        playWin(api);
        const before = services.store.dump();
        expect(before.get(LEDGER_KEY)).not.toBeNull();

        // A later terminal sync reuses the frozen settlement: no ledger entry,
        // report card, daily check-in or achievement count may change.
        vi.setSystemTime(new Date(2026, 11, 4, 8, 25, 0));
        api.step(12);
        api.step(12);
        api.step(12);

        expect(services.store.dump()).toEqual(before);
        expect(ledgerWrites(services)).toBe(1);
        expect(ledgerEntries(services)).toHaveLength(1);
        expect(overlay().hidden).toBe(false);
        expect(view.root.isConnected).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps settlement and the other records when the ledger write throws', () => {
      const store = new LedgerWriteThrowingStore();
      const services = servicesWith(store);
      const view = mountWith(store, dailyStart());
      const api = requiredApi();
      expect(() => playWin(api)).not.toThrow();

      expect(api.getState().status).toBe('won');
      expect(overlay().hidden).toBe(false);
      expect(settlementCanvas().dataset.stamps).toBe('1');
      expect(
        required<HTMLElement>(view.root, '[data-testid="overlay-title"]')
          .textContent,
      ).toBe('一棍定魂');
      // The share action still exists even though the ledger rejected its copy.
      expect(validateGhostRun(decodeGhostAction(view.root)).ok).toBe(true);

      expect(raw(services, GHOST_LEDGER_STORAGE_KEY)).toBeNull();
      expect(ledgerEntries(services)).toEqual([]);
      expect(createReportHistory(services.storage).list()).toHaveLength(1);
      expect(createDailyRecords(services.storage).list()).toHaveLength(1);
      const progress = raw(services, ACHIEVEMENT_PROGRESS_STORAGE_KEY);
      expect(progress).not.toBeNull();
      expect(
        (JSON.parse(progress ?? '{}') as { plays?: Record<string, number> })
          .plays?.['zhen-sha'],
      ).toBe(1);
    });

    it('replaces a corrupt ledger payload silently while the settlement continues', () => {
      const store = new MemoryStore();
      store.setItem(LEDGER_KEY, '{not-json');
      const services = servicesWith(store);
      const view = mountWith(store);
      const api = requiredApi();

      expect(() => playWin(api)).not.toThrow();

      expect(api.getState().status).toBe('won');
      expect(overlay().hidden).toBe(false);
      const run = decodeGhostAction(view.root);
      expect(ledgerEntries(services)).toEqual([
        { game: 'zhen-sha', at: expect.any(Number), run },
      ]);
      const payload = JSON.parse(store.getItem(LEDGER_KEY) ?? '{}') as {
        version?: unknown;
        entries?: readonly unknown[];
      };
      expect(payload.version).toBe(1);
      expect(payload.entries).toHaveLength(1);
      expect(createReportHistory(services.storage).list()).toHaveLength(1);
    });
  });
});

describe('zhen-sha settlement achievement feedback', () => {
  const ACHIEVEMENT_KEY = `playground:v1:${ACHIEVEMENT_PROGRESS_STORAGE_KEY}`;
  // 1970-01-06 is the sixth day of the rotation, so it selects Zhen Sha and
  // keeps this suite independent of the current local date.
  const DAILY_DATE = '1970-01-06';

  interface StoredAchievementProgress {
    version: number;
    plays: Record<string, number>;
    dailyDays: number;
  }

  function seedAchievementProgress(
    store: MemoryStore,
    plays: Partial<Record<string, number>> = {},
    dailyDays = 0,
  ): void {
    store.setItem(
      ACHIEVEMENT_KEY,
      JSON.stringify({ version: 1, plays, dailyDays }),
    );
  }

  function storedAchievementProgress(
    store: MemoryStore,
  ): StoredAchievementProgress {
    const raw = store.getItem(ACHIEVEMENT_KEY);
    if (raw === null) {
      throw new Error('expected stored achievement progress');
    }
    return JSON.parse(raw) as StoredAchievementProgress;
  }

  function dailyStart(): GameStart {
    const seed = dailySeed(DAILY_DATE, 'zhen-sha');
    if (typeof seed !== 'number') {
      throw new Error(`Expected ${DAILY_DATE} to rotate to zhen-sha`);
    }
    return { seed, config: { difficulty: 'normal' }, daily: DAILY_DATE };
  }

  /** A winning deterministic ghost run replayed through the public start. */
  function ghostReplayStart(): GameStart {
    const opening = FIRST_TELEGRAPH_TICKS;
    const inputs: readonly { action: GhostAction; tick: number }[] = [
      { action: 'block', tick: opening },
      { action: 'block', tick: opening + TELEGRAPH_TICKS + RECOVERY_TICKS },
      {
        action: 'block',
        tick: opening + 2 * (TELEGRAPH_TICKS + RECOVERY_TICKS),
      },
      {
        action: 'charge',
        tick: opening + 2 * (TELEGRAPH_TICKS + RECOVERY_TICKS) + 1,
      },
      {
        action: 'strike',
        tick: opening + 2 * (TELEGRAPH_TICKS + RECOVERY_TICKS) + 2,
      },
    ];
    const session = createGhostSession({ firstTelegraphTicks: opening });
    const engine = new ZhenShaEngine(undefined, { firstTelegraphTicks: opening });
    for (const input of inputs) {
      engine.input(input.action, input.tick);
      session.recordInput(input.action, input.tick);
    }
    while (engine.currentStatus === 'playing') {
      engine.step();
    }
    const snapshot = engine.snapshot();
    if (snapshot.status === 'playing') {
      throw new Error('ghost engine did not settle');
    }
    const run = session.finishLocal({
      status: snapshot.status,
      elapsedMs: snapshot.elapsedMs,
      perfects: snapshot.perfects,
    });
    return { seed: 7, config: { difficulty: 'normal' }, ghost: run };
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

  function settlementActionElements(root: HTMLElement) {
    return {
      save: root.querySelectorAll('[data-testid="overlay-save-seal"]').length,
      challenge: root.querySelectorAll('[data-testid="challenge-action"]').length,
      ghost: root.querySelectorAll('[data-testid="ghost-action"]').length,
    };
  }

  /** Record the achievement storage reads and writes in invocation order. */
  function trackAchievementStorage(store: MemoryStore): string[] {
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
          `get:${parsed?.plays['zhen-sha'] ?? 'absent'}:${parsed?.dailyDays ?? 'absent'}`,
        );
      }
      return value;
    });
    vi.spyOn(store, 'setItem').mockImplementation((key, value) => {
      if (key === ACHIEVEMENT_KEY) {
        const parsed = JSON.parse(String(value)) as StoredAchievementProgress;
        events.push(`set:${parsed.plays['zhen-sha']}:${parsed.dailyDays}`);
      }
      originalSet(key, value);
    });
    return events;
  }

  function requiredApi(): ZhenShaDebugApiWithSettlement {
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    return api;
  }

  it('shows the badge unlocked by an ordinary settlement and the next badge', () => {
    const services = createServices();
    const view = mountDebugView(undefined, services);
    playWin(requiredApi());

    expect(overlay().hidden).toBe(false);
    const feedbacks = achievementFeedbacks(view.root);
    expect(feedbacks).toHaveLength(1);
    expect(
      required(view.root, '.zhen-sha-overlay-actions').contains(feedbacks[0] ?? null),
    ).toBe(true);
    expect(unlockedAchievementIds(view.root)).toEqual(['zhen-sha.first']);
    expect(feedbacks[0]?.textContent).toContain('新解锁：镇煞·首局');
    expect(feedbacks[0]?.dataset.compact).toBe('true');
    expect(achievementNextText(view.root)).toMatch(
      /^下一枚：.+，还差 \d+ (局|天|款)$/,
    );
    expect(storedAchievementProgress(services.store).plays['zhen-sha']).toBe(1);
    // Existing settlement actions remain beside the feedback.
    expect(settlementActionElements(view.root)).toEqual({
      save: 1,
      challenge: 1,
      ghost: 1,
    });
  });

  it('still shows the next badge line when the settlement unlocks nothing', () => {
    const services = createServices();
    seedAchievementProgress(services.store, { 'zhen-sha': 1 });
    const view = mountDebugView(undefined, services);
    playWin(requiredApi());

    expect(achievementFeedbacks(view.root)).toHaveLength(1);
    expect(unlockedAchievementIds(view.root)).toEqual([]);
    expect(achievementNextText(view.root)).toBe(
      '下一枚：贪食蛇·首局，还差 1 局',
    );
    expect(storedAchievementProgress(services.store).plays['zhen-sha']).toBe(2);
    expect(settlementActionElements(view.root)).toEqual({
      save: 1,
      challenge: 1,
      ghost: 1,
    });
  });

  it('shows the all-unlocked copy once every badge is unlocked', () => {
    const services = createServices();
    seedAchievementProgress(
      services.store,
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
    const view = mountDebugView(undefined, services);
    playWin(requiredApi());

    expect(achievementFeedbacks(view.root)).toHaveLength(1);
    expect(unlockedAchievementIds(view.root)).toEqual([]);
    const next = required<HTMLElement>(
      view.root,
      '[data-testid="achievement-next"]',
    );
    expect(next.dataset.state).toBe('complete');
    expect(next.textContent).toBe(ALL_ACHIEVEMENTS_UNLOCKED_TEXT);
    expect(storedAchievementProgress(services.store).plays['zhen-sha']).toBe(11);
  });

  it('keeps one feedback node and does not advance progress on repeated syncs', () => {
    const services = createServices();
    seedAchievementProgress(services.store, { 'zhen-sha': 9 });
    const view = mountDebugView(undefined, services);
    const api = requiredApi();
    playWin(api);

    const firstFeedback = achievementFeedbacks(view.root)[0];
    expect(firstFeedback).toBeDefined();
    expect(unlockedAchievementIds(view.root)).toEqual([
      'zhen-sha.ten',
      'plays-10',
    ]);
    expect(storedAchievementProgress(services.store).plays['zhen-sha']).toBe(10);
    const setItem = vi.spyOn(services.store, 'setItem');

    api.step(12);
    api.step(12);
    api.step(12);

    expect(achievementFeedbacks(view.root)).toHaveLength(1);
    expect(achievementFeedbacks(view.root)[0]).toBe(firstFeedback);
    expect(unlockedAchievementIds(view.root)).toEqual([
      'zhen-sha.ten',
      'plays-10',
    ]);
    expect(
      setItem.mock.calls.filter(([key]) => key === ACHIEVEMENT_KEY),
    ).toHaveLength(0);
    expect(storedAchievementProgress(services.store).plays['zhen-sha']).toBe(10);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('clears the feedback on restart and builds a fresh node for the next duel', () => {
    const services = createServices();
    const view = mountDebugView(undefined, services);
    const api = requiredApi();
    playWin(api);
    const firstFeedback = achievementFeedbacks(view.root)[0];
    expect(firstFeedback).toBeDefined();
    expect(unlockedAchievementIds(view.root)).toEqual(['zhen-sha.first']);

    required<HTMLButtonElement>(
      view.root,
      '[data-testid="overlay-restart"]',
    ).click();
    expect(api.getState().status).toBe('playing');
    expect(achievementFeedbacks(view.root)).toHaveLength(0);
    expect(firstFeedback?.isConnected).toBe(false);
    expect(settlementActionElements(view.root)).toEqual({
      save: 1,
      challenge: 0,
      ghost: 0,
    });

    playWin(api);
    const secondFeedback = achievementFeedbacks(view.root)[0];
    expect(secondFeedback).toBeDefined();
    expect(secondFeedback).not.toBe(firstFeedback);
    expect(achievementFeedbacks(view.root)).toHaveLength(1);
    expect(unlockedAchievementIds(view.root)).toEqual([]);
    expect(storedAchievementProgress(services.store).plays['zhen-sha']).toBe(2);
  });

  it('clears the feedback on destroy', () => {
    const view = mountDebugView();
    playWin(requiredApi());
    const feedback = achievementFeedbacks(view.root)[0];
    expect(feedback).toBeDefined();

    view.handle.destroy();

    expect(feedback?.isConnected).toBe(false);
    expect(achievementFeedbacks(view.root)).toHaveLength(0);
    expect(settlementActionElements(view.root)).toEqual({
      save: 1,
      challenge: 0,
      ghost: 0,
    });
  });

  it('clears the feedback when the route unmounts the view', () => {
    window.location.hash = '#/games/zhen-sha?debug=1&seed=7';
    const controller = new AbortController();
    const view = mountView(controller.signal);
    playWin(requiredApi());
    const feedback = achievementFeedbacks(view.root)[0];
    expect(feedback).toBeDefined();

    controller.abort();

    expect(feedback?.isConnected).toBe(false);
    expect(achievementFeedbacks(view.root)).toHaveLength(0);
  });

  it('reads progress around every write and includes a daily check-in unlock', () => {
    const services = createServices();
    seedAchievementProgress(services.store, { 'zhen-sha': 0 }, 2);
    const events = trackAchievementStorage(services.store);
    const view = mountDebugView(undefined, services, dailyStart());
    playWin(requiredApi());

    expect(events[0]).toBe('get:0:2');
    expect(events.at(-1)).toBe('get:1:3');
    expect(events.indexOf('set:1:2')).toBeGreaterThan(0);
    expect(events.indexOf('set:1:3')).toBeGreaterThan(
      events.indexOf('set:1:2'),
    );
    expect(events.indexOf('set:1:3')).toBeLessThan(events.length - 1);
    expect(unlockedAchievementIds(view.root)).toEqual([
      'zhen-sha.first',
      'daily-3',
    ]);
    expect(achievementFeedbacks(view.root)).toHaveLength(1);
    expect(createDailyRecords(services.storage).list()).toHaveLength(1);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
    expect(settlementActionElements(view.root)).toEqual({
      save: 1,
      challenge: 1,
      ghost: 1,
    });
  });

  it('counts a ghost replay settlement and keeps its existing actions', () => {
    const services = createServices();
    seedAchievementProgress(services.store, { 'zhen-sha': 9 });
    const view = mountDebugView(undefined, services, ghostReplayStart());
    const api = requiredApi();
    expect(api.getState().ghost.mode).toBe('replay');
    playWin(api);

    expect(achievementFeedbacks(view.root)).toHaveLength(1);
    expect(unlockedAchievementIds(view.root)).toEqual([
      'zhen-sha.ten',
      'plays-10',
    ]);
    expect(storedAchievementProgress(services.store).plays['zhen-sha']).toBe(10);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
    // A replay never records a local run, so only the challenge action and
    // the fixed save entry remain beside the feedback.
    expect(settlementActionElements(view.root)).toEqual({
      save: 1,
      challenge: 1,
      ghost: 0,
    });
  });

  it('shows feedback with a challenge-linked settlement and keeps the challenge action', () => {
    const friendCard: ReportCard = {
      gameId: 'zhen-sha',
      gameTitle: '镇煞',
      result: 'lost',
      primaryNumber: 0,
      secondaryNumbers: [2.1, 1, 4],
      timeLabel: '2026-12-05 20:00',
      accent: '#f6c453',
    };
    const services = createServices();
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
      challenge: { card: friendCard },
    };
    const view = mountDebugView(undefined, services, start);
    playWin(requiredApi());

    expect(achievementFeedbacks(view.root)).toHaveLength(1);
    expect(unlockedAchievementIds(view.root)).toEqual(['zhen-sha.first']);
    expect(
      view.root.querySelector('[data-testid="challenge-compare"]'),
    ).not.toBeNull();
    expect(settlementActionElements(view.root)).toEqual({
      save: 1,
      challenge: 1,
      ghost: 1,
    });
  });

  it('hides feedback when only the before read fails and keeps every existing action', () => {
    const services = createServices();
    seedAchievementProgress(services.store, { 'zhen-sha': 4, tetris: 2 }, 1);
    const originalGet = services.store.getItem.bind(services.store);
    let achievementReads = 0;
    vi.spyOn(services.store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        achievementReads += 1;
        if (achievementReads === 1) {
          throw new Error('achievement storage read failed before writes');
        }
      }
      return originalGet(key);
    });
    const view = mountDebugView(undefined, services);
    playWin(requiredApi());

    // The shared settlement controller skips the after-write read when the
    // before snapshot failed, matching the pre-migration two-read behavior.
    expect(achievementReads).toBe(2);
    expect(achievementFeedbacks(view.root)).toHaveLength(0);
    expect(
      required(view.root, '.zhen-sha-overlay-actions').textContent,
    ).not.toContain('新解锁');
    const progress = storedAchievementProgress(services.store);
    expect(progress.plays['zhen-sha']).toBe(5);
    expect(progress.plays.tetris).toBe(2);
    expect(progress.dailyDays).toBe(1);
    expect(settlementActionElements(view.root)).toEqual({
      save: 1,
      challenge: 1,
      ghost: 1,
    });
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('hides feedback when only the after read fails and keeps every existing action', () => {
    const services = createServices();
    seedAchievementProgress(services.store, { 'zhen-sha': 4, tetris: 2 }, 1);
    const originalGet = services.store.getItem.bind(services.store);
    let achievementReads = 0;
    vi.spyOn(services.store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        achievementReads += 1;
        if (achievementReads === 3) {
          throw new Error('achievement storage read failed after writes');
        }
      }
      return originalGet(key);
    });
    const view = mountDebugView(undefined, services);
    playWin(requiredApi());

    expect(achievementReads).toBe(3);
    expect(achievementFeedbacks(view.root)).toHaveLength(0);
    expect(
      required(view.root, '.zhen-sha-overlay-actions').textContent,
    ).not.toContain('新解锁');
    const progress = storedAchievementProgress(services.store);
    expect(progress.plays['zhen-sha']).toBe(5);
    expect(progress.plays.tetris).toBe(2);
    expect(progress.dailyDays).toBe(1);
    expect(settlementActionElements(view.root)).toEqual({
      save: 1,
      challenge: 1,
      ghost: 1,
    });
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('hides feedback on failed reads without blocking a daily check-in or overwriting progress', () => {
    const services = createServices();
    seedAchievementProgress(services.store, { 'zhen-sha': 4, tetris: 2 }, 1);
    const originalStored = services.store.getItem(ACHIEVEMENT_KEY);
    const originalGet = services.store.getItem.bind(services.store);
    vi.spyOn(services.store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        throw new Error('achievement storage read failed');
      }
      return originalGet(key);
    });
    const view = mountDebugView(undefined, services, dailyStart());
    playWin(requiredApi());

    expect(achievementFeedbacks(view.root)).toHaveLength(0);
    expect(originalGet(ACHIEVEMENT_KEY)).toBe(originalStored);
    const progress = JSON.parse(
      originalGet(ACHIEVEMENT_KEY) ?? '{}',
    ) as StoredAchievementProgress;
    expect(progress.plays['zhen-sha']).toBe(4);
    expect(progress.plays.tetris).toBe(2);
    expect(progress.dailyDays).toBe(1);
    expect(settlementActionElements(view.root)).toEqual({
      save: 1,
      challenge: 1,
      ghost: 1,
    });
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
    expect(createDailyRecords(services.storage).list()).toHaveLength(1);
  });

  it('keeps the achievement feedback in flow and shrinks the seal on short phones', () => {
    const css = readFileSync(
      join(process.cwd(), 'src', 'games', 'zhen-sha', 'zhen-sha.css'),
      'utf8',
    );
    expect(css).toMatch(
      /\.zhen-sha-overlay-actions \.achievement-settlement\s*\{[^}]*flex:\s*1 1 100%[^}]*min-width:\s*0[^}]*max-width:\s*100%/,
    );
    expect(css).not.toMatch(
      /\.achievement-settlement\s*\{[^}]*position:\s*(?:absolute|fixed)/,
    );
    // The short-phone seal rule must sit inside the (max-width: 560px) and
    // (max-height: 680px) block and apply to `.zhen-sha-settlement-canvas`
    // directly: a rule that depends on a class added at settlement time can
    // be applied a frame late in WebKit, letting 375x667 overflow. The seal
    // must stay above the 320x640 e2e minimum (120px) and small enough to
    // leave room for the feedback row (150px).
    const mediaOpen = '@media (max-width: 560px) and (max-height: 680px) {';
    const start = css.indexOf(mediaOpen);
    expect(start).toBeGreaterThanOrEqual(0);
    let depth = 0;
    let end = -1;
    for (let index = start + mediaOpen.length - 1; index < css.length; index += 1) {
      if (css[index] === '{') {
        depth += 1;
      } else if (css[index] === '}') {
        depth -= 1;
        if (depth === 0) {
          end = index;
          break;
        }
      }
    }
    expect(end).toBeGreaterThan(start);
    const mediaBlock = css.slice(start, end + 1).replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    const sealRule = /[{}]\s*\.zhen-sha-settlement-canvas\s*\{([^}]*)\}/.exec(
      mediaBlock,
    );
    expect(sealRule).not.toBeNull();
    const maxWidth = /max-width:\s*(\d+(?:\.\d+)?)px/.exec(sealRule?.[1] ?? '');
    expect(maxWidth).not.toBeNull();
    const limit = Number(maxWidth?.[1]);
    expect(limit).toBeGreaterThan(120);
    expect(limit).toBeLessThanOrEqual(150);
  });
});


type SavedZhenShaRun = {
  mode: 'normal' | 'daily';
  daily?: string;
  state: {
    engine: {
      version: number;
      stepIndex: number;
      momentum: number;
      perfects: number;
      score: number;
      status: string;
    };
    events: readonly { type: string; step: number }[];
  };
};

describe('zhen-sha run resume', () => {
  const RUN_KEY = 'playground:v1:zhen-sha.run';
  const DAILY_DATE = '1970-01-06';
  const OTHER_DATE = '1970-01-13';
  const CHALLENGE_CARD: ReportCard = {
    gameId: 'zhen-sha',
    gameTitle: '镇煞',
    result: 'won',
    primaryNumber: 1900,
    secondaryNumbers: [3],
    timeLabel: '2026-12-04 08:05',
    accent: '#b33a2b',
  };

  function unmountCurrent(view: MountedView): void {
    unmountView(view);
    mounted = null;
  }

  function mountDebugWith(
    services: GameServices,
    start?: GameStart,
    hash = '#/games/zhen-sha?debug=1',
  ): { view: MountedView; api: ZhenShaDebugApiWithSettlement } {
    window.location.hash = hash;
    const view = mountView(undefined, services, start);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('expected the debug seam');
    }
    return { view, api };
  }

  /** Mount the ordinary production route with no debug seam. */
  function mountProductionWith(services: GameServices): MountedView {
    window.location.hash = '#/games/zhen-sha';
    return mountView(undefined, services);
  }

  function button(root: ParentNode, testId: string): HTMLButtonElement {
    return required<HTMLButtonElement>(root, `[data-testid="${testId}"]`);
  }

  function firstPerfect(api: ZhenShaDebugApiWithSettlement): void {
    api.step(FIRST_TELEGRAPH_TICKS);
    api.input('block');
    api.step(1);
  }

  function finishWin(api: ZhenShaDebugApiWithSettlement): ZhenShaDebugStateWithSettlement {
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    api.input('block');
    api.step(1);
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    api.input('block');
    api.step(1);
    api.input('charge');
    api.step(1);
    api.input('strike');
    api.step(1);
    return api.getState();
  }

  function dailyStart(date: string): GameStart {
    const seed = dailySeed(date, 'zhen-sha');
    if (typeof seed !== 'number') {
      throw new Error(`Expected ${date} to rotate to zhen-sha`);
    }
    return { seed, config: { difficulty: 'normal' }, daily: date };
  }

  function runEnvelope(raw: string): SavedZhenShaRun {
    return JSON.parse(raw) as SavedZhenShaRun;
  }

  function makeGhostRun(): GhostRun {
    const session = createGhostSession({
      firstTelegraphTicks: FIRST_TELEGRAPH_TICKS,
    });
    const engine = new ZhenShaEngine();
    const inputs: readonly { action: GhostAction; tick: number }[] = [
      { action: 'block', tick: 180 },
      { action: 'block', tick: 360 },
      { action: 'block', tick: 540 },
      { action: 'charge', tick: 541 },
      { action: 'strike', tick: 542 },
    ];
    for (const input of inputs) {
      engine.input(input.action, input.tick);
      session.recordInput(input.action, input.tick);
    }
    while (engine.currentStatus === 'playing') {
      engine.step();
    }
    const snapshot = engine.snapshot();
    if (snapshot.status === 'playing') {
      throw new Error('ghost engine did not settle');
    }
    return session.finishLocal({
      status: snapshot.status,
      elapsedMs: snapshot.elapsedMs,
      perfects: snapshot.perfects,
    });
  }

  afterEach(() => {
    if (mounted !== null) {
      unmountView(mounted);
    }
    window.location.hash = '';
  });

  it('saves after the first tick, freezes behind the prompt and resumes the full duel', () => {
    const services = createServices();
    const { view, api } = mountDebugWith(services);
    expect(services.store.getItem(RUN_KEY)).toBeNull();

    // One tick is enough to create the snapshot; the first perfect parry adds
    // momentum, score and an event to the saved state.
    api.step(FIRST_TELEGRAPH_TICKS);
    expect(services.store.getItem(RUN_KEY)).not.toBeNull();
    api.input('block');
    api.step(1);
    const before = api.getState();
    expect(before.step).toBe(181);
    expect(before.momentum).toBe(1);
    expect(before.perfects).toBe(1);

    unmountCurrent(view);
    const savedRaw = services.store.getItem(RUN_KEY);
    expect(savedRaw).not.toBeNull();
    const saved = runEnvelope(savedRaw ?? '{}');
    expect(saved.mode).toBe('normal');
    expect(saved.state.engine.status).toBe('playing');
    expect(saved.state.engine.stepIndex).toBe(181);
    expect(saved.state.engine.momentum).toBe(1);
    expect(saved.state.engine.perfects).toBe(1);
    expect(saved.state.events.length).toBeGreaterThan(0);
    expect(pendingFrames.size).toBe(0);

    const remounted = mountDebugWith(services);
    expect(
      remounted.view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).not.toBeNull();
    expect(button(remounted.view.root, 'run-resume').textContent?.trim()).toBe(
      '继续上一局',
    );
    expect(button(remounted.view.root, 'run-discard').textContent?.trim()).toBe(
      '重新开始',
    );
    expect(remounted.api.getState().step).toBe(0);
    expect(remounted.api.getState().perfects).toBe(0);
    // No tick, input or snapshot write happens before the player chooses.
    remounted.api.step(50);
    remounted.api.input('block');
    expect(remounted.api.getState().step).toBe(0);
    expect(remounted.api.getState().perfects).toBe(0);
    expect(services.store.getItem(RUN_KEY)).toBe(savedRaw);

    button(remounted.view.root, 'run-resume').click();
    expect(
      remounted.view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).toBeNull();
    const resumed = remounted.api.getState();
    expect(resumed.status).toBe('playing');
    expect(resumed.step).toBe(181);
    expect(resumed.momentum).toBe(1);
    expect(resumed.perfects).toBe(1);
    expect(resumed.score).toBe(before.score);
    expect(momentum().dataset.filled).toBe('1');

    const won = finishWin(remounted.api);
    expect(won.status).toBe('won');
    expect(won.perfects).toBe(3);
    expect(won.score).toBe(1900);
    expect(services.store.getItem(RUN_KEY)).toBeNull();
    // The full event trail from before the reload still shapes the seal.
    expect(won.settlement?.slashes.map((slash) => slash.step)).toEqual([
      ...WIN_EVENT_STEPS,
    ]);
    expect(required<HTMLElement>(remounted.view.root, '[data-testid="overlay"]').hidden).toBe(
      false,
    );
    const achievementRaw = services.store.getItem(
      `playground:v1:${ACHIEVEMENT_PROGRESS_STORAGE_KEY}`,
    );
    expect(achievementRaw).not.toBeNull();
    const progress = JSON.parse(achievementRaw ?? '{}') as {
      plays: Record<string, number>;
    };
    expect(progress.plays['zhen-sha']).toBe(1);

    // A resumed duel never records a shareable ghost: the inputs before the
    // refresh are unknowable, so it must neither freeze a truncated run nor
    // write the local ghost ledger. Fresh rounds keep their recording and
    // replay semantics unchanged.
    expect(
      remounted.view.root.querySelector('[data-testid="ghost-action"]'),
    ).toBeNull();
    expect(remounted.view.root.querySelector('.ghost-link-action')).toBeNull();
    const ledgerKey = `playground:v1:${GHOST_LEDGER_STORAGE_KEY}`;
    expect(services.store.getItem(ledgerKey)).toBeNull();
    expect(services.store.writes.filter((key) => key === ledgerKey)).toEqual([]);

    unmountCurrent(remounted.view);
    const fresh = mountDebugWith(services);
    expect(
      fresh.view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).toBeNull();
    expect(fresh.api.getState().step).toBe(0);
    expect(fresh.api.getState().status).toBe('playing');
  });

  it('bounds the persisted event trail so long duels keep saving progress', () => {
    const services = createServices();
    const { view, api } = mountDebugWith(services);
    // Normal (non-perfect) parries keep the duel alive and emit one `normal`
    // event per exchange, so the trail grows well past the persistence cap.
    // The first impact is at tick 180; every later one follows 190 ticks after
    // the previous normal tap (72 recovery + 108 telegraph + 10 offset).
    api.step(190);
    const exchanges = MAX_PERSISTED_DUEL_EVENTS + 5;
    for (let index = 0; index < exchanges; index += 1) {
      api.input('block');
      api.step(1);
      if (index < exchanges - 1) {
        api.step(189);
      }
    }
    const live = api.getState();
    expect(live.status).toBe('playing');
    expect(live.step).toBe(190 + (exchanges - 1) * 190 + 1);

    const raw = services.store.getItem(RUN_KEY);
    expect(raw).not.toBeNull();
    const saved = runEnvelope(raw ?? '{}');
    // The snapshot keeps updating (newest step) and its trail is bounded to
    // the newest slice, so the whole state stays inside the shared byte cap.
    expect(saved.state.engine.stepIndex).toBe(live.step);
    expect(saved.state.events).toHaveLength(MAX_PERSISTED_DUEL_EVENTS);
    expect(saved.state.events[0]?.step).toBe(
      190 + (exchanges - MAX_PERSISTED_DUEL_EVENTS) * 190,
    );
    expect(saved.state.events.at(-1)?.step).toBe(live.step - 1);
    expect(
      new TextEncoder().encode(JSON.stringify(saved.state)).length,
    ).toBeLessThanOrEqual(RUN_SAVE_MAX_BYTES);

    // The bounded snapshot is still valid and resumes the same duel.
    unmountCurrent(view);
    const remounted = mountDebugWith(services);
    expect(
      remounted.view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).not.toBeNull();
    button(remounted.view.root, 'run-resume').click();
    expect(remounted.api.getState().step).toBe(live.step);
    expect(remounted.api.getState().status).toBe('playing');
  }, LONG_DUEL_CASE_TIMEOUT_MS);

  it('holds the production frame loop and restart controls behind the resume prompt', () => {
    const services = createServices();
    const seeded = mountDebugWith(services);
    firstPerfect(seeded.api);
    unmountCurrent(seeded.view);
    const savedRaw = services.store.getItem(RUN_KEY);
    expect(savedRaw).not.toBeNull();
    const writesBefore = services.store.writes.filter((key) => key === RUN_KEY).length;

    let highestStep = 0;
    const originalUpdate = ZhenShaEngine.prototype.update;
    const updateSpy = vi
      .spyOn(ZhenShaEngine.prototype, 'update')
      .mockImplementation(function (this: ZhenShaEngine, deltaMs: number) {
        originalUpdate.call(this, deltaMs);
        highestStep = Math.max(highestStep, this.snapshot().step);
      });

    const view = mountProductionWith(services);
    expect(
      view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).not.toBeNull();
    // Without the resume guard in startLoop the RAF loop would already be
    // queued and advance the engine behind the prompt.
    expect(pendingFrames.size).toBe(0);
    advanceMs(2_000);
    expect(updateSpy).not.toHaveBeenCalled();
    expect(highestStep).toBe(0);
    expect(services.store.getItem(RUN_KEY)).toBe(savedRaw);
    expect(services.store.writes.filter((key) => key === RUN_KEY)).toHaveLength(
      writesBefore,
    );
    expect(
      view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).not.toBeNull();

    // Flush hooks (visibilitychange / pagehide) must also stay inert behind
    // the prompt: they must neither overwrite the saved duel with the fresh
    // untouched engine nor clear it, and becoming visible must not start the
    // frame loop either.
    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hidden = true;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
      expect(pendingFrames.size).toBe(0);
      expect(updateSpy).not.toHaveBeenCalled();
      expect(services.store.getItem(RUN_KEY)).toBe(savedRaw);
      expect(services.store.writes.filter((key) => key === RUN_KEY)).toHaveLength(
        writesBefore,
      );
      expect(
        view.root.querySelector('[data-testid="run-resume-prompt"]'),
      ).not.toBeNull();
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        delete (document as unknown as { hidden?: boolean }).hidden;
      }
    }
    expect(pendingFrames.size).toBe(0);
    expect(updateSpy).not.toHaveBeenCalled();

    // Restart controls and the restart() guard must also be inert while the
    // prompt is waiting for the player's choice.
    required<HTMLButtonElement>(view.root, '[data-testid="overlay-restart"]').click();
    required<HTMLButtonElement>(view.root, '[data-testid="restart-button"]').click();
    expect(
      view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).not.toBeNull();
    expect(pendingFrames.size).toBe(0);
    expect(updateSpy).not.toHaveBeenCalled();
    expect(services.store.getItem(RUN_KEY)).toBe(savedRaw);
    expect(services.store.writes.filter((key) => key === RUN_KEY)).toHaveLength(
      writesBefore,
    );

    // Choosing resume lifts the guard and the production loop advances again.
    button(view.root, 'run-resume').click();
    expect(
      view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).toBeNull();
    expect(pendingFrames.size).toBeGreaterThan(0);
    // The first frame only records the timestamp; the second advances ticks.
    advanceMs(500);
    expect(updateSpy).toHaveBeenCalled();
    expect(highestStep).toBeGreaterThan(181);
  });

  it('discards only the saved duel and starts a fresh run', () => {
    const services = createServices();
    const { view, api } = mountDebugWith(services);
    firstPerfect(api);
    unmountCurrent(view);
    const savedRaw = services.store.getItem(RUN_KEY);
    expect(savedRaw).not.toBeNull();

    const remounted = mountDebugWith(services);
    expect(
      remounted.view.root.querySelector('[data-testid="run-resume"]'),
    ).not.toBeNull();
    remounted.api.step(10);
    expect(remounted.api.getState().step).toBe(0);
    expect(services.store.getItem(RUN_KEY)).toBe(savedRaw);

    button(remounted.view.root, 'run-discard').click();
    expect(services.store.getItem(RUN_KEY)).toBeNull();
    expect(
      remounted.view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).toBeNull();
    const fresh = remounted.api.getState();
    expect(fresh.status).toBe('playing');
    expect(fresh.step).toBe(0);
    expect(fresh.perfects).toBe(0);
    expect(fresh.momentum).toBe(0);
    expect(required<HTMLElement>(remounted.view.root, '[data-testid="overlay"]').hidden).toBe(
      true,
    );

    remounted.api.step(20);
    const newRaw = services.store.getItem(RUN_KEY);
    expect(newRaw).not.toBeNull();
    const parsed = runEnvelope(newRaw ?? '{}');
    expect(parsed.state.engine.stepIndex).toBe(20);
    expect(parsed.state.engine.perfects).toBe(0);
  });

  it('self-heals corrupt or invalid state without touching other keys', () => {
    const services = createServices();
    services.store.setItem('playground:v1:snake.highscore', '42');
    services.store.setItem('playground:v1:settings.sound', 'off');
    services.store.setItem(RUN_KEY, '{broken');
    const first = mountDebugWith(services);
    expect(
      first.view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).toBeNull();
    expect(services.store.getItem(RUN_KEY)).toBeNull();
    expect(services.store.getItem('playground:v1:snake.highscore')).toBe('42');
    expect(services.store.getItem('playground:v1:settings.sound')).toBe('off');
    first.api.step(10);
    expect(services.store.getItem(RUN_KEY)).not.toBeNull();
    expect(services.store.getItem('playground:v1:snake.highscore')).toBe('42');
    unmountCurrent(first.view);

    services.store.setItem(
      RUN_KEY,
      JSON.stringify({ engine: { version: 1 }, events: [] }),
    );
    const second = mountDebugWith(services);
    expect(
      second.view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).toBeNull();
    expect(services.store.getItem(RUN_KEY)).toBeNull();
    expect(services.store.getItem('playground:v1:snake.highscore')).toBe('42');
    expect(services.store.getItem('playground:v1:settings.sound')).toBe('off');
    second.api.step(5);
    expect(services.store.getItem(RUN_KEY)).not.toBeNull();
    expect(services.store.getItem('playground:v1:snake.highscore')).toBe('42');
  });

  it('keeps a daily snapshot untouched on a date or mode mismatch', () => {
    const services = createServices();
    const normal = mountDebugWith(services);
    normal.api.step(10);
    unmountCurrent(normal.view);
    const normalRaw = services.store.getItem(RUN_KEY);
    expect(normalRaw).not.toBeNull();
    const dailyEnvelope = {
      ...runEnvelope(normalRaw ?? '{}'),
      mode: 'daily' as const,
      daily: DAILY_DATE,
    };
    services.store.setItem(RUN_KEY, JSON.stringify(dailyEnvelope));
    const dailyRaw = services.store.getItem(RUN_KEY);
    expect(dailyRaw).not.toBeNull();

    const otherDay = mountDebugWith(services, dailyStart(OTHER_DATE));
    expect(
      otherDay.view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).toBeNull();
    expect(otherDay.api.getState().step).toBe(0);
    expect(services.store.getItem(RUN_KEY)).toBe(dailyRaw);
    unmountCurrent(otherDay.view);

    const normalMount = mountDebugWith(services);
    expect(
      normalMount.view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).toBeNull();
    expect(normalMount.api.getState().step).toBe(0);
    expect(services.store.getItem(RUN_KEY)).toBe(dailyRaw);
    unmountCurrent(normalMount.view);

    const sameDay = mountDebugWith(services, dailyStart(DAILY_DATE));
    expect(
      sameDay.view.root.querySelector('[data-testid="run-resume"]'),
    ).not.toBeNull();
    expect(services.store.getItem(RUN_KEY)).toBe(dailyRaw);
    button(sameDay.view.root, 'run-resume').click();
    expect(sameDay.api.getState().step).toBe(10);
    expect(sameDay.api.getState().status).toBe('playing');
    sameDay.api.step(5);
    const continued = runEnvelope(services.store.getItem(RUN_KEY) ?? '{}');
    expect(continued.mode).toBe('daily');
    expect(continued.daily).toBe(DAILY_DATE);
    expect(continued.state.engine.stepIndex).toBe(15);
  });

  it('clears on restart or loss and flushes on hidden/pagehide', () => {
    const services = createServices();
    const first = mountDebugWith(services);
    first.api.step(10);
    expect(services.store.getItem(RUN_KEY)).not.toBeNull();
    first.api.restart();
    expect(services.store.getItem(RUN_KEY)).toBeNull();
    expect(first.api.getState().step).toBe(0);
    first.api.step(10);
    const before = services.store.getItem(RUN_KEY);
    expect(before).not.toBeNull();

    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hidden = true;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    try {
      services.store.removeItem(RUN_KEY);
      document.dispatchEvent(new Event('visibilitychange'));
      const flushed = services.store.getItem(RUN_KEY);
      expect(flushed).not.toBeNull();
      const flushedState = runEnvelope(flushed ?? '{}');
      expect(flushedState.state.engine.stepIndex).toBe(10);

      services.store.removeItem(RUN_KEY);
      window.dispatchEvent(new Event('pagehide'));
      expect(services.store.getItem(RUN_KEY)).not.toBeNull();
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        delete (document as unknown as { hidden?: boolean }).hidden;
      }
    }

    first.api.step(600);
    expect(first.api.getState().status).toBe('lost');
    expect(services.store.getItem(RUN_KEY)).toBeNull();
    first.api.restart();
    expect(services.store.getItem(RUN_KEY)).toBeNull();
    first.api.step(10);
    expect(services.store.getItem(RUN_KEY)).not.toBeNull();
    unmountCurrent(first.view);
    // A late pagehide after destroy cannot recreate the cleared key.
    services.store.removeItem(RUN_KEY);
    window.dispatchEvent(new Event('pagehide'));
    expect(services.store.getItem(RUN_KEY)).toBeNull();
  });

  it('never reads, writes or clears the key for challenge and ghost starts', () => {
    const starts: GameStart[] = [
      {
        seed: 7,
        config: { difficulty: 'normal' },
        challenge: { card: CHALLENGE_CARD },
      },
      {
        seed: 7,
        config: { difficulty: 'normal' },
        ghost: makeGhostRun(),
      },
    ];
    for (const start of starts) {
      const services = createServices();
      services.store.setItem(RUN_KEY, 'sentinel-value');
      const getSpy = vi.spyOn(services.store, 'getItem');
      const setSpy = vi.spyOn(services.store, 'setItem');
      const removeSpy = vi.spyOn(services.store, 'removeItem');
      const { view, api } = mountDebugWith(services, start);
      expect(
        view.root.querySelector('[data-testid="run-resume-prompt"]'),
      ).toBeNull();
      api.step(20);
      api.input('block');
      api.step(2);
      api.restart();
      unmountCurrent(view);

      expect(getSpy.mock.calls.filter(([key]) => key === RUN_KEY)).toEqual([]);
      expect(setSpy.mock.calls.filter(([key]) => key === RUN_KEY)).toEqual([]);
      expect(removeSpy.mock.calls.filter(([key]) => key === RUN_KEY)).toEqual([]);
      expect(services.store.getItem(RUN_KEY)).toBe('sentinel-value');
    }
  });

  it('defines 44px resume actions in the stylesheet', () => {
    const css = readFileSync(
      join(process.cwd(), 'src', 'games', 'zhen-sha', 'zhen-sha.css'),
      'utf8',
    );
    expect(css).toMatch(
      /\.zhen-sha-resume-actions \.button\s*\{[^}]*min-height:\s*44px/,
    );
  });
});

describe('zhen-sha keyboard controls', () => {
  const SPACE = 'Space';
  const ENTER = 'Enter';

  function keyEvent(
    type: 'keydown' | 'keyup',
    code: string,
    init: KeyboardEventInit = {},
  ): KeyboardEvent {
    return new KeyboardEvent(type, {
      code,
      key: code === SPACE ? ' ' : code,
      bubbles: true,
      cancelable: true,
      ...init,
    });
  }

  function keyDown(
    target: EventTarget,
    code: string,
    init: KeyboardEventInit = {},
  ): KeyboardEvent {
    const event = keyEvent('keydown', code, init);
    target.dispatchEvent(event);
    return event;
  }

  function keyUp(target: EventTarget, code: string): KeyboardEvent {
    const event = keyEvent('keyup', code);
    target.dispatchEvent(event);
    return event;
  }

  function keyboardTap(target: EventTarget, code: string): void {
    keyDown(target, code);
    keyUp(target, code);
  }

  function keyboardApi(): ZhenShaDebugApiWithSettlement {
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    return api;
  }

  function recordedRun(root: HTMLElement): GhostRun {
    const actions = [...root.querySelectorAll<HTMLElement>('[data-testid="ghost-action"]')];
    expect(actions).toHaveLength(1);
    const input = actions[0]?.querySelector<HTMLInputElement>(
      '[data-testid="ghost-link-input"]',
    );
    expect(input).not.toBeNull();
    const url = new URL(input?.value ?? '');
    const query = url.hash.includes('?') ? url.hash.slice(url.hash.indexOf('?') + 1) : '';
    const decoded = decodeGhostLink(new URLSearchParams(query).get('ghost') ?? '');
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      throw new Error(decoded.message);
    }
    return decoded.run;
  }

  /** Tap at the impact tick 180, then finish the duel with the keyboard. */
  function playKeyboardWin(api: ZhenShaDebugApiWithSettlement): void {
    api.step(FIRST_TELEGRAPH_TICKS);
    keyboardTap(window, SPACE);
    api.step(1);
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    keyboardTap(window, ENTER);
    api.step(1);
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    keyboardTap(window, SPACE);
    api.step(1);
    keyDown(window, ENTER);
    api.step(Math.ceil(HOLD_TO_CHARGE_MS / FIXED_STEP_MS));
    keyUp(window, ENTER);
    api.step(1);
  }

  it('lists Space and Enter copy from the shared keyboard contract in CONTROLS', () => {
    const view = mountView();
    primeLoop();
    const controls = required<HTMLElement>(view.root, '[data-testid="control-list"]');
    for (const code of [SPACE, ENTER]) {
      const press = keyboardActionForCode('zhen-sha', code, 'press');
      const release = keyboardActionForCode('zhen-sha', code, 'release');
      expect(press).not.toBeNull();
      expect(release).not.toBeNull();
      expect(controls.textContent).toContain(press ?? '');
      expect(controls.textContent).toContain(release ?? '');
    }
    expect(controls.textContent).not.toContain('按下按下');
    expect(controls.textContent).not.toContain('松开松开');
    expect(
      keyboardKeycapsFor('zhen-sha').map((entry) => [entry.code, entry.keycap]),
    ).toEqual([
      [SPACE, '空格'],
      [ENTER, 'Enter'],
    ]);
    const labels = Array.from(
      controls.querySelectorAll('dt'),
      (label) => label.textContent?.trim(),
    );
    expect(labels.filter((label) => label?.includes('空格'))).toEqual([
      '空格 / Enter',
      '空格 / Enter',
    ]);
    const keycaps = [...controls.querySelectorAll('dt kbd')].map(
      (keycap) => keycap.textContent,
    );
    expect(keycaps).toEqual(['空格', 'Enter', '空格', 'Enter']);
  });

  it('scopes the CONTROLS wrapping styles to the zhen-sha panel', () => {
    const css = readFileSync(
      join(process.cwd(), 'src', 'games', 'zhen-sha', 'zhen-sha.css'),
      'utf8',
    );
    const scoped = /\.zhen-sha-panel \.control-list dd\s*\{([^}]*)\}/.exec(css);
    expect(scoped).not.toBeNull();
    expect(scoped?.[1]).toMatch(/line-height:\s*1\.5/);
    expect(scoped?.[1]).toMatch(/overflow-wrap:\s*anywhere/);
    const shared = readFileSync(
      join(process.cwd(), 'src', 'styles', 'app.css'),
      'utf8',
    );
    const sharedRule = /\.control-list dd\s*\{([^}]*)\}/.exec(shared);
    expect(sharedRule).not.toBeNull();
    expect(sharedRule?.[1]).not.toMatch(/line-height|overflow-wrap/);
  });

  it('blocks, charges and strikes from Space and Enter keydown/keyup', () => {
    const view = mountView();
    primeLoop();
    advanceTicks(FIRST_TELEGRAPH_TICKS);
    expect(text('judgement')).toContain('杀招将至');

    // Space / Enter keydown mirrors pointerdown: block and begin charging.
    const spaceDown = keyDown(window, SPACE);
    expect(spaceDown.defaultPrevented).toBe(true);
    expect(view.stage.classList.contains('is-pressed')).toBe(true);
    keyUp(window, SPACE);
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
    advanceTicks(1);
    expect(text('judgement')).toBe('完美格挡');
    expect(text('perfects')).toBe('1');
    expect(text('score')).toBe('300');

    advanceTicks(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    keyboardTap(window, ENTER);
    advanceTicks(1);
    expect(text('perfects')).toBe('2');

    advanceTicks(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    keyboardTap(window, SPACE);
    advanceTicks(1);
    expect(momentum().dataset.filled).toBe('3');
    expect(text('judgement')).toContain('破防');

    // A short key press at the break only blocks; it does not strike.
    keyboardTap(window, ENTER);
    advanceTicks(2);
    expect(text('status')).toBe('进行中');

    // Holding Space past HOLD_TO_CHARGE_MS charges; keyup then strikes.
    keyDown(window, SPACE);
    expect(view.stage.classList.contains('is-pressed')).toBe(true);
    advanceTicks(1);
    advanceMs(HOLD_TO_CHARGE_MS + 30);
    expect(view.stage.classList.contains('is-arc-lifted')).toBe(true);
    keyUp(window, SPACE);
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
    advanceTicks(2);
    expect(text('status')).toBe('胜利');
    expect(text('overlay-title')).toBe('一棍定魂');
    expect(text('announcer')).toBe('你赢了，一棍定魂');
  });

  it('charges only at the hold threshold and a short keyup only blocks', () => {
    const view = mountDebugView();
    const api = keyboardApi();
    api.step(FIRST_TELEGRAPH_TICKS);
    keyboardTap(window, SPACE);
    api.step(1);
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    keyboardTap(window, ENTER);
    api.step(1);
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    keyboardTap(window, SPACE);
    api.step(1);
    expect(api.getState().momentum).toBe(3);
    expect(api.getState().breakTicksLeft).toBeGreaterThan(0);

    keyDown(window, ENTER);
    expect(view.stage.classList.contains('is-pressed')).toBe(true);
    keyUp(window, ENTER);
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
    api.step(1);
    expect(api.getState().status).toBe('playing');
    expect(api.getState().charging).toBe(false);

    const ticksToCharge = Math.ceil(HOLD_TO_CHARGE_MS / FIXED_STEP_MS);
    keyDown(window, SPACE);
    api.step(ticksToCharge - 1);
    expect(api.getState().charging).toBe(false);
    api.step(1);
    expect(api.getState().charging).toBe(true);
    keyUp(window, SPACE);
    api.step(1);
    expect(api.getState().status).toBe('won');
    expect(text('overlay-title')).toBe('一棍定魂');
  });

  it('ignores repeat keydown instead of queueing another block', () => {
    const view = mountDebugView();
    const api = keyboardApi();
    api.step(FIRST_TELEGRAPH_TICKS);
    keyDown(window, SPACE);
    const repeat = keyDown(window, SPACE, { repeat: true });
    expect(repeat.defaultPrevented).toBe(true);
    keyUp(window, SPACE);
    api.step(1);
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    keyboardTap(window, ENTER);
    api.step(1);
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    keyboardTap(window, SPACE);
    api.step(1);
    keyDown(window, ENTER);
    api.step(Math.ceil(HOLD_TO_CHARGE_MS / FIXED_STEP_MS));
    keyUp(window, ENTER);
    api.step(1);
    expect(api.getState().status).toBe('won');

    const run = recordedRun(view.root);
    expect(run.inputs.filter((input) => input.tick === FIRST_TELEGRAPH_TICKS)).toEqual([
      { action: 'block', tick: FIRST_TELEGRAPH_TICKS },
    ]);
  });

  it('ignores Space and Enter while the resume prompt waits with non-interactive focus', () => {
    const services = createServices();
    const seeded = mountDebugView(undefined, services);
    const seededApi = keyboardApi();
    seededApi.step(FIRST_TELEGRAPH_TICKS);
    seededApi.input('block');
    seededApi.step(1);
    const saved = seededApi.getState();
    unmountView(seeded);

    const view = mountDebugView(undefined, services);
    const api = keyboardApi();
    expect(
      view.root.querySelector('[data-testid="run-resume-prompt"]'),
    ).not.toBeNull();
    view.stage.tabIndex = -1;
    view.stage.focus();
    expect(document.activeElement).toBe(view.stage);

    for (const code of [SPACE, ENTER]) {
      const down = keyDown(window, code);
      expect(down.defaultPrevented, `${code} keydown at the resume prompt`).toBe(false);
      expect(view.stage.classList.contains('is-pressed')).toBe(false);
      const repeat = keyDown(window, code, { repeat: true });
      expect(repeat.defaultPrevented, `${code} repeat at the resume prompt`).toBe(false);
      keyUp(window, code);
    }
    expect(api.getState().step).toBe(0);
    expect(api.getState().perfects).toBe(0);

    required<HTMLButtonElement>(view.root, '[data-testid="run-resume"]').click();
    const resumed = api.getState();
    expect(resumed.step).toBe(saved.step);
    expect(resumed.perfects).toBe(saved.perfects);
    expect(resumed.momentum).toBe(saved.momentum);
  });

  it.each(['won', 'lost'] as const)(
    'ignores Space and Enter after the duel is %s with non-interactive focus',
    (outcome) => {
      const view = mountDebugView();
      const api = keyboardApi();
      if (outcome === 'won') {
        playWin(api);
      } else {
        api.step(600);
      }
      expect(api.getState().status).toBe(outcome);
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      view.stage.tabIndex = -1;
      view.stage.focus();
      expect(document.activeElement).toBe(view.stage);

      for (const code of [SPACE, ENTER]) {
        const down = keyDown(window, code);
        expect(down.defaultPrevented, `${code} keydown after ${outcome}`).toBe(false);
        expect(view.stage.classList.contains('is-pressed')).toBe(false);
        const repeat = keyDown(window, code, { repeat: true });
        expect(repeat.defaultPrevented, `${code} repeat after ${outcome}`).toBe(false);
        keyUp(window, code);
      }
    },
  );

  it('ignores modified Space and Enter keydowns', () => {
    const view = mountDebugView();
    const api = keyboardApi();
    api.step(FIRST_TELEGRAPH_TICKS);
    const modifiers: readonly (readonly [string, KeyboardEventInit])[] = [
      ['ctrlKey', { ctrlKey: true }],
      ['metaKey', { metaKey: true }],
      ['altKey', { altKey: true }],
    ];
    for (const [label, init] of modifiers) {
      for (const code of [SPACE, ENTER]) {
        const down = keyDown(window, code, init);
        expect(down.defaultPrevented, `${label} ${code}`).toBe(false);
        expect(view.stage.classList.contains('is-pressed')).toBe(false);
        keyUp(window, code);
      }
    }

    const plain = keyDown(window, SPACE);
    expect(plain.defaultPrevented).toBe(true);
    expect(view.stage.classList.contains('is-pressed')).toBe(true);
    keyUp(window, SPACE);
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
  });

  it('keeps pointer and keyboard holds from stealing each other', () => {
    const view = mountDebugView();
    const api = keyboardApi();
    api.step(FIRST_TELEGRAPH_TICKS);
    const pressed = (): boolean => view.stage.classList.contains('is-pressed');

    // A pointer hold ignores keyboard keydown/keyup and only pointerup ends it.
    view.stage.dispatchEvent(pointerEvent('pointerdown'));
    expect(pressed()).toBe(true);
    const keyDownEvent = keyDown(window, SPACE);
    expect(keyDownEvent.defaultPrevented).toBe(false);
    expect(pressed()).toBe(true);
    keyUp(window, SPACE);
    expect(pressed()).toBe(true);
    view.stage.dispatchEvent(pointerEvent('pointerup'));
    expect(pressed()).toBe(false);
    api.step(1);
    expect(api.getState().perfects).toBe(1);
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);

    // A keyboard hold ignores pointerup / lostpointercapture and only keyup ends it.
    keyDown(window, ENTER);
    expect(pressed()).toBe(true);
    const pointerUp = pointerEvent('pointerup');
    view.stage.dispatchEvent(pointerUp);
    expect(pointerUp.defaultPrevented).toBe(false);
    expect(pressed()).toBe(true);
    view.stage.dispatchEvent(pointerEvent('lostpointercapture'));
    expect(pressed()).toBe(true);
    keyUp(window, ENTER);
    expect(pressed()).toBe(false);
  });

  it('preserves native activation when focus sits on a button or link', () => {
    const view = mountDebugView();
    const api = keyboardApi();
    api.step(FIRST_TELEGRAPH_TICKS);

    const restartButton = required<HTMLButtonElement>(
      view.root,
      '[data-testid="restart-button"]',
    );
    restartButton.focus();
    expect(keyDown(restartButton, SPACE).defaultPrevented).toBe(false);
    expect(keyDown(restartButton, ENTER).defaultPrevented).toBe(false);
    expect(keyDown(window, SPACE).defaultPrevented).toBe(false);
    keyUp(restartButton, SPACE);
    keyUp(restartButton, ENTER);

    const link = document.createElement('a');
    link.href = '#/';
    link.textContent = '大厅';
    document.body.append(link);
    link.focus();
    expect(keyDown(link, ENTER).defaultPrevented).toBe(false);
    expect(keyDown(link, SPACE).defaultPrevented).toBe(false);
    keyUp(link, ENTER);
    keyUp(link, SPACE);

    expect(view.stage.classList.contains('is-pressed')).toBe(false);
    api.step(1);
    expect(api.getState().perfects).toBe(0);
    expect(api.getState().step).toBe(FIRST_TELEGRAPH_TICKS + 1);
  });

  it('clears a held keyboard press on blur, hidden page, pointercancel and keyup', () => {
    const view = mountDebugView();
    keyboardApi();

    const pressed = (): boolean => view.stage.classList.contains('is-pressed');

    keyDown(window, SPACE);
    expect(pressed()).toBe(true);
    window.dispatchEvent(new Event('blur'));
    expect(pressed()).toBe(false);
    // The lost keyup is harmless and a fresh press still works.
    keyUp(window, SPACE);
    keyDown(window, ENTER);
    expect(pressed()).toBe(true);

    const originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(pressed()).toBe(false);
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      restoreProperty(document, 'hidden', originalHidden);
    }
    keyUp(window, ENTER);

    keyDown(window, SPACE);
    expect(pressed()).toBe(true);
    view.stage.dispatchEvent(pointerEvent('pointercancel'));
    expect(pressed()).toBe(false);
    keyUp(window, SPACE);

    keyDown(window, SPACE);
    expect(pressed()).toBe(true);
    window.dispatchEvent(new Event('pagehide'));
    expect(pressed()).toBe(false);
    keyUp(window, SPACE);

    keyDown(window, SPACE);
    expect(pressed()).toBe(true);
    // Releasing a different key must not release the held one.
    keyUp(window, ENTER);
    expect(pressed()).toBe(true);
    keyUp(window, SPACE);
    expect(pressed()).toBe(false);
  });

  it('clears a charged keyboard hold on pagehide before bfcache restore', () => {
    const view = mountDebugView();
    const api = keyboardApi();
    const pressed = (): boolean => view.stage.classList.contains('is-pressed');

    keyDown(window, SPACE);
    expect(pressed()).toBe(true);
    api.step(Math.ceil(HOLD_TO_CHARGE_MS / FIXED_STEP_MS));
    expect(api.getState().charging).toBe(true);

    window.dispatchEvent(new Event('pagehide'));
    expect(pressed()).toBe(false);
    // The keyup that never arrived must not strike after restore.
    const lateKeyUp = keyUp(window, SPACE);
    expect(lateKeyUp.defaultPrevented).toBe(false);
    api.step(1);
    expect(api.getState().status).toBe('playing');

    // A fresh keyboard press still works after the restored page.
    keyDown(window, ENTER);
    expect(pressed()).toBe(true);
    keyUp(window, ENTER);
    expect(pressed()).toBe(false);
  });

  it('removes keyboard listeners on destroy', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const view = mountView();
    primeLoop();
    const handlers = new Map<string, EventListenerOrEventListenerObject | null>();
    for (const type of ['keydown', 'keyup', 'blur']) {
      const registration = add.mock.calls.find(([eventType]) => eventType === type)?.[1];
      expect(registration, `${type} listener should be registered`).toBeTypeOf('function');
      handlers.set(type, registration ?? null);
    }

    view.handle.destroy();
    for (const [type, handler] of handlers) {
      expect(remove, `${type} listener should be removed on destroy`).toHaveBeenCalledWith(
        type,
        handler,
      );
    }

    const event = keyDown(window, SPACE);
    expect(event.defaultPrevented).toBe(false);
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
  });

  it('drives the same engine snapshot and recorded inputs as the pointer timeline', () => {
    const pointerView = mountDebugSeed(7);
    const pointerApi = keyboardApi();
    pointerApi.step(FIRST_TELEGRAPH_TICKS);
    pointerView.stage.dispatchEvent(pointerEvent('pointerdown'));
    pointerView.stage.dispatchEvent(pointerEvent('pointerup'));
    pointerApi.step(1);
    pointerApi.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    pointerView.stage.dispatchEvent(pointerEvent('pointerdown'));
    pointerView.stage.dispatchEvent(pointerEvent('pointerup'));
    pointerApi.step(1);
    pointerApi.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    pointerView.stage.dispatchEvent(pointerEvent('pointerdown'));
    pointerView.stage.dispatchEvent(pointerEvent('pointerup'));
    pointerApi.step(1);
    pointerView.stage.dispatchEvent(pointerEvent('pointerdown'));
    pointerApi.step(Math.ceil(HOLD_TO_CHARGE_MS / FIXED_STEP_MS));
    pointerView.stage.dispatchEvent(pointerEvent('pointerup'));
    pointerApi.step(1);
    const pointerState = pointerApi.getState();
    const pointerRun = recordedRun(pointerView.root);
    expect(pointerState.status).toBe('won');
    unmountView(pointerView);

    const keyboardView = mountDebugSeed(7);
    const keyboardApiInstance = keyboardApi();
    playKeyboardWin(keyboardApiInstance);
    const keyboardState = keyboardApiInstance.getState();
    const keyboardRun = recordedRun(keyboardView.root);

    expect(keyboardState).toEqual(pointerState);
    expect(keyboardState.status).toBe('won');
    expect(keyboardRun).toEqual(pointerRun);
    expect(keyboardRun.inputs).toEqual(pointerRun.inputs);
  });
});


describe('zhen-sha gamepad controls', () => {
  interface FakeGamepadSubscription {
    readonly listener: GamepadListener;
  }

  /** In-memory gamepad runtime that lets a test drive connection and edges. */
  class FakeGamepadService implements GamepadRuntime {
    readonly subscriptions = new Set<FakeGamepadSubscription>();
    readonly subscribeOptions: GamepadSubscriptionOptions[] = [];
    unsubscribeCalls = 0;
    private readonly connected = new Set<number>();
    private readonly replayConnectionOnSubscribe: boolean;

    constructor(
      initialConnected: readonly number[] = [],
      replayConnectionOnSubscribe = true,
    ) {
      this.replayConnectionOnSubscribe = replayConnectionOnSubscribe;
      for (const index of initialConnected) {
        this.connected.add(index);
      }
    }

    subscribe(
      listener: GamepadListener,
      options: GamepadSubscriptionOptions = {},
    ): () => void {
      const entry: FakeGamepadSubscription = { listener };
      this.subscriptions.add(entry);
      this.subscribeOptions.push(options);
      // Mirror the real service: subscribing with a pad already present emits
      // the initial connection synchronously before subscribe() returns.
      if (this.replayConnectionOnSubscribe && this.connected.size > 0) {
        this.emitConnection([...this.connected][0] ?? 0, true);
      }
      let active = true;
      return () => {
        if (!active) {
          return;
        }
        active = false;
        if (this.subscriptions.delete(entry)) {
          this.unsubscribeCalls += 1;
        }
      };
    }

    isPressed(_index: number, _action: GamepadAction): boolean {
      return false;
    }

    pressedActions(_index: number): readonly GamepadAction[] {
      return Object.freeze([]);
    }

    connectedIndices(): readonly number[] {
      return Object.freeze(
        [...this.connected].sort((left, right) => left - right),
      );
    }

    destroy(): void {
      this.subscriptions.clear();
    }

    emit(event: GamepadEvent): void {
      for (const entry of Array.from(this.subscriptions)) {
        entry.listener(event);
      }
    }

    connect(index = 0): void {
      this.connected.add(index);
      this.emitConnection(index, true);
    }

    disconnect(index = 0): void {
      this.connected.delete(index);
      this.emitConnection(index, false);
    }

    press(action: GamepadAction, index = 0): void {
      this.emitAction(index, action, 'press', true);
      this.emitAction(index, action, 'tap', true);
    }

    release(action: GamepadAction, index = 0): void {
      this.emitAction(index, action, 'release', false);
    }

    emitAction(
      index: number,
      action: GamepadAction,
      phase: GamepadActionEvent['phase'],
      pressed: boolean,
    ): void {
      this.emit({ type: 'action', index, action, phase, pressed });
    }

    private emitConnection(index: number, connected: boolean): void {
      this.emit({
        type: 'connection',
        index,
        connected,
        connectedIndices: this.connectedIndices(),
      });
    }
  }

  function servicesWithGamepad(gamepad: FakeGamepadService): TestServices {
    return { ...createServices(), gamepad };
  }

  function gamepadApi(): ZhenShaDebugApiWithSettlement {
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    return api;
  }

  function gamepadHints(root: HTMLElement): HTMLElement[] {
    return Array.from(
      root.querySelectorAll<HTMLElement>('[data-testid="gamepad-hint"]'),
    );
  }

  function gamepadTap(
    gamepad: FakeGamepadService,
    action: GamepadAction = 'primary',
    index = 0,
  ): void {
    gamepad.press(action, index);
    gamepad.release(action, index);
  }

  /** Three perfect A taps leave the duel in its break so the long hold can win. */
  function reachBreak(
    gamepad: FakeGamepadService,
    api: ZhenShaDebugApiWithSettlement,
  ): void {
    api.step(FIRST_TELEGRAPH_TICKS);
    gamepadTap(gamepad);
    api.step(1);
    expect(api.getState().perfects).toBe(1);
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    gamepadTap(gamepad);
    api.step(1);
    expect(api.getState().perfects).toBe(2);
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    gamepadTap(gamepad);
    api.step(1);
    expect(api.getState().momentum).toBe(MOMENTUM_FOR_BREAK);
    expect(api.getState().breakTicksLeft).toBeGreaterThan(0);
  }

  function recordedGamepadRun(root: HTMLElement): GhostRun {
    const actions = [...root.querySelectorAll<HTMLElement>('[data-testid="ghost-action"]')];
    expect(actions).toHaveLength(1);
    const input = actions[0]?.querySelector<HTMLInputElement>(
      '[data-testid="ghost-link-input"]',
    );
    expect(input).not.toBeNull();
    const url = new URL(input?.value ?? '');
    const query = url.hash.includes('?') ? url.hash.slice(url.hash.indexOf('?') + 1) : '';
    const decoded = decodeGhostLink(new URLSearchParams(query).get('ghost') ?? '');
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) {
      throw new Error(decoded.message);
    }
    return decoded.run;
  }

  function testIds(root: HTMLElement): string[] {
    return Array.from(
      root.querySelectorAll<HTMLElement>('[data-testid]'),
      (element) => element.dataset.testid ?? '',
    );
  }

  it('renders exactly one gamepad hint only while a controller is connected', () => {
    const baseline = mountView();
    const baselineHints = required<HTMLElement>(
      baseline.root,
      '[data-testid="gesture-hints"]',
    ).outerHTML;
    const baselineControls = required<HTMLElement>(
      baseline.root,
      '[data-testid="control-list"]',
    ).outerHTML;
    const baselineIds = testIds(baseline.root);
    expect(gamepadHints(baseline.root)).toHaveLength(0);
    unmountView(baseline);

    const gamepad = new FakeGamepadService();
    const view = mountView(undefined, servicesWithGamepad(gamepad));
    expect(gamepad.subscribeOptions).toEqual([{ gameId: 'zhen-sha' }]);
    expect(gamepadHints(view.root)).toHaveLength(0);
    expect(
      required<HTMLElement>(view.root, '[data-testid="gesture-hints"]').outerHTML,
    ).toBe(baselineHints);
    expect(
      required<HTMLElement>(view.root, '[data-testid="control-list"]').outerHTML,
    ).toBe(baselineControls);
    expect(testIds(view.root)).toEqual(baselineIds);

    gamepad.connect(0);
    const hints = gamepadHints(view.root);
    expect(hints).toHaveLength(1);
    expect(hints[0]?.textContent).toBe(gamepadHintFor('zhen-sha'));
    expect(hints[0]?.closest('[data-testid="gesture-hints"]')).not.toBeNull();
    gamepad.connect(1);
    expect(gamepadHints(view.root)).toHaveLength(1);
    gamepad.disconnect(0);
    expect(gamepadHints(view.root)).toHaveLength(1);
    gamepad.disconnect(1);
    expect(gamepadHints(view.root)).toHaveLength(0);
    expect(
      required<HTMLElement>(view.root, '[data-testid="gesture-hints"]').outerHTML,
    ).toBe(baselineHints);
    expect(
      required<HTMLElement>(view.root, '[data-testid="control-list"]').outerHTML,
    ).toBe(baselineControls);
    expect(testIds(view.root)).toEqual(baselineIds);
  });

  it('shows the hint at mount when a controller is already connected', () => {
    const gamepad = new FakeGamepadService([0]);
    const view = mountView(undefined, servicesWithGamepad(gamepad));

    const hints = gamepadHints(view.root);
    expect(hints).toHaveLength(1);
    expect(hints[0]?.textContent).toBe(gamepadHintFor('zhen-sha'));
  });

  it('shows the hint at mount from connectedIndices when subscribe does not replay connection', () => {
    const gamepad = new FakeGamepadService([2], false);
    const view = mountView(undefined, servicesWithGamepad(gamepad));

    const hints = gamepadHints(view.root);
    expect(hints).toHaveLength(1);
    expect(hints[0]?.textContent).toBe(gamepadHintFor('zhen-sha'));
    gamepad.disconnect(2);
    expect(gamepadHints(view.root)).toHaveLength(0);
  });

  it('blocks from A press and treats a short release as block only', () => {
    const gamepad = new FakeGamepadService();
    const view = mountDebugView(undefined, servicesWithGamepad(gamepad));
    const api = gamepadApi();
    reachBreak(gamepad, api);

    // Still inside the break: a short A tap blocks but never strikes.
    gamepad.press('primary');
    expect(view.stage.classList.contains('is-pressed')).toBe(true);
    api.step(1);
    expect(api.getState().charging).toBe(false);
    gamepad.release('primary');
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
    api.step(2);
    expect(api.getState().status).toBe('playing');
    expect(api.getState().charging).toBe(false);
  });

  it('keeps controller 0 as the held press owner when controller 1 is rejected', () => {
    const gamepad = new FakeGamepadService();
    const view = mountDebugView(undefined, servicesWithGamepad(gamepad));
    const api = gamepadApi();
    reachBreak(gamepad, api);

    gamepad.press('primary', 0);
    expect(view.stage.classList.contains('is-pressed')).toBe(true);

    // Controller 1's press is rejected while controller 0 is holding. The
    // shared controller must keep controller 0 as owner, so controller 1's
    // release is ignored and controller 0's later release still ends the hold.
    gamepad.press('primary', 1);
    gamepad.release('primary', 1);
    expect(view.stage.classList.contains('is-pressed')).toBe(true);

    gamepad.release('primary', 0);
    expect(view.stage.classList.contains('is-pressed')).toBe(false);

    // Once released, controller 1 becomes the owner of the next accepted press.
    gamepad.press('primary', 1);
    expect(view.stage.classList.contains('is-pressed')).toBe(true);
    gamepad.release('primary', 1);
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
  });

  it('charges at HOLD_TO_CHARGE_MS and strikes on the A release', () => {
    const gamepad = new FakeGamepadService();
    const view = mountDebugView(undefined, servicesWithGamepad(gamepad));
    const api = gamepadApi();
    reachBreak(gamepad, api);

    gamepad.press('primary');
    expect(view.stage.classList.contains('is-pressed')).toBe(true);
    const ticksToCharge = Math.ceil(HOLD_TO_CHARGE_MS / FIXED_STEP_MS);
    api.step(ticksToCharge - 1);
    expect(api.getState().charging).toBe(false);
    api.step(1);
    expect(api.getState().charging).toBe(true);
    gamepad.release('primary');
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
    api.step(1);
    expect(api.getState().status).toBe('won');
    expect(text('overlay-title')).toBe('一棍定魂');
  });

  it('does not repeat a held A press or handle its tap edge twice', () => {
    const gamepad = new FakeGamepadService();
    const view = mountDebugView(undefined, servicesWithGamepad(gamepad));
    const api = gamepadApi();

    api.step(FIRST_TELEGRAPH_TICKS);
    gamepad.press('primary');
    // A held button must not start another block even if a press / tap edge is
    // delivered again while it stays down.
    gamepad.emitAction(0, 'primary', 'press', true);
    gamepad.emitAction(0, 'primary', 'tap', true);
    api.step(1);
    expect(api.getState().perfects).toBe(1);
    gamepad.release('primary');

    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    gamepadTap(gamepad);
    api.step(1);
    api.step(TELEGRAPH_TICKS + RECOVERY_TICKS - 1);
    gamepadTap(gamepad);
    api.step(1);
    expect(api.getState().momentum).toBe(3);

    gamepad.press('primary');
    const ticksToCharge = Math.ceil(HOLD_TO_CHARGE_MS / FIXED_STEP_MS);
    api.step(ticksToCharge);
    expect(api.getState().charging).toBe(true);
    gamepad.emitAction(0, 'primary', 'press', true);
    gamepad.emitAction(0, 'primary', 'tap', true);
    api.step(ticksToCharge);
    expect(api.getState().status).toBe('playing');
    gamepad.release('primary');
    api.step(1);
    expect(api.getState().status).toBe('won');

    const run = recordedGamepadRun(view.root);
    expect(run.inputs.filter((input) => input.tick === FIRST_TELEGRAPH_TICKS)).toEqual([
      { action: 'block', tick: FIRST_TELEGRAPH_TICKS },
    ]);
    // The break starts with the third perfect block at tick 540; the short tap
    // there, the charge and the strike must each be recorded exactly once.
    expect(
      run.inputs
        .filter((input) => input.tick > FIRST_TELEGRAPH_TICKS * 3)
        .map((input) => input.action),
    ).toEqual(['block', 'charge', 'strike']);
  });

  it('restarts the duel from Y and ignores a repeated tap edge', () => {
    const fake = new FakeGamepadService();
    const restarted = mountDebugView(undefined, servicesWithGamepad(fake));
    const api = gamepadApi();

    api.step(FIRST_TELEGRAPH_TICKS);
    gamepadTap(fake);
    api.step(1);
    expect(api.getState().perfects).toBe(1);

    fake.press('restart');
    expect(api.getState().step).toBe(0);
    expect(api.getState().perfects).toBe(0);
    expect(api.getState().score).toBe(0);
    expect(text('status')).toBe('进行中');

    // The tap edge that follows press must not restart the fresh duel again.
    api.step(5);
    fake.emitAction(0, 'restart', 'tap', true);
    expect(api.getState().step).toBe(5);

    // Y keeps the existing restart action on the result overlay even while
    // focus sits on its interactive button.
    playWin(api);
    expect(api.getState().status).toBe('won');
    const overlayRestart = required<HTMLButtonElement>(
      restarted.root,
      '[data-testid="overlay-restart"]',
    );
    overlayRestart.focus();
    expect(document.activeElement).toBe(overlayRestart);
    fake.press('restart');
    expect(api.getState().status).toBe('playing');
    expect(overlay().hidden).toBe(true);
  });

  it('keeps A from starting a press while focus sits on an interactive control', () => {
    const gamepad = new FakeGamepadService();
    const view = mountDebugView(undefined, servicesWithGamepad(gamepad));
    const api = gamepadApi();
    api.step(FIRST_TELEGRAPH_TICKS);

    const restartButton = required<HTMLButtonElement>(
      view.root,
      '[data-testid="restart-button"]',
    );
    restartButton.focus();
    expect(document.activeElement).toBe(restartButton);
    gamepad.press('primary');
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
    gamepad.release('primary');
    api.step(1);
    expect(api.getState().step).toBe(FIRST_TELEGRAPH_TICKS + 1);
    expect(api.getState().perfects).toBe(0);

    restartButton.blur();
    view.stage.tabIndex = -1;
    view.stage.focus();
    gamepad.press('primary');
    expect(view.stage.classList.contains('is-pressed')).toBe(true);
    gamepad.release('primary');
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
  });

  it('ignores A while the resume prompt is pending', () => {
    const gamepad = new FakeGamepadService([0]);
    const services = { ...createServices(), gamepad };
    const first = mountDebugView(undefined, services);
    const firstApi = gamepadApi();
    firstApi.step(FIRST_TELEGRAPH_TICKS);
    expect(services.store.getItem('playground:v1:zhen-sha.run')).not.toBeNull();
    unmountView(first);

    const resumed = mountDebugView(undefined, services);
    const api = gamepadApi();
    const resumeButton = required<HTMLButtonElement>(
      resumed.root,
      '[data-testid="run-resume"]',
    );
    expect(resumeButton).not.toBeNull();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    resumed.stage.tabIndex = -1;
    resumed.stage.focus();
    expect(document.activeElement).toBe(resumed.stage);

    gamepad.press('primary');
    expect(resumed.stage.classList.contains('is-pressed')).toBe(false);
    gamepad.release('primary');
    expect(resumed.stage.classList.contains('is-pressed')).toBe(false);
    expect(api.getState().step).toBe(0);
    expect(api.getState().perfects).toBe(0);
  });

  it.each(['won', 'lost'] as const)(
    'ignores A after the duel is %s with non-interactive focus',
    (outcome) => {
      const gamepad = new FakeGamepadService();
      const view = mountDebugView(undefined, servicesWithGamepad(gamepad));
      const api = gamepadApi();
      if (outcome === 'won') {
        playWin(api);
      } else {
        api.step(600);
      }
      expect(api.getState().status).toBe(outcome);
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      view.stage.tabIndex = -1;
      view.stage.focus();
      expect(document.activeElement).toBe(view.stage);

      gamepad.press('primary');
      expect(view.stage.classList.contains('is-pressed')).toBe(false);
      gamepad.release('primary');
      expect(view.stage.classList.contains('is-pressed')).toBe(false);
      expect(api.getState().status).toBe(outcome);
    },
  );

  it('keeps a pointer press when A is pressed during the hold', () => {
    const gamepad = new FakeGamepadService();
    const view = mountDebugView(undefined, servicesWithGamepad(gamepad));
    const api = gamepadApi();
    api.step(FIRST_TELEGRAPH_TICKS);

    view.stage.dispatchEvent(pointerEvent('pointerdown'));
    expect(view.stage.classList.contains('is-pressed')).toBe(true);
    gamepad.press('primary');
    view.stage.dispatchEvent(pointerEvent('pointerup'));
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
    gamepad.release('primary');
    expect(view.stage.classList.contains('is-pressed')).toBe(false);
  });

  it('ignores actions outside the zhen-sha gamepad contract', () => {
    const gamepad = new FakeGamepadService();
    const view = mountDebugView(undefined, servicesWithGamepad(gamepad));
    const api = gamepadApi();
    api.step(FIRST_TELEGRAPH_TICKS);

    for (const action of ['pause', 'flag'] as const) {
      gamepadTap(gamepad, action);
      expect(view.stage.classList.contains('is-pressed')).toBe(false);
    }
    api.step(1);
    expect(api.getState().step).toBe(FIRST_TELEGRAPH_TICKS + 1);
    expect(api.getState().perfects).toBe(0);
    expect(view.stage.classList.contains('is-arc-lifted')).toBe(false);
  });

  it('drives A and Y without DOM events, new storage keys or network access', () => {
    const keyboardEvents: string[] = [];
    const clickEvents: string[] = [];
    const onKeyboard = (event: Event): void => {
      keyboardEvents.push(event.type);
    };
    const onClick = (event: Event): void => {
      clickEvents.push(event.type);
    };
    window.addEventListener('keydown', onKeyboard, true);
    window.addEventListener('keyup', onKeyboard, true);
    document.addEventListener('click', onClick, true);
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no network')));
    const webSocketSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('WebSocket', webSocketSpy);
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');

    try {
      const gamepad = new FakeGamepadService();
      const services = servicesWithGamepad(gamepad);
      mountDebugView(undefined, services);
      const api = gamepadApi();

      api.step(FIRST_TELEGRAPH_TICKS);
      gamepadTap(gamepad);
      api.step(1);
      api.step(5);
      gamepad.press('restart');
      api.step(1);
      gamepadTap(gamepad);
      api.step(1);

      expect(keyboardEvents).toEqual([]);
      expect(clickEvents).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(xhrOpen).not.toHaveBeenCalled();
      expect(webSocketSpy).not.toHaveBeenCalled();
      expect(new Set(services.store.writes)).toEqual(
        new Set([
          'playground:v1:zhen-sha.tutorial',
          'playground:v1:zhen-sha.run',
        ]),
      );
    } finally {
      window.removeEventListener('keydown', onKeyboard, true);
      window.removeEventListener('keyup', onKeyboard, true);
      document.removeEventListener('click', onClick, true);
      vi.unstubAllGlobals();
    }
  });

  it.each(['destroy', 'abort'] as const)(
    'stops responding and removes the hint after %s',
    (how) => {
      const gamepad = new FakeGamepadService();
      const controller = new AbortController();
      const view = mountDebugView(controller.signal, servicesWithGamepad(gamepad));
      const api = gamepadApi();
      gamepad.connect(0);
      expect(gamepadHints(view.root)).toHaveLength(1);
      api.step(FIRST_TELEGRAPH_TICKS);

      if (how === 'destroy') {
        view.handle.destroy();
      } else {
        controller.abort();
      }
      expect(gamepadHints(view.root)).toHaveLength(0);
      expect(gamepad.subscriptions.size).toBe(0);
      expect(gamepad.unsubscribeCalls).toBe(1);

      const before = api.getState();
      gamepad.press('primary');
      gamepad.release('primary');
      gamepad.press('restart');
      api.step(1);
      expect(api.getState()).toEqual(before);
      expect(view.stage.classList.contains('is-pressed')).toBe(false);

      // A late connection event must not bring the hint back.
      gamepad.connect(1);
      expect(gamepadHints(view.root)).toHaveLength(0);
    },
  );

  it('reinserts the single hint while a controller stays connected and removes it on destroy', () => {
    const gamepad = new FakeGamepadService();
    const view = mountDebugView(undefined, servicesWithGamepad(gamepad));
    gamepad.connect(0);
    const hint = gamepadHints(view.root)[0];
    if (hint === undefined) {
      throw new Error('expected the gamepad connection hint');
    }
    hint.remove();
    expect(gamepadHints(view.root)).toHaveLength(0);

    // Reconnecting asks the shared gamepad view to reconcile the same item
    // back into the gesture-hint list instead of appending a second copy.
    gamepad.connect(1);
    const hints = gamepadHints(view.root);
    expect(hints).toHaveLength(1);
    expect(hints[0]?.tagName).toBe('LI');
    expect(hints[0]?.textContent).toBe(gamepadHintFor('zhen-sha'));
    expect(hints[0]?.className).toBe('zhen-sha-gamepad-hint');
    const gestureHints = required<HTMLElement>(
      view.root,
      '[data-testid="gesture-hints"]',
    );
    expect(hints[0]?.parentElement).toBe(gestureHints);
    expect(gestureHints.lastElementChild).toBe(hints[0]);

    view.handle.destroy();
    expect(gamepadHints(view.root)).toHaveLength(0);
    expect(gamepad.subscriptions.size).toBe(0);
  });
});

describe('zhen-sha shared view skeleton integration', () => {
  it('uses its static seal save and appends the shared actions in the existing order', () => {
    const view = mountDebugView();
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    playWin(api);

    const actions = required<HTMLElement>(
      view.root,
      '.zhen-sha-overlay-actions',
    );
    const dynamic = Array.from(actions.children)
      .map((child) => (child as HTMLElement).dataset.testid)
      .filter(
        (id): id is string =>
          id === 'challenge-action' ||
          id === 'ghost-action' ||
          id === 'achievement-feedback',
      );
    expect(dynamic).toEqual([
      'challenge-action',
      'ghost-action',
      'achievement-feedback',
    ]);
    // The view's own static "保存战绩符" replaces the shared save action, so
    // the settlement never shows two save entries.
    expect(
      actions.querySelectorAll('[data-testid="overlay-save-seal"]'),
    ).toHaveLength(1);
    expect(view.root.querySelector('[data-testid="report-save-action"]')).toBeNull();
    // The achievement feedback keeps the shared controller's compact layout.
    const feedback = required<HTMLElement>(
      view.root,
      '[data-testid="achievement-feedback"]',
    );
    expect(feedback.dataset.compact).toBe('true');
  });

  it('wires the shared resume, settlement and gamepad controllers without local duplicates', () => {
    const source = readFileSync(
      join(process.cwd(), 'src', 'games', 'zhen-sha', 'zhen-sha-view.ts'),
      'utf8',
    );
    expect(source).toContain('createResumeController<ZhenShaRunState>(');
    expect(source).toContain('createSettlementActions<ZhenShaReportState>(');
    expect(source).toContain('createGamepadView(');
    for (const duplicate of [
      'clearResumableRun',
      'clearChallengeSettlement',
      'clearAchievementSettlement',
      'clearGhostSettlement',
      'readAchievementSnapshot',
      'recordReportCard',
      'recordDaily',
      'createAchievementSettlement',
      'createChallengeSettlement',
      'writeRunSave',
      'readRunSave',
      'clearRunSave',
    ]) {
      expect(source, `legacy helper ${duplicate} stays removed`).not.toContain(
        duplicate,
      );
    }
  });
});

describe('zhen-sha ghost settlement error handling', () => {
  beforeEach(() => {
    ghostFinishError.current = null;
    settlementExtraActions.current = null;
    settlementExtraActions.recoverable = null;
  });

  afterEach(() => {
    ghostFinishError.current = null;
    settlementExtraActions.current = null;
    settlementExtraActions.recoverable = null;
  });

  function mountedExtraFactory(): SettlementExtraFactory {
    mountDebugView();
    const factory = settlementExtraActions.current;
    if (factory === null) {
      throw new Error('createSettlementActions did not receive createExtraActions');
    }
    return factory;
  }

  function terminalContext() {
    return {
      state: {
        status: 'won' as const,
        settlement: { elapsedMs: 700, perfects: 3 },
      },
      settledAt: new Date('2026-01-01T00:00:00Z'),
    };
  }

  it('rethrows non-contract finishLocal errors instead of dropping the ghost run', () => {
    const factory = mountedExtraFactory();
    ghostFinishError.current = new Error('programming failure');
    expect(() => factory(terminalContext())).toThrow('programming failure');
  });

  it('rethrows a recorder RangeError for the shared recovery policy', () => {
    const factory = mountedExtraFactory();
    ghostFinishError.current = new RangeError('recorder limit');
    expect(() => factory(terminalContext())).toThrow(RangeError);
  });

  it('rethrows a GhostReplayError for the shared recovery policy', () => {
    const factory = mountedExtraFactory();
    ghostFinishError.current = new GhostReplayError(
      'result-mismatch',
      'ghost does not reproduce',
    );
    expect(() => factory(terminalContext())).toThrow(GhostReplayError);
  });

  it('declares only RangeError and GhostReplayError recoverable for the shared settlement', () => {
    mountedExtraFactory();
    const recoverable = settlementExtraActions.recoverable;
    expect(recoverable).not.toBeNull();
    expect(recoverable?.(new RangeError('recorder limit'))).toBe(true);
    expect(
      recoverable?.(
        new GhostReplayError('result-mismatch', 'ghost does not reproduce'),
      ),
    ).toBe(true);
    expect(recoverable?.(new Error('programming failure'))).toBe(false);
    expect(recoverable?.('not an error')).toBe(false);
  });

  it('propagates an unexpected finishLocal error out of settlement after saving the report', () => {
    const services = createServices();
    mountDebugView(undefined, services);
    const api = debugApi();
    if (api === undefined) {
      throw new Error('the debug seam should be installed');
    }
    ghostFinishError.current = new Error('programming failure');

    expect(() => playWin(api)).toThrow('programming failure');
    expect(api.getState().status).toBe('won');
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });
});
