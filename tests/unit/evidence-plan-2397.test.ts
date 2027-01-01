import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractEvidenceReproPins } from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Read-only structural guard for `evidence/plan-2397/`, the Before / After
 * evidence for Issue #2397 task t0 (settings page 正文大小 three-tier card).
 *
 * Before is the issue baseline `d11de418` (settings page without the 正文大小
 * card); After is this task's product commit `448c2574` (implementation and
 * unit tests, before this evidence directory and guard). Both fixed product
 * trees were built and captured in the fixed Playwright container at
 * 1440x1000 and 320x640. This suite never launches a browser, builds a tree or
 * writes repository files.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = 'evidence/plan-2397';
const EVIDENCE_ROOT = join(ROOT, EVIDENCE_DIR);
const README_PATH = join(EVIDENCE_ROOT, 'README.md');
const REPORT_PATH = join(EVIDENCE_ROOT, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_ROOT, 'capture.mjs');
const SCREENSHOTS_DOC = join(ROOT, 'docs', 'screenshots', 'README.md');
const DOCS_DIR = join(ROOT, 'docs', 'screenshots');
const SETTINGS_EVIDENCE_DOC_TEST = join(
  ROOT,
  'tests',
  'unit',
  'settings-evidence-docs.test.ts',
);

const SCRIPT_NAME = 'evidence/plan-2397/capture.mjs';
const CAPTURE_COMMAND =
  'npm run screenshots:container -- evidence/plan-2397/capture.mjs';
const BEFORE_COMMIT = 'd11de418ed4fbd340b3dc2888e278b8d7804f26d';
const BEFORE_SHORT = 'd11de418';
const AFTER_PRODUCT_COMMIT = '448c2574c320cbfda67098056f9e624856a32b43';
const AFTER_PRODUCT_SHORT = '448c2574';
const BEFORE_PRODUCT_TREE_SHA256 =
  '657740384fb50d87538ffa62797bbaf603c37888e5403d5d46598335dfb6b8bd';
const AFTER_PRODUCT_TREE_SHA256 =
  '43c261f3db477e1ded02b0cebb5f1794601014210adeb097bde86bd5d0ffbb2a';
const BEFORE_PRODUCT_FILE_COUNT = 204;
const AFTER_PRODUCT_FILE_COUNT = 205;
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const HEADING =
  '## 设置页「正文大小」Before/After 来源（Issue #2397 / 子任务 t0）';
const TEXT_SCALE_KEY = 'playground:v1:settings.textScale';

type Phase = 'before' | 'after';
type StateId = 'default' | 'xlarge';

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

interface TextCardState {
  readonly tagName: string;
  readonly className: string;
  readonly ariaLabelledby: string | null;
  readonly headingId: string | null;
  readonly heading: string;
  readonly hint: string;
  readonly fieldsetTag: string | null;
  readonly legend: string;
  readonly rect: Rect | null;
  readonly visible: boolean;
}

interface TextControlState {
  readonly testId: string;
  readonly tagName: string;
  readonly type: string;
  readonly name: string;
  readonly value: string;
  readonly checked: boolean;
  readonly ariaChecked: string | null;
  readonly label: string;
  readonly labelFor: string | null;
  readonly visible: boolean;
  readonly rect: Rect | null;
}

interface ExistingControlState {
  readonly testId: string;
  readonly tagName: string;
  readonly type: string | null;
  readonly text: string;
  readonly label: string | null;
  readonly value: string | null;
  readonly checked: boolean | null;
  readonly ariaChecked: string | null;
  readonly href: string | null;
  readonly visible: boolean;
  readonly rect: Rect | null;
}

interface CardState {
  readonly heading: string;
  readonly rect: Rect | null;
}

interface TransitionControl {
  readonly checked: boolean;
  readonly ariaChecked: string | null;
}

interface TransitionState {
  readonly storage: string | null;
  readonly dataTextScale: string | null;
  readonly rootFontSize: string;
  readonly normal: TransitionControl | null;
  readonly large: TransitionControl | null;
  readonly xlarge: TransitionControl | null;
  readonly activeTestId: string | null;
}

interface Transition {
  readonly step: string;
  readonly state: TransitionState;
}

interface PageState {
  readonly title: string;
  readonly settingsPageExists: boolean;
  readonly bodyText: string;
  readonly textCard: TextCardState | null;
  readonly textScale: {
    readonly normal: TextControlState | null;
    readonly large: TextControlState | null;
    readonly xlarge: TextControlState | null;
  };
  readonly existing: readonly (ExistingControlState | null)[];
  readonly cards: readonly CardState[];
  readonly home: ExistingControlState | null;
  readonly root: {
    readonly dataTextScale: string | null;
    readonly fontSize: string;
  };
  readonly representative: {
    readonly selector: string;
    readonly fontSize: string;
  } | null;
  readonly hintFontSize: string | null;
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly overflowing: readonly {
      readonly tag: string;
      readonly className: string;
      readonly testId: string | null;
      readonly left: number;
      readonly right: number;
      readonly width: number;
    }[];
  };
  readonly viewport: { readonly width: number; readonly height: number };
  readonly storage: {
    readonly keys: readonly string[];
    readonly length: number;
    readonly textScale: string | null;
  };
  readonly probe: {
    readonly fetch: number;
    readonly xhr: number;
    readonly ws: number;
  };
  readonly activeElement: {
    readonly tagName: string | null;
    readonly testId: string | null;
  };
  readonly url: string;
  readonly scroll: { readonly y: number; readonly height: number };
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
  readonly transitions: readonly Transition[] | null;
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

interface Provenance {
  readonly commit: string;
  readonly short: string;
  readonly root: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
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
    readonly before: Provenance;
    readonly after: Provenance;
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
  readonly comparisons: readonly Comparison[];
  readonly assertions: readonly Assertion[];
}

const readme = readFileSync(README_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as Report;
const captureScript = readFileSync(SCRIPT_PATH, 'utf8');
const screenshotsDoc = readFileSync(SCREENSHOTS_DOC, 'utf8');
const settingsEvidenceDocsTest = readFileSync(SETTINGS_EVIDENCE_DOC_TEST, 'utf8');
const docsPins = extractEvidenceReproPins(readme);

const VIEWPORTS = [
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
] as const;
const EXPECTED_FILES = [
  'before-settings-1440x1000.png',
  'before-settings-320x640.png',
  'after-settings-default-1440x1000.png',
  'after-settings-xlarge-1440x1000.png',
  'after-settings-default-320x640.png',
  'after-settings-xlarge-320x640.png',
] as const;

function pngHeader(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function git(args: readonly string[]): number {
  return (
    spawnSync('git', [...args], { cwd: ROOT, stdio: 'ignore' }).status ?? 1
  );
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

function overlaps(a: Rect | null, b: Rect | null): boolean {
  if (a === null || b === null) {
    return false;
  }
  return (
    a.left < b.right &&
    a.right > b.left &&
    a.top < b.bottom &&
    a.bottom > b.top
  );
}

function shotOf(
  phase: Phase,
  stateId: StateId,
  viewportId: string,
): Shot {
  const shot = report.screenshots.find(
    (item) =>
      item.phase === phase &&
      item.stateId === stateId &&
      item.viewportId === viewportId,
  );
  expect(
    shot,
    `missing ${phase} ${stateId} ${viewportId} screenshot`,
  ).toBeDefined();
  if (shot === undefined) {
    throw new Error(`missing ${phase} ${stateId} ${viewportId} screenshot`);
  }
  return shot;
}

function existingControl(shot: Shot, testId: string): ExistingControlState {
  const control = shot.state.existing.find(
    (item) => item !== null && item.testId === testId,
  );
  expect(
    control,
    `missing existing control ${testId} in ${shot.file}`,
  ).toBeDefined();
  if (control === undefined || control === null) {
    throw new Error(`missing existing control ${testId}`);
  }
  return control;
}

function transitionOf(
  shot: Shot,
  step: string,
): Transition | undefined {
  return shot.transitions?.find((item) => item.step === step);
}

function pxValue(value: string | undefined): number {
  return typeof value === 'string' ? Number.parseFloat(value) : Number.NaN;
}

describe('evidence/plan-2397 structure', () => {
  it('contains exactly the six pinned PNGs, README, capture script and report', () => {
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
    expect(report.issue).toBe('yeahdongcn-mk2/playground#2397');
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
      root: '.plan/plan-2397-before',
      productTreeSha256: BEFORE_PRODUCT_TREE_SHA256,
      fileCount: BEFORE_PRODUCT_FILE_COUNT,
    });
    expect(report.provenance.after).toEqual({
      commit: AFTER_PRODUCT_COMMIT,
      short: AFTER_PRODUCT_SHORT,
      root: '.plan/plan-2397-after',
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
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-2397-before`,
      `git archive ${AFTER_PRODUCT_COMMIT} | tar -x -C .plan/plan-2397-after`,
      'npm run deps:worktree',
      CAPTURE_COMMAND,
      'tests/unit/evidence-plan-2397.test.ts',
      '正文大小',
      '六款游戏',
      'ArrowRight',
      '不是 mockup',
    ]) {
      expect(readme).toContain(marker);
    }
    for (const marker of [
      '[`capture.mjs`](./capture.mjs)',
      '[`capture-report.json`](./capture-report.json)',
      '[`tests/unit/evidence-plan-2397.test.ts`](../../tests/unit/evidence-plan-2397.test.ts)',
    ]) {
      expect(readme).toContain(marker);
    }
    expect(readme).toContain(IMAGE_DIGEST);
  });

  it('records commits that are reachable from the baseline and origin/main where provable', () => {
    if (!commitExists(BEFORE_COMMIT) || !commitExists(AFTER_PRODUCT_COMMIT)) {
      return;
    }
    expect(isAncestor(BEFORE_COMMIT, AFTER_PRODUCT_COMMIT)).toBe(true);
    if (git(['rev-parse', '--verify', 'origin/main']) === 0) {
      expect(isAncestor(BEFORE_COMMIT, 'origin/main')).toBe(true);
    }
  });

  it('captures Before default and After default / 特大 at both viewports in the fixed container', () => {
    expect(report.scenes).toEqual([{ id: 'settings', route: '#/settings' }]);
    expect(report.viewports).toEqual([...VIEWPORTS]);
    expect(report.environment).toMatchObject({
      source: 'container',
      target: 'desktop',
      engine: 'chromium',
      dpr: 1,
      platform: 'linux/amd64',
      imageTag: 'v1.64.1-noble',
      imageDigest: IMAGE_DIGEST,
      colorScheme: 'dark',
      reducedMotion: 'no-preference',
      locale: 'zh-CN',
      timezone: 'UTC',
    });
    expect(
      report.screenshots.map((shot) => shot.file).sort(),
    ).toEqual([...EXPECTED_FILES].sort());
    for (const marker of [
      'CAPTURE_TARGET_IDS.DESKTOP',
      'DECLARED_TARGETS',
      'computeProductTreeDigest',
      'captureStableBytes',
      'window.__plan2397Probe',
      'selectXlargeByKeyboard',
      'ArrowRight',
    ]) {
      expect(captureScript).toContain(marker);
    }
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
      expect(shot.reducedMotion).toBe('no-preference');
      expect(shot.dpr).toBe(1);
      expect(shot.locale).toBe('zh-CN');
      expect(shot.timezone).toBe('UTC');
      expect(shot.route).toBe('#/settings');
      expect(shot.scene).toBe('settings');
      expect(readme).toContain(`\`${shot.file}\``);
      expect(readme).toContain(String(shot.bytes));
      expect(readme).toContain(shot.sha256);
      expect(existsSync(join(DOCS_DIR, shot.file))).toBe(false);
      expect(shot.assertions.every((item) => item.pass)).toBe(true);
    }
  });

  it('asserts Before has no 正文大小 card and After has the three-tier radios at both viewports', () => {
    for (const viewport of VIEWPORTS) {
      const before = shotOf('before', 'default', viewport.id);
      const afterDefault = shotOf('after', 'default', viewport.id);
      const afterXlarge = shotOf('after', 'xlarge', viewport.id);

      expect(before.state.textCard).toBeNull();
      expect(before.state.textScale.normal).toBeNull();
      expect(before.state.textScale.large).toBeNull();
      expect(before.state.textScale.xlarge).toBeNull();
      expect(before.state.bodyText).not.toContain('正文大小');
      expect(before.state.bodyText).not.toContain('六款游戏界面');
      expect(before.state.root.dataTextScale).toBeNull();
      expect(before.state.root.fontSize).toBe('16px');
      expect(before.state.storage.keys).toEqual([]);
      expect(before.state.storage.textScale).toBeNull();
      expect(before.state.cards.map((card) => card.heading)).toEqual([
        '音效',
        '音量',
        '动画',
        '本机数据',
      ]);
      expect(
        before.assertions.some(
          (item) =>
            item.pass &&
            item.name === 'baseline has no 正文大小 card or text-scale radios',
        ),
      ).toBe(true);
      expect(
        before.assertions.some(
          (item) =>
            item.pass &&
            item.name ===
              'existing sound/volume/motion controls and 返回大厅 keep their defaults, labels and testids',
        ),
      ).toBe(true);

      for (const shot of [before, afterDefault, afterXlarge]) {
        const knownShellOverflow =
          shot.phase === 'after' &&
          shot.stateId === 'xlarge' &&
          viewport.width === 320;
        if (knownShellOverflow) {
          expect(shot.state.overflow.scrollWidth).toBeGreaterThan(
            shot.state.overflow.clientWidth,
          );
          expect(shot.state.overflow.overflowing.length).toBeGreaterThan(0);
          for (const item of shot.state.overflow.overflowing) {
            expect(
              item.testId === 'enter-settings' ||
                item.className.split(/\s+/).includes('site-nav'),
              `${shot.file} unexpected overflowing element ${JSON.stringify(item)}`,
            ).toBe(true);
          }
          const assertion = shot.assertions.find(
            (item) =>
              item.name ===
              'document horizontal overflow at 320px xlarge is limited to the pre-existing site header nav (#2398)',
          );
          expect(assertion?.pass).toBe(true);
          expect(readme).toContain('#2398');
          expect(readme).toContain('site-nav');
          expect(readme).toContain('已知边界');
        } else {
          expect(
            shot.state.overflow.scrollWidth,
            `${shot.file} horizontal scroll`,
          ).toBeLessThanOrEqual(shot.state.overflow.clientWidth + 1);
          const assertion = shot.assertions.find(
            (item) => item.name === 'document has no horizontal scroll',
          );
          expect(assertion?.pass, `${shot.file} no-horizontal-scroll assertion`).toBe(
            true,
          );
        }
      }

      expect(existingControl(before, 'settings-sound').label).toBe('音效');
      expect(existingControl(before, 'settings-volume').label).toBe('音量');
      expect(existingControl(before, 'settings-motion-system').label).toBe(
        '跟随系统',
      );
      expect(existingControl(before, 'settings-motion-reduce').label).toBe(
        '始终减弱',
      );
      expect(existingControl(before, 'settings-home').text).toBe('返回大厅');

      const textCard = afterDefault.state.textCard;
      expect(textCard).toMatchObject({
        tagName: 'SECTION',
        className: 'settings-card',
        ariaLabelledby: 'settings-text-scale-title',
        headingId: 'settings-text-scale-title',
        heading: '正文大小',
        fieldsetTag: 'FIELDSET',
        legend: '正文大小',
        visible: true,
      });
      expect(textCard?.hint).toContain('立即改变整站文字大小');
      expect(textCard?.hint).toContain('六款游戏界面');
      expect(afterDefault.state.cards.map((card) => card.heading)).toEqual([
        '音效',
        '音量',
        '动画',
        '正文大小',
        '本机数据',
      ]);

      for (const [key, value, label] of [
        ['normal', 'normal', '标准'],
        ['large', 'large', '大'],
        ['xlarge', 'xlarge', '特大'],
      ] as const) {
        const control = afterDefault.state.textScale[key];
        expect(control).toMatchObject({
          tagName: 'INPUT',
          type: 'radio',
          name: 'settings-text-scale',
          value,
          label,
          ariaChecked: String(value === 'normal'),
          checked: value === 'normal',
          visible: true,
        });
        expect(control?.labelFor).toBe(`settings-text-${value}-input`);
        expect(control?.rect).not.toBeNull();
        expect(control?.rect?.width ?? 0).toBeGreaterThanOrEqual(44);
        expect(control?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
        const xlargeControl = afterXlarge.state.textScale[key];
        expect(xlargeControl).toMatchObject({
          label,
          ariaChecked: String(value === 'xlarge'),
          checked: value === 'xlarge',
          visible: true,
        });
        expect(xlargeControl?.rect?.width ?? 0).toBeGreaterThanOrEqual(44);
        expect(xlargeControl?.rect?.height ?? 0).toBeGreaterThanOrEqual(44);
      }

      expect(afterDefault.state.root).toEqual({
        dataTextScale: 'normal',
        fontSize: '16px',
      });
      expect(afterDefault.state.storage.keys).toEqual([]);
      expect(afterDefault.state.storage.textScale).toBeNull();
      expect(
        Math.abs(
          pxValue(afterDefault.state.representative?.fontSize) - 15.2,
        ),
      ).toBeLessThanOrEqual(0.2);

      expect(afterXlarge.state.root).toEqual({
        dataTextScale: 'xlarge',
        fontSize: '24px',
      });
      expect(afterXlarge.state.storage.keys).toEqual([TEXT_SCALE_KEY]);
      expect(afterXlarge.state.storage.textScale).toBe('xlarge');
      expect(
        Math.abs(
          pxValue(afterXlarge.state.representative?.fontSize) - 22.8,
        ),
      ).toBeLessThanOrEqual(0.2);
      expect(pxValue(afterXlarge.state.hintFontSize ?? undefined)).toBeGreaterThan(
        16,
      );

      for (const shot of [afterDefault, afterXlarge]) {
        const cardRect = shot.state.textCard?.rect ?? null;
        expect(cardRect).not.toBeNull();
        expect(cardRect?.top ?? -1).toBeGreaterThanOrEqual(-0.5);
        expect(cardRect?.bottom ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
          viewport.height + 0.5,
        );
        expect(cardRect?.left ?? -1).toBeGreaterThanOrEqual(-0.5);
        expect(cardRect?.right ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
          viewport.width + 0.5,
        );
        for (const card of shot.state.cards) {
          if (card.heading === '正文大小') {
            continue;
          }
          expect(
            overlaps(cardRect, card.rect),
            `${shot.file} overlaps ${card.heading}`,
          ).toBe(false);
        }
        expect(
          overlaps(cardRect, shot.state.home?.rect ?? null),
          `${shot.file} overlaps 返回大厅`,
        ).toBe(false);
        for (const assertion of [
          '正文大小 card does not overlap existing cards or the 返回大厅 link',
          '正文大小 card is fully visible inside the viewport after scrolling',
        ]) {
          expect(
            shot.assertions.some(
              (item) => item.pass && item.name === assertion,
            ),
            `${shot.file} missing passing assertion ${assertion}`,
          ).toBe(true);
        }
      }

      const transitions = afterXlarge.transitions;
      expect(transitions).not.toBeNull();
      expect(transitions?.map((item) => item.step)).toEqual([
        'default',
        'focused-normal',
        'arrow-right-large',
        'arrow-right-xlarge',
      ]);
      expect(transitionOf(afterXlarge, 'default')?.state).toMatchObject({
        storage: null,
        dataTextScale: 'normal',
        rootFontSize: '16px',
        normal: { checked: true, ariaChecked: 'true' },
      });
      expect(
        transitionOf(afterXlarge, 'focused-normal')?.state.activeTestId,
      ).toBe('settings-text-normal');
      expect(
        transitionOf(afterXlarge, 'arrow-right-large')?.state,
      ).toMatchObject({
        storage: 'large',
        dataTextScale: 'large',
        rootFontSize: '20px',
        activeTestId: 'settings-text-large',
        large: { checked: true, ariaChecked: 'true' },
      });
      expect(
        transitionOf(afterXlarge, 'arrow-right-xlarge')?.state,
      ).toMatchObject({
        storage: 'xlarge',
        dataTextScale: 'xlarge',
        rootFontSize: '24px',
        activeTestId: 'settings-text-xlarge',
        xlarge: { checked: true, ariaChecked: 'true' },
      });
      expect(
        afterXlarge.assertions.some(
          (item) =>
            item.pass &&
            item.name ===
              'After 特大 was reached with native radio ArrowRight presses on settings-text-normal',
        ),
      ).toBe(true);
      expect(
        afterXlarge.assertions.some(
          (item) =>
            item.pass &&
            item.name ===
              'After 特大 selects only the xlarge radio, persists xlarge and keeps one storage key',
        ),
      ).toBe(true);
    }
  });

  it('records visible Before / After and default / 特大 differences at both viewports', () => {
    expect(report.comparisons).toHaveLength(4);
    for (const viewport of VIEWPORTS) {
      const before = shotOf('before', 'default', viewport.id);
      const afterDefault = shotOf('after', 'default', viewport.id);
      const afterXlarge = shotOf('after', 'xlarge', viewport.id);
      const pair = report.comparisons.find(
        (item) =>
          item.scenario === 'settings' && item.viewportId === viewport.id,
      );
      expect(pair).toEqual({
        scenario: 'settings',
        viewport: { width: viewport.width, height: viewport.height },
        viewportId: viewport.id,
        beforeFile: before.file,
        afterFile: afterDefault.file,
        beforeSha256: before.sha256,
        afterSha256: afterDefault.sha256,
        bytesIdentical: false,
        visibleVisualDifference: true,
      });
      const xlargePair = report.comparisons.find(
        (item) =>
          item.scenario === 'after-text-scale' &&
          item.viewportId === viewport.id,
      );
      expect(xlargePair).toEqual({
        scenario: 'after-text-scale',
        viewport: { width: viewport.width, height: viewport.height },
        viewportId: viewport.id,
        beforeFile: afterDefault.file,
        afterFile: afterXlarge.file,
        beforeSha256: afterDefault.sha256,
        afterSha256: afterXlarge.sha256,
        bytesIdentical: false,
        visibleVisualDifference: true,
      });
      expect(before.sha256).not.toBe(afterDefault.sha256);
      expect(afterDefault.sha256).not.toBe(afterXlarge.sha256);
    }
    expect(report.assertions.every((item) => item.pass)).toBe(true);
    expect(
      report.assertions.some(
        (item) =>
          item.pass &&
          item.name ===
            'all six screenshots pass their DOM, layout, accessibility, keyboard and overlap assertions',
      ),
    ).toBe(true);
  });

  it('registers the evidence section and guard in docs/screenshots/README.md', () => {
    const docSection = section(HEADING);
    for (const marker of [
      '../../evidence/plan-2397/README.md',
      '../../evidence/plan-2397/capture-report.json',
      '`tests/unit/evidence-plan-2397.test.ts`',
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_PRODUCT_COMMIT,
      AFTER_PRODUCT_SHORT,
      BEFORE_PRODUCT_TREE_SHA256,
      AFTER_PRODUCT_TREE_SHA256,
      CAPTURE_COMMAND,
      '正文大小',
      '标准',
      '大',
      '特大',
      '不是 mockup',
    ]) {
      expect(docSection).toContain(marker);
    }
    expect(settingsEvidenceDocsTest).toContain('2397');
    expect(settingsEvidenceDocsTest).toContain(
      '设置页「正文大小」Before/After 来源',
    );
  });
});
