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
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  collectPrecacheEntries,
  computeCacheName,
} from '../../scripts/lib/pwa-build.mjs';
import type { PwaBuildInfo } from '../../scripts/lib/pwa-build.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'scripts', 'check-pwa.mjs');

/**
 * Explicit budget for every CLI contract case in this file.
 *
 * `runCheck` spawns the real Node CLI with its own 30s timeout. On a host
 * running several container CI jobs at once those spawns can exceed Vitest's
 * 5000ms default even when the script exits normally. The case budget stays
 * above the subprocess timeout so a genuinely hung child reports its own
 * failure instead of an opaque "Test timed out", and the file-level default
 * covers every CLI case. Assertions, case counts and the child timeout are
 * unchanged.
 */
const CHECK_PWA_TEST_TIMEOUT_MS = 60_000;
vi.setConfig({ testTimeout: CHECK_PWA_TEST_TIMEOUT_MS });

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
 * The installable shell of a realistic dist fixture. The manifest, the three
 * icons (real PNG bytes copied from the repository) and the index wiring must
 * all be present, so a consistent fixture also proves the checker accepts the
 * shipped shell.
 */
const SHELL_ICON_BYTES: Record<string, Buffer> = {
  'icons/icon-192.png': readFileSync(join(ROOT, 'public', 'icons', 'icon-192.png')),
  'icons/icon-512.png': readFileSync(join(ROOT, 'public', 'icons', 'icon-512.png')),
  'icons/icon-512-maskable.png': readFileSync(
    join(ROOT, 'public', 'icons', 'icon-512-maskable.png'),
  ),
};

/** First eight bytes of every PNG file. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Copy a real shell icon and rewrite the IHDR width / height only. The CRC is
 * left stale on purpose: the checker reads the header fields, not chunk CRCs.
 */
function pngWithIhdrSize(source: Buffer, width: number, height: number): Buffer {
  const png = Buffer.from(source);
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  return png;
}

const DEFAULT_SHELL_MANIFEST = {
  name: 'Playground Arcade',
  short_name: 'Playground',
  description: 'Installable shell fixture.',
  lang: 'zh-CN',
  start_url: './',
  scope: './',
  display: 'standalone',
  background_color: '#070b14',
  theme_color: '#070b14',
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    {
      src: 'icons/icon-512-maskable.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
};

const SHELL_INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="apple-touch-icon" href="/icons/icon-192.png" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <title>Arcade</title>
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>
`;

const SHELL_PWA_SOURCE = "navigator.serviceWorker.register('./sw.js');\n";

/**
 * Files of a realistic dist fixture. The map, the dotfile and `robots.txt`
 * are outside the precache contract, so a consistent fixture also proves the
 * checker does not report them as drift.
 */
const DEFAULT_FILES: Record<string, string | Buffer> = {
  'index.html': SHELL_INDEX_HTML,
  'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  'manifest.webmanifest': `${JSON.stringify(DEFAULT_SHELL_MANIFEST, null, 2)}\n`,
  ...SHELL_ICON_BYTES,
  'assets/index-abc123.js': 'console.log("shell");',
  'assets/index-abc123.js.map': '{"version":3}',
  'assets/.hidden': 'ignored',
  'games/snake/index-def456.js': 'export const snake = 1;',
  'robots.txt': 'User-agent: *',
};

interface Fixture {
  /** Directory that contains `dist/`, used when the CLI runs from its root. */
  root: string;
  dist: string;
  cacheName: string;
  /** Deployment base the fixture was built for. */
  basePath: string;
}

function writeFixtureFile(
  baseDir: string,
  relativePath: string,
  contents: string | Buffer,
): void {
  const path = join(baseDir, ...relativePath.split('/'));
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

interface FixtureOptions {
  /** Deployment base to build and check; defaults to the site root. */
  basePath?: string;
}

/**
 * Build a consistent `dist/` fixture: the manifest and worker are derived from
 * the library, exactly like the generator would write them, at the requested
 * deployment base.
 */
function createFixture(
  files: Record<string, string | Buffer> = DEFAULT_FILES,
  options: FixtureOptions = {},
): Fixture {
  const basePath = options.basePath ?? '/';
  const root = makeTempDir();
  const dist = join(root, 'dist');
  for (const [relativePath, contents] of Object.entries(files)) {
    writeFixtureFile(dist, relativePath, contents);
  }

  // `check:pwa` reads the registration source from its working directory, so
  // a fixture rooted here stays self-contained.
  writeFixtureFile(root, 'src/app/pwa.ts', SHELL_PWA_SOURCE);

  const entries = collectPrecacheEntries(dist, { basePath });
  const precache = entries.map((entry) => entry.url);
  const cacheName = computeCacheName(entries);

  writeManifest(dist, { version: 1, cacheName, precache, fileCount: precache.length });
  writeServiceWorker(dist, serviceWorkerSource(cacheName, precache));

  return { root, dist, cacheName, basePath };
}

function readManifest(dist: string): PwaBuildInfo {
  return JSON.parse(readFileSync(join(dist, 'pwa-build.json'), 'utf8')) as PwaBuildInfo;
}

function writeManifest(dist: string, manifest: unknown): void {
  writeFileSync(join(dist, 'pwa-build.json'), `${JSON.stringify(manifest, null, 2)}\n`);
}

function readWebManifest(dist: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(dist, 'manifest.webmanifest'), 'utf8'),
  ) as Record<string, unknown>;
}

function writeWebManifest(dist: string, manifest: unknown): void {
  writeFileSync(
    join(dist, 'manifest.webmanifest'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
}

/** One icon entry of a fixture manifest, failing loudly when the fixture drifts. */
function findManifestIcon(
  manifest: Record<string, unknown>,
  src: string,
): Record<string, unknown> {
  const icons = manifest.icons;
  if (!Array.isArray(icons)) {
    throw new Error('fixture manifest icons must be an array');
  }
  const icon = (icons as Array<Record<string, unknown>>).find((entry) => entry.src === src);
  if (icon === undefined) {
    throw new Error(`fixture manifest has no ${src} icon`);
  }
  return icon;
}

function writeServiceWorker(dist: string, source: string): void {
  writeFileSync(join(dist, 'sw.js'), source);
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCheck(
  args: string[],
  cwd: string = ROOT,
  env: NodeJS.ProcessEnv = process.env,
): CliResult {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    env,
  });
  expect(result.error, String(result.error)).toBeUndefined();
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function runDistCheck(fixture: Fixture): CliResult {
  return runCheck(['--dist', fixture.dist, '--base', fixture.basePath]);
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

/** One manifest install field and the failure its mutation must produce. */
interface ShellManifestFieldCase {
  field: string;
  value: unknown;
  expected: string;
}

/** Each install field must reject a manifest that drifts from the shell. */
const SHELL_MANIFEST_FIELD_CASES: readonly ShellManifestFieldCase[] = [
  { field: 'name', value: '', expected: 'name must be a non-empty string' },
  { field: 'description', value: '', expected: 'description must be a non-empty string' },
  { field: 'lang', value: 'en-US', expected: 'lang must be "zh-CN"' },
  { field: 'background_color', value: '#000000', expected: 'background_color must be "#070b14"' },
  { field: 'theme_color', value: '#ffffff', expected: 'theme_color must be "#070b14"' },
];

describe('check-pwa installable manifest', () => {
  it('rejects a dist without manifest.webmanifest', () => {
    const fixture = createFixture();
    rmSync(join(fixture.dist, 'manifest.webmanifest'));

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('manifest.webmanifest');
    expect(result.stderr).toContain('missing');
  });

  it('rejects a manifest that is not valid JSON', () => {
    const fixture = createFixture();
    writeFileSync(join(fixture.dist, 'manifest.webmanifest'), '{"name": "Arcade",');

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('manifest.webmanifest: invalid JSON');
  });

  it('rejects a manifest with a missing required short_name', () => {
    const fixture = createFixture();
    const manifest = readWebManifest(fixture.dist);
    manifest.short_name = '';
    writeWebManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('short_name must be a non-empty string');
  });

  it('rejects a manifest with a wrong fixed field', () => {
    const fixture = createFixture();
    const manifest = readWebManifest(fixture.dist);
    manifest.display = 'browser';
    writeWebManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('display must be "standalone"');
  });

  it('rejects a manifest without the maskable 512 icon', () => {
    const fixture = createFixture();
    const manifest = readWebManifest(fixture.dist);
    const icons = manifest.icons as Array<Record<string, unknown>>;
    manifest.icons = icons.filter((icon) => icon.purpose !== 'maskable');
    writeWebManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('missing the 512x512 "maskable" icon');
  });

  it.each(SHELL_MANIFEST_FIELD_CASES)(
    'rejects a manifest whose $field does not match the shell contract',
    ({ field, value, expected }) => {
      const fixture = createFixture();
      const manifest = readWebManifest(fixture.dist);
      manifest[field] = value;
      writeWebManifest(fixture.dist, manifest);

      const result = runDistCheck(fixture);

      expectCliFailure(result);
      expect(result.stderr).toContain(`manifest.webmanifest: ${expected}`);
    },
  );

  it.each(['start_url', 'scope'] as const)(
    'rejects a %s that does not resolve to the deployment base',
    (field) => {
      const fixture = createFixture();
      const manifest = readWebManifest(fixture.dist);
      manifest[field] = '/index.html';
      writeWebManifest(fixture.dist, manifest);

      const result = runDistCheck(fixture);

      expectCliFailure(result);
      expect(result.stderr).toContain(
        `${field} "/index.html" resolves to "/index.html", expected the Pages base "/"`,
      );
    },
  );

  it('rejects an icon whose manifest sizes do not match the shell contract', () => {
    const fixture = createFixture();
    const manifest = readWebManifest(fixture.dist);
    findManifestIcon(manifest, 'icons/icon-192.png').sizes = '512x512';
    writeWebManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('missing the 192x192 "any" icon');
  });

  it('rejects an icon whose manifest type is not image/png', () => {
    const fixture = createFixture();
    const manifest = readWebManifest(fixture.dist);
    findManifestIcon(manifest, 'icons/icon-192.png').type = 'image/svg+xml';
    writeWebManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('missing the 192x192 "any" icon');
  });

  it('rejects a maskable icon whose manifest purpose omits maskable', () => {
    const fixture = createFixture();
    const manifest = readWebManifest(fixture.dist);
    findManifestIcon(manifest, 'icons/icon-512-maskable.png').purpose = 'any';
    writeWebManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('missing the 512x512 "maskable" icon');
  });
});

describe('check-pwa corrupt web manifest shape', () => {
  it('rejects a manifest payload that is not a JSON object', () => {
    const fixture = createFixture();
    writeWebManifest(fixture.dist, ['not', 'an', 'object']);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('manifest.webmanifest: expected a JSON object');
  });

  it('rejects a manifest whose icons field is not an array', () => {
    const fixture = createFixture();
    const manifest = readWebManifest(fixture.dist);
    manifest.icons = 'not-an-array';
    writeWebManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('manifest.webmanifest: icons must be an array');
  });
});

describe('check-pwa shell icons', () => {
  it('rejects a dist without a declared icon file', () => {
    const fixture = createFixture();
    rmSync(join(fixture.dist, 'icons', 'icon-192.png'));

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('icons/icon-192.png');
    expect(result.stderr).toContain('missing');
  });

  it('rejects an icon whose IHDR size does not match its name', () => {
    const fixture = createFixture();
    writeFileSync(
      join(fixture.dist, 'icons', 'icon-192.png'),
      readFileSync(join(ROOT, 'public', 'icons', 'icon-512.png')),
    );

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('icons/icon-192.png');
    expect(result.stderr).toContain('IHDR is 512x512, expected 192x192');
  });

  it('rejects an icon whose IHDR height alone does not match its name', () => {
    const fixture = createFixture();
    writeFileSync(
      join(fixture.dist, 'icons', 'icon-192.png'),
      pngWithIhdrSize(readFileSync(join(ROOT, 'public', 'icons', 'icon-192.png')), 192, 512),
    );

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('icons/icon-192.png');
    expect(result.stderr).toContain('IHDR is 192x512, expected 192x192');
  });

  it('rejects an icon without a PNG signature', () => {
    const fixture = createFixture();
    writeFileSync(join(fixture.dist, 'icons', 'icon-512.png'), Buffer.alloc(64));

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('icons/icon-512.png');
    expect(result.stderr).toContain('invalid PNG signature');
  });

  it('rejects an icon file shorter than a PNG header', () => {
    const fixture = createFixture();
    writeFileSync(join(fixture.dist, 'icons', 'icon-512.png'), Buffer.alloc(16));

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('icons/icon-512.png');
    expect(result.stderr).toContain('is not a PNG (16 bytes)');
  });

  it('rejects a PNG without an IHDR chunk', () => {
    const fixture = createFixture();
    writeFileSync(
      join(fixture.dist, 'icons', 'icon-512.png'),
      Buffer.concat([PNG_SIGNATURE, Buffer.alloc(16)]),
    );

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('icons/icon-512.png');
    expect(result.stderr).toContain('missing IHDR chunk');
  });
});

describe('check-pwa shell index wiring', () => {
  it('rejects index.html without a manifest link', () => {
    const fixture = createFixture();
    writeFixtureFile(
      fixture.dist,
      'index.html',
      SHELL_INDEX_HTML.replace(
        '    <link rel="manifest" href="/manifest.webmanifest" />\n',
        '',
      ),
    );

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('index.html: missing <link rel="manifest">');
  });

  it('rejects index.html without an apple-touch-icon link', () => {
    const fixture = createFixture();
    writeFixtureFile(
      fixture.dist,
      'index.html',
      SHELL_INDEX_HTML.replace(
        '    <link rel="apple-touch-icon" href="/icons/icon-192.png" />\n',
        '',
      ),
    );

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('index.html: missing <link rel="apple-touch-icon">');
  });

  it('rejects index.html without the capable meta tag', () => {
    const fixture = createFixture();
    writeFixtureFile(
      fixture.dist,
      'index.html',
      SHELL_INDEX_HTML.replace(
        '    <meta name="apple-mobile-web-app-capable" content="yes" />\n',
        '',
      ),
    );

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain(
      'index.html: missing <meta name="apple-mobile-web-app-capable">',
    );
  });

  it('rejects index.html without the status-bar meta tag', () => {
    const fixture = createFixture();
    writeFixtureFile(
      fixture.dist,
      'index.html',
      SHELL_INDEX_HTML.replace(
        '    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />\n',
        '',
      ),
    );

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain(
      'index.html: missing <meta name="apple-mobile-web-app-status-bar-style">',
    );
  });

  it('rejects a dist without index.html', () => {
    const fixture = createFixture();
    rmSync(join(fixture.dist, 'index.html'));

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('index.html is missing');
  });

  it('reports a missing index.html together with other shell failures', () => {
    const fixture = createFixture();
    rmSync(join(fixture.dist, 'index.html'));
    const manifest = readManifest(fixture.dist);
    manifest.cacheName = 'playground-arcade-000000000000';
    writeManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('index.html is missing');
    expect(result.stderr).toContain('cacheName');
  });
});

describe('check-pwa registration source', () => {
  it('rejects a registration source that registers another path', () => {
    const fixture = createFixture();
    writeFixtureFile(
      fixture.root,
      'src/app/pwa.ts',
      "navigator.serviceWorker.register('/sw-v2.js');\n",
    );

    const result = runCheck([], fixture.root);

    expectCliFailure(result);
    expect(result.stderr).toContain('src/app/pwa.ts');
    expect(result.stderr).toContain('/sw-v2.js');
    expect(result.stderr).toContain('expected "/sw.js"');
  });

  it('rejects a registration path that is not a string literal', () => {
    const fixture = createFixture();
    writeFixtureFile(
      fixture.root,
      'src/app/pwa.ts',
      'const swPath = "/sw.js";\nnavigator.serviceWorker.register(swPath);\n',
    );

    const result = runCheck([], fixture.root);

    expectCliFailure(result);
    expect(result.stderr).toContain(
      'src/app/pwa.ts: service worker registration must pass a string literal path',
    );
  });

  it('rejects a registration source without a register call', () => {
    const fixture = createFixture();
    writeFixtureFile(fixture.root, 'src/app/pwa.ts', 'export const noop = 1;\n');

    const result = runCheck([], fixture.root);

    expectCliFailure(result);
    expect(result.stderr).toContain(
      'src/app/pwa.ts: does not call navigator.serviceWorker.register() for the service worker',
    );
  });

  it('rejects a missing registration source', () => {
    const fixture = createFixture();
    rmSync(join(fixture.root, 'src', 'app', 'pwa.ts'));

    const result = runCheck([], fixture.root);

    expectCliFailure(result);
    expect(result.stderr).toContain('src/app/pwa.ts');
    expect(result.stderr).toContain('missing');
  });

  it.each([
    'https://evil.example/playground/sw.js',
    '//evil.example/playground/sw.js',
  ])('rejects an off-site registration path %s', (value) => {
    const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
    writeFixtureFile(
      fixture.root,
      'src/app/pwa.ts',
      `navigator.serviceWorker.register('${value}');\n`,
    );

    const result = runCheck(['--base', fixture.basePath], fixture.root);

    expectCliFailure(result);
    expect(result.stderr).toContain(`registration path "${value}"`);
    expect(result.stderr).toContain('is an off-site URL');
    expect(result.stderr).toContain('origin "https://evil.example"');
  });

  it.each([
    'https:evil.example/playground/sw.js',
    'https:/evil.example/playground/sw.js',
  ])('rejects a scheme-only off-site registration path %s', (value) => {
    const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
    writeFixtureFile(
      fixture.root,
      'src/app/pwa.ts',
      `navigator.serviceWorker.register('${value}');\n`,
    );

    const result = runCheck(['--base', fixture.basePath], fixture.root);

    expectCliFailure(result);
    expect(result.stderr).toContain(`registration path "${value}"`);
    expect(result.stderr).toContain(
      'is an off-site URL; the service worker must be registered within "/playground/"',
    );
    expect(result.stderr).not.toContain('pages.invalid');
    expect(result.stderr).not.toContain('origin "');
  });
});

describe('check-pwa deployment base', () => {
  it('accepts a /playground/ build whose manifest, icons, worker and registration are base aware', () => {
    const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
    const result = runDistCheck(fixture);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('PWA check OK\n');
    expect(result.stderr).toBe('');
  });

  it('keeps every /playground/ precache entry inside the base and backed by a real file', () => {
    const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
    const manifest = readManifest(fixture.dist);

    expect(manifest.precache.length).toBeGreaterThan(0);
    for (const url of manifest.precache) {
      expect(url.startsWith('/playground/')).toBe(true);
      const relative = url.slice('/playground/'.length);
      expect(readFileSync(join(fixture.dist, ...relative.split('/'))).length).toBeGreaterThan(0);
    }
  });

  it('rejects a root-absolute precache entry outside the /playground/ base', () => {
    const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
    const manifest = readManifest(fixture.dist);
    manifest.precache = [...manifest.precache, '/index.html'];
    manifest.fileCount = manifest.precache.length;
    writeManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('/index.html');
    expect(result.stderr).toContain('not in the current dist scan');
  });

  it('accepts a manifest icon declared with an explicit /playground/ absolute URL', () => {
    // The explicit base-absolute form is a legal manifest value, so the icon
    // must match by resolved path instead of by string equality with the
    // base-relative shell contract.
    const manifest = structuredClone(DEFAULT_SHELL_MANIFEST);
    findManifestIcon(manifest, 'icons/icon-192.png').src =
      '/playground/icons/icon-192.png';
    const fixture = createFixture(
      {
        ...DEFAULT_FILES,
        'manifest.webmanifest': `${JSON.stringify(manifest, null, 2)}\n`,
      },
      { basePath: '/playground/' },
    );

    const result = runDistCheck(fixture);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('PWA check OK\n');
    expect(result.stderr).toBe('');
  });

  it('rejects a root-absolute manifest icon outside the /playground/ base', () => {
    const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
    const manifest = readWebManifest(fixture.dist);
    findManifestIcon(manifest, 'icons/icon-192.png').src = '/icons/icon-192.png';
    writeWebManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('missing the 192x192 "any" icon');
    expect(result.stderr).toContain('icons/icon-192.png');
  });

  it('rejects a start_url that stays at the site root under /playground/', () => {
    const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
    const manifest = readWebManifest(fixture.dist);
    manifest.start_url = '/';
    writeWebManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('start_url "/" resolves to "/", outside the Pages base "/playground/"');
  });

  it('rejects a root-absolute service worker registration under /playground/', () => {
    const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
    writeFixtureFile(
      fixture.root,
      'src/app/pwa.ts',
      "navigator.serviceWorker.register('/sw.js');\n",
    );

    const result = runCheck(['--base', fixture.basePath], fixture.root);

    expectCliFailure(result);
    expect(result.stderr).toContain('src/app/pwa.ts');
    expect(result.stderr).toContain('expected "/playground/sw.js"');
  });

  it.each([
    ['start_url', 'https://evil.example/playground/'],
    ['start_url', '//evil.example/playground/'],
    ['scope', 'https://evil.example/playground/'],
    ['scope', '//evil.example/playground/'],
  ] as const)(
    'rejects an off-site %s value %s instead of trusting its pathname',
    (field, value) => {
      const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
      const manifest = readWebManifest(fixture.dist);
      manifest[field] = value;
      writeWebManifest(fixture.dist, manifest);

      const result = runDistCheck(fixture);

      expectCliFailure(result);
      expect(result.stderr).toContain(`${field} "${value}"`);
      expect(result.stderr).toContain('is an off-site URL');
      expect(result.stderr).toContain('origin "https://evil.example"');
    },
  );

  it.each([
    ['start_url', 'https:evil.example/playground/'],
    ['start_url', 'https:/evil.example/playground/'],
    ['scope', 'https:evil.example/playground/'],
    ['scope', 'https:/evil.example/playground/'],
  ] as const)(
    'rejects a scheme-only off-site %s value %s without inventing an origin',
    (field, value) => {
      const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
      const manifest = readWebManifest(fixture.dist);
      manifest[field] = value;
      writeWebManifest(fixture.dist, manifest);

      const result = runDistCheck(fixture);

      expectCliFailure(result);
      expect(result.stderr).toContain(`${field} "${value}"`);
      expect(result.stderr).toContain(
        'is an off-site URL; manifest URLs must be relative or root-relative within "/playground/"',
      );
      expect(result.stderr).not.toContain('pages.invalid');
      expect(result.stderr).not.toContain('origin "');
    },
  );

  it('rejects a cross-origin start_url at the site root too', () => {
    const fixture = createFixture();
    const manifest = readWebManifest(fixture.dist);
    manifest.start_url = 'https://evil.example/';
    writeWebManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain('start_url "https://evil.example/"');
    expect(result.stderr).toContain('is an off-site URL');
    expect(result.stderr).toContain('origin "https://evil.example"');
  });

  it.each(['https://evil.example', '//evil.example'])(
    'rejects cross-origin manifest icons from %s whose pathname matches the base',
    (prefix) => {
      const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
      const manifest = readWebManifest(fixture.dist);
      const icons = manifest.icons as Array<Record<string, unknown>>;
      const externalSources = icons.map(
        (icon) => `${prefix}/playground/${String(icon.src)}`,
      );
      icons.forEach((icon, index) => {
        icon.src = externalSources[index];
      });
      writeWebManifest(fixture.dist, manifest);

      const result = runDistCheck(fixture);

      expectCliFailure(result);
      externalSources.forEach((src, index) => {
        expect(result.stderr, src).toContain(`icons[${index}].src "${src}"`);
        expect(result.stderr, src).toContain('is an off-site URL');
        expect(result.stderr, src).toContain('origin "https://evil.example"');
      });
    },
  );

  it.each(['https:evil.example', 'https:/evil.example'])(
    'rejects scheme-only manifest icons from %s without inventing an origin',
    (prefix) => {
      const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
      const manifest = readWebManifest(fixture.dist);
      const icons = manifest.icons as Array<Record<string, unknown>>;
      const externalSources = icons.map(
        (icon) => `${prefix}/playground/${String(icon.src)}`,
      );
      icons.forEach((icon, index) => {
        icon.src = externalSources[index];
      });
      writeWebManifest(fixture.dist, manifest);

      const result = runDistCheck(fixture);

      expectCliFailure(result);
      externalSources.forEach((src, index) => {
        expect(result.stderr, src).toContain(`icons[${index}].src "${src}"`);
        expect(result.stderr, src).toContain(
          'is an off-site URL; manifest URLs must be relative or root-relative within "/playground/"',
        );
      });
      expect(result.stderr).not.toContain('pages.invalid');
      expect(result.stderr).not.toContain('origin "');
    },
  );

  it('rejects an extra icon outside the /playground/ base', () => {
    const fixture = createFixture(DEFAULT_FILES, { basePath: '/playground/' });
    const manifest = readWebManifest(fixture.dist);
    const icons = manifest.icons as Array<Record<string, unknown>>;
    icons.push({ src: '/icons/icon-32.png', sizes: '32x32', type: 'image/png', purpose: 'any' });
    writeWebManifest(fixture.dist, manifest);

    const result = runDistCheck(fixture);

    expectCliFailure(result);
    expect(result.stderr).toContain(
      'icons[3].src "/icons/icon-32.png" resolves to "/icons/icon-32.png", outside the Pages base "/playground/"',
    );
  });

  it('accepts root-relative manifest fields and registration under /playground/', () => {
    // Build the manifest before the fixture so its precached content and
    // cacheName stay in agreement with the generated pwa-build.json.
    const manifest = structuredClone(DEFAULT_SHELL_MANIFEST);
    manifest.start_url = '/playground/';
    manifest.scope = '/playground/';
    const fixture = createFixture(
      {
        ...DEFAULT_FILES,
        'manifest.webmanifest': `${JSON.stringify(manifest, null, 2)}\n`,
      },
      { basePath: '/playground/' },
    );
    writeFixtureFile(
      fixture.root,
      'src/app/pwa.ts',
      "navigator.serviceWorker.register('/playground/sw.js');\n",
    );

    const result = runCheck(
      ['--dist', fixture.dist, '--base', fixture.basePath],
      fixture.root,
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('PWA check OK\n');
    expect(result.stderr).toBe('');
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

  it('rejects a --base value that escapes the deployment path', () => {
    const fixture = createFixture();
    const result = runCheck(['--dist', fixture.dist, '--base', 'https://example.com/']);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('PWA check failed');
    expect(result.stderr).toContain('Usage:');
  });

  it('rejects an invalid PAGES_BASE_PATH without a stack trace', () => {
    const fixture = createFixture();
    const result = runCheck(['--dist', fixture.dist], ROOT, {
      ...process.env,
      PAGES_BASE_PATH: 'https://example.com/',
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('PWA check failed');
    expect(result.stderr).not.toMatch(/\n\s+at /);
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
