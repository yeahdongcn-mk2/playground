import { defineDailyCases } from './daily-cases';

/**
 * The Chromium `mobile` entry point for the shared daily-page cases. The WebKit
 * entry is `daily.mobile.webkit.spec.ts`; both wire the same module in as the
 * desktop `daily.spec.ts`, so Chromium and WebKit cannot drift apart.
 */
defineDailyCases();
