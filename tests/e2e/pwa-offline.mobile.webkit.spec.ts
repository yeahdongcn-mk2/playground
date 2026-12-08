import { definePwaOfflineCases } from './pwa-offline-cases';

/**
 * The `mobile-webkit` entry for the shared PWA offline cases (Issue #872
 * work0-0). The fixed clock, online warm-up, cache contract and every
 * assertion live in `pwa-offline-cases.ts`; this file only wires the module
 * in, exactly like the desktop `pwa-offline.spec.ts` and the Pixel 7
 * `pwa-offline.mobile.spec.ts`. No test or assertion may be copied here, so
 * the three projects cannot drift apart.
 *
 * Playwright WebKit still does not prove real iOS: passing here is simulated
 * WebKit on Linux, and the real iOS offline shell still needs manual
 * acceptance.
 */
definePwaOfflineCases();
