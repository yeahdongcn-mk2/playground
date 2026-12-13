import { defineGhostsCases, defineHubGhostEntryCases } from './ghosts-cases';

/**
 * Desktop Chromium entry for the shared ghost cases.
 *
 * The ghost wall seeding, list assertions, empty state, two-step clear, replay
 * link and 320 x 640 / touch-target / zero-network checks live in
 * `ghosts-cases.ts`; the lobby ghost-wall entry cases (empty and seeded ledger,
 * `enter-ghosts` anchor / click-through to `#/ghosts` / browser Back, newest
 * result / duration replay, 320 x 640 first screen / 44px targets) live in
 * the same module under `defineHubGhostEntryCases()`. This file only wires both
 * functions in, so the assertions stay in one place and are not copied here.
 * The Pixel 7 entry is `ghosts.mobile.spec.ts`, the WebKit entry is
 * `ghosts.mobile.webkit.spec.ts`, and both call the same two functions, so the
 * three projects cannot drift into separately maintained copies.
 */
defineGhostsCases();
defineHubGhostEntryCases();
