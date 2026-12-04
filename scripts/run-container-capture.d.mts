import type { ChildProcess, SpawnOptions, spawnSync } from 'node:child_process';
import type { CaptureImage } from './lib/capture-env.mjs';

export interface PackageScripts {
  scripts?: Record<string, string>;
}

export interface RunContainerCaptureOptions {
  argv?: readonly string[];
  env?: Record<string, string | undefined>;
  spawn?: (
    command: string,
    args: readonly string[],
    options: SpawnOptions,
  ) => ChildProcess;
  spawnSync?: typeof spawnSync;
  readFile?: (path: string, encoding?: 'utf8') => string;
  existsSync?: (path: string) => boolean;
  repoRoot?: string;
  packagePath?: string;
  lockfilePath?: string;
  logDir?: string;
  ensureDependencies?: (options: {
    repoRoot: string;
    env: Record<string, string | undefined>;
    readFile: (path: string, encoding?: 'utf8') => string;
    existsSync: (path: string) => boolean;
  }) => Promise<boolean>;
  checkPort?: (port: number, host?: string) => Promise<void>;
  logger?: Pick<Console, 'log'>;
  now?: () => string;
  uid?: number;
  gid?: number;
}

export interface ParseContainerCaptureArgsOptions {
  scripts?: Record<string, string>;
  repoRoot?: string;
  existsSync?: (path: string) => boolean;
}

export interface ParsedContainerCaptureArgs {
  /** npm target name, or the normalized repository-relative capture script path. */
  target: string;
  passthrough: string[];
}

export interface EnsureCaptureImageOptions {
  spawnSync?: typeof spawnSync;
  repoRoot?: string;
  tag?: string;
  digest?: string;
  /** Capture target, used only to print the recapture command in platform errors. */
  target?: string;
  readFile?: (path: string, encoding?: 'utf8') => string;
}

export interface BuildDockerRunArgsOptions {
  target: string;
  passthrough?: readonly string[];
  repoRoot?: string;
  image: CaptureImage;
  containerImage?: string;
  imageTag?: string;
  imageDigest?: string;
  uid?: number;
  gid?: number;
  /**
   * Resolved runtime preview port. Omitted means the target script's declared
   * `previewPort`; an explicit `null` omits the container `PREVIEW_PORT` env.
   */
  previewPort?: number | null;
  /**
   * Declaration already resolved for this target. When supplied, it replaces
   * the resolver call so a caller that also needs the declared port does not
   * spawn the target script twice.
   */
  declaration?: ResolvedCaptureTargets;
  env?: Record<string, string | undefined>;
  scripts?: Record<string, string>;
  spawnSync?: typeof spawnSync;
  existsSync?: (path: string) => boolean;
}

export interface ResolveCaptureTargetsOptions {
  scripts?: Record<string, string>;
  spawnSync?: typeof spawnSync;
  repoRoot?: string;
  env?: Record<string, string | undefined>;
  existsSync?: (path: string) => boolean;
}

export interface ParsedCaptureScriptCommand {
  script: string;
  args: string[];
}

export interface ResolvedCaptureTargets {
  script: string;
  targets: string[];
  /** The script's own default preview port, validated as an integer 1-65535. */
  previewPort: number;
}

export interface EnsureContainerDependenciesOptions {
  repoRoot?: string;
  env?: Record<string, string | undefined>;
  spawn?: (
    command: string,
    args: readonly string[],
    options: SpawnOptions,
  ) => ChildProcess;
  readFile?: (path: string, encoding?: 'utf8') => string;
  existsSync?: (path: string) => boolean;
  writeFile?: (path: string, data: string) => void;
}

export const CONTAINER_WORKDIR: string;
export const CONTAINER_CAPTURE_IMAGE: string;
export const CONTAINER_LOG_DIR: string;
export const CAPTURE_LOCK_HASH_FILE: string;
export const CAPTURE_IMAGE_BUILD_LABEL: string;

export function readPackageScripts(options?: {
  packagePath?: string;
  readFile?: (path: string, encoding?: 'utf8') => string;
}): Record<string, string>;
export function captureTargets(scripts: Record<string, string>): string[];
/** Whether the value is one of the accepted `screenshots*` npm targets. */
export function isNpmCaptureTarget(
  target: string,
  options?: { scripts?: Record<string, string> },
): boolean;
export function parseCaptureScriptCommand(
  command: string | undefined,
  target?: string,
): ParsedCaptureScriptCommand;
/**
 * Capture targets (in DPR order) and default preview port one container run
 * records, read from the target script's own `--print-capture-targets`
 * declaration.
 *
 * `passthrough` is the extra argv the container entry forwards to the capture
 * script; it is appended to the npm script's built-in arguments before the
 * declaration is printed, so the script itself decides the target set. The
 * declared `previewPort` is the script's own default (not the `PREVIEW_PORT`
 * runtime override) and must be an integer between 1 and 65535.
 */
export function resolveCaptureTargets(
  target: string,
  passthrough?: readonly string[],
  options?: ResolveCaptureTargetsOptions,
): ResolvedCaptureTargets;
export function parseContainerCaptureArgs(
  argv?: readonly string[],
  options?: ParseContainerCaptureArgsOptions,
): ParsedContainerCaptureArgs;
export function preflightDocker(options?: {
  spawnSync?: typeof spawnSync;
}): void;
export function localCaptureImageName(tag?: string): string;
export function captureImageBuildInputFingerprint(options: {
  tag?: string;
  digest?: string;
  platform?: string;
  dockerfile: string;
}): string;
export function ensureCaptureImage(
  options?: EnsureCaptureImageOptions,
): string;
export function buildDockerRunArgs(
  options: BuildDockerRunArgsOptions,
): string[];
export function ensureContainerDependencies(
  options?: EnsureContainerDependenciesOptions,
): Promise<boolean>;
export function runContainerCapture(
  options?: RunContainerCaptureOptions,
): Promise<number | null>;
