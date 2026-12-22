import { defineClassicKeyboardCases } from './classic-keyboard-cases';
import { defineBreakoutMobileCases } from './breakout-mobile-cases';
import { defineBreakoutResumeCases } from './breakout-resume-cases';
import { defineBreakoutSettlementAchievementCases } from './settlement-achievement-cases';

/**
 * The `mobile-webkit` entry point for the shared breakout phone cases. The body
 * is the shared module, so Chromium and WebKit cannot drift apart.
 */
defineBreakoutMobileCases();
defineBreakoutSettlementAchievementCases();
defineBreakoutResumeCases();
defineClassicKeyboardCases('breakout');
