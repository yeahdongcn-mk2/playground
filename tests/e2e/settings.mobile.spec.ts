import { defineSettingsCases } from './settings-cases';

/**
 * Chromium `mobile` (Pixel 7) entry for the shared settings closed loop.
 *
 * Every assertion lives in `settings-cases.ts`; this file only wires the
 * module in. The desktop Chromium and WebKit phone entries call the same
 * `defineSettingsCases()` from `settings.spec.ts` and
 * `settings.mobile.webkit.spec.ts`, so the three projects cannot drift into
 * separately maintained copies.
 */
defineSettingsCases();
