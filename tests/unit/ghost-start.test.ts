import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { GameStart } from '../../src/core/game';
import { DEFAULT_DEBUG_SEED } from '../../src/games/zhen-sha/debug';
import {
  GHOST_QUERY_PARAM,
  GHOST_ROUTE_DEFAULT_START,
  parseGhostRoute,
  type GhostRoute,
} from '../../src/games/ghost-start';
import {
  validateGhostRun,
  type GhostAction,
  type GhostRun,
} from '../../src/share/ghost-contract';
import {
  GHOST_LINK_GAME_ID,
  GHOST_LINK_MAX_CODE_LENGTH,
  GHOST_LINK_VERSION,
  decodeGhostLink,
  encodeGhostLink,
} from '../../src/share/ghost-link';

const GHOST_START_SOURCE = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'src',
  'games',
  'ghost-start.ts',
);

const WON_RUN: GhostRun = {
  version: GHOST_LINK_VERSION,
  seed: 7,
  firstTelegraphTicks: 180,
  inputs: [
    { action: 'block', tick: 180 },
    { action: 'charge', tick: 560 },
    { action: 'strike', tick: 570 },
  ],
  result: { status: 'won', elapsedMs: 4758.333333333333, perfects: 1 },
};

const LOST_RUN: GhostRun = {
  version: GHOST_LINK_VERSION,
  seed: -42,
  firstTelegraphTicks: 270,
  inputs: [
    { action: 'charge', tick: 270 },
    { action: 'strike', tick: 275 },
  ],
  result: { status: 'lost', elapsedMs: 0, perfects: 0 },
};

const EMPTY_RUN: GhostRun = {
  version: GHOST_LINK_VERSION,
  seed: 0,
  firstTelegraphTicks: 180,
  inputs: [],
  result: { status: 'lost', elapsedMs: 600_000, perfects: 0 },
};

/** Engine action spelling, used to prove the decoded run stays readable. */
const ACTIONS: readonly GhostAction[] = ['block', 'charge', 'strike'];

/** Encode one fixture and decode it through the same codec the route uses. */
function codeFor(run: GhostRun): string {
  return encodeGhostLink(run);
}

/** The validated run {@link decodeGhostLink} rebuilds from a code. */
function decodedRun(code: string): GhostRun {
  const decoded = decodeGhostLink(code);
  if (!decoded.ok) {
    throw new Error(`expected a decodable ghost code, got ${decoded.code}`);
  }
  return decoded.run;
}

function hashFor(gameId: string, code: string): string {
  return `#/games/${gameId}?${GHOST_QUERY_PARAM}=${code}`;
}

describe('ghost route three states', () => {
  it('reports none when the hash carries no ghost parameter', () => {
    const cases = [
      '',
      '#',
      '#/',
      '#/games/zhen-sha',
      '#/games/zhen-sha?debug=1',
      '#/games/zhen-sha?other=value',
      '#/games/zhen-sha?seed=3&inputs=block@180',
    ];

    for (const hash of cases) {
      const route: GhostRoute = parseGhostRoute(hash, 'zhen-sha');
      expect(route).toEqual({ status: 'none' });
    }

    // A non-ghost route without the parameter is still `none`: the shell must
    // not show the ghost notice for an ordinary route.
    expect(parseGhostRoute('#/games/snake', 'snake')).toEqual({
      status: 'none',
    });
    expect(parseGhostRoute('#/games/blank', 'blank')).toEqual({
      status: 'none',
    });
  });

  it('reports valid with the decoded run for every fixture', () => {
    for (const run of [WON_RUN, LOST_RUN, EMPTY_RUN]) {
      const code = codeFor(run);
      const hash = hashFor('zhen-sha', code);

      expect(parseGhostRoute(hash, 'zhen-sha')).toEqual({
        status: 'valid',
        run: decodedRun(code),
      });
      // The decoded run goes back through the contract, so it must still be a
      // usable recording rather than a partially decoded wire object.
      expect(decodedRun(code)).toEqual(run);
    }
  });

  it('opens both standard Zhen Sha openings', () => {
    for (const firstTelegraphTicks of [180, 270]) {
      const run: GhostRun = { ...WON_RUN, firstTelegraphTicks };
      const code = codeFor(run);

      expect(parseGhostRoute(hashFor('zhen-sha', code), 'zhen-sha')).toEqual({
        status: 'valid',
        run: decodedRun(code),
      });
      expect(decodedRun(code).firstTelegraphTicks).toBe(firstTelegraphTicks);
    }
  });

  it('rejects a decodable run whose opening is not standard', () => {
    // 1 / 240 / 72000 all pass the 1..72000 wire-format range, so the route
    // must reject them for the product rule rather than the codec.
    for (const firstTelegraphTicks of [1, 240, 72000]) {
      const run: GhostRun = { ...WON_RUN, firstTelegraphTicks };
      const code = codeFor(run);

      expect(decodedRun(code).firstTelegraphTicks).toBe(firstTelegraphTicks);
      expect(parseGhostRoute(hashFor('zhen-sha', code), 'zhen-sha')).toEqual({
        status: 'invalid',
        reason: 'non-standard-opening',
      });
    }
  });

  it('keeps a 36 tick custom chart decodable but rejects it at the route', () => {
    const custom: GhostRun = {
      ...WON_RUN,
      firstTelegraphTicks: 36,
      inputs: [{ action: 'block', tick: 36 }],
      result: { status: 'lost', elapsedMs: 300, perfects: 0 },
    };

    // The shared codec opens custom charts on purpose; only the Zhen Sha
    // route applies the standard-opening product rule.
    expect(validateGhostRun(custom)).toEqual({ ok: true, run: custom });
    const code = codeFor(custom);
    expect(decodedRun(code)).toEqual(custom);
    expect(parseGhostRoute(hashFor('zhen-sha', code), 'zhen-sha')).toEqual({
      status: 'invalid',
      reason: 'non-standard-opening',
    });
  });

  it('reads the code beside other parameters and without a leading #', () => {
    const code = codeFor(WON_RUN);

    expect(
      parseGhostRoute(`/games/zhen-sha?ghost=${code}`, 'zhen-sha'),
    ).toEqual({ status: 'valid', run: decodedRun(code) });
    expect(
      parseGhostRoute(
        `#/games/zhen-sha?debug=1&seed=3&ghost=${code}`,
        'zhen-sha',
      ),
    ).toEqual({ status: 'valid', run: decodedRun(code) });
    expect(
      parseGhostRoute(
        `#/games/zhen-sha?ghost=${code}&debug=1`,
        'zhen-sha',
      ),
    ).toEqual({ status: 'valid', run: decodedRun(code) });
  });

  it('reports invalid for an empty ghost value', () => {
    const cases = [
      hashFor('zhen-sha', ''),
      '#/games/zhen-sha?ghost',
      '#/games/zhen-sha?debug=1&ghost=',
      '#/games/zhen-sha?ghost=&seed=3',
    ];

    for (const hash of cases) {
      expect(parseGhostRoute(hash, 'zhen-sha')).toEqual({
        status: 'invalid',
        reason: 'empty-code',
      });
    }
  });

  it('reports invalid for a corrupt or truncated code', () => {
    const code = codeFor(WON_RUN);
    const cases = [
      'not-a-ghost-code',
      '%2F',
      'e30',
      'e30=',
      'AA',
      'AAAA',
      'A'.repeat(GHOST_LINK_MAX_CODE_LENGTH + 1),
      code.slice(0, -1),
    ];

    for (const broken of cases) {
      expect(parseGhostRoute(hashFor('zhen-sha', broken), 'zhen-sha')).toEqual({
        status: 'invalid',
        reason: 'malformed-code',
      });
    }
  });

  it('reports unsupported-game for every route that is not Zhen Sha', () => {
    const code = codeFor(WON_RUN);

    for (const gameId of ['snake', 'tetris', 'blank', '', 'not-a-game']) {
      expect(parseGhostRoute(hashFor(gameId, code), gameId)).toEqual({
        status: 'invalid',
        reason: 'unsupported-game',
      });
    }

    // The game check precedes the empty-code check, mirroring the challenge
    // and daily route parsers: an empty code on another game is still "this
    // game has no ghosts" rather than a transport problem.
    expect(parseGhostRoute('#/games/snake?ghost=', 'snake')).toEqual({
      status: 'invalid',
      reason: 'unsupported-game',
    });
  });

  it('reads the first ghost parameter when the query repeats it', () => {
    const code = codeFor(WON_RUN);

    expect(
      parseGhostRoute(`#/games/zhen-sha?ghost=&ghost=${code}`, 'zhen-sha'),
    ).toEqual({ status: 'invalid', reason: 'empty-code' });
    expect(
      parseGhostRoute(`#/games/zhen-sha?ghost=${code}&ghost=`, 'zhen-sha'),
    ).toEqual({ status: 'valid', run: decodedRun(code) });
    expect(
      parseGhostRoute(
        `#/games/zhen-sha?ghost=${code}&ghost=not-a-code`,
        'zhen-sha',
      ),
    ).toEqual({ status: 'valid', run: decodedRun(code) });
  });

  it('never throws and keeps a stable verdict for hostile hashes', () => {
    const hashes = [
      '',
      '????',
      '#/games/zhen-sha?&=&ghost',
      '#/games/zhen-sha?ghost=%',
      '#/games/zhen-sha?ghost=%%%%',
      '#/games/zhen-sha?ghost=AAAA',
      `#/games/zhen-sha?ghost=${'A'.repeat(GHOST_LINK_MAX_CODE_LENGTH)}`,
    ];

    for (const hash of hashes) {
      for (const gameId of ['zhen-sha', 'snake', '']) {
        const first = parseGhostRoute(hash, gameId);
        // The same input always yields the same verdict object value.
        expect(parseGhostRoute(hash, gameId)).toEqual(first);
        expect(() => parseGhostRoute(hash, gameId)).not.toThrow();
      }
    }
  });
});

describe('ghost route contract', () => {
  it('exports the documented query parameter and only-game id', () => {
    expect(GHOST_QUERY_PARAM).toBe('ghost');
    expect(GHOST_LINK_GAME_ID).toBe('zhen-sha');
  });

  it('supplies the ordinary local opening for a ghost-only link', () => {
    expect(GHOST_ROUTE_DEFAULT_START).toEqual({
      seed: 1,
      config: { difficulty: 'normal' },
    });
    // Zhen Sha's ordinary round falls back to DEFAULT_DEBUG_SEED when no link
    // supplies a seed; the ghost-only default must stay aligned with it.
    expect(GHOST_ROUTE_DEFAULT_START.seed).toBe(DEFAULT_DEBUG_SEED);
  });

  it('composes a valid route into the mount start contract', () => {
    const code = codeFor(WON_RUN);
    const route = parseGhostRoute(hashFor('zhen-sha', code), 'zhen-sha');
    if (route.status !== 'valid') {
      throw new Error('expected a valid ghost route');
    }

    const start: GameStart = {
      ...GHOST_ROUTE_DEFAULT_START,
      ghost: route.run,
    };

    expect(start.seed).toBe(1);
    expect(start.config).toEqual({ difficulty: 'normal' });
    expect(start.ghost).toEqual(decodedRun(code));
    // A ghost-only start never grows the challenge/daily fields.
    expect(start).not.toHaveProperty('challenge');
    expect(start).not.toHaveProperty('daily');
  });

  it('keeps the recorded action spelling readable by the engine contract', () => {
    const code = codeFor(WON_RUN);
    const route = parseGhostRoute(hashFor('zhen-sha', code), 'zhen-sha');
    if (route.status !== 'valid') {
      throw new Error('expected a valid ghost route');
    }

    expect(route.run.inputs.map((input) => input.action)).toEqual(
      WON_RUN.inputs.map((input) => input.action),
    );
    for (const input of route.run.inputs) {
      expect(ACTIONS).toContain(input.action);
    }
  });
});

describe('ghost start source purity', () => {
  const source = readFileSync(GHOST_START_SOURCE, 'utf8');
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

  it('imports only the mount and ghost contracts, and no dynamic module', () => {
    const specifiers = [...code.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers.sort()).toEqual([
      '../core/game',
      '../share/ghost-contract',
      '../share/ghost-link',
    ]);
    expect(code).toMatch(
      /import\s+type\s+\{[^}]*\bGameStart\b[^}]*\}\s+from\s+'\.\.\/core\/game'/,
    );
    expect(code).toMatch(
      /import\s+\{[^}]*\btype\s+GhostRun\b[^}]*\}\s+from\s+'\.\.\/share\/ghost-contract'/,
    );
    // The route check must use the shared product rule rather than a second
    // hard-coded 180 / 270 list.
    expect(code).toMatch(/\bisStandardGhostOpening\b/);
    expect(code).not.toMatch(/\bimport\s*\(/);
  });
});
