#!/usr/bin/env node
/**
 * Shared main-reachability contract for evidence reproduction pins (Issue #1908).
 *
 * An evidence README records how to rebuild its Before / After trees with
 * commands of the form `git archive <commit> | tar -x -C <dir>` and pins its
 * After product commit with `--after-commit <commit>` (or the equals form
 * `--after-commit=<commit>`). A pin that is a PR-branch commit cannot be
 * expanded from a default clone after the PR is squash-merged, even though its
 * product tree may no longer exist on `origin/main`. Guards therefore need one
 * shared answer to three questions:
 *
 * - which commits are reproduction pins in a README
 *   ({@link extractEvidenceReproPins} for archive pins,
 *   {@link extractEvidenceAfterCommitPins} for `--after-commit` pins, and
 *   {@link extractAllEvidenceReproPins} for both forms together);
 * - is one commit an ancestor of the complete `origin/main` history
 *   ({@link checkEvidenceReproPin});
 * - what should a guard do with the answer
 *   ({@link assertEvidenceReproPinsReachable}).
 *
 * The third answer is part of the contract: a guard skips `unknown` verdicts
 * (shallow clone before the shallow boundary, missing `origin/main` ref,
 * missing commit object, partial history) instead of reporting them as
 * unreachable, and fails on `unreachable` verdicts. Only a complete clone can
 * prove that a pin is not an ancestor; a shallow clone that still finds the pin
 * in `origin/main`'s available history may report `reachable`, because every
 * edge in that truncated graph is real.
 *
 * The helper is read-only and never fetches: commands run with
 * `GIT_NO_LAZY_FETCH=1`, and a missing object is reported as `unknown` rather
 * than fetched from a promisor remote.
 */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

/** Verdicts for one reproduction pin. */
export const EVIDENCE_PIN_STATUS = Object.freeze({
  REACHABLE: 'reachable',
  UNREACHABLE: 'unreachable',
  UNKNOWN: 'unknown',
});

/** Why a pin could not be proven reachable or unreachable. */
export const EVIDENCE_PIN_UNKNOWN_REASONS = Object.freeze({
  INVALID_COMMIT: 'invalid-commit',
  NOT_A_REPOSITORY: 'not-a-repository',
  MISSING_ORIGIN_MAIN: 'missing-origin-main',
  MISSING_COMMIT: 'missing-commit',
  SHALLOW_REPOSITORY: 'shallow-repository',
  GIT_ERROR: 'git-error',
});

/** Reproduction pin syntaxes found in evidence README recipes. */
export const EVIDENCE_PIN_KINDS = Object.freeze({
  GIT_ARCHIVE: 'git-archive',
  AFTER_COMMIT: 'after-commit',
});

/** `git archive <commit>` reproduction pins: 7-40 hexadecimal object name. */
const ARCHIVE_PIN_PATTERN =
  /\bgit[ \t]+archive[ \t]+(["']?)([0-9a-fA-F]{7,40})\1(?![0-9a-fA-F])/g;

/**
 * `--after-commit <commit>` / `--after-commit=<commit>` reproduction pins:
 * 7-40 hexadecimal object name, optionally quoted.
 */
const AFTER_COMMIT_PIN_PATTERN =
  /--after-commit(?:[ \t]+|=)(["']?)([0-9a-fA-F]{7,40})\1(?![0-9a-fA-F])/g;

/** A commit accepted by git: unambiguous 4-40 hexadecimal object name. */
const COMMIT_PATTERN = /^[0-9a-fA-F]{4,40}$/;

const DEFAULT_BASE_REF = 'origin/main';
const DEFAULT_TIMEOUT_MS = 60_000;
const GIT_ENV_OVERRIDES = Object.freeze({
  GIT_NO_LAZY_FETCH: '1',
  GIT_TERMINAL_PROMPT: '0',
});

function normalizeCommit(commit) {
  return typeof commit === 'string' ? commit.trim().toLowerCase() : '';
}

function shortCommit(commit) {
  return commit.slice(0, 8);
}

function runGit(args, options) {
  const result = spawnSync(options.gitBinary, args, {
    cwd: options.root,
    encoding: 'utf8',
    timeout: options.timeoutMs,
    env: { ...options.env, ...GIT_ENV_OVERRIDES },
  });
  if (result.error) {
    return { ok: false, code: null, stdout: '', stderr: String(result.error) };
  }
  return {
    ok: result.status === 0,
    code: result.status,
    stdout: (result.stdout ?? '').trim(),
    stderr: (result.stderr ?? '').trim(),
  };
}

function resolveOptions(options) {
  return {
    root: resolve(options.root ?? process.cwd()),
    baseRef: options.baseRef ?? DEFAULT_BASE_REF,
    gitBinary: options.gitBinary ?? 'git',
    env: { ...process.env, ...options.env },
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
}

function unknownVerdict(base, reason) {
  return { ...base, status: EVIDENCE_PIN_STATUS.UNKNOWN, reason };
}

function extractUniquePins(readmeText, pattern) {
  const pins = [];
  const seen = new Set();
  if (typeof readmeText !== 'string') {
    return Object.freeze(pins);
  }
  for (const match of readmeText.matchAll(pattern)) {
    const commit = match[2].toLowerCase();
    if (seen.has(commit)) {
      continue;
    }
    seen.add(commit);
    pins.push(Object.freeze({ commit, short: shortCommit(commit) }));
  }
  return Object.freeze(pins);
}

/**
 * Extract every unique `git archive <commit>` reproduction pin, in README order.
 *
 * Matching is deliberately limited to the literal `git archive <commit>` form
 * used by evidence recipes; commands with extra `git archive` options are not
 * guessed at. Pins are returned as lower-case hexadecimal strings as written
 * (they may be abbreviated), with an 8-character display short form.
 */
export function extractEvidenceReproPins(readmeText) {
  return extractUniquePins(readmeText, ARCHIVE_PIN_PATTERN);
}

/**
 * Extract every unique `--after-commit` reproduction pin, in README order.
 *
 * Both the `--after-commit <commit>` and `--after-commit=<commit>` forms used
 * by evidence recipes are recognised. Pins are returned in the same shape as
 * {@link extractEvidenceReproPins}, so either extractor's output can be handed
 * directly to {@link checkEvidenceReproPin} or
 * {@link assertEvidenceReproPinsReachable}.
 */
export function extractEvidenceAfterCommitPins(readmeText) {
  return extractUniquePins(readmeText, AFTER_COMMIT_PIN_PATTERN);
}

/**
 * Extract every unique reproduction pin of both forms, in README order.
 *
 * Each pin carries its `kind` (`git-archive` or `after-commit`) so a guard can
 * report which recipe form pinned an unreachable commit. Deduplication is per
 * kind and commit: the same commit pinned once per form yields two entries.
 */
export function extractAllEvidenceReproPins(readmeText) {
  if (typeof readmeText !== 'string') {
    return Object.freeze([]);
  }
  const matches = [];
  for (const [pattern, kind] of [
    [ARCHIVE_PIN_PATTERN, EVIDENCE_PIN_KINDS.GIT_ARCHIVE],
    [AFTER_COMMIT_PIN_PATTERN, EVIDENCE_PIN_KINDS.AFTER_COMMIT],
  ]) {
    for (const match of readmeText.matchAll(pattern)) {
      matches.push({
        index: match.index ?? 0,
        kind,
        commit: match[2].toLowerCase(),
      });
    }
  }
  matches.sort((left, right) => left.index - right.index);
  const pins = [];
  const seen = new Set();
  for (const { kind, commit } of matches) {
    const key = `${kind}:${commit}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    pins.push(Object.freeze({ kind, commit, short: shortCommit(commit) }));
  }
  return Object.freeze(pins);
}

/**
 * Classify one commit against the complete `origin/main` history.
 *
 * Returns `reachable` only when `git merge-base --is-ancestor` proves it in a
 * repository with available history. Anything that prevents that proof — a
 * missing base ref, a missing commit object, a shallow repository that does not
 * contain the connection, or an unexpected git failure — returns `unknown` so
 * a guard cannot mistake missing history for unreachability.
 */
export function checkEvidenceReproPin(commit, options = {}) {
  const settings = resolveOptions(options);
  const input = normalizeCommit(commit);
  const base = {
    commit: input,
    resolvedCommit: null,
    baseRef: settings.baseRef,
    baseCommit: null,
  };

  if (!COMMIT_PATTERN.test(input)) {
    return unknownVerdict(base, EVIDENCE_PIN_UNKNOWN_REASONS.INVALID_COMMIT);
  }

  const repository = runGit(['rev-parse', '--git-dir'], settings);
  if (!repository.ok) {
    const reason =
      repository.code === null
        ? EVIDENCE_PIN_UNKNOWN_REASONS.GIT_ERROR
        : EVIDENCE_PIN_UNKNOWN_REASONS.NOT_A_REPOSITORY;
    return unknownVerdict(base, reason);
  }

  const baseRef = runGit(
    ['rev-parse', '--verify', '--quiet', `${settings.baseRef}^{commit}`],
    settings,
  );
  if (!baseRef.ok) {
    return unknownVerdict(base, EVIDENCE_PIN_UNKNOWN_REASONS.MISSING_ORIGIN_MAIN);
  }
  base.baseCommit = baseRef.stdout;

  const resolvedCommit = runGit(
    ['rev-parse', '--verify', '--quiet', `${input}^{commit}`],
    settings,
  );
  if (!resolvedCommit.ok) {
    return unknownVerdict(base, EVIDENCE_PIN_UNKNOWN_REASONS.MISSING_COMMIT);
  }
  base.resolvedCommit = resolvedCommit.stdout;

  const shallow = runGit(['rev-parse', '--is-shallow-repository'], settings);
  if (!shallow.ok) {
    return unknownVerdict(base, EVIDENCE_PIN_UNKNOWN_REASONS.GIT_ERROR);
  }

  const ancestor = runGit(
    ['merge-base', '--is-ancestor', base.resolvedCommit, base.baseCommit],
    settings,
  );
  if (ancestor.ok) {
    return { ...base, status: EVIDENCE_PIN_STATUS.REACHABLE, reason: null };
  }
  if (ancestor.code === 1) {
    if (shallow.stdout === 'true') {
      return unknownVerdict(base, EVIDENCE_PIN_UNKNOWN_REASONS.SHALLOW_REPOSITORY);
    }
    return {
      ...base,
      status: EVIDENCE_PIN_STATUS.UNREACHABLE,
      reason: 'not-ancestor',
    };
  }
  return unknownVerdict(base, EVIDENCE_PIN_UNKNOWN_REASONS.GIT_ERROR);
}

function pinCommit(pin) {
  if (typeof pin === 'string') {
    return pin;
  }
  return pin && typeof pin.commit === 'string' ? pin.commit : '';
}

/**
 * Assert that every reproduction pin is reachable from `origin/main`.
 *
 * Accepts pins of either form (`git archive` or `--after-commit`, as returned
 * by {@link extractEvidenceReproPins}, {@link extractEvidenceAfterCommitPins}
 * or {@link extractAllEvidenceReproPins}), or plain commit strings.
 * `unknown` verdicts are skipped (and returned in `skipped`) so a shallow CI
 * checkout does not fail on history it cannot inspect. Any `unreachable`
 * verdict throws with every offending pin and both commits, which is the
 * failure a guard must surface.
 */
export function assertEvidenceReproPinsReachable(pins, options = {}) {
  const checked = [];
  const skipped = [];
  const unreachable = [];
  for (const pin of pins ?? []) {
    const verdict = checkEvidenceReproPin(pinCommit(pin), options);
    if (verdict.status === EVIDENCE_PIN_STATUS.REACHABLE) {
      checked.push(verdict);
    } else if (verdict.status === EVIDENCE_PIN_STATUS.UNREACHABLE) {
      unreachable.push(verdict);
    } else {
      skipped.push(verdict);
    }
  }
  if (unreachable.length > 0) {
    const detail = unreachable
      .map(
        (verdict) =>
          `${verdict.commit} (resolved ${verdict.resolvedCommit ?? 'unknown'}) ` +
          `is not an ancestor of ${verdict.baseRef} ` +
          `(${verdict.baseCommit ?? 'unknown'})`,
      )
      .join('; ');
    throw new Error(
      `Evidence reproduction pin is not reachable from ${options.baseRef ?? DEFAULT_BASE_REF}: ${detail}. ` +
        'Replace it with a main-reachable commit or a main-reachable baseline ' +
        'plus an in-repo reproducible patch.',
    );
  }
  return Object.freeze({
    checked: Object.freeze(checked),
    skipped: Object.freeze(skipped),
  });
}
