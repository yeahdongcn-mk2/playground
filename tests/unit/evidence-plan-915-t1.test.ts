import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';

/**
 * Parameter contract for `evidence/plan-915-t1/capture.mjs`.
 *
 * The capture script used to read `--after-commit` with a local `flagValue`
 * helper that only understood the space-separated form, so
 * `--after-commit=<sha>` was silently ignored and the explicit After commit
 * fell back to git HEAD / the prepared marker. Issue #997 moved every capture
 * script onto the shared `parseCommitFlagValue`; these cases pin that wiring
 * for the #915 t1 lane.
 *
 * The child processes below abort during argument parsing or in the
 * `--print-capture-targets` branch, both of which happen before the Before tree
 * is prepared or a Vite build starts. They never need Docker, git or a browser.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT_PATH = join(ROOT, 'evidence', 'plan-915-t1', 'capture.mjs');
const SCRIPT_NAME = 'evidence/plan-915-t1/capture.mjs';
const DEFAULT_PREVIEW_PORT = 4212;

/** Any syntactically valid 40-character lower-case sha fixture. */
const AFTER_COMMIT = '0123456789abcdef0123456789abcdef01234567';

/**
 * Per-spawn timeout for `runCaptureScript` children, each of which imports the
 * capture script (and Playwright) from disk. It stays below every explicit
 * Vitest budget so a hung child is killed and reported with its own error
 * instead of an opaque "Test timed out".
 */
const SPAWN_CHILD_TIMEOUT_MS = 30_000;

/** Concurrent-load headroom added on top of each case's worst-case spawn time. */
const SPAWN_CASE_HEADROOM_MS = 60_000;

/**
 * Worst-case serial `runCaptureScript` starts per case (Issue #2025):
 * - after-commit forms: 8 (declaration, both accepted spellings, both
 *   malformed spellings, empty value, missing value and bare flag)
 * - declaration/webkit options: 4 (declaration plus the three flag orders)
 * - preview port pair: 2 (overflowing pair and 65534 pair)
 */
const AFTER_COMMIT_CASE_SERIAL_SPAWNS = 8;
const AFTER_COMMIT_CASE_MINIMUM_TIMEOUT_MS =
  AFTER_COMMIT_CASE_SERIAL_SPAWNS * SPAWN_CHILD_TIMEOUT_MS;
const AFTER_COMMIT_CASE_TIMEOUT_MS = 300_000;

const WEBKIT_OPTIONS_CASE_SERIAL_SPAWNS = 4;
const WEBKIT_OPTIONS_CASE_MINIMUM_TIMEOUT_MS =
  WEBKIT_OPTIONS_CASE_SERIAL_SPAWNS * SPAWN_CHILD_TIMEOUT_MS;
const WEBKIT_OPTIONS_CASE_TIMEOUT_MS = 180_000;

const PREVIEW_PORT_CASE_SERIAL_SPAWNS = 2;
const PREVIEW_PORT_CASE_MINIMUM_TIMEOUT_MS =
  PREVIEW_PORT_CASE_SERIAL_SPAWNS * SPAWN_CHILD_TIMEOUT_MS;
const PREVIEW_PORT_CASE_TIMEOUT_MS = 120_000;

interface ScriptResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Real `runCaptureScript` children started so far, across all cases. */
let captureScriptSpawns = 0;

/**
 * Guard an explicit Vitest budget for a spawn case: it must cover every serial
 * child spawn in the worst case plus concurrent-load headroom and stay above
 * the per-spawn timeout.
 */
function expectSpawnCaseBudget(budgetMs: number, minimumMs: number): void {
  expect(SPAWN_CASE_HEADROOM_MS).toBeGreaterThan(0);
  expect(budgetMs).toBeGreaterThanOrEqual(minimumMs + SPAWN_CASE_HEADROOM_MS);
  expect(budgetMs).toBeGreaterThan(minimumMs);
  expect(budgetMs).toBeGreaterThan(SPAWN_CHILD_TIMEOUT_MS);
}

function runCaptureScript(
  args: readonly string[],
  envOverrides: NodeJS.ProcessEnv = {},
): ScriptResult {
  captureScriptSpawns += 1;
  const result = spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: SPAWN_CHILD_TIMEOUT_MS,
    // Every case must abort in argument parsing, the declaration branch or the
    // port guard before any build. Neutralise the documented repro environment
    // and let the port-boundary case override it with a controlled Before
    // fixture, so a parsing regression can never fall through to preparing a
    // real Before tree, running two Vite builds and overwriting the committed
    // evidence.
    env: {
      ...process.env,
      BEFORE_ROOT: join(ROOT, '.plan', 'plan-915-t1-before-missing'),
      PREVIEW_PORT: '',
      ...envOverrides,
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

describe('evidence/plan-915-t1 capture flag parsing', () => {
  it('accepts both --after-commit forms and rejects bad values before any build', () => {
    expectSpawnCaseBudget(
      AFTER_COMMIT_CASE_TIMEOUT_MS,
      AFTER_COMMIT_CASE_MINIMUM_TIMEOUT_MS,
    );
    const spawnsBefore = captureScriptSpawns;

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

    const malformedEquals = runCaptureScript(['--after-commit=not-a-sha']);
    expect(malformedEquals.status, '非法等号值必须非零退出').toBe(1);
    expect(malformedEquals.stderr).toContain('40-character lowercase sha');
    expect(malformedEquals.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );

    const malformedSpace = runCaptureScript([
      '--after-commit',
      'not-a-sha',
      '--print-capture-targets',
    ]);
    expect(malformedSpace.status, '非法空格值必须非零退出').toBe(1);
    expect(malformedSpace.stderr).toContain('40-character lowercase sha');
    expect(
      malformedSpace.stdout,
      '解析失败时不能打印目标声明',
    ).not.toContain('"script"');
    expect(malformedSpace.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );

    const empty = runCaptureScript(['--after-commit=']);
    expect(empty.status, '空等号值必须非零退出').toBe(1);
    expect(empty.stderr).toContain('must not be empty');
    expect(empty.stdout, '失败必须发生在构建开始前').not.toContain('building');

    const missingValue = runCaptureScript([
      '--after-commit',
      '--print-capture-targets',
    ]);
    expect(missingValue.status, '不能把 --print-capture-targets 当成值').toBe(1);
    expect(missingValue.stderr).toContain('followed by the option');
    expect(
      missingValue.stdout,
      '解析失败时不能打印目标声明',
    ).not.toContain('"script"');
    expect(missingValue.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );

    // A bare flag at the end of argv has no following option at all.
    const bareFlag = runCaptureScript(['--after-commit']);
    expect(bareFlag.status, '裸 --after-commit 必须非零退出').toBe(1);
    expect(bareFlag.stderr).toContain('needs a value');
    expect(bareFlag.stdout).not.toContain('building');

    // Pin the runtime start count the explicit budget above is derived from.
    expect(captureScriptSpawns - spawnsBefore).toBe(
      AFTER_COMMIT_CASE_SERIAL_SPAWNS,
    );
  }, AFTER_COMMIT_CASE_TIMEOUT_MS);

  it('keeps the existing --print-capture-targets and --webkit options working', () => {
    expectSpawnCaseBudget(
      WEBKIT_OPTIONS_CASE_TIMEOUT_MS,
      WEBKIT_OPTIONS_CASE_MINIMUM_TIMEOUT_MS,
    );
    const spawnsBefore = captureScriptSpawns;
    const declaration = runCaptureScript(['--print-capture-targets']);
    expect(JSON.parse(declaration.stdout)).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: DEFAULT_PREVIEW_PORT,
    });

    // `--webkit` selects the capture engine at runtime and takes no value, so
    // it may appear before or after the declaration flag. The declaration
    // branch runs first and must still exit 0 with the desktop target and the
    // script's own default preview port.
    for (const args of [
      ['--print-capture-targets', '--webkit'],
      ['--webkit', '--print-capture-targets'],
      [
        '--after-commit',
        AFTER_COMMIT,
        '--print-capture-targets',
        '--webkit',
      ],
    ]) {
      const result = runCaptureScript(args);
      expect(result.status, `${args.join(' ')} 必须正常退出`).toBe(0);
      expect(result.stderr).toBe('');
      expect(JSON.parse(result.stdout)).toEqual({
        script: SCRIPT_NAME,
        targets: ['desktop'],
        previewPort: DEFAULT_PREVIEW_PORT,
      });
    }
    expect(captureScriptSpawns - spawnsBefore).toBe(
      WEBKIT_OPTIONS_CASE_SERIAL_SPAWNS,
    );
  }, WEBKIT_OPTIONS_CASE_TIMEOUT_MS);

  it('routes --after-commit through the shared parser and keeps the fallback', () => {
    const script = readFileSync(SCRIPT_PATH, 'utf8');

    // The local helper would silently ignore the equals form again.
    expect(script).toContain(
      "import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs'",
    );
    expect(script).not.toMatch(/function\s+flagValue\b/);
    expect(script).not.toContain("flagValue('--after-commit')");
    expect(script).not.toMatch(/ARGS\.indexOf/);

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
    // runs without git. A non-null value is already a validated sha, so it must
    // not be re-checked in a way that could silently fall back.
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
    expect(
      afterCommitBody,
      '非空值已是合法 sha，不得再校验后静默回落',
    ).not.toMatch(/\.test\(AFTER_COMMIT_ARG\)/);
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

describe('evidence/plan-915-t1 preview port pair guard', () => {
  it(
    'rejects an overflowing PREVIEW_PORT pair before side effects and accepts 65534',
    () => {
      expectSpawnCaseBudget(
        PREVIEW_PORT_CASE_TIMEOUT_MS,
        PREVIEW_PORT_CASE_MINIMUM_TIMEOUT_MS,
      );
      const spawnsBefore = captureScriptSpawns;
      const temp = mkdtempSync(join(tmpdir(), 'plan-915-t1-port-guard-'));
      const existingBefore = join(temp, 'existing-before');
      mkdirSync(existingBefore);
      writeFileSync(
        join(existingBefore, 'package.json'),
        '{"name":"plan-915-t1-before-fixture"}\n',
      );
      try {
        const overflow = runCaptureScript([], {
          PREVIEW_PORT: '65535',
          BEFORE_ROOT: existingBefore,
        });
        expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
        expect(overflow.stderr).toContain('PREVIEW_PORT');
        expect(overflow.stderr).toContain('1..65535');
        expect(overflow.stderr).toContain('paired port 65536');
        expect(
          overflow.stderr,
          '端口校验必须先于 Before 树准备',
        ).not.toContain('Before worktree');
        expect(overflow.stdout, '失败必须发生在构建开始前').not.toContain(
          'building',
        );
        expect(
          existsSync(join(existingBefore, 'node_modules')),
          '端口校验失败时不能改动已存在的 Before 树',
        ).toBe(false);
        expect(
          readFileSync(join(existingBefore, 'package.json'), 'utf8'),
          '端口校验失败时不能改写 Before 树文件',
        ).toBe('{"name":"plan-915-t1-before-fixture"}\n');

        const highestAcceptable = runCaptureScript([], {
          PREVIEW_PORT: '65534',
          BEFORE_ROOT: join(temp, 'missing-before'),
        });
        expect(highestAcceptable.status).toBe(1);
        expect(highestAcceptable.stderr).not.toContain('Invalid PREVIEW_PORT');
        // Reaching tree preparation proves the 65534/65535 pair passed the
        // port guard; the deliberately missing tree stops before any build.
        expect(
          highestAcceptable.stderr,
          '65534/65535 必须通过端口校验',
        ).toContain('Before worktree');
        expect(
          highestAcceptable.stdout,
          '失败必须发生在构建开始前',
        ).not.toContain('building');
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }

      const source = readFileSync(SCRIPT_PATH, 'utf8');
      expect(source, '必须复用共享配对端口解析').toMatch(
        /const \{\s*port: AFTER_PORT,\s*pairedPort: BEFORE_PORT\s*\} =\s*parsePreviewPortPair\(\s*process\.env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/,
      );
      expect(source, '不能再用单端口解析后手动 +1').not.toContain(
        'parsePreviewPort(',
      );
      expect(source).not.toContain('AFTER_PORT + 1');
      expect(source).toContain('previewPort: AFTER_PORT,');
      expect(source).toContain('beforePort: BEFORE_PORT,');

      // The pair guard must run before preparing or starting any preview.
      const parseAt = source.indexOf('parsePreviewPortPair(');
      const prepareAt = source.indexOf('prepareBeforeRoot(beforeRoot)');
      const firstBuildAt = source.indexOf('buildTree(beforeRoot');
      const firstStartAt = source.indexOf('startPreview(beforeRoot, BEFORE_PORT)');
      expect(parseAt).toBeGreaterThanOrEqual(0);
      expect(prepareAt).toBeGreaterThan(parseAt);
      expect(firstBuildAt).toBeGreaterThan(parseAt);
      expect(firstStartAt).toBeGreaterThan(prepareAt);

      // Pin the runtime start count the explicit budget above is derived from.
      expect(captureScriptSpawns - spawnsBefore).toBe(
        PREVIEW_PORT_CASE_SERIAL_SPAWNS,
      );
    },
    PREVIEW_PORT_CASE_TIMEOUT_MS,
  );
});
