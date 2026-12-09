export interface ProductTreeDigest {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

export interface ProductTree {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

export interface ProductTreeDiff {
  readonly added: string[];
  readonly removed: string[];
  readonly modified: string[];
}

export const PRODUCT_TREE_ROOTS: readonly string[];
export const AFTER_PRODUCT_COMMIT: string;
export const AFTER_PRODUCT_TREE_MANIFEST_PATH: string;
export const AFTER_PRODUCT_TREE_FILES: Readonly<Record<string, string>>;
export const AFTER_PRODUCT_TREE_SHA256: string;
export const AFTER_PRODUCT_TREE: ProductTree;

export function digestProductTreeFiles(
  files: Readonly<Record<string, string>>,
): string;
export function computeProductTreeDigest(root: string): ProductTreeDigest;
export function diffProductTree(
  expected: Readonly<Record<string, string>>,
  actual: Readonly<Record<string, string>>,
): ProductTreeDiff;
export function assertProductTree(root: string, expected?: ProductTree): string;
export function assertProductTreeSnapshot(
  root: string,
  actual: ProductTreeDigest,
  expected?: ProductTree,
): string;
export function assertRecordedAfterCommit(
  value: string | null | undefined,
): string;
