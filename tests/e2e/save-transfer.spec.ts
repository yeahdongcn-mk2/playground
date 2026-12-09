import { defineSaveTransferCases } from './save-transfer-cases';

/**
 * Desktop Chromium entry for the shared save-transfer cases.
 *
 * The seeded context A, the real export download, the clean context B, the
 * rejections and every assertion live in `save-transfer-cases.ts`; this file
 * only wires the module in. A later Chromium phone or WebKit entry must call
 * the same `defineSaveTransferCases()` instead of copying an assertion, so the
 * projects cannot drift into separately maintained copies.
 */
defineSaveTransferCases();
