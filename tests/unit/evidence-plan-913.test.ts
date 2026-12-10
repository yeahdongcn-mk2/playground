import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';

/**
 * Parameter contract for `evidence/plan-913/capture-records-export.mjs`.
 *
 * The capture script used to read `--after-commit` with a local `flagValue`
 * helper that only understood the space-separated form, so
 * `--after-commit=<sha>` was silently ignored and a malformed value could reach
 * the build. Issue #997 moved every capture script onto the shared
 * `parseCommitFlagValue`; these cases pin that wiring for the #913 lane.
 *
 * The child processes below abort during argument parsing or in the
 * `--print-capture-targets` branch, both of which happen before the Before tree
 * is prepared or a Vite build starts. They never need Docker, git or a browser.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT_PATH = join(
  ROOT,
  'evidence',
  'plan-913',
  'capture-records-export.mjs',
);
const SCRIPT_NAME = 'evidence/plan-913/capture-records-export.mjs';
const DEFAULT_PREVIEW_PORT = 4210;

/** Any syntactically valid 40-character lower-case sha fixture. */
const AFTER_COMMIT = '0123456789abcdef0123456789abcdef01234567';

/**
 * Explicit budget for the spawn cases: seven children serially import the
 * capture script (and Playwright) from disk, which can exceed the Vitest
 * default on a loaded host.
 */
const SPAWN_CASE_TIMEOUT_MS = 60_000;

interface ScriptResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function runCaptureScript(args: readonly string[]): ScriptResult {
  const result = spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
    // Every case must abort in argument parsing or the declaration branch.
    // Neutralise the documented repro environment so a parsing regression can
    // never fall through to preparing a real Before tree, running two Vite
    // builds and overwriting the committed evidence.
    env: {
      ...process.env,
      BEFORE_ROOT: join(ROOT, '.plan', 'plan-913-before-missing'),
      PREVIEW_PORT: '',
    },
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

describe('evidence/plan-913 capture flag parsing', () => {
  it('accepts both --after-commit forms and rejects bad values before any build', () => {
    // The shared parser resolves both spellings to the same value.
    expect(parseCommitFlagValue(['--after-commit', AFTER_COMMIT])).toBe(
      AFTER_COMMIT,
    );
    expect(parseCommitFlagValue([`--after-commit=${AFTER_COMMIT}`])).toBe(
      AFTER_COMMIT,
    );

    // `--print-capture-targets` exits before the Before tree is prepared, so
    // the real script can compare the two accepted forms without a build.
    const declaration = runCaptureScript(['--print-capture-targets']);
    expect(declaration.status, '--print-capture-targets 必须正常退出').toBe(0);
    expect(declaration.stderr).toBe('');
    expect(JSON.parse(declaration.stdout)).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: DEFAULT_PREVIEW_PORT,
    });
    expect(declaration.stdout, '声明模式不应触发构建').not.toContain('building');

    const space = runCaptureScript([
      '--after-commit',
      AFTER_COMMIT,
      '--print-capture-targets',
    ]);
    const equals = runCaptureScript([
      `--after-commit=${AFTER_COMMIT}`,
      '--print-capture-targets',
    ]);
    expect(space.status, '空格形式应被接受').toBe(0);
    expect(equals.status, '等号形式应被接受').toBe(0);
    expect(equals.stdout, '两种取值形式必须等价').toBe(space.stdout);
    expect(space.stdout).toContain(SCRIPT_NAME);
    for (const result of [space, equals]) {
      expect(result.stdout, '合法提交不应触发构建').not.toContain('building');
    }

    const malformed = runCaptureScript(['--after-commit=not-a-sha']);
    expect(malformed.status, '非法等号值必须非零退出').toBe(1);
    expect(malformed.stderr).toContain('40-character lowercase sha');
    expect(malformed.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );

    const empty = runCaptureScript(['--after-commit=']);
    expect(empty.status, '空等号值必须非零退出').toBe(1);
    expect(empty.stderr).toContain('must not be empty');
    expect(empty.stdout, '失败必须发生在构建开始前').not.toContain('building');

    const missingValue = runCaptureScript(['--after-commit']);
    expect(missingValue.status, '只给 --after-commit 必须非零退出').toBe(1);
    expect(missingValue.stderr).toContain('needs a value');
    expect(missingValue.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );

    // The declaration flag is an option, never the value of a flag before it.
    const swallowedPrintFlag = runCaptureScript([
      '--after-commit',
      '--print-capture-targets',
    ]);
    expect(
      swallowedPrintFlag.status,
      '不能把 --print-capture-targets 当成值',
    ).toBe(1);
    expect(swallowedPrintFlag.stderr).toContain('followed by the option');
    expect(
      swallowedPrintFlag.stdout,
      '解析失败时不能打印目标声明',
    ).not.toContain('"script"');
    expect(
      swallowedPrintFlag.stdout,
      '失败必须发生在构建开始前',
    ).not.toContain('building');
  }, SPAWN_CASE_TIMEOUT_MS);

  it('routes --after-commit through the shared parser and keeps the fallback', () => {
    const script = readFileSync(SCRIPT_PATH, 'utf8');

    // The local helper would silently ignore the equals form again.
    expect(script).toContain(
      "import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs'",
    );
    expect(script).not.toMatch(/function\s+flagValue\b/);
    expect(script).not.toContain("flagValue('--after-commit')");
    expect(script).not.toContain("indexOf('--after-commit')");

    // The one assignment must be the shared parser's result; a validation-only
    // call plus a second ad-hoc read would still ignore the equals form.
    expect(script).toContain(
      'const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);',
    );
    expect(
      script.match(/AFTER_COMMIT_ARG\s*=/g) ?? [],
      'AFTER_COMMIT_ARG 只能赋值一次',
    ).toHaveLength(1);

    // Parsing happens before the declaration branch and before any build, so a
    // malformed explicit value cannot be mistaken for "the option was absent".
    const parseIndex = script.indexOf('parseCommitFlagValue(ARGS)');
    const printIndex = script.indexOf('isPrintCaptureTargetsRequested(ARGS)');
    const firstBuild = script.indexOf('buildTree(beforeRoot');
    expect(parseIndex, '缺少 parseCommitFlagValue(ARGS)').toBeGreaterThanOrEqual(
      0,
    );
    expect(parseIndex, '必须先解析再处理声明模式').toBeLessThan(printIndex);
    expect(parseIndex, '必须早于任何构建').toBeLessThan(firstBuild);

    // `afterCommit()` adopts the parsed value and only falls back when the
    // option is absent: git HEAD first, then the prepared marker for container
    // runs without git.
    const afterCommitStart = script.indexOf('function afterCommit()');
    const afterCommitEnd = script.indexOf('async function capturePhase');
    expect(afterCommitStart, '缺少 afterCommit()').toBeGreaterThanOrEqual(0);
    expect(afterCommitEnd, '缺少 capturePhase()').toBeGreaterThan(
      afterCommitStart,
    );
    const afterCommitBody = script.slice(afterCommitStart, afterCommitEnd);
    const adoptIndex = afterCommitBody.indexOf('return AFTER_COMMIT_ARG');
    const gitFallbackIndex = afterCommitBody.indexOf(
      "execFileSync('git', ['rev-parse', 'HEAD']",
    );
    const markerFallbackIndex = afterCommitBody.indexOf('AFTER_COMMIT_FILE');
    expect(afterCommitBody).toContain('AFTER_COMMIT_ARG !== null');
    expect(adoptIndex, '缺少显式参数的采用分支').toBeGreaterThanOrEqual(0);
    expect(gitFallbackIndex, '缺少 git HEAD 回退').toBeGreaterThanOrEqual(0);
    expect(
      adoptIndex,
      '显式参数必须在任何回退之前被采用',
    ).toBeLessThan(gitFallbackIndex);
    expect(
      markerFallbackIndex,
      'marker 回退必须晚于 git HEAD 回退',
    ).toBeGreaterThan(gitFallbackIndex);
  });
});
