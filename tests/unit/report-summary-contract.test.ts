import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { games } from '../../src/games/registry';
import {
  REPORT_CARD_KNOWN_GAME_IDS,
  REPORT_CARD_PLACEHOLDER,
} from '../../src/share/report-card';
import {
  REPORT_SUMMARY_GAME_IDS,
  REPORT_SUMMARY_PLACEHOLDER,
  reportSummaryPlaceholder,
  type ReportSummary,
  type ReportSummaryAdapter,
} from '../../src/share/report-summary';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'share', 'report-summary.ts');

/** The six real games, in registry order, without the blank example. */
const EXPECTED_GAME_IDS = [
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const;

describe('report summary game ids', () => {
  it('lists exactly the six reportable games in registry order', () => {
    expect([...REPORT_SUMMARY_GAME_IDS]).toEqual([...EXPECTED_GAME_IDS]);
    expect(REPORT_SUMMARY_GAME_IDS).toHaveLength(6);
  });

  it('matches the registry once the blank example is removed', () => {
    const registryIds = games
      .map((game) => game.meta.id)
      .filter((id) => id !== 'blank');

    expect([...REPORT_SUMMARY_GAME_IDS]).toEqual(registryIds);
    expect(REPORT_SUMMARY_GAME_IDS).not.toContain('blank');
  });

  it('only names games the shared report card already knows', () => {
    for (const gameId of REPORT_SUMMARY_GAME_IDS) {
      expect(REPORT_CARD_KNOWN_GAME_IDS).toContain(gameId);
    }
  });
});

describe('report summary placeholder', () => {
  it('copies the shared placeholder field by field', () => {
    expect(REPORT_SUMMARY_PLACEHOLDER).toEqual(REPORT_CARD_PLACEHOLDER);
    expect(REPORT_SUMMARY_PLACEHOLDER).toEqual({
      gameId: 'unknown',
      gameTitle: '未知游戏',
      result: 'ended',
      primaryNumber: 0,
      secondaryNumbers: [],
      timeLabel: '时间未知',
      accent: '#857f87',
    });
  });

  it('is a read-only copy rather than the shared object itself', () => {
    expect(REPORT_SUMMARY_PLACEHOLDER).not.toBe(REPORT_CARD_PLACEHOLDER);
    expect(REPORT_SUMMARY_PLACEHOLDER.secondaryNumbers).not.toBe(
      REPORT_CARD_PLACEHOLDER.secondaryNumbers,
    );
    expect(Object.isFrozen(REPORT_SUMMARY_PLACEHOLDER)).toBe(true);
    expect(Object.isFrozen(REPORT_SUMMARY_PLACEHOLDER.secondaryNumbers)).toBe(
      true,
    );
  });

  it('returns a deep-equal fallback whose number array is never shared', () => {
    const first = reportSummaryPlaceholder();
    const second = reportSummaryPlaceholder();

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
    expect(first.secondaryNumbers).not.toBe(
      REPORT_SUMMARY_PLACEHOLDER.secondaryNumbers,
    );
    expect(first).toEqual(REPORT_SUMMARY_PLACEHOLDER);
  });

  it('keeps each call independent of a mutation to an earlier copy', () => {
    const first = reportSummaryPlaceholder();
    (first.secondaryNumbers as number[]).push(99);

    expect(reportSummaryPlaceholder().secondaryNumbers).toEqual([]);
    expect(reportSummaryPlaceholder()).toEqual(REPORT_SUMMARY_PLACEHOLDER);
  });
});

describe('report summary adapter contract', () => {
  it('passes the caller time label through as a pure function', () => {
    const adapter: ReportSummaryAdapter<{ readonly score: number }> = (
      finalState,
      timeLabel,
    ) => ({
      ...reportSummaryPlaceholder(),
      gameId: 'snake',
      gameTitle: '贪食蛇',
      result: 'ended',
      primaryNumber: finalState.score,
      timeLabel,
    });

    const summary: ReportSummary = adapter({ score: 5 }, '刚刚');

    expect(summary.primaryNumber).toBe(5);
    expect(summary.timeLabel).toBe('刚刚');
    expect(summary).toEqual(adapter({ score: 5 }, '刚刚'));
    expect(summary.secondaryNumbers).not.toBe(
      adapter({ score: 5 }, '刚刚').secondaryNumbers,
    );
  });
});

describe('report summary module purity', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');

  it('imports only the shared report-card contract and validation helpers', () => {
    const specifiers = [
      ...new Set(
        [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
          (match) => match[1],
        ),
      ),
    ];

    expect(specifiers.sort()).toEqual(['../core/validation', './report-card']);
    expect(source).toContain(
      "export { isCount, isRecord } from '../core/validation';",
    );
    expect(source).toContain(
      "export { isNonNegativeFinite as isElapsedMs } from '../core/validation';",
    );
    expect(source).not.toMatch(
      /\bfunction\s+(?:isRecord|isCount|isNonNegativeFinite|isElapsedMs)\b/,
    );
    expect(source).not.toMatch(/\bimport\s*\(/);
  });

  it('never names the clock or a randomness source', () => {
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
  });

  it('never names the browser globals or storage the contract avoids', () => {
    for (const name of ['document', 'window', 'localStorage']) {
      expect(source).not.toContain(name);
    }
  });

  it('uses no explicit any in the shared contract', () => {
    expect(source).not.toMatch(/\bany\b/);
  });
});
