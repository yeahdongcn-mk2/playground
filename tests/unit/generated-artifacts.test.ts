import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BASELINE_RELATIVE_PATH,
  DOC_COUNT_PATHS,
} from '../../scripts/lib/doc-counts.mjs';
import {
  ACCEPTANCE_SELF_COVERAGE_CHECKS,
  ARTIFACT_COMMIT_MODES,
  ARTIFACT_KINDS,
  ARTIFACT_SCOPE_COVERAGES,
  GENERATED_ARTIFACTS,
  GeneratedArtifactsError,
  acceptanceRequiresSelfCoverage,
  acceptanceSelfCoverageChecks,
  artifactsAffectedByScope,
  generatedArtifactPaths,
  isGeneratedArtifactPath,
  scopeCoversPath,
} from '../../scripts/lib/generated-artifacts.mjs';
import { PRODUCTION_DIR, SNAPSHOT_PATH } from '../../scripts/lib/zhen-sha-size.mjs';

/**
 * Contract tests for the generated-artifact registry (#856).
 *
 * The registry is the single source of truth the plan scope checker (t2) and
 * the AGENTS.md rule (t3) will consume, so these tests pin the eight files from
 * the registry, the field shape, the commit modes and the scope-trigger
 * semantics instead of any particular consumer.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PACKAGE_JSON = join(ROOT, 'package.json');

/** The eight generated paths tracked by the registry, in sorted order. */
const EXPECTED_PATHS = [
  'README.md',
  'docs/framework.md',
  'docs/score-baseline.json',
  'docs/snake-design.md',
  'docs/zhen-sha-production-size.json',
  'tests/unit/browser-coverage-docs.test.ts',
  'tests/unit/e2e-doc-counts.test.ts',
  'tests/unit/snake-design-docs.test.ts',
].sort();

/** The four unit-test count files that CI generates and never commits in a PR. */
const UNIT_COUNT_PATHS = [
  'README.md',
  'docs/framework.md',
  'docs/snake-design.md',
  'docs/score-baseline.json',
].sort();

interface ExpectedArtifact {
  commit: 'never' | 'with-change';
  kind: string;
  scopeCoverage: 'self' | 'self-or-downstream';
  paths: string[];
  updateCommands?: string[];
  verifyScripts?: string[];
}

/**
 * The artifact ids and the files each one owns. Pinning every path per
 * artifact (not only the union of eight) keeps a path from silently moving
 * between the e2e lock, the budget documents and the unit-test counts.
 */
const EXPECTED_ARTIFACTS: Record<string, ExpectedArtifact> = {
  'unit-test-counts': {
    commit: 'never',
    kind: 'doc-counts',
    scopeCoverage: 'self-or-downstream',
    paths: UNIT_COUNT_PATHS,
  },
  'e2e-test-counts': {
    commit: 'with-change',
    kind: 'e2e-counts',
    scopeCoverage: 'self',
    paths: [
      'README.md',
      'docs/framework.md',
      'docs/snake-design.md',
      'tests/unit/e2e-doc-counts.test.ts',
      'tests/unit/browser-coverage-docs.test.ts',
      'tests/unit/snake-design-docs.test.ts',
    ],
  },
  'budget-docs': {
    commit: 'never',
    kind: 'budget-docs',
    scopeCoverage: 'self-or-downstream',
    paths: ['README.md', 'docs/framework.md'],
    updateCommands: ['npm run budget:docs:write'],
    verifyScripts: ['check:budget-docs'],
  },
  'score-baseline-bytes': {
    commit: 'never',
    kind: 'baseline-bytes',
    scopeCoverage: 'self-or-downstream',
    paths: [BASELINE_RELATIVE_PATH],
    updateCommands: ['npm run budget:docs:write'],
    verifyScripts: ['check:score-baseline'],
  },
  'zhen-sha-production-size': {
    commit: 'with-change',
    kind: 'size-snapshot',
    scopeCoverage: 'self-or-downstream',
    paths: [SNAPSHOT_PATH],
  },
};

interface PackageJson {
  scripts?: Record<string, string>;
}

function readPackageScripts(): Record<string, string> {
  const parsed = JSON.parse(readFileSync(PACKAGE_JSON, 'utf8')) as PackageJson;
  return parsed.scripts ?? {};
}

function artifactIds(scopeEntries: readonly string[]): string[] {
  return artifactsAffectedByScope(scopeEntries).map((artifact) => artifact.id);
}

function withChangeIds(scopeEntries: readonly string[]): string[] {
  return artifactsAffectedByScope(scopeEntries)
    .filter((artifact) => artifact.commit === 'with-change')
    .map((artifact) => artifact.id);
}

function artifactById(id: string): (typeof GENERATED_ARTIFACTS)[number] {
  const artifact = GENERATED_ARTIFACTS.find((candidate) => candidate.id === id);
  if (artifact === undefined) throw new Error(`missing artifact ${id}`);
  return artifact;
}

describe('generated artifact registry', () => {
  it('covers exactly the eight registry paths and every path exists in the repository', () => {
    expect(generatedArtifactPaths()).toEqual(EXPECTED_PATHS);

    for (const path of EXPECTED_PATHS) {
      expect(existsSync(join(ROOT, path)), `${path} 不存在`).toBe(true);
      expect(statSync(join(ROOT, path)).isFile(), `${path} 不是文件`).toBe(true);
      expect(isGeneratedArtifactPath(path), `${path} 未被识别为生成产物`).toBe(true);
    }
  });

  it('keeps the registry in sync with the ids and per-artifact paths', () => {
    expect(GENERATED_ARTIFACTS.map((artifact) => artifact.id).sort()).toEqual(
      Object.keys(EXPECTED_ARTIFACTS).sort(),
    );

    for (const artifact of GENERATED_ARTIFACTS) {
      const expected = EXPECTED_ARTIFACTS[artifact.id];
      expect(expected, `${artifact.id} 未在测试期望中登记`).toBeDefined();
      expect(artifact.kind, `${artifact.id}.kind`).toBe(expected?.kind);
      expect(artifact.commit, `${artifact.id}.commit`).toBe(expected?.commit);
      expect(artifact.scopeCoverage, `${artifact.id}.scopeCoverage`).toBe(
        expected?.scopeCoverage,
      );
      expect(
        [...artifact.paths].sort(),
        `${artifact.id}.paths`,
      ).toEqual([...(expected?.paths ?? [])].sort());
      if (expected?.updateCommands !== undefined) {
        expect(artifact.updateCommands, `${artifact.id}.updateCommands`).toEqual(
          expected.updateCommands,
        );
      }
      if (expected?.verifyScripts !== undefined) {
        expect(artifact.verifyScripts, `${artifact.id}.verifyScripts`).toEqual(
          expected.verifyScripts,
        );
      }
    }
  });

  it('stays in sync with the shared path constants of the generators', () => {
    expect([...artifactById('unit-test-counts').paths].sort()).toEqual(
      [...DOC_COUNT_PATHS, BASELINE_RELATIVE_PATH].sort(),
    );
    expect(artifactById('zhen-sha-production-size').paths).toEqual([SNAPSHOT_PATH]);
    expect(artifactById('zhen-sha-production-size').triggers).toEqual([
      `${PRODUCTION_DIR}/`,
    ]);
  });

  it('keeps artifact ids unique and non-empty', () => {
    const ids = GENERATED_ARTIFACTS.map((artifact) => artifact.id);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps the runtime mode and kind lists aligned with the declared unions', () => {
    expect([...ARTIFACT_COMMIT_MODES]).toEqual(['never', 'with-change']);
    expect([...ARTIFACT_SCOPE_COVERAGES]).toEqual(['self', 'self-or-downstream']);
    expect([...ARTIFACT_KINDS]).toEqual([
      'doc-counts',
      'e2e-counts',
      'budget-docs',
      'baseline-bytes',
      'size-snapshot',
    ]);
  });

  it('keeps every record field valid and every command wired to package.json', () => {
    const scripts = readPackageScripts();

    for (const artifact of GENERATED_ARTIFACTS) {
      expect(ARTIFACT_KINDS, `${artifact.id}.kind 非法`).toContain(artifact.kind);
      expect(ARTIFACT_COMMIT_MODES, `${artifact.id}.commit 非法`).toContain(
        artifact.commit,
      );
      expect(
        ARTIFACT_SCOPE_COVERAGES,
        `${artifact.id}.scopeCoverage 非法`,
      ).toContain(artifact.scopeCoverage);
      expect(artifact.note.trim().length, `${artifact.id}.note 不能为空`).toBeGreaterThan(0);

      expect(artifact.paths.length, `${artifact.id} 缺少 paths`).toBeGreaterThan(0);
      expect(new Set(artifact.paths).size, `${artifact.id}.paths 不能重复`).toBe(
        artifact.paths.length,
      );
      for (const path of artifact.paths) {
        expect(path, `${artifact.id}: path 未规范化`).toBe(path.trim());
        expect(path.includes('\\'), `${artifact.id}: ${path} 含反斜杠`).toBe(false);
        expect(path.includes('//'), `${artifact.id}: ${path} 含重复斜杠`).toBe(false);
        expect(path.endsWith('/'), `${artifact.id}: ${path} 不能以 / 结尾`).toBe(false);
        expect(existsSync(join(ROOT, path)), `${artifact.id}: ${path} 不存在`).toBe(true);
        expect(isGeneratedArtifactPath(path), `${artifact.id}: ${path} 未被识别`).toBe(
          true,
        );
      }

      expect(artifact.triggers.length, `${artifact.id} 缺少 triggers`).toBeGreaterThan(0);
      for (const trigger of artifact.triggers) {
        expect(trigger, `${artifact.id}: trigger 未规范化`).toBe(trigger.trim());
        expect(trigger.includes('\\'), `${artifact.id}: ${trigger} 含反斜杠`).toBe(false);
        expect(existsSync(join(ROOT, trigger)), `${artifact.id}: ${trigger} 不存在`).toBe(
          true,
        );
      }

      expect(
        artifact.updateCommands.length,
        `${artifact.id} 缺少 updateCommands`,
      ).toBeGreaterThan(0);
      for (const command of artifact.updateCommands) {
        expect(command.trim().length, `${artifact.id} 的更新命令不能为空`).toBeGreaterThan(0);
        const npmScript = /^npm run (\S+)/.exec(command)?.[1];
        if (npmScript !== undefined) {
          expect(
            scripts[npmScript],
            `${artifact.id}: package.json 缺少 updateCommand 的 scripts.${npmScript}`,
          ).toBeTypeOf('string');
        }
      }

      expect(
        artifact.verifyScripts.length,
        `${artifact.id} 缺少 verifyScripts`,
      ).toBeGreaterThan(0);
      for (const script of artifact.verifyScripts) {
        expect(
          scripts[script],
          `${artifact.id}: package.json 缺少 scripts.${script}`,
        ).toBeTypeOf('string');
      }
    }
  });

  it('marks the unit-test counts, budget docs and baseline bytes as never and only the e2e lock and size snapshot as with-change', () => {
    const unitCounts = artifactById('unit-test-counts');
    expect(unitCounts.commit).toBe('never');
    expect([...unitCounts.paths].sort()).toEqual(UNIT_COUNT_PATHS);
    expect(artifactById('budget-docs').commit).toBe('never');
    expect(artifactById('score-baseline-bytes').commit).toBe('never');

    expect(
      GENERATED_ARTIFACTS.filter((artifact) => artifact.commit === 'with-change')
        .map((artifact) => artifact.id)
        .sort(),
    ).toEqual(['e2e-test-counts', 'zhen-sha-production-size']);
  });

  it('keeps the score-baseline path never-only after the baseline bytes moved to never', () => {
    const neverOwners = GENERATED_ARTIFACTS.filter(
      (artifact) =>
        artifact.commit === 'never' && artifact.paths.includes(BASELINE_RELATIVE_PATH),
    );
    const withChangeOwners = GENERATED_ARTIFACTS.filter(
      (artifact) =>
        artifact.commit === 'with-change' &&
        artifact.paths.includes(BASELINE_RELATIVE_PATH),
    );

    expect(neverOwners.map((artifact) => artifact.id)).toEqual([
      'unit-test-counts',
      'score-baseline-bytes',
    ]);
    expect(withChangeOwners.map((artifact) => artifact.id)).toEqual([]);
    expect(withChangeIds(['src/app/foo.ts'])).toEqual([]);
  });

  it('keeps check:budget-docs and check:score-baseline as verify scripts on never artifacts', () => {
    const budgetDocs = artifactById('budget-docs');
    const scoreBaseline = artifactById('score-baseline-bytes');

    expect(budgetDocs.updateCommands).toEqual(['npm run budget:docs:write']);
    expect(scoreBaseline.updateCommands).toEqual(['npm run budget:docs:write']);
    expect(budgetDocs.verifyScripts).toEqual(['check:budget-docs']);
    expect(scoreBaseline.verifyScripts).toEqual(['check:score-baseline']);
  });

  it('lets the with-change e2e record govern docs/snake-design.md while its unit count stays never', () => {
    const path = 'docs/snake-design.md';
    const neverOwners = GENERATED_ARTIFACTS.filter(
      (artifact) => artifact.commit === 'never' && artifact.paths.includes(path),
    );
    const withChangeOwners = GENERATED_ARTIFACTS.filter(
      (artifact) => artifact.commit === 'with-change' && artifact.paths.includes(path),
    );

    expect(neverOwners.map((artifact) => artifact.id)).toEqual(['unit-test-counts']);
    expect(withChangeOwners.map((artifact) => artifact.id)).toEqual([
      'e2e-test-counts',
    ]);
    expect(withChangeIds(['tests/e2e/foo.spec.ts'])).toContain('e2e-test-counts');
    expect(withChangeIds(['tests/unit/foo.test.ts'])).toEqual([]);
  });

  it('freezes the registry, every record and every nested list', () => {
    expect(Object.isFrozen(GENERATED_ARTIFACTS)).toBe(true);
    expect(Object.isFrozen(ARTIFACT_COMMIT_MODES)).toBe(true);
    expect(Object.isFrozen(ARTIFACT_SCOPE_COVERAGES)).toBe(true);
    expect(Object.isFrozen(ARTIFACT_KINDS)).toBe(true);
    expect(Object.isFrozen(ACCEPTANCE_SELF_COVERAGE_CHECKS)).toBe(true);
    for (const rule of ACCEPTANCE_SELF_COVERAGE_CHECKS) {
      expect(Object.isFrozen(rule), `${rule.token} 规则未冻结`).toBe(true);
      if (rule.artifactIds !== null) {
        expect(Object.isFrozen(rule.artifactIds), `${rule.token} 产物列表未冻结`).toBe(
          true,
        );
      }
    }

    for (const artifact of GENERATED_ARTIFACTS) {
      expect(Object.isFrozen(artifact), `${artifact.id} 未冻结`).toBe(true);
      for (const list of [
        artifact.paths,
        artifact.triggers,
        artifact.updateCommands,
        artifact.verifyScripts,
      ]) {
        expect(Object.isFrozen(list), `${artifact.id} 的列表未冻结`).toBe(true);
      }
    }

    expect(() => {
      (GENERATED_ARTIFACTS as unknown as string[]).push('unexpected');
    }).toThrow(TypeError);
    expect(() => {
      (artifactById('unit-test-counts').paths as unknown as string[]).push('unexpected');
    }).toThrow(TypeError);
    expect(() => {
      (
        artifactById('e2e-test-counts') as unknown as { scopeCoverage: string }
      ).scopeCoverage = 'self-or-downstream';
    }).toThrow(TypeError);
  });

  it('marks e2e-test-counts as self-only and the other with-change artifacts as self-or-downstream', () => {
    expect(artifactById('e2e-test-counts').scopeCoverage).toBe('self');
    expect(
      GENERATED_ARTIFACTS.filter((artifact) => artifact.commit === 'with-change')
        .filter((artifact) => artifact.scopeCoverage === 'self')
        .map((artifact) => artifact.id),
    ).toEqual(['e2e-test-counts']);
    for (const artifact of GENERATED_ARTIFACTS) {
      if (artifact.id === 'e2e-test-counts') continue;
      expect(artifact.scopeCoverage, `${artifact.id}.scopeCoverage`).toBe(
        'self-or-downstream',
      );
    }
  });

  async function loadMutatedRegistry(mutate: (source: string) => string): Promise<unknown> {
    const source = readFileSync(
      join(ROOT, 'scripts', 'lib', 'generated-artifacts.mjs'),
      'utf8',
    );
    const mutated = mutate(source);
    expect(mutated).not.toBe(source);
    const dir = mkdtempSync(join(tmpdir(), 'generated-artifacts-'));
    try {
      const file = join(dir, 'generated-artifacts.mjs');
      writeFileSync(file, mutated, 'utf8');
      return await import(pathToFileURL(file).href);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('throws GeneratedArtifactsError when the registry loads an illegal scopeCoverage', async () => {
    await expect(
      loadMutatedRegistry((source) =>
        source.replace(/scopeCoverage:\s*'[^']*'/, "scopeCoverage: 'downstream'"),
      ),
    ).rejects.toMatchObject({
      name: 'GeneratedArtifactsError',
      message: expect.stringContaining('scopeCoverage'),
    });
  });

  it('throws GeneratedArtifactsError when a registry record omits scopeCoverage', async () => {
    await expect(
      loadMutatedRegistry((source) =>
        source.replace(/\n\s*scopeCoverage: 'self-or-downstream',/, ''),
      ),
    ).rejects.toMatchObject({
      name: 'GeneratedArtifactsError',
      message: expect.stringContaining('scopeCoverage'),
    });
  });

  it('returns fresh path arrays so callers cannot mutate the registry', () => {
    const first = generatedArtifactPaths();
    first.pop();
    expect(generatedArtifactPaths()).toEqual(EXPECTED_PATHS);
  });

  it('rejects invalid paths instead of treating them as unrelated', () => {
    expect(() => isGeneratedArtifactPath('')).toThrow(GeneratedArtifactsError);
    expect(() => isGeneratedArtifactPath('/README.md')).toThrow(GeneratedArtifactsError);
    expect(() => isGeneratedArtifactPath('../README.md')).toThrow(GeneratedArtifactsError);
    expect(() =>
      isGeneratedArtifactPath(42 as unknown as string),
    ).toThrow(GeneratedArtifactsError);
    expect(() => isGeneratedArtifactPath('C:README.md')).toThrow(GeneratedArtifactsError);
    expect(() => isGeneratedArtifactPath('file:///README.md')).toThrow(
      GeneratedArtifactsError,
    );
    expect(() => isGeneratedArtifactPath('README.md/.')).toThrow(
      GeneratedArtifactsError,
    );
    expect(() => isGeneratedArtifactPath('src/*.ts')).toThrow(GeneratedArtifactsError);
    expect(isGeneratedArtifactPath('src/app/foo.ts')).toBe(false);
    expect(isGeneratedArtifactPath('docs/')).toBe(false);
    expect(isGeneratedArtifactPath('.')).toBe(false);
  });

  it('normalizes ./ and duplicated separators when recognizing a generated path', () => {
    expect(isGeneratedArtifactPath('./README.md')).toBe(true);
    expect(isGeneratedArtifactPath('docs//framework.md')).toBe(true);
    expect(isGeneratedArtifactPath('docs\\framework.md')).toBe(true);
  });
});

describe('scope triggers', () => {
  it('matches the Zhen Sha size snapshot for a source file under src/games/zhen-sha/', () => {
    const ids = artifactIds(['src/games/zhen-sha/x.ts']);
    expect(ids).toContain('zhen-sha-production-size');
    expect(withChangeIds(['src/games/zhen-sha/x.ts'])).toContain(
      'zhen-sha-production-size',
    );
  });

  it('matches the e2e count lock for a new tests/e2e spec and exposes the files that must change together', () => {
    const affected = artifactsAffectedByScope(['tests/e2e/foo.spec.ts']);
    const e2e = affected.find((artifact) => artifact.id === 'e2e-test-counts');
    expect(e2e?.commit).toBe('with-change');
    expect([...(e2e?.paths ?? [])].sort()).toEqual(
      [
        'README.md',
        'docs/framework.md',
        'docs/snake-design.md',
        'tests/unit/browser-coverage-docs.test.ts',
        'tests/unit/e2e-doc-counts.test.ts',
        'tests/unit/snake-design-docs.test.ts',
      ].sort(),
    );
    expect(e2e?.paths).toContain('docs/snake-design.md');
    expect(e2e?.paths).toContain('tests/unit/browser-coverage-docs.test.ts');
    expect(e2e?.paths).toContain('tests/unit/snake-design-docs.test.ts');
    expect(withChangeIds(['tests/e2e/foo.spec.ts'])).toEqual(['e2e-test-counts']);
  });

  it('matches only the never unit-test counts for a tests/unit change', () => {
    const affected = artifactsAffectedByScope(['tests/unit/foo.test.ts']);
    expect(affected.map((artifact) => artifact.id)).toEqual(['unit-test-counts']);
    expect(affected.every((artifact) => artifact.commit === 'never')).toBe(true);
    expect(withChangeIds(['tests/unit/foo.test.ts'])).toEqual([]);
  });

  it('flags the budget documents and baseline bytes as never for a src change', () => {
    const affected = artifactsAffectedByScope(['src/app/foo.ts']);
    expect(affected.map((artifact) => artifact.id)).toEqual([
      'unit-test-counts',
      'budget-docs',
      'score-baseline-bytes',
    ]);
    expect(affected.every((artifact) => artifact.commit === 'never')).toBe(true);
    expect(withChangeIds(['src/app/foo.ts'])).toEqual([]);
    expect(withChangeIds(['src/app/foo.ts'])).not.toContain('zhen-sha-production-size');
  });

  it('flags the budget and baseline artifacts as never for build-shaping inputs', () => {
    for (const scope of [
      'index.html',
      'vite.config.ts',
      'public/icon.svg',
      'package-lock.json',
    ]) {
      expect(artifactIds([scope]), `${scope} 未触发预算产物`).toEqual([
        'budget-docs',
        'score-baseline-bytes',
      ]);
      expect(withChangeIds([scope]), `${scope} 不应要求 with-change 覆盖`).toEqual([]);
    }
  });

  it('does not require README.md, docs/framework.md or docs/score-baseline.json for a src scope', () => {
    const scope = ['src/app/foo.ts'];
    const affected = artifactsAffectedByScope(scope);
    expect(affected.filter((artifact) => artifact.commit === 'with-change')).toEqual([]);
    for (const path of ['README.md', 'docs/framework.md', 'docs/score-baseline.json']) {
      expect(scopeCoversPath(scope, path), `${path} 不应被覆盖`).toBe(false);
    }
  });

  it('matches the e2e count lock for a Playwright project change', () => {
    expect(withChangeIds(['playwright.config.ts'])).toEqual(['e2e-test-counts']);
  });

  it('matches the never unit-test counts for a Vitest config change', () => {
    expect(artifactIds(['vitest.config.ts'])).toEqual(['unit-test-counts']);
  });

  it('treats a scope entry as a directory prefix, including broader parents', () => {
    expect(artifactIds(['src/games/zhen-sha/'])).toEqual([
      'unit-test-counts',
      'budget-docs',
      'score-baseline-bytes',
      'zhen-sha-production-size',
    ]);
    expect(artifactIds(['src/games/zhen-sha'])).toContain('zhen-sha-production-size');
    expect(artifactIds(['src'])).toContain('zhen-sha-production-size');
    expect(artifactIds(['tests'])).toEqual(
      expect.arrayContaining(['unit-test-counts', 'e2e-test-counts']),
    );
  });

  it('conservatively flags test-only directory edits', () => {
    expect(artifactIds(['src/app/foo.test.ts'])).toEqual([
      'unit-test-counts',
      'budget-docs',
      'score-baseline-bytes',
    ]);
    expect(withChangeIds(['src/app/foo.test.ts'])).toEqual([]);
    expect(withChangeIds(['src/games/zhen-sha/view.test.ts'])).toContain(
      'zhen-sha-production-size',
    );
  });

  it('treats . and ./ as the repository root', () => {
    const all = GENERATED_ARTIFACTS.map((artifact) => artifact.id);
    expect(artifactIds(['.'])).toEqual(all);
    expect(artifactIds(['./'])).toEqual(all);
    expect(scopeCoversPath(['.'], 'docs/framework.md')).toBe(true);
  });

  it('rejects wildcard scopes instead of silently matching nothing', () => {
    for (const scope of ['*', '**', '**/*', 'src/*.ts']) {
      expect(
        () => artifactsAffectedByScope([scope]),
        `${scope} 应被拒绝`,
      ).toThrow(GeneratedArtifactsError);
    }
  });

  it('does not trigger any with-change artifact for a docs-only change', () => {
    expect(
      withChangeIds([
        'README.md',
        'docs/framework.md',
        'docs/snake-design.md',
        'docs/score-baseline.json',
        'docs/zhen-sha-production-size.json',
      ]),
    ).toEqual([]);
  });

  it('returns an empty list for an empty scope and rejects malformed scopes', () => {
    expect(artifactsAffectedByScope([])).toEqual([]);
    expect(() => artifactsAffectedByScope('src/' as unknown as string[])).toThrow(
      GeneratedArtifactsError,
    );
    expect(() => artifactsAffectedByScope([42 as unknown as string])).toThrow(
      GeneratedArtifactsError,
    );
    expect(() => artifactsAffectedByScope(['/abs/path'])).toThrow(GeneratedArtifactsError);
    expect(() => artifactsAffectedByScope(['src/../secret'])).toThrow(
      GeneratedArtifactsError,
    );
    expect(() => artifactsAffectedByScope([''])).toThrow(GeneratedArtifactsError);
  });
});

describe('acceptance self-coverage checks', () => {
  it('no longer treats check:budget-docs or check:score-baseline as self-coverage checks', () => {
    expect(ACCEPTANCE_SELF_COVERAGE_CHECKS.map((rule) => rule.token)).toEqual([
      'test:unit',
      '单测',
      'ci:container',
    ]);
    expect(
      acceptanceSelfCoverageChecks('跑通 npm run check:budget-docs 再交付'),
    ).toEqual([]);
    expect(
      acceptanceSelfCoverageChecks('npm run check:score-baseline 退出 0'),
    ).toEqual([]);
    for (const artifact of GENERATED_ARTIFACTS) {
      expect(
        acceptanceRequiresSelfCoverage('跑通 npm run check:budget-docs', artifact),
        `${artifact.id} 不应因 check:budget-docs 要求自身覆盖`,
      ).toBe(false);
      expect(
        acceptanceRequiresSelfCoverage('npm run check:score-baseline', artifact),
        `${artifact.id} 不应因 check:score-baseline 要求自身覆盖`,
      ).toBe(false);
    }
  });

  it('lets test:unit, 单测 and ci:container force every with-change artifact', () => {
    for (const acceptance of ['npm run test:unit', '补齐单测', 'npm run ci:container']) {
      expect(
        acceptanceSelfCoverageChecks(acceptance),
        `${acceptance} 应命中一条规则`,
      ).toHaveLength(1);
      for (const artifact of GENERATED_ARTIFACTS) {
        expect(
          acceptanceRequiresSelfCoverage(acceptance, artifact),
          `${acceptance} -> ${artifact.id}`,
        ).toBe(artifact.commit === 'with-change');
      }
    }
  });

  it('does not match longer script names or unrelated acceptance text', () => {
    expect(
      acceptanceSelfCoverageChecks('npm run check:budget 与 npm run verify:doc-counts'),
    ).toEqual([]);
    expect(acceptanceSelfCoverageChecks('check:budget-docs-extra')).toEqual([]);
    expect(acceptanceSelfCoverageChecks('test:unitary')).toEqual([]);
    expect(acceptanceSelfCoverageChecks('子任务验收标准')).toEqual([]);
    expect(
      acceptanceRequiresSelfCoverage('子任务验收标准', artifactById('budget-docs')),
    ).toBe(false);
  });

  it('rejects non-string acceptance and invalid artifact records', () => {
    expect(() =>
      acceptanceSelfCoverageChecks(42 as unknown as string),
    ).toThrow(GeneratedArtifactsError);
    expect(() =>
      acceptanceRequiresSelfCoverage('test:unit', null as never),
    ).toThrow(GeneratedArtifactsError);
  });
});

describe('scopeCoversPath', () => {
  it('accepts the exact files of an artifact', () => {
    const e2e = artifactById('e2e-test-counts');
    const exactScope = [
      'README.md',
      'docs/framework.md',
      'docs/snake-design.md',
      'tests/unit/e2e-doc-counts.test.ts',
      'tests/unit/browser-coverage-docs.test.ts',
      'tests/unit/snake-design-docs.test.ts',
    ];
    for (const path of e2e.paths) {
      expect(scopeCoversPath(exactScope, path), `${path} 未被覆盖`).toBe(true);
    }
  });

  it('reports the paths a partial scope still misses', () => {
    const e2e = artifactById('e2e-test-counts');
    const partial = ['README.md', 'tests/unit/e2e-doc-counts.test.ts'];
    const missing = e2e.paths.filter((path) => !scopeCoversPath(partial, path));
    expect(missing).toEqual([
      'docs/framework.md',
      'docs/snake-design.md',
      'tests/unit/browser-coverage-docs.test.ts',
      'tests/unit/snake-design-docs.test.ts',
    ]);
  });

  it('requires an e2e change to cover the WebKit spec list and snake design doc guard', () => {
    const e2e = artifactById('e2e-test-counts');
    const scopeWithoutDoc = [
      'tests/e2e/foo.spec.ts',
      'README.md',
      'docs/framework.md',
      'docs/snake-design.md',
      'tests/unit/e2e-doc-counts.test.ts',
      'tests/unit/snake-design-docs.test.ts',
    ];
    const missing = e2e.paths.filter((path) => !scopeCoversPath(scopeWithoutDoc, path));
    expect(missing).toEqual(['tests/unit/browser-coverage-docs.test.ts']);

    const snakePath = 'tests/unit/snake-design-docs.test.ts';
    const scopeWithoutSnakeDoc = [
      'tests/e2e/foo.spec.ts',
      'README.md',
      'docs/framework.md',
      'docs/snake-design.md',
      'tests/unit/e2e-doc-counts.test.ts',
      'tests/unit/browser-coverage-docs.test.ts',
    ];
    expect(scopeCoversPath(scopeWithoutSnakeDoc, snakePath)).toBe(false);
    expect(scopeCoversPath([...scopeWithoutSnakeDoc, snakePath], snakePath)).toBe(true);
    const missingSnake = e2e.paths.filter(
      (candidate) => !scopeCoversPath(scopeWithoutSnakeDoc, candidate),
    );
    expect(missingSnake).toEqual([snakePath]);
  });

  it('rejects unrelated paths and directory-shaped file arguments', () => {
    expect(scopeCoversPath(['README.md', 'tests/unit/'], 'docs/framework.md')).toBe(
      false,
    );
    expect(scopeCoversPath(['src/games/zhen-sha/'], 'docs/framework.md')).toBe(false);
    expect(scopeCoversPath([], 'README.md')).toBe(false);
    expect(scopeCoversPath(['README.md/'], 'README.md')).toBe(false);
    expect(scopeCoversPath(['./docs/'], 'docs/framework.md')).toBe(true);
    expect(() => scopeCoversPath(['src/'], 'docs/')).toThrow(GeneratedArtifactsError);
  });
});
