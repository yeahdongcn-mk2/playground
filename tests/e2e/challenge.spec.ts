import { defineChallengeCases } from './challenge-cases';

/*
 * Desktop entry for the shared challenge closed-loop cases.
 *
 * The assertions, fixed seed and engine mirrors live in `challenge-cases.ts`
 * so the Chromium phone and WebKit phone entries execute the same group. This
 * file stays a thin wiring point: the desktop project keeps exactly two
 * Playwright cases and the documented manifest counts do not move.
 */
defineChallengeCases();
