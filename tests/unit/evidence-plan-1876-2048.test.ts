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
 * Structural guard for the 2048 gamepad connection hint Before / After
 * evidence (Issue #1876 / t3).
 *
 * The historical PR branch commit 4fcaa682 is not reachable from origin/main
 * after the squash merge, and origin/main has no product-tree-identical squash
 * merge for it (the mainline 2048 gamepad commit ba5c36b2 already contains
 * unrelated Tetris gamepad changes). The After tree is therefore rebuilt from
 * the main-reachable baseline 3d82e8f6 plus the committed after-product.patch,
 * whose SHA-256 is pinned here and whose applied product-tree digest must match
 * the historical 4fcaa682 product tree.
 *
 * This suite never runs the capture. It re-reads the committed bytes and fails
 * when the README reproduction pins, capture constants / report provenance,
 * patch reconstruction, PNG dimensions / byte counts / SHA-256 or the eight
 * capture rows drift.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1876/2048';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const PATCH_RELATIVE = `${EVIDENCE_RELATIVE}/after-product.patch`;
const PATCH_PATH = join(ROOT, PATCH_RELATIVE);

const BEFORE_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const AFTER_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const HISTORICAL_AFTER_COMMIT = '4fcaa682060e5c471da2db7e06a26e9e4e52baef';
const AFTER_PATCH_SHA256 =
  '4f530d73b493f85fd348e341b71dca4a46150c7b43d86e2cb33d5ff89a296437';
const BEFORE_PRODUCT_TREE_SHA256 =
  '098cd677f0d3fefa4d5470671bfe3ab6200842c44e60d287455490244492f063';
/** Same digest as the historical PR branch commit 4fcaa682. */
const AFTER_PRODUCT_TREE_SHA256 =
  '94e8c215f2bcbe7fd91cccca726cd4ffa93bf5a0cb988e9cac06c1f8e225a5fa';
const PRODUCT_FILE_COUNT = 178;
const BEFORE_HASHES = {
  viewSha256: '157edaaf9b09cae677264a7ca861ae1738dca849a5190e846640733bd62991d5',
  sceneSha256: '668fc386ee55ba5f95e20e7379b1258b1bfc794d30d0dd3e0e89f1f8af35da27',
  gameCssSha256: '80c21bcf98ef85c2d9571cd1593ee148b69e4d40b43816b1567355bd5dac3130',
  appCssSha256: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
  gamepadControlsSha256:
    'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119',
  gamepadRuntimeSha256:
    '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c',
  appTsSha256: 'ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de',
} as const;
const AFTER_HASHES = {
  ...BEFORE_HASHES,
  viewSha256: '88a1ee591518443e5dc62941b402a171fbed1673f40467ebac5401518ecf20ae',
} as const;

const SHOTS = [
  {
    file: 'before-2048-gamepad-ready-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'ready',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 353809,
    sha256: 'f6e44a57c1291710d6f1f1ce7132612c59a916fe6a27fa01265cfe054afe2fcb',
  },
  {
    file: 'before-2048-gamepad-paused-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'paused',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 349074,
    sha256: 'f26e676c15f388917c4b12d8c8f10a1d6ebe5e75af1c39f2994ff1b34ba97eb2',
  },
  {
    file: 'before-2048-gamepad-ready-mobile-320x640.png',
    phase: 'before',
    scenario: 'ready',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3326,
    bytes: 547493,
    sha256: 'b099a92025e6d065fb756c4ccd2f386ac53751bf1368c83a40cc616676164f51',
  },
  {
    file: 'before-2048-gamepad-paused-mobile-320x640.png',
    phase: 'before',
    scenario: 'paused',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3326,
    bytes: 542836,
    sha256: '7a9a291c7b98071c9e8314caf904290acfada077e27e33291f3b6afc57925de0',
  },
  {
    file: 'after-2048-gamepad-ready-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'ready',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 344147,
    sha256: '85e1bdeed84ff81dbebfd3368411cf02df73e5c5b53b853dcd4bdf8236db8aae',
  },
  {
    file: 'after-2048-gamepad-paused-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'paused',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 231272,
    sha256: '55fac88d3752107dbd7e414e39d1fd117139a3d4a4c0b27b7626c85cefb936bf',
  },
  {
    file: 'after-2048-gamepad-ready-mobile-320x640.png',
    phase: 'after',
    scenario: 'ready',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3428,
    bytes: 562026,
    sha256: '85b628c5994496b2a334288c5522ad90a51ef0681030a92c20c828d93734ef46',
  },
  {
    file: 'after-2048-gamepad-paused-mobile-320x640.png',
    phase: 'after',
    scenario: 'paused',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3428,
    bytes: 401615,
    sha256: '8143804161399b7baa1df16c5d7da19933e5277a9517d68a25ab6649584b7f45',
  },
] as const;

interface HashProvenance {
  readonly commit: string;
  readonly viewSha256: string;
  readonly sceneSha256: string;
  readonly gameCssSha256: string;
  readonly appCssSha256: string;
  readonly gamepadControlsSha256: string;
  readonly gamepadRuntimeSha256: string;
  readonly appTsSha256: string;
}

interface CaptureRow {
  readonly name: string;
  readonly phase: string;
  readonly scenario: string;
  readonly viewport: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterPatch: string;
  readonly provenance: {
    readonly before: HashProvenance;
    readonly after: HashProvenance;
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

describe('evidence/plan-1876/2048 evidence guard', () => {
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
    expect(report.script).toBe(`${EVIDENCE_RELATIVE}/capture.mjs`);
    expect(report.issue).toBe(1876);
    expect(report.subtask).toBe('t3');
    expect(report.captureCommand).toBe(
      `npm run screenshots:container -- ${EVIDENCE_RELATIVE}/capture.mjs`,
    );
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_COMMIT.slice(0, 8));
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_COMMIT.slice(0, 8));
    expect(report.afterPatch).toBe(PATCH_RELATIVE);
    expect(report.provenance.before.commit).toBe(BEFORE_COMMIT);
    expect(report.provenance.before).toMatchObject(BEFORE_HASHES);
    expect(report.provenance.after.commit).toBe(AFTER_COMMIT);
    expect(report.provenance.after).toMatchObject(AFTER_HASHES);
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
      `git apply --unidiff-zero --directory=.plan/plan-1876-2048-after ${PATCH_RELATIVE}`,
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
      const temp = mkdtempSync(join(tmpdir(), 'plan-1876-2048-'));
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
            .update(readFileSync(join(temp, 'src/games/2048/view.ts')))
            .digest('hex'),
          'patched 2048 view sha256',
        ).toBe(AFTER_HASHES.viewSha256);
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
      const row = report.records.find((record) => record.name === shot.file);
      expect(row, `report row for ${shot.file}`).toBeDefined();
      if (row !== undefined) {
        expect(row.phase).toBe(shot.phase);
        expect(row.scenario).toBe(shot.scenario);
        expect(row.viewport).toBe(shot.viewport);
        expect(row.png).toEqual({ width: shot.width, height: shot.height });
        expect(row.bytes).toBe(shot.bytes);
        expect(row.sha256).toBe(shot.sha256);
      }
    }
  });
});
