import { defineAboutCases } from './about-cases';

/**
 * WebKit `mobile-webkit` (iPhone SE (3rd gen)) entry for the shared about-page
 * closed loop.
 *
 * The assertions live in `about-cases.ts`; this file only wires them in. The
 * desktop and Chromium phone entries are `about.spec.ts` and
 * `about.mobile.spec.ts`; all three wire the same module in, so the three
 * Playwright projects cannot drift into separately maintained copies.
 */
defineAboutCases();
