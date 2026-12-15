import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import playwrightConfig from '../../playwright.config';

/**
 * Guard the #1208 three-browser e2e coverage contract.
 *
 * Desktop Chromium (`chromium`), Pixel 7 (`mobile`) and the iPhone SE WebKit
 * project (`mobile-webkit`) must each exercise the four Canvas 2D games, the
 * blank example and the shared framework. The guard reads the committed
 * Playwright `--list` manifest, so it locks the real project wiring instead of
 * only the config patterns. It also locks the skip contract: no test may be
 * silently skipped, and the only allowed WebKit exception is an explicit
 * download / file API skip with its concrete reason written in the WebKit
 * entry.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const E2E_DIR = join(ROOT, 'tests', 'e2e');
const PLAYWRIGHT_BIN = join(
  ROOT,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'playwright.cmd' : 'playwright',
);

const PROJECTS = ['chromium', 'mobile', 'mobile-webkit'] as const;
type ProjectName = (typeof PROJECTS)[number];

interface CanvasGameTarget {
  readonly id: string;
  readonly boardTestId: string;
  readonly desktop: string;
  readonly mobile: string;
  readonly webkit: string;
  readonly shared: string;
  readonly define: string;
  readonly openHelper: string;
  readonly helper: string;
}

/**
 * Four Canvas 2D games. Every game has a desktop spec with its own desktop
 * behaviour matrix, plus Chromium-mobile and WebKit-mobile entries that only
 * wire in the shared phone cases. The shared cases open the game through the
 * same helper that asserts the Canvas 2D runtime canvas is visible.
 */
const CANVAS_GAMES: readonly CanvasGameTarget[] = [
  {
    id: 'snake',
    boardTestId: 'snake-board',
    desktop: 'tests/e2e/snake.spec.ts',
    mobile: 'tests/e2e/snake.mobile.spec.ts',
    webkit: 'tests/e2e/snake.mobile.webkit.spec.ts',
    shared: 'tests/e2e/snake-mobile-cases.ts',
    define: 'defineSnakeMobileCases',
    openHelper: 'openSnake',
    helper: 'tests/e2e/snake-helpers.ts',
  },
  {
    id: 'tetris',
    boardTestId: 'tetris-board',
    desktop: 'tests/e2e/tetris.spec.ts',
    mobile: 'tests/e2e/tetris.mobile.spec.ts',
    webkit: 'tests/e2e/tetris.mobile.webkit.spec.ts',
    shared: 'tests/e2e/tetris-mobile-cases.ts',
    define: 'defineTetrisMobileCases',
    openHelper: 'openTetris',
    helper: 'tests/e2e/tetris-helpers.ts',
  },
  {
    id: '2048',
    boardTestId: '2048-board',
    desktop: 'tests/e2e/2048.spec.ts',
    mobile: 'tests/e2e/2048.mobile.spec.ts',
    webkit: 'tests/e2e/2048.mobile.webkit.spec.ts',
    shared: 'tests/e2e/2048-mobile-cases.ts',
    define: 'define2048MobileCases',
    openHelper: 'open2048',
    helper: 'tests/e2e/2048-helpers.ts',
  },
  {
    id: 'breakout',
    boardTestId: 'breakout-board',
    desktop: 'tests/e2e/breakout.spec.ts',
    mobile: 'tests/e2e/breakout.mobile.spec.ts',
    webkit: 'tests/e2e/breakout.mobile.webkit.spec.ts',
    shared: 'tests/e2e/breakout-mobile-cases.ts',
    define: 'defineBreakoutMobileCases',
    openHelper: 'openBreakout',
    helper: 'tests/e2e/breakout-helpers.ts',
  },
];

/** The snake pixel guard runs the same shared assertions on all three projects. */
const SNAKE_PIXEL_ENTRIES: readonly {
  readonly path: string;
  readonly project: ProjectName;
}[] = [
  { path: 'tests/e2e/snake-pixels.spec.ts', project: 'chromium' },
  { path: 'tests/e2e/snake-pixels.mobile.spec.ts', project: 'mobile' },
  { path: 'tests/e2e/snake-pixels.mobile.webkit.spec.ts', project: 'mobile-webkit' },
];

/** The shared framework: hub/routing plus the blank canvas example. */
const FRAMEWORK_ENTRIES: readonly {
  readonly path: string;
  readonly project: ProjectName;
  readonly shared: boolean;
}[] = [
  { path: 'tests/e2e/framework.spec.ts', project: 'chromium', shared: false },
  { path: 'tests/e2e/framework.mobile.spec.ts', project: 'mobile', shared: true },
  {
    path: 'tests/e2e/framework.mobile.webkit.spec.ts',
    project: 'mobile-webkit',
    shared: true,
  },
];

const FRAMEWORK_SHARED = 'tests/e2e/framework-mobile-cases.ts';
const FRAMEWORK_DEFINE = 'defineFrameworkMobileCases';
const ACHIEVEMENTS_DEFINE = 'defineAchievementCases';
const DORMANT_SKIP_PATH = 'tests/e2e/achievements-cases.ts';
const DORMANT_SKIP_LINE = 'test.skip(true, saveTransferSkipReason);';

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const e2eSourceFiles = (): { path: string; source: string }[] =>
  readdirSync(E2E_DIR)
    .filter((file) => file.endsWith('.ts'))
    .sort()
    .map((file) => ({
      path: `tests/e2e/${file}`,
      source: readFileSync(join(E2E_DIR, file), 'utf8'),
    }));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

interface ManifestEntry {
  readonly byProject: Record<string, number>;
  readonly annotations: string[];
}

/**
 * Map every top-level Playwright spec entry to its listed tests per project.
 *
 * Shared case modules appear as nested suites under the wrapper spec; keeping
 * the top-level entry while walking children attributes those tests to the
 * wrapper file that Playwright actually runs.
 */
function parseManifest(text: string): Record<string, ManifestEntry> {
  const report: unknown = JSON.parse(text);
  if (!isRecord(report) || !Array.isArray(report.suites)) {
    throw new Error('Playwright --list JSON is missing a suites array');
  }

  const entries: Record<string, ManifestEntry> = {};

  const visit = (suite: unknown, parentEntry: string): void => {
    if (!isRecord(suite)) {
      throw new Error('Playwright --list JSON contains a non-object suite');
    }
    const file = typeof suite.file === 'string' ? suite.file : '';
    const entry = parentEntry === '' ? baseName(file) : parentEntry;
    if (entry === '') {
      throw new Error('Playwright --list JSON suite is missing its entry file');
    }

    if (suite.specs !== undefined) {
      if (!Array.isArray(suite.specs)) {
        throw new Error(`${entry}: specs is not an array`);
      }
      for (const spec of suite.specs) {
        if (!isRecord(spec) || !Array.isArray(spec.tests)) {
          throw new Error(`${entry}: spec is missing its tests array`);
        }
        for (const test of spec.tests) {
          if (!isRecord(test) || typeof test.projectName !== 'string') {
            throw new Error(`${entry}: test is missing its projectName`);
          }
          const bucket = entries[entry] ?? { byProject: {}, annotations: [] };
          entries[entry] = bucket;
          bucket.byProject[test.projectName] =
            (bucket.byProject[test.projectName] ?? 0) + 1;
          if (!Array.isArray(test.annotations)) continue;
          for (const annotation of test.annotations) {
            if (isRecord(annotation) && typeof annotation.type === 'string') {
              bucket.annotations.push(annotation.type);
            }
          }
        }
      }
    }

    if (suite.suites !== undefined) {
      if (!Array.isArray(suite.suites)) {
        throw new Error(`${entry}: suites is not an array`);
      }
      for (const child of suite.suites) {
        visit(child, entry);
      }
    }
  };

  for (const suite of report.suites) {
    visit(suite, '');
  }
  return entries;
}

function listedTests(
  entries: Record<string, ManifestEntry>,
  path: string,
): { project: ProjectName; count: number } | null {
  const entry = entries[baseName(path)];
  if (!entry) return null;
  const projects = Object.keys(entry.byProject);
  if (projects.length !== 1) {
    throw new Error(
      `${path} should belong to exactly one Playwright project, got ${projects.join(', ') || 'none'}`,
    );
  }
  const project = projects[0];
  if (project === undefined || !PROJECTS.includes(project as ProjectName)) {
    throw new Error(`${path} runs on unexpected project ${String(project)}`);
  }
  return { project: project as ProjectName, count: entry.byProject[project] ?? 0 };
}

/**
 * Remove comments while keeping newlines so line numbers stay accurate.
 * Scan skip directives on the remaining code so prose comments cannot create
 * false positives or hide a directive inside a block comment.
 */
function stripComments(source: string): string {
  let result = '';
  let index = 0;
  while (index < source.length) {
    const character = source[index] ?? '';
    const next = source[index + 1] ?? '';
    if (character === '/' && next === '/') {
      while (index < source.length && source[index] !== '\n') {
        index += 1;
      }
      continue;
    }
    if (character === '/' && next === '*') {
      index += 2;
      while (index < source.length) {
        if (source[index] === '*' && source[index + 1] === '/') {
          index += 2;
          break;
        }
        if (source[index] === '\n') result += '\n';
        index += 1;
      }
      continue;
    }
    if (character === "'" || character === '"' || character === '`') {
      const quote = character;
      result += character;
      index += 1;
      while (index < source.length) {
        const current = source[index] ?? '';
        result += current;
        if (current === '\\') {
          const escaped = source[index + 1];
          if (escaped !== undefined) {
            result += escaped;
            index += 2;
            continue;
          }
        }
        index += 1;
        if (current === quote) break;
      }
      continue;
    }
    result += character;
    index += 1;
  }
  return result;
}

function lineNumberAt(source: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index += 1) {
    if (source[index] === '\n') line += 1;
  }
  return line;
}

const SKIP_DIRECTIVE_PATTERN =
  /\b(?:test|describe)\.(?:skip|fixme|only)\b|\btest\.describe\.(?:skip|fixme|only)\b/g;

function hasWrittenWebkitSkipReason(source: string, offset: number): boolean {
  const open = source.indexOf('(', offset);
  if (open < 0) return false;
  const end = source.indexOf(')', open);
  if (end < 0) return false;
  const argumentsText = source.slice(open + 1, end);
  const literal = /,\s*(['"])((?:\\.|(?!\1).)*)\1\s*$/.exec(argumentsText);
  if (literal?.[2] === undefined) return false;
  const reason = literal[2].trim();
  return (
    /WebKit/i.test(reason) &&
    /(?:下载|文件|download|file)/i.test(reason) &&
    /(?:真实|人工|manual|Safari|iOS)/i.test(reason)
  );
}

/**
 * Find skip/fixme/only directives outside the single dormant save-transfer
 * seam. A `.webkit.spec.ts` skip is valid only when it carries a literal
 * reason naming the WebKit download/file API limit and real Safari manual
 * acceptance.
 */
function skipContractViolations(
  sources: readonly { path: string; source: string }[],
): string[] {
  const violations: string[] = [];
  for (const { path, source } of sources) {
    const code = stripComments(source);
    const lines = code.split('\n');
    for (const match of code.matchAll(SKIP_DIRECTIVE_PATTERN)) {
      const offset = match.index ?? 0;
      const directive = match[0];
      const line = lineNumberAt(code, offset);
      const trimmedLine = (lines[line - 1] ?? '').trim();

      if (/\b(?:only|fixme)\b/.test(directive)) {
        violations.push(`${path}:${line}: forbidden ${directive} directive`);
        continue;
      }
      if (
        path === DORMANT_SKIP_PATH &&
        trimmedLine === DORMANT_SKIP_LINE &&
        /if\s*\(\s*saveTransferSkipReason\s*!==\s*undefined\s*\)\s*\{\s*$/.test(
          code.slice(0, offset),
        )
      ) {
        continue;
      }
      if (path.endsWith('.webkit.spec.ts') && hasWrittenWebkitSkipReason(code, offset)) {
        continue;
      }
      violations.push(
        `${path}:${line}: skip must not be added; WebKit download/file API skips need a written literal reason`,
      );
    }
  }
  return violations;
}

function callArguments(source: string, callee: string): string[] {
  const code = stripComments(source);
  const pattern = new RegExp(
    `\\b${callee}\\s*\\(([^)]*)\\)`,
    'g',
  );
  const found: string[] = [];
  for (const match of code.matchAll(pattern)) {
    const before = code.slice(Math.max(0, (match.index ?? 0) - 16), match.index ?? 0);
    if (/\bfunction\s+$/.test(before)) continue;
    found.push((match[1] ?? '').trim());
  }
  return found;
}

function playwrightManifest(): Record<string, ManifestEntry> {
  const result = spawnSync(
    PLAYWRIGHT_BIN,
    ['test', '--list', '--reporter=json'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 60_000,
      maxBuffer: 20 * 1024 * 1024,
    },
  );
  expect(result.error).toBeUndefined();
  expect(
    result.status,
    `playwright test --list 退出码 ${String(result.status)}：${result.stderr}`,
  ).toBe(0);
  return parseManifest(result.stdout);
}

const manifest = playwrightManifest();

const playwrightProjects = (
  playwrightConfig as unknown as {
    projects?: { name?: string }[];
  }
).projects ?? [];

describe('#1208 three-browser e2e coverage', () => {
  it('keeps exactly the desktop Chromium, Pixel 7 and mobile-webkit projects', () => {
    expect(playwrightProjects.map((project) => project.name)).toEqual([
      ...PROJECTS,
    ]);
    const manifestProjects = new Set(
      Object.values(manifest).flatMap((entry) => Object.keys(entry.byProject)),
    );
    expect([...manifestProjects].sort()).toEqual([...PROJECTS].sort());
  });

  it('runs all four Canvas 2D games on all three projects through shared phone cases', () => {
    for (const game of CANVAS_GAMES) {
      const desktop = listedTests(manifest, game.desktop);
      const mobile = listedTests(manifest, game.mobile);
      const webkit = listedTests(manifest, game.webkit);
      expect(desktop, `${game.id} desktop spec is missing from the manifest`).not.toBeNull();
      expect(mobile, `${game.id} mobile spec is missing from the manifest`).not.toBeNull();
      expect(webkit, `${game.id} webkit spec is missing from the manifest`).not.toBeNull();
      expect(desktop?.project, `${game.id} desktop project`).toBe('chromium');
      expect(mobile?.project, `${game.id} mobile project`).toBe('mobile');
      expect(webkit?.project, `${game.id} webkit project`).toBe('mobile-webkit');
      expect(desktop?.count ?? 0, `${game.id} desktop tests`).toBeGreaterThan(0);
      expect(mobile?.count ?? 0, `${game.id} mobile tests`).toBeGreaterThan(0);
      expect(webkit?.count ?? 0, `${game.id} webkit tests`).toBeGreaterThan(0);

      const desktopSource = read(game.desktop);
      expect(
        desktopSource,
        `${game.desktop} should import its shared helper`,
      ).toContain(`from './${baseName(game.helper).replace(/\.ts$/, '')}'`);
      expect(desktopSource, `${game.desktop} should declare Playwright cases`).toMatch(
        /\btest\(/,
      );

      const helperSource = read(game.helper);
      expect(
        helperSource,
        `${game.helper} should open the Canvas 2D ${game.boardTestId} canvas`,
      ).toContain(`[data-testid="${game.boardTestId}"] canvas`);

      const sharedSource = read(game.shared);
      expect(
        sharedSource,
        `${game.shared} should export the shared phone define`,
      ).toContain(`export function ${game.define}(`);
      expect(
        sharedSource,
        `${game.shared} should open the game through ${game.openHelper}`,
      ).toContain(`${game.openHelper}(page`);
      expect(
        sharedSource,
        `${game.shared} should declare Playwright cases`,
      ).toMatch(/\btest\(/);

      for (const wrapper of [game.mobile, game.webkit]) {
        const wrapperSource = read(wrapper);
        expect(
          wrapperSource,
          `${wrapper} should import the shared phone module`,
        ).toContain(`from './${baseName(game.shared).replace(/\.ts$/, '')}'`);
        expect(wrapperSource, `${wrapper} should call ${game.define}`).toContain(
          `${game.define}();`,
        );
        // Chromium mobile and WebKit must be pure wiring entries so the shared
        // assertions cannot drift into separate copies.
        expect(
          wrapperSource,
          `${wrapper} should not duplicate or skip shared phone cases`,
        ).not.toMatch(/\btest\s*[.(]/);
      }
    }
  });

  it('runs the snake Canvas 2D pixel guard on all three projects', () => {
    const shared = read('tests/e2e/snake-pixels.ts');
    expect(shared).toContain('export function defineSnakePixelCases(');
    expect(shared).toMatch(/\btest\(/);
    for (const entry of SNAKE_PIXEL_ENTRIES) {
      const listed = listedTests(manifest, entry.path);
      expect(listed, `${entry.path} is missing from the manifest`).not.toBeNull();
      expect(listed?.project, `${entry.path} project`).toBe(entry.project);
      expect(listed?.count ?? 0, `${entry.path} test count`).toBeGreaterThan(0);
      const source = read(entry.path);
      expect(source, `${entry.path} should import the shared pixel module`).toContain(
        "from './snake-pixels'",
      );
      expect(source, `${entry.path} should call defineSnakePixelCases`).toContain(
        'defineSnakePixelCases();',
      );
      expect(source, `${entry.path} should not copy pixel cases`).not.toMatch(
        /\btest\s*[.(]/,
      );
    }
  });

  it('runs hub routing and the blank canvas example on all three projects', () => {
    for (const entry of FRAMEWORK_ENTRIES) {
      const listed = listedTests(manifest, entry.path);
      expect(listed, `${entry.path} is missing from the manifest`).not.toBeNull();
      expect(listed?.project, `${entry.path} project`).toBe(entry.project);
      expect(listed?.count ?? 0, `${entry.path} test count`).toBeGreaterThan(0);
    }

    const desktop = read('tests/e2e/framework.spec.ts');
    expect(desktop, 'desktop framework spec should cover hub and routing').toContain(
      "test.describe('hub and routing'",
    );
    expect(desktop, 'desktop framework spec should cover the blank canvas').toContain(
      "test.describe('blank canvas game'",
    );
    expect(desktop, 'desktop blank canvas cases should open #/games/blank').toContain(
      'openBlankGame(page)',
    );
    expect(desktop, 'desktop hub case should show the blank card').toContain(
      'game-card-blank',
    );

    const shared = read(FRAMEWORK_SHARED);
    expect(shared, 'shared framework module should export its define').toContain(
      `export function ${FRAMEWORK_DEFINE}(`,
    );
    expect(shared, 'shared framework module should cover the blank canvas').toContain(
      'openBlankGame(page)',
    );
    expect(shared, 'shared framework module should exercise the blank canvas tap').toContain(
      'page.touchscreen.tap(',
    );
    expect(shared, 'shared framework module should cover the hub blank card').toContain(
      'game-card-blank',
    );
    expect(shared, 'shared framework module should cover the lobby at 320x640').toContain(
      'width: 320, height: 640',
    );
    expect(shared, 'shared framework module should declare Playwright cases').toMatch(
      /\btest\(/,
    );

    for (const wrapper of [
      'tests/e2e/framework.mobile.spec.ts',
      'tests/e2e/framework.mobile.webkit.spec.ts',
    ]) {
      const source = read(wrapper);
      expect(source, `${wrapper} should import the shared framework module`).toContain(
        `from './${baseName(FRAMEWORK_SHARED).replace(/\.ts$/, '')}'`,
      );
      expect(source, `${wrapper} should call ${FRAMEWORK_DEFINE}`).toContain(
        `${FRAMEWORK_DEFINE}();`,
      );
      expect(source, `${wrapper} should not duplicate framework cases`).not.toMatch(
        /\btest\s*[.(]/,
      );
    }

    const fixtures = read('tests/e2e/fixtures.ts');
    expect(fixtures, 'openBlankGame should target the blank example route').toContain(
      "'/#/games/blank'",
    );
  });

  it('has no declared skip/fixme annotation in the Playwright manifest', () => {
    for (const [entry, details] of Object.entries(manifest)) {
      const forbidden = details.annotations.filter(
        (annotation) => annotation === 'skip' || annotation === 'fixme',
      );
      expect(
        forbidden,
        `${entry} must not declare skip/fixme annotations`,
      ).toEqual([]);
    }
  });
});

describe('#1208 e2e skip contract', () => {
  it('allows only the dormant save-transfer seam and no other committed skip', () => {
    const sources = e2eSourceFiles();
    expect(skipContractViolations(sources)).toEqual([]);

    // The single parameterised skip in achievements-cases is dormant: every
    // entry calls defineAchievementCases() without a skip reason.
    const achievementCalls = sources.flatMap(({ path, source }) =>
      callArguments(source, ACHIEVEMENTS_DEFINE).map((argumentsText) => ({
        path,
        argumentsText,
      })),
    );
    expect(achievementCalls.length).toBeGreaterThanOrEqual(3);
    expect(achievementCalls.filter((call) => call.argumentsText !== '')).toEqual([]);

    const dormant = read(DORMANT_SKIP_PATH);
    expect(dormant, 'the dormant skip must keep its explicit reason guard').toContain(
      'if (saveTransferSkipReason !== undefined) {',
    );
    expect(dormant, 'the dormant skip must pass an explicit reason').toContain(
      DORMANT_SKIP_LINE,
    );
  });

  it('rejects new skip, fixme and only directives', () => {
    expect(
      skipContractViolations([
        { path: 'tests/e2e/example.spec.ts', source: "test('a', () => {});\n" },
      ]),
    ).toEqual([]);
    expect(
      skipContractViolations([
        {
          path: 'tests/e2e/example.spec.ts',
          source: "test('a', () => {});\ntest.skip(true, 'flaky');\n",
        },
      ]),
    ).toEqual([
      expect.stringContaining('tests/e2e/example.spec.ts:2: skip must not be added'),
    ]);
    expect(
      skipContractViolations([
        {
          path: 'tests/e2e/example.spec.ts',
          source: "test.fixme('a', () => {});\n",
        },
      ]),
    ).toEqual([expect.stringContaining('forbidden test.fixme directive')]);
    expect(
      skipContractViolations([
        {
          path: 'tests/e2e/example.spec.ts',
          source: "test.only('a', () => {});\n",
        },
      ]),
    ).toEqual([expect.stringContaining('forbidden test.only directive')]);
  });

  it('requires a concrete WebKit download/file API reason for a WebKit skip', () => {
    const valid = skipContractViolations([
      {
        path: 'tests/e2e/save-transfer.mobile.webkit.spec.ts',
        source:
          "test.skip(true, 'WebKit 下载 API 受限，真实 Safari 需人工验收');\n",
      },
    ]);
    expect(valid).toEqual([]);

    const missingReason = skipContractViolations([
      {
        path: 'tests/e2e/save-transfer.mobile.webkit.spec.ts',
        source: 'test.skip(true);\n',
      },
    ]);
    expect(missingReason).toEqual([
      expect.stringContaining('skip must not be added'),
    ]);

    const vagueReason = skipContractViolations([
      {
        path: 'tests/e2e/save-transfer.mobile.webkit.spec.ts',
        source: "test.skip(true, 'flaky on this runner');\n",
      },
    ]);
    expect(vagueReason).toEqual([
      expect.stringContaining('skip must not be added'),
    ]);

    const nonWebkitFile = skipContractViolations([
      {
        path: 'tests/e2e/save-transfer.spec.ts',
        source:
          "test.skip(true, 'WebKit 下载 API 受限，真实 Safari 需人工验收');\n",
      },
    ]);
    expect(nonWebkitFile).toEqual([
      expect.stringContaining('skip must not be added'),
    ]);
  });
});
