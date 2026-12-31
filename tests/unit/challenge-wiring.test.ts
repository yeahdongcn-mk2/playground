// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CHALLENGE_QUERY_PARAM,
  parseChallengeRoute,
  parseChallengeStart,
} from '../../src/games/challenge-start';
import {
  CHALLENGE_ACTION_LABEL,
  CHALLENGE_COPIED_MESSAGE,
  CHALLENGE_FALLBACK_MESSAGE,
  challengeSettlementUrl,
  createChallengeSettlement,
} from '../../src/games/challenge-settlement';
import {
  CHALLENGE_DIFFICULTIES,
  CHALLENGE_LINK_VERSION,
  challengeHref,
  decodeChallengeLink,
  encodeChallengeLink,
  type ChallengeDifficulty,
  type ChallengeLinkPayload,
} from '../../src/share/challenge-link';
import { parseDifficulty } from '../../src/share/difficulty';
import type { ReportCard } from '../../src/share/report-card';

const SETTLEMENT_SOURCE = readFileSync(
  join(process.cwd(), 'src', 'games', 'challenge-settlement.ts'),
  'utf8',
);

const SETTLEMENT_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'challenge-settlement.css'),
  'utf8',
);

/** Source with comments removed, so prose cannot satisfy a check either. */
const SETTLEMENT_CODE = SETTLEMENT_SOURCE.replace(
  /\/\*[\s\S]*?\*\//g,
  '',
).replace(/(^|[^:])\/\/[^\n]*/g, '$1');

/** Strip comments so prose in a source file cannot satisfy a purity check. */
function stripSourceComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

const LINK_CODE = stripSourceComments(
  readFileSync(join(process.cwd(), 'src', 'share', 'challenge-link.ts'), 'utf8'),
);

const ROUTE_CODE = stripSourceComments(
  readFileSync(
    join(process.cwd(), 'src', 'games', 'challenge-start.ts'),
    'utf8',
  ),
);

/** The four difficulty-enabled games whose settlement links this file wires. */
const WIRED_GAMES = ['snake', 'tetris', '2048', 'breakout'] as const;
type WiredGameId = (typeof WIRED_GAMES)[number];

const WIRED_GAME_TITLES: Readonly<Record<WiredGameId, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
};

const DIFFICULTY_TIERS: readonly ChallengeDifficulty[] = [
  'easy',
  'normal',
  'hard',
];

const BASE_URL = 'https://example.test/arcade/index.html';

const YOUR_CARD: ReportCard = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  result: 'won',
  primaryNumber: 120,
  secondaryNumbers: [4, 132],
  timeLabel: '2026-12-06 12:00',
  accent: '#a3e635',
};

/** Weaker than {@link YOUR_CARD}: snake is higher-is-better, so we win. */
const FRIEND_CARD: ReportCard = {
  ...YOUR_CARD,
  result: 'lost',
  primaryNumber: 90,
  secondaryNumbers: [3, 100],
  timeLabel: '2026-12-06 11:00',
};

const PAYLOAD: ChallengeLinkPayload = {
  gameId: 'snake',
  seed: 0x1234abcd,
  config: { difficulty: 'normal' },
  card: YOUR_CARD,
};

const SETTLEMENT_INPUT = {
  gameId: PAYLOAD.gameId,
  seed: PAYLOAD.seed,
  config: PAYLOAD.config,
  card: PAYLOAD.card,
} as const;

/** Capture the error a call throws, failing the test when it does not throw. */
function captureThrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('Expected the call to throw');
}

function appendSettlement(
  friendCard: ReportCard | null = null,
): ReturnType<typeof createChallengeSettlement> {
  const settlement = createChallengeSettlement(
    friendCard === null ? SETTLEMENT_INPUT : { ...SETTLEMENT_INPUT, friendCard },
    { clipboard: null, baseUrl: BASE_URL },
  );
  document.body.append(settlement.element);
  return settlement;
}

/** The one required child, or a failure naming the missing test id. */
function required<T extends Element = HTMLElement>(
  root: ParentNode,
  testId: string,
): T {
  const element = root.querySelector<T>(`[data-testid="${testId}"]`);
  if (element === null) {
    throw new Error(`missing [data-testid="${testId}"]`);
  }
  return element;
}

function settlementInputFor(
  gameId: WiredGameId,
  difficulty: ChallengeDifficulty,
  seed = 0x1234abcd,
): Parameters<typeof challengeSettlementUrl>[0] {
  return {
    gameId,
    seed,
    config: { difficulty },
    card: {
      gameId,
      gameTitle: WIRED_GAME_TITLES[gameId],
      result: 'won',
      primaryNumber: 120,
      secondaryNumbers: [4, 132],
      timeLabel: '2026-12-06 12:00',
      accent: '#a3e635',
    },
  };
}

/** Encode arbitrary JSON the way a legacy or hostile link could. */
function wireCode(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function wirePayloadFor(
  gameId: WiredGameId,
  config: unknown,
): {
  readonly version: number;
  readonly gameId: WiredGameId;
  readonly seed: number;
  readonly config: unknown;
  readonly card: ReportCard;
} {
  const input = settlementInputFor(gameId, 'normal', 0x0badf00d);
  return {
    version: CHALLENGE_LINK_VERSION,
    gameId,
    seed: input.seed,
    config,
    card: input.card,
  };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('challenge link route', () => {
  it('builds the canonical hash and reads the challenge parameter name', () => {
    const code = encodeChallengeLink(PAYLOAD);
    const href = challengeHref(PAYLOAD.gameId, code);

    expect(href).toBe(`#/games/snake?challenge=${code}`);
    expect(href).toContain(`?${CHALLENGE_QUERY_PARAM}=`);
  });

  it('parses a valid code into the encoded seed, config and friend card', () => {
    const code = encodeChallengeLink(PAYLOAD);
    const route = parseChallengeRoute(
      challengeHref(PAYLOAD.gameId, code),
      PAYLOAD.gameId,
    );

    expect(route).toEqual({
      status: 'valid',
      seed: PAYLOAD.seed,
      config: PAYLOAD.config,
      challenge: { card: PAYLOAD.card },
    });
  });

  it('reports none when the hash has no challenge parameter', () => {
    expect(parseChallengeRoute('#/games/snake', 'snake')).toEqual({
      status: 'none',
    });
    expect(parseChallengeRoute('#/games/snake?debug=1', 'snake')).toEqual({
      status: 'none',
    });
  });

  it('reports invalid for a corrupt code', () => {
    expect(
      parseChallengeRoute(`#/games/snake?challenge=not-a-code`, 'snake'),
    ).toEqual({ status: 'invalid', reason: 'malformed-code' });
    expect(parseChallengeRoute(`#/games/snake?challenge=`, 'snake')).toEqual({
      status: 'invalid',
      reason: 'empty-code',
    });
  });

  it('reports invalid when the payload targets another game', () => {
    const otherPayload: ChallengeLinkPayload = {
      gameId: 'tetris',
      seed: 11,
      config: { difficulty: 'hard' },
      card: { ...YOUR_CARD, gameId: 'tetris', gameTitle: '俄罗斯方块' },
    };
    const code = encodeChallengeLink(otherPayload);

    expect(parseChallengeRoute(`#/games/snake?challenge=${code}`, 'snake')).toEqual(
      { status: 'invalid', reason: 'game-mismatch' },
    );
  });

  it('reports invalid for a game outside the six challenge games', () => {
    const code = encodeChallengeLink(PAYLOAD);

    expect(parseChallengeRoute(`#/games/blank?challenge=${code}`, 'blank')).toEqual(
      { status: 'invalid', reason: 'unsupported-game' },
    );
  });

  it('keeps parseChallengeStart as the old seed/config wrapper', () => {
    const code = encodeChallengeLink(PAYLOAD);
    const hash = challengeHref(PAYLOAD.gameId, code);

    expect(parseChallengeStart(hash, 'snake')).toEqual({
      seed: PAYLOAD.seed,
      config: PAYLOAD.config,
    });
    expect(parseChallengeStart('#/games/snake?challenge=', 'snake')).toBeNull();
  });
});

describe('challenge settlement action', () => {
  it('exposes the stable test ids and a polite live region', () => {
    const settlement = appendSettlement();

    expect(settlement.element.dataset.testid).toBe('challenge-action');
    expect(settlement.button.dataset.testid).toBe('challenge-button');
    expect(settlement.button.textContent).toBe(CHALLENGE_ACTION_LABEL);
    expect(settlement.linkInput.dataset.testid).toBe('challenge-link-input');
    expect(settlement.status.dataset.testid).toBe(
      'challenge-settlement-status',
    );
    expect(settlement.status.getAttribute('role')).toBe('status');
    expect(settlement.status.getAttribute('aria-live')).toBe('polite');
    expect(settlement.compare).toBeNull();
    expect(settlement.element.querySelector('[data-testid="challenge-compare"]')).toBeNull();
  });

  it('builds an absolute link from the encoded challenge payload', () => {
    const settlement = appendSettlement();
    const href = challengeHref(
      PAYLOAD.gameId,
      encodeChallengeLink(PAYLOAD),
    );

    expect(settlement.link).toBe(`${BASE_URL}${href}`);
    expect(settlement.linkInput.value).toBe(settlement.link);
    expect(settlement.link).toContain('#/games/snake?challenge=');
  });

  it('drops any query and hash from the page path', () => {
    const settlement = createChallengeSettlement(SETTLEMENT_INPUT, {
      baseUrl: 'https://example.test/arcade/?debug=1#/games/snake',
    });

    expect(settlement.link).toBe(
      `https://example.test/arcade/${challengeHref(
        PAYLOAD.gameId,
        encodeChallengeLink(PAYLOAD),
      )}`,
    );
  });

  it('builds the link from the document base URI when no baseUrl is given', () => {
    const originalUrl = location.href;
    try {
      window.history.replaceState(
        {},
        '',
        '/arcade/index.html?debug=1#/games/snake',
      );
      // No `baseUrl`: this is the production path a real player takes.
      const settlement = createChallengeSettlement(SETTLEMENT_INPUT, {
        clipboard: null,
      });

      expect(settlement.link).toBe(
        `${location.origin}/arcade/index.html${challengeHref(
          PAYLOAD.gameId,
          encodeChallengeLink(PAYLOAD),
        )}`,
      );
      expect(settlement.link).not.toContain('debug=1');
    } finally {
      window.history.replaceState({}, '', originalUrl);
    }
  });

  it('honours an injected document and throws the shared missing-document Error', () => {
    const customDocument = document.implementation.createHTMLDocument('custom');
    const settlement = createChallengeSettlement(SETTLEMENT_INPUT, {
      document: customDocument,
      clipboard: null,
      baseUrl: BASE_URL,
    });

    expect(settlement.element.ownerDocument).toBe(customDocument);
    expect(settlement.button.ownerDocument).toBe(customDocument);
    expect(settlement.link).toContain(BASE_URL);
    expect(
      challengeSettlementUrl(SETTLEMENT_INPUT, {
        document: customDocument,
        baseUrl: BASE_URL,
      }),
    ).toBe(settlement.link);

    try {
      vi.stubGlobal('document', undefined);
      for (const run of [
        () => challengeSettlementUrl(SETTLEMENT_INPUT),
        () => createChallengeSettlement(SETTLEMENT_INPUT),
      ]) {
        const error = captureThrown(run);
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).constructor).toBe(Error);
        expect((error as Error).message).toBe(
          '发起挑战需要在浏览器文档中创建',
        );
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects a non-Document injected document with the shared TypeError', () => {
    const invalid = { document: {} as unknown as Document };
    for (const run of [
      () => challengeSettlementUrl(SETTLEMENT_INPUT, invalid),
      () => createChallengeSettlement(SETTLEMENT_INPUT, invalid),
    ]) {
      const error = captureThrown(run);
      expect(error).toBeInstanceOf(TypeError);
      expect((error as TypeError).constructor).toBe(TypeError);
      expect((error as TypeError).message).toBe('Expected a Document.');
    }
  });

  it('shows and selects a read-only field when the clipboard is missing', () => {
    const settlement = appendSettlement();

    expect(settlement.linkInput.hidden).toBe(true);
    expect(settlement.linkInput.readOnly).toBe(true);

    settlement.button.click();

    expect(settlement.linkInput.hidden).toBe(false);
    expect(settlement.linkInput.readOnly).toBe(true);
    expect(settlement.linkInput.value).toBe(settlement.link);
    expect(document.activeElement).toBe(settlement.linkInput);
    expect(settlement.linkInput.selectionStart).toBe(0);
    expect(settlement.linkInput.selectionEnd).toBe(settlement.link.length);
    expect(settlement.status.textContent).toBe(CHALLENGE_FALLBACK_MESSAGE);
  });

  it('detects a missing browser clipboard without an injected dependency', () => {
    expect(navigator.clipboard).toBeUndefined();
    const settlement = createChallengeSettlement(SETTLEMENT_INPUT, {
      baseUrl: BASE_URL,
    });
    document.body.append(settlement.element);

    settlement.button.click();

    expect(settlement.linkInput.hidden).toBe(false);
    expect(document.activeElement).toBe(settlement.linkInput);
    expect(settlement.status.textContent).toBe(CHALLENGE_FALLBACK_MESSAGE);
  });

  it('uses the document clipboard when no clipboard is injected', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const previousClipboard = Object.getOwnPropertyDescriptor(
      window.navigator,
      'clipboard',
    );
    try {
      Object.defineProperty(window.navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });
      // The injected option is absent, so this goes through `documentClipboard`
      // like a real browser does instead of the explicit test seam.
      const settlement = createChallengeSettlement(SETTLEMENT_INPUT, {
        baseUrl: BASE_URL,
      });
      document.body.append(settlement.element);

      settlement.button.click();

      await vi.waitFor(() => {
        expect(settlement.status.textContent).toBe(CHALLENGE_COPIED_MESSAGE);
      });
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith(settlement.link);
      expect(settlement.linkInput.hidden).toBe(true);
    } finally {
      if (previousClipboard === undefined) {
        Reflect.deleteProperty(window.navigator, 'clipboard');
      } else {
        Object.defineProperty(window.navigator, 'clipboard', previousClipboard);
      }
    }
  });

  it('falls back to the selected field when the clipboard rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('permission denied'));
    const settlement = createChallengeSettlement(SETTLEMENT_INPUT, {
      clipboard: { writeText },
      baseUrl: BASE_URL,
    });
    document.body.append(settlement.element);

    settlement.button.click();

    await vi.waitFor(() => {
      expect(settlement.linkInput.hidden).toBe(false);
    });
    expect(writeText).toHaveBeenCalledWith(settlement.link);
    expect(settlement.linkInput.value).toBe(settlement.link);
    expect(document.activeElement).toBe(settlement.linkInput);
    expect(settlement.status.textContent).toBe(CHALLENGE_FALLBACK_MESSAGE);
  });

  it('falls back when writeText throws synchronously', () => {
    const writeText = vi.fn((): Promise<void> => {
      throw new Error('blocked by policy');
    });
    const settlement = createChallengeSettlement(SETTLEMENT_INPUT, {
      clipboard: { writeText },
      baseUrl: BASE_URL,
    });
    document.body.append(settlement.element);

    settlement.button.click();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(settlement.linkInput.hidden).toBe(false);
    expect(document.activeElement).toBe(settlement.linkInput);
    expect(settlement.status.textContent).toBe(CHALLENGE_FALLBACK_MESSAGE);
  });

  it('ignores a stale rejection from an earlier click after a newer success', async () => {
    const resolvers: Array<() => void> = [];
    const rejecters: Array<(error: Error) => void> = [];
    const writeText = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          resolvers.push(resolve);
          rejecters.push(reject);
        }),
    );
    const settlement = createChallengeSettlement(SETTLEMENT_INPUT, {
      clipboard: { writeText },
      baseUrl: BASE_URL,
    });
    document.body.append(settlement.element);

    settlement.button.click();
    settlement.button.click();

    // The second click wins first; the first click's result then arrives
    // late and must not overwrite the newer success announcement.
    resolvers[1]?.();
    await vi.waitFor(() => {
      expect(settlement.status.textContent).toBe(CHALLENGE_COPIED_MESSAGE);
    });
    expect(settlement.linkInput.hidden).toBe(true);

    rejecters[0]?.(new Error('stale'));
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(settlement.status.textContent).toBe(CHALLENGE_COPIED_MESSAGE);
    expect(settlement.linkInput.hidden).toBe(true);
  });

  it('keeps the fallback when an earlier write resolves after a newer failure', async () => {
    const resolvers: Array<() => void> = [];
    const writeText = vi
      .fn<() => Promise<void>>()
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolvers.push(resolve);
          }),
      )
      .mockImplementationOnce(() => {
        throw new Error('blocked by policy');
      });
    const settlement = createChallengeSettlement(SETTLEMENT_INPUT, {
      clipboard: { writeText },
      baseUrl: BASE_URL,
    });
    document.body.append(settlement.element);

    // The first click hangs; the second click fails synchronously and wins.
    settlement.button.click();
    settlement.button.click();

    expect(settlement.linkInput.hidden).toBe(false);
    expect(settlement.status.textContent).toBe(CHALLENGE_FALLBACK_MESSAGE);

    // The stale first write resolving late must not announce a copy or hide
    // the fallback field the newest click revealed.
    resolvers[0]?.();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

    expect(settlement.linkInput.hidden).toBe(false);
    expect(document.activeElement).toBe(settlement.linkInput);
    expect(settlement.status.textContent).toBe(CHALLENGE_FALLBACK_MESSAGE);
  });

  it('copies silently when the clipboard accepts the link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const settlement = createChallengeSettlement(SETTLEMENT_INPUT, {
      clipboard: { writeText },
      baseUrl: BASE_URL,
    });
    document.body.append(settlement.element);

    settlement.button.click();

    await vi.waitFor(() => {
      expect(settlement.status.textContent).toBe(CHALLENGE_COPIED_MESSAGE);
    });
    expect(writeText).toHaveBeenCalledWith(settlement.link);
    expect(settlement.linkInput.hidden).toBe(true);
  });
});

describe('challenge settlement comparison', () => {
  it('renders you / friend / win in a role=status block for a weaker friend', async () => {
    const settlement = appendSettlement(FRIEND_CARD);

    const compare = required(settlement.element, 'challenge-compare');
    expect(settlement.compare).toBe(compare);

    const liveRegion = required(compare, 'challenge-compare-view');
    expect(liveRegion.getAttribute('role')).toBe('status');
    expect(required(compare, 'challenge-compare-outcome').textContent).toBe('胜');
    expect(required(compare, 'challenge-compare-yours-label').textContent).toBe(
      '你',
    );
    expect(required(compare, 'challenge-compare-target-label').textContent).toBe(
      '朋友',
    );
    expect(required(compare, 'challenge-compare-yours-primary').textContent).toBe(
      '120',
    );
    expect(required(compare, 'challenge-compare-target-primary').textContent).toBe(
      '90',
    );

    // The action re-renders once after the caller appends it, so the live
    // region can attach empty and then fill. Asserting a fresh node (rather
    // than only a non-duplicated one) fails if the microtask re-render is
    // removed, so this case proves the behaviour it documents.
    await Promise.resolve();
    expect(required(compare, 'challenge-compare-view')).not.toBe(liveRegion);
    expect(
      compare.querySelectorAll('[data-testid="challenge-compare-view"]'),
    ).toHaveLength(1);
    expect(required(compare, 'challenge-compare-outcome').textContent).toBe('胜');
  });

  it('renders the friend side as a loss when the friend is stronger', () => {
    const strongerFriend: ReportCard = {
      ...FRIEND_CARD,
      primaryNumber: 240,
    };
    const settlement = appendSettlement(strongerFriend);

    expect(
      required(settlement.element, 'challenge-compare-outcome').textContent,
    ).toBe('负');
  });

  it('renders a tie for equal headline numbers', () => {
    const tiedFriend: ReportCard = {
      ...FRIEND_CARD,
      primaryNumber: YOUR_CARD.primaryNumber,
    };
    const settlement = appendSettlement(tiedFriend);

    expect(
      required(settlement.element, 'challenge-compare-outcome').textContent,
    ).toBe('平');
  });

  it('renders 无法比较 when the friend card is from another game', () => {
    const otherGameFriend: ReportCard = {
      ...FRIEND_CARD,
      gameId: 'tetris',
      gameTitle: '俄罗斯方块',
    };
    const settlement = appendSettlement(otherGameFriend);

    const compare = required(settlement.element, 'challenge-compare');
    expect(required(compare, 'challenge-compare-outcome').textContent).toBe(
      '无法比较',
    );
    expect(required(compare, 'challenge-compare-reason').textContent).toContain(
      '不是同一个游戏',
    );
  });

  it('uses the minesweeper lower-is-better direction', () => {
    const settlement = createChallengeSettlement(
      {
        gameId: 'minesweeper',
        seed: 7,
        config: {
          board: { rows: 5, cols: 5, mines: 3, firstClickSafe: true },
        },
        card: {
          ...YOUR_CARD,
          gameId: 'minesweeper',
          gameTitle: '扫雷',
          primaryNumber: 40,
        },
        friendCard: {
          ...FRIEND_CARD,
          gameId: 'minesweeper',
          gameTitle: '扫雷',
          primaryNumber: 60,
        },
      },
      { clipboard: null, baseUrl: BASE_URL },
    );
    document.body.append(settlement.element);

    expect(
      required(settlement.element, 'challenge-compare-outcome').textContent,
    ).toBe('胜');
  });
});

describe('challenge settlement purity', () => {
  it('does not touch fetch, XMLHttpRequest or WebSocket', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const webSocketSpy = vi.fn();
    vi.stubGlobal('WebSocket', webSocketSpy);

    const plain = appendSettlement();
    plain.button.click();

    const compared = appendSettlement(FRIEND_CARD);
    compared.button.click();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpenSpy).not.toHaveBeenCalled();
    expect(webSocketSpy).not.toHaveBeenCalled();
  });

  it('has no clock, randomness or network access in its source', () => {
    for (const pattern of [
      /\bfetch\b/,
      /\bXMLHttpRequest\b/,
      /\bWebSocket\b/,
      /\bEventSource\b/,
      /\bsendBeacon\b/,
      /\bDate\b/,
      /\bperformance\b/,
      /\bMath\s*\.\s*random\b/,
      /\bcrypto\b/,
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bindexedDB\b/,
      /\bIntl\b/,
    ]) {
      expect(SETTLEMENT_CODE).not.toMatch(pattern);
    }
  });

  it('copies the constructed link exactly once through the injected clipboard', () => {
    // The module must not fetch the link back from anywhere; it copies the
    // exact string it constructed once and does not reveal the fallback.
    const writeText = vi.fn().mockResolvedValue(undefined);
    const settlement = createChallengeSettlement(SETTLEMENT_INPUT, {
      clipboard: { writeText },
      baseUrl: BASE_URL,
    });

    settlement.button.click();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]?.[0]).toBe(settlement.link);
    expect(settlement.linkInput.hidden).toBe(true);
  });
});

describe('challenge settlement styles', () => {
  it('hides the fallback until shown and keeps a 44px touch target', () => {
    expect(SETTLEMENT_CSS).toMatch(
      /\.challenge-settlement__button\s*\{[^}]*min-height:\s*44px/s,
    );
    expect(SETTLEMENT_CSS).toMatch(
      /\.challenge-settlement__fallback\[hidden\]\s*\{\s*display:\s*none;/s,
    );
    expect(SETTLEMENT_CSS).toContain('var(--bg-deep)');
    expect(SETTLEMENT_CSS).toContain('max-width: 100%');
    // No hard-coded colour literals: the block inherits the shell palette.
    expect(SETTLEMENT_CSS).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});

function challengeSettlementUrlForTest(): string {
  return challengeSettlementUrl(SETTLEMENT_INPUT, { baseUrl: BASE_URL });
}

describe('challenge settlement URL helper', () => {
  it('matches the action link and is deterministic', () => {
    const settlement = appendSettlement();
    const first = challengeSettlementUrlForTest();
    const second = challengeSettlementUrlForTest();

    expect(first).toBe(settlement.link);
    expect(second).toBe(first);
  });
});

describe('challenge settlement links across wired games and tiers', () => {
  it('covers the four difficulty-enabled games and every declared tier', () => {
    expect(WIRED_GAMES).toEqual(['snake', 'tetris', '2048', 'breakout']);
    expect(DIFFICULTY_TIERS).toEqual(['easy', 'normal', 'hard']);
    expect(DIFFICULTY_TIERS).toEqual([...CHALLENGE_DIFFICULTIES]);
  });

  it('encodes each game’s current tier in the settlement URL and created action and decodes it back', () => {
    for (const gameId of WIRED_GAMES) {
      for (const difficulty of DIFFICULTY_TIERS) {
        const input = settlementInputFor(gameId, difficulty);
        const url = challengeSettlementUrl(input, { baseUrl: BASE_URL });
        const action = createChallengeSettlement(input, {
          clipboard: null,
          baseUrl: BASE_URL,
        });
        document.body.append(action.element);

        expect(action.link).toBe(url);
        expect(action.linkInput.value).toBe(url);
        expect(url).toMatch(`${BASE_URL}#/games/${gameId}?challenge=`);

        const hash = new URL(url).hash;
        const code =
          new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get(
            'challenge',
          ) ?? '';
        expect(code).not.toBe('');
        expect(decodeChallengeLink(code)).toEqual({
          ok: true,
          gameId,
          seed: input.seed,
          config: { difficulty },
          card: input.card,
        });
        expect(parseChallengeRoute(hash, gameId)).toEqual({
          status: 'valid',
          seed: input.seed,
          config: { difficulty },
          challenge: { card: input.card },
        });
        expect(parseChallengeStart(hash, gameId)).toEqual({
          seed: input.seed,
          config: { difficulty },
        });

        expect(action.compare).toBeNull();
        action.element.remove();
      }
    }
  });
});

describe('challenge route difficulty wiring', () => {
  it('carries every tier into the parsed route and start for the four wired games', () => {
    for (const gameId of WIRED_GAMES) {
      for (const difficulty of DIFFICULTY_TIERS) {
        const input = settlementInputFor(gameId, difficulty, 0x0badf00d);
        const code = encodeChallengeLink({
          gameId,
          seed: input.seed,
          config: input.config,
          card: input.card,
        });
        const hash = challengeHref(gameId, code);

        expect(parseChallengeRoute(hash, gameId)).toEqual({
          status: 'valid',
          seed: input.seed,
          config: { difficulty },
          challenge: { card: input.card },
        });
        expect(parseChallengeStart(hash, gameId)).toEqual({
          seed: input.seed,
          config: { difficulty },
        });
      }
    }
  });

  it('keeps legacy links at normal and falls back to normal when an old start has no difficulty', () => {
    for (const gameId of WIRED_GAMES) {
      const legacyPayload = wirePayloadFor(gameId, { difficulty: 'normal' });
      const legacyCode = wireCode(legacyPayload);
      const legacyHash = challengeHref(gameId, legacyCode);

      expect(decodeChallengeLink(legacyCode)).toEqual({
        ok: true,
        gameId,
        seed: legacyPayload.seed,
        config: { difficulty: 'normal' },
        card: legacyPayload.card,
      });
      expect(parseChallengeRoute(legacyHash, gameId)).toEqual({
        status: 'valid',
        seed: legacyPayload.seed,
        config: { difficulty: 'normal' },
        challenge: { card: legacyPayload.card },
      });
      expect(parseChallengeStart(legacyHash, gameId)).toEqual({
        seed: legacyPayload.seed,
        config: { difficulty: 'normal' },
      });

      // Links opened before the difficulty plumbing had no explicit tier;
      // their old start shape still resolves to the shared normal default.
      expect(parseDifficulty(undefined)).toBe('normal');
      expect(parseDifficulty(null)).toBe('normal');

      // A plain legacy game hash without a challenge parameter still reports
      // none, leaving the ordinary normal opening untouched.
      expect(parseChallengeRoute(`#/games/${gameId}`, gameId)).toEqual({
        status: 'none',
      });
      expect(parseChallengeStart(`#/games/${gameId}`, gameId)).toBeNull();
    }
  });

  it('rejects malformed or unknown difficulties with the existing error codes', () => {
    const invalidDifficulties: readonly unknown[] = [
      'insane',
      'medium',
      'EASY',
      'Normal',
      ' easy',
      'easy ',
      '',
      ' ',
      0,
      1,
      true,
      null,
      {},
      [],
    ];

    for (const gameId of WIRED_GAMES) {
      for (const difficulty of invalidDifficulties) {
        const code = wireCode(wirePayloadFor(gameId, { difficulty }));
        const hash = challengeHref(gameId, code);

        expect(decodeChallengeLink(code)).toMatchObject({
          ok: false,
          code: 'invalid-field',
        });
        expect(parseChallengeRoute(hash, gameId)).toEqual({
          status: 'invalid',
          reason: 'malformed-code',
        });
        expect(parseChallengeStart(hash, gameId)).toBeNull();
      }

      const input = settlementInputFor(gameId, 'normal');
      expect(() =>
        encodeChallengeLink({
          gameId,
          seed: input.seed,
          config: {
            difficulty: 'insane' as ChallengeDifficulty,
          },
          card: input.card,
        }),
      ).toThrow(TypeError);
    }
  });
});

describe('challenge link construction and parsing purity', () => {
  it('has no network, clock, randomness, storage or page access in its source', () => {
    for (const source of [LINK_CODE, ROUTE_CODE]) {
      for (const pattern of [
        /\bfetch\b/,
        /\bXMLHttpRequest\b/,
        /\bWebSocket\b/,
        /\bEventSource\b/,
        /\bsendBeacon\b/,
        /\bDate\b/,
        /\bperformance\b/,
        /\bMath\s*\.\s*random\b/,
        /\bcrypto\b/,
        /\blocalStorage\b/,
        /\bsessionStorage\b/,
        /\bindexedDB\b/,
        /\bIntl\b/,
        /\bwindow\b/,
        /\bdocument\b/,
        /\bnavigator\b/,
        /\bprocess\b/,
        /\batob\b/,
        /\bbtoa\b/,
      ]) {
        expect(source).not.toMatch(pattern);
      }
    }
  });

  it('builds and parses links deterministically without touching network, clock or randomness', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const webSocketSpy = vi.fn();
    vi.stubGlobal('WebSocket', webSocketSpy);
    const nowSpy = vi.spyOn(Date, 'now');
    const randomSpy = vi.spyOn(Math, 'random');

    for (const gameId of WIRED_GAMES) {
      for (const difficulty of DIFFICULTY_TIERS) {
        const input = settlementInputFor(gameId, difficulty);
        const url = challengeSettlementUrl(input, { baseUrl: BASE_URL });
        const hash = new URL(url).hash;
        const code =
          new URLSearchParams(hash.slice(hash.indexOf('?') + 1)).get(
            'challenge',
          ) ?? '';
        const payload: ChallengeLinkPayload = {
          gameId,
          seed: input.seed,
          config: input.config,
          card: input.card,
        };

        expect(challengeSettlementUrl(input, { baseUrl: BASE_URL })).toBe(url);
        expect(encodeChallengeLink(payload)).toBe(code);
        expect(challengeHref(gameId, code)).toBe(hash);
        expect(decodeChallengeLink(code)).toEqual({ ok: true, ...payload });
        expect(parseChallengeRoute(hash, gameId)).toEqual({
          status: 'valid',
          seed: input.seed,
          config: { difficulty },
          challenge: { card: input.card },
        });
        expect(parseChallengeStart(hash, gameId)).toEqual({
          seed: input.seed,
          config: { difficulty },
        });
      }
    }

    const action = createChallengeSettlement(SETTLEMENT_INPUT, {
      clipboard: null,
      baseUrl: BASE_URL,
    });
    expect(action.link).toBe(
      challengeSettlementUrl(SETTLEMENT_INPUT, { baseUrl: BASE_URL }),
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpenSpy).not.toHaveBeenCalled();
    expect(webSocketSpy).not.toHaveBeenCalled();
    expect(nowSpy).not.toHaveBeenCalled();
    expect(randomSpy).not.toHaveBeenCalled();
  });
});
