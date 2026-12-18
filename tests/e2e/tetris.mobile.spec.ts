import { defineTetrisMobileCases } from './tetris-mobile-cases';
import { defineTetrisSettlementAchievementCases } from './settlement-achievement-cases';

/**
 * The Chromium `mobile` entry point for the shared tetris phone cases. The
 * WebKit entry is `tetris.mobile.webkit.spec.ts`; both wire the same module in.
 */
defineTetrisMobileCases();
defineTetrisSettlementAchievementCases();
