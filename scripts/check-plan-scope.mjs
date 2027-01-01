#!/usr/bin/env node
/**
 * Validate a decomposition plan against the generated-artifact registry (#856).
 *
 * A `.plan/tasks.json` plan names one issue and 1..6 subtasks. Each subtask
 * declares the repository paths it touches (`scope`), so this CLI can prove,
 * before any worker starts, that every `commit: 'with-change'` generated
 * artifact is covered according to its `scopeCoverage` mode: `'self'` requires
 * the task that invalidates the artifact to name every path in its own scope,
 * while `'self-or-downstream'` also accepts a finishing sync task in its
 * transitive `depends_on` closure.
 *
 * The registry (`scripts/lib/generated-artifacts.mjs`) stays the single source
 * of truth: scope entries are normalized with `artifactsAffectedByScope()` and
 * paths are matched with `scopeCoversPath()`, exactly like the contract tests.
 * `commit: 'never'` artifacts (the CI-generated unit-test count lines, the
 * generated budget documents and the exact score-baseline bytes) only print an
 * informational hint; a pull request never commits those fragments. Budget
 * numbers and baseline bytes are generated into the worktree by
 * `npm run budget:docs:write` and written back after merge. The e2e count in
 * `docs/snake-design.md` is not exempt: it stays a `with-change` artifact and
 * must be covered by `e2e-test-counts`.
 *
 * A task's `acceptance` can additionally require its own scope to cover an
 * affected `with-change` artifact: requiring `test:unit`, `单测` or
 * `ci:container` forces every `with-change` artifact the task's scope hits.
 * Those cases use the same self-only coverage rule as `scopeCoverage: 'self'`,
 * so a downstream finishing task cannot pay instead. `check:budget-docs` and
 * `check:score-baseline` remain required verify gates, but their artifacts are
 * `commit: 'never'`, so they no longer force scope coverage.
 *
 * A task scope that names an existing `X.mjs` or `X.js` file must also cover
 * the hand-written `X.d.mts` declaration next to it: updating the module's
 * exports without its declaration breaks `tsc` for consumers, so the
 * declaration has to sit in the same task's scope. A directory prefix that
 * reaches both files satisfies the rule; file existence is probed from the
 * repository root (the CLI's current working directory by default).
 *
 * Every task's `acceptance` must also account for every required gate of the
 * CI `verify` job. The shared `scripts/lib/plan-acceptance-gate.mjs` contract
 * parses the full local entry (`npm run ci:container -- --e2e`), individual
 * verify commands, targeted test commands and explicit exemptions of the form
 * `豁免 <门禁项>（由 <task-id> 承接）`. A targeted command such as
 * `npx vitest run src/games/snake` does not cover the full `test:unit` gate;
 * a missing gate must be delegated to an existing non-self task; remote-only
 * gates (`pr-evidence-links` and `webkit-narrow-smoke`) are exempt
 * automatically. Unknown gates, malformed exemptions and invalid assignees are
 * reported as rule violations.
 *
 * Exit codes: 0 plan passes, 1 a rule is violated, 2 the plan file is missing,
 * its JSON cannot be parsed or the command line is invalid.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  GeneratedArtifactsError,
  acceptanceRequiresSelfCoverage,
  acceptanceSelfCoverageChecks,
  artifactsAffectedByScope,
  scopeCoversPath,
} from './lib/generated-artifacts.mjs';
import {
  EXEMPTION_EXAMPLE,
  EXEMPTION_SYNTAX,
  FULL_GATE_COMMAND,
  FULL_GATE_COMMAND_DEFAULT,
  REMOTE_ONLY_GATE_IDS,
  parseAcceptanceGates,
} from './lib/plan-acceptance-gate.mjs';

/** Plan path used when no positional argument is given. */
export const DEFAULT_PLAN_PATH = '.plan/tasks.json';

/** A decomposition plan has at least this many subtasks. */
export const MIN_TASKS = 1;

/** A decomposition plan has at most this many subtasks. */
export const MAX_TASKS = 6;

/** `owner/repo#123`: the source issue a plan was decomposed from. */
const ISSUE_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d+$/;

/** Fields every task must fill with a non-empty string. */
const REQUIRED_TEXT_FIELDS = Object.freeze(['title', 'detail', 'acceptance']);

export const USAGE = `Usage: node scripts/check-plan-scope.mjs [plan-path]

按 scripts/lib/generated-artifacts.mjs 的生成产物清单校验拆解计划
（默认 ${DEFAULT_PLAN_PATH}）：

- issue 必须匹配 owner/repo#编号；
- tasks 为 ${MIN_TASKS}..${MAX_TASKS} 条，id 唯一非空，title/detail/acceptance 非空，
  depends_on 只引用存在的 id 且无自环、无环；
- scope 非空，每项是仓库相对文件或目录前缀；
- 任务 scope 精确列出仓库中存在的 X.mjs 或 X.js、且同目录存在 X.d.mts
  声明文件时，必须同时覆盖该 X.d.mts（目录前缀同时覆盖两者时不报错）；
  文件存在性以当前工作目录（仓库根）为准；
- 命中 commit=with-change 生成产物的任务按产物的 scopeCoverage 校验覆盖：
  scopeCoverage=self 要求命中任务自身 scope 覆盖全部 paths，依赖它的收尾
  同步任务（depends_on 传递闭包）不能代缴（e2e-test-counts 即 self）；
  scopeCoverage=self-or-downstream 可由命中任务自身或依赖它的收尾同步任务覆盖；
- 任务验收标准 acceptance 要求跑通 test:unit（含「单测」）或 ci:container 时对应该任务 scope 命中的全部 commit=with-change 产物；命中时该任务必须在自身 scope 覆盖对应产物的全部 paths，与 scopeCoverage=self 同口径，不能由 depends_on 下游收尾任务代缴；未要求这些检查时仍按各产物自身的 scopeCoverage 规则覆盖；check:budget-docs 与 check:score-baseline 仍是防漂移校验命令（budget-docs 与 score-baseline-bytes 为 commit=never，PR 不提交、不再要求 scope 覆盖）；
- commit=never 产物（单测计数行、预算文档与 score 基线字节）只提示「CI 生成、PR 不提交」，无需 scope 覆盖；预算文档与基线字节由 npm run budget:docs:write 生成、合并后写回，check:budget-docs 与 check:score-baseline 仍是校验命令；docs/snake-design.md 的 e2e 计数不豁免，仍按 e2e-test-counts 随清单同步；
- 每条任务的 acceptance 必须覆盖 CI verify（.github/workflows/ci.yml）的
  全部必需门禁：可写明完整本地入口 ${FULL_GATE_COMMAND}（默认本地入口
  ${FULL_GATE_COMMAND_DEFAULT} 不覆盖 test:e2e 与 check:e2e-flakes），或逐项
  列出对应的 verify 命令（如 npm run <script>、pre-commit run、
  node scripts/check-e2e-flakes.mjs）；定向测试（如
  npx vitest run src/games/snake）不能冒充全量 test:unit。缺失门禁用
  「${EXEMPTION_SYNTAX}」明确交给存在且非自身的任务承接，未知门禁、
  豁免格式错误与无效承接任务都会报错；远端专属门禁
  ${REMOTE_ONLY_GATE_IDS.join(', ')} 自动豁免，无需写进 acceptance。

Options:
  plan-path     计划文件路径，默认 ${DEFAULT_PLAN_PATH}
  -h, --help    显示本帮助

Exit codes: 0 通过；1 规则不满足；2 文件缺失、JSON 解析失败或用法错误。`;

/** Base class for the CLI's expected failures. */
export class PlanScopeError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'PlanScopeError';
  }
}

/** Invalid command line: unknown option or too many positional arguments. */
export class PlanScopeUsageError extends PlanScopeError {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'PlanScopeUsageError';
  }
}

/** The plan file cannot be read or does not contain valid JSON. */
export class PlanScopeIoError extends PlanScopeError {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'PlanScopeIoError';
  }
}

/**
 * Describe an arbitrary value inside a diagnostic without throwing on cycles
 * or symbols.
 *
 * @param {unknown} value
 * @returns {string}
 */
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
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {value is string}
 */
function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Parse the command line.
 *
 * `-h` / `--help` wins even when a plan path is also present. Every other
 * argument that starts with `-` is an unknown option; at most one positional
 * plan path is accepted.
 *
 * @param {readonly string[]} argv
 * @returns {{ help: boolean, path: string }}
 */
export function parseArgs(argv) {
  const positionals = [];
  for (const argument of argv) {
    if (argument === '-h' || argument === '--help') {
      return { help: true, path: DEFAULT_PLAN_PATH };
    }
    if (argument.startsWith('-')) {
      throw new PlanScopeUsageError(`未知参数：${argument}`);
    }
    positionals.push(argument);
  }
  if (positionals.length > 1) {
    throw new PlanScopeUsageError(
      `只能指定一个计划文件路径（多余参数：${positionals[1]}）`,
    );
  }
  return { help: false, path: positionals[0] ?? DEFAULT_PLAN_PATH };
}

/**
 * Read and parse one plan file.
 *
 * A missing/unreadable file and malformed JSON are both exit-code-2 I/O
 * errors, distinct from a parsed plan that violates a rule.
 *
 * @param {string} planPath
 * @returns {unknown}
 */
export function readPlan(planPath) {
  let text;
  try {
    text = readFileSync(planPath, 'utf8');
  } catch (error) {
    throw new PlanScopeIoError(`无法读取计划文件 ${planPath}：${errorMessage(error)}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new PlanScopeIoError(`无法解析 JSON（${planPath}）：${errorMessage(error)}`);
  }
}

/**
 * One parsed task the dependency and coverage checks work on. `id`,
 * `acceptance` and `scope` stay `null` when the raw task did not provide a
 * usable value.
 *
 * @typedef {object} ValidatedTask
 * @property {string | null} id
 * @property {string | null} acceptance
 * @property {string[]} dependsOn
 * @property {string[] | null} scope
 */

/**
 * Find every dependency cycle in the declared `depends_on` graph, each as a
 * closed walk (`t1 → t2 → t1`). Cycles are deduplicated by rotating each walk
 * to its lexicographically smallest id.
 *
 * @param {ValidatedTask[]} tasks
 * @returns {string[][]}
 */
function findDependencyCycles(tasks) {
  const byId = new Map();
  for (const task of tasks) {
    if (task.id !== null && !byId.has(task.id)) byId.set(task.id, task);
  }

  const state = new Map(); // 0 = unvisited, 1 = on the DFS stack, 2 = done
  const stack = [];
  const seen = new Set();
  const cycles = [];

  /** @param {string} id */
  function visit(id) {
    const current = byId.get(id);
    if (current === undefined) return;
    state.set(id, 1);
    stack.push(id);

    for (const dependency of current.dependsOn) {
      if (dependency === id || !byId.has(dependency)) continue;
      const dependencyState = state.get(dependency) ?? 0;
      if (dependencyState === 1) {
        const start = stack.indexOf(dependency);
        const walk = [...stack.slice(start), dependency];
        const key = cycleKey(walk);
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push(walk);
        }
      } else if (dependencyState === 0) {
        visit(dependency);
      }
    }

    stack.pop();
    state.set(id, 2);
  }

  for (const id of byId.keys()) {
    if ((state.get(id) ?? 0) === 0) visit(id);
  }
  return cycles;
}

/**
 * Rotate a closed walk to its lexicographically smallest id so one cycle
 * reported from different DFS entry points compares equal.
 *
 * @param {string[]} walk
 * @returns {string}
 */
function cycleKey(walk) {
  const nodes = walk.slice(0, -1);
  if (nodes.length === 0) return '';
  let start = 0;
  for (let index = 1; index < nodes.length; index += 1) {
    if (String(nodes[index]) < String(nodes[start])) start = index;
  }
  return [...nodes.slice(start), ...nodes.slice(0, start)].join('>');
}

/**
 * Format one missing-coverage failure: the task, the artifact, the paths that
 * are still uncovered, the commands that would sync/verify the artifact, and
 * how the artifact's `scopeCoverage` mode (or the task's acceptance-required
 * check) allows those paths to be covered.
 *
 * @param {string} taskId
 * @param {import('./lib/generated-artifacts.mjs').GeneratedArtifact} artifact
 * @param {string[]} missing
 * @param {string[]} [acceptanceChecks] Acceptance checks forcing self coverage.
 * @returns {string}
 */
function formatCoverageProblem(taskId, artifact, missing, acceptanceChecks = []) {
  const handling =
    acceptanceChecks.length > 0
      ? `  处理：任务 ${taskId} 的验收标准 acceptance 要求跑通 ${acceptanceChecks.join(' / ')}，命中产物 ${artifact.id} 必须与 scopeCoverage=self 同口径，由任务 ${taskId} 自身 scope 覆盖全部路径；依赖它的收尾同步任务不能代缴。`
      : artifact.scopeCoverage === 'self'
        ? `  处理：该产物 scopeCoverage=self，必须由任务 ${taskId} 自身 scope 覆盖全部路径；依赖它的收尾同步任务不能代缴。`
        : `  处理：该产物 scopeCoverage=self-or-downstream，把这些路径加入任务 ${taskId} 的 scope，或由依赖该任务的收尾同步任务（depends_on 传递闭包）覆盖。`;
  return [
    `任务 ${taskId} 命中生成产物 ${artifact.id}（${artifact.kind}），scope 未覆盖以下路径：`,
    ...missing.map((path) => `  - ${path}`),
    `  同步命令：${artifact.updateCommands.join(' && ')}`,
    `  校验脚本：${artifact.verifyScripts.map((script) => `npm run ${script}`).join(' / ')}`,
    handling,
  ].join('\n');
}

/**
 * Format the missing CI verify gates of one task's `acceptance`, plus the
 * remedy: list the commands, use the full local entry, or delegate each
 * missing gate to an existing non-self task with the exemption syntax.
 *
 * @param {string} taskId
 * @param {import('./lib/plan-acceptance-gate.mjs').AcceptanceGateResult} result
 * @returns {string}
 */
function formatMissingAcceptanceGates(taskId, result) {
  const lines = [
    `任务 ${taskId} 的 acceptance 未覆盖 CI verify 必需门禁：${result.missing.join(', ')}。`,
  ];
  if (result.directedTests.length > 0) {
    lines.push(
      `  定向测试命令 ${result.directedTests
        .map((command) => `"${command}"`)
        .join('、')} 只运行部分用例，不能替代全量 npm run test:unit，也无法覆盖其他 verify 门禁。`,
    );
  }
  lines.push(
    `  补救：在 acceptance 中补齐缺失门禁对应的 verify 命令（如 npm run typecheck、pre-commit run --all-files、node scripts/check-e2e-flakes.mjs），` +
      `或写明完整本地入口 ${FULL_GATE_COMMAND}（默认本地入口 ${FULL_GATE_COMMAND_DEFAULT} 不覆盖 test:e2e 与 check:e2e-flakes）；` +
      `也可用「${EXEMPTION_SYNTAX}」把缺失门禁交给存在且非自身的任务承接（例如：${EXEMPTION_EXAMPLE}）。`,
  );
  if (result.automaticExemptions.length > 0) {
    lines.push(
      `  远端专属门禁 ${result.automaticExemptions.join(', ')} 自动豁免，无需写进 acceptance。`,
    );
  }
  return lines.join('\n');
}

/**
 * Options for the repository file probes `validatePlan` uses to pair an
 * `X.mjs` / `X.js` scope entry with its sibling `X.d.mts` declaration.
 *
 * @typedef {object} ValidatePlanOptions
 * @property {string} [repoRoot] Repository root the default probe resolves
 *   paths against; defaults to `process.cwd()`.
 * @property {(relativePath: string) => boolean} [fileExists] Custom existence
 *   probe for a repository-relative path (using `/` separators); overrides the
 *   filesystem under `repoRoot`, so callers can supply a virtual tree.
 */

/** File extensions whose sibling `.d.mts` declaration must be in scope. */
const DECLARATION_SOURCE_PATTERN = /\.(?:mjs|js)$/;

/**
 * Normalize one already-validated scope entry to its repo-relative path and
 * whether it was written as a directory prefix (trailing slash).
 *
 * @param {string} entry
 * @returns {{ path: string, directory: boolean } | null}
 */
function normalizeScopeEntry(entry) {
  const unified = entry.trim().replaceAll('\\', '/');
  const directory = unified.endsWith('/');
  const path = unified
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.')
    .join('/');
  if (path === '') return null;
  return { path, directory };
}

/**
 * The sibling TypeScript declaration path for an `X.mjs` / `X.js` file.
 *
 * @param {string} sourcePath
 * @returns {string | null}
 */
function siblingDeclarationPath(sourcePath) {
  if (!DECLARATION_SOURCE_PATTERN.test(sourcePath)) return null;
  return sourcePath.replace(DECLARATION_SOURCE_PATTERN, '.d.mts');
}

/**
 * Validate one parsed plan.
 *
 * Structural rules (issue, task count, ids, required text, dependencies) are
 * checked first. Only a structurally valid plan reaches the artifact-coverage
 * and declaration-coverage checks, so one typo does not bury the output under
 * derived failures.
 *
 * @param {unknown} plan
 * @param {ValidatePlanOptions} [options]
 * @returns {{ problems: string[], hints: string[] }}
 */
export function validatePlan(plan, options = {}) {
  const repoRoot = resolve(options.repoRoot ?? process.cwd());
  const fileExists =
    options.fileExists ??
    ((relativePath) => existsSync(join(repoRoot, relativePath)));

  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const hints = [];

  if (!isPlainObject(plan)) {
    return { problems: ['计划根节点必须是 JSON 对象'], hints };
  }

  if (!isNonEmptyString(plan.issue) || !ISSUE_PATTERN.test(plan.issue.trim())) {
    problems.push(
      `issue 必须匹配 owner/repo#编号（实际：${describeValue(plan.issue)}）`,
    );
  }

  if (!Array.isArray(plan.tasks)) {
    problems.push('tasks 必须是数组');
    return { problems, hints };
  }

  if (plan.tasks.length < MIN_TASKS || plan.tasks.length > MAX_TASKS) {
    problems.push(
      `tasks 必须为 ${MIN_TASKS}..${MAX_TASKS} 条（实际：${plan.tasks.length} 条）`,
    );
  }

  /** @type {ValidatedTask[]} */
  const tasks = [];
  plan.tasks.forEach((rawTask, index) => {
    const label = `tasks[${index}]`;
    if (!isPlainObject(rawTask)) {
      problems.push(`${label} 必须是对象`);
      return;
    }

    /** @type {string | null} */
    let id = null;
    if (!isNonEmptyString(rawTask.id)) {
      problems.push(`${label}.id 必须是非空字符串`);
    } else {
      id = rawTask.id.trim();
    }

    for (const field of REQUIRED_TEXT_FIELDS) {
      if (!isNonEmptyString(rawTask[field])) {
        problems.push(`${label}.${field} 必须是非空字符串`);
      }
    }

    /** @type {string | null} */
    let acceptance = null;
    if (isNonEmptyString(rawTask.acceptance)) {
      acceptance = rawTask.acceptance;
    }

    /** @type {string[]} */
    const dependsOn = [];
    if (rawTask.depends_on !== undefined) {
      if (!Array.isArray(rawTask.depends_on)) {
        problems.push(`${label}.depends_on 必须是 id 数组`);
      } else {
        rawTask.depends_on.forEach((dependency, dependencyIndex) => {
          if (!isNonEmptyString(dependency)) {
            problems.push(
              `${label}.depends_on[${dependencyIndex}] 必须是非空字符串`,
            );
          } else {
            dependsOn.push(dependency.trim());
          }
        });
      }
    }

    /** @type {string[] | null} */
    let scope = null;
    if (!Array.isArray(rawTask.scope)) {
      problems.push(`${label}.scope 必须是字符串数组`);
    } else if (rawTask.scope.length === 0) {
      problems.push(`${label}.scope 不能为空`);
    } else {
      /** @type {string[]} */
      const validScope = [];
      rawTask.scope.forEach((entry, scopeIndex) => {
        try {
          // The registry owns the normalization rules: absolute paths, drive
          // letters, URLs, `..`, wildcards and empty strings all throw here.
          artifactsAffectedByScope([entry]);
          validScope.push(/** @type {string} */ (entry));
        } catch (error) {
          if (!(error instanceof GeneratedArtifactsError)) throw error;
          // The registry labels its one-element input `scopeEntries[0]`; drop
          // that inner index so the message points at this plan's entry only.
          const detail = errorMessage(error).replace(
            /^scopeEntries\[\d+\]\s*/,
            '',
          );
          problems.push(`${label}.scope[${scopeIndex}] 非法：${detail}`);
        }
      });
      scope = validScope;
    }

    tasks.push({ id, acceptance, dependsOn, scope });
  });

  const knownIds = new Set();
  const duplicateIds = new Set();
  for (const task of tasks) {
    if (task.id === null) continue;
    if (knownIds.has(task.id)) duplicateIds.add(task.id);
    knownIds.add(task.id);
  }
  for (const id of duplicateIds) {
    problems.push(`tasks 里的 id 重复：${id}`);
  }

  for (const task of tasks) {
    if (task.id === null) continue;
    for (const dependency of task.dependsOn) {
      if (dependency === task.id) {
        problems.push(`任务 ${task.id} 的 depends_on 不能引用自身（自环）`);
      } else if (!knownIds.has(dependency)) {
        problems.push(
          `任务 ${task.id} 的 depends_on 引用了不存在的 id：${dependency}`,
        );
      }
    }
  }

  for (const cycle of findDependencyCycles(tasks)) {
    problems.push(`depends_on 存在依赖环：${cycle.join(' → ')}`);
  }

  if (problems.length > 0) return { problems, hints };

  /**
   * @type {ValidatedTask[]}
   */
  const validTasks = tasks.filter(
    (task) => task.id !== null && task.scope !== null,
  );

  // Every task's acceptance must cover the required CI verify gates or
  // explicitly exempt them to an existing non-self task. The shared contract
  // owns command parsing, targeted-test rejection and exemption validation.
  /** @type {Map<string, import('./lib/plan-acceptance-gate.mjs').AcceptanceGateResult>} */
  const gateResults = new Map();
  for (const task of validTasks) {
    if (task.id === null || task.acceptance === null) continue;
    const gateResult = parseAcceptanceGates(task.acceptance, {
      selfTaskId: task.id,
      taskIds: knownIds,
    });
    gateResults.set(task.id, gateResult);
    for (const error of gateResult.errors) {
      problems.push(`任务 ${task.id} 的 acceptance 门禁错误：${error}`);
    }
    if (gateResult.missing.length > 0) {
      problems.push(formatMissingAcceptanceGates(task.id, gateResult));
    }
  }

  /** @type {Map<string, ValidatedTask[]>} */
  const dependents = new Map();
  for (const task of validTasks) {
    if (task.id === null) continue;
    for (const dependency of task.dependsOn) {
      const list = dependents.get(dependency) ?? [];
      list.push(task);
      dependents.set(dependency, list);
    }
  }

  /**
   * Every task reachable by following `depends_on` edges in reverse: the tasks
   * that transitively depend on `taskId`, i.e. the finishing sync tasks that
   * may own the artifact paths instead.
   *
   * @param {string} taskId
   * @returns {ValidatedTask[]}
   */
  function downstreamTasks(taskId) {
    /** @type {ValidatedTask[]} */
    const result = [];
    const visited = new Set([taskId]);
    const queue = [...(dependents.get(taskId) ?? [])];
    while (queue.length > 0) {
      const next = queue.shift();
      if (next === undefined || next.id === null || visited.has(next.id)) continue;
      visited.add(next.id);
      result.push(next);
      queue.push(...(dependents.get(next.id) ?? []));
    }
    return result;
  }

  for (const task of validTasks) {
    if (task.id === null || task.scope === null) continue;
    const acceptance = task.acceptance ?? '';
    const baseAcceptanceChecks = acceptanceSelfCoverageChecks(acceptance);
    // A full test:unit run can also be written as `npx vitest run` or
    // `npm test`; the gate contract recognizes those, so treat covered
    // test:unit gates like the literal `test:unit` token when deciding
    // whether hit with-change artifacts must be self-covered. Exempting the
    // gate to another task does not count as covering it here.
    const coversFullUnitGate =
      gateResults.get(task.id)?.covered.includes('test:unit') ?? false;
    const forcesAllArtifacts = baseAcceptanceChecks.some(
      (check) =>
        check === 'test:unit' ||
        check === '单测' ||
        check === 'ci:container',
    );
    const acceptanceChecks =
      coversFullUnitGate && !forcesAllArtifacts
        ? [...baseAcceptanceChecks, 'test:unit']
        : baseAcceptanceChecks;
    const affected = artifactsAffectedByScope(task.scope);
    for (const artifact of affected) {
      if (artifact.commit === 'never') {
        if (artifact.id === 'unit-test-counts') {
          hints.push(
            `提示: 任务 ${task.id} 命中生成产物 ${artifact.id}（${artifact.kind}）：` +
              '仅单测计数行由 CI 生成、PR 不提交，无需 scope 覆盖；' +
              'docs/snake-design.md 的 e2e 计数不豁免，仍按 e2e-test-counts 随清单同步。',
          );
        } else {
          hints.push(
            `提示: 任务 ${task.id} 命中生成产物 ${artifact.id}（${artifact.kind}）：` +
              `由 ${artifact.updateCommands.join(' && ')} 生成、合并后由统一同步任务写回，` +
              'PR 不提交，无需 scope 覆盖；' +
              `${artifact.verifyScripts
                .map((script) => `npm run ${script}`)
                .join(' / ')} 仍是防漂移校验命令。`,
          );
        }
        continue;
      }

      const missing = artifact.paths.filter(
        (path) => !scopeCoversPath(task.scope, path),
      );
      if (missing.length === 0) continue;

      // `scopeCoverage: 'self'` artifacts and artifacts whose verification the
      // task's acceptance requires must be covered by the triggering task
      // itself; only `'self-or-downstream'` artifacts without such a required
      // check may delegate missing paths to finishing tasks in the reverse
      // `depends_on` closure.
      const forcedByAcceptance =
        acceptanceRequiresSelfCoverage(acceptance, artifact) ||
        (coversFullUnitGate && artifact.commit === 'with-change');
      let uncovered = missing;
      if (artifact.scopeCoverage === 'self-or-downstream' && !forcedByAcceptance) {
        const finishingScopes = downstreamTasks(task.id).map((dependent) =>
          dependent.scope === null ? [] : dependent.scope,
        );
        uncovered = missing.filter(
          (path) => !finishingScopes.some((scope) => scopeCoversPath(scope, path)),
        );
      }
      if (uncovered.length === 0) continue;

      problems.push(
        formatCoverageProblem(
          task.id,
          artifact,
          uncovered,
          forcedByAcceptance ? acceptanceChecks : [],
        ),
      );
    }
  }

  // A task that explicitly names an existing X.mjs / X.js must also cover the
  // sibling X.d.mts declaration: TypeScript resolves that hand-written file
  // for the module, so leaving it out makes the task edit an unscoped file (or
  // fail typecheck). Directory prefixes that reach both paths, including `.`,
  // satisfy the rule; only the task's own scope is consulted.
  for (const task of validTasks) {
    if (task.id === null || task.scope === null) continue;
    const reported = new Set();
    for (const entry of task.scope) {
      const normalized = normalizeScopeEntry(entry);
      if (normalized === null || normalized.directory) continue;
      const sourcePath = normalized.path;
      const declarationPath = siblingDeclarationPath(sourcePath);
      if (declarationPath === null) continue;
      if (reported.has(declarationPath)) continue;
      if (!fileExists(sourcePath) || !fileExists(declarationPath)) continue;
      if (scopeCoversPath(task.scope, declarationPath)) continue;
      reported.add(declarationPath);
      problems.push(
        `任务 ${task.id} 的 scope 命中 ${sourcePath}，但未覆盖同目录声明文件 ${declarationPath}：` +
          `请把 ${declarationPath} 加入 scope（或用同时覆盖两者的目录前缀）。`,
      );
    }
  }

  return { problems, hints };
}

/**
 * Run the CLI and return its exit code.
 *
 * @param {readonly string[]} [argv]
 * @returns {number}
 */
export function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`error: ${errorMessage(error)}\n\n${USAGE}`);
    return 2;
  }

  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  let plan;
  try {
    plan = readPlan(options.path);
  } catch (error) {
    if (error instanceof PlanScopeIoError) {
      console.error(`error: ${error.message}`);
      return 2;
    }
    throw error;
  }

  const { problems, hints } = validatePlan(plan, { repoRoot: process.cwd() });
  for (const hint of hints) console.log(hint);

  if (problems.length > 0) {
    console.error(`FAIL: 发现 ${problems.length} 处拆解范围问题：`);
    for (const problem of problems) {
      console.error(`  - ${problem.replaceAll('\n', '\n    ')}`);
    }
    return 1;
  }

  console.log(`OK: ${options.path} 通过拆解范围校验。`);
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  process.exitCode = main(process.argv.slice(2));
}
