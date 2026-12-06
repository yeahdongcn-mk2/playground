import { defineRecordsCases } from './records-cases';

/**
 * The Chromium `mobile` entry point for the shared records cases. The WebKit
 * entry is `records.mobile.webkit.spec.ts`; both wire the same module in.
 */
defineRecordsCases();
