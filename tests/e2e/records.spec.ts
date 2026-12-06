import { defineRecordsCases } from './records-cases';

/**
 * Desktop Chromium entry for the shared records cases.
 *
 * The Chromium mobile and WebKit entries are `records.mobile.spec.ts` and
 * `records.mobile.webkit.spec.ts`; all three wire the same module in, so the
 * three projects cannot drift into separately maintained copies.
 */
defineRecordsCases();
