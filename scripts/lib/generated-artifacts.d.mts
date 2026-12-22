export type GeneratedArtifactCommit = 'never' | 'with-change';

export type GeneratedArtifactScopeCoverage = 'self' | 'self-or-downstream';

export type GeneratedArtifactKind =
  | 'doc-counts'
  | 'e2e-counts'
  | 'budget-docs'
  | 'baseline-bytes'
  | 'size-snapshot';

export interface GeneratedArtifact {
  readonly id: string;
  readonly kind: GeneratedArtifactKind;
  readonly commit: GeneratedArtifactCommit;
  readonly scopeCoverage: GeneratedArtifactScopeCoverage;
  readonly paths: readonly string[];
  readonly triggers: readonly string[];
  readonly updateCommands: readonly string[];
  readonly verifyScripts: readonly string[];
  readonly note: string;
}

export interface AcceptanceSelfCoverageCheck {
  readonly token: string;
  readonly artifactIds: readonly string[] | null;
}

export const ARTIFACT_COMMIT_MODES: readonly GeneratedArtifactCommit[];
export const ARTIFACT_SCOPE_COVERAGES: readonly GeneratedArtifactScopeCoverage[];
export const ARTIFACT_KINDS: readonly GeneratedArtifactKind[];
export const ACCEPTANCE_SELF_COVERAGE_CHECKS: readonly AcceptanceSelfCoverageCheck[];
export const GENERATED_ARTIFACTS: readonly GeneratedArtifact[];

export class GeneratedArtifactsError extends Error {
  constructor(message: string);
}

export function generatedArtifactPaths(): string[];
export function artifactsAffectedByScope(scopeEntries: readonly string[]): GeneratedArtifact[];
export function acceptanceSelfCoverageChecks(acceptance: string): string[];
export function acceptanceRequiresSelfCoverage(
  acceptance: string,
  artifact: GeneratedArtifact,
): boolean;
export function isGeneratedArtifactPath(filePath: string): boolean;
export function scopeCoversPath(scopeEntries: readonly string[], filePath: string): boolean;
