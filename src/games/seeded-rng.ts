/**
 * Shared mulberry32 seeded RNG used by the game rules.
 *
 * Every game engine exposes the same resumable generator shape: a callable
 * random source plus `getState()`/`setState()`. Engines keep their own public
 * types and error wording, while this module owns the shared stream and state
 * lookup so the lazy view chunks do not each ship a copy of it.
 */

/** Callable RNG that exposes the exact mulberry32 state. */
export interface ResumableSeededRng {
  (): number;
  /** Current uint32 state; reading it does not advance the stream. */
  getState(): number;
  /** Restore a uint32 state previously read with `getState()`. */
  setState(state: number): void;
}

/** Per-engine options that preserve the historical error wording. */
export interface SeededRngOptions {
  /** Throw a `RangeError` instead of a plain `Error` for an invalid state. */
  readonly range?: boolean;
  /** Use `${label} must be a uint32.` instead of the standard message. */
  readonly label?: string;
  /** Optional brand property written onto the generator for snapshot checks. */
  readonly brand?: symbol;
}

/** Validate one uint32 state with the shared game-rules error message. */
export function normalizeSeededRngState(
  value: unknown,
  label = 'RNG state',
): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 0xffff_ffff
  ) {
    throw new Error(`${label} must be a uint32.`);
  }
  return value;
}

/** Create one resumable mulberry32 stream with the requested error flavor. */
export function createSeededRngWithOptions(
  seed: number,
  options: SeededRngOptions = {},
): ResumableSeededRng {
  let state = seed >>> 0;
  const rng = (() => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  }) as ResumableSeededRng & Record<symbol, unknown>;

  rng.getState = () => state;
  rng.setState = (next: number) => {
    if (
      typeof next !== 'number' ||
      !Number.isInteger(next) ||
      next < 0 ||
      next > 0xffff_ffff
    ) {
      const message =
        options.label === undefined
          ? 'Seeded RNG state must be a uint32 integer.'
          : `${options.label} must be a uint32.`;
      throw options.range === true
        ? new RangeError(message)
        : new Error(message);
    }
    state = next >>> 0;
  };
  if (options.brand !== undefined) {
    Object.defineProperty(rng, options.brand, { value: true });
  }
  return rng;
}
