import { defineConfig, type Plugin } from 'vite';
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
  build: {
    target: 'es2022',
    // Preload dependency-table dedup assessment (Issue #2290/t5): Vite 8 emits
    // `const __vite__mapDeps = ...` inline in every chunk that has a dynamic
    // import. Its `vite:build-import-analysis` plugin hard-codes that template
    // per chunk and exposes no config to hoist the table into a shared runtime
    // module. The nearby options do not give a lossless reduction either:
    // - `modulePreload.resolveDependencies` only filters/reorders one chunk's
    //   dependency list; dropping entries would change preload semantics;
    // - `modulePreload: false` drops JS dependency preloading for dynamic
    //   imports altogether (lossy);
    // - `experimental.renderBuiltUrl` only rewrites the URL strings, so the
    //   array stays inline, and Vite warns it is unsupported together with
    //   `chunkImportMap`;
    // - `build.chunkImportMap` (experimental) adds an import-map asset and
    //   HTML import map while leaving every emitted `__vite__mapDeps` table in
    //   place at the same total size (measured: 6 tables, 2,648 B both ways).
    // Hoisting the tables with a custom post-build plugin would add a shared
    // chunk/request and rewriting risk to remove only the ~0.6 KB of
    // duplicated URL entries across the current build, so the lossless choice
    // is to keep Vite's default per-chunk tables.
    // `tests/unit/vite-preload-deps.test.ts` locks this config contract and the
    // emitted preload table/preload link behaviour.
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Keep the pure shared helpers in one eager chunk. The tests, links,
          // records and page helpers all import this layer, so letting
          // Rolldown split it per module duplicates the same predicates and
          // codecs across lazy chunks. Only pure share/core modules are named
          // here; page and game runtime modules stay lazy.
          groups: [
            {
              name: 'shared',
              test: /src[\\/](?:core[\\/]validation|share[\\/](?:base64url|utf8|link-codec|report-card|report-card-wire|report-summary|stored-entries|game-titles|difficulty|report-time))\.ts$/,
            },
          ],
        },
      },
    },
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
