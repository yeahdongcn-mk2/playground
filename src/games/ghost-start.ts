/**
 * Route-to-mount bridge for a Zhen Sha ghost run ("幽灵同场").
 *
 * The share codec in `src/share/ghost-link.ts` owns the wire format. This
 * module is the small contract layer between a `#/games/zhen-sha?ghost=<code>`
 * hash and the game's mount call: it extracts the code, decodes it and hands
 * the game layer the friend's finished recording.
 *
 * {@link parseGhostRoute} reports the route in three states, so the shell can
 * tell "no ghost at all" from "a ghost that could not be replayed":
 *
 * - `none`: the hash carries no `ghost` parameter, keep the ordinary opening
 *   and show nothing;
 * - `valid`: the code decodes into one recorded run, replay it beside this
 *   round without replacing the local seed or start configuration;
 * - `invalid`: the parameter is present but empty, malformed, names a game
 *   other than {@link GHOST_LINK_GAME_ID}, or decodes into a run whose opening
 *   is not one of the standard Zhen Sha openings. Ghost links only belong to
 *   Zhen Sha, so every other route reports `unsupported-game`; a decodable run
 *   whose opening is outside the standard `180` / `270` ticks reports
 *   `non-standard-opening` and is not replayed.
 *
 * The ghost is orthogonal to the local opening: it never replaces the local
 * seed/config, so a `?ghost=` may appear alone or beside `?daily=` /
 * `?challenge=`. {@link GHOST_ROUTE_DEFAULT_START} supplies the local opening
 * when a ghost is the only parameter, mirroring the game's ordinary round.
 *
 * The parse is pure. It reads the hash string it is given and never touches
 * the page, the clock, storage or the network, so a route render can call it
 * without side effects. {@link decodeGhostLink} never throws: every malformed
 * code becomes a stable `invalid` verdict instead of an exception.
 */

import type { GameStart } from '../core/game';
import {
  isStandardGhostOpening,
  type GhostRun,
} from '../share/ghost-contract';
import { GHOST_LINK_GAME_ID, decodeGhostLink } from '../share/ghost-link';

/** Query parameter that carries the ghost code on a game hash route. */
export const GHOST_QUERY_PARAM = 'ghost';

/**
 * Local opening used when a ghost link is the only opening parameter.
 *
 * A ghost link carries no local seed or configuration ("只有幽灵在旁并行回放"),
 * so the shell has to supply the opening `GameStart` requires. These values
 * mirror Zhen Sha's ordinary round: it records seed 1 and the codec-required
 * normal difficulty when no challenge/daily link supplies them, and the duel
 * has no randomness, so the default changes no visible behaviour. Because the
 * route layer supplies the whole `GameStart` for a ghost-only link, a
 * game-owned debug `?seed=` is not consulted for that round; the duel has no
 * randomness, so this only changes recorded bookkeeping, not play.
 */
export const GHOST_ROUTE_DEFAULT_START: Omit<GameStart, 'ghost'> = {
  seed: 1,
  config: { difficulty: 'normal' },
};

/** Why a present `ghost` parameter could not be opened. */
export type GhostRouteInvalidReason =
  | 'unsupported-game'
  | 'empty-code'
  | 'malformed-code'
  | 'non-standard-opening';

/** The route carries no ghost parameter at all. */
export interface GhostRouteNone {
  readonly status: 'none';
}

/** The route carries a present but unusable ghost parameter. */
export interface GhostRouteInvalid {
  readonly status: 'invalid';
  readonly reason: GhostRouteInvalidReason;
}

/** The route carries a valid recording to replay beside this round. */
export interface GhostRouteValid {
  readonly status: 'valid';
  readonly run: GhostRun;
}

/** Three-state outcome of {@link parseGhostRoute}. */
export type GhostRoute =
  | GhostRouteNone
  | GhostRouteInvalid
  | GhostRouteValid;

/**
 * Read the `ghost` query value out of a raw hash, or `null` when the hash
 * carries no such parameter.
 *
 * The search text starts at the first `?`; every other parameter, and the
 * route path before the query, is ignored. The first `ghost` parameter wins
 * when the query repeats it, matching `URLSearchParams`. The value is returned
 * verbatim: ghost codes use the base64url alphabet, whose characters never
 * need percent-decoding.
 */
function ghostCodeFromHash(hash: string): string | null {
  const queryStart = hash.indexOf('?');
  if (queryStart === -1) {
    return null;
  }

  const query = hash.slice(queryStart + 1);
  for (const pair of query.split('&')) {
    const separator = pair.indexOf('=');
    const name = separator === -1 ? pair : pair.slice(0, separator);
    if (name !== GHOST_QUERY_PARAM) {
      continue;
    }
    return separator === -1 ? '' : pair.slice(separator + 1);
  }
  return null;
}

/**
 * Parse one game hash route into the three-state ghost outcome.
 *
 * `hash` is the raw `window.location.hash` value (with or without the leading
 * `#`) and `gameId` is the game the route resolved to.
 *
 * The `ghost` parameter is read before the game id is checked, so a route
 * without the parameter is `none` even for a game that does not support
 * ghosts. Once the parameter is present, an unusable one is `invalid` instead
 * of silently opening without it, which lets the shell show the ghost notice.
 * The only replayable game is {@link GHOST_LINK_GAME_ID}; every other route
 * reports `unsupported-game` before the code is decoded.
 *
 * A codec-valid recording is not automatically replayable: the wire format
 * accepts any opening in `1..GHOST_MAX_TICK` so custom charts survive
 * encode/decode, while the Zhen Sha route is a product rule that only opens
 * the standard `180` / `270` tick openings. A decodable run with any other
 * opening is `non-standard-opening`, so a crafted link cannot replace the
 * local opening with a 1-tick or 72000-tick chart.
 */
export function parseGhostRoute(hash: string, gameId: string): GhostRoute {
  const code = ghostCodeFromHash(hash);
  if (code === null) {
    return { status: 'none' };
  }

  if (gameId !== GHOST_LINK_GAME_ID) {
    return { status: 'invalid', reason: 'unsupported-game' };
  }

  if (code === '') {
    return { status: 'invalid', reason: 'empty-code' };
  }

  const decoded = decodeGhostLink(code);
  if (!decoded.ok) {
    // Every codec/contract rejection (transport problem or bad recording) is
    // one unusable ghost to the route layer, so the shell has one explanation.
    return { status: 'invalid', reason: 'malformed-code' };
  }

  if (!isStandardGhostOpening(decoded.run.firstTelegraphTicks)) {
    return { status: 'invalid', reason: 'non-standard-opening' };
  }

  return { status: 'valid', run: decoded.run };
}
