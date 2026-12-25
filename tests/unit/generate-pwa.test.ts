import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'scripts', 'generate-pwa.mjs');
const SHIPPED_TEMPLATE = join(ROOT, 'scripts', 'pwa', 'sw-template.js');
const CACHE_NAME_PLACEHOLDER = '__PWA_CACHE_NAME__';
const PRECACHE_PLACEHOLDER = '__PWA_PRECACHE__';
const SHELL_URL_PLACEHOLDER = '__PWA_SHELL_URL__';

/**
 * Explicit timeout for every case that runs generate-pwa.mjs synchronously.
 *
 * runGenerator spawns the real Node CLI without a child-process timeout. On a
 * host running several container CI jobs at once, Node startup and the
 * precache scan can exceed Vitest's 5000ms default even though the generator
 * exits normally. The file-level default covers every case; assertions, case
 * counts and the child-process invocation are unchanged.
 */
const GENERATE_PWA_TEST_TIMEOUT_MS = 30_000;
vi.setConfig({ testTimeout: GENERATE_PWA_TEST_TIMEOUT_MS });

/** Existing artifacts a failed run must leave byte-for-byte untouched. */
const SENTINEL_SW = '/* sentinel service worker */\n';
const SENTINEL_BUILD_INFO = '{"sentinel":true}\n';

const DEFAULT_TEMPLATE_FIXTURE = [
  'self.pwaBuild = {',
  `  cacheName: ${CACHE_NAME_PLACEHOLDER},`,
  `  precache: ${PRECACHE_PLACEHOLDER},`,
  '};',
  `const shellUrl = ${SHELL_URL_PLACEHOLDER};`,
  '',
].join('\n');

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

interface DistFile {
  path: string;
  contents: string;
}

/** Create a temporary `dist/` tree from dist-relative file paths. */
function makeDist(files: DistFile[]): string {
  const dir = makeTempDir('generate-pwa-dist-');
  for (const file of files) {
    const target = join(dir, ...file.path.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.contents);
  }
  return dir;
}

/** Write a service worker template fixture into a temporary directory. */
function makeTemplate(contents: string = DEFAULT_TEMPLATE_FIXTURE): string {
  const dir = makeTempDir('generate-pwa-template-');
  const template = join(dir, 'sw-template.js');
  writeFileSync(template, contents);
  return template;
}

function runGenerator(
  args: string[],
  cwd: string = ROOT,
  env: NodeJS.ProcessEnv = process.env,
) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env });
}

interface BuildInfo {
  version: number;
  cacheName: string;
  precache: string[];
  fileCount: number;
}

function readBuildInfo(dist: string): BuildInfo {
  return JSON.parse(readFileSync(join(dist, 'pwa-build.json'), 'utf8')) as BuildInfo;
}

function readServiceWorkerText(dist: string): string {
  return readFileSync(join(dist, 'sw.js'), 'utf8');
}

interface ServiceWorkerBuild {
  cacheName: string;
  precache: string[];
}

/** Execute the generated service worker and return its build metadata. */
function readServiceWorkerBuild(swText: string): ServiceWorkerBuild {
  const sandbox: { self: { pwaBuild?: ServiceWorkerBuild } } = { self: {} };
  runInNewContext(swText, sandbox);
  const build = sandbox.self.pwaBuild;
  if (build === undefined) {
    throw new Error('generated service worker did not define self.pwaBuild');
  }
  return build;
}

function expectServiceWorkerParses(dist: string): void {
  const result = spawnSync(process.execPath, ['--check', join(dist, 'sw.js')], {
    encoding: 'utf8',
  });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}

function expectBuildOk(result: ReturnType<typeof runGenerator>): {
  cacheName: string;
  fileCount: number;
} {
  expect(result.status).toBe(0);
  expect(result.stderr).toBe('');
  const match = /^PWA build OK: (playground-arcade-[0-9a-f]{12}) \((\d+) files\)$/.exec(
    result.stdout.trim(),
  );
  if (match === null) {
    throw new Error(`unexpected stdout: ${JSON.stringify(result.stdout)}`);
  }
  return { cacheName: match[1] ?? '', fileCount: Number(match[2]) };
}

const DIST_FILES: DistFile[] = [
  { path: 'index.html', contents: '<!doctype html>\n<div id="app"></div>\n' },
  { path: 'favicon.svg', contents: '<svg xmlns="http://www.w3.org/2000/svg"/>\n' },
  { path: 'manifest.webmanifest', contents: '{"name":"playground-arcade"}\n' },
  { path: 'assets/app-abc123.js', contents: 'console.log("app");\n' },
  { path: 'games/snake/scene.js', contents: 'export {};\n' },
  { path: 'icons/icon-192.svg', contents: '<svg/>\n' },
  { path: 'robots.txt', contents: 'User-agent: *\n' },
  { path: 'assets/app-abc123.js.map', contents: '{}\n' },
  { path: '.hidden/ignored.txt', contents: 'ignored\n' },
];

/** Contract files only, sorted by URL; mirrors scripts/lib/pwa-build.mjs. */
const EXPECTED_PRECACHE = [
  '/assets/app-abc123.js',
  '/favicon.svg',
  '/games/snake/scene.js',
  '/icons/icon-192.svg',
  '/index.html',
  '/manifest.webmanifest',
];

/**
 * Assert a run fails for the stated reason and leaves both artifacts exactly
 * as they were: absent when absent, unchanged when already present.
 */
function expectFailure(dist: string, template: string, reason: RegExp): void {
  const args = ['--dist', dist, '--template', template];

  const fresh = runGenerator(args);
  expect(fresh.status).not.toBe(0);
  expect(fresh.stdout).toBe('');
  expect(fresh.stderr).toMatch(reason);
  expect(existsSync(join(dist, 'sw.js'))).toBe(false);
  expect(existsSync(join(dist, 'pwa-build.json'))).toBe(false);

  writeFileSync(join(dist, 'sw.js'), SENTINEL_SW);
  writeFileSync(join(dist, 'pwa-build.json'), SENTINEL_BUILD_INFO);

  const existing = runGenerator(args);
  expect(existing.status).not.toBe(0);
  expect(existing.stdout).toBe('');
  expect(existing.stderr).toMatch(reason);
  expect(readServiceWorkerText(dist)).toBe(SENTINEL_SW);
  expect(readFileSync(join(dist, 'pwa-build.json'), 'utf8')).toBe(SENTINEL_BUILD_INFO);
}

describe('generate-pwa', () => {
  it('writes pwa-build.json and sw.js and reports the cache name', () => {
    const dist = makeDist(DIST_FILES);
    const template = makeTemplate();

    const { cacheName, fileCount } = expectBuildOk(
      runGenerator(['--dist', dist, '--template', template]),
    );

    expect(cacheName).toMatch(/^playground-arcade-[0-9a-f]{12}$/);
    expect(fileCount).toBe(EXPECTED_PRECACHE.length);

    const buildInfo = readBuildInfo(dist);
    expect(buildInfo.version).toBe(1);
    expect(buildInfo.cacheName).toBe(cacheName);
    expect(buildInfo.precache).toEqual(EXPECTED_PRECACHE);
    expect(buildInfo.precache).toEqual([...new Set(buildInfo.precache)].sort());
    expect(buildInfo.fileCount).toBe(EXPECTED_PRECACHE.length);

    const swText = readServiceWorkerText(dist);
    expect(swText).not.toContain('__PWA_');
    expectServiceWorkerParses(dist);

    const swBuild = readServiceWorkerBuild(swText);
    expect(swBuild.cacheName).toBe(cacheName);
    expect(swBuild.precache).toEqual(EXPECTED_PRECACHE);
  });

  it('produces byte-identical artifacts on consecutive runs', () => {
    const dist = makeDist(DIST_FILES);
    const template = makeTemplate();
    const args = ['--dist', dist, '--template', template];

    expectBuildOk(runGenerator(args));
    const firstSw = readFileSync(join(dist, 'sw.js'));
    const firstBuildInfo = readFileSync(join(dist, 'pwa-build.json'));

    expectBuildOk(runGenerator(args));
    const secondSw = readFileSync(join(dist, 'sw.js'));
    const secondBuildInfo = readFileSync(join(dist, 'pwa-build.json'));

    expect(secondSw.equals(firstSw)).toBe(true);
    expect(secondBuildInfo.equals(firstBuildInfo)).toBe(true);
  });

  it('prefixes the precache and shell URL with the Pages deployment base', () => {
    const dist = makeDist(DIST_FILES);
    const template = makeTemplate();

    const { cacheName, fileCount } = expectBuildOk(
      runGenerator(['--dist', dist, '--template', template], ROOT, {
        ...process.env,
        PAGES_BASE_PATH: '/playground/',
      }),
    );

    const expected = EXPECTED_PRECACHE.map((url) => `/playground${url}`);
    const buildInfo = readBuildInfo(dist);
    expect(buildInfo.precache).toEqual(expected);
    expect(fileCount).toBe(expected.length);
    for (const url of buildInfo.precache) {
      expect(url.startsWith('/playground/')).toBe(true);
      const relative = url.slice('/playground/'.length);
      expect(existsSync(join(dist, ...relative.split('/')))).toBe(true);
    }
    expect(buildInfo.precache).toEqual([...new Set(buildInfo.precache)].sort());

    const swText = readServiceWorkerText(dist);
    expect(swText).not.toContain('__PWA_');
    expect(swText).toContain(JSON.stringify('/playground/index.html'));
    expectServiceWorkerParses(dist);

    const swBuild = readServiceWorkerBuild(swText);
    expect(swBuild.cacheName).toBe(cacheName);
    expect(swBuild.precache).toEqual(expected);
  });

  it('accepts --base as an explicit override for PAGES_BASE_PATH', () => {
    const dist = makeDist(DIST_FILES);
    const template = makeTemplate();

    const { cacheName } = expectBuildOk(
      runGenerator(['--dist', dist, '--template', template, '--base', '/playground/'], ROOT, {
        ...process.env,
        PAGES_BASE_PATH: '/',
      }),
    );

    expect(readBuildInfo(dist).precache).toEqual(
      EXPECTED_PRECACHE.map((url) => `/playground${url}`),
    );
    expect(readServiceWorkerBuild(readServiceWorkerText(dist)).cacheName).toBe(cacheName);
  });

  it('rejects an invalid deployment base without touching artifacts', () => {
    const dist = makeDist(DIST_FILES);
    const template = makeTemplate();

    const result = runGenerator(
      ['--dist', dist, '--template', template, '--base', 'https://example.com/'],
      ROOT,
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/base/i);
    expect(existsSync(join(dist, 'sw.js'))).toBe(false);
    expect(existsSync(join(dist, 'pwa-build.json'))).toBe(false);
  });

  it('changes the cache name when one precached byte changes', () => {
    const dist = makeDist(DIST_FILES);
    const template = makeTemplate();
    const args = ['--dist', dist, '--template', template];

    const before = expectBuildOk(runGenerator(args));
    writeFileSync(join(dist, 'assets', 'app-abc123.js'), 'console.log("app!");\n');
    const after = expectBuildOk(runGenerator(args));

    expect(after.cacheName).not.toBe(before.cacheName);
    expect(after.fileCount).toBe(before.fileCount);
    expect(readServiceWorkerBuild(readServiceWorkerText(dist)).cacheName).toBe(
      after.cacheName,
    );
  });

  it('fails without touching artifacts when dist/index.html is missing', () => {
    const dist = makeDist([{ path: 'assets/app-abc123.js', contents: 'console.log(1);\n' }]);
    const template = makeTemplate();

    expectFailure(dist, template, /index\.html/);
  });

  it('fails without touching artifacts when the precache manifest is empty', () => {
    const dist = makeDist([
      { path: 'robots.txt', contents: 'User-agent: *\n' },
      { path: 'assets/app-abc123.js.map', contents: '{}\n' },
      { path: '.hidden/ignored.txt', contents: 'ignored\n' },
    ]);
    const template = makeTemplate();

    expectFailure(dist, template, /empty precache manifest/);
  });

  it('fails without touching artifacts when the template is missing a placeholder', () => {
    const cacheNameMissing = makeTemplate(
      ['self.pwaBuild = {', "  cacheName: 'not-a-placeholder',", `  precache: ${PRECACHE_PLACEHOLDER},`, '};', `const shellUrl = ${SHELL_URL_PLACEHOLDER};`, ''].join(
        '\n',
      ),
    );
    const precacheMissing = makeTemplate(
      ['self.pwaBuild = {', `  cacheName: ${CACHE_NAME_PLACEHOLDER},`, '  precache: [],', '};', `const shellUrl = ${SHELL_URL_PLACEHOLDER};`, ''].join(
        '\n',
      ),
    );
    const shellUrlMissing = makeTemplate(
      ['self.pwaBuild = {', `  cacheName: ${CACHE_NAME_PLACEHOLDER},`, `  precache: ${PRECACHE_PLACEHOLDER},`, '};', ''].join(
        '\n',
      ),
    );

    for (const [template, missing] of [
      [cacheNameMissing, CACHE_NAME_PLACEHOLDER],
      [precacheMissing, PRECACHE_PLACEHOLDER],
      [shellUrlMissing, SHELL_URL_PLACEHOLDER],
    ] as const) {
      const dist = makeDist([{ path: 'index.html', contents: '<!doctype html>\n' }]);
      expectFailure(dist, template, new RegExp(missing));
    }
  });

  it('resolves the shipped template relative to the script, not the cwd', () => {
    const cwd = makeTempDir('generate-pwa-cwd-');
    const dist = makeDist(DIST_FILES);

    const { cacheName } = expectBuildOk(runGenerator(['--dist', dist], cwd));

    const swText = readServiceWorkerText(dist);
    expect(swText).not.toContain('__PWA_');
    expectServiceWorkerParses(dist);
    expect(readServiceWorkerBuild(swText).cacheName).toBe(cacheName);
    expect(readBuildInfo(dist).cacheName).toBe(cacheName);

    const shippedTemplate = readFileSync(SHIPPED_TEMPLATE, 'utf8');
    expect(shippedTemplate).toContain(CACHE_NAME_PLACEHOLDER);
    expect(shippedTemplate).toContain(PRECACHE_PLACEHOLDER);
    expect(shippedTemplate).toContain(SHELL_URL_PLACEHOLDER);
  });
});
