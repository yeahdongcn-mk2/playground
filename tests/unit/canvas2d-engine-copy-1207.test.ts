// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderAboutPage } from '../../src/app/about-page';
import { renderHub } from '../../src/app/hub';
import { games } from '../../src/games/registry';

/**
 * Guard for the Issue #1207 engine identity and UI copy switch.
 *
 * The 2D games replaced `'phaser'` with the self-built `'canvas2d'` engine
 * identity, so the lobby card label, shell footer, about page and in-game
 * eyebrows must describe the Canvas 2D runtime and never present Phaser as
 * the current engine. The DOM games and the Three.js 3D reservation stay put.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const CANVAS2D_GAME_IDS = ['2048', 'blank', 'breakout', 'snake', 'tetris'] as const;
const DOM_GAME_IDS = ['minesweeper', 'zhen-sha'] as const;

const VIEW_FILES = {
  '2048': 'src/games/2048/view.ts',
  breakout: 'src/games/breakout/view.ts',
  snake: 'src/games/snake/snake-view.ts',
  tetris: 'src/games/tetris/tetris-view.ts',
} as const;

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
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
    root.innerHTML = renderHub(games, NO_HISTORY, NOW);

    for (const id of CANVAS2D_GAME_IDS) {
      expect(
        root
          .querySelector(`[data-testid="game-card-${id}"] .game-card-engine`)
          ?.textContent,
        `${id} card engine label`,
      ).toBe('Canvas 2D');
    }
    for (const id of DOM_GAME_IDS) {
      expect(
        root
          .querySelector(`[data-testid="game-card-${id}"] .game-card-engine`)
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
    const app = read('src/app/app.ts');
    expect(app).toContain('Vite 8 · TypeScript 7 · Canvas 2D');
    expect(app).not.toMatch(/Phaser/i);

    const aboutText = renderAboutPage().element.textContent ?? '';
    expect(aboutText).toContain('Canvas 2D');
    expect(aboutText).not.toMatch(/Phaser/i);
    expect(aboutText).toContain('Three.js');
  });

  it('switches every 2D game eyebrow to Canvas 2D without touching DOM games', () => {
    for (const [game, file] of Object.entries(VIEW_FILES)) {
      const source = read(file);
      expect(source, `${game} eyebrow`).toMatch(
        /class="eyebrow"[\s\S]*?Canvas 2D/,
      );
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
    for (const [path, source] of [
      ['README.md', read('README.md')],
      ['docs/framework.md', read('docs/framework.md')],
    ] as const) {
      expect(source, `${path} should document Canvas 2D`).toContain('Canvas 2D');
      expect(source, `${path} should not list the removed adapter`).not.toContain(
        'phaser2d.ts',
      );
      expect(source, `${path} should not carry pending #1207 removal copy`).not.toContain(
        '待 #1207',
      );
      expect(source, `${path} should not call the 2D games Phaser scenes`).not.toMatch(
        /Phaser 场景/,
      );
    }
    expect(read('README.md')).toContain('其余四款使用 Canvas 2D 运行时');
    expect(read('docs/framework.md')).toContain(
      "export type GameEngine = 'canvas2d' | 'three' | 'dom';",
    );
    expect(read('docs/framework.md')).toContain('其余四款使用 Canvas 2D 运行时');
  });
});
