import type { Locator, Page } from '@playwright/test';
import { expect } from './fixtures';
import type { SnakeSnapshot } from '../../src/games/snake/engine';

export const HIGH_SCORE_KEY = 'playground:v1:snake.highscore';
export const BEST_SCORE_KEYS = {
  easy: 'playground:v1:snake.best.easy',
  normal: 'playground:v1:snake.best.normal',
  hard: 'playground:v1:snake.best.hard',
} as const;
export const DIFFICULTY_KEY = 'playground:v1:snake.difficulty';
export const SOUND_KEY = 'playground:v1:settings.sound';

/** One difficulty button inside the snake selector. */
export function difficultyButton(
  page: Page,
  tier: 'easy' | 'normal' | 'hard',
): Locator {
  return page
    .getByTestId('difficulty-selector')
    .locator(`[data-difficulty="${tier}"]`);
}

export interface OpenSnakeOptions {
  /** Dev-only first fruit position, e.g. "11,10". */
  food?: string;
  /** Seed an existing best score once per browser context. */
  best?: number;
  /** Storage key seeded by `best`; defaults to the legacy `snake.highscore` key. */
  bestKey?: string;
}

export async function openSnake(page: Page, options: OpenSnakeOptions = {}): Promise<void> {
  if (options.best !== undefined) {
    await page.addInitScript(
      ({ key, value }) => {
        if (!sessionStorage.getItem('snake-best-seeded')) {
          localStorage.setItem(key, String(value));
          sessionStorage.setItem('snake-best-seeded', '1');
        }
      },
      { key: options.bestKey ?? HIGH_SCORE_KEY, value: options.best },
    );
  }

  const params = new URLSearchParams({ debug: '1' });
  if (options.food) {
    params.set('food', options.food);
  }
  await page.goto(`/#/games/snake?${params.toString()}`);
  await expect(page.locator('[data-testid="snake-board"] canvas')).toBeVisible();
  await expect.poll(() => readStatus(page)).toBe('ready');
}

export function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console: ${message.text()}`);
    }
  });
  return errors;
}

export function readState(page: Page): Promise<SnakeSnapshot> {
  return page.evaluate(() => {
    const api = window.__playground;
    if (!api) {
      throw new Error('Playwright debug API is not available');
    }
    return api.getState();
  });
}

export async function readStatus(page: Page): Promise<SnakeSnapshot['status'] | 'missing'> {
  return page.evaluate(() => window.__playground?.getState().status ?? 'missing');
}

export async function startGame(page: Page): Promise<void> {
  await page.keyboard.press('Space');
  await expect.poll(() => readStatus(page)).toBe('running');
}

export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1);
}
