import { defineSnakeMobileCases } from './snake-mobile-cases';
import { defineSnakeSettlementAchievementCases } from './settlement-achievement-cases';

/**
 * The Chromium `mobile` entry point for the shared snake phone cases. The
 * WebKit entry is `snake.mobile.webkit.spec.ts`; both wire the same module in.
 */
defineSnakeMobileCases();
defineSnakeSettlementAchievementCases();
