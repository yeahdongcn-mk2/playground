export interface ProductTreeDigest {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

export interface ProductTree {
  readonly sha256: string;
  readonly files?: Readonly<Record<string, string>> | null;
}

export interface ProductTreeManifest {
  readonly commit: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
  readonly files: Readonly<Record<string, string>>;
}

export interface ProductTreeDiff {
  readonly added: string[];
  readonly removed: string[];
  readonly modified: string[];
}

export interface ComputeProductTreeDigestOptions {
  /** Command appended to the missing-tree error, for example a `git archive | tar -x` restore. */
  prepareCommand?: string;
}

export interface CreateProductTreeManifestOptions extends ComputeProductTreeDigestOptions {
  /** Already-computed digest, so the caller does not hash the tree twice. */
  actual?: ProductTreeDigest;
}

export interface AssertProductTreeOptions extends CreateProductTreeManifestOptions {
  /** Human-readable name of the pinned tree used in the drift error. */
  label?: string;
  /** Pinned commit, used to build the default restore command. */
  commit?: string;
  /** Explicit restore instruction appended to the drift error. */
  recovery?: string;
}

export interface ReadProductTreeManifestOptions {
  /** Require the manifest to record exactly this commit. */
  expectedCommit?: string;
  /** Require the manifest to record exactly this aggregate digest. */
  expectedSha256?: string;
  /** Human-readable label used in validation errors (default: the path). */
  label?: string;
}

export interface EnsureProductTreeManifestOptions extends ComputeProductTreeDigestOptions {
  /** Product commit the prepared tree is fingerprinted under. */
  commit: string;
  /**
   * Regenerate the manifest when its recorded commit differs from `commit`,
   * for example after an explicit `--after-commit <new head>`.
   */
  refreshOnCommitChange?: boolean;
  /** Human-readable name of the pinned tree used in the drift error. */
  label?: string;
  /** Explicit restore instruction appended to the drift error. */
  recovery?: string;
}

export interface AssertRecordedCommitOptions {
  /** CLI flag named in the error, for example `--after-commit`. */
  flag?: string;
  /** Noun phrase for the pinned commit in the mismatch error. */
  label?: string;
}

export interface RunProductTreeProvenanceCliOptions {
  /** Error prefix, usually the CLI file name. */
  name?: string;
}

export const BUILD_SCRIPT_ROOTS: readonly string[];
export const PRODUCT_TREE_ROOTS: readonly string[];
export const PRODUCT_TREE_SHA256_PATTERN: RegExp;
export const PRODUCT_TREE_COMMIT_PATTERN: RegExp;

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
export function assertProductTree(
  root: string,
  expected: string | ProductTree,
  options?: AssertProductTreeOptions,
): string;
export function readProductTreeManifest(
  path: string,
  options?: ReadProductTreeManifestOptions,
): ProductTreeManifest;
export function createProductTreeManifest(
  root: string,
  commit: string,
  options?: CreateProductTreeManifestOptions,
): ProductTreeManifest;
export function ensureProductTreeManifest(
  root: string,
  manifestPath: string,
  options: EnsureProductTreeManifestOptions,
): ProductTreeManifest;
export function assertRecordedCommit(
  value: string | null | undefined,
  expectedCommit: string,
  options?: AssertRecordedCommitOptions,
): string;
export function runProductTreeProvenanceCli(
  argv: readonly string[],
  options?: RunProductTreeProvenanceCliOptions,
): number;
