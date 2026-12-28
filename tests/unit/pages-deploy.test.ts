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
  PAGES_BASE_PATH,
  PAGES_SITE_URL,
  PagesDeployError,
  checkPagesDist,
  resolvePagesBasePath,
  resolvePagesUrl,
} from '../../scripts/lib/pages-deploy.mjs';

/**
 * Contract tests for the `/playground/` deployment base (Issue #1049,
 * work0-t1) and the social preview deployment check (Issue #1060, work1-t3).
 * The fixtures live in `os.tmpdir()` so the cases never touch the repository's
 * own `dist/`. Every `checkPagesDist` case runs the library directly; the CLI
 * cases spawn `scripts/check-pages-build.mjs` to pin the 0 / 1 / 2 exit codes
 * for both the Pages base and the absolute social preview contract.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'scripts', 'check-pages-build.mjs');
const MODULE_PATH = join(ROOT, 'scripts', 'lib', 'pages-deploy.mjs');
const MODULE_SOURCE = readFileSync(MODULE_PATH, 'utf8');
/** The leading module JSDoc block, which ends before the first import. */
const MODULE_HEADER = MODULE_SOURCE.slice(0, MODULE_SOURCE.indexOf('*/') + 2);

/**
 * Explicit budget for every case in this file.
 *
 * The CLI cases spawn `scripts/check-pages-build.mjs` synchronously with a 30s
 * child-process timeout. On a host running several container CI jobs at once,
 * Node startup plus the Pages checks can exceed Vitest's 5000ms default even
 * when the CLI exits normally. The file-level budget stays above the
 * subprocess timeout; assertions, case counts and the spawnSync timeout are
 * unchanged.
 */
const PAGES_DEPLOY_TEST_TIMEOUT_MS = 60_000;
vi.setConfig({ testTimeout: PAGES_DEPLOY_TEST_TIMEOUT_MS });

const BASE = '/playground/';
const SOCIAL_PREVIEW_IMAGE_URL = `${PAGES_SITE_URL}social-preview.png`;

const tempDirs: string[] = [];

/**
 * A minimal PNG: the 8-byte signature, a 13-byte IHDR chunk header with the
 * given size and the five IHDR tail bytes. The CRC is left zero because the
 * deployment checker never validates it.
 */
function pngBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(8 + 8 + 13 + 4);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes[24] = 8; // bit depth
  bytes[25] = 6; // RGBA color type
  bytes[26] = 0; // compression
  bytes[27] = 0; // filter
  bytes[28] = 0; // interlace
  return bytes;
}

/** The head tags the absolute social preview contract requires. */
function socialMetaTags(): string {
  return `    <meta property="og:image" content="${SOCIAL_PREVIEW_IMAGE_URL}" />
    <meta property="og:url" content="${PAGES_SITE_URL}" />
    <meta name="twitter:image" content="${SOCIAL_PREVIEW_IMAGE_URL}" />
    <meta name="twitter:card" content="summary_large_image" />`;
}

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pages-deploy-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function writeFixtureFile(
  baseDir: string,
  relativePath: string,
  contents: string | Buffer,
): void {
  const path = join(baseDir, ...relativePath.split('/'));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

/**
 * A build fixture whose index, precache and manifest all live under
 * `<base>/…` and whose social preview tags and PNG satisfy the absolute URL
 * contract. `overrides` replaces files by dist-relative path; a test that
 * needs a missing file removes it with `rmSync`.
 */
const DEFAULT_INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
${socialMetaTags()}
    <link rel="manifest" href="manifest.webmanifest" />
    <link rel="icon" type="image/svg+xml" href="/playground/favicon.svg" />
    <link rel="stylesheet" href="assets/index-abc.css" />
    <title>Playground Arcade</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="assets/index-abc.js"></script>
  </body>
</html>
`;

const DEFAULT_MANIFEST = {
  name: 'Playground Arcade',
  short_name: 'Playground',
  start_url: '/playground/',
  scope: '/playground/',
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/playground/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
  ],
};

/**
 * A valid generated playbook page for one deployment base. It mirrors the
 * renderer's root-relative back link, an in-page fragment and a relative link
 * that stays inside the base when resolved from the nested document.
 */
function playbookHtml(basePath: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <title>玩法手册</title>
  </head>
  <body>
    <header class="playbook-header">
      <a class="playbook-back" href="${basePath}">← 返回街机厅</a>
      <h1>玩法手册</h1>
    </header>
    <main class="playbook-main">
      <nav class="playbook-toc" aria-label="目录">
        <a href="#chapter">章节</a>
      </nav>
      <section class="playbook-chapter" id="chapter">
        <a href="../index.html">返回首页</a>
        <a href="${basePath}playbook/">手册</a>
      </section>
    </main>
  </body>
</html>
`;
}

const DEFAULT_PWA_BUILD = {
  version: 1,
  cacheName: 'playground-arcade-abc123def456',
  precache: [
    '/playground/assets/index-abc.css',
    '/playground/assets/index-abc.js',
    '/playground/index.html',
    '/playground/manifest.webmanifest',
  ],
  fileCount: 4,
};

function manifestText(overrides: Record<string, unknown> = {}): string {
  return `${JSON.stringify({ ...DEFAULT_MANIFEST, ...overrides }, null, 2)}\n`;
}

function pwaBuildText(overrides: Record<string, unknown> = {}): string {
  return `${JSON.stringify({ ...DEFAULT_PWA_BUILD, ...overrides }, null, 2)}\n`;
}

function createBuildFixture(
  overrides: Record<string, string | Buffer> = {},
): string {
  const root = makeTempDir();
  const dist = join(root, 'dist');
  const files: Record<string, string | Buffer> = {
    'index.html': DEFAULT_INDEX_HTML,
    'manifest.webmanifest': manifestText(),
    'pwa-build.json': pwaBuildText(),
    'sw.js': "const CACHE_NAME = 'playground-arcade-abc123def456';\n",
    'assets/index-abc.js': 'console.log("shell");\n',
    'assets/index-abc.css': 'body { color: #fff; }\n',
    'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n',
    'icons/icon-192.png': 'fixture icon\n',
    'icons/icon-512.png': 'fixture icon\n',
    'social-preview.png': pngBytes(1200, 630),
    ...overrides,
  };
  for (const [relativePath, contents] of Object.entries(files)) {
    writeFixtureFile(dist, relativePath, contents);
  }
  return dist;
}

/** A fixture using the domain root as its base, for `basePath: '/'` cases. */
function createRootBaseFixture(): string {
  return createBuildFixture({
    'index.html': `<!doctype html>
<html lang="zh-CN">
  <head>
${socialMetaTags()}
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="stylesheet" href="/assets/index-abc.css" />
  </head>
  <body>
    <script type="module" src="/assets/index-abc.js"></script>
  </body>
</html>
`,
    'manifest.webmanifest': manifestText({
      start_url: '/',
      scope: '/',
      icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
    }),
    'pwa-build.json': pwaBuildText({
      precache: ['/assets/index-abc.css', '/assets/index-abc.js', '/index.html'],
      fileCount: 3,
    }),
  });
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(
  args: readonly string[],
  { cwd = ROOT, env = process.env }: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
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

/** Failures are reported on stderr with exit code 1 and no stdout. */
function expectCliValidationFailure(result: CliResult): void {
  expect(result.status).toBe(1);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain('Pages build check failed');
}

describe('Pages deployment constants', () => {
  it('publishes under the /playground/ base and the matching site URL', () => {
    expect(PAGES_BASE_PATH).toBe('/playground/');
    expect(PAGES_SITE_URL).toBe('https://yeahdongcn-mk2.github.io/playground/');
    expect(PAGES_SITE_URL.endsWith(PAGES_BASE_PATH)).toBe(true);
  });
});

describe('resolvePagesBasePath', () => {
  it('falls back to / when PAGES_BASE_PATH is missing or blank', () => {
    expect(resolvePagesBasePath({})).toBe('/');
    expect(resolvePagesBasePath({ PAGES_BASE_PATH: '' })).toBe('/');
    expect(resolvePagesBasePath({ PAGES_BASE_PATH: '   ' })).toBe('/');
  });

  it('adds the leading and trailing slash and trims the value', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['/playground/', '/playground/'],
      ['/playground', '/playground/'],
      ['playground', '/playground/'],
      ['playground/', '/playground/'],
      ['  /playground  ', '/playground/'],
      ['/games/', '/games/'],
      ['/', '/'],
    ];
    for (const [input, expected] of cases) {
      expect(resolvePagesBasePath({ PAGES_BASE_PATH: input }), input).toBe(expected);
    }
  });

  it('rejects absolute URLs, protocol-relative paths, queries, fragments and traversal', () => {
    const invalid = [
      'https://example.com/playground/',
      'http://example.com/',
      '//example.com/playground/',
      '/playground?x=1',
      '/playground#top',
      '/../',
      '../',
      '/playground/../games/',
      '/playground/%2e%2e/games/',
      '/playground/%2E%2E/games/',
      '/play ground/',
      '/playground//',
      '\\playground\\',
      '/playground/%zz/',
    ];
    for (const input of invalid) {
      expect(() => resolvePagesBasePath({ PAGES_BASE_PATH: input }), input).toThrow(
        PagesDeployError,
      );
    }
  });
});

describe('resolvePagesUrl', () => {
  it('keeps relative and root-relative references on the deployment origin', () => {
    const relative = resolvePagesUrl(BASE, 'assets/app.js');
    const rootRelative = resolvePagesUrl(BASE, '/playground/assets/app.js');

    expect(relative).toMatchObject({
      pathname: '/playground/assets/app.js',
      external: false,
    });
    expect(rootRelative).toMatchObject({
      pathname: '/playground/assets/app.js',
      external: false,
    });
    expect(relative.origin).toBe(rootRelative.origin);
  });

  it('keeps the off-site origin and flags absolute and protocol-relative references', () => {
    expect(resolvePagesUrl(BASE, 'https://evil.example/playground/')).toEqual({
      pathname: '/playground/',
      origin: 'https://evil.example',
      external: true,
    });
    expect(resolvePagesUrl(BASE, '//evil.example/playground/assets/app.js')).toEqual({
      pathname: '/playground/assets/app.js',
      origin: 'https://evil.example',
      external: true,
    });
    // WHATWG treats backslashes like slashes for special schemes, so this is
    // protocol-relative too.
    expect(resolvePagesUrl(BASE, '\\\\evil.example/playground/assets/app.js')).toEqual({
      pathname: '/playground/assets/app.js',
      origin: 'https://evil.example',
      external: true,
    });
    // TAB/newline stripping and leading C0 controls cannot hide the origin.
    expect(resolvePagesUrl(BASE, 'ht\ttps://evil.example/playground/')).toEqual({
      pathname: '/playground/',
      origin: 'https://evil.example',
      external: true,
    });
    expect(resolvePagesUrl(BASE, '\u0000//evil.example/playground/')).toEqual({
      pathname: '/playground/',
      origin: 'https://evil.example',
      external: true,
    });
    expect(resolvePagesUrl(BASE, '/\t/evil.example/playground/assets/app.js')).toEqual({
      pathname: '/playground/assets/app.js',
      origin: 'https://evil.example',
      external: true,
    });
    // A `data:` URI has no usable origin but is still not a path in the build.
    expect(resolvePagesUrl(BASE, 'data:text/plain,hi').external).toBe(true);
  });

  it('reports no printable origin for external references without a real origin', () => {
    // WHATWG resolves a scheme-only value with the base's own scheme as a
    // same-scheme relative reference, so it lands back on the internal origin;
    // the reference is still external and must not expose that origin.
    expect(resolvePagesUrl(BASE, 'https:evil.example/playground/')).toEqual({
      pathname: '/playground/evil.example/playground/',
      origin: '',
      external: true,
    });
    expect(resolvePagesUrl(BASE, 'https:/evil.example/playground/')).toEqual({
      pathname: '/evil.example/playground/',
      origin: '',
      external: true,
    });
    // Parser-normalized spellings reach the same path.
    expect(resolvePagesUrl(BASE, 'ht\ttps:evil.example/playground/')).toEqual({
      pathname: '/playground/evil.example/playground/',
      origin: '',
      external: true,
    });
    // An opaque URI serializes its origin as 'null', which is not printable.
    expect(resolvePagesUrl(BASE, 'data:text/plain,hi')).toMatchObject({
      origin: '',
      external: true,
    });
    // The synthetic host itself is never reported as an origin.
    expect(resolvePagesUrl(BASE, 'https://pages.invalid/playground/')).toEqual({
      pathname: '/playground/',
      origin: '',
      external: true,
    });
    // A scheme-qualified reference with another scheme is a real absolute URL.
    expect(resolvePagesUrl(BASE, 'http:evil.example/playground/')).toEqual({
      pathname: '/playground/',
      origin: 'http://evil.example',
      external: true,
    });
  });

  it('normalizes a raw base path and rejects a non-string reference', () => {
    expect(resolvePagesUrl('playground', 'assets/app.js').pathname).toBe(
      '/playground/assets/app.js',
    );
    expect(() => resolvePagesUrl(BASE, null as unknown as string)).toThrow(PagesDeployError);
  });
});

describe('checkPagesDist valid builds', () => {
  it('accepts a build whose index, precache and manifest stay under the base', () => {
    const dist = createBuildFixture();

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(true);
    expect(result.basePath).toBe(BASE);
    expect(result.distPath).toBe(resolve(dist));
    expect(result.failures).toEqual([]);
  });

  it('accepts relative and /playground/ root-relative manifest and precache URLs', () => {
    const dist = createBuildFixture({
      'manifest.webmanifest': manifestText({
        start_url: './',
        scope: './',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/playground/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      }),
      'pwa-build.json': pwaBuildText({
        precache: [
          'assets/index-abc.css',
          'assets/index-abc.js',
          '/playground/index.html',
          '/playground/manifest.webmanifest',
        ],
        fileCount: 4,
      }),
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(true);
    expect(result.failures).toEqual([]);
  });

  it('accepts an explicit base path and normalizes it', () => {
    const dist = createBuildFixture();

    const result = checkPagesDist(dist, { basePath: 'playground' });

    expect(result.ok).toBe(true);
    expect(result.basePath).toBe(BASE);
  });

  it('accepts a build for the domain root base', () => {
    const dist = createRootBaseFixture();

    const result = checkPagesDist(dist, { basePath: '/' });

    expect(result.ok).toBe(true);
    expect(result.failures).toEqual([]);
  });

  it('rejects a blank dist directory and an invalid base path', () => {
    expect(() => checkPagesDist('')).toThrow(PagesDeployError);
    expect(() => checkPagesDist(makeTempDir(), { basePath: 'https://example.com/' })).toThrow(
      PagesDeployError,
    );
  });

  it('accepts generated playbook HTML under the /playground/ and / bases', () => {
    const playgroundDist = createBuildFixture({
      'playbook/index.html': playbookHtml(BASE),
    });
    const playgroundResult = checkPagesDist(playgroundDist);
    expect(playgroundResult.ok).toBe(true);
    expect(playgroundResult.failures).toEqual([]);

    const rootDist = createRootBaseFixture();
    writeFixtureFile(rootDist, 'playbook/index.html', playbookHtml('/'));
    const rootResult = checkPagesDist(rootDist, { basePath: '/' });
    expect(rootResult.ok).toBe(true);
    expect(rootResult.failures).toEqual([]);
  });
});

describe('checkPagesDist index.html', () => {
  it('reports a missing dist directory', () => {
    const missing = join(makeTempDir(), 'dist');

    const result = checkPagesDist(missing);

    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toContain('dist directory is missing or unreadable');
  });

  it('reports a dist path that is a file', () => {
    const root = makeTempDir();
    const filePath = join(root, 'dist');
    writeFileSync(filePath, 'not a directory\n');

    const result = checkPagesDist(filePath);

    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toContain('dist path is not a directory');
  });

  it('reports a missing index.html without hiding the other failures', () => {
    const dist = createBuildFixture({ 'sw.js': "const CACHE_NAME = '__PWA_CACHE_NAME__';\n" });
    rmSync(join(dist, 'index.html'));

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain('index.html: missing or unreadable');
    expect(failures).toContain('__PWA_CACHE_NAME__');
  });

  it('reports a module script URL outside the base', () => {
    const dist = createBuildFixture({
      'index.html': `<script type="module" src="/assets/index-abc.js"></script>\n`,
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain('/assets/index-abc.js');
    expect(failures).toContain('outside the Pages base "/playground/"');
  });

  it('reports a public asset URL outside the base', () => {
    const dist = createBuildFixture({
      'index.html': `<link rel="icon" href="/favicon.svg" />\n`,
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toContain('/favicon.svg');
  });

  it('reports a relative URL that climbs out of the base', () => {
    const dist = createBuildFixture({
      'index.html': `<script type="module" src="../assets/index-abc.js"></script>\n`,
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain('../assets/index-abc.js');
    expect(failures).toContain('resolves to "/assets/index-abc.js"');
  });

  it('does not flag external resources or fragments', () => {
    const dist = createBuildFixture({
      'index.html': `<link rel="preconnect" href="https://fonts.example.com" />
<link rel="preconnect" href="//cdn.example.com" />
<link rel="icon" href="data:image/svg+xml,<svg/>" />
<script type="module" src="//cdn.example.com/lib.js"></script>
<a href="#main">main</a>
<script type="module" src="assets/index-abc.js"></script>
`,
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(true);
    expect(result.failures).toEqual([]);
  });
});

describe('checkPagesDist generated HTML documents', () => {
  it('reports out-of-base src/href in dist/playbook/index.html with file and URL', () => {
    const dist = createBuildFixture({
      'playbook/index.html': `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <script src="/assets/leak.js"></script>
  </head>
  <body>
    <a href="/games/">games</a>
  </body>
</html>
`,
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain(
      'playbook/index.html: URL "/assets/leak.js" resolves to "/assets/leak.js", outside the Pages base "/playground/"',
    );
    expect(failures).toContain(
      'playbook/index.html: URL "/games/" resolves to "/games/", outside the Pages base "/playground/"',
    );
  });

  it('reports a relative link in a nested document that climbs out of the base', () => {
    const dist = createBuildFixture({
      'playbook/index.html': `<a href="../../escape.html">escape</a>
<a href="../index.html">inside</a>
`,
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain(
      'playbook/index.html: URL "../../escape.html" resolves to "/escape.html", outside the Pages base "/playground/"',
    );
    expect(failures).not.toContain('../index.html');
  });
});

describe('checkPagesDist pwa-build.json', () => {
  it('reports a missing pwa-build.json', () => {
    const dist = createBuildFixture();
    rmSync(join(dist, 'pwa-build.json'));

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toContain('pwa-build.json: missing or unreadable');
  });

  it('reports an invalid pwa-build.json', () => {
    const dist = createBuildFixture({ 'pwa-build.json': '{"precache": [' });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toContain('pwa-build.json: invalid JSON');
  });

  it('reports an empty precache list', () => {
    const dist = createBuildFixture({ 'pwa-build.json': pwaBuildText({ precache: [] }) });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toContain('precache must not be empty');
  });

  it('reports a precache URL outside the base', () => {
    const dist = createBuildFixture({
      'pwa-build.json': pwaBuildText({ precache: ['/assets/index-abc.js'] }),
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain('precache entry "/assets/index-abc.js"');
    expect(failures).toContain('outside the Pages base "/playground/"');
  });

  it('reports cross-origin precache entries as off-site references', () => {
    for (const url of [
      'https://evil.example/playground/assets/index-abc.js',
      '//evil.example/playground/assets/index-abc.js',
    ]) {
      const dist = createBuildFixture({
        'pwa-build.json': pwaBuildText({ precache: [url] }),
      });

      const result = checkPagesDist(dist);

      expect(result.ok, url).toBe(false);
      const failures = result.failures.join('\n');
      expect(failures, url).toContain(`precache entry "${url}"`);
      expect(failures, url).toContain('is an off-site URL');
      expect(failures, url).toContain('origin "https://evil.example"');
    }
  });

  it('reports a scheme-only precache entry as off-site without a synthetic origin', () => {
    const url = 'https:evil.example/playground/';
    const dist = createBuildFixture({
      'pwa-build.json': pwaBuildText({ precache: [url] }),
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain(`precache entry "${url}"`);
    expect(failures).toContain('is an off-site URL;');
    expect(failures).toContain('precache entries must be relative');
    expect(failures).not.toContain('pages.invalid');
    expect(failures).not.toContain('origin "');
  });

  it('reports a precache URL that names no real file', () => {
    const dist = createBuildFixture({
      'pwa-build.json': pwaBuildText({ precache: ['/playground/assets/missing.js'] }),
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toContain(
      'precache entry "/playground/assets/missing.js" has no file',
    );
  });

  it('reports an encoded traversal precache URL as outside the base', () => {
    const dist = createBuildFixture({
      'pwa-build.json': pwaBuildText({ precache: ['/playground/%2e%2e/escape.js'] }),
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain('/playground/%2e%2e/escape.js');
    expect(failures).toContain('outside the Pages base');
  });
});

describe('checkPagesDist manifest.webmanifest', () => {
  it('reports a missing manifest', () => {
    const dist = createBuildFixture();
    rmSync(join(dist, 'manifest.webmanifest'));

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toContain('manifest.webmanifest: missing or unreadable');
  });

  it('reports a start_url outside the base', () => {
    const dist = createBuildFixture({
      'manifest.webmanifest': manifestText({ start_url: '/' }),
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain('start_url "/"');
    expect(failures).toContain('outside the Pages base "/playground/"');
  });

  it('reports a scope outside the base', () => {
    const dist = createBuildFixture({
      'manifest.webmanifest': manifestText({ scope: '/games/' }),
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toContain('scope "/games/"');
  });

  it('reports an icon URL outside the base', () => {
    const dist = createBuildFixture({
      'manifest.webmanifest': manifestText({
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      }),
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain('icons[0].src "/icons/icon-192.png"');
    expect(failures).not.toContain('icons[1].src');
  });

  it('reports cross-origin start_url and scope as off-site references', () => {
    for (const value of ['https://evil.example/playground/', '//evil.example/playground/']) {
      const dist = createBuildFixture({
        'manifest.webmanifest': manifestText({ start_url: value, scope: value }),
      });

      const result = checkPagesDist(dist);

      expect(result.ok, value).toBe(false);
      const failures = result.failures.join('\n');
      expect(failures, value).toContain(`start_url "${value}"`);
      expect(failures, value).toContain(`scope "${value}"`);
      expect(failures, value).toContain('is an off-site URL');
      expect(failures, value).toContain('origin "https://evil.example"');
    }
  });

  it('reports cross-origin icons as off-site references', () => {
    for (const value of [
      'https://evil.example/playground/icons/icon-192.png',
      '//evil.example/playground/icons/icon-192.png',
    ]) {
      const dist = createBuildFixture({
        'manifest.webmanifest': manifestText({
          icons: [{ src: value, sizes: '192x192', type: 'image/png' }],
        }),
      });

      const result = checkPagesDist(dist);

      expect(result.ok, value).toBe(false);
      const failures = result.failures.join('\n');
      expect(failures, value).toContain(`icons[0].src "${value}"`);
      expect(failures, value).toContain('is an off-site URL');
      expect(failures, value).toContain('origin "https://evil.example"');
    }
  });

  it('reports a scheme-only start_url and scope without a synthetic origin', () => {
    const value = 'https:evil.example/playground/';
    const dist = createBuildFixture({
      'manifest.webmanifest': manifestText({ start_url: value, scope: value }),
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain(`start_url "${value}"`);
    expect(failures).toContain(`scope "${value}"`);
    expect(failures).toContain('is an off-site URL;');
    expect(failures).toContain('manifest URLs must be relative');
    expect(failures).not.toContain('pages.invalid');
    expect(failures).not.toContain('origin "');
  });

  it('reports parser-normalized off-site manifest and precache URLs', () => {
    const dist = createBuildFixture({
      'manifest.webmanifest': manifestText({ start_url: '\u0000//evil.example/playground/' }),
      'pwa-build.json': pwaBuildText({
        precache: ['/\t/evil.example/playground/assets/index-abc.js'],
      }),
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain('start_url');
    expect(failures).toContain('precache entry');
    expect(failures).toContain('is an off-site URL');
    expect(failures).toContain('origin "https://evil.example"');
  });
});

describe('checkPagesDist sw.js', () => {
  it('reports a missing service worker', () => {
    const dist = createBuildFixture();
    rmSync(join(dist, 'sw.js'));

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toContain('sw.js: missing or unreadable');
  });

  it('reports every unreplaced __PWA_ placeholder', () => {
    const dist = createBuildFixture({
      'sw.js': "const CACHE_NAME = '__PWA_CACHE_NAME__';\nconst PRECACHE = ['__PWA_PRECACHE__'];\n",
    });

    const result = checkPagesDist(dist);

    expect(result.ok).toBe(false);
    const failures = result.failures.join('\n');
    expect(failures).toContain('sw.js: contains unreplaced placeholders');
    expect(failures).toContain('__PWA_CACHE_NAME__');
    expect(failures).toContain('__PWA_PRECACHE__');
  });
});

describe('check-pages-build CLI', () => {
  it('exits 0 and prints the resolved base for a deployable dist', () => {
    const dist = createBuildFixture();

    const result = runCli(['--dist', dist, '--base', BASE]);

    expect(result.status).toBe(0);
    expect(result.stdout).toBe(
      `Pages build check OK: base ${BASE} at ${resolve(dist)} ` +
        `(social preview ${SOCIAL_PREVIEW_IMAGE_URL})\n`,
    );
    expect(result.stderr).toBe('');
  });

  it('reads the base from PAGES_BASE_PATH when --base is absent', () => {
    const dist = createBuildFixture();

    const result = runCli(['--dist', dist], {
      env: { ...process.env, PAGES_BASE_PATH: BASE },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`base ${BASE}`);
  });

  it('falls back to the / base when PAGES_BASE_PATH is absent', () => {
    const dist = createRootBaseFixture();
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.PAGES_BASE_PATH;

    const result = runCli(['--dist', dist], { env });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('base / at');
  });

  it('checks ./dist relative to the working directory by default', () => {
    const dist = createBuildFixture();

    const result = runCli([], {
      cwd: dirname(dist),
      env: { ...process.env, PAGES_BASE_PATH: BASE },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`at ${resolve(dist)}`);
  });

  it('exits 1 and lists failures for an invalid build', () => {
    const dist = createBuildFixture();
    rmSync(join(dist, 'index.html'));

    const result = runCli(['--dist', dist, '--base', BASE]);

    expectCliValidationFailure(result);
    expect(result.stderr).toContain('index.html: missing or unreadable');
  });

  it('exits 0 for generated playbook HTML under the / and /playground/ bases', () => {
    const playgroundDist = createBuildFixture({
      'playbook/index.html': playbookHtml(BASE),
    });
    const playground = runCli(['--dist', playgroundDist, '--base', BASE]);
    expect(playground.status).toBe(0);
    expect(playground.stderr).toBe('');

    const rootDist = createRootBaseFixture();
    writeFixtureFile(rootDist, 'playbook/index.html', playbookHtml('/'));
    const root = runCli(['--dist', rootDist, '--base', '/']);
    expect(root.status).toBe(0);
    expect(root.stderr).toBe('');
  });

  it('exits 1 for an out-of-base link in dist/playbook/index.html', () => {
    const dist = createBuildFixture({
      'playbook/index.html': `<script src="/assets/leak.js"></script>
<a href="/games/">games</a>
`,
    });

    const result = runCli(['--dist', dist, '--base', BASE]);

    expectCliValidationFailure(result);
    expect(result.stderr).toContain(
      'playbook/index.html: URL "/assets/leak.js" resolves to "/assets/leak.js", outside the Pages base "/playground/"',
    );
    expect(result.stderr).toContain(
      'playbook/index.html: URL "/games/" resolves to "/games/", outside the Pages base "/playground/"',
    );
  });

  it('exits 1 with an off-site message for a cross-origin manifest URL', () => {
    const dist = createBuildFixture({
      'manifest.webmanifest': manifestText({ start_url: 'https://evil.example/playground/' }),
    });

    const result = runCli(['--dist', dist, '--base', BASE]);

    expectCliValidationFailure(result);
    expect(result.stderr).toContain('start_url "https://evil.example/playground/"');
    expect(result.stderr).toContain('is an off-site URL');
    expect(result.stderr).toContain('origin "https://evil.example"');
  });

  it('exits 1 without a synthetic origin for scheme-only off-site URLs', () => {
    const value = 'https:evil.example/playground/';
    const dist = createBuildFixture({
      'manifest.webmanifest': manifestText({ start_url: value }),
      'pwa-build.json': pwaBuildText({ precache: [value] }),
    });

    const result = runCli(['--dist', dist, '--base', BASE]);

    expectCliValidationFailure(result);
    expect(result.stderr).toContain(`start_url "${value}"`);
    expect(result.stderr).toContain(`precache entry "${value}"`);
    expect(result.stderr).toContain('is an off-site URL');
    expect(result.stderr).not.toContain('pages.invalid');
    expect(result.stderr).not.toContain('origin "');
  });

  it('exits 1 when the dist directory is missing', () => {
    const missing = join(makeTempDir(), 'missing');

    const result = runCli(['--dist', missing, '--base', BASE]);

    expectCliValidationFailure(result);
    expect(result.stderr).toContain('dist directory is missing or unreadable');
    // checkPagesDist and checkSocialPreviewDist report the same missing dist
    // directory; the combined output must not print it twice.
    expect(
      result.stderr.match(/dist directory is missing or unreadable/g),
    ).toHaveLength(1);
  });

  it('exits 1 and reports a non-directory dist once', () => {
    const distFile = join(makeTempDir(), 'dist');
    writeFileSync(distFile, 'not a directory\n');

    const result = runCli(['--dist', distFile, '--base', BASE]);

    expectCliValidationFailure(result);
    expect(result.stderr.match(/dist path is not a directory/g)).toHaveLength(1);
  });

  it('exits 2 for an invalid --base value', () => {
    const dist = createBuildFixture();

    const result = runCli(['--dist', dist, '--base', 'https://example.com/playground/']);

    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('PAGES_BASE_PATH must be a path');
    expect(result.stderr).toContain('Usage:');
  });

  it('exits 2 for unknown options and missing values', () => {
    for (const args of [
      ['--bogus'],
      ['--dist'],
      ['--dist', '--help'],
      ['--base'],
      ['--base', '--help'],
      ['--site-url'],
      ['--site-url', '--help'],
    ]) {
      const result = runCli(args);
      expect(result.status, args.join(' ')).toBe(2);
      expect(result.stderr, args.join(' ')).toContain('Usage:');
    }
  });

  it('supports --dist=, --base= and --site-url= and prints help', () => {
    const dist = createBuildFixture();

    const success = runCli([
      `--dist=${dist}`,
      `--base=${BASE}`,
      `--site-url=${PAGES_SITE_URL}`,
    ]);
    expect(success.status).toBe(0);

    const help = runCli(['--help']);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('Usage:');
    expect(help.stdout).toContain('--base');
    expect(help.stdout).toContain('--site-url');
    expect(help.stdout).toContain(PAGES_SITE_URL);
    expect(help.stdout).toContain('playbook/index.html');
    expect(help.stderr).toBe('');
  });
});

describe('check-pages-build CLI social preview', () => {
  it('exits 1 when og:image stays a relative URL', () => {
    const dist = createBuildFixture({
      'index.html': DEFAULT_INDEX_HTML.replace(
        `content="${SOCIAL_PREVIEW_IMAGE_URL}"`,
        'content="/playground/social-preview.png"',
      ),
    });

    const result = runCli(['--dist', dist, '--base', BASE]);

    expectCliValidationFailure(result);
    expect(result.stderr).toContain(
      `<meta property="og:image"> must be the absolute social preview URL ` +
        `"${SOCIAL_PREVIEW_IMAGE_URL}"`,
    );
    expect(result.stderr).toContain('got "/playground/social-preview.png"');
  });

  it('reports social preview and existing failures together', () => {
    const dist = createBuildFixture({
      'index.html': DEFAULT_INDEX_HTML.replace(
        `content="${SOCIAL_PREVIEW_IMAGE_URL}"`,
        'content="/playground/social-preview.png"',
      ),
      'manifest.webmanifest': manifestText({
        start_url: 'https://evil.example/playground/',
      }),
    });

    const result = runCli(['--dist', dist, '--base', BASE]);

    expectCliValidationFailure(result);
    expect(result.stderr).toContain('start_url "https://evil.example/playground/"');
    expect(result.stderr).toContain('<meta property="og:image">');
  });

  it('exits 1 when dist/social-preview.png is missing', () => {
    const dist = createBuildFixture();
    rmSync(join(dist, 'social-preview.png'));

    const result = runCli(['--dist', dist, '--base', BASE]);

    expectCliValidationFailure(result);
    expect(result.stderr).toContain('social-preview.png: missing or unreadable');
  });

  it('exits 1 when the preview image is not 1200x630', () => {
    const dist = createBuildFixture({
      'social-preview.png': pngBytes(640, 480),
    });

    const result = runCli(['--dist', dist, '--base', BASE]);

    expectCliValidationFailure(result);
    expect(result.stderr).toContain(
      'social-preview.png: expected 1200x630 pixels, found 640x480',
    );
  });

  it('checks a custom --site-url through both flag forms', () => {
    const siteUrl = 'https://example.com/arcade/';
    const imageUrl = `${siteUrl}social-preview.png`;
    const dist = createBuildFixture({
      'index.html': DEFAULT_INDEX_HTML.replaceAll(
        `content="${SOCIAL_PREVIEW_IMAGE_URL}"`,
        `content="${imageUrl}"`,
      ).replace(`content="${PAGES_SITE_URL}"`, `content="${siteUrl}"`),
    });

    for (const args of [
      ['--dist', dist, '--base', BASE, '--site-url', siteUrl],
      ['--dist', dist, '--base', BASE, `--site-url=${siteUrl}`],
      // A site URL without the trailing slash is normalized to the same image.
      ['--dist', dist, '--base', BASE, '--site-url', siteUrl.slice(0, -1)],
    ]) {
      const result = runCli(args);
      expect(result.status, args.join(' ')).toBe(0);
      expect(result.stdout, args.join(' ')).toContain(
        `(social preview ${imageUrl})`,
      );
      expect(result.stderr, args.join(' ')).toBe('');
    }
  });

  it('exits 1 when the tags do not match a custom --site-url', () => {
    const dist = createBuildFixture();

    const result = runCli([
      '--dist',
      dist,
      '--base',
      BASE,
      '--site-url',
      'https://example.com/arcade/',
    ]);

    expectCliValidationFailure(result);
    expect(result.stderr).toContain(
      'https://example.com/arcade/social-preview.png',
    );
    expect(result.stderr).toContain(SOCIAL_PREVIEW_IMAGE_URL);
  });

  it('exits 2 for an invalid or blank --site-url', () => {
    const dist = createBuildFixture();

    for (const args of [
      ['--dist', dist, '--site-url='],
      ['--dist', dist, '--site-url=relative/path'],
      ['--dist', dist, '--site-url', 'ftp://example.com/arcade/'],
    ]) {
      const result = runCli(args);
      expect(result.status, args.join(' ')).toBe(2);
      expect(result.stdout, args.join(' ')).toBe('');
      expect(result.stderr, args.join(' ')).toContain('--site-url');
      expect(result.stderr, args.join(' ')).toContain('Usage:');
    }

    // A parsed but unusable value is named as the failing option, not just the
    // library parameter.
    const unusable = runCli(['--dist', dist, '--site-url', 'relative/path']);
    expect(unusable.stderr).toContain(
      '--site-url: siteUrl must be an absolute http(s) URL: relative/path',
    );
  });
});

describe('pages-deploy module header', () => {
  it('does not describe the wiring as a future task any more', () => {
    for (const stale of [
      'These functions are pure additions',
      'does not wire them into',
      'not wire them into',
      'not wired into the default build',
      'belongs to the follow-up tasks',
    ]) {
      expect(MODULE_SOURCE, stale).not.toContain(stale);
    }
  });

  it('describes the placeholders and the real index.html / Vite / checker wiring', () => {
    for (const term of [
      'index.html',
      'SITE_URL_PLACEHOLDER',
      'SOCIAL_PREVIEW_URL_PLACEHOLDER',
      'vite.config.ts',
      'transformIndexHtml',
      'checkPagesDist',
      'playbook/index.html',
      'checkSocialPreviewDist',
      'check-pages-build.mjs',
      '.github/workflows/deploy-pages.yml',
      'PAGES_BASE_PATH=/playground/',
    ]) {
      expect(MODULE_HEADER, term).toContain(term);
    }
  });
});
