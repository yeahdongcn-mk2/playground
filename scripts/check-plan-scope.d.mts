export interface ParsedPlanScopeArgs {
  help: boolean;
  path: string;
}

export interface PlanScopeValidation {
  problems: string[];
  hints: string[];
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
export function validatePlan(plan: unknown): PlanScopeValidation;
export function main(argv?: readonly string[]): number;
