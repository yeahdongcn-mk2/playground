import { defineGhostsCases, defineHubGhostEntryCases } from './ghosts-cases';

/**
 * The Chromium `mobile` (Pixel 7) entry for the shared ghost cases.
 *
 * This file only wires `defineGhostsCases()` (ghost wall) and
 * `defineHubGhostEntryCases()` (lobby ghost-wall entry) in, exactly like the
 * desktop `ghosts.spec.ts` and the WebKit `ghosts.mobile.webkit.spec.ts`; no
 * test or assertion may be copied here, so the three Playwright projects cannot
 * drift into separately maintained copies.
 */
defineGhostsCases();
defineHubGhostEntryCases();
