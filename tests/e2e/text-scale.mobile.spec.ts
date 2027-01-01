import { defineTextScaleCases } from './text-scale-cases';

/**
 * Chromium `mobile` (Pixel 7) entry for the shared large / xlarge text-scale
 * matrix.
 *
 * The assertions live in `text-scale-cases.ts`; this file only wires them in.
 * The desktop and WebKit entries are `text-scale.spec.ts` and
 * `text-scale.mobile.webkit.spec.ts`, so the three projects cannot drift into
 * separately maintained copies.
 */
defineTextScaleCases();
