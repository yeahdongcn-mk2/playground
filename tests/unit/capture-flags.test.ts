import { describe, expect, it } from 'vitest';
import {
  COMMIT_SHA_PATTERN,
  DEFAULT_COMMIT_FLAG,
  parseCommitFlagValue,
  parseFlagValue,
} from '../../scripts/lib/capture-flags.mjs';

/** A valid product commit: exactly 40 lower-case hex characters. */
const COMMIT = '0123456789abcdef0123456789abcdef01234567';

const USAGE_PATTERN = /Usage: .+ <value> or .+=<value>/;

describe('parseFlagValue', () => {
  it('parses the space-separated form', () => {
    expect(parseFlagValue(['--after-commit', COMMIT], '--after-commit')).toBe(
      COMMIT,
    );
  });

  it('parses the equals form', () => {
    expect(parseFlagValue([`--after-commit=${COMMIT}`], '--after-commit')).toBe(
      COMMIT,
    );
  });

  it('accepts the option name without the leading dashes', () => {
    expect(parseFlagValue(['--after-commit', COMMIT], 'after-commit')).toBe(
      COMMIT,
    );
    expect(parseFlagValue([`--after-commit=${COMMIT}`], 'after-commit')).toBe(
      COMMIT,
    );
  });

  it('returns null when the option is absent', () => {
    expect(
      parseFlagValue(['--before', '--webkit', '--narrow'], '--after-commit'),
    ).toBeNull();
    expect(parseFlagValue([], '--after-commit')).toBeNull();
  });

  it('ignores unknown options and their values', () => {
    expect(
      parseFlagValue(
        [
          '--before',
          '--webkit',
          '--unknown-option',
          '--after-commit',
          COMMIT,
          '--narrow',
        ],
        '--after-commit',
      ),
    ).toBe(COMMIT);
    expect(
      parseFlagValue(
        ['--unknown=value', `--after-commit=${COMMIT}`],
        '--after-commit',
      ),
    ).toBe(COMMIT);
  });

  it('does not match another option that only shares a prefix', () => {
    expect(
      parseFlagValue(
        ['--after-commit-extra', 'not-the-commit', '--after-commit', COMMIT],
        '--after-commit',
      ),
    ).toBe(COMMIT);
  });

  it('keeps the first occurrence of a repeated option', () => {
    expect(
      parseFlagValue(
        ['--after-commit', 'first', '--after-commit', 'second'],
        '--after-commit',
      ),
    ).toBe('first');
    expect(
      parseFlagValue(
        [`--after-commit=first`, '--after-commit', 'second'],
        '--after-commit',
      ),
    ).toBe('first');
    expect(
      parseFlagValue(
        ['--after-commit', 'first', '--after-commit=second'],
        '--after-commit',
      ),
    ).toBe('first');
    expect(
      parseFlagValue(
        ['--after-commit=first', '--after-commit=second'],
        '--after-commit',
      ),
    ).toBe('first');
  });

  it('keeps the whole equals value, including later "=" characters', () => {
    expect(parseFlagValue(['--label=a=b'], '--label')).toBe('a=b');
  });

  it('throws a usage error when the space form has no value', () => {
    expect(() => parseFlagValue(['--before', '--after-commit'], '--after-commit')).toThrow(
      /--after-commit needs a value/,
    );
    expect(() =>
      parseFlagValue(['--after-commit'], '--after-commit'),
    ).toThrow(USAGE_PATTERN);
  });

  it('throws a usage error when the space form is followed by another option', () => {
    expect(() =>
      parseFlagValue(['--after-commit', '--before'], '--after-commit'),
    ).toThrow(/--after-commit needs a value.*"--before"/);
    expect(() =>
      parseFlagValue(
        ['--after-commit', '--after-commit=0123456789abcdef0123456789abcdef01234567'],
        '--after-commit',
      ),
    ).toThrow(/--after-commit needs a value/);
  });

  it('throws a usage error when the value is empty in either form', () => {
    for (const argv of [
      ['--after-commit='],
      ['--after-commit', ''],
      ['--after-commit', '   '],
    ]) {
      expect(
        () => parseFlagValue(argv, '--after-commit'),
        JSON.stringify(argv),
      ).toThrow(/--after-commit must not be empty/);
      expect(
        () => parseFlagValue(argv, '--after-commit'),
        JSON.stringify(argv),
      ).toThrow(USAGE_PATTERN);
    }
  });

  it('treats a single-dash token as a value, not as another option', () => {
    expect(parseFlagValue(['--label', '-x'], '--label')).toBe('-x');
  });
});

describe('parseCommitFlagValue', () => {
  it('reads a valid sha in either form', () => {
    expect(parseCommitFlagValue(['--after-commit', COMMIT])).toBe(COMMIT);
    expect(parseCommitFlagValue([`--after-commit=${COMMIT}`])).toBe(COMMIT);
  });

  it('reads the default option by name', () => {
    expect(DEFAULT_COMMIT_FLAG).toBe('--after-commit');
    expect(parseCommitFlagValue(['--before', '--after-commit', COMMIT])).toBe(
      COMMIT,
    );
  });

  it('reads a custom option name with or without the leading dashes', () => {
    expect(parseCommitFlagValue(['--baseline', COMMIT], '--baseline')).toBe(
      COMMIT,
    );
    expect(parseCommitFlagValue([`--baseline=${COMMIT}`], 'baseline')).toBe(
      COMMIT,
    );
  });

  it('returns null when the option is absent', () => {
    expect(parseCommitFlagValue([])).toBeNull();
    expect(parseCommitFlagValue(['--before'])).toBeNull();
  });

  it('accepts exactly the 40 lower-case hex characters the pattern records', () => {
    expect(COMMIT_SHA_PATTERN.test(COMMIT)).toBe(true);
    for (const value of [
      COMMIT.toUpperCase(),
      COMMIT.slice(0, 39),
      `${COMMIT}0`,
      'g'.repeat(40),
      ` ${COMMIT}`,
      `${COMMIT} `,
      'HEAD',
    ]) {
      expect(() =>
        parseCommitFlagValue([`--after-commit=${value}`]),
        value,
      ).toThrow(/40-character lowercase sha/);
    }
  });

  it('rejects a non-empty value that is not a 40-character lower-case sha', () => {
    const upper = COMMIT.toUpperCase();
    expect(() =>
      parseCommitFlagValue(['--after-commit', upper], '--after-commit'),
    ).toThrow(
      new RegExp(`--after-commit must be a 40-character lowercase sha, got "${upper}"`),
    );
  });

  it('reports missing and empty values as usage errors', () => {
    expect(() => parseCommitFlagValue(['--after-commit'])).toThrow(
      /--after-commit needs a value/,
    );
    expect(() => parseCommitFlagValue(['--after-commit', '--before'])).toThrow(
      /--after-commit needs a value/,
    );
    expect(() => parseCommitFlagValue(['--after-commit='])).toThrow(
      /--after-commit must not be empty/,
    );
  });
});
