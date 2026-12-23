import { defineClassicKeyboardCases } from './classic-keyboard-cases';
import { defineTetrisMobileCases } from './tetris-mobile-cases';
import { defineTetrisDuelMobileCases } from './tetris-duel-cases';
import { defineTetrisResumeCases } from './tetris-resume-cases';
import { defineTetrisSettlementAchievementCases } from './settlement-achievement-cases';

/**
 * The Chromium `mobile` entry point for the shared tetris phone cases. The
 * WebKit entry is `tetris.mobile.webkit.spec.ts`; both wire the same module in.
 */
defineTetrisMobileCases();
defineTetrisResumeCases();
defineTetrisSettlementAchievementCases();
defineTetrisDuelMobileCases();
defineClassicKeyboardCases('tetris');
