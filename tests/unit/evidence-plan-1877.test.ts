import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { gamepadHintFor } from '../../src/share/gamepad-controls';

/**
 * Structural guard for the Zhen Sha gamepad connection hint Before / After
 * evidence (Issue #1877 / t2 / PR #1893).
 *
 * The four PNGs are produced by `evidence/plan-1877/t2/capture.mjs` inside the
 * fixed Playwright container from two git-archive product trees: Before is the
 * main baseline 3d82e8f6 and After is 6bd508a4, whose product source matches
 * the final implementation commit a4a8f037. Both trees receive the same
 * injected fake standard gamepad. This suite never runs the capture; it
 * re-reads the committed bytes and fails when the file list, PNG dimensions /
 * sha256 values, commit identifiers, provenance, README recipe, injected
 * gamepad scenario or asserted hint copy drifts. It also keeps the merged
 * evidence revision 6bd508a4 tied to the current Zhen Sha view: the view must
 * keep rendering the shared `gamepadHintFor('zhen-sha')` copy as the single
 * `gamepad-hint` element shown in the After captures.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1877/t2';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCREENSHOT_INDEX_PATH = join(ROOT, 'docs', 'screenshots', 'README.md');
const INDEX_HEADING =
  '## 镇煞手柄连接提示 Before/After 来源（Issue #1877 / 子任务 t2）';
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;

const BEFORE_COMMIT = '3d82e8f6f0cf3b87a7cc9902443e321a53b9b503';
const BEFORE_SHORT = '3d82e8f6';
const AFTER_COMMIT = '6bd508a4de75949fc09079f75a15d047dfd16879';
const AFTER_SHORT = '6bd508a4';
const PINNED_FILES = {
  view: 'src/games/zhen-sha/zhen-sha-view.ts',
  css: 'src/games/zhen-sha/zhen-sha.css',
  appCss: 'src/styles/app.css',
  keyboard: 'src/share/keyboard-controls.ts',
  gamepadControls: 'src/share/gamepad-controls.ts',
  gamepad: 'src/core/gamepad.ts',
} as const;
const BEFORE_HASHES = {
  view: '2f398a3719873bd734aecf3c821e9a2d947db24feaf87df544eadfaa64e3918e',
  css: '26c69028e6d5c2b2cecfe4879e6d5fde01c98052dd154f3d53e940c9fda75372',
  appCss: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
  keyboard: 'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a',
  gamepadControls: 'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119',
  gamepad: '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c',
} as const;
const AFTER_HASHES = {
  view: '933b256ac5a930e493df683ddf9c4d59ca937fae2b806aecd617e7f03cc44515',
  css: 'b4fae518274a2c939c75bbacc6dcaab3bcbf04e9931183e0d10cd3b0596dd158',
  appCss: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
  keyboard: 'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a',
  gamepadControls: 'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119',
  gamepad: '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c',
} as const;
const HINT_COPY = 'A 按下格挡并蓄势，松开蓄势后棍击，Y 重新开始';
const PNG_SIGNATURE = '89504e470d0a1a0a';

type Phase = 'before' | 'after';
type ViewportName = 'desktop-1440x1000' | 'mobile-320x640';

interface Viewport {
  readonly kind: string;
  readonly name: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
}

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}

interface Assertions {
  readonly statusPlaying: boolean;
  readonly noHorizontalOverflow: boolean;
  readonly hintsCount: number;
  readonly controlsCount: number;
  readonly gamepadHintsCount: number;
  readonly gamepadHintText: string | null;
  readonly gamepadHintVisible: boolean;
  readonly gamepadApiAvailable: boolean;
  readonly connectedGamepads: number;
  readonly firstPadMapping: string | null;
  readonly keyboardHelp: boolean;
  readonly pageErrors: number;
}

interface StateBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface CaptureState {
  readonly status: string;
  readonly h1: string;
  readonly hints: readonly { readonly label: string; readonly text: string }[];
  readonly hintsText: string;
  readonly gamepadHints: readonly string[];
  readonly gamepadHintBox: StateBox | null;
  readonly gamepadProbe: {
    readonly apiAvailable: boolean;
    readonly connectedPadCount: number;
    readonly firstPadConnected: boolean;
    readonly firstPadMapping: string | null;
  };
  readonly hintsBox: StateBox | null;
  readonly controls: readonly {
    readonly label: string;
    readonly description: string;
    readonly keycaps: readonly string[];
  }[];
  readonly controlsText: string;
  readonly controlsBox: StateBox | null;
  readonly controlsHeading: string;
  readonly controlsStyle: {
    readonly lineHeight: string;
    readonly overflowWrap: string;
  } | null;
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
}

interface CaptureRecord {
  readonly name: string;
  readonly phase: Phase;
  readonly viewport: ViewportName;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly state: CaptureState;
  readonly assertions: Assertions;
}

interface CaptureReport {
  readonly title: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly captureCommand: string;
  readonly engine: string;
  readonly browserVersion: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly tutorialStorage: { readonly key: string; readonly value: string };
  readonly page: string;
  readonly provenance: {
    readonly before: { readonly commit: string; readonly hashes: typeof BEFORE_HASHES };
    readonly after: { readonly commit: string; readonly hashes: typeof AFTER_HASHES };
  };
  readonly viewports: readonly Viewport[];
  readonly records: readonly CaptureRecord[];
}

const VIEWPORTS: readonly Viewport[] = [
  { kind: 'desktop', name: 'desktop-1440x1000', width: 1440, height: 1000, dpr: 1 },
  {
    kind: 'touch-mobile',
    name: 'mobile-320x640',
    width: 320,
    height: 640,
    dpr: 2.625,
  },
];

const SHOTS: readonly Shot[] = [
  {
    file: 'before-zhen-sha-gamepad-hint-desktop-1440x1000.png',
    phase: 'before',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1175,
    sha256: '4508a27e4869f78fa0e46be91faa72bb74dfb36108c8d018fb2f92478762ed74',
  },
  {
    file: 'before-zhen-sha-gamepad-hint-mobile-320x640.png',
    phase: 'before',
    viewport: 'mobile-320x640',
    width: 840,
    height: 4841,
    sha256: 'eb72a926c0923403ad3c2d9b0a022f51562441099ac19a6e2fc6691ed1ad783f',
  },
  {
    file: 'after-zhen-sha-gamepad-hint-desktop-1440x1000.png',
    phase: 'after',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 1225,
    sha256: 'a9d5c62b2a9bc09700e9d842dbd3948dc02a63e5e49486d166c3457a0fbfe657',
  },
  {
    file: 'after-zhen-sha-gamepad-hint-mobile-320x640.png',
    phase: 'after',
    viewport: 'mobile-320x640',
    width: 840,
    height: 4953,
    sha256: '6ed037cc10f115e056b32daf03968e319d6df14bc05bb4cd35e069e37cd8fede',
  },
];

const EXPECTED_FILES = [
  'README.md',
  'capture-report.json',
  'capture.mjs',
  ...SHOTS.map((shot) => shot.file),
].sort();

const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const screenshotIndex = readFileSync(SCREENSHOT_INDEX_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;

const KEYBOARD_HINTS = [
  {
    label: '轻点 / 长按 / 松手',
    text: '轻点 / 长按 / 松手格挡 / 蓄势 / 棍击',
  },
  {
    label: '空格 / Enter',
    text: '空格 / Enter按下：格挡并开始蓄势',
  },
  {
    label: '空格 / Enter',
    text: '空格 / Enter松开：蓄势后棍击，短按只格挡',
  },
];
const CONTROLS = [
  { label: '轻点', description: '格挡杀招', keycaps: [] },
  { label: '长按', description: '蓄起金棍', keycaps: [] },
  { label: '松手', description: '一棍击出', keycaps: [] },
  {
    label: '空格 / Enter',
    description: '按下：格挡并开始蓄势',
    keycaps: ['空格', 'Enter'],
  },
  {
    label: '空格 / Enter',
    description: '松开：蓄势后棍击，短按只格挡',
    keycaps: ['空格', 'Enter'],
  },
];

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

describe('evidence/plan-1877/t2 evidence guard', () => {
  it('commits the capture script, report, README and exactly four PNGs', () => {
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `missing ${file}`).toBe(true);
    }
    expect(readdirSync(EVIDENCE_DIR).sort(), 'evidence directory file list').toEqual(
      EXPECTED_FILES,
    );
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      'no temporary capture leftovers',
    ).toEqual([]);
  });

  it('pins the main Before baseline and the After product commit', () => {
    expect(report.title).toBe(
      'Zhen Sha gamepad connection hint Before / After evidence (Issue #1877 / t2 / PR #1893)',
    );
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.engine).toBe('chromium');
    expect(report.browserVersion).toBe('156.0.8078.80');
    expect(report.theme).toBe('dark');
    expect(report.reducedMotion).toBe('reduce');
    expect(report.locale).toBe('zh-CN');
    expect(report.timezone).toBe('UTC');
    expect(report.tutorialStorage).toEqual({
      key: 'playground:v1:zhen-sha.tutorial',
      value: 'done',
    });
    expect(report.page).toBe('#/games/zhen-sha?debug=1');
    expect(report.viewports).toEqual(VIEWPORTS);
    expect(report.provenance).toEqual({
      before: { commit: BEFORE_COMMIT, hashes: BEFORE_HASHES },
      after: { commit: AFTER_COMMIT, hashes: AFTER_HASHES },
    });

    for (const expected of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      CAPTURE_COMMAND,
      '.plan/plan-1877-t2-before',
      '.plan/plan-1877-t2-after',
      HINT_COPY,
      'a4a8f037',
      'gamepad-hint',
      'navigator.getGamepads',
      '空格 / Enter',
      ...SHOTS.map((shot) => shot.file),
    ]) {
      expect(readme, `README documents ${expected}`).toContain(expected);
    }
    for (const viewport of VIEWPORTS) {
      expect(readme, `README documents ${viewport.name}`).toContain(viewport.name);
    }
    for (const [key, file] of Object.entries(PINNED_FILES)) {
      const row = `| \`${file}\` | \`${BEFORE_HASHES[key as keyof typeof BEFORE_HASHES]}\` | \`${AFTER_HASHES[key as keyof typeof AFTER_HASHES]}\` |`;
      expect(readme, `README provenance row: ${row}`).toContain(row);
    }
    for (const recipe of [
      'npm run deps:worktree',
      'mkdir -p .plan/plan-1877-t2-before .plan/plan-1877-t2-after',
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-1877-t2-before`,
      `git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1877-t2-after`,
      CAPTURE_COMMAND,
    ]) {
      expect(readme, `README recipe: ${recipe}`).toContain(recipe);
    }

    expect(captureSource).toContain(`BEFORE_COMMIT = '${BEFORE_COMMIT}'`);
    expect(captureSource).toContain(`AFTER_COMMIT = '${AFTER_COMMIT}'`);
    for (const hash of [
      ...Object.values(BEFORE_HASHES),
      ...Object.values(AFTER_HASHES),
    ]) {
      expect(captureSource, `capture script pins ${hash}`).toContain(hash);
    }
    for (const expected of [
      'getGamepads',
      'gamepad-hint',
      'gamepadHintBox',
      'gamepadProbe',
      '#/games/zhen-sha?debug=1',
      'createTouchMobileContext',
      HINT_COPY,
    ]) {
      expect(captureSource, `capture script uses ${expected}`).toContain(expected);
    }
    for (const viewport of VIEWPORTS) {
      expect(captureSource).toContain(`name: '${viewport.name}'`);
      expect(captureSource).toContain(`width: ${viewport.width}`);
      expect(captureSource).toContain(`height: ${viewport.height}`);
    }

    // The After captures come from 6bd508a4, whose product source matches the
    // current hint implementation: the shared contract still yields the
    // captured copy, and the view renders exactly one `gamepad-hint` with it.
    expect(gamepadHintFor('zhen-sha'), 'shared zhen-sha hint copy').toBe(HINT_COPY);
    const currentView = readFileSync(join(ROOT, PINNED_FILES.view), 'utf8');
    expect(currentView, 'view imports the shared gamepad hint lookup').toContain(
      "import { gamepadHintFor } from '../../share/gamepad-controls';",
    );
    expect(currentView, 'view looks up zhen-sha in the shared contract').toContain(
      "const GAMEPAD_GAME_ID = 'zhen-sha';",
    );
    expect(currentView, 'view derives its hint copy from gamepadHintFor').toContain(
      'const GAMEPAD_HINT = gamepadHintFor(GAMEPAD_GAME_ID);',
    );
    expect(
      currentView.match(/dataset\.testid = 'gamepad-hint'/g) ?? [],
      'view renders a single gamepad-hint test id',
    ).toHaveLength(1);
    expect(currentView, 'view renders the shared hint copy').toContain(
      'hint.textContent = GAMEPAD_HINT;',
    );
  });

  it('records the expected hint state and no errors for both phases', () => {
    expect(report.records, 'capture row count').toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const record = report.records.find((row) => row.name === shot.file);
      expect(record, `missing record for ${shot.file}`).toBeDefined();
      if (record === undefined) {
        continue;
      }
      expect(record.phase).toBe(shot.phase);
      expect(record.viewport).toBe(shot.viewport);
      expect(record.png).toEqual({ width: shot.width, height: shot.height });
      expect(record.sha256).toBe(shot.sha256);
      const viewport = VIEWPORTS.find((row) => row.name === shot.viewport);
      expect(viewport, `missing viewport ${shot.viewport}`).toBeDefined();
      if (viewport !== undefined) {
        expect(record.viewportPixels).toEqual({
          width: viewport.width,
          height: viewport.height,
        });
        expect(record.dpr).toBe(viewport.dpr);
      }

      expect(record.assertions).toEqual(
        shot.phase === 'before'
          ? {
              statusPlaying: true,
              noHorizontalOverflow: true,
              hintsCount: 3,
              controlsCount: 5,
              gamepadHintsCount: 0,
              gamepadHintText: null,
              gamepadHintVisible: false,
              gamepadApiAvailable: true,
              connectedGamepads: 1,
              firstPadMapping: 'standard',
              keyboardHelp: true,
              pageErrors: 0,
            }
          : {
              statusPlaying: true,
              noHorizontalOverflow: true,
              hintsCount: 4,
              controlsCount: 5,
              gamepadHintsCount: 1,
              gamepadHintText: HINT_COPY,
              gamepadHintVisible: true,
              gamepadApiAvailable: true,
              connectedGamepads: 1,
              firstPadMapping: 'standard',
              keyboardHelp: true,
              pageErrors: 0,
            },
      );

      const state = record.state;
      expect(state.status).toContain('进行中');
      expect(state.h1).toContain('镇煞');
      expect(state.overflow.scrollWidth).toBeLessThanOrEqual(
        state.overflow.clientWidth + 1,
      );
      expect(state.hintsBox).not.toBeNull();
      expect(state.hintsBox?.width).toBeGreaterThan(0);
      expect(state.hintsBox?.height).toBeGreaterThan(0);
      expect(state.controlsBox).not.toBeNull();
      expect(state.controlsBox?.width).toBeGreaterThan(0);
      expect(state.controlsBox?.height).toBeGreaterThan(0);
      expect(state.controlsHeading).toBe('手势与键位');
      expect(state.controlsText).toContain('空格 / Enter');
      expect(state.controls).toEqual(CONTROLS);
      expect(state.controlsStyle?.overflowWrap).toBe('anywhere');
      expect(state.controlsStyle?.lineHeight).not.toBe('normal');
      expect(state.gamepadProbe).toEqual({
        apiAvailable: true,
        connectedPadCount: 1,
        firstPadConnected: true,
        firstPadMapping: 'standard',
      });

      if (shot.phase === 'before') {
        expect(state.hints).toEqual(KEYBOARD_HINTS);
        expect(state.gamepadHints).toEqual([]);
        expect(state.gamepadHintBox).toBeNull();
      } else {
        expect(state.hints).toEqual([
          ...KEYBOARD_HINTS,
          { label: '', text: HINT_COPY },
        ]);
        expect(state.gamepadHints).toEqual([HINT_COPY]);
        expect(state.gamepadHintBox).not.toBeNull();
        expect(state.gamepadHintBox?.width).toBeGreaterThan(0);
        expect(state.gamepadHintBox?.height).toBeGreaterThan(0);
      }
    }
  });

  it('registers the evidence directory in docs/screenshots/README.md', () => {
    const start = screenshotIndex.indexOf(INDEX_HEADING);
    expect(
      start,
      `docs/screenshots/README.md missing heading ${INDEX_HEADING}`,
    ).toBeGreaterThanOrEqual(0);
    const rest = screenshotIndex.slice(start);
    const end = rest.indexOf('\n## ', 1);
    const section = end === -1 ? rest : rest.slice(0, end);
    for (const expected of [
      'https://github.com/yeahdongcn-mk2/playground/blob/main/evidence/plan-1877/t2/README.md',
      '../../evidence/plan-1877/t2/README.md',
      CAPTURE_COMMAND,
      'tests/unit/evidence-plan-1877.test.ts',
      BEFORE_COMMIT,
      AFTER_COMMIT,
      'a4a8f037',
      '4 张 PNG',
      '#1878',
      'gamepad-hint',
    ]) {
      expect(section, `index section documents ${expected}`).toContain(expected);
    }
  });

  it('keeps every committed PNG at its recorded dimensions and sha256', () => {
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
    }
  });
});
