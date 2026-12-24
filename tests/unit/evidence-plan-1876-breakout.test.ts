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
 * Structural guard for the Breakout gamepad connection hint Before / After
 * evidence (Issue #1876 / t4).
 *
 * The historical PR branch commit ea5d8849 is not reachable from origin/main
 * after the squash merge. The mainline squash merge 8b03f8b0 has a
 * product-tree-identical tree, so the reproduction pin moves to that reachable
 * commit instead of carrying a patch. This suite never runs the capture; it
 * re-reads the committed bytes and fails when the README reproduction pins,
 * capture constants / report provenance, archive product-tree digests, PNG
 * dimensions / byte counts / SHA-256 or the eight capture rows drift.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1876/breakout';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');

const BEFORE_COMMIT = '66247d67693a92673e99701f32f1ce1f3ed90a95';
const AFTER_COMMIT = '8b03f8b052cdb38e944f19c94abe497be98a453b';
/** Historical PR branch commit; same product tree, never a reproduction pin. */
const HISTORICAL_AFTER_COMMIT = 'ea5d8849feecca8ffc0e424c99074cec3229eb0a';
const BEFORE_PRODUCT_TREE_SHA256 =
  'd9b14907e2ff5fed20e9c0d118e076368a4887532aa3419fb13faa97bbc7948c';
/** Same digest as the historical PR branch commit ea5d8849. */
const AFTER_PRODUCT_TREE_SHA256 =
  '1c9fd1c9f15169cc70770b3c8bd3bf9e4ec44573dca5f74f3678c101568733bf';
const PRODUCT_FILE_COUNT = 178;
const BEFORE_HASHES = {
  viewSha256: 'f4146fadeb5b7c63e10e2e57d30af8a312c83a4bf39f715eb31425fce3de9339',
  sceneSha256: 'aa8caf1cffb2728694848260ef5b4cb3fee507831d2b5e4943c35103e16b823a',
  gameCssSha256: '795d461800764cdcef272a615d70fae8b2fa555cfa7a86543a8db316232019a8',
  appCssSha256: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
  gamepadControlsSha256:
    'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119',
  gamepadRuntimeSha256:
    '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c',
  appTsSha256: 'ac251697d23e8e82ef988fd3bb0775458a52b38db8bff7716535f6f32e9090de',
} as const;
const AFTER_HASHES = {
  ...BEFORE_HASHES,
  viewSha256: 'ce5a5b96292516e9292030c6e3ef67594128469221cd43159b4ec029c30ee9d0',
  sceneSha256: '55f3d78878c19b42823dbbb818782cb14f7cfba2ac41cf3ca81a7166d49ecb69',
} as const;

const SHOTS = [
  {
    file: 'before-breakout-gamepad-ready-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'ready',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 337602,
    sha256: '40f1da0ff6a58e0fd7f7bad0bd10c0a08428d3c07bab4467a87b74338aa5ae49',
  },
  {
    file: 'before-breakout-gamepad-paused-desktop-1440x1000.png',
    phase: 'before',
    scenario: 'paused',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 337602,
    sha256: '40f1da0ff6a58e0fd7f7bad0bd10c0a08428d3c07bab4467a87b74338aa5ae49',
  },
  {
    file: 'before-breakout-gamepad-ready-mobile-320x640.png',
    phase: 'before',
    scenario: 'ready',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3770,
    bytes: 595628,
    sha256: 'f888674ec8e399765097da2a65ad0caae9ea1201b66927875f37c8dcf869ba8b',
  },
  {
    file: 'before-breakout-gamepad-paused-mobile-320x640.png',
    phase: 'before',
    scenario: 'paused',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3770,
    bytes: 595628,
    sha256: 'f888674ec8e399765097da2a65ad0caae9ea1201b66927875f37c8dcf869ba8b',
  },
  {
    file: 'after-breakout-gamepad-ready-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'ready',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 332274,
    sha256: '2bb3a52d9971d48e23a1b848af30518658de5e7186f69cfbfc629aca0d4524b3',
  },
  {
    file: 'after-breakout-gamepad-paused-desktop-1440x1000.png',
    phase: 'after',
    scenario: 'paused',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1000,
    bytes: 325607,
    sha256: 'b05ae5ad9198ae8b6f0c1eff507c76181454fd0c4128856d35fc02cf0aea6012',
  },
  {
    file: 'after-breakout-gamepad-ready-mobile-320x640.png',
    phase: 'after',
    scenario: 'ready',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3872,
    bytes: 613275,
    sha256: 'a1d6b0d99c744e9c890c2c379bdb8977e58b7bbb3788df56eac51b883ca9a73b',
  },
  {
    file: 'after-breakout-gamepad-paused-mobile-320x640.png',
    phase: 'after',
    scenario: 'paused',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3872,
    bytes: 598836,
    sha256: '4c32e3c438eec83da297f35365138e7ef53a6b9f1373f237fb80a4a0145d3fa7',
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
  readonly afterPatch?: string;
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
  gitSucceeds(['cat-file', '-e', `${BEFORE_COMMIT}^{commit}`]) &&
  gitSucceeds(['cat-file', '-e', `${AFTER_COMMIT}^{commit}`]) &&
  gitSucceeds(['archive', '--format=tar', BEFORE_COMMIT]) &&
  gitSucceeds(['archive', '--format=tar', AFTER_COMMIT]);

describe('evidence/plan-1876/breakout evidence guard', () => {
  it('commits the expected files without a product patch', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(
      [
        'README.md',
        'capture-report.json',
        'capture.mjs',
        ...SHOTS.map((shot) => shot.file),
      ].sort(),
    );
    expect(existsSync(join(EVIDENCE_DIR, 'after-product.patch'))).toBe(false);
  });

  it('pins report provenance and capture constants to the main-reachable After commit', () => {
    expect(report.script).toBe(`${EVIDENCE_RELATIVE}/capture.mjs`);
    expect(report.issue).toBe(1876);
    expect(report.subtask).toBe('t4');
    expect(report.captureCommand).toBe(
      `npm run screenshots:container -- ${EVIDENCE_RELATIVE}/capture.mjs`,
    );
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_COMMIT.slice(0, 8));
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_COMMIT.slice(0, 8));
    expect(report.afterPatch).toBeUndefined();
    expect(report.provenance.before.commit).toBe(BEFORE_COMMIT);
    expect(report.provenance.before).toMatchObject(BEFORE_HASHES);
    expect(report.provenance.after.commit).toBe(AFTER_COMMIT);
    expect(report.provenance.after).toMatchObject(AFTER_HASHES);
    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).not.toContain(
      `const AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}';`,
    );
    expect(captureSource).not.toContain(
      `git archive ${HISTORICAL_AFTER_COMMIT}`,
    );
    expect(captureSource).toContain(HISTORICAL_AFTER_COMMIT.slice(0, 8));
  });

  it('pins README reproduction commits and evidence links to origin/main-reachable history', () => {
    const pins = extractAllEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([BEFORE_COMMIT, AFTER_COMMIT]);
    expect(pins.every((pin) => pin.kind === 'git-archive')).toBe(true);
    expect(pins.some((pin) => pin.commit === HISTORICAL_AFTER_COMMIT)).toBe(
      false,
    );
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
    'expands both archive pins and keeps the After product tree byte-equivalent to the historical commit',
    () => {
      const temp = mkdtempSync(join(tmpdir(), 'plan-1876-breakout-'));
      const historicalTemp = mkdtempSync(
        join(tmpdir(), 'plan-1876-breakout-historical-'),
      );
      try {
        const digests: Record<string, string> = {};
        for (const [name, commit] of [
          ['before', BEFORE_COMMIT],
          ['after', AFTER_COMMIT],
        ] as const) {
          const tree = join(temp, name);
          spawnSync('sh', ['-c', `mkdir -p ${JSON.stringify(tree)}`], {
            cwd: ROOT,
            encoding: 'utf8',
            timeout: 120_000,
          });
          const extracted = spawnSync(
            'sh',
            [
              '-c',
              `git archive ${commit} | tar -x -C ${JSON.stringify(tree)}`,
            ],
            { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
          );
          expect(extracted.status, extracted.stderr).toBe(0);
          const digest = computeProductTreeDigest(tree);
          expect(Object.keys(digest.files)).toHaveLength(PRODUCT_FILE_COUNT);
          digests[name] = digest.sha256;
        }
        expect(digests.before).toBe(BEFORE_PRODUCT_TREE_SHA256);
        expect(digests.after).toBe(AFTER_PRODUCT_TREE_SHA256);
        if (
          gitSucceeds(['cat-file', '-e', `${HISTORICAL_AFTER_COMMIT}^{commit}`])
        ) {
          const extracted = spawnSync(
            'sh',
            [
              '-c',
              `git archive ${HISTORICAL_AFTER_COMMIT} | tar -x -C ${JSON.stringify(historicalTemp)}`,
            ],
            { cwd: ROOT, encoding: 'utf8', timeout: 120_000 },
          );
          expect(extracted.status, extracted.stderr).toBe(0);
          expect(
            computeProductTreeDigest(historicalTemp).sha256,
            'historical After product tree digest',
          ).toBe(AFTER_PRODUCT_TREE_SHA256);
        }
      } finally {
        rmSync(temp, { recursive: true, force: true });
        rmSync(historicalTemp, { recursive: true, force: true });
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
