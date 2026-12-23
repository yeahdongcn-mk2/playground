import { defineClassicKeyboardCases } from './classic-keyboard-cases';
import { defineTetrisMobileCases } from './tetris-mobile-cases';
import { defineTetrisDuelMobileCases } from './tetris-duel-cases';
import { defineTetrisResumeCases } from './tetris-resume-cases';
import { defineTetrisSettlementAchievementCases } from './settlement-achievement-cases';

/**
 * The `mobile-webkit` entry point for the shared tetris phone cases. The body
 * is the shared module, so Chromium and WebKit cannot drift apart.
 */
defineTetrisMobileCases();
defineTetrisResumeCases();
defineTetrisSettlementAchievementCases();
defineTetrisDuelMobileCases();
defineClassicKeyboardCases('tetris');
