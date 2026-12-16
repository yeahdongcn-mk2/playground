import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

/**
 * Structure and provenance guard for the #1142 work0-t1 lobby "today"
 * Before / After evidence.
 *
 * `evidence/plan-1142-hub-today/README.md` records the eight container-captured
 * PNGs, the two pinned product commits and the product-tree digests;
 * `capture-report.json` carries the per-capture DOM, storage preset and network
 * assertions. This suite never starts a browser, the container or a Vite
 * preview: it re-reads the committed bytes and text, and spawns the capture
 * script only up to its argument / declaration guards, which abort before any
 * build. It fails when a PNG, sha256, viewport, pinned commit, digest,
 * assertion, README row or repro step drifts away from what was delivered.
 */

// The guard spawns the capture script's argument/pin preflight; bound the
// child and the case so a stuck guard names the failure instead of hanging.
vi.setConfig({ testTimeout: 90_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1142-hub-today';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const SCRIPT_NAME = 'evidence/plan-1142-hub-today/capture.mjs';
const BEFORE_COMMIT = '81b6b8de0ff30fb805a50f885780825585093b62';
const BEFORE_SHORT = '81b6b8de';
const AFTER_COMMIT = '99705e5d572d5a84dc06e49f9b91478043a805b0';
const AFTER_SHORT = '99705e5d';
const BEFORE_TREE_SHA256 =
  '5b906c23b272810f0cc64d552f2d58db22c2710c9a39335220110e7dc29e8ae3';
const AFTER_TREE_SHA256 =
  '085b7c0630cd1af64776b81a6d82894c1b9536ec9eafaa0ec684f77ee90f5c51';
const BEFORE_FILE_COUNT = 151;
const AFTER_FILE_COUNT = 151;
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const DAILY_DATE_KEY = '2026-12-12';
const DAILY_GAME_ID = 'breakout';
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
const PREVIEW_PORT = 4374;
const SCROLL_ANCHOR = '.hero-secondary-entries (fully in view)';
const SCENE = '#/ (lobby hero secondary-entries row)';
const HUB_TITLE = 'Playground Arcade · 六款游戏，打开就玩';
const H1_TEXT = '街机厅开场，今天这一局。';
const MIN_TOUCH_HEIGHT = 44;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME} --after-commit ${AFTER_COMMIT}`;
const PNG_SIGNATURE = '89504e470d0a1a0a';

type Phase = 'before' | 'after';
type PlayState = 'unplayed' | 'played';

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly state: PlayState;
  readonly viewport: '1440x1000' | '320x640';
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  {
    file: 'before-unplayed-1440x1000.png',
    phase: 'before',
    state: 'unplayed',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    sha256: 'e6c6768985299b2f62113a4a46e56bbe0689752064e3b95825448fd30b4ffa70',
  },
  {
    file: 'before-played-1440x1000.png',
    phase: 'before',
    state: 'played',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    sha256: 'e6c6768985299b2f62113a4a46e56bbe0689752064e3b95825448fd30b4ffa70',
  },
  {
    file: 'after-unplayed-1440x1000.png',
    phase: 'after',
    state: 'unplayed',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    sha256: 'e35924514bf92b5961b540d4177c5674b3aa79943f306a28aea572b1f51b7e0f',
  },
  {
    file: 'after-played-1440x1000.png',
    phase: 'after',
    state: 'played',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    sha256: '728e161cfdb750e85fd435c7eb63cac67b1a1834a8b03fed45ba42e3230b16ff',
  },
  {
    file: 'before-unplayed-320x640.png',
    phase: 'before',
    state: 'unplayed',
    viewport: '320x640',
    width: 320,
    height: 640,
    sha256: 'f7a7040297491dd32afe280fae73e1746ffa0987d9cd352d8514ddbf27b17924',
  },
  {
    file: 'before-played-320x640.png',
    phase: 'before',
    state: 'played',
    viewport: '320x640',
    width: 320,
    height: 640,
    sha256: 'f7a7040297491dd32afe280fae73e1746ffa0987d9cd352d8514ddbf27b17924',
  },
  {
    file: 'after-unplayed-320x640.png',
    phase: 'after',
    state: 'unplayed',
    viewport: '320x640',
    width: 320,
    height: 640,
    sha256: '9ca2eba51d967c466a0fec03e85bd1794e0258252f06eb7d5113d56c08894c48',
  },
  {
    file: 'after-played-320x640.png',
    phase: 'after',
    state: 'played',
    viewport: '320x640',
    width: 320,
    height: 640,
    sha256: 'b286d7a8db9af36fbaf6cf25134523789ca0ffa89a6153c5eec83a10d60506f4',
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
  readonly row: { readonly rect: CaptureBox | null; readonly childCount: number } | null;
  readonly entries: CaptureEntries;
  readonly dailyGameTitle: string;
  readonly scrollY: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly consoleErrors: readonly string[];
  readonly pageErrors: readonly string[];
  readonly network: {
    readonly fetch: number;
    readonly xhr: number;
    readonly websocket: number;
  };
  readonly probeSelfCheck: {
    readonly fetch: number;
    readonly xhr: number;
    readonly websocket: number;
  };
}

interface CaptureAssertion {
  readonly name: string;
  readonly value: unknown;
}

interface Capture {
  readonly file: string;
  readonly phase: Phase;
  readonly state: PlayState;
  readonly stateLabel: string;
  readonly viewport: string;
  readonly sha256: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly scrollAnchor: string;
  readonly assertions: readonly CaptureAssertion[];
  readonly dom: CaptureDom;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly scene: string;
  readonly beforeCommit: string;
  readonly afterCommit: string;
  readonly beforeProductTreeSha256: string;
  readonly afterProductTreeSha256: string;
  readonly beforeProductFileCount: number;
  readonly afterProductFileCount: number;
  readonly fixedClock: string;
  readonly dailyDateKey: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly captureTarget: string;
  readonly deviceScaleFactor: number;
  readonly previewPorts: { readonly before: number; readonly after: number };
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
    readonly reportRecordCount: number;
    readonly achievementUnlocked: number;
    readonly achievementTotal: number;
    readonly unplayedKeys: readonly string[];
    readonly playedKeys: readonly string[];
    readonly dailyDateKey: string;
    readonly dailyGameId: string;
  };
  readonly captures: readonly Capture[];
}

const readme = readFileSync(README_PATH, 'utf8');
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

function assertionValue(capture: Capture, name: string): unknown {
  const assertion = capture.assertions.find((candidate) => candidate.name === name);
  if (assertion === undefined) {
    throw new Error(`${capture.file} has no assertion ${JSON.stringify(name)}`);
  }
  return assertion.value;
}

function rectFullyInViewport(
  rect: CaptureBox | null,
  width: number,
  height: number,
): boolean {
  return (
    rect !== null &&
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.width <= width + 1 &&
    rect.y + rect.height <= height + 1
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

interface ReadmeRow {
  readonly file: string;
  readonly version: string;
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
    if (
      fileCell === undefined ||
      !fileCell.startsWith('`') ||
      !fileCell.endsWith('.png`')
    ) {
      continue;
    }
    const file = fileCell.slice(1, -1);
    rows.set(file, {
      file,
      version: cells[2] ?? '',
      size: cells[3] ?? '',
      sha256: (cells[5] ?? '').replaceAll('`', ''),
    });
  }
  return rows;
}

describe('evidence/plan-1142-hub-today file set', () => {
  it('commits exactly the eight PNGs plus README, report and capture script', () => {
    const expected = [
      ...SHOTS.map((shot) => shot.file),
      'README.md',
      'capture-report.json',
      'capture.mjs',
    ].sort();
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(expected);
  });
});

describe('evidence/plan-1142-hub-today PNG bytes', () => {
  it.each(SHOTS)('$file is the recorded $width×$height PNG', (shot) => {
    const path = join(EVIDENCE_DIR, shot.file);
    const buffer = readFileSync(path);
    expect(sha256(path), `${shot.file} sha256`).toBe(shot.sha256);
    expect(pngSize(buffer), `${shot.file} PNG size`).toEqual({
      width: shot.width,
      height: shot.height,
    });
    const capture = captureFor(shot.file);
    expect(capture.png).toEqual({ width: shot.width, height: shot.height });
    expect(capture.sha256).toBe(shot.sha256);
    expect(capture.phase).toBe(shot.phase);
    expect(capture.state).toBe(shot.state);
    expect(capture.stateLabel).toBe(shot.state === 'unplayed' ? '今日未打' : '今日已打');
    expect(capture.viewport).toBe(shot.viewport);
    expect(capture.scrollAnchor).toBe(SCROLL_ANCHOR);
  });
});

describe('evidence/plan-1142-hub-today provenance', () => {
  it('pins the two fixed product commits and their product-tree digests', () => {
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1142);
    expect(report.scene).toBe(SCENE);
    expect(report.beforeCommit).toBe(BEFORE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.beforeProductTreeSha256).toBe(BEFORE_TREE_SHA256);
    expect(report.afterProductTreeSha256).toBe(AFTER_TREE_SHA256);
    expect(report.beforeProductFileCount).toBe(BEFORE_FILE_COUNT);
    expect(report.afterProductFileCount).toBe(AFTER_FILE_COUNT);
    expect(report.captures).toHaveLength(SHOTS.length);
  });

  it('pins the shared capture context and viewports', () => {
    expect(report.fixedClock).toBe(FIXED_CLOCK);
    expect(report.dailyDateKey).toBe(DAILY_DATE_KEY);
    expect(report.theme).toBe(THEME);
    expect(report.reducedMotion).toBe(REDUCED_MOTION);
    expect(report.locale).toBe(LOCALE);
    expect(report.timezone).toBe(TIMEZONE);
    expect(report.captureTarget).toBe('desktop');
    expect(report.deviceScaleFactor).toBe(1);
    expect(report.previewPorts).toEqual({ before: PREVIEW_PORT, after: PREVIEW_PORT + 1 });
    expect(report.imageDigest).toBe(IMAGE_DIGEST);
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      dpr: 1,
      platform: 'linux/amd64',
      image: { digest: IMAGE_DIGEST },
    });
    expect(report.scrollAnchor).toBe(SCROLL_ANCHOR);
    expect(report.waitCondition).toContain('networkidle');
    expect(report.waitCondition).toContain('document.fonts.ready');
    expect(report.waitCondition).toContain(SCROLL_ANCHOR.replace(' (fully in view)', ''));
    expect(report.waitCondition).toContain('300ms');
  });

  it('pins the shared storage preset and the per-state daily key', () => {
    const preset = report.storagePreset;
    expect(preset.namespace).toBe('playground:v1');
    expect(preset.reportRecordCount).toBe(REPORT_RECORD_COUNT);
    expect(preset.achievementUnlocked).toBe(ACHIEVEMENT_UNLOCKED);
    expect(preset.achievementTotal).toBe(ACHIEVEMENT_TOTAL);
    expect(preset.dailyDateKey).toBe(DAILY_DATE_KEY);
    expect(preset.dailyGameId).toBe(DAILY_GAME_ID);
    expect(preset.unplayedKeys).toEqual([
      'playground:v1:report.history',
      'playground:v1:achievement.progress',
    ]);
    expect(preset.playedKeys).toEqual([
      'playground:v1:report.history',
      'playground:v1:achievement.progress',
      'playground:v1:daily.history',
    ]);

    const history = JSON.parse(preset.reportHistory) as {
      version: number;
      entries: readonly { card: { gameId: string } }[];
    };
    expect(history.version).toBe(1);
    expect(history.entries).toHaveLength(REPORT_RECORD_COUNT);

    const progress = JSON.parse(preset.achievementProgress) as {
      version: number;
      plays: Record<string, number>;
      dailyDays: number;
    };
    expect(progress.version).toBe(1);
    expect(progress.dailyDays).toBe(1);
    expect(progress.plays).toEqual({
      snake: 1,
      tetris: 1,
      '2048': 1,
      breakout: 0,
      minesweeper: 0,
      'zhen-sha': 0,
    });

    const daily = JSON.parse(preset.dailyPlayed) as {
      version: number;
      entries: readonly { date: string; game: string; card: { gameId: string } }[];
    };
    expect(daily.version).toBe(1);
    expect(daily.entries).toHaveLength(1);
    expect(daily.entries[0]?.date).toBe(DAILY_DATE_KEY);
    expect(daily.entries[0]?.game).toBe(DAILY_GAME_ID);
    expect(daily.entries[0]?.card.gameId).toBe(DAILY_GAME_ID);
  });

  it('keeps the capture script pinned to the same commits, digests and port', () => {
    expect(script).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(script).toContain(`const PINNED_AFTER_COMMIT = '${AFTER_COMMIT}';`);
    expect(script).toContain(`const BEFORE_TREE_SHA256 =`);
    expect(script).toContain(BEFORE_TREE_SHA256);
    expect(script).toContain(AFTER_TREE_SHA256);
    expect(script).toContain(`const BEFORE_FILE_COUNT = ${BEFORE_FILE_COUNT};`);
    expect(script).toContain(`const AFTER_FILE_COUNT = ${AFTER_FILE_COUNT};`);
    expect(script).toContain(`const DEFAULT_PREVIEW_PORT = ${PREVIEW_PORT};`);
    expect(script).toContain('computeProductTreeDigest');
    expect(script).toContain(`const SCRIPT_NAME = '${SCRIPT_NAME}';`);
    expect(script).not.toContain('git rev-parse HEAD');
    expect(script).not.toContain('screenshots:plan-');
  });

  it('binds the dark, reduced-motion, UTC context and the fixed clock', () => {
    expect(script).toContain("colorScheme: 'dark'");
    expect(script).toContain("reducedMotion: 'reduce'");
    expect(script).toContain("locale: 'zh-CN'");
    expect(script).toContain("timezoneId: 'UTC'");
    expect(script).toContain('deviceScaleFactor: 1');
    expect(script).toContain(`const FIXED_CLOCK = '${FIXED_CLOCK}';`);
    expect(script).toContain('await page.clock.install({ time: new Date(FIXED_CLOCK) });');
    expect(script).toContain('await page.clock.setFixedTime(new Date(FIXED_CLOCK));');
    expect(script).toContain(
      "await page.locator('.hero-secondary-entries').scrollIntoViewIfNeeded();",
    );
    for (const viewport of ['1440x1000', '320x640']) {
      expect(script).toContain(viewport);
    }
    expect(script).toContain("const STORAGE_NAMESPACE = 'playground:v1';");
    expect(script).toContain(':report.history');
    expect(script).toContain(':achievement.progress');
    expect(script).toContain(':daily.history');
  });
});

describe('evidence/plan-1142-hub-today capture guards', () => {
  it('rejects a different After commit before any build starts', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--after-commit', '0'.repeat(40)],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status).not.toBe(0);
    expect(`${result.stderr}${result.stdout}`).toContain(
      `--after-commit must equal the pinned After commit ${AFTER_COMMIT}`,
    );
  });

  it('declares the desktop target and default preview port to the container entry', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    });
  });
});

describe('evidence/plan-1142-hub-today per-capture assertions', () => {
  const expectedDaily = (shot: Shot): string => {
    if (shot.phase === 'before') {
      return `今日一局 ${DAILY_GAME_TITLE}`;
    }
    return shot.state === 'played'
      ? `今日一局 · 已打 ${DAILY_GAME_TITLE}`
      : `今日一局 · 未打 ${DAILY_GAME_TITLE}`;
  };

  it.each(SHOTS)('$file records the settled lobby DOM and zero network', (shot) => {
    const capture = captureFor(shot.file);
    const dom = capture.dom;
    expect(dom.hash).toBe('#/');
    expect(dom.title).toBe(HUB_TITLE);
    expect(dom.h1Count).toBe(1);
    expect(dom.h1Text).toBe(H1_TEXT);
    expect(dom.consoleErrors).toEqual([]);
    expect(dom.pageErrors).toEqual([]);
    expect(dom.network).toEqual({ fetch: 0, xhr: 0, websocket: 0 });
    expect(dom.probeSelfCheck).toEqual({ fetch: 1, xhr: 1, websocket: 1 });
    expect(dom.clientWidth).toBe(shot.width);
    expect(dom.scrollWidth).toBeLessThanOrEqual(dom.clientWidth + 1);
    if (shot.width === 1440) {
      expect(dom.scrollY, '1440x1000 keeps the first screen').toBe(0);
    } else {
      expect(dom.scrollY, '320x640 scrolls the row into view').toBeGreaterThan(0);
    }
    expect(dom.row?.childCount).toBe(shot.phase === 'before' ? 3 : 4);
    expect(rectFullyInViewport(dom.row?.rect ?? null, shot.width, shot.height)).toBe(true);
    expect(dom.dailyGameTitle).toBe(DAILY_GAME_TITLE);
  });

  it.each(SHOTS)('$file renders the expected today row entries', (shot) => {
    const capture = captureFor(shot.file);
    const { entries } = capture.dom;

    const daily = entries.daily;
    expect(daily, `${shot.file} daily entry`).not.toBeNull();
    expect(daily?.tag).toBe('A');
    expect(daily?.testId).toBe('enter-daily');
    expect(daily?.href).toBe('#/daily');
    expect(daily?.text).toBe(expectedDaily(shot));
    expect(daily?.height).toBeGreaterThanOrEqual(MIN_TOUCH_HEIGHT);
    expect(rectFullyInViewport(daily?.rect ?? null, shot.width, shot.height)).toBe(true);

    const records = entries.records;
    expect(records?.tag).toBe('A');
    expect(records?.testId).toBe('enter-records');
    expect(records?.href).toBe('#/records');
    expect(records?.text).toBe(
      shot.phase === 'before' ? '战绩册 →' : `战绩册 · ${REPORT_RECORD_COUNT} 条`,
    );
    expect(records?.height).toBeGreaterThanOrEqual(MIN_TOUCH_HEIGHT);
    expect(rectFullyInViewport(records?.rect ?? null, shot.width, shot.height)).toBe(true);

    const ghosts = entries.ghosts;
    expect(ghosts?.tag).toBe('A');
    expect(ghosts?.testId).toBe('enter-ghosts');
    expect(ghosts?.href).toBe('#/ghosts');
    expect(ghosts?.text).toBe('幽灵墙 →');
    expect(ghosts?.height).toBeGreaterThanOrEqual(MIN_TOUCH_HEIGHT);
    expect(rectFullyInViewport(ghosts?.rect ?? null, shot.width, shot.height)).toBe(true);

    const achievements = entries.achievements;
    if (shot.phase === 'before') {
      expect(achievements, `${shot.file} must not have the t1 achievements entry`).toBeNull();
      expect(assertionValue(capture, 'achievements entry absent')).toBe(true);
    } else {
      expect(achievements?.tag).toBe('A');
      expect(achievements?.testId).toBe('enter-achievements');
      expect(achievements?.href).toBe('#/achievements');
      expect(achievements?.text).toBe(
        `成就墙 · ${ACHIEVEMENT_UNLOCKED}/${ACHIEVEMENT_TOTAL}`,
      );
      expect(achievements?.height).toBeGreaterThanOrEqual(MIN_TOUCH_HEIGHT);
      expect(rectFullyInViewport(achievements?.rect ?? null, shot.width, shot.height)).toBe(
        true,
      );
    }

    expect(assertionValue(capture, 'no console errors')).toBe(true);
    expect(assertionValue(capture, 'no page errors')).toBe(true);
    expect(assertionValue(capture, 'zero fetch/XHR/WebSocket')).toBe(
      'fetch=0, xhr=0, websocket=0',
    );
    expect(assertionValue(capture, 'network probe self-check')).toBe(
      'fetch+1, xhr+1, websocket+1',
    );
    expect(assertionValue(capture, 'no horizontal scroll')).toBe(
      `${shot.width} <= ${shot.width} + 1`,
    );
    expect(assertionValue(capture, 'daily text')).toBe(expectedDaily(shot));
    expect(assertionValue(capture, 'PNG dimensions')).toBe(`${shot.width}x${shot.height}`);
  });

  it('keeps the Before state pair byte-identical because the old lobby ignores today', () => {
    for (const viewport of ['1440x1000', '320x640'] as const) {
      const unplayed = captureFor(`before-unplayed-${viewport}.png`);
      const played = captureFor(`before-played-${viewport}.png`);
      expect(unplayed.sha256).toBe(played.sha256);
      expect(unplayed.dom.entries.daily?.text).toBe(played.dom.entries.daily?.text);
      expect(unplayed.dom.entries.daily?.text).not.toContain('未打');
      expect(unplayed.dom.entries.daily?.text).not.toContain('已打');
    }
  });

  it('keeps the After state pair distinct only by the today status', () => {
    for (const viewport of ['1440x1000', '320x640'] as const) {
      const unplayed = captureFor(`after-unplayed-${viewport}.png`);
      const played = captureFor(`after-played-${viewport}.png`);
      expect(unplayed.sha256).not.toBe(played.sha256);
      expect(unplayed.dom.entries.daily?.text).toBe(
        `今日一局 · 未打 ${DAILY_GAME_TITLE}`,
      );
      expect(played.dom.entries.daily?.text).toBe(
        `今日一局 · 已打 ${DAILY_GAME_TITLE}`,
      );
      expect(unplayed.dom.entries.records?.text).toBe(played.dom.entries.records?.text);
      expect(unplayed.dom.entries.achievements?.text).toBe(
        played.dom.entries.achievements?.text,
      );
    }
  });
});

describe('evidence/plan-1142-hub-today README', () => {
  it('names the two fixed commits, digests and shared capture context', () => {
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(BEFORE_SHORT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(AFTER_SHORT);
    expect(readme).toContain(BEFORE_TREE_SHA256);
    expect(readme).toContain(AFTER_TREE_SHA256);
    expect(readme).toContain(String(BEFORE_FILE_COUNT));
    expect(readme).toContain(FIXED_CLOCK);
    expect(readme).toContain(DAILY_DATE_KEY);
    expect(readme).toContain(DAILY_GAME_TITLE);
    expect(readme).toContain(THEME);
    expect(readme).toContain(REDUCED_MOTION);
    expect(readme).toContain(LOCALE);
    expect(readme).toContain(TIMEZONE);
    expect(readme).toContain(IMAGE_DIGEST);
    expect(readme).toContain(String(PREVIEW_PORT));
    expect(readme).toContain('1440×1000');
    expect(readme).toContain('320×640');
    expect(readme).toContain('不是 mockup');
    expect(readme).toContain('≥ 44px');
    expect(readme).toContain(`${REPORT_RECORD_COUNT} 条`);
    expect(readme).toContain(`${ACHIEVEMENT_UNLOCKED}/${ACHIEVEMENT_TOTAL}`);
  });

  it('states that the Before state pair is identical, not duplicated evidence', () => {
    expect(readme).toContain('文案相同');
    expect(readme).toContain('sha256');
    expect(readme).toContain('不是重复造假');
    expect(readme).toContain(
      'e6c6768985299b2f62113a4a46e56bbe0689752064e3b95825448fd30b4ffa70',
    );
    expect(readme).toContain(
      'f7a7040297491dd32afe280fae73e1746ffa0987d9cd352d8514ddbf27b17924',
    );
  });

  it('lists every PNG with the captured version, size and sha256', () => {
    const rows = readmeRows(readme);
    for (const shot of SHOTS) {
      const row = rows.get(shot.file);
      expect(row, `README row for ${shot.file}`).toBeDefined();
      expect(row?.version).toBe(shot.phase === 'before' ? 'Before' : 'After');
      expect(row?.size).toBe(
        `${shot.width}×${shot.height} / ${shot.width}×${shot.height}`,
      );
      expect(row?.sha256).toBe(shot.sha256);
    }
  });

  it('documents the executable re-capture command after both pinned archives', () => {
    const repro = reproSection(readme);
    const commandIndex = repro.indexOf(CAPTURE_COMMAND);
    expect(commandIndex).toBeGreaterThanOrEqual(0);
    for (const prerequisite of [
      `mkdir -p .plan/plan-1142-hub-today-before .plan/plan-1142-hub-today-after`,
      `git archive ${BEFORE_COMMIT}`,
      `git archive ${AFTER_COMMIT}`,
      'npm run deps:worktree',
    ]) {
      const index = repro.indexOf(prerequisite);
      expect(index, `missing reproduction prerequisite ${JSON.stringify(prerequisite)}`)
        .toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(commandIndex);
    }
    expect(repro).not.toMatch(/git\s+rev-parse\s+HEAD/);
    expect(repro).not.toMatch(/screenshots[:-]plan-/);
  });

  it('links the real 8 PNGs from the README', () => {
    for (const shot of SHOTS) {
      expect(readme).toContain(`](${shot.file})`);
    }
    expect(readme).toContain('8 张 PNG');
  });
});
