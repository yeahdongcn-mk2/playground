import { describe, expect, it } from 'vitest';
import {
  REPORT_SUMMARY_PLACEHOLDER,
  reportSummaryPlaceholder,
} from '../../share/report-summary';
import type { BreakoutSnapshot, BreakoutStatus } from './engine';
import {
  BREAKOUT_REPORT_ACCENT,
  BREAKOUT_REPORT_TITLE,
  toReportSummary,
} from './report';

const SNAPSHOT: BreakoutSnapshot = {
  width: 480,
  height: 720,
  paddle: { x: 240, y: 670, width: 96, height: 14 },
  ball: { x: 240, y: 300, radius: 8, vx: 120, vy: -240, attached: false },
  bricks: [],
  score: 1250,
  lives: 2,
  level: 3,
  ballSpeed: 400,
  status: 'gameover',
};

function summaryFor(status: BreakoutStatus) {
  return toReportSummary({ ...SNAPSHOT, status }, '2026-12-03 21:25');
}

describe('Breakout report summary adapter', () => {
  it('maps every engine status to its shared result', () => {
    expect(summaryFor('ready')).toMatchObject({ result: 'ended' });
    expect(summaryFor('running')).toMatchObject({ result: 'ended' });
    expect(summaryFor('levelclear')).toMatchObject({ result: 'won' });
    expect(summaryFor('gameover')).toMatchObject({ result: 'lost' });
    expect(summaryFor('levelclear')).toEqual({
      gameId: 'breakout',
      gameTitle: BREAKOUT_REPORT_TITLE,
      result: 'won',
      primaryNumber: 1250,
      secondaryNumbers: [3, 2],
      timeLabel: '2026-12-03 21:25',
      accent: BREAKOUT_REPORT_ACCENT,
    });
  });

  it('falls back to the shared placeholder for an unknown status', () => {
    const summary = toReportSummary(
      { ...SNAPSHOT, status: 'paused' } as unknown as BreakoutSnapshot,
      '2026-12-03 21:25',
    );
    expect(summary).toEqual(REPORT_SUMMARY_PLACEHOLDER);
    expect(summary).toEqual(reportSummaryPlaceholder());
  });

  it('trims the time label and keeps malformed numbers out', () => {
    expect(summaryFor('running').timeLabel).toBe('2026-12-03 21:25');
    expect(
      toReportSummary({ ...SNAPSHOT, score: -1 }, '2026-12-03 21:25'),
    ).toEqual(REPORT_SUMMARY_PLACEHOLDER);
    expect(toReportSummary(SNAPSHOT, '   ')).toEqual(REPORT_SUMMARY_PLACEHOLDER);
  });
});
