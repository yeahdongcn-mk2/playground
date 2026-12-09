import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for `docs/save-transfer-test.md` (Issue #905 t4).
 *
 * The document is the empty template a real person fills in later (#906), so
 * this test never judges the recorded answers: it only checks that the
 * template keeps exactly three participant sections, every required field in
 * the documented order, a link to `#/records`, and no prefilled device,
 * result or conclusion values. Any future filled-in copy belongs elsewhere or
 * must relax this guard deliberately; deleting a section or field, or leaving
 * an answer in the template, fails with the offending section and field.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOC_PATH = join(ROOT, 'docs', 'save-transfer-test.md');

const PARTICIPANT_COUNT = 3;
const RECORDS_LINK = '#/records';

/** The 9 fields every participant section must keep, in the documented order. */
const FIELD_LABELS = [
  '设备 A',
  '浏览器 A',
  '设备 B',
  '浏览器 B',
  '导入后战绩',
  '最高分',
  '连续天数',
  '是否愿意再用',
  '原因',
] as const;

const SECTION_HEADING = /^##\s+参与者(?:\s*(\d+))?\s*$/u;
const FIELD_LINE = /^[-*]\s*([^：:]+?)\s*[：:]\s*(.*)$/u;
const ANY_HEADING = /^#{1,2}\s+/u;

/** The only accepted placeholder spelling: `（待填写）` or `（待填写：说明）`. */
const PLACEHOLDER_PATTERN = /^（待填写(?:：.*)?）$/u;

interface ParsedSection {
  /** 1-based section ordinal as it appears in the heading, or 0 when unnumbered. */
  readonly number: number;
  /** 1-based line number of the heading, for failure messages. */
  readonly line: number;
  /** Every field in document order. */
  readonly fields: readonly { readonly label: string; readonly value: string }[];
}

interface ParsedDocument {
  readonly sections: readonly ParsedSection[];
  readonly hasRecordsLink: boolean;
  readonly problems: readonly string[];
}

interface PendingSection {
  readonly number: number;
  readonly line: number;
  readonly fields: { readonly label: string; readonly value: string }[];
}

/** Header labels are compared ignoring surrounding and internal spaces. */
function normalizeLabel(value: string): string {
  return value.replace(/\s+/gu, '');
}

/** Strip one surrounding Markdown code span, if present. */
function stripCodeSpan(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('`') && trimmed.endsWith('`')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/** Split the document into participant sections and their raw field lines. */
function parseDocument(text: string): ParsedDocument {
  const lines = text.split(/\r?\n/u);
  const sections: ParsedSection[] = [];
  const problems: string[] = [];
  let current: PendingSection | null = null;

  const closeSection = (): void => {
    if (current === null) return;
    sections.push({
      number: current.number,
      line: current.line,
      fields: current.fields,
    });
    current = null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const heading = SECTION_HEADING.exec(line.trim());
    if (heading !== null) {
      closeSection();
      const number = heading[1] === undefined ? 0 : Number(heading[1]);
      current = { number, line: index + 1, fields: [] };
      continue;
    }
    if (ANY_HEADING.test(line.trim())) {
      closeSection();
      continue;
    }
    if (current === null) continue;

    const field = FIELD_LINE.exec(line.trim());
    if (field === null) continue;
    const label = (field[1] ?? '').trim();
    current.fields.push({ label, value: stripCodeSpan(field[2] ?? '') });
  }
  closeSection();

  const hasRecordsLink = text.includes(RECORDS_LINK);
  if (sections.length !== PARTICIPANT_COUNT) {
    problems.push(
      `「参与者」小节数量应为 ${PARTICIPANT_COUNT} 个，实际解析到 ${sections.length} 个`,
    );
  }
  if (sections.length > 0) {
    const numbers = sections.map((section) => section.number);
    const expectedNumbers: number[] = [];
    for (let index = 1; index <= sections.length; index += 1) {
      expectedNumbers.push(index);
    }
    if (numbers.some((number) => number !== 0) && !sameNumbers(numbers, expectedNumbers)) {
      problems.push(
        `「参与者」小节编号应按顺序为 ${expectedNumbers.join('、')}，实际为 ${numbers.join('、')}`,
      );
    }
  }
  if (!hasRecordsLink) {
    problems.push(`模板缺少 \`${RECORDS_LINK}\` 链接`);
  }

  return { sections, hasRecordsLink, problems };
}

function sameNumbers(actual: readonly number[], expected: readonly number[]): boolean {
  return (
    actual.length === expected.length &&
    actual.every((value, index) => value === expected[index])
  );
}

/** Check every section keeps each required field exactly once, in order. */
function fieldProblems(section: ParsedSection): string[] {
  const problems: string[] = [];
  const expected = FIELD_LABELS.map(normalizeLabel);
  const labels = section.fields.map((field) => normalizeLabel(field.label));

  for (const label of FIELD_LABELS) {
    const count = labels.filter((candidate) => candidate === normalizeLabel(label)).length;
    if (count === 0) {
      problems.push(`「参与者」小节（第 ${section.line} 行）缺少字段「${label}」`);
    } else if (count > 1) {
      problems.push(
        `「参与者」小节（第 ${section.line} 行）字段「${label}」出现了 ${count} 次`,
      );
    }
  }
  for (const field of section.fields) {
    if (!expected.includes(normalizeLabel(field.label))) {
      problems.push(
        `「参与者」小节（第 ${section.line} 行）包含未知字段「${field.label}」`,
      );
    }
  }
  if (labels.join('|') !== expected.join('|') && problems.length === 0) {
    problems.push(
      `「参与者」小节（第 ${section.line} 行）字段顺序应为：${FIELD_LABELS.join('、')}`,
    );
  }
  return problems;
}

/** A value is unfilled when it is blank or an explicit `（待填写：…）`. */
function isUnfilled(value: string): boolean {
  return value === '' || PLACEHOLDER_PATTERN.test(value);
}

/**
 * Check the checked-in template has no prefilled answers or conclusions.
 *
 * This intentionally rejects anything that looks like a recorded device,
 * score, streak or 是 / 否 conclusion: #906 fills real records later, and the
 * empty template must stay honest until then.
 */
function prefilledProblems(section: ParsedSection): string[] {
  const problems: string[] = [];
  for (const field of section.fields) {
    if (!isUnfilled(field.value)) {
      problems.push(
        `「参与者」小节（第 ${section.line} 行）字段「${field.label}」不应预填，` +
          `实际为「${field.value}」；请保留空值或 （待填写：…）`,
      );
    }
  }
  return problems;
}

/** Full structural check used by both the real document and mutated fixtures. */
function checkDocument(text: string): string[] {
  const parsed = parseDocument(text);
  const problems = [...parsed.problems];
  for (const section of parsed.sections) {
    problems.push(...fieldProblems(section));
  }
  if (parsed.sections.length === PARTICIPANT_COUNT) {
    for (const section of parsed.sections) {
      problems.push(...prefilledProblems(section));
    }
  }
  return problems;
}

/** The line range of one participant section: heading through the next heading. */
function sectionRange(
  lines: readonly string[],
  sectionIndex: number,
): { start: number; end: number } {
  const headings: number[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (SECTION_HEADING.test((lines[index] ?? '').trim())) {
      headings.push(index);
    }
  }
  const start = headings[sectionIndex];
  if (start === undefined) throw new Error(`fixture 缺少参与者小节 #${sectionIndex + 1}`);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (ANY_HEADING.test((lines[index] ?? '').trim())) {
      end = index;
      break;
    }
  }
  return { start, end };
}

function withoutSection(text: string, sectionIndex: number): string {
  const lines = text.split('\n');
  const { start, end } = sectionRange(lines, sectionIndex);
  lines.splice(start, end - start);
  return lines.join('\n');
}

function withoutField(text: string, sectionIndex: number, label: string): string {
  const lines = text.split('\n');
  const { start, end } = sectionRange(lines, sectionIndex);
  for (let index = start + 1; index < end; index += 1) {
    const match = FIELD_LINE.exec((lines[index] ?? '').trim());
    if (match === null) continue;
    if ((match[1] ?? '').trim() !== label) continue;
    lines.splice(index, 1);
    return lines.join('\n');
  }
  throw new Error(`fixture 缺少字段「${label}」`);
}

function withFieldValue(
  text: string,
  sectionIndex: number,
  label: string,
  value: string,
): string {
  const lines = text.split('\n');
  const { start, end } = sectionRange(lines, sectionIndex);
  for (let index = start + 1; index < end; index += 1) {
    const match = FIELD_LINE.exec((lines[index] ?? '').trim());
    if (match === null) continue;
    if ((match[1] ?? '').trim() !== label) continue;
    lines[index] = `- ${label}：\`${value}\``;
    return lines.join('\n');
  }
  throw new Error(`fixture 缺少字段「${label}」`);
}

const DOC_TEXT = existsSync(DOC_PATH) ? readFileSync(DOC_PATH, 'utf8') : '';

describe('docs/save-transfer-test.md 结构守卫', () => {
  it('模板存在，恰好 3 个参与者小节并链接 #/records', () => {
    expect(existsSync(DOC_PATH), `模板文件不存在：${DOC_PATH}`).toBe(true);
    const parsed = parseDocument(DOC_TEXT);

    expect(parsed.problems).toEqual([]);
    expect(parsed.sections).toHaveLength(PARTICIPANT_COUNT);
    expect(parsed.hasRecordsLink).toBe(true);
  });

  it('每个参与者小节都含 9 个字段且顺序固定', () => {
    const parsed = parseDocument(DOC_TEXT);
    expect(parsed.problems).toEqual([]);
    expect(parsed.sections).toHaveLength(PARTICIPANT_COUNT);

    for (const section of parsed.sections) {
      expect(fieldProblems(section), `参与者小节（第 ${section.line} 行）`).toEqual([]);
      expect(section.fields.map((field) => field.label)).toEqual([
        ...FIELD_LABELS,
      ]);
    }
  });

  it('空模板不预填设备、成绩或结论', () => {
    const parsed = parseDocument(DOC_TEXT);
    expect(parsed.problems).toEqual([]);
    for (const section of parsed.sections) {
      expect(
        prefilledProblems(section),
        `参与者小节（第 ${section.line} 行）应保持空模板`,
      ).toEqual([]);
      for (const field of section.fields) {
        expect(
          isUnfilled(field.value),
          `字段「${field.label}」应保留空值或 （待填写：…）`,
        ).toBe(true);
      }
    }
  });

  it('删除任一参与者小节时失败并指出实际数量', () => {
    for (let sectionIndex = 0; sectionIndex < PARTICIPANT_COUNT; sectionIndex += 1) {
      const problems = checkDocument(withoutSection(DOC_TEXT, sectionIndex));
      expect(
        problems.join('\n'),
        `删除参与者小节 #${sectionIndex + 1} 应失败`,
      ).toContain(`应为 ${PARTICIPANT_COUNT} 个，实际解析到 ${PARTICIPANT_COUNT - 1} 个`);
    }
  });

  it('删除任一必需字段时失败并指出字段', () => {
    for (const label of FIELD_LABELS) {
      for (let sectionIndex = 0; sectionIndex < PARTICIPANT_COUNT; sectionIndex += 1) {
        const problems = checkDocument(
          withoutField(DOC_TEXT, sectionIndex, label),
        );
        expect(
          problems.join('\n'),
          `删除参与者小节 #${sectionIndex + 1} 的字段「${label}」应失败`,
        ).toContain(`缺少字段「${label}」`);
      }
    }
  });

  it('预填结论时失败并指出小节与字段', () => {
    const problems = checkDocument(
      withFieldValue(DOC_TEXT, 0, '是否愿意再用', '是'),
    );
    expect(problems.join('\n')).toContain('字段「是否愿意再用」不应预填');

    const score = checkDocument(
      withFieldValue(DOC_TEXT, 1, '导入后战绩', '贪食蛇 12 分'),
    );
    expect(score.join('\n')).toContain('字段「导入后战绩」不应预填');

    const streak = checkDocument(withFieldValue(DOC_TEXT, 2, '连续天数', '3'));
    expect(streak.join('\n')).toContain('字段「连续天数」不应预填');
  });

  it('缺少 #/records 链接时失败', () => {
    const problems = checkDocument(DOC_TEXT.split(RECORDS_LINK).join('#/record'));
    expect(problems.join('\n')).toContain('模板缺少 `#/records` 链接');
  });
});
