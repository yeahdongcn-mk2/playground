import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Structure and provenance guard for the #1140 Before / After evidence and its
 * whole-ticket acceptance rerun (work0-t1).
 *
 * `evidence/plan-1140/README.md` records the four container-captured PNGs, the
 * two pinned product commits and the acceptance rerun against merged main; the
 * committed `capture-report.json` carries the per-capture assertions. This
 * suite never starts a browser, the container or a Vite preview: it re-reads
 * the committed bytes and text and fails when a PNG, a sha256, a viewport, the
 * recorded capture context, the recapture command or the acceptance record
 * drifts away from what was delivered.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-1140');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');

/** Product commit before #1140; the hero still promotes the retired stack. */
const BEFORE_COMMIT = 'e22d5879fe730a645f54751f886fe5ebd8a0e9d2';
const BEFORE_SHORT = 'e22d5879';
/** Product commit #1151 delivered on main; the arcade-hall first screen. */
const AFTER_COMMIT = '977777c26c31bcb76b10c51e399ff5fab42a66f4';
const AFTER_SHORT = '977777c2';
/**
 * The pre-merge #1151 branch commit that rendered the same product tree. It is
 * not an origin/main ancestor, so a default clone cannot `git archive` it; it
 * may survive only as historical prose, never as the recapture pin.
 */
const SUPERSEDED_AFTER_COMMIT = '729331be10876f7f83facafca8a413ed3c273c53';
/** Aggregate product-tree digests the capture script validates before building. */
const BEFORE_TREE_SHA256 =
  'fe4859ba9da29bfd3c4f034f1ebb781250772db48154b6951cbeb45b626a3bd4';
const AFTER_TREE_SHA256 =
  '0a55172545de2dff3d55fc6cc2b7e312aa3243c85d1e428eaafad511f72c9d77';
/** Merged main the acceptance rerun ran against. */
const TESTED_COMMIT = '977777c26c31bcb76b10c51e399ff5fab42a66f4';
const TESTED_COMMIT_SHORT = '977777c2';

const ACCEPTANCE_DATE = '2026-12-13';
const FIXED_CLOCK = '2026-12-12T12:00:00Z';
const IMAGE_DIGEST =
  'sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';
const IMAGE_REFERENCE = `mcr.microsoft.com/playwright:v1.64.1-noble@${IMAGE_DIGEST}`;
const CAPTURE_COMMAND = `npm run screenshots:container -- evidence/plan-1140/capture.mjs --after-commit ${AFTER_COMMIT}`;
const ACCEPTANCE_HEADING = '## 整单验收';

/** `numTotalTests` reported by the acceptance rerun (2 of them skipped). */
const UNIT_TOTAL = 5677;

/** Playwright projects, as the acceptance section records them. */
const E2E_PROJECTS = [
  { project: 'chromium', label: '桌面 Chromium', count: 190 },
  { project: 'mobile', label: 'Pixel 7', count: 94 },
  { project: 'mobile-webkit', label: 'WebKit', count: 86 },
] as const;
const E2E_TOTAL = E2E_PROJECTS.reduce((total, entry) => total + entry.count, 0);

const PNG_SIGNATURE = '89504e470d0a1a0a';

const SHOTS = [
  {
    file: 'before-hero-1440x1000.png',
    phase: 'before',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    sha256:
      '86deb801e6429670fdfa7866e93eb3787c334cc4e86fba8a648f7ac1a556155f',
  },
  {
    file: 'after-hero-1440x1000.png',
    phase: 'after',
    viewport: '1440x1000',
    width: 1440,
    height: 1000,
    sha256:
      'd81651689820aed801484991da3bbdcdb79d42a09ff803ba9fc01839a6ed458c',
  },
  {
    file: 'before-hero-320x640.png',
    phase: 'before',
    viewport: '320x640',
    width: 320,
    height: 640,
    sha256:
      '67c3350999cde6509204e906e5121dcb4b9512dc10108f9b2135d650e624c866',
  },
  {
    file: 'after-hero-320x640.png',
    phase: 'after',
    viewport: '320x640',
    width: 320,
    height: 640,
    sha256:
      '59174a4306aaf27198d4b504d316b3161b44160b6757ca5a5ee9df543c1de5b2',
  },
] as const;

const EVIDENCE_FILES = [
  ...SHOTS.map((shot) => shot.file),
  'README.md',
  'capture-report.json',
  'capture.mjs',
].sort();

const README_TABLE_HEADER = '| 文件 | 版本 | 视口 / PNG 尺寸 | 主 CTA | sha256 |';
const AFTER_TITLE = 'Playground Arcade · 六款游戏，打开就玩';

/**
 * Per-file timeout for the archive-parity guard that expands both pinned
 * commits with `git archive` and digests their product trees.
 *
 * On a busy host (1-minute load average above 20) the two archive extractions
 * can overrun vitest's 5000ms default. The 20s budget only relaxes how long
 * the test waits: every assertion still runs, so a genuinely hung archive
 * still fails instead of being hidden.
 */
const ARCHIVE_PARITY_TEST_TIMEOUT_MS = 20_000;
vi.setConfig({ testTimeout: ARCHIVE_PARITY_TEST_TIMEOUT_MS });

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

interface Capture {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly sha256: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly assertions: readonly CaptureAssertion[];
  readonly state: {
    readonly title: string;
    readonly h1: string | null;
    readonly primaryCount: number;
    readonly primaryTestId: string;
    readonly primaryHref: string;
    readonly cta: CaptureBox;
    readonly scrollWidth: number;
    readonly clientWidth: number;
    readonly scrollY: number;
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
  readonly fixedClock: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly imageDigest: string;
  readonly environment: {
    readonly source: string;
    readonly target: string;
    readonly dpr: number;
    readonly platform: string;
    readonly image: {
      readonly repository: string;
      readonly tag: string;
      readonly digest: string;
    };
    readonly playwright: string;
    readonly browser: string;
    readonly env: Readonly<Record<string, string>>;
  };
  readonly captures: readonly Capture[];
}

interface ReadmeRow {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}

function readText(path: string): string {
  return readFileSync(path, 'utf8');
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

/** Parse the `文件 / 版本 / 视口 / 主 CTA / sha256` evidence table. */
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
    const sizeMatch = /^(\d+)×(\d+)\s*\/\s*(\d+)×(\d+)$/.exec(cells[3] ?? '');
    const shaMatch = /^`([0-9a-f]{64})`$/.exec(cells[5] ?? '');
    const rawPhase = cells[2];
    const phase: 'before' | 'after' | null =
      rawPhase === 'Before' ? 'before' : rawPhase === 'After' ? 'after' : null;
    if (
      fileMatch?.[1] === undefined ||
      sizeMatch === null ||
      shaMatch?.[1] === undefined ||
      phase === null
    ) {
      continue;
    }
    const file = fileMatch[1];
    if (rows.has(file)) {
      throw new Error(`README 截图表格重复登记了 ${file}`);
    }
    rows.set(file, {
      file,
      phase,
      cssWidth: Number(sizeMatch[1]),
      cssHeight: Number(sizeMatch[2]),
      width: Number(sizeMatch[3]),
      height: Number(sizeMatch[4]),
      sha256: shaMatch[1],
    });
  }
  return rows;
}

/** Join backslash-continued shell lines so a command is one string. */
function normalizeCommands(text: string): string {
  return text.replace(/\\\s*\n\s*/g, ' ').replace(/[ \t]{2,}/g, ' ');
}

/** The text of one level-2 section, up to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`README 缺少章节：${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** The recorded table row for one Playwright project. */
function projectRow(acceptance: string, project: string): string {
  const prefix = `| \`${project}\``;
  const row = acceptance
    .split('\n')
    .find((line) => line.startsWith(prefix));
  expect(row, `验收段缺少 ${project} 的表格行`).toBeDefined();
  return row ?? '';
}

function assertionValue(capture: Capture, name: string): unknown {
  return capture.assertions.find((assertion) => assertion.name === name)?.value;
}

/**
 * Never let a partial (promisor) clone lazily fetch missing blobs while the
 * guard runs: the suite must stay offline.
 */
const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };

/** Run one read-only git command in this checkout; `true` when it succeeds. */
function gitSucceeds(args: readonly string[]): boolean {
  return (
    spawnSync('git', [...args], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

/** One `git config --get` value, or null when it is unset. */
function gitConfig(key: string): string | null {
  const result = spawnSync('git', ['config', '--get', key], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60_000,
    env: GIT_ENV,
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

/**
 * `git archive` parity needs the two commit objects and an `origin/main` ref to
 * prove ancestry, and must be able to expand them offline. A shallow CI clone
 * may lack any of them, and a partial clone would need the network for missing
 * blobs; skip in those cases (or on Windows, where the shell pipeline is not
 * portable) and never fetch.
 */
const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  gitConfig('remote.origin.promisor') !== 'true' &&
  gitSucceeds(['rev-parse', '--verify', '--quiet', 'origin/main^{commit}']) &&
  [BEFORE_COMMIT, AFTER_COMMIT].every((commit) =>
    gitSucceeds(['cat-file', '-e', `${commit}^{commit}`]),
  );

let cachedReadme: string | null = null;
let cachedReport: CaptureReport | null = null;

function readme(): string {
  cachedReadme ??= readText(README_PATH);
  return cachedReadme;
}

function report(): CaptureReport {
  cachedReport ??= JSON.parse(readText(REPORT_PATH)) as CaptureReport;
  return cachedReport;
}

describe('evidence/plan-1140', () => {
  it('commits the capture script, report, README and exactly four PNGs', () => {
    expect(existsSync(README_PATH), 'README 不存在').toBe(true);
    expect(existsSync(SCRIPT_PATH), 'capture 脚本不存在').toBe(true);
    expect(existsSync(REPORT_PATH), 'capture-report.json 不存在').toBe(true);
    expect(
      readdirSync(EVIDENCE_DIR).sort(),
      'evidence/plan-1140 的文件清单',
    ).toEqual(EVIDENCE_FILES);
  });

  it('declares a real fixed-container capture with both pinned commits', () => {
    const text = readme();
    const commands = normalizeCommands(text);
    for (const marker of [
      '真实 Chromium',
      '不是 mockup',
      'headless',
      '固定 Playwright 容器',
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      IMAGE_REFERENCE,
      'linux/amd64',
      '深色主题',
      'reducedMotion',
      'zh-CN',
      'UTC',
      FIXED_CLOCK,
      'npm run deps:worktree',
    ]) {
      expect(text, `README 缺少 ${marker}`).toContain(marker);
    }
    expect(commands, 'README 缺少完整复采命令').toContain(CAPTURE_COMMAND);
    expect(commands, 'README 缺少 Before 归档展开命令').toContain(
      `git archive ${BEFORE_SHORT}`,
    );
    expect(commands, 'README 缺少 After 归档展开命令').toContain(
      `git archive ${AFTER_SHORT}`,
    );

    // The pre-merge branch commit may stay as historical prose, but it must
    // never come back as the re-capture pin: a default clone cannot archive it.
    expect(report().afterCommit, 'capture-report 不能记录合并前分支提交').not.toBe(
      SUPERSEDED_AFTER_COMMIT,
    );
    expect(
      readText(SCRIPT_PATH),
      'capture 脚本不能把合并前分支提交当作 After pin',
    ).not.toMatch(
      new RegExp(`PINNED_AFTER_COMMIT\\s*=\\s*'${SUPERSEDED_AFTER_COMMIT}'`),
    );
    expect(
      commands,
      'README 复采命令不能再用合并前分支提交',
    ).not.toContain(`--after-commit ${SUPERSEDED_AFTER_COMMIT}`);
    expect(
      commands,
      'README After 归档命令不能再用合并前分支提交',
    ).not.toContain(`git archive ${SUPERSEDED_AFTER_COMMIT}`);

    // Before and After must use the same capture context; the only difference
    // is the product build, so the pair stays a meaningful comparison.
    for (const marker of [
      '同一组上下文参数',
      '同一固定时钟',
      '相同等待条件',
      '唯一差别是产品构建',
    ]) {
      expect(text, `README 缺少同场景同主题说明：${marker}`).toContain(marker);
    }

    // The pinned commit table labels each full hash with its short form, and
    // the README pins the product-tree digests the capture script validates.
    expect(text, 'README 缺少 Before 短提交标签').toContain(
      `（\`${BEFORE_SHORT}\`）`,
    );
    expect(text, 'README 缺少 After 短提交标签').toContain(
      `（\`${AFTER_SHORT}\`）`,
    );
    expect(text, 'README 缺少 Before 产品树摘要').toContain(
      BEFORE_TREE_SHA256.slice(0, 8),
    );
    expect(text, 'README 缺少 After 产品树摘要').toContain(
      AFTER_TREE_SHA256.slice(0, 8),
    );
    expect(text, 'README 缺少 After 产品标题').toContain(AFTER_TITLE);
  });

  it('records provenance and the fixed container environment in the report', () => {
    expect(report().script).toBe('evidence/plan-1140/capture.mjs');
    expect(report().issue).toBe(1140);
    expect(report().scene).toBe('#/');
    expect(report().beforeCommit).toBe(BEFORE_COMMIT);
    expect(report().afterCommit).toBe(AFTER_COMMIT);
    expect(report().beforeProductTreeSha256, 'Before 产品树摘要').toBe(
      BEFORE_TREE_SHA256,
    );
    expect(report().afterProductTreeSha256, 'After 产品树摘要').toBe(
      AFTER_TREE_SHA256,
    );
    expect(report().fixedClock).toBe(FIXED_CLOCK);
    expect(report().theme).toBe('dark');
    expect(report().reducedMotion).toBe('reduce');
    expect(report().locale).toBe('zh-CN');
    expect(report().timezone).toBe('UTC');
    expect(report().imageDigest).toBe(IMAGE_DIGEST);
    expect(report().environment.source).toBe('container');
    expect(report().environment.target).toBe('desktop');
    expect(report().environment.dpr).toBe(1);
    expect(report().environment.platform).toBe('linux/amd64');
    expect(report().environment.image.repository).toBe(
      'mcr.microsoft.com/playwright',
    );
    expect(report().environment.image.tag).toBe('v1.64.1-noble');
    expect(report().environment.image.digest).toBe(IMAGE_DIGEST);
    expect(report().environment.playwright).toBe('1.64.1');
    expect(report().environment.browser).toMatch(/^\d+\.\d+\.\d+/);
    expect(report().environment.env, '捕获必须走软件 EGL').toEqual({
      EGL_PLATFORM: 'surfaceless',
      LIBGL_ALWAYS_SOFTWARE: '1',
      __EGL_VENDOR_LIBRARY_FILENAMES: '/usr/share/glvnd/egl_vendor.d/50_mesa.json',
    });

    // The committed capture script must still pin the same two product trees;
    // otherwise a recapture could build a different tree under the same labels.
    const script = readText(SCRIPT_PATH);
    for (const marker of [
      BEFORE_COMMIT,
      AFTER_COMMIT,
      BEFORE_TREE_SHA256,
      AFTER_TREE_SHA256,
    ]) {
      expect(script, `capture 脚本缺少固定 pin：${marker}`).toContain(marker);
    }
  });

  it('records the asserted hero state for both viewports', () => {
    expect(report().captures.map((capture) => capture.file).sort()).toEqual(
      SHOTS.map((shot) => `evidence/plan-1140/${shot.file}`).sort(),
    );
    for (const shot of SHOTS) {
      const capture = report().captures.find(
        (candidate) => candidate.file === `evidence/plan-1140/${shot.file}`,
      );
      expect(capture, `capture-report.json 缺少 ${shot.file}`).toBeDefined();
      if (capture === undefined) {
        continue;
      }
      expect(capture.phase, `${shot.file} 的版本`).toBe(shot.phase);
      expect(capture.viewport, `${shot.file} 的视口`).toBe(shot.viewport);
      expect(capture.sha256, `${shot.file} 记录的 sha256`).toBe(shot.sha256);
      expect(capture.png, `${shot.file} 记录的 PNG 尺寸`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(assertionValue(capture, 'no page errors')).toBe(true);
      expect(assertionValue(capture, 'one h1')).toBe(1);
      expect(assertionValue(capture, 'PNG dimensions')).toBe(shot.viewport);
      expect(capture.state.scrollWidth, `${shot.file} 无横向滚动`).toBe(
        capture.state.clientWidth,
      );
      expect(capture.state.scrollY, `${shot.file} 未滚动`).toBe(0);
      expect(capture.state.primaryCount, `${shot.file} 唯一主 CTA`).toBe(1);
      expect(capture.state.primaryTestId).toBe('enter-zhen-sha');
      expect(capture.state.primaryHref).toBe('#/games/zhen-sha');
      if (shot.phase === 'after') {
        expect(capture.state.title, `${shot.file} 标题`).toBe(AFTER_TITLE);
        expect(capture.state.title, `${shot.file} 标题不含框架`).not.toContain(
          '框架',
        );
        expect(assertionValue(capture, 'document title')).toBe(AFTER_TITLE);
        expect(assertionValue(capture, 'no retired stack terminology')).toBe(
          true,
        );
      } else {
        expect(assertionValue(capture, 'retired hero copy present')).toBe(true);
        expect(
          assertionValue(capture, 'retired stack terminology present'),
        ).toBe(true);
      }
    }
  });

  it('keeps every PNG at its viewport size with the recorded sha256, in report and README', () => {
    const text = readme();
    expect(text, 'README 缺少截图表格表头').toContain(README_TABLE_HEADER);
    const rows = parseReadmeRows(text);
    expect([...rows.keys()].sort(), 'README 截图表格的文件清单').toEqual(
      SHOTS.map((shot) => shot.file).sort(),
    );

    for (const shot of SHOTS) {
      const path = join(EVIDENCE_DIR, shot.file);
      expect(existsSync(path), `缺少 PNG ${shot.file}`).toBe(true);
      if (!existsSync(path)) {
        continue;
      }
      expect(pngSize(path), `PNG ${shot.file} 的实际 IHDR 尺寸`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(sha256(path), `PNG ${shot.file} 的实际 sha256`).toBe(shot.sha256);

      const row = rows.get(shot.file);
      expect(row, `README 截图表格缺少 ${shot.file}`).toBeDefined();
      if (row !== undefined) {
        expect(row.phase, `README ${shot.file} 的版本`).toBe(shot.phase);
        expect(row.cssWidth, `README ${shot.file} 的 CSS 视口宽`).toBe(
          shot.width,
        );
        expect(row.cssHeight, `README ${shot.file} 的 CSS 视口高`).toBe(
          shot.height,
        );
        expect(row.width, `README ${shot.file} 的 PNG 宽`).toBe(shot.width);
        expect(row.height, `README ${shot.file} 的 PNG 高`).toBe(shot.height);
        expect(row.sha256, `README ${shot.file} 的 sha256`).toBe(shot.sha256);
      }
    }
  });

  it('records the acceptance rerun on merged main with measured counts', () => {
    const acceptance = section(readme(), ACCEPTANCE_HEADING);
    expect(acceptance, '验收段缺少验收日期').toMatch(
      new RegExp(`验收日期[：:]\\s*${ACCEPTANCE_DATE}`),
    );
    expect(acceptance, '验收段缺少被测 main 提交').toContain(TESTED_COMMIT);
    expect(acceptance, '验收段缺少被测 main 短号').toContain(TESTED_COMMIT_SHORT);

    const commands = normalizeCommands(acceptance);
    for (const command of [
      'npx vitest run src/app/app.test.ts',
      'npm run ci:container -- --e2e',
      'npm run verify:doc-counts',
      'npm run check:budget',
      'node scripts/check-screenshot-doc-dims.mjs',
      'node scripts/verify-screenshot-sha256.mjs',
    ]) {
      expect(commands, `验收段缺少命令 ${command}`).toContain(command);
    }

    expect(acceptance, '验收段缺少单测计数').toContain(
      `numTotalTests=${UNIT_TOTAL}`,
    );
    expect(acceptance, '验收段缺少 e2e 总数').toMatch(
      new RegExp(`\\b${E2E_TOTAL}\\s*passed`),
    );
    for (const entry of E2E_PROJECTS) {
      const row = projectRow(acceptance, entry.project);
      expect(row, `${entry.project} 行缺少设备名`).toContain(entry.label);
      expect(
        row,
        `${entry.project} 行必须记录 ${entry.count} passed`,
      ).toMatch(new RegExp(`\\b${entry.count}\\s*passed`));
    }

    // The acceptance record must name the guard test it adds and keep the
    // CI-generated count split explicit.
    for (const marker of [
      'evidence-plan-1140.test.ts',
      'CI 生成',
    ]) {
      expect(acceptance, `验收段缺少 ${marker}`).toContain(marker);
    }

    // Budget and screenshot-check results are recorded, not just the commands.
    for (const marker of [
      '442.15 KB',
      '480 KB',
      '13.77 KB',
      '35 KB',
      '31 个文件',
      '16 条 sha256',
    ]) {
      expect(acceptance, `验收段缺少实测数字 ${marker}`).toContain(marker);
    }

    expect(acceptance, '验收段缺少五项验收结论').toContain('五项验收结论');
    const conclusions = acceptance
      .split('\n')
      .filter((line) => /^\d+\.\s/.test(line));
    expect(conclusions, '五项验收结论必须按 1..5 编号列出').toHaveLength(5);
    expect(
      conclusions.map((line) => Number(/^(\d+)\./.exec(line)?.[1])),
      '五项验收结论的编号必须连续',
    ).toEqual([1, 2, 3, 4, 5]);
    for (const marker of [
      'app.test.ts',
      'ci:container -- --e2e',
      'document.title',
      'verify:doc-counts',
      'check:budget',
      'typecheck',
      'lint',
      'Before / After',
      BEFORE_SHORT,
      AFTER_SHORT,
    ]) {
      expect(acceptance, `五项验收结论缺少 ${marker}`).toContain(marker);
    }
    for (const phrase of [
      'hero 文本不含',
      'mobile-webkit 三个 project 全绿',
      'After 捕获同样记录了该标题',
      '客户端 JS 仍在 2D 下载预算内',
      '4 张 PNG 的尺寸、sha256',
    ]) {
      expect(acceptance, `五项验收结论缺少：${phrase}`).toContain(phrase);
    }
    expect(acceptance, '验收段必须声明本单无 UI 变更').toContain(
      '没有新的 UI 变更',
    );
  });

  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'pins both product commits to origin/main and digests their archived trees',
    () => {
      for (const [lane, commit, expectedSha256] of [
        ['before', BEFORE_COMMIT, BEFORE_TREE_SHA256],
        ['after', AFTER_COMMIT, AFTER_TREE_SHA256],
      ] as const) {
        const ancestor = spawnSync(
          'git',
          ['merge-base', '--is-ancestor', commit, 'origin/main'],
          { cwd: ROOT, stdio: 'ignore', timeout: 60_000, env: GIT_ENV },
        );
        expect(
          ancestor.status,
          `${commit} 必须是 origin/main 的祖先，否则默认 clone 无法复采；` +
            '本地 origin/main 过期时先运行 git fetch origin main',
        ).toBe(0);

        const root = mkdtempSync(join(tmpdir(), `plan-1140-${lane}-archive-`));
        try {
          const extracted = spawnSync(
            'sh',
            ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
            { cwd: ROOT, encoding: 'utf8', timeout: 120_000, env: GIT_ENV },
          );
          expect(
            extracted.status,
            `git archive ${commit} 解档失败：${extracted.stderr ?? ''}`,
          ).toBe(0);

          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, `${lane} 归档的产品树摘要`).toBe(expectedSha256);
          expect(
            Object.keys(tree.files),
            `${lane} 归档的产品文件数`,
          ).toHaveLength(145);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
  );
});
