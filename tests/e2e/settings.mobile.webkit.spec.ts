import { defineSettingsCases } from './settings-cases';

/**
 * WebKit `mobile-webkit` (iPhone SE (3rd gen)) entry for the shared settings
 * closed loop.
 *
 * Every assertion lives in `settings-cases.ts`; this file only wires the
 * module in. The desktop Chromium and Chromium phone entries call the same
 * `defineSettingsCases()` from `settings.spec.ts` and
 * `settings.mobile.spec.ts`, so the three projects cannot drift into
 * separately maintained copies.
 */
defineSettingsCases();
