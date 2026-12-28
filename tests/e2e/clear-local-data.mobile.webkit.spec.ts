import { defineClearLocalDataCases } from './clear-local-data-cases';

/**
 * WebKit `mobile-webkit` (iPhone SE (3rd gen)) entry for the shared
 * clear-local-data closed loop.
 *
 * Every assertion lives in `clear-local-data-cases.ts`; this file only wires
 * the module in. The desktop Chromium and Chromium phone entries are
 * `clear-local-data.spec.ts` and `clear-local-data.mobile.spec.ts`; all three
 * wire the same module in, so the three Playwright projects cannot drift into
 * separately maintained copies.
 */
defineClearLocalDataCases();
