import { defineRecordsRecordCases } from './records-record-cases';

/**
 * Desktop Chromium entry for the shared record-settlement cases.
 *
 * The Chromium mobile and WebKit entries are `records-record.mobile.spec.ts`
 * and `records-record.mobile.webkit.spec.ts`; all three wire the same module
 * in, so the three projects cannot drift into separately maintained copies.
 */
defineRecordsRecordCases();
