// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from '../../core/audio';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import {
  GamepadService,
  type GamepadEvent,
  type GamepadListener,
  type GamepadRuntime,
  type GamepadSubscriptionOptions,
} from '../../core/gamepad';
import { StorageService, type KeyValueStore } from '../../core/storage';
import { ACHIEVEMENT_PROGRESS_STORAGE_KEY } from '../../share/achievements';
import { decodeChallengeLink } from '../../share/challenge-link';
import { dailyGameId, dailySeed } from '../../share/daily';
import { gamepadHintFor, type GamepadAction } from '../../share/gamepad-controls';
import { keyboardControlsFor } from '../../share/keyboard-controls';
import {
  createDailyRecords,
  DAILY_RECORD_STORAGE_KEY,
} from '../../share/daily-record';
import { GHOST_RUN_VERSION, type GhostRun } from '../../share/ghost-contract';
import type { ReportCard } from '../../share/report-card';
import {
  createReportHistory,
  type ReportHistoryEntry,
} from '../../share/report-history';
import type { MinesweeperConfig, MinesweeperSnapshot } from './engine';
import { cellContent, cellLabel, cellVisual } from './board-shared';
import { bucketForConfig, createMinesweeperScores, SCORES_STORAGE_KEY } from './scores';
import { mountMinesweeper } from './view';

/**
 * Explicit budget for this file's async mount and interaction cases.
 *
 * The async mount cases mount the real view into jsdom, and several of them
 * rebuild wide boards (up to 16x30) or replay multiple timed rounds. On a
 * loaded host those synchronous rebuilds can exceed Vitest's default 5000ms
 * budget even when the behaviour is correct, so the file-level default widens
 * every case instead of leaving the async mount/interaction cases on the
 * default. Assertions, behaviour and case counts are unchanged.
 */
const VIEW_TEST_TIMEOUT_MS = 30_000;
vi.setConfig({ testTimeout: VIEW_TEST_TIMEOUT_MS });

// The debug seam fixes a single mine at the top-left so every interaction below
// is deterministic instead of depending on the random mine placement.
const BOARD_HASH =
  '#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=1&safeFirst=0&mines=0,0';
const MINE_ROW = 0;
const MINE_COL = 0;
const ROWS = 5;
const COLS = 5;
/** Bucket id for the fixed 5x5, one-mine board used by the core tests. */
const CUSTOM_BUCKET = 'custom:5x5x1:unsafe';
/** Storage key as it appears in the underlying KeyValueStore. */
const SCORES_STORE_KEY = `playground:v1:${SCORES_STORAGE_KEY}`;
/** A beginner preset board with ten fixed mines and an instant win at (8, 8). */
const PRESET_WIN_MINES = [
  '0,0',
  '0,1',
  '0,2',
  '1,0',
  '1,1',
  '1,2',
  '2,0',
  '2,1',
  '2,2',
  '0,3',
];
const PRESET_WIN_HASH = `#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1&mines=${PRESET_WIN_MINES.join(';')}`;
/** A beginner preset board whose row-4 mine wall leaves a timed win possible. */
const PRESET_LOSS_MINES = [
  '0,0',
  ...Array.from({ length: 9 }, (_, col) => `4,${col}`),
];
const PRESET_SAFE_CLICK = { row: 7, col: 4 } as const;
const PRESET_LOSS_HASH = `#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1&mines=${PRESET_LOSS_MINES.join(';')}`;
const BEGINNER_CONFIG: MinesweeperConfig = {
  rows: 9,
  cols: 9,
  mines: 10,
  firstClickSafe: true,
};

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

  keys(): string[] {
    return [...this.values.keys()];
  }
}

/** Hand-driven GamepadRuntime fake: the test decides every connection and edge. */
class FakeGamepad implements GamepadRuntime {
  listener: GamepadListener | null = null;
  options: GamepadSubscriptionOptions | undefined;
  subscribeCalls = 0;
  unsubscribeCalls = 0;
  private connected: number[] = [];
  private readonly subscriptions = new Set<GamepadListener>();

  subscribe(
    listener: GamepadListener,
    options?: GamepadSubscriptionOptions,
  ): () => void {
    this.subscribeCalls += 1;
    this.listener = listener;
    this.options = options;
    this.subscriptions.add(listener);
    return () => {
      this.unsubscribeCalls += 1;
      this.subscriptions.delete(listener);
    };
  }

  isPressed(): boolean {
    return false;
  }

  pressedActions(): readonly GamepadAction[] {
    return Object.freeze([]);
  }

  connectedIndices(): readonly number[] {
    return Object.freeze([...this.connected]);
  }

  destroy(): void {
    this.subscriptions.clear();
  }

  connect(index = 0): void {
    if (!this.connected.includes(index)) {
      this.connected = [...this.connected, index].sort((left, right) => left - right);
    }
    this.emit({
      type: 'connection',
      index,
      connected: true,
      connectedIndices: this.connectedIndices(),
    });
  }

  disconnect(index = 0): void {
    this.connected = this.connected.filter((candidate) => candidate !== index);
    this.emit({
      type: 'connection',
      index,
      connected: false,
      connectedIndices: this.connectedIndices(),
    });
  }

  emitAction(
    action: GamepadAction,
    phase: 'press' | 'tap' | 'release' = 'tap',
    index = 0,
  ): void {
    this.emit({
      type: 'action',
      index,
      action,
      phase,
      pressed: phase !== 'release',
    });
  }

  /** Mirror the shared runtime: one physical press arrives as press + tap. */
  press(action: GamepadAction, index = 0): void {
    this.emitAction(action, 'press', index);
    this.emitAction(action, 'tap', index);
  }

  release(action: GamepadAction, index = 0): void {
    this.emitAction(action, 'release', index);
  }

  emit(event: GamepadEvent): void {
    for (const listener of Array.from(this.subscriptions)) {
      listener(event);
    }
  }
}

const originalAudioContext = window.AudioContext;

/** Counts constructions; a disabled service must never reach the WebAudio API. */
class FakeAudioContext {
  static created = 0;

  constructor() {
    FakeAudioContext.created += 1;
  }

  createOscillator(): never {
    throw new Error('sound is off, so no oscillator should be created');
  }
}

interface MountedView {
  readonly root: HTMLElement;
  readonly handle: GameHandle;
}

let mounted: MountedView | null = null;

beforeEach(() => {
  FakeAudioContext.created = 0;
  Object.defineProperty(window, 'AudioContext', {
    configurable: true,
    writable: true,
    value: FakeAudioContext,
  });
});

afterEach(() => {
  mounted?.handle.destroy();
  mounted?.root.remove();
  mounted = null;
  window.location.hash = '';
  if (originalAudioContext) {
    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: originalAudioContext,
    });
  } else {
    Reflect.deleteProperty(window, 'AudioContext');
  }
});

async function mount(
  services: GameServices,
  hash = BOARD_HASH,
  start?: GameStart,
  signal: AbortSignal = new AbortController().signal,
): Promise<HTMLElement> {
  window.location.hash = hash;
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await mountMinesweeper(root, services, signal, start);
  mounted = { root, handle };
  return root;
}

function cell(root: HTMLElement, row: number, col: number): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(`[data-testid="cell-${row}-${col}"]`);
  if (!button) {
    throw new Error(`Expected cell ${row},${col}`);
  }
  return button;
}

function clickCell(root: HTMLElement, row: number, col: number): void {
  cell(root, row, col).click();
}

function flagCell(root: HTMLElement, row: number, col: number): void {
  cell(root, row, col).dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }),
  );
}

function clickRestart(root: HTMLElement): void {
  const button = root.querySelector<HTMLButtonElement>('[data-testid="restart-button"]');
  if (!button) {
    throw new Error('Expected restart button');
  }
  button.click();
}

function statusOf(root: HTMLElement): string {
  return root.querySelector<HTMLElement>('[data-testid="minesweeper-game"]')?.dataset.status ?? '';
}

function winCalls(play: ReturnType<typeof vi.fn>): unknown[] {
  return play.mock.calls.filter(([event]) => event === 'win');
}

/**
 * The only sound events the minesweeper view may emit. Each player action maps
 * to its own semantic tone; generic shared tones are a regression.
 */
const MINESWEEPER_SOUND_EVENTS = ['reveal', 'flag', 'mine', 'win'] as const;
/** Shared generic tones the view must never fall back to for an action. */
const GENERIC_SOUND_EVENTS = ['blip', 'start', 'reset', 'gameOver'] as const;

/** Every sound event the view asked the AudioService stub to play, in order. */
function playedEvents(play: ReturnType<typeof vi.fn>): string[] {
  return play.mock.calls.map(([event]) => String(event));
}

/** Assert the view used only its four semantic tones, never a generic one. */
function expectOnlyMinesweeperTones(play: ReturnType<typeof vi.fn>): void {
  for (const event of playedEvents(play)) {
    expect(MINESWEEPER_SOUND_EVENTS).toContain(event);
    expect(GENERIC_SOUND_EVENTS).not.toContain(event);
  }
}

/**
 * Pin the exact ordered sound events one interaction produced. Exact equality
 * also rejects extra tones, duplicates and missing events.
 */
function expectPlayedEvents(
  play: ReturnType<typeof vi.fn>,
  expected: readonly string[],
): void {
  expect(playedEvents(play)).toEqual(expected);
  expectOnlyMinesweeperTones(play);
}

/** Spy-backed services whose `enabled` getter throws if the view reads it. */
function createServices(
  store = new MemoryStore(),
  gamepad?: GamepadRuntime,
): {
  services: GameServices;
  play: ReturnType<typeof vi.fn>;
  unlock: ReturnType<typeof vi.fn>;
  store: MemoryStore;
} {
  const play = vi.fn();
  const unlock = vi.fn();
  const audio = {
    get enabled(): boolean {
      throw new Error('the minesweeper view must not read audio.enabled');
    },
    play,
    unlock,
  } as unknown as AudioService;
  return {
    services: {
      storage: new StorageService(store),
      audio,
      reduceMotion: false,
      ...(gamepad === undefined ? {} : { gamepad }),
    },
    play,
    unlock,
    store,
  };
}

interface TestDebugApi {
  readonly setConfig: (config: MinesweeperConfig) => void;
  readonly getState: () => MinesweeperSnapshot;
  readonly sync: () => void;
}

function debugApi(): TestDebugApi | undefined {
  return (window as unknown as { __playground?: TestDebugApi }).__playground;
}

function gameState(): MinesweeperSnapshot {
  const api = debugApi();
  if (!api) {
    throw new Error('Expected the debug API');
  }
  return api.getState();
}

/** One cell of the current engine snapshot, with a clear failure when missing. */
function snapshotCell(row: number, col: number) {
  const target = gameState().board[row]?.[col];
  if (!target) {
    throw new Error(`Expected cell ${row},${col} in the snapshot`);
  }
  return target;
}

/** Mirror of the view's own formatting so assertions stay display-level. */
function displayTime(elapsedMs: number): string {
  const totalSeconds = Math.floor(elapsedMs / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

function scoreRow(root: HTMLElement, bucketId: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-score-bucket="${bucketId}"]`);
}

function scoreText(root: HTMLElement, bucketId: string): string {
  const row = scoreRow(root, bucketId);
  if (!row) {
    throw new Error(`Expected a score row for ${bucketId}`);
  }
  return row.querySelector('dd')?.textContent ?? '';
}

function isHidden(root: HTMLElement, testId: string): boolean {
  const element = root.querySelector(`[data-testid="${testId}"]`);
  if (!element) {
    throw new Error(`Expected ${testId}`);
  }
  return element.hasAttribute('hidden');
}

function clearScoresButton(root: HTMLElement): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(
    '[data-testid="clear-scores-button"]',
  );
  if (!button) {
    throw new Error('Expected clear-scores button');
  }
  return button;
}

function announcerText(root: HTMLElement): string {
  return root.querySelector<HTMLElement>('[data-testid="announcer"]')?.textContent ?? '';
}

function textOf(root: HTMLElement, testId: string): string {
  return (
    root
      .querySelector<HTMLElement>(`[data-testid="${testId}"]`)
      ?.textContent?.trim() ?? ''
  );
}

function clickDifficulty(root: HTMLElement, id: string): void {
  const button = root.querySelector<HTMLButtonElement>(`[data-testid="difficulty-${id}"]`);
  if (!button) {
    throw new Error(`Expected difficulty button ${id}`);
  }
  button.click();
}

/** Reveal every still-hidden safe cell of the current (already planted) board. */
function winRemainingSafeCells(root: HTMLElement): void {
  for (const cell of gameState().board.flat()) {
    if (!cell.mine && !cell.revealed) {
      clickCell(root, cell.row, cell.col);
    }
  }
}

/** Click every cell once; the round ends at the first mine or the last safe cell. */
function clickEveryCell(root: HTMLElement): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>('[data-cell]')) {
    button.click();
  }
}

/** Stable `row,col` list of the mine cells in a snapshot. */
function mineCells(state: MinesweeperSnapshot): string[] {
  return state.board
    .flat()
    .filter((cell) => cell.mine)
    .map((cell) => `${cell.row},${cell.col}`);
}

/**
 * Stable `row,col` list of the mines a lost board exposes in the DOM.
 *
 * An ordinary (non-debug) mount has no snapshot seam, so a lost round is the
 * only way to read the planted layout without enabling the debug query.
 */
function exposedMineCells(root: HTMLElement): string[] {
  return [...root.querySelectorAll<HTMLButtonElement>('[data-cell]')]
    .filter((button) => {
      const state = button.dataset.state;
      return state === 'mine' || state === 'exploded';
    })
    .map((button) => `${button.dataset.row},${button.dataset.col}`)
    .sort();
}

describe('minesweeper view sound feedback', () => {
  it('plays the reveal tone for a safe reveal and unlocks audio', async () => {
    const { services, play, unlock } = createServices();
    const root = await mount(services);

    clickCell(root, 0, 1);

    expectPlayedEvents(play, ['reveal']);
    expect(unlock).toHaveBeenCalled();
    expect(statusOf(root)).toBe('playing');
  });

  it('plays the mine tone instead of the reveal tone when a mine is hit', async () => {
    const { services, play } = createServices();
    const root = await mount(services);

    clickCell(root, MINE_ROW, MINE_COL);

    expectPlayedEvents(play, ['mine']);
    expect(play).not.toHaveBeenCalledWith('reveal');
    expect(statusOf(root)).toBe('lost');
  });

  it('plays the flag tone when placing and when clearing a flag', async () => {
    const { services, play, unlock } = createServices();
    const root = await mount(services);

    flagCell(root, 2, 2);
    flagCell(root, 2, 2);

    expectPlayedEvents(play, ['flag', 'flag']);
    expect(unlock).toHaveBeenCalledTimes(2);
  });

  it('does not play a tone when revealing an already revealed cell', async () => {
    const { services, play } = createServices();
    const root = await mount(services);

    // (0,1) touches the mine at (0,0), so this reveal stops at a numbered
    // cell and the game stays in progress. Clicking the same cell again enters
    // the engine's "already revealed" no-op branch instead of the won-state
    // early return, which is the behavior under test.
    clickCell(root, 0, 1);
    expect(statusOf(root)).toBe('playing');
    expect(cell(root, 0, 1).dataset.revealed).toBe('true');
    play.mockClear();

    clickCell(root, 0, 1);

    expect(statusOf(root)).toBe('playing');
    expect(play).not.toHaveBeenCalled();
  });

  it('plays win exactly once when the first reveal clears the board', async () => {
    const { services, play } = createServices();
    const root = await mount(services);

    // (2,2) flood-fills every safe cell, so the engine jumps from ready to won
    // during the very first reveal and the view never observes "playing".
    clickCell(root, 2, 2);

    expect(statusOf(root)).toBe('won');
    expectPlayedEvents(play, ['reveal', 'win']);
  });

  it('plays win exactly once for the playing -> won transition and ignores input afterwards', async () => {
    const { services, play } = createServices();
    const root = await mount(services);

    for (let row = 0; row < ROWS; row += 1) {
      for (let col = 0; col < COLS; col += 1) {
        if (row === MINE_ROW && col === MINE_COL) {
          continue;
        }
        clickCell(root, row, col);
      }
    }

    expect(statusOf(root)).toBe('won');
    expect(winCalls(play)).toHaveLength(1);

    // Every sound before the win is a reveal tone; the winning reveal plays
    // its reveal tone immediately before the single win chime.
    const events = playedEvents(play);
    expect(events.slice(-2)).toEqual(['reveal', 'win']);
    expect(events.slice(0, -2).every((event) => event === 'reveal')).toBe(true);
    expectOnlyMinesweeperTones(play);

    // Further input after the win is ignored: the status stays won, no sound
    // is appended, and the chime never repeats.
    clickCell(root, MINE_ROW, MINE_COL);
    flagCell(root, 2, 2);
    expect(statusOf(root)).toBe('won');
    expect(playedEvents(play)).toEqual(events);
    expect(winCalls(play)).toHaveLength(1);
  });

  it('plays win once per game and never replays it on restart or rebuild', async () => {
    const { services, play } = createServices();
    const root = await mount(services);

    clickCell(root, 2, 2);
    expect(statusOf(root)).toBe('won');
    expectPlayedEvents(play, ['reveal', 'win']);

    // Restarting resets the board without replaying the previous game's chime
    // or adding any other sound.
    clickRestart(root);
    expect(statusOf(root)).toBe('ready');
    expectPlayedEvents(play, ['reveal', 'win']);

    clickCell(root, 2, 2);
    expect(statusOf(root)).toBe('won');
    expectPlayedEvents(play, ['reveal', 'win', 'reveal', 'win']);
    expect(winCalls(play)).toHaveLength(2);

    // Rebuilding the board resets the game without replaying the chime either.
    debugApi()?.setConfig({ rows: ROWS, cols: COLS, mines: 1, firstClickSafe: false });
    expect(statusOf(root)).toBe('ready');
    expectPlayedEvents(play, ['reveal', 'win', 'reveal', 'win']);
    expect(winCalls(play)).toHaveLength(2);
  });

  it('does not create an AudioContext while the global sound switch is off', async () => {
    const store = new MemoryStore();
    store.setItem('playground:v1:settings.sound', 'off');
    const storage = new StorageService(store);
    const audio = new AudioService(storage);
    expect(audio.enabled).toBe(false);
    const play = vi.spyOn(audio, 'play');
    const root = await mount({ storage, audio, reduceMotion: false });

    clickCell(root, 0, 1);
    flagCell(root, 2, 2);

    // The view still calls play(); muting is entirely the service's job.
    expectPlayedEvents(play, ['reveal', 'flag']);
    expect(FakeAudioContext.created).toBe(0);
  });
});

function keyForCode(code: string): string {
  return code === 'Space' ? ' ' : code === 'KeyF' ? 'f' : code;
}

function keydownOn(
  target: Element,
  code: string,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    code,
    key: keyForCode(code),
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

/**
 * Simulate pressing a key on a focused board cell in jsdom, including the
 * native button activation the browser performs when the view leaves Enter /
 * Space unprevented: Enter clicks on keydown, Space clicks on keyup, and both
 * clicks carry detail 0.
 */
function pressCellKey(
  target: Element,
  code: string,
  init: KeyboardEventInit = {},
): KeyboardEvent {
  const down = keydownOn(target, code, init);
  if (init.repeat || (code !== 'Enter' && code !== 'Space')) {
    return down;
  }
  if (down.defaultPrevented) {
    return down;
  }
  if (code === 'Space') {
    const up = new KeyboardEvent('keyup', {
      code,
      key: keyForCode(code),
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

function tabStops(root: HTMLElement): HTMLButtonElement[] {
  return [...root.querySelectorAll<HTMLButtonElement>('[data-cell]')].filter(
    (button) => button.tabIndex === 0,
  );
}

describe('minesweeper keyboard controls', () => {
  it('uses a roving tabindex and moves focus with all arrow keys, clamped at the edges', async () => {
    const { services } = createServices();
    const root = await mount(services);
    const allCells = [...root.querySelectorAll<HTMLButtonElement>('[data-cell]')];
    expect(allCells).toHaveLength(ROWS * COLS);
    expect(tabStops(root)).toEqual([cell(root, 0, 0)]);
    expect(allCells.filter((button) => button.tabIndex === -1)).toHaveLength(
      ROWS * COLS - 1,
    );

    cell(root, 0, 0).focus();
    const upEdge = keydownOn(cell(root, 0, 0), 'ArrowUp');
    expect(upEdge.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cell(root, 0, 0));
    const leftEdge = keydownOn(cell(root, 0, 0), 'ArrowLeft');
    expect(leftEdge.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cell(root, 0, 0));

    // Auto-repeat still suppresses the browser default but does not move twice.
    const repeatedRight = keydownOn(cell(root, 0, 0), 'ArrowRight', {
      repeat: true,
    });
    expect(repeatedRight.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cell(root, 0, 0));

    keydownOn(cell(root, 0, 0), 'ArrowRight');
    expect(document.activeElement).toBe(cell(root, 0, 1));
    keydownOn(cell(root, 0, 1), 'ArrowDown');
    expect(document.activeElement).toBe(cell(root, 1, 1));
    keydownOn(cell(root, 1, 1), 'ArrowLeft');
    expect(document.activeElement).toBe(cell(root, 1, 0));
    keydownOn(cell(root, 1, 0), 'ArrowUp');
    expect(document.activeElement).toBe(cell(root, 0, 0));
    expect(tabStops(root)).toEqual([cell(root, 0, 0)]);

    cell(root, ROWS - 1, COLS - 1).focus();
    expect(tabStops(root)).toEqual([cell(root, ROWS - 1, COLS - 1)]);
    const downEdge = keydownOn(cell(root, ROWS - 1, COLS - 1), 'ArrowDown');
    expect(downEdge.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cell(root, ROWS - 1, COLS - 1));
    keydownOn(cell(root, ROWS - 1, COLS - 1), 'ArrowRight');
    expect(document.activeElement).toBe(cell(root, ROWS - 1, COLS - 1));
    keydownOn(cell(root, ROWS - 1, COLS - 1), 'ArrowUp');
    expect(document.activeElement).toBe(cell(root, ROWS - 2, COLS - 1));
    keydownOn(cell(root, ROWS - 2, COLS - 1), 'ArrowLeft');
    expect(document.activeElement).toBe(cell(root, ROWS - 2, COLS - 2));
    expect(tabStops(root)).toEqual([cell(root, ROWS - 2, COLS - 2)]);
  });

  it('toggles a flag with KeyF without revealing and announces flag and unflag', async () => {
    const { services, play } = createServices();
    const root = await mount(services);
    const target = cell(root, 2, 2);
    target.focus();

    const flagEvent = keydownOn(target, 'KeyF');
    expect(flagEvent.defaultPrevented).toBe(true);
    expect(snapshotCell(2, 2).flagged).toBe(true);
    expect(snapshotCell(2, 2).revealed).toBe(false);
    expect(target.dataset.state).toBe('flagged');
    expect(target.getAttribute('aria-label')).toContain('已插旗');
    expect(textOf(root, 'remaining-mines')).toBe('0');
    expect(textOf(root, 'flag-count')).toBe('1');
    expect(statusOf(root)).toBe('ready');
    expect(announcerText(root)).toBe('已插旗');
    expect(play).toHaveBeenLastCalledWith('flag');
    expect(document.activeElement).toBe(target);

    // Holding KeyF: auto-repeat is prevented and ignored, so the flag must
    // not toggle again.
    const repeatedFlag = keydownOn(target, 'KeyF', { repeat: true });
    expect(repeatedFlag.defaultPrevented).toBe(true);
    expect(snapshotCell(2, 2).flagged).toBe(true);
    expect(announcerText(root)).toBe('已插旗');

    const unflagEvent = keydownOn(target, 'KeyF');
    expect(unflagEvent.defaultPrevented).toBe(true);
    expect(snapshotCell(2, 2).flagged).toBe(false);
    expect(target.dataset.state).toBe('hidden');
    expect(target.getAttribute('aria-label')).toContain('未翻开');
    expect(textOf(root, 'remaining-mines')).toBe('1');
    expect(textOf(root, 'flag-count')).toBe('0');
    expect(announcerText(root)).toBe('已取消插旗');
    expect(document.activeElement).toBe(target);

    // Legacy events without `code` normalize key names to the shared codes.
    const legacyRight = keydownOn(target, 'ArrowRight', {
      code: '',
      key: 'ArrowRight',
    });
    expect(legacyRight.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cell(root, 2, 3));

    const legacyFlag = keydownOn(cell(root, 2, 3), 'KeyF', {
      code: '',
      key: 'f',
    });
    expect(legacyFlag.defaultPrevented).toBe(true);
    expect(snapshotCell(2, 3).flagged).toBe(true);

    const legacySpaceTarget = cell(root, 2, 2);
    legacySpaceTarget.focus();
    const legacyRepeatedSpace = keydownOn(legacySpaceTarget, 'Spacebar', {
      code: '',
      key: 'Spacebar',
      repeat: true,
    });
    expect(legacyRepeatedSpace.defaultPrevented).toBe(true);
    const legacySpace = pressCellKey(legacySpaceTarget, 'Space', {
      code: '',
      key: ' ',
    });
    expect(legacySpace.defaultPrevented).toBe(false);
    expect(snapshotCell(2, 2).revealed).toBe(true);
  });

  it('reveals with Enter and Space once, keeps focus and announces the cell', async () => {
    const { services, play } = createServices();
    const root = await mount(services);
    const enterTarget = cell(root, 1, 1);
    enterTarget.focus();

    // The cell is a native button: Enter must reach its native click (detail 0)
    // instead of being swallowed by the board shortcut handler.
    const enterEvent = pressCellKey(enterTarget, 'Enter');
    expect(enterEvent.defaultPrevented).toBe(false);
    expect(snapshotCell(1, 1).revealed).toBe(true);
    expect(enterTarget.getAttribute('aria-label')).toContain('已翻开');
    expect(document.activeElement).toBe(enterTarget);
    expect(play.mock.calls.filter(([event]) => event === 'reveal')).toHaveLength(1);
    // The shared start announcement and the revealed cell share one update.
    expect(announcerText(root)).toContain('游戏开始');
    expect(announcerText(root)).toContain('第 2 行第 2 列，已翻开');

    // Holding Enter must not auto-repeat the native activation, and the keyup
    // that ends it must not reveal a second time.
    const repeated = keydownOn(enterTarget, 'Enter', { repeat: true });
    expect(repeated.defaultPrevented).toBe(true);
    const repeatedSpace = keydownOn(enterTarget, 'Space', { repeat: true });
    expect(repeatedSpace.defaultPrevented).toBe(true);
    enterTarget.dispatchEvent(
      new KeyboardEvent('keyup', { code: 'Enter', key: 'Enter', bubbles: true }),
    );
    expect(play.mock.calls.filter(([event]) => event === 'reveal')).toHaveLength(1);

    const spaceTarget = cell(root, 1, 0);
    spaceTarget.focus();
    const spaceEvent = pressCellKey(spaceTarget, 'Space');
    expect(spaceEvent.defaultPrevented).toBe(false);
    expect(snapshotCell(1, 0).revealed).toBe(true);
    expect(document.activeElement).toBe(spaceTarget);
    expect(spaceTarget.getAttribute('aria-label')).toContain('已翻开');
    expect(play.mock.calls.filter(([event]) => event === 'reveal')).toHaveLength(2);
    expect(announcerText(root)).toContain('第 2 行第 1 列，已翻开');
  });

  it('leaves keys on custom difficulty inputs and buttons native', async () => {
    const { services } = createServices();
    const root = await mount(services);
    const rowsInput = root.querySelector<HTMLInputElement>('[data-testid="custom-rows"]');
    const preset = root.querySelector<HTMLButtonElement>(
      '[data-testid="difficulty-intermediate"]',
    );
    const submit = root.querySelector<HTMLButtonElement>(
      '[data-testid="custom-difficulty-submit"]',
    );
    if (!rowsInput || !preset || !submit) {
      throw new Error('Expected difficulty controls');
    }

    rowsInput.focus();
    for (const code of [
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Enter',
      'Space',
      'KeyF',
    ]) {
      const event = keydownOn(rowsInput, code);
      expect(event.defaultPrevented, `input:${code}`).toBe(false);
      expect(document.activeElement, `input:${code}`).toBe(rowsInput);
    }

    for (const code of ['ArrowRight', 'Enter', 'Space', 'KeyF']) {
      preset.focus();
      const presetEvent = keydownOn(preset, code);
      expect(presetEvent.defaultPrevented, `preset:${code}`).toBe(false);
      expect(document.activeElement, `preset:${code}`).toBe(preset);
      submit.focus();
      const submitEvent = keydownOn(submit, code);
      expect(submitEvent.defaultPrevented, `submit:${code}`).toBe(false);
      expect(document.activeElement, `submit:${code}`).toBe(submit);
    }

    expect(statusOf(root)).toBe('ready');
    expect(snapshotCell(0, 0).revealed).toBe(false);
    expect(snapshotCell(0, 0).flagged).toBe(false);
    expect(textOf(root, 'flag-count')).toBe('0');
  });

  it('keeps focus on the same cell across reveal, flag, redraw and sync()', async () => {
    const { services } = createServices();
    const root = await mount(services);
    const target = cell(root, 1, 1);
    target.focus();

    expect(keydownOn(target, 'KeyF').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(target);
    expect(target.tabIndex).toBe(0);
    expect(keydownOn(target, 'KeyF').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(target);

    expect(pressCellKey(target, 'Enter').defaultPrevented).toBe(false);
    expect(snapshotCell(1, 1).revealed).toBe(true);
    expect(document.activeElement).toBe(target);
    expect(target.tabIndex).toBe(0);

    debugApi()?.sync();
    expect(document.activeElement).toBe(target);
    expect(target.tabIndex).toBe(0);
    expect(tabStops(root)).toEqual([target]);

    // A flag-triggered redraw on another cell keeps that cell focused too.
    const second = cell(root, 1, 2);
    second.focus();
    expect(keydownOn(second, 'KeyF').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(second);
    expect(second.tabIndex).toBe(0);
    expect(tabStops(root)).toEqual([second]);
  });

  it('resets the roving tab stop and keeps deterministic focus after restart and difficulty changes', async () => {
    const { services } = createServices();
    const root = await mount(services);
    expect(tabStops(root)).toEqual([cell(root, 0, 0)]);

    cell(root, 2, 2).focus();
    keydownOn(cell(root, 2, 2), 'ArrowDown');
    keydownOn(cell(root, 3, 2), 'ArrowRight');
    expect(document.activeElement).toBe(cell(root, 3, 3));

    const restart = root.querySelector<HTMLButtonElement>('[data-testid="restart-button"]');
    if (!restart) {
      throw new Error('Expected restart button');
    }
    restart.focus();
    restart.click();
    expect(document.activeElement).toBe(restart);
    expect(tabStops(root)).toEqual([cell(root, 0, 0)]);

    const preset = root.querySelector<HTMLButtonElement>(
      '[data-testid="difficulty-intermediate"]',
    );
    if (!preset) {
      throw new Error('Expected intermediate preset');
    }
    preset.focus();
    preset.click();
    expect(document.activeElement).toBe(preset);
    expect(root.querySelectorAll('[data-cell]')).toHaveLength(256);
    expect(tabStops(root)).toEqual([cell(root, 0, 0)]);

    // A rebuild triggered while a board cell owns focus keeps focus in the
    // board and lands it on the new top-left cell.
    cell(root, 1, 1).focus();
    debugApi()?.setConfig({ rows: 5, cols: 6, mines: 2, firstClickSafe: false });
    expect(root.querySelectorAll('[data-cell]')).toHaveLength(30);
    expect(document.activeElement).toBe(cell(root, 0, 0));
    expect(tabStops(root)).toEqual([cell(root, 0, 0)]);
  });

  it('rebuilds the board nodes on restart, restores restart focus and keeps the debug seed', async () => {
    const { services } = createServices();
    const root = await mount(services);
    const originalCell = cell(root, 2, 2);
    originalCell.focus();
    const restart = root.querySelector<HTMLButtonElement>(
      '[data-testid="restart-button"]',
    );
    if (!restart) {
      throw new Error('Expected restart button');
    }

    clickRestart(root);

    // Restart goes through the shared config path, so every cell node is
    // rebuilt even though the board size stays the same.
    expect(originalCell.isConnected).toBe(false);
    expect(cell(root, 2, 2)).not.toBe(originalCell);
    // The old focused cell is gone, so focus returns to the visible restart
    // control while the roving tab stop restarts at the top-left cell.
    expect(document.activeElement).toBe(restart);
    expect(tabStops(root)).toEqual([cell(root, 0, 0)]);

    clickCell(root, 2, 2);
    expect(statusOf(root)).toBe('won');
    expect(decodeSettlementAction(root).seed).toBe(1);
  });

  it('removes its keyboard listeners on destroy', async () => {
    const { services, play } = createServices();
    const root = await mount(services);
    const target = cell(root, 1, 1);
    target.focus();
    expect(keydownOn(target, 'ArrowRight').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(cell(root, 1, 2));
    const focused = cell(root, 1, 2);

    mounted?.handle.destroy();
    const arrow = keydownOn(focused, 'ArrowLeft');
    expect(arrow.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(focused);
    const space = keydownOn(focused, 'Space');
    expect(space.defaultPrevented).toBe(false);
    expect(cell(root, 1, 2).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('ready');
    expect(announcerText(root)).toBe('');
    expect(play).not.toHaveBeenCalled();
  });

  it('keeps right-click and 500ms long-press flagging unchanged', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { services } = createServices();
      const root = await mount(services);
      cell(root, 0, 0).focus();

      flagCell(root, 1, 1);
      expect(snapshotCell(1, 1).flagged).toBe(true);
      expect(snapshotCell(1, 1).revealed).toBe(false);

      startTouchPress(root, 2, 2);
      vi.advanceTimersByTime(LONG_PRESS_DELAY_MS - 1);
      expect(snapshotCell(2, 2).flagged).toBe(false);
      vi.advanceTimersByTime(1);
      expect(snapshotCell(2, 2).flagged).toBe(true);
      expect(snapshotCell(2, 2).revealed).toBe(false);
      endTouchPress(root, 2, 2);
      clickRelease(root, 2, 2);
      expect(snapshotCell(2, 2).revealed).toBe(false);
      expect(statusOf(root)).toBe('ready');
    } finally {
      vi.useRealTimers();
    }
  });

  it('announces win and mine outcomes and updates aria-labels', async () => {
    const { services } = createServices();
    const root = await mount(services);
    // Open a guaranteed safe cell first so the fixed debug layout is planted.
    const opening = cell(root, 1, 1);
    opening.focus();
    expect(pressCellKey(opening, 'Enter').defaultPrevented).toBe(false);
    let step = 1;
    while (statusOf(root) !== 'won' && step < ROWS * COLS) {
      const next = gameState()
        .board.flat()
        .find((candidate) => !candidate.mine && !candidate.revealed);
      if (!next) {
        break;
      }
      const button = cell(root, next.row, next.col);
      button.focus();
      const code = step % 2 === 0 ? 'Enter' : 'Space';
      const event = pressCellKey(button, code);
      expect(event.defaultPrevented).toBe(false);
      step += 1;
    }
    expect(statusOf(root)).toBe('won');
    expect(announcerText(root)).toBe('扫雷成功，全部安全格已翻开');
    expect(document.activeElement).toBe(overlayPrimary(root));

    // A fresh mount loses on the fixed mine and announces the mine outcome.
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
    const lossRoot = await mount(services);
    const mine = cell(lossRoot, MINE_ROW, MINE_COL);
    mine.focus();
    expect(pressCellKey(mine, 'Enter').defaultPrevented).toBe(false);
    expect(statusOf(lossRoot)).toBe('lost');
    expect(announcerText(lossRoot)).toBe('踩到地雷，本局结束');
    expect(mine.getAttribute('aria-label')).toContain('地雷');
    expect(document.activeElement).toBe(overlayPrimary(lossRoot));
  });

  it('renders the keyboard legend from the shared key table in all side panels', async () => {
    const { services } = createServices();
    const root = await mount(services);
    const controls = keyboardControlsFor('minesweeper');
    const legends = [
      {
        id: 'keyboard-help-controls',
        panel: root.querySelector('.minesweeper-panel .panel-card'),
      },
      {
        id: 'keyboard-help-difficulty',
        panel: root.querySelector('.minesweeper-difficulty'),
      },
      {
        id: 'keyboard-help-scores',
        panel: root.querySelector('[data-testid="scores-panel"]'),
      },
    ];
    for (const { id, panel } of legends) {
      const legend = panel?.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      expect(legend, id).not.toBeNull();
      const text = legend?.textContent ?? '';
      for (const control of controls) {
        expect(text, `${id}:${control.code}`).toContain(control.action);
      }
      const keys = [...(legend?.querySelectorAll('kbd') ?? [])].map(
        (key) => key.textContent,
      );
      expect(keys, id).toEqual(
        expect.arrayContaining(['↑', '↓', '←', '→', 'Enter', '空格', 'F']),
      );
    }

    // The view must not duplicate the shared action copy; only the shared
    // table supplies these strings.
    const viewSource = readFileSync(
      join(process.cwd(), 'src', 'games', 'minesweeper', 'view.ts'),
      'utf8',
    );
    for (const control of controls) {
      expect(viewSource, control.code).not.toContain(control.action);
    }
  });
});

describe('minesweeper shared view skeleton wiring', () => {
  const viewSource = readFileSync(
    join(process.cwd(), 'src', 'games', 'minesweeper', 'view.ts'),
    'utf8',
  );

  it('delegates settlement actions to the shared controller in the existing order', () => {
    expect(viewSource).toContain(
      'createSettlementActions<MinesweeperSnapshot>(',
    );
    expect(viewSource).toContain(
      "actionOrder: ['save', 'challenge', 'achievement']",
    );
    expect(viewSource).toContain('skipAfterFailedRead: true');
    for (const local of [
      'function ensureSettlementActions(',
      'function clearSettlementActions(',
      'function readAchievementSnapshot(',
      'createAchievementSettlement(',
      'createChallengeSettlement(',
      'createReportSaveAction(',
      'recordReportCard(',
      'recordDaily(',
      'toReportSummary(',
    ]) {
      expect(viewSource, local).not.toContain(local);
    }
  });

  it('delegates resume-save reads, writes and clears to the shared controller', () => {
    expect(viewSource).toContain(
      'createResumeController<MinesweeperRunState>(',
    );
    for (const local of [
      'readRunSave(',
      'writeRunSave(',
      'clearRunSave(',
      'runSaveModeForStart(',
    ]) {
      expect(viewSource, local).not.toContain(local);
    }
  });

  it('delegates difficulty pressed state and gamepad plumbing to shared helpers', () => {
    expect(viewSource).toMatch(
      /syncDifficultySelector\(\s*root,\s*findDifficultyForConfig\(currentConfig\),\s*'\[data-testid="difficulty-presets"\]',\s*\)/,
    );
    expect(viewSource).toMatch(
      /connectGamepadView\(\s*createGamepadView\(\s*controlsCard,\s*'minesweeper-hint',\s*gamepadHintFor\('minesweeper'\),\s*applyGamepadAction,\s*\{ hintPlacement: 'append', tap: true \},\s*\),\s*services\.gamepad,\s*'minesweeper',\s*listenerSignal,\s*\)/,
    );
    expect(viewSource).not.toContain('.subscribe(');
    expect(viewSource).not.toContain('unsubscribeGamepad');
    expect(viewSource).not.toContain('cleanupGamepad');
    expect(viewSource).not.toContain("dataset.testid = 'gamepad-hint'");
    expect(viewSource).not.toContain('handledGamepadPresses');
    expect(viewSource).not.toContain('gamepadHintElement');
  });

  it('delegates the page shell, heading, cards, overlay and announcer to shared templates', () => {
    for (const helper of [
      'gamePageShellHtml',
      'gameHeadingHtml',
      'panelCardHtml',
      'gameOverlayHtml',
      'announcerHtml',
    ]) {
      expect(viewSource, helper).toMatch(
        new RegExp(
          `import \\{[^}]*\\b${helper}\\b[^}]*\\} from '\\.\\.\\/game-view-shared';`,
        ),
      );
    }
    expect(viewSource).toContain('return gamePageShellHtml({');
    expect(viewSource).toContain('headingHtml: gameHeadingHtml({');
    expect(viewSource).toMatch(/\$\{gameOverlayHtml\(\{/);
    expect(viewSource).toContain('${announcerHtml()}');
    expect(viewSource.match(/\$\{panelCardHtml\(\{/g)).toHaveLength(4);
    for (const duplicate of [
      '<section class="minesweeper-game"',
      '<div class="game-heading">',
      '<div class="panel-card',
      '<p class="panel-kicker" data-testid="overlay-kicker"',
      '<p class="sr-only" data-testid="announcer"',
    ]) {
      expect(viewSource, duplicate).not.toContain(duplicate);
    }
  });

  it('reuses the shared debug helpers from view-runtime without local duplicates', () => {
    for (const name of [
      'abortError',
      'createMountSignal',
      'debugEnabled',
      'debugParams',
      'installDebugApi',
      'resolveDebugInt',
      'resolveOpeningSeed',
    ]) {
      expect(viewSource).toMatch(
        new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from '\\.\\.\\/view-runtime';`),
      );
    }
    expect(viewSource).toContain(
      'const [listenerSignal, disposeListenerSignal] = createMountSignal(mountSignal);',
    );
    expect(viewSource).toContain('installDebugApi<MinesweeperDebugApi>({');
    expect(viewSource).toContain('uninstallDebugApi?.()');
    expect(viewSource).toContain('resolveOpeningSeed(roundStart, debugSeed)');
    for (const local of [
      'function debugEnabled(',
      'function debugParams(',
      'function nextSeed(',
      'function debugWindow(',
      'interface MinesweeperDebugWindow',
      'function parseDebugInteger(',
      'function openingSeed(',
      'onMountAbort',
      'mountSignal.removeEventListener',
      'controller.abort()',
      '__playground',
    ]) {
      expect(viewSource, local).not.toContain(local);
    }
  });

  it('reuses the shared keycap helper without local glyph mapping', () => {
    expect(viewSource).toMatch(
      /import \{[^}]*\bkeycapLabelForCode\b[^}]*\} from '\.\.\/\.\.\/share\/keyboard-controls';/,
    );
    expect(viewSource).toContain('keycapLabelForCode(control.code)');
    for (const local of ['function keyGlyphForCode(', 'keyGlyphForCode(']) {
      expect(viewSource, local).not.toContain(local);
    }
  });

  it('delegates cell rendering, roving focus and click suppression to board-shared', () => {
    expect(viewSource).toMatch(
      /import \{[^}]*\bcellContent\b[^}]*\} from '\.\/board-shared';/s,
    );
    expect(viewSource).toMatch(
      /import \{[^}]*\bcellLabel\b[^}]*\bcellVisual\b[^}]*\} from '\.\/board-shared';/s,
    );
    expect(viewSource).toContain("from './board-shared';");
    expect(viewSource).toContain('createClickSuppressor()');
    expect(viewSource).toContain('createRovingFocus(() => cellButtons)');
    expect(viewSource).toContain('cellVisual(cell, {');
    expect(viewSource).toContain('cellContent(visual,');
    expect(viewSource).toContain('cellLabel(');
    for (const local of [
      'function cellVisual(',
      'function cellLabel(',
      'function cellContent(',
      'function applyRovingTabindex(',
      'function focusCell(',
      'function moveBoardFocus(',
      'function suppressNextClick(',
      'suppressedClicks',
      'activeTouchPointers',
    ]) {
      expect(viewSource, local).not.toContain(local);
    }
  });

  it('keeps the custom form submit listener on the stable form with the mount signal', () => {
    expect(viewSource).toMatch(
      /customForm\.addEventListener\(\s*'submit',/,
    );
    expect(viewSource).toMatch(
      /customForm\.addEventListener\(\s*'submit',[\s\S]*?listenerOptions,\s*\);/,
    );
    expect(viewSource).not.toMatch(/root\.addEventListener\(\s*'submit',/);
  });

  it('registers the submit listener on the stable custom form and aborts it on destroy', async () => {
    const submitRegistrations: Array<{
      target: EventTarget;
      signal: AbortSignal | undefined;
    }> = [];
    const originalAddEventListener = EventTarget.prototype.addEventListener;
    const addEventListenerSpy = vi
      .spyOn(EventTarget.prototype, 'addEventListener')
      .mockImplementation(function (
        this: EventTarget,
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) {
        if (type === 'submit') {
          submitRegistrations.push({
            target: this,
            signal:
              typeof options === 'object' && options !== null
                ? options.signal
                : undefined,
          });
        }
        return originalAddEventListener.call(this, type, listener, options);
      });
    try {
      const root = await mount(createServices().services);
      const form = root.querySelector<HTMLFormElement>(
        '[data-testid="custom-difficulty-form"]',
      );
      if (!form) {
        throw new Error('Expected the custom difficulty form');
      }
      expect(submitRegistrations).toHaveLength(1);
      expect(submitRegistrations[0]?.target).toBe(form);
      const signal = submitRegistrations[0]?.signal;
      expect(signal).toBeInstanceOf(AbortSignal);
      expect(signal?.aborted).toBe(false);
      mounted?.handle.destroy();
      expect(signal?.aborted).toBe(true);
    } finally {
      addEventListenerSpy.mockRestore();
    }
  });
});

describe('minesweeper board-shared cell rendering', () => {
  it('keeps rendered cell state, content and labels equivalent to the shared helpers', async () => {
    const { services } = createServices();
    const root = await mount(services);

    const assertSharedCell = (row: number, col: number, exposeMines: boolean) => {
      const snapshotCell = gameState().board[row]?.[col];
      const button = cell(root, row, col);
      const visual = cellVisual(snapshotCell, { exposeMines });
      expect(button.dataset.state, `${row},${col}`).toBe(visual);
      expect(button.dataset.revealed).toBe(
        snapshotCell?.revealed ? 'true' : undefined,
      );
      expect(button.textContent).toBe(
        cellContent(visual, snapshotCell?.adjacentMines ?? 0),
      );
      expect(button.getAttribute('aria-label')).toBe(
        cellLabel(row, col, visual, snapshotCell?.adjacentMines ?? 0),
      );
    };

    assertSharedCell(1, 1, false);
    flagCell(root, 2, 2);
    assertSharedCell(2, 2, false);
    clickCell(root, 1, 1);
    assertSharedCell(1, 1, false);
    clickCell(root, MINE_ROW, MINE_COL);
    expect(statusOf(root)).toBe('lost');
    assertSharedCell(MINE_ROW, MINE_COL, true);
    assertSharedCell(1, 1, true);
  });
});

describe('minesweeper shared page template', () => {
  it('renders the shared shell, heading, panel cards, overlay and announcer contract', async () => {
    const { services } = createServices();
    const root = await mount(services);

    const section = root.querySelector<HTMLElement>(
      '[data-testid="minesweeper-game"]',
    );
    expect(section?.tagName).toBe('SECTION');
    expect(section?.className).toBe('minesweeper-game');
    expect(section?.dataset.status).toBe('ready');
    expect([...section!.children].map((child) => child.className)).toEqual([
      'game-heading',
      'minesweeper-layout',
    ]);

    const heading = section!.querySelector<HTMLElement>('.game-heading')!;
    expect([...heading.children].map((child) => child.className)).toEqual([
      'back-link',
      'game-heading-copy',
      'minesweeper-hud',
    ]);
    expect(heading.querySelector('.eyebrow')?.textContent?.trim()).toBe(
      'DOM · 益智 · 经典',
    );
    expect(heading.querySelector('h1')?.textContent).toBe('扫雷 Minesweeper');
    const backLink = heading.querySelector<HTMLAnchorElement>('.back-link');
    expect(backLink?.getAttribute('href')).toBe('#/');
    expect(backLink?.textContent?.trim()).toBe('← 返回大厅');
    expect(backLink?.querySelector('[aria-hidden="true"]')?.textContent).toBe('←');
    expect(
      [...heading.querySelectorAll<HTMLElement>('.minesweeper-stat')].map(
        (stat) => [
          stat.querySelector('dt')?.textContent,
          stat.querySelector('dd')?.dataset.testid,
          stat.querySelector('dd')?.textContent,
        ],
      ),
    ).toEqual([
      ['剩余雷数', 'remaining-mines', '1'],
      ['用时', 'timer', '0:00'],
      ['状态', 'status', '待开始'],
    ]);

    const stage = root.querySelector<HTMLElement>(
      '[data-testid="minesweeper-stage"]',
    )!;
    expect(
      [...stage.children].map((child) => (child as HTMLElement).dataset.testid),
    ).toEqual(['minesweeper-board', 'overlay']);
    const overlay = stage.querySelector<HTMLElement>('[data-testid="overlay"]')!;
    expect(overlay.className).toBe('minesweeper-overlay');
    expect(overlay.hasAttribute('hidden')).toBe(true);
    expect(overlay.getAttribute('role')).toBe('group');
    expect(overlay.getAttribute('aria-labelledby')).toBe(
      'minesweeper-overlay-title',
    );
    expect(
      overlay.querySelector<HTMLElement>('#minesweeper-overlay-title')?.dataset.testid,
    ).toBe('overlay-title');
    expect(overlay.querySelector('[data-testid="overlay-score"]')).toBeNull();
    expect(
      [...overlay.querySelectorAll<HTMLElement>('[data-testid]')].map(
        (element) => element.dataset.testid,
      ),
    ).toEqual([
      'overlay-kicker',
      'overlay-title',
      'overlay-body',
      'overlay-actions',
      'overlay-primary',
    ]);
    expect(overlay.querySelector('[data-testid="overlay-primary"]')?.textContent).toBe(
      '再来一局',
    );

    const aside = root.querySelector<HTMLElement>('.minesweeper-panel')!;
    const cards = [...aside.children].filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.classList.contains('panel-card'),
    );
    expect(
      cards.map((card) => [
        card.querySelector('.panel-kicker')?.textContent,
        card.querySelector('h2')?.textContent,
        card.dataset.testid ?? null,
        card.getAttribute('aria-labelledby'),
      ]),
    ).toEqual([
      ['CONTROLS', '操作', null, null],
      ['STATUS', '本局', null, null],
      ['DIFFICULTY', '难度', null, 'minesweeper-difficulty-title'],
      ['BEST TIMES', '最高用时', 'scores-panel', 'minesweeper-scores-title'],
    ]);
    expect(cards[0]?.querySelector('[data-testid="keyboard-help-controls"]')).not.toBeNull();
    expect(
      cards[2]?.querySelector('[data-testid="keyboard-help-difficulty"]'),
    ).not.toBeNull();
    expect(cards[3]?.querySelector('[data-testid="keyboard-help-scores"]')).not.toBeNull();
    expect(cards[1]?.querySelector('[data-testid="restart-button"]')?.textContent).toBe(
      '重开',
    );

    const difficultyButtons = [
      ...cards[2]!.querySelectorAll<HTMLButtonElement>('[data-difficulty]'),
    ];
    expect(
      difficultyButtons.map((button) => [
        button.getAttribute('type'),
        button.dataset.difficulty,
        button.dataset.testid,
        button.getAttribute('aria-pressed'),
      ]),
    ).toEqual([
      ['button', 'beginner', 'difficulty-beginner', 'false'],
      ['button', 'intermediate', 'difficulty-intermediate', 'false'],
      ['button', 'expert', 'difficulty-expert', 'false'],
    ]);

    const announcer = aside.lastElementChild;
    expect(announcer?.tagName).toBe('P');
    expect(announcer?.className).toBe('sr-only');
    expect(announcer?.getAttribute('data-testid')).toBe('announcer');
    expect(announcer?.getAttribute('aria-live')).toBe('polite');
  });

  it('exposes the custom difficulty and board markup contract', async () => {
    const { services } = createServices();
    const root = await mount(services);

    const fields = ['rows', 'cols', 'mines'] as const;
    expect(
      fields.map((id) => {
        const input = root.querySelector<HTMLInputElement>(
          `[data-testid="custom-${id}"]`,
        );
        if (!input) {
          throw new Error(`Expected custom-${id} input`);
        }
        return [
          input.id,
          input.type,
          input.inputMode,
          input.min,
          input.max,
          input.step,
          input.name,
          input.value,
          root.querySelector(`label[for="minesweeper-custom-${id}"]`)?.textContent,
        ];
      }),
    ).toEqual([
      [
        'minesweeper-custom-rows',
        'number',
        'numeric',
        '5',
        '30',
        '1',
        'rows',
        '5',
        '行数',
      ],
      [
        'minesweeper-custom-cols',
        'number',
        'numeric',
        '5',
        '30',
        '1',
        'cols',
        '5',
        '列数',
      ],
      [
        'minesweeper-custom-mines',
        'number',
        'numeric',
        '1',
        '',
        '1',
        'mines',
        '1',
        '雷数',
      ],
    ]);

    const cells = [...root.querySelectorAll<HTMLButtonElement>('[data-cell]')];
    expect(cells).toHaveLength(ROWS * COLS);
    expect(
      cells.map((button) => [
        button.dataset.row,
        button.dataset.col,
        button.dataset.testid,
        button.getAttribute('type'),
        button.getAttribute('tabindex'),
      ]),
    ).toEqual(
      Array.from({ length: ROWS }, (_, row) =>
        Array.from({ length: COLS }, (_, col) => [
          String(row),
          String(col),
          `cell-${row}-${col}`,
          'button',
          row === 0 && col === 0 ? '0' : '-1',
        ]),
      ).flat(),
    );
  });
});

describe('minesweeper mount lifecycle helpers', () => {
  it('keeps the newer debug API when an earlier mount is destroyed', async () => {
    window.location.hash = BOARD_HASH;
    const firstRoot = document.createElement('div');
    const secondRoot = document.createElement('div');
    document.body.append(firstRoot, secondRoot);
    const firstHandle = await mountMinesweeper(
      firstRoot,
      createServices().services,
      new AbortController().signal,
    );
    const firstApi = debugApi();
    expect(firstApi).toBeDefined();
    try {
      const secondHandle = await mountMinesweeper(
        secondRoot,
        createServices().services,
        new AbortController().signal,
      );
      const secondApi = debugApi();
      expect(secondApi).toBeDefined();
      expect(secondApi).not.toBe(firstApi);
      try {
        firstHandle.destroy();
        expect(debugApi()).toBe(secondApi);
      } finally {
        secondHandle.destroy();
      }
      expect(debugApi()).toBeUndefined();
    } finally {
      firstHandle.destroy();
      firstRoot.remove();
      secondRoot.remove();
    }
  });
});

describe('minesweeper debug query boundaries', () => {
  interface DebugBoard {
    readonly rows: number;
    readonly cols: number;
    readonly mines: number;
  }

  async function boardFor(hash: string): Promise<DebugBoard> {
    const { services } = createServices();
    const root = await mount(services, hash);
    const state = gameState();
    const board = { rows: state.rows, cols: state.cols, mines: state.mineCount };
    expect(textOf(root, 'remaining-mines')).toBe(String(board.mines));
    expect(root.querySelectorAll('[data-cell]')).toHaveLength(board.rows * board.cols);
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
    return board;
  }

  it('accepts the inclusive debug row, column and mine-count bounds', async () => {
    expect(
      await boardFor(
        '#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=1&safeFirst=0',
      ),
    ).toEqual({ rows: 5, cols: 5, mines: 1 });
    expect(
      await boardFor('#/games/minesweeper?debug=1&rows=30&cols=5&mineCount=10'),
    ).toEqual({ rows: 30, cols: 5, mines: 10 });
    expect(
      await boardFor('#/games/minesweeper?debug=1&rows=5&cols=30&mineCount=10'),
    ).toEqual({ rows: 5, cols: 30, mines: 10 });
    expect(
      await boardFor(
        '#/games/minesweeper?debug=1&rows=30&cols=30&mineCount=899&safeFirst=0',
      ),
    ).toEqual({ rows: 30, cols: 30, mines: 899 });
  });

  it('falls back to the field default for an out-of-range debug value', async () => {
    expect(
      await boardFor('#/games/minesweeper?debug=1&rows=4&cols=16&mineCount=40'),
    ).toEqual({ rows: 9, cols: 16, mines: 40 });
    expect(
      await boardFor('#/games/minesweeper?debug=1&rows=31&cols=16&mineCount=40'),
    ).toEqual({ rows: 9, cols: 16, mines: 40 });
    expect(
      await boardFor('#/games/minesweeper?debug=1&rows=16&cols=4&mineCount=40'),
    ).toEqual({ rows: 16, cols: 9, mines: 40 });
    expect(
      await boardFor('#/games/minesweeper?debug=1&rows=16&cols=31&mineCount=40'),
    ).toEqual({ rows: 16, cols: 9, mines: 40 });
    expect(
      await boardFor('#/games/minesweeper?debug=1&rows=16&cols=16&mineCount=0'),
    ).toEqual({ rows: 16, cols: 16, mines: 10 });
    expect(
      await boardFor('#/games/minesweeper?debug=1&rows=16&cols=16&mineCount=900'),
    ).toEqual({ rows: 16, cols: 16, mines: 10 });
  });

  it('trims numeric tokens and falls back per field for blank or invalid tokens', async () => {
    expect(
      await boardFor(
        '#/games/minesweeper?debug=1&rows=%2016%20&cols=%2016%20&mineCount=%2040%20',
      ),
    ).toEqual({ rows: 16, cols: 16, mines: 40 });
    for (const token of ['%20', 'abc', '16.5', '-16']) {
      expect(
        await boardFor(
          `#/games/minesweeper?debug=1&rows=${token}&cols=16&mineCount=40`,
        ),
        token,
      ).toEqual({ rows: 9, cols: 16, mines: 40 });
    }
    expect(
      await boardFor('#/games/minesweeper?debug=1&rows=16&cols=16&mineCount=abc'),
    ).toEqual({ rows: 16, cols: 16, mines: 10 });
  });

  it('falls back to the beginner board for an invalid combination', async () => {
    expect(
      await boardFor('#/games/minesweeper?debug=1&rows=8&cols=8&mineCount=64'),
    ).toEqual({ rows: 9, cols: 9, mines: 10 });
    expect(
      await boardFor(
        '#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=20&safeFirst=1',
      ),
    ).toEqual({ rows: 9, cols: 9, mines: 10 });
  });

  it('falls back to first-click-safe for blank or invalid safeFirst tokens', async () => {
    for (const token of ['%20', 'maybe', 'TRUE']) {
      const { services } = createServices();
      const root = await mount(
        services,
        `#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=1&safeFirst=${token}&mines=0,0`,
      );
      // A blank or unknown safeFirst token only falls back for that field: the
      // valid rows/cols/mineCount board must survive instead of collapsing to
      // the default beginner board.
      const state = gameState();
      expect(
        { rows: state.rows, cols: state.cols, mines: state.mineCount },
        token,
      ).toEqual({ rows: 5, cols: 5, mines: 1 });
      expect(textOf(root, 'remaining-mines'), token).toBe('1');
      expect(root.querySelectorAll('[data-cell]'), token).toHaveLength(25);
      clickCell(root, MINE_ROW, MINE_COL);
      expect(statusOf(root), token).toBe('playing');
      mounted?.handle.destroy();
      mounted?.root.remove();
      mounted = null;
    }

    const { services } = createServices();
    const root = await mount(
      services,
      '#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=1&safeFirst=0&mines=0,0',
    );
    clickCell(root, MINE_ROW, MINE_COL);
    expect(statusOf(root)).toBe('lost');
  });

  async function plantedMines(hash: string): Promise<string[]> {
    const { services } = createServices();
    const root = await mount(services, hash);
    clickCell(root, 4, 4);
    expect(statusOf(root)).toBe('playing');
    const mines = mineCells(gameState());
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
    return mines;
  }

  it('locks shared integer parsing for whitespace and non-decimal mine tokens', async () => {
    const base =
      '#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=3&safeFirst=0';
    expect(
      await plantedMines(`${base}&mines=0,0;%201%20,%201%20;1,2`),
    ).toEqual(['0,0', '1,1', '1,2']);
    // `resolveDebugInt` parses with `Number()`, so explicit plus signs,
    // hexadecimal numerals and scientific notation are valid integer tokens.
    expect(await plantedMines(`${base}&mines=%2B0,0;1,0x1;1e0,2`)).toEqual([
      '0,0',
      '1,1',
      '1,2',
    ]);
  });

  it('rejects blank, malformed, out-of-range and duplicate mine layouts as a whole', async () => {
    const oneMine =
      '#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=1&safeFirst=0';
    // Without a fixed layout the seeded board plants (3,0) for seed 1.
    const randomOne = ['3,0'];
    expect(await plantedMines(oneMine)).toEqual(randomOne);
    for (const layout of [
      '',
      '0,',
      ',0',
      '0',
      '0,1.5',
      '0,5',
      '0,0,0',
      '0,0;0,1',
    ]) {
      expect(
        await plantedMines(`${oneMine}&mines=${layout}`),
        layout,
      ).toEqual(randomOne);
    }

    const twoMines =
      '#/games/minesweeper?debug=1&rows=5&cols=5&mineCount=2&safeFirst=0';
    const randomTwo = await plantedMines(twoMines);
    expect(randomTwo).toEqual(['0,0', '3,0']);
    for (const layout of ['0,0;0,0', '0,0', '0,5;0,0']) {
      expect(
        await plantedMines(`${twoMines}&mines=${layout}`),
        layout,
      ).toEqual(randomTwo);
    }
  });

  it('keeps the documented debug seed 1 for a blank seed token', async () => {
    const { services } = createServices();
    const root = await mount(services, `${BOARD_HASH}&seed=%20`);
    clickCell(root, 2, 2);
    expect(statusOf(root)).toBe('won');
    expect(decodeSettlementAction(root).seed).toBe(1);
  });
});

describe('minesweeper gamepad controls', () => {
  function gamepadHint(root: HTMLElement): HTMLElement | null {
    return root.querySelector<HTMLElement>('[data-testid="gamepad-hint"]');
  }

  it('moves board focus with direction edges and clamps at every edge', async () => {
    const gamepad = new FakeGamepad();
    const { services } = createServices(new MemoryStore(), gamepad);
    const root = await mount(services);

    expect(gamepad.subscribeCalls).toBe(1);
    expect(gamepad.options).toEqual({ gameId: 'minesweeper' });

    // A physical press arrives as press + tap; the paired tap must not move
    // the focus a second time.
    gamepad.press('right');
    expect(document.activeElement).toBe(cell(root, 0, 1));
    expect(document.activeElement).toBeInstanceOf(HTMLButtonElement);
    expect(tabStops(root)).toEqual([cell(root, 0, 1)]);
    gamepad.release('right');
    expect(document.activeElement).toBe(cell(root, 0, 1));

    gamepad.press('down');
    gamepad.release('down');
    expect(document.activeElement).toBe(cell(root, 1, 1));
    // A tap-only edge (a service that omits press) still moves exactly once.
    gamepad.emitAction('left', 'tap');
    expect(document.activeElement).toBe(cell(root, 1, 0));
    gamepad.press('up');
    gamepad.release('up');
    expect(document.activeElement).toBe(cell(root, 0, 0));

    // Clamp at the top-left with focus still on the native cell button.
    gamepad.press('up');
    gamepad.release('up');
    gamepad.press('left');
    gamepad.release('left');
    expect(document.activeElement).toBe(cell(root, 0, 0));
    expect(tabStops(root)).toEqual([cell(root, 0, 0)]);

    cell(root, ROWS - 1, COLS - 1).focus();
    gamepad.press('down');
    gamepad.release('down');
    expect(document.activeElement).toBe(cell(root, ROWS - 1, COLS - 1));
    gamepad.press('right');
    gamepad.release('right');
    expect(document.activeElement).toBe(cell(root, ROWS - 1, COLS - 1));
    gamepad.press('up');
    gamepad.release('up');
    expect(document.activeElement).toBe(cell(root, ROWS - 2, COLS - 1));
    gamepad.press('left');
    gamepad.release('left');
    expect(document.activeElement).toBe(cell(root, ROWS - 2, COLS - 2));
    expect(tabStops(root)).toEqual([cell(root, ROWS - 2, COLS - 2)]);
  });

  it('keeps direction and restart inert behind the resume prompt', async () => {
    const store = new MemoryStore();
    const first = await mount(createServices(store, new FakeGamepad()).services);
    clickCell(first, 1, 1);
    expect(statusOf(first)).toBe('playing');
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
    const savedRaw = store.getItem('playground:v1:minesweeper.run');
    expect(savedRaw).not.toBeNull();

    const gamepad = new FakeGamepad();
    const remounted = await mount(createServices(store, gamepad).services);
    expect(
      remounted.querySelector('[data-testid="run-resume-prompt"]'),
    ).not.toBeNull();
    const resumeButton = remounted.querySelector<HTMLButtonElement>(
      '[data-testid="run-resume"]',
    );
    if (!resumeButton) {
      throw new Error('Expected the run-resume button');
    }
    // The prompt owns focus; neither the arrow edges nor restart may move
    // focus (or the roving tab stop) behind it or touch the frozen board.
    expect(document.activeElement).toBe(resumeButton);
    expect(tabStops(remounted)).toEqual([cell(remounted, 0, 0)]);

    for (const action of ['up', 'down', 'left', 'right'] as const) {
      gamepad.press(action);
      gamepad.release(action);
    }
    expect(document.activeElement).toBe(resumeButton);
    expect(tabStops(remounted)).toEqual([cell(remounted, 0, 0)]);
    expect(statusOf(remounted)).toBe('ready');
    expect(cell(remounted, 1, 1).dataset.revealed).toBeUndefined();
    expect(store.getItem('playground:v1:minesweeper.run')).toBe(savedRaw);

    gamepad.press('restart');
    gamepad.release('restart');
    expect(
      remounted.querySelector('[data-testid="run-resume-prompt"]'),
    ).not.toBeNull();
    expect(document.activeElement).toBe(resumeButton);
    expect(tabStops(remounted)).toEqual([cell(remounted, 0, 0)]);
    expect(statusOf(remounted)).toBe('ready');
    expect(cell(remounted, 1, 1).dataset.revealed).toBeUndefined();
    expect(store.getItem('playground:v1:minesweeper.run')).toBe(savedRaw);
  });

  it('keeps direction from moving focus off the won or lost settlement button', async () => {
    const gamepad = new FakeGamepad();
    const root = await mount(createServices(new MemoryStore(), gamepad).services);
    gamepad.connect(0);
    // Open a safe cell first so the fixed debug layout is planted.
    clickCell(root, 1, 1);
    expect(statusOf(root)).toBe('playing');
    winRemainingSafeCells(root);
    expect(statusOf(root)).toBe('won');
    const wonPrimary = overlayPrimary(root);
    expect(document.activeElement).toBe(wonPrimary);
    const wonTabStops = tabStops(root);

    for (const action of ['up', 'down', 'left', 'right'] as const) {
      gamepad.press(action);
      gamepad.release(action);
    }
    expect(document.activeElement).toBe(wonPrimary);
    expect(tabStops(root)).toEqual(wonTabStops);

    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
    const lossGamepad = new FakeGamepad();
    const lossRoot = await mount(
      createServices(new MemoryStore(), lossGamepad).services,
    );
    lossGamepad.connect(0);
    clickCell(lossRoot, MINE_ROW, MINE_COL);
    expect(statusOf(lossRoot)).toBe('lost');
    const lostPrimary = overlayPrimary(lossRoot);
    expect(document.activeElement).toBe(lostPrimary);
    const lostTabStops = tabStops(lossRoot);

    for (const action of ['up', 'down', 'left', 'right'] as const) {
      lossGamepad.press(action);
      lossGamepad.release(action);
    }
    expect(document.activeElement).toBe(lostPrimary);
    expect(tabStops(lossRoot)).toEqual(lostTabStops);
  });

  it('reveals with primary, toggles flags with flag, and restarts with restart', async () => {
    const gamepad = new FakeGamepad();
    const { services, play } = createServices(new MemoryStore(), gamepad);
    const root = await mount(services);

    // Move from the top-left to a guaranteed safe cell next to the fixed mine.
    gamepad.press('right');
    gamepad.release('right');
    gamepad.press('down');
    gamepad.release('down');
    expect(document.activeElement).toBe(cell(root, 1, 1));

    gamepad.press('primary');
    gamepad.release('primary');
    expect(snapshotCell(1, 1).revealed).toBe(true);
    expect(snapshotCell(1, 1).flagged).toBe(false);
    expect(statusOf(root)).toBe('playing');
    expect(cell(root, 1, 1).getAttribute('aria-label')).toContain('已翻开');
    expect(announcerText(root)).toContain('第 2 行第 2 列，已翻开');
    expect(play).toHaveBeenLastCalledWith('reveal');
    expect(document.activeElement).toBe(cell(root, 1, 1));

    gamepad.press('right');
    gamepad.release('right');
    expect(document.activeElement).toBe(cell(root, 1, 2));
    gamepad.press('flag');
    gamepad.release('flag');
    expect(snapshotCell(1, 2).flagged).toBe(true);
    expect(snapshotCell(1, 2).revealed).toBe(false);
    expect(cell(root, 1, 2).dataset.state).toBe('flagged');
    expect(textOf(root, 'remaining-mines')).toBe('0');
    expect(textOf(root, 'flag-count')).toBe('1');
    expect(announcerText(root)).toBe('已插旗');
    expect(play).toHaveBeenLastCalledWith('flag');

    gamepad.press('flag');
    gamepad.release('flag');
    expect(snapshotCell(1, 2).flagged).toBe(false);
    expect(cell(root, 1, 2).dataset.state).toBe('hidden');
    expect(textOf(root, 'remaining-mines')).toBe('1');
    expect(textOf(root, 'flag-count')).toBe('0');
    expect(announcerText(root)).toBe('已取消插旗');

    // Y restarts the existing round just like the restart button.
    gamepad.press('flag');
    gamepad.release('flag');
    gamepad.press('restart');
    gamepad.release('restart');
    expect(snapshotCell(1, 2).flagged).toBe(false);
    expect(snapshotCell(1, 1).revealed).toBe(false);
    expect(statusOf(root)).toBe('ready');
    expect(textOf(root, 'remaining-mines')).toBe('1');
    expect(textOf(root, 'flag-count')).toBe('0');
    expect(textOf(root, 'timer')).toBe('0:00');
    expect(announcerText(root)).toBe('游戏重新开始');
  });

  it('shows one shared hint only while a controller is connected', async () => {
    const baselineRoot = await mount(createServices().services);
    const baselineHtml = baselineRoot.innerHTML;
    expect(gamepadHint(baselineRoot)).toBeNull();
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;

    const gamepad = new FakeGamepad();
    const root = await mount(createServices(new MemoryStore(), gamepad).services);
    // No controller yet: the view must render exactly the pre-gamepad DOM.
    expect(root.innerHTML).toBe(baselineHtml);
    expect(gamepadHint(root)).toBeNull();
    expect(root.querySelectorAll('[data-testid="gamepad-hint"]')).toHaveLength(0);

    gamepad.connect(0);
    const hint = gamepadHint(root);
    expect(hint).not.toBeNull();
    expect(root.querySelectorAll('[data-testid="gamepad-hint"]')).toHaveLength(1);
    expect(hint?.textContent).toBe(gamepadHintFor('minesweeper'));
    expect(
      root.querySelector('.minesweeper-panel .panel-card')?.contains(hint),
    ).toBe(true);

    // A repeated connection and a second pad keep the single shared hint;
    // disconnecting one of two leaves it until the last controller is gone.
    gamepad.connect(0);
    gamepad.connect(1);
    expect(root.querySelectorAll('[data-testid="gamepad-hint"]')).toHaveLength(1);
    gamepad.disconnect(0);
    expect(gamepadHint(root)?.textContent).toBe(gamepadHintFor('minesweeper'));
    gamepad.disconnect(1);
    expect(gamepadHint(root)).toBeNull();
    expect(root.querySelectorAll('[data-testid="gamepad-hint"]')).toHaveLength(0);

    gamepad.connect(0);
    expect(root.querySelectorAll('[data-testid="gamepad-hint"]')).toHaveLength(1);
  });

  it('shows the hint for a controller that was already connected at mount', async () => {
    const gamepad = new FakeGamepad();
    gamepad.connect(0);
    const root = await mount(createServices(new MemoryStore(), gamepad).services);

    expect(root.querySelectorAll('[data-testid="gamepad-hint"]')).toHaveLength(1);
    expect(gamepadHint(root)?.textContent).toBe(gamepadHintFor('minesweeper'));
  });

  it('mounts when the initial connected list is unreadable and hints on a later connection', async () => {
    const gamepad = new FakeGamepad();
    const connectedIndices = vi
      .spyOn(gamepad, 'connectedIndices')
      .mockImplementation(() => {
        throw new Error('unavailable');
      });
    try {
      const root = await mount(createServices(new MemoryStore(), gamepad).services);

      expect(gamepad.subscribeCalls).toBe(1);
      expect(gamepad.options).toEqual({ gameId: 'minesweeper' });
      expect(gamepadHint(root)).toBeNull();

      gamepad.emit({
        type: 'connection',
        index: 0,
        connected: true,
        connectedIndices: [0],
      });
      expect(gamepadHint(root)?.textContent).toBe(gamepadHintFor('minesweeper'));
    } finally {
      connectedIndices.mockRestore();
    }
  });

  it('reads d-pad and left-stick edges through the shared runtime', async () => {
    let frame: ((time: number) => void) | null = null;
    const pad = {
      index: 0,
      connected: true,
      buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
      axes: [0, 0],
    };
    const service = new GamepadService({
      getGamepads: () => [pad],
      requestAnimationFrame: (callback) => {
        frame = callback;
        return 1;
      },
      cancelAnimationFrame: () => {
        frame = null;
      },
      eventSource: null,
    });
    const step = (): void => {
      const callback = frame;
      frame = null;
      callback?.(0);
    };
    try {
      const root = await mount(createServices(new MemoryStore(), service).services);
      expect(root.querySelectorAll('[data-testid="gamepad-hint"]')).toHaveLength(1);
      expect(gamepadHint(root)?.textContent).toBe(gamepadHintFor('minesweeper'));
      expect(frame).not.toBeNull();

      // Left stick past the shared 0.5 deadzone moves one cell, and holding
      // the axis across frames does not repeat the move.
      pad.axes[0] = 0.9;
      step();
      expect(document.activeElement).toBe(cell(root, 0, 1));
      step();
      expect(document.activeElement).toBe(cell(root, 0, 1));
      pad.axes[0] = 0;
      step();

      // D-pad down (standard button 13) uses the same logical edge.
      pad.buttons[13] = { pressed: true };
      step();
      expect(document.activeElement).toBe(cell(root, 1, 1));
      step();
      expect(document.activeElement).toBe(cell(root, 1, 1));
      pad.buttons[13] = { pressed: false };
      step();

      // Disconnecting the only pad removes the hint.
      pad.connected = false;
      step();
      expect(gamepadHint(root)).toBeNull();
      expect(root.querySelectorAll('[data-testid="gamepad-hint"]')).toHaveLength(0);
    } finally {
      service.destroy();
    }
  });

  it('releases the subscription and hint when the mount signal aborts', async () => {
    const gamepad = new FakeGamepad();
    gamepad.connect(0);
    const controller = new AbortController();
    const root = await mount(
      createServices(new MemoryStore(), gamepad).services,
      BOARD_HASH,
      undefined,
      controller.signal,
    );
    expect(gamepadHint(root)).not.toBeNull();
    const listener = gamepad.listener;

    controller.abort();
    expect(gamepad.unsubscribeCalls).toBe(1);
    expect(gamepadHint(root)).toBeNull();

    // The listener-scoped signal is aborted with the mount, so the board
    // click listener stopped working too instead of acting on the dead mount.
    clickCell(root, MINE_ROW, MINE_COL);
    expect(statusOf(root)).toBe('ready');
    expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();

    gamepad.press('primary');
    gamepad.press('restart');
    listener?.({ type: 'action', index: 0, action: 'primary', phase: 'tap', pressed: true });
    expect(statusOf(root)).toBe('ready');
    expect(snapshotCell(0, 0).revealed).toBe(false);
    expect(snapshotCell(0, 0).flagged).toBe(false);
  });

  it('releases the subscription and ignores late gamepad events after destroy', async () => {
    const gamepad = new FakeGamepad();
    const root = await mount(createServices(new MemoryStore(), gamepad).services);
    gamepad.connect(0);
    gamepad.press('right');
    gamepad.release('right');
    gamepad.press('primary');
    gamepad.release('primary');
    expect(document.activeElement).toBe(cell(root, 0, 1));
    expect(snapshotCell(0, 1).revealed).toBe(true);
    expect(statusOf(root)).toBe('playing');
    expect(gamepadHint(root)).not.toBeNull();
    const listener = gamepad.listener;
    expect(listener).not.toBeNull();

    mounted?.handle.destroy();
    expect(gamepad.unsubscribeCalls).toBe(1);
    expect(gamepadHint(root)).toBeNull();

    // Even a service that keeps pushing events cannot act on the dead mount.
    gamepad.press('restart');
    gamepad.press('down');
    gamepad.press('flag');
    listener?.({
      type: 'action',
      index: 0,
      action: 'restart',
      phase: 'tap',
      pressed: true,
    });
    listener?.({
      type: 'connection',
      index: 0,
      connected: true,
      connectedIndices: [0],
    });
    // The debug seam is gone after destroy, so assert on the visible board.
    expect(statusOf(root)).toBe('playing');
    expect(cell(root, 0, 1).dataset.revealed).toBe('true');
    expect(cell(root, 1, 1).dataset.state).toBe('hidden');
    expect(document.activeElement).toBe(cell(root, 0, 1));
    expect(gamepadHint(root)).toBeNull();
  });

  it('drives the board without keyboard events, clicks, new storage keys, or network requests', async () => {
    const gamepad = new FakeGamepad();
    const store = new MemoryStore();
    const { services } = createServices(store, gamepad);
    const root = await mount(services);
    gamepad.connect(0);

    const keydown = vi.fn();
    const keyup = vi.fn();
    const click = vi.fn();
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('click', click);
    const fetchSpy =
      typeof globalThis.fetch === 'function'
        ? vi.spyOn(globalThis, 'fetch')
        : null;
    const xhrOpen = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const xhrSend = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const webSocketSend = vi.spyOn(WebSocket.prototype, 'send');
    try {
      gamepad.press('right');
      gamepad.release('right');
      gamepad.press('primary');
      gamepad.release('primary');
      expect(document.activeElement).toBe(cell(root, 0, 1));
      expect(snapshotCell(0, 1).revealed).toBe(true);
      expect(store.keys()).toEqual(['playground:v1:minesweeper.run']);

      gamepad.press('flag');
      gamepad.release('flag');
      gamepad.press('flag');
      gamepad.release('flag');
      gamepad.press('restart');
      gamepad.release('restart');
      expect(statusOf(root)).toBe('ready');
      expect(store.keys()).toEqual([]);

      expect(keydown).not.toHaveBeenCalled();
      expect(keyup).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
      expect(fetchSpy?.mock.calls ?? []).toHaveLength(0);
      expect(xhrOpen).not.toHaveBeenCalled();
      expect(xhrSend).not.toHaveBeenCalled();
      expect(webSocketSend).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('click', click);
      vi.restoreAllMocks();
    }
  });
});

describe('minesweeper large-board warning', () => {
  function largeBoardState(root: HTMLElement): string | undefined {
    return root.querySelector<HTMLElement>('[data-testid="minesweeper-game"]')
      ?.dataset.largeBoard;
  }

  it('marks boards wider than nine columns and exposes readable warning copy', async () => {
    const { services } = createServices();
    const root = await mount(services);

    const warning = root.querySelector<HTMLElement>(
      '[data-testid="board-size-warning"]',
    );
    expect(warning).not.toBeNull();
    expect(warning?.getAttribute('role')).toBe('status');
    expect(warning?.textContent).toContain('≥36px');
    expect(warning?.textContent).toContain('9×9');
    expect(warning?.textContent).toContain('横屏');
    expect(warning?.textContent).toContain('更小的棋盘');

    // The default 5×5 debug board is not a large board; the preset 9×9 stays
    // at the guaranteed width, while a wide custom board flips the state.
    expect(largeBoardState(root)).toBe('false');
    debugApi()?.setConfig(BEGINNER_CONFIG);
    expect(largeBoardState(root)).toBe('false');
    debugApi()?.setConfig({
      rows: 16,
      cols: 30,
      mines: 99,
      firstClickSafe: true,
    });
    expect(largeBoardState(root)).toBe('true');

    // Switching back to 9×9 must clear the state, not just leave the warning
    // hidden by CSS.
    debugApi()?.setConfig(BEGINNER_CONFIG);
    expect(largeBoardState(root)).toBe('false');
  });
});

describe('minesweeper square-board state', () => {
  function squareBoardState(root: HTMLElement): string | undefined {
    return root.querySelector<HTMLElement>('[data-testid="minesweeper-game"]')
      ?.dataset.squareBoard;
  }

  it('marks only boards whose rows and columns match', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // The default 5×5 debug board and the 9×9 preset are square; a wide custom
    // board must not inherit the square-board stage ratio.
    expect(squareBoardState(root)).toBe('true');
    debugApi()?.setConfig(BEGINNER_CONFIG);
    expect(squareBoardState(root)).toBe('true');
    debugApi()?.setConfig({
      rows: 16,
      cols: 30,
      mines: 99,
      firstClickSafe: true,
    });
    expect(squareBoardState(root)).toBe('false');
    debugApi()?.setConfig({
      rows: 16,
      cols: 16,
      mines: 40,
      firstClickSafe: true,
    });
    expect(squareBoardState(root)).toBe('true');

    debugApi()?.setConfig(BEGINNER_CONFIG);
    expect(squareBoardState(root)).toBe('true');
  });
});

describe('minesweeper best-time leaderboard', () => {
  it('starts from an empty table with the empty-state copy', async () => {
    const { services, store } = createServices();
    const root = await mount(services);

    expect(
      root.querySelector<HTMLElement>('[data-testid="scores-empty"]')?.textContent,
    ).toBe('还没有记录');
    expect(isHidden(root, 'scores-empty')).toBe(false);
    expect(isHidden(root, 'scores-presets')).toBe(true);
    expect(isHidden(root, 'scores-custom')).toBe(true);
    expect(store.getItem(SCORES_STORE_KEY)).toBeNull();
  });

  it('keeps the clear action visible but disabled on an empty table', async () => {
    const { services } = createServices();
    const root = await mount(services);

    const button = clearScoresButton(root);
    expect(button.hidden).toBe(false);
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('清空记录');

    // A disabled button cannot run the clear action.
    button.click();
    expect(isHidden(root, 'scores-empty')).toBe(false);
    expect(announcerText(root)).toBe('');
  });

  it('clears every score in one click while other game and settings keys survive', async () => {
    const { services, store } = createServices();
    store.setItem('playground:v1:snake.highscore', '42');
    store.setItem('playground:v1:settings.sound', 'off');
    store.setItem('playground:v1:snake.lastPlayed', '1700000000000');
    const scores = createMinesweeperScores(services.storage);
    scores.record(bucketForConfig(BEGINNER_CONFIG), 1_200);
    scores.record(
      bucketForConfig({ rows: 12, cols: 12, mines: 20, firstClickSafe: true }),
      7_000,
    );

    const root = await mount(services);
    expect(isHidden(root, 'scores-empty')).toBe(true);
    expect(isHidden(root, 'scores-presets')).toBe(false);
    expect(scoreText(root, 'beginner')).toBe('0:01');
    expect(scoreText(root, 'custom:12x12x20:safe')).toBe('0:07');

    const button = clearScoresButton(root);
    expect(button.disabled).toBe(false);
    button.click();

    // The panel switches to the empty state right away and the whole score key
    // is gone; a second click is harmless because the button is disabled again.
    expect(isHidden(root, 'scores-empty')).toBe(false);
    expect(isHidden(root, 'scores-presets')).toBe(true);
    expect(isHidden(root, 'scores-custom')).toBe(true);
    expect(store.getItem(SCORES_STORE_KEY)).toBeNull();
    expect(button.disabled).toBe(true);
    expect(announcerText(root)).toBe('最高用时记录已清空');

    // Other games and settings share the same underlying store and must remain.
    expect(store.getItem('playground:v1:snake.highscore')).toBe('42');
    expect(store.getItem('playground:v1:settings.sound')).toBe('off');
    expect(store.getItem('playground:v1:snake.lastPlayed')).toBe('1700000000000');
  });

  it('records the winning time immediately for the active bucket', async () => {
    const { services } = createServices();
    const root = await mount(services);

    clickCell(root, 2, 2);
    expect(statusOf(root)).toBe('won');
    const state = gameState();
    const expected = displayTime(state.elapsedMs);

    expect(scoreText(root, CUSTOM_BUCKET)).toBe(expected);
    expect(scoreRow(root, CUSTOM_BUCKET)?.textContent).toContain(
      '自定义 5×5 / 1 雷（首点不安全）',
    );
    expect(isHidden(root, 'scores-empty')).toBe(true);
    expect(isHidden(root, 'scores-presets')).toBe(false);
    expect(isHidden(root, 'scores-custom')).toBe(false);
    // Preset rows keep their fixed order and use a placeholder when they have
    // no record yet.
    expect(scoreText(root, 'beginner')).toBe('—');
    expect(scoreText(root, 'intermediate')).toBe('—');
    expect(scoreText(root, 'expert')).toBe('—');
    expect(
      createMinesweeperScores(services.storage).best(
        bucketForConfig({ rows: 5, cols: 5, mines: 1, firstClickSafe: false }),
      ),
    ).toBe(state.elapsedMs);
  });

  it('shows a preset win in its fixed preset row', async () => {
    const { services } = createServices();
    const root = await mount(services, PRESET_WIN_HASH);

    clickCell(root, 8, 8);
    expect(statusOf(root)).toBe('won');
    expect(scoreText(root, 'beginner')).toBe(displayTime(gameState().elapsedMs));
    expect(isHidden(root, 'scores-custom')).toBe(true);

    const presetIds = Array.from(
      root.querySelectorAll(
        '[data-testid="scores-presets"] [data-score-bucket]',
      ),
    ).map((row) => row.getAttribute('data-score-bucket'));
    expect(presetIds).toEqual(['beginner', 'intermediate', 'expert']);
  });

  it('never records a lost game', async () => {
    const { services, store } = createServices();
    const root = await mount(services);

    clickCell(root, MINE_ROW, MINE_COL);
    expect(statusOf(root)).toBe('lost');
    expect(isHidden(root, 'scores-empty')).toBe(false);
    expect(isHidden(root, 'scores-presets')).toBe(true);
    expect(scoreRow(root, CUSTOM_BUCKET)).toBeNull();
    expect(store.getItem(SCORES_STORE_KEY)).toBeNull();
  });

  it('writes a win once and never again on restart or a difficulty change', async () => {
    const { services, store } = createServices();
    const setItem = vi.spyOn(store, 'setItem');
    const root = await mount(services);
    const scoreWrites = (): unknown[][] =>
      setItem.mock.calls.filter(([key]) => key === SCORES_STORE_KEY);

    clickCell(root, 2, 2);
    expect(statusOf(root)).toBe('won');
    const shown = scoreText(root, CUSTOM_BUCKET);
    expect(scoreWrites()).toHaveLength(1);

    clickRestart(root);
    expect(statusOf(root)).toBe('ready');
    expect(scoreText(root, CUSTOM_BUCKET)).toBe(shown);
    expect(scoreWrites()).toHaveLength(1);

    const api = debugApi();
    expect(api).toBeDefined();
    api?.setConfig(BEGINNER_CONFIG);
    expect(statusOf(root)).toBe('ready');
    // Prove the rebuild really happened instead of letting a missing debug
    // seam make the optional call a silent no-op.
    expect(root.querySelectorAll('[data-cell]')).toHaveLength(81);
    expect(
      root
        .querySelector<HTMLButtonElement>('[data-testid="difficulty-beginner"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(scoreWrites()).toHaveLength(1);
  });

  it('re-reads the stored table on restart instead of keeping the old DOM', async () => {
    const { services, store } = createServices();
    const root = await mount(services);
    // The mounted view starts from an empty table; this DOM snapshot is what a
    // stale restart would keep showing.
    expect(isHidden(root, 'scores-empty')).toBe(false);
    expect(scoreText(root, 'beginner')).toBe('—');

    // Another tab records a best time while this view is open. Restart must
    // re-read storage: without renderScores() the empty state and the
    // placeholder would survive even though the store has a record.
    createMinesweeperScores(services.storage).record(
      bucketForConfig(BEGINNER_CONFIG),
      1_200,
    );
    clickRestart(root);
    expect(isHidden(root, 'scores-empty')).toBe(true);
    expect(isHidden(root, 'scores-presets')).toBe(false);
    expect(scoreText(root, 'beginner')).toBe('0:01');

    // The same re-read must notice corruption written by another tab and drop
    // the whole table instead of rendering the previous rows.
    store.setItem(SCORES_STORE_KEY, '{not-json');
    clickRestart(root);
    expect(isHidden(root, 'scores-empty')).toBe(false);
    expect(isHidden(root, 'scores-presets')).toBe(true);
    expect(isHidden(root, 'scores-custom')).toBe(true);
    expect(store.getItem(SCORES_STORE_KEY)).toBeNull();
  });

  it('keeps a faster stored time when a later win is slower', async () => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'performance',
        'Date',
      ],
    });
    try {
      const { services } = createServices();
      const scores = createMinesweeperScores(services.storage);
      const beginner = bucketForConfig(BEGINNER_CONFIG);
      scores.record(beginner, 1_200);

      const root = await mount(services, PRESET_LOSS_HASH);
      expect(scoreText(root, 'beginner')).toBe('0:01');

      clickCell(root, PRESET_SAFE_CLICK.row, PRESET_SAFE_CLICK.col);
      expect(statusOf(root)).toBe('playing');
      vi.advanceTimersByTime(2_500);
      expect(gameState().elapsedMs).toBeGreaterThanOrEqual(2_500);

      winRemainingSafeCells(root);
      expect(statusOf(root)).toBe('won');
      expect(gameState().elapsedMs).toBeGreaterThanOrEqual(2_500);

      // 0:02 would be slower than the stored 0:01, so the table must not move.
      expect(scoreText(root, 'beginner')).toBe('0:01');
      expect(scores.best(beginner)).toBe(1_200);
    } finally {
      vi.useRealTimers();
    }
  });

  it('records the real elapsed time for a timed win', async () => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'performance',
        'Date',
      ],
    });
    try {
      const { services } = createServices();
      const scores = createMinesweeperScores(services.storage);
      const beginner = bucketForConfig(BEGINNER_CONFIG);
      const root = await mount(services, PRESET_LOSS_HASH);

      clickCell(root, PRESET_SAFE_CLICK.row, PRESET_SAFE_CLICK.col);
      expect(statusOf(root)).toBe('playing');
      vi.advanceTimersByTime(2_500);
      winRemainingSafeCells(root);

      expect(statusOf(root)).toBe('won');
      const elapsedMs = gameState().elapsedMs;
      expect(elapsedMs).toBeGreaterThanOrEqual(2_500);
      expect(scoreText(root, 'beginner')).toBe(displayTime(elapsedMs));
      expect(scoreText(root, 'beginner')).not.toBe('0:00');
      expect(scores.best(beginner)).toBe(elapsedMs);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps every bucket when the difficulty changes and shows the matching rows', async () => {
    const { services } = createServices();
    const scores = createMinesweeperScores(services.storage);
    const beginner = bucketForConfig(BEGINNER_CONFIG);
    const customBoard = bucketForConfig({
      rows: 12,
      cols: 12,
      mines: 20,
      firstClickSafe: true,
    });
    scores.record(beginner, 5_000);
    scores.record(customBoard, 7_000);

    const root = await mount(services);
    expect(isHidden(root, 'scores-custom')).toBe(false);
    expect(scoreText(root, 'beginner')).toBe('0:05');
    expect(scoreText(root, customBoard.id)).toBe('0:07');
    expect(scoreRow(root, customBoard.id)?.textContent).toContain(
      '自定义 12×12 / 20 雷',
    );
    // The mounted 5x5 board itself has no record, so it is not listed.
    expect(scoreRow(root, CUSTOM_BUCKET)).toBeNull();

    clickDifficulty(root, 'beginner');
    expect(statusOf(root)).toBe('ready');
    expect(scoreText(root, 'beginner')).toBe('0:05');
    expect(scoreText(root, customBoard.id)).toBe('0:07');
  });

  it('reads the same table back after a remount with the same storage service', async () => {
    const { services } = createServices();
    const first = await mount(services);
    clickCell(first, 2, 2);
    const shown = scoreText(first, CUSTOM_BUCKET);
    expect(shown).toBe(displayTime(gameState().elapsedMs));

    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;

    const second = await mount(services);
    expect(scoreText(second, CUSTOM_BUCKET)).toBe(shown);
    expect(isHidden(second, 'scores-empty')).toBe(true);
  });

  it.each([
    ['invalid JSON', '{not-json'],
    [
      'an older schema version',
      JSON.stringify({ version: 0, records: { beginner: 1_000 } }),
    ],
    [
      'an invalid record payload',
      JSON.stringify({ version: 1, records: { beginner: -5 } }),
    ],
  ])('starts empty and clears %s', async (_label, raw) => {
    const { services, store } = createServices();
    store.setItem(SCORES_STORE_KEY, raw);

    const root = await mount(services);
    expect(statusOf(root)).toBe('ready');
    expect(isHidden(root, 'scores-empty')).toBe(false);
    expect(isHidden(root, 'scores-presets')).toBe(true);
    expect(store.getItem(SCORES_STORE_KEY)).toBeNull();
  });
});

/**
 * jsdom ships PointerEvent today, but this minimal stand-in keeps the
 * WebKit-shaped cases meaningful in an environment that only has MouseEvent.
 */
class MinimalPointerEvent extends MouseEvent {
  readonly pointerId: number;
  readonly pointerType: string;
  readonly isPrimary: boolean;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
    this.pointerType = init.pointerType ?? '';
    this.isPrimary = init.isPrimary ?? false;
  }
}

let originalPointerEvent: typeof PointerEvent | undefined;

beforeAll(() => {
  originalPointerEvent = window.PointerEvent;
  if (typeof window.PointerEvent !== 'function') {
    Object.defineProperty(window, 'PointerEvent', {
      configurable: true,
      writable: true,
      value: MinimalPointerEvent,
    });
  }
});

afterAll(() => {
  if (originalPointerEvent) {
    Object.defineProperty(window, 'PointerEvent', {
      configurable: true,
      writable: true,
      value: originalPointerEvent,
    });
  } else {
    Reflect.deleteProperty(window, 'PointerEvent');
  }
});

/** Real WebKit touch shape: pointerdown is touch id 2, click is mouse id 1. */
const TOUCH_POINTER_ID = 2;
const WEBKIT_CLICK_POINTER_ID = 1;
/** A second touch finger, used to check cross-pointer bookkeeping. */
const SECOND_TAP_POINTER_ID = 3;
const LONG_PRESS_DELAY_MS = 500;

function pointerEvent(type: string, init: PointerEventInit): PointerEvent {
  return new window.PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
}

function startTouchPress(
  root: HTMLElement,
  row: number,
  col: number,
  pointerId = TOUCH_POINTER_ID,
): void {
  cell(root, row, col).dispatchEvent(
    pointerEvent('pointerdown', {
      pointerId,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      buttons: 1,
      clientX: 10,
      clientY: 20,
    }),
  );
}

function moveTouchPress(
  root: HTMLElement,
  row: number,
  col: number,
  pointerId = TOUCH_POINTER_ID,
): void {
  cell(root, row, col).dispatchEvent(
    pointerEvent('pointermove', {
      pointerId,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      buttons: 1,
      clientX: 60,
      clientY: 20,
    }),
  );
}

function endTouchPress(
  root: HTMLElement,
  row: number,
  col: number,
  pointerId = TOUCH_POINTER_ID,
): void {
  cell(root, row, col).dispatchEvent(
    pointerEvent('pointerup', {
      pointerId,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      buttons: 0,
      clientX: 10,
      clientY: 20,
    }),
  );
}

function cancelTouchPress(
  root: HTMLElement,
  row: number,
  col: number,
  pointerId = TOUCH_POINTER_ID,
): void {
  cell(root, row, col).dispatchEvent(
    pointerEvent('pointercancel', {
      pointerId,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      buttons: 0,
      clientX: 10,
      clientY: 20,
    }),
  );
}

/** The real release click WebKit emits for a touch: mouse pointer id 1. */
function clickRelease(
  root: HTMLElement,
  row: number,
  col: number,
  detail = 1,
): void {
  cell(root, row, col).dispatchEvent(
    pointerEvent('click', {
      pointerId: WEBKIT_CLICK_POINTER_ID,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      buttons: 0,
      detail,
    }),
  );
}

function board(root: HTMLElement): HTMLElement {
  const element = root.querySelector<HTMLElement>('[data-testid="minesweeper-board"]');
  if (!element) {
    throw new Error('Expected the minesweeper board');
  }
  return element;
}

describe('minesweeper touch click suppression', () => {
  // The fake clock makes the 500 ms long press deterministic without waiting.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function pressAndHold(
    root: HTMLElement,
    row: number,
    col: number,
    pointerId = TOUCH_POINTER_ID,
  ): void {
    startTouchPress(root, row, col, pointerId);
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS);
  }

  it('swallows the WebKit release click after a long press flags and unflags a cell', async () => {
    const { services, play } = createServices();
    const root = await mount(services);

    // A hold on an unflagged mine only places a flag; the release click must
    // not reveal the mine afterwards.
    pressAndHold(root, MINE_ROW, MINE_COL);
    expect(snapshotCell(MINE_ROW, MINE_COL).flagged).toBe(true);
    endTouchPress(root, MINE_ROW, MINE_COL);
    clickRelease(root, MINE_ROW, MINE_COL);

    expect(cell(root, MINE_ROW, MINE_COL).dataset.state).toBe('flagged');
    expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('ready');
    expect(play.mock.calls).toEqual([['flag']]);

    // A second hold on the flagged cell clears the flag; its release click must
    // also be swallowed instead of revealing the now unflagged mine.
    play.mockClear();
    pressAndHold(root, MINE_ROW, MINE_COL);
    expect(snapshotCell(MINE_ROW, MINE_COL).flagged).toBe(false);
    endTouchPress(root, MINE_ROW, MINE_COL);
    clickRelease(root, MINE_ROW, MINE_COL);

    expect(cell(root, MINE_ROW, MINE_COL).dataset.state).toBe('hidden');
    expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('ready');
    expect(play.mock.calls).toEqual([['flag']]);
  });

  it('reveals exactly once for a quick tap with the WebKit release click shape', async () => {
    const { services, play } = createServices();
    const root = await mount(services);

    // (0,1) touches the mine at (0,0), so the reveal stops at a numbered cell
    // and the game stays in progress instead of flood-filling a win.
    startTouchPress(root, 0, 1);
    endTouchPress(root, 0, 1);
    clickRelease(root, 0, 1);

    expect(cell(root, 0, 1).dataset.revealed).toBe('true');
    expect(statusOf(root)).toBe('playing');
    expect(play.mock.calls.filter(([event]) => event === 'reveal')).toHaveLength(1);
  });

  it('does not let a second pointer clear the first pointer suppression', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // Flag the mine first so a leaked release click would reveal it.
    pressAndHold(root, MINE_ROW, MINE_COL);
    endTouchPress(root, MINE_ROW, MINE_COL);
    clickRelease(root, MINE_ROW, MINE_COL);

    // A first finger holds long enough to clear the flag; its release click is
    // already pending when a second finger taps another cell.
    const firstPointerId = 11;
    pressAndHold(root, MINE_ROW, MINE_COL, firstPointerId);
    expect(snapshotCell(MINE_ROW, MINE_COL).flagged).toBe(false);

    startTouchPress(root, 0, 1, 12);
    endTouchPress(root, 0, 1, 12);
    // The second finger's click is not the suppressed one and must reveal.
    clickRelease(root, 0, 1);
    expect(cell(root, 0, 1).dataset.revealed).toBe('true');

    // The first finger's release click still belongs to the suppressed hold.
    endTouchPress(root, MINE_ROW, MINE_COL, firstPointerId);
    clickRelease(root, MINE_ROW, MINE_COL);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('playing');
  });

  it('swallows cancelled gesture clicks without leaving a stale suppression', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // Movement beyond the tolerance cancels the hold.
    startTouchPress(root, MINE_ROW, MINE_COL);
    moveTouchPress(root, MINE_ROW, MINE_COL);
    endTouchPress(root, MINE_ROW, MINE_COL);
    clickRelease(root, MINE_ROW, MINE_COL);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.state).toBe('hidden');
    expect(statusOf(root)).toBe('ready');

    // pointerleave on the board cancels as well.
    startTouchPress(root, MINE_ROW, MINE_COL);
    board(root).dispatchEvent(
      pointerEvent('pointerleave', { pointerId: TOUCH_POINTER_ID, pointerType: 'touch' }),
    );
    endTouchPress(root, MINE_ROW, MINE_COL);
    clickRelease(root, MINE_ROW, MINE_COL);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.state).toBe('hidden');
    expect(statusOf(root)).toBe('ready');

    // A scroll cancels a hold even without pointercancel.
    startTouchPress(root, MINE_ROW, MINE_COL);
    window.dispatchEvent(new Event('scroll'));
    endTouchPress(root, MINE_ROW, MINE_COL);
    clickRelease(root, MINE_ROW, MINE_COL);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.state).toBe('hidden');
    expect(statusOf(root)).toBe('ready');

    // pointercancel never produces a click, so it must not leave suppression
    // behind: the next real tap still reveals.
    startTouchPress(root, MINE_ROW, MINE_COL);
    cancelTouchPress(root, MINE_ROW, MINE_COL);
    startTouchPress(root, 2, 2);
    endTouchPress(root, 2, 2);
    clickRelease(root, 2, 2);
    expect(cell(root, 2, 2).dataset.revealed).toBe('true');
  });

  it('cancels a hold when the scroll offset moved before the timer even without a scroll event', async () => {
    const { services } = createServices();
    const scrollY = vi.spyOn(window, 'scrollY', 'get');
    scrollY.mockReturnValue(0);
    try {
      const root = await mount(services);

      // The page moves before the hold completes, but the window scroll event
      // is delayed (or in this case never delivered at all). The timer must
      // still notice the changed offset and cancel instead of flagging.
      startTouchPress(root, MINE_ROW, MINE_COL);
      scrollY.mockReturnValue(160);
      vi.advanceTimersByTime(LONG_PRESS_DELAY_MS);

      expect(snapshotCell(MINE_ROW, MINE_COL).flagged).toBe(false);
      expect(cell(root, MINE_ROW, MINE_COL).dataset.state).toBe('hidden');
      expect(statusOf(root)).toBe('ready');

      // The cancelled gesture's release click stays suppressed, and the next
      // tap is not swallowed.
      endTouchPress(root, MINE_ROW, MINE_COL);
      clickRelease(root, MINE_ROW, MINE_COL);
      expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();
      expect(statusOf(root)).toBe('ready');

      startTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
      endTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
      clickRelease(root, 0, 1);
      expect(cell(root, 0, 1).dataset.revealed).toBe('true');
      expect(statusOf(root)).toBe('playing');
    } finally {
      scrollY.mockRestore();
    }
  });

  it('drops a cancelled gesture token before a later tap with another pointer id', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // pointerleave cancels the hold without a release click, so its suppression
    // token stays pending. The next tap comes from a different pointer id and
    // must reveal: a stale token may not swallow it.
    startTouchPress(root, 0, 1, TOUCH_POINTER_ID);
    board(root).dispatchEvent(
      pointerEvent('pointerleave', {
        pointerId: TOUCH_POINTER_ID,
        pointerType: 'touch',
      }),
    );

    startTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    endTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    clickRelease(root, 0, 1);

    // (0,1) is adjacent to the mine at (0,0), so the reveal does not win.
    expect(cell(root, 0, 1).dataset.revealed).toBe('true');
    expect(statusOf(root)).toBe('playing');
  });

  it('drops a released cancelled token before a later tap on the same cell', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // A scroll cancels the hold while its finger is down, then the finger
    // lifts without a release click, so its token is still pending. The next
    // press must drop it: otherwise it swallows that tap's click on the same
    // cell and the tap no longer reveals.
    startTouchPress(root, 0, 1, TOUCH_POINTER_ID);
    window.dispatchEvent(new Event('scroll'));
    endTouchPress(root, 0, 1, TOUCH_POINTER_ID);

    startTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    endTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    clickRelease(root, 0, 1);

    expect(cell(root, 0, 1).dataset.revealed).toBe('true');
    expect(statusOf(root)).toBe('playing');
  });

  it('keeps a cancelled hold suppressed when another pointer presses another cell', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // A scroll cancels the hold while the finger is still down, so its token
    // stays attached and its release click is still coming.
    startTouchPress(root, MINE_ROW, MINE_COL, TOUCH_POINTER_ID);
    window.dispatchEvent(new Event('scroll'));

    // A second finger presses another cell. That press must neither drop the
    // held token nor clear it with its own click.
    startTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    endTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    clickRelease(root, 0, 1);
    expect(cell(root, 0, 1).dataset.revealed).toBe('true');
    expect(statusOf(root)).toBe('playing');

    // The first finger's release click is still swallowed: the mine stays
    // hidden and the game keeps running instead of hitting it.
    endTouchPress(root, MINE_ROW, MINE_COL, TOUCH_POINTER_ID);
    clickRelease(root, MINE_ROW, MINE_COL);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('playing');
  });

  it("does not let another pointer's cell click clear a held token", async () => {
    const { services } = createServices();
    const root = await mount(services);

    // A scroll cancels the hold on the mine while its finger is still down.
    startTouchPress(root, MINE_ROW, MINE_COL, TOUCH_POINTER_ID);
    window.dispatchEvent(new Event('scroll'));

    // Another finger presses the board background and its release hits the
    // held cell. That click is swallowed, but it is not the suppressed
    // finger's release click, so it must not spend the held token.
    board(root).dispatchEvent(
      pointerEvent('pointerdown', {
        pointerId: SECOND_TAP_POINTER_ID,
        pointerType: 'touch',
        isPrimary: false,
        clientX: 5,
        clientY: 5,
      }),
    );
    board(root).dispatchEvent(
      pointerEvent('pointerup', {
        pointerId: SECOND_TAP_POINTER_ID,
        pointerType: 'touch',
        isPrimary: false,
      }),
    );
    clickRelease(root, MINE_ROW, MINE_COL);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('ready');

    // The held finger's own release click is still swallowed by its token.
    endTouchPress(root, MINE_ROW, MINE_COL, TOUCH_POINTER_ID);
    clickRelease(root, MINE_ROW, MINE_COL);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('ready');
  });

  it('lets a same-cell press win while another touch gesture is active', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // Flag (0,1), then hold it again to clear the flag: the second hold leaves
    // a pending token while the cell is unflagged and its gesture still active.
    pressAndHold(root, 0, 1);
    endTouchPress(root, 0, 1);
    clickRelease(root, 0, 1);
    pressAndHold(root, 0, 1);
    expect(snapshotCell(0, 1).flagged).toBe(false);

    // A second finger presses the same cell while the first gesture is still
    // active: the new press wins, so its release reveals instead of being
    // swallowed by the first finger's token.
    startTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    endTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    clickRelease(root, 0, 1);
    expect(cell(root, 0, 1).dataset.revealed).toBe('true');
    expect(statusOf(root)).toBe('playing');
  });

  it('keeps a cancelled hold suppressed when a background click misses every cell', async () => {
    const { services } = createServices();
    const root = await mount(services);

    startTouchPress(root, MINE_ROW, MINE_COL, TOUCH_POINTER_ID);
    window.dispatchEvent(new Event('scroll'));

    // A click on the board background belongs to another gesture; it must not
    // consume the token of a finger that is still down.
    board(root).dispatchEvent(
      pointerEvent('click', {
        pointerId: WEBKIT_CLICK_POINTER_ID,
        pointerType: 'mouse',
        isPrimary: true,
        detail: 1,
        button: 0,
        buttons: 0,
      }),
    );

    endTouchPress(root, MINE_ROW, MINE_COL, TOUCH_POINTER_ID);
    clickRelease(root, MINE_ROW, MINE_COL);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('ready');
  });

  it('consumes released tokens when a click misses every cell', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // A cancelled hold leaves a token for (0, 1). A release click on the board
    // background is not a cell, so it must consume the token instead of leaving
    // it to swallow the next real tap.
    startTouchPress(root, 0, 1, TOUCH_POINTER_ID);
    board(root).dispatchEvent(
      pointerEvent('pointerleave', {
        pointerId: TOUCH_POINTER_ID,
        pointerType: 'touch',
      }),
    );
    endTouchPress(root, 0, 1, TOUCH_POINTER_ID);
    board(root).dispatchEvent(
      pointerEvent('click', {
        pointerId: WEBKIT_CLICK_POINTER_ID,
        pointerType: 'mouse',
        isPrimary: true,
        detail: 1,
        button: 0,
        buttons: 0,
      }),
    );
    expect(statusOf(root)).toBe('ready');

    // The background click consumed the token, so a following click without a
    // fresh pointerdown is not swallowed.
    clickRelease(root, 0, 1);
    expect(cell(root, 0, 1).dataset.revealed).toBe('true');

    // A detached token (rebuild) is consumed the same way when the release
    // click misses every cell, so it cannot swallow a later tap.
    startTouchPress(root, 4, 4, TOUCH_POINTER_ID);
    debugApi()?.setConfig({ rows: 6, cols: 6, mines: 10, firstClickSafe: true });
    endTouchPress(root, 5, 5, TOUCH_POINTER_ID);
    board(root).dispatchEvent(
      pointerEvent('click', {
        pointerId: WEBKIT_CLICK_POINTER_ID,
        pointerType: 'mouse',
        isPrimary: true,
        detail: 1,
        button: 0,
        buttons: 0,
      }),
    );
    expect(statusOf(root)).toBe('ready');

    clickRelease(root, 0, 1);
    expect(cell(root, 0, 1).dataset.revealed).toBe('true');
    expect(statusOf(root)).toBe('playing');
  });

  it('keeps a rebuilt board click suppressed while its finger is still down', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // Hold the 5x5 bottom-right cell, then rebuild to 6x6 while the finger is
    // still down. The rebuild detaches the token from its old cell.
    startTouchPress(root, 4, 4, TOUCH_POINTER_ID);
    debugApi()?.setConfig({ rows: 6, cols: 6, mines: 10, firstClickSafe: true });

    // A second finger taps a cell before the first lifts. That click belongs to
    // the second finger and must reveal instead of consuming the pending
    // detached token.
    startTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    endTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    clickRelease(root, 0, 1);
    expect(cell(root, 0, 1).dataset.revealed).toBe('true');

    // The first finger's release click is still swallowed after the rebuild,
    // wherever it lands; pick a cell the second finger's reveal did not open.
    const release = gameState().board.flat().find((candidate) => !candidate.revealed);
    if (!release) {
      throw new Error('Expected a hidden cell after the second finger reveal');
    }
    endTouchPress(root, release.row, release.col, TOUCH_POINTER_ID);
    clickRelease(root, release.row, release.col);
    expect(cell(root, release.row, release.col).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('playing');
  });

  it('keeps a restarted board click suppressed while its finger is still down', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // Hold the mine, restart while the finger is still down, then let another
    // finger tap before the first lifts. The restart token must survive that
    // intervening press and still swallow the first finger's release click.
    startTouchPress(root, MINE_ROW, MINE_COL, TOUCH_POINTER_ID);
    clickRestart(root);
    expect(statusOf(root)).toBe('ready');

    startTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    endTouchPress(root, 0, 1, SECOND_TAP_POINTER_ID);
    clickRelease(root, 0, 1);
    expect(cell(root, 0, 1).dataset.revealed).toBe('true');

    endTouchPress(root, MINE_ROW, MINE_COL, TOUCH_POINTER_ID);
    clickRelease(root, MINE_ROW, MINE_COL);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('playing');
  });

  it('drops a detached token when the terminal pointerup misses the board', async () => {
    const { services } = createServices();
    const root = await mount(services);

    startTouchPress(root, 4, 4, TOUCH_POINTER_ID);
    debugApi()?.setConfig({ rows: 6, cols: 6, mines: 10, firstClickSafe: true });
    // The rebuild removed the pointerdown target, so its terminal pointerup is
    // delivered outside the board. The window-level backstop must still end the
    // finger's liveness so its release click is swallowed.
    window.dispatchEvent(
      pointerEvent('pointerup', {
        pointerId: TOUCH_POINTER_ID,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        buttons: 0,
      }),
    );
    clickRelease(root, 0, 1);
    expect(cell(root, 0, 1).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('ready');
  });

  it('keeps the pending suppression across restart and rebuild', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // Restart while a finger is down; its pending release click must still be
    // swallowed on the restarted board.
    startTouchPress(root, MINE_ROW, MINE_COL);
    clickRestart(root);
    expect(statusOf(root)).toBe('ready');
    endTouchPress(root, MINE_ROW, MINE_COL);
    clickRelease(root, MINE_ROW, MINE_COL);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('ready');

    // Rebuilding into a larger board replaces the cell elements while the same
    // finger is down. The cell under the finger moves from the 5x5 board's
    // bottom-right (4,4) to the new board's (5,5), so the pending token cannot
    // be matched by its old coordinates; the release click must still be
    // swallowed instead of revealing (5,5).
    startTouchPress(root, 4, 4);
    debugApi()?.setConfig({ rows: 6, cols: 6, mines: 1, firstClickSafe: true });
    expect(root.querySelectorAll('[data-cell]')).toHaveLength(36);
    endTouchPress(root, 5, 5);
    clickRelease(root, 5, 5);
    expect(cell(root, 5, 5).dataset.revealed).toBeUndefined();
    expect(statusOf(root)).toBe('ready');
  });

  it('drops a pending press when the mount is destroyed', async () => {
    const { services } = createServices();
    const root = await mount(services);

    startTouchPress(root, MINE_ROW, MINE_COL);
    vi.advanceTimersByTime(100);
    mounted?.handle.destroy();

    // The aborted listeners ignore the rest of the gesture, and destroy clears
    // the long-press timer so it cannot flag after teardown.
    endTouchPress(root, MINE_ROW, MINE_COL);
    clickRelease(root, MINE_ROW, MINE_COL);
    vi.advanceTimersByTime(LONG_PRESS_DELAY_MS);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.state).toBe('hidden');
    expect(statusOf(root)).toBe('ready');
    expect(debugApi()).toBeUndefined();
  });

  it('keeps keyboard detail 0 and desktop clicks working while a touch is pending', async () => {
    const { services } = createServices();
    const root = await mount(services);

    // A hold leaves a suppression token; keyboard activation has detail 0 and
    // must not consume it or be swallowed by it.
    pressAndHold(root, MINE_ROW, MINE_COL);
    // (0,1) touches the mine, so the reveal does not flood-fill a win.
    cell(root, 0, 1).click();
    expect(cell(root, 0, 1).dataset.revealed).toBe('true');
    expect(statusOf(root)).toBe('playing');

    endTouchPress(root, MINE_ROW, MINE_COL);
    clickRelease(root, MINE_ROW, MINE_COL);
    expect(cell(root, MINE_ROW, MINE_COL).dataset.revealed).toBeUndefined();

    // Right click keeps toggling a flag, and a desktop left click reveals.
    flagCell(root, 1, 3);
    expect(snapshotCell(1, 3).flagged).toBe(true);
    clickRelease(root, 3, 3);
    expect(cell(root, 3, 3).dataset.revealed).toBe('true');
  });
});

/**
 * The shared save action is imported by the view, so these tests exercise the
 * real action, summary adapter and PNG renderer. jsdom has no canvas encoder:
 * a fake 2D context plus a `toBlob` that emits a minimal 1080x1440 PNG header
 * make the exported bitmap size observable without mocking the renderer.
 */
const SHARED_SAVE_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'report-save-action.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');
const MINESWEEPER_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'minesweeper', 'minesweeper.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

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

const reportState = {
  clickedAnchors: [] as HTMLAnchorElement[],
  renderedTexts: [] as string[],
  requestedCanvases: [] as Array<{ width: number; height: number }>,
  createObjectURL: null as ReturnType<typeof vi.fn> | null,
  fetchSpy: null as ReturnType<typeof vi.spyOn> | null,
  xhrOpenSpy: null as ReturnType<typeof vi.spyOn> | null,
  xhrSendSpy: null as ReturnType<typeof vi.spyOn> | null,
  webSocketSendSpy: null as ReturnType<typeof vi.spyOn> | null,
};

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

function challengeLink(root: HTMLElement): string | undefined {
  return challengeActions(root)[0]?.querySelector<HTMLInputElement>(
    '[data-testid="challenge-link-input"]',
  )?.value;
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

function overlayPrimary(root: HTMLElement): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(
    '[data-testid="overlay-primary"]',
  );
  if (!button) {
    throw new Error('Expected the overlay primary button');
  }
  return button;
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
          reportState.renderedTexts.push(args[0]);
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

describe('minesweeper report save action', () => {
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
  reportState.clickedAnchors.length = 0;
  reportState.renderedTexts.length = 0;
  reportState.requestedCanvases.length = 0;

  const createObjectURL = vi.fn(() => 'blob:minesweeper-report');
  reportState.createObjectURL = createObjectURL;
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
    reportState.requestedCanvases.push({
      width: this.width,
      height: this.height,
    });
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
    reportState.clickedAnchors.push(this);
  });

  reportState.fetchSpy =
    typeof globalThis.fetch === 'function'
      ? vi.spyOn(globalThis, 'fetch')
      : null;
  reportState.xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
  reportState.xhrSendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send');
  reportState.webSocketSendSpy = vi.spyOn(WebSocket.prototype, 'send');
});

afterEach(() => {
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

describe('minesweeper report save action visibility', () => {
  it('adds exactly one focusable save button on the win overlay', async () => {
    const { services } = createServices();
    const root = await mount(services);

    clickCell(root, 2, 2);

    expect(statusOf(root)).toBe('won');
    expect(cell(root, 2, 2).dataset.revealed).toBe('true');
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
    // The finished game still focuses the restart button; the save button is
    // an additional focus target, not a replacement.
    expect(document.activeElement).toBe(overlayPrimary(root));
    button.focus();
    expect(document.activeElement).toBe(button);

    const actions = root.querySelector<HTMLElement>(
      '[data-testid="overlay-actions"]',
    );
    expect(actions).not.toBeNull();
    expect(actions?.contains(overlayPrimary(root))).toBe(true);
    expect(actions?.contains(button)).toBe(true);
  });

  it('adds exactly one save button on the loss overlay', async () => {
    const { services } = createServices();
    const root = await mount(services);

    clickCell(root, MINE_ROW, MINE_COL);

    expect(statusOf(root)).toBe('lost');
    expect(saveButtons(root)).toHaveLength(1);
  });

  it('keeps the shared 44px touch target and the stacked action row', () => {
    expect(SHARED_SAVE_CSS).toMatch(
      /\.report-save-action__button\s*\{[^}]*min-width:\s*44px[^}]*min-height:\s*44px/,
    );
    expect(MINESWEEPER_CSS).toMatch(
      /\.minesweeper-overlay-actions\s*\{[^}]*display:\s*grid/,
    );
  });
});

/**
 * The finished settlement card grew past the square stage once the challenge
 * comparison block was appended. These assertions pin the CSS that keeps the
 * terminal overlay at the viewport layer and compresses it on a 320x640 phone;
 * a later edit back to the in-stage `absolute` overlay must fail here instead
 * of only in a browser screenshot.
 */
describe('minesweeper terminal overlay CSS contract', () => {
  const WON_OVERLAY =
    '.minesweeper-game[data-status="won"] .minesweeper-overlay:not([hidden])';
  const LOST_OVERLAY =
    '.minesweeper-game[data-status="lost"] .minesweeper-overlay:not([hidden])';
  const UNGUARDED_WON_OVERLAY =
    '.minesweeper-game[data-status="won"] .minesweeper-overlay';
  const UNGUARDED_LOST_OVERLAY =
    '.minesweeper-game[data-status="lost"] .minesweeper-overlay';
  const WON_CARD =
    '.minesweeper-game[data-status="won"] .minesweeper-overlay-card';
  const LOST_CARD =
    '.minesweeper-game[data-status="lost"] .minesweeper-overlay-card';
  const WON_STAGE =
    '.minesweeper-game[data-status="won"] .minesweeper-stage';
  const LOST_STAGE =
    '.minesweeper-game[data-status="lost"] .minesweeper-stage';
  const WON_KICKER =
    '.minesweeper-game[data-status="won"] .minesweeper-overlay-card .panel-kicker';
  const LOST_KICKER =
    '.minesweeper-game[data-status="lost"] .minesweeper-overlay-card .panel-kicker';
  const WON_TITLE =
    '.minesweeper-game[data-status="won"] .minesweeper-overlay-card h2';
  const LOST_TITLE =
    '.minesweeper-game[data-status="lost"] .minesweeper-overlay-card h2';
  const WON_BODY =
    '.minesweeper-game[data-status="won"] .minesweeper-overlay-body';
  const LOST_BODY =
    '.minesweeper-game[data-status="lost"] .minesweeper-overlay-body';
  const WON_ACTIONS =
    '.minesweeper-game[data-status="won"] .minesweeper-overlay-actions';
  const LOST_ACTIONS =
    '.minesweeper-game[data-status="lost"] .minesweeper-overlay-actions';

  /** Collapse formatting whitespace so a wrapped selector still compares. */
  function normalizeSelector(selector: string): string {
    return selector.replace(/\s+/g, ' ').trim();
  }

  /** Declaration blocks for one exact selector, in source order. */
  function ruleBodies(css: string, selector: string): string[] {
    const bodies: string[] = [];
    const frames: Array<{ prelude: string; bodyStart: number }> = [];
    let preludeStart = 0;
    for (let index = 0; index < css.length; index += 1) {
      const character = css[index];
      if (character === '{') {
        frames.push({ prelude: css.slice(preludeStart, index), bodyStart: index + 1 });
        preludeStart = index + 1;
      } else if (character === '}') {
        const frame = frames.pop();
        if (frame === undefined) {
          continue;
        }
        const selectors = frame.prelude.split(',').map(normalizeSelector);
        if (selectors.includes(normalizeSelector(selector))) {
          bodies.push(css.slice(frame.bodyStart, index));
        }
        preludeStart = index + 1;
      }
    }
    return bodies;
  }

  /** Every value declared for `property` across all blocks of a selector. */
  function declaredValues(
    css: string,
    selector: string,
    property: string,
  ): string[] {
    const values: string[] = [];
    const pattern = new RegExp(
      `(?:^|[;{])\\s*${property}\\s*:\\s*([^;]+)`,
      'g',
    );
    for (const body of ruleBodies(css, selector)) {
      const declarations = body.replace(/\/\*[\s\S]*?\*\//g, '');
      for (const match of declarations.matchAll(pattern)) {
        values.push((match[1] ?? '').trim());
      }
    }
    return values;
  }

  /**
   * Assert that every declaration of `property` for `selector` matches, and
   * that at least one exists. Checking all blocks, not just the first one,
   * means a later (or media-query) override back to `absolute` fails the test.
   */
  function expectEveryDeclaration(
    css: string,
    selector: string,
    property: string,
    expected: RegExp,
  ): void {
    const values = declaredValues(css, selector, property);
    expect(values, `${selector} 缺少 ${property} 声明`).not.toHaveLength(0);
    for (const value of values) {
      expect(value, `${selector} 的 ${property} 声明`).toMatch(expected);
    }
  }

  /** The text of one `@media <query>` block, matched by its whole prelude. */
  function mediaBlock(query: string): string {
    const marker = `@media ${query}`;
    let start = -1;
    for (let from = MINESWEEPER_CSS.indexOf(marker); from >= 0; ) {
      // Only accept the exact query, not a longer combined query that starts
      // with the same text (for example `(max-width: 400px) and (...)`).
      if (/^\s*\{/.test(MINESWEEPER_CSS.slice(from + marker.length))) {
        start = from;
        break;
      }
      from = MINESWEEPER_CSS.indexOf(marker, from + marker.length);
    }
    if (start < 0) {
      throw new Error(`minesweeper.css 缺少媒体查询：${query}`);
    }
    let depth = 0;
    for (
      let index = MINESWEEPER_CSS.indexOf('{', start);
      index < MINESWEEPER_CSS.length;
      index += 1
    ) {
      const character = MINESWEEPER_CSS[index];
      if (character === '{') {
        depth += 1;
      } else if (character === '}') {
        depth -= 1;
        if (depth === 0) {
          return MINESWEEPER_CSS.slice(start, index + 1);
        }
      }
    }
    throw new Error(`minesweeper.css 的媒体查询未闭合：${query}`);
  }

  it('promotes won / lost to a fixed, scrollable viewport layer', () => {
    for (const selector of [WON_OVERLAY, LOST_OVERLAY]) {
      expectEveryDeclaration(MINESWEEPER_CSS, selector, 'position', /^fixed$/);
      expectEveryDeclaration(MINESWEEPER_CSS, selector, 'inset', /^0$/);
      expectEveryDeclaration(MINESWEEPER_CSS, selector, 'z-index', /^40$/);
      expectEveryDeclaration(MINESWEEPER_CSS, selector, 'display', /^flex$/);
      expectEveryDeclaration(
        MINESWEEPER_CSS,
        selector,
        'flex-direction',
        /^column$/,
      );
      expectEveryDeclaration(
        MINESWEEPER_CSS,
        selector,
        'overflow-x',
        /^hidden$/,
      );
      expectEveryDeclaration(MINESWEEPER_CSS, selector, 'overflow-y', /^auto$/);
      expectEveryDeclaration(
        MINESWEEPER_CSS,
        selector,
        'overscroll-behavior',
        /^contain$/,
      );
    }
  });

  it('keeps ready / playing on the in-stage absolute overlay', () => {
    expectEveryDeclaration(
      MINESWEEPER_CSS,
      '.minesweeper-overlay',
      'position',
      /^absolute$/,
    );
    expectEveryDeclaration(MINESWEEPER_CSS, '.minesweeper-overlay', 'inset', /^0$/);
    // No ready / playing selector may join the fixed terminal rule, and the
    // base overlay itself must never become fixed.
    expect(MINESWEEPER_CSS).not.toMatch(
      /\[data-status="(?:ready|playing)"\][^{]*\.minesweeper-overlay\s*\{/,
    );
    expect(MINESWEEPER_CSS).not.toMatch(
      /(?:^|\n)\s*\.minesweeper-overlay\s*\{[^}]*position:\s*fixed/,
    );
  });

  it('keeps a finished but hidden overlay hidden', () => {
    // The terminal rules only apply while the overlay is visible. Otherwise a
    // finished-but-hidden overlay would outrank `.minesweeper-overlay[hidden]`
    // and still paint.
    expect(ruleBodies(MINESWEEPER_CSS, UNGUARDED_WON_OVERLAY)).toHaveLength(0);
    expect(ruleBodies(MINESWEEPER_CSS, UNGUARDED_LOST_OVERLAY)).toHaveLength(0);
    expectEveryDeclaration(
      MINESWEEPER_CSS,
      '.minesweeper-overlay[hidden]',
      'display',
      /^none$/,
    );
  });

  it('centres the terminal card and lifts the stage above the sticky header', () => {
    for (const selector of [WON_CARD, LOST_CARD]) {
      expectEveryDeclaration(
        MINESWEEPER_CSS,
        selector,
        'margin-block',
        /^auto$/,
      );
    }
    // `isolation: isolate` makes the stage a stacking context; the sticky
    // header is z-index 20, so the terminal stage has to outrank it.
    for (const selector of [WON_STAGE, LOST_STAGE]) {
      expectEveryDeclaration(MINESWEEPER_CSS, selector, 'z-index', /^30$/);
    }
  });

  it('compresses only the terminal layer inside the 560px and 400px queries', () => {
    const narrow = mediaBlock('(max-width: 560px)');
    for (const selector of [WON_OVERLAY, LOST_OVERLAY]) {
      expectEveryDeclaration(narrow, selector, 'padding', /^8px$/);
    }
    for (const selector of [WON_CARD, LOST_CARD]) {
      expectEveryDeclaration(narrow, selector, 'padding', /^14px 12px$/);
    }
    for (const selector of [WON_KICKER, LOST_KICKER]) {
      expectEveryDeclaration(narrow, selector, 'font-size', /^0\.66rem$/);
    }
    for (const selector of [WON_TITLE, LOST_TITLE]) {
      expectEveryDeclaration(narrow, selector, 'margin', /^6px 0 4px$/);
      expectEveryDeclaration(narrow, selector, 'font-size', /^1\.2rem$/);
    }
    for (const selector of [WON_BODY, LOST_BODY]) {
      expectEveryDeclaration(narrow, selector, 'font-size', /^0\.8rem$/);
      expectEveryDeclaration(narrow, selector, 'line-height', /^1\.45$/);
    }
    for (const selector of [WON_ACTIONS, LOST_ACTIONS]) {
      expectEveryDeclaration(narrow, selector, 'gap', /^6px$/);
      expectEveryDeclaration(narrow, selector, 'margin-top', /^10px$/);
    }
    // The shared ready / playing card must not be restyled by this block.
    for (const selector of [
      '.minesweeper-overlay-body',
      '.minesweeper-overlay-actions',
      '.minesweeper-overlay-card .panel-kicker',
    ]) {
      expect(ruleBodies(narrow, selector)).toHaveLength(0);
    }
    // The shared card and h2 rules predate this PR; they must keep their own
    // padding / size instead of inheriting the terminal-only values.
    expect(declaredValues(narrow, '.minesweeper-overlay-card', 'padding')).not.toContain(
      '14px 12px',
    );
    expect(
      declaredValues(narrow, '.minesweeper-overlay-card h2', 'margin'),
    ).toHaveLength(0);
    expect(
      declaredValues(narrow, '.minesweeper-overlay-card h2', 'font-size'),
    ).not.toContain('1.2rem');
    expect(ruleBodies(narrow, UNGUARDED_WON_OVERLAY)).toHaveLength(0);
    expect(ruleBodies(narrow, UNGUARDED_LOST_OVERLAY)).toHaveLength(0);

    const tiny = mediaBlock('(max-width: 400px)');
    for (const selector of [WON_OVERLAY, LOST_OVERLAY]) {
      expectEveryDeclaration(tiny, selector, 'padding', /^6px$/);
    }
    for (const selector of [WON_CARD, LOST_CARD]) {
      expectEveryDeclaration(tiny, selector, 'padding', /^12px 10px$/);
    }
    for (const selector of [WON_ACTIONS, LOST_ACTIONS]) {
      expectEveryDeclaration(tiny, selector, 'gap', /^5px$/);
      expectEveryDeclaration(tiny, selector, 'margin-top', /^8px$/);
    }
    expect(ruleBodies(tiny, '.minesweeper-overlay-actions')).toHaveLength(0);
    expect(ruleBodies(tiny, UNGUARDED_WON_OVERLAY)).toHaveLength(0);
    expect(ruleBodies(tiny, UNGUARDED_LOST_OVERLAY)).toHaveLength(0);
  });
});

describe('minesweeper report save action export', () => {
  it('exports a non-empty 1080x1440 PNG with the game id in the filename', async () => {
    const { services } = createServices();
    const root = await mount(services);
    clickCell(root, MINE_ROW, MINE_COL);
    const button = saveButtons(root)[0];
    if (!button) {
      throw new Error('Expected the save button');
    }

    button.click();

    await vi.waitFor(() =>
      expect(announcerText(root)).toBe('战报已保存'),
    );

    expect(reportState.requestedCanvases).toContainEqual({
      width: 1080,
      height: 1440,
    });
    expect(reportState.renderedTexts).toContain('minesweeper');
    expect(reportState.renderedTexts).toContain('扫雷');
    expect(reportState.renderedTexts).toContain('2026-12-04 08:05');

    expect(reportState.createObjectURL).toHaveBeenCalledTimes(1);
    const blob = reportState.createObjectURL?.mock.calls[0]?.[0] as Blob;
    expect(blob.size).toBeGreaterThan(0);
    expect(blob.type).toBe('image/png');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(Array.from(bytes.slice(0, 8))).toEqual([
      137, 80, 78, 71, 13, 10, 26, 10,
    ]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(16)).toBe(1080);
    expect(view.getUint32(20)).toBe(1440);

    expect(reportState.clickedAnchors).toHaveLength(1);
    expect(reportState.clickedAnchors[0]?.download).toMatch(
      /^report-card-minesweeper-\d+\.png$/,
    );
    await vi.waitFor(() =>
      expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1),
    );

    // Exporting a card is a local canvas operation: no network at all.
    expect(reportState.fetchSpy).not.toHaveBeenCalled();
    expect(reportState.xhrOpenSpy).not.toHaveBeenCalled();
    expect(reportState.xhrSendSpy).not.toHaveBeenCalled();
    expect(reportState.webSocketSendSpy).not.toHaveBeenCalled();
  });

  it('replaces the finished game action on a later win', async () => {
    const { services } = createServices();
    const root = await mount(services);
    clickCell(root, 2, 2);
    const firstButton = saveButtons(root)[0];
    if (!firstButton) {
      throw new Error('Expected the first save button');
    }

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    clickRestart(root);
    expect(statusOf(root)).toBe('ready');
    expect(saveButtons(root)).toHaveLength(0);

    clickCell(root, 2, 2);
    const secondButton = saveButtons(root)[0];
    expect(secondButton).toBeDefined();
    expect(secondButton).not.toBe(firstButton);
    expect(firstButton.isConnected).toBe(false);

    secondButton?.click();
    await vi.waitFor(() =>
      expect(announcerText(root)).toBe('战报已保存'),
    );
    expect(reportState.renderedTexts).toContain('2026-12-04 09:30');
    expect(reportState.createObjectURL).toHaveBeenCalledTimes(1);

    // One record per finished game: the first win wrote one, restarting did
    // not append, and the second win wrote its own.
    const entries = createReportHistory(services.storage).list();
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.card.timeLabel)).toEqual([
      '2026-12-04 09:30',
      '2026-12-04 08:05',
    ]);
  });
});
});

describe('minesweeper automatic report history', () => {
  it('appends exactly one win record with the elapsed seconds', async () => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'performance',
        'Date',
      ],
    });
    try {
      vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
      const { services } = createServices();
      const root = await mount(services, PRESET_LOSS_HASH);

      clickCell(root, PRESET_SAFE_CLICK.row, PRESET_SAFE_CLICK.col);
      expect(statusOf(root)).toBe('playing');
      vi.advanceTimersByTime(2_500);
      winRemainingSafeCells(root);

      expect(statusOf(root)).toBe('won');
      const entries = createReportHistory(services.storage).list();
      expect(entries).toHaveLength(1);
      expect(entries[0]?.card).toMatchObject({
        gameId: 'minesweeper',
        result: 'won',
        primaryNumber: 2.5,
        timeLabel: '2026-12-04 08:05',
      });
      // The settlement instant is the frozen clock after the 2.5 s win.
      expect(entries[0]?.at).toBe(
        new Date(2026, 11, 4, 8, 5, 30).getTime() + 2_500,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('appends one lost record and never appends on restart', async () => {
    const { services } = createServices();
    const root = await mount(services);

    clickCell(root, MINE_ROW, MINE_COL);
    expect(statusOf(root)).toBe('lost');

    const entries = (): ReportHistoryEntry[] =>
      createReportHistory(services.storage).list();
    expect(entries()).toHaveLength(1);
    expect(entries()[0]?.card).toMatchObject({
      gameId: 'minesweeper',
      result: 'lost',
      primaryNumber: 0,
    });

    clickRestart(root);
    expect(statusOf(root)).toBe('ready');
    expect(entries()).toHaveLength(1);
  });
});

describe('minesweeper daily settlement', () => {
  // 1970-01-05 is the fifth day of the rotation, so it selects minesweeper and
  // keeps this suite independent of the current local date.
  const DAILY_DATE = '1970-01-05';
  const DAILY_ABSENT = '\u0000test-absent';
  // Freeze Date, performance and timers so settlement labels and timestamps
  // come from a deterministic instant instead of the real wall clock.
  const FROZEN_NOW = new Date(2026, 11, 4, 8, 5, 30);
  const FROZEN_NOW_MS = FROZEN_NOW.getTime();
  // A 9x9 daily win reveals ~70 cells and synchronously re-renders the whole
  // board on each one. On a busy host that can overrun Vitest's 5s default
  // even with fake timers; the file-level 30s budget already covers every
  // case, and these daily win cases repeat that budget locally so the
  // slow-path intent stays visible next to their assertions.
  const DAILY_WIN_TIMEOUT_MS = 30_000;

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'performance',
        'Date',
      ],
    });
    vi.setSystemTime(FROZEN_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** The fixed daily opening the daily link hands to the game. */
  function dailyStart(): GameStart {
    const seed = dailySeed(DAILY_DATE, 'minesweeper');
    if (typeof seed !== 'number') {
      throw new Error(`Expected ${DAILY_DATE} to rotate to minesweeper`);
    }
    return { seed, config: { difficulty: 'normal' }, daily: DAILY_DATE };
  }

  function dailyRaw(services: GameServices): string {
    return services.storage.getString(DAILY_RECORD_STORAGE_KEY, DAILY_ABSENT);
  }

  /** Stable `row,col` list of the cells a reveal has opened. */
  function revealedCells(): string[] {
    return gameState()
      .board.flat()
      .filter((cell) => cell.revealed)
      .map((cell) => `${cell.row},${cell.col}`);
  }

  /** Reveal a safe cell, then click a planted mine so the round is lost. */
  function loseRound(root: HTMLElement): void {
    clickCell(root, 8, 8);
    const mine = gameState().board.flat().find((cell) => cell.mine);
    if (!mine) {
      throw new Error('Expected a mine in the snapshot');
    }
    clickCell(root, mine.row, mine.col);
  }

  it('records exactly one daily check-in for a won daily round', async () => {
    expect(dailyGameId(DAILY_DATE)).toBe('minesweeper');
    const { services } = createServices();
    const root = await mount(
      services,
      '#/games/minesweeper?debug=1',
      dailyStart(),
    );

    clickCell(root, 8, 8);
    expect(statusOf(root)).toBe('playing');
    winRemainingSafeCells(root);
    expect(statusOf(root)).toBe('won');

    const summary = decodeSettlementAction(root).card;
    // Settlement reads the frozen clock for both the visible label and the
    // stored history timestamp instead of the real wall clock.
    expect(summary.timeLabel).toBe('2026-12-04 08:05');
    expect(createDailyRecords(services.storage).list()).toEqual([
      { date: DAILY_DATE, game: 'minesweeper', card: summary },
    ]);
    // The daily check-in does not replace the existing report-history rule.
    const report = createReportHistory(services.storage).list();
    expect(report).toHaveLength(1);
    expect(report[0]?.card).toEqual(summary);
    expect(report[0]?.at).toBe(FROZEN_NOW_MS);
  }, DAILY_WIN_TIMEOUT_MS);

  it('records exactly one daily check-in for a lost daily round', async () => {
    const { services } = createServices();
    const root = await mount(
      services,
      '#/games/minesweeper?debug=1',
      dailyStart(),
    );

    loseRound(root);
    expect(statusOf(root)).toBe('lost');

    const summary = decodeSettlementAction(root).card;
    expect(summary.result).toBe('lost');
    expect(createDailyRecords(services.storage).list()).toEqual([
      { date: DAILY_DATE, game: 'minesweeper', card: summary },
    ]);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('keeps the first daily check-in when the finished settlement syncs again', async () => {
    const { services } = createServices();
    const root = await mount(
      services,
      '#/games/minesweeper?debug=1',
      dailyStart(),
    );
    clickCell(root, 8, 8);
    winRemainingSafeCells(root);
    expect(statusOf(root)).toBe('won');
    const raw = dailyRaw(services);

    const api = debugApi();
    if (!api) {
      throw new Error('Expected the debug API');
    }
    api.sync();
    api.sync();

    expect(dailyRaw(services)).toBe(raw);
    expect(createDailyRecords(services.storage).list()).toHaveLength(1);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  }, DAILY_WIN_TIMEOUT_MS);

  it('keeps the first daily check-in across a restart and a second outcome', async () => {
    const { services } = createServices();
    const root = await mount(
      services,
      '#/games/minesweeper?debug=1',
      dailyStart(),
    );
    clickCell(root, 8, 8);
    winRemainingSafeCells(root);
    expect(statusOf(root)).toBe('won');
    const firstRaw = dailyRaw(services);
    expect(firstRaw).not.toBe(DAILY_ABSENT);

    clickRestart(root);
    expect(statusOf(root)).toBe('ready');
    loseRound(root);
    expect(statusOf(root)).toBe('lost');

    // The same date is still used, and first-write-wins leaves the stored
    // payload byte-identical to the first round's.
    expect(dailyRaw(services)).toBe(firstRaw);
    const entries = createDailyRecords(services.storage).list();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.card.result).toBe('won');
  }, DAILY_WIN_TIMEOUT_MS);

  // Settles two daily wins plus a difficulty switch in one case; Issue #916
  // measured it above the 5s default while the host was busy, so it gets an
  // explicit budget instead of relying on the default.
  it('keeps the same daily date when a difficulty switch settles a new board', async () => {
    const { services } = createServices();
    const root = await mount(
      services,
      '#/games/minesweeper?debug=1',
      dailyStart(),
    );
    clickCell(root, 8, 8);
    winRemainingSafeCells(root);
    expect(statusOf(root)).toBe('won');
    const firstRaw = dailyRaw(services);

    clickDifficulty(root, 'beginner');
    expect(statusOf(root)).toBe('ready');
    clickCell(root, 8, 8);
    winRemainingSafeCells(root);
    expect(statusOf(root)).toBe('won');

    expect(dailyRaw(services)).toBe(firstRaw);
    expect(createDailyRecords(services.storage).list()).toHaveLength(1);
  }, DAILY_WIN_TIMEOUT_MS);

  it('never writes daily history for a round without a daily start', async () => {
    const { services } = createServices();
    const root = await mount(services);

    clickCell(root, 2, 2);
    expect(statusOf(root)).toBe('won');

    expect(dailyRaw(services)).toBe(DAILY_ABSENT);
    expect(createDailyRecords(services.storage).list()).toEqual([]);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('reopens the same board and first reveal from the same daily start', async () => {
    const firstRoot = await mount(
      createServices().services,
      '#/games/minesweeper?debug=1',
      dailyStart(),
    );
    clickCell(firstRoot, 4, 4);
    const firstMines = mineCells(gameState());
    const firstRevealed = revealedCells();
    expect(firstMines).toHaveLength(40);
    expect(firstRevealed.length).toBeGreaterThan(0);

    const firstMount = mounted;
    firstMount?.handle.destroy();
    firstMount?.root.remove();
    mounted = null;

    const secondRoot = await mount(
      createServices().services,
      '#/games/minesweeper?debug=1',
      dailyStart(),
    );
    clickCell(secondRoot, 4, 4);

    expect(mineCells(gameState())).toEqual(firstMines);
    expect(revealedCells()).toEqual(firstRevealed);
  });
});

describe('minesweeper challenge settlement', () => {
  /** Weaker than this round's instant win, so the player wins the comparison. */
  const FRIEND_CARD: ReportCard = {
    gameId: 'minesweeper',
    gameTitle: '扫雷',
    result: 'won',
    primaryNumber: 12.5,
    secondaryNumbers: [1, 25, 1],
    timeLabel: '2026-12-05 20:00',
    accent: '#f472b6',
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('adds exactly one 发起挑战 action carrying this round’s seed, board and card', async () => {
    const { services } = createServices();
    const root = await mount(services, `${BOARD_HASH}&seed=7`);

    clickCell(root, 2, 2);

    expect(statusOf(root)).toBe('won');
    const actions = challengeActions(root);
    expect(actions).toHaveLength(1);
    const challenge = actions[0];
    if (!challenge) {
      throw new Error('Expected the challenge action');
    }
    expect(
      challenge.querySelector('[data-testid="challenge-button"]')?.textContent,
    ).toBe('发起挑战');

    const decoded = decodeSettlementAction(root);
    expect(decoded.gameId).toBe('minesweeper');
    expect(decoded.seed).toBe(7);
    expect(decoded.config).toEqual({
      board: { rows: 5, cols: 5, mines: 1, firstClickSafe: false },
    });
    expect(root.querySelector('[data-testid="challenge-compare"]')).toBeNull();
    expect(
      root.querySelector('[data-testid="challenge-compare-view"]'),
    ).toBeNull();
    expect(decoded.card).toEqual({
      gameId: 'minesweeper',
      gameTitle: '扫雷',
      result: 'won',
      primaryNumber: 0,
      secondaryNumbers: [1, 25, 1],
      timeLabel: '2026-12-04 08:05',
      accent: '#f472b6',
    });

    // The challenge action is appended after the saved-report action.
    const saveAction = saveButtons(root)[0]?.closest('.report-save-action');
    expect(saveAction?.nextElementSibling).toBe(challenge);
  });

  it('records a board that matches a preset as its shared difficulty tier', async () => {
    const { services } = createServices();
    const root = await mount(services, PRESET_WIN_HASH);

    clickCell(root, 8, 8);

    expect(statusOf(root)).toBe('won');
    const decoded = decodeSettlementAction(root);
    expect(decoded.seed).toBe(1);
    expect(decoded.config).toEqual({ difficulty: 'easy' });
  });

  it('records a seed and config that reopen the same challenge board', async () => {
    const start: GameStart = {
      seed: 20_261_204,
      config: { board: { rows: 5, cols: 5, mines: 3, firstClickSafe: true } },
    };
    const firstRoot = await mount(
      createServices().services,
      '#/games/minesweeper?debug=1&seed=99',
      start,
    );

    clickCell(firstRoot, 0, 0);
    const firstMines = mineCells(gameState());
    expect(firstMines).toHaveLength(3);

    clickEveryCell(firstRoot);
    const decoded = decodeSettlementAction(firstRoot);
    // The challenge start wins over the debug query seed and the actual board
    // is recorded, so the link carries the seed that planted these mines.
    expect(decoded.seed).toBe(start.seed);
    expect(decoded.config).toEqual({
      board: { rows: 5, cols: 5, mines: 3, firstClickSafe: true },
    });

    const firstMount = mounted;
    firstMount?.handle.destroy();
    firstMount?.root.remove();
    mounted = null;

    const replayRoot = await mount(
      createServices().services,
      '#/games/minesweeper',
      { seed: decoded.seed, config: decoded.config },
    );
    clickCell(replayRoot, 0, 0);

    // Same seed, config and first click plant exactly the same mines.
    expect(mineCells(gameState())).toEqual(firstMines);
  });

  it('draws an ordinary round seed whose link reopens the same board', async () => {
    vi.stubEnv('DEV', false);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.42);
    try {
      const root = await mount(createServices().services, '#/games/minesweeper');
      clickCell(root, 4, 4);
      clickEveryCell(root);
      expect(statusOf(root)).toBe('lost');
      // An ordinary mount has no debug API, so read the mines the lost board
      // exposes through the DOM instead of a snapshot seam.
      const firstMines = exposedMineCells(root);
      expect(firstMines).toHaveLength(10);

      const decoded = decodeSettlementAction(root);
      // The default board is the built-in beginner preset.
      expect(decoded.config).toEqual({ difficulty: 'easy' });

      mounted?.handle.destroy();
      mounted?.root.remove();
      mounted = null;

      const replayRoot = await mount(
        createServices().services,
        '#/games/minesweeper',
        { seed: decoded.seed, config: decoded.config },
      );
      clickCell(replayRoot, 4, 4);
      clickEveryCell(replayRoot);
      expect(statusOf(replayRoot)).toBe('lost');

      // The ordinary round's own generated seed reopens the board it planted.
      expect(exposedMineCells(replayRoot)).toEqual(firstMines);
    } finally {
      random.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('renders the friend comparison block for a challenge start', async () => {
    const start: GameStart = {
      seed: 0x5eed5eed,
      config: { board: { rows: 5, cols: 5, mines: 1, firstClickSafe: true } },
      challenge: { card: FRIEND_CARD },
    };
    const root = await mount(createServices().services, BOARD_HASH, start);

    clickCell(root, 2, 2);

    expect(statusOf(root)).toBe('won');
    const decoded = decodeSettlementAction(root);
    expect(decoded.seed).toBe(start.seed);
    expect(decoded.config).toEqual(start.config);
    expect(
      root.querySelector('[data-testid="challenge-compare"]'),
    ).not.toBeNull();
    expect(
      root
        .querySelector('[data-testid="challenge-compare-view"]')
        ?.getAttribute('role'),
    ).toBe('status');
    expect(textOf(root, 'challenge-compare-outcome')).toBe('胜');
    expect(textOf(root, 'challenge-compare-yours-label')).toBe('你');
    expect(textOf(root, 'challenge-compare-target-label')).toBe('朋友');
  });

  /**
   * Win the preset board after 2.5 s of play so the settlement's headline
   * number is a realistic clear time the comparison outcomes can measure.
   */
  async function mountTimedWin(
    services: GameServices,
    start?: GameStart,
  ): Promise<HTMLElement> {
    vi.useRealTimers();
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'performance',
        'Date',
      ],
    });
    vi.setSystemTime(new Date(2026, 11, 4, 8, 5, 30));
    const root = await mount(services, PRESET_LOSS_HASH, start);
    clickCell(root, PRESET_SAFE_CLICK.row, PRESET_SAFE_CLICK.col);
    expect(statusOf(root)).toBe('playing');
    vi.advanceTimersByTime(2_500);
    winRemainingSafeCells(root);
    expect(statusOf(root)).toBe('won');
    return root;
  }

  it('compares a friend card as win, loss, tie and incomparable', async () => {
    // Our timed win clears in 2.5 s; minesweeper is lower-is-better, so a
    // faster friend wins, a slower friend loses and equal times tie.
    const cases: ReadonlyArray<{
      friend: number;
      outcome: string;
      reason: string | null;
      gameId?: 'snake';
    }> = [
      { friend: 5, outcome: '胜', reason: null },
      { friend: 1, outcome: '负', reason: null },
      { friend: 2.5, outcome: '平', reason: null },
      {
        friend: 1,
        outcome: '无法比较',
        reason: 'game-mismatch',
        gameId: 'snake',
      },
    ];

    for (const expected of cases) {
      const start: GameStart = {
        seed: 0x5eed5eed,
        config: { difficulty: 'easy' },
        challenge: {
          card: {
            ...FRIEND_CARD,
            gameId: expected.gameId ?? 'minesweeper',
            gameTitle: expected.gameId === 'snake' ? '贪食蛇' : '扫雷',
            primaryNumber: expected.friend,
          },
        },
      };
      const root = await mountTimedWin(createServices().services, start);

      expect(textOf(root, 'challenge-compare-outcome')).toBe(expected.outcome);
      expect(textOf(root, 'challenge-compare-yours-primary')).toBe('2.5');
      if (expected.reason === null) {
        expect(
          root.querySelector('[data-testid="challenge-compare-reason"]'),
        ).toBeNull();
      } else {
        expect(textOf(root, 'challenge-compare-reason')).toBe(
          '双方玩的不是同一个游戏',
        );
        expect(
          root
            .querySelector('[data-testid="challenge-compare-view"]')
            ?.getAttribute('data-reason'),
        ).toBe(expected.reason);
      }

      mounted?.handle.destroy();
      mounted?.root.remove();
      mounted = null;
    }
  });

  it('keeps the challenge start and friend card across a restart', async () => {
    const start: GameStart = {
      seed: 0x5eed5eed,
      config: { board: { rows: 5, cols: 5, mines: 1, firstClickSafe: true } },
      challenge: { card: FRIEND_CARD },
    };
    const root = await mount(createServices().services, BOARD_HASH, start);
    clickCell(root, 2, 2);
    const first = decodeSettlementAction(root);

    clickRestart(root);
    expect(challengeActions(root)).toHaveLength(0);

    // A restart is another attempt at the same challenge: the pinned seed,
    // config and friend card stay, so the next settlement still compares
    // against that friend instead of forgetting who the challenge was against.
    clickCell(root, 2, 2);
    expect(textOf(root, 'challenge-compare-outcome')).toBe('胜');
    const second = decodeSettlementAction(root);
    expect(second.seed).toBe(first.seed);
    expect(second.config).toEqual(first.config);
  });

  it('falls back to a read-only copyable link when the clipboard is unavailable', async () => {
    const previousClipboard = Object.getOwnPropertyDescriptor(
      window.navigator,
      'clipboard',
    );
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    try {
      const { services } = createServices();
      const root = await mount(services);
      clickCell(root, 2, 2);

      const action = challengeActions(root)[0];
      const input = action?.querySelector<HTMLInputElement>(
        '[data-testid="challenge-link-input"]',
      );
      const button = action?.querySelector<HTMLButtonElement>(
        '[data-testid="challenge-button"]',
      );
      if (!action || !input || !button) {
        throw new Error('Expected the challenge action controls');
      }
      expect(input.hidden).toBe(true);
      const link = input.value;

      button.click();

      expect(input.hidden).toBe(false);
      expect(input.readOnly).toBe(true);
      expect(input.value).toBe(link);
      expect(document.activeElement).toBe(input);
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(link.length);
      expect(textOf(root, 'challenge-settlement-status')).toContain(
        '剪贴板不可用',
      );
    } finally {
      if (previousClipboard) {
        Object.defineProperty(window.navigator, 'clipboard', previousClipboard);
      } else {
        Reflect.deleteProperty(window.navigator, 'clipboard');
      }
    }
  });

  it('keeps one challenge action when the finished settlement syncs again', async () => {
    const { services } = createServices();
    const root = await mount(services);
    clickCell(root, 2, 2);
    const action = challengeActions(root)[0];
    const link = challengeLink(root);
    expect(action).toBeDefined();
    expect(link).toBeTruthy();

    // Input after a finished game is ignored, and a repeated finished sync
    // (for example a queued interval tick) must neither append a second action
    // nor re-encode the link. The debug seam runs that sync directly instead
    // of relying on an input path that returns before sync().
    clickCell(root, 0, 0);
    flagCell(root, 1, 1);
    const api = debugApi();
    if (!api) {
      throw new Error('Expected the debug API');
    }
    api.sync();
    api.sync();

    expect(challengeActions(root)).toHaveLength(1);
    expect(challengeActions(root)[0]).toBe(action);
    expect(challengeLink(root)).toBe(link);
    // A repeated finished sync must not append a second history record either.
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('removes the old challenge action on restart and links the next round', async () => {
    const { services } = createServices();
    const root = await mount(services);
    clickCell(root, 2, 2);
    const firstAction = challengeActions(root)[0];
    const firstLink = challengeLink(root);
    expect(firstAction).toBeDefined();
    expect(firstLink).toBeTruthy();
    // A debug mount pins seed 1; the fresh-seed case is covered separately.
    expect(decodeSettlementAction(root).seed).toBe(1);

    vi.setSystemTime(new Date(2026, 11, 4, 9, 30, 0));
    clickRestart(root);

    expect(statusOf(root)).toBe('ready');
    expect(challengeActions(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);
    expect(firstAction?.isConnected).toBe(false);

    clickCell(root, 2, 2);

    expect(challengeActions(root)).toHaveLength(1);
    expect(decodeSettlementAction(root).card.timeLabel).toBe(
      '2026-12-04 09:30',
    );
    expect(decodeSettlementAction(root).seed).toBe(1);
    expect(challengeLink(root)).not.toBe(firstLink);
  });

  it('removes the challenge action when a difficulty switch rebuilds the board', async () => {
    const { services } = createServices();
    const root = await mount(services);
    clickCell(root, 2, 2);
    const firstAction = challengeActions(root)[0];
    expect(firstAction).toBeDefined();

    clickDifficulty(root, 'beginner');

    expect(statusOf(root)).toBe('ready');
    expect(challengeActions(root)).toHaveLength(0);
    expect(firstAction?.isConnected).toBe(false);

    clickCell(root, 8, 8);
    winRemainingSafeCells(root);

    expect(statusOf(root)).toBe('won');
    expect(decodeSettlementAction(root).config).toEqual({ difficulty: 'easy' });
  });

  it('drops the challenge context when a difficulty switch rebuilds the board', async () => {
    const start: GameStart = {
      seed: 0x5eed5eed,
      config: { board: { rows: 5, cols: 5, mines: 1, firstClickSafe: true } },
      challenge: { card: FRIEND_CARD },
    };
    const root = await mount(createServices().services, BOARD_HASH, start);

    clickCell(root, 2, 2);
    expect(statusOf(root)).toBe('won');
    expect(root.querySelector('[data-testid="challenge-compare"]')).not.toBeNull();

    clickDifficulty(root, 'beginner');

    expect(challengeActions(root)).toHaveLength(0);
    expect(root.querySelector('[data-testid="challenge-compare"]')).toBeNull();

    clickCell(root, 8, 8);
    winRemainingSafeCells(root);

    expect(statusOf(root)).toBe('won');
    const decoded = decodeSettlementAction(root);
    expect(decoded.config).toEqual({ difficulty: 'easy' });
    expect(decoded.seed).not.toBe(start.seed);
    expect(root.querySelector('[data-testid="challenge-compare"]')).toBeNull();
  });

  it('normalizes an out-of-range debug seed before encoding the link', async () => {
    vi.stubEnv('DEV', false);
    try {
      const { services } = createServices();
      const root = await mount(services, `${BOARD_HASH}&seed=-3`);

      clickCell(root, MINE_ROW, MINE_COL);

      expect(statusOf(root)).toBe('lost');
      expect(decodeSettlementAction(root).seed).toBe(-3 >>> 0);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('draws a fresh seed for each ordinary round when the debug seam is off', async () => {
    vi.stubEnv('DEV', false);
    const random = vi.spyOn(Math, 'random');
    random.mockReturnValueOnce(0.1).mockReturnValueOnce(0.9);
    try {
      const { services } = createServices();
      const root = await mount(services, '#/games/minesweeper');

      clickEveryCell(root);
      const first = decodeSettlementAction(root).seed;

      clickRestart(root);
      clickEveryCell(root);
      const second = decodeSettlementAction(root).seed;

      const expectedSeed = (draw: number): number =>
        (Date.now() ^ Math.floor(draw * 0xffffffff)) >>> 0;
      expect(first).toBe(expectedSeed(0.1));
      expect(second).toBe(expectedSeed(0.9));
      expect(second).not.toBe(first);
    } finally {
      random.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('removes the challenge action on destroy', async () => {
    const { services } = createServices();
    const root = await mount(services);
    clickCell(root, 2, 2);
    const action = challengeActions(root)[0];
    expect(action).toBeDefined();

    mounted?.handle.destroy();

    expect(action?.isConnected).toBe(false);
    expect(challengeActions(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);
  });
});

describe('minesweeper settlement achievement feedback', () => {
  const ACHIEVEMENT_KEY = `playground:v1:${ACHIEVEMENT_PROGRESS_STORAGE_KEY}`;
  // 1970-01-05 rotates to minesweeper, so the daily start is independent of
  // the day the test runs.
  const DAILY_DATE = '1970-01-05';
  // Freeze Date, performance and timers so settlement labels and timestamps
  // come from a deterministic instant instead of the real wall clock.
  const FROZEN_NOW = new Date(2026, 11, 4, 8, 5, 30);
  const FROZEN_NOW_MS = FROZEN_NOW.getTime();
  // A 9x9 daily win reveals ~70 cells and synchronously re-renders the whole
  // board on each one. On a busy host that can overrun Vitest's 5s default
  // even with fake timers; the file-level 30s budget already covers every
  // case, and these daily win cases repeat that budget locally so the
  // slow-path intent stays visible next to their assertions.
  const DAILY_WIN_TIMEOUT_MS = 30_000;
  const CHALLENGE_CARD: ReportCard = {
    gameId: 'minesweeper',
    gameTitle: '扫雷',
    result: 'won',
    primaryNumber: 12.5,
    secondaryNumbers: [1, 25, 1],
    timeLabel: '2026-12-05 20:00',
    accent: '#f472b6',
  };

  interface StoredAchievementProgress {
    version: number;
    plays: Record<string, number>;
    dailyDays: number;
  }

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'performance',
        'Date',
      ],
    });
    vi.setSystemTime(FROZEN_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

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
    const seed = dailySeed(DAILY_DATE, 'minesweeper');
    if (typeof seed !== 'number') {
      throw new Error(`Expected ${DAILY_DATE} to rotate to minesweeper`);
    }
    return { seed, config: { difficulty: 'normal' }, daily: DAILY_DATE };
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
          `get:${parsed?.plays.minesweeper ?? 'absent'}:${parsed?.dailyDays ?? 'absent'}`,
        );
      }
      return value;
    });
    vi.spyOn(store, 'setItem').mockImplementation((key, value) => {
      if (key === ACHIEVEMENT_KEY) {
        const parsed = JSON.parse(String(value)) as StoredAchievementProgress;
        events.push(`set:${parsed.plays.minesweeper}:${parsed.dailyDays}`);
      }
      originalSet(key, value);
    });
    return events;
  }

  it('shows the badge unlocked by an ordinary settlement and the next badge', async () => {
    const { services, store } = createServices();
    const root = await mount(services);

    clickCell(root, 2, 2);

    expect(statusOf(root)).toBe('won');
    const feedbacks = achievementFeedbacks(root);
    expect(feedbacks).toHaveLength(1);
    expect(
      root
        .querySelector('[data-testid="overlay-actions"]')
        ?.contains(feedbacks[0] ?? null),
    ).toBe(true);
    expect(unlockedAchievementIds(root)).toEqual(['minesweeper.first']);
    expect(feedbacks[0]?.textContent).toContain('新解锁：扫雷·首局');
    expect(achievementNextText(root)).toMatch(
      /^下一枚：.+，还差 \d+ (局|天|款)$/,
    );
    expect(storedAchievementProgress(store).plays.minesweeper).toBe(1);
    // The existing settlement actions remain beside the feedback.
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
  });

  it('still shows the next badge line when the settlement unlocks nothing', async () => {
    const { services, store } = createServices();
    seedAchievementProgress(store, { minesweeper: 1 });
    const root = await mount(services);

    clickCell(root, 2, 2);

    expect(statusOf(root)).toBe('won');
    expect(achievementFeedbacks(root)).toHaveLength(1);
    expect(unlockedAchievementIds(root)).toEqual([]);
    const next = root.querySelector<HTMLElement>(
      '[data-testid="achievement-next"]',
    );
    expect(next).not.toBeNull();
    expect(next?.dataset.state).toBeUndefined();
    expect(next?.textContent).toBe('下一枚：贪食蛇·首局，还差 1 局');
    expect(storedAchievementProgress(store).plays.minesweeper).toBe(2);
  });

  it('reads progress before the settlement writes and after the daily writes', async () => {
    const { services, store } = createServices();
    seedAchievementProgress(store, { minesweeper: 0 }, 2);
    const events = trackAchievementStorage(store);
    const root = await mount(services, '#/games/minesweeper?debug=1', dailyStart());

    clickCell(root, 8, 8);
    expect(statusOf(root)).toBe('playing');
    winRemainingSafeCells(root);
    expect(statusOf(root)).toBe('won');

    // The view's snapshots surround the existing report and daily writes:
    // first read is before any achievement write, last read is after both the
    // play increment and the accepted daily check-in increment.
    expect(events[0]).toBe('get:0:2');
    expect(events.at(-1)).toBe('get:1:3');
    expect(events.indexOf('set:1:2')).toBeGreaterThan(0);
    expect(events.indexOf('set:1:3')).toBeGreaterThan(
      events.indexOf('set:1:2'),
    );
    expect(events.indexOf('set:1:3')).toBeLessThan(events.length - 1);
    expect(unlockedAchievementIds(root)).toEqual([
      'minesweeper.first',
      'daily-3',
    ]);
    expect(achievementFeedbacks(root)).toHaveLength(1);
    expect(createDailyRecords(services.storage).list()).toHaveLength(1);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
  }, DAILY_WIN_TIMEOUT_MS);

  it('shows feedback with a challenge-linked settlement and keeps the challenge action', async () => {
    const { services } = createServices();
    const start: GameStart = {
      seed: 0x5eed5eed,
      config: { board: { rows: 5, cols: 5, mines: 1, firstClickSafe: true } },
      challenge: { card: CHALLENGE_CARD },
    };
    const root = await mount(services, BOARD_HASH, start);

    clickCell(root, 2, 2);

    expect(statusOf(root)).toBe('won');
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(achievementFeedbacks(root)).toHaveLength(1);
    expect(unlockedAchievementIds(root)).toEqual(['minesweeper.first']);
    expect(
      root.querySelector('[data-testid="challenge-compare"]'),
    ).not.toBeNull();
  });

  it('keeps one feedback node and does not advance progress on repeated syncs', async () => {
    const { services, store } = createServices();
    seedAchievementProgress(store, { minesweeper: 9 });
    const root = await mount(services);

    clickCell(root, 2, 2);

    const firstFeedback = achievementFeedbacks(root)[0];
    expect(firstFeedback).toBeDefined();
    expect(unlockedAchievementIds(root)).toEqual([
      'minesweeper.ten',
      'plays-10',
    ]);
    expect(storedAchievementProgress(store).plays.minesweeper).toBe(10);
    const setItem = vi.spyOn(store, 'setItem');
    const api = debugApi();
    if (!api) {
      throw new Error('Expected the debug API');
    }

    api.sync();
    api.sync();
    api.sync();

    expect(achievementFeedbacks(root)).toHaveLength(1);
    expect(achievementFeedbacks(root)[0]).toBe(firstFeedback);
    expect(unlockedAchievementIds(root)).toEqual([
      'minesweeper.ten',
      'plays-10',
    ]);
    expect(
      setItem.mock.calls.filter(([key]) => key === ACHIEVEMENT_KEY),
    ).toHaveLength(0);
    expect(storedAchievementProgress(store).plays.minesweeper).toBe(10);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('clears feedback on restart and builds a fresh node for the next round', async () => {
    const { services, store } = createServices();
    const root = await mount(services);
    clickCell(root, 2, 2);
    const firstFeedback = achievementFeedbacks(root)[0];
    expect(firstFeedback).toBeDefined();
    expect(unlockedAchievementIds(root)).toEqual(['minesweeper.first']);

    clickRestart(root);
    expect(statusOf(root)).toBe('ready');
    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(firstFeedback?.isConnected).toBe(false);
    expect(saveButtons(root)).toHaveLength(0);
    expect(challengeActions(root)).toHaveLength(0);

    clickCell(root, 2, 2);
    const secondFeedback = achievementFeedbacks(root)[0];
    expect(secondFeedback).toBeDefined();
    expect(secondFeedback).not.toBe(firstFeedback);
    expect(achievementFeedbacks(root)).toHaveLength(1);
    expect(unlockedAchievementIds(root)).toEqual([]);
    expect(achievementNextText(root)).toMatch(/^下一枚：/);
    expect(storedAchievementProgress(store).plays.minesweeper).toBe(2);
  });

  it('clears feedback when a difficulty switch rebuilds the board', async () => {
    const { services } = createServices();
    const root = await mount(services);
    clickCell(root, 2, 2);
    const feedback = achievementFeedbacks(root)[0];
    expect(feedback).toBeDefined();

    clickDifficulty(root, 'beginner');

    expect(statusOf(root)).toBe('ready');
    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(feedback?.isConnected).toBe(false);
    expect(saveButtons(root)).toHaveLength(0);
    expect(challengeActions(root)).toHaveLength(0);
  });

  it('clears feedback on destroy', async () => {
    const { services } = createServices();
    const root = await mount(services);
    clickCell(root, 2, 2);
    const feedback = achievementFeedbacks(root)[0];
    expect(feedback).toBeDefined();

    mounted?.handle.destroy();

    expect(feedback?.isConnected).toBe(false);
    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(saveButtons(root)).toHaveLength(0);
    expect(challengeActions(root)).toHaveLength(0);
  });

  it('hides feedback when only the before read fails and keeps progress', async () => {
    const { services, store } = createServices();
    seedAchievementProgress(store, { minesweeper: 4, tetris: 2 }, 1);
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
    const root = await mount(services);

    clickCell(root, 2, 2);

    expect(statusOf(root)).toBe('won');
    expect(achievementReads).toBe(2);
    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(unlockedAchievementIds(root)).toEqual([]);
    expect(
      root.querySelector('[data-testid="overlay-actions"]')?.textContent,
    ).not.toContain('新解锁');
    const progress = storedAchievementProgress(store);
    expect(progress.plays.minesweeper).toBe(5);
    expect(progress.plays.tetris).toBe(2);
    expect(progress.dailyDays).toBe(1);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('hides feedback when only the after read fails and keeps progress', async () => {
    const { services, store } = createServices();
    seedAchievementProgress(store, { minesweeper: 4, tetris: 2 }, 1);
    const originalGet = store.getItem.bind(store);
    let achievementReads = 0;
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        achievementReads += 1;
        if (achievementReads === 3) {
          throw new Error('achievement storage read failed after writes');
        }
      }
      return originalGet(key);
    });
    const root = await mount(services);

    clickCell(root, 2, 2);

    expect(statusOf(root)).toBe('won');
    expect(achievementReads).toBe(3);
    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(unlockedAchievementIds(root)).toEqual([]);
    expect(
      root.querySelector('[data-testid="overlay-actions"]')?.textContent,
    ).not.toContain('新解锁');
    const progress = storedAchievementProgress(store);
    expect(progress.plays.minesweeper).toBe(5);
    expect(progress.plays.tetris).toBe(2);
    expect(progress.dailyDays).toBe(1);
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    expect(createReportHistory(services.storage).list()).toHaveLength(1);
  });

  it('hides feedback on failed reads without blocking a daily check-in or overwriting progress', async () => {
    const { services, store } = createServices();
    seedAchievementProgress(store, { minesweeper: 4, tetris: 2 }, 1);
    const originalStored = store.getItem(ACHIEVEMENT_KEY);
    const originalGet = store.getItem.bind(store);
    vi.spyOn(store, 'getItem').mockImplementation((key) => {
      if (key === ACHIEVEMENT_KEY) {
        throw new Error('achievement storage read failed');
      }
      return originalGet(key);
    });
    const root = await mount(services, '#/games/minesweeper?debug=1', dailyStart());

    clickCell(root, 8, 8);
    winRemainingSafeCells(root);

    expect(statusOf(root)).toBe('won');
    expect(achievementFeedbacks(root)).toHaveLength(0);
    expect(unlockedAchievementIds(root)).toEqual([]);
    expect(
      root.querySelector('[data-testid="overlay-actions"]')?.textContent,
    ).not.toContain('新解锁');
    // A failed read must skip the achievement writes, so the previous counts
    // stay untouched instead of being overwritten with empty progress.
    expect(originalGet(ACHIEVEMENT_KEY)).toBe(originalStored);
    const progress = JSON.parse(
      originalGet(ACHIEVEMENT_KEY) ?? '{}',
    ) as StoredAchievementProgress;
    expect(progress.plays.minesweeper).toBe(4);
    expect(progress.plays.tetris).toBe(2);
    expect(progress.dailyDays).toBe(1);
    // Existing save, challenge, history and daily writes still happen.
    expect(saveButtons(root)).toHaveLength(1);
    expect(challengeActions(root)).toHaveLength(1);
    const report = createReportHistory(services.storage).list();
    expect(report).toHaveLength(1);
    // Settlement reads the frozen clock for both the visible label and the
    // stored history timestamp instead of the real wall clock.
    expect(report[0]?.card.timeLabel).toBe('2026-12-04 08:05');
    expect(report[0]?.at).toBe(FROZEN_NOW_MS);
    expect(createDailyRecords(services.storage).list()).toEqual([
      { date: DAILY_DATE, game: 'minesweeper', card: report[0]?.card },
    ]);
  }, DAILY_WIN_TIMEOUT_MS);

  it('gives the achievement feedback its own shrinkable full-width row', () => {
    expect(MINESWEEPER_CSS).toMatch(
      /\.minesweeper-overlay-actions \.achievement-settlement\s*\{[^}]*grid-column:\s*1 \/ -1[^}]*min-width:\s*0[^}]*max-width:\s*100%/,
    );
    expect(MINESWEEPER_CSS).not.toMatch(
      /\.achievement-settlement\s*\{[^}]*position:\s*(?:absolute|fixed)/,
    );
  });
});

type SavedMinesweeperRun = {
  version: number;
  gameId: string;
  mode: 'normal' | 'daily';
  daily?: string;
  savedAt: number;
  state: {
    seed: number;
    engine: {
      version: number;
      status: string;
      elapsedMs: number;
      config: MinesweeperConfig;
      cells: readonly { mine: boolean; revealed: boolean; flagged: boolean }[];
    };
  };
};

describe('minesweeper run resume', () => {
  const RUN_KEY = 'playground:v1:minesweeper.run';
  const DAILY_DATE = '1970-01-05';
  const OTHER_DATE = '1970-01-12';
  const CHALLENGE_CARD: ReportCard = {
    gameId: 'minesweeper',
    gameTitle: '扫雷',
    result: 'won',
    primaryNumber: 1200,
    secondaryNumbers: [10],
    timeLabel: '2026-12-04 08:05',
    accent: '#5c8d89',
  };
  const GHOST_RUN: GhostRun = {
    version: GHOST_RUN_VERSION,
    seed: 1,
    firstTelegraphTicks: 180,
    inputs: [],
    result: { status: 'lost', elapsedMs: 0, perfects: 0 },
  };

  function unmountCurrent(): void {
    mounted?.handle.destroy();
    mounted?.root.remove();
    mounted = null;
  }

  function requiredButton(root: ParentNode, testId: string): HTMLButtonElement {
    const button = root.querySelector<HTMLButtonElement>(
      `[data-testid="${testId}"]`,
    );
    if (!button) {
      throw new Error(`Expected ${testId}`);
    }
    return button;
  }

  function runEnvelope(raw: string): SavedMinesweeperRun {
    return JSON.parse(raw) as SavedMinesweeperRun;
  }

  function dailyStart(date: string): GameStart {
    const seed = dailySeed(date, 'minesweeper');
    if (typeof seed !== 'number') {
      throw new Error(`Expected ${date} to rotate to minesweeper`);
    }
    return {
      seed,
      config: { board: { rows: 5, cols: 5, mines: 1, firstClickSafe: false } },
      daily: date,
    };
  }

  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'performance',
        'Date',
      ],
    });
    vi.setSystemTime(new Date(2026, 11, 4, 9, 0, 0));
  });

  afterEach(() => {
    unmountCurrent();
    vi.useRealTimers();
  });

  it('writes nothing before the first reveal, then resumes elapsed time, flags and board', async () => {
    const { services, store } = createServices();
    const root = await mount(services);
    expect(store.getItem(RUN_KEY)).toBeNull();

    clickCell(root, 1, 1);
    expect(statusOf(root)).toBe('playing');
    const afterReveal = store.getItem(RUN_KEY);
    expect(afterReveal).not.toBeNull();
    flagCell(root, 3, 3);
    vi.advanceTimersByTime(2_500);
    const beforeUnmount = gameState();
    expect(beforeUnmount.elapsedMs).toBeGreaterThanOrEqual(2_500);

    unmountCurrent();
    const savedRaw = store.getItem(RUN_KEY);
    expect(savedRaw).not.toBeNull();
    const saved = runEnvelope(savedRaw ?? '{}');
    expect(saved.version).toBe(1);
    expect(saved.gameId).toBe('minesweeper');
    expect(saved.mode).toBe('normal');
    expect(saved.state.engine.status).toBe('playing');
    expect(saved.state.engine.elapsedMs).toBeGreaterThanOrEqual(2_500);
    expect(saved.state.engine.cells[1 * COLS + 1]?.revealed).toBe(true);
    expect(saved.state.engine.cells[3 * COLS + 3]?.flagged).toBe(true);

    const remounted = await mount(services);
    expect(isHidden(remounted, 'run-resume-prompt')).toBe(false);
    expect(textOf(remounted, 'run-resume')).toBe('继续上一局');
    expect(textOf(remounted, 'run-discard')).toBe('重新开始');
    expect(statusOf(remounted)).toBe('ready');
    expect(gameState().status).toBe('ready');
    expect(gameState().elapsedMs).toBe(0);
    expect(textOf(remounted, 'timer')).toBe('0:00');
    // Nothing changes before the player picks an option: even the timer and
    // direct cell clicks are frozen behind the prompt.
    expect(store.getItem(RUN_KEY)).toBe(savedRaw);
    vi.advanceTimersByTime(2_000);
    expect(textOf(remounted, 'timer')).toBe('0:00');
    expect(store.getItem(RUN_KEY)).toBe(savedRaw);
    clickCell(remounted, 2, 2);
    expect(statusOf(remounted)).toBe('ready');
    expect(store.getItem(RUN_KEY)).toBe(savedRaw);

    requiredButton(remounted, 'run-resume').click();
    expect(
      remounted.querySelector('[data-testid="run-resume-prompt"]'),
    ).toBeNull();
    expect(statusOf(remounted)).toBe('playing');
    expect(gameState().status).toBe('playing');
    expect(gameState().elapsedMs).toBe(saved.state.engine.elapsedMs);
    expect(textOf(remounted, 'timer')).toBe(displayTime(gameState().elapsedMs));
    expect(snapshotCell(1, 1).revealed).toBe(true);
    expect(snapshotCell(3, 3).flagged).toBe(true);
    expect(snapshotCell(0, 0).mine).toBe(true);

    const resumedElapsed = gameState().elapsedMs;
    vi.advanceTimersByTime(1_000);
    expect(gameState().elapsedMs).toBeGreaterThanOrEqual(resumedElapsed + 1_000);
    const continued = runEnvelope(store.getItem(RUN_KEY) ?? '{}');
    expect(continued.state.engine.elapsedMs).toBe(gameState().elapsedMs);

    clickCell(remounted, MINE_ROW, MINE_COL);
    expect(statusOf(remounted)).toBe('lost');
    expect(store.getItem(RUN_KEY)).toBeNull();

    unmountCurrent();
    const fresh = await mount(services);
    expect(fresh.querySelector('[data-testid="run-resume-prompt"]')).toBeNull();
    expect(statusOf(fresh)).toBe('ready');
    expect(textOf(fresh, 'timer')).toBe('0:00');
  });

  it('discards only the saved round and starts a clean new board', async () => {
    const { services, store } = createServices();
    const root = await mount(services);
    clickCell(root, 1, 1);
    flagCell(root, 3, 3);
    vi.advanceTimersByTime(750);
    unmountCurrent();
    const savedRaw = store.getItem(RUN_KEY);
    expect(savedRaw).not.toBeNull();

    const remounted = await mount(services);
    expect(remounted.querySelector('[data-testid="run-resume"]')).not.toBeNull();
    await Promise.resolve();
    requiredButton(remounted, 'run-discard').click();
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(
      remounted.querySelector('[data-testid="run-resume-prompt"]'),
    ).toBeNull();
    expect(statusOf(remounted)).toBe('ready');
    expect(gameState().elapsedMs).toBe(0);
    expect(textOf(remounted, 'timer')).toBe('0:00');
    expect(snapshotCell(1, 1).revealed).toBe(false);
    expect(snapshotCell(3, 3).flagged).toBe(false);

    clickCell(remounted, 1, 1);
    expect(statusOf(remounted)).toBe('playing');
    const freshRaw = store.getItem(RUN_KEY);
    expect(freshRaw).not.toBeNull();
    const fresh = runEnvelope(freshRaw ?? '{}');
    expect(fresh.state.engine.status).toBe('playing');
    expect(fresh.state.engine.elapsedMs).toBe(0);
    expect(fresh.state.engine.cells[3 * COLS + 3]?.flagged).toBe(false);
  });

  it('resumes a win and records the best time and achievement after reload', async () => {
    const { services, store } = createServices();
    const root = await mount(services, PRESET_LOSS_HASH);
    clickCell(root, PRESET_SAFE_CLICK.row, PRESET_SAFE_CLICK.col);
    expect(statusOf(root)).toBe('playing');
    vi.advanceTimersByTime(2_500);
    const before = gameState();
    expect(before.elapsedMs).toBeGreaterThanOrEqual(2_500);
    unmountCurrent();
    expect(store.getItem(RUN_KEY)).not.toBeNull();

    const remounted = await mount(services, PRESET_LOSS_HASH);
    requiredButton(remounted, 'run-resume').click();
    expect(statusOf(remounted)).toBe('playing');
    expect(gameState().elapsedMs).toBeGreaterThanOrEqual(before.elapsedMs);
    vi.advanceTimersByTime(1_000);
    const resumed = gameState();
    winRemainingSafeCells(remounted);

    expect(statusOf(remounted)).toBe('won');
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(gameState().status).toBe('won');
    expect(gameState().elapsedMs).toBeGreaterThanOrEqual(resumed.elapsedMs);
    expect(
      createMinesweeperScores(services.storage).best(
        bucketForConfig(BEGINNER_CONFIG),
      ),
    ).toBe(gameState().elapsedMs);
    const achievementRaw = store.getItem(
      `playground:v1:${ACHIEVEMENT_PROGRESS_STORAGE_KEY}`,
    );
    expect(achievementRaw).not.toBeNull();
    const progress = JSON.parse(achievementRaw ?? '{}') as {
      plays: Record<string, number>;
    };
    expect(progress.plays.minesweeper).toBe(1);
  });

  it('rebuilds the saved board config after mounting with the default board', async () => {
    const { services, store } = createServices();
    // BOARD_HASH is a 5x5 / 1-mine board, unlike the 9x9 beginner default the
    // remount uses, just like a player switching difficulty before a refresh.
    const root = await mount(services);
    clickCell(root, 1, 1);
    flagCell(root, 0, 0);
    vi.advanceTimersByTime(1_750);
    const before = gameState();
    expect(before.rows).toBe(5);
    expect(before.cols).toBe(5);
    expect(before.mineCount).toBe(1);
    unmountCurrent();
    expect(store.getItem(RUN_KEY)).not.toBeNull();

    const remounted = await mount(services, '#/games/minesweeper?debug=1');
    expect(remounted.querySelector('[data-testid="run-resume-prompt"]')).not.toBeNull();
    expect(gameState().rows).toBe(9);
    expect(remounted.querySelectorAll('[data-cell]')).toHaveLength(81);
    requiredButton(remounted, 'run-resume').click();

    const restored = gameState();
    expect(restored.rows).toBe(5);
    expect(restored.cols).toBe(5);
    expect(restored.mineCount).toBe(1);
    expect(restored.status).toBe('playing');
    expect(restored.elapsedMs).toBeGreaterThanOrEqual(before.elapsedMs);
    const stage = remounted.querySelector<HTMLElement>(
      '[data-testid="minesweeper-stage"]',
    );
    expect(stage?.style.getPropertyValue('--rows')).toBe('5');
    expect(stage?.style.getPropertyValue('--cols')).toBe('5');
    expect(remounted.querySelectorAll('[data-cell]')).toHaveLength(25);
    expect(snapshotCell(1, 1).revealed).toBe(true);
    expect(snapshotCell(0, 0).flagged).toBe(true);
    expect(textOf(remounted, 'timer')).toBe(displayTime(restored.elapsedMs));
    expect(textOf(remounted, 'remaining-mines')).toBe('0');
    expect(textOf(remounted, 'flag-count')).toBe('1');
    expect(textOf(remounted, 'board-summary')).toBe('5 × 5 · 1 雷');
  });

  it('self-heals corrupt or invalid state without touching other keys', async () => {
    const { services, store } = createServices();
    store.setItem('playground:v1:snake.highscore', '42');
    store.setItem('playground:v1:settings.sound', 'off');
    store.setItem(RUN_KEY, '{not json');
    let root = await mount(services);
    expect(root.querySelector('[data-testid="run-resume-prompt"]')).toBeNull();
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(store.getItem('playground:v1:snake.highscore')).toBe('42');
    expect(store.getItem('playground:v1:settings.sound')).toBe('off');
    expect(statusOf(root)).toBe('ready');

    unmountCurrent();
    store.setItem(
      RUN_KEY,
      JSON.stringify({
        version: 1,
        gameId: 'minesweeper',
        mode: 'normal',
        savedAt: 1,
        state: { seed: 1, engine: { version: 1 } },
      }),
    );
    root = await mount(services);
    expect(root.querySelector('[data-testid="run-resume-prompt"]')).toBeNull();
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(store.getItem('playground:v1:snake.highscore')).toBe('42');
    expect(store.getItem('playground:v1:settings.sound')).toBe('off');

    clickCell(root, 1, 1);
    expect(store.getItem(RUN_KEY)).not.toBeNull();
    expect(store.getItem('playground:v1:snake.highscore')).toBe('42');
    expect(store.getItem('playground:v1:settings.sound')).toBe('off');
  });

  it('keeps a daily snapshot untouched on a date or mode mismatch', async () => {
    const { services, store } = createServices();
    let root = await mount(services);
    clickCell(root, 1, 1);
    unmountCurrent();
    const normalRaw = store.getItem(RUN_KEY);
    expect(normalRaw).not.toBeNull();
    const dailyEnvelope = {
      ...runEnvelope(normalRaw ?? '{}'),
      mode: 'daily' as const,
      daily: DAILY_DATE,
    };
    store.setItem(RUN_KEY, JSON.stringify(dailyEnvelope));
    const dailyRaw = store.getItem(RUN_KEY);
    expect(dailyRaw).not.toBeNull();

    // A different daily date must keep the initial UI and must not delete the
    // other day's snapshot (read mismatch self-heals nothing).
    root = await mount(services, BOARD_HASH, dailyStart(OTHER_DATE));
    expect(root.querySelector('[data-testid="run-resume-prompt"]')).toBeNull();
    expect(statusOf(root)).toBe('ready');
    expect(store.getItem(RUN_KEY)).toBe(dailyRaw);
    unmountCurrent();

    // A normal mount also refuses a daily snapshot and leaves it byte-identical.
    root = await mount(services);
    expect(root.querySelector('[data-testid="run-resume-prompt"]')).toBeNull();
    expect(statusOf(root)).toBe('ready');
    expect(store.getItem(RUN_KEY)).toBe(dailyRaw);
    unmountCurrent();

    // The matching day does offer the resume prompt.
    root = await mount(services, BOARD_HASH, dailyStart(DAILY_DATE));
    expect(root.querySelector('[data-testid="run-resume"]')).not.toBeNull();
    expect(store.getItem(RUN_KEY)).toBe(dailyRaw);
    requiredButton(root, 'run-resume').click();
    expect(statusOf(root)).toBe('playing');
    // A real action after resuming must keep writing a valid daily envelope,
    // including the `daily` day key required by `writeRunSave`.
    flagCell(root, 0, 0);
    const continuedRaw = store.getItem(RUN_KEY);
    expect(continuedRaw).not.toBeNull();
    expect(continuedRaw).not.toBe(dailyRaw);
    const continued = runEnvelope(continuedRaw ?? '{}');
    expect(continued.mode).toBe('daily');
    expect(continued.daily).toBe(DAILY_DATE);
    expect(continued.state.engine.status).toBe('playing');
    expect(continued.state.engine.cells[0]?.flagged).toBe(true);
  });

  it('clears the snapshot on restart, difficulty switch and settlement', async () => {
    const { services, store } = createServices();
    let root = await mount(services);
    clickCell(root, 1, 1);
    flagCell(root, 3, 3);
    expect(store.getItem(RUN_KEY)).not.toBeNull();

    clickRestart(root);
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(statusOf(root)).toBe('ready');
    expect(textOf(root, 'timer')).toBe('0:00');

    clickCell(root, 1, 1);
    expect(store.getItem(RUN_KEY)).not.toBeNull();
    clickDifficulty(root, 'beginner');
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(statusOf(root)).toBe('ready');
    expect(gameState().rows).toBe(9);

    clickCell(root, 1, 1);
    expect(store.getItem(RUN_KEY)).not.toBeNull();
    const changedConfig = gameState();
    expect(changedConfig.rows).toBe(9);
    clickCell(root, MINE_ROW, MINE_COL);
    if (statusOf(root) === 'lost') {
      expect(store.getItem(RUN_KEY)).toBeNull();
    } else {
      winRemainingSafeCells(root);
      expect(statusOf(root)).toBe('won');
      expect(store.getItem(RUN_KEY)).toBeNull();
    }
  });

  it('flushes on hidden/pagehide outside a tick boundary and detaches listeners on destroy', async () => {
    const { services, store } = createServices();
    const root = await mount(services);
    clickCell(root, 1, 1);
    expect(statusOf(root)).toBe('playing');
    const initial = runEnvelope(store.getItem(RUN_KEY) ?? '{}');
    expect(initial.savedAt).toBe(Date.now());

    // Stay strictly inside the 250ms tick window: nothing else may write the
    // snapshot, so a refreshed savedAt can only come from the listener itself.
    vi.advanceTimersByTime(100);
    expect(gameState().elapsedMs).toBe(0);
    expect(runEnvelope(store.getItem(RUN_KEY) ?? '{}').savedAt).toBe(initial.savedAt);

    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
    let hidden = true;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      const hiddenRaw = store.getItem(RUN_KEY);
      expect(hiddenRaw).not.toBeNull();
      const hiddenRecord = runEnvelope(hiddenRaw ?? '{}');
      expect(hiddenRecord.savedAt).toBe(Date.now());
      expect(hiddenRecord.savedAt).toBeGreaterThan(initial.savedAt);
      expect(hiddenRecord.state.engine.status).toBe('playing');
      expect(hiddenRecord.state.engine.cells[1 * COLS + 1]?.revealed).toBe(true);

      const hiddenElapsed = gameState().elapsedMs;
      vi.advanceTimersByTime(2_000);
      expect(gameState().elapsedMs).toBe(hiddenElapsed);
      expect(store.getItem(RUN_KEY)).toBe(hiddenRaw);

      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(100);
      const beforePageHide = runEnvelope(store.getItem(RUN_KEY) ?? '{}');
      expect(beforePageHide.savedAt).toBe(hiddenRecord.savedAt);
      expect(gameState().elapsedMs).toBe(hiddenElapsed);

      // Pagehide also lands before the restarted clock's next 250ms tick, so
      // only its own listener can refresh savedAt and the saved state.
      window.dispatchEvent(new Event('pagehide'));
      const pageHiddenRaw = store.getItem(RUN_KEY);
      expect(pageHiddenRaw).not.toBeNull();
      const pageHidden = runEnvelope(pageHiddenRaw ?? '{}');
      expect(pageHidden.savedAt).toBe(Date.now());
      expect(pageHidden.savedAt).toBeGreaterThan(beforePageHide.savedAt);
      expect(pageHidden.state.engine.status).toBe('playing');
      expect(pageHidden.state.engine.elapsedMs).toBe(gameState().elapsedMs);
      expect(pageHidden.state.engine.cells[1 * COLS + 1]?.revealed).toBe(true);
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        delete (document as unknown as { hidden?: boolean }).hidden;
      }
    }

    // Destroyed views must detach both global listeners: after the key is
    // cleared, late events from the old view cannot recreate its snapshot.
    unmountCurrent();
    store.removeItem(RUN_KEY);
    expect(store.getItem(RUN_KEY)).toBeNull();
    window.dispatchEvent(new Event('pagehide'));
    expect(store.getItem(RUN_KEY)).toBeNull();
    hidden = true;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(store.getItem(RUN_KEY)).toBeNull();
    } finally {
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor);
      } else {
        delete (document as unknown as { hidden?: boolean }).hidden;
      }
    }
  });

  it('never reads, writes or clears the key for challenge and ghost starts', async () => {
    const starts: GameStart[] = [
      {
        seed: 0x51ee7,
        config: { board: { rows: 5, cols: 5, mines: 1, firstClickSafe: true } },
        challenge: { card: CHALLENGE_CARD },
      },
      {
        seed: 0x51ee7,
        config: { board: { rows: 5, cols: 5, mines: 1, firstClickSafe: true } },
        ghost: GHOST_RUN,
      },
    ];

    for (const start of starts) {
      const { services, store } = createServices();
      store.setItem(RUN_KEY, 'sentinel-value');
      const getSpy = vi.spyOn(store, 'getItem');
      const setSpy = vi.spyOn(store, 'setItem');
      const removeSpy = vi.spyOn(store, 'removeItem');
      const root = await mount(services, BOARD_HASH, start);
      expect(root.querySelector('[data-testid="run-resume-prompt"]')).toBeNull();
      expect(statusOf(root)).toBe('ready');
      clickCell(root, 2, 2);
      clickCell(root, 2, 1);
      vi.advanceTimersByTime(500);
      clickRestart(root);
      unmountCurrent();

      expect(getSpy.mock.calls.filter(([key]) => key === RUN_KEY)).toEqual([]);
      expect(setSpy.mock.calls.filter(([key]) => key === RUN_KEY)).toEqual([]);
      expect(removeSpy.mock.calls.filter(([key]) => key === RUN_KEY)).toEqual([]);
      expect(store.getItem(RUN_KEY)).toBe('sentinel-value');
    }
  });

  it('keeps every restart and difficulty control frozen behind the resume prompt', async () => {
    const { services, store } = createServices();
    const root = await mount(services);
    clickCell(root, 1, 1);
    flagCell(root, 3, 3);
    vi.advanceTimersByTime(1_250);
    unmountCurrent();
    const savedRaw = store.getItem(RUN_KEY);
    expect(savedRaw).not.toBeNull();

    const remounted = await mount(services);
    expect(remounted.querySelector('[data-testid="run-resume-prompt"]')).not.toBeNull();
    const expectFrozen = (): void => {
      expect(remounted.querySelector('[data-testid="run-resume-prompt"]')).not.toBeNull();
      expect(statusOf(remounted)).toBe('ready');
      expect(gameState().status).toBe('ready');
      expect(gameState().rows).toBe(5);
      expect(store.getItem(RUN_KEY)).toBe(savedRaw);
    };

    // Sidebar, compact and hidden overlay restart controls all funnel through
    // restart()/the click delegation and must stay inert behind the prompt.
    clickRestart(remounted);
    expectFrozen();
    requiredButton(remounted, 'mobile-restart-button').click();
    expectFrozen();
    requiredButton(remounted, 'overlay-primary').click();
    expectFrozen();
    // Preset switch, custom form submit and the debug rebuild seam all call
    // applyConfig() and must keep the snapshot and ready board untouched.
    clickDifficulty(remounted, 'intermediate');
    expectFrozen();
    const rowsInput = remounted.querySelector<HTMLInputElement>(
      '[data-testid="custom-rows"]',
    );
    const colsInput = remounted.querySelector<HTMLInputElement>(
      '[data-testid="custom-cols"]',
    );
    const minesInput = remounted.querySelector<HTMLInputElement>(
      '[data-testid="custom-mines"]',
    );
    const form = remounted.querySelector<HTMLFormElement>(
      '[data-testid="custom-difficulty-form"]',
    );
    if (!rowsInput || !colsInput || !minesInput || !form) {
      throw new Error('Expected the custom difficulty form');
    }
    rowsInput.value = '7';
    colsInput.value = '7';
    minesInput.value = '5';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expectFrozen();
    debugApi()?.setConfig({ rows: 7, cols: 7, mines: 5, firstClickSafe: false });
    expectFrozen();

    // Continue branch: the prompt closes, the saved round resumes and keeps
    // saving the clock.
    requiredButton(remounted, 'run-resume').click();
    expect(
      remounted.querySelector('[data-testid="run-resume-prompt"]'),
    ).toBeNull();
    expect(statusOf(remounted)).toBe('playing');
    expect(snapshotCell(1, 1).revealed).toBe(true);
    expect(snapshotCell(3, 3).flagged).toBe(true);
    expect(gameState().elapsedMs).toBeGreaterThanOrEqual(1_250);
    vi.advanceTimersByTime(500);
    expect(gameState().elapsedMs).toBeGreaterThanOrEqual(1_750);
    unmountCurrent();

    // Discard branch: the prompt closes, the key is removed and a clean ready
    // board replaces the saved round.
    const replay = await mount(services);
    expect(replay.querySelector('[data-testid="run-resume-prompt"]')).not.toBeNull();
    requiredButton(replay, 'run-discard').click();
    expect(replay.querySelector('[data-testid="run-resume-prompt"]')).toBeNull();
    expect(store.getItem(RUN_KEY)).toBeNull();
    expect(statusOf(replay)).toBe('ready');
    expect(gameState().elapsedMs).toBe(0);
    expect(snapshotCell(1, 1).revealed).toBe(false);
    expect(snapshotCell(3, 3).flagged).toBe(false);
  });

  it('defines full-width 44px resume actions in the stylesheet', () => {
    expect(MINESWEEPER_CSS).toMatch(
      /\.minesweeper-resume-actions \.button\s*\{[^}]*min-height:\s*44px/,
    );
  });
});
