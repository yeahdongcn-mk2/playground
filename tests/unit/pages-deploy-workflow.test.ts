import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/**
 * Contract tests for the GitHub Pages deployment workflow (Issue #1049,
 * work0-t1). The workflow is the only place that publishes the static build:
 * every push to main must build it below /playground/, validate the output and
 * hand the artifact to the official Pages actions. The failure semantics are as
 * important as the happy path, so the cases below also lock out
 * continue-on-error, conditional skips and swallowed command failures.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORKFLOW_PATH = join(ROOT, '.github', 'workflows', 'deploy-pages.yml');
const PACKAGE_PATH = join(ROOT, 'package.json');

const PAGES_BASE = '/playground/';
const BUILD_COMMAND = `PAGES_BASE_PATH=${PAGES_BASE} npm run build`;
const CHECK_COMMAND = `PAGES_BASE_PATH=${PAGES_BASE} node scripts/check-pages-build.mjs --dist dist`;

interface WorkflowStep {
  name?: string;
  id?: string;
  uses?: string;
  run?: string;
  if?: string;
  'continue-on-error'?: boolean;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}

interface WorkflowJob {
  needs?: string | string[];
  if?: string;
  environment?: { name?: string; url?: string };
  'continue-on-error'?: boolean;
  steps?: WorkflowStep[];
}

interface Workflow {
  name?: string;
  on?: { push?: { branches?: string[] } };
  permissions?: Record<string, string>;
  concurrency?: { group?: string; 'cancel-in-progress'?: boolean };
  jobs?: Record<string, WorkflowJob>;
}

const WORKFLOW_EXISTS = existsSync(WORKFLOW_PATH);
const WORKFLOW_SOURCE = WORKFLOW_EXISTS ? readFileSync(WORKFLOW_PATH, 'utf8') : '';
const workflow =
  WORKFLOW_SOURCE === '' ? undefined : (parse(WORKFLOW_SOURCE) as Workflow);
const buildSteps = workflow?.jobs?.['build']?.steps ?? [];
const deployJob = workflow?.jobs?.['deploy'];
const deploySteps = deployJob?.steps ?? [];
const scripts = JSON.parse(readFileSync(PACKAGE_PATH, 'utf8')).scripts as Record<
  string,
  string
>;

function stepIndex(
  steps: WorkflowStep[],
  predicate: (step: WorkflowStep) => boolean,
  description: string,
): number {
  const index = steps.findIndex(predicate);
  if (index < 0) {
    throw new Error(`the Pages workflow is missing ${description}`);
  }
  return index;
}

describe('Pages deploy workflow', () => {
  it('exists and triggers only on pushes to main', () => {
    expect(WORKFLOW_EXISTS).toBe(true);
    expect(workflow?.name).toBeTypeOf('string');
    expect(workflow?.on).toEqual({ push: { branches: ['main'] } });
  });

  it('grants the Pages and OIDC permissions the deploy action needs', () => {
    expect(workflow?.permissions).toMatchObject({
      contents: 'read',
      pages: 'write',
      'id-token': 'write',
    });
  });

  it('serializes Pages deployments without cancelling a running one', () => {
    expect(workflow?.concurrency?.group).toBe('pages');
    expect(workflow?.concurrency?.['cancel-in-progress']).toBe(false);
  });

  it('checks out and installs dependencies with the repository CI conventions', () => {
    const checkoutIndex = stepIndex(
      buildSteps,
      (step) => step.uses === 'actions/checkout@v4',
      'an actions/checkout@v4 step',
    );
    expect(checkoutIndex).toBe(0);

    const setupNodeIndex = stepIndex(
      buildSteps,
      (step) => step.uses === 'actions/setup-node@v4',
      'an actions/setup-node@v4 step',
    );
    const setupNode = buildSteps[setupNodeIndex];
    expect(setupNode?.with?.['node-version']).toBe(24);
    expect(setupNode?.with?.['cache']).toBe('npm');

    const installIndex = stepIndex(
      buildSteps,
      (step) => step.run === 'npm ci',
      'an npm ci install step',
    );
    expect(installIndex).toBeGreaterThan(setupNodeIndex);
  });

  it('builds with PAGES_BASE_PATH=/playground/ through the existing npm script', () => {
    const buildScript = scripts['build'];
    expect(buildScript).toBeTypeOf('string');
    expect(buildScript).toContain('vite build');

    const installIndex = stepIndex(
      buildSteps,
      (step) => step.run === 'npm ci',
      'an npm ci install step',
    );
    const buildIndex = stepIndex(
      buildSteps,
      (step) => step.run === BUILD_COMMAND,
      `the build command ${BUILD_COMMAND}`,
    );
    expect(buildIndex).toBeGreaterThan(installIndex);

    // "No new bundler configuration": the workflow must call the repository
    // script instead of passing its own Vite flags.
    expect(workflow?.jobs?.['build']?.steps?.[buildIndex]?.run).not.toContain('--base');
  });

  it('validates the built dist against /playground/ before uploading it', () => {
    const buildIndex = stepIndex(
      buildSteps,
      (step) => step.run === BUILD_COMMAND,
      `the build command ${BUILD_COMMAND}`,
    );
    const checkIndex = stepIndex(
      buildSteps,
      (step) => step.run === CHECK_COMMAND,
      `the deployability check ${CHECK_COMMAND}`,
    );
    expect(checkIndex).toBeGreaterThan(buildIndex);

    const uploadIndex = stepIndex(
      buildSteps,
      (step) => step.uses === 'actions/upload-pages-artifact@v3',
      'an actions/upload-pages-artifact@v3 step',
    );
    expect(uploadIndex).toBeGreaterThan(checkIndex);

    const upload = buildSteps[uploadIndex];
    expect(upload?.with?.['path']).toBe('dist');
  });

  it('deploys the uploaded artifact with the official Pages deploy action', () => {
    expect(deployJob?.needs).toBe('build');
    const deployIndex = stepIndex(
      deploySteps,
      (step) => step.uses === 'actions/deploy-pages@v4',
      'an actions/deploy-pages@v4 step',
    );
    expect(deploySteps[deployIndex]?.id).toBe('deployment');
    expect(deployJob?.environment?.name).toBe('github-pages');
    expect(deployJob?.environment?.url).toContain(
      'steps.deployment.outputs.page_url',
    );
  });

  it('fails the workflow whenever any step fails', () => {
    // A failed build, check, upload or deploy must turn the run red: no step
    // may opt out with continue-on-error or be conditionally skipped.
    expect(WORKFLOW_SOURCE).not.toContain('continue-on-error');

    const jobs = Object.entries(workflow?.jobs ?? {});
    expect(jobs.length).toBeGreaterThan(0);
    for (const [jobName, job] of jobs) {
      expect(job.if, `${jobName} must not be conditional`).toBeUndefined();
      expect(
        job['continue-on-error'],
        `${jobName} must not ignore a failing step`,
      ).toBeUndefined();

      for (const step of job.steps ?? []) {
        const label = step.name ?? step.uses ?? 'unnamed step';
        expect(step.if, `${label} must not be conditionally skipped`).toBeUndefined();
        expect(
          step['continue-on-error'],
          `${label} must not ignore a failure`,
        ).toBeUndefined();

        for (const line of (step.run ?? '').split('\n')) {
          expect(line).not.toMatch(/\|\|\s*(?:true|exit\s+0)\b/);
          expect(line.trim()).not.toBe('set +e');
        }
      }
    }

    // A failed build still runs the deploy job in a fresh runner if it is not
    // gated behind a successful build.
    expect(workflow?.jobs?.['deploy']?.needs).toBe('build');
  });

  it('does not simulate the manual Settings → Pages → Source step', () => {
    // Choosing "GitHub Actions" in the repository settings is #admin's manual
    // step; `enablement` is how a workflow would try to do it instead.
    expect(WORKFLOW_SOURCE).not.toContain('enablement');
  });
});
