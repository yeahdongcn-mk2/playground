import { defineSettingsCases } from './settings-cases';

/**
 * Desktop Chromium entry for the shared settings closed loop.
 *
 * Every assertion lives in `settings-cases.ts`; this file only wires the
 * module in. The Pixel 7 and WebKit phone entries call the same
 * `defineSettingsCases()` from `settings.mobile.spec.ts` and
 * `settings.mobile.webkit.spec.ts`, so the three projects cannot drift into
 * separately maintained copies.
 */
defineSettingsCases();
