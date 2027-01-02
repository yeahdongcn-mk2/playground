import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  hasDenseNumbers,
  isCount,
  isIntegerAtLeast,
  isNonNegativeFinite,
} from '../../src/core/validation';
import { findGame } from '../../src/games/registry';
import {
  formatClockParts,
  formatDateKeyParts,
  isNonNegativeFinite as reportCardIsNonNegativeFinite,
  isReportSummaryGameId,
  padDecimal,
} from '../../src/share/report-card';
import { isDailyGameId } from '../../src/share/daily';
import { bytesToBase64Url } from '../../src/share/base64url';
import { GAME_TITLES } from '../../src/share/game-titles';
import {
  decodeLinkPayload,
  encodeLinkPayload,
} from '../../src/share/link-codec';
import {
  validateReportCardWire,
  type ReportCardWireOptions,
} from '../../src/share/report-card-wire';
import {
  ABSENT_STORED_VALUE,
  decodeStoredEntries,
  decodeStoredEnvelope,
  encodeStoredEnvelope,
  sortNewestFirst,
  uniqueBy,
} from '../../src/share/stored-entries';
import {
  decodeUtf8,
  encodeUtf8,
  utf8ByteLength,
} from '../../src/share/utf8';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

describe('shared validation count and density helpers', () => {
  it('accepts only finite non-negative numbers', () => {
    for (const value of [0, 1, 1.5, Number.MAX_VALUE]) {
      expect(isNonNegativeFinite(value), String(value)).toBe(true);
    }
    for (const value of [
      -0.1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '1',
      null,
      undefined,
      new Number(1),
    ]) {
      expect(isNonNegativeFinite(value), String(value)).toBe(false);
    }
  });

  it('accepts whole safe integers at or above the minimum', () => {
    expect(isCount(0)).toBe(true);
    expect(isCount(Number.MAX_SAFE_INTEGER)).toBe(true);
    expect(isCount(2, 2)).toBe(true);
    expect(isCount(1, 2)).toBe(false);
    for (const value of [
      -1,
      1.5,
      Number.MAX_SAFE_INTEGER + 1,
      Number.POSITIVE_INFINITY,
      '1',
      null,
    ]) {
      expect(isCount(value), String(value)).toBe(false);
    }
  });

  it('accepts whole integers above the safe range for the lenient count predicate', () => {
    expect(isIntegerAtLeast(0)).toBe(true);
    expect(isIntegerAtLeast(Number.MAX_SAFE_INTEGER + 1)).toBe(true);
    expect(isIntegerAtLeast(2, 2)).toBe(true);
    expect(isIntegerAtLeast(1, 2)).toBe(false);
    for (const value of [-1, 1.5, Number.POSITIVE_INFINITY, '1', null]) {
      expect(isIntegerAtLeast(value), String(value)).toBe(false);
    }
  });

  it('keeps the import-free report-card predicate equivalent to the shared one', () => {
    for (const value of [
      0,
      -0.1,
      1,
      1.5,
      Number.MAX_VALUE,
      Number.MAX_SAFE_INTEGER + 1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '1',
      null,
      undefined,
    ]) {
      expect(reportCardIsNonNegativeFinite(value), String(value)).toBe(
        isNonNegativeFinite(value),
      );
    }
  });

  it('rejects holes in supporting-number arrays', () => {
    expect(hasDenseNumbers([])).toBe(true);
    expect(hasDenseNumbers([0, 1, 2])).toBe(true);
    expect(hasDenseNumbers(Array(3))).toBe(false);
    const sparse: number[] = [1];
    sparse.length = 2;
    expect(hasDenseNumbers(sparse)).toBe(false);
  });
});

describe('shared UTF-8 byte helpers', () => {
  it('measures ASCII, CJK and emoji text exactly', () => {
    expect(utf8ByteLength('abc')).toBe(3);
    expect(utf8ByteLength('贪食蛇')).toBe(9);
    expect(utf8ByteLength('🎮')).toBe(4);
    expect(utf8ByteLength('')).toBe(0);
    expect(utf8ByteLength('aé中🎮')).toBe(1 + 2 + 3 + 4);
  });

  it('round-trips through encodeUtf8 and decodeUtf8', () => {
    const text = '挑战链接 · ghost 🎮';
    expect(decodeUtf8(encodeUtf8(text))).toBe(text);
  });

  it('throws on invalid UTF-8 instead of replacing bytes', () => {
    expect(() => decodeUtf8(Uint8Array.from([0xff, 0xfe]))).toThrow();
  });

  it('strips a leading BOM by default and keeps it when asked', () => {
    const bytes = encodeUtf8('\uFEFF{"a":1}');
    expect(decodeUtf8(bytes)).toBe('{"a":1}');
    expect(decodeUtf8(bytes, { preserveBom: true })).toBe('\uFEFF{"a":1}');
  });
});

describe('shared link codec', () => {
  it('encodes stable base64url over UTF-8 JSON', () => {
    const payload = { gameId: 'snake', title: '贪食蛇', nested: [1, 2] };
    const code = encodeLinkPayload(payload, 'cannot encode');
    expect(code).toBe(bytesToBase64Url(encodeUtf8(JSON.stringify(payload))));
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeLinkPayload(code, {
      invalidBase64Url: 'bad base64url',
      invalidUtf8: 'bad utf8',
      invalidJson: 'bad json',
    })).toEqual({ ok: true, value: payload });
  });

  it('rejects unencodable payloads with the caller message', () => {
    expect(() => encodeLinkPayload(undefined, '无法编码测试链接：内容无法序列化')).toThrow(
      new TypeError('无法编码测试链接：内容无法序列化'),
    );
  });

  it('maps each transport failure to its own code and message', () => {
    const messages = {
      invalidBase64Url: '坏 base64url',
      invalidUtf8: '坏 UTF-8',
      invalidJson: '坏 JSON',
    };
    expect(decodeLinkPayload('!', messages)).toEqual({
      ok: false,
      code: 'invalid-base64url',
      message: '坏 base64url',
    });
    expect(
      decodeLinkPayload(bytesToBase64Url(Uint8Array.from([0xff])), messages),
    ).toEqual({ ok: false, code: 'invalid-utf8', message: '坏 UTF-8' });
    expect(
      decodeLinkPayload(
        bytesToBase64Url(encodeUtf8('not json')),
        messages,
      ),
    ).toEqual({ ok: false, code: 'invalid-json', message: '坏 JSON' });
  });

  it('parameterizes BOM preservation for link-specific compatibility', () => {
    const messages = {
      invalidBase64Url: 'bad base64url',
      invalidUtf8: 'bad utf8',
      invalidJson: 'bad json',
    };
    const code = bytesToBase64Url(encodeUtf8('\uFEFF{"version":1}'));
    expect(decodeLinkPayload(code, messages)).toEqual({
      ok: true,
      value: { version: 1 },
    });
    expect(decodeLinkPayload(code, messages, true)).toEqual({
      ok: false,
      code: 'invalid-json',
      message: 'bad json',
    });
  });
});

describe('shared report-card wire validation', () => {
  type ChallengeCode = 'invalid-field' | 'game-mismatch';
  type ReportCode = 'invalid-field' | 'unknown-game';

  const challengeOptions: ReportCardWireOptions<ChallengeCode> = {
    maxTextLength: 64,
    messagePrefix: '战报卡 ',
    invalidFieldCode: 'invalid-field',
    missingGameId: {
      code: 'invalid-field',
      message: '战报卡 gameId 缺失或不是已知游戏',
    },
    unknownGame: () => ({
      code: 'invalid-field',
      message: '战报卡 gameId 缺失或不是已知游戏',
    }),
    expectedGameId: 'snake',
    gameMismatch: {
      code: 'game-mismatch',
      message: '战报卡游戏与挑战链接游戏不一致',
    },
  };

  const reportOptions: ReportCardWireOptions<ReportCode> = {
    maxTextLength: 120,
    messagePrefix: '',
    invalidFieldCode: 'invalid-field',
    fieldOrder: 'result-first',
    missingGameId: { code: 'invalid-field', message: 'gameId 缺失或不是字符串' },
    unknownGame: (rawGameId) => ({
      code: 'unknown-game',
      message: `战报链接包含未知游戏：${rawGameId}`,
    }),
  };

  function validCard(): Record<string, unknown> {
    return {
      gameId: 'snake',
      gameTitle: '贪食蛇',
      result: 'won',
      primaryNumber: 12,
      secondaryNumbers: [3, 4],
      timeLabel: '01:02',
      accent: '#abc',
    };
  }

  function challengeError(
    value: Record<string, unknown>,
  ): { readonly code: string; readonly message: string } {
    const result = validateReportCardWire(value, challengeOptions);
    expect(result.ok).toBe(false);
    return result.ok
      ? { code: '', message: '' }
      : { code: result.code, message: result.message };
  }

  function reportError(
    value: Record<string, unknown>,
  ): { readonly code: string; readonly message: string } {
    const result = validateReportCardWire(value, reportOptions);
    expect(result.ok).toBe(false);
    return result.ok
      ? { code: '', message: '' }
      : { code: result.code, message: result.message };
  }

  it('rebuilds a valid card with only the seven fixed fields', () => {
    const result = validateReportCardWire(
      { ...validCard(), extra: 'dropped' },
      challengeOptions,
    );
    expect(result).toEqual({
      ok: true,
      card: {
        gameId: 'snake',
        gameTitle: '贪食蛇',
        result: 'won',
        primaryNumber: 12,
        secondaryNumbers: [3, 4],
        timeLabel: '01:02',
        accent: '#abc',
      },
    });
    if (result.ok) {
      expect(Object.keys(result.card)).toEqual([
        'gameId',
        'gameTitle',
        'result',
        'primaryNumber',
        'secondaryNumbers',
        'timeLabel',
        'accent',
      ]);
      expect(result.card).not.toHaveProperty('extra');
    }
  });

  it('keeps the challenge link messages and codes', () => {
    expect(challengeError({ ...validCard(), gameId: 7 })).toEqual({
      code: 'invalid-field',
      message: '战报卡 gameId 缺失或不是已知游戏',
    });
    expect(challengeError({ ...validCard(), gameId: 'nope' })).toEqual({
      code: 'invalid-field',
      message: '战报卡 gameId 缺失或不是已知游戏',
    });
    expect(challengeError({ ...validCard(), gameId: 'tetris' })).toEqual({
      code: 'game-mismatch',
      message: '战报卡游戏与挑战链接游戏不一致',
    });
    expect(challengeError({ ...validCard(), gameTitle: ' ' })).toEqual({
      code: 'invalid-field',
      message: '战报卡 gameTitle 必须是 1-64 个字符的字符串',
    });
    expect(challengeError({ ...validCard(), result: 'draw' })).toEqual({
      code: 'invalid-field',
      message: '战报卡 result 必须是 won、lost 或 ended',
    });
    expect(challengeError({ ...validCard(), primaryNumber: -1 })).toEqual({
      code: 'invalid-field',
      message: '战报卡 primaryNumber 必须是非负有限数字',
    });
    expect(challengeError({ ...validCard(), secondaryNumbers: 'x' })).toEqual({
      code: 'invalid-field',
      message: '战报卡 secondaryNumbers 必须是数组',
    });
    expect(
      challengeError({ ...validCard(), secondaryNumbers: [1, 2, 3, 4] }),
    ).toEqual({
      code: 'invalid-field',
      message: '战报卡 secondaryNumbers 不能超过 3 项',
    });
    expect(
      challengeError({ ...validCard(), secondaryNumbers: [1, '2'] }),
    ).toEqual({
      code: 'invalid-field',
      message: '战报卡 secondaryNumbers 只能包含非负有限数字',
    });
    expect(challengeError({ ...validCard(), timeLabel: '' })).toEqual({
      code: 'invalid-field',
      message: '战报卡 timeLabel 必须是 1-64 个字符的字符串',
    });
    expect(challengeError({ ...validCard(), accent: '#zzz' })).toEqual({
      code: 'invalid-field',
      message: '战报卡 accent 必须是 3、6 或 8 位十六进制颜色',
    });
  });

  it('keeps the report link messages and codes without a game match check', () => {
    expect(reportError({ ...validCard(), gameId: 7 })).toEqual({
      code: 'invalid-field',
      message: 'gameId 缺失或不是字符串',
    });
    expect(reportError({ ...validCard(), gameId: 'nope' })).toEqual({
      code: 'unknown-game',
      message: '战报链接包含未知游戏：nope',
    });
    expect(reportError({ ...validCard(), gameTitle: 'x'.repeat(121) })).toEqual({
      code: 'invalid-field',
      message: 'gameTitle 必须是 1-120 个字符的字符串',
    });
    const otherGame = validateReportCardWire(
      { ...validCard(), gameId: 'tetris', gameTitle: '俄罗斯方块' },
      reportOptions,
    );
    expect(otherGame.ok).toBe(true);
  });

  it('reports the fixed field order when several fields are invalid', () => {
    expect(
      challengeError({ ...validCard(), gameTitle: '', result: 'draw' }),
    ).toEqual({
      code: 'invalid-field',
      message: '战报卡 gameTitle 必须是 1-64 个字符的字符串',
    });
    expect(
      challengeError({ ...validCard(), result: 'draw', primaryNumber: -1 }),
    ).toEqual({
      code: 'invalid-field',
      message: '战报卡 result 必须是 won、lost 或 ended',
    });
    expect(
      reportError({ ...validCard(), gameTitle: '', result: 'draw' }),
    ).toEqual({
      code: 'invalid-field',
      message: 'result 必须是 won、lost 或 ended',
    });
    expect(
      reportError({ ...validCard(), result: 'draw', gameTitle: '   ' }),
    ).toEqual({
      code: 'invalid-field',
      message: 'result 必须是 won、lost 或 ended',
    });
  });
});

describe('shared stored-entry helpers', () => {
  it('decodes only the expected versioned envelope', () => {
    expect(ABSENT_STORED_VALUE).toBe('\u0000absent');
    expect(decodeStoredEnvelope('not json', 1)).toBeNull();
    expect(decodeStoredEnvelope('[]', 1)).toBeNull();
    expect(decodeStoredEnvelope('{"version":2,"entries":[]}', 1)).toBeNull();
    expect(decodeStoredEnvelope('{"version":1,"entries":{}}', 1)).toBeNull();
    expect(decodeStoredEnvelope('{"version":1,"entries":[1]}', 1)).toEqual([1]);
  });

  it('encodes the canonical versioned envelope', () => {
    expect(encodeStoredEnvelope(1, [{ at: 2 }, { at: 1 }])).toBe(
      '{"version":1,"entries":[{"at":2},{"at":1}]}',
    );
    expect(
      decodeStoredEnvelope(
        encodeStoredEnvelope(1, [{ at: 2 }, { at: 1 }]),
        1,
      ),
    ).toEqual([{ at: 2 }, { at: 1 }]);
  });

  it('sorts newest first with stable equal keys for numbers and strings', () => {
    const numbered = [
      { id: 'a', at: 1 },
      { id: 'b', at: 3 },
      { id: 'c', at: 1 },
      { id: 'd', at: 2 },
    ];
    expect(
      sortNewestFirst(numbered, (entry) => entry.at).map((entry) => entry.id),
    ).toEqual(['b', 'd', 'a', 'c']);
    expect(numbered.map((entry) => entry.id)).toEqual(['a', 'b', 'c', 'd']);

    const dated = [
      { id: 'a', date: '2026-01-02' },
      { id: 'b', date: '2026-01-04' },
      { id: 'c', date: '2026-01-03' },
    ];
    expect(
      sortNewestFirst(dated, (entry) => entry.date).map((entry) => entry.id),
    ).toEqual(['b', 'c', 'a']);
  });

  it('keeps the first entry for each key and preserves input order', () => {
    const entries = [
      { key: 'a', value: 1 },
      { key: 'b', value: 2 },
      { key: 'a', value: 3 },
    ];
    expect(uniqueBy(entries, (entry) => entry.key)).toEqual([
      { key: 'a', value: 1 },
      { key: 'b', value: 2 },
    ]);
  });

  it('decodes entries through the shared validator with both reject modes', () => {
    const decodeNumber = (raw: unknown): number | null =>
      typeof raw === 'number' && raw > 0 ? raw : null;
    const raw = encodeStoredEnvelope(1, [2, 1]);
    expect(decodeStoredEntries(raw, 1, decodeNumber)).toEqual([2, 1]);
    expect(decodeStoredEntries('not json', 1, decodeNumber)).toBeNull();
    expect(decodeStoredEntries(raw, 2, decodeNumber)).toBeNull();

    const withInvalid = encodeStoredEnvelope(1, [2, 'bad', 1]);
    expect(decodeStoredEntries(withInvalid, 1, decodeNumber)).toBeNull();
    expect(
      decodeStoredEntries(withInvalid, 1, decodeNumber, { skipInvalid: true }),
    ).toEqual([2, 1]);
  });
});

describe('shared date padding helpers', () => {
  it('pads decimal components without truncation', () => {
    expect(padDecimal(3, 2)).toBe('03');
    expect(padDecimal(0, 4)).toBe('0000');
    expect(padDecimal(12345, 4)).toBe('12345');
  });

  it('formats date and clock parts with the shared separators', () => {
    expect(formatDateKeyParts(2026, 1, 2)).toBe('2026-01-02');
    expect(formatDateKeyParts(999, 12, 31)).toBe('0999-12-31');
    expect(formatClockParts(3, 4)).toBe('03:04');
    expect(formatClockParts(23, 59)).toBe('23:59');
  });
});

describe('shared game id guards', () => {
  it('matches the summary game ids for the daily rotation guard', () => {
    const valid = ['snake', 'tetris', '2048', 'breakout', 'minesweeper', 'zhen-sha'];
    for (const value of valid) {
      expect(isReportSummaryGameId(value), value).toBe(true);
      expect(isDailyGameId(value), value).toBe(true);
    }
    for (const value of [
      'blank',
      'unknown',
      '',
      'SNEK',
      0,
      null,
      undefined,
      {},
      ['snake'],
    ]) {
      expect(isReportSummaryGameId(value), String(value)).toBe(false);
      expect(isDailyGameId(value), String(value)).toBe(false);
    }
  });

  it('keeps the report summary dispatcher and report page on the shared guard', () => {
    for (const path of [
      'src/games/report-summary.ts',
      'src/app/report-page.ts',
    ] as const) {
      const source = read(path);
      expect(
        source,
        `${path} should import isReportSummaryGameId from share/report-summary`,
      ).toMatch(
        /import\s*\{[^}]*\bisReportSummaryGameId\b[^}]*\}\s*from\s*'\.\.\/share\/report-summary';/,
      );
      expect(
        source,
        `${path} should not define a local isReportSummaryGameId`,
      ).not.toMatch(/\b(?:function|const|let|var)\s+isReportSummaryGameId\b/);
      expect(
        source,
        `${path} should call the shared isReportSummaryGameId`,
      ).toMatch(/\bisReportSummaryGameId\s*\(/);
    }
  });
});

describe('shared game title table', () => {
  it('matches the game registry metadata for all six games', () => {
    expect(Object.keys(GAME_TITLES).sort()).toEqual([
      '2048',
      'breakout',
      'minesweeper',
      'snake',
      'tetris',
      'zhen-sha',
    ]);
    for (const [gameId, title] of Object.entries(GAME_TITLES)) {
      expect(findGame(gameId)?.meta.title, gameId).toBe(title);
    }
    expect(Object.isFrozen(GAME_TITLES)).toBe(true);
  });
});

describe('shared helper reuse in the page and storage layers', () => {
  it('keeps pages on the shared title table and element helper', () => {
    const expectations: Array<
      [string, string[], string[]]
    > = [
      [
        'src/app/achievements-page.ts',
        ['GAME_TITLES', 'pageElement'],
        ['GAME_GROUP_TITLES'],
      ],
      ['src/app/daily-page.ts', ['GAME_TITLES'], ['GAME_TITLE_FALLBACK']],
      [
        'src/app/records-page.ts',
        ['GAME_TITLES', 'isCount'],
        ['BEST_SCORE_GAME_TITLES'],
      ],
      ['src/app/report-page.ts', ['elementFromMarkup', 'pageElement'], []],
    ];
    for (const [path, imports, forbidden] of expectations) {
      const source = read(path);
      for (const name of imports) {
        expect(source, `${path} should use ${name}`).toContain(name);
      }
      for (const name of forbidden) {
        expect(source, `${path} should not define ${name}`).not.toContain(name);
      }
      expect(source, `${path} should not define its own markup parser`).not.toMatch(
        /\bfunction\s+elementFromMarkup\b/,
      );
    }
    const achievementsPage = read('src/app/achievements-page.ts');
    expect(achievementsPage).not.toContain("'贪食蛇'");
    const dailyPage = read('src/app/daily-page.ts');
    expect(dailyPage).not.toContain('GAME_TITLE_FALLBACK');
    const recordsPage = read('src/app/records-page.ts');
    expect(recordsPage).not.toContain('BEST_SCORE_GAME_TITLES');
    expect(recordsPage).not.toContain("'贪食蛇'");
  });

  it('keeps the save paths on the shared UTF-8 and validation helpers', () => {
    const saveFile = read('src/share/save-file.ts');
    const runSave = read('src/share/run-save.ts');
    expect(saveFile).toContain("from './utf8'");
    expect(saveFile).toContain("from '../core/validation'");
    expect(runSave).toContain("from './utf8'");
    expect(runSave).toContain("from './stored-entries'");
    expect(runSave).toContain("from '../core/validation'");
    for (const [path, source] of [
      ['src/share/save-file.ts', saveFile],
      ['src/share/run-save.ts', runSave],
    ] as const) {
      expect(source, path).not.toMatch(/\bfunction\s+utf8ByteLength\b/);
      expect(source, path).not.toContain('new TextEncoder()');
    }
    expect(runSave).not.toMatch(/\bfunction\s+isPlainObject\b/);
    expect(runSave).toContain('isPlainObject(state)');
  });

  it('keeps all three share links on the shared link codec and card-wire rules', () => {
    for (const path of [
      'src/share/challenge-link.ts',
      'src/share/report-link.ts',
      'src/share/ghost-link.ts',
    ]) {
      const source = read(path);
      expect(source, `${path} should use the shared codec`).toContain(
        "from './link-codec'",
      );
      expect(source, path).not.toContain('new TextEncoder()');
      expect(source, path).not.toContain('new TextDecoder(');
      expect(source, `${path} should call the shared encoder directly`).toContain(
        'encodeLinkPayload(',
      );
      expect(source, `${path} should not keep a local JSON wrapper`).not.toMatch(
        /\bfunction\s+encodeJson\b/,
      );
    }
    for (const path of [
      'src/share/challenge-link.ts',
      'src/share/report-link.ts',
    ]) {
      expect(read(path), `${path} should use the shared card wire rules`).toContain(
        "from './report-card-wire'",
      );
    }
  });

  it('keeps storage modules on the shared entry decoder and guards', () => {
    for (const path of [
      'src/share/daily-record.ts',
      'src/share/report-history.ts',
      'src/share/ghost-ledger.ts',
    ]) {
      const source = read(path);
      expect(source, `${path} should use the shared entry decoder`).toContain(
        'decodeStoredEntries(',
      );
      expect(source, path).not.toContain('decodeStoredEnvelope(');
    }
    const dailyRecord = read('src/share/daily-record.ts');
    expect(dailyRecord).toContain('isReportSummaryGameId(');
    expect(dailyRecord).toContain('isReportCardKnownGameId(');
    expect(dailyRecord).not.toContain('DAILY_GAME_IDS');
    expect(dailyRecord).not.toContain('REPORT_CARD_GAME_IDS');
  });

  it('keeps daily and report-time on the shared date padding helpers', () => {
    const daily = read('src/share/daily.ts');
    const reportTime = read('src/share/report-time.ts');
    for (const [path, source, helpers] of [
      ['src/share/daily.ts', daily, ['formatDateKeyParts']],
      [
        'src/share/report-time.ts',
        reportTime,
        ['formatDateKeyParts', 'formatClockParts'],
      ],
    ] as const) {
      for (const helper of helpers) {
        expect(
          source,
          `${path} should import ${helper} from report-card`,
        ).toMatch(
          new RegExp(
            `import\\s*\\{[^}]*\\b${helper}\\b[^}]*\\}\\s*from\\s*'\\./report-card';`,
          ),
        );
        expect(source, `${path} should use ${helper}`).toContain(helper);
      }
      expect(source, `${path} should not pad date parts locally`).not.toContain(
        '.padStart(',
      );
    }
  });

  it('keeps download-blob on the shared ambient document lookup', () => {
    const source = read('src/share/download-blob.ts');
    expect(source).toContain("from '../core/dom'");
    expect(source).toContain('resolveAmbientDocument(');
    expect(source).not.toContain('globalThis.document');
    expect(source).not.toMatch(/\bfunction\s+resolveDocument\b/);
  });

  it('keeps achievements and ghost contract on the shared validation helpers', () => {
    for (const path of [
      'src/share/achievements.ts',
      'src/share/ghost-contract.ts',
      'src/share/report-summary.ts',
      'src/share/save-file.ts',
      'src/share/run-save.ts',
    ]) {
      expect(read(path), path).toContain("from '../core/validation'");
    }
  });
});
