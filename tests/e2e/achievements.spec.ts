import { defineAchievementCases } from './achievements-cases';

/**
 * Desktop Chromium entry for the shared achievements cases.
 *
 * The seeding, catalogue assertions, lobby projection, real Zhen Sha
 * settlement, save export / import round trip, report-history clearing and the
 * offline probe all live in `achievements-cases.ts`; this file only wires the
 * module in. The Pixel 7 and WebKit entries must call the same
 * `defineAchievementCases()` instead of copying an assertion, so the projects
 * cannot drift into separately maintained copies.
 */
defineAchievementCases();
