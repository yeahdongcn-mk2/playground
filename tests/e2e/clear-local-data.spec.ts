import { defineClearLocalDataCases } from './clear-local-data-cases';

/**
 * Desktop Chromium entry for the shared clear-local-data closed loop.
 *
 * Every assertion lives in `clear-local-data-cases.ts`; this file only wires
 * the module in. The Pixel 7 and WebKit entries are
 * `clear-local-data.mobile.spec.ts` and
 * `clear-local-data.mobile.webkit.spec.ts`; all three wire the same module in,
 * so the three Playwright projects cannot drift into separately maintained
 * copies.
 */
defineClearLocalDataCases();
