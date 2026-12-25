import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  captureAfterImportStates,
  capturePhase,
  runCapture,
} from '../../evidence/plan-904-t1/capture.mjs';
import type {
  Plan904CaptureRecord,
  Plan904Viewport,
} from '../../evidence/plan-904-t1/capture.mjs';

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
 *
 * The preview-port guard (Issue #1962) runs the same script with
 * `PREVIEW_PORT=65535`, where the paired port would overflow to 65536: the
 * shared pair parser must reject it before preparing the Before tree or
 * starting any build, while `65534` must pass the guard and stop at the
 * deliberately missing Before tree without building.
 */

/** Repository root. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT_PATH = join(ROOT, 'evidence', 'plan-904-t1', 'capture.mjs');
const SCRIPT_NAME = 'evidence/plan-904-t1/capture.mjs';
const CAPTURE_TYPES_PATH = join(
  ROOT,
  'evidence',
  'plan-904-t1',
  'capture.d.mts',
);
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

    // Print mode exits before the runtime port guard, so an overflowing pair
    // must still print the declaration without starting any side effect.
    const overflowing = runScript(['--print-capture-targets'], {
      PREVIEW_PORT: '65535',
    });
    expect(overflowing.status).toBe(0);
    const overflowingDeclaration = JSON.parse(overflowing.stdout) as {
      script?: unknown;
      targets?: unknown;
      previewPort?: unknown;
    };
    expect(overflowingDeclaration.script).toBe(SCRIPT_NAME);
    expect(overflowingDeclaration.targets).toEqual(['desktop']);
    expect(overflowingDeclaration.previewPort).toBe(4312);
    expect(overflowing.stdout).not.toContain('building');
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
      'if (afterCommitArg !== null && /^[0-9a-f]{40}$/.test(afterCommitArg)) {',
    );
    expect(SCRIPT_SOURCE).toContain('return afterCommitArg;');
    expect(SCRIPT_SOURCE, '未给出 flag 时仍回退到 git HEAD').toContain(
      "execFileSync('git', ['rev-parse', 'HEAD']",
    );
    expect(SCRIPT_SOURCE, 'git 不可用时仍回退到 marker').toContain(
      'AFTER_COMMIT_FILE',
    );
  }, SPAWN_TIMEOUT_MS);

  it('ships the injectable test surface declaration next to the script', () => {
    expect(
      existsSync(CAPTURE_TYPES_PATH),
      'capture.d.mts 不存在',
    ).toBe(true);
    const types = readFileSync(CAPTURE_TYPES_PATH, 'utf8');
    expect(types).toContain('export function capturePhase(');
    expect(types).toContain('export function captureAfterImportStates(');
    expect(types).toContain('export function runCapture(');
  }, SPAWN_TIMEOUT_MS);
});

const FIXTURE_VIEWPORTS: readonly Plan904Viewport[] = [
  { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
  { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
];

/** One complete record shape the capture pipeline hands to `assertRecord`. */
function phaseRecord(
  root: string,
  phase: string,
  viewport: Plan904Viewport,
  scenario: string,
): Plan904CaptureRecord {
  const name = `${phase}-records-${scenario}-${viewport.label}.png`;
  return {
    name,
    path: join(root, name),
    tempPath: join(root, `${name}.tmp`),
    phase,
    scenario,
    viewport,
    url: 'http://127.0.0.1:4312/#/records',
    state: {
      scrollWidth: viewport.width,
      clientWidth: viewport.width,
      importButton: null,
      dialog: null,
      importStatus: { text: '' },
    },
    pageErrors: [],
    png: { width: viewport.width, height: viewport.height },
    sha256: '0'.repeat(64),
  };
}

describe('evidence/plan-904-t1 capture failure cleanup', () => {
  it('removes every .png.tmp from a capturePhase that fails in assertRecord', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-904-t1-phase-cleanup-'));
    try {
      let captures = 0;
      const temps: string[] = [];
      const assertionFailure = new Error('fixture assertRecord failure');
      await expect(
        capturePhase({}, 'http://127.0.0.1:1', 'before', {
          capture: async (_browser, _origin, phase, viewport, state) => {
            captures += 1;
            const record = phaseRecord(temp, phase, viewport, state);
            writeFileSync(record.tempPath, 'png');
            temps.push(record.tempPath);
            return record;
          },
          assertRecord: () => {
            if (captures === 3) {
              throw assertionFailure;
            }
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(assertionFailure);

      expect(
        captures,
        'three records captured before the third assertion fails',
      ).toBe(3);
      expect(temps).toHaveLength(3);
      expect(
        readdirSync(temp),
        'a failed capturePhase must not leave .png.tmp behind',
      ).toEqual([]);
      for (const tempPath of temps) {
        expect(existsSync(tempPath), `leftover temp ${tempPath}`).toBe(false);
      }
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('removes every .png.tmp from captureAfterImportStates assert failures', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-904-t1-after-import-cleanup-'));
    try {
      let captures = 0;
      const temps: string[] = [];
      const assertionFailure = new Error('fixture assertRecord failure');
      await expect(
        captureAfterImportStates({}, 'http://127.0.0.1:1', {
          capture: async (_browser, _origin, phase, viewport, state) => {
            captures += 1;
            const record = phaseRecord(temp, phase, viewport, state);
            writeFileSync(record.tempPath, 'png');
            temps.push(record.tempPath);
            return record;
          },
          assertRecord: () => {
            if (captures === 3) {
              throw assertionFailure;
            }
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(assertionFailure);

      expect(
        captures,
        'three records captured before the third assertion fails',
      ).toBe(3);
      expect(temps).toHaveLength(3);
      expect(
        readdirSync(temp),
        'a failed captureAfterImportStates must not leave .png.tmp behind',
      ).toEqual([]);
      for (const tempPath of temps) {
        expect(existsSync(tempPath), `leftover temp ${tempPath}`).toBe(false);
      }
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('keeps the original assertion failure when capturePhase cleanup throws', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-904-t1-phase-cleanup-error-'));
    const firstTemp = phaseRecord(
      temp,
      'before',
      FIXTURE_VIEWPORTS[0]!,
      'empty',
    ).tempPath;
    const secondTemp = phaseRecord(
      temp,
      'before',
      FIXTURE_VIEWPORTS[0]!,
      'list',
    ).tempPath;
    try {
      let captures = 0;
      const cleanupAttempts: string[] = [];
      const assertionFailure = new Error('fixture assertRecord failure');
      const cleanupFailure = new Error('fixture cleanup unlink failure');
      await expect(
        capturePhase({}, 'http://127.0.0.1:1', 'before', {
          capture: async (_browser, _origin, phase, viewport, state) => {
            captures += 1;
            const record = phaseRecord(temp, phase, viewport, state);
            writeFileSync(record.tempPath, 'png');
            return record;
          },
          assertRecord: () => {
            if (captures === 2) {
              throw assertionFailure;
            }
          },
          unlink: (path: string) => {
            cleanupAttempts.push(path);
            if (path === firstTemp) {
              throw cleanupFailure;
            }
            unlinkSync(path);
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(assertionFailure);

      expect(
        captures,
        'both records captured before the assertion failure',
      ).toBe(2);
      expect(
        cleanupAttempts,
        'every recorded temp path is attempted even after an unlink error',
      ).toEqual([firstTemp, secondTemp]);
      expect(existsSync(firstTemp), 'the failed unlink leaves its temp').toBe(
        true,
      );
      expect(existsSync(secondTemp), 'later temps are still removed').toBe(
        false,
      );
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('cleans only unpublished temps and still tears down when a partial publish fails', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-904-t1-publish-failure-'));
    const beforeRecord = phaseRecord(
      temp,
      'before',
      FIXTURE_VIEWPORTS[0]!,
      'empty',
    );
    const afterRecordA = phaseRecord(
      temp,
      'after',
      FIXTURE_VIEWPORTS[0]!,
      'empty',
    );
    const afterRecordB = phaseRecord(
      temp,
      'after',
      FIXTURE_VIEWPORTS[0]!,
      'list',
    );
    const afterImportRecord = phaseRecord(
      temp,
      'after',
      FIXTURE_VIEWPORTS[1]!,
      'confirm',
    );
    const beforeTemp = beforeRecord.tempPath;
    const beforePath = beforeRecord.path;
    const afterTempA = afterRecordA.tempPath;
    const afterPathA = afterRecordA.path;
    const afterTempB = afterRecordB.tempPath;
    const afterImportTemp = afterImportRecord.tempPath;
    try {
      writeFileSync(beforeTemp, 'before');
      writeFileSync(afterTempA, 'after-a');
      writeFileSync(afterTempB, 'after-b');
      writeFileSync(afterImportTemp, 'after-import');
      const renameFailure = new Error('fixture rename failure');
      const cleanupFailure = new Error('fixture cleanup failure');
      const closeFailure = new Error('fixture closeBrowser failure');
      const stopFailure = new Error('fixture stopServer failure');
      const renameCalls: Array<{ readonly from: string; readonly to: string }> =
        [];
      const unlinked: string[] = [];
      const servers: Array<{ readonly root: string }> = [];
      const stopped: unknown[] = [];
      let browserClosed = false;
      let reportWritten = false;

      await expect(
        runCapture({
          repoRoot: temp,
          env: {},
          prepareBeforeRoot: () => {},
          afterCommit: () => VALID_SHA,
          buildTree: () => {},
          startPreview: (root: string) => {
            const server = { root };
            servers.push(server);
            return server;
          },
          stopServer: async (server: unknown) => {
            stopped.push(server);
            if (server === null) {
              throw stopFailure;
            }
          },
          assertPort: async () => {},
          waitForPreview: async () => {},
          launchBrowser: async () => ({ fake: true }),
          closeBrowser: async () => {
            browserClosed = true;
            throw closeFailure;
          },
          capturePhase: async (_browser, _origin, phase) =>
            phase === 'before' ? [beforeRecord] : [afterRecordA, afterRecordB],
          captureAfterImportStates: async () => [afterImportRecord],
          assertTargets: () => {},
          mkdir: () => {},
          rename: (from: string, to: string) => {
            renameCalls.push({ from, to });
            if (from === afterTempA) {
              throw renameFailure;
            }
            renameSync(from, to);
          },
          unlink: (path: string) => {
            unlinked.push(path);
            unlinkSync(path);
            throw cleanupFailure;
          },
          writeFile: () => {
            reportWritten = true;
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(renameFailure);

      expect(renameCalls).toEqual([
        { from: beforeTemp, to: beforePath },
        { from: afterTempA, to: afterPathA },
      ]);
      expect(
        unlinked,
        'only the unpublished temp files are cleaned up',
      ).toEqual([afterTempA, afterTempB, afterImportTemp]);
      expect(existsSync(beforePath), 'published evidence stays').toBe(true);
      expect(existsSync(afterTempA), 'unpublished temp A is removed').toBe(
        false,
      );
      expect(existsSync(afterTempB), 'unpublished temp B is removed').toBe(
        false,
      );
      expect(
        existsSync(afterImportTemp),
        'unpublished import temp is removed',
      ).toBe(false);
      expect(
        existsSync(afterPathA),
        'failed rename creates no final file',
      ).toBe(false);
      expect(
        browserClosed,
        'browser closes even though cleanup and later teardown throw',
      ).toBe(true);
      expect(stopped, 'both preview servers are stopped').toContain(servers[0]);
      expect(
        stopped,
        'the after preview server still stops after teardown errors',
      ).toContain(servers[1]);
      expect(
        stopped,
        'teardown still attempts the already-stopped before server',
      ).toContain(null);
      expect(
        reportWritten,
        'the report must not be written after a failed publish',
      ).toBe(false);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('propagates the first teardown failure after a successful publish and still stops later servers', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-904-t1-teardown-failure-'));
    const beforeRecord = phaseRecord(
      temp,
      'before',
      FIXTURE_VIEWPORTS[0]!,
      'empty',
    );
    const afterRecord = phaseRecord(
      temp,
      'after',
      FIXTURE_VIEWPORTS[0]!,
      'list',
    );
    const afterImportRecord = phaseRecord(
      temp,
      'after',
      FIXTURE_VIEWPORTS[1]!,
      'confirm',
    );
    try {
      writeFileSync(beforeRecord.tempPath, 'before');
      writeFileSync(afterRecord.tempPath, 'after');
      writeFileSync(afterImportRecord.tempPath, 'after-import');
      const closeFailure = new Error('fixture closeBrowser failure');
      const stopFailure = new Error('fixture stopServer failure');
      const servers: Array<{ readonly root: string }> = [];
      const stopped: unknown[] = [];
      let browserCloseCalls = 0;
      let reportPath = '';
      let reportContents = '';

      await expect(
        runCapture({
          repoRoot: temp,
          env: {},
          prepareBeforeRoot: () => {},
          afterCommit: () => VALID_SHA,
          buildTree: () => {},
          startPreview: (root: string) => {
            const server = { root };
            servers.push(server);
            return server;
          },
          stopServer: async (server: unknown) => {
            stopped.push(server);
            if (server === null) {
              throw stopFailure;
            }
          },
          assertPort: async () => {},
          waitForPreview: async () => {},
          launchBrowser: async () => ({ fake: true }),
          closeBrowser: async () => {
            browserCloseCalls += 1;
            throw closeFailure;
          },
          capturePhase: async (_browser, _origin, phase) =>
            phase === 'before' ? [beforeRecord] : [afterRecord],
          captureAfterImportStates: async () => [afterImportRecord],
          assertTargets: () => {},
          mkdir: () => {},
          rename: (from: string, to: string) => {
            renameSync(from, to);
          },
          unlink: () => {},
          writeFile: (path: string, content: string) => {
            reportPath = path;
            reportContents = content;
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(closeFailure);

      expect(browserCloseCalls, 'the browser close is attempted first').toBe(1);
      expect(
        stopped,
        'later preview stops still run after teardown errors',
      ).toEqual([servers[0], null, servers[1]]);
      expect(reportPath, 'the successful run still wrote its report').toBe(
        join(temp, 'evidence', 'plan-904-t1', 'capture-report.json'),
      );
      const written = JSON.parse(reportContents) as {
        afterCommit?: unknown;
        rows?: unknown[];
      };
      expect(written.afterCommit).toBe(VALID_SHA);
      expect(written.rows).toHaveLength(3);
      expect(existsSync(beforeRecord.path), 'published before evidence stays').toBe(
        true,
      );
      expect(existsSync(afterRecord.path), 'published after evidence stays').toBe(
        true,
      );
      expect(
        existsSync(afterImportRecord.path),
        'published import evidence stays',
      ).toBe(true);
      expect(
        existsSync(beforeRecord.tempPath),
        'published before temp is gone',
      ).toBe(false);
      expect(
        existsSync(afterRecord.tempPath),
        'published after temp is gone',
      ).toBe(false);
      expect(
        existsSync(afterImportRecord.tempPath),
        'published import temp is gone',
      ).toBe(false);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});

describe('evidence/plan-904-t1 preview port guard', () => {
  it('rejects an overflowing PREVIEW_PORT pair before touching the Before tree and accepts 65534', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'plan-904-t1-port-guard-'));
    try {
      const beforeRoot = join(sandbox, 'before');
      mkdirSync(beforeRoot, { recursive: true });
      const packageJson = '{"name":"plan-904-t1-before","private":true}\n';
      writeFileSync(join(beforeRoot, 'package.json'), packageJson);
      const preloadPath = join(sandbox, 'skip-vite-build.cjs');
      writeFileSync(preloadPath, VITE_BUILD_PRELOAD);
      const nodeOptions = [process.env.NODE_OPTIONS, `--require=${preloadPath}`]
        .filter((value) => typeof value === 'string' && value !== '')
        .join(' ');
      const baseEnv: NodeJS.ProcessEnv = {
        BEFORE_ROOT: beforeRoot,
        NODE_OPTIONS: nodeOptions,
        PLAN_904_T1_REPO_ROOT: realpathSync(ROOT),
      };

      const overflow = runScript([], { ...baseEnv, PREVIEW_PORT: '65535' });
      expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
      expect(overflow.stderr).toContain('PREVIEW_PORT');
      expect(overflow.stderr).toContain('1..65535');
      expect(
        overflow.stdout,
        '失败必须发生在构建开始前',
      ).not.toContain('building');
      expect(
        existsSync(join(beforeRoot, 'node_modules')),
        '端口校验失败时不能准备 Before 树',
      ).toBe(false);
      expect(
        readFileSync(join(beforeRoot, 'package.json'), 'utf8'),
        '端口校验失败时不能改写 Before 树文件',
      ).toBe(packageJson);

      const highestAcceptable = runScript([], {
        ...baseEnv,
        BEFORE_ROOT: join(sandbox, 'missing-before'),
        PREVIEW_PORT: '65534',
      });
      expect(highestAcceptable.status).toBe(1);
      expect(highestAcceptable.stderr).not.toContain('Invalid PREVIEW_PORT');
      // Reaching tree preparation proves the 65534/65535 pair passed the
      // port guard; the deliberately missing Before tree stops before any
      // Vite build starts.
      expect(highestAcceptable.stderr).toContain('Before worktree');
      expect(
        highestAcceptable.stdout,
        '失败必须发生在构建开始前',
      ).not.toContain('building');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, SPAWN_TIMEOUT_MS * 2 + 10_000);

  it('uses the shared pair parser inside runCapture instead of incrementing afterPort', () => {
    expect(SCRIPT_SOURCE, '必须 import 配对端口解析器').toContain(
      'parsePreviewPortPair',
    );
    expect(SCRIPT_SOURCE, '不能再只解析单个端口').not.toContain(
      'parsePreviewPort(',
    );
    expect(SCRIPT_SOURCE, '不能再手工 +1 得到 beforePort').not.toMatch(
      /\bafterPort\s*\+\s*1\b/,
    );
    expect(SCRIPT_SOURCE).toMatch(
      /const \{\s*port: afterPort,\s*pairedPort: beforePort\s*\} =\s*parsePreviewPortPair\(\s*env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/,
    );

    const runAt = SCRIPT_SOURCE.indexOf('export async function runCapture(');
    const parseAt = SCRIPT_SOURCE.indexOf('parsePreviewPortPair(');
    const mkdirAt = SCRIPT_SOURCE.indexOf(
      'mkdir(join(repoRoot, EVIDENCE_DIR),',
    );
    const prepareAt = SCRIPT_SOURCE.indexOf('prepareBefore(beforeRoot);');
    const buildAt = SCRIPT_SOURCE.indexOf('build(beforeRoot,');
    expect(parseAt, '必须调用配对端口解析器').toBeGreaterThan(runAt);
    expect(parseAt, '端口校验必须先于证据目录创建').toBeLessThan(mkdirAt);
    expect(parseAt, '端口校验必须先于 Before 树准备').toBeLessThan(prepareAt);
    expect(parseAt, '端口校验必须先于构建').toBeLessThan(buildAt);

    const beforeStart = SCRIPT_SOURCE.indexOf('start(beforeRoot, beforePort)');
    const afterStart = SCRIPT_SOURCE.indexOf('start(repoRoot, afterPort)');
    expect(beforeStart, 'Before 预览必须使用 pairedPort').toBeGreaterThanOrEqual(
      0,
    );
    expect(afterStart, 'After 预览必须使用 port').toBeGreaterThanOrEqual(0);
    expect(beforeStart, '必须先启动 Before 预览再启动 After 预览').toBeLessThan(
      afterStart,
    );
  });

  it('forwards the paired ports to previews and rejects 65535 before side effects', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-904-t1-port-pair-'));
    try {
      const ports: number[] = [];
      const starts: Array<{ readonly root: string; readonly port: number }> = [];
      const waits: Array<{ readonly origin: string; readonly port: number }> =
        [];
      let writtenReport = '';
      const serverFor = (root: string, port: number) => ({ root, port });
      const baseOptions = {
        repoRoot: temp,
        prepareBeforeRoot: () => {},
        afterCommit: () => VALID_SHA,
        buildTree: () => {},
        stopServer: async () => {},
        launchBrowser: async () => ({ fake: true }),
        closeBrowser: async () => {},
        capturePhase: async () => [],
        captureAfterImportStates: async () => [],
        assertTargets: () => {},
        mkdir: () => {},
        rename: () => {},
        unlink: () => {},
        writeFile: (_path: string, content: string) => {
          writtenReport = content;
        },
        log: { log: () => {} },
      } as const;

      await runCapture({
        ...baseOptions,
        env: {},
        assertPort: async (port: number) => {
          ports.push(port);
        },
        startPreview: (root: string, port: number) => {
          starts.push({ root, port });
          return serverFor(root, port);
        },
        waitForPreview: async (
          server: unknown,
          options: { readonly origin: string; readonly port: number },
        ) => {
          expect(server).toEqual(
            serverFor(starts[starts.length - 1]!.root, options.port),
          );
          waits.push({ origin: options.origin, port: options.port });
        },
      });

      expect(ports, '默认配对端口是 4312/4313').toEqual([4312, 4313]);
      expect(
        starts.map(({ port }) => port),
        '先启动 Before 预览再启动 After 预览',
      ).toEqual([4313, 4312]);
      expect(waits).toEqual([
        { origin: 'http://127.0.0.1:4313', port: 4313 },
        { origin: 'http://127.0.0.1:4312', port: 4312 },
      ]);
      expect(
        JSON.parse(writtenReport) as {
          readonly previewPort?: unknown;
          readonly beforePort?: unknown;
        },
        '报告必须记录实际使用的配对端口',
      ).toMatchObject({ previewPort: 4312, beforePort: 4313 });

      const sideEffects: string[] = [];
      await expect(
        runCapture({
          ...baseOptions,
          env: { PREVIEW_PORT: '65535' },
          prepareBeforeRoot: () => {
            sideEffects.push('prepareBeforeRoot');
          },
          buildTree: () => {
            sideEffects.push('buildTree');
          },
          mkdir: () => {
            sideEffects.push('mkdir');
          },
          assertPort: async () => {
            sideEffects.push('assertPort');
          },
          startPreview: () => {
            sideEffects.push('startPreview');
            return {};
          },
        }),
      ).rejects.toThrow(/PREVIEW_PORT/);
      expect(
        sideEffects,
        '上界溢出必须在创建目录、准备树、构建和预览之前失败',
      ).toEqual([]);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
