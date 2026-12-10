import { defineAchievementCases } from './achievements-cases';

/**
 * The Pixel 7 (`mobile`) entry for the shared achievements cases.
 *
 * The seeding, catalogue assertions, lobby projection, real Zhen Sha
 * settlement, save export / import round trip, report-history clearing and the
 * network probe all live in `achievements-cases.ts`; this file only wires the
 * module in, exactly like the desktop `achievements.spec.ts`. No test or
 * assertion may be copied here, so the Playwright projects cannot drift into
 * separately maintained copies.
 */
defineAchievementCases();
