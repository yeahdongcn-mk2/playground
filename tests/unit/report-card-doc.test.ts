import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOC_PATH = join(ROOT, 'docs', 'report-card-blind-test.md');

type FieldKey =
  | 'date'
  | 'device'
  | 'quote'
  | 'outcome'
  | 'game'
  | 'primaryNumber';
type Verdict = '是' | '否';
type Conclusion = '保留' | '修改' | '未验证';

interface ReportCardRecord {
  date: string;
  device: string;
  quote: string;
  /** 是否说出「这是一局的结果」：是 / 否 */
  outcome: Verdict;
  /** 是否认出是哪款游戏：是 / 否 */
  game: Verdict;
  /** 是否读出这局的主数字：是 / 否 */
  primaryNumber: Verdict;
}

interface ReportCardDoc {
  records: ReportCardRecord[];
  conclusion: Conclusion;
}

interface FieldSpec {
  key: FieldKey;
  label: string;
  matches: (label: string) => boolean;
}

/**
 * The canonical record format that #631 fills in as one Markdown table row per
 * person:
 *
 * ```md
 * | 日期 | 设备 | 逐字原话 | 说出「这是一局的结果」 | 认出哪款游戏 | 读出这局的主数字 |
 * | --- | --- | --- | --- | --- | --- |
 * | 2026-12-05 | 桌面 Chrome 1440×900 | 「这应该是刚打完一局」 | 是 | 是 | 是 |
 * ```
 *
 * A `### 记录 N` heading with the same `- 字段：值` bullet labels is accepted
 * as a fallback so a human-authored document is not rejected on table syntax
 * alone. The final `## 结论` section must start with 保留 / 修改 / 未验证.
 */
const FIELD_SPECS: readonly FieldSpec[] = [
  { key: 'date', label: '日期', matches: (label) => label.includes('日期') },
  { key: 'device', label: '设备', matches: (label) => label.includes('设备') },
  {
    key: 'quote',
    label: '逐字原话',
    matches: (label) => label.includes('原话') || label.includes('逐字'),
  },
  {
    key: 'outcome',
    label: '这是一局的结果',
    matches: (label) => label.includes('结果'),
  },
  {
    key: 'primaryNumber',
    label: '读出这局的主数字',
    matches: (label) =>
      label.includes('数字') ||
      label.includes('分数') ||
      label.includes('得分') ||
      label.includes('多少分'),
  },
  {
    key: 'game',
    label: '认出哪款游戏',
    matches: (label) => label.includes('游戏') || label.includes('哪款'),
  },
];

const PLACEHOLDERS = new Set([
  '',
  '-',
  '—',
  '–',
  '待填',
  '待填写',
  '待补',
  'tbd',
  'n/a',
  '无',
]);

function fieldLabel(key: FieldKey): string {
  return FIELD_SPECS.find((spec) => spec.key === key)?.label ?? key;
}

/** Drop Markdown emphasis and whitespace before matching a field label. */
function normalizeLabel(value: string): string {
  return value.replace(/[*_`]/g, '').replace(/[\s"'“”「」『』（）()]/g, '');
}

function classifyField(value: string): FieldKey | null {
  const label = normalizeLabel(value);
  if (label === '') return null;
  return FIELD_SPECS.find((spec) => spec.matches(label))?.key ?? null;
}

function stripFormatting(value: string): string {
  return value.replace(/[*_`]/g, '').trim();
}

function isBlank(value: string | undefined): boolean {
  if (value === undefined) return true;
  return PLACEHOLDERS.has(stripFormatting(value).toLowerCase());
}

function assertDate(value: string, label: string): string {
  const cleaned = stripFormatting(value);
  const match = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(cleaned);
  if (match === null) {
    throw new Error(`${label}的日期必须形如 2026-12-05，实际为「${value}」`);
  }
  const month = Number(match[2] ?? '');
  const day = Number(match[3] ?? '');
  if (
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    throw new Error(`${label}的日期不合法：「${value}」`);
  }
  return cleaned;
}

function parseVerdict(value: string, label: string): Verdict {
  const cleaned = stripFormatting(value);
  // Allow a short explanation after the verdict, e.g. 是（说出了分数）.
  if (/^是(?:$|[\s，,。；;：:（(—-])/.test(cleaned)) return '是';
  if (/^否(?:$|[\s，,。；;：:（(—-])/.test(cleaned)) return '否';
  throw new Error(`${label}必须以「是」或「否」开头，实际为「${value}」`);
}

function buildRecord(
  values: Partial<Record<FieldKey, string>>,
  label: string,
): ReportCardRecord {
  const missing = FIELD_SPECS.filter((spec) => isBlank(values[spec.key]));
  if (missing.length > 0) {
    throw new Error(
      `${label}缺少字段：${missing.map((spec) => spec.label).join('、')}`,
    );
  }

  return {
    date: assertDate(values.date ?? '', label),
    device: stripFormatting(values.device ?? ''),
    quote: (values.quote ?? '').trim(),
    outcome: parseVerdict(
      values.outcome ?? '',
      `${label}「${fieldLabel('outcome')}」`,
    ),
    game: parseVerdict(values.game ?? '', `${label}「${fieldLabel('game')}」`),
    primaryNumber: parseVerdict(
      values.primaryNumber ?? '',
      `${label}「${fieldLabel('primaryNumber')}」`,
    ),
  };
}

interface MarkdownTable {
  header: string[];
  rows: string[][];
}

/** Split a table row on unescaped pipes and unescape `\|` inside cells. */
function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';

  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed.charAt(index);
    if (char === '\\' && trimmed.charAt(index + 1) === '|') {
      current += '|';
      index += 1;
      continue;
    }
    if (char === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function isTableRow(line: string): boolean {
  return line.trim().startsWith('|');
}

function isSeparatorRow(line: string): boolean {
  if (!isTableRow(line)) return false;
  return splitTableRow(line).every((cell) => /^:?-{3,}:?$/.test(cell));
}

/**
 * Replace fenced code block contents with blank lines so a format example in
 * the document cannot be mistaken for the real records or conclusion.
 */
function withoutFencedBlocks(lines: readonly string[]): string[] {
  const result: string[] = [];
  let fence: string | null = null;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (fence !== null) {
      result.push('');
      if (trimmed.startsWith(fence)) fence = null;
      continue;
    }
    const fenceMatch = /^(```|~~~)/.exec(trimmed);
    if (fenceMatch !== null) {
      fence = fenceMatch[1] ?? '';
      result.push('');
      continue;
    }
    result.push(line);
  }

  return result;
}

function findTables(lines: readonly string[]): MarkdownTable[] {
  const tables: MarkdownTable[] = [];
  let index = 0;

  while (index < lines.length - 1) {
    const headerLine = lines[index] ?? '';
    const separatorLine = lines[index + 1] ?? '';
    if (!isTableRow(headerLine) || !isSeparatorRow(separatorLine)) {
      index += 1;
      continue;
    }

    const header = splitTableRow(headerLine);
    const rows: string[][] = [];
    let cursor = index + 2;
    while (cursor < lines.length && isTableRow(lines[cursor] ?? '')) {
      rows.push(splitTableRow(lines[cursor] ?? ''));
      cursor += 1;
    }
    tables.push({ header, rows });
    index = cursor;
  }

  return tables;
}

function fieldColumns(header: readonly string[]): Map<FieldKey, number> {
  const columns = new Map<FieldKey, number>();
  header.forEach((cell, index) => {
    const field = classifyField(cell);
    if (field !== null && !columns.has(field)) {
      columns.set(field, index);
    }
  });
  return columns;
}

/** Exact duplicate header labels, e.g. two 日期 columns. */
function duplicateHeaderLabels(header: readonly string[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const cell of header) {
    const label = normalizeLabel(cell);
    if (label === '') continue;
    if (seen.has(label)) {
      duplicates.add(label);
    } else {
      seen.add(label);
    }
  }
  return [...duplicates];
}

interface SelectedTable {
  table: MarkdownTable;
  columns: Map<FieldKey, number>;
}

/** The first table that maps every required record column. */
function completeRecordTable(
  tables: readonly MarkdownTable[],
): SelectedTable | null {
  for (const table of tables) {
    const columns = fieldColumns(table.header);
    if (FIELD_SPECS.every((spec) => columns.has(spec.key))) {
      return { table, columns };
    }
  }
  return null;
}

/**
 * Pick the table that looks most like a partially-filled per-person record
 * table. A document may contain an unrelated evidence table (for example the
 * five PNG paths), so this is only used to report the missing columns when no
 * complete table and no record blocks exist.
 */
function bestRecordTable(
  tables: readonly MarkdownTable[],
): SelectedTable | null {
  let best: SelectedTable | null = null;
  for (const table of tables) {
    const columns = fieldColumns(table.header);
    if (best === null || columns.size > best.columns.size) {
      best = { table, columns };
    }
  }
  if (
    best === null ||
    best.columns.size < 3 ||
    (!best.columns.has('date') && !best.columns.has('quote'))
  ) {
    return null;
  }
  return best;
}

function parseRecordTable({
  table,
  columns,
}: SelectedTable): ReportCardRecord[] {
  const duplicates = duplicateHeaderLabels(table.header);
  if (duplicates.length > 0) {
    throw new Error(`逐人记录表头重复列：${duplicates.join('、')}`);
  }

  const missingColumns = FIELD_SPECS.filter((spec) => !columns.has(spec.key));
  if (missingColumns.length > 0) {
    throw new Error(
      `逐人记录表头缺少列：${missingColumns
        .map((spec) => spec.label)
        .join('、')}`,
    );
  }

  return table.rows.map((cells, index) => {
    const label = `第 ${index + 1} 条记录`;
    if (cells.length > table.header.length) {
      throw new Error(
        `${label}的列数（${cells.length}）多于表头（${table.header.length}）`,
      );
    }
    const values: Partial<Record<FieldKey, string>> = {};
    for (const [key, column] of columns) {
      values[key] = cells[column] ?? '';
    }
    return buildRecord(values, label);
  });
}

/** Fallback for a document that writes one `### 记录 N` bullet block per person. */
function parseRecordBlocks(
  lines: readonly string[],
): ReportCardRecord[] | null {
  const headings = lines.flatMap((line, index) =>
    /^#{2,4}\s*记录\s*\d+/.test(line) ? [index] : [],
  );
  if (headings.length === 0) return null;

  return headings.map((start, index) => {
    const end = headings[index + 1] ?? lines.length;
    const values: Partial<Record<FieldKey, string>> = {};
    for (const line of lines.slice(start + 1, end)) {
      const match = /^\s*[-*]\s*([^：:]+?)\s*[：:]\s*(.+?)\s*$/.exec(line);
      if (match === null) continue;
      const field = classifyField(match[1] ?? '');
      if (field !== null) {
        values[field] = match[2] ?? '';
      }
    }
    return buildRecord(values, `第 ${index + 1} 条记录`);
  });
}

/** The text inside the conclusion heading, up to the next same-level heading. */
function conclusionText(lines: readonly string[]): string {
  const headingIndex = lines.findIndex((line) =>
    /^#{1,6}\s*(?:最终)?结论/.test(line),
  );
  if (headingIndex < 0) {
    return lines.find((line) => /结论[：:]/.test(line)) ?? '';
  }

  const headingLine = lines[headingIndex] ?? '';
  const inline =
    /^#{1,6}\s*(?:最终)?结论\s*[：:]\s*(.*)$/.exec(headingLine)?.[1]?.trim() ??
    '';
  const headingLevel = /^(#+)/.exec(headingLine)?.[1]?.length ?? 6;
  const section: string[] = [];
  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const nextHeading = /^(#+)(?:\s|$)/.exec(line);
    if (nextHeading !== null) {
      const nextLevel = nextHeading[1]?.length ?? 0;
      if (nextLevel <= headingLevel) break;
    }
    section.push(line);
  }
  const body = section.join('\n');
  return inline === '' ? body : `${inline}\n${body}`;
}

function firstNonEmptyLine(text: string): string {
  return text.split('\n').find((line) => line.trim() !== '') ?? '';
}

function parseConclusion(lines: readonly string[]): Conclusion {
  const text = conclusionText(lines);
  const marked = /结论[：:]\s*([^\n]+)/.exec(text);
  const candidate = marked?.[1] ?? firstNonEmptyLine(text);
  const cleaned = stripFormatting(candidate)
    .replace(/^[-*]\s*/, '')
    .replace(/^[：:，,\s]+/, '');
  const match = /^(保留|修改|未验证)/.exec(cleaned);
  if (match === null) {
    throw new Error(
      `结论必须是「保留」「修改」或「未验证」之一，实际为「${candidate.trim()}」`,
    );
  }

  const firstClause = cleaned.split(/[，,。；;：:（(]/, 1)[0] ?? cleaned;
  const choices = firstClause.match(/保留|修改|未验证/g) ?? [];
  if (choices.length > 1) {
    throw new Error(
      `结论只能写一个枚举值（保留 / 修改 / 未验证），实际为「${candidate.trim()}」`,
    );
  }
  return match[1] as Conclusion;
}

/**
 * Parse and structurally validate `docs/report-card-blind-test.md`.
 *
 * The parser stays inside this test module: it never writes to the real
 * document, and the document itself is optional until #631 records the human
 * sessions.
 */
function toDocument(
  records: ReportCardRecord[],
  lines: readonly string[],
): ReportCardDoc {
  if (records.length !== 3) {
    throw new Error(`逐人记录必须恰好 3 条，实际为 ${records.length} 条`);
  }
  return { records, conclusion: parseConclusion(lines) };
}

function parseReportCardDoc(markdown: string): ReportCardDoc {
  const lines = withoutFencedBlocks(
    markdown.replace(/\r\n?/g, '\n').split('\n'),
  );
  const tables = findTables(lines);

  const complete = completeRecordTable(tables);
  if (complete !== null) {
    return toDocument(parseRecordTable(complete), lines);
  }

  const blocks = parseRecordBlocks(lines);
  if (blocks !== null) {
    return toDocument(blocks, lines);
  }

  const partial = bestRecordTable(tables);
  if (partial !== null) {
    return toDocument(parseRecordTable(partial), lines);
  }

  throw new Error(
    '找不到逐人记录：需要一张含日期、设备、逐字原话与三个判定列的表，或「### 记录 N」小节',
  );
}

const fixtureDir = mkdtempSync(join(tmpdir(), 'report-card-doc-'));
afterAll(() => {
  rmSync(fixtureDir, { recursive: true, force: true });
});

/** Write a temporary fixture and parse it through the same file-reading path. */
function parseFixture(name: string, contents: string): ReportCardDoc {
  const path = join(fixtureDir, name);
  writeFileSync(path, contents, 'utf8');
  return parseReportCardDoc(readFileSync(path, 'utf8'));
}

const HEADER = [
  '日期',
  '设备',
  '逐字原话',
  '说出「这是一局的结果」',
  '认出哪款游戏',
  '读出这局的主数字',
] as const;

const ROWS: readonly (readonly string[])[] = [
  [
    '2026-12-05',
    '桌面 Chrome 1440×900',
    '「这应该是刚打完一局」',
    '是',
    '是',
    '是',
  ],
  ['2026-12-05', 'iPhone 13 390×844', '「2048 打到 512 分」', '是', '是', '是'],
  ['2026-12-06', 'Pixel 7 412×839', '「这是扫雷，赢了」', '是', '是', '否'],
];

interface TableDocumentOptions {
  header?: readonly string[];
  conclusion?: string;
}

function tableDocument(
  rows: readonly (readonly string[])[] = ROWS,
  { header = HEADER, conclusion = '保留' }: TableDocumentOptions = {},
): string {
  return [
    '# 战报卡真人记录',
    '',
    '构建 commit：`abc1234`',
    '',
    '## 逐人记录',
    '',
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`),
    '',
    '## 结论',
    '',
    `**结论：${conclusion}。**`,
    '',
  ].join('\n');
}

function blockDocument(
  rows: readonly (readonly string[])[] = ROWS,
  conclusion = '保留',
): string {
  const lines = ['# 战报卡真人记录', ''];
  rows.forEach((row, rowIndex) => {
    lines.push(`### 记录 ${rowIndex + 1}`, '');
    HEADER.forEach((label, fieldIndex) => {
      lines.push(`- ${label}：${row[fieldIndex] ?? ''}`);
    });
    lines.push('');
  });
  lines.push('## 结论', '', `结论：${conclusion}`, '');
  return lines.join('\n');
}

describe('report card blind-test document structure (#632 / #631)', () => {
  it('accepts exactly three one-row person records and a 保留 conclusion', () => {
    const doc = parseFixture('valid.md', tableDocument());

    expect(doc.records).toHaveLength(3);
    expect(doc.records[0]).toEqual({
      date: '2026-12-05',
      device: '桌面 Chrome 1440×900',
      quote: '「这应该是刚打完一局」',
      outcome: '是',
      game: '是',
      primaryNumber: '是',
    });
    expect(doc.records[2]?.primaryNumber).toBe('否');
    expect(doc.conclusion).toBe('保留');
  });

  it.each(['修改', '未验证'] as const)(
    'accepts %s as the final conclusion',
    (conclusion) => {
      const index = ['保留', '修改', '未验证'].indexOf(conclusion);
      const doc = parseFixture(
        `conclusion-${index}.md`,
        tableDocument(ROWS, { conclusion }),
      );
      expect(doc.conclusion).toBe(conclusion);
    },
  );

  it.each(FIELD_SPECS)('reports a missing $label field', (spec) => {
    const column = HEADER.findIndex(
      (label) => classifyField(label) === spec.key,
    );
    expect(column, `HEADER 里找不到 ${spec.key} 列`).toBeGreaterThanOrEqual(0);

    const rows = ROWS.map((row, rowIndex) =>
      rowIndex === 0
        ? row.map((cell, cellIndex) => (cellIndex === column ? '' : cell))
        : row,
    );
    expect(() =>
      parseFixture(`missing-${spec.key}.md`, tableDocument(rows)),
    ).toThrow(`第 1 条记录缺少字段：${spec.label}`);
  });

  it('reports a missing required table column', () => {
    const column = HEADER.indexOf('设备');
    const header = HEADER.filter((_, index) => index !== column);
    const rows = ROWS.map((row) => row.filter((_, index) => index !== column));

    expect(() =>
      parseFixture('missing-column.md', tableDocument(rows, { header })),
    ).toThrow('逐人记录表头缺少列：设备');
  });

  it('rejects a conclusion outside 保留 / 修改 / 未验证', () => {
    expect(() =>
      parseFixture(
        'bad-conclusion.md',
        tableDocument(ROWS, { conclusion: '通过' }),
      ),
    ).toThrow('结论必须是「保留」「修改」或「未验证」之一');
  });

  it('rejects a judgement value other than 是 / 否', () => {
    const rows = ROWS.map((row, rowIndex) =>
      rowIndex === 1
        ? row.map((cell, index) => (index === 3 ? '通过' : cell))
        : row,
    );

    expect(() => parseFixture('bad-verdict.md', tableDocument(rows))).toThrow(
      '「这是一局的结果」必须以「是」或「否」开头',
    );
  });

  it('accepts a short explanation after a judgement', () => {
    const rows = ROWS.map((row, rowIndex) =>
      rowIndex === 0
        ? row.map((cell, index) => (index === 3 ? '是（说出了分数）' : cell))
        : row,
    );

    expect(parseFixture('verdict-explained.md', tableDocument(rows)).records[0]?.outcome).toBe(
      '是',
    );
  });

  it('requires exactly three records', () => {
    expect(() =>
      parseFixture('two-records.md', tableDocument(ROWS.slice(0, 2))),
    ).toThrow('逐人记录必须恰好 3 条，实际为 2 条');
    expect(() =>
      parseFixture(
        'four-records.md',
        tableDocument([...ROWS, ...ROWS.slice(0, 1)]),
      ),
    ).toThrow('逐人记录必须恰好 3 条，实际为 4 条');
  });

  it('accepts per-person heading blocks as a fallback format', () => {
    const doc = parseFixture('blocks.md', blockDocument());

    expect(doc.records).toHaveLength(3);
    expect(doc.records[1]?.device).toBe('iPhone 13 390×844');
    expect(doc.conclusion).toBe('保留');
  });

  it('reports a missing field in the block fallback too', () => {
    const document = blockDocument().replace(
      '- 设备：iPhone 13 390×844',
      '- 设备：',
    );

    expect(() => parseFixture('blocks-missing.md', document)).toThrow(
      '第 2 条记录缺少字段：设备',
    );
  });

  it('ignores fenced format examples before parsing the real records', () => {
    const document = [
      '# 战报卡真人记录',
      '',
      '```md',
      '### 记录 1',
      '- 日期：2026-12-05',
      '',
      '## 结论：未验证',
      '',
      '| 日期 | 设备 | 逐字原话 | 说出「这是一局的结果」 | 认出哪款游戏 | 读出这局的主数字 |',
      '| --- | --- | --- | --- | --- | --- |',
      '| 待填 | 待填 | 待填 | 待填 | 待填 | 待填 |',
      '```',
      '',
      tableDocument(),
    ].join('\n');

    const doc = parseFixture('fenced-example.md', document);
    expect(doc.records).toHaveLength(3);
    expect(doc.conclusion).toBe('保留');
  });

  it('falls back to record blocks beside an unrelated summary table', () => {
    const document = [
      blockDocument(),
      '## 汇总',
      '',
      '| 日期 | 设备 | 原话 |',
      '| --- | --- | --- |',
      '| 2026-12-05 | 桌面 | 「...」 |',
      '',
    ].join('\n');

    const doc = parseFixture('blocks-with-summary.md', document);
    expect(doc.records).toHaveLength(3);
    expect(doc.conclusion).toBe('保留');
  });

  it('keeps an escaped pipe inside a quote cell', () => {
    const rows = ROWS.map((row, rowIndex) =>
      rowIndex === 0
        ? row.map((cell, index) => (index === 2 ? '「a \\| b」' : cell))
        : row,
    );

    expect(
      parseFixture('escaped-pipe.md', tableDocument(rows)).records[0]?.quote,
    ).toBe('「a | b」');
  });

  it('rejects a row with more cells than the header', () => {
    const rows = ROWS.map((row, rowIndex) =>
      rowIndex === 0 ? [...row, 'extra'] : row,
    );

    expect(() =>
      parseFixture('wide-row.md', tableDocument(rows)),
    ).toThrow('多于表头');
  });

  it('requires a final conclusion', () => {
    const document = tableDocument().split('## 结论')[0] ?? '';

    expect(() => parseFixture('no-conclusion.md', document)).toThrow(
      '结论必须是',
    );
  });

  it('rejects duplicate required table columns', () => {
    const header = [...HEADER, '日期'];
    const rows = ROWS.map((row) => [...row, '2026-12-07']);

    expect(() =>
      parseFixture('duplicate-column.md', tableDocument(rows, { header })),
    ).toThrow('逐人记录表头重复列：日期');
  });

  it('accepts a conclusion written on the heading line', () => {
    const document = tableDocument().replace(
      '## 结论\n\n**结论：保留。**',
      '## 最终结论：保留',
    );

    expect(parseFixture('heading-conclusion.md', document).conclusion).toBe(
      '保留',
    );
  });

  it('rejects an ambiguous conclusion that names two enum values', () => {
    expect(() =>
      parseFixture(
        'ambiguous-conclusion.md',
        tableDocument(ROWS, { conclusion: '保留 / 修改' }),
      ),
    ).toThrow('结论只能写一个枚举值');
  });
});

const docExists = existsSync(DOC_PATH);

describe.skipIf(!docExists)(
  'docs/report-card-blind-test.md real record (#631)',
  () => {
    it('records three complete people and a valid conclusion', () => {
      const doc = parseReportCardDoc(readFileSync(DOC_PATH, 'utf8'));

      expect(doc.records).toHaveLength(3);
      for (const record of doc.records) {
        expect(record.date).toMatch(/^\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?$/);
        expect(record.device.length).toBeGreaterThan(0);
        expect(record.quote.length).toBeGreaterThan(0);
        expect(['是', '否']).toContain(record.outcome);
        expect(['是', '否']).toContain(record.game);
        expect(['是', '否']).toContain(record.primaryNumber);
      }
      expect(['保留', '修改', '未验证']).toContain(doc.conclusion);
    });

    it('is read-only: parsing the real record does not modify it', () => {
      const before = readFileSync(DOC_PATH);
      parseReportCardDoc(before.toString('utf8'));
      expect(readFileSync(DOC_PATH).equals(before)).toBe(true);
    });
  },
);
