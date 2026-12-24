import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the Zhen Sha keyboard hints / CONTROLS Before / After
 * evidence (Issue #1688 t1 / PR #1734 review fixes).
 *
 * The six PNGs are produced by `evidence/plan-1688/fix-0/capture.mjs` inside
 * the fixed Playwright container from two git-archive product trees: Before is
 * the task starting commit 9cd2abae and After is main-reachable baseline
 * 3a3f4e71 plus the committed after-product.patch, which reconstructs the
 * historical final implementation commit bb1839f2 whose product source is
 * byte-identical to the historical PR head. This suite
 * never runs the capture; it re-reads the committed bytes and fails when the
 * file list, PNG dimensions / sha256 values, commit identifiers, provenance,
 * README recipe or the asserted shared keycap copy drifts.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1688/fix-0';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;

/**
 * Explicit Vitest budgets for the git-backed guards so a loaded host does not
 * trip Vitest's 5000ms default: the README pin guard spawns several git
 * commands, and the archive rebuild runs two children that each allow 120s.
 */
const PROVENANCE_PIN_TEST_TIMEOUT_MS = 30_000;
const ARCHIVE_REBUILD_TEST_TIMEOUT_MS = 180_000;

const BEFORE_COMMIT = '9cd2abae4877eaff0b2b40a1585fc665993e63fc';
const BEFORE_SHORT = '9cd2abae';
const AFTER_COMMIT = '3a3f4e7176f06a837404ced44a5667964bab6ec3';
const AFTER_SHORT = '3a3f4e71';
const HISTORICAL_AFTER_COMMIT = 'bb1839f2c457525c5f77b7fad7aae7620ec35d11';
const HISTORICAL_AFTER_SHORT = 'bb1839f2';
const AFTER_PATCH = 'evidence/plan-1688/fix-0/after-product.patch';
const AFTER_PATCH_SHA256 =
  '9d3384ef76306f909a566771cceddecaa5d8d68e5cf777ac2a87ed0187e9934d';
const AFTER_PRODUCT_TREE_SHA256 =
  '4b86c5827cea236807811b40c007e35011fc6b5755bbac3c03883c427fcbbfd0';
const AFTER_FILE_COUNT = 171;
const BEFORE_HASHES = {
  view: 'd3a26a9ad344a465b03f53c13864abf5f81374f3a59b0318aeee760df9f2768e',
  css: 'b6bb0c2e38d01eaa742f7fc5177d4878e93aca8dadc0bb8cf38f4e14a24a3cc7',
  appCss: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
} as const;
const AFTER_HASHES = {
  view: '2f398a3719873bd734aecf3c821e9a2d947db24feaf87df544eadfaa64e3918e',
  css: '26c69028e6d5c2b2cecfe4879e6d5fde01c98052dd154f3d53e940c9fda75372',
  appCss: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
  keyboard: 'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a',
} as const;
const PNG_SIGNATURE = '89504e470d0a1a0a';

type Phase = 'before' | 'after';
type ViewportName = 'desktop-1440x1000' | 'mobile-375x667' | 'mobile-320x640';

interface Viewport {
  readonly kind: string;
  readonly name: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
}

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

interface HintState {
  readonly label: string;
  readonly text: string;
}

interface ControlState {
  readonly label: string;
  readonly description: string;
  readonly keycaps: readonly string[];
}

interface StateProbe {
  readonly status: string;
  readonly hints: readonly HintState[];
  readonly hintsText: string;
  readonly controls: readonly ControlState[];
  readonly controlsText: string;
  readonly controlsHeading: string;
  readonly controlsStyle: {
    readonly lineHeight: string;
    readonly overflowWrap: string;
  } | null;
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
}

interface CaptureRecord {
  readonly name: string;
  readonly phase: Phase;
  readonly viewport: ViewportName;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly state: StateProbe;
  readonly assertions: {
    readonly statusPlaying: boolean;
    readonly noHorizontalOverflow: boolean;
    readonly hintsCount: number;
    readonly controlsCount: number;
    readonly keyboardHelp: boolean;
    readonly noDuplicatedActionPrefix: boolean;
    readonly pageErrors: number;
  };
}

interface CaptureReport {
  readonly title: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterPatch: string;
  readonly afterShort: string;
  readonly captureCommand: string;
  readonly engine: string;
  readonly browserVersion: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly tutorialStorage: { readonly key: string; readonly value: string };
  readonly page: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly hashes: Readonly<Record<string, string>>;
    };
    readonly after: {
      readonly commit: string;
      readonly hashes: Readonly<Record<string, string>>;
    };
  };
  readonly viewports: readonly Viewport[];
  readonly records: readonly CaptureRecord[];
}

const VIEWPORTS: readonly Viewport[] = [
  {
    kind: 'desktop',
    name: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    dpr: 1,
  },
  {
    kind: 'touch-mobile',
    name: 'mobile-375x667',
    width: 375,
    height: 667,
    dpr: 2.625,
  },
  {
    kind: 'touch-mobile',
    name: 'mobile-320x640',
    width: 320,
    height: 640,
    dpr: 2.625,
  },
];

const SHOTS: readonly Shot[] = [
  {
    file: 'before-zhen-sha-keyboard-help-desktop-1440x1000.png',
    phase: 'before',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1159,
    bytes: 588800,
    sha256: '0dfebf094789836ce78d06313deeaed32683b8f69eecdc75e750ddf01d0cfdcd',
  },
  {
    file: 'before-zhen-sha-keyboard-help-mobile-375x667.png',
    phase: 'before',
    viewport: 'mobile-375x667',
    width: 984,
    height: 4562,
    bytes: 1451631,
    sha256: '42313b8b07f91439d3e263a9d524d82f46cea86f00a87b96ee13473c0733cf0f',
  },
  {
    file: 'before-zhen-sha-keyboard-help-mobile-320x640.png',
    phase: 'before',
    viewport: 'mobile-320x640',
    width: 840,
    height: 4421,
    bytes: 1118235,
    sha256: 'e1600c9e472d48486710c0cfaf226a4bfe74f0155739e17f6d55774bb88a8d37',
  },
  {
    file: 'after-zhen-sha-keyboard-help-desktop-1440x1000.png',
    phase: 'after',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1175,
    bytes: 609631,
    sha256: '4508a27e4869f78fa0e46be91faa72bb74dfb36108c8d018fb2f92478762ed74',
  },
  {
    file: 'after-zhen-sha-keyboard-help-mobile-375x667.png',
    phase: 'after',
    viewport: 'mobile-375x667',
    width: 984,
    height: 4935,
    bytes: 1544507,
    sha256: 'dce8e184b74b6cff82a421a5aa17bd0dcf4f3ae85e3bb18c8a5e4cca29856b0c',
  },
  {
    file: 'after-zhen-sha-keyboard-help-mobile-320x640.png',
    phase: 'after',
    viewport: 'mobile-320x640',
    width: 840,
    height: 4841,
    bytes: 1213966,
    sha256: 'eb72a926c0923403ad3c2d9b0a022f51562441099ac19a6e2fc6691ed1ad783f',
  },
];

const EXPECTED_FILES = [
  'README.md',
  'after-product.patch',
  'capture-report.json',
  'capture.mjs',
  ...SHOTS.map((shot) => shot.file),
].sort();

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const beforeRows = report.records.filter((row) => row.phase === 'before');
const afterRows = report.records.filter((row) => row.phase === 'after');

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function viewportFor(name: ViewportName): Viewport {
  const viewport = VIEWPORTS.find((candidate) => candidate.name === name);
  if (viewport === undefined) {
    throw new Error(`missing viewport: ${name}`);
  }
  return viewport;
}

function rowFor(phase: Phase, viewport: ViewportName): CaptureRecord {
  const row = report.records.find(
    (candidate) =>
      candidate.phase === phase && candidate.viewport === viewport,
  );
  if (row === undefined) {
    throw new Error(`missing capture row: ${phase} ${viewport}`);
  }
  return row;
}

describe('evidence/plan-1688/fix-0 evidence guard', () => {
  it('commits the capture script, report, README and exactly six PNGs', () => {
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `missing ${file}`).toBe(
        true,
      );
    }
    expect(
      readdirSync(EVIDENCE_DIR).sort(),
      'evidence directory file list',
    ).toEqual(EXPECTED_FILES);
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      'no temporary capture leftovers',
    ).toEqual([]);
  });

  it('pins the 9cd2abae Before baseline and the final After implementation commit', () => {
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.afterPatch).toBe(AFTER_PATCH);
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.engine).toBe('chromium');
    expect(report.browserVersion).toBe('156.0.8078.80');
    expect(report.theme).toBe('dark');
    expect(report.reducedMotion).toBe('reduce');
    expect(report.locale).toBe('zh-CN');
    expect(report.timezone).toBe('UTC');
    expect(report.tutorialStorage).toEqual({
      key: 'playground:v1:zhen-sha.tutorial',
      value: 'done',
    });
    expect(report.page).toBe('#/games/zhen-sha?debug=1');
    expect(report.provenance).toEqual({
      before: { commit: BEFORE_COMMIT, hashes: BEFORE_HASHES },
      after: { commit: AFTER_COMMIT, hashes: AFTER_HASHES },
    });

    for (const expected of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      CAPTURE_COMMAND,
      '.plan/plan-1688-fix-0-before',
      '.plan/plan-1688-fix-0-after',
      '空格 / Enter',
      ...SHOTS.map((shot) => shot.file),
    ]) {
      expect(readme, `README documents ${expected}`).toContain(expected);
    }
    expect(readme).not.toContain('28c4f2d5');
    expect(readme).not.toContain('a4ac48cc');
    expect(readme).not.toContain('mobile-pixel7');

    for (const row of [
      `| \`src/games/zhen-sha/zhen-sha-view.ts\` | \`${BEFORE_HASHES.view}\` | \`${AFTER_HASHES.view}\` |`,
      `| \`src/games/zhen-sha/zhen-sha.css\` | \`${BEFORE_HASHES.css}\` | \`${AFTER_HASHES.css}\` |`,
      `| \`src/styles/app.css\` | \`${BEFORE_HASHES.appCss}\` | \`${AFTER_HASHES.appCss}\` |`,
      `| \`src/share/keyboard-controls.ts\` | —（\`${BEFORE_SHORT}\` 尚无该模块） | \`${AFTER_HASHES.keyboard}\` |`,
    ]) {
      expect(readme, `README provenance row: ${row}`).toContain(row);
    }
    for (const recipe of [
      'npm run deps:worktree',
      `mkdir -p .plan/plan-1688-fix-0-before .plan/plan-1688-fix-0-after`,
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-1688-fix-0-before`,
      `git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1688-fix-0-after`,
      `git apply --unidiff-zero --directory=.plan/plan-1688-fix-0-after ${AFTER_PATCH}`,
      CAPTURE_COMMAND,
    ]) {
      expect(readme, `README recipe: ${recipe}`).toContain(recipe);
    }
    expect(
      readme.indexOf(
        `git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1688-fix-0-after`,
      ),
      'After archive recipe follows the Before recipe',
    ).toBeGreaterThan(
      readme.indexOf(
        `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-1688-fix-0-before`,
      ),
    );

    expect(captureSource).toContain(`BEFORE_COMMIT = '${BEFORE_COMMIT}'`);
    expect(captureSource).toContain(`AFTER_COMMIT = '${AFTER_COMMIT}'`);
    expect(captureSource).toContain(`AFTER_PATCH = '${AFTER_PATCH}'`);
    expect(captureSource).toContain('afterPatch: AFTER_PATCH');
    expect(captureSource).not.toContain(`AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}'`);
    expect(captureSource).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    for (const hash of [...Object.values(BEFORE_HASHES), ...Object.values(AFTER_HASHES)]) {
      expect(captureSource, `capture script pins ${hash}`).toContain(hash);
    }
    for (const viewport of VIEWPORTS) {
      expect(captureSource).toContain(`name: '${viewport.name}'`);
      expect(captureSource).toContain(`width: ${viewport.width}`);
      expect(captureSource).toContain(`height: ${viewport.height}`);
    }
    expect(captureSource).toContain('createTouchMobileContext');
    expect(captureSource).toContain("'空格 / Enter'");
  });

  it('keeps the After hashes as historical archive provenance instead of pinning current product source', () => {
    const pinnedScope = readme.split('### 源码钉住范围')[1] ?? '';
    expect(
      pinnedScope,
      'README documents the narrowed source-pinning scope',
    ).not.toBe('');
    for (const expected of [
      '历史 provenance',
      `${BEFORE_SHORT}`,
      `${AFTER_SHORT}`,
      `${HISTORICAL_AFTER_SHORT}`,
      '当前产品源码不再钉',
      'src/games/zhen-sha/zhen-sha-view.ts',
      'src/games/zhen-sha/zhen-sha.css',
      'src/styles/app.css',
      'src/share/keyboard-controls.ts',
      'gamepad-hint',
      '#1892',
      '#1890',
    ]) {
      expect(readme, `README documents ${expected}`).toContain(expected);
    }
  });

  it('pins the After patch to the main-reachable baseline and origin/main history', () => {
    expect(
      createHash('sha256')
        .update(readFileSync(join(EVIDENCE_DIR, 'after-product.patch')))
        .digest('hex'),
      'after-product.patch sha256',
    ).toBe(AFTER_PATCH_SHA256);
    expect(readme).toContain(AFTER_PATCH);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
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
    const linkRefs = [
      ...readme.matchAll(
        /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//g,
      ),
    ].map((match) => match[1] ?? '');
    for (const ref of new Set(linkRefs)) {
      if (ref === 'main') {
        continue;
      }
      expect(
        checkEvidenceReproPin(ref, { root: ROOT }).status,
        `README link commit ${ref}`,
      ).not.toBe('unreachable');
    }
  }, PROVENANCE_PIN_TEST_TIMEOUT_MS);

  it.skipIf(
    process.platform === 'win32' ||
      checkEvidenceReproPin(AFTER_COMMIT, { root: ROOT }).status !== 'reachable' ||
      spawnSync('git', ['cat-file', '-e', `${AFTER_COMMIT}^{commit}`], {
        cwd: ROOT,
        stdio: 'ignore',
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      }).status !== 0,
  )('applies the README patch to the baseline and reproduces the pinned After tree', () => {
    const temp = mkdtempSync(join(tmpdir(), 'plan-1688-'));
    try {
      const extracted = spawnSync(
        'sh',
        [
          '-c',
          `git archive ${AFTER_COMMIT} | tar -x -C ${JSON.stringify(temp)}`,
        ],
        { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
      );
      expect(extracted.status, extracted.stderr).toBe(0);
      const applied = spawnSync(
        'git',
        ['apply', '--unidiff-zero', join(EVIDENCE_DIR, 'after-product.patch')],
        { cwd: temp, encoding: 'utf8', timeout: 120_000 },
      );
      expect(applied.status, applied.stderr).toBe(0);
      const digest = computeProductTreeDigest(temp);
      expect(digest.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
      expect(Object.keys(digest.files)).toHaveLength(AFTER_FILE_COUNT);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }, ARCHIVE_REBUILD_TEST_TIMEOUT_MS);

  it('keeps every committed PNG at its recorded dimensions and sha256', () => {
    expect(report.viewports).toEqual(VIEWPORTS);
    expect(report.records, 'capture row count').toHaveLength(SHOTS.length);
    expect(beforeRows, 'Before row count').toHaveLength(VIEWPORTS.length);
    expect(afterRows, 'After row count').toHaveLength(VIEWPORTS.length);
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

      const row = rowFor(shot.phase, shot.viewport);
      const viewport = viewportFor(shot.viewport);
      expect(row.name).toBe(shot.file);
      expect(row.viewportPixels).toEqual({
        width: viewport.width,
        height: viewport.height,
      });
      expect(row.dpr).toBe(viewport.dpr);
      expect(row.png).toEqual({ width: shot.width, height: shot.height });
      expect(row.sha256).toBe(shot.sha256);

      const assertions = row.assertions;
      expect(assertions.statusPlaying, `${shot.file} playing`).toBe(true);
      expect(
        assertions.noHorizontalOverflow,
        `${shot.file} horizontal overflow`,
      ).toBe(true);
      expect(assertions.pageErrors, `${shot.file} page errors`).toBe(0);
      expect(assertions.hintsCount, `${shot.file} hint count`).toBe(3);
      expect(assertions.controlsCount, `${shot.file} controls count`).toBe(
        shot.phase === 'before' ? 3 : 5,
      );
      expect(assertions.keyboardHelp, `${shot.file} keyboard help`).toBe(
        shot.phase === 'after',
      );
      expect(
        assertions.noDuplicatedActionPrefix,
        `${shot.file} duplicated action prefix`,
      ).toBe(true);
      expect(
        row.state.overflow.scrollWidth,
        `${shot.file} scroll width`,
      ).toBeLessThanOrEqual(row.state.overflow.clientWidth + 1);
    }
  });

  it('shows the shared keycap copy only in the After captures', () => {
    for (const row of beforeRows) {
      const { state } = row;
      expect(state.status).toContain('进行中');
      expect(state.hints.map((hint) => hint.label)).toEqual([
        '轻点',
        '长按',
        '松手',
      ]);
      expect(state.hints.map((hint) => hint.text)).toEqual([
        '轻点格挡',
        '长按蓄势',
        '松手棍击',
      ]);
      expect(state.controlsHeading).toBe('三种手势');
      expect(state.controls.map((control) => control.label)).toEqual([
        '轻点',
        '长按',
        '松手',
      ]);
      expect(state.controls.map((control) => control.keycaps)).toEqual([
        [],
        [],
        [],
      ]);
      expect(state.hintsText).not.toMatch(/空格|Space|Enter|按下|松开/);
      expect(state.controlsText).not.toMatch(/空格|Space|Enter|按下|松开/);
      expect(state.controlsStyle?.overflowWrap).toBe('normal');
    }

    for (const row of afterRows) {
      const { state } = row;
      expect(state.status).toContain('进行中');
      expect(state.hints.map((hint) => hint.label)).toEqual([
        '轻点 / 长按 / 松手',
        '空格 / Enter',
        '空格 / Enter',
      ]);
      expect(state.hints.map((hint) => hint.text)).toEqual([
        '轻点 / 长按 / 松手格挡 / 蓄势 / 棍击',
        '空格 / Enter按下：格挡并开始蓄势',
        '空格 / Enter松开：蓄势后棍击，短按只格挡',
      ]);
      expect(state.controlsHeading).toBe('手势与键位');
      expect(state.controls.map((control) => control.label)).toEqual([
        '轻点',
        '长按',
        '松手',
        '空格 / Enter',
        '空格 / Enter',
      ]);
      expect(state.controls.map((control) => control.description)).toEqual([
        '格挡杀招',
        '蓄起金棍',
        '一棍击出',
        '按下：格挡并开始蓄势',
        '松开：蓄势后棍击，短按只格挡',
      ]);
      expect(state.controls.map((control) => control.keycaps)).toEqual([
        [],
        [],
        [],
        ['空格', 'Enter'],
        ['空格', 'Enter'],
      ]);
      expect(state.hintsText).not.toContain('Space');
      expect(state.controlsText).not.toContain('Space');
      expect(state.hintsText).not.toContain('按下按下');
      expect(state.hintsText).not.toContain('松开松开');
      expect(state.controlsText).not.toContain('按下按下');
      expect(state.controlsText).not.toContain('松开松开');
      expect(state.controlsStyle).not.toBeNull();
      expect(state.controlsStyle?.overflowWrap).toBe('anywhere');
      expect(state.controlsStyle?.lineHeight).not.toBe('normal');
    }
  });
});
