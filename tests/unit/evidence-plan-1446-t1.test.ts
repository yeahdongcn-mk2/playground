import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  AFTER_FILE_COUNT,
  AFTER_PATCH,
  AFTER_PATCH_SHA256,
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_SHORT,
  AFTER_PRODUCT_TREE_SHA256,
  BEFORE_FILE_COUNT,
  BEFORE_PRODUCT_COMMIT,
  BEFORE_PRODUCT_SHORT,
  BEFORE_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertAfterProductTree,
  computeProductTreeDigest,
  digestProductTreeFiles,
} from '../../evidence/plan-1446-t1/provenance.mjs';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Explicit Vitest budget for the README reproduction-pin guard: the shared
 * reachability helper spawns several git commands per pin, which can exceed
 * Vitest's 5000ms default on a loaded host. The helper's own child-process
 * timeouts are unchanged.
 */
const README_PIN_CASE_TIMEOUT_MS = 60_000;

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

interface LayoutOverlay {
  readonly position: string;
  readonly zIndex: string;
  readonly numericZIndex: number | null;
  readonly headerZIndex: number | null;
  readonly stageClippedCard: boolean;
  readonly card: Rect | null;
  readonly rect: Rect | null;
}

interface Layout {
  readonly overlay: LayoutOverlay;
}

interface ReachButton {
  readonly testid: string;
  readonly text: string;
  readonly visibleHeight: number;
  readonly height: number;
  readonly inViewport: boolean;
  readonly covered: boolean;
}

interface Reachability {
  readonly maxScroll: number;
  readonly canScroll: boolean;
  readonly buttons: readonly ReachButton[];
}

interface Capture {
  readonly file: string;
  readonly phase: string;
  readonly state: string;
  readonly viewport: string;
  readonly viewportPx: { readonly width: number; readonly height: number };
  readonly scrolled: boolean;
  readonly scrollTop?: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly string[];
  readonly layout?: Layout;
  readonly reachability?: Reachability;
}

interface ProvenanceLane {
  readonly commit: string;
  readonly sha256: string;
  readonly fileCount: number;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly title: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly afterPatch: string;
  readonly afterPatchSha256: string;
  readonly provenance: {
    readonly before: ProvenanceLane;
    readonly after: ProvenanceLane;
    readonly productTreeRoots: readonly string[];
  };
  readonly afterBuildTree: {
    readonly root: string;
    readonly productTreeSha256: string;
    readonly fileCount: number;
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly dpr: number;
    readonly platform: string;
    readonly expectedPlatform: string;
    readonly imageRepository: string;
    readonly imageTag: string;
    readonly imageDigest: string;
    readonly browserVersion: string;
    readonly theme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly scenario: {
    readonly theme: string;
    readonly progressStorageKey: string;
    readonly seededProgress: { readonly plays: { readonly breakout: number } };
    readonly viewports: readonly {
      readonly name: string;
      readonly width: number;
      readonly height: number;
    }[];
    readonly states: readonly { readonly id: string }[];
  };
  readonly captures: readonly Capture[];
}

interface ExpectedShot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly state: 'levelclear' | 'gameover';
  readonly viewport: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly scrolled: boolean;
}

const HISTORICAL_AFTER_COMMIT = '4b1cee9b99ed03fc8ae1d4177b067b2a96b09610';
const HISTORICAL_AFTER_SHORT = '4b1cee9b';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1446-t1';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const DOCS_SCREENSHOTS_README_PATH = join(
  ROOT,
  'docs',
  'screenshots',
  'README.md',
);
const CAPTURE_COMMAND = `npm run screenshots:container -- ${EVIDENCE_RELATIVE}/capture.mjs`;
const SOURCE_INDEX_HEADING =
  '## 打砖块终局结算遮罩 Before/After 来源（Issue #1446 t1 / PR #1467）';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const FIXED_IMAGE_TAG = 'v1.64.1-noble';
const FIXED_IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const VIEWPORT_NAMES = [
  '768x640',
  '667x375',
  '1280x720',
  '1024x768',
  '861x800',
  '1440x1000',
];

const EXPECTED_FILES = [
  "README.md",
  "after-gameover-1024x768.png",
  "after-gameover-1280x720.png",
  "after-gameover-1440x1000.png",
  "after-gameover-667x375-scrolled.png",
  "after-gameover-667x375.png",
  "after-gameover-768x640.png",
  "after-gameover-861x800.png",
  "after-levelclear-1024x768.png",
  "after-levelclear-1280x720.png",
  "after-levelclear-1440x1000.png",
  "after-levelclear-667x375.png",
  "after-levelclear-768x640.png",
  "after-levelclear-861x800.png",
  "after-product-tree.json",
  "after-product.patch",
  "before-gameover-1024x768.png",
  "before-gameover-1280x720.png",
  "before-gameover-1440x1000.png",
  "before-gameover-667x375.png",
  "before-gameover-768x640.png",
  "before-gameover-861x800.png",
  "before-levelclear-1024x768.png",
  "before-levelclear-1280x720.png",
  "before-levelclear-1440x1000.png",
  "before-levelclear-667x375.png",
  "before-levelclear-768x640.png",
  "before-levelclear-861x800.png",
  "before-product-tree.json",
  "capture-report.json",
  "capture.mjs",
  "provenance.d.mts",
  "provenance.mjs"
] as const;

const SHOTS: readonly ExpectedShot[] = [
  {
    "file": "after-gameover-1024x768.png",
    "phase": "after",
    "state": "gameover",
    "viewport": "1024x768",
    "width": 1024,
    "height": 768,
    "bytes": 318617,
    "sha256": "cb44733d9a9ce034660e667a329f3de90cf67b95b60c56bb7a189cce1644fe6e",
    "scrolled": false
  },
  {
    "file": "after-gameover-1280x720.png",
    "phase": "after",
    "state": "gameover",
    "viewport": "1280x720",
    "width": 1280,
    "height": 720,
    "bytes": 349721,
    "sha256": "0100bf69f801dd7ef5c17b8123c45bfe0f6c470a043fd8d8be161ff92972c2d3",
    "scrolled": false
  },
  {
    "file": "after-gameover-1440x1000.png",
    "phase": "after",
    "state": "gameover",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 442462,
    "sha256": "e6eebff97f7c95e79d268a9b1188350d0d122ab4b8dc7d16694d97311b693e66",
    "scrolled": false
  },
  {
    "file": "after-gameover-667x375-scrolled.png",
    "phase": "after",
    "state": "gameover",
    "viewport": "667x375",
    "width": 667,
    "height": 375,
    "bytes": 148840,
    "sha256": "a400d89a401c97e8dea23f031d24deeaa562cce4feae20b3406fe1ffb8f7cae7",
    "scrolled": true
  },
  {
    "file": "after-gameover-667x375.png",
    "phase": "after",
    "state": "gameover",
    "viewport": "667x375",
    "width": 667,
    "height": 375,
    "bytes": 145633,
    "sha256": "de07bd11e1c471473db3b46bddb9936c704c5ed3cafe911226aaf9a086f04507",
    "scrolled": false
  },
  {
    "file": "after-gameover-768x640.png",
    "phase": "after",
    "state": "gameover",
    "viewport": "768x640",
    "width": 768,
    "height": 640,
    "bytes": 223863,
    "sha256": "a1a44f3cc4db91f51c7a077e13c6173e4c4a0791d166fb9120e4a4901df7f197",
    "scrolled": false
  },
  {
    "file": "after-gameover-861x800.png",
    "phase": "after",
    "state": "gameover",
    "viewport": "861x800",
    "width": 861,
    "height": 800,
    "bytes": 284493,
    "sha256": "09b41e85257b3467c671c6966d83ff134ba57f49b404f16847ea4a7ccbbcd544",
    "scrolled": false
  },
  {
    "file": "after-levelclear-1024x768.png",
    "phase": "after",
    "state": "levelclear",
    "viewport": "1024x768",
    "width": 1024,
    "height": 768,
    "bytes": 305883,
    "sha256": "7d2df0d8444c81d39947c1abbd904951fff401eadae9f886adf2feaf63903023",
    "scrolled": false
  },
  {
    "file": "after-levelclear-1280x720.png",
    "phase": "after",
    "state": "levelclear",
    "viewport": "1280x720",
    "width": 1280,
    "height": 720,
    "bytes": 334649,
    "sha256": "a26cdcc33811e7592d60e05f4cf71420aa0c00e1436321d1ce9f4500795d6dd5",
    "scrolled": false
  },
  {
    "file": "after-levelclear-1440x1000.png",
    "phase": "after",
    "state": "levelclear",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 420532,
    "sha256": "3d579db0ce7899f9ece9f05e4f842051bd25674c7e2f0e7bd4db3ff458d92e69",
    "scrolled": false
  },
  {
    "file": "after-levelclear-667x375.png",
    "phase": "after",
    "state": "levelclear",
    "viewport": "667x375",
    "width": 667,
    "height": 375,
    "bytes": 149856,
    "sha256": "dad1cb47da3f6e7c23ac2ebc89069dc693f7f71734186526cd74d6456c21a4f1",
    "scrolled": false
  },
  {
    "file": "after-levelclear-768x640.png",
    "phase": "after",
    "state": "levelclear",
    "viewport": "768x640",
    "width": 768,
    "height": 640,
    "bytes": 217380,
    "sha256": "1ed80b32d2f08eaf2c273620df4f0c12035f6ddf69ee03e951da929b1954c402",
    "scrolled": false
  },
  {
    "file": "after-levelclear-861x800.png",
    "phase": "after",
    "state": "levelclear",
    "viewport": "861x800",
    "width": 861,
    "height": 800,
    "bytes": 272505,
    "sha256": "dfc2ef2b61495b98603a96c1ed9676bf33ae40df936a350013b41ec063e0c7e2",
    "scrolled": false
  },
  {
    "file": "before-gameover-1024x768.png",
    "phase": "before",
    "state": "gameover",
    "viewport": "1024x768",
    "width": 1024,
    "height": 768,
    "bytes": 269105,
    "sha256": "9ff77d0029056461efe2e1c597da27c32c50c0d9ca9461777302df782c784e84",
    "scrolled": false
  },
  {
    "file": "before-gameover-1280x720.png",
    "phase": "before",
    "state": "gameover",
    "viewport": "1280x720",
    "width": 1280,
    "height": 720,
    "bytes": 277672,
    "sha256": "7c38409861d00d46fe29c8d774ce56c965a2236c985ba06ba1028ce744427397",
    "scrolled": false
  },
  {
    "file": "before-gameover-1440x1000.png",
    "phase": "before",
    "state": "gameover",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 366928,
    "sha256": "1bb2440b1a66e995e3d7a69d09729a7c6b82424435c3ea5eaf9f34d9b5cececf",
    "scrolled": false
  },
  {
    "file": "before-gameover-667x375.png",
    "phase": "before",
    "state": "gameover",
    "viewport": "667x375",
    "width": 667,
    "height": 375,
    "bytes": 123365,
    "sha256": "3bb3d91525cf9062ebf265e8364f7b80a102c8828aff39fa7278763672500d6b",
    "scrolled": false
  },
  {
    "file": "before-gameover-768x640.png",
    "phase": "before",
    "state": "gameover",
    "viewport": "768x640",
    "width": 768,
    "height": 640,
    "bytes": 202001,
    "sha256": "adc6d35883bd2bb8a04ed66beffabe959e5489a5bd586604850a7893c3b931de",
    "scrolled": false
  },
  {
    "file": "before-gameover-861x800.png",
    "phase": "before",
    "state": "gameover",
    "viewport": "861x800",
    "width": 861,
    "height": 800,
    "bytes": 256723,
    "sha256": "aca5a516389ab9ec9708f70e93b89624ae17df298a2ea4c79ba319e625fd4e9a",
    "scrolled": false
  },
  {
    "file": "before-levelclear-1024x768.png",
    "phase": "before",
    "state": "levelclear",
    "viewport": "1024x768",
    "width": 1024,
    "height": 768,
    "bytes": 264078,
    "sha256": "16aa9f93f9722de346ae250fd7d8126b259543dc18e4985019ff031d9b2a3798",
    "scrolled": false
  },
  {
    "file": "before-levelclear-1280x720.png",
    "phase": "before",
    "state": "levelclear",
    "viewport": "1280x720",
    "width": 1280,
    "height": 720,
    "bytes": 275577,
    "sha256": "30bd6a6d262bbf57c5fcc883c12d04d955709f5b15a24bd8811164b0071a6588",
    "scrolled": false
  },
  {
    "file": "before-levelclear-1440x1000.png",
    "phase": "before",
    "state": "levelclear",
    "viewport": "1440x1000",
    "width": 1440,
    "height": 1000,
    "bytes": 351821,
    "sha256": "9b2179b33ded3d99e38866cdc1158b08a6c810bf18c7dd11d1f59f105bee288b",
    "scrolled": false
  },
  {
    "file": "before-levelclear-667x375.png",
    "phase": "before",
    "state": "levelclear",
    "viewport": "667x375",
    "width": 667,
    "height": 375,
    "bytes": 122971,
    "sha256": "053620a9145fbf8252fc6d873148e589259c3298bb29a64dd2b93bb8474bd3ba",
    "scrolled": false
  },
  {
    "file": "before-levelclear-768x640.png",
    "phase": "before",
    "state": "levelclear",
    "viewport": "768x640",
    "width": 768,
    "height": 640,
    "bytes": 204456,
    "sha256": "8c18a83b744c82253fcc0f51599c00a1aebedce9f0128e59aa6107ac899b9532",
    "scrolled": false
  },
  {
    "file": "before-levelclear-861x800.png",
    "phase": "before",
    "state": "levelclear",
    "viewport": "861x800",
    "width": 861,
    "height": 800,
    "bytes": 250461,
    "sha256": "0aa8669c38410dd500d57e48ab5ddeab23fca7c4ea3ae98c99078b3bf72451d8",
    "scrolled": false
  }
];

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function captureBy(file: string): Capture {
  const capture = report.captures.find((candidate) => candidate.file === file);
  if (capture === undefined) {
    throw new Error(`missing capture ${file}`);
  }
  return capture;
}

describe('evidence/plan-1446-t1 committed files and PNG bytes', () => {
  it('commits exactly the expected evidence files and no stray PNGs', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual([...EXPECTED_FILES]);
    expect(
      readdirSync(EVIDENCE_DIR)
        .filter((file) => file.endsWith('.png'))
        .sort(),
    ).toEqual(SHOTS.map((shot) => shot.file).sort());
  });

  it('keeps provenance sources ending with a single newline', () => {
    for (const file of ['provenance.mjs', 'provenance.d.mts']) {
      const text = readFileSync(join(EVIDENCE_DIR, file), 'utf8');
      expect(text.endsWith('\n'), `${file} has trailing newline`).toBe(true);
      expect(text.endsWith('\n\n'), `${file} has no extra blank line`).toBe(false);
    }
  });

  it('pins every PNG signature, IHDR size, byte length and sha256', () => {
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(bytes.subarray(0, 8).toString('hex')).toBe(PNG_SIGNATURE);
      expect(bytes.readUInt32BE(16)).toBe(shot.width);
      expect(bytes.readUInt32BE(20)).toBe(shot.height);
      expect(bytes.length).toBe(shot.bytes);
      expect(sha256(bytes)).toBe(shot.sha256);
    }
  });

  it('links every committed PNG from the evidence README', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    for (const shot of SHOTS) {
      expect(readme).toContain(`(./${shot.file})`);
    }
    expect(readme).not.toContain('mockup 图片');
    expect(readme).toContain('不是 mockup');
    expect(readme).toContain(BEFORE_PRODUCT_COMMIT);
    expect(readme).toContain(AFTER_PRODUCT_COMMIT);
    expect(readme).toContain(AFTER_PATCH);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    expect(readme).toContain(HISTORICAL_AFTER_SHORT);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain('深色主题');
    for (const viewport of VIEWPORT_NAMES) {
      expect(readme).toContain(viewport.replace('x', '×'));
    }
  });
});

describe('evidence/plan-1446-t1 capture report provenance and environment', () => {
  it('pins the two product commits, trees and fixed capture environment', () => {
    expect(report.script).toBe(`${EVIDENCE_RELATIVE}/capture.mjs`);
    expect(report.issue).toBe(1446);
    expect(report.subtask).toBe('t1');
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.baselineCommit).toBe(BEFORE_PRODUCT_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_PRODUCT_SHORT);
    expect(report.afterCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.afterShort).toBe(AFTER_PRODUCT_SHORT);
    expect(report.afterPatch).toBe(AFTER_PATCH);
    expect(report.afterPatchSha256).toBe(AFTER_PATCH_SHA256);
    expect(report.provenance.before).toEqual({
      commit: BEFORE_PRODUCT_COMMIT,
      sha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_PRODUCT_COMMIT,
      sha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    expect(report.provenance.productTreeRoots).toEqual([...PRODUCT_TREE_ROOTS]);
    expect(report.afterBuildTree.productTreeSha256).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    expect(report.environment.source).toBe('container');
    expect(report.environment.target).toBe('desktop');
    expect(report.environment.engine).toBe('chromium');
    expect(report.environment.dpr).toBe(1);
    expect(report.environment.platform).toBe('linux/amd64');
    expect(report.environment.expectedPlatform).toBe('linux/amd64');
    expect(report.environment.imageTag).toBe(FIXED_IMAGE_TAG);
    expect(report.environment.imageDigest).toBe(FIXED_IMAGE_DIGEST);
    expect(report.environment.browserVersion).toBe('156.0.8078.80');
    expect(report.environment.theme).toBe('dark');
    expect(report.environment.reducedMotion).toBe('reduce');
    expect(report.environment.locale).toBe('zh-CN');
    expect(report.environment.timezone).toBe('UTC');
  });

  it('records the six review viewports, both settlement states and the seeded progress', () => {
    expect(report.scenario.theme).toBe('dark');
    expect(report.scenario.progressStorageKey).toBe(
      'playground:v1:achievement.progress',
    );
    expect(report.scenario.seededProgress.plays.breakout).toBe(9);
    expect(report.scenario.viewports.map((viewport) => viewport.name)).toEqual(
      VIEWPORT_NAMES,
    );
    expect(report.scenario.states.map((state) => state.id)).toEqual([
      'levelclear',
      'gameover',
    ]);
    expect(report.captures.map((capture) => capture.file).sort()).toEqual(
      SHOTS.map((shot) => shot.file).sort(),
    );
  });

  it('matches every capture row to the pinned bytes and viewport size', () => {
    expect(report.captures.length).toBe(SHOTS.length);
    for (const shot of SHOTS) {
      const capture = captureBy(shot.file);
      expect(capture.phase).toBe(shot.phase);
      expect(capture.state).toBe(shot.state);
      expect(capture.viewport).toBe(shot.viewport);
      expect(capture.scrolled).toBe(shot.scrolled);
      expect(capture.png).toEqual({ width: shot.width, height: shot.height });
      expect(capture.bytes).toBe(shot.bytes);
      expect(capture.sha256).toBe(shot.sha256);
      expect(capture.viewportPx).toEqual({
        width: shot.width,
        height: shot.height,
      });
    }
  });

  it('keeps the provenance manifests self-consistent with the pinned digests', () => {
    for (const [lane, expectedCommit, expectedSha, expectedCount] of [
      ['before', BEFORE_PRODUCT_COMMIT, BEFORE_PRODUCT_TREE_SHA256, BEFORE_FILE_COUNT],
      ['after', AFTER_PRODUCT_COMMIT, AFTER_PRODUCT_TREE_SHA256, AFTER_FILE_COUNT],
    ] as const) {
      const manifest = JSON.parse(
        readFileSync(join(EVIDENCE_DIR, `${lane}-product-tree.json`), 'utf8'),
      ) as {
        commit: string;
        productTreeSha256: string;
        fileCount: number;
        files: Record<string, string>;
      };
      expect(manifest.commit).toBe(expectedCommit);
      expect(manifest.productTreeSha256).toBe(expectedSha);
      expect(manifest.fileCount).toBe(expectedCount);
      expect(digestProductTreeFiles(manifest.files)).toBe(expectedSha);
      expect(Object.keys(manifest.files)).toHaveLength(expectedCount);
    }
  });
});

describe('evidence/plan-1446-t1 settlement mask layout evidence', () => {
  it('shows the Before overlay stays inside the clipped stage at every viewport', () => {
    const before = report.captures.filter((capture) => capture.phase === 'before' && !capture.scrolled);
    expect(before).toHaveLength(12);
    for (const capture of before) {
      expect(capture.layout?.overlay.position, capture.file).toBe('absolute');
      expect(capture.assertions).toContain('baseline-overlay-in-stage');
    }
  });

  it('shows the After overlay is fixed, full-viewport, above the header and scrollable', () => {
    const after = report.captures.filter((capture) => capture.phase === 'after' && !capture.scrolled);
    expect(after).toHaveLength(12);
    for (const capture of after) {
      const overlay = capture.layout?.overlay;
      expect(overlay?.position, capture.file).toBe('fixed');
      expect(overlay?.numericZIndex, capture.file).toBe(40);
      expect(overlay?.headerZIndex, capture.file).toBe(20);
      expect(overlay?.stageClippedCard, capture.file).toBe(false);
      expect(capture.assertions).toContain('after-overlay-fixed');
      expect(capture.assertions).toContain('after-overlay-covers-viewport');
      expect(capture.assertions).toContain('after-overlay-above-header');
      expect(capture.assertions).toContain('after-overlay-scrollable');
      expect(capture.assertions).toContain('after-card-outside-stage-clip');
      expect(capture.assertions).toContain('no-horizontal-scroll');
    }
  });

  it('shows every After action button is reachable with at least 44px visible height', () => {
    const after = report.captures.filter((capture) => capture.phase === 'after' && !capture.scrolled);
    for (const capture of after) {
      const reach = capture.reachability;
      expect(reach?.buttons, capture.file).toHaveLength(3);
      for (const button of reach?.buttons ?? []) {
        expect(button.visibleHeight, `${capture.file} ${button.testid}`).toBeGreaterThanOrEqual(44);
        expect(button.height, `${capture.file} ${button.testid}`).toBeGreaterThanOrEqual(44);
        expect(button.inViewport, `${capture.file} ${button.testid}`).toBe(true);
        expect(button.covered, `${capture.file} ${button.testid}`).toBe(false);
        expect(capture.assertions).toContain(`after-button-reachable:${button.testid || button.text}`);
      }
    }
  });

  it('pins the 667x375 Before clipping and After scrollability contrast', () => {
    for (const state of ['levelclear', 'gameover'] as const) {
      const before = captureBy(`before-${state}-667x375.png`);
      expect(before.layout?.overlay.stageClippedCard).toBe(true);
      expect(before.reachability?.buttons).toHaveLength(3);
      for (const button of before.reachability?.buttons ?? []) {
        expect(button.visibleHeight).toBe(0);
        expect(button.covered).toBe(true);
        expect(button.inViewport).toBe(false);
      }
      const after = captureBy(`after-${state}-667x375.png`);
      expect(after.layout?.overlay.position).toBe('fixed');
      expect(after.layout?.overlay.stageClippedCard).toBe(false);
      expect(after.reachability?.canScroll).toBe(true);
      expect(after.reachability?.maxScroll).toBeGreaterThan(0);
      for (const button of after.reachability?.buttons ?? []) {
        expect(button.visibleHeight).toBeGreaterThanOrEqual(44);
        expect(button.covered).toBe(false);
        expect(button.inViewport).toBe(true);
      }
    }
    expect(captureBy('after-levelclear-667x375.png').reachability?.maxScroll).toBe(35);
    expect(captureBy('after-gameover-667x375.png').reachability?.maxScroll).toBe(78);
  });

  it('keeps the 667x375 After gameover scrolled-to-bottom capture explicit', () => {
    const scrolled = captureBy('after-gameover-667x375-scrolled.png');
    expect(scrolled.phase).toBe('after');
    expect(scrolled.state).toBe('gameover');
    expect(scrolled.viewport).toBe('667x375');
    expect(scrolled.scrolled).toBe(true);
    expect(scrolled.scrollTop).toBeGreaterThan(0);
    expect(scrolled.assertions).toEqual(['scrolled-to-bottom']);
    expect(scrolled.layout).toBeUndefined();
    expect(scrolled.reachability).toBeUndefined();
  });

  it('keeps the wide 1440x1000 viewport fixed and fully covered in After', () => {
    const wide = captureBy('after-gameover-1440x1000.png');
    expect(wide.layout?.overlay.position).toBe('fixed');
    expect(wide.layout?.overlay.rect).toMatchObject({
      x: 0,
      y: 0,
      width: 1440,
      height: 1000,
    });
    expect(wide.layout?.overlay.stageClippedCard).toBe(false);
    expect(wide.reachability?.buttons.every((button) => button.visibleHeight >= 44)).toBe(true);
  });
});

const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };
function archiveIsLocal(commit: string): boolean {
  if (process.platform === 'win32') return false;
  if (checkEvidenceReproPin(commit, { root: ROOT }).status !== 'reachable') {
    return false;
  }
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

describe('evidence/plan-1446-t1 reproducible After patch and README pins', () => {
  it('commits the reproducible After patch with its recorded sha256', () => {
    const patchPath = join(EVIDENCE_DIR, 'after-product.patch');
    const bytes = readFileSync(patchPath);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      AFTER_PATCH_SHA256,
    );
    expect(AFTER_PATCH).toBe('evidence/plan-1446-t1/after-product.patch');
    const readme = readFileSync(README_PATH, 'utf8');
    expect(readme).toContain(AFTER_PATCH);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(report.afterPatch).toBe(AFTER_PATCH);
    expect(report.afterPatchSha256).toBe(AFTER_PATCH_SHA256);
  });

  it('keeps every README reproduction pin reachable from origin/main', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([BEFORE_PRODUCT_SHORT]);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
  }, README_PIN_CASE_TIMEOUT_MS);

  it('names the archive and patch command when the After tree is missing', () => {
    const root = mkdtempSync(join(tmpdir(), 'plan-1446-t1-missing-'));
    try {
      expect(() => assertAfterProductTree(root)).toThrow(
        new RegExp(
          `git archive ${BEFORE_PRODUCT_SHORT} \\| tar -x -C ${root}.*` +
            `git apply --unidiff-zero --directory=${root} ${AFTER_PATCH}`,
        ),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.skipIf(!archiveIsLocal(BEFORE_PRODUCT_COMMIT))(
    'rebuilds the pinned Before tree and applies the After patch to match both digests',
    () => {
      for (const lane of [
        {
          name: 'before',
          patch: false,
          expected: BEFORE_PRODUCT_TREE_SHA256,
          expectedFiles: BEFORE_FILE_COUNT,
        },
        {
          name: 'after',
          patch: true,
          expected: AFTER_PRODUCT_TREE_SHA256,
          expectedFiles: AFTER_FILE_COUNT,
        },
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1446-t1-${lane.name}-`));
        try {
          const extracted = spawnSync(
            'sh',
            [
              '-c',
              `git archive ${BEFORE_PRODUCT_COMMIT} | tar -x -C ${JSON.stringify(root)}`,
            ],
            { cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: GIT_ENV },
          );
          expect(extracted.status, extracted.stderr).toBe(0);
          if (lane.patch) {
            const applied = spawnSync(
              'git',
              ['apply', '--unidiff-zero', join(EVIDENCE_DIR, 'after-product.patch')],
              { cwd: root, encoding: 'utf8', timeout: 60_000, env: GIT_ENV },
            );
            expect(applied.status, applied.stderr).toBe(0);
          }
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, lane.name).toBe(lane.expected);
          expect(Object.keys(tree.files), `${lane.name} file count`).toHaveLength(
            lane.expectedFiles,
          );
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    180_000,
  );
});

/** The text of one level-2 docs section, up to the next level-2 heading. */
function docsSection(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`docs/screenshots/README.md 缺少章节：${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

describe('evidence/plan-1446-t1 docs source index and manifest isolation', () => {
  it('indexes the evidence lane from docs/screenshots/README.md with the capture command', () => {
    const index = readFileSync(DOCS_SCREENSHOTS_README_PATH, 'utf8');
    expect(index).toContain(SOURCE_INDEX_HEADING);
    const section = docsSection(index, SOURCE_INDEX_HEADING);
    expect(section).toContain(
      '[`evidence/plan-1446-t1/`](../../evidence/plan-1446-t1/README.md)',
    );
    expect(section).toContain(BEFORE_PRODUCT_COMMIT);
    expect(section).toContain(BEFORE_PRODUCT_SHORT);
    expect(section).toContain(AFTER_PRODUCT_COMMIT);
    expect(section).toContain(AFTER_PATCH);
    expect(section).toContain(AFTER_PATCH_SHA256);
    expect(section).toContain(HISTORICAL_AFTER_COMMIT);
    expect(section).toContain(HISTORICAL_AFTER_SHORT);
    expect(section).toContain(BEFORE_PRODUCT_TREE_SHA256);
    expect(section).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(section).toContain(
      `git archive ${BEFORE_PRODUCT_SHORT} | tar -x -C .plan/plan-1446-before`,
    );
    expect(section).toContain(
      `git archive ${BEFORE_PRODUCT_SHORT} | tar -x -C .plan/plan-1446-after`,
    );
    expect(section).toContain(
      `git apply --unidiff-zero --directory=.plan/plan-1446-after ${AFTER_PATCH}`,
    );
    for (const historical of [
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_AFTER_SHORT,
    ]) {
      expect(
        section,
        `docs 索引不能把历史提交 ${historical} 写成 git archive pin`,
      ).not.toContain(`git archive ${historical}`);
      expect(
        section,
        `docs 索引不能把历史提交 ${historical} 写成 --after-commit pin`,
      ).not.toContain(`--after-commit ${historical}`);
    }
    const docsPins = extractEvidenceReproPins(section);
    expect(docsPins.map((pin) => pin.commit), 'docs 索引的 git archive pin').toEqual(
      [BEFORE_PRODUCT_SHORT],
    );
    const docsPinSummary = assertEvidenceReproPinsReachable(docsPins, {
      root: ROOT,
    });
    expect(
      docsPinSummary.checked.length + docsPinSummary.skipped.length,
    ).toBe(docsPins.length);
    for (const verdict of docsPinSummary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
    expect(section).toContain(CAPTURE_COMMAND);
    expect(section).toContain('tests/unit/evidence-plan-1446-t1.test.ts');
    for (const shot of SHOTS) {
      expect(section).toContain(shot.file);
      expect(section).toContain(shot.sha256);
    }
  }, 20_000);

  it('does not copy evidence PNGs into docs/screenshots or register them in existing manifests', () => {
    const docsFiles = readdirSync(join(ROOT, 'docs', 'screenshots'));
    for (const shot of SHOTS) {
      expect(docsFiles).not.toContain(shot.file);
    }
    for (const manifest of [
      'capture-sha256-manifest.json',
      'capture-sha256-manifest-desktop.json',
      'capture-sha256-manifest-mobile.json',
    ]) {
      const text = readFileSync(join(ROOT, 'docs', 'screenshots', manifest), 'utf8');
      for (const shot of SHOTS) {
        expect(text).not.toContain(shot.file);
      }
    }
  });
});
