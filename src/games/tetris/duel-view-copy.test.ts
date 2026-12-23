import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DuelPlayer, DuelWinner } from './duel';
import {
  DUEL_ACTION_LABELS,
  DUEL_ENTRY_LABEL,
  DUEL_PLAYER_LABELS,
  DUEL_RESULT_LABELS,
  duelResultLabel,
} from './duel-view-copy';

const SOURCE = readFileSync(
  new URL('./duel-view-copy.ts', import.meta.url),
  'utf8',
);

const RESULTS: readonly Exclude<DuelWinner, null>[] = [
  'player1',
  'player2',
  'draw',
];
const PLAYERS: readonly DuelPlayer[] = ['player1', 'player2'];

function assertCopyTypeContracts(): void {
  const result: Exclude<DuelWinner, null> = 'player1';
  const resultLabel: string = DUEL_RESULT_LABELS[result];
  void resultLabel;
  // @ts-expect-error result labels only accept real finished outcomes
  const missing = DUEL_RESULT_LABELS.inProgress;
  void missing;
  // @ts-expect-error result labels exclude the in-progress null winner
  const nullResult = DUEL_RESULT_LABELS[null];
  void nullResult;

  const winner: DuelWinner = null;
  const winnerLabel: string | null = duelResultLabel(winner);
  void winnerLabel;
  // @ts-expect-error duelResultLabel only accepts DuelWinner
  duelResultLabel('player3');

  const player: DuelPlayer = 'player1';
  const playerLabel: string = DUEL_PLAYER_LABELS[player];
  void playerLabel;
  // @ts-expect-error player HUD labels only accept the two duel players
  const missingPlayer = DUEL_PLAYER_LABELS.player3;
  void missingPlayer;

  const entry: string = DUEL_ENTRY_LABEL;
  void entry;
  const action: string = DUEL_ACTION_LABELS.playAgain;
  void action;
  // @ts-expect-error settlement action labels do not invent other actions
  const missingAction = DUEL_ACTION_LABELS.quit;
  void missingAction;
}

describe('DUEL_RESULT_LABELS and duelResultLabel', () => {
  it('defines the three settlement labels and returns null before the round ends', () => {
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

  it('covers every finished result with a distinct label', () => {
    expect(Object.keys(DUEL_RESULT_LABELS).sort()).toEqual([
      'draw',
      'player1',
      'player2',
    ]);
    for (const result of RESULTS) {
      expect(duelResultLabel(result)).toBe(DUEL_RESULT_LABELS[result]);
    }
    const labels = Object.values(DUEL_RESULT_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('duel player, entry and action copy', () => {
  it('provides the two frozen player HUD labels', () => {
    expect(DUEL_PLAYER_LABELS).toEqual({
      player1: '玩家 1',
      player2: '玩家 2',
    });
    expect(Object.isFrozen(DUEL_PLAYER_LABELS)).toBe(true);
    expect(Object.keys(DUEL_PLAYER_LABELS).sort()).toEqual([
      'player1',
      'player2',
    ]);
    for (const player of PLAYERS) {
      expect(DUEL_PLAYER_LABELS[player]).toBe(`玩家 ${player.at(-1)}`);
    }
    expect(DUEL_PLAYER_LABELS.player1).not.toBe(DUEL_PLAYER_LABELS.player2);
  });

  it('provides the duel entry copy and frozen settlement action labels', () => {
    expect(DUEL_ENTRY_LABEL).toBe('双人对战');
    expect(DUEL_ACTION_LABELS).toEqual({
      playAgain: '再来一局',
      backToLobby: '返回大厅',
    });
    expect(Object.isFrozen(DUEL_ACTION_LABELS)).toBe(true);
    expect(Object.keys(DUEL_ACTION_LABELS).sort()).toEqual([
      'backToLobby',
      'playAgain',
    ]);
    expect(DUEL_ACTION_LABELS.playAgain).not.toBe(
      DUEL_ACTION_LABELS.backToLobby,
    );
  });

  it('keeps every visible label unique across the whole copy surface', () => {
    const allLabels = [
      ...Object.values(DUEL_RESULT_LABELS),
      ...Object.values(DUEL_PLAYER_LABELS),
      DUEL_ENTRY_LABEL,
      ...Object.values(DUEL_ACTION_LABELS),
    ];
    expect(allLabels).toHaveLength(8);
    expect(new Set(allLabels).size).toBe(allLabels.length);
    for (const label of allLabels) {
      expect(label.trim()).toBe(label);
      expect(label.length).toBeGreaterThan(0);
    }
  });

  it('declares each visible label exactly once in the module source', () => {
    for (const label of [
      '玩家 1 胜',
      '玩家 2 胜',
      '平局',
      '玩家 1',
      '玩家 2',
      '双人对战',
      '再来一局',
      '返回大厅',
    ]) {
      const quoted = SOURCE.split(`'${label}'`).length - 1;
      expect(quoted).toBe(1);
    }
  });
});

describe('duel view copy module contract', () => {
  it('imports only types from the duel rules module', () => {
    const imports = SOURCE.match(/^import\b[^;]*;/gm) ?? [];
    expect(imports).toHaveLength(1);
    expect(
      imports.every((statement) => /^import\s+type\s+\{/.test(statement)),
    ).toBe(true);

    const specifier = imports[0]?.match(/\}\s+from\s+['"]([^'"]+)['"]/)?.[1];
    const members = imports[0]?.match(/\{([\s\S]*?)\}/)?.[1];
    expect(specifier).toBe('./duel');
    expect(
      (members ?? '')
        .split(',')
        .map((member) => member.trim().replace(/^type\s+/, ''))
        .filter((member) => member.length > 0),
    ).toEqual(expect.arrayContaining(['DuelPlayer', 'DuelWinner']));
    expect(SOURCE).not.toMatch(/\bimport\s*\(/);
  });

  it('stays free of DOM, Canvas, storage, clock and network access', () => {
    for (const forbidden of [
      /\bdocument\b/,
      /\bwindow\b/,
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bindexedDB\b/,
      /\bfetch\s*\(/,
      /\bXMLHttpRequest\b/,
      /\bWebSocket\b/,
      /\bsendBeacon\b/,
      /\bCanvasRenderingContext2D\b/,
      /\bgetContext\s*\(/,
      /\brequestAnimationFrame\b/,
      /\bsetTimeout\b/,
      /\bsetInterval\b/,
      /\bperformance\b/,
      /\bDate\b/,
      /\bMath\.random\b/,
    ]) {
      expect(SOURCE).not.toMatch(forbidden);
    }
  });

  it('checks the copy and type constraints at compile time', () => {
    expect(typeof assertCopyTypeContracts).toBe('function');
  });
});
