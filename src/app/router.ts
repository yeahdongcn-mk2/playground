// `reportHref` is the canonical builder for the report route; re-exporting the
// share-module helper gives the report page and copy action (#633 t2/t3) a
// single href source instead of a second formatter.
export { reportHref } from '../share/report-link';

export type Route =
  | { readonly kind: 'home' }
  | { readonly kind: 'records' }
  | { readonly kind: 'ghosts' }
  | { readonly kind: 'daily' }
  | { readonly kind: 'achievements' }
  | { readonly kind: 'about' }
  | { readonly kind: 'settings' }
  | { readonly kind: 'game'; readonly id: string }
  | { readonly kind: 'online'; readonly roomId: string | null }
  | { readonly kind: 'unknown'; readonly path: string };

/**
 * A parsed `#/report/<game>/<code>` deep link.
 *
 * Kept out of {@link Route} on purpose: the read-only report page (#633 t2,
 * wired in `src/app/app.ts`) owns the dispatch, so the shell's generic parser
 * must not have to branch on it yet.
 */
export type ReportRoute = {
  readonly kind: 'report';
  readonly gameId: string;
  readonly code: string;
};

/** Canonical records-page entry; the hub and the shell share this spelling. */
const RECORDS_HREF = '#/records';

/** Canonical daily-page entry; the hub and the shell share this spelling. */
const DAILY_HREF = '#/daily';

/** Canonical ghost-wall entry; the hub and the shell share this spelling. */
const GHOSTS_HREF = '#/ghosts';

/** Canonical achievements-page entry; the hub and the shell share this spelling. */
const ACHIEVEMENTS_HREF = '#/achievements';

/** Canonical about-page entry; the hub and the shell share this spelling. */
const ABOUT_HREF = '#/about';

/** Canonical settings-page entry; the shell entry and route share this spelling. */
const SETTINGS_HREF = '#/settings';

/** Canonical online Minesweeper entry; mirrors the online client contract. */
const ONLINE_MINESWEEPER_HREF = '#/online/minesweeper';

/** Query parameter that carries the room id on the online entry. */
const ONLINE_ROOM_QUERY_PARAM = 'room';

/**
 * One path segment that names a game, shared by `#/games/<id>` and
 * `#/report/<game>/<code>` so the two parsers cannot drift apart.
 */
const GAME_ID_SEGMENT = /^[a-z0-9][a-z0-9-]*$/;

/** Split `#<path>?<query>` into a slash-trimmed path and the raw query text. */
function splitHash(hash: string): { path: string; query: string } {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const queryStart = raw.indexOf('?');
  return {
    path: (queryStart === -1 ? raw : raw.slice(0, queryStart)).replace(/^\/+|\/+$/g, ''),
    query: queryStart === -1 ? '' : raw.slice(queryStart + 1),
  };
}

/**
 * Parse the tiny hash router used by the static shell.
 *
 * Canonical form is `#/games/<id>`; `#/` and `#` are the hub. An optional
 * query string (`#/games/blank?debug=1`) is ignored by the shell and can be
 * inspected by the game itself.
 *
 * `#/records` (also `#records`, with a trailing slash or a query) is the
 * read-only records page. Only that exact segment is recognized; lookalikes
 * such as `#/record` or `#/records/extra` stay unknown.
 *
 * `#/ghosts` (also `#ghosts`, with a trailing slash or a query) is the local
 * ghost wall. Only that exact segment is recognized; lookalikes such as
 * `#/ghost` or `#/ghosts/extra` stay unknown.
 *
 * `#/daily` (also `#daily`, with a trailing slash or a query) is the daily
 * check-in page. Only that exact segment is recognized; lookalikes such as
 * `#/dailyx` or `#/daily/extra` stay unknown.
 *
 * `#/achievements` (also `#achievements`, with a trailing slash or a query) is
 * the achievements page. Only that exact segment is recognized; lookalikes
 * such as `#/achievement` or `#/achievements/extra` stay unknown.
 *
 * `#/about` (also `#about`, with a trailing slash or a query) is the about
 * page. Only that exact segment is recognized; lookalikes such as `#/abouts`
 * or `#/about/extra` stay unknown.
 *
 * `#/settings` (also `#settings`, with a trailing slash or a query) is the
 * settings page. Only that exact segment is recognized; lookalikes such as
 * `#/setting` or `#/settings/extra` stay unknown.
 *
 * `#/online/minesweeper` is the online room entry. Its optional `room` query
 * is decoded into `roomId` (an empty value means the create/join screen);
 * every other `#/online/*` path stays unknown so the online client keeps
 * ownership of its own routes instead of the shell guessing.
 *
 * Report links are parsed by {@link parseReportRoute} and stay unknown here.
 */
export function parseRoute(hash: string): Route {
  const { path, query } = splitHash(hash);
  if (path === 'online/minesweeper') {
    const roomId = new URLSearchParams(query).get(ONLINE_ROOM_QUERY_PARAM);
    return { kind: 'online', roomId: roomId === null || roomId === '' ? null : roomId };
  }
  if (path === '' || path === 'home') {
    return { kind: 'home' };
  }
  if (path === 'records') {
    return { kind: 'records' };
  }
  if (path === 'ghosts') {
    return { kind: 'ghosts' };
  }
  if (path === 'daily') {
    return { kind: 'daily' };
  }
  if (path === 'achievements') {
    return { kind: 'achievements' };
  }
  if (path === 'about') {
    return { kind: 'about' };
  }
  if (path === 'settings') {
    return { kind: 'settings' };
  }
  const match = /^games\/([^/]+)$/.exec(path);
  if (match?.[1] && GAME_ID_SEGMENT.test(match[1])) {
    return { kind: 'game', id: match[1] };
  }
  return { kind: 'unknown', path };
}

/**
 * Parse one `#/report/<game>/<code>` deep link, or `null` when the hash is not
 * a well-formed report path.
 *
 * The code is left verbatim for `decodeReportLink`. The query string is
 * ignored; a missing game or code, an empty segment, an invalid game id or any
 * extra segment yields `null`. The report page (#633 t2) calls this first in
 * `src/app/app.ts` and falls back to {@link parseRoute} when it returns `null`.
 */
export function parseReportRoute(hash: string): ReportRoute | null {
  const { path } = splitHash(hash);
  if (!path.startsWith('report/')) {
    return null;
  }
  const rest = path.slice('report/'.length);
  const separator = rest.indexOf('/');
  if (separator <= 0) {
    return null;
  }
  const gameId = rest.slice(0, separator);
  const code = rest.slice(separator + 1);
  if (!GAME_ID_SEGMENT.test(gameId) || code === '' || code.includes('/')) {
    return null;
  }
  return { kind: 'report', gameId, code };
}

/**
 * Build the online room href for shell links.
 *
 * `null` / an empty id points at the create/join screen. The id is encoded so
 * arbitrary server ids survive a round trip through the hash; this mirrors
 * the online client contract without importing it into the shell bundle.
 */
export function onlineRoomHref(roomId: string | null = null): string {
  if (roomId === null || roomId === '') {
    return ONLINE_MINESWEEPER_HREF;
  }
  return `${ONLINE_MINESWEEPER_HREF}?${ONLINE_ROOM_QUERY_PARAM}=${encodeURIComponent(roomId)}`;
}

export function gameHref(id: string): string {
  return `#/games/${id}`;
}

/**
 * Build the records-page href for shell links.
 *
 * The hub entry and the shell route share this one spelling so a rename cannot
 * leave one side pointing at an unknown route.
 */
export function recordsHref(): string {
  return RECORDS_HREF;
}

/**
 * Build the daily-page href for shell links.
 *
 * The hub entry and the shell route share this one spelling so a rename cannot
 * leave one side pointing at an unknown route.
 */
export function dailyHref(): string {
  return DAILY_HREF;
}

/**
 * Build the ghost-wall href for shell links.
 *
 * The hub entry and the shell route share this one spelling so a rename cannot
 * leave one side pointing at an unknown route.
 */
export function ghostsHref(): string {
  return GHOSTS_HREF;
}

/**
 * Build the achievements-page href for shell links.
 *
 * The hub entry and the shell route share this one spelling so a rename cannot
 * leave one side pointing at an unknown route.
 */
export function achievementsHref(): string {
  return ACHIEVEMENTS_HREF;
}

/**
 * Build the about-page href for shell links.
 *
 * The hub entry and the shell route share this one spelling so a rename cannot
 * leave one side pointing at an unknown route.
 */
export function aboutHref(): string {
  return ABOUT_HREF;
}

/**
 * Build the settings-page href for shell links.
 *
 * The shell navigation entry and the shell route share this one spelling so a
 * rename cannot leave one side pointing at an unknown route.
 */
export function settingsHref(): string {
  return SETTINGS_HREF;
}
