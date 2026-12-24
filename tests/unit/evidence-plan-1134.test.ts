import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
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
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Explicit budget for the README reproduction-pin guard: the shared
 * reachability helper runs several synchronous git commands per pin against
 * the complete history, which can exceed the Vitest default on a loaded host.
 * The helper's own child git timeouts are unchanged; this only relaxes how
 * long the case waits.
 */
const README_PIN_CASE_TIMEOUT_MS = 60_000;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const T1_DIR = join(ROOT, 'evidence/plan-1134');
const T1_SCRIPT_PATH = join(T1_DIR, 'capture.mjs');
const T0_DIR = join(T1_DIR, 't0-first-screen');
const PNG_SIGNATURE = '89504e470d0a1a0a';

const T1_BEFORE_COMMIT = '977777c26c31bcb76b10c51e399ff5fab42a66f4';
const T1_AFTER_COMMIT = T1_BEFORE_COMMIT;
const T1_AFTER_PATCH = 'evidence/plan-1134/after-product.patch';
const T1_AFTER_PATCH_SHA256 =
  '3e62483941d5fa2902b56008d9ad010efbf6ab1c4bf72f1e7df4e6d5811d422e';
const T1_BEFORE_TREE_SHA256 =
  'bfa3db504057a3fac968321bd47918b5e6da86986de7a34acc0a953a4baf1f4d';
const T1_AFTER_TREE_SHA256 =
  'b2fd9b21d46fab013feea95ce3753e850a789d2ce5c91066fffd2a78bbca5cce';
const T1_HISTORICAL_AFTER_COMMIT = '5a916e0396d53276edbadf95d4f677d2450544c8';
const T1_HISTORICAL_AFTER_SHORT = '5a916e03';

const T0_BEFORE_COMMIT = 'e1dc1625e6ac9bbfb493fe23c89fe74042aef9ea';
const T0_AFTER_COMMIT = '351efa8f558d12a6a37d71f473d964fc58551290';
const T0_BEFORE_TREE_SHA256 =
  '085b7c0630cd1af64776b81a6d82894c1b9536ec9eafaa0ec684f77ee90f5c51';
const T0_AFTER_TREE_SHA256 =
  'c1d6adbd2dfeb02445b3aa0d41150f70fedae92ab2e0a62f5b72717c369db29e';
const T0_HISTORICAL_AFTER_COMMIT = '01b5824f1afdf4258a46c2c590d41a0d40a66472';
const T0_HISTORICAL_AFTER_SHORT = '01b5824f';

const T1_FILES = ["README.md", "after-hub-ghosts-entry-breakout-1440x1000.png", "after-hub-ghosts-entry-breakout-320x640.png", "after-hub-ghosts-entry-breakout-390x844.png", "after-hub-ghosts-entry-tetris-320x640.png", "after-product.patch", "before-hub-ghosts-entry-breakout-1440x1000.png", "before-hub-ghosts-entry-breakout-320x640.png", "before-hub-ghosts-entry-breakout-390x844.png", "before-hub-ghosts-entry-tetris-320x640.png", "capture-report.json", "capture.mjs", "t0-first-screen"];
const T0_FILES = ["README.md", "after-hero-1440x1000.png", "after-hero-320x640.png", "after-hero-375x667.png", "before-hero-1440x1000.png", "before-hero-320x640.png", "before-hero-375x667.png", "capture-report.json", "capture.mjs"];

interface Shot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

interface T1Row {
  readonly file: string;
  readonly phase: string;
  readonly viewport: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
}

interface T1Report {
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterPatch: string;
  readonly afterPatchSha256: string;
  readonly afterProductTreeSha256: string;
  readonly captureCommand: string;
  readonly rows: readonly T1Row[];
}

interface T0Row {
  readonly file: string;
  readonly phase: string;
  readonly viewport: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
}

interface T0Report {
  readonly beforeCommit: string;
  readonly afterCommit: string;
  readonly beforeProductTreeSha256: string;
  readonly afterProductTreeSha256: string;
  readonly captures: readonly T0Row[];
}

const T1_SHOTS: readonly Shot[] = [
  {
    "file": "before-hub-ghosts-entry-breakout-1440x1000.png",
    "phase": "before",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 374527,
    "sha256": "d81651689820aed801484991da3bbdcdb79d42a09ff803ba9fc01839a6ed458c"
  },
  {
    "file": "before-hub-ghosts-entry-breakout-320x640.png",
    "phase": "before",
    "viewport": "320x640",
    "width": 640,
    "height": 1280,
    "bytes": 182053,
    "sha256": "822672505aeaebadaae01743e90de048fd5904042b08e10546ac90eb488986b7"
  },
  {
    "file": "before-hub-ghosts-entry-breakout-390x844.png",
    "phase": "before",
    "viewport": "390x844",
    "width": 780,
    "height": 1688,
    "bytes": 358563,
    "sha256": "36216bdfd2ed4f186c7fccdbca6e6a5c3734b21d24a73aad6ea10032e6fabf40"
  },
  {
    "file": "before-hub-ghosts-entry-tetris-320x640.png",
    "phase": "before",
    "viewport": "320x640",
    "width": 640,
    "height": 1280,
    "bytes": 183276,
    "sha256": "bb394c9970ce2dcc45f7b71f01c3dba26c2b84151cbf17534bb407e9efca977e"
  },
  {
    "file": "after-hub-ghosts-entry-breakout-1440x1000.png",
    "phase": "after",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 376164,
    "sha256": "ba8721f1f55b4f05b6bb369dc44bdfd6e9197da9619b9e169c84b6c0036f5581"
  },
  {
    "file": "after-hub-ghosts-entry-breakout-320x640.png",
    "phase": "after",
    "viewport": "320x640",
    "width": 640,
    "height": 1280,
    "bytes": 185871,
    "sha256": "a384dcea3190404ab01dc05dd876284a994a86f114d3a2e31e9f9d83175348eb"
  },
  {
    "file": "after-hub-ghosts-entry-breakout-390x844.png",
    "phase": "after",
    "viewport": "390x844",
    "width": 780,
    "height": 1688,
    "bytes": 362693,
    "sha256": "d4feddf96e0981504c1d7a131dfd2b4c03a3969ae6164452d03240b6cf4b6dfd"
  },
  {
    "file": "after-hub-ghosts-entry-tetris-320x640.png",
    "phase": "after",
    "viewport": "320x640",
    "width": 640,
    "height": 1280,
    "bytes": 186977,
    "sha256": "dc4dce870e30c8dab62e15460278ed08c4e0b628de7e5d5b3953b7f0981529ec"
  }
];
const T0_SHOTS: readonly Shot[] = [
  {
    "file": "before-hero-1440x1000.png",
    "phase": "before",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 351349,
    "sha256": "1381918d1a62df40d5fd6430ec29e98919c7e8e1278f315c53d36dd69007a81b"
  },
  {
    "file": "before-hero-375x667.png",
    "phase": "before",
    "viewport": "375x667",
    "width": 375,
    "height": 667,
    "bytes": 176176,
    "sha256": "7e7443ad9907e0b7fb6919f01acaedd192fcd8115ef735ca9dd70a6d7c28222a"
  },
  {
    "file": "before-hero-320x640.png",
    "phase": "before",
    "viewport": "320x640",
    "width": 320,
    "height": 640,
    "bytes": 150447,
    "sha256": "b1f891281f0a65b6863c2c85fc7ae1e5d7e185f8bb407be132f08e3e66b53a3e"
  },
  {
    "file": "after-hero-1440x1000.png",
    "phase": "after",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 366785,
    "sha256": "f77cc11680d908959f97ef48332998c9ac1d5a80156fd0fdea837a72472b43aa"
  },
  {
    "file": "after-hero-375x667.png",
    "phase": "after",
    "viewport": "375x667",
    "width": 375,
    "height": 667,
    "bytes": 155912,
    "sha256": "265232a56134b297e45718834403e4970319770cdb95501c820cc4a5afabc01a"
  },
  {
    "file": "after-hero-320x640.png",
    "phase": "after",
    "viewport": "320x640",
    "width": 320,
    "height": 640,
    "bytes": 133517,
    "sha256": "42e52fa2bf2bb04c99529298fc495684f873e20940e5a2e7e660a7a02f8e54c3"
  }
];

const t1Readme = readFileSync(join(T1_DIR, 'README.md'), 'utf8');
const t1Script = readFileSync(join(T1_DIR, 'capture.mjs'), 'utf8');
const t1Report = JSON.parse(
  readFileSync(join(T1_DIR, 'capture-report.json'), 'utf8'),
) as T1Report;
const t0Readme = readFileSync(join(T0_DIR, 'README.md'), 'utf8');
const t0Script = readFileSync(join(T0_DIR, 'capture.mjs'), 'utf8');
const t0Report = JSON.parse(
  readFileSync(join(T0_DIR, 'capture-report.json'), 'utf8'),
) as T0Report;

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8).toString('hex')).toBe(PNG_SIGNATURE);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };
function archiveIsLocal(commit: string): boolean {
  if (process.platform === 'win32') return false;
  if (checkEvidenceReproPin(commit, { root: ROOT }).status !== 'reachable') return false;
  return (
    spawnSync('git', ['cat-file', '-e', `${commit}^{commit}`], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0 &&
    spawnSync('git', ['archive', '--format=tar', commit], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

function assertReachablePins(
  readme: string,
  expectedCommits: readonly string[],
): void {
  const pins = extractEvidenceReproPins(readme);
  expect(pins.map((pin) => pin.commit).sort()).toEqual(
    [...expectedCommits].sort(),
  );
  const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
  expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
  for (const verdict of summary.skipped) {
    expect(verdict.status).toBe('unknown');
  }
}

function writeMinimalProductTree(root: string): void {
  mkdirSync(join(root, 'public'), { recursive: true });
  mkdirSync(join(root, 'src'), { recursive: true });
  writeFileSync(join(root, 'index.html'), '<!doctype html>\n');
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'drifted-tree', private: true, type: 'module' }),
  );
  writeFileSync(join(root, 'package-lock.json'), '{}\n');
  writeFileSync(join(root, 'tsconfig.json'), '{}\n');
  writeFileSync(join(root, 'vite.config.ts'), 'export default {};\n');
  writeFileSync(join(root, 'public/placeholder.txt'), 'drift\n');
  writeFileSync(join(root, 'src/placeholder.ts'), 'export {};\n');
}

function writeOriginMarker(root: string, commit: string): void {
  writeFileSync(join(root, '.origin-commit'), `${commit}\n`);
}

function spawnT1Capture(args: readonly string[], timeout = 120_000) {
  return spawnSync(process.execPath, [T1_SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout,
  });
}

describe('evidence/plan-1134 t1 main-reachable evidence guard', () => {
  it('commits only the expected files and the reproducible After patch', () => {
    expect(readdirSync(T1_DIR).sort()).toEqual(T1_FILES);
    const patchPath = join(T1_DIR, 'after-product.patch');
    expect(createHash('sha256').update(readFileSync(patchPath)).digest('hex')).toBe(
      T1_AFTER_PATCH_SHA256,
    );
  });

  it('pins the baseline, patch-reconstructed After tree and report provenance', () => {
    expect(t1Report.baselineCommit).toBe(T1_BEFORE_COMMIT);
    expect(t1Report.baselineShort).toBe('977777c2');
    expect(t1Report.afterCommit).toBe(T1_AFTER_COMMIT);
    expect(t1Report.afterShort).toBe('977777c2');
    expect(t1Report.afterPatch).toBe(T1_AFTER_PATCH);
    expect(t1Report.afterPatchSha256).toBe(T1_AFTER_PATCH_SHA256);
    expect(t1Report.afterProductTreeSha256).toBe(T1_AFTER_TREE_SHA256);
    expect(t1Report.captureCommand).toBe(
      `npm run screenshots:container -- evidence/plan-1134/capture.mjs --after-commit ${T1_BEFORE_COMMIT}`,
    );
    expect(t1Report.rows).toHaveLength(T1_SHOTS.length);

    expect(t1Script).toContain(`BEFORE_COMMIT = '${T1_BEFORE_COMMIT}'`);
    expect(t1Script).toContain('const AFTER_COMMIT = BEFORE_COMMIT;');
    expect(t1Script).toContain(`AFTER_PATCH = '${T1_AFTER_PATCH}'`);
    expect(t1Script).toContain(T1_AFTER_PATCH_SHA256);
    expect(t1Script).toContain(T1_BEFORE_TREE_SHA256);
    expect(t1Script).toContain(T1_AFTER_TREE_SHA256);
    expect(t1Script).not.toContain(T1_HISTORICAL_AFTER_COMMIT);
    expect(t1Script).not.toContain('AFTER_COMMIT must differ');

    expect(t1Readme).toContain(T1_BEFORE_COMMIT);
    expect(t1Readme).toContain(T1_AFTER_PATCH);
    expect(t1Readme).toContain(T1_AFTER_PATCH_SHA256);
    expect(t1Readme).toContain(T1_BEFORE_TREE_SHA256);
    expect(t1Readme).toContain(T1_AFTER_TREE_SHA256);
    expect(t1Readme).toContain(T1_HISTORICAL_AFTER_SHORT);
    expect(t1Readme).toContain(
      `git apply --unidiff-zero --directory=.plan/plan-1134-after ${T1_AFTER_PATCH}`,
    );
  });

  it(
    'keeps every README reproduction pin reachable from origin/main',
    () => {
      expect(t1Readme).not.toContain(`git archive ${T1_HISTORICAL_AFTER_COMMIT}`);
      expect(t1Readme).not.toContain(
        `--after-commit ${T1_HISTORICAL_AFTER_COMMIT}`,
      );
      assertReachablePins(t1Readme, [T1_BEFORE_COMMIT]);
    },
    README_PIN_CASE_TIMEOUT_MS,
  );

  it('matches every t1 PNG signature, IHDR size, byte length, sha256 and report row', () => {
    for (const shot of T1_SHOTS) {
      const row = t1Report.rows.find((candidate) => candidate.file === shot.file);
      expect(row, shot.file).toBeDefined();
      expect(row?.phase).toBe(shot.phase);
      expect(row?.viewport).toBe(shot.viewport);
      expect(row?.png).toEqual({ width: shot.width, height: shot.height });
      expect(row?.sha256).toBe(shot.sha256);

      const bytes = readFileSync(join(T1_DIR, shot.file));
      expect(bytes.length).toBe(shot.bytes);
      expect(pngSize(bytes)).toEqual({ width: shot.width, height: shot.height });
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(shot.sha256);
      expect(t1Readme).toContain(shot.file);
      expect(t1Readme).toContain(shot.sha256);
    }
  });
});

describe('evidence/plan-1134 t0-first-screen main-reachable evidence guard', () => {
  it('commits only the expected files', () => {
    expect(readdirSync(T0_DIR).sort()).toEqual(T0_FILES);
  });

  it('pins the reachable Before and After squash commits in report, README and script', () => {
    expect(t0Report.beforeCommit).toBe(T0_BEFORE_COMMIT);
    expect(t0Report.afterCommit).toBe(T0_AFTER_COMMIT);
    expect(t0Report.beforeProductTreeSha256).toBe(T0_BEFORE_TREE_SHA256);
    expect(t0Report.afterProductTreeSha256).toBe(T0_AFTER_TREE_SHA256);
    expect(t0Report.captures).toHaveLength(T0_SHOTS.length);

    expect(t0Script).toContain(`BEFORE_COMMIT = '${T0_BEFORE_COMMIT}'`);
    expect(t0Script).toContain(`PINNED_AFTER_COMMIT = '${T0_AFTER_COMMIT}'`);
    expect(t0Script).not.toContain(T0_HISTORICAL_AFTER_COMMIT);

    expect(t0Readme).toContain(T0_BEFORE_COMMIT);
    expect(t0Readme).toContain(T0_AFTER_COMMIT);
    expect(t0Readme).toContain(T0_BEFORE_TREE_SHA256);
    expect(t0Readme).toContain(T0_AFTER_TREE_SHA256);
    expect(t0Readme).toContain(T0_HISTORICAL_AFTER_SHORT);
    expect(t0Readme).toContain(`--after-commit ${T0_AFTER_COMMIT}`);
  });

  it(
    'keeps every README reproduction pin reachable from origin/main',
    () => {
      expect(t0Readme).not.toContain(`git archive ${T0_HISTORICAL_AFTER_COMMIT}`);
      expect(t0Readme).not.toContain(
        `--after-commit ${T0_HISTORICAL_AFTER_COMMIT}`,
      );
      assertReachablePins(t0Readme, [T0_BEFORE_COMMIT, T0_AFTER_COMMIT]);
    },
    README_PIN_CASE_TIMEOUT_MS,
  );

  it('matches every t0 PNG signature, IHDR size, byte length, sha256 and report row', () => {
    for (const shot of T0_SHOTS) {
      const row = t0Report.captures.find(
        (candidate) =>
          candidate.file === `evidence/plan-1134/t0-first-screen/${shot.file}`,
      );
      expect(row, shot.file).toBeDefined();
      expect(row?.phase).toBe(shot.phase);
      expect(row?.viewport).toBe(shot.viewport);
      expect(row?.png).toEqual({ width: shot.width, height: shot.height });
      expect(row?.sha256).toBe(shot.sha256);

      const bytes = readFileSync(join(T0_DIR, shot.file));
      expect(bytes.length).toBe(shot.bytes);
      expect(pngSize(bytes)).toEqual({ width: shot.width, height: shot.height });
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(shot.sha256);
      expect(t0Readme).toContain(shot.file);
      expect(t0Readme).toContain(shot.sha256);
    }
  });
});

describe('evidence/plan-1134 t1 capture runtime guards', () => {
  it(
    'rejects a missing, malformed or different --after-commit before preparing trees',
    () => {
      const missing = spawnT1Capture([]);
      expect(missing.status, missing.stderr).not.toBe(0);
      expect(missing.stderr).toContain('--after-commit <40-hex sha> is mandatory');
      expect(missing.stderr).toContain('main-reachable');

      const malformed = spawnT1Capture(['--after-commit', 'deadbeef']);
      expect(malformed.status, malformed.stderr).not.toBe(0);
      expect(malformed.stderr).toContain('--after-commit <40-hex sha> is mandatory');

      for (const wrong of [T1_HISTORICAL_AFTER_COMMIT, '1'.repeat(40)]) {
        const result = spawnT1Capture(['--after-commit', wrong]);
        expect(result.status, result.stderr).not.toBe(0);
        expect(result.stderr).toContain(
          `--after-commit must equal the main-reachable After baseline ${T1_BEFORE_COMMIT}`,
        );
        expect(result.stderr).toContain(wrong);
        expect(result.stderr).toContain('is not a reachable product pin');
      }
    },
    120_000,
  );

  it(
    'rejects a drifted Before tree with the product-tree digest error',
    () => {
      const beforeRoot = mkdtempSync(join(tmpdir(), 'plan-1134-drift-before-'));
      const afterRoot = mkdtempSync(join(tmpdir(), 'plan-1134-drift-after-'));
      try {
        writeMinimalProductTree(beforeRoot);
        writeOriginMarker(beforeRoot, T1_BEFORE_COMMIT);
        const result = spawnT1Capture([
          '--after-commit',
          T1_BEFORE_COMMIT,
          '--before-root',
          beforeRoot,
          '--after-root',
          afterRoot,
        ]);
        expect(result.status, result.stderr).not.toBe(0);
        expect(result.stderr).toContain(
          `Before tree ${beforeRoot} product tree digest`,
        );
        expect(result.stderr).toContain(T1_BEFORE_TREE_SHA256);
        expect(result.stderr).toContain('re-extract the pinned archive.');
      } finally {
        rmSync(beforeRoot, { recursive: true, force: true });
        rmSync(afterRoot, { recursive: true, force: true });
      }
    },
    120_000,
  );

  it.skipIf(!archiveIsLocal(T1_BEFORE_COMMIT))(
    'rejects an unpatched After tree and names the patch command',
    () => {
      const beforeRoot = mkdtempSync(join(tmpdir(), 'plan-1134-valid-before-'));
      const afterRoot = mkdtempSync(join(tmpdir(), 'plan-1134-drift-after-'));
      try {
        const extracted = spawnSync(
          'sh',
          [
            '-c',
            `git archive ${T1_BEFORE_COMMIT} | tar -x -C ${JSON.stringify(beforeRoot)}`,
          ],
          { cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: GIT_ENV },
        );
        expect(extracted.status, extracted.stderr).toBe(0);
        writeOriginMarker(beforeRoot, T1_BEFORE_COMMIT);
        writeMinimalProductTree(afterRoot);
        writeOriginMarker(afterRoot, T1_AFTER_COMMIT);
        const result = spawnT1Capture(
          [
            '--after-commit',
            T1_AFTER_COMMIT,
            '--before-root',
            beforeRoot,
            '--after-root',
            afterRoot,
          ],
          180_000,
        );
        expect(result.status, result.stderr).not.toBe(0);
        expect(result.stderr).toContain(
          `After tree ${afterRoot} product tree digest`,
        );
        expect(result.stderr).toContain(T1_AFTER_TREE_SHA256);
        expect(result.stderr).toContain(
          `apply ${T1_AFTER_PATCH} to the ${T1_BEFORE_COMMIT.slice(0, 8)} archive.`,
        );
      } finally {
        rmSync(beforeRoot, { recursive: true, force: true });
        rmSync(afterRoot, { recursive: true, force: true });
      }
    },
    180_000,
  );
});

const ARCHIVE_PREPARABLE =
  archiveIsLocal(T1_BEFORE_COMMIT) &&
  archiveIsLocal(T0_BEFORE_COMMIT) &&
  archiveIsLocal(T0_AFTER_COMMIT);

describe('evidence/plan-1134 archive parity', () => {
  it.skipIf(!ARCHIVE_PREPARABLE)(
    'rebuilds both pinned t1 trees and both t0 trees from origin/main history',
    () => {
      for (const lane of [
        {
          name: 't1-before',
          commit: T1_BEFORE_COMMIT,
          patch: false,
          expected: T1_BEFORE_TREE_SHA256,
        },
        {
          name: 't1-after',
          commit: T1_AFTER_COMMIT,
          patch: true,
          expected: T1_AFTER_TREE_SHA256,
        },
        {
          name: 't0-before',
          commit: T0_BEFORE_COMMIT,
          patch: false,
          expected: T0_BEFORE_TREE_SHA256,
        },
        {
          name: 't0-after',
          commit: T0_AFTER_COMMIT,
          patch: false,
          expected: T0_AFTER_TREE_SHA256,
        },
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1134-${lane.name}-`));
        try {
          const extracted = spawnSync(
            'sh',
            ['-c', `git archive ${lane.commit} | tar -x -C ${JSON.stringify(root)}`],
            { cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: GIT_ENV },
          );
          expect(extracted.status, extracted.stderr).toBe(0);
          if (lane.patch) {
            const applied = spawnSync(
              'git',
              ['apply', '--unidiff-zero', join(T1_DIR, 'after-product.patch')],
              { cwd: root, encoding: 'utf8', timeout: 60_000, env: GIT_ENV },
            );
            expect(applied.status, applied.stderr).toBe(0);
          }
          expect(computeProductTreeDigest(root).sha256, lane.name).toBe(
            lane.expected,
          );
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    240_000,
  );
});
