import { defineRecordsCases } from './records-cases';

/**
 * The `mobile-webkit` entry point for the shared records cases. The body is
 * the shared module, so Chromium and WebKit cannot drift apart.
 */
defineRecordsCases();
