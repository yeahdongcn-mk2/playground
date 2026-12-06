import { defineRecordsRecordCases } from './records-record-cases';

/**
 * The `mobile-webkit` entry point for the shared record-settlement cases. The
 * body is the shared module, so Chromium and WebKit cannot drift apart.
 */
defineRecordsRecordCases();
