import { definePwaOfflineCases } from './pwa-offline-cases';

/**
 * The Pixel 7 (`mobile`) entry for the shared PWA offline cases (Issue #872
 * work0-0). The fixed clock, online warm-up, cache contract and every
 * assertion live in `pwa-offline-cases.ts`; this file only wires the module
 * in, exactly like the desktop `pwa-offline.spec.ts` and the WebKit
 * `pwa-offline.mobile.webkit.spec.ts`. No test or assertion may be copied
 * here, so the three projects cannot drift apart.
 */
definePwaOfflineCases();
