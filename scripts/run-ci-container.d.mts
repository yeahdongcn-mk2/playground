import type { ContainerMount } from './lib/container-run.mjs';

/** One dispatch-able CI step; `install` has no npm script. */
export const CI_STEPS: Readonly<Record<string, string | null>>;
/** Canonical step names in execution order. */
export const CI_STEP_NAMES: readonly string[];
/**
 * Default requested steps in canonical order, before prerequisite preparation
 * steps are expanded and before the optional e2e step. `resolveCiSteps()` is
 * the full sequence a run executes.
 */
export const CI_DEFAULT_STEP_NAMES: readonly string[];
/** The step `--e2e` appends. */
export const CI_E2E_STEP: string;
/** Short spellings accepted by `--steps`. */
export const CI_STEP_ALIASES: Readonly<Record<string, string>>;
export const CI_USAGE: string;

export interface CiArgs {
  readonly e2e: boolean;
  readonly dryRun: boolean;
  /** Steps named by `--steps`, or null when the flag was not used. */
  readonly steps: readonly string[] | null;
}

export interface CiCallerIdentity {
  readonly uid: number;
  readonly gid: number;
}

export interface ResolveCiStepsOptions {
  e2e?: boolean;
  /** Null or omitted means the default sequence. */
  steps?: readonly string[] | null;
}

export function parseCiArgs(argv?: readonly string[]): CiArgs;
export function resolveCiSteps(options?: ResolveCiStepsOptions): string[];

export function currentCallerIdentity(options?: {
  getuid?: (() => number) | undefined;
  getgid?: (() => number) | undefined;
}): CiCallerIdentity;

export interface PackageLockHashOptions {
  repoRoot?: string;
  readFile?: (path: string) => Buffer | string;
}

export function packageLockHash(options?: PackageLockHashOptions): string;

export interface CiInnerScriptOptions {
  /** sha256 of package-lock.json; required when the install step runs. */
  lockHash?: string | null;
  workdir?: string;
  /** Container path of the verified offline pre-commit source. */
  preCommitSourceDir?: string;
}

export function ciInnerScript(
  steps: readonly string[],
  options?: CiInnerScriptOptions,
): string;

export interface BuildCiDockerArgsOptions {
  repoRoot: string;
  steps: readonly string[];
  uid: number;
  gid: number;
  lockHash?: string | null;
  /** Extra read-only binds; git common dir and outside-repo pre-commit source. */
  mounts?: readonly ContainerMount[];
  /** Container path of the verified offline pre-commit source. */
  preCommitSourceDir?: string;
}

export function buildCiDockerArgs(options: BuildCiDockerArgsOptions): string[];
export function formatCiCommand(command: string, args: readonly string[]): string;

export interface GitCommonDirResolution {
  /** Absolute host path of the git common dir, or null when unresolvable. */
  readonly commonDir: string | null;
  /** Last readable failure detail when `commonDir` is null. */
  readonly error: string | null;
}

export interface ResolveGitCommonDirOptions {
  repoRoot: string;
  spawnSync?: CiSpawnSync;
  readFile?: (path: string) => Buffer | string;
}

export function resolveGitCommonDir(
  options: ResolveGitCommonDirOptions,
): GitCommonDirResolution;

export interface ResolveGitMountsOptions extends ResolveGitCommonDirOptions {
  logger?: CiLogger;
}

export function resolveGitMounts(
  options: ResolveGitMountsOptions,
): ContainerMount[];

/** Minimal child surface the entry listens to; a real ChildProcess fits. */
export interface CiSpawnChild {
  once(
    event: 'exit',
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
}

export type CiSpawn = (
  command: string,
  args: readonly string[],
  options: { readonly stdio: 'inherit' },
) => CiSpawnChild;

export interface CiSpawnSyncResult {
  readonly status?: number | null;
  readonly stdout?: string | Buffer | null;
  readonly stderr?: string | Buffer | null;
  readonly error?: NodeJS.ErrnoException;
}

export type CiSpawnSync = (
  command: string,
  args: readonly string[],
  options?: { readonly encoding?: 'utf8'; readonly stdio?: 'inherit' },
) => CiSpawnSyncResult;

export interface CiLogger {
  log(...args: unknown[]): unknown;
  /** Optional warning sink; the entry still runs when a logger omits it. */
  warn?(...args: unknown[]): unknown;
}

export interface RunCiContainerOptions {
  argv?: readonly string[];
  repoRoot?: string;
  /** Environment used to resolve CI_PRE_COMMIT_SOURCE_DIR; defaults to process.env. */
  env?: Readonly<Record<string, string | undefined>>;
  spawn?: CiSpawn;
  spawnSync?: CiSpawnSync;
  getuid?: (() => number) | undefined;
  getgid?: (() => number) | undefined;
  readFile?: (path: string) => Buffer | string;
  logger?: CiLogger;
}

export function preflightDocker(options?: { spawnSync?: CiSpawnSync }): void;

export function assertPinnedImagePlatform(options?: {
  spawnSync?: CiSpawnSync;
  image?: string;
  platform?: string;
}): void;

export function runDockerContainer(options: {
  args: readonly string[];
  spawn?: CiSpawn;
}): Promise<number>;

export function runCiContainer(options?: RunCiContainerOptions): Promise<number>;
