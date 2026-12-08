import { definePwaOfflineCases } from './pwa-offline-cases';

/**
 * Desktop Chromium entry for the shared offline cases (Issue #872 work0-0).
 *
 * The fixed clock, warm-up, cache contract and every assertion live in
 * `pwa-offline-cases.ts`; this file only wires the module in. The Chromium
 * phone entry `pwa-offline.mobile.spec.ts` and the WebKit entry
 * `pwa-offline.mobile.webkit.spec.ts` call the same `definePwaOfflineCases()`,
 * so the three projects cannot drift into separate copies.
 */
definePwaOfflineCases();
