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
  extractAllEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structural guard for the Snake gamepad connection hint Before / After
 * evidence (Issue #1876 / t1).
 *
 * The historical PR branch commit b980c13a is not reachable from origin/main
 * after the squash merge, and origin/main has no product-tree-identical squash
 * merge for it (the mainline Snake gamepad commit 15546480 already contains
 * other games' gamepad changes). The After tree is therefore rebuilt from the
 * main-reachable baseline 3d82e8f6 plus the committed after-product.patch,
 * whose SHA-256 is pinned here and whose applied product-tree digest must match
 * the historical b980c13a product tree.
 *
 * This suite never runs the capture. It re-reads the committed bytes and fails
 * when the README reproduction pins / immutable source links, capture
 * constants / report provenance, patch reconstruction, PNG dimensions / byte
 * counts / SHA-256 or the four capture rows drift.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1876/snake';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const PATCH_RELATIVE = `${EVIDENCE_RELATIVE}/after-product.patch`;
const PATCH_PATH = join(ROOT, PATCH_RELATIVE);

const BEFORE_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const AFTER_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const HISTORICAL_AFTER_COMMIT = 'b980c13a3826e794bdb686bae399647a0f2c2ef2';
/** Reachable mainline squash merge with the same Snake view file. */
const MAINLINE_SNAKE_COMMIT = '15546480dc67b4ac93cc57ed9211a50b7f0e6027';
const AFTER_PATCH_SHA256 =
  '391663905f47b5720fc94ad1c4f13700ccf4234d31d3469aea6dfce576a1ea19';
const BEFORE_PRODUCT_TREE_SHA256 =
  '098cd677f0d3fefa4d5470671bfe3ab6200842c44e60d287455490244492f063';
/** Same digest as the historical PR branch commit b980c13a. */
const AFTER_PRODUCT_TREE_SHA256 =
  'dfa0ade2365415d5695dfcde3a0171838427a1280a6bfa2acc168df06f67c4ec';
const PRODUCT_FILE_COUNT = 178;
const BEFORE_VIEW_SHA256 =
  'fcad483d28a3b394ac920651cc4a38085752d201a60663fe64bbc40059be9b8e';
const AFTER_VIEW_SHA256 =
  '19e54112f985127a52b641792b36fe3e40da261fa09d85c553a1ff2f0fc14772';
const GAMEPAD_CONTROLS_SHA256 =
  'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119';
const GAMEPAD_RUNTIME_SHA256 =
  '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c';

const SHOTS = [
  {
    file: 'before-connected-desktop-1440x1000.png',
    phase: 'before',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 324178,
    sha256: '78598bd1a80ec6747da42e27ba040cadb0f2ad9999f3bb27e200c229988b1ba6',
  },
  {
    file: 'before-connected-mobile-320x640.png',
    phase: 'before',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3728,
    bytes: 516548,
    sha256: 'c8a3dc5a27db07dba8c14ccd1b1368e8c74d845a5297715c7634caadc6946a4c',
  },
  {
    file: 'after-connected-desktop-1440x1000.png',
    phase: 'after',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 305182,
    sha256: '2cecdfd57483ae266ad9251abed173f94f1f5fc4aad624859c1038981049c630',
  },
  {
    file: 'after-connected-mobile-320x640.png',
    phase: 'after',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3830,
    bytes: 531834,
    sha256: '8eb59cac6269e8359fbe8fb3261c83c5cd0efe1b4ebe5eda5624cb48f7276093',
  },
] as const;

interface ProductTreeProvenance {
  readonly root: string;
  readonly commit: string;
  readonly short: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

interface CaptureRow {
  readonly file: string;
  readonly phase: string;
  readonly viewport: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

interface CaptureReport {
  readonly title: string;
  readonly issue: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterPatch: string;
  readonly provenance: {
    readonly before: ProductTreeProvenance;
    readonly after: ProductTreeProvenance;
    readonly snakeViewSha256: {
      readonly before: string;
      readonly after: string;
    };
    readonly gamepadControlsSha256: string;
    readonly gamepadRuntimeSha256: string;
  };
  readonly records: readonly CaptureRow[];
}

const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(PNG_SIGNATURE),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function gitSucceeds(args: readonly string[]): boolean {
  return (
    spawnSync('git', [...args], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
    }).status === 0
  );
}

function assertREADMEvidenceLinks(): void {
  const linkRefs = [
    ...readme.matchAll(
      /https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//g,
    ),
  ].map((match) => match[1] ?? '');
  expect(linkRefs).toContain(BEFORE_COMMIT);
  expect(linkRefs).toContain(MAINLINE_SNAKE_COMMIT);
  expect(linkRefs).not.toContain(HISTORICAL_AFTER_COMMIT);
  for (const ref of new Set(linkRefs)) {
    expect(
      ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
      `README link ref ${ref}`,
    ).toBe(true);
    if (ref === 'main') {
      continue;
    }
    expect(
      checkEvidenceReproPin(ref, { root: ROOT }).status,
      `README link commit ${ref}`,
    ).not.toBe('unreachable');
  }
  for (const match of readme.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (target === undefined) {
      continue;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) {
      continue;
    }
    const path = target.split('#')[0] ?? '';
    if (path.length === 0) {
      continue;
    }
    expect(
      existsSync(resolve(EVIDENCE_DIR, path)),
      `README link ${target}`,
    ).toBe(true);
  }
}

const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  checkEvidenceReproPin(BEFORE_COMMIT, { root: ROOT }).status === 'reachable' &&
  checkEvidenceReproPin(AFTER_COMMIT, { root: ROOT }).status === 'reachable' &&
  gitSucceeds(['cat-file', '-e', `${AFTER_COMMIT}^{commit}`]) &&
  gitSucceeds(['archive', '--format=tar', AFTER_COMMIT]);

describe('evidence/plan-1876/snake evidence guard', () => {
  it('commits the expected files and one pinned product patch', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(
      [
        'README.md',
        'after-product.patch',
        'capture-report.json',
        'capture.mjs',
        ...SHOTS.map((shot) => shot.file),
      ].sort(),
    );
    expect(
      createHash('sha256').update(readFileSync(PATCH_PATH)).digest('hex'),
      'after-product.patch sha256',
    ).toBe(AFTER_PATCH_SHA256);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    expect(readme).toContain(PATCH_RELATIVE);
  });

  it('pins report provenance and capture constants to the main-reachable baseline plus patch', () => {
    expect(report.title).toBe(
      'Snake gamepad hint Before / After evidence (Issue #1876 t1)',
    );
    expect(report.issue).toBe('yeahdongcn-mk2/playground#1876');
    expect(report.captureCommand).toBe(
      `npm run screenshots:container -- ${EVIDENCE_RELATIVE}/capture.mjs`,
    );
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_COMMIT.slice(0, 8));
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_COMMIT.slice(0, 8));
    expect(report.afterPatch).toBe(PATCH_RELATIVE);
    expect(report.provenance.before.commit).toBe(BEFORE_COMMIT);
    expect(report.provenance.before.short).toBe(BEFORE_COMMIT.slice(0, 8));
    expect(report.provenance.before.productTreeSha256).toBe(
      BEFORE_PRODUCT_TREE_SHA256,
    );
    expect(report.provenance.before.fileCount).toBe(PRODUCT_FILE_COUNT);
    expect(report.provenance.after.commit).toBe(AFTER_COMMIT);
    expect(report.provenance.after.short).toBe(AFTER_COMMIT.slice(0, 8));
    expect(report.provenance.after.productTreeSha256).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    expect(report.provenance.after.fileCount).toBe(PRODUCT_FILE_COUNT);
    expect(report.provenance.snakeViewSha256).toEqual({
      before: BEFORE_VIEW_SHA256,
      after: AFTER_VIEW_SHA256,
    });
    expect(report.provenance.gamepadControlsSha256).toBe(
      GAMEPAD_CONTROLS_SHA256,
    );
    expect(report.provenance.gamepadRuntimeSha256).toBe(
      GAMEPAD_RUNTIME_SHA256,
    );
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(
      `const AFTER_PATCH = '${PATCH_RELATIVE}';`,
    );
    expect(captureSource).toContain('afterPatch: AFTER_PATCH');
    expect(captureSource).not.toContain(
      `const AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}';`,
    );
    expect(captureSource).not.toContain(
      `git archive ${HISTORICAL_AFTER_COMMIT}`,
    );
    expect(captureSource).toContain(
      `git apply --unidiff-zero --directory=.plan/plan-1876-snake-after ${PATCH_RELATIVE}`,
    );
    expect(captureSource).toContain(
      'git apply --unidiff-zero --directory=${AFTER_ROOT} ${AFTER_PATCH}',
    );
  });

  it('pins README reproduction commits and evidence links to origin/main-reachable history', () => {
    const pins = extractAllEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([BEFORE_COMMIT]);
    expect(pins.every((pin) => pin.kind === 'git-archive')).toBe(true);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit=${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).toContain(HISTORICAL_AFTER_COMMIT);
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    assertREADMEvidenceLinks();
  }, 20_000);

  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'applies after-product.patch to the pinned baseline and reproduces the historical product tree',
    () => {
      const temp = mkdtempSync(join(tmpdir(), 'plan-1876-snake-'));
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
        const beforeDigest = computeProductTreeDigest(temp);
        expect(beforeDigest.sha256).toBe(BEFORE_PRODUCT_TREE_SHA256);
        const applied = spawnSync(
          'git',
          ['apply', '--unidiff-zero', PATCH_PATH],
          { cwd: temp, encoding: 'utf8', timeout: 120_000 },
        );
        expect(applied.status, applied.stderr).toBe(0);
        const digest = computeProductTreeDigest(temp);
        expect(digest.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
        expect(Object.keys(digest.files)).toHaveLength(PRODUCT_FILE_COUNT);
        expect(
          createHash('sha256')
            .update(readFileSync(join(temp, 'src/games/snake/snake-view.ts')))
            .digest('hex'),
          'patched snake view sha256',
        ).toBe(AFTER_VIEW_SHA256);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    },
    120_000,
  );

  it('keeps every committed PNG at its recorded dimensions, byte count and sha256', () => {
    expect(report.records).toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(bytes.length, `${shot.file} bytes`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      expect(pngSize(bytes), `${shot.file} dimensions`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      const row = report.records.find(
        (record) => record.file === `${EVIDENCE_RELATIVE}/${shot.file}`,
      );
      expect(row, `report row for ${shot.file}`).toBeDefined();
      if (row !== undefined) {
        expect(row.phase).toBe(shot.phase);
        expect(row.viewport).toBe(shot.viewport);
        expect(row.width).toBe(shot.width);
        expect(row.height).toBe(shot.height);
        expect(row.bytes).toBe(shot.bytes);
        expect(row.sha256).toBe(shot.sha256);
      }
    }
  });
});
