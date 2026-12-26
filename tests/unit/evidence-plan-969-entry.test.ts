import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readProductTreeManifest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Contract for `evidence/plan-969-entry/`.
 *
 * Issue #969's closing evidence task records the Before / After of two merged
 * UI work items: the `#/records`「成就墙」entry (#1029) and the lobby cards'
 * 「成就 n/2」line (#1030). The capture script pins the real baseline
 * `636f1ae6` and the product head the screenshots describe, and the committed
 * evidence must keep that label, the eight PNGs and their SHA-256 values,
 * both product-tree manifests and the README recapture instructions in sync.
 *
 * The flag-parsing cases pin the #997 contract: the script must read
 * `--after-commit` through the shared `parseCommitFlagValue`, so the
 * `--after-commit=<sha>` form cannot be silently ignored again. The child
 * processes abort during argument parsing or in the `--print-capture-targets`
 * branch, both before the prepared trees are touched or a Vite build starts,
 * so they never need Docker, git or a browser.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-969-entry');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_NAME = 'evidence/plan-969-entry/capture.mjs';
const DEFAULT_PREVIEW_PORT = 4352;

const BASELINE_COMMIT = '636f1ae63869f66f332ce85c6efbb5583236be89';
const BASELINE_SHORT = '636f1ae6';
const AFTER_COMMIT = '80ca76680878ba87845fa90f1429de97984e220a';
const AFTER_SHORT = '80ca7668';

/** Any syntactically valid 40-character lower-case sha fixture. */
const AFTER_COMMIT_FIXTURE = '0123456789abcdef0123456789abcdef01234567';

const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000 },
  { label: '320x640', width: 320, height: 640 },
] as const;
const PHASES = ['before', 'after'] as const;
const SCENES = ['records', 'lobby'] as const;

/**
 * Per-spawn timeout for `runCaptureScript` children, each of which imports the
 * capture script (and Playwright) from disk. It stays below the explicit
 * Vitest budget so a hung child is killed and reported with its own error
 * instead of an opaque "Test timed out".
 */
const CAPTURE_SCRIPT_TIMEOUT_MS = 30_000;

/**
 * Budget for the `--after-commit` declaration case, which starts eight real
 * Node children serially through `runCaptureScript`: the declaration, both
 * accepted `--after-commit` spellings, both malformed spellings, the empty
 * value, the bare flag and the swallowed declaration flag. The `for` loop over
 * `[space, equals]` only reuses results and starts no child, so the real worst
 * case is 8 × 30 s = 240 s (Issue #2025's table).
 * The explicit Vitest budget adds 60 s of concurrent-load headroom and stays
 * above both the worst-case serial time and the per-spawn timeout.
 */
const SPAWN_CASE_SERIAL_SPAWNS = 8;
const SPAWN_CASE_MINIMUM_TIMEOUT_MS =
  SPAWN_CASE_SERIAL_SPAWNS * CAPTURE_SCRIPT_TIMEOUT_MS;
const SPAWN_CASE_HEADROOM_MS = 60_000;
const ISSUE_2025_BUDGET_FLOOR_MS = 240_000;
const SPAWN_CASE_TIMEOUT_MS = Math.max(
  SPAWN_CASE_MINIMUM_TIMEOUT_MS + SPAWN_CASE_HEADROOM_MS,
  ISSUE_2025_BUDGET_FLOOR_MS,
);

interface PngSize {
  readonly width: number;
  readonly height: number;
}

interface ClipRect extends PngSize {
  readonly x: number;
  readonly y: number;
}

interface CaptureRow {
  readonly file: string;
  readonly scene: string;
  readonly phase: string;
  readonly mode: string;
  readonly source: string;
  readonly viewport: string;
  readonly png: PngSize;
  readonly sha256: string;
  readonly clip: ClipRect | null;
  readonly assertions: Record<string, string>;
}

interface PhaseProvenance {
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly manifest: string;
}

interface CaptureReport {
  readonly baselineCommit: string;
  readonly afterCommit: string;
  readonly captureCommand: string;
  readonly provenance: {
    readonly before: PhaseProvenance;
    readonly after: PhaseProvenance;
  };
  readonly rows: readonly CaptureRow[];
}

const report = JSON.parse(
  readFileSync(REPORT_PATH, 'utf8'),
) as CaptureReport;
const script = readFileSync(SCRIPT_PATH, 'utf8');
const readme = readFileSync(README_PATH, 'utf8');

function evidencePath(file: string): string {
  return join(EVIDENCE_DIR, file);
}

function sha256Of(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/** Read the PNG IHDR dimensions without trusting the file name. */
function pngSizeOf(file: string): PngSize {
  const bytes = readFileSync(file);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function viewportOf(label: string): { width: number; height: number } {
  const viewport = VIEWPORTS.find((entry) => entry.label === label);
  expect(viewport, `未知视口 ${label}`).toBeDefined();
  return viewport ?? { width: 0, height: 0 };
}

interface ScriptResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Real `runCaptureScript` children started so far, across all cases. */
let captureScriptSpawns = 0;

function runCaptureScript(args: readonly string[]): ScriptResult {
  captureScriptSpawns += 1;
  const result = spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: CAPTURE_SCRIPT_TIMEOUT_MS,
    // Every case must abort in argument parsing or the declaration branch.
    // Point both prepared-tree roots at a regular file so a parsing regression
    // fails immediately instead of preparing real trees, running two Vite
    // builds and overwriting the committed evidence.
    env: {
      ...process.env,
      BEFORE_ROOT: join(ROOT, 'package.json'),
      AFTER_ROOT: join(ROOT, 'package.json'),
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

describe('evidence/plan-969-entry capture flag parsing', () => {
  it('accepts both --after-commit forms and rejects bad values before printing or building', () => {
    // The explicit Vitest budget must cover this case's serial real spawns in
    // the worst case plus the concurrent-load headroom, stay above the
    // per-spawn timeout and never drop below the Issue #2025 floor.
    expect(SPAWN_CASE_HEADROOM_MS).toBeGreaterThan(0);
    expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThanOrEqual(
      SPAWN_CASE_MINIMUM_TIMEOUT_MS + SPAWN_CASE_HEADROOM_MS,
    );
    expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThanOrEqual(
      ISSUE_2025_BUDGET_FLOOR_MS,
    );
    expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThan(CAPTURE_SCRIPT_TIMEOUT_MS);
    const spawnsBefore = captureScriptSpawns;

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
      AFTER_COMMIT_FIXTURE,
      '--print-capture-targets',
    ]);
    const equals = runCaptureScript([
      `--after-commit=${AFTER_COMMIT_FIXTURE}`,
      '--print-capture-targets',
    ]);
    expect(space.status, '空格形式应被接受').toBe(0);
    expect(equals.status, '等号形式应被接受').toBe(0);
    expect(equals.stdout, '两种取值形式必须等价').toBe(space.stdout);
    expect(space.stdout).toContain(SCRIPT_NAME);
    for (const result of [space, equals]) {
      expect(result.stdout, '合法提交不应触发构建').not.toContain('building');
    }

    const malformedEquals = runCaptureScript([
      '--after-commit=not-a-sha',
      '--print-capture-targets',
    ]);
    expect(malformedEquals.status, '非法等号值必须非零退出').toBe(1);
    expect(malformedEquals.stderr).toContain('40-character lowercase sha');
    expect(
      malformedEquals.stdout,
      '解析失败时不能打印目标声明',
    ).not.toContain('"script"');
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

    const empty = runCaptureScript([
      '--after-commit=',
      '--print-capture-targets',
    ]);
    expect(empty.status, '空等号值必须非零退出').toBe(1);
    expect(empty.stderr).toContain('must not be empty');
    expect(empty.stdout, '解析失败时不能打印目标声明').not.toContain('"script"');
    expect(empty.stdout, '失败必须发生在构建开始前').not.toContain('building');

    const bare = runCaptureScript(['--after-commit']);
    expect(bare.status, '只给 --after-commit 必须非零退出').toBe(1);
    expect(bare.stderr).toContain('needs a value');
    expect(bare.stdout, '失败必须发生在构建开始前').not.toContain('building');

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

    // Pin the runtime start count the budget above is derived from, including
    // the loop that reuses results without spawning.
    expect(captureScriptSpawns - spawnsBefore).toBe(SPAWN_CASE_SERIAL_SPAWNS);
  }, SPAWN_CASE_TIMEOUT_MS);

  it('routes --after-commit through the shared parser and keeps the marker fallback', () => {
    // The local helper would silently ignore the equals form again.
    expect(script).toContain(
      "import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs'",
    );
    expect(script).not.toMatch(/function\s+flagValue\b/);
    expect(script).not.toContain("indexOf('--after-commit')");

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

    // The explicit value wins; only an absent option falls back to the prepared
    // marker and then to the previously committed report, so the documented
    // bare container command keeps working from a clean checkout.
    const resolveStart = script.indexOf('function resolveAfterCommit()');
    const resolveEnd = script.indexOf('const AFTER_COMMIT = resolveAfterCommit()');
    expect(resolveStart, '缺少 resolveAfterCommit()').toBeGreaterThanOrEqual(0);
    expect(resolveEnd, '缺少 AFTER_COMMIT 初始化').toBeGreaterThan(resolveStart);
    const resolveBody = script.slice(resolveStart, resolveEnd);
    const adoptIndex = resolveBody.indexOf('let commit = AFTER_COMMIT_ARG;');
    const markerFallbackIndex = resolveBody.indexOf('AFTER_COMMIT_FILE');
    const reportFallbackIndex = resolveBody.indexOf('REPORT_NAME');
    expect(adoptIndex, '缺少显式参数的采用分支').toBeGreaterThanOrEqual(0);
    expect(markerFallbackIndex, '缺少 marker 回退').toBeGreaterThan(adoptIndex);
    expect(reportFallbackIndex, '缺少已提交报告回退').toBeGreaterThan(
      markerFallbackIndex,
    );
  });
});

describe('evidence/plan-969-entry after-head refresh', () => {
  it('refreshes the committed after manifest when an explicit new head is requested', () => {
    expect(script).toContain(
      "import {\n  ensureProductTreeManifest,\n  readProductTreeManifest,\n} from '../../scripts/lib/product-tree-provenance.mjs';",
    );
    // Whitespace-tolerant so a reflow does not fail a behaviour-only test.
    expect(script).toMatch(
      /refreshOnCommitChange\s*=\s*\n?\s*phaseId === 'after' && AFTER_COMMIT_ARG !== null/,
    );

    const ensureStart = script.indexOf('function ensureProvenance(');
    const ensureEnd = script.indexOf('\nfunction buildTree(', ensureStart);
    expect(ensureStart, '缺少 ensureProvenance()').toBeGreaterThanOrEqual(0);
    expect(ensureEnd, '缺少 buildTree() 边界').toBeGreaterThan(ensureStart);
    const ensureBody = script.slice(ensureStart, ensureEnd);
    expect(ensureBody).toContain('ensureProductTreeManifest');
    expect(ensureBody).toContain('refreshOnCommitChange');
    // The explicit relabel is logged, not silent.
    expect(ensureBody).toContain('console.warn');
    expect(ensureBody).toContain('re-extract');

    // The README's recapture instructions name the same override and the host
    // re-extract it depends on.
    expect(readme).toContain('After 清单按新 head 重算');
    expect(readme).toContain('不再用新 commit 去校验旧清单');
    expect(readme).toContain('换 head 前必须先在宿主用新 commit 重新展开');
  });

  it('documents the wait sequence the script actually runs', () => {
    expect(readme).not.toContain('页面唯一 `h1` 可见');
    expect(readme).toContain('[data-testid="records-page"]');
    expect(readme).toContain('[data-testid="game-card-snake"]');
    expect(readme).toContain('截图后、发布前的断言');
    expect(script).not.toContain("the page's only `h1` visible");
    // Pin the selectors the shared wait actually receives, not the comment.
    const waitStart = script.indexOf('await waitForPageReady(');
    const waitEnd = script.indexOf(');', waitStart);
    expect(waitStart, '缺少 waitForPageReady 调用').toBeGreaterThanOrEqual(0);
    const waitCall = script.slice(waitStart, waitEnd);
    expect(waitCall).toContain('[data-testid="records-page"]');
    expect(waitCall).toContain('[data-testid="game-card-snake"]');
  });
});

describe('evidence/plan-969-entry screenshot manifest', () => {
  it('pins the real baseline and head commits in the script, report and README', () => {
    expect(report.baselineCommit).toBe(BASELINE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.provenance.before.commit).toBe(BASELINE_COMMIT);
    expect(report.provenance.after.commit).toBe(AFTER_COMMIT);
    expect(script).toContain(`const BASELINE_COMMIT = '${BASELINE_COMMIT}';`);
    expect(script).toContain(
      "const AFTER_COMMIT_FILE = '.plan/plan-969-entry-after-commit';",
    );
    for (const marker of [BASELINE_COMMIT, BASELINE_SHORT, AFTER_COMMIT, AFTER_SHORT]) {
      expect(readme, `README 缺少 commit ${marker}`).toContain(marker);
    }
    expect(readme).toContain(
      'npm run screenshots:container -- evidence/plan-969-entry/capture.mjs',
    );
    expect(readme).toContain('1440×1000');
    expect(readme).toContain('320×640');
    expect(readme).toContain('成就墙');
    expect(readme).toContain('成就 1/2');
    expect(readme).toContain('成就 2/2');
    expect(readme).toContain('before-product-tree.json');
    expect(readme).toContain('after-product-tree.json');
  });

  it('records the complete 2 scenes x 2 viewports x 2 phases matrix with real bytes', () => {
    const expectedFiles = PHASES.flatMap((phase) =>
      SCENES.flatMap((scene) =>
        VIEWPORTS.map((viewport) => `${phase}-${scene}-${viewport.label}.png`),
      ),
    );
    const files = report.rows.map((row) => row.file);
    expect(files, '证据文件数量').toHaveLength(8);
    expect(new Set(files).size, '证据文件名必须唯一').toBe(8);
    expect([...files].sort()).toEqual([...expectedFiles].sort());

    for (const row of report.rows) {
      const path = evidencePath(row.file);
      expect(existsSync(path), `缺少 ${row.file}`).toBe(true);
      expect(row.file).toBe(`${row.phase}-${row.scene}-${row.viewport}.png`);
      expect(row.sha256, `${row.file} 的 sha256 格式`).toMatch(/^[0-9a-f]{64}$/);
      expect(sha256Of(path), `${row.file} 的 sha256 必须与清单一致`).toBe(
        row.sha256,
      );
      expect(pngSizeOf(path), `${row.file} 的 PNG 尺寸`).toEqual(row.png);
      expect(row.source).toContain(
        row.phase === 'before' ? BASELINE_COMMIT : AFTER_COMMIT,
      );

      const viewport = viewportOf(row.viewport);
      if (row.scene === 'records') {
        expect(row.mode).toBe('viewport');
        expect(row.clip).toBeNull();
        expect(row.png).toEqual({
          width: viewport.width,
          height: viewport.height,
        });
        expect(row.assertions.common).toBe('passed');
        if (row.phase === 'before') {
          expect(row.assertions.noAchievementsEntry).toBe('passed');
        } else {
          expect(row.assertions.achievementsEntryVisible).toBe('passed');
          expect(row.assertions.achievementsHref).toBe('passed');
        }
      } else {
        expect(row.mode).toBe('two-card-crop');
        expect(row.clip).not.toBeNull();
        expect(row.clip?.width).toBe(viewport.width);
        expect(row.png.width).toBe(viewport.width);
        expect(row.png.height).toBe(row.clip?.height);
        expect(row.assertions.common).toBe('passed');
        if (row.phase === 'before') {
          expect(row.assertions.noAchievementLines).toBe('passed');
        } else {
          expect(row.assertions.snakePartialLine).toBe('passed');
          expect(row.assertions.tetrisCompleteLine).toBe('passed');
          expect(row.assertions.readOnlyProgress).toBe('passed');
        }
      }
    }
  });

  it('keeps both product-tree manifests and the README SHA list in sync', () => {
    const before = readProductTreeManifest(
      evidencePath(report.provenance.before.manifest),
      { expectedCommit: BASELINE_COMMIT },
    );
    const after = readProductTreeManifest(
      evidencePath(report.provenance.after.manifest),
      { expectedCommit: AFTER_COMMIT },
    );
    expect(before.productTreeSha256).toBe(
      report.provenance.before.productTreeSha256,
    );
    expect(after.productTreeSha256).toBe(
      report.provenance.after.productTreeSha256,
    );
    expect(before.fileCount).toBe(report.provenance.before.fileCount);
    expect(after.fileCount).toBe(report.provenance.after.fileCount);
    for (const manifest of [before, after]) {
      expect(Object.keys(manifest.files).length).toBeGreaterThan(100);
      expect(manifest.files['src/app/app.ts']).toMatch(/^[0-9a-f]{64}$/);
      expect(manifest.files['package-lock.json']).toMatch(/^[0-9a-f]{64}$/);
    }

    for (const row of report.rows) {
      expect(readme, `README 缺少 ${row.file}`).toContain(row.file);
      expect(readme, `README 缺少 ${row.file} 的 sha256`).toContain(row.sha256);
    }
    expect(readme).toContain(report.provenance.before.productTreeSha256);
    expect(readme).toContain(report.provenance.after.productTreeSha256);
  });
});
