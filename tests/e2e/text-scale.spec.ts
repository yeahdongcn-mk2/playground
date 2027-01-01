import { defineTextScaleCases } from './text-scale-cases';

/**
 * Desktop Chromium entry for the shared large / xlarge text-scale matrix.
 *
 * Every assertion lives in `text-scale-cases.ts`; this file only wires it in.
 * The Pixel 7 and WebKit phone entries are `text-scale.mobile.spec.ts` and
 * `text-scale.mobile.webkit.spec.ts`, so all three projects run the exact same
 * pages, states, tiers and viewports.
 */
defineTextScaleCases();
