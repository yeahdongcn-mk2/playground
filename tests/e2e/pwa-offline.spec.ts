import { definePwaOfflineCases } from './pwa-offline-cases';

/**
 * Desktop Chromium entry for the shared offline cases (Issue #872 work0-0).
 *
 * The fixed clock, warm-up, cache contract and every assertion live in
 * `pwa-offline-cases.ts`; this file only wires the module in. The Chromium
 * phone and WebKit entries are a follow-up task and will call the same
 * `definePwaOfflineCases()` so the projects cannot drift into separate copies.
 */
definePwaOfflineCases();
