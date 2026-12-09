import { defineSaveTransferCases } from './save-transfer-cases';

/**
 * The `mobile-webkit` entry point for the shared save-transfer cases.
 *
 * The body is the shared module, so the Chromium phone and WebKit entries
 * cannot drift into separately maintained copies of the export/import story.
 * WebKit in the pinned Playwright image supports both the real download event
 * and `setInputFiles`, so this entry runs the shared cases unskipped; a
 * skip here would have to name the specific browser limit inside this file and
 * point at real-Safari manual acceptance.
 */
defineSaveTransferCases();
