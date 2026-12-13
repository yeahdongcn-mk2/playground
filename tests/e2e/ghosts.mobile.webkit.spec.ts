import { defineGhostsCases, defineHubGhostEntryCases } from './ghosts-cases';

/**
 * The `mobile-webkit` (iPhone SE (3rd gen) 375×667) entry for the shared ghost
 * cases.
 *
 * This file only wires `defineGhostsCases()` (ghost wall) and
 * `defineHubGhostEntryCases()` (lobby ghost-wall entry) in, exactly like the
 * desktop `ghosts.spec.ts` and the Pixel 7 `ghosts.mobile.spec.ts`. No test or
 * assertion may be copied here, so the three Playwright projects cannot drift
 * into separately maintained copies.
 *
 * The shared cases only touch the DOM, `localStorage` / `sessionStorage` and
 * route hashes, so every case runs on WebKit without a skip; none of them
 * downloads a file or uses a file API that WebKit restricts.
 *
 * Playwright WebKit is simulated WebKit on Linux, not real iOS Safari; a green
 * run here is not a substitute for manual acceptance on a real iPhone.
 */
defineGhostsCases();
defineHubGhostEntryCases();
