/**
 * Shared fixed-archive capture scaffold for the Issue #1570 resume evidence.
 *
 * The Minesweeper (t1) and Zhen Sha (t2) Before / After capture scripts build
 * two fixed `git archive` trees, link the shared checkout's `node_modules`,
 * run `vite build` plus PWA generation, serve each tree through `vite preview`
 * and capture both viewports with Chromium. Everything in that flow that is
 * not game-specific lives here:
 *
 * - fixed-archive tree validation and preparation, with a before / after
 *   content-guard injection point;
 * - the shared `node_modules` symlink, Vite + PWA build, preview start / stop
 *   and PNG size reading helpers;
 * - the generic viewport capture loop (browser context, console / pageerror
 *   collection, screenshot + sha256 capture rows and assertion recording);
 * - atomic report writing (same-directory temporary file + rename, with
 *   temporary-file cleanup on failure).
 *
 * Game-specific commits, archive roots, preview ports, scenario steps, probes
 * and assertions are injected by the calling capture script. Every helper
 * accepts its process / filesystem seams so the guard suite can exercise the
 * failure paths without launching a browser or Vite.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { CAPTURE_REPO_ROOT } from './capture-env.mjs';
import {
  captureScreenshot as defaultCaptureScreenshot,
  createDesktopContext as defaultCreateDesktopContext,
} from './capture-runtime.mjs';
import { waitForPreviewServer as defaultWaitForPreviewServer } from './preview-server.mjs';
import { computeProductTreeDigest as defaultComputeProductTreeDigest } from './product-tree-provenance.mjs';
import {
  PLAN_1570_CAPTURE_SETTINGS,
  createAssertionRecorder,
} from './plan-1570-shared.mjs';

export { createAssertionRecorder };

/** Raised when a #1570 evidence scaffold value violates the capture contract. */
export class Plan1570EvidenceError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'Plan1570EvidenceError';
  }
}

/**
 * Fixed dark / reduced-motion / zh-CN / UTC capture environment.
 *
 * Aliased to the shared {@link PLAN_1570_CAPTURE_SETTINGS} frozen object so
 * the evidence scaffold and the probe share one capture contract.
 */
export const DEFAULT_CAPTURE_SETTINGS = PLAN_1570_CAPTURE_SETTINGS;

/** Shared stable-frame screenshot options used by both evidence scripts. */
export const DEFAULT_SCREENSHOT_OPTIONS = Object.freeze({
  engine: 'chromium',
  animations: 'disabled',
  stableFrames: 2,
  stableIntervalMs: 150,
  stableAttempts: 6,
  fullPage: false,
});

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const ARCHIVE_PHASES = new Set(['before', 'after']);

function isMissingPathError(error) {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  );
}

/** Throw when `condition` is falsy, using the shared evidence error type. */
export function check(condition, message) {
  if (!condition) {
    throw new Plan1570EvidenceError(message);
  }
}

/** Repository-relative display path, always slash-separated. */
export function displayRoot(root, repoRoot = CAPTURE_REPO_ROOT) {
  return relative(resolve(repoRoot), resolve(root)).split(sep).join('/') || '.';
}

function commitForPhase(phase, commits) {
  if (!ARCHIVE_PHASES.has(phase)) {
    throw new Plan1570EvidenceError(
      `Unknown archive phase ${JSON.stringify(phase)}; expected "before" or "after".`,
    );
  }
  const commit = commits?.[phase];
  if (typeof commit !== 'string' || commit.length === 0) {
    throw new Plan1570EvidenceError(
      `Missing ${phase} archive commit; pass commits.${phase}.`,
    );
  }
  return commit;
}

/**
 * Point `<root>/node_modules` at the shared checkout `node_modules`.
 *
 * Re-running with the already-correct link is a no-op; a stale symlink is
 * replaced. A real directory is rejected instead of being deleted, because
 * removing it would destroy a per-tree dependency install.
 */
export function linkSharedDependencies(root, options = {}) {
  const {
    repoRoot = CAPTURE_REPO_ROOT,
    nodeModules = resolve(repoRoot, 'node_modules'),
    lstat = lstatSync,
    readLink = readlinkSync,
    unlink = unlinkSync,
    symlink = symlinkSync,
  } = options;
  const link = join(root, 'node_modules');
  let stats = null;
  try {
    stats = lstat(link);
  } catch (error) {
    if (!isMissingPathError(error)) {
      throw error;
    }
  }
  if (stats !== null) {
    if (stats.isSymbolicLink() && readLink(link) === nodeModules) {
      return;
    }
    if (stats.isDirectory() && !stats.isSymbolicLink()) {
      throw new Plan1570EvidenceError(
        `${displayRoot(root, repoRoot)}/node_modules is a real directory, not the shared checkout link.`,
      );
    }
    unlink(link);
  }
  symlink(nodeModules, link, 'dir');
}

/**
 * Validate and fingerprint one prepared fixed archive tree.
 *
 * `requiredFiles` are checked relative to `root` (besides `package.json`)
 * before any content guard runs. `contentGuards.before` / `.after` receive the
 * phase-specific injection context, including `readSource(relativePath)` and
 * the shared `check`, so each script supplies its own resume-prompt guard.
 * `patches.before` / `.after` name an optional in-repo patch the host applies
 * after extracting the fixed archive; the missing-tree hint then includes the
 * exact `git apply --unidiff-zero` command next to the `git archive` step.
 */
export function prepareTree(root, phase, options = {}) {
  const {
    repoRoot = CAPTURE_REPO_ROOT,
    commits,
    requiredFiles = [],
    contentGuards = {},
    patches = {},
    exists = existsSync,
    readFile = readFileSync,
    computeDigest = defaultComputeProductTreeDigest,
  } = options;
  const commit = commitForPhase(phase, commits);
  const shownRoot = displayRoot(root, repoRoot);
  const files = new Set(['package.json', ...requiredFiles]);
  const patch = patches?.[phase];
  const patchStep =
    typeof patch === 'string' && patch !== ''
      ? `\n  git apply --unidiff-zero --directory=${shownRoot} ${patch}`
      : '';
  for (const file of files) {
    check(
      exists(join(root, file)),
      `missing ${phase} product tree at ${shownRoot}; extract ` +
        `"git archive ${commit} | tar -x -C ${shownRoot}" on the host first.` +
        patchStep,
    );
  }
  const guard = contentGuards?.[phase];
  if (guard !== undefined) {
    check(
      typeof guard === 'function',
      `contentGuards.${phase} must be a function.`,
    );
    guard({
      phase,
      root,
      shownRoot,
      commit,
      readSource: (file) => String(readFile(join(root, file), 'utf8')),
      check,
    });
  }
  const digest = computeDigest(root);
  check(
    digest !== null &&
      typeof digest === 'object' &&
      typeof digest.sha256 === 'string' &&
      digest.files !== null &&
      typeof digest.files === 'object',
    `${phase}: product tree digest at ${shownRoot} is invalid.`,
  );
  return {
    root: shownRoot,
    commit,
    short: commit.slice(0, 8),
    productTreeSha256: digest.sha256,
    fileCount: Object.keys(digest.files).length,
  };
}

/**
 * Link dependencies and run the fixed tree's `vite build` + PWA generation.
 *
 * The build and PWA steps run as synchronous child processes; the first
 * non-zero status aborts the capture before the remaining step runs.
 */
export function buildTree(root, label, options = {}) {
  const {
    repoRoot = CAPTURE_REPO_ROOT,
    nodeModules = resolve(repoRoot, 'node_modules'),
    linkOptions = {},
    spawnSync: run = spawnSync,
    execPath = process.execPath,
    log = console,
  } = options;
  linkSharedDependencies(root, { repoRoot, nodeModules, ...linkOptions });
  log.log(`building ${label}: ${displayRoot(root, repoRoot)}`);
  const built = run(
    execPath,
    [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'],
    { cwd: root, stdio: 'inherit' },
  );
  check(
    built?.status === 0,
    `${label} vite build failed with status ${String(built?.status)}.`,
  );
  const pwa = run(
    execPath,
    [join(root, 'scripts', 'generate-pwa.mjs')],
    { cwd: root, stdio: 'inherit' },
  );
  check(
    pwa?.status === 0,
    `${label} PWA generation failed with status ${String(pwa?.status)}.`,
  );
  return { build: built, pwa };
}

/**
 * Start `vite preview` for one fixed archive tree on a strict host port.
 *
 * The returned child also exposes `stderrText()` with the last 4000 characters
 * of preview stderr, matching the capture scripts' previous behaviour.
 */
export function startPreview(root, options = {}) {
  const {
    port,
    host = '127.0.0.1',
    spawn: spawnChild = spawn,
    execPath = process.execPath,
  } = options;
  check(
    Number.isInteger(port) && port >= 1 && port <= 65535,
    `Invalid preview port ${JSON.stringify(port)}: expected an integer between 1 and 65535.`,
  );
  let stderr = '';
  const child = spawnChild(
    execPath,
    [
      join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
      'preview',
      '--host',
      host,
      '--port',
      String(port),
      '--strictPort',
    ],
    { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  if (child?.stderr) {
    child.stderr.setEncoding?.('utf8');
    child.stderr.on?.('data', (chunk) => {
      stderr = `${stderr}${String(chunk)}`.slice(-4000);
    });
  }
  if (child !== null && typeof child === 'object') {
    child.stderrText = () => stderr;
  }
  return child;
}

/**
 * Stop a preview child: SIGTERM first, then SIGKILL after `graceMs`.
 *
 * An already-exited child is left alone. The exit listener and grace timer
 * are released once the child exits so a completed stop leaves no pending
 * timer or listener.
 */
export async function stopPreview(child, options = {}) {
  const { graceMs = 5_000 } = options;
  if (
    child === null ||
    child === undefined ||
    child.exitCode !== null ||
    (child.signalCode !== null && child.signalCode !== undefined)
  ) {
    return;
  }
  child.kill('SIGTERM');
  await new Promise((resolvePromise) => {
    let done = false;
    let timer;
    const finish = () => {
      if (done) {
        return;
      }
      done = true;
      clearTimeout(timer);
      child.removeListener?.('exit', finish);
      resolvePromise();
    };
    timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish();
    }, graceMs);
    child.once('exit', finish);
  });
}

/**
 * Read a PNG's IHDR dimensions, rejecting anything that is not a PNG header.
 */
export function screenshotSize(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  check(
    bytes.length >= 24 && bytes.subarray(0, 8).equals(PNG_SIGNATURE),
    'capture is not a PNG',
  );
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Attach console-error / pageerror collectors to a page and return the list. */
export function attachPageErrorCollectors(page) {
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

/**
 * Fixed lead time between the installed capture clock and the pause target.
 *
 * It has to outlast the bounded goto / selector waits that precede the pause
 * (30s goto plus three 20s waits in the Tetris duel capture); ten minutes
 * keeps the target ahead of the running fake clock with a wide margin. A page
 * stalled in an unbounded wait (for example `document.fonts.ready`) past that
 * lead can still pass a target that is already in the past.
 */
export const CAPTURE_CLOCK_PAUSE_OFFSET_MS = 10 * 60 * 1000;

function clockTimeMs(value) {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === 'number') {
    return value;
  }
  return typeof value === 'string' ? Date.parse(value) : Number.NaN;
}

/**
 * Pause a Playwright fake clock at a fixed target derived from the installed
 * time, never from a value read out of the page.
 *
 * `page.clock.install({ time })` keeps fake time advancing in real time while
 * the page loads. Reading `Date.now()` from the page and handing it straight
 * back to `pauseAt` races that advance: a single 1ms tick during the round
 * trip makes Playwright throw `Cannot fast-forward to the past`. A target far
 * beyond any plausible load time cannot fall behind the running fake clock;
 * `pauseAt` fast-forwards (firing each due timer at most once) and freezes the
 * clock so the later `runFor` steps stay deterministic.
 *
 * Precondition: `fixedClock` must be the same instant passed to
 * `page.clock.install({ time })`, and `offsetMs` must exceed the time elapsed
 * before pausing. The default ten-minute lead is far above the capture's
 * bounded load waits; a page stalled longer than that can still pass a target
 * that is already in the past.
 *
 * Returns the target Date handed to `pauseAt`.
 */
export async function pauseCaptureClock(
  page,
  fixedClock,
  offsetMs = CAPTURE_CLOCK_PAUSE_OFFSET_MS,
) {
  const installedAt = clockTimeMs(fixedClock);
  check(
    Number.isFinite(installedAt),
    `pauseCaptureClock needs a valid fixedClock, got ${JSON.stringify(fixedClock)}`,
  );
  check(
    Number.isFinite(offsetMs) && offsetMs > 0,
    `pauseCaptureClock needs a positive offsetMs, got ${String(offsetMs)}`,
  );
  const target = new Date(installedAt + offsetMs);
  await page.clock.pauseAt(target);
  return target;
}

/**
 * Capture both viewports of one fixed archive tree through the shared loop.
 *
 * The loop owns the preview lifecycle, desktop contexts, console / pageerror
 * collection, stable-frame screenshot call, PNG dimensions / sha256 row and
 * assertion map. `scenario` drives the game-specific page interactions and
 * returns `{ probe, fileName?, ...rowFields }`; `assertPhase` adds the
 * game-specific assertions through the supplied `assert`.
 */
export async function capturePhase(browser, phase, root, productTree, options = {}) {
  const {
    repoRoot = CAPTURE_REPO_ROOT,
    port,
    evidenceDir,
    viewports,
    screenshotName,
    scenario,
    assertPhase,
    settings = DEFAULT_CAPTURE_SETTINGS,
    screenshotOptions = {},
    startPreview: startPreviewImpl = startPreview,
    stopPreview: stopPreviewImpl = stopPreview,
    waitForPreviewServer: waitForPreviewImpl = defaultWaitForPreviewServer,
    createDesktopContext: createContext = defaultCreateDesktopContext,
    captureScreenshot: captureScreenshotImpl = defaultCaptureScreenshot,
    readFile = readFileSync,
  } = options;
  check(
    typeof scenario === 'function',
    'capturePhase requires a scenario callback.',
  );
  check(
    typeof screenshotName === 'function',
    'capturePhase requires a screenshotName callback.',
  );
  check(
    Array.isArray(viewports) && viewports.length > 0,
    'capturePhase requires at least one viewport.',
  );
  check(
    typeof evidenceDir === 'string' && evidenceDir.length > 0,
    'capturePhase requires an evidenceDir.',
  );
  check(
    Number.isInteger(port),
    `capturePhase requires an integer preview port (got ${JSON.stringify(port)}).`,
  );
  const captureSettings = { ...DEFAULT_CAPTURE_SETTINGS, ...settings };
  const server = startPreviewImpl(root, { port });
  const origin = `http://127.0.0.1:${String(port)}`;
  const captures = [];
  const assertions = {};
  try {
    await waitForPreviewImpl(server, {
      origin,
      port,
      serverName: 'preview',
    });
    for (const viewport of viewports) {
      const context = await createContext(browser, {
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
        colorScheme: captureSettings.colorScheme,
        reducedMotion: captureSettings.reducedMotion,
        locale: captureSettings.locale,
        timezoneId: captureSettings.timezoneId,
      });
      try {
        const page = await context.newPage();
        const errors = attachPageErrorCollectors(page);
        const label = `${phase} ${viewport.name}`;
        const scenarioResult = await scenario({
          page,
          context,
          phase,
          viewport,
          origin,
          label,
          errors,
        });
        const {
          probe,
          fileName: scenarioFileName,
          ...rowFields
        } = scenarioResult ?? {};
        check(
          probe !== null && typeof probe === 'object',
          `${label}: scenario must return a probe object.`,
        );
        const fileName = scenarioFileName ?? screenshotName(phase, viewport);
        await captureScreenshotImpl(page, fileName, {
          ...DEFAULT_SCREENSHOT_OPTIONS,
          outputDir: evidenceDir,
          colorScheme: captureSettings.colorScheme,
          reducedMotion: captureSettings.reducedMotion,
          ...screenshotOptions,
        });
        const bytes = readFile(join(repoRoot, evidenceDir, fileName));
        const size = screenshotSize(bytes);
        const { assertions: phaseAssertions, assert } =
          createAssertionRecorder(label);
        if (typeof assertPhase === 'function') {
          await assertPhase({
            assert,
            probe,
            errors,
            size,
            bytes,
            viewport,
            phase,
            label,
            origin,
            root,
            productTree,
            scenarioResult,
            fileName,
          });
        }
        assertions[label] = phaseAssertions;
        captures.push({
          phase,
          viewport: viewport.name,
          file: `${evidenceDir}/${fileName}`,
          width: size.width,
          height: size.height,
          bytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          ...rowFields,
          probe,
          assertions: phaseAssertions,
        });
      } finally {
        await context.close();
      }
    }
  } finally {
    await stopPreviewImpl(server);
  }
  return { phase, productTree, captures, assertions };
}

let reportTempCounter = 0;

/**
 * Write a JSON report atomically: same-directory temporary file, then rename.
 *
 * The serialized text is `${JSON.stringify(report, null, 2)}\n`. When writing
 * or renaming fails, the temporary file is removed (ignoring a missing temp)
 * and the original error is rethrown, so a failed capture never leaves a
 * partial report or `.tmp` leftover behind.
 */
export function writeReportAtomically(filePath, report, options = {}) {
  const {
    serialize = (value) => `${JSON.stringify(value, null, 2)}\n`,
    writeFile = writeFileSync,
    rename = renameSync,
    unlink = unlinkSync,
  } = options;
  const contents = serialize(report);
  reportTempCounter += 1;
  const tempPath = `${filePath}.${process.pid}-${reportTempCounter}.tmp`;
  try {
    writeFile(tempPath, contents);
    rename(tempPath, filePath);
  } catch (error) {
    try {
      unlink(tempPath);
    } catch {
      // The temporary file may never have been created; keep the original error.
    }
    throw error;
  }
  return filePath;
}
