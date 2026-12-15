// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from '../../src/core/audio';
import type {
  GameHandle,
  GameModule,
  GameServices,
  GameStart,
} from '../../src/core/game';
import { StorageService, type KeyValueStore } from '../../src/core/storage';
import type { Canvas2DConfig, Canvas2DRuntime } from '../../src/engine/canvas2d';
import { DIFFICULTY_CONFIGS as GAME_2048_DIFFICULTY_CONFIGS } from '../../src/games/2048/difficulty';
import {
  createSeededRng,
  Game2048Engine,
  type Game2048Snapshot,
} from '../../src/games/2048/engine';
import { BREAKOUT_DIFFICULTY_CONFIGS } from '../../src/games/breakout/difficulty';
import type { BreakoutEngine, BreakoutUpdate } from '../../src/games/breakout/engine';
import {
  CHALLENGE_QUERY_PARAM,
  parseChallengeRoute,
  parseChallengeStart,
  type ChallengeRoute,
  type ChallengeStart,
} from '../../src/games/challenge-start';
import type { MinesweeperSnapshot } from '../../src/games/minesweeper/engine';
import { games } from '../../src/games/registry';
import { SNAKE_DIFFICULTY_CONFIGS } from '../../src/games/snake/difficulty';
import type { SnakeEngine, StepResult } from '../../src/games/snake/engine';
import { TETRIS_DIFFICULTY_CONFIGS } from '../../src/games/tetris/difficulty';
import type { TetrisEngine } from '../../src/games/tetris/engine';
import { DEFAULT_DEBUG_SEED } from '../../src/games/zhen-sha/debug';
import {
  CHALLENGE_GAME_IDS,
  CHALLENGE_LINK_MAX_CODE_LENGTH,
  CHALLENGE_LINK_VERSION,
  CHALLENGE_MAX_SEED,
  challengeHref,
  decodeChallengeLink,
  encodeChallengeLink,
  isChallengeGameId,
  type ChallengeBoardConfig,
  type ChallengeGameId,
  type ChallengeLinkPayload,
} from '../../src/share/challenge-link';

/**
 * One recording stand-in per 2D scene.
 *
 * The aggregate cases mount through the real game modules, so each game builds
 * its real engine; replacing only the scene keeps the JS engine under test
 * without a canvas or WebGL renderer, the same seam the per-game
 * challenge-start tests use. The DOM games expose their state through the
 * existing `?debug=1` `window.__playground` seam instead.
 */
const sceneHarness = vi.hoisted(() => ({
  snake: [] as SnakeEngine[],
  snakeCallbacks: [] as Array<{ onStep?: (result: StepResult) => void }>,
  tetris: [] as TetrisEngine[],
  breakout: [] as BreakoutEngine[],
  breakoutCallbacks: [] as Array<{
    onStep?: (result: BreakoutUpdate) => void;
  }>,
  game2048: null as Game2048Snapshot | null,
}));

/** The callbacks a migrated view hands to `createCanvas2D`. */
type FakeCanvas2DConfig = Pick<
  Canvas2DConfig,
  | 'onReady'
  | 'onUpdate'
  | 'onResize'
  | 'onKeyDown'
  | 'onKeyUp'
  | 'onPointerDown'
  | 'onPointerMove'
  | 'onPointerUp'
  | 'onPointerLeave'
>;

/** The subset of `Canvas2DRuntime` the shared game views call. */
type FakeCanvas2DRuntime = Pick<
  Canvas2DRuntime,
  'width' | 'height' | 'time' | 'ready' | 'pause' | 'resume' | 'destroy'
>;

/**
 * Shared Canvas 2D runtime seam.
 *
 * The four shared tests route every 2D game through `createCanvas2D`. The fake
 * records every config callback (a future per-game assertion can drive update /
 * input) and resolves `ready` in the same microtask as `onReady`, the way the
 * real runtime does after its first painted frame. Destroying before that
 * microtask leaves `ready` pending.
 */
const canvasHarness = vi.hoisted(() => ({
  configs: [] as FakeCanvas2DConfig[],
  runtimes: [] as FakeCanvas2DRuntime[],
}));

vi.mock('../../src/games/snake/scene', () => ({
  SnakeScene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(
      engine: SnakeEngine,
      callbacks: {
        onReady?: () => void;
        onStep?: (result: StepResult) => void;
      },
      _reduceMotion = false,
    ) {
      sceneHarness.snake.push(engine);
      sceneHarness.snakeCallbacks.push(callbacks);
      this.onReady = callbacks.onReady;
      callbacks.onReady?.();
    }

    attach(): void {}

    update(): void {}

    resize(): void {}

    keyDown(): void {}

    keyUp(): void {}

    pointerDown(): void {}

    pointerMove(): void {}

    pointerUp(): void {}

    pointerLeave(): void {}

    notifyReady(): void {
      this.onReady?.();
    }

    resetRunState(): void {}

    requestFixedTicks(): void {}

    destroy(): void {}
  },
}));

vi.mock('../../src/games/tetris/scene', () => ({
  TetrisScene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(
      engine: TetrisEngine,
      callbacks: { onReady?: () => void },
    ) {
      sceneHarness.tetris.push(engine);
      this.onReady = callbacks.onReady;
      // The Canvas 2D view still expects its scene to announce the first frame.
      callbacks.onReady?.();
    }

    attach(): void {}

    update(): void {}

    resize(): void {}

    keyDown(): void {}

    keyUp(): void {}

    pointerDown(): void {}

    pointerMove(): void {}

    pointerUp(): void {}

    pointerLeave(): void {}

    notifyReady(): void {
      this.onReady?.();
    }

    resetRunState(): void {}

    flashClear(): void {}

    destroy(): void {}
  },
}));

vi.mock('../../src/games/2048/scene', () => ({
  Game2048Scene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(options: { onReady?: () => void } = {}) {
      this.onReady = options.onReady;
      queueMicrotask(() => this.onReady?.());
    }

    attach(): void {}

    update(): void {}

    resize(): void {}

    keyDown(): void {}

    keyUp(): void {}

    pointerDown(): void {}

    pointerMove(): void {}

    pointerUp(): void {}

    pointerLeave(): void {}

    notifyReady(): void {
      this.onReady?.();
    }

    render(state: Game2048Snapshot): void {
      sceneHarness.game2048 = state;
    }

    destroy(): void {}
  },
}));

vi.mock('../../src/games/breakout/scene', () => ({
  BreakoutScene: class {
    private readonly onReady: (() => void) | undefined;

    constructor(
      engine: BreakoutEngine,
      callbacks: {
        onReady?: () => void;
        onStep?: (result: BreakoutUpdate) => void;
      },
    ) {
      sceneHarness.breakout.push(engine);
      sceneHarness.breakoutCallbacks.push(callbacks);
      this.onReady = callbacks.onReady;
      // The Canvas 2D view still expects its scene to announce the first frame.
      queueMicrotask(() => this.onReady?.());
    }

    attach(): void {}

    update(): void {}

    resize(): void {}

    keyDown(): void {}

    keyUp(): void {}

    pointerDown(): void {}

    pointerMove(): void {}

    pointerUp(): void {}

    pointerLeave(): void {}

    notifyReady(): void {
      this.onReady?.();
    }

    requestFixedSteps(): void {}

    destroy(): void {}
  },
}));

vi.mock('../../src/engine/canvas2d', () => ({
  createCanvas2D: (config: FakeCanvas2DConfig) => {
    let resolveReady: (() => void) | null = null;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const runtime: FakeCanvas2DRuntime = {
      width: 640,
      height: 480,
      time: { now: 0 },
      ready,
      pause: (): void => {},
      resume: (): void => {},
      destroy: (): void => {
        resolveReady = null;
      },
    };
    canvasHarness.configs.push(config);
    canvasHarness.runtimes.push(runtime);
    // `ready` means "the first frame painted pixels": resolve it in the same
    // microtask as onReady, and leave it pending if destroyed first.
    queueMicrotask(() => {
      const resolve = resolveReady;
      if (resolve === null) {
        return;
      }
      resolveReady = null;
      resolve();
      config.onReady?.();
    });
    return runtime;
  },
}));

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHALLENGE_START_SOURCE = join(
  ROOT,
  'src',
  'games',
  'challenge-start.ts',
);

const TIME_LABEL = '2026-12-06 12:00';

/** One complete, plausible challenge per challenge-enabled game. */
const FIXTURES: readonly ChallengeLinkPayload[] = [
  {
    gameId: 'snake',
    seed: 0x1234abcd,
    config: { difficulty: 'normal' },
    card: {
      gameId: 'snake',
      gameTitle: '贪食蛇',
      result: 'won',
      primaryNumber: 120,
      secondaryNumbers: [4, 132],
      timeLabel: TIME_LABEL,
      accent: '#a3e635',
    },
  },
  {
    gameId: 'tetris',
    seed: 0x0badf00d,
    config: { difficulty: 'hard' },
    card: {
      gameId: 'tetris',
      gameTitle: '俄罗斯方块',
      result: 'lost',
      primaryNumber: 2400,
      secondaryNumbers: [12, 2],
      timeLabel: TIME_LABEL,
      accent: '#c084fc',
    },
  },
  {
    gameId: '2048',
    // Seed 169's first six random values straddle all three tier thresholds
    // (0.05 / 0.1 / 0.2), so easy spawns 2+2, normal 4+2 and hard 4+4+4. That
    // makes the per-tier opening assert the fourChance wiring instead of
    // passing for any threshold.
    seed: 169,
    config: { difficulty: 'easy' },
    card: {
      gameId: '2048',
      gameTitle: '2048',
      result: 'won',
      primaryNumber: 12345,
      secondaryNumbers: [2048, 5],
      timeLabel: TIME_LABEL,
      accent: '#fbbf24',
    },
  },
  {
    gameId: 'breakout',
    seed: 0xdeadbeef,
    config: { difficulty: 'normal' },
    card: {
      gameId: 'breakout',
      gameTitle: '打砖块',
      result: 'lost',
      primaryNumber: 1250,
      secondaryNumbers: [3, 2],
      timeLabel: TIME_LABEL,
      accent: '#22d3ee',
    },
  },
  {
    gameId: 'minesweeper',
    seed: 0x5eed5eed,
    // Deliberately not the 9x9/10 default board: if the start were dropped,
    // the debug fallback would open the default board and the opening
    // assertions below would fail instead of matching by accident.
    config: {
      board: { rows: 6, cols: 7, mines: 8, firstClickSafe: true },
    },
    card: {
      gameId: 'minesweeper',
      gameTitle: '扫雷',
      result: 'won',
      primaryNumber: 42.5,
      secondaryNumbers: [10, 81, 0],
      timeLabel: TIME_LABEL,
      accent: '#f472b6',
    },
  },
  {
    gameId: 'zhen-sha',
    seed: 0x7f7f7f7f,
    config: { difficulty: 'hard' },
    card: {
      gameId: 'zhen-sha',
      gameTitle: '镇煞',
      result: 'ended',
      primaryNumber: 7,
      secondaryNumbers: [42, 0.5, 3],
      timeLabel: TIME_LABEL,
      accent: '#f6c453',
    },
  },
];

/** The one fixture for a game, so tests never index the array unchecked. */
function fixtureFor(gameId: ChallengeGameId): ChallengeLinkPayload {
  const fixture = FIXTURES.find(
    (challenge) => challenge.gameId === gameId,
  );
  if (fixture === undefined) {
    throw new Error(`missing challenge fixture for ${gameId}`);
  }
  return fixture;
}

/** The hash a game link would carry for one encoded code. */
function hashFor(gameId: string, code: string): string {
  return `#/games/${gameId}?${CHALLENGE_QUERY_PARAM}=${code}`;
}

/** Encode arbitrary JSON the way a hostile or stale link could. */
function codeFor(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

describe('challenge start parsing', () => {
  it('covers every challenge-enabled game exactly once', () => {
    expect(FIXTURES.map((fixture) => fixture.gameId).sort()).toEqual(
      [...CHALLENGE_GAME_IDS].sort(),
    );
    expect(FIXTURES).toHaveLength(CHALLENGE_GAME_IDS.length);
  });

  it('parses a valid code for every game into seed and config only', () => {
    for (const fixture of FIXTURES) {
      const code = encodeChallengeLink(fixture);
      const start = parseChallengeStart(
        hashFor(fixture.gameId, code),
        fixture.gameId,
      );

      // Exact-object equality also rejects an extra key such as the report
      // card, which belongs to the settlement screen rather than the opening.
      expect(start).toEqual({
        seed: fixture.seed,
        config: fixture.config,
      });
    }
  });

  it('reads the code beside other query parameters and without a leading #', () => {
    for (const fixture of FIXTURES) {
      const code = encodeChallengeLink(fixture);
      const expected = { seed: fixture.seed, config: fixture.config };

      expect(
        parseChallengeStart(
          `#/games/${fixture.gameId}?debug=1&${CHALLENGE_QUERY_PARAM}=${code}`,
          fixture.gameId,
        ),
      ).toEqual(expected);
      expect(
        parseChallengeStart(
          `/games/${fixture.gameId}?${CHALLENGE_QUERY_PARAM}=${code}&debug=1`,
          fixture.gameId,
        ),
      ).toEqual(expected);
    }
  });

  it('parses the canonical href the share codec builds', () => {
    for (const fixture of FIXTURES) {
      const code = encodeChallengeLink(fixture);
      const href = challengeHref(fixture.gameId, code);

      // Tie the parser's parameter name to the one production links use.
      expect(href).toContain(`?${CHALLENGE_QUERY_PARAM}=`);
      expect(parseChallengeStart(href, fixture.gameId)).toEqual({
        seed: fixture.seed,
        config: fixture.config,
      });
    }
  });

  it('returns a fresh start value on every call', () => {
    const fixture = fixtureFor('snake');
    const hash = hashFor(fixture.gameId, encodeChallengeLink(fixture));

    const first = parseChallengeStart(hash, fixture.gameId);
    const second = parseChallengeStart(hash, fixture.gameId);

    expect(second).toEqual(first);
    expect(second).not.toBe(first);
  });

  it('accepts the seed range endpoints', () => {
    for (const seed of [0, CHALLENGE_MAX_SEED]) {
      const fixture = { ...fixtureFor('snake'), seed };
      expect(
        parseChallengeStart(
          hashFor(fixture.gameId, encodeChallengeLink(fixture)),
          fixture.gameId,
        ),
      ).toEqual({ seed, config: fixture.config });
    }
  });
});

describe('challenge start fallbacks', () => {
  it('returns null when the challenge parameter is absent or empty', () => {
    const cases = [
      '',
      '#',
      '#/',
      '#/games/snake',
      '#/games/snake?debug=1',
      '#/games/snake?challenge',
      '#/games/snake?challenge=',
      '#/games/snake?other=value',
    ];

    for (const hash of cases) {
      expect(parseChallengeStart(hash, 'snake')).toBeNull();
    }
  });

  it('uses the first challenge parameter when the query repeats it', () => {
    const fixture = fixtureFor('snake');
    const code = encodeChallengeLink(fixture);

    expect(
      parseChallengeStart(`#/games/snake?challenge=&challenge=${code}`, 'snake'),
    ).toBeNull();
    expect(
      parseChallengeStart(`#/games/snake?challenge=${code}&challenge=`, 'snake'),
    ).toEqual({ seed: fixture.seed, config: fixture.config });
  });

  it('returns null for an undecodable or malformed code', () => {
    const cases = [
      'not-a-code',
      '%2F',
      'e30',
      'e30=',
      'a'.repeat(CHALLENGE_LINK_MAX_CODE_LENGTH + 1),
      encodeChallengeLink(fixtureFor('snake')).slice(0, -1),
    ];

    for (const code of cases) {
      expect(parseChallengeStart(hashFor('snake', code), 'snake')).toBeNull();
    }
  });

  it('returns null when the code targets another game', () => {
    for (const fixture of FIXTURES) {
      const code = encodeChallengeLink(fixture);
      for (const gameId of CHALLENGE_GAME_IDS) {
        if (gameId === fixture.gameId) {
          continue;
        }
        expect(parseChallengeStart(hashFor(gameId, code), gameId)).toBeNull();
      }
    }
  });

  it('returns null when the requested route is not a challenge-enabled game', () => {
    const code = encodeChallengeLink(fixtureFor('snake'));

    for (const gameId of ['blank', 'unknown-game', '']) {
      expect(parseChallengeStart(hashFor(gameId, code), gameId)).toBeNull();
    }
  });

  it('returns null for a payload that names a non-challenge game', () => {
    const blankCode = codeFor({
      version: CHALLENGE_LINK_VERSION,
      gameId: 'blank',
    });

    expect(parseChallengeStart(hashFor('blank', blankCode), 'blank')).toBeNull();
    expect(parseChallengeStart(hashFor('snake', blankCode), 'snake')).toBeNull();
  });
});

describe('challenge route three states', () => {
  it('reports none when the hash carries no challenge parameter', () => {
    const cases = [
      '',
      '#',
      '#/',
      '#/games/snake',
      '#/games/snake?debug=1',
      '#/games/blank',
      '#/games/snake?other=value',
    ];

    for (const hash of cases) {
      const route: ChallengeRoute = parseChallengeRoute(hash, 'snake');
      expect(route).toEqual({ status: 'none' });
    }

    // A non-challenge route without the parameter is still `none`: the shell
    // must not show the "challenge unavailable" notice for an ordinary route.
    expect(parseChallengeRoute('#/games/blank', 'blank')).toEqual({
      status: 'none',
    });
  });

  it('reports valid with seed, config and the friend card for every game', () => {
    for (const fixture of FIXTURES) {
      const route = parseChallengeRoute(
        hashFor(fixture.gameId, encodeChallengeLink(fixture)),
        fixture.gameId,
      );

      expect(route).toEqual({
        status: 'valid',
        seed: fixture.seed,
        config: fixture.config,
        challenge: { card: fixture.card },
      });
      if (route.status === 'valid') {
        expect(route.challenge.card).toEqual(fixture.card);
        // Valid routes are hand-off ready: the extra `status` field does not
        // stop the shell from treating the result as a `GameStart`.
        const mountStart: GameStart = route;
        expect(mountStart.challenge?.card).toEqual(fixture.card);
      }
    }
  });

  it('reports invalid for an empty challenge value', () => {
    const cases = [
      '#/games/snake?challenge',
      '#/games/snake?challenge=',
      '#/games/snake?debug=1&challenge=',
    ];

    for (const hash of cases) {
      expect(parseChallengeRoute(hash, 'snake')).toEqual({
        status: 'invalid',
        reason: 'empty-code',
      });
    }
  });

  it('reports invalid for a corrupt code', () => {
    const code = encodeChallengeLink(fixtureFor('snake'));
    const cases = [
      'not-a-code',
      '%2F',
      'e30',
      'e30=',
      'a'.repeat(CHALLENGE_LINK_MAX_CODE_LENGTH + 1),
      code.slice(0, -1),
    ];

    for (const broken of cases) {
      expect(parseChallengeRoute(hashFor('snake', broken), 'snake')).toEqual({
        status: 'invalid',
        reason: 'malformed-code',
      });
    }
  });

  it('reports invalid when the payload targets another game', () => {
    const code = encodeChallengeLink(fixtureFor('snake'));

    expect(parseChallengeRoute(hashFor('tetris', code), 'tetris')).toEqual({
      status: 'invalid',
      reason: 'game-mismatch',
    });
  });

  it('reports invalid when the route game is outside the six challenge games', () => {
    const code = encodeChallengeLink(fixtureFor('snake'));

    for (const gameId of ['blank', 'unknown-game', '']) {
      expect(parseChallengeRoute(hashFor(gameId, code), gameId)).toEqual({
        status: 'invalid',
        reason: 'unsupported-game',
      });
    }
  });

  it('reports invalid when the payload names a game outside the six', () => {
    const blankCode = codeFor({
      version: CHALLENGE_LINK_VERSION,
      gameId: 'blank',
    });

    expect(parseChallengeRoute(hashFor('snake', blankCode), 'snake')).toEqual({
      status: 'invalid',
      reason: 'unsupported-game',
    });
  });

  it('reports invalid when the payload names a game the codec does not know', () => {
    // `unknown-game` is a distinct codec error from `unsupported-game`;
    // both mean "this game cannot be challenged" to the route layer.
    const unknownCode = codeFor({
      version: CHALLENGE_LINK_VERSION,
      gameId: 'not-a-game',
    });

    // Pin the codec error first, so the route assertion below cannot pass
    // through the `unsupported-game` arm if the codec reclassifies this id.
    expect(decodeChallengeLink(unknownCode)).toMatchObject({
      ok: false,
      code: 'unknown-game',
    });
    expect(parseChallengeRoute(hashFor('snake', unknownCode), 'snake')).toEqual({
      status: 'invalid',
      reason: 'unsupported-game',
    });
  });

  it('reads the first challenge parameter, matching the wrapper tests', () => {
    const fixture = fixtureFor('snake');
    const code = encodeChallengeLink(fixture);

    expect(
      parseChallengeRoute(`#/games/snake?challenge=&challenge=${code}`, 'snake'),
    ).toEqual({ status: 'invalid', reason: 'empty-code' });
    expect(
      parseChallengeRoute(`#/games/snake?challenge=${code}&challenge=`, 'snake'),
    ).toEqual({
      status: 'valid',
      seed: fixture.seed,
      config: fixture.config,
      challenge: { card: fixture.card },
    });
  });

  it('keeps parseChallengeStart as a valid-only wrapper that drops the card', () => {
    const fixture = fixtureFor('snake');
    const hash = hashFor(fixture.gameId, encodeChallengeLink(fixture));
    const start = parseChallengeStart(hash, fixture.gameId);

    // Exact equality also proves the compatibility wrapper did not start
    // handing the new friend card to callers that assert the old shape.
    expect(start).toEqual({ seed: fixture.seed, config: fixture.config });
    expect(start).not.toHaveProperty('challenge');

    expect(parseChallengeStart('#/games/snake', 'snake')).toBeNull();
    expect(parseChallengeStart('#/games/snake?challenge=', 'snake')).toBeNull();
    expect(parseChallengeStart(hashFor('tetris', encodeChallengeLink(fixture)), 'tetris')).toBeNull();
  });
});

describe('challenge start contract', () => {
  it('composes with the mount start contract', () => {
    const start: ChallengeStart = {
      seed: 7,
      config: { difficulty: 'hard' },
    };
    const mountStart: GameStart = start;

    expect(mountStart).toEqual({ seed: 7, config: { difficulty: 'hard' } });
  });

  it('exports the documented query parameter', () => {
    expect(CHALLENGE_QUERY_PARAM).toBe('challenge');
  });
});

describe('challenge start source purity', () => {
  const source = readFileSync(CHALLENGE_START_SOURCE, 'utf8');
  /** Source with comments removed, so prose cannot satisfy a check either. */
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

  it('does not read the page, the clock, storage or the network', () => {
    const forbidden = [
      /\bdocument\b/,
      /\bwindow\b/,
      /\bfetch\b/,
      /\bDate\b/,
      /\bperformance\b/,
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bindexedDB\b/,
      /\bnavigator\b/,
      /\bXMLHttpRequest\b/,
      /\bMath\s*\.\s*random\b/,
      /\bcrypto\b/,
      /\bprocess\b/,
      /\bIntl\b/,
      /\batob\b/,
      /\bbtoa\b/,
    ];

    for (const pattern of forbidden) {
      expect(code).not.toMatch(pattern);
    }
  });

  it('imports only the mount types and the shared challenge codec', () => {
    const specifiers = [...code.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (match) => match[1],
    );

    expect(specifiers.sort()).toEqual([
      '../core/game',
      '../share/challenge-link',
    ]);
    expect(code).toMatch(
      /import\s+type\s+\{[^}]*\bGameStart\b[^}]*\}\s+from\s+'\.\.\/core\/game'/,
    );
    expect(code).toMatch(
      /import\s+type\s+\{[^}]*\bGameStartChallenge\b[^}]*\}\s+from\s+'\.\.\/core\/game'/,
    );
    expect(code).not.toMatch(/\bimport\s*\(/);
  });
});

/**
 * Aggregate challenge-start harness.
 *
 * The cases below mount every challenge-enabled registry game through its real
 * `GameModule.mount` entry point. The four 2D scenes are replaced with the
 * recording stand-ins declared at the top of this file; the two DOM games use
 * the existing `?debug=1` `window.__playground` seam. Each opening mounts, plays
 * the smallest deterministic action that exposes the seeded state, snapshots
 * that pure state and tears the round down again.
 */

/** How an ordinary (non-challenge) opening of one game draws its start. */
type OrdinaryRandom = 'clock+random' | 'random' | 'none';

interface ChallengeOpening {
  readonly start: ChallengeStart | null;
  readonly snapshot: unknown;
}

interface GameHarness {
  readonly gameId: ChallengeGameId;
  readonly game: GameModule;
  /** Add the existing debug observation seam where the DOM game needs one. */
  readonly observe: (hash: string) => string;
  /** Draw the opening randomness that the ordinary entry would draw. */
  readonly play: (root: HTMLElement) => void;
  /** Read the pure opening state after {@link play}. */
  readonly capture: (root: HTMLElement) => unknown;
  /**
   * Assert the captured opening came from the fixture rather than a default.
   *
   * Only minesweeper and zhen-sha need this: their ordinary fallback opening
   * is deterministic, so dropping the start would leave two equal snapshots.
   * The other four games draw from `Math.random` when the start is dropped, so
   * their snapshot equality already falsifies that regression.
   */
  readonly assertStart?: (
    snapshot: unknown,
    fixture: ChallengeLinkPayload,
  ) => void;
  readonly ordinaryRandom: OrdinaryRandom;
}

class MemoryStore implements KeyValueStore {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

function createServices(store: MemoryStore = new MemoryStore()): GameServices {
  const storage = new StorageService(store);
  return { storage, audio: new AudioService(storage), reduceMotion: true };
}

/** Look one challenge game up in the static registry, never a direct import. */
function registryGame(gameId: ChallengeGameId): GameModule {
  const game = games.find((candidate) => candidate.meta.id === gameId);
  if (game === undefined) {
    throw new Error(`the registry is missing challenge game ${gameId}`);
  }
  return game;
}

/** Append the existing state-observation seam to a hash route. */
function debugSeamHash(hash: string): string {
  return `${hash}${hash.includes('?') ? '&' : '?'}debug=1`;
}

function lastEngine<T>(engines: readonly T[], gameId: string): T {
  const engine = engines.at(-1);
  if (engine === undefined) {
    throw new Error(`${gameId} should construct one engine`);
  }
  return engine;
}

function clickButton(root: HTMLElement, selector: string): void {
  const button = root.querySelector<HTMLButtonElement>(selector);
  if (button === null) {
    throw new Error(`expected the control ${selector}`);
  }
  button.click();
}

interface DebugApi {
  readonly getState: () => unknown;
}

function debugApi(): DebugApi {
  const api = (window as unknown as { __playground?: DebugApi }).__playground;
  if (api === undefined) {
    throw new Error('expected the ?debug=1 state seam');
  }
  return api;
}

/** The deterministic part of a minesweeper snapshot; elapsed time is a clock. */
function minesweeperPureState(state: MinesweeperSnapshot): unknown {
  return {
    rows: state.rows,
    cols: state.cols,
    mineCount: state.mineCount,
    flaggedCount: state.flaggedCount,
    remainingMines: state.remainingMines,
    status: state.status,
    explodedCell: state.explodedCell,
    board: state.board,
  };
}

/** The custom board a fixture carries when a game's default is ambiguous. */
function fixtureBoard(fixture: ChallengeLinkPayload): ChallengeBoardConfig {
  if (!('board' in fixture.config)) {
    throw new Error(`${fixture.gameId} fixture must carry a custom board`);
  }
  return fixture.config.board;
}

const HARNESSES: readonly GameHarness[] = [
  {
    gameId: 'snake',
    game: registryGame('snake'),
    observe: (hash) => hash,
    play: () => {},
    capture: () => lastEngine(sceneHarness.snake, 'snake').state,
    ordinaryRandom: 'clock+random',
  },
  {
    gameId: 'tetris',
    game: registryGame('tetris'),
    observe: (hash) => hash,
    play: () => {},
    capture: () => lastEngine(sceneHarness.tetris, 'tetris').state,
    ordinaryRandom: 'clock+random',
  },
  {
    gameId: '2048',
    game: registryGame('2048'),
    observe: (hash) => hash,
    play: () => {},
    capture: () => {
      const snapshot = sceneHarness.game2048;
      if (snapshot === null) {
        throw new Error('2048 should paint its opening snapshot');
      }
      return snapshot;
    },
    ordinaryRandom: 'clock+random',
  },
  {
    gameId: 'breakout',
    game: registryGame('breakout'),
    observe: (hash) => hash,
    play: (root) =>
      clickButton(root, '[data-testid="overlay"] [data-action="primary"]'),
    capture: () => lastEngine(sceneHarness.breakout, 'breakout').state,
    ordinaryRandom: 'random',
  },
  {
    gameId: 'minesweeper',
    game: registryGame('minesweeper'),
    observe: debugSeamHash,
    play: (root) => clickButton(root, '[data-testid="cell-3-3"]'),
    capture: () =>
      minesweeperPureState(debugApi().getState() as MinesweeperSnapshot),
    assertStart: (snapshot, fixture) => {
      const board = fixtureBoard(fixture);
      expect(snapshot).toMatchObject({
        rows: board.rows,
        cols: board.cols,
        mineCount: board.mines,
      });
    },
    ordinaryRandom: 'random',
  },
  {
    gameId: 'zhen-sha',
    game: registryGame('zhen-sha'),
    observe: debugSeamHash,
    play: () => {},
    capture: () => debugApi().getState(),
    assertStart: (snapshot, fixture) => {
      // Zhen Sha has no random rules, so its pinned debug seed is the only
      // evidence that the challenge start reached the view.
      expect(snapshot).toMatchObject({ seed: fixture.seed });
    },
    ordinaryRandom: 'none',
  },
];

/** Mount a hash route exactly like the route layer: parse, then mount. */
async function openFromHash(
  harness: GameHarness,
  rawHash: string,
): Promise<ChallengeOpening> {
  const hash = harness.observe(rawHash);
  window.location.hash = hash;
  const start = parseChallengeStart(hash, harness.gameId);
  const root = document.createElement('div');
  document.body.append(root);
  let handle: GameHandle | undefined;
  try {
    handle = await harness.game.mount(
      root,
      createServices(),
      new AbortController().signal,
      start ?? undefined,
    );
    harness.play(root);
    return { start, snapshot: harness.capture(root) };
  } finally {
    handle?.destroy();
    root.remove();
  }
}

/** Mount the ordinary route without any challenge start and play one action. */
async function mountOrdinary(
  harness: GameHarness,
  hash: string,
): Promise<void> {
  window.location.hash = hash;
  const root = document.createElement('div');
  document.body.append(root);
  let handle: GameHandle | undefined;
  try {
    handle = await harness.game.mount(
      root,
      createServices(),
      new AbortController().signal,
    );
    harness.play(root);
  } finally {
    handle?.destroy();
    root.remove();
  }
}

const ORIGINAL_GET_CONTEXT = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);

/** jsdom has no 2D canvas; zhen-sha only paints, so absorb draw calls. */
function noopContext(): CanvasRenderingContext2D {
  const values: Record<string, unknown> = {};
  return new Proxy(values, {
    get(target, property): unknown {
      if (!(property in target)) {
        target[property as string] = (): void => {};
      }
      return target[property as string];
    },
    set(target, property, value): boolean {
      target[property as string] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

type SharedDifficulty = 'easy' | 'normal' | 'hard';
type SharedDifficultyGameId = 'snake' | 'tetris' | '2048' | 'breakout';

const SHARED_DIFFICULTY_GAME_IDS: readonly SharedDifficultyGameId[] = [
  'snake',
  'tetris',
  '2048',
  'breakout',
];

interface OpenedDifficultyGame {
  readonly gameId: SharedDifficultyGameId;
  readonly root: HTMLElement;
  readonly handle: GameHandle;
  readonly store: MemoryStore;
  readonly start: ChallengeStart | null;
}

const openedDifficultyGames: OpenedDifficultyGame[] = [];

function fixtureWithDifficulty(
  gameId: SharedDifficultyGameId,
  difficulty: SharedDifficulty,
): ChallengeLinkPayload {
  return { ...fixtureFor(gameId), config: { difficulty } };
}

function difficultyStorageKey(gameId: SharedDifficultyGameId): string {
  return `playground:v1:${gameId}.difficulty`;
}

async function openDifficultyGame(
  gameId: SharedDifficultyGameId,
  rawHash: string,
  store: MemoryStore = new MemoryStore(),
): Promise<OpenedDifficultyGame> {
  window.location.hash = rawHash;
  const start = parseChallengeStart(rawHash, gameId);
  const root = document.createElement('div');
  document.body.append(root);
  const handle = await registryGame(gameId).mount(
    root,
    createServices(store),
    new AbortController().signal,
    start ?? undefined,
  );
  const opened: OpenedDifficultyGame = { gameId, root, handle, store, start };
  openedDifficultyGames.push(opened);
  return opened;
}

function closeDifficultyGame(opened: OpenedDifficultyGame): void {
  const index = openedDifficultyGames.indexOf(opened);
  if (index < 0) {
    return;
  }
  openedDifficultyGames.splice(index, 1);
  opened.handle.destroy();
  opened.root.remove();
}

function closeAllDifficultyGames(): void {
  for (const opened of openedDifficultyGames.splice(0)) {
    opened.handle.destroy();
    opened.root.remove();
  }
}

function requiredButton(
  root: HTMLElement,
  selector: string,
): HTMLButtonElement {
  const button = root.querySelector<HTMLButtonElement>(selector);
  if (button === null) {
    throw new Error(`expected the control ${selector}`);
  }
  return button;
}

function primaryButtonIn(root: HTMLElement): HTMLButtonElement {
  return requiredButton(root, '[data-testid="overlay"] [data-action="primary"]');
}

function restartButtonIn(
  gameId: SharedDifficultyGameId,
  root: HTMLElement,
): HTMLButtonElement {
  return requiredButton(
    root,
    gameId === 'snake'
      ? '[data-action="restart"]'
      : '[data-testid="restart-button"]',
  );
}

function difficultyButtonIn(
  root: HTMLElement,
  tier: SharedDifficulty,
): HTMLButtonElement {
  return requiredButton(
    root,
    `[data-testid="difficulty-selector"] [data-difficulty="${tier}"]`,
  );
}

function pressedDifficultyTiers(root: HTMLElement): string[] {
  return Array.from(
    root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="difficulty-selector"] button[data-difficulty]',
    ),
  )
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.dataset.difficulty ?? '');
}

function gameStatusAttribute(
  gameId: SharedDifficultyGameId,
  root: HTMLElement,
): string | null {
  return (
    root.querySelector<HTMLElement>(`[data-testid="${gameId}-game"]`)
      ?.dataset.status ?? null
  );
}

function expectRoundInProgress(
  gameId: SharedDifficultyGameId,
  root: HTMLElement,
): void {
  expect(gameStatusAttribute(gameId, root)).toBe(
    gameId === '2048' ? 'playing' : 'running',
  );
}

function expectEngineMatchesTier(
  gameId: SharedDifficultyGameId,
  tier: SharedDifficulty,
  seed?: number,
): void {
  switch (gameId) {
    case 'snake': {
      const config = SNAKE_DIFFICULTY_CONFIGS[tier];
      const state = lastEngine(sceneHarness.snake, 'snake').state;
      expect(state.width).toBe(config.width);
      expect(state.height).toBe(config.height);
      expect(state.snake).toHaveLength(config.initialLength);
      expect(state.baseStepMs).toBe(config.initialStepMs);
      expect(state.stepMs).toBe(config.initialStepMs);
      break;
    }
    case 'tetris': {
      const config = TETRIS_DIFFICULTY_CONFIGS[tier];
      const state = lastEngine(sceneHarness.tetris, 'tetris').state;
      expect(state.width).toBe(config.width);
      expect(state.height).toBe(config.height);
      expect(state.gravityMs).toBe(config.initialGravityMs);
      break;
    }
    case '2048': {
      const config = GAME_2048_DIFFICULTY_CONFIGS[tier];
      const snapshot = sceneHarness.game2048;
      if (snapshot === null) {
        throw new Error('2048 should paint its opening snapshot');
      }
      const tileCount = snapshot.board
        .flat()
        .filter((value) => value !== null).length;
      expect(tileCount).toBe(config.initialTiles);
      if (seed !== undefined) {
        const reference = new Game2048Engine({
          fourChance: config.fourChance,
          initialTiles: config.initialTiles,
          rng: createSeededRng(seed),
        }).state;
        expect(snapshot).toEqual(reference);
      }
      break;
    }
    case 'breakout': {
      const config = BREAKOUT_DIFFICULTY_CONFIGS[tier];
      const state = lastEngine(sceneHarness.breakout, 'breakout').state;
      expect(state.lives).toBe(config.lives);
      expect(state.paddle.width).toBe(config.paddleWidth);
      expect(state.ballSpeed).toBe(config.ballSpeed);
      break;
    }
  }
}

const FULL_TETRIS_BOARD = Array.from(
  { length: 20 },
  () => 'I'.repeat(10),
).join('/');
const STUCK_2048_BOARD = '2,2,16,8/8,4,2,16/4,8,16,2/16,2,4,8';

function completionHash(gameId: SharedDifficultyGameId, code: string): string {
  const link = challengeHref(gameId, code);
  switch (gameId) {
    case 'tetris':
      return `${link}&debug=1&board=${FULL_TETRIS_BOARD}`;
    case '2048':
      return `${link}&debug=1&board=${STUCK_2048_BOARD}`;
    case 'breakout':
      return `${link}&debug=1&lives=1&ball=240,700,0,600`;
    default:
      return link;
  }
}

function finishOpenedRound(opened: OpenedDifficultyGame): void {
  const { gameId, root } = opened;
  if (gameId === 'snake') {
    primaryButtonIn(root).click();
    const engine = lastEngine(sceneHarness.snake, 'snake');
    const callbacks = sceneHarness.snakeCallbacks.at(-1);
    if (callbacks?.onStep === undefined) {
      throw new Error('the snake scene should expose its step callback');
    }
    engine.turn('up');
    for (
      let step = 0;
      step < 100 && engine.currentStatus === 'running';
      step += 1
    ) {
      callbacks.onStep(engine.step());
    }
    expect(engine.currentStatus).toBe('gameover');
    return;
  }
  if (gameId === 'tetris') {
    expect(gameStatusAttribute('tetris', root)).toBe('gameover');
    return;
  }
  if (gameId === '2048') {
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        code: 'ArrowLeft',
        key: 'ArrowLeft',
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(gameStatusAttribute('2048', root)).toBe('gameover');
    return;
  }
  const engine = lastEngine(sceneHarness.breakout, 'breakout');
  const callbacks = sceneHarness.breakoutCallbacks.at(-1);
  if (callbacks?.onStep === undefined) {
    throw new Error('the breakout scene should expose its step callback');
  }
  for (
    let step = 0;
    step < 2_000 && engine.currentStatus !== 'gameover';
    step += 1
  ) {
    callbacks.onStep(engine.update(1000 / 120));
  }
  expect(engine.currentStatus).toBe('gameover');
}

function decodeChallengeSettlement(
  root: HTMLElement,
): Extract<ReturnType<typeof decodeChallengeLink>, { ok: true }> {
  const actions = Array.from(
    root.querySelectorAll<HTMLElement>('[data-testid="challenge-action"]'),
  );
  expect(actions).toHaveLength(1);
  const input = actions[0]?.querySelector<HTMLInputElement>(
    '[data-testid="challenge-link-input"]',
  );
  expect(input).not.toBeNull();
  const url = new URL(input?.value ?? '');
  const queryIndex = url.hash.indexOf('?');
  const query = queryIndex >= 0 ? url.hash.slice(queryIndex + 1) : '';
  const code = new URLSearchParams(query).get(CHALLENGE_QUERY_PARAM);
  expect(code).not.toBeNull();
  const decoded = decodeChallengeLink(code ?? '');
  expect(decoded.ok).toBe(true);
  if (!decoded.ok) {
    throw new Error(decoded.message);
  }
  return decoded;
}

beforeEach(() => {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value: (): CanvasRenderingContext2D => noopContext(),
  });
  vi.stubGlobal('requestAnimationFrame', (): number => 1);
  vi.stubGlobal('cancelAnimationFrame', (): void => {});
  sceneHarness.snake.length = 0;
  sceneHarness.snakeCallbacks.length = 0;
  sceneHarness.tetris.length = 0;
  sceneHarness.breakout.length = 0;
  sceneHarness.breakoutCallbacks.length = 0;
  sceneHarness.game2048 = null;
  window.location.hash = '';
});

afterEach(() => {
  closeAllDifficultyGames();
  document.body.replaceChildren();
  window.location.hash = '';
  delete (window as unknown as { __playground?: unknown }).__playground;
  sceneHarness.snake.length = 0;
  sceneHarness.snakeCallbacks.length = 0;
  sceneHarness.tetris.length = 0;
  sceneHarness.breakout.length = 0;
  sceneHarness.breakoutCallbacks.length = 0;
  sceneHarness.game2048 = null;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  if (ORIGINAL_GET_CONTEXT === undefined) {
    Reflect.deleteProperty(HTMLCanvasElement.prototype, 'getContext');
  } else {
    Object.defineProperty(
      HTMLCanvasElement.prototype,
      'getContext',
      ORIGINAL_GET_CONTEXT,
    );
  }
});

describe('aggregate challenge start across the registry', () => {
  it('covers every challenge-enabled registry game exactly once', () => {
    const registered = games
      .filter((game) => isChallengeGameId(game.meta.id))
      .map((game) => game.meta.id)
      .sort();

    expect(registered).toEqual([...CHALLENGE_GAME_IDS].sort());
    expect(registered).toHaveLength(6);
    expect(HARNESSES.map((harness) => harness.gameId).sort()).toEqual(
      registered,
    );
    expect(new Set(HARNESSES.map((harness) => harness.gameId)).size).toBe(
      HARNESSES.length,
    );
  });

  for (const harness of HARNESSES) {
    it(`opens ${harness.gameId} twice from one fixed challenge start`, async () => {
      const fixture = fixtureFor(harness.gameId);
      const hash = challengeHref(
        harness.gameId,
        encodeChallengeLink(fixture),
      );
      const random = vi.spyOn(Math, 'random');

      const first = await openFromHash(harness, hash);
      const second = await openFromHash(harness, hash);

      // The route parser handed the mount the fixture's seed and config.
      expect(first.start).toEqual({
        seed: fixture.seed,
        config: fixture.config,
      });
      expect(second.start).toEqual(first.start);
      // Two fresh pure snapshots, but the same opening.
      expect(second.snapshot).toEqual(first.snapshot);
      expect(second.snapshot).not.toBe(first.snapshot);
      // The captured state proves the fixture reached this game, not only
      // that two equal defaults happen to match.
      harness.assertStart?.(first.snapshot, fixture);
      // A challenge start replaces the per-mount random source entirely.
      expect(random).not.toHaveBeenCalled();
    });

    it(`falls back to the ordinary ${harness.gameId} opening for a missing or invalid challenge`, async () => {
      // Pin the ordinary opening's random sources so the three fallback
      // mounts are comparable and the equality below is not luck.
      vi.spyOn(Math, 'random').mockReturnValue(0.25);
      vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);

      const base = `#/games/${harness.gameId}`;
      const ordinary = await openFromHash(harness, base);
      const invalid = await openFromHash(
        harness,
        `${base}?challenge=not-a-code`,
      );
      const empty = await openFromHash(harness, `${base}?challenge=`);

      expect(ordinary.start).toBeNull();
      expect(invalid.start).toBeNull();
      expect(empty.start).toBeNull();
      expect(invalid.snapshot).toEqual(ordinary.snapshot);
      expect(empty.snapshot).toEqual(ordinary.snapshot);
    });

    it(`keeps the existing random source for an ordinary ${harness.gameId} entry`, async () => {
      // Outside vitest the debug seam is off unless ?debug=1 is explicit, so
      // this mounts the production ordinary path.
      vi.stubEnv('DEV', false);
      const random = vi.spyOn(Math, 'random').mockReturnValue(0.25);
      const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);

      if (harness.ordinaryRandom === 'none') {
        // Zhen Sha has no random source; its ordinary opening keeps the
        // existing debug seed instead of drawing one.
        const opening = await openFromHash(
          harness,
          `#/games/${harness.gameId}`,
        );
        expect(opening.start).toBeNull();
        expect(opening.snapshot).toMatchObject({
          seed: DEFAULT_DEBUG_SEED,
        });
        expect(random).not.toHaveBeenCalled();
        return;
      }

      await mountOrdinary(harness, `#/games/${harness.gameId}`);

      expect(random).toHaveBeenCalled();
      if (harness.ordinaryRandom === 'clock+random') {
        expect(now).toHaveBeenCalled();
      }
    });
  }
});

describe('shared Canvas 2D scene mocks', () => {
  it('exposes the migrated 2048 and snake scene contract with compatible ready hand-off', async () => {
    const [{ SnakeScene }, { Game2048Scene }] = await Promise.all([
      import('../../src/games/snake/scene'),
      import('../../src/games/2048/scene'),
    ]);
    const migratedMethods = [
      'attach',
      'update',
      'resize',
      'keyDown',
      'keyUp',
      'pointerDown',
      'pointerMove',
      'pointerUp',
      'pointerLeave',
      'notifyReady',
      'destroy',
    ];
    for (const target of [SnakeScene.prototype, Game2048Scene.prototype]) {
      const prototype = target as unknown as Record<string, unknown>;
      for (const method of migratedMethods) {
        expect(typeof prototype[method], method).toBe('function');
      }
    }
    const snakePrototype = SnakeScene.prototype as unknown as Record<string, unknown>;
    expect(typeof snakePrototype.resetRunState).toBe('function');
    expect(typeof snakePrototype.requestFixedTicks).toBe('function');
    expect(
      typeof (Game2048Scene.prototype as unknown as Record<string, unknown>).render,
    ).toBe('function');

    const SnakeSceneCtor = SnakeScene as unknown as new (
      engine: unknown,
      callbacks: { onReady?: () => void },
      reduceMotion?: boolean,
    ) => { notifyReady(): void };
    const snakeReady = vi.fn();
    new SnakeSceneCtor({}, { onReady: snakeReady });
    expect(snakeReady).toHaveBeenCalledTimes(1);
    const snakeNotified = vi.fn();
    const snakeScene = new SnakeSceneCtor({}, { onReady: snakeNotified });
    snakeNotified.mockClear();
    snakeScene.notifyReady();
    expect(snakeNotified).toHaveBeenCalledTimes(1);

    const Game2048SceneCtor = Game2048Scene as unknown as new (options: {
      onReady?: () => void;
    }) => { notifyReady(): void };
    const game2048Ready = vi.fn();
    new Game2048SceneCtor({ onReady: game2048Ready });
    expect(game2048Ready).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(game2048Ready).toHaveBeenCalledTimes(1);
    const game2048Notified = vi.fn();
    const game2048Scene = new Game2048SceneCtor({
      onReady: game2048Notified,
    });
    game2048Scene.notifyReady();
    expect(game2048Notified).toHaveBeenCalledTimes(1);
    await Promise.resolve();
  });
});

describe('shared difficulty tiers across snake, tetris, 2048 and breakout', () => {
  const TIERS: readonly SharedDifficulty[] = ['easy', 'normal', 'hard'];

  for (const gameId of SHARED_DIFFICULTY_GAME_IDS) {
    it(`opens ${gameId} at the link tier from a fresh context for every tier`, async () => {
      for (const tier of TIERS) {
        const payload = fixtureWithDifficulty(gameId, tier);
        const hash = challengeHref(gameId, encodeChallengeLink(payload));
        const opened = await openDifficultyGame(gameId, hash, new MemoryStore());
        expect(opened.start).toEqual({
          seed: payload.seed,
          config: { difficulty: tier },
        });
        expect(pressedDifficultyTiers(opened.root)).toEqual([tier]);
        expectEngineMatchesTier(gameId, tier, payload.seed);
        expect(opened.store.getItem(difficultyStorageKey(gameId))).toBeNull();
        closeDifficultyGame(opened);
      }
    });

    it(`keeps an old normal v1 link opening at normal for ${gameId}`, async () => {
      const fixture = fixtureFor(gameId);
      const legacy = Buffer.from(
        JSON.stringify({
          version: CHALLENGE_LINK_VERSION,
          gameId,
          seed: fixture.seed,
          config: { difficulty: 'normal' },
          card: {
            gameId: fixture.card.gameId,
            gameTitle: fixture.card.gameTitle,
            result: fixture.card.result,
            primaryNumber: fixture.card.primaryNumber,
            secondaryNumbers: [...fixture.card.secondaryNumbers],
            timeLabel: fixture.card.timeLabel,
            accent: fixture.card.accent,
          },
        }),
        'utf8',
      ).toString('base64url');
      const hash = challengeHref(gameId, legacy);
      const opened = await openDifficultyGame(gameId, hash, new MemoryStore());
      expect(opened.start).toEqual({
        seed: fixture.seed,
        config: { difficulty: 'normal' },
      });
      expect(pressedDifficultyTiers(opened.root)).toEqual(['normal']);
      expectEngineMatchesTier(gameId, 'normal', fixture.seed);
    });

    for (const tier of ['easy', 'hard'] as const) {
      it(`keeps ${tier} in the settlement link of a finished ${gameId} round`, async () => {
        const payload = fixtureWithDifficulty(gameId, tier);
        const code = encodeChallengeLink(payload);
        const hash = completionHash(gameId, code);
        const opened = await openDifficultyGame(gameId, hash, new MemoryStore());
        expect(opened.start).toEqual({
          seed: payload.seed,
          config: { difficulty: tier },
        });
        expect(pressedDifficultyTiers(opened.root)).toEqual([tier]);
        finishOpenedRound(opened);
        const decoded = decodeChallengeSettlement(opened.root);
        expect(decoded.gameId).toBe(gameId);
        expect(decoded.seed).toBe(payload.seed);
        expect(decoded.config).toEqual({ difficulty: tier });
      });
    }

    it(`keeps the challenge tier on restart and persists an explicit switch for ${gameId}`, async () => {
      const storageKey = difficultyStorageKey(gameId);
      const store = new MemoryStore();
      store.setItem(storageKey, 'normal');
      const payload = fixtureWithDifficulty(gameId, 'hard');
      const hash = challengeHref(gameId, encodeChallengeLink(payload));
      const opened = await openDifficultyGame(gameId, hash, store);

      expect(opened.start).toEqual({
        seed: payload.seed,
        config: { difficulty: 'hard' },
      });
      expect(pressedDifficultyTiers(opened.root)).toEqual(['hard']);
      expectEngineMatchesTier(gameId, 'hard', payload.seed);
      expect(store.getItem(storageKey)).toBe('normal');

      primaryButtonIn(opened.root).click();
      expectRoundInProgress(gameId, opened.root);

      restartButtonIn(gameId, opened.root).click();
      expect(pressedDifficultyTiers(opened.root)).toEqual(['hard']);
      expectEngineMatchesTier(gameId, 'hard');
      expect(store.getItem(storageKey)).toBe('normal');
      expectRoundInProgress(gameId, opened.root);

      difficultyButtonIn(opened.root, 'easy').click();
      expect(store.getItem(storageKey)).toBe('easy');
      expect(pressedDifficultyTiers(opened.root)).toEqual(['easy']);
      expectEngineMatchesTier(gameId, 'easy');
      if (gameId === '2048') {
        expect(gameStatusAttribute(gameId, opened.root)).toBe('playing');
        expect(sceneHarness.game2048?.score).toBe(0);
      } else {
        expect(gameStatusAttribute(gameId, opened.root)).toBe('ready');
      }
    });
  }
});
