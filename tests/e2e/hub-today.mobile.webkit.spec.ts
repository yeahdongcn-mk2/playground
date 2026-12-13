import { defineHubTodayCases } from './hub-today-cases';

/**
 * WebKit `mobile-webkit` (iPhone SE (3rd gen)) entry for the shared lobby
 * today-progress closed loop.
 *
 * The assertions live in `hub-today-cases.ts`; this file only wires them in.
 * The desktop and Chromium phone entries are `hub-today.spec.ts` and
 * `hub-today.mobile.spec.ts`; all three wire the same module in, so the three
 * Playwright projects cannot drift into separately maintained copies.
 */
defineHubTodayCases();
