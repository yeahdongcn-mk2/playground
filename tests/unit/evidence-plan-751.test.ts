import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import { parseDocDimensions } from '../../scripts/lib/screenshot-doc-dims.mjs';
import { decodeChallengeLink } from '../../src/share/challenge-link';

/**
 * Structure guard for the #751 sub-task 0 Before / After evidence: the ordinary
 * settlement on the milestone baseline versus the replayed challenge result.
 *
 * The committed PNGs are produced by
 * `evidence/plan-751/capture-challenge.mjs` inside the fixed Playwright
 * container. This suite does not run the capture; it re-reads the committed
 * bytes and fails when the file list, PNG sizes, sha256 values, README links or
 * the docs index section drift away from the recorded evidence.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-751');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture-challenge.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');
const DOCS_README_PATH = join(DOCS_DIR, 'README.md');

/** Task-start baseline and the product commit this evidence captures. */
const BEFORE_COMMIT = '24f89c1d2dbf822ccd481751f7bef0488155bcc7';
const BEFORE_SHORT = '24f89c1d';
const AFTER_COMMIT = 'ac96898934494a9e62acb03e1db9bff2db954fd8';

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
      readdirSync(EVIDENCE_DIR)
        .filter((file) => file.endsWith('.png'))
        .sort(),
      'evidence/plan-751 的 PNG 文件清单',
    ).toEqual(expectedFiles());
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
