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

export const NON_IMMUTABLE_REF_REASON: string;

export function isImmutablePrEvidenceRef(ref: string): boolean;
export function parsePrEvidenceLinks(body: string): PrEvidenceLink[];
export function findPrEvidenceLinkIssues(body: string): PrEvidenceLinkIssue[];
