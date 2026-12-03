import type { lstatSync, readlinkSync } from 'node:fs';

export type WorktreeDepsAction = 'install-cache' | 'link' | 'reuse' | 'refuse';

export interface WorktreeDepsPlanOptions {
  /** The generated worktree that needs node_modules. */
  repoRoot: string;
  /** Shared parent directory holding `.node_modules-cache`. */
  workRoot: string;
  /** Hash of the worktree's package-lock.json; one cache per hash. */
  lockHash: string;
  existsSync?: (path: string) => boolean;
  lstatSync?: typeof lstatSync;
  readlinkSync?: typeof readlinkSync;
}

export interface WorktreeDepsPlan {
  action: WorktreeDepsAction;
  /** `<workRoot>/.node_modules-cache/<lockHash>/node_modules`. */
  cacheDir: string;
  /** `<repoRoot>/node_modules`. */
  nodeModulesPath: string;
  reason: string;
}

export const WORKTREE_CACHE_DIRECTORY: string;
export const GENERATED_WORKTREE_PATTERN: RegExp;

export function worktreeDepsPlan(
  options: WorktreeDepsPlanOptions,
): WorktreeDepsPlan;
