import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractEvidenceReproPins } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only structural guard for `evidence/plan-2137/`, the local-data reset
 * Before / After evidence for Issue #2137 task t2.
 *
 * Both phases are captured from ONE fixed product tree, commit c4f814f9:
 * Before seeds every known `playground:v1:` key, After runs the real
 * `#/settings` two-step confirmation and revisits the hub and all six game
 * entries. This suite never launches a browser, builds a tree or writes
 * repository files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = 'evidence/plan-2137';
const EVIDENCE_ROOT = join(ROOT, EVIDENCE_DIR);
const README_PATH = join(EVIDENCE_ROOT, 'README.md');
const REPORT_PATH = join(EVIDENCE_ROOT, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_ROOT, 'capture.mjs');
const SCREENSHOTS_DOC = join(ROOT, 'docs', 'screenshots', 'README.md');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');

const SCRIPT_NAME = 'evidence/plan-2137/capture.mjs';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-2137/capture.mjs';
const PRODUCT_COMMIT = 'c4f814f91bdfc202c958644426a4e04f6184ec40';
const PRODUCT_SHORT = 'c4f814f9';
const PRODUCT_TREE_SHA256 =
  '6c63d297fc28f590bbd281953bd9b4203b519f9868b8ffd859ad9908d63ecbde';
const PRODUCT_FILE_COUNT = 185;
const PRODUCT_ROOT = '.plan/plan-2137-product';
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const IMAGE_TAG = 'v1.64.1-noble';
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const FIXED_NOW_ISO = '2026-12-28T12:00:00.000Z';
const DAILY_DATE = '2026-12-28';
const CLEARED_STATUS = '已清空 41 条';
const SECTION_HEADING =
  '## 清空本机数据 Before/After 来源索引（Issue #2137 / 子任务 t2）';

const VIEWPORTS = [
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
] as const;
const SCENES = [
  { id: 'settings', route: '#/settings' },
  { id: 'settings-reset', route: '#/settings' },
  { id: 'hub', route: '#/' },
  { id: 'snake', route: '#/games/snake?debug=1' },
  { id: 'tetris', route: '#/games/tetris?debug=1' },
  { id: '2048', route: '#/games/2048?debug=1' },
  { id: 'breakout', route: '#/games/breakout?debug=1' },
  { id: 'minesweeper', route: '#/games/minesweeper?debug=1' },
  { id: 'zhen-sha', route: '#/games/zhen-sha?debug=1' },
  { id: 'minesweeper-scores', route: '#/games/minesweeper?debug=1' },
] as const;
const GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;
const EXPECTED_BEST_BEFORE: Readonly<Record<string, string>> = {
  snake: '55',
  tetris: '1600',
  '2048': '1024',
  breakout: '40',
};
const LAST_PLAYED_OFFSET_HOURS: Readonly<Record<string, number>> = {
  snake: 2,
  tetris: 3,
  '2048': 4,
  breakout: 5,
  minesweeper: 6,
  'zhen-sha': 7,
  blank: 8,
};
const EXPECTED_PREFIX_KEYS = [
  'playground:v1:2048.best',
  'playground:v1:2048.best.easy',
  'playground:v1:2048.best.hard',
  'playground:v1:2048.best.normal',
  'playground:v1:2048.difficulty',
  'playground:v1:2048.lastPlayed',
  'playground:v1:2048.run',
  'playground:v1:achievement.progress',
  'playground:v1:blank.lastPlayed',
  'playground:v1:breakout.best.easy',
  'playground:v1:breakout.best.hard',
  'playground:v1:breakout.best.normal',
  'playground:v1:breakout.difficulty',
  'playground:v1:breakout.lastPlayed',
  'playground:v1:breakout.run',
  'playground:v1:daily.history',
  'playground:v1:ghost.history',
  'playground:v1:legacy.unknown.marker',
  'playground:v1:minesweeper.lastPlayed',
  'playground:v1:minesweeper.run',
  'playground:v1:minesweeper.scores',
  'playground:v1:report.history',
  'playground:v1:settings.motion',
  'playground:v1:settings.sound',
  'playground:v1:settings.volume',
  'playground:v1:snake.best.easy',
  'playground:v1:snake.best.hard',
  'playground:v1:snake.best.normal',
  'playground:v1:snake.difficulty',
  'playground:v1:snake.highscore',
  'playground:v1:snake.lastPlayed',
  'playground:v1:snake.run',
  'playground:v1:tetris.best.easy',
  'playground:v1:tetris.best.hard',
  'playground:v1:tetris.best.normal',
  'playground:v1:tetris.difficulty',
  'playground:v1:tetris.lastPlayed',
  'playground:v1:tetris.run',
  'playground:v1:zhen-sha.lastPlayed',
  'playground:v1:zhen-sha.run',
  'playground:v1:zhen-sha.tutorial',
] as const;
const EXPECTED_LAST_PLAYED_KEYS = [
  'playground:v1:2048.lastPlayed',
  'playground:v1:blank.lastPlayed',
  'playground:v1:breakout.lastPlayed',
  'playground:v1:minesweeper.lastPlayed',
  'playground:v1:snake.lastPlayed',
  'playground:v1:tetris.lastPlayed',
  'playground:v1:zhen-sha.lastPlayed',
] as const;
const NON_PREFIX = {
  'other-app:keep': 'keep-other-app',
  'playground:v10:keep': 'keep-v10',
} as const;
const EXPECTED_STORED_VALUES: Readonly<Record<string, string>> = {
  'playground:v1:2048.best': '512',
  'playground:v1:2048.best.hard': '1024',
  'playground:v1:2048.difficulty': 'hard',
  'playground:v1:breakout.best.hard': '40',
  'playground:v1:breakout.difficulty': 'hard',
  'playground:v1:minesweeper.scores':
    '{"version":1,"records":{"beginner":12000,"intermediate":45000,"expert":90000}}',
  'playground:v1:settings.motion': 'reduce',
  'playground:v1:settings.sound': 'off',
  'playground:v1:settings.volume': '37',
  'playground:v1:snake.best.hard': '55',
  'playground:v1:snake.difficulty': 'hard',
  'playground:v1:snake.highscore': '55',
  'playground:v1:tetris.best.hard': '1600',
  'playground:v1:tetris.difficulty': 'hard',
  'playground:v1:zhen-sha.tutorial': 'done',
  'playground:v1:legacy.unknown.marker': 'clear-me',
};
const EXPECTED_FILES = (() => {
  const files: string[] = [];
  for (const phase of ['before', 'after']) {
    for (const viewport of VIEWPORTS) {
      for (const scene of SCENES) {
        files.push(`${phase}-${scene.id}-${viewport.id}.png`);
      }
    }
  }
  return files;
})();

interface Assertion {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}
interface Rect {
  readonly width: number;
  readonly height: number;
}
interface FocusInfo {
  readonly tagName: string | null;
  readonly testId: string | null;
  readonly text: string;
  readonly focusVisible: boolean;
  readonly outlineStyle: string | null;
  readonly outlineWidth: string | null;
  readonly rect?: Rect;
}
interface Probe {
  readonly fetch: number;
  readonly xhr: number;
  readonly ws: number;
}
interface PanelState {
  readonly expanded: string | null;
  readonly hidden: boolean | null;
  readonly yesDisabled: boolean | null;
  readonly yesRect: Rect | null;
  readonly cancelRect: Rect | null;
  readonly statusText: string | null;
  readonly alertText: string | null;
  readonly url: string;
  readonly marker: string | null;
  readonly probe: Probe;
  readonly activeTestId: string | null;
  readonly keys: readonly string[];
  readonly prefixKeys: readonly string[];
  readonly nonPrefix: Readonly<Record<string, string | null>>;
}
interface StorageState {
  readonly keys: readonly string[];
  readonly prefixKeys: readonly string[];
  readonly expectedPrefixKeys: readonly string[];
  readonly nonPrefix: Readonly<Record<string, string | null>>;
  readonly seedNonLastPlayedValues: Readonly<Record<string, string | null>>;
  readonly lastPlayedValues: Readonly<Record<string, string | null>>;
  readonly legacyUnknownPresent: boolean;
}
interface TargetState {
  readonly tagName: string;
  readonly testId: string | null;
  readonly text: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly twentyFourFour: boolean;
}
interface ControlState {
  readonly testId: string | null;
  readonly text: string;
  readonly visible: boolean;
  readonly rect: Rect | null;
  readonly disabled?: boolean | null;
}
interface SettingsState {
  readonly present: boolean;
  readonly soundChecked: boolean | null;
  readonly volumeValue: string | null;
  readonly volumeLabel: string | null;
  readonly motionSystemChecked: boolean | null;
  readonly motionReduceChecked: boolean | null;
  readonly resetExpanded: string | null;
  readonly confirmHidden: boolean | null;
  readonly statusText: string | null;
  readonly alertText: string | null;
  readonly reset: ControlState | null;
  readonly confirm: ControlState | null;
  readonly confirmYes: ControlState | null;
  readonly confirmCancel: ControlState | null;
  readonly home: ControlState | null;
}
interface CardState {
  readonly id: string;
  readonly present: boolean;
  readonly lastPlayed: string | null;
  readonly achievements: string | null;
}
interface HubState {
  readonly dailyText: string | null;
  readonly recordsText: string | null;
  readonly achievementsText: string | null;
  readonly ghost: { readonly present: boolean; readonly text: string | null };
  readonly cards: readonly CardState[];
}
interface GameState {
  readonly id: string;
  readonly present: boolean;
  readonly dataStatus: string | null;
  readonly resumeVisible: boolean;
  readonly discardVisible: boolean;
  readonly promptVisible: boolean;
  readonly resumeText: string | null;
  readonly discardText: string | null;
  readonly primary: ControlState | null;
  readonly best: string | null;
  readonly statusText: string | null;
  readonly pressedDifficulties: readonly string[];
  readonly scoresEmptyVisible: boolean;
  readonly scoreBeginnerText: string | null;
  readonly scoreIntermediateText: string | null;
  readonly scoreExpertText: string | null;
  readonly tutorialHintVisible: boolean;
  readonly tutorialHintText: string | null;
  readonly scoresPanelRect: Rect | null;
  readonly expectedFixedNow: string;
}
interface ShotState {
  readonly url: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly overflow: { readonly scrollWidth: number; readonly clientWidth: number };
  readonly probe: Probe;
  readonly marker: string | null;
  readonly storage: StorageState;
  readonly targets: readonly TargetState[];
  readonly scrollY: number;
  readonly settings?: SettingsState;
  readonly hub?: HubState;
  readonly game?: GameState;
}
interface Shot {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly scene: string;
  readonly route: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly dpr: number;
  readonly locale: string;
  readonly timezone: string;
  readonly state: ShotState;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly Assertion[];
}
interface Interaction {
  readonly phase: 'after';
  readonly scene: 'settings';
  readonly viewportId: string;
  readonly tabCount: number;
  readonly tabTargets: readonly FocusInfo[];
  readonly keysBefore: readonly string[];
  readonly resetFocus: FocusInfo;
  readonly opened: PanelState;
  readonly openFocus: FocusInfo;
  readonly confirmFocus: FocusInfo;
  readonly cancelFocus: FocusInfo;
  readonly cancelled: PanelState;
  readonly cancelReturnFocus: FocusInfo;
  readonly preConfirmFocus: FocusInfo;
  readonly confirmed: PanelState;
  readonly confirmedFocus: FocusInfo;
  readonly navigations: { readonly base: number; readonly after: number };
  readonly requestsDuring: number;
  readonly assertions: readonly Assertion[];
}
interface Comparison {
  readonly scenario: string;
  readonly viewportId: string;
  readonly beforeFile: string;
  readonly afterFile: string;
  readonly beforeSha256: string;
  readonly afterSha256: string;
  readonly bytesIdentical: boolean;
  readonly visibleVisualDifference: boolean;
}
interface Report {
  readonly script: string;
  readonly issue: string;
  readonly subtask: string;
  readonly captureCommand: string;
  readonly productCommit: string;
  readonly productShort: string;
  readonly provenance: {
    readonly commit: string;
    readonly short: string;
    readonly root: string;
    readonly productTreeSha256: string;
    readonly fileCount: number;
  };
  readonly fixedNow: {
    readonly ms: number;
    readonly iso: string;
    readonly dailyDate: string;
  };
  readonly seed: {
    readonly prefix: string;
    readonly prefixKeyCount: number;
    readonly keys: readonly string[];
    readonly nonPrefix: Readonly<Record<string, string>>;
    readonly lastPlayedKeys: readonly string[];
    readonly clearedStatus: string;
  };
  readonly environment: Record<string, unknown>;
  readonly scenes: readonly { readonly id: string; readonly route: string }[];
  readonly viewports: readonly {
    readonly id: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly screenshots: readonly Shot[];
  readonly interactions: readonly Interaction[];
  readonly comparisons: readonly Comparison[];
  readonly assertions: readonly Assertion[];
}

const readme = readFileSync(README_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as Report;
const captureScript = readFileSync(SCRIPT_PATH, 'utf8');
const screenshotsDoc = readFileSync(SCREENSHOTS_DOC, 'utf8');
const docsPins = extractEvidenceReproPins(readme);

function pngHeader(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function git(args: readonly string[]): number {
  return spawnSync('git', [...args], { cwd: ROOT, stdio: 'ignore' }).status ?? 1;
}

function commitExists(commit: string): boolean {
  return git(['cat-file', '-e', `${commit}^{commit}`]) === 0;
}

function isAncestor(ancestor: string, descendant: string): boolean {
  return git(['merge-base', '--is-ancestor', ancestor, descendant]) === 0;
}

function section(heading: string): string {
  const marker = `\n${heading}\n`;
  const start = screenshotsDoc.indexOf(marker);
  expect(
    start,
    `docs/screenshots/README.md 缺少 level-2 章节：${heading}`,
  ).toBeGreaterThanOrEqual(0);
  const bodyStart = start + 1 + heading.length;
  const end = screenshotsDoc.indexOf('\n## ', bodyStart);
  return screenshotsDoc.slice(bodyStart, end === -1 ? undefined : end);
}

function requireValue<T>(value: T | undefined, label: string): T {
  if (value === undefined) {
    throw new Error(`missing ${label}`);
  }
  return value;
}

function shot(phase: 'before' | 'after', scene: string, viewportId: string): Shot {
  return requireValue(
    report.screenshots.find(
      (entry) =>
        entry.phase === phase &&
        entry.scene === scene &&
        entry.viewportId === viewportId,
    ),
    `${phase} ${scene} ${viewportId}`,
  );
}

function settingsOf(entry: Shot): SettingsState {
  return requireValue(entry.state.settings, `${entry.file} settings`);
}

function hubOf(entry: Shot): HubState {
  return requireValue(entry.state.hub, `${entry.file} hub`);
}

function gameOf(entry: Shot): GameState {
  return requireValue(entry.state.game, `${entry.file} game`);
}

function assertionNames(entry: Shot): string[] {
  return entry.assertions.map((assertion) => assertion.name);
}

function expectFocused(info: FocusInfo, testId: string): void {
  expect(info.testId, `expected focus on ${testId}`).toBe(testId);
  expect(info.focusVisible).toBe(true);
  expect(info.outlineStyle).not.toBe('none');
  expect(Number.parseFloat(info.outlineWidth ?? '0')).toBeGreaterThan(0);
}

function expectRectAtLeast44(rect: Rect | null, label: string): void {
  expect(rect, `${label} rect`).not.toBeNull();
  if (rect === null) {
    throw new Error(`${label} rect is null`);
  }
  expect(rect.width, `${label} width`).toBeGreaterThanOrEqual(44);
  expect(rect.height, `${label} height`).toBeGreaterThanOrEqual(44);
}

function expectStorageBoundary(entry: Shot): void {
  const { phase, scene, viewportId, state } = entry;
  expect(Object.entries(NON_PREFIX).every(
    ([key, value]) => state.storage.nonPrefix[key] === value,
  ), `${entry.file} non-prefix keys`).toBe(true);

  if (phase === 'before') {
    expect([...state.storage.prefixKeys].sort(), `${entry.file} Before keys`).toEqual([
      ...EXPECTED_PREFIX_KEYS,
    ]);
    for (const [key, value] of Object.entries(EXPECTED_STORED_VALUES)) {
      expect(
        state.storage.seedNonLastPlayedValues[key],
        `${entry.file} ${key}`,
      ).toBe(value);
    }
    for (const key of EXPECTED_LAST_PLAYED_KEYS) {
      const stored = state.storage.lastPlayedValues[key];
      expect(typeof stored, `${entry.file} ${key}`).toBe('string');
    }
    if (scene === 'settings' || scene === 'settings-reset' || scene === 'hub') {
      for (const [id, hours] of Object.entries(LAST_PLAYED_OFFSET_HOURS)) {
        const key = `playground:v1:${id}.lastPlayed`;
        expect(
          state.storage.lastPlayedValues[key],
          `${entry.file} ${key} seed value`,
        ).toBe(String(FIXED_NOW_MS - hours * 60 * 60 * 1000));
      }
    } else {
      for (const key of EXPECTED_LAST_PLAYED_KEYS) {
        const stored = state.storage.lastPlayedValues[key];
        const id = key.slice(
          'playground:v1:'.length,
          key.length - '.lastPlayed'.length,
        );
        const hours = requireValue(
          LAST_PLAYED_OFFSET_HOURS[id],
          `lastPlayed offset for ${id}`,
        );
        expect(
          [String(FIXED_NOW_MS - hours * 60 * 60 * 1000), String(FIXED_NOW_MS)],
          `${entry.file} ${key}`,
        ).toContain(stored);
      }
    }
    return;
  }

  if (scene === 'settings' || scene === 'settings-reset' || scene === 'hub') {
    expect(
      state.storage.prefixKeys,
      `${entry.file} After settings/hub prefix keys`,
    ).toEqual([]);
  } else {
    const gameId = requireValue(state.game, `${entry.file} game`).id;
    const expectedLastPlayed = `playground:v1:${gameId}.lastPlayed`;
    expect(
      state.storage.prefixKeys,
      `${entry.file} After game includes ${expectedLastPlayed}`,
    ).toContain(expectedLastPlayed);
    expect(
      state.storage.prefixKeys.every((key) => key.endsWith('.lastPlayed')),
      `${entry.file} After game keys`,
    ).toBe(true);
    for (const key of state.storage.prefixKeys) {
      expect(
        state.storage.lastPlayedValues[key],
        `${entry.file} ${key} fresh timestamp`,
      ).toBe(String(FIXED_NOW_MS));
    }
  }
  for (const key of Object.keys(EXPECTED_STORED_VALUES)) {
    expect(
      state.storage.seedNonLastPlayedValues[key],
      `${entry.file} ${key} after clearing`,
    ).toBeNull();
  }
  expect(state.storage.legacyUnknownPresent).toBe(false);
  expect(state.storage.prefixKeys).not.toContain(
    'playground:v1:legacy.unknown.marker',
  );
  expect(state.storage.keys).toContain('other-app:keep');
  expect(state.storage.keys).toContain('playground:v10:keep');
  expect(viewportId.length).toBeGreaterThan(0);
}

describe('evidence/plan-2137 structure', () => {
  it('contains exactly the 40 pinned PNGs, README, capture script and report', () => {
    expect(readdirSync(EVIDENCE_ROOT).sort()).toEqual(
      ['README.md', 'capture-report.json', 'capture.mjs', ...EXPECTED_FILES].sort(),
    );
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2137');
    expect(report.subtask).toBe('t2');
  });

  it('pins the ONE shared product tree and its fixed provenance', () => {
    expect(report.productCommit).toBe(PRODUCT_COMMIT);
    expect(report.productShort).toBe(PRODUCT_SHORT);
    expect(report.provenance).toEqual({
      commit: PRODUCT_COMMIT,
      short: PRODUCT_SHORT,
      root: PRODUCT_ROOT,
      productTreeSha256: PRODUCT_TREE_SHA256,
      fileCount: PRODUCT_FILE_COUNT,
    });
    expect(report.fixedNow).toEqual({
      ms: FIXED_NOW_MS,
      iso: FIXED_NOW_ISO,
      dailyDate: DAILY_DATE,
    });
    expect(docsPins).toEqual([
      { commit: PRODUCT_COMMIT, short: PRODUCT_SHORT },
    ]);
    for (const marker of [
      PRODUCT_COMMIT,
      PRODUCT_SHORT,
      PRODUCT_TREE_SHA256,
      String(PRODUCT_FILE_COUNT),
      `git archive ${PRODUCT_COMMIT} | tar -x -C ${PRODUCT_ROOT}`,
      'npm run deps:worktree',
      CAPTURE_COMMAND,
      'tests/unit/evidence-plan-2137.test.ts',
      '同一棵固定产品树',
      '状态',
      '41',
      'other-app:keep',
      'playground:v10:keep',
      '已清空 41 条',
      '?debug=1',
      '不是 mockup',
      '无横向滚动',
      '44×44',
      '键盘',
      '焦点',
      '零网络',
      '无重载',
    ]) {
      expect(readme).toContain(marker);
    }
  });

  it('records a product commit that is reachable where this branch can prove it', () => {
    if (!commitExists(PRODUCT_COMMIT)) {
      return;
    }
    if (git(['rev-parse', '--verify', 'origin/main']) === 0) {
      expect(isAncestor(PRODUCT_COMMIT, 'origin/main')).toBe(true);
    }
  });

  it('captures both phases, both viewports and every scene from one fixed tree', () => {
    expect(report.scenes).toEqual(SCENES);
    expect(report.viewports).toEqual(VIEWPORTS);
    expect(report.screenshots.map((entry) => entry.file)).toEqual(EXPECTED_FILES);
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: 1,
      platform: 'linux/amd64',
      imageTag: IMAGE_TAG,
      imageDigest: IMAGE_DIGEST,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.seed).toEqual({
      prefix: 'playground:v1:',
      prefixKeyCount: 41,
      keys: [...EXPECTED_PREFIX_KEYS],
      nonPrefix: { ...NON_PREFIX },
      lastPlayedKeys: [...EXPECTED_LAST_PLAYED_KEYS],
      clearedStatus: CLEARED_STATUS,
    });
    expect(captureScript).toContain('CAPTURE_TARGET_IDS.DESKTOP');
    expect(captureScript).toContain('DECLARED_TARGETS');
    expect(captureScript).toContain('computeProductTreeDigest');
    expect(captureScript).toContain('captureStableBytes');
    expect(captureScript).toContain('settleCapturePaint');
    expect(captureScript).toContain('page.clock.setFixedTime(FIXED_NOW_MS)');
    expect(captureScript).toContain('window.__plan2137Probe');
    expect(captureScript).toContain('__plan2137Marker');
    expect(captureScript).toContain('?debug=1');
    expect(captureScript).toContain('SEEDED_VALUES');
    expect(captureScript).toContain('CLEARED_STATUS');
    expect(captureScript).toContain(PRODUCT_COMMIT);
    expect(captureScript).toContain(PRODUCT_TREE_SHA256);
    expect(captureScript).toContain(String(PRODUCT_FILE_COUNT));
    expect(captureScript).toContain("page.keyboard.press('Tab')");
    expect(captureScript).toContain("page.keyboard.press('Enter')");
    expect(captureScript).toContain("page.keyboard.press('Escape')");
    expect(captureScript).toContain('scrollIntoViewIfNeeded');
    expect(captureScript).toContain('visibleVisualDifference');
  });

  it('matches every PNG byte, dimension and sha256 to the report and README table', () => {
    for (const entry of report.screenshots) {
      expect(EXPECTED_FILES).toContain(entry.file);
      const path = join(EVIDENCE_ROOT, entry.file);
      expect(existsSync(path), `${entry.file} 不存在`).toBe(true);
      const bytes = readFileSync(path);
      expect(bytes.length, `${entry.file} 字节数`).toBe(entry.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${entry.file} sha256`,
      ).toBe(entry.sha256);
      const header = pngHeader(bytes);
      expect(header).toEqual(entry.png);
      expect(header).toEqual(entry.viewport);
      expect(entry.theme).toBe('dark');
      expect(entry.reducedMotion).toBe('reduce');
      expect(entry.dpr).toBe(1);
      expect(entry.locale).toBe('zh-CN');
      expect(entry.timezone).toBe('UTC');
      const row = readme
        .split('\n')
        .find(
          (line) =>
            line.includes(`\`${entry.file}\``) &&
            line.includes(String(entry.bytes)) &&
            line.includes(entry.sha256),
        );
      expect(row, `${entry.file} 未出现在 README 截图表格`).toBeDefined();
      const docsCopy = join(DOCS_DIR, entry.file);
      if (existsSync(docsCopy)) {
        expect(
          createHash('sha256').update(readFileSync(docsCopy)).digest('hex'),
          `${entry.file} 不应复制到 docs/screenshots`,
        ).not.toBe(entry.sha256);
      }
      expect(entry.assertions.every((assertion) => assertion.pass)).toBe(true);
      expect(entry.state.viewport).toEqual({
        width: entry.viewport.width,
        height: entry.viewport.height,
      });
      expect(entry.state.overflow.scrollWidth).toBeLessThanOrEqual(
        entry.state.overflow.clientWidth + 1,
      );
      expect(entry.state.probe).toEqual({ fetch: 0, xhr: 0, ws: 0 });
      expect(entry.state.marker).toBe('alive');
      expect(entry.state.targets.length).toBeGreaterThan(0);
      expect(entry.state.targets.every((target) => target.twentyFourFour)).toBe(true);
      expect(assertionNames(entry)).toContain('document has no horizontal scroll');
      expect(assertionNames(entry)).toContain(
        'page itself issued no fetch, XHR or WebSocket',
      );
      expect(assertionNames(entry)).toContain(
        'document marker survived, so the capture never reloaded',
      );
      expect(assertionNames(entry)).toContain(
        'visible #view .button / .game-card controls keep a hit area of at least 44x44 CSS px',
      );
      expect(assertionNames(entry)).toContain(
        'non-prefix neighbouring keys keep their exact values',
      );
      expectStorageBoundary(entry);
    }
  });

  it('asserts settings Before/After, hubs, six game entries and the scores panel at both viewports', () => {
    for (const viewport of VIEWPORTS) {
      for (const phase of ['before', 'after'] as const) {
        const settings = settingsOf(shot(phase, 'settings', viewport.id));
        const resetSettings = settingsOf(
          shot(phase, 'settings-reset', viewport.id),
        );
        if (phase === 'before') {
          expect(settings).toMatchObject({
            present: true,
            soundChecked: false,
            volumeValue: '37',
            volumeLabel: '37',
            motionSystemChecked: false,
            motionReduceChecked: true,
            resetExpanded: 'false',
            confirmHidden: true,
            statusText: '',
            alertText: '',
          });
          expect(resetSettings.statusText).toBe('');
          expect(resetSettings.confirmHidden).toBe(true);
        } else {
          expect(settings).toMatchObject({
            present: true,
            soundChecked: true,
            volumeValue: '100',
            volumeLabel: '100',
            motionSystemChecked: true,
            motionReduceChecked: false,
            resetExpanded: 'false',
            confirmHidden: true,
            statusText: CLEARED_STATUS,
            alertText: '',
          });
          expect(resetSettings.statusText).toBe(CLEARED_STATUS);
          expect(resetSettings.confirmHidden).toBe(true);
        }
        expect(settings.reset?.visible).toBe(true);
        expect(settings.home?.visible).toBe(true);
        expect(settings.home?.rect).not.toBeNull();
        if (settings.home?.rect) {
          expectRectAtLeast44(settings.home.rect, `${phase} settings home`);
        }

        const hub = hubOf(shot(phase, 'hub', viewport.id));
        const cards = new Map(hub.cards.map((card) => [card.id, card]));
        for (const id of GAME_IDS) {
          const card = requireValue(cards.get(id), `${phase} hub card ${id}`);
          expect(card.present).toBe(true);
          if (phase === 'before') {
            expect(card.lastPlayed).toMatch(/^最近游玩 \d+ 小时前$/);
            expect(card.achievements).toBe('成就 1/2');
          } else {
            expect(card.lastPlayed?.endsWith('还没玩过')).toBe(true);
            expect(card.achievements).toBe('成就 0/2');
          }
        }
        if (phase === 'before') {
          expect(hub.dailyText).toContain('今日一局 · 已打');
          expect(hub.recordsText).toBe('战绩册 · 3 条');
          expect(hub.achievementsText).toBe('成就墙 · 7/18');
          expect(hub.ghost.present).toBe(true);
        } else {
          expect(hub.dailyText).toContain('今日一局 · 未打');
          expect(hub.recordsText).toBe('战绩册 · 0 条');
          expect(hub.achievementsText).toBe('成就墙 · 0/18');
          expect(hub.ghost.present).toBe(false);
        }

        for (const id of GAME_IDS) {
          for (const scene of [id, id === 'minesweeper' ? 'minesweeper-scores' : null]) {
            if (scene === null) {
              continue;
            }
            const game = gameOf(shot(phase, scene, viewport.id));
            expect(game.id).toBe(id);
            expect(game.present).toBe(true);
            expect(game.expectedFixedNow).toBe(String(FIXED_NOW_MS));
            if (phase === 'before') {
              expect(game.resumeVisible).toBe(true);
              expect(game.discardVisible).toBe(true);
              if (id === 'snake' || id === 'tetris' || id === '2048' || id === 'breakout') {
                expect(game.best).toBe(EXPECTED_BEST_BEFORE[id]);
                expect(game.pressedDifficulties).toEqual(['hard']);
              }
              if (id === 'minesweeper') {
                expect(game.scoresEmptyVisible).toBe(false);
                expect(game.scoreBeginnerText).not.toBe('—');
                expect(game.scoreIntermediateText).not.toBe('—');
                expect(game.scoreExpertText).not.toBe('—');
              }
              if (id === 'zhen-sha') {
                expect(game.best).toBeNull();
                expect(game.tutorialHintVisible).toBe(false);
              }
              if (scene === 'minesweeper-scores') {
                expect(game.scoresPanelRect).not.toBeNull();
                if (game.scoresPanelRect) {
                  expect(game.scoresPanelRect.height).toBeGreaterThan(0);
                }
              }
            } else {
              expect(game.resumeVisible).toBe(false);
              expect(game.discardVisible).toBe(false);
              if (id === 'snake' || id === 'tetris' || id === '2048' || id === 'breakout') {
                expect(game.best).toBe('0');
                expect(game.pressedDifficulties).toEqual(['normal']);
                expect(game.primary?.visible).toBe(true);
              }
              if (id === 'minesweeper') {
                expect(game.scoresEmptyVisible).toBe(true);
                expect(game.scoreBeginnerText).toBe('—');
                expect(game.scoreIntermediateText).toBe('—');
                expect(game.scoreExpertText).toBe('—');
              }
              if (id === 'zhen-sha') {
                expect(game.best).toBeNull();
              }
              if (scene === 'minesweeper-scores') {
                const rect = game.scoresPanelRect;
                if (rect === null) {
                  throw new Error(
                    `${scene} ${viewport.id} scores panel rect is null`,
                  );
                }
                expect(rect.height).toBeGreaterThan(0);
                expect(rect.width).toBeGreaterThan(0);
                const state = shot(phase, scene, viewport.id).state;
                expect(state.scrollY).toBeGreaterThanOrEqual(0);
              }
            }
          }
        }
      }
    }
  });

  it('records the two keyboard-clear interactions with focus, boundaries, no reload and no network', () => {
    expect(report.interactions.map((entry) => entry.viewportId)).toEqual([
      '1440x1000',
      '320x640',
    ]);
    const expectedBeforeKeys = [
      ...EXPECTED_PREFIX_KEYS,
      'other-app:keep',
      'playground:v10:keep',
    ].sort();
    for (const interaction of report.interactions) {
      expect(interaction.phase).toBe('after');
      expect(interaction.scene).toBe('settings');
      expect(interaction.assertions.every((entry) => entry.pass)).toBe(true);
      expect(interaction.tabCount).toBeGreaterThan(0);
      const lastTab = requireValue(
        interaction.tabTargets.at(-1),
        `${interaction.viewportId} last tab target`,
      );
      expect(lastTab.testId).toBe('settings-reset');
      expect([...interaction.keysBefore].sort()).toEqual(expectedBeforeKeys);
      expectFocused(interaction.resetFocus, 'settings-reset');
      expect(interaction.opened.expanded).toBe('true');
      expect(interaction.opened.hidden).toBe(false);
      expect(interaction.opened.yesDisabled).toBe(false);
      expect(interaction.opened.keys.length).toBe(expectedBeforeKeys.length);
      expectRectAtLeast44(interaction.opened.yesRect, 'confirm yes');
      expectRectAtLeast44(interaction.opened.cancelRect, 'confirm cancel');
      expectFocused(interaction.openFocus, 'settings-reset');
      expectFocused(interaction.confirmFocus, 'settings-reset-confirm-yes');
      expectFocused(interaction.cancelFocus, 'settings-reset-cancel');
      expect(interaction.cancelled.expanded).toBe('false');
      expect(interaction.cancelled.hidden).toBe(true);
      expect([...interaction.cancelled.keys].sort()).toEqual(expectedBeforeKeys);
      expectFocused(interaction.cancelReturnFocus, 'settings-reset');
      expectFocused(interaction.preConfirmFocus, 'settings-reset-confirm-yes');
      expectFocused(interaction.confirmedFocus, 'settings-reset');
      expect(interaction.confirmed.statusText).toBe(CLEARED_STATUS);
      expect(interaction.confirmed.alertText).toBe('');
      expect(interaction.confirmed.expanded).toBe('false');
      expect(interaction.confirmed.hidden).toBe(true);
      expect(interaction.confirmed.activeTestId).toBe('settings-reset');
      expect(interaction.confirmed.prefixKeys).toEqual([]);
      expect([...interaction.confirmed.keys].sort()).toEqual(
        ['other-app:keep', 'playground:v10:keep'].sort(),
      );
      expect(interaction.confirmed.nonPrefix).toEqual(NON_PREFIX);
      expect(interaction.confirmed.marker).toBe('alive');
      expect(interaction.confirmed.url.endsWith('/#/settings')).toBe(true);
      expect(interaction.confirmed.probe).toEqual({ fetch: 0, xhr: 0, ws: 0 });
      expect(interaction.navigations.after).toBe(interaction.navigations.base);
      expect(interaction.requestsDuring).toBe(0);
    }
  });

  it('asserts every Before / After pair is different and every report assertion passes', () => {
    expect(report.comparisons.length).toBe(SCENES.length * VIEWPORTS.length);
    for (const comparison of report.comparisons) {
      const before = shot('before', comparison.scenario, comparison.viewportId);
      const after = shot('after', comparison.scenario, comparison.viewportId);
      expect(comparison.beforeFile).toBe(before.file);
      expect(comparison.afterFile).toBe(after.file);
      expect(comparison.beforeSha256).toBe(before.sha256);
      expect(comparison.afterSha256).toBe(after.sha256);
      expect(comparison.bytesIdentical).toBe(false);
      expect(comparison.visibleVisualDifference).toBe(true);
      expect(before.sha256).not.toBe(after.sha256);
    }
    expect(report.assertions.every((entry) => entry.pass)).toBe(true);
    expect(report.assertions.length).toBeGreaterThanOrEqual(4);
  });

  it('appends only a plan-2137 index section to docs/screenshots without PNG copies or manifest changes', () => {
    const body = section(SECTION_HEADING);
    expect(body).toContain('../../evidence/plan-2137/README.md');
    expect(body).toContain('../../evidence/plan-2137/capture-report.json');
    expect(body).toContain('npm run screenshots:container -- evidence/plan-2137/capture.mjs');
    expect(body).toContain(PRODUCT_COMMIT);
    expect(body).toContain(PRODUCT_SHORT);
    expect(body).toContain(PRODUCT_TREE_SHA256);
    expect(body).toContain('tests/unit/evidence-plan-2137.test.ts');
    expect(body).toContain('不是 mockup');
    expect(body).not.toContain('.png');
    expect(body).not.toContain('![');
    expect(
      body.split('\n').some((line) => line.trimStart().startsWith('|')),
      '索引章节不应新增截图表格行',
    ).toBe(false);
    const indexed = [
      ...body.matchAll(/evidence\/plan-(\d+)\//g),
    ].map((match) => match[1]);
    expect(new Set(indexed)).toEqual(new Set(['2137']));
    expect(screenshotsDoc.indexOf(SECTION_HEADING)).toBeGreaterThan(0);
    expect(screenshotsDoc.indexOf('\n## ', screenshotsDoc.indexOf(SECTION_HEADING) + 1)).toBe(-1);

    const manifestFiles = readdirSync(DOCS_DIR).filter((name) =>
      /^capture-sha256-manifest.*\.json$/.test(name),
    );
    expect(manifestFiles.length).toBeGreaterThan(0);
    for (const manifestFile of manifestFiles) {
      const manifest = readFileSync(join(DOCS_DIR, manifestFile), 'utf8');
      expect(manifest, `${manifestFile} 不应包含 plan-2137 索引`).not.toContain(
        'evidence/plan-2137',
      );
      for (const entry of report.screenshots) {
        expect(manifest, `${manifestFile} 不应登记 plan-2137 的 sha256`).not.toContain(
          entry.sha256,
        );
      }
    }
  });
});
