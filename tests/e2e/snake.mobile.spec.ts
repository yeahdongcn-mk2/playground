import { defineClassicKeyboardCases } from './classic-keyboard-cases';
import { defineSnakeDuelMobileCases } from './snake-duel-cases';
import { defineSnakeMobileCases } from './snake-mobile-cases';
import { defineSnakeResumeCases } from './snake-resume-cases';
import { defineSnakeSettlementAchievementCases } from './settlement-achievement-cases';

/**
 * The Chromium `mobile` entry point for the shared snake phone cases. The
 * WebKit entry is `snake.mobile.webkit.spec.ts`; both wire the same module in.
 */
defineSnakeMobileCases();
defineSnakeResumeCases();
defineSnakeSettlementAchievementCases();
defineSnakeDuelMobileCases();
defineClassicKeyboardCases('snake');
