import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { games } from '../../src/games/registry';
import {
  REPORT_CARD_HEIGHT,
  REPORT_CARD_KNOWN_GAME_IDS,
  REPORT_CARD_MAX_SECONDARY_NUMBERS,
  REPORT_CARD_PLACEHOLDER,
  REPORT_CARD_RESULTS,
  REPORT_CARD_UNKNOWN_GAME_ID,
  REPORT_CARD_WIDTH,
  isReportCardKnownGameId,
  normalizeReportCard,
  reportCardPngFilename,
  validateReportCard,
  type ReportCard,
} from '../../src/share/report-card';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE_PATH = join(ROOT, 'src', 'share', 'report-card.ts');

const VALID: ReportCard = {
  gameId: 'zhen-sha',
  gameTitle: '镇煞',
  result: 'won',
  primaryNumber: 7,
  secondaryNumbers: [42, 0.5, 3],
  timeLabel: '2026-12-03 21:25',
  accent: '#f6c453',
};

/** Every field, in the order the normaliser assesses them. */
const ALL_FIELDS = [
  'gameId',
  'gameTitle',
  'result',
  'primaryNumber',
  'secondaryNumbers',
  'timeLabel',
  'accent',
] as const;

describe('report card contract constants', () => {
  it('fixes the 3:4 export size and the secondary-number budget', () => {
    expect(REPORT_CARD_WIDTH).toBe(1080);
    expect(REPORT_CARD_HEIGHT).toBe(1440);
    expect(REPORT_CARD_MAX_SECONDARY_NUMBERS).toBe(3);
    expect(REPORT_CARD_RESULTS).toEqual(['won', 'lost', 'ended']);
  });

  it('exposes a frozen placeholder card for every field', () => {
    expect(Object.isFrozen(REPORT_CARD_PLACEHOLDER)).toBe(true);
    expect(REPORT_CARD_PLACEHOLDER.gameId).toBe(REPORT_CARD_UNKNOWN_GAME_ID);
    expect(REPORT_CARD_PLACEHOLDER.secondaryNumbers).toEqual([]);
  });

  it('covers exactly the games in the registry so a new game cannot drift', () => {
    const registryIds = games.map((game) => game.meta.id).sort();
    expect([...REPORT_CARD_KNOWN_GAME_IDS].sort()).toEqual(registryIds);
    for (const id of registryIds) {
      expect(isReportCardKnownGameId(id)).toBe(true);
    }
  });
});

describe('report card validation and normalisation', () => {
  it('accepts and returns a fully valid card unchanged', () => {
    expect(validateReportCard(VALID)).toEqual({ ok: true, issues: [] });
    expect(normalizeReportCard(VALID)).toEqual(VALID);
  });

  it('accepts every recognised result, accent shape and game id', () => {
    for (const result of REPORT_CARD_RESULTS) {
      for (const accent of ['#abc', '#a1b2c3', '#a1b2c3d4']) {
        const card = { ...VALID, result, accent };
        expect(validateReportCard(card).ok).toBe(true);
        expect(normalizeReportCard(card)).toEqual(card);
      }
    }
    for (const gameId of REPORT_CARD_KNOWN_GAME_IDS) {
      const card = { ...VALID, gameId };
      expect(validateReportCard(card).ok).toBe(true);
    }
  });

  it('is deterministic: two calls deep-equal without sharing the number array', () => {
    const first = normalizeReportCard(VALID);
    const second = normalizeReportCard(VALID);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first.secondaryNumbers).not.toBe(second.secondaryNumbers);
    expect(first.secondaryNumbers).not.toBe(VALID.secondaryNumbers);
  });

  it('falls back to the unknown game id for an unrecognised game', () => {
    const input = { ...VALID, gameId: 'asteroids' };
    const card = normalizeReportCard(input);

    expect(card.gameId).toBe(REPORT_CARD_PLACEHOLDER.gameId);
    // The other valid fields survive: only the game id was unusable.
    expect(card).toEqual({ ...VALID, gameId: REPORT_CARD_UNKNOWN_GAME_ID });

    const validation = validateReportCard(input);
    expect(validation.ok).toBe(false);
    expect(validation.issues).toEqual([
      { field: 'gameId', reason: expect.any(String) },
    ]);
  });

  it('falls back for a non-string game id, including whitespace', () => {
    for (const gameId of [undefined, null, 42, '', '   ', 'unknown']) {
      const card = normalizeReportCard({ ...VALID, gameId });
      expect(card.gameId).toBe(REPORT_CARD_PLACEHOLDER.gameId);
      expect(validateReportCard({ ...VALID, gameId }).issues).toEqual([
        { field: 'gameId', reason: expect.any(String) },
      ]);
    }
  });

  it('falls back to "ended" for an illegal result', () => {
    for (const result of ['win', 'lose', 'WON', 1, null, undefined]) {
      const card = normalizeReportCard({ ...VALID, result });
      expect(card.result).toBe(REPORT_CARD_PLACEHOLDER.result);
      expect(validateReportCard({ ...VALID, result }).issues).toEqual([
        { field: 'result', reason: expect.any(String) },
      ]);
    }
  });

  it('reports every field and renders the placeholder for a non-object input', () => {
    for (const input of [undefined, null, 'card', 42, [], () => VALID, Symbol('x')]) {
      expect(() => normalizeReportCard(input)).not.toThrow();
      expect(normalizeReportCard(input)).toEqual(REPORT_CARD_PLACEHOLDER);

      const validation = validateReportCard(input);
      expect(validation.ok).toBe(false);
      expect(validation.issues.map((issue) => issue.field)).toEqual([...ALL_FIELDS]);
    }
  });

  it('fills only the missing fields of a partial card', () => {
    const card = normalizeReportCard({ gameId: 'snake', gameTitle: '贪食蛇' });

    expect(card).toEqual({
      ...REPORT_CARD_PLACEHOLDER,
      gameId: 'snake',
      gameTitle: '贪食蛇',
    });
    expect(validateReportCard({ gameId: 'snake', gameTitle: '贪食蛇' }).issues).toEqual([
      { field: 'result', reason: expect.any(String) },
      { field: 'primaryNumber', reason: expect.any(String) },
      { field: 'secondaryNumbers', reason: expect.any(String) },
      { field: 'timeLabel', reason: expect.any(String) },
      { field: 'accent', reason: expect.any(String) },
    ]);
  });

  it('replaces non-finite and negative primary numbers with zero', () => {
    for (const primaryNumber of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, -0.5]) {
      const card = normalizeReportCard({ ...VALID, primaryNumber });
      expect(card.primaryNumber).toBe(REPORT_CARD_PLACEHOLDER.primaryNumber);
      expect(validateReportCard({ ...VALID, primaryNumber }).issues).toEqual([
        { field: 'primaryNumber', reason: expect.any(String) },
      ]);
    }
  });

  it('truncates supporting numbers to the first three', () => {
    const card = normalizeReportCard({ ...VALID, secondaryNumbers: [1, 2, 3, 4, 5] });

    expect(card.secondaryNumbers).toEqual([1, 2, 3]);
    expect(validateReportCard({ ...VALID, secondaryNumbers: [1, 2, 3, 4] }).issues).toEqual(
      [{ field: 'secondaryNumbers', reason: expect.any(String) }],
    );
  });

  it('keeps valid supporting numbers, zeroes invalid ones and rejects non-arrays', () => {
    expect(
      normalizeReportCard({ ...VALID, secondaryNumbers: [1, Number.NaN, -2, 4] })
        .secondaryNumbers,
    ).toEqual([1, 0, 0]);
    expect(
      validateReportCard({ ...VALID, secondaryNumbers: [1, Number.NaN] }).issues,
    ).toEqual([{ field: 'secondaryNumbers', reason: expect.any(String) }]);

    for (const secondaryNumbers of [undefined, null, '42', 42, { 0: 1 }]) {
      const card = normalizeReportCard({ ...VALID, secondaryNumbers });
      expect(card.secondaryNumbers).toEqual([]);
      expect(validateReportCard({ ...VALID, secondaryNumbers }).issues).toEqual([
        { field: 'secondaryNumbers', reason: expect.any(String) },
      ]);
    }
  });

  it('trims valid text and replaces blank title or time label', () => {
    expect(normalizeReportCard({ ...VALID, gameTitle: '  镇煞  ' }).gameTitle).toBe('镇煞');
    expect(normalizeReportCard({ ...VALID, timeLabel: ' 刚刚 ' }).timeLabel).toBe('刚刚');

    const card = normalizeReportCard({ ...VALID, gameTitle: '  ', timeLabel: '' });
    expect(card.gameTitle).toBe(REPORT_CARD_PLACEHOLDER.gameTitle);
    expect(card.timeLabel).toBe(REPORT_CARD_PLACEHOLDER.timeLabel);
    expect(validateReportCard({ ...VALID, gameTitle: '', timeLabel: '' }).issues).toEqual([
      { field: 'gameTitle', reason: expect.any(String) },
      { field: 'timeLabel', reason: expect.any(String) },
    ]);
  });

  it('falls back for a malformed accent and keeps a trim of a valid one', () => {
    for (const accent of ['red', '#ab', '#abcd', '#gggggg', '', 42, null]) {
      const card = normalizeReportCard({ ...VALID, accent });
      expect(card.accent).toBe(REPORT_CARD_PLACEHOLDER.accent);
      expect(validateReportCard({ ...VALID, accent }).issues).toEqual([
        { field: 'accent', reason: expect.any(String) },
      ]);
    }
    expect(normalizeReportCard({ ...VALID, accent: ' #ABC ' }).accent).toBe('#ABC');
  });

  it('ignores extra fields instead of carrying them through', () => {
    expect(normalizeReportCard({ ...VALID, extra: 'ignored' })).toEqual(VALID);
  });
});

describe('report card PNG file names', () => {
  it('includes the game id and the caller timestamp in one stable name', () => {
    expect(reportCardPngFilename(VALID, 1700000000000)).toBe(
      'report-card-zhen-sha-1700000000000.png',
    );
    expect(reportCardPngFilename({ gameId: 'snake' }, 42)).toBe(
      'report-card-snake-42.png',
    );
    expect(reportCardPngFilename({ gameId: 'snake' }, 42)).toBe(
      reportCardPngFilename({ gameId: 'snake' }, 42),
    );
  });

  it('uses the unknown game placeholder instead of an unrecognised id', () => {
    const card = normalizeReportCard({ ...VALID, gameId: 'asteroids' });
    expect(reportCardPngFilename(card, 7)).toBe('report-card-unknown-7.png');
  });

  it('changes with the timestamp rather than reading a clock', () => {
    const first = reportCardPngFilename(VALID, 1);
    const second = reportCardPngFilename(VALID, 2);
    expect(first).not.toBe(second);
    expect(first.endsWith('-1.png')).toBe(true);
    expect(second.endsWith('-2.png')).toBe(true);
  });
});

describe('report card module purity', () => {
  const source = readFileSync(SOURCE_PATH, 'utf8');

  it('has no module dependencies, so it cannot read the platform', () => {
    expect(source).not.toMatch(/^\s*import\b/m);
    expect(source).not.toMatch(/(?:^|[^\w$.])import\s*\(/);
  });

  it('never names the clock or a randomness source', () => {
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
  });

  it('never names the browser globals the contract must stay clear of', () => {
    for (const name of ['document', 'window', 'fetch', 'localStorage']) {
      expect(source).not.toContain(name);
    }
  });
});
