import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  buildTree,
  capturePhase,
  prepareAfterRoot,
  runCapture,
  startPreview,
} from '../../evidence/plan-913/capture-records-export.mjs';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the #913 records-page export-failure copy evidence.
 *
 * Before is the main baseline 27ad4245. The historical PR branch commit
 * bf8c2804 is no longer reachable from main after the squash merge; After is
 * the main-reachable commit 8c99db6c whose product tree is byte-identical.
 * The capture script now builds two fixed git archives and never derives the
 * After commit from git HEAD, a marker file or a `--after-commit` flag. This
 * suite re-reads the committed PNG bytes, report provenance, the README pins
 * and the archive product-tree digest, and fails when any pin or link becomes
 * unreachable from origin/main.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-913');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture-records-export.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_NAME = 'evidence/plan-913/capture-records-export.mjs';
const DEFAULT_PREVIEW_PORT = 4210;

const BEFORE_COMMIT = '27ad4245e4ad6282836f74caaecc37af0676cb58';
const AFTER_COMMIT = '8c99db6c2dbf622f059d073176a6df4b193ffbd5';
const HISTORICAL_AFTER_COMMIT =
  'bf8c28042ba4327f162a0656423d43a713e81046';
const EVIDENCE_COMMIT = 'e049f81815ab3245192774b2376bc32eb9185e0e';
const AFTER_PRODUCT_TREE_SHA256 =
  '24f0b5acc0115ddae7be60023ab90d0c110a906435ec86538ab004720eca17c5';
const AFTER_PRODUCT_TREE_FILE_COUNT = 133;
const BEFORE_ALERT = 'There are more than 200 saved keys to export.';
const AFTER_ALERT = '保存的键超过 200 个，无法导出存档。';
const SHOTS = [
  {
    file: 'before-records-export-failure-1440x1000.png',
    phase: 'before',
    png: { width: 1440, height: 1000 },
    bytes: 301939,
    sha256:
      'b839fc42ab8c3dd498afb033cdb80694ddc44dc5f7bcb022b68b3a459926e2f2',
  },
  {
    file: 'before-records-export-failure-320x640.png',
    phase: 'before',
    png: { width: 320, height: 640 },
    bytes: 130997,
    sha256:
      'eaee0a6ea5d4348137a6f1e512a45cb3bed2b31060b6c3e98e222aa12afb260b',
  },
  {
    file: 'after-records-export-failure-1440x1000.png',
    phase: 'after',
    png: { width: 1440, height: 1000 },
    bytes: 302562,
    sha256:
      '7728f0d25deb91e9ffcbae6cc51ac23b4c437f1bd8697629fd1af1484c435ca9',
  },
  {
    file: 'after-records-export-failure-320x640.png',
    phase: 'after',
    png: { width: 320, height: 640 },
    bytes: 136988,
    sha256:
      '435d5b0c808a55e491e39c210ce61e28def8dc2c183ac7b19502385c95856e69',
  },
] as const;

/**
 * Explicit timeout for the subprocess and archive-rebuild guards.
 *
 * The declaration probe spawns the real capture script, the README-pin case
 * runs several `git` queries, and the After-tree case extracts a `git archive`
 * and digests the product tree. On a loaded host any of those can exceed
 * Vitest's 5000ms default. The declaration and archive budgets stay above their
 * subprocess timeouts so a hung child reports its own failure; the file-level
 * default covers the remaining guards.
 */
const GIT_GUARD_TEST_TIMEOUT_MS = 30_000;
const DECLARATION_SPAWN_TEST_TIMEOUT_MS = 60_000;
const ARCHIVE_REBUILD_TEST_TIMEOUT_MS = 150_000;
vi.setConfig({ testTimeout: GIT_GUARD_TEST_TIMEOUT_MS });

interface CaptureRow {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly state: { readonly alert: string };
}

interface CaptureReport {
  readonly beforeCommit: string;
  readonly afterCommit: string;
  readonly afterProductTreeSha256: string;
  readonly afterProductTreeFileCount: number;
  readonly beforeAlert: string;
  readonly afterAlert: string;
  readonly rows: readonly CaptureRow[];
}

const scriptSource = readFileSync(SCRIPT_PATH, 'utf8');
const readme = readFileSync(README_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(PNG_SIGNATURE),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function writeMinimalProductTree(root: string): void {
  mkdirSync(join(root, 'public'), { recursive: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  for (const file of [
    'index.html',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
  ]) {
    writeFileSync(join(root, file), `${file}\n`);
  }
  writeFileSync(join(root, 'public', 'marker.txt'), 'fixture\n');
  writeFileSync(join(root, 'src', 'main.ts'), 'export {};\n');
}

function runPrintTargets(): {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
} {
  const result = spawnSync(
    process.execPath,
    [SCRIPT_PATH, '--print-capture-targets'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 30_000,
      env: {
        ...process.env,
        BEFORE_ROOT: join(ROOT, '.plan', 'plan-913-before-missing'),
        AFTER_ROOT: join(ROOT, '.plan', 'plan-913-after-missing'),
        PREVIEW_PORT: '',
      },
    },
  );
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

describe('evidence/plan-913 fixed-archive evidence guard', () => {
  it('keeps the capture declaration branch working without a git checkout', () => {
    const declaration = runPrintTargets();
    expect(declaration.status).toBe(0);
    expect(declaration.stderr).toBe('');
    expect(JSON.parse(declaration.stdout)).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: DEFAULT_PREVIEW_PORT,
    });
    expect(declaration.stdout).not.toContain('building');
  }, DECLARATION_SPAWN_TEST_TIMEOUT_MS);

  it('builds the After phase from the fixed main-reachable archive instead of a branch or marker', () => {
    expect(scriptSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(scriptSource).toContain(
      `const AFTER_PRODUCT_TREE_SHA256 =\n  '${AFTER_PRODUCT_TREE_SHA256}';`,
    );
    expect(scriptSource).toContain(
      `const AFTER_PRODUCT_TREE_FILE_COUNT = ${AFTER_PRODUCT_TREE_FILE_COUNT};`,
    );
    expect(scriptSource).toContain('export function prepareAfterRoot');
    expect(scriptSource).not.toContain('--after-commit');
    expect(scriptSource).not.toContain('AFTER_COMMIT_ARG');
    expect(scriptSource).not.toContain('AFTER_COMMIT_FILE');
    expect(scriptSource).not.toContain('parseCommitFlagValue');
    expect(scriptSource).not.toContain("['rev-parse', 'HEAD']");
    expect(scriptSource).not.toContain('after-commit');
    expect(scriptSource).not.toContain(HISTORICAL_AFTER_COMMIT);
  });

  it('rejects a drifted After archive tree', () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-913-drift-'));
    try {
      writeMinimalProductTree(temp);
      const expectedFiles = Object.fromEntries(
        Array.from({ length: AFTER_PRODUCT_TREE_FILE_COUNT }, (_, index) => [
          `file-${String(index)}`,
          '0'.repeat(64),
        ]),
      );
      const wrongSha256 = 'f'.repeat(64);
      expect(() =>
        prepareAfterRoot(temp, { linkDependencies: () => {} }),
      ).toThrow('Refusing to capture a drifted tree.');
      expect(() =>
        prepareAfterRoot(temp, { linkDependencies: () => {} }),
      ).toThrow(`After archive tree ${temp} has product tree`);
      expect(() =>
        prepareAfterRoot(temp, {
          linkDependencies: () => {},
          computeDigest: () => ({
            sha256: wrongSha256,
            files: expectedFiles,
          }),
        }),
      ).toThrow(
        `After archive tree ${temp} has product tree ${wrongSha256} (${AFTER_PRODUCT_TREE_FILE_COUNT} files)`,
      );
      expect(() =>
        prepareAfterRoot(temp, {
          linkDependencies: () => {},
          computeDigest: () => ({
            sha256: AFTER_PRODUCT_TREE_SHA256,
            files: { only: '0'.repeat(64) },
          }),
        }),
      ).toThrow(
        `After archive tree ${temp} has product tree ${AFTER_PRODUCT_TREE_SHA256} (1 files)`,
      );
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }, GIT_GUARD_TEST_TIMEOUT_MS);

  it('builds and previews the fixed archive roots with the default commands', () => {
    const root = '/tmp/plan-913-after-fixture';
    const builds: Array<{
      readonly file: string;
      readonly args: readonly string[];
      readonly cwd: string;
    }> = [];
    buildTree(root, 'after (fixture)', {
      viteEntry: '/fixture/vite.js',
      exists: () => true,
      execFile: (file, args, options) => {
        builds.push({ file, args, cwd: options.cwd });
      },
      log: { log: () => {} },
    });
    expect(builds).toEqual([
      {
        file: process.execPath,
        args: ['/fixture/vite.js', 'build'],
        cwd: root,
      },
    ]);

    const previews: Array<{
      readonly command: string;
      readonly args: readonly string[];
      readonly cwd: string;
      readonly stdio: readonly string[];
    }> = [];
    const child = startPreview(root, 4310, {
      viteEntry: '/fixture/vite.js',
      execPath: '/fixture/node',
      spawnChild: (command, args, options) => {
        previews.push({
          command,
          args,
          cwd: options.cwd,
          stdio: options.stdio,
        });
        return { fake: true };
      },
    });
    expect(previews).toEqual([
      {
        command: '/fixture/node',
        args: [
          '/fixture/vite.js',
          'preview',
          '--host',
          '127.0.0.1',
          '--port',
          '4310',
          '--strictPort',
        ],
        cwd: root,
        stdio: ['ignore', 'ignore', 'pipe'],
      },
    ]);
    expect(child).toEqual({ fake: true });
  });

  it('builds and previews both phases from the fixed archive roots', async () => {
    const beforeRoot = '/tmp/plan-913-before-fixture';
    const afterRoot = '/tmp/plan-913-after-fixture';
    const builds: Array<{ readonly root: string; readonly label: string }> = [];
    const previews: Array<{ readonly root: string; readonly port: number }> = [];
    const captures: Array<{ readonly origin: string; readonly phase: string }> =
      [];
    let reportPath = '';
    let reportText = '';
    await runCapture({
      beforeRoot,
      afterRoot,
      env: { PREVIEW_PORT: '4310' },
      prepareBefore: (root: string) => {
        expect(root).toBe(beforeRoot);
      },
      prepareAfter: (root: string) => {
        expect(root).toBe(afterRoot);
        return {
          sha256: AFTER_PRODUCT_TREE_SHA256,
          fileCount: AFTER_PRODUCT_TREE_FILE_COUNT,
        };
      },
      build: (root: string, label: string) => {
        builds.push({ root, label });
      },
      startPreview: (root: string, port: number) => {
        previews.push({ root, port });
        return { root };
      },
      stopServer: async () => {},
      assertPort: async () => {},
      waitForPreview: async () => {},
      launchBrowser: async () => ({}),
      closeBrowser: async () => {},
      capture: async (_browser: unknown, origin: string, phase: string) => {
        captures.push({ origin, phase });
        return [];
      },
      assertTargets: () => {},
      mkdir: () => {},
      rename: () => {},
      unlink: () => {},
      writeFile: (path: string, content: string) => {
        reportPath = path;
        reportText = content;
      },
      log: { log: () => {} },
    });

    expect(builds).toEqual([
      { root: beforeRoot, label: `before (${BEFORE_COMMIT.slice(0, 8)})` },
      { root: afterRoot, label: `after (${AFTER_COMMIT.slice(0, 8)})` },
    ]);
    expect(previews).toEqual([
      { root: beforeRoot, port: 4311 },
      { root: afterRoot, port: 4310 },
    ]);
    expect(captures).toEqual([
      { origin: 'http://127.0.0.1:4311', phase: 'before' },
      { origin: 'http://127.0.0.1:4310', phase: 'after' },
    ]);
    expect(reportPath).toBe(REPORT_PATH);
    const written = JSON.parse(reportText) as CaptureReport;
    expect(written.beforeCommit).toBe(BEFORE_COMMIT);
    expect(written.afterCommit).toBe(AFTER_COMMIT);
    expect(written.afterProductTreeSha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(written.afterProductTreeFileCount).toBe(AFTER_PRODUCT_TREE_FILE_COUNT);
    expect(written.rows).toEqual([]);
  });

  it('removes every .png.tmp from a capturePhase that fails in assertRecord', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-913-phase-cleanup-'));
    try {
      let captures = 0;
      const temps: string[] = [];
      const assertionFailure = new Error('fixture assertRecord failure');
      await expect(
        capturePhase({}, 'http://127.0.0.1:1', 'before', {
          capture: async (_browser, _origin, phase, viewport) => {
            captures += 1;
            const tempPath = join(temp, `${viewport.label}.png.tmp`);
            writeFileSync(tempPath, 'png');
            temps.push(tempPath);
            return {
              name: `${phase}-${viewport.label}.png`,
              path: join(temp, `${phase}-${viewport.label}.png`),
              tempPath,
              phase,
              viewport,
              url: 'http://127.0.0.1:1/#/records',
              state: {
                h1: '',
                exportButtonCount: 0,
                exportButton: null,
                alert: '',
                alertBox: null,
                storedPlaygroundKeyCount: 0,
              },
              pageErrors: [],
              png: { width: viewport.width, height: viewport.height },
              sha256: '0'.repeat(64),
            };
          },
          assertRecord: () => {
            if (captures === 2) {
              throw assertionFailure;
            }
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(assertionFailure);

      expect(captures, 'both viewports captured before the assertion failure').toBe(2);
      expect(temps).toHaveLength(2);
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

  it('keeps the original assertion failure when capturePhase cleanup throws', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-913-phase-cleanup-error-'));
    const firstTemp = join(temp, '1440x1000.png.tmp');
    const secondTemp = join(temp, '320x640.png.tmp');
    try {
      let captures = 0;
      const cleanupAttempts: string[] = [];
      const assertionFailure = new Error('fixture assertRecord failure');
      const cleanupFailure = new Error('fixture cleanup unlink failure');
      await expect(
        capturePhase({}, 'http://127.0.0.1:1', 'before', {
          capture: async (_browser, _origin, phase, viewport) => {
            captures += 1;
            const tempPath = join(temp, `${viewport.label}.png.tmp`);
            writeFileSync(tempPath, 'png');
            return {
              name: `${phase}-${viewport.label}.png`,
              path: join(temp, `${phase}-${viewport.label}.png`),
              tempPath,
              phase,
              viewport,
              url: 'http://127.0.0.1:1/#/records',
              state: {
                h1: '',
                exportButtonCount: 0,
                exportButton: null,
                alert: '',
                alertBox: null,
                storedPlaygroundKeyCount: 0,
              },
              pageErrors: [],
              png: { width: viewport.width, height: viewport.height },
              sha256: '0'.repeat(64),
            };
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

      expect(captures, 'both viewports captured before the assertion failure').toBe(2);
      expect(
        cleanupAttempts,
        'every recorded temp path is attempted even after an unlink error',
      ).toEqual([firstTemp, secondTemp]);
      expect(existsSync(firstTemp), 'the failed unlink leaves its temp').toBe(true);
      expect(existsSync(secondTemp), 'later temps are still removed').toBe(false);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('cleans only unpublished temps and still tears down when a partial publish fails', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-913-publish-failure-'));
    const beforeTemp = join(temp, 'before.png.tmp');
    const beforePath = join(temp, 'before.png');
    const afterTempA = join(temp, 'after-a.png.tmp');
    const afterPathA = join(temp, 'after-a.png');
    const afterTempB = join(temp, 'after-b.png.tmp');
    const afterPathB = join(temp, 'after-b.png');
    try {
      writeFileSync(beforeTemp, 'before');
      writeFileSync(afterTempA, 'after-a');
      writeFileSync(afterTempB, 'after-b');
      const renameFailure = new Error('fixture rename failure');
      const cleanupFailure = new Error('fixture cleanup failure');
      const closeFailure = new Error('fixture closeBrowser failure');
      const stopFailure = new Error('fixture stopServer failure');
      const renameCalls: Array<{ readonly from: string; readonly to: string }> =
        [];
      const unlinked: string[] = [];
      const servers: Array<{ readonly name: string }> = [];
      const stopped: unknown[] = [];
      let browserClosed = false;

      await expect(
        runCapture({
          repoRoot: temp,
          beforeRoot: join(temp, 'before-root'),
          afterRoot: join(temp, 'after-root'),
          env: { PREVIEW_PORT: '4310' },
          prepareBefore: () => {},
          prepareAfter: () => ({
            sha256: AFTER_PRODUCT_TREE_SHA256,
            fileCount: AFTER_PRODUCT_TREE_FILE_COUNT,
          }),
          build: () => {},
          startPreview: (root: string) => {
            const server = { name: root };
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
          capture: async (_browser, _origin, phase) => {
            if (phase === 'before') {
              return [
                { name: 'before.png', tempPath: beforeTemp, path: beforePath },
              ];
            }
            return [
              { name: 'after-a.png', tempPath: afterTempA, path: afterPathA },
              { name: 'after-b.png', tempPath: afterTempB, path: afterPathB },
            ];
          },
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
            throw new Error('the report must not be written after a failed publish');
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
      ).toEqual([afterTempA, afterTempB]);
      expect(existsSync(beforePath), 'published evidence stays').toBe(true);
      expect(existsSync(afterTempA), 'unpublished temp A is removed').toBe(false);
      expect(existsSync(afterTempB), 'unpublished temp B is removed').toBe(false);
      expect(existsSync(afterPathA), 'failed rename creates no final file').toBe(
        false,
      );
      expect(
        browserClosed,
        'browser closes even though cleanup and later teardown throw',
      ).toBe(true);
      expect(
        stopped,
        'every preview stop still runs after cleanup and teardown errors',
      ).toEqual([servers[0], null, servers[1]]);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('propagates the first teardown failure after a successful publish and still stops later servers', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-913-teardown-failure-'));
    const beforeRoot = join(temp, 'before-root');
    const afterRoot = join(temp, 'after-root');
    const beforeTemp = join(temp, 'before.png.tmp');
    const beforePath = join(temp, 'before.png');
    const afterTemp = join(temp, 'after.png.tmp');
    const afterPath = join(temp, 'after.png');
    try {
      writeFileSync(beforeTemp, 'before');
      writeFileSync(afterTemp, 'after');
      const teardownFailure = new Error('fixture stopServer failure');
      const stopped: unknown[] = [];
      let browserCloseCalls = 0;
      let reportPath = '';
      const recordsFor = (phase: string) => [
        {
          name: `${phase}.png`,
          path: phase === 'before' ? beforePath : afterPath,
          tempPath: phase === 'before' ? beforeTemp : afterTemp,
          phase,
          viewport: {
            label: '1440x1000',
            width: 1440,
            height: 1000,
            deviceScaleFactor: 1,
          },
          url: 'http://127.0.0.1:1/#/records',
          state: {
            h1: '战绩册',
            exportButtonCount: 1,
            exportButton: null,
            alert: '',
            alertBox: null,
            storedPlaygroundKeyCount: 201,
          },
          pageErrors: [],
          png: { width: 1440, height: 1000 },
          sha256: '0'.repeat(64),
        },
      ];
      await expect(
        runCapture({
          repoRoot: temp,
          beforeRoot,
          afterRoot,
          env: { PREVIEW_PORT: '4310' },
          prepareBefore: () => {},
          prepareAfter: () => ({
            sha256: AFTER_PRODUCT_TREE_SHA256,
            fileCount: AFTER_PRODUCT_TREE_FILE_COUNT,
          }),
          build: () => {},
          startPreview: (root: string) => ({ name: root }),
          stopServer: async (server: unknown) => {
            stopped.push(server);
            if (server === null) {
              throw teardownFailure;
            }
          },
          assertPort: async () => {},
          waitForPreview: async () => {},
          launchBrowser: async () => ({ fake: true }),
          closeBrowser: async () => {
            browserCloseCalls += 1;
          },
          capture: async (_browser, _origin, phase) => recordsFor(phase),
          assertTargets: () => {},
          mkdir: () => {},
          rename: (from: string, to: string) => {
            renameSync(from, to);
          },
          unlink: () => {},
          writeFile: (path: string) => {
            reportPath = path;
          },
          log: { log: () => {} },
        }),
      ).rejects.toBe(teardownFailure);

      expect(browserCloseCalls, 'the browser closes before the failing stop').toBe(
        1,
      );
      expect(stopped, 'later preview stops still run after a stop error').toEqual([
        { name: beforeRoot },
        null,
        { name: afterRoot },
      ]);
      expect(reportPath, 'the successful run still wrote its report').toBe(
        join(temp, 'evidence', 'plan-913', 'capture-report.json'),
      );
      expect(existsSync(beforePath), 'published before evidence stays').toBe(true);
      expect(existsSync(afterPath), 'published after evidence stays').toBe(true);
      expect(existsSync(beforeTemp), 'published before temp is gone').toBe(false);
      expect(existsSync(afterTemp), 'published after temp is gone').toBe(false);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('rejects PREVIEW_PORT=65535 before builds or previews and accepts 65534', async () => {
    const sideEffects: string[] = [];
    let caught: unknown;
    try {
      await runCapture({
        beforeRoot: '/tmp/plan-913-port-before',
        afterRoot: '/tmp/plan-913-port-after',
        env: { PREVIEW_PORT: '65535' },
        prepareBefore: () => {
          sideEffects.push('prepareBefore');
        },
        prepareAfter: () => {
          sideEffects.push('prepareAfter');
          return {
            sha256: AFTER_PRODUCT_TREE_SHA256,
            fileCount: AFTER_PRODUCT_TREE_FILE_COUNT,
          };
        },
        build: () => {
          sideEffects.push('build');
        },
        startPreview: () => {
          sideEffects.push('startPreview');
          return {};
        },
        stopServer: async () => {
          sideEffects.push('stopServer');
        },
        assertPort: async () => {
          sideEffects.push('assertPort');
        },
        waitForPreview: async () => {
          sideEffects.push('waitForPreview');
        },
        launchBrowser: async () => {
          sideEffects.push('launchBrowser');
          return {};
        },
        closeBrowser: async () => {
          sideEffects.push('closeBrowser');
        },
        capture: async () => {
          sideEffects.push('capture');
          return [];
        },
        assertTargets: () => {
          sideEffects.push('assertTargets');
        },
        mkdir: () => {
          sideEffects.push('mkdir');
        },
        rename: () => {
          sideEffects.push('rename');
        },
        unlink: () => {
          sideEffects.push('unlink');
        },
        writeFile: () => {
          sideEffects.push('writeFile');
        },
        log: { log: () => {} },
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    const message = caught instanceof Error ? caught.message : '';
    expect(message).toContain('PREVIEW_PORT');
    expect(message).toContain('between 1 and 65535');
    expect(message).toContain('beforePort');
    expect(message).toContain('65536');
    expect(sideEffects, 'port guard precedes every build and preview step').toEqual(
      [],
    );

    const previews: Array<{ readonly root: string; readonly port: number }> = [];
    await runCapture({
      beforeRoot: '/tmp/plan-913-port-before',
      afterRoot: '/tmp/plan-913-port-after',
      env: { PREVIEW_PORT: '65534' },
      prepareBefore: () => {},
      prepareAfter: () => ({
        sha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_PRODUCT_TREE_FILE_COUNT,
      }),
      build: () => {},
      startPreview: (root: string, port: number) => {
        previews.push({ root, port });
        return { root };
      },
      stopServer: async () => {},
      assertPort: async () => {},
      waitForPreview: async () => {},
      launchBrowser: async () => ({}),
      closeBrowser: async () => {},
      capture: async () => [],
      assertTargets: () => {},
      mkdir: () => {},
      rename: () => {},
      unlink: () => {},
      writeFile: () => {},
      log: { log: () => {} },
    });
    expect(previews).toEqual([
      { root: '/tmp/plan-913-port-before', port: 65535 },
      { root: '/tmp/plan-913-port-after', port: 65534 },
    ]);
  });

  it('pins report provenance and both alerts to the fixed archives', () => {
    expect(report.beforeCommit).toBe(BEFORE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterProductTreeSha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(report.afterProductTreeFileCount).toBe(AFTER_PRODUCT_TREE_FILE_COUNT);
    expect(report.beforeAlert).toBe(BEFORE_ALERT);
    expect(report.afterAlert).toBe(AFTER_ALERT);
    expect(report.rows).toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const row = report.rows.find((candidate) => candidate.file === shot.file);
      expect(row, `report row for ${shot.file}`).toBeDefined();
      if (row === undefined) {
        continue;
      }
      expect(row.phase).toBe(shot.phase);
      expect(row.png).toEqual(shot.png);
      expect(row.sha256).toBe(shot.sha256);
      expect(row.state.alert).toBe(
        shot.phase === 'before' ? BEFORE_ALERT : AFTER_ALERT,
      );
    }
  });

  it('keeps every committed PNG at its recorded dimensions, byte count and sha256', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(
      [
        'README.md',
        'capture-records-export.d.mts',
        'capture-report.json',
        'capture-records-export.mjs',
        ...SHOTS.map((shot) => shot.file),
      ].sort(),
    );
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(bytes.length, `${shot.file} bytes`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      expect(pngSize(bytes), `${shot.file} dimensions`).toEqual(shot.png);
    }
  });

  it('pins README reproduction commits and evidence links to origin/main-reachable history', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([
      BEFORE_COMMIT,
      AFTER_COMMIT,
    ]);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain('--after-commit');
    expect(readme).not.toContain('after-commit');
    expect(readme).not.toContain('bf8c2804 > .plan');
    expect(readme).toContain(EVIDENCE_COMMIT);
    expect(
      checkEvidenceReproPin(EVIDENCE_COMMIT, { root: ROOT }).status,
      `README evidence commit ${EVIDENCE_COMMIT}`,
    ).not.toBe('unreachable');
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    const linkRefs = [
      ...readme.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//g,
      ),
    ].map((match) => match[1] ?? '');
    for (const ref of new Set(linkRefs)) {
      expect(
        ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
        `README link ref ${ref}`,
      ).toBe(true);
      if (ref === 'main') {
        continue;
      }
      expect(
        checkEvidenceReproPin(ref, { root: ROOT }).status,
        `README link commit ${ref}`,
      ).not.toBe('unreachable');
    }
    for (const match of readme.matchAll(/\]\(([^)]+\.png)\)/g)) {
      const target = match[1];
      if (target === undefined) {
        continue;
      }
      expect(
        existsSync(resolve(EVIDENCE_DIR, target)),
        `README image ${target}`,
      ).toBe(true);
    }
  }, GIT_GUARD_TEST_TIMEOUT_MS);

  it.skipIf(
    process.platform === 'win32' ||
      checkEvidenceReproPin(AFTER_COMMIT, { root: ROOT }).status !== 'reachable' ||
      spawnSync('git', ['cat-file', '-e', `${AFTER_COMMIT}^{commit}`], {
        cwd: ROOT,
        stdio: 'ignore',
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      }).status !== 0,
  )('extracts the pinned After archive and reproduces the recorded product tree', () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-913-'));
    try {
      const extracted = spawnSync(
        'sh',
        [
          '-c',
          `git archive ${AFTER_COMMIT} | tar -x -C ${JSON.stringify(temp)}`,
        ],
        { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
      );
      expect(extracted.status, extracted.stderr).toBe(0);
      const digest = computeProductTreeDigest(temp);
      expect(digest.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
      expect(Object.keys(digest.files)).toHaveLength(
        AFTER_PRODUCT_TREE_FILE_COUNT,
      );
      expect(
        prepareAfterRoot(temp, { linkDependencies: () => {} }),
      ).toEqual({
        sha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_PRODUCT_TREE_FILE_COUNT,
      });
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }, ARCHIVE_REBUILD_TEST_TIMEOUT_MS);
});
