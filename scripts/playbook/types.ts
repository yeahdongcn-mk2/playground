/**
 * Data contract for the build-time playbook (#2164 t1).
 *
 * Content modules (`content/games.ts`, `content/system.ts`) only depend on
 * this file: they describe chapters, entries and body blocks as plain,
 * statically determinable data. A renderer owns HTML, escaping and base paths;
 * it never has to decide facts on the content's behalf.
 *
 * Stable anchors:
 * - Every `PlaybookOrdered.id` is a stable HTML anchor id without the leading
 *   `#`, for example `game-snake` or `system-daily`.
 * - Ids match {@link PLAYBOOK_ANCHOR_ID_PATTERN} and are unique across a
 *   document.
 * - Canonical ordering is `order` ascending, then `id` ascending, so equal
 *   orders can never make the output depend on insertion order.
 *
 * Body blocks are deliberately a small closed union. Future content tasks can
 * extend it together with the renderer; an empty `blocks` array (the t1
 * skeleton) is always valid.
 */

/** Pattern every chapter or entry anchor id must match (without `#`). */
export const PLAYBOOK_ANCHOR_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Closed set of body block discriminants the renderer must know. */
export const PLAYBOOK_BODY_BLOCK_KINDS = Object.freeze([
  'paragraph',
  'list',
  'links',
  'table',
  'code',
  'note',
] as const);

export type PlaybookBodyBlockKind = (typeof PLAYBOOK_BODY_BLOCK_KINDS)[number];

/** Stable anchor id without the leading `#`. */
export type PlaybookAnchorId = string;

/** Fields shared by every anchorable, explicitly ordered item. */
export interface PlaybookOrdered {
  /** Stable anchor id without `#`; also exposed as the HTML `id`. */
  readonly id: PlaybookAnchorId;
  /** Canonical sort position within its parent list. */
  readonly order: number;
}

/**
 * An internal link rendered as an ordinary `<a href>` (no script needed).
 *
 * `href` stays deployment-independent data; the renderer resolves it against
 * the page's `basePath`:
 * - A hash route (`#/...`, e.g. `#/games/snake` or `#/daily`) points at the
 *   site's SPA entry and renders as `${basePath}#/...` (`/#/daily` under `/`,
 *   `/playground/#/daily` under `/playground/`).
 * - An in-page fragment (`#game-snake`, `#system-daily`, ...) stays a `#...`
 *   fragment on the playbook page.
 * - A root-relative path is rebased under the deployment base, relative paths
 *   stay relative, and off-site or base-escaping targets are rejected.
 */
export interface PlaybookLink {
  /** Target path, in-page fragment (`#game-snake`) or hash route (`#/games/snake`). */
  readonly href: string;
  /** Visible link text. */
  readonly label: string;
}

/** A single prose block inside an entry. */
export type PlaybookBodyBlock =
  | { readonly kind: 'paragraph'; readonly text: string }
  | {
      readonly kind: 'list';
      readonly ordered?: boolean;
      readonly items: readonly string[];
    }
  | { readonly kind: 'links'; readonly items: readonly PlaybookLink[] }
  | {
      readonly kind: 'table';
      readonly caption?: string;
      readonly columns: readonly string[];
      readonly rows: readonly (readonly string[])[];
    }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'note'; readonly text: string };

/** One anchored subsection of a chapter. */
export interface PlaybookEntry extends PlaybookOrdered {
  readonly title: string;
  readonly blocks: readonly PlaybookBodyBlock[];
}

/** One anchored top-level chapter. */
export interface PlaybookChapter extends PlaybookOrdered {
  readonly title: string;
  /** Optional one-line lead; omitted by the empty skeleton. */
  readonly summary?: string;
  readonly entries: readonly PlaybookEntry[];
}

/** Content handed to `renderPlaybookPage({ content, basePath })`. */
export interface PlaybookContent {
  /** Chapters in canonical order; see {@link sortPlaybookChapters}. */
  readonly chapters: readonly PlaybookChapter[];
}

/** True when `value` is a valid stable anchor id. */
export function isPlaybookAnchorId(value: string): boolean {
  return PLAYBOOK_ANCHOR_ID_PATTERN.test(value);
}

/** Canonical in-page anchor for a stable anchor id. */
export function playbookAnchorHref(id: PlaybookAnchorId): string {
  return `#${id}`;
}

/**
 * Canonical ordering: `order` ascending, then `id` ascending.
 *
 * The id tie-break makes the result independent of input order even when two
 * items accidentally share an `order`, which keeps generated HTML byte-stable.
 */
export function comparePlaybookOrder(
  left: PlaybookOrdered,
  right: PlaybookOrdered,
): number {
  if (left.order !== right.order) return left.order - right.order;
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}

/** Returns a newly sorted chapter list; the input array is never mutated. */
export function sortPlaybookChapters(
  chapters: readonly PlaybookChapter[],
): readonly PlaybookChapter[] {
  return [...chapters].sort(comparePlaybookOrder);
}

/** Returns a newly sorted entry list; the input array is never mutated. */
export function sortPlaybookEntries(
  entries: readonly PlaybookEntry[],
): readonly PlaybookEntry[] {
  return [...entries].sort(comparePlaybookOrder);
}
