import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  collectPrecacheEntries,
  computeCacheName,
} from '../../scripts/lib/pwa-build.mjs';
import type { PwaBuildInfo } from '../../scripts/lib/pwa-build.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'scripts', 'check-pwa.mjs');

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'check-pwa-'));
  tempDirs.push(dir);
  return dir;
}

/**
 * Files of a realistic dist fixture. The map, the dotfile and `robots.txt`
 * are outside the precache contract, so a consistent fixture also proves the
 * checker does not report them as drift.
 */
const DEFAULT_FILES: Record<string, string> = {
  'index.html': '<!doctype html><title>Arcade</title>',
  'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  'manifest.webmanifest': '{"name":"Arcade"}',
  'assets/index-abc123.js': 'console.log("shell");',
  'assets/index-abc123.js.map': '{"version":3}',
  'assets/.hidden': 'ignored',
  'games/snake/index-def456.js': 'export const snake = 1;',
  'icons/icon-192.svg': '<svg></svg>',
  'robots.txt': 'User-agent: *',
};

interface Fixture {
  /** Directory that contains `dist/`, used when the CLI runs from its root. */
  root: string;
  dist: string;
  cacheName: string;
}

function writeFixtureFile(dist: string, relativePath: string, contents: string): void {
  const path = join(dist, ...relativePath.split('/'));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

function serviceWorkerSource(cacheName: string, precache: string[]): string {
  return [
    `const CACHE_NAME = ${JSON.stringify(cacheName)};`,
    `const PRECACHE = ${JSON.stringify(precache)};`,
    "self.addEventListener('install', () => {});",
    '',
  ].join('\n');
}

/**
 * Build a consistent `dist/` fixture: the manifest and worker are derived from
 * the library, exactly like the generator would write them.
 */
function createFixture(files: Record<string, string> = DEFAULT_FILES): Fixture {
  const root = makeTempDir();
  const dist = join(root, 'dist');
  for (const [relativePath, contents] of Object.entries(files)) {
    writeFixtureFile(dist, relativePath, contents);
  }

  const entries = collectPrecacheEntries(dist);
  const precache = entries.map((entry) => entry.url);
  const cacheName = computeCacheName(entries);

  writeManifest(dist, { version: 1, cacheName, precache, fileCount: precache.length });
  writeServiceWorker(dist, serviceWorkerSource(cacheName, precache));

  return { root, dist, cacheName };
}

function readManifest(dist: string): PwaBuildInfo {
  return JSON.parse(readFileSync(join(dist, 'pwa-build.json'), 'utf8')) as PwaBuildInfo;
}

function writeManifest(dist: string, manifest: unknown): void {
  writeFileSync(join(dist, 'pwa-build.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

function writeServiceWorker(dist: string, source: string): void {
  writeFileSync(join(dist, 'sw.js'), source);
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCheck(args: string[], cwd: string = ROOT): CliResult {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
  });
  expect(result.error, String(result.error)).toBeUndefined();
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function runDistCheck(fixture: Fixture): CliResult {
  return runCheck(['--dist', fixture.dist]);
}

/** Every validation failure shares the same exit code and stderr-only contract. */
function expectCliFailure(result: CliResult): void {
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain('PWA check failed');
}

describe('check-pwa CLI', () => {
  it('prints PWA check OK and exits 0 when the artifacts agree', () => {
    const fixture = createFixture();
    const result = runDistCheck(fixture);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('PWA check OK\n');
    expect(result.stderr).toBe('');
  });

  it('checks ./dist by default, relative to the current directory', () => {
    const fixture = createFixture();
    const result = runCheck([], fixture.root);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('PWA check OK\n');
  });

  it('does not flag content changes that are reflected in the regenerated manifest', () => {
    const fixture = createFixture();
    writeFixtureFile(fixture.dist, 'assets/index-abc123.js', 'console.log("updated");');

    const entries = collectPrecacheEntries(fixture.dist);
    const precache = entries.map((entry) => entry.url);
    const cacheName = computeCacheName(entries);
    writeManifest(fixture.dist, { version: 1, cacheName, precache, fileCount: precache.length });
    writeServiceWorker(fixture.dist, serviceWorkerSource(cacheName, precache));

    const result = runDistCheck(fixture);
    expect(result.status).toBe(0);
  });
});

describe('check-pwa precache drift', () => {
  it('rejects a precache entry that is not in the current dist', () => {
    const fixture = createFixture();
    const manifest = readManifest(fixture.dist);
    manifest.precache = [...manifest.precache, '/stale.js'].sort();
    manifest.fileCount = manifest.precache.length;
    writeManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('/stale.js');
    expect(result.stderr).toContain('not in the current dist scan');
  });

  it('rejects a precache list that is missing a file from the current dist', () => {
    const fixture = createFixture();
    const missingUrl = '/assets/index-abc123.js';
    const manifest = readManifest(fixture.dist);
    manifest.precache = manifest.precache.filter((url) => url !== missingUrl);
    manifest.fileCount = manifest.precache.length;
    writeManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain(missingUrl);
    expect(result.stderr).toContain('missing');
  });

  it('rejects a different URL that replaces an expected one', () => {
    const fixture = createFixture();
    const manifest = readManifest(fixture.dist);
    manifest.precache = manifest.precache
      .map((url) => (url === '/favicon.svg' ? '/favicon.png' : url))
      .sort();
    writeManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('/favicon.svg');
    expect(result.stderr).toContain('/favicon.png');
    expect(result.stderr).toContain('missing');
    expect(result.stderr).toContain('not in the current dist scan');
  });

  it('rejects an unsorted precache list even when the set matches', () => {
    const fixture = createFixture();
    const manifest = readManifest(fixture.dist);
    expect(manifest.precache.length).toBeGreaterThan(1);
    manifest.precache = [...manifest.precache].reverse();
    writeManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('not sorted');
  });

  it('rejects a duplicated precache URL', () => {
    const fixture = createFixture();
    const manifest = readManifest(fixture.dist);
    const first = manifest.precache[0] ?? '/index.html';
    manifest.precache = [first, ...manifest.precache];
    manifest.fileCount = manifest.precache.length;
    writeManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain(first);
    expect(result.stderr).toContain('more than once');
  });
});

describe('check-pwa manifest fields', () => {
  it('rejects a fileCount that does not match the precache list', () => {
    const fixture = createFixture();
    const manifest = readManifest(fixture.dist);
    const expectedFileCount = manifest.precache.length + 1;
    manifest.fileCount = expectedFileCount;
    writeManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain(
      `fileCount is ${expectedFileCount}, but precache has ${manifest.precache.length} entries`,
    );
  });

  it('rejects a cacheName that does not match the current dist', () => {
    const fixture = createFixture();
    const manifest = readManifest(fixture.dist);
    manifest.cacheName = 'playground-arcade-000000000000';
    writeManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('cacheName');
    expect(result.stderr).toContain(fixture.cacheName);
  });

  it('rejects a stale cacheName after a precached file changes', () => {
    const fixture = createFixture();
    writeFixtureFile(fixture.dist, 'games/snake/index-def456.js', 'export const snake = 2;');

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('cacheName');
    expect(result.stderr).toContain('current dist scan computes');
  });

  it('rejects a manifest that is not valid JSON', () => {
    const fixture = createFixture();
    writeFileSync(join(fixture.dist, 'pwa-build.json'), '{"version": 1,');

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('pwa-build.json');
    expect(result.stderr).toContain('invalid JSON');
  });
});

describe('check-pwa generated service worker', () => {
  it('rejects an unreplaced __PWA_ placeholder in sw.js', () => {
    const fixture = createFixture();
    writeServiceWorker(
      fixture.dist,
      "const CACHE_NAME = '__PWA_CACHE_NAME__';\nconst PRECACHE = ['__PWA_PRECACHE__'];\n",
    );

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('sw.js');
    expect(result.stderr).toContain('__PWA_CACHE_NAME__');
    expect(result.stderr).toContain('__PWA_PRECACHE__');
  });

  it('reports manifest drift and a service worker placeholder together', () => {
    const fixture = createFixture();
    const manifest = readManifest(fixture.dist);
    manifest.cacheName = 'playground-arcade-000000000000';
    writeManifest(fixture.dist, manifest);
    writeServiceWorker(fixture.dist, "const CACHE_NAME = '__PWA_CACHE_NAME__';\n");

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('cacheName');
    expect(result.stderr).toContain('__PWA_CACHE_NAME__');
  });
});

describe('check-pwa corrupt manifest shape', () => {
  it('rejects a non-object manifest payload', () => {
    const fixture = createFixture();
    writeManifest(fixture.dist, ['not', 'an', 'object']);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('pwa-build.json: expected a JSON object');
  });

  it('rejects non-string precache entries', () => {
    const fixture = createFixture();
    const manifest = readManifest(fixture.dist);
    writeManifest(fixture.dist, { ...manifest, precache: ['/index.html', 42] });

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('precache must only contain URL strings');
  });

  it('rejects a non-integer fileCount', () => {
    const fixture = createFixture();
    const manifest = readManifest(fixture.dist);
    writeManifest(fixture.dist, { ...manifest, fileCount: 1.5 });

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('fileCount must be an integer');
  });

  it('rejects a non-string cacheName', () => {
    const fixture = createFixture();
    const manifest = readManifest(fixture.dist);
    writeManifest(fixture.dist, { ...manifest, cacheName: null });

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('cacheName must be a string');
  });
});

describe('check-pwa missing artifacts', () => {
  it('rejects a dist without pwa-build.json', () => {
    const fixture = createFixture();
    rmSync(join(fixture.dist, 'pwa-build.json'));

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('pwa-build.json');
    expect(result.stderr).toContain('missing');
  });

  it('rejects a dist without sw.js', () => {
    const fixture = createFixture();
    rmSync(join(fixture.dist, 'sw.js'));

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('sw.js');
    expect(result.stderr).toContain('missing');
  });

  it('rejects a missing dist directory', () => {
    const root = makeTempDir();
    const result = runCheck(['--dist', join(root, 'missing')]);

    expectCliFailure(result);
    expect(result.stderr).toContain('cannot scan');
  });
});

describe('check-pwa arguments', () => {
  it('rejects an unknown option with the usage text', () => {
    const result = runCheck(['--bogus']);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('unknown option: --bogus');
    expect(result.stderr).toContain('Usage:');
  });

  it('rejects --dist without a value', () => {
    const result = runCheck(['--dist']);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('--dist needs a directory path');
  });

  it('rejects a --dist value that looks like an option', () => {
    const result = runCheck(['--dist', '-h']);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('--dist needs a directory path');
  });

  it('does not mistake -h for a --dist value', () => {
    const result = runCheck(['-h']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage:');
    expect(result.stderr).toBe('');
  });

  it('supports the --dist=<dir> form', () => {
    const fixture = createFixture();
    const result = runCheck([`--dist=${fixture.dist}`]);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('PWA check OK\n');
  });

  it('prints help and exits 0', () => {
    const result = runCheck(['--help']);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage:');
    expect(result.stdout).toContain('--dist');
    expect(result.stderr).toBe('');
  });
});
