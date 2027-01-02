import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BudgetDocsSyntaxErrorConstructor } from '../../scripts/lib/budget-docs-syntax.mjs';
import {
  BudgetDocsSyntaxError,
  FRAMEWORK_ALL_JS,
  FRAMEWORK_BUDGET_LINES,
  FRAMEWORK_CURRENT_FILE,
  FRAMEWORK_CURRENT_FILE_LINE,
  FRAMEWORK_ENTRY,
  FRAMEWORK_PATH,
  FRAMEWORK_SECTION,
  FRAMEWORK_SECTION_LABEL,
  FRAMEWORK_SECTION_SPEC,
  FRAMEWORK_ZHEN_SHA,
  README_ALL_JS,
  README_BUDGET_LINES,
  README_CSS,
  README_ENTRY,
  README_PATH,
  README_SECTION,
  README_SECTION_LABEL,
  README_SECTION_SPEC,
  README_ZHEN_SHA,
  findUniqueLineIndex,
  locateSection,
  parseBudgetKb,
  sectionLines,
  uniqueLine,
} from '../../scripts/lib/budget-docs-syntax.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');

function execLine(pattern: RegExp, line: string): RegExpExecArray {
  const match = pattern.exec(line);
  if (match === null) throw new Error(`图案 ${String(pattern)} 无法匹配：${line}`);
  return match;
}

function lineWith(text: string, marker: string): string {
  const line = text.split(/\r?\n/).find((candidate) => candidate.includes(marker));
  if (line === undefined) throw new Error(`找不到包含「${marker}」的行`);
  return line;
}

function replaceCaptured(
  line: string,
  pattern: RegExp,
  replacements: Readonly<Record<number, string>>,
): string {
  const match = execLine(pattern, line);
  if (match.indices === undefined) throw new Error('共享预算行正则缺少 d 标志索引');
  let result = line;
  const edits = Object.entries(replacements)
    .map(([group, value]) => {
      const indices = match.indices?.[Number(group)];
      if (indices === undefined) throw new Error(`无法定位第 ${group} 个捕获组`);
      return { start: indices[0], end: indices[1], value };
    })
    .sort((left, right) => right.start - left.start);
  for (const edit of edits) {
    result = `${result.slice(0, edit.start)}${edit.value}${result.slice(edit.end)}`;
  }
  return result;
}

function expectSyntaxError(
  run: () => unknown,
  path?: string,
): BudgetDocsSyntaxError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BudgetDocsSyntaxError);
    const syntaxError = error as BudgetDocsSyntaxError;
    if (path !== undefined) expect(syntaxError.path).toBe(path);
    return syntaxError;
  }
  throw new Error('预期抛出 BudgetDocsSyntaxError');
}

class TestBudgetError extends Error {
  readonly path?: string;

  constructor(message: string, path?: string) {
    super(message);
    this.name = 'TestBudgetError';
    if (path !== undefined) this.path = path;
  }
}

interface BudgetLineCase {
  name: string;
  pattern: RegExp;
  line: string;
  groups: string[];
  numbers: Record<number, number>;
  files?: Record<number, string>;
}

const BUDGET_LINE_CASES: BudgetLineCase[] = [
  {
    name: 'README Entry JS',
    pattern: README_ENTRY,
    line: '# Entry JS: 93.92 KB (28.79 KB gzip)',
    groups: ['93.92 KB', '28.79 KB'],
    numbers: { 1: 93.92, 2: 28.79 },
  },
  {
    name: 'README All JS chunks',
    pattern: README_ALL_JS,
    line: '# All JS chunks: 174.38 KB gzip (2D game budget 180 KB)',
    groups: ['174.38 KB'],
    numbers: { 1: 174.38 },
  },
  {
    name: 'README CSS',
    pattern: README_CSS,
    line: '# CSS: 36.40 KB gzip',
    groups: ['36.40 KB'],
    numbers: { 1: 36.4 },
  },
  {
    name: 'README Zhen Sha view JS',
    pattern: README_ZHEN_SHA,
    line: '# Zhen Sha view JS: zhen-sha-view-CQImZUNW.js 16.13 KB gzip (per-game budget 35 KB)',
    groups: ['zhen-sha-view-CQImZUNW.js', '16.13 KB'],
    numbers: { 2: 16.13 },
    files: { 1: 'zhen-sha-view-CQImZUNW.js' },
  },
  {
    name: 'framework entry JS',
    pattern: FRAMEWORK_ENTRY,
    line: '- 入口 JS 约 28.79 KB gzip；其余文字保持不变',
    groups: ['28.79 KB'],
    numbers: { 1: 28.79 },
  },
  {
    name: 'framework all JS chunks',
    pattern: FRAMEWORK_ALL_JS,
    line: '- 全部 JS chunk 合计 ≤180 KB gzip（当前约 174.38 KB gzip），其余文字',
    groups: ['180 KB', '174.38 KB'],
    numbers: { 1: 180, 2: 174.38 },
  },
  {
    name: 'framework Zhen Sha view JS',
    pattern: FRAMEWORK_ZHEN_SHA,
    line: '- 并匹配 `dist/assets/zhen-sha-view-*.js` 要求合计 ≤35 KB gzip（当前约 16.13 KB gzip）',
    groups: ['35 KB', '16.13 KB'],
    numbers: { 1: 35, 2: 16.13 },
  },
];

describe('shared budget line patterns', () => {
  for (const testCase of BUDGET_LINE_CASES) {
    it(`parses ${testCase.name}`, () => {
      expect(testCase.pattern.flags).toContain('d');

      const match = execLine(testCase.pattern, testCase.line);

      expect(match.slice(1)).toEqual(testCase.groups);
      for (const [group, expected] of Object.entries(testCase.numbers)) {
        const captured = match[Number(group)];
        expect(captured).toBeDefined();
        expect(parseBudgetKb(captured ?? '')).toBe(expected);
      }
      for (const [group, expected] of Object.entries(testCase.files ?? {})) {
        expect(match[Number(group)]).toBe(expected);
      }
    });
  }

  it('matches all seven budget lines in the current repository documents', () => {
    for (const [text, lineSpec] of [
      [README, README_BUDGET_LINES.entry],
      [README, README_BUDGET_LINES.allJs],
      [README, README_BUDGET_LINES.css],
      [README, README_BUDGET_LINES.zhenSha],
    ] as const) {
      const match = execLine(lineSpec.pattern, lineWith(text, lineSpec.marker));
      expect(match[0].length).toBeGreaterThan(0);
    }

    const frameworkBullet = lineWith(
      FRAMEWORK,
      FRAMEWORK_BUDGET_LINES.entry.marker,
    );
    for (const lineSpec of [
      FRAMEWORK_BUDGET_LINES.entry,
      FRAMEWORK_BUDGET_LINES.allJs,
      FRAMEWORK_BUDGET_LINES.zhenSha,
    ]) {
      const match = execLine(lineSpec.pattern, frameworkBullet);
      expect(match[0].length).toBeGreaterThan(0);
    }

    const currentFile = execLine(
      FRAMEWORK_CURRENT_FILE_LINE.pattern,
      lineWith(FRAMEWORK, FRAMEWORK_CURRENT_FILE_LINE.marker),
    );
    expect(currentFile[1]).toMatch(/^zhen-sha-view-.+\.js$/);
  });

  it('keeps every line spec pointed at the exported pattern', () => {
    expect(README_BUDGET_LINES.entry.pattern).toBe(README_ENTRY);
    expect(README_BUDGET_LINES.allJs.pattern).toBe(README_ALL_JS);
    expect(README_BUDGET_LINES.css.pattern).toBe(README_CSS);
    expect(README_BUDGET_LINES.zhenSha.pattern).toBe(README_ZHEN_SHA);
    expect(FRAMEWORK_BUDGET_LINES.entry.pattern).toBe(FRAMEWORK_ENTRY);
    expect(FRAMEWORK_BUDGET_LINES.allJs.pattern).toBe(FRAMEWORK_ALL_JS);
    expect(FRAMEWORK_BUDGET_LINES.zhenSha.pattern).toBe(FRAMEWORK_ZHEN_SHA);
    expect(FRAMEWORK_CURRENT_FILE_LINE.pattern).toBe(FRAMEWORK_CURRENT_FILE);
  });

  it('parses KB captures through parseBudgetKb and rejects other shapes', () => {
    expect(parseBudgetKb('93.92 KB')).toBe(93.92);
    expect(parseBudgetKb('180 KB')).toBe(180);
    expect(() => parseBudgetKb('93.92')).toThrow(BudgetDocsSyntaxError);
    expect(() => parseBudgetKb('many KB')).toThrow(BudgetDocsSyntaxError);
  });
});

interface RewriteCase {
  name: string;
  pattern: RegExp;
  line: string;
  replacements: Record<number, string>;
  expected: string;
}

const REWRITE_CASES: RewriteCase[] = [
  {
    name: 'README Entry JS',
    pattern: README_ENTRY,
    line: '# Entry JS: 93.92 KB (28.79 KB gzip)',
    replacements: { 1: '97.00 KB', 2: '30.00 KB' },
    expected: '# Entry JS: 97.00 KB (30.00 KB gzip)',
  },
  {
    name: 'README All JS chunks',
    pattern: README_ALL_JS,
    line: '# All JS chunks: 174.38 KB gzip (2D game budget 180 KB)',
    replacements: { 1: '180.00 KB' },
    expected: '# All JS chunks: 180.00 KB gzip (2D game budget 180 KB)',
  },
  {
    name: 'README CSS',
    pattern: README_CSS,
    line: '# CSS: 36.40 KB gzip',
    replacements: { 1: '37.00 KB' },
    expected: '# CSS: 37.00 KB gzip',
  },
  {
    name: 'README Zhen Sha view JS',
    pattern: README_ZHEN_SHA,
    line: '# Zhen Sha view JS: zhen-sha-view-CQImZUNW.js 16.13 KB gzip',
    replacements: { 1: 'zhen-sha-view-NEW12345.js', 2: '17.00 KB' },
    expected: '# Zhen Sha view JS: zhen-sha-view-NEW12345.js 17.00 KB gzip',
  },
  {
    name: 'framework entry JS',
    pattern: FRAMEWORK_ENTRY,
    line: '- 入口 JS 约 28.79 KB gzip；其余文字保持不变',
    replacements: { 1: '30.00 KB' },
    expected: '- 入口 JS 约 30.00 KB gzip；其余文字保持不变',
  },
  {
    name: 'framework all JS chunks',
    pattern: FRAMEWORK_ALL_JS,
    line: '- 全部 JS chunk 合计 ≤180 KB gzip（当前约 174.38 KB gzip），其余文字',
    replacements: { 2: '180.00 KB' },
    expected:
      '- 全部 JS chunk 合计 ≤180 KB gzip（当前约 180.00 KB gzip），其余文字',
  },
  {
    name: 'framework Zhen Sha view JS',
    pattern: FRAMEWORK_ZHEN_SHA,
    line: '- 并匹配 `dist/assets/zhen-sha-view-*.js` 要求合计 ≤35 KB gzip（当前约 16.13 KB gzip）',
    replacements: { 2: '17.00 KB' },
    expected:
      '- 并匹配 `dist/assets/zhen-sha-view-*.js` 要求合计 ≤35 KB gzip（当前约 17.00 KB gzip）',
  },
  {
    name: 'framework current filename',
    pattern: FRAMEWORK_CURRENT_FILE,
    line: '- 入口 JS 约 28.79 KB gzip；当前文件名 `zhen-sha-view-CQImZUNW.js`：其余文字',
    replacements: { 1: 'zhen-sha-view-NEW12345.js' },
    expected:
      '- 入口 JS 约 28.79 KB gzip；当前文件名 `zhen-sha-view-NEW12345.js`：其余文字',
  },
];

describe('writer rewrite capture indices', () => {
  for (const testCase of REWRITE_CASES) {
    it(`rewrites ${testCase.name} by capture-group index`, () => {
      const match = execLine(testCase.pattern, testCase.line);
      expect(testCase.pattern.flags).toContain('d');
      const groupIndices = match.indices;
      expect(groupIndices).toBeDefined();
      if (groupIndices === undefined) return;

      for (const group of Object.keys(testCase.replacements).map(Number)) {
        const indices = groupIndices[group];
        const captured = match[group];
        expect(indices).toBeDefined();
        expect(captured).toBeDefined();
        if (indices !== undefined && captured !== undefined) {
          expect(testCase.line.slice(indices[0], indices[1])).toBe(captured);
        }
      }

      expect(
        replaceCaptured(testCase.line, testCase.pattern, testCase.replacements),
      ).toBe(testCase.expected);
    });
  }

  it('captures README chunk filenames with and without surrounding backticks', () => {
    for (const line of [
      '# Zhen Sha view JS: zhen-sha-view-CQImZUNW.js 16.13 KB gzip',
      '# Zhen Sha view JS: `zhen-sha-view-CQImZUNW.js` 16.13 KB gzip',
    ]) {
      const match = execLine(README_ZHEN_SHA, line);
      expect(match[1]).toBe('zhen-sha-view-CQImZUNW.js');
      const indices = match.indices?.[1];
      expect(indices).toBeDefined();
      if (indices !== undefined) {
        expect(line.slice(indices[0], indices[1])).toBe('zhen-sha-view-CQImZUNW.js');
      }
    }
  });

  it('captures the backticked framework current filename', () => {
    const line =
      '- 入口 JS 约 28.79 KB gzip；当前文件名 `zhen-sha-view-CQImZUNW.js`：其余文字';
    const match = execLine(FRAMEWORK_CURRENT_FILE, line);
    expect(match[1]).toBe('zhen-sha-view-CQImZUNW.js');
    const indices = match.indices?.[1];
    expect(indices).toBeDefined();
    if (indices !== undefined) {
      expect(line.slice(indices[0], indices[1])).toBe('zhen-sha-view-CQImZUNW.js');
    }
  });
});

describe('shared section specs', () => {
  it('exposes paths, headings and labels for both sections', () => {
    expect(README_SECTION_SPEC).toMatchObject({
      path: README_PATH,
      heading: README_SECTION,
      label: README_SECTION_LABEL,
    });
    expect(FRAMEWORK_SECTION_SPEC).toMatchObject({
      path: FRAMEWORK_PATH,
      heading: FRAMEWORK_SECTION_LABEL,
      label: FRAMEWORK_SECTION_LABEL,
    });
  });

  it('matches section headings through the shared predicates', () => {
    expect(README_SECTION_SPEC.isHeading(`  ${README_SECTION}  `)).toBe(true);
    expect(README_SECTION_SPEC.isHeading('### 验证')).toBe(false);
    expect(FRAMEWORK_SECTION.test('## 14. 性能与已知限制')).toBe(true);
    expect(FRAMEWORK_SECTION.test('## 15. 其他')).toBe(false);
    expect(FRAMEWORK_SECTION_SPEC.isHeading('## 14. 性能与已知限制')).toBe(true);
    expect(FRAMEWORK_SECTION_SPEC.isHeading('## 15. 其他')).toBe(false);
  });
});

describe('section location helpers', () => {
  it('returns the body bounds excluding both headings', () => {
    const readmeLines = ['# Title', '', README_SECTION, 'line one', '## Next', 'outside'];
    const readmeRange = locateSection(readmeLines, README_SECTION_SPEC);

    expect(readmeRange).toEqual({ start: 3, end: 4 });
    expect(readmeLines.slice(readmeRange.start, readmeRange.end)).toEqual([
      'line one',
    ]);

    const frameworkLines = [
      '## 13. 上一节',
      '上一节正文',
      '## 14. 性能与已知限制',
      '- 预算行',
      '## 15. 下一节',
      '外部正文',
    ];
    expect(locateSection(frameworkLines, FRAMEWORK_SECTION_SPEC)).toEqual({
      start: 3,
      end: 4,
    });
  });

  it('ends a section at the first trimmed level-2 heading even when indented', () => {
    const lines = [README_SECTION, 'body', '  ## Indented', 'outside'];

    expect(locateSection(lines, README_SECTION_SPEC)).toEqual({
      start: 1,
      end: 2,
    });
  });

  it('extracts section body lines from LF and CRLF documents', () => {
    const text = [
      '# Title',
      README_SECTION,
      'line one',
      'line two',
      '## Next',
      'outside',
    ].join('\r\n');

    expect(sectionLines(text, README_SECTION_SPEC)).toEqual([
      'line one',
      'line two',
    ]);

    const frameworkText = [
      '## 13. 上一节',
      '## 14. 性能',
      '- bullet',
      '## 15. 下一节',
    ].join('\n');
    expect(sectionLines(frameworkText, FRAMEWORK_SECTION_SPEC)).toEqual([
      '- bullet',
    ]);
  });

  it('reports missing and duplicated README verification headings', () => {
    const missing = expectSyntaxError(
      () => locateSection(['# Title', '## 其他'], README_SECTION_SPEC),
      README_PATH,
    );
    expect(missing.message).toContain(`找不到「${README_SECTION}」小节`);

    const duplicated = expectSyntaxError(
      () =>
        sectionLines(
          [README_SECTION, 'a', README_SECTION, 'b'].join('\n'),
          README_SECTION_SPEC,
        ),
      README_PATH,
    );
    expect(duplicated.message).toContain('找到 2 个');
    expect(duplicated.message).toContain(README_SECTION);
  });

  it('reports missing and duplicated framework section 14 headings', () => {
    const missing = expectSyntaxError(
      () => locateSection(['## 13. 其他'], FRAMEWORK_SECTION_SPEC),
      FRAMEWORK_PATH,
    );
    expect(missing.message).toContain(
      `找不到「${FRAMEWORK_SECTION_LABEL}」小节`,
    );

    const duplicated = expectSyntaxError(
      () =>
        locateSection(
          ['## 14. 一', 'a', '## 14. 二', 'b'],
          FRAMEWORK_SECTION_SPEC,
        ),
      FRAMEWORK_PATH,
    );
    expect(duplicated.message).toContain('找到 2 个');
  });

  it('raises the provided ErrorClass with path for shared locator errors', () => {
    const ErrorClass: BudgetDocsSyntaxErrorConstructor = TestBudgetError;

    try {
      locateSection(['## 其他'], README_SECTION_SPEC, ErrorClass);
      throw new Error('预期抛出 TestBudgetError');
    } catch (error) {
      expect(error).toBeInstanceOf(TestBudgetError);
      const customError = error as TestBudgetError;
      expect(customError.path).toBe(README_PATH);
      expect(customError.message).toContain(README_PATH);
    }
  });
});

describe('unique line helpers', () => {
  it('returns the unique line and its global index inside a section', () => {
    const docLines = [
      'Entry JS: outside the section',
      README_SECTION,
      'Entry JS: inside the section',
      '## Next',
    ];
    const section = locateSection(docLines, README_SECTION_SPEC);

    expect(
      findUniqueLineIndex(
        docLines,
        section,
        README_BUDGET_LINES.entry.marker,
        README_PATH,
        README_SECTION_LABEL,
      ),
    ).toBe(2);
    expect(
      uniqueLine(
        docLines.slice(section.start, section.end),
        README_BUDGET_LINES.entry.marker,
        README_PATH,
        README_SECTION_LABEL,
      ),
    ).toBe('Entry JS: inside the section');
  });

  it('ignores the same marker outside the resolved section', () => {
    const docLines = [
      'CSS: outside',
      README_SECTION,
      'CSS: inside',
      '## Next',
    ];
    const section = locateSection(docLines, README_SECTION_SPEC);

    expect(
      findUniqueLineIndex(
        docLines,
        section,
        README_BUDGET_LINES.css.marker,
        README_PATH,
        README_SECTION_LABEL,
      ),
    ).toBe(2);
  });

  it('reports missing, duplicated and repeatedly-marked unique lines', () => {
    const missing = expectSyntaxError(
      () =>
        uniqueLine(
          ['no marker'],
          README_BUDGET_LINES.entry.marker,
          README_PATH,
          README_SECTION_LABEL,
        ),
      README_PATH,
    );
    expect(missing.message).toContain(
      `缺少包含「${README_BUDGET_LINES.entry.marker}」的行`,
    );

    const duplicated = expectSyntaxError(
      () =>
        uniqueLine(
          ['Entry JS: a', 'Entry JS: b'],
          README_BUDGET_LINES.entry.marker,
          README_PATH,
          README_SECTION_LABEL,
        ),
      README_PATH,
    );
    expect(duplicated.message).toContain('应恰好一行，实际 2 行');

    const repeated = expectSyntaxError(
      () =>
        uniqueLine(
          ['Entry JS: a Entry JS: b'],
          README_BUDGET_LINES.entry.marker,
          README_PATH,
          README_SECTION_LABEL,
        ),
      README_PATH,
    );
    expect(repeated.message).toContain('出现了 2 次');
  });

  it('applies the same unique-line contract to findUniqueLineIndex', () => {
    const docLines = [
      README_SECTION,
      'Entry JS: one',
      'Entry JS: two',
      '## Next',
    ];
    const section = locateSection(docLines, README_SECTION_SPEC);

    const duplicated = expectSyntaxError(
      () =>
        findUniqueLineIndex(
          docLines,
          section,
          README_BUDGET_LINES.entry.marker,
          README_PATH,
          README_SECTION_LABEL,
        ),
      README_PATH,
    );
    expect(duplicated.message).toContain('应恰好一行，实际 2 行');

    const missing = expectSyntaxError(
      () =>
        findUniqueLineIndex(
          docLines,
          { start: 1, end: 2 },
          README_BUDGET_LINES.css.marker,
          README_PATH,
          README_SECTION_LABEL,
        ),
      README_PATH,
    );
    expect(missing.message).toContain(
      `缺少包含「${README_BUDGET_LINES.css.marker}」的行`,
    );
  });

  it('finds the framework current filename line through its shared spec', () => {
    const lines = [
      '## 14. 性能',
      '- 入口 JS 约 28.79 KB gzip；当前文件名 `zhen-sha-view-X.js`',
      '## 15. 其他',
    ];
    const section = locateSection(lines, FRAMEWORK_SECTION_SPEC);
    const index = findUniqueLineIndex(
      lines,
      section,
      FRAMEWORK_CURRENT_FILE_LINE.marker,
      FRAMEWORK_PATH,
      FRAMEWORK_SECTION_LABEL,
    );

    expect(index).toBe(1);
    const match = execLine(
      FRAMEWORK_CURRENT_FILE_LINE.pattern,
      lines[index] ?? '',
    );
    expect(match[1]).toBe('zhen-sha-view-X.js');
  });
});
