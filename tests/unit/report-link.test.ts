import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ReportCard } from '../../src/share/report-card';
import {
  REPORT_LINK_MAX_CODE_LENGTH,
  REPORT_LINK_MAX_TEXT_LENGTH,
  REPORT_LINK_VERSION,
  decodeReportLink,
  encodeReportLink,
} from '../../src/share/report-link';
import {
  REPORT_SUMMARY_GAME_IDS,
  reportSummaryPlaceholder,
} from '../../src/share/report-summary';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPORT_LINK_SOURCE = join(ROOT, 'src', 'share', 'report-link.ts');

const TIME_LABEL = '2026-12-03 21:25';

/** One complete card per reportable game; each is a plausible adapter output. */
const FIXTURES: readonly ReportCard[] = [
  {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'won',
    primaryNumber: 120,
    secondaryNumbers: [4, 132],
    timeLabel: TIME_LABEL,
    accent: '#a3e635',
  },
  {
    gameId: 'tetris',
    gameTitle: '俄罗斯方块',
    result: 'lost',
    primaryNumber: 2400,
    secondaryNumbers: [12, 2],
    timeLabel: TIME_LABEL,
    accent: '#c084fc',
  },
  {
    gameId: '2048',
    gameTitle: '2048',
    result: 'won',
    primaryNumber: 12345,
    secondaryNumbers: [2048, 5],
    timeLabel: TIME_LABEL,
    accent: '#fbbf24',
  },
  {
    gameId: 'breakout',
    gameTitle: '打砖块',
    result: 'lost',
    primaryNumber: 1250,
    secondaryNumbers: [3, 2],
    timeLabel: TIME_LABEL,
    accent: '#22d3ee',
  },
  {
    gameId: 'minesweeper',
    gameTitle: '扫雷',
    result: 'won',
    primaryNumber: 42.5,
    secondaryNumbers: [10, 81, 0],
    timeLabel: TIME_LABEL,
    accent: '#f472b6',
  },
  {
    gameId: 'zhen-sha',
    gameTitle: '镇煞',
    result: 'ended',
    primaryNumber: 7,
    secondaryNumbers: [42, 0.5, 3],
    timeLabel: TIME_LABEL,
    accent: '#f6c453',
  },
];

const FIXTURE = FIXTURES[0];
if (FIXTURE === undefined) {
  throw new Error('report-link tests need at least one fixture');
}

/** The wire payload the encoder is expected to produce for one card. */
function payloadFor(card: ReportCard): Record<string, unknown> {
  return {
    version: REPORT_LINK_VERSION,
    gameId: card.gameId,
    gameTitle: card.gameTitle,
    result: card.result,
    primaryNumber: card.primaryNumber,
    secondaryNumbers: [...card.secondaryNumbers],
    timeLabel: card.timeLabel,
    accent: card.accent,
  };
}

/** Encode arbitrary JSON as the unpadded base64url a hostile caller could send. */
function codeFor(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function payloadFrom(code: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(code, 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
}

describe('report link encoding', () => {
  it('covers one fixture for every reportable game', () => {
    // Compare as sets so adding a fixture in a different order from the
    // registry does not fail the coverage assertion.
    expect(FIXTURES.map((card) => card.gameId).sort()).toEqual(
      [...REPORT_SUMMARY_GAME_IDS].sort(),
    );
  });

  it('round-trips every game fixture to a deep-equal card', () => {
    for (const card of FIXTURES) {
      expect(decodeReportLink(encodeReportLink(card))).toEqual({ ok: true, card });
    }
  });

  it('round-trips Chinese titles and time labels through UTF-8', () => {
    const card: ReportCard = {
      ...FIXTURE,
      gameTitle: '镇煞·飞白 🔥',
      timeLabel: '2026-12-03 21:25（第三局）',
    };

    const code = encodeReportLink(card);
    expect(Buffer.from(code, 'base64url').toString('utf8')).toContain(
      '镇煞·飞白 🔥',
    );
    expect(decodeReportLink(code)).toEqual({ ok: true, card });
  });

  it('accepts the accent widths declared by the report-card contract', () => {
    // The contract allows #rgb, #rrggbb and #rrggbbaa. Every fixture uses a
    // six-digit colour, so only these assertions fail if the decoder narrows
    // HEX_COLOR to six digits and silently rejects valid short/long links.
    for (const accent of ['#abc', '#aabbccdd']) {
      const card: ReportCard = { ...FIXTURE, accent };
      expect(decodeReportLink(encodeReportLink(card))).toEqual({ ok: true, card });
    }
  });

  it('accepts a title exactly at the text length ceiling', () => {
    // REPORT_LINK_MAX_TEXT_LENGTH is inclusive: the out-of-range test covers
    // the rejected +1 case, so this one pins the accepted boundary itself.
    const card: ReportCard = {
      ...FIXTURE,
      gameTitle: 'x'.repeat(REPORT_LINK_MAX_TEXT_LENGTH),
    };
    expect(decodeReportLink(encodeReportLink(card))).toEqual({ ok: true, card });
  });

  it('produces the same code for the same input twice', () => {
    const first = encodeReportLink(FIXTURE);
    const second = encodeReportLink({
      ...FIXTURE,
      secondaryNumbers: [...FIXTURE.secondaryNumbers],
    });

    expect(second).toBe(first);
    expect(first).toBe(encodeReportLink(FIXTURE));
  });

  it('carries only the version and the seven summary fields', () => {
    const code = encodeReportLink(FIXTURE);
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);

    const payload = payloadFrom(code);
    expect(Object.keys(payload).sort()).toEqual([
      'accent',
      'gameId',
      'gameTitle',
      'primaryNumber',
      'result',
      'secondaryNumbers',
      'timeLabel',
      'version',
    ]);
    expect(payload.version).toBe(REPORT_LINK_VERSION);
  });

  it('refuses to encode a card outside the contract', () => {
    const cases: ReportCard[] = [
      { ...FIXTURE, gameId: 'asteroids' as ReportCard['gameId'] },
      { ...FIXTURE, result: 'win' as ReportCard['result'] },
      { ...FIXTURE, primaryNumber: -1 },
      { ...FIXTURE, secondaryNumbers: [1, 2, 3, 4] },
      { ...FIXTURE, gameTitle: '   ' },
      { ...FIXTURE, gameTitle: 'x'.repeat(REPORT_LINK_MAX_TEXT_LENGTH + 1) },
      { ...FIXTURE, accent: 'red' },
      // The report-summary fallback carries gameId 'unknown'; it is a recovery
      // value, not a finished game, so it must never become a share link.
      reportSummaryPlaceholder(),
    ];

    for (const card of cases) {
      expect(() => encodeReportLink(card)).toThrow(TypeError);
    }
  });
});

describe('report link decoding errors', () => {
  it('never throws for malformed input and returns a discriminated error', () => {
    const valid = encodeReportLink(FIXTURE);
    const truncated = valid.slice(0, Math.max(1, Math.floor(valid.length / 2)));
    const inputs: readonly string[] = [
      '',
      'A',
      'abc$',
      'abc=',
      'abc+',
      'abc/',
      truncated,
      Buffer.from('not json', 'utf8').toString('base64url'),
      codeFor([1, 2, 3]),
      codeFor('just a string'),
      'A'.repeat(REPORT_LINK_MAX_CODE_LENGTH + 1),
      Buffer.from([0xff, 0xfe]).toString('base64url'),
    ];

    for (const input of inputs) {
      let result: unknown;
      expect(() => {
        result = decodeReportLink(input);
      }).not.toThrow();
      expect(result).toMatchObject({ ok: false });
    }
  });

  it('names the specific failure for each malformed input', () => {
    expect(decodeReportLink('')).toMatchObject({ ok: false, code: 'empty' });
    expect(decodeReportLink('A')).toMatchObject({
      ok: false,
      code: 'invalid-base64url',
    });
    expect(decodeReportLink('abc$')).toMatchObject({
      ok: false,
      code: 'invalid-base64url',
    });
    expect(decodeReportLink('A'.repeat(REPORT_LINK_MAX_CODE_LENGTH + 1))).toMatchObject({
      ok: false,
      code: 'too-long',
    });
    expect(
      decodeReportLink(Buffer.from('not json', 'utf8').toString('base64url')),
    ).toMatchObject({ ok: false, code: 'invalid-json' });
    expect(
      decodeReportLink(Buffer.from([0xff, 0xfe]).toString('base64url')),
    ).toMatchObject({ ok: false, code: 'invalid-utf8' });
    expect(decodeReportLink(codeFor([1, 2, 3]))).toMatchObject({
      ok: false,
      code: 'invalid-payload',
    });
    expect(
      decodeReportLink(undefined as unknown as string),
    ).toMatchObject({ ok: false, code: 'not-a-string' });
  });

  it('rejects non-canonical base64url with non-zero unused pad bits', () => {
    // "AB" carries the same data byte as the canonical two-character "AA", but
    // sets the low four unused bits of the final character; "AAB" does the
    // same for a three-character final quantum. Without the canonical unused-bit check
    // both would decode successfully and only fail later on their payload.
    expect(decodeReportLink('AB')).toMatchObject({
      ok: false,
      code: 'invalid-base64url',
    });
    expect(decodeReportLink('AAB')).toMatchObject({
      ok: false,
      code: 'invalid-base64url',
    });

    // The canonical spellings pass the base64url stage and fail on the text.
    expect(decodeReportLink('AA')).toMatchObject({ ok: false, code: 'invalid-json' });
    expect(decodeReportLink('AAA')).toMatchObject({ ok: false, code: 'invalid-json' });
  });

  it('rejects truncated and tampered codes without throwing', () => {
    const valid = encodeReportLink(FIXTURE);
    for (const code of [
      valid.slice(0, -1),
      valid.slice(0, -5),
      valid.slice(0, Math.floor(valid.length / 2)),
    ]) {
      let result: unknown;
      expect(() => {
        result = decodeReportLink(code);
      }).not.toThrow();
      expect(result).toMatchObject({ ok: false });
    }
  });

  it('rejects unknown versions and unknown games', () => {
    const payload = payloadFor(FIXTURE);

    expect(decodeReportLink(codeFor({ ...payload, version: 2 }))).toMatchObject({
      ok: false,
      code: 'unsupported-version',
    });
    expect(decodeReportLink(codeFor({ ...payload, version: '1' }))).toMatchObject({
      ok: false,
      code: 'unsupported-version',
    });
    expect(
      decodeReportLink(codeFor({ ...payload, gameId: 'asteroids' })),
    ).toMatchObject({ ok: false, code: 'unknown-game' });
    expect(decodeReportLink(codeFor({ ...payload, gameId: 'unknown' }))).toMatchObject({
      ok: false,
      code: 'unknown-game',
    });
  });

  it('reports the historical field order when several fields are invalid', () => {
    const payload = payloadFor(FIXTURE);
    expect(
      decodeReportLink(
        codeFor({ ...payload, gameTitle: '', result: 'win' }),
      ),
    ).toEqual({
      ok: false,
      code: 'invalid-field',
      message: 'result 必须是 won、lost 或 ended',
    });
    expect(
      decodeReportLink(
        codeFor({ ...payload, result: 'win', primaryNumber: -1 }),
      ),
    ).toEqual({
      ok: false,
      code: 'invalid-field',
      message: 'result 必须是 won、lost 或 ended',
    });
    expect(
      decodeReportLink(
        codeFor({ ...payload, secondaryNumbers: 'none', gameTitle: '  ' }),
      ),
    ).toEqual({
      ok: false,
      code: 'invalid-field',
      message: 'secondaryNumbers 必须是数组',
    });
  });

  it('encodes a multi-field invalid card with the same historical messages', () => {
    expect(() =>
      encodeReportLink({
        ...FIXTURE,
        gameTitle: '',
        result: 'win' as ReportCard['result'],
      }),
    ).toThrow('无法编码战报链接：result 必须是 won、lost 或 ended');
    expect(() =>
      encodeReportLink({
        ...FIXTURE,
        result: 'win' as ReportCard['result'],
        accent: 'red',
      }),
    ).toThrow('无法编码战报链接：result 必须是 won、lost 或 ended');
  });

  it('rejects out-of-range fields', () => {
    const payload = payloadFor(FIXTURE);
    const invalidPayloads: readonly Record<string, unknown>[] = [
      { ...payload, result: 'win' },
      { ...payload, primaryNumber: -1 },
      { ...payload, primaryNumber: Number.POSITIVE_INFINITY },
      { ...payload, secondaryNumbers: 'none' },
      { ...payload, secondaryNumbers: [1, 2, 3, 4] },
      { ...payload, secondaryNumbers: [1, -2] },
      { ...payload, gameTitle: '' },
      { ...payload, gameTitle: 'x'.repeat(REPORT_LINK_MAX_TEXT_LENGTH + 1) },
      { ...payload, timeLabel: '   ' },
      { ...payload, accent: '#ab' },
    ];

    for (const invalid of invalidPayloads) {
      let result: unknown;
      expect(() => {
        result = decodeReportLink(codeFor(invalid));
      }).not.toThrow();
      expect(result).toMatchObject({ ok: false, code: 'invalid-field' });
    }
  });
});

describe('report link module purity', () => {
  const source = readFileSync(REPORT_LINK_SOURCE, 'utf8');

  it('imports only the shared validation, contract, failure, link codec and card-wire helpers', () => {
    const imports = [...source.matchAll(/^\s*import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/gm)].map(
      (match) => match[1],
    );
    expect(imports).toEqual([
      '../core/validation',
      './report-card',
      './failure',
      './link-codec',
      './report-card-wire',
    ]);
  });

  it('uses the shared link codec instead of local transport helpers', () => {
    expect(source).toContain('decodeLinkPayload(');
    expect(source).toContain('encodeLinkPayload(');
    expect(source).toContain('validateReportCardWire(');
    expect(source).not.toMatch(
      /\bfunction\s+(?:bytesToBase64Url|base64UrlToBytes|base64UrlValue|isRecord|isNonNegativeFiniteNumber|isLinkText)\b/,
    );
    for (const local of [
      'BASE64URL_ALPHABET',
      'BASE64_URL_TWO_CHAR_PAD_MASK',
      'BASE64_URL_THREE_CHAR_PAD_MASK',
    ]) {
      expect(source).not.toContain(local);
    }
  });

  it('does not use platform base64 helpers or a private text codec', () => {
    expect(source).not.toMatch(/new\s+TextEncoder\b/);
    expect(source).not.toMatch(/new\s+TextDecoder\b/);
    expect(source).not.toMatch(/\bbtoa\s*\(/);
    expect(source).not.toMatch(/\batob\s*\(/);
  });

  it('never reads browser globals, storage, the clock or the network', () => {
    for (const name of ['document', 'window', 'localStorage', 'fetch', 'XMLHttpRequest']) {
      expect(source).not.toContain(name);
    }
    expect(source).not.toMatch(/\bDate\s*\.\s*now\b/);
    expect(source).not.toMatch(/\bMath\s*\.\s*random\b/);
  });
});
