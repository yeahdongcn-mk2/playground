import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import {
  PAGES_SITE_URL,
  resolvePagesBasePath,
  resolveSocialPreviewUrl,
  SITE_URL_PLACEHOLDER,
  SOCIAL_PREVIEW_URL_PLACEHOLDER,
} from './scripts/lib/pages-deploy.mjs';

/**
 * Room-service origin the e2e preview proxy keeps using when the demo does
 * not override it. It must match `ONLINE_ROOM_SERVER_PORT` in
 * `tests/e2e/online-room-constants.ts`; the build config deliberately keeps a
 * literal instead of importing test code.
 */
export const DEFAULT_ROOM_PROXY_TARGET = 'http://127.0.0.1:4176';

/**
 * Absolute path to the Phaser build that ships Arcade Physics without
 * Matter.js.
 *
 * `phaser-arcade-physics.js` is not listed in the package's `exports` map, so
 * it cannot be imported as a package subpath. Resolve the package entry
 * instead and swap the file name inside its `dist/` directory. The source
 * keeps importing the bare `phaser` specifier and TypeScript keeps using the
 * package's declarations; only the bundler resolves a different build.
 */
export const PHASER_ARCADE_PHYSICS_BUILD = join(
  dirname(createRequire(import.meta.url).resolve('phaser')),
  'phaser-arcade-physics.js',
);

/**
 * Alias the bare `phaser` specifier to the Arcade Physics build.
 *
 * The `^phaser$` pattern is deliberate: deep imports such as
 * `phaser/src/...` must keep resolving through the package itself.
 */
export const PHASER_ALIAS = {
  find: /^phaser$/,
  replacement: PHASER_ARCADE_PHYSICS_BUILD,
} as const;

/**
 * Resolve the preview `/ws` proxy target from the environment.
 *
 * `npm run demo` starts the site preview with `DEMO_ROOM_URL` pointing at the
 * room service it just launched, so the same-origin socket reaches that port.
 * A plain `npm run preview` (the e2e suite) leaves it unset or blank and keeps
 * the historic 4176 target, so changing the demo defaults cannot silently move
 * the e2e proxy.
 */
export function resolveRoomProxyTarget(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const configured = env.DEMO_ROOM_URL?.trim() ?? '';
  return configured === '' ? DEFAULT_ROOM_PROXY_TARGET : configured;
}

/**
 * Resolve the Vite `base` from the Pages deployment contract.
 *
 * `PAGES_BASE_PATH` is the single source of truth for the published sub-path:
 * a missing or blank value keeps the site at `/`, while
 * `PAGES_BASE_PATH=/playground/` makes Vite emit `/playground/…` URLs. Invalid
 * values throw `PagesDeployError` before any file is written, so a bad base can
 * never produce a half-published build.
 */
export function resolveViteBase(env: NodeJS.ProcessEnv = process.env): string {
  return resolvePagesBasePath(env);
}

/**
 * Replace the social preview placeholders of `index.html` in dev and build.
 *
 * Open Graph and Twitter Card crawlers do not resolve relative image URLs, so
 * the source document keeps `%SITE_URL%` / `%SOCIAL_PREVIEW_URL%` placeholders
 * and this plugin fills both with the absolute deployment URLs. It runs at the
 * start of Vite's HTML pipeline (`order: 'pre'`), which covers `vite` and
 * `vite build` alike, and the values come from the Pages deployment contract
 * instead of the served base path: a crawler reads the public site, not the
 * local origins Vite uses in dev.
 */
export function socialPreviewHtmlPlugin(): Plugin {
  const siteUrl = PAGES_SITE_URL;
  const previewUrl = resolveSocialPreviewUrl(siteUrl);
  return {
    name: 'playground:social-preview-meta',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html
          .replaceAll(SITE_URL_PLACEHOLDER, siteUrl)
          .replaceAll(SOCIAL_PREVIEW_URL_PLACEHOLDER, previewUrl);
      },
    },
  };
}

export default defineConfig({
  plugins: [socialPreviewHtmlPlugin()],
  // GitHub Pages publishes below /playground/; PAGES_BASE_PATH switches the
  // emitted asset URLs without changing the default local build.
  base: resolveViteBase(),
  resolve: {
    alias: [PHASER_ALIAS],
  },
  build: {
    target: 'es2022',
    // Phaser is a large engine chunk, but it is only fetched when a 2D game
    // starts. The small shell stays below the default warning limit.
    chunkSizeWarningLimit: 1600,
  },
  server: {
    port: 5173,
  },
  preview: {
    // The browser always opens the room socket as same-origin `/ws` against
    // the preview site; forward the upgrade to the room service. This is
    // test/dev infrastructure only and does not change the production build.
    proxy: {
      '/ws': {
        // The demo passes its room origin through DEMO_ROOM_URL; the e2e
        // suite leaves it unset and keeps the 4176 target defined above.
        target: resolveRoomProxyTarget(),
        ws: true,
      },
    },
  },
});
