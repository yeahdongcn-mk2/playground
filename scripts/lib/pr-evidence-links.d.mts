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

export const NON_IMMUTABLE_REF_REASON: string;

export function isImmutablePrEvidenceRef(ref: string): boolean;
export function parsePrEvidenceLinks(body: string): PrEvidenceLink[];
export function findPrEvidenceLinkIssues(body: string): PrEvidenceLinkIssue[];
export function validatePrEvidenceLinks(
  body: string,
  context: PrEvidenceValidationContext,
): PrEvidenceValidationResult;
