import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIFFICULTY,
  DIFFICULTY_TIERS,
} from '../../share/difficulty';
import { DEFAULT_BREAKOUT_CONFIG, type BreakoutConfig } from './engine';
import {
  applyBreakoutDifficulty,
  BREAKOUT_DIFFICULTY_CONFIGS,
  BREAKOUT_DIFFICULTY_TIERS,
  breakoutConfigForDifficulty,
  DEFAULT_BREAKOUT_DIFFICULTY,
  type BreakoutDifficulty,
  type BreakoutDifficultyConfig,
} from './difficulty';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'games', 'breakout', 'difficulty.ts');

const EXPECTED: Record<BreakoutDifficulty, BreakoutDifficultyConfig> = {
  easy: {
    lives: 5,
    paddleWidth: 128,
    ballSpeed: 280,
    ballSpeedGain: 30,
    maxBallSpeed: 600,
  },
  normal: {
    lives: 3,
    paddleWidth: 96,
    ballSpeed: 320,
    ballSpeedGain: 40,
    maxBallSpeed: 680,
  },
  hard: {
    lives: 2,
    paddleWidth: 72,
    ballSpeed: 380,
    ballSpeedGain: 50,
    maxBallSpeed: 760,
  },
};

const DIFFICULTY_FIELDS: readonly (keyof BreakoutDifficultyConfig)[] = [
  'lives',
  'paddleWidth',
  'ballSpeed',
  'ballSpeedGain',
  'maxBallSpeed',
];

describe('Breakout difficulty parameter table', () => {
  it('reuses the shared tiers and exposes exactly easy, normal and hard', () => {
    expect(BREAKOUT_DIFFICULTY_TIERS).toEqual(DIFFICULTY_TIERS);
    expect(Object.keys(BREAKOUT_DIFFICULTY_CONFIGS).sort()).toEqual([
      'easy',
      'hard',
      'normal',
    ]);
    expect(DEFAULT_BREAKOUT_DIFFICULTY).toBe(DEFAULT_DIFFICULTY);
    expect(DEFAULT_BREAKOUT_DIFFICULTY).toBe('normal');
  });

  it('pins every difficulty parameter for each tier', () => {
    for (const tier of BREAKOUT_DIFFICULTY_TIERS) {
      const config = BREAKOUT_DIFFICULTY_CONFIGS[tier];
      const expected = EXPECTED[tier];

      expect(config.lives).toBe(expected.lives);
      expect(config.paddleWidth).toBe(expected.paddleWidth);
      expect(config.ballSpeed).toBe(expected.ballSpeed);
      expect(config.ballSpeedGain).toBe(expected.ballSpeedGain);
      expect(config.maxBallSpeed).toBe(expected.maxBallSpeed);
      expect(Object.keys(config).sort()).toEqual([...DIFFICULTY_FIELDS].sort());
    }
  });

  it('matches the default Breakout config field for field on normal', () => {
    const normal = breakoutConfigForDifficulty('normal');

    expect(normal).toEqual(EXPECTED.normal);
    expect(Object.keys(normal).sort()).toEqual([...DIFFICULTY_FIELDS].sort());
    for (const field of DIFFICULTY_FIELDS) {
      expect(normal[field]).toBe(DEFAULT_BREAKOUT_CONFIG[field]);
    }
  });

  it('resolves the matching config for each valid tier', () => {
    for (const tier of BREAKOUT_DIFFICULTY_TIERS) {
      expect(breakoutConfigForDifficulty(tier)).toBe(
        BREAKOUT_DIFFICULTY_CONFIGS[tier],
      );
      expect(breakoutConfigForDifficulty(tier)).toEqual(EXPECTED[tier]);
    }
  });

  it('applies tier overrides to the default config without changing other fields', () => {
    for (const tier of BREAKOUT_DIFFICULTY_TIERS) {
      const merged = applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, tier);
      const expected: BreakoutConfig = {
        ...DEFAULT_BREAKOUT_CONFIG,
        ...EXPECTED[tier],
      };

      expect(merged).toEqual(expected);
      expect(Object.isFrozen(merged)).toBe(true);
      for (const field of DIFFICULTY_FIELDS) {
        expect(merged[field]).toBe(EXPECTED[tier][field]);
      }
      expect(merged.width).toBe(DEFAULT_BREAKOUT_CONFIG.width);
      expect(merged.height).toBe(DEFAULT_BREAKOUT_CONFIG.height);
      expect(merged.paddleHeight).toBe(DEFAULT_BREAKOUT_CONFIG.paddleHeight);
      expect(merged.brickColumns).toBe(DEFAULT_BREAKOUT_CONFIG.brickColumns);
      expect(merged.brickRows).toBe(DEFAULT_BREAKOUT_CONFIG.brickRows);
      expect(merged.scorePerBrick).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick);
    }
  });

  it('keeps the base object untouched and overlays onto a custom base', () => {
    const base = { ...DEFAULT_BREAKOUT_CONFIG, paddleWidth: 120, lives: 7 };
    const merged = applyBreakoutDifficulty(base, 'hard');

    expect(base.paddleWidth).toBe(120);
    expect(base.lives).toBe(7);
    expect(merged.paddleWidth).toBe(72);
    expect(merged.lives).toBe(2);
    expect(merged.ballSpeed).toBe(380);
    expect(merged.ballSpeedGain).toBe(50);
    expect(merged.maxBallSpeed).toBe(760);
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
      expect(() => breakoutConfigForDifficulty(value)).not.toThrow();
      expect(breakoutConfigForDifficulty(value)).toBe(
        BREAKOUT_DIFFICULTY_CONFIGS.normal,
      );
      expect(applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, value)).toEqual({
        ...DEFAULT_BREAKOUT_CONFIG,
        ...EXPECTED.normal,
      });
    }
  });

  it('freezes the table, every tier entry and every returned config', () => {
    expect(Object.isFrozen(BREAKOUT_DIFFICULTY_CONFIGS)).toBe(true);

    for (const tier of BREAKOUT_DIFFICULTY_TIERS) {
      const config = BREAKOUT_DIFFICULTY_CONFIGS[tier];
      expect(Object.isFrozen(config)).toBe(true);
      expect(Object.isFrozen(breakoutConfigForDifficulty(tier))).toBe(true);

      const mutable = config as {
        -readonly [K in keyof BreakoutDifficultyConfig]: BreakoutDifficultyConfig[K];
      };
      expect(() => {
        mutable.lives = 1;
      }).toThrow(TypeError);
      expect(config.lives).toBe(EXPECTED[tier].lives);
    }

    const mutableTable = BREAKOUT_DIFFICULTY_CONFIGS as unknown as Record<
      string,
      BreakoutDifficultyConfig
    >;
    expect(() => {
      mutableTable.easy = EXPECTED.hard;
    }).toThrow(TypeError);
    expect(BREAKOUT_DIFFICULTY_CONFIGS.easy).toEqual(EXPECTED.easy);
  });
});

describe('Breakout difficulty module purity', () => {
  it('imports only the shared difficulty module and touches no DOM', () => {
    const source = readFileSync(SOURCE_PATH, 'utf8');

    expect(source).not.toMatch(/\b(?:window|document)\b/);
    const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );
    expect(imports).toEqual(['../../share/difficulty']);
    expect(source).not.toMatch(
      /from\s+['"]\.\/(?:engine|scene|view|breakout-view)['"]/,
    );
  });
});
