import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CACHE_NAME_PREFIX,
  PWA_BUILD_INFO_VERSION,
  collectPrecacheEntries,
  computeCacheName,
  normalizePrecacheEntries,
  renderPwaBuildInfo,
} from '../../scripts/lib/pwa-build.mjs';
import { PagesDeployError } from '../../scripts/lib/pages-deploy.mjs';
import type { PrecacheEntry } from '../../scripts/lib/pwa-build.mjs';

const tempDirs: string[] = [];

/** Create a temporary `dist/` tree from dist-relative paths. */
function makeDist(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'pwa-build-'));
  tempDirs.push(dir);
  for (const [relativePath, contents] of Object.entries(files)) {
    const file = join(dir, ...relativePath.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }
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

function urls(entries: PrecacheEntry[]): string[] {
  return entries.map((entry) => entry.url);
}

function entryAt(entries: PrecacheEntry[], url: string): PrecacheEntry {
  const entry = entries.find((candidate) => candidate.url === url);
  if (entry === undefined) {
    throw new Error(`precache manifest is missing ${url}`);
  }
  return entry;
}

describe('collectPrecacheEntries', () => {
  it('collects the contract files in URL order with content hashes and byte sizes', () => {
    const css = 'body{color:#fff}';
    const dist = makeDist({
      'index.html': '<!doctype html>\n',
      'favicon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
      'manifest.webmanifest': '{"name":"playground-arcade"}',
      'assets/app-1.js': 'console.log(1)',
      'assets/nested/app.css': css,
      'games/snake/entry.js': 'export {}',
      'icons/icon-192.svg': '<svg/>',
      'playbook/index.html': '<!doctype html>\n<h1>Playbook</h1>\n',
    });

    const entries = collectPrecacheEntries(dist);

    expect(urls(entries)).toEqual([
      '/assets/app-1.js',
      '/assets/nested/app.css',
      '/favicon.svg',
      '/games/snake/entry.js',
      '/icons/icon-192.svg',
      '/index.html',
      '/manifest.webmanifest',
      '/playbook/index.html',
    ]);
    expect(new Set(urls(entries)).size).toBe(entries.length);

    const collectedCss = entryAt(entries, '/assets/nested/app.css');
    expect(collectedCss).toEqual({
      url: '/assets/nested/app.css',
      sha256: createHash('sha256').update(css).digest('hex'),
      bytes: Buffer.byteLength(css),
    });
    for (const entry of entries) {
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(entry.bytes).toBeGreaterThan(0);
    }
  });

  it('collects playbook/index.html and nested playbook subresources', () => {
    const dist = makeDist({
      'playbook/index.html': '<!doctype html>\n<h1>Playbook</h1>\n',
      'playbook/print.css': '@media print { body { color: #000 } }',
      'playbook/assets/guide.css': 'main { max-width: 80ch }',
      'playbook/chapters/01-intro/index.html': '<!doctype html>\n<h2>Intro</h2>\n',
    });

    expect(urls(collectPrecacheEntries(dist))).toEqual([
      '/playbook/assets/guide.css',
      '/playbook/chapters/01-intro/index.html',
      '/playbook/index.html',
      '/playbook/print.css',
    ]);
  });

  it('sorts stably regardless of the order files were written in', () => {
    const dist = makeDist({
      'assets/z-last.js': 'z',
      'assets/a-first.js': 'a',
      'games/b-game.js': 'b',
      'icons/m-icon.svg': 'm',
    });

    const first = collectPrecacheEntries(dist);
    const second = collectPrecacheEntries(dist);

    expect(second).toEqual(first);
    expect(urls(first)).toEqual([
      '/assets/a-first.js',
      '/assets/z-last.js',
      '/games/b-game.js',
      '/icons/m-icon.svg',
    ]);
  });

  it('deduplicates repeated URLs and keeps the first entry', () => {
    const repeated = normalizePrecacheEntries([
      { url: '/assets/two.js', sha256: 'b'.repeat(64), bytes: 2 },
      { url: '/assets/one.js', sha256: 'a'.repeat(64), bytes: 1 },
      { url: '/assets/two.js', sha256: 'c'.repeat(64), bytes: 3 },
    ]);

    expect(repeated).toEqual([
      { url: '/assets/one.js', sha256: 'a'.repeat(64), bytes: 1 },
      { url: '/assets/two.js', sha256: 'b'.repeat(64), bytes: 2 },
    ]);
  });

  it('excludes sw.js, pwa-build.json, source maps and dotfiles', () => {
    const dist = makeDist({
      'index.html': '<!doctype html>\n',
      'sw.js': 'self.addEventListener("install", () => {});',
      'pwa-build.json': '{"version":1}',
      'assets/app.js': 'console.log(1)',
      'assets/app.js.map': '{"version":3}',
      'assets/extra.css.map': '{}',
      'games/snake/scene.js': 'export {}',
      'games/snake/scene.js.map': '{}',
      'playbook/index.html': '<!doctype html>\n<h1>Playbook</h1>\n',
      'playbook/sw.js': 'self.addEventListener("install", () => {});',
      'playbook/pwa-build.json': '{"version":1}',
      'playbook/index.html.map': '{"version":3}',
      'playbook/.hidden/index.html': 'junk',
      'playbook/.cache.css': 'junk',
      '.DS_Store': 'junk',
      '.hidden/index.html': 'junk',
      'assets/.cache.js': 'junk',
    });

    expect(urls(collectPrecacheEntries(dist))).toEqual([
      '/assets/app.js',
      '/games/snake/scene.js',
      '/index.html',
      '/playbook/index.html',
    ]);
  });

  it('ignores paths outside the fixed precache contract', () => {
    const dist = makeDist({
      'robots.txt': 'User-agent: *',
      'data.json': '{}',
      'extra/index.html': '<!doctype html>\n',
      'src/main.ts': 'export {};',
      'index.htm': '<!doctype html>\n',
      'assets-extra/app.js': 'console.log(1)',
      'playbook-extra/index.html': '<!doctype html>\n',
      'playbooks/index.html': '<!doctype html>\n',
      'sw2.js': 'export {};',
    });

    expect(collectPrecacheEntries(dist)).toEqual([]);
  });

  it('returns an empty array when the dist only has excluded files', () => {
    const dist = makeDist({
      'sw.js': 'self.addEventListener("install", () => {});',
      'pwa-build.json': '{"version":1}',
      'assets/app.js.map': '{"version":3}',
      '.hidden/readme.txt': 'junk',
    });

    const entries = collectPrecacheEntries(dist);

    expect(entries).toEqual([]);
    expect(entries).toHaveLength(0);
  });

  it('does not invent /index.html when the built dist lacks an index', () => {
    const dist = makeDist({
      'favicon.svg': '<svg/>',
      'assets/app.js': 'console.log(1)',
    });

    const entries = collectPrecacheEntries(dist);

    expect(urls(entries)).toEqual(['/assets/app.js', '/favicon.svg']);
    expect(urls(entries)).not.toContain('/index.html');
  });
});

describe('collectPrecacheEntries deployment base', () => {
  const files = {
    'index.html': '<!doctype html>\n',
    'favicon.svg': '<svg/>',
    'assets/app.js': 'console.log(1)',
    'icons/icon-192.png': 'png',
    'playbook/index.html': '<!doctype html>\n<h1>Playbook</h1>\n',
    'playbook/assets/guide.css': 'main { max-width: 80ch }',
  };

  it('prefixes every precache URL with the /playground/ Pages base', () => {
    const dist = makeDist(files);

    const entries = collectPrecacheEntries(dist, { basePath: '/playground/' });

    expect(urls(entries)).toEqual([
      '/playground/assets/app.js',
      '/playground/favicon.svg',
      '/playground/icons/icon-192.png',
      '/playground/index.html',
      '/playground/playbook/assets/guide.css',
      '/playground/playbook/index.html',
    ]);
    for (const entry of entries) {
      expect(entry.url.startsWith('/playground/')).toBe(true);
      // Every URL still names a real file below the built dist.
      const relative = entry.url.slice('/playground/'.length);
      expect(existsSync(join(dist, ...relative.split('/')))).toBe(true);
    }
  });

  it('normalizes a base without slashes through the pages contract', () => {
    const dist = makeDist(files);

    expect(collectPrecacheEntries(dist, { basePath: 'playground' })).toEqual(
      collectPrecacheEntries(dist, { basePath: '/playground/' }),
    );
    expect(collectPrecacheEntries(dist, { basePath: '/' })).toEqual(
      collectPrecacheEntries(dist),
    );
  });

  it('changes the cache name when only the deployment base changes', () => {
    const dist = makeDist(files);

    const atRoot = collectPrecacheEntries(dist);
    const underPlayground = collectPrecacheEntries(dist, { basePath: '/playground/' });

    expect(atRoot.map((entry) => entry.sha256)).toEqual(
      underPlayground.map((entry) => entry.sha256),
    );
    expect(computeCacheName(underPlayground)).not.toBe(computeCacheName(atRoot));
  });

  it('rejects a base that escapes the deployment path', () => {
    const dist = makeDist(files);

    expect(() => collectPrecacheEntries(dist, { basePath: 'https://example.com/' })).toThrow(
      PagesDeployError,
    );
    expect(() => collectPrecacheEntries(dist, { basePath: '/../outside/' })).toThrow(
      PagesDeployError,
    );
  });
});

describe('computeCacheName', () => {
  it('returns the fixed prefix plus twelve lower-case hex characters', () => {
    const dist = makeDist({ 'index.html': '<!doctype html>\n' });

    const cacheName = computeCacheName(collectPrecacheEntries(dist));

    expect(CACHE_NAME_PREFIX).toBe('playground-arcade-');
    expect(cacheName).toMatch(/^playground-arcade-[0-9a-f]{12}$/);
  });

  it('changes when one content byte changes', () => {
    const before = makeDist({ 'assets/app.js': 'console.log(1)' });
    const after = makeDist({ 'assets/app.js': 'console.log(2)' });

    const beforeName = computeCacheName(collectPrecacheEntries(before));
    const afterName = computeCacheName(collectPrecacheEntries(after));

    expect(afterName).not.toBe(beforeName);
  });

  it('changes when only the file name (URL) changes', () => {
    const first = makeDist({ 'assets/app.js': 'console.log(1)' });
    const second = makeDist({ 'assets/renamed.js': 'console.log(1)' });

    const firstName = computeCacheName(collectPrecacheEntries(first));
    const secondName = computeCacheName(collectPrecacheEntries(second));

    expect(secondName).not.toBe(firstName);
  });

  it('does not change when only the dist absolute path changes', () => {
    const files = {
      'index.html': '<!doctype html>\n',
      'assets/app.js': 'console.log(1)',
      'games/snake/scene.js': 'export {}',
    };
    const first = makeDist(files);
    const second = makeDist(files);

    expect(first).not.toBe(second);
    expect(computeCacheName(collectPrecacheEntries(first))).toBe(
      computeCacheName(collectPrecacheEntries(second)),
    );
  });

  it('does not change when only file mtimes change', () => {
    const dist = makeDist({
      'index.html': '<!doctype html>\n',
      'assets/app.js': 'console.log(1)',
    });
    const before = collectPrecacheEntries(dist);
    const beforeName = computeCacheName(before);

    const touched = new Date('2030-01-02T03:04:05.000Z');
    utimesSync(join(dist, 'index.html'), touched, touched);
    utimesSync(join(dist, 'assets', 'app.js'), touched, touched);

    const after = collectPrecacheEntries(dist);
    expect(after).toEqual(before);
    expect(computeCacheName(after)).toBe(beforeName);
  });

  it('is stable for an empty manifest', () => {
    expect(computeCacheName([])).toBe(computeCacheName([]));
    expect(computeCacheName([])).toMatch(/^playground-arcade-[0-9a-f]{12}$/);
  });
});

describe('renderPwaBuildInfo', () => {
  it('renders byte-identical JSON for repeated calls with the same input', () => {
    const options = {
      cacheName: 'playground-arcade-0123456789ab',
      precache: ['/assets/app.js', '/index.html'],
    };

    const first = renderPwaBuildInfo(options);
    const second = renderPwaBuildInfo(options);

    expect(second).toBe(first);
    expect(first).not.toContain('timestamp');
  });

  it('writes version 1 and a fileCount equal to the precache length', () => {
    const precache = ['/assets/app.js', '/favicon.svg', '/index.html'];
    const text = renderPwaBuildInfo({
      cacheName: 'playground-arcade-0123456789ab',
      precache,
    });

    const payload = JSON.parse(text) as Record<string, unknown>;
    expect(payload).toEqual({
      version: PWA_BUILD_INFO_VERSION,
      cacheName: 'playground-arcade-0123456789ab',
      precache,
      fileCount: precache.length,
    });
    expect(payload['version']).toBe(1);
    expect(Object.keys(payload)).toEqual(['version', 'cacheName', 'precache', 'fileCount']);
  });

  it('accepts collected entries in place of bare URLs', () => {
    const entries = collectPrecacheEntries(
      makeDist({ 'favicon.svg': '<svg/>', 'assets/app.js': 'console.log(1)' }),
    );

    const text = renderPwaBuildInfo({
      cacheName: computeCacheName(entries),
      precache: entries,
    });

    const payload = JSON.parse(text) as { precache: string[]; fileCount: number };
    expect(payload.precache).toEqual(['/assets/app.js', '/favicon.svg']);
    expect(payload.fileCount).toBe(2);
  });
});
