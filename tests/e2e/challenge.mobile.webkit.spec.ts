import { defineChallengeCases } from './challenge-cases';

/**
 * The `mobile-webkit` (iPhone SE (3rd gen)) entry point for the shared
 * challenge closed-loop cases. The body is the shared module, so the WebKit
 * engine runs the same assertions as the desktop and Chromium phone entries
 * without a second copy drifting apart.
 */
defineChallengeCases();
