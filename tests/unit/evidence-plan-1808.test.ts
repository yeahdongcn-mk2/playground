import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the Snake hub card controls Before / After evidence
 * (Issue #1808 t1, PR #1806). It pins the evidence inventory, PNG geometry,
 * byte counts and sha256s, the pinned Before / After commits and source
 * provenance, the README recapture instructions and immutable Markdown links,
 * and the report assertions that make the copy change falsifiable.
 *
 * The suite only reads committed text and PNG bytes: no browser, build or
 * container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1808';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const BASELINE_COMMIT = '9dc73ec779a4b80cc7f59f660160fc88c41ab2b1';
const AFTER_COMMIT = '676f6ea5719a4f8ebdefc0d8b3e5ef86f3d7dc3a';
const BEFORE_INDEX_SHA256 =
  'c30d2c947a6a9151d28b0fcbf180b64d15480242b7bbecd82e236628e666364d';
const AFTER_INDEX_SHA256 =
  '054bc3662dc0e9e69e5e114aa9ea5622046da0a870df3a988ea78fc71da50805';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-1808/capture.mjs';
const OLD_CONTROLS =
  '方向键 / WASD 转向 · 空格 / P / Esc 暂停 · 触屏滑动或 D-pad 转向';
const NEW_CONTROLS =
  '方向键 / WASD 转向 · 空格 / Enter 开始 / 暂停 · P / Esc 暂停 / 继续 · R 重新开始 · 触屏滑动或 D-pad 转向 · 双人同屏（桌面键盘「双人对战」）：玩家 1 方向键 / 玩家 2 WASD';

interface Box {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
}

interface CaptureRecord {
  readonly name: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly dpr: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly state: {
    readonly cardHref: string | null;
    readonly cardGenre: string;
    readonly cardText: string;
    readonly cardRect: Box | null;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly overflow: { readonly scrollWidth: number; readonly clientWidth: number };
  };
  readonly assertions: Readonly<Record<string, boolean | number>>;
}

interface CaptureReport {
  readonly title: string;
  readonly baselineCommit: string;
  readonly afterCommit: string;
  readonly provenance: {
    readonly before: { readonly commit: string; readonly indexSha256: string };
    readonly after: { readonly commit: string; readonly indexSha256: string };
  };
  readonly captureCommand: string;
  readonly engine: string;
  readonly browserVersion: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly page: string;
  readonly cardTopOffset: number;
  readonly viewports: readonly {
    readonly kind: string;
    readonly name: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly expectedCardGenre: { readonly before: string; readonly after: string };
  readonly records: readonly CaptureRecord[];
}

const EXPECTED_FILES = [
  'README.md',
  'after-hub-snake-card-desktop-1440x1000.png',
  'before-hub-snake-card-desktop-1440x1000.png',
  'capture-report.json',
  'capture.mjs',
];

const EXPECTED_SHOTS = [
  {
    file: 'before-hub-snake-card-desktop-1440x1000.png',
    phase: 'before' as const,
    bytes: 508101,
    sha256:
      'b2d4cd9bc3db756047cb6aaa8f5a90d2e0eb80509c20d94275b6e0d6101c7d77',
  },
  {
    file: 'after-hub-snake-card-desktop-1440x1000.png',
    phase: 'after' as const,
    bytes: 517940,
    sha256:
      '883962074c1e8d4a0846c7fffee7e7a521e240660d3179344d40f5a104ff5901',
  },
];

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function pngGeometry(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function recordFor(phase: 'before' | 'after'): CaptureRecord {
  const record = report.records.find((entry) => entry.phase === phase);
  if (record === undefined) {
    throw new Error(`missing ${phase} capture record`);
  }
  return record;
}

describe('evidence/plan-1808 inventory', () => {
  it('commits exactly the declared evidence files', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
  });

  it('keeps the capture script and README wired to the same capture command', () => {
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain("const SCRIPT_NAME = 'evidence/plan-1808/capture.mjs';");
  });
});

describe('evidence/plan-1808 PNGs', () => {
  for (const shot of EXPECTED_SHOTS) {
    it(`${shot.file} matches its pinned dimensions, bytes and sha256`, () => {
      const buffer = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngGeometry(buffer)).toEqual({ width: 1440, height: 1000 });
      expect(buffer.length).toBe(shot.bytes);
      expect(sha256(buffer)).toBe(shot.sha256);

      const record = recordFor(shot.phase);
      expect(record.name).toBe(shot.file);
      expect(record.viewport).toBe('desktop-1440x1000');
      expect(record.dpr).toBe(1);
      expect(record.png).toEqual({ width: 1440, height: 1000 });
      expect(record.sha256).toBe(shot.sha256);

      expect(readme).toContain(shot.file);
      expect(readme).toContain(shot.sha256);
      expect(readme).toContain(String(shot.bytes));
    });
  }

  it('README renders both images with relative links inside the evidence directory', () => {
    for (const shot of EXPECTED_SHOTS) {
      expect(readme).toContain(`](${shot.file})`);
      expect(existsSync(join(EVIDENCE_DIR, shot.file))).toBe(true);
    }
  });
});

describe('evidence/plan-1808 report', () => {
  it('pins the Before main baseline and the After synced PR branch commit', () => {
    expect(report.baselineCommit).toBe(BASELINE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.provenance.before).toEqual({
      commit: BASELINE_COMMIT,
      indexSha256: BEFORE_INDEX_SHA256,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_COMMIT,
      indexSha256: AFTER_INDEX_SHA256,
    });
    expect(captureSource).toContain(BASELINE_COMMIT);
    expect(captureSource).toContain(AFTER_COMMIT);
    expect(captureSource).toContain(BEFORE_INDEX_SHA256);
    expect(captureSource).toContain(AFTER_INDEX_SHA256);
    expect(readme).toContain(BASELINE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(BEFORE_INDEX_SHA256);
    expect(readme).toContain(AFTER_INDEX_SHA256);
  });

  it('captures the same hub card scene with one desktop viewport', () => {
    expect(report.page).toBe('#/');
    expect(report.cardTopOffset).toBe(96);
    expect(report.engine).toBe('chromium');
    expect(report.theme).toBe('dark');
    expect(report.reducedMotion).toBe('reduce');
    expect(report.locale).toBe('zh-CN');
    expect(report.timezone).toBe('UTC');
    expect(report.viewports).toEqual([
      {
        kind: 'desktop',
        name: 'desktop-1440x1000',
        width: 1440,
        height: 1000,
      },
    ]);
    expect(report.records.map((record) => record.phase)).toEqual([
      'before',
      'after',
    ]);
    expect(captureSource).toContain('[data-testid="game-card-snake"]');
    expect(captureSource).not.toContain('[data-testid="game-card-2048"]');
  });

  it('records the old controls copy before and the full new copy after', () => {
    expect(report.expectedCardGenre).toEqual({
      before: `街机 · ${OLD_CONTROLS}`,
      after: `街机 · ${NEW_CONTROLS}`,
    });

    const before = recordFor('before');
    const after = recordFor('after');
    expect(before.state.cardHref).toBe('#/games/snake');
    expect(after.state.cardHref).toBe('#/games/snake');
    expect(before.state.cardGenre).toBe(`街机 · ${OLD_CONTROLS}`);
    expect(after.state.cardGenre).toBe(`街机 · ${NEW_CONTROLS}`);
    expect(before.state.cardText).not.toContain('双人同屏');
    expect(before.state.cardText).not.toContain('玩家 2 WASD');
    for (const copy of [
      '方向键 / WASD 转向',
      '空格 / Enter 开始 / 暂停',
      'P / Esc 暂停 / 继续',
      'R 重新开始',
      '触屏滑动或 D-pad 转向',
      '双人同屏（桌面键盘「双人对战」）：玩家 1 方向键 / 玩家 2 WASD',
    ]) {
      expect(after.state.cardText).toContain(copy);
    }
    expect(readme).toContain(OLD_CONTROLS);
    expect(readme).toContain('双人同屏（桌面键盘「双人对战」）：玩家 1 方向键 / 玩家 2 WASD');
  });

  it('records visible in-viewport cards with no overflow or page errors', () => {
    for (const phase of ['before', 'after'] as const) {
      const record = recordFor(phase);
      const rect = record.state.cardRect;
      expect(rect, `${phase} cardRect`).not.toBeNull();
      expect(rect?.width ?? 0).toBeGreaterThan(0);
      expect(rect?.height ?? 0).toBeGreaterThan(0);
      expect(rect?.top ?? -1).toBeGreaterThanOrEqual(0);
      expect(rect?.bottom ?? Infinity).toBeLessThanOrEqual(1001);
      expect(record.state.viewport).toEqual({ width: 1440, height: 1000 });
      expect(record.state.overflow.scrollWidth).toBeLessThanOrEqual(
        record.state.overflow.clientWidth,
      );
      expect(record.assertions).toMatchObject({
        cardVisible: true,
        cardFullyInViewport: true,
        noHorizontalOverflow: true,
        pageErrors: 0,
      });
      expect(record.assertions[phase === 'before' ? 'controlsBefore' : 'controlsAfter']).toBe(
        true,
      );
    }
  });
});

describe('evidence/plan-1808 immutable links', () => {
  it('uses only main or commit SHA GitHub links in the README', () => {
    const urls = [...readme.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map(
      (match) => match[1] ?? '',
    );
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      const match = /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//.exec(
        url,
      );
      expect(match, `unexpected GitHub URL ${url}`).not.toBeNull();
      const ref = match?.[1] ?? '';
      expect(
        ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
        `non-immutable evidence ref ${ref} in ${url}`,
      ).toBe(true);
    }
    expect(readme).not.toContain('blob/agent/');
    expect(captureSource).not.toContain('blob/agent/');
  });

  it('pins README source links to the recorded Before and After commits', () => {
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${BASELINE_COMMIT}/src/games/snake/index.ts`,
    );
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/games/snake/index.ts`,
    );
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/app/hub.ts`,
    );
  });
});
