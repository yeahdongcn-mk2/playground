import { defineDailyCases } from './daily-cases';

/**
 * The `mobile-webkit` entry point for the shared daily-page cases. The body is
 * the shared module, so Chromium and WebKit cannot drift apart.
 */
defineDailyCases();
