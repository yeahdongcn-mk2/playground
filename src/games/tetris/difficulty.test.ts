import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_TIERS,
} from '../../share/difficulty';
import {
  DEFAULT_TETRIS_CONFIG,
  gravityMsForLevel,
  type TetrisConfig,
} from './engine';
import {
  DEFAULT_TETRIS_DIFFICULTY,
  TETRIS_DIFFICULTY_CONFIGS,
  TETRIS_DIFFICULTY_TIERS,
  tetrisConfigForDifficulty,
  type TetrisDifficulty,
  type TetrisDifficultyConfig,
} from './difficulty';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'games', 'tetris', 'difficulty.ts');

const EXPECTED: Record<TetrisDifficulty, TetrisDifficultyConfig> = {
  easy: {
    width: 10,
    height: 20,
    linesPerLevel: 10,
    initialGravityMs: 1100,
    gravityStepMs: 60,
    minGravityMs: 100,
  },
  normal: {
    width: 10,
    height: 20,
    linesPerLevel: 10,
    initialGravityMs: 800,
    gravityStepMs: 70,
    minGravityMs: 80,
  },
  hard: {
    width: 10,
    height: 20,
    linesPerLevel: 10,
    initialGravityMs: 550,
    gravityStepMs: 80,
    minGravityMs: 60,
  },
};

const CONFIG_FIELDS: readonly (keyof TetrisConfig)[] = [
  'width',
  'height',
  'linesPerLevel',
  'initialGravityMs',
  'gravityStepMs',
  'minGravityMs',
];

describe('Tetris difficulty parameter table', () => {
  it('reuses the shared tiers and exposes exactly easy, normal and hard', () => {
    expect(TETRIS_DIFFICULTY_TIERS).toEqual(DIFFICULTY_TIERS);
    expect(Object.keys(TETRIS_DIFFICULTY_CONFIGS).sort()).toEqual([
      'easy',
      'hard',
      'normal',
    ]);
    expect(DEFAULT_TETRIS_DIFFICULTY).toBe(DEFAULT_DIFFICULTY);
    expect(DEFAULT_TETRIS_DIFFICULTY).toBe('normal');
  });

  it('pins every gravity value for each tier', () => {
    for (const tier of TETRIS_DIFFICULTY_TIERS) {
      const config = TETRIS_DIFFICULTY_CONFIGS[tier];
      const expected = EXPECTED[tier];

      expect(config.initialGravityMs).toBe(expected.initialGravityMs);
      expect(config.gravityStepMs).toBe(expected.gravityStepMs);
      expect(config.minGravityMs).toBe(expected.minGravityMs);
    }
  });

  it('keeps width, height and linesPerLevel identical across all tiers', () => {
    for (const tier of TETRIS_DIFFICULTY_TIERS) {
      const config = TETRIS_DIFFICULTY_CONFIGS[tier];

      expect(config.width).toBe(10);
      expect(config.height).toBe(20);
      expect(config.linesPerLevel).toBe(10);
      expect(config.width).toBe(DEFAULT_TETRIS_CONFIG.width);
      expect(config.height).toBe(DEFAULT_TETRIS_CONFIG.height);
      expect(config.linesPerLevel).toBe(DEFAULT_TETRIS_CONFIG.linesPerLevel);
    }
  });

  it('matches the default Tetris config field for field on normal', () => {
    const normal = tetrisConfigForDifficulty('normal');

    expect(normal).toEqual(DEFAULT_TETRIS_CONFIG);
    expect(Object.keys(normal).sort()).toEqual(
      Object.keys(DEFAULT_TETRIS_CONFIG).sort(),
    );
    for (const field of CONFIG_FIELDS) {
      expect(normal[field]).toBe(DEFAULT_TETRIS_CONFIG[field]);
    }
  });

  it('resolves the matching config for each valid tier', () => {
    for (const tier of TETRIS_DIFFICULTY_TIERS) {
      expect(tetrisConfigForDifficulty(tier)).toBe(
        TETRIS_DIFFICULTY_CONFIGS[tier],
      );
      expect(tetrisConfigForDifficulty(tier)).toEqual(EXPECTED[tier]);
    }
  });

  it('feeds the engine initial gravity and floor for each tier', () => {
    for (const tier of TETRIS_DIFFICULTY_TIERS) {
      const config = tetrisConfigForDifficulty(tier);

      expect(gravityMsForLevel(1, config)).toBe(config.initialGravityMs);
      expect(gravityMsForLevel(999, config)).toBe(config.minGravityMs);
    }
  });

  it('falls back to normal for invalid difficulty values without throwing', () => {
    const invalid: readonly unknown[] = [
      undefined,
      null,
      '',
      ' ',
      'EASY',
      'Normal',
      'HARD',
      ' easy',
      'hard ',
      'medium',
      'insane',
      0,
      1,
      NaN,
      Infinity,
      true,
      false,
      {},
      [],
      ['easy'],
      { difficulty: 'hard' },
      Symbol('hard'),
      () => 'easy',
    ];

    for (const value of invalid) {
      expect(() => tetrisConfigForDifficulty(value)).not.toThrow();
      expect(tetrisConfigForDifficulty(value)).toBe(
        TETRIS_DIFFICULTY_CONFIGS.normal,
      );
    }
  });

  it('freezes the table, every tier entry and every returned config', () => {
    expect(Object.isFrozen(TETRIS_DIFFICULTY_CONFIGS)).toBe(true);

    for (const tier of TETRIS_DIFFICULTY_TIERS) {
      const config = TETRIS_DIFFICULTY_CONFIGS[tier];
      expect(Object.isFrozen(config)).toBe(true);
      expect(Object.isFrozen(tetrisConfigForDifficulty(tier))).toBe(true);

      const mutable = config as {
        -readonly [K in keyof TetrisDifficultyConfig]: TetrisDifficultyConfig[K];
      };
      expect(() => {
        mutable.initialGravityMs = 1;
      }).toThrow(TypeError);
      expect(config.initialGravityMs).toBe(EXPECTED[tier].initialGravityMs);
    }

    const easyBefore = TETRIS_DIFFICULTY_CONFIGS.easy;
    const mutableTable = TETRIS_DIFFICULTY_CONFIGS as unknown as Record<
      string,
      TetrisDifficultyConfig
    >;
    expect(() => {
      mutableTable.easy = EXPECTED.hard;
    }).toThrow(TypeError);
    expect(TETRIS_DIFFICULTY_CONFIGS.easy).toBe(easyBefore);
    expect(TETRIS_DIFFICULTY_CONFIGS.easy).toEqual(EXPECTED.easy);
  });
});

describe('Tetris difficulty module purity', () => {
  it('imports only the shared difficulty module and touches no DOM', () => {
    const source = readFileSync(SOURCE_PATH, 'utf8');

    expect(source).not.toMatch(/\b(?:window|document)\b/);
    const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );
    expect(imports).toEqual(['../../share/difficulty']);
    expect(source).not.toMatch(
      /from\s+['"]\.\/(?:engine|scene|view|tetris-view)['"]/,
    );
  });
});
