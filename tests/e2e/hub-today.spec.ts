import { defineHubTodayCases } from './hub-today-cases';

/**
 * Desktop Chromium entry for the shared lobby today-progress closed loop.
 *
 * The assertions live in `hub-today-cases.ts`; this file only wires them in.
 * The Chromium phone and WebKit entries are `hub-today.mobile.spec.ts` and
 * `hub-today.mobile.webkit.spec.ts`; all three wire the same module in, so the
 * three Playwright projects cannot drift into separately maintained copies.
 */
defineHubTodayCases();
