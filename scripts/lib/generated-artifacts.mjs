/**
 * Single source of truth for the repository's generated artifacts (#856).
 *
 * A generated artifact is a file whose bytes are derived from other tracked
 * inputs, not authored directly: test counts, gzip budget numbers, the score
 * baseline and the Zhen Sha production-size snapshot. A subtask must either
 * leave those files to the CI generators or put every file of an affected
 * artifact into its own scope, so the plan can prove the sync commands will
 * run in the same change. This module records, per artifact:
 *
 * - `commit`: `never` means the generated fragment in those files is produced
 *   by CI or by a post-merge workflow and a pull request must not rewrite that
 *   fragment; `with-change` means every file carrying the artifact must enter
 *   the scope of the subtask that changes the inputs. One path can carry both
 *   a `never` fragment and a `with-change` fragment: README.md and
 *   docs/framework.md hold CI-generated unit-test counts and budget numbers
 *   plus with-change e2e counts. For a shared path the `with-change` record
 *   governs whether the path must be in scope; the `never` record only covers
 *   its generated fragment.
 * - `paths`: the repository-relative files that carry the artifact. Paths may
 *   appear in more than one artifact when the same file holds independent
 *   generated fragments (for example `docs/score-baseline.json` stores both
 *   the unit-test count and the exact gzip bytes). Registry paths are
 *   normalized at load, so they are canonical files with no `./` or trailing
 *   slash.
 * - `scopeCoverage`: how a task hit discharges the artifact in its plan scope.
 *   `'self'` requires every artifact path to sit in the scope of the task that
 *   triggered the artifact; `'self-or-downstream'` accepts either that task or
 *   a finishing task in its transitive `depends_on` closure. `e2e-test-counts`
 *   is `'self'` because the count files belong to the same change as the e2e
 *   spec that changes them; the `commit: 'never'` record's value is declarative
 *   only because that fragment is never committed by a pull request.
 * - `triggers`: conservative repository-relative scope prefixes or file paths
 *   whose change can invalidate the artifact. A directory prefix also matches
 *   test-only edits under it (for example `src/app/foo.test.ts` matches
 *   `src/`); the artifact's paths must then still be in scope even if the
 *   bytes happen to stay the same. A task that edits only an artifact file
 *   changes no trigger and is not flagged: regenerating a lock or snapshot is
 *   handled by the artifact's own record.
 * - `updateCommands`: commands that generate or rewrite the artifact in the
 *   working tree (for example `npm run budget:docs:write`), or the
 *   build/measurement commands that print the authoritative values when no
 *   writer exists. `verifyScripts` names the `package.json` scripts that check
 *   the artifact against the build and still fail on drift.
 *
 * Nothing here reads the file system or spawns a process: the promise of the
 * contract is testable without a build, and callers (the scope CLI and the
 * unit tests) only consume plain records.
 */

/** Commit modes an artifact can declare. */
export const ARTIFACT_COMMIT_MODES = Object.freeze(['never', 'with-change']);

/** Scope coverage modes a with-change artifact can declare. */
export const ARTIFACT_SCOPE_COVERAGES = Object.freeze(['self', 'self-or-downstream']);

/** Logical kinds of generated artifacts. */
export const ARTIFACT_KINDS = Object.freeze([
  'doc-counts',
  'e2e-counts',
  'budget-docs',
  'baseline-bytes',
  'size-snapshot',
]);

/**
 * Verification commands or phrases a task's `acceptance` can require. When a
 * rule matches, the hitting task must cover every path of the matching
 * `with-change` artifacts in its own scope, exactly like `scopeCoverage:
 * 'self'`, so a downstream sync task cannot pay for them instead.
 *
 * `artifactIds` names the artifacts the rule applies to; `null` means every
 * `with-change` artifact the task's scope hits. `check:budget-docs` and
 * `check:score-baseline` are not rules: `budget-docs` and
 * `score-baseline-bytes` are `commit: 'never'`, so those two commands stay
 * required verify gates without forcing a scope cover. Command tokens match as
 * whole script names; the CJK phrase `单测` matches as a plain substring.
 */
export const ACCEPTANCE_SELF_COVERAGE_CHECKS = Object.freeze(
  [
    { token: 'test:unit', artifactIds: null },
    { token: '单测', artifactIds: null },
    { token: 'ci:container', artifactIds: null },
  ].map((rule) =>
    Object.freeze({
      token: rule.token,
      artifactIds:
        rule.artifactIds === null
          ? null
          : Object.freeze([...rule.artifactIds]),
    }),
  ),
);

/** Raised when a registry record or a scope argument violates the contract. */
export class GeneratedArtifactsError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'GeneratedArtifactsError';
  }
}

function describeValue(value) {
  if (value === undefined) return 'undefined';
  if (typeof value === 'symbol') return value.toString();
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * @typedef {{ path: string, directory: boolean }} NormalizedPath
 */

/**
 * @typedef {object} GeneratedArtifact
 * @property {string} id
 * @property {string} kind
 * @property {'never' | 'with-change'} commit
 * @property {'self' | 'self-or-downstream'} scopeCoverage
 * @property {string[]} paths
 * @property {string[]} triggers
 * @property {string[]} updateCommands
 * @property {string[]} verifyScripts
 * @property {string} note
 */

/**
 * Normalize one repository-relative path or scope prefix.
 *
 * Backslashes, a leading `./`, duplicate separators and a trailing slash are
 * tolerated; absolute paths, drive letters, URL schemes, wildcards, `..`
 * segments, embedded `.` segments and empty values are rejected so a typo
 * cannot silently escape the repository or silently match nothing.
 *
 * @param {unknown} value
 * @param {string} label
 * @returns {NormalizedPath}
 */
function normalizePath(value, label) {
  if (typeof value !== 'string') {
    throw new GeneratedArtifactsError(
      `${label} 必须是仓库相对路径字符串（实际：${describeValue(value)}）`,
    );
  }
  const raw = value.trim();
  if (raw.length === 0) {
    throw new GeneratedArtifactsError(`${label} 不能为空字符串`);
  }

  const unified = raw.replaceAll('\\', '/');
  if (
    unified.startsWith('/') ||
    /^[A-Za-z]:/.test(unified) ||
    unified.includes('://')
  ) {
    throw new GeneratedArtifactsError(
      `${label} 必须是仓库相对路径（实际：${JSON.stringify(value)}）`,
    );
  }

  const segments = [];
  let sawContent = false;
  for (const segment of unified.split('/')) {
    if (segment === '') continue;
    if (segment === '.') {
      if (sawContent) {
        throw new GeneratedArtifactsError(
          `${label} 只允许开头的 "./"（实际：${JSON.stringify(value)}）`,
        );
      }
      continue;
    }
    if (segment === '..') {
      throw new GeneratedArtifactsError(
        `${label} 不能包含 ".."（实际：${JSON.stringify(value)}）`,
      );
    }
    if (/[*?[\]]/.test(segment)) {
      throw new GeneratedArtifactsError(
        `${label} 不支持通配符，请列出具体目录或文件（实际：${JSON.stringify(value)}）`,
      );
    }
    segments.push(segment);
    sawContent = true;
  }
  if (segments.length === 0) {
    throw new GeneratedArtifactsError(
      `${label} 必须指向仓库内的路径（实际：${JSON.stringify(value)}）`,
    );
  }

  return { path: segments.join('/'), directory: unified.endsWith('/') };
}

/**
 * Normalize one artifact record and freeze it together with its nested lists.
 *
 * Paths are rewritten to their canonical file form and triggers keep a
 * trailing slash only when they are directory prefixes, so exported records
 * never depend on how the literal was typed.
 *
 * @param {GeneratedArtifact} artifact
 * @returns {GeneratedArtifact}
 */
function freezeArtifact(artifact) {
  if (!ARTIFACT_SCOPE_COVERAGES.includes(artifact.scopeCoverage)) {
    throw new GeneratedArtifactsError(
      `${artifact.id}.scopeCoverage 非法（合法：${ARTIFACT_SCOPE_COVERAGES.join(', ')}；实际：${describeValue(artifact.scopeCoverage)}）`,
    );
  }
  artifact.paths = artifact.paths.map((path, index) => {
    const normalized = normalizePath(path, `${artifact.id}.paths[${index}]`);
    if (normalized.directory) {
      throw new GeneratedArtifactsError(
        `${artifact.id}.paths[${index}] 必须是文件路径（实际：${JSON.stringify(path)}）`,
      );
    }
    return normalized.path;
  });
  artifact.triggers = artifact.triggers.map((trigger, index) => {
    const normalized = normalizePath(trigger, `${artifact.id}.triggers[${index}]`);
    return normalized.directory ? `${normalized.path}/` : normalized.path;
  });

  Object.freeze(artifact.paths);
  Object.freeze(artifact.triggers);
  Object.freeze(artifact.updateCommands);
  Object.freeze(artifact.verifyScripts);
  return Object.freeze(artifact);
}

/**
 * Every generated artifact the repository tracks.
 *
 * The unit-test count fragment of the four files is generated by the CI
 * `Generate doc test counts` step and committed afterwards by
 * `doc-counts-sync`, so a pull request never commits that fragment; only that
 * unit-test count line is exempt, while the e2e count line in
 * `docs/snake-design.md` changes with the e2e count lock. The budget numbers
 * and exact baseline bytes are generated from the build with
 * `npm run budget:docs:write` and written back by the post-merge sync, so a
 * pull request never commits them either; `check:budget-docs` and
 * `check:score-baseline` still verify them against `dist/`. The e2e count lock
 * and the Zhen Sha size snapshot must change together with the inputs that
 * invalidate them.
 */
export const GENERATED_ARTIFACTS = Object.freeze(
  [
    {
      id: 'unit-test-counts',
      kind: 'doc-counts',
      commit: 'never',
      scopeCoverage: 'self-or-downstream',
      paths: [
        'README.md',
        'docs/framework.md',
        'docs/snake-design.md',
        'docs/score-baseline.json',
      ],
      triggers: ['src/', 'tests/unit/', 'vitest.config.ts'],
      updateCommands: ['npm run docs:counts:write'],
      verifyScripts: ['verify:doc-counts'],
      note: '单测计数由 CI 的 Generate doc test counts 生成，合并后 doc-counts-sync 只提交这四个文件的计数片段；PR 不提交计数改动。该豁免只覆盖单测计数行，docs/snake-design.md 的 e2e 计数另按 e2e-test-counts 随清单同步；docs/score-baseline.json 的 entryGzipBytes/totalJsGzipBytes 另按 score-baseline-bytes 由生成流程写回，PR 不提交。',
    },
    {
      id: 'e2e-test-counts',
      kind: 'e2e-counts',
      commit: 'with-change',
      scopeCoverage: 'self',
      paths: [
        'README.md',
        'docs/framework.md',
        'docs/snake-design.md',
        'tests/unit/e2e-doc-counts.test.ts',
        'tests/unit/browser-coverage-docs.test.ts',
        'tests/unit/snake-design-docs.test.ts',
      ],
      triggers: ['tests/e2e/', 'playwright.config.ts'],
      updateCommands: ['npx playwright test --list'],
      verifyScripts: ['test:unit'],
      note: '改 e2e 用例或 Playwright 项目后，必须同一次改动内同步 README.md、docs/framework.md、docs/snake-design.md 的 e2e 计数行、EXPECTED_E2E_COUNTS，以及 tests/unit/browser-coverage-docs.test.ts 的 WebKit spec 清单与计数；tests/unit/snake-design-docs.test.ts 的贪食蛇 e2e 分项守卫必须与 e2e 计数同一次改动同步；docs/snake-design.md 只有 CI 生成的单测计数行按 unit-test-counts 豁免，其 e2e 计数必须随本清单同步。',
    },
    {
      id: 'budget-docs',
      kind: 'budget-docs',
      commit: 'never',
      scopeCoverage: 'self-or-downstream',
      paths: ['README.md', 'docs/framework.md'],
      triggers: ['src/', 'index.html', 'vite.config.ts', 'public/', 'package-lock.json'],
      updateCommands: ['npm run budget:docs:write'],
      verifyScripts: ['check:budget-docs'],
      note: '构建产物体积变化时，由 npm run budget:docs:write 按 dist/ 生成 README「验证」段与 docs/framework.md 第 14 节的数字，只写工作区、PR 不提交；合并后由统一同步任务写回 main，check:budget-docs 仍校验文档与 dist 一致。',
    },
    {
      id: 'score-baseline-bytes',
      kind: 'baseline-bytes',
      commit: 'never',
      scopeCoverage: 'self-or-downstream',
      paths: ['docs/score-baseline.json'],
      triggers: ['src/', 'index.html', 'vite.config.ts', 'public/', 'package-lock.json'],
      updateCommands: ['npm run budget:docs:write'],
      verifyScripts: ['check:score-baseline'],
      note: 'entryGzipBytes 与 totalJsGzipBytes 由 npm run budget:docs:write 按 dist/ 生成，只写工作区、PR 不提交，合并后由统一同步任务写回；check:score-baseline 仍校验与 dist/ 逐字节一致；unitTests 字段仍由单测计数生成器维护。',
    },
    {
      id: 'zhen-sha-production-size',
      kind: 'size-snapshot',
      commit: 'with-change',
      scopeCoverage: 'self-or-downstream',
      paths: ['docs/zhen-sha-production-size.json'],
      triggers: ['src/games/zhen-sha/'],
      updateCommands: ['npm run sync:zhen-sha-size'],
      verifyScripts: ['test:unit'],
      note: '快照只统计 src/games/zhen-sha/ 下的非测试源文件；触发前缀是目录级的，测试文件改动也会命中，此时把快照路径写进 scope 即可，无需改字节。',
    },
  ].map(freezeArtifact),
);

const TRIGGERS_BY_ARTIFACT = new Map(
  GENERATED_ARTIFACTS.map((artifact) => [
    artifact.id,
    Object.freeze(
      artifact.triggers.map((trigger, index) =>
        Object.freeze(normalizePath(trigger, `${artifact.id}.triggers[${index}]`)),
      ),
    ),
  ]),
);

const ALL_ARTIFACT_PATHS = Object.freeze(
  [...new Set(GENERATED_ARTIFACTS.flatMap((artifact) => artifact.paths))].sort(),
);

/**
 * Every repository-relative path that carries a generated artifact, sorted and
 * deduplicated.
 *
 * @returns {string[]}
 */
export function generatedArtifactPaths() {
  return [...ALL_ARTIFACT_PATHS];
}

/**
 * Normalize a list of scope entries, rejecting non-arrays and invalid paths.
 *
 * `.` and `./` mean the repository root and match every artifact; wildcard
 * patterns are rejected so a repo-wide task cannot silently match nothing.
 *
 * @param {unknown} scopeEntries
 * @returns {NormalizedPath[]}
 */
function normalizeScopeEntries(scopeEntries) {
  if (!Array.isArray(scopeEntries)) {
    throw new GeneratedArtifactsError(
      `scopeEntries 必须是字符串数组（实际：${describeValue(scopeEntries)}）`,
    );
  }
  return scopeEntries.map((entry, index) => {
    if (typeof entry === 'string') {
      const raw = entry.trim();
      if (raw === '.' || raw === './') return { path: '', directory: true };
    }
    return normalizePath(entry, `scopeEntries[${index}]`);
  });
}

/**
 * Whether one scope entry reaches a trigger.
 *
 * A trigger ending in `/` is a directory prefix, so naming any descendant or
 * a broader parent directory matches it. A file trigger matches the same file
 * or a scope entry that is one of its parent directories: the entry `src`
 * covers `src/index.html`, while `public/` does not cover `index.html`. The
 * repository-root entry covers everything.
 *
 * @param {NormalizedPath} entry
 * @param {NormalizedPath} trigger
 * @returns {boolean}
 */
function entryMatchesTrigger(entry, trigger) {
  if (entry.path === '') return true;
  if (entry.path === trigger.path) return trigger.directory || !entry.directory;
  if (trigger.directory) {
    if (entry.path.startsWith(`${trigger.path}/`)) return true;
    return trigger.path.startsWith(`${entry.path}/`);
  }
  return trigger.path.startsWith(`${entry.path}/`);
}

/**
 * Return the artifacts whose generated inputs a scope touches.
 *
 * Scope entries are repository-relative files or directory prefixes taken
 * verbatim from a plan task's `scope`; `.` means the repository root. Every
 * artifact with at least one matching trigger is returned in registry order,
 * both `never` and `with-change`; callers that enforce commit requirements
 * filter on `artifact.commit`, where a path shared by both modes is governed
 * by the `with-change` record.
 *
 * @param {readonly string[]} scopeEntries
 * @returns {GeneratedArtifact[]}
 */
export function artifactsAffectedByScope(scopeEntries) {
  const entries = normalizeScopeEntries(scopeEntries);
  if (entries.length === 0) return [];

  return GENERATED_ARTIFACTS.filter((artifact) => {
    const triggers = TRIGGERS_BY_ARTIFACT.get(artifact.id) ?? [];
    return triggers.some((trigger) =>
      entries.some((entry) => entryMatchesTrigger(entry, trigger)),
    );
  });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Whether `acceptance` names one acceptance check rule. Script commands are
 * matched as whole tokens so a longer script name cannot satisfy them by
 * accident; a CJK phrase such as `单测` matches as a plain substring.
 *
 * @param {string} acceptance
 * @param {string} token
 * @returns {boolean}
 */
function containsAcceptanceToken(acceptance, token) {
  if (/^\p{Script=Han}+$/u.test(token)) return acceptance.includes(token);
  const pattern = new RegExp(
    `(?:^|[^A-Za-z0-9_:-])${escapeRegExp(token)}(?![A-Za-z0-9_:-])`,
    'i',
  );
  return pattern.test(acceptance);
}

/**
 * The self-coverage check tokens a task's `acceptance` requires, in registry
 * order. An empty list means the task's acceptance does not force its own
 * scope and the existing `scopeCoverage` rules apply.
 *
 * @param {string} acceptance
 * @returns {string[]}
 */
export function acceptanceSelfCoverageChecks(acceptance) {
  if (typeof acceptance !== 'string') {
    throw new GeneratedArtifactsError(
      `acceptance 必须是字符串（实际：${describeValue(acceptance)}）`,
    );
  }
  return ACCEPTANCE_SELF_COVERAGE_CHECKS.filter((rule) =>
    containsAcceptanceToken(acceptance, rule.token),
  ).map((rule) => rule.token);
}

/**
 * Whether a task's `acceptance` forces it to cover every path of `artifact` in
 * its own scope. Only `with-change` artifacts can be forced; `commit: 'never'`
 * fragments stay outside scope, so `budget-docs` and `score-baseline-bytes`
 * never match even when `acceptance` names `check:budget-docs` or
 * `check:score-baseline`. `test:unit`, `单测` and `ci:container` force every
 * `with-change` artifact the task hits.
 *
 * @param {string} acceptance
 * @param {GeneratedArtifact} artifact
 * @returns {boolean}
 */
export function acceptanceRequiresSelfCoverage(acceptance, artifact) {
  if (
    artifact === null ||
    typeof artifact !== 'object' ||
    typeof artifact.id !== 'string' ||
    typeof artifact.commit !== 'string'
  ) {
    throw new GeneratedArtifactsError(
      `artifact 必须是生成产物记录（实际：${describeValue(artifact)}）`,
    );
  }
  if (artifact.commit !== 'with-change') return false;
  const checks = acceptanceSelfCoverageChecks(acceptance);
  return ACCEPTANCE_SELF_COVERAGE_CHECKS.some(
    (rule) =>
      checks.includes(rule.token) &&
      (rule.artifactIds === null || rule.artifactIds.includes(artifact.id)),
  );
}

/**
 * Whether `filePath` is one of the generated files.
 *
 * The check is exact after path normalization: a directory or an unrelated
 * path under a generated file's directory is not itself a generated artifact.
 * `.` and `./` (the repository root) are not files and return false; other
 * invalid values throw instead of being treated as unrelated.
 *
 * @param {string} filePath
 * @returns {boolean}
 */
export function isGeneratedArtifactPath(filePath) {
  if (typeof filePath === 'string') {
    const raw = filePath.trim();
    if (raw === '.' || raw === './') return false;
  }
  const normalized = normalizePath(filePath, 'filePath');
  if (normalized.directory) return false;
  return ALL_ARTIFACT_PATHS.includes(normalized.path);
}

/**
 * Whether the scope covers one repository-relative file path.
 *
 * This shares the prefix rules with {@link artifactsAffectedByScope}, so a
 * plan validator can require an affected artifact's paths without duplicating
 * the matching semantics.
 *
 * @param {readonly string[]} scopeEntries
 * @param {string} filePath
 * @returns {boolean}
 */
export function scopeCoversPath(scopeEntries, filePath) {
  const entries = normalizeScopeEntries(scopeEntries);
  const target = normalizePath(filePath, 'filePath');
  if (target.directory) {
    throw new GeneratedArtifactsError(
      `filePath 必须是文件路径，不能以 "/" 结尾（实际：${JSON.stringify(filePath)}）`,
    );
  }
  return entries.some((entry) =>
    entryMatchesTrigger(entry, { path: target.path, directory: false }),
  );
}
