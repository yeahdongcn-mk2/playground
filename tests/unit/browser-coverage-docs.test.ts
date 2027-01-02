import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import playwrightConfig from '../../playwright.config';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const README = read('README.md');
const FRAMEWORK = read('docs/framework.md');
const SNAKE_DESIGN = read('docs/snake-design.md');
const MOBILE_SPEC = read('tests/e2e/minesweeper.mobile.spec.ts');
const NARROW_WEBKIT_SPEC = read('tests/e2e/minesweeper.narrow.webkit.spec.ts');
const WEBKIT_DEVICE = 'iPhone SE (3rd gen)';

/**
 * Cases that the Chromium and WebKit projects, and where listed the desktop
 * project, must run from one shared module. Each entry only wires the shared
 * function into a Playwright file, so the projects cannot drift into
 * separately maintained copies.
 */
const SHARED_MOBILE_ENTRIES = [
  {
    name: '2048 phone cases',
    chromium: 'tests/e2e/2048.mobile.spec.ts',
    webkit: 'tests/e2e/2048.mobile.webkit.spec.ts',
    shared: 'tests/e2e/2048-mobile-cases.ts',
    define: 'define2048MobileCases',
  },
  {
    name: 'breakout phone cases',
    chromium: 'tests/e2e/breakout.mobile.spec.ts',
    webkit: 'tests/e2e/breakout.mobile.webkit.spec.ts',
    shared: 'tests/e2e/breakout-mobile-cases.ts',
    define: 'defineBreakoutMobileCases',
  },
  {
    name: 'challenge closed loop',
    chromium: 'tests/e2e/challenge.mobile.spec.ts',
    webkit: 'tests/e2e/challenge.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/challenge.spec.ts',
    shared: 'tests/e2e/challenge-cases.ts',
    define: 'defineChallengeCases',
  },
  {
    name: 'clear local data closed loop',
    chromium: 'tests/e2e/clear-local-data.mobile.spec.ts',
    webkit: 'tests/e2e/clear-local-data.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/clear-local-data.spec.ts',
    chromiumWiring: true,
    shared: 'tests/e2e/clear-local-data-cases.ts',
    define: 'defineClearLocalDataCases',
  },
  {
    name: 'about page closed loop',
    chromium: 'tests/e2e/about.mobile.spec.ts',
    webkit: 'tests/e2e/about.mobile.webkit.spec.ts',
    // The desktop project runs the same lobby → #/about → lobby cases, so its
    // entry is a third wiring point that must not grow a copy of the assertions.
    // The Chromium phone entry is a pure wiring point too, so the flag brings it
    // under the same no-copy guard.
    desktop: 'tests/e2e/about.spec.ts',
    chromiumWiring: true,
    shared: 'tests/e2e/about-cases.ts',
    define: 'defineAboutCases',
  },
  {
    name: 'settings closed loop',
    chromium: 'tests/e2e/settings.mobile.spec.ts',
    webkit: 'tests/e2e/settings.mobile.webkit.spec.ts',
    // The desktop project runs the same default/edit/reload/motion/volume cases,
    // so every one of the three settings entries is a pure wiring point around
    // `defineSettingsCases()`.
    desktop: 'tests/e2e/settings.spec.ts',
    chromiumWiring: true,
    shared: 'tests/e2e/settings-cases.ts',
    define: 'defineSettingsCases',
  },
  {
    name: 'daily page closed loop',
    chromium: 'tests/e2e/daily.mobile.spec.ts',
    webkit: 'tests/e2e/daily.mobile.webkit.spec.ts',
    // The desktop project runs the same shared cases, so its entry is a third
    // wiring point that must not grow a copy of the assertions.
    desktop: 'tests/e2e/daily.spec.ts',
    shared: 'tests/e2e/daily-cases.ts',
    define: 'defineDailyCases',
  },
  {
    name: 'lobby today progress',
    chromium: 'tests/e2e/hub-today.mobile.spec.ts',
    webkit: 'tests/e2e/hub-today.mobile.webkit.spec.ts',
    // The desktop project runs the same two lobby states, so its entry is a
    // third wiring point that must not grow a copy of the assertions. The
    // flag brings the Pixel 7 entry under the same no-copy guard.
    desktop: 'tests/e2e/hub-today.spec.ts',
    chromiumWiring: true,
    shared: 'tests/e2e/hub-today-cases.ts',
    define: 'defineHubTodayCases',
  },
  {
    name: 'pwa offline shell',
    chromium: 'tests/e2e/pwa-offline.mobile.spec.ts',
    webkit: 'tests/e2e/pwa-offline.mobile.webkit.spec.ts',
    // The desktop project runs the same offline cases, so every PWA entry is a
    // pure wiring point around `definePwaOfflineCases()`. The Chromium flag
    // brings the Pixel 7 entry under the same no-copy guard as the other two.
    desktop: 'tests/e2e/pwa-offline.spec.ts',
    chromiumWiring: true,
    shared: 'tests/e2e/pwa-offline-cases.ts',
    define: 'definePwaOfflineCases',
  },
  {
    name: 'pwa update prompt',
    chromium: 'tests/e2e/pwa-update.mobile.spec.ts',
    webkit: 'tests/e2e/pwa-update.mobile.webkit.spec.ts',
    // All three projects run the same real Service Worker update case, so
    // every entry is a pure wiring point around `definePwaUpdateCases()`.
    desktop: 'tests/e2e/pwa-update.spec.ts',
    chromiumWiring: true,
    shared: 'tests/e2e/pwa-update-cases.ts',
    define: 'definePwaUpdateCases',
  },
  {
    name: 'framework',
    chromium: 'tests/e2e/framework.mobile.spec.ts',
    webkit: 'tests/e2e/framework.mobile.webkit.spec.ts',
    shared: 'tests/e2e/framework-mobile-cases.ts',
    define: 'defineFrameworkMobileCases',
  },
  {
    name: 'minesweeper touch gestures',
    chromium: 'tests/e2e/minesweeper.mobile.spec.ts',
    webkit: 'tests/e2e/minesweeper.mobile.webkit.spec.ts',
    shared: 'tests/e2e/minesweeper-mobile-touch-cases.ts',
    define: 'defineMinesweeperMobileTouchCases',
  },
  {
    name: 'minesweeper difficulty form',
    chromium: 'tests/e2e/minesweeper.difficulty.mobile.spec.ts',
    webkit: 'tests/e2e/minesweeper.difficulty.mobile.webkit.spec.ts',
    shared: 'tests/e2e/minesweeper-difficulty-mobile-cases.ts',
    define: 'defineMinesweeperDifficultyMobileCases',
  },
  {
    name: 'report card phone cases',
    chromium: 'tests/e2e/report-card.mobile.spec.ts',
    webkit: 'tests/e2e/report-card.mobile.webkit.spec.ts',
    shared: 'tests/e2e/report-card-mobile-cases.ts',
    define: 'defineReportCardMobileCases',
  },
  {
    name: 'records phone cases',
    chromium: 'tests/e2e/records.mobile.spec.ts',
    webkit: 'tests/e2e/records.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/records.spec.ts',
    shared: 'tests/e2e/records-cases.ts',
    define: 'defineRecordsCases',
  },
  {
    name: 'record settlement phone cases',
    chromium: 'tests/e2e/records-record.mobile.spec.ts',
    webkit: 'tests/e2e/records-record.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/records-record.spec.ts',
    shared: 'tests/e2e/records-record-cases.ts',
    define: 'defineRecordsRecordCases',
  },
  {
    name: 'save transfer',
    chromium: 'tests/e2e/save-transfer.mobile.spec.ts',
    webkit: 'tests/e2e/save-transfer.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/save-transfer.spec.ts',
    shared: 'tests/e2e/save-transfer-cases.ts',
    define: 'defineSaveTransferCases',
  },
  {
    name: 'achievements wall',
    chromium: 'tests/e2e/achievements.mobile.spec.ts',
    webkit: 'tests/e2e/achievements.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/achievements.spec.ts',
    // The Pixel 7 entry is a pure wiring point like the desktop and WebKit
    // ones, so it must not grow a copied case or a relaxed assertion either.
    chromiumWiring: true,
    shared: 'tests/e2e/achievements-cases.ts',
    define: 'defineAchievementCases',
  },
  {
    name: 'ghost wall',
    chromium: 'tests/e2e/ghosts.mobile.spec.ts',
    webkit: 'tests/e2e/ghosts.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/ghosts.spec.ts',
    // The Pixel 7 entry is a pure wiring point like the desktop and WebKit
    // ones; every ghost wall assertion lives in the shared module.
    chromiumWiring: true,
    shared: 'tests/e2e/ghosts-cases.ts',
    define: 'defineGhostsCases',
  },
  {
    name: 'lobby ghost entry',
    chromium: 'tests/e2e/ghosts.mobile.spec.ts',
    webkit: 'tests/e2e/ghosts.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/ghosts.spec.ts',
    // Same shared module as the ghost wall entry above; one registry row per
    // define keeps the existing single-define schema and guards both functions.
    chromiumWiring: true,
    shared: 'tests/e2e/ghosts-cases.ts',
    define: 'defineHubGhostEntryCases',
  },
  {
    name: 'gamepad cases',
    chromium: 'tests/e2e/gamepad.mobile.spec.ts',
    webkit: 'tests/e2e/gamepad.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/gamepad.spec.ts',
    desktopDefine: 'defineGamepadDesktopCases',
    // Every gamepad assertion lives in the shared module; the three entries
    // are pure wiring points on desktop Chromium, Pixel 7 and mobile-webkit.
    chromiumWiring: true,
    shared: 'tests/e2e/gamepad-cases.ts',
    define: 'defineGamepadMobileCases',
  },
  {
    name: 'snake phone cases',
    chromium: 'tests/e2e/snake.mobile.spec.ts',
    webkit: 'tests/e2e/snake.mobile.webkit.spec.ts',
    shared: 'tests/e2e/snake-mobile-cases.ts',
    define: 'defineSnakeMobileCases',
  },
  {
    name: 'snake canvas pixels',
    chromium: 'tests/e2e/snake-pixels.mobile.spec.ts',
    webkit: 'tests/e2e/snake-pixels.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/snake-pixels.spec.ts',
    chromiumWiring: true,
    shared: 'tests/e2e/snake-pixels.ts',
    define: 'defineSnakePixelCases',
  },
  {
    name: 'tetris phone cases',
    chromium: 'tests/e2e/tetris.mobile.spec.ts',
    webkit: 'tests/e2e/tetris.mobile.webkit.spec.ts',
    shared: 'tests/e2e/tetris-mobile-cases.ts',
    define: 'defineTetrisMobileCases',
  },
  {
    name: 'snake settlement achievement cases',
    chromium: 'tests/e2e/snake.mobile.spec.ts',
    webkit: 'tests/e2e/snake.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/snake.spec.ts',
    // The desktop entry keeps its own gameplay matrix and only adds the shared
    // settlement wiring, so it is guarded for import/call but not pure wiring.
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/settlement-achievement-cases.ts',
    define: 'defineSnakeSettlementAchievementCases',
  },
  {
    name: 'tetris settlement achievement cases',
    chromium: 'tests/e2e/tetris.mobile.spec.ts',
    webkit: 'tests/e2e/tetris.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/tetris.spec.ts',
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/settlement-achievement-cases.ts',
    define: 'defineTetrisSettlementAchievementCases',
  },
  {
    name: '2048 settlement achievement cases',
    chromium: 'tests/e2e/2048.mobile.spec.ts',
    webkit: 'tests/e2e/2048.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/2048.spec.ts',
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/settlement-achievement-cases.ts',
    define: 'define2048SettlementAchievementCases',
  },
  {
    name: 'breakout settlement achievement cases',
    chromium: 'tests/e2e/breakout.mobile.spec.ts',
    webkit: 'tests/e2e/breakout.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/breakout.spec.ts',
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/settlement-achievement-cases.ts',
    define: 'defineBreakoutSettlementAchievementCases',
  },
  {
    name: 'minesweeper settlement achievement cases',
    chromium: 'tests/e2e/minesweeper.mobile.spec.ts',
    webkit: 'tests/e2e/minesweeper.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/minesweeper.spec.ts',
    // The desktop entry keeps its gameplay matrix and the Chromium phone
    // entry keeps its 8-viewport matrix; both only add the shared settlement
    // wiring, while the WebKit entry is a pure wiring point.
    desktopKeepsOwnTests: true,
    shared: 'tests/e2e/settlement-achievement-cases.ts',
    define: 'defineMinesweeperSettlementAchievementCases',
  },
  {
    name: 'zhen-sha settlement achievement cases',
    chromium: 'tests/e2e/zhen-sha.mobile.spec.ts',
    webkit: 'tests/e2e/zhen-sha.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/zhen-sha.spec.ts',
    // The Chromium phone entry is new and pure wiring; the desktop and
    // WebKit entries keep their own gameplay / save / first-screen cases.
    desktopKeepsOwnTests: true,
    webkitKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/settlement-achievement-cases.ts',
    define: 'defineZhenShaSettlementAchievementCases',
  },
  {
    name: 'minesweeper resume cases',
    chromium: 'tests/e2e/minesweeper.mobile.spec.ts',
    webkit: 'tests/e2e/minesweeper.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/minesweeper.spec.ts',
    // The desktop entry keeps its gameplay matrix and the Chromium phone
    // entry keeps its first-screen matrix; the WebKit entry is pure wiring.
    desktopKeepsOwnTests: true,
    shared: 'tests/e2e/minesweeper-resume-cases.ts',
    define: 'defineMinesweeperResumeCases',
  },
  {
    name: 'minesweeper keyboard cases',
    chromium: 'tests/e2e/minesweeper.mobile.spec.ts',
    webkit: 'tests/e2e/minesweeper.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/minesweeper.spec.ts',
    // The desktop entry keeps its gameplay matrix and the Chromium phone
    // entry keeps its first-screen matrix; the WebKit entry is pure wiring.
    desktopKeepsOwnTests: true,
    shared: 'tests/e2e/minesweeper-keyboard-cases.ts',
    define: 'defineMinesweeperKeyboardCases',
  },
  {
    name: 'zhen-sha resume cases',
    chromium: 'tests/e2e/zhen-sha.mobile.spec.ts',
    webkit: 'tests/e2e/zhen-sha.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/zhen-sha.spec.ts',
    // The Chromium phone entry is pure wiring; the desktop and WebKit
    // entries keep their own gameplay / save / first-screen cases.
    desktopKeepsOwnTests: true,
    webkitKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/zhen-sha-resume-cases.ts',
    define: 'defineZhenShaResumeCases',
  },
  {
    name: 'zhen-sha keyboard cases',
    chromium: 'tests/e2e/zhen-sha.mobile.spec.ts',
    webkit: 'tests/e2e/zhen-sha.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/zhen-sha.spec.ts',
    // The Chromium phone entry is pure wiring; the desktop and WebKit
    // entries keep their own gameplay / save / first-screen cases.
    desktopKeepsOwnTests: true,
    webkitKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/zhen-sha-keyboard-cases.ts',
    define: 'defineZhenShaKeyboardCases',
  },
  {
    name: 'snake resume cases',
    chromium: 'tests/e2e/snake.mobile.spec.ts',
    webkit: 'tests/e2e/snake.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/snake.spec.ts',
    // The desktop entry keeps its own gameplay matrix; the Pixel 7 entry is a
    // pure wiring point like the WebKit entry.
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/snake-resume-cases.ts',
    define: 'defineSnakeResumeCases',
  },
  {
    name: 'tetris resume cases',
    chromium: 'tests/e2e/tetris.mobile.spec.ts',
    webkit: 'tests/e2e/tetris.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/tetris.spec.ts',
    // The desktop entry keeps its own gameplay matrix; the Pixel 7 entry is a
    // pure wiring point like the WebKit entry.
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/tetris-resume-cases.ts',
    define: 'defineTetrisResumeCases',
  },
  {
    name: '2048 resume cases',
    chromium: 'tests/e2e/2048.mobile.spec.ts',
    webkit: 'tests/e2e/2048.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/2048.spec.ts',
    // The desktop entry keeps its own gameplay matrix; the Pixel 7 entry is a
    // pure wiring point like the WebKit entry.
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/2048-resume-cases.ts',
    define: 'define2048ResumeCases',
  },
  {
    name: 'breakout resume cases',
    chromium: 'tests/e2e/breakout.mobile.spec.ts',
    webkit: 'tests/e2e/breakout.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/breakout.spec.ts',
    // The desktop entry keeps its own gameplay matrix; the Pixel 7 entry is a
    // pure wiring point like the WebKit entry.
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/breakout-resume-cases.ts',
    define: 'defineBreakoutResumeCases',
  },
  {
    name: 'snake duel cases',
    chromium: 'tests/e2e/snake.mobile.spec.ts',
    webkit: 'tests/e2e/snake.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/snake.spec.ts',
    // The desktop entry keeps its own gameplay matrix; the Pixel 7 entry is a
    // pure wiring point like the WebKit entry. The shared module exports the
    // desktop and phone halves separately because the duel entry is desktop
    // keyboard only and must stay hidden on phones.
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/snake-duel-cases.ts',
    define: 'defineSnakeDuelMobileCases',
    desktopDefine: 'defineSnakeDuelDesktopCases',
  },
  {
    name: 'tetris duel cases',
    chromium: 'tests/e2e/tetris.mobile.spec.ts',
    webkit: 'tests/e2e/tetris.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/tetris.spec.ts',
    // The desktop entry keeps its own gameplay matrix; the Pixel 7 entry is a
    // pure wiring point like the WebKit entry. The shared module exports the
    // desktop and phone halves separately because the duel entry is desktop
    // keyboard only and must stay hidden on phones.
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/tetris-duel-cases.ts',
    define: 'defineTetrisDuelMobileCases',
    desktopDefine: 'defineTetrisDuelDesktopCases',
  },
  {
    name: 'snake classic keyboard cases',
    chromium: 'tests/e2e/snake.mobile.spec.ts',
    webkit: 'tests/e2e/snake.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/snake.spec.ts',
    // The desktop entry keeps its own gameplay matrix; the Pixel 7 entry is a
    // pure wiring point like the WebKit entry.
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/classic-keyboard-cases.ts',
    define: 'defineClassicKeyboardCases',
    call: "defineClassicKeyboardCases('snake')",
  },
  {
    name: 'tetris classic keyboard cases',
    chromium: 'tests/e2e/tetris.mobile.spec.ts',
    webkit: 'tests/e2e/tetris.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/tetris.spec.ts',
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/classic-keyboard-cases.ts',
    define: 'defineClassicKeyboardCases',
    call: "defineClassicKeyboardCases('tetris')",
  },
  {
    name: '2048 classic keyboard cases',
    chromium: 'tests/e2e/2048.mobile.spec.ts',
    webkit: 'tests/e2e/2048.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/2048.spec.ts',
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/classic-keyboard-cases.ts',
    define: 'defineClassicKeyboardCases',
    call: "defineClassicKeyboardCases('2048')",
  },
  {
    name: 'breakout classic keyboard cases',
    chromium: 'tests/e2e/breakout.mobile.spec.ts',
    webkit: 'tests/e2e/breakout.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/breakout.spec.ts',
    desktopKeepsOwnTests: true,
    chromiumWiring: true,
    shared: 'tests/e2e/classic-keyboard-cases.ts',
    define: 'defineClassicKeyboardCases',
    call: "defineClassicKeyboardCases('breakout')",
  },
  {
    name: 'large / xlarge text scale matrix',
    chromium: 'tests/e2e/text-scale.mobile.spec.ts',
    webkit: 'tests/e2e/text-scale.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/text-scale.spec.ts',
    chromiumWiring: true,
    shared: 'tests/e2e/text-scale-cases.ts',
    define: 'defineTextScaleCases',
  },
  {
    name: 'game large / xlarge text scale matrix',
    chromium: 'tests/e2e/game-text-scale.mobile.spec.ts',
    webkit: 'tests/e2e/game-text-scale.mobile.webkit.spec.ts',
    desktop: 'tests/e2e/game-text-scale.spec.ts',
    chromiumWiring: true,
    shared: 'tests/e2e/game-text-scale-cases.ts',
    define: 'defineGameTextScaleCases',
  },
] as const;

/** The shared keyboard-only classic game module and all twelve wiring entries. */
const CLASSIC_KEYBOARD_MODULE = 'tests/e2e/classic-keyboard-cases.ts';
const CLASSIC_KEYBOARD_ENTRIES = [
  'tests/e2e/snake.spec.ts',
  'tests/e2e/tetris.spec.ts',
  'tests/e2e/2048.spec.ts',
  'tests/e2e/breakout.spec.ts',
  'tests/e2e/snake.mobile.spec.ts',
  'tests/e2e/tetris.mobile.spec.ts',
  'tests/e2e/2048.mobile.spec.ts',
  'tests/e2e/breakout.mobile.spec.ts',
  'tests/e2e/snake.mobile.webkit.spec.ts',
  'tests/e2e/tetris.mobile.webkit.spec.ts',
  'tests/e2e/2048.mobile.webkit.spec.ts',
  'tests/e2e/breakout.mobile.webkit.spec.ts',
] as const;

/** The basename of a repository-relative path. */
function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
const INSTALL_COMMAND = 'npx playwright install chromium webkit';
const CHROMIUM_NARROW_VIEWPORTS = [
  '320×640',
  '340×700',
  '349×700',
  '360×640',
  '360×740',
  '375×667',
  '400×700',
  '412×839',
];
const WEBKIT_NARROW_VIEWPORTS = ['320×640', '360×640', '375×667', '412×839'];

interface PackageJson {
  scripts?: Record<string, string>;
}

interface PlaywrightProjectConfig {
  name?: string;
  testMatch?: RegExp | RegExp[];
  testIgnore?: RegExp | RegExp[];
  use?: {
    defaultBrowserType?: string;
    viewport?: { width: number; height: number };
  };
}

interface WorkflowStep {
  run?: string;
}

interface Workflow {
  jobs?: Record<string, { steps?: WorkflowStep[] }>;
}

const packageJson = JSON.parse(read('package.json')) as PackageJson;
const config = playwrightConfig as unknown as { projects?: PlaywrightProjectConfig[] };
const projects = config.projects ?? [];
const workflow = parse(read('.github/workflows/ci.yml')) as Workflow;
const ciCommands = (workflow.jobs?.verify?.steps ?? [])
  .map((step) => (step.run ?? '').trim())
  .filter((command) => command.length > 0);

/** The Playwright project with the given name, failing the test when missing. */
function project(name: string): PlaywrightProjectConfig {
  const found = projects.find((candidate) => candidate.name === name);
  if (!found) {
    throw new Error(`playwright.config.ts is missing the ${name} project`);
  }
  return found;
}

/** Whether a project's testMatch / testIgnore pattern lists match a spec file. */
function matches(
  pattern: RegExp | RegExp[] | undefined,
  file: string,
): boolean {
  if (!pattern) {
    return false;
  }
  return (Array.isArray(pattern) ? pattern : [pattern]).some((candidate) =>
    candidate.test(file),
  );
}

/** Viewport labels such as `320×640` declared in an e2e viewport matrix. */
function viewportLabels(source: string): string[] {
  return Array.from(source.matchAll(/label:\s*'(\d{3,4})x(\d{3,4})'/g), (match) => {
    const width = match[1];
    const height = match[2];
    if (!width || !height) {
      throw new Error(`unparsable viewport label: ${match[0]}`);
    }
    return `${width}×${height}`;
  });
}

/** The `N passed` / `全仓 N 个用例` count documented next to an npm script, if any. */
function documentedCount(source: string, command: string): number {
  const pattern = new RegExp(`${command}[^\\n]*?(?:# )?(\\d+) (?:passed|个用例)`);
  const match = pattern.exec(source);
  if (!match?.[1]) {
    throw new Error(`missing a documented "N passed" count for ${command}`);
  }
  return Number(match[1]);
}

/** The desktop / mobile / WebKit split documented in a verification line. */
function documentedBreakdown(source: string): [number, number, number] | null {
  const match = /桌面 (\d+) \+ 手机 (\d+) \+ WebKit (\d+)/.exec(source);
  if (!match?.[1] || !match[2] || !match[3]) {
    return null;
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

interface ContractClause {
  number: number;
  text: string;
}

const CONTRACT_INTRO = '以下 7 条是';

/**
 * The numbered contract clauses, sliced out of the surrounding document.
 *
 * Clause assertions must read this slice (one numbered line each) instead of
 * the whole document: `docs/framework.md` and `README.md` repeat the same
 * tokens in their known-limitations prose, so a document-wide `toContain`
 * would stay green even after a contract clause was deleted or corrupted.
 * The clause block must be a contiguous run of numbered lines at the top
 * level of the section, terminated by a blank line.
 */
function contractClauses(source: string, name: string): ContractClause[] {
  const introOccurrences = source.split(CONTRACT_INTRO).length - 1;
  if (introOccurrences !== 1) {
    throw new Error(
      `${name} should have exactly one narrow-screen contract intro, found ${introOccurrences}`,
    );
  }
  const start = source.indexOf(CONTRACT_INTRO);
  const clauses: ContractClause[] = [];
  for (const line of source.slice(start).split('\n')) {
    const match = /^(\d+)\.\s+(.+)$/.exec(line.trim());
    if (!match) {
      if (clauses.length > 0 && line.trim() === '') {
        break;
      }
      continue;
    }
    const number = Number(match[1]);
    const text = match[2] ?? '';
    clauses.push({ number, text });
  }
  return clauses;
}

/** The body of the `for (const viewport of <matrix>)` loop in an e2e spec. */
function matrixLoopBody(source: string, matrix: string, name: string): string {
  const start = source.indexOf(`for (const viewport of ${matrix})`);
  if (start < 0) {
    throw new Error(`${name} is missing its ${matrix} viewport loop`);
  }
  const end = source.indexOf('\n  }\n', start);
  if (end < 0) {
    throw new Error(`${name} has an unterminated ${matrix} viewport loop`);
  }
  return source.slice(start, end);
}

/** Drop comments so a commented-out assertion cannot satisfy a static guard. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

/** The body of one named function declaration, found by matching braces. */
function functionBody(source: string, name: string): string {
  const asyncStart = source.indexOf(`async function ${name}(`);
  const syncStart = source.indexOf(`function ${name}(`);
  const start = asyncStart >= 0 ? asyncStart : syncStart;
  if (start < 0) {
    throw new Error(`missing function: ${name}`);
  }
  // Skip the parameter list first: a default value such as `options = {}` holds
  // a brace that must not be mistaken for the function body.
  const paramsOpen = source.indexOf('(', start);
  let depth = 0;
  let paramsClose = -1;
  for (let index = paramsOpen; index < source.length; index += 1) {
    if (source[index] === '(') depth += 1;
    if (source[index] === ')') {
      depth -= 1;
      if (depth === 0) {
        paramsClose = index;
        break;
      }
    }
  }
  if (paramsClose < 0) {
    throw new Error(`unterminated parameters: ${name}`);
  }
  // Skip a return type such as `Promise<{ board: Board }>` before the body.
  let angleDepth = 0;
  let open = -1;
  for (let index = paramsClose + 1; index < source.length; index += 1) {
    const char = source[index];
    if (char === '<') angleDepth += 1;
    if (char === '>' && angleDepth > 0) angleDepth -= 1;
    if (char === '{' && angleDepth === 0) {
      open = index;
      break;
    }
  }
  if (open < 0) {
    throw new Error(`missing body: ${name}`);
  }
  depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open, index + 1);
    }
  }
  throw new Error(`unterminated function: ${name}`);
}

/** The source of one `test('<title>', ...)` case in a spec file. */
function testCase(source: string, title: string): string {
  const marker = `test('${title}'`;
  const start = source.indexOf(marker);
  if (start < 0) {
    throw new Error(`missing test case: ${title}`);
  }
  const rest = source.slice(start + marker.length);
  const next = rest.search(/\n\s*test\('/);
  return next < 0 ? source.slice(start) : source.slice(start, start + marker.length + next);
}

/** Assert that every token appears, in order, in the given source slice. */
function expectInOrder(
  source: string,
  tokens: readonly string[],
  context: string,
): void {
  let cursor = -1;
  for (const token of tokens) {
    const index = source.indexOf(token, cursor + 1);
    expect(
      index,
      `${context} should keep ${token} after the previous step`,
    ).toBeGreaterThan(cursor);
    cursor = index;
  }
}

describe('browser coverage documentation', () => {
  it('runs the WebKit specs on the mobile-webkit project with the iPhone SE device', () => {
    const webkit = project('mobile-webkit');
    expect(webkit.use?.defaultBrowserType).toBe('webkit');
    expect(webkit.use?.viewport).toEqual({ width: 375, height: 667 });
    expect(matches(webkit.testMatch, 'minesweeper.webkit.spec.ts')).toBe(true);
    expect(matches(webkit.testMatch, 'minesweeper.narrow.webkit.spec.ts')).toBe(true);
    expect(matches(webkit.testMatch, 'minesweeper.mobile.spec.ts')).toBe(false);

    const webkitSpecs = readdirSync(join(ROOT, 'tests', 'e2e'))
      .filter((file) => file.endsWith('.webkit.spec.ts'))
      .sort();
    expect(webkitSpecs).toEqual([
      '2048-ready-determinism.webkit.spec.ts',
      '2048.mobile.webkit.spec.ts',
      'about.mobile.webkit.spec.ts',
      'achievements.mobile.webkit.spec.ts',
      'breakout.mobile.webkit.spec.ts',
      'challenge.mobile.webkit.spec.ts',
      'clear-local-data.mobile.webkit.spec.ts',
      'daily.mobile.webkit.spec.ts',
      'framework.mobile.webkit.spec.ts',
      'game-text-scale.mobile.webkit.spec.ts',
      'gamepad.mobile.webkit.spec.ts',
      'ghosts.mobile.webkit.spec.ts',
      'hub-today.mobile.webkit.spec.ts',
      'minesweeper.difficulty.mobile.webkit.spec.ts',
      'minesweeper.mobile.webkit.spec.ts',
      'minesweeper.narrow.webkit.spec.ts',
      'minesweeper.webkit.spec.ts',
      'pwa-offline.mobile.webkit.spec.ts',
      'pwa-update.mobile.webkit.spec.ts',
      'records-record.mobile.webkit.spec.ts',
      'records.mobile.webkit.spec.ts',
      'report-card.mobile.webkit.spec.ts',
      'save-transfer.mobile.webkit.spec.ts',
      'settings.mobile.webkit.spec.ts',
      'snake-pixels.mobile.webkit.spec.ts',
      'snake.mobile.webkit.spec.ts',
      'tetris.mobile.webkit.spec.ts',
      'text-scale.mobile.webkit.spec.ts',
      'zhen-sha.mobile.webkit.spec.ts',
    ]);

    // Every WebKit entry runs on mobile-webkit, while the Chromium mobile /
    // desktop projects keep ignoring it so a case is never double-counted.
    for (const entry of SHARED_MOBILE_ENTRIES) {
      const spec = baseName(entry.webkit);
      expect(matches(webkit.testMatch, spec), `${spec} should run on mobile-webkit`).toBe(
        true,
      );
      expect(
        matches(project('mobile').testMatch, spec),
        `${spec} should not run on the Chromium mobile project`,
      ).toBe(false);
      expect(
        matches(project('chromium').testIgnore, spec),
        `${spec} should be ignored by the Chromium desktop project`,
      ).toBe(true);
      expect(
        matches(project('mobile').testIgnore, spec),
        `${spec} should be ignored by the Chromium mobile project`,
      ).toBe(true);
    }

    // The Chromium projects must keep ignoring the WebKit-only specs, so the
    // documented matrix is not silently double-counted or skipped.
    expect(
      matches(project('chromium').testIgnore, 'minesweeper.narrow.webkit.spec.ts'),
    ).toBe(true);
    expect(
      matches(project('mobile').testIgnore, 'minesweeper.narrow.webkit.spec.ts'),
    ).toBe(true);
  });

  it('documents the achievements entry spec as desktop-only coverage', () => {
    const spec = 'tests/e2e/achievements-entry.spec.ts';
    const file = baseName(spec);

    expect(
      matches(project('chromium').testIgnore, file),
      `${spec} should run on the Chromium desktop project`,
    ).toBe(false);
    for (const projectName of ['mobile', 'mobile-webkit'] as const) {
      expect(
        matches(project(projectName).testMatch, file),
        `${spec} should not run on the ${projectName} project`,
      ).toBe(false);
    }

    for (const [name, doc] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      expect(doc, `${name} should document ${spec}`).toContain(spec);
    }
    // The placeholder card left the lobby in #1173, so the coverage prose must
    // not tie a removed placeholder card or placeholder game to the per-card
    // achievements row. The §9 sentence in docs/framework.md has its own guard
    // in achievements-docs.test.ts.
    expect(
      README,
      'README.md should not claim a removed placeholder card hides the achievements row',
    ).not.toMatch(/占位(?:卡|游戏)[^。\n]{0,20}(?:不出现该行|不显示成就行)/u);
    expect(
      README,
      'README.md should keep the `blank`-only achievements-row wording',
    ).toContain('`blank` 不出现该行');
  });

  it('describes the lobby as the game cards plus the #/about entry', () => {
    const hubLines = README.split('\n').filter((line) => /^ {4}hub\.ts\s/u.test(line));
    expect(
      hubLines,
      'README should document src/app/hub.ts on exactly one tree line',
    ).toHaveLength(1);
    const hubLine = hubLines[0] ?? '';
    expect(
      hubLine,
      'README should describe the lobby by its game cards',
    ).toContain('游戏卡片');
    expect(
      hubLine,
      'README should point the lobby description at the #/about entry',
    ).toContain('#/about');
    // #1173 moved the framework explanation and the quick start onto the about
    // page, so the lobby line must not claim them any more.
    for (const moved of ['能力说明', '快速开始']) {
      expect(
        hubLine,
        `README hub.ts line should not claim the lobby has ${moved}`,
      ).not.toContain(moved);
    }

    // The placeholder card moved to the about page in #1173, so the shared
    // offline case keeps only the blank-canvas sample and six playable cards.
    const pwaOffline = read('tests/e2e/pwa-offline-cases.ts');
    expect(
      pwaOffline,
      'tests/e2e/pwa-offline-cases.ts should keep the blank-canvas sample wording',
    ).toContain('blank-canvas sample');
    expect(
      pwaOffline,
      'tests/e2e/pwa-offline-cases.ts should keep the six playable-card wording',
    ).toContain('six playable cards');
    expect(
      pwaOffline,
      'tests/e2e/pwa-offline-cases.ts should not claim the hub renders a placeholder article',
    ).not.toMatch(/placeholder|占位/u);
  });

  it('reuses one shared case module across the Chromium, WebKit and desktop entries', () => {
    for (const entry of SHARED_MOBILE_ENTRIES) {
      const shared = read(entry.shared);
      expect(shared, `${entry.shared} should export ${entry.define}`).toContain(
        `export function ${entry.define}(`,
      );
      if ('desktopDefine' in entry) {
        expect(
          shared,
          `${entry.shared} should export ${entry.desktopDefine}`,
        ).toContain(`export function ${entry.desktopDefine}(`);
      }
      // Entries that must stay pure wiring points: the WebKit one unless it
      // keeps its own tests (`webkitKeepsOwnTests`), the desktop one when
      // named unless it keeps its own tests (`desktopKeepsOwnTests`), and the
      // Chromium one for entries that opt in with `chromiumWiring`. Other
      // Chromium entries stay the home of their engine-specific layout
      // matrices, so they are not included by default.
      const wiringEntries = [
        ...('chromiumWiring' in entry ? [entry.chromium] : []),
        ...('webkitKeepsOwnTests' in entry ? [] : [entry.webkit]),
        ...('desktop' in entry && !('desktopKeepsOwnTests' in entry)
          ? [entry.desktop]
          : []),
      ];
      const allEntries = [
        ...new Set([
          entry.chromium,
          entry.webkit,
          ...('desktop' in entry ? [entry.desktop] : []),
          ...wiringEntries,
        ]),
      ];
      for (const specPath of allEntries) {
        const entrySource = read(specPath);
        expect(entrySource, `${specPath} should import the shared module`).toContain(
          `from './${baseName(entry.shared).replace(/\.ts$/, '')}'`,
        );
        const expectedCall =
          'desktopDefine' in entry && specPath === entry.desktop
            ? `${entry.desktopDefine}()`
            : 'call' in entry
              ? entry.call
              : `${entry.define}()`;
        expect(entrySource, `${specPath} should call ${expectedCall}`).toContain(
          `${expectedCall};`,
        );
      }
      for (const specPath of wiringEntries) {
        // `test(` alone would miss `test.skip(` / `test.fixme(` / `test.only(`;
        // wiring entries must both avoid copied cases and run every shared one.
        expect(
          read(specPath),
          `${specPath} should not duplicate or skip shared test cases`,
        ).not.toMatch(/\btest\s*[.(]/u);
      }
    }
    // The shared keyboard and gamepad closed loops run every case on all three
    // projects; no new test-level or describe-level skip, only or fixme may
    // hide part of that coverage.
    for (const sharedClosedLoops of [
      'tests/e2e/minesweeper-keyboard-cases.ts',
      'tests/e2e/zhen-sha-keyboard-cases.ts',
      'tests/e2e/classic-keyboard-cases.ts',
      'tests/e2e/gamepad-cases.ts',
    ]) {
      expect(
        read(sharedClosedLoops),
        `${sharedClosedLoops} must not add skips`,
      ).not.toMatch(/\btest(?:\.describe)?\.(?:skip|only|fixme)\s*\(/u);
    }
    // The settings closed loop keeps every case in the shared module and the
    // save-transfer case keeps proving the four settings keys, including the
    // 正文大小 tier, travel through the real settings page and the
    // byte-preserving save round trip.
    const settingsShared = read('tests/e2e/settings-cases.ts');
    expect(
      settingsShared,
      'tests/e2e/settings-cases.ts must not add skips',
    ).not.toMatch(/\btest(?:\.describe)?\.(?:skip|only|fixme)\s*\(/u);
    for (const token of [
      'enter-settings',
      'settings-home',
      'settings-sound',
      'settings-volume',
      'settings-motion-system',
      'settings-motion-reduce',
      'settings-text-scale',
      'settings-text-normal',
      'settings-text-large',
      'settings-text-xlarge',
      'sound-toggle',
      'data-motion',
      'data-text-scale',
      'AudioContext',
      'settings.volume',
      'settings.motion',
      'settings.sound',
      'settings.textScale',
    ]) {
      expect(
        settingsShared,
        `tests/e2e/settings-cases.ts should cover ${token}`,
      ).toContain(token);
    }
    const saveTransferShared = read('tests/e2e/save-transfer-cases.ts');
    for (const token of [
      'SETTINGS_STORAGE_KEYS',
      'settings readback',
      'changeTransferSettings',
      'textScale',
      'settings-text-xlarge',
      'data-text-scale',
    ]) {
      expect(
        saveTransferShared,
        `tests/e2e/save-transfer-cases.ts should cover ${token}`,
      ).toContain(token);
    }

    // Every classic game keyboard loop is wired through the one shared module
    // on the desktop, Pixel 7 and WebKit entries, with no project-local copy.
    const classicKeyboardShared = read(CLASSIC_KEYBOARD_MODULE);
    expect(
      classicKeyboardShared,
      `${CLASSIC_KEYBOARD_MODULE} should export defineClassicKeyboardCases(gameId)`,
    ).toContain('export function defineClassicKeyboardCases(gameId: ClassicGameId)');
    for (const specPath of CLASSIC_KEYBOARD_ENTRIES) {
      const source = read(specPath);
      expect(
        source,
        `${specPath} should import ${CLASSIC_KEYBOARD_MODULE}`,
      ).toContain("from './classic-keyboard-cases'");
    }
  });

  it('documents the same viewport matrices the Chromium and WebKit specs assert', () => {
    const chromiumViewports = viewportLabels(MOBILE_SPEC);
    const webkitViewports = viewportLabels(NARROW_WEBKIT_SPEC);
    expect(chromiumViewports).toEqual(CHROMIUM_NARROW_VIEWPORTS);
    expect(webkitViewports).toEqual(WEBKIT_NARROW_VIEWPORTS);

    for (const [name, doc] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      for (const projectName of ['chromium', 'mobile', 'mobile-webkit']) {
        expect(doc, `${name} should mention the ${projectName} project`).toContain(projectName);
      }
      expect(doc, `${name} should mention the WebKit device`).toContain(WEBKIT_DEVICE);
      // Matrix order, counts and per-viewport coverage are asserted inside
      // contract clause 4 below; matching the whole document would let
      // another copy of the same list hide an out-of-order or missing clause.
    }
  });

  it('documents every executable narrow-screen layout contract clause', () => {
    for (const [name, doc] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      const clauses = contractClauses(doc, name);
      expect(
        clauses.map((candidate) => candidate.number),
        `${name} should number exactly clauses 1-7`,
      ).toEqual([1, 2, 3, 4, 5, 6, 7]);
      const clause = (number: number): string => {
        const found = clauses.find((candidate) => candidate.number === number);
        if (!found) {
          throw new Error(`${name} is missing contract clause ${number}`);
        }
        return found.text;
      };

      // Clause 1: minimum viewport and its height boundary.
      expect(clause(1), `${name} clause 1 should document the 320×640 minimum`).toMatch(
        /最低支持视口\s*320×640/,
      );
      expect(
        clause(1),
        `${name} clause 1 should state that heights under 640px are not guaranteed`,
      ).toMatch(/高度\s*<640[^。\n]{0,20}不保证/);

      // Clause 2: cell-size promise and the 320–339px geometric fallback.
      expect(clause(2), `${name} clause 2 should document the ≥36×36px cell promise`).toContain(
        '≥36×36px',
      );
      expect(clause(2), `${name} clause 2 should scope the 36px promise to 9×9 boards`).toContain(
        '9×9',
      );
      expect(
        clause(2),
        `${name} clause 2 should scope the 36px promise to widths of at least 340px`,
      ).toContain('≥340px');
      expect(clause(2), `${name} clause 2 should document the ≥34×34px geometric fallback`).toContain(
        '≥34×34px',
      );
      expect(clause(2), `${name} clause 2 should scope the fallback to 320–339px`).toMatch(
        /320[–-]339px/,
      );

      // Clause 3: first-screen entries and no horizontal scrolling.
      for (const entry of [
        '返回大厅',
        '剩余雷数',
        '计时器',
        'touch-hint',
        'mobile-restart-button',
      ]) {
        expect(
          clause(3),
          `${name} clause 3 should require ${entry} on the first screen`,
        ).toContain(entry);
      }
      expect(
        clause(3),
        `${name} clause 3 should keep the first screen free of horizontal scrolling`,
      ).toContain('不横向滚动');
      expect(
        clause(3),
        `${name} clause 3 should require the entries as part of the first-screen rule`,
      ).toMatch(/必须包含[^。\n]*touch-hint[^。\n]*不横向滚动/);

      // Clause 4: the only authoritative matrix order for both engines.
      expect(
        clause(4),
        `${name} clause 4 should list the Chromium matrix in spec order`,
      ).toContain(CHROMIUM_NARROW_VIEWPORTS.join('、'));
      expect(
        clause(4),
        `${name} clause 4 should list the WebKit matrix in spec order`,
      ).toContain(WEBKIT_NARROW_VIEWPORTS.join('、'));
      expect(
        clause(4),
        `${name} clause 4 should state the Chromium matrix has ${CHROMIUM_NARROW_VIEWPORTS.length} viewports`,
      ).toContain(`Chromium ${CHROMIUM_NARROW_VIEWPORTS.length} 个视口`);
      expect(
        clause(4),
        `${name} clause 4 should state the WebKit matrix has ${WEBKIT_NARROW_VIEWPORTS.length} viewports`,
      ).toContain(`WebKit ${WEBKIT_NARROW_VIEWPORTS.length} 个视口`);
      expect(
        clause(4),
        `${name} clause 4 should state that all WebKit viewports assert the restart entry`,
      ).toMatch(/四个视口都断言[^。\n]{0,80}重开入口/);
      expect(
        clause(4),
        `${name} clause 4 should keep the existing 320×640 / 412×839 assertions`,
      ).toContain('320×640 与 412×839 的既有断言未放宽');

      // Clause 5: out-of-matrix boundary.
      expect(clause(5), `${name} clause 5 should document the matrix boundary examples`).toMatch(
        /未列入矩阵[^。\n]{0,80}375×640[^。\n]{0,20}400×667/,
      );
      expect(
        clause(5),
        `${name} clause 5 should not promise the restart entry outside the matrix`,
      ).toMatch(/(?:不承诺|不保证)[^。\n]{0,30}重开入口/);

      // Clause 6: large-board degradation.
      expect(
        clause(6),
        `${name} clause 6 should only guarantee 36px for 9×9 boards`,
      ).toMatch(/列数\s*>9[^。\n]{0,40}9×9[^。\n]{0,30}≥36px/);
      expect(
        clause(6),
        `${name} clause 6 should guarantee 36px only for 9×9 boards`,
      ).toContain('只有 9×9 享受');
      expect(clause(6), `${name} clause 6 should reference the large-board follow-up #86`).toContain(
        '#86',
      );
      expect(clause(6), `${name} clause 6 should say large boards scale down proportionally`).toContain(
        '按比例缩小',
      );
      expect(clause(6), `${name} clause 6 should keep the page free of horizontal scrolling`).toContain(
        '不横向滚动',
      );

      // Clause 7: rule for new viewport widths.
      expect(clause(7), `${name} clause 7 should document the new-width rule`).toMatch(
        /新增视口宽度[^。\n]{0,60}按同一规则/,
      );
      expect(clause(7), `${name} clause 7 should require an e2e for new widths`).toContain(
        '补对应 e2e',
      );
      expect(clause(7), `${name} clause 7 should avoid per-width tickets`).toContain(
        '不再逐条开单',
      );
      expect(
        clause(7),
        `${name} clause 7 should record out-of-rule widths as known limitations`,
      ).toMatch(/超出规则范围[^。\n]{0,30}已知限制/);
    }
  });

  it('attributes the phone viewport matrices to the projects that run them', () => {
    // The chromium project ignores the mobile spec, so only the mobile
    // (Pixel 7) project runs the 8-viewport matrix. The docs must state the
    // same ownership as playwright.config.ts.
    expect(
      matches(project('chromium').testIgnore, 'minesweeper.mobile.spec.ts'),
      'the chromium project should ignore minesweeper.mobile.spec.ts',
    ).toBe(true);
    expect(
      matches(project('mobile').testMatch, 'minesweeper.mobile.spec.ts'),
      'the mobile project should run minesweeper.mobile.spec.ts',
    ).toBe(true);
    expect(
      matches(project('mobile-webkit').testMatch, 'minesweeper.mobile.spec.ts'),
      'the mobile-webkit project should not run the Chromium mobile spec',
    ).toBe(false);

    for (const [name, doc] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      // No document-wide sentence may claim both projects run the phone
      // matrix; the attribution must stay on the mobile project alone.
      expect(
        doc,
        `${name} should not say the chromium and mobile projects both run the phone matrix`,
      ).not.toMatch(/`chromium`[^。\n]{0,40}(?:与|和) `mobile`[^。\n]{0,40}运行/);
      const attributionLines = doc
        .split('\n')
        .filter((line) => line.includes('tests/e2e/minesweeper.mobile.spec.ts'));
      expect(
        attributionLines.length,
        `${name} should attribute minesweeper.mobile.spec.ts to a project`,
      ).toBeGreaterThan(0);
      for (const line of attributionLines) {
        expect(
          line,
          `${name} should attribute the 8-viewport matrix to the mobile project`,
        ).toMatch(
          /`mobile`（Pixel 7）项目运行 `tests\/e2e\/minesweeper\.mobile\.spec\.ts`/,
        );
        expect(
          line,
          `${name} should name the 8-viewport phone matrix`,
        ).toContain('8 视口矩阵');
      }
    }
  });

  it('does not inject touch input through a Chromium-only CDP session', () => {
    const sources = readdirSync(join(ROOT, 'tests', 'e2e'))
      .filter((file) => file.endsWith('.ts'))
      .map((file) => ({
        path: `tests/e2e/${file}`,
        source: readFileSync(join(ROOT, 'tests', 'e2e', file), 'utf8'),
      }));
    for (const { path, source } of sources) {
      expect(
        source,
        `${path} should not open a CDP session for touch injection`,
      ).not.toContain('newCDPSession');
      expect(
        source,
        `${path} should not dispatch Chromium-only touch events`,
      ).not.toContain('Input.dispatchTouchEvent');
    }

    // The shared helper is the replacement for those injections; both phone
    // entries for the once Chromium-only specs must use it.
    const helper = read('tests/e2e/touch-input.ts');
    expect(helper).toContain('export async function startTouch(');
    expect(helper).toContain('export async function moveTouch(');
    expect(helper).toContain('export async function endTouch(');
    for (const entry of [
      'tests/e2e/2048-mobile-cases.ts',
      'tests/e2e/breakout-mobile-cases.ts',
    ]) {
      expect(read(entry), `${entry} should use the shared touch helper`).toContain(
        "from './touch-input'",
      );
    }
  });

  it('documents every WebKit mobile entry and the screenshot WebKit modes', () => {
    for (const [name, doc] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      for (const entry of SHARED_MOBILE_ENTRIES) {
        expect(
          doc,
          `${name} should document ${entry.webkit}`,
        ).toContain(entry.webkit);
      }
      expect(
        doc,
        `${name} should document the shared minesweeper keyboard cases`,
      ).toContain('tests/e2e/minesweeper-keyboard-cases.ts');
      expect(
        doc,
        `${name} should document the shared zhen-sha keyboard cases`,
      ).toContain('tests/e2e/zhen-sha-keyboard-cases.ts');
      expect(
        doc,
        `${name} should document the shared classic keyboard cases`,
      ).toContain(CLASSIC_KEYBOARD_MODULE);
      expect(
        doc,
        `${name} should document defineClassicKeyboardCases(gameId)`,
      ).toContain('defineClassicKeyboardCases(gameId)');
      for (const specPath of CLASSIC_KEYBOARD_ENTRIES) {
        expect(
          doc,
          `${name} should document the classic keyboard wiring entry ${specPath}`,
        ).toContain(specPath);
      }
      expect(
        doc,
        `${name} should say framework and minesweeper touch share WebKit cases`,
      ).toMatch(/WebKit[^。\n]{0,80}(?:framework|扫雷)[^。\n]{0,80}(?:触屏|手势)/);
      expect(
        doc,
        `${name} should say 2048 and breakout now run on both engines`,
      ).toMatch(/2048 与 breakout 的手机端 spec 也已在两引擎运行/);
      expect(
        doc,
        `${name} should document the screenshot WebKit commands`,
      ).toContain('screenshots:minesweeper:webkit');
      // All phone game specs and the stable screenshot scenarios now run on
      // both engines; no part of the coverage should stay Chromium-only.
      expect(
        doc,
        `${name} should not call the WebKit-covered cases Chromium-only`,
      ).not.toMatch(
        /(?:2048|breakout|framework|扫雷触屏|扫雷难度|minesweeper\.mobile|minesweeper\.difficulty\.mobile|snake\.mobile|tetris\.mobile)[^。\n]{0,40}(?:仍|只)(?:在|仅) Chromium/,
      );
    }
  });

  it('asserts the restart entry for every narrow viewport matrix', () => {
    for (const [name, spec, matrix, count] of [
      ['Chromium mobile', MOBILE_SPEC, 'FIRST_SCREEN_VIEWPORTS', 8],
      ['WebKit narrow', NARROW_WEBKIT_SPEC, 'WEBKIT_NARROW_VIEWPORTS', 4],
    ] as const) {
      expect(viewportLabels(spec), `${name} matrix size`).toHaveLength(count);
      // Each matrix loop must keep the restart entry assertion enabled. A
      // regression to `restartEntry: false`, or a loop that opts out of the
      // assertion, must fail this guard instead of only the docs promising it.
      const loop = matrixLoopBody(spec, matrix, name);
      expect(loop, `${name} should call the first-screen contract`).toContain(
        'expectFirstScreenContract',
      );
      expect(loop, `${name} should assert the restart entry`).toMatch(
        /restartEntry:\s*true/,
      );
      expect(loop, `${name} should not opt out of the restart entry`).not.toMatch(
        /restartEntry:\s*false/,
      );
    }
  });

  it('documents the browser install and e2e commands, and CI no longer installs browsers', () => {
    const scripts = packageJson.scripts ?? {};
    expect(scripts['test:e2e']).toContain('playwright test');
    expect(scripts['test:e2e:webkit']).toContain('playwright test');
    expect(scripts['test:e2e:webkit']).toContain('--project=mobile-webkit');

    for (const [name, doc] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      expect(doc, `${name} should document ${INSTALL_COMMAND}`).toContain(INSTALL_COMMAND);
      expect(doc, `${name} should document npm run test:e2e`).toContain('npm run test:e2e');
      expect(doc, `${name} should document npm run test:e2e:webkit`).toContain(
        'npm run test:e2e:webkit',
      );
    }

    // Issue #213 moved the PR job into the pinned Playwright image, so CI must
    // not install browsers (or the apt dependencies) at runtime any more.
    expect(ciCommands.some((command) => command.includes('playwright install'))).toBe(false);
    expect(ciCommands).not.toContain('node scripts/install-playwright-ci.mjs');
    expect(ciCommands).toContain('npm run test:e2e');
  });

  it('records the real iOS limitations and the requirement for manual acceptance', () => {
    // These are the measured WebKit / iOS differences the docs promise to
    // disclose, plus the still-open follow-up that tracks the remaining work.
    const requiredTerms = [
      'safe-area',
      'dvh',
      '字体度量',
      'any-pointer',
      '人工验收',
      'screenshots:minesweeper:webkit',
    ];
    for (const [name, doc] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      for (const term of requiredTerms) {
        expect(doc, `${name} should document ${term}`).toContain(term);
      }
      expect(doc, `${name} should state that real iOS still needs manual acceptance`).toMatch(
        /(?:真实 iOS|iOS Safari|真机)[^。\n]{0,40}人工验收|人工验收[^。\n]{0,40}(?:真实 iOS|iOS Safari|真机)/,
      );
      expect(
        doc,
        `${name} should state that screenshots have WebKit modes`,
      ).toContain('screenshots:minesweeper:webkit');
    }
  });

  it('does not restore the stale Chromium-only narrow-contract wording', () => {
    const staleNarrowContract = /窄屏(?:首屏)?契约[^。\n]{0,40}(?:只|仅)(?:在|用) Chromium/;
    const staleResolved = /#(?:60|100)[^。\n]{0,20}已(?:解决|完成|关闭)/;
    const staleWebkitMatrix =
      /WebKit[^。\n]{0,20}(?:只|仅)[^。\n]{0,20}(?:320×640|412×839)[^。\n]{0,20}(?:断言|覆盖)/;
    const staleWebkitTracking = /(?:360×640|375×667)[^。\n]{0,40}重开入口[^。\n]{0,20}#60/;
    const stale60Tracking =
      /#60[^。\n]{0,30}(?:继续|仍|还)[^。\n]{0,10}跟踪|(?:继续|仍|还)[^。\n]{0,20}跟踪[^。\n]{0,20}#60/;
    const stalePr84 = /(?:PR\s*)?#84[^。\n]{0,30}(?:未合并|未合入|待合并|仍打开)/;
    for (const [name, doc] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      expect(doc, `${name} should not claim a Chromium-only narrow contract`).not.toMatch(
        staleNarrowContract,
      );
      expect(doc, `${name} should not claim the follow-ups are resolved`).not.toMatch(
        staleResolved,
      );
      expect(doc, `${name} should not limit the WebKit assertion to two viewports`).not.toMatch(
        staleWebkitMatrix,
      );
      expect(doc, `${name} should not say the short-screen fix is still tracked by #60`).not.toMatch(
        staleWebkitTracking,
      );
      expect(doc, `${name} should not say #60 is still tracking the contract`).not.toMatch(
        stale60Tracking,
      );
      expect(doc, `${name} should not say PR #84 is still unmerged`).not.toMatch(
        stalePr84,
      );
    }
  });

  it('keeps the verification counts and e2e breakdown in sync across the docs', () => {
    const counts = {
      readmeUnit: documentedCount(README, 'npm run test:unit'),
      readmeE2e: documentedCount(README, 'npm run test:e2e'),
      frameworkUnit: documentedCount(FRAMEWORK, 'npm run test:unit'),
      frameworkE2e: documentedCount(FRAMEWORK, 'npm run test:e2e'),
      snakeDesignUnit: documentedCount(SNAKE_DESIGN, 'npm run test:unit'),
      snakeDesignE2e: documentedCount(SNAKE_DESIGN, 'npm run test:e2e'),
    };
    expect(counts.frameworkUnit).toBe(counts.readmeUnit);
    expect(counts.frameworkE2e).toBe(counts.readmeE2e);
    // The game design doc repeats the whole-repo unit count; keep it from
    // drifting back to the stale 44 it carried when the snake game landed.
    expect(counts.snakeDesignUnit).toBe(counts.readmeUnit);
    // The snake design doc also records the whole-project e2e count and its
    // desktop / mobile / WebKit breakdown (#1362); those documented counts
    // must stay in sync with README.md and docs/framework.md.
    expect(counts.snakeDesignE2e).toBe(counts.readmeE2e);

    const readmeBreakdown = documentedBreakdown(README);
    const frameworkBreakdown = documentedBreakdown(FRAMEWORK);
    const snakeDesignBreakdown = documentedBreakdown(SNAKE_DESIGN);
    expect(readmeBreakdown).not.toBeNull();
    expect(frameworkBreakdown).toEqual(readmeBreakdown);
    expect(snakeDesignBreakdown).not.toBeNull();
    expect(snakeDesignBreakdown).toEqual(readmeBreakdown);
    const [desktop, mobile, webkit] = readmeBreakdown ?? [0, 0, 0];
    expect(desktop + mobile + webkit).toBe(counts.readmeE2e);
    // The WebKit project now runs framework, the minesweeper touch gestures
    // (including the real tap pointerdown / click shape and the two long-press
    // flag cases), the touch difficulty form, the snake / tetris phone cases,
    // the 2048 / breakout phone cases, the challenge closed-loop phone cases,
    // the daily round / next-day rotation phone cases, the about-page closed
    // loop, the report-card settlements (including both 2048 new-record and
    // no-moves variants) / deep links / 320x640 layout, the records page /
    // record-settlement cases, the achievements wall cases, the save-transfer
    // export / import cases, the settings default/edit/reload/motion/volume /
    // three-tier text-scale closed loop, the PWA offline shell cases, the PWA update prompt case,
    // the 2048 READY two-run byte
    // guard, the ghost wall / lobby ghost entry cases, the six
    // shared settlement achievement cases, the shared minesweeper / zhen-sha /
    // snake / tetris / 2048 / breakout resume cases (including the shared
    // cross-mode assertions for challenge / ghost, corrupt self-heal and a
    // mismatched daily date), the shared minesweeper, zhen-sha and classic
    // keyboard closed loops, the shared gamepad phone case (no hint without a
    // controller, phone entries and 320x640 no overflow), the snake duel phone
    // case (entry hidden, 320x640 no overflow), the tetris duel phone case
    // (entry hidden, 320x640 no overflow) and the zhen-sha settlement /
    // first-screen / seal-download cases, the shared large / xlarge text-scale
    // matrix, the shared game large / xlarge text-scale matrix and the
    // clear-local-data closed loop on top of the contract / smoke cases.
    expect(webkit).toBe(215);
  });

  it('keeps the README unit-test line to one total and a qualitative summary', () => {
    const lines = README.split('\n').filter(
      (line) => line.includes('npm run test:unit') && line.includes('个用例'),
    );
    expect(lines, 'README should document one test:unit count line').toHaveLength(1);
    const line = lines[0] ?? '';

    // Only the measured total may be a number. Per-item counts such as
    // `ci-workflow 3 例` and `贪食蛇 27` drift with every new test file; the
    // Vitest report is their source of truth, not this stable summary line.
    // The line must state the numTotalTests 口径（含 skipped），not claim passed.
    const documented = /npm run test:unit[^\n]*?(\d+) 个用例(.*)$/.exec(line);
    expect(
      documented?.[1],
      'README test:unit line should keep an "N 个用例" total',
    ).toBeDefined();
    const summary = documented?.[2] ?? '';
    expect(
      summary,
      'README test:unit line should not list per-item case counts',
    ).not.toMatch(/\d/);

    for (const topic of [
      '六个游戏',
      '规则',
      '视图',
      '调试',
      '截图',
      '证据',
      'CI 工作流',
      'lint',
      '文档契约',
    ]) {
      expect(line, `README test:unit line should mention ${topic}`).toContain(topic);
    }

    // The exact per-item counts this line used to carry must never come back.
    for (const staleCount of [
      'ci-workflow 3 例',
      'lint 文档契约 17 例',
      '贪食蛇 27',
      '俄罗斯方块 38',
      '2048 41',
      '打砖块 41',
      '扫雷 150',
      'zhen-sha 76',
    ]) {
      expect(line, `README test:unit line should not restore ${staleCount}`).not.toContain(
        staleCount,
      );
    }
  });

  it('guards 2048 same-route reopen against reusing the old document or instance', () => {
    const helpers = stripComments(read('tests/e2e/2048-helpers.ts'));
    const open = functionBody(helpers, 'open2048');
    expect(
      open,
      'open2048 should detect that the page is already on the 2048 route',
    ).toContain('const wasOn2048Route = is2048Route(page);');

    const sameRouteStart = open.indexOf('if (wasOn2048Route) {');
    const elseStart = open.indexOf('} else {', sameRouteStart);
    expect(
      sameRouteStart,
      'open2048 should branch on wasOn2048Route',
    ).toBeGreaterThanOrEqual(0);
    expect(
      elseStart,
      'open2048 should keep a fresh-navigation else branch',
    ).toBeGreaterThan(sameRouteStart);
    const sameRoute = open.slice(sameRouteStart, elseStart);
    const freshNavigation = open.slice(elseStart);

    // Same-route branch: mark the mounted API stale, replace the hash without
    // firing hashchange, remember the old document, then force a full reload.
    expect(
      sameRoute,
      'same-route branch should mark the old debug API stale only when present',
    ).toMatch(
      /if \(debug\.__playground\) \{\s*debug\.__playground\.__open2048Stale = true;\s*\}/,
    );
    expect(
      sameRoute,
      'same-route branch should replace the hash without a hashchange event',
    ).toContain("history.replaceState(null, '', targetUrl);");
    expect(
      sameRoute,
      'same-route branch should mark the document that started the reload',
    ).toContain('debug.__open2048ReloadedDocument = true;');
    expect(
      sameRoute,
      'same-route branch should force a fresh document load with reload',
    ).toContain('await page.reload();');
    expectInOrder(
      sameRoute,
      [
        'debug.__playground.__open2048Stale = true;',
        "history.replaceState(null, '', targetUrl);",
        'debug.__open2048ReloadedDocument = true;',
        'await page.reload();',
      ],
      'open2048 same-route reopen',
    );
    expect(
      sameRoute,
      'same-route reopen must not fall back to a same-document page.goto',
    ).not.toContain('page.goto(');

    // Fresh navigation keeps the stale marker on the previously mounted API and
    // goes through page.goto after marking it.
    expectInOrder(
      freshNavigation,
      ['await markCurrentDebugApiStale(page);', 'await page.goto(url);'],
      'open2048 fresh navigation',
    );
    const markStale = functionBody(helpers, 'markCurrentDebugApiStale');
    expect(
      markStale,
      'markCurrentDebugApiStale should mark the mounted debug API stale',
    ).toMatch(
      /if \(debug\.__playground\) \{\s*debug\.__playground\.__open2048Stale = true;\s*\}/,
    );

    // Readiness polling must wait for a fresh document and reject both the old
    // document's reload marker and a stale debug API.
    const pollMatch = /expect\s*\.poll\s*\([\s\S]*?\)\s*\.toBe\(true\)/.exec(open);
    expect(
      pollMatch,
      'open2048 should poll until the freshly mounted debug API is ready',
    ).not.toBeNull();
    const poll = pollMatch?.[0] ?? '';
    expect(
      poll,
      'the readiness poll should require the reloaded document marker to be gone',
    ).toContain('debug.__open2048ReloadedDocument === true');
    expect(poll, 'the readiness poll should fail while the old document remains').toMatch(
      /return false;/,
    );
    expect(
      poll,
      'the readiness poll should reject the debug API marked stale before reopen',
    ).toContain('api.__open2048Stale !== true');
    expect(
      poll,
      'the readiness poll should require a 2048 debug API',
    ).toContain("api.gameId === '2048'");
    expect(
      poll,
      'the readiness poll should receive the same-route flag',
    ).toContain('wasOn2048Route');
    const reloadAt = open.indexOf('await page.reload();');
    expect(
      pollMatch?.index ?? -1,
      'the readiness poll should run after the forced reload',
    ).toBeGreaterThan(reloadAt);

    // Regression spec: old document / old instance markers are asserted gone,
    // the requested MERGE_BOARD is mounted, and the first ArrowLeft scores 8.
    const regression = stripComments(read('tests/e2e/2048-open-instance.spec.ts'));
    expect(
      regression,
      'the same-route regression should mark the old document and old instance',
    ).toMatch(
      /debug\.__open2048OldDocument = true;[\s\S]*?if \(debug\.__playground\) \{\s*debug\.__playground\.__open2048OldInstance = true;\s*\}/,
    );
    expectInOrder(
      regression,
      [
        'await open2048(page, { board: MERGE_BOARD });',
        'keptOldDocument: false,',
        'keptOldInstance: false,',
        "gameId: '2048',",
        'expect((await readState(page)).board).toEqual(',
        'MERGE_BOARD.map((row) => [...row])',
        "await page.keyboard.press('ArrowLeft');",
        "await expect(page.getByTestId('score')).toHaveText('8');",
        'expect((await readState(page)).score).toBe(8);',
      ],
      '2048 same-route open-instance regression',
    );
  });

  it('guards 2048 reload and same-route reopen cases for fresh-instance readiness', () => {
    const mobile = stripComments(read('tests/e2e/2048-mobile-cases.ts'));
    const readMounted = functionBody(mobile, 'readMountedState');
    expect(
      readMounted,
      'mobile reload polling should ignore a missing or non-2048 debug API',
    ).toContain("api?.gameId !== '2048' || !api.getState");
    expect(readMounted, 'mobile reload polling should return null while mounting').toContain(
      'return null;',
    );
    for (const field of [
      'board: state.board',
      'score: state.score',
      'status: state.status',
      'seed: state.seed',
    ]) {
      expect(
        readMounted,
        `mobile reload polling should expose ${field}`,
      ).toContain(field);
    }

    const readyBoard = functionBody(mobile, 'expectReadyBoard');
    expect(readyBoard, 'mobile board readiness should poll the mounted state').toMatch(
      /expect\s*\.poll\s*\(/,
    );
    for (const assertion of [
      'state.board',
      'state.score',
      'state.status',
      'state.seed',
      'score: 0',
      "status: 'playing'",
      'seed: expected.seed',
    ]) {
      expect(
        readyBoard,
        `mobile board readiness should keep the ${assertion} assertion`,
      ).toContain(assertion);
    }
    expect(
      readyBoard,
      'mobile board readiness should compare the full requested board',
    ).toMatch(/board:\s*expected\.board\.map\(\(row\) => \[\.\.\.row\]\)/);

    const mark = functionBody(mobile, 'markCurrentDocumentAndInstance');
    expect(
      mark,
      'mobile same-route reopen should mark the old document',
    ).toContain('debug.__mobile2048StaleDocument = true;');
    expect(
      mark,
      'mobile same-route reopen should mark the old instance only when mounted',
    ).toMatch(
      /if \(debug\.__playground\) \{\s*debug\.__playground\.__mobile2048StaleInstance = true;\s*\}/,
    );
    expectInOrder(
      mark,
      [
        'debug.__mobile2048StaleDocument = true;',
        'debug.__playground.__mobile2048StaleInstance = true;',
      ],
      'markCurrentDocumentAndInstance',
    );

    const fresh = functionBody(mobile, 'expectFreshDocumentAndInstance');
    expect(fresh, 'mobile freshness checks should poll for the new instance').toMatch(
      /expect\s*\.poll\s*\(/,
    );
    expect(fresh, 'mobile freshness checks should read the old document marker').toContain(
      'keptOldDocument: debug.__mobile2048StaleDocument === true',
    );
    expect(fresh, 'mobile freshness checks should read the old instance marker').toContain(
      'keptOldInstance: debug.__playground?.__mobile2048StaleInstance === true',
    );
    expect(fresh, 'mobile freshness checks should verify the debug game id').toContain(
      'gameId: debug.__playground?.gameId ?? null',
    );
    expect(fresh, 'mobile freshness checks should require both markers to be gone').toMatch(
      /\.toEqual\(\{\s*keptOldDocument: false,\s*keptOldInstance: false,\s*gameId: '2048',\s*\}\)/,
    );

    const mobileReopen = testCase(
      mobile,
      'shows each tier best on a phone screen, keeps it after reload and records a higher current-tier score',
    );
    expectInOrder(
      mobileReopen,
      [
        'await page.reload();',
        'await markCurrentDocumentAndInstance(page);',
        'await open2048(page, { board: MERGE_BOARD });',
        'await expectFreshDocumentAndInstance(page);',
        'await expectReadyBoard(page, { board: MERGE_BOARD, seed: 1 });',
        "await expect(page.getByTestId('score')).toHaveText('0');",
      ],
      '2048 mobile reload / same-route reopen case',
    );

    const desktop = stripComments(read('tests/e2e/2048.spec.ts'));
    const markDesktop = functionBody(desktop, 'markCurrent2048Instance');
    expect(
      markDesktop,
      'desktop same-route reopen should mark the old document',
    ).toContain('debug.__desktop2048OldDocument = true;');
    expect(
      markDesktop,
      'desktop same-route reopen should mark the old instance only when mounted',
    ).toMatch(
      /if \(debug\.__playground\) \{\s*debug\.__playground\.__desktop2048OldInstance = true;\s*\}/,
    );
    expectInOrder(
      markDesktop,
      [
        'debug.__desktop2048OldDocument = true;',
        'debug.__playground.__desktop2048OldInstance = true;',
      ],
      'markCurrent2048Instance',
    );

    const freshDesktop = functionBody(desktop, 'expectFresh2048Instance');
    expect(freshDesktop, 'desktop freshness checks should read the old document marker').toContain(
      'keptOldDocument: debug.__desktop2048OldDocument === true',
    );
    expect(freshDesktop, 'desktop freshness checks should read the old instance marker').toContain(
      'keptOldInstance: debug.__playground?.__desktop2048OldInstance === true',
    );
    expect(freshDesktop, 'desktop freshness checks should verify the debug game id').toContain(
      'gameId: debug.__playground?.gameId ?? null',
    );
    expect(freshDesktop, 'desktop freshness checks should require both markers to be gone').toMatch(
      /\.toEqual\(\{\s*keptOldDocument: false,\s*keptOldInstance: false,\s*gameId: '2048',\s*\}\)/,
    );
    expect(
      freshDesktop,
      'desktop freshness checks should return the fresh debug snapshot',
    ).toContain('return (await readState(page)) as Debug2048State;');

    const desktopDifficulty = testCase(
      desktop,
      'selects a difficulty, restarts with its tile count and keeps it after reload',
    );
    expectInOrder(
      desktopDifficulty,
      [
        'await page.reload();',
        'await markCurrent2048Instance(page);',
        'await open2048(page, { seed: 135 });',
        'const reopened = await expectFresh2048Instance(page);',
        'expect(reopened.board).toEqual(EASY_SEED_135_BOARD.map((row) => [...row]));',
        'expect(reopened.seed).toBe(135);',
        'expect(reopened.score).toBe(0);',
        "expect(reopened.status).toBe('playing');",
        "await expect(difficultyButton(page, 'easy')).toHaveAttribute('aria-pressed', 'true');",
        "await expect(page.getByTestId('best')).toHaveText('0');",
      ],
      '2048 desktop difficulty reload / same-route reopen case',
    );

    const desktopBest = testCase(
      desktop,
      'shows each tier best score, keeps it after reload and records a higher current-tier score',
    );
    expectInOrder(
      desktopBest,
      [
        'await page.reload();',
        'await markCurrent2048Instance(page);',
        'await open2048(page, { board: MERGE_BOARD });',
        'const reopened = await expectFresh2048Instance(page);',
        'expect(reopened.board).toEqual(MERGE_BOARD.map((row) => [...row]));',
        'expect(reopened.seed).toBe(1);',
        'expect(reopened.score).toBe(0);',
        "expect(reopened.status).toBe('playing');",
        "await expect(difficultyButton(page, 'easy')).toHaveAttribute('aria-pressed', 'true');",
        "await expect(page.getByTestId('score')).toHaveText('0');",
        "await expect(page.getByTestId('best')).toHaveText('5');",
      ],
      '2048 desktop best-score reload / same-route reopen case',
    );
  });

  it('documents the 2048 reload / same-route reopen fresh-instance guard', () => {
    const requiredTokens = [
      'tests/e2e/2048-helpers.ts',
      'tests/e2e/2048-mobile-cases.ts',
      'tests/e2e/2048.spec.ts',
      'tests/e2e/2048-open-instance.spec.ts',
      'tests/unit/browser-coverage-docs.test.ts',
      'open2048',
      'history.replaceState',
      'page.reload()',
      '__open2048Stale',
      '旧文档',
      '旧实例',
      '新实例',
      'board',
      'seed',
      'score',
      'status',
      'best',
      '难度档',
      'MERGE_BOARD',
      'ArrowLeft',
      '8 分',
    ];
    for (const [name, doc] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      const lines = doc
        .split('\n')
        .filter((line) => line.includes('tests/e2e/2048-open-instance.spec.ts'));
      expect(
        lines.length,
        `${name} should document the 2048 reload / same-route reopen coverage`,
      ).toBeGreaterThan(0);
      const coverage = lines.join('\n');
      expect(
        coverage,
        `${name} 2048 coverage should tie reload to same-route reopen`,
      ).toMatch(/reload[^。\n]{0,80}同路由重开/);
      for (const token of requiredTokens) {
        expect(
          coverage,
          `${name} 2048 reload coverage should mention ${token}`,
        ).toContain(token);
      }
    }
  });
});
