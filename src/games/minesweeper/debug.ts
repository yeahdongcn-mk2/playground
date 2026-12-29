/**
 * Resolve the debug `seed` query parameter to a deterministic RNG seed.
 *
 * The debug seam defaults to seed 1, so a bare `?debug=1` page is still
 * deterministic. Only an explicitly supplied finite number (including `0`)
 * is used as-is; a missing, blank, non-numeric or non-finite value falls
 * back to 1.
 */
import { resolveDebugSeedOrDefault } from '../view-runtime';

export function resolveDebugSeed(raw: string | null): number {
  return resolveDebugSeedOrDefault(raw, 1);
}
