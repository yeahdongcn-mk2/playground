export interface ProductTreeDigest {
  sha256: string;
  files: string[];
}

export const PRODUCT_TREE_ROOTS: readonly string[];
export const BASELINE_PRODUCT_COMMIT: string;
export const AFTER_PRODUCT_COMMIT: string;
export const BASELINE_PRODUCT_TREE_SHA256: string;
export const AFTER_PRODUCT_TREE_SHA256: string;

export function computeProductTreeDigest(root: string): ProductTreeDigest;
export function assertProductTree(
  root: string,
  expected: string,
  label: string,
): string;
export function assertRecordedAfterCommit(value: string | null): string;
