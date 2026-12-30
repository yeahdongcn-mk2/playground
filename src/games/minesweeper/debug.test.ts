import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MINESWEEPER_DEBUG_SEED, resolveDebugSeed } from './debug';

const debugSource = readFileSync(
  join(process.cwd(), 'src', 'games', 'minesweeper', 'debug.ts'),
  'utf8',
);

describe('debug module shared runtime reuse', () => {
  it('delegates seed parsing and fallback to the shared runtime helper', () => {
    expect(debugSource).toMatch(
      /import \{ resolveDebugSeedOrDefault \} from '\.\.\/view-runtime';/,
    );
    expect(debugSource).toContain(
      'resolveDebugSeedOrDefault(raw, MINESWEEPER_DEBUG_SEED)',
    );
    expect(MINESWEEPER_DEBUG_SEED).toBe(1);
    for (const local of ['Number(', '.trim(', 'isFinite(', 'parseInt(']) {
      expect(debugSource, local).not.toContain(local);
    }
  });
});

describe('resolveDebugSeed', () => {
  it('defaults a missing seed to 1', () => {
    // Regression: `Number(null)` is 0, so the old `Number(params.get('seed'))`
    // parsing silently used seed 0 whenever `seed` was omitted.
    expect(resolveDebugSeed(null)).toBe(1);
  });

  it('defaults empty and blank seeds to 1', () => {
    expect(resolveDebugSeed('')).toBe(1);
    expect(resolveDebugSeed('   ')).toBe(1);
  });

  it('defaults non-numeric and non-finite seeds to 1', () => {
    expect(resolveDebugSeed('abc')).toBe(1);
    expect(resolveDebugSeed('Infinity')).toBe(1);
    expect(resolveDebugSeed('-Infinity')).toBe(1);
    expect(resolveDebugSeed('NaN')).toBe(1);
  });

  it('keeps an explicit finite seed, including 0', () => {
    expect(resolveDebugSeed('0')).toBe(0);
    expect(resolveDebugSeed('7')).toBe(7);
    expect(resolveDebugSeed('-3')).toBe(-3);
    expect(resolveDebugSeed(' 7 ')).toBe(7);
  });
});
