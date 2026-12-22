import { defineZhenShaKeyboardCases } from './zhen-sha-keyboard-cases';
import { defineZhenShaResumeCases } from './zhen-sha-resume-cases';
import { defineZhenShaSettlementAchievementCases } from './settlement-achievement-cases';

/**
 * Pixel 7 (Chromium) entry for the shared Zhen Sha settlement achievement
 * cases. Every assertion lives in `settlement-achievement-cases.ts`, so this
 * entry only wires the shared module like the desktop and WebKit entries.
 */
defineZhenShaSettlementAchievementCases();
defineZhenShaResumeCases();
defineZhenShaKeyboardCases();
