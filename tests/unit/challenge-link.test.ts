import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateConfig } from '../../src/games/minesweeper/engine';
import type { ReportCard } from '../../src/share/report-card';
import {
  CHALLENGE_BOARD_MAX_COLS,
  CHALLENGE_BOARD_MAX_ROWS,
  CHALLENGE_BOARD_MIN_COLS,
  CHALLENGE_BOARD_MIN_ROWS,
  CHALLENGE_DIFFICULTIES,
  CHALLENGE_GAME_IDS,
  CHALLENGE_LINK_MAX_CODE_LENGTH,
  CHALLENGE_LINK_MAX_TEXT_LENGTH,
  CHALLENGE_LINK_VERSION,
  CHALLENGE_MAX_SEED,
  challengeHref,
  decodeChallengeLink,
  encodeChallengeLink,
  isChallengeGameId,
  type ChallengeLinkPayload,
  type ChallengeStartConfig,
} from '../../src/share/challenge-link';
import { REPORT_SUMMARY_GAME_IDS } from '../../src/share/report-summary';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHALLENGE_LINK_SOURCE = join(
  ROOT,
  'src',
  'share',
  'challenge-link.ts',
);

const TIME_LABEL = '2026-12-03 21:25';

/** One complete, plausible challenge per challenge-enabled game. */
const SNAKE_FIXTURE: ChallengeLinkPayload = {
  gameId: 'snake',
  seed: 0x1234abcd,
  config: { difficulty: 'normal' },
  card: {
    gameId: 'snake',
    gameTitle: '贪食蛇',
    result: 'won',
    primaryNumber: 120,
    secondaryNumbers: [4, 132],
    timeLabel: TIME_LABEL,
    accent: '#a3e635',
  },
};

const FIXTURES: readonly ChallengeLinkPayload[] = [
  SNAKE_FIXTURE,
  {
    gameId: 'tetris',
    seed: 0x0badf00d,
    config: { difficulty: 'hard' },
    card: {
      gameId: 'tetris',
      gameTitle: '俄罗斯方块',
      result: 'lost',
      primaryNumber: 2400,
      secondaryNumbers: [12, 2],
      timeLabel: TIME_LABEL,
      accent: '#c084fc',
    },
  },
  {
    gameId: '2048',
    seed: 0x0000c0de,
    config: { difficulty: 'easy' },
    card: {
      gameId: '2048',
      gameTitle: '2048',
      result: 'won',
      primaryNumber: 12345,
      secondaryNumbers: [2048, 5],
      timeLabel: TIME_LABEL,
      accent: '#fbbf24',
    },
  },
  {
    gameId: 'breakout',
    seed: 0xdeadbeef,
    config: { difficulty: 'normal' },
    card: {
      gameId: 'breakout',
      gameTitle: '打砖块',
      result: 'lost',
      primaryNumber: 1250,
      secondaryNumbers: [3, 2],
      timeLabel: TIME_LABEL,
      accent: '#22d3ee',
    },
  },
  {
    gameId: 'minesweeper',
    seed: 0x5eed5eed,
    config: {
      board: { rows: 9, cols: 9, mines: 10, firstClickSafe: true },
    },
    card: {
      gameId: 'minesweeper',
      gameTitle: '扫雷',
      result: 'won',
      primaryNumber: 42.5,
      secondaryNumbers: [10, 81, 0],
      timeLabel: TIME_LABEL,
      accent: '#f472b6',
    },
  },
  {
    gameId: 'zhen-sha',
    seed: 0x7f7f7f7f,
    config: { difficulty: 'hard' },
    card: {
      gameId: 'zhen-sha',
      gameTitle: '镇煞',
      result: 'ended',
      primaryNumber: 7,
      secondaryNumbers: [42, 0.5, 3],
      timeLabel: TIME_LABEL,
      accent: '#f6c453',
    },
  },
];

const FIXTURE = SNAKE_FIXTURE;

/** The minesweeper fixture, used by every custom-board case. */
function minesweeperFixture(): ChallengeLinkPayload {
  const fixture = FIXTURES.find(
    (challenge) => challenge.gameId === 'minesweeper',
  );
  if (fixture === undefined) {
    throw new Error('challenge-link tests need a minesweeper fixture');
  }
  return fixture;
}

/** The wire payload the encoder is expected to produce for one challenge. */
function wireFor(challenge: ChallengeLinkPayload): Record<string, unknown> {
  const config =
    'board' in challenge.config
      ? { board: { ...challenge.config.board } }
      : { difficulty: challenge.config.difficulty };

  return {
    version: CHALLENGE_LINK_VERSION,
    gameId: challenge.gameId,
    seed: challenge.seed,
    config,
    card: {
      gameId: challenge.card.gameId,
      gameTitle: challenge.card.gameTitle,
      result: challenge.card.result,
      primaryNumber: challenge.card.primaryNumber,
      secondaryNumbers: [...challenge.card.secondaryNumbers],
      timeLabel: challenge.card.timeLabel,
      accent: challenge.card.accent,
    },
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

function withConfig(config: ChallengeStartConfig): ChallengeLinkPayload {
  return { ...FIXTURE, config };
}

describe('challenge link encoding', () => {
  it('covers every challenge-enabled game exactly once', () => {
    expect(FIXTURES.map((challenge) => challenge.gameId).sort()).toEqual(
      [...CHALLENGE_GAME_IDS].sort(),
    );
  });

  it('matches the shared reportable game list', () => {
    // The six challenge games are the six games that produce a report card.
    // Pinning the two lists here catches a registry addition on either side.
    expect([...CHALLENGE_GAME_IDS]).toEqual([...REPORT_SUMMARY_GAME_IDS]);
  });

  it('accepts every declared difficulty tier', () => {
    for (const difficulty of CHALLENGE_DIFFICULTIES) {
      const challenge: ChallengeLinkPayload = {
        ...FIXTURE,
        config: { difficulty },
      };
      expect(decodeChallengeLink(encodeChallengeLink(challenge))).toEqual({
        ok: true,
        ...challenge,
      });
    }
  });

  it('round-trips every game fixture to a deep-equal challenge', () => {
    for (const challenge of FIXTURES) {
      expect(decodeChallengeLink(encodeChallengeLink(challenge))).toEqual({
        ok: true,
        ...challenge,
      });
    }
  });

  it('round-trips Chinese titles and time labels through UTF-8', () => {
    const challenge: ChallengeLinkPayload = {
      ...FIXTURE,
      card: {
        ...FIXTURE.card,
        gameTitle: '镇煞·飞白 🔥',
        timeLabel: '2026-12-03 21:25（第三局）',
      },
    };

    const code = encodeChallengeLink(challenge);
    expect(Buffer.from(code, 'base64url').toString('utf8')).toContain(
      '镇煞·飞白 🔥',
    );
    expect(decodeChallengeLink(code)).toEqual({ ok: true, ...challenge });
  });

  it('accepts every accent width declared by the report-card contract', () => {
    for (const accent of ['#abc', '#aabbccdd']) {
      const challenge: ChallengeLinkPayload = {
        ...FIXTURE,
        card: { ...FIXTURE.card, accent },
      };
      expect(decodeChallengeLink(encodeChallengeLink(challenge))).toEqual({
        ok: true,
        ...challenge,
      });
    }
  });

  it('accepts a title and time label exactly at the text ceiling', () => {
    const longest = 'x'.repeat(CHALLENGE_LINK_MAX_TEXT_LENGTH);
    const challenge: ChallengeLinkPayload = {
      ...FIXTURE,
      card: { ...FIXTURE.card, gameTitle: longest, timeLabel: longest },
    };

    expect(decodeChallengeLink(encodeChallengeLink(challenge))).toEqual({
      ok: true,
      ...challenge,
    });
  });

  it('produces the same code for the same challenge twice', () => {
    const first = encodeChallengeLink(FIXTURE);
    const second = encodeChallengeLink({
      ...FIXTURE,
      card: {
        ...FIXTURE.card,
        secondaryNumbers: [...FIXTURE.card.secondaryNumbers],
      },
    });

    expect(second).toBe(first);
    expect(first).toBe(encodeChallengeLink(FIXTURE));
  });

  it('re-encodes every decoded payload without drift', () => {
    for (const challenge of FIXTURES) {
      const first = encodeChallengeLink(challenge);
      const decoded = decodeChallengeLink(first);
      if (!decoded.ok) {
        throw new Error(`fixture ${challenge.gameId} did not decode`);
      }

      expect(encodeChallengeLink(decoded)).toBe(first);
    }
  });

  it('writes the payload in the documented fixed field order', () => {
    const payload = payloadFrom(encodeChallengeLink(FIXTURE));
    expect(Object.keys(payload)).toEqual([
      'version',
      'gameId',
      'seed',
      'config',
      'card',
    ]);
    expect(Object.keys(payload.config as object)).toEqual(['difficulty']);
    expect(Object.keys(payload.card as object)).toEqual([
      'gameId',
      'gameTitle',
      'result',
      'primaryNumber',
      'secondaryNumbers',
      'timeLabel',
      'accent',
    ]);
  });

  it('writes a minesweeper custom board in the fixed field order', () => {
    const config = payloadFrom(
      encodeChallengeLink(minesweeperFixture()),
    ).config as Record<string, unknown>;
    expect(Object.keys(config)).toEqual(['board']);
    expect(Object.keys(config.board as object)).toEqual([
      'rows',
      'cols',
      'mines',
      'firstClickSafe',
    ]);
  });

  it('emits only canonical unpadded base64url', () => {
    for (const challenge of FIXTURES) {
      const code = encodeChallengeLink(challenge);
      expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(code).not.toContain('=');
      expect(code.length % 4).not.toBe(1);
    }
  });

  it('keeps all six sample codes inside the 1024-character ceiling', () => {
    for (const challenge of FIXTURES) {
      expect(encodeChallengeLink(challenge).length).toBeLessThanOrEqual(
        CHALLENGE_LINK_MAX_CODE_LENGTH,
      );
    }
  });

  it('builds the canonical challenge href', () => {
    const code = encodeChallengeLink(FIXTURE);
    expect(challengeHref('snake', code)).toBe(
      `#/games/snake?challenge=${code}`,
    );
  });

  it('accepts both seed boundaries', () => {
    for (const seed of [0, CHALLENGE_MAX_SEED]) {
      const challenge: ChallengeLinkPayload = { ...FIXTURE, seed };
      expect(decodeChallengeLink(encodeChallengeLink(challenge))).toEqual({
        ok: true,
        ...challenge,
      });
    }
  });

  it('accepts board dimensions at both bounds', () => {
    const boards = [
      {
        rows: CHALLENGE_BOARD_MIN_ROWS,
        cols: CHALLENGE_BOARD_MIN_COLS,
        mines: 16,
        firstClickSafe: true,
      },
      {
        rows: CHALLENGE_BOARD_MAX_ROWS,
        cols: CHALLENGE_BOARD_MAX_COLS,
        mines: 800,
        firstClickSafe: true,
      },
      {
        rows: CHALLENGE_BOARD_MAX_ROWS,
        cols: CHALLENGE_BOARD_MIN_COLS,
        mines: 100,
        firstClickSafe: false,
      },
    ];
    for (const board of boards) {
      const challenge: ChallengeLinkPayload = {
        ...minesweeperFixture(),
        config: { board },
      };
      expect(decodeChallengeLink(encodeChallengeLink(challenge))).toEqual({
        ok: true,
        ...challenge,
      });
    }
  });

  it('mirrors the minesweeper engine board rules', () => {
    const boards = [
      { rows: 5, cols: 5, mines: 16, firstClickSafe: true },
      { rows: 5, cols: 5, mines: 17, firstClickSafe: true },
      { rows: 9, cols: 9, mines: 10, firstClickSafe: false },
      { rows: 4, cols: 9, mines: 10, firstClickSafe: true },
      { rows: 9, cols: 31, mines: 10, firstClickSafe: true },
      { rows: 9, cols: 9, mines: 0, firstClickSafe: true },
      { rows: 9, cols: 9, mines: 81, firstClickSafe: true },
    ];
    const base = minesweeperFixture();

    for (const board of boards) {
      let engineAccepts: boolean;
      try {
        validateConfig(board);
        engineAccepts = true;
      } catch {
        engineAccepts = false;
      }

      let linkAccepts: boolean;
      try {
        encodeChallengeLink({ ...base, config: { board } });
        linkAccepts = true;
      } catch {
        linkAccepts = false;
      }

      expect(linkAccepts, `board ${JSON.stringify(board)}`).toBe(
        engineAccepts,
      );
    }
  });

  it('accepts a minesweeper preset difficulty instead of a board', () => {
    const challenge: ChallengeLinkPayload = {
      ...minesweeperFixture(),
      config: { difficulty: 'hard' },
    };
    expect(decodeChallengeLink(encodeChallengeLink(challenge))).toEqual({
      ok: true,
      ...challenge,
    });
  });

  it('recognises exactly the six challenge games', () => {
    for (const gameId of CHALLENGE_GAME_IDS) {
      expect(isChallengeGameId(gameId)).toBe(true);
    }
    for (const gameId of ['blank', 'unknown', 'asteroids', '', 42, null]) {
      expect(isChallengeGameId(gameId)).toBe(false);
    }
  });

  it('does not mutate the input challenge', () => {
    const before = JSON.parse(JSON.stringify(FIXTURE)) as ChallengeLinkPayload;
    encodeChallengeLink(FIXTURE);
    expect(FIXTURE).toEqual(before);
  });

  it('refuses to encode a challenge outside the contract', () => {
    const invalid: readonly ChallengeLinkPayload[] = [
      { ...FIXTURE, gameId: 'asteroids' as ChallengeLinkPayload['gameId'] },
      { ...FIXTURE, gameId: 'blank' as ChallengeLinkPayload['gameId'] },
      { ...FIXTURE, gameId: 'unknown' as ChallengeLinkPayload['gameId'] },
      { ...FIXTURE, gameId: 42 as unknown as ChallengeLinkPayload['gameId'] },
      { ...FIXTURE, seed: -1 },
      { ...FIXTURE, seed: CHALLENGE_MAX_SEED + 1 },
      { ...FIXTURE, seed: 1.5 },
      { ...FIXTURE, seed: '1' as unknown as number },
      { ...FIXTURE, config: {} as ChallengeLinkPayload['config'] },
      {
        ...FIXTURE,
        config: {
          difficulty: 'normal',
          board: { rows: 9, cols: 9, mines: 10, firstClickSafe: true },
        } as ChallengeLinkPayload['config'],
      },
      {
        ...FIXTURE,
        config: {
          difficulty: 'insane',
        } as unknown as ChallengeLinkPayload['config'],
      },
      withConfig({
        board: { rows: 9, cols: 9, mines: 10, firstClickSafe: true },
      }),
      { ...FIXTURE, card: { ...FIXTURE.card, gameId: 'tetris' } },
      { ...FIXTURE, card: { ...FIXTURE.card, gameTitle: '   ' } },
      {
        ...FIXTURE,
        card: {
          ...FIXTURE.card,
          gameTitle: 'x'.repeat(CHALLENGE_LINK_MAX_TEXT_LENGTH + 1),
        },
      },
      { ...FIXTURE, card: { ...FIXTURE.card, timeLabel: '   ' } },
      { ...FIXTURE, card: { ...FIXTURE.card, result: 'win' as ReportCard['result'] } },
      { ...FIXTURE, card: { ...FIXTURE.card, primaryNumber: -1 } },
      { ...FIXTURE, card: { ...FIXTURE.card, secondaryNumbers: [1, 2, 3, 4] } },
      { ...FIXTURE, card: { ...FIXTURE.card, secondaryNumbers: [1, -2] } },
      { ...FIXTURE, card: { ...FIXTURE.card, accent: 'red' } },
      null as unknown as ChallengeLinkPayload,
    ];

    for (const challenge of invalid) {
      expect(() => encodeChallengeLink(challenge)).toThrow(TypeError);
    }
  });
});

describe('challenge link difficulty tiers for the four difficulty games', () => {
  const GAME_IDS = ['snake', 'tetris', '2048', 'breakout'] as const;
  const TIERS = ['easy', 'normal', 'hard'] as const;

  function fixtureWithTier(
    gameId: (typeof GAME_IDS)[number],
    difficulty: (typeof TIERS)[number],
  ): ChallengeLinkPayload {
    const fixture = FIXTURES.find(
      (challenge) => challenge.gameId === gameId,
    );
    if (fixture === undefined) {
      throw new Error(`challenge-link tests need a ${gameId} fixture`);
    }
    return { ...fixture, config: { difficulty } };
  }

  it('round-trips every tier unchanged for snake, tetris, 2048 and breakout', () => {
    for (const gameId of GAME_IDS) {
      for (const difficulty of TIERS) {
        const challenge = fixtureWithTier(gameId, difficulty);
        const decoded = decodeChallengeLink(encodeChallengeLink(challenge));
        expect(decoded.ok).toBe(true);
        if (!decoded.ok) {
          throw new Error(decoded.message);
        }
        expect(decoded.config).toEqual({ difficulty });
        expect(decoded).toEqual({ ok: true, ...challenge });
      }
    }
  });

  it('keeps version 1 and the fixed wire fields for every tier', () => {
    for (const gameId of GAME_IDS) {
      for (const difficulty of TIERS) {
        const challenge = fixtureWithTier(gameId, difficulty);
        const payload = payloadFrom(encodeChallengeLink(challenge));
        expect(CHALLENGE_LINK_VERSION).toBe(1);
        expect(payload).toEqual(wireFor(challenge));
        expect(Object.keys(payload)).toEqual([
          'version',
          'gameId',
          'seed',
          'config',
          'card',
        ]);
        expect(Object.keys(payload.config as object)).toEqual(['difficulty']);
        expect(payload.config).toEqual({ difficulty });
      }
    }
  });

  it('keeps normal legacy v1 links byte-identical and rejects unknown tiers', () => {
    for (const gameId of GAME_IDS) {
      const challenge = fixtureWithTier(gameId, 'normal');
      const legacy = codeFor(wireFor(challenge));
      expect(decodeChallengeLink(legacy)).toEqual({ ok: true, ...challenge });
      expect(encodeChallengeLink(challenge)).toBe(legacy);

      const payload = wireFor(challenge);
      for (const difficulty of [
        'insane',
        'EASY',
        'easy ',
        '',
        null,
        42,
        true,
      ]) {
        expect(
          decodeChallengeLink(
            codeFor({ ...payload, config: { difficulty } }),
          ),
        ).toMatchObject({ ok: false, code: 'invalid-field' });
      }
      expect(
        decodeChallengeLink(codeFor({ ...payload, config: {} })),
      ).toMatchObject({ ok: false, code: 'invalid-field' });
    }
  });
});

describe('challenge link decoding errors', () => {
  it('never throws for malformed input and returns a discriminated error', () => {
    const valid = encodeChallengeLink(FIXTURE);
    const truncated = valid.slice(0, Math.max(1, Math.floor(valid.length / 2)));
    const inputs: readonly string[] = [
      '',
      'A',
      'abc$',
      'abc=',
      'abc+',
      'abc/',
      ' AA',
      truncated,
      Buffer.from('not json', 'utf8').toString('base64url'),
      codeFor([1, 2, 3]),
      codeFor('just a string'),
      codeFor(null),
      codeFor(42),
      Buffer.from([0xff, 0xfe]).toString('base64url'),
      'A'.repeat(CHALLENGE_LINK_MAX_CODE_LENGTH + 1),
    ];

    for (const input of inputs) {
      let result: unknown;
      expect(() => {
        result = decodeChallengeLink(input);
      }).not.toThrow();
      expect(result).toMatchObject({ ok: false });
    }

    expect(() => {
      decodeChallengeLink(undefined as unknown as string);
    }).not.toThrow();
    expect(decodeChallengeLink(undefined as unknown as string)).toMatchObject({
      ok: false,
      code: 'not-a-string',
    });
  });

  it('names empty and overlong codes', () => {
    expect(decodeChallengeLink('')).toMatchObject({ ok: false, code: 'empty' });
    expect(
      decodeChallengeLink('A'.repeat(CHALLENGE_LINK_MAX_CODE_LENGTH + 1)),
    ).toMatchObject({ ok: false, code: 'too-long' });
  });

  it('only applies the length gate, not a stricter one, at the ceiling', () => {
    // 1024 "A" characters decode to NUL bytes, which are valid UTF-8 but not
    // JSON. The parser must therefore reach the JSON stage instead of
    // reporting "too-long".
    expect(
      decodeChallengeLink('A'.repeat(CHALLENGE_LINK_MAX_CODE_LENGTH)),
    ).toMatchObject({ ok: false, code: 'invalid-json' });
  });

  it('names invalid base64url spellings', () => {
    for (const code of ['A', 'abc$', 'abc=', 'abc+', 'abc/', ' AA']) {
      expect(decodeChallengeLink(code)).toMatchObject({
        ok: false,
        code: 'invalid-base64url',
      });
    }
  });

  it('rejects non-canonical base64url with non-zero unused pad bits', () => {
    // "AB" carries the same data byte as the canonical "AA", but sets the low
    // four unused bits of the final character; "AAB" does the same for a
    // three-character final quantum.
    expect(decodeChallengeLink('AB')).toMatchObject({
      ok: false,
      code: 'invalid-base64url',
    });
    expect(decodeChallengeLink('AAB')).toMatchObject({
      ok: false,
      code: 'invalid-base64url',
    });

    // The canonical spellings pass the base64url stage and fail on the text.
    expect(decodeChallengeLink('AA')).toMatchObject({
      ok: false,
      code: 'invalid-json',
    });
    expect(decodeChallengeLink('AAA')).toMatchObject({
      ok: false,
      code: 'invalid-json',
    });
  });

  it('names invalid UTF-8 and invalid JSON', () => {
    expect(
      decodeChallengeLink(Buffer.from([0xff, 0xfe]).toString('base64url')),
    ).toMatchObject({ ok: false, code: 'invalid-utf8' });
    expect(
      decodeChallengeLink(Buffer.from('not json', 'utf8').toString('base64url')),
    ).toMatchObject({ ok: false, code: 'invalid-json' });
  });

  it('names payloads that are not JSON objects', () => {
    for (const payload of [[1, 2, 3], 'just a string', null, 42]) {
      expect(decodeChallengeLink(codeFor(payload))).toMatchObject({
        ok: false,
        code: 'invalid-payload',
      });
    }
  });

  it('names unsupported versions', () => {
    const payload = wireFor(FIXTURE);
    for (const version of [2, 0, '1', null, undefined]) {
      expect(
        decodeChallengeLink(codeFor({ ...payload, version })),
      ).toMatchObject({ ok: false, code: 'unsupported-version' });
    }
  });

  it('names unknown and unsupported games', () => {
    const payload = wireFor(FIXTURE);
    expect(
      decodeChallengeLink(codeFor({ ...payload, gameId: 'asteroids' })),
    ).toMatchObject({ ok: false, code: 'unknown-game' });
    for (const gameId of ['blank', 'unknown']) {
      expect(decodeChallengeLink(codeFor({ ...payload, gameId }))).toMatchObject(
        { ok: false, code: 'unsupported-game' },
      );
    }
    expect(decodeChallengeLink(codeFor({ ...payload, gameId: '' }))).toMatchObject(
      { ok: false, code: 'unknown-game' },
    );
    expect(decodeChallengeLink(codeFor({ ...payload, gameId: 42 }))).toMatchObject(
      { ok: false, code: 'invalid-field' },
    );
  });

  it('rejects an out-of-range seed', () => {
    const payload = wireFor(FIXTURE);
    for (const seed of [-1, CHALLENGE_MAX_SEED + 1, 1.5, '1', null]) {
      expect(decodeChallengeLink(codeFor({ ...payload, seed }))).toMatchObject({
        ok: false,
        code: 'invalid-field',
      });
    }
  });

  it('rejects malformed start configurations', () => {
    const payload = wireFor(FIXTURE);
    const cases = [
      { config: undefined },
      { config: {} },
      { config: { difficulty: 'normal', board: { rows: 9, cols: 9, mines: 10, firstClickSafe: true } } },
      { config: { difficulty: 'insane' } },
      { config: { board: { rows: 9, cols: 9, mines: 10, firstClickSafe: true } } },
    ];
    for (const extra of cases) {
      expect(decodeChallengeLink(codeFor({ ...payload, ...extra }))).toMatchObject(
        { ok: false, code: 'invalid-field' },
      );
    }
  });

  it('rejects out-of-range custom boards', () => {
    const payload = wireFor(minesweeperFixture());
    const boards = [
      { rows: CHALLENGE_BOARD_MIN_ROWS - 1, cols: 9, mines: 10, firstClickSafe: true },
      { rows: CHALLENGE_BOARD_MAX_ROWS + 1, cols: 9, mines: 10, firstClickSafe: true },
      { rows: 9, cols: CHALLENGE_BOARD_MIN_COLS - 1, mines: 10, firstClickSafe: true },
      { rows: 9, cols: CHALLENGE_BOARD_MAX_COLS + 1, mines: 10, firstClickSafe: true },
      { rows: 9.5, cols: 9, mines: 10, firstClickSafe: true },
      { rows: 9, cols: 9, mines: 0, firstClickSafe: true },
      { rows: 9, cols: 9, mines: 81, firstClickSafe: true },
      { rows: 9, cols: 9, mines: 10, firstClickSafe: 'yes' },
      { rows: 5, cols: 5, mines: 17, firstClickSafe: true },
      null,
    ];
    for (const board of boards) {
      expect(
        decodeChallengeLink(codeFor({ ...payload, config: { board } })),
      ).toMatchObject({ ok: false, code: 'invalid-field' });
    }
  });

  it('rejects out-of-range report-card fields', () => {
    const payload = wireFor(FIXTURE);
    const cards = [
      undefined,
      null,
      { ...FIXTURE.card, gameId: 'asteroids' },
      { ...FIXTURE.card, gameTitle: '' },
      { ...FIXTURE.card, gameTitle: 'x'.repeat(CHALLENGE_LINK_MAX_TEXT_LENGTH + 1) },
      { ...FIXTURE.card, result: 'win' },
      { ...FIXTURE.card, primaryNumber: -1 },
      { ...FIXTURE.card, primaryNumber: '1' },
      { ...FIXTURE.card, secondaryNumbers: 'none' },
      { ...FIXTURE.card, secondaryNumbers: [1, 2, 3, 4] },
      { ...FIXTURE.card, secondaryNumbers: [1, -2] },
      { ...FIXTURE.card, timeLabel: '   ' },
      { ...FIXTURE.card, accent: '#ab' },
    ];
    for (const card of cards) {
      expect(decodeChallengeLink(codeFor({ ...payload, card }))).toMatchObject({
        ok: false,
        code: 'invalid-field',
      });
    }
  });

  it('rejects a card whose game differs from the challenge', () => {
    const payload = wireFor(FIXTURE);
    expect(
      decodeChallengeLink(
        codeFor({
          ...payload,
          card: { ...FIXTURE.card, gameId: 'tetris' },
        }),
      ),
    ).toMatchObject({ ok: false, code: 'game-mismatch' });
  });

  it('rejects truncated codes without throwing', () => {
    const valid = encodeChallengeLink(FIXTURE);
    for (const code of [
      valid.slice(0, -1),
      valid.slice(0, -5),
      valid.slice(0, Math.floor(valid.length / 2)),
    ]) {
      let result: unknown;
      expect(() => {
        result = decodeChallengeLink(code);
      }).not.toThrow();
      expect(result).toMatchObject({ ok: false });
    }
  });

  it('rejects a byte-order mark instead of stripping it', () => {
    // Stripping the mark would give the same payload a second byte spelling.
    const bytes = Buffer.from(JSON.stringify(wireFor(FIXTURE)), 'utf8');
    const withBom = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      bytes,
    ]).toString('base64url');

    expect(decodeChallengeLink(withBom)).toMatchObject({
      ok: false,
      code: 'invalid-json',
    });
  });

  it('ignores unknown wire fields when re-encoding', () => {
    const canonical = encodeChallengeLink(FIXTURE);
    const decoded = decodeChallengeLink(
      codeFor({ ...wireFor(FIXTURE), extra: 'ignored' }),
    );
    if (!decoded.ok) {
      throw new Error('payload with an extra field should decode');
    }
    expect(encodeChallengeLink(decoded)).toBe(canonical);
  });
});

describe('challenge link source purity', () => {
  const source = readFileSync(CHALLENGE_LINK_SOURCE, 'utf8');

  it('contains none of the forbidden platform APIs', () => {
    // Scan the whole file, not only unindented lines: a top-level read can
    // continue on an indented line and must still be caught.
    const forbidden = [
      /\bdocument\b/,
      /\bwindow\b/,
      /\bfetch\b/,
      /\bDate\b/,
      /\bperformance\b/,
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bindexedDB\b/,
      /\bnavigator\b/,
      /\bXMLHttpRequest\b/,
      /\bMath\.random\b/,
      /\batob\b/,
      /\bbtoa\b/,
    ];
    for (const pattern of forbidden) {
      expect(source).not.toMatch(pattern);
    }
  });

  it('imports only the shared contract, failure, link codec and card-wire helpers', () => {
    const specifiers = [...source.matchAll(/\bfrom\s+'([^']+)'/g)].map(
      (match) => match[1],
    );
    expect(specifiers).toEqual([
      '../core/validation',
      './report-card',
      './failure',
      './link-codec',
      './report-card-wire',
    ]);
  });

  it('delegates transport and card-field validation to the shared helpers', () => {
    expect(source).toContain('decodeLinkPayload(');
    expect(source).toContain('encodeLinkPayload(');
    expect(source).toContain('validateReportCardWire(');
    expect(source).not.toMatch(
      /\bfunction\s+(?:isRecord|isNonNegativeFiniteNumber|isChallengeText|bytesToBase64Url|base64UrlToBytes)\b/,
    );
    expect(source).not.toContain('new TextEncoder()');
    expect(source).not.toContain('new TextDecoder(');
  });

  it('delegates base64url to the shared codec instead of reimplementing it', () => {
    for (const local of [
      'BASE64URL_ALPHABET',
      'BASE64_URL_TWO_CHAR_PAD_MASK',
      'BASE64_URL_THREE_CHAR_PAD_MASK',
      'base64UrlValue',
      'function bytesToBase64Url',
      'function base64UrlToBytes',
    ]) {
      expect(source).not.toContain(local);
    }
  });

  it('declares the documented version and ceilings as constants', () => {
    expect(source).toContain('CHALLENGE_LINK_VERSION = 1');
    expect(source).toContain('CHALLENGE_LINK_MAX_CODE_LENGTH = 1024');
    expect(CHALLENGE_LINK_VERSION).toBe(1);
    expect(CHALLENGE_LINK_MAX_CODE_LENGTH).toBe(1024);
  });
});
