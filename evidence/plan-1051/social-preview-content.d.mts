/** Copy the current arcade-opening hero must show. */
export const ARCADE_HERO_PHRASES: readonly string[];

/** Retired first-screen copy that must not come back. */
export const RETIRED_HERO_TERMS: readonly string[];

export interface ArcadeHeroOptions {
  /** Name used in the failure message; defaults to `the hub hero`. */
  source?: string;
}

/** Collapse whitespace so a block break cannot hide a phrase. */
export function normalizeHeroText(text: string | null | undefined): string;

/**
 * Assert the rendered hero is the current arcade-hall opening and return its
 * normalized text. Throws when the hero is empty, misses an arcade phrase or
 * still carries retired stack copy.
 */
export function assertArcadeHero(
  text: string | null | undefined,
  options?: ArcadeHeroOptions,
): string;

/** The slice of a Playwright `page` the content guard reads. */
export interface HeroPage {
  locator(selector: string): { innerText(): Promise<string> };
}

/**
 * Read the rendered hero at `selector` and assert it is the arcade-hall
 * opening. Throws before any screenshot write when the rendered text fails
 * `assertArcadeHero`; resolves with the normalized text on success.
 */
export function assertRenderedArcadeHero(
  page: HeroPage,
  selector: string,
  options?: ArcadeHeroOptions,
): Promise<string>;
