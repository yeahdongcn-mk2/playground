import { describe, expect, it } from 'vitest';
import { resolveReportPageState } from '../../src/app/report-page';
import { decodeReportLink, reportHref } from '../../src/share/report-link';
import { REPORT_SUMMARY_GAME_IDS } from '../../src/share/report-summary';
import {
  GAME_2048_SEEDED_RECORD,
  REPORT_CARD_SCENARIOS,
  REPORT_DEEP_LINK_ERROR_CASES,
  REPORT_DEEP_LINK_SCENARIOS,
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
 *
 * The deep-link tables are data only, so these tests are the only thing that
 * checks them: every legal code must decode back to its recorded card and every
 * unusable link must resolve to the recorded Chinese error state.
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
        scenario.settlements.length,
        `${scenario.gameId}: needs at least one settlement`,
      ).toBeGreaterThan(0);
      const settlementIds = scenario.settlements.map(
        (settlement) => settlement.id,
      );
      expect(
        new Set(settlementIds).size,
        `${scenario.gameId}: settlement ids must be unique`,
      ).toBe(settlementIds.length);

      for (const settlement of scenario.settlements) {
        const label = `${scenario.gameId} (${settlement.id})`;
        expect(
          settlement.id.trim().length,
          `${label}: settlement id`,
        ).toBeGreaterThan(0);
        expect(
          settlement.title.trim().length,
          `${label}: settlement title`,
        ).toBeGreaterThan(0);
        if (settlement.body !== undefined) {
          expect(settlement.body.trim().length, `${label}: body`).toBeGreaterThan(0);
        }
        expect(
          settlement.primaryEvidence.selector.length,
          `${label}: primary evidence selector`,
        ).toBeGreaterThan(0);
        expect(
          settlement.primaryEvidence.text.length,
          `${label}: primary evidence text`,
        ).toBeGreaterThan(0);
        expect(
          settlement.primaryEvidence.text,
          `${label}: primary evidence must show the primary number`,
        ).toContain(String(scenario.expectedPrimaryNumber));
        if (settlement.overlayScore !== undefined) {
          expect(
            settlement.overlayScore,
            `${label}: overlay score must show the primary number`,
          ).toContain(`本局 ${scenario.expectedPrimaryNumber} 分`);
        }
        if (settlement.seed2048BestScores !== undefined) {
          for (const [tier, value] of Object.entries(settlement.seed2048BestScores)) {
            expect(
              value,
              `${label}: seeded ${tier} record must be a positive number`,
            ).toBeGreaterThan(0);
          }
        }
      }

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
    }
  });

  it('covers both 2048 settlements with the new-record and no-moves copy', () => {
    const game2048 = REPORT_CARD_SCENARIOS.find(
      (scenario) => scenario.gameId === '2048',
    );
    expect(game2048).toBeDefined();
    const settlements = game2048?.settlements ?? [];
    expect(settlements.map((settlement) => settlement.id)).toEqual([
      'new-record',
      'no-moves',
    ]);

    const [newRecord, noMoves] = settlements;
    expect(newRecord, '2048 new-record settlement').toMatchObject({
      title: '新纪录！',
      body: '这局刷新了你的最高分。',
      primaryEvidence: {
        selector: '[data-testid="overlay-score"]',
        text: '本局 4 分',
      },
      overlayScore: '本局 4 分 · 最高 4 分 · 最大方块 16',
    });
    expect(
      newRecord?.seed2048BestScores,
      'new-record settlement starts from empty storage',
    ).toBeUndefined();

    expect(noMoves, '2048 higher-record no-moves settlement').toMatchObject({
      title: '无路可走',
      body: '棋盘上没有可移动或合并的方块了。点击「再来一局」重新开始。',
      primaryEvidence: {
        selector: '[data-testid="overlay-score"]',
        text: '本局 4 分',
      },
      overlayScore: `本局 4 分 · 最高 ${GAME_2048_SEEDED_RECORD} 分 · 最大方块 16`,
      seed2048BestScores: { normal: GAME_2048_SEEDED_RECORD },
    });
    expect(
      noMoves?.seed2048BestScores?.normal,
      'the seeded normal-tier record must be higher than the run score',
    ).toBeGreaterThan(4);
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
    const evidenceSelectors = REPORT_CARD_SCENARIOS.flatMap((scenario) =>
      scenario.settlements.map((settlement) => settlement.primaryEvidence.selector),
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

describe('report deep-link scenario table', () => {
  it('covers exactly the five shared-save games, once each', () => {
    const sharedGameIds = REPORT_SUMMARY_GAME_IDS.filter(
      (gameId) => gameId !== 'zhen-sha',
    );

    expect(REPORT_DEEP_LINK_SCENARIOS).toHaveLength(5);
    expect(
      REPORT_DEEP_LINK_SCENARIOS.map((scenario) => scenario.gameId).sort(),
    ).toEqual([...sharedGameIds].sort());
    expect(
      REPORT_DEEP_LINK_SCENARIOS.map((scenario) => scenario.gameId).sort(),
    ).toEqual(SHARED_SAVE_SCENARIOS.map((scenario) => scenario.gameId).sort());

    const ids = REPORT_DEEP_LINK_SCENARIOS.map((scenario) => scenario.gameId);
    expect(new Set(ids).size, 'deep-link game ids must be unique').toBe(ids.length);
  });

  it('pins every legal hash to #/report/<game>/<code> and decodes its card', () => {
    const hashes = REPORT_DEEP_LINK_SCENARIOS.map((scenario) => scenario.hash);
    expect(new Set(hashes).size, 'deep-link hashes must be unique').toBe(
      hashes.length,
    );

    for (const scenario of REPORT_DEEP_LINK_SCENARIOS) {
      const match = /^#\/report\/([^/]+)\/([^/]+)$/.exec(scenario.hash);
      expect(
        match,
        `${scenario.gameId}: hash must be #/report/<game>/<code>`,
      ).not.toBeNull();
      if (match === null) continue;

      const routeGameId = match[1];
      const code = match[2];
      expect(routeGameId, `${scenario.gameId}: route game id`).toBe(
        scenario.gameId,
      );
      expect(code, `${scenario.gameId}: code must be present`).toBeDefined();
      if (code === undefined) continue;

      expect(
        reportHref(scenario.gameId, code),
        `${scenario.gameId}: canonical href`,
      ).toBe(scenario.hash);

      const decoded = decodeReportLink(code);
      expect(decoded.ok, `${scenario.gameId}: code must decode`).toBe(true);
      if (!decoded.ok) continue;

      expect(decoded.card.gameId, `${scenario.gameId}: decoded game id`).toBe(
        scenario.gameId,
      );
      expect(decoded.card.gameTitle, `${scenario.gameId}: decoded title`).toBe(
        scenario.cardTitle,
      );
      expect(decoded.card.result, `${scenario.gameId}: decoded result`).toBe(
        scenario.result,
      );
      expect(
        decoded.card.primaryNumber,
        `${scenario.gameId}: decoded primary number`,
      ).toBe(scenario.primaryNumber);
      expect(
        scenario.cardTitle.trim().length,
        `${scenario.gameId}: card title`,
      ).toBeGreaterThan(0);
      expect(
        Number.isFinite(scenario.primaryNumber),
        `${scenario.gameId}: primary number must be finite`,
      ).toBe(true);
      expect(
        scenario.primaryNumber,
        `${scenario.gameId}: primary number must not be negative`,
      ).toBeGreaterThanOrEqual(0);

      const state = resolveReportPageState(scenario.hash);
      expect(state.kind, `${scenario.gameId}: legal link must be ready`).toBe(
        'ready',
      );
      if (state.kind === 'ready') {
        expect(state.card, `${scenario.gameId}: page card`).toEqual(decoded.card);
      }
    }
  });

  it('pins all four error classes to the page reason and Chinese copy', () => {
    const reasons = [
      ...new Set(
        REPORT_DEEP_LINK_ERROR_CASES.map((errorCase) => errorCase.reason),
      ),
    ].sort();
    expect(reasons).toEqual([
      'game-mismatch',
      'invalid-route',
      'unreadable-link',
      'unsupported-game',
    ]);

    const hashes = REPORT_DEEP_LINK_ERROR_CASES.map(
      (errorCase) => errorCase.hash,
    );
    expect(new Set(hashes).size, 'error hashes must be unique').toBe(
      hashes.length,
    );

    const descriptions = REPORT_DEEP_LINK_ERROR_CASES.map(
      (errorCase) => errorCase.description,
    );
    expect(new Set(descriptions).size, 'error descriptions must be unique').toBe(
      descriptions.length,
    );

    const legalHashes = new Set(
      REPORT_DEEP_LINK_SCENARIOS.map((scenario) => scenario.hash),
    );

    for (const errorCase of REPORT_DEEP_LINK_ERROR_CASES) {
      expect(
        legalHashes.has(errorCase.hash),
        `${errorCase.description}: must not reuse a legal deep link`,
      ).toBe(false);
      expect(
        errorCase.message.length,
        `${errorCase.description}: message`,
      ).toBeGreaterThan(0);
      expect(
        errorCase.message,
        `${errorCase.description}: message must be Chinese copy`,
      ).toMatch(/[\u4e00-\u9fff]/);

      const state = resolveReportPageState(errorCase.hash);
      expect(
        state.kind,
        `${errorCase.description}: must be an error state`,
      ).toBe('error');
      if (state.kind === 'error') {
        expect(state.reason, `${errorCase.description}: reason`).toBe(
          errorCase.reason,
        );
        expect(state.message, `${errorCase.description}: message`).toBe(
          errorCase.message,
        );
      }
    }
  });
});
