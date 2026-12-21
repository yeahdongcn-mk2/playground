import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ACHIEVEMENT_UNIT_LABELS,
  achievementUnitLabel,
} from './achievement-copy';
import type { AchievementUnit } from './achievement-feedback';

const SOURCE = readFileSync(
  new URL('./achievement-copy.ts', import.meta.url),
  'utf8',
);

describe('ACHIEVEMENT_UNIT_LABELS', () => {
  it('is the single frozen table mapping all three unit keys to copy', () => {
    expect(ACHIEVEMENT_UNIT_LABELS).toEqual({
      rounds: '局',
      days: '天',
      games: '款',
    });
    expect(Object.isFrozen(ACHIEVEMENT_UNIT_LABELS)).toBe(true);
    expect(Object.keys(ACHIEVEMENT_UNIT_LABELS).sort()).toEqual([
      'days',
      'games',
      'rounds',
    ]);
  });
});

describe('achievementUnitLabel', () => {
  it('maps rounds, days and games to 局, 天 and 款', () => {
    const cases: readonly (readonly [AchievementUnit, string])[] = [
      ['rounds', '局'],
      ['days', '天'],
      ['games', '款'],
    ];

    for (const [unit, label] of cases) {
      expect(achievementUnitLabel(unit)).toBe(label);
      expect(achievementUnitLabel(unit)).toBe(ACHIEVEMENT_UNIT_LABELS[unit]);
    }
  });

  it('falls back to the rounds label for an unknown unit key', () => {
    for (const unknown of [
      'seasons',
      '',
      'ROUNDS',
      'undefined',
      'toString',
      'constructor',
      '__proto__',
      'hasOwnProperty',
      'valueOf',
    ]) {
      expect(achievementUnitLabel(unknown as AchievementUnit)).toBe('局');
    }
    expect(
      achievementUnitLabel(undefined as unknown as AchievementUnit),
    ).toBe('局');
    expect(achievementUnitLabel(null as unknown as AchievementUnit)).toBe('局');
  });
});

describe('module contract', () => {
  it('imports only the unit key type from the pure feedback contract', () => {
    const specifiers = [...SOURCE.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers).toEqual(['./achievement-feedback']);
    expect(SOURCE).toMatch(
      /import\s+type\s+\{[^}]*AchievementUnit[^}]*\}\s+from\s+'\.\/achievement-feedback'/s,
    );
    expect(SOURCE).not.toMatch(/\bimport\s*\(/);
  });

  it('stays free of clocks, storage, DOM, randomness and network', () => {
    expect(SOURCE).not.toMatch(/\bDate\b/);
    expect(SOURCE).not.toMatch(/\bMath\s*\.\s*random\b/);
    expect(SOURCE).not.toMatch(/\b(?:localStorage|sessionStorage|indexedDB)\b/);
    expect(SOURCE).not.toMatch(/\b(?:window|document|navigator)\s*\./);
    expect(SOURCE).not.toMatch(/\b(?:fetch|XMLHttpRequest|WebSocket)\s*\(/);
    expect(SOURCE).not.toMatch(/\b(?:setTimeout|setInterval)\b/);
  });
});
