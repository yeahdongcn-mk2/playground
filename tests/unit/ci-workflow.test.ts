import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  PLAYWRIGHT_IMAGE_PIN,
  PLAYWRIGHT_IMAGE_REPOSITORY,
  imageTagForPlaywrightVersion,
  readPlaywrightVersion,
} from '../../scripts/lib/capture-env.mjs';
import { WEBKIT_SCREENSHOT_ARTIFACTS } from '../../scripts/lib/screenshot-artifacts.mjs';
import type { ScreenshotArtifact } from '../../scripts/lib/screenshot-artifacts.mjs';
import { DEFAULT_E2E_REPORT_PATH } from '../../scripts/lib/e2e-flakes.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOW_PATH = join(ROOT, '.github', 'workflows', 'ci.yml');
const FLAKE_WATCH_WORKFLOW_PATH = join(ROOT, '.github', 'workflows', 'flake-watch.yml');
const INSTALL_WRAPPER_PATH = join(ROOT, 'scripts', 'install-playwright-ci.mjs');
const NARROW_MANIFEST_PATH = join(ROOT, 'docs', 'screenshots', 'ci-webkit-narrow-manifest.json');
const NARROW_MANIFEST = 'docs/screenshots/ci-webkit-narrow-manifest.json';
const NARROW_CAPTURE_COMMAND = 'npm run screenshots:minesweeper:webkit-narrow';
const NARROW_ARTIFACT_GLOB = 'docs/screenshots/after-minesweeper-webkit-narrow-*.png';
const VERIFY_CLI = 'node scripts/verify-screenshot-artifacts.mjs';
const README_PATH = join(ROOT, 'README.md');
const TECH_STACK_DECISION_PATH = join(ROOT, 'docs', 'tech-stack-decision.md');

/**
 * Explicit budget for the two cases that dynamically import
 * `playwright.config.ts` or synchronously spawn the PR evidence CLI.
 *
 * On a host running several container CI jobs at once, module loading and Node
 * startup can exceed Vitest's 5000ms default even though they complete
 * normally. The case-level budget covers only those two slow cases; assertions,
 * case counts and the spawnSync invocation are unchanged.
 */
const CI_WORKFLOW_SLOW_CASE_TIMEOUT_MS = 60_000;

/**
 * Ordered gating `verify` checks. The README documents these as the
 * human-facing gate contract; ci.yml must run them in the same order.
 *
 * `Generate doc test counts` is intentionally absent: it is a working-tree
 * preparation step, not a gate. README.md is one of the generated count files
 * that Issue #426 keeps out of task diffs, so this list stays limited to the
 * checks that gate the job.
 */
const VERIFY_CHECK_ORDER = [
  'Run pre-commit checks',
  'Typecheck',
  'Lint and module boundaries',
  'Unit tests',
  'Verify doc test counts',
  'Screenshot doc dimensions',
  'Screenshot evidence sha256 manifest',
  'Production build',
  'Pages build check',
  'PWA artifacts',
  'Bundle budget',
  'Budget docs',
  'Score baseline bytes',
  'Score baseline',
  'End-to-end tests',
  'Check target e2e flakes',
  'WebKit narrow screenshot smoke test',
];

interface WorkflowStep {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  shell?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
  if?: string;
  'continue-on-error'?: boolean;
  'timeout-minutes'?: number;
}

interface WorkflowJob {
  'runs-on'?: string;
  'timeout-minutes'?: number;
  if?: string;
  needs?: string | string[];
  'continue-on-error'?: boolean;
  permissions?: Record<string, string>;
  container?: string | { image?: string; options?: string };
  steps?: WorkflowStep[];
}

interface Workflow {
  on?: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs?: Record<string, WorkflowJob>;
}

const workflow = parse(readFileSync(WORKFLOW_PATH, 'utf8')) as Workflow;
const verify = workflow.jobs?.verify;
const steps = verify?.steps ?? [];
const prEvidenceJob = workflow.jobs?.['pr-evidence-links'];
const prEvidenceSteps = prEvidenceJob?.steps ?? [];
const PR_EVIDENCE_CLI = join(ROOT, 'scripts', 'check-pr-evidence-links.mjs');

/** Normalize a job-level `needs` value to a list. */
function needsList(needs: string | string[] | undefined): string[] {
  if (needs === undefined) {
    return [];
  }
  return Array.isArray(needs) ? needs : [needs];
}
const narrowManifest = JSON.parse(
  readFileSync(NARROW_MANIFEST_PATH, 'utf8'),
) as ScreenshotArtifact[];

/** Commands of a `run` step, split by line and trimmed. */
function commandsOf(step: WorkflowStep): string[] {
  return (step.run ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** Commands of a `run` step with backslash line continuations joined. */
function logicalCommandsOf(step: WorkflowStep): string[] {
  const commands: string[] = [];
  let pending = '';
  for (const rawLine of (step.run ?? '').split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0) {
      if (pending.length > 0) {
        commands.push(pending);
        pending = '';
      }
      continue;
    }
    if (line.endsWith('\\')) {
      const fragment = line.slice(0, -1).trimEnd();
      pending = pending.length === 0 ? fragment : `${pending} ${fragment}`;
      continue;
    }
    commands.push(pending.length === 0 ? line : `${pending} ${line}`);
    pending = '';
  }
  if (pending.length > 0) {
    commands.push(pending);
  }
  return commands;
}

/** The ordered verify steps documented under `### CI 检查顺序` in README.md. */
function readmeCiCheckOrder(): string[] {
  const readme = readFileSync(README_PATH, 'utf8');
  const heading = '### CI 检查顺序';
  const start = readme.indexOf(heading);
  if (start < 0) {
    throw new Error(`README is missing the "${heading}" section`);
  }
  const end = readme.indexOf('\n### ', start + heading.length);
  const section = readme.slice(start, end === -1 ? undefined : end);
  return [...section.matchAll(/^\d+\. `([^`]+)`$/gm)].map((match) => match[1] ?? '');
}

/** Section 7 of the tech stack ADR, which owns the local/CI command contract. */
function techStackDecisionSectionSeven(): string {
  const adr = readFileSync(TECH_STACK_DECISION_PATH, 'utf8');
  const heading = '## 7. 本地开发 / 构建 / 测试命令';
  const start = adr.indexOf(heading);
  if (start < 0) {
    throw new Error(`docs/tech-stack-decision.md is missing the "${heading}" section`);
  }
  const end = adr.indexOf('\n## ', start + heading.length);
  return adr.slice(start, end === -1 ? undefined : end);
}

/**
 * Match whole command lines instead of substrings: `npm run check:budget` is a
 * prefix of `npm run check:budget-docs`, and `npm run check:pwa` is a prefix of
 * a future `npm run check:pwa-*`, so a substring search would mistake one
 * command for another.
 */
function techStackCommandLineIndex(section: string, command: string): number {
  return section.split('\n').findIndex((line) => {
    const trimmed = line.trim();
    return trimmed === command || trimmed.startsWith(`${command} `);
  });
}

function stepIndex(predicate: (step: WorkflowStep) => boolean): number {
  return steps.findIndex(predicate);
}

function requireStep(
  predicate: (step: WorkflowStep) => boolean,
  description: string,
): WorkflowStep {
  const step = steps.find(predicate);
  if (!step) {
    throw new Error(`the verify job is missing ${description}`);
  }
  return step;
}

const isNpmCi = (step: WorkflowStep): boolean => (step.run ?? '').trim() === 'npm ci';
const isSetupPython = (step: WorkflowStep): boolean =>
  (step.uses ?? '').startsWith('actions/setup-python@');
const PRE_COMMIT_INSTALL_PATTERN =
  /(?:^|\s)(?:pip|pipx|uv)(?:\s+tool)?\s+install(?:\s+--?[^\s]+)*\s+pre-commit(?:[=~><][^\s]*)?(?=\s|$)/;
const PRE_COMMIT_PIN_PATTERN =
  /(?:^|\s)(?:pip|pipx|uv)(?:\s+tool)?\s+install(?:\s+--?[^\s]+)*\s+pre-commit==(\d+\.\d+\.\d+)(?=\s|$)/;
const isPreCommitInstall = (step: WorkflowStep): boolean =>
  PRE_COMMIT_INSTALL_PATTERN.test(step.run ?? '');
/** pip's official bootstrap script; required because the image has no pip. */
const PIP_BOOTSTRAP_URL = 'https://bootstrap.pypa.io/get-pip.py';
const isPipBootstrap = (command: string): boolean => command.includes(PIP_BOOTSTRAP_URL);
/** `python3 -m pip install` against the image's own interpreter. */
const IMAGE_PIP_INSTALL_PATTERN = /(?:^|\s)\/usr\/bin\/python3\s+-m\s+pip\s+install\b/;
const usesImagePip = (command: string): boolean => IMAGE_PIP_INSTALL_PATTERN.test(command);

/** Exact `x.y.z` version pinned by a pre-commit install command, if any. */
function pinnedPreCommitVersion(command: string): string | null {
  const match = PRE_COMMIT_PIN_PATTERN.exec(command);
  return match?.[1] ?? null;
}
const isPreCommitRun = (step: WorkflowStep): boolean =>
  commandsOf(step).some((command) => /^pre-commit run --all-files(?:\s|$)/.test(command));
const isTypecheck = (step: WorkflowStep): boolean => (step.run ?? '').trim() === 'npm run typecheck';
const PR_EVIDENCE_LINKS_COMMAND = 'npm run check:pr-evidence-links -- --check-urls';
const isPrEvidenceLinks = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === PR_EVIDENCE_LINKS_COMMAND;
const PLAYWRIGHT_INSTALL_COMMAND = 'node scripts/install-playwright-ci.mjs';
const PLAYWRIGHT_CACHE_PATH = '~/.cache/ms-playwright';
const APT_ACQUIRE_CONFIG_PATH = '/etc/apt/apt.conf.d/99-ci-acquire';
const isPlaywrightInstall = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === PLAYWRIGHT_INSTALL_COMMAND;
const isPlaywrightCache = (step: WorkflowStep): boolean =>
  (step.with?.path ?? '').trim() === PLAYWRIGHT_CACHE_PATH;
const isPreCommitCache = (step: WorkflowStep): boolean =>
  (step.uses ?? '').startsWith('actions/cache@') &&
  (step.with?.path ?? '').includes('~/.cache/pre-commit');
const isAptAcquireConfig = (step: WorkflowStep): boolean =>
  (step.run ?? '').includes(APT_ACQUIRE_CONFIG_PATH);
const isE2e = (step: WorkflowStep): boolean => (step.run ?? '').trim() === 'npm run test:e2e';
const SCREENSHOT_DOC_DIMS_COMMAND = 'npm run verify:screenshots:doc-dims';
const SCREENSHOT_SHA256_COMMAND = 'npm run verify:screenshots:sha256';
/** Unit-test report reused by the doc count check instead of rerunning the suite. */
const UNIT_TEST_REPORT = '"$RUNNER_TEMP/vitest-report.json"';
const UNIT_TEST_COMMAND = `npm run test:unit -- --reporter=default --reporter=json --outputFile=${UNIT_TEST_REPORT}`;
const DOC_COUNTS_COMMAND = `npm run verify:doc-counts -- --report ${UNIT_TEST_REPORT}`;
const DOC_COUNTS_GENERATE_COMMAND = `npm run docs:counts:write -- --report ${UNIT_TEST_REPORT}`;
const BUDGET_DOCS_GENERATE_COMMAND = 'npm run budget:docs:write';
const isBudgetDocsGenerate = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === BUDGET_DOCS_GENERATE_COMMAND;
const isUnitTests = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === UNIT_TEST_COMMAND;
const UNIT_TESTS_STEP_ID = 'unit_tests';
/**
 * Issue #2279: the gates after Unit tests keep the default short-circuit on
 * success but also run when Unit tests specifically failed, so each gate
 * reports its own result while the job still fails because of Unit tests.
 */
const UNIT_TESTS_FAILURE_CONTINUATION_CONDITION =
  "${{ success() || steps.unit_tests.outcome == 'failure' }}";
/** Ordered verify steps that must still report after a Unit tests failure. */
const UNIT_TESTS_FAILURE_CONTINUATION_STEPS = [
  'Generate doc test counts',
  'Verify doc test counts',
  'Screenshot doc dimensions',
  'Screenshot evidence sha256 manifest',
  'Production build',
  'Pages build check',
  'PWA artifacts',
  'Bundle budget',
  'Generate budget docs',
  'Budget docs',
  'Score baseline bytes',
  'Score baseline',
  'End-to-end tests',
  'Check target e2e flakes',
  'WebKit narrow screenshot smoke test',
];
const isDocCountsGenerate = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === DOC_COUNTS_GENERATE_COMMAND;
const BUILD_COMMAND = 'npm run build';
const isBuild = (step: WorkflowStep): boolean => (step.run ?? '').trim() === BUILD_COMMAND;
/** The deploy checker run on the default base `/` PR build (Issue #1149). */
const PAGES_BUILD_CHECK_COMMAND = 'node scripts/check-pages-build.mjs --dist dist';
const isPagesBuildCheck = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === PAGES_BUILD_CHECK_COMMAND;
/** The generated `dist/` PWA artifacts this step must validate on a fresh build. */
const PWA_COMMAND = 'npm run check:pwa';
const isPwaArtifacts = (step: WorkflowStep): boolean => (step.run ?? '').trim() === PWA_COMMAND;
const BUDGET_COMMAND = 'npm run check:budget';
const isBudget = (step: WorkflowStep): boolean => (step.run ?? '').trim() === BUDGET_COMMAND;
const BUDGET_DOCS_COMMAND = 'npm run check:budget-docs';
const isBudgetDocs = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === BUDGET_DOCS_COMMAND;
const SCORE_BASELINE_BYTES_COMMAND = 'npm run check:score-baseline';
const isScoreBaselineBytes = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === SCORE_BASELINE_BYTES_COMMAND;
const SCORE_COMMAND = 'npm run score';
const isScore = (step: WorkflowStep): boolean => (step.run ?? '').trim() === SCORE_COMMAND;
const isScreenshotDocDims = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === SCREENSHOT_DOC_DIMS_COMMAND;
const isScreenshotSha256 = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === SCREENSHOT_SHA256_COMMAND;
const isDocCounts = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === DOC_COUNTS_COMMAND;
const isWebkitScreenshotSmoke = (step: WorkflowStep): boolean =>
  commandsOf(step).some((command) => command.includes(NARROW_CAPTURE_COMMAND));
const E2E_FLAKE_CHECK_COMMAND = 'node scripts/check-e2e-flakes.mjs';
const isE2eFlakeCheck = (step: WorkflowStep): boolean =>
  (step.run ?? '').trim() === E2E_FLAKE_CHECK_COMMAND;
describe('CI workflow', () => {
  it('keeps running on pull requests', () => {
    expect(workflow.on).toBeTypeOf('object');
    expect(Object.keys(workflow.on ?? {})).toContain('pull_request');
  });

  it('triggers verify on the default pull_request events plus description edits', () => {
    const pullRequestTrigger = workflow.on?.pull_request;
    expect(pullRequestTrigger, 'pull_request trigger should be declared').toBeTypeOf('object');
    expect(pullRequestTrigger).not.toBeNull();
    const types = (pullRequestTrigger as { types?: unknown }).types;
    expect(Array.isArray(types), 'pull_request.types should be an explicit event list').toBe(true);
    const eventTypes = types as string[];
    for (const eventType of ['opened', 'synchronize', 'reopened', 'edited']) {
      expect(
        eventTypes,
        `pull_request.types should include ${eventType}`,
      ).toContain(eventType);
    }
    // Keep the trigger list explicit without duplicate events.
    expect(new Set(eventTypes).size).toBe(eventTypes.length);

    // README's CI section is the human-facing trigger contract and must name
    // the same four events plus the latest-PR-body behavior on reruns.
    const readme = readFileSync(README_PATH, 'utf8');
    const start = readme.indexOf('### CI 检查顺序');
    const end = readme.indexOf('\n### ', start);
    const section = readme.slice(start, end === -1 ? undefined : end);
    for (const fragment of [
      '`pull_request`',
      '`opened`',
      '`synchronize`',
      '`reopened`',
      '`edited`',
      '只更新 PR 描述',
      '最新 PR 正文',
      '重跑',
    ]) {
      expect(section, `README CI section must document ${fragment}`).toContain(fragment);
    }
  });

  it('keeps the verify job timeout and steps', () => {
    expect(verify).toBeDefined();
    expect(verify?.['runs-on']).toBe('ubuntu-latest');
    expect(verify?.['timeout-minutes']).toBe(45);

    const requiredCommands = [
      'npm ci',
      'npm run typecheck',
      'npm run lint',
      UNIT_TEST_COMMAND,
      DOC_COUNTS_COMMAND,
      'npm run verify:screenshots:doc-dims',
      SCREENSHOT_SHA256_COMMAND,
      'npm run build',
      'npm run check:pwa',
      'npm run check:budget',
      BUDGET_DOCS_GENERATE_COMMAND,
      'npm run check:budget-docs',
      'npm run check:score-baseline',
      'npm run test:e2e',
    ];
    for (const command of requiredCommands) {
      expect(
        steps.some((step) => (step.run ?? '').trim() === command),
        `verify job should still run "${command}"`,
      ).toBe(true);
    }
    expect(
      steps.some(isPrEvidenceLinks),
      'PR evidence links must run in its own job, not inside verify',
    ).toBe(false);
  });

  it('keeps running the later verify gates after Unit tests fails without tolerating failure', () => {
    const unitTests = requireStep(isUnitTests, 'a Unit tests step');
    expect(unitTests.name).toBe('Unit tests');
    expect(unitTests.id).toBe(UNIT_TESTS_STEP_ID);
    // Unit tests itself must keep failing verify and the workflow: no
    // condition or continue-on-error may swallow its non-zero exit.
    expect(unitTests.if).toBeUndefined();
    expect(unitTests['continue-on-error']).toBeUndefined();
    expect(verify?.if).toBeUndefined();
    expect(verify?.['continue-on-error']).toBeUndefined();

    const unitTestsIndex = stepIndex(isUnitTests);
    expect(unitTestsIndex).toBeGreaterThanOrEqual(0);
    const laterSteps = steps.slice(unitTestsIndex + 1);
    // Lock the exact set and order of steps after Unit tests so a newly added
    // gate cannot silently regress to the default skip-on-failure behavior.
    expect(laterSteps.map((step) => step.name)).toEqual(
      UNIT_TESTS_FAILURE_CONTINUATION_STEPS,
    );
    for (const step of laterSteps) {
      // When Unit tests fails, success() is false but the unit step's outcome
      // is 'failure', so this condition evaluates to true and the step runs.
      expect(
        step.if,
        `${step.name} must still run after a Unit tests failure`,
      ).toBe(UNIT_TESTS_FAILURE_CONTINUATION_CONDITION);
      expect(
        step['continue-on-error'],
        `${step.name} must still fail verify when its own gate fails`,
      ).toBeUndefined();
    }

    // Generating the counts and the budget docs is working-tree preparation,
    // not a numbered gate; the gates keep the existing documented order exactly.
    expect(UNIT_TESTS_FAILURE_CONTINUATION_STEPS[0]).toBe('Generate doc test counts');
    expect(UNIT_TESTS_FAILURE_CONTINUATION_STEPS).toContain('Generate budget docs');
    expect(
      UNIT_TESTS_FAILURE_CONTINUATION_STEPS.filter((name) =>
        VERIFY_CHECK_ORDER.includes(name),
      ),
    ).toEqual(VERIFY_CHECK_ORDER.slice(VERIFY_CHECK_ORDER.indexOf('Unit tests') + 1));
  });

  it('runs the verify job in the pinned official Playwright image', () => {
    const container = verify?.container;
    const image = typeof container === 'string' ? container : container?.image;
    expect(image, 'verify should declare a job-level container image').toBeDefined();

    // `npm ci` installs the @playwright/test version recorded in the lockfile,
    // so PLAYWRIGHT_IMAGE_PIN must cover that exact version. The tag is derived
    // from the version and the digest pins the multi-arch image.
    expect(PLAYWRIGHT_IMAGE_PIN.version).toBe(readPlaywrightVersion());
    expect(PLAYWRIGHT_IMAGE_PIN.tag).toBe(
      imageTagForPlaywrightVersion(PLAYWRIGHT_IMAGE_PIN.version),
    );
    expect(PLAYWRIGHT_IMAGE_PIN.digest).toMatch(/^sha256:[0-9a-f]{64}$/);

    const expectedImage = `${PLAYWRIGHT_IMAGE_REPOSITORY}:${PLAYWRIGHT_IMAGE_PIN.tag}@${PLAYWRIGHT_IMAGE_PIN.digest}`;
    expect(image).toBe(expectedImage);

    // The image replaces the runtime install only: the branch-protection check
    // name stays `verify` and its timeout budget stays pinned.
    expect(Object.keys(workflow.jobs ?? {})).toContain('verify');
    expect(verify?.['runs-on']).toBe('ubuntu-latest');
    expect(verify?.['timeout-minutes']).toBe(45);
  });

  it('persists the git safe.directory for git-using container steps', () => {
    const checkoutIndex = steps.findIndex((step) =>
      (step.uses ?? '').startsWith('actions/checkout@'),
    );
    const safeDirectoryIndex = steps.findIndex((step) =>
      (step.run ?? '').includes('git config --global --add safe.directory "$GITHUB_WORKSPACE"'),
    );
    // actions/checkout writes safe.directory into a temporary HOME, but the
    // container runs as root over a host-owned mount, so pre-commit's git
    // calls need the entry persisted in the container's HOME.
    expect(safeDirectoryIndex).toBeGreaterThan(checkoutIndex);
    expect(safeDirectoryIndex).toBeLessThan(stepIndex(isPreCommitInstall));
  });

  it('checks out the full git history before the unit tests that guard evidence pins', () => {
    const checkout = requireStep(
      (step) => (step.uses ?? '').startsWith('actions/checkout@'),
      'an actions/checkout step',
    );
    // Issue #1915: a shallow verify checkout leaves historical evidence
    // reproduction pins unproven (`unknown`), so the guards skip them instead
    // of failing on an unreachable pin. Checkout must fetch the full history
    // before Unit tests so each pin's origin/main ancestry is provable.
    expect(
      String(checkout.with?.['fetch-depth']),
      'verify checkout must fetch the full git history',
    ).toBe('0');

    const checkoutIndex = stepIndex((step) =>
      (step.uses ?? '').startsWith('actions/checkout@'),
    );
    const unitTestsIndex = stepIndex(isUnitTests);
    expect(checkoutIndex).toBeGreaterThanOrEqual(0);
    expect(unitTestsIndex).toBeGreaterThanOrEqual(0);
    expect(checkoutIndex).toBeLessThan(unitTestsIndex);

    // Any fetch before Unit tests must preserve the full history: a
    // depth-limited fetch turns the checkout shallow again, so the
    // reproduction-pin guard classifies an unreachable pin as `unknown` and
    // skips it instead of failing the job.
    for (const step of steps.slice(0, unitTestsIndex)) {
      for (const command of commandsOf(step)) {
        if (/\bgit\s+fetch\b/.test(command)) {
          expect(
            command,
            `a fetch before Unit tests must not make the checkout shallow: ${command}`,
          ).not.toMatch(/--depth(?:=|\s)/);
        }
      }
    }
  });

  it('does not fetch the retired #632 evidence commit explicitly', () => {
    // After #1908 the After pin is the main-reachable squash merge b67b488a
    // and the full-history checkout already contains both pinned commits.
    // The old PR-branch commit 048cf47e must not be fetched again.
    const historicalCommit = '048cf47ea991c26b98760a68625a40dc255ba451';
    for (const step of steps) {
      expect(step.name ?? '').not.toContain('Fetch frozen');
      expect(step.run ?? '').not.toContain(historicalCommit);
    }
  });

  it('runs pipefail steps with bash inside the container', () => {
    // GitHub container jobs default to `sh` (dash), where `set -o pipefail`
    // is illegal; a `run` step that opts into pipefail must request bash.
    const pipefailSteps = steps.filter((step) => (step.run ?? '').includes('pipefail'));
    expect(pipefailSteps.length).toBeGreaterThan(0);
    for (const step of pipefailSteps) {
      expect(step.shell, `${step.name ?? 'a step'} should run with bash`).toBe('bash');
    }
  });

  it('gives the verify container the host IPC namespace', () => {
    // GitHub's container jobs default to a 64 MB /dev/shm; Chromium's own
    // Docker guidance recommends host IPC to avoid shared-memory crashes.
    // scripts/run-container-capture.mjs uses the same option for its captures.
    const container = verify?.container;
    expect(container, 'verify should declare container options').toBeTypeOf('object');
    expect(container).not.toBeNull();
    const options =
      typeof container === 'object' && container !== null ? (container.options ?? '') : '';
    // Match the token so another legitimate docker option can be added
    // without breaking the IPC contract.
    expect(options.split(/\s+/)).toContain('--ipc=host');
  });

  it('does not install browsers, cache ~/.cache/ms-playwright or configure apt at runtime', () => {
    expect(stepIndex(isPlaywrightInstall)).toBe(-1);
    expect(stepIndex(isPlaywrightCache)).toBe(-1);
    expect(stepIndex(isAptAcquireConfig)).toBe(-1);
    expect(
      steps.some(
        (step) =>
          (step.uses ?? '').startsWith('actions/cache@') &&
          (step.with?.path ?? '').includes('ms-playwright'),
      ),
      'the image already contains the browsers, so verify must not cache them',
    ).toBe(false);

    for (const command of steps.flatMap(commandsOf)) {
      // A browser install would reintroduce the Issue #202 failure mode and
      // ignore the image pin; apt is part of that install path. Match any
      // `apt`/`apt-get` token so option forms such as `apt-get -y install`
      // and `apt -y install` cannot slip through.
      expect(command).not.toMatch(/\bplaywright\s+install\b/);
      expect(command).not.toContain('--with-deps');
      expect(command).not.toMatch(/\bapt(?:-get)?\b/i);
    }
  });

  it('keeps the bounded install wrapper available as a rollback path', () => {
    // Issue #213 keeps the #202 wrapper so the image change can be rolled
    // back, but both workflows now run in the pinned image and no workflow
    // invokes it any more.
    expect(existsSync(INSTALL_WRAPPER_PATH)).toBe(true);

    const flakeWatch = parse(readFileSync(FLAKE_WATCH_WORKFLOW_PATH, 'utf8')) as Workflow;
    const watchSteps = flakeWatch.jobs?.['guarded-first-run']?.steps ?? [];
    for (const step of [...steps, ...watchSteps]) {
      expect(step.run ?? '').not.toContain('scripts/install-playwright-ci.mjs');
    }
  });

  it('runs the screenshot doc dimension check between the unit tests and the build', () => {
    const step = requireStep(isScreenshotDocDims, 'a screenshot doc dimensions step');
    expect(step.name).toBe('Screenshot doc dimensions');
    expect((step.run ?? '').trim()).toBe(SCREENSHOT_DOC_DIMS_COMMAND);
    expect(step['continue-on-error']).toBeUndefined();

    const unitTestsIndex = stepIndex(isUnitTests);
    const buildIndex = stepIndex(isBuild);
    expect(unitTestsIndex, 'verify job should still run "npm run test:unit"').toBeGreaterThanOrEqual(
      0,
    );
    expect(buildIndex, 'verify job should still run "npm run build"').toBeGreaterThanOrEqual(0);
    expect(stepIndex(isScreenshotDocDims)).toBeGreaterThan(unitTestsIndex);
    expect(stepIndex(isScreenshotDocDims)).toBeLessThan(buildIndex);

    // The doc-dims check only reads committed files, so the pinned 45-minute
    // budget is safe; a regression in that budget should fail here.
    expect(verify?.['timeout-minutes']).toBe(45);
  });

  it('verifies the committed screenshot sha256 manifest before the build', () => {
    const step = requireStep(isScreenshotSha256, 'a screenshot evidence sha256 step');
    expect(step.name).toBe('Screenshot evidence sha256 manifest');
    expect((step.run ?? '').trim()).toBe(SCREENSHOT_SHA256_COMMAND);
    // The CI step checks committed evidence from a clean checkout, so it must
    // not depend on a capture log.
    expect((step.run ?? '').trim()).not.toContain('--log');
    expect(step['continue-on-error']).toBeUndefined();

    const docDimsIndex = stepIndex(isScreenshotDocDims);
    const buildIndex = stepIndex(isBuild);
    expect(docDimsIndex).toBeGreaterThanOrEqual(0);
    expect(buildIndex).toBeGreaterThanOrEqual(0);
    expect(stepIndex(isScreenshotSha256)).toBeGreaterThan(docDimsIndex);
    expect(stepIndex(isScreenshotSha256)).toBeLessThan(buildIndex);
    expect(verify?.['timeout-minutes']).toBe(45);
  });

  it('runs the Pages build check on the default-base build before the PWA artifacts check', () => {
    const step = requireStep(isPagesBuildCheck, 'a Pages build check step');
    expect(step.name).toBe('Pages build check');
    expect((step.run ?? '').trim()).toBe(PAGES_BUILD_CHECK_COMMAND);
    // It consumes this PR build's default base `/` output, so it must fail the
    // job instead of warning, and must not override the base the build used:
    // deploy-pages.yml owns the `/playground/` release check (Issue #1065).
    expect(step['continue-on-error']).toBeUndefined();
    // Issue #2279: a Unit tests failure must not skip this independent gate.
    expect(step.if).toBe(UNIT_TESTS_FAILURE_CONTINUATION_CONDITION);
    expect((step.run ?? '').trim()).not.toContain('--base');
    expect((step.run ?? '').trim()).not.toContain('PAGES_BASE_PATH');

    const buildIndex = stepIndex(isBuild);
    const checkIndex = stepIndex(isPagesBuildCheck);
    const pwaIndex = stepIndex(isPwaArtifacts);
    const budgetIndex = stepIndex(isBudget);
    expect(buildIndex, 'verify job should still run "npm run build"').toBeGreaterThanOrEqual(0);
    expect(pwaIndex, 'verify job should still run "npm run check:pwa"').toBeGreaterThanOrEqual(0);
    expect(budgetIndex, 'verify job should still run "npm run check:budget"').toBeGreaterThanOrEqual(
      0,
    );
    expect(checkIndex).toBeGreaterThan(buildIndex);
    expect(checkIndex).toBeLessThan(pwaIndex);
    expect(checkIndex).toBeLessThan(budgetIndex);
    expect(verify?.['timeout-minutes']).toBe(45);
  });

  it('runs the PWA artifacts check between the production build and the bundle budget', () => {
    const step = requireStep(isPwaArtifacts, 'a PWA artifacts step');
    expect(step.name).toBe('PWA artifacts');
    expect((step.run ?? '').trim()).toBe(PWA_COMMAND);
    // The build writes dist/sw.js and dist/pwa-build.json, so the checker must
    // read that fresh output and fail the job instead of warning.
    expect(step['continue-on-error']).toBeUndefined();

    const buildIndex = stepIndex(isBuild);
    const pwaIndex = stepIndex(isPwaArtifacts);
    const budgetIndex = stepIndex(isBudget);
    expect(buildIndex, 'verify job should still run "npm run build"').toBeGreaterThanOrEqual(0);
    expect(budgetIndex, 'verify job should still run "npm run check:budget"').toBeGreaterThanOrEqual(
      0,
    );
    expect(pwaIndex).toBeGreaterThan(buildIndex);
    expect(pwaIndex).toBeLessThan(budgetIndex);
    expect(verify?.['timeout-minutes']).toBe(45);
  });

  it('runs the budget docs gate between the bundle budget and the score baseline', () => {
    const step = requireStep(isBudgetDocs, 'a budget docs step');
    expect(step.name).toBe('Budget docs');
    expect((step.run ?? '').trim()).toBe(BUDGET_DOCS_COMMAND);
    // The docs gate only reads dist/ and the committed documents, so a stale
    // value must fail the job instead of being downgraded to a warning.
    expect(step['continue-on-error']).toBeUndefined();

    // scripts/check-budget-docs.mjs compares README and docs/framework.md with the
    // same dist/ measurement as `check:budget`, so it must run after both the
    // build and the bundle budget gate, and before score freezes the outcome.
    const buildIndex = stepIndex(isBuild);
    const budgetIndex = stepIndex(isBudget);
    const budgetDocsIndex = stepIndex(isBudgetDocs);
    const scoreIndex = stepIndex(isScore);
    expect(buildIndex).toBeGreaterThanOrEqual(0);
    expect(budgetIndex).toBeGreaterThan(buildIndex);
    expect(budgetDocsIndex).toBeGreaterThan(budgetIndex);
    expect(scoreIndex).toBeGreaterThan(budgetDocsIndex);

    // Issue #2307: the freshly measured budget numbers are written into the
    // working-tree documents after the build and before either budget gate;
    // the step keeps the Unit tests failure continuation and cannot tolerate
    // its own failure.
    const generate = requireStep(isBudgetDocsGenerate, 'a Generate budget docs step');
    expect(generate.name).toBe('Generate budget docs');
    expect((generate.run ?? '').trim()).toBe(BUDGET_DOCS_GENERATE_COMMAND);
    expect(generate.if).toBe(UNIT_TESTS_FAILURE_CONTINUATION_CONDITION);
    expect(generate['continue-on-error']).toBeUndefined();
    const generateIndex = stepIndex(isBudgetDocsGenerate);
    expect(generateIndex).toBeGreaterThan(buildIndex);
    expect(generateIndex).toBeLessThan(budgetDocsIndex);
    expect(verify?.['timeout-minutes']).toBe(45);
  });

  it('runs the exact score baseline bytes gate between the budget docs gate and the score baseline', () => {
    const step = requireStep(isScoreBaselineBytes, 'a score baseline bytes step');
    expect(step.name).toBe('Score baseline bytes');
    expect((step.run ?? '').trim()).toBe(SCORE_BASELINE_BYTES_COMMAND);
    // The exact-byte gate only reads dist/ and the committed baseline, so
    // --update would rewrite what it is guarding and continue-on-error would
    // hide the stale baseline this step exists to catch.
    expect((step.run ?? '').trim()).not.toContain('--update');
    expect(step['continue-on-error']).toBeUndefined();

    // It reuses the same dist/ measurement as Bundle budget and must freeze
    // the baseline before Score compares the rounded KB figures, so it runs
    // after the docs gate and before Score.
    const budgetDocsIndex = stepIndex(isBudgetDocs);
    const bytesIndex = stepIndex(isScoreBaselineBytes);
    const scoreIndex = stepIndex(isScore);
    expect(budgetDocsIndex).toBeGreaterThanOrEqual(0);
    expect(bytesIndex).toBeGreaterThan(budgetDocsIndex);
    expect(scoreIndex).toBeGreaterThan(bytesIndex);

    // The working-tree budget docs are generated after the build and before
    // the exact-byte baseline gate; both gates keep their non-zero failure
    // semantics.
    const generateIndex = stepIndex(isBudgetDocsGenerate);
    expect(generateIndex).toBeGreaterThan(stepIndex(isBuild));
    expect(generateIndex).toBeLessThan(bytesIndex);
    expect(step['continue-on-error']).toBeUndefined();
    expect(verify?.['timeout-minutes']).toBe(45);
  });

  it('gates the committed score baseline between the bundle budget and the e2e tests', () => {
    const step = requireStep(isScore, 'a score baseline step');
    expect(step.name).toBe('Score baseline');
    expect((step.run ?? '').trim()).toBe(SCORE_COMMAND);
    // CI only reports drift: --update would rewrite the committed baseline, and
    // continue-on-error would hide a regression from the branch protection gate.
    expect((step.run ?? '').trim()).not.toContain('--update');
    expect(step['continue-on-error']).toBeUndefined();

    // Score compares evidence that is already committed, so it must run after
    // the build / budget / doc-count checks and before the e2e step, which
    // rewrites WebKit narrow screenshots.
    const buildIndex = stepIndex(isBuild);
    const budgetIndex = stepIndex(isBudget);
    const docCountsIndex = stepIndex(isDocCounts);
    const scoreIndex = stepIndex(isScore);
    const e2eIndex = stepIndex(isE2e);
    expect(buildIndex).toBeGreaterThanOrEqual(0);
    expect(budgetIndex).toBeGreaterThan(buildIndex);
    expect(docCountsIndex).toBeGreaterThanOrEqual(0);
    expect(scoreIndex).toBeGreaterThan(budgetIndex);
    expect(scoreIndex).toBeGreaterThan(docCountsIndex);
    expect(e2eIndex).toBeGreaterThanOrEqual(0);
    expect(scoreIndex).toBeLessThan(e2eIndex);

    // CI never updates the score baseline through `npm run score -- --update`.
    // The Generate step may rewrite only the baseline's `unitTests` field from
    // the measured report, and doc-counts-sync commits that regeneration after
    // the change lands on main. Keep the two commands distinct.
    for (const command of steps.flatMap(commandsOf)) {
      expect(command, 'the verify job must not update the score baseline').not.toMatch(
        /\bnpm run score\b[^\n]*--update/,
      );
    }
    const generate = requireStep(isDocCountsGenerate, 'a doc test count generation step');
    expect((generate.run ?? '').trim()).toBe(DOC_COUNTS_GENERATE_COMMAND);
    expect((generate.run ?? '').trim()).not.toContain('--update');
  });

  it('generates the doc test counts before the verify guard, without --update', () => {
    const step = requireStep(isDocCountsGenerate, 'a doc test count generation step');
    expect(step.name).toBe('Generate doc test counts');
    expect((step.run ?? '').trim()).toBe(DOC_COUNTS_GENERATE_COMMAND);
    expect(step['continue-on-error']).toBeUndefined();
    expect((step.run ?? '').trim()).not.toContain('--update');

    // The report comes from the Unit tests step above, so generation must not
    // run the suite again. Its output is what the verify guard below checks.
    const unitTestsIndex = stepIndex(isUnitTests);
    const generateIndex = stepIndex(isDocCountsGenerate);
    const verifyIndex = stepIndex(isDocCounts);
    expect(unitTestsIndex).toBeGreaterThanOrEqual(0);
    expect(generateIndex).toBeGreaterThan(unitTestsIndex);
    expect(verifyIndex).toBeGreaterThan(generateIndex);
    expect(verify?.['timeout-minutes']).toBe(45);
  });

  it('runs the doc test count check after the unit tests and before the build', () => {
    const step = requireStep(isDocCounts, 'a doc test count check step');
    expect(step.name).toBe('Verify doc test counts');
    expect((step.run ?? '').trim()).toBe(DOC_COUNTS_COMMAND);
    expect(step['continue-on-error']).toBeUndefined();

    const unitTests = requireStep(isUnitTests, 'a unit tests step');
    const unitCommand = (unitTests.run ?? '').trim();
    expect(unitCommand).toBe(UNIT_TEST_COMMAND);
    // Keep the default reporter so a unit-test failure still shows its output,
    // and write the JSON report the count check reuses.
    expect(unitCommand).toContain('--reporter=default');
    expect(unitCommand).toContain(`--outputFile=${UNIT_TEST_REPORT}`);

    // Reusing the report keeps the count check from running the whole suite again.
    expect((step.run ?? '').trim()).toContain(`--report ${UNIT_TEST_REPORT}`);
    expect((step.run ?? '').trim()).not.toContain('test:unit');

    const unitTestsIndex = stepIndex(isUnitTests);
    const buildIndex = stepIndex(isBuild);
    const checkIndex = stepIndex(isDocCounts);
    expect(unitTestsIndex).toBeGreaterThanOrEqual(0);
    expect(buildIndex).toBeGreaterThanOrEqual(0);
    expect(checkIndex).toBeGreaterThan(unitTestsIndex);
    expect(checkIndex).toBeLessThan(buildIndex);

    expect(verify?.['timeout-minutes']).toBe(45);
  });

  it('runs the WebKit narrow screenshot smoke test after the e2e tests', () => {
    const smoke = requireStep(isWebkitScreenshotSmoke, 'a WebKit narrow screenshot smoke step');
    const commands = commandsOf(smoke);

    const rmIndex = commands.indexOf(`rm -f ${NARROW_ARTIFACT_GLOB}`);
    const captureIndex = commands.findIndex((command) => command.includes(NARROW_CAPTURE_COMMAND));
    const verifyIndex = commands.findIndex((command) => command.startsWith(VERIFY_CLI));

    expect(commands).toContain('set -euo pipefail');
    expect(
      rmIndex,
      `the step should delete the regenerated ${NARROW_ARTIFACT_GLOB} files first`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      captureIndex,
      `the step should run "${NARROW_CAPTURE_COMMAND}"`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      verifyIndex,
      'the step should verify the regenerated artifacts with the screenshot validator',
    ).toBeGreaterThanOrEqual(0);

    expect(rmIndex).toBeLessThan(captureIndex);
    expect(captureIndex).toBeLessThan(verifyIndex);
    // `tee` keeps the capture log for the validator, so its pipe must not hide
    // a non-zero capture exit; `set -o pipefail` is asserted above.
    expect(commands[captureIndex]).toContain('2>&1 | tee');
    expect(commands[verifyIndex]).toContain(`--manifest ${NARROW_MANIFEST}`);
    expect(commands[verifyIndex]).toContain('--log');

    const e2eIndex = stepIndex(isE2e);
    expect(e2eIndex, 'verify job should still run "npm run test:e2e"').toBeGreaterThanOrEqual(0);
    expect(stepIndex(isWebkitScreenshotSmoke)).toBeGreaterThan(e2eIndex);
    expect(verify?.['timeout-minutes']).toBe(45);
    expect(smoke['continue-on-error']).toBeUndefined();
  });

  it('runs the target e2e flake gate after the e2e tests without continue-on-error', () => {
    const check = requireStep(isE2eFlakeCheck, 'a target e2e flake check step');
    expect(check.name).toBe('Check target e2e flakes');
    expect((check.run ?? '').trim()).toBe(E2E_FLAKE_CHECK_COMMAND);
    expect(check['continue-on-error']).toBeUndefined();

    const e2e = requireStep(isE2e, 'an "npm run test:e2e" step');
    expect(e2e.env?.CI).toBe('true');

    const e2eIndex = stepIndex(isE2e);
    const checkIndex = stepIndex(isE2eFlakeCheck);
    const smokeIndex = stepIndex(isWebkitScreenshotSmoke);
    expect(e2eIndex).toBeGreaterThanOrEqual(0);
    expect(smokeIndex).toBeGreaterThanOrEqual(0);
    expect(checkIndex).toBeGreaterThan(e2eIndex);
    expect(checkIndex).toBeLessThan(smokeIndex);
  });

  it('writes the Playwright JSON report the flake gate reads when running in CI', async () => {
    const previousCi = process.env.CI;
    process.env.CI = 'true';
    try {
      const { default: config } = await import('../../playwright.config');
      expect(config.reporter).toContainEqual([
        'json',
        { outputFile: DEFAULT_E2E_REPORT_PATH },
      ]);
    } finally {
      if (previousCi === undefined) {
        delete process.env.CI;
      } else {
        process.env.CI = previousCi;
      }
    }
  }, CI_WORKFLOW_SLOW_CASE_TIMEOUT_MS);

  it('keeps the CI narrow screenshot manifest aligned with the WebKit artifact list', () => {
    expect(narrowManifest).toHaveLength(4);
    expect(narrowManifest).toEqual(
      WEBKIT_SCREENSHOT_ARTIFACTS.filter(
        (artifact) => artifact.narrow === true && artifact.file.startsWith('after-'),
      ),
    );
  });

  it('installs pre-commit after npm ci without a setup-python step', () => {
    const install = requireStep(isPreCommitInstall, 'a pre-commit install step');

    // The setup-python toolcache CPython cannot load its ssl module inside the
    // container (run 43560696477), so it cannot install packages from PyPI.
    expect(steps.some(isSetupPython), 'verify should not rely on actions/setup-python').toBe(false);
    // An installation command such as `pip install pre-commit==4.7.0`,
    // `pip install --upgrade pre-commit`, `pipx install pre-commit` or
    // `uv tool install pre-commit`.
    expect(
      commandsOf(install).some((command) => PRE_COMMIT_INSTALL_PATTERN.test(command)),
    ).toBe(true);

    const npmCiIndex = stepIndex(isNpmCi);
    expect(npmCiIndex).toBeGreaterThanOrEqual(0);
    expect(npmCiIndex).toBeLessThan(stepIndex(isPreCommitInstall));
  });

  it('bootstraps pip for the image interpreter before installing pre-commit', () => {
    const install = requireStep(isPreCommitInstall, 'a pre-commit install step');
    const commands = commandsOf(install);
    const bootstrapIndex = commands.findIndex(isPipBootstrap);
    const pipInstallIndex = commands.findIndex(
      (command) => usesImagePip(command) && pinnedPreCommitVersion(command) !== null,
    );

    // run 43558572972 failed on a bare `pip: not found`; the image's
    // /usr/bin/python3 has neither pip nor ensurepip, so pip must be
    // bootstrapped for that interpreter before the pinned install.
    expect(bootstrapIndex, 'the install step should fetch get-pip.py').toBeGreaterThanOrEqual(0);
    expect(commands[bootstrapIndex + 1]).toContain('get-pip.py');
    expect(commands[bootstrapIndex + 1]).toContain('--break-system-packages');
    expect(
      pipInstallIndex,
      'the install step should run `/usr/bin/python3 -m pip install`',
    ).toBeGreaterThan(bootstrapIndex);
    expect(commands[pipInstallIndex]).toContain('--break-system-packages');
    expect(commands[pipInstallIndex]).toContain('pre-commit==4.7.0');
    expect(pinnedPreCommitVersion(commands[pipInstallIndex] ?? '')).toBe('4.7.0');
    // The interpreter check runs after the install, so a missing console
    // script fails with a clear error instead of a later command-not-found.
    expect(commands.indexOf('pre-commit --version')).toBeGreaterThan(pipInstallIndex);
    expect(
      commands.some((candidate) => /^\s*pip\s+install\s/.test(candidate)),
      'installing with a bare `pip` would fail inside the pinned image again',
    ).toBe(false);
    expect(
      commands.some((candidate) => candidate.includes('"$pythonLocation/bin/python"')),
      'the setup-python toolcache interpreter has no usable ssl module in the container',
    ).toBe(false);
  });

  it('bounds the get-pip.py download with explicit numeric timeouts', () => {
    const install = requireStep(isPreCommitInstall, 'a pre-commit install step');
    const bootstrap = logicalCommandsOf(install).find(isPipBootstrap);
    expect(bootstrap, 'the install step should curl get-pip.py').toBeDefined();
    const command = bootstrap ?? '';

    expect(command.startsWith('curl ')).toBe(true);
    expect(command).toContain(PIP_BOOTSTRAP_URL);
    expect(command).toContain('--output "$RUNNER_TEMP/get-pip.py"');
    for (const option of [
      '--fail',
      '--silent',
      '--show-error',
      '--location',
      '--retry 3',
      '--retry-delay 2',
    ]) {
      expect(command, `get-pip.py curl is missing ${option}`).toContain(option);
    }

    // Parse the actual numeric flags from the workflow command so a missing or
    // non-numeric timeout fails with the concrete command in the message.
    const ciConnectMatch = /(?:^|\s)--connect-timeout\s+(\d+)(?=\s|$)/.exec(command);
    const ciMaxTimeMatch = /(?:^|\s)--max-time\s+(\d+)(?=\s|$)/.exec(command);
    expect(
      ciConnectMatch,
      'the get-pip.py curl in .github/workflows/ci.yml must set an explicit numeric --connect-timeout',
    ).not.toBeNull();
    expect(
      ciMaxTimeMatch,
      'the get-pip.py curl in .github/workflows/ci.yml must set an explicit numeric --max-time',
    ).not.toBeNull();
    const ciConnectTimeout = Number(ciConnectMatch?.[1]);
    const ciMaxTime = Number(ciMaxTimeMatch?.[1]);

    // The remote verify job keeps its bounded download unchanged: the local
    // container entry now installs from the verified offline source instead.
    expect(ciConnectTimeout).toBe(10);
    expect(ciMaxTime).toBe(60);
    expect(ciConnectTimeout).toBeGreaterThan(0);
    expect(ciMaxTime).toBeGreaterThanOrEqual(ciConnectTimeout);
  });

  it('pins one exact pre-commit version and ties the cache key to it', () => {
    const install = requireStep(isPreCommitInstall, 'a pre-commit install step');
    const installCommand = commandsOf(install).find(
      (command) => pinnedPreCommitVersion(command) !== null,
    );
    expect(
      installCommand,
      'the pre-commit install step should pin an exact x.y.z version',
    ).toBeDefined();

    const version = pinnedPreCommitVersion(installCommand ?? '');
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);

    const cache = steps.find(isPreCommitCache);
    expect(cache, 'verify job should cache pre-commit environments with actions/cache').toBeDefined();
    const cacheKeyPrefix = 'pre-commit-container-${{ runner.os }}-';
    expect(cache?.with?.key).toContain(`${cacheKeyPrefix}${version}-`);
    expect(cache?.with?.key).toContain("hashFiles('.pre-commit-config.yaml')");
    expect(cache?.with?.['restore-keys']).toContain(`${cacheKeyPrefix}${version}-`);
  });

  it('recognises pinned and unpinned pre-commit install commands', () => {
    expect(pinnedPreCommitVersion('pip install pre-commit==4.7.0')).toBe('4.7.0');
    expect(pinnedPreCommitVersion('pip install --upgrade pre-commit==4.7.0')).toBe('4.7.0');
    expect(pinnedPreCommitVersion('pip install pre-commit')).toBeNull();
    expect(pinnedPreCommitVersion('pip install --upgrade pre-commit')).toBeNull();

    for (const command of [
      'pip install pre-commit',
      'pip install --upgrade pre-commit',
      'pipx install pre-commit',
      'uv tool install pre-commit',
      'pip install pre-commit==4.7.0',
      '/usr/bin/python3 -m pip install --break-system-packages pre-commit==4.7.0',
    ]) {
      expect(isPreCommitInstall({ run: command }), command).toBe(true);
    }
    expect(
      pinnedPreCommitVersion(
        '/usr/bin/python3 -m pip install --break-system-packages pre-commit==4.7.0',
      ),
    ).toBe('4.7.0');
  });

  it('caches the pre-commit environments to keep the job fast', () => {
    const cache = steps.find(isPreCommitCache);
    expect(cache, 'verify job should cache pre-commit environments with actions/cache').toBeDefined();
    expect(cache?.with?.path).toContain('~/.cache/pre-commit');
    expect(cache?.with?.key).toContain('pre-commit');
  });

  it('runs pre-commit over all files before typechecking', () => {
    const runStep = requireStep(isPreCommitRun, 'a `pre-commit run --all-files` step');
    const command = commandsOf(runStep).find((candidate) =>
      /^pre-commit run --all-files(?:\s|$)/.test(candidate),
    );
    expect(command).toContain('--show-diff-on-failure');

    const installIndex = stepIndex(isPreCommitInstall);
    const runIndex = stepIndex(isPreCommitRun);
    const typecheckIndex = stepIndex(isTypecheck);
    expect(typecheckIndex).toBeGreaterThanOrEqual(0);
    expect(installIndex).toBeGreaterThanOrEqual(0);
    expect(runIndex).toBeGreaterThan(installIndex);
    expect(typecheckIndex).toBeGreaterThan(runIndex);
  });

  it('runs PR evidence links in its own pull_request-only job without short-circuiting verify', () => {
    expect(prEvidenceJob, 'ci.yml is missing the pr-evidence-links job').toBeDefined();
    // The job only has PR metadata and changed files to check, so push runs
    // must skip the whole job instead of running it without a PR context.
    expect(prEvidenceJob?.if).toBe("github.event_name == 'pull_request'");
    expect(prEvidenceJob?.['runs-on']).toBe('ubuntu-latest');

    // Neither job depends on the other: an evidence failure must not short
    // circuit verify's later gates, and verify must not gate the evidence
    // job. The job has no continue-on-error, so its non-zero exit still fails
    // the workflow as a whole.
    expect(needsList(prEvidenceJob?.needs)).not.toContain('verify');
    expect(needsList(verify?.needs)).not.toContain('pr-evidence-links');
    expect(prEvidenceJob?.['continue-on-error']).toBeUndefined();
    expect(prEvidenceJob?.permissions).toBeUndefined();

    const checkoutIndex = prEvidenceSteps.findIndex((step) =>
      (step.uses ?? '').startsWith('actions/checkout@'),
    );
    const setupNodeIndex = prEvidenceSteps.findIndex((step) =>
      (step.uses ?? '').startsWith('actions/setup-node@'),
    );
    const evidenceStep = prEvidenceSteps.find(isPrEvidenceLinks);
    expect(evidenceStep, 'pr-evidence-links job is missing its evidence step').toBeDefined();
    expect(evidenceStep?.name).toBe('PR evidence links');
    expect((evidenceStep?.run ?? '').trim()).toBe(PR_EVIDENCE_LINKS_COMMAND);
    expect(evidenceStep?.if).toBeUndefined();
    expect(evidenceStep?.['continue-on-error']).toBeUndefined();
    expect(evidenceStep?.env?.GITHUB_TOKEN).toBe('${{ secrets.GITHUB_TOKEN }}');

    expect(checkoutIndex).toBeGreaterThanOrEqual(0);
    expect(setupNodeIndex).toBeGreaterThan(checkoutIndex);
    expect(
      evidenceStep === undefined ? -1 : prEvidenceSteps.indexOf(evidenceStep),
    ).toBeGreaterThan(setupNodeIndex);
    expect(
      String(prEvidenceSteps[setupNodeIndex]?.with?.['node-version']),
      'the independent evidence job should set up the same Node major as verify',
    ).toBe('24');

    // Explicitly granting pull-requests: read keeps the REST files API
    // reachable under the workflow's restricted token permissions.
    expect(workflow.permissions).toMatchObject({
      contents: 'read',
      'pull-requests': 'read',
    });
    expect(workflow.permissions?.['pull-requests']).toBe('read');

    // The evidence job no longer appears in verify, so the verify gates below
    // (typecheck, lint, unit, build, budget, e2e, ...) still run when it fails.
    expect(steps.some(isPrEvidenceLinks)).toBe(false);
    for (const gate of [
      'Typecheck',
      'Lint and module boundaries',
      'Unit tests',
      'Production build',
      'Budget docs',
      'Score baseline',
      'End-to-end tests',
    ]) {
      expect(
        steps.map((step) => step.name),
        `verify should still run "${gate}" regardless of the evidence job`,
      ).toContain(gate);
    }
  });

  it('rejects a UI PR missing Before/After evidence through the evidence job command', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ci-pr-evidence-links-'));
    try {
      const bodyFile = join(dir, 'body.md');
      const changedFilesFile = join(dir, 'changed-files.json');
      writeFileSync(bodyFile, 'This PR changes UI without any evidence links.');
      writeFileSync(changedFilesFile, JSON.stringify(['src/games/snake/snake-view.ts']));
      const result = spawnSync(
        process.execPath,
        [
          PR_EVIDENCE_CLI,
          '--body-file',
          bodyFile,
          '--changed-files',
          changedFilesFile,
          '--check-urls',
        ],
        { encoding: 'utf8', env: process.env },
      );

      expect(result.status, 'a UI PR without Before/After must exit non-zero').toBe(1);
      expect(result.stderr).toContain('PR evidence links failed:');
      expect(result.stderr).toContain('missing group: before');
      expect(result.stderr).toContain('missing group: after');

      // The job runs exactly this command with no failure escape hatch, so the
      // non-zero exit fails the evidence job and therefore the whole workflow,
      // while the independent verify job (no needs) still executes every gate.
      const evidenceStep = prEvidenceSteps.find(isPrEvidenceLinks);
      expect((evidenceStep?.run ?? '').trim()).toBe(PR_EVIDENCE_LINKS_COMMAND);
      expect(evidenceStep?.['continue-on-error']).toBeUndefined();
      expect(prEvidenceJob?.['continue-on-error']).toBeUndefined();
      expect(needsList(verify?.needs)).not.toContain('pr-evidence-links');
      expect(needsList(prEvidenceJob?.needs)).not.toContain('verify');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // README's CI section must document the independent job's trigger,
    // command, token, permissions and non-short-circuiting failure behavior
    // next to the ordered verify check list.
    const readme = readFileSync(README_PATH, 'utf8');
    const start = readme.indexOf('### CI 检查顺序');
    const end = readme.indexOf('\n### ', start);
    const section = readme.slice(start, end === -1 ? undefined : end);
    for (const fragment of [
      '`pr-evidence-links`',
      '`PR evidence links`',
      '`pull_request`',
      '`opened`',
      '`synchronize`',
      '`reopened`',
      '`edited`',
      `\`${PR_EVIDENCE_LINKS_COMMAND}\``,
      '`GITHUB_TOKEN`',
      '`pull-requests: read`',
      '最新 PR 正文',
      'Before/After',
      '`needs`',
      '`continue-on-error`',
      '短路',
    ]) {
      expect(section, `README CI section must document ${fragment}`).toContain(fragment);
    }
  }, CI_WORKFLOW_SLOW_CASE_TIMEOUT_MS);

  it('documents the gating verify check order in README as the workflow runs it', () => {
    // The README list is the human-facing contract for the verify order; the
    // independent evidence job is not part of it.
    expect(readmeCiCheckOrder()).toEqual(VERIFY_CHECK_ORDER);
    expect(readmeCiCheckOrder()).not.toContain('PR evidence links');

    const namedSteps = steps
      .map((step) => step.name)
      .filter((name): name is string => name !== undefined);
    expect(namedSteps.filter((name) => VERIFY_CHECK_ORDER.includes(name))).toEqual(
      VERIFY_CHECK_ORDER,
    );

    // The README also states the verify timeout next to the check order; keep
    // that human-facing budget pinned to the workflow value.
    const readme = readFileSync(README_PATH, 'utf8');
    const readmeCiSectionStart = readme.indexOf('### CI 检查顺序');
    const readmeCiSectionEnd = readme.indexOf('\n### ', readmeCiSectionStart);
    const readmeCiSection = readme.slice(
      readmeCiSectionStart,
      readmeCiSectionEnd === -1 ? undefined : readmeCiSectionEnd,
    );
    expect(readmeCiSection).toContain(
      `\`timeout-minutes\` 为 ${verify?.['timeout-minutes']}`,
    );

    // The local WebKit install stays documented, but CI must no longer claim to
    // install browsers at runtime after Issue #213 moved verify into the image.
    expect(readme).not.toContain('CI 也会在跑 `npm run test:e2e` 前安装这两个引擎');
    const engineSection = readme.slice(
      readme.indexOf('首次运行端到端测试前需要安装 Chromium 与 WebKit 两个引擎'),
      readme.indexOf('## 目录结构'),
    );
    expect(engineSection).toContain('npx playwright install chromium webkit');
    expect(engineSection).toMatch(/CI 的 `verify` job 不再执行这条安装/);
    expect(engineSection).toContain('官方 Playwright 镜像');
  });

  it('references the README CI check order from the tech stack ADR', () => {
    const section = techStackDecisionSectionSeven();
    expect(section).toContain('[README.md](../README.md)');
    expect(section).toContain('「### CI 检查顺序」');

    // §7's local browser install must match the README command: the
    // `mobile-webkit` project needs WebKit, so installing only Chromium makes
    // the local e2e suite fail before it can run.
    expect(section).toContain('npx playwright install chromium webkit');
    expect(section).not.toContain('npx playwright install --with-deps chromium');

    // The ADR delegates to the README instead of keeping a third copy; the
    // referenced list must still match the verify steps in ci.yml.
    expect(readmeCiCheckOrder()).toEqual(VERIFY_CHECK_ORDER);
    const namedSteps = steps
      .map((step) => step.name)
      .filter((name): name is string => name !== undefined);
    expect(namedSteps.filter((name) => VERIFY_CHECK_ORDER.includes(name))).toEqual(
      VERIFY_CHECK_ORDER,
    );
  });

  it('lists the budget docs gate in the tech stack ADR local command block', () => {
    const section = techStackDecisionSectionSeven();
    const budgetIndex = techStackCommandLineIndex(section, BUDGET_COMMAND);
    const budgetDocsIndex = techStackCommandLineIndex(section, BUDGET_DOCS_COMMAND);
    const scoreBaselineIndex = techStackCommandLineIndex(section, SCORE_BASELINE_BYTES_COMMAND);

    expect(budgetIndex, `tech stack ADR §7 must list "${BUDGET_COMMAND}"`).toBeGreaterThanOrEqual(0);
    expect(
      budgetDocsIndex,
      `tech stack ADR §7 must list "${BUDGET_DOCS_COMMAND}"`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      scoreBaselineIndex,
      `tech stack ADR §7 must list "${SCORE_BASELINE_BYTES_COMMAND}"`,
    ).toBeGreaterThanOrEqual(0);

    // check:budget-docs reads the same dist/ build as check:budget and must
    // finish before the exact-byte baseline check freezes the build.
    expect(budgetDocsIndex).toBeGreaterThan(budgetIndex);
    expect(scoreBaselineIndex).toBeGreaterThan(budgetDocsIndex);
  });

  it('lists the PWA artifact gate in the tech stack ADR local command block', () => {
    const section = techStackDecisionSectionSeven();
    const buildIndex = techStackCommandLineIndex(section, BUILD_COMMAND);
    const pwaIndex = techStackCommandLineIndex(section, PWA_COMMAND);

    expect(buildIndex, `tech stack ADR §7 must list "${BUILD_COMMAND}"`).toBeGreaterThanOrEqual(0);
    expect(pwaIndex, `tech stack ADR §7 must list "${PWA_COMMAND}"`).toBeGreaterThanOrEqual(0);

    // check:pwa validates the artifacts build just wrote, so it must follow it.
    expect(pwaIndex).toBeGreaterThan(buildIndex);
  });

  it('drops the stale CI order and dist archive claim from the tech stack ADR', () => {
    const section = techStackDecisionSectionSeven();
    for (const fragment of [
      '`npm ci` → `typecheck`',
      '`typecheck` → `lint`',
      '`test:unit` → `build`',
      '`check:budget` → `test:e2e`',
      '归档 `dist/`',
    ]) {
      expect(section, `tech stack ADR §7 must not keep the stale fragment ${fragment}`).not.toContain(
        fragment,
      );
    }

    // The replacement names the single source of truth and still records that
    // dependency installation happens before the checks.
    expect(section).toContain('`npm ci`');
    expect(section).toContain('`.github/workflows/ci.yml`');
  });

  it('documents the same browser coverage the Playwright projects run', () => {
    const section = techStackDecisionSectionSeven();

    // playwright.config.ts runs chromium, mobile (Pixel 7) and mobile-webkit
    // (iPhone SE (3rd gen)); README documents the WebKit suite as part of v1.
    // §7 must not fall back to claiming WebKit is out of scope.
    for (const stale of [
      'WebKit/Firefox 暂不纳入 v1',
      'WebKit 暂不纳入 v1',
      'WebKit 不纳入 v1',
      '不含 WebKit',
    ]) {
      expect(
        section,
        `tech stack ADR §7 must not claim WebKit is excluded from v1: ${stale}`,
      ).not.toContain(stale);
    }

    // The replacement names every Playwright project it covers, so a future
    // project change that is not reflected here fails this contract.
    expect(section).toContain('Chromium 桌面');
    expect(section).toContain('Pixel 7');
    expect(section).toContain('mobile-webkit');
    expect(section).toContain('iPhone SE (3rd gen)');
    // Firefox is still out of scope for v1; that exclusion must stay explicit.
    expect(section).toContain('Firefox 暂不纳入 v1');
  });
});
