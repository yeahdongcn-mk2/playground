import { defineTextScaleCases } from './text-scale-cases';

/**
 * WebKit `mobile-webkit` (iPhone SE (3rd gen)) entry for the shared large /
 * xlarge text-scale matrix.
 *
 * The assertions live in `text-scale-cases.ts`; this file only wires them in.
 * The desktop and Chromium phone entries are `text-scale.spec.ts` and
 * `text-scale.mobile.spec.ts`, so the three projects cannot run different
 * assertions.
 */
defineTextScaleCases();
