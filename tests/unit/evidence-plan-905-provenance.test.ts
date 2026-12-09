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
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AFTER_PRODUCT_COMMIT,
  AFTER_PRODUCT_TREE,
  AFTER_PRODUCT_TREE_FILES,
  AFTER_PRODUCT_TREE_MANIFEST_PATH,
  AFTER_PRODUCT_TREE_SHA256,
  PRODUCT_TREE_ROOTS,
  assertProductTree,
  assertRecordedAfterCommit,
  computeProductTreeDigest,
  diffProductTree,
  digestProductTreeFiles,
} from '../../evidence/plan-905/provenance.mjs';

/**
 * Contract guard for `evidence/plan-905/provenance.mjs`: the module pins the
 * `git archive 1607a6b7` product tree so the #905 After screenshots cannot be
 * labelled with one commit while building another tree.
 *
 * The tests never shell out to git. The pinned manifest is fixture data; the
 * four drift scenarios (identical / modified / added / removed) run against a
 * temporary product fixture.
 */

const PINNED_COMMIT = '1607a6b7359be575ca92d3f74ac52138bd096bbe';
const PINNED_FILE_COUNT = 130;
const EXCLUDED_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** Small product fixture that still covers every `PRODUCT_TREE_ROOTS` entry. */
const FIXTURE_FILES = {
  'index.html': '<!doctype html><title>provenance fixture</title>\n',
  'package.json': '{"name":"provenance-fixture","private":true}\n',
  'package-lock.json': '{"name":"provenance-fixture","lockfileVersion":3}\n',
  'tsconfig.json': '{"compilerOptions":{"strict":true}}\n',
  'vite.config.ts': 'export default {};\n',
  'public/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
  'src/app/main.ts': 'export const answer = 42;\n',
} as const;

interface ExpectedTree {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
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

function driftMessage(assert: () => void): string {
  try {
    assert();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the product tree check to fail, but it passed');
}

function withFixture(
  run: (root: string, expected: ExpectedTree) => void,
): void {
  const root = mkdtempSync(join(tmpdir(), 'plan-905-provenance-'));
  try {
    writeFixture(root, FIXTURE_FILES);
    run(root, expectedTreeOf(FIXTURE_FILES));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('evidence/plan-905/provenance', () => {
  it('pins the git archive 1607a6b7 manifest and its aggregate digest', () => {
    expect(AFTER_PRODUCT_COMMIT, 'After 产品提交').toBe(PINNED_COMMIT);
    expect(AFTER_PRODUCT_TREE_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(AFTER_PRODUCT_TREE.sha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(AFTER_PRODUCT_TREE.files).toBe(AFTER_PRODUCT_TREE_FILES);
    expect(Object.isFrozen(AFTER_PRODUCT_TREE_FILES)).toBe(true);

    // 清单自身的聚合值必须等于固定的 AFTER_PRODUCT_TREE_SHA256。
    expect(
      digestProductTreeFiles(AFTER_PRODUCT_TREE_FILES),
      '固定清单的聚合 sha256',
    ).toBe(AFTER_PRODUCT_TREE_SHA256);

    expect([...PRODUCT_TREE_ROOTS]).toEqual([
      'index.html',
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'vite.config.ts',
      'public',
      'src',
    ]);

    const files = Object.keys(AFTER_PRODUCT_TREE_FILES).sort();
    expect(files, '固定清单的文件数').toHaveLength(PINNED_FILE_COUNT);
    expect(files.filter((file) => EXCLUDED_FILE.test(file))).toEqual([]);
    for (const root of PRODUCT_TREE_ROOTS) {
      expect(
        files.some((file) => file === root || file.startsWith(`${root}/`)),
        `固定清单缺少构建输入 ${root}`,
      ).toBe(true);
    }
    for (const [file, fileSha256] of Object.entries(AFTER_PRODUCT_TREE_FILES)) {
      expect(file.startsWith('/'), `${file} 必须是相对 POSIX 路径`).toBe(false);
      expect(fileSha256, `${file} 的 sha256`).toMatch(/^[0-9a-f]{64}$/);
    }

    // 非法 / 非十六进制的逐文件 sha 不能被 Buffer.from 静默截断。
    expect(() => digestProductTreeFiles({ 'src/app/main.ts': 'not-a-sha' })).toThrow(
      /invalid sha256/,
    );
  });

  it('commits the same pinned manifest as after-product-tree.json', () => {
    const manifest = JSON.parse(
      readFileSync(AFTER_PRODUCT_TREE_MANIFEST_PATH, 'utf8'),
    ) as {
      commit: string;
      productTreeSha256: string;
      fileCount: number;
      files: Record<string, string>;
    };
    expect(manifest.commit, '清单对应的产品提交').toBe(PINNED_COMMIT);
    expect(manifest.productTreeSha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(manifest.fileCount).toBe(PINNED_FILE_COUNT);
    expect(manifest.files, '清单逐文件 sha256').toEqual(
      AFTER_PRODUCT_TREE_FILES,
    );
    expect(digestProductTreeFiles(manifest.files)).toBe(
      AFTER_PRODUCT_TREE_SHA256,
    );
    const files = Object.keys(manifest.files);
    expect(files, '清单路径必须排序且唯一').toEqual([...files].sort());
    expect(new Set(files).size, '清单不能有重复路径').toBe(files.length);
    for (const [file, fileSha256] of Object.entries(manifest.files)) {
      expect(file.startsWith('/'), `${file} 必须是相对 POSIX 路径`).toBe(false);
      expect(file.includes('\\'), `${file} 必须是 POSIX 路径`).toBe(false);
      expect(fileSha256, `${file} 的 sha256`).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(
      AFTER_PRODUCT_TREE_MANIFEST_PATH.endsWith('after-product-tree.json'),
      '清单路径',
    ).toBe(true);
  });

  it('recomputes an identical fixture digest and ignores test-only inputs', () => {
    withFixture((root, expected) => {
      const actual = computeProductTreeDigest(root);
      expect(actual.files, 'fixture 的逐文件清单').toEqual(expected.files);
      expect(actual.sha256, 'fixture 的聚合 sha256').toBe(expected.sha256);
      expect(actual.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(diffProductTree(expected.files, actual.files)).toEqual({
        added: [],
        removed: [],
        modified: [],
      });
      expect(assertProductTree(root, expected)).toBe(expected.sha256);
      expect(computeProductTreeDigest(root).sha256).toBe(actual.sha256);

      // Vite 不会打包测试源；编辑器垃圾文件也不进入构建输入。
      writeFileSync(join(root, 'src', 'app', 'main.test.ts'), 'test only');
      writeFileSync(join(root, 'src', 'app', 'main.spec.js'), 'spec only');
      writeFileSync(join(root, 'src', 'app', '.DS_Store'), 'junk');
      expect(computeProductTreeDigest(root).sha256).toBe(expected.sha256);

      // 根目录 `.env*` 是 Vite 构建输入，出现即漂移。
      writeFileSync(join(root, '.env.local'), 'VITE_PROVENANCE_FIXTURE=1\n');
      expect(computeProductTreeDigest(root).sha256).not.toBe(expected.sha256);
      expect(driftMessage(() => assertProductTree(root, expected))).toContain(
        'added: .env.local',
      );
      unlinkSync(join(root, '.env.local'));
      expect(assertProductTree(root, expected)).toBe(expected.sha256);
    });
  });

  it('pins the default AFTER_PRODUCT_TREE when no expected manifest is passed', () => {
    withFixture((root) => {
      // 生产 / 采集路径只调用单参数 `assertProductTree(root)`；fixture 必然
      // 与固定清单不同，因此报错必须来自固定默认值，而不是调用方传入的清单。
      expect(() => assertProductTree(root), '默认固定清单').toThrow(
        AFTER_PRODUCT_TREE_SHA256,
      );
      expect(() => assertProductTree(root)).toThrow(
        new RegExp(`${PINNED_FILE_COUNT} product files`),
      );
    });
  });

  it('lists modified, added and removed files when the tree drifts', () => {
    withFixture((root, expected) => {
      // 修改：已有产品文件内容变化。
      writeFileSync(join(root, 'src', 'app', 'main.ts'), 'export const answer = 43;\n');
      const modifiedMessage = driftMessage(() =>
        assertProductTree(root, expected),
      );
      expect(modifiedMessage).toContain('modified: src/app/main.ts');
      expect(modifiedMessage).not.toContain('added:');
      expect(modifiedMessage).not.toContain('removed:');
      expect(
        diffProductTree(expected.files, computeProductTreeDigest(root).files),
      ).toEqual({ added: [], removed: [], modified: ['src/app/main.ts'] });
      writeFileSync(
        join(root, 'src', 'app', 'main.ts'),
        FIXTURE_FILES['src/app/main.ts'],
      );
      expect(assertProductTree(root, expected)).toBe(expected.sha256);

      // 新增：多出一个产品文件。
      writeFileSync(join(root, 'src', 'app', 'extra.ts'), 'export const extra = 1;\n');
      const addedMessage = driftMessage(() => assertProductTree(root, expected));
      expect(addedMessage).toContain('added: src/app/extra.ts');
      expect(addedMessage).not.toContain('modified:');
      expect(addedMessage).not.toContain('removed:');
      expect(
        diffProductTree(expected.files, computeProductTreeDigest(root).files),
      ).toEqual({ added: ['src/app/extra.ts'], removed: [], modified: [] });
      unlinkSync(join(root, 'src', 'app', 'extra.ts'));
      expect(assertProductTree(root, expected)).toBe(expected.sha256);

      // 删除：缺少固定的产品文件。
      unlinkSync(join(root, 'public', 'icon.svg'));
      const removedMessage = driftMessage(() =>
        assertProductTree(root, expected),
      );
      expect(removedMessage).toContain('removed: public/icon.svg');
      expect(removedMessage).not.toContain('added:');
      expect(removedMessage).not.toContain('modified:');
      expect(
        diffProductTree(expected.files, computeProductTreeDigest(root).files),
      ).toEqual({ added: [], removed: ['public/icon.svg'], modified: [] });
      writeFixture(root, { 'public/icon.svg': FIXTURE_FILES['public/icon.svg'] });
      expect(assertProductTree(root, expected)).toBe(expected.sha256);
    });
  });

  it('categorises and sorts manifest drift for diffProductTree', () => {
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

  it('rejects unexpected or malformed explicit After commits', () => {
    expect(assertRecordedAfterCommit(AFTER_PRODUCT_COMMIT)).toBe(
      AFTER_PRODUCT_COMMIT,
    );
    expect(() => assertRecordedAfterCommit('f'.repeat(40))).toThrow(
      /does not match the recorded product commit/,
    );
    expect(() => assertRecordedAfterCommit('0'.repeat(40))).toThrow(
      new RegExp(AFTER_PRODUCT_COMMIT),
    );
    for (const invalid of [
      AFTER_PRODUCT_COMMIT.slice(0, 8),
      AFTER_PRODUCT_COMMIT.slice(0, 39),
      `${AFTER_PRODUCT_COMMIT}0`,
      AFTER_PRODUCT_COMMIT.toUpperCase(),
      'z'.repeat(40),
      '',
    ]) {
      expect(
        () => assertRecordedAfterCommit(invalid),
        `非法 After 提交 ${JSON.stringify(invalid)}`,
      ).toThrow(/40-character lowercase sha/);
    }
    expect(() => assertRecordedAfterCommit(null)).toThrow(/Pass --after-commit/);
    expect(() => assertRecordedAfterCommit(undefined)).toThrow(
      /Pass --after-commit/,
    );
  });

  it('rejects incomplete or symlinked product trees before hashing', () => {
    const incomplete = mkdtempSync(join(tmpdir(), 'plan-905-provenance-'));
    try {
      writeFixture(incomplete, FIXTURE_FILES);
      rmSync(join(incomplete, 'src'), { recursive: true });
      expect(() => computeProductTreeDigest(incomplete)).toThrow(/missing "src"/);
    } finally {
      rmSync(incomplete, { recursive: true, force: true });
    }

    const linked = mkdtempSync(join(tmpdir(), 'plan-905-provenance-'));
    try {
      writeFixture(linked, FIXTURE_FILES);
      symlinkSync('main.ts', join(linked, 'src', 'app', 'main-link.ts'));
      expect(() => computeProductTreeDigest(linked)).toThrow(/contains a symlink/);
    } finally {
      rmSync(linked, { recursive: true, force: true });
    }

    const envLinked = mkdtempSync(join(tmpdir(), 'plan-905-provenance-'));
    try {
      writeFixture(envLinked, FIXTURE_FILES);
      writeFileSync(
        join(envLinked, 'env-target.txt'),
        'VITE_PROVENANCE_FIXTURE=1\n',
      );
      symlinkSync('env-target.txt', join(envLinked, '.env.local'));
      // 符号链接的根级 `.env*` 仍会被 Vite 读取，必须显式拒绝而不是静默跳过。
      expect(() => computeProductTreeDigest(envLinked)).toThrow(
        /contains a symlink at "\.env\.local"/,
      );
    } finally {
      rmSync(envLinked, { recursive: true, force: true });
    }
  });
});
