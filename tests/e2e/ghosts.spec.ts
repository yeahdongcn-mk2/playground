import { defineGhostsCases } from './ghosts-cases';

/**
 * Desktop Chromium entry for the shared ghost wall cases.
 *
 * The seeding, list assertions, empty state, two-step clear, replay link and
 * 320 x 640 / touch-target / zero-network checks all live in `ghosts-cases.ts`;
 * this file only wires the module in. The Pixel 7 entry is
 * `ghosts.mobile.spec.ts` and calls the same `defineGhostsCases()`, so the two
 * projects cannot drift into separately maintained copies.
 */
defineGhostsCases();
