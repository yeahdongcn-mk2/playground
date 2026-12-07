import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural guard for `docs/challenge-link-test.md` (Issues #750 / #749).
 *
 * The document is an empty template filled by a real person, so this test never
 * judges the recorded content: it parses the top-level build information and
 * the three per-person records, then checks that every required field label and
 * the 保留 / 修改 conclusion structure are present. Values may stay unfilled
 * (empty or an explicit `（待填写：…）` placeholder) or be filled by a person
 * later; deleting a record, a field column or one conclusion option fails.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOC_PATH = join(ROOT, 'docs', 'challenge-link-test.md');

const RECORD_COUNT = 3;
const RECORD_COLUMN = '记录';
const NOTE_FIELD = '备注';
const CONCLUSION_FIELD = '结论';
const CONCLUSION_OPTIONS = ['保留', '修改'] as const;

/** The 8 fields every record must keep, in the documented order. */
const REQUIRED_FIELDS = [
  '日期',
  '设备 / 浏览器',
  '逐字原话',
  '是否看懂目标',
  '是否打同一局',
  '是否看懂胜负',
  '是否愿意再发',
  CONCLUSION_FIELD,
] as const;

const BUILD_COMMIT_FIELD = '构建 commit';
const CHALLENGE_LINK_FIELD = '实际挑战链接';

/** Markers proving the template states who executes and fills the records. */
const FILLING_RULES_MARKERS = [
  '本单由真人执行',
  'agent 不得代填原话、不得自评',
  '记录 1–3 由 #749 填写',
] as const;

interface FieldSpec {
  readonly label: string;
  /** Normalized fragments the table header cell must contain. */
  readonly headerParts: readonly string[];
}

const FIELD_SPECS: readonly FieldSpec[] = [
  ...REQUIRED_FIELDS.map((label) => ({
    label,
    headerParts:
      label === CONCLUSION_FIELD
        ? [CONCLUSION_FIELD, ...CONCLUSION_OPTIONS]
        : [label],
  })),
  { label: NOTE_FIELD, headerParts: [NOTE_FIELD] },
];

/** The only accepted placeholder spelling: `（待填写：说明）` or `（待填写）`. */
const PLACEHOLDER_PATTERN = /^（待填写(?:：.*)?）$/u;

/**
 * Chinese words that look like a placeholder but are not the accepted
 * spelling. English words such as `todo` / `placeholder` are left alone because
 * a filled verbatim quote may legitimately contain them.
 */
const PLACEHOLDER_HINT = /待填/u;

/** A filled conclusion starts with 保留 / 修改, followed by any reason. */
const CONCLUSION_VALUE_PATTERN = /^(?:保留|修改)(?!\s*(?:或|\/|和))/u;

interface ParsedField {
  readonly label: string;
  readonly value: string;
}

interface ParsedRecord {
  readonly index: number;
  readonly line: number;
  readonly fields: ReadonlyMap<string, ParsedField>;
  readonly placeholder: boolean;
}

interface ParsedBuildInfo {
  readonly buildCommit: string | null;
  readonly challengeLink: string | null;
}

interface ParsedDocument {
  readonly records: readonly ParsedRecord[];
  readonly build: ParsedBuildInfo;
  readonly problems: readonly string[];
}

/** Header labels are matched ignoring spaces and ASCII case. */
function normalizeLabel(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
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
  const cells: string[] = [];
  let current = '';
  let inCodeSpan = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index] ?? '';
    // A verbatim quote is wrapped in a code span, so a `|` inside it (or an
    // explicitly escaped `\|`) must stay in the same cell instead of shifting
    // every following column.
    if (char === '\\' && body[index + 1] === '|') {
      current += '|';
      index += 1;
      continue;
    }
    if (char === '`') {
      inCodeSpan = !inCodeSpan;
      current += char;
      continue;
    }
    if (char === '|' && !inCodeSpan) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function isSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.includes('-') && /^\|[\s:|-]+\|$/.test(trimmed);
}

/** The first table whose next line is a separator is the record table. */
function findHeaderIndex(lines: readonly string[]): number {
  for (let index = 0; index < lines.length - 1; index += 1) {
    const line = lines[index] ?? '';
    if (!line.trim().startsWith('|')) continue;
    if (!isSeparatorRow(lines[index + 1] ?? '')) continue;
    return index;
  }
  return -1;
}

function findColumn(
  headerCells: readonly string[],
  spec: FieldSpec,
): number | undefined {
  const normalized = headerCells.map((cell) =>
    normalizeLabel(stripCodeSpan(cell)),
  );
  const parts = spec.headerParts.map(normalizeLabel);
  const column = normalized.findIndex((cell) =>
    parts.every((part) => cell.includes(part)),
  );
  return column === -1 ? undefined : column;
}

function recordColumn(headerCells: readonly string[]): number {
  const target = normalizeLabel(RECORD_COLUMN);
  return headerCells.findIndex(
    (cell) => normalizeLabel(stripCodeSpan(cell)) === target,
  );
}

function parseBuildInfo(
  lines: readonly string[],
  problems: string[],
): ParsedBuildInfo {
  const fields = [
    {
      key: 'buildCommit' as const,
      label: BUILD_COMMIT_FIELD,
      pattern: /^[-*]\s*构建\s*commit\s*[：:]\s*(.*)$/u,
    },
    {
      key: 'challengeLink' as const,
      label: CHALLENGE_LINK_FIELD,
      pattern: /^[-*]\s*实际挑战链接\s*[：:]\s*(.*)$/u,
    },
  ];

  const heading = lines.findIndex((line) =>
    /^##\s+本次测试构建\s*$/u.test(line.trim()),
  );
  if (heading === -1) {
    problems.push('找不到「本次测试构建」小节');
    return { buildCommit: null, challengeLink: null };
  }

  let end = lines.length;
  for (let index = heading + 1; index < lines.length; index += 1) {
    if (/^#{1,2}\s+/u.test((lines[index] ?? '').trim())) {
      end = index;
      break;
    }
  }

  const parsed: { buildCommit: string | null; challengeLink: string | null } = {
    buildCommit: null,
    challengeLink: null,
  };

  for (const field of fields) {
    let found = false;
    for (let index = heading + 1; index < end; index += 1) {
      const match = field.pattern.exec((lines[index] ?? '').trim());
      if (match === null) continue;
      found = true;
      const value = stripCodeSpan(match[1] ?? '');
      if (value !== '' && !PLACEHOLDER_PATTERN.test(value) && PLACEHOLDER_HINT.test(value)) {
        problems.push(
          `「本次测试构建」字段「${field.label}」的占位符必须显式写成 （待填写：…），` +
            `不能写「${value}」冒充真实内容`,
        );
      }
      parsed[field.key] = value;
      break;
    }
    if (!found) {
      problems.push(`「本次测试构建」缺少字段「${field.label}」`);
    }
  }

  return parsed;
}

function parseDocument(text: string): ParsedDocument {
  const lines = text.split(/\r?\n/);
  const problems: string[] = [];
  const records: ParsedRecord[] = [];

  const build = parseBuildInfo(lines, problems);
  const headerIndex = findHeaderIndex(lines);

  if (headerIndex === -1) {
    problems.push(
      '找不到记录表：需要含「记录」序号列与 8 个必填字段的 Markdown 表格',
    );
    return { records, build, problems };
  }

  const headerCells = splitTableRow(lines[headerIndex] ?? '');
  const columns = new Map<string, number>();
  for (const spec of FIELD_SPECS) {
    const column = findColumn(headerCells, spec);
    if (column === undefined) {
      const optionHint =
        spec.label === CONCLUSION_FIELD ? '（必须同时含「保留 / 修改」选项）' : '';
      problems.push(
        `记录表头（第 ${headerIndex + 1} 行）缺少字段「${spec.label}」${optionHint}`,
      );
    } else {
      columns.set(spec.label, column);
    }
  }

  const serialColumn = recordColumn(headerCells);
  if (serialColumn === -1) {
    problems.push(
      `记录表头（第 ${headerIndex + 1} 行）缺少「${RECORD_COLUMN}」序号列`,
    );
  }

  for (let index = headerIndex + 2; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (!line.trim().startsWith('|')) break;
    if (isSeparatorRow(line)) continue;

    const cells = splitTableRow(line);
    const recordIndex = records.length + 1;
    if (cells.length !== headerCells.length) {
      problems.push(
        `记录 #${recordIndex}（第 ${index + 1} 行）列数应为 ${headerCells.length}，` +
          `实际为 ${cells.length}：不得删除字段列`,
      );
    }
    if (
      serialColumn !== -1 &&
      stripCodeSpan(cells[serialColumn] ?? '') !== String(recordIndex)
    ) {
      problems.push(
        `记录 #${recordIndex}（第 ${index + 1} 行）序号应为「${recordIndex}」，` +
          `实际为「${stripCodeSpan(cells[serialColumn] ?? '')}」`,
      );
    }

    const fields = new Map<string, ParsedField>();
    let placeholder = false;
    for (const spec of FIELD_SPECS) {
      const column = columns.get(spec.label);
      if (column === undefined || cells[column] === undefined) {
        problems.push(
          `记录 #${recordIndex}（第 ${index + 1} 行）缺少字段「${spec.label}」`,
        );
        continue;
      }

      const value = stripCodeSpan(cells[column] ?? '');
      const isPlaceholder = PLACEHOLDER_PATTERN.test(value);
      // A value may be empty or filled by a person; only an unmarked fake
      // placeholder is rejected so the empty template stays honest.
      if (!isPlaceholder && PLACEHOLDER_HINT.test(value)) {
        problems.push(
          `记录 #${recordIndex}（第 ${index + 1} 行）字段「${spec.label}」的` +
            `占位符必须显式写成 （待填写：…），不能写「${value}」冒充真实内容`,
        );
      }
      if (isPlaceholder) placeholder = true;

      if (
        spec.label === CONCLUSION_FIELD &&
        value !== '' &&
        !isPlaceholder &&
        !CONCLUSION_VALUE_PATTERN.test(value)
      ) {
        problems.push(
          `记录 #${recordIndex}（第 ${index + 1} 行）字段「${CONCLUSION_FIELD}」` +
            `必须是「保留」或「修改」，实际为「${value}」`,
        );
      }

      fields.set(spec.label, { label: spec.label, value });
    }

    records.push({ index: recordIndex, line: index + 1, fields, placeholder });
  }

  if (records.length !== RECORD_COUNT) {
    problems.push(
      `记录数量应为 ${RECORD_COUNT} 条（记录 1–${RECORD_COUNT}），` +
        `实际解析到 ${records.length} 条（记录表从第 ${headerIndex + 1} 行开始）`,
    );
  }

  return { records, build, problems };
}

function problemText(parsed: ParsedDocument): string {
  return parsed.problems.join('\n');
}

const DOC_TEXT = readFileSync(DOC_PATH, 'utf8');

/** The first table and its data-row range in a document fixture. */
function tableRange(lines: readonly string[]): { header: number; end: number } {
  const header = findHeaderIndex(lines);
  if (header === -1) throw new Error('fixture 缺少记录表');
  let end = header + 2;
  while (end < lines.length && (lines[end] ?? '').trim().startsWith('|')) {
    end += 1;
  }
  return { header, end };
}

function columnFor(headerCells: readonly string[], label: string): number {
  if (label === RECORD_COLUMN) {
    const column = recordColumn(headerCells);
    if (column === -1) throw new Error(`fixture 缺少「${RECORD_COLUMN}」列`);
    return column;
  }
  const spec = FIELD_SPECS.find((item) => item.label === label);
  if (spec === undefined) throw new Error(`fixture 没有字段「${label}」`);
  const column = findColumn(headerCells, spec);
  if (column === undefined) throw new Error(`fixture 缺少字段「${label}」`);
  return column;
}

/** Replace one cell of one record, keeping the surrounding table intact. */
function withCell(
  text: string,
  recordIndex: number,
  label: string,
  value: string,
): string {
  const lines = text.split('\n');
  const { header } = tableRange(lines);
  const headerCells = splitTableRow(lines[header] ?? '');
  const column = columnFor(headerCells, label);
  const row = header + 1 + recordIndex;
  const cells = splitTableRow(lines[row] ?? '');
  if (cells.length === 0) throw new Error(`fixture 缺少记录 #${recordIndex}`);
  cells[column] = value;
  lines[row] = `| ${cells.join(' | ')} |`;
  return lines.join('\n');
}

function withoutRecord(text: string, recordIndex: number): string {
  const lines = text.split('\n');
  const { header, end } = tableRange(lines);
  const row = header + 1 + recordIndex;
  if (row >= end) throw new Error(`fixture 缺少记录 #${recordIndex}`);
  lines.splice(row, 1);
  return lines.join('\n');
}

function withoutFieldColumn(text: string, label: string): string {
  const lines = text.split('\n');
  const { header, end } = tableRange(lines);
  const headerCells = splitTableRow(lines[header] ?? '');
  const column = columnFor(headerCells, label);
  for (let index = header; index < end; index += 1) {
    const cells = splitTableRow(lines[index] ?? '');
    cells.splice(column, 1);
    lines[index] = `| ${cells.join(' | ')} |`;
  }
  return lines.join('\n');
}

function withoutConclusionOption(text: string, option: string): string {
  return text.replace(
    '结论（保留 / 修改）',
    option === '保留' ? '结论（修改）' : '结论（保留）',
  );
}

function withoutBuildField(text: string, label: string): string {
  const lines = text.split('\n');
  const index = lines.findIndex((line) =>
    line.trim().startsWith(`- ${label}：`),
  );
  if (index === -1) throw new Error(`fixture 缺少构建字段「${label}」`);
  lines.splice(index, 1);
  return lines.join('\n');
}

/** Fill every record cell and the build fields as a person later would. */
function filledDocument(text: string): string {
  const lines = text.split('\n');
  const { header, end } = tableRange(lines);
  const headerCells = splitTableRow(lines[header] ?? '');
  const conclusionColumn = columnFor(headerCells, CONCLUSION_FIELD);
  for (let index = header + 2; index < end; index += 1) {
    const cells = splitTableRow(lines[index] ?? '');
    cells.forEach((_cell, column) => {
      if (column === 0) return;
      cells[column] = column === conclusionColumn ? '保留' : '已填写';
    });
    lines[index] = `| ${cells.join(' | ')} |`;
  }
  return lines
    .join('\n')
    .replace(
      /(- 构建 commit：).*/u,
      '$1`0123456789abcdef0123456789abcdef01234567`',
    )
    .replace(
      /(- 实际挑战链接：).*/u,
      '$1`#/games/snake?challenge=abc123`',
    );
}

describe('docs/challenge-link-test.md 结构守卫', () => {
  it('空模板即通过结构校验，恰好 3 条记录并含构建信息', () => {
    const parsed = parseDocument(DOC_TEXT);

    expect(problemText(parsed)).toBe('');
    expect(parsed.records).toHaveLength(RECORD_COUNT);
    expect(parsed.build.buildCommit).not.toBeNull();
    expect(parsed.build.challengeLink).not.toBeNull();
  });

  it('每条记录都含 8 个必填字段与备注，序号为 1–3', () => {
    const parsed = parseDocument(DOC_TEXT);
    expect(parsed.problems).toEqual([]);

    for (const record of parsed.records) {
      for (const label of REQUIRED_FIELDS) {
        expect(
          record.fields.get(label),
          `记录 #${record.index}（第 ${record.line} 行）缺少字段「${label}」`,
        ).toBeDefined();
      }
      expect(
        record.fields.get(NOTE_FIELD),
        `记录 #${record.index}（第 ${record.line} 行）缺少字段「${NOTE_FIELD}」`,
      ).toBeDefined();
      expect(record.fields.size).toBe(REQUIRED_FIELDS.length + 1);
    }
  });

  it('结论字段同时声明「保留 / 修改」二选一选项', () => {
    const parsed = parseDocument(DOC_TEXT);
    expect(parsed.problems).toEqual([]);
    const headerLine =
      DOC_TEXT.split('\n').find((line) => line.includes('结论（保留 / 修改）')) ??
      '';
    expect(headerLine).toContain('保留');
    expect(headerLine).toContain('修改');
  });

  it('写明真人执行、agent 不得代填与 #749 填写规则', () => {
    for (const marker of FILLING_RULES_MARKERS) {
      expect(DOC_TEXT, `模板应写明「${marker}」`).toContain(marker);
    }
  });

  it('删除任一记录时失败并指出实际条数', () => {
    for (let recordIndex = 1; recordIndex <= RECORD_COUNT; recordIndex += 1) {
      const parsed = parseDocument(withoutRecord(DOC_TEXT, recordIndex));

      expect(parsed.records).toHaveLength(RECORD_COUNT - 1);
      expect(
        problemText(parsed),
        `删除记录 #${recordIndex} 应失败`,
      ).toContain('记录数量应为 3 条');
    }
  });

  it('删除「记录」序号列时失败', () => {
    const parsed = parseDocument(withoutFieldColumn(DOC_TEXT, RECORD_COLUMN));

    expect(problemText(parsed)).toContain('缺少「记录」序号列');
  });

  it('删除任一字段列时失败并指出字段', () => {
    for (const label of [...REQUIRED_FIELDS, NOTE_FIELD]) {
      const parsed = parseDocument(withoutFieldColumn(DOC_TEXT, label));

      expect(
        problemText(parsed),
        `删除字段「${label}」应失败`,
      ).toContain(`缺少字段「${label}」`);
    }
  });

  it('删除结论中的任一选项时失败', () => {
    for (const option of CONCLUSION_OPTIONS) {
      const parsed = parseDocument(withoutConclusionOption(DOC_TEXT, option));

      expect(
        problemText(parsed),
        `删除结论选项「${option}」应失败`,
      ).toContain('「保留 / 修改」');
    }
  });

  it('删除构建信息字段时失败并指出字段', () => {
    for (const label of [BUILD_COMMIT_FIELD, CHALLENGE_LINK_FIELD]) {
      const parsed = parseDocument(withoutBuildField(DOC_TEXT, label));

      expect(problemText(parsed)).toContain(label);
    }
  });

  it('字段值允许暂时为空，也允许真人填写后继续通过', () => {
    const emptyCell = withCell(DOC_TEXT, 1, '日期', '');
    expect(problemText(parseDocument(emptyCell))).toBe('');

    const filledText = filledDocument(DOC_TEXT);
    // Guard the fixture itself: a formatting drift must not silently leave the
    // build placeholders in place and turn this test into a no-op.
    expect(filledText).toContain('0123456789abcdef0123456789abcdef01234567');
    expect(filledText).toContain('#/games/snake?challenge=abc123');

    const filled = parseDocument(filledText);
    expect(problemText(filled)).toBe('');
    expect(filled.records).toHaveLength(RECORD_COUNT);
    for (const record of filled.records) {
      expect(record.placeholder).toBe(false);
    }
  });

  it('记录序号被改乱时失败', () => {
    const parsed = parseDocument(withCell(DOC_TEXT, 1, RECORD_COLUMN, '4'));

    expect(problemText(parsed)).toContain('序号应为「1」');
  });

  it('未标注的占位符不能冒充真实内容', () => {
    const parsed = parseDocument(withCell(DOC_TEXT, 1, '逐字原话', '待填写'));

    expect(problemText(parsed)).toContain(
      '字段「逐字原话」的占位符必须显式写成 （待填写：…）',
    );
  });

  it('结论值填成二选一之外的值时失败', () => {
    const parsed = parseDocument(withCell(DOC_TEXT, 1, CONCLUSION_FIELD, '通过'));

    expect(problemText(parsed)).toContain(
      '字段「结论」必须是「保留」或「修改」',
    );
  });

  it('结论写成「选项 + 一句依据」的自然格式时仍通过', () => {
    for (const value of [
      '保留。链接清晰，能打到同一局。',
      '修改，因为有人没看懂胜负。',
      '保留 理由：愿意再发。',
      '修改 - 需要改结算文案。',
      '保留！链接清晰',
      '修改？因为有人没看懂。',
      '保留、理由见备注。',
      '保留…理由见备注。',
    ]) {
      const parsed = parseDocument(
        withCell(DOC_TEXT, 1, CONCLUSION_FIELD, value),
      );
      expect(problemText(parsed), `结论「${value}」应被接受`).toBe('');
    }
  });

  it('结论同时写两个选项时失败', () => {
    const parsed = parseDocument(
      withCell(DOC_TEXT, 1, CONCLUSION_FIELD, '保留 / 修改'),
    );

    expect(problemText(parsed)).toContain(
      '字段「结论」必须是「保留」或「修改」',
    );
  });

  it('逐字原话含竖线或嵌套括号占位符时不误判', () => {
    const quote = withCell(
      DOC_TEXT,
      1,
      '逐字原话',
      '`他说：「先看目标 | 再打一局」`',
    );
    expect(problemText(parseDocument(quote))).toBe('');

    const escapedQuote = withCell(
      DOC_TEXT,
      1,
      '逐字原话',
      '他说：「先看目标 \\| 再打一局」',
    );
    expect(problemText(parseDocument(escapedQuote))).toBe('');

    const nested = withCell(
      DOC_TEXT,
      1,
      '是否看懂目标',
      '`（待填写：是 / 否（见备注））`',
    );
    expect(problemText(parseDocument(nested))).toBe('');
  });
});
