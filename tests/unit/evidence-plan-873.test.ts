import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structure guard for the #873 work2-t3 evidence: the three-browser PWA
 * offline gate recorded without a visual change.
 *
 * `evidence/plan-873/README.md` records the full `ci:container -- --e2e` run
 * (typecheck, lint, unit, build, check:pwa and the three Playwright projects),
 * the host `score` run and the three screenshot checks. This suite never
 * starts a browser or the container: it re-reads the committed evidence text
 * and fails when the recorded date, commit, commands, per-project case counts
 * or the "no visual change" marker drift away.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-873');
const README_PATH = join(EVIDENCE_DIR, 'README.md');

/** The `origin/main` product commit the gate ran against. */
const TESTED_COMMIT = '3965ed4a621df2ee00aba3eef6d14fdca65a5332';
const TESTED_COMMIT_SHORT = '3965ed4a';
/** Local execution date (Asia/Shanghai) recorded in the evidence README. */
const EXECUTION_DATE = '2026-12-09';

/** Commands the README must spell out with their results. */
const REQUIRED_COMMANDS = [
  'npm run ci:container -- --e2e',
  'npm run score',
  'npm run verify:screenshots:sha256',
  'npm run verify:screenshots:doc-dims',
  'npm run verify:screenshots:webkit',
] as const;

/** The three PWA offline entries and their Playwright project names. */
const PWA_ENTRIES = [
  { project: 'chromium', label: '桌面 Chromium' },
  { project: 'mobile', label: 'Pixel 7' },
  { project: 'mobile-webkit', label: 'WebKit' },
] as const;

/** Every project wires the same shared module, which defines six cases. */
const EXPECTED_CASES = 6;

/** Whole e2e suite and per-project totals recorded by the gate. */
const E2E_TOTAL = 304;
const E2E_PROJECTS = [
  { project: 'chromium', count: 157 },
  { project: 'mobile', count: 74 },
  { project: 'mobile-webkit', count: 73 },
] as const;

/** Unit-test count written by `npm run docs:counts:write`. */
const UNIT_TESTS = 4460;

function readmeText(): string {
  if (!existsSync(README_PATH)) {
    return '';
  }
  return readFileSync(README_PATH, 'utf8');
}

/** The evidence table row that starts with the exact project name. */
function tableRowFor(readme: string, project: string): string {
  const prefix = `| \`${project}\``;
  const row = readme
    .split('\n')
    .find((line) => line.startsWith(prefix));
  expect(row, `证据 README 缺少 ${project} 的表格行`).toBeDefined();
  return row ?? '';
}

/** The recorded case count of one entry row. */
function recordedCount(row: string): number {
  const match = /(\d+)\s*(?:passed|通过)/.exec(row);
  expect(match, `表格行没有记录用例数与结果：${row}`).not.toBeNull();
  return Number(match?.[1] ?? 0);
}

describe('evidence/plan-873', () => {
  it('exists as the only committed file in the evidence directory', () => {
    expect(existsSync(README_PATH), 'evidence/plan-873/README.md 不存在').toBe(
      true,
    );
    expect(readmeText().trim().length, 'README 不能为空').toBeGreaterThan(200);
    expect(
      readdirSync(EVIDENCE_DIR).sort(),
      '本单不新增截图，证据目录只应有 README.md',
    ).toEqual(['README.md']);
  });

  it('records the execution date and the tested commit', () => {
    const readme = readmeText();
    expect(readme, 'README 缺少执行日期').toMatch(
      new RegExp(`执行日期[：:]\\s*${EXECUTION_DATE}`),
    );
    expect(readme, 'README 缺少被测 commit 完整哈希').toContain(TESTED_COMMIT);
    expect(readme, 'README 缺少被测 commit 短号').toContain(TESTED_COMMIT_SHORT);
  });

  it('records the full container gate and the host checks', () => {
    const readme = readmeText();
    for (const command of REQUIRED_COMMANDS) {
      expect(readme, `README 缺少命令 ${command}`).toContain(command);
    }
    expect(readme, 'README 缺少 build 结果').toContain('build');
    expect(readme, 'README 缺少 check:pwa 结果').toContain('check:pwa');
    expect(readme, 'README 缺少全量 e2e 总数').toMatch(
      new RegExp(`${E2E_TOTAL}\\s*passed`),
    );
    expect(readme, 'README 缺少 0 skipped 结论').toContain('0 skipped');
    for (const entry of E2E_PROJECTS) {
      expect(readme, `${entry.project} 的全量用例数`).toMatch(
        new RegExp(`${entry.count}\\s*passed`),
      );
    }
    expect(readme, 'README 缺少同步后的单测计数').toContain(
      `numTotalTests=${UNIT_TESTS}`,
    );
  });

  it('records each PWA entry with its case count and result', () => {
    const readme = readmeText();
    for (const entry of PWA_ENTRIES) {
      const row = tableRowFor(readme, entry.project);
      expect(row, `${entry.project} 行缺少浏览器说明`).toContain(entry.label);
      expect(
        recordedCount(row),
        `${entry.project} 必须记录 ${EXPECTED_CASES} 个用例`,
      ).toBe(EXPECTED_CASES);
    }
  });

  it('never reports a WebKit skip as a pass', () => {
    const readme = readmeText();
    const webkitRow = tableRowFor(readme, 'mobile-webkit');
    if (/skip/i.test(webkitRow)) {
      expect(
        webkitRow,
        'WebKit skip 不得写成通过',
      ).not.toMatch(/passed|通过|全绿/);
      expect(readme, 'WebKit skip 必须写明 skip 不算通过').toMatch(
        /skip\s*(?:不算|不能算|不是)\s*通过/i,
      );
    } else {
      expect(webkitRow, 'WebKit 未 skip 时必须记录 6 passed').toMatch(
        /6\s*(?:passed|通过)/,
      );
      expect(
        readme,
        'WebKit 通过时必须注明模拟 WebKit 不等于真实 iOS 真机',
      ).toContain('真机');
    }
  });

  it('states that this ticket has no visual change and no Before/After capture', () => {
    const readme = readmeText();
    expect(readme).toContain('无视觉改动');
    expect(readme).toContain('无 Before/After 截图');
    expect(readme, 'README 必须说明不新增也不改动截图与清单').toContain(
      'docs/screenshots/',
    );
    expect(readme, 'README 不能嵌入任何截图').not.toMatch(
      /!\[[^\]]*\]\([^)]*\.png\)/,
    );
  });
});
