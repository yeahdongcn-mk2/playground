import type { ContainerMount } from './container-run.mjs';

export interface PreCommitManifestFile {
  readonly path: string;
  readonly sha256: string;
}

export interface PreCommitManifest {
  readonly preCommitVersion: string;
  readonly files: readonly PreCommitManifestFile[];
}

export type PreCommitReadFile = (
  path: string,
  encoding?: 'utf8',
) => string | Buffer;

export interface ParsePreCommitManifestOptions {
  expectedVersion?: string;
  /** Prefix used in error messages; callers may pass the manifest path. */
  label?: string;
}

export interface PreCommitManifestOptions {
  /** Host directory containing manifest.json, get-pip.py and wheelhouse/. */
  sourceDir?: string;
  expectedVersion?: string;
  readFile?: PreCommitReadFile;
}

export interface VerifiedPreCommitFile extends PreCommitManifestFile {
  readonly hostPath: string;
}

export interface VerifiedPreCommitSource {
  readonly manifest: PreCommitManifest;
  readonly manifestPath: string;
  readonly sourceDir: string;
  readonly files: readonly VerifiedPreCommitFile[];
}

export interface ResolvePreCommitSourceOptions {
  repoRoot?: string;
  env?: Readonly<Record<string, string | undefined>>;
  /** Explicit override; takes precedence over CI_PRE_COMMIT_SOURCE_DIR. */
  sourceDir?: string | null;
}

export interface PreCommitSource {
  /** Absolute host path of the offline source directory. */
  readonly hostPath: string;
  /** Path the container reads (under /work inside the repo, or hostPath). */
  readonly containerPath: string;
  readonly inRepo: boolean;
  readonly relativePath: string | null;
  /** Read-only bind mount for an outside-repo source; null when in repo. */
  readonly mount: ContainerMount | null;
  readonly fromEnv: boolean;
}

export interface BuildPreCommitInstallCommandOptions {
  /** Container path of the offline source directory. */
  sourceDir?: string;
  /** Container user-install prefix; defaults to /tmp/.local. */
  prefix?: string;
  /** Python interpreter; defaults to /usr/bin/python3. */
  python?: string;
}

export const PRE_COMMIT_VERSION: string;
export const PRE_COMMIT_ASSET_DIR: string;
export const CI_PRE_COMMIT_SOURCE_DIR: string;
export const PRE_COMMIT_MANIFEST_FILENAME: string;
export const PRE_COMMIT_INSTALL_FAILURE_MESSAGE: string;

export class PreCommitBootstrapError extends Error {
  constructor(message: string);
}

export function validatePreCommitManifest(
  value: unknown,
  options?: ParsePreCommitManifestOptions,
): PreCommitManifest;
export function parsePreCommitManifest(
  text: string,
  options?: ParsePreCommitManifestOptions,
): PreCommitManifest;
export function readPreCommitManifest(
  options?: PreCommitManifestOptions,
): PreCommitManifest;
export function verifyPreCommitSource(
  options?: PreCommitManifestOptions,
): VerifiedPreCommitSource;
export function resolvePreCommitSource(
  options?: ResolvePreCommitSourceOptions,
): PreCommitSource;
export function buildPreCommitInstallCommand(
  options?: BuildPreCommitInstallCommandOptions,
): string;
