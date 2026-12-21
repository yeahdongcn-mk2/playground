import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import './debug';
import { SnakeDuel, type SnakeDuelSnapshot } from './duel';
import type { SnakeSnapshot } from './engine';
import {
  DUEL_ACTION_LABELS,
  DUEL_CLASS_NAMES,
  DUEL_ENTRY_LABEL,
  DUEL_KEY_BINDINGS,
  DUEL_PLAYER_LABELS,
  DUEL_RESULT_LABELS,
  DUEL_TEST_IDS,
  duelResultLabel,
  resolveDuelKeyAction,
  type DuelKeyAction,
  type DuelResult,
  type DuelSnapshotReader,
  type SnakeDuelSceneCallbacks,
  type SnakeDuelSnapshotSource,
} from './duel-view-contract';

const DEBUG_SOURCE = readFileSync(new URL('./debug.ts', import.meta.url), 'utf8');

const EXPECTED_TURN_BINDINGS: readonly (readonly [
  string,
  'player1' | 'player2',
  'up' | 'down' | 'left' | 'right',
])[] = [
  ['ArrowUp', 'player1', 'up'],
  ['ArrowDown', 'player1', 'down'],
  ['ArrowLeft', 'player1', 'left'],
  ['ArrowRight', 'player1', 'right'],
  ['KeyW', 'player2', 'up'],
  ['KeyA', 'player2', 'left'],
  ['KeyS', 'player2', 'down'],
  ['KeyD', 'player2', 'right'],
];

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

function assertTypeContract(): void {
  // `getState()` keeps its exact signature and `SnakeSnapshot` return type.
  const getStateExact: Equal<
    ReturnType<NonNullable<Window['__playground']>['getState']>,
    SnakeSnapshot
  > = true;
  void getStateExact;

  // `getDuelState()` is optional, read-only and returns `SnakeDuelSnapshot | null`.
  const getDuelStateExact: Equal<
    NonNullable<NonNullable<Window['__playground']>['getDuelState']> extends () => infer R
      ? R
      : never,
    SnakeDuelSnapshot | null
  > = true;
  void getDuelStateExact;

  // The single-player seam still type-checks without `getDuelState`.
  const singlePlayerApi: NonNullable<Window['__playground']> = {
    gameId: 'snake',
    getState: () => null as unknown as SnakeSnapshot,
  };
  void singlePlayerApi;

  const api = null as unknown as NonNullable<Window['__playground']>;
  const duelState: SnakeDuelSnapshot | null = api.getDuelState?.() ?? null;
  void duelState;
  // @ts-expect-error getDuelState is optional and read-only
  api.getDuelState = () => null;
  // @ts-expect-error getState still takes no arguments
  api.getState('extra');
  // @ts-expect-error getDuelState takes no arguments
  api.getDuelState?.('extra');

  // The duel snapshot itself is read-only.
  const snapshot = null as unknown as SnakeDuelSnapshot;
  // @ts-expect-error snapshot fields are readonly
  snapshot.status = 'over';
  // @ts-expect-error snapshot player fields are readonly
  snapshot.player1 = snapshot.player2;
  // @ts-expect-error snapshot snake segments are readonly
  snapshot.player1.snake.push({ x: 0, y: 0 });
}

function assertSceneBridgeTypes(): void {
  const source: SnakeDuelSnapshotSource = {
    snapshot: () => new SnakeDuel({ seed: 1 }).snapshot(),
  };
  const reader: DuelSnapshotReader = () => source.snapshot();
  void reader;

  const callbacks: SnakeDuelSceneCallbacks = {
    onStep: (result) => {
      void result;
    },
    onDirection: (player, direction) => {
      void player;
      void direction;
    },
    onPauseToggle: () => undefined,
    onRestart: () => undefined,
  };
  const withOptional: SnakeDuelSceneCallbacks = {
    ...callbacks,
    onReady: () => undefined,
    onFixedTicks: (ticks) => {
      void ticks;
    },
  };
  void withOptional;

  // @ts-expect-error a direction callback must name its player
  callbacks.onDirection('up');
  // @ts-expect-error key actions are a closed union
  const unknownAction: DuelKeyAction = { type: 'primary-action' };
  void unknownAction;

  const turn: DuelKeyAction = { type: 'turn', player: 'player1', direction: 'up' };
  if (turn.type === 'turn') {
    // @ts-expect-error turn direction is readonly
    turn.direction = 'down';
  }
}

function assertReadResults(): void {
  const result: DuelResult = 'player1';
  const label: string = DUEL_RESULT_LABELS[result];
  void label;
  // @ts-expect-error result labels only accept real outcomes
  const missing = DUEL_RESULT_LABELS.inProgress;
  void missing;
}

describe('duel keyboard mapping contract', () => {
  it('maps all four arrow keys to player 1', () => {
    for (const [code, player, direction] of EXPECTED_TURN_BINDINGS.filter(
      ([, owner]) => owner === 'player1',
    )) {
      expect(resolveDuelKeyAction(code)).toEqual({
        type: 'turn',
        player,
        direction,
      });
    }
  });

  it('maps WASD to player 2 with the matching directions', () => {
    for (const [code, player, direction] of EXPECTED_TURN_BINDINGS.filter(
      ([, owner]) => owner === 'player2',
    )) {
      expect(resolveDuelKeyAction(code)).toEqual({
        type: 'turn',
        player,
        direction,
      });
    }
  });

  it('maps P and Escape to pause/resume and R to restart', () => {
    const pause = { type: 'pause-toggle' };
    const restart = { type: 'restart' };
    expect(resolveDuelKeyAction('KeyP')).toEqual(pause);
    expect(resolveDuelKeyAction('Escape')).toEqual(pause);
    expect(resolveDuelKeyAction('KeyR')).toEqual(restart);
    expect(resolveDuelKeyAction('KeyP')).toBe(resolveDuelKeyAction('Escape'));
  });

  it('returns null for every unmapped key and prototype name', () => {
    for (const code of [
      '',
      ' ',
      'Space',
      'Enter',
      'KeyQ',
      'KeyE',
      'w',
      'a',
      's',
      'd',
      'p',
      'r',
      'arrowup',
      'Escape ',
      '__proto__',
      'constructor',
      'toString',
    ]) {
      expect(resolveDuelKeyAction(code)).toBeNull();
    }
  });

  it('lists exactly the eleven bound codes', () => {
    expect(Object.keys(DUEL_KEY_BINDINGS).sort()).toEqual([
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'Escape',
      'KeyA',
      'KeyD',
      'KeyP',
      'KeyR',
      'KeyS',
      'KeyW',
    ]);
    expect(Object.isFrozen(DUEL_KEY_BINDINGS)).toBe(true);
    for (const action of Object.values(DUEL_KEY_BINDINGS)) {
      expect(Object.isFrozen(action)).toBe(true);
    }
  });

  it('leaves a 180-degree reversal to the duel rules instead of dropping the key', () => {
    const duel = new SnakeDuel({ seed: 7 });
    duel.start();
    const player1 = resolveDuelKeyAction('ArrowLeft');
    const player2 = resolveDuelKeyAction('KeyD');
    expect(player1).toMatchObject({
      type: 'turn',
      player: 'player1',
      direction: 'left',
    });
    expect(player2).toMatchObject({
      type: 'turn',
      player: 'player2',
      direction: 'right',
    });
    if (player1?.type !== 'turn' || player2?.type !== 'turn') {
      throw new Error('opposite arrow/WASD keys must still map to turns');
    }

    expect(duel.turn(player1.player, player1.direction)).toBe(false);
    expect(duel.turn(player2.player, player2.direction)).toBe(false);
    const state = duel.snapshot();
    expect(state.player1.direction).toBe('right');
    expect(state.player2.direction).toBe('left');
  });
});

describe('duel copy contract', () => {
  it('defines the three settlement labels and a null label before the round ends', () => {
    expect(DUEL_RESULT_LABELS).toEqual({
      player1: '玩家 1 胜',
      player2: '玩家 2 胜',
      draw: '平局',
    });
    expect(Object.isFrozen(DUEL_RESULT_LABELS)).toBe(true);
    expect(duelResultLabel('player1')).toBe('玩家 1 胜');
    expect(duelResultLabel('player2')).toBe('玩家 2 胜');
    expect(duelResultLabel('draw')).toBe('平局');
    expect(duelResultLabel(null)).toBeNull();
  });

  it('keeps every outcome label distinct and keyed by the real outcomes', () => {
    expect(Object.keys(DUEL_RESULT_LABELS).sort()).toEqual([
      'draw',
      'player1',
      'player2',
    ]);
    const labels = Object.values(DUEL_RESULT_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('provides the two player HUD labels', () => {
    expect(DUEL_PLAYER_LABELS).toEqual({
      player1: '玩家 1',
      player2: '玩家 2',
    });
    expect(Object.isFrozen(DUEL_PLAYER_LABELS)).toBe(true);
    expect(DUEL_PLAYER_LABELS.player1).not.toBe(DUEL_PLAYER_LABELS.player2);
  });

  it('provides the duel entry and settlement action copy', () => {
    expect(DUEL_ENTRY_LABEL).toBe('双人对战');
    expect(DUEL_ACTION_LABELS).toEqual({
      playAgain: '再来一局',
      backToLobby: '返回大厅',
    });
    expect(Object.isFrozen(DUEL_ACTION_LABELS)).toBe(true);
  });
});

describe('duel DOM constants contract', () => {
  it('pins the required entry, HUD and settlement test ids', () => {
    expect(DUEL_TEST_IDS).toEqual({
      start: 'snake-duel-start',
      hud: 'duel-hud',
      player1: 'duel-player1',
      player2: 'duel-player2',
      player1Label: 'duel-player1-label',
      player2Label: 'duel-player2-label',
      player1Score: 'duel-player1-score',
      player2Score: 'duel-player2-score',
      overlay: 'duel-overlay',
      result: 'duel-result',
      resultTitle: 'duel-result-title',
      playAgain: 'duel-play-again',
      backToLobby: 'duel-back-to-lobby',
      pause: 'duel-pause',
      restart: 'duel-restart',
    });
    expect(DUEL_TEST_IDS.start).toBe('snake-duel-start');
    expect(DUEL_TEST_IDS.result).toBe('duel-result');
    expect(Object.isFrozen(DUEL_TEST_IDS)).toBe(true);
  });

  it('keeps every test id non-empty and unique', () => {
    const ids = Object.values(DUEL_TEST_IDS);
    expect(ids.every((id) => id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('pins stable, unique and frozen class names for entry, HUD and settlement', () => {
    expect(DUEL_CLASS_NAMES).toEqual({
      entry: 'snake-duel-entry',
      start: 'snake-duel-start',
      hud: 'snake-duel-hud',
      player: 'snake-duel-player',
      player1: 'snake-duel-player--p1',
      player2: 'snake-duel-player--p2',
      playerLabel: 'snake-duel-player-label',
      playerScore: 'snake-duel-player-score',
      overlay: 'snake-duel-overlay',
      result: 'snake-duel-result',
      resultTitle: 'snake-duel-result-title',
      actions: 'snake-duel-actions',
      playAgain: 'snake-duel-play-again',
      backToLobby: 'snake-duel-back-to-lobby',
      pause: 'snake-duel-pause',
      restart: 'snake-duel-restart',
    });
    expect(Object.isFrozen(DUEL_CLASS_NAMES)).toBe(true);
    const classes = Object.values(DUEL_CLASS_NAMES);
    expect(classes.every((name) => name.length > 0)).toBe(true);
    expect(new Set(classes).size).toBe(classes.length);
  });
});

describe('duel scene/view and debug types contract', () => {
  it('checks the read-only snapshot, callback and debug API types at compile time', () => {
    expect(typeof assertTypeContract).toBe('function');
    expect(typeof assertSceneBridgeTypes).toBe('function');
    expect(typeof assertReadResults).toBe('function');
  });

  it('exposes a read-only snapshot source and reader returning null outside a duel', () => {
    let current: SnakeDuelSnapshot | null = null;
    const source: SnakeDuelSnapshotSource = {
      snapshot: () => current,
    };
    const reader: DuelSnapshotReader = () => source.snapshot();
    expect(reader()).toBeNull();

    const duel = new SnakeDuel({ seed: 7 });
    current = duel.snapshot();
    expect(reader()).toEqual(duel.snapshot());
    expect(reader()?.player1.direction).toBe('right');
    expect(reader()?.player2.direction).toBe('left');
  });

  it('lets view callbacks handle every mapped key action shape', () => {
    const log: string[] = [];
    const callbacks: SnakeDuelSceneCallbacks = {
      onStep: (result) => log.push(`step:${result}`),
      onDirection: (player, direction) => log.push(`${player}:${direction}`),
      onPauseToggle: () => log.push('pause-toggle'),
      onRestart: () => log.push('restart'),
    };

    for (const code of [
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'KeyP',
      'Escape',
      'KeyR',
      'Space',
    ]) {
      const action = resolveDuelKeyAction(code);
      if (action === null) {
        continue;
      }
      if (action.type === 'turn') {
        callbacks.onDirection(action.player, action.direction);
      } else if (action.type === 'pause-toggle') {
        callbacks.onPauseToggle();
      } else {
        callbacks.onRestart();
      }
    }
    callbacks.onStep('finished');

    expect(log).toEqual([
      'player1:up',
      'player1:down',
      'player1:left',
      'player1:right',
      'player2:up',
      'player2:left',
      'player2:down',
      'player2:right',
      'pause-toggle',
      'pause-toggle',
      'restart',
      'step:finished',
    ]);
  });

  it('keeps getState() unchanged and adds the optional read-only duel getter in debug.ts', () => {
    expect(DEBUG_SOURCE).toMatch(/getState:\s*\(\)\s*=>\s*SnakeSnapshot;/);
    expect(DEBUG_SOURCE).toMatch(
      /readonly\s+getDuelState\?:\s*\(\)\s*=>\s*SnakeDuelSnapshot\s*\|\s*null;/,
    );
    expect(DEBUG_SOURCE.match(/\bgetState\s*:/g)).toHaveLength(1);
    expect(DEBUG_SOURCE).not.toMatch(/getState:\s*\(\)\s*=>\s*SnakeDuelSnapshot/);
    expect(DEBUG_SOURCE).toMatch(/getDuelState\?:\s*\(\)\s*=>/);
  });
});
