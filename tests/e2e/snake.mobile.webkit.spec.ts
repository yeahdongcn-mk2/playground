import { defineClassicKeyboardCases } from './classic-keyboard-cases';
import { defineSnakeDuelMobileCases } from './snake-duel-cases';
import { defineSnakeMobileCases } from './snake-mobile-cases';
import { defineSnakeResumeCases } from './snake-resume-cases';
import { defineSnakeSettlementAchievementCases } from './settlement-achievement-cases';

/**
 * The `mobile-webkit` entry point for the shared snake phone cases. The body
 * is the shared module, so Chromium and WebKit cannot drift apart.
 */
defineSnakeMobileCases();
defineSnakeResumeCases();
defineSnakeSettlementAchievementCases();
defineSnakeDuelMobileCases();
defineClassicKeyboardCases('snake');
