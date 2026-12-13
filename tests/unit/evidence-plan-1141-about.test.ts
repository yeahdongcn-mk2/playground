import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

/**
 * Structure and provenance guard for the #1141 `#/about` Before / After
 * evidence.
 *
 * `evidence/plan-1141-about/README.md` records the four container-captured
 * PNGs, the two pinned product commits and the product-tree digests;
 * `capture-report.json` carries the per-capture DOM and network assertions.
 * This suite never starts a browser, the container or a Vite preview: it
 * re-reads the committed bytes and text, and spawns the capture script only up
 * to its argument / declaration guards, which abort before any build. It fails
 * when a PNG, sha256, viewport, pinned commit, digest, assertion or README row
 * drifts away from what was delivered.
 */

// The guard spawns the capture script's argument/pin preflight; bound the
// child and the case so a stuck guard names the failure instead of hanging.
vi.setConfig({ testTimeout: 90_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1141-about';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const SCRIPT_NAME = 'evidence/plan-1141-about/capture.mjs';
const BEFORE_COMMIT = '95110869ddb63266dfbc99bae658b16263716492';
const BEFORE_SHORT = '95110869';
const AFTER_COMMIT = '629239ab4062fc5520e90ea5c5190c605e0d5e9f';
const AFTER_SHORT = '629239ab';
const BEFORE_TREE_SHA256 =
  '329f335ac8f48a80444d13d844b1e0b5a68fec2ac2c904b2836f818d269bd651';
const AFTER_TREE_SHA256 =
  'fe13214f584bdd5d0fdda26cb13ecce8d0c774b1569e19b4dba9ca9c1c540395';
const BEFORE_FILE_COUNT = 146;
const AFTER_FILE_COUNT = 147;
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const THEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const ABOUT_TITLE = '这个街机厅是怎么造的';
const FRAMEWORK_DOC_URL =
  'https://github.com/yeahdongcn-mk2/playground/blob/main/docs/framework.md';
const ABOUT_HOME_TEXT = '返回大厅';
const MIN_TOUCH_HEIGHT = 44;
const PREVIEW_PORT = 4372;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME} --after-commit ${AFTER_COMMIT}`;
const PNG_SIGNATURE = '89504e470d0a1a0a';

const HUB_SHOTS = [
  {
    file: 'before-tail-1440x1000.png',
    sha256:
      '7849697a9d2b89b2215083ac042d4af04139847b6704c577261fb2f3af63984f',
  },
  {
    file: 'after-tail-1440x1000.png',
    sha256:
      'c26944bbc0e8dd1fc242a62da12c897ca867f4f31b46362ee41fa793eabd9570',
  },
  {
    file: 'before-tail-320x640.png',
    sha256:
      '14bac755fbccc3bfc5bfb8aa0acc56db611d8d5901d689548abb03732bb12b24',
  },
  {
    file: 'after-tail-320x640.png',
    sha256:
      'c30138d4ef2895e6ace0105d2c73a9cb7bfc0604ece6d12a258b2dffa92ccf59',
  },
] as const;

const SHOTS = [
  {
    file: 'before-about-1440x1000.png',
    phase: 'before',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    sha256:
      'e652f2a14f17f102b3ccb82dabf318749b901c71f1157b9c386563d20ceb9605',
  },
  {
    file: 'after-about-1440x1000.png',
    phase: 'after',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    sha256:
      'd18283b8e19cadd28b9b944746c625afa80feda669387fc590d98185aeb84851',
  },
  {
    file: 'before-about-320x640.png',
    phase: 'before',
    viewport: '320x640',
    width: 320,
    height: 640,
    sha256:
      '2dc923f9894a87af334b37259e0911fb1fdce2302ac4bf8548a2b211a5bd12ba',
  },
  {
    file: 'after-about-320x640.png',
    phase: 'after',
    viewport: '320x640',
    width: 320,
    height: 640,
    sha256:
      'e97e88505ca5ea41fee2d4dd740d59571c89c048ed88975ab6cebc9a1b0a4b47',
  },
] as const;

type Phase = (typeof SHOTS)[number]['phase'];

const EVIDENCE_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'capture-report.json',
  'capture.mjs',
].sort();

interface CaptureBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface CaptureAssertion {
  readonly name: string;
  readonly value: unknown;
}

interface AboutHome {
  readonly href: string | null;
  readonly text: string;
  readonly rect: CaptureBox | null;
  readonly height: number;
}

interface AboutBlocks {
  readonly features: {
    readonly present: boolean;
    readonly heading: string;
    readonly cards: number;
  };
  readonly quickStart: {
    readonly present: boolean;
    readonly heading: string;
    readonly steps: number;
    readonly codeCard: boolean;
    readonly guideHref: string | null;
  };
  readonly next: {
    readonly present: boolean;
    readonly heading: string;
    readonly placeholder: boolean;
    readonly placeholderText: string;
  };
}

interface CaptureState {
  readonly hash: string;
  readonly title: string;
  readonly aboutPagePresent: boolean;
  readonly aboutPageChildCount: number;
  readonly h1Count: number;
  readonly h1Text: string;
  readonly blocks: AboutBlocks;
  readonly aboutHome: AboutHome | null;
  readonly guideHref: string | null;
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

interface Capture {
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: string;
  readonly sha256: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly scrollAnchor: string;
  readonly assertions: readonly CaptureAssertion[];
  readonly state: CaptureState;
}

interface Navigation {
  readonly viewport: string;
  readonly entry: { readonly href: string | null; readonly height: number };
  readonly aboutHome: { readonly href: string | null; readonly height: number };
  readonly returnedToLobby: boolean;
  readonly consoleErrors: readonly string[];
  readonly pageErrors: readonly string[];
  readonly network: {
    readonly fetch: number;
    readonly xhr: number;
    readonly websocket: number;
  };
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
    readonly browser: string;
    readonly image: {
      readonly repository: string;
      readonly tag: string;
      readonly digest: string;
    };
  };
  readonly navigation: readonly Navigation[];
  readonly captures: readonly Capture[];
}

interface ReadmeRow {
  readonly version: string;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}

function readReport(): CaptureReport {
  return JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;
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

function captureFor(report: CaptureReport, file: string): Capture {
  const capture = report.captures.find(
    (entry) => entry.file === `${EVIDENCE_RELATIVE}/${file}`,
  );
  if (capture === undefined) {
    throw new Error(`capture-report.json 缺少 ${file}`);
  }
  return capture;
}

/** The recorded assertion value, or a readable failure when it is missing. */
function assertion(capture: Capture, name: string): unknown {
  const found = capture.assertions.find((entry) => entry.name === name);
  if (found === undefined) {
    throw new Error(
      `${capture.file} 缺少断言 ${JSON.stringify(name)}；实际断言：` +
        capture.assertions.map((entry) => entry.name).join(', '),
    );
  }
  return found.value;
}

/** Parse the README `文件 / 版本 / 视口 / 页面状态 / sha256` table. */
function parseReadmeRows(text: string): Map<string, ReadmeRow> {
  const rows = new Map<string, ReadmeRow>();
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) {
      continue;
    }
    const cells = line.split('|').map((cell) => cell.trim());
    if (cells[1] === '文件') {
      continue;
    }
    const fileMatch = /^`([^`]+\.png)`$/.exec(cells[1] ?? '');
    const versionMatch = /^(Before|After)$/.exec(cells[2] ?? '');
    const sizeMatch = /^(\d+)×(\d+)\s*\/\s*(\d+)×(\d+)$/.exec(cells[3] ?? '');
    const shaMatch = /^`([0-9a-f]{64})`$/.exec(cells[5] ?? '');
    if (
      fileMatch?.[1] === undefined ||
      versionMatch?.[1] === undefined ||
      sizeMatch === null ||
      shaMatch?.[1] === undefined
    ) {
      continue;
    }
    rows.set(fileMatch[1], {
      version: versionMatch[1],
      width: Number(sizeMatch[3]),
      height: Number(sizeMatch[4]),
      sha256: shaMatch[1],
    });
  }
  return rows;
}

/** The `## 复采命令` section, up to the next level-2 heading. */
function reproSection(readme: string): string {
  const heading = '## 复采命令';
  const start = readme.indexOf(heading);
  expect(start, 'README 必须有复采命令段').toBeGreaterThanOrEqual(0);
  const end = readme.indexOf('\n## ', start + heading.length);
  return readme.slice(start, end === -1 ? undefined : end);
}

describe('evidence/plan-1141-about file set', () => {
  it('keeps exactly the four PNGs, README, report and capture script', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EVIDENCE_FILES);
  });

  it('commits the four viewport PNGs at their recorded sizes and sha256', () => {
    const report = readReport();
    expect(report.captures).toHaveLength(4);

    for (const shot of SHOTS) {
      const path = join(EVIDENCE_DIR, shot.file);
      expect(pngSize(path), `${shot.file} 的尺寸`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(sha256(path), `${shot.file} 的 sha256`).toBe(shot.sha256);

      const capture = captureFor(report, shot.file);
      expect(capture.phase).toBe(shot.phase);
      expect(capture.viewport).toBe(shot.viewport);
      expect(capture.sha256).toBe(shot.sha256);
      expect(capture.png).toEqual({ width: shot.width, height: shot.height });
      expect(capture.scrollAnchor).toBe('page top');
    }
  });
});

describe('evidence/plan-1141-about provenance', () => {
  it('pins the two merged commits and their product-tree digests', () => {
    const report = readReport();

    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1141);
    expect(report.scene).toContain('#/about');
    expect(report.beforeCommit).toBe(BEFORE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.beforeCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(report.afterCommit).toMatch(/^[0-9a-f]{40}$/);

    expect(report.beforeProductTreeSha256).toBe(BEFORE_TREE_SHA256);
    expect(report.afterProductTreeSha256).toBe(AFTER_TREE_SHA256);
    expect(report.beforeProductFileCount).toBe(BEFORE_FILE_COUNT);
    expect(report.afterProductFileCount).toBe(AFTER_FILE_COUNT);

    expect(report.fixedClock).toBe(FIXED_CLOCK);
    expect(report.theme).toBe(THEME);
    expect(report.reducedMotion).toBe(REDUCED_MOTION);
    expect(report.locale).toBe(LOCALE);
    expect(report.timezone).toBe(TIMEZONE);
    expect(report.captureTarget).toBe('desktop');
    expect(report.deviceScaleFactor).toBe(1);
    expect(report.previewPorts).toEqual({
      before: PREVIEW_PORT,
      after: PREVIEW_PORT + 1,
    });
    expect(report.imageDigest).toBe(IMAGE_DIGEST);
    expect(report.environment.source).toBe('container');
    expect(report.environment.target).toBe('desktop');
    expect(report.environment.dpr).toBe(1);
    expect(report.environment.platform).toBe('linux/amd64');
    expect(report.environment.image.digest).toBe(IMAGE_DIGEST);
  });

  it('keeps the pinned commits and digests literal in the capture script', () => {
    const script = readFileSync(SCRIPT_PATH, 'utf8');
    expect(script).toContain(`const BEFORE_COMMIT = '${BEFORE_COMMIT}';`);
    expect(script).toContain(
      `const PINNED_AFTER_COMMIT = '${AFTER_COMMIT}';`,
    );
    expect(script).toContain(BEFORE_TREE_SHA256);
    expect(script).toContain(AFTER_TREE_SHA256);
    expect(script).toContain(`const BEFORE_FILE_COUNT = ${BEFORE_FILE_COUNT};`);
    expect(script).toContain(`const AFTER_FILE_COUNT = ${AFTER_FILE_COUNT};`);
    expect(script).toContain(`const DEFAULT_PREVIEW_PORT = ${PREVIEW_PORT};`);
    expect(script).toContain('computeProductTreeDigest');
    expect(script).toContain(
      `npm run screenshots:container -- ${SCRIPT_NAME}`,
    );
    expect(script).not.toMatch(/git\s+rev-parse\s+HEAD/);
  });

  it('binds the recorded context and waits to the capture source', () => {
    const script = readFileSync(SCRIPT_PATH, 'utf8');
    for (const literal of [
      "colorScheme: 'dark'",
      "reducedMotion: 'reduce'",
      "locale: 'zh-CN'",
      "timezoneId: 'UTC'",
      'deviceScaleFactor: 1',
      `const FIXED_CLOCK = '${FIXED_CLOCK}';`,
      'await page.clock.setFixedTime(new Date(FIXED_CLOCK));',
      "state: phase === 'before' ? 'attached' : 'visible'",
      "await page.locator('#about-title').waitFor({",
    ]) {
      expect(script, `capture.mjs 缺少上下文/等待字面量 ${literal}`).toContain(
        literal,
      );
    }
    for (const shot of SHOTS) {
      expect(
        script,
        `capture.mjs 缺少视口 ${shot.viewport}`,
      ).toContain(
        `{ label: '${shot.viewport}', width: ${shot.width}, height: ${shot.height} }`,
      );
    }
  });

  it('rejects a wrong After commit before any build', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--after-commit', '0'.repeat(40)],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain(
      'must equal the pinned After commit',
    );
  });

  it('declares the desktop target and preview port through the container entry', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    });
  });
});

describe('evidence/plan-1141-about capture assertions', () => {
  const report = readReport();

  it.each(SHOTS)('$file records the load-time console and network state', (shot) => {
    const capture = captureFor(report, shot.file);
    const state = capture.state;

    expect(state.hash).toBe('#/about');
    expect(state.title).toBe(`${ABOUT_TITLE} · Playground Arcade`);
    expect(state.scrollY).toBe(0);
    expect(state.clientWidth).toBe(shot.width);
    expect(state.scrollWidth).toBeLessThanOrEqual(state.clientWidth + 1);
    expect(state.consoleErrors).toEqual([]);
    expect(state.pageErrors).toEqual([]);
    expect(state.network).toEqual({ fetch: 0, xhr: 0, websocket: 0 });
    expect(state.probeSelfCheck).toEqual({
      fetch: 1,
      xhr: 1,
      websocket: 1,
    });
    expect(assertion(capture, 'no console errors')).toBe(true);
    expect(assertion(capture, 'no page errors')).toBe(true);
    expect(assertion(capture, 'zero fetch/XHR/WebSocket')).toContain(
      'fetch=0, xhr=0, websocket=0',
    );
    expect(assertion(capture, 'no horizontal scroll')).toContain(
      `${state.scrollWidth} <= ${state.clientWidth} + 1`,
    );
    expect(assertion(capture, 'network probe self-check')).toContain(
      'fetch+1, xhr+1, websocket+1',
    );
    expect(assertion(capture, 'PNG dimensions')).toBe(shot.viewport);
  });

  it('records the empty Before skeleton and the absent content blocks', () => {
    const before = SHOTS.filter((shot) => shot.phase === 'before');
    for (const shot of before) {
      const capture = captureFor(report, shot.file);
      const state = capture.state;
      expect(state.aboutPagePresent).toBe(true);
      expect(state.aboutPageChildCount).toBe(0);
      expect(state.h1Count).toBe(0);
      expect(state.h1Text).toBe('');
      expect(state.aboutHome).toBeNull();
      expect(state.guideHref).toBeNull();
      for (const block of [
        state.blocks.features,
        state.blocks.quickStart,
        state.blocks.next,
      ]) {
        expect(block.present).toBe(false);
      }
      expect(state.blocks.quickStart.codeCard).toBe(false);
      expect(assertion(capture, 'empty about skeleton')).toContain(
        'children=0',
      );
      expect(assertion(capture, 'three content blocks absent')).toContain(
        'features',
      );
      expect(
        capture.assertions.some((entry) => entry.name === 'about-home href'),
      ).toBe(false);
    }
  });

  it('records the three After content blocks and the #/ return link', () => {
    const after = SHOTS.filter((shot) => shot.phase === 'after');
    for (const shot of after) {
      const capture = captureFor(report, shot.file);
      const state = capture.state;
      expect(state.h1Count).toBe(1);
      expect(state.h1Text).toBe(ABOUT_TITLE);
      expect(state.blocks.features).toEqual({
        present: true,
        heading: '共享框架做了什么',
        cards: 6,
      });
      expect(state.blocks.quickStart).toEqual({
        present: true,
        heading: '三步跑起来',
        steps: 3,
        codeCard: true,
        guideHref: FRAMEWORK_DOC_URL,
      });
      expect(state.blocks.next.present).toBe(true);
      expect(state.blocks.next.heading).toBe('下一款 你的游戏');
      expect(state.blocks.next.placeholder).toBe(true);
      expect(state.blocks.next.placeholderText).toContain('等待接入');
      expect(state.guideHref).toBe(FRAMEWORK_DOC_URL);

      expect(state.aboutHome).not.toBeNull();
      expect(state.aboutHome?.href).toBe('#/');
      expect(state.aboutHome?.text).toBe(ABOUT_HOME_TEXT);
      expect(state.aboutHome?.height).toBeGreaterThanOrEqual(MIN_TOUCH_HEIGHT);
      expect(assertion(capture, 'three content blocks')).toContain(
        '共享框架做了什么',
      );
      expect(assertion(capture, 'three content blocks')).toContain(
        '三步跑起来',
      );
      expect(assertion(capture, 'three content blocks')).toContain(
        '下一款 你的游戏',
      );
      expect(assertion(capture, 'about-home href')).toBe('#/');
      expect(assertion(capture, 'about-home touch height')).toContain(
        `>= ${MIN_TOUCH_HEIGHT}`,
      );
    }
  });

  it('records the lobby entry / return-link round trip at both viewports', () => {
    expect(report.navigation).toHaveLength(2);
    for (const navigation of report.navigation) {
      expect(navigation.entry.href).toBe('#/about');
      expect(navigation.entry.height).toBeGreaterThanOrEqual(MIN_TOUCH_HEIGHT);
      expect(navigation.aboutHome.href).toBe('#/');
      expect(navigation.aboutHome.height).toBeGreaterThanOrEqual(
        MIN_TOUCH_HEIGHT,
      );
      expect(navigation.returnedToLobby).toBe(true);
      expect(navigation.consoleErrors).toEqual([]);
      expect(navigation.pageErrors).toEqual([]);
      expect(navigation.network).toEqual({
        fetch: 0,
        xhr: 0,
        websocket: 0,
      });
    }
    expect(report.navigation.map((entry) => entry.viewport).sort()).toEqual([
      '1440x1000',
      '320x640',
    ]);
  });
});

describe('evidence/plan-1141-about README cross-check', () => {
  const readme = readFileSync(README_PATH, 'utf8');
  const report = readReport();

  it('records both pinned commits, digests and the capture context', () => {
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(BEFORE_SHORT);
    expect(readme).toContain(AFTER_COMMIT);
    expect(readme).toContain(AFTER_SHORT);
    expect(readme).toContain(BEFORE_TREE_SHA256);
    expect(readme).toContain(AFTER_TREE_SHA256);
    expect(readme).toContain(String(BEFORE_FILE_COUNT));
    expect(readme).toContain(String(AFTER_FILE_COUNT));
    expect(readme).toContain(FIXED_CLOCK);
    expect(readme).toContain('dark');
    expect(readme).toContain(REDUCED_MOTION);
    expect(readme).toContain(LOCALE);
    expect(readme).toContain(TIMEZONE);
    expect(readme).toContain('1440×1000');
    expect(readme).toContain('320×640');
    expect(readme).toContain(IMAGE_DIGEST);
    expect(readme).toContain(`${String(PREVIEW_PORT)}`);
    expect(readme).toContain('不是 mockup');
    expect(readme).toContain('≥ 44px');
  });

  it('matches the README file table to the committed PNGs and report', () => {
    const rows = parseReadmeRows(readme);
    expect(rows.size).toBe(SHOTS.length);
    for (const shot of SHOTS) {
      const row = rows.get(shot.file);
      expect(row, `README 缺少 ${shot.file} 的行`).toBeDefined();
      expect(row?.version).toBe(shot.phase === 'before' ? 'Before' : 'After');
      expect(row?.width).toBe(shot.width);
      expect(row?.height).toBe(shot.height);
      expect(row?.sha256).toBe(shot.sha256);

      const capture = captureFor(report, shot.file);
      expect(row?.sha256).toBe(capture.sha256);
      expect(capture.png).toEqual({ width: shot.width, height: shot.height });
    }
  });

  it('documents the host preparation and pinned recapture command', () => {
    const repro = reproSection(readme);
    const commandIndex = repro.indexOf(CAPTURE_COMMAND);
    expect(commandIndex, 'README 必须记录固定容器复采命令').toBeGreaterThanOrEqual(
      0,
    );
    const beforeArchive = `git archive ${BEFORE_COMMIT}`;
    const afterArchive = `git archive ${AFTER_COMMIT}`;
    for (const prerequisite of [
      'mkdir -p .plan/plan-1141-about-before .plan/plan-1141-about-after',
      beforeArchive,
      afterArchive,
      'npm run deps:worktree',
    ]) {
      const index = repro.indexOf(prerequisite);
      expect(index, `复采命令缺少前置步骤 ${prerequisite}`).toBeGreaterThanOrEqual(
        0,
      );
      expect(index, `前置步骤 ${prerequisite} 必须在容器命令之前`).toBeLessThan(
        commandIndex,
      );
    }
    expect(repro).not.toMatch(/git\s+rev-parse\s+HEAD/);
    expect(repro).not.toMatch(/screenshots[:-]plan-/);
  });

  it('indexes the lobby and about Before / After pairs with their revisions', () => {
    expect(readme).toContain('evidence/plan-1141-hub');
    expect(readme).toContain('7e3398631f3f5b58d0c909cd5cc618dd7f4d83bf');
    expect(readme).toContain('9a95ce701b4464e49541040f03e4738663ee1f5f');
    expect(readme).toContain('本任务不修改 `evidence/plan-1141-hub/` 既有的 4 张 PNG');
  });
});

describe('evidence/plan-1141-hub regression', () => {
  it('leaves the four delivered lobby-tail PNGs byte-identical', () => {
    for (const shot of HUB_SHOTS) {
      expect(
        sha256(join(ROOT, 'evidence', 'plan-1141-hub', shot.file)),
        `evidence/plan-1141-hub/${shot.file} 不应被改动`,
      ).toBe(shot.sha256);
    }
  });
});
