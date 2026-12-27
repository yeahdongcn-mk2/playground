#!/usr/bin/env node
/**
 * PR description evidence-link gate CLI (Issue #1622 / task t1).
 *
 * Reads a pull request body (from --body-file, the GitHub pull-request API, or
 * the GITHUB_EVENT_PATH JSON), determines whether the PR changes UI/evidence
 * paths (from --changed-files, the event payload, or the GitHub pull-request
 * files API), and reuses the
 * pure contract in scripts/lib/pr-evidence-links.mjs to reject missing
 * Before / After evidence groups, invalid non-visual change declarations, and
 * mutable branch or malformed-SHA links.
 *
 * Every failing missing group, non-visual declaration issue (code, line, path
 * and reason), link URL and link ref is printed with the concrete value. With
 * --check-urls every evidence URL is also probed for HTTP 200 with a timeout;
 * the fetch implementation is injectable through main() so unit tests never
 * touch the real network.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_PR_EVIDENCE_URL_TIMEOUT_MS,
  NON_VISUAL_DECLARATION_SYNTAX,
  parsePrEvidenceLinks,
  probePrEvidenceUrls,
  validatePrEvidenceLinks,
  validatePrEvidenceNonVisualDeclarations,
} from './lib/pr-evidence-links.mjs';

export const USAGE = `Usage: node scripts/check-pr-evidence-links.mjs [options]

Read a PR description and changed-file list, then validate Before/After
evidence links (AGENTS.md section 5) and non-visual change declarations. Fails
when a UI/evidence PR is missing a Before or After evidence group, when any
GitHub blob/raw evidence link uses a ref other than "main" or a 7–40 character
commit SHA, or when a non-visual declaration is invalid.

Non-visual declarations let a listed view/scene source and its paired colocated
unit test skip Before/After evidence only when both files are changed and the
PR description contains a standalone line:
  ${NON_VISUAL_DECLARATION_SYNTAX}
The path must be a listed view/scene source with a paired colocated unit test,
the reason must be non-empty, and each source may be declared once. Malformed
syntax, empty reasons, unlisted sources, unchanged files, missing paired tests
and duplicate declarations fail with the declaration code, line, path and
reason. Other UI/evidence paths in the same PR still require Before/After
evidence.

Options:
  --body-file <path>     Read the PR body Markdown from <path>.
                         Default: when GITHUB_REPOSITORY (or
                         repository.full_name), the PR number and
                         GITHUB_TOKEN/GH_TOKEN are available, read the latest
                         PR body from the GitHub API; otherwise read
                         GITHUB_EVENT_PATH JSON and use pull_request.body.
  --changed-files <path> Read changed paths from <path> (a JSON array of
                         strings or one path per line).
                         Default: use changed_files / pull_request.changed_files
                         from the event JSON, otherwise fetch the PR files from
                         the GitHub API when GITHUB_REPOSITORY (or
                         repository.full_name), the PR number and
                         GITHUB_TOKEN/GH_TOKEN are available.
  --check-urls           Probe every evidence URL with HEAD and require HTTP 200.
  --timeout-ms <ms>      Per-request timeout in milliseconds (default
                         ${DEFAULT_PR_EVIDENCE_URL_TIMEOUT_MS}).
  -h, --help             Show this help.

Exit codes: 0 pass, non-UI/evidence PR skipped, or valid non-visual
declarations waive the evidence requirement; 1 missing evidence group,
invalid non-visual declaration, non-immutable link or failed URL probe;
2 invalid usage or unreadable input.`;

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAX_PR_FILE_PAGES = 30;

export class PrEvidenceCliError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'PrEvidenceCliError';
  }
}

export class PrEvidenceUsageError extends PrEvidenceCliError {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'PrEvidenceUsageError';
  }
}

export class PrEvidenceInputError extends PrEvidenceCliError {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'PrEvidenceInputError';
  }
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function errorMessage(value) {
  return value instanceof Error ? value.message : String(value);
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse the command line. `-h` / `--help` wins immediately.
 *
 * @param {readonly string[]} argv
 * @returns {{
 *   help: boolean,
 *   bodyFile: string | null,
 *   changedFiles: string | null,
 *   checkUrls: boolean,
 *   timeoutMs: number,
 * }}
 */
export function parseArgs(argv) {
  const options = {
    help: false,
    bodyFile: null,
    changedFiles: null,
    checkUrls: false,
    timeoutMs: DEFAULT_PR_EVIDENCE_URL_TIMEOUT_MS,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '-h' || argument === '--help') {
      return { ...options, help: true };
    }
    if (argument === '--check-urls') {
      options.checkUrls = true;
      continue;
    }

    let name = argument;
    let value;
    const equals = argument.startsWith('--') ? argument.indexOf('=') : -1;
    if (equals > 0) {
      name = argument.slice(0, equals);
      value = argument.slice(equals + 1);
    }

    if (
      name === '--body-file' ||
      name === '--changed-files' ||
      name === '--timeout-ms'
    ) {
      if (value === undefined) {
        const next = argv[index + 1];
        if (next === undefined || next.startsWith('-')) {
          throw new PrEvidenceUsageError(`option ${name} requires a value`);
        }
        value = next;
        index += 1;
      }
      if (value === '') {
        throw new PrEvidenceUsageError(
          `option ${name} requires a non-empty value`,
        );
      }
      if (name === '--body-file') {
        options.bodyFile = value;
      } else if (name === '--changed-files') {
        options.changedFiles = value;
      } else {
        const timeoutMs = Number(value);
        if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
          throw new PrEvidenceUsageError(
            '--timeout-ms must be a positive integer',
          );
        }
        options.timeoutMs = timeoutMs;
      }
      continue;
    }

    if (argument.startsWith('-')) {
      throw new PrEvidenceUsageError(`unknown option: ${argument}`);
    }
    throw new PrEvidenceUsageError(`unexpected argument: ${argument}`);
  }

  return options;
}

/**
 * Parse a changed-files input file: either a JSON array of strings or one
 * repository-relative path per line (blank lines ignored).
 *
 * @param {string} text
 * @returns {string[]}
 */
export function parseChangedFilesText(text) {
  if (typeof text !== 'string') {
    throw new TypeError('changed-files text must be a string');
  }
  const trimmed = text.trim();
  if (trimmed === '') {
    return [];
  }
  if (trimmed.startsWith('[')) {
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      throw new PrEvidenceInputError(
        `invalid changed-files JSON: ${errorMessage(error)}`,
      );
    }
    if (
      !Array.isArray(parsed) ||
      parsed.some((file) => typeof file !== 'string')
    ) {
      throw new PrEvidenceInputError(
        'changed-files JSON must be an array of strings',
      );
    }
    return parsed.map((file) => file.trim()).filter((file) => file.length > 0);
  }
  return trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * @param {string} path
 * @param {string} label
 * @returns {string}
 */
function readTextFile(path, label) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    throw new PrEvidenceInputError(
      `cannot read ${label} ${path}: ${errorMessage(error)}`,
    );
  }
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @returns {Record<string, unknown>}
 */
function readEventPayload(env) {
  const path = env.GITHUB_EVENT_PATH;
  if (typeof path !== 'string' || path.trim() === '') {
    throw new PrEvidenceInputError(
      'GITHUB_EVENT_PATH is not set: pass --body-file / --changed-files or provide the GitHub pull_request event JSON via GITHUB_EVENT_PATH',
    );
  }
  const text = readTextFile(path, 'GitHub event file');
  let event;
  try {
    event = JSON.parse(text);
  } catch (error) {
    throw new PrEvidenceInputError(
      `cannot parse GitHub event JSON (${path}): ${errorMessage(error)}`,
    );
  }
  if (!isPlainObject(event)) {
    throw new PrEvidenceInputError(
      `GitHub event JSON (${path}) must be an object`,
    );
  }
  return event;
}

/**
 * Load the event file at most once, only when a missing body or changed-files
 * input needs it.
 *
 * @param {NodeJS.ProcessEnv} env
 * @returns {() => Record<string, unknown>}
 */
function loadEventOnce(env) {
  let loaded;
  return () => {
    if (loaded === undefined) {
      loaded = readEventPayload(env);
    }
    return loaded;
  };
}

/**
 * Resolve the repository, PR number and token used by the GitHub API. All
 * three must be available (via env or the event payload) before the API is
 * consulted; otherwise callers fall back to the event payload.
 *
 * @param {Record<string, unknown>} event
 * @param {NodeJS.ProcessEnv} env
 * @returns {{
 *   repository: string | null,
 *   number: unknown,
 *   token: string | null,
 * }}
 */
function resolveGitHubPrContext(event, env) {
  const repository =
    typeof env.GITHUB_REPOSITORY === 'string' &&
    env.GITHUB_REPOSITORY.trim() !== ''
      ? env.GITHUB_REPOSITORY.trim()
      : isPlainObject(event.repository) &&
          typeof event.repository.full_name === 'string'
        ? event.repository.full_name
        : null;
  const pullRequest = isPlainObject(event.pull_request)
    ? event.pull_request
    : null;
  const number = pullRequest?.number ?? event.number;
  const token =
    typeof env.GITHUB_TOKEN === 'string' && env.GITHUB_TOKEN !== ''
      ? env.GITHUB_TOKEN
      : typeof env.GH_TOKEN === 'string' && env.GH_TOKEN !== ''
        ? env.GH_TOKEN
        : null;
  return { repository, number, token };
}

/**
 * @param {string} repository
 * @param {unknown} number
 */
function assertGitHubPrContext(repository, number) {
  if (!REPO_PATTERN.test(repository)) {
    throw new PrEvidenceInputError(
      `repository must be owner/name, got: ${repository}`,
    );
  }
  if (!Number.isInteger(number) || number <= 0) {
    throw new PrEvidenceInputError(
      `pull request number must be a positive integer, got: ${String(number)}`,
    );
  }
}

/**
 * Fetch the PR's current body from the GitHub REST API. Used so rerunning an
 * older workflow run judges the latest PR description instead of the stale
 * event payload captured when that run started.
 *
 * @param {string} repository
 * @param {number} number
 * @param {string} token
 * @param {ReturnType<typeof parseArgs>} options
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<string>}
 */
async function fetchPrBody(repository, number, token, options, fetchImpl) {
  assertGitHubPrContext(repository, number);
  if (typeof fetchImpl !== 'function') {
    throw new PrEvidenceInputError(
      'fetch is unavailable; cannot fetch the PR body from the GitHub API',
    );
  }

  const url = `https://api.github.com/repos/${repository}/pulls/${number}`;
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      url,
      {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'user-agent': 'check-pr-evidence-links',
        },
      },
      options.timeoutMs,
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const payload = await response.json();
    if (!isPlainObject(payload)) {
      throw new Error('response was not a JSON object');
    }
    if (payload.body === null) {
      return '';
    }
    if (typeof payload.body !== 'string') {
      throw new Error('response body field must be a string or null');
    }
    return payload.body;
  } catch (error) {
    throw new PrEvidenceInputError(
      `cannot fetch PR body from GitHub API: ${errorMessage(error)}`,
    );
  }
}

/**
 * @param {ReturnType<typeof parseArgs>} options
 * @param {NodeJS.ProcessEnv} env
 * @param {() => Record<string, unknown>} getEvent
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<string>}
 */
async function resolveBody(options, env, getEvent, fetchImpl) {
  if (options.bodyFile !== null) {
    return readTextFile(options.bodyFile, 'PR body file');
  }
  const event = getEvent();
  const { repository, number, token } = resolveGitHubPrContext(event, env);
  if (repository !== null && number !== undefined && token !== null) {
    return fetchPrBody(repository, number, token, options, fetchImpl);
  }
  const pullRequest = event.pull_request;
  if (!isPlainObject(pullRequest)) {
    throw new PrEvidenceInputError(
      'GitHub event JSON has no pull_request object for the PR body; pass --body-file',
    );
  }
  const body = pullRequest.body;
  if (body === null || body === undefined) {
    return '';
  }
  if (typeof body !== 'string') {
    throw new PrEvidenceInputError(
      'GitHub event pull_request.body must be a string or null',
    );
  }
  return body;
}

/**
 * @param {unknown} value
 * @param {string} source
 * @returns {string[]}
 */
function validateChangedFilesArray(value, source) {
  if (!Array.isArray(value) || value.some((file) => typeof file !== 'string')) {
    throw new PrEvidenceInputError(`${source} must be an array of strings`);
  }
  return value;
}

/**
 * @param {Record<string, unknown>} event
 * @returns {string[] | null}
 */
function changedFilesFromEvent(event) {
  if (event.changed_files !== undefined) {
    return validateChangedFilesArray(
      event.changed_files,
      'event changed_files',
    );
  }
  const pullRequest = event.pull_request;
  if (
    isPlainObject(pullRequest) &&
    Array.isArray(pullRequest.changed_files)
  ) {
    return validateChangedFilesArray(
      pullRequest.changed_files,
      'event pull_request.changed_files',
    );
  }
  return null;
}

/**
 * Race a fetch request with a timeout, aborting the request when the timer
 * fires. Unlike the probe helper, a timeout or transport error rejects so the
 * caller can turn it into an input error.
 *
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {RequestInit} init
 * @param {number} timeoutMs
 * @returns {Promise<Response>}
 */
async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        const error = new Error(`timed out after ${timeoutMs}ms`);
        error.name = 'TimeoutError';
        reject(error);
      }, timeoutMs);
    });
    return await Promise.race([
      Promise.resolve().then(() =>
        fetchImpl(url, { ...init, signal: controller.signal }),
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch the PR's changed file paths from the GitHub REST API, paginating the
 * pull-request files endpoint. Used only when neither --changed-files nor an
 * explicit array in the event JSON supplies the paths.
 *
 * @param {Record<string, unknown>} event
 * @param {NodeJS.ProcessEnv} env
 * @param {ReturnType<typeof parseArgs>} options
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<string[]>}
 */
async function fetchPrChangedFiles(event, env, options, fetchImpl) {
  const { repository, number, token } = resolveGitHubPrContext(event, env);
  if (repository === null || number === undefined || token === null) {
    throw new PrEvidenceInputError(
      'changed files are required: pass --changed-files, provide changed_files in the event JSON, or set GITHUB_REPOSITORY and GITHUB_TOKEN for the pull_request files API',
    );
  }
  assertGitHubPrContext(repository, number);
  if (typeof fetchImpl !== 'function') {
    throw new PrEvidenceInputError('fetch is unavailable; pass --changed-files');
  }

  const files = [];
  try {
    for (let page = 1; page <= MAX_PR_FILE_PAGES; page += 1) {
      const url = `https://api.github.com/repos/${repository}/pulls/${number}/files?per_page=100&page=${page}`;
      const response = await fetchWithTimeout(
        fetchImpl,
        url,
        {
          headers: {
            accept: 'application/vnd.github+json',
            authorization: `Bearer ${token}`,
            'user-agent': 'check-pr-evidence-links',
          },
        },
        options.timeoutMs,
      );
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = await response.json();
      if (!Array.isArray(payload)) {
        throw new Error('response was not a JSON array');
      }
      for (const item of payload) {
        if (!isPlainObject(item) || typeof item.filename !== 'string') {
          throw new Error('response item is missing a filename');
        }
        files.push(item.filename);
      }
      if (payload.length < 100) {
        return files;
      }
    }
    return files;
  } catch (error) {
    throw new PrEvidenceInputError(
      `cannot fetch changed files from GitHub API: ${errorMessage(error)}`,
    );
  }
}

/**
 * @param {ReturnType<typeof parseArgs>} options
 * @param {NodeJS.ProcessEnv} env
 * @param {() => Record<string, unknown>} getEvent
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<string[]>}
 */
async function resolveChangedFiles(options, env, getEvent, fetchImpl) {
  if (options.changedFiles !== null) {
    const text = readTextFile(options.changedFiles, 'changed-files file');
    return parseChangedFilesText(text);
  }
  const event = getEvent();
  const fromEvent = changedFilesFromEvent(event);
  if (fromEvent !== null) {
    return fromEvent
      .map((file) => file.trim())
      .filter((file) => file.length > 0);
  }
  return fetchPrChangedFiles(event, env, options, fetchImpl);
}

/**
 * @param {import('./lib/pr-evidence-links.mjs').PrEvidenceValidationResult} result
 * @returns {string[]}
 */
function describeValidationFailures(result) {
  const lines = [];
  for (const missing of result.missing) {
    lines.push(`missing group: ${missing.group} — ${missing.reason}`);
  }
  for (const issue of result.issues) {
    lines.push(
      `non-immutable ref: ${issue.ref} — URL: ${issue.url} — ${issue.reason}`,
    );
  }
  return lines;
}

/**
 * Render every non-visual declaration issue with its code, line, path and
 * reason so an invalid declaration never fails with an empty failure list.
 *
 * @param {import('./lib/pr-evidence-links.mjs').PrEvidenceNonVisualDeclarationIssue[]} issues
 * @returns {string[]}
 */
function describeNonVisualDeclarationIssues(issues) {
  return issues.map((issue) => {
    const line = issue.line === null ? 'unknown' : String(issue.line);
    const path = issue.source === null ? 'unknown' : issue.source;
    return `non-visual declaration issue: code=${issue.code} line=${line} path=${path} — ${issue.reason}`;
  });
}

/**
 * Run the CLI and resolve to its exit code.
 *
 * @param {readonly string[]} [argv]
 * @param {{
 *   env?: NodeJS.ProcessEnv,
 *   fetchImpl?: typeof fetch,
 *   log?: (...args: unknown[]) => void,
 *   error?: (...args: unknown[]) => void,
 * }} [dependencies]
 * @returns {Promise<number>}
 */
export async function main(argv = process.argv.slice(2), dependencies = {}) {
  const env = dependencies.env ?? process.env;
  const fetchImpl = dependencies.fetchImpl ?? globalThis.fetch;
  const log = dependencies.log ?? ((...args) => console.log(...args));
  const error = dependencies.error ?? ((...args) => console.error(...args));

  let options;
  try {
    options = parseArgs(argv);
  } catch (parseError) {
    if (parseError instanceof PrEvidenceUsageError) {
      error(`error: ${parseError.message}\n\n${USAGE}`);
      return 2;
    }
    throw parseError;
  }

  if (options.help) {
    log(USAGE);
    return 0;
  }

  try {
    const getEvent = loadEventOnce(env);
    const body = await resolveBody(options, env, getEvent, fetchImpl);
    const changedFiles = await resolveChangedFiles(
      options,
      env,
      getEvent,
      fetchImpl,
    );

    const nonVisual = validatePrEvidenceNonVisualDeclarations(
      body,
      changedFiles,
    );
    const result = validatePrEvidenceLinks(body, { changedFiles });
    if (!result.ok) {
      error('PR evidence links failed:');
      for (const line of [
        ...describeNonVisualDeclarationIssues(nonVisual.issues),
        ...describeValidationFailures(result),
      ]) {
        error(`  - ${line}`);
      }
      return 1;
    }

    const links = parsePrEvidenceLinks(body);
    const urls = [...new Set(links.map((link) => link.url))];
    if (options.checkUrls) {
      if (typeof fetchImpl !== 'function') {
        throw new PrEvidenceInputError(
          'fetch is unavailable; cannot probe evidence URLs',
        );
      }
      const probes = await probePrEvidenceUrls(urls, {
        fetchImpl,
        timeoutMs: options.timeoutMs,
      });
      const failures = probes.filter((probe) => !probe.ok);
      if (failures.length > 0) {
        error('PR evidence link URL check failed:');
        for (const probe of failures) {
          error(`  - URL: ${probe.url} — ${probe.reason ?? 'request failed'}`);
        }
        return 1;
      }
    }

    const declaredSources = nonVisual.declaredSources;
    const declaredSummary =
      declaredSources.length > 0
        ? `; waived non-visual source(s): ${declaredSources.join(', ')}`
        : '';
    if (!result.requiresEvidence) {
      if (declaredSources.length > 0) {
        log(
          `PR evidence links skipped: Before/After evidence waived for declared non-visual source(s): ${declaredSources.join(', ')}; ${changedFiles.length} changed file(s).`,
        );
      } else {
        log(
          `PR evidence links skipped: no UI/evidence changes in ${changedFiles.length} changed file(s); Before/After evidence not required.`,
        );
      }
      return 0;
    }

    if (options.checkUrls) {
      log(
        `PR evidence links OK: Before/After evidence present; ${urls.length} evidence URL(s) returned HTTP 200${declaredSummary}.`,
      );
    } else {
      log(
        `PR evidence links OK: Before/After evidence present; ${links.length} evidence link(s) use main or a commit SHA${declaredSummary}.`,
      );
    }
    return 0;
  } catch (runError) {
    if (runError instanceof PrEvidenceInputError) {
      error(`error: ${runError.message}`);
      return 2;
    }
    throw runError;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error);
      process.exitCode = 2;
    },
  );
}
