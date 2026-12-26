import type { AudioService } from './audio';
import type { GamepadRuntime } from './gamepad';
import type { StorageService } from './storage';
import type { ChallengeStartConfig } from '../share/challenge-link';
import type { GhostRun } from '../share/ghost-contract';
import type { ReportCard } from '../share/report-card';

/**
 * Engines are loaded lazily by each game module. The shell and core layers never
 * import them, so adding a 3D game does not grow the 2D bundle (and vice versa).
 */
export type GameEngine = 'canvas2d' | 'three' | 'dom';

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
  /**
   * Shared gamepad runtime owned by the app. Optional so callers and tests
   * that mount a game without a controller keep the existing behavior.
   */
  readonly gamepad?: GamepadRuntime;
  /**
   * 每次挂载按当前 settings.motion 与 matchMedia('(prefers-reduced-motion: reduce)') 重新计算的生效减弱动画值。
   */
  readonly reduceMotion: boolean;
}

/** A mounted game. The shell calls destroy() on every route change. */
export interface GameHandle {
  destroy(): void;
}

/**
 * Friend's finished round carried by a challenge link.
 *
 * The card is presentational snapshot data for the settlement comparison; it
 * says nothing about how this round is played. It is declared with a type-only
 * import of the report-card contract so the mount contract never pulls the
 * challenge-link codec (or the card renderer) into a game chunk.
 */
export interface GameStartChallenge {
  readonly card: ReportCard;
}

/**
 * Deterministic opening parameters for a game mounted from a link.
 *
 * `seed` drives the game's own randomness and `config` selects the start
 * configuration, so the same pair always produces the same round. A game
 * mounted without these parameters keeps its existing random opening.
 *
 * When the round was opened from a challenge link, `challenge` carries the
 * friend's finished card so the settlement screen can compare both rounds.
 * When it was opened from a daily link, `daily` carries that round's local
 * `YYYY-MM-DD` date key so the settlement screen knows which day it belongs
 * to; the field never changes the deterministic seed or config.
 * When `ghost` is present, the round also replays a friend's recorded inputs in
 * parallel; the recording's own seed, opening rhythm and result are carried
 * inside it, so the local `seed`/`config` still describe this player's round.
 *
 * The config, card and ghost types are imported with `import type` on purpose:
 * the mount contract stays a declaration and never pulls the challenge-link
 * codec, the report-card renderer or the ghost contract into a game chunk.
 */
export interface GameStart {
  readonly seed: number;
  readonly config: ChallengeStartConfig;
  readonly challenge?: GameStartChallenge;
  readonly daily?: string;
  /** Optional recorded ghost to replay alongside this round. */
  readonly ghost?: GhostRun;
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
