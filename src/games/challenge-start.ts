/**
 * Route-to-mount bridge for a deterministic game challenge.
 *
 * The share codec in `src/share/challenge-link.ts` owns the wire format. This
 * module is the small contract layer between a `#/games/<game>?challenge=<code>`
 * hash and the game's mount call: it extracts the code, decodes it and hands
 * the game layer only `{ seed, config }`.
 *
 * The parse is pure. It reads the hash string it is given and never touches
 * the page, the clock, storage or the network, so a route render can call it
 * without side effects.
 */

import type { GameStart } from '../core/game';
import {
  decodeChallengeLink,
  isChallengeGameId,
} from '../share/challenge-link';

/** Query parameter that carries the challenge code on a game hash route. */
export const CHALLENGE_QUERY_PARAM = 'challenge';

/**
 * Deterministic start parameters for one challenge-enabled game.
 *
 * The parsed challenge is handed straight to `GameModule.mount`, so this is
 * deliberately the same shape as {@link GameStart}; the alias keeps the route
 * vocabulary ("start this challenge") separate from the mount contract.
 */
export type ChallengeStart = GameStart;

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
 * Parse the deterministic start parameters from a game hash route.
 *
 * `hash` is the raw `window.location.hash` value (with or without the leading
 * `#`) and `gameId` is the game the route resolved to. The result is the
 * `{ seed, config }` pair only when the route carries a well-formed challenge
 * code and that payload targets this exact challenge-enabled game.
 *
 * A missing or empty parameter, an undecodable code, a challenge for another
 * game and a game outside the six challenge-enabled ids all return `null`, so
 * the caller can keep the game's normal random opening.
 */
export function parseChallengeStart(
  hash: string,
  gameId: string,
): ChallengeStart | null {
  if (!isChallengeGameId(gameId)) {
    return null;
  }

  const code = challengeCodeFromHash(hash);
  if (code === null || code === '') {
    return null;
  }

  const decoded = decodeChallengeLink(code);
  if (!decoded.ok || decoded.gameId !== gameId) {
    return null;
  }

  return { seed: decoded.seed, config: decoded.config };
}
