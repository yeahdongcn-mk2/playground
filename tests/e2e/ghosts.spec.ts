import { defineGhostsCases, defineHubGhostEntryCases } from './ghosts-cases';

/**
 * Desktop Chromium entry for the shared ghost cases.
 *
 * The ghost wall seeding, list assertions, empty state, two-step clear, replay
 * link and 320 x 640 / touch-target / zero-network checks live in
 * `ghosts-cases.ts`; the lobby「本机幽灵」entry cases (empty ledger, newest
 * result / duration, click and Enter replay, 320 x 640 / 44px target) live in
 * the same module under `defineHubGhostEntryCases()`. This file only wires both
 * functions in, so the assertions stay in one place and are not copied here.
 * The Pixel 7 entry is `ghosts.mobile.spec.ts`, the WebKit entry is
 * `ghosts.mobile.webkit.spec.ts`, and both call the same two functions, so the
 * three projects cannot drift into separately maintained copies.
 */
defineGhostsCases();
defineHubGhostEntryCases();
