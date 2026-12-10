import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Behaviour guards for `evidence/plan-904-t1/capture.mjs`'s `--after-commit`
 * wiring (Issue #997).
 *
 * The capture script used to carry a local `flagValue(name)` helper that only
 * understood the space-separated form, so `--after-commit=<sha>` was silently
 * ignored and the After report could fall back to `git rev-parse HEAD`. These
 * tests run the real script as a child process and require both forms to reach
 * the shared parser, while malformed, empty and bare invocations exit non-zero
 * before any build starts.
 */

/** Repository root. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT_PATH = join(ROOT, 'evidence', 'plan-904-t1', 'capture.mjs');
const SCRIPT_NAME = 'evidence/plan-904-t1/capture.mjs';
const SCRIPT_SOURCE = readFileSync(SCRIPT_PATH, 'utf8');

/**
 * Arbitrary full shas: this capture script pins no After commit, so any
 * 40-character lower-case hex value is accepted by the shared parser.
 */
const VALID_SHA = '0123456789abcdef0123456789abcdef01234567';
const OTHER_SHA = 'fedcba9876543210fedcba9876543210fedcba98';

/**
 * Every case aborts before a real Vite build, but spawning Node on a busy host
 * can still overrun Vitest's 5s default, so each case gets explicit headroom.
 */
const SPAWN_TIMEOUT_MS = 30_000;

interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run the capture script exactly as a caller would, with optional env. */
function runScript(
  args: readonly string[],
  env: NodeJS.ProcessEnv = {},
): RunResult {
  const result = spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: SPAWN_TIMEOUT_MS,
    env: { ...process.env, ...env },
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

/**
 * Test-only Node preload for the After-label case.
 *
 * The script prints `building after (<first 8 sha>)` immediately before it
 * spawns Vite, which is the observable proof that `afterCommit()` adopted the
 * parsed flag. Try to keep the case free of a real Vite run: the Before fixture
 * build succeeds instantly and the After build fails right after its label was
 * evaluated, so the script never reaches the preview servers or the browser.
 */
const VITE_BUILD_PRELOAD = [
  "'use strict';",
  "const viteEntry = process.argv[1] ?? '';",
  "if (viteEntry.endsWith('/node_modules/vite/bin/vite.js') && process.argv[2] === 'build') {",
  '  process.exit(process.cwd() === process.env.PLAN_904_T1_REPO_ROOT ? 1 : 0);',
  '}',
  '',
].join('\n');

/**
 * Run the script with a temporary Before tree and the fake Vite builds.
 *
 * `prepareBeforeRoot` only requires a `package.json`; the Before build exits 0
 * through the preload and the After build exits 1 through it as well.
 */
function runWithFakeBuilds(args: readonly string[]): RunResult {
  const sandbox = mkdtempSync(join(tmpdir(), 'plan-904-t1-flags-'));
  try {
    const beforeRoot = join(sandbox, 'before');
    mkdirSync(beforeRoot, { recursive: true });
    writeFileSync(
      join(beforeRoot, 'package.json'),
      '{"name":"plan-904-t1-before","private":true}\n',
    );
    const preloadPath = join(sandbox, 'skip-vite-build.cjs');
    writeFileSync(preloadPath, VITE_BUILD_PRELOAD);
    const nodeOptions = [process.env.NODE_OPTIONS, `--require=${preloadPath}`]
      .filter((value) => typeof value === 'string' && value !== '')
      .join(' ');
    const result = runScript(args, {
      BEFORE_ROOT: beforeRoot,
      NODE_OPTIONS: nodeOptions,
      // The child compares the real path it reports as its cwd.
      PLAN_904_T1_REPO_ROOT: realpathSync(ROOT),
    });
    // The random sandbox path is the only difference between two equal runs.
    return {
      ...result,
      stdout: result.stdout.replaceAll(beforeRoot, '<before-root>'),
    };
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

describe('evidence/plan-904-t1 capture flags', () => {
  it('accepts both --after-commit value forms before any build', () => {
    // `--print-capture-targets` exits before any tree is prepared or built, so
    // both value forms can be checked without Docker or Vite. The adoption case
    // below proves the two forms also parse to the same After commit.
    const space = runScript([
      '--after-commit',
      VALID_SHA,
      '--print-capture-targets',
    ]);
    const equals = runScript([
      `--after-commit=${VALID_SHA}`,
      '--print-capture-targets',
    ]);

    expect(space.status, '空格形式应被接受').toBe(0);
    expect(equals.status, '等号形式应被接受').toBe(0);
    expect(equals.stdout, '两种取值形式的声明行一致').toBe(space.stdout);
    expect(space.stdout).not.toContain('building');
    expect(equals.stdout).not.toContain('building');
  }, SPAWN_TIMEOUT_MS);

  it('still prints the capture-target declaration without a commit flag', () => {
    const result = runScript(['--print-capture-targets']);
    expect(result.status).toBe(0);
    const declaration = JSON.parse(result.stdout) as {
      script?: unknown;
      targets?: unknown;
      previewPort?: unknown;
    };
    expect(declaration.script).toBe(SCRIPT_NAME);
    expect(declaration.targets).toEqual(['desktop']);
    expect(typeof declaration.previewPort).toBe('number');
    expect(result.stdout).not.toContain('building');
  }, SPAWN_TIMEOUT_MS);

  it('rejects malformed, empty and bare --after-commit before any build', () => {
    for (const { argv, message } of [
      {
        argv: ['--after-commit=not-a-sha'],
        message: '40-character lowercase sha',
      },
      { argv: ['--after-commit='], message: 'must not be empty' },
      { argv: ['--after-commit'], message: 'needs a value' },
    ]) {
      const result = runScript(argv);
      expect(result.status, argv.join(' ')).toBe(1);
      expect(result.stderr, argv.join(' ')).toContain(message);
      expect(result.stdout, argv.join(' ')).not.toContain('building');
    }

    // `--print-capture-targets` is an option, never the flag's value.
    const swallowed = runScript(['--after-commit', '--print-capture-targets']);
    expect(swallowed.status).toBe(1);
    expect(swallowed.stderr).toContain('followed by the option');
    expect(swallowed.stdout, '失败时不能打印目标声明').not.toContain('"script"');
    expect(swallowed.stdout, '失败必须发生在构建前').not.toContain('building');
  }, SPAWN_TIMEOUT_MS);

  it('adopts the flag in afterCommit() and labels the After build with it', () => {
    const equals = runWithFakeBuilds([`--after-commit=${VALID_SHA}`]);
    expect(equals.status, '伪造的 After 构建失败应非零退出').toBe(1);
    expect(equals.stdout).toContain('building before (');
    expect(equals.stdout, '等号形式必须传给 afterCommit()').toContain(
      `building after (${VALID_SHA.slice(0, 8)})`,
    );

    // The space form must produce exactly the same output.
    const space = runWithFakeBuilds(['--after-commit', VALID_SHA]);
    expect(space.stdout, '两种取值形式必须等价').toBe(equals.stdout);

    // A different sha changes the label, so the assertion above is not vacuous.
    const other = runWithFakeBuilds([`--after-commit=${OTHER_SHA}`]);
    expect(other.stdout).toContain(`building after (${OTHER_SHA.slice(0, 8)})`);
    expect(other.stdout).not.toContain(
      `building after (${VALID_SHA.slice(0, 8)})`,
    );
  }, SPAWN_TIMEOUT_MS);

  it('keeps the shared parser and the existing fallback in the script', () => {
    expect(SCRIPT_SOURCE, '不能定义本地 flagValue').not.toMatch(
      /function\s+flagValue\b/,
    );
    expect(SCRIPT_SOURCE, '不能再按 ARGS.indexOf 读 flag').not.toMatch(
      /ARGS\.indexOf\(\s*'--after-commit'/,
    );
    expect(SCRIPT_SOURCE, '必须 import 公共解析器').toContain(
      "import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';",
    );

    const parseAt = SCRIPT_SOURCE.indexOf(
      'const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);',
    );
    expect(parseAt, '必须从 ARGS 解析 --after-commit').toBeGreaterThanOrEqual(0);
    const printAt = SCRIPT_SOURCE.indexOf(
      'if (isPrintCaptureTargetsRequested(ARGS))',
    );
    expect(parseAt, '非法值必须先于 --print-capture-targets 报错').toBeLessThan(
      printAt,
    );

    // `afterCommit()` stays as before: use the parsed value when present and
    // otherwise fall back to git HEAD or the prepared marker.
    expect(SCRIPT_SOURCE, 'afterCommit() 必须采用解析出的值').toContain(
      'if (AFTER_COMMIT_ARG !== null && /^[0-9a-f]{40}$/.test(AFTER_COMMIT_ARG)) {',
    );
    expect(SCRIPT_SOURCE).toContain('return AFTER_COMMIT_ARG;');
    expect(SCRIPT_SOURCE, '未给出 flag 时仍回退到 git HEAD').toContain(
      "execFileSync('git', ['rev-parse', 'HEAD']",
    );
    expect(SCRIPT_SOURCE, 'git 不可用时仍回退到 marker').toContain(
      'AFTER_COMMIT_FILE',
    );
  }, SPAWN_TIMEOUT_MS);
});
