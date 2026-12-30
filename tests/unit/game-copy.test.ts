// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderAboutPage } from '../../src/app/about-page';
import { renderHub } from '../../src/app/hub';
import { games } from '../../src/games/registry';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const README = read('README.md');
const INDEX = read('index.html');
const APP = read('src/app/app.ts');
const HUB = read('src/app/hub.ts');
const PACKAGE = JSON.parse(read('package.json')) as { description?: string };

const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const;

const shippedGames = games.filter((game) => game.meta.id !== 'blank');
const shippedIds = shippedGames.map((game) => game.meta.id);
const shippedTitles = shippedGames.map((game) => game.meta.title);
const shippedCount = CHINESE_DIGITS[shippedGames.length] ?? '?';
const countLabel = `${shippedCount}款`;

/**
 * Retired copy that names an exact number of complete games. The shared save
 * report copy legitimately counts the five games that share the save action, so
 * the guards match the old count wording instead of the bare number.
 */
const STALE_FOUR_GAME_COUNT = /四款(?:完整)?游戏/;
const STALE_FIVE_GAME_COUNT = /五款(?:完整)?游戏/;

/** The English name package.json lists for a game; 2048 keeps its numeral title. */
function packageName(game: (typeof games)[number]): string {
  return game.meta.id === '2048' ? '2048' : game.meta.englishTitle;
}

const shippedPackageNames = shippedGames.map(packageName);
const canvas2dPackageNames = shippedGames
  .filter((game) => game.meta.engine === 'canvas2d')
  .map(packageName);
const domPackageNames = shippedGames
  .filter((game) => game.meta.engine === 'dom')
  .map(packageName);

/** The current copy line that contains the given marker. */
function lineContaining(source: string, marker: string): string {
  const line = source.split('\n').find((candidate) => candidate.includes(marker));
  if (line === undefined) {
    throw new Error(`missing a copy line containing ${marker}`);
  }
  return line;
}

/** Capture one group of a copy surface, failing when the group is missing. */
function extract(source: string, pattern: RegExp, name: string): string {
  const match = pattern.exec(source);
  if (match?.[1] === undefined) {
    throw new Error(`missing ${name}`);
  }
  return match[1];
}

describe('current game copy', () => {
  it('ships six complete games plus the blank canvas example and lists them in package.json', () => {
    expect(shippedGames).toHaveLength(6);
    expect(games).toHaveLength(shippedGames.length + 1);
    expect(shippedIds).toContain('zhen-sha');
    expect(shippedTitles).toContain('镇煞');
    expect(games.find((game) => game.meta.id === 'blank')).toBeDefined();

    const description = PACKAGE.description ?? '';
    expect(description).not.toBe('');
    for (const name of shippedPackageNames) {
      expect(description).toContain(name);
    }
    // The Canvas 2D / DOM split must stay attached to the right games, so the
    // copy cannot quietly flatten two DOM games into the engine group. The
    // package metadata pins the Canvas 2D label and rejects the retired Phaser
    // wording.
    expect(canvas2dPackageNames).toHaveLength(4);
    for (const name of canvas2dPackageNames) {
      expect(description).toContain(name);
    }
    expect(description).toContain(`${canvas2dPackageNames.join(', ')} (Canvas 2D)`);
    expect(description).not.toMatch(/Phaser/i);
    expect(description).toContain(`${domPackageNames.join(' and ')} (DOM)`);
    expect(description).toContain('blank canvas example');
  });

  it('keeps the README title, intro, verification and limitations on the six games', () => {
    const overview = lineContaining(README, '## 游戏与框架总览');
    expect(overview).toBe('## 游戏与框架总览');
    expect(overview).not.toContain('Playground Arcade');
    expect(overview).not.toContain('Issue #11');

    const top = README.slice(0, README.indexOf('\n## '));
    for (const title of shippedTitles) {
      expect(top).toContain(title);
    }

    const intro = lineContaining(README, '本仓库从 Issue #11 起步');
    expect(intro).toContain(`第${shippedCount}款完整游戏`);
    for (const title of shippedTitles) {
      expect(intro).toContain(title);
    }

    const verification = lineContaining(README, 'npm run test:unit    #');
    expect(verification).toContain(`${shippedCount}个游戏`);
    expect(verification).toContain('规则');

    const limitations = lineContaining(README, '- 目前有');
    expect(limitations).toContain(`${countLabel}完整游戏`);
    for (const title of shippedTitles) {
      expect(limitations).toContain(title);
    }
  });

  it('keeps the index.html title and description on the six games plus blank canvas', () => {
    const title = extract(INDEX, /<title>([^<]+)<\/title>/, '<title>');
    // The browser-tab copy is the product voice: six games, ready to play.
    // The retired "共享游戏框架" wording must not return to the tab title.
    expect(title).toContain('Playground Arcade');
    expect(title).toContain(`${countLabel}游戏`);
    expect(title).toContain('打开就玩');
    expect(title).not.toContain('框架');
    const ogTitle = extract(
      INDEX,
      /<meta\s+property="og:title"\s+content="([^"]+)"/,
      'og:title',
    );
    expect(ogTitle).toBe(title);

    const description = extract(
      INDEX,
      /<meta\s+name="description"\s+content="([^"]+)"/,
      'meta description',
    );
    for (const gameTitle of shippedTitles) {
      expect(description).toContain(gameTitle);
    }
    expect(description).toContain('空白画布');
    expect(description).toContain('扫雷');
    expect(description).toContain('镇煞');
    // Pin the product-voice description itself, not just the game names: the
    // retired Vite/TypeScript/Phaser wording also lists all six games, so the
    // assertions below are what make reverting the preview copy red.
    expect(description).toContain(`${countLabel}游戏`);
    expect(description).toContain('打开就玩');
    for (const retired of [
      'Vite',
      'TypeScript',
      'Phaser',
      'Three.js',
      '共享游戏框架',
      '共享游戏底座',
      '框架能力',
      '框架',
    ]) {
      expect(
        description,
        `the meta description should not mention ${retired}`,
      ).not.toContain(retired);
    }
    // The retired four-game copy must not come back in the static document.
    expect(INDEX).not.toMatch(STALE_FOUR_GAME_COUNT);
    expect(INDEX).not.toContain('贪食蛇、俄罗斯方块、2048、打砖块与空白画布');
  });

  it('keeps the app shell footer and document title on the six games', () => {
    expect(APP).toContain(`共享游戏框架 · ${countLabel}游戏已上线`);
    expect(APP).toContain(
      `document.title = 'Playground Arcade · ${countLabel}游戏，打开就玩';`,
    );
    expect(APP, '页脚应描述当前 Canvas 2D 运行时').toContain(
      'Vite 8 · TypeScript 7 · Canvas 2D',
    );
    expect(APP, '页脚不应再把 Phaser 写成当前引擎').not.toMatch(/Phaser/i);
  });

  it('keeps the hub eyebrow, title and lede on the current six-game story', () => {
    const eyebrow = extract(HUB, /<p class="eyebrow">([\s\S]*?)<\/p>/, 'hub eyebrow');
    expect(eyebrow).not.toContain('ISSUE #11');
    expect(eyebrow).toContain(`${countLabel}游戏`);
    expect(eyebrow).toContain('今天这一局');

    const title = extract(HUB, /<h1 id="hero-title">([\s\S]*?)<\/h1>/, 'hub title');
    expect(title).toContain('街机厅开场');
    expect(title).toContain('今天这一局');

    const lede = extract(HUB, /<p class="lede">([\s\S]*?)<\/p>/, 'hub lede');
    expect(lede).toContain(`${countLabel}游戏`);
    for (const shipped of shippedTitles) {
      expect(lede).toContain(shipped);
    }
    // The arcade opening explains the games and today's round, not the
    // framework behind them; "框架" itself must not return anywhere in the
    // opening copy.
    for (const text of [eyebrow, title, lede]) {
      for (const retired of [
        'Vite',
        'TypeScript',
        'Phaser',
        'Three.js',
        '共享游戏底座',
        '框架能力',
        '框架',
      ]) {
        expect(text, `hub opening should not mention ${retired}`).not.toContain(retired);
      }
    }
  });

  it('removes stale game counts and hub issue wording from every current copy surface', () => {
    for (const [name, source] of [
      ['README.md', README],
      ['index.html', INDEX],
      ['src/app/app.ts', APP],
      ['src/app/hub.ts', HUB],
    ] as const) {
      expect(source, `${name} should not carry the old five-game count`).not.toMatch(
        STALE_FIVE_GAME_COUNT,
      );
      // README's engine-split line names the four non-DOM games explicitly, so
      // only reject a stale four-game count that names a number of games.
      expect(source, `${name} should not carry the old four-game count`).not.toMatch(
        STALE_FOUR_GAME_COUNT,
      );
      expect(source, `${name} should not carry the old hub issue eyebrow`).not.toContain(
        'ISSUE #11',
      );
    }
  });
});

describe('stale game-count guard', () => {
  it('rejects retired four- and five-game counts but allows shared-save copy', () => {
    for (const stale of ['五款游戏已上线', '五款完整游戏']) {
      expect(stale).toMatch(STALE_FIVE_GAME_COUNT);
    }
    for (const stale of ['四款游戏已上线', '四款完整游戏']) {
      expect(stale).toMatch(STALE_FOUR_GAME_COUNT);
    }

    const sharedSaveCopy = '贪食蛇、俄罗斯方块、2048、打砖块、扫雷五款共享保存游戏';
    expect(sharedSaveCopy).not.toMatch(STALE_FIVE_GAME_COUNT);
    expect(sharedSaveCopy).not.toMatch(STALE_FOUR_GAME_COUNT);
  });
});

/**
 * Guard for the Issue #1207 engine identity and UI copy switch.
 *
 * The 2D games replaced `'phaser'` with the self-built `'canvas2d'` engine
 * identity, so the lobby card label, shell footer, about page and in-game
 * eyebrows must describe the Canvas 2D runtime and never present Phaser as
 * the current engine. The DOM games and the Three.js 3D reservation stay put.
 */
const CANVAS2D_GAME_IDS = ['2048', 'blank', 'breakout', 'snake', 'tetris'] as const;
const DOM_GAME_IDS = ['minesweeper', 'zhen-sha'] as const;

const VIEW_FILES = {
  '2048': 'src/games/2048/view.ts',
  breakout: 'src/games/breakout/view.ts',
  snake: 'src/games/snake/snake-view.ts',
  tetris: 'src/games/tetris/tetris-view.ts',
} as const;

const HUB_NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const NO_HISTORY = { lastPlayed: () => null };

describe('Canvas 2D engine identity and copy (#1207)', () => {
  it('declares the canvas2d engine identity for all 2D games and keeps DOM games', () => {
    expect(read('src/core/game.ts')).toContain(
      "export type GameEngine = 'canvas2d' | 'three' | 'dom';",
    );
    expect(read('src/core/game.ts')).not.toMatch(/['"]phaser['"]/);

    for (const id of CANVAS2D_GAME_IDS) {
      const game = games.find((candidate) => candidate.meta.id === id);
      expect(game, `${id} game should be registered`).toBeDefined();
      expect(game?.meta.engine, `${id} engine`).toBe('canvas2d');
    }
    for (const id of DOM_GAME_IDS) {
      const game = games.find((candidate) => candidate.meta.id === id);
      expect(game?.meta.engine, `${id} engine`).toBe('dom');
    }
    for (const game of games) {
      expect(game.meta.engine, `${game.meta.id} engine`).not.toBe('phaser');
    }
  });

  it('labels every 2D game card Canvas 2D and keeps the DOM card label', () => {
    const root = document.createElement('div');
    root.innerHTML = renderHub(games, NO_HISTORY, HUB_NOW);

    for (const id of CANVAS2D_GAME_IDS) {
      expect(
        root.querySelector(`[data-testid="game-card-${id}"] .game-card-engine`)
          ?.textContent,
        `${id} card engine label`,
      ).toBe('Canvas 2D');
    }
    for (const id of DOM_GAME_IDS) {
      expect(
        root.querySelector(`[data-testid="game-card-${id}"] .game-card-engine`)
          ?.textContent,
        `${id} card engine label`,
      ).toBe('DOM / Canvas');
    }

    const labels = Array.from(root.querySelectorAll('.game-card-engine')).map(
      (label) => label.textContent,
    );
    expect(labels).toHaveLength(games.length);
    expect(labels.filter((label) => label === 'Canvas 2D')).toHaveLength(
      CANVAS2D_GAME_IDS.length,
    );
    expect(labels.join(' ')).not.toMatch(/Phaser/i);
  });

  it('describes the self-built Canvas 2D runtime in the footer and about page', () => {
    expect(APP).toContain('Vite 8 · TypeScript 7 · Canvas 2D');
    expect(APP).not.toMatch(/Phaser/i);

    const aboutText = renderAboutPage().element.textContent ?? '';
    expect(aboutText).toContain('Canvas 2D');
    expect(aboutText).not.toMatch(/Phaser/i);
    expect(aboutText).toContain('Three.js');
  });

  it('switches every 2D game eyebrow to Canvas 2D without touching DOM games', () => {
    for (const [game, file] of Object.entries(VIEW_FILES)) {
      const source = read(file);
      // A view either writes the eyebrow markup itself or passes its copy to
      // the shared page-heading template; the wired form must still provide
      // the Canvas 2D eyebrow that the shared template renders.
      if (/\bgameHeadingHtml\(/.test(source)) {
        expect(source, `${game} shared eyebrow`).toMatch(
          /gameHeadingHtml\(\{[\s\S]*?eyebrow:\s*'[^']*Canvas 2D[^']*'/,
        );
      } else {
        expect(source, `${game} eyebrow`).toMatch(
          /class="eyebrow"[\s\S]*?Canvas 2D/,
        );
      }
      expect(source, `${game} view`).not.toMatch(/Phaser/i);
    }

    for (const file of [
      'src/games/minesweeper/index.ts',
      'src/games/minesweeper/view.ts',
      'src/games/zhen-sha/index.ts',
      'src/games/zhen-sha/zhen-sha-view.ts',
    ]) {
      expect(read(file), `${file} should stay engine-free`).not.toMatch(/Phaser/i);
    }
  });

  it('keeps README and framework docs on the current Canvas 2D runtime', () => {
    const FRAMEWORK = read('docs/framework.md');
    for (const [path, source] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      expect(source, `${path} should document Canvas 2D`).toContain('Canvas 2D');
      expect(source, `${path} should not list the removed adapter`).not.toContain(
        'phaser2d.ts',
      );
      expect(source, `${path} should not call the 2D games Phaser scenes`).not.toMatch(
        /Phaser 场景/,
      );
    }
    expect(README).toContain('其余四款使用 Canvas 2D 运行时');
    expect(FRAMEWORK).toContain(
      "export type GameEngine = 'canvas2d' | 'three' | 'dom';",
    );
    expect(FRAMEWORK).toContain('其余四款使用 Canvas 2D 运行时');

    const gameplayReference =
      README.split('\n').find((line) => line.includes('完整玩法参考')) ?? '';
    expect(gameplayReference).toContain('Canvas 2D');
    expect(gameplayReference).not.toMatch(/Phaser/i);
  });
});
