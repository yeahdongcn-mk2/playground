import { describe, expect, it } from 'vitest';
import { REPORT_SUMMARY_GAME_IDS } from '../../src/share/report-summary';
import {
  REPORT_CARD_SCENARIOS,
  REPORT_SAVE_BUTTON_SELECTOR,
  SHARED_SAVE_SCENARIOS,
  ZHEN_SHA_SAVE_SCENARIO,
  ZHEN_SHA_SAVE_SEAL_SELECTOR,
} from '../e2e/report-card-cases';

/**
 * Drift guard for the shared report-card e2e scenario table.
 *
 * The desktop spec is only as good as the table it loops over: adding a game,
 * forgetting `debug=1`, or quietly pointing Zhen Sha at the shared save button
 * would still let `report-card.spec.ts` pass. These assertions pin the table to
 * the report-summary contract in `src/share/report-summary.ts` and to the
 * production save-control selectors.
 */

describe('report-card e2e scenario table', () => {
  it('covers exactly the six report-summary games, once each', () => {
    expect(REPORT_CARD_SCENARIOS).toHaveLength(6);
    expect(REPORT_CARD_SCENARIOS.map((scenario) => scenario.gameId).sort()).toEqual(
      [...REPORT_SUMMARY_GAME_IDS].sort(),
    );

    const ids = REPORT_CARD_SCENARIOS.map((scenario) => scenario.gameId);
    expect(new Set(ids).size, 'game ids must be unique').toBe(ids.length);
  });

  it('pins every deterministic URL to its own game route with debug=1', () => {
    const urls = REPORT_CARD_SCENARIOS.map((scenario) => scenario.debugUrl);
    expect(new Set(urls).size, 'debug URLs must be unique').toBe(urls.length);

    for (const scenario of REPORT_CARD_SCENARIOS) {
      expect(
        scenario.debugUrl.startsWith(`/#/games/${scenario.gameId}?`),
        `${scenario.gameId}: URL must target its own hash route`,
      ).toBe(true);

      const query = scenario.debugUrl.split('?')[1];
      expect(query, `${scenario.gameId}: URL needs a query string`).toBeDefined();
      const params = new URLSearchParams(query ?? '');
      expect(params.get('debug'), `${scenario.gameId}: debug must be 1`).toBe('1');

      expect(
        scenario.settlementTitle.trim().length,
        `${scenario.gameId}: settlement title`,
      ).toBeGreaterThan(0);
      expect(
        scenario.saveButtonLabel.trim().length,
        `${scenario.gameId}: save button label`,
      ).toBeGreaterThan(0);
      expect(
        Number.isFinite(scenario.expectedPrimaryNumber),
        `${scenario.gameId}: primary number`,
      ).toBe(true);
      expect(
        scenario.expectedPrimaryNumber,
        `${scenario.gameId}: primary number must not be negative`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        scenario.primaryEvidence.selector.length,
        `${scenario.gameId}: primary evidence selector`,
      ).toBeGreaterThan(0);
      expect(
        scenario.primaryEvidence.text.length,
        `${scenario.gameId}: primary evidence text`,
      ).toBeGreaterThan(0);
      expect(
        scenario.primaryEvidence.text,
        `${scenario.gameId}: primary evidence must show the primary number`,
      ).toContain(String(scenario.expectedPrimaryNumber));
    }
  });

  it('keeps the five shared games on the shared 保存战报 action', () => {
    expect(SHARED_SAVE_SCENARIOS).toHaveLength(5);
    expect(SHARED_SAVE_SCENARIOS.map((scenario) => scenario.gameId).sort()).toEqual(
      ['2048', 'breakout', 'minesweeper', 'snake', 'tetris'],
    );

    for (const scenario of SHARED_SAVE_SCENARIOS) {
      expect(scenario.sharedSaveAction, `${scenario.gameId}: shared action`).toBe(
        true,
      );
      expect(
        scenario.saveButtonSelector,
        `${scenario.gameId}: shared save selector`,
      ).toBe(REPORT_SAVE_BUTTON_SELECTOR);
      expect(scenario.saveButtonLabel, `${scenario.gameId}: shared label`).toBe(
        '保存战报',
      );
    }
  });

  it('keeps Zhen Sha on its original 保存战绩符 seal only', () => {
    expect(ZHEN_SHA_SAVE_SCENARIO.gameId).toBe('zhen-sha');
    expect(ZHEN_SHA_SAVE_SCENARIO.sharedSaveAction).toBe(false);
    expect(ZHEN_SHA_SAVE_SCENARIO.saveButtonSelector).toBe(
      ZHEN_SHA_SAVE_SEAL_SELECTOR,
    );
    expect(ZHEN_SHA_SAVE_SCENARIO.saveButtonLabel).toBe('保存战绩符');

    expect(
      SHARED_SAVE_SCENARIOS.some((scenario) => scenario.gameId === 'zhen-sha'),
      'zhen-sha must not be listed as a shared-save scenario',
    ).toBe(false);
  });

  it('keeps the evidence selectors distinct and pins the two non-zero headline numbers', () => {
    const evidenceSelectors = REPORT_CARD_SCENARIOS.map(
      (scenario) => scenario.primaryEvidence.selector,
    );
    expect(new Set(evidenceSelectors).size).toBeGreaterThan(1);
    expect(
      REPORT_CARD_SCENARIOS.find((scenario) => scenario.gameId === '2048')
        ?.expectedPrimaryNumber,
    ).toBe(4);
    expect(
      REPORT_CARD_SCENARIOS.find((scenario) => scenario.gameId === 'zhen-sha')
        ?.expectedPrimaryNumber,
    ).toBe(3);
  });
});
