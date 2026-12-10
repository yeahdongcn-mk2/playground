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
  /** Already-computed digest, so the caller does not hash the tree twice. */
  readonly actual?: ProductTreeDigest;
  /** Command appended to the missing-tree error, for example a `git archive | tar -x` restore. */
  readonly prepareCommand?: string;
  /** Human-readable name of the pinned tree used in the drift error. */
  readonly label?: string;
  /** Explicit restore instruction appended to the drift error. */
  readonly recovery?: string;
}

export interface AssertProductTreesInput {
  readonly routeBeforeRoot: string;
  readonly focusBeforeRoot: string;
  readonly afterRoot: string;
  readonly routeBeforeActual?: ProductTreeDigest;
  readonly focusBeforeActual?: ProductTreeDigest;
  readonly afterActual?: ProductTreeDigest;
}

export interface ProductTreesDigest {
  readonly beforeRoute: string;
  readonly beforeFocus: string;
  readonly after: string;
}

export const PRODUCT_TREE_ROOTS: readonly string[];
export const ROUTE_BEFORE_PRODUCT_COMMIT: string;
export const FOCUS_BEFORE_PRODUCT_COMMIT: string;
export const AFTER_PRODUCT_COMMIT: string;
export const ROUTE_BEFORE_PRODUCT_TREE_MANIFEST_PATH: string;
export const FOCUS_BEFORE_PRODUCT_TREE_MANIFEST_PATH: string;
export const AFTER_PRODUCT_TREE_MANIFEST_PATH: string;
export const ROUTE_BEFORE_PRODUCT_TREE_FILES: Readonly<
  Record<string, string>
>;
export const FOCUS_BEFORE_PRODUCT_TREE_FILES: Readonly<
  Record<string, string>
>;
export const AFTER_PRODUCT_TREE_FILES: Readonly<Record<string, string>>;
export const ROUTE_BEFORE_PRODUCT_TREE_SHA256: string;
export const FOCUS_BEFORE_PRODUCT_TREE_SHA256: string;
export const AFTER_PRODUCT_TREE_SHA256: string;
export const ROUTE_BEFORE_PRODUCT_TREE: ProductTree;
export const FOCUS_BEFORE_PRODUCT_TREE: ProductTree;
export const AFTER_PRODUCT_TREE: ProductTree;

export function digestProductTreeFiles(
  files: Readonly<Record<string, string>>,
): string;
export function computeProductTreeDigest(root: string): ProductTreeDigest;
export function diffProductTree(
  expected: Readonly<Record<string, string>>,
  actual: Readonly<Record<string, string>>,
): ProductTreeDiff;
export function assertRouteBeforeProductTree(
  root: string,
  expected?: ProductTree,
  options?: ProductTreeAssertOptions,
): string;
export function assertFocusBeforeProductTree(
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
): ProductTreesDigest;
export function assertRecordedAfterCommit(
  value: string | null | undefined,
): string;
