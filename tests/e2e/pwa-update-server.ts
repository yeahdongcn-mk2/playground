/**
 * Test-only static server and second-version fixture for the shell update
 * prompt e2e (Issue #2111).
 *
 * The fixture serves the real production `dist/` build as version 1. Version 2
 * is a copy of that same build with one extra precached marker asset, rendered
 * through the real `scripts/generate-pwa.mjs` generator, so the shipped
 * service-worker template and cache-name contract produce a genuinely waiting
 * second worker. Nothing here changes production behavior or adds a runtime
 * dependency; the server listens on an ephemeral loopback port so each case
 * owns its origin and service-worker registration.
 */
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST_DIR = join(ROOT, 'dist');

/** Dist-relative marker that only the second version precaches. */
export const SECOND_VERSION_MARKER = 'assets/pwa-update-v2-marker.txt';
const SECOND_VERSION_MARKER_BODY = 'pwa-update-e2e-second-version\n';

/** The two served builds of the production output. */
export type PwaFixtureVersion = 'v1' | 'v2';

interface PwaBuildInfo {
  readonly cacheName: string;
}

interface PreparedVersions {
  readonly v1Dir: string;
  readonly v2Dir: string;
  readonly v1CacheName: string;
  readonly v2CacheName: string;
}

/** A running static server that can switch between the two built versions. */
export interface PwaVersionServer {
  readonly baseUrl: string;
  readonly v1CacheName: string;
  readonly v2CacheName: string;
  setVersion(version: PwaFixtureVersion): void;
  close(): Promise<void>;
}

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function readBuildInfo(directory: string): PwaBuildInfo {
  const raw = readFileSync(join(directory, 'pwa-build.json'), 'utf8');
  const parsed: unknown = JSON.parse(raw);
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    typeof (parsed as { cacheName?: unknown }).cacheName !== 'string'
  ) {
    throw new Error(`pwa-build.json in ${directory} has no cacheName`);
  }
  return { cacheName: (parsed as { cacheName: string }).cacheName };
}

let preparedVersions: PreparedVersions | null = null;

function prepareVersions(): PreparedVersions {
  if (preparedVersions !== null) return preparedVersions;
  if (!existsSync(join(DIST_DIR, 'pwa-build.json')) || !existsSync(join(DIST_DIR, 'sw.js'))) {
    throw new Error(
      'pwa update e2e needs the production build in dist/; run `npm run build` first',
    );
  }

  const v2Dir = mkdtempSync(join(tmpdir(), 'playwright-pwa-update-'));
  try {
    cpSync(DIST_DIR, v2Dir, { recursive: true });
    mkdirSync(join(v2Dir, 'assets'), { recursive: true });
    writeFileSync(join(v2Dir, SECOND_VERSION_MARKER), SECOND_VERSION_MARKER_BODY);
    execFileSync(
      process.execPath,
      [join(ROOT, 'scripts', 'generate-pwa.mjs'), '--dist', v2Dir],
      { cwd: ROOT, stdio: 'pipe' },
    );
  } catch (error) {
    rmSync(v2Dir, { recursive: true, force: true });
    throw error;
  }

  const v1 = readBuildInfo(DIST_DIR);
  const v2 = readBuildInfo(v2Dir);
  if (v1.cacheName === v2.cacheName) {
    throw new Error('the second version fixture must produce a new cache name');
  }
  preparedVersions = {
    v1Dir: DIST_DIR,
    v2Dir,
    v1CacheName: v1.cacheName,
    v2CacheName: v2.cacheName,
  };
  process.once('exit', () => {
    rmSync(v2Dir, { recursive: true, force: true });
  });
  return preparedVersions;
}

function resolveRequestPath(rootDir: string, requestUrl: string): string | null {
  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(requestUrl, 'http://127.0.0.1').pathname);
  } catch {
    return null;
  }
  if (pathname.endsWith('/')) return join(rootDir, 'index.html');
  const relativePath = pathname.replace(/^\/+/u, '');
  const target = resolve(rootDir, relativePath);
  const prefix = rootDir.endsWith(sep) ? rootDir : `${rootDir}${sep}`;
  if (target !== rootDir && !target.startsWith(prefix)) return null;
  return target;
}

function sendNotFound(response: ServerResponse): void {
  response.writeHead(404, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': 9,
  });
  response.end('Not Found');
}

function handleRequest(
  versions: PreparedVersions,
  current: PwaFixtureVersion,
  request: IncomingMessage,
  response: ServerResponse,
): void {
  const method = request.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    response.writeHead(405, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': 18,
    });
    response.end('Method Not Allowed');
    return;
  }

  const rootDir = current === 'v1' ? versions.v1Dir : versions.v2Dir;
  const resolvedPath = resolveRequestPath(rootDir, request.url ?? '/');
  if (resolvedPath === null) {
    sendNotFound(response);
    return;
  }

  let filePath = resolvedPath;
  try {
    if (statSync(filePath).isDirectory()) filePath = join(filePath, 'index.html');
    if (!statSync(filePath).isFile()) {
      sendNotFound(response);
      return;
    }
    const body = readFileSync(filePath);
    response.writeHead(200, {
      'Content-Type': MIME_TYPES[extname(filePath)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Content-Length': body.byteLength,
    });
    response.end(method === 'HEAD' ? undefined : body);
  } catch {
    sendNotFound(response);
  }
}

/** Start the versioned static server on a fresh loopback port. */
export async function startPwaVersionServer(): Promise<PwaVersionServer> {
  const versions = prepareVersions();
  let current: PwaFixtureVersion = 'v1';
  const server = createServer((request, response) => {
    handleRequest(versions, current, request, response);
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    server.close();
    throw new Error('the pwa update fixture server did not bind a TCP port');
  }
  return {
    baseUrl: `http://127.0.0.1:${address.port}/`,
    v1CacheName: versions.v1CacheName,
    v2CacheName: versions.v2CacheName,
    setVersion(version) {
      current = version;
    },
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}
