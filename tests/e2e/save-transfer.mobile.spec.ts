import { defineSaveTransferCases } from './save-transfer-cases';

/**
 * The Chromium `mobile` entry point for the shared save-transfer cases.
 *
 * The Chromium phone must exercise the real download and file-input paths like
 * the desktop entry, so this file only wires `defineSaveTransferCases()` in and
 * never skips. The WebKit entry is `save-transfer.mobile.webkit.spec.ts`, which
 * wires the same module in instead of copying an assertion.
 */
defineSaveTransferCases();
