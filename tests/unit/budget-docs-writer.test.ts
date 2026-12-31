import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { BudgetReport } from '../../scripts/lib/budget.mjs';
import { formatGzipKb } from '../../scripts/lib/budget.mjs';
import type { BudgetDocsWritePlan } from '../../scripts/lib/budget-docs-writer.mjs';
import {
  BudgetDocsWriterError,
  planBudgetDocsWrites,
} from '../../scripts/lib/budget-docs-writer.mjs';
import {
  compareBudgetDocs,
  readBudgetDocs,
} from '../../scripts/lib/budget-docs.mjs';
import { parseBaseline } from '../../scripts/lib/score.mjs';
import {
  BASELINE_RELATIVE_PATH,
  bytesFromBudgetReport,
  compareBaselineBytes,
} from '../../scripts/lib/score-baseline-freshness.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');
const BASELINE = readFileSync(join(ROOT, BASELINE_RELATIVE_PATH), 'utf8');

const README_PATH = 'README.md';
const FRAMEWORK_PATH = 'docs/framework.md';
const BASELINE_PATH = BASELINE_RELATIVE_PATH;

const CHUNK_FILE = 'zhen-sha-view-NEW12345.js';

/** A report whose KB numbers and exact bytes differ from the committed docs. */
const CHANGED_REPORT: BudgetReport = {
  entry: { file: 'assets/index-new.js', bytes: 97_000, gzipBytes: 30_000 },
  allJs: { files: ['index-new.js'], gzipBytes: 181_000 },
  cssGzipBytes: 31_000,
  zhenSha: {
    chunks: [{ file: CHUNK_FILE, bytes: 51_000, gzipBytes: 17_000 }],
    gzipBytes: 17_000,
  },
  failures: [],
};

function kbToBytes(kb: number): number {
  return Math.round(kb * 1024);
}

/**
 * A report matching the committed documents exactly, including the baseline's
 * exact byte fields; planning it must be a byte-for-byte no-op.
 */
function currentReport(): BudgetReport {
  const docs = readBudgetDocs({ readme: README, framework: FRAMEWORK });
  const baseline = parseBaseline(BASELINE, BASELINE_PATH);
  if (baseline.entryGzipBytes === null || baseline.totalJsGzipBytes === null) {
    throw new Error('当前基线缺少精确字节字段，无法构造 no-op 报告');
  }
  const zhenShaGzipBytes = kbToBytes(docs.readme.zhenSha.gzipKb);
  return {
    entry: {
      file: 'assets/index-abc123.js',
      bytes: kbToBytes(docs.readme.entry.rawKb),
      gzipBytes: baseline.entryGzipBytes,
    },
    allJs: { files: ['index-abc123.js'], gzipBytes: baseline.totalJsGzipBytes },
    cssGzipBytes: kbToBytes(docs.readme.css.gzipKb),
    zhenSha: {
      chunks: [
        { file: docs.readme.zhenSha.file, bytes: 0, gzipBytes: zhenShaGzipBytes },
      ],
      gzipBytes: zhenShaGzipBytes,
    },
    failures: [],
  };
}

function afterOf(plan: BudgetDocsWritePlan, path: string): string {
  const file = plan.files.find((candidate) => candidate.path === path);
  if (file === undefined) throw new Error(`计划缺少 ${path}`);
  return file.after;
}

function assertAccepted(plan: BudgetDocsWritePlan, report: BudgetReport): void {
  const readme = afterOf(plan, README_PATH);
  const framework = afterOf(plan, FRAMEWORK_PATH);
  const baselineText = afterOf(plan, BASELINE_PATH);
  const chunks = report.zhenSha.chunks;
  if (chunks.length !== 1) throw new Error('测试报告应只有一个 zhen-sha chunk');
  const chunk = chunks[0];
  if (chunk === undefined) throw new Error('测试报告缺少 zhen-sha chunk');

  const docs = readBudgetDocs({ readme, framework });
  expect(compareBudgetDocs(docs, report)).toEqual([]);

  const baseline = parseBaseline(baselineText, BASELINE_PATH);
  expect(compareBaselineBytes(bytesFromBudgetReport(report), baseline).fresh).toBe(true);
  expect(framework).toContain(`当前文件名 \`${chunk.file}\``);
  expect(readme).toContain(
    `Zhen Sha view JS: ${chunk.file} ${formatGzipKb(report.zhenSha.gzipBytes)} gzip`,
  );
}

function changedLineIndexes(before: string, after: string): number[] {
  const beforeLines = before.split('\n');
  const afterLines = after.split('\n');
  expect(afterLines).toHaveLength(beforeLines.length);
  const changed: number[] = [];
  for (let index = 0; index < beforeLines.length; index += 1) {
    if (beforeLines[index] !== afterLines[index]) changed.push(index);
  }
  return changed;
}

function lineIndex(text: string, marker: string): number {
  const index = text.split('\n').findIndex((line) => line.includes(marker));
  if (index < 0) throw new Error(`找不到包含「${marker}」的行`);
  return index;
}

function removeLine(text: string, marker: string): string {
  const lines = text.split('\n');
  lines.splice(lineIndex(text, marker), 1);
  return lines.join('\n');
}

function duplicateLine(text: string, marker: string): string {
  const lines = text.split('\n');
  const index = lineIndex(text, marker);
  lines.splice(index, 0, lines[index] ?? '');
  return lines.join('\n');
}

function mutateLine(
  text: string,
  marker: string,
  mutate: (line: string) => string,
): string {
  const lines = text.split('\n');
  const index = lineIndex(text, marker);
  lines[index] = mutate(lines[index] ?? '');
  return lines.join('\n');
}

function expectWriterError(run: () => unknown, path: string): BudgetDocsWriterError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(BudgetDocsWriterError);
    const writerError = error as BudgetDocsWriterError;
    expect(writerError.path).toBe(path);
    expect(writerError.message).toContain(path);
    return writerError;
  }
  throw new Error(`预期抛出 ${path} 的 BudgetDocsWriterError`);
}

/**
 * A deliberately non-canonical baseline: 4-space indentation, reordered keys,
 * extra whitespace around colons and an unrelated extra field. The writer must
 * preserve every byte except the two generated numbers.
 */
function customBaseline(): string {
  const parsed = JSON.parse(BASELINE) as { checks: Record<string, string | null> };
  const checkEntries = Object.entries(parsed.checks);
  const checkLines = checkEntries.map(
    ([name, value], index) =>
      `        ${JSON.stringify(name)}: ${JSON.stringify(value)}${index === checkEntries.length - 1 ? '' : ','}`,
  );
  return [
    '{',
    '    "checks": {',
    ...checkLines,
    '    },',
    '    "unitTests" :   10191,',
    '    "note": "keep   spaces, order and this field",',
    '    "totalJsGzipBytes" :  177795,',
    '    "entryGzipBytes": 29360,',
    '    "extra": {"nested": [1, 2, 3]}',
    '}',
    '',
  ].join('\n');
}

describe('planBudgetDocsWrites generated contract', () => {
  it('writes all three generated documents for a new report', () => {
    const plan = planBudgetDocsWrites({
      readme: README,
      framework: FRAMEWORK,
      baselineText: BASELINE,
      report: CHANGED_REPORT,
    });

    expect(plan.changedPaths).toEqual([README_PATH, FRAMEWORK_PATH, BASELINE_PATH]);
    expect(plan.files.map((file) => file.path)).toEqual([
      README_PATH,
      FRAMEWORK_PATH,
      BASELINE_PATH,
    ]);
    expect(plan.files.every((file) => file.changed)).toBe(true);
    assertAccepted(plan, CHANGED_REPORT);

    const readmeAfter = afterOf(plan, README_PATH);
    expect(readmeAfter).toContain(
      `# Entry JS: ${formatGzipKb(CHANGED_REPORT.entry.bytes)} (${formatGzipKb(CHANGED_REPORT.entry.gzipBytes)} gzip)`,
    );
    expect(readmeAfter).toContain(
      `# All JS chunks: ${formatGzipKb(CHANGED_REPORT.allJs.gzipBytes)} gzip`,
    );
    expect(readmeAfter).toContain(
      `# CSS: ${formatGzipKb(CHANGED_REPORT.cssGzipBytes)} gzip`,
    );
    expect(readmeAfter).toContain(
      `# Zhen Sha view JS: ${CHUNK_FILE} ${formatGzipKb(CHANGED_REPORT.zhenSha.gzipBytes)} gzip`,
    );

    const frameworkAfter = afterOf(plan, FRAMEWORK_PATH);
    expect(frameworkAfter).toContain(
      `入口 JS 约 ${formatGzipKb(CHANGED_REPORT.entry.gzipBytes)} gzip`,
    );
    expect(frameworkAfter).toContain(
      `全部 JS chunk 合计 ≤180 KB gzip（当前约 ${formatGzipKb(CHANGED_REPORT.allJs.gzipBytes)} gzip）`,
    );
    expect(frameworkAfter).toContain(
      `要求合计 ≤35 KB gzip（当前约 ${formatGzipKb(CHANGED_REPORT.zhenSha.gzipBytes)} gzip）`,
    );

    const baselineAfter = afterOf(plan, BASELINE_PATH);
    const baseline = parseBaseline(baselineAfter, BASELINE_PATH);
    expect(baseline.entryGzipBytes).toBe(CHANGED_REPORT.entry.gzipBytes);
    expect(baseline.totalJsGzipBytes).toBe(CHANGED_REPORT.allJs.gzipBytes);
  });

  it('keeps unrelated README and framework text byte-for-byte', () => {
    const plan = planBudgetDocsWrites({
      readme: README,
      framework: FRAMEWORK,
      baselineText: BASELINE,
      report: CHANGED_REPORT,
    });

    const readmeChanged = changedLineIndexes(README, afterOf(plan, README_PATH));
    expect(readmeChanged).toHaveLength(4);
    for (const index of readmeChanged) {
      const line = afterOf(plan, README_PATH).split('\n')[index] ?? '';
      expect(line).toMatch(/Entry JS:|All JS chunks:|CSS:|Zhen Sha view JS:/);
    }

    const frameworkChanged = changedLineIndexes(
      FRAMEWORK,
      afterOf(plan, FRAMEWORK_PATH),
    );
    expect(frameworkChanged).toHaveLength(1);
    expect(afterOf(plan, FRAMEWORK_PATH).split('\n')[frameworkChanged[0] ?? -1]).toContain(
      '入口 JS 约',
    );
  });

  it('keeps unrelated baseline fields, ordering and formatting byte-for-byte', () => {
    const baselineBefore = customBaseline();
    const plan = planBudgetDocsWrites({
      readme: README,
      framework: FRAMEWORK,
      baselineText: baselineBefore,
      report: CHANGED_REPORT,
    });
    const baselineAfter = afterOf(plan, BASELINE_PATH);

    const changed = changedLineIndexes(baselineBefore, baselineAfter);
    expect(changed).toHaveLength(2);
    for (const index of changed) {
      expect(baselineAfter.split('\n')[index]).toMatch(
        /"entryGzipBytes"|"totalJsGzipBytes"/,
      );
    }

    expect(baselineAfter).toContain('    "unitTests" :   10191,');
    expect(baselineAfter).toContain(
      '    "note": "keep   spaces, order and this field",',
    );
    expect(baselineAfter).toContain('    "extra": {"nested": [1, 2, 3]}');
    expect(baselineAfter).toContain(
      `    "totalJsGzipBytes" :  ${CHANGED_REPORT.allJs.gzipBytes},`,
    );
    expect(baselineAfter).toContain(
      `    "entryGzipBytes": ${CHANGED_REPORT.entry.gzipBytes},`,
    );
    expect(baselineAfter.endsWith('}\n')).toBe(true);
    expect(JSON.parse(baselineAfter).unitTests).toBe(
      JSON.parse(baselineBefore).unitTests,
    );
    expect(JSON.parse(baselineAfter).checks).toEqual(
      JSON.parse(baselineBefore).checks,
    );
    assertAccepted(plan, CHANGED_REPORT);
  });

  it('rewrites null baseline byte fields to the measured integers', () => {
    const baselineBefore = customBaseline()
      .replace('"totalJsGzipBytes" :  177795', '"totalJsGzipBytes" : null')
      .replace('"entryGzipBytes": 29360', '"entryGzipBytes": null');
    expect(parseBaseline(baselineBefore, BASELINE_PATH).entryGzipBytes).toBeNull();

    const plan = planBudgetDocsWrites({
      readme: README,
      framework: FRAMEWORK,
      baselineText: baselineBefore,
      report: CHANGED_REPORT,
    });
    const baselineAfter = afterOf(plan, BASELINE_PATH);
    expect(parseBaseline(baselineAfter, BASELINE_PATH).entryGzipBytes).toBe(
      CHANGED_REPORT.entry.gzipBytes,
    );
    expect(parseBaseline(baselineAfter, BASELINE_PATH).totalJsGzipBytes).toBe(
      CHANGED_REPORT.allJs.gzipBytes,
    );
    assertAccepted(plan, CHANGED_REPORT);
  });

  it('preserves CRLF line endings in all three documents', () => {
    const readme = README.replaceAll('\n', '\r\n');
    const framework = FRAMEWORK.replaceAll('\n', '\r\n');
    const baselineText = customBaseline().replaceAll('\n', '\r\n');
    const plan = planBudgetDocsWrites({
      readme,
      framework,
      baselineText,
      report: CHANGED_REPORT,
    });
    for (const file of plan.files) {
      expect(file.changed).toBe(true);
      expect(file.after.replaceAll('\r\n', '')).not.toContain('\n');
    }
    const readmeAfter = afterOf(plan, README_PATH);
    const frameworkAfter = afterOf(plan, FRAMEWORK_PATH);
    expect(
      compareBudgetDocs(
        readBudgetDocs({ readme: readmeAfter, framework: frameworkAfter }),
        CHANGED_REPORT,
      ),
    ).toEqual([]);
  });
});

describe('planBudgetDocsWrites idempotence', () => {
  it('is a byte-for-byte no-op when the report matches the current documents', () => {
    const plan = planBudgetDocsWrites({
      readme: README,
      framework: FRAMEWORK,
      baselineText: BASELINE,
      report: currentReport(),
    });
    expect(plan.changedPaths).toEqual([]);
    expect(plan.files.map((file) => file.changed)).toEqual([false, false, false]);
    expect(afterOf(plan, README_PATH)).toBe(README);
    expect(afterOf(plan, FRAMEWORK_PATH)).toBe(FRAMEWORK);
    expect(afterOf(plan, BASELINE_PATH)).toBe(BASELINE);
  });

  it('produces no diff when planned again from its own output', () => {
    const first = planBudgetDocsWrites({
      readme: README,
      framework: FRAMEWORK,
      baselineText: BASELINE,
      report: CHANGED_REPORT,
    });
    const readme = afterOf(first, README_PATH);
    const framework = afterOf(first, FRAMEWORK_PATH);
    const baselineText = afterOf(first, BASELINE_PATH);

    const second = planBudgetDocsWrites({
      readme,
      framework,
      baselineText,
      report: CHANGED_REPORT,
    });
    expect(second.changedPaths).toEqual([]);
    expect(second.files.map((file) => file.changed)).toEqual([false, false, false]);
    expect(afterOf(second, README_PATH)).toBe(readme);
    expect(afterOf(second, FRAMEWORK_PATH)).toBe(framework);
    expect(afterOf(second, BASELINE_PATH)).toBe(baselineText);

    const third = planBudgetDocsWrites({
      readme: README,
      framework: FRAMEWORK,
      baselineText: BASELINE,
      report: CHANGED_REPORT,
    });
    expect(third).toEqual(first);
  });
});

describe('planBudgetDocsWrites malformed inputs', () => {
  const valid = {
    readme: README,
    framework: FRAMEWORK,
    baselineText: BASELINE,
    report: CHANGED_REPORT,
  };

  it('rejects missing, duplicated or unparseable README budget lines', () => {
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          readme: removeLine(README, 'Entry JS:'),
        }),
      README_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          readme: duplicateLine(README, 'CSS:'),
        }),
      README_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          readme: mutateLine(README, 'All JS chunks:', () => '# All JS chunks: nope'),
        }),
      README_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          readme: README.replace('## 验证', '## 验证值'),
        }),
      README_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          readme: README.replace('## 验证', '## 验证\n\n## 验证'),
        }),
      README_PATH,
    );
    expectWriterError(
      () => planBudgetDocsWrites({ ...valid, readme: 42 as unknown as string }),
      README_PATH,
    );
  });

  it('rejects missing, duplicated or unparseable framework budget lines', () => {
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          framework: removeLine(FRAMEWORK, '入口 JS 约'),
        }),
      FRAMEWORK_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          framework: duplicateLine(FRAMEWORK, '入口 JS 约'),
        }),
      FRAMEWORK_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          framework: FRAMEWORK.replace('## 14.', '## 15.'),
        }),
      FRAMEWORK_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          framework: mutateLine(FRAMEWORK, '入口 JS 约', (line) =>
            line.replace('入口 JS 约', '入口 JS 大约是'),
          ),
        }),
      FRAMEWORK_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          framework: 42 as unknown as string,
        }),
      FRAMEWORK_PATH,
    );
  });

  it('rejects a missing, duplicated or malformed framework current filename', () => {
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          framework: FRAMEWORK.replace(/\s*；当前文件名 `[^`]+`/, ''),
        }),
      FRAMEWORK_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          framework: FRAMEWORK.replace(
            '当前文件名 `',
            '当前文件名 `zhen-sha-view-OTHER.js` 当前文件名 `',
          ),
        }),
      FRAMEWORK_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          framework: FRAMEWORK.replace(
            /当前文件名 `[^`]+`/,
            '当前文件名 `not-a-chunk.js`',
          ),
        }),
      FRAMEWORK_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          framework: FRAMEWORK.replace(
            /当前文件名 `[^`]+`/,
            '当前文件名 `zhen-sha-view-a b.js`',
          ),
        }),
      FRAMEWORK_PATH,
    );
  });

  it('rejects unparseable, incomplete or ambiguous baselines', () => {
    expectWriterError(
      () => planBudgetDocsWrites({ ...valid, baselineText: '{' }),
      BASELINE_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          baselineText: JSON.stringify({ unitTests: 1 }),
        }),
      BASELINE_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          baselineText: BASELINE.replace(
            '"unitTests":',
            '"entryGzipBytes": 1,\n  "unitTests":',
          ),
        }),
      BASELINE_PATH,
    );
    expectWriterError(
      () =>
        planBudgetDocsWrites({
          ...valid,
          baselineText: 42 as unknown as string,
        }),
      BASELINE_PATH,
    );
  });

  it('rejects a report without exactly one zhen-sha view chunk', () => {
    const noChunk: BudgetReport = {
      ...CHANGED_REPORT,
      zhenSha: { chunks: [], gzipBytes: 0 },
    };
    expectWriterError(
      () => planBudgetDocsWrites({ ...valid, report: noChunk }),
      README_PATH,
    );

    const twoChunks: BudgetReport = {
      ...CHANGED_REPORT,
      zhenSha: {
        chunks: [
          ...CHANGED_REPORT.zhenSha.chunks,
          { file: 'zhen-sha-view-SECOND.js', bytes: 1, gzipBytes: 1 },
        ],
        gzipBytes: CHANGED_REPORT.zhenSha.gzipBytes,
      },
    };
    const error = expectWriterError(
      () => planBudgetDocsWrites({ ...valid, report: twoChunks }),
      README_PATH,
    );
    expect(error.message).toContain('zhen-sha-view');

    const wrongFile: BudgetReport = {
      ...CHANGED_REPORT,
      zhenSha: {
        chunks: [{ file: 'other-view-123.js', bytes: 1, gzipBytes: 1 }],
        gzipBytes: 1,
      },
    };
    expectWriterError(
      () => planBudgetDocsWrites({ ...valid, report: wrongFile }),
      README_PATH,
    );
  });

  it('rejects chunk filenames the documents cannot round-trip', () => {
    for (const file of [
      'zhen-sha-view-a b.js',
      'zhen-sha-view-a\tb.js',
      'zhen-sha-view-a\nb.js',
      'zhen-sha-view-a`b.js',
    ]) {
      const report: BudgetReport = {
        ...CHANGED_REPORT,
        zhenSha: {
          chunks: [{ file, bytes: 51_000, gzipBytes: 17_000 }],
          gzipBytes: 17_000,
        },
      };
      const error = expectWriterError(
        () => planBudgetDocsWrites({ ...valid, report }),
        README_PATH,
      );
      expect(error.message).toContain('空白或反引号');
    }
  });

  it('rejects malformed report structures with a path-named writer error', () => {
    const withReport = (report: unknown) =>
      planBudgetDocsWrites({ ...valid, report: report as BudgetReport });

    expectWriterError(() => withReport(null), README_PATH);
    expectWriterError(() => withReport(undefined), README_PATH);
    expectWriterError(() => withReport([]), README_PATH);
    expectWriterError(() => withReport('report'), README_PATH);
    expectWriterError(
      () => withReport({ ...CHANGED_REPORT, entry: null }),
      README_PATH,
    );
    expectWriterError(
      () => withReport({ ...CHANGED_REPORT, allJs: null }),
      README_PATH,
    );
    expectWriterError(
      () => withReport({ ...CHANGED_REPORT, zhenSha: null }),
      README_PATH,
    );
    expectWriterError(
      () =>
        withReport({
          ...CHANGED_REPORT,
          zhenSha: { ...CHANGED_REPORT.zhenSha, chunks: null },
        }),
      README_PATH,
    );
    expectWriterError(
      () =>
        withReport({
          ...CHANGED_REPORT,
          zhenSha: { ...CHANGED_REPORT.zhenSha, chunks: 'zhen-sha-view-a.js' },
        }),
      README_PATH,
    );
    expectWriterError(
      () =>
        withReport({
          ...CHANGED_REPORT,
          zhenSha: { ...CHANGED_REPORT.zhenSha, chunks: [null] },
        }),
      README_PATH,
    );
    expectWriterError(
      () =>
        withReport({
          ...CHANGED_REPORT,
          zhenSha: {
            ...CHANGED_REPORT.zhenSha,
            chunks: [{ file: 123, bytes: 1, gzipBytes: 1 }],
          },
        }),
      README_PATH,
    );
  });

  it('rejects missing or non-number report fields with a path-named writer error', () => {
    const cases: Array<{ label: string; report: unknown }> = [
      {
        label: 'entry.bytes',
        report: {
          ...CHANGED_REPORT,
          entry: { ...CHANGED_REPORT.entry, bytes: undefined },
        },
      },
      {
        label: 'entry.gzipBytes',
        report: {
          ...CHANGED_REPORT,
          entry: { ...CHANGED_REPORT.entry, gzipBytes: '30000' },
        },
      },
      {
        label: 'allJs.gzipBytes',
        report: {
          ...CHANGED_REPORT,
          allJs: { ...CHANGED_REPORT.allJs, gzipBytes: null },
        },
      },
      {
        label: 'cssGzipBytes',
        report: { ...CHANGED_REPORT, cssGzipBytes: undefined },
      },
      {
        label: 'zhenSha.gzipBytes',
        report: {
          ...CHANGED_REPORT,
          zhenSha: { ...CHANGED_REPORT.zhenSha, gzipBytes: -1 },
        },
      },
      {
        label: 'entry.bytes',
        report: {
          ...CHANGED_REPORT,
          entry: { ...CHANGED_REPORT.entry, bytes: 1.5 },
        },
      },
    ];

    for (const { label, report } of cases) {
      const error = expectWriterError(
        () => planBudgetDocsWrites({ ...valid, report: report as BudgetReport }),
        README_PATH,
      );
      expect(error.message).toContain(label);
    }
  });

  it('rejects non-object inputs and invalid report numbers', () => {
    expectWriterError(() => planBudgetDocsWrites(), README_PATH);
    expectWriterError(
      () => planBudgetDocsWrites(null as unknown as Parameters<typeof planBudgetDocsWrites>[0]),
      README_PATH,
    );
    const badReport = {
      ...CHANGED_REPORT,
      entry: { ...CHANGED_REPORT.entry, gzipBytes: -1 },
    };
    expectWriterError(
      () => planBudgetDocsWrites({ ...valid, report: badReport }),
      README_PATH,
    );
    const missingField: BudgetReport = {
      ...CHANGED_REPORT,
      allJs: { files: [], gzipBytes: Number.NaN },
    };
    expectWriterError(
      () => planBudgetDocsWrites({ ...valid, report: missingField }),
      README_PATH,
    );
  });
});
