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
 * Cross-game structural guard for the #1204 Canvas 2D migration of 2048 and
 * snake. Behaviour lives in each game's `scene.test.ts` / view test; this file
 * pins the promises that span both games and the repository docs: no runtime
 * Phaser references, dynamic-only runtime / scene loading in the views, the
 * required unit tests, README wording, and both Before/After evidence sets.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');

const GAMES = ['2048', 'snake'] as const;

const VIEW_FILES = {
  '2048': 'view.ts',
  snake: 'snake-view.ts',
} as const;

const REQUIRED_TESTS = [
  'src/games/2048/scene.test.ts',
  'src/games/2048/view.test.ts',
  'src/games/2048/challenge-start.test.ts',
  'src/games/snake/scene.test.ts',
  'src/games/snake/snake-view.test.ts',
  'src/games/snake/challenge-start.test.ts',
] as const;

const EVIDENCE_DIRS = [
  { dir: 'evidence/plan-1204-2048', game: '2048' },
  { dir: 'evidence/plan-1204-snake', game: 'snake' },
] as const;

const BASELINE_COMMIT = '56fc6fbc4a431f4598515e7ac54448d291200dde';
const BASELINE_TREE_SHA256 =
  'b64757f33eb2b6b3265038c27299b22c12a76faa73292a13fa57c534da3bce9f';

const EVIDENCE_PINS: Record<
  (typeof EVIDENCE_DIRS)[number]['dir'],
  {
    readonly beforeCommit: string;
    readonly beforeTreeSha256: string;
    readonly afterCommit: string;
    readonly afterTreeSha256: string;
    readonly afterPatch: string | null;
    readonly afterPatchSha256: string | null;
    readonly historicalAfterCommit: string;
    readonly treeFileCount: number;
  }
> = {
  'evidence/plan-1204-2048': {
    beforeCommit: BASELINE_COMMIT,
    beforeTreeSha256: BASELINE_TREE_SHA256,
    afterCommit: BASELINE_COMMIT,
    afterTreeSha256:
      'aae92271f0fe092da53f302434901b13078a1fc5915cc645f93e1b6f3c411ab6',
    afterPatch: 'evidence/plan-1204-2048/after-product.patch',
    afterPatchSha256:
      'b4098c000b954aa63066944fdcd663e57809142f3a1f5a8e102702351199882d',
    historicalAfterCommit: '0cded1201b4ddfee3427a4ff073f877bc77730fa',
    treeFileCount: 152,
  },
  'evidence/plan-1204-snake': {
    beforeCommit: BASELINE_COMMIT,
    beforeTreeSha256: BASELINE_TREE_SHA256,
    afterCommit: '812dced86986193f8c273239f58b270cad813c0d',
    afterTreeSha256:
      'b189b1c19e3e1f8997a9db59c75fd70bf1d299035ef1b46d515da548ad7aff51',
    afterPatch: 'evidence/plan-1204-snake/after-product.patch',
    afterPatchSha256:
      '9332d3a484676672e84aaaa7c5d3fd112afd2138d3c8d16cd22432929bf020ed',
    historicalAfterCommit: '7ee4c9bb4c88c28ecbb2313ceb545e62a277594c',
    treeFileCount: 152,
  },
};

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
  Object.values(EVIDENCE_PINS).every((pins) =>
    [pins.beforeCommit, pins.afterCommit].every(
      (commit) =>
        checkEvidenceReproPin(commit, { root: ROOT }).status === 'reachable' &&
        archiveIsLocal(commit),
    ),
  );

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

describe('Canvas 2D migration structure for 2048 and snake (#1204)', () => {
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
        ...source.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g),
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
    }
  });

  it('keeps the scene, view and challenge-start unit tests for both games', () => {
    for (const file of REQUIRED_TESTS) {
      const path = join(ROOT, file);
      expect(existsSync(path), file).toBe(true);
      expect(statSync(path).size, file).toBeGreaterThan(0);
    }
  });

  it('no longer describes the snake or 2048 scene as Phaser in the README tree', () => {
    const tree = readmeDirectoryTree(README);
    for (const game of GAMES) {
      const block = readmeGameBlock(tree, game);
      expect(block, `${game}/ tree block`).toContain('scene.ts');
      expect(block, `${game}/ tree block`).not.toMatch(/Phaser/i);
    }
  });

  it('marks the README Phaser adapter as removed after all 2D games migrated', () => {
    const lines = README.split('\n').filter((line) => line.includes('旧 Phaser 适配层'));
    expect(lines.length).toBeGreaterThan(0);
    const adapterLine = lines.find((line) => line.includes('已移除'));
    expect(adapterLine, 'README 已知限制应在同一条里说明旧 Phaser 适配层已移除').toBeDefined();
    expect(adapterLine).toContain('俄罗斯方块');
    expect(adapterLine).toContain('打砖块');
    expect(adapterLine).toContain('Canvas 2D');
    expect(adapterLine).not.toContain('仍共用 Phaser 适配层');
    expect(adapterLine).not.toContain('其余 2D 游戏');
  });

  it('commits complete Before/After evidence for both 2048 and snake', { timeout: EVIDENCE_CASE_TIMEOUT_MS }, () => {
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
      ) as {
        baselineCommit?: string;
        afterCommit?: string | { commit?: string; sha256?: string; fileCount?: number; patch?: string };
        afterPatch?: string;
        provenance?: {
          before?: { commit?: string; sha256?: string; fileCount?: number };
          after?: { commit?: string; sha256?: string; fileCount?: number; patch?: string };
          historicalAfterCommit?: string;
        };
        captures?: Array<{ phase?: string; viewport?: string; file?: string; sha256?: string }>;
      };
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

          const bytes = readFileSync(path);
          const [viewportWidth, viewportHeight] = viewport.split('x').map(Number);
          const width = bytes.readUInt32BE(16);
          const height = bytes.readUInt32BE(20);
          const scale = width / (viewportWidth ?? 1);
          expect([1, 2], `${label} pixel scale`).toContain(scale);
          expect(height, `${label} height`).toBe((viewportHeight ?? 1) * scale);
          expect(
            createHash('sha256').update(bytes).digest('hex'),
            `${label} sha256`,
          ).toBe(capture?.sha256);
        }
      }
    }
  });
});

describe('Canvas 2D migration evidence provenance (#1204)', () => {
  for (const { dir, game } of EVIDENCE_DIRS) {
    const pins = EVIDENCE_PINS[dir];
    const readme = readFileSync(join(ROOT, dir, 'README.md'), 'utf8');
    const script = readFileSync(join(ROOT, dir, 'capture.mjs'), 'utf8');
    const report = JSON.parse(
      readFileSync(join(ROOT, dir, 'capture-report.json'), 'utf8'),
    ) as {
      baselineCommit?: string;
      afterCommit?: string | { commit?: string; sha256?: string; fileCount?: number; patch?: string };
      afterPatch?: string;
      provenance?: {
        before?: { commit?: string; sha256?: string; fileCount?: number };
        after?: { commit?: string; sha256?: string; fileCount?: number; patch?: string };
        historicalAfterCommit?: string;
      };
    };

    it(
      `${dir}: keeps every README pin reachable from origin/main`,
      { timeout: README_PIN_CASE_TIMEOUT_MS },
      () => {
        const extracted = extractEvidenceReproPins(readme);
        const expectedPins = Array.from(
          new Set([pins.beforeCommit, pins.afterCommit]),
        );
        expect(extracted.map((pin) => pin.commit).sort()).toEqual(
          [...expectedPins].sort(),
        );
        const summary = assertEvidenceReproPinsReachable(
          [
            ...extracted,
            { commit: pins.beforeCommit, short: pins.beforeCommit.slice(0, 8) },
            { commit: pins.afterCommit, short: pins.afterCommit.slice(0, 8) },
          ],
          { root: ROOT },
        );
        expect(summary.checked.length + summary.skipped.length).toBeGreaterThanOrEqual(
          expectedPins.length,
        );
        expect(readme).not.toContain(`git archive ${pins.historicalAfterCommit}`);
        expect(readme).not.toContain(`--after-commit ${pins.historicalAfterCommit}`);
        expect(readme, 'README records the patch path').toContain(
          pins.afterPatch ?? '',
        );
        expect(readme, 'README records the patch sha256').toContain(
          pins.afterPatchSha256 ?? '',
        );
      },
    );

    it(`${dir}: records the main-reachable pins in capture-report.json`, () => {
      if (dir === 'evidence/plan-1204-2048') {
        expect(report.baselineCommit).toBeUndefined();
        expect(report.afterCommit).toEqual({
          commit: pins.afterCommit,
          sha256: pins.afterTreeSha256,
          fileCount: pins.treeFileCount,
          patch: pins.afterPatch,
        });
        expect(report.provenance).toBeUndefined();
      } else {
        expect(report.baselineCommit).toBe(pins.beforeCommit);
        expect(report.afterCommit).toBe(pins.afterCommit);
        expect(report.afterPatch).toBe(pins.afterPatch);
        expect(report.provenance?.before).toEqual({
          commit: pins.beforeCommit,
          sha256: pins.beforeTreeSha256,
          fileCount: pins.treeFileCount,
        });
        expect(report.provenance?.after).toEqual({
          commit: pins.afterCommit,
          sha256: pins.afterTreeSha256,
          fileCount: pins.treeFileCount,
          patch: pins.afterPatch,
        });
        expect(report.provenance?.historicalAfterCommit).toBe(
          pins.historicalAfterCommit,
        );
      }
      expect(script, `${dir} capture pin`).toContain(
        `const ${game === 'snake' ? 'AFTER_BASELINE_COMMIT' : 'AFTER_COMMIT'} = '${pins.afterCommit}';`,
      );
    });

    it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
      `${dir}: rebuilds the pinned product trees from origin/main and the patch`,
      () => {
        const patchPath = join(ROOT, pins.afterPatch ?? '');
        expect(
          createHash('sha256').update(readFileSync(patchPath)).digest('hex'),
          `${dir} patch sha256`,
        ).toBe(pins.afterPatchSha256);
        for (const [lane, commit, patch, expectedSha] of [
          ['before', pins.beforeCommit, null, pins.beforeTreeSha256],
          ['after', pins.afterCommit, pins.afterPatch, pins.afterTreeSha256],
        ] as const) {
          const root = mkdtempSync(join(tmpdir(), `plan-1204-${game}-${lane}-`));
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
            ).toHaveLength(pins.treeFileCount);
          } finally {
            rmSync(root, { recursive: true, force: true });
          }
        }
      },
      120_000,
    );
  }
});

const SNAKE_CAPTURE_SCRIPT = join(ROOT, 'evidence/plan-1204-snake/capture.mjs');
const SNAKE_AFTER_COMMIT = EVIDENCE_PINS['evidence/plan-1204-snake'].afterCommit;

function runSnakeCaptureScript(
  env: NodeJS.ProcessEnv,
) {
  const result = spawnSync(
    process.execPath,
    [SNAKE_CAPTURE_SCRIPT, '--after-commit', SNAKE_AFTER_COMMIT],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: EVIDENCE_CASE_TIMEOUT_MS,
      env: { ...process.env, PREVIEW_PORT: '', ...env },
    },
  );
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

describe('Canvas 2D snake capture preview-port pair guard (#1204)', () => {
  it(
    'rejects an overflowing PREVIEW_PORT pair before tree checks and accepts 65534',
    { timeout: EVIDENCE_CASE_TIMEOUT_MS },
    () => {
      const temp = mkdtempSync(join(tmpdir(), 'plan-1204-snake-port-guard-'));
      try {
        const missingBefore = join(temp, 'missing-before');
        const missingAfter = join(temp, 'missing-after');
        const treeRoots = {
          BEFORE_ROOT: missingBefore,
          AFTER_ROOT: missingAfter,
        };

        const overflow = runSnakeCaptureScript({
          ...treeRoots,
          PREVIEW_PORT: '65535',
        });
        expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
        expect(overflow.stderr).toContain('PREVIEW_PORT');
        expect(overflow.stderr).toContain('paired port 65536');
        expect(overflow.stderr).toContain('1..65535');
        expect(
          overflow.stderr,
          '配对端口校验必须先于树检查',
        ).not.toContain('Missing baseline tree');
        expect(overflow.stderr).not.toContain('Missing After tree');
        expect(
          overflow.stdout,
          '失败必须发生在构建开始前',
        ).not.toContain('building');
        expect(overflow.stdout).not.toContain('Captured');

        const highestAcceptable = runSnakeCaptureScript({
          ...treeRoots,
          PREVIEW_PORT: '65534',
        });
        expect(highestAcceptable.status).toBe(1);
        expect(highestAcceptable.stderr).not.toContain('Invalid PREVIEW_PORT');
        // Reaching the tree check proves the 65534/65535 pair passed the port
        // guard; the deliberately missing tree stops before any build/preview.
        expect(
          highestAcceptable.stderr,
          '65534/65535 必须是可接受的最高配对',
        ).toContain('Missing baseline tree');
        expect(
          highestAcceptable.stdout,
          '失败必须发生在构建开始前',
        ).not.toContain('building');
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }

      const script = readFileSync(SNAKE_CAPTURE_SCRIPT, 'utf8');
      expect(script, '必须复用共享配对端口解析').toMatch(
        /const \{\s*port: beforePort,\s*pairedPort: afterPort\s*\} =\s*parsePreviewPortPair\(\s*process\.env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/,
      );
      expect(script, '必须移除单端口解析的导入').not.toMatch(
        /\bparsePreviewPort\b(?!Pair)/,
      );
      expect(script, '不能再用手工 +1 得到配对端口').not.toMatch(
        /beforePort\s*\+\s*1/,
      );
      // Both ports must keep flowing into the existing port probes and preview
      // starts.
      expect(script, 'Before 端口必须传入端口探测').toContain(
        'assertPortAvailable(beforePort',
      );
      expect(script, 'After 端口必须传入端口探测').toContain(
        'assertPortAvailable(afterPort',
      );
      expect(script, 'Before 端口必须传入预览启动').toContain(
        'captureTree(browser, beforeRoot, beforePort',
      );
      expect(script, 'After 端口必须传入预览启动').toContain(
        'captureTree(browser, afterRoot, afterPort',
      );

      const parseAt = script.indexOf('parsePreviewPortPair(');
      const beforeTreeAt = script.indexOf('const beforeTree = getBaselineTree();');
      const afterTreeAt = script.indexOf('const afterTree = getAfterTree();');
      const beforeBuildAt = script.indexOf('buildTree(beforeRoot');
      const afterBuildAt = script.indexOf('buildTree(afterRoot');
      const beforeProbeAt = script.indexOf('assertPortAvailable(beforePort');
      const afterProbeAt = script.indexOf('assertPortAvailable(afterPort');
      const mkdirAt = script.indexOf('mkdirSync(');
      const launchAt = script.indexOf("launchCaptureBrowser('chromium')");
      const beforePreviewAt = script.indexOf(
        'captureTree(browser, beforeRoot',
      );
      const afterPreviewAt = script.indexOf('captureTree(browser, afterRoot');
      const ordered = [
        beforeTreeAt,
        afterTreeAt,
        beforeBuildAt,
        afterBuildAt,
        beforeProbeAt,
        afterProbeAt,
        mkdirAt,
        launchAt,
        beforePreviewAt,
        afterPreviewAt,
      ];
      expect(parseAt, '必须调用配对端口解析器').toBeGreaterThanOrEqual(0);
      for (const position of ordered) {
        expect(position, '后续阶段调用必须存在').toBeGreaterThanOrEqual(0);
        expect(parseAt, '端口校验必须先于全部后续副作用').toBeLessThan(
          position,
        );
      }
    },
  );
});
