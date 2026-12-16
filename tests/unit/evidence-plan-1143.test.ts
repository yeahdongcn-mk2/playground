import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

/**
 * Structure and provenance guard for the #1143 work0-t1 evidence.
 *
 * `evidence/plan-1143/README.md` records the three container-captured PNGs,
 * the three pinned commits and the two product-tree digests; `capture-report.json`
 * records the per-capture DOM, storage preset and network assertions; and
 * `docs/screenshots/README.md` indexes the evidence. This suite never starts a
 * browser, the container or a Vite preview: it re-reads the committed bytes and
 * text, and spawns the capture script only up to its argument / declaration
 * guards, which abort before any build. It fails when a PNG, sha256, viewport,
 * pinned commit, digest, assertion, README row, docs index or repro step drifts
 * away from what was delivered.
 */

// The guard spawns the capture script's argument/pin preflight; bound the
// child and the case so a stuck guard names the failure instead of hanging.
vi.setConfig({ testTimeout: 90_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1143';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const DOCS_README_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');

const SCRIPT_NAME = 'evidence/plan-1143/capture.mjs';
const OLD_LOBBY_COMMIT = '59376313063010e9e4821390f01bded171542ccb';
const OLD_LOBBY_SHORT = '59376313';
const AT_DOCS_MERGE_COMMIT = '14b7a094b234a8dbe73a02384802642cd8ad92af';
const AT_DOCS_MERGE_SHORT = '14b7a094';
const FINAL_COMMIT = 'bbcd28b530122c02a23b81442f4a054bab55e487';
const FINAL_SHORT = 'bbcd28b5';
const OLD_TREE_SHA256 =
  'a97313287990a0b4a720367250cc871aaf0735f198910b620fb90bbf881b98ae';
const NEW_TREE_SHA256 =
  'c1d6adbd2dfeb02445b3aa0d41150f70fedae92ab2e0a62f5b72717c369db29e';
const OLD_FILE_COUNT = 149;
const NEW_FILE_COUNT = 151;
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const DAILY_DATE_KEY = '2026-12-12';
const DAILY_GAME_TITLE = '打砖块';
const THEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const REPORT_RECORD_COUNT = 3;
const ACHIEVEMENT_UNLOCKED = 3;
const ACHIEVEMENT_TOTAL = 18;
const PREVIEW_PORT = 4376;
const VIEWPORT_WIDTH = 1440;
const VIEWPORT_HEIGHT = 1000;
const OLD_TITLE = 'Playground Arcade · 共享游戏框架与六款游戏';
const NEW_TITLE = 'Playground Arcade · 六款游戏，打开就玩';
const OLD_H1 = '一块画布，无限种玩法。';
const NEW_H1 = '街机厅开场，今天这一局。';
const MIN_TOUCH_HEIGHT = 44;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME} --after-commit ${FINAL_COMMIT}`;
const DOCS_HEADING = '## 新大厅与收口合并 Before/After 来源（Issue #1143）';
const PNG_SIGNATURE = '89504e470d0a1a0a';

const SECONDARY_ENTRIES = [
  { key: 'daily', testId: 'enter-daily', href: '#/daily', text: `今日一局 · 已打 ${DAILY_GAME_TITLE}` },
  { key: 'records', testId: 'enter-records', href: '#/records', text: `战绩册 · ${REPORT_RECORD_COUNT} 条` },
  {
    key: 'achievements',
    testId: 'enter-achievements',
    href: '#/achievements',
    text: `成就墙 · ${ACHIEVEMENT_UNLOCKED}/${ACHIEVEMENT_TOTAL}`,
  },
  { key: 'ghosts', testId: 'enter-ghosts', href: '#/ghosts', text: '幽灵墙 →' },
] as const;

const GRID_CARDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'blank',
] as const;

type LaneRole = 'A.before' | 'A.after' | 'B.before' | 'B.after';

interface Shot {
  readonly file: string;
  readonly laneLabel: string;
  readonly laneRoles: readonly LaneRole[];
  readonly commit: string;
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  {
    file: 'before-old-lobby-1440x1000.png',
    laneLabel: 'A Before',
    laneRoles: ['A.before'],
    commit: OLD_LOBBY_COMMIT,
    width: VIEWPORT_WIDTH,
    height: VIEWPORT_HEIGHT,
    size: 338257,
    sha256: '791d0f2ae1c227920459f4eff1fd37c421bb9fc29496c1e992f3012543d479d1',
  },
  {
    file: 'at-docs-merge-1440x1000.png',
    laneLabel: 'A After / B Before',
    laneRoles: ['A.after', 'B.before'],
    commit: AT_DOCS_MERGE_COMMIT,
    width: VIEWPORT_WIDTH,
    height: VIEWPORT_HEIGHT,
    size: 362743,
    sha256: '649c4ce845dfb0821c3f2a2adb3c19be22e62f61082b5f51a8a9737a8b5e4907',
  },
  {
    file: 'after-docs-merge-1440x1000.png',
    laneLabel: 'B After',
    laneRoles: ['B.after'],
    commit: FINAL_COMMIT,
    width: VIEWPORT_WIDTH,
    height: VIEWPORT_HEIGHT,
    size: 362743,
    sha256: '649c4ce845dfb0821c3f2a2adb3c19be22e62f61082b5f51a8a9737a8b5e4907',
  },
];

interface CaptureBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface CaptureEntry {
  readonly testId: string | null;
  readonly tag: string;
  readonly href: string | null;
  readonly text: string;
  readonly rect: CaptureBox | null;
  readonly height: number;
}

interface CaptureEntries {
  readonly daily: CaptureEntry | null;
  readonly records: CaptureEntry | null;
  readonly achievements: CaptureEntry | null;
  readonly ghosts: CaptureEntry | null;
}

interface CaptureDom {
  readonly hash: string;
  readonly title: string;
  readonly h1Count: number;
  readonly h1Text: string;
  readonly eyebrow: string;
  readonly heroActions: readonly {
    readonly testId: string | null;
    readonly tag: string;
    readonly href: string | null;
    readonly text: string;
  }[];
  readonly primaryCtaCount: number;
  readonly primaryCta: CaptureEntry | null;
  readonly heroMadeHref: string | null;
  readonly heroStats: boolean;
  readonly secondaryRow: { readonly childCount: number } | null;
  readonly entries: CaptureEntries;
  readonly about: CaptureEntry | null;
  readonly featured: { readonly testId: string | null; readonly href: string | null } | null;
  readonly gridCards: readonly {
    readonly testId: string | null;
    readonly href: string | null;
    readonly text: string;
  }[];
  readonly placeholderCard: boolean;
  readonly featuresSection: boolean;
  readonly startSection: boolean;
  readonly hubGhost: {
    readonly result: string | null;
    readonly resultText: string;
    readonly durationText: string;
    readonly replayHref: string | null;
    readonly rect: CaptureBox | null;
  } | null;
  readonly scrollY: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly consoleErrors: readonly string[];
  readonly pageErrors: readonly string[];
  readonly network: { readonly fetch: number; readonly xhr: number; readonly websocket: number };
  readonly probeSelfCheck: { readonly fetch: number; readonly xhr: number; readonly websocket: number };
}

interface CaptureAssertion {
  readonly name: string;
  readonly value: unknown;
}

interface Capture {
  readonly file: string;
  readonly lane: string;
  readonly laneRoles: readonly LaneRole[];
  readonly label: string;
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly productFileCount: number;
  readonly viewport: string;
  readonly deviceScaleFactor: number;
  readonly fixedClock: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly sha256: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly scrollAnchor: string;
  readonly assertions: readonly CaptureAssertion[];
  readonly dom: CaptureDom;
}

interface LanePin {
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly productFileCount: number;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly scene: string;
  readonly lanes: {
    readonly A: { readonly label: string; readonly before: LanePin; readonly after: LanePin };
    readonly B: { readonly label: string; readonly before: LanePin; readonly after: LanePin };
  };
  readonly afterCommit: string;
  readonly oldLobbyTreeSha256: string;
  readonly newLobbyTreeSha256: string;
  readonly oldLobbyFileCount: number;
  readonly newLobbyFileCount: number;
  readonly fixedClock: string;
  readonly dailyDateKey: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly captureTarget: string;
  readonly deviceScaleFactor: number;
  readonly viewport: string;
  readonly previewPorts: {
    readonly oldLobby: number;
    readonly atDocsMerge: number;
    readonly afterDocsMerge: number;
  };
  readonly imageDigest: string;
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly dpr: number;
    readonly platform: string;
    readonly image: { readonly digest: string };
  };
  readonly scrollAnchor: string;
  readonly waitCondition: string;
  readonly storagePreset: {
    readonly namespace: string;
    readonly reportHistory: string;
    readonly achievementProgress: string;
    readonly dailyPlayed: string;
    readonly ghostLedger: string;
    readonly reportRecordCount: number;
    readonly achievementUnlocked: number;
    readonly achievementTotal: number;
    readonly dailyDateKey: string;
    readonly dailyGameId: string;
    readonly keys: readonly string[];
  };
  readonly captures: readonly Capture[];
  readonly relations: {
    readonly A: {
      readonly beforeFile: string;
      readonly afterFile: string;
      readonly productTreesDiffer: boolean;
      readonly sha256Differ: boolean;
    };
    readonly B: {
      readonly beforeFile: string;
      readonly afterFile: string;
      readonly productTreesIdentical: boolean;
      readonly byteIdentical: boolean;
    };
  };
}

const readme = readFileSync(README_PATH, 'utf8');
const docsReadme = readFileSync(DOCS_README_PATH, 'utf8');
const script = readFileSync(SCRIPT_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function pngSize(buffer: Buffer): { width: number; height: number } {
  expect(buffer.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex'))).toBe(true);
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function captureFor(file: string): Capture {
  const match = report.captures.find((candidate) => candidate.file.endsWith(`/${file}`));
  if (match === undefined) {
    throw new Error(`missing capture for ${file}`);
  }
  return match;
}

function captureWithRole(role: LaneRole): Capture {
  const match = report.captures.find((candidate) => candidate.laneRoles.includes(role));
  if (match === undefined) {
    throw new Error(`missing capture for ${role}`);
  }
  return match;
}

function assertionValue(capture: Capture, name: string): unknown {
  const assertion = capture.assertions.find((candidate) => candidate.name === name);
  if (assertion === undefined) {
    throw new Error(`${capture.file} has no assertion ${JSON.stringify(name)}`);
  }
  return assertion.value;
}

function rectFullyInViewport(rect: CaptureBox | null): boolean {
  return (
    rect !== null &&
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.width <= VIEWPORT_WIDTH + 1 &&
    rect.y + rect.height <= VIEWPORT_HEIGHT + 1
  );
}

/** The `## 复采命令` section, up to the next level-2 heading. */
function reproSection(text: string): string {
  const heading = '## 复采命令';
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error('README has no 复采命令 section');
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** One level-2 section of the screenshot README, up to the next level-2 heading. */
function docsSection(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`docs/screenshots/README.md has no section: ${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

interface ReadmeRow {
  readonly file: string;
  readonly lane: string;
  readonly commit: string;
  readonly dimensions: string;
  readonly size: string;
  readonly sha256: string;
}

/** Parse the README's PNG table rows into `file -> row` entries. */
function readmeRows(text: string): ReadonlyMap<string, ReadmeRow> {
  const rows = new Map<string, ReadmeRow>();
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) {
      continue;
    }
    const cells = line.split('|').map((cell) => cell.trim());
    const fileCell = cells[1];
    if (fileCell === undefined || !fileCell.startsWith('`') || !fileCell.endsWith('.png`')) {
      continue;
    }
    const file = fileCell.slice(1, -1);
    if (rows.has(file)) {
      throw new Error(`duplicate README table row for ${file}`);
    }
    rows.set(file, {
      file,
      lane: cells[2] ?? '',
      commit: cells[3] ?? '',
      dimensions: cells[4] ?? '',
      size: cells[5] ?? '',
      sha256: (cells[6] ?? '').replaceAll('`', ''),
    });
  }
  return rows;
}

describe('evidence/plan-1143 file set', () => {
  it('commits exactly the three PNGs plus README, report and capture script', () => {
    const expected = [
      ...SHOTS.map((shot) => shot.file),
      'README.md',
      'capture-report.json',
      'capture.mjs',
    ].sort();
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(expected);
  });
});

describe('evidence/plan-1143 PNG bytes', () => {
  it.each(SHOTS)('$file is the recorded $width×$height PNG', (shot) => {
    const path = join(EVIDENCE_DIR, shot.file);
    const buffer = readFileSync(path);
    expect(pngSize(buffer), `${shot.file} PNG size should be 1440×1000`)
      .toEqual({ width: shot.width, height: shot.height });
    expect(statSync(path).size, `${shot.file} file size`).toBe(shot.size);
    expect(sha256(path), `${shot.file} sha256`).toBe(shot.sha256);
  });

  it('keeps Lane A visually different and Lane B byte-identical', () => {
    const before = captureWithRole('A.before');
    const after = captureWithRole('A.after');
    const final = captureWithRole('B.after');
    expect(before.sha256, 'Lane A before/after must differ').not.toBe(after.sha256);
    expect(after.sha256, 'Lane B before/after must be byte-identical').toBe(final.sha256);
    expect(
      readFileSync(join(ROOT, after.file)).equals(readFileSync(join(ROOT, final.file))),
      `${after.file} and ${final.file} must have identical bytes`,
    ).toBe(true);
  });
});

describe('evidence/plan-1143 report metadata', () => {
  it('pins the script, issue, scene and three-lane relation', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1143);
    expect(report.scene).toBe('#/ (lobby first screen)');
    expect(report.afterCommit).toBe(FINAL_COMMIT);
    expect(report.lanes.B.label).toBe(
      '本次收口合并（文档、文档守卫测试与生成计数，均不属于产品树）',
    );
    expect(report.lanes.A.before).toEqual({
      commit: OLD_LOBBY_COMMIT,
      productTreeSha256: OLD_TREE_SHA256,
      productFileCount: OLD_FILE_COUNT,
    });
    expect(report.lanes.A.after).toEqual({
      commit: AT_DOCS_MERGE_COMMIT,
      productTreeSha256: NEW_TREE_SHA256,
      productFileCount: NEW_FILE_COUNT,
    });
    expect(report.lanes.B.before).toEqual({
      commit: AT_DOCS_MERGE_COMMIT,
      productTreeSha256: NEW_TREE_SHA256,
      productFileCount: NEW_FILE_COUNT,
    });
    expect(report.lanes.B.after).toEqual({
      commit: FINAL_COMMIT,
      productTreeSha256: NEW_TREE_SHA256,
      productFileCount: NEW_FILE_COUNT,
    });
    expect(report.oldLobbyTreeSha256).toBe(OLD_TREE_SHA256);
    expect(report.newLobbyTreeSha256).toBe(NEW_TREE_SHA256);
    expect(report.oldLobbyFileCount).toBe(OLD_FILE_COUNT);
    expect(report.newLobbyFileCount).toBe(NEW_FILE_COUNT);
    const beforeCapture = captureWithRole('A.before');
    const atCapture = captureWithRole('A.after');
    const finalCapture = captureWithRole('B.after');
    expect(report.relations.A.productTreesDiffer).toBe(true);
    expect(report.relations.A.sha256Differ).toBe(true);
    expect(report.relations.B.productTreesIdentical).toBe(true);
    expect(report.relations.B.byteIdentical).toBe(true);
    expect(beforeCapture.productTreeSha256).not.toBe(atCapture.productTreeSha256);
    expect(beforeCapture.sha256).not.toBe(atCapture.sha256);
    expect(atCapture.productTreeSha256).toBe(finalCapture.productTreeSha256);
    expect(atCapture.sha256).toBe(finalCapture.sha256);
  });

  it('pins the shared viewport, theme, clock, target and preview ports', () => {
    expect(report.fixedClock).toBe(FIXED_CLOCK);
    expect(report.dailyDateKey).toBe(DAILY_DATE_KEY);
    expect(report.theme).toBe(THEME);
    expect(report.reducedMotion).toBe(REDUCED_MOTION);
    expect(report.locale).toBe(LOCALE);
    expect(report.timezone).toBe(TIMEZONE);
    expect(report.captureTarget).toBe('desktop');
    expect(report.deviceScaleFactor).toBe(1);
    expect(report.viewport).toBe('1440x1000');
    expect(report.previewPorts).toEqual({
      oldLobby: PREVIEW_PORT,
      atDocsMerge: PREVIEW_PORT + 1,
      afterDocsMerge: PREVIEW_PORT + 2,
    });
    expect(report.imageDigest).toBe(IMAGE_DIGEST);
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      dpr: 1,
      platform: 'linux/amd64',
      playwright: '1.64.1',
      browser: '156.0.8078.80',
      image: {
        repository: 'mcr.microsoft.com/playwright',
        tag: 'v1.64.1-noble',
        digest: IMAGE_DIGEST,
      },
    });
    expect(report.scrollAnchor).toBe('first screen (scrollY = 0)');
    expect(report.waitCondition).toContain('networkidle');
    expect(report.waitCondition).toContain('document.fonts.ready');
    expect(report.waitCondition).toContain('300ms');
  });

  it('pins the fixed storage preset used by all three captures', () => {
    const preset = report.storagePreset;
    expect(preset.namespace).toBe('playground:v1');
    expect(preset.reportRecordCount).toBe(REPORT_RECORD_COUNT);
    expect(preset.achievementUnlocked).toBe(ACHIEVEMENT_UNLOCKED);
    expect(preset.achievementTotal).toBe(ACHIEVEMENT_TOTAL);
    expect(preset.dailyDateKey).toBe(DAILY_DATE_KEY);
    expect(preset.dailyGameId).toBe('breakout');
    expect(preset.keys).toEqual([
      'playground:v1:report.history',
      'playground:v1:achievement.progress',
      'playground:v1:daily.history',
      'playground:v1:ghost.history',
    ]);
    expect(JSON.parse(preset.reportHistory).entries).toHaveLength(REPORT_RECORD_COUNT);
    expect(JSON.parse(preset.achievementProgress).plays).toEqual({
      snake: 1,
      tetris: 1,
      '2048': 1,
      breakout: 0,
      minesweeper: 0,
      'zhen-sha': 0,
    });
    expect(JSON.parse(preset.dailyPlayed).entries[0]).toMatchObject({
      date: DAILY_DATE_KEY,
      game: 'breakout',
    });
    expect(JSON.parse(preset.ghostLedger).entries[0]).toMatchObject({
      game: 'zhen-sha',
      run: { result: { status: 'won' } },
    });
  });

  it('records exactly three captures with the expected lane roles and commits', () => {
    expect(report.captures).toHaveLength(3);
    expect(report.captures.map((capture) => capture.laneRoles)).toEqual([
      ['A.before'],
      ['A.after', 'B.before'],
      ['B.after'],
    ]);
    for (const shot of SHOTS) {
      const capture = captureFor(shot.file);
      expect(capture.file, `${shot.file} report file`).toBe(`${EVIDENCE_RELATIVE}/${shot.file}`);
      expect(capture.laneRoles, `${shot.file} lane roles`).toEqual([...shot.laneRoles]);
      expect(capture.commit, `${shot.file} commit`).toBe(shot.commit);
      expect(capture.productTreeSha256, `${shot.file} product tree`).toBe(
        shot.commit === OLD_LOBBY_COMMIT ? OLD_TREE_SHA256 : NEW_TREE_SHA256,
      );
      expect(capture.productFileCount, `${shot.file} product file count`).toBe(
        shot.commit === OLD_LOBBY_COMMIT ? OLD_FILE_COUNT : NEW_FILE_COUNT,
      );
      expect(capture.sha256, `${shot.file} report sha256`).toBe(shot.sha256);
      expect(capture.png, `${shot.file} report PNG size`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(capture.viewport, `${shot.file} viewport`).toBe('1440x1000');
      expect(capture.deviceScaleFactor, `${shot.file} DPR`).toBe(1);
      expect(capture.fixedClock, `${shot.file} clock`).toBe(FIXED_CLOCK);
      expect(capture.theme, `${shot.file} theme`).toBe(THEME);
      expect(capture.reducedMotion, `${shot.file} reduced motion`).toBe(REDUCED_MOTION);
      expect(capture.locale, `${shot.file} locale`).toBe(LOCALE);
      expect(capture.timezone, `${shot.file} timezone`).toBe(TIMEZONE);
      expect(capture.scrollAnchor, `${shot.file} scroll anchor`).toBe(
        'first screen (scrollY = 0)',
      );
    }
  });
});

describe('evidence/plan-1143 per-capture assertions', () => {
  it.each(SHOTS)('$file records the settled first screen and zero network', (shot) => {
    const capture = captureFor(shot.file);
    const dom = capture.dom;
    expect(dom.hash, `${shot.file} hash`).toBe('#/');
    expect(dom.title, `${shot.file} title`).toBe(
      shot.commit === OLD_LOBBY_COMMIT ? OLD_TITLE : NEW_TITLE,
    );
    expect(dom.h1Count, `${shot.file} h1 count`).toBe(1);
    expect(dom.consoleErrors, `${shot.file} console errors`).toEqual([]);
    expect(dom.pageErrors, `${shot.file} page errors`).toEqual([]);
    expect(dom.network, `${shot.file} network`).toEqual({ fetch: 0, xhr: 0, websocket: 0 });
    expect(dom.probeSelfCheck, `${shot.file} probe self-check`).toEqual({
      fetch: 1,
      xhr: 1,
      websocket: 1,
    });
    expect(dom.clientWidth, `${shot.file} client width`).toBe(VIEWPORT_WIDTH);
    expect(dom.scrollWidth, `${shot.file} horizontal scroll`).toBeLessThanOrEqual(
      dom.clientWidth + 1,
    );
    expect(dom.scrollY, `${shot.file} first screen scrollY`).toBe(0);
    expect(dom.primaryCtaCount, `${shot.file} unique primary CTA`).toBe(1);
    expect(dom.primaryCta?.testId, `${shot.file} primary CTA testid`).toBe('enter-zhen-sha');
    expect(dom.primaryCta?.tag, `${shot.file} primary CTA tag`).toBe('A');
    expect(dom.primaryCta?.href, `${shot.file} primary CTA href`).toBe('#/games/zhen-sha');
    expect(dom.featured, `${shot.file} featured card`).toEqual({
      testId: 'game-card-zhen-sha',
      href: '#/games/zhen-sha',
    });
    expect(dom.gridCards.map((card) => card.testId), `${shot.file} grid cards`).toEqual(
      GRID_CARDS.map((id) => `game-card-${id}`),
    );
    expect(
      dom.gridCards.map((card) => card.href),
      `${shot.file} grid card hrefs`,
    ).toEqual(GRID_CARDS.map((id) => `#/games/${id}`));
    expect(dom.hubGhost, `${shot.file} local ghost block`).toMatchObject({
      result: 'won',
      resultText: '胜利',
      durationText: '用时 4.76 秒',
    });
    expect(dom.hubGhost?.replayHref, `${shot.file} ghost replay href`).toMatch(
      /^#\/games\/zhen-sha\?ghost=/,
    );
  });

  it.each(SHOTS)('$file records the expected old/new lobby markers', (shot) => {
    const capture = captureFor(shot.file);
    const dom = capture.dom;
    if (shot.commit === OLD_LOBBY_COMMIT) {
      expect(dom.h1Text, `${shot.file} old h1`).toBe(OLD_H1);
      expect(dom.eyebrow, `${shot.file} old eyebrow`).toContain('SHARED GAME SHELL');
      expect(dom.heroActions, `${shot.file} old hero actions`).toHaveLength(4);
      expect(dom.heroActions.at(-1)?.text, `${shot.file} old framework action`).toBe(
        '看看框架能力',
      );
      expect(dom.heroStats, `${shot.file} old hero stats`).toBe(true);
      expect(dom.featuresSection, `${shot.file} old features section`).toBe(true);
      expect(dom.startSection, `${shot.file} old start section`).toBe(true);
      expect(dom.placeholderCard, `${shot.file} old placeholder card`).toBe(true);
      expect(dom.secondaryRow, `${shot.file} old secondary row wrapper`).toBeNull();
      expect(dom.about, `${shot.file} old about entry`).toBeNull();
      expect(dom.entries.achievements, `${shot.file} old achievements entry`).toBeNull();
      expect(dom.entries.ghosts, `${shot.file} old ghosts entry`).toBeNull();
      expect(dom.entries.daily?.href, `${shot.file} old daily href`).toBe('#/daily');
      expect(dom.entries.daily?.text, `${shot.file} old daily text`).toBe(
        `今日一局 ${DAILY_GAME_TITLE}`,
      );
      expect(dom.entries.records?.href, `${shot.file} old records href`).toBe('#/records');
      expect(dom.entries.records?.text, `${shot.file} old records text`).toBe('战绩册 →');
      return;
    }

    expect(dom.h1Text, `${shot.file} new h1`).toBe(NEW_H1);
    expect(dom.eyebrow, `${shot.file} new eyebrow`).toContain('ARCADE OPEN');
    expect(dom.heroActions, `${shot.file} new hero actions`).toHaveLength(3);
    expect(dom.heroMadeHref, `${shot.file} new source link`).toBe(
      'https://github.com/yeahdongcn-mk2/playground',
    );
    expect(dom.heroStats, `${shot.file} new hero stats`).toBe(false);
    expect(dom.featuresSection, `${shot.file} new features section`).toBe(false);
    expect(dom.startSection, `${shot.file} new start section`).toBe(false);
    expect(dom.placeholderCard, `${shot.file} new placeholder card`).toBe(false);
    expect(dom.secondaryRow?.childCount, `${shot.file} new secondary row`).toBe(
      SECONDARY_ENTRIES.length,
    );
    for (const target of SECONDARY_ENTRIES) {
      const actual = dom.entries[target.key];
      expect(actual, `${shot.file} ${target.key} entry`).not.toBeNull();
      expect(actual?.testId, `${shot.file} ${target.key} testid`).toBe(target.testId);
      expect(actual?.tag, `${shot.file} ${target.key} tag`).toBe('A');
      expect(actual?.href, `${shot.file} ${target.key} href`).toBe(target.href);
      expect(actual?.text, `${shot.file} ${target.key} text`).toBe(target.text);
      expect(actual?.height, `${shot.file} ${target.key} touch height`).toBeGreaterThanOrEqual(
        MIN_TOUCH_HEIGHT,
      );
      expect(
        rectFullyInViewport(actual?.rect ?? null),
        `${shot.file} ${target.key} must be fully on the first screen`,
      ).toBe(true);
    }
    expect(dom.about, `${shot.file} about entry`).toMatchObject({
      testId: 'enter-about',
      tag: 'A',
      href: '#/about',
      text: '这个街机厅是怎么造的 →',
    });
    expect(dom.about?.height, `${shot.file} about touch height`).toBeGreaterThanOrEqual(
      MIN_TOUCH_HEIGHT,
    );
    expect(assertionValue(capture, 'today progress'), `${shot.file} today progress`).toBe(
      `已打 ${DAILY_GAME_TITLE}`,
    );
    expect(assertionValue(capture, 'records count'), `${shot.file} records`).toBe(
      `${REPORT_RECORD_COUNT} 条`,
    );
    expect(assertionValue(capture, 'achievements count'), `${shot.file} achievements`).toBe(
      `${ACHIEVEMENT_UNLOCKED}/${ACHIEVEMENT_TOTAL}`,
    );
  });

  it.each(SHOTS)('$file records the shared network and viewport assertions', (shot) => {
    const capture = captureFor(shot.file);
    expect(assertionValue(capture, 'no console errors'), `${shot.file}`).toBe(true);
    expect(assertionValue(capture, 'no page errors'), `${shot.file}`).toBe(true);
    expect(assertionValue(capture, 'zero fetch/XHR/WebSocket'), `${shot.file}`).toBe(
      'fetch=0, xhr=0, websocket=0',
    );
    expect(assertionValue(capture, 'network probe self-check'), `${shot.file}`).toBe(
      'fetch+1, xhr+1, websocket+1',
    );
    expect(assertionValue(capture, 'no horizontal scroll'), `${shot.file}`).toBe(
      `${VIEWPORT_WIDTH} <= ${VIEWPORT_WIDTH} + 1`,
    );
    expect(assertionValue(capture, 'first screen'), `${shot.file}`).toBe('scrollY = 0');
    expect(assertionValue(capture, 'PNG dimensions'), `${shot.file}`).toBe('1440x1000');
    expect(assertionValue(capture, 'document title'), `${shot.file}`).toBe(
      shot.commit === OLD_LOBBY_COMMIT ? OLD_TITLE : NEW_TITLE,
    );
    expect(assertionValue(capture, 'local ghost block'), `${shot.file}`).toBe(
      'hub-ghost present (胜利, 用时 4.76 秒)',
    );
  });
});

describe('evidence/plan-1143 README', () => {
  it('names the three pinned commits, two product trees and the A/B relation', () => {
    for (const value of [
      OLD_LOBBY_COMMIT,
      OLD_LOBBY_SHORT,
      AT_DOCS_MERGE_COMMIT,
      AT_DOCS_MERGE_SHORT,
      FINAL_COMMIT,
      FINAL_SHORT,
      OLD_TREE_SHA256,
      NEW_TREE_SHA256,
      String(OLD_FILE_COUNT),
      String(NEW_FILE_COUNT),
      FIXED_CLOCK,
      DAILY_DATE_KEY,
      THEME,
      REDUCED_MOTION,
      LOCALE,
      TIMEZONE,
      IMAGE_DIGEST,
      String(PREVIEW_PORT),
      OLD_TITLE,
      NEW_TITLE,
      OLD_H1,
      NEW_H1,
    ]) {
      expect(readme, `README must document ${value}`).toContain(value);
    }
    expect(readme).toContain('1440×1000');
    expect(readme).toContain('DPR 1');
    expect(readme).toContain('不是 mockup');
    expect(readme).toContain('逐字节');
    expect(readme).toContain('748332');
    expect(readme).toContain('文档守卫测试');
    expect(readme).toContain('tests/unit/framework-lobby-docs.test.ts');
    expect(readme).toContain('tests/unit/readme-lobby-docs.test.ts');
    expect(readme).toContain('156.0.8078.80');
    expect(readme).toContain(`${REPORT_RECORD_COUNT} 条`);
    expect(readme).toContain(`${ACHIEVEMENT_UNLOCKED}/${ACHIEVEMENT_TOTAL}`);
    for (const evidence of [
      'evidence/plan-1140',
      'evidence/plan-1141-hub',
      'evidence/plan-1141-about',
      'evidence/plan-1142-hub-today',
      'evidence/plan-1134',
      'evidence/plan-1103',
    ]) {
      expect(readme, `README must link component evidence ${evidence}`).toContain(evidence);
    }
  });

  it('lists every PNG exactly once with its lane, commit, size and sha256', () => {
    const rows = readmeRows(readme);
    expect(rows.size, 'README must list exactly the three PNGs').toBe(SHOTS.length);
    for (const shot of SHOTS) {
      const row = rows.get(shot.file);
      expect(row, `README table row for ${shot.file}`).toBeDefined();
      expect(row?.lane, `${shot.file} lane`).toBe(shot.laneLabel);
      expect(row?.commit, `${shot.file} commit`).toBe(
        `\`${shot.commit.slice(0, 8)}\``,
      );
      expect(row?.dimensions, `${shot.file} dimensions`).toBe(
        `${shot.width}×${shot.height} / ${shot.width}×${shot.height}`,
      );
      expect(row?.size, `${shot.file} file size`).toBe(`${shot.size} B`);
      expect(row?.sha256, `${shot.file} sha256`).toBe(shot.sha256);
    }
  });

  it('documents the executable re-capture command after the pinned archives', () => {
    const repro = reproSection(readme);
    const commandIndex = repro.indexOf(CAPTURE_COMMAND);
    expect(commandIndex, `repro section must contain ${CAPTURE_COMMAND}`).toBeGreaterThanOrEqual(0);
    for (const prerequisite of [
      'git archive 59376313063010e9e4821390f01bded171542ccb',
      'git archive 14b7a094b234a8dbe73a02384802642cd8ad92af',
      'git archive bbcd28b530122c02a23b81442f4a054bab55e487',
      'npm run deps:worktree',
    ]) {
      const index = repro.indexOf(prerequisite);
      expect(
        index,
        `missing reproduction prerequisite ${JSON.stringify(prerequisite)}`,
      ).toBeGreaterThanOrEqual(0);
      expect(index, `reproduction prerequisite must precede the command: ${prerequisite}`)
        .toBeLessThan(commandIndex);
    }
    expect(repro).not.toMatch(/git\s+rev-parse\s+HEAD/);
    expect(repro).not.toMatch(/screenshots[:-]plan-/);
  });

  it('links the real 3 PNGs from the README', () => {
    for (const shot of SHOTS) {
      expect(readme, `README must embed ${shot.file}`).toContain(`](${shot.file})`);
    }
    expect(readme).toContain('3 张 PNG');
  });
});

describe('docs/screenshots/README.md Issue #1143 source index', () => {
  const section = docsSection(docsReadme, DOCS_HEADING);

  it('references the evidence README, the three files and the A/B commits', () => {
    expect(section).toContain('evidence/plan-1143/README.md');
    for (const shot of SHOTS) {
      expect(section, `docs section must reference ${shot.file}`).toContain(shot.file);
      expect(section, `docs section must record ${shot.file} sha256`).toContain(shot.sha256);
    }
    for (const value of [
      OLD_LOBBY_COMMIT,
      OLD_LOBBY_SHORT,
      AT_DOCS_MERGE_COMMIT,
      AT_DOCS_MERGE_SHORT,
      FINAL_COMMIT,
      FINAL_SHORT,
      OLD_TREE_SHA256,
      NEW_TREE_SHA256,
      FIXED_CLOCK,
    ]) {
      expect(section, `docs section must record ${value}`).toContain(value);
    }
    expect(section).toContain('1440×1000');
    expect(section).toContain('DPR 1');
    for (const value of [THEME, REDUCED_MOTION, LOCALE, TIMEZONE]) {
      expect(section, `docs section must record ${value}`).toContain(value);
    }
    expect(section).toContain(CAPTURE_COMMAND);
    expect(section).toContain('748332');
    expect(section).toContain('文档守卫测试');
    expect(section).toContain('建议显式传入');
    expect(section).not.toContain('必须显式');
    expect(section).toContain('capture-report.json');
    expect(section).toContain('afterCommit');
    expect(section).toContain('assertPinnedAfterCommit');
    expect(section).toContain(
      'A「本次大厅」改版 Before 为 `59376313063010e9e4821390f01bded171542ccb`',
    );
    expect(section).toContain('After 为 `14b7a094b234a8dbe73a02384802642cd8ad92af`');
    expect(section).toContain(
      'B「本次收口合并」Before 同为 `14b7a094`，After 为 `bbcd28b530122c02a23b81442f4a054bab55e487`',
    );
    expect(section).toContain('不是 mockup');
    for (const evidence of [
      'evidence/plan-1140',
      'evidence/plan-1141-hub',
      'evidence/plan-1141-about',
      'evidence/plan-1142-hub-today',
      'evidence/plan-1103',
    ]) {
      expect(section, `docs section must link ${evidence}`).toContain(evidence);
    }
  });

  it('does not add image table rows or copy PNGs into docs/screenshots', () => {
    for (const line of section.split('\n')) {
      if (!line.startsWith('|')) {
        continue;
      }
      expect(line, 'the docs index must not add screenshot table rows').not.toMatch(
        /`[^`]+\.png`/,
      );
    }
    expect(section).not.toMatch(/\]\([^)]*\.png\)/);
    expect(section).not.toContain('![');
    expect(readdirSync(join(ROOT, 'docs', 'screenshots')).filter((name) =>
      SHOTS.some((shot) => name === shot.file),
    )).toEqual([]);
    const manifests = readdirSync(join(ROOT, 'docs', 'screenshots')).filter((name) =>
      /^capture-sha256-manifest.*\.json$/.test(name),
    );
    expect(manifests.length).toBeGreaterThan(0);
    for (const manifest of manifests) {
      const text = readFileSync(join(ROOT, 'docs', 'screenshots', manifest), 'utf8');
      expect(text, `${manifest} must not register plan-1143`).not.toContain('plan-1143');
      for (const shot of SHOTS) {
        expect(text, `${manifest} must not register ${shot.file}`).not.toContain(shot.file);
      }
    }
  });
});

describe('evidence/plan-1143 capture script guards', () => {
  it('pins the three commits, two digests and the container/scroll contract', () => {
    for (const value of [
      SCRIPT_NAME,
      OLD_LOBBY_COMMIT,
      AT_DOCS_MERGE_COMMIT,
      FINAL_COMMIT,
      OLD_TREE_SHA256,
      NEW_TREE_SHA256,
      'const OLD_LOBBY_FILE_COUNT = 149;',
      'const NEW_LOBBY_FILE_COUNT = 151;',
      "const OLD_LOBBY_ROOT = '.plan/plan-1143-old-lobby';",
      "const AT_DOCS_MERGE_ROOT = '.plan/plan-1143-at-docs-merge';",
      "const AFTER_DOCS_MERGE_ROOT = '.plan/plan-1143-after-docs-merge';",
      'const FIXED_CLOCK =',
      'computeProductTreeDigest(',
      '--print-capture-targets',
      'assertPortAvailable(',
      "colorScheme: 'dark'",
      "reducedMotion: 'reduce'",
      "locale: 'zh-CN'",
      "timezoneId: 'UTC'",
      'deviceScaleFactor: 1',
      'page.clock.install',
      'page.clock.setFixedTime',
      'scrollY',
      'document.fonts.ready',
      '300',
      'byte-identical',
      'Lane A expected a visible change',
      'Lane B expected byte-identical PNGs',
    ]) {
      expect(script, `capture.mjs must contain ${value}`).toContain(value);
    }
    expect(script).toContain('--after-commit');
    expect(script).toContain('本次收口合并（文档、文档守卫测试与生成计数，均不属于产品树）');
    expect(script).toContain('previous.afterCommit');
    expect(script).toContain('assertPinnedAfterCommit(AFTER_COMMIT)');
    expect(script).toMatch(/child\.signalCode !== null/);
    expect(script).not.toMatch(/git\s+rev-parse\s+HEAD/);
    expect(script).not.toMatch(/screenshots[:-]plan-/);
  });

  it('declares the desktop target and the reserved preview port', () => {
    const result = spawnSync(process.execPath, [SCRIPT_PATH, '--print-capture-targets'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    });
  });

  it('rejects every After commit except the final close-out pin', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--after-commit', '0000000000000000000000000000000000000000'],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status, 'the unpinned After commit must be rejected').not.toBe(0);
    expect(result.stderr).toContain(
      `--after-commit must equal the pinned After commit ${FINAL_COMMIT}`,
    );
  });
});
