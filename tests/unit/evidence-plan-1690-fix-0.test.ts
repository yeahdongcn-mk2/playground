import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Structural guard for the Snake control-panel keycaps Before / After evidence
 * (Issue #1690 / PR #1738 review fixes).
 *
 * The four PNGs are produced by `evidence/plan-1690-fix-0/capture.mjs` inside
 * the fixed Playwright container from two git-archive product trees: Before is
 * main 87c21ecd (hand-written panel keycaps without `data-code`) and After is
 * the origin/main-reachable PR #1738 squash merge 65ede0cd whose product tree
 * is identical to the historical PR branch commit 0bb00fd2 (shared keyboard
 * contract keycaps, 13 `data-code` attributes). This suite never runs the
 * capture; it re-reads the committed bytes and fails when the file list, PNG
 * dimensions/sha256, README links, report provenance, keycap state or the
 * reproduction pins drift.
 *
 * The source hash in the README, report provenance and capture script is
 * historical provenance for the fixed 87c21ecd / 65ede0cd archive trees. The
 * historical 0bb00fd2 commit is provenance only, and every reproduction pin
 * must stay reachable from origin/main.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1690-fix-0';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const GUARD_PATH = 'tests/unit/evidence-plan-1690-fix-0.test.ts';

const BEFORE_COMMIT = '87c21ecdcbfb31d7c574c82c9138398b9c26ad7f';
const BEFORE_SHORT = '87c21ecd';
const AFTER_COMMIT = '65ede0cda997507f9a016092fdb60b3103b8594c';
const AFTER_SHORT = '65ede0cd';
const HISTORICAL_AFTER_COMMIT =
  '0bb00fd21a6700a3de1d87c18caa2a6a2bb7e033';
const HISTORICAL_AFTER_SHORT = '0bb00fd2';
const BEFORE_VIEW_SHA256 =
  'fb53a263b7cd31744537a3c2026242199708b97856b9b982f8846ea208004b01';
const AFTER_VIEW_SHA256 =
  '05badd9794ffda644d0317a40b4a14da1b4a814853c37be9cddccfe61c2a5f0f';
const BEFORE_ROOT = '.plan/plan-1690-fix-0-before';
const AFTER_ROOT = '.plan/plan-1690-fix-0-after';
const SNAKE_HASH = '#/games/snake?debug=1&food=11,10';
const PNG_SIGNATURE = '89504e470d0a1a0a';
const TITLE =
  'Snake control-panel keycaps Before / After evidence (Issue #1690 / PR #1738 review fixes)';
const EXPECTED_KEYCAP_CODES = [
  'ArrowUp',
  'ArrowLeft',
  'ArrowDown',
  'ArrowRight',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'Space',
  'Enter',
  'KeyP',
  'Escape',
  'KeyR',
] as const;
const EXPECTED_KEYCAP_LABELS = [
  '↑',
  '←',
  '↓',
  '→',
  'W',
  'A',
  'S',
  'D',
  '空格',
  'Enter',
  'P',
  'Esc',
  'R',
] as const;

type Phase = 'before' | 'after';
type ViewportName = 'desktop-1440x1000' | 'mobile-320x640';

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  {
    file: 'before-snake-controls-desktop-1440x1000.png',
    phase: 'before',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1246,
    sha256:
      'cedd59cdb419e053356ba86b575457af1d28abb9e21fb0bba0bb8575ddd23842',
  },
  {
    file: 'before-snake-controls-mobile-320x640.png',
    phase: 'before',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3728,
    sha256:
      '4553ded772220e18030fef84f38384dc7f73ff23a2096a66244038f5ad6e3e05',
  },
  {
    file: 'after-snake-controls-desktop-1440x1000.png',
    phase: 'after',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1246,
    sha256:
      'cedd59cdb419e053356ba86b575457af1d28abb9e21fb0bba0bb8575ddd23842',
  },
  {
    file: 'after-snake-controls-mobile-320x640.png',
    phase: 'after',
    viewport: 'mobile-320x640',
    width: 640,
    height: 3728,
    sha256:
      '4553ded772220e18030fef84f38384dc7f73ff23a2096a66244038f5ad6e3e05',
  },
];

const EXPECTED_FILES = [
  'README.md',
  'capture-report.json',
  'capture.mjs',
  ...SHOTS.map((shot) => shot.file),
].sort();

interface Keycap {
  readonly code: string | null;
  readonly keycap: string;
}

interface SnakeState {
  readonly status: string;
  readonly overlayHidden: boolean | null;
  readonly panelVisible: boolean;
  readonly keys: readonly Keycap[];
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
  readonly title: string;
  readonly h1: string;
}

interface Assertions {
  readonly statusReady: boolean;
  readonly noHorizontalOverflow: boolean;
  readonly keycapCount: number;
  readonly sharedDataCodeCount: number;
  readonly pageErrors: number;
}

interface CaptureRecord {
  readonly name: string;
  readonly phase: Phase;
  readonly viewport: ViewportName;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly state: SnakeState;
  readonly assertions: Assertions;
}

interface CaptureReport {
  readonly title: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly viewSha256: string;
    };
    readonly after: {
      readonly commit: string;
      readonly viewSha256: string;
    };
  };
  readonly captureCommand: string;
  readonly engine: string;
  readonly browserVersion: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly page: string;
  readonly beforePort: number;
  readonly afterPort: number;
  readonly viewports: readonly {
    readonly kind: string;
    readonly name: ViewportName;
    readonly width: number;
    readonly height: number;
  }[];
  readonly expectedKeycaps: readonly Keycap[];
  readonly records: readonly CaptureRecord[];
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  expect(bytes.toString('ascii', 12, 16), 'PNG IHDR chunk').toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function recordFor(shot: Shot): CaptureRecord {
  const record = report.records.find((candidate) => candidate.name === shot.file);
  if (record === undefined) {
    throw new Error(`missing capture record: ${shot.file}`);
  }
  return record;
}

function readmeRowFor(file: string): string {
  const row = readme
    .split('\n')
    .find(
      (line) =>
        line.startsWith('|') && line.includes(`[${file}](${file})`),
    );
  if (row === undefined) {
    throw new Error(`missing README table row for ${file}`);
  }
  return row;
}

function readmeCells(row: string): string[] {
  const cells = row.split('|').slice(1, -1).map((cell) => cell.trim());
  if (cells.length < 2) {
    throw new Error(`malformed README table row: ${row}`);
  }
  return cells;
}

describe('evidence/plan-1690-fix-0 evidence guard', () => {
  it('commits the capture script, report, README and exactly four PNGs', () => {
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `missing ${file}`).toBe(true);
    }
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      'no temporary capture leftovers',
    ).toEqual([]);
  });

  it('keeps every committed PNG at its recorded dimensions and sha256', () => {
    expect(report.records, 'capture row count').toHaveLength(SHOTS.length);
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

      const record = recordFor(shot);
      expect(record.phase).toBe(shot.phase);
      expect(record.viewport).toBe(shot.viewport);
      expect(record.png).toEqual({ width: shot.width, height: shot.height });
      expect(record.sha256).toBe(shot.sha256);
      expect(record.viewportPixels).toEqual({
        width: shot.viewport === 'desktop-1440x1000' ? 1440 : 320,
        height: shot.viewport === 'desktop-1440x1000' ? 1000 : 640,
      });
      expect(record.dpr).toBe(shot.viewport === 'desktop-1440x1000' ? 1 : 2);
      expect(record.assertions).toEqual({
        statusReady: true,
        noHorizontalOverflow: true,
        keycapCount: 13,
        sharedDataCodeCount: shot.phase === 'before' ? 0 : 13,
        pageErrors: 0,
      });

      const readmeRow = readmeRowFor(shot.file);
      expect(readme, `${shot.file} linked`).toContain(
        `[${shot.file}](${shot.file})`,
      );
      expect(readmeCells(readmeRow), `${shot.file} README row`).toEqual([
        `[${shot.file}](${shot.file})`,
        `${shot.width}×${shot.height}`,
        `\`${shot.sha256}\``,
      ]);

      expect(record.state.status, `${shot.file} status`).toBe('ready');
      expect(record.state.overlayHidden, `${shot.file} overlay`).toBe(false);
      expect(record.state.panelVisible, `${shot.file} panel`).toBe(true);
      expect(record.state.title).toBe('贪食蛇 · Playground Arcade');
      expect(record.state.h1).toBe('贪食蛇 Snake');
      expect(record.state.overflow.scrollWidth).toBeLessThanOrEqual(
        record.state.overflow.clientWidth + 1,
      );
      expect(
        record.state.keys.map((key) => key.keycap),
        `${shot.file} keycap labels`,
      ).toEqual([...EXPECTED_KEYCAP_LABELS]);
      expect(
        record.state.keys.map((key) => key.code),
        `${shot.file} keycap data-code`,
      ).toEqual(
        shot.phase === 'before' ? EXPECTED_KEYCAP_LABELS.map(() => null) : [...EXPECTED_KEYCAP_CODES],
      );
    }
  });

  it('pins the Before baseline, main-reachable After squash merge and report provenance', () => {
    expect(report.title).toBe(TITLE);
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.provenance).toEqual({
      before: { commit: BEFORE_COMMIT, viewSha256: BEFORE_VIEW_SHA256 },
      after: { commit: AFTER_COMMIT, viewSha256: AFTER_VIEW_SHA256 },
    });
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.engine).toBe('chromium');
    expect(report.browserVersion).toBe('156.0.8078.80');
    expect(report.theme).toBe('dark');
    expect(report.reducedMotion).toBe('reduce');
    expect(report.locale).toBe('zh-CN');
    expect(report.timezone).toBe('UTC');
    expect(report.page).toBe(SNAKE_HASH);
    expect(report.beforePort).toBe(4692);
    expect(report.afterPort).toBe(4691);
    expect(report.viewports).toEqual([
      {
        kind: 'desktop',
        name: 'desktop-1440x1000',
        width: 1440,
        height: 1000,
      },
      {
        kind: 'mobile',
        name: 'mobile-320x640',
        width: 320,
        height: 640,
      },
    ]);
    expect(report.expectedKeycaps).toEqual(
      EXPECTED_KEYCAP_CODES.map((code, index) => ({
        code,
        keycap: EXPECTED_KEYCAP_LABELS[index],
      })),
    );

    for (const expected of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_AFTER_SHORT,
      BEFORE_VIEW_SHA256,
      AFTER_VIEW_SHA256,
      BEFORE_ROOT,
      AFTER_ROOT,
      SNAKE_HASH,
      CAPTURE_COMMAND,
      GUARD_PATH,
      'origin/main',
      'squash',
      'provenance',
      'data-code',
    ]) {
      expect(readme, `README contains ${expected}`).toContain(expected);
    }

    expect(captureSource).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(captureSource).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(captureSource).toContain(BEFORE_VIEW_SHA256);
    expect(captureSource).toContain(AFTER_VIEW_SHA256);
    expect(captureSource).toContain(HISTORICAL_AFTER_SHORT);
    expect(captureSource).toContain(
      `git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
    );
    expect(captureSource).toContain(
      `git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`,
    );
    expect(captureSource).not.toContain(
      `git archive ${HISTORICAL_AFTER_COMMIT}`,
    );

    const commandIndex = readme.lastIndexOf(CAPTURE_COMMAND);
    expect(commandIndex).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${BEFORE_COMMIT} | tar -x -C ${BEFORE_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
    expect(
      readme.lastIndexOf(
        `git archive ${AFTER_COMMIT} | tar -x -C ${AFTER_ROOT}`,
        commandIndex,
      ),
    ).toBeGreaterThanOrEqual(0);
  });

  it('keeps every README reproduction pin reachable from origin/main', { timeout: 60_000 }, () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([BEFORE_COMMIT, AFTER_COMMIT]);
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(captureSource).not.toContain(
      `AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}'`,
    );
    // `unknown` (shallow / missing history) is skipped; an unreachable pin
    // throws inside the helper and fails this guard.
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
  });
});
