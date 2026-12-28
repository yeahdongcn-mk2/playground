#!/usr/bin/env node
/**
 * Before / After evidence for Issue #2137 task t2: the local-data reset
 * contract after the settings wiring from #2136.
 *
 * Both phases use ONE fixed product tree (commit c4f814f9): the same build,
 * the same route code, the same DOM and the same CSS. Before seeds every known
 * `playground:v1:` key - six games' best scores, difficulty, unfinished run,
 * reports, daily check-in, achievements, ghosts, zhen-sha tutorial, settings
 * and the blank card's last-played value - plus two non-prefix neighbours.
 * After performs the real two-step reset on `#/settings` and then visits the
 * hub and every game entry again. The comparison is therefore a local-state
 * comparison on one fixed product tree, not a comparison of two code bases.
 *
 * The fixed tree is extracted on the host (a linked worktree's git dir is not
 * mounted in the fixed container):
 *
 *   mkdir -p .plan/plan-2137-product
 *   git archive c4f814f91bdfc202c958644426a4e04f6184ec40 | tar -x -C .plan/plan-2137-product
 *   npm run deps:worktree
 *   npm run screenshots:container -- evidence/plan-2137/capture.mjs
 *
 * Real Chromium captures the settings page, hub and six game entries at
 * 1440x1000 and 320x640, DPR 1, dark theme, reduced motion, zh-CN and UTC.
 * Game routes use the existing `?debug=1` seam to freeze the engine loop for
 * a stable idle capture; no DOM, CSS or data is mocked.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import {
  CAPTURE_CONTAINER_FLAG,
  CAPTURE_IMAGE_DIGEST_VAR,
  CAPTURE_IMAGE_TAG_VAR,
  CAPTURE_PLATFORM,
  CAPTURE_PLATFORM_VAR,
  CAPTURE_REPO_ROOT,
  PLAYWRIGHT_IMAGE_PIN,
} from '../../scripts/lib/capture-env.mjs';
import {
  assertAllDeclaredCaptureTargets,
  captureStableBytes,
  closeCaptureBrowser,
  createDesktopContext,
  launchCaptureBrowser,
  settleCapturePaint,
} from '../../scripts/lib/capture-runtime.mjs';
import {
  CAPTURE_TARGET_IDS,
  isPrintCaptureTargetsRequested,
  printCaptureTargets,
} from '../../scripts/lib/capture-targets.mjs';
import {
  assertPortAvailable,
  parsePreviewPort,
} from '../../scripts/lib/preview-port.mjs';
import { waitForPreviewServer } from '../../scripts/lib/preview-server.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';

const SCRIPT_NAME = 'evidence/plan-2137/capture.mjs';
const EVIDENCE_DIR = 'evidence/plan-2137';
const REPORT_NAME = 'capture-report.json';
const PRODUCT_ROOT = '.plan/plan-2137-product';
const DEFAULT_PREVIEW_PORT = 4798;

const PRODUCT_COMMIT = 'c4f814f91bdfc202c958644426a4e04f6184ec40';
const PRODUCT_SHORT = 'c4f814f9';
const PRODUCT_TREE_SHA256 =
  '6c63d297fc28f590bbd281953bd9b4203b519f9868b8ffd859ad9908d63ecbde';
const PRODUCT_FILE_COUNT = 185;

const DPR = 1;
const SCHEME = 'dark';
const REDUCED_MOTION = 'reduce';
const LOCALE = 'zh-CN';
const TIMEZONE = 'UTC';
const FIXED_NOW_MS = Date.parse('2026-12-28T12:00:00.000Z');
const FIXED_NOW_ISO = '2026-12-28T12:00:00.000Z';
const DAILY_DATE = '2026-12-28';
const SETTINGS_ROUTE = '#/settings';
const HUB_ROUTE = '#/';
const PREFIX = 'playground:v1:';
const NON_PREFIX = Object.freeze({
  'other-app:keep': 'keep-other-app',
  'playground:v10:keep': 'keep-v10',
});
const GAME_IDS = Object.freeze([
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
]);
const GAME_ROUTES = Object.freeze({
  snake: '#/games/snake?debug=1',
  tetris: '#/games/tetris?debug=1',
  '2048': '#/games/2048?debug=1',
  breakout: '#/games/breakout?debug=1',
  minesweeper: '#/games/minesweeper?debug=1',
  'zhen-sha': '#/games/zhen-sha?debug=1',
});
const EXPECTED_BEST_BEFORE = Object.freeze({
  snake: '55',
  tetris: '1600',
  '2048': '1024',
  breakout: '40',
});
const VIEWPORTS = Object.freeze([
  { id: '1440x1000', width: 1440, height: 1000 },
  { id: '320x640', width: 320, height: 640 },
]);
const SCENES = Object.freeze([
  { id: 'settings', kind: 'settings', route: SETTINGS_ROUTE, scroll: 'top' },
  { id: 'settings-reset', kind: 'settings', route: SETTINGS_ROUTE, scroll: 'bottom' },
  { id: 'hub', kind: 'hub', route: HUB_ROUTE, scroll: 'top' },
  ...GAME_IDS.map((gameId) => ({
    id: gameId,
    kind: 'game',
    gameId,
    route: GAME_ROUTES[gameId],
    scroll: 'top',
  })),
  {
    id: 'minesweeper-scores',
    kind: 'game',
    gameId: 'minesweeper',
    route: GAME_ROUTES.minesweeper,
    scroll: 'scores',
  },
]);
const SEEDED_VALUES = Object.freeze({
  "playground:v1:settings.sound": "off",
  "playground:v1:settings.volume": "37",
  "playground:v1:settings.motion": "reduce",
  "playground:v1:report.history": "{\"version\":1,\"entries\":[{\"at\":1798455600000,\"card\":{\"gameId\":\"zhen-sha\",\"gameTitle\":\"镇煞\",\"result\":\"won\",\"primaryNumber\":36,\"secondaryNumbers\":[3,12],\"timeLabel\":\"2026-12-28 11:00\",\"accent\":\"#f0abfc\"}},{\"at\":1798365600000,\"card\":{\"gameId\":\"tetris\",\"gameTitle\":\"俄罗斯方块\",\"result\":\"lost\",\"primaryNumber\":2048,\"secondaryNumbers\":[8,64],\"timeLabel\":\"2026-12-27 10:00\",\"accent\":\"#38bdf8\"}},{\"at\":1798279200000,\"card\":{\"gameId\":\"snake\",\"gameTitle\":\"贪食蛇\",\"result\":\"won\",\"primaryNumber\":120,\"secondaryNumbers\":[4,132],\"timeLabel\":\"2026-12-26 21:25\",\"accent\":\"#a3e635\"}}]}",
  "playground:v1:daily.history": "{\"version\":1,\"entries\":[{\"date\":\"2026-12-28\",\"game\":\"zhen-sha\",\"card\":{\"gameId\":\"zhen-sha\",\"gameTitle\":\"镇煞\",\"result\":\"won\",\"primaryNumber\":36,\"secondaryNumbers\":[3,12],\"timeLabel\":\"2026-12-28 11:00\",\"accent\":\"#f0abfc\"}}]}",
  "playground:v1:achievement.progress": "{\"version\":1,\"plays\":{\"2048\":1,\"snake\":1,\"tetris\":1,\"breakout\":1,\"minesweeper\":1,\"zhen-sha\":1},\"dailyDays\":0}",
  "playground:v1:ghost.history": "{\"version\":1,\"entries\":[{\"game\":\"zhen-sha\",\"at\":1798453800000,\"run\":{\"version\":1,\"seed\":7,\"firstTelegraphTicks\":180,\"inputs\":[{\"action\":\"block\",\"tick\":180},{\"action\":\"block\",\"tick\":360},{\"action\":\"block\",\"tick\":540},{\"action\":\"charge\",\"tick\":560},{\"action\":\"strike\",\"tick\":570}],\"result\":{\"status\":\"won\",\"elapsedMs\":4758.333333333333,\"perfects\":3}}}]}",
  "playground:v1:snake.highscore": "55",
  "playground:v1:snake.best.easy": "30",
  "playground:v1:snake.best.normal": "42",
  "playground:v1:snake.best.hard": "55",
  "playground:v1:snake.difficulty": "hard",
  "playground:v1:snake.run": "{\"version\":1,\"gameId\":\"snake\",\"mode\":\"normal\",\"savedAt\":1798457400000,\"state\":{\"difficulty\":\"hard\",\"roundSeed\":101,\"engine\":{\"config\":{\"width\":20,\"height\":20,\"initialLength\":3,\"initialStepMs\":115,\"minStepMs\":55,\"speedUpMs\":7,\"scorePerFood\":10},\"initialSnake\":null,\"initialDirection\":\"right\",\"initialFood\":null,\"snake\":[{\"x\":12,\"y\":10},{\"x\":11,\"y\":10},{\"x\":10,\"y\":10}],\"food\":{\"x\":13,\"y\":2},\"direction\":\"right\",\"turnQueue\":[],\"status\":\"running\",\"score\":0,\"stepMs\":115,\"rngState\":1831565914},\"timing\":{\"accumulator\":35}}}",
  "playground:v1:snake.lastPlayed": "1798452000000",
  "playground:v1:tetris.best.easy": "800",
  "playground:v1:tetris.best.normal": "1200",
  "playground:v1:tetris.best.hard": "1600",
  "playground:v1:tetris.difficulty": "hard",
  "playground:v1:tetris.run": "{\"version\":1,\"gameId\":\"tetris\",\"mode\":\"normal\",\"savedAt\":1798457400000,\"state\":{\"difficulty\":\"hard\",\"roundSeed\":102,\"engine\":{\"config\":{\"width\":10,\"height\":20,\"linesPerLevel\":10,\"initialGravityMs\":550,\"gravityStepMs\":80,\"minGravityMs\":60},\"initialBoard\":[[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null]],\"initialPiece\":null,\"initialQueue\":[],\"board\":[[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null],[null,null,null,null,null,null,null,null,null,null]],\"active\":{\"type\":\"I\",\"rotation\":0,\"x\":3,\"y\":0},\"next\":\"O\",\"queue\":[\"O\"],\"bag\":[\"T\",\"L\",\"J\",\"S\",\"Z\"],\"rngState\":2399460388,\"status\":\"running\",\"score\":0,\"lines\":0,\"level\":1,\"gravityMs\":550},\"timing\":{\"gravityClock\":40,\"softDropClock\":12}}}",
  "playground:v1:tetris.lastPlayed": "1798448400000",
  "playground:v1:2048.best": "512",
  "playground:v1:2048.best.easy": "128",
  "playground:v1:2048.best.normal": "512",
  "playground:v1:2048.best.hard": "1024",
  "playground:v1:2048.difficulty": "hard",
  "playground:v1:2048.run": "{\"version\":1,\"gameId\":\"2048\",\"mode\":\"normal\",\"savedAt\":1798457400000,\"state\":{\"version\":1,\"difficulty\":\"hard\",\"seed\":103,\"engine\":{\"version\":1,\"board\":[[2,null,null,null],[4,null,null,null],[4,null,null,null],[null,null,null,null]],\"score\":4,\"status\":\"playing\",\"fourChance\":0.2,\"initialTiles\":3,\"initialBoard\":null,\"rngState\":1767624719}}}",
  "playground:v1:2048.lastPlayed": "1798444800000",
  "playground:v1:breakout.best.easy": "20",
  "playground:v1:breakout.best.normal": "30",
  "playground:v1:breakout.best.hard": "40",
  "playground:v1:breakout.difficulty": "hard",
  "playground:v1:breakout.run": "{\"version\":1,\"gameId\":\"breakout\",\"mode\":\"normal\",\"savedAt\":1798457400000,\"state\":{\"version\":1,\"difficulty\":\"hard\",\"seed\":104,\"engine\":{\"config\":{\"width\":480,\"height\":720,\"paddleWidth\":72,\"paddleHeight\":14,\"paddleSpeed\":620,\"paddleBottomMargin\":36,\"ballRadius\":8,\"ballSpeed\":380,\"ballSpeedGain\":50,\"maxBallSpeed\":760,\"lives\":2,\"brickColumns\":10,\"brickRows\":4,\"brickMaxRows\":8,\"brickRowsPerLevel\":1,\"brickTop\":72,\"brickSideMargin\":24,\"brickGap\":4,\"brickHeight\":24,\"scorePerBrick\":10,\"serveAngleDegrees\":30,\"maxBounceAngleDegrees\":60},\"initialLevel\":1,\"initialBricks\":null,\"initialBall\":null,\"paddleX\":240,\"paddleDirection\":0,\"ball\":{\"x\":240,\"y\":662,\"vx\":189.99999999999997,\"vy\":-329.0896534380867,\"attached\":false},\"bricks\":[{\"id\":0,\"row\":0,\"col\":0,\"x\":24,\"y\":72,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":1,\"row\":0,\"col\":1,\"x\":67.6,\"y\":72,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":2,\"row\":0,\"col\":2,\"x\":111.2,\"y\":72,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":3,\"row\":0,\"col\":3,\"x\":154.8,\"y\":72,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":4,\"row\":0,\"col\":4,\"x\":198.4,\"y\":72,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":5,\"row\":0,\"col\":5,\"x\":242,\"y\":72,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":6,\"row\":0,\"col\":6,\"x\":285.6,\"y\":72,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":7,\"row\":0,\"col\":7,\"x\":329.2,\"y\":72,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":8,\"row\":0,\"col\":8,\"x\":372.8,\"y\":72,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":9,\"row\":0,\"col\":9,\"x\":416.40000000000003,\"y\":72,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":10,\"row\":1,\"col\":0,\"x\":24,\"y\":100,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":11,\"row\":1,\"col\":1,\"x\":67.6,\"y\":100,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":12,\"row\":1,\"col\":2,\"x\":111.2,\"y\":100,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":13,\"row\":1,\"col\":3,\"x\":154.8,\"y\":100,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":14,\"row\":1,\"col\":4,\"x\":198.4,\"y\":100,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":15,\"row\":1,\"col\":5,\"x\":242,\"y\":100,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":16,\"row\":1,\"col\":6,\"x\":285.6,\"y\":100,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":17,\"row\":1,\"col\":7,\"x\":329.2,\"y\":100,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":18,\"row\":1,\"col\":8,\"x\":372.8,\"y\":100,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":19,\"row\":1,\"col\":9,\"x\":416.40000000000003,\"y\":100,\"width\":39.6,\"height\":24,\"colorTier\":0,\"points\":10},{\"id\":20,\"row\":2,\"col\":0,\"x\":24,\"y\":128,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":21,\"row\":2,\"col\":1,\"x\":67.6,\"y\":128,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":22,\"row\":2,\"col\":2,\"x\":111.2,\"y\":128,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":23,\"row\":2,\"col\":3,\"x\":154.8,\"y\":128,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":24,\"row\":2,\"col\":4,\"x\":198.4,\"y\":128,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":25,\"row\":2,\"col\":5,\"x\":242,\"y\":128,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":26,\"row\":2,\"col\":6,\"x\":285.6,\"y\":128,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":27,\"row\":2,\"col\":7,\"x\":329.2,\"y\":128,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":28,\"row\":2,\"col\":8,\"x\":372.8,\"y\":128,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":29,\"row\":2,\"col\":9,\"x\":416.40000000000003,\"y\":128,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":30,\"row\":3,\"col\":0,\"x\":24,\"y\":156,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":31,\"row\":3,\"col\":1,\"x\":67.6,\"y\":156,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":32,\"row\":3,\"col\":2,\"x\":111.2,\"y\":156,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":33,\"row\":3,\"col\":3,\"x\":154.8,\"y\":156,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":34,\"row\":3,\"col\":4,\"x\":198.4,\"y\":156,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":35,\"row\":3,\"col\":5,\"x\":242,\"y\":156,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":36,\"row\":3,\"col\":6,\"x\":285.6,\"y\":156,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":37,\"row\":3,\"col\":7,\"x\":329.2,\"y\":156,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":38,\"row\":3,\"col\":8,\"x\":372.8,\"y\":156,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10},{\"id\":39,\"row\":3,\"col\":9,\"x\":416.40000000000003,\"y\":156,\"width\":39.6,\"height\":24,\"colorTier\":1,\"points\":10}],\"score\":0,\"lives\":2,\"level\":1,\"ballSpeed\":380,\"status\":\"running\",\"accumulatorMs\":0,\"rngState\":1831565917}}}",
  "playground:v1:breakout.lastPlayed": "1798441200000",
  "playground:v1:minesweeper.scores": "{\"version\":1,\"records\":{\"beginner\":12000,\"intermediate\":45000,\"expert\":90000}}",
  "playground:v1:minesweeper.run": "{\"version\":1,\"gameId\":\"minesweeper\",\"mode\":\"normal\",\"savedAt\":1798457400000,\"state\":{\"seed\":105,\"engine\":{\"version\":1,\"config\":{\"rows\":16,\"cols\":16,\"mines\":40,\"firstClickSafe\":true},\"cells\":[{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":4},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":3},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":true,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":4},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":4},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":4},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":4},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":3},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":true,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":2},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":0},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1},{\"mine\":false,\"revealed\":false,\"flagged\":false,\"adjacent\":1}],\"status\":\"playing\",\"elapsedMs\":0,\"flagged\":0,\"placed\":true,\"exploded\":null,\"rngState\":248188593,\"initialMineIndexes\":null,\"minesMigrated\":false}}}",
  "playground:v1:minesweeper.lastPlayed": "1798437600000",
  "playground:v1:zhen-sha.tutorial": "done",
  "playground:v1:zhen-sha.run": "{\"version\":1,\"gameId\":\"zhen-sha\",\"mode\":\"normal\",\"savedAt\":1798457400000,\"state\":{\"engine\":{\"version\":1,\"chart\":{\"bosses\":[{\"name\":\"黑煞\",\"phases\":[{\"id\":\"kill-gate-1\",\"moves\":[{\"id\":\"kill-gate-strike\",\"telegraphMs\":900,\"activeMs\":300,\"parryWindowMs\":100,\"damage\":1}]}]}],\"recoveryMs\":600,\"firstTelegraphMs\":1500},\"bossIndex\":0,\"phaseIndex\":0,\"moveIndex\":0,\"stepIndex\":1,\"accumulatorMs\":0,\"status\":\"playing\",\"attack\":{\"impactStep\":180,\"doomed\":false},\"nextAttackAtStep\":0,\"charging\":false,\"momentum\":0,\"perfects\":0,\"hits\":0,\"score\":0,\"breakUntilStep\":null,\"lastJudgement\":null,\"inputSeq\":0,\"pendingInputs\":[],\"events\":[]},\"events\":[]}}",
  "playground:v1:zhen-sha.lastPlayed": "1798434000000",
  "playground:v1:blank.lastPlayed": "1798430400000",
  "playground:v1:legacy.unknown.marker": "clear-me",
  "other-app:keep": "keep-other-app",
  "playground:v10:keep": "keep-v10",
});
const SEED_PREFIX_KEYS = Object.freeze(
  Object.keys(SEEDED_VALUES)
    .filter((key) => key.startsWith(PREFIX))
    .sort(),
);
const SEED_NON_LAST_PLAYED_KEYS = Object.freeze(
  SEED_PREFIX_KEYS.filter((key) => !key.endsWith('.lastPlayed')),
);
const SEED_LAST_PLAYED_KEYS = Object.freeze(
  SEED_PREFIX_KEYS.filter((key) => key.endsWith('.lastPlayed')),
);
const CLEARED_COUNT = SEED_PREFIX_KEYS.length;
const CLEARED_STATUS = `已清空 ${String(CLEARED_COUNT)} 条`;

const CAPTURE_TARGET = CAPTURE_TARGET_IDS.DESKTOP;
const DECLARED_TARGETS = Object.freeze([CAPTURE_TARGET]);

if (isPrintCaptureTargetsRequested(process.argv.slice(2))) {
  printCaptureTargets(SCRIPT_NAME, DECLARED_TARGETS, DEFAULT_PREVIEW_PORT);
}

const REPO_ROOT = CAPTURE_REPO_ROOT;
const NODE_MODULES = join(REPO_ROOT, 'node_modules');
const VITE_ENTRY = join(NODE_MODULES, 'vite', 'bin', 'vite.js');
const PREVIEW_PORT = parsePreviewPort(process.env.PREVIEW_PORT, DEFAULT_PREVIEW_PORT);

function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function displayRoot(root) {
  return relative(REPO_ROOT, root).split(sep).join('/') || '.';
}

function absoluteRoot(root) {
  return resolve(REPO_ROOT, root);
}

function linkSharedDependencies(root) {
  const link = join(root, 'node_modules');
  let stats = null;
  try {
    stats = lstatSync(link);
  } catch (error) {
    if (!error || error.code !== 'ENOENT') {
      throw error;
    }
  }
  if (stats !== null) {
    if (stats.isSymbolicLink()) {
      if (readlinkSync(link) === NODE_MODULES) {
        return;
      }
      unlinkSync(link);
    } else {
      check(
        false,
        `${displayRoot(root)}/node_modules is a real directory, not the shared ` +
          'checkout dependency link; remove it and re-run (do not copy node_modules).',
      );
    }
  }
  symlinkSync(NODE_MODULES, link, 'dir');
}

function prepareRoot() {
  const absolute = absoluteRoot(PRODUCT_ROOT);
  const prepareCommand = `git archive ${PRODUCT_COMMIT} | tar -x -C ${displayRoot(PRODUCT_ROOT)}`;
  check(
    existsSync(join(absolute, 'package.json')),
    `missing product tree at ${displayRoot(PRODUCT_ROOT)}; extract it on the ` +
      `host first: ${prepareCommand}`,
  );
  const tree = computeProductTreeDigest(absolute, { prepareCommand });
  const fileCount = Object.keys(tree.files).length;
  check(
    tree.sha256 === PRODUCT_TREE_SHA256 && fileCount === PRODUCT_FILE_COUNT,
    `${displayRoot(PRODUCT_ROOT)} product tree digest ${tree.sha256} ` +
      `(${String(fileCount)} files) != pinned ${PRODUCT_TREE_SHA256} ` +
      `(${String(PRODUCT_FILE_COUNT)} files); re-extract with "${prepareCommand}".`,
  );
  return {
    commit: PRODUCT_COMMIT,
    short: PRODUCT_SHORT,
    root: displayRoot(PRODUCT_ROOT),
    productTreeSha256: tree.sha256,
    fileCount,
  };
}

function buildTree(tree) {
  const absolute = absoluteRoot(tree.root);
  linkSharedDependencies(absolute);
  if (!existsSync(VITE_ENTRY)) {
    throw new Error(`Missing ${VITE_ENTRY}; run npm run deps:worktree first.`);
  }
  console.log(`building fixed product tree ${tree.short}: ${tree.root}`);
  const built = spawnSync(process.execPath, [VITE_ENTRY, 'build'], {
    cwd: absolute,
    stdio: 'inherit',
  });
  check(
    built.status === 0,
    `vite build failed with status ${String(built.status)}.`,
  );
  const pwa = spawnSync(
    process.execPath,
    [join(absolute, 'scripts', 'generate-pwa.mjs')],
    { cwd: absolute, stdio: 'inherit' },
  );
  check(
    pwa.status === 0,
    `PWA generation failed with status ${String(pwa.status)}.`,
  );
}

function startPreview(tree) {
  return spawn(
    process.execPath,
    [
      VITE_ENTRY,
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      String(PREVIEW_PORT),
      '--strictPort',
    ],
    { cwd: absoluteRoot(tree.root), stdio: ['ignore', 'ignore', 'pipe'] },
  );
}

async function stopPreview(child) {
  if (child === null || child.exitCode !== null) {
    return;
  }
  child.kill('SIGTERM');
  await new Promise((resolvePromise) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolvePromise();
    }, 5_000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolvePromise();
    });
  });
}

function pngSize(buffer) {
  check(
    buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
    'capture did not produce a PNG',
  );
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function storageKeysInPage() {
  const keys = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key !== null) {
      keys.push(key);
    }
  }
  return keys.sort();
}

async function installProbeAndSeed(page) {
  await page.addInitScript(
    ({ entries, nonPrefix, seedMarkerKey, docMarkerKey }) => {
      const probe = { fetch: 0, xhr: 0, ws: 0 };
      window.__plan2137Probe = probe;
      const nativeFetch = window.fetch.bind(window);
      window.fetch = (...args) => {
        probe.fetch += 1;
        return nativeFetch(...args);
      };
      const nativeOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function patchedOpen(...args) {
        probe.xhr += 1;
        return nativeOpen.apply(this, args);
      };
      const NativeWebSocket = window.WebSocket;
      window.WebSocket = function PatchedWebSocket(...args) {
        probe.ws += 1;
        return new NativeWebSocket(...args);
      };
      window.WebSocket.prototype = NativeWebSocket.prototype;

      if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') {
        return;
      }
      if (sessionStorage.getItem(docMarkerKey) === '1') {
        window.__plan2137Marker = 'reloaded';
      } else {
        sessionStorage.setItem(docMarkerKey, '1');
        window.__plan2137Marker = 'alive';
      }
      if (sessionStorage.getItem(seedMarkerKey) !== '1') {
        for (const [key, value] of entries) {
          localStorage.setItem(key, value);
        }
        for (const [key, value] of nonPrefix) {
          localStorage.setItem(key, value);
        }
        sessionStorage.setItem(seedMarkerKey, '1');
      }
    },
    {
      entries: Object.entries(SEEDED_VALUES),
      nonPrefix: Object.entries(NON_PREFIX),
      seedMarkerKey: '__plan2137Seeded',
      docMarkerKey: '__plan2137Doc',
    },
  );
}

async function openPage(browser, viewport) {
  const context = await createDesktopContext(browser, {
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: DPR,
    colorScheme: SCHEME,
    reducedMotion: REDUCED_MOTION,
    locale: LOCALE,
    timezoneId: TIMEZONE,
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  const networkRequests = [];
  let navigations = 0;
  page.on('pageerror', (error) => {
    pageErrors.push(String(error));
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('request', (request) => {
    const type = request.resourceType();
    if (type === 'fetch' || type === 'xhr' || type === 'websocket') {
      networkRequests.push(`${request.method()} ${request.url()}`);
    }
  });
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      navigations += 1;
    }
  });
  await installProbeAndSeed(page);
  await page.clock.setFixedTime(FIXED_NOW_MS);
  return {
    context,
    page,
    pageErrors,
    consoleErrors,
    networkRequests,
    getNavigations: () => navigations,
  };
}

async function storageKeys(page) {
  return page.evaluate(storageKeysInPage);
}

async function gotoSettings(page, origin) {
  await page.goto(`${origin}/${SETTINGS_ROUTE}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="settings-page"]');
  await page.waitForSelector('[data-testid="settings-home"]');
}

async function gotoHub(page, origin) {
  await page.goto(`${origin}/${HUB_ROUTE}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="enter-daily"]', { state: 'visible' });
  await page.waitForSelector('[data-testid="game-card-snake"]', { state: 'visible' });
}

async function gotoGame(page, origin, scene, phase) {
  await page.goto(`${origin}/${scene.route}`, { waitUntil: 'networkidle' });
  await page.waitForSelector(`[data-testid="${scene.gameId}-game"]`, {
    state: 'visible',
  });
  await page.waitForFunction(
    (gameId) => window.__playground?.gameId === gameId,
    scene.gameId,
  );
  if (phase === 'before') {
    await page.waitForSelector('[data-testid="run-resume"]', { state: 'visible' });
    return;
  }
  if (['snake', 'tetris', '2048', 'breakout'].includes(scene.gameId)) {
    await page.waitForSelector(
      '[data-testid="overlay"] [data-action="primary"]:not([disabled])',
      { state: 'visible' },
    );
  } else if (scene.gameId === 'minesweeper') {
    await page.waitForSelector('[data-testid="scores-empty"]', { state: 'visible' });
  } else if (scene.gameId === 'zhen-sha') {
    await page.waitForSelector('[data-testid="zhen-sha-game"]', { state: 'visible' });
  }
  await page.waitForFunction(
    () => document.querySelector('[data-testid="run-resume"]') === null,
  );
}

async function scrollScene(page, scene) {
  if (scene.kind === 'settings' && scene.scroll === 'bottom') {
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    return;
  }
  if (scene.scroll === 'scores') {
    await page
      .locator('[data-testid="minesweeper-game"] [data-testid="scores-panel"]')
      .scrollIntoViewIfNeeded();
    return;
  }
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
}

async function readShotState(page, scene) {
  return page.evaluate(
    ({ kind, gameId, nonPrefix, expectedFixedNow, seedPrefixKeys, seedNonLastPlayedKeys }) => {
      const probe = window.__plan2137Probe ?? { fetch: 0, xhr: 0, ws: 0 };
      const rectOf = (element) => {
        if (!(element instanceof Element)) {
          return null;
        }
        const box = element.getBoundingClientRect();
        return {
          left: box.left,
          right: box.right,
          top: box.top,
          bottom: box.bottom,
          width: box.width,
          height: box.height,
        };
      };
      const isVisible = (element) => {
        if (!(element instanceof HTMLElement)) {
          return false;
        }
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return (
          !element.hidden &&
          box.width > 0 &&
          box.height > 0 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          style.opacity !== '0'
        );
      };
      const describe = (element) => {
        if (!(element instanceof HTMLElement)) {
          return null;
        }
        return {
          tagName: element.tagName,
          type: element.getAttribute('type'),
          testId: element.getAttribute('data-testid'),
          text: (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
          ariaExpanded: element.getAttribute('aria-expanded'),
          disabled: element instanceof HTMLButtonElement ? element.disabled : null,
          rect: rectOf(element),
          visible: isVisible(element),
        };
      };
      const byTestId = (id) => document.querySelector(`[data-testid="${id}"]`);
      const textOf = (id) => {
        const element = byTestId(id);
        return element instanceof HTMLElement
          ? (element.textContent ?? '').replace(/\s+/g, ' ').trim()
          : null;
      };
      const keys = [];
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index);
        if (key !== null) {
          keys.push(key);
        }
      }
      keys.sort();
      const prefixKeys = keys.filter((key) => key.startsWith('playground:v1:'));
      const storedNonPrefix = {};
      for (const key of Object.keys(nonPrefix)) {
        storedNonPrefix[key] = localStorage.getItem(key);
      }
      const storedSeedValues = {};
      for (const key of seedNonLastPlayedKeys) {
        storedSeedValues[key] = localStorage.getItem(key);
      }
      const storedLastPlayed = {};
      for (const key of keys) {
        if (key.endsWith('.lastPlayed')) {
          storedLastPlayed[key] = localStorage.getItem(key);
        }
      }
      const targets = [
        ...document.querySelectorAll('#view .button, #view .game-card'),
      ]
        .filter(isVisible)
        .map((element) => {
          const rect = rectOf(element);
          return {
            tagName: element.tagName,
            testId: element.getAttribute('data-testid'),
            text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 48),
            width: rect?.width ?? null,
            height: rect?.height ?? null,
            twentyFourFour: rect !== null && rect.width >= 44 && rect.height >= 44,
          };
        });
      const root = document.documentElement;
      const base = {
        url: window.location.href,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        overflow: { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth },
        probe: { fetch: probe.fetch, xhr: probe.xhr, ws: probe.ws },
        marker: window.__plan2137Marker ?? null,
        storage: {
          keys,
          prefixKeys,
          expectedPrefixKeys: seedPrefixKeys,
          nonPrefix: storedNonPrefix,
          seedNonLastPlayedValues: storedSeedValues,
          lastPlayedValues: storedLastPlayed,
          legacyUnknownPresent: keys.includes('playground:v1:legacy.unknown.marker'),
        },
        targets,
        scrollY: window.scrollY,
      };

      if (kind === 'settings') {
        const reset = byTestId('settings-reset');
        const confirm = byTestId('settings-reset-confirm');
        const sound = byTestId('settings-sound');
        const volume = byTestId('settings-volume');
        const motionSystem = byTestId('settings-motion-system');
        const motionReduce = byTestId('settings-motion-reduce');
        return {
          ...base,
          settings: {
            present: isVisible(byTestId('settings-page')),
            soundChecked: sound instanceof HTMLInputElement ? sound.checked : null,
            volumeValue: volume instanceof HTMLInputElement ? volume.value : null,
            volumeLabel: textOf('settings-volume-value'),
            motionSystemChecked:
              motionSystem instanceof HTMLInputElement ? motionSystem.checked : null,
            motionReduceChecked:
              motionReduce instanceof HTMLInputElement ? motionReduce.checked : null,
            resetExpanded:
              reset instanceof HTMLElement ? reset.getAttribute('aria-expanded') : null,
            confirmHidden: confirm instanceof HTMLElement ? confirm.hidden : null,
            statusText: textOf('settings-reset-status'),
            alertText: textOf('settings-reset-alert'),
            reset: describe(reset),
            confirm: describe(confirm),
            confirmYes: describe(byTestId('settings-reset-confirm-yes')),
            confirmCancel: describe(byTestId('settings-reset-cancel')),
            home: describe(byTestId('settings-home')),
          },
        };
      }

      if (kind === 'hub') {
        const cardIds = [
          'snake',
          'tetris',
          '2048',
          'breakout',
          'minesweeper',
          'zhen-sha',
          'blank',
        ];
        return {
          ...base,
          hub: {
            dailyText: textOf('enter-daily'),
            recordsText: textOf('enter-records'),
            achievementsText: textOf('enter-achievements'),
            ghost: {
              present: isVisible(byTestId('hub-ghost')),
              text: textOf('hub-ghost'),
            },
            cards: cardIds.map((id) => ({
              id,
              present: isVisible(byTestId(`game-card-${id}`)),
              lastPlayed: textOf(`game-card-last-played-${id}`),
              achievements: textOf(`game-card-achievements-${id}`),
            })),
          },
        };
      }

      const gameRoot = byTestId(`${gameId}-game`);
      const primary =
        gameRoot?.querySelector('[data-testid="overlay"] [data-action="primary"]') ??
        gameRoot?.querySelector('[data-testid="overlay-primary"]') ??
        null;
      const pressed = [
        ...document.querySelectorAll(
          '[data-testid="difficulty-selector"] [aria-pressed="true"]',
        ),
      ]
        .filter(isVisible)
        .map((element) => element.getAttribute('data-difficulty'));
      return {
        ...base,
        game: {
          id: gameId,
          present: isVisible(gameRoot),
          dataStatus: gameRoot?.getAttribute('data-status') ?? null,
          resumeVisible: isVisible(byTestId('run-resume')),
          discardVisible: isVisible(byTestId('run-discard')),
          promptVisible: isVisible(byTestId('run-resume-prompt')),
          resumeText: textOf('run-resume'),
          discardText: textOf('run-discard'),
          primary: describe(primary),
          best: textOf('best'),
          statusText: textOf('status'),
          pressedDifficulties: pressed,
          scoresEmptyVisible: isVisible(byTestId('scores-empty')),
          scoreBeginnerText: textOf('score-beginner-time'),
          scoreIntermediateText: textOf('score-intermediate-time'),
          scoreExpertText: textOf('score-expert-time'),
          tutorialHintVisible: isVisible(byTestId('tutorial-hint')),
          tutorialHintText: textOf('tutorial-copy'),
          scoresPanelRect: rectOf(byTestId('scores-panel')),
          expectedFixedNow,
        },
      };
    },
    {
      kind: scene.kind,
      gameId: scene.gameId ?? scene.id,
      nonPrefix: NON_PREFIX,
      expectedFixedNow: String(FIXED_NOW_MS),
      seedPrefixKeys: [...SEED_PREFIX_KEYS],
      seedNonLastPlayedKeys: [...SEED_NON_LAST_PLAYED_KEYS],
    },
  );
}

function targetPasses(label, targets, assertions) {
  const failed = targets.filter((target) => !target.twentyFourFour);
  assertions.push({
    name: `${label} controls keep a hit area of at least 44x44 CSS px`,
    pass: targets.length > 0 && failed.length === 0,
    detail:
      targets.length === 0
        ? 'no visible controls found'
        : failed.length === 0
          ? `${String(targets.length)} controls checked`
          : failed
              .map(
                (target) =>
                  `${target.testId ?? target.tagName} ${String(target.width)}x${String(target.height)}`,
              )
              .join(', '),
  });
}

function storageAssertions(phase, scene, state, assertions) {
  const nonPrefixMatches = Object.entries(NON_PREFIX).every(
    ([key, value]) => state.storage.nonPrefix[key] === value,
  );
  assertions.push({
    name: 'non-prefix neighbouring keys keep their exact values',
    pass: nonPrefixMatches,
    detail: JSON.stringify(state.storage.nonPrefix),
  });

  const allNonLastPlayedValuesMatch = SEED_NON_LAST_PLAYED_KEYS.every(
    (key) => state.storage.seedNonLastPlayedValues[key] === SEEDED_VALUES[key],
  );
  const noUnexpectedPrefixKeys =
    phase === 'before'
      ? SEED_PREFIX_KEYS.every((key) => state.storage.prefixKeys.includes(key)) &&
        state.storage.prefixKeys.every((key) => SEED_PREFIX_KEYS.includes(key))
      : scene.kind === 'game'
        ? state.storage.prefixKeys.every((key) => key.endsWith('.lastPlayed'))
        : state.storage.prefixKeys.length === 0;
  assertions.push({
    name:
      phase === 'before'
        ? 'Before keeps every seeded namespaced key and nothing else'
        : scene.kind === 'game'
          ? 'After game entry only records the fresh lastPlayed timestamp'
          : 'After clearing leaves no playground:v1: key',
    pass:
      phase === 'before'
        ? noUnexpectedPrefixKeys && allNonLastPlayedValuesMatch
        : noUnexpectedPrefixKeys && Object.keys(state.storage.seedNonLastPlayedValues).every(
            (key) => state.storage.seedNonLastPlayedValues[key] === null,
          ),
    detail: `prefixKeys=${JSON.stringify(state.storage.prefixKeys)}`,
  });

  if (phase === 'before') {
    if (scene.kind === 'game') {
      assertions.push({
        name: 'Before game entry keeps every seeded lastPlayed key',
        pass: SEED_LAST_PLAYED_KEYS.every(
          (key) => typeof state.storage.lastPlayedValues[key] === 'string',
        ),
        detail: JSON.stringify(state.storage.lastPlayedValues),
      });
    } else if (scene.kind === 'hub' || scene.id === 'settings' || scene.id === 'settings-reset') {
      assertions.push({
        name: 'Before ledger and hub keep every seeded lastPlayed value',
        pass: SEED_LAST_PLAYED_KEYS.every(
          (key) => state.storage.lastPlayedValues[key] === SEEDED_VALUES[key],
        ),
        detail: JSON.stringify(state.storage.lastPlayedValues),
      });
    }
  }
}

function sceneAssertions(phase, scene, state, assertions) {
  if (scene.kind === 'settings') {
    const settings = state.settings;
    if (phase === 'before') {
      assertions.push({
        name: 'Before settings show the seeded non-default preferences',
        pass:
          settings.present === true &&
          settings.soundChecked === false &&
          settings.volumeValue === '37' &&
          settings.volumeLabel === '37' &&
          settings.motionSystemChecked === false &&
          settings.motionReduceChecked === true &&
          settings.resetExpanded === 'false' &&
          settings.confirmHidden === true &&
          settings.statusText === '' &&
          settings.alertText === '',
        detail: JSON.stringify(settings),
      });
    } else {
      assertions.push({
        name: 'After settings show defaults and the cleared count',
        pass:
          settings.present === true &&
          settings.soundChecked === true &&
          settings.volumeValue === '100' &&
          settings.volumeLabel === '100' &&
          settings.motionSystemChecked === true &&
          settings.motionReduceChecked === false &&
          settings.resetExpanded === 'false' &&
          settings.confirmHidden === true &&
          settings.statusText === CLEARED_STATUS &&
          settings.alertText === '',
        detail: JSON.stringify(settings),
      });
    }
    return;
  }

  if (scene.kind === 'hub') {
    const hub = state.hub;
    const cardsById = new Map(hub.cards.map((card) => [card.id, card]));
    const sixCards = GAME_IDS.map((id) => cardsById.get(id));
    if (phase === 'before') {
      assertions.push({
        name: 'Before hub shows today, report count, achievement count, ghost and last played',
        pass:
          hub.dailyText?.includes('今日一局 · 已打') === true &&
          hub.recordsText === '战绩册 · 3 条' &&
          hub.achievementsText === '成就墙 · 7/18' &&
          hub.ghost.present === true &&
          sixCards.every(
            (card) =>
              card !== undefined &&
              card.present === true &&
              card.lastPlayed !== '还没玩过' &&
              card.lastPlayed?.includes('小时前') === true &&
              card.achievements === '成就 1/2',
          ),
        detail: JSON.stringify(hub),
      });
    } else {
      assertions.push({
        name: 'After hub is empty: no check-in, records, achievements, ghost or last played',
        pass:
          hub.dailyText?.includes('今日一局 · 未打') === true &&
          hub.recordsText === '战绩册 · 0 条' &&
          hub.achievementsText === '成就墙 · 0/18' &&
          hub.ghost.present === false &&
          sixCards.every(
            (card) =>
              card !== undefined &&
              card.present === true &&
              card.lastPlayed?.endsWith('还没玩过') === true &&
              card.achievements === '成就 0/2',
          ),
        detail: JSON.stringify(hub),
      });
    }
    return;
  }

  const game = state.game;
  if (phase === 'before') {
    const expectedBest = EXPECTED_BEST_BEFORE[game.id];
    const difficultyOk = ['snake', 'tetris', '2048', 'breakout'].includes(game.id)
      ? game.pressedDifficulties.length === 1 && game.pressedDifficulties[0] === 'hard'
      : true;
    const minesweeperOk =
      game.id !== 'minesweeper' ||
      (game.scoresEmptyVisible === false &&
        game.scoreBeginnerText !== '—' &&
        game.scoreIntermediateText !== '—' &&
        game.scoreExpertText !== '—');
    assertions.push({
      name: 'Before game entry offers resume and keeps its seeded records',
      pass:
        game.present === true &&
        game.resumeVisible === true &&
        game.discardVisible === true &&
        (expectedBest === undefined || game.best === expectedBest) &&
        difficultyOk &&
        minesweeperOk &&
        (game.id === 'zhen-sha'
          ? game.tutorialHintVisible === false
          : true),
      detail: JSON.stringify(game),
    });
  } else {
    const afterBest = EXPECTED_BEST_BEFORE[game.id] === undefined ? null : '0';
    const difficultyOk = ['snake', 'tetris', '2048', 'breakout'].includes(game.id)
      ? game.pressedDifficulties.length === 1 &&
        game.pressedDifficulties[0] === 'normal'
      : true;
    const minesweeperOk =
      game.id !== 'minesweeper' ||
      (game.scoresEmptyVisible === true &&
        game.scoreBeginnerText === '—' &&
        game.scoreIntermediateText === '—' &&
        game.scoreExpertText === '—');
    assertions.push({
      name: 'After game entry is empty/default with no resume prompt',
      pass:
        game.present === true &&
        game.resumeVisible === false &&
        game.discardVisible === false &&
        (game.id === 'zhen-sha' || game.best === afterBest) &&
        difficultyOk &&
        minesweeperOk &&
        (['snake', 'tetris', '2048', 'breakout'].includes(game.id)
          ? game.primary?.visible === true
          : true),
      detail: JSON.stringify(game),
    });
  }
  if (scene.scroll === 'scores') {
    const rect = state.game.scoresPanelRect;
    const inViewport =
      rect !== null &&
      rect.bottom > 0 &&
      rect.top < state.viewport.height &&
      rect.right > 0 &&
      rect.left < state.viewport.width;
    assertions.push({
      name: 'scores panel is inside the captured viewport',
      pass: inViewport === true,
      detail: `scrollY=${String(state.scrollY)}, rect=${JSON.stringify(rect)}`,
    });
  }
}

function buildAssertions(phase, scene, viewport, state, pageErrors, consoleErrors, networkRequests) {
  const assertions = [
    {
      name: 'viewport matches the captured size',
      pass:
        state.viewport.width === viewport.width &&
        state.viewport.height === viewport.height,
      detail: `expected ${viewport.width}x${viewport.height}, observed ${state.viewport.width}x${state.viewport.height}`,
    },
    {
      name: 'document has no horizontal scroll',
      pass: state.overflow.scrollWidth <= state.overflow.clientWidth + 1,
      detail: `scrollWidth=${state.overflow.scrollWidth}, clientWidth=${state.overflow.clientWidth}`,
    },
    {
      name: 'page emitted no pageerror',
      pass: pageErrors.length === 0,
      detail: pageErrors.length === 0 ? 'none' : pageErrors.join(' | '),
    },
    {
      name: 'page emitted no console.error',
      pass: consoleErrors.length === 0,
      detail: consoleErrors.length === 0 ? 'none' : consoleErrors.join(' | '),
    },
    {
      name: 'page itself issued no fetch, XHR or WebSocket',
      pass:
        state.probe.fetch === 0 &&
        state.probe.xhr === 0 &&
        state.probe.ws === 0 &&
        networkRequests.length === 0,
      detail: `fetch=${state.probe.fetch}, xhr=${state.probe.xhr}, ws=${state.probe.ws}, requests=${networkRequests.length}`,
    },
    {
      name: 'document marker survived, so the capture never reloaded',
      pass: state.marker === 'alive',
      detail: `marker=${String(state.marker)}`,
    },
  ];
  targetPasses('visible #view .button / .game-card', state.targets, assertions);
  storageAssertions(phase, scene, state, assertions);
  sceneAssertions(phase, scene, state, assertions);
  return assertions;
}

async function captureShot(page, phase, scene, viewport, pageErrors, consoleErrors, networkRequests) {
  await settleCapturePaint(page);
  const state = await readShotState(page, scene);
  const assertions = buildAssertions(
    phase,
    scene,
    viewport,
    state,
    pageErrors,
    consoleErrors,
    networkRequests,
  );
  for (const assertion of assertions) {
    check(
      assertion.pass,
      `${phase} ${scene.id} ${viewport.id}: ${assertion.name} failed (${assertion.detail})`,
    );
  }
  const bytes = await captureStableBytes(page, { animations: 'disabled' });
  const png = pngSize(bytes);
  const pngSizePass = png.width === viewport.width && png.height === viewport.height;
  assertions.push({
    name: 'PNG dimensions equal the named viewport',
    pass: pngSizePass,
    detail: `expected ${viewport.width}x${viewport.height}, observed ${png.width}x${png.height}`,
  });
  check(
    pngSizePass,
    `${phase} ${scene.id} ${viewport.id}: PNG dimensions ${png.width}x${png.height} != ${viewport.width}x${viewport.height}.`,
  );
  return {
    file: `${phase}-${scene.id}-${viewport.id}.png`,
    phase,
    scene: scene.id,
    route: scene.route,
    viewport: { width: viewport.width, height: viewport.height },
    viewportId: viewport.id,
    theme: SCHEME,
    reducedMotion: REDUCED_MOTION,
    dpr: DPR,
    locale: LOCALE,
    timezone: TIMEZONE,
    state,
    png,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    assertions,
    data: bytes,
  };
}

async function focusInfo(page) {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) {
      return { tagName: null, testId: null, text: '', focusVisible: false, outlineStyle: null, outlineWidth: null };
    }
    const style = getComputedStyle(active);
    const box = active.getBoundingClientRect();
    return {
      tagName: active.tagName,
      testId: active.getAttribute('data-testid'),
      text: (active.textContent ?? '').replace(/\s+/g, ' ').trim(),
      focusVisible: active.matches(':focus-visible'),
      outlineStyle: style.outlineStyle,
      outlineWidth: style.outlineWidth,
      rect: {
        width: box.width,
        height: box.height,
      },
    };
  });
}

async function panelState(page) {
  return page.evaluate(() => {
    const reset = document.querySelector('[data-testid="settings-reset"]');
    const confirm = document.querySelector('[data-testid="settings-reset-confirm"]');
    const yes = document.querySelector('[data-testid="settings-reset-confirm-yes"]');
    const cancel = document.querySelector('[data-testid="settings-reset-cancel"]');
    const status = document.querySelector('[data-testid="settings-reset-status"]');
    const alert = document.querySelector('[data-testid="settings-reset-alert"]');
    const keys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key !== null) {
        keys.push(key);
      }
    }
    keys.sort();
    const rectOf = (element) => {
      if (!(element instanceof HTMLElement)) {
        return null;
      }
      const box = element.getBoundingClientRect();
      return { width: box.width, height: box.height };
    };
    const probe = window.__plan2137Probe ?? { fetch: 0, xhr: 0, ws: 0 };
    const active = document.activeElement;
    return {
      expanded: reset instanceof HTMLElement ? reset.getAttribute('aria-expanded') : null,
      hidden: confirm instanceof HTMLElement ? confirm.hidden : null,
      yesDisabled: yes instanceof HTMLButtonElement ? yes.disabled : null,
      yesRect: rectOf(yes),
      cancelRect: rectOf(cancel),
      statusText:
        status instanceof HTMLElement ? (status.textContent ?? '').trim() : null,
      alertText:
        alert instanceof HTMLElement ? (alert.textContent ?? '').trim() : null,
      url: window.location.href,
      marker: window.__plan2137Marker ?? null,
      probe: { fetch: probe.fetch, xhr: probe.xhr, ws: probe.ws },
      activeTestId:
        active instanceof HTMLElement ? active.getAttribute('data-testid') : null,
      keys,
      prefixKeys: keys.filter((key) => key.startsWith('playground:v1:')),
      nonPrefix: {
        'other-app:keep': localStorage.getItem('other-app:keep'),
        'playground:v10:keep': localStorage.getItem('playground:v10:keep'),
      },
    };
  });
}

async function runClearInteraction(page, viewport, pageErrors, consoleErrors, networkRequests, getNavigations) {
  const baseUrl = page.url();
  const baseNavigations = getNavigations();
  const baseRequests = networkRequests.length;
  const keysBefore = await storageKeys(page);
  const tabTargets = [];
  let reachedReset = false;
  for (let step = 1; step <= 60; step += 1) {
    await page.keyboard.press('Tab');
    const active = await focusInfo(page);
    tabTargets.push({ step, ...active });
    if (active.testId === 'settings-reset') {
      reachedReset = true;
      break;
    }
  }
  check(reachedReset, `keyboard Tab never reached settings-reset at ${viewport.id}`);
  const resetFocus = await focusInfo(page);

  await page.keyboard.press('Enter');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="settings-reset-confirm"]')?.hidden === false,
  );
  const opened = await panelState(page);
  const openFocus = await focusInfo(page);

  await page.keyboard.press('Tab');
  const confirmFocus = await focusInfo(page);
  await page.keyboard.press('Tab');
  const cancelFocus = await focusInfo(page);
  await page.keyboard.press('Escape');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="settings-reset-confirm"]')?.hidden === true,
  );
  const cancelled = await panelState(page);
  const cancelReturnFocus = await focusInfo(page);

  await page.keyboard.press('Enter');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="settings-reset-confirm"]')?.hidden === false,
  );
  await page.keyboard.press('Tab');
  const preConfirmFocus = await focusInfo(page);
  await page.keyboard.press('Enter');
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-testid="settings-reset-status"]')?.textContent?.trim() ===
      expected,
    CLEARED_STATUS,
  );
  await settleCapturePaint(page);
  const confirmed = await panelState(page);
  const confirmedFocus = await focusInfo(page);
  const navigationsAfter = getNavigations();
  const requestsDuring = networkRequests.length - baseRequests;

  const focused = (info) =>
    info.focusVisible === true &&
    info.outlineStyle !== 'none' &&
    Number.parseFloat(info.outlineWidth ?? '0') > 0;
  const tabTargetsPass = reachedReset && focused(resetFocus);
  const assertions = [
    {
      name: 'keyboard Tab reaches the reset trigger and shows a visible focus ring',
      pass: tabTargetsPass,
      detail: `tabs=${String(tabTargets.length)}, focus=${JSON.stringify(resetFocus)}`,
    },
    {
      name: 'Enter opens the confirmation, keeps focus on the trigger, and both buttons are 44x44',
      pass:
        opened.expanded === 'true' &&
        opened.hidden === false &&
        opened.yesDisabled === false &&
        opened.yesRect !== null &&
        opened.yesRect.width >= 44 &&
        opened.yesRect.height >= 44 &&
        opened.cancelRect !== null &&
        opened.cancelRect.width >= 44 &&
        opened.cancelRect.height >= 44 &&
        openFocus.testId === 'settings-reset' &&
        focused(openFocus),
      detail: JSON.stringify({ opened, openFocus }),
    },
    {
      name: 'Tab moves through the confirmation with a visible focus ring; Escape returns to the trigger',
      pass:
        confirmFocus.testId === 'settings-reset-confirm-yes' &&
        focused(confirmFocus) &&
        cancelFocus.testId === 'settings-reset-cancel' &&
        focused(cancelFocus) &&
        cancelled.expanded === 'false' &&
        cancelled.hidden === true &&
        cancelReturnFocus.testId === 'settings-reset' &&
        focused(cancelReturnFocus) &&
        JSON.stringify(cancelled.keys) === JSON.stringify(keysBefore),
      detail: JSON.stringify({ confirmFocus, cancelFocus, cancelled, cancelReturnFocus }),
    },
    {
      name: 'keyboard confirmation clears exactly the namespaced keys and preserves neighbours',
      pass:
        preConfirmFocus.testId === 'settings-reset-confirm-yes' &&
        preConfirmFocus.focusVisible === true &&
        confirmed.statusText === CLEARED_STATUS &&
        confirmed.alertText === '' &&
        confirmed.expanded === 'false' &&
        confirmed.hidden === true &&
        confirmed.activeTestId === 'settings-reset' &&
        focused(confirmedFocus) &&
        confirmed.prefixKeys.length === 0 &&
        confirmed.keys.length === Object.keys(NON_PREFIX).length &&
        Object.entries(NON_PREFIX).every(
          ([key, value]) => confirmed.nonPrefix[key] === value,
        ) &&
        confirmed.marker === 'alive' &&
        confirmed.url === baseUrl &&
        navigationsAfter === baseNavigations &&
        requestsDuring === 0 &&
        confirmed.probe.fetch === 0 &&
        confirmed.probe.xhr === 0 &&
        confirmed.probe.ws === 0 &&
        pageErrors.length === 0 &&
        consoleErrors.length === 0,
      detail: JSON.stringify({
        preConfirmFocus,
        confirmed,
        confirmedFocus,
        navigationsAfter,
        baseNavigations,
        requestsDuring,
        pageErrors,
        consoleErrors,
      }),
    },
  ];
  for (const assertion of assertions) {
    check(
      assertion.pass,
      `after interaction ${viewport.id}: ${assertion.name} failed (${assertion.detail})`,
    );
  }
  return {
    phase: 'after',
    scene: 'settings',
    viewportId: viewport.id,
    tabCount: tabTargets.length,
    tabTargets,
    keysBefore,
    resetFocus,
    opened,
    openFocus,
    confirmFocus,
    cancelFocus,
    cancelled,
    cancelReturnFocus,
    preConfirmFocus,
    confirmed,
    confirmedFocus,
    navigations: { base: baseNavigations, after: navigationsAfter },
    requestsDuring,
    assertions,
  };
}

async function capturePhase(browser, origin, phase, viewport) {
  const {
    context,
    page,
    pageErrors,
    consoleErrors,
    networkRequests,
    getNavigations,
  } = await openPage(browser, viewport);
  try {
    await gotoSettings(page, origin);
    let interaction = null;
    if (phase === 'after') {
      interaction = await runClearInteraction(
        page,
        viewport,
        pageErrors,
        consoleErrors,
        networkRequests,
        getNavigations,
      );
    }
    const screenshots = [];
    for (const scene of SCENES) {
      if (scene.kind === 'hub' && page.url().split('#')[1] !== '') {
        await gotoHub(page, origin);
      } else if (scene.kind === 'game' && !page.url().includes(`/games/${scene.gameId}`)) {
        // `minesweeper-scores` follows `zhen-sha` in SCENES, so it re-enters
        // the minesweeper route here before scrolling to the scores panel.
        await gotoGame(page, origin, scene, phase);
      }
      await scrollScene(page, scene);
      console.log(`capturing ${phase} ${scene.id} ${viewport.id}`);
      screenshots.push(
        await captureShot(
          page,
          phase,
          scene,
          viewport,
          pageErrors,
          consoleErrors,
          networkRequests,
        ),
      );
    }
    return { screenshots, interaction };
  } finally {
    await context.close();
  }
}

function stripBytes(shot) {
  const rest = { ...shot };
  delete rest.data;
  return rest;
}

const tree = prepareRoot();
buildTree(tree);
await assertPortAvailable(PREVIEW_PORT, '127.0.0.1', { serverName: 'preview' });

const browser = await launchCaptureBrowser('chromium');
try {
  const origin = `http://127.0.0.1:${PREVIEW_PORT}`;
  const server = startPreview(tree);
  const screenshots = [];
  const interactions = [];
  try {
    await waitForPreviewServer(server, { origin, port: PREVIEW_PORT });
    for (const phase of ['before', 'after']) {
      for (const viewport of VIEWPORTS) {
        const result = await capturePhase(browser, origin, phase, viewport);
        screenshots.push(...result.screenshots);
        if (result.interaction !== null) {
          interactions.push(result.interaction);
        }
      }
    }
  } finally {
    await stopPreview(server);
  }

  assertAllDeclaredCaptureTargets(DECLARED_TARGETS, { source: SCRIPT_NAME });
  const byFile = new Map(screenshots.map((shot) => [shot.file, shot]));
  const comparisons = [];
  for (const viewport of VIEWPORTS) {
    for (const scene of SCENES) {
      const beforeShot = byFile.get(`before-${scene.id}-${viewport.id}.png`);
      const afterShot = byFile.get(`after-${scene.id}-${viewport.id}.png`);
      check(
        beforeShot !== undefined && afterShot !== undefined,
        `missing Before / After pair for ${scene.id} at ${viewport.id}.`,
      );
      const bytesIdentical = beforeShot.sha256 === afterShot.sha256;
      comparisons.push({
        scenario: scene.id,
        viewport: { width: viewport.width, height: viewport.height },
        viewportId: viewport.id,
        beforeFile: beforeShot.file,
        afterFile: afterShot.file,
        beforeSha256: beforeShot.sha256,
        afterSha256: afterShot.sha256,
        bytesIdentical,
        visibleVisualDifference: !bytesIdentical,
      });
    }
  }

  const assertions = [
    {
      name: 'all screenshots pass their DOM, layout, storage, network and hit-area assertions',
      pass: screenshots.every((shot) => shot.assertions.every((item) => item.pass)),
      detail: `${String(screenshots.length)} shots across 2 phases x 2 viewports x ${String(SCENES.length)} scenes`,
    },
    {
      name: 'both After interaction runs pass keyboard, focus, clear, reload and network checks',
      pass: interactions.every((entry) => entry.assertions.every((item) => item.pass)),
      detail: `${String(interactions.length)} interaction runs`,
    },
    {
      name: 'every Before / After pair shows a visible state difference',
      pass: comparisons.every((item) => item.visibleVisualDifference && !item.bytesIdentical),
      detail: comparisons
        .map(
          (item) =>
            `${item.scenario}@${item.viewportId}: ${item.beforeSha256 === item.afterSha256 ? 'identical' : 'different'}`,
        )
        .join(', '),
    },
    {
      name: 'the seed includes every known localStorage group and the non-prefix boundary',
      pass:
        SEED_PREFIX_KEYS.length === CLEARED_COUNT &&
        CLEARED_STATUS === `已清空 ${String(CLEARED_COUNT)} 条` &&
        Object.keys(NON_PREFIX).length === 2 &&
        SEED_LAST_PLAYED_KEYS.length === GAME_IDS.length + 1,
      detail: `prefixKeys=${String(SEED_PREFIX_KEYS.length)}, lastPlayed=${String(SEED_LAST_PLAYED_KEYS.length)}, status=${CLEARED_STATUS}`,
    },
  ];
  for (const assertion of assertions) {
    check(
      assertion.pass,
      `report assertion failed: ${assertion.name} (${assertion.detail})`,
    );
  }

  const report = {
    script: SCRIPT_NAME,
    issue: 'yeahdongcn-mk2/playground#2137',
    subtask: 't2',
    title:
      '清空本机数据 Before / After 证据：设置、大厅与六款游戏入口（#2137/t2）',
    captureCommand: `npm run screenshots:container -- ${SCRIPT_NAME}`,
    productCommit: PRODUCT_COMMIT,
    productShort: PRODUCT_SHORT,
    provenance: tree,
    fixedNow: {
      ms: FIXED_NOW_MS,
      iso: FIXED_NOW_ISO,
      dailyDate: DAILY_DATE,
    },
    scenario:
      'Before and After are the same fixed product tree and build; only localStorage differs. Before seeds every known playground:v1 key and two non-prefix neighbours; After runs the real #/settings two-step confirmation and revisits the hub and all six game entries through the existing ?debug=1 idle seam. No DOM, CSS, storage value or image is mocked.',
    seed: {
      prefix: PREFIX,
      prefixKeyCount: CLEARED_COUNT,
      keys: [...SEED_PREFIX_KEYS],
      nonPrefix: { ...NON_PREFIX },
      lastPlayedKeys: [...SEED_LAST_PLAYED_KEYS],
      clearedStatus: CLEARED_STATUS,
    },
    environment: {
      source:
        process.env[CAPTURE_CONTAINER_FLAG] === '1' ? 'container' : 'host',
      target: CAPTURE_TARGET,
      engine: 'chromium',
      dpr: DPR,
      platform:
        process.env[CAPTURE_PLATFORM_VAR] ??
        (process.env[CAPTURE_CONTAINER_FLAG] === '1'
          ? CAPTURE_PLATFORM
          : 'unavailable'),
      imageTag: process.env[CAPTURE_IMAGE_TAG_VAR] ?? null,
      imageDigest: process.env[CAPTURE_IMAGE_DIGEST_VAR] ?? null,
      node: process.version,
      playwright: PLAYWRIGHT_IMAGE_PIN.version,
      browser: browser.version(),
      colorScheme: SCHEME,
      reducedMotion: REDUCED_MOTION,
      locale: LOCALE,
      timezone: TIMEZONE,
    },
    scenes: SCENES.map((scene) => ({ id: scene.id, route: scene.route })),
    viewports: VIEWPORTS.map(({ id, width, height }) => ({ id, width, height })),
    screenshots: screenshots.map(stripBytes),
    interactions,
    comparisons,
    assertions,
  };

  const evidenceRoot = resolve(REPO_ROOT, EVIDENCE_DIR);
  mkdirSync(evidenceRoot, { recursive: true });
  for (const shot of screenshots) {
    writeFileAtomically(join(evidenceRoot, shot.file), shot.data);
  }
  writeFileAtomically(
    join(evidenceRoot, REPORT_NAME),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(
    `wrote ${String(screenshots.length)} screenshots and ${REPORT_NAME} to ${EVIDENCE_DIR}`,
  );
} finally {
  await closeCaptureBrowser(browser);
}

function writeFileAtomically(path, bytes) {
  mkdirSync(resolve(path, '..'), { recursive: true });
  const tempPath = `${path}.tmp`;
  writeFileSync(tempPath, bytes);
  renameSync(tempPath, path);
}
