import { defineDailyCases } from './daily-cases';

/**
 * Desktop Chromium entry for the shared daily-page cases.
 *
 * The assertions live in `daily-cases.ts`; this file only wires them in. The
 * Chromium phone and WebKit entries are #836's follow-up, so the documented
 * desktop / total manifest counts move by exactly the two cases below.
 */
defineDailyCases();
