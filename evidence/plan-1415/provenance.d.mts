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

export interface ComputeProductTreeDigestOptions {
  /** Command appended to the missing-tree error, for example a `git archive | tar -x` restore. */
  readonly prepareCommand?: string;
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
  readonly beforeRoot: string;
  readonly afterRoot: string;
  readonly beforeActual?: ProductTreeDigest;
  readonly afterActual?: ProductTreeDigest;
}

export interface ProductTreesDigest {
  readonly before: string;
  readonly after: string;
}

export const PRODUCT_TREE_ROOTS: readonly string[];
export const BEFORE_PRODUCT_COMMIT: string;
export const AFTER_PRODUCT_COMMIT: string;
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
export const SETTLEMENT_GAME_VIEWS: Readonly<
  Record<
    'snake' | 'tetris' | '2048' | 'breakout' | 'minesweeper' | 'zhen-sha',
    string
  >
>;
export const BEFORE_PRODUCT_TREE: ProductTree;
export const AFTER_PRODUCT_TREE: ProductTree;

export function digestProductTreeFiles(
  files: Readonly<Record<string, string>>,
): string;
export function computeProductTreeDigest(
  root: string,
  options?: ComputeProductTreeDigestOptions,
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
  input: AssertProductTreesInput,
): ProductTreesDigest;
export function assertPhaseMarkers(root: string, phase: string): void;
