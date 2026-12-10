export interface ProductTreeDigest {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

export interface ProductTree {
  readonly sha256: string;
  readonly files?: Readonly<Record<string, string>> | null;
}

export interface ProductTreeDiff {
  readonly added: string[];
  readonly removed: string[];
  readonly modified: string[];
}

export interface AssertProductTreeOptions {
  /** Already-computed digest, so the caller does not hash the tree twice. */
  actual?: ProductTreeDigest;
  /** Human-readable name of the pinned tree used in the drift error. */
  label?: string;
  /** Pinned commit, used to build the default restore command. */
  commit?: string;
  /** Explicit restore instruction appended to the drift error. */
  recovery?: string;
  /** Command appended to the missing-tree error. */
  prepareCommand?: string;
}

export interface AssertProductTreesOptions {
  /** Baseline archive root prepared by the capture and already extracted. */
  beforeRoot?: string;
  /** Checkout / archive root whose product tree the After build serves. */
  afterRoot?: string;
  /** Already-computed Before digest, so the tree is not hashed twice. */
  beforeActual?: ProductTreeDigest;
  /** Already-computed After digest, so the tree is not hashed twice. */
  afterActual?: ProductTreeDigest;
}

export interface AssertProductTreesResult {
  /** Aggregate sha256 of the Before tree, or `null` when its guard failed. */
  readonly before: string | null;
  /** Aggregate sha256 of the After tree, or `null` when its guard failed. */
  readonly after: string | null;
}

export interface RunProvenanceCliOptions {
  /** Error prefix, usually the CLI file name. */
  name?: string;
}

export const PRODUCT_TREE_ROOTS: readonly string[];
export const BEFORE_PRODUCT_COMMIT: string;
export const AFTER_PRODUCT_COMMIT: string;
export const BEFORE_PRODUCT_TREE_SHA256: string;
export const AFTER_PRODUCT_TREE_SHA256: string;
export const BEFORE_PRODUCT_TREE_FILE_COUNT: number;
export const AFTER_PRODUCT_TREE_FILE_COUNT: number;
export const BEFORE_PRODUCT_TREE_MANIFEST_PATH: string;
export const AFTER_PRODUCT_TREE_MANIFEST_PATH: string;
export const BEFORE_PRODUCT_TREE_FILES: Readonly<Record<string, string>>;
export const AFTER_PRODUCT_TREE_FILES: Readonly<Record<string, string>>;
export const BEFORE_PRODUCT_TREE: ProductTree;
export const AFTER_PRODUCT_TREE: ProductTree;

export function digestProductTreeFiles(
  files: Readonly<Record<string, string>>,
): string;
export function computeProductTreeDigest(
  root: string,
  options?: Pick<AssertProductTreeOptions, 'prepareCommand' | 'commit'>,
): ProductTreeDigest;
export function diffProductTree(
  expected: Readonly<Record<string, string>>,
  actual: Readonly<Record<string, string>>,
): ProductTreeDiff;
export function assertBeforeProductTree(
  root: string,
  expected?: ProductTree,
  options?: AssertProductTreeOptions,
): string;
export function assertAfterProductTree(
  root: string,
  expected?: ProductTree,
  options?: AssertProductTreeOptions,
): string;
export function assertProductTrees(
  options?: AssertProductTreesOptions,
): AssertProductTreesResult;
export function assertRecordedAfterCommit(
  value: string | null | undefined,
): string;
export function runProvenanceCli(
  argv: readonly string[],
  options?: RunProvenanceCliOptions,
): number;
