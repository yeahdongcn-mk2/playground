export type AcceptanceGateEnabledBy = 'default' | 'e2e' | 'remote';

export type AcceptanceGateId =
  | 'pre-commit'
  | 'pr-evidence-links'
  | 'typecheck'
  | 'lint'
  | 'test:unit'
  | 'verify:doc-counts'
  | 'verify:screenshots:doc-dims'
  | 'verify:screenshots:sha256'
  | 'build'
  | 'check:pages-build'
  | 'check:pwa'
  | 'check:budget'
  | 'check:budget-docs'
  | 'check:score-baseline'
  | 'score'
  | 'test:e2e'
  | 'check:e2e-flakes'
  | 'webkit-narrow-smoke';

export type AcceptanceGateRemoteJob = 'verify' | 'pr-evidence-links';

export interface AcceptanceGate {
  readonly id: AcceptanceGateId;
  /** ci.yml job that owns this gate; only `verify` gates share a step order. */
  readonly remoteJob: AcceptanceGateRemoteJob;
  /** `name` of the `run` step inside `remoteJob`. */
  readonly remoteStep: string;
  readonly localStep: string | null;
  readonly enabledBy: AcceptanceGateEnabledBy;
  readonly autoExempt: boolean;
  readonly remoteOnlyReason: string | null;
  readonly aliases: readonly string[];
}

export interface AcceptanceExemption {
  readonly gate: AcceptanceGateId;
  readonly taskId: string;
  readonly raw: string;
}

export interface ParseAcceptanceGatesOptions {
  /** Reject an exemption delegated to the task itself. */
  selfTaskId?: string | null;
  /** Reject an exemption whose assignee is not one of these plan task ids. */
  taskIds?: Iterable<string> | null;
}

export interface AcceptanceGateResult {
  /** Gate ids covered by the full container entry or individual verify commands. */
  readonly covered: readonly AcceptanceGateId[];
  /** Required gate ids neither covered nor explicitly exempted. */
  readonly missing: readonly AcceptanceGateId[];
  /** Valid parsed exemption declarations. */
  readonly exemptions: readonly AcceptanceExemption[];
  /** Exemption syntax, gate-name and assignee errors. */
  readonly errors: readonly string[];
  /** Targeted test commands that do not satisfy the full `test:unit` gate. */
  readonly directedTests: readonly string[];
  /** Remote-only gate ids that are automatically exempt locally. */
  readonly automaticExemptions: readonly AcceptanceGateId[];
  /** Recognized full local entry kind, or null when absent. */
  readonly fullGate: 'default' | 'e2e' | null;
  /** True when no required gate is missing and no error was reported. */
  readonly ok: boolean;
}

export const FULL_GATE_COMMAND: string;
export const FULL_GATE_COMMAND_DEFAULT: string;
export const EXEMPTION_SYNTAX: string;
export const EXEMPTION_EXAMPLE: string;
export const ACCEPTANCE_GATES: readonly AcceptanceGate[];
export const GATE_IDS: readonly AcceptanceGateId[];
export const REMOTE_ONLY_GATE_IDS: readonly AcceptanceGateId[];
export const VERIFY_PREPARATION_STEPS: readonly string[];
export const LOCAL_PREPARATION_STEPS: readonly string[];
export const LOCAL_ONLY_STEPS: readonly string[];

export function parseAcceptanceGates(
  acceptance: string,
  options?: ParseAcceptanceGatesOptions,
): AcceptanceGateResult;
