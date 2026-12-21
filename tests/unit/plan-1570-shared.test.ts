import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PLAN_1570_CAPTURE_ENVIRONMENT,
  PLAN_1570_CAPTURE_SETTINGS,
  Plan1570CaptureError,
  createAssertionRecorder,
} from '../../scripts/lib/plan-1570-shared.mjs';

const SHARED_MODULE_PATH = fileURLToPath(
  new URL('../../scripts/lib/plan-1570-shared.mjs', import.meta.url),
);

function catchCaptureError(run: () => void): Plan1570CaptureError {
  try {
    run();
  } catch (error) {
    if (error instanceof Plan1570CaptureError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected Plan1570CaptureError');
}

function countQuotedLiteral(source: string, literal: string): number {
  const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return source.match(new RegExp(`['"]${escaped}['"]`, 'g'))?.length ?? 0;
}

describe('plan-1570 shared capture contract', () => {
  it('exports the frozen fixed capture settings and report environment', () => {
    expect(PLAN_1570_CAPTURE_SETTINGS).toEqual({
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezoneId: 'UTC',
    });
    expect(PLAN_1570_CAPTURE_ENVIRONMENT).toEqual({
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(Object.isFrozen(PLAN_1570_CAPTURE_SETTINGS)).toBe(true);
    expect(Object.isFrozen(PLAN_1570_CAPTURE_ENVIRONMENT)).toBe(true);
    expect(
      Reflect.set(PLAN_1570_CAPTURE_SETTINGS, 'colorScheme', 'light'),
    ).toBe(false);
    expect(Reflect.set(PLAN_1570_CAPTURE_ENVIRONMENT, 'theme', 'light')).toBe(
      false,
    );
    expect(PLAN_1570_CAPTURE_SETTINGS.colorScheme).toBe('dark');
    expect(PLAN_1570_CAPTURE_ENVIRONMENT.theme).toBe('dark');
  });

  it('derives the report environment from the settings field by field', () => {
    expect(PLAN_1570_CAPTURE_ENVIRONMENT.theme).toBe(
      PLAN_1570_CAPTURE_SETTINGS.colorScheme,
    );
    expect(PLAN_1570_CAPTURE_ENVIRONMENT.reducedMotion).toBe(
      PLAN_1570_CAPTURE_SETTINGS.reducedMotion,
    );
    expect(PLAN_1570_CAPTURE_ENVIRONMENT.locale).toBe(
      PLAN_1570_CAPTURE_SETTINGS.locale,
    );
    expect(PLAN_1570_CAPTURE_ENVIRONMENT.timezone).toBe(
      PLAN_1570_CAPTURE_SETTINGS.timezoneId,
    );
  });

  it('defines each fixed environment literal exactly once in the module', () => {
    const source = readFileSync(SHARED_MODULE_PATH, 'utf8');
    for (const literal of ['dark', 'reduce', 'zh-CN', 'UTC']) {
      expect(countQuotedLiteral(source, literal)).toBe(1);
    }
  });

  it('records passing assertions in call order', () => {
    const { assert, assertions } = createAssertionRecorder('after 320x640');
    expect(assertions).toEqual([]);
    assert('first', true);
    assert('second', 1, 'detail');
    assert('third', 'non-empty');
    expect(assertions).toEqual(['first', 'second', 'third']);
  });

  it('throws the shared error type with label, name and detail without recording on failure', () => {
    const { assert, assertions } = createAssertionRecorder('after 320x640');
    assert('one', true);
    expect(() => assert('two', false, 'why')).toThrow(
      'after 320x640: two failed (why)',
    );
    expect(assertions).toEqual(['one']);
    const error = catchCaptureError(() =>
      assert('three', false, 'still broken'),
    );
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('Plan1570CaptureError');
    expect(error.message).toBe('after 320x640: three failed (still broken)');
    expect(assertions).toEqual(['one']);
    assert('four', true);
    expect(assertions).toEqual(['one', 'four']);
  });

  it('omits the detail parentheses when no detail is supplied', () => {
    const { assert, assertions } = createAssertionRecorder('before 1440x1000');
    const withUndefined = catchCaptureError(() => assert('bad', false));
    expect(withUndefined).toBeInstanceOf(Plan1570CaptureError);
    expect(withUndefined.message).toBe('before 1440x1000: bad failed');
    const withEmptyDetail = catchCaptureError(() =>
      assert('also-bad', false, ''),
    );
    expect(withEmptyDetail.message).toBe('before 1440x1000: also-bad failed');
    expect(assertions).toEqual([]);
    expect(createAssertionRecorder('one').assertions).not.toBe(
      createAssertionRecorder('two').assertions,
    );
  });
});
