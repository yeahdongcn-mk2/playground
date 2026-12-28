import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';
import { parseDocDimensions } from '../../scripts/lib/screenshot-doc-dims.mjs';
import { decodeChallengeLink } from '../../src/share/challenge-link';
import {
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_TREE,
  AFTER_PRODUCT_TREE_FILES,
  AFTER_PRODUCT_TREE_MANIFEST_PATH,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertProductTree,
  assertRecordedAfterCommit,
  digestProductTreeFiles,
} from '../../evidence/plan-751/provenance.mjs';
import { BUILD_SCRIPT_ROOTS } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structure guard for the #751 sub-task 0 Before / After evidence: the ordinary
 * settlement on the milestone baseline versus the replayed challenge result.
 *
 * The committed PNGs are produced by
 * `evidence/plan-751/capture-challenge.mjs` inside the fixed Playwright
 * container. This suite does not run the capture; it re-reads the committed
 * bytes and fails when the file list, PNG sizes, sha256 values, README links or
 * the docs index section drift away from the recorded evidence.
 *
 * The lane is frozen (Issue #972): the settlement clock makes the PNG bytes
 * unreproducible, so the tests also pin the provenance manifest, the freeze
 * declaration and the capture guards instead of re-capturing.
 */

const MISSING_HISTORICAL_BUILD_ROOTS = new Set(
  BUILD_SCRIPT_ROOTS,
);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-751');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture-challenge.mjs');
const PROVENANCE_SCRIPT_PATH = join(EVIDENCE_DIR, 'provenance.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');
const DOCS_README_PATH = join(DOCS_DIR, 'README.md');

/** Task-start baseline and the product commit this evidence captures. */
const BEFORE_COMMIT = BEFORE_PRODUCT_COMMIT;
const BEFORE_SHORT = '24f89c1d';
const AFTER_COMMIT = AFTER_PRODUCT_COMMIT;

const PHASES = ['before', 'after'] as const;
type Phase = (typeof PHASES)[number];

const VIEWPORTS = [
  { label: '1440x1000', width: 1440, height: 1000, deviceScaleFactor: 1 },
  // DPR 1 keeps every PNG exactly the CSS viewport.
  { label: '320x640', width: 320, height: 640, deviceScaleFactor: 1 },
] as const;

const BOARD = { rows: 12, cols: 5, mines: 5, firstClickSafe: true } as const;
const DEBUG_HASH =
  '#/games/minesweeper?debug=1&rows=12&cols=5&mineCount=5&safeFirst=1&seed=7';
const TARGET_WAIT_MS = 6_000;

/**
 * Explicit budget for the capture-script guard test: it spawns the capture
 * script 8 times serially, and each spawn allows up to
 * CAPTURE_SPAWN_TIMEOUT_MS. The case budget covers every serial child timeout
 * plus load headroom, matching the spawn-derived budget in
 * evidence-plan-1446-t2, so the Vitest case timeout never truncates a child
 * spawn first; the assertions (including "fails before any build") stay
 * unchanged.
 */
const CAPTURE_GUARD_SPAWN_COUNT = 8;
const CAPTURE_SPAWN_TIMEOUT_MS = 30_000;
const CAPTURE_GUARD_TIMEOUT_MS =
  CAPTURE_GUARD_SPAWN_COUNT * CAPTURE_SPAWN_TIMEOUT_MS + 30_000;
/** Two serial spawns for the PREVIEW_PORT boundary case (65535, then 65534). */
const PORT_GUARD_SPAWN_COUNT = 2;
const PORT_GUARD_TIMEOUT_MS =
  PORT_GUARD_SPAWN_COUNT * CAPTURE_SPAWN_TIMEOUT_MS + 30_000;

/**
 * Explicit budget for the provenance CLI drift test, which spawns the CLI
 * twice serially through the helper's 30s child timeout. The case budget covers
 * both serial spawns plus load headroom instead of the 5s Vitest default, so a
 * busy host cannot truncate the assertions.
 */
const PROVENANCE_CLI_SPAWN_COUNT = 2;
const PROVENANCE_CLI_SPAWN_TIMEOUT_MS = 30_000;
const PROVENANCE_CLI_CASE_TIMEOUT_MS =
  PROVENANCE_CLI_SPAWN_COUNT * PROVENANCE_CLI_SPAWN_TIMEOUT_MS + 30_000;
/** Explicit case budget for the synchronous tree-guard contract walk. */
const TREE_GUARD_CASE_TIMEOUT_MS = 30_000;

const DOCS_HEADING =
  '## 挑战结果 Before/After 来源（Issue #751 / 子任务 0）';
const REPRODUCTION_COMMAND =
  'npm run screenshots:container -- evidence/plan-751/capture-challenge.mjs';

interface CaptureBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface CaptureState {
  readonly title: string;
  readonly h1Count: number;
  readonly status: string | null;
  readonly overlayTitle: string | null;
  readonly overlayBody: string | null;
  readonly card: CaptureBox | null;
  readonly compare: CaptureBox | null;
  readonly compareRole: string | null;
  readonly compareOutcome: string | null;
  readonly outcomeLabel: string | null;
  readonly yoursLabel: string | null;
  readonly targetLabel: string | null;
  readonly yoursPrimary: string | null;
  readonly targetPrimary: string | null;
  readonly challengeActionCount: number;
  readonly challengeButtonCount: number;
  readonly compareViewCount: number;
  readonly debugSeamPresent: boolean;
  readonly prefersReducedMotion: boolean;
  readonly scrollY: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
}

interface CaptureRow {
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: string;
  readonly deviceScaleFactor: number;
  readonly url: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly pageErrors: readonly string[];
  readonly layout: CaptureBox;
  readonly state: CaptureState;
}

interface CaptureReport {
  readonly engine: string;
  readonly imageDigest: string;
  readonly previewPort: number;
  readonly beforePort: number;
  readonly baselineCommit: string;
  readonly afterCommit: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly productTreeSha256: string;
    };
    readonly after: {
      readonly commit: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly productTreeRoots: readonly string[];
  };
  readonly afterBuildTree: {
    readonly root: string;
    readonly productTreeSha256: string;
    readonly fileCount: number;
  };
  readonly gameId: string;
  readonly board: typeof BOARD;
  readonly seed: number;
  readonly firstClick: { readonly row: number; readonly col: number };
  readonly targetWaitMs: number;
  readonly debugHash: string;
  readonly phases: readonly string[];
  readonly viewports: ReadonlyArray<{
    readonly label: string;
    readonly width: number;
    readonly height: number;
    readonly deviceScaleFactor: number;
  }>;
  readonly rows: readonly CaptureRow[];
}

interface ReadmeRow {
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: string;
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
  readonly sha256: string;
}

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function expectedFiles(): string[] {
  return PHASES.flatMap((phase) =>
    VIEWPORTS.map((viewport) => `${phase}-${viewport.label}.png`),
  ).sort();
}

function rowFor(
  report: CaptureReport,
  phase: Phase,
  viewport: string,
): CaptureRow {
  const matches = report.rows.filter(
    (candidate) =>
      candidate.phase === phase && candidate.viewport === viewport,
  );
  expect(
    matches,
    `capture-report.json 应有且仅有一行 ${phase}/${viewport}`,
  ).toHaveLength(1);
  const [row] = matches;
  if (row === undefined) {
    throw new Error(`capture-report.json 缺少 ${phase}/${viewport}`);
  }
  return row;
}

/** Parse the evidence README's screenshot table into `file -> row`. */
function parseReadmeRows(text: string): Map<string, ReadmeRow> {
  const rows = new Map<string, ReadmeRow>();
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) {
      continue;
    }
    const cells = line.split('|').map((cell) => cell.trim());
    const fileMatch = /^`([^`]+\.png)`$/.exec(cells[1] ?? '');
    const sizeMatch = /^(\d+)×(\d+)\s*\/\s*(\d+)×(\d+)$/.exec(cells[4] ?? '');
    const shaMatch = /^`([0-9a-f]{64})`$/.exec(cells[6] ?? '');
    const rawPhase = cells[2];
    const phase: Phase | null =
      rawPhase === 'Before' ? 'before' : rawPhase === 'After' ? 'after' : null;
    const viewport =
      sizeMatch === null
        ? undefined
        : VIEWPORTS.find(
            (candidate) =>
              candidate.width === Number(sizeMatch[1]) &&
              candidate.height === Number(sizeMatch[2]),
          );
    if (
      fileMatch?.[1] === undefined ||
      sizeMatch === null ||
      shaMatch?.[1] === undefined ||
      phase === null ||
      viewport === undefined
    ) {
      continue;
    }
    const file = fileMatch[1];
    if (rows.has(file)) {
      throw new Error(`README 截图表格重复登记了 ${file}`);
    }
    rows.set(file, {
      file,
      phase,
      viewport: viewport.label,
      width: Number(sizeMatch[3]),
      height: Number(sizeMatch[4]),
      deviceScaleFactor: Number(cells[5]),
      sha256: shaMatch[1],
    });
  }
  return rows;
}

/**
 * Parse the docs index's「`file` — `sha256`」lines into `file -> sha256`, so a
 * swapped or duplicated hash cannot pass as long as both strings appear.
 */
function parseDocsShaRows(text: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const match of text.matchAll(
    /^\s*- `([^`]+\.png)` — `([0-9a-f]{64})`\s*$/gm,
  )) {
    const file = match[1];
    const sha = match[2];
    if (file === undefined || sha === undefined) {
      continue;
    }
    if (rows.has(file)) {
      throw new Error(`docs 章节重复登记了 ${file}`);
    }
    rows.set(file, sha);
  }
  return rows;
}

/** The text of one level-2 docs section, up to the next level-2 heading. */
function docsSection(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`docs/screenshots/README.md 缺少章节：${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** Every repository-local Markdown link target in one README. */
function localLinks(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (target === undefined) {
      continue;
    }
    if (/^(?:https?:|mailto:|#)/.test(target)) {
      continue;
    }
    const clean = target.split('#')[0]?.split('?')[0];
    if (clean !== undefined && clean !== '') {
      targets.push(clean);
    }
  }
  return targets;
}

function assertVisibleInside(
  box: CaptureBox | null,
  viewport: (typeof VIEWPORTS)[number],
  label: string,
): void {
  expect(box, `${label}: 缺少可见盒`).not.toBeNull();
  if (box === null) {
    return;
  }
  expect(box.y, `${label}: 顶部被裁切`).toBeGreaterThanOrEqual(0);
  expect(box.bottom, `${label}: 底部被裁切`).toBeLessThanOrEqual(
    viewport.height + 0.5,
  );
  expect(box.x, `${label}: 左侧被裁切`).toBeGreaterThanOrEqual(0);
  expect(box.right, `${label}: 右侧被裁切`).toBeLessThanOrEqual(
    viewport.width + 0.5,
  );
}

const readme = readText(README_PATH);
const script = readText(SCRIPT_PATH);
const report = JSON.parse(readText(REPORT_PATH)) as CaptureReport;
const docsReadme = readText(DOCS_README_PATH);
const readmeRows = parseReadmeRows(readme);
const docs = docsSection(docsReadme, DOCS_HEADING);
const docsShaRows = parseDocsShaRows(docs);

describe('evidence/plan-751', () => {
  it('commits the capture script, README, report and exactly four PNGs', () => {
    expect(existsSync(README_PATH), 'README 不存在').toBe(true);
    expect(existsSync(SCRIPT_PATH), 'capture-challenge.mjs 不存在').toBe(true);
    expect(existsSync(REPORT_PATH), 'capture-report.json 不存在').toBe(true);
    expect(
      existsSync(PROVENANCE_SCRIPT_PATH),
      'provenance.mjs 不存在',
    ).toBe(true);
    expect(
      existsSync(join(EVIDENCE_DIR, 'provenance.d.mts')),
      'provenance.d.mts 不存在',
    ).toBe(true);
    expect(
      existsSync(AFTER_PRODUCT_TREE_MANIFEST_PATH),
      'after-product-tree.json 不存在',
    ).toBe(true);
    expect(
      readdirSync(EVIDENCE_DIR)
        .filter((file) => file.endsWith('.png'))
        .sort(),
      'evidence/plan-751 的 PNG 文件清单',
    ).toEqual(expectedFiles());
  });

  it('freezes the lane and explains why the PNG bytes cannot be recaptured', () => {
    for (const marker of [
      '冻结',
      '不可逐字节重采',
      '历史字节',
      '不要覆盖现有 4 张 PNG',
      '本次没有重采',
      'after-product-tree.json',
      'assertProductTree',
      'assertBeforeProductTree',
      'assertRecordedAfterCommit',
      BEFORE_COMMIT,
      AFTER_COMMIT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
    ]) {
      expect(readme, `README 缺少冻结 / provenance 声明「${marker}」`).toContain(
        marker,
      );
    }
    expect(
      script,
      'capture-challenge.mjs 缺少冻结说明',
    ).toContain('The lane is frozen');
    expect(script, 'capture-challenge.mjs 必须要求固定 After 提交').toContain(
      'assertRecordedAfterCommit(AFTER_COMMIT_ARG)',
    );
  });

  it('declares a real container capture, not a mockup', () => {
    for (const text of [readme, docs]) {
      expect(text, 'README 必须声明真实 Chromium 采集').toContain('真实 Chromium');
      expect(text, 'README 必须声明不是 mockup').toContain('不是 mockup');
    }
    expect(readme, 'README 缺少 headless 说明').toContain('headless');
    expect(readme, 'README 缺少容器采集说明').toContain('容器');
    for (const marker of [
      'evidence/plan-751/capture-challenge.mjs',
      'printCaptureTargets',
      'CAPTURE_TARGET_IDS.DESKTOP',
      'createDesktopContext',
      'reducedMotion',
      'zh-CN',
      'colorScheme',
      'networkidle',
      'assertBefore',
      'assertAfter',
      'assertVisibleInside',
      'readChallengeLink',
      'renameSync',
      'scrollCardIntoView',
    ]) {
      expect(script, `capture-challenge.mjs 缺少 ${marker} 声明`).toContain(
        marker,
      );
    }
    // Temp files are registered before the screenshot is written, so a failed
    // assertion (which throws before `rows.push`) still removes its `.tmp`.
    expect(script, 'capture-challenge.mjs 必须在写截图前登记临时文件').toContain(
      'tempFiles.add(tempPath)',
    );
    expect(script, 'capture-challenge.mjs 必须清理未发布的临时文件').toContain(
      'for (const tempPath of tempFiles)',
    );
  });

  it('records the two builds, the pinned board and the shared context', () => {
    expect(report.engine, 'capture-report.json engine').toBe('Chromium');
    expect(
      report.imageDigest,
      'capture-report.json 必须来自固定 Playwright 容器镜像',
    ).toBe(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(report.baselineCommit, 'Before 构建 commit').toBe(BEFORE_COMMIT);
    expect(report.afterCommit, 'After 构建 commit').toBe(AFTER_COMMIT);
    expect(report.previewPort, 'After preview 端口').toBe(4208);
    expect(report.beforePort, 'Before preview 端口').toBe(4209);
    expect(report.gameId, '游戏').toBe('minesweeper');
    expect(report.board, '预置棋盘').toEqual(BOARD);
    expect(report.seed, '预置 seed').toBe(7);
    expect(report.firstClick, '首次点击').toEqual({ row: 0, col: 0 });
    expect(report.targetWaitMs, '挑战者等待时间').toBe(TARGET_WAIT_MS);
    expect(report.debugHash, 'Before URL 的 hash').toBe(DEBUG_HASH);
    expect(report.phases, 'capture-report.json phases').toEqual([...PHASES]);
    expect(report.viewports, 'capture-report.json viewports').toEqual(
      VIEWPORTS.map(({ label, width, height, deviceScaleFactor }) => ({
        label,
        width,
        height,
        deviceScaleFactor,
      })),
    );
    expect(report.rows.length, 'capture-report.json rows 应为 4 行').toBe(4);

    const manifest = JSON.parse(
      readFileSync(AFTER_PRODUCT_TREE_MANIFEST_PATH, 'utf8'),
    ) as { readonly fileCount: number };
    expect(report.provenance.before.commit, 'Before 产品提交').toBe(
      BEFORE_COMMIT,
    );
    expect(
      report.provenance.before.productTreeSha256,
      'Before 产品树 digest',
    ).toBe(BEFORE_PRODUCT_TREE_SHA256);
    expect(report.provenance.after.commit, 'After 产品提交').toBe(
      AFTER_COMMIT,
    );
    expect(
      report.provenance.after.productTreeSha256,
      'After 固定产品树 digest',
    ).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(report.provenance.after.fileCount, 'After 产品文件数').toBe(
      manifest.fileCount,
    );
    expect(report.provenance.productTreeRoots, '构建输入根').toEqual([
      ...PRODUCT_TREE_ROOTS,
    ]);
    // The evidence report must keep the pinned product commit and the tree that
    // was actually built as two distinct facts.
    expect(report.afterBuildTree, '实际构建树').toEqual({
      root: '.',
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: manifest.fileCount,
    });
    expect(report.afterCommit, '报告 afterCommit 与 provenance 一致').toBe(
      report.provenance.after.commit,
    );
    expect(
      report.afterBuildTree.productTreeSha256,
      '守卫保证实际构建树 digest 等于固定清单',
    ).toBe(report.provenance.after.productTreeSha256);
  });

  it('carries the pinned round in the challenge link and replays it', () => {
    for (const viewport of VIEWPORTS) {
      const before = rowFor(report, 'before', viewport.label);
      expect(new URL(before.url).hash, `${before.file}: Before URL`).toBe(
        DEBUG_HASH,
      );

      const after = rowFor(report, 'after', viewport.label);
      const hash = new URL(after.url).hash;
      expect(
        hash.startsWith('#/games/minesweeper?challenge='),
        `${after.file}: 必须是扫雷挑战链接`,
      ).toBe(true);
      const query = new URLSearchParams(hash.slice(hash.indexOf('?') + 1));
      expect([...query.keys()], `${after.file}: 挑战 hash 参数`).toEqual([
        'challenge',
      ]);
      const code = query.get('challenge');
      expect(code, `${after.file}: 挑战 code`).toBeTruthy();
      const decoded = decodeChallengeLink(code ?? '');
      expect(decoded.ok, `${after.file}: 挑战链接可解码`).toBe(true);
      if (!decoded.ok) {
        continue;
      }
      expect(decoded.gameId, `${after.file}: 挑战游戏`).toBe('minesweeper');
      expect(decoded.seed, `${after.file}: 挑战 seed`).toBe(7);
      expect(decoded.config, `${after.file}: 挑战棋盘配置`).toEqual({
        board: BOARD,
      });
      expect(decoded.card.gameId).toBe('minesweeper');
      expect(decoded.card.result).toBe('won');
      expect(decoded.card.primaryNumber).toBeGreaterThan(0);
      expect(
        Number(after.state.targetPrimary),
        `${after.file}: 朋友行的主数字来自挑战卡`,
      ).toBe(decoded.card.primaryNumber);
      expect(
        Number(after.state.yoursPrimary),
        `${after.file}: 重放用时必须小于挑战者`,
      ).toBeLessThan(Number(after.state.targetPrimary));
    }
  });

  it('keeps every PNG at the audited IHDR size and sha256, in the report and README', () => {
    expect(
      report.rows.map((row) => row.file).sort(),
      'capture-report.json 的 PNG 文件清单',
    ).toEqual(expectedFiles());
    expect(
      [...readmeRows.keys()].sort(),
      'README 截图表格的 PNG 文件清单',
    ).toEqual(expectedFiles());

    for (const phase of PHASES) {
      for (const viewport of VIEWPORTS) {
        const row = rowFor(report, phase, viewport.label);
        const file = row.file;
        const path = join(EVIDENCE_DIR, file);
        expect(existsSync(path), `缺少 PNG 文件 ${file}`).toBe(true);
        if (!existsSync(path)) {
          continue;
        }

        const bytes = readFileSync(path);
        expect(
          bytes.subarray(0, 8).toString('hex'),
          `PNG ${file} 的文件头不是 PNG 签名`,
        ).toBe('89504e470d0a1a0a');
        expect(bytes.readUInt32BE(8), `PNG ${file} 的 IHDR 长度`).toBe(13);
        expect(bytes.toString('ascii', 12, 16), `PNG ${file} 的 IHDR`).toBe(
          'IHDR',
        );
        const header = {
          width: bytes.readUInt32BE(16),
          height: bytes.readUInt32BE(20),
        };
        const actualSha = sha256(path);

        expect(row.phase, `${file} 的版本`).toBe(phase);
        expect(row.viewport, `${file} 的视口`).toBe(viewport.label);
        expect(row.deviceScaleFactor, `${file} 的 deviceScaleFactor`).toBe(
          viewport.deviceScaleFactor,
        );
        expect(row.png, `${file} 记录的 PNG 尺寸`).toEqual({
          width: viewport.width,
          height: viewport.height,
        });
        expect(header, `PNG ${file} 的 IHDR 实际尺寸`).toEqual(row.png);
        expect(row.sha256, `${file} 记录的 sha256 与实际 PNG 不一致`).toBe(
          actualSha,
        );

        const readmeRow = readmeRows.get(file);
        expect(readmeRow, `README 截图表格缺少 PNG ${file} 的行`).toBeDefined();
        if (readmeRow !== undefined) {
          expect(readmeRow.phase, `README ${file} 的版本`).toBe(phase);
          expect(readmeRow.viewport, `README ${file} 的视口`).toBe(
            viewport.label,
          );
          expect(
            { width: readmeRow.width, height: readmeRow.height },
            `README ${file} 的 PNG 尺寸`,
          ).toEqual(row.png);
          expect(readmeRow.deviceScaleFactor, `README ${file} 的 DPR`).toBe(
            viewport.deviceScaleFactor,
          );
          expect(
            readmeRow.sha256,
            `README ${file} 的 sha256 与实际 PNG 不一致`,
          ).toBe(actualSha);
        }
        expect(
          readme,
          `README 缺少 PNG ${file} 的 Markdown 图片链接`,
        ).toContain(`](${file})`);
      }
    }
  });

  it('shows the ordinary settlement first and the challenge result second', () => {
    for (const viewport of VIEWPORTS) {
      const before = rowFor(report, 'before', viewport.label);
      expect(before.state.status, `${before.file}: 状态`).toBe('胜利');
      expect(before.state.overlayTitle, `${before.file}: 结算标题`).toBe(
        '扫雷成功',
      );
      expect(
        before.state.compareViewCount,
        `${before.file}: Before 不能有比较块`,
      ).toBe(0);
      expect(
        before.state.challengeActionCount,
        `${before.file}: Before 不能有挑战入口`,
      ).toBe(0);
      expect(before.state.challengeButtonCount).toBe(0);
      expect(before.state.compare).toBeNull();
      expect(before.state.scrollWidth, `${before.file}: 不应有横向溢出`).toBe(
        before.state.clientWidth,
      );
      expect(before.pageErrors, `${before.file}: 不应有 pageerror`).toEqual([]);
      assertVisibleInside(before.state.card, viewport, `${before.file}: 结算卡`);

      const after = rowFor(report, 'after', viewport.label);
      expect(after.state.status, `${after.file}: 状态`).toBe('胜利');
      expect(after.state.overlayTitle, `${after.file}: 结算标题`).toBe(
        '扫雷成功',
      );
      expect(after.state.compareViewCount, `${after.file}: 比较块`).toBe(1);
      expect(
        after.state.challengeActionCount,
        `${after.file}: 挑战入口`,
      ).toBe(1);
      expect(after.state.compareRole, `${after.file}: role`).toBe('status');
      expect(after.state.compareOutcome, `${after.file}: 胜负`).toBe('win');
      expect(after.state.yoursLabel, `${after.file}: 你`).toBe('你');
      expect(after.state.targetLabel, `${after.file}: 朋友`).toBe('朋友');
      expect(after.state.outcomeLabel, `${after.file}: 结论`).toBe('胜');
      expect(
        after.state.challengeButtonCount,
        `${after.file}: 再次发起挑战`,
      ).toBe(1);
      expect(
        after.state.debugSeamPresent,
        `${after.file}: 挑战页不能暴露 debug seam`,
      ).toBe(false);
      expect(after.state.prefersReducedMotion).toBe(true);
      expect(after.state.scrollWidth, `${after.file}: 不应有横向溢出`).toBe(
        after.state.clientWidth,
      );
      expect(after.pageErrors, `${after.file}: 不应有 pageerror`).toEqual([]);
      assertVisibleInside(after.state.card, viewport, `${after.file}: 结算卡`);
      assertVisibleInside(
        after.state.compare,
        viewport,
        `${after.file}: 比较块`,
      );
    }
  });

  it('documents the Before/After lanes, hashes and reproduction in the docs index', () => {
    expect(docs, 'docs 章节缺少 Before 完整 commit').toContain(BEFORE_COMMIT);
    expect(docs, 'docs 章节缺少 Before 短号').toContain(BEFORE_SHORT);
    expect(docs, 'docs 章节缺少 After 完整 commit').toContain(AFTER_COMMIT);
    expect(docs, 'docs 章节缺少基线归档命令').toContain(
      `git archive ${BEFORE_SHORT}`,
    );
    expect(docs, 'docs 章节缺少基线目录准备').toContain(
      'mkdir -p .plan/plan-751-before',
    );
    expect(docs, 'docs 章节缺少复现命令').toContain(REPRODUCTION_COMMAND);
    expect(docs, 'docs 章节缺少 --after-commit').toContain(
      `--after-commit ${AFTER_COMMIT}`,
    );
    expect(docs, 'docs 章节缺少证据 README 链接').toContain(
      '../../evidence/plan-751/README.md',
    );
    expect(docs, 'docs 章节缺少 1440×1000').toContain('1440×1000');
    expect(docs, 'docs 章节缺少 320×640').toContain('320×640');
    for (const marker of [
      'DPR 1',
      '真实 Chromium',
      '不是 mockup',
      '容器',
      'reducedMotion',
      'zh-CN',
      '5 × 12',
      '#814',
      '裁切',
      '滚动',
    ]) {
      expect(docs, `docs 章节缺少「${marker}」`).toContain(marker);
    }
    expect(
      [...docsShaRows.keys()].sort(),
      'docs 章节的「文件名 — sha256」配对清单',
    ).toEqual(expectedFiles());
    for (const phase of PHASES) {
      for (const viewport of VIEWPORTS) {
        const row = rowFor(report, phase, viewport.label);
        expect(
          docsShaRows.get(row.file),
          `docs 章节 ${row.file} 的 sha256 必须与该文件名在同一行配对`,
        ).toBe(row.sha256);
      }
    }
    expect(
      parseDocDimensions(docs),
      'docs 章节不能新增截图尺寸表格行',
    ).toEqual([]);
  });

  it('keeps the docs screenshot directory and manifests free of the new PNGs', () => {
    const docsPngs = readdirSync(DOCS_DIR).filter((file) =>
      file.endsWith('.png'),
    );
    for (const file of expectedFiles()) {
      expect(docsPngs, `docs/screenshots 不能新增 ${file}`).not.toContain(file);
    }
    expect(
      docsPngs.filter((file) => file.includes('plan-751')),
      'docs/screenshots 不能出现 plan-751 命名的 PNG',
    ).toEqual([]);

    const manifests = readdirSync(DOCS_DIR).filter(
      (file) =>
        file.startsWith('capture-sha256-manifest') && file.endsWith('.json'),
    );
    expect(manifests.length, '应存在 sha256 清单').toBeGreaterThan(0);
    for (const manifest of manifests) {
      const text = readFileSync(join(DOCS_DIR, manifest), 'utf8');
      expect(text, `${manifest} 不能出现 plan-751`).not.toContain('plan-751');
      for (const file of expectedFiles()) {
        expect(text, `${manifest} 不能登记 ${file}`).not.toContain(file);
      }
    }
  });

  it('resolves every local link in the evidence README and the docs index', () => {
    for (const target of localLinks(readme)) {
      expect(
        existsSync(resolve(EVIDENCE_DIR, target)),
        `README 相对链接不存在：${target}`,
      ).toBe(true);
    }
    for (const target of localLinks(docs)) {
      expect(
        existsSync(resolve(DOCS_DIR, target)),
        `docs 章节相对链接不存在：${target}`,
      ).toBe(true);
    }
  });
});

/**
 * Provenance contract for the frozen #751 lane (Issue #972).
 *
 * These tests never shell out to git and never open a browser. The pinned
 * manifest is committed fixture data; the drift and CLI cases run against a
 * small temporary product fixture, and the capture-script cases abort on the
 * commit guard before any tree is prepared or built.
 */

const PINNED_FILE_COUNT = 115;
const EXCLUDED_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** Small product fixture that still covers every `PRODUCT_TREE_ROOTS` entry. */
const FIXTURE_FILES = {
  'index.html': '<!doctype html><title>plan-751 provenance fixture</title>\n',
  'package.json': '{"name":"plan-751-provenance-fixture","private":true}\n',
  'package-lock.json':
    '{"name":"plan-751-provenance-fixture","lockfileVersion":3}\n',
  'tsconfig.json': '{"compilerOptions":{"strict":true}}\n',
  'vite.config.ts': 'export default {};\n',
  'public/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
  'src/app/main.ts': 'export const answer = 42;\n',
  'scripts/lib/pages-deploy.mjs': 'export const fixture = "pages-deploy";\n',
  'scripts/generate-pwa.mjs': 'export const fixture = "generate-pwa";\n',
  'scripts/lib/pwa-build.mjs': 'export const fixture = "pwa-build";\n',
  'scripts/pwa/sw-template.js': 'export const fixture = "sw-template";\n',
  'scripts/generate-playbook.ts': 'export const fixture = "generate-playbook";\n',
  'scripts/playbook/render.ts': 'export const fixture = "playbook-render";\n',
} as const;

interface ExpectedTree {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

function sha256Text(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function manifestOf(
  files: Readonly<Record<string, string>>,
): Record<string, string> {
  const manifest: Record<string, string> = {};
  for (const [file, content] of Object.entries(files)) {
    manifest[file] = sha256Text(content);
  }
  return manifest;
}

function expectedTreeOf(
  files: Readonly<Record<string, string>>,
): ExpectedTree {
  const manifest = manifestOf(files);
  return { sha256: digestProductTreeFiles(manifest), files: manifest };
}

function writeFixture(
  root: string,
  files: Readonly<Record<string, string>>,
): void {
  for (const [file, content] of Object.entries(files)) {
    const absolute = join(root, file);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  }
}

function driftMessage(assert: () => void): string {
  try {
    assert();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the product tree check to fail, but it passed');
}

function withFixture(
  run: (root: string, expected: ExpectedTree) => void,
): void {
  const root = mkdtempSync(join(tmpdir(), 'plan-751-provenance-'));
  try {
    writeFixture(root, FIXTURE_FILES);
    run(root, expectedTreeOf(FIXTURE_FILES));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function runScript(
  scriptPath: string,
  args: readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly timeout?: number;
  } = {},
): { readonly status: number | null; readonly stdout: string; readonly stderr: string } {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: options.cwd ?? ROOT,
    encoding: 'utf8',
    timeout: options.timeout ?? 30_000,
    env: { ...process.env, ...options.env },
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

function runCaptureScript(
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
) {
  return runScript(SCRIPT_PATH, args, {
    timeout: CAPTURE_SPAWN_TIMEOUT_MS,
    env,
  });
}

function runProvenanceCli(args: readonly string[], cwd: string) {
  return runScript(PROVENANCE_SCRIPT_PATH, args, { cwd });
}

describe('evidence/plan-751 provenance', () => {
  it('pins the frozen Before / After commits and the After manifest', () => {
    expect(BEFORE_PRODUCT_COMMIT, 'Before 产品提交').toBe(BEFORE_COMMIT);
    expect(AFTER_PRODUCT_COMMIT, 'After 产品提交').toBe(AFTER_COMMIT);
    expect(BEFORE_PRODUCT_TREE_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(AFTER_PRODUCT_TREE_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(AFTER_PRODUCT_TREE.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(AFTER_PRODUCT_TREE.files).toBe(AFTER_PRODUCT_TREE_FILES);
    expect(Object.isFrozen(AFTER_PRODUCT_TREE_FILES)).toBe(true);
    expect(
      digestProductTreeFiles(AFTER_PRODUCT_TREE_FILES),
      '固定清单的聚合 sha256',
    ).toBe(AFTER_PRODUCT_TREE_SHA256);

    expect([...PRODUCT_TREE_ROOTS]).toEqual([
      'index.html',
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'vite.config.ts',
      'public',
      'src',
      'scripts/lib/pages-deploy.mjs',
      'scripts/generate-pwa.mjs',
      'scripts/lib/pwa-build.mjs',
      'scripts/pwa',
      'scripts/generate-playbook.ts',
      'scripts/playbook',
    ]);

    const files = Object.keys(AFTER_PRODUCT_TREE_FILES).sort();
    expect(files, '固定清单的文件数').toHaveLength(PINNED_FILE_COUNT);
    expect(files.filter((file) => EXCLUDED_FILE.test(file))).toEqual([]);
    for (const root of PRODUCT_TREE_ROOTS) {
      const present = files.some(
        (file) => file === root || file.startsWith(`${root}/`),
      );
      if (MISSING_HISTORICAL_BUILD_ROOTS.has(root)) {
        expect(present, `历史归档不应包含 ${root}`).toBe(false);
        continue;
      }
      expect(present, `固定清单缺少构建输入 ${root}`).toBe(true);
    }
    for (const [file, fileSha256] of Object.entries(AFTER_PRODUCT_TREE_FILES)) {
      expect(file.startsWith('/'), `${file} 必须是相对 POSIX 路径`).toBe(false);
      expect(fileSha256, `${file} 的 sha256`).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('commits the same pinned manifest as after-product-tree.json', () => {
    const manifest = JSON.parse(
      readFileSync(AFTER_PRODUCT_TREE_MANIFEST_PATH, 'utf8'),
    ) as {
      commit: string;
      productTreeSha256: string;
      fileCount: number;
      files: Record<string, string>;
    };
    expect(manifest.commit, '清单对应的产品提交').toBe(AFTER_COMMIT);
    expect(manifest.productTreeSha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(manifest.fileCount).toBe(PINNED_FILE_COUNT);
    expect(manifest.files, '清单逐文件 sha256').toEqual(
      AFTER_PRODUCT_TREE_FILES,
    );
    expect(digestProductTreeFiles(manifest.files)).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    const files = Object.keys(manifest.files);
    expect(files, '清单路径必须排序且唯一').toEqual([...files].sort());
    expect(new Set(files).size, '清单不能有重复路径').toBe(files.length);
    for (const [file, fileSha256] of Object.entries(manifest.files)) {
      expect(file.startsWith('/'), `${file} 必须是相对 POSIX 路径`).toBe(false);
      expect(file.includes('\\'), `${file} 必须是 POSIX 路径`).toBe(false);
      expect(fileSha256, `${file} 的 sha256`).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(
      AFTER_PRODUCT_TREE_MANIFEST_PATH.endsWith('after-product-tree.json'),
      '清单路径',
    ).toBe(true);
  });

  it('rejects a non-pinned or malformed After commit', () => {
    expect(assertRecordedAfterCommit(AFTER_COMMIT)).toBe(AFTER_COMMIT);
    expect(() => assertRecordedAfterCommit('f'.repeat(40))).toThrow(
      /does not match the recorded product commit/,
    );
    expect(() => assertRecordedAfterCommit('f'.repeat(40))).toThrow(
      AFTER_COMMIT,
    );
    expect(() => assertRecordedAfterCommit(null)).toThrow(/Pass --after-commit/);
    expect(() => assertRecordedAfterCommit('not-a-sha')).toThrow(
      /40-character lowercase sha/,
    );
  });

  it('reads the After commit in either value form', () => {
    expect(parseCommitFlagValue(['--after-commit', AFTER_COMMIT])).toBe(
      AFTER_COMMIT,
    );
    expect(parseCommitFlagValue([`--after-commit=${AFTER_COMMIT}`])).toBe(
      AFTER_COMMIT,
    );
    expect(
      assertRecordedAfterCommit(
        parseCommitFlagValue([`--after-commit=${AFTER_COMMIT}`]),
      ),
    ).toBe(AFTER_COMMIT);
    expect(() => parseCommitFlagValue(['--after-commit='])).toThrow(
      /must not be empty/,
    );
    expect(() => parseCommitFlagValue(['--after-commit'])).toThrow(
      /needs a value/,
    );
    // A following `--print-capture-targets` is an option, never the value.
    expect(() =>
      parseCommitFlagValue(['--after-commit', '--print-capture-targets']),
    ).toThrow(/followed by the option/);
    // The declaration request alone must not look like a commit value.
    expect(parseCommitFlagValue(['--print-capture-targets'])).toBeNull();
  });

  it('lists modified, added and removed product files when the tree drifts', () => {
    withFixture((root, expected) => {
      expect(assertProductTree(root, expected)).toBe(expected.sha256);

      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        'export const answer = 43;\n',
      );
      const modifiedMessage = driftMessage(() =>
        assertProductTree(root, expected),
      );
      expect(modifiedMessage).toContain('modified: src/app/main.ts');
      expect(modifiedMessage).not.toContain('added:');
      expect(modifiedMessage).not.toContain('removed:');
      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        FIXTURE_FILES['src/app/main.ts'],
      );
      expect(assertProductTree(root, expected)).toBe(expected.sha256);

      writeFileSync(
        join(root, 'src', 'app', 'extra.ts'),
        'export const extra = 1;\n',
      );
      const addedMessage = driftMessage(() =>
        assertProductTree(root, expected),
      );
      expect(addedMessage).toContain('added: src/app/extra.ts');
      expect(addedMessage).not.toContain('modified:');
      expect(addedMessage).not.toContain('removed:');
      rmSync(join(root, 'src', 'app', 'extra.ts'));
      expect(assertProductTree(root, expected)).toBe(expected.sha256);

      rmSync(join(root, 'public', 'icon.svg'));
      const removedMessage = driftMessage(() =>
        assertProductTree(root, expected),
      );
      expect(removedMessage).toContain('removed: public/icon.svg');
      expect(removedMessage).not.toContain('added:');
      expect(removedMessage).not.toContain('modified:');
      writeFixture(root, { 'public/icon.svg': FIXTURE_FILES['public/icon.svg'] });
      expect(assertProductTree(root, expected)).toBe(expected.sha256);
    });
  });

  it('pins the default After manifest when no expected tree is passed', () => {
    withFixture((root) => {
      // 采集路径只调用单参数 `assertProductTree(REPO_ROOT)`；fixture 必然与
      // 固定清单不同，所以报错必须来自固定默认值。
      expect(() => assertProductTree(root)).toThrow(AFTER_PRODUCT_TREE_SHA256);
      expect(() => assertProductTree(root)).toThrow(
        new RegExp(`${PINNED_FILE_COUNT} product files`),
      );
    });
  });

  it('prints the actual manifest and exits non-zero on drift for both lanes', () => {
    withFixture((root, expected) => {
      const files = Object.fromEntries(
        Object.keys(expected.files)
          .sort()
          .map((file) => [file, expected.files[file]]),
      );
      const afterPayload = {
        commit: AFTER_COMMIT,
        productTreeSha256: expected.sha256,
        fileCount: Object.keys(files).length,
        files,
      };
      // 位置参数指定 root；cwd 刻意不指向 fixture。
      const after = runProvenanceCli([root, '--manifest'], tmpdir());
      expect(after.status, '漂移时 After 自检必须非零退出').toBe(1);
      expect(after.stdout).toBe(`${JSON.stringify(afterPayload, null, 2)}\n`);
      expect(after.stderr).toContain(
        'does not match the pinned #751 After product tree',
      );
      expect(after.stderr).toContain(AFTER_PRODUCT_TREE_SHA256);

      const before = runProvenanceCli([root, '--before'], tmpdir());
      expect(before.status, '漂移时 Before 自检必须非零退出').toBe(1);
      const beforePayload = JSON.parse(before.stdout) as {
        root: string;
        commit: string;
        productTreeSha256: string;
        fileCount: number;
      };
      expect(beforePayload.root).toBe(resolve(root));
      expect(beforePayload.commit).toBe(BEFORE_COMMIT);
      expect(beforePayload.productTreeSha256).toBe(expected.sha256);
      expect(beforePayload.fileCount).toBe(Object.keys(files).length);
      expect(before.stderr).toContain(
        'does not match the pinned #751 Before product tree',
      );
      expect(before.stderr).toContain(BEFORE_PRODUCT_TREE_SHA256);
    });
  }, PROVENANCE_CLI_CASE_TIMEOUT_MS);

  it(
    'fails the capture script before any build unless the commit is pinned',
    () => {
      const nonPinned = runCaptureScript(['--after-commit', 'f'.repeat(40)]);
      expect(nonPinned.status, '非固定 After 提交必须非零退出').toBe(1);
      expect(nonPinned.stderr).toContain(
        'does not match the recorded product commit',
      );
      expect(nonPinned.stderr).toContain(AFTER_COMMIT);
      expect(nonPinned.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );

      const missing = runCaptureScript([]);
      expect(missing.status, '缺少 --after-commit 必须非零退出').toBe(1);
      expect(missing.stderr).toContain('Pass --after-commit');
      expect(missing.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );

      const malformed = runCaptureScript(['--after-commit', 'not-a-sha']);
      expect(malformed.status, '非法 After 提交必须非零退出').toBe(1);
      expect(malformed.stderr).toContain('40-character lowercase sha');
      expect(malformed.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );

      const nonPinnedEquals = runCaptureScript([
        `--after-commit=${'f'.repeat(40)}`,
      ]);
      expect(
        nonPinnedEquals.status,
        '等号形式的非固定 After 提交必须非零退出',
      ).toBe(1);
      expect(nonPinnedEquals.stderr).toContain(
        'does not match the recorded product commit',
      );
      expect(nonPinnedEquals.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );

      const malformedEquals = runCaptureScript(['--after-commit=not-a-sha']);
      expect(malformedEquals.status, '非法等号值必须非零退出').toBe(1);
      expect(malformedEquals.stderr).toContain('40-character lowercase sha');
      expect(malformedEquals.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );

      const emptyEquals = runCaptureScript(['--after-commit=']);
      expect(emptyEquals.status, '空等号值必须非零退出').toBe(1);
      expect(emptyEquals.stderr).toContain('must not be empty');
      expect(emptyEquals.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );

      const bareFlag = runCaptureScript(['--after-commit']);
      expect(bareFlag.status, '只给 --after-commit 必须非零退出').toBe(1);
      expect(bareFlag.stderr).toContain('needs a value');
      expect(bareFlag.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );

      // `--print-capture-targets` must never be consumed as the value.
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
        '失败时不能打印目标声明',
      ).not.toContain('"script"');
      expect(
        swallowedPrintFlag.stdout,
        '失败必须发生在构建开始前',
      ).not.toContain('building');
    },
    CAPTURE_GUARD_TIMEOUT_MS,
  );

  it(
    'rejects an overflowing PREVIEW_PORT pair before any build or preview and accepts 65534',
    () => {
      const temp = mkdtempSync(join(tmpdir(), 'plan-751-port-guard-'));
      try {
        const missingBefore = join(temp, 'before');

        const overflow = runCaptureScript(['--after-commit', AFTER_COMMIT], {
          PREVIEW_PORT: '65535',
          BEFORE_ROOT: missingBefore,
        });
        expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
        expect(overflow.stderr).toContain('PREVIEW_PORT');
        expect(overflow.stderr).toContain('1..65535');
        expect(overflow.stderr, '端口校验必须先于树准备').not.toContain(
          'Before worktree',
        );
        expect(overflow.stdout, '失败必须发生在构建开始前').not.toContain(
          'building',
        );
        expect(overflow.stdout).not.toContain('Captured');

        const highestAcceptable = runCaptureScript(
          ['--after-commit', AFTER_COMMIT],
          {
            PREVIEW_PORT: '65534',
            BEFORE_ROOT: missingBefore,
          },
        );
        expect(highestAcceptable.status).toBe(1);
        expect(highestAcceptable.stderr).not.toContain('Invalid PREVIEW_PORT');
        // Reaching tree preparation proves the 65534/65535 pair passed the
        // port guard; the deliberately missing tree stops before any build.
        expect(highestAcceptable.stderr).toContain('Before worktree');
        expect(
          highestAcceptable.stdout,
          '失败必须发生在构建开始前',
        ).not.toContain('building');
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }

      expect(script).toMatch(
        /const \{\s*port: AFTER_PORT,\s*pairedPort: BEFORE_PORT\s*\} =\s*parsePreviewPortPair\(\s*process\.env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/,
      );
      expect(script).not.toContain('parsePreviewPort(');
      expect(script).not.toContain('AFTER_PORT + 1');
      expect(script).toContain('startPreview(beforeRoot, BEFORE_PORT)');
      expect(script).toContain('startPreview(REPO_ROOT, AFTER_PORT)');
    },
    PORT_GUARD_TIMEOUT_MS,
  );

  it('keeps both tree guards ahead of the builds and records the built tree', () => {
    // The old git HEAD label fallback must be gone.
    expect(script, '不能再用 git HEAD 作为 After 标签').not.toMatch(
      /execFileSync\(\s*'git',\s*\['rev-parse'/,
    );
    // ARGS must go through the shared parser so the equals form is not ignored.
    expect(script, '必须使用共享解析器读取 --after-commit').toContain(
      'parseCommitFlagValue(ARGS)',
    );
    expect(script, '不能再保留本地 flagValue').not.toContain(
      'function flagValue',
    );
    const commitGuard = script.indexOf(
      'assertRecordedAfterCommit(AFTER_COMMIT_ARG)',
    );
    const beforeTreeGuard = script.indexOf(
      'assertBeforeProductTree(beforeRoot)',
    );
    const afterTreeGuard = script.indexOf(
      'assertProductTree(REPO_ROOT, AFTER_PRODUCT_TREE',
    );
    const beforeBuild = script.indexOf('buildTree(beforeRoot');
    const afterBuild = script.indexOf('buildTree(REPO_ROOT');

    expect(commitGuard, '缺少 --after-commit 守卫调用').toBeGreaterThanOrEqual(0);
    expect(beforeTreeGuard, '缺少 Before 产品树守卫调用').toBeGreaterThanOrEqual(
      0,
    );
    expect(afterTreeGuard, '缺少 After 产品树守卫调用').toBeGreaterThanOrEqual(
      0,
    );
    expect(beforeBuild, '缺少 Before 构建调用').toBeGreaterThanOrEqual(0);
    expect(afterBuild, '缺少 After 构建调用').toBeGreaterThanOrEqual(0);
    expect(commitGuard, 'After 提交必须先于产品树校验').toBeLessThan(
      beforeTreeGuard,
    );
    expect(beforeTreeGuard, 'Before 产品树校验必须早于任何构建').toBeLessThan(
      beforeBuild,
    );
    expect(afterTreeGuard, 'After 产品树校验必须早于任何构建').toBeLessThan(
      afterBuild,
    );

    // The report must keep the product commit and the built tree separate.
    expect(script).toContain('provenance: {');
    expect(script).toContain('afterBuildTree: {');
    expect(script).toContain('root: \'.\'');
    expect(script).toContain('productTreeSha256: afterTreeSha256');
    expect(script).toContain('fileCount: afterTreeFileCount');
    expect(script).toContain('afterCommit: AFTER_PRODUCT_COMMIT');
  }, TREE_GUARD_CASE_TIMEOUT_MS);
});
