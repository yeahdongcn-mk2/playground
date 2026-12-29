import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  BUILD_SCRIPT_ROOTS,
  PRODUCT_TREE_COMMIT_PATTERN,
  PRODUCT_TREE_ROOTS,
  PRODUCT_TREE_SHA256_PATTERN,
  assertProductTree,
  assertRecordedCommit,
  computeProductTreeDigest,
  createProductTreeManifest,
  diffProductTree,
  digestProductTreeFiles,
  ensureProductTreeManifest,
  readProductTreeManifest,
} from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Contract guard for the shared product-tree provenance module (Issue #972).
 *
 * `evidence/plan-905/provenance.mjs` and `evidence/plan-814/provenance.mjs`
 * both reuse this implementation and only keep their own fixed commit / digest
 * constants. These tests pin the contract that makes that safe: a
 * deterministic digest over the product inputs, stable three-way diffs,
 * self-consistent manifests, rejected symlinked `.env*` build inputs, rejected
 * malformed commit labels and a CLI that generates and re-checks a manifest
 * without git.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI_PATH = join(ROOT, 'scripts', 'lib', 'product-tree-provenance.mjs');
const COMMIT = '1607a6b7359be575ca92d3f74ac52138bd096bbe';
const OTHER_COMMIT = 'f'.repeat(40);

/**
 * Explicit timeout for the cases that run the provenance CLI synchronously.
 *
 * runCli spawns the real Node CLI with its own 30s timeout. On a host running
 * several container CI jobs at once, Node startup can exceed Vitest's 5000ms
 * default even though the CLI exits normally. The case budget stays above the
 * child-process timeout so a genuinely hung child reports its own failure; the
 * file-level default covers every case, including the two runCli cases.
 * Assertions, case counts and the child-process timeout are unchanged.
 */
const PRODUCT_TREE_TEST_TIMEOUT_MS = 60_000;
vi.setConfig({ testTimeout: PRODUCT_TREE_TEST_TIMEOUT_MS });

const FIXTURE_FILES = {
  'index.html': '<!doctype html><title>provenance fixture</title>\n',
  'package.json': '{"name":"provenance-fixture","private":true}\n',
  'package-lock.json': '{"name":"provenance-fixture","lockfileVersion":3}\n',
  'tsconfig.json': '{"compilerOptions":{"strict":true}}\n',
  'vite.config.ts': 'export default {};\n',
  'public/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
  'src/app/main.ts': 'export const answer = 42;\n',
  'scripts/lib/pages-deploy.mjs': 'export const fixture = "pages-deploy";\n',
  'scripts/generate-pwa.mjs': 'export const fixture = "generate-pwa";\n',
  'scripts/lib/pwa-build.mjs': 'export const fixture = "pwa-build";\n',
  'scripts/pwa/sw-template.js': 'export const fixture = "sw-template";\n',
  'scripts/generate-playbook.ts': 'export const fixture = "generate-playbook";\n',
  'scripts/playbook/render.ts': 'export const fixture = "playbook-render";\n',
} as const;

interface ExpectedTree {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

interface CliResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function sha256Text(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function manifestOf(
  files: Readonly<Record<string, string>>,
): Record<string, string> {
  const manifest: Record<string, string> = {};
  for (const [file, content] of Object.entries(files)) {
    manifest[file] = sha256Text(content);
  }
  return manifest;
}

function expectedTreeOf(
  files: Readonly<Record<string, string>>,
): ExpectedTree {
  const manifest = manifestOf(files);
  return { sha256: digestProductTreeFiles(manifest), files: manifest };
}

function writeFixture(
  root: string,
  files: Readonly<Record<string, string>>,
): void {
  for (const [file, content] of Object.entries(files)) {
    const absolute = join(root, file);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  }
}

function withFixture(
  run: (root: string, expected: ExpectedTree) => void,
): void {
  const root = mkdtempSync(join(tmpdir(), 'product-tree-provenance-'));
  try {
    writeFixture(root, FIXTURE_FILES);
    run(root, expectedTreeOf(FIXTURE_FILES));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function driftMessage(assert: () => void): string {
  try {
    assert();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the product tree check to fail, but it passed');
}

function runCli(args: readonly string[], cwd = ROOT): CliResult {
  const result = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

/** Write one manifest whose fields a test may tamper with. */
function writeManifest(
  path: string,
  manifest: ReturnType<typeof createProductTreeManifest>,
  overrides: Readonly<Record<string, unknown>> = {},
): void {
  writeFileSync(
    path,
    `${JSON.stringify({ ...manifest, ...overrides }, null, 2)}\n`,
  );
}

describe('scripts/lib/product-tree-provenance', () => {
  it('pins the shared build-input roots', () => {
    expect([...PRODUCT_TREE_ROOTS]).toEqual([
      'index.html',
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'vite.config.ts',
      'public',
      'src',
      'scripts/lib/pages-deploy.mjs',
      'scripts/generate-pwa.mjs',
      'scripts/lib/pwa-build.mjs',
      'scripts/pwa',
      'scripts/generate-playbook.ts',
      'scripts/playbook',
    ]);
    expect(PRODUCT_TREE_SHA256_PATTERN.test('a'.repeat(64))).toBe(true);
    expect(PRODUCT_TREE_SHA256_PATTERN.test('a'.repeat(63))).toBe(false);
    expect(BUILD_SCRIPT_ROOTS).toEqual([
      'scripts/lib/pages-deploy.mjs',
      'scripts/generate-pwa.mjs',
      'scripts/lib/pwa-build.mjs',
      'scripts/pwa',
      'scripts/generate-playbook.ts',
      'scripts/playbook',
    ]);
    expect(PRODUCT_TREE_ROOTS).not.toContain('scripts');
    expect(PRODUCT_TREE_ROOTS).not.toContain('scripts/lib');
    expect(PRODUCT_TREE_ROOTS).not.toContain('scripts/capture-screenshots.mjs');
    expect(PRODUCT_TREE_COMMIT_PATTERN.test(COMMIT)).toBe(true);
    expect(PRODUCT_TREE_COMMIT_PATTERN.test(COMMIT.toUpperCase())).toBe(false);
  });

  it('changes the digest when any controlled build script is modified', () => {
    withFixture((root, expected) => {
      const buildScripts = [
        'scripts/lib/pages-deploy.mjs',
        'scripts/generate-pwa.mjs',
        'scripts/lib/pwa-build.mjs',
        'scripts/pwa/sw-template.js',
        'scripts/generate-playbook.ts',
        'scripts/playbook/render.ts',
      ];
      for (const file of buildScripts) {
        expect(Object.keys(expected.files)).toContain(file);
        const original = readFileSync(join(root, file), 'utf8');
        writeFileSync(join(root, file), `${original}// changed\n`);

        const modified = computeProductTreeDigest(root);
        expect(modified.sha256, `${file} 修改后摘要应变化`).not.toBe(
          expected.sha256,
        );
        expect(diffProductTree(expected.files, modified.files)).toEqual({
          added: [],
          removed: [],
          modified: [file],
        });

        writeFileSync(join(root, file), original);
        expect(computeProductTreeDigest(root).sha256).toBe(expected.sha256);
      }
    });
  });

  it('tracks added and removed files under controlled build-script roots', () => {
    withFixture((root, expected) => {
      const extra = 'scripts/pwa/extra.js';
      writeFileSync(join(root, extra), 'export const extra = 1;\n');
      const added = computeProductTreeDigest(root);
      expect(added.sha256).not.toBe(expected.sha256);
      expect(diffProductTree(expected.files, added.files)).toEqual({
        added: [extra],
        removed: [],
        modified: [],
      });
      unlinkSync(join(root, extra));

      const playbookExtra = 'scripts/playbook/extra.ts';
      writeFileSync(join(root, playbookExtra), 'export const extra = 1;\n');
      const playbookAdded = computeProductTreeDigest(root);
      expect(playbookAdded.sha256).not.toBe(expected.sha256);
      expect(diffProductTree(expected.files, playbookAdded.files)).toEqual({
        added: [playbookExtra],
        removed: [],
        modified: [],
      });
      unlinkSync(join(root, playbookExtra));

      // Historical archives predate some build scripts; a missing optional root
      // is skipped, while deleting a file listed in an existing tree still
      // shows up as a removal.
      const missingRoot = 'scripts/lib/pages-deploy.mjs';
      unlinkSync(join(root, missingRoot));
      const removed = computeProductTreeDigest(root);
      expect(removed.files).not.toHaveProperty(missingRoot);
      expect(diffProductTree(expected.files, removed.files)).toEqual({
        added: [],
        removed: [missingRoot],
        modified: [],
      });
    });
  });

  it('skips playbook roots that historical archives predate without changing their digest', () => {
    const historical: Record<string, string> = { ...FIXTURE_FILES };
    delete historical['scripts/generate-playbook.ts'];
    delete historical['scripts/playbook/render.ts'];
    const root = mkdtempSync(join(tmpdir(), 'product-tree-provenance-'));
    try {
      writeFixture(root, historical);
      const expectedHistorical = expectedTreeOf(historical);
      const actual = computeProductTreeDigest(root);
      expect(actual.files).toEqual(expectedHistorical.files);
      expect(actual.sha256).toBe(expectedHistorical.sha256);
      expect(actual.files).not.toHaveProperty('scripts/generate-playbook.ts');
      expect(actual.files).not.toHaveProperty('scripts/playbook/render.ts');
      expect(actual.sha256).not.toBe(expectedTreeOf(FIXTURE_FILES).sha256);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('excludes non-build scripts from the product-tree digest', () => {
    withFixture((root, expected) => {
      for (const file of [
        'scripts/not-build.mjs',
        'scripts/ci/not-build.mjs',
        'scripts/lib/not-build.mjs',
      ]) {
        const absolute = join(root, file);
        mkdirSync(dirname(absolute), { recursive: true });
        writeFileSync(absolute, 'export const notBuild = true;\n');
      }
      const actual = computeProductTreeDigest(root);
      expect(actual.sha256).toBe(expected.sha256);
      expect(actual.files).toEqual(expected.files);
    });

    const actual = computeProductTreeDigest(ROOT);
    const scriptPaths = Object.keys(actual.files).filter((file) =>
      file.startsWith('scripts/'),
    );
    expect(scriptPaths).toContain('scripts/lib/pages-deploy.mjs');
    expect(scriptPaths).toContain('scripts/generate-pwa.mjs');
    expect(scriptPaths).toContain('scripts/lib/pwa-build.mjs');
    expect(scriptPaths.some((file) => file.startsWith('scripts/pwa/'))).toBe(
      true,
    );
    expect(
      scriptPaths.some((file) => file.startsWith('scripts/playbook/')),
    ).toBe(true);
    expect(
      scriptPaths.every((file) =>
        BUILD_SCRIPT_ROOTS.some(
          (root) => file === root || file.startsWith(`${root}/`),
        ),
      ),
    ).toBe(true);
    expect(actual.files).not.toHaveProperty('scripts/check-pages-build.mjs');
    expect(actual.files).not.toHaveProperty('scripts/capture-screenshots.mjs');
    expect(actual.files).not.toHaveProperty('scripts/worktree-deps.mjs');
  });

  it('computes a deterministic digest sensitive to modification, addition and deletion', () => {
    withFixture((root, expected) => {
      const actual = computeProductTreeDigest(root);
      expect(actual.files, 'fixture 的逐文件清单').toEqual(expected.files);
      expect(actual.sha256, 'fixture 的聚合 sha256').toBe(expected.sha256);
      expect(actual.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(computeProductTreeDigest(root)).toEqual(actual);

      // Vite never bundles test sources; editor droppings do not enter the build.
      writeFileSync(join(root, 'src', 'app', 'main.test.ts'), 'test only');
      writeFileSync(join(root, 'src', 'app', 'main.spec.js'), 'spec only');
      writeFileSync(join(root, 'src', 'app', '.DS_Store'), 'junk');
      expect(computeProductTreeDigest(root).sha256).toBe(expected.sha256);

      // Modification changes only the edited file.
      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        'export const answer = 43;\n',
      );
      const modified = computeProductTreeDigest(root);
      expect(modified.sha256).not.toBe(expected.sha256);
      expect(diffProductTree(expected.files, modified.files)).toEqual({
        added: [],
        removed: [],
        modified: ['src/app/main.ts'],
      });
      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        FIXTURE_FILES['src/app/main.ts'],
      );
      expect(computeProductTreeDigest(root).sha256).toBe(expected.sha256);

      // An added product file changes the digest.
      writeFileSync(join(root, 'src', 'app', 'extra.ts'), 'export const x = 1;');
      expect(computeProductTreeDigest(root).sha256).not.toBe(expected.sha256);
      unlinkSync(join(root, 'src', 'app', 'extra.ts'));

      // A removed product file changes the digest too.
      unlinkSync(join(root, 'public', 'icon.svg'));
      expect(computeProductTreeDigest(root).sha256).not.toBe(expected.sha256);
      expect(
        diffProductTree(
          expected.files,
          computeProductTreeDigest(root).files,
        ),
      ).toEqual({ added: [], removed: ['public/icon.svg'], modified: [] });
    });
  });

  it('sorts every diff category deterministically', () => {
    // Key insertion order is deliberately unsorted in both manifests so a
    // missing `.sort()` in `diffProductTree` makes every list observable.
    const expected = {
      'c.ts': sha256Text('c'),
      'z.ts': sha256Text('z'),
      'y.ts': sha256Text('y'),
      'a.ts': sha256Text('a'),
      'b.ts': sha256Text('b'),
    };
    const actual = {
      'e.ts': sha256Text('e'),
      'd.ts': sha256Text('d'),
      'y.ts': sha256Text('y changed'),
      'b.ts': sha256Text('b changed'),
      'c.ts': sha256Text('c'),
    };
    expect(diffProductTree(expected, actual)).toEqual({
      added: ['d.ts', 'e.ts'],
      removed: ['a.ts', 'z.ts'],
      modified: ['b.ts', 'y.ts'],
    });
  });

  it('round-trips a self-consistent manifest and rejects a stale pin', () => {
    withFixture((root, expected) => {
      const manifest = createProductTreeManifest(root, COMMIT);
      expect(manifest.commit).toBe(COMMIT);
      expect(manifest.productTreeSha256).toBe(expected.sha256);
      expect(manifest.fileCount).toBe(Object.keys(expected.files).length);
      expect(manifest.files).toEqual(expected.files);

      const path = join(root, 'after-product-tree.json');
      writeManifest(path, manifest);
      expect(
        readProductTreeManifest(path, {
          expectedCommit: COMMIT,
          expectedSha256: expected.sha256,
          label: 'fixture manifest',
        }),
      ).toEqual(manifest);

      // A commit pin the manifest does not record is rejected before hashing.
      expect(() =>
        readProductTreeManifest(path, { expectedCommit: OTHER_COMMIT }),
      ).toThrow(/records commit/);

      // Non-fixed commit labels are rejected.
      writeManifest(path, manifest, { commit: 'not-a-commit' });
      expect(() => readProductTreeManifest(path)).toThrow(/invalid commit/);
      writeManifest(path, manifest, { commit: OTHER_COMMIT });
      expect(() =>
        readProductTreeManifest(path, { expectedCommit: COMMIT }),
      ).toThrow(/records commit/);
    });
  });

  it('rejects a manifest whose digest, per-file sha256 or count drifted', () => {
    withFixture((root, expected) => {
      const manifest = createProductTreeManifest(root, COMMIT);
      const path = join(root, 'after-product-tree.json');

      writeManifest(path, manifest, {
        files: { ...manifest.files, 'src/app/main.ts': 'not-a-sha' },
      });
      expect(() => readProductTreeManifest(path)).toThrow(/invalid sha256/);

      writeManifest(path, manifest, { productTreeSha256: '0'.repeat(64) });
      expect(() => readProductTreeManifest(path)).toThrow(/entries hash to/);

      writeManifest(path, manifest, { fileCount: 999 });
      expect(() => readProductTreeManifest(path)).toThrow(/records 999 files/);

      writeManifest(path, manifest, {
        productTreeSha256: 'not-a-digest',
      });
      expect(() => readProductTreeManifest(path)).toThrow(
        /invalid aggregate digest/,
      );

      expect(() =>
        digestProductTreeFiles({ 'src/app/main.ts': 'not-a-sha' }),
      ).toThrow(/invalid sha256/);
      expect(manifest.productTreeSha256).toBe(expected.sha256);
    });
  });

  it('rejects non-fixed commits and malformed commit labels', () => {
    expect(assertRecordedCommit(COMMIT, COMMIT)).toBe(COMMIT);
    expect(() => assertRecordedCommit(OTHER_COMMIT, COMMIT)).toThrow(
      /does not match the recorded product commit/,
    );
    for (const invalid of [
      COMMIT.slice(0, 8),
      COMMIT.slice(0, 39),
      `${COMMIT}0`,
      COMMIT.toUpperCase(),
      'z'.repeat(40),
      '',
    ]) {
      expect(
        () => assertRecordedCommit(invalid, COMMIT),
        `非法 commit ${JSON.stringify(invalid)}`,
      ).toThrow(/40-character lowercase sha/);
    }
    for (const missing of [null, undefined]) {
      expect(() => assertRecordedCommit(missing, COMMIT)).toThrow(
        /Pass --commit/,
      );
      expect(() =>
        assertRecordedCommit(missing, COMMIT, { flag: '--after-commit' }),
      ).toThrow(/Pass --after-commit/);
    }
  });

  it('rejects a root-level .env* symlink instead of silently skipping it', () => {
    const root = mkdtempSync(join(tmpdir(), 'product-tree-provenance-'));
    try {
      writeFixture(root, FIXTURE_FILES);
      const baseline = computeProductTreeDigest(root).sha256;

      // A real `.env*` file is a Vite build input and therefore product input.
      writeFileSync(join(root, '.env.local'), 'VITE_PROVENANCE_FIXTURE=1\n');
      expect(computeProductTreeDigest(root).sha256).not.toBe(baseline);
      unlinkSync(join(root, '.env.local'));

      writeFileSync(join(root, 'env-target.txt'), 'VITE_PROVENANCE_FIXTURE=1\n');
      symlinkSync('env-target.txt', join(root, '.env.local'));
      // Vite follows a symlinked `.env*`, so hashing one checkout while the
      // build reads another must fail instead of silently skipping the file.
      expect(() => computeProductTreeDigest(root)).toThrow(
        /contains a symlink at "\.env\.local"/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports drift with added, removed and modified paths', () => {
    withFixture((root, expected) => {
      writeFileSync(join(root, 'src', 'app', 'extra.ts'), 'export const x = 1;');
      unlinkSync(join(root, 'public', 'icon.svg'));
      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        'export const answer = 43;\n',
      );

      const message = driftMessage(() =>
        assertProductTree(root, expected, {
          label: 'the pinned fixture product tree',
        }),
      );
      expect(message).toContain('does not match the pinned fixture product tree');
      expect(message).toContain('modified: src/app/main.ts');
      expect(message).toContain('added: src/app/extra.ts');
      expect(message).toContain('removed: public/icon.svg');
      expect(message).toContain(expected.sha256);
      expect(message).toContain('product files');
    });
  });

  it('reports an expected manifest whose digest contradicts its file map', () => {
    withFixture((root, expected) => {
      const inconsistent = { sha256: '0'.repeat(64), files: expected.files };
      expect(() => assertProductTree(root, inconsistent)).toThrow(
        /expected manifest digest is inconsistent with its file map/,
      );
    });
  });

  it('gives a prepare command when the product tree is missing', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'product-tree-provenance-'));
    const missingRoot = join(sandbox, 'missing-after');
    try {
      const prepareCommand =
        `git archive ${COMMIT.slice(0, 8)} | tar -x -C ${missingRoot}`;
      const message = driftMessage(() =>
        computeProductTreeDigest(missingRoot, { prepareCommand }),
      );
      expect(message).toContain('is missing "index.html"');
      expect(message).toContain(prepareCommand);

      // A pinned commit alone is enough to derive the same restore command.
      const pinnedMessage = driftMessage(() =>
        assertProductTree(missingRoot, expectedTreeOf(FIXTURE_FILES), {
          commit: COMMIT,
        }),
      );
      expect(pinnedMessage).toContain(
        `git archive ${COMMIT.slice(0, 8)} | tar -x -C ${missingRoot}`,
      );
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('generates a manifest and re-checks a committed one with the CLI', () => {
    withFixture((root, expected) => {
      const generated = runCli([root, '--commit', COMMIT, '--manifest'], tmpdir());
      expect(generated.status, generated.stderr).toBe(0);
      const payload = JSON.parse(generated.stdout) as {
        commit: string;
        productTreeSha256: string;
        fileCount: number;
        files: Record<string, string>;
      };
      expect(payload.commit).toBe(COMMIT);
      expect(payload.productTreeSha256).toBe(expected.sha256);
      expect(payload.fileCount).toBe(Object.keys(expected.files).length);
      expect(payload.files).toEqual(expected.files);
      expect(payload).not.toHaveProperty('root');

      const manifestPath = join(root, 'after-product-tree.json');
      writeFileSync(manifestPath, generated.stdout);

      const checked = runCli(
        [root, '--commit', COMMIT, '--check', manifestPath],
        tmpdir(),
      );
      expect(checked.status, checked.stderr).toBe(0);
      expect(JSON.parse(checked.stdout).root).toBe(resolve(root));

      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        'export const answer = 43;\n',
      );
      const drifted = runCli(
        [root, '--commit', COMMIT, '--check', manifestPath],
        tmpdir(),
      );
      expect(drifted.status, '漂移的树必须非零退出').toBe(1);
      expect(drifted.stderr).toContain('modified: src/app/main.ts');
      expect(drifted.stderr).toContain(expected.sha256);
    });
  });

  it('rejects a CLI run without a commit or with a non-matching commit', () => {
    withFixture((root) => {
      const missingCommit = runCli([root], tmpdir());
      expect(missingCommit.status).toBe(1);
      expect(missingCommit.stderr).toContain('Pass --commit');

      const manifest = createProductTreeManifest(root, COMMIT);
      const manifestPath = join(root, 'after-product-tree.json');
      writeManifest(manifestPath, manifest);

      const wrongCommit = runCli(
        [root, '--commit', OTHER_COMMIT, '--check', manifestPath],
        tmpdir(),
      );
      expect(wrongCommit.status).toBe(1);
      expect(wrongCommit.stderr).toContain('records commit');

      const missingManifest = runCli(
        [root, '--commit', COMMIT, '--check', join(root, 'absent.json')],
        tmpdir(),
      );
      expect(missingManifest.status).toBe(1);
      expect(missingManifest.stderr).toContain(
        'Cannot read product tree manifest',
      );
    });
  });

  it('reads a committed manifest from disk byte-for-byte', () => {
    withFixture((root, expected) => {
      const manifest = createProductTreeManifest(root, COMMIT);
      const path = join(root, 'after-product-tree.json');
      writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
      const read = readProductTreeManifest(path, {
        expectedCommit: COMMIT,
        expectedSha256: expected.sha256,
      });
      expect(read).toEqual(manifest);
      expect(readFileSync(path, 'utf8')).toContain(expected.sha256);
    });
  });

  it('rejects a changed commit unless the caller opts into a manifest refresh', () => {
    withFixture((root) => {
      const path = join(root, 'after-product-tree.json');
      writeManifest(path, createProductTreeManifest(root, COMMIT));

      // The old label still fails unless a capture script asked to record a
      // new head; this keeps accidental relabelling impossible.
      expect(() =>
        ensureProductTreeManifest(root, path, { commit: OTHER_COMMIT }),
      ).toThrow(/records commit/);

      // An explicit new head regenerates the manifest from the prepared tree.
      const refreshed = ensureProductTreeManifest(root, path, {
        commit: OTHER_COMMIT,
        refreshOnCommitChange: true,
      });
      expect(refreshed.commit).toBe(OTHER_COMMIT);
      expect(readProductTreeManifest(path).commit).toBe(COMMIT);
    });
  });

  it('refreshes the manifest label but keeps the prepared tree digest', () => {
    withFixture((root, expected) => {
      const path = join(root, 'after-product-tree.json');
      writeManifest(path, createProductTreeManifest(root, COMMIT));

      const refreshed = ensureProductTreeManifest(root, path, {
        commit: OTHER_COMMIT,
        refreshOnCommitChange: true,
      });
      expect(refreshed).toEqual({
        commit: OTHER_COMMIT,
        productTreeSha256: expected.sha256,
        fileCount: Object.keys(expected.files).length,
        files: expected.files,
      });

      // The refreshed manifest is itself valid, so the published copy was
      // written for the same product tree.
      writeManifest(path, refreshed);
      expect(
        readProductTreeManifest(path, { expectedCommit: OTHER_COMMIT }),
      ).toEqual(refreshed);
    });
  });

  it('still rejects a drifted tree when the commit label is unchanged', () => {
    withFixture((root) => {
      const path = join(root, 'after-product-tree.json');
      writeManifest(path, createProductTreeManifest(root, COMMIT));
      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        'export const answer = 43;\n',
      );

      expect(() =>
        ensureProductTreeManifest(root, path, {
          commit: COMMIT,
          refreshOnCommitChange: true,
        }),
      ).toThrow(/does not match/);
    });
  });

  it('names both commits when an unrefreshed manifest records another commit', () => {
    withFixture((root) => {
      const path = join(root, 'after-product-tree.json');
      writeManifest(path, createProductTreeManifest(root, COMMIT));

      const message = driftMessage(() =>
        ensureProductTreeManifest(root, path, { commit: OTHER_COMMIT }),
      );
      expect(message).toContain('records commit');
      expect(message).toContain(COMMIT);
      expect(message).toContain(OTHER_COMMIT);
    });
  });

  it('forwards the drift label and recovery to the prepared tree check', () => {
    withFixture((root) => {
      const path = join(root, 'after-product-tree.json');
      writeManifest(path, createProductTreeManifest(root, COMMIT));
      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        'export const answer = 43;\n',
      );

      const message = driftMessage(() =>
        ensureProductTreeManifest(root, path, {
          commit: COMMIT,
          label: 'the pinned fixture tree',
          recovery: 'restore the fixture before capturing',
        }),
      );
      expect(message).toContain('the pinned fixture tree');
      expect(message).toContain('restore the fixture before capturing');
    });
  });

  it('creates an absent manifest and forwards prepareCommand to tree errors', () => {
    withFixture((root, expected) => {
      const path = join(root, 'absent.json');
      expect(
        ensureProductTreeManifest(root, path, { commit: COMMIT }),
      ).toEqual({
        commit: COMMIT,
        productTreeSha256: expected.sha256,
        fileCount: Object.keys(expected.files).length,
        files: expected.files,
      });

      rmSync(join(root, 'public'), { recursive: true, force: true });
      const message = driftMessage(() =>
        ensureProductTreeManifest(root, join(root, 'other.json'), {
          commit: COMMIT,
          prepareCommand: 'git archive deadbeef | tar -x -C fixture',
        }),
      );
      expect(message).toContain('git archive deadbeef | tar -x -C fixture');
    });
  });
});
