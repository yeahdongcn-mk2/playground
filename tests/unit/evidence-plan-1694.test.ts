import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { describe, expect, it, vi } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import { MANIFEST_CAPTURE_ATTEMPTS } from '../../scripts/lib/capture-runtime.mjs';
import { PLAN_1570_CAPTURE_ENVIRONMENT } from '../../scripts/lib/plan-1570-shared.mjs';
import { digestProductTreeFiles } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the Snake two-player (duel) Before / After evidence
 * (Issue #1694 / subtask t2).
 *
 * The six PNGs are produced by `evidence/plan-1694/capture.mjs` inside the
 * fixed Playwright container from two git-archive product trees. Before is the
 * issue baseline 572d08f6 (ready layer without the two-player entry); After is
 * the product head 250fd86f (the #1801 duel DOM view: desktop-only
 * `snake-duel-start`, a round in progress with two snakes and both scores, and
 * the「玩家 1 胜」settlement layer). This suite never runs the capture or a
 * browser: it re-reads the committed bytes and fails when the file list, PNG
 * sizes, byte counts, sha256 values, report provenance, README recapture
 * recipe, capture-script pins, or the docs/screenshots source index
 * (immutable links) drifts.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1694';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const BEFORE_MANIFEST_PATH = join(EVIDENCE_DIR, 'before-product-tree.json');
const AFTER_MANIFEST_PATH = join(EVIDENCE_DIR, 'after-product-tree.json');
const SCREENSHOTS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const ISSUE = 1694;
const SUBTASK = 't2';
const BEFORE_COMMIT = '572d08f6c5c9194e4a825217bebf8131b41338a3';
const BEFORE_SHORT = '572d08f6';
const AFTER_COMMIT = '250fd86ff6528297258b9a21bd181ce0c10431c1';
const AFTER_SHORT = '250fd86f';
const BEFORE_PRODUCT_TREE_SHA256 =
  '57e0967b3ee1b261ff9db725d6a8e385ba51b6171aed346a8f62d1f641e354b2';
const AFTER_PRODUCT_TREE_SHA256 =
  '958d06a4532e70162d8d5dbddd1eb31a31c808fbe1f265b76ba701aa3c9905cd';
const BEFORE_FILE_COUNT = 171;
const AFTER_FILE_COUNT = 171;
const BEFORE_ROOT = '.plan/plan-1694-before';
const AFTER_ROOT = '.plan/plan-1694-after';
const PREVIEW_PORT = 4831;
const FIXED_CLOCK = '2026-12-22T12:00:00Z';
const SEED = 37;
const SNAKE_HASH = `#/games/snake?debug=1&seed=${String(SEED)}`;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const SCREENSHOTS_INDEX_HEADING =
  '## 贪食蛇双人同屏 Before/After 来源（Issue #1694 / 子任务 t2）';
const EVIDENCE_README_LINK_PATH = 'evidence/plan-1694/README.md';
const GITHUB_BLOB_BASE = 'https://github.com/yeahdongcn-mk2/playground/blob/';
// The resampler's miss hint must tell the caller to pin the observed sha256,
// re-run so the capture script publishes the new PNG evidence and report, then
// sync the README table and the guard test before a confirming re-run.
const MISS_HINT_FRAGMENTS = [
  'Set DUEL_PROGRESS_SHA256 / DUEL_RESULT_SHA256',
  'evidence/plan-1694/capture.mjs',
  'to the observed sha256',
  'publish the new committed PNG evidence and capture-report.json',
  'bytes / sha256 table in evidence/plan-1694/README.md',
  'tests/unit/evidence-plan-1694.test.ts',
  're-run to confirm.',
];
// The README's post-miss steps must follow that same executable order instead
// of asking for a copy out of the temporary directory, which main() removes in
// its finally block on both success and failure.
const MISS_RECOVERY_STEPS = [
  'observed:',
  '`DUEL_PROGRESS_SHA256` / `DUEL_RESULT_SHA256`',
  '再次运行完整采集命令',
  '`renameSync`',
  'capture-report.json',
  '`tests/unit/evidence-plan-1694.test.ts`',
  '最后再运行一次完整采集命令',
];
const DEFAULT_MANIFEST_MISS_HINT =
  'Re-run when the host load drops; if the page changed intentionally, ' +
  're-run with --allow-new-bytes and update the manifest.';
const SOURCE_FILES = [
  'src/games/snake/snake-view.ts',
  'src/games/snake/snake.css',
  'src/games/snake/duel.ts',
  'src/games/snake/duel-scene.ts',
  'src/games/snake/duel-view-contract.ts',
  'src/games/snake/duel-view-copy.ts',
  'src/games/snake/debug.ts',
];
const CHANGED_SOURCE_FILES = [
  'src/games/snake/snake-view.ts',
  'src/games/snake/snake.css',
];

type Phase = 'before' | 'after';
type ViewportName = '1440x1000' | '320x640';
type SceneName = 'ready' | 'duel-progress' | 'duel-result';

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scene: SceneName;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  { file: 'before-ready-1440x1000.png', phase: 'before', scene: 'ready', viewport: '1440x1000', width: 1440, height: 1000, bytes: 374344, sha256: 'cc50ff9d8bb3bfe4fb2d2aa96e52f508fe2b07e36fd69c9aeab32aa29ce9bedd' },
  { file: 'after-ready-1440x1000.png', phase: 'after', scene: 'ready', viewport: '1440x1000', width: 1440, height: 1000, bytes: 378216, sha256: '41517e4b745a95db2c2c4cfe0cf8ae1bc9ec24779fe8b7b7228401ac5e934111' },
  { file: 'before-ready-320x640.png', phase: 'before', scene: 'ready', viewport: '320x640', width: 320, height: 640, bytes: 125817, sha256: '239cf0a45f3a5610d23419f751f19cf00a2542d43cd8900e16bcbbf6b03199fa' },
  { file: 'after-ready-320x640.png', phase: 'after', scene: 'ready', viewport: '320x640', width: 320, height: 640, bytes: 125817, sha256: '239cf0a45f3a5610d23419f751f19cf00a2542d43cd8900e16bcbbf6b03199fa' },
  { file: 'after-duel-progress-1440x1000.png', phase: 'after', scene: 'duel-progress', viewport: '1440x1000', width: 1440, height: 1000, bytes: 223893, sha256: '5f1215ab00b75f3dfad21cec238beb656173e902278568a288ff4e909031a78b' },
  { file: 'after-duel-result-1440x1000.png', phase: 'after', scene: 'duel-result', viewport: '1440x1000', width: 1440, height: 1000, bytes: 417982, sha256: 'c1d979652dfb968f435c229ab073a3d31326cdcbcb61e2b15a4de7e659d2e4db' },
];

const EXPECTED_FILES = [
  'README.md',
  'capture.mjs',
  'capture-report.json',
  'before-product-tree.json',
  'after-product-tree.json',
  ...SHOTS.map((shot) => shot.file),
].sort();

interface Rect {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
}

interface EntryProbe {
  readonly text: string | null;
  readonly display: string | null;
  readonly visible: boolean;
  readonly rect: Rect | null;
}

interface HudProbe {
  readonly hidden: boolean;
  readonly display: string | null;
  readonly visible: boolean;
  readonly rect: Rect | null;
  readonly player1Label: string | null;
  readonly player2Label: string | null;
  readonly player1Score: string | null;
  readonly player2Score: string | null;
  readonly pauseText: string | null;
}

interface ActionProbe {
  readonly text: string | null;
  readonly rect: Rect | null;
  readonly visible: boolean;
}

interface ResultProbe {
  readonly hidden: boolean;
  readonly visible: boolean;
  readonly title: string | null;
  readonly playAgain: ActionProbe | null;
  readonly backToLobby: ActionProbe | null;
}

interface Cell {
  readonly x: number;
  readonly y: number;
}

interface DuelPlayerProbe {
  readonly snake: readonly Cell[];
  readonly direction: string;
  readonly score: number;
  readonly alive: boolean;
}

interface DuelProbe {
  readonly width: number;
  readonly height: number;
  readonly status: string;
  readonly winner: string | null;
  readonly stepMs: number;
  readonly food: Cell | null;
  readonly player1: DuelPlayerProbe;
  readonly player2: DuelPlayerProbe;
}

interface Probe {
  readonly title: string;
  readonly h1: string;
  readonly hash: string;
  readonly gameStatus: string | null;
  readonly readyOverlay: {
    readonly hidden: boolean | null;
    readonly visible: boolean;
    readonly title: string | null;
  };
  readonly entry: EntryProbe | null;
  readonly hud: HudProbe | null;
  readonly result: ResultProbe | null;
  readonly duel: DuelProbe | null;
  readonly single: {
    readonly status: string;
    readonly score: number;
    readonly snakeLength: number;
  } | null;
  readonly storageKeys: readonly string[];
  readonly runSavePresent: boolean;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly scrollHeight: number;
    readonly clientHeight: number;
  };
  readonly environment: {
    readonly dark: boolean;
    readonly reducedMotion: boolean;
    readonly locale: string;
    readonly timezone: string;
  };
}

interface CaptureRow {
  readonly fileName: string;
  readonly file: string;
  readonly phase: Phase;
  readonly scene: SceneName;
  readonly viewport: ViewportName;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly fullPage: boolean;
  readonly advanceMs?: number;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly probe: Probe;
  readonly assertions: readonly string[];
}

interface Provenance {
  readonly root: string;
  readonly commit: string;
  readonly short: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly manifest: string;
  readonly sources: Readonly<Record<string, string | null>>;
}

interface ScenarioReport {
  readonly scene: SceneName;
  readonly name: string;
  readonly url: string;
  readonly phases: readonly Phase[];
  readonly viewports: readonly ViewportName[];
  readonly advanceMs?: number;
  readonly steps: readonly string[];
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly title: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: { readonly before: Provenance; readonly after: Provenance };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly dpr: string;
    readonly platform: string;
    readonly expectedPlatform: string;
    readonly imageRepository: string;
    readonly imageTag: string;
    readonly imageDigest: string;
    readonly browserVersion: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly clock: string;
  readonly seed: number;
  readonly page: string;
  readonly viewports: readonly {
    readonly name: ViewportName;
    readonly width: number;
    readonly height: number;
    readonly dpr: number;
    readonly fullPage: boolean;
  }[];
  readonly scenarios: readonly ScenarioReport[];
  readonly captures: readonly CaptureRow[];
  readonly assertions: Readonly<Record<string, readonly string[]>>;
}

interface ProductTreeManifest {
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly files: Readonly<Record<string, string>>;
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const beforeManifest = JSON.parse(
  readFileSync(BEFORE_MANIFEST_PATH, 'utf8'),
) as ProductTreeManifest;
const afterManifest = JSON.parse(
  readFileSync(AFTER_MANIFEST_PATH, 'utf8'),
) as ProductTreeManifest;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const screenshotsReadme = readFileSync(SCREENSHOTS_README_PATH, 'utf8');

function pngSize(bytes: Buffer): { readonly width: number; readonly height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function rowFor(shot: Shot): CaptureRow {
  const row = report.captures.find(
    (candidate) =>
      candidate.phase === shot.phase &&
      candidate.scene === shot.scene &&
      candidate.viewport === shot.viewport,
  );
  if (row === undefined) {
    throw new Error(`missing capture row: ${shot.phase} ${shot.scene} ${shot.viewport}`);
  }
  return row;
}

function shotFor(file: string): Shot {
  const shot = SHOTS.find((candidate) => candidate.file === file);
  if (shot === undefined) {
    throw new Error(`missing shot definition: ${file}`);
  }
  return shot;
}

function functionSource(name: string): string {
  const start = captureSource.indexOf(`async function ${name}(`);
  if (start < 0) {
    throw new Error(`missing capture function: ${name}`);
  }
  const end = captureSource.indexOf('\n}\n', start);
  return captureSource.slice(start, end === -1 ? undefined : end + 3);
}

function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

function markdownCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function tableRowCells(
  text: string,
  matches: (line: string) => boolean,
  label: string,
): string[] {
  const rows = text
    .split(/\r?\n/)
    .filter((line) => line.trim().startsWith('|') && matches(line));
  expect(rows, `${label}: expected exactly one table row`).toHaveLength(1);
  return markdownCells(rows[0] ?? '');
}

function plainCell(cell: string | undefined): string {
  return (cell ?? '').replace(/`/g, '');
}

function rowLabel(row: CaptureRow): string {
  if (row.scene === 'ready') {
    return `${row.phase} ready ${row.viewport}`;
  }
  return `${row.phase} ${row.scene} ${row.viewport}`;
}

function inViewport(rectangle: Rect | null, viewport: Probe['viewport']): boolean {
  return (
    rectangle !== null &&
    rectangle.top >= 0 &&
    rectangle.left >= 0 &&
    rectangle.right <= viewport.width + 0.5 &&
    rectangle.bottom <= viewport.height + 0.5
  );
}

const screenshotSection = section(screenshotsReadme, SCREENSHOTS_INDEX_HEADING);

describe('evidence/plan-1694 Snake duel evidence guard', () => {
  it('commits README, capture script, report, both manifests and exactly 6 PNGs', () => {
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `missing ${file}`).toBe(true);
    }
    expect(readdirSync(EVIDENCE_DIR).sort(), 'evidence directory file list').toEqual(
      EXPECTED_FILES,
    );
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      'no temporary capture leftovers',
    ).toEqual([]);
    expect(SHOTS).toHaveLength(6);
    expect(new Set(SHOTS.map((shot) => shot.file)).size).toBe(6);
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.png')),
      'PNG count',
    ).toHaveLength(6);
    expect(
      readdirSync(EVIDENCE_DIR)
        .filter((file) => file.endsWith('.json'))
        .sort(),
    ).toEqual(
      ['after-product-tree.json', 'before-product-tree.json', 'capture-report.json'].sort(),
    );
  });

  it('keeps every committed PNG at the recorded size with the recorded sha256', () => {
    expect(report.captures, 'capture row count').toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngSize(bytes), `${shot.file} IHDR size`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(bytes.length, `${shot.file} byte size`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      const row = rowFor(shot);
      expect(row.file).toBe(`${EVIDENCE_RELATIVE}/${shot.file}`);
      expect(row.fileName).toBe(shot.file);
      expect(row.phase).toBe(shot.phase);
      expect(row.scene).toBe(shot.scene);
      expect(row.viewport).toBe(shot.viewport);
      expect(row.width).toBe(shot.width);
      expect(row.height).toBe(shot.height);
      expect(row.bytes).toBe(shot.bytes);
      expect(row.sha256).toBe(shot.sha256);
      expect(row.dpr).toBe(1);
      expect(row.fullPage).toBe(false);
      expect(row.viewportPixels).toEqual({
        width: shot.viewport === '1440x1000' ? 1440 : 320,
        height: shot.viewport === '1440x1000' ? 1000 : 640,
      });
      if (shot.scene === 'duel-progress') {
        expect(row.advanceMs).toBe(480);
      } else if (shot.scene === 'duel-result') {
        expect(row.advanceMs).toBe(2000);
      } else {
        expect(row.advanceMs).toBeUndefined();
      }
    }
    expect(
      report.captures.map((row) => row.fileName).sort(),
      'capture rows match the committed PNG file set',
    ).toEqual(SHOTS.map((shot) => shot.file).sort());
  });

  it('resamples the duel screenshots from fresh pages without overwriting evidence on a miss', async () => {
    const progress = shotFor('after-duel-progress-1440x1000.png');
    const result = shotFor('after-duel-result-1440x1000.png');
    const progressBytes = readFileSync(join(EVIDENCE_DIR, progress.file));
    expect(createHash('sha256').update(progressBytes).digest('hex')).toBe(
      progress.sha256,
    );

    // The resampler pins the committed sha256 values and delegates the fresh-page
    // sampling loop, hash comparison and close handling to the shared helper.
    // The script only supplies openPage/prepare/write hooks; prepare returns
    // the `{ probe, errors }` sample and write targets the temporary directory.
    expect(captureSource).toContain('captureManifestedScreenshot,');
    expect(captureSource).toContain('MANIFEST_CAPTURE_ATTEMPTS,');
    expect(captureSource).toContain(
      `const DUEL_PROGRESS_SHA256 =\n  '${progress.sha256}';`,
    );
    expect(captureSource).toContain(
      `const DUEL_RESULT_SHA256 =\n  '${result.sha256}';`,
    );
    const resampler = functionSource('resampleDuelScreenshot');
    expect(resampler).toContain('return captureManifestedScreenshot({');
    expect(resampler).toContain('expectedSha256,');
    expect(resampler).toContain('attempts: MANIFEST_CAPTURE_ATTEMPTS,');
    expect(resampler).toContain('missHint: DUEL_MISS_HINT,');
    expect(resampler).toContain('openPage,');
    expect(resampler).toContain('prepare: preparePage,');
    expect(resampler).toContain('closePage: (page) => page.context().close(),');
    expect(resampler).toContain('write: writeScreenshot,');
    expect([
      ...captureSource.matchAll(/captureManifestedScreenshot\(/g),
    ]).toHaveLength(1);
    expect(captureSource).toContain('const DUEL_MISS_HINT =');
    for (const fragment of MISS_HINT_FRAGMENTS) {
      expect(captureSource, `missHint fragment ${fragment}`).toContain(fragment);
    }
    expect(resampler).toContain('openPage = () => openFreshDuelPage(browser),');
    expect(resampler).toContain('preparePage = async (page) => {');
    expect(resampler).toContain('await replay(page);');
    expect(resampler).toContain(
      'return { probe: await page.evaluate(snakeProbe), errors };',
    );
    expect(captureSource).toContain('export async function resampleDuelScreenshot(');
    expect(resampler).toContain('captureScreenshot(page, fileName, {');
    expect(resampler).toContain('outputDir: TEMP_PATH,');
    expect(resampler).toContain('capturedBytes: bytes,');
    // No local attempt loop, hash comparison, screenshot or filesystem write:
    // those belong to captureManifestedScreenshot / the write hook.
    expect(resampler).not.toMatch(/\bfor\s*\(|\bwhile\s*\(/);
    expect(resampler).not.toContain('let sample');
    expect(resampler).not.toContain('sample =');
    expect(resampler).not.toContain('check(sample');
    expect(resampler).not.toContain('createHash');
    expect(resampler).not.toContain('sha256');
    expect(resampler).not.toContain('writeFileSync');
    expect(resampler).not.toContain('renameSync');
    expect(resampler).not.toContain('page.screenshot');
    expect(resampler).not.toContain('newPage');
    expect(resampler).not.toContain('outputDir: EVIDENCE_DIR,');
    expect(resampler).not.toContain('outputDir: EVIDENCE_PATH,');
    expect(resampler).not.toContain('allowNewBytes');
    expect(resampler).not.toContain('--allow-new-bytes');
    expect(resampler).not.toContain('update the manifest');
    expect(resampler).not.toContain('EVIDENCE_PATH');
    expect(resampler).not.toContain('writeReportAtomically');
    expect(captureSource).not.toContain('allowNewBytes');
    expect(captureSource).not.toContain('--allow-new-bytes');
    expect(captureSource).not.toContain('update the manifest');
    expect(functionSource('captureProgress')).toContain(
      'expectedSha256: DUEL_PROGRESS_SHA256,',
    );
    expect(functionSource('captureProgress')).toContain(
      'replay: async (page) => {',
    );
    expect(functionSource('captureProgress')).not.toContain('outputDir');
    expect(functionSource('captureResult')).toContain(
      'expectedSha256: DUEL_RESULT_SHA256,',
    );
    expect(functionSource('captureResult')).toContain(
      'replay: async (page) => {',
    );
    expect(functionSource('captureResult')).not.toContain('outputDir');
    const mainSource = functionSource('main');
    const afterCaptureIndex = mainSource.indexOf(
      "await capturePhase(browser, 'after', AFTER_PATH, afterTree, captures, assertions);",
    );
    expect(afterCaptureIndex).toBeGreaterThanOrEqual(0);
    expect(
      mainSource.indexOf(
        'renameSync(join(TEMP_PATH, row.fileName), join(EVIDENCE_PATH, row.fileName));',
      ),
    ).toBeGreaterThan(afterCaptureIndex);
    expect(
      mainSource.indexOf(
        'writeReportAtomically(join(EVIDENCE_PATH, REPORT_NAME), report);',
      ),
    ).toBeGreaterThan(afterCaptureIndex);

    const snapshotEvidence = (): Record<string, string> =>
      Object.fromEntries(
        readdirSync(EVIDENCE_DIR)
          .sort()
          .map((file) => {
            const path = join(EVIDENCE_DIR, file);
            const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
            return [file, `${String(statSync(path).mtimeMs)}:${digest}`] as const;
          }),
      );
    const evidenceBefore = snapshotEvidence();
    // Exercise the script's real TEMP_PATH write target, then clean it up.
    const tempDir = join(ROOT, '.plan', 'plan-1694-captures');
    const tempPath = join(tempDir, progress.file);
    const captureModuleUrl = pathToFileURL(SCRIPT_PATH).href;
    const { resampleDuelScreenshot } = (await import(captureModuleUrl)) as {
      resampleDuelScreenshot: (
        browser: unknown,
        origin: string,
        options: {
          readonly fileName: string;
          readonly expectedSha256: string;
          readonly replay: (page: Page) => Promise<void>;
        },
        deps: {
          readonly openPage: () => Promise<Page>;
          readonly preparePage: (page: Page) => Promise<{
            readonly probe: unknown;
            readonly errors: unknown;
          }>;
        },
      ) => Promise<{ readonly probe: unknown; readonly errors: unknown }>;
    };
    const fakePage = (
      screenshot: () => Buffer,
      contexts: Array<{ readonly close: ReturnType<typeof vi.fn> }>,
    ): Page => {
      const close = vi.fn(async () => {});
      const context = { close };
      contexts.push(context);
      return {
        context: () => context,
        screenshot: vi.fn(async () => screenshot()),
        viewportSize: () => ({ width: 1440, height: 1000 }),
      } as unknown as Page;
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      rmSync(tempPath, { force: true });
      const wrongBytes = Buffer.from('1-LSB raster variant');
      const missContexts: Array<{ readonly close: ReturnType<typeof vi.fn> }> = [];
      const missPrepare = vi.fn(async () => ({
        probe: { gameStatus: 'running' },
        errors: { console: [], pageErrors: [] },
      }));
      let missError: unknown = null;
      try {
        await resampleDuelScreenshot(
          {},
          'http://127.0.0.1:4831',
          {
            fileName: progress.file,
            expectedSha256: progress.sha256,
            replay: async () => {},
          },
          {
            openPage: async () => fakePage(() => wrongBytes, missContexts),
            preparePage: missPrepare,
          },
        );
      } catch (error) {
        missError = error;
      }
      expect(missError, 'resampler rejects when no fresh page matches').toBeInstanceOf(
        Error,
      );
      const missMessage = missError instanceof Error ? missError.message : '';
      expect(missMessage).toContain(
        'Nothing was written. Set DUEL_PROGRESS_SHA256 / DUEL_RESULT_SHA256',
      );
      for (const fragment of MISS_HINT_FRAGMENTS) {
        expect(missMessage, `miss error fragment ${fragment}`).toContain(fragment);
      }
      expect(missMessage, 'miss error keeps the recorded file sha256').toContain(
        `did not reproduce the recorded ${progress.file} sha256 ${progress.sha256} ` +
          `in ${String(MANIFEST_CAPTURE_ATTEMPTS)} fresh pages`,
      );
      expect(missMessage).not.toContain('--allow-new-bytes');
      expect(missMessage).not.toContain('update the manifest');
      expect(missMessage).not.toContain(DEFAULT_MANIFEST_MISS_HINT);
      expect(missPrepare).toHaveBeenCalledTimes(MANIFEST_CAPTURE_ATTEMPTS);
      expect(missContexts).toHaveLength(MANIFEST_CAPTURE_ATTEMPTS);
      for (const context of missContexts) {
        expect(context.close).toHaveBeenCalledTimes(1);
      }
      expect(existsSync(tempPath)).toBe(false);
      expect(snapshotEvidence()).toEqual(evidenceBefore);

      // A later fresh page that reproduces the committed bytes is the only
      // sample written, and the script's own write path still targets the
      // temporary directory instead of the evidence directory.
      let samples = 0;
      const matchContexts: Array<{ readonly close: ReturnType<typeof vi.fn> }> = [];
      const matchPrepare = vi.fn(async () => ({
        probe: { gameStatus: 'running' },
        errors: { console: [], pageErrors: [] },
      }));
      const sample = await resampleDuelScreenshot(
        {},
        'http://127.0.0.1:4831',
        {
          fileName: progress.file,
          expectedSha256: progress.sha256,
          replay: async () => {},
        },
        {
          openPage: async () => {
            samples += 1;
            return fakePage(
              () => (samples === 1 ? wrongBytes : progressBytes),
              matchContexts,
            );
          },
          preparePage: matchPrepare,
        },
      );
      expect(samples).toBe(2);
      expect(sample).toEqual({
        probe: { gameStatus: 'running' },
        errors: { console: [], pageErrors: [] },
      });
      expect(matchPrepare).toHaveBeenCalledTimes(2);
      expect(matchContexts).toHaveLength(2);
      for (const context of matchContexts) {
        expect(context.close).toHaveBeenCalledTimes(1);
      }
      expect(existsSync(tempPath)).toBe(true);
      expect(readFileSync(tempPath).equals(progressBytes)).toBe(true);
      expect(snapshotEvidence()).toEqual(evidenceBefore);
      for (const shot of [progress, result]) {
        expect(
          createHash('sha256')
            .update(readFileSync(join(EVIDENCE_DIR, shot.file)))
            .digest('hex'),
          `${shot.file} committed sha256 after resampling`,
        ).toBe(shot.sha256);
      }
    } finally {
      warn.mockRestore();
      log.mockRestore();
      rmSync(tempPath, { force: true });
      if (existsSync(tempDir) && readdirSync(tempDir).length === 0) {
        rmdirSync(tempDir);
      }
    }
  });

  it('pins the Before baseline and the After product tree in the report', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(ISSUE);
    expect(report.subtask).toBe(SUBTASK);
    expect(report.title).toContain('双人');
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.clock).toBe(FIXED_CLOCK);
    expect(report.seed).toBe(SEED);
    expect(report.page).toBe(SNAKE_HASH);
    expect(report.environment).toEqual({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: '1',
      platform: 'linux/amd64',
      expectedPlatform: 'linux/amd64',
      imageRepository: 'mcr.microsoft.com/playwright',
      imageTag: 'v1.64.1-noble',
      imageDigest: PLAYWRIGHT_IMAGE_PIN.digest,
      browserVersion: '156.0.8078.80',
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(PLAN_1570_CAPTURE_ENVIRONMENT).toEqual({
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.viewports).toEqual([
      { name: '1440x1000', width: 1440, height: 1000, dpr: 1, fullPage: false },
      { name: '320x640', width: 320, height: 640, dpr: 1, fullPage: false },
    ]);
    expect(report.scenarios.map((scenario) => scenario.scene)).toEqual([
      'ready',
      'duel-progress',
      'duel-result',
    ]);
    const scenarios = Object.fromEntries(
      report.scenarios.map((scenario) => [scenario.scene, scenario]),
    ) as Record<SceneName, ScenarioReport>;
    expect(scenarios.ready.url).toBe(SNAKE_HASH);
    expect(scenarios.ready.phases).toEqual(['before', 'after']);
    expect(scenarios.ready.viewports).toEqual(['1440x1000', '320x640']);
    expect(scenarios.ready.steps.length).toBeGreaterThanOrEqual(3);
    expect(scenarios['duel-progress'].url).toBe(SNAKE_HASH);
    expect(scenarios['duel-progress'].phases).toEqual(['after']);
    expect(scenarios['duel-progress'].viewports).toEqual(['1440x1000']);
    expect(scenarios['duel-progress'].advanceMs).toBe(480);
    expect(scenarios['duel-progress'].steps.length).toBeGreaterThanOrEqual(3);
    expect(scenarios['duel-result'].url).toBe(SNAKE_HASH);
    expect(scenarios['duel-result'].phases).toEqual(['after']);
    expect(scenarios['duel-result'].viewports).toEqual(['1440x1000']);
    expect(scenarios['duel-result'].advanceMs).toBe(2000);
    expect(scenarios['duel-result'].steps.length).toBeGreaterThanOrEqual(3);

    const expectedProvenance = [
      [report.provenance.before, BEFORE_ROOT, BEFORE_COMMIT, BEFORE_SHORT],
      [report.provenance.after, AFTER_ROOT, AFTER_COMMIT, AFTER_SHORT],
    ] as const;
    for (const [provenance, root, commit, short] of expectedProvenance) {
      expect(provenance.root).toBe(root);
      expect(provenance.commit).toBe(commit);
      expect(provenance.short).toBe(short);
      expect(provenance.manifest).toBe(
        commit === BEFORE_COMMIT ? 'before-product-tree.json' : 'after-product-tree.json',
      );
      expect(Object.keys(provenance.sources)).toEqual(SOURCE_FILES);
    }
    expect(report.provenance.before).toMatchObject({
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    });
    expect(report.provenance.after).toMatchObject({
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });

    for (const [manifest, commit, digest, count] of [
      [beforeManifest, BEFORE_COMMIT, BEFORE_PRODUCT_TREE_SHA256, BEFORE_FILE_COUNT],
      [afterManifest, AFTER_COMMIT, AFTER_PRODUCT_TREE_SHA256, AFTER_FILE_COUNT],
    ] as const) {
      expect(manifest.commit).toBe(commit);
      expect(manifest.productTreeSha256).toBe(digest);
      expect(manifest.fileCount).toBe(count);
      expect(Object.keys(manifest.files)).toHaveLength(count);
      expect(digestProductTreeFiles(manifest.files)).toBe(digest);
    }
    for (const file of SOURCE_FILES) {
      const beforeHash = report.provenance.before.sources[file] ?? null;
      const afterHash = report.provenance.after.sources[file] ?? null;
      expect(beforeHash, `before source ${file}`).toBe(beforeManifest.files[file] ?? null);
      expect(afterHash, `after source ${file}`).toBe(afterManifest.files[file] ?? null);
      expect(beforeHash, `before source ${file} sha256`).toMatch(/^[0-9a-f]{64}$/);
      expect(afterHash, `after source ${file} sha256`).toMatch(/^[0-9a-f]{64}$/);
    }
    for (const file of CHANGED_SOURCE_FILES) {
      expect(
        report.provenance.before.sources[file],
        `${file} must differ between Before and After`,
      ).not.toBe(report.provenance.after.sources[file]);
    }
    for (const file of SOURCE_FILES.filter((name) => !CHANGED_SOURCE_FILES.includes(name))) {
      expect(
        report.provenance.before.sources[file],
        `${file} must be unchanged between Before and After`,
      ).toBe(report.provenance.after.sources[file]);
    }
  });

  it('records the ready, duel-progress and duel-result probe states and assertions', () => {
    expect(Object.keys(report.assertions)).toHaveLength(6);
    for (const row of report.captures) {
      const label = rowLabel(row);
      const expectedAssertions = report.assertions[label];
      expect(expectedAssertions, `report assertion list ${label}`).toBeDefined();
      expect(row.assertions, `${label} assertions`).toEqual(expectedAssertions);
      for (const assertion of [
        'no-console-or-page-errors',
        'scenario-hash',
        'viewport-matches',
        'dark-reduced-motion',
        'locale-and-timezone',
        'no-horizontal-scroll',
        'no-run-save-written',
        'png-dimensions',
      ]) {
        expect(row.assertions, `${label} ${assertion}`).toContain(assertion);
      }
      const probe = row.probe;
      expect(probe.hash).toBe(SNAKE_HASH);
      expect(probe.viewport).toEqual(row.viewportPixels);
      expect(probe.overflow.scrollWidth).toBeLessThanOrEqual(probe.overflow.clientWidth);
      expect(probe.environment).toEqual({
        dark: true,
        reducedMotion: true,
        locale: 'zh-CN',
        timezone: 'UTC',
      });
      expect(probe.runSavePresent).toBe(false);
      expect(probe.storageKeys).toEqual(['playground:v1:snake.lastPlayed']);

      if (row.scene === 'ready') {
        expect(probe.gameStatus).toBe('ready');
        expect(probe.readyOverlay.hidden).toBe(false);
        expect(probe.readyOverlay.visible).toBe(true);
        expect(probe.readyOverlay.title).toBe('吃掉果实，别撞墙');
        expect(probe.single).toEqual({ status: 'ready', score: 0, snakeLength: 3 });
        expect(probe.duel).toBeNull();
        if (row.phase === 'before') {
          expect(probe.entry).toBeNull();
          expect(row.assertions).toContain('duel-entry-absent');
          expect(row.assertions).not.toContain('duel-entry-present');
        } else if (row.viewport === '1440x1000') {
          expect(probe.entry).not.toBeNull();
          expect(probe.entry?.text).toBe('双人对战');
          expect(probe.entry?.visible).toBe(true);
          expect(probe.entry?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
          expect(inViewport(probe.entry?.rect ?? null, probe.viewport)).toBe(true);
          expect(probe.hud?.hidden).toBe(true);
          expect(probe.hud?.visible).toBe(false);
          expect(probe.hud?.player1Label).toBe('玩家 1');
          expect(probe.hud?.player2Label).toBe('玩家 2');
          for (const assertion of [
            'duel-entry-present',
            'duel-entry-visible',
            'duel-entry-copy',
            'duel-entry-at-least-44px',
            'duel-entry-in-viewport',
            'duel-hud-starts-hidden',
          ]) {
            expect(row.assertions).toContain(assertion);
          }
        } else {
          expect(probe.entry).not.toBeNull();
          expect(probe.entry?.display).toBe('none');
          expect(probe.entry?.visible).toBe(false);
          expect(row.assertions).toContain('duel-entry-present');
          expect(row.assertions).toContain('duel-entry-hidden-narrow');
        }
      } else if (row.scene === 'duel-progress') {
        expect(probe.gameStatus).toBe('running');
        expect(probe.duel?.status).toBe('running');
        expect(probe.duel?.winner).toBeNull();
        const player1 = probe.duel?.player1;
        const player2 = probe.duel?.player2;
        expect(player1?.alive).toBe(true);
        expect(player2?.alive).toBe(true);
        expect(player1?.snake).toHaveLength(4);
        expect(player2?.snake).toHaveLength(3);
        expect(player1?.snake[0]).toEqual({ x: 8, y: 10 });
        expect(player2?.snake[0]).toEqual({ x: 11, y: 10 });
        expect(player1?.score).toBe(10);
        expect(player2?.score).toBe(0);
        expect(probe.hud?.hidden).toBe(false);
        expect(probe.hud?.visible).toBe(true);
        expect(probe.hud?.player1Label).toBe('玩家 1');
        expect(probe.hud?.player2Label).toBe('玩家 2');
        expect(probe.hud?.player1Score).toBe('10');
        expect(probe.hud?.player2Score).toBe('0');
        expect(probe.hud?.pauseText).toBe('暂停');
        expect(probe.result?.hidden).toBe(true);
        expect(probe.result?.visible).toBe(false);
        for (const assertion of [
          'game-status-running',
          'duel-snapshot-running',
          'duel-two-snakes-alive',
          'duel-two-snakes-moved',
          'duel-scores',
          'duel-hud-visible',
          'duel-result-hidden',
        ]) {
          expect(row.assertions).toContain(assertion);
        }
      } else {
        expect(probe.gameStatus).toBe('gameover');
        expect(probe.duel?.status).toBe('over');
        expect(probe.duel?.winner).toBe('player1');
        expect(probe.duel?.player1.alive).toBe(true);
        expect(probe.duel?.player2.alive).toBe(false);
        expect(probe.result?.hidden).toBe(false);
        expect(probe.result?.visible).toBe(true);
        expect(probe.result?.title).toBe('玩家 1 胜');
        expect(probe.result?.playAgain?.text).toBe('再来一局');
        expect(probe.result?.playAgain?.visible).toBe(true);
        expect(probe.result?.playAgain?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(inViewport(probe.result?.playAgain?.rect ?? null, probe.viewport)).toBe(true);
        expect(probe.result?.backToLobby?.text).toBe('返回大厅');
        expect(probe.result?.backToLobby?.visible).toBe(true);
        expect(probe.result?.backToLobby?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(inViewport(probe.result?.backToLobby?.rect ?? null, probe.viewport)).toBe(true);
        expect(probe.hud?.hidden).toBe(false);
        expect(probe.hud?.visible).toBe(true);
        expect(probe.hud?.player1Label).toBe('玩家 1');
        expect(probe.hud?.player2Label).toBe('玩家 2');
        expect(probe.hud?.player1Score).toBe('10');
        expect(probe.hud?.player2Score).toBe('0');
        for (const assertion of [
          'game-status-gameover',
          'duel-snapshot-over-player1-wins',
          'duel-result-title',
          'duel-result-actions',
          'duel-hud-scores',
        ]) {
          expect(row.assertions).toContain(assertion);
        }
      }
    }
  });

  it('documents the same scene, theme, state and recapture recipe', () => {
    expect(readme).toContain('不是');
    expect(readme).toContain('mockup');
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(BEFORE_SHORT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(AFTER_SHORT);
    expect(readme).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(readme).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(readme).toContain(String(BEFORE_FILE_COUNT));
    expect(readme).toContain(String(AFTER_FILE_COUNT));
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain('npm run deps:worktree');
    expect(readme).toContain('captureManifestedScreenshot');
    expect(readme).toContain('fresh page');
    expect(readme).toContain('1-LSB');
    expect(readme).toContain('MANIFEST_CAPTURE_ATTEMPTS');
    expect(readme).toContain('不改动 `evidence/plan-1694/`');
    expect(readme).toContain('`DUEL_PROGRESS_SHA256` / `DUEL_RESULT_SHA256`');
    expect(readme).toContain('`evidence/plan-1694/capture.mjs`');
    expect(readme).toContain('未命中错误会给出本目录专用的下一步');
    expect(readme).toContain('`sha256sum`');
    expect(readme).toContain('`evidence/plan-1694/capture-report.json`');
    // The post-miss flow must be executable against the real script: the
    // temporary directory is deleted in finally, and main() itself publishes
    // the PNGs, report and manifests after the constants match.
    const recoveryStart = readme.indexOf('未命中错误会给出本目录专用的下一步');
    const recoveryEnd = readme.indexOf('- 固定环境：', recoveryStart);
    expect(recoveryStart, 'README post-miss recovery block').toBeGreaterThanOrEqual(0);
    expect(recoveryEnd, 'README post-miss recovery block end').toBeGreaterThan(
      recoveryStart,
    );
    const recovery = readme.slice(recoveryStart, recoveryEnd).replace(/\s+/g, ' ');
    expect(recovery).toContain('finally');
    expect(recovery).not.toContain('复制到 `evidence/plan-1694/`');
    expect(recovery).not.toContain('从 `.plan/plan-1694-captures/` 复制');
    let recoveryCursor = -1;
    for (const step of MISS_RECOVERY_STEPS) {
      const stepIndex = recovery.indexOf(step, recoveryCursor + 1);
      expect(stepIndex, `README post-miss step ${step}`).toBeGreaterThan(
        recoveryCursor,
      );
      recoveryCursor = stepIndex;
    }
    expect(functionSource('main')).toContain(
      'rmSync(TEMP_PATH, { recursive: true, force: true });',
    );
    expect(readme).toContain(shotFor('after-duel-progress-1440x1000.png').sha256);
    expect(readme).toContain(shotFor('after-duel-result-1440x1000.png').sha256);
    expect(readme).toContain(`git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`);
    expect(readme).toContain(`git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`);
    expect(readme).toContain('1440×1000');
    expect(readme).toContain('320×640');
    expect(readme).toContain('dark');
    expect(readme).toContain('reducedMotion');
    expect(readme).toContain('reduce');
    expect(readme).toContain('zh-CN');
    expect(readme).toContain('UTC');
    expect(readme).toContain(FIXED_CLOCK);
    expect(readme).toContain('真实 Chromium');
    expect(readme).toContain(SNAKE_HASH);
    expect(readme).toContain('## 逐图标注');
    expect(readme).toContain('### 字节与 sha256');
    expect(readme).toContain('## 复采步骤');
    expect(readme).not.toContain('git rev-parse HEAD');
    expect(readme).not.toContain('blob/agent/');
    expect(readme).not.toContain('verify-url');
    for (const shot of SHOTS) {
      const annotation = tableRowCells(
        section(readme, '## 逐图标注'),
        (line) => line.startsWith(`| [\`${shot.file}\`](./${shot.file}) |`),
        `README per-image row for ${shot.file}`,
      );
      expect(annotation[1], `README phase for ${shot.file}`).toBe(
        shot.phase === 'before' ? 'Before' : 'After',
      );
      expect(plainCell(annotation[2]), `README viewport for ${shot.file}`).toBe(
        `${String(shot.width)}×${String(shot.height)}`,
      );
      expect(annotation[3], `README theme for ${shot.file}`).toBe(
        'dark / reduce / zh-CN / UTC',
      );
      expect(plainCell(annotation[4]), `README state for ${shot.file}`).not.toBe('');
      expect(plainCell(annotation[5]), `README baseline commit for ${shot.file}`).toBe(
        BEFORE_COMMIT,
      );
      expect(plainCell(annotation[6]), `README after commit for ${shot.file}`).toBe(
        AFTER_COMMIT,
      );

      const digest = tableRowCells(
        section(readme, '### 字节与 sha256'),
        (line) => line.startsWith(`| \`${shot.file}\` |`),
        `README byte/sha256 row for ${shot.file}`,
      );
      expect(plainCell(digest[1]), `README dimensions cell for ${shot.file}`).toBe(
        `${String(shot.width)}×${String(shot.height)}`,
      );
      expect(plainCell(digest[2]), `README bytes cell for ${shot.file}`).toBe(
        String(shot.bytes),
      );
      expect(plainCell(digest[3]), `README sha256 cell for ${shot.file}`).toBe(shot.sha256);
    }
    for (const source of SOURCE_FILES) {
      const cells = tableRowCells(
        section(readme, '## 固定产品树与 provenance'),
        (line) => line.startsWith(`| \`${source}\` |`),
        `README source hash row for ${source}`,
      );
      const beforeSha = report.provenance.before.sources[source];
      const afterSha = report.provenance.after.sources[source];
      expect(beforeSha, `report before source hash for ${source}`).toEqual(
        expect.any(String),
      );
      expect(afterSha, `report after source hash for ${source}`).toEqual(
        expect.any(String),
      );
      expect(plainCell(cells[1]), `README before sha for ${source}`).toBe(beforeSha);
      const afterCell = plainCell(cells[2]);
      if (afterCell === '同左') {
        expect(afterSha, `README 同左 for ${source} requires unchanged hash`).toBe(beforeSha);
      } else {
        expect(afterCell, `README after sha for ${source}`).toBe(afterSha);
      }
    }
    const commandIndex = readme.lastIndexOf(CAPTURE_COMMAND);
    expect(commandIndex).toBeGreaterThanOrEqual(0);
    expect(readme.lastIndexOf('npm run deps:worktree', commandIndex)).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    for (const match of readme.matchAll(/\]\((\.\/[^)]+)\)/g)) {
      const target = match[1];
      if (target === undefined) {
        continue;
      }
      const path = target.split('#')[0] ?? '';
      expect(existsSync(resolve(EVIDENCE_DIR, path)), `README link ${target}`).toBe(true);
    }
    for (const match of readme.matchAll(
      /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/\s)]+)/g,
    )) {
      const ref = match[1];
      expect(
        ref === 'main' || /^[0-9a-f]{40}$/.test(ref ?? ''),
        `README github ref must be main or a commit SHA, got ${ref}`,
      ).toBe(true);
    }
  });

  it('keeps the capture script pinned to both fixed trees and the container entry', () => {
    expect(captureSource).toContain(`const SCRIPT_NAME = '${SCRIPT_NAME}';`);
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(`const BEFORE_ROOT = '${BEFORE_ROOT}';`);
    expect(captureSource).toContain(`const AFTER_ROOT = '${AFTER_ROOT}';`);
    expect(captureSource).toContain(`const DEFAULT_PREVIEW_PORT = ${PREVIEW_PORT};`);
    expect(captureSource).toContain(`const BEFORE_PRODUCT_TREE_SHA256 =\n  '${BEFORE_PRODUCT_TREE_SHA256}';`);
    expect(captureSource).toContain(`const AFTER_PRODUCT_TREE_SHA256 =\n  '${AFTER_PRODUCT_TREE_SHA256}';`);
    expect(captureSource).toContain(`const BEFORE_FILE_COUNT = ${BEFORE_FILE_COUNT};`);
    expect(captureSource).toContain(`const AFTER_FILE_COUNT = ${AFTER_FILE_COUNT};`);
    expect(captureSource).toContain(`const FIXED_CLOCK = '${FIXED_CLOCK}';`);
    expect(captureSource).toContain(`const SEED = ${SEED};`);
    expect(captureSource).toContain(`const SNAKE_HASH = \`#/games/snake?debug=1&seed=\${String(SEED)}\`;`);
    expect(captureSource).toContain('scripts/lib/plan-1570-evidence.mjs');
    expect(captureSource).toContain('scripts/lib/plan-1570-probe.mjs');
    expect(captureSource).toContain('scripts/lib/plan-1570-shared.mjs');
    expect(captureSource).toContain('PLAN_1570_CAPTURE_SETTINGS');
    expect(captureSource).toContain('PLAN_1570_CAPTURE_ENVIRONMENT');
    expect(captureSource).toContain('CAPTURE_TARGET_IDS.DESKTOP');
    expect(captureSource).toContain('assertAllDeclaredCaptureTargets');
    expect(captureSource).toContain('isPrintCaptureTargetsRequested');
    expect(captureSource).toContain('printCaptureTargets');
    expect(captureSource).toContain('page.clock.install');
    expect(captureSource).toMatch(
      /import\s*\{[\s\S]*?\bpauseCaptureClock\b[\s\S]*?\}\s*from\s*'\.\.\/\.\.\/scripts\/lib\/plan-1570-evidence\.mjs'/,
    );
    expect(captureSource).toContain('pauseCaptureClock(page, FIXED_CLOCK)');
    // The pause target must come from the installed fixed clock, not from a
    // Date.now() read that races the still-advancing fake clock.
    expect(captureSource).not.toContain('page.clock.pauseAt');
    expect(captureSource).not.toMatch(
      /page\.evaluate\(\(\)\s*=>\s*Date\.now\(\)\)/,
    );
    expect(captureSource).toContain('page.clock.runFor(PROGRESS_ADVANCE_MS)');
    expect(captureSource).toContain('page.clock.runFor(RESULT_ADVANCE_MS)');
    expect(captureSource).toContain('const PROGRESS_ADVANCE_MS = 480;');
    expect(captureSource).toContain('const RESULT_ADVANCE_MS = 2_000;');
    expect(captureSource).toContain("snake-duel-start");
    expect(captureSource).toContain('玩家 1 胜');
    expect(captureSource).not.toContain('git rev-parse HEAD');
    expect(captureSource).not.toContain('blob/agent/');
    expect(captureSource).not.toContain('verify-url');
    for (const localName of [
      'SCHEME',
      'LOCALE',
      'TIMEZONE',
      'REDUCED_MOTION',
      'CAPTURE_SETTINGS',
    ]) {
      expect(captureSource, `local ${localName} declaration`).not.toMatch(
        new RegExp(`\\b(?:const|let|var)\\s+${localName}\\b`),
      );
    }
    expect(captureSource).not.toMatch(/['"](?:zh-CN|UTC)['"]/);
  });

  it('declares one desktop container target and its fixed preview port', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    });
  }, 60_000);

  it('indexes the evidence from docs/screenshots with immutable links', () => {
    expect(screenshotSection).toContain(ISSUE.toString());
    expect(screenshotSection).toContain(CAPTURE_COMMAND);
    expect(screenshotSection).toContain(BEFORE_COMMIT);
    expect(screenshotSection).toContain(AFTER_COMMIT);
    expect(screenshotSection).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(screenshotSection).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(screenshotSection).toContain(`${BEFORE_FILE_COUNT} 个文件`);
    expect(screenshotSection).toContain(`${AFTER_FILE_COUNT} 个文件`);
    expect(screenshotSection).toContain('evidence/plan-1694');
    expect(screenshotSection).toContain('tests/unit/evidence-plan-1694.test.ts');
    expect(screenshotSection).toContain('6 张 PNG');
    expect(screenshotSection).not.toContain('.png');
    expect(screenshotSection).not.toMatch(/^\|/m);
    const relativeEvidenceLink = '](../../evidence/plan-1694/README.md)';
    expect(screenshotSection).toContain(relativeEvidenceLink);
    expect(
      existsSync(resolve(dirname(SCREENSHOTS_README_PATH), '../../evidence/plan-1694/README.md')),
      'relative evidence link resolves',
    ).toBe(true);
    const githubLinks = [
      ...screenshotSection.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/\s)]+)\/([^\s)]+)/g,
      ),
    ];
    expect(githubLinks.length, 'pinned GitHub links in index section').toBeGreaterThan(0);
    for (const match of githubLinks) {
      const ref = match[1] ?? '';
      const path = match[2] ?? '';
      expect(
        ref === 'main' || /^[0-9a-f]{40}$/.test(ref),
        `index link ref must be main or a commit SHA, got ${ref}`,
      ).toBe(true);
      expect(path.length, `index link path ${match[0]}`).toBeGreaterThan(0);
    }
    expect(screenshotSection).not.toContain('blob/agent/');
    expect(
      githubLinks.some(
        (match) =>
          match[2] === EVIDENCE_README_LINK_PATH &&
          (match[1] === 'main' || /^[0-9a-f]{40}$/.test(match[1] ?? '')),
      ),
      'index section pins the evidence README link to an immutable revision',
    ).toBe(true);
    for (const path of CHANGED_SOURCE_FILES) {
      expect(
        screenshotSection,
        `index section pins Before ${path}`,
      ).toContain(`${GITHUB_BLOB_BASE}${BEFORE_COMMIT}/${path}`);
      expect(
        screenshotSection,
        `index section pins After ${path}`,
      ).toContain(`${GITHUB_BLOB_BASE}${AFTER_COMMIT}/${path}`);
    }
  });
});
