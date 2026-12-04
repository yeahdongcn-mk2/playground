// The report page imports the share codec directly, so this shell module does
// not re-export `reportHref`: a re-export here would make the whole share-link
// codec part of the eagerly loaded shell chunk as soon as the lazy report page
// imports the router.

export type Route =
  | { readonly kind: 'home' }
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
 * True for any hash under the `report` path, including malformed deep links.
 *
 * The shell uses this to hand *every* `#/report/...` URL to the read-only
 * report page, so a truncated or non-JSON code still reaches the page's own
 * Chinese error state instead of falling through to the generic not-found
 * page. It stays separate from {@link parseReportRoute} because that parser
 * intentionally returns `null` for a malformed path.
 */
export function isReportRoute(hash: string): boolean {
  const { path } = splitHash(hash);
  return path === 'report' || path.startsWith('report/');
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
