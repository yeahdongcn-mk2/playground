import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ChallengeDifficulty } from '../../share/challenge-link';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_TIERS,
  parseDifficulty,
} from '../../share/difficulty';
import {
  DEFAULT_GAME_2048_DIFFICULTY,
  DIFFICULTY_CONFIGS,
  GAME_2048_DIFFICULTY_TIERS,
  difficultyConfigFor,
} from './difficulty';
import {
  createSeededRng,
  DEFAULT_FOUR_CHANCE,
  Game2048Engine,
  STARTING_TILES,
} from './engine';

const TIERS: readonly ChallengeDifficulty[] = ['easy', 'normal', 'hard'];
const SOURCE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  'difficulty.ts',
);

function tileValues(engine: Game2048Engine): number[] {
  return engine.board.flat().filter((value): value is number => value !== null);
}

describe('2048 difficulty parameter table', () => {
  it('defines the exact three tiers', () => {
    expect(DIFFICULTY_CONFIGS.easy).toEqual({ fourChance: 0.05, initialTiles: 2 });
    expect(DIFFICULTY_CONFIGS.normal).toEqual({ fourChance: 0.1, initialTiles: 2 });
    expect(DIFFICULTY_CONFIGS.hard).toEqual({ fourChance: 0.2, initialTiles: 3 });
  });

  it('keeps normal item-for-item equal to the existing engine defaults', () => {
    expect(DIFFICULTY_CONFIGS.normal.fourChance).toBe(DEFAULT_FOUR_CHANCE);
    expect(DIFFICULTY_CONFIGS.normal.initialTiles).toBe(STARTING_TILES);
    expect(DEFAULT_FOUR_CHANCE).toBe(0.1);
    expect(STARTING_TILES).toBe(2);
  });

  it('freezes the table and each tier config', () => {
    expect(Object.isFrozen(DIFFICULTY_CONFIGS)).toBe(true);
    for (const tier of TIERS) {
      expect(Object.isFrozen(DIFFICULTY_CONFIGS[tier])).toBe(true);
      expect(difficultyConfigFor(tier)).toBe(DIFFICULTY_CONFIGS[tier]);
    }
  });
});

describe('2048 difficulty shared contract reuse', () => {
  it('reuses the shared tier list and default tier', () => {
    expect(GAME_2048_DIFFICULTY_TIERS).toBe(DIFFICULTY_TIERS);
    expect(DEFAULT_GAME_2048_DIFFICULTY).toBe(DEFAULT_DIFFICULTY);
    expect(DEFAULT_GAME_2048_DIFFICULTY).toBe('normal');
    expect(Object.keys(DIFFICULTY_CONFIGS)).toEqual([...DIFFICULTY_TIERS]);
  });

  it('imports and calls the shared parser instead of a local fallback', () => {
    const source = readFileSync(SOURCE_PATH, 'utf8');
    expect(source).toMatch(/from ['"]\.\.\/\.\.\/share\/difficulty['"]/);
    for (const symbol of ['DEFAULT_DIFFICULTY', 'DIFFICULTY_TIERS', 'parseDifficulty']) {
      expect(source).toMatch(new RegExp(`\\b${symbol}\\b`));
    }
    expect(source).toMatch(
      /DIFFICULTY_CONFIGS\[\s*parseDifficulty\(\s*difficulty\s*\)\s*\]/,
    );
  });

  it.each([
    ['unknown tier', 'insane'],
    ['undefined', undefined],
    ['null', null],
    ['wrong case', 'EASY'],
    ['empty string', ''],
    ['whitespace-padded tier', ' easy '],
    ['number', 1],
    ['object', { difficulty: 'easy' }],
    ['symbol', Symbol('easy')],
  ] as const)('falls back to normal for %s without throwing', (_label, invalid) => {
    expect(() => difficultyConfigFor(invalid)).not.toThrow();
    expect(difficultyConfigFor(invalid)).toBe(DIFFICULTY_CONFIGS.normal);
    expect(difficultyConfigFor(invalid)).toBe(
      DIFFICULTY_CONFIGS[parseDifficulty(invalid)],
    );
  });
});

describe('2048 difficulty engine wiring', () => {
  it('opens easy and normal with two tiles and hard with three for fixed seeds', () => {
    for (const seed of [0, 1, 42, 20_261_206, 4_294_967_295]) {
      for (const tier of TIERS) {
        const engine = new Game2048Engine({
          rng: createSeededRng(seed),
          ...difficultyConfigFor(tier),
        });
        const expected = tier === 'hard' ? 3 : 2;
        expect(tileValues(engine)).toHaveLength(expected);
      }
    }
  });

  it('wires each tier fourChance to the spawned tile value', () => {
    // Each spawn consumes two rolls: the cell index then the tile value.
    const makeEngine = (tier: ChallengeDifficulty, valueRoll: number) => {
      // Roll 0 picks the first empty cell; the value roll decides 2 vs 4.
      const rolls = [0, valueRoll, 0, valueRoll, 0, valueRoll];
      return new Game2048Engine({
        rng: () => rolls.shift() ?? 0,
        ...difficultyConfigFor(tier),
      });
    };

    // 0.03 is below every tier's four chance, so the first tile is a 4.
    for (const tier of TIERS) {
      expect(tileValues(makeEngine(tier, 0.03))[0]).toBe(4);
    }
    // 0.07 falls between easy's 0.05 and normal's 0.1.
    expect(tileValues(makeEngine('easy', 0.07))[0]).toBe(2);
    expect(tileValues(makeEngine('normal', 0.07))[0]).toBe(4);
    expect(tileValues(makeEngine('hard', 0.07))[0]).toBe(4);
    // 0.15 falls between normal's 0.1 and hard's 0.2.
    expect(tileValues(makeEngine('easy', 0.15))[0]).toBe(2);
    expect(tileValues(makeEngine('normal', 0.15))[0]).toBe(2);
    expect(tileValues(makeEngine('hard', 0.15))[0]).toBe(4);
  });
});
