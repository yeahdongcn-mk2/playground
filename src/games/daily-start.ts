/**
 * Route-to-mount bridge for a daily round ("每日一局").
 *
 * The daily contract in `src/share/daily.ts` owns the rotation, the date-key
 * validation and the deterministic seed. This module is the small contract
 * layer between a `#/games/<game>?daily=<YYYY-MM-DD>` hash and the game's
 * mount call: it extracts the date component, validates it against the route's
 * own game and hands the game layer the deterministic opening plus the local
 * date key used by the settlement check-in.
 *
 * {@link parseDailyRoute} reports the route in three states, so the shell can
 * tell "no daily parameter at all" from "a daily round that must not open":
 *
 * - `none`: the hash carries no `daily` parameter, keep the ordinary opening
 *   and show nothing;
 * - `valid`: the date is a real local calendar day whose rotation picks the
 *   route's own game, open the deterministic round for that date;
 * - `invalid`: the parameter is present but empty, not a real `YYYY-MM-DD`
 *   date, names another game's day, or points at a game outside the six daily
 *   ids.
 *
 * The parse is pure. It reads the hash string it is given and never touches
 * the page, the clock, storage or the network, so a route render can call it
 * without side effects. The date value is read verbatim, mirroring the
 * challenge parser: a canonical `?daily=YYYY-MM-DD` link never needs percent
 * decoding.
 */

import type { GameStart } from '../core/game';
import { dailyPlanFor, isDailyGameId } from '../share/daily';

/** Query parameter that carries the daily date key on a game hash route. */
export const DAILY_QUERY_PARAM = 'daily';

/** Why a present `daily` parameter could not be opened. */
export type DailyRouteInvalidReason =
  | 'unsupported-game'
  | 'empty-date'
  | 'invalid-date'
  | 'game-mismatch';

/** The route carries no daily parameter at all. */
export interface DailyRouteNone {
  readonly status: 'none';
}

/** The route carries a present but unusable daily parameter. */
export interface DailyRouteInvalid {
  readonly status: 'invalid';
  readonly reason: DailyRouteInvalidReason;
}

/** The route carries a daily round for this exact game. */
export interface DailyRouteValid {
  readonly status: 'valid';
  readonly seed: number;
  readonly config: GameStart['config'];
  /** The local `YYYY-MM-DD` date key this round settles for. */
  readonly daily: string;
}

/** Three-state outcome of {@link parseDailyRoute}. */
export type DailyRoute =
  | DailyRouteNone
  | DailyRouteInvalid
  | DailyRouteValid;

/**
 * Deterministic opening parameters for one daily-enabled game.
 *
 * This is the seed/config/daily subset of {@link GameStart}: a valid daily
 * round never carries the optional `challenge` field, because the route layer
 * gives the challenge parameter priority when both are present.
 */
export type DailyStart = Omit<GameStart, 'challenge'> & {
  readonly daily: string;
};

/**
 * Read the `daily` query value out of a raw hash, or `null` when the hash
 * carries no such parameter.
 *
 * The search text starts at the first `?`; every other parameter, and the
 * route path before the query, is ignored. The first `daily` parameter wins
 * when the query repeats it, matching `URLSearchParams`.
 */
function dailyDateFromHash(hash: string): string | null {
  const queryStart = hash.indexOf('?');
  if (queryStart === -1) {
    return null;
  }

  const query = hash.slice(queryStart + 1);
  for (const pair of query.split('&')) {
    const separator = pair.indexOf('=');
    const name = separator === -1 ? pair : pair.slice(0, separator);
    if (name !== DAILY_QUERY_PARAM) {
      continue;
    }
    return separator === -1 ? '' : pair.slice(separator + 1);
  }
  return null;
}

/**
 * Parse one game hash route into the three-state daily outcome.
 *
 * `hash` is the raw `window.location.hash` value (with or without the leading
 * `#`) and `gameId` is the game the route resolved to.
 *
 * The `daily` parameter is read before the game id is checked, so a route
 * without the parameter is `none` even for a game that does not support daily
 * rounds. Once the parameter is present, an unusable one is `invalid` instead
 * of silently opening a normal round, which lets the shell show the "daily
 * unavailable" notice.
 */
export function parseDailyRoute(
  hash: string,
  gameId: string,
): DailyRoute {
  const date = dailyDateFromHash(hash);
  if (date === null) {
    return { status: 'none' };
  }

  if (!isDailyGameId(gameId)) {
    return { status: 'invalid', reason: 'unsupported-game' };
  }

  if (date === '') {
    return { status: 'invalid', reason: 'empty-date' };
  }

  const plan = dailyPlanFor(date, gameId);
  if (!plan.ok) {
    // `dailyPlanFor` re-checks the expected game, so `unknown-game` is
    // unreachable after the id check above; mapping it to the same
    // "this game cannot be daily" family keeps the reason exhaustive.
    const reason: DailyRouteInvalidReason =
      plan.code === 'unknown-game' ? 'unsupported-game' : plan.code;
    return { status: 'invalid', reason };
  }

  return {
    status: 'valid',
    seed: plan.seed,
    config: plan.config,
    daily: plan.date,
  };
}

/**
 * Parse the deterministic opening parameters from a game hash route.
 *
 * Convenience wrapper over {@link parseDailyRoute} for callers that only need
 * the opening: it returns the `{ seed, config, daily }` triple for a `valid`
 * route and `null` for both `none` and `invalid`, so a malformed or cross-game
 * daily link keeps the game's normal random opening.
 */
export function parseDailyStart(
  hash: string,
  gameId: string,
): DailyStart | null {
  const route = parseDailyRoute(hash, gameId);
  if (route.status !== 'valid') {
    return null;
  }

  return { seed: route.seed, config: route.config, daily: route.daily };
}
