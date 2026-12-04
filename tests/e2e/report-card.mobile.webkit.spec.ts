import { defineReportCardMobileCases } from './report-card-mobile-cases';

/**
 * The `mobile-webkit` entry point for the shared report-card phone cases. The
 * body is the shared module, so Chromium and WebKit cannot drift apart.
 */
defineReportCardMobileCases();
