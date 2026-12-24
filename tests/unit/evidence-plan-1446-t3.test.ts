import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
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
 * Explicit Vitest budget for the README reproduction-pin guard: the shared
 * reachability helper spawns several git commands per pin, which can exceed
 * Vitest's 5000ms default on a loaded host. The helper's own child-process
 * timeouts are unchanged.
 */
const README_PIN_CASE_TIMEOUT_MS = 60_000;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence/plan-1446-t3');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const PATCH_PATH = join(EVIDENCE_DIR, 'after-product.patch');
const PNG_SIGNATURE = '89504e470d0a1a0a';
const BEFORE_COMMIT = 'ba82b0f4802a8f6ea3b0140f5741535a76c015d7';
const BEFORE_SHORT = 'ba82b0f4';
const AFTER_COMMIT = BEFORE_COMMIT;
const AFTER_PATCH = 'evidence/plan-1446-t3/after-product.patch';
const AFTER_PATCH_SHA256 =
  '5483060e492bcc62342bd7ba2a1ad7f8b481c3a11ed555d7daa4b51b177b7aba';
const HISTORICAL_AFTER_COMMIT = '9d64686530d6a28732ed4ee2f9fd32886c866c79';
const HISTORICAL_AFTER_SHORT = '9d646865';
const BEFORE_CSS_SHA256 =
  '940adb6e8bde113b0d56fd6d39db23f70d951669c5f275b03e564ad392eecd99';
const AFTER_CSS_SHA256 =
  '6fb77295dd17f9e99346cad7f1c32001879eeb5bc06a2fcd1a5ab0549608d9de';
const BEFORE_PRODUCT_TREE_SHA256 =
  'd3924349a826a86fc1f2a7641e5cb4846c03eb46040e8a0d5945d9867ce6c6cf';
const AFTER_PRODUCT_TREE_SHA256 =
  '39c5b519ea0703d2a0204a599d6d6bf6a0dfddb34892cf61d42e259c95297a27';
const EXPECTED_FILES = ["README.md", "after-1024x768.png", "after-1280x720.png", "after-320x640.png", "after-667x375-scrolled.png", "after-667x375.png", "after-768x640.png", "after-844x390.png", "after-861x800.png", "after-product.patch", "before-1024x768.png", "before-1280x720.png", "before-320x640.png", "before-667x375.png", "before-768x640.png", "before-844x390.png", "before-861x800.png", "capture-report.json", "capture.mjs"];

interface Shot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
}

interface ReportRow {
  readonly file: string;
  readonly phase: string;
  readonly viewport: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
}

interface CaptureReport {
  readonly baselineCommit: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterPatch: string;
  readonly afterPatchSha256: string;
  readonly provenance: {
    readonly before: { readonly commit: string; readonly short: string; readonly tetrisCssSha256: string };
    readonly after: { readonly commit: string; readonly short: string; readonly tetrisCssSha256: string };
  };
  readonly captures: readonly ReportRow[];
}

const SHOTS: readonly Shot[] = [
  {
    "file": "after-1024x768.png",
    "phase": "after",
    "viewport": "1024x768",
    "width": 1024,
    "height": 768,
    "bytes": 353978,
    "sha256": "534a1e65a4f61c653446026ab1e04aadf29ffbc5fcb358290db75e4753d1cd71"
  },
  {
    "file": "after-1280x720.png",
    "phase": "after",
    "viewport": "1280x720",
    "width": 1280,
    "height": 720,
    "bytes": 379731,
    "sha256": "a8ce0c841f17663313718f903dec972cf25774d947be47a771e4f2d0d90056b9"
  },
  {
    "file": "after-320x640.png",
    "phase": "after",
    "viewport": "320x640",
    "width": 320,
    "height": 640,
    "bytes": 124122,
    "sha256": "f7ec5a1226679fe3f98bc212019c3f64d8900a9d48defe5f972e24362c0d7a70"
  },
  {
    "file": "after-667x375-scrolled.png",
    "phase": "after",
    "viewport": "667x375",
    "width": 667,
    "height": 375,
    "bytes": 149175,
    "sha256": "050df638a15b402dbb64b5b07ba0826f96177a6167630ae99791cfcbc3f5b7bb"
  },
  {
    "file": "after-667x375.png",
    "phase": "after",
    "viewport": "667x375",
    "width": 667,
    "height": 375,
    "bytes": 146825,
    "sha256": "8a5f0d20d209f7a0ab8e85c8c9a56faac811f905aa3eb3309fdbfa43d9d942b0"
  },
  {
    "file": "after-768x640.png",
    "phase": "after",
    "viewport": "768x640",
    "width": 768,
    "height": 640,
    "bytes": 234528,
    "sha256": "d8b07269be257a7bcbc70394a18d67cf2347f8311b33b4a06f93df4053a85f94"
  },
  {
    "file": "after-844x390.png",
    "phase": "after",
    "viewport": "844x390",
    "width": 844,
    "height": 390,
    "bytes": 182104,
    "sha256": "8cf270eb07ac0d37edb24e450c07832635752d5b9c7f03ed482f41791009f24a"
  },
  {
    "file": "after-861x800.png",
    "phase": "after",
    "viewport": "861x800",
    "width": 861,
    "height": 800,
    "bytes": 321741,
    "sha256": "c51ddd8849931e865ef5296d5601bfec7f65589dee7037927783b08defb3a08a"
  },
  {
    "file": "before-1024x768.png",
    "phase": "before",
    "viewport": "1024x768",
    "width": 1024,
    "height": 768,
    "bytes": 271694,
    "sha256": "91138d12a13c70275cd381bb3d1c657cd8abcae73a2d508cc9a5dc47b1205560"
  },
  {
    "file": "before-1280x720.png",
    "phase": "before",
    "viewport": "1280x720",
    "width": 1280,
    "height": 720,
    "bytes": 379731,
    "sha256": "a8ce0c841f17663313718f903dec972cf25774d947be47a771e4f2d0d90056b9"
  },
  {
    "file": "before-320x640.png",
    "phase": "before",
    "viewport": "320x640",
    "width": 320,
    "height": 640,
    "bytes": 124122,
    "sha256": "f7ec5a1226679fe3f98bc212019c3f64d8900a9d48defe5f972e24362c0d7a70"
  },
  {
    "file": "before-667x375.png",
    "phase": "before",
    "viewport": "667x375",
    "width": 667,
    "height": 375,
    "bytes": 146825,
    "sha256": "8a5f0d20d209f7a0ab8e85c8c9a56faac811f905aa3eb3309fdbfa43d9d942b0"
  },
  {
    "file": "before-768x640.png",
    "phase": "before",
    "viewport": "768x640",
    "width": 768,
    "height": 640,
    "bytes": 234528,
    "sha256": "d8b07269be257a7bcbc70394a18d67cf2347f8311b33b4a06f93df4053a85f94"
  },
  {
    "file": "before-844x390.png",
    "phase": "before",
    "viewport": "844x390",
    "width": 844,
    "height": 390,
    "bytes": 182104,
    "sha256": "8cf270eb07ac0d37edb24e450c07832635752d5b9c7f03ed482f41791009f24a"
  },
  {
    "file": "before-861x800.png",
    "phase": "before",
    "viewport": "861x800",
    "width": 861,
    "height": 800,
    "bytes": 263792,
    "sha256": "4c318a6920cab8b3bc9b3c1e311fa1bee9f4f9a4604154f0e16fec00fd85e9c6"
  }
];

const readme = readFileSync(README_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const script = readFileSync(SCRIPT_PATH, 'utf8');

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

describe('evidence/plan-1446-t3 main-reachable evidence guard', () => {
  it('commits only the expected evidence files and the reproducible After patch', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(
      createHash('sha256').update(readFileSync(PATCH_PATH)).digest('hex'),
    ).toBe(AFTER_PATCH_SHA256);
  });

  it('pins the reachable baseline and patched After provenance in report, README and script', () => {
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe('ba82b0f4');
    expect(report.afterPatch).toBe(AFTER_PATCH);
    expect(report.afterPatchSha256).toBe(AFTER_PATCH_SHA256);
    expect(report.provenance.before).toEqual({
      commit: BEFORE_COMMIT,
      short: 'ba82b0f4',
      tetrisCssSha256: BEFORE_CSS_SHA256,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_COMMIT,
      short: 'ba82b0f4',
      tetrisCssSha256: AFTER_CSS_SHA256,
    });
    expect(report.captures).toHaveLength(SHOTS.length);

    expect(script).toContain(`BEFORE_COMMIT = '${BEFORE_COMMIT}'`);
    expect(script).toContain('const AFTER_COMMIT = BEFORE_COMMIT;');
    expect(script).toContain(`AFTER_PATCH = '${AFTER_PATCH}'`);
    expect(script).toContain(AFTER_PATCH_SHA256);
    expect(script).toContain(BEFORE_CSS_SHA256);
    expect(script).toContain(AFTER_CSS_SHA256);
    expect(script).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(script).not.toContain('git archive 9d646865');

    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_PATCH);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    expect(readme).toContain(HISTORICAL_AFTER_SHORT);
    expect(readme).toContain(BEFORE_CSS_SHA256);
    expect(readme).toContain(AFTER_CSS_SHA256);
    expect(readme).toContain(
      `git apply --unidiff-zero --directory=.plan/plan-1446-t3-after ${AFTER_PATCH}`,
    );
  });

  it('keeps every README reproduction pin reachable from origin/main', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([BEFORE_SHORT]);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
  }, README_PIN_CASE_TIMEOUT_MS);

  it('matches every PNG signature, IHDR size, byte length, sha256 and report row', () => {
    for (const shot of SHOTS) {
      const row = report.captures.find((candidate) => candidate.file === shot.file);
      expect(row, shot.file).toBeDefined();
      expect(row?.phase).toBe(shot.phase);
      expect(row?.viewport).toBe(shot.viewport);
      expect(row?.png).toEqual({ width: shot.width, height: shot.height });
      expect(row?.bytes).toBe(shot.bytes);
      expect(row?.sha256).toBe(shot.sha256);

      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(bytes.length).toBe(shot.bytes);
      expect(pngSize(bytes)).toEqual({ width: shot.width, height: shot.height });
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(shot.sha256);
      expect(readme).toContain(shot.file);
      expect(readme).toContain(`](./${shot.file})`);
    }
  });

  it.skipIf(!archiveIsLocal(BEFORE_COMMIT))(
    'rebuilds the pinned Before and patch-reconstructed After product trees',
    () => {
      for (const lane of [
        { name: 'before', patch: false, expected: BEFORE_PRODUCT_TREE_SHA256 },
        { name: 'after', patch: true, expected: AFTER_PRODUCT_TREE_SHA256 },
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1446-t3-${lane.name}-`));
        try {
          const extracted = spawnSync(
            'sh',
            ['-c', `git archive ${BEFORE_COMMIT} | tar -x -C ${JSON.stringify(root)}`],
            { cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: GIT_ENV },
          );
          expect(extracted.status, extracted.stderr).toBe(0);
          if (lane.patch) {
            const applied = spawnSync(
              'git',
              ['apply', '--unidiff-zero', PATCH_PATH],
              { cwd: root, encoding: 'utf8', timeout: 60_000, env: GIT_ENV },
            );
            expect(applied.status, applied.stderr).toBe(0);
            expect(
              createHash('sha256')
                .update(readFileSync(join(root, 'src/games/tetris/tetris.css')))
                .digest('hex'),
            ).toBe(AFTER_CSS_SHA256);
          }
          expect(computeProductTreeDigest(root).sha256).toBe(lane.expected);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    180_000,
  );
});
