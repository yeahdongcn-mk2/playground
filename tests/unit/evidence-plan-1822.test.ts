import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for the Tetris hub card controls Before / After evidence
 * (Issue #1822 t1). It pins the evidence inventory, PNG geometry, byte counts
 * and sha256s, the pinned Before / After commits and source provenance, the
 * README recapture instructions and immutable Markdown links, the report
 * assertions that make the copy change falsifiable, and the read-only source
 * index appended to docs/screenshots/README.md.
 *
 * The suite only reads committed text and PNG bytes: no browser, build or
 * container runs.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1822';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCREENSHOTS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const SCREENSHOTS_DIR = join(ROOT, 'docs', 'screenshots');

const BASELINE_COMMIT = 'cc2bd9e90da9578d7a02f84bc80d9543cc86f069';
const AFTER_COMMIT = '820733e056e133eb4f53fa4218b34d5aeae5161b';
const BEFORE_INDEX_SHA256 =
  '6a8456aadd7d66014d70d64f4e405f7c21378b861ad6dc5fc6e44238d43cc45c';
const AFTER_INDEX_SHA256 =
  '75c36e6421a5db019d0b1e2b0a87047b87475e7df3d03d6dac003bccdd27e559';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-1822/capture.mjs';
const OLD_CONTROLS =
  '方向键 / WASD 移动旋转 · 空格硬降 · P 暂停 · R 重开 · 触屏方向与硬降按钮';
const DUEL_CONTROLS =
  '双人同屏（桌面键盘）：玩家 1 方向键 + 空格 / 玩家 2 WASD + Enter，P / Esc 暂停 / 继续，R 重开';
const NEW_CONTROLS = `${OLD_CONTROLS} · ${DUEL_CONTROLS}`;
const INDEX_HEADING =
  '## 俄罗斯方块大厅卡片 controls 文案 Before/After 来源（Issue #1822 / 子任务 t1）';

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
  'after-hub-tetris-card-desktop-1440x1000.png',
  'before-hub-tetris-card-desktop-1440x1000.png',
  'capture-report.json',
  'capture.mjs',
];

const EXPECTED_SHOTS = [
  {
    file: 'before-hub-tetris-card-desktop-1440x1000.png',
    phase: 'before' as const,
    bytes: 517940,
    sha256:
      '883962074c1e8d4a0846c7fffee7e7a521e240660d3179344d40f5a104ff5901',
  },
  {
    file: 'after-hub-tetris-card-desktop-1440x1000.png',
    phase: 'after' as const,
    bytes: 531852,
    sha256:
      'cb0b161073799f8266f75bbc5730e01d8fbc41d648f02b6df54031a096275eff',
  },
];

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const screenshotsReadme = readFileSync(SCREENSHOTS_README_PATH, 'utf8');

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

function sectionBody(text: string, heading: string): string {
  const start = text.indexOf(`\n${heading}\n`);
  expect(start, `docs/screenshots/README.md missing heading ${heading}`).toBeGreaterThanOrEqual(0);
  const from = start + 1 + heading.length + 1;
  const next = text.indexOf('\n## ', from);
  return text.slice(from, next === -1 ? text.length : next);
}

describe('evidence/plan-1822 inventory', () => {
  it('commits exactly the declared evidence files', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EXPECTED_FILES);
  });

  it('keeps the capture script and README wired to the same capture command', () => {
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(CAPTURE_COMMAND);
    expect(captureSource).toContain(
      "const SCRIPT_NAME = 'evidence/plan-1822/capture.mjs';",
    );
  });
});

describe('evidence/plan-1822 PNGs', () => {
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

  it('does not copy the evidence PNGs into docs/screenshots', () => {
    const screenshots = readdirSync(SCREENSHOTS_DIR);
    for (const shot of EXPECTED_SHOTS) {
      expect(screenshots).not.toContain(shot.file);
      expect(existsSync(join(SCREENSHOTS_DIR, shot.file))).toBe(false);
    }
    expect(screenshotsReadme).not.toContain(
      'before-hub-tetris-card-desktop-1440x1000.png',
    );
    expect(screenshotsReadme).not.toContain(
      'after-hub-tetris-card-desktop-1440x1000.png',
    );
  });
});

describe('evidence/plan-1822 report', () => {
  it('pins the Before main baseline and the After product commit', () => {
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
    expect(captureSource).toContain('[data-testid="game-card-tetris"]');
    expect(captureSource).not.toContain('[data-testid="game-card-snake"]');
    expect(captureSource).not.toContain('[data-testid="game-card-2048"]');
  });

  it('records the old controls copy before and the full new copy after', () => {
    expect(report.expectedCardGenre).toEqual({
      before: `街机 · 益智 · ${OLD_CONTROLS}`,
      after: `街机 · 益智 · ${NEW_CONTROLS}`,
    });

    const before = recordFor('before');
    const after = recordFor('after');
    expect(before.state.cardHref).toBe('#/games/tetris');
    expect(after.state.cardHref).toBe('#/games/tetris');
    expect(before.state.cardGenre).toBe(`街机 · 益智 · ${OLD_CONTROLS}`);
    expect(after.state.cardGenre).toBe(`街机 · 益智 · ${NEW_CONTROLS}`);
    expect(before.state.cardText).not.toContain('双人同屏');
    expect(before.state.cardText).not.toContain('玩家 2 WASD');
    for (const copy of [
      '方向键 / WASD 移动旋转',
      '空格硬降 · P 暂停 · R 重开',
      '触屏方向与硬降按钮',
      DUEL_CONTROLS,
    ]) {
      expect(after.state.cardText).toContain(copy);
    }
    expect(readme).toContain(OLD_CONTROLS);
    expect(readme).toContain(DUEL_CONTROLS);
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

describe('evidence/plan-1822 immutable links', () => {
  it('uses only main or commit SHA GitHub links in the README', () => {
    const urls = [...readme.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map(
      (match) => match[1] ?? '',
    );
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      const match =
        /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//.exec(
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
      `https://github.com/yeahdongcn-mk2/playground/blob/${BASELINE_COMMIT}/src/games/tetris/index.ts`,
    );
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/games/tetris/index.ts`,
    );
    expect(readme).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/app/hub.ts`,
    );
  });
});

describe('docs/screenshots/README.md Issue #1822 source index', () => {
  const body = sectionBody(screenshotsReadme, INDEX_HEADING);

  it('registers the evidence directory without copying PNGs', () => {
    expect(body).toContain(
      'https://github.com/yeahdongcn-mk2/playground/blob/main/evidence/plan-1822/README.md',
    );
    expect(body).toContain('../../evidence/plan-1822/README.md');
    expect(body).toContain('**2 张 PNG**');
    expect(body).toContain('不复制 PNG 进 `docs/screenshots/`');
    expect(body).toContain(CAPTURE_COMMAND);
    expect(body).toContain('tests/unit/evidence-plan-1822.test.ts');
  });

  it('pins the Before and After source links to immutable commits', () => {
    expect(body).toContain(BASELINE_COMMIT);
    expect(body).toContain(AFTER_COMMIT);
    expect(body).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${BASELINE_COMMIT}/src/games/tetris/index.ts`,
    );
    expect(body).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/games/tetris/index.ts`,
    );
    expect(body).toContain(
      `https://github.com/yeahdongcn-mk2/playground/blob/${AFTER_COMMIT}/src/app/hub.ts`,
    );
    expect(body).not.toContain('blob/agent/');
  });

  it('uses only main or commit SHA GitHub links in its section', () => {
    const urls = [...body.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map(
      (match) => match[1] ?? '',
    );
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      const match =
        /^https:\/\/github\.com\/yeahdongcn-mk2\/playground\/(?:blob|raw)\/([^/]+)\//.exec(
          url,
        );
      expect(match, `unexpected GitHub URL ${url}`).not.toBeNull();
      const ref = match?.[1] ?? '';
      expect(
        ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
        `non-immutable index ref ${ref} in ${url}`,
      ).toBe(true);
    }
  });

  it('keeps the existing Issue #1821 index section alongside it', () => {
    expect(screenshotsReadme).toContain(
      '## 俄罗斯方块双人视图 Before/After 来源（Issue #1821 / 子任务 t2）',
    );
    expect(screenshotsReadme).toContain(
      'npm run screenshots:container -- evidence/plan-1821/capture.mjs',
    );
    expect(
      existsSync(join(ROOT, 'tests', 'unit', 'evidence-plan-1821.test.ts')),
    ).toBe(true);
  });
});
