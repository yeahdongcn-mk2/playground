export interface ParsedPlanScopeArgs {
  help: boolean;
  path: string;
}

export interface PlanScopeValidation {
  problems: string[];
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
export function validatePlan(
  plan: unknown,
  options?: ValidatePlanOptions,
): PlanScopeValidation;
export function main(argv?: readonly string[]): number;
