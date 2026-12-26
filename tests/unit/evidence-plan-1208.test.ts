import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  BEFORE_BASELINE_COMMIT,
  BEFORE_BASELINE_SHORT,
  EVIDENCE_MATRIX,
  FIXED_ENVIRONMENT,
  PHASES,
  PLAN_1208_CAPTURE_REPORT,
  PLAN_1208_CAPTURE_SCRIPT,
  PLAN_1208_EVIDENCE_DIR,
  PLAN_1208_ISSUE,
  SCENARIO_CONTRACT,
  SCENARIO_ROUTES,
  SCENARIO_VIEWPORTS,
  SCENARIOS,
  VIEWPORTS,
  assertEvidenceSha256Manifest,
  captureSha256Manifest,
  parseCaptureReport,
} from '../../scripts/lib/plan-1208-evidence.mjs';
import type { Plan1208CaptureReport } from '../../scripts/lib/plan-1208-evidence.mjs';
import { parsePreviewPortPair } from '../../scripts/lib/preview-port.mjs';

/**
 * Structure and provenance guard for the Issue #1208 closure evidence.
 *
 * `evidence/plan-1208/README.md` indexes the twenty container-captured PNGs,
 * the fixed Before baseline and the closing branch's final product tree;
 * `capture-report.json` records every matrix capture with its sha256 and
 * dimensions. This suite never starts a browser, the container or a Vite
 * preview: it re-reads the committed bytes and text, spawns the capture
 * script in its `--print-capture-targets` declaration mode (which exits before
 * any tree preparation or build) and runs its preview-port guard in a
 * temporary sandbox copy of the repository layout, where the missing
 * `.plan/plan-1208-*` trees stop the run before any build can start. It never
 * touches a developer's prepared trees or committed evidence. It fails when a
 * PNG, sha256, dimension, pinned commit, product-tree digest, report contract
 * field, README row, docs source index link or capture script declaration
 * drifts away.
 *
 * The preview-port guard rejects `PREVIEW_PORT=65535`, whose paired `afterPort`
 * would overflow to 65536, before preparing a tree, linking dependencies,
 * creating the evidence directory, building or starting a preview, while
 * `65534` passes and resolves to the 65534/65535 pair.
 */

// The guard spawns the capture script's declaration mode; bound the child and
// the case so a stuck guard names the failure instead of hanging.
vi.setConfig({ testTimeout: 90_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = PLAN_1208_EVIDENCE_DIR;
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(ROOT, PLAN_1208_CAPTURE_REPORT);
const SCRIPT_PATH = join(ROOT, PLAN_1208_CAPTURE_SCRIPT);
const DOCS_SCREENSHOTS_README_PATH = join(
  ROOT,
  'docs',
  'screenshots',
  'README.md',
);

const SCRIPT_NAME = PLAN_1208_CAPTURE_SCRIPT;
const AFTER_COMMIT = 'e40920fc0c9f4861fe4c9479eca0218ce712679c';
const AFTER_SHORT = 'e40920fc';
const BEFORE_TREE_SHA256 =
  'c1d6adbd2dfeb02445b3aa0d41150f70fedae92ab2e0a62f5b72717c369db29e';
const AFTER_TREE_SHA256 =
  '5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f';
const BEFORE_FILE_COUNT = 151;
const AFTER_FILE_COUNT = 151;
const PREVIEW_PORT = 4496;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const PNG_SIGNATURE = '89504e470d0a1a0a';
const PORT_GUARD_TIMEOUT_MS = 30_000;

/** Expected sha256 for every PNG in the contract matrix, keyed by basename. */
const EXPECTED_SHA256: Readonly<Record<string, string>> = Object.freeze({
  'before-2048-ready-1440x1000.png':
    'da2bea1bb952df538ade8a809ad83ff7c275076489d57966e2d3b4e610095a9c',
  'before-2048-ready-320x640.png':
    'ce463234a577da87b4f23cb81db659a6e377fbc6c4a0fede9c56bc68a3d06faf',
  'before-snake-ready-1440x1000.png':
    'cb8949ed69d18d295008e482803196619cd02441475d58d0775d90838ef0fe18',
  'before-snake-ready-320x640.png':
    '0fc6bc25424698047e350ea4c745a282a8958091413e0ee623071c07f14711d9',
  'before-breakout-ready-1440x1000.png':
    '0ab4187a973362aa821188a4472ec8df144efb67bfca0219de64f505cdf4c66d',
  'before-breakout-ready-320x640.png':
    '91ccd1b5c46fc2497d5edfc8317133c407f0ffd99f4a04639334cd1eedcc5d6b',
  'before-tetris-ready-1440x1000.png':
    'b136db58f8fda060880758c337678e7f5ab31651c75aed9a8fe12f103b5c7813',
  'before-tetris-ready-320x640.png':
    'd97f956789f283891fe30e22b5120b79532afaaeb04a19c11eedfabc0a70c2bb',
  'before-blank-ready-1440x1000.png':
    '0611f77e3cf1e701673b363a840d9d23c218751394e46ee72f93961bc6c3ba5e',
  'before-blank-ready-320x640.png':
    '5fb3c4adb2a17d33f3f2ae8b58bf4d4ba759a8993ccc71ec1863e99b60a4fbd4',
  'after-2048-ready-1440x1000.png':
    'd60e05a026352dd1caa09781519e8ad453988cadbb8e3669b33fb15ff581f5c2',
  'after-2048-ready-320x640.png':
    '6268e5d07591089a98aa71a07855ca50951acb469331077fb7c5b0d8c83786b7',
  'after-snake-ready-1440x1000.png':
    '24b8b617b0717693f4230f960c37378cd049306f9afe57ff44a5dbd3294f1773',
  'after-snake-ready-320x640.png':
    'e5b340d8d267388fd36445bcfc89c3bb4a8f1b2dd0a0efe87ab5f8be648621cb',
  'after-breakout-ready-1440x1000.png':
    'f8387b1374f0711526d3816f252f210f1f2bb42f9e1f33e400130a92dd6874a5',
  'after-breakout-ready-320x640.png':
    '84289ec11414f7122df23c0dd43de4321a37f1b93f3cf004808f1f261f79fdcf',
  'after-tetris-ready-1440x1000.png':
    'aa9a402b688867389d84878d25cf94a1e916e098113e83eefbde08a3167f428e',
  'after-tetris-ready-320x640.png':
    '31b3de0e1b47492686fc0a93c6e74451c20b2cc18e08073d8a40445e54a8f3cf',
  'after-blank-ready-1440x1000.png':
    'f0e83d475e4770c8f7487d6fac46b70f2ab6bd9d0a91ca6351db07f5f9790261',
  'after-blank-ready-320x640.png':
    '30445cb2f1822f9f401106717c22ffc6dac09a1b70111a12b8463be31f4cd2d0',
});

const EVIDENCE_FILES = [
  ...EVIDENCE_MATRIX.map((entry) => entry.file.slice(`${EVIDENCE_RELATIVE}/`.length)),
  'README.md',
  'capture-report.json',
  'capture.mjs',
].sort();

interface ReadmeRow {
  readonly phase: string;
  readonly scene: string;
  readonly viewport: string;
  readonly file: string;
  readonly link: string;
  readonly sha256: string;
}

function readReport(): Plan1208CaptureReport {
  return parseCaptureReport(
    JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as unknown,
    {
      source: PLAN_1208_CAPTURE_REPORT,
      expectedAfterCommit: AFTER_COMMIT,
    },
  );
}

function basename(file: string): string {
  return file.slice(`${EVIDENCE_RELATIVE}/`.length);
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function scenarioHashes(report: Plan1208CaptureReport): Record<string, string> {
  const hashes = report.scenario.hashes;
  if (hashes === null || typeof hashes !== 'object' || Array.isArray(hashes)) {
    throw new Error('capture-report.json scenario.hashes must be an object');
  }
  const result: Record<string, string> = {};
  for (const scene of SCENARIOS) {
    const value = (hashes as Record<string, unknown>)[scene];
    if (typeof value !== 'string') {
      throw new Error(`scenario.hashes.${scene} must be a string`);
    }
    result[scene] = value;
  }
  return result;
}

/** Read the PNG signature and IHDR size of a committed capture. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  expect(bytes.subarray(0, 8).toString('hex'), `PNG ${path} 的签名`).toBe(
    PNG_SIGNATURE,
  );
  expect(bytes.readUInt32BE(8), `PNG ${path} 的 IHDR 长度`).toBe(13);
  expect(bytes.toString('ascii', 12, 16), `PNG ${path} 的 IHDR`).toBe('IHDR');
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Parse the README `| 阶段 | 场景 | 视口 | 文件 | ... | sha256 |` table. */
function parseReadmeRows(text: string): Map<string, ReadmeRow> {
  const rows = new Map<string, ReadmeRow>();
  for (const line of text.split('\n')) {
    if (!line.startsWith('|')) {
      continue;
    }
    const cells = line.split('|').map((cell) => cell.trim());
    const phaseMatch = /^(Before|After)$/.exec(cells[1] ?? '');
    const sceneMatch = /^([a-z0-9]+)$/.exec(cells[2] ?? '');
    const viewportMatch = /^(\d+x\d+)$/.exec(cells[3] ?? '');
    const linkMatch = /^\[`([^`]+\.png)`\]\(([^)]+)\)$/.exec(cells[4] ?? '');
    const shaMatch = /^`([0-9a-f]{64})`$/.exec(cells[7] ?? '');
    if (
      phaseMatch?.[1] === undefined ||
      sceneMatch?.[1] === undefined ||
      viewportMatch?.[1] === undefined ||
      linkMatch?.[1] === undefined ||
      linkMatch[2] === undefined ||
      shaMatch?.[1] === undefined
    ) {
      continue;
    }
    if (linkMatch[1] !== linkMatch[2]) {
      throw new Error(
        `README 的文件链接文本与目标不一致：${linkMatch[1]} -> ${linkMatch[2]}`,
      );
    }
    if (rows.has(linkMatch[1])) {
      throw new Error(`README 重复列出 ${linkMatch[1]}`);
    }
    rows.set(linkMatch[1], {
      phase: phaseMatch[1] === 'Before' ? 'before' : 'after',
      scene: sceneMatch[1],
      viewport: viewportMatch[1],
      file: linkMatch[1],
      link: linkMatch[2],
      sha256: shaMatch[1],
    });
  }
  return rows;
}

describe('evidence/plan-1208 file set', () => {
  it('keeps exactly the twenty contract PNGs, README, report and capture script', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual(EVIDENCE_FILES);
  });

  it('commits all twenty viewport PNGs at their contract dimensions and pinned sha256', () => {
    const report = readReport();
    expect(report.captures).toHaveLength(EVIDENCE_MATRIX.length);
    expect(Object.keys(EXPECTED_SHA256).sort()).toEqual(
      EVIDENCE_MATRIX.map((entry) => basename(entry.file)).sort(),
    );

    const actualHashes: Record<string, string> = {};
    for (const entry of EVIDENCE_MATRIX) {
      const name = basename(entry.file);
      const path = join(ROOT, entry.file);
      expect(existsSync(path), `${entry.file} 必须存在`).toBe(true);
      expect(pngSize(path), `${entry.file} 的尺寸`).toEqual({
        width: entry.width,
        height: entry.height,
      });
      const actual = sha256(path);
      expect(actual, `${entry.file} 的 sha256`).toBe(EXPECTED_SHA256[name]);
      actualHashes[entry.file] = actual;

      const capture = report.captures.find((item) => item.file === entry.file);
      expect(capture, `capture-report.json 缺少 ${entry.file}`).toBeDefined();
      expect(capture?.phase).toBe(entry.phase);
      expect(capture?.scene).toBe(entry.scene);
      expect(capture?.viewport).toBe(entry.viewport);
      expect(capture?.target).toBe(entry.target);
      expect(capture?.width).toBe(entry.width);
      expect(capture?.height).toBe(entry.height);
      expect(capture?.sha256).toBe(actual);
      expect(capture?.state).toBe('READY');
      expect(capture?.route).toBe(SCENARIO_ROUTES[entry.scene]);
      expect(capture?.hash).toBe(scenarioHashes(report)[entry.scene]);
      expect(capture?.scrollY).toBe(0);
    }
    expect(
      assertEvidenceSha256Manifest(report, actualHashes, {
        source: PLAN_1208_CAPTURE_REPORT,
        expectedAfterCommit: AFTER_COMMIT,
      }),
    ).toEqual(
      EVIDENCE_MATRIX.map((entry) => ({
        phase: entry.phase,
        scene: entry.scene,
        viewport: entry.viewport,
        file: entry.file,
        sha256: EXPECTED_SHA256[basename(entry.file)],
      })),
    );
  });
});

describe('evidence/plan-1208 capture report contract', () => {
  it('parses through the shared contract and pins both product trees', () => {
    const report = readReport();
    expect(report.issue).toBe(PLAN_1208_ISSUE);
    expect(report.script).toBe(SCRIPT_NAME);
    expect(report.subtask).toBe('t0');
    expect(report.title).toContain('Canvas 2D');
    expect(report.beforeCommit).toEqual({
      commit: BEFORE_BASELINE_COMMIT,
      sha256: BEFORE_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    });
    expect(report.afterCommit).toEqual({
      commit: AFTER_COMMIT,
      sha256: AFTER_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    expect(report.beforeCommit.commit).toBe(BEFORE_BASELINE_COMMIT);
    expect(report.afterCommit.commit).not.toBe(report.beforeCommit.commit);
    expect(report.afterCommit.sha256).not.toBe(report.beforeCommit.sha256);
  });

  it('records the fixed READY scenario, viewports and container environment', () => {
    const report = readReport();
    expect(report.scenario.state).toBe(SCENARIO_CONTRACT.state);
    expect(report.scenario.theme).toBe(SCENARIO_CONTRACT.theme);
    expect(report.scenario.reducedMotion).toBe(
      SCENARIO_CONTRACT.reducedMotion,
    );
    expect(report.scenario.locale).toBe(SCENARIO_CONTRACT.locale);
    expect(report.scenario.timezone).toBe(SCENARIO_CONTRACT.timezone);
    expect(report.scenario.deviceScaleFactor).toBe(1);
    expect(report.scenario.viewports).toEqual(SCENARIO_VIEWPORTS);
    expect(report.scenario.routes).toEqual(SCENARIO_ROUTES);
    expect(report.scenario.engine).toBe('chromium');
    expect(report.scenario.screenshot).toBe('viewport, scrollY 0, DPR 1');
    expect(report.environment).toEqual(FIXED_ENVIRONMENT);
    expect(report.beforeCommit.fileCount).toBe(BEFORE_FILE_COUNT);

    const manifest = captureSha256Manifest(report, {
      source: PLAN_1208_CAPTURE_REPORT,
      expectedAfterCommit: AFTER_COMMIT,
    });
    expect(manifest.map((entry) => entry.file)).toEqual(
      EVIDENCE_MATRIX.map((entry) => entry.file),
    );
    expect(PHASES).toEqual(['before', 'after']);
    expect(SCENARIOS).toEqual(['2048', 'snake', 'breakout', 'tetris', 'blank']);
    expect(VIEWPORTS.map((viewport) => viewport.name)).toEqual([
      '1440x1000',
      '320x640',
    ]);
  });

  it('keeps every capture phase, scene and eyebrow pair distinct between Before and After', () => {
    const report = readReport();
    const captures = new Map(
      report.captures.map((capture) => [
        `${capture.phase}:${capture.scene}:${capture.viewport}`,
        capture,
      ]),
    );
    for (const scene of SCENARIOS) {
      for (const viewport of VIEWPORTS) {
        const before = captures.get(`before:${scene}:${viewport.name}`);
        const after = captures.get(`after:${scene}:${viewport.name}`);
        expect(before, `缺少 Before ${scene} ${viewport.name}`).toBeDefined();
        expect(after, `缺少 After ${scene} ${viewport.name}`).toBeDefined();
        expect(before?.sha256).not.toBe(after?.sha256);
        expect(before?.overlayKicker).toBe(after?.overlayKicker);
        if (scene === 'blank') {
          expect(before?.eyebrow).toBe('2D · 框架演示');
          expect(after?.eyebrow).toBe('2D · 框架演示');
        } else {
          expect(before?.eyebrow).toContain('Phaser 4');
          expect(after?.eyebrow).toContain('Canvas 2D');
          expect(after?.eyebrow).not.toContain('Phaser');
        }
      }
    }
  });
});

describe('evidence/plan-1208 README source index', () => {
  const readme = readFileSync(README_PATH, 'utf8');

  it('pins the commits, product-tree digests, scenario and reproduction commands', () => {
    for (const literal of [
      BEFORE_BASELINE_COMMIT,
      BEFORE_BASELINE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      BEFORE_TREE_SHA256,
      '`scripts/lib/plan-1208-evidence.mjs`',
      '`parseCaptureReport`',
      '`assertEvidenceSha256Manifest`',
      '`capture-report.json`',
      '`tests/unit/evidence-plan-1208.test.ts`',
      '`docs/screenshots/README.md`',
      'README.md',
      'Before',
      'After',
      '2048',
      'snake',
      'breakout',
      'tetris',
      'blank',
      '1440×1000',
      '320×640',
      'READY',
      "`colorScheme: 'dark'`",
      "`reducedMotion: 'reduce'`",
      "`locale: 'zh-CN'`",
      "`timezoneId: 'UTC'`",
      'DPR 1',
      `git archive ${BEFORE_BASELINE_COMMIT} | tar -x -C .plan/plan-1208-before`,
      `git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1208-after`,
      'npm run deps:worktree',
      'npm run screenshots:container -- evidence/plan-1208/capture.mjs',
      '--ignore-scripts',
    ]) {
      expect(readme, `README 缺少 ${literal}`).toContain(literal);
    }
    expect(readme).toContain(BEFORE_TREE_SHA256);
    expect(readme).toContain(AFTER_TREE_SHA256);
    expect(readme).toContain(CAPTURE_COMMAND);
  });

  it('lists exactly the twenty contract PNGs with matching sha256 rows', () => {
    const rows = parseReadmeRows(readme);
    expect(rows.size).toBe(EVIDENCE_MATRIX.length);
    expect([...rows.keys()].sort()).toEqual(
      EVIDENCE_MATRIX.map((entry) => basename(entry.file)).sort(),
    );
    for (const entry of EVIDENCE_MATRIX) {
      const name = basename(entry.file);
      const row = rows.get(name);
      expect(row, `README 缺少 ${name} 行`).toBeDefined();
      expect(row?.phase).toBe(entry.phase);
      expect(row?.scene).toBe(entry.scene);
      expect(row?.viewport).toBe(entry.viewport);
      expect(row?.sha256).toBe(EXPECTED_SHA256[name]);
      expect(sha256(join(EVIDENCE_DIR, row?.link ?? ''))).toBe(row?.sha256);
    }
  });

  it('keeps the docs/screenshots source index link pointing at a real file', () => {
    expect(existsSync(DOCS_SCREENSHOTS_README_PATH)).toBe(true);
    const docsReadme = readFileSync(DOCS_SCREENSHOTS_README_PATH, 'utf8');
    expect(docsReadme).toContain(
      '[`evidence/plan-1208/`](../../evidence/plan-1208/README.md)',
    );
    expect(
      existsSync(
        resolve(
          dirname(DOCS_SCREENSHOTS_README_PATH),
          '../../evidence/plan-1208/README.md',
        ),
      ),
    ).toBe(true);
  });
});

describe('evidence/plan-1208 capture script declaration', () => {
  const script = readFileSync(SCRIPT_PATH, 'utf8');

  it('pins the commits, product-tree digests, scenario contract and fail-closed report', () => {
    for (const literal of [
      'const SCRIPT_NAME = PLAN_1208_CAPTURE_SCRIPT;',
      'const BEFORE_COMMIT = BEFORE_BASELINE_COMMIT;',
      `const AFTER_COMMIT = '${AFTER_COMMIT}';`,
      BEFORE_TREE_SHA256,
      AFTER_TREE_SHA256,
      `const BEFORE_FILE_COUNT = ${BEFORE_FILE_COUNT};`,
      `const AFTER_FILE_COUNT = ${AFTER_FILE_COUNT};`,
      `const DEFAULT_PREVIEW_PORT = ${PREVIEW_PORT};`,
      'computeProductTreeDigest(',
      'EVIDENCE_MATRIX',
      'SCENARIO_ROUTES',
      'SCENARIO_VIEWPORTS',
      'parseCaptureReport(',
      'assertEvidenceSha256Manifest(',
      'prepareRoot(beforeRoot',
      'prepareRoot(afterRoot',
      "assertPhaseMarkers(root, phase)",
      'captureScreenshot(',
      'fullPage: false',
      'document.fonts.ready',
      'waitForSelector(config.readySelector',
      'assertPageState(',
      'reportEnvironment()',
      'capture-report.json',
      'printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT)',
    ]) {
      expect(script, `capture.mjs 缺少 ${literal}`).toContain(literal);
    }
    expect(script).toContain('CAPTURE_TARGET_IDS.DESKTOP');
    expect(script).toContain('createDesktopContext(browser');
    expect(script).toContain("colorScheme: SCHEME");
    expect(script).toContain("reducedMotion: REDUCED_MOTION");
    expect(script).toContain("locale: LOCALE");
    expect(script).toContain("timezoneId: TIMEZONE");
    expect(script).not.toMatch(/git\s+rev-parse\s+HEAD/);
  });

  it('declares the desktop target and reserved preview port without building', () => {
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

/**
 * The capture script derives `CAPTURE_REPO_ROOT` from the imported
 * `scripts/lib/capture-env.mjs` location and reads fixed relative
 * `.plan/plan-1208-*` roots underneath it. Running the real script from a
 * temporary copy of the repository layout keeps the port-guard tests away
 * from any `.plan` product trees a developer may have prepared, so a
 * port-guard regression stops at the missing-tree check instead of starting
 * builds or touching the committed evidence.
 */
function createSandboxRepo(): {
  readonly sandbox: string;
  readonly script: string;
} {
  const sandbox = mkdtempSync(join(tmpdir(), 'plan-1208-port-guard-'));
  const script = join(sandbox, EVIDENCE_RELATIVE, 'capture.mjs');
  mkdirSync(dirname(script), { recursive: true });
  cpSync(SCRIPT_PATH, script);
  cpSync(join(ROOT, 'scripts', 'lib'), join(sandbox, 'scripts', 'lib'), {
    recursive: true,
  });
  symlinkSync(join(ROOT, 'node_modules'), join(sandbox, 'node_modules'), 'dir');
  return { sandbox, script };
}

function runCaptureScript(
  scriptPath: string,
  cwd: string,
  envOverrides: NodeJS.ProcessEnv = {},
): {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
} {
  const result = spawnSync(process.execPath, [scriptPath], {
    cwd,
    encoding: 'utf8',
    timeout: PORT_GUARD_TIMEOUT_MS,
    env: { ...process.env, PREVIEW_PORT: '', ...envOverrides },
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

describe('evidence/plan-1208 preview port pair guard', () => {
  it(
    'rejects an overflowing PREVIEW_PORT pair before any side effect and accepts 65534',
    () => {
      const { sandbox, script } = createSandboxRepo();
      try {
        const overflow = runCaptureScript(script, sandbox, {
          PREVIEW_PORT: '65535',
        });
        expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
        expect(overflow.stderr).toContain('PREVIEW_PORT');
        expect(overflow.stderr).toContain('paired port 65536');
        expect(overflow.stderr).toContain('1..65535');
        expect(
          overflow.stderr,
          '配对端口校验必须先于产品树准备',
        ).not.toContain('before: missing');
        expect(overflow.stdout, '失败必须发生在构建开始前').not.toContain(
          'building',
        );
        expect(overflow.stdout).not.toContain('Captured');
        expect(
          existsSync(join(sandbox, '.plan')),
          '端口校验失败时不能准备产品树',
        ).toBe(false);

        // 65534/65535 passes the guard and reaches tree preparation; the
        // deliberately missing Before tree stops it before any Vite build.
        const highestAcceptable = runCaptureScript(script, sandbox, {
          PREVIEW_PORT: '65534',
        });
        expect(highestAcceptable.status).toBe(1);
        expect(
          highestAcceptable.stderr,
          '65534/65535 必须通过端口校验',
        ).not.toContain('Invalid PREVIEW_PORT');
        expect(
          highestAcceptable.stderr,
          '65534/65535 必须通过端口校验并到达树准备阶段',
        ).toContain('before: missing');
        expect(highestAcceptable.stderr).toContain('.plan/plan-1208-before');
        expect(
          highestAcceptable.stdout,
          '失败必须发生在构建开始前',
        ).not.toContain('building');
        expect(highestAcceptable.stdout).not.toContain('Captured');
        expect(
          existsSync(join(sandbox, '.plan')),
          '65534 路径在树准备失败后仍不能产生构建目录',
        ).toBe(false);
      } finally {
        rmSync(sandbox, { recursive: true, force: true });
      }

      expect(
        parsePreviewPortPair('65534', PREVIEW_PORT),
        '共享解析必须把 65534 配对为 65535',
      ).toEqual({ port: 65534, pairedPort: 65535 });

      const source = readFileSync(SCRIPT_PATH, 'utf8');
      expect(source, '必须复用共享配对端口解析').toMatch(
        /const \{\s*port: beforePort,\s*pairedPort: afterPort\s*\} =\s*parsePreviewPortPair\(\s*process\.env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/,
      );
      expect(source, '不能再用单端口解析后手动 +1').not.toContain(
        'parsePreviewPort(',
      );
      expect(source).not.toContain('beforePort + 1');

      // Both ports must keep flowing into the existing port probes and preview
      // runs, with Before on the base port and After on the paired port.
      expect(source).toContain(
        "assertPortAvailable(beforePort, '127.0.0.1', { serverName: 'preview' })",
      );
      expect(source).toContain(
        "assertPortAvailable(afterPort, '127.0.0.1', { serverName: 'preview' })",
      );
      expect(source).toContain(
        "captureTree(browser, beforeRoot, beforePort, 'before')",
      );
      expect(source).toContain(
        "captureTree(browser, afterRoot, afterPort, 'after')",
      );

      // The pair guard must run before tree preparation, dependency linking,
      // builds, port probes, evidence directory creation and browser launch.
      const parseAt = source.indexOf('parsePreviewPortPair(');
      const prepareBeforeAt = source.indexOf('prepareRoot(beforeRoot, ');
      const prepareAfterAt = source.indexOf('prepareRoot(afterRoot, ');
      const prepareDepsBeforeAt = source.indexOf(
        "prepareDependencies(beforeRoot, 'before')",
      );
      const prepareDepsAfterAt = source.indexOf(
        "prepareDependencies(afterRoot, 'after')",
      );
      const firstBuildAt = source.indexOf('buildTree(beforeRoot');
      const firstPortProbeAt = source.indexOf('assertPortAvailable(beforePort');
      const firstMkdirAt = source.indexOf('mkdirSync(');
      const browserLaunchAt = source.indexOf(
        "launchCaptureBrowser('chromium')",
      );
      const firstCaptureTreeAt = source.indexOf(
        'captureTree(browser, beforeRoot, beforePort',
      );
      expect(parseAt, '必须调用配对端口解析器').toBeGreaterThanOrEqual(0);
      expect(parseAt, '端口校验必须先于 Before 树准备').toBeLessThan(
        prepareBeforeAt,
      );
      expect(parseAt, '端口校验必须先于 After 树准备').toBeLessThan(
        prepareAfterAt,
      );
      expect(parseAt, '端口校验必须先于 Before 依赖准备').toBeLessThan(
        prepareDepsBeforeAt,
      );
      expect(parseAt, '端口校验必须先于 After 依赖准备').toBeLessThan(
        prepareDepsAfterAt,
      );
      expect(parseAt, '端口校验必须先于构建').toBeLessThan(firstBuildAt);
      expect(parseAt, '端口校验必须先于端口探测').toBeLessThan(
        firstPortProbeAt,
      );
      expect(parseAt, '端口校验必须先于证据目录创建').toBeLessThan(
        firstMkdirAt,
      );
      expect(parseAt, '端口校验必须先于浏览器启动').toBeLessThan(
        browserLaunchAt,
      );
      expect(parseAt, '端口校验必须先于预览采集').toBeLessThan(
        firstCaptureTreeAt,
      );
    },
    PORT_GUARD_TIMEOUT_MS,
  );
});
