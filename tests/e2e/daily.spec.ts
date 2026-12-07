import { defineDailyCases } from './daily-cases';

/**
 * Desktop Chromium entry for the shared daily-page cases.
 *
 * The assertions live in `daily-cases.ts`; this file only wires them in. The
 * Chromium phone and WebKit entries are `daily.mobile.spec.ts` and
 * `daily.mobile.webkit.spec.ts`; all three wire the same module in, so the
 * three projects cannot drift into separately maintained copies.
 */
defineDailyCases();
