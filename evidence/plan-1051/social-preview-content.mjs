/**
 * Content guard for the social preview capture (#1150).
 *
 * `public/social-preview.png` was first captured by #1051 from the old hub
 * first screen ("一块画布 / SHARED GAME SHELL / Vite + TypeScript + Phaser").
 * #1140 / #1151 changed the hub first screen to the arcade-hall opening
 * ("街机厅开场，今天这一局。"), so a stale production build would silently put the
 * retired copy back into the link card. This module owns the content contract
 * the capture script asserts before it writes a single byte:
 *
 * - the rendered `.hero` first screen must contain the arcade-opening copy;
 * - it must not contain the retired stack copy (`一块画布`,
 *   `SHARED GAME SHELL`, `Vite`, `TypeScript`, `Phaser`, `Three.js`,
 *   `共享游戏底座`, `框架能力`).
 *
 * The assertion is pure so it can be unit-tested with the current and the
 * retired hero text without starting a browser. `assertRenderedArcadeHero`
 * reads the live `.hero` and feeds that exact text to the assertion; the
 * capture script calls it before taking the screenshot, so an old build fails
 * before it can replace the committed PNG. Keeping the read and the assertion
 * together means a unit test can prove the guard never runs on a constant.
 */

/** Copy the current arcade-opening hero must show. */
export const ARCADE_HERO_PHRASES = Object.freeze([
  '街机厅开场',
  '今天这一局',
]);

/**
 * Retired first-screen copy that must not come back.
 *
 * `一块画布` is the old headline; the rest are the old framework pitch that
 * #1151 removed from the hero. The terms are matched case-sensitively against
 * the rendered hero, so `Vite` / `TypeScript` / `Phaser` / `Three.js` stay
 * exact-product names instead of matching unrelated prose.
 */
export const RETIRED_HERO_TERMS = Object.freeze([
  '一块画布',
  'SHARED GAME SHELL',
  'Vite',
  'TypeScript',
  'Phaser',
  'Three.js',
  '共享游戏底座',
  '框架能力',
]);

/**
 * Collapse the whitespace Playwright's `innerText` inserts between blocks.
 *
 * The guard compares whole phrases, so a line break between `街机厅开场，` and
 * `今天这一局。` must not hide the copy. Normalizing also makes an empty hero
 * (a blank shell) fail with one clear message instead of matching nothing.
 */
export function normalizeHeroText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Assert the rendered hero is the current arcade-hall opening.
 *
 * Returns the normalized hero text so the caller can log what it captured.
 * Throws before any screenshot write when the hero is empty, missing an
 * arcade-opening phrase, or still carries retired stack copy; the message
 * names the offending phrase(s) and tells the caller to rebuild the current
 * product instead of re-labelling an old capture.
 */
export function assertArcadeHero(text, options = {}) {
  const source =
    typeof options.source === 'string' && options.source !== ''
      ? options.source
      : 'the hub hero';
  const hero = normalizeHeroText(text);
  if (hero === '') {
    throw new Error(
      `${source} is empty; the social preview must capture the rendered ` +
        'arcade-hall first screen, not an empty shell. Rebuild the current ' +
        'product before capturing.',
    );
  }

  const missing = ARCADE_HERO_PHRASES.filter((phrase) => !hero.includes(phrase));
  if (missing.length > 0) {
    throw new Error(
      `${source} is not the arcade-hall opening: missing ${missing
        .map((phrase) => JSON.stringify(phrase))
        .join(', ')}. Rebuild the current product before re-capturing the ` +
        'social preview.',
    );
  }

  const retired = RETIRED_HERO_TERMS.filter((term) => hero.includes(term));
  if (retired.length > 0) {
    throw new Error(
      `${source} still carries retired stack copy: ${retired
        .map((term) => JSON.stringify(term))
        .join(', ')}. An old build must not replace the committed social ` +
        'preview; rebuild the current product and re-capture.',
    );
  }

  return hero;
}

/**
 * Read the rendered hero at `selector` and assert it is the arcade opening.
 *
 * This is the only production path: the capture script passes its live
 * Playwright `page`, so the guard receives `page.locator(selector).innerText()`
 * instead of a hard-coded copy string. Returns the normalized text so the
 * caller can log what it captured; throws before any screenshot write through
 * `assertArcadeHero`.
 */
export async function assertRenderedArcadeHero(page, selector, options = {}) {
  const heroText = await page.locator(selector).innerText();
  return assertArcadeHero(heroText, options);
}
