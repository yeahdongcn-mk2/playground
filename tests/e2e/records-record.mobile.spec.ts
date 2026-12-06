import { defineRecordsRecordCases } from './records-record-cases';

/**
 * The Chromium `mobile` entry point for the shared record-settlement cases.
 * The WebKit entry is `records-record.mobile.webkit.spec.ts`; both wire the
 * same module in.
 */
defineRecordsRecordCases();
