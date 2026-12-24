import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

/**
 * Explicit timeout for the capture-script declaration guard.
 *
 * The case spawns the real Node CLI, whose module imports can exceed Vitest's
 * 5000ms default on a loaded host. The case budget stays above the existing
 * 60s subprocess timeout so a hung child reports its own failure, and the
 * file-level default raises every remaining guard above the 5000ms default.
 */
const CAPTURE_SPAWN_TIMEOUT_MS = 60_000;
const CAPTURE_CASE_TIMEOUT_MS = CAPTURE_SPAWN_TIMEOUT_MS + 30_000;
vi.setConfig({ testTimeout: 30_000 });

type Phase = 'before' | 'after';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

interface Assertion {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

interface Layout {
  readonly status: string;
  readonly overlayTitle: string;
  readonly hash: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly overlay: {
    readonly box: Box | null;
    readonly position: string | null;
    readonly zIndex: string | null;
    readonly display: string | null;
    readonly flexDirection: string | null;
    readonly alignItems: string | null;
    readonly justifyContent: string | null;
    readonly overflowX: string | null;
    readonly overflowY: string | null;
    readonly overscrollBehavior: string | null;
    readonly coversViewport: boolean;
    readonly maxScroll: number | null;
    readonly horizontalOverflow: number | null;
  };
  readonly stage: {
    readonly box: Box | null;
    readonly position: string | null;
    readonly zIndex: string | null;
    readonly overflow: string | null;
  };
  readonly header: { readonly zIndex: string | null };
  readonly card: {
    readonly box: Box | null;
    readonly marginBlock: string | null;
    readonly insideStage: boolean;
  };
  readonly actionButtons: readonly {
    readonly testid: string;
    readonly text: string;
    readonly box: Box | null;
  }[];
  readonly feedbackRows: readonly {
    readonly testid: string;
    readonly text: string;
    readonly box: Box | null;
  }[];
  readonly document: {
    readonly scrollX: number;
    readonly scrollY: number;
    readonly horizontalOverflow: number;
  };
}

interface Measurement {
  readonly label: string;
  readonly isButton: boolean;
  readonly height: number;
  readonly width: number;
  readonly visibleHeight: number;
  readonly inViewport: boolean;
  readonly hitTarget: boolean;
}

interface Reachability {
  readonly maxScroll: number;
  readonly measurements: readonly Measurement[];
}

interface CaptureRow {
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: string;
  readonly viewportPx: { readonly width: number; readonly height: number };
  readonly engine: string;
  readonly theme: string;
  readonly dpr: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly Assertion[];
  readonly layout: Layout;
  readonly reachability: Reachability | null;
}

interface Provenance {
  readonly commit: string;
  readonly short: string;
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly snakeCssSha256: string;
  readonly snakeViewSha256: string;
}

interface AfterProvenance extends Provenance {
  readonly productCommit: string;
  readonly productShort: string;
  readonly squashMergeCommit: string;
  readonly squashMergeShort: string;
  readonly productTreeMatchesMerge: boolean;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: string;
  readonly subtask: string;
  readonly title: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterProductCommit: string;
  readonly afterProductShort: string;
  readonly provenance: {
    readonly before: Provenance;
    readonly after: AfterProvenance;
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly dpr: number;
    readonly platform: string;
    readonly imageTag: string;
    readonly imageDigest: string;
    readonly browserVersion: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
    readonly deviceScaleFactor: number;
  };
  readonly scenario: {
    readonly route: string;
    readonly hash: string;
    readonly state: string;
    readonly overlayTitle: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
    readonly progressStorageKey: string;
    readonly seededProgress: {
      readonly version: number;
      readonly plays: Readonly<Record<string, number>>;
      readonly dailyDays: number;
    };
    readonly expectedUnlockedBadges: readonly string[];
    readonly expectedUnlockedTexts: readonly string[];
    readonly expectedNextText: string;
    readonly screenshot: string;
    readonly requiredViewports: readonly string[];
    readonly controlViewports: readonly string[];
    readonly viewports: readonly {
      readonly name: string;
      readonly width: number;
      readonly height: number;
    }[];
    readonly afterSettlementBehavior: Readonly<Record<string, unknown>>;
    readonly baselineSettlementBehavior: Readonly<Record<string, unknown>>;
  };
  readonly captures: readonly CaptureRow[];
}

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly overlayPosition: string;
  readonly overlayZIndex: string;
  readonly coversViewport: boolean;
  readonly maxScroll: number;
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1480';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const ISSUE = 'yeahdongcn-mk2/playground#1480';

const BEFORE_COMMIT = '3ff4bec16af328a32052906438fff843bbec6fc6';
const BEFORE_SHORT = '3ff4bec1';
/** #1469 product commit (reviewed PR head). */
const AFTER_PRODUCT_COMMIT = 'efcb38ec4e56e1254e8b36a9017d9f30799812ce';
const AFTER_PRODUCT_SHORT = 'efcb38ec';
/** #1469 squash-merged main commit; same product tree, reachable archive pin. */
const AFTER_COMMIT = '685d87ea1671b406b6b69afb3e72dd64cfd366b7';
const AFTER_SHORT = '685d87ea';
const BEFORE_PRODUCT_TREE_SHA256 =
  '0c065ab6bf85f8d237524a73fb2a8561043b0e0c07809260faa06bb551b1995f';
const AFTER_PRODUCT_TREE_SHA256 =
  'f50d23fb958e3ea1389fb82d5709df407368b1b4bc1fd88e2517b447c6022d5e';
const BEFORE_PRODUCT_FILE_COUNT = 161;
const AFTER_PRODUCT_FILE_COUNT = 161;
const BEFORE_CSS_SHA256 =
  'f014fd9dab7051d16c61a20b49eb51d4a38f8d10c3aa14d7092f4297bc28cb83';
const AFTER_CSS_SHA256 =
  '631123bc19648f2d747bfa412d5b8d728c1758132989f7909e0313717cd0b4da';
const BEFORE_VIEW_SHA256 =
  '658938fa0023c068d70a17260ed95f7baa420fc12507fa9e3cdfbe15bf901676';
const AFTER_VIEW_SHA256 =
  '45863f2004b5c22fbf4d3fa71b53e6237fb9761c97e593207d743fb33fb2b554';

const VIEWPORTS = [
  { name: '768x640', width: 768, height: 640 },
  { name: '667x375', width: 667, height: 375 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '860x900', width: 860, height: 900 },
  { name: '861x721', width: 861, height: 721 },
  { name: '320x640', width: 320, height: 640 },
  { name: '1440x1000', width: 1440, height: 1000 },
] as const;
const REQUIRED_VIEWPORTS = [
  '768x640',
  '667x375',
  '1280x720',
  '860x900',
  '861x721',
] as const;
const SETTLEMENT_HASH = '#/games/snake?debug=1&food=0,0';
const EXPECTED_ACTIONS = [
  'primary',
  'report-save-button',
  'challenge-button',
] as const;
const EXPECTED_FEEDBACK_ROWS = [
  'achievement-unlocked-snake.ten',
  'achievement-unlocked-plays-10',
  'achievement-next',
] as const;

const SHOTS: readonly Shot[] = [
  {
    file: 'after-snake-settlement-1280x720.png',
    phase: 'after',
    viewport: '1280x720',
    width: 1280,
    height: 720,
    bytes: 353238,
    sha256: '14b5779c1947d87e9a346faafeb6880e0b21c00ffccd82b84a866398d150777f',
    overlayPosition: 'fixed',
    overlayZIndex: '40',
    coversViewport: true,
    maxScroll: 0,
  },
  {
    file: 'after-snake-settlement-1440x1000.png',
    phase: 'after',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 447998,
    sha256: '63bbce9777f5324b5e75bceeba783e29f87cec40eb0b47325e3a88d88bbe9fd5',
    overlayPosition: 'fixed',
    overlayZIndex: '40',
    coversViewport: true,
    maxScroll: 0,
  },
  {
    file: 'after-snake-settlement-320x640.png',
    phase: 'after',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 116290,
    sha256: '6bff936afdb6c4486896cbc703e5a113270a6ad1b602243fbe2d84a65488d881',
    overlayPosition: 'fixed',
    overlayZIndex: '40',
    coversViewport: true,
    maxScroll: 0,
  },
  {
    file: 'after-snake-settlement-667x375.png',
    phase: 'after',
    viewport: '667x375',
    width: 667,
    height: 375,
    bytes: 141824,
    sha256: '596f841c1b6aadc79fc85dd4020998a03ce7a58a4b585a73877ac89ec9a2fd3e',
    overlayPosition: 'fixed',
    overlayZIndex: '40',
    coversViewport: true,
    maxScroll: 29,
  },
  {
    file: 'after-snake-settlement-768x640.png',
    phase: 'after',
    viewport: '768x640',
    width: 768,
    height: 640,
    bytes: 219757,
    sha256: '796fe2b84806dda20a97c83777dbef5f06263e26e987330d6ff9cfff5d4f17be',
    overlayPosition: 'fixed',
    overlayZIndex: '40',
    coversViewport: true,
    maxScroll: 0,
  },
  {
    file: 'after-snake-settlement-860x900.png',
    phase: 'after',
    viewport: '860x900',
    width: 860,
    height: 900,
    bytes: 280807,
    sha256: '293c1c203c0b0c72e4ddbc0bb66745a100b6aa1a372f8267874bd10496b966ba',
    overlayPosition: 'fixed',
    overlayZIndex: '40',
    coversViewport: true,
    maxScroll: 0,
  },
  {
    file: 'after-snake-settlement-861x721.png',
    phase: 'after',
    viewport: '861x721',
    width: 861,
    height: 721,
    bytes: 271059,
    sha256: '7bc19b4a275963f2699ac8482cf271153296c977880f3be35dce2389154a5c07',
    overlayPosition: 'fixed',
    overlayZIndex: '40',
    coversViewport: true,
    maxScroll: 0,
  },
  {
    file: 'before-snake-settlement-1280x720.png',
    phase: 'before',
    viewport: '1280x720',
    width: 1280,
    height: 720,
    bytes: 313034,
    sha256: '1d1cf4565474036eace16e7249e4c3c857899c6ef6c5a567a6b13dca21d43fcc',
    overlayPosition: 'absolute',
    overlayZIndex: '3',
    coversViewport: false,
    maxScroll: 0,
  },
  {
    file: 'before-snake-settlement-1440x1000.png',
    phase: 'before',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    bytes: 385580,
    sha256: '7b5083e258a5e48c2ec36fd9e26c9a999de9fdde5e2d564842c0559c4bd03620',
    overlayPosition: 'absolute',
    overlayZIndex: '3',
    coversViewport: false,
    maxScroll: 0,
  },
  {
    file: 'before-snake-settlement-320x640.png',
    phase: 'before',
    viewport: '320x640',
    width: 320,
    height: 640,
    bytes: 116290,
    sha256: '6bff936afdb6c4486896cbc703e5a113270a6ad1b602243fbe2d84a65488d881',
    overlayPosition: 'fixed',
    overlayZIndex: '40',
    coversViewport: true,
    maxScroll: 0,
  },
  {
    file: 'before-snake-settlement-667x375.png',
    phase: 'before',
    viewport: '667x375',
    width: 667,
    height: 375,
    bytes: 112008,
    sha256: 'b9e874673843e938527a4acc9edceae3ba702ed322c2589cea2b31f46524cffc',
    overlayPosition: 'absolute',
    overlayZIndex: '3',
    coversViewport: false,
    maxScroll: 0,
  },
  {
    file: 'before-snake-settlement-768x640.png',
    phase: 'before',
    viewport: '768x640',
    width: 768,
    height: 640,
    bytes: 195350,
    sha256: 'fe1e0bd1faee2500c7fb57d939011478640f758ee997b8f63f948c58941e72d1',
    overlayPosition: 'absolute',
    overlayZIndex: '3',
    coversViewport: false,
    maxScroll: 0,
  },
  {
    file: 'before-snake-settlement-860x900.png',
    phase: 'before',
    viewport: '860x900',
    width: 860,
    height: 900,
    bytes: 285521,
    sha256: '9ccc5095299ebb3252bf71b1795bf8ad060c3fcb570cd6db39c22e4902f048ce',
    overlayPosition: 'absolute',
    overlayZIndex: '3',
    coversViewport: false,
    maxScroll: 0,
  },
  {
    file: 'before-snake-settlement-861x721.png',
    phase: 'before',
    viewport: '861x721',
    width: 861,
    height: 721,
    bytes: 254381,
    sha256: '851fb872506f18c0f2c6f1d94a6077e85a5b6e06a644542ff774a1888fe451b5',
    overlayPosition: 'absolute',
    overlayZIndex: '3',
    coversViewport: false,
    maxScroll: 0,
  },
];

const REPORT = JSON.parse(
  readFileSync(REPORT_PATH, 'utf8'),
) as CaptureReport;

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function readPng(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex'), 'PNG signature').toBe(
    '89504e470d0a1a0a',
  );
  expect(buffer.toString('ascii', 12, 16), 'PNG IHDR chunk').toBe('IHDR');
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function localLinks(markdown: string): readonly string[] {
  const links: string[] = [];
  const pattern = /!?\[[^\]]*\]\(([^)\s]+)\)/g;
  for (const match of markdown.matchAll(pattern)) {
    const raw = match[1];
    if (raw === undefined) {
      continue;
    }
    if (/^(?:https?:|mailto:|#)/i.test(raw)) {
      continue;
    }
    const target = raw.split('#')[0];
    if (target !== undefined && target !== '') {
      links.push(decodeURIComponent(target).replace(/^\.\//, ''));
    }
  }
  return links;
}

function expectInside(inner: Box | null, outer: Box | null, label: string): void {
  expect(inner, `${label} inner box`).not.toBeNull();
  expect(outer, `${label} outer box`).not.toBeNull();
  if (inner === null || outer === null) {
    return;
  }
  expect(inner.left, `${label} left`).toBeGreaterThanOrEqual(outer.left - 0.5);
  expect(inner.top, `${label} top`).toBeGreaterThanOrEqual(outer.top - 0.5);
  expect(inner.right, `${label} right`).toBeLessThanOrEqual(outer.right + 0.5);
  expect(inner.bottom, `${label} bottom`).toBeLessThanOrEqual(outer.bottom + 0.5);
}

function rowByFile(file: string): CaptureRow {
  const row = REPORT.captures.find((capture) => capture.file === file);
  expect(row, `${file} in report`).toBeDefined();
  if (row === undefined) {
    throw new Error(`missing report row for ${file}`);
  }
  return row;
}

function boxOf(box: Box | null, label: string): Box {
  expect(box, `${label} box`).not.toBeNull();
  if (box === null) {
    throw new Error(`missing ${label} box`);
  }
  return box;
}

function boxSize(box: Box): string {
  return `${box.width}×${box.height}`;
}

describe('evidence/plan-1480 directory contract', () => {
  it('contains only the README, capture script, report and fourteen PNGs', () => {
    const expected = [
      ...SHOTS.map((shot) => shot.file),
      'README.md',
      'capture.mjs',
      'capture-report.json',
    ].sort();
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(expected);
  });

  it('documents both commits, the fixed scenario, required viewports and re-capture command', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    for (const expected of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      BEFORE_CSS_SHA256,
      AFTER_CSS_SHA256,
      BEFORE_VIEW_SHA256,
      AFTER_VIEW_SHA256,
      CAPTURE_COMMAND,
      'npm run screenshots:container -- evidence/plan-1480/capture.mjs',
      `git archive ${BEFORE_SHORT} | tar -x -C .plan/plan-1480-before`,
      `git archive ${AFTER_SHORT} | tar -x -C .plan/plan-1480-after`,
      SETTLEMENT_HASH,
      '撞上了',
      'dark',
      'reduce',
      'zh-CN',
      'UTC',
      'capture.mjs',
      'capture-report.json',
      'tests/unit/evidence-plan-1480.test.ts',
      '768×640',
      '667×375',
      '1280×720',
      '860×900',
      '861×721',
      '320×640',
      '1440×1000',
    ]) {
      expect(readme, expected).toContain(expected);
    }
    for (const shot of SHOTS) {
      expect(readme, `${shot.file} linked`).toContain(`./${shot.file}`);
      expect(readme, `${shot.file} sha256 in README`).toContain(shot.sha256);
      expect(readme, `${shot.file} bytes in README`).toContain(String(shot.bytes));
    }
    // Evidence provenance is pinned to the two fixed archived trees, not to
    // whatever product files the current main/worktree happens to contain.
    expect(readme, 'archived trees provenance statement').toContain(
      '证据来自两棵固定归档树',
    );
    expect(readme, 'Before/After archived commits in provenance').toContain(
      `（Before \`${BEFORE_SHORT}\`、After \`${AFTER_SHORT}\`），不是当前工作树`,
    );
    expect(readme, 'current main may diverge after After').toContain(
      '当前 `main` 可能已有\n后续产品改动',
    );
    expect(readme, 're-capture and provenance follow fixed archives').toContain(
      '复采与 provenance 校验一律以按固定 commit 展开的归档树为准',
    );
    // Negative guards match whitespace-normalised text so a stale claim folded
    // across lines (as in the original README) is still caught.
    const flatReadme = readme.replace(/\s+/g, ' ');
    expect(flatReadme, 'stale current-worktree equality claim removed').not.toContain(
      '当前工作树的产品文件与 After 一致',
    );
    expect(flatReadme, 'no current-worktree product-file equality claim').not.toMatch(
      /当前工作树[^。]{0,40}?After\s*一致/,
    );
  });

  it('matches the Before geometry numbers recorded in the README against the report layout boxes', () => {
    const flatReadme = readFileSync(README_PATH, 'utf8').replace(/\s+/g, ' ');
    const before768 = rowByFile('before-snake-settlement-768x640.png').layout;
    const before667 = rowByFile('before-snake-settlement-667x375.png').layout;
    const overlay768 = boxOf(before768.overlay.box, 'before 768x640 overlay');
    const stage768 = boxOf(before768.stage.box, 'before 768x640 stage');
    const card768 = boxOf(before768.card.box, 'before 768x640 card');
    const card667 = boxOf(before667.card.box, 'before 667x375 card');

    // Derive the expected geometry from the report layout, then compare every
    // number in the README sentence against it so editing either side fails.
    const geometryPattern =
      /768×640 下遮罩 `([^`]+)`、舞台 `([^`]+)`、卡片 y ([\d.]+)–([\d.]+)；667×375 下卡片 y ([\d.]+)–([\d.]+)/;
    const match = flatReadme.match(geometryPattern);
    expect(match, 'README Before geometry sentence').not.toBeNull();
    if (match === null) {
      return;
    }
    expect(match[1], 'README 768×640 overlay size').toBe(boxSize(overlay768));
    expect(match[2], 'README 768×640 stage size').toBe(boxSize(stage768));
    expect(`${match[3]}–${match[4]}`, 'README 768×640 card y range').toBe(
      `${card768.y}–${card768.bottom}`,
    );
    expect(`${match[5]}–${match[6]}`, 'README 667×375 card y range').toBe(
      `${card667.y}–${card667.bottom}`,
    );
    // The old text reported the stage box as the overlay box; keep the two
    // dimensions distinct so the README cannot silently swap them again.
    expect(boxSize(overlay768), '768×640 overlay is not the stage box').not.toBe(
      boxSize(stage768),
    );
    expect(flatReadme, 'stale 768×640 overlay size removed').not.toContain(
      '768×640 下遮罩为 `736×736`',
    );
  });

  it('links only existing relative paths and every committed PNG', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    const links = localLinks(readme);
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      const resolved = resolve(EVIDENCE_DIR, link);
      expect(existsSync(resolved), `${link} resolves to ${resolved}`).toBe(true);
    }
    for (const shot of SHOTS) {
      expect(links, `${shot.file} linked`).toContain(shot.file);
    }
    expect(links).toContain('capture.mjs');
    expect(links).toContain('capture-report.json');
    expect(links).toContain('../../tests/unit/evidence-plan-1480.test.ts');
  });
});

describe('evidence/plan-1480 capture report contract', () => {
  it('pins the fixed environment, scenario and provenance', () => {
    expect(REPORT.script).toBe(SCRIPT_NAME);
    expect(REPORT.issue).toBe(ISSUE);
    expect(REPORT.subtask).toBe('t1');
    expect(REPORT.captureCommand).toBe(CAPTURE_COMMAND);
    expect(REPORT.baselineCommit).toBe(BEFORE_COMMIT);
    expect(REPORT.baselineShort).toBe(BEFORE_SHORT);
    expect(REPORT.afterCommit).toBe(AFTER_COMMIT);
    expect(REPORT.afterShort).toBe(AFTER_SHORT);
    expect(REPORT.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(REPORT.afterProductShort).toBe(AFTER_PRODUCT_SHORT);
    expect(REPORT.provenance).toEqual({
      before: {
        commit: BEFORE_COMMIT,
        short: BEFORE_SHORT,
        root: '.plan/plan-1480-before',
        productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
        fileCount: BEFORE_PRODUCT_FILE_COUNT,
        snakeCssSha256: BEFORE_CSS_SHA256,
        snakeViewSha256: BEFORE_VIEW_SHA256,
      },
      after: {
        commit: AFTER_COMMIT,
        short: AFTER_SHORT,
        root: '.plan/plan-1480-after',
        productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
        fileCount: AFTER_PRODUCT_FILE_COUNT,
        snakeCssSha256: AFTER_CSS_SHA256,
        snakeViewSha256: AFTER_VIEW_SHA256,
        productCommit: AFTER_PRODUCT_COMMIT,
        productShort: AFTER_PRODUCT_SHORT,
        squashMergeCommit: AFTER_COMMIT,
        squashMergeShort: AFTER_SHORT,
        productTreeMatchesMerge: true,
      },
    });
    expect(REPORT.environment).toEqual({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: 1,
      platform: 'linux/amd64',
      imageTag: 'v1.64.1-noble',
      imageDigest:
        'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f',
      browserVersion: '156.0.8078.80',
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      deviceScaleFactor: 1,
    });
    expect(REPORT.scenario.route).toBe('#/games/snake');
    expect(REPORT.scenario.hash).toBe(SETTLEMENT_HASH);
    expect(REPORT.scenario.state).toContain('gameover settlement');
    expect(REPORT.scenario.overlayTitle).toBe('撞上了');
    expect(REPORT.scenario.theme).toBe('dark');
    expect(REPORT.scenario.reducedMotion).toBe('reduce');
    expect(REPORT.scenario.locale).toBe('zh-CN');
    expect(REPORT.scenario.timezone).toBe('UTC');
    expect(REPORT.scenario.progressStorageKey).toBe(
      'playground:v1:achievement.progress',
    );
    expect(REPORT.scenario.seededProgress).toEqual({
      version: 1,
      plays: {
        snake: 9,
        tetris: 0,
        '2048': 0,
        breakout: 0,
        minesweeper: 0,
        'zhen-sha': 0,
      },
      dailyDays: 2,
    });
    expect(REPORT.scenario.expectedUnlockedBadges).toEqual([
      'snake.ten',
      'plays-10',
    ]);
    expect(REPORT.scenario.expectedUnlockedTexts).toEqual([
      '新解锁：贪食蛇·十局',
      '新解锁：十局成就',
    ]);
    expect(REPORT.scenario.expectedNextText).toBe(
      '下一枚：俄罗斯方块·首局，还差 1 局',
    );
    expect(REPORT.scenario.requiredViewports).toEqual([...REQUIRED_VIEWPORTS]);
    expect(REPORT.scenario.controlViewports).toEqual(['320x640', '1440x1000']);
    expect(REPORT.scenario.viewports).toEqual([...VIEWPORTS]);
    expect(REPORT.scenario.afterSettlementBehavior).toEqual({
      overlayPosition: 'fixed',
      overlayCoversViewport: true,
      overlayZIndex: 40,
      overlayOverflowY: 'auto',
      overlayOverflowX: 'hidden',
      stickyHeaderZIndex: 20,
      stageZIndex: 30,
      cardMarginBlock: 'auto',
      allFeedbackRowsAndActionButtonsReachableByOverlayScroll: true,
      minimumButtonVisibleHeight: 44,
      noHorizontalOverflow: true,
    });
    expect(REPORT.scenario.baselineSettlementBehavior).toEqual({
      overlayPosition:
        'fixed at width <= 560px; absolute inside the overflow-hidden stage at width > 560px',
      fixedLayerOnlyWhen: 'width <= 560px',
      mediaQuery: '@media (max-width: 560px)',
    });
  });

  it('records fourteen captures matching the hard-coded file matrix', () => {
    expect(REPORT.captures).toHaveLength(SHOTS.length);
    expect(REPORT.captures).toHaveLength(14);
    const files = REPORT.captures.map((capture) => capture.file).sort();
    expect(files).toEqual(SHOTS.map((shot) => shot.file).sort());
    for (const shot of SHOTS) {
      const row = rowByFile(shot.file);
      expect(row.phase, shot.file).toBe(shot.phase);
      expect(row.viewport, shot.file).toBe(shot.viewport);
      expect(row.viewportPx, shot.file).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(row.engine, shot.file).toBe('chromium');
      expect(row.theme, shot.file).toBe('dark');
      expect(row.dpr, shot.file).toBe(1);
      expect(row.png, shot.file).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(row.bytes, `${shot.file} bytes`).toBe(shot.bytes);
      expect(row.sha256, `${shot.file} sha256`).toBe(shot.sha256);
      expect(row.assertions.length, `${shot.file} assertions`).toBeGreaterThan(0);
      expect(
        row.assertions.filter((assertion) => !assertion.pass),
        `${shot.file} failing assertions`,
      ).toEqual([]);
      const names = row.assertions.map((assertion) => assertion.name);
      for (const required of [
        'no-page-errors',
        'snake-gameover',
        'overlay-title',
        'route-hash',
        'settlement-actions',
        'achievement-feedback-rows',
      ]) {
        expect(names, `${shot.file} ${required}`).toContain(required);
      }
      const { layout } = row;
      expect(layout.status, shot.file).toBe('gameover');
      expect(layout.overlayTitle, shot.file).toBe('撞上了');
      expect(layout.hash, shot.file).toBe(SETTLEMENT_HASH);
      expect(layout.viewport, shot.file).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(layout.overlay.position, `${shot.file} position`).toBe(
        shot.overlayPosition,
      );
      expect(layout.overlay.zIndex, `${shot.file} z-index`).toBe(
        shot.overlayZIndex,
      );
      expect(layout.overlay.coversViewport, `${shot.file} covers`).toBe(
        shot.coversViewport,
      );
      expect(layout.overlay.maxScroll, `${shot.file} maxScroll`).toBe(
        shot.maxScroll,
      );
      expect(
        layout.actionButtons.map((button) => button.testid),
        `${shot.file} actions`,
      ).toEqual([...EXPECTED_ACTIONS]);
      expect(
        layout.feedbackRows.map((feedback) => feedback.testid),
        `${shot.file} feedback`,
      ).toEqual([...EXPECTED_FEEDBACK_ROWS]);

      if (shot.phase === 'before') {
        expect(row.reachability, `${shot.file} reachability`).toBeNull();
        if (shot.width <= 560) {
          expect(names, shot.file).toContain('baseline-fixed-layer');
          expect(layout.overlay.position).toBe('fixed');
          expect(layout.overlay.coversViewport).toBe(true);
          expect(layout.overlay.zIndex).toBe('40');
          expect(layout.overlay.overflowY).toBe('auto');
        } else {
          expect(names, shot.file).toContain('baseline-in-stage-overlay');
          expect(names, shot.file).toContain('before-no-horizontal-overflow');
          expect(layout.overlay.position).toBe('absolute');
          expect(layout.overlay.coversViewport).toBe(false);
          expect(layout.overlay.zIndex).toBe('3');
          expect(layout.stage.overflow).toBe('hidden');
          expectInside(layout.overlay.box, layout.stage.box, shot.file);
          expect(layout.document.horizontalOverflow).toBeLessThanOrEqual(1);
        }
      } else {
        expect(names, shot.file).toContain('after-fixed-layer');
        expect(names, shot.file).toContain('after-overlay-z-index');
        expect(names, shot.file).toContain('after-stage-above-header');
        expect(names, shot.file).toContain('after-no-horizontal-overflow');
        expect(names, shot.file).toContain('after-overlay-scroll-metrics');
        for (const label of [
          'after-reachable:achievement-unlocked-snake.ten',
          'after-reachable:achievement-unlocked-plays-10',
          'after-reachable:achievement-next',
          'after-reachable:button:再来一局',
          'after-reachable:button:保存战报',
          'after-reachable:button:发起挑战',
        ]) {
          expect(names, `${shot.file} ${label}`).toContain(label);
        }
        expect(layout.overlay.position).toBe('fixed');
        expect(layout.overlay.coversViewport).toBe(true);
        expect(layout.overlay.zIndex).toBe('40');
        expect(layout.overlay.display).toBe('flex');
        expect(layout.overlay.flexDirection).toBe('column');
        expect(layout.overlay.alignItems).toBe('center');
        expect(layout.overlay.justifyContent).toBe('flex-start');
        expect(layout.overlay.overflowX).toBe('hidden');
        expect(layout.overlay.overflowY).toBe('auto');
        expect(layout.overlay.overscrollBehavior).toBe('contain');
        expect(layout.overlay.box).toEqual({
          x: 0,
          y: 0,
          top: 0,
          right: shot.width,
          bottom: shot.height,
          left: 0,
          width: shot.width,
          height: shot.height,
        });
        expect(layout.stage.zIndex).toBe('30');
        expect(layout.header.zIndex).toBe('20');
        expect(layout.document.horizontalOverflow).toBeLessThanOrEqual(1);
        expect(layout.overlay.maxScroll).toBe(shot.maxScroll);
        expect(row.reachability, `${shot.file} reachability`).not.toBeNull();
        if (row.reachability === null) {
          continue;
        }
        expect(row.reachability.maxScroll, `${shot.file} maxScroll`).toBe(
          shot.maxScroll,
        );
        expect(row.reachability.measurements).toHaveLength(6);
        expect(
          row.reachability.measurements.filter((m) => m.isButton),
          `${shot.file} measured buttons`,
        ).toHaveLength(3);
        for (const measurement of row.reachability.measurements) {
          expect(measurement.inViewport, `${shot.file} ${measurement.label} inViewport`).toBe(true);
          expect(measurement.hitTarget, `${shot.file} ${measurement.label} hitTarget`).toBe(true);
          expect(
            measurement.visibleHeight,
            `${shot.file} ${measurement.label} visibleHeight`,
          ).toBeGreaterThanOrEqual(measurement.height - 1);
          if (measurement.isButton) {
            expect(
              measurement.height,
              `${shot.file} ${measurement.label} button height`,
            ).toBeGreaterThanOrEqual(44);
            expect(
              measurement.visibleHeight,
              `${shot.file} ${measurement.label} button visible height`,
            ).toBeGreaterThanOrEqual(44);
          }
        }
      }
    }
  });

  it('covers every acceptance viewport and keeps 320x640 as the unchanged control', () => {
    const rows = new Map(
      REPORT.captures.map((capture) => [capture.file, capture]),
    );
    for (const viewport of REQUIRED_VIEWPORTS) {
      const before = rows.get(`before-snake-settlement-${viewport}.png`);
      const after = rows.get(`after-snake-settlement-${viewport}.png`);
      expect(before, `${viewport} before`).toBeDefined();
      expect(after, `${viewport} after`).toBeDefined();
      expect(before?.phase).toBe('before');
      expect(after?.phase).toBe('after');
      expect(before?.viewport).toBe(viewport);
      expect(after?.viewport).toBe(viewport);
      expect(before?.layout.overlay.position).toBe('absolute');
      expect(before?.layout.overlay.coversViewport).toBe(false);
      expect(after?.layout.overlay.position).toBe('fixed');
      expect(after?.layout.overlay.coversViewport).toBe(true);
      expect(before?.sha256, `${viewport} Before/After differ`).not.toBe(
        after?.sha256,
      );
    }
    const beforeControl = rows.get('before-snake-settlement-320x640.png');
    const afterControl = rows.get('after-snake-settlement-320x640.png');
    expect(beforeControl?.sha256).toBe(afterControl?.sha256);
    expect(beforeControl?.bytes).toBe(afterControl?.bytes);
    expect(beforeControl?.layout.overlay.position).toBe('fixed');
    expect(afterControl?.layout.overlay.position).toBe('fixed');
    const narrowAfter = rows.get('after-snake-settlement-667x375.png');
    expect(narrowAfter?.reachability?.maxScroll).toBeGreaterThan(0);
  });
});

describe('evidence/plan-1480 PNG artifacts', () => {
  it('matches each PNG signature, IHDR dimensions, byte count and sha256', () => {
    for (const shot of SHOTS) {
      const buffer = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(readPng(buffer), shot.file).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(buffer.length, `${shot.file} bytes`).toBe(shot.bytes);
      expect(sha256(buffer), `${shot.file} sha256`).toBe(shot.sha256);
    }
  });
});

describe('evidence/plan-1480 capture script guards', () => {
  it('declares only the fixed desktop target and preview port', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { encoding: 'utf8', timeout: CAPTURE_SPAWN_TIMEOUT_MS },
    );
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: 4674,
    });
  }, CAPTURE_CASE_TIMEOUT_MS);

  it('pins both product trees and uses real fixed builds without mocking', () => {
    const source = readFileSync(SCRIPT_PATH, 'utf8');
    for (const expected of [
      BEFORE_COMMIT,
      AFTER_PRODUCT_COMMIT,
      AFTER_COMMIT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      BEFORE_CSS_SHA256,
      AFTER_CSS_SHA256,
      BEFORE_VIEW_SHA256,
      AFTER_VIEW_SHA256,
      'computeProductTreeDigest',
      'playToSettlement',
      'probeLayout',
      'probeReachability',
      'achievement-feedback',
      "waitUntil: 'networkidle'",
      'VITE_ENTRY',
      "'build'",
      "'preview'",
      'writeFileAtomically',
      'after-reachable:',
    ]) {
      expect(source, expected).toContain(expected);
    }
    expect(source).not.toContain('page.route(');
    expect(source).not.toContain('setContent(');
  });
});
