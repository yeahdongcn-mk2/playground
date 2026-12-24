// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { AudioService } from '../../core/audio';
import type { GameServices } from '../../core/game';
import type {
  GamepadEvent,
  GamepadListener,
  GamepadRuntime,
  GamepadSubscriptionOptions,
} from '../../core/gamepad';
import { StorageService, type KeyValueStore } from '../../core/storage';
import type { Canvas2DConfig, Canvas2DRuntime } from '../../engine/canvas2d';
import {
  gamepadControlsFor,
  gamepadHintFor,
  type GamepadAction,
} from '../../share/gamepad-controls';
import { FIXED_STEP_MS, type BreakoutSnapshot } from './engine';
import { mountBreakout } from './view';

/**
 * The integration view test mounts the real Breakout view, scene and engine
 * against a Canvas 2D runtime replacement and an injected fake gamepad. jsdom
 * has no real canvas or hardware gamepad, so both boundaries are fakes while
 * every input, fixed-step, settlement and DOM path stays production code.
 */

interface FakeCanvasRuntime {
  readonly width: number;
  readonly height: number;
  readonly time: { readonly now: number };
  readonly clear: Mock;
  readonly drawRect: Mock;
  readonly drawRoundedRect: Mock;
  readonly drawCircle: Mock;
  readonly pause: Mock;
  readonly resume: Mock;
  readonly destroy: Mock;
}

const harness = vi.hoisted(() => ({
  configs: [] as Canvas2DConfig[],
  runtimes: [] as FakeCanvasRuntime[],
}));

vi.mock('../../engine/canvas2d', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../engine/canvas2d')>();
  return {
    ...actual,
    createCanvas2D: (config: Canvas2DConfig) => {
      const runtime: FakeCanvasRuntime = {
        width: 480,
        height: 720,
        time: { now: 0 },
        clear: vi.fn(),
        drawRect: vi.fn(),
        drawRoundedRect: vi.fn(),
        drawCircle: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        destroy: vi.fn(),
      };
      harness.configs.push(config);
      harness.runtimes.push(runtime);
      // The real runtime reports its initial size synchronously and fires
      // onReady after the first painted frame.
      config.onResize?.({ width: 480, height: 720 });
      queueMicrotask(() => config.onReady?.());
      return runtime as unknown as Canvas2DRuntime;
    },
  };
});

const DEBUG_HASH = '#/games/breakout?debug=1&seed=99';
const DEBUG_SETTLEMENT_HASH =
  '#/games/breakout?debug=1&seed=99&lives=1&steps=500';
const GAMEPAD_HINT_TEXT = gamepadHintFor('breakout');
const EXISTING_HINT_TEXT =
  '挡板接住小球并弹回，击碎所有砖块过关。每过一关砖块更多、球速更快；漏球扣一条命。';

/** Seeded run-save, best-score and report keys already owned by Breakout. */
const EXISTING_STORAGE_KEYS = new Set([
  'playground:v1:breakout.run',
  'playground:v1:breakout.best.normal',
  'playground:v1:breakout.difficulty',
  'playground:v1:report-history',
  'playground:v1:achievements',
]);

interface DebugState extends BreakoutSnapshot {
  readonly seed: number;
}

class MemoryStore implements KeyValueStore {
  private readonly values = new Map<string, string>();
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
 * tests can drive the real view without hardware or internal game state.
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

  /** Press one action, emitting press + tap only on the initial edge. */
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

interface MountedSession {
  readonly root: HTMLElement;
  readonly handle: { destroy(): void };
  readonly store: MemoryStore;
  readonly config: Canvas2DConfig;
  readonly runtime: FakeCanvasRuntime;
  readonly gamepad?: FakeGamepadRuntime;
}

let mounted: MountedSession | null = null;
let frameClock = 0;

function closeMounted(): void {
  mounted?.handle.destroy();
  mounted?.root.remove();
  mounted = null;
}

function createServices(
  store: MemoryStore,
  gamepad?: FakeGamepadRuntime,
): GameServices {
  return {
    storage: new StorageService(store),
    audio: { play: vi.fn(), unlock: vi.fn() } as unknown as AudioService,
    ...(gamepad === undefined ? {} : { gamepad }),
    reduceMotion: false,
  };
}

async function mountGame(
  hash: string,
  gamepad?: FakeGamepadRuntime,
  options: { store?: MemoryStore; signal?: AbortSignal } = {},
): Promise<MountedSession> {
  closeMounted();
  window.location.hash = hash;
  const root = document.createElement('div');
  document.body.append(root);
  const store = options.store ?? new MemoryStore();
  const handle = await mountBreakout(
    root,
    createServices(store, gamepad),
    options.signal ?? new AbortController().signal,
  );
  const config = harness.configs.at(-1);
  const runtime = harness.runtimes.at(-1);
  if (!config || !runtime) {
    throw new Error('Expected the view to create the Canvas 2D runtime');
  }
  frameClock = 0;
  const session: MountedSession = { root, handle, store, config, runtime, gamepad };
  mounted = session;
  return session;
}

function advanceFrames(
  session: MountedSession,
  count: number,
  delta: number = FIXED_STEP_MS,
): void {
  for (let index = 0; index < count; index += 1) {
    frameClock += delta;
    session.config.onUpdate?.(frameClock, delta);
  }
}

function debugState(): DebugState {
  const api = (
    window as unknown as {
      readonly __playground?: {
        readonly gameId?: string;
        readonly getState?: () => DebugState;
      };
    }
  ).__playground;
  if (api?.gameId !== 'breakout' || typeof api.getState !== 'function') {
    throw new Error('Expected the Breakout debug state seam');
  }
  return api.getState();
}

function blurActiveElement(): void {
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
}

function keydown(code: string): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    code,
    key: code,
    bubbles: true,
    cancelable: true,
  });
}

function pointerEvent(type: string): PointerEvent {
  return new PointerEvent(type, {
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
    pointerId: 5,
    bubbles: true,
    cancelable: true,
  });
}

function gameRoot(root: HTMLElement): HTMLElement {
  const element = root.querySelector<HTMLElement>('[data-testid="breakout-game"]');
  if (!element) {
    throw new Error('Expected the Breakout game root');
  }
  return element;
}

function textOf(root: ParentNode, testId: string): string {
  return (
    root.querySelector<HTMLElement>(`[data-testid="${testId}"]`)?.textContent?.trim() ??
    ''
  );
}

function gamepadHintElements(root: ParentNode): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>('[data-testid="gamepad-hint"]'),
  ];
}

function overlayHidden(root: ParentNode): boolean {
  const overlay = root.querySelector<HTMLElement>('[data-testid="overlay"]');
  return overlay === null || overlay.hidden !== false;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
});

afterEach(() => {
  closeMounted();
  window.location.hash = '';
  document.body.replaceChildren();
  harness.configs.length = 0;
  harness.runtimes.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Breakout gamepad contract', () => {
  it('renders exactly one connection hint only while a controller is connected', async () => {
    expect(GAMEPAD_HINT_TEXT).not.toBeNull();

    const keyboardOnly = await mountGame(DEBUG_HASH);
    expect(gamepadHintElements(keyboardOnly.root)).toHaveLength(0);
    expect(keyboardOnly.root.querySelectorAll('.breakout-hint')).toHaveLength(1);
    expect(keyboardOnly.root.querySelector('.breakout-hint')?.textContent?.trim()).toBe(
      EXISTING_HINT_TEXT,
    );
    closeMounted();

    const runtime = new FakeGamepadRuntime();
    const session = await mountGame(DEBUG_HASH, runtime);
    expect(gamepadHintElements(session.root)).toHaveLength(0);
    expect(session.root.querySelectorAll('.breakout-hint')).toHaveLength(1);

    runtime.connect(0);
    const hints = gamepadHintElements(session.root);
    expect(hints).toHaveLength(1);
    expect(hints[0]?.textContent?.trim()).toBe(GAMEPAD_HINT_TEXT);
    expect(hints[0]?.closest('.breakout-panel')).not.toBeNull();
    expect(hints[0]?.previousElementSibling?.classList.contains('breakout-hint')).toBe(
      true,
    );
    expect(hints[0]?.previousElementSibling?.textContent?.trim()).toBe(
      EXISTING_HINT_TEXT,
    );
    expect(session.root.querySelectorAll('.breakout-hint')).toHaveLength(2);

    runtime.connect(1);
    expect(gamepadHintElements(session.root)).toHaveLength(1);
    runtime.disconnect(0);
    expect(gamepadHintElements(session.root)).toHaveLength(1);
    runtime.disconnect(1);
    expect(gamepadHintElements(session.root)).toHaveLength(0);
    expect(session.root.querySelectorAll('.breakout-hint')).toHaveLength(1);

    runtime.connect(0);
    expect(gamepadHintElements(session.root)).toHaveLength(1);
    closeMounted();

    // A controller that was already connected when the view subscribed also
    // produces exactly one hint from the shared copy.
    const alreadyConnected = new FakeGamepadRuntime();
    alreadyConnected.connect(2);
    const reloaded = await mountGame(DEBUG_HASH, alreadyConnected);
    const initialHints = gamepadHintElements(reloaded.root);
    expect(initialHints).toHaveLength(1);
    expect(initialHints[0]?.textContent?.trim()).toBe(GAMEPAD_HINT_TEXT);
  });

  it('consumes only the first connected controller and the next one after disconnect', async () => {
    const runtime = new FakeGamepadRuntime();
    runtime.connect(1);
    runtime.connect(0);
    const session = await mountGame(DEBUG_HASH, runtime);

    runtime.press(1, 'primary');
    runtime.release(1, 'primary');
    runtime.press(1, 'left');
    advanceFrames(session, 10);
    expect(gameRoot(session.root).dataset.status).toBe('ready');
    expect(debugState().paddle.x).toBe(240);
    runtime.release(1, 'left');

    runtime.press(0, 'primary');
    runtime.release(0, 'primary');
    expect(gameRoot(session.root).dataset.status).toBe('running');

    runtime.disconnect(0);
    expect(runtime.connectedIndices()).toEqual([1]);
    runtime.press(1, 'pause');
    runtime.release(1, 'pause');
    expect(gameRoot(session.root).dataset.status).toBe('paused');
    runtime.press(1, 'pause');
    runtime.release(1, 'pause');
    expect(gameRoot(session.root).dataset.status).toBe('running');

    // The surviving controller now owns continuous movement as the first pad.
    const startX = debugState().paddle.x;
    runtime.press(1, 'left');
    advanceFrames(session, 5);
    expect(debugState().paddle.x).toBeLessThan(startX);
    runtime.release(1, 'left');
  });

  it('stops a held direction when its controller disconnects before another takes over', async () => {
    const runtime = new FakeGamepadRuntime();
    runtime.connect(0);
    runtime.connect(1);
    const session = await mountGame(DEBUG_HASH, runtime);

    runtime.press(0, 'primary');
    runtime.release(0, 'primary');
    runtime.press(0, 'left');
    advanceFrames(session, 6);
    const movedX = debugState().paddle.x;
    expect(movedX).toBeLessThan(240);

    runtime.disconnect(0);
    advanceFrames(session, 6);
    const stoppedX = debugState().paddle.x;
    expect(stoppedX).toBe(movedX);
    expect(gamepadHintElements(session.root)).toHaveLength(1);

    // The remaining controller only moves the paddle after an explicit press;
    // the disconnected controller's hold was not silently transferred.
    advanceFrames(session, 4);
    expect(debugState().paddle.x).toBe(stoppedX);
    runtime.press(1, 'left');
    advanceFrames(session, 6);
    expect(debugState().paddle.x).toBeLessThan(stoppedX);
    runtime.release(1, 'left');
  });

  it('moves the paddle while a direction is held and stops on release', async () => {
    const runtime = new FakeGamepadRuntime();
    const session = await mountGame(DEBUG_HASH, runtime);
    runtime.connect(0);

    runtime.press(0, 'primary');
    runtime.release(0, 'primary');
    expect(gameRoot(session.root).dataset.status).toBe('running');
    const startX = debugState().paddle.x;

    runtime.press(0, 'left');
    advanceFrames(session, 10);
    const firstMove = debugState().paddle.x;
    expect(firstMove).toBeLessThan(startX);
    advanceFrames(session, 5);
    const continued = debugState().paddle.x;
    expect(continued).toBeLessThan(firstMove);

    runtime.release(0, 'left');
    advanceFrames(session, 6);
    expect(debugState().paddle.x).toBe(continued);

    runtime.press(0, 'right');
    advanceFrames(session, 8);
    const rightMove = debugState().paddle.x;
    expect(rightMove).toBeGreaterThan(continued);
    runtime.release(0, 'right');
    advanceFrames(session, 6);
    expect(debugState().paddle.x).toBe(rightMove);
  });

  it('matches keyboard-driven results for the same seeded inputs', async () => {
    const gamepadRuntime = new FakeGamepadRuntime();
    const gamepad = await mountGame(DEBUG_HASH, gamepadRuntime);
    gamepadRuntime.connect(0);
    gamepadRuntime.press(0, 'primary');
    gamepadRuntime.release(0, 'primary');
    gamepadRuntime.press(0, 'left');
    advanceFrames(gamepad, 12);
    gamepadRuntime.release(0, 'left');
    advanceFrames(gamepad, 4);
    gamepadRuntime.press(0, 'right');
    advanceFrames(gamepad, 7);
    gamepadRuntime.release(0, 'right');
    advanceFrames(gamepad, 4);
    const gamepadState = debugState();
    const gamepadSteps = gamepad.store.sets.slice();
    const gamepadStatus = gameRoot(gamepad.root).dataset.status;
    const gamepadAnnouncer = textOf(gamepad.root, 'announcer');

    closeMounted();
    const keyboard = await mountGame(DEBUG_HASH);
    blurActiveElement();
    keyboard.config.onKeyDown?.(keydown('Space'));
    keyboard.config.onKeyDown?.(keydown('ArrowLeft'));
    advanceFrames(keyboard, 12);
    keyboard.config.onKeyUp?.(new KeyboardEvent('keyup', { code: 'ArrowLeft', key: 'ArrowLeft' }));
    advanceFrames(keyboard, 4);
    keyboard.config.onKeyDown?.(keydown('ArrowRight'));
    advanceFrames(keyboard, 7);
    keyboard.config.onKeyUp?.(new KeyboardEvent('keyup', { code: 'ArrowRight', key: 'ArrowRight' }));
    advanceFrames(keyboard, 4);

    expect(debugState()).toEqual(gamepadState);
    expect(gameRoot(keyboard.root).dataset.status).toBe(gamepadStatus);
    expect(textOf(keyboard.root, 'announcer')).toBe(gamepadAnnouncer);
    expect(keyboard.store.sets).toEqual(gamepadSteps);
  });

  it('maps A, Y and Start to the same Space, R and P actions as the keyboard', async () => {
    const actions = [
      'pause',
      'primary',
      'pause',
      'primary',
      'pause',
      'restart',
      'restart',
    ] as const;
    const gamepadRuntime = new FakeGamepadRuntime();
    const gamepad = await mountGame(DEBUG_HASH, gamepadRuntime);
    gamepadRuntime.connect(0);
    const gamepadStates: Array<{ status: string; announcer: string; overlay: string }> = [];
    for (const action of actions) {
      gamepadRuntime.press(0, action);
      gamepadRuntime.release(0, action);
      gamepadStates.push({
        status: gameRoot(gamepad.root).dataset.status ?? '',
        announcer: textOf(gamepad.root, 'announcer'),
        overlay: textOf(gamepad.root, 'overlay-title'),
      });
    }

    closeMounted();
    const keyboard = await mountGame(DEBUG_HASH);
    blurActiveElement();
    const codes: Record<(typeof actions)[number], string> = {
      primary: 'Space',
      pause: 'KeyP',
      restart: 'KeyR',
    };
    const keyboardStates: typeof gamepadStates = [];
    for (const action of actions) {
      // Native Space / Enter activation on a focused button is a browser
      // click, so blur before comparing the shortcut path directly.
      blurActiveElement();
      keyboard.config.onKeyDown?.(keydown(codes[action]));
      keyboardStates.push({
        status: gameRoot(keyboard.root).dataset.status ?? '',
        announcer: textOf(keyboard.root, 'announcer'),
        overlay: textOf(keyboard.root, 'overlay-title'),
      });
    }

    expect(keyboardStates).toEqual(gamepadStates);
    expect(gamepadStates[0]?.status).toBe('ready');
    expect(gamepadStates[1]?.status).toBe('running');
    expect(gamepadStates[2]?.status).toBe('paused');
    expect(gamepadStates[3]?.status).toBe('running');
    expect(gamepadStates[4]?.status).toBe('paused');
    expect(gamepadStates[5]?.status).toBe('running');
    expect(gamepadStates[6]?.status).toBe('running');
  });

  it('starts from READY with A and reaches settlement through the fixed-step seam', async () => {
    const runtime = new FakeGamepadRuntime();
    const session = await mountGame(DEBUG_SETTLEMENT_HASH, runtime);
    runtime.connect(0);

    expect(gameRoot(session.root).dataset.status).toBe('ready');
    expect(overlayHidden(session.root)).toBe(false);
    expect(gamepadHintElements(session.root)).toHaveLength(1);

    runtime.press(0, 'primary');
    runtime.release(0, 'primary');
    expect(gameRoot(session.root).dataset.status).toBe('running');
    expect(overlayHidden(session.root)).toBe(true);

    // One frame runs the debug seam's fixed steps: the seeded round finishes
    // and the view paints the real game-over settlement.
    advanceFrames(session, 1);
    expect(session.runtime.pause).toHaveBeenCalled();
    expect(gameRoot(session.root).dataset.debugSteps).toBe('500');
    expect(gameRoot(session.root).dataset.status).toBe('gameover');
    expect(textOf(session.root, 'status')).toBe('已结束');
    expect(overlayHidden(session.root)).toBe(false);
    expect(textOf(session.root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(session.root, 'overlay-score')).toContain('10');
    expect(
      session.root.querySelectorAll('[data-testid="report-save-button"]'),
    ).toHaveLength(1);
    expect(debugState()).toMatchObject({ status: 'gameover', score: 10, lives: 0 });
    expect(gamepadHintElements(session.root)).toHaveLength(1);
  });

  it('keeps keyboard, pointer and gamepad input usable together without preemption', async () => {
    const runtime = new FakeGamepadRuntime();
    const session = await mountGame(DEBUG_HASH, runtime);
    runtime.connect(0);
    runtime.press(0, 'primary');
    runtime.release(0, 'primary');
    expect(gameRoot(session.root).dataset.status).toBe('running');

    runtime.press(0, 'left');
    session.config.onKeyDown?.(keydown('ArrowRight'));
    advanceFrames(session, 6);
    const opposingX = debugState().paddle.x;

    // Releasing the gamepad while the keyboard still holds right keeps moving.
    runtime.release(0, 'left');
    advanceFrames(session, 6);
    const keyboardX = debugState().paddle.x;
    expect(keyboardX).toBeGreaterThan(opposingX);

    // A pointer press still moves the paddle while the keyboard hold stays
    // active, and the keyboard keeps steering after the drag ends.
    session.config.onPointerDown?.(
      { x: 100, y: 200 },
      pointerEvent('pointerdown'),
    );
    const draggedX = debugState().paddle.x;
    expect(draggedX).toBeLessThan(keyboardX);
    session.config.onPointerUp?.({ x: 100, y: 200 }, pointerEvent('pointerup'));
    advanceFrames(session, 6);
    expect(debugState().paddle.x).toBeGreaterThan(draggedX);
    session.config.onKeyUp?.(new KeyboardEvent('keyup', { code: 'ArrowRight', key: 'ArrowRight' }));
    const releasedX = debugState().paddle.x;
    advanceFrames(session, 6);
    expect(debugState().paddle.x).toBe(releasedX);
  });

  it('stops responding to gamepad input after destroy or route abort', async () => {
    const runtime = new FakeGamepadRuntime();
    const session = await mountGame(DEBUG_HASH, runtime);
    runtime.connect(0);
    expect(gamepadHintElements(session.root)).toHaveLength(1);
    expect(runtime.subscriberCount).toBe(1);

    session.handle.destroy();
    expect(gamepadHintElements(session.root)).toHaveLength(0);
    expect(runtime.subscriberCount).toBe(0);
    runtime.press(0, 'primary');
    runtime.release(0, 'primary');
    expect(gameRoot(session.root).dataset.status).toBe('ready');
    runtime.disconnect(0);
    runtime.connect(1);
    expect(gamepadHintElements(session.root)).toHaveLength(0);
    expect(gameRoot(session.root).dataset.status).toBe('ready');
    closeMounted();

    const controller = new AbortController();
    const abortedRuntime = new FakeGamepadRuntime();
    const aborted = await mountGame(DEBUG_HASH, abortedRuntime, {
      signal: controller.signal,
    });
    abortedRuntime.connect(0);
    expect(gamepadHintElements(aborted.root)).toHaveLength(1);
    controller.abort();
    expect(abortedRuntime.subscriberCount).toBe(0);
    abortedRuntime.press(0, 'primary');
    abortedRuntime.release(0, 'primary');
    abortedRuntime.press(0, 'left');
    advanceFrames(aborted, 4);
    expect(gameRoot(aborted.root).dataset.status).toBe('ready');
    expect(debugState().paddle.x).toBe(240);
    aborted.handle.destroy();
    expect(gamepadHintElements(aborted.root)).toHaveLength(0);
  });

  it('does not dispatch keyboard events, clicks or network calls from the gamepad path', async () => {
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
      const session = await mountGame(DEBUG_HASH, runtime);
      runtime.connect(0);
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }

      runtime.press(0, 'primary');
      runtime.release(0, 'primary');
      runtime.press(0, 'left');
      advanceFrames(session, 4);
      runtime.release(0, 'left');
      runtime.press(0, 'pause');
      runtime.release(0, 'pause');
      runtime.press(0, 'primary');
      runtime.release(0, 'primary');
      runtime.press(0, 'restart');
      runtime.release(0, 'restart');
      advanceFrames(session, 2);

      expect(events).toEqual([]);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(webSocketSpy).not.toHaveBeenCalled();
      expect(xhrOpen).not.toHaveBeenCalled();
      expect(gameRoot(session.root).dataset.status).toBe('running');
      for (const key of session.store.sets) {
        expect(EXISTING_STORAGE_KEYS.has(key), key).toBe(true);
      }
    } finally {
      for (const type of types) {
        window.removeEventListener(type, record);
      }
    }
  });
});
