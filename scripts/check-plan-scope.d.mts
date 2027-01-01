export interface ParsedPlanScopeArgs {
  help: boolean;
  path: string;
}

export interface PlanScopeValidation {
  /**
   * Rule violations: structural and dependency errors, acceptance commands
   * missing required CI `verify` gates (or invalid/self/nonexistent
   * exemptions), generated-artifact scope coverage and sibling `.d.mts`
   * declaration coverage.
   */
  problems: string[];
  /**
   * Informational notes, such as `commit=never` generated unit-test counts,
   * budget documents and score-baseline bytes.
   */
  hints: string[];
}

export interface ValidatePlanOptions {
  /** Repository root for the default file probe; defaults to process.cwd(). */
  repoRoot?: string;
  /** Custom existence probe for a repo-relative path (with `/` separators). */
  fileExists?: (relativePath: string) => boolean;
}

export const DEFAULT_PLAN_PATH: string;
export const MIN_TASKS: number;
export const MAX_TASKS: number;
export const USAGE: string;

export class PlanScopeError extends Error {
  constructor(message: string);
}

export class PlanScopeUsageError extends PlanScopeError {
  constructor(message: string);
}

export class PlanScopeIoError extends PlanScopeError {
  constructor(message: string);
}

export function parseArgs(argv: readonly string[]): ParsedPlanScopeArgs;
export function readPlan(planPath: string): unknown;
/**
 * Validate a parsed plan. In addition to the structural, dependency,
 * generated-artifact and sibling `.d.mts` rules, each task's `acceptance` is
 * parsed with `parseAcceptanceGates` from `./lib/plan-acceptance-gate.mjs`: it
 * must cover every required gate of `.github/workflows/ci.yml`'s `verify` job
 * (for example via `npm run ci:container -- --e2e`) or delegate a missing gate
 * to an existing non-self task with `豁免 <门禁项>（由 <task-id> 承接）`.
 * Targeted test commands do not satisfy the full `test:unit` gate, and
 * remote-only gates are exempt automatically. A covered full `test:unit` gate
 * (including `npx vitest run` or `npm test`) forces every hit
 * `commit=with-change` artifact to be self-covered, just like the literal
 * `test:unit` token. `check:budget-docs` and `check:score-baseline` remain
 * required verify gates, but their artifacts are `commit=never`, so those
 * commands no longer force scope coverage.
 */
export function validatePlan(
  plan: unknown,
  options?: ValidatePlanOptions,
): PlanScopeValidation;
export function main(argv?: readonly string[]): number;
