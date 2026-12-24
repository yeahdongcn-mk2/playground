import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, Page } from '@playwright/test';
import type { ChildProcess } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PLAN_1570_CAPTURE_SETTINGS,
  Plan1570CaptureError,
  createAssertionRecorder as createSharedAssertionRecorder,
} from '../../scripts/lib/plan-1570-shared.mjs';
import {
  CAPTURE_CLOCK_PAUSE_OFFSET_MS,
  DEFAULT_CAPTURE_SETTINGS,
  Plan1570EvidenceError,
  attachPageErrorCollectors,
  buildTree,
  capturePhase,
  check,
  createAssertionRecorder,
  displayRoot,
  linkSharedDependencies,
  pauseCaptureClock,
  prepareTree,
  screenshotSize,
  startPreview,
  stopPreview,
  writeReportAtomically,
  type Plan1570ArchivePhase,
  type Plan1570CapturePhaseOptions,
  type Plan1570PinnedTree,
  type Plan1570PrepareTreeOptions,
  type Plan1570Viewport,
} from '../../scripts/lib/plan-1570-evidence.mjs';

const EVIDENCE_MODULE_PATH = fileURLToPath(
  new URL('../../scripts/lib/plan-1570-evidence.mjs', import.meta.url),
);

function countQuotedLiteral(source: string, literal: string): number {
  const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return source.match(new RegExp(`['"]${escaped}['"]`, 'g'))?.length ?? 0;
}

const BEFORE_COMMIT = '2cbf6dae6446ce974fa4a0dc2e9f8fa32185fc71';
const AFTER_COMMIT = '7574ebdbb905ab6147eb35c4d2641fb50612bb0f';
const COMMITS = { before: BEFORE_COMMIT, after: AFTER_COMMIT };
const DIGEST = {
  sha256: 'a'.repeat(64),
  files: {
    'package.json': '0'.repeat(64),
    'src/view.ts': '1'.repeat(64),
  },
} as const;

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'plan-1570-evidence-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function pngBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(24);
  Buffer.from('89504e470d0a1a0a', 'hex').copy(bytes, 0);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

function writeTree(root: string, viewSource: string): void {
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'package.json'), '{}');
  writeFileSync(join(root, 'src', 'view.ts'), viewSource);
}

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

async function thrownByAsync(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to reject');
}

type FakePreviewChild = EventEmitter & {
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  kill: (signal?: NodeJS.Signals | number) => boolean;
  stderr: EventEmitter & { setEncoding?: (encoding: string) => void };
  stderrText?: () => string;
};

function fakePreviewChild(): FakePreviewChild {
  const child = new EventEmitter() as FakePreviewChild;
  child.exitCode = null;
  child.signalCode = null;
  child.stderr = new EventEmitter() as EventEmitter & {
    setEncoding?: (encoding: string) => void;
  };
  child.kill = () => true;
  return child;
}

type SpawnFn = typeof import('node:child_process').spawn;

interface CaptureHarnessOverrides {
  readonly scenario?: Plan1570CapturePhaseOptions['scenario'];
  readonly assertPhase?: Plan1570CapturePhaseOptions['assertPhase'];
  readonly waitForPreviewServer?: Plan1570CapturePhaseOptions['waitForPreviewServer'];
}

function captureHarness(overrides: CaptureHarnessOverrides = {}) {
  const repoRoot = tempDir();
  const evidenceDir = 'evidence/plan-1570-fixture';
  mkdirSync(join(repoRoot, evidenceDir), { recursive: true });
  const root = join(repoRoot, '.plan', 'plan-1570-fixture');
  const tree: Plan1570PinnedTree = {
    root: '.plan/plan-1570-fixture',
    commit: BEFORE_COMMIT,
    short: BEFORE_COMMIT.slice(0, 8),
    productTreeSha256: DIGEST.sha256,
    fileCount: 2,
  };
  const viewports: Plan1570Viewport[] = [
    { name: '1440x1000', width: 1440, height: 1000 },
    { name: '320x640', width: 320, height: 640 },
  ];
  const server = fakePreviewChild();
  const state = {
    closed: 0,
    created: 0,
    contextOptions: [] as Array<Record<string, unknown> | undefined>,
    currentViewport: undefined as Plan1570Viewport | undefined,
  };
  const createDesktopContext = async (
    _browser: unknown,
    options?: Record<string, unknown>,
  ) => {
    state.created += 1;
    state.contextOptions.push(options);
    const page = new EventEmitter();
    return {
      newPage: async () => page,
      close: async () => {
        state.closed += 1;
      },
    };
  };
  const startPreviewSpy = vi.fn(() => server);
  const stopPreviewSpy = vi.fn(async () => {});
  const waitForPreviewSpy = vi.fn(async () => {});
  const captureScreenshot = async (_page: unknown, name: string) => {
    const viewport = state.currentViewport;
    if (viewport === undefined) {
      throw new Error('scenario did not select a viewport');
    }
    writeFileSync(
      join(repoRoot, evidenceDir, name),
      pngBytes(viewport.width, viewport.height),
    );
  };
  const scenario =
    overrides.scenario ??
    (async ({ viewport }: { viewport: Plan1570Viewport }) => {
      state.currentViewport = viewport;
      return {
        probe: { status: 'ready' },
        playedBeforeReload: { step: 7 },
      };
    });
  const options: Plan1570CapturePhaseOptions = {
    repoRoot,
    port: 4683,
    evidenceDir,
    viewports,
    screenshotName: (phase, viewport) => `${phase}-test-${viewport.name}.png`,
    scenario,
    assertPhase: overrides.assertPhase,
    startPreview:
      startPreviewSpy as unknown as Plan1570CapturePhaseOptions['startPreview'],
    stopPreview:
      stopPreviewSpy as unknown as Plan1570CapturePhaseOptions['stopPreview'],
    waitForPreviewServer: (overrides.waitForPreviewServer ??
      waitForPreviewSpy) as unknown as Plan1570CapturePhaseOptions['waitForPreviewServer'],
    createDesktopContext:
      createDesktopContext as unknown as Plan1570CapturePhaseOptions['createDesktopContext'],
    captureScreenshot:
      captureScreenshot as unknown as Plan1570CapturePhaseOptions['captureScreenshot'],
  };
  const run = () =>
    capturePhase({} as unknown as Browser, 'before', root, tree, options);
  return {
    repoRoot,
    evidenceDir,
    root,
    tree,
    viewports,
    server,
    state,
    startPreviewSpy,
    stopPreviewSpy,
    waitForPreviewSpy,
    options,
    run,
  };
}

describe('plan-1570 fixed archive tree preparation', () => {
  it('prepares a fixed archive tree and returns its provenance', () => {
    const repoRoot = tempDir();
    const root = join(repoRoot, '.plan', 'plan-1570-t1-before');
    writeTree(root, 'plain board');
    const tree = prepareTree(root, 'before', {
      repoRoot,
      commits: COMMITS,
      requiredFiles: ['src/view.ts'],
      computeDigest: () => DIGEST,
    });
    expect(tree).toEqual({
      root: '.plan/plan-1570-t1-before',
      commit: BEFORE_COMMIT,
      short: '2cbf6dae',
      productTreeSha256: DIGEST.sha256,
      fileCount: 2,
    });
  });

  it('rejects a missing fixed archive tree and names the pinned commit', () => {
    const repoRoot = tempDir();
    const root = join(repoRoot, '.plan', 'plan-1570-t1-before');
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'package.json'), '{}');
    const error = thrownBy(() =>
      prepareTree(root, 'before', {
        repoRoot,
        commits: COMMITS,
        requiredFiles: ['src/view.ts'],
        computeDigest: () => DIGEST,
      }),
    );
    expect(error).toBeInstanceOf(Plan1570EvidenceError);
    expect((error as Error).message).toBe(
      'missing before product tree at .plan/plan-1570-t1-before; extract ' +
        `"git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-1570-t1-before" ` +
        'on the host first.',
    );

    const missingPackageRoot = join(repoRoot, '.plan', 'plan-1570-t1-after');
    mkdirSync(missingPackageRoot, { recursive: true });
    expect(() =>
      prepareTree(missingPackageRoot, 'after', {
        repoRoot,
        commits: COMMITS,
        computeDigest: () => DIGEST,
      }),
    ).toThrow(
      `missing after product tree at .plan/plan-1570-t1-after; extract ` +
        `"git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1570-t1-after" ` +
        'on the host first.',
    );
    expect(() =>
      prepareTree(missingPackageRoot, 'after', {
        repoRoot,
        commits: COMMITS,
        patches: { after: 'evidence/plan-1570/t1-minesweeper/after-product.patch' },
        computeDigest: () => DIGEST,
      }),
    ).toThrow(
      `missing after product tree at .plan/plan-1570-t1-after; extract ` +
        `"git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1570-t1-after" ` +
        'on the host first.\n' +
        '  git apply --unidiff-zero --directory=.plan/plan-1570-t1-after ' +
        'evidence/plan-1570/t1-minesweeper/after-product.patch',
    );
  });

  it('runs the injected before/after content guards against the extracted source', () => {
    const repoRoot = tempDir();
    const root = join(repoRoot, '.plan', 'plan-1570-t2-after');
    writeTree(root, 'plain duel');
    const seen: Array<{ phase: Plan1570ArchivePhase; commit: string }> = [];
    const contentGuards: NonNullable<
      Plan1570PrepareTreeOptions['contentGuards']
    > = {
      before: (context) => {
        const { phase, shownRoot, commit, readSource } = context;
        const guardCheck: typeof check = context.check;
        seen.push({ phase, commit });
        const source = readSource('src/view.ts');
        guardCheck(
          !source.includes('run-resume'),
          `${phase}: ${shownRoot} unexpectedly contains the resume prompt.`,
        );
      },
      after: (context) => {
        const { phase, shownRoot, commit, readSource } = context;
        const guardCheck: typeof check = context.check;
        seen.push({ phase, commit });
        const source = readSource('src/view.ts');
        guardCheck(
          source.includes('run-resume') && source.includes('run-discard'),
          `${phase}: ${shownRoot} does not contain the resume prompt.`,
        );
      },
    };
    const prepare = (phase: Plan1570ArchivePhase) =>
      prepareTree(root, phase, {
        repoRoot,
        commits: COMMITS,
        requiredFiles: ['src/view.ts'],
        contentGuards,
        computeDigest: () => DIGEST,
      });

    expect(prepare('before').short).toBe('2cbf6dae');
    expect(() => prepare('after')).toThrow(
      'after: .plan/plan-1570-t2-after does not contain the resume prompt.',
    );
    expect(seen).toEqual([
      { phase: 'before', commit: BEFORE_COMMIT },
      { phase: 'after', commit: AFTER_COMMIT },
    ]);

    writeFileSync(
      join(root, 'src', 'view.ts'),
      'run-resume run-discard run-resume-prompt',
    );
    expect(() => prepare('before')).toThrow(
      'before: .plan/plan-1570-t2-after unexpectedly contains the resume prompt.',
    );
    expect(prepare('after').commit).toBe(AFTER_COMMIT);
  });

  it('rejects an unknown archive phase or a missing phase commit', () => {
    const repoRoot = tempDir();
    expect(() =>
      prepareTree(join(repoRoot, 'tree'), 'during' as Plan1570ArchivePhase, {
        repoRoot,
        commits: COMMITS,
      }),
    ).toThrow(/Unknown archive phase/);
    expect(() =>
      prepareTree(join(repoRoot, 'tree'), 'before', {
        repoRoot,
        commits: { before: '', after: AFTER_COMMIT },
      }),
    ).toThrow(/Missing before archive commit/);
  });

  it('formats repository-relative display roots', () => {
    expect(displayRoot('/repo/.plan/tree', '/repo')).toBe('.plan/tree');
    expect(displayRoot('/repo', '/repo')).toBe('.');
  });
});

describe('plan-1570 shared dependencies and build', () => {
  it('links shared node_modules idempotently, replaces stale links and rejects real directories', () => {
    const repoRoot = tempDir();
    mkdirSync(join(repoRoot, 'node_modules'), { recursive: true });
    const root = join(repoRoot, 'tree');
    mkdirSync(root, { recursive: true });
    linkSharedDependencies(root, { repoRoot });
    const link = join(root, 'node_modules');
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link)).toBe(join(repoRoot, 'node_modules'));
    const firstLink = lstatSync(link).ino;
    linkSharedDependencies(root, { repoRoot });
    expect(lstatSync(link).ino).toBe(firstLink);

    unlinkSync(link);
    const staleTarget = join(repoRoot, 'stale-node-modules');
    mkdirSync(staleTarget, { recursive: true });
    symlinkSync(staleTarget, link, 'dir');
    linkSharedDependencies(root, { repoRoot });
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readlinkSync(link)).toBe(join(repoRoot, 'node_modules'));

    const realRoot = join(repoRoot, 'real-tree');
    mkdirSync(join(realRoot, 'node_modules'), { recursive: true });
    expect(() => linkSharedDependencies(realRoot, { repoRoot })).toThrow(
      'real-tree/node_modules is a real directory, not the shared checkout link.',
    );
    expect(lstatSync(join(realRoot, 'node_modules')).isDirectory()).toBe(true);
  });

  it('builds a fixed tree with vite and then PWA generation', () => {
    const repoRoot = tempDir();
    mkdirSync(join(repoRoot, 'node_modules'), { recursive: true });
    const root = join(repoRoot, '.plan', 'tree');
    mkdirSync(root, { recursive: true });
    const calls: Array<{
      command: string;
      args: readonly string[];
      options: { cwd: string; stdio: string };
    }> = [];
    const logs: string[] = [];
    const run = (
      command: string,
      args: readonly string[],
      options: { cwd: string; stdio: 'inherit' },
    ) => {
      calls.push({ command, args, options });
      return { status: 0 };
    };
    const result = buildTree(root, 'before (2cbf6dae)', {
      repoRoot,
      spawnSync: run,
      execPath: '/usr/bin/node',
      log: {
        log: (message: string) => {
          logs.push(message);
        },
      },
    });
    expect(result).toEqual({
      build: { status: 0 },
      pwa: { status: 0 },
    });
    expect(calls).toEqual([
      {
        command: '/usr/bin/node',
        args: [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'],
        options: { cwd: root, stdio: 'inherit' },
      },
      {
        command: '/usr/bin/node',
        args: [join(root, 'scripts', 'generate-pwa.mjs')],
        options: { cwd: root, stdio: 'inherit' },
      },
    ]);
    expect(logs).toEqual(['building before (2cbf6dae): .plan/tree']);
    expect(lstatSync(join(root, 'node_modules')).isSymbolicLink()).toBe(true);
  });

  it('fails the build when vite fails and does not run PWA generation', () => {
    const repoRoot = tempDir();
    mkdirSync(join(repoRoot, 'node_modules'), { recursive: true });
    const root = join(repoRoot, '.plan', 'tree');
    mkdirSync(root, { recursive: true });
    const argsSeen: string[][] = [];
    const run = (
      _command: string,
      args: readonly string[],
      _options: { cwd: string; stdio: 'inherit' },
    ) => {
      argsSeen.push([...args]);
      return { status: 2 };
    };
    const error = thrownBy(() =>
      buildTree(root, 'before (2cbf6dae)', {
        repoRoot,
        spawnSync: run,
        execPath: 'node',
        log: { log: () => {} },
      }),
    );
    expect(error).toBeInstanceOf(Plan1570EvidenceError);
    expect((error as Error).message).toBe(
      'before (2cbf6dae) vite build failed with status 2.',
    );
    expect(argsSeen).toHaveLength(1);
  });

  it('fails the build when PWA generation fails', () => {
    const repoRoot = tempDir();
    mkdirSync(join(repoRoot, 'node_modules'), { recursive: true });
    const root = join(repoRoot, '.plan', 'tree');
    mkdirSync(root, { recursive: true });
    const responses = [{ status: 0 }, { status: 3 }];
    const argsSeen: string[][] = [];
    const run = (
      _command: string,
      args: readonly string[],
      _options: { cwd: string; stdio: 'inherit' },
    ) => {
      argsSeen.push([...args]);
      return responses.shift() ?? { status: 1 };
    };
    const error = thrownBy(() =>
      buildTree(root, 'after (7574ebdb)', {
        repoRoot,
        spawnSync: run,
        execPath: 'node',
        log: { log: () => {} },
      }),
    );
    expect(error).toBeInstanceOf(Plan1570EvidenceError);
    expect((error as Error).message).toBe(
      'after (7574ebdb) PWA generation failed with status 3.',
    );
    expect(argsSeen).toHaveLength(2);
  });
});

describe('plan-1570 preview lifecycle', () => {
  it('starts vite preview on the fixed port and records bounded stderr', () => {
    const root = '/tmp/plan-1570-tree';
    const child = fakePreviewChild();
    const spawnFake = vi.fn(
      (
        _command: string,
        _args: readonly string[],
        _options: { cwd: string; stdio: readonly string[] },
      ) => child,
    );
    const started = startPreview(root, {
      port: 4683,
      spawn: spawnFake as unknown as SpawnFn,
    });
    expect(started).toBe(child);
    expect(spawnFake).toHaveBeenCalledWith(
      process.execPath,
      [
        join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
        'preview',
        '--host',
        '127.0.0.1',
        '--port',
        '4683',
        '--strictPort',
      ],
      { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
    );
    child.stderr.emit('data', 'boom');
    expect(started.stderrText?.()).toBe('boom');
    child.stderr.emit('data', 'x'.repeat(5000));
    expect(started.stderrText?.()).toHaveLength(4000);
  });

  it('rejects an invalid preview port before spawning', () => {
    const spawnFake = vi.fn();
    expect(() =>
      startPreview('/tmp/plan-1570-tree', {
        port: Number.NaN,
        spawn: spawnFake as unknown as SpawnFn,
      }),
    ).toThrow(/Invalid preview port/);
    expect(spawnFake).not.toHaveBeenCalled();
  });

  it('stops a running preview with SIGTERM and escalates to SIGKILL after grace', async () => {
    const graceful = fakePreviewChild();
    const gracefulSignals: Array<NodeJS.Signals | number | undefined> = [];
    graceful.kill = (signal) => {
      gracefulSignals.push(signal);
      return true;
    };
    const stopping = stopPreview(graceful as unknown as ChildProcess, {
      graceMs: 100,
    });
    expect(gracefulSignals).toEqual(['SIGTERM']);
    graceful.emit('exit', 0, null);
    await stopping;
    expect(gracefulSignals).toEqual(['SIGTERM']);

    const stubborn = fakePreviewChild();
    const stubbornSignals: Array<NodeJS.Signals | number | undefined> = [];
    stubborn.kill = (signal) => {
      stubbornSignals.push(signal);
      return true;
    };
    await stopPreview(stubborn as unknown as ChildProcess, { graceMs: 1 });
    expect(stubbornSignals).toEqual(['SIGTERM', 'SIGKILL']);
  });

  it('leaves an already exited preview alone', async () => {
    const exited = fakePreviewChild();
    exited.exitCode = 1;
    const kill = vi.fn(() => true);
    exited.kill = kill;
    await stopPreview(exited as unknown as ChildProcess);
    expect(kill).not.toHaveBeenCalled();
  });

  it('stops the preview when the preview server never becomes ready', async () => {
    const harness = captureHarness();
    const waitFailure = new Error('preview exited before it became ready');
    const waitForPreviewServer = vi.fn(async () => {
      throw waitFailure;
    });
    const failing = captureHarness({
      waitForPreviewServer:
        waitForPreviewServer as unknown as Plan1570CapturePhaseOptions['waitForPreviewServer'],
    });
    const error = await thrownByAsync(() => failing.run());
    expect(error).toBe(waitFailure);
    expect(waitForPreviewServer).toHaveBeenCalledWith(failing.server, {
      origin: 'http://127.0.0.1:4683',
      port: 4683,
      serverName: 'preview',
    });
    expect(failing.state.created).toBe(0);
    expect(failing.state.closed).toBe(0);
    expect(failing.startPreviewSpy).toHaveBeenCalledWith(failing.root, {
      port: 4683,
    });
    expect(failing.stopPreviewSpy).toHaveBeenCalledWith(failing.server);
    expect(harness.startPreviewSpy).not.toHaveBeenCalled();
  });
});

describe('plan-1570 capture loop primitives', () => {
  it('reads PNG dimensions and rejects non-PNG or truncated captures', () => {
    expect(screenshotSize(pngBytes(1440, 1000))).toEqual({
      width: 1440,
      height: 1000,
    });
    expect(() => screenshotSize(Buffer.from('not-a-png'))).toThrow(
      'capture is not a PNG',
    );
    expect(() =>
      screenshotSize(Buffer.from('89504e470d0a1a0a', 'hex')),
    ).toThrow('capture is not a PNG');
  });

  it('collects console errors and page errors and records assertions', () => {
    const page = new EventEmitter();
    const errors = attachPageErrorCollectors(page as unknown as Page);
    page.emit('console', { type: () => 'error', text: () => 'boom' });
    page.emit('console', { type: () => 'log', text: () => 'ignored' });
    page.emit('pageerror', new Error('page boom'));
    expect(errors).toEqual(['console: boom', 'pageerror: page boom']);

    const { assertions, assert } = createAssertionRecorder('after 320x640');
    assert('one', true);
    assert('two', 1, 'detail');
    expect(assertions).toEqual(['one', 'two']);
    const failure = thrownBy(() => assert('bad', false, 'why'));
    expect(failure).toBeInstanceOf(Plan1570CaptureError);
    expect(failure).not.toBeInstanceOf(Plan1570EvidenceError);
    expect((failure as Error).message).toBe(
      'after 320x640: bad failed (why)',
    );
    expect(assertions).toEqual(['one', 'two']);
    const noDetail = thrownBy(() => assert('plain-bad', false));
    expect(noDetail).toBeInstanceOf(Plan1570CaptureError);
    expect((noDetail as Error).message).toBe(
      'after 320x640: plain-bad failed',
    );
    expect(() => check(false, 'plain failure')).toThrow(Plan1570EvidenceError);
  });

  it('captures every viewport with the shared environment, screenshot row and assertions', async () => {
    const harness = captureHarness({
      assertPhase: ({ assert, probe, errors, size, viewport, phase }) => {
        assert(
          'no-console-or-page-errors',
          errors.length === 0,
          errors.join('; '),
        );
        expect(phase).toBe('before');
        expect((probe as { status: string }).status).toBe('ready');
        assert(
          'png-matches-viewport',
          size.width === viewport.width && size.height === viewport.height,
          JSON.stringify(size),
        );
      },
    });
    const result = await harness.run();
    expect(result.phase).toBe('before');
    expect(result.productTree).toEqual(harness.tree);
    expect(result.assertions).toEqual({
      'before 1440x1000': [
        'no-console-or-page-errors',
        'png-matches-viewport',
      ],
      'before 320x640': ['no-console-or-page-errors', 'png-matches-viewport'],
    });
    expect(result.captures).toHaveLength(2);
    const first = result.captures[0];
    expect(first).toBeDefined();
    expect(first?.viewport).toBe('1440x1000');
    expect(first?.file).toBe(
      `${harness.evidenceDir}/before-test-1440x1000.png`,
    );
    expect(first?.width).toBe(1440);
    expect(first?.height).toBe(1000);
    const bytes = readFileSync(
      join(harness.repoRoot, harness.evidenceDir, 'before-test-1440x1000.png'),
    );
    expect(first?.bytes).toBe(bytes.length);
    expect(first?.sha256).toBe(
      createHash('sha256').update(bytes).digest('hex'),
    );
    expect(first?.probe).toEqual({ status: 'ready' });
    expect(first?.playedBeforeReload).toEqual({ step: 7 });
    expect(Object.keys(first ?? {})).toEqual([
      'phase',
      'viewport',
      'file',
      'width',
      'height',
      'bytes',
      'sha256',
      'playedBeforeReload',
      'probe',
      'assertions',
    ]);
    expect(harness.state.created).toBe(2);
    expect(harness.state.closed).toBe(2);
    expect(harness.state.contextOptions).toEqual([
      {
        viewport: { width: 1440, height: 1000 },
        deviceScaleFactor: 1,
        colorScheme: 'dark',
        reducedMotion: 'reduce',
        locale: 'zh-CN',
        timezoneId: 'UTC',
      },
      {
        viewport: { width: 320, height: 640 },
        deviceScaleFactor: 1,
        colorScheme: 'dark',
        reducedMotion: 'reduce',
        locale: 'zh-CN',
        timezoneId: 'UTC',
      },
    ]);
    expect(harness.startPreviewSpy).toHaveBeenCalledWith(harness.root, {
      port: 4683,
    });
    expect(harness.waitForPreviewSpy).toHaveBeenCalledWith(harness.server, {
      origin: 'http://127.0.0.1:4683',
      port: 4683,
      serverName: 'preview',
    });
    expect(harness.stopPreviewSpy).toHaveBeenCalledWith(harness.server);
  });

  it('closes the context and stops the preview when the scenario fails', async () => {
    const scenarioFailure = new Error('page interaction failed');
    const harness = captureHarness({
      scenario: async () => {
        throw scenarioFailure;
      },
    });
    const error = await thrownByAsync(() => harness.run());
    expect(error).toBe(scenarioFailure);
    expect(harness.state.created).toBe(1);
    expect(harness.state.closed).toBe(1);
    expect(harness.stopPreviewSpy).toHaveBeenCalledTimes(1);
  });

  it('closes the context and stops the preview when an assertion fails', async () => {
    const harness = captureHarness({
      assertPhase: ({ assert }) => {
        assert('forced-failure', false, 'boom');
      },
    });
    const error = await thrownByAsync(() => harness.run());
    expect(error).toBeInstanceOf(Plan1570CaptureError);
    expect(error).not.toBeInstanceOf(Plan1570EvidenceError);
    expect((error as Error).message).toBe(
      'before 1440x1000: forced-failure failed (boom)',
    );
    expect(harness.state.created).toBe(1);
    expect(harness.state.closed).toBe(1);
    expect(harness.stopPreviewSpy).toHaveBeenCalledTimes(1);
  });
});

describe('plan-1570 evidence shared contract migration', () => {
  it('reuses the shared frozen capture settings and assertion recorder', () => {
    expect(DEFAULT_CAPTURE_SETTINGS).toBe(PLAN_1570_CAPTURE_SETTINGS);
    expect(Object.isFrozen(DEFAULT_CAPTURE_SETTINGS)).toBe(true);
    expect(DEFAULT_CAPTURE_SETTINGS).toEqual({
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezoneId: 'UTC',
    });
    expect(createAssertionRecorder).toBe(createSharedAssertionRecorder);
  });

  it('keeps fixed environment literals and a second recorder factory out of the module source', () => {
    const source = readFileSync(EVIDENCE_MODULE_PATH, 'utf8');
    for (const literal of ['dark', 'reduce', 'zh-CN', 'UTC']) {
      expect(
        countQuotedLiteral(source, literal),
        `fixed environment literal ${literal}`,
      ).toBe(0);
    }
    expect(source).not.toMatch(
      /(?:^|\n)\s*(?:export\s+)?(?:async\s+)?function\s+createAssertionRecorder\b/,
    );
    expect(source).not.toMatch(
      /(?:^|\n)\s*(?:export\s+)?const\s+createAssertionRecorder\s*=/,
    );
    expect(source).not.toMatch(/(?:^|\n)\s*(?:export\s+)?class\s+Plan1570CaptureError\b/);
    expect(source).toContain(
      'export const DEFAULT_CAPTURE_SETTINGS = PLAN_1570_CAPTURE_SETTINGS;',
    );
    expect(source).toMatch(/from\s+['"]\.\/plan-1570-shared\.mjs['"]/);
    expect(source).toMatch(/export\s*\{\s*createAssertionRecorder\s*\};/);
  });
});

describe('plan-1570 atomic report writing', () => {
  it('writes formatted JSON through a temporary file and replaces the target', () => {
    const dir = tempDir();
    const target = join(dir, 'capture-report.json');
    writeFileSync(target, 'old report');
    let renamedFrom = '';
    let renamedTo = '';
    const report = { phase: 'before', count: 2 };
    const written = writeReportAtomically(target, report, {
      rename: (from, to) => {
        renamedFrom = from;
        renamedTo = to;
        expect(existsSync(from)).toBe(true);
        renameSync(from, to);
      },
    });
    expect(written).toBe(target);
    expect(renamedFrom.endsWith('.tmp')).toBe(true);
    expect(renamedTo).toBe(target);
    expect(readFileSync(target, 'utf8')).toBe(
      `${JSON.stringify(report, null, 2)}\n`,
    );
    expect(readdirSync(dir)).toEqual(['capture-report.json']);
  });

  it('cleans the temporary file and keeps the old report when rename fails', () => {
    const dir = tempDir();
    const target = join(dir, 'capture-report.json');
    writeFileSync(target, 'previous report');
    const failure = new Error('rename refused');
    let renamedFrom = '';
    const caught = thrownBy(() =>
      writeReportAtomically(
        target,
        { ok: true },
        {
          rename: (from, to) => {
            renamedFrom = from;
            expect(to).toBe(target);
            throw failure;
          },
        },
      ),
    );
    expect(caught).toBe(failure);
    expect(renamedFrom.endsWith('.tmp')).toBe(true);
    expect(readFileSync(target, 'utf8')).toBe('previous report');
    expect(readdirSync(dir)).toEqual(['capture-report.json']);
  });

  it('cleans a partially written temporary file when writing fails', () => {
    const dir = tempDir();
    const target = join(dir, 'capture-report.json');
    const failure = new Error('disk full');
    const caught = thrownBy(() =>
      writeReportAtomically(
        target,
        { ok: true },
        {
          writeFile: (path, data) => {
            writeFileSync(path, data.slice(0, 4));
            throw failure;
          },
        },
      ),
    );
    expect(caught).toBe(failure);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('writes nothing when serializing the report fails', () => {
    const dir = tempDir();
    const target = join(dir, 'capture-report.json');
    const failure = new Error('unserializable report');
    const caught = thrownBy(() =>
      writeReportAtomically(
        target,
        { ok: true },
        {
          serialize: () => {
            throw failure;
          },
        },
      ),
    );
    expect(caught).toBe(failure);
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('plan-1570 deterministic capture clock pause', () => {
  it('pauses at a fixed target derived from the installed clock without reading the page', async () => {
    const paused: Array<Date | number | string> = [];
    const evaluate = vi.fn(async () => {
      throw new Error('a page clock read would race pauseAt');
    });
    const page = {
      evaluate,
      clock: {
        pauseAt: vi.fn(async (time: Date | number | string) => {
          paused.push(time);
        }),
      },
    } as unknown as Page;
    const fixedClock = '2026-12-23T12:00:00Z';
    const target = await pauseCaptureClock(page, fixedClock);
    expect(evaluate).not.toHaveBeenCalled();
    expect(paused).toEqual([target]);
    expect(target).toBeInstanceOf(Date);
    expect(target.getTime()).toBe(
      Date.parse(fixedClock) + CAPTURE_CLOCK_PAUSE_OFFSET_MS,
    );
    // The bounded pre-pause waits in openClockDuelPage total ~90s (30s goto
    // plus three 20s waits); keep a wide margin above that worst case. The
    // unbounded fonts.ready wait is covered by the helper's precondition.
    expect(CAPTURE_CLOCK_PAUSE_OFFSET_MS).toBeGreaterThanOrEqual(120_000);
  });

  it('pauses ahead of a fake clock that has advanced during page load and the round trip', async () => {
    // Mirror Playwright's fake clock: it keeps advancing in real time while
    // the page loads and during the pauseAt RPC. A target read out of the page
    // can already be in the past; the fixed target stays far ahead.
    const startedAt = Date.parse('2026-12-23T12:00:00Z');
    let now = startedAt + 5_000;
    const paused: Array<Date | number | string> = [];
    const page = {
      evaluate: vi.fn(async () => {
        throw new Error('the helper must not read the advancing page clock');
      }),
      clock: {
        pauseAt: vi.fn(async (time: Date | number | string) => {
          paused.push(time);
          now += 1;
          const targetMs =
            time instanceof Date
              ? time.getTime()
              : typeof time === 'number'
                ? time
                : Date.parse(time);
          if (targetMs < now) {
            throw new Error('clock.pauseAt: Error: Cannot fast-forward to the past');
          }
          now = targetMs;
        }),
      },
    } as unknown as Page;
    const target = await pauseCaptureClock(page, '2026-12-23T12:00:00Z');
    expect(target.getTime()).toBe(
      startedAt + CAPTURE_CLOCK_PAUSE_OFFSET_MS,
    );
    expect(target.getTime()).toBeGreaterThan(now - 1);
    expect(paused).toEqual([target]);
    expect(now).toBe(target.getTime());
  });

  it('accepts Date and numeric clocks and rejects an invalid clock or offset', async () => {
    const paused: Array<Date | number | string> = [];
    const page = {
      clock: {
        pauseAt: vi.fn(async (time: Date | number | string) => {
          paused.push(time);
        }),
      },
    } as unknown as Page;
    const fixed = new Date('2026-12-23T12:00:00Z');
    const fromDate = await pauseCaptureClock(page, fixed, 60_000);
    const fromNumber = await pauseCaptureClock(page, fixed.getTime(), 60_000);
    expect(fromDate.getTime()).toBe(fixed.getTime() + 60_000);
    expect(fromNumber.getTime()).toBe(fromDate.getTime());
    expect(paused).toHaveLength(2);
    await expect(pauseCaptureClock(page, 'not-a-date')).rejects.toThrow(
      /pauseCaptureClock needs a valid fixedClock/,
    );
    for (const offsetMs of [0, -1, Number.NaN]) {
      await expect(
        pauseCaptureClock(page, '2026-12-23T12:00:00Z', offsetMs),
      ).rejects.toThrow(/pauseCaptureClock needs a positive offsetMs/);
    }
    expect(paused).toHaveLength(2);
  });
});
