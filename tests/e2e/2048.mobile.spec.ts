import { defineClassicKeyboardCases } from './classic-keyboard-cases';
import { define2048MobileCases } from './2048-mobile-cases';
import { define2048ResumeCases } from './2048-resume-cases';
import { define2048SettlementAchievementCases } from './settlement-achievement-cases';

/**
 * The Chromium `mobile` entry point for the shared 2048 phone cases. The WebKit
 * entry is `2048.mobile.webkit.spec.ts`; both wire the same module in.
 */
define2048MobileCases();
define2048SettlementAchievementCases();
define2048ResumeCases();
defineClassicKeyboardCases('2048');
