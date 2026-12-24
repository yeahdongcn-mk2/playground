// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cssColor,
  type Canvas2DRect,
  type Canvas2DRuntime,
  type Canvas2DShapeStyle,
  type Canvas2DTextStyle,
} from '../../engine/canvas2d';
import {
  DEFAULT_DUEL_TICK_MS,
  GARBAGE_CELL,
  TetrisDuel,
  type DuelBoard,
  type DuelBoardCell,
  type DuelStepResult,
  type TetrisDuelOptions,
} from './duel';
import type { TetrominoType } from './engine';
import { DUEL_PLAYER_LABELS, DUEL_RESULT_LABELS } from './duel-view-copy';
import type {
  DuelKeyAction,
  TetrisDuelSceneCallbacks,
} from './duel-view-contract';
import { TetrisDuelScene } from './duel-scene';

const SOURCE = readFileSync(
  join(process.cwd(), 'src', 'games', 'tetris', 'duel-scene.ts'),
  'utf8',
);

const CANVAS = cssColor(0x04070e);
const BOARD = cssColor(0x0a1322);
const PREVIEW = cssColor(0x0f1c31);
const GARBAGE = cssColor(0x64748b);
const GARBAGE_PATTERN = cssColor(0xf1f5f9, 0.75);
const PAUSE_SCRIM = cssColor(0x020617, 0.6);
const OVER_SCRIM = cssColor(0x020617, 0.62);
const OVERLAY_MARK = cssColor(0xf8fafc);
const ACCENT_P1 = cssColor(0x38bdf8, 0.55);
const ACCENT_P2 = cssColor(0xf472b6, 0.55);

const PIECE_COLORS = {
  I: cssColor(0x38bdf8),
  O: cssColor(0xfacc15),
  T: cssColor(0xc084fc),
  S: cssColor(0x4ade80),
  Z: cssColor(0xf87171),
  J: cssColor(0x60a5fa),
  L: cssColor(0xfb923c),
} as const;

type Rect = { x: number; y: number; width: number; height: number };

interface RecordedRect {
  readonly rect: Rect;
  readonly style: Canvas2DShapeStyle;
}

interface RecordedRounded {
  readonly rect: Rect;
  readonly radius: number;
  readonly style: Canvas2DShapeStyle;
}

interface RecordedLine {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly style: Canvas2DShapeStyle;
}

interface RecordedText {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly style: Canvas2DTextStyle;
}

interface RecordingCalls {
  readonly clear: string[];
  readonly rect: RecordedRect[];
  readonly rounded: RecordedRounded[];
  readonly line: RecordedLine[];
  readonly text: RecordedText[];
}

function createRecordingRuntime(width = 400, height = 300): {
  calls: RecordingCalls;
  api: Canvas2DRuntime;
} {
  const calls: RecordingCalls = {
    clear: [],
    rect: [],
    rounded: [],
    line: [],
    text: [],
  };
  const api = {
    width,
    height,
    clear: vi.fn((color?: string): void => {
      calls.clear.push(color ?? '');
    }),
    drawRect: vi.fn(
      (rect: Canvas2DRect, style: Canvas2DShapeStyle = {}): void => {
        calls.rect.push({
          rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          style: { ...style },
        });
      },
    ),
    drawRoundedRect: vi.fn(
      (
        rect: Canvas2DRect,
        radius: number,
        style: Canvas2DShapeStyle = {},
      ): void => {
        calls.rounded.push({
          rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
          radius,
          style: { ...style },
        });
      },
    ),
    drawLine: vi.fn(
      (
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        style: Canvas2DShapeStyle = {},
      ): void => {
        calls.line.push({ x1, y1, x2, y2, style: { ...style } });
      },
    ),
    drawText: vi.fn(
      (
        text: string,
        x: number,
        y: number,
        style: Canvas2DTextStyle = {},
      ): void => {
        calls.text.push({ text, x, y, style: { ...style } });
      },
    ),
  };
  return { calls, api: api as unknown as Canvas2DRuntime };
}

function createCallbacks(): {
  callbacks: TetrisDuelSceneCallbacks;
  spies: {
    onStep: ReturnType<typeof vi.fn<(result: DuelStepResult) => void>>;
    onAction: ReturnType<typeof vi.fn<(action: DuelKeyAction) => void>>;
    onReady: ReturnType<typeof vi.fn<() => void>>;
    onFixedTicks: ReturnType<typeof vi.fn<(ticks: number) => void>>;
  };
} {
  const spies = {
    onStep: vi.fn<(result: DuelStepResult) => void>(),
    onAction: vi.fn<(action: DuelKeyAction) => void>(),
    onReady: vi.fn<() => void>(),
    onFixedTicks: vi.fn<(ticks: number) => void>(),
  };
  return {
    callbacks: {
      onStep: (result) => spies.onStep(result),
      onAction: (action) => spies.onAction(action),
      onReady: () => spies.onReady(),
      onFixedTicks: (ticks) => spies.onFixedTicks(ticks),
    },
    spies,
  };
}

function keydown(
  code: string,
  init: KeyboardEventInit = {},
  target?: HTMLElement,
): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    code,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  if (target) {
    Object.defineProperty(event, 'target', {
      configurable: true,
      value: target,
    });
  }
  return event;
}

function keyup(code: string, target?: HTMLElement): KeyboardEvent {
  const event = new KeyboardEvent('keyup', {
    code,
    bubbles: true,
    cancelable: true,
  });
  if (target) {
    Object.defineProperty(event, 'target', {
      configurable: true,
      value: target,
    });
  }
  return event;
}

function emptyBoard(): DuelBoardCell[][] {
  return Array.from({ length: 20 }, () =>
    Array.from({ length: 10 }, () => null as DuelBoardCell),
  );
}

function fullBoard(): DuelBoardCell[][] {
  return Array.from({ length: 20 }, () =>
    Array.from({ length: 10 }, () => 'T' as DuelBoardCell),
  );
}

function expectRectWithin(rect: Rect, width: number, height: number): void {
  expect(rect.x).toBeGreaterThanOrEqual(-0.001);
  expect(rect.y).toBeGreaterThanOrEqual(-0.001);
  expect(rect.x + rect.width).toBeLessThanOrEqual(width + 0.001);
  expect(rect.y + rect.height).toBeLessThanOrEqual(height + 0.001);
}

function expectDrawingWithin(
  calls: RecordingCalls,
  width: number,
  height: number,
): void {
  for (const entry of calls.rect) {
    expectRectWithin(entry.rect, width, height);
  }
  for (const entry of calls.rounded) {
    expectRectWithin(entry.rect, width, height);
  }
  for (const line of calls.line) {
    for (const [x, y] of [
      [line.x1, line.y1],
      [line.x2, line.y2],
    ] as const) {
      expect(x).toBeGreaterThanOrEqual(-0.001);
      expect(x).toBeLessThanOrEqual(width + 0.001);
      expect(y).toBeGreaterThanOrEqual(-0.001);
      expect(y).toBeLessThanOrEqual(height + 0.001);
    }
  }
  for (const text of calls.text) {
    expect(text.x).toBeGreaterThanOrEqual(-0.001);
    expect(text.x).toBeLessThanOrEqual(width + 0.001);
    expect(text.y).toBeGreaterThanOrEqual(-0.001);
    expect(text.y).toBeLessThanOrEqual(height + 0.001);
  }
}

function boardRects(calls: RecordingCalls): RecordedRounded[] {
  return calls.rounded.filter((entry) => entry.style.fill === BOARD);
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('TetrisDuelScene drawing', () => {
  it('paints two side-by-side 10x20 boards, labels, stats, previews and distinct garbage', () => {
    const p1Board = emptyBoard();
    p1Board[19]![0] = GARBAGE_CELL;
    p1Board[18]![1] = 'J';
    const p2Board = emptyBoard();
    p2Board[19]![9] = GARBAGE_CELL;
    p2Board[17]![2] = 'L';

    const duel = new TetrisDuel({
      seed: 1,
      initialBoard: { player1: p1Board as DuelBoard, player2: p2Board as DuelBoard },
      initialPiece: {
        player1: { type: 'I', x: 0, y: 0 },
        player2: { type: 'O', x: 0, y: 0 },
      },
      nextQueue: { player1: ['T'], player2: ['S'] },
    });
    const { calls, api } = createRecordingRuntime(400, 300);
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);

    expect(calls.clear).toEqual([CANVAS]);

    const boards = boardRects(calls);
    expect(boards).toHaveLength(2);
    const left = boards[0];
    const right = boards[1];
    expect(left).toBeDefined();
    expect(right).toBeDefined();
    if (!left || !right) {
      return;
    }
    // 10x20 ratio and side-by-side columns, not overlapping.
    expect(left.rect.height / left.rect.width).toBeCloseTo(2, 5);
    expect(right.rect.height / right.rect.width).toBeCloseTo(2, 5);
    expect(right.rect.y).toBeCloseTo(left.rect.y, 5);
    expect(right.rect.x).toBeGreaterThanOrEqual(left.rect.x + left.rect.width);
    expect(left.rect.x + left.rect.width).toBeLessThanOrEqual(400);
    expectDrawingWithin(calls, 400, 300);

    // Both player labels are actual text, not just colour.
    const texts = calls.text.map((entry) => entry.text);
    expect(texts.filter((text) => text === DUEL_PLAYER_LABELS.player1)).toHaveLength(1);
    expect(texts.filter((text) => text === DUEL_PLAYER_LABELS.player2)).toHaveLength(1);
    // One label plus score, lines and level per player.
    expect(calls.text).toHaveLength(8);

    // Board border accents distinguish each side.
    expect(calls.rounded.some((entry) => entry.style.stroke === ACCENT_P1)).toBe(true);
    expect(calls.rounded.some((entry) => entry.style.stroke === ACCENT_P2)).toBe(true);

    // Both next previews get their own themed box.
    expect(calls.rounded.filter((entry) => entry.style.fill === PREVIEW)).toHaveLength(2);

    const roundedFills = calls.rounded.map((entry) => entry.style.fill);
    // Active pieces I/O, locked cells J/L and previews T/S all use the shared
    // tetromino palette with their layer's alpha.
    expect(roundedFills).toContain(PIECE_COLORS.I);
    expect(roundedFills).toContain(PIECE_COLORS.O);
    expect(roundedFills).toContain(cssColor(0x60a5fa, 0.94));
    expect(roundedFills).toContain(cssColor(0xfb923c, 0.94));
    expect(roundedFills).toContain(cssColor(0xc084fc, 0.95));
    expect(roundedFills).toContain(cssColor(0x4ade80, 0.95));

    // Garbage differs from every tetromino colour and carries a hatch texture.
    expect(roundedFills).toContain(GARBAGE);
    expect(Object.values(PIECE_COLORS)).not.toContain(GARBAGE);
    expect(GARBAGE).not.toBe(PIECE_COLORS.J);
    expect(GARBAGE).not.toBe(PIECE_COLORS.L);
    expect(
      calls.line.filter((line) => line.style.stroke === GARBAGE_PATTERN),
    ).toHaveLength(4);

    expect(spies.onStep).not.toHaveBeenCalled();
  });

  it('draws each player score, lines and level values from the live snapshot', () => {
    const p1Board = emptyBoard();
    for (let x = 0; x < 6; x += 1) {
      p1Board[19]![x] = 'T';
    }
    const duel = new TetrisDuel({
      seed: 2,
      linesPerLevel: 1,
      initialBoard: { player1: p1Board as DuelBoard },
      initialPiece: {
        player1: { type: 'I', rotation: 0, x: 6, y: 18 },
      },
    });
    const { calls, api } = createRecordingRuntime();
    const scene = new TetrisDuelScene(duel, createCallbacks().callbacks);
    scene.attach(api);
    scene.start();
    scene.keyDown(keydown('Space'));
    scene.update(0, 16);

    const state = duel.snapshot();
    expect(state.player1.score).toBe(100);
    expect(state.player1.lines).toBe(1);
    expect(state.player1.level).toBe(2);
    expect(state.player2.score).toBe(0);
    expect(state.player2.lines).toBe(0);
    expect(state.player2.level).toBe(1);

    const texts = calls.text.map((entry) => entry.text);
    expect(texts).toEqual(
      expect.arrayContaining([
        DUEL_PLAYER_LABELS.player1,
        DUEL_PLAYER_LABELS.player2,
        '100',
        '1',
        '2',
        '0',
      ]),
    );
  });

  it('reflows on resize and never draws horizontally outside the container', () => {
    const duel = new TetrisDuel({
      seed: 3,
      initialBoard: {
        player1: (() => {
          const board = emptyBoard();
          board[19]![0] = GARBAGE_CELL;
          return board as DuelBoard;
        })(),
      },
    });
    const { calls, api } = createRecordingRuntime(300, 200);
    const scene = new TetrisDuelScene(duel, createCallbacks().callbacks);
    scene.attach(api);

    for (const [width, height] of [
      [320, 640],
      [1440, 1000],
      [400, 300],
      [220, 220],
    ] as const) {
      calls.clear.length = 0;
      calls.rect.length = 0;
      calls.rounded.length = 0;
      calls.line.length = 0;
      calls.text.length = 0;

      scene.resize({ width, height });
      const boards = boardRects(calls);
      expect(boards, `${width}x${height}`).toHaveLength(2);
      const left = boards[0];
      const right = boards[1];
      if (!left || !right) {
        continue;
      }
      expect(right.rect.y).toBeCloseTo(left.rect.y, 5);
      expect(right.rect.width).toBeCloseTo(left.rect.width, 5);
      expect(left.rect.height / left.rect.width).toBeCloseTo(2, 5);
      expect(left.rect.x + left.rect.width).toBeLessThanOrEqual(right.rect.x);
      expectDrawingWithin(calls, width, height);
    }
  });
});

describe('TetrisDuelScene input routing', () => {
  it('routes both players move, rotate, soft drop press/release and hard drop', () => {
    const duel = new TetrisDuel({
      seed: 7,
      initialPiece: {
        player1: { type: 'O', x: 3, y: 0 },
        player2: { type: 'O', x: 3, y: 0 },
      },
    });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);

    const start = duel.snapshot();
    const startP1 = start.player1.active?.x ?? 0;
    const startP2 = start.player2.active?.x ?? 0;

    const left = keydown('ArrowLeft');
    scene.keyDown(left);
    expect(left.defaultPrevented).toBe(true);
    expect(duel.snapshot().player1.active?.x).toBe(startP1 - 1);
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'move',
      player: 'player1',
      direction: 'left',
    });

    scene.keyDown(keydown('ArrowRight'));
    expect(duel.snapshot().player1.active?.x).toBe(startP1);
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'move',
      player: 'player1',
      direction: 'right',
    });

    scene.keyDown(keydown('KeyA'));
    expect(duel.snapshot().player2.active?.x).toBe(startP2 - 1);
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'move',
      player: 'player2',
      direction: 'left',
    });

    scene.keyDown(keydown('KeyD'));
    expect(duel.snapshot().player2.active?.x).toBe(startP2);
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'move',
      player: 'player2',
      direction: 'right',
    });

    scene.keyDown(keydown('ArrowUp'));
    expect(duel.snapshot().player1.active?.rotation).toBe(1);
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'rotate',
      player: 'player1',
    });

    scene.keyDown(keydown('KeyW'));
    expect(duel.snapshot().player2.active?.rotation).toBe(1);
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'rotate',
      player: 'player2',
    });

    scene.keyDown(keydown('ArrowDown'));
    expect(duel.snapshot().player1.softDropHeld).toBe(true);
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'soft-drop',
      player: 'player1',
      phase: 'press',
    });
    scene.keyUp(keyup('ArrowDown'));
    expect(duel.snapshot().player1.softDropHeld).toBe(false);
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'soft-drop',
      player: 'player1',
      phase: 'release',
    });

    scene.keyDown(keydown('KeyS'));
    expect(duel.snapshot().player2.softDropHeld).toBe(true);
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'soft-drop',
      player: 'player2',
      phase: 'press',
    });
    scene.keyUp(keyup('KeyS'));
    expect(duel.snapshot().player2.softDropHeld).toBe(false);
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'soft-drop',
      player: 'player2',
      phase: 'release',
    });

    const p1BeforeDrop = duel.snapshot().player1;
    scene.keyDown(keydown('Space'));
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'hard-drop',
      player: 'player1',
    });
    expect(duel.snapshot().player1).not.toEqual(p1BeforeDrop);

    const p2BeforeDrop = duel.snapshot().player2;
    scene.keyDown(keydown('Enter'));
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'hard-drop',
      player: 'player2',
    });
    expect(duel.snapshot().player2).not.toEqual(p2BeforeDrop);
  });

  it('applies gamepad actions per seat with independent soft-drop sources', () => {
    const duel = new TetrisDuel({
      seed: 70,
      initialPiece: {
        player1: { type: 'O', x: 3, y: 0 },
        player2: { type: 'O', x: 3, y: 0 },
      },
    });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);

    const opening = duel.snapshot();
    scene.gamepadAction({ type: 'move', player: 'player1', direction: 'left' });
    scene.gamepadAction({ type: 'move', player: 'player2', direction: 'right' });
    let state = duel.snapshot();
    expect(state.player1.active?.x).toBe((opening.player1.active?.x ?? 0) - 1);
    expect(state.player2.active?.x).toBe((opening.player2.active?.x ?? 0) + 1);
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'move',
      player: 'player2',
      direction: 'right',
    });

    scene.gamepadAction({ type: 'rotate', player: 'player1' });
    scene.gamepadAction({ type: 'hard-drop', player: 'player2' });
    state = duel.snapshot();
    expect(state.player1.active?.rotation).toBe(1);
    expect(state.player2.board.flat().some((cell) => cell !== null)).toBe(true);

    // Keyboard and gamepad holds are independent for the same seat.
    scene.keyDown(keydown('ArrowDown'));
    scene.gamepadAction({
      type: 'soft-drop',
      player: 'player1',
      phase: 'press',
    });
    expect(duel.snapshot().player1.softDropHeld).toBe(true);
    scene.keyUp(keyup('ArrowDown'));
    expect(duel.snapshot().player1.softDropHeld).toBe(true);
    scene.gamepadAction({
      type: 'soft-drop',
      player: 'player1',
      phase: 'release',
    });
    expect(duel.snapshot().player1.softDropHeld).toBe(false);
    expect(duel.snapshot().player2.softDropHeld).toBe(false);

    // A destroyed scene ignores later gamepad actions.
    scene.gamepadAction({
      type: 'soft-drop',
      player: 'player1',
      phase: 'press',
    });
    scene.destroy();
    scene.gamepadAction({
      type: 'soft-drop',
      player: 'player2',
      phase: 'press',
    });
    expect(duel.snapshot().player2.softDropHeld).toBe(false);
  });

  it('holds and releases gamepad soft drop through fixed ticks', () => {
    const duel = new TetrisDuel({
      seed: 71,
      initialPiece: {
        player1: { type: 'O', x: 3, y: 0 },
        player2: { type: 'O', x: 3, y: 0 },
      },
    });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);

    scene.gamepadAction({
      type: 'soft-drop',
      player: 'player1',
      phase: 'press',
    });
    scene.gamepadAction({
      type: 'soft-drop',
      player: 'player2',
      phase: 'press',
    });
    scene.requestFixedTicks(3);
    scene.update(0, 16);
    let state = duel.snapshot();
    expect(state.player1.active?.y).toBe(1);
    expect(state.player2.active?.y).toBe(1);

    scene.gamepadAction({
      type: 'soft-drop',
      player: 'player1',
      phase: 'release',
    });
    scene.requestFixedTicks(3);
    scene.update(0, 16);
    state = duel.snapshot();
    expect(state.player1.active?.y).toBe(1);
    expect(state.player2.active?.y).toBe(2);
  });

  it('pauses, resumes, restarts and ignores repeated one-shot presses', () => {
    const duel = new TetrisDuel({ seed: 8 });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);

    scene.keyDown(keydown('KeyP'));
    expect(duel.snapshot().status).toBe('paused');
    expect(scene.paused).toBe(true);
    expect(spies.onAction).toHaveBeenLastCalledWith({ type: 'pause-toggle' });

    const actionCount = spies.onAction.mock.calls.length;
    scene.keyDown(keydown('KeyP', { repeat: true }));
    expect(duel.snapshot().status).toBe('paused');
    expect(spies.onAction).toHaveBeenCalledTimes(actionCount);

    scene.keyDown(keydown('Escape'));
    expect(duel.snapshot().status).toBe('running');
    expect(scene.paused).toBe(false);
    expect(spies.onAction).toHaveBeenLastCalledWith({ type: 'pause-toggle' });

    scene.keyDown(keydown('ArrowLeft'));
    scene.keyDown(keydown('Space'));
    scene.update(0, 16);
    expect(duel.snapshot().player1).not.toEqual(
      new TetrisDuel({ seed: 8 }).snapshot().player1,
    );

    scene.keyDown(keydown('KeyR'));
    expect(duel.snapshot().status).toBe('ready');
    expect(duel.snapshot().player1.score).toBe(0);
    expect(duel.snapshot().player1.lines).toBe(0);
    expect(duel.snapshot().player1.board).toEqual(
      new TetrisDuel({ seed: 8 }).snapshot().player1.board,
    );
    expect(spies.onAction).toHaveBeenLastCalledWith({ type: 'restart' });
  });

  it('ignores game keys on interactive focus while keeping native activation', () => {
    const duel = new TetrisDuel({
      seed: 9,
      initialPiece: { player1: { type: 'O', x: 4, y: 0 } },
    });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);

    const input = document.createElement('input');
    const before = duel.snapshot();
    for (const code of [
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'ArrowDown',
      'Space',
      'KeyA',
      'KeyS',
      'Enter',
      'KeyP',
      'KeyR',
    ]) {
      const event = keydown(code, {}, input);
      scene.keyDown(event);
      expect(event.defaultPrevented, code).toBe(false);
    }
    expect(spies.onAction).not.toHaveBeenCalled();
    expect(duel.snapshot()).toEqual(before);

    const button = document.createElement('button');
    const span = document.createElement('span');
    button.appendChild(span);

    const space = keydown('Space', {}, button);
    scene.keyDown(space);
    expect(space.defaultPrevented).toBe(false);
    const enter = keydown('Enter', {}, span);
    scene.keyDown(enter);
    expect(enter.defaultPrevented).toBe(false);
    expect(spies.onAction).not.toHaveBeenCalled();
    expect(duel.snapshot()).toEqual(before);

    // Other bound keys still reach the duel while a button owns focus.
    const arrow = keydown('ArrowLeft', {}, button);
    scene.keyDown(arrow);
    expect(arrow.defaultPrevented).toBe(true);
    expect(duel.snapshot().player1.active?.x).toBe(
      (before.player1.active?.x ?? 0) - 1,
    );
    expect(spies.onAction).toHaveBeenLastCalledWith({
      type: 'move',
      player: 'player1',
      direction: 'left',
    });

    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const editableBefore = duel.snapshot();
    const typed = keydown('ArrowRight', {}, editable);
    scene.keyDown(typed);
    expect(typed.defaultPrevented).toBe(false);
    expect(duel.snapshot()).toEqual(editableBefore);
  });

  it('ignores modifier shortcuts, unmapped keys and duplicate event objects', () => {
    const duel = new TetrisDuel({ seed: 10 });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);

    const before = duel.snapshot();
    for (const init of [
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
    ]) {
      const event = keydown('ArrowLeft', init);
      scene.keyDown(event);
      expect(event.defaultPrevented).toBe(false);
    }
    const unmapped = keydown('KeyQ');
    scene.keyDown(unmapped);
    expect(unmapped.defaultPrevented).toBe(false);
    expect(spies.onAction).not.toHaveBeenCalled();
    expect(duel.snapshot()).toEqual(before);

    const event = keydown('ArrowLeft');
    scene.keyDown(event);
    scene.keyDown(event);
    expect(spies.onAction).toHaveBeenCalledTimes(1);
  });

  it('reports readiness once and returns null after teardown', () => {
    const duel = new TetrisDuel({ seed: 12 });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);
    scene.notifyReady();
    scene.notifyReady();
    expect(spies.onReady).toHaveBeenCalledTimes(1);
    expect(scene.snapshot()).not.toBeNull();
    scene.destroy();
    scene.destroy();
    expect(scene.snapshot()).toBeNull();
    scene.keyDown(keydown('ArrowLeft'));
    expect(spies.onAction).not.toHaveBeenCalled();
  });
});

describe('TetrisDuelScene runtime controls', () => {
  function runningScene(seed: number) {
    const duel = new TetrisDuel({ seed });
    duel.start();
    const { calls, api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);
    return { duel, calls, api, callbacks, spies, scene };
  }

  it('pauses and resumes a running duel through setPaused', () => {
    const { duel, scene } = runningScene(41);

    scene.setPaused(true);
    expect(duel.snapshot().status).toBe('paused');
    expect(scene.paused).toBe(true);

    scene.setPaused(false);
    expect(duel.snapshot().status).toBe('running');
    expect(scene.paused).toBe(false);
  });

  it('leaves ready and finished duels untouched by setPaused', () => {
    const readyDuel = new TetrisDuel({ seed: 42 });
    const readyScene = new TetrisDuelScene(
      readyDuel,
      createCallbacks().callbacks,
    );
    readyScene.setPaused(true);
    expect(readyDuel.snapshot().status).toBe('ready');
    readyScene.setPaused(false);
    expect(readyDuel.snapshot().status).toBe('ready');

    const overDuel = new TetrisDuel({
      seed: 43,
      initialBoard: {
        player1: fullBoard() as DuelBoard,
        player2: emptyBoard() as DuelBoard,
      },
    });
    expect(overDuel.snapshot().status).toBe('over');
    const overScene = new TetrisDuelScene(
      overDuel,
      createCallbacks().callbacks,
    );
    overScene.setPaused(true);
    expect(overDuel.snapshot().status).toBe('over');
    overScene.setPaused(false);
    expect(overDuel.snapshot().status).toBe('over');
  });

  it('ignores setPaused after destroy', () => {
    const { duel, scene } = runningScene(44);
    scene.destroy();

    expect(() => scene.setPaused(true)).not.toThrow();
    expect(duel.snapshot().status).toBe('running');
    expect(scene.paused).toBe(false);
    expect(() => scene.setPaused(false)).not.toThrow();
    expect(duel.snapshot().status).toBe('running');
  });

  it('clears pending fixed ticks when resetRunState is called', () => {
    const { duel, spies, scene } = runningScene(45);
    const before = duel.snapshot();
    scene.requestFixedTicks(3);

    scene.resetRunState();
    scene.update(0, 16);

    expect(spies.onFixedTicks).not.toHaveBeenCalled();
    expect(spies.onStep).not.toHaveBeenCalled();
    expect(duel.snapshot()).toEqual(before);
  });

  it('unfreezes a fixed capture and resumes normal updates after resetRunState', () => {
    const { calls, duel, spies, scene } = runningScene(46);
    scene.requestFixedTicks(2);
    scene.update(0, 16);
    expect(spies.onFixedTicks).toHaveBeenCalledWith(2);
    expect(spies.onStep).toHaveBeenCalledTimes(2);

    const frozen = duel.snapshot();
    calls.clear.length = 0;
    scene.resetRunState();
    scene.update(0, DEFAULT_DUEL_TICK_MS);

    expect(spies.onStep).toHaveBeenCalledTimes(3);
    expect(duel.snapshot()).not.toEqual(frozen);
    expect(calls.clear.length).toBeGreaterThan(0);
  });

  it('clears accumulated frame time when resetRunState is called', () => {
    const { spies, scene } = runningScene(47);
    scene.update(0, 10);
    expect(spies.onStep).not.toHaveBeenCalled();

    scene.resetRunState();
    scene.update(0, 10);
    expect(spies.onStep).not.toHaveBeenCalled();
  });

  it('releases both players soft drop on window blur and removes the listener on destroy', () => {
    const duel = new TetrisDuel({ seed: 48 });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    scene.attach(api);

    const blurCall = addSpy.mock.calls.find(([type]) => type === 'blur');
    expect(blurCall).toBeDefined();
    const handler = blurCall?.[1];
    expect(typeof handler).toBe('function');

    scene.keyDown(keydown('ArrowDown'));
    scene.keyDown(keydown('KeyS'));
    expect(duel.snapshot().player1.softDropHeld).toBe(true);
    expect(duel.snapshot().player2.softDropHeld).toBe(true);
    const actionCount = spies.onAction.mock.calls.length;

    window.dispatchEvent(new Event('blur'));
    expect(duel.snapshot().player1.softDropHeld).toBe(false);
    expect(duel.snapshot().player2.softDropHeld).toBe(false);
    expect(spies.onAction).toHaveBeenCalledTimes(actionCount);

    scene.keyDown(keydown('ArrowDown'));
    expect(duel.snapshot().player1.softDropHeld).toBe(true);
    scene.destroy();
    expect(removeSpy).toHaveBeenCalledWith('blur', handler);
    window.dispatchEvent(new Event('blur'));
    expect(duel.snapshot().player1.softDropHeld).toBe(true);
  });
});

describe('TetrisDuelScene repeat guards', () => {
  function repeatScene(seed: number, options: TetrisDuelOptions = {}) {
    const duel = new TetrisDuel({ seed, ...options });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);
    return { duel, spies, scene };
  }

  it('ignores repeated rotate presses', () => {
    const { duel, spies, scene } = repeatScene(61, {
      initialPiece: { player1: { type: 'T', x: 4, y: 5 } },
    });
    const before = duel.snapshot();

    scene.keyDown(keydown('ArrowUp', { repeat: true }));

    expect(duel.snapshot()).toEqual(before);
    expect(spies.onAction).not.toHaveBeenCalled();
  });

  it('ignores repeated soft drop presses', () => {
    const { duel, spies, scene } = repeatScene(62);
    const before = duel.snapshot();

    scene.keyDown(keydown('ArrowDown', { repeat: true }));
    scene.keyDown(keydown('KeyS', { repeat: true }));

    expect(duel.snapshot()).toEqual(before);
    expect(duel.snapshot().player1.softDropHeld).toBe(false);
    expect(duel.snapshot().player2.softDropHeld).toBe(false);
    expect(spies.onAction).not.toHaveBeenCalled();
  });

  it('ignores repeated hard drop presses', () => {
    const { duel, spies, scene } = repeatScene(63);
    const before = duel.snapshot();

    scene.keyDown(keydown('Space', { repeat: true }));
    scene.keyDown(keydown('Enter', { repeat: true }));

    expect(duel.snapshot()).toEqual(before);
    expect(spies.onAction).not.toHaveBeenCalled();
  });

  it('ignores repeated restart presses', () => {
    const { duel, spies, scene } = repeatScene(64);
    scene.keyDown(keydown('Space'));
    const before = duel.snapshot();
    const actionCount = spies.onAction.mock.calls.length;

    scene.keyDown(keydown('KeyR', { repeat: true }));

    expect(duel.snapshot()).toEqual(before);
    expect(spies.onAction).toHaveBeenCalledTimes(actionCount);
  });
});

describe('TetrisDuelScene frame stepping', () => {
  function frameScene(seed: number) {
    const duel = new TetrisDuel({ seed });
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);
    return { duel, spies, scene };
  }

  it('caps a single frame at eight ticks and clamps delta to 250ms', () => {
    const big = frameScene(71);
    big.scene.update(0, 1000);
    expect(big.spies.onStep).toHaveBeenCalledTimes(8);
    expect(big.duel.snapshot().status).toBe('running');

    const clamped = frameScene(71);
    clamped.scene.update(0, 250);
    expect(clamped.spies.onStep).toHaveBeenCalledTimes(8);
    expect(big.duel.snapshot()).toEqual(clamped.duel.snapshot());

    // Both frames must leave the same sub-tick remainder for the next frame.
    big.scene.update(0, 0);
    clamped.scene.update(0, 0);
    expect(big.spies.onStep.mock.calls.length).toBe(
      clamped.spies.onStep.mock.calls.length,
    );
    expect(big.duel.snapshot()).toEqual(clamped.duel.snapshot());
  });

  it('ignores negative and non-finite frame deltas without poisoning later frames', () => {
    const { duel, spies, scene } = frameScene(72);
    const before = duel.snapshot();

    scene.update(0, -1000);
    scene.update(0, Number.NaN);
    scene.update(0, Number.POSITIVE_INFINITY);
    expect(duel.snapshot()).toEqual(before);
    expect(spies.onStep).not.toHaveBeenCalled();

    scene.update(0, DEFAULT_DUEL_TICK_MS);
    expect(spies.onStep).toHaveBeenCalledTimes(1);
  });

  it('keeps sub-tick remainder across frames without double stepping', () => {
    const { spies, scene } = frameScene(73);

    scene.update(0, DEFAULT_DUEL_TICK_MS * 0.6);
    expect(spies.onStep).not.toHaveBeenCalled();

    scene.update(0, DEFAULT_DUEL_TICK_MS * 0.6);
    expect(spies.onStep).toHaveBeenCalledTimes(1);

    scene.update(0, 0);
    expect(spies.onStep).toHaveBeenCalledTimes(1);
  });
});

describe('TetrisDuelScene state overlays', () => {
  it('draws a pause scrim and glyph only while paused', () => {
    const duel = new TetrisDuel({ seed: 13 });
    duel.start();
    const { calls, api } = createRecordingRuntime();
    const { callbacks } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);
    scene.update(0, 16);
    expect(calls.rect.filter((entry) => entry.style.fill === PAUSE_SCRIM)).toHaveLength(0);

    scene.keyDown(keydown('KeyP'));
    scene.update(0, 16);
    expect(calls.rect.filter((entry) => entry.style.fill === PAUSE_SCRIM)).toHaveLength(2);
    expect(
      calls.rounded.filter((entry) => entry.style.fill === OVERLAY_MARK),
    ).toHaveLength(2);

    calls.rect.length = 0;
    calls.rounded.length = 0;
    scene.keyDown(keydown('KeyP'));
    scene.update(0, 16);
    expect(calls.rect.filter((entry) => entry.style.fill === PAUSE_SCRIM)).toHaveLength(0);
    expect(
      calls.rounded.filter((entry) => entry.style.fill === OVERLAY_MARK),
    ).toHaveLength(0);
  });

  it('shows the result label from the copy table for every gameover outcome', () => {
    const cases: readonly {
      readonly winner: 'player1' | 'player2' | 'draw';
      readonly player1: DuelBoard;
      readonly player2: DuelBoard;
    }[] = [
      {
        winner: 'player1',
        player1: emptyBoard() as DuelBoard,
        player2: fullBoard() as DuelBoard,
      },
      {
        winner: 'player2',
        player1: fullBoard() as DuelBoard,
        player2: emptyBoard() as DuelBoard,
      },
      {
        winner: 'draw',
        player1: fullBoard() as DuelBoard,
        player2: fullBoard() as DuelBoard,
      },
    ];

    for (const item of cases) {
      const duel = new TetrisDuel({
        seed: 14,
        initialBoard: { player1: item.player1, player2: item.player2 },
      });
      expect(duel.snapshot().status).toBe('over');
      expect(duel.snapshot().winner).toBe(item.winner);

      const { calls, api } = createRecordingRuntime();
      const scene = new TetrisDuelScene(duel, createCallbacks().callbacks);
      scene.attach(api);

      expect(
        calls.rect.filter((entry) => entry.style.fill === OVER_SCRIM),
      ).toHaveLength(2);
      const texts = calls.text.map((entry) => entry.text);
      expect(texts).toContain(DUEL_RESULT_LABELS[item.winner]);
    }
  });
});

describe('TetrisDuelScene fixed ticks and snapshots', () => {
  const deterministicOptions = {
    seed: 21,
    initialPiece: {
      player1: { type: 'T' as TetrominoType },
      player2: { type: 'L' as TetrominoType },
    },
    nextQueue: {
      player1: ['I', 'O'] as readonly TetrominoType[],
      player2: ['S', 'Z'] as readonly TetrominoType[],
    },
  };

  function deterministicScene() {
    const duel = new TetrisDuel(deterministicOptions);
    duel.start();
    const { calls, api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);
    return { duel, calls, api, callbacks, spies, scene };
  }

  it('produces identical fixed-tick state regardless of injected frame timing', () => {
    const first = deterministicScene();
    const second = deterministicScene();

    first.scene.requestFixedTicks(5);
    second.scene.requestFixedTicks(5);
    first.scene.update(1000, 16);
    second.scene.update(5000, 250);

    expect(first.scene.snapshot()).toEqual(second.scene.snapshot());
    expect(first.spies.onFixedTicks).toHaveBeenCalledWith(5);
    expect(first.spies.onStep).toHaveBeenCalledTimes(5);
    expect(first.spies.onFixedTicks).toHaveBeenCalledTimes(1);

    // After a fixed capture the run is frozen until an explicit restart.
    const frozen = first.scene.snapshot();
    first.scene.update(6000, 1000);
    expect(first.scene.snapshot()).toEqual(frozen);

    first.scene.keyDown(keydown('KeyR'));
    expect(first.scene.snapshot()?.status).toBe('ready');

    // Restart must also unfreeze the scene so the next round resumes stepping.
    first.spies.onStep.mockClear();
    first.scene.start();
    const restarted = first.scene.snapshot();
    first.scene.update(0, DEFAULT_DUEL_TICK_MS);
    expect(first.spies.onStep).toHaveBeenCalledTimes(1);
    expect(first.scene.snapshot()).not.toEqual(restarted);
  });

  it('cancels pending fixed ticks when restarting', () => {
    const { duel, spies, scene } = deterministicScene();

    scene.requestFixedTicks(3);
    scene.keyDown(keydown('KeyR'));
    const reset = duel.snapshot();
    scene.update(0, 16);

    expect(spies.onFixedTicks).not.toHaveBeenCalled();
    expect(spies.onStep).not.toHaveBeenCalled();
    expect(duel.snapshot()).toEqual(reset);
  });

  it('clears accumulated frame time when restarting', () => {
    const { spies, scene } = deterministicScene();
    scene.update(0, 10);
    expect(spies.onStep).not.toHaveBeenCalled();

    scene.keyDown(keydown('KeyR'));
    scene.start();
    scene.update(0, 10);
    expect(spies.onStep).not.toHaveBeenCalled();
  });

  it('advances fixed ticks through injected update deltas deterministically', () => {
    const fixed = deterministicScene();
    fixed.scene.requestFixedTicks(3);
    fixed.scene.update(0, 16);

    const injected = deterministicScene();
    injected.scene.update(0, DEFAULT_DUEL_TICK_MS * 3 + 1);

    expect(fixed.scene.snapshot()).toEqual(injected.scene.snapshot());
    expect(fixed.spies.onStep).toHaveBeenCalledTimes(3);
    expect(injected.spies.onStep).toHaveBeenCalledTimes(3);
  });

  it('stops fixed ticks once the round is not running', () => {
    const ready = deterministicScene();
    ready.duel.reset();
    ready.scene.requestFixedTicks(4);
    ready.scene.update(0, 16);
    expect(ready.spies.onStep).not.toHaveBeenCalled();
    expect(ready.spies.onFixedTicks).toHaveBeenCalledWith(4);
    expect(ready.scene.snapshot()?.status).toBe('ready');

    const paused = deterministicScene();
    paused.duel.pause();
    paused.scene.requestFixedTicks(4);
    paused.scene.update(0, 16);
    expect(paused.spies.onStep).not.toHaveBeenCalled();
    expect(paused.scene.snapshot()?.status).toBe('paused');
  });

  it('returns a deeply frozen snapshot whose read does not change live state', () => {
    const duel = new TetrisDuel(deterministicOptions);
    duel.start();
    const { api } = createRecordingRuntime();
    const { callbacks, spies } = createCallbacks();
    const scene = new TetrisDuelScene(duel, callbacks);
    scene.attach(api);
    scene.update(0, DEFAULT_DUEL_TICK_MS);
    scene.keyDown(keydown('ArrowLeft'));

    const before = duel.snapshot();
    const snapshot = scene.snapshot();
    expect(snapshot).not.toBeNull();
    if (!snapshot) {
      return;
    }
    expect(snapshot).toEqual(before);
    expect(snapshot).not.toBe(scene.snapshot());

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.player1)).toBe(true);
    expect(Object.isFrozen(snapshot.player2)).toBe(true);
    expect(Object.isFrozen(snapshot.player1.board)).toBe(true);
    expect(Object.isFrozen(snapshot.player1.board[0])).toBe(true);
    const active = snapshot.player1.active;
    expect(active).not.toBeNull();
    if (active) {
      expect(Object.isFrozen(active)).toBe(true);
      expect(Object.isFrozen(active.cells)).toBe(true);
      expect(Object.isFrozen(active.cells[0])).toBe(true);
    }

    expect(Reflect.set(snapshot.player1, 'score', 999)).toBe(false);
    expect(
      Reflect.set(snapshot.player1.board[0] as unknown as object, '0', 'I'),
    ).toBe(false);
    expect(Reflect.set(snapshot, 'winner', 'player2')).toBe(false);

    const after = duel.snapshot();
    expect(after).toEqual(before);
    expect(spies.onStep).toHaveBeenCalledTimes(1);

    // Reading snapshots between ticks cannot perturb later tick determinism.
    const reader = deterministicScene();
    const twin = deterministicScene();
    reader.scene.requestFixedTicks(4);
    reader.scene.snapshot();
    reader.scene.update(0, 16);
    twin.scene.requestFixedTicks(4);
    twin.scene.update(0, 16);
    expect(reader.scene.snapshot()).toEqual(twin.scene.snapshot());
  });
});

describe('TetrisDuelScene isolation', () => {
  it('does not import storage, the tetris view or network APIs', () => {
    const specifiers = [
      ...SOURCE.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g),
      ...SOURCE.matchAll(/\bimport\s+['"]([^'"]+)['"]/g),
    ]
      .map((match) => match[1] ?? '')
      .filter((specifier) => specifier.length > 0);
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(specifier).not.toMatch(/storage/);
      expect(specifier).not.toMatch(/tetris-view/);
      expect(specifier).not.toMatch(
        /^(?:node:)?(?:http|https|net|tls|dgram|fetch|ws)(?:\/|$)/,
      );
    }
    expect(SOURCE).not.toMatch(/\bimport\s*\(/);
    expect(SOURCE).not.toMatch(
      /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts)\b/,
    );
    expect(SOURCE).not.toMatch(
      /\b(?:localStorage|sessionStorage|indexedDB|document\.cookie)\b/,
    );
    expect(SOURCE).not.toMatch(/window\.__playground|globalThis\.__playground/);
    expect(SOURCE).not.toMatch(
      /\b(?:Date\.now|performance\.now|new Date|setTimeout|setInterval|requestAnimationFrame)\b/,
    );
    expect(SOURCE).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it('never reads or writes storage and never issues a network request', () => {
    const storageSpies = (['getItem', 'setItem', 'removeItem', 'clear', 'key'] as const).map(
      (method) => vi.spyOn(Storage.prototype, method),
    );
    const fetchSpy =
      typeof globalThis.fetch === 'function'
        ? vi.spyOn(globalThis, 'fetch')
        : null;
    const openSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const sendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send');

    const duel = new TetrisDuel({ seed: 31 });
    duel.start();
    const { api } = createRecordingRuntime();
    const scene = new TetrisDuelScene(duel, createCallbacks().callbacks);
    scene.attach(api);
    scene.notifyReady();
    scene.update(0, 16);
    scene.keyDown(keydown('ArrowLeft'));
    scene.keyDown(keydown('ArrowDown'));
    scene.keyUp(keyup('ArrowDown'));
    scene.keyDown(keydown('Space'));
    scene.keyDown(keydown('KeyP'));
    scene.keyDown(keydown('Escape'));
    scene.keyDown(keydown('KeyR'));
    scene.start();
    scene.requestFixedTicks(2);
    scene.update(1000, 16);
    scene.resize({ width: 320, height: 640 });
    scene.snapshot();
    scene.destroy();

    for (const spy of storageSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
    if (fetchSpy) {
      expect(fetchSpy).not.toHaveBeenCalled();
    }
    expect(openSpy).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
  });
});
