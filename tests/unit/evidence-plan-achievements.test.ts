import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readProductTreeManifest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Contract for `evidence/plan-achievements/`.
 *
 * Issue #970's closing evidence task records three merged UI changes against
 * one Before baseline: the `#/achievements` wall, the `#/records`「成就墙」
 * entry (#1029) and the lobby cards'「成就 n/2」line (#1030). The capture script
 * pins the real baseline `e876509b`, seeds the same achievement progress in
 * both phases, and the committed evidence must keep that label, the twelve
 * PNGs and their SHA-256 values, both product-tree manifests and the README
 * recapture instructions in sync.
 *
 * The flag-parsing cases pin the #997 contract: the script must read
 * `--after-commit` through the shared `parseCommitFlagValue`, so the
 * `--after-commit=<sha>` form cannot be silently ignored again. The child
 * processes abort during argument parsing or in the `--print-capture-targets`
 * branch, both before the prepared trees are touched or a Vite build starts,
 * so they never need Docker, git or a browser.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-achievements');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_NAME = 'evidence/plan-achievements/capture.mjs';
const DEFAULT_PREVIEW_PORT = 4354;

const BASELINE_COMMIT = 'e876509bee11f32f018b1905e4f96d491442e4eb';
const BASELINE_SHORT = 'e876509b';
const AFTER_COMMIT = 'e6c8fc860b02c0062d5bfbc304af29969c82f649';
const AFTER_SHORT = 'e6c8fc86';

/** Any syntactically valid 40-character lower-case sha fixture. */
const AFTER_COMMIT_FIXTURE = '0123456789abcdef0123456789abcdef01234567';

const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000 },
  { label: '320x640', width: 320, height: 640 },
] as const;
const PHASES = ['before', 'after'] as const;
const SCENES = ['achievements', 'records', 'lobby'] as const;
type Scene = (typeof SCENES)[number];
type Phase = (typeof PHASES)[number];

/** Scene modes the capture script and report must agree on. */
const SCENE_MODES: Record<Scene, string> = {
  achievements: 'full-page',
  records: 'viewport',
  lobby: 'two-card-crop',
};

/** `JSON.stringify` lists the integer-like `2048` play key before the names. */
const SEEDED_PROGRESS_JSON =
  '{"version":1,"plays":{"2048":0,"snake":9,"tetris":1,"breakout":0,"minesweeper":0,"zhen-sha":0},"dailyDays":2}';
const WALL_SUMMARY = '已解锁 3 / 18';
const PARTIAL_LINE = '成就 1/2';

/**
 * Per-spawn timeout for the declaration case, which serially runs real child
 * processes. Every child imports the capture script (and Playwright) from
 * disk, so a loaded host can hit this timeout.
 */
const CAPTURE_CHILD_TIMEOUT_MS = 30_000;

/**
 * Serial real spawns in the declaration case, counting the loop's two
 * iterations: 1 + 1 + 1 + 2 (loop) + 1 + 1 + 1 + 1 + 1 = 10. Issue #2025's
 * table conservatively counted 11 (330 s), so its floor stays a lower bound.
 */
const DECLARATION_CASE_SPAWNS = 10;
/** Worst-case wall-clock time of the declaration case's serial spawns. */
const SPAWN_CASE_MINIMUM_TIMEOUT_MS =
  DECLARATION_CASE_SPAWNS * CAPTURE_CHILD_TIMEOUT_MS;
/** Load headroom above the worst case under concurrent container load. */
const SPAWN_CASE_HEADROOM_MS = 60_000;
/** Explicit Vitest budget for the declaration case (10 × 30 s + 60 s = 360 s). */
const SPAWN_CASE_TIMEOUT_MS =
  SPAWN_CASE_MINIMUM_TIMEOUT_MS + SPAWN_CASE_HEADROOM_MS;
/** Issue #2025's conservative 11-spawn floor (330 s), kept as a lower bound. */
const ISSUE_2025_TIMEOUT_FLOOR_MS = 11 * CAPTURE_CHILD_TIMEOUT_MS;

interface PngSize {
  readonly width: number;
  readonly height: number;
}

interface ClipRect extends PngSize {
  readonly x: number;
  readonly y: number;
}

interface BoxRect extends PngSize {
  readonly x: number;
  readonly y: number;
  readonly right: number;
  readonly bottom: number;
}

interface BadgeState {
  readonly testId: string;
  readonly state: string | null;
  readonly progress: string | null;
  readonly target: string | null;
}

interface EntryState {
  readonly text: string;
  readonly href: string | null;
  readonly box: BoxRect | null;
}

interface NetworkProbe {
  readonly fetch: number;
  readonly xhr: number;
  readonly websocket: number;
  readonly urls: readonly string[];
}

interface CaptureState {
  readonly route: string | null;
  readonly className: string | null;
  readonly ariaBusy: string | null;
  readonly title: string;
  readonly h1: string;
  readonly h1Count: number;
  readonly loadingCount: number;
  readonly routeErrorCount: number;
  readonly routeErrorText: string;
  readonly documentHeight: number;
  readonly scrollY: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly prefersReducedMotion: boolean;
  readonly summary: string;
  readonly badgeCount: number;
  readonly unlockedCount: number;
  readonly unlockedBadges: readonly BadgeState[];
  readonly lockedBadges: readonly BadgeState[];
  readonly achievementsPageCount: number;
  readonly achievementsGroupCount: number;
  readonly recordsEntryCount: number;
  readonly achievementsEntry: EntryState | null;
  readonly achievementLines: readonly { readonly testId: string; readonly text: string }[];
  readonly storageWrites: readonly { readonly op: string; readonly key: string | null }[];
  readonly stored: Readonly<Record<string, string>>;
  readonly network: NetworkProbe;
}

interface CaptureRow {
  readonly file: string;
  readonly scene: Scene;
  readonly phase: Phase;
  readonly mode: string;
  readonly source: string;
  readonly viewport: string;
  readonly png: PngSize;
  readonly sha256: string;
  readonly clip: ClipRect | null;
  readonly pageErrors: readonly string[];
  readonly requests: readonly string[];
  readonly assertions: Record<string, string>;
  readonly state: CaptureState;
}

interface PhaseProvenance {
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly manifest: string;
}

interface CaptureReport {
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly captureCommand: string;
  readonly capturedAt: string;
  readonly engine: string;
  readonly imageDigest: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly clock: string;
  readonly dpr: number;
  readonly scenes: readonly { readonly id: Scene; readonly url: string; readonly mode: string }[];
  readonly seededStorage: readonly { readonly key: string; readonly value: string }[];
  readonly provenance: {
    readonly before: PhaseProvenance;
    readonly after: PhaseProvenance;
  };
  readonly rows: readonly CaptureRow[];
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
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

/** Real declaration spawns, so the case can pin its worst-case spawn count. */
let declarationSpawns = 0;

function runCaptureScript(args: readonly string[]): ScriptResult {
  declarationSpawns += 1;
  const result = spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: CAPTURE_CHILD_TIMEOUT_MS,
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

describe('evidence/plan-achievements capture flag parsing', () => {
  it('accepts both --after-commit forms and rejects bad values before printing or building', () => {
    // Budget guard: the explicit Vitest budget must cover every serial spawn
    // in the worst case with headroom, stay above the child timeout, and not
    // fall below Issue #2025's conservative 11-spawn floor, so a hung child
    // reports its own command instead of an opaque "Test timed out".
    expect(SPAWN_CASE_HEADROOM_MS).toBeGreaterThan(0);
    expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThanOrEqual(
      SPAWN_CASE_MINIMUM_TIMEOUT_MS + SPAWN_CASE_HEADROOM_MS,
    );
    expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThan(CAPTURE_CHILD_TIMEOUT_MS);
    expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThanOrEqual(
      ISSUE_2025_TIMEOUT_FLOOR_MS,
    );

    const spawnsAtStart = declarationSpawns;
    const declaration = runCaptureScript(['--print-capture-targets']);
    expect(declaration.status, '--print-capture-targets 必须正常退出').toBe(0);
    expect(declaration.stderr).toBe('');
    expect(JSON.parse(declaration.stdout)).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: DEFAULT_PREVIEW_PORT,
    });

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

    // The declaration branch exits before resolveAfterCommit(), so observe the
    // resolved label in a run without --print-capture-targets. The bogus tree
    // roots make it stop before any build, after logging the explicit commit.
    for (const args of [
      ['--after-commit', AFTER_COMMIT_FIXTURE],
      [`--after-commit=${AFTER_COMMIT_FIXTURE}`],
    ]) {
      const resolved = runCaptureScript(args);
      expect(resolved.status, '坏源码树必须在构建前失败').not.toBe(0);
      expect(
        resolved.stdout,
        '两种形式都必须把显式 commit 传给 resolveAfterCommit()',
      ).toContain(`After 产品提交: ${AFTER_COMMIT_FIXTURE}`);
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
    const empty = runCaptureScript([
      '--after-commit=',
      '--print-capture-targets',
    ]);
    expect(empty.status, '空等号值必须非零退出').toBe(1);
    expect(empty.stderr).toContain('must not be empty');
    expect(empty.stdout, '解析失败时不能打印目标声明').not.toContain('"script"');
    const bare = runCaptureScript(['--after-commit']);
    expect(bare.status, '只给 --after-commit 必须非零退出').toBe(1);
    expect(bare.stderr).toContain('needs a value');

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

    // The budget above is derived from this exact serial spawn count.
    expect(
      declarationSpawns - spawnsAtStart,
      '声明解析用例的串行启动次数',
    ).toBe(DECLARATION_CASE_SPAWNS);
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
      script.match(/^\s*const AFTER_COMMIT_ARG\s*=/gm) ?? [],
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

describe('evidence/plan-achievements after-head refresh', () => {
  it('refreshes the committed after manifest when an explicit new head is requested', () => {
    expect(script).toMatch(
      /import\s*\{[^}]*ensureProductTreeManifest[^}]*readProductTreeManifest[^}]*\}\s*from\s*'\.\.\/\.\.\/scripts\/lib\/product-tree-provenance\.mjs';/,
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

  it('documents the wait sequence and the scene readiness markers the script runs', () => {
    expect(readme).not.toContain('页面唯一 `h1` 可见');
    expect(readme).toContain('#view .route-error');
    expect(readme).toContain('[data-testid="achievements-page"]');
    expect(readme).toContain('[data-testid="records-page"]');
    expect(readme).toContain('[data-testid="game-card-snake"]');
    expect(readme).toContain('networkidle');
    expect(readme).toContain('300 ms');
    expect(script).not.toContain("the page's only `h1` visible");
    // Pin the selectors the shared wait actually receives, not the comment.
    for (const marker of [
      "readyBefore: '#view .route-error'",
      "readyAfter: '[data-testid=\"achievements-page\"]'",
      "readyBefore: '[data-testid=\"records-page\"]'",
      "readyAfter: '[data-testid=\"records-page\"]'",
      "readyBefore: '[data-testid=\"game-card-snake\"]'",
      "readyAfter: '[data-testid=\"game-card-snake\"]'",
    ]) {
      expect(script, `capture.mjs 缺少就绪标记 ${marker}`).toContain(marker);
    }
    const waitStart = script.indexOf('await waitForPageReady(');
    const waitEnd = script.indexOf(');', waitStart);
    expect(waitStart, '缺少 waitForPageReady 调用').toBeGreaterThanOrEqual(0);
    const waitCall = script.slice(waitStart, waitEnd);
    expect(waitCall).toContain('phase === \'before\' ? scene.readyBefore : scene.readyAfter');
  });
});

describe('evidence/plan-achievements capture matrix', () => {
  it('pins the real baseline and head commits in the script, report and README', () => {
    expect(report.baselineCommit).toBe(BASELINE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.baselineShort).toBe(BASELINE_SHORT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.provenance.before.commit).toBe(BASELINE_COMMIT);
    expect(report.provenance.after.commit).toBe(AFTER_COMMIT);
    expect(script).toContain(`const BASELINE_COMMIT = '${BASELINE_COMMIT}';`);
    expect(script).toContain(
      "const AFTER_COMMIT_FILE = '.plan/plan-achievements-after-commit';",
    );
    expect(report.engine).toBe('Chromium');
    expect(report.dpr).toBe(1);
    expect(report.theme).toBe('dark');
    expect(report.reducedMotion).toBe('reduce');
    expect(report.locale).toBe('zh-CN');
    expect(report.timezone).toBe('UTC');
    expect(report.clock).toBe('2026-12-11T12:00:00Z');
    expect(report.captureCommand).toContain(SCRIPT_NAME);
    expect(report.captureCommand).toContain(`--after-commit ${AFTER_COMMIT}`);
    expect(report.imageDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

    for (const marker of [
      BASELINE_COMMIT,
      BASELINE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
    ]) {
      expect(readme, `README 缺少 commit ${marker}`).toContain(marker);
    }
    expect(readme).toContain(
      'npm run screenshots:container -- evidence/plan-achievements/capture.mjs',
    );
    expect(readme).toContain(`--after-commit ${AFTER_COMMIT}`);
    expect(readme).toContain(`git archive ${BASELINE_COMMIT}`);
    expect(readme).toContain(`git archive ${AFTER_COMMIT}`);
    expect(readme).toContain('.plan/plan-achievements-before');
    expect(readme).toContain('.plan/plan-achievements-after');
    expect(readme).toContain('1440×1000');
    expect(readme).toContain('320×640');
    expect(readme).toContain('成就墙');
    expect(readme).toContain('成就 1/2');
    expect(readme).toContain('已解锁 3 / 18');
    expect(readme).toContain('before-product-tree.json');
    expect(readme).toContain('after-product-tree.json');
    // The evidence timestamp must come from the committed report, not an
    // unrelated fixed clock on another line.
    expect(readme).toContain(report.capturedAt);
    // WebKit is simulated on Linux; real iPhone Safari stays manual.
    expect(readme).toContain('Linux');
    expect(readme).toContain('WebKit');
    expect(readme).toContain('iPhone Safari');
    expect(readme).toMatch(/人工验收/);
    // The smoke results are part of the deliverable.
    expect(readme).toContain('npm run ci:container');
    expect(readme).toContain('npm run score');
    expect(readme).toContain('npm run check:budget');
    expect(readme).toContain('Pixel 7');
  });

  it('routes the storage probe through the null-safe shared predicate', () => {
    // `clear()` records a null key; the shared predicate must own the null
    // check instead of this script filtering on the key alone.
    expect(script).toContain(
      "import { isPlaygroundStorageWrite } from '../../scripts/lib/storage-writes.mjs';",
    );
    expect(script).toContain(
      'state.storageWrites.filter(isPlaygroundStorageWrite)',
    );
  });

  it('documents the plan-managed close policy in the PR-description section', () => {
    // PR #1054 exists and embeds the screenshot table; the closing keyword is
    // deliberately left to the plan wrap-up node, which closes #970 after the
    // whole plan passes acceptance.
    expect(readme).toContain('PR（#1054）');
    expect(readme).toContain('已合并为 `4e3e5dba`');
    expect(readme).not.toContain('不单独合并');
    expect(readme).toContain('不使用 `Closes #970`');
    expect(readme).toContain('关单由计划收口节点');
    expect(readme).not.toContain('不创建 PR');
  });

  it('records the complete 3 scenes x 2 viewports x 2 phases matrix with real bytes', () => {
    const expectedFiles = PHASES.flatMap((phase) =>
      SCENES.flatMap((scene) =>
        VIEWPORTS.map((viewport) => `${phase}-${scene}-${viewport.label}.png`),
      ),
    );
    const files = report.rows.map((row) => row.file);
    expect(files, '证据文件数量').toHaveLength(12);
    expect(new Set(files).size, '证据文件名必须唯一').toBe(12);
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
      expect(row.mode).toBe(SCENE_MODES[row.scene]);
      expect(row.pageErrors, `${row.file} 不应有页面异常`).toEqual([]);
      for (const request of row.requests) {
        expect(request, `${row.file} 不应请求 preview 之外的主机`).toMatch(
          /^http:\/\/127\.0\.0\.1:\d+\//,
        );
      }
      expect(row.state.network.fetch).toBe(0);
      expect(row.state.network.xhr).toBe(0);
      expect(row.state.network.websocket).toBe(0);
      expect(row.state.prefersReducedMotion).toBe(true);
      expect(row.state.h1Count).toBe(1);
      expect(row.state.storageWrites, `${row.file} 不应写存储`).toEqual([]);
      expect(
        row.state.stored['playground:v1:achievement.progress'],
        `${row.file} 的预置进度必须逐字节保留`,
      ).toBe(SEEDED_PROGRESS_JSON);
      expect(row.assertions.common).toBe('passed');
      expect(row.assertions.readOnlyProgress).toBe('passed');

      const viewport = viewportOf(row.viewport);
      expect(row.png.width).toBe(viewport.width);
      if (row.mode === 'viewport') {
        expect(row.clip).toBeNull();
        expect(row.png).toEqual({
          width: viewport.width,
          height: viewport.height,
        });
      } else if (row.mode === 'two-card-crop') {
        expect(row.clip).not.toBeNull();
        expect(row.clip?.width).toBe(viewport.width);
        expect(row.png.height).toBe(row.clip?.height);
      } else {
        expect(row.clip).toBeNull();
        // Full-page evidence must cover the viewport or the whole document.
        expect(row.png.height).toBe(
          Math.max(viewport.height, row.state.documentHeight),
        );
      }

      if (row.scene === 'achievements') {
        if (row.phase === 'before') {
          expect(row.state.route).toBe('unknown');
          expect(row.state.title).toBe('没有找到这个页面 · Playground Arcade');
          expect(row.state.h1).toBe('没有找到这个页面');
          expect(row.state.routeErrorCount).toBe(1);
          expect(row.state.routeErrorText).toContain(
            '路由 #achievements 不存在。',
          );
          expect(row.state.loadingCount).toBe(0);
          expect(row.state.ariaBusy).toBeNull();
          expect(row.state.badgeCount).toBe(0);
          expect(row.state.achievementsPageCount).toBe(0);
          expect(row.assertions.unknownRouteBaseline).toBe('passed');
          expect(row.assertions.noAchievementsWall).toBe('passed');
        } else {
          expect(row.state.route).toBe('achievements');
          expect(row.state.className).toContain('view--achievements');
          expect(row.state.title).toBe('成就墙 · Playground Arcade');
          expect(row.state.h1).toBe('成就墙');
          expect(row.state.ariaBusy).toBeNull();
          expect(row.state.loadingCount).toBe(0);
          expect(row.state.routeErrorCount).toBe(0);
          expect(row.state.badgeCount).toBe(18);
          expect(row.state.achievementsPageCount).toBe(1);
          expect(row.state.achievementsGroupCount).toBe(7);
          expect(row.state.unlockedCount).toBe(3);
          expect(row.state.summary).toBe(WALL_SUMMARY);
          expect(row.state.unlockedBadges.map((badge) => badge.testId)).toEqual([
            'achievement-snake.first',
            'achievement-tetris.first',
            'achievement-plays-10',
          ]);
          for (const badge of row.state.unlockedBadges) {
            expect(badge.state).toBe('unlocked');
          }
          expect(row.state.lockedBadges.map((badge) => badge.testId)).toEqual([
            'achievement-snake.ten',
            'achievement-daily-3',
          ]);
          for (const badge of row.state.lockedBadges) {
            expect(badge.state).toBe('locked');
          }
          expect(row.assertions.mountedAchievementsWall).toBe('passed');
          expect(row.assertions.eighteenBadges).toBe('passed');
          expect(row.assertions.seededSummary).toBe('passed');
        }
      } else if (row.scene === 'records') {
        if (row.phase === 'before') {
          expect(row.state.recordsEntryCount).toBe(0);
          expect(row.assertions.noAchievementsEntry).toBe('passed');
        } else {
          expect(row.state.recordsEntryCount).toBe(1);
          expect(row.state.achievementsEntry?.text).toBe('成就墙');
          expect(row.state.achievementsEntry?.href).toBe('#/achievements');
          expect(row.assertions.achievementsEntryVisible).toBe('passed');
          expect(row.assertions.achievementsHref).toBe('passed');
        }
      } else if (row.phase === 'before') {
        expect(row.state.achievementLines).toHaveLength(0);
        expect(row.assertions.noAchievementLines).toBe('passed');
      } else {
        const lines = new Map(
          row.state.achievementLines.map((line) => [line.testId, line.text]),
        );
        expect(row.state.achievementLines).toHaveLength(6);
        expect(lines.get('game-card-achievements-snake')).toBe(PARTIAL_LINE);
        expect(lines.get('game-card-achievements-tetris')).toBe(PARTIAL_LINE);
        for (const gameId of ['2048', 'breakout', 'minesweeper', 'zhen-sha']) {
          expect(lines.get(`game-card-achievements-${gameId}`)).toBe(
            '成就 0/2',
          );
        }
        expect(lines.has('game-card-achievements-blank')).toBe(false);
        expect(row.assertions.snakePartialLine).toBe('passed');
        expect(row.assertions.tetrisPartialLine).toBe('passed');
        expect(row.assertions.noBlankLine).toBe('passed');
      }
    }
  });

  it('declares the three scenes and the seeded progress in the report', () => {
    expect(report.scenes.map((scene) => scene.id)).toEqual([...SCENES]);
    expect(report.scenes.map((scene) => scene.url)).toEqual([
      '#/achievements',
      '#/records',
      '#/',
    ]);
    for (const scene of report.scenes) {
      expect(scene.mode).toBe(SCENE_MODES[scene.id]);
    }
    expect(report.seededStorage).toEqual([
      {
        key: 'playground:v1:achievement.progress',
        value: SEEDED_PROGRESS_JSON,
      },
    ]);
    const achievementRows = report.rows.filter(
      (row) => row.scene === 'achievements',
    );
    expect(achievementRows).toHaveLength(4);
    expect(
      achievementRows
        .filter((row) => row.phase === 'after')
        .map((row) => row.state.summary),
    ).toEqual([WALL_SUMMARY, WALL_SUMMARY]);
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
    // The baseline predates the achievements page module; the product tree
    // digests prove the two archives really are Before / After.
    expect(before.files['src/app/achievements-page.ts']).toBeUndefined();
    expect(after.files['src/app/achievements-page.ts']).toMatch(
      /^[0-9a-f]{64}$/,
    );
    expect(before.files['src/app/app.ts']).not.toBe(
      after.files['src/app/app.ts'],
    );
    for (const manifest of [before, after]) {
      expect(Object.keys(manifest.files).length).toBeGreaterThan(100);
      expect(manifest.files['package-lock.json']).toMatch(/^[0-9a-f]{64}$/);
    }

    for (const row of report.rows) {
      expect(readme, `README 缺少 ${row.file}`).toContain(row.file);
      expect(readme, `README 缺少 ${row.file} 的 sha256`).toContain(row.sha256);
      const readmeRow = readme
        .split('\n')
        .find((line) => line.includes(row.file));
      expect(readmeRow, `README 缺少 ${row.file} 的表格行`).toBeDefined();
      expect(
        readmeRow,
        `README 中 ${row.file} 的 PNG 尺寸必须与报告一致`,
      ).toContain(`${row.png.width}×${row.png.height}`);
    }
    expect(readme).toContain(report.provenance.before.productTreeSha256);
    expect(readme).toContain(report.provenance.after.productTreeSha256);
    expect(readme).toContain(String(report.provenance.before.fileCount));
    expect(readme).toContain(String(report.provenance.after.fileCount));
  });
});
