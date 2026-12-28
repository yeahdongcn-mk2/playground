import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractEvidenceReproPins } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only structural guard for `evidence/plan-2135/`, the Before / After
 * evidence for Issue #2135 task t0 (settings page clear-local-data entry).
 *
 * Before is the `main` baseline `7f78af7e` (settings page without the local
 * data card); After is product commit `eb262c4d` (implementation, unit tests,
 * budget docs and baseline bytes, without this evidence directory or this
 * guard). Both fixed product trees were built and captured in the fixed
 * Playwright container at 1440x1000 and 320x640. This suite never launches a
 * browser, builds a tree or writes repository files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = 'evidence/plan-2135';
const EVIDENCE_ROOT = join(ROOT, EVIDENCE_DIR);
const README_PATH = join(EVIDENCE_ROOT, 'README.md');
const REPORT_PATH = join(EVIDENCE_ROOT, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_ROOT, 'capture.mjs');
const SCREENSHOTS_DOC = join(ROOT, 'docs', 'screenshots', 'README.md');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');

const SCRIPT_NAME = 'evidence/plan-2135/capture.mjs';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-2135/capture.mjs';
const BEFORE_COMMIT = '7f78af7e645983b9840681894e88305660d667ea';
const BEFORE_SHORT = '7f78af7e';
const AFTER_PRODUCT_COMMIT = 'eb262c4dce457349091976075e97d637a1364f11';
const AFTER_PRODUCT_SHORT = 'eb262c4d';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1d7f82567caf6f29d76690f07b58f37344bbb98810c13faaeb5025089ffc9eb1';
const AFTER_PRODUCT_TREE_SHA256 =
  '19c531041aed00dc5c1798111f132d73c3904c03a40edd13805596d037497af7';
const BEFORE_PRODUCT_FILE_COUNT = 185;
const AFTER_PRODUCT_FILE_COUNT = 185;
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const HEADING =
  '## 设置页「清空本机数据」Before/After 来源（Issue #2135 / 子任务 t0）';

type Phase = 'before' | 'after';
type StateId = 'default' | 'confirm';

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
  readonly type: string | null;
  readonly testId: string | null;
  readonly text: string;
  readonly role: string | null;
  readonly disabled: boolean | null;
  readonly tabIndex: number;
  readonly rect: Rect | null;
  readonly visible: boolean;
}

interface ResetState extends ControlState {
  readonly expanded: string | null;
  readonly hidden: boolean;
}

interface ConfirmState extends ControlState {
  readonly hidden: boolean;
}

interface LiveRegion {
  readonly found: boolean;
  readonly role: string | null;
  readonly text: string;
}

interface ExistingControl {
  readonly testId: string | null;
  readonly tagName: string | null;
  readonly text: string;
  readonly rect: Rect | null;
  readonly visible: boolean;
}

interface PageState {
  readonly title: string;
  readonly settingsPageExists: boolean;
  readonly bodyText: string;
  readonly reset: ResetState | null;
  readonly confirm: ConfirmState | null;
  readonly confirmYes: ControlState | null;
  readonly confirmCancel: ControlState | null;
  readonly status: LiveRegion;
  readonly alert: LiveRegion;
  readonly existing: readonly ExistingControl[];
  readonly interactive: readonly unknown[];
  readonly activeElement: {
    readonly tagName: string | null;
    readonly testId: string | null;
  };
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
  readonly viewport: { readonly width: number; readonly height: number };
  readonly storage: {
    readonly keys: readonly string[];
    readonly length: number;
  };
  readonly probe: {
    readonly fetch: number;
    readonly xhr: number;
    readonly ws: number;
  };
  readonly marker: string | null;
  readonly origin: string;
  readonly url: string;
}

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scene: string;
  readonly stateId: StateId;
  readonly route: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly viewportId: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly dpr: number;
  readonly locale: string;
  readonly timezone: string;
  readonly state: PageState;
  readonly png: { readonly width: number; readonly height: number };
  readonly bytes: number;
  readonly sha256: string;
  readonly assertions: readonly Assertion[];
}

interface Interaction {
  readonly phase: 'after';
  readonly scene: string;
  readonly viewportId: string;
  readonly assertions: readonly Assertion[];
}

interface Comparison {
  readonly scenario: string;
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
  readonly title: string;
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
  readonly scenario: string;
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

const VIEWPORTS = [
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
] as const;
const EXPECTED_FILES = [
  'before-settings-1440x1000.png',
  'before-settings-320x640.png',
  'after-settings-1440x1000.png',
  'after-confirm-1440x1000.png',
  'after-settings-320x640.png',
  'after-confirm-320x640.png',
] as const;
const EXISTING_CONTROL_IDS = [
  'settings-sound',
  'settings-volume',
  'settings-motion-system',
  'settings-motion-reduce',
  'settings-home',
] as const;
const SEEDED_KEYS = [
  'playground:v1:report.history',
  'playground:v1:snake.best.normal',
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

function existingControl(shot: Shot, testId: string): ExistingControl {
  const control = shot.state.existing.find((item) => item.testId === testId);
  expect(control, `missing existing control ${testId} in ${shot.file}`).toBeDefined();
  if (control === undefined) {
    throw new Error(`missing existing control ${testId}`);
  }
  return control;
}

describe('evidence/plan-2135 structure', () => {
  it('contains exactly the six pinned PNGs, README, capture script and report', () => {
    expect(readdirSync(EVIDENCE_ROOT).sort()).toEqual(
      ['README.md', 'capture-report.json', 'capture.mjs', ...EXPECTED_FILES].sort(),
    );
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2135');
    expect(report.subtask).toBe('t0');
  });

  it('pins the Before baseline and the After product commit with their fixed product tree digests', () => {
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterProductCommit).toBe(AFTER_PRODUCT_COMMIT);
    expect(report.afterProductShort).toBe(AFTER_PRODUCT_SHORT);
    expect(report.provenance.before).toEqual({
      commit: BEFORE_COMMIT,
      short: BEFORE_SHORT,
      root: '.plan/plan-2135-before',
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_PRODUCT_FILE_COUNT,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_PRODUCT_COMMIT,
      short: AFTER_PRODUCT_SHORT,
      root: '.plan/plan-2135-after',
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
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-2135-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-2135-after`,
      'npm run deps:worktree',
      CAPTURE_COMMAND,
      'tests/unit/evidence-plan-2135.test.ts',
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

  it('captures both phases, the opened confirmation and both viewports in the fixed container', () => {
    expect(report.scenes).toEqual([{ id: 'settings', route: '#/settings' }]);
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
    expect(captureScript).toContain('computeProductTreeDigest');
    expect(captureScript).toContain('captureStableBytes');
    expect(captureScript).toContain('window.__plan2135Probe');
    expect(captureScript).toContain('scrollIntoViewIfNeeded');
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

  it('asserts Before has no entry and After has the accessible two-step confirmation at both viewports', () => {
    for (const viewport of VIEWPORTS) {
      const before = report.screenshots.find(
        (shot) =>
          shot.phase === 'before' &&
          shot.stateId === 'default' &&
          shot.viewportId === viewport.id,
      );
      const after = report.screenshots.find(
        (shot) =>
          shot.phase === 'after' &&
          shot.stateId === 'default' &&
          shot.viewportId === viewport.id,
      );
      const confirm = report.screenshots.find(
        (shot) =>
          shot.phase === 'after' &&
          shot.stateId === 'confirm' &&
          shot.viewportId === viewport.id,
      );
      expect(before, `missing Before settings ${viewport.id}`).toBeDefined();
      expect(after, `missing After settings ${viewport.id}`).toBeDefined();
      expect(confirm, `missing After confirm ${viewport.id}`).toBeDefined();
      if (before === undefined || after === undefined || confirm === undefined) {
        continue;
      }
      for (const shot of [before, after, confirm]) {
        expect(shot.route).toBe('#/settings');
        expect(shot.state.settingsPageExists).toBe(true);
        expect(shot.state.overflow.scrollWidth).toBeLessThanOrEqual(
          shot.state.overflow.clientWidth + 1,
        );
        expect(shot.state.probe.fetch).toBe(0);
        expect(shot.state.probe.xhr).toBe(0);
        expect(shot.state.probe.ws).toBe(0);
        for (const id of EXISTING_CONTROL_IDS) {
          expect(existingControl(shot, id).visible).toBe(true);
        }
      }

      expect(before.state.reset).toBeNull();
      expect(before.state.confirm).toBeNull();
      expect(before.state.confirmYes).toBeNull();
      expect(before.state.confirmCancel).toBeNull();
      expect(before.state.status.found).toBe(false);
      expect(before.state.alert.found).toBe(false);
      expect(before.state.storage.keys).toEqual([]);
      expect(before.state.bodyText).not.toContain('清空本机数据');
      expect(before.state.bodyText).not.toContain('本机数据');

      expect(after.state.reset).toMatchObject({
        tagName: 'BUTTON',
        type: 'button',
        text: '清空本机数据',
        expanded: 'false',
        visible: true,
      });
      expect(after.state.reset?.rect?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(after.state.reset?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(after.state.confirm).toMatchObject({ hidden: true, visible: false });
      expect(after.state.confirmYes).toMatchObject({
        tagName: 'BUTTON',
        type: 'button',
        text: '确认清空',
        disabled: false,
        visible: false,
      });
      expect(after.state.confirmCancel).toMatchObject({
        tagName: 'BUTTON',
        type: 'button',
        text: '取消',
        disabled: false,
        visible: false,
      });
      expect(after.state.status).toMatchObject({
        found: true,
        role: 'status',
        text: '',
      });
      expect(after.state.alert).toMatchObject({
        found: true,
        role: 'alert',
        text: '',
      });
      expect(after.state.storage.keys).toEqual([]);

      expect(confirm.state.reset).toMatchObject({
        expanded: 'true',
        visible: true,
      });
      expect(confirm.state.confirm).toMatchObject({
        hidden: false,
        visible: true,
      });
      expect(confirm.state.confirm?.text).toContain('会删除本机最高分');
      expect(confirm.state.confirm?.text).toContain('战绩册');
      expect(confirm.state.confirm?.text).toContain('每日打卡');
      expect(confirm.state.confirm?.text).toContain('成就');
      expect(confirm.state.confirm?.text).toContain('幽灵');
      expect(confirm.state.confirm?.text).toContain('未完成续玩');
      expect(confirm.state.confirm?.text).toContain('设置');
      expect(confirm.state.confirm?.text).toContain('不会碰其他应用的数据');
      expect(confirm.state.confirmYes).toMatchObject({
        tagName: 'BUTTON',
        type: 'button',
        text: '确认清空',
        disabled: false,
        visible: true,
      });
      expect(confirm.state.confirmCancel).toMatchObject({
        tagName: 'BUTTON',
        type: 'button',
        text: '取消',
        disabled: false,
        visible: true,
      });
      for (const control of [
        confirm.state.reset,
        confirm.state.confirmYes,
        confirm.state.confirmCancel,
      ]) {
        expect(control?.rect?.width ?? 0).toBeGreaterThanOrEqual(44);
        expect(control?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      expect(confirm.state.status).toMatchObject({
        found: true,
        role: 'status',
        text: '',
      });
      expect(confirm.state.alert).toMatchObject({
        found: true,
        role: 'alert',
        text: '',
      });
      expect(confirm.state.activeElement.testId).toBe('settings-reset');
      expect(confirm.state.storage.keys).toEqual([...SEEDED_KEYS].sort());
      expect(
        confirm.assertions.some(
          (item) =>
            item.name === 'confirmation panel does not overlap existing settings controls' &&
            item.pass,
        ),
      ).toBe(true);
    }
  });

  it('pairs each Before / After settings scene at both viewports with visible differences', () => {
    expect(report.comparisons).toHaveLength(2);
    for (const viewport of VIEWPORTS) {
      const pair = report.comparisons.find(
        (item) => item.scenario === 'settings' && item.viewportId === viewport.id,
      );
      expect(pair, `missing pair settings ${viewport.id}`).toBeDefined();
      if (pair === undefined) {
        continue;
      }
      const before = report.screenshots.find(
        (shot) => shot.file === `before-settings-${viewport.id}.png`,
      );
      const after = report.screenshots.find(
        (shot) => shot.file === `after-settings-${viewport.id}.png`,
      );
      expect(pair.beforeFile).toBe(before?.file);
      expect(pair.afterFile).toBe(after?.file);
      expect(pair.beforeSha256).toBe(before?.sha256);
      expect(pair.afterSha256).toBe(after?.sha256);
      expect(pair.bytesIdentical).toBe(false);
      expect(pair.visibleVisualDifference).toBe(true);
    }
    expect(report.interactions).toHaveLength(2);
    for (const interaction of report.interactions) {
      expect(interaction.phase).toBe('after');
      expect(interaction.scene).toBe('settings');
      expect(interaction.assertions).toHaveLength(6);
      expect(interaction.assertions.every((item) => item.pass)).toBe(true);
    }
    expect(report.assertions).toHaveLength(3);
    expect(report.assertions.every((item) => item.pass)).toBe(true);
  });

  it('documents the capture commands, scenario and interactive assertions in the evidence README', () => {
    for (const marker of [
      '本机数据',
      '清空本机数据',
      '确认清空',
      '取消',
      'Escape',
      '已清空 3 条',
      'role="status"',
      'role="alert"',
      '1440×1000',
      '320×640',
      '#/settings',
      '44×44',
      '不是 mockup',
      '不是当前工作树混采',
      '焦点顺序',
      '不遮挡',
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
    const text = section(HEADING);
    for (const marker of [
      '../../evidence/plan-2135/README.md',
      '../../evidence/plan-2135/capture-report.json',
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      '185',
      CAPTURE_COMMAND,
      'tests/unit/evidence-plan-2135.test.ts',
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
