/**
 * Route-to-mount bridge for a deterministic game challenge.
 *
 * The share codec in `src/share/challenge-link.ts` owns the wire format. This
 * module is the small contract layer between a `#/games/<game>?challenge=<code>`
 * hash and the game's mount call: it extracts the code, decodes it and hands
 * the game layer the deterministic opening plus the friend's report card.
 *
 * {@link parseChallengeRoute} reports the route in three states, so the shell
 * can tell "no challenge at all" from "a challenge that must not open":
 *
 * - `none`: the hash carries no `challenge` parameter, keep the ordinary
 *   opening and show nothing;
 * - `valid`: the code decodes and targets the route's own game, open the
 *   deterministic round and compare with the carried card;
 * - `invalid`: the parameter is present but empty, malformed, cross-game or
 *   points at a game outside the six challenge-enabled ids.
 *
 * {@link parseChallengeStart} stays as the original two-value wrapper: it
 * keeps returning only `{ seed, config }` (or `null`) so existing callers that
 * do not compare with the friend's card keep their exact behaviour.
 *
 * The parse is pure. It reads the hash string it is given and never touches
 * the page, the clock, storage or the network, so a route render can call it
 * without side effects.
 */

import type { GameStart, GameStartChallenge } from '../core/game';
import {
  decodeChallengeLink,
  isChallengeGameId,
  type ChallengeStartConfig,
} from '../share/challenge-link';

/** Query parameter that carries the challenge code on a game hash route. */
export const CHALLENGE_QUERY_PARAM = 'challenge';

/** Why a present `challenge` parameter could not be opened. */
export type ChallengeRouteInvalidReason =
  | 'unsupported-game'
  | 'empty-code'
  | 'malformed-code'
  | 'game-mismatch';

/** The route carries no challenge parameter at all. */
export interface ChallengeRouteNone {
  readonly status: 'none';
}

/** The route carries a present but unusable challenge parameter. */
export interface ChallengeRouteInvalid {
  readonly status: 'invalid';
  readonly reason: ChallengeRouteInvalidReason;
}

/** The route carries a challenge for this exact game. */
export interface ChallengeRouteValid {
  readonly status: 'valid';
  readonly seed: number;
  readonly config: ChallengeStartConfig;
  /** The friend's finished card, carried for the settlement comparison. */
  readonly challenge: GameStartChallenge;
}

/** Three-state outcome of {@link parseChallengeRoute}. */
export type ChallengeRoute =
  | ChallengeRouteNone
  | ChallengeRouteInvalid
  | ChallengeRouteValid;

/**
 * Deterministic opening parameters for one challenge-enabled game.
 *
 * This is the seed/config subset of {@link GameStart}; it stays assignable to
 * the mount contract but keeps the compatibility wrapper from exposing the
 * optional `challenge` field, which only {@link ChallengeRouteValid} carries.
 */
export type ChallengeStart = Omit<GameStart, 'challenge'>;

/**
 * Read the `challenge` query value out of a raw hash, or `null` when the hash
 * carries no such parameter.
 *
 * The search text starts at the first `?`; every other parameter, and the
 * route path before the query, is ignored. The first `challenge` parameter
 * wins when the query repeats it, matching `URLSearchParams`. The value is
 * returned verbatim: challenge codes use the base64url alphabet, whose
 * characters never need percent-decoding.
 */
function challengeCodeFromHash(hash: string): string | null {
  const queryStart = hash.indexOf('?');
  if (queryStart === -1) {
    return null;
  }

  const query = hash.slice(queryStart + 1);
  for (const pair of query.split('&')) {
    const separator = pair.indexOf('=');
    const name = separator === -1 ? pair : pair.slice(0, separator);
    if (name !== CHALLENGE_QUERY_PARAM) {
      continue;
    }
    return separator === -1 ? '' : pair.slice(separator + 1);
  }
  return null;
}

/**
 * Parse one game hash route into the three-state challenge outcome.
 *
 * `hash` is the raw `window.location.hash` value (with or without the leading
 * `#`) and `gameId` is the game the route resolved to.
 *
 * The `challenge` parameter is read before the game id is checked, so a route
 * without the parameter is `none` even for a game that does not support
 * challenges. Once the parameter is present, an unusable one is `invalid`
 * instead of silently opening a normal round, which lets the shell show the
 * "challenge unavailable" notice.
 */
export function parseChallengeRoute(
  hash: string,
  gameId: string,
): ChallengeRoute {
  const code = challengeCodeFromHash(hash);
  if (code === null) {
    return { status: 'none' };
  }

  if (!isChallengeGameId(gameId)) {
    return { status: 'invalid', reason: 'unsupported-game' };
  }

  if (code === '') {
    return { status: 'invalid', reason: 'empty-code' };
  }

  const decoded = decodeChallengeLink(code);
  if (!decoded.ok) {
    // A well-formed payload that names a game outside the six challenge ids
    // decodes as `unsupported-game`/`unknown-game`; report it as the same
    // "this game cannot be challenged" family instead of a corrupt code.
    const reason: ChallengeRouteInvalidReason =
      decoded.code === 'unsupported-game' || decoded.code === 'unknown-game'
        ? 'unsupported-game'
        : 'malformed-code';
    return { status: 'invalid', reason };
  }
  if (decoded.gameId !== gameId) {
    return { status: 'invalid', reason: 'game-mismatch' };
  }

  return {
    status: 'valid',
    seed: decoded.seed,
    config: decoded.config,
    challenge: { card: decoded.card },
  };
}

/**
 * Parse the deterministic opening parameters from a game hash route.
 *
 * Compatibility wrapper over {@link parseChallengeRoute} for callers that only
 * need the opening: it returns the `{ seed, config }` pair for a `valid` route
 * and `null` for both `none` and `invalid`, so a malformed or cross-game
 * challenge keeps the game's normal random opening.
 */
export function parseChallengeStart(
  hash: string,
  gameId: string,
): ChallengeStart | null {
  const route = parseChallengeRoute(hash, gameId);
  if (route.status !== 'valid') {
    return null;
  }

  return { seed: route.seed, config: route.config };
}
