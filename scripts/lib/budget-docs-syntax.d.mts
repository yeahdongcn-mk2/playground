/** Contract for one level-2 section in a generated budget document. */
export interface BudgetSectionSpec {
  /** Repository-relative document path used in error messages. */
  readonly path: 'README.md' | 'docs/framework.md';
  /** Human-readable heading included in error messages. */
  readonly heading: string;
  /** Section label used as the prefix of unique-line error messages. */
  readonly label: string;
  /** Whether one document line is this section's heading. */
  readonly isHeading: (line: string) => boolean;
}

/** One budget line pattern plus the marker and field label used to locate it. */
export interface BudgetLineSpec {
  /** Text marker used for the unique-line lookup. */
  readonly marker: string;
  /** Field label used in parse/rewrite error messages. */
  readonly field: string;
  /** Shared pattern with the `d` flag for writer capture-group indices. */
  readonly pattern: RegExp;
}

/** `[start, end)` line-index bounds of one section body. */
export interface BudgetSectionRange {
  /** First body line index (the heading line is excluded). */
  readonly start: number;
  /** Exclusive end index (the next level-2 heading or document end). */
  readonly end: number;
}

/** Constructor shape shared by the reader and writer error classes. */
export type BudgetDocsSyntaxErrorConstructor = new (
  message: string,
  path?: string,
) => Error & { readonly path?: string };

export const README_PATH: 'README.md';
export const FRAMEWORK_PATH: 'docs/framework.md';

export const README_SECTION: '## 验证';
export const FRAMEWORK_SECTION: RegExp;
export const README_SECTION_LABEL: '「## 验证」段';
export const FRAMEWORK_SECTION_LABEL: '第 14 节';

/**
 * Seven budget line patterns. Number captures include the ` KB` suffix
 * (`formatGzipKb()` output) and are parsed through `parseBudgetKb()`. Every
 * pattern carries the `d` flag so the writer can replace capture-group ranges
 * by `match.indices`.
 */
export const README_ENTRY: RegExp;
export const README_ALL_JS: RegExp;
export const README_CSS: RegExp;
export const README_ZHEN_SHA: RegExp;
export const FRAMEWORK_ENTRY: RegExp;
export const FRAMEWORK_ALL_JS: RegExp;
export const FRAMEWORK_ZHEN_SHA: RegExp;

/** Section 14's backticked current zhen-sha chunk filename pattern. */
export const FRAMEWORK_CURRENT_FILE: RegExp;

/** README "验证" section heading and boundary contract. */
export const README_SECTION_SPEC: BudgetSectionSpec;
/** docs/framework.md section 14 heading and boundary contract. */
export const FRAMEWORK_SECTION_SPEC: BudgetSectionSpec;

/** Marker, field and pattern for the four README budget lines. */
export const README_BUDGET_LINES: Readonly<{
  entry: BudgetLineSpec;
  allJs: BudgetLineSpec;
  css: BudgetLineSpec;
  zhenSha: BudgetLineSpec;
}>;

/** Marker, field and pattern for the three section 14 budget lines. */
export const FRAMEWORK_BUDGET_LINES: Readonly<{
  entry: BudgetLineSpec;
  allJs: BudgetLineSpec;
  zhenSha: BudgetLineSpec;
}>;

/** Marker, field and pattern for section 14's current chunk filename. */
export const FRAMEWORK_CURRENT_FILE_LINE: BudgetLineSpec;

/** Raised by the shared locators when a document breaks the syntax contract. */
export class BudgetDocsSyntaxError extends Error {
  constructor(message: string, path?: string);
  /** Document the error belongs to. */
  readonly path?: string;
}

/** Parse one numeric capture such as `"174.38 KB"` into its KB number. */
export function parseBudgetKb(value: string): number;

/**
 * Resolve one level-2 section to `[start, end)` line-index bounds, excluding
 * the heading and the next level-2 heading. Missing or duplicated headings
 * throw `ErrorClass` (default `BudgetDocsSyntaxError`) with `.path` set.
 */
export function locateSection(
  lines: readonly string[],
  spec: BudgetSectionSpec,
  ErrorClass?: BudgetDocsSyntaxErrorConstructor,
): BudgetSectionRange;

/** The body lines of one level-2 section, excluding both headings. */
export function sectionLines(
  text: string,
  spec: BudgetSectionSpec,
  ErrorClass?: BudgetDocsSyntaxErrorConstructor,
): string[];

/**
 * Global line index of the unique line in `section` containing `marker`.
 * Missing, duplicated or repeatedly-marked lines throw `ErrorClass` with
 * `.path` set.
 */
export function findUniqueLineIndex(
  lines: readonly string[],
  section: BudgetSectionRange,
  marker: string,
  path: string,
  sectionLabel: string,
  ErrorClass?: BudgetDocsSyntaxErrorConstructor,
): number;

/** The unique line among `lines` containing `marker`. */
export function uniqueLine(
  lines: readonly string[],
  marker: string,
  path: string,
  sectionLabel: string,
  ErrorClass?: BudgetDocsSyntaxErrorConstructor,
): string;
