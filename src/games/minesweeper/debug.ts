/**
 * Resolve the debug `seed` query parameter to a deterministic RNG seed.
 *
 * Parsing and numeric fallback live in the shared view runtime; this module
 * only owns Minesweeper's documented default of seed 1. A missing, blank,
 * non-numeric or non-finite value therefore falls back to 1, while an explicit
 * finite number (including `0`) is used as-is.
 */
import { resolveDebugSeedOrDefault } from '../view-runtime';

/** Minesweeper's documented debug fallback seed for a missing/invalid `seed`. */
export const MINESWEEPER_DEBUG_SEED = 1;

export function resolveDebugSeed(raw: string | null): number {
  return resolveDebugSeedOrDefault(raw, MINESWEEPER_DEBUG_SEED);
}
