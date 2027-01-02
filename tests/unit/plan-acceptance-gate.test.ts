import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import {
  ACCEPTANCE_GATES,
  EXEMPTION_EXAMPLE,
  EXEMPTION_SYNTAX,
  FULL_GATE_COMMAND,
  FULL_GATE_COMMAND_DEFAULT,
  GATE_IDS,
  LOCAL_ONLY_STEPS,
  LOCAL_PREPARATION_STEPS,
  REMOTE_ONLY_GATE_IDS,
  VERIFY_PREPARATION_STEPS,
  parseAcceptanceGates,
} from '../../scripts/lib/plan-acceptance-gate.mjs';
import type {
  AcceptanceGate,
  AcceptanceGateId,
} from '../../scripts/lib/plan-acceptance-gate.mjs';
import {
  CI_DEFAULT_STEP_NAMES,
  CI_STEPS,
  CI_STEP_NAMES,
  parseCiArgs,
  resolveCiSteps,
} from '../../scripts/run-ci-container.mjs';

/**
 * Contract tests for the shared acceptance-command / CI verify gate registry
 * (Issue #1742 t1). The registry must stay locked to both the remote `verify`
 * job in `.github/workflows/ci.yml` and the local equivalent in
 * `scripts/run-ci-container.mjs`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOW_PATH = join(ROOT, '.github', 'workflows', 'ci.yml');

interface WorkflowStep {
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  'continue-on-error'?: boolean;
}

interface WorkflowJob {
  if?: string;
  needs?: string | string[];
  'continue-on-error'?: boolean;
  steps?: WorkflowStep[];
}

interface Workflow {
  permissions?: Record<string, string>;
  jobs?: Record<string, WorkflowJob>;
}

const workflow = parseYaml(readFileSync(WORKFLOW_PATH, 'utf8')) as Workflow;
const verifySteps = workflow.jobs?.verify?.steps ?? [];
const prEvidenceJob = workflow.jobs?.['pr-evidence-links'];
const prEvidenceSteps = prEvidenceJob?.steps ?? [];
const allRunSteps = verifySteps.filter(
  (step): step is WorkflowStep & { run: string } =>
    typeof step.run === 'string' && step.run.trim().length > 0,
);
const unnamedRunSteps = allRunSteps.filter(
  (step) => typeof step.name !== 'string' || step.name.trim().length === 0,
);
const runSteps = allRunSteps.filter(
  (step): step is WorkflowStep & { name: string; run: string } =>
    typeof step.name === 'string' && step.name.trim().length > 0,
);
const runStepNames = runSteps.map((step) => step.name);
const verifyGates = ACCEPTANCE_GATES.filter((gate) => gate.remoteJob === 'verify');
const gateRemoteSteps = verifyGates.map((gate) => gate.remoteStep);
const gateRemoteStepSet = new Set(gateRemoteSteps);

/** The canonical individual verify command covering each gate. */
const GATE_COMMANDS: Record<AcceptanceGateId, string> = {
  'pre-commit': 'pre-commit run --all-files --show-diff-on-failure',
  'pr-evidence-links': 'npm run check:pr-evidence-links -- --check-urls',
  typecheck: 'npm run typecheck',
  lint: 'npm run lint',
  'test:unit': 'npm run test:unit',
  'verify:doc-counts': 'npm run verify:doc-counts',
  'verify:screenshots:doc-dims': 'npm run verify:screenshots:doc-dims',
  'verify:screenshots:sha256': 'npm run verify:screenshots:sha256',
  build: 'npm run build',
  'check:pages-build': 'npm run check:pages-build',
  'check:pwa': 'npm run check:pwa',
  'check:budget': 'npm run check:budget',
  'check:budget-docs': 'npm run check:budget-docs',
  'check:score-baseline': 'npm run check:score-baseline',
  score: 'npm run score',
  'test:e2e': 'npm run test:e2e',
  'check:e2e-flakes': 'node scripts/check-e2e-flakes.mjs',
  'webkit-narrow-smoke': 'npm run screenshots:minesweeper:webkit-narrow',
};

const requiredGateIds = ACCEPTANCE_GATES.filter((gate) => !gate.autoExempt).map(
  (gate) => gate.id,
);
const defaultGateIds = ACCEPTANCE_GATES.filter(
  (gate) => gate.enabledBy === 'default',
).map((gate) => gate.id);
const e2eGateIds = ACCEPTANCE_GATES.filter(
  (gate) => gate.enabledBy === 'e2e',
).map((gate) => gate.id);

function gateById(id: AcceptanceGateId): AcceptanceGate {
  const gate = ACCEPTANCE_GATES.find((candidate) => candidate.id === id);
  if (gate === undefined) {
    throw new Error(`missing gate ${id}`);
  }
  return gate;
}

/** Acceptance made only of the full local entry plus explicit exemptions. */
function defaultEntryWithExemptions(
  ...gates: readonly AcceptanceGateId[]
): string {
  const exemptions = gates.map((gate) => `豁免 ${gate}（由 t2 承接）`);
  return [FULL_GATE_COMMAND_DEFAULT, ...exemptions].join('；');
}

describe('plan acceptance gate registry', () => {
  it('requires every verify run step to have a non-empty name', () => {
    expect(
      unnamedRunSteps.map((step) => step.run),
      'verify job run steps must be named so they cannot bypass the gate contract',
    ).toEqual([]);
  });

  it('maps every ci.yml verify run step to a gate or a preparation step', () => {
    const accounted = new Set([...gateRemoteSteps, ...VERIFY_PREPARATION_STEPS]);
    for (const name of runStepNames) {
      expect(
        accounted.has(name),
        `verify step "${name}" must be a gate remoteStep or a VERIFY_PREPARATION_STEPS entry`,
      ).toBe(true);
    }
    expect(new Set(gateRemoteSteps).size).toBe(gateRemoteSteps.length);
    expect(new Set(VERIFY_PREPARATION_STEPS).size).toBe(
      VERIFY_PREPARATION_STEPS.length,
    );
  });

  it('keeps the verify gate registry in the same order as the verify job', () => {
    const ciGateSteps = runStepNames.filter((name) => gateRemoteStepSet.has(name));
    expect(ciGateSteps).toEqual(gateRemoteSteps);
    // The independent evidence job is not a verify step and must not enter the
    // verify execution order.
    expect(verifyGates.map((gate) => gate.id)).not.toContain('pr-evidence-links');
    expect(runStepNames).not.toContain('PR evidence links');
  });

  it('registers each gate as a real named run step in its declared job', () => {
    for (const gate of ACCEPTANCE_GATES) {
      const job = workflow.jobs?.[gate.remoteJob];
      expect(
        job,
        `ci.yml is missing the "${gate.remoteJob}" job for gate "${gate.id}"`,
      ).toBeDefined();
      const step = (job?.steps ?? []).find(
        (candidate) => candidate.name === gate.remoteStep,
      );
      expect(
        step,
        `job "${gate.remoteJob}" is missing step "${gate.remoteStep}"`,
      ).toBeDefined();
      expect(step?.run?.trim()).not.toBe('');
    }
  });

  it('models pr-evidence-links as an independent pull_request-only job gate', () => {
    const gate = gateById('pr-evidence-links');
    expect(gate.remoteJob).toBe('pr-evidence-links');
    expect(gate.remoteStep).toBe('PR evidence links');
    expect(prEvidenceJob, 'ci.yml is missing the pr-evidence-links job').toBeDefined();
    expect(prEvidenceJob?.if).toBe("github.event_name == 'pull_request'");
    expect(prEvidenceJob?.needs).toBeUndefined();
    expect(workflow.jobs?.verify?.needs).toBeUndefined();
    expect(prEvidenceJob?.['continue-on-error']).toBeUndefined();
    const evidenceStep = prEvidenceSteps.find(
      (step) => step.name === gate.remoteStep,
    );
    expect(evidenceStep).toBeDefined();
    expect(evidenceStep?.run?.trim()).toBe(
      'npm run check:pr-evidence-links -- --check-urls',
    );
    expect(evidenceStep?.['continue-on-error']).toBeUndefined();
    expect(evidenceStep?.env?.GITHUB_TOKEN).toBe('${{ secrets.GITHUB_TOKEN }}');
    expect(workflow.permissions).toMatchObject({
      contents: 'read',
      'pull-requests': 'read',
    });
  });

  it('marks only the PR evidence and WebKit narrow smoke steps as remote-only', () => {
    expect(REMOTE_ONLY_GATE_IDS).toEqual([
      'pr-evidence-links',
      'webkit-narrow-smoke',
    ]);
    for (const id of REMOTE_ONLY_GATE_IDS) {
      const gate = gateById(id);
      expect(gate.autoExempt).toBe(true);
      expect(gate.localStep).toBeNull();
      expect(gate.enabledBy).toBe('remote');
      expect(gate.remoteOnlyReason).toBeTypeOf('string');
      expect(gate.remoteOnlyReason?.length).toBeGreaterThan(0);
    }
    const prEvidence = gateById('pr-evidence-links');
    expect(prEvidence.remoteJob).toBe('pr-evidence-links');
    expect(prEvidence.remoteOnlyReason).toContain('GITHUB_TOKEN');
    expect(prEvidence.remoteOnlyReason).toContain('pull_request');
    expect(prEvidence.remoteOnlyReason).toContain('独立');
    const narrow = gateById('webkit-narrow-smoke');
    expect(narrow.remoteJob).toBe('verify');
    expect(narrow.remoteOnlyReason).toContain('WebKit');
    expect(narrow.remoteOnlyReason).toContain('自动豁免');
  });

  it('gives every non-remote gate a local step and classifies it by entry', () => {
    for (const gate of ACCEPTANCE_GATES) {
      if (gate.autoExempt) {
        continue;
      }
      expect(gate.remoteJob).toBe('verify');
      expect(gate.remoteOnlyReason).toBeNull();
      expect(gate.localStep).toBeTypeOf('string');
      expect(gate.enabledBy === 'default' || gate.enabledBy === 'e2e').toBe(true);
    }
  });

  it('locks preparation steps to the non-gate verify run steps', () => {
    const expectedPreparation = runStepNames.filter(
      (name) => !gateRemoteStepSet.has(name),
    );
    expect(VERIFY_PREPARATION_STEPS).toEqual(expectedPreparation);
    expect(VERIFY_PREPARATION_STEPS).toContain('Generate doc test counts');
    expect(VERIFY_PREPARATION_STEPS).toContain('Generate budget docs');
    expect(
      ACCEPTANCE_GATES.some((gate) => gate.remoteStep === 'Generate budget docs'),
      'Generate budget docs is working-tree preparation, not a new gate',
    ).toBe(false);
    expect(
      VERIFY_PREPARATION_STEPS,
      'the retired #632 evidence fetch step must not be registered again',
    ).not.toContain('Fetch frozen');

    // Issue #2307: the budget documents are generated after Production build
    // and before the Budget docs gate.
    const buildIndex = runStepNames.indexOf('Production build');
    const generateBudgetDocsIndex = runStepNames.indexOf('Generate budget docs');
    const budgetDocsIndex = runStepNames.indexOf('Budget docs');
    expect(generateBudgetDocsIndex).toBeGreaterThan(buildIndex);
    expect(generateBudgetDocsIndex).toBeLessThan(budgetDocsIndex);
  });

  it('maps every gate to the local container entry step by step', () => {
    for (const gate of ACCEPTANCE_GATES) {
      if (gate.localStep === null) {
        continue;
      }
      expect(
        CI_STEP_NAMES,
        `local CI entry is missing step "${gate.localStep}"`,
      ).toContain(gate.localStep);
      expect(Object.hasOwn(CI_STEPS, gate.localStep)).toBe(true);
    }

    const defaultLocalSteps = CI_DEFAULT_STEP_NAMES.filter(
      (step) =>
        step !== 'install' &&
        step !== 'install:pre-commit' &&
        !LOCAL_ONLY_STEPS.includes(step),
    );
    expect(defaultLocalSteps).toEqual(defaultGateIds.map((id) => gateById(id).localStep));

    const e2eLocalSteps = resolveCiSteps({ e2e: true }).filter(
      (step) =>
        step !== 'install' &&
        step !== 'install:pre-commit' &&
        !LOCAL_ONLY_STEPS.includes(step) &&
        !LOCAL_PREPARATION_STEPS.includes(step) &&
        !defaultGateIds.map((id) => gateById(id).localStep).includes(step),
    );
    expect(e2eLocalSteps).toEqual(e2eGateIds.map((id) => gateById(id).localStep));
  });

  it('registers the local-only WebKit artifact step and its e2e entry', () => {
    expect(LOCAL_ONLY_STEPS).toEqual(['verify:screenshots:webkit']);
    for (const step of LOCAL_ONLY_STEPS) {
      expect(CI_DEFAULT_STEP_NAMES).toContain(step);
    }
    // Issue #2307: the local budget-docs preparation step is not a gate and
    // runs after build, before the local budget docs gate.
    expect(LOCAL_PREPARATION_STEPS).toEqual(['budget:docs:write']);
    for (const step of LOCAL_PREPARATION_STEPS) {
      expect(CI_STEP_NAMES).toContain(step);
    }
    expect(
      ACCEPTANCE_GATES.some((gate) => gate.localStep === 'budget:docs:write'),
      'budget:docs:write must stay a preparation step, not a gate',
    ).toBe(false);
    const expectedDefault = [...CI_DEFAULT_STEP_NAMES];
    expectedDefault.splice(
      expectedDefault.indexOf('check:budget-docs'),
      0,
      ...LOCAL_PREPARATION_STEPS,
    );
    expect(resolveCiSteps()).toEqual(expectedDefault);
    const buildIndex = expectedDefault.indexOf('build');
    const budgetDocsWriteIndex = expectedDefault.indexOf('budget:docs:write');
    const budgetDocsIndex = expectedDefault.indexOf('check:budget-docs');
    expect(budgetDocsWriteIndex).toBeGreaterThan(buildIndex);
    expect(budgetDocsWriteIndex).toBeLessThan(budgetDocsIndex);
    expect(resolveCiSteps({ e2e: true })).toEqual([
      ...expectedDefault,
      ...e2eGateIds.map((id) => gateById(id).localStep),
    ]);
  });

  it('keeps the full entry constants aligned with the local CLI flags', () => {
    expect(FULL_GATE_COMMAND_DEFAULT).toBe('npm run ci:container');
    expect(FULL_GATE_COMMAND).toBe(`${FULL_GATE_COMMAND_DEFAULT} -- --e2e`);
    expect(parseCiArgs(['--e2e'])).toEqual({
      e2e: true,
      dryRun: false,
      steps: null,
    });
    expect(EXEMPTION_SYNTAX).toBe('豁免 <门禁项>（由 <task-id> 承接）');
    expect(EXEMPTION_EXAMPLE).toMatch(/^豁免 \S+（由 \S+ 承接）$/);
  });
});

describe('parseAcceptanceGates coverage', () => {
  it('treats the full --e2e entry as complete coverage', () => {
    const result = parseAcceptanceGates(FULL_GATE_COMMAND);
    expect(result.fullGate).toBe('e2e');
    expect(result.covered).toEqual(requiredGateIds);
    expect(result.missing).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(result.directedTests).toEqual([]);
    expect(result.automaticExemptions).toEqual([...REMOTE_ONLY_GATE_IDS]);
    expect(result.ok).toBe(true);
  });

  it('treats the default entry as complete except for the e2e gates', () => {
    const result = parseAcceptanceGates(
      `运行 ${FULL_GATE_COMMAND_DEFAULT} 即可`,
    );
    expect(result.fullGate).toBe('default');
    expect(result.covered).toEqual(defaultGateIds);
    expect(result.missing).toEqual(e2eGateIds);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(false);
  });

  it('accepts every canonical individual verify command', () => {
    const acceptance = GATE_IDS.map((id) => GATE_COMMANDS[id]).join('；');
    const result = parseAcceptanceGates(acceptance);
    expect(result.fullGate).toBeNull();
    expect(result.covered).toEqual([...GATE_IDS]);
    expect(result.missing).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('accepts the raw node and pre-commit commands from ci.yml', () => {
    const acceptance = [
      'pre-commit run --all-files --show-diff-on-failure',
      'node scripts/check-pages-build.mjs --dist dist',
      'node scripts/check-e2e-flakes.mjs',
    ].join(' && ');
    const result = parseAcceptanceGates(acceptance);
    expect(result.covered).toEqual([
      'pre-commit',
      'check:pages-build',
      'check:e2e-flakes',
    ]);
  });

  it('accepts a full test:unit run with reporter flags', () => {
    const result = parseAcceptanceGates(
      'npm run test:unit -- --reporter=default --reporter=json --outputFile=/tmp/vitest-report.json',
    );
    expect(result.covered).toEqual(['test:unit']);
    expect(result.directedTests).toEqual([]);
  });

  it('accepts full test:unit runs with boolean flags and value options', () => {
    for (const command of [
      'npm run test:unit -- --coverage',
      'npm run test:unit -- --bail 2',
      'npm test --coverage',
    ]) {
      const result = parseAcceptanceGates(command);
      expect(result.covered, command).toEqual(['test:unit']);
      expect(result.directedTests, command).toEqual([]);
    }
  });

  it('recognizes full non-targeted Vitest/test runs', () => {
    for (const command of [
      'npm test',
      'npx vitest run',
      'vitest run',
      '；vitest run',
    ]) {
      const result = parseAcceptanceGates(command);
      expect(result.covered, command).toEqual(['test:unit']);
      expect(result.directedTests, command).toEqual([]);
    }
  });

  it('does not treat npm test:unit as the npm test script', () => {
    for (const command of ['npm test:unit', 'npm test-foo']) {
      const result = parseAcceptanceGates(command);
      expect(result.covered, command).toEqual([]);
      expect(result.directedTests, command).toEqual([]);
      expect(result.missing, command).toContain('test:unit');
      expect(result.errors, command).toEqual([]);
    }
  });

  it('does not treat bare mentions of vitest in prose as full test runs', () => {
    for (const acceptance of [
      '用 vitest 跑 tests/unit/foo.test.ts',
      '单测由 vitest 执行',
      '用vitest跑 tests/unit/foo.test.ts',
      // Followed by ASCII command tokens with no prose after vitest, so only
      // the command-start boundary check keeps them out of covered/directedTests.
      '用vitest run',
      '用vitest run src/foo.ts',
    ]) {
      const result = parseAcceptanceGates(acceptance);
      expect(result.covered, acceptance).toEqual([]);
      expect(result.directedTests, acceptance).toEqual([]);
      expect(result.missing, acceptance).toContain('test:unit');
      expect(result.ok, acceptance).toBe(false);
    }
  });

  it('ignores unrelated npm scripts and prose', () => {
    const result = parseAcceptanceGates(
      `先跑 npm run plan:check-scope .plan/tasks.json，再跑 ${FULL_GATE_COMMAND}，全部通过。`,
    );
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.missing).toEqual([]);
  });

  it('rejects a partial ci:container invocation as not a full gate', () => {
    for (const command of [
      'npm run ci:container -- --steps build,lint',
      'npm run ci:container --steps build,lint',
    ]) {
      const result = parseAcceptanceGates(command);
      expect(result.fullGate, command).toBeNull();
      expect(result.missing, command).toEqual(requiredGateIds);
      expect(result.errors, command).toHaveLength(1);
      expect(result.errors[0], command).toContain('--steps build,lint');
      expect(result.ok, command).toBe(false);
    }
  });

  it('rejects non-string acceptance input', () => {
    expect(() =>
      parseAcceptanceGates(null as unknown as string),
    ).toThrow(/acceptance text as a string/);
  });
});

describe('parseAcceptanceGates targeted test rejection', () => {
  it('reproduces the PR #1738 acceptance gaps', () => {
    const acceptance =
      'npx vitest run src/games/snake、npm run typecheck、npm run lint、npm run build && npm run check:budget';
    const result = parseAcceptanceGates(acceptance);

    expect(result.covered).toEqual([
      'typecheck',
      'lint',
      'build',
      'check:budget',
    ]);
    expect(result.directedTests).toEqual(['npx vitest run src/games/snake']);
    for (const gate of [
      'test:unit',
      'verify:doc-counts',
      'check:budget-docs',
      'check:score-baseline',
      'test:e2e',
      'check:e2e-flakes',
    ] as const) {
      expect(result.missing, `should be missing ${gate}`).toContain(gate);
    }
    expect(result.ok).toBe(false);
  });

  it('rejects targeted Vitest and npm test commands as test:unit coverage', () => {
    const commands = [
      'npx vitest run src/games/snake',
      'vitest run tests/unit/plan-acceptance-gate.test.ts',
      'npx vitest run <path>',
      'npx vitest run --project mobile',
      'npm run test:unit -- tests/unit/foo.test.ts',
      'npm run test:unit tests/unit/foo.test.ts',
      'npm run test:unit -- --coverage tests/unit/foo.test.ts',
      'npm run test:unit -- --run src/foo.ts',
      'npm test -- src/foo.ts',
      'npm test tests/unit/foo.test.ts',
      'npm test --coverage tests/unit/foo.test.ts',
      'npm test -- --testNamePattern snake',
    ];
    for (const command of commands) {
      const result = parseAcceptanceGates(command);
      expect(result.covered, command).toEqual([]);
      expect(result.missing, command).toContain('test:unit');
      expect(result.directedTests, command).toEqual([command]);
    }
  });

  it('still records a targeted run when a separate full test run is present', () => {
    const result = parseAcceptanceGates(
      `${FULL_GATE_COMMAND}；另跑 npx vitest run src/games/snake 回归`,
    );
    expect(result.ok).toBe(true);
    expect(result.covered).toContain('test:unit');
    expect(result.directedTests).toEqual(['npx vitest run src/games/snake']);
  });
});

describe('parseAcceptanceGates explicit exemptions', () => {
  it('parses legal exemptions and removes them from missing gates', () => {
    const acceptance = defaultEntryWithExemptions(
      'test:e2e',
      'check:e2e-flakes',
    );
    const result = parseAcceptanceGates(acceptance, {
      selfTaskId: 't1',
      taskIds: ['t1', 't2'],
    });
    expect(result.missing).toEqual([]);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.exemptions).toEqual([
      {
        gate: 'test:e2e',
        taskId: 't2',
        raw: '豁免 test:e2e（由 t2 承接）',
      },
      {
        gate: 'check:e2e-flakes',
        taskId: 't2',
        raw: '豁免 check:e2e-flakes（由 t2 承接）',
      },
    ]);
  });

  it('resolves remote step names and aliases in exemption declarations', () => {
    const result = parseAcceptanceGates(
      `${FULL_GATE_COMMAND_DEFAULT}；豁免 Unit tests（由 t2 承接）；豁免 Check target e2e flakes（由 t2 承接）`,
    );
    expect(result.errors).toEqual([]);
    expect(result.exemptions).toEqual([
      {
        gate: 'test:unit',
        taskId: 't2',
        raw: '豁免 Unit tests（由 t2 承接）',
      },
      {
        gate: 'check:e2e-flakes',
        taskId: 't2',
        raw: '豁免 Check target e2e flakes（由 t2 承接）',
      },
    ]);
  });

  it('reports missing gates that are not explicitly exempted', () => {
    const result = parseAcceptanceGates(
      defaultEntryWithExemptions('test:e2e'),
    );
    expect(result.exemptions.map((entry) => entry.gate)).toEqual(['test:e2e']);
    expect(result.missing).toEqual(['check:e2e-flakes']);
    expect(result.ok).toBe(false);
  });

  it('reports malformed exemption syntax without hiding the missing gate', () => {
    const result = parseAcceptanceGates(
      `${FULL_GATE_COMMAND_DEFAULT}；豁免 test:e2e 由 t2 承接`,
    );
    expect(result.missing).toEqual(['test:e2e', 'check:e2e-flakes']);
    expect(result.exemptions).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('豁免格式错误');
    expect(result.errors[0]).toContain(EXEMPTION_SYNTAX);
    expect(result.ok).toBe(false);
  });

  it('reports unknown gate names in exemption declarations', () => {
    const result = parseAcceptanceGates(
      `${FULL_GATE_COMMAND_DEFAULT}；豁免 nonexistent-gate（由 t2 承接）`,
    );
    expect(result.missing).toEqual(['test:e2e', 'check:e2e-flakes']);
    expect(result.exemptions).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('未知门禁项');
    expect(result.errors[0]).toContain('nonexistent-gate');
    expect(result.ok).toBe(false);
  });

  it('rejects invalid exemption task ids', () => {
    const result = parseAcceptanceGates(
      `${FULL_GATE_COMMAND_DEFAULT}；豁免 test:e2e（由 -bad 承接）`,
    );
    expect(result.exemptions).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('任务 id');
    expect(result.missing).toContain('test:e2e');
  });

  it('rejects self-delegation and unknown assignee tasks when options are provided', () => {
    const selfResult = parseAcceptanceGates(
      defaultEntryWithExemptions('test:e2e', 'check:e2e-flakes'),
      { selfTaskId: 't2', taskIds: ['t1', 't2'] },
    );
    expect(selfResult.ok).toBe(false);
    expect(selfResult.missing).toEqual(['test:e2e', 'check:e2e-flakes']);
    expect(selfResult.exemptions).toEqual([]);
    expect(selfResult.errors).toHaveLength(2);
    expect(selfResult.errors[0]).toContain('不能由任务自身');

    const unknownResult = parseAcceptanceGates(
      defaultEntryWithExemptions('test:e2e', 'check:e2e-flakes'),
      { selfTaskId: 't1', taskIds: ['t1'] },
    );
    expect(unknownResult.ok).toBe(false);
    expect(unknownResult.exemptions).toEqual([]);
    expect(unknownResult.errors).toHaveLength(2);
    expect(unknownResult.errors[0]).toContain('不存在');
  });

  it('ignores the word 豁免 in ordinary prose without a declaration', () => {
    const result = parseAcceptanceGates(
      `${FULL_GATE_COMMAND}；验收文字里提到合法豁免计划也不算声明。`,
    );
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.exemptions).toEqual([]);
  });
});
