import { defineAchievementCases } from './achievements-cases';

/**
 * The `mobile-webkit` (iPhone SE (3rd gen)) entry point for the achievements
 * wall cases.
 *
 * Every seeded session, catalogue assertion, lobby projection, real Zhen Sha
 * settlement, save export / import round trip, report-history clearing and
 * offline probe lives in `achievements-cases.ts`; this file only wires the
 * shared module in, exactly like the desktop `achievements.spec.ts` and the
 * Pixel 7 `achievements.mobile.spec.ts`. No assertion is copied here, so the
 * three projects cannot drift into separately maintained copies.
 *
 * Playwright WebKit is simulated WebKit on Linux, not real iOS Safari; a green
 * run here is not a substitute for manual acceptance on a real iPhone.
 */
defineAchievementCases();
