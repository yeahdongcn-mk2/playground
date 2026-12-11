import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Installability shell (Issue #871): the manifest, the three raster icons and
 * the iOS home-screen meta tags are static assets, so they are checked straight
 * from the repository instead of a built `dist/`. The build only copies them.
 *
 * The checks pin the install contract: a parseable manifest with the fields a
 * browser needs, one PNG per declared size whose IHDR really matches, and the
 * HTML wiring that points at them while keeping the pre-existing head tags.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const MANIFEST_PATH = join(ROOT, 'public', 'manifest.webmanifest');
const INDEX_PATH = join(ROOT, 'index.html');

const ICON_SPECS = [
  { path: join(ROOT, 'public', 'icons', 'icon-192.png'), size: 192, purpose: 'any' },
  { path: join(ROOT, 'public', 'icons', 'icon-512.png'), size: 512, purpose: 'any' },
  {
    path: join(ROOT, 'public', 'icons', 'icon-512-maskable.png'),
    size: 512,
    purpose: 'maskable',
  },
] as const;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

interface PngHeader {
  width: number;
  height: number;
}

/** Read the PNG signature and IHDR dimensions without any image library. */
function readPngHeader(buffer: Buffer): PngHeader {
  expect(buffer.subarray(0, PNG_SIGNATURE.length)).toEqual(Buffer.from(PNG_SIGNATURE));

  const ihdrType = buffer.subarray(12, 16).toString('latin1');
  expect(ihdrType).toBe('IHDR');

  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Record<string, unknown>;
const indexHtml = readFileSync(INDEX_PATH, 'utf8');

/** GitHub Pages sub-path the installable shell must also work below. */
const PAGES_BASE = '/playground/';

/** Deployment bases the same static manifest must work from unchanged. */
const DEPLOYMENT_BASES = ['/', PAGES_BASE] as const;

/**
 * Resolve a manifest URL against the manifest's URL at one deployment base
 * (WHATWG rules).
 *
 * The shipped manifest is static, so it is served unchanged from `/` and from
 * `/playground/`. A relative value resolves below both; a root-absolute value
 * (`/`, `/icons/...`) resolves to the site root at `/playground/` and fails,
 * which makes the sub-path check falsifiable instead of passing at the root
 * only.
 */
function resolveAgainstManifestString(value: unknown, basePath: string): string {
  if (typeof value !== 'string') {
    throw new Error('manifest URL must be a string');
  }
  return new URL(value, `https://pages.invalid${basePath}manifest.webmanifest`).pathname;
}

describe('manifest.webmanifest', () => {
  it('is valid JSON with the install fields a browser reads', () => {
    expect(manifest.name).toBe('Playground Arcade');
    expect(typeof manifest.short_name).toBe('string');
    expect((manifest.short_name as string).length).toBeGreaterThan(0);
    expect(typeof manifest.description).toBe('string');
    expect((manifest.description as string).length).toBeGreaterThan(0);
    expect(manifest.lang).toBe('zh-CN');
    // The static manifest ships to any base, so it must stay relative: the
    // browser resolves these against `/manifest.webmanifest` or
    // `/playground/manifest.webmanifest` without a build-time rewrite.
    expect(typeof manifest.start_url).toBe('string');
    expect(typeof manifest.scope).toBe('string');
    for (const basePath of DEPLOYMENT_BASES) {
      expect(
        resolveAgainstManifestString(manifest.start_url, basePath),
        `start_url at ${basePath}`,
      ).toBe(basePath);
      expect(
        resolveAgainstManifestString(manifest.scope, basePath),
        `scope at ${basePath}`,
      ).toBe(basePath);
    }
    expect(manifest.display).toBe('standalone');
    expect(manifest.background_color).toBe('#070b14');
    expect(manifest.theme_color).toBe('#070b14');
  });

  it('declares the 192, 512 and maskable 512 PNG icons', () => {
    expect(Array.isArray(manifest.icons)).toBe(true);
    const icons = manifest.icons as Array<Record<string, unknown>>;

    expect(icons.length).toBeGreaterThanOrEqual(ICON_SPECS.length);
    for (const spec of ICON_SPECS) {
      const expectedSize = `${spec.size}x${spec.size}`;
      const icon = icons.find(
        (candidate) =>
          candidate.purpose === spec.purpose && candidate.sizes === expectedSize,
      );
      expect(icon, `missing ${expectedSize} ${spec.purpose} icon`).toBeDefined();
      expect(icon?.type).toBe('image/png');

      const src = icon?.src;
      expect(typeof src).toBe('string');
      // Relative to the manifest URL, so the icon resolves below both bases.
      // A root-absolute `/icons/...` resolves to the site root and fails here.
      const iconName = basename(spec.path);
      for (const basePath of DEPLOYMENT_BASES) {
        expect(
          resolveAgainstManifestString(src, basePath),
          `${iconName} at ${basePath}`,
        ).toBe(`${basePath}icons/${iconName}`);
      }

      const resolved = resolveAgainstManifestString(src, PAGES_BASE);
      const header = readPngHeader(
        readFileSync(join(ROOT, 'public', ...resolved.slice(PAGES_BASE.length).split('/'))),
      );
      expect(header).toEqual({ width: spec.size, height: spec.size });
    }
  });
});

describe('icons', () => {
  it('are PNGs whose IHDR matches the declared size', () => {
    for (const spec of ICON_SPECS) {
      const buffer = readFileSync(spec.path);
      expect(readPngHeader(buffer)).toEqual({ width: spec.size, height: spec.size });
    }
  });
});

describe('index.html install wiring', () => {
  it('links the manifest and the apple touch icon', () => {
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(indexHtml).toContain('<link rel="apple-touch-icon" href="/icons/icon-192.png" />');
  });

  it('opts into iOS standalone mode', () => {
    expect(indexHtml).toContain(
      '<meta name="apple-mobile-web-app-capable" content="yes" />',
    );
    expect(indexHtml).toContain(
      '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
    );
  });

  it('keeps the existing theme colour, favicon and description', () => {
    expect(indexHtml).toContain('<meta name="theme-color" content="#070b14" />');
    expect(indexHtml).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
    expect(indexHtml).toMatch(/<meta\s+name="description"/);
  });
});
