import type { WorktreeDepsPlan } from './lib/worktree-deps.mjs';

/** Absolute directories the shared cache needs. */
export interface WorktreeDepsPaths {
  /** The generated worktree that gets the linked `node_modules`. */
  repoRoot: string;
  /** Parent holding `.node_modules-cache`. */
  workRoot: string;
  /** `<workRoot>/.node_modules-cache`. */
  cacheRoot: string;
}

/** What one invocation should do. */
export type WorktreeDepsMode = 'run' | 'status' | 'dry-run' | 'prune' | 'help';

export interface ParsedWorktreeDepsArgs {
  mode: WorktreeDepsMode;
  repoRoot: string;
  workRoot: string;
  /** True when `--dry-run` was passed (read-only plan or prune). */
  dryRun: boolean;
}

/** The marker this script writes inside a linked `node_modules`. */
export interface WorktreeDepsMarker {
  lockHash: string;
}

/** Minimal writable stream the CLI reports through. */
export interface WorktreeDepsOutput {
  write(data: string): unknown;
}

export interface WorktreeDepsIo {
  stdout?: WorktreeDepsOutput;
  stderr?: WorktreeDepsOutput;
}

export const WORKTREE_DEPS_GENERATOR: string;
export const WORKTREE_DEPS_MARKER: string;
export const WORKTREE_DEPS_CACHE_MARKER: string;

export function resolveWorktreeDepsPaths(options?: {
  repoRoot?: string;
  workRoot?: string;
}): WorktreeDepsPaths;

export function hashLockfile(lockfileText: string): string;

export function readLockHash(repoRoot: string): string;

export function readWorktreeMarker(
  nodeModulesPath: string,
): WorktreeDepsMarker | null;

export function planWorktreeDeps(options: {
  repoRoot: string;
  workRoot: string;
  /** SHA-256 of package-lock.json; must be a single safe path segment. */
  lockHash: string;
}): WorktreeDepsPlan;

export function parseWorktreeDepsArgs(
  argv: readonly string[],
  cwd?: string,
): ParsedWorktreeDepsArgs;

export function main(
  argv?: readonly string[],
  io?: WorktreeDepsIo,
): Promise<number>;
