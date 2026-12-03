import type { spawnSync } from 'node:child_process';

export type ReclaimLogger = {
  log?: (...args: unknown[]) => void;
  error?: (...args: unknown[]) => void;
};

export interface ParsedReclaimArgs {
  root: string;
  dryRun: boolean;
}

export interface ReclaimRootProbes {
  root: string;
  home?: string;
  repoRoot?: string;
  exists?: (path: string) => boolean;
  readdir?: (path: string) => string[];
  stat?: (path: string) => { isDirectory(): boolean };
  lstat?: (path: string) => { isSymbolicLink(): boolean };
  realpath?: (path: string) => string;
}

export interface BuildReclaimCommandOptions {
  uid: number;
  gid: number;
}

export interface ReclaimRootOwnedOptions {
  root: string;
  dryRun?: boolean;
  uid?: number;
  gid?: number;
  home?: string;
  repoRoot?: string;
  findOwnedPaths?: (root: string) => string[];
  runContainer?: (args: readonly string[]) => void;
  logger?: ReclaimLogger;
}

export interface ReclaimJournal {
  root: string;
  dryRun: boolean;
  before: string[];
  after: string[];
  exitCode: number;
  command: string[] | null;
}

export interface ReclaimDependencies {
  env?: NodeJS.ProcessEnv;
  uid?: number;
  gid?: number;
  home?: string;
  repoRoot?: string;
  findOwnedPaths?: (root: string) => string[];
  runContainer?: (args: readonly string[]) => void;
  logger?: ReclaimLogger;
}

export const DEFAULT_WORK_ROOT_SEGMENTS: readonly string[];

export class ReclaimRootError extends Error {}
export class ReclaimToolError extends Error {}

export function reclaimHome(env?: NodeJS.ProcessEnv): string;
export function defaultReclaimRoot(env?: NodeJS.ProcessEnv): string;
export function parseReclaimArgs(
  argv?: readonly string[],
  options?: { env?: NodeJS.ProcessEnv },
): ParsedReclaimArgs;
export function assertReclaimableRoot(options: ReclaimRootProbes): string;
export function listRootOwned(
  root: string,
  options?: { spawnSync?: typeof spawnSync },
): string[];
export function buildReclaimCommand(options: BuildReclaimCommandOptions): string[];
export function runDockerContainer(
  args: readonly string[],
  options?: { spawnSync?: typeof spawnSync },
): void;
export function reclaimRootOwned(
  options?: ReclaimRootOwnedOptions,
): ReclaimJournal;
export function main(
  argv?: readonly string[],
  dependencies?: ReclaimDependencies,
): number;
