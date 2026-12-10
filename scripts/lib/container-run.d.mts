export interface ContainerRunFixedEnvironment {
  readonly HOME: string;
  readonly CI: string;
}

/**
 * One extra read-only bind mount: the absolute host path is mounted onto the
 * same absolute path inside the container (`-v <source>:<target>:ro`).
 */
export interface ContainerMount {
  readonly source: string;
  readonly target: string;
}

export interface BuildContainerArgsOptions {
  /** Absolute path of the generated worktree to mount at /work. */
  repoRoot: string;
  /** Command argv to append after the image reference. */
  command: readonly string[];
  uid: number;
  gid: number;
  /** Extra read-only binds, inserted after the worktree mount; default none. */
  mounts?: readonly ContainerMount[];
  /** Extra container environment variables; HOME and CI are fixed. */
  env?: Readonly<Record<string, string>>;
  /** Must equal pinnedImageReference(); omitted means the pinned image. */
  image?: string;
}

export interface CallerIdentity {
  uid: number;
  gid: number;
}

export const CONTAINER_WORKDIR: string;
export const CONTAINER_FIXED_ENV: ContainerRunFixedEnvironment;

export function pinnedImageReference(): string;
export function buildContainerArgs(
  options: BuildContainerArgsOptions,
): string[];
export function assertCallerIdentity(
  args: readonly string[],
  identity: CallerIdentity,
): true;
