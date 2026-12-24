export type EvidencePinStatus = 'reachable' | 'unreachable' | 'unknown';

export type EvidencePinUnknownReason =
  | 'invalid-commit'
  | 'not-a-repository'
  | 'missing-origin-main'
  | 'missing-commit'
  | 'shallow-repository'
  | 'git-error';

export type EvidencePinKind = 'git-archive' | 'after-commit';

export interface EvidenceReproPin {
  /** Commit as written in the README, lower-case and possibly abbreviated. */
  readonly commit: string;
  /** First eight characters of the pin for display. */
  readonly short: string;
}

export interface EvidenceReproPinWithKind extends EvidenceReproPin {
  /** Recipe syntax that pinned the commit. */
  readonly kind: EvidencePinKind;
}

export interface EvidencePinVerdict {
  /** Normalised pin as supplied by the caller. */
  readonly commit: string;
  /** Full commit id when it resolves in this repository, otherwise null. */
  readonly resolvedCommit: string | null;
  readonly baseRef: string;
  /** Full `origin/main` commit id when it resolves, otherwise null. */
  readonly baseCommit: string | null;
  readonly status: EvidencePinStatus;
  readonly reason: string | null;
}

export interface EvidencePinOptions {
  /** Repository root to inspect (default: current working directory). */
  readonly root?: string;
  /** Mainline ref to test ancestry against (default: `origin/main`). */
  readonly baseRef?: string;
  /** Git executable (default: `git`). */
  readonly gitBinary?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}

export interface EvidencePinCheckSummary {
  readonly checked: readonly EvidencePinVerdict[];
  readonly skipped: readonly EvidencePinVerdict[];
}

export const EVIDENCE_PIN_KINDS: {
  readonly GIT_ARCHIVE: 'git-archive';
  readonly AFTER_COMMIT: 'after-commit';
};

export const EVIDENCE_PIN_STATUS: {
  readonly REACHABLE: 'reachable';
  readonly UNREACHABLE: 'unreachable';
  readonly UNKNOWN: 'unknown';
};

export const EVIDENCE_PIN_UNKNOWN_REASONS: {
  readonly INVALID_COMMIT: 'invalid-commit';
  readonly NOT_A_REPOSITORY: 'not-a-repository';
  readonly MISSING_ORIGIN_MAIN: 'missing-origin-main';
  readonly MISSING_COMMIT: 'missing-commit';
  readonly SHALLOW_REPOSITORY: 'shallow-repository';
  readonly GIT_ERROR: 'git-error';
};

export function extractEvidenceReproPins(
  readmeText: string,
): readonly EvidenceReproPin[];
export function extractEvidenceAfterCommitPins(
  readmeText: string,
): readonly EvidenceReproPin[];
export function extractAllEvidenceReproPins(
  readmeText: string,
): readonly EvidenceReproPinWithKind[];
export function checkEvidenceReproPin(
  commit: string,
  options?: EvidencePinOptions,
): EvidencePinVerdict;
export function assertEvidenceReproPinsReachable(
  pins: readonly (string | EvidenceReproPin)[],
  options?: EvidencePinOptions,
): EvidencePinCheckSummary;
