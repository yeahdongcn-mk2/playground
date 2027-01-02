/**
 * Shared contract between plan task acceptance commands and the CI verify gate
 * (Issue #1742 t1).
 *
 * The registry below is the single source of truth for three things:
 *
 * - the gating steps of the remote `verify` job in `.github/workflows/ci.yml`,
 *   in execution order (preparation/setup steps such as `npm ci` or
 *   `Generate doc test counts` are not gates and are listed in
 *   `VERIFY_PREPARATION_STEPS`);
 * - the equivalent local step in `scripts/run-ci-container.mjs`, where
 *   `npm run ci:container` runs every default gate and `--e2e` additionally
 *   runs `test:e2e` and `check:e2e-flakes`;
 * - the gates that only the remote PR workflow can run: the independent
 *   `pr-evidence-links` job (pull_request events only) and the `WebKit narrow
 *   screenshot smoke test` step in `verify`, which are registered as automatic
 *   exemptions instead of local steps.
 *
 * `parseAcceptanceGates()` is pure: it never reads files or runs commands. It
 * scans a task's `acceptance` text for the full local gate entry, individual
 * verify commands, targeted test commands and explicit exemption declarations
 * of the form `豁免 <门禁项>（由 <task-id> 承接）`, then reports what is covered,
 * what is still missing, the parsed exemptions and any format errors.
 *
 * A targeted command such as `npx vitest run src/games/snake` (or
 * `npm run test:unit -- tests/unit/foo.test.ts` and
 * `npm run test:unit tests/unit/foo.test.ts`) is reported in `directedTests`
 * and deliberately does not cover the full `test:unit` gate.
 */

/** Full local gate entry, including the e2e gates appended by `--e2e`. */
export const FULL_GATE_COMMAND = 'npm run ci:container -- --e2e';

/** Default local gate entry; covers the default gates but not the e2e gates. */
export const FULL_GATE_COMMAND_DEFAULT = 'npm run ci:container';

/** Explicit exemption syntax accepted in task acceptance text. */
export const EXEMPTION_SYNTAX = '豁免 <门禁项>（由 <task-id> 承接）';

/** Ready-to-copy valid exemption example. */
export const EXEMPTION_EXAMPLE = '豁免 test:e2e（由 t2 承接）';

/**
 * Ordered gating steps of the remote CI workflow.
 *
 * `remoteJob` names the ci.yml job that owns the gate. Gates in `verify` follow
 * its execution order; `pr-evidence-links` is an independent pull_request-only
 * job, not a `verify` step. `remoteStep` must equal the `name` of a `run` step
 * in `remoteJob`. `localStep` is the canonical step name in
 * `scripts/run-ci-container.mjs` (`null` for remote-only gates). `enabledBy`
 * says whether the step belongs to the default local entry (`default`), is
 * appended by `--e2e` (`e2e`), or runs only in the remote pull-request
 * workflow (`remote`).
 */
export const ACCEPTANCE_GATES = Object.freeze([
  Object.freeze({
    id: 'pre-commit',
    remoteJob: 'verify',
    remoteStep: 'Run pre-commit checks',
    localStep: 'pre-commit',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze(['pre-commit checks']),
  }),
  Object.freeze({
    id: 'pr-evidence-links',
    remoteJob: 'pr-evidence-links',
    remoteStep: 'PR evidence links',
    localStep: null,
    enabledBy: 'remote',
    autoExempt: true,
    remoteOnlyReason:
      '由独立的 pr-evidence-links job 运行，只在 pull_request 事件触发，需要 PR 正文、改动文件与 GITHUB_TOKEN，并通过网络校验证据 URL 返回 200；本地容器入口没有等价步骤，登记为自动豁免。',
    aliases: Object.freeze(['check:pr-evidence-links']),
  }),
  Object.freeze({
    id: 'typecheck',
    remoteJob: 'verify',
    remoteStep: 'Typecheck',
    localStep: 'typecheck',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'lint',
    remoteJob: 'verify',
    remoteStep: 'Lint and module boundaries',
    localStep: 'lint',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'test:unit',
    remoteJob: 'verify',
    remoteStep: 'Unit tests',
    localStep: 'test:unit',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze(['unit tests', '单测']),
  }),
  Object.freeze({
    id: 'verify:doc-counts',
    remoteJob: 'verify',
    remoteStep: 'Verify doc test counts',
    localStep: 'verify:doc-counts',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'verify:screenshots:doc-dims',
    remoteJob: 'verify',
    remoteStep: 'Screenshot doc dimensions',
    localStep: 'verify:screenshots:doc-dims',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'verify:screenshots:sha256',
    remoteJob: 'verify',
    remoteStep: 'Screenshot evidence sha256 manifest',
    localStep: 'verify:screenshots:sha256',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'build',
    remoteJob: 'verify',
    remoteStep: 'Production build',
    localStep: 'build',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'check:pages-build',
    remoteJob: 'verify',
    remoteStep: 'Pages build check',
    localStep: 'check:pages-build',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'check:pwa',
    remoteJob: 'verify',
    remoteStep: 'PWA artifacts',
    localStep: 'check:pwa',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'check:budget',
    remoteJob: 'verify',
    remoteStep: 'Bundle budget',
    localStep: 'check:budget',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'check:budget-docs',
    remoteJob: 'verify',
    remoteStep: 'Budget docs',
    localStep: 'check:budget-docs',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'check:score-baseline',
    remoteJob: 'verify',
    remoteStep: 'Score baseline bytes',
    localStep: 'check:score-baseline',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'score',
    remoteJob: 'verify',
    remoteStep: 'Score baseline',
    localStep: 'score',
    enabledBy: 'default',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze([]),
  }),
  Object.freeze({
    id: 'test:e2e',
    remoteJob: 'verify',
    remoteStep: 'End-to-end tests',
    localStep: 'test:e2e',
    enabledBy: 'e2e',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze(['e2e']),
  }),
  Object.freeze({
    id: 'check:e2e-flakes',
    remoteJob: 'verify',
    remoteStep: 'Check target e2e flakes',
    localStep: 'check:e2e-flakes',
    enabledBy: 'e2e',
    autoExempt: false,
    remoteOnlyReason: null,
    aliases: Object.freeze(['e2e flakes']),
  }),
  Object.freeze({
    id: 'webkit-narrow-smoke',
    remoteJob: 'verify',
    remoteStep: 'WebKit narrow screenshot smoke test',
    localStep: null,
    enabledBy: 'remote',
    autoExempt: true,
    remoteOnlyReason:
      '需要在 WebKit 中重拍窄屏截图并校验捕获日志；本地容器入口只校验已提交的截图证据，不在本地重拍，登记为自动豁免。',
    aliases: Object.freeze([
      'screenshots:minesweeper:webkit-narrow',
      'webkit narrow screenshot smoke',
    ]),
  }),
]);

/** Canonical gate ids in registry order. */
export const GATE_IDS = Object.freeze(ACCEPTANCE_GATES.map((gate) => gate.id));

/** Gate ids that only the remote pull-request workflow can run. */
export const REMOTE_ONLY_GATE_IDS = Object.freeze(
  ACCEPTANCE_GATES.filter((gate) => gate.autoExempt).map((gate) => gate.id),
);

/**
 * `verify` job `run` steps that are setup or working-tree preparation, not
 * gates. Tests assert that every `run` step of the job is either a gate
 * `remoteStep` or one of these names, so adding a new gate to ci.yml cannot
 * silently escape the acceptance contract.
 */
export const VERIFY_PREPARATION_STEPS = Object.freeze([
  'Trust the git workspace in the container',
  'Install dependencies',
  'Install pre-commit',
  'Generate doc test counts',
  'Generate budget docs',
]);

/**
 * Local `scripts/run-ci-container.mjs` steps that prepare the working tree
 * instead of gating it. `budget:docs:write` mirrors the remote `Generate budget
 * docs` preparation step above; it writes the budget lines into the working
 * tree only, runs as a prerequisite of both budget gates in the default and
 * explicit selections, and leaves the `check:budget-docs` /
 * `check:score-baseline` gates unchanged.
 */
export const LOCAL_PREPARATION_STEPS = Object.freeze(['budget:docs:write']);

/**
 * Local steps that have no dedicated remote `verify` step. The local entry
 * runs `verify:screenshots:webkit` explicitly before `build`, while the remote
 * job covers the same script indirectly inside `npm run score`.
 */
export const LOCAL_ONLY_STEPS = Object.freeze(['verify:screenshots:webkit']);

/** npm verify commands that cover one gate. */
const NPM_SCRIPT_GATES = Object.freeze({
  typecheck: 'typecheck',
  lint: 'lint',
  'verify:doc-counts': 'verify:doc-counts',
  'verify:screenshots:doc-dims': 'verify:screenshots:doc-dims',
  'verify:screenshots:sha256': 'verify:screenshots:sha256',
  build: 'build',
  'check:pages-build': 'check:pages-build',
  'check:pwa': 'check:pwa',
  'check:budget': 'check:budget',
  'check:budget-docs': 'check:budget-docs',
  'check:score-baseline': 'check:score-baseline',
  score: 'score',
  'test:e2e': 'test:e2e',
  'check:pr-evidence-links': 'pr-evidence-links',
  'screenshots:minesweeper:webkit-narrow': 'webkit-narrow-smoke',
});

const GATE_BY_ID = new Map(ACCEPTANCE_GATES.map((gate) => [gate.id, gate]));

function normalizeGateName(value) {
  return value.trim().replace(/\s+/gu, ' ').toLowerCase();
}

const GATE_ALIASES = new Map();
for (const gate of ACCEPTANCE_GATES) {
  for (const name of [gate.id, gate.remoteStep, ...gate.aliases]) {
    GATE_ALIASES.set(normalizeGateName(name), gate);
  }
}

/** Resolve a gate id, remote step name or alias from an exempt declaration. */
function resolveGateName(name) {
  return GATE_ALIASES.get(normalizeGateName(name)) ?? null;
}

const TOKEN_CHAR_PATTERN = /[A-Za-z0-9_:=.,/@+*?~^<>-]/;
const WHITESPACE_PATTERN = /\s/u;
const EXEMPTION_KEYWORD = '豁免';
const TASK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const EXEMPTION_DECLARATION_PATTERN =
  /^豁免\s+([^\s（(][^（(]*?)\s*[（(]\s*由\s+([^\s）)]+)\s*承接\s*[）)]/u;
const EXEMPTION_DELIMITER_PATTERN = /[\n\r；;。`，,]/u;

/** Read whitespace-separated command tokens, stopping at prose/punctuation. */
function readTokens(text, start) {
  const tokens = [];
  let index = start;
  while (index < text.length) {
    let cursor = index;
    while (text[cursor] === ' ' || text[cursor] === '\t') {
      cursor += 1;
    }
    if (cursor === index) {
      break;
    }
    if (cursor >= text.length || !TOKEN_CHAR_PATTERN.test(text[cursor])) {
      break;
    }
    let end = cursor;
    while (end < text.length && TOKEN_CHAR_PATTERN.test(text[end])) {
      end += 1;
    }
    tokens.push(text.slice(cursor, end));
    index = end;
  }
  return { tokens, end: index };
}

/**
 * Read arguments passed to an npm script. npm forwards arguments given after
 * the script name both with and without a leading `--` separator, so both
 * forms narrow (or invalidate) a gate; the separator itself is discarded.
 */
function readNpmScriptArgs(text, scriptEnd) {
  const separator = /^\s+--(?=\s|$)/.exec(text.slice(scriptEnd));
  const argsStart =
    separator === null ? scriptEnd : scriptEnd + separator[0].length;
  const { tokens, end } = readTokens(text, argsStart);
  return { tokens, end };
}

/**
 * Whether the given Vitest/test arguments narrow the run to specific files,
 * projects or test names instead of running the full unit-test suite.
 */
function testArgumentsAreTargeted(tokens) {
  const filterOptions = new Set([
    '-t',
    '--testNamePattern',
    '--grep',
    '--project',
    '--shard',
    '--changed',
    '--related',
    '--dir',
    '--root',
  ]);
  // Options that take a value in Vitest 5.1.0's CLI config. `--coverage` is a
  // boolean flag (argument: ""), so it does not consume the following path.
  const valueOptions = new Set([
    '--reporter',
    '--outputFile',
    '--config',
    '--environment',
    '--testTimeout',
    '--hookTimeout',
    '--maxWorkers',
    '--pool',
    '--execArgv',
    '--bail',
  ]);
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === 'run' || token === 'watch' || token === '--') {
      continue;
    }
    if (!token.startsWith('-')) {
      return true;
    }
    const name = token.split('=')[0];
    if (filterOptions.has(name)) {
      return true;
    }
    if (!token.includes('=') && valueOptions.has(name)) {
      index += 1;
    }
  }
  return false;
}

function addCovered(covered, gateId) {
  if (gateId !== undefined && GATE_BY_ID.has(gateId)) {
    covered.add(gateId);
  }
}

/**
 * Parse a task's acceptance text against the shared CI gate registry.
 *
 * @param {string} acceptance task acceptance text.
 * @param {{ selfTaskId?: string | null, taskIds?: Iterable<string> | null }} [options]
 *   `selfTaskId` rejects an exemption delegated to the task itself; `taskIds`
 *   rejects exemptions whose assignee is not a task in the plan. When either
 *   is omitted, only syntax and gate-name validity are checked.
 * @returns {{
 *   covered: string[],
 *   missing: string[],
 *   exemptions: { gate: string, taskId: string, raw: string }[],
 *   errors: string[],
 *   directedTests: string[],
 *   automaticExemptions: string[],
 *   fullGate: 'default' | 'e2e' | null,
 *   ok: boolean,
 * }}
 */
export function parseAcceptanceGates(acceptance, options = {}) {
  if (typeof acceptance !== 'string') {
    throw new TypeError('parseAcceptanceGates needs the acceptance text as a string.');
  }
  const { selfTaskId = null, taskIds = null } = options;
  const knownTaskIds =
    taskIds === null || taskIds === undefined ? null : new Set(taskIds);

  const covered = new Set();
  const directedTests = [];
  const errors = [];
  let fullGate = null;

  const recordFullGate = (kind) => {
    if (kind === 'e2e') {
      fullGate = 'e2e';
    } else if (fullGate === null) {
      fullGate = 'default';
    }
  };

  // `npm run <script>` commands, including `npm run ci:container` and
  // `npm run test:unit`.
  for (const match of acceptance.matchAll(
    /\bnpm\s+run\s+([A-Za-z0-9][A-Za-z0-9:_-]*)/g,
  )) {
    const script = match[1];
    const scriptEnd = match.index + match[0].length;
    const { tokens, end } = readNpmScriptArgs(acceptance, scriptEnd);
    const raw = acceptance.slice(match.index, end).trim();

    if (script === 'ci:container') {
      if (tokens.length === 0) {
        recordFullGate('default');
      } else if (tokens.length === 1 && tokens[0] === '--e2e') {
        recordFullGate('e2e');
      } else {
        errors.push(
          `npm run ci:container 的附加参数 "${tokens.join(' ')}" 不是全量门禁入口；` +
            `请使用 ${FULL_GATE_COMMAND} 或 ${FULL_GATE_COMMAND_DEFAULT}。`,
        );
      }
      continue;
    }

    if (script === 'test' || script === 'test:unit') {
      if (testArgumentsAreTargeted(tokens)) {
        directedTests.push(raw);
      } else {
        addCovered(covered, 'test:unit');
      }
      continue;
    }

    addCovered(covered, NPM_SCRIPT_GATES[script]);
  }

  // `npm test` runs the full unit-test suite unless narrowed by arguments.
  // The lookahead rejects longer names such as `npm test:unit` or
  // `npm test-foo`, which npm does not treat as the `test` script.
  for (const match of acceptance.matchAll(/\bnpm\s+test(?![\w:.-])/g)) {
    const commandEnd = match.index + match[0].length;
    const { tokens, end } = readNpmScriptArgs(acceptance, commandEnd);
    const raw = acceptance.slice(match.index, end).trim();
    if (testArgumentsAreTargeted(tokens)) {
      directedTests.push(raw);
    } else {
      addCovered(covered, 'test:unit');
    }
  }

  // Direct Vitest invocations: full runs cover test:unit, targeted runs do not.
  // `vitest` inside prose (for example "用 vitest 跑 ...") is not a command
  // unless it starts a command and is followed by a command argument.
  for (const match of acceptance.matchAll(/\b(?:npx\s+)?vitest\b/g)) {
    const previousChar = match.index === 0 ? undefined : acceptance[match.index - 1];
    if (
      previousChar !== undefined &&
      !WHITESPACE_PATTERN.test(previousChar) &&
      !/["'`([{（，；;、&|>]/u.test(previousChar)
    ) {
      continue;
    }
    const commandEnd = match.index + match[0].length;
    const nextChar = acceptance[commandEnd];
    if (nextChar !== undefined && !WHITESPACE_PATTERN.test(nextChar)) {
      continue;
    }
    const { tokens, end } = readTokens(acceptance, commandEnd);
    if (tokens.length === 0) {
      continue;
    }
    const raw = acceptance.slice(match.index, end).trim();
    if (testArgumentsAreTargeted(tokens)) {
      directedTests.push(raw);
    } else {
      addCovered(covered, 'test:unit');
    }
  }

  if (/\bpre-commit\s+run\b/.test(acceptance)) {
    addCovered(covered, 'pre-commit');
  }
  if (/\bnode\s+scripts\/check-pages-build\.mjs\b/.test(acceptance)) {
    addCovered(covered, 'check:pages-build');
  }
  if (/\bnode\s+scripts\/check-e2e-flakes\.mjs\b/.test(acceptance)) {
    addCovered(covered, 'check:e2e-flakes');
  }

  if (fullGate === 'e2e') {
    for (const gate of ACCEPTANCE_GATES) {
      if (gate.enabledBy === 'default' || gate.enabledBy === 'e2e') {
        addCovered(covered, gate.id);
      }
    }
  } else if (fullGate === 'default') {
    for (const gate of ACCEPTANCE_GATES) {
      if (gate.enabledBy === 'default') {
        addCovered(covered, gate.id);
      }
    }
  }

  const exemptions = [];
  const exemptedGates = new Set();
  for (let index = 0; index < acceptance.length; ) {
    const found = acceptance.indexOf(EXEMPTION_KEYWORD, index);
    if (found === -1) {
      break;
    }
    const afterKeyword = acceptance[found + EXEMPTION_KEYWORD.length];
    index = found + EXEMPTION_KEYWORD.length;
    // Prose such as "合法豁免计划" has no whitespace after the keyword and is
    // not a declaration. Only `豁免 <...>` declarations are parsed.
    if (afterKeyword === undefined || !WHITESPACE_PATTERN.test(afterKeyword)) {
      continue;
    }

    const declaration = EXEMPTION_DECLARATION_PATTERN.exec(acceptance.slice(found));
    if (declaration === null) {
      let end = found + EXEMPTION_KEYWORD.length;
      while (
        end < acceptance.length &&
        !EXEMPTION_DELIMITER_PATTERN.test(acceptance[end])
      ) {
        end += 1;
      }
      const raw = acceptance.slice(found, end).trim();
      errors.push(
        `豁免格式错误："${raw}"；正确写法为 ${EXEMPTION_SYNTAX}，例如 ${EXEMPTION_EXAMPLE}。`,
      );
      index = Math.max(index, end);
      continue;
    }

    const [raw, gateName, taskId] = declaration;
    index = Math.max(index, found + raw.length);
    const gate = resolveGateName(gateName);
    if (gate === null) {
      errors.push(
        `未知门禁项 "${gateName.trim()}"；可用的门禁项：${GATE_IDS.join(', ')}。`,
      );
      continue;
    }
    if (!TASK_ID_PATTERN.test(taskId)) {
      errors.push(
        `豁免承接任务 id "${taskId}" 不合法；应为字母、数字、点、下划线或连字符组成的任务 id。`,
      );
      continue;
    }
    if (selfTaskId !== null && taskId === selfTaskId) {
      errors.push(`豁免不能由任务自身 ${taskId} 承接。`);
      continue;
    }
    if (knownTaskIds !== null && !knownTaskIds.has(taskId)) {
      errors.push(`豁免承接任务 ${taskId} 不存在。`);
      continue;
    }
    exemptions.push({ gate: gate.id, taskId, raw });
    exemptedGates.add(gate.id);
  }

  const requiredGates = ACCEPTANCE_GATES.filter((gate) => !gate.autoExempt);
  const missing = requiredGates
    .filter((gate) => !covered.has(gate.id) && !exemptedGates.has(gate.id))
    .map((gate) => gate.id);

  return {
    covered: GATE_IDS.filter((id) => covered.has(id)),
    missing,
    exemptions,
    errors,
    directedTests,
    automaticExemptions: [...REMOTE_ONLY_GATE_IDS],
    fullGate,
    ok: missing.length === 0 && errors.length === 0,
  };
}
