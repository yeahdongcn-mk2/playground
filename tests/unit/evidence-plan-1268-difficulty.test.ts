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
const EVIDENCE_RELATIVE = 'evidence/plan-1268-difficulty';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BEFORE_COMMIT = '3b556a49ab49dde302585df575a463c64077b802';
const AFTER_COMMIT = '65f6c0117955b36accf62132076aabb1d0004645';
const HISTORICAL_AFTER_COMMIT = '3e1a653e8d4ce80a14db7c348ef771db841ef254';
const BEFORE_TREE_SHA256 =
  '5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f';
const AFTER_TREE_SHA256 =
  '0f85cd18c0516239643186c4ef1e0f11f63844b66e6de1e324af975548d86a14';
const BEFORE_FILE_COUNT = 151;
const AFTER_FILE_COUNT = 156;
const PNG_SIGNATURE = '89504e470d0a1a0a';

const SHOTS = [
  ['before', 'snake', '1440x1000', '24b8b617b0717693f4230f960c37378cd049306f9afe57ff44a5dbd3294f1773'],
  ['before', 'snake', '320x640', 'e9b7257e7e79edbc9b4ea33ab44c0b171c7791531435252278ed360e28326f86'],
  ['before', '2048', '1440x1000', 'a1c0ac7724697e5cbf1c3a07d91a3c3788d05de0c9fcd191e3daec5a595a98d9'],
  ['before', '2048', '320x640', 'cde738883ae77e6a7cc061e5505edd935a97c9786fa3253c3a68f38b632b5481'],
  ['after', 'snake', '1440x1000', '0e4d83c5453a2636ba231a6019dfb34104c5e73f524b0ddd26e25748adf48f76'],
  ['after', 'snake', '320x640', 'b2fa7da84878a0cacc7f362fa478720ee6a916e2a257c46a592adacb6a72d3cd'],
  ['after', '2048', '1440x1000', '004bdafbd0a3578dff65268e4a9fefaa7c23eb26ede5195499b669b00b380c34'],
  ['after', '2048', '320x640', '747c9fb5848a66f21a7327d4410cf719a349fa76bc9cd3b00bc5417e0f7e2164'],
] as const;

const EXPECTED_FILES = [
  ...SHOTS.map(
    ([phase, game, viewport]) =>
      `${phase}-${game}-difficulty-${viewport}.png`,
  ),
  'README.md',
  'capture-report.json',
  'capture.mjs',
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

const readme = readFileSync(README_PATH, 'utf8');
const script = readFileSync(SCRIPT_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as {
  beforeCommit?: { commit?: string; sha256?: string; fileCount?: number };
  afterCommit?: { commit?: string; sha256?: string; fileCount?: number };
  captures?: Array<{
    phase?: string;
    game?: string;
    viewport?: string;
    file?: string;
    width?: number;
    height?: number;
    sha256?: string;
  }>;
};

describe('evidence/plan-1268-difficulty guard', () => {
  it('commits the expected files and keeps every PNG dimension and sha256', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    const captures = report.captures ?? [];
    expect(captures).toHaveLength(SHOTS.length);
    for (const [phase, game, viewport, sha256] of SHOTS) {
      const file = `${phase}-${game}-difficulty-${viewport}.png`;
      const bytes = readFileSync(join(EVIDENCE_DIR, file));
      expect(bytes.subarray(0, 8).toString('hex'), `${file} signature`).toBe(
        PNG_SIGNATURE,
      );
      const [width, height] = viewport.split('x').map(Number);
      expect(bytes.readUInt32BE(16), `${file} width`).toBe(width);
      expect(bytes.readUInt32BE(20), `${file} height`).toBe(height);
      expect(createHash('sha256').update(bytes).digest('hex'), `${file} sha256`).toBe(
        sha256,
      );
      const capture = captures.find(
        (entry) =>
          entry.phase === phase &&
          entry.game === game &&
          entry.viewport === viewport,
      );
      expect(capture, `${file} report entry`).toBeDefined();
      expect(capture?.file).toBe(`${EVIDENCE_RELATIVE}/${file}`);
      expect(capture?.width).toBe(width);
      expect(capture?.height).toBe(height);
      expect(capture?.sha256).toBe(sha256);
      expect(readme).toContain(file);
      expect(readme).toContain(sha256);
    }
  });

  it('records the main-reachable pinned trees in the report and script', () => {
    expect(report.beforeCommit).toEqual({
      commit: BEFORE_COMMIT,
      sha256: BEFORE_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    });
    expect(report.afterCommit).toEqual({
      commit: AFTER_COMMIT,
      sha256: AFTER_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    for (const literal of [
      `const BEFORE_COMMIT = '${BEFORE_COMMIT}';`,
      `const AFTER_COMMIT = '${AFTER_COMMIT}';`,
      BEFORE_TREE_SHA256,
      AFTER_TREE_SHA256,
      `const BEFORE_FILE_COUNT = ${BEFORE_FILE_COUNT};`,
      `const AFTER_FILE_COUNT = ${AFTER_FILE_COUNT};`,
    ]) {
      expect(script, `capture.mjs missing ${literal}`).toContain(literal);
    }
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(BEFORE_TREE_SHA256);
    expect(readme).toContain(AFTER_TREE_SHA256);
    expect(readme).toContain(String(BEFORE_FILE_COUNT));
    expect(readme).toContain(String(AFTER_FILE_COUNT));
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
      expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
      expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
      expect(script).not.toContain(
        `const AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}';`,
      );
      expect(readme).toContain('3e1a653e8d4ce80a14db7c348ef771db841ef254');
      expect(report.afterCommit?.commit).not.toBe(HISTORICAL_AFTER_COMMIT);
    },
    README_PIN_CASE_TIMEOUT_MS,
  );

  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'rebuilds both pinned product trees from origin/main',
    () => {
      for (const [lane, commit, expectedSha, expectedCount, hasDifficulty] of [
        ['before', BEFORE_COMMIT, BEFORE_TREE_SHA256, BEFORE_FILE_COUNT, false],
        ['after', AFTER_COMMIT, AFTER_TREE_SHA256, AFTER_FILE_COUNT, true],
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1268-${lane}-`));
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
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, `${lane} product tree`).toBe(expectedSha);
          expect(Object.keys(tree.files), `${lane} product file count`).toHaveLength(
            expectedCount,
          );
          for (const game of ['snake', '2048']) {
            const difficulty = join(
              root,
              'src/games',
              game,
              'difficulty.ts',
            );
            expect(
              existsSync(difficulty),
              `${lane} ${game} difficulty.ts`,
            ).toBe(hasDifficulty);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    120_000,
  );
});
