/**
 * Shared contract for GitHub blob/raw links in PR descriptions (Issue #1527).
 *
 * Automated-agent PR descriptions carry Before / After evidence links to files
 * in the repository. A link pinned to a ticket head branch (for example
 * `blob/agent/plan-1480-t0/...`) stops resolving once that branch is deleted
 * after merge, while `main` and commit SHA links stay readable. This module
 * owns the pure parsing and classification used by the PR evidence-link check:
 *
 * - `parsePrEvidenceLinks(body)` extracts every GitHub `blob` / `raw` file
 *   link from PR description text, in document order.
 * - `isImmutablePrEvidenceRef(ref)` allows only `main` and 7–40 character
 *   hexadecimal commit SHAs.
 * - `findPrEvidenceLinkIssues(body)` returns `{ url, ref, reason }` entries
 *   for links whose ref can change or disappear when a branch is cleaned up.
 *
 * For GitHub `blob` / `raw` URLs the ref is the path segment after `blob` /
 * `raw`; `raw.githubusercontent.com` URLs carry it after owner/repo. Generated
 * ticket branches start with `agent/`, so `agent/<name>` is read as the ref.
 * Everything here is pure: it never reads the filesystem, network or git.
 */

/** The only mutable branch name accepted as an immutable evidence ref. */
const IMMUTABLE_BRANCH = 'main';

/** Commit SHAs may be shortened to 7 characters and are at most 40 long. */
const COMMIT_SHA_PATTERN = /^[0-9a-fA-F]{7,40}$/;

/** Find candidate URLs in prose and Markdown, stopping at whitespace/markup. */
const URL_CANDIDATE_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;

/** Punctuation that usually surrounds a URL rather than belonging to it. */
const TRAILING_PUNCTUATION = new Set([
  '.',
  ',',
  ';',
  ':',
  '!',
  '?',
  '*',
  ')',
  ']',
  '}',
  '>',
  '。',
  '，',
  '；',
  '：',
  '！',
  '？',
  '）',
  '】',
  '」',
  '』',
  '、',
]);

/** Human-readable reason attached to every non-immutable evidence link. */
export const NON_IMMUTABLE_REF_REASON =
  'ref is not immutable: branches can be deleted after merge and tags can be moved; use "main" or a 7–40 character commit SHA';

function assertBody(body) {
  if (typeof body !== 'string') {
    throw new TypeError('PR body must be a string');
  }
}

function trimUrl(candidate) {
  let url = candidate;
  while (url.length > 0 && TRAILING_PUNCTUATION.has(url.at(-1))) {
    url = url.slice(0, -1);
  }
  return url;
}

function decodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Split the path segments after owner/repo (and `blob` / `raw`) into ref and
 * file path. Generated ticket branches are `agent/<name>`, so an `agent`
 * prefix keeps its second segment in the ref.
 */
function splitRefAndPath(segments) {
  if (segments.length < 2) {
    return null;
  }

  const [first, second, ...rest] = segments;
  if (first === 'agent' && second !== undefined && rest.length > 0) {
    return { ref: `${first}/${second}`, path: rest.join('/') };
  }

  return { ref: first, path: segments.slice(1).join('/') };
}

function parseEvidenceUrl(candidate) {
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname
    .split('/')
    .filter((segment) => segment.length > 0)
    .map(decodeSegment);

  let owner;
  let repo;
  let kind;
  let rest;

  if (host === 'github.com' || host === 'www.github.com') {
    if (segments.length < 4) {
      return null;
    }
    [owner, repo, kind] = segments;
    if (kind !== 'blob' && kind !== 'raw') {
      return null;
    }
    rest = segments.slice(3);
  } else if (host === 'raw.githubusercontent.com') {
    if (segments.length < 3) {
      return null;
    }
    [owner, repo] = segments;
    kind = 'raw';
    rest = segments.slice(2);
  } else {
    return null;
  }

  const split = splitRefAndPath(rest);
  if (split === null || split.ref === '' || split.path === '') {
    return null;
  }

  return {
    url: candidate,
    owner,
    repo,
    kind,
    ref: split.ref,
    path: split.path,
    immutable: isImmutablePrEvidenceRef(split.ref),
  };
}

/**
 * Whether a link ref stays readable after its branch is deleted: `main` or a
 * 7–40 character hexadecimal commit SHA.
 */
export function isImmutablePrEvidenceRef(ref) {
  return (
    typeof ref === 'string' &&
    (ref === IMMUTABLE_BRANCH || COMMIT_SHA_PATTERN.test(ref))
  );
}

/**
 * Parse every GitHub blob/raw file link in a PR description.
 *
 * Links with an unsupported host, a missing file path or a non-file GitHub
 * route (issues, pulls, commits, ...) are ignored. Returned links keep their
 * document order and original URL text without surrounding Markdown or
 * trailing punctuation.
 */
export function parsePrEvidenceLinks(body) {
  assertBody(body);

  const links = [];
  for (const match of body.matchAll(URL_CANDIDATE_PATTERN)) {
    const url = trimUrl(match[0]);
    if (url === '') {
      continue;
    }
    const link = parseEvidenceUrl(url);
    if (link !== null) {
      links.push(link);
    }
  }
  return links;
}

/**
 * Return one `{ url, ref, reason }` issue per evidence link whose ref is not
 * immutable (`main` or a 7–40 character commit SHA), in document order.
 */
export function findPrEvidenceLinkIssues(body) {
  return parsePrEvidenceLinks(body)
    .filter((link) => !link.immutable)
    .map((link) => ({
      url: link.url,
      ref: link.ref,
      reason: NON_IMMUTABLE_REF_REASON,
    }));
}
