import { defineChallengeCases } from './challenge-cases';

/**
 * The Chromium `mobile` (Pixel 7) entry point for the shared challenge
 * closed-loop cases. The desktop entry is `challenge.spec.ts` and the WebKit
 * entry is `challenge.mobile.webkit.spec.ts`; all three wire the same module
 * in, so input and clipboard differences stay inside `challenge-cases.ts` and
 * the assertions cannot drift between projects.
 */
defineChallengeCases();
