import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_TREE_SHA256,
  BASELINE_PRODUCT_COMMIT,
  BASELINE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertProductTree,
  assertRecordedAfterCommit,
  computeProductTreeDigest,
} from '../../evidence/plan-814/provenance.mjs';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { parseDocDimensions } from '../../scripts/lib/screenshot-doc-dims.mjs';
import { decodeChallengeLink } from '../../src/share/challenge-link';

/**
 * Explicit Vitest budget for the README reproduction-pin guard: the shared
 * reachability helper spawns several git commands per pin, which can exceed
 * Vitest's 5000ms default on a loaded host. The helper's own child-process
 * timeouts are unchanged.
 */
const README_PIN_CASE_TIMEOUT_MS = 60_000;

/**
 * Explicit Vitest budget for the product-tree digest case: it calls
 * `computeProductTreeDigest` repeatedly, walking and hashing the product files
 * on each pass, which can exceed Vitest's 5000ms default on a loaded host. The
 * digest implementation and its assertions are unchanged.
 */
const PRODUCT_TREE_DIGEST_CASE_TIMEOUT_MS = 60_000;

/**
 * Structure guard for the #814 Before / After evidence: the 320×640 Snake
 * settlement before and after the terminal overlay stopped being clipped by the
 * square stage.
 *
 * The committed PNGs are produced by
 * `evidence/plan-814/capture.mjs` inside the fixed Playwright container. This
 * suite does not run the capture; it re-reads the committed bytes and fails
 * when the file list, PNG sizes, sha256 values, README links or the docs index
 * section drift away from the recorded evidence.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-814');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');
const DOCS_README_PATH = join(DOCS_DIR, 'README.md');

/** Task-start main (defect version) and the product commit this evidence captures. */
const BEFORE_COMMIT = '6b4bbe3e91d3a8bf935922653b0a5ff729a7126c';
const BEFORE_SHORT = '6b4bbe3e';
const AFTER_COMMIT = '7d930b422a1cf1e25f3d06f3b31b5a3c3e59102f';
const AFTER_SHORT = '7d930b42';
const AFTER_PATCH = 'evidence/plan-814/after-product.patch';
const AFTER_PATCH_SHA256 =
  '42600f8a3aa7c85b7e292466e0249bb8cd2aaaaf8f11f41dba9d9b81aa5314cb';
/** Historical PR-branch commit with the reconstructed product tree, not a pin. */
const HISTORICAL_AFTER_COMMIT =
  'ca38c3aae61dce26af5f6e23c83798723f81e3d9';
const HISTORICAL_AFTER_SHORT = 'ca38c3aa';
const HISTORICAL_BRANCH_COMMIT = '1f322e50dbbb3d627df065cbfd57baecfee14981';
const PRODUCT_FILE_COUNT = 115;

const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };

function gitSucceeds(args: readonly string[]): boolean {
  return (
    spawnSync('git', [...args], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

function archiveIsLocal(commit: string): boolean {
  if (!gitSucceeds(['cat-file', '-e', `${commit}^{commit}`])) {
    return false;
  }
  return (
    spawnSync('git', ['archive', '--format=tar', commit], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

function afterCommitPins(text: string): string[] {
  return [
    ...new Set(
      [...text.matchAll(/--after-commit(?:[ \t]+|=)([0-9a-fA-F]{7,40})(?![0-9a-fA-F])/g)]
        .map((match) => (match[1] ?? '').toLowerCase()),
    ),
  ];
}

const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  [BEFORE_COMMIT, AFTER_COMMIT].every(
    (commit) =>
      checkEvidenceReproPin(commit, { root: ROOT }).status === 'reachable' &&
      archiveIsLocal(commit),
  );

const PHASES = ['before', 'after'] as const;
const SCENARIOS = ['settlement', 'challenge'] as const;
type Phase = (typeof PHASES)[number];
type Scenario = (typeof SCENARIOS)[number];

const VIEWPORT = {
  label: '320x640',
  width: 320,
  height: 640,
  deviceScaleFactor: 1,
} as const;

const FRIEND_CARD = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'lost',
  primaryNumber: 0,
  secondaryNumbers: [3, 150],
  timeLabel: '2026-12-06 12:00',
  accent: '#a3e635',
} as const;

const ORDINARY_HASH = '#/games/snake?debug=1&seed=6';

const DOCS_HEADING =
  '## 贪食蛇窄屏结算层 Before/After 来源（Issue #814 / 子任务 0）';
const REPRODUCTION_COMMAND =
  'npm run screenshots:container -- evidence/plan-814/capture.mjs';

const SCENARIO_LABELS: Record<string, Scenario> = {
  普通结算: 'settlement',
  挑战重开结算: 'challenge',
};

interface CaptureBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface HitResult {
  readonly found: boolean;
  readonly x: number | null;
  readonly y: number | null;
  readonly inViewport: boolean;
  readonly hit: {
    readonly tag: string;
    readonly testId: string | null;
    readonly className: string;
  } | null;
  readonly inside: boolean;
}

interface CaptureRow {
  readonly file: string;
  readonly phase: Phase;
  readonly scenario: Scenario;
  readonly viewport: string;
  readonly deviceScaleFactor: number;
  readonly url: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly pageErrors: readonly string[];
  readonly styles: {
    readonly overlayPosition: string;
    readonly overlayDisplay: string;
    readonly overlayOverflowX: string;
    readonly overlayOverflowY: string;
    readonly overlayZIndex: string;
    readonly stageZIndex: string;
  };
  readonly scroll: {
    readonly windowX: number;
    readonly windowY: number;
    readonly overlayScrollTop: number | null;
    readonly overlayScrollHeight: number | null;
    readonly overlayClientHeight: number | null;
    readonly documentScrollWidth: number;
    readonly documentClientWidth: number;
    readonly innerWidth: number;
    readonly innerHeight: number;
  };
  readonly boxes: {
    readonly stage: CaptureBox | null;
    readonly overlay: CaptureBox | null;
    readonly card: CaptureBox | null;
    readonly compare: CaptureBox | null;
    readonly replay: CaptureBox | null;
    readonly save: CaptureBox | null;
    readonly challenge: CaptureBox | null;
  };
  readonly compare: {
    readonly count: number;
    readonly role: string | null;
    readonly outcome: string | null;
    readonly outcomeLabel: string | null;
    readonly yoursLabel: string | null;
    readonly targetLabel: string | null;
    readonly yoursPrimary: string | null;
    readonly targetPrimary: string | null;
    readonly hit: HitResult | null;
  };
  readonly actions: {
    readonly replay: string | null;
    readonly save: string | null;
    readonly challenge: string | null;
  };
  readonly hits: Readonly<Record<string, HitResult | undefined>>;
  readonly reachability: Readonly<Record<string, HitResult | undefined>>;
  readonly state: {
    readonly status: string | null;
    readonly overlayKicker: string | null;
    readonly overlayTitle: string | null;
    readonly overlayScore: string | null;
    readonly debugSeamPresent: boolean;
    readonly prefersReducedMotion: boolean;
  };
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
    };
    readonly productTreeRoots: readonly string[];
  };
  readonly gameId: string;
  readonly seed: number;
  readonly replayScore: number;
  readonly friendScore: number;
  readonly ordinaryHash: string;
  readonly challengeHash: string;
  readonly challengeCode: string;
  readonly phases: readonly string[];
  readonly scenarios: readonly string[];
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
  readonly scenario: Scenario;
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

/**
 * Run the capture script's argument validation in a child process.
 *
 * Every case only exercises paths that abort before `prepareBeforeRoot`
 * touches the Before tree or starts any Vite build, so no browser or tree is
 * needed.
 */
function runCaptureScript(
  args: readonly string[],
  env: Record<string, string> = {},
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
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

/** Minimal synthetic product tree for the digest tests. */
function writeProductFixture(
  root: string,
  styles: string,
  testSource: string,
): void {
  for (const dir of ['public', 'src/app', 'src/styles']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  for (const file of [
    'index.html',
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
  ]) {
    writeFileSync(join(root, file), `${file}\n`);
  }
  writeFileSync(join(root, 'public', 'favicon.svg'), '<svg/>');
  writeFileSync(join(root, 'src', 'main.ts'), 'main');
  writeFileSync(join(root, 'src', 'app', 'view.ts'), 'view');
  writeFileSync(join(root, 'src', 'app', 'view.test.ts'), testSource);
  writeFileSync(join(root, 'src', 'styles', 'game.css'), styles);
}

function expectedFiles(): string[] {
  return PHASES.flatMap((phase) =>
    SCENARIOS.map((scenario) => `${phase}-${VIEWPORT.label}-${scenario}.png`),
  ).sort();
}

function rowFor(
  report: CaptureReport,
  phase: Phase,
  scenario: Scenario,
): CaptureRow {
  const matches = report.rows.filter(
    (candidate) =>
      candidate.phase === phase && candidate.scenario === scenario,
  );
  expect(
    matches,
    `capture-report.json 应有且仅有一行 ${phase}/${scenario}`,
  ).toHaveLength(1);
  const [row] = matches;
  if (row === undefined) {
    throw new Error(`capture-report.json 缺少 ${phase}/${scenario}`);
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
    const scenario = SCENARIO_LABELS[cells[3] ?? ''];
    if (
      fileMatch?.[1] === undefined ||
      sizeMatch === null ||
      shaMatch?.[1] === undefined ||
      phase === null ||
      scenario === undefined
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
      scenario,
      viewport: `${sizeMatch[1]}x${sizeMatch[2]}`,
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

/** Every repository-local Markdown link target in one README / docs section. */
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

function assertBoxInsideViewport(
  box: CaptureBox | null,
  row: CaptureRow,
  label: string,
): void {
  expect(box, `${label}: 缺少可见盒`).not.toBeNull();
  if (box === null) {
    return;
  }
  expect(box.x, `${label}: 左侧被裁切`).toBeGreaterThanOrEqual(-0.5);
  expect(box.y, `${label}: 顶部被裁切`).toBeGreaterThanOrEqual(-0.5);
  expect(box.right, `${label}: 右侧被裁切`).toBeLessThanOrEqual(
    row.scroll.innerWidth + 0.5,
  );
  expect(box.bottom, `${label}: 底部被裁切`).toBeLessThanOrEqual(
    row.scroll.innerHeight + 0.5,
  );
}

function assertNoHorizontalOverflow(row: CaptureRow): void {
  expect(
    row.scroll.documentScrollWidth - row.scroll.innerWidth,
    `${row.file}: 不应有横向溢出`,
  ).toBeLessThanOrEqual(1);
}

function assertReachable(
  row: CaptureRow,
  action: string,
  label: string,
): void {
  const hit = row.reachability[action];
  expect(hit, `${row.file}: 缺少「${label}」可达性记录`).toBeDefined();
  expect(hit?.found, `${row.file}:「${label}」不存在`).toBe(true);
  expect(hit?.inViewport, `${row.file}:「${label}」不在视口内`).toBe(true);
  expect(hit?.inside, `${row.file}:「${label}」不可命中`).toBe(true);
}

const readme = readText(README_PATH);
const script = readText(SCRIPT_PATH);
const report = JSON.parse(readText(REPORT_PATH)) as CaptureReport;
const docsReadme = readText(DOCS_README_PATH);
const readmeRows = parseReadmeRows(readme);
const docs = docsSection(docsReadme, DOCS_HEADING);
const docsShaRows = parseDocsShaRows(docs);

describe('evidence/plan-814', () => {
  it('commits the capture script, README, report and four PNGs', () => {
    for (const file of [
      'README.md',
      'capture.mjs',
      'capture-report.json',
      ...expectedFiles(),
    ]) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `缺少 ${file}`).toBe(true);
    }
    expect(
      readdirSync(EVIDENCE_DIR)
        .filter((file) => file.endsWith('.png'))
        .sort(),
      'evidence/plan-814 的 PNG 清单',
    ).toEqual(expectedFiles());
    expect(report.engine, '捕获引擎').toBe('Chromium');
    expect(report.imageDigest, '固定 Playwright 镜像 digest').toBe(
      PLAYWRIGHT_IMAGE_PIN.digest,
    );
    expect(report.previewPort).toBe(4210);
    expect(report.beforePort).toBe(4211);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.gameId).toBe('snake');
    expect(report.seed).toBe(6);
    expect(report.replayScore).toBe(10);
    expect(report.friendScore).toBe(0);
    expect(report.ordinaryHash).toBe(ORDINARY_HASH);
    expect(report.phases).toEqual([...PHASES]);
    expect(report.scenarios).toEqual([...SCENARIOS]);
    expect(report.viewports).toEqual([
      {
        label: VIEWPORT.label,
        width: VIEWPORT.width,
        height: VIEWPORT.height,
        deviceScaleFactor: VIEWPORT.deviceScaleFactor,
      },
    ]);

    // The script really builds both trees, uses the product challenge codec,
    // captures a real desktop-context viewport and publishes atomically.
    for (const marker of [
      'CAPTURE_TARGET_IDS.DESKTOP',
      'createDesktopContext',
      "reducedMotion: 'reduce'",
      'encodeChallengeLink',
      '--after-commit',
      'assertProductTree',
      'assertRecordedAfterCommit',
      'AFTER_PRODUCT_TREE_SHA256',
      'BASELINE_PRODUCT_TREE_SHA256',
      'elementFromPoint',
      'BASELINE_PRODUCT_COMMIT',
      'renameSync',
      'tempFiles.add',
      'document.fonts.ready',
    ]) {
      expect(script, `capture.mjs 缺少「${marker}」`).toContain(marker);
    }
    // Provenance is content-digest based; a git HEAD fallback would re-introduce
    // the label drift the pin exists to prevent.
    expect(script).not.toMatch(/execFileSync\(\s*['"]git['"]/);
    expect(script).toContain("width: 320,\n  height: 640");
  });

  it('pins both lanes and binds the commit label to the digest pin', () => {
    expect(report.provenance.before).toEqual({
      commit: BEFORE_COMMIT,
      productTreeSha256: BASELINE_PRODUCT_TREE_SHA256,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_COMMIT,
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
    });
    expect(report.provenance.productTreeRoots).toEqual([...PRODUCT_TREE_ROOTS]);

    // The pinned constants themselves are the recorded commits, and the
    // flag validator accepts exactly the After product commit.
    expect(BASELINE_PRODUCT_COMMIT).toBe(BEFORE_COMMIT);
    expect(AFTER_PRODUCT_COMMIT).toBe(AFTER_COMMIT);
    expect(assertRecordedAfterCommit(AFTER_COMMIT)).toBe(AFTER_COMMIT);
    expect(() => assertRecordedAfterCommit(null)).toThrow(
      /Pass --after-commit/,
    );
    expect(() => assertRecordedAfterCommit(AFTER_COMMIT.slice(0, 39))).toThrow(
      /40-character/,
    );
    expect(() => assertRecordedAfterCommit('f'.repeat(40))).toThrow(
      /does not match the recorded product commit/,
    );

    // The capture script keeps both provenance gates and the challenge
    // reachability assertions wired to the pinned values/report.
    expect(script).toMatch(
      /assertProductTree\(\s*afterRoot,\s*AFTER_PRODUCT_TREE_SHA256/,
    );
    expect(script).toContain('const DEFAULT_AFTER_ROOT = \'.plan/plan-814-after\';');
    expect(script).toContain(
      "const AFTER_PATCH = `${EVIDENCE_DIR}/after-product.patch`;",
    );
    expect(script).toContain('git apply --directory=${DEFAULT_AFTER_ROOT}');
    expect(script).toContain(
      "phase === 'before' ? BEFORE_ROOT : AFTER_ROOT",
    );
    expect(script).not.toContain('buildTree(REPO_ROOT');
    expect(script).toMatch(
      /assertProductTree\(\s*beforeRoot,\s*BASELINE_PRODUCT_TREE_SHA256/,
    );
    expect(script).toContain('assertRecordedAfterCommit(AFTER_COMMIT_ARG)');
    expect(script).toContain('assertActionReachable(reachability.challenge');
    expect(script).toContain('assertBoxInsideViewport(scene.boxes.challenge');

    // The evidence README pairs each digest with its own lane.
    expect(readme, '证据 README 缺少 Before 产品树指纹配对').toContain(
      `Before 产品树 sha256：\`${BASELINE_PRODUCT_TREE_SHA256}\``,
    );
    expect(readme, '证据 README 缺少 After 产品树指纹配对').toContain(
      `After 产品树 sha256：\`${AFTER_PRODUCT_TREE_SHA256}\``,
    );
    expect(readme, '证据 README 缺少构建输入根引用').toContain(
      'PRODUCT_TREE_ROOTS',
    );
    expect(readme, '证据 README 缺少 provenance 复核命令').toContain(
      'node evidence/plan-814/provenance.mjs',
    );
  });

  it(
    'accepts both --after-commit forms and rejects bad equals values before the build',
    () => {
      // The space and equals spellings resolve to the same value, and the
      // pinned commit guard accepts it.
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

      // The script must route ARGS through the shared parser; a local
      // `flagValue` would silently ignore the equals form again.
      expect(script).toContain('parseCommitFlagValue(ARGS)');
      expect(script).not.toContain('function flagValue');

      const malformed = runCaptureScript(['--after-commit=not-a-sha']);
      expect(malformed.status, '非法等号值必须非零退出').toBe(1);
      expect(malformed.stderr).toContain('40-character lowercase sha');
      expect(malformed.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );

      const empty = runCaptureScript(['--after-commit=']);
      expect(empty.status, '空等号值必须非零退出').toBe(1);
      expect(empty.stderr).toContain('must not be empty');
      expect(empty.stdout, '失败必须发生在构建开始前').not.toContain('building');

      const missingValue = runCaptureScript(['--after-commit']);
      expect(missingValue.status, '只给 --after-commit 必须非零退出').toBe(1);
      expect(missingValue.stderr).toContain('needs a value');
      expect(missingValue.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );

      // A valid-shape equals value must actually reach the pinned commit
      // guard: the old `flagValue` would ignore it and report the missing
      // flag instead of the commit mismatch. This aborts before the product
      // codec / Before tree are loaded, so the guard test stays fast.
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
      expect(nonPinnedEquals.stderr).not.toContain('Pass --after-commit');
      expect(nonPinnedEquals.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );
    },
    30_000,
  );

  it(
    'rejects an overflowing PREVIEW_PORT pair before any build or preview and accepts 65534',
    () => {
      const temp = mkdtempSync(join(tmpdir(), 'plan-814-port-guard-'));
      try {
        const missingBefore = join(temp, 'before');
        const missingAfter = join(temp, 'after');

        const overflow = runCaptureScript(['--after-commit', AFTER_COMMIT], {
          PREVIEW_PORT: '65535',
          BEFORE_ROOT: missingBefore,
          AFTER_ROOT: missingAfter,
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
            AFTER_ROOT: missingAfter,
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
      expect(script).toContain("runPhase('before', BEFORE_PORT");
      expect(script).toContain("runPhase('after', AFTER_PORT");
    },
    90_000,
  );

  it('computes a deterministic product-tree digest that ignores test sources', () => {
    const root = mkdtempSync(join(tmpdir(), 'plan-814-provenance-'));
    try {
      writeProductFixture(root, '.a{}', 'first test source');
      const first = computeProductTreeDigest(root);
      expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(first.files).toHaveProperty('src/styles/game.css');
      expect(first.files).not.toHaveProperty('src/app/view.test.ts');
      expect(computeProductTreeDigest(root).sha256).toBe(first.sha256);

      // A changed test source never reaches the built site.
      writeFileSync(join(root, 'src', 'app', 'view.test.ts'), 'changed test');
      expect(computeProductTreeDigest(root).sha256).toBe(first.sha256);

      // OS / editor droppings inside src never enter the Vite build.
      writeFileSync(join(root, 'src', 'app', '.DS_Store'), 'junk');
      expect(computeProductTreeDigest(root).sha256).toBe(first.sha256);

      // Vite reads root `.env*` files into the build, so they are product input.
      writeFileSync(join(root, '.env.local'), 'VITE_CHALLENGE=1\n');
      expect(computeProductTreeDigest(root).sha256).not.toBe(first.sha256);
      unlinkSync(join(root, '.env.local'));
      expect(computeProductTreeDigest(root).sha256).toBe(first.sha256);

      // A changed product source does change the digest.
      writeFileSync(join(root, 'src', 'styles', 'game.css'), '.b{}');
      expect(computeProductTreeDigest(root).sha256).not.toBe(first.sha256);

      // `assertProductTree` rejects a tree that does not match the pin.
      expect(() =>
        assertProductTree(root, '0'.repeat(64), 'After'),
      ).toThrow(/does not match the pinned evidence tree/);
      const digest = computeProductTreeDigest(root).sha256;
      expect(assertProductTree(root, digest, 'After')).toBe(digest);

      // A symlinked directory would be read as a file and produce a confusing
      // EISDIR; the walker rejects it with a provenance error instead.
      symlinkSync('view.ts', join(root, 'src', 'app', 'view-link.ts'));
      expect(() => computeProductTreeDigest(root)).toThrow(/contains a symlink/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }

    const missing = mkdtempSync(join(tmpdir(), 'plan-814-provenance-'));
    try {
      writeProductFixture(missing, '.a{}', 'test source');
      rmSync(join(missing, 'src'), { recursive: true });
      expect(() => computeProductTreeDigest(missing)).toThrow(/missing "src"/);
    } finally {
      rmSync(missing, { recursive: true, force: true });
    }
  }, PRODUCT_TREE_DIGEST_CASE_TIMEOUT_MS);

  it('uses the shared challenge fixture and encodes it with the product codec', () => {
    const decoded = decodeChallengeLink(report.challengeHash.split('challenge=')[1] ?? '');
    expect(decoded.ok, '挑战链接必须能由产品 codec 解码').toBe(true);
    if (!decoded.ok) {
      return;
    }
    expect(decoded.gameId).toBe('snake');
    expect(decoded.seed).toBe(6);
    expect(decoded.config).toEqual({ difficulty: 'normal' });
    expect(decoded.card).toEqual(FRIEND_CARD);

    for (const row of report.rows) {
      expect(row.viewport).toBe(VIEWPORT.label);
      expect(row.deviceScaleFactor).toBe(VIEWPORT.deviceScaleFactor);
      if (row.scenario === 'settlement') {
        expect(new URL(row.url).hash, `${row.file}: 普通结算 URL`).toBe(
          ORDINARY_HASH,
        );
        expect(row.state.debugSeamPresent).toBe(true);
      } else {
        expect(new URL(row.url).hash, `${row.file}: 挑战结算 URL`).toBe(
          report.challengeHash,
        );
        expect(row.url, `${row.file}: 挑战页不能带 debug 查询`).not.toContain(
          'debug=',
        );
        expect(row.state.debugSeamPresent).toBe(false);
      }
    }
  });

  it('shows the clipped baseline and the readable fixed overlay', () => {
    for (const phase of PHASES) {
      for (const scenario of SCENARIOS) {
        const row = rowFor(report, phase, scenario);
        expect(row.state.status, `${row.file}: 状态`).toBe('gameover');
        expect(row.state.prefersReducedMotion, `${row.file}: reducedMotion`).toBe(
          true,
        );
        expect(row.pageErrors, `${row.file}: 不应有 pageerror`).toEqual([]);
        assertNoHorizontalOverflow(row);
      }
    }

    const beforeSettlement = rowFor(report, 'before', 'settlement');
    expect(beforeSettlement.styles.overlayPosition).toBe('absolute');
    expect(beforeSettlement.compare.count).toBe(0);
    expect(beforeSettlement.boxes.card).not.toBeNull();
    expect(beforeSettlement.boxes.stage).not.toBeNull();
    expect(
      beforeSettlement.boxes.card?.bottom ?? 0,
      'Before 普通结算卡必须溢出舞台底部',
    ).toBeGreaterThan(beforeSettlement.boxes.stage?.bottom ?? 0);

    const beforeChallenge = rowFor(report, 'before', 'challenge');
    expect(beforeChallenge.styles.overlayPosition).toBe('absolute');
    expect(beforeChallenge.compare.count).toBe(1);
    expect(beforeChallenge.compare.role).toBe('status');
    expect(beforeChallenge.compare.outcome).toBe('win');
    expect(beforeChallenge.boxes.compare).not.toBeNull();
    expect(
      beforeChallenge.boxes.compare?.y ?? 0,
      'Before 比较块必须整体落在舞台下边界之外',
    ).toBeGreaterThanOrEqual(beforeChallenge.boxes.stage?.bottom ?? 0);
    expect(
      beforeChallenge.compare.hit?.inside,
      'Before 比较块中心不能被命中',
    ).toBe(false);
    expect(beforeChallenge.compare.hit?.inViewport).toBe(false);

    const afterSettlement = rowFor(report, 'after', 'settlement');
    expect(afterSettlement.styles.overlayPosition).toBe('fixed');
    expect(afterSettlement.styles.overlayZIndex).toBe('40');
    expect(afterSettlement.styles.stageZIndex).toBe('30');
    expect(afterSettlement.styles.overlayOverflowY).toBe('auto');
    expect(afterSettlement.compare.count).toBe(0);
    expect(afterSettlement.actions).toMatchObject({
      replay: '再来一局',
      save: '保存战报',
      challenge: '发起挑战',
    });
    assertBoxInsideViewport(afterSettlement.boxes.card, afterSettlement, 'After 普通结算卡');
    assertBoxInsideViewport(
      afterSettlement.boxes.challenge,
      afterSettlement,
      'After 普通结算「发起挑战」',
    );
    assertReachable(afterSettlement, 'replay', '再来一局');
    assertReachable(afterSettlement, 'save', '保存战报');
    assertReachable(afterSettlement, 'challenge', '发起挑战');

    const afterChallenge = rowFor(report, 'after', 'challenge');
    expect(afterChallenge.styles.overlayPosition).toBe('fixed');
    expect(afterChallenge.styles.overlayZIndex).toBe('40');
    expect(afterChallenge.styles.stageZIndex).toBe('30');
    expect(afterChallenge.styles.overlayOverflowY).toBe('auto');
    expect(afterChallenge.compare.count).toBe(1);
    expect(afterChallenge.compare.role).toBe('status');
    expect(afterChallenge.compare.outcome).toBe('win');
    expect(afterChallenge.compare.outcomeLabel).toBe('胜');
    expect(afterChallenge.compare.yoursLabel).toBe('你');
    expect(afterChallenge.compare.targetLabel).toBe('朋友');
    expect(afterChallenge.compare.yoursPrimary).toBe('10');
    expect(afterChallenge.compare.targetPrimary).toBe('0');
    expect(afterChallenge.actions).toMatchObject({
      replay: '再来一局',
      save: '保存战报',
      challenge: '发起挑战',
    });
    assertBoxInsideViewport(
      afterChallenge.boxes.compare,
      afterChallenge,
      'After 比较块',
    );
    expect(
      afterChallenge.compare.hit?.inside,
      'After 比较块中心必须命中比较块内部元素',
    ).toBe(true);
    expect(afterChallenge.compare.hit?.inViewport).toBe(true);
    assertReachable(afterChallenge, 'replay', '再来一局');
    assertReachable(afterChallenge, 'save', '保存战报');
    assertReachable(afterChallenge, 'challenge', '发起挑战');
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
      for (const scenario of SCENARIOS) {
        const row = rowFor(report, phase, scenario);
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
        expect(row.scenario, `${file} 的场景`).toBe(scenario);
        expect(row.png, `${file} 记录的 PNG 尺寸`).toEqual({
          width: VIEWPORT.width,
          height: VIEWPORT.height,
        });
        expect(header, `PNG ${file} 的 IHDR 实际尺寸`).toEqual(row.png);
        expect(row.sha256, `${file} 记录的 sha256 与实际 PNG 不一致`).toBe(
          actualSha,
        );

        const readmeRow = readmeRows.get(file);
        expect(readmeRow, `README 截图表格缺少 PNG ${file} 的行`).toBeDefined();
        if (readmeRow !== undefined) {
          expect(readmeRow.phase, `README ${file} 的版本`).toBe(phase);
          expect(readmeRow.scenario, `README ${file} 的场景`).toBe(scenario);
          expect(readmeRow.viewport, `README ${file} 的 CSS 视口`).toBe(
            VIEWPORT.label,
          );
          expect(
            { width: readmeRow.width, height: readmeRow.height },
            `README ${file} 的 PNG 尺寸`,
          ).toEqual(row.png);
          expect(readmeRow.deviceScaleFactor, `README ${file} 的 DPR`).toBe(
            VIEWPORT.deviceScaleFactor,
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

  it('documents the Before/After lanes, hashes and reproduction in the docs index', () => {
    expect(docs, 'docs 章节缺少 Before 完整 commit').toContain(BEFORE_COMMIT);
    expect(docs, 'docs 章节缺少 Before 短号').toContain(BEFORE_SHORT);
    expect(docs, 'docs 章节缺少 After 完整 commit').toContain(AFTER_COMMIT);
    expect(docs, 'docs 章节缺少 After 短号').toContain(AFTER_SHORT);
    expect(docs, 'docs 章节缺少 After 归档命令').toContain(
      `git archive ${AFTER_COMMIT}`,
    );
    expect(docs, 'docs 章节缺少基线归档命令').toContain(
      `git archive ${BEFORE_COMMIT}`,
    );
    expect(docs, 'docs 章节缺少归档目录准备').toContain(
      'mkdir -p .plan/plan-814-before .plan/plan-814-after',
    );
    expect(docs, 'docs 章节缺少 After 补丁').toContain(AFTER_PATCH);
    expect(docs, 'docs 章节缺少 After 补丁 sha256').toContain(
      AFTER_PATCH_SHA256,
    );
    expect(docs, 'docs 章节缺少 After 补丁应用命令').toContain(
      `git apply --directory=.plan/plan-814-after ${AFTER_PATCH}`,
    );
    expect(docs, 'docs 章节缺少复现命令').toContain(REPRODUCTION_COMMAND);
    expect(docs, 'docs 章节缺少 --after-commit').toContain(
      `--after-commit ${AFTER_COMMIT}`,
    );
    expect(docs, 'docs 章节缺少历史 After provenance 说明').toContain(
      HISTORICAL_AFTER_COMMIT,
    );
    expect(docs, 'docs 章节缺少历史分支 provenance 说明').toContain(
      HISTORICAL_BRANCH_COMMIT,
    );
    for (const historical of [
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_AFTER_SHORT,
      HISTORICAL_BRANCH_COMMIT,
    ]) {
      expect(
        docs,
        `docs 章节不能把历史提交 ${historical} 写成 git archive pin`,
      ).not.toContain(`git archive ${historical}`);
      expect(
        docs,
        `docs 章节不能把历史提交 ${historical} 写成 --after-commit pin`,
      ).not.toContain(`--after-commit ${historical}`);
    }
    expect(docs, 'docs 章节缺少 Before 产品树指纹配对').toContain(
      `Before 为 \`${BASELINE_PRODUCT_TREE_SHA256}\``,
    );
    expect(docs, 'docs 章节缺少 After 产品树指纹配对').toContain(
      `After 为 \`${AFTER_PRODUCT_TREE_SHA256}\``,
    );
    expect(docs, 'docs 章节缺少构建输入根引用').toContain(
      'PRODUCT_TREE_ROOTS',
    );
    expect(docs, 'docs 章节缺少 provenance 复核命令').toContain(
      'node evidence/plan-814/provenance.mjs',
    );
    expect(docs, 'docs 章节缺少证据 README 链接').toContain(
      '../../evidence/plan-814/README.md',
    );
    expect(docs, 'docs 章节缺少 320×640').toContain('320×640');
    const docsArchivePins = extractEvidenceReproPins(docs);
    expect(
      docsArchivePins.map((pin) => pin.commit),
      'docs 章节的 git archive pin',
    ).toEqual([BEFORE_COMMIT, AFTER_COMMIT]);
    const docsAfterPins = afterCommitPins(docs);
    expect(docsAfterPins, 'docs 章节的 --after-commit pin').toEqual([
      AFTER_COMMIT,
    ]);
    const docsPinSummary = assertEvidenceReproPinsReachable(
      [...docsArchivePins, ...docsAfterPins],
      { root: ROOT },
    );
    expect(
      docsPinSummary.checked.length + docsPinSummary.skipped.length,
    ).toBe(docsArchivePins.length + docsAfterPins.length);
    for (const verdict of docsPinSummary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    for (const marker of [
      'DPR 1',
      '真实 Chromium',
      '不是 mockup',
      '容器',
      'reducedMotion',
      'zh-CN',
      '#814',
      '裁切',
      '滚动',
      '固定',
    ]) {
      expect(docs, `docs 章节缺少「${marker}」`).toContain(marker);
    }
    expect(
      [...docsShaRows.keys()].sort(),
      'docs 章节的「文件名 — sha256」配对清单',
    ).toEqual(expectedFiles());
    for (const phase of PHASES) {
      for (const scenario of SCENARIOS) {
        const row = rowFor(report, phase, scenario);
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
  }, README_PIN_CASE_TIMEOUT_MS);

  it('keeps the docs screenshot directory and manifests free of the new PNGs', () => {
    const docsPngs = readdirSync(DOCS_DIR).filter((file) =>
      file.endsWith('.png'),
    );
    for (const file of expectedFiles()) {
      expect(docsPngs, `docs/screenshots 不能新增 ${file}`).not.toContain(file);
    }
    expect(
      docsPngs.filter((file) => file.includes('plan-814')),
      'docs/screenshots 不能出现 plan-814 命名的 PNG',
    ).toEqual([]);

    const manifests = readdirSync(DOCS_DIR).filter(
      (file) =>
        file.startsWith('capture-sha256-manifest') && file.endsWith('.json'),
    );
    expect(manifests.length, '应存在 sha256 清单').toBeGreaterThan(0);
    for (const manifest of manifests) {
      const text = readFileSync(join(DOCS_DIR, manifest), 'utf8');
      expect(text, `${manifest} 不能出现 plan-814`).not.toContain('plan-814');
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

describe('evidence/plan-814 main-reachable reproduction pins', () => {
  it('keeps every README reproduction pin reachable from origin/main', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([
      BEFORE_COMMIT,
      AFTER_COMMIT,
    ]);
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    for (const historical of [
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_BRANCH_COMMIT,
    ]) {
      expect(readme).not.toContain(`git archive ${historical}`);
      expect(readme).not.toContain(`--after-commit ${historical}`);
    }
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(`git archive ${AFTER_COMMIT}`);
    expect(readme).toContain(`--after-commit ${AFTER_COMMIT}`);
    expect(readme).toContain(AFTER_PATCH);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    expect(readme).toContain('1f322e50');
    expect(readme).toContain('ca38c3aae61dce26af5f6e23c83798723f81e3d9');
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.provenance.after.commit).toBe(AFTER_COMMIT);
  }, README_PIN_CASE_TIMEOUT_MS);

  it('commits the reproducible After patch with its recorded sha256', () => {
    const bytes = readFileSync(join(ROOT, AFTER_PATCH));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      AFTER_PATCH_SHA256,
    );
    expect(readme).toContain(
      'git apply --directory=.plan/plan-814-after evidence/plan-814/after-product.patch',
    );
  });

  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'rebuilds both pinned product trees from origin/main',
    () => {
      for (const [lane, commit, expectedSha] of [
        ['before', BEFORE_COMMIT, BASELINE_PRODUCT_TREE_SHA256],
        ['after', AFTER_COMMIT, AFTER_PRODUCT_TREE_SHA256],
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-814-${lane}-`));
        try {
          const extracted = spawnSync(
            'sh',
            ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
            {
              cwd: ROOT,
              encoding: 'utf8',
              timeout: 120_000,
              env: GIT_ENV,
            },
          );
          expect(
            extracted.status,
            `${lane} git archive ${commit} failed: ${extracted.stderr ?? ''}`,
          ).toBe(0);
          if (lane === 'after') {
            const applied = spawnSync(
              'git',
              ['apply', join(ROOT, AFTER_PATCH)],
              {
                cwd: root,
                encoding: 'utf8',
                timeout: 120_000,
                env: GIT_ENV,
              },
            );
            expect(
              applied.status,
              `after git apply ${AFTER_PATCH} failed: ${applied.stderr ?? ''}`,
            ).toBe(0);
          }
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, `${lane} product tree`).toBe(expectedSha);
          expect(Object.keys(tree.files), `${lane} product file count`).toHaveLength(
            PRODUCT_FILE_COUNT,
          );
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    120_000,
  );
});
