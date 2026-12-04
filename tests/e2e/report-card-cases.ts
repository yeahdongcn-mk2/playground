/**
 * Shared scenario table for the report-card desktop e2e contract.
 *
 * The table is the single source of truth for the six games that implement the
 * shared report-summary contract (the blank example game deliberately has no
 * report). `tests/e2e/report-card.spec.ts` renders every scenario in desktop
 * Chromium, and `tests/unit/report-card-e2e-cases.test.ts` locks the table so
 * adding a game or silently rewriting a debug URL cannot leave the browser
 * coverage behind.
 *
 * Every URL pins a deterministic starting state and the spec applies one fixed
 * input per game to reach the settlement:
 *
 * - snake: a fixed seed, a fruit away from the short death path, and one Up
 *   press into the wall;
 * - tetris: a starting stack that already fills the spawn rows, so the round
 *   is over on the first mount (no wall-clock gravity involved);
 * - 2048: a near-stuck board whose only merge ends the run;
 * - breakout: one life and a ball already below the paddle, so the first miss
 *   is the settlement with no input at all;
 * - minesweeper: a fixed ten-mine layout whose one safe corner wins on the
 *   first reveal (the clock has not ticked, hence a 0:00 headline);
 * - zhen-sha: the shared fixed-win debug sequence, not the shared save action.
 *
 * The scenarios are data only. They intentionally import nothing so the unit
 * guard can load them without a browser or Playwright runtime.
 */

/** The shared "save report card" button every non-Zhen-Sha game mounts. */
export const REPORT_SAVE_BUTTON_SELECTOR =
  '[data-testid="report-save-button"]' as const;

/** Zhen Sha's original battle-seal button, which must stay the only one. */
export const ZHEN_SHA_SAVE_SEAL_SELECTOR =
  '[data-testid="overlay-save-seal"]' as const;

/** Games that mount the shared report-card action instead of a legacy one. */
export type SharedReportCardGameId =
  | 'snake'
  | 'tetris'
  | '2048'
  | 'breakout'
  | 'minesweeper';

/** Every game the report-summary contract covers. */
export type ReportCardScenarioGameId = SharedReportCardGameId | 'zhen-sha';

/** The settlement text that carries the card's headline number. */
export interface ReportCardPrimaryEvidence {
  /** Locator for the visible readout on the settlement overlay. */
  readonly selector: string;
  /** Substring the readout must contain. */
  readonly text: string;
}

/**
 * One deterministic settlement that mounts a report-card save action.
 *
 * `expectedPrimaryNumber` is the number the shared adapter feeds to the card's
 * headline. The browser test can only observe the settlement UI, so
 * `primaryEvidence` points at the visible readout that shows the same number.
 */
export interface ReportCardScenario {
  readonly gameId: ReportCardScenarioGameId;
  /** Hash URL that pins the deterministic settlement state. */
  readonly debugUrl: string;
  /** Title the finished overlay must show. */
  readonly settlementTitle: string;
  /** Selector for the settlement's save button. */
  readonly saveButtonSelector: string;
  /** Visible label on that save button. */
  readonly saveButtonLabel: string;
  /** Card headline number produced by this settlement. */
  readonly expectedPrimaryNumber: number;
  /** Visible evidence of `expectedPrimaryNumber` in the settlement UI. */
  readonly primaryEvidence: ReportCardPrimaryEvidence;
  /**
   * True for the five games using the shared `.report-save-action`; false for
   * Zhen Sha, whose original battle seal must remain the only save control.
   */
  readonly sharedSaveAction: boolean;
}

/** Ten mines for the beginner board (9x9, ten mines), as `mines=` values. */
const MINESWEEPER_WIN_MINES = [
  { row: 0, col: 0 },
  { row: 0, col: 1 },
  { row: 0, col: 2 },
  { row: 0, col: 3 },
  { row: 1, col: 0 },
  { row: 1, col: 1 },
  { row: 1, col: 2 },
  { row: 2, col: 0 },
  { row: 2, col: 1 },
  { row: 2, col: 2 },
] as const;

/**
 * Tetris's 20x10 starting stack: both spawn rows are full, so the first piece
 * collides at spawn and the engine reports `gameover` before any gravity tick.
 */
const TETRIS_SETTLED_BOARD = [
  'TTTTTTTTTT',
  'TTTTTTTTTT',
  ...Array.from({ length: 18 }, () => '..........'),
].join('/');

/**
 * 2048's near-stuck board: moving left merges the only pair for 4 points, the
 * spawned tile can never match a neighbour, and the run is over deterministically.
 */
const GAME_2048_SETTLED_BOARD = '2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8';

/** The one cell that wins the fixed Minesweeper layout on the first reveal. */
const MINESWEEPER_WIN_CELL = '8-8';

/** Build the deterministic settlement URL for each report-summary game. */
const scenarios: readonly ReportCardScenario[] = [
  {
    gameId: 'snake',
    // Fixed RNG seed plus a fruit outside the short death path: pressing Up
    // crashes into the wall before the snake can score anything.
    debugUrl: '/#/games/snake?debug=1&seed=1&food=0,0',
    settlementTitle: '撞上了',
    saveButtonSelector: REPORT_SAVE_BUTTON_SELECTOR,
    saveButtonLabel: '保存战报',
    expectedPrimaryNumber: 0,
    primaryEvidence: {
      selector: '[data-testid="overlay-score"]',
      text: '本局 0 分',
    },
    sharedSaveAction: true,
  },
  {
    gameId: 'tetris',
    debugUrl: `/#/games/tetris?debug=1&board=${TETRIS_SETTLED_BOARD}`,
    settlementTitle: '堆到顶了',
    saveButtonSelector: REPORT_SAVE_BUTTON_SELECTOR,
    saveButtonLabel: '保存战报',
    expectedPrimaryNumber: 0,
    primaryEvidence: {
      selector: '[data-testid="overlay-score"]',
      text: '本局 0 分',
    },
    sharedSaveAction: true,
  },
  {
    gameId: '2048',
    debugUrl: `/#/games/2048?debug=1&board=${GAME_2048_SETTLED_BOARD}&seed=135`,
    settlementTitle: '无路可走',
    saveButtonSelector: REPORT_SAVE_BUTTON_SELECTOR,
    saveButtonLabel: '保存战报',
    expectedPrimaryNumber: 4,
    primaryEvidence: {
      selector: '[data-testid="overlay-score"]',
      text: '本局 4 分',
    },
    sharedSaveAction: true,
  },
  {
    gameId: 'breakout',
    // One life and a ball 16px below the paddle: the first fixed step misses
    // and the game ends without any scripted play.
    debugUrl: '/#/games/breakout?debug=1&lives=1&ball=240,700,0,680',
    settlementTitle: '生命用完了',
    saveButtonSelector: REPORT_SAVE_BUTTON_SELECTOR,
    saveButtonLabel: '保存战报',
    expectedPrimaryNumber: 0,
    primaryEvidence: {
      selector: '[data-testid="overlay-score"]',
      text: '本局 0 分',
    },
    sharedSaveAction: true,
  },
  {
    gameId: 'minesweeper',
    debugUrl:
      '/#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1&mines=' +
      MINESWEEPER_WIN_MINES.map((mine) => `${mine.row},${mine.col}`).join(';'),
    settlementTitle: '扫雷成功',
    saveButtonSelector: REPORT_SAVE_BUTTON_SELECTOR,
    saveButtonLabel: '保存战报',
    expectedPrimaryNumber: 0,
    primaryEvidence: {
      selector: '[data-testid="overlay-body"]',
      // The card headline is elapsed seconds (0.0); the settlement readout
      // formats the same clock as m:ss.
      text: '用时 0:00',
    },
    sharedSaveAction: true,
  },
  {
    gameId: 'zhen-sha',
    // The fixed win sequence is driven through the debug seam by the spec; the
    // URL only pins the deterministic seed and skips the tutorial.
    debugUrl: '/#/games/zhen-sha?debug=1',
    settlementTitle: '一棍定魂',
    saveButtonSelector: ZHEN_SHA_SAVE_SEAL_SELECTOR,
    saveButtonLabel: '保存战绩符',
    expectedPrimaryNumber: 3,
    primaryEvidence: {
      selector: '[data-testid="settlement-perfects"]',
      text: '3',
    },
    sharedSaveAction: false,
  },
];

/** All six report-summary games, in the order the spec renders them. */
export const REPORT_CARD_SCENARIOS: readonly ReportCardScenario[] =
  Object.freeze(scenarios);

/** The five games that must mount the shared "保存战报" action. */
export const SHARED_SAVE_SCENARIOS: readonly ReportCardScenario[] =
  Object.freeze(scenarios.filter((scenario) => scenario.sharedSaveAction));

/** Zhen Sha's single legacy save-seal scenario. */
export const ZHEN_SHA_SAVE_SCENARIO = scenarios.find(
  (scenario) => scenario.gameId === 'zhen-sha',
) as ReportCardScenario;

/** The fixed Minesweeper win cell used by the desktop spec. */
export const MINESWEEPER_WIN_CELL_TEST_ID = `cell-${MINESWEEPER_WIN_CELL}`;
