import { defineAboutCases } from './about-cases';

/**
 * Chromium `mobile` (Pixel 7) entry for the shared about-page closed loop.
 *
 * The assertions live in `about-cases.ts`; this file only wires them in. The
 * desktop and WebKit entries are `about.spec.ts` and
 * `about.mobile.webkit.spec.ts`; all three wire the same module in, so the
 * three Playwright projects cannot drift into separately maintained copies.
 */
defineAboutCases();
