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
 * Explicit budget for the README reproduction-pin guard: the shared
 * reachability helper runs several synchronous git commands per pin against
 * the complete history, which can exceed the Vitest default on a loaded host.
 * The helper's own child git timeouts are unchanged; this only relaxes how
 * long the case waits.
 */
const README_PIN_CASE_TIMEOUT_MS = 60_000;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1093-fix-0';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const FAILURE_SCRIPT_PATH = join(EVIDENCE_DIR, 'capture-failure.mjs');
const SETTLEMENT_SCRIPT_PATH = join(EVIDENCE_DIR, 'capture-settlement.mjs');
const PATCH_PATH = join(EVIDENCE_DIR, 'before-failure-product.patch');

const BEFORE_COMMIT = '44ea81c0f1f44f0050869fa7f5dcbee9ceb92ba4';
const AFTER_COMMIT = '741ff8093a240144ced5109632bc9dcf5fc8088b';
const HISTORICAL_BEFORE_COMMIT = 'e0c36883ff0544fda0d8f7e9473effa7aef8accd';
const HISTORICAL_AFTER_COMMIT = '45d59aa89026830334efc3a54959e78dc141197d';
const BEFORE_TREE_SHA256 =
  'cecdbdcc29ca3ddae81a0215fc4628454223475554c846087782bee59464dcc4';
const FAILURE_TREE_SHA256 =
  'c7d5628910a0655d381337981d5f583777b21add66e90c4a35e83bd45a98dfe4';
const AFTER_TREE_SHA256 =
  '3707f878a5bce53ec1cc1391743825ca43e8b8088018a047b21127560a0700e9';
const PATCH_SHA256 =
  'd63bff33aba9474876e22e172120b41d01a4963bd209144e08ac832e4ded8a1b';
const TREE_FILE_COUNT = 146;
const PNG_SIGNATURE = '89504e470d0a1a0a';

const SHOTS = [
  {
    file: 'before-settlement-1280x800.png',
    width: 1280,
    height: 800,
    sha256: '14ac3566d7ecc90d4a41c2b27b4680e2e949211affc440aec3daae1b1d3d409b',
  },
  {
    file: 'after-settlement-1280x800.png',
    width: 1280,
    height: 800,
    sha256: 'd93c25e815afca8b88f4d5c5d56a3ab97210a1681c9402842918b09328dce0c2',
  },
  {
    file: 'before-1280x800.png',
    width: 1280,
    height: 800,
    sha256: 'a050ec5251a5d16bf5a1bcff4e54236f9d732744147bf5ea8059fe40073f1e29',
  },
  {
    file: 'after-1280x800.png',
    width: 1280,
    height: 800,
    sha256: '484cc6fa5c3921261640472223727dce9eee8d1c71b84eb27bf178283f780edd',
  },
] as const;

const EXPECTED_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'before-failure-product.patch',
  'capture-failure.mjs',
  'capture-settlement.mjs',
  'harness.html',
  'harness.ts',
].sort();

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

const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  [BEFORE_COMMIT, AFTER_COMMIT].every(
    (commit) =>
      checkEvidenceReproPin(commit, { root: ROOT }).status === 'reachable' &&
      archiveIsLocal(commit),
  );

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const readme = readFileSync(README_PATH, 'utf8');
const failureScript = readFileSync(FAILURE_SCRIPT_PATH, 'utf8');
const settlementScript = readFileSync(SETTLEMENT_SCRIPT_PATH, 'utf8');

describe('evidence/plan-1093-fix-0 provenance', () => {
  it('commits the expected files and keeps every PNG dimension and sha256', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(existsSync(PATCH_PATH)).toBe(true);
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngSize(bytes), `${shot.file} IHDR size`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      expect(readme, `README records ${shot.file}`).toContain(shot.file);
      expect(readme, `README records ${shot.file} sha256`).toContain(shot.sha256);
    }
    expect(readme).not.toMatch(/capture-report\.json/);
  });

  it(
    'keeps every README reproduction pin reachable from origin/main',
    () => {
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
        HISTORICAL_BEFORE_COMMIT,
        HISTORICAL_AFTER_COMMIT,
      ]) {
        expect(readme).not.toContain(`git archive ${historical}`);
        expect(readme).not.toContain(`--after-commit ${historical}`);
      }
      expect(readme).toContain(FAILURE_TREE_SHA256);
      expect(readme).toContain(BEFORE_TREE_SHA256);
      expect(readme).toContain(AFTER_TREE_SHA256);
      expect(readme).toContain(PATCH_SHA256);
      expect(readme).toContain('before-failure-product.patch');
      expect(readme).toContain(String(TREE_FILE_COUNT));
    },
    README_PIN_CASE_TIMEOUT_MS,
  );

  it('pins the main-reachable scripts and never builds the current checkout as After', () => {
    for (const [name, script] of [
      ['capture-failure.mjs', failureScript],
      ['capture-settlement.mjs', settlementScript],
    ] as const) {
      for (const literal of [
        `const BEFORE_BASE_COMMIT = '${BEFORE_COMMIT}';`,
        `const AFTER_COMMIT = '${AFTER_COMMIT}';`,
        AFTER_TREE_SHA256,
        `const TREE_FILE_COUNT = ${TREE_FILE_COUNT};`,
        "argumentValue('--after-root', '.plan/plan-1093-after')",
        "capture('after', AFTER_ROOT, browser)",
        'verifyTree(BEFORE_ROOT',
        'verifyTree(AFTER_ROOT',
      ]) {
        expect(script, `${name} missing ${literal}`).toContain(literal);
      }
      expect(script, `${name} must not capture the current checkout as After`).not.toContain(
        "capture('after', CAPTURE_REPO_ROOT, browser)",
      );
      expect(script).not.toContain(`'${HISTORICAL_BEFORE_COMMIT}'`);
      expect(script).not.toContain(`'${HISTORICAL_AFTER_COMMIT}'`);
    }
    expect(failureScript).toContain(FAILURE_TREE_SHA256);
    expect(settlementScript).toContain(BEFORE_TREE_SHA256);
    expect(failureScript).toContain('.ghost-link-action__button[hidden]');
    expect(settlementScript).toContain('GHOST_LINK_MAX_CODE_LENGTH = 8192');
    expect(settlementScript).toContain('GHOST_LINK_MAX_CODE_LENGTH = 32768');
  });

  it('commits the reproducible failure-before patch with its recorded sha256', () => {
    const bytes = readFileSync(PATCH_PATH);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(PATCH_SHA256);
  });

  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'rebuilds the three pinned product trees from origin/main and the patch',
    () => {
      for (const [lane, commit, patch, expectedSha, expectedCount] of [
        ['settlement-before', BEFORE_COMMIT, null, BEFORE_TREE_SHA256, TREE_FILE_COUNT],
        ['failure-before', BEFORE_COMMIT, PATCH_PATH, FAILURE_TREE_SHA256, TREE_FILE_COUNT],
        ['after', AFTER_COMMIT, null, AFTER_TREE_SHA256, TREE_FILE_COUNT],
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1093-${lane}-`));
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
          if (patch !== null) {
            const applied = spawnSync('git', ['apply', patch], {
              cwd: root,
              encoding: 'utf8',
              timeout: 120_000,
              env: GIT_ENV,
            });
            expect(
              applied.status,
              `${lane} git apply ${PATCH_PATH} failed: ${applied.stderr ?? ''}`,
            ).toBe(0);
          }
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, `${lane} product tree`).toBe(expectedSha);
          expect(Object.keys(tree.files), `${lane} product file count`).toHaveLength(
            expectedCount,
          );
          if (lane === 'failure-before') {
            const css = readFileSync(
              join(root, 'src/games/ghost-link-action.css'),
              'utf8',
            );
            expect(css).not.toMatch(
              /\.ghost-link-action__button\[hidden\]\s*\{[^}]*display:\s*none/,
            );
          }
          if (lane === 'after') {
            const css = readFileSync(
              join(root, 'src/games/ghost-link-action.css'),
              'utf8',
            );
            expect(css).toContain('.ghost-link-action__button[hidden]');
            const link = readFileSync(
              join(root, 'src/share/ghost-link.ts'),
              'utf8',
            );
            expect(link).toContain('GHOST_LINK_MAX_CODE_LENGTH = 32768');
          }
          if (lane === 'settlement-before') {
            const link = readFileSync(
              join(root, 'src/share/ghost-link.ts'),
              'utf8',
            );
            expect(link).toContain('GHOST_LINK_MAX_CODE_LENGTH = 8192');
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    120_000,
  );
});
