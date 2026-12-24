import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Cross-game structural guard for the #1205 Canvas 2D migration of Tetris and
 * Breakout. Behaviour lives in each game's `scene.test.ts` / view test and in
 * `capture-breakout-determinism.test.ts`; this file pins the promises that span
 * both games and the repository docs: no runtime Phaser references, dynamic-only
 * runtime / scene loading in the views, the required unit tests, README scene
 * wording, and both Before/After evidence sets checked against their reports.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');

const GAMES = ['tetris', 'breakout'] as const;

const VIEW_FILES = {
  tetris: 'tetris-view.ts',
  breakout: 'view.ts',
} as const;

const REQUIRED_TESTS = [
  'src/games/tetris/scene.test.ts',
  'src/games/tetris/tetris-view.test.ts',
  'src/games/tetris/challenge-start.test.ts',
  'src/games/breakout/scene.test.ts',
  'src/games/breakout/view.test.ts',
  'src/games/breakout/challenge-start.test.ts',
  'tests/unit/capture-breakout-determinism.test.ts',
] as const;

const EVIDENCE_DIRS = [
  { dir: 'evidence/plan-1205-tetris', game: 'tetris' },
  { dir: 'evidence/plan-1205-breakout', game: 'breakout' },
] as const;

const BASELINE_COMMIT = '7f7b5f48261f056ba88a036d28245869d42e75e0';
/** Main-reachable baseline the After tree starts from; the patch restores it. */
const AFTER_COMMIT = 'b094ad8b5ebeda075040e07c5c4894f447e91b05';
const HISTORICAL_MIGRATED_COMMIT =
  '646bacb3c90ca3e4ce8030b0c5385f2d9ceb71b0';
const BEFORE_TREE_SHA256 =
  'ce40a340f61e8a78cd035aba83c4e9133c077a3e9b3eeefb05e1f27a8ca0e5a4';
const AFTER_TREE_SHA256 =
  '2e76b36c0d53928f208109d932423f680a8aeb6baf15579c40235cdc98e24025';
const AFTER_PATCH_SHA256 =
  '9ad1fa0119593facb3e0a5578319af6aae4ab614e6024732ba42575c216b16cf';
const TREE_FILE_COUNT = 152;
const VIEWPORTS = ['1440x1000', '320x640'] as const;
const PNG_SIGNATURE = '89504e470d0a1a0a';

const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };

/**
 * Explicit budgets for the heavy guards below. The README pin case runs
 * several synchronous git spawns per pin through the shared reachability
 * helper, and the evidence case reads and hashes every Before/After
 * screenshot; either can overrun Vitest's 5s default on a loaded host. The
 * git child timeouts are unchanged; these only relax how long the cases wait.
 */
const README_PIN_CASE_TIMEOUT_MS = 60_000;
const EVIDENCE_CASE_TIMEOUT_MS = 30_000;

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

function archiveIsLocal(commit: string): boolean {
  if (!gitSucceeds(['cat-file', '-e', `${commit}^{commit}`])) {
    return false;
  }
  return (
    spawnSync('git', ['archive', '--format=tar', commit], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

/**
 * `git archive` parity needs every pinned baseline reachable from `origin/main`,
 * its object present and `git archive` able to expand it without a lazy fetch.
 * Unknown verdicts (shallow clone, missing ref or object) or a partial clone
 * missing blobs skip this check instead of failing on history the checkout
 * cannot inspect; a real unreachable pin is reported by the reachability guard.
 */
const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  [BASELINE_COMMIT, AFTER_COMMIT].every(
    (commit) =>
      checkEvidenceReproPin(commit, { root: ROOT }).status === 'reachable' &&
      archiveIsLocal(commit),
  );

interface EvidenceCapture {
  phase?: string;
  viewport?: string;
  file?: string;
  width?: number;
  height?: number;
  sha256?: string;
  status?: string;
  overlayVisible?: boolean;
  overflow?: number;
  canvas?: { width?: number; height?: number };
}

interface EvidenceReport {
  beforeCommit?: { commit?: string; sha256?: string; fileCount?: number };
  afterCommit?: {
    commit?: string;
    sha256?: string;
    fileCount?: number;
    patch?: string;
  };
  scenario?: { state?: string; theme?: string; reducedMotion?: string };
  captures?: EvidenceCapture[];
}

function gameDir(game: (typeof GAMES)[number]): string {
  return join(ROOT, 'src', 'games', game);
}

/** Drop comments so a commented-out import cannot satisfy the guard. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function readGameFile(game: (typeof GAMES)[number], file: string): string {
  return readFileSync(join(gameDir(game), file), 'utf8');
}

function gameSourceFiles(game: (typeof GAMES)[number]): string[] {
  return readdirSync(gameDir(game))
    .filter((name) => name.endsWith('.ts'))
    .sort();
}

/** The README directory tree, which lists every game's committed files. */
function readmeDirectoryTree(source: string): string {
  const start = source.indexOf('## 目录结构');
  const fenceStart = source.indexOf('```text\n', start);
  const fenceEnd = source.indexOf('```', fenceStart + '```text\n'.length);
  if (start < 0 || fenceStart < 0 || fenceEnd < 0) {
    throw new Error('README.md is missing the 目录结构 text fence');
  }
  return source.slice(fenceStart + '```text\n'.length, fenceEnd);
}

/** The indented block of one game directory inside the README tree. */
function readmeGameBlock(tree: string, game: string): string {
  const lines = tree.split('\n');
  const start = lines.findIndex((line) =>
    new RegExp(`^\\s+${game}/\\s*$`).test(line),
  );
  if (start < 0) {
    throw new Error(`README.md 目录结构缺少 ${game}/`);
  }
  const indent = (lines[start] ?? '').match(/^\s*/)?.[0].length ?? 0;
  let end = start + 1;
  for (; end < lines.length; end += 1) {
    const line = lines[end] ?? '';
    if (line.trim() === '') {
      continue;
    }
    const lineIndent = line.match(/^\s*/)?.[0].length ?? 0;
    if (lineIndent <= indent) {
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

describe('Canvas 2D migration structure for Tetris and Breakout (#1205)', () => {
  it('keeps every game source free of Phaser imports and legacy adapter references', () => {
    for (const game of GAMES) {
      for (const file of gameSourceFiles(game)) {
        const source = stripComments(readGameFile(game, file));
        expect(source, `${game}/${file}`).not.toMatch(
          /(?:from|import|require\()\s*\(?\s*['"]phaser['"]/,
        );
        if (file.endsWith('.test.ts')) {
          continue;
        }
        expect(source, `${game}/${file}`).not.toContain('phaser2d');
        expect(source, `${game}/${file}`).not.toContain('createPhaser2DGame');
        expect(source, `${game}/${file}`).not.toMatch(/\bPhaser\./);
      }
    }
  });

  it('loads only the Canvas 2D runtime and its scene dynamically from both views', () => {
    for (const game of GAMES) {
      const source = stripComments(readGameFile(game, VIEW_FILES[game]));
      const dynamicImports = [
        ...source.matchAll(/(?<!typeof )import\(\s*['"]([^'"]+)['"]\s*\)/g),
      ].map((match) => match[1]);
      expect(dynamicImports, `${game}/${VIEW_FILES[game]}`).toHaveLength(2);
      expect(
        new Set(dynamicImports),
        `${game}/${VIEW_FILES[game]}`,
      ).toEqual(new Set(['../../engine/canvas2d', './scene']));

      const staticValueImports = [
        ...source.matchAll(/^import\s+(?!type\b)[^;]+from\s+['"]([^'"]+)['"]/gm),
      ].map((match) => match[1]);
      expect(staticValueImports, `${game}/${VIEW_FILES[game]}`).not.toContain(
        '../../engine/canvas2d',
      );
      expect(staticValueImports, `${game}/${VIEW_FILES[game]}`).not.toContain(
        './scene',
      );
      expect(source, `${game}/${VIEW_FILES[game]}`).not.toMatch(
        /^\s*import\s+['"](?:\.\.\/\.\.\/engine\/canvas2d|\.\/scene)['"]/m,
      );
      expect(source, `${game}/${VIEW_FILES[game]}`).not.toMatch(
        /^\s*export\s+(?!type\b)[^;\n]*from\s+['"](?:\.\.\/\.\.\/engine\/canvas2d|\.\/scene)['"]/m,
      );
    }
  });

  it('keeps the scene, view, challenge-start and breakout determinism unit tests', () => {
    for (const file of REQUIRED_TESTS) {
      const path = join(ROOT, file);
      expect(existsSync(path), file).toBe(true);
      expect(statSync(path).size, file).toBeGreaterThan(0);
    }
  });

  it('does not add skip markers to the migrated game or breakout determinism tests', () => {
    const guarded = [
      ...gameSourceFiles('tetris').map((file) => join('src/games/tetris', file)),
      ...gameSourceFiles('breakout').map((file) => join('src/games/breakout', file)),
      'tests/unit/capture-breakout-determinism.test.ts',
    ];
    for (const file of guarded) {
      const source = stripComments(readFileSync(join(ROOT, file), 'utf8'));
      expect(source, file).not.toMatch(
        /\b(?:describe|it|test)\.(?:skip|skipIf|todo|only)\b/,
      );
    }
  });

  it('no longer describes the Tetris or Breakout scene as Phaser in the README tree', () => {
    const tree = readmeDirectoryTree(README);
    for (const game of GAMES) {
      const block = readmeGameBlock(tree, game);
      expect(block, `${game}/ tree block`).toContain('scene.ts');
      expect(block, `${game}/ tree block`).toContain('Canvas 2D');
      expect(block, `${game}/ tree block`).not.toMatch(/Phaser/i);
    }
  });

  it('marks the old Phaser adapter removed after both games moved to Canvas 2D', () => {
    const lines = README.split('\n').filter((line) => line.includes('旧 Phaser 适配层'));
    expect(lines.length).toBeGreaterThan(0);
    const adapterLine = lines.find((line) => line.includes('已移除'));
    expect(adapterLine, 'README 已知限制应在同一条里说明旧 Phaser 适配层已移除').toBeDefined();
    expect(adapterLine).toContain('俄罗斯方块');
    expect(adapterLine).toContain('打砖块');
    expect(adapterLine).toContain('Canvas 2D');
    expect(adapterLine).not.toContain('仍共用 Phaser 适配层');
  });

  it('commits complete Before/After evidence for both Tetris and Breakout', { timeout: EVIDENCE_CASE_TIMEOUT_MS }, () => {
    for (const { dir, game } of EVIDENCE_DIRS) {
      for (const suffix of [
        'ready-1440x1000.png',
        'ready-320x640.png',
      ] as const) {
        for (const phase of ['before', 'after'] as const) {
          const relative = join(dir, `${phase}-${game}-${suffix}`);
          const path = join(ROOT, relative);
          expect(existsSync(path), relative).toBe(true);
          const bytes = readFileSync(path);
          expect(bytes.subarray(0, 8).toString('hex'), relative).toBe(PNG_SIGNATURE);
          expect(bytes.length, relative).toBeGreaterThan(10_000);
        }
      }

      const plainFiles = [
        join(dir, 'README.md'),
        join(dir, 'capture.mjs'),
        join(dir, 'capture-report.json'),
      ];
      for (const relative of plainFiles) {
        const path = join(ROOT, relative);
        expect(existsSync(path), relative).toBe(true);
        expect(statSync(path).size, relative).toBeGreaterThan(0);
      }

      const report = JSON.parse(
        readFileSync(join(ROOT, dir, 'capture-report.json'), 'utf8'),
      ) as EvidenceReport;
      const script = readFileSync(join(ROOT, dir, 'capture.mjs'), 'utf8');
      const readme = readFileSync(join(ROOT, dir, 'README.md'), 'utf8');

      expect(report.beforeCommit?.commit, `${dir} before commit`).toBe(BASELINE_COMMIT);
      expect(report.beforeCommit?.sha256, `${dir} before tree`).toMatch(/^[0-9a-f]{64}$/);
      expect(report.afterCommit?.commit, `${dir} after commit`).toBe(AFTER_COMMIT);
      expect(report.afterCommit?.sha256, `${dir} after tree`).toMatch(/^[0-9a-f]{64}$/);
      expect(script, `${dir} script pins the before commit`).toContain(
        report.beforeCommit?.commit ?? '',
      );
      expect(script, `${dir} script pins the after commit`).toContain(
        report.afterCommit?.commit ?? '',
      );
      expect(script, `${dir} script pins the before tree digest`).toContain(
        report.beforeCommit?.sha256 ?? '',
      );
      expect(script, `${dir} script pins the after tree digest`).toContain(
        report.afterCommit?.sha256 ?? '',
      );
      expect(report.afterCommit?.sha256, `${dir} after tree`).toBe(
        AFTER_TREE_SHA256,
      );
      expect(report.beforeCommit?.sha256, `${dir} before tree`).toBe(
        BEFORE_TREE_SHA256,
      );
      expect(report.afterCommit?.patch, `${dir} after patch`).toBe(
        `evidence/plan-1205-${game}/after-product.patch`,
      );
      expect(readme, `${dir} README pins both commits and tree digests`).toContain(
        report.beforeCommit?.commit ?? '',
      );
      expect(readme, `${dir} README pins both commits and tree digests`).toContain(
        report.afterCommit?.commit ?? '',
      );
      expect(readme, `${dir} README pins both tree digests`).toContain(
        report.beforeCommit?.sha256 ?? '',
      );
      expect(readme, `${dir} README pins both tree digests`).toContain(
        report.afterCommit?.sha256 ?? '',
      );
      expect(report.scenario?.state, `${dir} scenario state`).toBe('READY');
      expect(report.scenario?.theme, `${dir} scenario theme`).toBe('dark');
      expect(report.scenario?.reducedMotion, `${dir} scenario motion`).toBe('reduce');

      const captures = report.captures ?? [];
      expect(captures, dir).toHaveLength(4);
      for (const phase of ['before', 'after']) {
        for (const viewport of VIEWPORTS) {
          const label = `${dir} ${phase} ${viewport}`;
          const capture = captures.find(
            (entry) => entry.phase === phase && entry.viewport === viewport,
          );
          expect(capture, label).toBeDefined();
          const expectedFile = `${dir}/${phase}-${game}-ready-${viewport}.png`;
          expect(capture?.file, label).toBe(expectedFile);
          const path = join(ROOT, expectedFile);
          expect(existsSync(path), label).toBe(true);
          expect(capture?.sha256, label).toMatch(/^[0-9a-f]{64}$/);
          expect(readme, `${dir} README records ${expectedFile}`).toContain(
            expectedFile.split('/').pop() ?? '',
          );
          expect(readme, `${dir} README records the sha256 for ${expectedFile}`).toContain(
            capture?.sha256 ?? '',
          );
          expect(capture?.status, label).toBe('待开始');
          expect(capture?.overlayVisible, label).toBe(true);
          expect(capture?.overflow ?? 99, label).toBeLessThanOrEqual(1);
          expect(capture?.canvas?.width ?? 0, label).toBeGreaterThan(0);
          expect(capture?.canvas?.height ?? 0, label).toBeGreaterThan(0);

          const bytes = readFileSync(path);
          const [viewportWidth, viewportHeight] = viewport.split('x').map(Number);
          const width = bytes.readUInt32BE(16);
          const height = bytes.readUInt32BE(20);
          expect([1, 2], `${label} pixel scale`).toContain(width / (viewportWidth ?? 1));
          expect(height, `${label} height`).toBe((viewportHeight ?? 1) * (width / (viewportWidth ?? 1)));
          expect(width, `${label} report width`).toBe(capture?.width);
          expect(height, `${label} report height`).toBe(capture?.height);
          expect(
            createHash('sha256').update(bytes).digest('hex'),
            `${label} sha256`,
          ).toBe(capture?.sha256);
        }
      }
    }
  });
});

describe('Canvas 2D migration evidence provenance (#1205)', () => {
  for (const { dir, game } of EVIDENCE_DIRS) {
    const readme = readFileSync(join(ROOT, dir, 'README.md'), 'utf8');
    const script = readFileSync(join(ROOT, dir, 'capture.mjs'), 'utf8');
    const report = JSON.parse(
      readFileSync(join(ROOT, dir, 'capture-report.json'), 'utf8'),
    ) as EvidenceReport;
    const patchPath = `evidence/plan-1205-${game}/after-product.patch`;

    it(
      `${dir}: keeps every README pin reachable from origin/main`,
      { timeout: README_PIN_CASE_TIMEOUT_MS },
      () => {
        const extracted = extractEvidenceReproPins(readme);
        expect(extracted.map((pin) => pin.commit).sort()).toEqual(
          [BASELINE_COMMIT, AFTER_COMMIT].sort(),
        );
        const summary = assertEvidenceReproPinsReachable(
          [
            ...extracted,
            { commit: BASELINE_COMMIT, short: BASELINE_COMMIT.slice(0, 8) },
            { commit: AFTER_COMMIT, short: AFTER_COMMIT.slice(0, 8) },
          ],
          { root: ROOT },
        );
        expect(summary.checked.length + summary.skipped.length).toBeGreaterThanOrEqual(
          2,
        );
        expect(readme).not.toContain(`git archive ${HISTORICAL_MIGRATED_COMMIT}`);
        expect(readme).not.toContain(`--after-commit ${HISTORICAL_MIGRATED_COMMIT}`);
        expect(readme).toContain(patchPath);
        expect(readme).toContain(AFTER_PATCH_SHA256);
        expect(readme).toContain(`git apply --directory=.plan/plan-1205-${game}-after`);
        expect(script).toContain(`const AFTER_COMMIT = '${AFTER_COMMIT}';`);
        expect(script).toContain(`const AFTER_PATCH = \`\${EVIDENCE_DIR}/after-product.patch\`;`);
        expect(report.beforeCommit?.commit).toBe(BASELINE_COMMIT);
        expect(report.beforeCommit?.sha256).toBe(BEFORE_TREE_SHA256);
        expect(report.beforeCommit?.fileCount).toBe(TREE_FILE_COUNT);
        expect(report.afterCommit?.commit).toBe(AFTER_COMMIT);
        expect(report.afterCommit?.sha256).toBe(AFTER_TREE_SHA256);
        expect(report.afterCommit?.fileCount).toBe(TREE_FILE_COUNT);
        expect(report.afterCommit?.patch).toBe(patchPath);
      },
    );

    it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
      `${dir}: rebuilds the pinned product trees from origin/main and the patch`,
      () => {
        const patchFile = join(ROOT, patchPath);
        expect(
          createHash('sha256').update(readFileSync(patchFile)).digest('hex'),
          `${dir} patch sha256`,
        ).toBe(AFTER_PATCH_SHA256);
        for (const [lane, commit, patch, expectedSha] of [
          ['before', BASELINE_COMMIT, null, BEFORE_TREE_SHA256],
          ['after', AFTER_COMMIT, patchPath, AFTER_TREE_SHA256],
        ] as const) {
          const root = mkdtempSync(join(tmpdir(), `plan-1205-${game}-${lane}-`));
          try {
            const extracted = spawnSync(
              'sh',
              ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
              {
                cwd: ROOT,
                encoding: 'utf8',
                timeout: 120_000,
                env: GIT_ENV,
              },
            );
            expect(
              extracted.status,
              `${dir} ${lane} git archive ${commit} failed: ${extracted.stderr ?? ''}`,
            ).toBe(0);
            if (patch !== null) {
              const applied = spawnSync('git', ['apply', join(ROOT, patch)], {
                cwd: root,
                encoding: 'utf8',
                timeout: 120_000,
                env: GIT_ENV,
              });
              expect(
                applied.status,
                `${dir} ${lane} git apply ${patch} failed: ${applied.stderr ?? ''}`,
              ).toBe(0);
            }
            const tree = computeProductTreeDigest(root);
            expect(tree.sha256, `${dir} ${lane} product tree`).toBe(expectedSha);
            expect(
              Object.keys(tree.files),
              `${dir} ${lane} product file count`,
            ).toHaveLength(TREE_FILE_COUNT);
          } finally {
            rmSync(root, { recursive: true, force: true });
          }
        }
      },
      120_000,
    );
  }
});
