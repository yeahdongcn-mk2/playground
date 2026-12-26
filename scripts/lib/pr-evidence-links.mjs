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
 * - `classifyPrEvidenceChangedFile(file)` and
 *   `requiresPrEvidenceForChangedFiles(files)` decide whether changed paths
 *   make a PR a UI/evidence PR: `docs/screenshots/`, `public/`, `index.html`,
 *   every non-test module under `src/` and visual evidence artifacts under
 *   `evidence/` require Before / After evidence by default. Non-test scripts,
 *   source/declaration files and Markdown notes under `evidence/` (`.mjs`,
 *   `.js`, `.cjs`, `.ts`, `.mts`, `.cts`, `.jsx`, `.tsx`, `.md`) are
 *   classified as `other` because they produce no visual evidence. Only
 *   explicitly allow-listed pure-rule, contract or display-data paths under
 *   `src/` and colocated tests skip the requirement. Non-visual shell plumbing
 *   sources are individually classified as `ui` (the conservative single-file
 *   answer), and aggregate checks exempt them only when their paired colocated
 *   unit test is also in the changed-file list. `PLUMBING_SRC_TEST_PAIRS` is
 *   the exported source/test allow-list used by those checks and their tests.
 * - `findMissingPrEvidencePlumbingTests(files)` reports the paired colocated
 *   unit-test paths missing for any changed shell plumbing source, so callers
 *   such as the CLI can explain why a plumbing-only change still requires
 *   Before / After evidence.
 * - `validatePrEvidenceLinks(body, context)` is the gate-facing pure check:
 *   it reports every non-immutable evidence link and, for a UI/evidence PR,
 *   reports which of the Before / After evidence groups is missing. The caller
 *   supplies applicability as `requiresEvidence` or `changedFiles`; a missing
 *   context is an error rather than an implicit pass.
 *
 * For GitHub `blob` / `raw` URLs the ref is the path segment after `blob` /
 * `raw`; `raw.githubusercontent.com` URLs carry it after owner/repo. Generated
 * ticket branches start with `agent/`, so `agent/<name>` is read as the ref.
 * Before / After groups are read from section headings that name one group,
 * standalone group labels, the nearest Before/After keyword on a line, link
 * text, and Markdown table columns whose header names one group.
 * Everything here is pure: it never reads the filesystem, network or git.
 */

/** The only mutable branch name accepted as an immutable evidence ref. */
const IMMUTABLE_BRANCH = 'main';

/** Commit SHAs may be shortened to 7 characters and are at most 40 long. */
const COMMIT_SHA_PATTERN = /^[0-9a-fA-F]{7,40}$/;

/**
 * Find candidate URLs in prose and Markdown, stopping at whitespace, markup,
 * and non-URL characters (including full-width punctuation and CJK prose).
 * Parentheses are matched here and balanced in `trimUrl` so a balanced pair
 * inside a URL survives while a Markdown link's closing `)` ends the URL.
 */
const URL_CANDIDATE_PATTERN = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+/gi;

/**
 * Punctuation that usually surrounds a URL rather than belonging to it.
 * Parentheses are balanced separately because a URL may contain a balanced
 * pair such as `Foo_(bar)`.
 */
const TRAILING_PUNCTUATION = new Set([
  '.',
  ',',
  ';',
  ':',
  '!',
  '?',
  '*',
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

/** Default per-URL timeout for optional HTTP 200 evidence probes. */
export const DEFAULT_PR_EVIDENCE_URL_TIMEOUT_MS = 10_000;

/** Evidence groups every UI/evidence PR description must contain. */
const EVIDENCE_GROUPS = Object.freeze(['before', 'after']);

/** Display labels for the required evidence groups. */
const EVIDENCE_GROUP_LABELS = Object.freeze({
  before: 'Before',
  after: 'After',
});

/** Markdown ATX heading at the start of a line. */
const HEADING_PATTERN = /^\s{0,3}#{1,6}(?:\s+|$)/;

/** Markdown table delimiter row, for example `| --- | :---: |`. */
const TABLE_SEPARATOR_PATTERN =
  /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;

/** A line that only names one evidence group, for example `**Before:**`. */
const STANDALONE_GROUP_LINE_PATTERN =
  /^[\s>*_#`~-]*(before|after)[\s:：*_`~-]*$/i;

/** Before / After keyword occurrences, ASCII word boundaries around CJK text. */
const GROUP_KEYWORD_PATTERN = /\b(before|after)\b/gi;

/** Evidence output and published screenshot paths that need Before / After. */
const EVIDENCE_PATH_PREFIXES = Object.freeze([
  'evidence/',
  'docs/screenshots/',
  'public/',
]);

/**
 * Script, source/declaration and Markdown note extensions under `evidence/`
 * that do not themselves produce visual evidence and classify as `other`.
 * Image, manifest, capture-report/provenance JSON, HTML and txt/log evidence
 * artifacts keep the `evidence` category and still require Before / After.
 */
const EVIDENCE_NON_VISUAL_EXTENSION_PATTERN =
  /\.(?:mjs|js|cjs|ts|mts|cts|jsx|tsx|md)$/i;

/**
 * Explicit allow-list of `src/` paths that contain only pure rules, contracts,
 * input/focus helpers, display data or storage/validation utilities. A pure
 * contract/display-data module may carry user-visible display copy (such as
 * keyboard action and keycap labels), and an input/focus helper may inspect
 * the event target or control focus/inert state through DOM APIs without
 * rendering; such modules add no rendered output, assets or styles, perform no
 * network access, and import no game views or engines. Rule engines and record
 * helpers may accept injectable clock or random sources with host defaults
 * (`Math.random` in the 2048, Breakout, Minesweeper, Snake and Tetris engines;
 * `Date.now` for the default `at` in report-record) and may build `Date`
 * values from explicit inputs (`date-key`), but must not read the host clock
 * or randomness to render UI or fetch remote data. Everything else under
 * `src/` defaults to `ui` so new UI modules, palettes, copy tables, layout
 * geometry and online client views cannot silently skip Before / After
 * evidence. Add a path here only when the module meets that pure contract;
 * every entry must also exist in the repository tree (the contract test checks
 * both the file and the test inventory). Modules that only tests import are
 * not inferred from the import graph: keep them on this explicit list only
 * after confirming they render nothing and touch no styles, assets or network.
 */
const PURE_RULE_SRC_FILES = Object.freeze([
  'src/app/router.ts',
  'src/core/game.ts',
  'src/core/gamepad.ts',
  'src/core/input.ts',
  'src/core/settings.ts',
  'src/core/storage.ts',
  'src/games/2048/debug.ts',
  'src/games/2048/difficulty.ts',
  'src/games/2048/engine.ts',
  'src/games/breakout/difficulty.ts',
  'src/games/breakout/engine.ts',
  'src/games/breakout/fixed-steps.ts',
  'src/games/challenge-start.ts',
  'src/games/daily-start.ts',
  'src/games/duel-view-css-helpers.ts',
  'src/games/ghost-start.ts',
  'src/games/minesweeper/debug.ts',
  'src/games/minesweeper/engine.ts',
  'src/games/minesweeper/online/adapter.ts',
  'src/games/minesweeper/online/index.ts',
  'src/games/minesweeper/online/protocol.ts',
  'src/games/minesweeper/online/types.ts',
  'src/games/report-record.ts',
  'src/games/report-summary.ts',
  'src/games/snake/debug.ts',
  'src/games/snake/difficulty.ts',
  'src/games/snake/duel-view-contract.ts',
  'src/games/snake/duel.ts',
  'src/games/snake/engine.ts',
  'src/games/snake/fixed-ticks.ts',
  'src/games/snake/run-state.ts',
  'src/games/tetris/difficulty.ts',
  'src/games/tetris/duel-view-contract.ts',
  'src/games/tetris/duel.ts',
  'src/games/tetris/engine.ts',
  'src/games/tetris/run-state.ts',
  'src/games/zhen-sha/bosses.ts',
  'src/games/zhen-sha/debug.ts',
  'src/games/zhen-sha/engine.ts',
  'src/games/zhen-sha/ghost-session.ts',
  'src/games/zhen-sha/modal-focus.ts',
  'src/share/achievement-feedback.ts',
  'src/share/base64url.ts',
  'src/share/best-score-lock.ts',
  'src/share/best-scores.ts',
  'src/share/challenge-compare.ts',
  'src/share/challenge-link.ts',
  'src/share/daily-record.ts',
  'src/share/date-key.ts',
  'src/share/gamepad-controls.ts',
  'src/share/ghost-contract.ts',
  'src/share/ghost-ledger.ts',
  'src/share/ghost-link.ts',
  'src/share/keyboard-controls.ts',
  'src/share/report-history.ts',
  'src/share/report-link.ts',
  'src/share/report-summary.ts',
  'src/share/run-save.ts',
  'src/share/save-file.ts',
  'src/share/settings.ts',
]);

/**
 * Explicit allow-list of non-visual shell plumbing `src/` modules and the
 * colocated unit test that must accompany each one. These modules own shell
 * wiring, services and DOM event/state plumbing without defining rendered
 * markup, styles, palette/copy data or game views. A plumbing source and its
 * paired test together skip Before / After evidence; the source alone stays
 * `ui` in `classifyPrEvidenceChangedFile`, and a missing paired test keeps
 * aggregate checks requiring evidence. Any other `src/` path, including a new
 * shell file, a view, scene, CSS, palette, copy table or registry, is never
 * exempted by this list. Add an entry only as a source/test pair that exists in
 * the repository and whose test imports the source module. The exported list
 * is the single source of truth for contract tests that inspect the pairs.
 */
export const PLUMBING_SRC_TEST_PAIRS = Object.freeze([
  Object.freeze({
    source: 'src/app/app.ts',
    test: 'src/app/app.test.ts',
  }),
  Object.freeze({
    source: 'src/core/audio.ts',
    test: 'src/core/audio.test.ts',
  }),
]);

/** Lookup from normalized plumbing source path to its paired test path. */
const PLUMBING_TEST_BY_SOURCE = new Map(
  PLUMBING_SRC_TEST_PAIRS.map(({ source, test }) => [source, test]),
);

/** Colocated unit tests do not themselves change UI or evidence output. */
const TEST_FILE_PATTERN = /(?:^|\/)(?:__tests__\/)|\.(?:test|spec)\.[cm]?[jt]sx?$/i;

function assertBody(body) {
  if (typeof body !== 'string') {
    throw new TypeError('PR body must be a string');
  }
}

function cutAtUnmatchedClosingParen(candidate) {
  let depth = 0;
  for (let index = 0; index < candidate.length; index += 1) {
    const character = candidate[index];
    if (character === '(') {
      depth += 1;
    } else if (character === ')') {
      if (depth === 0) {
        return candidate.slice(0, index);
      }
      depth -= 1;
    }
  }
  return candidate;
}

function trimUrl(candidate) {
  let url = cutAtUnmatchedClosingParen(candidate);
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
 * Parse evidence links together with their source span, so callers can map
 * each URL back to the surrounding Markdown on its line.
 */
function scanPrEvidenceLinks(text) {
  const links = [];
  for (const match of text.matchAll(URL_CANDIDATE_PATTERN)) {
    const raw = match[0];
    const url = trimUrl(raw);
    if (url === '') {
      continue;
    }
    const link = parseEvidenceUrl(url);
    if (link === null) {
      continue;
    }
    links.push({
      link,
      start: match.index,
      end: match.index + raw.length,
    });
  }
  return links;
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
  return scanPrEvidenceLinks(body).map(({ link }) => link);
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

function normalizeChangedFilePath(file) {
  return file.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
}

/**
 * Classify one changed repository path for PR evidence applicability.
 *
 * `docs/screenshots/` and `public/` are evidence regardless of filename;
 * `evidence/` is evidence except non-test script, source/declaration and
 * Markdown note files (`.mjs`, `.js`, `.cjs`, `.ts`, `.mts`, `.cts`, `.jsx`,
 * `.tsx`, `.md`), which are `other` because they produce no visual evidence.
 * Test files under `evidence/` keep the existing `evidence` classification.
 * `index.html` is UI; every non-test path under `src/` is UI unless it is
 * explicitly listed in the pure-rule allow-list (those skip Before / After
 * evidence; test-only importers are never inferred automatically); any other
 * path matching a test file pattern (`.test.`, `.spec.` or `__tests__/`) is
 * `test` and never requires evidence; everything else is `other`. Shell
 * plumbing sources stay `ui` here on purpose: pairing with their colocated
 * unit test is an aggregate decision made by
 * `requiresPrEvidenceForChangedFiles` and `validatePrEvidenceLinks`.
 *
 * @param {string} file Changed file path, using `/` or `\` separators.
 * @returns {'ui' | 'evidence' | 'pure-rule' | 'test' | 'other'}
 */
export function classifyPrEvidenceChangedFile(file) {
  if (typeof file !== 'string') {
    throw new TypeError('changed file path must be a string');
  }
  const normalized = normalizeChangedFilePath(file);
  if (EVIDENCE_PATH_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    if (
      normalized.startsWith('evidence/') &&
      !TEST_FILE_PATTERN.test(normalized) &&
      EVIDENCE_NON_VISUAL_EXTENSION_PATTERN.test(normalized)
    ) {
      return 'other';
    }
    return 'evidence';
  }
  if (TEST_FILE_PATTERN.test(normalized)) {
    return 'test';
  }
  if (normalized === 'index.html') {
    return 'ui';
  }
  if (normalized.startsWith('src/')) {
    return PURE_RULE_SRC_FILES.includes(normalized) ? 'pure-rule' : 'ui';
  }
  return 'other';
}

function validateChangedFiles(changedFiles) {
  if (
    !Array.isArray(changedFiles) ||
    changedFiles.some((file) => typeof file !== 'string')
  ) {
    throw new TypeError('changedFiles must be an array of file paths');
  }
}

function normalizedChangedFileSet(changedFiles) {
  return new Set(changedFiles.map(normalizeChangedFilePath));
}

/**
 * Return the paired colocated unit-test paths required by changed shell
 * plumbing sources but missing from the changed-file list.
 *
 * Only paths in the explicit plumbing allow-list are considered. The result
 * contains normalized test paths in first-seen order, without duplicates; a
 * plumbing source whose paired test is also in `changedFiles` is not reported.
 * Inputs are validated like `requiresPrEvidenceForChangedFiles`.
 *
 * @param {readonly string[]} changedFiles Changed repository paths.
 * @returns {string[]} Missing paired unit-test paths.
 */
export function findMissingPrEvidencePlumbingTests(changedFiles) {
  validateChangedFiles(changedFiles);
  const normalized = normalizedChangedFileSet(changedFiles);
  const missing = [];
  for (const file of normalized) {
    const pairedTest = PLUMBING_TEST_BY_SOURCE.get(file);
    if (
      pairedTest !== undefined &&
      !normalized.has(pairedTest) &&
      !missing.includes(pairedTest)
    ) {
      missing.push(pairedTest);
    }
  }
  return missing;
}

/**
 * Whether any changed path requires Before / After evidence.
 *
 * A non-visual shell plumbing source from the explicit allow-list does not
 * require evidence when its paired colocated unit test is also changed; the
 * source alone still requires evidence, and the same source mixed with any
 * other visual `src/` path (or evidence path) still requires evidence. Every
 * other non-test `src/` path is `ui` even when a test file changed alongside
 * it.
 *
 * @param {readonly string[]} changedFiles Changed repository paths.
 * @returns {boolean}
 */
export function requiresPrEvidenceForChangedFiles(changedFiles) {
  validateChangedFiles(changedFiles);
  const normalized = normalizedChangedFileSet(changedFiles);
  return changedFiles.some((file) => {
    const category = classifyPrEvidenceChangedFile(file);
    if (category !== 'ui' && category !== 'evidence') {
      return false;
    }
    if (category === 'ui') {
      const normalizedFile = normalizeChangedFilePath(file);
      const pairedTest = PLUMBING_TEST_BY_SOURCE.get(normalizedFile);
      if (pairedTest !== undefined && normalized.has(pairedTest)) {
        return false;
      }
    }
    return true;
  });
}

function resolveRequiresEvidence(context) {
  if (context === null || typeof context !== 'object' || Array.isArray(context)) {
    throw new TypeError(
      'PR evidence context must be an object with requiresEvidence or changedFiles',
    );
  }
  const { requiresEvidence, changedFiles } = context;
  if (requiresEvidence !== undefined && typeof requiresEvidence !== 'boolean') {
    throw new TypeError('requiresEvidence must be a boolean');
  }
  if (
    changedFiles !== undefined &&
    (!Array.isArray(changedFiles) ||
      changedFiles.some((file) => typeof file !== 'string'))
  ) {
    throw new TypeError('changedFiles must be an array of file paths');
  }
  if (requiresEvidence !== undefined) {
    return requiresEvidence;
  }
  if (changedFiles === undefined) {
    throw new TypeError(
      'PR evidence context must provide requiresEvidence or changedFiles',
    );
  }
  return requiresPrEvidenceForChangedFiles(changedFiles);
}

function findGroupTokens(text) {
  const tokens = [];
  for (const match of text.matchAll(GROUP_KEYWORD_PATTERN)) {
    tokens.push({
      group: match[1].toLowerCase(),
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return tokens;
}

function distinctTokenGroups(tokens) {
  return new Set(tokens.map((token) => token.group));
}

function tokensOutsideLinks(text, links) {
  return findGroupTokens(text).filter(
    (token) =>
      !links.some(
        (link) => token.start < link.end && token.end > link.start,
      ),
  );
}

function groupForLink(link, tokens, fallbackGroup) {
  let preceding = null;
  let following = null;
  for (const token of tokens) {
    if (token.end <= link.start) {
      if (preceding === null || token.end > preceding.end) {
        preceding = token;
      }
    } else if (token.start >= link.end) {
      if (following === null || token.start < following.start) {
        following = token;
      }
    }
  }
  return preceding?.group ?? following?.group ?? fallbackGroup ?? null;
}

function addLinkGroups(text, links, fallbackGroup, foundGroups) {
  if (links.length === 0) {
    return;
  }
  const tokens = tokensOutsideLinks(text, links);
  for (const link of links) {
    const group = groupForLink(link, tokens, fallbackGroup);
    if (group !== null) {
      foundGroups.add(group);
    }
  }
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith('|')) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed.split('|').map((cell) => cell.trim());
}

function parseTableHeaderGroups(line) {
  const groups = new Map();
  splitTableRow(line).forEach((cell, index) => {
    const distinct = distinctTokenGroups(findGroupTokens(cell));
    if (distinct.size === 1) {
      groups.set(index, [...distinct][0]);
    }
  });
  return groups;
}

function headingGroup(line) {
  const distinct = distinctTokenGroups(findGroupTokens(line));
  if (distinct.size !== 1) {
    return null;
  }
  return [...distinct][0];
}

/** Which of the Before / After groups have at least one evidence link. */
function collectEvidenceGroups(body) {
  const foundGroups = new Set();
  const lines = body.split(/\r?\n/);
  let activeGroup = null;
  let tableGroups = null;
  let inTable = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trim();
    const nextLine = lines[index + 1];
    const isTableHeader =
      line.includes('|') &&
      nextLine !== undefined &&
      TABLE_SEPARATOR_PATTERN.test(nextLine);

    if (isTableHeader) {
      tableGroups = parseTableHeaderGroups(line);
      inTable = true;
      addLinkGroups(line, scanPrEvidenceLinks(line), null, foundGroups);
      continue;
    }

    if (inTable) {
      if (!trimmed.includes('|')) {
        inTable = false;
        tableGroups = null;
      } else if (TABLE_SEPARATOR_PATTERN.test(line)) {
        continue;
      } else {
        splitTableRow(line).forEach((cell, cellIndex) => {
          const links = scanPrEvidenceLinks(cell);
          if (links.length === 0) {
            return;
          }
          const columnGroup = tableGroups?.get(cellIndex) ?? null;
          if (columnGroup !== null) {
            foundGroups.add(columnGroup);
            return;
          }
          addLinkGroups(cell, links, activeGroup, foundGroups);
        });
        continue;
      }
    }

    const heading = HEADING_PATTERN.test(line);
    if (heading) {
      activeGroup = headingGroup(line);
    }

    const links = scanPrEvidenceLinks(line);
    if (links.length > 0) {
      addLinkGroups(line, links, activeGroup, foundGroups);
    } else if (!heading) {
      const standalone = line.match(STANDALONE_GROUP_LINE_PATTERN);
      if (standalone !== null) {
        activeGroup = standalone[1].toLowerCase();
      }
    }
  }

  return foundGroups;
}

function missingEvidenceReason(group) {
  const label = EVIDENCE_GROUP_LABELS[group];
  return `missing ${label} evidence: add at least one GitHub blob/raw link pinned to a commit SHA or "main" under a ${label} label, heading, link text, or table column`;
}

/**
 * Validate a PR description's evidence links for the CI gate.
 *
 * The caller decides whether the PR is a UI/evidence PR: pass
 * `requiresEvidence` for an explicit decision, or `changedFiles` to derive it
 * from the changed paths. `docs/screenshots/`, `public/`, `index.html`, every
 * non-test module under `src/` and visual evidence artifacts under `evidence/`
 * require evidence by default; non-test scripts, source/declarations and
 * Markdown notes under `evidence/` classify as `other`, and only explicitly
 * allow-listed pure-rule/contract paths under `src/`, colocated test files and
 * shell plumbing source/test pairs skip it. When both are provided,
 * `requiresEvidence` wins. At least one of the two must be present; an empty
 * context is rejected instead of silently skipping the check.
 *
 * A UI/evidence PR must have at least one GitHub blob/raw link in a Before
 * group and at least one in an After group. Groups are recognised from
 * headings standing alone, standalone labels, the nearest Before/After keyword
 * on the line (or in the link text), and Markdown table columns whose header
 * names one group. Missing groups are returned as `{ group, reason }` entries
 * in Before-then-After order.
 *
 * Independently of the applicability decision, every blob/raw link in the body
 * whose ref is not `main` or a 7–40 character commit SHA is reported in
 * `issues` as `{ url, ref, reason }`, in document order, using the same
 * contract as `findPrEvidenceLinkIssues`.
 *
 * @param {string} body PR description Markdown.
 * @param {{ requiresEvidence?: boolean, changedFiles?: readonly string[] }} context
 *   Applicability context decided by the caller.
 * @returns {{
 *   ok: boolean,
 *   requiresEvidence: boolean,
 *   missing: Array<{ group: 'before' | 'after', reason: string }>,
 *   issues: Array<{ url: string, ref: string, reason: string }>,
 * }}
 */
export function validatePrEvidenceLinks(body, context) {
  assertBody(body);
  const requiresEvidence = resolveRequiresEvidence(context);
  const issues = findPrEvidenceLinkIssues(body);
  const missing = [];
  if (requiresEvidence) {
    const presentGroups = collectEvidenceGroups(body);
    for (const group of EVIDENCE_GROUPS) {
      if (!presentGroups.has(group)) {
        missing.push({ group, reason: missingEvidenceReason(group) });
      }
    }
  }
  return {
    ok: missing.length === 0 && issues.length === 0,
    requiresEvidence,
    missing,
    issues,
  };
}

/**
 * Describe an arbitrary thrown value for a probe failure reason.
 *
 * @param {unknown} error
 * @returns {string}
 */
function probeErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Probe one evidence URL with a HEAD request and require HTTP 200.
 *
 * The request is aborted when `timeoutMs` elapses, even if the injected fetch
 * ignores abort signals, so a stalled network cannot block the gate. The fetch
 * implementation is injectable to keep unit tests off the real network.
 * Network errors and timeouts resolve to `{ ok: false, status: null, reason }`
 * rather than throwing, so callers can report every failing URL together.
 *
 * @param {string} url Evidence URL to probe.
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 * @returns {Promise<{ url: string, ok: boolean, status: number | null, reason: string | null }>}
 */
export async function probePrEvidenceUrl(url, options = {}) {
  if (typeof url !== 'string' || url.length === 0) {
    throw new TypeError('evidence URL must be a non-empty string');
  }
  const {
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_PR_EVIDENCE_URL_TIMEOUT_MS,
  } = options ?? {};
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('fetchImpl must be a function');
  }
  if (
    typeof timeoutMs !== 'number' ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0
  ) {
    throw new TypeError('timeoutMs must be a positive finite number');
  }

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
    const response = await Promise.race([
      Promise.resolve().then(() =>
        fetchImpl(url, {
          method: 'HEAD',
          redirect: 'follow',
          signal: controller.signal,
        }),
      ),
      timeout,
    ]);
    const status =
      typeof response?.status === 'number' ? response.status : null;
    if (status === 200) {
      return { url, ok: true, status, reason: null };
    }
    return {
      url,
      ok: false,
      status,
      reason:
        status === null ? 'response had no HTTP status' : `HTTP ${status}`,
    };
  } catch (error) {
    return { url, ok: false, status: null, reason: probeErrorMessage(error) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probe every evidence URL in order with the shared timeout and fetch options.
 *
 * @param {readonly string[]} urls Evidence URLs to probe.
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 * @returns {Promise<Array<{ url: string, ok: boolean, status: number | null, reason: string | null }>>}
 */
export async function probePrEvidenceUrls(urls, options = {}) {
  if (!Array.isArray(urls) || urls.some((url) => typeof url !== 'string')) {
    throw new TypeError('urls must be an array of strings');
  }
  return Promise.all(urls.map((url) => probePrEvidenceUrl(url, options)));
}
