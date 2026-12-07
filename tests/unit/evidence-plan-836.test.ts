import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PLAYWRIGHT_IMAGE_PIN } from '../../scripts/lib/capture-env.mjs';
import { parseDocDimensions } from '../../scripts/lib/screenshot-doc-dims.mjs';

/**
 * Structure guard for the #836 t1 Before / After evidence: the daily round.
 *
 * The committed PNGs are produced by `evidence/plan-836/capture.mjs` inside the
 * fixed Playwright container. This suite does not run the capture; it re-reads
 * the committed bytes and fails when the file list, PNG sizes, sha256 values,
 * observed states, README links or the docs index section drift away from the
 * recorded evidence.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-836');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');
const DOCS_README_PATH = join(DOCS_DIR, 'README.md');

/** Daily feature baseline and the product commit the after phase serves. */
const BEFORE_COMMIT = '0f12a78f50cdd976f816a3c137cba158f136d045';
const BEFORE_SHORT = '0f12a78f';
const AFTER_COMMIT = 'dd48120a68d47e82fb1711cf9b65a76ddf6df588';
const AFTER_SHORT = 'dd48120a';
const VIEWPORT = { width: 1280, height: 800, label: '1280x800' };
const FIXED_CLOCK = '2026-12-08T12:00:00Z';
const DAILY_DATE = '2026-12-08';
const DAILY_GAME_ID = 'zhen-sha';
const DAILY_START_HREF = `#/games/${DAILY_GAME_ID}?daily=${DAILY_DATE}`;
const DOCS_HEADING = '## 每日一局 Before/After 来源（Issue #836 / 子任务 1）';
const REPRODUCTION_COMMAND =
  'npm run screenshots:container -- evidence/plan-836/capture.mjs';
const PNG_SIGNATURE = '89504e470d0a1a0a';

const PHASES = ['before', 'after'] as const;
type Phase = (typeof PHASES)[number];

const SHOTS = [
  {
    key: 'beforeHub',
    file: 'before-hub-1280x800.png',
    phase: 'before',
  },
  {
    key: 'afterHub',
    file: 'after-hub-1280x800.png',
    phase: 'after',
  },
  {
    key: 'afterDailyUnplayed',
    file: 'after-daily-unplayed-1280x800.png',
    phase: 'after',
  },
  {
    key: 'afterDailyPlayed',
    file: 'after-daily-played-1280x800.png',
    phase: 'after',
  },
] as const satisfies ReadonlyArray<{
  readonly key: string;
  readonly file: string;
  readonly phase: Phase;
}>;

type ShotKey = (typeof SHOTS)[number]['key'];

const EVIDENCE_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'capture-report.json',
  'capture.mjs',
].sort();

interface CaptureMeta {
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly engine: string;
  readonly browserVersion: string;
  readonly imageDigest: string;
  readonly viewport: string;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly timezone: string;
  readonly clock: string;
  readonly captureCommand: string;
  readonly phases: readonly string[];
}

interface CaptureShot {
  readonly file: string;
  readonly phase: Phase;
  readonly pngSha256: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly engine: string;
  readonly browserVersion: string;
  readonly url: string;
  readonly viewport: string;
  readonly dpr: number;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly timezone: string;
  readonly clock: string;
  readonly source: string;
  readonly waitCondition: string;
  readonly observed: Record<string, unknown>;
}

interface CaptureReport {
  readonly meta: CaptureMeta;
  readonly phases: Record<string, string>;
  readonly shots: Record<ShotKey, CaptureShot>;
}

interface ReadmeRow {
  readonly file: string;
  readonly phase: Phase;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly sha256: string;
}

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Read the PNG IHDR and return the actual image size. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  expect(bytes.subarray(0, 8).toString('hex'), `PNG ${path} 的签名`).toBe(
    PNG_SIGNATURE,
  );
  expect(bytes.readUInt32BE(8), `PNG ${path} 的 IHDR 长度`).toBe(13);
  expect(bytes.toString('ascii', 12, 16), `PNG ${path} 的 IHDR`).toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Parse the evidence README's screenshot table into `file -> row`. */
function parseReadmeRows(text: string): Map<string, ReadmeRow> {
  const rows = new Map<string, ReadmeRow>();
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) {
      continue;
    }
    const cells = line.split('|').map((cell) => cell.trim());
    const fileMatch = /^`([^`]+\.png)`$/.exec(cells[1] ?? '');
    const sizeMatch = /^(\d+)×(\d+)\s*\/\s*(\d+)×(\d+)$/.exec(cells[4] ?? '');
    const dprMatch = /^(\d+)$/.exec(cells[5] ?? '');
    const shaMatch = /^`([0-9a-f]{64})`$/.exec(cells[6] ?? '');
    const rawPhase = cells[2];
    const phase: Phase | null =
      rawPhase === 'Before' ? 'before' : rawPhase === 'After' ? 'after' : null;
    if (
      fileMatch?.[1] === undefined ||
      sizeMatch === null ||
      dprMatch?.[1] === undefined ||
      shaMatch?.[1] === undefined ||
      phase === null
    ) {
      continue;
    }
    const file = fileMatch[1];
    if (rows.has(file)) {
      throw new Error(`README 截图表格重复登记了 ${file}`);
    }
    rows.set(file, {
      file,
      phase,
      width: Number(sizeMatch[1]),
      height: Number(sizeMatch[2]),
      dpr: Number(dprMatch[1]),
      sha256: shaMatch[1],
    });
  }
  return rows;
}

/** Parse the docs index's「`file` — `sha256`」lines into `file -> sha256`. */
function parseDocsShaRows(text: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const match of text.matchAll(
    /^\s*- `([^`]+\.png)` — `([0-9a-f]{64})`\s*$/gm,
  )) {
    const file = match[1];
    const sha = match[2];
    if (file === undefined || sha === undefined) {
      continue;
    }
    if (rows.has(file)) {
      throw new Error(`docs 章节重复登记了 ${file}`);
    }
    rows.set(file, sha);
  }
  return rows;
}

/** The text of one level-2 docs section, up to the next level-2 heading. */
function docsSection(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`docs/screenshots/README.md 缺少章节：${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** Every repository-local Markdown link target in one README. */
function localLinks(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (target === undefined) {
      continue;
    }
    if (/^(?:https?:|mailto:|#)/.test(target)) {
      continue;
    }
    const clean = target.split('#')[0]?.split('?')[0];
    if (clean !== undefined && clean !== '') {
      targets.push(clean);
    }
  }
  return targets;
}

const readme = readText(README_PATH);
const script = readText(SCRIPT_PATH);
const report = JSON.parse(readText(REPORT_PATH)) as CaptureReport;
const docsReadme = readText(DOCS_README_PATH);
const readmeRows = parseReadmeRows(readme);
const docs = docsSection(docsReadme, DOCS_HEADING);
const docsShaRows = parseDocsShaRows(docs);

describe('evidence/plan-836', () => {
  it('commits the capture script, README, report and exactly four PNGs', () => {
    expect(existsSync(README_PATH), 'README 不存在').toBe(true);
    expect(existsSync(SCRIPT_PATH), 'capture.mjs 不存在').toBe(true);
    expect(existsSync(REPORT_PATH), 'capture-report.json 不存在').toBe(true);
    expect(readdirSync(EVIDENCE_DIR).sort(), 'evidence/plan-836 的文件清单').toEqual(
      EVIDENCE_FILES,
    );
  });

  it('declares a real container capture with the pinned baseline', () => {
    for (const text of [readme, docs]) {
      expect(text, 'README 必须声明真实 Chromium 采集').toContain('真实 Chromium');
      expect(text, 'README 必须声明不是 mockup').toContain('不是 mockup');
    }
    expect(readme, 'README 缺少 headless 说明').toContain('headless');
    expect(readme, 'README 缺少容器采集说明').toContain('容器');
    for (const marker of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      '.plan/plan-836-before',
      'git archive 0f12a78f',
      '--phase before',
      '--phase after',
      'CAPTURE_TARGET_IDS.DESKTOP',
      'createDesktopContext',
      'setFixedTime',
      'timezoneId',
      'reducedMotion',
      'networkidle',
      'assertBeforeHub',
      'readPngSize',
      'printCaptureTargets',
    ]) {
      expect(script, `capture.mjs 缺少 ${marker} 声明`).toContain(marker);
    }
    // The Before lane is the pre-feature hub, not the #835 404 evidence.
    expect(script, 'capture.mjs 不能复用 #835 的 404 证据').not.toContain(
      'plan-835',
    );
    expect(script, 'capture.mjs 不能复用 #835 的 87cc4f39 基线').not.toContain(
      '87cc4f39',
    );
  });

  it('runs every assertion before the screenshot it guards', () => {
    const beforeStart = script.indexOf('async function runBefore(');
    const afterStart = script.indexOf('async function runAfter(');
    const phaseStart = script.indexOf('async function capturePhase(');
    expect(beforeStart, '缺少 runBefore').toBeGreaterThanOrEqual(0);
    expect(afterStart, '缺少 runAfter').toBeGreaterThanOrEqual(0);
    expect(phaseStart, '缺少 capturePhase').toBeGreaterThanOrEqual(0);

    const beforeBody = script.slice(beforeStart, afterStart);
    const afterBody = script.slice(afterStart, phaseStart);
    const assertBeforeCapture = (
      body: string,
      assertion: string,
      capture: string,
    ) => {
      const assertionAt = body.indexOf(assertion);
      const captureAt = body.indexOf(capture);
      expect(assertionAt, `${capture} 之前缺少断言 ${assertion}`).toBeGreaterThanOrEqual(0);
      expect(captureAt, `缺少截图调用 ${capture}`).toBeGreaterThanOrEqual(0);
      expect(
        assertionAt,
        `${capture} 的断言必须位于截图之前`,
      ).toBeLessThan(captureAt);
    };

    assertBeforeCapture(beforeBody, 'assertBeforeHub(hub)', "'beforeHub'");
    assertBeforeCapture(afterBody, "hub.href !== '#/daily'", "'afterHub'");
    assertBeforeCapture(
      afterBody,
      "unplayed.route !== 'daily'",
      "'afterDailyUnplayed'",
    );
    assertBeforeCapture(
      afterBody,
      "played.result !== '胜利'",
      "'afterDailyPlayed'",
    );
  });

  it('records the pinned build, viewport, theme and clock in the report', () => {
    expect(report.meta.baselineCommit, 'Before 基线 commit').toBe(BEFORE_COMMIT);
    expect(report.meta.baselineShort).toBe(BEFORE_SHORT);
    expect(report.meta.afterCommit, 'After 产品 commit').toBe(AFTER_COMMIT);
    expect(report.meta.afterShort).toBe(AFTER_SHORT);
    expect(report.meta.engine, '引擎').toBe('Chromium');
    expect(report.meta.browserVersion).not.toBe('');
    expect(
      report.meta.imageDigest,
      'capture-report.json 必须来自固定 Playwright 容器镜像',
    ).toBe(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(report.meta.viewport).toBe(VIEWPORT.label);
    expect(report.meta.viewportPixels).toEqual({
      width: VIEWPORT.width,
      height: VIEWPORT.height,
    });
    expect(report.meta.dpr).toBe(1);
    expect(report.meta.theme).toBe('dark');
    expect(report.meta.reducedMotion).toBe('reduce');
    expect(report.meta.timezone).toBe('UTC');
    expect(report.meta.clock).toBe(FIXED_CLOCK);
    expect(report.meta.captureCommand).toContain('capture.mjs --phase');
    expect(report.meta.phases).toEqual([...PHASES]);
    expect(report.phases, 'capture-report.json phases').toEqual({
      before: `${BEFORE_SHORT} (baseline hub without 「今日一局」)`,
      after: `${AFTER_SHORT} (current worktree, daily page + hub entry)`,
    });
  });

  it('records the asserted Before / After states, not just file names', () => {
    expect(report.shots.beforeHub.observed).toMatchObject({
      route: 'home',
      dailyEntry: false,
      dailyText: false,
    });
    expect(report.shots.afterHub.observed).toMatchObject({
      route: 'home',
      href: '#/daily',
    });
    expect(String(report.shots.afterHub.observed.text)).toContain('今日一局');
    expect(String(report.shots.afterHub.observed.text)).toContain('镇煞');
    expect(report.shots.afterDailyUnplayed.observed).toMatchObject({
      route: 'daily',
      gameId: DAILY_GAME_ID,
      date: DAILY_DATE,
      startHref: DAILY_START_HREF,
      heading: '每日一局',
    });
    expect(report.shots.afterDailyPlayed.observed).toMatchObject({
      route: 'daily',
      result: '胜利',
      streak: '连续 1 天',
    });
  });

  it('keeps every PNG at 1280x800 with its recorded sha256, in report and README', () => {
    expect(
      Object.values(report.shots)
        .map((shot) => shot.file)
        .sort(),
      'capture-report.json 的 PNG 文件清单',
    ).toEqual(SHOTS.map((shot) => shot.file).sort());
    expect(
      [...readmeRows.keys()].sort(),
      'README 截图表格的 PNG 文件清单',
    ).toEqual(SHOTS.map((shot) => shot.file).sort());

    for (const shot of SHOTS) {
      const row = report.shots[shot.key];
      expect(row.file, `${shot.key} 的文件名`).toBe(shot.file);
      expect(row.phase, `${shot.file} 的版本`).toBe(shot.phase);
      expect(row.engine, `${shot.file} 的引擎`).toBe('Chromium');
      expect(row.viewport, `${shot.file} 的视口`).toBe(VIEWPORT.label);
      expect(row.dpr, `${shot.file} 的 DPR`).toBe(1);
      expect(row.theme, `${shot.file} 的主题`).toBe('dark');
      expect(row.reducedMotion, `${shot.file} 的动效`).toBe('reduce');
      expect(row.timezone, `${shot.file} 的时区`).toBe('UTC');
      expect(row.clock, `${shot.file} 的固定时钟`).toBe(FIXED_CLOCK);
      expect(row.source, `${shot.file} 的来源`).toContain(
        shot.phase === 'before' ? BEFORE_SHORT : AFTER_SHORT,
      );
      expect(row.waitCondition, `${shot.file} 的等待条件`).toContain(
        'fonts.ready',
      );

      const path = join(EVIDENCE_DIR, shot.file);
      expect(existsSync(path), `缺少 PNG 文件 ${shot.file}`).toBe(true);
      if (!existsSync(path)) {
        continue;
      }
      const actualSize = pngSize(path);
      const actualSha = sha256(path);
      expect(row.png, `${shot.file} 记录的 PNG 尺寸`).toEqual({
        width: VIEWPORT.width,
        height: VIEWPORT.height,
      });
      expect(actualSize, `PNG ${shot.file} 的实际 IHDR 尺寸`).toEqual({
        width: VIEWPORT.width,
        height: VIEWPORT.height,
      });
      expect(row.pngSha256, `${shot.file} 记录的 sha256 与实际 PNG 不一致`).toBe(
        actualSha,
      );

      const readmeRow = readmeRows.get(shot.file);
      expect(readmeRow, `README 截图表格缺少 ${shot.file} 的行`).toBeDefined();
      if (readmeRow !== undefined) {
        expect(readmeRow.phase, `README ${shot.file} 的版本`).toBe(shot.phase);
        expect(
          { width: readmeRow.width, height: readmeRow.height },
          `README ${shot.file} 的 PNG 尺寸`,
        ).toEqual({ width: VIEWPORT.width, height: VIEWPORT.height });
        expect(readmeRow.dpr, `README ${shot.file} 的 DPR`).toBe(1);
        expect(
          readmeRow.sha256,
          `README ${shot.file} 的 sha256 与实际 PNG 不一致`,
        ).toBe(actualSha);
      }
      expect(readme, `README 缺少 ${shot.file} 的 Markdown 图片链接`).toContain(
        `](${shot.file})`,
      );
    }
  });

  it('indexes the evidence in docs/screenshots without copying the PNGs', () => {
    expect(docs, 'docs 章节缺少 Before 完整 commit').toContain(BEFORE_COMMIT);
    expect(docs, 'docs 章节缺少 Before 短号').toContain(BEFORE_SHORT);
    expect(docs, 'docs 章节缺少 After 完整 commit').toContain(AFTER_COMMIT);
    expect(docs, 'docs 章节缺少 After 短号').toContain(AFTER_SHORT);
    expect(docs, 'docs 章节缺少基线目录准备').toContain(
      'mkdir -p .plan/plan-836-before',
    );
    expect(docs, 'docs 章节缺少基线归档命令').toContain(
      'git archive 0f12a78f',
    );
    expect(docs, 'docs 章节缺少复现命令').toContain(REPRODUCTION_COMMAND);
    expect(docs, 'docs 章节缺少 --phase before').toContain('--phase before');
    expect(docs, 'docs 章节缺少 --phase after').toContain('--phase after');
    expect(docs, 'docs 章节缺少证据 README 链接').toContain(
      '../../evidence/plan-836/README.md',
    );
    for (const marker of [
      '1280×800',
      'DPR 1',
      '真实 Chromium',
      'headless',
      '不是 mockup',
      '容器',
      'reducedMotion',
      'UTC',
      FIXED_CLOCK,
      '新增页面',
      '没有基线截图',
      '#/daily',
      '胜利',
      '连续 1 天',
    ]) {
      expect(docs, `docs 章节缺少「${marker}」`).toContain(marker);
    }
    expect(
      [...docsShaRows.keys()].sort(),
      'docs 章节的「文件名 — sha256」配对清单',
    ).toEqual(SHOTS.map((shot) => shot.file).sort());
    for (const shot of SHOTS) {
      const row = report.shots[shot.key];
      expect(
        docsShaRows.get(shot.file),
        `docs 章节 ${shot.file} 的 sha256 必须与该文件名在同一行配对`,
      ).toBe(row.pngSha256);
    }
    expect(
      parseDocDimensions(docs),
      'docs 章节不能新增截图尺寸表格行',
    ).toEqual([]);
  });

  it('keeps docs/screenshots and the sha256 manifests free of the new PNGs', () => {
    const docsPngs = readdirSync(DOCS_DIR).filter((file) =>
      file.endsWith('.png'),
    );
    for (const shot of SHOTS) {
      expect(
        docsPngs,
        `docs/screenshots 不能新增 ${shot.file}`,
      ).not.toContain(shot.file);
    }
    expect(
      docsPngs.filter((file) => file.includes('plan-836')),
      'docs/screenshots 不能出现 plan-836 命名的 PNG',
    ).toEqual([]);

    const manifests = readdirSync(DOCS_DIR).filter(
      (file) =>
        file.startsWith('capture-sha256-manifest') && file.endsWith('.json'),
    );
    expect(manifests.length, '应存在 sha256 清单').toBeGreaterThan(0);
    for (const manifest of manifests) {
      const text = readFileSync(join(DOCS_DIR, manifest), 'utf8');
      expect(text, `${manifest} 不能出现 plan-836`).not.toContain('plan-836');
      for (const shot of SHOTS) {
        expect(text, `${manifest} 不能登记 ${shot.file}`).not.toContain(
          shot.file,
        );
      }
    }
  });

  it('resolves every local link in the evidence README and the docs index', () => {
    for (const target of localLinks(readme)) {
      expect(
        existsSync(resolve(EVIDENCE_DIR, target)),
        `README 相对链接不存在：${target}`,
      ).toBe(true);
    }
    for (const target of localLinks(docs)) {
      expect(
        existsSync(resolve(DOCS_DIR, target)),
        `docs 章节相对链接不存在：${target}`,
      ).toBe(true);
    }
  });
});
