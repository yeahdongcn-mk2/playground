import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for `docs/report-history-test.md` (Issues #715 / #716).
 *
 * The document is filled by a real person, so this test never judges the
 * recorded content: it only parses the Markdown template and checks that the
 * three record rows, the eight fields and the conclusion enum are present and
 * that an unfilled template is honest about being unfilled. A malformed
 * document is rejected with an error that names the line, record and field so
 * the person filling it can fix the document without guessing.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOC_PATH = join(ROOT, 'docs', 'report-history-test.md');

const RECORD_COUNT = 3;

const REQUIRED_FIELDS = [
  '日期',
  '设备 / 浏览器',
  '逐字原话',
  '能否找到最近一局',
  '能否说出游戏与成绩',
  '能否打开深链再玩',
  '构建 commit',
  '实际页面路径',
] as const;

type RequiredField = (typeof REQUIRED_FIELDS)[number];

const CONCLUSION_VALUES: readonly string[] = ['保留', '修改', '未验证'];

/** The only accepted placeholder spelling: `（待填写：说明）` or `（待填写）`. */
const PLACEHOLDER_PATTERN = /^（待填写(?:：[^）]*)?）$/u;

/** Words that look like a placeholder but are not the accepted spelling. */
const PLACEHOLDER_HINT = /待填写?|todo|tbd|placeholder/i;

interface ParsedField {
  readonly label: string;
  readonly value: string;
  readonly placeholder: boolean;
}

interface ParsedRecord {
  readonly index: number;
  readonly line: number;
  readonly fields: ReadonlyMap<string, ParsedField>;
  readonly placeholder: boolean;
}

interface ParsedConclusion {
  readonly value: string;
  readonly line: number;
}

interface DocProblem {
  readonly line: number;
  readonly message: string;
}

interface ParsedDocument {
  readonly records: readonly ParsedRecord[];
  readonly conclusion: ParsedConclusion | null;
  readonly problems: readonly DocProblem[];
}

/** Header labels are matched ignoring spaces and ASCII case. */
function normalizeLabel(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

function fieldKey(label: RequiredField): string {
  return normalizeLabel(label);
}

function stripCodeSpan(value: string): string {
  const trimmed = value.trim();
  const wrapped =
    trimmed.length >= 2 && trimmed.startsWith('`') && trimmed.endsWith('`');
  return wrapped ? trimmed.slice(1, -1).trim() : trimmed;
}

/** Split one Markdown table row into trimmed cells, without the outer pipes. */
function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return [];
  const body = trimmed.endsWith('|')
    ? trimmed.slice(1, -1)
    : trimmed.slice(1);
  return body.split('|').map((cell) => cell.trim());
}

function isSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes('-') && /^\|[\s:|-]+\|$/.test(trimmed);
}

function parseReportHistoryDoc(text: string): ParsedDocument {
  const lines = text.split(/\r?\n/);
  const problems: DocProblem[] = [];
  const records: ParsedRecord[] = [];

  let headerIndex = -1;
  for (let index = 0; index < lines.length - 1; index += 1) {
    const line = lines[index] ?? '';
    if (!line.trim().startsWith('|')) continue;
    if (!isSeparatorRow(lines[index + 1] ?? '')) continue;
    headerIndex = index;
    break;
  }

  if (headerIndex === -1) {
    problems.push({
      line: 1,
      message: '找不到记录表：需要含 8 个字段的 Markdown 表格',
    });
  } else {
    const headerCells = splitTableRow(lines[headerIndex] ?? '');
    const columnByKey = new Map<string, number>();
    headerCells.forEach((cell, column) => {
      columnByKey.set(normalizeLabel(stripCodeSpan(cell)), column);
    });

    for (const label of REQUIRED_FIELDS) {
      if (!columnByKey.has(fieldKey(label))) {
        problems.push({
          line: headerIndex + 1,
          message: `记录表头（第 ${headerIndex + 1} 行）缺少字段「${label}」`,
        });
      }
    }

    for (let index = headerIndex + 2; index < lines.length; index += 1) {
      const line = lines[index] ?? '';
      if (!line.trim().startsWith('|')) break;
      if (isSeparatorRow(line)) continue;

      const cells = splitTableRow(line);
      const recordIndex = records.length + 1;
      const fields = new Map<string, ParsedField>();
      let placeholder = false;

      for (const label of REQUIRED_FIELDS) {
        const column = columnByKey.get(fieldKey(label));
        const value = stripCodeSpan(
          column === undefined ? '' : (cells[column] ?? ''),
        );

        if (value === '') {
          problems.push({
            line: index + 1,
            message: `记录 #${recordIndex}（第 ${index + 1} 行）缺少字段「${label}」`,
          });
          continue;
        }

        const isPlaceholder = PLACEHOLDER_PATTERN.test(value);
        if (!isPlaceholder && PLACEHOLDER_HINT.test(value)) {
          problems.push({
            line: index + 1,
            message:
              `记录 #${recordIndex}（第 ${index + 1} 行）字段「${label}」的` +
              `占位符必须显式写成 （待填写：…），不能写「${value}」冒充真实内容`,
          });
        }
        if (isPlaceholder) placeholder = true;

        fields.set(fieldKey(label), {
          label,
          value,
          placeholder: isPlaceholder,
        });
      }

      records.push({
        index: recordIndex,
        line: index + 1,
        fields,
        placeholder,
      });
    }

    if (records.length !== RECORD_COUNT) {
      problems.push({
        line: headerIndex + 1,
        message:
          `记录数量应为 ${RECORD_COUNT} 条，实际解析到 ${records.length} 条` +
          `（记录表从第 ${headerIndex + 1} 行开始）`,
      });
    }
  }

  let conclusion: ParsedConclusion | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^结论[：:]\s*(.+?)\s*$/u.exec((lines[index] ?? '').trim());
    if (match === null) continue;
    conclusion = {
      value: stripCodeSpan(match[1] ?? ''),
      line: index + 1,
    };
  }

  if (conclusion === null) {
    problems.push({
      line: 1,
      message: '找不到结论行：需要写成「结论：保留 / 修改 / 未验证」之一',
    });
  } else if (!CONCLUSION_VALUES.includes(conclusion.value)) {
    problems.push({
      line: conclusion.line,
      message: `结论「${conclusion.value}」不在枚举 ${CONCLUSION_VALUES.join(
        ' / ',
      )} 中（第 ${conclusion.line} 行）`,
    });
  } else if (
    conclusion.value !== '未验证' &&
    records.some((record) => record.placeholder)
  ) {
    problems.push({
      line: conclusion.line,
      message:
        `仍有占位符记录时结论必须是「未验证」，实际为「${conclusion.value}」` +
        `（第 ${conclusion.line} 行）`,
    });
  }

  return { records, conclusion, problems };
}

function problemText(parsed: ParsedDocument): string {
  return parsed.problems.map((problem) => problem.message).join('\n');
}

const DOC_TEXT = readFileSync(DOC_PATH, 'utf8');

const PLACEHOLDER = '（待填写：待补）';

function tableRow(cells: readonly string[]): string {
  return `| ${cells.join(' | ')} |`;
}

/** One canonical placeholder row with an explicit record number. */
function templateRow(index: number): string {
  return tableRow([
    String(index),
    ...REQUIRED_FIELDS.map(() => `\`${PLACEHOLDER}\``),
  ]);
}

function docWith(
  rows: readonly string[],
  conclusion = '未验证',
): string {
  return [
    '# 真人战绩记录测试',
    '',
    '| 记录 | 日期 | 设备 / 浏览器 | 逐字原话 | 能否找到最近一局 | 能否说出游戏与成绩 | 能否打开深链再玩 | 构建 commit | 实际页面路径 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    '## 结论',
    '',
    `结论：${conclusion}`,
    '',
  ].join('\n');
}

/** Replace one cell of a canonical row to build a failing fixture. */
function rowWithValue(
  index: number,
  fieldIndex: number,
  value: string,
): string {
  const cells = [
    String(index),
    ...REQUIRED_FIELDS.map(() => `\`${PLACEHOLDER}\``),
  ];
  cells[fieldIndex + 1] = value;
  return tableRow(cells);
}

describe('docs/report-history-test.md 结构守卫', () => {
  it('模板本身即通过结构校验，且恰好解析出 3 条记录', () => {
    const parsed = parseReportHistoryDoc(DOC_TEXT);

    expect(problemText(parsed)).toBe('');
    expect(parsed.records).toHaveLength(RECORD_COUNT);
    expect(parsed.conclusion).not.toBeNull();
    expect(parsed.conclusion?.value).toBe('未验证');
  });

  it('每条记录都含 8 个必填字段且值非空', () => {
    const parsed = parseReportHistoryDoc(DOC_TEXT);
    expect(parsed.problems).toEqual([]);

    for (const record of parsed.records) {
      for (const label of REQUIRED_FIELDS) {
        const field = record.fields.get(fieldKey(label));
        expect(
          field,
          `记录 #${record.index}（第 ${record.line} 行）缺少字段「${label}」`,
        ).toBeDefined();
        expect(
          field?.value,
          `记录 #${record.index} 字段「${label}」不能为空`,
        ).not.toBe('');
      }
      expect(record.fields.size).toBe(REQUIRED_FIELDS.length);
    }
  });

  it('结论使用合法枚举，并记录 保留 / 修改 / 未验证 三种取值', () => {
    const parsed = parseReportHistoryDoc(DOC_TEXT);
    expect(parsed.conclusion?.value).toBe('未验证');

    for (const value of CONCLUSION_VALUES) {
      expect(DOC_TEXT).toContain(value);
    }
  });

  it('模板用显式占位符占位，不把占位符冒充成真实记录', () => {
    const parsed = parseReportHistoryDoc(DOC_TEXT);
    expect(parsed.problems).toEqual([]);

    for (const record of parsed.records) {
      expect(
        record.placeholder,
        `记录 #${record.index} 应保留显式占位符`,
      ).toBe(true);
      for (const field of record.fields.values()) {
        expect(
          field.placeholder,
          `记录 #${record.index} 字段「${field.label}」应写成 （待填写：…）`,
        ).toBe(true);
      }
    }
  });

  it('记录数不是 3 条时失败并指出实际数量', () => {
    const parsed = parseReportHistoryDoc(
      docWith([templateRow(1), templateRow(2)]),
    );

    expect(parsed.records).toHaveLength(2);
    expect(problemText(parsed)).toContain(
      '记录数量应为 3 条，实际解析到 2 条',
    );
  });

  it('缺少字段时失败并指出记录与字段', () => {
    const missing = rowWithValue(1, 1, '');
    const parsed = parseReportHistoryDoc(
      docWith([missing, templateRow(2), templateRow(3)]),
    );

    const text = problemText(parsed);
    expect(text).toContain('记录 #1');
    expect(text).toContain('缺少字段「设备 / 浏览器」');
  });

  it('结论不是枚举值时失败并指出非法值', () => {
    const parsed = parseReportHistoryDoc(
      docWith([templateRow(1), templateRow(2), templateRow(3)], '通过'),
    );

    expect(problemText(parsed)).toContain(
      '结论「通过」不在枚举 保留 / 修改 / 未验证 中',
    );
  });

  it('未标注的占位符不能冒充真实内容', () => {
    const row = rowWithValue(1, 2, '待填写');
    const parsed = parseReportHistoryDoc(
      docWith([row, templateRow(2), templateRow(3)]),
    );

    expect(problemText(parsed)).toContain(
      '字段「逐字原话」的占位符必须显式写成 （待填写：…）',
    );
  });

  it('仍有占位符记录时结论不能写成 保留 或 修改', () => {
    const parsed = parseReportHistoryDoc(
      docWith([templateRow(1), templateRow(2), templateRow(3)], '保留'),
    );

    expect(problemText(parsed)).toContain(
      '仍有占位符记录时结论必须是「未验证」，实际为「保留」',
    );
  });
});
