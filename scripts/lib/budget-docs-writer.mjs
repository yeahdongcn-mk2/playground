/**
 * Pure writer for the generated budget numbers in README.md,
 * docs/framework.md and docs/score-baseline.json.
 *
 * The same `measureBudget()` report that gates the build is turned into new
 * document text here; the CLI only owns filesystem access. Only the budget
 * numbers and the recorded zhen-sha chunk file name change: every other byte,
 * including the baseline's other fields, key order, indentation and trailing
 * newline, is kept verbatim. Calling the planner again with the same report is
 * a no-op.
 */

import { formatGzipKb, ZHEN_SHA_VIEW_CHUNK } from './budget.mjs';
import { BudgetDocsError, readBudgetDocs } from './budget-docs.mjs';
import { parseBaseline, ScoreBaselineError } from './score.mjs';
import { BASELINE_RELATIVE_PATH } from './score-baseline-freshness.mjs';

const README_PATH = 'README.md';
const FRAMEWORK_PATH = 'docs/framework.md';
const BASELINE_PATH = BASELINE_RELATIVE_PATH;
const README_SECTION = '## 验证';
const FRAMEWORK_SECTION = /^## 14\./;
const README_SECTION_LABEL = '「## 验证」段';
const FRAMEWORK_SECTION_LABEL = '第 14 节';

/** Raised when an input cannot be written back without guessing. */
export class BudgetDocsWriterError extends Error {
  /**
   * @param {string} message
   * @param {string} [path] document the error belongs to
   */
  constructor(message, path) {
    super(message);
    this.name = 'BudgetDocsWriterError';
    if (path !== undefined) this.path = path;
  }
}

const README_ENTRY = /Entry JS: ([0-9]+(?:\.[0-9]+)? KB) \(([0-9]+(?:\.[0-9]+)? KB) gzip\)/d;
const README_ALL_JS = /All JS chunks: ([0-9]+(?:\.[0-9]+)? KB) gzip/d;
const README_CSS = /CSS: ([0-9]+(?:\.[0-9]+)? KB) gzip/d;
const README_ZHEN_SHA = /Zhen Sha view JS: `?(\S+\.js)`? ([0-9]+(?:\.[0-9]+)? KB) gzip/d;

const FRAMEWORK_ENTRY = /入口 JS 约 ([0-9]+(?:\.[0-9]+)? KB) gzip/d;
const FRAMEWORK_ALL_JS =
  /全部 JS chunk 合计 ≤([0-9]+(?:\.[0-9]+)? KB) gzip（当前约 ([0-9]+(?:\.[0-9]+)? KB) gzip）/d;
const FRAMEWORK_ZHEN_SHA =
  /zhen-sha-view-\*\.js\S* 要求合计 ≤([0-9]+(?:\.[0-9]+)? KB) gzip（当前约 ([0-9]+(?:\.[0-9]+)? KB) gzip）/d;
const FRAMEWORK_CURRENT_FILE = /当前文件名 `([^`]+)`/d;

/**
 * Characters the two documents cannot round-trip in a chunk file name: README
 * captures the name with `\S+`, and docs/framework.md writes it inside
 * backticks. `ZHEN_SHA_VIEW_CHUNK` only carries the prefix/suffix contract, so
 * reject whitespace and backticks on top of it before writing either document.
 */
const CHUNK_FILE_UNSAFE = /[\s`]/;

function isDocumentSafeChunkFile(value) {
  return (
    typeof value === 'string' &&
    ZHEN_SHA_VIEW_CHUNK.test(value) &&
    !CHUNK_FILE_UNSAFE.test(value)
  );
}

function describeValue(value) {
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Replace only the selected capture groups of one non-global match, keeping
 * every other character of the line (prefix, backticks, trailing newline and
 * surrounding prose) unchanged.
 *
 * @param {string} line
 * @param {RegExp} pattern pattern with the `d` flag
 * @param {Record<number, string>} replacements capture group index to text
 * @param {string} path
 * @param {string} field
 * @returns {string}
 */
function replaceGroups(line, pattern, replacements, path, field) {
  const match = pattern.exec(line);
  if (match === null) {
    throw new BudgetDocsWriterError(`${path}: 无法解析${field}：${line.trim()}`, path);
  }

  let result = line;
  const edits = Object.entries(replacements)
    .map(([group, value]) => {
      const indices = match.indices?.[Number(group)];
      if (indices === undefined) {
        throw new BudgetDocsWriterError(`${path}: 无法定位${field}的第 ${group} 个捕获组`, path);
      }
      return { start: indices[0], end: indices[1], value };
    })
    .sort((left, right) => right.start - left.start);

  for (const edit of edits) {
    result = `${result.slice(0, edit.start)}${edit.value}${result.slice(edit.end)}`;
  }
  return result;
}

/**
 * Resolve one level-2 section to line-index bounds. Lines are split on `\n`
 * (not `\r?\n`) so rewriting keeps CRLF endings and every other byte intact.
 *
 * @param {string[]} lines
 * @param {string} path
 * @param {string} heading
 * @param {(line: string) => boolean} isHeading
 * @returns {{ start: number, end: number }}
 */
function locateSection(lines, path, heading, isHeading) {
  const headingIndexes = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (isHeading(lines[index])) headingIndexes.push(index);
  }

  if (headingIndexes.length === 0) {
    throw new BudgetDocsWriterError(`${path}: 找不到「${heading}」小节`, path);
  }
  if (headingIndexes.length > 1) {
    throw new BudgetDocsWriterError(
      `${path}: 找到 ${headingIndexes.length} 个「${heading}」小节，应恰好一个`,
      path,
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
 * Locate the single line of a section containing `marker`.
 *
 * @param {string[]} lines
 * @param {{ start: number, end: number }} section
 * @param {string} marker
 * @param {string} path
 * @param {string} sectionLabel
 * @returns {number} global line index
 */
function findUniqueLineIndex(lines, section, marker, path, sectionLabel) {
  let found = -1;
  for (let index = section.start; index < section.end; index += 1) {
    if (!lines[index].includes(marker)) continue;
    if (found !== -1) {
      throw new BudgetDocsWriterError(
        `${path}: ${sectionLabel}包含「${marker}」的行应恰好一行，实际多行`,
        path,
      );
    }
    found = index;
  }

  if (found === -1) {
    throw new BudgetDocsWriterError(
      `${path}: ${sectionLabel}缺少包含「${marker}」的行`,
      path,
    );
  }
  const occurrences = lines[found].split(marker).length - 1;
  if (occurrences > 1) {
    throw new BudgetDocsWriterError(
      `${path}: ${sectionLabel}包含「${marker}」的行出现了 ${occurrences} 次，应恰好一次`,
      path,
    );
  }
  return found;
}

function requireNonNegativeInteger(value, label) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new BudgetDocsWriterError(
      `${README_PATH}: 预算报告 ${label} 必须是 >= 0 的整数（实际：${describeValue(value)}）`,
      README_PATH,
    );
  }
  return value;
}

function requireObject(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new BudgetDocsWriterError(
      `${README_PATH}: 预算报告 ${label} 必须是对象（实际：${describeValue(value)}）`,
      README_PATH,
    );
  }
  return value;
}

/**
 * Validate only the parts of a `measureBudget()` report the writer consumes,
 * returning a normalized view. Multiple or missing zhen-sha chunks are
 * rejected because both documents only have room for one chunk name.
 *
 * @param {unknown} report
 */
function normalizeReport(report) {
  const root = requireObject(report, 'report');
  const entry = requireObject(root.entry, 'entry');
  const allJs = requireObject(root.allJs, 'allJs');
  const zhenSha = requireObject(root.zhenSha, 'zhenSha');
  const chunks = zhenSha.chunks;
  if (!Array.isArray(chunks)) {
    throw new BudgetDocsWriterError(
      `${README_PATH}: 预算报告 zhenSha.chunks 必须是数组（实际：${describeValue(chunks)}）`,
      README_PATH,
    );
  }
  if (chunks.length !== 1) {
    throw new BudgetDocsWriterError(
      `${README_PATH}: Zhen Sha view JS 预算行只支持恰好一个 zhen-sha-view chunk（${FRAMEWORK_PATH} 第 14 节同样只记录一个当前文件名），实际 ${chunks.length} 个：${chunks
        .map((chunk) => describeValue(chunk?.file))
        .join(', ')}`,
      README_PATH,
    );
  }
  const chunk = requireObject(chunks[0], 'zhenSha.chunks[0]');
  if (!isDocumentSafeChunkFile(chunk.file)) {
    throw new BudgetDocsWriterError(
      `${README_PATH}: 预算报告 zhenSha.chunks[0].file 必须是 zhen-sha-view-*.js 且不含空白或反引号（实际：${describeValue(chunk.file)}）`,
      README_PATH,
    );
  }

  return {
    entry: {
      bytes: requireNonNegativeInteger(entry.bytes, 'entry.bytes'),
      gzipBytes: requireNonNegativeInteger(entry.gzipBytes, 'entry.gzipBytes'),
    },
    allJs: {
      gzipBytes: requireNonNegativeInteger(allJs.gzipBytes, 'allJs.gzipBytes'),
    },
    cssGzipBytes: requireNonNegativeInteger(root.cssGzipBytes, 'cssGzipBytes'),
    zhenSha: {
      file: chunk.file,
      gzipBytes: requireNonNegativeInteger(zhenSha.gzipBytes, 'zhenSha.gzipBytes'),
    },
  };
}

function rewriteReadme(readme, report) {
  const lines = readme.split('\n');
  const section = locateSection(
    lines,
    README_PATH,
    README_SECTION,
    (line) => line.trim() === README_SECTION,
  );

  const entryIndex = findUniqueLineIndex(
    lines,
    section,
    'Entry JS:',
    README_PATH,
    README_SECTION_LABEL,
  );
  lines[entryIndex] = replaceGroups(
    lines[entryIndex],
    README_ENTRY,
    {
      1: formatGzipKb(report.entry.bytes),
      2: formatGzipKb(report.entry.gzipBytes),
    },
    README_PATH,
    'Entry JS 行',
  );

  const allJsIndex = findUniqueLineIndex(
    lines,
    section,
    'All JS chunks:',
    README_PATH,
    README_SECTION_LABEL,
  );
  lines[allJsIndex] = replaceGroups(
    lines[allJsIndex],
    README_ALL_JS,
    { 1: formatGzipKb(report.allJs.gzipBytes) },
    README_PATH,
    'All JS chunks 行',
  );

  const cssIndex = findUniqueLineIndex(
    lines,
    section,
    'CSS:',
    README_PATH,
    README_SECTION_LABEL,
  );
  lines[cssIndex] = replaceGroups(
    lines[cssIndex],
    README_CSS,
    { 1: formatGzipKb(report.cssGzipBytes) },
    README_PATH,
    'CSS 行',
  );

  const zhenShaIndex = findUniqueLineIndex(
    lines,
    section,
    'Zhen Sha view JS:',
    README_PATH,
    README_SECTION_LABEL,
  );
  lines[zhenShaIndex] = replaceGroups(
    lines[zhenShaIndex],
    README_ZHEN_SHA,
    {
      1: report.zhenSha.file,
      2: formatGzipKb(report.zhenSha.gzipBytes),
    },
    README_PATH,
    'Zhen Sha view JS 行',
  );

  return lines.join('\n');
}

function rewriteFramework(framework, report) {
  const lines = framework.split('\n');
  const section = locateSection(
    lines,
    FRAMEWORK_PATH,
    '第 14 节',
    (line) => FRAMEWORK_SECTION.test(line.trim()),
  );

  const bulletIndex = findUniqueLineIndex(
    lines,
    section,
    '入口 JS 约',
    FRAMEWORK_PATH,
    FRAMEWORK_SECTION_LABEL,
  );
  let bullet = lines[bulletIndex];
  bullet = replaceGroups(
    bullet,
    FRAMEWORK_ENTRY,
    { 1: formatGzipKb(report.entry.gzipBytes) },
    FRAMEWORK_PATH,
    '入口 JS gzip 体积',
  );
  bullet = replaceGroups(
    bullet,
    FRAMEWORK_ALL_JS,
    { 2: formatGzipKb(report.allJs.gzipBytes) },
    FRAMEWORK_PATH,
    '全部 JS chunk gzip 体积',
  );
  bullet = replaceGroups(
    bullet,
    FRAMEWORK_ZHEN_SHA,
    { 2: formatGzipKb(report.zhenSha.gzipBytes) },
    FRAMEWORK_PATH,
    'Zhen Sha view JS gzip 体积',
  );
  lines[bulletIndex] = bullet;

  let fileLineIndex = -1;
  let fileOccurrences = 0;
  for (let index = section.start; index < section.end; index += 1) {
    const occurrences = lines[index].split('当前文件名').length - 1;
    if (occurrences === 0) continue;
    if (fileLineIndex === -1) fileLineIndex = index;
    fileOccurrences += occurrences;
  }
  if (fileOccurrences === 0) {
    throw new BudgetDocsWriterError(
      `${FRAMEWORK_PATH}: 第 14 节缺少「当前文件名」`,
      FRAMEWORK_PATH,
    );
  }
  if (fileOccurrences > 1) {
    throw new BudgetDocsWriterError(
      `${FRAMEWORK_PATH}: 第 14 节「当前文件名」应恰好一次，实际 ${fileOccurrences} 次`,
      FRAMEWORK_PATH,
    );
  }

  const fileLine = lines[fileLineIndex];
  const fileMatch = FRAMEWORK_CURRENT_FILE.exec(fileLine);
  if (fileMatch === null) {
    throw new BudgetDocsWriterError(
      `${FRAMEWORK_PATH}: 第 14 节无法解析当前文件名：${fileLine.trim()}`,
      FRAMEWORK_PATH,
    );
  }
  const documentedFile = fileMatch[1];
  if (!isDocumentSafeChunkFile(documentedFile)) {
    throw new BudgetDocsWriterError(
      `${FRAMEWORK_PATH}: 第 14 节当前文件名不是 zhen-sha-view-*.js 且不含空白或反引号（实际：${String(documentedFile)}）`,
      FRAMEWORK_PATH,
    );
  }
  lines[fileLineIndex] = replaceGroups(
    fileLine,
    FRAMEWORK_CURRENT_FILE,
    { 1: report.zhenSha.file },
    FRAMEWORK_PATH,
    '当前文件名',
  );

  return lines.join('\n');
}

/**
 * Locate one top-level raw JSON literal for `field`, rejecting missing or
 * duplicated occurrences so an ambiguous file is never rewritten.
 *
 * @param {string} text
 * @param {string} field
 * @param {string} path
 */
function locateJsonField(text, field, path) {
  const pattern = new RegExp(
    `("${field}"\\s*:\\s*)(null|true|false|-?(?:0|[1-9]\\d*)(?:\\.\\d+)?(?:[eE][+-]?\\d+)?|"(?:[^"\\\\]|\\\\.)*")`,
    'g',
  );
  const matches = [...text.matchAll(pattern)];
  if (matches.length !== 1) {
    throw new BudgetDocsWriterError(
      `${path}: 期望恰好一个 "${field}" 字段，实际找到 ${matches.length} 个`,
      path,
    );
  }
  const match = matches[0];
  const prefix = match[1];
  const raw = match[2];
  if (prefix === undefined || raw === undefined || match.index === undefined) {
    throw new BudgetDocsWriterError(`${path}: 无法定位 "${field}" 的数值`, path);
  }
  const valueStart = match.index + prefix.length;
  return { raw, valueStart, valueEnd: valueStart + raw.length };
}

/**
 * Replace only the raw number token of one baseline field, keeping the rest of
 * the JSON file byte-for-byte identical.
 *
 * @param {string} text
 * @param {'entryGzipBytes' | 'totalJsGzipBytes'} field
 * @param {number} target
 * @param {ReturnType<typeof parseBaseline>} baseline
 * @returns {string}
 */
function rewriteBaselineField(text, field, target, baseline) {
  const located = locateJsonField(text, field, BASELINE_PATH);
  let rawValue;
  try {
    rawValue = JSON.parse(located.raw);
  } catch {
    throw new BudgetDocsWriterError(
      `${BASELINE_PATH}: 无法解析 "${field}" 的 JSON 值：${located.raw}`,
      BASELINE_PATH,
    );
  }
  if (!Object.is(rawValue, baseline[field])) {
    throw new BudgetDocsWriterError(
      `${BASELINE_PATH}: "${field}" 文本值 ${located.raw} 与解析值 ${describeValue(baseline[field])} 不一致`,
      BASELINE_PATH,
    );
  }
  if (Object.is(rawValue, target)) return text;
  return `${text.slice(0, located.valueStart)}${target}${text.slice(located.valueEnd)}`;
}

function rewriteBaseline(baselineText, baseline, report) {
  let after = rewriteBaselineField(
    baselineText,
    'entryGzipBytes',
    report.entry.gzipBytes,
    baseline,
  );
  after = rewriteBaselineField(
    after,
    'totalJsGzipBytes',
    report.allJs.gzipBytes,
    baseline,
  );
  return after;
}

/**
 * Plan the three generated-document writes for one `measureBudget()` report
 * without touching the file system.
 *
 * Every `after` text is accepted by `readBudgetDocs()` /
 * `compareBudgetDocs()` and `parseBaseline()` / `compareBaselineBytes()` for
 * the same report. Only budget numbers and the current zhen-sha chunk name
 * change; unrelated text, baseline fields, JSON formatting and line endings
 * stay byte-for-byte identical, and planning twice with the same report
 * produces no diff.
 *
 * Throws `BudgetDocsWriterError` (with `.path`) for missing, duplicated or
 * unparseable budget lines, a malformed baseline, or a report that does not
 * carry exactly one zhen-sha view chunk.
 *
 * `input` is optional only so a missing call argument raises a path-named
 * `BudgetDocsWriterError` instead of a `TypeError`; all four fields are still
 * required for a usable plan.
 *
 * @param {{ readme: string, framework: string, baselineText: string, report: import('./budget.mjs').BudgetReport }} [input]
 * @returns {{
 *   readme: { path: string, after: string, changed: boolean },
 *   framework: { path: string, after: string, changed: boolean },
 *   baseline: { path: string, after: string, changed: boolean },
 *   files: Array<{ path: string, after: string, changed: boolean }>,
 *   changedPaths: string[],
 * }}
 */
export function planBudgetDocsWrites(input = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new BudgetDocsWriterError(
      `${README_PATH}: planBudgetDocsWrites 需要一个包含 readme、framework、baselineText、report 的对象`,
      README_PATH,
    );
  }
  const { readme, framework, baselineText, report } = input;

  try {
    readBudgetDocs({ readme, framework });
  } catch (error) {
    if (error instanceof BudgetDocsError) {
      throw new BudgetDocsWriterError(error.message, error.path);
    }
    throw error;
  }

  const measured = normalizeReport(report);

  if (typeof baselineText !== 'string') {
    throw new BudgetDocsWriterError(
      `${BASELINE_PATH}: 需要基线文本（string）`,
      BASELINE_PATH,
    );
  }
  let baseline;
  try {
    baseline = parseBaseline(baselineText, BASELINE_PATH);
  } catch (error) {
    if (error instanceof ScoreBaselineError) {
      throw new BudgetDocsWriterError(error.message, BASELINE_PATH);
    }
    throw error;
  }

  const readmeAfter = rewriteReadme(readme, measured);
  const frameworkAfter = rewriteFramework(framework, measured);
  const baselineAfter = rewriteBaseline(baselineText, baseline, measured);

  const readmeWrite = {
    path: README_PATH,
    after: readmeAfter,
    changed: readmeAfter !== readme,
  };
  const frameworkWrite = {
    path: FRAMEWORK_PATH,
    after: frameworkAfter,
    changed: frameworkAfter !== framework,
  };
  const baselineWrite = {
    path: BASELINE_PATH,
    after: baselineAfter,
    changed: baselineAfter !== baselineText,
  };

  const files = [readmeWrite, frameworkWrite, baselineWrite];
  const changedPaths = files.filter((file) => file.changed).map((file) => file.path);
  return {
    readme: readmeWrite,
    framework: frameworkWrite,
    baseline: baselineWrite,
    files,
    changedPaths,
  };
}
