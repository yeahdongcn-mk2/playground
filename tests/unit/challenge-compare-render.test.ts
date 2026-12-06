// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHALLENGE_OUTCOME_LABELS,
  type ChallengeComparison,
  type ChallengeIncomparableReason,
  type ChallengeOutcome,
  type ChallengeSide,
} from '../../src/share/challenge-contract';
import { renderChallengeCompareView } from '../../src/share/challenge-compare-view';

const SOURCE = readFileSync(
  join(process.cwd(), 'src', 'share', 'challenge-compare-view.ts'),
  'utf8',
);
const CSS = readFileSync(
  join(process.cwd(), 'src', 'share', 'challenge-compare-view.css'),
  'utf8',
);

/** Source with comments removed, so prose cannot satisfy a purity check. */
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(
  /(^|[^:])\/\/[^\n]*/g,
  '$1',
);

/** Every static `import`/`export ... from` form, including side-effect ones. */
const STATIC_IMPORT =
  /\b(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;

/**
 * Patterns that would prove the view reaches outside the contract contract:
 * markup parsing, a clock, randomness, storage or the network.
 *
 * Each pattern carries a positive sample so the meta-test below fails if a
 * pattern is misspelled and would otherwise silently pass forever.
 */
const FORBIDDEN_SOURCE_PATTERNS: readonly {
  readonly name: string;
  readonly pattern: RegExp;
  readonly samples: readonly string[];
}[] = [
  {
    name: 'HTML parsing',
    pattern: /innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment/,
    samples: [
      'element.innerHTML = text;',
      'element.outerHTML = text;',
      'element.insertAdjacentHTML("beforeend", text);',
      'range.createContextualFragment(text);',
    ],
  },
  {
    name: 'the wall clock',
    pattern: /\bDate\b/,
    samples: ['const now = new Date();', 'const now = Date();'],
  },
  {
    name: 'the performance clock',
    pattern: /\bperformance\b/,
    samples: ['const startedAt = performance.now();'],
  },
  {
    name: 'randomness',
    pattern: /\bMath\s*\.\s*random\b/,
    samples: ['const roll = Math.random();'],
  },
  {
    name: 'crypto randomness',
    pattern: /\bcrypto\b/,
    samples: ['crypto.randomUUID();'],
  },
  {
    name: 'the process clock',
    pattern: /\bprocess\b/,
    samples: ['process.hrtime.bigint();'],
  },
  {
    name: 'locale or date formatting',
    pattern: /\bIntl\b/,
    samples: ['new Intl.DateTimeFormat().format();'],
  },
  {
    name: 'local storage',
    pattern: /\blocalStorage\b/,
    samples: ['localStorage.getItem("challenge");'],
  },
  {
    name: 'session storage',
    pattern: /\bsessionStorage\b/,
    samples: ['sessionStorage.getItem("challenge");'],
  },
  {
    name: 'IndexedDB',
    pattern: /\bindexedDB\b/,
    samples: ['indexedDB.open("challenge");'],
  },
  {
    name: 'fetch',
    pattern: /\bfetch\b/,
    samples: ['fetch("/challenge");'],
  },
  {
    name: 'XMLHttpRequest',
    pattern: /\bXMLHttpRequest\b/,
    samples: ['new XMLHttpRequest();'],
  },
  {
    name: 'WebSocket',
    pattern: /\bWebSocket\b/,
    samples: ['new WebSocket("wss://example.test");'],
  },
  {
    name: 'EventSource',
    pattern: /\bEventSource\b/,
    samples: ['new EventSource("/events");'],
  },
  {
    name: 'the navigator',
    pattern: /\bnavigator\b/,
    samples: ['navigator.sendBeacon("/challenge");'],
  },
  {
    name: 'CommonJS require',
    pattern: /\brequire\s*\(/,
    samples: ['require("node:fs");'],
  },
];

/** Expected user-visible reason copy, asserted literally for stability. */
const EXPECTED_REASON_LABELS: Readonly<Record<ChallengeIncomparableReason, string>> =
  Object.freeze({
    'target-missing': '缺少朋友的挑战记录',
    'unsupported-game': '游戏不在可比较范围内',
    'game-mismatch': '双方玩的不是同一个游戏',
    'invalid-field': '战绩字段不完整',
  });

const YOURS: ChallengeSide = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  primaryNumber: 120,
  timeLabel: '2026-12-06 12:00',
};

const FRIEND: ChallengeSide = {
  gameId: 'snake',
  gameTitle: '贪食蛇',
  primaryNumber: 90,
  timeLabel: '2026-12-05 21:30',
};

/** The test-id prefixes the block must keep stable across states. */
const STABLE_TEST_IDS = [
  'challenge-compare-view',
  'challenge-compare-outcome',
  'challenge-compare-yours',
  'challenge-compare-yours-label',
  'challenge-compare-yours-title',
  'challenge-compare-yours-primary',
  'challenge-compare-yours-time',
  'challenge-compare-target',
  'challenge-compare-target-label',
  'challenge-compare-target-title',
  'challenge-compare-target-primary',
  'challenge-compare-target-time',
] as const;

let mount: HTMLElement;

beforeEach(() => {
  document.body.replaceChildren();
  mount = document.createElement('div');
  document.body.append(mount);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** Build a comparable result with the given outcome. */
function comparable(
  outcome: Extract<ChallengeOutcome, 'win' | 'loss' | 'tie'>,
  yours: ChallengeSide = YOURS,
  target: ChallengeSide = FRIEND,
): ChallengeComparison {
  return { outcome, reason: null, yours, target };
}

/** Build an incomparable result; the target may be missing entirely. */
function incomparable(
  reason: ChallengeIncomparableReason,
  target: ChallengeSide | null = FRIEND,
): ChallengeComparison {
  return { outcome: 'incomparable', reason, yours: YOURS, target };
}

/** The element carrying one stable test id, or a thrown assertion failure. */
function required(testId: string): HTMLElement {
  const element = mount.querySelector<HTMLElement>(
    `[data-testid="${testId}"]`,
  );
  if (element === null) {
    throw new Error(`missing element with data-testid="${testId}"`);
  }
  return element;
}

/** Render and assert the block is the mount's only element child. */
function render(comparison: ChallengeComparison): HTMLElement {
  const root = renderChallengeCompareView(mount, comparison);
  expect(mount.firstElementChild).toBe(root);
  return root;
}

describe('challenge compare view: outcomes', () => {
  for (const outcome of ['win', 'loss', 'tie'] as const) {
    it(`renders the ${outcome} outcome with both sides and their numbers`, () => {
      const root = render(comparable(outcome));

      expect(root.getAttribute('role')).toBe('status');
      expect(root.dataset.outcome).toBe(outcome);
      expect(required('challenge-compare-outcome').textContent).toBe(
        CHALLENGE_OUTCOME_LABELS[outcome],
      );
      expect(required('challenge-compare-yours-label').textContent).toBe('你');
      expect(required('challenge-compare-target-label').textContent).toBe(
        '朋友',
      );

      expect(required('challenge-compare-yours-title').textContent).toBe(
        '贪食蛇',
      );
      expect(required('challenge-compare-yours-primary').textContent).toBe(
        '120',
      );
      expect(required('challenge-compare-yours-time').textContent).toBe(
        '2026-12-06 12:00',
      );

      expect(required('challenge-compare-target-title').textContent).toBe(
        '贪食蛇',
      );
      expect(required('challenge-compare-target-primary').textContent).toBe(
        '90',
      );
      expect(required('challenge-compare-target-time').textContent).toBe(
        '2026-12-05 21:30',
      );

      expect(mount.querySelector('[data-testid="challenge-compare-reason"]')).toBeNull();
    });
  }

  it('renders the incomparable outcome with the reason and no friend number', () => {
    const root = render(incomparable('game-mismatch'));

    expect(root.getAttribute('role')).toBe('status');
    expect(root.dataset.outcome).toBe('incomparable');
    expect(root.dataset.reason).toBe('game-mismatch');
    expect(required('challenge-compare-outcome').textContent).toBe('无法比较');
    expect(required('challenge-compare-reason').textContent).toBe(
      '双方玩的不是同一个游戏',
    );

    // The friend side keeps its title and time, but never a number that was
    // not actually compared.
    const targetPrimary = required('challenge-compare-target-primary');
    expect(targetPrimary.textContent).toBe('—');
    expect(targetPrimary.textContent).not.toContain('90');
    expect(required('challenge-compare-yours-primary').textContent).toBe('120');
  });

  it('renders a non-finite primary number as a placeholder instead of NaN/Infinity', () => {
    for (const primaryNumber of [Number.NaN, Number.POSITIVE_INFINITY]) {
      render(comparable('win', { ...YOURS, primaryNumber }));
      expect(required('challenge-compare-yours-primary').textContent).toBe('—');
    }
  });
});

describe('challenge compare view: incomparable reasons', () => {
  for (const reason of [
    'target-missing',
    'unsupported-game',
    'game-mismatch',
    'invalid-field',
  ] as const) {
    it(`explains ${reason} in plain copy`, () => {
      const target = reason === 'target-missing' ? null : FRIEND;
      render(incomparable(reason, target));

      expect(required('challenge-compare-reason').textContent).toBe(
        EXPECTED_REASON_LABELS[reason],
      );
      expect(required('challenge-compare-target-primary').textContent).toBe(
        '—',
      );

      if (target === null) {
        // With no target at all, no friend field may imply one.
        expect(required('challenge-compare-target-title').textContent).toBe(
          '—',
        );
        expect(required('challenge-compare-target-time').textContent).toBe(
          '—',
        );
      } else {
        expect(required('challenge-compare-target-title').textContent).toBe(
          target.gameTitle,
        );
        expect(required('challenge-compare-target-time').textContent).toBe(
          target.timeLabel,
        );
      }
    });
  }
});

describe('challenge compare view: stable accessible hooks', () => {
  it('exposes the documented test ids, including role=status on the block', () => {
    const root = render(comparable('win'));
    const testIds = [
      root.dataset.testid,
      ...[...root.querySelectorAll<HTMLElement>('[data-testid]')].map(
        (element) => element.dataset.testid,
      ),
    ];

    expect(new Set(testIds)).toEqual(new Set(STABLE_TEST_IDS));
    expect(testIds).toHaveLength(STABLE_TEST_IDS.length);
    expect(root.getAttribute('role')).toBe('status');
  });

  it('keeps the block the only status container in its mount', () => {
    const root = render(comparable('loss'));

    expect(root.getAttribute('role')).toBe('status');
    expect(mount.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(mount.querySelectorAll('[role="status"]')[0]).toBe(root);
  });
});

describe('challenge compare view: caller text is escaped data, not markup', () => {
  const MALICIOUS_TITLE = '<img src=x onerror="alert(1)"> & "双引号" \'单引号\'';
  const MALICIOUS_TIME = '<b>加粗</b> & 2026-12-06 12:00';

  it('writes titles and time labels with textContent and creates no elements', () => {
    const yours: ChallengeSide = {
      ...YOURS,
      gameTitle: MALICIOUS_TITLE,
      timeLabel: MALICIOUS_TIME,
    };
    const friend: ChallengeSide = {
      ...FRIEND,
      gameTitle: MALICIOUS_TITLE,
      timeLabel: MALICIOUS_TIME,
    };
    render(comparable('win', yours, friend));

    for (const side of ['yours', 'target'] as const) {
      const title = required(`challenge-compare-${side}-title`);
      const time = required(`challenge-compare-${side}-time`);
      expect(title.textContent).toBe(MALICIOUS_TITLE);
      expect(time.textContent).toBe(MALICIOUS_TIME);
      // One text node and no element children: the string stayed data.
      expect(title.childNodes).toHaveLength(1);
      expect(title.firstChild?.nodeType).toBe(Node.TEXT_NODE);
      expect(time.childNodes).toHaveLength(1);
      expect(time.firstChild?.nodeType).toBe(Node.TEXT_NODE);
      expect(title.childElementCount).toBe(0);
      expect(time.childElementCount).toBe(0);
    }

    // No element was derived from the malicious string.
    for (const selector of ['img', 'b', 'script', 'style', 'iframe']) {
      expect(mount.querySelector(selector)).toBeNull();
    }
    // jsdom serialises text nodes with entities, proving no markup was created.
    expect(mount.innerHTML).toContain('&lt;img');
    expect(mount.innerHTML).not.toContain('<img');
  });
});

describe('challenge compare view: re-rendering a mount', () => {
  it('replaces the previous block and updates the outcome', () => {
    const first = render(comparable('win'));
    expect(required('challenge-compare-outcome').textContent).toBe('胜');

    const second = render(
      comparable('loss', YOURS, { ...FRIEND, primaryNumber: 200 }),
    );

    expect(second).not.toBe(first);
    expect(mount.querySelectorAll('[data-testid="challenge-compare-view"]')).toHaveLength(
      1,
    );
    expect(mount.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(required('challenge-compare-outcome').textContent).toBe('负');
    expect(required('challenge-compare-target-primary').textContent).toBe('200');
  });

  it('replaces unrelated content already in its dedicated mount', () => {
    const stale = document.createElement('p');
    stale.textContent = '旧结果';
    mount.append(stale);

    render(comparable('win'));

    expect(mount.children).toHaveLength(1);
    expect(mount.textContent).not.toContain('旧结果');
  });

  it('switches from comparable to incomparable without keeping stale numbers', () => {
    render(comparable('win'));
    render(incomparable('invalid-field'));

    expect(required('challenge-compare-outcome').textContent).toBe('无法比较');
    expect(required('challenge-compare-target-primary').textContent).toBe('—');
    expect(mount.textContent).not.toContain('90');
  });

  it('keeps every generated element id unique across repeat renders and mounts', () => {
    render(comparable('win'));
    render(incomparable('target-missing', null));

    const secondMount = document.createElement('div');
    document.body.append(secondMount);
    renderChallengeCompareView(secondMount, comparable('tie'));

    const ids = [...document.querySelectorAll<HTMLElement>('[id]')].map(
      (element) => element.id,
    );
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('challenge compare view: purity and network guards', () => {
  it('does not touch fetch, XMLHttpRequest or WebSocket', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const xhrOpenSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const webSocketSpy = vi.fn();
    vi.stubGlobal('WebSocket', webSocketSpy);

    for (const outcome of ['win', 'loss', 'tie'] as const) {
      render(comparable(outcome));
    }
    render(incomparable('target-missing', null));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrOpenSpy).not.toHaveBeenCalled();
    expect(webSocketSpy).not.toHaveBeenCalled();
  });

  it('imports only the contract and its stylesheet, including side-effect imports', () => {
    const specifiers = [...SOURCE.matchAll(STATIC_IMPORT)].map(
      (match) => match[1],
    );

    expect(specifiers).toEqual([
      './challenge-contract',
      './challenge-compare-view.css',
    ]);
    expect(SOURCE).not.toMatch(/\bimport\s*\(/);
  });

  it('the import scanner would catch a forbidden side-effect import', () => {
    const sample = `import './challenge-compare';\n${SOURCE}`;
    const specifiers = [...sample.matchAll(STATIC_IMPORT)].map(
      (match) => match[1],
    );

    expect(specifiers).toContain('./challenge-compare');
  });

  it('has no HTML-parsing, clock, randomness, storage or network access', () => {
    for (const { name, pattern } of FORBIDDEN_SOURCE_PATTERNS) {
      expect(pattern.test(CODE), `source must not use ${name}`).toBe(false);
    }
  });

  it('every forbidden pattern would catch a violation added later', () => {
    for (const { name, pattern, samples } of FORBIDDEN_SOURCE_PATTERNS) {
      for (const sample of samples) {
        expect(pattern.test(sample), `${name} pattern must match ${sample}`).toBe(
          true,
        );
      }
    }
  });
});

describe('challenge compare view: narrow-screen styles', () => {
  it('reuses the existing dark palette instead of defining colours', () => {
    for (const variable of [
      '--surface',
      '--surface-2',
      '--border',
      '--border-strong',
      '--text',
      '--muted',
      '--dim',
      '--cyan-bright',
      '--lime',
      '--pink',
      '--radius',
      '--font-mono',
    ]) {
      expect(CSS).toContain(`var(${variable})`);
    }
    expect(CSS).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('stacks the sides below 420px and wraps every text field (structural check)', () => {
    // This is a structural guard: the block is not wired into a page yet
    // (wiring is the follow-up ticket), so real 320px overflow is checked
    // there. Here we pin the rules that make it possible.
    const narrowMedia =
      CSS.match(/@media\s*\(max-width:\s*420px\)\s*\{([\s\S]*?)\n\}/)?.[1] ??
      '';
    expect(narrowMedia).toContain('.challenge-compare__sides');
    expect(narrowMedia).toContain('grid-template-columns: minmax(0, 1fr);');
    expect(CSS).toContain(
      'grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)',
    );

    for (const className of [
      'challenge-compare__outcome',
      'challenge-compare__reason',
      'challenge-compare__side-title',
      'challenge-compare__side-primary',
      'challenge-compare__side-time',
    ]) {
      const rule =
        CSS.match(new RegExp(`\\.${className}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
      expect(rule, className).toContain('overflow-wrap: anywhere');
    }

    expect(CSS.match(/min-width:\s*0/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    expect(CSS).toContain('max-width: 100%');
  });
});
