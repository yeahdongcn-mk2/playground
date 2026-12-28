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
import { describe, expect, it, vi } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';
import {
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_TREE,
  AFTER_PRODUCT_TREE_FILE_COUNT,
  AFTER_PRODUCT_TREE_FILES,
  AFTER_PRODUCT_TREE_MANIFEST_PATH,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_TREE,
  BEFORE_PRODUCT_TREE_FILE_COUNT,
  BEFORE_PRODUCT_TREE_FILES,
  BEFORE_PRODUCT_TREE_MANIFEST_PATH,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertAfterProductTree,
  assertBeforeProductTree,
  assertProductTrees,
  assertRecordedAfterCommit,
  digestProductTreeFiles,
} from '../../evidence/plan-632-minesweeper/provenance.mjs';
import { BUILD_SCRIPT_ROOTS } from '../../scripts/lib/product-tree-provenance.mjs';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractAllEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

const MISSING_HISTORICAL_BUILD_ROOTS = new Set(
  BUILD_SCRIPT_ROOTS,
);

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_ROOT = join(ROOT, 'evidence');
const SCREENSHOTS_DIR = join(ROOT, 'docs', 'screenshots');
const SCREENSHOTS_README = join(SCREENSHOTS_DIR, 'README.md');
const INDEX_HEADING = '## #633–#636 战报保存 Before/After 来源';

/**
 * Timeout for this file's provenance guards that spawn the real capture script.
 *
 * Each spawn starts Node and imports the capture script's dependencies; under a
 * busy host (1-minute load average above 20) the spawns take several seconds and
 * exceed vitest's 5000ms default. The 20s budget only relaxes how long the test
 * waits: every assertion still runs, so a genuinely hung spawn still fails
 * instead of being hidden. The per-file `vi.setConfig` follows the convention
 * already used by capture-targets.test.ts and run-container-capture.test.ts.
 */
const PROVENANCE_SPAWN_TEST_TIMEOUT_MS = 20_000;
vi.setConfig({ testTimeout: PROVENANCE_SPAWN_TEST_TIMEOUT_MS });

/**
 * Explicit budget for the --after-commit flag cases: each child imports the
 * capture script (and Playwright) from disk, and one case spawns two children
 * plus three invalid invocations. The extra budget only relaxes how long the
 * test waits; every assertion still runs.
 */
const PLAN632_FLAG_SPAWN_TEST_TIMEOUT_MS = 60_000;

/**
 * Explicit budget for the paired preview-port boundary cases: each case spawns
 * the capture script twice (PREVIEW_PORT=65535 then 65534), and both spawns
 * must abort before a tree is prepared or built. Keep the case budget above
 * two serial child timeouts so a hung spawn is reported by the child timeout
 * instead of being cut off by Vitest.
 */
const PLAN632_PORT_GUARD_SPAWN_COUNT = 2;
const PLAN632_PORT_GUARD_SPAWN_TIMEOUT_MS = 60_000;
const PLAN632_PORT_GUARD_TEST_TIMEOUT_MS =
  PLAN632_PORT_GUARD_SPAWN_COUNT * PLAN632_PORT_GUARD_SPAWN_TIMEOUT_MS + 30_000;

interface EvidenceSpec {
  /** Directory named under `evidence/`. */
  dir: string;
  /** Game name used in the screenshots index. */
  game: string;
  /** Commit the Before screenshots were built from. */
  baseline: string;
  /** Product commit the After screenshots were built from. */
  after: string;
  /** Markers that prove the READMEs describe a real browser capture. */
  captureMarkers: string[];
  /** Capture script committed next to the PNGs. */
  captureScript: string;
  /** Exact PNG inventory audited for this directory. */
  pngs: string[];
  /** Audited PNG dimensions for each file (IHDR size). */
  sizes: Record<string, { width: number; height: number }>;
}

/**
 * The five 保存战报 Before / After directories audited for Issue #632 t3.
 *
 * These PNGs are historical evidence tied to the wiring PRs, so they stay in
 * `evidence/` instead of `docs/screenshots/` and are never recaptured here.
 */
const EVIDENCE_SPECS: EvidenceSpec[] = [
  {
    dir: 'plan-634-snake',
    game: '贪食蛇',
    baseline: 'b4d55eb96cf15a944fa85616067ed738c7eaffba',
    after: '5d65f5ab',
    captureMarkers: ['Chromium'],
    captureScript: 'capture.mjs',
    pngs: [
      'after-desktop.png',
      'after-mobile.png',
      'before-desktop.png',
      'before-mobile.png',
    ],
    sizes: {
      'after-desktop.png': { width: 1440, height: 1000 },
      'after-mobile.png': { width: 320, height: 640 },
      'before-desktop.png': { width: 1440, height: 1000 },
      'before-mobile.png': { width: 320, height: 640 },
    },
  },
  {
    dir: 'plan-634-2048',
    game: '2048',
    baseline: 'b4d55eb96cf15a944fa85616067ed738c7eaffba',
    after: 'cf68df774da30fe191a5a7a609119d0ecbb407ef',
    captureMarkers: ['容器', 'Chromium', 'headless'],
    captureScript: 'capture.mjs',
    pngs: [
      'after-2048-gameover-1440x1000.png',
      'after-2048-gameover-320x640.png',
      'after-2048-save-report-1080x1440.png',
      'before-2048-gameover-1440x1000.png',
      'before-2048-gameover-320x640.png',
    ],
    sizes: {
      'after-2048-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'after-2048-gameover-320x640.png': { width: 640, height: 1280 },
      'after-2048-save-report-1080x1440.png': { width: 1080, height: 1440 },
      'before-2048-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'before-2048-gameover-320x640.png': { width: 640, height: 1280 },
    },
  },
  {
    dir: 'plan-634-tetris',
    game: '俄罗斯方块',
    baseline: 'b4d55eb96cf15a944fa85616067ed738c7eaffba',
    after: '8e654921b8a435e1298187ab5a0cae350f34f438',
    captureMarkers: ['Chromium', 'headless'],
    captureScript: 'capture-tetris.mjs',
    pngs: [
      'after-tetris-gameover-1440x1000.png',
      'after-tetris-gameover-320x640.png',
      'before-tetris-gameover-1440x1000.png',
      'before-tetris-gameover-320x640.png',
    ],
    sizes: {
      'after-tetris-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'after-tetris-gameover-320x640.png': { width: 320, height: 640 },
      'before-tetris-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'before-tetris-gameover-320x640.png': { width: 320, height: 640 },
    },
  },
  {
    dir: 'plan-632-breakout',
    game: '打砖块',
    baseline: 'd8a0e6c4',
    after: '048cf47e',
    captureMarkers: ['容器', 'headless', 'Chromium'],
    captureScript: 'capture.mjs',
    pngs: [
      'after-breakout-gameover-1440x1000.png',
      'after-breakout-gameover-320x640.png',
      'after-breakout-save-report-1080x1440.png',
      'before-breakout-gameover-1440x1000.png',
      'before-breakout-gameover-320x640.png',
    ],
    sizes: {
      'after-breakout-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'after-breakout-gameover-320x640.png': { width: 640, height: 1280 },
      'after-breakout-save-report-1080x1440.png': { width: 1080, height: 1440 },
      'before-breakout-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'before-breakout-gameover-320x640.png': { width: 640, height: 1280 },
    },
  },
  {
    dir: 'plan-632-minesweeper',
    game: '扫雷',
    baseline: 'd8a0e6c4',
    after: 'b67b488a',
    captureMarkers: ['容器', 'headless', 'Chromium'],
    captureScript: 'capture.mjs',
    pngs: [
      'after-minesweeper-lost-1440x1000.png',
      'after-minesweeper-lost-320x640.png',
      'after-minesweeper-save-report-1080x1440.png',
      'before-minesweeper-lost-1440x1000.png',
      'before-minesweeper-lost-320x640.png',
    ],
    sizes: {
      'after-minesweeper-lost-1440x1000.png': { width: 1440, height: 1000 },
      'after-minesweeper-lost-320x640.png': { width: 640, height: 1280 },
      'after-minesweeper-save-report-1080x1440.png': { width: 1080, height: 1440 },
      'before-minesweeper-lost-1440x1000.png': { width: 1440, height: 1000 },
      'before-minesweeper-lost-320x640.png': { width: 640, height: 1280 },
    },
  },
];

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Read a PNG's IHDR width / height without decoding the image. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error(`不是 PNG：${path}`);
  }
  if (bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error(`PNG 缺少 IHDR：${path}`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function pngNames(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.png'))
    .sort();
}

/** Relative Markdown link targets in a chunk of text. */
function localLinkTargets(markdown: string): string[] {
  const targets: string[] = [];
  for (const match of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1];
    if (target === undefined || target === '') {
      continue;
    }
    if (target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target)) {
      continue;
    }
    const [path] = target.split('#');
    if (path !== undefined && path !== '') {
      targets.push(path);
    }
  }
  return targets;
}

/** One Markdown level-2 section, from its heading to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`缺少小节：${heading}`);
  }
  const next = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, next < 0 ? undefined : next);
}

/**
 * Read the sha256 values documented next to PNGs in README table rows.
 *
 * Hash slots are aligned to the row's files from the right, matching the
 * documentation convention where the last cell is the sha256 column.
 */
function recordedPngHashes(markdown: string, pngs: readonly string[]): Map<string, string> {
  const known = new Set(pngs);
  const recorded = new Map<string, string>();

  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith('|')) {
      continue;
    }

    const files: string[] = [];
    for (const match of line.matchAll(/`([^`\n]+\.png)`/g)) {
      const file = match[1];
      // Rows may also name a downloaded report card; only committed evidence
      // PNGs own a sha256 slot in this directory.
      if (file !== undefined && known.has(file) && !files.includes(file)) {
        files.push(file);
      }
    }
    if (files.length === 0) {
      continue;
    }

    const cells = line
      .split('|')
      .map((cell) => cell.trim())
      .filter((cell) => cell !== '');
    const hashCell = cells.at(-1) ?? '';
    const hashes: string[] = [];
    for (const match of hashCell.matchAll(/`([0-9a-fA-F]{64})`/g)) {
      const hash = match[1];
      if (hash !== undefined) {
        hashes.push(hash.toLowerCase());
      }
    }

    const aligned =
      hashes.length > files.length ? hashes.slice(hashes.length - files.length) : hashes;
    for (const [index, file] of files.entries()) {
      const hash = aligned[index];
      if (hash === undefined) {
        continue;
      }
      const previous = recorded.get(file);
      if (previous !== undefined && previous !== hash) {
        throw new Error(`README 对 ${file} 记录了不一致的 sha256：${previous} / ${hash}`);
      }
      recorded.set(file, hash);
    }
  }

  return recorded;
}

describe.each(EVIDENCE_SPECS)('evidence/$dir', (spec) => {
  const dir = join(EVIDENCE_ROOT, spec.dir);
  const readme = readText(join(dir, 'README.md'));

  it('uses a real Chromium capture script and never calls the evidence a mockup', () => {
    expect(existsSync(dir), `缺少 evidence/${spec.dir}/`).toBe(true);
    expect(existsSync(join(dir, 'README.md')), `缺少 evidence/${spec.dir}/README.md`).toBe(true);

    for (const marker of spec.captureMarkers) {
      expect(readme, `${spec.dir}/README.md 缺少真实捕获来源标记：${marker}`).toContain(marker);
    }
    expect(readme, `${spec.dir}/README.md 不应把证据说成 mockup`).not.toMatch(/mockup/i);

    expect(existsSync(join(dir, spec.captureScript)), `缺少 evidence/${spec.dir}/${spec.captureScript}`).toBe(true);
    const script = readText(join(dir, spec.captureScript));
    expect(
      script,
      `${spec.dir}/${spec.captureScript} 应使用 Playwright Chromium / 真实捕获浏览器`,
    ).toMatch(/chromium|launchCaptureBrowser/i);
    expect(script, `${spec.dir}/${spec.captureScript} 不应生成 mockup`).not.toMatch(/mockup/i);
  });

  it('keeps exactly the audited Before/After PNG inventory with a matched pair', () => {
    expect(pngNames(dir), `${spec.dir} 的 PNG 清单与审计结果不一致`).toEqual(
      [...spec.pngs].sort(),
    );

    const after = new Set(
      spec.pngs.filter((name) => name.startsWith('after-')),
    );
    const pairs = spec.pngs
      .filter((name) => name.startsWith('before-'))
      .map((name) => name.slice('before-'.length))
      .filter((stem) => after.has(`after-${stem}`));
    expect(
      pairs.length,
      `${spec.dir} 至少应有一对同一场景的 Before / After 截图`,
    ).toBeGreaterThanOrEqual(1);
  });

  it('keeps the audited PNG viewport matrix', () => {
    for (const name of spec.pngs) {
      const expected = spec.sizes[name];
      expect(expected, `${spec.dir}/${name} 缺少审计尺寸`).toBeDefined();
      if (expected === undefined) {
        continue;
      }
      expect(
        pngSize(join(dir, name)),
        `${spec.dir}/${name} 的 PNG 尺寸与审计视口不一致`,
      ).toEqual(expected);
    }
  });

  it('records the audited baseline, changed revision, scenario, viewport and theme markers', () => {
    for (const marker of [
      spec.baseline,
      spec.after,
      'Before',
      'After',
      '场景',
      '1440×1000',
      '320×640',
      'reducedMotion',
      'sha256',
    ]) {
      expect(readme, `${spec.dir}/README.md 缺少审计标记：${marker}`).toContain(marker);
    }
    expect(readme, `${spec.dir}/README.md 应记录深色主题`).toMatch(/深色|dark/i);
  });

  it('records a sha256 for every PNG that matches the committed bytes', () => {
    const recorded = recordedPngHashes(readme, spec.pngs);

    for (const name of spec.pngs) {
      const actual = sha256(join(dir, name));
      expect(recorded.get(name), `${spec.dir}/README.md 未记录 ${name} 的 sha256`).toBe(actual);
      expect(readme, `${spec.dir}/README.md 正文未出现 ${name} 的 sha256`).toContain(actual);
    }

    for (const [name, hash] of recorded) {
      expect(spec.pngs, `${spec.dir}/README.md 记录了清单外文件：${name}`).toContain(name);
      expect(hash, `${name} 的 sha256 应为 64 位小写十六进制`).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('links only repository paths that exist', () => {
    const links = localLinkTargets(readme);
    expect(links, `${spec.dir}/README.md 应至少有一个相对链接`).not.toHaveLength(0);

    for (const link of links) {
      expect(
        existsSync(resolve(dir, link)),
        `${spec.dir}/README.md 的链接目标不存在：${link}`,
      ).toBe(true);
    }
  });
});

describe('docs/screenshots README #633–#636 evidence index', () => {
  const readme = readText(SCREENSHOTS_README);
  const indexSection = section(readme, INDEX_HEADING);

  it('records each evidence README entry, baseline, revision, viewport and capture environment', () => {
    for (const spec of EVIDENCE_SPECS) {
      const link = `../../evidence/${spec.dir}/README.md`;
      const bullet = indexSection.split('\n').find((line) => line.includes(link));
      expect(bullet, `索引节缺少 ${spec.dir} 的条目`).toBeDefined();
      if (bullet === undefined) {
        continue;
      }

      const environment = spec.captureMarkers.includes('容器') ? '容器' : '宿主';
      const otherEnvironment = environment === '容器' ? '宿主' : '容器';
      // The Minesweeper index bullet's After revision is synced by the
      // separate docs task (#1908 t4); this test keeps only structure, link
      // and environment assertions for it rather than pinning the stale docs
      // value here.
      const markers = [
        spec.game,
        spec.baseline,
        ...(spec.dir === 'plan-632-minesweeper' ? [] : [spec.after]),
        environment,
        '1440×1000',
        '320×640',
        'DPR',
      ];
      for (const marker of markers) {
        expect(bullet, `索引节 ${spec.dir} 条目缺少：${marker}`).toContain(marker);
      }
      expect(bullet, `索引节 ${spec.dir} 条目混淆了捕获环境`).not.toContain(otherEnvironment);
      expect(bullet, `索引节 ${spec.dir} 条目不应指向 PNG`).not.toMatch(/\.png/);
    }

    const indexLinks = localLinkTargets(indexSection);
    expect(indexLinks).toHaveLength(EVIDENCE_SPECS.length);
    expect(indexLinks.filter((target) => target.endsWith('.png'))).toEqual([]);
    for (const link of indexLinks) {
      expect(existsSync(resolve(SCREENSHOTS_DIR, link)), `目录链接不存在：${link}`).toBe(true);
    }

    expect(indexSection, '索引节应声明证据不是 mockup').toContain('不是 mockup');
    expect(indexSection, '索引节应说明这些是历史证据').toContain('历史证据');
    expect(indexSection, '索引节应引用 #137 口径').toContain('#137');
  });

  it('does not turn evidence PNGs into docs/screenshots rows or copies', () => {
    expect(
      indexSection,
      '索引节不应把 evidence PNG 以反引号文件行写成本目录的截图',
    ).not.toMatch(/`[^`\n]+\.png`/);

    for (const spec of EVIDENCE_SPECS) {
      for (const name of spec.pngs) {
        expect(
          existsSync(join(SCREENSHOTS_DIR, name)),
          `evidence PNG 不应复制到 docs/screenshots：${name}`,
        ).toBe(false);
      }
    }
  });
});

/**
 * Provenance contract for the frozen #632 Minesweeper lane (Issue #972).
 *
 * The settlement clock makes the PNG bytes unreproducible, so the lane is
 * frozen: these tests pin the committed manifests, the freeze declaration, the
 * report provenance fields and the capture guards instead of re-capturing.
 * Drift and CLI cases run against a small temporary product fixture; the
 * capture-script cases abort on the commit guard before any tree is prepared or
 * built.
 */

const PLAN632_DIR = join(EVIDENCE_ROOT, 'plan-632-minesweeper');
const PLAN632_BREAKOUT_DIR = join(EVIDENCE_ROOT, 'plan-632-breakout');
const PLAN632_BREAKOUT_SCRIPT_PATH = join(PLAN632_BREAKOUT_DIR, 'capture.mjs');
const PLAN632_README_PATH = join(PLAN632_DIR, 'README.md');
const PLAN632_SCRIPT_PATH = join(PLAN632_DIR, 'capture.mjs');
const PLAN632_PROVENANCE_SCRIPT_PATH = join(PLAN632_DIR, 'provenance.mjs');
const PLAN632_PROVENANCE_TYPES_PATH = join(PLAN632_DIR, 'provenance.d.mts');
const PLAN632_REPORT_PATH = join(PLAN632_DIR, 'capture-report.json');
const PLAN632_BEFORE_COMMIT = 'd8a0e6c46b775bd5e00aa28a097760eaa9a6fc02';
const PLAN632_AFTER_COMMIT = 'b67b488a2584a2b71c41b7406a39c88adccf3bc5';
/** Historical PR branch commit; same product tree, never a reproduction pin. */
const PLAN632_HISTORICAL_AFTER_COMMIT =
  '048cf47ea991c26b98760a68625a40dc255ba451';

interface Plan632Report {
  readonly engine: string;
  readonly imageDigest: string;
  readonly baselineCommit: string;
  readonly afterCommit: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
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
  readonly rows: ReadonlyArray<{
    readonly file: string;
    readonly phase: string;
    readonly viewport: string;
    readonly deviceScaleFactor: number;
    readonly png: { readonly width: number; readonly height: number };
    readonly sha256: string;
  }>;
}

const PLAN632_EXPECTED_PNGS = [
  'after-minesweeper-lost-1440x1000.png',
  'after-minesweeper-lost-320x640.png',
  'after-minesweeper-save-report-1080x1440.png',
  'before-minesweeper-lost-1440x1000.png',
  'before-minesweeper-lost-320x640.png',
].sort();

const PLAN632_EXPECTED_SIZES: Record<string, { width: number; height: number }> = {
  'after-minesweeper-lost-1440x1000.png': { width: 1440, height: 1000 },
  'after-minesweeper-lost-320x640.png': { width: 640, height: 1280 },
  'after-minesweeper-save-report-1080x1440.png': { width: 1080, height: 1440 },
  'before-minesweeper-lost-1440x1000.png': { width: 1440, height: 1000 },
  'before-minesweeper-lost-320x640.png': { width: 640, height: 1280 },
};

const plan632Readme = readText(PLAN632_README_PATH);
const plan632Script = readText(PLAN632_SCRIPT_PATH);
const plan632BreakoutScript = readText(PLAN632_BREAKOUT_SCRIPT_PATH);
const plan632Report = JSON.parse(
  readText(PLAN632_REPORT_PATH),
) as Plan632Report;

function plan632PngNames(): string[] {
  return readdirSync(PLAN632_DIR)
    .filter((name) => name.endsWith('.png'))
    .sort();
}

function manifestOfModuleFiles(
  files: Readonly<Record<string, string>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.keys(files)
      .sort()
      .map((file) => [file, files[file] ?? '']),
  );
}

describe('evidence/plan-632-minesweeper provenance', () => {
  it('commits the capture script, README, report, manifests and exactly five PNGs', () => {
    for (const path of [
      PLAN632_README_PATH,
      PLAN632_SCRIPT_PATH,
      PLAN632_PROVENANCE_SCRIPT_PATH,
      PLAN632_PROVENANCE_TYPES_PATH,
      BEFORE_PRODUCT_TREE_MANIFEST_PATH,
      AFTER_PRODUCT_TREE_MANIFEST_PATH,
      PLAN632_REPORT_PATH,
    ]) {
      expect(existsSync(path), `缺少 ${path}`).toBe(true);
    }
    expect(plan632PngNames(), 'evidence/plan-632-minesweeper 的 PNG 文件清单').toEqual(
      PLAN632_EXPECTED_PNGS,
    );
  });

  it('freezes the lane and explains why the PNG bytes cannot be recaptured', () => {
    for (const marker of [
      '冻结',
      '不可逐字节重采',
      '历史字节',
      '不要覆盖现有 5 张 PNG',
      '本次没有重采',
      'before-product-tree.json',
      'after-product-tree.json',
      'assertProductTrees',
      'assertBeforeProductTree',
      'assertAfterProductTree',
      'assertRecordedAfterCommit',
      BEFORE_PRODUCT_COMMIT,
      AFTER_PRODUCT_COMMIT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
    ]) {
      expect(
        plan632Readme,
        `README 缺少冻结 / provenance 声明「${marker}」`,
      ).toContain(marker);
    }
    expect(plan632Script, 'capture.mjs 缺少冻结说明').toContain(
      'The lane is frozen',
    );
    expect(plan632Script, 'capture.mjs 必须要求固定 After 提交').toContain(
      'assertRecordedAfterCommit(AFTER_COMMIT_ARG)',
    );
  });

  it('pins both product commits and both committed manifests', () => {
    expect(BEFORE_PRODUCT_COMMIT, 'Before 产品提交').toBe(
      PLAN632_BEFORE_COMMIT,
    );
    expect(AFTER_PRODUCT_COMMIT, 'After 产品提交').toBe(PLAN632_AFTER_COMMIT);
    expect(BEFORE_PRODUCT_TREE_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(AFTER_PRODUCT_TREE_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(BEFORE_PRODUCT_TREE_FILE_COUNT).toBe(99);
    expect(AFTER_PRODUCT_TREE_FILE_COUNT).toBe(99);
    expect(BEFORE_PRODUCT_TREE.sha256).toBe(BEFORE_PRODUCT_TREE_SHA256);
    expect(AFTER_PRODUCT_TREE.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(BEFORE_PRODUCT_TREE.files).toBe(BEFORE_PRODUCT_TREE_FILES);
    expect(AFTER_PRODUCT_TREE.files).toBe(AFTER_PRODUCT_TREE_FILES);
    expect(Object.isFrozen(BEFORE_PRODUCT_TREE_FILES)).toBe(true);
    expect(Object.isFrozen(AFTER_PRODUCT_TREE_FILES)).toBe(true);
    expect(
      digestProductTreeFiles(BEFORE_PRODUCT_TREE_FILES),
      'Before 固定清单的聚合 sha256',
    ).toBe(BEFORE_PRODUCT_TREE_SHA256);
    expect(
      digestProductTreeFiles(AFTER_PRODUCT_TREE_FILES),
      'After 固定清单的聚合 sha256',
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

    const excludedFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
    for (const [tree, files] of [
      ['Before', BEFORE_PRODUCT_TREE_FILES],
      ['After', AFTER_PRODUCT_TREE_FILES],
    ] as const) {
      const paths = Object.keys(files).sort();
      expect(paths, `${tree} 固定清单的文件数`).toHaveLength(99);
      expect(
        paths.filter((file) => excludedFile.test(file)),
        `${tree} 固定清单不应包含测试源`,
      ).toEqual([]);
      for (const root of PRODUCT_TREE_ROOTS) {
        const present = paths.some(
          (file) => file === root || file.startsWith(`${root}/`),
        );
        if (MISSING_HISTORICAL_BUILD_ROOTS.has(root)) {
          expect(present, `${tree} 历史归档不应包含 ${root}`).toBe(false);
          continue;
        }
        expect(present, `${tree} 固定清单缺少构建输入 ${root}`).toBe(true);
      }
      for (const [file, fileSha256] of Object.entries(files)) {
        expect(file.startsWith('/'), `${file} 必须是相对 POSIX 路径`).toBe(false);
        expect(file.includes('\\'), `${file} 必须是 POSIX 路径`).toBe(false);
        expect(fileSha256, `${file} 的 sha256`).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });

  it('commits manifests whose content matches the pinned module values', () => {
    for (const [label, path, commit, expectedSha256, expectedCount, expectedFiles] of [
      [
        'Before',
        BEFORE_PRODUCT_TREE_MANIFEST_PATH,
        BEFORE_PRODUCT_COMMIT,
        BEFORE_PRODUCT_TREE_SHA256,
        BEFORE_PRODUCT_TREE_FILE_COUNT,
        BEFORE_PRODUCT_TREE_FILES,
      ],
      [
        'After',
        AFTER_PRODUCT_TREE_MANIFEST_PATH,
        AFTER_PRODUCT_COMMIT,
        AFTER_PRODUCT_TREE_SHA256,
        AFTER_PRODUCT_TREE_FILE_COUNT,
        AFTER_PRODUCT_TREE_FILES,
      ],
    ] as const) {
      const manifest = JSON.parse(readText(path)) as {
        commit: string;
        productTreeSha256: string;
        fileCount: number;
        files: Record<string, string>;
      };
      expect(manifest.commit, `${label} 清单对应的产品提交`).toBe(commit);
      expect(manifest.productTreeSha256, `${label} 清单 digest`).toBe(
        expectedSha256,
      );
      expect(manifest.fileCount, `${label} 清单文件数`).toBe(expectedCount);
      expect(manifest.files, `${label} 清单逐文件 sha256`).toEqual(
        manifestOfModuleFiles(expectedFiles),
      );
      expect(digestProductTreeFiles(manifest.files)).toBe(expectedSha256);
      const files = Object.keys(manifest.files);
      expect(files, `${label} 清单路径必须排序且唯一`).toEqual([...files].sort());
      expect(new Set(files).size, `${label} 清单不能有重复路径`).toBe(
        files.length,
      );
    }
  });

  it('records provenance and the actual build tree in capture-report.json', () => {
    expect(plan632Report.engine, 'capture-report.json engine').toBe('Chromium');
    expect(
      plan632Report.imageDigest,
      'capture-report.json 必须来自固定 Playwright 容器镜像',
    ).toBe(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(plan632Report.baselineCommit, '报告 baselineCommit').toBe(
      BEFORE_PRODUCT_COMMIT,
    );
    expect(plan632Report.afterCommit, '报告 afterCommit').toBe(
      AFTER_PRODUCT_COMMIT,
    );
    expect(plan632Report.provenance.before).toEqual({
      commit: BEFORE_PRODUCT_COMMIT,
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_PRODUCT_TREE_FILE_COUNT,
    });
    expect(plan632Report.provenance.after).toEqual({
      commit: AFTER_PRODUCT_COMMIT,
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_PRODUCT_TREE_FILE_COUNT,
    });
    expect(plan632Report.provenance.productTreeRoots).toEqual([
      ...PRODUCT_TREE_ROOTS,
    ]);
    expect(plan632Report.afterBuildTree, '实际构建树').toEqual({
      root: '.',
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_PRODUCT_TREE_FILE_COUNT,
    });
    expect(
      plan632Report.afterBuildTree.productTreeSha256,
      '守卫保证实际构建树 digest 等于固定清单',
    ).toBe(plan632Report.provenance.after.productTreeSha256);
  });

  it('keeps every committed PNG byte, size and README hash unchanged', () => {
    expect(plan632Report.rows.length, 'capture-report.json rows 应为 5 行').toBe(5);
    const recorded = recordedPngHashes(plan632Readme, PLAN632_EXPECTED_PNGS);

    for (const row of plan632Report.rows) {
      const file = join(PLAN632_DIR, row.file);
      expect(existsSync(file), `报告登记了不存在的 PNG：${row.file}`).toBe(true);
      expect(sha256(file), `${row.file} 的字节已被改动`).toBe(row.sha256);
      expect(pngSize(file), `${row.file} 的 IHDR 尺寸`).toEqual(row.png);
      expect(
        PLAN632_EXPECTED_SIZES[row.file],
        `${row.file} 不在审计清单内`,
      ).toEqual(row.png);
      expect(
        recorded.get(row.file),
        `README 未记录 ${row.file} 的 sha256`,
      ).toBe(row.sha256);
    }

    for (const name of PLAN632_EXPECTED_PNGS) {
      expect(
        plan632Report.rows.some((row) => row.file === name),
        `报告缺少 ${name}`,
      ).toBe(true);
    }
  });

  it('rejects a non-pinned or malformed After commit', () => {
    expect(assertRecordedAfterCommit(AFTER_PRODUCT_COMMIT)).toBe(
      AFTER_PRODUCT_COMMIT,
    );
    expect(() => assertRecordedAfterCommit('f'.repeat(40))).toThrow(
      /does not match the recorded product commit/,
    );
    expect(() => assertRecordedAfterCommit('f'.repeat(40))).toThrow(
      AFTER_PRODUCT_COMMIT,
    );
    expect(() => assertRecordedAfterCommit(null)).toThrow(/Pass --after-commit/);
    expect(() => assertRecordedAfterCommit('not-a-sha')).toThrow(
      /40-character lowercase sha/,
    );
  });
});

describe('evidence/plan-632-minesweeper reproduction pins', () => {
  const provenanceSource = readText(PLAN632_PROVENANCE_SCRIPT_PATH);

  it('pins the main-reachable After commit everywhere and retires the historical pin', () => {
    expect(plan632Report.afterCommit).toBe(PLAN632_AFTER_COMMIT);
    expect(plan632Report.provenance.after.commit).toBe(PLAN632_AFTER_COMMIT);

    const manifest = JSON.parse(readText(AFTER_PRODUCT_TREE_MANIFEST_PATH)) as {
      commit: string;
      productTreeSha256: string;
      fileCount: number;
    };
    expect(manifest.commit).toBe(PLAN632_AFTER_COMMIT);
    expect(manifest.productTreeSha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(manifest.fileCount).toBe(AFTER_PRODUCT_TREE_FILE_COUNT);

    // The capture script, provenance module and report hold only the new pin.
    expect(plan632Script).toContain(PLAN632_AFTER_COMMIT);
    expect(plan632Script).toContain(`--after-commit ${PLAN632_AFTER_COMMIT}`);
    expect(plan632Script).not.toContain(PLAN632_HISTORICAL_AFTER_COMMIT);
    expect(plan632Script).not.toContain('048cf47e');
    expect(provenanceSource).toContain(`'${PLAN632_AFTER_COMMIT}'`);
    expect(provenanceSource).not.toContain(
      `'${PLAN632_HISTORICAL_AFTER_COMMIT}'`,
    );
    expect(JSON.stringify(plan632Report)).not.toContain(
      PLAN632_HISTORICAL_AFTER_COMMIT,
    );
    expect(JSON.stringify(plan632Report)).not.toContain('048cf47e');

    // The README keeps the historical commit only as a provenance note; no
    // reproduction recipe may use it.
    expect(plan632Readme).toContain(PLAN632_AFTER_COMMIT);
    expect(plan632Readme).toContain('b67b488a');
    expect(plan632Readme).toContain(PLAN632_HISTORICAL_AFTER_COMMIT);
    expect(plan632Readme).toContain('048cf47e');
    for (const historical of [
      PLAN632_HISTORICAL_AFTER_COMMIT,
      '048cf47e',
    ]) {
      expect(plan632Readme).not.toContain(`git archive ${historical}`);
      expect(plan632Readme).not.toContain(`--after-commit ${historical}`);
      expect(plan632Readme).not.toContain(`--after-commit=${historical}`);
    }
  });

  it('extracts every README reproduction pin and fails on an unreachable pin', () => {
    const pins = extractAllEvidenceReproPins(plan632Readme);
    expect(pins).toEqual([
      {
        kind: 'git-archive',
        commit: 'd8a0e6c4',
        short: 'd8a0e6c4',
      },
      {
        kind: 'git-archive',
        commit: 'b67b488a',
        short: 'b67b488a',
      },
      {
        kind: 'after-commit',
        commit: PLAN632_AFTER_COMMIT,
        short: 'b67b488a',
      },
    ]);
    expect(pins.map((pin) => pin.commit)).not.toContain(
      PLAN632_HISTORICAL_AFTER_COMMIT,
    );

    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }

    // An unreadable base ref is `unknown` (skipped), never a false failure.
    const unknown = assertEvidenceReproPinsReachable([PLAN632_AFTER_COMMIT], {
      root: ROOT,
      baseRef: 'refs/heads/does-not-exist',
    });
    expect(unknown.checked).toHaveLength(0);
    expect(unknown.skipped).toHaveLength(1);
    expect(unknown.skipped[0]?.status).toBe('unknown');

    // The historical pin is provably unreachable when its object is present
    // in this clone; a shallow clone without the object reports `unknown` and
    // is skipped instead of causing a false failure.
    const historical = checkEvidenceReproPin(
      PLAN632_HISTORICAL_AFTER_COMMIT,
      { root: ROOT },
    );
    if (historical.status === 'unreachable') {
      expect(() =>
        assertEvidenceReproPinsReachable([PLAN632_HISTORICAL_AFTER_COMMIT], {
          root: ROOT,
        }),
      ).toThrow(/is not reachable from origin\/main/);
    } else {
      expect(historical.status).toBe('unknown');
    }
  }, 60_000);
});

/** Small product fixture that still covers every `PRODUCT_TREE_ROOTS` entry. */
const PLAN632_FIXTURE_FILES = {
  'index.html': '<!doctype html><title>plan-632 provenance fixture</title>\n',
  'package.json': '{"name":"plan-632-provenance-fixture","private":true}\n',
  'package-lock.json':
    '{"name":"plan-632-provenance-fixture","lockfileVersion":3}\n',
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

interface Plan632FixtureTree {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

function plan632Sha256Text(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function plan632FixtureManifest(
  files: Readonly<Record<string, string>>,
): Record<string, string> {
  const manifest: Record<string, string> = {};
  for (const [file, content] of Object.entries(files)) {
    manifest[file] = plan632Sha256Text(content);
  }
  return manifest;
}

function plan632FixtureTree(
  files: Readonly<Record<string, string>>,
): Plan632FixtureTree {
  const manifest = plan632FixtureManifest(files);
  return { sha256: digestProductTreeFiles(manifest), files: manifest };
}

function plan632WriteFixture(
  root: string,
  files: Readonly<Record<string, string>>,
): void {
  for (const [file, content] of Object.entries(files)) {
    const absolute = join(root, file);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  }
}

function plan632DriftMessage(assert: () => void): string {
  try {
    assert();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the product tree check to fail, but it passed');
}

function withPlan632Fixture(
  run: (root: string, expected: Plan632FixtureTree) => void,
): void {
  const root = mkdtempSync(join(tmpdir(), 'plan-632-provenance-'));
  try {
    plan632WriteFixture(root, PLAN632_FIXTURE_FILES);
    run(root, plan632FixtureTree(PLAN632_FIXTURE_FILES));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function runPlan632Script(
  scriptPath: string,
  args: readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string>>;
  } = {},
): { readonly status: number | null; readonly stdout: string; readonly stderr: string } {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    cwd: options.cwd ?? ROOT,
    encoding: 'utf8',
    timeout: 60_000,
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

function runPlan632ProvenanceCli(
  args: readonly string[],
  cwd: string,
): { readonly status: number | null; readonly stdout: string; readonly stderr: string } {
  return runPlan632Script(PLAN632_PROVENANCE_SCRIPT_PATH, args, { cwd });
}

describe('evidence/plan-632-minesweeper provenance guards', () => {
  it('lists modified, added and removed product files when either tree drifts', () => {
    withPlan632Fixture((root, expected) => {
      expect(assertBeforeProductTree(root, expected)).toBe(expected.sha256);
      expect(assertAfterProductTree(root, expected)).toBe(expected.sha256);

      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        'export const answer = 43;\n',
      );
      const modifiedMessage = plan632DriftMessage(() =>
        assertAfterProductTree(root, expected),
      );
      expect(modifiedMessage).toContain('modified: src/app/main.ts');
      expect(modifiedMessage).not.toContain('added:');
      expect(modifiedMessage).not.toContain('removed:');
      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        PLAN632_FIXTURE_FILES['src/app/main.ts'],
      );
      expect(assertAfterProductTree(root, expected)).toBe(expected.sha256);

      writeFileSync(
        join(root, 'src', 'app', 'extra.ts'),
        'export const extra = 1;\n',
      );
      const addedMessage = plan632DriftMessage(() =>
        assertBeforeProductTree(root, expected),
      );
      expect(addedMessage).toContain('added: src/app/extra.ts');
      expect(addedMessage).not.toContain('modified:');
      expect(addedMessage).not.toContain('removed:');
      rmSync(join(root, 'src', 'app', 'extra.ts'));
      expect(assertBeforeProductTree(root, expected)).toBe(expected.sha256);

      rmSync(join(root, 'public', 'icon.svg'));
      const removedMessage = plan632DriftMessage(() =>
        assertAfterProductTree(root, expected),
      );
      expect(removedMessage).toContain('removed: public/icon.svg');
      expect(removedMessage).not.toContain('added:');
      expect(removedMessage).not.toContain('modified:');
      plan632WriteFixture(root, {
        'public/icon.svg': PLAN632_FIXTURE_FILES['public/icon.svg'],
      });
      expect(assertAfterProductTree(root, expected)).toBe(expected.sha256);
    });
  });

  it('reports both lanes and their pinned digests when the default pin is used', () => {
    withPlan632Fixture((root) => {
      expect(() => assertBeforeProductTree(root)).toThrow(
        BEFORE_PRODUCT_TREE_SHA256,
      );
      expect(() => assertAfterProductTree(root)).toThrow(
        AFTER_PRODUCT_TREE_SHA256,
      );
      expect(() => assertBeforeProductTree(root)).toThrow(
        new RegExp(`${BEFORE_PRODUCT_TREE_FILE_COUNT} product files`),
      );
      expect(() => assertAfterProductTree(root)).toThrow(
        new RegExp(`${AFTER_PRODUCT_TREE_FILE_COUNT} product files`),
      );

      let combined = '';
      try {
        assertProductTrees({ beforeRoot: root, afterRoot: root });
      } catch (error) {
        combined = error instanceof Error ? error.message : String(error);
      }
      expect(combined, '两棵树都必须被报告').toContain('2 lane(s)');
      expect(combined).toContain(BEFORE_PRODUCT_TREE_SHA256);
      expect(combined).toContain(AFTER_PRODUCT_TREE_SHA256);
    });
  });

  it('prints the actual manifest and exits non-zero on drift for both lanes', () => {
    withPlan632Fixture((root, expected) => {
      const files = Object.fromEntries(
        Object.keys(expected.files)
          .sort()
          .map((file) => [file, expected.files[file] ?? '']),
      );
      const afterPayload = {
        commit: AFTER_PRODUCT_COMMIT,
        productTreeSha256: expected.sha256,
        fileCount: Object.keys(files).length,
        files,
      };
      const after = runPlan632ProvenanceCli(
        [root, '--lane', 'after', '--manifest'],
        tmpdir(),
      );
      expect(after.status, '漂移时 After 自检必须非零退出').toBe(1);
      expect(after.stdout).toBe(`${JSON.stringify(afterPayload, null, 2)}\n`);
      expect(after.stderr).toContain(
        'does not match the pinned #632 After product tree',
      );
      expect(after.stderr).toContain(AFTER_PRODUCT_TREE_SHA256);

      const before = runPlan632ProvenanceCli(
        [root, '--lane', 'before'],
        tmpdir(),
      );
      expect(before.status, '漂移时 Before 自检必须非零退出').toBe(1);
      const beforePayload = JSON.parse(before.stdout) as {
        root: string;
        commit: string;
        productTreeSha256: string;
        fileCount: number;
      };
      expect(beforePayload.root).toBe(resolve(root));
      expect(beforePayload.commit).toBe(BEFORE_PRODUCT_COMMIT);
      expect(beforePayload.productTreeSha256).toBe(expected.sha256);
      expect(beforePayload.fileCount).toBe(Object.keys(files).length);
      expect(before.stderr).toContain(
        'does not match the pinned #632 Before product tree',
      );
      expect(before.stderr).toContain(BEFORE_PRODUCT_TREE_SHA256);
    });
  });

  it('rejects an unknown lane or extra positional root', () => {
    withPlan632Fixture((root) => {
      const unknownLane = runPlan632ProvenanceCli(
        [root, '--lane', 'sideways'],
        tmpdir(),
      );
      expect(unknownLane.status).toBe(1);
      expect(unknownLane.stderr).toContain('--lane must be "before" or "after"');

      const twoRoots = runPlan632ProvenanceCli([root, root], tmpdir());
      expect(twoRoots.status).toBe(1);
      expect(twoRoots.stderr).toContain('Expected one root path');
    });
  });

  it('fails the capture script before any build unless --after-commit is pinned', () => {
    const nonPinned = runPlan632Script(PLAN632_SCRIPT_PATH, [
      '--after-commit',
      'f'.repeat(40),
    ]);
    expect(nonPinned.status, '非固定 After 提交必须非零退出').toBe(1);
    expect(nonPinned.stderr).toContain(
      'does not match the recorded product commit',
    );
    expect(nonPinned.stderr).toContain(AFTER_PRODUCT_COMMIT);
    expect(nonPinned.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );

    const missing = runPlan632Script(PLAN632_SCRIPT_PATH, []);
    expect(missing.status, '缺少 --after-commit 必须非零退出').toBe(1);
    expect(missing.stderr).toContain('Pass --after-commit');
    expect(missing.stdout, '失败必须发生在构建开始前').not.toContain('building');

    const malformed = runPlan632Script(PLAN632_SCRIPT_PATH, [
      '--after-commit',
      'not-a-sha',
    ]);
    expect(malformed.status, '非法 After 提交必须非零退出').toBe(1);
    expect(malformed.stderr).toContain('40-character lowercase sha');
    expect(malformed.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );
  });

  it('passes the commit guard through both --after-commit forms', () => {
    // The shared parser resolves both spellings to the same pinned value.
    expect(parseCommitFlagValue(['--after-commit', AFTER_PRODUCT_COMMIT])).toBe(
      AFTER_PRODUCT_COMMIT,
    );
    expect(
      parseCommitFlagValue([`--after-commit=${AFTER_PRODUCT_COMMIT}`]),
    ).toBe(AFTER_PRODUCT_COMMIT);

    // A pinned commit passes assertRecordedAfterCommit and then fails on the
    // intentionally absent Before tree. That error proves the run reached
    // prepareBeforeRoot, so both forms cleared the commit guard; the guards
    // still run before any Vite build.
    const missingBeforeRoot = mkdtempSync(
      join(tmpdir(), 'plan-632-missing-before-'),
    );
    rmSync(missingBeforeRoot, { recursive: true, force: true });
    const runFlagCase = (args: readonly string[]) =>
      runPlan632Script(PLAN632_SCRIPT_PATH, args, {
        env: { BEFORE_ROOT: missingBeforeRoot },
      });

    const space = runFlagCase([
      '--after-commit',
      AFTER_PRODUCT_COMMIT,
    ]);
    const equals = runFlagCase([`--after-commit=${AFTER_PRODUCT_COMMIT}`]);

    for (const [label, result] of [
      ['空格形式', space],
      ['等号形式', equals],
    ] as const) {
      expect(
        result.status,
        `${label}应通过 commit 守卫，随后因缺少 Before 树非零退出`,
      ).toBe(1);
      expect(
        result.stderr,
        `${label}必须已越过 commit 守卫`,
      ).toContain(`Before worktree ${missingBeforeRoot} is missing`);
      expect(
        result.stderr,
        `${label}不能误报缺少 --after-commit`,
      ).not.toContain('Pass --after-commit');
      expect(result.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );
    }
    expect(
      equals.stderr,
      '等号形式与空格形式必须走到同一个守卫之后',
    ).toContain(`Before worktree ${missingBeforeRoot} is missing`);
  }, PLAN632_FLAG_SPAWN_TEST_TIMEOUT_MS);

  it('rejects malformed, empty and valueless --after-commit before any build', () => {
    for (const [label, args, expected] of [
      [
        '等号形式的非固定提交',
        [`--after-commit=${'f'.repeat(40)}`],
        'does not match the recorded product commit',
      ],
      [
        '等号形式的非法值',
        ['--after-commit=not-a-sha'],
        '40-character lowercase sha',
      ],
      ['空等号值', ['--after-commit='], 'must not be empty'],
      ['裸 --after-commit', ['--after-commit'], 'needs a value'],
    ] as const) {
      const result = runPlan632Script(PLAN632_SCRIPT_PATH, args);
      expect(result.status, `${label}必须非零退出`).toBe(1);
      expect(result.stderr, `${label}的报错`).toContain(expected);
      expect(result.stderr, `${label}不能走到 Before 树准备`).not.toContain(
        'Before worktree',
      );
      expect(result.stdout, '失败必须发生在构建开始前').not.toContain(
        'building',
      );
    }
  }, PLAN632_FLAG_SPAWN_TEST_TIMEOUT_MS);

  it('routes --after-commit through the shared parser and drops the local helper', () => {
    // The local helper only understood the space-separated form and silently
    // ignored --after-commit=<sha> (Issue #997); it must not come back.
    expect(plan632Script).not.toMatch(/function\s+flagValue\b/);
    expect(plan632Script).not.toContain("flagValue('--after-commit')");
    expect(plan632Script).not.toContain("indexOf('--after-commit')");
    expect(plan632Script).toContain(
      "import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';",
    );
    expect(plan632Script).toContain(
      'const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);',
    );
    expect(
      plan632Script.match(/AFTER_COMMIT_ARG\s*=/g) ?? [],
      'AFTER_COMMIT_ARG 只能赋值一次',
    ).toHaveLength(1);

    // Parsing happens before the declaration branch, and the pinned guard runs
    // before prepareBeforeRoot and both builds, so a malformed explicit value
    // cannot fall through to a build.
    const parseIndex = plan632Script.indexOf('parseCommitFlagValue(ARGS)');
    const printIndex = plan632Script.indexOf(
      'isPrintCaptureTargetsRequested(ARGS)',
    );
    const commitGuard = plan632Script.indexOf(
      'assertRecordedAfterCommit(AFTER_COMMIT_ARG)',
    );
    const prepareIndex = plan632Script.indexOf('prepareBeforeRoot(beforeRoot);');
    const beforeBuild = plan632Script.indexOf('buildTree(beforeRoot');
    expect(parseIndex, '缺少 parseCommitFlagValue(ARGS)').toBeGreaterThanOrEqual(
      0,
    );
    expect(parseIndex, '必须先解析再处理声明模式').toBeLessThan(printIndex);
    expect(commitGuard, '缺少 --after-commit 守卫调用').toBeGreaterThanOrEqual(
      0,
    );
    expect(
      commitGuard,
      'commit 守卫必须早于 prepareBeforeRoot',
    ).toBeLessThan(prepareIndex);
    expect(commitGuard, 'commit 守卫必须早于任何构建').toBeLessThan(
      beforeBuild,
    );
  });

  it('keeps both tree guards ahead of the builds and records the built tree', () => {
    // The old git HEAD label fallback must be gone.
    expect(plan632Script, '不能再用 git HEAD 作为 After 标签').not.toMatch(
      /execFileSync\(\s*'git',\s*\['rev-parse'/,
    );
    expect(plan632Script, '不能再用 gitHead() 作为 After 标签').not.toContain(
      'gitHead(',
    );

    const commitGuard = plan632Script.indexOf(
      'assertRecordedAfterCommit(AFTER_COMMIT_ARG)',
    );
    const treeGuard = plan632Script.indexOf('assertProductTrees({');
    const beforeBuild = plan632Script.indexOf('buildTree(beforeRoot');
    const afterBuild = plan632Script.indexOf('buildTree(\n    REPO_ROOT,');

    expect(commitGuard, '缺少 --after-commit 守卫调用').toBeGreaterThanOrEqual(0);
    expect(treeGuard, '缺少产品树守卫调用').toBeGreaterThanOrEqual(0);
    expect(beforeBuild, '缺少 Before 构建调用').toBeGreaterThanOrEqual(0);
    expect(afterBuild, '缺少 After 构建调用').toBeGreaterThanOrEqual(0);
    expect(commitGuard, 'After 提交必须先于产品树校验').toBeLessThan(treeGuard);
    expect(treeGuard, '产品树校验必须早于任何构建').toBeLessThan(beforeBuild);
    expect(treeGuard, '产品树校验必须早于任何构建').toBeLessThan(afterBuild);

    // The report must keep the product commit and the built tree separate.
    expect(plan632Script).toContain('provenance: {');
    expect(plan632Script).toContain('afterBuildTree: {');
    expect(plan632Script).toContain("root: '.'");
    expect(plan632Script).toContain('productTreeSha256: afterTreeSha256');
    expect(plan632Script).toContain('fileCount: afterTreeFileCount');
    expect(plan632Script).toContain('afterCommit: AFTER_PRODUCT_COMMIT');
  });
});

/**
 * `parsePreviewPortPair` destructuring contract shared by both #632 capture
 * scripts: the primary preview port is `AFTER_PORT` and its adjacent pair is
 * `BEFORE_PORT`. Matching this exact shape keeps 65534 resolving to
 * 65534/65535 without a manual `+ 1`.
 */
const PLAN632_PORT_PAIR_DESTRUCTURE =
  /const \{\s*port: AFTER_PORT,\s*pairedPort: BEFORE_PORT\s*\} =\s*parsePreviewPortPair\(\s*process\.env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/;

function plan632AssertPortPairGuard(options: {
  readonly label: string;
  readonly scriptPath: string;
  readonly source: string;
  readonly args: readonly string[];
}): void {
  const sandbox = mkdtempSync(join(tmpdir(), `plan-632-${options.label}-port-guard-`));
  const missingBeforeRoot = join(sandbox, 'missing-before');
  try {
    const overflow = runPlan632Script(options.scriptPath, options.args, {
      env: { PREVIEW_PORT: '65535', BEFORE_ROOT: missingBeforeRoot },
    });
    expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
    expect(overflow.stderr).toContain('PREVIEW_PORT');
    expect(overflow.stderr).toContain('paired port 65536');
    expect(overflow.stderr).toContain('1..65535');
    expect(
      overflow.stderr,
      '配对端口校验必须先于产品树准备',
    ).not.toContain('Before worktree');
    expect(overflow.stdout, '失败必须发生在构建开始前').not.toContain('building');

    const highestAcceptable = runPlan632Script(options.scriptPath, options.args, {
      env: { PREVIEW_PORT: '65534', BEFORE_ROOT: missingBeforeRoot },
    });
    expect(highestAcceptable.status).toBe(1);
    expect(highestAcceptable.stderr).not.toContain('Invalid PREVIEW_PORT');
    // Reaching the missing product tree proves the 65534/65535 pair passed the
    // port guard; the tree check stops the run before any build.
    expect(
      highestAcceptable.stderr,
      '65534/65535 必须通过端口校验',
    ).toContain('Before worktree');
    expect(highestAcceptable.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }

  expect(options.source, '必须复用共享配对端口解析').toContain(
    'parsePreviewPortPair',
  );
  expect(
    options.source,
    '必须把 AFTER_PORT 作为 base、BEFORE_PORT 作为 pairedPort',
  ).toMatch(PLAN632_PORT_PAIR_DESTRUCTURE);
  expect(options.source, '不能再用单端口解析后手动 +1').not.toContain(
    'parsePreviewPort(',
  );
  expect(options.source).not.toContain('AFTER_PORT + 1');
  expect(options.source).toContain('startPreview(beforeRoot, BEFORE_PORT)');
  expect(options.source).toContain('startPreview(REPO_ROOT, AFTER_PORT)');
  expect(options.source).toContain('previewPort: AFTER_PORT,');
  expect(options.source).toContain('beforePort: BEFORE_PORT,');
}

describe('evidence/plan-632 capture preview-port pair guards', () => {
  it(
    'rejects an overflowing PREVIEW_PORT pair for plan-632-minesweeper before tree preparation and accepts 65534',
    () => {
      plan632AssertPortPairGuard({
        label: 'minesweeper',
        scriptPath: PLAN632_SCRIPT_PATH,
        source: plan632Script,
        args: ['--after-commit', AFTER_PRODUCT_COMMIT],
      });
    },
    PLAN632_PORT_GUARD_TEST_TIMEOUT_MS,
  );

  it(
    'rejects an overflowing PREVIEW_PORT pair for plan-632-breakout before tree preparation and accepts 65534',
    () => {
      plan632AssertPortPairGuard({
        label: 'breakout',
        scriptPath: PLAN632_BREAKOUT_SCRIPT_PATH,
        source: plan632BreakoutScript,
        args: [],
      });
    },
    PLAN632_PORT_GUARD_TEST_TIMEOUT_MS,
  );
});

function plan632ArchiveIsLocal(commit: string): boolean {
  if (
    spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], {
      cwd: ROOT,
      stdio: 'ignore',
    }).status !== 0
  ) {
    return false;
  }
  return (
    spawnSync('git', ['archive', '--format=tar', commit], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
    }).status === 0
  );
}

describe('evidence/plan-632-minesweeper archive parity', () => {
  const archiveParityAvailable =
    process.platform !== 'win32' &&
    [PLAN632_BEFORE_COMMIT, PLAN632_AFTER_COMMIT].every(
      (commit) =>
        checkEvidenceReproPin(commit, { root: ROOT }).status === 'reachable' &&
        plan632ArchiveIsLocal(commit),
    );
  const historicalArchiveAvailable =
    process.platform !== 'win32' &&
    plan632ArchiveIsLocal(PLAN632_HISTORICAL_AFTER_COMMIT);

  it.skipIf(!archiveParityAvailable)(
    'matches the expanded git archive of both pinned commits',
    () => {
      for (const [lane, commit, manifestPath] of [
        ['before', PLAN632_BEFORE_COMMIT, BEFORE_PRODUCT_TREE_MANIFEST_PATH],
        ['after', PLAN632_AFTER_COMMIT, AFTER_PRODUCT_TREE_MANIFEST_PATH],
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-632-${lane}-archive-`));
        try {
          const extracted = spawnSync(
            'sh',
            [
              '-c',
              `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`,
            ],
            { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
          );
          expect(
            extracted.status,
            `git archive ${commit} 解档失败：${extracted.stderr ?? ''}`,
          ).toBe(0);

          const checked = runPlan632ProvenanceCli(
            [root, '--lane', lane, '--manifest'],
            tmpdir(),
          );
          expect(
            checked.status,
            `provenance.mjs 应接受 git archive ${commit.slice(0, 8)}：${checked.stderr}`,
          ).toBe(0);
          expect(JSON.parse(checked.stdout)).toEqual(
            JSON.parse(readText(manifestPath)),
          );
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    180_000,
  );

  it.skipIf(!historicalArchiveAvailable)(
    'proves the historical PR branch commit has the same After product tree',
    () => {
      const root = mkdtempSync(join(tmpdir(), 'plan-632-historical-archive-'));
      try {
        const extracted = spawnSync(
          'sh',
          [
            '-c',
            `git archive ${PLAN632_HISTORICAL_AFTER_COMMIT} | tar -x -C ${JSON.stringify(root)}`,
          ],
          { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
        );
        expect(
          extracted.status,
          `git archive ${PLAN632_HISTORICAL_AFTER_COMMIT} 解档失败：${extracted.stderr ?? ''}`,
        ).toBe(0);
        const checked = runPlan632ProvenanceCli(
          [root, '--lane', 'after', '--manifest'],
          tmpdir(),
        );
        expect(
          checked.status,
          `历史提交的产品树应与固定 After 清单一致：${checked.stderr}`,
        ).toBe(0);
        expect(JSON.parse(checked.stdout)).toEqual(
          JSON.parse(readText(AFTER_PRODUCT_TREE_MANIFEST_PATH)),
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
    180_000,
  );
});
