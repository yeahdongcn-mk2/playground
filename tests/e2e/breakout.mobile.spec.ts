import { defineClassicKeyboardCases } from './classic-keyboard-cases';
import { defineBreakoutMobileCases } from './breakout-mobile-cases';
import { defineBreakoutResumeCases } from './breakout-resume-cases';
import { defineBreakoutSettlementAchievementCases } from './settlement-achievement-cases';

/**
 * The Chromium `mobile` entry point for the shared breakout phone cases. The
 * WebKit entry is `breakout.mobile.webkit.spec.ts`; both wire the same module
 * in.
 */
defineBreakoutMobileCases();
defineBreakoutSettlementAchievementCases();
defineBreakoutResumeCases();
defineClassicKeyboardCases('breakout');
