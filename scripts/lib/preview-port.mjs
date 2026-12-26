import { createServer } from 'node:net';

/** Port the screenshot scripts use unless the caller overrides it. */
export const DEFAULT_PREVIEW_PORT = 4192;

/**
 * Resolve the preview port from an environment value.
 *
 * Shared CI hosts and parallel worktrees can already own the default port, so
 * callers may pass `PREVIEW_PORT` instead of editing the script. `fallback`
 * lets a caller keep its own default (the minesweeper script uses 4186 while
 * the scores scripts use 4192) without changing the shared default. An invalid
 * value fails fast instead of being coerced to a surprising port.
 */
export function parsePreviewPort(
  value = process.env.PREVIEW_PORT,
  fallback = DEFAULT_PREVIEW_PORT,
) {
  if (value === undefined || value === '') {
    return fallback;
  }
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(
      `Invalid PREVIEW_PORT "${value}": expected an integer between 1 and 65535.`,
    );
  }
  const port = Number(text);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `Invalid PREVIEW_PORT "${value}": expected an integer between 1 and 65535.`,
    );
  }
  return port;
}

/**
 * Resolve a preview port together with its adjacent pair (`port + 1`).
 *
 * Dual-preview capture scripts bind both ports, so validating only the base
 * port would let `PREVIEW_PORT=65535` through and fail later when the second
 * server binds 65536, after a build or preview has already started. Reject an
 * overflowing pair here, before callers can cause any side effects.
 */
export function parsePreviewPortPair(
  value = process.env.PREVIEW_PORT,
  fallback = DEFAULT_PREVIEW_PORT,
) {
  const port = parsePreviewPort(value, fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `Invalid PREVIEW_PORT: base port ${port} is outside the valid range 1..65535.`,
    );
  }
  const pairedPort = port + 1;
  if (pairedPort > 65535) {
    throw new Error(
      `Invalid PREVIEW_PORT: base port ${port} has paired port ${pairedPort}, ` +
        `outside the valid range 1..65535.`,
    );
  }
  return { port, pairedPort };
}

/**
 * Reject before spawning the capture server when the port is already taken.
 *
 * Without this probe, `vite --strictPort` exits immediately but the capture
 * script's readiness poll happily connects to the other server and later times
 * out on an unrelated locator. The error names the port and the override so the
 * real cause is obvious.
 *
 * `serverName` names the process in the error. It defaults to `'preview'`,
 * which keeps the existing preview wording; the snake capture script passes
 * `'dev'` because it runs the Vite dev server.
 */
export async function assertPortAvailable(
  port,
  host = '127.0.0.1',
  { serverName = 'preview' } = {},
) {
  const reason = await new Promise((resolve) => {
    const probe = createServer();
    probe.unref();
    probe.once('error', (error) => resolve(error));
    probe.listen({ port, host, exclusive: true }, () => {
      probe.close((error) => resolve(error ?? null));
    });
  });
  if (reason === null) {
    return;
  }

  const detail =
    reason.code === 'EADDRINUSE'
      ? 'the port is already in use'
      : reason.code === 'EACCES'
        ? 'permission to bind the port was denied'
        : reason.message;
  const nextPort = port + 1;
  const example =
    Number.isInteger(nextPort) && nextPort >= 1 && nextPort <= 65535
      ? ` (for example PREVIEW_PORT=${nextPort})`
      : ' in the valid range 1..65535';
  throw new Error(
    `Cannot start the ${serverName} server on ${host}:${port}: ${detail}. ` +
      `Set PREVIEW_PORT to a free port${example} ` +
      `or stop the server that owns ${port}.`,
    { cause: reason },
  );
}
