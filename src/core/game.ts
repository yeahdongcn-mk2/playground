import type { AudioService } from './audio';
import type { StorageService } from './storage';
import type { ChallengeStartConfig } from '../share/challenge-link';

/**
 * Engines are loaded lazily by each game module. The shell and core layers never
 * import them, so adding a 3D game does not grow the 2D bundle (and vice versa).
 */
export type GameEngine = 'phaser' | 'three' | 'dom';

export interface GameMeta {
  readonly id: string;
  readonly title: string;
  readonly englishTitle: string;
  readonly description: string;
  readonly engine: GameEngine;
  readonly genre: string;
  readonly accent: string;
  readonly controls: readonly string[];
}

/** Shared capabilities handed to every game at mount time. */
export interface GameServices {
  readonly storage: StorageService;
  readonly audio: AudioService;
  readonly reduceMotion: boolean;
}

/** A mounted game. The shell calls destroy() on every route change. */
export interface GameHandle {
  destroy(): void;
}

/**
 * Deterministic opening parameters for a game mounted from a challenge link.
 *
 * `seed` drives the game's own randomness and `config` selects the start
 * configuration, so the same pair always produces the same round. A game
 * mounted without these parameters keeps its existing random opening.
 *
 * The config type is imported with `import type` on purpose: the mount
 * contract stays a declaration and never pulls the challenge-link codec into
 * a game chunk.
 */
export interface GameStart {
  readonly seed: number;
  readonly config: ChallengeStartConfig;
}

export interface GameModule {
  readonly meta: GameMeta;
  /**
   * Load the game's engine if needed, take over the container and resolve when
   * ready. The signal is aborted when the user leaves the route; late work must
   * stop and resolve with an AbortError instead of mounting into a dead view.
   *
   * When `start` is present the game must open deterministically from its seed
   * and start configuration instead of its normal random source; leaving it
   * out preserves the existing default opening.
   */
  mount(
    root: HTMLElement,
    services: GameServices,
    signal: AbortSignal,
    start?: GameStart,
  ): Promise<GameHandle>;
}
