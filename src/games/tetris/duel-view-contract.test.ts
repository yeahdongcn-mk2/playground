import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  TetrisDuel,
  type DuelStepResult,
  type TetrisDuelSnapshot,
} from './duel';
import type {
  DuelClassName,
  DuelKeyAction,
  DuelResult,
  DuelSnapshotReader,
  DuelTestId,
  FocusTargetDescriptor,
  TetrisDuelSceneCallbacks,
  TetrisDuelSnapshotSource,
} from './duel-view-contract';
import {
  DUEL_CLASS_NAMES,
  DUEL_KEY_BINDINGS,
  DUEL_TEST_IDS,
  INTERACTIVE_FOCUS_SELECTOR,
  resolveDuelKeyAction,
  shouldIgnoreDuelKey,
} from './duel-view-contract';
import * as duelContract from './duel-view-contract';

const CONTRACT_SOURCE = readFileSync(
  new URL('./duel-view-contract.ts', import.meta.url),
  'utf8',
);

const EXPECTED_PRESS_BINDINGS: readonly (readonly [string, DuelKeyAction])[] = [
  ['ArrowLeft', { type: 'move', player: 'player1', direction: 'left' }],
  ['ArrowRight', { type: 'move', player: 'player1', direction: 'right' }],
  ['ArrowUp', { type: 'rotate', player: 'player1' }],
  ['ArrowDown', { type: 'soft-drop', player: 'player1', phase: 'press' }],
  ['Space', { type: 'hard-drop', player: 'player1' }],
  ['KeyA', { type: 'move', player: 'player2', direction: 'left' }],
  ['KeyD', { type: 'move', player: 'player2', direction: 'right' }],
  ['KeyW', { type: 'rotate', player: 'player2' }],
  ['KeyS', { type: 'soft-drop', player: 'player2', phase: 'press' }],
  ['Enter', { type: 'hard-drop', player: 'player2' }],
  ['KeyP', { type: 'pause-toggle' }],
  ['Escape', { type: 'pause-toggle' }],
  ['KeyR', { type: 'restart' }],
];

const BOUND_CODES = EXPECTED_PRESS_BINDINGS.map(([code]) => code);

const UNMAPPED_CODES = [
  '',
  ' ',
  'Tab',
  'Backspace',
  'ShiftLeft',
  'ControlLeft',
  'AltLeft',
  'MetaLeft',
  'KeyQ',
  'KeyE',
  'KeyZ',
  'KeyX',
  'KeyC',
  'Digit1',
  'NumpadEnter',
  'arrowup',
  'space',
  'enter',
  'keyp',
  'ArrowUp ',
  '__proto__',
  'constructor',
  'toString',
  'hasOwnProperty',
  'valueOf',
] as const;

const EDITABLE_TARGETS: readonly (readonly [
  string,
  FocusTargetDescriptor,
])[] = [
  ['input', { tagName: 'INPUT' }],
  ['input lowercase with whitespace', { tagName: ' input ' }],
  ['textarea', { tagName: 'TEXTAREA' }],
  ['select mixed case', { tagName: 'SeLeCt' }],
  ['select', { tagName: 'SELECT' }],
  ['input role=button', { tagName: 'INPUT', role: 'button' }],
  ['contenteditable', { tagName: 'DIV', isContentEditable: true }],
  ['div[role=textbox]', { tagName: 'DIV', role: 'textbox' }],
  ['div[role=" TEXTBOX searchbox "]', { tagName: 'DIV', role: ' TEXTBOX searchbox ' }],
];

const INTERACTIVE_ACTIVATION_TARGETS: readonly (readonly [
  string,
  FocusTargetDescriptor,
])[] = [
  ['a[href]', { tagName: 'A', href: '#/games' }],
  ['a[href] mixed case with whitespace', { tagName: ' a ', href: '#/games' }],
  ['button', { tagName: 'BUTTON' }],
  ['button lowercase', { tagName: 'button' }],
  ['div[role=button]', { tagName: 'DIV', role: 'button' }],
  ['div[role=" BUTTON checkbox "]', { tagName: 'DIV', role: ' BUTTON checkbox ' }],
  ['div[role=menuitemradio]', { tagName: 'DIV', role: 'menuitemradio' }],
];

const NON_INTERACTIVE_TARGETS: readonly (readonly [
  string,
  FocusTargetDescriptor | null | undefined,
])[] = [
  ['plain div', { tagName: 'DIV' }],
  ['canvas', { tagName: 'CANVAS' }],
  ['body', { tagName: 'BODY' }],
  ['a without href', { tagName: 'A', href: null }],
  ['div role=presentation', { tagName: 'DIV', role: 'presentation' }],
  ['contenteditable=false', { tagName: 'DIV', isContentEditable: false }],
  ['null', null],
  ['undefined', undefined],
];

const NATIVE_ACTIVATION_GAME_CODES = ['Space', 'Enter'] as const;

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

function assertTypeContract(): void {
  const move: DuelKeyAction = {
    type: 'move',
    player: 'player1',
    direction: 'left',
  };
  const rotate: DuelKeyAction = { type: 'rotate', player: 'player2' };
  const softDrop: DuelKeyAction = {
    type: 'soft-drop',
    player: 'player1',
    phase: 'press',
  };
  const hardDrop: DuelKeyAction = { type: 'hard-drop', player: 'player2' };
  const pause: DuelKeyAction = { type: 'pause-toggle' };
  const restart: DuelKeyAction = { type: 'restart' };
  void [rotate, softDrop, hardDrop, pause, restart];

  const verticalMove: DuelKeyAction = {
    type: 'move',
    player: 'player1',
    // @ts-expect-error a move only goes left or right
    direction: 'up',
  };
  void verticalMove;
  const oddPhase: DuelKeyAction = {
    type: 'soft-drop',
    player: 'player1',
    // @ts-expect-error soft drop only has press and release phases
    phase: 'down',
  };
  void oddPhase;
  // @ts-expect-error key actions are a closed union
  const unknownAction: DuelKeyAction = { type: 'primary-action' };
  void unknownAction;
  if (move.type === 'move') {
    // @ts-expect-error move direction is readonly
    move.direction = 'right';
  }

  const result: DuelResult = 'draw';
  void result;
  // @ts-expect-error DuelResult excludes the in-progress null winner
  const inProgress: DuelResult = null;
  void inProgress;
  // @ts-expect-error DuelResult only names the three finished outcomes
  const unknownResult: DuelResult = 'player3';
  void unknownResult;

  const snapshot = null as unknown as TetrisDuelSnapshot;
  // @ts-expect-error snapshot fields are readonly
  snapshot.status = 'over';
  // @ts-expect-error snapshot player fields are readonly
  snapshot.player1 = snapshot.player2;
  // @ts-expect-error snapshot board rows are readonly
  snapshot.player1.board.push([]);

  const source: TetrisDuelSnapshotSource = {
    snapshot: () => new TetrisDuel({ seed: 1 }).snapshot(),
  };
  const reader: DuelSnapshotReader = () => source.snapshot();
  const sourceType: Equal<
    ReturnType<TetrisDuelSnapshotSource['snapshot']>,
    TetrisDuelSnapshot | null
  > = true;
  void [reader, sourceType];

  const callbacks: TetrisDuelSceneCallbacks = {
    onStep: (step: DuelStepResult) => {
      void step;
    },
    onAction: (action: DuelKeyAction) => {
      void action;
    },
  };
  const withOptional: TetrisDuelSceneCallbacks = {
    ...callbacks,
    onReady: () => undefined,
    onFixedTicks: (ticks: number) => {
      void ticks;
    },
  };
  void withOptional;
  // @ts-expect-error a key action callback receives the closed action union
  callbacks.onAction({ type: 'primary-action' });
  // @ts-expect-error onStep only accepts engine step results
  callbacks.onStep('paused');

  const focusTarget: FocusTargetDescriptor = { tagName: 'BUTTON' };
  const testId: DuelTestId = DUEL_TEST_IDS.start;
  const className: DuelClassName = DUEL_CLASS_NAMES.entry;
  void [focusTarget, testId, className];
}

describe('duel keyboard mapping contract', () => {
  it('maps all thirteen bound codes to their player or common action', () => {
    for (const [code, action] of EXPECTED_PRESS_BINDINGS) {
      expect(DUEL_KEY_BINDINGS[code], code).toEqual(action);
      expect(resolveDuelKeyAction(code), code).toEqual(action);
      expect(resolveDuelKeyAction(code, 'press'), code).toEqual(action);
    }
  });

  it('maps player 1 to the arrow cluster and Space, player 2 to WASD and Enter', () => {
    expect(resolveDuelKeyAction('ArrowLeft')).toEqual({
      type: 'move',
      player: 'player1',
      direction: 'left',
    });
    expect(resolveDuelKeyAction('ArrowRight')).toEqual({
      type: 'move',
      player: 'player1',
      direction: 'right',
    });
    expect(resolveDuelKeyAction('ArrowUp')).toEqual({
      type: 'rotate',
      player: 'player1',
    });
    expect(resolveDuelKeyAction('ArrowDown')).toEqual({
      type: 'soft-drop',
      player: 'player1',
      phase: 'press',
    });
    expect(resolveDuelKeyAction('Space')).toEqual({
      type: 'hard-drop',
      player: 'player1',
    });

    expect(resolveDuelKeyAction('KeyA')).toEqual({
      type: 'move',
      player: 'player2',
      direction: 'left',
    });
    expect(resolveDuelKeyAction('KeyD')).toEqual({
      type: 'move',
      player: 'player2',
      direction: 'right',
    });
    expect(resolveDuelKeyAction('KeyW')).toEqual({
      type: 'rotate',
      player: 'player2',
    });
    expect(resolveDuelKeyAction('KeyS')).toEqual({
      type: 'soft-drop',
      player: 'player2',
      phase: 'press',
    });
    expect(resolveDuelKeyAction('Enter')).toEqual({
      type: 'hard-drop',
      player: 'player2',
    });
  });

  it('maps P and Escape to the same pause toggle and R to restart', () => {
    expect(resolveDuelKeyAction('KeyP')).toEqual({ type: 'pause-toggle' });
    expect(resolveDuelKeyAction('Escape')).toEqual({ type: 'pause-toggle' });
    expect(resolveDuelKeyAction('KeyP')).toBe(resolveDuelKeyAction('Escape'));
    expect(resolveDuelKeyAction('KeyR')).toEqual({ type: 'restart' });
  });

  it('returns the matching release action only for held soft-drop keys', () => {
    expect(resolveDuelKeyAction('ArrowDown', 'release')).toEqual({
      type: 'soft-drop',
      player: 'player1',
      phase: 'release',
    });
    expect(resolveDuelKeyAction('KeyS', 'release')).toEqual({
      type: 'soft-drop',
      player: 'player2',
      phase: 'release',
    });
    for (const [code] of EXPECTED_PRESS_BINDINGS) {
      if (code === 'ArrowDown' || code === 'KeyS') {
        continue;
      }
      expect(resolveDuelKeyAction(code, 'release'), code).toBeNull();
    }
  });

  it('returns null for every unmapped key in both phases and prototype names', () => {
    for (const code of UNMAPPED_CODES) {
      expect(resolveDuelKeyAction(code), code).toBeNull();
      expect(resolveDuelKeyAction(code, 'press'), code).toBeNull();
      expect(resolveDuelKeyAction(code, 'release'), code).toBeNull();
    }
  });

  it('lists exactly the thirteen bound codes and freezes every action', () => {
    expect(Object.keys(DUEL_KEY_BINDINGS).sort()).toEqual([
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'ArrowUp',
      'Enter',
      'Escape',
      'KeyA',
      'KeyD',
      'KeyP',
      'KeyR',
      'KeyS',
      'KeyW',
      'Space',
    ]);
    expect(BOUND_CODES).toHaveLength(13);
    expect(Object.isFrozen(DUEL_KEY_BINDINGS)).toBe(true);
    for (const action of Object.values(DUEL_KEY_BINDINGS)) {
      expect(Object.isFrozen(action)).toBe(true);
    }
  });
});

describe('duel interactive focus contract', () => {
  it('re-exports the shared interactive focus selector', () => {
    for (const selector of [
      'a[href]',
      'button',
      'input',
      'select',
      'textarea',
      '[role~="button" i]',
      '[contenteditable=""]',
      '[contenteditable="true" i]',
      '[contenteditable="plaintext-only" i]',
    ]) {
      expect(INTERACTIVE_FOCUS_SELECTOR).toContain(selector);
    }
  });

  it('ignores every bound key while an editable target owns focus', () => {
    for (const [label, target] of EDITABLE_TARGETS) {
      for (const code of BOUND_CODES) {
        expect(shouldIgnoreDuelKey(target, code), `${label}: ${code}`).toBe(
          true,
        );
      }
    }
  });

  it('keeps native Space/Enter activation on links, buttons and ARIA controls', () => {
    for (const [label, target] of INTERACTIVE_ACTIVATION_TARGETS) {
      for (const code of NATIVE_ACTIVATION_GAME_CODES) {
        expect(shouldIgnoreDuelKey(target, code), `${label}: ${code}`).toBe(
          true,
        );
      }
    }
  });

  it('still routes the other bound keys while a button or link owns focus', () => {
    for (const [label, target] of INTERACTIVE_ACTIVATION_TARGETS) {
      for (const code of BOUND_CODES) {
        if ((NATIVE_ACTIVATION_GAME_CODES as readonly string[]).includes(code)) {
          continue;
        }
        expect(shouldIgnoreDuelKey(target, code), `${label}: ${code}`).toBe(
          false,
        );
      }
    }
  });

  it('keeps every bound game key outside interactive controls', () => {
    for (const [label, target] of NON_INTERACTIVE_TARGETS) {
      for (const code of BOUND_CODES) {
        expect(shouldIgnoreDuelKey(target, code), `${label}: ${code}`).toBe(
          false,
        );
      }
    }
  });

  it('never claims an unmapped key on any focus target', () => {
    for (const [label, target] of [
      ...EDITABLE_TARGETS,
      ...INTERACTIVE_ACTIVATION_TARGETS,
    ]) {
      for (const code of ['KeyQ', 'Tab', 'Backspace', '', 'toString']) {
        expect(shouldIgnoreDuelKey(target, code), `${label}: ${code}`).toBe(
          false,
        );
      }
    }
  });

  it('never suppresses a keyup release, even after focus moves to a control', () => {
    for (const [label, target] of [
      ...EDITABLE_TARGETS,
      ...INTERACTIVE_ACTIVATION_TARGETS,
    ]) {
      for (const code of BOUND_CODES) {
        expect(
          shouldIgnoreDuelKey(target, code, 'release'),
          `${label}: ${code}`,
        ).toBe(false);
      }
    }
    expect(
      shouldIgnoreDuelKey({ tagName: 'BUTTON' }, 'ArrowDown', 'press'),
    ).toBe(false);
    expect(
      shouldIgnoreDuelKey({ tagName: 'BUTTON' }, 'KeyS', 'press'),
    ).toBe(false);
    expect(
      shouldIgnoreDuelKey({ tagName: 'BUTTON' }, 'Space', 'press'),
    ).toBe(true);
    expect(
      shouldIgnoreDuelKey({ tagName: 'BUTTON' }, 'Enter', 'press'),
    ).toBe(true);
  });
});

describe('duel copy boundary', () => {
  it('keeps every user-visible string out of the contract module', () => {
    expect(CONTRACT_SOURCE).not.toMatch(/[\u4e00-\u9fff]/);
    for (const forbidden of ['玩家', '双人对战', '再来一局', '返回大厅', '暂停', '重新开始']) {
      expect(CONTRACT_SOURCE).not.toContain(forbidden);
    }
  });

  it('declares none of the copy identifiers', () => {
    for (const name of [
      'DUEL_RESULT_LABELS',
      'DUEL_PLAYER_LABELS',
      'DUEL_ENTRY_LABEL',
      'DUEL_ACTION_LABELS',
      'duelResultLabel',
    ]) {
      expect(CONTRACT_SOURCE).not.toMatch(new RegExp(`\\b${name}\\b`));
      expect(Object.keys(duelContract)).not.toContain(name);
    }
  });

  it('depends on no DOM, Canvas, storage or network module', () => {
    const specifiers = [
      ...CONTRACT_SOURCE.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g),
      ...CONTRACT_SOURCE.matchAll(/\bimport\s+['"]([^'"]+)['"]/g),
      ...CONTRACT_SOURCE.matchAll(
        /\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
      ),
    ].map((match) => match[1]);
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(['./duel', '../../share/keyboard-controls']).toContain(specifier);
    }
    expect(CONTRACT_SOURCE).not.toMatch(
      /\b(?:fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB)\b/,
    );
    expect(CONTRACT_SOURCE).not.toMatch(/\b(?:document|window|globalThis)\./);
  });
});

describe('duel DOM constants contract', () => {
  it('pins the required entry, HUD and settlement test ids', () => {
    expect(DUEL_TEST_IDS).toEqual({
      start: 'tetris-duel-start',
      hud: 'duel-hud',
      player1: 'duel-player1',
      player2: 'duel-player2',
      player1Label: 'duel-player1-label',
      player2Label: 'duel-player2-label',
      player1Score: 'duel-player1-score',
      player2Score: 'duel-player2-score',
      overlay: 'duel-overlay',
      result: 'tetris-duel-result',
      resultTitle: 'tetris-duel-result-title',
      playAgain: 'duel-play-again',
      backToLobby: 'duel-back-to-lobby',
      pause: 'duel-pause',
      restart: 'duel-restart',
    });
    expect(DUEL_TEST_IDS.start).toBe('tetris-duel-start');
    expect(DUEL_TEST_IDS.result).toBe('tetris-duel-result');
    expect(Object.isFrozen(DUEL_TEST_IDS)).toBe(true);
  });

  it('keeps every test id non-empty and unique', () => {
    const ids = Object.values(DUEL_TEST_IDS);
    expect(ids.every((id) => id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('pins stable, unique and frozen class names for entry, HUD and settlement', () => {
    expect(DUEL_CLASS_NAMES).toEqual({
      entry: 'tetris-duel-entry',
      start: 'tetris-duel-start',
      hud: 'tetris-duel-hud',
      player: 'tetris-duel-player',
      player1: 'tetris-duel-player--p1',
      player2: 'tetris-duel-player--p2',
      playerLabel: 'tetris-duel-player-label',
      playerScore: 'tetris-duel-player-score',
      overlay: 'tetris-duel-overlay',
      result: 'tetris-duel-result',
      resultTitle: 'tetris-duel-result-title',
      actions: 'tetris-duel-actions',
      playAgain: 'tetris-duel-play-again',
      backToLobby: 'tetris-duel-back-to-lobby',
      pause: 'tetris-duel-pause',
      restart: 'tetris-duel-restart',
    });
    expect(Object.isFrozen(DUEL_CLASS_NAMES)).toBe(true);
    const classes = Object.values(DUEL_CLASS_NAMES);
    expect(classes.every((name) => name.length > 0)).toBe(true);
    expect(new Set(classes).size).toBe(classes.length);
  });
});

describe('duel scene/view boundary types contract', () => {
  it('checks the action, result, snapshot and callback types at compile time', () => {
    expect(typeof assertTypeContract).toBe('function');
  });

  it('exposes a read-only snapshot source and reader returning null outside a duel', () => {
    let current: TetrisDuelSnapshot | null = null;
    const source: TetrisDuelSnapshotSource = {
      snapshot: () => current,
    };
    const reader: DuelSnapshotReader = () => source.snapshot();
    expect(reader()).toBeNull();

    const duel = new TetrisDuel({ seed: 7 });
    current = duel.snapshot();
    expect(reader()).toEqual(duel.snapshot());
    expect(reader()?.status).toBe('ready');
    expect(reader()?.player1.score).toBe(0);
    expect(reader()?.player2.lines).toBe(0);
  });

  it('lets view callbacks handle every mapped key action shape', () => {
    const log: string[] = [];
    const callbacks: TetrisDuelSceneCallbacks = {
      onStep: (result) => log.push(`step:${result}`),
      onAction: (action) => {
        switch (action.type) {
          case 'move':
            log.push(`${action.player}:move:${action.direction}`);
            break;
          case 'rotate':
            log.push(`${action.player}:rotate`);
            break;
          case 'soft-drop':
            log.push(`${action.player}:soft-drop:${action.phase}`);
            break;
          case 'hard-drop':
            log.push(`${action.player}:hard-drop`);
            break;
          case 'pause-toggle':
            log.push('pause-toggle');
            break;
          case 'restart':
            log.push('restart');
            break;
        }
      },
    };

    for (const [code] of EXPECTED_PRESS_BINDINGS) {
      const action = resolveDuelKeyAction(code);
      if (action !== null) {
        callbacks.onAction(action);
      }
    }
    callbacks.onStep('finished');

    expect(log).toEqual([
      'player1:move:left',
      'player1:move:right',
      'player1:rotate',
      'player1:soft-drop:press',
      'player1:hard-drop',
      'player2:move:left',
      'player2:move:right',
      'player2:rotate',
      'player2:soft-drop:press',
      'player2:hard-drop',
      'pause-toggle',
      'pause-toggle',
      'restart',
      'step:finished',
    ]);
  });
});
