import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import {
  CANVAS2D_GAME_IDS as MODULE_CANVAS2D_GAME_IDS,
  DOM_GAME_IDS as MODULE_DOM_GAME_IDS,
  assertCaptureState,
} from '../../evidence/plan-1207-t2/capture-checks.mjs';

/**
 * Structure and provenance guard for the #1207 t2 Before / After evidence
 * landed by t4.
 *
 * `evidence/plan-1207-t2/README.md` records the eight container-captured PNGs,
 * the Before baseline commit and the After change commit together with their
 * product-tree digests; `capture-report.json` carries the per-capture labels,
 * footer and about-page copy results. This suite never starts a browser, the
 * container or a Vite preview: it re-reads the committed bytes and text, and
 * spawns the capture script only in its `--print-capture-targets` declaration
 * mode, which exits before any build. It fails when a PNG, sha256, dimension,
 * viewport, pinned commit, digest, report result, README row or repro step
 * drifts away from what was delivered.
 */

// The guard spawns the capture script's declaration mode; bound the child and
// the case so a stuck guard names the failure instead of hanging.
vi.setConfig({ testTimeout: 90_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1207-t2';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

const SCRIPT_NAME = 'evidence/plan-1207-t2/capture.mjs';
const BEFORE_COMMIT = '2bd16a4c368359e495341df91aac631a1ffec1f6';
const BEFORE_SHORT = '2bd16a4c';
/** Main-reachable baseline the After tree starts from; the patch restores it. */
const AFTER_COMMIT = '2bd16a4c368359e495341df91aac631a1ffec1f6';
const AFTER_PATCH = 'evidence/plan-1207-t2/after-product.patch';
const AFTER_PATCH_SHA256 =
  '49cc5622583ea1567d3345c35569673de065e95d623d7cfa220669e3f0107f46';
const HISTORICAL_AFTER_COMMIT =
  '8f45d28046bab03dc88670dd8683d0d7c29ae563';
const BEFORE_TREE_SHA256 =
  'b80cc8c2bb2fa4ec3cdce89d694f6fd55eb8b86523955ef44a81c385f876926a';
const AFTER_TREE_SHA256 =
  '6bf35dc469ae0f8c376ff88be3e99a6eee1c9de90c38f708163f7de9f82e7ff2';
const TREE_FILE_COUNT = 151;
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const THEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const IMAGE_TAG = 'v1.64.1-noble';
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const PREVIEW_PORT = 4494;
const HUB_TITLE = 'Playground Arcade · 六款游戏，打开就玩';
const ABOUT_TITLE = '这个街机厅是怎么造的 · Playground Arcade';
const SHARED_HEADER = 'PLAYGROUNDARCADE 大厅 框架说明';
const BEFORE_FOOTER =
  'Playground Arcade 共享游戏框架 · 六款游戏已上线 GitHub 框架说明 Vite 8 · TypeScript 7 · Phaser 4';
const AFTER_FOOTER =
  'Playground Arcade 共享游戏框架 · 六款游戏已上线 GitHub 框架说明 Vite 8 · TypeScript 7 · Canvas 2D';
const SVG_GAME_IDS = ['2048', 'blank', 'breakout', 'snake', 'tetris'] as const;
const DOM_GAME_IDS = ['minesweeper', 'zhen-sha'] as const;
const GAME_IDS = [...SVG_GAME_IDS, ...DOM_GAME_IDS].sort();
const VIEWPORTS = [
  { name: '1440x1000', width: 1440, height: 1000 },
  { name: '320x640', width: 320, height: 640 },
] as const;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const PNG_SIGNATURE = '89504e470d0a1a0a';

type Phase = 'before' | 'after';
type Scene = 'hub' | 'about';

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly scene: Scene;
  readonly viewport: '1440x1000' | '320x640';
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}

const SHOTS: readonly Shot[] = [
  {
    file: 'before-hub-1440x1000.png',
    phase: 'before',
    scene: 'hub',
    viewport: '1440x1000',
    width: 1440,
    height: 2401,
    sha256: 'fd72591e5be47dbfc5bd00ce0ade0cea35f17edbfb92ffe88f951a58946d6789',
  },
  {
    file: 'before-hub-320x640.png',
    phase: 'before',
    scene: 'hub',
    viewport: '320x640',
    width: 320,
    height: 4714,
    sha256: '670994c68f34923b4ba38971552f3b1f9c27411874df13413bdc059a8e87c779',
  },
  {
    file: 'before-about-1440x1000.png',
    phase: 'before',
    scene: 'about',
    viewport: '1440x1000',
    width: 1440,
    height: 2432,
    sha256: 'bf3e952e02ccd13428d1a311e8e6bfb5fa5fb98ab34133d03d2feaf2d694cbad',
  },
  {
    file: 'before-about-320x640.png',
    phase: 'before',
    scene: 'about',
    viewport: '320x640',
    width: 320,
    height: 3310,
    sha256: '191910140830d966faf9788772b77ef1e9bfd927a86358acb73484328e27ad61',
  },
  {
    file: 'after-hub-1440x1000.png',
    phase: 'after',
    scene: 'hub',
    viewport: '1440x1000',
    width: 1440,
    height: 2401,
    sha256: '6a6a03cddca89c1ed53d19abfee9cc3dd4a189698ea014d96d3568754b7bc591',
  },
  {
    file: 'after-hub-320x640.png',
    phase: 'after',
    scene: 'hub',
    viewport: '320x640',
    width: 320,
    height: 4745,
    sha256: 'f944981209671864a16c673064826eba3e1f1154280aff066c42da3352f82111',
  },
  {
    file: 'after-about-1440x1000.png',
    phase: 'after',
    scene: 'about',
    viewport: '1440x1000',
    width: 1440,
    height: 2454,
    sha256: 'd46780a2be2e7712e2a4cfe05a2700fb6ba1b20989690dc439a509ab69c9ba71',
  },
  {
    file: 'after-about-320x640.png',
    phase: 'after',
    scene: 'about',
    viewport: '320x640',
    width: 320,
    height: 3341,
    sha256: '1085ca0901456cf8ae8466e5947bf03168822de4b18a1772feb0fd66656a4e09',
  },
];

const EVIDENCE_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'after-product.patch',
  'capture-report.json',
  'capture-checks.d.mts',
  'capture-checks.mjs',
  'capture.mjs',
].sort();

interface CaptureTree {
  readonly commit: string;
  readonly sha256: string;
  readonly fileCount: number;
  readonly patch?: string;
}

interface CaptureScenario {
  readonly routes: readonly string[];
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly fixedClock: string;
  readonly viewports: readonly {
    readonly name: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly deviceScaleFactor: number;
  readonly screenshot: string;
}

interface CaptureEnvironment {
  readonly source: string;
  readonly target: string;
  readonly dpr: string;
  readonly platform: string;
  readonly imageTag: string;
  readonly imageDigest: string;
}

interface Capture {
  readonly phase: Phase;
  readonly scene: Scene;
  readonly hash: string;
  readonly viewport: string;
  readonly target: string;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
  readonly title: string;
  readonly scrollY: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly header: string;
  readonly footer: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly aboutFeatures: string | null;
}

interface CaptureReport {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly title: string;
  readonly beforeCommit: CaptureTree;
  readonly afterCommit: CaptureTree;
  readonly scenario: CaptureScenario;
  readonly environment: CaptureEnvironment;
  readonly captures: readonly Capture[];
}

interface ReadmeRow {
  readonly file: string;
  readonly phase: Phase;
  readonly scene: Scene;
  readonly viewport: string;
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

/** Parse the README `| Phase | Scene | Viewport | File | sha256 |` table. */
function parseReadmeRows(text: string): Map<string, ReadmeRow> {
  const rows = new Map<string, ReadmeRow>();
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) {
      continue;
    }
    const cells = line.split('|').map((cell) => cell.trim());
    const phaseMatch = /^(Before|After)$/.exec(cells[1] ?? '');
    const sceneMatch = /^(lobby|about)$/.exec(cells[2] ?? '');
    const viewportMatch = /^(\d+x\d+)$/.exec(cells[3] ?? '');
    const linkMatch = /^\[`([^`]+\.png)`\]\(([^)]+)\)$/.exec(cells[4] ?? '');
    const shaMatch = /^`([0-9a-f]{64})`$/.exec(cells[5] ?? '');
    if (
      phaseMatch?.[1] === undefined ||
      sceneMatch?.[1] === undefined ||
      viewportMatch?.[1] === undefined ||
      linkMatch?.[1] === undefined ||
      linkMatch[1] !== linkMatch[2] ||
      shaMatch?.[1] === undefined
    ) {
      continue;
    }
    if (rows.has(linkMatch[1])) {
      throw new Error(`README 重复列出 ${linkMatch[1]}`);
    }
    rows.set(linkMatch[1], {
      file: linkMatch[1],
      phase: phaseMatch[1] === 'Before' ? 'before' : 'after',
      scene: sceneMatch[1] === 'lobby' ? 'hub' : 'about',
      viewport: viewportMatch[1],
      sha256: shaMatch[1],
    });
  }
  return rows;
}

/** The `## Reproduce` section, up to the next level-2 heading. */
function reproSection(readme: string): string {
  const heading = '## Reproduce';
  const start = readme.indexOf(heading);
  expect(start, 'README 必须有 Reproduce 段').toBeGreaterThanOrEqual(0);
  const end = readme.indexOf('\n## ', start + heading.length);
  return readme.slice(start, end === -1 ? undefined : end);
}

function labelsFor(phase: Phase): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const id of SVG_GAME_IDS) {
    labels[id] = phase === 'before' ? 'Phaser 4' : 'Canvas 2D';
  }
  for (const id of DOM_GAME_IDS) {
    labels[id] = 'DOM / Canvas';
  }
  return labels;
}

function emptyLabels(): Record<string, string> {
  return Object.fromEntries(GAME_IDS.map((id) => [id, '']));
}

function hubState(phase: Phase) {
  return {
    hash: '#/',
    title: HUB_TITLE,
    viewport: { width: 1440, height: 1000 },
    scrollY: 0,
    scrollWidth: 1440,
    clientWidth: 1440,
    header: SHARED_HEADER,
    footer: phase === 'before' ? BEFORE_FOOTER : AFTER_FOOTER,
    labels: labelsFor(phase),
    aboutFeatures: null,
    aboutPage: null,
  };
}

function aboutState(phase: Phase) {
  return {
    hash: '#/about',
    title: ABOUT_TITLE,
    viewport: { width: 1440, height: 1000 },
    scrollY: 0,
    scrollWidth: 1440,
    clientWidth: 1440,
    header: SHARED_HEADER,
    footer: phase === 'before' ? BEFORE_FOOTER : AFTER_FOOTER,
    labels: emptyLabels(),
    aboutFeatures:
      phase === 'before'
        ? 'Phaser 游戏的 update 循环 2D 可用 Phaser 3D 预留给 Three.js'
        : '自研 Canvas 2D 运行时 2D 使用自研 Canvas 2D 运行时或原生 DOM 3D 预留给 Three.js',
    aboutPage:
      phase === 'before'
        ? 'Phaser 游戏的 update 循环 2D 可用 Phaser'
        : '自研 Canvas 2D 运行时 2D 使用自研 Canvas 2D 运行时或原生 DOM',
  };
}

const CHECK_VIEWPORT = { name: '1440x1000', width: 1440, height: 1000 };

function validateState(
  state: ReturnType<typeof hubState> | ReturnType<typeof aboutState>,
  options: {
    phase?: Phase;
    routeName?: 'hub' | 'about';
    routeHash?: string;
    viewport?: { name: string; width: number; height: number };
    errors?: string[];
  } = {},
): void {
  const routeName = options.routeName ?? 'hub';
  assertCaptureState({
    state,
    phase: options.phase ?? 'after',
    routeName,
    routeHash: options.routeHash ?? (routeName === 'hub' ? '#/' : '#/about'),
    viewport: options.viewport ?? CHECK_VIEWPORT,
    ...(options.errors === undefined ? {} : { errors: options.errors }),
  });
}

describe('evidence/plan-1207-t2 file set', () => {
  it('keeps exactly the eight PNGs, README, report, capture script, check module and declarations', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EVIDENCE_FILES);
  });

  it('commits the eight viewport PNGs at their recorded sizes and sha256', () => {
    const report = readReport();
    expect(report.captures).toHaveLength(SHOTS.length);

    for (const shot of SHOTS) {
      const path = join(EVIDENCE_DIR, shot.file);
      expect(pngSize(path), `${shot.file} 的尺寸`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(sha256(path), `${shot.file} 的 sha256`).toBe(shot.sha256);

      const capture = captureFor(report, shot.file);
      expect(capture.phase).toBe(shot.phase);
      expect(capture.scene).toBe(shot.scene);
      expect(capture.viewport).toBe(shot.viewport);
      expect(capture.width).toBe(shot.width);
      expect(capture.height).toBe(shot.height);
      expect(capture.sha256).toBe(shot.sha256);
    }
  });
});

describe('evidence/plan-1207-t2 provenance', () => {
  it('pins the Before baseline and After change commit with their product trees', () => {
    const report = readReport();

    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.issue).toBe(1207);
    expect(report.subtask).toBe('t2');
    expect(report.title).toBe(
      '2D engine identity, lobby label, footer, about page and eyebrows switch to Canvas 2D',
    );
    expect(report.beforeCommit).toEqual({
      commit: BEFORE_COMMIT,
      sha256: BEFORE_TREE_SHA256,
      fileCount: TREE_FILE_COUNT,
    });
    expect(report.afterCommit).toEqual({
      commit: AFTER_COMMIT,
      sha256: AFTER_TREE_SHA256,
      fileCount: TREE_FILE_COUNT,
      patch: AFTER_PATCH,
    });
    expect(report.beforeCommit.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(report.afterCommit.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(report.afterCommit.commit).toBe(BEFORE_COMMIT);
    expect(report.afterCommit.patch).toBe(AFTER_PATCH);
  });

  it('pins the exported Canvas 2D and DOM game ids', () => {
    expect(MODULE_CANVAS2D_GAME_IDS).toEqual(SVG_GAME_IDS);
    expect(MODULE_DOM_GAME_IDS).toEqual(DOM_GAME_IDS);
  });

  it('records the shared scenario and the fixed capture container', () => {
    const report = readReport();

    expect(report.scenario.theme).toBe(THEME);
    expect(report.scenario.reducedMotion).toBe(REDUCED_MOTION);
    expect(report.scenario.locale).toBe(LOCALE);
    expect(report.scenario.timezone).toBe(TIMEZONE);
    expect(report.scenario.fixedClock).toBe(FIXED_CLOCK);
    expect(report.scenario.deviceScaleFactor).toBe(1);
    expect(report.scenario.viewports).toEqual(VIEWPORTS);
    expect(report.scenario.routes).toEqual([
      '#/ (lobby game-card labels, header, footer)',
      '#/about (about copy, header, footer)',
    ]);
    expect(report.scenario.screenshot).toContain('fullPage');
    expect(report.scenario.screenshot).toContain('scrollY 0');

    expect(report.environment).toEqual({
      source: 'container',
      target: 'desktop',
      dpr: '1',
      platform: 'linux/amd64',
      imageTag: IMAGE_TAG,
      imageDigest: IMAGE_DIGEST,
    });
  });

  it('keeps the pinned commits, digests and capture context literal in the script', () => {
    const script = readFileSync(SCRIPT_PATH, 'utf8');
    for (const literal of [
      `const SCRIPT_NAME = '${SCRIPT_NAME}';`,
      `const BEFORE_COMMIT = '${BEFORE_COMMIT}';`,
      `const AFTER_COMMIT = '${AFTER_COMMIT}';`,
      `const AFTER_PATCH = \`\${EVIDENCE_DIR}/after-product.patch\`;`,
      "from './capture-checks.mjs'",
      'assertCaptureState({',
      'prepareInstructions(phase)',
      BEFORE_TREE_SHA256,
      AFTER_TREE_SHA256,
      `const TREE_FILE_COUNT = ${TREE_FILE_COUNT};`,
      `const DEFAULT_PREVIEW_PORT = ${PREVIEW_PORT};`,
      `const FIXED_CLOCK = '${FIXED_CLOCK}';`,
      "const SCHEME = 'dark';",
      "const LOCALE = 'zh-CN';",
      "const TIMEZONE = 'UTC';",
      "reducedMotion: 'reduce'",
      'deviceScaleFactor: 1',
      'fullPage: true',
      'computeProductTreeDigest',
      CAPTURE_COMMAND,
    ]) {
      expect(script, `capture.mjs 缺少字面量 ${literal}`).toContain(literal);
    }
    for (const viewport of VIEWPORTS) {
      expect(script).toContain(
        `{ name: '${viewport.name}', width: ${viewport.width}, height: ${viewport.height} }`,
      );
    }
    expect(script).not.toMatch(/git\s+rev-parse\s+HEAD/);
  });

  it('wires the extracted fail-closed state check and patch hint into the capture flow', () => {
    const script = readFileSync(SCRIPT_PATH, 'utf8');
    const topLevelFunction = (marker: string): string => {
      const start = script.indexOf(marker);
      expect(start, `capture.mjs 缺少 ${marker}`).toBeGreaterThanOrEqual(0);
      const end = script.indexOf('\n}', start);
      expect(end, `${marker} 缺少顶层结束括号`).toBeGreaterThan(start);
      return script.slice(start, end + 2);
    };

    const instructionsBody = topLevelFunction('function prepareInstructions(phase)');
    expect(instructionsBody).toContain('git apply --directory=${root} ${AFTER_PATCH}');
    expect(instructionsBody).not.toContain('git fetch');
    expect(script).not.toContain('git fetch origin pull/1240/head');

    const prepareBody = topLevelFunction('function prepareRoot(');
    expect(prepareBody.match(/prepareInstructions\(phase\)/g)).toHaveLength(2);

    const sceneBody = topLevelFunction('async function captureScene(');
    expect(sceneBody).toContain('assertCaptureState({');
    expect(sceneBody).toContain('routeName: route.name,');
    expect(sceneBody).toContain('routeHash: route.hash,');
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

describe('evidence/plan-1207-t2 capture report results', () => {
  const report = readReport();

  it('pairs the same lobby and about scenes at both viewports for Before and After', () => {
    const files = report.captures.map((capture) => capture.file).sort();
    expect(files).toEqual(
      SHOTS.map((shot) => `${EVIDENCE_RELATIVE}/${shot.file}`).sort(),
    );
    for (const capture of report.captures) {
      expect(capture.target).toBe('desktop');
      expect(capture.scrollY).toBe(0);
      expect(capture.scrollWidth).toBe(capture.width);
      expect(capture.clientWidth).toBe(capture.width);
      expect(Object.keys(capture.labels).sort()).toEqual(GAME_IDS);
      if (capture.scene === 'about') {
        expect(Object.values(capture.labels)).toEqual(GAME_IDS.map(() => ''));
      }
      expect(capture.header).toBe(SHARED_HEADER);
      expect(capture.hash).toBe(capture.scene === 'hub' ? '#/' : '#/about');
      expect(capture.title).toBe(capture.scene === 'hub' ? HUB_TITLE : ABOUT_TITLE);
    }
    expect(report.captures).toHaveLength(8);
  });

  it('records the Phaser 4 Before labels, footer and about copy', () => {
    for (const shot of SHOTS.filter((entry) => entry.phase === 'before')) {
      const capture = captureFor(report, shot.file);
      expect(capture.footer).toBe(BEFORE_FOOTER);
      if (capture.scene === 'hub') {
        for (const id of SVG_GAME_IDS) {
          expect(capture.labels[id]).toBe('Phaser 4');
        }
        for (const id of DOM_GAME_IDS) {
          expect(capture.labels[id]).toBe('DOM / Canvas');
        }
        expect(capture.aboutFeatures).toBeNull();
      } else {
        expect(capture.aboutFeatures).not.toBeNull();
        expect(capture.aboutFeatures).toContain('Phaser 游戏的 update 循环');
        expect(capture.aboutFeatures).toContain('2D 可用 Phaser');
        expect(capture.aboutFeatures).not.toContain('自研 Canvas 2D 运行时');
        expect(capture.aboutFeatures).toContain('3D 预留给 Three.js');
      }
    }
  });

  it('records the Canvas 2D After labels, footer and about copy', () => {
    for (const shot of SHOTS.filter((entry) => entry.phase === 'after')) {
      const capture = captureFor(report, shot.file);
      expect(capture.footer).toBe(AFTER_FOOTER);
      expect(capture.footer).not.toMatch(/Phaser/i);
      if (capture.scene === 'hub') {
        for (const id of SVG_GAME_IDS) {
          expect(capture.labels[id]).toBe('Canvas 2D');
        }
        for (const id of DOM_GAME_IDS) {
          expect(capture.labels[id]).toBe('DOM / Canvas');
        }
        expect(capture.aboutFeatures).toBeNull();
      } else {
        expect(capture.aboutFeatures).not.toBeNull();
        expect(capture.aboutFeatures).toContain('自研 Canvas 2D 运行时');
        expect(capture.aboutFeatures).toContain(
          '2D 使用自研 Canvas 2D 运行时或原生 DOM',
        );
        expect(capture.aboutFeatures).toContain('3D 预留给 Three.js');
        expect(capture.aboutFeatures).not.toMatch(/Phaser/i);
      }
    }
  });
});

describe('evidence/plan-1207-t2 capture fail-closed checks', () => {
  it('accepts matching Before and After hub/about states', () => {
    expect(() => validateState(hubState('before'), { phase: 'before' })).not.toThrow();
    expect(() => validateState(hubState('after'), { phase: 'after' })).not.toThrow();
    expect(() =>
      validateState(aboutState('before'), { phase: 'before', routeName: 'about' }),
    ).not.toThrow();
    expect(() =>
      validateState(aboutState('after'), { phase: 'after', routeName: 'about' }),
    ).not.toThrow();
  });

  it('rejects wrong engine labels on the hub', () => {
    const wrongCanvas2d = hubState('after');
    wrongCanvas2d.labels['2048'] = 'Phaser 4';
    expect(() => validateState(wrongCanvas2d)).toThrow(/2048 card label/);

    const wrongBefore = hubState('before');
    wrongBefore.labels['2048'] = 'Canvas 2D';
    expect(() => validateState(wrongBefore, { phase: 'before' })).toThrow(
      /2048 card label/,
    );

    const wrongDom = hubState('before');
    wrongDom.labels.minesweeper = 'Canvas 2D';
    expect(() => validateState(wrongDom, { phase: 'before' })).toThrow(
      /minesweeper card label/,
    );
  });

  it('rejects wrong footer, header and about copy', () => {
    const wrongFooter = hubState('after');
    wrongFooter.footer = BEFORE_FOOTER;
    expect(() => validateState(wrongFooter)).toThrow(
      /footer is not the Canvas 2D footer/,
    );

    const phaserFooter = hubState('after');
    phaserFooter.footer = `${AFTER_FOOTER} Phaser`;
    expect(() => validateState(phaserFooter)).toThrow(
      /footer is not the Canvas 2D footer/,
    );

    const plainAfterFooter = hubState('after');
    plainAfterFooter.footer = 'Vite 8 · TypeScript 7';
    expect(() => validateState(plainAfterFooter)).toThrow(
      /footer is not the Canvas 2D footer/,
    );

    const wrongBeforeFooter = hubState('before');
    wrongBeforeFooter.footer = AFTER_FOOTER;
    expect(() => validateState(wrongBeforeFooter, { phase: 'before' })).toThrow(
      /footer does not carry the Phaser label/,
    );

    const phaserHeader = hubState('after');
    phaserHeader.header = 'Phaser 4';
    expect(() => validateState(phaserHeader)).toThrow(/header still mentions Phaser/);

    const wrongAbout = aboutState('after');
    wrongAbout.aboutPage = 'old copy';
    expect(() =>
      validateState(wrongAbout, { routeName: 'about' }),
    ).toThrow(/about page is not the Canvas 2D copy/);

    const wrongFeatures = aboutState('before');
    wrongFeatures.aboutFeatures = 'Canvas 2D';
    expect(() =>
      validateState(wrongFeatures, { phase: 'before', routeName: 'about' }),
    ).toThrow(/about features do not carry the Phaser copy/);

    const missingLoopPhrase = aboutState('before');
    missingLoopPhrase.aboutFeatures = '2D 可用 Phaser';
    expect(() =>
      validateState(missingLoopPhrase, { phase: 'before', routeName: 'about' }),
    ).toThrow(/about features do not carry the Phaser copy/);

    const missingPhaserPhrase = aboutState('before');
    missingPhaserPhrase.aboutFeatures = 'Phaser 游戏的 update 循环';
    expect(() =>
      validateState(missingPhaserPhrase, { phase: 'before', routeName: 'about' }),
    ).toThrow(/about features do not carry the Phaser copy/);

    const phaserAbout = aboutState('after');
    phaserAbout.aboutPage = '自研 Canvas 2D 运行时 Phaser';
    expect(() =>
      validateState(phaserAbout, { routeName: 'about' }),
    ).toThrow(/about page is not the Canvas 2D copy/);

    const missingRuntimeCopy = aboutState('after');
    missingRuntimeCopy.aboutPage = '2D 使用原生 DOM';
    expect(() =>
      validateState(missingRuntimeCopy, { routeName: 'about' }),
    ).toThrow(/about page is not the Canvas 2D copy/);
  });

  it('rejects overflow, wrong viewport, scroll offset, hash, title and page errors', () => {
    const overflow = hubState('after');
    overflow.scrollWidth = 1442;
    expect(() => validateState(overflow)).toThrow(/horizontal scroll 1442 > 1440/);

    const narrow = { ...hubState('after'), viewport: { width: 320, height: 640 } };
    expect(() => validateState(narrow)).toThrow(/viewport is 320x640/);

    const scrolled = { ...hubState('after'), scrollY: 12 };
    expect(() => validateState(scrolled)).toThrow(/scrollY=12/);

    const wrongHash = { ...hubState('after'), hash: '#/about' };
    expect(() => validateState(wrongHash)).toThrow(/hash is "#\/about"/);

    const wrongTitle = { ...hubState('after'), title: 'other' };
    expect(() => validateState(wrongTitle)).toThrow(/document title/);

    expect(() =>
      validateState(hubState('after'), { errors: ['console: boom'] }),
    ).toThrow(/page errors console: boom/);
  });

  it('rejects unknown phases and routes', () => {
    expect(() =>
      assertCaptureState({
        state: hubState('after'),
        phase: 'bogus' as unknown as Phase,
        routeName: 'hub',
        routeHash: '#/',
        viewport: CHECK_VIEWPORT,
      }),
    ).toThrow(/unknown phase "bogus"/);

    expect(() =>
      assertCaptureState({
        state: hubState('after'),
        phase: 'after',
        routeName: 'bogus' as unknown as 'hub',
        routeHash: '#/',
        viewport: CHECK_VIEWPORT,
      }),
    ).toThrow(/unknown route "bogus"/);
  });
});

describe('evidence/plan-1207-t2 README cross-check', () => {
  const readme = readFileSync(README_PATH, 'utf8');
  const report = readReport();

  it('records the Before baseline and After change commit, digests and context', () => {
    for (const value of [
      'Before',
      'After',
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      HISTORICAL_AFTER_COMMIT.slice(0, 8),
      HISTORICAL_AFTER_COMMIT,
      AFTER_PATCH,
      AFTER_PATCH_SHA256,
      BEFORE_TREE_SHA256,
      AFTER_TREE_SHA256,
      String(TREE_FILE_COUNT),
      FIXED_CLOCK,
      THEME,
      REDUCED_MOTION,
      LOCALE,
      TIMEZONE,
      IMAGE_TAG,
      'linux/amd64',
      '1440x1000',
      '320x640',
      '#/',
      '#/about',
      'Phaser 4',
      'Canvas 2D',
    ]) {
      expect(readme, `README 缺少 ${value}`).toContain(value);
    }

    const lines = readme.split('\n');
    const beforeRow = lines.find(
      (line) =>
        line.startsWith('| Before (') && line.includes(`\`${BEFORE_COMMIT}\``),
    );
    expect(beforeRow, 'README 缺少 Before 基线行').toBeDefined();
    expect(beforeRow).toContain(`\`${BEFORE_TREE_SHA256}\``);
    expect(beforeRow).toContain(`| ${TREE_FILE_COUNT} |`);

    const afterRow = lines.find(
      (line) =>
        line.startsWith('| After (') && line.includes(`\`${AFTER_COMMIT}\``),
    );
    expect(afterRow, 'README 缺少 After 变更提交行').toBeDefined();
    expect(afterRow).toContain('after-product.patch');
    expect(afterRow).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(afterRow).toContain(`\`${AFTER_TREE_SHA256}\``);
    expect(afterRow).toContain(`| ${TREE_FILE_COUNT} |`);
  });

  it('matches the README capture table to the committed PNGs and report', () => {
    const rows = parseReadmeRows(readme);
    expect(rows.size).toBe(SHOTS.length);
    for (const shot of SHOTS) {
      const row = rows.get(shot.file);
      expect(row, `README 缺少 ${shot.file} 的行`).toBeDefined();
      expect(row?.phase).toBe(shot.phase);
      expect(row?.scene).toBe(shot.scene);
      expect(row?.viewport).toBe(shot.viewport);
      expect(row?.sha256).toBe(shot.sha256);

      const capture = captureFor(report, shot.file);
      expect(row?.sha256).toBe(capture.sha256);
      expect({ width: capture.width, height: capture.height }).toEqual({
        width: shot.width,
        height: shot.height,
      });
    }
  });

  it('documents the pinned host preparation and container recapture command', () => {
    const repro = reproSection(readme);
    const commandIndex = repro.indexOf(CAPTURE_COMMAND);
    expect(commandIndex, 'README 必须记录固定容器复采命令').toBeGreaterThanOrEqual(
      0,
    );
    for (const prerequisite of [
      'mkdir -p .plan/plan-1207-t2-before .plan/plan-1207-t2-after',
      `git archive ${BEFORE_COMMIT}`,
      `git archive ${AFTER_COMMIT}`,
      `git apply --directory=.plan/plan-1207-t2-after ${AFTER_PATCH}`,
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
    expect(repro).not.toContain('git fetch');
    expect(repro).not.toContain('pull/1240');
    expect(repro).not.toMatch(/git\s+rev-parse\s+HEAD/);
    expect(repro).not.toMatch(/screenshots[:-]plan-/);
    expect(repro).not.toContain('package.json');
  });
});

describe('evidence/plan-1207-t2 main-reachable pins', () => {
  const readme = readFileSync(README_PATH, 'utf8');
  const script = readFileSync(SCRIPT_PATH, 'utf8');

  function gitSucceeds(args: readonly string[]): boolean {
    return (
      spawnSync('git', [...args], {
        cwd: ROOT,
        stdio: 'ignore',
        timeout: 60_000,
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      }).status === 0
    );
  }

  function archiveIsLocal(commit: string): boolean {
    if (!gitSucceeds(['cat-file', '-e', `${commit}^{commit}`])) {
      return false;
    }
    return (
      spawnSync('git', ['archive', '--format=tar', commit], {
        cwd: ROOT,
        stdio: 'ignore',
        timeout: 60_000,
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      }).status === 0
    );
  }

  const archiveParityAvailable =
    process.platform !== 'win32' &&
    [BEFORE_COMMIT, AFTER_COMMIT].every(
      (commit) =>
        checkEvidenceReproPin(commit, { root: ROOT }).status === 'reachable' &&
        archiveIsLocal(commit),
    );

  it('keeps every README reproduction pin reachable from origin/main', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit)).toEqual([BEFORE_COMMIT]);
    const summary = assertEvidenceReproPinsReachable(
      [
        ...pins,
        { commit: BEFORE_COMMIT, short: BEFORE_SHORT },
        { commit: AFTER_COMMIT, short: AFTER_COMMIT.slice(0, 8) },
      ],
      { root: ROOT },
    );
    expect(summary.checked.length + summary.skipped.length).toBeGreaterThanOrEqual(
      1,
    );
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
    expect(script).not.toContain(`AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}'`);
    expect(readme).toContain(AFTER_PATCH);
    expect(readme).toContain(AFTER_PATCH_SHA256);
    const patch = readFileSync(join(EVIDENCE_DIR, 'after-product.patch'));
    expect(createHash('sha256').update(patch).digest('hex')).toBe(
      AFTER_PATCH_SHA256,
    );
  });

  it.skipIf(!archiveParityAvailable)(
    'rebuilds both pinned product trees from origin/main and the patch',
    () => {
      for (const [lane, commit, patch, expectedSha] of [
        ['before', BEFORE_COMMIT, null, BEFORE_TREE_SHA256],
        ['after', AFTER_COMMIT, AFTER_PATCH, AFTER_TREE_SHA256],
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1207-t2-${lane}-`));
        try {
          const extracted = spawnSync(
            'sh',
            ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
            {
              cwd: ROOT,
              encoding: 'utf8',
              timeout: 120_000,
              env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
            },
          );
          expect(
            extracted.status,
            `${lane} git archive ${commit} failed: ${extracted.stderr ?? ''}`,
          ).toBe(0);
          if (patch !== null) {
            const applied = spawnSync('git', ['apply', join(ROOT, patch)], {
              cwd: root,
              encoding: 'utf8',
              timeout: 120_000,
              env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
            });
            expect(
              applied.status,
              `${lane} git apply ${patch} failed: ${applied.stderr ?? ''}`,
            ).toBe(0);
          }
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, `${lane} product tree`).toBe(expectedSha);
          expect(Object.keys(tree.files), `${lane} product file count`).toHaveLength(
            TREE_FILE_COUNT,
          );
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    120_000,
  );
});
