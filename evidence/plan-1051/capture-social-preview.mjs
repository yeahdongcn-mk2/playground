#!/usr/bin/env node
/**
 * Real hub capture for the 1200x630 social preview image (#1051 work0-t2).
 *
 * The link-preview card is not a mockup: this script opens the production
 * build's hub route (`/`) in the fixed Playwright container, waits for the
 * shared header's fonts / compositing and the hub hero to settle, and captures
 * the first screen at 1200x630 with DPR 1, dark theme and reduced motion. The
 * viewport-sized screenshot is written to `public/social-preview.png`, which
 * `index.html` points `og:image` at in the sibling task.
 *
 *   npm run build && npm run screenshots:container -- evidence/plan-1051/capture-social-preview.mjs
 *
 * The script declares the one `desktop` capture target and its own default
 * preview port through `--print-capture-targets`, so the container entry
 * injects the matching `CAPTURE_TARGET` and `PREVIEW_PORT` without a
 * `screenshots:*` package target. It is Chromium-only: the shared WebKit flags
 * are rejected because the declaration would still name `desktop` while the
 * bytes came from WebKit. Running the file with node against a host preview is
 * possible (`BASE_URL=... node evidence/...`), but only the container bytes are
 * the committed evidence.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { CAPTURE_REPO_ROOT } from '../../scripts/lib/capture-env.mjs';
import {
  CAPTURE_TARGET_IDS,
  PRINT_CAPTURE_TARGETS_FLAG,
  WEBKIT_FLAG,
  WEBKIT_NARROW_BEFORE_FLAG,
  WEBKIT_NARROW_FLAG,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureScreenshot,
  closeCaptureBrowser,
  createDesktopContext,
  engineLabel,
  launchCaptureBrowser,
  parseCaptureEngine,
  settleCapturePaint,
  startPreviewServer,
  stopPreviewServer,
} from '../../scripts/lib/capture-runtime.mjs';
import { assertPortAvailable, parsePreviewPort } from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import { assertRenderedArcadeHero } from './social-preview-content.mjs';
import {
  HUB_HERO_SELECTOR,
  settleHubHeroCompositing,
  settleSharedHeaderCompositing,
} from '../../scripts/lib/webkit-compositing-settle.mjs';

/** Repository-relative name of this script, used in its target declaration. */
const SCRIPT_NAME = 'evidence/plan-1051/capture-social-preview.mjs';

/** Rendered first-screen block the content guard reads (#1150). */
const HERO_CONTENT_SELECTOR = '.hero';

/** Script-owned preview port; `PREVIEW_PORT` overrides it at runtime. */
const DEFAULT_PREVIEW_PORT = 4360;

const ARGS = process.argv.slice(2);

/** The only argument this evidence capture accepts. */
const SUPPORTED_ARGS = new Set([PRINT_CAPTURE_TARGETS_FLAG]);

/** Shared flags `parseCaptureEngine` maps to WebKit. */
const WEBKIT_ARG_FLAGS = [
  WEBKIT_FLAG,
  WEBKIT_NARROW_FLAG,
  WEBKIT_NARROW_BEFORE_FLAG,
];

/**
 * Reject every argument this Chromium-only capture cannot honour.
 *
 * The committed PNG is a Chromium capture whose declaration names `desktop`.
 * Accepting a shared WebKit flag would run WebKit while the declaration still
 * said `desktop`, so the container would inject a desktop target and record a
 * WebKit pixel under the wrong fingerprint. Unknown flags are rejected too, so
 * a typo cannot silently fall back to the Chromium default.
 */
function assertSupportedArgs(args) {
  const webkitFlags = WEBKIT_ARG_FLAGS.filter((flag) => args.includes(flag));
  if (webkitFlags.length > 0) {
    throw new Error(
      `${SCRIPT_NAME} is a Chromium-only evidence capture; remove ` +
        `${webkitFlags.join(', ')}. Its committed social preview and desktop ` +
        'target fingerprint must stay a Chromium capture.',
    );
  }

  const unsupported = args.filter((arg) => !SUPPORTED_ARGS.has(arg));
  if (unsupported.length > 0) {
    throw new Error(
      `${SCRIPT_NAME} does not accept ${unsupported.join(', ')}. ` +
        `Supported arguments: ${[...SUPPORTED_ARGS].join(', ')}.`,
    );
  }
}

assertSupportedArgs(ARGS);

/**
 * This evidence capture always records the one desktop DPR-1 context.
 *
 * `--webkit` and every other target-changing flag are rejected above, so the
 * declaration is argv-independent and the container entry injects
 * `CAPTURE_TARGET=desktop`.
 */
function captureTargets(args) {
  void args;
  return [CAPTURE_TARGET_IDS.DESKTOP];
}

const DECLARED_CAPTURE_TARGETS = captureTargets(ARGS);
if (isPrintCaptureTargetsRequested(ARGS)) {
  printCaptureTargets(
    SCRIPT_NAME,
    DECLARED_CAPTURE_TARGETS,
    DEFAULT_PREVIEW_PORT,
  );
}

const HOST = '127.0.0.1';
const PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);
const ORIGIN = `http://${HOST}:${PORT}`;
const BASE_URL = process.env.BASE_URL ?? ORIGIN;
const OUTPUT_DIR = 'public';
const OUTPUT_FILE = 'social-preview.png';

/** Link-preview size Open Graph / Twitter cards expect (1200x630, DPR 1). */
const VIEWPORT = { width: 1200, height: 630 };

const ENGINE = parseCaptureEngine(ARGS);

/** Fail before a long browser launch when the production build is missing. */
function assertProductionBuild() {
  const entry = resolve(CAPTURE_REPO_ROOT, 'dist', 'index.html');
  if (!existsSync(entry)) {
    throw new Error(
      `Missing ${entry}: the social preview is captured from the production ` +
        'build. Run `npm run build` first (or set BASE_URL to a running preview).',
    );
  }
}

async function captureSocialPreview(browser) {
  const context = await createDesktopContext(browser, {
    viewport: VIEWPORT,
    screen: VIEWPORT,
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();

  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  // The hub hero is part of the first screen; its presence proves the hub
  // route rendered instead of an empty shell or an error page.
  await page.waitForSelector(HUB_HERO_SELECTOR);

  // #1150: refuse to replace the committed PNG when the build still renders
  // the retired first screen. The guard reads the rendered `.hero` itself (and
  // a unit test proves it passes that text, not a constant), so a stale
  // `dist/` (old headline / Vite + TypeScript + Phaser pitch) fails here,
  // before `captureScreenshot` can write the new image.
  await assertRenderedArcadeHero(page, HERO_CONTENT_SELECTOR, {
    source: `${SCRIPT_NAME} ${HERO_CONTENT_SELECTOR}`,
  });

  // Pin the shared header's blurred backdrop snapshot and the hero's
  // reduced-motion animation state before the screenshot (Issue #326 / #341).
  await settleSharedHeaderCompositing(page);
  await settleHubHeroCompositing(page);
  await settleCapturePaint(page);

  // A viewport screenshot (not fullPage): the link card must show the hub
  // first screen, and the two-frame gate refuses a transient raster.
  await captureScreenshot(page, OUTPUT_FILE, {
    engine: ENGINE,
    outputDir: OUTPUT_DIR,
    fullPage: false,
    animations: 'allow',
    stable: true,
  });

  await context.close();
}

let server = null;

try {
  if (!process.env.BASE_URL) {
    assertProductionBuild();
    // Fail with the real cause when the port is taken; otherwise the readiness
    // probe would connect to the other server.
    await assertPortAvailable(PORT, HOST);
    server = startPreviewServer({
      host: HOST,
      port: PORT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForPreviewServer(server, { origin: ORIGIN, port: PORT });
  }

  const browser = await launchCaptureBrowser(ENGINE);
  try {
    await captureSocialPreview(browser);
  } finally {
    await closeCaptureBrowser(browser);
  }

  assertAllDeclaredCaptureTargets(DECLARED_CAPTURE_TARGETS, {
    source: SCRIPT_NAME,
  });
  console.log(
    `Wrote ${OUTPUT_DIR}/${OUTPUT_FILE} (${VIEWPORT.width}x${VIEWPORT.height}, ` +
      `DPR 1) on ${engineLabel(ENGINE)}`,
  );
} finally {
  stopPreviewServer(server);
  server = null;
}
