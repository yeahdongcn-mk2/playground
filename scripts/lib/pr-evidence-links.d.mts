export type PrEvidenceLinkKind = 'blob' | 'raw';

export interface PrEvidenceLink {
  readonly url: string;
  readonly owner: string;
  readonly repo: string;
  readonly kind: PrEvidenceLinkKind;
  readonly ref: string;
  readonly path: string;
  readonly immutable: boolean;
}

export interface PrEvidenceLinkIssue {
  readonly url: string;
  readonly ref: string;
  readonly reason: string;
}

export type PrEvidenceGroup = 'before' | 'after';

export type PrEvidenceChangedFileCategory =
  | 'ui'
  | 'evidence'
  | 'pure-rule'
  | 'test'
  | 'other';

export interface PrEvidenceMissingGroup {
  readonly group: PrEvidenceGroup;
  readonly reason: string;
}

export interface PrEvidenceValidationContext {
  readonly requiresEvidence?: boolean;
  readonly changedFiles?: readonly string[];
}

export interface PrEvidenceValidationResult {
  readonly ok: boolean;
  readonly requiresEvidence: boolean;
  readonly missing: PrEvidenceMissingGroup[];
  readonly issues: PrEvidenceLinkIssue[];
}

export interface PrEvidenceUrlProbe {
  readonly url: string;
  readonly ok: boolean;
  readonly status: number | null;
  readonly reason: string | null;
}

export interface PrEvidenceUrlProbeOptions {
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

export interface PrEvidencePlumbingSrcTestPair {
  readonly source: string;
  readonly test: string;
}

export const NON_IMMUTABLE_REF_REASON: string;
export const DEFAULT_PR_EVIDENCE_URL_TIMEOUT_MS: number;
export const PLUMBING_SRC_TEST_PAIRS: readonly PrEvidencePlumbingSrcTestPair[];

export function isImmutablePrEvidenceRef(ref: string): boolean;
export function parsePrEvidenceLinks(body: string): PrEvidenceLink[];
export function findPrEvidenceLinkIssues(body: string): PrEvidenceLinkIssue[];
export function classifyPrEvidenceChangedFile(
  file: string,
): PrEvidenceChangedFileCategory;
export function requiresPrEvidenceForChangedFiles(
  changedFiles: readonly string[],
): boolean;
export function findMissingPrEvidencePlumbingTests(
  changedFiles: readonly string[],
): string[];
export function validatePrEvidenceLinks(
  body: string,
  context: PrEvidenceValidationContext,
): PrEvidenceValidationResult;
export function probePrEvidenceUrl(
  url: string,
  options?: PrEvidenceUrlProbeOptions,
): Promise<PrEvidenceUrlProbe>;
export function probePrEvidenceUrls(
  urls: readonly string[],
  options?: PrEvidenceUrlProbeOptions,
): Promise<PrEvidenceUrlProbe[]>;
