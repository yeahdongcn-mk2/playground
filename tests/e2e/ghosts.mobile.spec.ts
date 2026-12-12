import { defineGhostsCases } from './ghosts-cases';

/**
 * The Chromium `mobile` (Pixel 7) entry for the shared ghost wall cases.
 *
 * This file only wires `defineGhostsCases()` in, exactly like the desktop
 * `ghosts.spec.ts`; no test or assertion may be copied here, so the two
 * Playwright projects cannot drift into separately maintained copies.
 */
defineGhostsCases();
