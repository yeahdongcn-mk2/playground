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
 * - 2048: a near-stuck board whose only merge ends the run, covering both an
 *   empty-storage 4-point new record and the original no-moves settlement when
 *   a higher normal-tier record is already stored;
 * - breakout: one life and a ball already below the paddle, so the first miss
 *   is the settlement with no input at all;
 * - minesweeper: a fixed ten-mine layout whose one safe corner wins on the
 *   first reveal (the clock has not ticked, hence a 0:00 headline);
 * - zhen-sha: the shared fixed-win debug sequence, not the shared save action.
 *
 * The scenarios are data only. They intentionally import nothing so the unit
 * guard can load them without a browser or Playwright runtime.
 *
 * The same file also carries the read-only `#/report/<game>/<code>` deep-link
 * contract: one fixed share code per shared-save game, plus the unusable links
 * whose Chinese error state the page must keep. Neither table drives a browser
 * test; `tests/unit/report-card-e2e-cases.test.ts` decodes the codes and
 * resolves the error states directly.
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

/** Pre-existing tier best scores a scenario seeds before the game mounts. */
export type ReportCardSeededBestScores = Readonly<
  Partial<Record<'easy' | 'normal' | 'hard', number>>
>;

/**
 * One deterministic settlement overlay state for a report-card game.
 *
 * The 2048 scenario carries two of these so every project explicitly covers
 * both the empty-storage new record and the original no-moves copy when a
 * higher current-tier record is already stored.
 */
export interface ReportCardSettlement {
  /** Stable slug that distinguishes variants in the Playwright test title. */
  readonly id: string;
  /** Title the finished overlay must show. */
  readonly title: string;
  /** Exact overlay body copy, when the scenario pins it. */
  readonly body?: string;
  /** Visible evidence of the scenario's `expectedPrimaryNumber`. */
  readonly primaryEvidence: ReportCardPrimaryEvidence;
  /** Complete overlay-score readout, when the scenario pins it. */
  readonly overlayScore?: string;
  /** 2048 tier best scores written before the game mounts. */
  readonly seed2048BestScores?: ReportCardSeededBestScores;
}

/**
 * One deterministic game scenario that mounts a report-card save action.
 *
 * `expectedPrimaryNumber` is the number the shared adapter feeds to the card's
 * headline. The browser test can only observe the settlement UI, so each
 * settlement's `primaryEvidence` points at the visible readout that shows the
 * same number.
 */
export interface ReportCardScenario {
  readonly gameId: ReportCardScenarioGameId;
  /** Hash URL that pins the deterministic settlement state. */
  readonly debugUrl: string;
  /** One or more settlement variants the three projects must all cover. */
  readonly settlements: readonly [
    ReportCardSettlement,
    ...ReportCardSettlement[],
  ];
  /** Selector for the settlement's save button. */
  readonly saveButtonSelector: string;
  /** Visible label on that save button. */
  readonly saveButtonLabel: string;
  /** Card headline number produced by this settlement. */
  readonly expectedPrimaryNumber: number;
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

/** Higher normal-tier record that forces 2048's original no-moves copy. */
export const GAME_2048_SEEDED_RECORD = 64;

/** The one cell that wins the fixed Minesweeper layout on the first reveal. */
const MINESWEEPER_WIN_CELL = '8-8';

/** Build the deterministic settlement URL for each report-summary game. */
const scenarios: readonly ReportCardScenario[] = [
  {
    gameId: 'snake',
    // Fixed RNG seed plus a fruit outside the short death path: pressing Up
    // crashes into the wall before the snake can score anything.
    debugUrl: '/#/games/snake?debug=1&seed=1&food=0,0',
    settlements: [
      {
        id: 'crash',
        title: '撞上了',
        primaryEvidence: {
          selector: '[data-testid="overlay-score"]',
          text: '本局 0 分',
        },
      },
    ],
    saveButtonSelector: REPORT_SAVE_BUTTON_SELECTOR,
    saveButtonLabel: '保存战报',
    expectedPrimaryNumber: 0,
    sharedSaveAction: true,
  },
  {
    gameId: 'tetris',
    debugUrl: `/#/games/tetris?debug=1&board=${TETRIS_SETTLED_BOARD}`,
    settlements: [
      {
        id: 'stacked',
        title: '堆到顶了',
        primaryEvidence: {
          selector: '[data-testid="overlay-score"]',
          text: '本局 0 分',
        },
      },
    ],
    saveButtonSelector: REPORT_SAVE_BUTTON_SELECTOR,
    saveButtonLabel: '保存战报',
    expectedPrimaryNumber: 0,
    sharedSaveAction: true,
  },
  {
    gameId: '2048',
    debugUrl: `/#/games/2048?debug=1&board=${GAME_2048_SETTLED_BOARD}&seed=135`,
    settlements: [
      {
        id: 'new-record',
        title: '新纪录！',
        body: '这局刷新了你的最高分。',
        primaryEvidence: {
          selector: '[data-testid="overlay-score"]',
          text: '本局 4 分',
        },
        overlayScore: '本局 4 分 · 最高 4 分 · 最大方块 16',
      },
      {
        id: 'no-moves',
        title: '无路可走',
        body: '棋盘上没有可移动或合并的方块了。点击「再来一局」重新开始。',
        primaryEvidence: {
          selector: '[data-testid="overlay-score"]',
          text: '本局 4 分',
        },
        overlayScore: `本局 4 分 · 最高 ${GAME_2048_SEEDED_RECORD} 分 · 最大方块 16`,
        seed2048BestScores: { normal: GAME_2048_SEEDED_RECORD },
      },
    ],
    saveButtonSelector: REPORT_SAVE_BUTTON_SELECTOR,
    saveButtonLabel: '保存战报',
    expectedPrimaryNumber: 4,
    sharedSaveAction: true,
  },
  {
    gameId: 'breakout',
    // One life and a ball 16px below the paddle: the first fixed step misses
    // and the game ends without any scripted play.
    debugUrl: '/#/games/breakout?debug=1&lives=1&ball=240,700,0,680',
    settlements: [
      {
        id: 'lives-out',
        title: '生命用完了',
        primaryEvidence: {
          selector: '[data-testid="overlay-score"]',
          text: '本局 0 分',
        },
      },
    ],
    saveButtonSelector: REPORT_SAVE_BUTTON_SELECTOR,
    saveButtonLabel: '保存战报',
    expectedPrimaryNumber: 0,
    sharedSaveAction: true,
  },
  {
    gameId: 'minesweeper',
    debugUrl:
      '/#/games/minesweeper?debug=1&rows=9&cols=9&mineCount=10&safeFirst=1&mines=' +
      MINESWEEPER_WIN_MINES.map((mine) => `${mine.row},${mine.col}`).join(';'),
    settlements: [
      {
        id: 'win',
        title: '扫雷成功',
        primaryEvidence: {
          selector: '[data-testid="overlay-body"]',
          // The card headline is elapsed seconds (0.0); the settlement readout
          // formats the same clock as m:ss.
          text: '用时 0:00',
        },
      },
    ],
    saveButtonSelector: REPORT_SAVE_BUTTON_SELECTOR,
    saveButtonLabel: '保存战报',
    expectedPrimaryNumber: 0,
    sharedSaveAction: true,
  },
  {
    gameId: 'zhen-sha',
    // The fixed win sequence is driven through the debug seam by the spec; the
    // URL only pins the deterministic seed and skips the tutorial.
    debugUrl: '/#/games/zhen-sha?debug=1',
    settlements: [
      {
        id: 'fixed-win',
        title: '一棍定魂',
        primaryEvidence: {
          selector: '[data-testid="settlement-perfects"]',
          text: '3',
        },
      },
    ],
    saveButtonSelector: ZHEN_SHA_SAVE_SEAL_SELECTOR,
    saveButtonLabel: '保存战绩符',
    expectedPrimaryNumber: 3,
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

/** One legal `#/report/<game>/<code>` deep link for a shared-save game. */
export interface ReportDeepLinkScenario {
  readonly gameId: SharedReportCardGameId;
  /** Canonical hash, exactly as the card's share action copies it. */
  readonly hash: string;
  /** Card title carried by the code and rendered as the page heading. */
  readonly cardTitle: string;
  /** Card result carried by the code. */
  readonly result: 'won' | 'lost' | 'ended';
  /** Card headline number carried by the code. */
  readonly primaryNumber: number;
}

/** Page reason behind an unusable report link; mirrors `ReportPageErrorReason`. */
export type ReportDeepLinkErrorReason =
  | 'invalid-route'
  | 'unreadable-link'
  | 'game-mismatch'
  | 'unsupported-game';

/** One unusable deep link and the Chinese error state the page must show. */
export interface ReportDeepLinkErrorCase {
  /** Reason `resolveReportPageState` must return for {@link hash}. */
  readonly reason: ReportDeepLinkErrorReason;
  readonly hash: string;
  /** Exact Chinese copy the page must show for this link. */
  readonly message: string;
  /** Human-readable summary of what makes the hash unusable. */
  readonly description: string;
}

/**
 * Fixed share codes for the five shared-save games.
 *
 * Each code is the deterministic `encodeReportLink` output for the card fields
 * recorded in {@link REPORT_DEEP_LINK_SCENARIOS}; the time label is the fixed
 * `2026-12-03 21:25`. The error table reuses these codes to derive truncated,
 * mismatched and extra-segment links from a real link instead of a lookalike.
 */
const SNAKE_REPORT_CODE =
  'eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJzbmFrZSIsImdhbWVUaXRsZSI6Iui0qumjn-ibhyIsInJlc3VsdCI6IndvbiIsInByaW1hcnlOdW1iZXIiOjEyMCwic2Vjb25kYXJ5TnVtYmVycyI6WzQsMTMyXSwidGltZUxhYmVsIjoiMjAyNi0xMi0wMyAyMToyNSIsImFjY2VudCI6IiNhM2U2MzUifQ';

const TETRIS_REPORT_CODE =
  'eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJ0ZXRyaXMiLCJnYW1lVGl0bGUiOiLkv4TnvZfmlq_mlrnlnZciLCJyZXN1bHQiOiJsb3N0IiwicHJpbWFyeU51bWJlciI6MjQwMCwic2Vjb25kYXJ5TnVtYmVycyI6WzEyLDJdLCJ0aW1lTGFiZWwiOiIyMDI2LTEyLTAzIDIxOjI1IiwiYWNjZW50IjoiI2MwODRmYyJ9';

const GAME_2048_REPORT_CODE =
  'eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiIyMDQ4IiwiZ2FtZVRpdGxlIjoiMjA0OCIsInJlc3VsdCI6IndvbiIsInByaW1hcnlOdW1iZXIiOjEyMzQ1LCJzZWNvbmRhcnlOdW1iZXJzIjpbMjA0OCw1XSwidGltZUxhYmVsIjoiMjAyNi0xMi0wMyAyMToyNSIsImFjY2VudCI6IiNmYmJmMjQifQ';

const BREAKOUT_REPORT_CODE =
  'eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJicmVha291dCIsImdhbWVUaXRsZSI6IuaJk-egluWdlyIsInJlc3VsdCI6Imxvc3QiLCJwcmltYXJ5TnVtYmVyIjoxMjUwLCJzZWNvbmRhcnlOdW1iZXJzIjpbMywyXSwidGltZUxhYmVsIjoiMjAyNi0xMi0wMyAyMToyNSIsImFjY2VudCI6IiMyMmQzZWUifQ';

const MINESWEEPER_REPORT_CODE =
  'eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJtaW5lc3dlZXBlciIsImdhbWVUaXRsZSI6IuaJq-mbtyIsInJlc3VsdCI6IndvbiIsInByaW1hcnlOdW1iZXIiOjQyLjUsInNlY29uZGFyeU51bWJlcnMiOlsxMCw4MSwwXSwidGltZUxhYmVsIjoiMjAyNi0xMi0wMyAyMToyNSIsImFjY2VudCI6IiNmNDcyYjYifQ';

const deepLinkScenarios: readonly ReportDeepLinkScenario[] = [
  {
    gameId: 'snake',
    hash: `#/report/snake/${SNAKE_REPORT_CODE}`,
    cardTitle: '贪食蛇',
    result: 'won',
    primaryNumber: 120,
  },
  {
    gameId: 'tetris',
    hash: `#/report/tetris/${TETRIS_REPORT_CODE}`,
    cardTitle: '俄罗斯方块',
    result: 'lost',
    primaryNumber: 2400,
  },
  {
    gameId: '2048',
    hash: `#/report/2048/${GAME_2048_REPORT_CODE}`,
    cardTitle: '2048',
    result: 'won',
    primaryNumber: 12345,
  },
  {
    gameId: 'breakout',
    hash: `#/report/breakout/${BREAKOUT_REPORT_CODE}`,
    cardTitle: '打砖块',
    result: 'lost',
    primaryNumber: 1250,
  },
  {
    gameId: 'minesweeper',
    hash: `#/report/minesweeper/${MINESWEEPER_REPORT_CODE}`,
    cardTitle: '扫雷',
    result: 'won',
    primaryNumber: 42.5,
  },
];

/** One fixed legal deep link per shared-save game, in registry order. */
export const REPORT_DEEP_LINK_SCENARIOS: readonly ReportDeepLinkScenario[] =
  Object.freeze(deepLinkScenarios);

/**
 * A well-formed code whose payload names a game the card codec does not know.
 * The page must reject it as an unreadable link, not crash on the payload.
 */
const UNKNOWN_GAME_REPORT_CODE =
  'eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJwYWNtYW4iLCJnYW1lVGl0bGUiOiLlkIPosYbkuroiLCJyZXN1bHQiOiJsb3N0IiwicHJpbWFyeU51bWJlciI6OTk5LCJzZWNvbmRhcnlOdW1iZXJzIjpbXSwidGltZUxhYmVsIjoiMjAyNi0xMi0wMyAyMToyNSIsImFjY2VudCI6IiNmYWNjMTUifQ';

/**
 * A well-formed blank-card code: the card codec knows `blank`, but the page
 * deliberately does not publish a report for the example game.
 */
const BLANK_REPORT_CODE =
  'eyJ2ZXJzaW9uIjoxLCJnYW1lSWQiOiJibGFuayIsImdhbWVUaXRsZSI6IuepuueZveeUu-W4gyIsInJlc3VsdCI6ImVuZGVkIiwicHJpbWFyeU51bWJlciI6MCwic2Vjb25kYXJ5TnVtYmVycyI6W10sInRpbWVMYWJlbCI6IjIwMjYtMTItMDMgMjE6MjUiLCJhY2NlbnQiOiIjOTRhM2I4In0';

const deepLinkErrorCases: readonly ReportDeepLinkErrorCase[] = [
  {
    reason: 'invalid-route',
    hash: '#/report/',
    message: '战报链接格式不正确，请确认链接完整。',
    description: 'empty report path',
  },
  {
    reason: 'invalid-route',
    hash: '#/report/snake',
    message: '战报链接格式不正确，请确认链接完整。',
    description: 'missing code after game id',
  },
  {
    reason: 'invalid-route',
    hash: `#/report/snake/${SNAKE_REPORT_CODE}/extra`,
    message: '战报链接格式不正确，请确认链接完整。',
    description: 'extra path segment after the code',
  },
  {
    reason: 'invalid-route',
    hash: `#/report/SNAKE/${SNAKE_REPORT_CODE}`,
    message: '战报链接格式不正确，请确认链接完整。',
    description: 'uppercase game id',
  },
  {
    reason: 'unreadable-link',
    hash: '#/report/snake/$$$$',
    message: '战报链接已损坏或包含非法字符。',
    description: 'corrupted base64url characters',
  },
  {
    reason: 'unreadable-link',
    hash: `#/report/snake/${SNAKE_REPORT_CODE.slice(0, 40)}`,
    message: '战报链接内容不是合法的战报数据。',
    description: 'truncated share code',
  },
  {
    reason: 'unreadable-link',
    hash: '#/report/snake/bm90IGpzb24',
    message: '战报链接内容不是合法的战报数据。',
    description: 'non-JSON share payload',
  },
  {
    reason: 'unreadable-link',
    hash: `#/report/pacman/${UNKNOWN_GAME_REPORT_CODE}`,
    message: '战报链接中的游戏暂不支持战报。',
    description: 'unknown game payload',
  },
  {
    reason: 'game-mismatch',
    hash: `#/report/tetris/${SNAKE_REPORT_CODE}`,
    message: '战报链接与页面中的游戏不一致。',
    description: 'card game differs from the route game',
  },
  {
    reason: 'game-mismatch',
    hash: `#/report/snake/${TETRIS_REPORT_CODE}`,
    message: '战报链接与页面中的游戏不一致。',
    description: 'route game differs from the card game',
  },
  {
    reason: 'unsupported-game',
    hash: `#/report/blank/${BLANK_REPORT_CODE}`,
    message: '战报链接中的游戏暂不支持战报。',
    description: 'blank game has no report',
  },
];

/**
 * Every unusable deep link the page contract pins, grouped by page reason.
 *
 * `invalid-route` covers the malformed paths, `unreadable-link` covers damaged
 * or truncated codes and an unknown game payload, `game-mismatch` covers a
 * code whose card names a different game than the route, and `unsupported-game`
 * covers the known blank example that has no report to show.
 */
export const REPORT_DEEP_LINK_ERROR_CASES: readonly ReportDeepLinkErrorCase[] =
  Object.freeze(deepLinkErrorCases);
