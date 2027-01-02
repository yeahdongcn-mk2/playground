/**
 * Shared syntax for the generated budget documents: README.md's "## 验证"
 * section and docs/framework.md section 14.
 *
 * The reader (`budget-docs.mjs`) and the writer (`budget-docs-writer.mjs`)
 * both consume these constants and locators so a budget line format, section
 * heading, section range or unique-line rule is defined only once. Each budget
 * line pattern carries the `d` flag: the reader reads numbers and chunk names
 * from the same capture groups, while the writer uses `match.indices` to
 * replace only the selected capture group ranges.
 *
 * Numeric captures keep the ` KB` suffix that the writer formats with
 * `formatGzipKb()`, so parse captured values through `parseBudgetKb()` instead
 * of `Number()`. The chunk filename capture is always a plain filename without
 * surrounding backticks.
 */

export const README_PATH = 'README.md';
export const FRAMEWORK_PATH = 'docs/framework.md';

export const README_SECTION = '## 验证';
export const FRAMEWORK_SECTION = /^## 14\./;
export const README_SECTION_LABEL = '「## 验证」段';
export const FRAMEWORK_SECTION_LABEL = '第 14 节';

/** The seven budget line patterns, each with the `d` flag for writer indices. */
export const README_ENTRY =
  /Entry JS: ([0-9]+(?:\.[0-9]+)? KB) \(([0-9]+(?:\.[0-9]+)? KB) gzip\)/d;
export const README_ALL_JS = /All JS chunks: ([0-9]+(?:\.[0-9]+)? KB) gzip/d;
export const README_CSS = /CSS: ([0-9]+(?:\.[0-9]+)? KB) gzip/d;
export const README_ZHEN_SHA =
  /Zhen Sha view JS: `?(\S+\.js)`? ([0-9]+(?:\.[0-9]+)? KB) gzip/d;

export const FRAMEWORK_ENTRY = /入口 JS 约 ([0-9]+(?:\.[0-9]+)? KB) gzip/d;
export const FRAMEWORK_ALL_JS =
  /全部 JS chunk 合计 ≤([0-9]+(?:\.[0-9]+)? KB) gzip（当前约 ([0-9]+(?:\.[0-9]+)? KB) gzip）/d;
export const FRAMEWORK_ZHEN_SHA =
  /zhen-sha-view-\*\.js\S* 要求合计 ≤([0-9]+(?:\.[0-9]+)? KB) gzip（当前约 ([0-9]+(?:\.[0-9]+)? KB) gzip）/d;

/** Section 14's single backticked current zhen-sha chunk filename. */
export const FRAMEWORK_CURRENT_FILE = /当前文件名 `([^`]+)`/d;

/** README's "## 验证" section contract. */
export const README_SECTION_SPEC = Object.freeze({
  path: README_PATH,
  heading: README_SECTION,
  label: README_SECTION_LABEL,
  isHeading: (line) => line.trim() === README_SECTION,
});

/** docs/framework.md section 14 contract. */
export const FRAMEWORK_SECTION_SPEC = Object.freeze({
  path: FRAMEWORK_PATH,
  heading: FRAMEWORK_SECTION_LABEL,
  label: FRAMEWORK_SECTION_LABEL,
  isHeading: (line) => FRAMEWORK_SECTION.test(line.trim()),
});

/**
 * Marker, error field label and pattern for each README budget line. Keep the
 * pattern references identical to the exported constants above so callers can
 * import either form.
 */
export const README_BUDGET_LINES = Object.freeze({
  entry: Object.freeze({
    marker: 'Entry JS:',
    field: 'Entry JS 行',
    pattern: README_ENTRY,
  }),
  allJs: Object.freeze({
    marker: 'All JS chunks:',
    field: 'All JS chunks 行',
    pattern: README_ALL_JS,
  }),
  css: Object.freeze({
    marker: 'CSS:',
    field: 'CSS 行',
    pattern: README_CSS,
  }),
  zhenSha: Object.freeze({
    marker: 'Zhen Sha view JS:',
    field: 'Zhen Sha view JS 行',
    pattern: README_ZHEN_SHA,
  }),
});

/** Marker, error field label and pattern for each section 14 budget line. */
export const FRAMEWORK_BUDGET_LINES = Object.freeze({
  entry: Object.freeze({
    marker: '入口 JS 约',
    field: '入口 JS gzip 体积',
    pattern: FRAMEWORK_ENTRY,
  }),
  allJs: Object.freeze({
    marker: '入口 JS 约',
    field: '全部 JS chunk gzip 体积',
    pattern: FRAMEWORK_ALL_JS,
  }),
  zhenSha: Object.freeze({
    marker: '入口 JS 约',
    field: 'Zhen Sha view JS gzip 体积',
    pattern: FRAMEWORK_ZHEN_SHA,
  }),
});

/** Marker, error field label and pattern for section 14's current filename. */
export const FRAMEWORK_CURRENT_FILE_LINE = Object.freeze({
  marker: '当前文件名',
  field: '当前文件名',
  pattern: FRAMEWORK_CURRENT_FILE,
});

/** Raised by the shared locators when a document breaks the syntax contract. */
export class BudgetDocsSyntaxError extends Error {
  /**
   * @param {string} message
   * @param {string} [path] document the error belongs to
   */
  constructor(message, path) {
    super(message);
    this.name = 'BudgetDocsSyntaxError';
    if (path !== undefined) this.path = path;
  }
}

const KB_VALUE = /^([0-9]+(?:\.[0-9]+)?) KB$/;

/**
 * Parse one numeric capture (for example `"174.38 KB"`) into its KB number.
 *
 * @param {string} value
 * @returns {number}
 */
export function parseBudgetKb(value) {
  const text = String(value);
  const match = KB_VALUE.exec(text);
  if (match === null || match[1] === undefined) {
    throw new BudgetDocsSyntaxError(`无法把「${text}」解析为 KB 数值`);
  }
  return Number(match[1]);
}

/**
 * Resolve one level-2 section to `[start, end)` line-index bounds, excluding
 * the heading line and the next level-2 heading. Exactly one matching heading
 * is required so a stray duplicate cannot shadow the documented values.
 *
 * `ErrorClass` lets the reader and writer raise their own path-carrying error
 * class while sharing the same messages and locator behavior.
 *
 * @param {readonly string[]} lines
 * @param {{
 *   path: string,
 *   heading: string,
 *   label: string,
 *   isHeading: (line: string) => boolean,
 * }} spec
 * @param {new (message: string, path?: string) => Error} [ErrorClass]
 * @returns {{ start: number, end: number }}
 */
export function locateSection(lines, spec, ErrorClass = BudgetDocsSyntaxError) {
  const headingIndexes = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (spec.isHeading(lines[index])) headingIndexes.push(index);
  }

  if (headingIndexes.length === 0) {
    throw new ErrorClass(
      `${spec.path}: 找不到「${spec.heading}」小节`,
      spec.path,
    );
  }
  if (headingIndexes.length > 1) {
    throw new ErrorClass(
      `${spec.path}: 找到 ${headingIndexes.length} 个「${spec.heading}」小节，应恰好一个`,
      spec.path,
    );
  }

  const start = headingIndexes[0] + 1;
  let end = lines.length;
  for (let index = start; index < lines.length; index += 1) {
    if (lines[index].trim().startsWith('## ')) {
      end = index;
      break;
    }
  }
  return { start, end };
}

/**
 * The body lines of one level-2 section (heading and following heading
 * excluded). Reader-side splitting accepts LF or CRLF.
 *
 * @param {string} text
 * @param {{
 *   path: string,
 *   heading: string,
 *   label: string,
 *   isHeading: (line: string) => boolean,
 * }} spec
 * @param {new (message: string, path?: string) => Error} [ErrorClass]
 * @returns {string[]}
 */
export function sectionLines(text, spec, ErrorClass = BudgetDocsSyntaxError) {
  const lines = String(text).split(/\r?\n/);
  const { start, end } = locateSection(lines, spec, ErrorClass);
  return lines.slice(start, end);
}

/**
 * Locate the single line of `lines.slice(start, end)` containing `marker`.
 * A missing line, multiple matching lines, or multiple marker occurrences on
 * one line all raise an error instead of silently taking a first match.
 *
 * @param {readonly string[]} lines
 * @param {number} start
 * @param {number} end
 * @param {string} marker
 * @param {string} path
 * @param {string} sectionLabel
 * @param {new (message: string, path?: string) => Error} ErrorClass
 * @returns {number}
 */
function findUniqueLineInRange(
  lines,
  start,
  end,
  marker,
  path,
  sectionLabel,
  ErrorClass,
) {
  let found = -1;
  let matches = 0;
  for (let index = start; index < end; index += 1) {
    if (!lines[index].includes(marker)) continue;
    matches += 1;
    if (found === -1) found = index;
  }

  if (matches === 0) {
    throw new ErrorClass(
      `${path}: ${sectionLabel}缺少包含「${marker}」的行`,
      path,
    );
  }
  if (matches > 1) {
    throw new ErrorClass(
      `${path}: ${sectionLabel}包含「${marker}」的行应恰好一行，实际 ${matches} 行`,
      path,
    );
  }
  const occurrences = lines[found].split(marker).length - 1;
  if (occurrences > 1) {
    throw new ErrorClass(
      `${path}: ${sectionLabel}包含「${marker}」的行出现了 ${occurrences} 次，应恰好一次`,
      path,
    );
  }
  return found;
}

/**
 * The global line index of the unique line in `section` containing `marker`.
 *
 * @param {readonly string[]} lines
 * @param {{ start: number, end: number }} section
 * @param {string} marker
 * @param {string} path
 * @param {string} sectionLabel
 * @param {new (message: string, path?: string) => Error} [ErrorClass]
 * @returns {number}
 */
export function findUniqueLineIndex(
  lines,
  section,
  marker,
  path,
  sectionLabel,
  ErrorClass = BudgetDocsSyntaxError,
) {
  return findUniqueLineInRange(
    lines,
    section.start,
    section.end,
    marker,
    path,
    sectionLabel,
    ErrorClass,
  );
}

/**
 * The only line among `lines` containing `marker`.
 *
 * @param {readonly string[]} lines
 * @param {string} marker
 * @param {string} path
 * @param {string} sectionLabel
 * @param {new (message: string, path?: string) => Error} [ErrorClass]
 * @returns {string}
 */
export function uniqueLine(
  lines,
  marker,
  path,
  sectionLabel,
  ErrorClass = BudgetDocsSyntaxError,
) {
  const index = findUniqueLineInRange(
    lines,
    0,
    lines.length,
    marker,
    path,
    sectionLabel,
    ErrorClass,
  );
  return lines[index];
}
