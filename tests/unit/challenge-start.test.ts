import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GameStart } from '../../src/core/game';
import {
  CHALLENGE_QUERY_PARAM,
  parseChallengeStart,
  type ChallengeStart,
} from '../../src/games/challenge-start';
import {
  CHALLENGE_GAME_IDS,
  CHALLENGE_LINK_MAX_CODE_LENGTH,
  CHALLENGE_LINK_VERSION,
  CHALLENGE_MAX_SEED,
  challengeHref,
  encodeChallengeLink,
  type ChallengeGameId,
  type ChallengeLinkPayload,
} from '../../src/share/challenge-link';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHALLENGE_START_SOURCE = join(
  ROOT,
  'src',
  'games',
  'challenge-start.ts',
);

const TIME_LABEL = '2026-12-06 12:00';

/** One complete, plausible challenge per challenge-enabled game. */
const FIXTURES: readonly ChallengeLinkPayload[] = [
  {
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
  },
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

/** The one fixture for a game, so tests never index the array unchecked. */
function fixtureFor(gameId: ChallengeGameId): ChallengeLinkPayload {
  const fixture = FIXTURES.find(
    (challenge) => challenge.gameId === gameId,
  );
  if (fixture === undefined) {
    throw new Error(`missing challenge fixture for ${gameId}`);
  }
  return fixture;
}

/** The hash a game link would carry for one encoded code. */
function hashFor(gameId: string, code: string): string {
  return `#/games/${gameId}?${CHALLENGE_QUERY_PARAM}=${code}`;
}

/** Encode arbitrary JSON the way a hostile or stale link could. */
function codeFor(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

describe('challenge start parsing', () => {
  it('covers every challenge-enabled game exactly once', () => {
    expect(FIXTURES.map((fixture) => fixture.gameId).sort()).toEqual(
      [...CHALLENGE_GAME_IDS].sort(),
    );
    expect(FIXTURES).toHaveLength(CHALLENGE_GAME_IDS.length);
  });

  it('parses a valid code for every game into seed and config only', () => {
    for (const fixture of FIXTURES) {
      const code = encodeChallengeLink(fixture);
      const start = parseChallengeStart(
        hashFor(fixture.gameId, code),
        fixture.gameId,
      );

      // Exact-object equality also rejects an extra key such as the report
      // card, which belongs to the settlement screen rather than the opening.
      expect(start).toEqual({
        seed: fixture.seed,
        config: fixture.config,
      });
    }
  });

  it('reads the code beside other query parameters and without a leading #', () => {
    for (const fixture of FIXTURES) {
      const code = encodeChallengeLink(fixture);
      const expected = { seed: fixture.seed, config: fixture.config };

      expect(
        parseChallengeStart(
          `#/games/${fixture.gameId}?debug=1&${CHALLENGE_QUERY_PARAM}=${code}`,
          fixture.gameId,
        ),
      ).toEqual(expected);
      expect(
        parseChallengeStart(
          `/games/${fixture.gameId}?${CHALLENGE_QUERY_PARAM}=${code}&debug=1`,
          fixture.gameId,
        ),
      ).toEqual(expected);
    }
  });

  it('parses the canonical href the share codec builds', () => {
    for (const fixture of FIXTURES) {
      const code = encodeChallengeLink(fixture);
      const href = challengeHref(fixture.gameId, code);

      // Tie the parser's parameter name to the one production links use.
      expect(href).toContain(`?${CHALLENGE_QUERY_PARAM}=`);
      expect(parseChallengeStart(href, fixture.gameId)).toEqual({
        seed: fixture.seed,
        config: fixture.config,
      });
    }
  });

  it('returns a fresh start value on every call', () => {
    const fixture = fixtureFor('snake');
    const hash = hashFor(fixture.gameId, encodeChallengeLink(fixture));

    const first = parseChallengeStart(hash, fixture.gameId);
    const second = parseChallengeStart(hash, fixture.gameId);

    expect(second).toEqual(first);
    expect(second).not.toBe(first);
  });

  it('accepts the seed range endpoints', () => {
    for (const seed of [0, CHALLENGE_MAX_SEED]) {
      const fixture = { ...fixtureFor('snake'), seed };
      expect(
        parseChallengeStart(
          hashFor(fixture.gameId, encodeChallengeLink(fixture)),
          fixture.gameId,
        ),
      ).toEqual({ seed, config: fixture.config });
    }
  });
});

describe('challenge start fallbacks', () => {
  it('returns null when the challenge parameter is absent or empty', () => {
    const cases = [
      '',
      '#',
      '#/',
      '#/games/snake',
      '#/games/snake?debug=1',
      '#/games/snake?challenge',
      '#/games/snake?challenge=',
      '#/games/snake?other=value',
    ];

    for (const hash of cases) {
      expect(parseChallengeStart(hash, 'snake')).toBeNull();
    }
  });

  it('uses the first challenge parameter when the query repeats it', () => {
    const fixture = fixtureFor('snake');
    const code = encodeChallengeLink(fixture);

    expect(
      parseChallengeStart(`#/games/snake?challenge=&challenge=${code}`, 'snake'),
    ).toBeNull();
    expect(
      parseChallengeStart(`#/games/snake?challenge=${code}&challenge=`, 'snake'),
    ).toEqual({ seed: fixture.seed, config: fixture.config });
  });

  it('returns null for an undecodable or malformed code', () => {
    const cases = [
      'not-a-code',
      '%2F',
      'e30',
      'e30=',
      'a'.repeat(CHALLENGE_LINK_MAX_CODE_LENGTH + 1),
      encodeChallengeLink(fixtureFor('snake')).slice(0, -1),
    ];

    for (const code of cases) {
      expect(parseChallengeStart(hashFor('snake', code), 'snake')).toBeNull();
    }
  });

  it('returns null when the code targets another game', () => {
    for (const fixture of FIXTURES) {
      const code = encodeChallengeLink(fixture);
      for (const gameId of CHALLENGE_GAME_IDS) {
        if (gameId === fixture.gameId) {
          continue;
        }
        expect(parseChallengeStart(hashFor(gameId, code), gameId)).toBeNull();
      }
    }
  });

  it('returns null when the requested route is not a challenge-enabled game', () => {
    const code = encodeChallengeLink(fixtureFor('snake'));

    for (const gameId of ['blank', 'unknown-game', '']) {
      expect(parseChallengeStart(hashFor(gameId, code), gameId)).toBeNull();
    }
  });

  it('returns null for a payload that names a non-challenge game', () => {
    const blankCode = codeFor({
      version: CHALLENGE_LINK_VERSION,
      gameId: 'blank',
    });

    expect(parseChallengeStart(hashFor('blank', blankCode), 'blank')).toBeNull();
    expect(parseChallengeStart(hashFor('snake', blankCode), 'snake')).toBeNull();
  });
});

describe('challenge start contract', () => {
  it('composes with the mount start contract', () => {
    const start: ChallengeStart = {
      seed: 7,
      config: { difficulty: 'hard' },
    };
    const mountStart: GameStart = start;

    expect(mountStart).toEqual({ seed: 7, config: { difficulty: 'hard' } });
  });

  it('exports the documented query parameter', () => {
    expect(CHALLENGE_QUERY_PARAM).toBe('challenge');
  });
});

describe('challenge start source purity', () => {
  const source = readFileSync(CHALLENGE_START_SOURCE, 'utf8');
  /** Source with comments removed, so prose cannot satisfy a check either. */
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

  it('does not read the page, the clock, storage or the network', () => {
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
      /\bMath\s*\.\s*random\b/,
      /\bcrypto\b/,
      /\bprocess\b/,
      /\bIntl\b/,
      /\batob\b/,
      /\bbtoa\b/,
    ];

    for (const pattern of forbidden) {
      expect(code).not.toMatch(pattern);
    }
  });

  it('imports only the mount type and the shared challenge codec', () => {
    const specifiers = [...code.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers.sort()).toEqual([
      '../core/game',
      '../share/challenge-link',
    ]);
    expect(code).toMatch(
      /import\s+type\s+\{\s*GameStart\s*\}\s+from\s+'\.\.\/core\/game'/,
    );
    expect(code).not.toMatch(/\bimport\s*\(/);
  });
});
