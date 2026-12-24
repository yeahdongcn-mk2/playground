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

export interface ProductTreeAssertOptions {
  readonly actual?: ProductTreeDigest;
  readonly prepareCommand?: string;
  readonly label?: string;
  readonly recovery?: string;
}

export interface AssertProductTreesInput {
  readonly beforeRoot: string;
  readonly afterRoot: string;
  readonly beforeActual?: ProductTreeDigest;
  readonly afterActual?: ProductTreeDigest;
}

export const PRODUCT_TREE_ROOTS: readonly string[];
export const BEFORE_PRODUCT_COMMIT: string;
export const AFTER_PRODUCT_COMMIT: string;
export const AFTER_PATCH: string;
export const AFTER_PATCH_SHA256: string;
export const BEFORE_PRODUCT_SHORT: string;
export const AFTER_PRODUCT_SHORT: string;
export const BEFORE_PRODUCT_TREE_MANIFEST_PATH: string;
export const AFTER_PRODUCT_TREE_MANIFEST_PATH: string;
export const BEFORE_PRODUCT_TREE_FILES: Readonly<Record<string, string>>;
export const AFTER_PRODUCT_TREE_FILES: Readonly<Record<string, string>>;
export const BEFORE_PRODUCT_TREE_SHA256: string;
export const AFTER_PRODUCT_TREE_SHA256: string;
export const BEFORE_FILE_COUNT: number;
export const AFTER_FILE_COUNT: number;
export const BEFORE_PRODUCT_TREE: ProductTree;
export const AFTER_PRODUCT_TREE: ProductTree;

export function digestProductTreeFiles(
  files: Readonly<Record<string, string>>,
): string;
export function computeProductTreeDigest(
  root: string,
  options?: { readonly prepareCommand?: string },
): ProductTreeDigest;
export function diffProductTree(
  expected: Readonly<Record<string, string>>,
  actual: Readonly<Record<string, string>>,
): ProductTreeDiff;
export function assertBeforeProductTree(
  root: string,
  expected?: ProductTree,
  options?: ProductTreeAssertOptions,
): string;
export function assertAfterProductTree(
  root: string,
  expected?: ProductTree,
  options?: ProductTreeAssertOptions,
): string;
export function assertProductTrees(
  input?: AssertProductTreesInput,
): { readonly before: string | null; readonly after: string | null };
export function assertPhaseMarkers(root: string, phase: string): void;
