// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { AudioService } from '../../core/audio';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import type {
  GamepadEvent,
  GamepadListener,
  GamepadRuntime,
  GamepadSubscriptionOptions,
} from '../../core/gamepad';
import { StorageService, type KeyValueStore } from '../../core/storage';
import { ACHIEVEMENT_PROGRESS_STORAGE_KEY } from '../../share/achievements';
import {
  BEST_SCORE_LOCK_NAME,
  getBestScoreLockCapability,
  getBestScoreLockStatus,
  recordBestScore,
  resetBestScoreLockStatus,
  subscribeBestScoreLockStatus,
  type BestScoreLockManager,
  type BestScoreLockStatus,
} from '../../share/best-score-lock';
import { decodeChallengeLink } from '../../share/challenge-link';
import { dailyGameId } from '../../share/daily';
import {
  gamepadHintFor,
  type GamepadAction,
} from '../../share/gamepad-controls';
import {
  keyboardKeycapFor,
  keyboardKeycapsFor,
} from '../../share/keyboard-controls';
import {
  DAILY_RECORD_STORAGE_KEY,
  createDailyRecords,
  type DailyRecordEntry,
} from '../../share/daily-record';
import { exportReportCardPng } from '../../share/report-card-renderer';
import type { ReportCard } from '../../share/report-card';
import {
  TetrisEngine,
  createSeededRng,
  type TetrisEngineSnapshot,
  type TetrominoType,
} from './engine';
import {
  TetrisDuel,
  type TetrisDuelOptions,
  type TetrisDuelSnapshot,
} from './duel';
import { DUEL_CLASS_NAMES, DUEL_TEST_IDS } from './duel-view-contract';
import {
  DUEL_ACTION_LABELS,
  DUEL_ENTRY_LABEL,
  DUEL_PLAYER_LABELS,
  DUEL_RESULT_LABELS,
} from './duel-view-copy';
import {
  createReportHistory,
  type ReportHistoryEntry,
} from '../../share/report-history';
import { formatReportTimeLabel } from '../report-save-action';
import { toReportSummary } from '../report-summary';
import { mountTetris } from './tetris-view';

/**
 * The real scene draws through Canvas 2D and reads keyboard events, which
 * jsdom cannot render. This stand-in records the callbacks and lifecycle calls
 * the view makes, so a test can fire a gravity tick (`onStep`) exactly like
 * the real scene would and still assert the runtime wiring.
 */
const sceneState = vi.hoisted(() => ({
  callbacks: null as null | {
    onAction: (action: string) => void;
    onStep: (result: string) => void;
    onReady?: () => void;
  },
  engine: null as null | unknown,
  scene: null as null | {
    attach: Mock;
    update: Mock;
    resize: Mock;
    keyDown: Mock;
    keyUp: Mock;
    pointerDown: Mock;
    pointerMove: Mock;
    pointerUp: Mock;
    pointerLeave: Mock;
    notifyReady: Mock;
    resetRunState: Mock;
    getTimingSnapshot: Mock;
    restoreTimingSnapshot: Mock;
    flashClear: Mock;
    setGamepadSoftDrop: Mock;
    destroy: Mock;
  },
  timing: { gravityClock: 0, softDropClock: 0 },
  config: null as null | {
    parent: HTMLElement;
    maxDelta?: number;
    ariaLabel?: string;
    onUpdate?: (time: number, delta: number) => void;
    onResize?: (size: { width: number; height: number }) => void;
    onKeyDown?: (event: KeyboardEvent) => void;
    onKeyUp?: (event: KeyboardEvent) => void;
    onPointerDown?: (point: { x: number; y: number }, event: PointerEvent) => void;
    onPointerMove?: (point: { x: number; y: number }, event: PointerEvent) => void;
    onPointerUp?: (point: { x: number; y: number }, event: PointerEvent) => void;
    onPointerLeave?: (point: { x: number; y: number }, event: PointerEvent) => void;
    onReady?: () => void;
  },
  runtime: null as null | {
    canvas: HTMLCanvasElement;
    pause: Mock;
    resume: Mock;
    destroy: Mock;
    clear: Mock;
    drawRect: Mock;
    drawRoundedRect: Mock;
    drawLine: Mock;
    drawText: Mock;
  },
  autoReady: true,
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

vi.mock('./scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./scene')>();
  return {
    ...actual,
    TetrisScene: class {
      attach = vi.fn();
      update = vi.fn();
      resize = vi.fn();
      keyDown = vi.fn();
      keyUp = vi.fn();
      pointerDown = vi.fn();
      pointerMove = vi.fn();
      pointerUp = vi.fn();
      pointerLeave = vi.fn();
      notifyReady = vi.fn(() => {
        sceneState.callbacks?.onReady?.();
      });
      resetRunState = vi.fn();
      getTimingSnapshot = vi.fn(() => ({ ...sceneState.timing }));
      restoreTimingSnapshot = vi.fn(
        (snapshot: { gravityClock: number; softDropClock: number }) => {
          sceneState.timing = { ...snapshot };
        },
      );
      flashClear = vi.fn();
      setGamepadSoftDrop = vi.fn();
      destroy = vi.fn();

      constructor(
        engine: unknown,
        callbacks: NonNullable<typeof sceneState.callbacks>,
      ) {
        sceneState.engine = engine;
        sceneState.callbacks = callbacks;
        sceneState.scene = this as unknown as NonNullable<typeof sceneState.scene>;
      }
    },
  };
});

vi.mock('../../engine/canvas2d', () => ({
  cssColor: (color: number, alpha = 1): string =>
    `rgba(${(color >> 16) & 0xff}, ${(color >> 8) & 0xff}, ${color & 0xff}, ${alpha})`,
  createCanvas2D: (config: NonNullable<typeof sceneState.config>) => {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('data-testid', 'game-canvas');
    config.parent.appendChild(canvas);
    const runtime = {
      canvas,
      width: 320,
      height: 640,
      time: { now: 0 },
      ready: Promise.resolve(),
      pause: vi.fn(),
      resume: vi.fn(),
      destroy: vi.fn(() => {
        canvas.remove();
      }),
      clear: vi.fn(),
      drawRect: vi.fn(),
      drawRoundedRect: vi.fn(),
      drawLine: vi.fn(),
      drawText: vi.fn(),
    };
    sceneState.config = config;
    sceneState.runtime = runtime;
    // The real runtime sizes and reports once synchronously in its constructor.
    config.onResize?.({ width: runtime.width, height: runtime.height });
    if (sceneState.autoReady) {
      // Like the real runtime: ready fires after the first painted frame, in a
      // later microtask so the view has attached the scene and awaited it.
      queueMicrotask(() => {
        config.onReady?.();
      });
    }
    return runtime;
  },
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
const TETRIS_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'tetris', 'tetris.css'),
  'utf8',
);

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
 * Split a selector list or declaration list on top-level delimiters only, so a
 * comma inside `:is()`/`:where()` or a `;` inside a quoted value never changes
 * the contract's view of the stylesheet. Unbalanced input throws instead of
 * silently dropping rules.
 */
function splitCssList(value: string, delimiter: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: string | null = null;
  let parentheses = 0;
  let brackets = 0;
  for (let index = 0; index < value.length; index += 1) {
    const char = value.charAt(index);
    if (quote !== null) {
      current += char;
      if (char === '\\' && index + 1 < value.length) {
        index += 1;
        current += value.charAt(index);
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === '(') {
      parentheses += 1;
    } else if (char === ')') {
      parentheses -= 1;
    } else if (char === '[') {
      brackets += 1;
    } else if (char === ']') {
      brackets -= 1;
    }
    if (char === delimiter && parentheses === 0 && brackets === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (quote !== null || parentheses !== 0 || brackets !== 0) {
    throw new Error(
      `tetris.css 的契约解析器遇到不配对的括号或引号：${value.slice(0, 80)}`,
    );
  }
  parts.push(current);
  return parts;
}

/**
 * Flatten top-level rules and @media blocks from the comment-stripped
 * stylesheet. Each rule keeps its media query so the contract below evaluates
 * the query against real viewport sizes instead of only matching its text.
 * Any other at-rule throws: the contract must not silently ignore syntax that
 * could later override the settlement overlay.
 */
function parseTetrisCssRules(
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
    if (depth !== 0) {
      throw new Error(
        `tetris.css 的契约解析器遇到未闭合的规则：${prelude.slice(0, 80)}`,
      );
    }
    const body = css.slice(open + 1, index - 1);
    if (prelude.startsWith('@media')) {
      rules.push(
        ...parseTetrisCssRules(body, prelude.slice('@media'.length).trim()),
      );
    } else if (prelude.startsWith('@')) {
      throw new Error(
        `tetris.css 的契约解析器不支持 at-rule：${prelude.slice(0, 80)}`,
      );
    } else {
      rules.push({
        media,
        selectors: splitCssList(prelude, ',').map(normalizeCssSelector),
        body,
      });
    }
    cursor = index;
  }
  return rules;
}

const TETRIS_CSS_RULES = parseTetrisCssRules(
  TETRIS_CSS.replace(/\/\*[\s\S]*?\*\//g, ''),
);

/**
 * Evaluate the width / height media features used by tetris.css against a
 * concrete viewport. Unknown features (hover/pointer) never match, so only the
 * geometry gating the settlement overlay is asserted.
 */
function tetrisMediaMatches(
  query: string,
  viewport: CssViewport,
): boolean {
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

/** Parse a rule body into declarations, rejecting syntax the contract ignores. */
function cssBodyDeclarations(body: string): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const part of splitCssList(body, ';')) {
    const trimmed = part.trim();
    if (trimmed === '') {
      continue;
    }
    const colon = trimmed.indexOf(':');
    if (colon <= 0) {
      continue;
    }
    const value = trimmed.slice(colon + 1).trim();
    if (/!important/i.test(value)) {
      throw new Error(
        `tetris.css 的契约解析器不支持 !important：${trimmed.slice(0, 80)}`,
      );
    }
    declarations.set(trimmed.slice(0, colon).trim(), value);
  }
  return declarations;
}

/** Declarations for one exact selector after matching media queries. */
function tetrisDeclarationsAt(
  selector: string,
  viewport: CssViewport,
): Map<string, string> {
  const declarations = new Map<string, string>();
  const wanted = normalizeCssSelector(selector);
  for (const rule of TETRIS_CSS_RULES) {
    if (rule.media !== null && !tetrisMediaMatches(rule.media, viewport)) {
      continue;
    }
    if (!rule.selectors.includes(wanted)) {
      continue;
    }
    for (const [property, value] of cssBodyDeclarations(rule.body)) {
      declarations.set(property, value);
    }
  }
  return declarations;
}

/**
 * Read the sticky header's real z-index from the shell stylesheet instead of
 * assuming the number, so raising the header above the game-over stage fails
 * the contract below. The scan covers selector lists and media blocks, and
 * tolerates a final declaration without a trailing semicolon.
 */
const SITE_HEADER_Z_INDEXES = (() => {
  const appCss = readFileSync(
    join(process.cwd(), 'src', 'styles', 'app.css'),
    'utf8',
  ).replace(/\/\*[\s\S]*?\*\//g, '');
  const values: number[] = [];
  for (const match of appCss.matchAll(
    /(?:^|[{}])\s*([^{}]*?)\{([^{}]*)\}/g,
  )) {
    const selectors = splitCssList(match[1] ?? '', ',').map(
      normalizeCssSelector,
    );
    if (!selectors.includes('.site-header')) {
      continue;
    }
    for (const part of splitCssList(match[2] ?? '', ';')) {
      const trimmed = part.trim();
      if (!trimmed.startsWith('z-index')) {
        continue;
      }
      const value = trimmed.slice(trimmed.indexOf(':') + 1).trim();
      const zIndex = Number(value);
      if (!Number.isFinite(zIndex)) {
        throw new Error(`app.css 的 .site-header z-index 无法解析：${trimmed}`);
      }
      values.push(zIndex);
    }
  }
  return values;
})();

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

class TrackingStore extends MemoryStore {
  readonly written = new Set<string>();

  override setItem(key: string, value: string): void {
    this.written.add(key);
    super.setItem(key, value);
  }
}

/**
 * Injected fake GamepadRuntime for deterministic gamepad tests. It mirrors the
 * shared runtime's contract (connection events, press / release edges plus a
 * non-repeating tap, held state, unsubscribe) without touching real hardware.
 */
class FakeGamepadRuntime implements GamepadRuntime {
  private readonly pads = new Set<number>();
  private readonly held = new Map<number, Set<GamepadAction>>();
  private readonly listeners = new Set<GamepadListener>();
  private lastListener: GamepadListener | null = null;
  subscribeOptions: GamepadSubscriptionOptions | undefined;
  subscribeCalls = 0;
  unsubscribeCalls = 0;
  destroyCalls = 0;

  subscribe(
    listener: GamepadListener,
    options: GamepadSubscriptionOptions = {},
  ): () => void {
    this.subscribeCalls += 1;
    this.subscribeOptions = options;
    this.listeners.add(listener);
    this.lastListener = listener;
    for (const index of this.connectedIndices()) {
      listener({
        type: 'connection',
        index,
        connected: true,
        connectedIndices: this.connectedIndices(),
      });
    }
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      this.unsubscribeCalls += 1;
      this.listeners.delete(listener);
    };
  }

  isPressed(index: number, action: GamepadAction): boolean {
    return this.held.get(index)?.has(action) ?? false;
  }

  pressedActions(index: number): readonly GamepadAction[] {
    const held = this.held.get(index);
    return held === undefined ? Object.freeze([]) : Object.freeze(Array.from(held));
  }

  connectedIndices(): readonly number[] {
    return Object.freeze(Array.from(this.pads).sort((left, right) => left - right));
  }

  destroy(): void {
    this.destroyCalls += 1;
    this.listeners.clear();
    this.pads.clear();
    this.held.clear();
  }

  connect(index: number): void {
    if (this.pads.has(index)) {
      return;
    }
    this.pads.add(index);
    this.emit({
      type: 'connection',
      index,
      connected: true,
      connectedIndices: this.connectedIndices(),
    });
  }

  disconnect(index: number): void {
    if (!this.pads.has(index)) {
      return;
    }
    const held = this.held.get(index);
    if (held !== undefined) {
      for (const action of Array.from(held)) {
        held.delete(action);
        this.emitAction(index, action, 'release', false);
      }
    }
    this.held.delete(index);
    this.pads.delete(index);
    this.emit({
      type: 'connection',
      index,
      connected: false,
      connectedIndices: this.connectedIndices(),
    });
  }

  press(index: number, action: GamepadAction): void {
    if (!this.pads.has(index)) {
      throw new Error(`Cannot press ${action} on disconnected pad ${index}`);
    }
    let held = this.held.get(index);
    if (held === undefined) {
      held = new Set<GamepadAction>();
      this.held.set(index, held);
    }
    if (held.has(action)) {
      return;
    }
    held.add(action);
    this.emitAction(index, action, 'press', true);
    this.emitAction(index, action, 'tap', true);
  }

  release(index: number, action: GamepadAction): void {
    const held = this.held.get(index);
    if (held === undefined || !held.has(action)) {
      return;
    }
    held.delete(action);
    this.emitAction(index, action, 'release', false);
  }

  /** Deliver an event even after unsubscribe, to prove stale events are ignored. */
  deliverRaw(event: GamepadEvent): void {
    this.lastListener?.(event);
  }

  private emit(event: GamepadEvent): void {
    for (const listener of Array.from(this.listeners)) {
      listener(event);
    }
  }

  private emitAction(
    index: number,
    action: GamepadAction,
    phase: 'press' | 'release' | 'tap',
    pressed: boolean,
  ): void {
    this.emit({ type: 'action', index, action, phase, pressed });
  }
}

/** A deterministic lock manager that runs callbacks one at a time in order. */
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

/** A lock manager whose requests wait until the test releases them in order. */
class ManualLockManager implements BestScoreLockManager {
  readonly requests: string[] = [];
  private readonly queue: Array<{
    readonly callback: () => unknown;
    readonly resolve: (value: unknown) => void;
    readonly reject: (reason?: unknown) => void;
  }> = [];

  request<T>(name: string, callback: () => T | Promise<T>): Promise<T> {
    this.requests.push(name);
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        callback,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
    });
  }

  get pending(): number {
    return this.queue.length;
  }

  async releaseNext(): Promise<void> {
    const next = this.queue.shift();
    if (!next) {
      throw new Error('No pending lock request to release');
    }
    try {
      next.resolve(await next.callback());
    } catch (error) {
      next.reject(error);
    }
  }
}

/** A lock manager whose every request rejects before running its callback. */
class RejectingLockManager implements BestScoreLockManager {
  readonly requests: string[] = [];

  request<T>(name: string): Promise<T> {
    this.requests.push(name);
    return Promise.reject(new Error('lock request denied'));
  }
}

function installLocks(locks: BestScoreLockManager): void {
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: locks,
  });
}

function clearLocks(): void {
  Reflect.deleteProperty(navigator, 'locks');
}

/** Let queued promises and the view's write-settlement callbacks run. */
async function flushBestScoreWrites(): Promise<void> {
  for (let step = 0; step < 12; step += 1) {
    await Promise.resolve();
  }
}

function createServices(
  store: MemoryStore,
  gamepad?: GamepadRuntime,
): GameServices {
  const storage = new StorageService(store);
  return {
    storage,
    audio: new AudioService(storage),
    reduceMotion: true,
    ...(gamepad === undefined ? {} : { gamepad }),
  };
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

async function mountGamepadView(
  hash: string,
  gamepad: GamepadRuntime,
  store = new MemoryStore(),
  start?: GameStart,
): Promise<MountedView> {
  window.location.hash = hash;
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await mountTetris(
    root,
    createServices(store, gamepad),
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

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

function listenerCount(
  add: { mock: { calls: unknown[][] } },
  remove: { mock: { calls: unknown[][] } },
  type: string,
): number {
  return (
    add.mock.calls.filter((call) => call[0] === type).length -
    remove.mock.calls.filter((call) => call[0] === type).length
  );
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

const ACHIEVEMENT_KEY = `playground:v1:${ACHIEVEMENT_PROGRESS_STORAGE_KEY}`;
type AchievementGame = 'snake' | 'tetris' | '2048' | 'breakout' | 'minesweeper' | 'zhen-sha';
interface StoredAchievementProgress {
  readonly version: number;
  readonly plays: Record<AchievementGame, number>;
  readonly dailyDays: number;
}

/** Seed the shared progress store before a round settles. */
function seedAchievementProgress(
  store: MemoryStore,
  plays: Partial<Record<AchievementGame, number>> = {},
  dailyDays = 0,
): void {
  store.setItem(
    ACHIEVEMENT_KEY,
    JSON.stringify({
      version: 1,
      plays: {
        snake: 0,
        tetris: 0,
        '2048': 0,
        breakout: 0,
        minesweeper: 0,
        'zhen-sha': 0,
        ...plays,
      },
      dailyDays,
    }),
  );
}

function achievementProgress(view: MountedView): StoredAchievementProgress {
  const raw = view.store.getItem(ACHIEVEMENT_KEY);
  expect(raw).not.toBeNull();
  return JSON.parse(raw ?? '{}') as StoredAchievementProgress;
}

function achievementFeedback(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>('[data-testid="achievement-feedback"]');
}

function feedbackBlocks(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-testid="achievement-feedback"]')];
}

function unlockedBadges(root: HTMLElement): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>('[data-testid^="achievement-unlocked-"]'),
  ];
}

/**
 * A store that only fails reads of the achievement progress key.
 *
 * `failReads` fails every progress read. Setting `failOnReadNumbers` instead
 * fails only the listed 1-based reads of the progress key, so a test can make
 * the settlement's before or after snapshot fail while the write helpers'
 * internal read still succeeds.
 */
class FailingAchievementReadsStore extends MemoryStore {
  failReads = true;
  failOnReadNumbers: ReadonlySet<number> | null = null;
  private achievementReads = 0;

  get achievementReadCount(): number {
    return this.achievementReads;
  }

  override getItem(key: string): string | null {
    if (key === ACHIEVEMENT_KEY) {
      this.achievementReads += 1;
      const shouldFail =
        this.failOnReadNumbers === null
          ? this.failReads
          : this.failOnReadNumbers.has(this.achievementReads);
      if (shouldFail) {
        throw new Error('achievement progress unavailable');
      }
    }
    return super.getItem(key);
  }
}

/** A store that records the achievement progress state at each access. */
class RecordingStore extends MemoryStore {
  readonly achievementEvents: Array<{
    readonly type: 'read' | 'write';
    readonly tetris: number;
  }> = [];

  override getItem(key: string): string | null {
    const value = super.getItem(key);
    if (key === ACHIEVEMENT_KEY) {
      const parsed = JSON.parse(value ?? '{}') as Partial<StoredAchievementProgress>;
      this.achievementEvents.push({
        type: 'read',
        tetris: parsed.plays?.tetris ?? 0,
      });
    }
    return value;
  }

  override setItem(key: string, value: string): void {
    super.setItem(key, value);
    if (key === ACHIEVEMENT_KEY) {
      const parsed = JSON.parse(value) as StoredAchievementProgress;
      this.achievementEvents.push({
        type: 'write',
        tetris: parsed.plays?.tetris ?? 0,
      });
    }
  }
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

/**
 * Press Enter / Space on a focused native button the way a browser does:
 * keydown first, then a native click (on keydown for Enter, on keyup for
 * Space) only when the page did not cancel the key's default action.
 */
function pressNativeButton(
  target: Element,
  code: 'Enter' | 'Space',
): KeyboardEvent {
  const key = code === 'Space' ? ' ' : code;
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
  resetBestScoreLockStatus();
  clearLocks();
  // Fake only the clock, so `formatReportTimeLabel(new Date())` is controllable
  // while the shared action's deferred object-URL release still uses real timers.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-04T02:09:00.000Z'));
  vi.mocked(toReportSummary).mockClear();
  vi.mocked(exportReportCardPng).mockClear();
  sharedTemplateCalls.shell.length = 0;
  sharedTemplateCalls.heading.length = 0;
  sharedTemplateCalls.panel.length = 0;
  sharedTemplateCalls.overlay.length = 0;
  sharedTemplateCalls.difficulty.length = 0;
  sharedTemplateCalls.announcer = 0;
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
  clearLocks();
  mounted?.handle.destroy();
  mounted?.root.remove();
  mounted = null;
  sceneState.callbacks = null;
  sceneState.engine = null;
  sceneState.scene = null;
  sceneState.config = null;
  sceneState.runtime = null;
  sceneState.timing = { gravityClock: 0, softDropClock: 0 };
  sceneState.autoReady = true;
  if (originalCreateObjectURL) {
    Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
  }
  if (originalRevokeObjectURL) {
    Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  document.body.replaceChildren();
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => false,
  });
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  });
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

describe('tetris settlement achievement feedback', () => {
  const FRIEND_CARD: ReportCard = {
    gameId: 'tetris',
    gameTitle: '俄罗斯方块',
    result: 'lost',
    primaryNumber: 0,
    secondaryNumbers: [0, 1],
    timeLabel: '2026-12-05 20:00',
    accent: '#c084fc',
  };

  it('adds the badges unlocked by this settlement and the next badge row', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { tetris: 9 });
    const view = await mountView(fullBoardHash(), store);

    const feedback = achievementFeedback(view.root);
    expect(feedback).not.toBeNull();
    expect(feedback?.parentElement).toBe(
      view.root.querySelector('[data-testid="overlay-actions"]'),
    );
    const unlocked = unlockedBadges(view.root);
    expect(unlocked.map((item) => item.dataset.testid)).toEqual([
      'achievement-unlocked-tetris.ten',
      'achievement-unlocked-plays-10',
    ]);
    expect(unlocked[0]?.textContent).toContain('俄罗斯方块·十局');
    expect(unlocked[1]?.textContent).toContain('十局成就');
    expect(textOf(view.root, 'achievement-next')).toBe(
      '下一枚：贪食蛇·首局，还差 1 局',
    );
    // The existing save and challenge actions remain beside the feedback.
    expect(saveButtons(view.root)).toHaveLength(1);
    expect(challengeActions(view.root)).toHaveLength(1);
    expect(achievementProgress(view).plays.tetris).toBe(10);
  });

  it('keeps the next badge row when this round unlocks nothing', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { tetris: 1 });
    const view = await mountView(fullBoardHash(), store);

    expect(achievementFeedback(view.root)).not.toBeNull();
    expect(unlockedBadges(view.root)).toHaveLength(0);
    expect(
      achievementFeedback(view.root)?.querySelector(
        '.achievement-settlement__unlocked',
      ),
    ).toBeNull();
    expect(textOf(view.root, 'achievement-next')).toBe(
      '下一枚：贪食蛇·首局，还差 1 局',
    );
    expect(achievementProgress(view).plays.tetris).toBe(2);
  });

  it('reads the before snapshot before settlement writes and the after snapshot afterwards', async () => {
    const store = new RecordingStore();
    seedAchievementProgress(store, { tetris: 9 });
    store.achievementEvents.length = 0;
    const view = await mountView(fullBoardHash(), store);

    expect(
      unlockedBadges(view.root).map((item) => item.dataset.testid),
    ).toEqual([
      'achievement-unlocked-tetris.ten',
      'achievement-unlocked-plays-10',
    ]);
    const firstRead = store.achievementEvents.findIndex(
      (event) => event.type === 'read',
    );
    const firstWrite = store.achievementEvents.findIndex(
      (event) => event.type === 'write',
    );
    const lastRead = store.achievementEvents.findLastIndex(
      (event) => event.type === 'read',
    );
    expect(firstRead).toBeGreaterThanOrEqual(0);
    expect(firstWrite).toBeGreaterThan(firstRead);
    expect(lastRead).toBeGreaterThan(firstWrite);
    expect(store.achievementEvents[firstRead]?.tetris).toBe(9);
    expect(store.achievementEvents[firstWrite]?.tetris).toBe(10);
    expect(store.achievementEvents[lastRead]?.tetris).toBe(10);
  });

  it('keeps one feedback node and does not advance progress on repeated syncs', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { tetris: 9 });
    const view = await mountView(fullBoardHash(), store);
    const feedback = achievementFeedback(view.root);
    const badge = unlockedBadges(view.root)[0];
    const nextText = textOf(view.root, 'achievement-next');
    expect(feedback).not.toBeNull();

    vi.setSystemTime(new Date('2026-12-04T02:29:00.000Z'));
    sceneState.callbacks?.onStep('idle');
    sceneState.callbacks?.onStep('idle');

    expect(feedbackBlocks(view.root)).toHaveLength(1);
    expect(achievementFeedback(view.root)).toBe(feedback);
    expect(unlockedBadges(view.root)).toHaveLength(2);
    expect(unlockedBadges(view.root)[0]).toBe(badge);
    expect(textOf(view.root, 'achievement-next')).toBe(nextText);
    expect(achievementProgress(view).plays.tetris).toBe(10);
    expect(history(view)).toHaveLength(1);
  });

  it('shows feedback for a challenge-link settlement', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { tetris: 1 });
    const view = await mountView(fullBoardHash(), store, {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
      challenge: { card: FRIEND_CARD },
    });

    expect(achievementFeedback(view.root)).not.toBeNull();
    expect(unlockedBadges(view.root)).toHaveLength(0);
    expect(textOf(view.root, 'achievement-next')).toContain('下一枚：');
    expect(achievementProgress(view).plays.tetris).toBe(2);
    expect(challengeActions(view.root)).toHaveLength(1);
  });

  it('shows the daily unlock after both play and daily writes', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { tetris: 1 }, 2);
    const view = await mountView(fullBoardHash(), store, dailyStart());

    expect(
      unlockedBadges(view.root).map((item) => item.dataset.testid),
    ).toEqual(['achievement-unlocked-daily-3']);
    expect(textOf(view.root, 'achievement-next')).toBe(
      '下一枚：贪食蛇·首局，还差 1 局',
    );
    const progress = achievementProgress(view);
    expect(progress.plays.tetris).toBe(2);
    expect(progress.dailyDays).toBe(3);
  });

  it('clears feedback on restart and creates a fresh node on the next settlement', async () => {
    const store = new MemoryStore();
    seedAchievementProgress(store, { tetris: 9 });
    const view = await mountView(READY_HASH, store);
    playUntilGameOver(view);
    const first = achievementFeedback(view.root);
    expect(first).not.toBeNull();
    expect(
      unlockedBadges(view.root).map((item) => item.dataset.testid),
    ).toEqual([
      'achievement-unlocked-tetris.ten',
      'achievement-unlocked-plays-10',
    ]);

    view.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!
      .click();
    expect(
      view.root
        .querySelector('[data-testid="tetris-game"]')
        ?.getAttribute('data-status'),
    ).toBe('running');
    expect(first?.isConnected).toBe(false);
    expect(feedbackBlocks(view.root)).toHaveLength(0);

    playUntilGameOver(view);
    const second = achievementFeedback(view.root);
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(feedbackBlocks(view.root)).toHaveLength(1);
    expect(unlockedBadges(view.root)).toHaveLength(0);
    expect(textOf(view.root, 'achievement-next')).toContain('下一枚：');
    expect(achievementProgress(view).plays.tetris).toBe(11);
  });

  it('removes feedback on destroy', async () => {
    const view = await mountView(fullBoardHash());
    const feedback = achievementFeedback(view.root);
    expect(feedback).not.toBeNull();

    view.handle.destroy();

    expect(feedback?.isConnected).toBe(false);
    expect(feedbackBlocks(view.root)).toHaveLength(0);
  });

  it('hides feedback without misreporting unlocks when only the before snapshot read fails', async () => {
    const store = new FailingAchievementReadsStore();
    store.failReads = false;
    // The first progress read is the settlement's before snapshot.
    // recordAchievementPlay's read before its write succeeds; the view skips
    // the after snapshot because the before snapshot is unavailable.
    store.failOnReadNumbers = new Set([1]);
    seedAchievementProgress(store, { tetris: 9, snake: 2 }, 1);
    const view = await mountView(fullBoardHash(), store);

    expect(store.achievementReadCount).toBe(2);
    expect(feedbackBlocks(view.root)).toHaveLength(0);
    expect(unlockedBadges(view.root)).toHaveLength(0);
    // The failed snapshot does not block the other settlement actions or
    // discard the existing progress around the new tetris play.
    expect(saveButtons(view.root)).toHaveLength(1);
    expect(challengeActions(view.root)).toHaveLength(1);
    const progress = achievementProgress(view);
    expect(progress.plays.tetris).toBe(10);
    expect(progress.plays.snake).toBe(2);
    expect(progress.dailyDays).toBe(1);
  });

  it('hides feedback without misreporting unlocks when only the after snapshot read fails', async () => {
    const store = new FailingAchievementReadsStore();
    store.failReads = false;
    // Read 1 is the before snapshot, read 2 is recordAchievementPlay's read
    // before its write, and read 3 is the settlement's after snapshot.
    store.failOnReadNumbers = new Set([3]);
    seedAchievementProgress(store, { tetris: 9, snake: 2 }, 1);
    const view = await mountView(fullBoardHash(), store);

    expect(feedbackBlocks(view.root)).toHaveLength(0);
    expect(unlockedBadges(view.root)).toHaveLength(0);
    expect(saveButtons(view.root)).toHaveLength(1);
    expect(challengeActions(view.root)).toHaveLength(1);
    const progress = achievementProgress(view);
    expect(progress.plays.tetris).toBe(10);
    expect(progress.plays.snake).toBe(2);
    expect(progress.dailyDays).toBe(1);
  });

  it('hides feedback and preserves stored progress when storage reads fail without blocking other writes', async () => {
    const store = new FailingAchievementReadsStore();
    store.setItem('playground:v1:tetris.best.normal', '100');
    seedAchievementProgress(store, { tetris: 4, snake: 2 }, 1);
    const view = await mountView(READY_HASH, store);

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
    await flushBestScoreWrites();

    // A failed progress read skips the achievement write, so the stored
    // counts survive instead of being overwritten with empty progress, and
    // the view hides the feedback instead of guessing a next badge.
    expect(feedbackBlocks(view.root)).toHaveLength(0);
    expect(unlockedBadges(view.root)).toHaveLength(0);
    // Every other settlement write still succeeds through other keys.
    expect(saveButtons(view.root)).toHaveLength(1);
    expect(challengeActions(view.root)).toHaveLength(1);
    expect(history(view)).toHaveLength(1);
    expect(store.getItem('playground:v1:tetris.best.normal')).toBe('500');
    store.failReads = false;
    const progress = achievementProgress(view);
    expect(progress.plays.tetris).toBe(4);
    expect(progress.plays.snake).toBe(2);
    expect(progress.dailyDays).toBe(1);
  });

  it('keeps feedback in flow on a full-width row at 320px', () => {
    expect(TETRIS_CSS).toMatch(
      /\.tetris-overlay-actions\s*\{[^}]*display:\s*grid[^}]*gap:\s*10px/s,
    );
    expect(TETRIS_CSS).toMatch(
      /\.tetris-overlay-actions \.achievement-settlement\s*\{[^}]*grid-column:\s*1 \/ -1[^}]*min-width:\s*0[^}]*max-width:\s*100%/s,
    );
    expect(TETRIS_CSS).toMatch(
      /\.tetris-overlay-card \.tetris-overlay-actions \.button\s*\{[^}]*width:\s*100%/s,
    );
    expect(TETRIS_CSS).not.toMatch(
      /\.achievement-settlement\s*\{[^}]*position:\s*(?:absolute|fixed)/s,
    );
  });

  const GAMEOVER_OVERLAY =
    '.tetris-game[data-status="gameover"] .tetris-overlay:not([hidden])';
  const GAMEOVER_CARD =
    '.tetris-game[data-status="gameover"] .tetris-overlay-card';
  const GAMEOVER_STAGE =
    '.tetris-game[data-status="gameover"] .tetris-stage';
  const LIVE_OVERLAY = '.tetris-overlay';
  const LIVE_STAGE = '.tetris-stage';

  /**
   * Every settlement viewport from the issue: the 320px phone, the 561-860px
   * and short-window ranges, landscape phones, and the roomy edge viewports
   * (1024x768, 861x800) that the old max-width: 860px / max-height: 720px
   * query missed. The boundary cases isolate width-only, height-only and
   * just-past conditions so no fixed breakpoint can pass by coincidence.
   */
  const TERMINAL_VIEWPORTS = [
    { label: '320x640', width: 320, height: 640 },
    { label: '768x640', width: 768, height: 640 },
    { label: '667x375', width: 667, height: 375 },
    { label: '844x390', width: 844, height: 390 },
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

  it.each(TERMINAL_VIEWPORTS)(
    'keeps the game-over overlay in the viewport-level scrollable layer at $label',
    ({ width, height }) => {
      const viewport: CssViewport = { width, height };

      const overlay = tetrisDeclarationsAt(GAMEOVER_OVERLAY, viewport);
      expect(overlay.get('position')).toBe('fixed');
      expect(overlay.get('inset')).toBe('0');
      expect(overlay.get('z-index')).toBe('40');
      expect(overlay.get('display')).toBe('flex');
      expect(overlay.get('flex-direction')).toBe('column');
      expect(overlay.get('align-items')).toBe('center');
      expect(overlay.get('justify-content')).toBe('flex-start');
      expect(overlay.get('padding')).toBe('12px');
      expect(overlay.get('overflow-x')).toBe('hidden');
      expect(overlay.get('overflow-y')).toBe('auto');
      expect(overlay.get('overscroll-behavior')).toBe('contain');

      // Short cards centre; a taller card starts at the top and scrolls.
      expect(
        tetrisDeclarationsAt(GAMEOVER_CARD, viewport).get('margin-block'),
      ).toBe('auto');

      // `isolation: isolate` already forms a stacking context, so the stage
      // itself must outrank the sticky header's actual z-index from app.css
      // for the fixed overlay to paint above it.
      expect(
        SITE_HEADER_Z_INDEXES.length,
        'src/styles/app.css 应定义 .site-header 的 z-index',
      ).toBeGreaterThan(0);
      const stageZIndex = Number(
        tetrisDeclarationsAt(GAMEOVER_STAGE, viewport).get('z-index'),
      );
      expect(stageZIndex).toBe(30);
      expect(stageZIndex).toBeGreaterThan(Math.max(...SITE_HEADER_Z_INDEXES));

      // READY / playing / paused keep the in-stage, absolutely positioned
      // overlay and the plain stage stacking.
      const liveOverlay = tetrisDeclarationsAt(LIVE_OVERLAY, viewport);
      expect(liveOverlay.get('position')).toBe('absolute');
      expect(liveOverlay.get('inset')).toBe('0');
      expect(liveOverlay.get('z-index')).toBe('3');
      expect(liveOverlay.get('display')).toBe('grid');
      expect(liveOverlay.get('place-items')).toBe('center');
      expect(
        tetrisDeclarationsAt(LIVE_STAGE, viewport).get('z-index'),
      ).toBeUndefined();
    },
  );

  it('keeps a finished but hidden overlay hidden', () => {
    // The terminal rule sets `display: flex` with higher specificity than
    // `.tetris-overlay[hidden]`, so it only applies while the overlay is
    // visible. Otherwise a finished-but-hidden overlay would beat the base
    // `[hidden] { display: none; }` contract and still paint.
    const ruleSelectors = TETRIS_CSS_RULES.flatMap((rule) => rule.selectors);
    // Every rule that targets the game-over overlay itself must be guarded by
    // `:not([hidden])`; otherwise a hidden overlay could still be displayed.
    // Match the element itself, so `[hidden]`, `:not(...)` and plain selectors
    // are all checked while child selectors (`.tetris-overlay-card`) are not.
    const gameoverOverlaySelectors = ruleSelectors.filter((selector) =>
      /^\.tetris-game\[data-status="gameover"\] \.tetris-overlay(?=$|:|\[)/.test(
        selector,
      ),
    );
    expect(gameoverOverlaySelectors.length).toBeGreaterThan(0);
    for (const selector of gameoverOverlaySelectors) {
      expect(selector).toBe(
        '.tetris-game[data-status="gameover"] .tetris-overlay:not([hidden])',
      );
    }
    // No ready / running / paused / loading rule may reposition the overlay or
    // stage; those states must keep the base in-stage layout.
    const stateOverlayPattern =
      /^\.tetris-game\[data-status="(?:loading|ready|running|paused)"\] \.tetris-(?:overlay|stage)(?=$|:|\[)/;
    const guardedProperties = [
      'position',
      'inset',
      'top',
      'right',
      'bottom',
      'left',
      'z-index',
      'display',
    ];
    for (const rule of TETRIS_CSS_RULES) {
      if (!rule.selectors.some((selector) => stateOverlayPattern.test(selector))) {
        continue;
      }
      const declarations = cssBodyDeclarations(rule.body);
      for (const property of guardedProperties) {
        expect(
          declarations.has(property),
          `${rule.selectors.join(', ')} 不应覆盖 ${property}`,
        ).toBe(false);
      }
    }
    expect(
      tetrisDeclarationsAt('.tetris-overlay[hidden]', {
        width: 1024,
        height: 768,
      }).get('display'),
    ).toBe('none');
  });

  it('keeps the other 560px phone rules at the narrow breakpoint only', () => {
    const phone: CssViewport = { width: 320, height: 640 };
    const narrowBoundary: CssViewport = { width: 560, height: 640 };
    const wideBoundary: CssViewport = { width: 561, height: 640 };
    const wide: CssViewport = { width: 768, height: 640 };
    const landscape: CssViewport = { width: 667, height: 375 };
    const expectations: ReadonlyArray<
      readonly [
        selector: string,
        property: string,
        narrow: string,
        regular: string,
      ]
    > = [
      ['.tetris-hud', 'display', 'grid', 'flex'],
      ['.tetris-overlay-card', 'padding', '20px 16px', '26px 22px'],
      ['.tetris-overlay-card h2', 'font-size', '1.3rem', '1.5rem'],
      [
        '.tetris-touch-grid',
        'grid-template-columns',
        'repeat(3, 52px)',
        'repeat(3, 56px)',
      ],
      [
        '.tetris-panel',
        'grid-template-columns',
        '1fr',
        'repeat(2, minmax(0, 1fr))',
      ],
    ];
    for (const [selector, property, narrow, regular] of expectations) {
      const label = `${selector} ${property}`;
      expect(tetrisDeclarationsAt(selector, phone).get(property), label).toBe(
        narrow,
      );
      expect(
        tetrisDeclarationsAt(selector, narrowBoundary).get(property),
        label,
      ).toBe(narrow);
      expect(
        tetrisDeclarationsAt(selector, wideBoundary).get(property),
        label,
      ).toBe(regular);
      expect(tetrisDeclarationsAt(selector, wide).get(property), label).toBe(
        regular,
      );
      expect(
        tetrisDeclarationsAt(selector, landscape).get(property),
        label,
      ).toBe(regular);
    }
  });
});

describe('tetris canvas 2d runtime wiring', () => {
  it('forwards runtime update, resize, input and ready callbacks to the scene', async () => {
    const view = await mountView(READY_HASH);
    const scene = sceneState.scene!;
    const config = sceneState.config!;
    const runtime = sceneState.runtime!;

    expect(scene.attach).toHaveBeenCalledWith(runtime);
    expect(scene.attach).toHaveBeenCalledTimes(1);
    expect(config.parent).toBe(
      view.root.querySelector('[data-testid="tetris-board"]'),
    );
    expect(config.maxDelta).toBe(250);
    expect(config.ariaLabel).toBe('俄罗斯方块棋盘');
    expect(view.root.querySelector('canvas')).toBe(runtime.canvas);
    expect(scene.notifyReady).toHaveBeenCalledTimes(1);

    scene.update.mockClear();
    scene.resize.mockClear();
    scene.keyDown.mockClear();
    scene.keyUp.mockClear();
    scene.pointerDown.mockClear();
    scene.pointerMove.mockClear();
    scene.pointerUp.mockClear();
    scene.pointerLeave.mockClear();

    const keyDown = new KeyboardEvent('keydown', { code: 'ArrowLeft', key: 'ArrowLeft' });
    const keyUp = new KeyboardEvent('keyup', { code: 'ArrowLeft', key: 'ArrowLeft' });
    const pointer = new PointerEvent('pointerdown');
    const point = { x: 12, y: 34 };

    config.onUpdate?.(120, 16);
    expect(scene.update).toHaveBeenCalledWith(120, 16);

    config.onResize?.({ width: 300, height: 600 });
    expect(scene.resize).toHaveBeenCalledWith({ width: 300, height: 600 });

    config.onKeyDown?.(keyDown);
    expect(scene.keyDown).toHaveBeenCalledWith(keyDown);

    config.onKeyUp?.(keyUp);
    expect(scene.keyUp).toHaveBeenCalledWith(keyUp);

    config.onPointerDown?.(point, pointer);
    expect(scene.pointerDown).toHaveBeenCalledWith(point);

    config.onPointerMove?.(point, pointer);
    expect(scene.pointerMove).toHaveBeenCalledWith(point, pointer);

    config.onPointerUp?.(point, pointer);
    expect(scene.pointerUp).toHaveBeenCalledWith(point);

    config.onPointerLeave?.(point, pointer);
    expect(scene.pointerLeave).toHaveBeenCalledWith(point);
  });

  it('waits for the scene ready handshake and cleans up when it times out', async () => {
    const originalSetTimeout = window.setTimeout.bind(window);
    let readyTimeout: (() => void) | null = null;
    vi.spyOn(window, 'setTimeout').mockImplementation(((
      handler: TimerHandler,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (delay === 12_000 && typeof handler === 'function') {
        readyTimeout = handler as () => void;
        return 1;
      }
      return originalSetTimeout(handler, delay, ...args);
    }) as typeof window.setTimeout);

    sceneState.autoReady = false;
    window.location.hash = READY_HASH;
    const root = document.createElement('div');
    document.body.append(root);
    const promise = mountTetris(
      root,
      createServices(new MemoryStore()),
      new AbortController().signal,
    );

    await vi.waitFor(() => expect(sceneState.config).not.toBeNull());
    const fireReadyTimeout = readyTimeout as (() => void) | null;
    expect(fireReadyTimeout).not.toBeNull();
    fireReadyTimeout?.();

    await expect(promise).rejects.toThrow('did not become ready in time');
    expect(sceneState.scene?.destroy).toHaveBeenCalledTimes(1);
    expect(sceneState.runtime?.destroy).toHaveBeenCalledTimes(1);
    expect(root.querySelector('canvas')).toBeNull();
    root.remove();
  });

  it('rejects a mount aborted while waiting for ready and destroys both pieces', async () => {
    sceneState.autoReady = false;
    const controller = new AbortController();
    window.location.hash = READY_HASH;
    const root = document.createElement('div');
    document.body.append(root);
    const promise = mountTetris(root, createServices(new MemoryStore()), controller.signal);

    await vi.waitFor(() => expect(sceneState.config).not.toBeNull());
    controller.abort();

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(sceneState.scene?.destroy).toHaveBeenCalledTimes(1);
    expect(sceneState.runtime?.destroy).toHaveBeenCalledTimes(1);
    expect(root.querySelector('canvas')).toBeNull();
    root.remove();
  });

  it('pauses the engine and runtime while hidden and resumes when visible', async () => {
    const view = await mountView(READY_HASH);
    const game = view.root.querySelector<HTMLElement>('[data-testid="tetris-game"]')!;
    view.root
      .querySelector<HTMLButtonElement>('[data-testid="overlay"] [data-action="primary"]')!
      .click();
    expect(game.dataset.status).toBe('running');

    const runtime = sceneState.runtime!;
    runtime.pause.mockClear();
    runtime.resume.mockClear();

    setHidden(true);
    expect(game.dataset.status).toBe('paused');
    expect(announcerOf(view.root).textContent).toBe('');
    expect(runtime.pause).toHaveBeenCalledTimes(1);

    setHidden(false);
    expect(runtime.resume).toHaveBeenCalledTimes(1);
    // Visibility pause leaves the engine paused until the player resumes.
    expect(game.dataset.status).toBe('paused');
    expect(announcerOf(view.root).textContent).toBe('游戏已暂停');
  });

  it('keeps a non-running game unchanged across visibility changes', async () => {
    const view = await mountView(READY_HASH);
    const game = view.root.querySelector<HTMLElement>('[data-testid="tetris-game"]')!;
    const runtime = sceneState.runtime!;
    runtime.pause.mockClear();
    runtime.resume.mockClear();

    setHidden(true);
    expect(game.dataset.status).toBe('ready');
    expect(runtime.pause).toHaveBeenCalledTimes(1);

    setHidden(false);
    expect(runtime.resume).toHaveBeenCalledTimes(1);
    expect(game.dataset.status).toBe('ready');
    expect(announcerOf(view.root).textContent).toBe('');
  });

  it('pauses a running game when the window loses focus', async () => {
    const view = await mountView(READY_HASH);
    const game = view.root.querySelector<HTMLElement>('[data-testid="tetris-game"]')!;
    view.root
      .querySelector<HTMLButtonElement>('[data-testid="overlay"] [data-action="primary"]')!
      .click();
    expect(game.dataset.status).toBe('running');

    window.dispatchEvent(new Event('blur'));

    expect(game.dataset.status).toBe('paused');
    expect(view.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden).toBe(false);
    expect(textOf(view.root, 'status')).toBe('已暂停');
  });

  it('removes listeners, clears timers and destroys the scene and runtime once', async () => {
    const windowAdd = vi.spyOn(window, 'addEventListener');
    const windowRemove = vi.spyOn(window, 'removeEventListener');
    const documentAdd = vi.spyOn(document, 'addEventListener');
    const documentRemove = vi.spyOn(document, 'removeEventListener');
    const blurBaseline = listenerCount(windowAdd, windowRemove, 'blur');
    const visibilityBaseline = listenerCount(
      documentAdd,
      documentRemove,
      'visibilitychange',
    );

    const view = await mountView(READY_HASH);
    const clearSpy = vi.spyOn(window, 'clearTimeout');

    expect(listenerCount(windowAdd, windowRemove, 'blur') - blurBaseline).toBe(1);
    expect(
      listenerCount(documentAdd, documentRemove, 'visibilitychange') - visibilityBaseline,
    ).toBe(1);
    expect(view.root.querySelector('canvas')).not.toBeNull();

    view.handle.destroy();

    expect(listenerCount(windowAdd, windowRemove, 'blur')).toBe(blurBaseline);
    expect(listenerCount(documentAdd, documentRemove, 'visibilitychange')).toBe(
      visibilityBaseline,
    );
    expect(clearSpy).toHaveBeenCalled();
    expect(sceneState.scene?.destroy).toHaveBeenCalledTimes(1);
    expect(sceneState.runtime?.destroy).toHaveBeenCalledTimes(1);
    expect(view.root.querySelector('canvas')).toBeNull();
    expect(
      (window as unknown as { __playground?: unknown }).__playground,
    ).toBeUndefined();

    // A second destroy must not double-clean or touch already-removed resources.
    view.handle.destroy();
    expect(sceneState.scene?.destroy).toHaveBeenCalledTimes(1);
    expect(sceneState.runtime?.destroy).toHaveBeenCalledTimes(1);
  });
});

describe('tetris difficulty selector', () => {
  const DIFFICULTY_KEY = 'playground:v1:tetris.difficulty';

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
      `[data-testid="difficulty-selector"] button[data-difficulty="${tier}"]`,
    );
    if (!button) {
      throw new Error(`Expected the ${tier} difficulty button`);
    }
    return button;
  }

  function pressedTiers(root: HTMLElement): string[] {
    return difficultyButtons(root)
      .filter((button) => button.getAttribute('aria-pressed') === 'true')
      .map((button) => button.dataset.difficulty ?? '');
  }

  function closeMounted(): void {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
  }

  function bottomGapBoard(): string {
    const empty = '.'.repeat(WIDTH);
    const bottom = `${'I'.repeat(WIDTH - 2)}..`;
    return [...Array.from({ length: HEIGHT - 1 }, () => empty), bottom].join('/');
  }

  function currentEngine(): TetrisEngine {
    return sceneState.engine as TetrisEngine;
  }

  it('renders the selector root with three labelled native buttons and one pressed tier', async () => {
    const view = await mountView(READY_HASH);

    const selector = view.root.querySelector<HTMLElement>(
      '[data-testid="difficulty-selector"]',
    );
    expect(selector).not.toBeNull();
    expect(selector?.getAttribute('role')).toBe('group');
    const buttons = difficultyButtons(view.root);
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
    expect(pressedTiers(view.root)).toEqual(['normal']);
    expect(currentEngine().state.gravityMs).toBe(800);
    expect(textOf(view.root, 'speed')).toBe('1.00×');
  });

  it('activates the selector with Enter and Space key presses', async () => {
    const view = await mountView(READY_HASH);

    const hard = difficultyButton(view.root, 'hard');
    hard.focus();
    expect(document.activeElement).toBe(hard);
    const enter = pressNativeButton(hard, 'Enter');
    // Native button activation stays unprevented; the view does not swallow it.
    expect(enter.defaultPrevented).toBe(false);
    expect(pressedTiers(view.root)).toEqual(['hard']);
    expect(view.store.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(currentEngine().state.gravityMs).toBe(550);
    expect(textOf(view.root, 'speed')).toBe('1.00×');
    // Ready-state focus returns to the primary action so Space/Enter keep working.
    expect(document.activeElement).toBe(
      view.root.querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      ),
    );

    const easy = difficultyButton(view.root, 'easy');
    easy.focus();
    const space = pressNativeButton(easy, 'Space');
    expect(space.defaultPrevented).toBe(false);
    expect(pressedTiers(view.root)).toEqual(['easy']);
    expect(view.store.getItem(DIFFICULTY_KEY)).toBe('easy');
    expect(currentEngine().state.gravityMs).toBe(1100);
    expect(textOf(view.root, 'speed')).toBe('1.00×');
  });

  it('reads a stored tier on mount and falls back to normal for invalid or missing values', async () => {
    const stored = new MemoryStore();
    stored.setItem(DIFFICULTY_KEY, 'hard');
    const hard = await mountView(READY_HASH, stored);
    expect(pressedTiers(hard.root)).toEqual(['hard']);
    expect(currentEngine().state.gravityMs).toBe(550);

    closeMounted();
    const invalid = new MemoryStore();
    invalid.setItem(DIFFICULTY_KEY, 'insane');
    const fallback = await mountView(READY_HASH, invalid);
    expect(pressedTiers(fallback.root)).toEqual(['normal']);
    expect(currentEngine().state.gravityMs).toBe(800);
    // Reading an invalid stored value must not rewrite it.
    expect(invalid.getItem(DIFFICULTY_KEY)).toBe('insane');

    closeMounted();
    const missing = await mountView(READY_HASH, new MemoryStore());
    expect(pressedTiers(missing.root)).toEqual(['normal']);
    expect(currentEngine().state.gravityMs).toBe(800);
  });

  it('persists a clicked tier, resets a started round and keeps the choice after remount', async () => {
    const hash = `${READY_HASH}&piece=O&board=${bottomGapBoard()}`;
    const view = await mountView(hash);
    // Start the round and clear a line so the score is observable.
    view.root
      .querySelector<HTMLButtonElement>('[data-testid="overlay"] [data-action="primary"]')!
      .click();
    for (let step = 0; step < 4; step += 1) {
      sceneState.callbacks?.onAction('right');
    }
    sceneState.callbacks?.onAction('hardDrop');
    expect(textOf(view.root, 'score')).toBe('100');

    difficultyButton(view.root, 'hard').click();

    expect(view.store.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(pressedTiers(view.root)).toEqual(['hard']);
    expect(textOf(view.root, 'score')).toBe('0');
    expect(textOf(view.root, 'lines')).toBe('0');
    expect(textOf(view.root, 'status')).toBe('待开始');
    expect(currentEngine().state.score).toBe(0);
    expect(currentEngine().state.status).toBe('ready');
    expect(currentEngine().state.gravityMs).toBe(550);
    expect(textOf(view.root, 'speed')).toBe('1.00×');
    // The debug starting board is restored verbatim: only the eight pre-filled
    // cells remain, with the played piece and cleared line gone.
    expect(
      currentEngine().state.board.flat().filter((cell) => cell !== null),
    ).toHaveLength(WIDTH - 2);

    // Scene-driven actions after the switch must reach the replacement engine.
    sceneState.callbacks?.onAction('hardDrop');
    expect(currentEngine().state.status).toBe('running');
    sceneState.callbacks?.onAction('hardDrop');
    expect(
      currentEngine().state.board.flat().filter((cell) => cell !== null).length,
    ).toBeGreaterThan(WIDTH - 2);

    closeMounted();
    const remounted = await mountView(READY_HASH, view.store);
    expect(pressedTiers(remounted.root)).toEqual(['hard']);
    expect(currentEngine().state.gravityMs).toBe(550);
  });

  it('switches tier from the ready screen without starting the run', async () => {
    const view = await mountView(READY_HASH);
    expect(pressedTiers(view.root)).toEqual(['normal']);

    const hard = difficultyButton(view.root, 'hard');
    hard.focus();
    hard.click();

    expect(view.store.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(pressedTiers(view.root)).toEqual(['hard']);
    expect(textOf(view.root, 'status')).toBe('待开始');
    expect(currentEngine().state.status).toBe('ready');
    expect(currentEngine().state.gravityMs).toBe(550);
    expect(textOf(view.root, 'speed')).toBe('1.00×');
    expect(currentEngine().state.score).toBe(0);
    expect(currentEngine().state.board.flat().filter((cell) => cell !== null)).toHaveLength(0);
    expect(document.activeElement).not.toBe(hard);
  });

  it('keeps the running round and storage untouched when the current tier is clicked again', async () => {
    const view = await mountView(READY_HASH);
    view.root
      .querySelector<HTMLButtonElement>('[data-testid="overlay"] [data-action="primary"]')!
      .click();
    expect(textOf(view.root, 'status')).toBe('进行中');
    const engineBefore = currentEngine();
    expect(view.store.getItem(DIFFICULTY_KEY)).toBeNull();

    difficultyButton(view.root, 'normal').click();

    expect(currentEngine()).toBe(engineBefore);
    expect(pressedTiers(view.root)).toEqual(['normal']);
    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(textOf(view.root, 'speed')).toBe('1.00×');
    expect(view.store.getItem(DIFFICULTY_KEY)).toBeNull();
  });

  it('prefers start.config.difficulty, persists an explicit in-round switch and keeps it on restart', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'hard' },
    };
    const view = await mountView(READY_HASH, store, start);

    // The start tier wins over local memory and entering the round leaves the
    // saved preference untouched.
    expect(pressedTiers(view.root)).toEqual(['hard']);
    expect(currentEngine().state.gravityMs).toBe(550);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');

    // An explicit selector click always writes the local preference, including
    // inside a challenge round, and restarts at the new tier.
    difficultyButton(view.root, 'normal').click();
    expect(pressedTiers(view.root)).toEqual(['normal']);
    expect(currentEngine().state.gravityMs).toBe(800);
    expect(textOf(view.root, 'speed')).toBe('1.00×');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');

    view.root
      .querySelector<HTMLButtonElement>('[data-testid="restart-button"]')!
      .click();
    expect(pressedTiers(view.root)).toEqual(['normal']);
    expect(currentEngine().state.gravityMs).toBe(800);
    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');
  });

  it('does not write or overwrite the local preference when a start round is entered or finished', async () => {
    const challengeStore = new MemoryStore();
    challengeStore.setItem(DIFFICULTY_KEY, 'easy');
    const challenge = await mountView(fullBoardHash(), challengeStore, {
      seed: 7_777_001,
      config: { difficulty: 'hard' },
    });
    expect(pressedTiers(challenge.root)).toEqual(['hard']);
    expect(decodeSettlementAction(challenge.root).config).toEqual({
      difficulty: 'hard',
    });
    expect(challengeStore.getItem(DIFFICULTY_KEY)).toBe('easy');

    closeMounted();
    const dailyStore = new MemoryStore();
    const daily = await mountView(fullBoardHash(), dailyStore, dailyStart());
    expect(pressedTiers(daily.root)).toEqual(['normal']);
    expect(decodeSettlementAction(daily.root).config).toEqual({
      difficulty: 'normal',
    });
    expect(dailyStore.getItem(DIFFICULTY_KEY)).toBeNull();
  });

  it('encodes the current tier in the settlement challenge link', async () => {
    const start: GameStart = {
      seed: 7,
      config: { difficulty: 'hard' },
    };
    const challenge = await mountView(`${fullBoardHash()}&seed=7`, new MemoryStore(), start);
    expect(decodeSettlementAction(challenge.root).config).toEqual({
      difficulty: 'hard',
    });

    difficultyButton(challenge.root, 'easy').click();
    expect(decodeSettlementAction(challenge.root).config).toEqual({
      difficulty: 'easy',
    });

    closeMounted();
    const ordinary = await mountView(fullBoardHash());
    expect(decodeSettlementAction(ordinary.root).config).toEqual({
      difficulty: 'normal',
    });
    difficultyButton(ordinary.root, 'easy').click();
    expect(decodeSettlementAction(ordinary.root).config).toEqual({
      difficulty: 'easy',
    });
  });

  it('keeps three shrinkable buttons with 44px touch targets at 320px', () => {
    expect(TETRIS_CSS).toMatch(
      /\.tetris-difficulty\s*\{[^}]*min-width:\s*0/,
    );
    expect(TETRIS_CSS).toMatch(
      /\.tetris-difficulty-selector\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)[^}]*min-width:\s*0/,
    );
    expect(TETRIS_CSS).toMatch(
      /\.tetris-difficulty-button\s*\{[^}]*min-width:\s*0[^}]*min-height:\s*44px/,
    );
  });
});

describe('tetris per-difficulty best score', () => {
  type Tier = 'easy' | 'normal' | 'hard';
  const TIERS: readonly Tier[] = ['easy', 'normal', 'hard'];
  const DIFFICULTY_KEY = 'playground:v1:tetris.difficulty';
  const BEST_KEYS: Readonly<Record<Tier, string>> = {
    easy: 'playground:v1:tetris.best.easy',
    normal: 'playground:v1:tetris.best.normal',
    hard: 'playground:v1:tetris.best.hard',
  };

  function bottomGapBoard(): string {
    const empty = '.'.repeat(WIDTH);
    const bottom = `${'I'.repeat(WIDTH - 2)}..`;
    return [...Array.from({ length: HEIGHT - 1 }, () => empty), bottom].join('/');
  }

  /** Debug URL with an O piece that clears the bottom line for 100 points. */
  const SCORE_HASH = `${READY_HASH}&piece=O&board=${bottomGapBoard()}`;

  function difficultyButton(root: HTMLElement, tier: Tier): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>(
      `[data-testid="difficulty-selector"] button[data-difficulty="${tier}"]`,
    );
    if (!button) {
      throw new Error(`Expected the ${tier} difficulty button`);
    }
    return button;
  }

  function pressedTier(root: HTMLElement): string {
    return (
      root.querySelector<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] [aria-pressed="true"]',
      )?.dataset.difficulty ?? ''
    );
  }

  function currentEngine(): TetrisEngine {
    return sceneState.engine as TetrisEngine;
  }

  function closeMounted(): void {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
  }

  /** Start the score-hash round, move the O piece into the gap and drop it. */
  function clearOneLine(view: MountedView): void {
    view.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!
      .click();
    for (let step = 0; step < 4; step += 1) {
      sceneState.callbacks?.onAction('right');
    }
    sceneState.callbacks?.onAction('hardDrop');
  }

  it('renders the 最高分 HUD item beside the other three stats', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_KEYS.easy, '12');
    store.setItem(BEST_KEYS.normal, '345');
    store.setItem(BEST_KEYS.hard, '6789');
    const view = await mountView(READY_HASH, store);

    const stats = [...view.root.querySelectorAll<HTMLElement>('.tetris-hud .tetris-stat')];
    expect(stats).toHaveLength(4);
    expect(
      stats.map((stat) => stat.querySelector('dt')?.textContent?.trim()),
    ).toEqual(['得分', '最高分', '等级', '消行']);
    const best = view.root.querySelector<HTMLElement>(
      '.tetris-hud .tetris-stat [data-testid="best"]',
    );
    expect(best).not.toBeNull();
    expect(best?.textContent?.trim()).toBe('12');
    expect(best?.textContent?.trim()).toMatch(/^\d+$/);

    closeMounted();
    const fresh = await mountView(READY_HASH);
    expect(textOf(fresh.root, 'best')).toBe('0');
    expect(textOf(fresh.root, 'best')).toMatch(/^\d+$/);
  });

  it('reads each tier record separately on mount', async () => {
    const expected: Record<Tier, string> = {
      easy: '11',
      normal: '22',
      hard: '33',
    };
    for (const tier of TIERS) {
      const store = new MemoryStore();
      store.setItem(DIFFICULTY_KEY, tier);
      store.setItem(BEST_KEYS.easy, expected.easy);
      store.setItem(BEST_KEYS.normal, expected.normal);
      store.setItem(BEST_KEYS.hard, expected.hard);
      const view = await mountView(READY_HASH, store);
      expect(pressedTier(view.root)).toBe(tier);
      expect(textOf(view.root, 'best')).toBe(expected[tier]);
      closeMounted();
    }
  });

  it('writes each tier record independently when that tier sets a new score', async () => {
    for (const tier of TIERS) {
      const store = new MemoryStore();
      store.setItem(DIFFICULTY_KEY, tier);
      const view = await mountView(SCORE_HASH, store);
      expect(textOf(view.root, 'best')).toBe('0');

      clearOneLine(view);
      await flushBestScoreWrites();

      expect(textOf(view.root, 'status')).toBe('进行中');
      expect(textOf(view.root, 'score')).toBe('100');
      expect(textOf(view.root, 'best')).toBe('100');
      expect(textOf(view.root, 'best')).toMatch(/^\d+$/);
      expect(store.getItem(BEST_KEYS[tier])).toBe('100');
      for (const other of TIERS) {
        if (other === tier) continue;
        expect(store.getItem(BEST_KEYS[other]), `${tier} 不应写入 ${other}`).toBeNull();
      }
      expect(store.getItem(DIFFICULTY_KEY)).toBe(tier);
      closeMounted();
    }
  });

  it('shows the new tier record after an explicit switch inside a challenge round', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_KEYS.easy, '11');
    store.setItem(BEST_KEYS.normal, '22');
    store.setItem(BEST_KEYS.hard, '33');
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'hard' },
    };
    const view = await mountView(SCORE_HASH, store, start);
    expect(textOf(view.root, 'best')).toBe('33');

    view.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!
      .click();
    expect(textOf(view.root, 'status')).toBe('进行中');

    difficultyButton(view.root, 'normal').click();
    expect(textOf(view.root, 'status')).toBe('待开始');
    expect(textOf(view.root, 'best')).toBe('22');
    expect(textOf(view.root, 'score')).toBe('0');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');
    expect(store.getItem(BEST_KEYS.easy)).toBe('11');
    expect(store.getItem(BEST_KEYS.hard)).toBe('33');
  });

  it('switches the displayed record immediately when the tier changes and restarts', async () => {
    const store = new MemoryStore();
    store.setItem(BEST_KEYS.easy, '11');
    store.setItem(BEST_KEYS.normal, '22');
    store.setItem(BEST_KEYS.hard, '33');
    const view = await mountView(SCORE_HASH, store);
    expect(pressedTier(view.root)).toBe('normal');
    expect(textOf(view.root, 'best')).toBe('22');

    // Start the round so the switch has something to reset.
    view.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!
      .click();
    expect(textOf(view.root, 'status')).toBe('进行中');

    difficultyButton(view.root, 'hard').click();
    expect(pressedTier(view.root)).toBe('hard');
    expect(textOf(view.root, 'best')).toBe('33');
    expect(textOf(view.root, 'score')).toBe('0');
    expect(textOf(view.root, 'status')).toBe('待开始');
    expect(currentEngine().state.gravityMs).toBe(550);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');

    difficultyButton(view.root, 'easy').click();
    expect(pressedTier(view.root)).toBe('easy');
    expect(textOf(view.root, 'best')).toBe('11');
    expect(textOf(view.root, 'score')).toBe('0');
    expect(textOf(view.root, 'status')).toBe('待开始');
    expect(currentEngine().state.gravityMs).toBe(1100);
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');

    // Switching between unrecorded tiers shows zero, not another tier's record.
    closeMounted();
    const empty = await mountView(READY_HASH, new MemoryStore());
    expect(textOf(empty.root, 'best')).toBe('0');
    difficultyButton(empty.root, 'hard').click();
    expect(textOf(empty.root, 'best')).toBe('0');
    difficultyButton(empty.root, 'easy').click();
    expect(textOf(empty.root, 'best')).toBe('0');
  });

  it('writes a strictly higher running score to the current tier key immediately and keeps it across restart and remount', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.easy, '7');
    store.setItem(BEST_KEYS.normal, '50');
    store.setItem(BEST_KEYS.hard, '9');
    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('50');

    clearOneLine(view);
    await flushBestScoreWrites();

    // The round is still running; the new record is already shown and stored.
    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(textOf(view.root, 'score')).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(store.getItem(BEST_KEYS.easy)).toBe('7');
    expect(store.getItem(BEST_KEYS.hard)).toBe('9');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');

    // Restarting clears the round but keeps the record and its display.
    view.root
      .querySelector<HTMLButtonElement>('[data-testid="restart-button"]')!
      .click();
    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(textOf(view.root, 'score')).toBe('0');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');

    // A fresh mount (page refresh) reads the same tier record back.
    closeMounted();
    const refreshed = await mountView(READY_HASH, store);
    expect(pressedTier(refreshed.root)).toBe('normal');
    expect(textOf(refreshed.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(store.getItem(BEST_KEYS.easy)).toBe('7');
    expect(store.getItem(BEST_KEYS.hard)).toBe('9');
  });

  it('keeps the HUD at the new record and writes once when storage rejects writes', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const originalSetItem = store.setItem.bind(store);
    let bestWriteAttempts = 0;
    const setItem = vi
      .spyOn(store, 'setItem')
      .mockImplementation((key, value) => {
        if (key === BEST_KEYS.normal) {
          bestWriteAttempts += 1;
          throw new Error('quota');
        }
        originalSetItem(key, value);
      });

    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('50');

    clearOneLine(view);
    await flushBestScoreWrites();

    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(textOf(view.root, 'score')).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBe('50');
    expect(bestWriteAttempts).toBe(1);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'unsupported',
      degradedAttempts: 1,
    });

    // Later syncs at the same score must not retry the rejected write.
    sceneState.callbacks?.onStep('idle');
    sceneState.callbacks?.onStep('idle');
    await flushBestScoreWrites();
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBe('50');
    expect(bestWriteAttempts).toBe(1);

    setItem.mockRestore();
  });

  it('keeps the HUD at a stored record raised by another tab mid-run', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('50');

    // Simulate another tab raising this tier's stored record while playing.
    store.setItem(BEST_KEYS.normal, '500');

    clearOneLine(view);
    await flushBestScoreWrites();

    expect(textOf(view.root, 'score')).toBe('100');
    expect(textOf(view.root, 'best')).toBe('500');
    expect(store.getItem(BEST_KEYS.normal)).toBe('500');
  });

  function settleAtScore(score: number): void {
    const engine = currentEngine();
    const base = engine.state;
    Object.defineProperty(engine, 'state', {
      configurable: true,
      get: () => ({
        ...base,
        status: 'gameover' as const,
        score,
        lines: 1,
        level: 1,
      }),
    });
    sceneState.callbacks?.onStep('idle');
  }

  /**
   * Force the current engine (including one created by a tier switch) to
   * settle at `score`, then sync once.
   */
  function settleCurrentEngineAtScore(score: number): void {
    const base = currentEngine().state;
    const spy = vi
      .spyOn(TetrisEngine.prototype, 'state', 'get')
      .mockImplementation(() => ({
        ...base,
        status: 'gameover' as const,
        score,
        lines: 1,
        level: 1,
      }));
    try {
      sceneState.callbacks?.onStep('idle');
    } finally {
      spy.mockRestore();
    }
  }

  /** Drive a running round to a chosen score and sync once. */
  function syncAtRunningScore(score: number): void {
    const engine = currentEngine();
    const base = engine.state;
    Object.defineProperty(engine, 'state', {
      configurable: true,
      get: () => ({
        ...base,
        status: 'running' as const,
        score,
      }),
    });
    sceneState.callbacks?.onStep('idle');
  }

  it('drops a new-record settlement when another tab raises the stored record after this run wrote its own best', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    store.setItem(BEST_KEYS.easy, '7');
    store.setItem(BEST_KEYS.hard, '9');
    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('50');

    clearOneLine(view);
    await flushBestScoreWrites();
    expect(textOf(view.root, 'score')).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');

    // Another tab raises this tier's record after this run already wrote 100.
    store.setItem(BEST_KEYS.normal, '500');
    const setItem = vi.spyOn(store, 'setItem');
    sceneState.callbacks?.onStep('idle');

    expect(textOf(view.root, 'best')).toBe('500');
    expect(store.getItem(BEST_KEYS.normal)).toBe('500');
    expect(setItem).not.toHaveBeenCalledWith(BEST_KEYS.normal, expect.anything());

    settleAtScore(100);
    expect(textOf(view.root, 'overlay-title')).toBe('堆到顶了');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 500 分 · 等级 1 · 消行 1',
    );
    expect(setItem).not.toHaveBeenCalledWith(BEST_KEYS.normal, expect.anything());
    expect(store.getItem(BEST_KEYS.normal)).toBe('500');
    expect(store.getItem(BEST_KEYS.easy)).toBe('7');
    expect(store.getItem(BEST_KEYS.hard)).toBe('9');
  });

  it('follows a higher stored record when another tab raises it after the write is verified', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const originalGetItem = store.getItem.bind(store);
    const originalSetItem = store.setItem.bind(store);
    let wroteBest = false;
    let readsAfterWrite = 0;
    vi.spyOn(store, 'setItem').mockImplementation((key, value) => {
      originalSetItem(key, value);
      if (key === BEST_KEYS.normal) {
        wroteBest = true;
      }
    });
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (wroteBest && key === BEST_KEYS.normal) {
        readsAfterWrite += 1;
        if (readsAfterWrite === 2) {
          originalSetItem(key, '500');
        }
      }
      return originalGetItem(key);
    });

    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('50');

    // recordBestScore writes 100 and its verification read must still see 100;
    // another tab raises the stored record to 500 before sync's post-write
    // re-read (the second tier-key read after the write). The write was
    // recorded, yet the HUD and settlement must follow the now-higher stored
    // record and not claim a new record.
    clearOneLine(view);
    await flushBestScoreWrites();
    expect(wroteBest).toBe(true);
    expect(readsAfterWrite).toBeGreaterThanOrEqual(2);
    expect(store.getItem(BEST_KEYS.normal)).toBe('500');
    expect(textOf(view.root, 'best')).toBe('500');

    settleAtScore(100);
    expect(textOf(view.root, 'overlay-title')).toBe('堆到顶了');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 500 分 · 等级 1 · 消行 1',
    );
  });

  it('does not report a new record when another tab ties a score whose write failed', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const originalSetItem = store.setItem.bind(store);
    const rejecting = vi
      .spyOn(store, 'setItem')
      .mockImplementation((key, value) => {
        if (key === BEST_KEYS.normal) {
          throw new Error('quota');
        }
        originalSetItem(key, value);
      });

    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('50');

    clearOneLine(view);
    await flushBestScoreWrites();
    expect(textOf(view.root, 'score')).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBe('50');

    rejecting.mockRestore();
    // Storage is readable again and another tab has raised the record to this
    // run's score, so the in-memory best is now only a tie.
    store.setItem(BEST_KEYS.normal, '100');
    const setItem = vi.spyOn(store, 'setItem');
    sceneState.callbacks?.onStep('idle');
    settleAtScore(100);

    expect(textOf(view.root, 'overlay-title')).toBe('堆到顶了');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 100 分 · 等级 1 · 消行 1',
    );
    expect(setItem).not.toHaveBeenCalledWith(BEST_KEYS.normal, expect.anything());
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
  });

  it('does not report a new record when a failed-write round is restarted and settles lower', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    const originalSetItem = store.setItem.bind(store);
    const rejecting = vi
      .spyOn(store, 'setItem')
      .mockImplementation((key, value) => {
        if (key === BEST_KEYS.normal) {
          throw new Error('quota');
        }
        originalSetItem(key, value);
      });

    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('0');

    // An empty store whose best-score write is rejected leaves this round's
    // in-memory best and new-record flag raised.
    clearOneLine(view);
    await flushBestScoreWrites();
    expect(textOf(view.root, 'score')).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBeNull();

    // Restarting without changing tier must clear the previous round's record
    // state, otherwise the lower settlement below inherits its raised flag.
    view.root
      .querySelector<HTMLButtonElement>('[data-testid="restart-button"]')!
      .click();
    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(textOf(view.root, 'score')).toBe('0');
    expect(textOf(view.root, 'best')).toBe('100');

    settleAtScore(50);
    expect(textOf(view.root, 'overlay-title')).toBe('堆到顶了');
    expect(textOf(view.root, 'overlay-body')).toBe('按 R 或点击按钮，再来一局。');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 50 分 · 最高 100 分 · 等级 1 · 消行 1',
    );
    expect(store.getItem(BEST_KEYS.normal)).toBeNull();

    rejecting.mockRestore();
  });

  it('reports a new record at settlement after a successful write survives a later same-score sync', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('50');

    clearOneLine(view);
    await flushBestScoreWrites();
    expect(textOf(view.root, 'score')).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');

    // A same-score sync after the write must keep this run's record flag
    // instead of mistaking its own stored value for another tab's tie.
    sceneState.callbacks?.onStep('idle');

    settleAtScore(100);
    expect(textOf(view.root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(view.root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 100 分 · 等级 1 · 消行 1',
    );
  });

  it('reports a new record after switching from a tier with a higher stored record', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_KEYS.easy, '500');
    store.setItem(BEST_KEYS.normal, '50');
    store.setItem(BEST_KEYS.hard, '33');
    const view = await mountView(SCORE_HASH, store);
    expect(pressedTier(view.root)).toBe('easy');
    expect(textOf(view.root, 'best')).toBe('500');

    difficultyButton(view.root, 'hard').click();
    expect(pressedTier(view.root)).toBe('hard');
    expect(textOf(view.root, 'best')).toBe('33');
    expect(store.getItem(BEST_KEYS.hard)).toBe('33');

    clearOneLine(view);
    await flushBestScoreWrites();
    expect(textOf(view.root, 'score')).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.hard)).toBe('100');
    expect(store.getItem(BEST_KEYS.easy)).toBe('500');

    playUntilGameOver(view);
    await flushBestScoreWrites();
    expect(textOf(view.root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(view.root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 100 分 · 等级 1 · 消行 1',
    );
  });

  it('does not overwrite a higher stored record when the round scores less', async () => {
    const store = new MemoryStore();
    store.setItem(BEST_KEYS.normal, '150');
    const view = await mountView(SCORE_HASH, store);

    clearOneLine(view);

    expect(textOf(view.root, 'score')).toBe('100');
    expect(textOf(view.root, 'best')).toBe('150');
    expect(store.getItem(BEST_KEYS.normal)).toBe('150');
    expect(store.getItem(BEST_KEYS.easy)).toBeNull();
    expect(store.getItem(BEST_KEYS.hard)).toBeNull();
  });

  it('records a challenge settlement under start.config.difficulty without touching the preference or other tiers', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'easy');
    store.setItem(BEST_KEYS.easy, '30');
    store.setItem(BEST_KEYS.hard, '45');
    const start: GameStart = {
      seed: 7_777_001,
      config: { difficulty: 'hard' },
    };
    const view = await mountView(READY_HASH, store, start);
    expect(pressedTier(view.root)).toBe('hard');
    expect(textOf(view.root, 'best')).toBe('45');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');

    // Drive the round's settlement path with a finished 500-point snapshot.
    const engine = currentEngine();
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
    await flushBestScoreWrites();

    expect(textOf(view.root, 'status')).toBe('已结束');
    expect(textOf(view.root, 'best')).toBe('500');
    expect(store.getItem(BEST_KEYS.hard)).toBe('500');
    expect(store.getItem(BEST_KEYS.easy)).toBe('30');
    expect(store.getItem(BEST_KEYS.normal)).toBeNull();
    expect(store.getItem(DIFFICULTY_KEY)).toBe('easy');
    expect(textOf(view.root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(view.root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 500 分 · 最高 500 分 · 等级 2 · 消行 4',
    );
  });

  it('reads and writes the normal tier for a daily start without overwriting the preference', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'hard');
    store.setItem(BEST_KEYS.easy, '5');
    store.setItem(BEST_KEYS.normal, '20');
    store.setItem(BEST_KEYS.hard, '300');
    const view = await mountView(SCORE_HASH, store, dailyStart());
    expect(pressedTier(view.root)).toBe('normal');
    expect(textOf(view.root, 'best')).toBe('20');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');

    clearOneLine(view);
    await flushBestScoreWrites();
    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(textOf(view.root, 'score')).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(store.getItem(BEST_KEYS.easy)).toBe('5');
    expect(store.getItem(BEST_KEYS.hard)).toBe('300');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');

    // Finishing the daily round still leaves the local preference untouched
    // and writes nothing into the other tiers.
    playUntilGameOver(view);
    await flushBestScoreWrites();
    expect(textOf(view.root, 'status')).toBe('已结束');
    expect(textOf(view.root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(view.root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
    expect(store.getItem(BEST_KEYS.easy)).toBe('5');
    expect(store.getItem(BEST_KEYS.hard)).toBe('300');
  });

  it('ignores legacy Tetris keys and only writes the current tier key', async () => {
    const store = new MemoryStore();
    const legacyKeys = {
      oldTetris: 'playground:v1:tetris.highscore',
      oldSnake: 'playground:v1:snake.highscore',
      old2048: 'playground:v1:2048.best',
    };
    store.setItem(legacyKeys.oldTetris, '999');
    store.setItem(legacyKeys.oldSnake, '888');
    store.setItem(legacyKeys.old2048, '777');
    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('0');

    clearOneLine(view);
    await flushBestScoreWrites();

    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(store.getItem(BEST_KEYS.easy)).toBeNull();
    expect(store.getItem(BEST_KEYS.hard)).toBeNull();
    for (const [key, value] of Object.entries(legacyKeys)) {
      expect(store.getItem(value), key).toMatch(/^\d+$/);
    }
    expect(store.getItem(legacyKeys.oldTetris)).toBe('999');
    expect(store.getItem(legacyKeys.oldSnake)).toBe('888');
    expect(store.getItem(legacyKeys.old2048)).toBe('777');
  });

  it('serialises the locked write behind another tab and keeps the higher stored record', async () => {
    const locks = new SerializingLockManager();
    installLocks(locks);
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const originalGetItem = store.getItem.bind(store);
    let armed = false;
    let external: Promise<boolean> | undefined;
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      const value = originalGetItem(key);
      if (armed && external === undefined && key === BEST_KEYS.normal) {
        // Another tab starts its higher write after this view's pre-read but
        // before its own locked write runs; both use the shared lock name.
        external = recordBestScore(
          new StorageService(store),
          'tetris',
          'normal',
          500,
          { locks },
        );
      }
      return value;
    });

    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('50');
    armed = true;
    clearOneLine(view);

    expect(external).toBeDefined();
    expect(locks.requests).toEqual([
      BEST_SCORE_LOCK_NAME,
      BEST_SCORE_LOCK_NAME,
    ]);
    await external;
    await flushBestScoreWrites();

    expect(locks.events).toEqual(['enter', 'leave', 'enter', 'leave']);
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });
    expect(store.getItem(BEST_KEYS.normal)).toBe('500');
    expect(textOf(view.root, 'best')).toBe('500');

    settleAtScore(100);
    expect(textOf(view.root, 'overlay-title')).toBe('堆到顶了');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 500 分 · 等级 1 · 消行 1',
    );
  });

  it('does not overwrite a higher record written after the pre-read while the locked write is pending', async () => {
    const locks = new ManualLockManager();
    installLocks(locks);
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('50');

    clearOneLine(view);
    expect(textOf(view.root, 'best')).toBe('100');
    expect(store.getItem(BEST_KEYS.normal)).toBe('50');
    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(locks.pending).toBe(1);

    // Another tab writes a higher record before this view's lock callback runs.
    store.setItem(BEST_KEYS.normal, '500');
    await locks.releaseNext();
    await flushBestScoreWrites();

    expect(store.getItem(BEST_KEYS.normal)).toBe('500');
    expect(textOf(view.root, 'best')).toBe('500');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });

    settleAtScore(100);
    expect(textOf(view.root, 'overlay-title')).toBe('堆到顶了');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 500 分 · 等级 1 · 消行 1',
    );
  });

  it('writes once for repeated syncs while a locked write is in flight and keeps the new-record copy', async () => {
    const locks = new ManualLockManager();
    installLocks(locks);
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);

    clearOneLine(view);
    expect(textOf(view.root, 'best')).toBe('100');
    expect(locks.pending).toBe(1);
    sceneState.callbacks?.onStep('idle');
    sceneState.callbacks?.onStep('idle');

    expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
    expect(locks.pending).toBe(1);
    expect(store.getItem(BEST_KEYS.normal)).toBe('50');
    expect(textOf(view.root, 'best')).toBe('100');

    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(getBestScoreLockStatus()).toEqual({
      degraded: false,
      fallbackReason: null,
      degradedAttempts: 0,
    });

    settleAtScore(100);
    expect(textOf(view.root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(view.root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 100 分 · 等级 1 · 消行 1',
    );
  });

  it('keeps rapid score increases ordered through the shared lock', async () => {
    const locks = new ManualLockManager();
    installLocks(locks);
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);

    clearOneLine(view);
    expect(locks.pending).toBe(1);
    syncAtRunningScore(200);
    expect(locks.pending).toBe(2);
    expect(locks.requests).toEqual([
      BEST_SCORE_LOCK_NAME,
      BEST_SCORE_LOCK_NAME,
    ]);
    expect(textOf(view.root, 'best')).toBe('200');

    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(textOf(view.root, 'best')).toBe('200');

    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(store.getItem(BEST_KEYS.normal)).toBe('200');
    expect(textOf(view.root, 'best')).toBe('200');
  });

  it('falls back lock-free without Web Locks and exposes the degraded status', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);

    clearOneLine(view);
    await flushBestScoreWrites();

    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    expect(getBestScoreLockCapability()).toEqual({
      supported: false,
      lockName: BEST_SCORE_LOCK_NAME,
    });
    expect(getBestScoreLockStatus()).toEqual({
      degraded: true,
      fallbackReason: 'unsupported',
      degradedAttempts: 1,
    });

    settleAtScore(100);
    expect(textOf(view.root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(view.root, 'overlay-body')).toBe('这局刷新了你的最高分。');
  });

  it('keeps the new-record flag when a lock-free own write settles after a same-score sync', async () => {
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('50');

    clearOneLine(view);
    // Without Web Locks the fallback writes 100 to storage synchronously while
    // the promise returned by recordBestScore has not settled yet.
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    sceneState.callbacks?.onStep('idle');
    await flushBestScoreWrites();

    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');
    settleAtScore(100);
    expect(textOf(view.root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(view.root, 'overlay-body')).toBe('这局刷新了你的最高分。');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 100 分 · 等级 1 · 消行 1',
    );
  });

  it('falls back lock-free and exposes the failure when the Web Lock request rejects', async () => {
    const locks = new RejectingLockManager();
    installLocks(locks);
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const statuses: BestScoreLockStatus[] = [];
    const unsubscribe = subscribeBestScoreLockStatus((status) => {
      statuses.push(status);
    });
    try {
      const view = await mountView(SCORE_HASH, store);

      clearOneLine(view);
      await flushBestScoreWrites();

      expect(locks.requests).toEqual([BEST_SCORE_LOCK_NAME]);
      expect(store.getItem(BEST_KEYS.normal)).toBe('100');
      expect(textOf(view.root, 'best')).toBe('100');
      expect(getBestScoreLockCapability()).toEqual({
        supported: true,
        lockName: BEST_SCORE_LOCK_NAME,
      });
      expect(getBestScoreLockStatus()).toEqual({
        degraded: true,
        fallbackReason: 'lock-request-failed',
        degradedAttempts: 1,
      });
      expect(statuses[statuses.length - 1]).toEqual(
        getBestScoreLockStatus(),
      );
    } finally {
      unsubscribe();
    }
  });

  it('updates the settlement when a pending locked write resolves after gameover', async () => {
    const locks = new ManualLockManager();
    installLocks(locks);
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);

    clearOneLine(view);
    settleAtScore(100);
    expect(textOf(view.root, 'overlay-title')).toBe('新纪录！');
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 100 分 · 等级 1 · 消行 1',
    );

    // Another tab raises the record while this run's write still waits.
    store.setItem(BEST_KEYS.normal, '500');
    await locks.releaseNext();
    await flushBestScoreWrites();

    expect(store.getItem(BEST_KEYS.normal)).toBe('500');
    expect(textOf(view.root, 'best')).toBe('500');
    expect(textOf(view.root, 'overlay-title')).toBe('堆到顶了');
    expect(textOf(view.root, 'overlay-body')).toBe(
      '按 R 或点击按钮，再来一局。',
    );
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 500 分 · 等级 1 · 消行 1',
    );
  });

  it('keeps focus on the settlement save button when a pending locked write settles', async () => {
    const locks = new ManualLockManager();
    installLocks(locks);
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);

    clearOneLine(view);
    expect(locks.pending).toBe(1);
    settleAtScore(100);
    const save = saveButtons(view.root)[0] as HTMLButtonElement | undefined;
    expect(save).toBeDefined();
    save!.focus();
    expect(document.activeElement).toBe(save);

    // Another tab raises the record while this run's write waits, so the
    // settle callback's sync() has a visible effect (best becomes 500).
    store.setItem(BEST_KEYS.normal, '500');
    await locks.releaseNext();
    await flushBestScoreWrites();

    expect(textOf(view.root, 'best')).toBe('500');
    expect(document.activeElement).toBe(save);
  });

  it('ignores a late locked-write completion after restart for the next round flags', async () => {
    const locks = new ManualLockManager();
    installLocks(locks);
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);

    clearOneLine(view);
    expect(locks.pending).toBe(1);
    view.root
      .querySelector<HTMLButtonElement>('[data-testid="restart-button"]')!
      .click();
    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(textOf(view.root, 'score')).toBe('0');
    expect(textOf(view.root, 'best')).toBe('100');

    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');

    settleAtScore(50);
    expect(textOf(view.root, 'overlay-title')).toBe('堆到顶了');
    expect(textOf(view.root, 'overlay-body')).toBe(
      '按 R 或点击按钮，再来一局。',
    );
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 50 分 · 最高 100 分 · 等级 1 · 消行 1',
    );
  });

  it('does not let an earlier round write claim a new record after a tier round-trip', async () => {
    const locks = new ManualLockManager();
    installLocks(locks);
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);
    expect(textOf(view.root, 'best')).toBe('50');

    clearOneLine(view);
    expect(textOf(view.root, 'score')).toBe('100');
    expect(locks.pending).toBe(1);
    expect(store.getItem(BEST_KEYS.normal)).toBe('50');

    // Switch away and back before the first write runs: the new normal round
    // starts from the still-stored 50 and queues its own 100-point write.
    difficultyButton(view.root, 'hard').click();
    difficultyButton(view.root, 'normal').click();
    expect(pressedTier(view.root)).toBe('normal');
    expect(textOf(view.root, 'best')).toBe('50');
    expect(textOf(view.root, 'score')).toBe('0');

    clearOneLine(view);
    expect(textOf(view.root, 'score')).toBe('100');
    expect(locks.pending).toBe(2);

    // The old write lands first and stores 100; the new write then declines to
    // overwrite an equal value. The old completion must not count as this
    // round's own write, so 100 only ties the stored record.
    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(textOf(view.root, 'best')).toBe('100');

    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');

    settleCurrentEngineAtScore(100);
    expect(textOf(view.root, 'overlay-title')).toBe('堆到顶了');
    expect(textOf(view.root, 'overlay-body')).toBe(
      '按 R 或点击按钮，再来一局。',
    );
    expect(textOf(view.root, 'overlay-score')).toBe(
      '本局 100 分 · 最高 100 分 · 等级 1 · 消行 1',
    );
  });

  it('refreshes the current tier without raising its flags when an earlier tier write settles', async () => {
    const locks = new ManualLockManager();
    installLocks(locks);
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    store.setItem(BEST_KEYS.hard, '50');
    const view = await mountView(SCORE_HASH, store);

    clearOneLine(view);
    expect(locks.pending).toBe(1);
    difficultyButton(view.root, 'hard').click();
    expect(pressedTier(view.root)).toBe('hard');
    expect(textOf(view.root, 'best')).toBe('50');
    expect(textOf(view.root, 'score')).toBe('0');

    // Another tab raises the current tier while the old tier's write waits;
    // that write's completion re-reads the current tier and refreshes the HUD.
    store.setItem(BEST_KEYS.hard, '500');
    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(store.getItem(BEST_KEYS.normal)).toBe('100');
    expect(store.getItem(BEST_KEYS.hard)).toBe('500');
    expect(textOf(view.root, 'best')).toBe('500');
    expect(pressedTier(view.root)).toBe('hard');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');
  });

  it('does not touch the view when a pending locked write settles after destroy', async () => {
    const locks = new ManualLockManager();
    installLocks(locks);
    const store = new MemoryStore();
    store.setItem(DIFFICULTY_KEY, 'normal');
    store.setItem(BEST_KEYS.normal, '50');
    const view = await mountView(SCORE_HASH, store);
    const root = view.root;

    clearOneLine(view);
    expect(locks.pending).toBe(1);
    expect(textOf(root, 'best')).toBe('100');
    store.setItem(BEST_KEYS.normal, '500');
    view.handle.destroy();
    root.remove();
    mounted = null;

    await locks.releaseNext();
    await flushBestScoreWrites();
    expect(store.getItem(BEST_KEYS.normal)).toBe('500');
    expect(textOf(root, 'best')).toBe('100');
  });

  it('keeps the four HUD stats shrinkable without horizontal overflow at 320px', () => {
    expect(TETRIS_CSS).toMatch(/\.tetris-hud\s*\{[^}]*min-width:\s*0/);
    expect(TETRIS_CSS).toMatch(
      /@media \(max-width: 560px\)[\s\S]*\.tetris-hud\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)[^}]*min-width:\s*0/,
    );
    expect(TETRIS_CSS).toMatch(
      /@media \(max-width: 560px\)[\s\S]*\.tetris-stat\s*\{[^}]*min-width:\s*0/,
    );
    expect(TETRIS_CSS).toMatch(
      /@media \(max-width: 560px\)[\s\S]*\.tetris-stat dd\s*\{[^}]*overflow-wrap:\s*anywhere/,
    );
    expect(TETRIS_CSS).toMatch(
      /@media \(max-width: 560px\)[\s\S]*\.tetris-stat dt\s*\{[^}]*white-space:\s*nowrap/,
    );
  });
});

describe('tetris run save resume', () => {
  const RUN_KEY = 'playground:v1:tetris.run';
  const OTHER_RUN_KEY = 'playground:v1:snake.run';
  const BEST_KEY = 'playground:v1:tetris.best.normal';
  const DIFFICULTY_KEY = 'playground:v1:tetris.difficulty';

  interface StoredRun {
    readonly version: number;
    readonly gameId: string;
    readonly mode: 'normal' | 'daily';
    readonly daily?: string;
    readonly savedAt: number;
    readonly state: {
      readonly difficulty: string;
      readonly roundSeed: number;
      readonly engine: TetrisEngineSnapshot;
      readonly timing: { readonly gravityClock: number; readonly softDropClock: number };
    };
  }

  function bottomGapBoard(): string {
    const emptyRow = '.'.repeat(WIDTH);
    const bottom = `${'I'.repeat(WIDTH - 2)}..`;
    return [
      ...Array.from({ length: HEIGHT - 1 }, () => emptyRow),
      bottom,
    ].join('/');
  }

  /** Debug URL with an O piece that clears the bottom line for 100 points. */
  const SCORE_HASH = `${READY_HASH}&piece=O&board=${bottomGapBoard()}`;

  const FRIEND_CARD: ReportCard = {
    gameId: 'tetris',
    gameTitle: '俄罗斯方块',
    result: 'lost',
    primaryNumber: 0,
    secondaryNumbers: [0, 1],
    timeLabel: '2026-12-05 20:00',
    accent: '#c084fc',
  };

  function readRun(store: MemoryStore): StoredRun | null {
    const raw = store.getItem(RUN_KEY);
    return raw === null ? null : (JSON.parse(raw) as StoredRun);
  }

  function primary(root: HTMLElement): HTMLButtonElement {
    return root.querySelector<HTMLButtonElement>(
      '[data-testid="overlay"] [data-action="primary"]',
    )!;
  }

  function resumeButton(root: HTMLElement): HTMLButtonElement | null {
    return root.querySelector<HTMLButtonElement>('[data-testid="run-resume"]');
  }

  function discardButton(root: HTMLElement): HTMLButtonElement | null {
    return root.querySelector<HTMLButtonElement>('[data-testid="run-discard"]');
  }

  function closeMounted(): void {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
  }

  it('writes immediately on start and refreshes on ticks, input, pause, visibilitychange and pagehide', async () => {
    const store = new MemoryStore();
    const view = await mountView(READY_HASH, store);

    expect(readRun(store)).toBeNull();
    primary(view.root).click();
    let saved = readRun(store);
    expect(saved).not.toBeNull();
    expect(saved?.version).toBe(1);
    expect(saved?.gameId).toBe('tetris');
    expect(saved?.mode).toBe('normal');
    expect(saved?.daily).toBeUndefined();
    expect(saved?.state.engine.status).toBe('running');
    expect(saved?.state.difficulty).toBe('normal');
    expect(saved?.state.timing).toEqual({ gravityClock: 0, softDropClock: 0 });

    // A tick refreshes the scene clocks and the save timestamp.
    vi.setSystemTime(new Date('2026-12-04T02:10:00.000Z'));
    sceneState.timing = { gravityClock: 250, softDropClock: 40 };
    sceneState.callbacks?.onStep('idle');
    saved = readRun(store);
    expect(saved?.savedAt).toBe(new Date('2026-12-04T02:10:00.000Z').getTime());
    expect(saved?.state.timing).toEqual({ gravityClock: 250, softDropClock: 40 });

    // An input writes the moved active piece exactly as the live engine sees it.
    const beforeMove = (sceneState.engine as TetrisEngine).state.active!.x;
    sceneState.callbacks?.onAction('left');
    saved = readRun(store);
    const live = sceneState.engine as TetrisEngine;
    expect(saved?.state.engine).toEqual(live.snapshot());
    expect(saved?.state.engine.active?.x).toBe(beforeMove - 1);

    // Pause persists the paused status so a reload restores the paused mask.
    sceneState.callbacks?.onAction('pause');
    expect(readRun(store)?.state.engine.status).toBe('paused');
    sceneState.callbacks?.onAction('pause');
    expect(readRun(store)?.state.engine.status).toBe('running');

    // pagehide refreshes the snapshot even without a state change.
    sceneState.timing = { gravityClock: 999, softDropClock: 5 };
    vi.setSystemTime(new Date('2026-12-04T02:11:00.000Z'));
    window.dispatchEvent(new Event('pagehide'));
    saved = readRun(store);
    expect(saved?.savedAt).toBe(new Date('2026-12-04T02:11:00.000Z').getTime());
    expect(saved?.state.timing).toEqual({ gravityClock: 999, softDropClock: 5 });

    // Hiding a running tab auto-pauses it and persists the paused state.
    sceneState.timing = { gravityClock: 1000, softDropClock: 0 };
    vi.setSystemTime(new Date('2026-12-04T02:12:00.000Z'));
    setHidden(true);
    expect(textOf(view.root, 'status')).toBe('已暂停');
    saved = readRun(store);
    expect(saved?.savedAt).toBe(new Date('2026-12-04T02:12:00.000Z').getTime());
    expect(saved?.state.engine.status).toBe('paused');
    expect(saved?.state.timing).toEqual({ gravityClock: 1000, softDropClock: 0 });
    setHidden(false);
  });

  it('refreshes savedAt and timing on hide while paused without resuming the round', async () => {
    const store = new MemoryStore();
    const view = await mountView(READY_HASH, store);
    primary(view.root).click();
    sceneState.timing = { gravityClock: 400, softDropClock: 20 };
    sceneState.callbacks?.onAction('pause');
    expect(textOf(view.root, 'status')).toBe('已暂停');
    const before = readRun(store)!;
    expect(before.savedAt).toBe(new Date('2026-12-04T02:09:00.000Z').getTime());
    expect(before.state.engine.status).toBe('paused');

    sceneState.timing = { gravityClock: 777, softDropClock: 33 };
    vi.setSystemTime(new Date('2026-12-04T02:20:00.000Z'));
    setHidden(true);

    const hidden = readRun(store)!;
    expect(hidden.savedAt).toBe(new Date('2026-12-04T02:20:00.000Z').getTime());
    expect(hidden.state.timing).toEqual({ gravityClock: 777, softDropClock: 33 });
    expect(hidden.state.engine.status).toBe('paused');
    expect(textOf(view.root, 'status')).toBe('已暂停');
    setHidden(false);
    expect(textOf(view.root, 'status')).toBe('已暂停');
    expect(readRun(store)?.savedAt).toBe(new Date('2026-12-04T02:20:00.000Z').getTime());
  });

  it('does not overwrite a resumable save when a ready page is hidden', async () => {
    const store = new MemoryStore();
    const first = await mountView(READY_HASH, store);
    primary(first.root).click();
    sceneState.timing = { gravityClock: 250, softDropClock: 10 };
    sceneState.callbacks?.onStep('idle');
    const preserved = store.getItem(RUN_KEY)!;
    closeMounted();

    const second = await mountView(READY_HASH, store);
    expect(resumeButton(second.root)).not.toBeNull();
    sceneState.timing = { gravityClock: 999, softDropClock: 99 };
    vi.setSystemTime(new Date('2026-12-04T02:30:00.000Z'));
    setHidden(true);

    expect(textOf(second.root, 'status')).toBe('待开始');
    expect(resumeButton(second.root)).not.toBeNull();
    expect(discardButton(second.root)).not.toBeNull();
    expect(store.getItem(RUN_KEY)).toBe(preserved);
    setHidden(false);
    expect(store.getItem(RUN_KEY)).toBe(preserved);
  });

  it('does not write a save when a finished game is hidden', async () => {
    const store = new MemoryStore();
    const view = await mountView(SCORE_HASH, store);
    primary(view.root).click();
    playUntilGameOver(view);
    expect(textOf(view.root, 'overlay-kicker')).toBe('GAME OVER');
    expect(store.getItem(RUN_KEY)).toBeNull();

    sceneState.timing = { gravityClock: 888, softDropClock: 44 };
    vi.setSystemTime(new Date('2026-12-04T02:40:00.000Z'));
    setHidden(true);

    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(textOf(view.root, 'status')).toBe('已结束');
    setHidden(false);
    expect(store.getItem(RUN_KEY)).toBeNull();
  });

  it('offers continue and restart on ready and restores the complete running round', async () => {
    const store = new MemoryStore();
    const first = await mountView(SCORE_HASH, store);
    primary(first.root).click();
    for (let step = 0; step < 4; step += 1) {
      sceneState.callbacks?.onAction('right');
    }
    sceneState.callbacks?.onAction('hardDrop');
    expect(textOf(first.root, 'score')).toBe('100');
    expect(textOf(first.root, 'lines')).toBe('1');
    sceneState.timing = { gravityClock: 321, softDropClock: 12 };
    sceneState.callbacks?.onStep('idle');
    const stored = readRun(store)!;
    expect(stored.state.engine.score).toBe(100);
    expect(stored.state.engine.lines).toBe(1);
    expect(stored.state.timing).toEqual({ gravityClock: 321, softDropClock: 12 });
    const seed = stored.state.roundSeed;
    closeMounted();

    const second = await mountView(READY_HASH, store);
    const actions = second.root.querySelector('[data-testid="overlay-actions"]');
    expect(actions).not.toBeNull();
    const resume = resumeButton(second.root);
    expect(resume).not.toBeNull();
    expect(resume?.getAttribute('data-action')).toBe('primary');
    expect(resume?.textContent?.trim()).toBe('继续上一局');
    expect(resume?.parentElement).toBe(actions);
    expect(second.root.querySelectorAll('[data-action="primary"]')).toHaveLength(1);
    const discard = discardButton(second.root);
    expect(discard).not.toBeNull();
    expect(discard?.getAttribute('data-action')).toBe('discard');
    expect(discard?.textContent?.trim()).toBe('重新开始');
    expect(discard?.parentElement).toBe(actions);
    expect(discard?.classList.contains('button--ghost')).toBe(true);
    expect(textOf(second.root, 'status')).toBe('待开始');
    // The engine stays in its fresh ready state until continue is clicked.
    expect((sceneState.engine as TetrisEngine).state.score).toBe(0);

    resume!.click();
    expect(textOf(second.root, 'status')).toBe('进行中');
    expect(announcerOf(second.root).textContent).toBe('游戏继续');
    expect(textOf(second.root, 'score')).toBe('100');
    expect(textOf(second.root, 'lines')).toBe('1');
    expect(textOf(second.root, 'level')).toBe('1');
    const game = second.root.querySelector<HTMLElement>('[data-testid="tetris-game"]')!;
    expect(game.dataset.status).toBe('running');
    expect(second.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden).toBe(true);
    expect(resumeButton(second.root)).toBeNull();
    expect(discardButton(second.root)).toBeNull();
    expect(sceneState.scene?.restoreTimingSnapshot).toHaveBeenCalledWith({
      gravityClock: 321,
      softDropClock: 12,
    });
    expect(sceneState.timing).toEqual({ gravityClock: 321, softDropClock: 12 });
    const restored = sceneState.engine as TetrisEngine;
    expect(restored.snapshot()).toEqual(stored.state.engine);
    expect(readRun(store)?.state.roundSeed).toBe(seed);

    // The restored round keeps taking input and updating the save. The next
    // piece is drawn at random, so compare against the restored position
    // instead of a fixed spawn column (O spawns one column further right).
    const beforeLeft = restored.state.active!.x;
    sceneState.callbacks?.onAction('left');
    const moved = readRun(store)!.state.engine;
    expect(moved.active?.x).toBe(beforeLeft - 1);
    expect(restored.snapshot()).toEqual(moved);

    // It can settle normally, writing best score, achievements and report.
    playUntilGameOver(second);
    await flushBestScoreWrites();
    expect(readRun(store)).toBeNull();
    expect(store.getItem(BEST_KEY)).toBe('100');
    expect(achievementProgress(second).plays.tetris).toBeGreaterThanOrEqual(1);
    expect(saveButtons(second.root)).toHaveLength(1);
  });

  it('focuses the resume primary and activates both resume buttons from the keyboard', async () => {
    const store = new MemoryStore();
    const first = await mountView(SCORE_HASH, store);
    primary(first.root).click();
    closeMounted();

    const resumed = await mountView(READY_HASH, store);
    const resume = resumeButton(resumed.root)!;
    const discard = discardButton(resumed.root)!;
    expect(document.activeElement).toBe(resume);
    expect(resume.tabIndex).toBe(0);
    expect(discard.tabIndex).toBe(0);
    const resumeKey = pressNativeButton(resume, 'Enter');
    expect(resumeKey.defaultPrevented).toBe(false);
    expect(textOf(resumed.root, 'status')).toBe('进行中');
    expect(resumeButton(resumed.root)).toBeNull();
    expect(discardButton(resumed.root)).toBeNull();
    expect(
      document.activeElement?.closest('[data-testid="overlay"]'),
    ).toBeNull();
    closeMounted();

    const discarded = await mountView(READY_HASH, store);
    const freshDiscard = discardButton(discarded.root)!;
    expect(resumeButton(discarded.root)).not.toBeNull();
    freshDiscard.focus();
    expect(document.activeElement).toBe(freshDiscard);
    const discardKey = pressNativeButton(freshDiscard, 'Space');
    expect(discardKey.defaultPrevented).toBe(false);
    expect(textOf(discarded.root, 'status')).toBe('进行中');
    expect(textOf(discarded.root, 'score')).toBe('0');
    expect(resumeButton(discarded.root)).toBeNull();
    expect(discardButton(discarded.root)).toBeNull();
    expect(
      discarded.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
  });

  it('restores a paused round as the paused overlay with its scene clocks', async () => {
    const store = new MemoryStore();
    const first = await mountView(READY_HASH, store);
    primary(first.root).click();
    sceneState.timing = { gravityClock: 500, softDropClock: 30 };
    sceneState.callbacks?.onAction('pause');
    expect(textOf(first.root, 'status')).toBe('已暂停');
    const stored = readRun(store)!;
    expect(stored.state.engine.status).toBe('paused');
    expect(stored.state.timing).toEqual({ gravityClock: 500, softDropClock: 30 });
    closeMounted();

    const second = await mountView(READY_HASH, store);
    expect(resumeButton(second.root)?.textContent?.trim()).toBe('继续上一局');
    resumeButton(second.root)!.click();
    expect(textOf(second.root, 'status')).toBe('已暂停');
    expect(announcerOf(second.root).textContent).toBe('游戏已暂停');
    expect(textOf(second.root, 'overlay-title')).toBe('已暂停');
    expect(second.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden).toBe(false);
    expect(resumeButton(second.root)).toBeNull();
    expect(discardButton(second.root)).toBeNull();
    expect(primary(second.root).textContent?.trim()).toBe('继续游戏');
    expect(sceneState.timing).toEqual({ gravityClock: 500, softDropClock: 30 });
    expect((sceneState.engine as TetrisEngine).state.status).toBe('paused');

    primary(second.root).click();
    expect(textOf(second.root, 'status')).toBe('进行中');
    expect(announcerOf(second.root).textContent).toBe('游戏继续');
    expect(readRun(store)?.state.engine.status).toBe('running');
  });

  it('continues the stored round when gameplay input is dispatched on the resumable ready overlay', async () => {
    const store = new MemoryStore();
    const first = await mountView(SCORE_HASH, store);
    primary(first.root).click();
    for (let step = 0; step < 4; step += 1) {
      sceneState.callbacks?.onAction('right');
    }
    sceneState.callbacks?.onAction('hardDrop');
    const saved = readRun(store)!;
    expect(saved.state.engine.score).toBe(100);
    expect(saved.state.engine.lines).toBe(1);
    closeMounted();

    // A direction action on the resumable ready overlay continues the saved
    // round and still applies the movement, instead of clearing tetris.run.
    const keyboard = await mountView(READY_HASH, store);
    expect(resumeButton(keyboard.root)).not.toBeNull();
    sceneState.callbacks?.onAction('left');
    expect(textOf(keyboard.root, 'status')).toBe('进行中');
    expect(textOf(keyboard.root, 'score')).toBe('100');
    expect(resumeButton(keyboard.root)).toBeNull();
    expect(discardButton(keyboard.root)).toBeNull();
    const moved = readRun(store)!;
    expect(moved.state.roundSeed).toBe(saved.state.roundSeed);
    expect(moved.state.engine.score).toBe(100);
    expect(moved.state.engine.lines).toBe(1);
    expect(moved.state.engine.active?.x).toBe(saved.state.engine.active!.x - 1);
    closeMounted();

    // Space (hardDrop) resumes the round without slamming the restored piece
    // down and without replacing the save with a fresh round.
    const space = await mountView(READY_HASH, store);
    expect(resumeButton(space.root)).not.toBeNull();
    const beforeSpace = readRun(store)!;
    sceneState.callbacks?.onAction('hardDrop');
    expect(textOf(space.root, 'status')).toBe('进行中');
    expect(textOf(space.root, 'score')).toBe('100');
    expect(textOf(space.root, 'lines')).toBe('1');
    const afterSpace = readRun(store)!;
    expect(afterSpace.state.roundSeed).toBe(beforeSpace.state.roundSeed);
    expect(afterSpace.state.engine).toEqual(beforeSpace.state.engine);
    expect((sceneState.engine as TetrisEngine).snapshot()).toEqual(
      beforeSpace.state.engine,
    );
    closeMounted();

    // A touch control button follows the same resume path.
    const touch = await mountView(READY_HASH, store);
    expect(resumeButton(touch.root)).not.toBeNull();
    const beforeTouch = readRun(store)!;
    touch.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="touch-controls"] button[data-action="rotate"]',
      )!
      .click();
    expect(textOf(touch.root, 'status')).toBe('进行中');
    expect(textOf(touch.root, 'score')).toBe('100');
    const afterTouch = readRun(store)!;
    expect(afterTouch.state.roundSeed).toBe(beforeTouch.state.roundSeed);
    expect(afterTouch.state.engine).toEqual(
      (sceneState.engine as TetrisEngine).snapshot(),
    );
  });

  it('discards the stored round and immediately opens a fresh one without touching other keys', async () => {
    const store = new MemoryStore();
    const first = await mountView(SCORE_HASH, store);
    primary(first.root).click();
    for (let step = 0; step < 4; step += 1) {
      sceneState.callbacks?.onAction('right');
    }
    sceneState.callbacks?.onAction('hardDrop');
    expect(readRun(store)?.state.engine.score).toBe(100);
    closeMounted();

    store.setItem(OTHER_RUN_KEY, 'keep-other-run');
    store.setItem(DIFFICULTY_KEY, 'normal');
    const bestBefore = store.getItem(BEST_KEY);
    const second = await mountView(READY_HASH, store);
    discardButton(second.root)!.click();

    expect(textOf(second.root, 'status')).toBe('进行中');
    expect(textOf(second.root, 'score')).toBe('0');
    expect(textOf(second.root, 'lines')).toBe('0');
    expect(resumeButton(second.root)).toBeNull();
    expect(discardButton(second.root)).toBeNull();
    const replacement = readRun(store);
    expect(replacement).not.toBeNull();
    expect(replacement?.state.engine.status).toBe('running');
    expect(replacement?.state.engine.score).toBe(0);
    expect(replacement?.state.engine.lines).toBe(0);
    expect(store.getItem(OTHER_RUN_KEY)).toBe('keep-other-run');
    expect(store.getItem(BEST_KEY)).toBe(bestBefore);
  });

  it('self-heals a corrupt stored round and leaves every other key untouched', async () => {
    const running = new TetrisEngine({ rng: createSeededRng(11) });
    running.start();
    const runningSnapshot = running.snapshot();
    const corruptState = (overrides: Record<string, unknown> = {}) => ({
      engine: runningSnapshot,
      timing: { gravityClock: 0, softDropClock: 0 },
      difficulty: 'normal',
      roundSeed: 11,
      ...overrides,
    });
    const corruptEnvelope = (state: Record<string, unknown>) => ({
      version: 1,
      gameId: 'tetris',
      mode: 'normal',
      savedAt: 1,
      state,
    });
    const corruptStates: unknown[] = [
      '{not-json',
      corruptEnvelope(corruptState({ timing: { gravityClock: -5, softDropClock: 0 } })),
      corruptEnvelope(
        corruptState({
          engine: new TetrisEngine({ rng: createSeededRng(11) }).snapshot(),
        }),
      ),
      // Structurally invalid running engine snapshots: status, config, timing,
      // difficulty and seed all pass, so only validateTetrisEngineSnapshot can
      // reject these. Break the board shape and supply an invalid next piece.
      corruptEnvelope(
        corruptState({
          engine: { ...runningSnapshot, board: runningSnapshot.board.slice(1) },
        }),
      ),
      corruptEnvelope(
        corruptState({
          engine: { ...runningSnapshot, next: 'X' },
        }),
      ),
      // A null or missing RNG progress cannot be resumed exactly.
      corruptEnvelope(
        corruptState({
          engine: { ...runningSnapshot, rngState: null },
        }),
      ),
      corruptEnvelope(
        corruptState({
          engine: { ...runningSnapshot, rngState: undefined },
        }),
      ),
      // Invalid timing: non-object, non-number and negative clocks.
      corruptEnvelope(corruptState({ timing: null })),
      corruptEnvelope(corruptState({ timing: [] })),
      corruptEnvelope(corruptState({ timing: { gravityClock: '0', softDropClock: 0 } })),
      corruptEnvelope(corruptState({ timing: { gravityClock: 0, softDropClock: -5 } })),
      corruptEnvelope(corruptState({ timing: { gravityClock: 0, softDropClock: '0' } })),
      // Invalid difficulty tier: wrong type and unknown tier.
      corruptEnvelope(corruptState({ difficulty: 42 })),
      corruptEnvelope(corruptState({ difficulty: 'insane' })),
      // Difficulty tier disagrees with the stored engine configuration.
      corruptEnvelope(corruptState({ difficulty: 'hard' })),
      corruptEnvelope(corruptState({ difficulty: 'easy' })),
      // Invalid round seed: non-number, fractional, negative and above uint32.
      corruptEnvelope(corruptState({ roundSeed: '11' })),
      corruptEnvelope(corruptState({ roundSeed: 11.5 })),
      corruptEnvelope(corruptState({ roundSeed: -1 })),
      corruptEnvelope(corruptState({ roundSeed: 0x1_0000_0000 })),
    ];

    for (const corrupt of corruptStates) {
      const store = new MemoryStore();
      store.setItem(
        RUN_KEY,
        typeof corrupt === 'string' ? corrupt : JSON.stringify(corrupt),
      );
      store.setItem(OTHER_RUN_KEY, 'keep-snake');
      store.setItem(BEST_KEY, '77');
      store.setItem(DIFFICULTY_KEY, 'normal');
      const view = await mountView(READY_HASH, store);

      expect(store.getItem(RUN_KEY)).toBeNull();
      expect(store.getItem(OTHER_RUN_KEY)).toBe('keep-snake');
      expect(store.getItem(BEST_KEY)).toBe('77');
      expect(store.getItem(DIFFICULTY_KEY)).toBe('normal');
      expect(resumeButton(view.root)).toBeNull();
      expect(discardButton(view.root)).toBeNull();
      expect(primary(view.root).textContent?.trim()).toBe('开始游戏');
      primary(view.root).click();
      expect(textOf(view.root, 'status')).toBe('进行中');
      expect(readRun(store)?.state.engine.status).toBe('running');
      closeMounted();
    }
  });

  it('does not offer a daily save on another day or under the other mode and preserves the key', async () => {
    const dailyStore = new MemoryStore();
    const first = await mountView(SCORE_HASH, dailyStore, dailyStart());
    primary(first.root).click();
    sceneState.callbacks?.onAction('right');
    expect(readRun(dailyStore)?.mode).toBe('daily');
    expect(readRun(dailyStore)?.daily).toBe(DAILY_DATE);
    closeMounted();

    // Same daily mode and date offers the resume entry and restores the round.
    const sameDay = await mountView(READY_HASH, dailyStore, dailyStart());
    expect(resumeButton(sameDay.root)?.textContent?.trim()).toBe('继续上一局');
    resumeButton(sameDay.root)!.click();
    expect(textOf(sameDay.root, 'status')).toBe('进行中');
    expect(readRun(dailyStore)?.mode).toBe('daily');
    expect(readRun(dailyStore)?.daily).toBe(DAILY_DATE);
    closeMounted();

    const preservedDaily = dailyStore.getItem(RUN_KEY)!;
    const otherDay = await mountView(READY_HASH, dailyStore, {
      ...dailyStart(),
      daily: '1970-01-03',
    });
    expect(resumeButton(otherDay.root)).toBeNull();
    expect(discardButton(otherDay.root)).toBeNull();
    expect(primary(otherDay.root).textContent?.trim()).toBe('开始游戏');
    expect(dailyStore.getItem(RUN_KEY)).toBe(preservedDaily);
    closeMounted();

    // Opening the game normally does not resume or delete the daily round.
    const normal = await mountView(READY_HASH, dailyStore);
    expect(resumeButton(normal.root)).toBeNull();
    expect(discardButton(normal.root)).toBeNull();
    expect(primary(normal.root).textContent?.trim()).toBe('开始游戏');
    expect(dailyStore.getItem(RUN_KEY)).toBe(preservedDaily);
    closeMounted();

    // A normal save is likewise not resumed by a daily opening.
    const normalStore = new MemoryStore();
    const normalFirst = await mountView(READY_HASH, normalStore);
    primary(normalFirst.root).click();
    const normalRaw = normalStore.getItem(RUN_KEY)!;
    expect(readRun(normalStore)?.mode).toBe('normal');
    closeMounted();

    const dailyMismatch = await mountView(READY_HASH, normalStore, dailyStart());
    expect(resumeButton(dailyMismatch.root)).toBeNull();
    expect(discardButton(dailyMismatch.root)).toBeNull();
    expect(primary(dailyMismatch.root).textContent?.trim()).toBe('开始游戏');
    expect(normalStore.getItem(RUN_KEY)).toBe(normalRaw);
  });

  it('restores the stored difficulty tier and its best score when continuing', async () => {
    const store = new MemoryStore();
    const HARD_BEST_KEY = 'playground:v1:tetris.best.hard';
    store.setItem(DIFFICULTY_KEY, 'hard');
    store.setItem(HARD_BEST_KEY, '321');
    const first = await mountView(READY_HASH, store);
    expect(primary(first.root).textContent?.trim()).toBe('开始游戏');
    primary(first.root).click();
    expect(readRun(store)?.state.difficulty).toBe('hard');
    closeMounted();

    // The preference changes after the save; resuming must restore the round's tier.
    store.setItem(DIFFICULTY_KEY, 'easy');
    const second = await mountView(READY_HASH, store);
    expect(primary(second.root).textContent?.trim()).toBe('继续上一局');
    resumeButton(second.root)!.click();
    expect(textOf(second.root, 'status')).toBe('进行中');
    expect(textOf(second.root, 'best')).toBe('321');
    expect(
      second.root.querySelector<HTMLButtonElement>(
        '[data-testid="difficulty-selector"] button[data-difficulty="hard"]',
      )?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(readRun(store)?.state.difficulty).toBe('hard');

    // A settled hard round writes the hard tier's best score, not the preference's.
    playUntilGameOver(second);
    await flushBestScoreWrites();
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(Number(store.getItem(HARD_BEST_KEY))).toBeGreaterThanOrEqual(321);
  });

  it('clears tetris.run when switching difficulty and replaces it on an in-game restart', async () => {
    const store = new MemoryStore();
    const first = await mountView(SCORE_HASH, store);
    primary(first.root).click();
    for (let step = 0; step < 4; step += 1) {
      sceneState.callbacks?.onAction('right');
    }
    sceneState.callbacks?.onAction('hardDrop');
    expect(readRun(store)?.state.engine.score).toBe(100);

    // Restarting the live round clears the old score and writes the fresh round.
    sceneState.callbacks?.onAction('restart');
    expect(textOf(first.root, 'status')).toBe('进行中');
    expect(textOf(first.root, 'score')).toBe('0');
    expect(readRun(store)?.state.engine.score).toBe(0);
    expect(readRun(store)?.state.engine.status).toBe('running');

    // Switching tier drops the stored round and shows the plain ready entry again.
    difficultyButtonClick(first.root, 'hard');
    expect(textOf(first.root, 'status')).toBe('待开始');
    expect(readRun(store)).toBeNull();
    expect(resumeButton(first.root)).toBeNull();
    expect(discardButton(first.root)).toBeNull();
    expect(primary(first.root).textContent?.trim()).toBe('开始游戏');
    expect(store.getItem(DIFFICULTY_KEY)).toBe('hard');

    primary(first.root).click();
    expect(readRun(store)?.state.difficulty).toBe('hard');
    expect(textOf(first.root, 'status')).toBe('进行中');
  });

  it('never reads, writes or clears tetris.run for challenge and ghost rounds', async () => {
    const starts: ReadonlyArray<readonly [string, GameStart]> = [
      [
        'challenge',
        {
          seed: 7_777_001,
          config: { difficulty: 'normal' },
          challenge: { card: FRIEND_CARD },
        },
      ],
      [
        'ghost',
        {
          seed: 7_777_001,
          config: { difficulty: 'normal' },
          ghost: {} as NonNullable<GameStart['ghost']>,
        },
      ],
    ];

    for (const [label, start] of starts) {
      const store = new MemoryStore();
      store.setItem(RUN_KEY, `sentinel-${label}-save`);
      const view = await mountView(READY_HASH, store, start);
      expect(store.getItem(RUN_KEY), `${label} mount`).toBe(
        `sentinel-${label}-save`,
      );
      expect(resumeButton(view.root)).toBeNull();
      expect(discardButton(view.root)).toBeNull();

      primary(view.root).click();
      sceneState.callbacks?.onAction('right');
      sceneState.callbacks?.onAction('pause');
      sceneState.callbacks?.onAction('pause');
      sceneState.callbacks?.onAction('restart');
      difficultyButtonClick(view.root, 'hard');
      expect(store.getItem(RUN_KEY), `${label} actions`).toBe(
        `sentinel-${label}-save`,
      );
      closeMounted();

      // A gameover settlement must not clear the key either.
      const finished = await mountView(fullBoardHash(), store, start);
      expect(textOf(finished.root, 'overlay-kicker')).toBe('GAME OVER');
      expect(store.getItem(RUN_KEY), `${label} gameover`).toBe(
        `sentinel-${label}-save`,
      );
      closeMounted();
    }
  });

  it('keeps the resume and discard actions stacked, full-width and 44px tall at 320px', () => {
    // The ready action group is a single-column grid with a gap, and both
    // buttons fill their row and keep a 44px touch target, so on the
    // narrowest 320px screen the two resume choices cannot overlap.
    expect(TETRIS_CSS).toMatch(
      /\.tetris-overlay-actions\s*\{[^}]*display:\s*grid[^}]*gap:\s*10px/s,
    );
    expect(TETRIS_CSS).toMatch(
      /\.tetris-overlay-card \.tetris-overlay-actions \.tetris-overlay-discard\s*\{[^}]*width:\s*100%[^}]*min-height:\s*44px/s,
    );
    expect(TETRIS_CSS).toMatch(
      /\.tetris-overlay-card \.tetris-overlay-actions \.button\s*\{[^}]*width:\s*100%/s,
    );
  });

  it('removes the pagehide listener on destroy', async () => {
    const windowAdd = vi.spyOn(window, 'addEventListener');
    const windowRemove = vi.spyOn(window, 'removeEventListener');
    const baseline = listenerCount(windowAdd, windowRemove, 'pagehide');
    const view = await mountView(READY_HASH);
    expect(listenerCount(windowAdd, windowRemove, 'pagehide') - baseline).toBe(1);
    view.handle.destroy();
    expect(listenerCount(windowAdd, windowRemove, 'pagehide')).toBe(baseline);
    view.root.remove();
    mounted = null;
  });
});

function difficultyButtonClick(root: HTMLElement, tier: 'easy' | 'normal' | 'hard'): void {
  root
    .querySelector<HTMLButtonElement>(
      `[data-testid="difficulty-selector"] button[data-difficulty="${tier}"]`,
    )!
    .click();
}

describe('tetris keyboard closed loop', () => {
  function primary(root: HTMLElement): HTMLButtonElement {
    return root.querySelector<HTMLButtonElement>(
      '[data-testid="overlay"] [data-action="primary"]',
    )!;
  }

  it('renders every control-panel keycap from the shared Tetris contract', async () => {
    const view = await mountView(READY_HASH);
    const kbds = [
      ...view.root.querySelectorAll<HTMLElement>('.control-list kbd'),
    ];
    const sharedKeycaps = new Map(
      keyboardKeycapsFor('tetris').map(({ code, keycap }) => [code, keycap]),
    );
    expect(kbds.length).toBeGreaterThan(0);
    for (const kbd of kbds) {
      const code = kbd.dataset.code ?? '';
      expect(sharedKeycaps.has(code), code).toBe(true);
      expect(kbd.textContent?.trim(), code).toBe(
        keyboardKeycapFor('tetris', code),
      );
      expect(kbd.textContent?.trim(), code).toBe(sharedKeycaps.get(code));
    }
    expect(kbds.map((kbd) => kbd.dataset.code)).toEqual([
      'ArrowLeft',
      'ArrowRight',
      'KeyA',
      'KeyD',
      'ArrowUp',
      'KeyW',
      'ArrowDown',
      'KeyS',
      'Space',
      'KeyP',
      'Escape',
      'KeyR',
    ]);
    // Only the <kbd> keycaps are driven by the shared contract; the adjacent
    // <dd> action labels stay the view's local copy so the panel's visible
    // wording is unchanged. Enter is bound by the shared table and handled by
    // the scene, but is intentionally omitted from the panel's displayed
    // control list.
    const rendered = new Set(kbds.map((kbd) => kbd.dataset.code));
    const sharedCodes = keyboardKeycapsFor('tetris').map(({ code }) => code);
    expect(sharedCodes).toContain('Enter');
    expect(rendered.has('Enter')).toBe(false);
    expect(
      sharedCodes
        .filter((code) => code !== 'Enter')
        .every((code) => rendered.has(code)),
    ).toBe(true);
    expect(rendered.size).toBe(sharedCodes.length - 1);
  });

  it('walks ready → start → move → pause/continue → gameover → replay from the keyboard', async () => {
    const view = await mountView(`${READY_HASH}&piece=T`);
    const readyPrimary = primary(view.root);
    expect(textOf(view.root, 'status')).toBe('待开始');
    expect(readyPrimary.textContent?.trim()).toBe('开始游戏');
    expect(document.activeElement).toBe(readyPrimary);

    // Ready -> start with Enter; the ready primary owns focus natively.
    const startKey = pressNativeButton(readyPrimary, 'Enter');
    expect(startKey.defaultPrevented).toBe(false);
    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(announcerOf(view.root).textContent).toBe('游戏开始');
    expect(
      view.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(
      document.activeElement?.closest('[data-testid="overlay"]'),
    ).toBeNull();

    // A valid gameplay action while running.
    const engine = sceneState.engine as TetrisEngine;
    const beforeLeft = engine.state.active!.x;
    sceneState.callbacks?.onAction('left');
    expect(engine.state.active?.x).toBe(beforeLeft - 1);
    expect(textOf(view.root, 'status')).toBe('进行中');

    // Pause focuses the visible continue action, which Space activates.
    sceneState.callbacks?.onAction('pause');
    expect(textOf(view.root, 'status')).toBe('已暂停');
    expect(announcerOf(view.root).textContent).toBe('游戏已暂停');
    const continuePrimary = primary(view.root);
    expect(continuePrimary.textContent?.trim()).toBe('继续游戏');
    expect(document.activeElement).toBe(continuePrimary);
    const continueKey = pressNativeButton(continuePrimary, 'Space');
    expect(continueKey.defaultPrevented).toBe(false);
    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(announcerOf(view.root).textContent).toBe('游戏继续');
    expect(
      view.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(
      document.activeElement?.closest('[data-testid="overlay"]'),
    ).toBeNull();

    // Finish the round and land on the settlement primary.
    playUntilGameOver(view);
    expect(textOf(view.root, 'status')).toBe('已结束');
    expect(announcerOf(view.root).textContent).toBe('游戏结束');
    const replay = primary(view.root);
    expect(replay.textContent?.trim()).toBe('再来一局');
    expect(document.activeElement).toBe(replay);

    // Settlement actions are focusable and activate with the keyboard.
    const save = saveButtons(view.root)[0] as HTMLButtonElement;
    expect(save).toBeDefined();
    save.focus();
    expect(document.activeElement).toBe(save);
    const saveKey = pressNativeButton(save, 'Enter');
    expect(saveKey.defaultPrevented).toBe(false);
    await vi.waitFor(() =>
      expect(announcerOf(view.root).textContent).toBe('战报已保存'),
    );

    // Focus returns to 再来一局 and Enter restarts the round.
    replay.focus();
    expect(document.activeElement).toBe(replay);
    const replayKey = pressNativeButton(replay, 'Enter');
    expect(replayKey.defaultPrevented).toBe(false);
    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(
      view.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(
      document.activeElement?.closest('[data-testid="overlay"]'),
    ).toBeNull();
  });

  it('announces a restart from pause instead of resuming the old round', async () => {
    const view = await mountView(`${READY_HASH}&piece=T`);
    sceneState.callbacks?.onAction('primary');
    expect(textOf(view.root, 'status')).toBe('进行中');
    sceneState.callbacks?.onAction('pause');
    expect(textOf(view.root, 'status')).toBe('已暂停');
    expect(announcerOf(view.root).textContent).toBe('游戏已暂停');

    sceneState.callbacks?.onAction('restart');
    expect(textOf(view.root, 'status')).toBe('进行中');
    expect(announcerOf(view.root).textContent).toBe('游戏重新开始');
  });

  it('routes scene primary actions through start, resume, continue and replay', async () => {
    const closeMountedView = (): void => {
      mounted?.handle.destroy();
      mounted?.root.remove();
      mounted = null;
    };
    const store = new MemoryStore();
    const first = await mountView(`${READY_HASH}&piece=T`, store);
    const readyPrimary = primary(first.root);
    expect(readyPrimary.textContent?.trim()).toBe('开始游戏');
    expect(document.activeElement).toBe(readyPrimary);

    sceneState.callbacks?.onAction('primary');
    expect(textOf(first.root, 'status')).toBe('进行中');
    expect(announcerOf(first.root).textContent).toBe('游戏开始');
    expect(
      first.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(
      document.activeElement?.closest('[data-testid="overlay"]'),
    ).toBeNull();

    sceneState.callbacks?.onAction('pause');
    const pausedPrimary = primary(first.root);
    expect(textOf(first.root, 'status')).toBe('已暂停');
    expect(pausedPrimary.textContent?.trim()).toBe('继续游戏');
    expect(document.activeElement).toBe(pausedPrimary);
    sceneState.callbacks?.onAction('primary');
    expect(textOf(first.root, 'status')).toBe('进行中');
    expect(announcerOf(first.root).textContent).toBe('游戏继续');
    expect(
      first.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(
      document.activeElement?.closest('[data-testid="overlay"]'),
    ).toBeNull();
    closeMountedView();

    const resumed = await mountView(READY_HASH, store);
    const resumePrimary = primary(resumed.root);
    expect(resumePrimary.textContent?.trim()).toBe('继续上一局');
    expect(document.activeElement).toBe(resumePrimary);
    sceneState.callbacks?.onAction('primary');
    expect(textOf(resumed.root, 'status')).toBe('进行中');
    expect(announcerOf(resumed.root).textContent).toBe('游戏继续');
    expect(resumed.root.querySelector('[data-testid="run-resume"]')).toBeNull();
    expect(
      document.activeElement?.closest('[data-testid="overlay"]'),
    ).toBeNull();

    playUntilGameOver(resumed);
    const replay = primary(resumed.root);
    expect(textOf(resumed.root, 'status')).toBe('已结束');
    expect(replay.textContent?.trim()).toBe('再来一局');
    expect(document.activeElement).toBe(replay);
    sceneState.callbacks?.onAction('primary');
    expect(textOf(resumed.root, 'status')).toBe('进行中');
    expect(announcerOf(resumed.root).textContent).toBe('游戏重新开始');
    expect(
      resumed.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(
      document.activeElement?.closest('[data-testid="overlay"]'),
    ).toBeNull();
  });
});

describe('tetris gamepad input', () => {
  const GAMEPAD_HASH = '#/games/tetris?debug=1&piece=T';
  const DUEL_GAMEPAD_HASH = '#/games/tetris?debug=1&seed=37';
  const DUEL_FIXED_HASH = '#/games/tetris?debug=1&seed=37&ticks=3';

  interface GamepadDuelApi {
    readonly gameId: 'tetris';
    readonly getDuelState: () => TetrisDuelSnapshot | null;
  }

  function hintElements(root: HTMLElement): HTMLElement[] {
    return [
      ...root.querySelectorAll<HTMLElement>('[data-testid="gamepad-hint"]'),
    ];
  }

  function duelState(): TetrisDuelSnapshot {
    const api = (window as unknown as { __playground?: GamepadDuelApi })
      .__playground;
    const state = api?.getDuelState();
    if (!state) {
      throw new Error('a duel should be active');
    }
    return state;
  }

  function startDuel(view: MountedView): void {
    const entry = view.root.querySelector<HTMLButtonElement>(
      `[data-testid="${DUEL_TEST_IDS.start}"]`,
    );
    if (!entry) {
      throw new Error('the duel entry should exist');
    }
    entry.click();
  }

  function duelKeyDown(code: string): void {
    sceneState.config?.onKeyDown?.(
      new KeyboardEvent('keydown', {
        code,
        bubbles: true,
        cancelable: true,
      }),
    );
  }

  function advanceDuelMs(total: number, step = 50): void {
    let elapsed = 0;
    while (elapsed < total) {
      const delta = Math.min(step, total - elapsed);
      sceneState.config?.onUpdate?.(1_000 + elapsed, delta);
      elapsed += delta;
    }
  }

  it('renders no hint without a gamepad runtime', async () => {
    const view = await mountView(GAMEPAD_HASH);
    expect(hintElements(view.root)).toEqual([]);
  });

  it('renders one hint while a gamepad is connected and removes it on disconnect', async () => {
    const gamepad = new FakeGamepadRuntime();
    const view = await mountGamepadView(GAMEPAD_HASH, gamepad);
    expect(gamepad.subscribeCalls).toBe(1);
    expect(gamepad.subscribeOptions).toEqual({ gameId: 'tetris' });
    expect(hintElements(view.root)).toEqual([]);

    gamepad.connect(0);
    const hints = hintElements(view.root);
    expect(hints).toHaveLength(1);
    expect(hints[0]?.textContent).toBe(gamepadHintFor('tetris'));
    expect(hints[0]?.closest('.tetris-panel')).not.toBeNull();
    expect(hints[0]?.previousElementSibling?.classList.contains('tetris-hint')).toBe(
      true,
    );

    gamepad.connect(1);
    expect(hintElements(view.root)).toHaveLength(1);
    gamepad.disconnect(0);
    expect(hintElements(view.root)).toHaveLength(1);
    gamepad.disconnect(1);
    expect(hintElements(view.root)).toEqual([]);

    gamepad.connect(4);
    expect(hintElements(view.root)).toHaveLength(1);
    view.handle.destroy();
    expect(hintElements(view.root)).toEqual([]);
    expect(gamepad.unsubscribeCalls).toBe(1);
    expect(gamepad.destroyCalls).toBe(0);
  });

  it('shows the hint for a controller already connected when the view subscribes', async () => {
    const gamepad = new FakeGamepadRuntime();
    gamepad.connect(0);
    const view = await mountGamepadView(GAMEPAD_HASH, gamepad);
    expect(hintElements(view.root)).toHaveLength(1);
    expect(hintElements(view.root)[0]?.textContent).toBe(
      gamepadHintFor('tetris'),
    );
  });

  it('maps directions, A, Y and Start to the same single-player actions as the keyboard', async () => {
    const gamepad = new FakeGamepadRuntime();
    const view = await mountGamepadView(GAMEPAD_HASH, gamepad);
    gamepad.connect(0);
    const engine = sceneState.engine as TetrisEngine;
    expect(engine.state.status).toBe('ready');
    expect(textOf(view.root, 'status')).toBe('待开始');

    // A mirrors Space on READY: start the round.
    gamepad.press(0, 'primary');
    expect(engine.state.status).toBe('running');
    expect(textOf(view.root, 'status')).toBe('进行中');
    gamepad.release(0, 'primary');

    // Directions mirror the arrow keys; the tap edge does not repeat them.
    const startX = engine.state.active?.x ?? 0;
    gamepad.press(0, 'left');
    expect(engine.state.active?.x).toBe(startX - 1);
    gamepad.press(0, 'right');
    expect(engine.state.active?.x).toBe(startX);
    const startRotation = engine.state.active?.rotation ?? 0;
    gamepad.press(0, 'up');
    expect(engine.state.active?.rotation).not.toBe(startRotation);

    // Start mirrors P / Escape: toggle pause and continue.
    gamepad.press(0, 'pause');
    expect(engine.state.status).toBe('paused');
    expect(textOf(view.root, 'status')).toBe('已暂停');
    gamepad.release(0, 'pause');
    gamepad.press(0, 'pause');
    expect(engine.state.status).toBe('running');
    expect(textOf(view.root, 'status')).toBe('进行中');
    gamepad.release(0, 'pause');

    // A mirrors Space while playing: hard drop locks the piece.
    const beforeDrop = JSON.stringify(engine.state);
    gamepad.press(0, 'primary');
    expect(JSON.stringify(engine.state)).not.toBe(beforeDrop);
    expect(engine.state.board.flat().some((cell) => cell !== null)).toBe(true);

    // Y mirrors R: restart the round with an empty board.
    gamepad.press(0, 'restart');
    expect(engine.state.status).toBe('running');
    expect(engine.state.board.flat().every((cell) => cell === null)).toBe(true);
  });

  it('holds soft drop on down press and releases it on release and disconnect', async () => {
    const gamepad = new FakeGamepadRuntime();
    const view = await mountGamepadView(GAMEPAD_HASH, gamepad);
    gamepad.connect(0);
    gamepad.press(0, 'primary');
    const engine = sceneState.engine as TetrisEngine;
    const scene = sceneState.scene;
    if (!scene) {
      throw new Error('the scene should be mounted');
    }
    scene.setGamepadSoftDrop.mockClear();
    const startY = engine.state.active?.y ?? 0;

    gamepad.press(0, 'down');
    expect(scene.setGamepadSoftDrop.mock.calls).toEqual([[true]]);
    expect(engine.state.active?.y).toBe(startY + 1);

    gamepad.release(0, 'down');
    expect(scene.setGamepadSoftDrop.mock.calls).toEqual([[true], [false]]);

    gamepad.press(0, 'down');
    expect(scene.setGamepadSoftDrop).toHaveBeenLastCalledWith(true);
    gamepad.disconnect(0);
    expect(scene.setGamepadSoftDrop).toHaveBeenLastCalledWith(false);
    expect(hintElements(view.root)).toEqual([]);
  });

  it('hands a held single-player soft drop to the next controller on disconnect', async () => {
    const gamepad = new FakeGamepadRuntime();
    const view = await mountGamepadView(GAMEPAD_HASH, gamepad);
    gamepad.connect(5);
    gamepad.connect(2);
    gamepad.press(5, 'primary');
    gamepad.release(5, 'primary');
    const engine = sceneState.engine as TetrisEngine;
    const scene = sceneState.scene;
    if (!scene) {
      throw new Error('the scene should be mounted');
    }
    expect(engine.state.status).toBe('running');

    // Both pads hold down, but only the seated first pad (5) drives soft drop.
    gamepad.press(5, 'down');
    gamepad.press(2, 'down');
    expect(scene.setGamepadSoftDrop).toHaveBeenLastCalledWith(true);
    scene.setGamepadSoftDrop.mockClear();
    const beforeDisconnect = engine.state.active?.y ?? 0;

    // Disconnecting the seated pad releases its drop, then the still-held pad
    // (2) takes the seat and resumes both the scene hold and the drop.
    gamepad.disconnect(5);
    expect(scene.setGamepadSoftDrop.mock.calls).toEqual([[false], [true]]);
    expect(scene.setGamepadSoftDrop).toHaveBeenLastCalledWith(true);
    expect(engine.state.active?.y).toBe(beforeDisconnect + 1);

    // Later runtime ticks keep reaching the scene while the new seat holds it.
    scene.update.mockClear();
    sceneState.config?.onUpdate?.(1_000, 45);
    expect(scene.update).toHaveBeenCalledWith(1_000, 45);

    gamepad.release(2, 'down');
    expect(scene.setGamepadSoftDrop).toHaveBeenLastCalledWith(false);
    expect(hintElements(view.root)).toHaveLength(1);
  });

  it('consumes only the first connected controller in single-player', async () => {
    const gamepad = new FakeGamepadRuntime();
    const view = await mountGamepadView(GAMEPAD_HASH, gamepad);
    gamepad.connect(5);
    gamepad.connect(2);
    const engine = sceneState.engine as TetrisEngine;

    gamepad.press(2, 'primary');
    gamepad.press(2, 'pause');
    expect(engine.state.status).toBe('ready');
    expect(textOf(view.root, 'status')).toBe('待开始');

    gamepad.press(5, 'primary');
    expect(engine.state.status).toBe('running');
    const startX = engine.state.active?.x ?? 0;
    gamepad.press(2, 'left');
    expect(engine.state.active?.x).toBe(startX);
    gamepad.press(5, 'left');
    expect(engine.state.active?.x).toBe(startX - 1);

    // After the first controller disconnects, the next connected one takes over.
    gamepad.disconnect(5);
    gamepad.press(2, 'right');
    expect(engine.state.active?.x).toBe(startX);
  });

  it('dispatches no keyboard or click event, adds no storage key and makes no request', async () => {
    const gamepad = new FakeGamepadRuntime();
    const store = new TrackingStore();
    const fetchSpy =
      typeof globalThis.fetch === 'function'
        ? vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network'))
        : null;
    const view = await mountGamepadView(GAMEPAD_HASH, gamepad, store);
    gamepad.connect(0);
    const dispatchSpy = vi.spyOn(EventTarget.prototype, 'dispatchEvent');
    const clickSpy = vi.spyOn(HTMLButtonElement.prototype, 'click');

    gamepad.press(0, 'primary');
    expect(textOf(view.root, 'status')).toBe('进行中');
    gamepad.release(0, 'primary');
    gamepad.press(0, 'left');
    gamepad.press(0, 'right');
    gamepad.press(0, 'up');
    gamepad.press(0, 'down');
    gamepad.release(0, 'down');
    gamepad.press(0, 'pause');
    gamepad.release(0, 'pause');
    gamepad.press(0, 'pause');
    gamepad.release(0, 'pause');
    gamepad.press(0, 'primary');
    gamepad.press(0, 'restart');

    const dispatched = dispatchSpy.mock.calls.map(([event]) => event);
    expect(dispatched.some((event) => event instanceof KeyboardEvent)).toBe(false);
    expect(
      dispatched.some(
        (event) => event instanceof MouseEvent && event.type === 'click',
      ),
    ).toBe(false);
    expect(clickSpy).not.toHaveBeenCalled();
    expect(fetchSpy?.mock.calls ?? []).toEqual([]);
    expect([...store.written].every((key) =>
      [
        'playground:v1:tetris.run',
        'playground:v1:tetris.best.normal',
        'playground:v1:tetris.difficulty',
      ].includes(key),
    )).toBe(true);
    expect(store.written.has('playground:v1:tetris.run')).toBe(true);
  });

  it('stops responding and ignores stale events after destroy', async () => {
    const gamepad = new FakeGamepadRuntime();
    const view = await mountGamepadView(GAMEPAD_HASH, gamepad);
    gamepad.connect(0);
    gamepad.press(0, 'primary');
    const engine = sceneState.engine as TetrisEngine;
    expect(engine.state.status).toBe('running');
    const before = JSON.stringify(engine.state);

    view.handle.destroy();
    mounted = null;
    expect(gamepad.unsubscribeCalls).toBe(1);
    expect(hintElements(view.root)).toEqual([]);
    gamepad.deliverRaw({
      type: 'action',
      index: 0,
      action: 'left',
      phase: 'press',
      pressed: true,
    });
    gamepad.deliverRaw({
      type: 'connection',
      index: 0,
      connected: false,
      connectedIndices: [],
    });
    expect(JSON.stringify(engine.state)).toBe(before);
    expect(hintElements(view.root)).toEqual([]);
    view.root.remove();
  });

  it('seats two duel gamepads by connection order and keeps Start / Y shared', async () => {
    const gamepad = new FakeGamepadRuntime();
    const view = await mountGamepadView(DUEL_GAMEPAD_HASH, gamepad);
    gamepad.connect(5);
    gamepad.connect(2);
    startDuel(view);

    const opening = duelState();
    const p1X = opening.player1.active?.x ?? 0;
    const p2X = opening.player2.active?.x ?? 0;
    gamepad.press(5, 'left');
    gamepad.press(2, 'right');
    let state = duelState();
    expect(state.player1.active?.x).toBe(p1X - 1);
    expect(state.player2.active?.x).toBe(p2X + 1);

    gamepad.press(5, 'up');
    gamepad.press(2, 'up');
    state = duelState();
    expect(state.player1.active?.rotation).toBe(1);
    expect(state.player2.active?.rotation).toBe(1);

    const p2BeforeDrop = state.player2;
    gamepad.press(5, 'primary');
    state = duelState();
    expect(state.player1.board.flat().some((cell) => cell !== null)).toBe(true);
    expect(state.player2).toEqual(p2BeforeDrop);
    gamepad.press(2, 'primary');
    expect(duelState().player2.board.flat().some((cell) => cell !== null)).toBe(
      true,
    );

    // Start from either controller toggles pause for the shared duel.
    gamepad.press(5, 'pause');
    expect(duelState().status).toBe('paused');
    gamepad.press(2, 'pause');
    expect(duelState().status).toBe('running');

    // Y from either controller restarts both seats.
    gamepad.press(2, 'restart');
    state = duelState();
    expect(state.status).toBe('running');
    expect(state.player1.board.flat().every((cell) => cell === null)).toBe(true);
    expect(state.player2.board.flat().every((cell) => cell === null)).toBe(true);
    expect(hintElements(view.root)).toHaveLength(1);
  });

  it('keeps player 2 on the keyboard when only one duel gamepad is connected', async () => {
    const gamepad = new FakeGamepadRuntime();
    const view = await mountGamepadView(DUEL_GAMEPAD_HASH, gamepad);
    gamepad.connect(7);
    startDuel(view);

    const opening = duelState();
    const p1X = opening.player1.active?.x ?? 0;
    const p2X = opening.player2.active?.x ?? 0;
    gamepad.press(7, 'left');
    let state = duelState();
    expect(state.player1.active?.x).toBe(p1X - 1);
    expect(state.player2.active?.x).toBe(p2X);

    duelKeyDown('KeyA');
    duelKeyDown('KeyW');
    duelKeyDown('KeyS');
    state = duelState();
    expect(state.player2.active?.x).toBe(p2X - 1);
    expect(state.player2.active?.rotation).toBe(1);
    expect(state.player2.softDropHeld).toBe(true);
    sceneState.config?.onKeyUp?.(
      new KeyboardEvent('keyup', { code: 'KeyS', bubbles: true }),
    );
    expect(duelState().player2.softDropHeld).toBe(false);

    // Keyboard player-1 controls still work alongside the gamepad.
    duelKeyDown('ArrowRight');
    expect(duelState().player1.active?.x).toBe(p1X);
  });

  it('holds each duel seat soft drop across fixed ticks and stops it on release', async () => {
    const gamepad = new FakeGamepadRuntime();
    const view = await mountGamepadView(DUEL_FIXED_HASH, gamepad);
    gamepad.connect(0);
    gamepad.connect(1);
    startDuel(view);
    const opening = duelState();
    const p1Y = opening.player1.active?.y ?? 0;
    const p2Y = opening.player2.active?.y ?? 0;

    gamepad.press(0, 'down');
    gamepad.press(1, 'down');
    sceneState.config?.onUpdate?.(0, 16);
    let state = duelState();
    expect(state.player1.active?.y).toBe(p1Y + 1);
    expect(state.player2.active?.y).toBe(p2Y + 1);

    // Restart re-arms the fixed-tick seam; only the still-held first pad drops.
    const restart = view.root.querySelector<HTMLButtonElement>(
      `[data-testid="${DUEL_TEST_IDS.restart}"]`,
    );
    if (!restart) {
      throw new Error('the duel restart button should exist');
    }
    restart.click();
    gamepad.release(0, 'down');
    gamepad.release(1, 'down');
    gamepad.press(0, 'down');
    sceneState.config?.onUpdate?.(0, 16);
    state = duelState();
    expect(state.player1.active?.y).toBe(1);
    expect(state.player2.active?.y).toBe(0);
  });

  it('moves a held duel soft drop to the remaining pad when the first disconnects', async () => {
    const gamepad = new FakeGamepadRuntime();
    const view = await mountGamepadView(DUEL_GAMEPAD_HASH, gamepad);
    gamepad.connect(0);
    gamepad.connect(1);
    startDuel(view);
    gamepad.press(0, 'down');
    gamepad.press(1, 'down');
    let state = duelState();
    expect(state.player1.softDropHeld).toBe(true);
    expect(state.player2.softDropHeld).toBe(true);

    // Pad 0 leaves, so pad 1 moves from player 2's seat to player 1's seat.
    // Its still-held down must release player 2 and re-press for player 1.
    gamepad.disconnect(0);
    state = duelState();
    expect(state.player1.softDropHeld).toBe(true);
    expect(state.player2.softDropHeld).toBe(false);

    // Releasing the re-seated pad stops the new seat.
    gamepad.release(1, 'down');
    state = duelState();
    expect(state.player1.softDropHeld).toBe(false);
    expect(state.player2.softDropHeld).toBe(false);
  });

  it('stops one duel seat soft drop without affecting the other seat', async () => {
    const gamepad = new FakeGamepadRuntime();
    const view = await mountGamepadView(DUEL_GAMEPAD_HASH, gamepad);
    gamepad.connect(0);
    gamepad.connect(1);
    startDuel(view);
    const opening = duelState();
    const p1Y = opening.player1.active?.y ?? 0;
    const p2Y = opening.player2.active?.y ?? 0;

    gamepad.press(0, 'down');
    gamepad.press(1, 'down');
    advanceDuelMs(120);
    let state = duelState();
    expect(state.player1.active?.y).toBe(p1Y + 2);
    expect(state.player2.active?.y).toBe(p2Y + 2);

    gamepad.release(0, 'down');
    advanceDuelMs(120);
    state = duelState();
    expect(state.player1.active?.y).toBe(p1Y + 2);
    expect(state.player2.active?.y).toBe(p2Y + 5);
  });

  it('does not write storage or dispatch keyboard / click events during a gamepad duel', async () => {
    const gamepad = new FakeGamepadRuntime();
    const store = new TrackingStore();
    const view = await mountGamepadView(DUEL_GAMEPAD_HASH, gamepad, store);
    gamepad.connect(0);
    gamepad.connect(1);
    startDuel(view);
    const dispatchSpy = vi.spyOn(EventTarget.prototype, 'dispatchEvent');
    const clickSpy = vi.spyOn(HTMLButtonElement.prototype, 'click');

    gamepad.press(0, 'left');
    gamepad.press(1, 'right');
    gamepad.press(0, 'up');
    gamepad.press(1, 'primary');
    gamepad.press(0, 'pause');
    gamepad.press(1, 'pause');
    gamepad.press(0, 'restart');

    const dispatched = dispatchSpy.mock.calls.map(([event]) => event);
    expect(dispatched.some((event) => event instanceof KeyboardEvent)).toBe(false);
    expect(
      dispatched.some(
        (event) => event instanceof MouseEvent && event.type === 'click',
      ),
    ).toBe(false);
    expect(clickSpy).not.toHaveBeenCalled();
    expect([...store.written]).toEqual([]);
  });
});

describe('tetris duel view', () => {
  const DUEL_HASH = '#/games/tetris?debug=1&seed=37';
  const DUEL_SEED = 37;

  interface DuelDebugApi {
    readonly gameId: 'tetris';
    readonly getState: () => TetrisEngineSnapshot;
    readonly getDuelState: () => TetrisDuelSnapshot | null;
  }

  function playground(): DuelDebugApi {
    const api = (window as unknown as { __playground?: DuelDebugApi })
      .__playground;
    if (!api) {
      throw new Error('the debug seam should be installed');
    }
    return api;
  }

  function duelState(): TetrisDuelSnapshot {
    const state = playground().getDuelState();
    if (!state) {
      throw new Error('a duel should be active');
    }
    return state;
  }

  function closeMounted(): void {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
  }

  function button(root: HTMLElement, testId: string): HTMLButtonElement {
    const element = root.querySelector<HTMLButtonElement>(
      `[data-testid="${testId}"]`,
    );
    if (!element) {
      throw new Error(`Expected [data-testid="${testId}"]`);
    }
    return element;
  }

  function gameRoot(root: HTMLElement): HTMLElement {
    const element = root.querySelector<HTMLElement>(
      '[data-testid="tetris-game"]',
    );
    if (!element) {
      throw new Error('the tetris root should exist');
    }
    return element;
  }

  function duelEntry(root: HTMLElement): HTMLElement {
    const element = root.querySelector<HTMLElement>(`.${DUEL_CLASS_NAMES.entry}`);
    if (!element) {
      throw new Error('the duel entry should exist');
    }
    return element;
  }

  function keyDown(code: string, init: KeyboardEventInit = {}): void {
    sceneState.config?.onKeyDown?.(
      new KeyboardEvent('keydown', {
        code,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  }

  function keyUp(code: string): void {
    sceneState.config?.onKeyUp?.(
      new KeyboardEvent('keyup', { code, bubbles: true, cancelable: true }),
    );
  }

  function advanceMs(total: number, step = 50): void {
    let elapsed = 0;
    while (elapsed < total) {
      const delta = Math.min(step, total - elapsed);
      sceneState.config?.onUpdate?.(1_000 + elapsed, delta);
      elapsed += delta;
    }
  }

  function emptyRow(): string {
    return '.'.repeat(WIDTH);
  }

  function emptyBoardParam(): string {
    return Array.from({ length: HEIGHT }, () => emptyRow()).join('/');
  }

  function bottomGapBoardParam(): string {
    const bottom = `${'I'.repeat(WIDTH - 2)}..`;
    return [
      ...Array.from({ length: HEIGHT - 1 }, () => emptyRow()),
      bottom,
    ].join('/');
  }

  function fullBoardParam(): string {
    return Array.from({ length: HEIGHT }, () => 'T'.repeat(WIDTH)).join('/');
  }

  function debugBoardCells(param: string): (TetrominoType | null)[][] {
    return param
      .split('/')
      .map((row) =>
        [...row].map((cell) =>
          cell === '.' ? null : (cell as TetrominoType),
        ),
      );
  }

  function startDuel(view: MountedView): void {
    button(view.root, DUEL_TEST_IDS.start).click();
  }

  function randomForSeed(seed: number): number {
    return (((Date.now() ^ seed) >>> 0) + 0.5) / 0xffffffff;
  }

  function duelOpening(seed: number): TetrisDuelSnapshot {
    const duel = new TetrisDuel({ seed });
    duel.start();
    return duel.snapshot();
  }

  function fixedTickDuel(ticks = 50): TetrisDuelSnapshot {
    const duel = new TetrisDuel({
      seed: DUEL_SEED,
      initialPiece: { player1: 'T', player2: 'T' },
      nextQueue: { player1: ['O'], player2: ['I'] },
    });
    duel.start();
    for (let tick = 0; tick < ticks; tick += 1) {
      duel.step();
    }
    return duel.snapshot();
  }

  it('shows the ordinary entry and starts a fixed-seed duel', async () => {
    const view = await mountView(DUEL_HASH);
    const entry = button(view.root, DUEL_TEST_IDS.start);
    expect(entry.textContent).toBe(DUEL_ENTRY_LABEL);
    expect(entry.classList.contains(DUEL_CLASS_NAMES.start)).toBe(true);
    expect(entry.closest(`.${DUEL_CLASS_NAMES.entry}`)).not.toBeNull();
    expect(entry.hidden).toBe(false);
    expect(playground().getDuelState()).toBeNull();

    entry.click();
    const state = duelState();
    const expected = new TetrisDuel({ seed: DUEL_SEED });
    expected.start();
    expect(state).toEqual(expected.snapshot());
    expect(state.status).toBe('running');
    expect(textOf(view.root, DUEL_TEST_IDS.player1Label)).toBe(
      DUEL_PLAYER_LABELS.player1,
    );
    expect(textOf(view.root, DUEL_TEST_IDS.player2Label)).toBe(
      DUEL_PLAYER_LABELS.player2,
    );
    expect(textOf(view.root, DUEL_TEST_IDS.player1Score)).toBe('0');
    expect(textOf(view.root, DUEL_TEST_IDS.player2Score)).toBe('0');
    expect(textOf(view.root, 'duel-player1-lines')).toBe('0');
    expect(textOf(view.root, 'duel-player2-lines')).toBe('0');
    expect(textOf(view.root, 'duel-player1-next')).toBe(state.player1.next);
    expect(textOf(view.root, 'duel-player2-next')).toBe(state.player2.next);
    expect(
      view.root.querySelector<HTMLElement>(
        `[data-testid="${DUEL_TEST_IDS.hud}"]`,
      )?.hidden,
    ).toBe(false);
    expect(
      view.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(
      view.root.querySelector<HTMLElement>(
        `[data-testid="${DUEL_TEST_IDS.overlay}"]`,
      )?.hidden,
    ).toBe(true);
    expect(button(view.root, DUEL_TEST_IDS.pause).textContent).toBe('暂停');
    expect(gameRoot(view.root).dataset.status).toBe('running');
  });

  it('pins both openings with p1Board/p2Board, pieces and next queues', async () => {
    const p1Board = bottomGapBoardParam();
    const p2Board = emptyBoardParam();
    const hash = `${DUEL_HASH}&p1Board=${p1Board}&p2Board=${p2Board}` +
      '&p1Piece=O&p2Piece=T&p1Next=T,O&p2Next=Z,J';
    const view = await mountView(hash);
    startDuel(view);
    const state = duelState();
    const expected = new TetrisDuel({
      seed: DUEL_SEED,
      initialBoard: { player1: debugBoardCells(p1Board) },
      initialPiece: { player1: 'O', player2: 'T' },
      nextQueue: { player1: ['T', 'O'], player2: ['Z', 'J'] },
    });
    expected.start();
    expect(state).toEqual(expected.snapshot());
    expect(state.player1.active?.type).toBe('O');
    expect(state.player1.next).toBe('T');
    expect(state.player2.active?.type).toBe('T');
    expect(state.player2.next).toBe('Z');
    expect(state.player1.board).toEqual(debugBoardCells(p1Board));
    expect(state.player2.board).toEqual(debugBoardCells(p2Board));
    expect(textOf(view.root, 'duel-player1-next')).toBe('T');
    expect(textOf(view.root, 'duel-player2-next')).toBe('Z');

    const opening = JSON.stringify(state);
    closeMounted();
    const second = await mountView(hash);
    startDuel(second);
    expect(JSON.stringify(duelState())).toBe(opening);
  });

  it('routes player 1 arrows/Space and player 2 WASD/Enter through the scene', async () => {
    const view = await mountView(
      `${DUEL_HASH}&p1Piece=T&p2Piece=T&p1Next=O&p2Next=I`,
    );
    startDuel(view);
    const opening = duelState();
    const p1Start = opening.player1.active!;
    const p2Start = opening.player2.active!;

    keyDown('ArrowLeft');
    let state = duelState();
    expect(state.player1.active?.x).toBe(p1Start.x - 1);
    expect(state.player2.active).toEqual(p2Start);
    keyDown('ArrowRight');
    expect(duelState().player1.active?.x).toBe(p1Start.x);
    keyDown('ArrowUp');
    state = duelState();
    expect(state.player1.active?.rotation).toBe((p1Start.rotation + 1) % 4);
    expect(state.player2.active).toEqual(p2Start);

    const p1BeforeP2 = state.player1;
    keyDown('KeyA');
    state = duelState();
    expect(state.player2.active?.x).toBe(p2Start.x - 1);
    expect(state.player1.active).toEqual(p1BeforeP2.active);
    keyDown('KeyD');
    expect(duelState().player2.active?.x).toBe(p2Start.x);
    keyDown('KeyW');
    state = duelState();
    expect(state.player2.active?.rotation).toBe((p2Start.rotation + 1) % 4);

    // Soft drop: held ArrowDown/KeyS moves only its own player, releasing stops.
    const beforeSoftDrop = duelState();
    keyDown('ArrowDown');
    state = duelState();
    expect(state.player1.softDropHeld).toBe(true);
    expect(state.player2.softDropHeld).toBe(false);
    advanceMs(60, 50);
    state = duelState();
    expect(state.player1.active!.y).toBeGreaterThan(
      beforeSoftDrop.player1.active!.y,
    );
    expect(state.player2.active!.y).toBe(beforeSoftDrop.player2.active!.y);
    keyUp('ArrowDown');
    expect(duelState().player1.softDropHeld).toBe(false);
    const yAfterRelease = duelState().player1.active!.y;
    advanceMs(100, 50);
    expect(duelState().player1.active!.y).toBe(yAfterRelease);

    const beforeS = duelState();
    keyDown('KeyS');
    state = duelState();
    expect(state.player2.softDropHeld).toBe(true);
    expect(state.player1.softDropHeld).toBe(false);
    advanceMs(60, 50);
    state = duelState();
    expect(state.player2.active!.y).toBeGreaterThan(
      beforeS.player2.active!.y,
    );
    expect(state.player1.active!.y).toBe(beforeS.player1.active!.y);
    keyUp('KeyS');
    expect(duelState().player2.softDropHeld).toBe(false);

    // Hard drop: Space locks player 1's T, Enter locks player 2's T.
    const beforeHardDrop = duelState();
    keyDown('Space');
    state = duelState();
    expect(
      state.player1.board.some((row) => row.includes('T')),
    ).toBe(true);
    expect(state.player1.active?.type).toBe('O');
    expect(state.player2).toEqual(beforeHardDrop.player2);
    const player1AfterHardDrop = state.player1;
    keyDown('Enter');
    state = duelState();
    expect(
      state.player2.board.some((row) => row.includes('T')),
    ).toBe(true);
    expect(state.player2.active?.type).toBe('I');
    expect(state.player1).toEqual(player1AfterHardDrop);
    expect(state.player1).not.toEqual(beforeHardDrop.player1);
    expect(textOf(view.root, 'duel-player1-next')).toBe(state.player1.next);
    expect(textOf(view.root, 'duel-player2-next')).toBe(state.player2.next);
  });

  it('toggles pause with P/Escape and the duel buttons', async () => {
    const view = await mountView(DUEL_HASH);
    startDuel(view);
    const pause = button(view.root, DUEL_TEST_IDS.pause);

    keyDown('KeyP');
    let state = duelState();
    expect(state.status).toBe('paused');
    expect(gameRoot(view.root).dataset.status).toBe('paused');
    expect(pause.textContent).toBe('继续');
    const frozen = JSON.stringify(state);
    advanceMs(150, 50);
    expect(JSON.stringify(duelState())).toBe(frozen);

    keyDown('KeyP');
    state = duelState();
    expect(state.status).toBe('running');
    expect(pause.textContent).toBe('暂停');
    advanceMs(900, 50);
    expect(duelState()).not.toEqual(state);

    keyDown('Escape');
    expect(duelState().status).toBe('paused');
    expect(pause.textContent).toBe('继续');
    advanceMs(150, 50);
    expect(duelState().status).toBe('paused');
    keyDown('Escape');
    expect(duelState().status).toBe('running');

    pause.click();
    expect(duelState().status).toBe('paused');
    expect(pause.textContent).toBe('继续');
    pause.click();
    expect(duelState().status).toBe('running');
    expect(pause.textContent).toBe('暂停');
  });

  it('restarts with R and the restart button from pause and game over', async () => {
    const hash = `${DUEL_HASH}&p1Board=${bottomGapBoardParam()}` +
      '&p1Piece=O&p2Piece=T';
    const view = await mountView(hash);
    startDuel(view);
    const opening = duelState();
    const restart = button(view.root, DUEL_TEST_IDS.restart);

    for (let step = 0; step < 4; step += 1) {
      keyDown('ArrowRight');
    }
    keyDown('Space');
    let state = duelState();
    expect(state.player1.score).toBe(100);
    expect(state.player1.lines).toBe(1);
    expect(textOf(view.root, DUEL_TEST_IDS.player1Score)).toBe('100');
    expect(textOf(view.root, 'duel-player1-lines')).toBe('1');

    keyDown('KeyP');
    expect(duelState().status).toBe('paused');
    keyDown('KeyR');
    state = duelState();
    expect(state).toEqual(opening);
    expect(textOf(view.root, DUEL_TEST_IDS.player1Score)).toBe('0');
    expect(textOf(view.root, 'duel-player1-lines')).toBe('0');
    expect(gameRoot(view.root).dataset.status).toBe('running');
    expect(button(view.root, DUEL_TEST_IDS.pause).textContent).toBe('暂停');

    for (let step = 0; step < 4; step += 1) {
      keyDown('ArrowRight');
    }
    keyDown('Space');
    expect(duelState().player1.score).toBe(100);
    button(view.root, DUEL_TEST_IDS.pause).click();
    expect(duelState().status).toBe('paused');
    restart.click();
    state = duelState();
    expect(state).toEqual(opening);
    expect(textOf(view.root, DUEL_TEST_IDS.player1Score)).toBe('0');

    // A finished round also restarts with R, not only from its result button.
    for (
      let drop = 0;
      drop < 200 && duelState().status !== 'over';
      drop += 1
    ) {
      keyDown('Enter');
    }
    expect(duelState().status).toBe('over');
    keyDown('KeyR');
    expect(duelState()).toEqual(opening);
    expect(gameRoot(view.root).dataset.status).toBe('running');
  });

  it('settles with the three winner labels and result actions', async () => {
    const cases: readonly {
      readonly hash: string;
      readonly winner: 'player1' | 'player2' | 'draw';
      readonly label: string;
    }[] = [
      {
        hash: `${DUEL_HASH}&p2Board=${fullBoardParam()}`,
        winner: 'player1',
        label: DUEL_RESULT_LABELS.player1,
      },
      {
        hash: `${DUEL_HASH}&p1Board=${fullBoardParam()}`,
        winner: 'player2',
        label: DUEL_RESULT_LABELS.player2,
      },
      {
        hash:
          `${DUEL_HASH}&p1Board=${fullBoardParam()}` +
          `&p2Board=${fullBoardParam()}`,
        winner: 'draw',
        label: DUEL_RESULT_LABELS.draw,
      },
    ];

    for (const item of cases) {
      const view = await mountView(item.hash);
      startDuel(view);
      const state = duelState();
      expect(state.status).toBe('over');
      expect(state.winner).toBe(item.winner);
      expect(textOf(view.root, DUEL_TEST_IDS.resultTitle)).toBe(item.label);
      const result = view.root.querySelector<HTMLElement>(
        `[data-testid="${DUEL_TEST_IDS.result}"]`,
      );
      expect(result?.textContent).toContain(item.label);
      expect(
        view.root.querySelector<HTMLElement>(
          `[data-testid="${DUEL_TEST_IDS.overlay}"]`,
        )?.hidden,
      ).toBe(false);
      expect(
        view.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
      ).toBe(true);
      expect(gameRoot(view.root).dataset.status).toBe('gameover');
      expect(button(view.root, DUEL_TEST_IDS.pause).disabled).toBe(true);
      const playAgain = button(view.root, DUEL_TEST_IDS.playAgain);
      const backToLobby = button(view.root, DUEL_TEST_IDS.backToLobby);
      expect(playAgain.textContent).toBe(DUEL_ACTION_LABELS.playAgain);
      expect(backToLobby.textContent).toBe(DUEL_ACTION_LABELS.backToLobby);
      expect(playAgain.hidden).toBe(false);
      expect(backToLobby.hidden).toBe(false);
      closeMounted();
    }
  });

  it('plays again from a real settlement and returns to the lobby entry', async () => {
    const view = await mountView(DUEL_HASH);
    startDuel(view);
    const opening = duelState();
    const finishByDrops = (): void => {
      for (let step = 0; step < 200; step += 1) {
        if (duelState().status === 'over') {
          return;
        }
        keyDown('Enter');
      }
    };

    finishByDrops();
    expect(duelState().status).toBe('over');
    expect(duelState().winner).toBe('player1');
    expect(textOf(view.root, DUEL_TEST_IDS.resultTitle)).toBe(
      DUEL_RESULT_LABELS.player1,
    );

    button(view.root, DUEL_TEST_IDS.playAgain).click();
    expect(duelState()).toEqual(opening);
    expect(
      view.root.querySelector<HTMLElement>(
        `[data-testid="${DUEL_TEST_IDS.overlay}"]`,
      )?.hidden,
    ).toBe(true);
    expect(gameRoot(view.root).dataset.status).toBe('running');

    finishByDrops();
    button(view.root, DUEL_TEST_IDS.backToLobby).click();
    expect(window.location.hash).toBe('#/');
    expect(playground().getDuelState()).toBeNull();
    expect(
      view.root.querySelector<HTMLElement>(
        `[data-testid="${DUEL_TEST_IDS.hud}"]`,
      )?.hidden,
    ).toBe(true);
    expect(
      view.root.querySelector<HTMLElement>(
        `[data-testid="${DUEL_TEST_IDS.overlay}"]`,
      )?.hidden,
    ).toBe(true);
    expect(
      view.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(false);
    expect(button(view.root, DUEL_TEST_IDS.start).hidden).toBe(false);
    expect(textOf(view.root, 'status')).toBe('待开始');
    expect(gameRoot(view.root).dataset.status).toBe('ready');
  });

  it('never reads, writes, requests or links storage during a duel', async () => {
    const store = new MemoryStore();
    const first = await mountView(READY_HASH, store);
    first.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!
      .click();
    const runKey = 'playground:v1:tetris.run';
    expect(store.getItem(runKey)).not.toBeNull();
    closeMounted();

    const bestGames = ['snake', 'tetris', '2048', 'breakout'] as const;
    const tiers = ['easy', 'normal', 'hard'] as const;
    const seeded = new Map<string, string>();
    let score = 100;
    for (const game of bestGames) {
      for (const tier of tiers) {
        const key = `playground:v1:${game}.best.${tier}`;
        seeded.set(key, String(score));
        score += 1;
      }
    }
    seeded.set('playground:v1:tetris.difficulty', 'hard');
    seeded.set('playground:v1:report.history', '["sentinel-report"]');
    seeded.set('playground:v1:achievement.progress', '{"sentinel":true}');
    seeded.set('playground:v1:daily.history', '["sentinel-daily"]');
    seeded.set('playground:v1:ghost.history', '{"sentinel":"ghost"}');
    for (const [key, value] of seeded) {
      store.setItem(key, value);
    }
    const keys = [runKey, ...seeded.keys()];

    const second = await mountView(DUEL_HASH, store);
    const resume = second.root.querySelector<HTMLButtonElement>(
      '[data-testid="run-resume"]',
    );
    expect(resume?.textContent?.trim()).toBe('继续上一局');
    const beforeValues = new Map(
      keys.map((key) => [key, store.getItem(key)]),
    );
    const getSpy = vi.spyOn(store, 'getItem');
    const setSpy = vi.spyOn(store, 'setItem');
    const removeSpy = vi.spyOn(store, 'removeItem');
    const fetchSpy =
      typeof globalThis.fetch === 'function'
        ? vi.spyOn(globalThis, 'fetch')
        : null;
    const xhrSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');

    startDuel(second);
    expect(getSpy).not.toHaveBeenCalled();
    // The single-player resume prompt and controls are hidden/disabled.
    expect(
      second.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(true);
    expect(
      second.root.querySelector<HTMLElement>('[data-action="discard"]'),
    ).toBeNull();
    expect(
      second.root.querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )?.disabled,
    ).toBe(true);
    expect(button(second.root, 'pause-button').disabled).toBe(true);
    expect(button(second.root, 'restart-button').disabled).toBe(true);
    for (const difficulty of second.root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="difficulty-selector"] button[data-difficulty]',
    )) {
      expect(difficulty.disabled).toBe(true);
    }
    expect(
      second.root.querySelector<HTMLElement>('[data-testid="touch-controls"]')
        ?.hidden,
    ).toBe(true);

    keyDown('ArrowLeft');
    keyDown('KeyW');
    advanceMs(60, 50);
    keyDown('KeyP');
    keyDown('KeyP');
    keyDown('KeyR');
    setHidden(true);
    setHidden(false);
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('pagehide'));
    for (let step = 0; step < 200 && duelState().status !== 'over'; step += 1) {
      keyDown('Enter');
    }
    expect(duelState().status).toBe('over');
    button(second.root, DUEL_TEST_IDS.playAgain).click();
    for (let step = 0; step < 200 && duelState().status !== 'over'; step += 1) {
      keyDown('Enter');
    }
    expect(duelState().status).toBe('over');
    button(second.root, DUEL_TEST_IDS.backToLobby).click();

    expect(getSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
    expect(removeSpy).not.toHaveBeenCalled();
    expect(fetchSpy?.mock.calls ?? []).toHaveLength(0);
    expect(xhrSpy).not.toHaveBeenCalled();

    for (const [key, value] of beforeValues) {
      expect(store.getItem(key), key).toBe(value);
    }
    expect(second.root.querySelectorAll('[data-testid="challenge-action"]')).toHaveLength(0);
    expect(saveButtons(second.root)).toHaveLength(0);
    expect(playground().getDuelState()).toBeNull();
    // Leaving the duel restores the single-player resume entry.
    const restoredResume = second.root.querySelector<HTMLButtonElement>(
      '[data-testid="run-resume"]',
    );
    expect(restoredResume?.textContent?.trim()).toBe('继续上一局');
    expect(restoredResume?.disabled).toBe(false);
    expect(
      second.root.querySelector<HTMLElement>('[data-testid="overlay"]')?.hidden,
    ).toBe(false);
    expect(button(second.root, DUEL_TEST_IDS.start).hidden).toBe(false);
    expect(button(second.root, 'pause-button').disabled).toBe(true);
    expect(button(second.root, 'restart-button').disabled).toBe(false);
    expect(
      second.root.querySelector<HTMLElement>('[data-testid="touch-controls"]')
        ?.hidden,
    ).toBe(false);
    for (const difficulty of second.root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="difficulty-selector"] button[data-difficulty]',
    )) {
      expect(difficulty.disabled).toBe(false);
    }
  });

  it('exposes a read-only frozen duel snapshot without changing getState()', async () => {
    const view = await mountView(DUEL_HASH);
    const api = playground();
    const singleKeys = Object.keys(api.getState()).sort();
    expect(api.getDuelState()).toBeNull();
    startDuel(view);
    const snapshot = duelState();
    expect(snapshot.status).toBe('running');
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.player1)).toBe(true);
    expect(Object.isFrozen(snapshot.player1.board)).toBe(true);
    expect(Object.isFrozen(snapshot.player1.board[0])).toBe(true);
    expect(Object.isFrozen(snapshot.player1.active)).toBe(true);
    expect(Object.isFrozen(snapshot.player1.active?.cells)).toBe(true);
    const original = JSON.stringify(snapshot);
    expect(() => {
      (snapshot as unknown as { status: string }).status = 'over';
    }).toThrow(TypeError);
    expect(() => {
      (snapshot.player1 as unknown as { score: number }).score = 99;
    }).toThrow(TypeError);
    expect(() => {
      (snapshot.player1.board[0] as unknown as unknown[])[0] = 'I';
    }).toThrow(TypeError);
    expect(Reflect.set(snapshot, 'winner', 'player2')).toBe(false);
    expect(JSON.stringify(duelState())).toBe(original);
    const single = api.getState();
    expect(Object.keys(single).sort()).toEqual(singleKeys);
    expect(single.status).toBe('ready');
    expect('player1' in single).toBe(false);
    expect('player2' in single).toBe(false);
    expect('winner' in single).toBe(false);
  });

  it('reproduces a fixed-tick duel deterministically and freezes the frame', async () => {
    const hash = `${DUEL_HASH}&p1Piece=T&p2Piece=T&p1Next=O&p2Next=I&ticks=50`;
    const expected = new TetrisDuel({
      seed: DUEL_SEED,
      initialPiece: { player1: 'T', player2: 'T' },
      nextQueue: { player1: ['O'], player2: ['I'] },
    });
    expected.start();
    for (let tick = 0; tick < 50; tick += 1) {
      expected.step();
    }
    const reference = expected.snapshot();

    const first = await mountView(hash);
    startDuel(first);
    const opening = duelState();
    expect(opening.status).toBe('running');
    sceneState.config?.onUpdate?.(1_000, 16);
    const firstState = duelState();
    expect(firstState).toEqual(reference);
    expect(firstState.player1.active?.y).toBeGreaterThan(
      opening.player1.active!.y,
    );
    expect(gameRoot(first.root).dataset.debugTicks).toBe('50');
    // The fixed-tick seam freezes the frame after the captured sequence.
    sceneState.config?.onUpdate?.(2_000, 16);
    expect(duelState()).toEqual(firstState);
    closeMounted();

    const second = await mountView(hash);
    startDuel(second);
    sceneState.config?.onUpdate?.(1_000, 16);
    expect(duelState()).toEqual(firstState);
  });

  it('keeps single-player callbacks, controls and storage inert during a duel', async () => {
    const store = new MemoryStore();
    const seeded = await mountView(READY_HASH, store);
    seeded.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!
      .click();
    expect(store.getItem('playground:v1:tetris.run')).not.toBeNull();
    closeMounted();

    const view = await mountView(DUEL_HASH, store);
    const beforeSingle = JSON.stringify(playground().getState());
    const getSpy = vi.spyOn(store, 'getItem');
    const setSpy = vi.spyOn(store, 'setItem');
    const removeSpy = vi.spyOn(store, 'removeItem');
    startDuel(view);
    const beforeDuel = JSON.stringify(duelState());

    sceneState.callbacks?.onAction('hardDrop');
    sceneState.callbacks?.onAction('restart');
    sceneState.callbacks?.onAction('pause');
    sceneState.callbacks?.onAction('primary');
    sceneState.callbacks?.onAction('left');
    sceneState.callbacks?.onStep('cleared');
    sceneState.callbacks?.onStep('gameover');

    const dispatchClick = (element: Element): void => {
      element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    dispatchClick(
      view.root.querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!,
    );
    dispatchClick(button(view.root, 'pause-button'));
    dispatchClick(button(view.root, 'restart-button'));
    for (const difficulty of view.root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="difficulty-selector"] button',
    )) {
      dispatchClick(difficulty);
    }
    const touches = [
      ...view.root.querySelectorAll<HTMLButtonElement>(
        '[data-testid="touch-controls"] button',
      ),
    ];
    expect(touches.length).toBeGreaterThan(0);
    for (const touch of touches) {
      dispatchClick(touch);
    }
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('pagehide'));
    setHidden(true);
    setHidden(false);

    expect(JSON.stringify(playground().getState())).toBe(beforeSingle);
    expect(JSON.stringify(duelState())).toBe(beforeDuel);
    expect(gameRoot(view.root).dataset.status).toBe('running');
    expect(getSpy).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
    expect(removeSpy).not.toHaveBeenCalled();
  });

  it('forwards runtime resize to the duel scene while active', async () => {
    const view = await mountView(DUEL_HASH);
    startDuel(view);
    const runtime = sceneState.runtime!;
    const single = sceneState.scene!;
    const initialHeader = runtime.drawRoundedRect.mock.calls[0]?.[0];
    expect(initialHeader).toBeDefined();

    single.resize.mockClear();
    runtime.clear.mockClear();
    runtime.drawRoundedRect.mockClear();

    sceneState.config?.onResize?.({ width: 400, height: 300 });

    expect(single.resize).toHaveBeenCalledWith({ width: 400, height: 300 });
    expect(runtime.clear).toHaveBeenCalledTimes(1);
    const resizedHeader = runtime.drawRoundedRect.mock.calls[0]?.[0];
    expect(resizedHeader).toBeDefined();
    expect(resizedHeader).not.toEqual(initialHeader);
    expect(duelState().status).toBe('running');
  });

  it('blocks single-player pointer input while a duel is active', async () => {
    const view = await mountView(DUEL_HASH);
    startDuel(view);
    const scene = sceneState.scene!;
    scene.pointerDown.mockClear();
    scene.pointerMove.mockClear();
    scene.pointerUp.mockClear();
    scene.pointerLeave.mockClear();
    const beforeSingle = JSON.stringify(playground().getState());
    const beforeDuel = JSON.stringify(duelState());
    const pointer = new PointerEvent('pointerdown');
    const point = { x: 12, y: 34 };

    sceneState.config?.onPointerDown?.(point, pointer);
    sceneState.config?.onPointerMove?.(point, pointer);
    sceneState.config?.onPointerUp?.(point, pointer);
    sceneState.config?.onPointerLeave?.(point, pointer);

    expect(scene.pointerDown).not.toHaveBeenCalled();
    expect(scene.pointerMove).not.toHaveBeenCalled();
    expect(scene.pointerUp).not.toHaveBeenCalled();
    expect(scene.pointerLeave).not.toHaveBeenCalled();
    expect(JSON.stringify(playground().getState())).toBe(beforeSingle);
    expect(JSON.stringify(duelState())).toBe(beforeDuel);
  });

  it('refuses to start a duel unless the single-player engine is ready', async () => {
    const running = await mountView(READY_HASH);
    const runningEntry = button(running.root, DUEL_TEST_IDS.start);
    running.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!
      .click();
    expect(textOf(running.root, 'status')).toBe('进行中');
    expect(runningEntry.hidden).toBe(true);
    expect(duelEntry(running.root).hidden).toBe(true);
    runningEntry.click();
    expect(playground().getDuelState()).toBeNull();
    expect(textOf(running.root, 'status')).toBe('进行中');
    closeMounted();

    const paused = await mountView(READY_HASH);
    const pausedEntry = button(paused.root, DUEL_TEST_IDS.start);
    paused.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!
      .click();
    button(paused.root, 'pause-button').click();
    expect(textOf(paused.root, 'status')).toBe('已暂停');
    expect(pausedEntry.hidden).toBe(true);
    expect(duelEntry(paused.root).hidden).toBe(true);
    pausedEntry.click();
    expect(playground().getDuelState()).toBeNull();
    expect(textOf(paused.root, 'status')).toBe('已暂停');
    closeMounted();

    const finished = await mountView(fullBoardHash());
    const finishedEntry = button(finished.root, DUEL_TEST_IDS.start);
    expect(textOf(finished.root, 'status')).toBe('已结束');
    expect(finishedEntry.hidden).toBe(true);
    expect(duelEntry(finished.root).hidden).toBe(true);
    finishedEntry.click();
    expect(playground().getDuelState()).toBeNull();
    expect(textOf(finished.root, 'status')).toBe('已结束');
  });

  it('rearms fixed ticks and resumes the runtime after restarts', async () => {
    const hash = `${DUEL_HASH}&p1Piece=T&p2Piece=T&p1Next=O&p2Next=I&ticks=50`;
    const reference = fixedTickDuel();

    const first = await mountView(hash);
    const runtime = sceneState.runtime!;
    startDuel(first);
    const opening = duelState();
    sceneState.config?.onUpdate?.(1_000, 16);
    expect(duelState()).toEqual(reference);
    expect(gameRoot(first.root).dataset.debugTicks).toBe('50');
    runtime.resume.mockClear();
    keyDown('KeyR');
    expect(duelState()).toEqual(opening);
    expect(runtime.resume).toHaveBeenCalledTimes(1);
    sceneState.config?.onUpdate?.(2_000, 16);
    expect(duelState()).toEqual(reference);
    sceneState.config?.onUpdate?.(3_000, 16);
    expect(duelState()).toEqual(reference);
    closeMounted();

    const second = await mountView(hash);
    const secondRuntime = sceneState.runtime!;
    startDuel(second);
    for (
      let drop = 0;
      drop < 200 && duelState().status !== 'over';
      drop += 1
    ) {
      keyDown('Enter');
    }
    expect(duelState().status).toBe('over');
    secondRuntime.resume.mockClear();
    button(second.root, DUEL_TEST_IDS.playAgain).click();
    expect(secondRuntime.resume).toHaveBeenCalledTimes(1);
    sceneState.config?.onUpdate?.(1_000, 16);
    expect(duelState()).toEqual(reference);
    sceneState.config?.onUpdate?.(2_000, 16);
    expect(duelState()).toEqual(reference);
  });

  it('draws fresh seeds for a duel and its restart when seed is not pinned', async () => {
    const view = await mountView(READY_HASH);
    const firstSeed = 37;
    const restartSeed = 1;
    const playAgainSeed = 99;
    const random = vi
      .spyOn(Math, 'random')
      .mockReturnValueOnce(randomForSeed(firstSeed))
      .mockReturnValueOnce(randomForSeed(restartSeed))
      .mockReturnValueOnce(randomForSeed(playAgainSeed));

    startDuel(view);
    expect(random).toHaveBeenCalledTimes(1);
    expect(duelState()).toEqual(duelOpening(firstSeed));
    expect(duelState()).not.toEqual(duelOpening(restartSeed));

    keyDown('KeyR');
    expect(random).toHaveBeenCalledTimes(2);
    expect(duelState()).toEqual(duelOpening(restartSeed));
    expect(duelState()).not.toEqual(duelOpening(playAgainSeed));

    for (
      let drop = 0;
      drop < 200 && duelState().status !== 'over';
      drop += 1
    ) {
      keyDown('Enter');
    }
    expect(duelState().status).toBe('over');
    button(view.root, DUEL_TEST_IDS.playAgain).click();
    expect(random).toHaveBeenCalledTimes(3);
    expect(duelState()).toEqual(duelOpening(playAgainSeed));
  });

  it('ignores invalid debug tick counts and keeps normal frames', async () => {
    for (const token of ['abc', '-1', '100001', '1.5', '']) {
      const view = await mountView(`${DUEL_HASH}&ticks=${token}`);
      const runtime = sceneState.runtime!;
      runtime.resume.mockClear();
      startDuel(view);
      expect(runtime.resume).not.toHaveBeenCalled();
      expect(gameRoot(view.root).dataset.debugTicks).toBeUndefined();

      sceneState.config?.onUpdate?.(1_000, 16);
      const afterFrame = duelState();
      advanceMs(1_000, 50);
      const afterSeconds = duelState();
      expect(afterSeconds).not.toEqual(afterFrame);
      expect(afterSeconds.status).toBe('running');
      expect(gameRoot(view.root).dataset.debugTicks).toBeUndefined();
      closeMounted();
    }
  });

  it('freezes a duel at tick zero when ticks=0', async () => {
    const view = await mountView(`${DUEL_HASH}&ticks=0`);
    const runtime = sceneState.runtime!;
    runtime.resume.mockClear();
    startDuel(view);
    expect(runtime.resume).toHaveBeenCalledTimes(1);
    const opening = duelState();
    sceneState.config?.onUpdate?.(1_000, 16);
    expect(duelState()).toEqual(opening);
    expect(gameRoot(view.root).dataset.debugTicks).toBe('0');
    advanceMs(2_000, 50);
    expect(duelState()).toEqual(opening);
  });

  it('does not arm the fixed-tick seam or apply duel debug options without debug=1', async () => {
    vi.stubEnv('DEV', false);
    const random = vi.spyOn(Math, 'random').mockReturnValue(randomForSeed(37));
    const expectedOpening = duelOpening(37);
    const pinned = new TetrisDuel({
      seed: 37,
      initialPiece: { player1: 'O', player2: 'T' },
    });
    pinned.start();
    const pinnedOpening = pinned.snapshot();
    const startedDuels: TetrisDuel[] = [];
    const originalStart = TetrisDuel.prototype.start;
    vi.spyOn(TetrisDuel.prototype, 'start').mockImplementation(function (
      this: TetrisDuel,
    ) {
      originalStart.call(this);
      startedDuels.push(this);
    });
    const view = await mountView(
      '#/games/tetris?seed=37&ticks=50&p1Piece=O&p2Piece=T',
    );
    const runtime = sceneState.runtime!;
    runtime.resume.mockClear();
    startDuel(view);
    // Both the single-player mount and the duel opening ignore `seed=`.
    expect(random).toHaveBeenCalledTimes(2);
    expect(startedDuels).toHaveLength(1);
    expect(startedDuels[0]!.snapshot()).toEqual(expectedOpening);
    expect(startedDuels[0]!.snapshot()).not.toEqual(pinnedOpening);
    expect(runtime.resume).not.toHaveBeenCalled();
    expect(gameRoot(view.root).dataset.debugTicks).toBeUndefined();

    runtime.drawRoundedRect.mockClear();
    sceneState.config?.onUpdate?.(1_000, 16);
    const afterFrame = runtime.drawRoundedRect.mock.calls.map((call) =>
      JSON.stringify(call[0]),
    );
    runtime.drawRoundedRect.mockClear();
    advanceMs(1_000, 50);
    const afterSeconds = runtime.drawRoundedRect.mock.calls.map((call) =>
      JSON.stringify(call[0]),
    );
    expect(afterSeconds.length).toBeGreaterThan(0);
    expect(afterSeconds).not.toEqual(afterFrame);
    expect(gameRoot(view.root).dataset.debugTicks).toBeUndefined();
  });

  it('ignores invalid per-player duel debug options', async () => {
    const p2Board = bottomGapBoardParam();
    const p2Cells = debugBoardCells(p2Board);
    const narrowBoard = Array.from(
      { length: HEIGHT },
      () => '.'.repeat(WIDTH - 1),
    ).join('/');
    const cases: readonly {
      readonly query: string;
      readonly options: TetrisDuelOptions;
    }[] = [
      {
        query: 'p1Next=T,X&p2Next=Z',
        options: { nextQueue: { player2: ['Z'] } },
      },
      {
        query: 'p1Next=Q&p2Next=Z,J',
        options: { nextQueue: { player2: ['Z', 'J'] } },
      },
      {
        query: 'p1Piece=?&p2Piece=T',
        options: { initialPiece: { player2: 'T' } },
      },
      {
        query: `p1Board=${emptyRow()}&p2Board=${p2Board}`,
        options: { initialBoard: { player2: p2Cells } },
      },
      {
        query: `p1Board=${narrowBoard}&p2Board=${p2Board}`,
        options: { initialBoard: { player2: p2Cells } },
      },
      {
        query: 'p1Next=O&p2Next=T,X',
        options: { nextQueue: { player1: ['O'] } },
      },
      {
        query: 'p1Piece=T&p2Piece=?',
        options: { initialPiece: { player1: 'T' } },
      },
      {
        query: `p1Board=${p2Board}&p2Board=${emptyRow()}`,
        options: { initialBoard: { player1: p2Cells } },
      },
      {
        query: `p1Board=${p2Board}&p2Board=${narrowBoard}`,
        options: { initialBoard: { player1: p2Cells } },
      },
    ];

    for (const item of cases) {
      const view = await mountView(`${DUEL_HASH}&${item.query}`);
      startDuel(view);
      const expected = new TetrisDuel({
        seed: DUEL_SEED,
        ...item.options,
      });
      expected.start();
      expect(duelState()).toEqual(expected.snapshot());
      closeMounted();
    }
  });

  it('restores touch buttons and focus after leaving a duel', async () => {
    const view = await mountView(`${DUEL_HASH}&p1Board=${fullBoardParam()}`);
    startDuel(view);
    const touches = [
      ...view.root.querySelectorAll<HTMLButtonElement>(
        '[data-testid="touch-controls"] button',
      ),
    ];
    expect(touches.length).toBeGreaterThan(0);
    for (const touch of touches) {
      expect(touch.disabled).toBe(true);
    }
    const backToLobby = button(view.root, DUEL_TEST_IDS.backToLobby);
    backToLobby.focus();
    expect(document.activeElement).toBe(backToLobby);
    backToLobby.click();
    for (const touch of touches) {
      expect(touch.disabled).toBe(false);
    }
    expect(document.activeElement).toBe(
      view.root.querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      ),
    );
  });

  it('destroys the duel scene and removes its blur listener on exit and destroy', async () => {
    const windowAdd = vi.spyOn(window, 'addEventListener');
    const windowRemove = vi.spyOn(window, 'removeEventListener');
    const baseline = listenerCount(windowAdd, windowRemove, 'blur');

    const view = await mountView(DUEL_HASH);
    expect(listenerCount(windowAdd, windowRemove, 'blur') - baseline).toBe(1);
    startDuel(view);
    expect(listenerCount(windowAdd, windowRemove, 'blur') - baseline).toBe(2);
    button(view.root, DUEL_TEST_IDS.backToLobby).click();
    expect(listenerCount(windowAdd, windowRemove, 'blur') - baseline).toBe(1);
    expect(playground().getDuelState()).toBeNull();
    closeMounted();
    expect(listenerCount(windowAdd, windowRemove, 'blur')).toBe(baseline);

    const active = await mountView(DUEL_HASH);
    startDuel(active);
    expect(listenerCount(windowAdd, windowRemove, 'blur') - baseline).toBe(2);
    active.handle.destroy();
    expect(listenerCount(windowAdd, windowRemove, 'blur')).toBe(baseline);
    closeMounted();
  });

  it('hides the duel entry for challenge/daily starts and keeps single play intact', async () => {

    const challenge = await mountView(READY_HASH, new MemoryStore(), {
      seed: 7_777_001,
      config: { difficulty: 'normal' },
    });
    const challengeEntry = button(challenge.root, DUEL_TEST_IDS.start);
    expect(challengeEntry.hidden).toBe(true);
    challengeEntry.click();
    expect(playground().getDuelState()).toBeNull();
    challenge.root
      .querySelector<HTMLButtonElement>(
        '[data-testid="overlay"] [data-action="primary"]',
      )!
      .click();
    expect(textOf(challenge.root, 'status')).toBe('进行中');
    expect(playground().getDuelState()).toBeNull();
    closeMounted();

    const daily = await mountView(READY_HASH, new MemoryStore(), dailyStart());
    const dailyEntry = button(daily.root, DUEL_TEST_IDS.start);
    expect(dailyEntry.hidden).toBe(true);
    dailyEntry.click();
    expect(playground().getDuelState()).toBeNull();
    closeMounted();

    const ordinary = await mountView(READY_HASH);
    const entry = button(ordinary.root, DUEL_TEST_IDS.start);
    expect(entry.hidden).toBe(false);
    const primary = ordinary.root.querySelector<HTMLButtonElement>(
      '[data-testid="overlay"] [data-action="primary"]',
    )!;
    expect(primary.textContent?.trim()).toBe('开始游戏');
    primary.click();
    expect(textOf(ordinary.root, 'status')).toBe('进行中');
    expect(playground().getDuelState()).toBeNull();
    expect(entry.hidden).toBe(true);
    expect(
      ordinary.root.querySelector<HTMLElement>(
        `[data-testid="${DUEL_TEST_IDS.hud}"]`,
      )?.hidden,
    ).toBe(true);
  });
});

describe('tetris shared page template wiring', () => {
  const viewSource = readFileSync(
    join(process.cwd(), 'src', 'games', 'tetris', 'tetris-view.ts'),
    'utf8',
  );

  it('composes the page shell, heading, cards, overlay, difficulty and announcer through the shared helpers', async () => {
    await mountView(READY_HASH);

    expect(sharedTemplateCalls.shell).toEqual([
      expect.objectContaining({
        className: 'tetris-game',
        testId: 'tetris-game',
        status: 'loading',
        headingHtml: expect.stringContaining('俄罗斯方块'),
        contentHtml: expect.stringContaining('data-testid="tetris-board"'),
      }),
    ]);
    expect(sharedTemplateCalls.heading).toEqual([
      {
        prefix: 'tetris',
        eyebrow: '2D · 街机 · Canvas 2D',
        title: '俄罗斯方块',
        englishTitle: 'Tetris',
        stats: [
          { label: '得分', value: '0', testId: 'score' },
          { label: '最高分', value: '0', testId: 'best' },
          { label: '等级', value: '1', testId: 'level' },
          { label: '消行', value: '0', testId: 'lines' },
        ],
      },
    ]);
    expect(sharedTemplateCalls.panel).toEqual([
      expect.objectContaining({ kicker: 'CONTROLS', title: '操作' }),
      expect.objectContaining({ kicker: 'STATUS', title: '本局' }),
      expect.objectContaining({
        kicker: 'DIFFICULTY',
        title: '难度',
        className: 'tetris-difficulty',
        titleId: 'tetris-difficulty-title',
      }),
    ]);
    expect(sharedTemplateCalls.overlay).toEqual([
      expect.objectContaining({
        prefix: 'tetris',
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
      [
        null,
        'button button--ghost tetris-difficulty-button',
        { testIds: false, disabled: true },
      ],
    ]);
    expect(sharedTemplateCalls.announcer).toBe(1);
  });

  it('keeps the rendered heading, cards, overlay, difficulty, announcer and retained custom markup contract', async () => {
    const view = await mountView(READY_HASH);
    const { root } = view;

    const shell = root.querySelector<HTMLElement>('[data-testid="tetris-game"]');
    expect(shell?.tagName).toBe('SECTION');
    expect(shell?.className).toBe('tetris-game');
    expect(shell?.dataset.status).toBe('ready');
    expect(
      [...(shell?.children ?? [])].map((child) => child.className),
    ).toEqual(['game-heading', 'tetris-layout']);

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
    ).toBe('俄罗斯方块 Tetris');
    const hud = heading?.querySelector<HTMLElement>('.tetris-hud');
    expect(hud?.getAttribute('aria-label')).toBe('游戏数据');
    expect(
      [...(hud?.querySelectorAll<HTMLElement>('.tetris-stat') ?? [])].map(
        (stat) => ({
          label: stat.querySelector('dt')?.textContent?.trim() ?? '',
          testId: stat.querySelector('dd')?.dataset.testid ?? '',
          value: stat.querySelector('dd')?.textContent?.trim() ?? '',
        }),
      ),
    ).toEqual([
      { label: '得分', testId: 'score', value: '0' },
      { label: '最高分', testId: 'best', value: '0' },
      { label: '等级', testId: 'level', value: '1' },
      { label: '消行', testId: 'lines', value: '0' },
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
    ).toBe(`${DUEL_CLASS_NAMES.player} ${DUEL_CLASS_NAMES.player1}`);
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
      '.tetris-stage > [data-testid="overlay"]',
    );
    expect(overlay?.className).toBe('tetris-overlay');
    expect(overlay?.getAttribute('role')).toBe('group');
    expect(overlay?.getAttribute('aria-labelledby')).toBe(
      'tetris-overlay-title',
    );
    expect(overlay?.querySelector('.tetris-overlay-card')).not.toBeNull();
    expect(
      overlay?.querySelector('[data-testid="overlay-kicker"]')?.className,
    ).toBe('panel-kicker');
    expect(overlay?.querySelector('[data-testid="overlay-title"]')?.id).toBe(
      'tetris-overlay-title',
    );
    expect(
      overlay?.querySelector<HTMLElement>('[data-testid="overlay-body"]')
        ?.className,
    ).toBe('tetris-overlay-body');
    const overlayScore = overlay?.querySelector<HTMLElement>(
      '[data-testid="overlay-score"]',
    );
    expect(overlayScore?.className).toBe('tetris-overlay-score');
    expect(overlayScore?.hidden).toBe(true);
    const actions = overlay?.querySelector<HTMLElement>(
      '[data-testid="overlay-actions"]',
    );
    expect(actions?.className).toBe('tetris-overlay-actions');
    const entry = overlay?.querySelector<HTMLElement>(
      `.${DUEL_CLASS_NAMES.entry}`,
    );
    expect(entry?.previousElementSibling).toBe(actions);
    const start = entry?.querySelector<HTMLButtonElement>(
      `[data-testid="${DUEL_TEST_IDS.start}"]`,
    );
    expect(start?.className).toBe(DUEL_CLASS_NAMES.start);
    expect(start?.textContent).toBe(DUEL_ENTRY_LABEL);

    const aside = root.querySelector<HTMLElement>('aside.tetris-panel');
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
      { kicker: 'NEXT', title: '下一块' },
      { kicker: 'CONTROLS', title: '操作' },
      { kicker: 'STATUS', title: '本局' },
      { kicker: 'DIFFICULTY', title: '难度' },
    ]);
    // The NEXT card keeps its custom head nesting around the preview.
    const nextHead = cards[0]?.querySelector<HTMLElement>('.tetris-next-head');
    expect(nextHead?.parentElement).toBe(cards[0]);
    const next = nextHead?.querySelector<HTMLElement>('[data-testid="next"]');
    expect(next?.className).toBe('tetris-next');
    expect(next?.getAttribute('aria-label')).toMatch(/^下一块/);

    const difficulty = cards[3];
    expect(difficulty?.className).toBe('panel-card tetris-difficulty');
    expect(difficulty?.getAttribute('aria-labelledby')).toBe(
      'tetris-difficulty-title',
    );
    expect(difficulty?.querySelector('h2')?.id).toBe(
      'tetris-difficulty-title',
    );
    const selector = difficulty?.querySelector<HTMLElement>(
      '.tetris-difficulty-selector',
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
      undefined,
      undefined,
      undefined,
    ]);
    expect(buttons.map((button) => button.textContent)).toEqual([
      '简单',
      '普通',
      '困难',
    ]);
    expect(
      buttons.map((button) =>
        button.classList.contains('tetris-difficulty-button'),
      ),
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
      announcer?.previousElementSibling?.classList.contains('tetris-hint'),
    ).toBe(true);
  });

  it('drops the local duplicate template markup and keeps the custom NEXT card', () => {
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
      '<section class="tetris-game"',
      '<div class="game-heading">',
      '<div class="game-heading-copy">',
      '<dl class="tetris-hud"',
      '<div class="tetris-stat"',
      '<div class="tetris-overlay"',
      '<p class="tetris-overlay-body"',
      '<div class="tetris-overlay-actions"',
      '<p class="panel-kicker">CONTROLS</p>',
      '<p class="panel-kicker">STATUS</p>',
      '<p class="panel-kicker">DIFFICULTY</p>',
      '<h2>操作</h2>',
      '<h2>本局</h2>',
      '<h2 id="tetris-difficulty-title">',
      '<p class="sr-only" data-testid="announcer"',
      'DIFFICULTY_LABELS',
      'DIFFICULTY_TIERS',
    ]) {
      expect(viewSource).not.toContain(removed);
    }
    expect(viewSource).toContain('<div class="tetris-next-head">');
  });
});
