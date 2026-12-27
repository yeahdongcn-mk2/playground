import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractEvidenceReproPins } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only structural guard for `evidence/plan-2111/`, the Before / After
 * evidence for Issue #2111 task t1 (shell new-version update prompt).
 *
 * Before is the `main` baseline `3fd5bd2a` (no prompt); After is the product
 * commit `de6a05c7` (prompt + wiring + budget docs) used for evidence capture
 * before the evidence commit and the review fix, and is not expected to be
 * origin/main-reachable.
 * Both fixed product trees were built and captured in the fixed Playwright
 * container at 1440x1000 and 320x640 with a deterministic waiting worker
 * installed before app scripts run. This suite never launches a browser,
 * builds a tree or writes repository files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = 'evidence/plan-2111';
const EVIDENCE_ROOT = join(ROOT, EVIDENCE_DIR);
const README_PATH = join(EVIDENCE_ROOT, 'README.md');
const REPORT_PATH = join(EVIDENCE_ROOT, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_ROOT, 'capture.mjs');
const SCREENSHOTS_DOC = join(ROOT, 'docs', 'screenshots', 'README.md');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');

const SCRIPT_NAME = 'evidence/plan-2111/capture.mjs';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-2111/capture.mjs';
const BEFORE_COMMIT = '3fd5bd2ae4c49bba22986995584710bb5ebd1d7d';
const BEFORE_SHORT = '3fd5bd2a';
const AFTER_PRODUCT_COMMIT = 'de6a05c7f0b8bfffacd372fd17dc4a64ba3a894b';
const AFTER_PRODUCT_SHORT = 'de6a05c7';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1d5e70c32548cb19972c09e0f3133a393d287217fb3a4d72a29c3f7063bc0e54';
const AFTER_PRODUCT_TREE_SHA256 =
  '379218de5a754a0d763e61f195cc20e8731ccdc58389da8514c5d53b9bed040a';
const BEFORE_PRODUCT_FILE_COUNT = 183;
const AFTER_PRODUCT_FILE_COUNT = 184;
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';

type Phase = 'before' | 'after';
type Scene = 'hub' | 'game';

interface Assertion {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

interface Rect {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface ControlState {
  readonly tagName: string | null;
  readonly testId: string | null;
  readonly type: string | null;
  readonly text: string;
  readonly ariaLabel: string | null;
  readonly role: string | null;
  readonly disabled: boolean | null;
  readonly tabIndex: number;
  readonly hasAutofocus: boolean;
  readonly rect: Rect | null;
  readonly visible: boolean;
}

interface PromptState {
  readonly exists: boolean;
  readonly tagName: string | null;
  readonly role: string | null;
  readonly ariaLabel: string | null;
  readonly ariaModal: string | null;
  readonly hidden: boolean | null;
  readonly visible: boolean;
  readonly rect: Rect | null;
  readonly betweenHeaderAndView: boolean;
  readonly text: string;
}

interface State {
  readonly title: string;
  readonly bodyTextHasReadyCopy: boolean;
  readonly prompt: PromptState;
  readonly message: {
    readonly exists: boolean;
    readonly role: string | null;
    readonly ariaLive: string | null;
    readonly text: string;
  };
  readonly apply: ControlState | null;
  readonly dismiss: ControlState | null;
  readonly settingsEntry: {
    readonly exists: boolean;
    readonly visible: boolean;
    readonly rect: Rect | null;
  };
  readonly announcer: {
    readonly exists: boolean;
    readonly ariaLive: string | null;
    readonly rect: Rect | null;
  };
  readonly interactive: readonly {
    readonly tagName: string;
    readonly testId: string | null;
    readonly text: string;
    readonly rect: Rect | null;
  }[];
  readonly activeElement: {
    readonly tagName: string | null;
    readonly testId: string | null;
    readonly insidePrompt: boolean;
  };
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
  readonly viewport: { readonly width: number; readonly height: number };
  readonly probe: {
    readonly messages: number;
    readonly messageTypes: readonly (string | null)[];
    readonly fetch: number;
    readonly xhr: number;
    readonly ws: number;
  };
}

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scene: Scene;
  readonly route: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly dpr: number;
  readonly locale: string;
  readonly timezone: string;
  readonly state: State;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly Assertion[];
}

interface Interaction {
  readonly phase: 'after';
  readonly scene: Scene;
  readonly viewportId: string;
  readonly assertions: readonly Assertion[];
}

interface Comparison {
  readonly scenario: Scene;
  readonly viewport: { readonly width: number; readonly height: number };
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
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterProductCommit: string;
  readonly afterProductShort: string;
  readonly provenance: {
    readonly before: {
      readonly commit: string;
      readonly short: string;
      readonly root: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
    readonly after: {
      readonly commit: string;
      readonly short: string;
      readonly root: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
    };
  };
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly engine: string;
    readonly dpr: number;
    readonly platform: string;
    readonly imageTag: string;
    readonly imageDigest: string;
    readonly node: string;
    readonly playwright: string;
    readonly browser: string;
    readonly colorScheme: string;
    readonly reducedMotion: string;
    readonly locale: string;
    readonly timezone: string;
  };
  readonly scenes: readonly { readonly id: Scene; readonly route: string }[];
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

const VIEWPORTS = [
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
] as const;
const SCENES = [
  { id: 'hub', route: '#/' },
  { id: 'game', route: '#/games/minesweeper' },
] as const;
const EXPECTED_FILES = [
  'before-hub-1440x1000.png',
  'before-game-1440x1000.png',
  'before-hub-320x640.png',
  'before-game-320x640.png',
  'after-hub-1440x1000.png',
  'after-game-1440x1000.png',
  'after-hub-320x640.png',
  'after-game-320x640.png',
] as const;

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
  expect(start, `docs/screenshots/README.md 缺少 level-2 章节：${heading}`).toBeGreaterThanOrEqual(0);
  const bodyStart = start + 1 + heading.length;
  const end = screenshotsDoc.indexOf('\n## ', bodyStart);
  return screenshotsDoc.slice(bodyStart, end === -1 ? undefined : end);
}

describe('evidence/plan-2111 structure', () => {
  it('contains exactly the eight pinned PNGs, README, capture script and report', () => {
    expect(readdirSync(EVIDENCE_ROOT).sort()).toEqual(
      [
        'README.md',
        'capture-report.json',
        'capture.mjs',
        ...EXPECTED_FILES,
      ].sort(),
    );
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2111');
    expect(report.subtask).toBe('t1');
  });

  it('pins the Before baseline and the After product commit with their fixed product tree digests', () => {
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.afterProductShort).toBe(AFTER_PRODUCT_SHORT);
    expect(report.provenance.before).toEqual({
      commit: BEFORE_COMMIT,
      short: BEFORE_SHORT,
      root: '.plan/plan-2111-before',
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_PRODUCT_FILE_COUNT,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_PRODUCT_COMMIT,
      short: AFTER_PRODUCT_SHORT,
      root: '.plan/plan-2111-after',
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: AFTER_PRODUCT_FILE_COUNT,
    });
    expect(docsPins).toEqual([
      { commit: BEFORE_COMMIT, short: BEFORE_SHORT },
      { commit: AFTER_PRODUCT_COMMIT, short: AFTER_PRODUCT_SHORT },
    ]);
    for (const marker of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      String(BEFORE_PRODUCT_FILE_COUNT),
      String(AFTER_PRODUCT_FILE_COUNT),
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-2111-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-2111-after`,
      'npm run deps:worktree',
      CAPTURE_COMMAND,
      'tests/unit/evidence-plan-2111.test.ts',
      '不是 mockup',
    ]) {
      expect(readme).toContain(marker);
    }
  });

  it('records commits that are reachable where this branch can prove it', () => {
    if (!commitExists(BEFORE_COMMIT) || !commitExists(AFTER_PRODUCT_COMMIT)) {
      return;
    }
    expect(isAncestor(BEFORE_COMMIT, AFTER_PRODUCT_COMMIT)).toBe(true);
    if (git(['rev-parse', '--verify', 'origin/main']) === 0) {
      expect(isAncestor(BEFORE_COMMIT, 'origin/main')).toBe(true);
    }
  });

  it('captures both phases, both scenes and both viewports in the fixed container', () => {
    expect(report.scenes).toEqual(SCENES);
    expect(report.viewports).toEqual(VIEWPORTS);
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: 1,
      platform: 'linux/amd64',
      imageTag: 'v1.64.1-noble',
      imageDigest: IMAGE_DIGEST,
      colorScheme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(report.screenshots.map((shot) => shot.file)).toEqual(EXPECTED_FILES);
    expect(captureScript).toContain('CAPTURE_TARGET_IDS.DESKTOP');
    expect(captureScript).toContain('DECLARED_TARGETS');
    expect(captureScript).toContain('navigator.serviceWorker');
    expect(captureScript).toContain('waiting: waitingWorker');
    expect(captureScript).toContain('computeProductTreeDigest');
    expect(captureScript).toContain('captureStableBytes');
  });

  it('matches every PNG byte, dimension and sha256 to the report and README table', () => {
    for (const shot of report.screenshots) {
      expect(EXPECTED_FILES).toContain(shot.file);
      const path = join(EVIDENCE_ROOT, shot.file);
      expect(existsSync(path), `${shot.file} 不存在`).toBe(true);
      const bytes = readFileSync(path);
      expect(bytes.length, `${shot.file} 字节数`).toBe(shot.bytes);
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
      const header = pngHeader(bytes);
      expect(header).toEqual(shot.png);
      expect(header).toEqual(shot.viewport);
      expect(shot.theme).toBe('dark');
      expect(shot.reducedMotion).toBe('reduce');
      expect(shot.dpr).toBe(1);
      expect(shot.locale).toBe('zh-CN');
      expect(shot.timezone).toBe('UTC');
      expect(readme).toContain(`\`${shot.file}\``);
      expect(readme).toContain(String(shot.bytes));
      expect(readme).toContain(shot.sha256);
      expect(existsSync(join(DOCS_DIR, shot.file))).toBe(false);
      expect(shot.assertions.every((item) => item.pass)).toBe(true);
    }
  });

  it('asserts Before has no prompt and After has the accessible non-overlapping prompt', () => {
    for (const viewport of VIEWPORTS) {
      for (const scene of SCENES) {
        const before = report.screenshots.find(
          (shot) =>
            shot.phase === 'before' &&
            shot.scene === scene.id &&
            shot.viewportId === viewport.id,
        );
        const after = report.screenshots.find(
          (shot) =>
            shot.phase === 'after' &&
            shot.scene === scene.id &&
            shot.viewportId === viewport.id,
        );
        expect(before, `missing Before ${scene.id} ${viewport.id}`).toBeDefined();
        expect(after, `missing After ${scene.id} ${viewport.id}`).toBeDefined();
        if (before === undefined || after === undefined) {
          continue;
        }
        expect(before.route).toBe(scene.route);
        expect(after.route).toBe(scene.route);
        expect(before.state.prompt.exists).toBe(false);
        expect(before.state.prompt.visible).toBe(false);
        expect(before.state.bodyTextHasReadyCopy).toBe(false);
        expect(before.state.settingsEntry.exists).toBe(true);
        expect(before.state.settingsEntry.visible).toBe(true);
        expect(before.state.announcer.exists).toBe(scene.id === 'game');

        expect(after.state.prompt.exists).toBe(true);
        expect(after.state.prompt.visible).toBe(true);
        expect(after.state.prompt.hidden).toBe(false);
        expect(after.state.prompt.text).toContain('新版本已就绪');
        expect(after.state.prompt.role).toBe('region');
        expect(after.state.prompt.ariaLabel).toBeTruthy();
        expect(after.state.prompt.ariaModal).toBeNull();
        expect(after.state.prompt.tagName).not.toBe('DIALOG');
        expect(after.state.prompt.betweenHeaderAndView).toBe(true);
        expect(after.state.message.role).toBe('status');
        expect(after.state.message.ariaLive).toBe('polite');
        expect(after.state.message.text).toContain('新版本已就绪');
        expect(after.state.apply).toMatchObject({
          tagName: 'BUTTON',
          type: 'button',
          text: '刷新升级',
          disabled: false,
          tabIndex: 0,
          hasAutofocus: false,
        });
        expect(after.state.dismiss).toMatchObject({
          tagName: 'BUTTON',
          type: 'button',
          text: '稍后',
          disabled: false,
          tabIndex: 0,
          hasAutofocus: false,
        });
        for (const control of [after.state.apply, after.state.dismiss]) {
          expect(control?.rect?.width ?? 0).toBeGreaterThanOrEqual(44);
          expect(control?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
        }
        expect(after.state.activeElement.insidePrompt).toBe(false);
        expect(after.state.settingsEntry.visible).toBe(true);
        expect(after.state.announcer.exists).toBe(scene.id === 'game');
        expect(after.state.interactive.length).toBeGreaterThan(0);
        expect(after.state.overflow.scrollWidth).toBeLessThanOrEqual(
          after.state.overflow.clientWidth + 1,
        );
        expect(after.state.probe.fetch).toBe(0);
        expect(after.state.probe.xhr).toBe(0);
        expect(after.state.probe.ws).toBe(0);
        expect(after.state.probe.messages).toBe(0);
      }
    }
  });

  it('pairs each Before / After scene at both viewports with visible differences and passing interactions', () => {
    expect(report.comparisons).toHaveLength(4);
    for (const scene of SCENES) {
      for (const viewport of VIEWPORTS) {
        const pair = report.comparisons.find(
          (item) =>
            item.scenario === scene.id && item.viewportId === viewport.id,
        );
        expect(pair, `missing pair ${scene.id} ${viewport.id}`).toBeDefined();
        if (pair === undefined) {
          continue;
        }
        const before = report.screenshots.find(
          (shot) => shot.file === `before-${scene.id}-${viewport.id}.png`,
        );
        const after = report.screenshots.find(
          (shot) => shot.file === `after-${scene.id}-${viewport.id}.png`,
        );
        expect(pair.beforeFile).toBe(before?.file);
        expect(pair.afterFile).toBe(after?.file);
        expect(pair.beforeSha256).toBe(before?.sha256);
        expect(pair.afterSha256).toBe(after?.sha256);
        expect(pair.bytesIdentical).toBe(false);
        expect(pair.visibleVisualDifference).toBe(true);
      }
    }
    expect(report.interactions).toHaveLength(4);
    for (const interaction of report.interactions) {
      expect(interaction.phase).toBe('after');
      expect(interaction.assertions).toHaveLength(4);
      expect(interaction.assertions.every((item) => item.pass)).toBe(true);
    }
    expect(report.assertions).toHaveLength(3);
    expect(report.assertions.every((item) => item.pass)).toBe(true);
  });

  it('documents the capture commands, scenario and interactive assertions in the evidence README', () => {
    for (const marker of [
      '新版本已就绪',
      '刷新升级',
      '稍后',
      'waiting worker',
      'installed',
      '1440×1000',
      '320×640',
      '#/games/minesweeper',
      'PWA_SKIP_WAITING',
      'aria-live="polite"',
      '44×44',
      '点「稍后」',
      '刷新页面后',
      '点「刷新升级」',
      '已知边界',
    ]) {
      expect(readme).toContain(marker);
    }
    for (const file of [
      'README.md',
      'capture.mjs',
      'capture-report.json',
      ...EXPECTED_FILES,
    ]) {
      expect(existsSync(join(EVIDENCE_ROOT, file))).toBe(true);
    }
  });

  it('indexes the evidence in docs/screenshots/README.md without copying PNGs', () => {
    const text = section(
      '## 外壳「新版本已就绪」更新提示 Before/After 来源（Issue #2111 / 子任务 t1）',
    );
    for (const marker of [
      '../../evidence/plan-2111/README.md',
      '../../evidence/plan-2111/capture-report.json',
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      '183',
      '184',
      CAPTURE_COMMAND,
      'tests/unit/evidence-plan-2111.test.ts',
      '不是 mockup',
    ]) {
      expect(text).toContain(marker);
    }
    expect(text).not.toMatch(/`[^`\n]+\.png`/);
    for (const match of text.matchAll(/\]\(([^)]+)\)/g)) {
      const target = match[1];
      if (target === undefined || /^(?:https?:|mailto:|#)/.test(target)) {
        continue;
      }
      const clean = target.split('#')[0]?.split('?')[0];
      expect(existsSync(resolve(DOCS_DIR, clean ?? ''))).toBe(true);
    }
  });
});
