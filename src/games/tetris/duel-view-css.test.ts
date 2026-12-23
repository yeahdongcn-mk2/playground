import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DUEL_CLASS_NAMES, DUEL_TEST_IDS } from './duel-view-contract';

/** Comments removed, so prose cannot satisfy a declaration assertion. */
const DUEL_CSS = readFileSync(
  join(process.cwd(), 'src', 'games', 'tetris', 'tetris.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

interface MediaContext {
  readonly width: number;
  readonly height: number;
  readonly hover: 'hover' | 'none';
  readonly pointer: 'fine' | 'coarse';
}

interface CssRule {
  readonly media: string | null;
  readonly selectors: string[];
  readonly declarations: ReadonlyArray<readonly [string, string]>;
}

const DESKTOP: MediaContext = {
  width: 1440,
  height: 1000,
  hover: 'hover',
  pointer: 'fine',
};

const PHONE: MediaContext = {
  width: 320,
  height: 640,
  hover: 'hover',
  pointer: 'fine',
};

const ENTRY_SELECTORS = [
  `.${DUEL_CLASS_NAMES.entry}`,
  `.${DUEL_CLASS_NAMES.start}`,
  `[data-testid="${DUEL_TEST_IDS.start}"]`,
] as const;

const TOUCH_TARGET_CLASSES = [
  DUEL_CLASS_NAMES.start,
  DUEL_CLASS_NAMES.playAgain,
  DUEL_CLASS_NAMES.backToLobby,
  DUEL_CLASS_NAMES.pause,
  DUEL_CLASS_NAMES.restart,
] as const;

const TOUCH_TARGET_SELECTORS = [
  `.${DUEL_CLASS_NAMES.start}`,
  `[data-testid="${DUEL_TEST_IDS.start}"]`,
  `.${DUEL_CLASS_NAMES.playAgain}`,
  `[data-testid="${DUEL_TEST_IDS.playAgain}"]`,
  `.${DUEL_CLASS_NAMES.backToLobby}`,
  `[data-testid="${DUEL_TEST_IDS.backToLobby}"]`,
  `.${DUEL_CLASS_NAMES.pause}`,
  `[data-testid="${DUEL_TEST_IDS.pause}"]`,
  `.${DUEL_CLASS_NAMES.restart}`,
  `[data-testid="${DUEL_TEST_IDS.restart}"]`,
] as const;

const NARROW_LAYOUT_SELECTORS = [
  `.${DUEL_CLASS_NAMES.entry}`,
  `.${DUEL_CLASS_NAMES.start}`,
  `.${DUEL_CLASS_NAMES.hud}`,
  `.${DUEL_CLASS_NAMES.player}`,
  `.${DUEL_CLASS_NAMES.overlay}`,
  `.${DUEL_CLASS_NAMES.result}`,
  `.${DUEL_CLASS_NAMES.resultTitle}`,
  `.${DUEL_CLASS_NAMES.actions}`,
  `.${DUEL_CLASS_NAMES.playAgain}`,
  `.${DUEL_CLASS_NAMES.backToLobby}`,
  `.${DUEL_CLASS_NAMES.pause}`,
  `.${DUEL_CLASS_NAMES.restart}`,
] as const;

function normalizeSelector(selector: string): string {
  return selector.replace(/\s+/g, ' ').trim();
}

function normalizeQuery(query: string): string {
  return query.replace(/\s+/g, ' ').trim();
}

function parseDeclarations(body: string): Array<readonly [string, string]> {
  const declarations: Array<readonly [string, string]> = [];
  for (const part of body.split(';')) {
    const trimmed = part.trim();
    if (trimmed === '') {
      continue;
    }
    const colon = trimmed.indexOf(':');
    if (colon <= 0) {
      continue;
    }
    declarations.push([
      trimmed.slice(0, colon).trim().toLowerCase(),
      trimmed.slice(colon + 1).trim(),
    ]);
  }
  return declarations;
}

/** Flatten top-level rules and @media blocks, keeping each rule's query. */
function parseCssRules(css: string, media: string | null = null): CssRule[] {
  const rules: CssRule[] = [];
  let cursor = 0;
  while (cursor < css.length) {
    const open = css.indexOf('{', cursor);
    if (open < 0) {
      break;
    }
    const prelude = css.slice(cursor, open).trim();
    let depth = 1;
    let index = open + 1;
    while (index < css.length && depth > 0) {
      if (css[index] === '{') {
        depth += 1;
      } else if (css[index] === '}') {
        depth -= 1;
      }
      index += 1;
    }
    const body = css.slice(open + 1, index - 1);
    if (prelude.startsWith('@media')) {
      rules.push(
        ...parseCssRules(body, normalizeQuery(prelude.slice('@media'.length))),
      );
    } else if (!prelude.startsWith('@')) {
      rules.push({
        media,
        selectors: prelude.split(',').map(normalizeSelector),
        declarations: parseDeclarations(body),
      });
    }
    cursor = index;
  }
  return rules;
}

function mediaMatches(query: string, context: MediaContext): boolean {
  return query.split(',').some((clause) =>
    clause
      .trim()
      .split(/\s+and\s+/i)
      .every((condition) => {
        const trimmed = condition.trim();
        if (trimmed === '' || trimmed === 'all' || trimmed === 'screen') {
          return true;
        }
        if (trimmed === 'print') {
          return false;
        }
        const size =
          /^\(\s*(min|max)-(width|height)\s*:\s*(\d+(?:\.\d+)?)px\s*\)$/i.exec(
            trimmed,
          );
        if (size !== null) {
          const bound = size[1]?.toLowerCase();
          const axis = size[2]?.toLowerCase();
          const limit = Number(size[3]);
          const actual = axis === 'width' ? context.width : context.height;
          if (!Number.isFinite(limit)) {
            return false;
          }
          return bound === 'max' ? actual <= limit : actual >= limit;
        }
        const feature =
          /^\(\s*(hover|pointer)\s*:\s*(hover|none|fine|coarse)\s*\)$/i.exec(
            trimmed,
          );
        if (feature !== null) {
          const key = feature[1]?.toLowerCase();
          const value = feature[2]?.toLowerCase();
          return key === 'hover'
            ? context.hover === value
            : context.pointer === value;
        }
        return false;
      }),
  );
}

const RULES = parseCssRules(DUEL_CSS);

/** Declarations for one exact selector in source order at a media context. */
function declarationsAt(
  selector: string,
  context: MediaContext,
): Map<string, string> {
  const declarations = new Map<string, string>();
  const wanted = normalizeSelector(selector);
  for (const rule of RULES) {
    if (rule.media !== null && !mediaMatches(rule.media, context)) {
      continue;
    }
    if (!rule.selectors.includes(wanted)) {
      continue;
    }
    for (const [property, value] of rule.declarations) {
      declarations.set(property, value);
    }
  }
  return declarations;
}

function isDuelSelector(selector: string): boolean {
  return (
    selector.includes('.tetris-duel') ||
    selector.includes('[data-testid="duel-') ||
    selector.includes('[data-testid="tetris-duel-')
  );
}

interface TestElement {
  readonly classes: readonly string[];
  readonly attributes: Readonly<Record<string, string | true>>;
  readonly ancestors: readonly TestElement[];
}

interface CompoundSelector {
  readonly classes: readonly string[];
  readonly attributes: ReadonlyArray<readonly [string, string | null]>;
  readonly excludedAttributes: ReadonlyArray<
    readonly [string, string | null]
  >;
}

function parseAttributeSelector(
  source: string,
): readonly [string, string | null] | null {
  const match = /^\[([A-Za-z0-9_-]+)(?:="([^"]*)")?\]$/.exec(source);
  if (match === null) {
    return null;
  }
  const name = match[1];
  if (name === undefined) {
    return null;
  }
  return [name, match[2] ?? null];
}

function parseCompoundSelector(source: string): CompoundSelector | null {
  const classes: string[] = [];
  const attributes: Array<readonly [string, string | null]> = [];
  const excludedAttributes: Array<readonly [string, string | null]> = [];
  let rest = source;
  while (rest.length > 0) {
    if (rest.startsWith('.')) {
      const match = /^\.([A-Za-z0-9_-]+)/.exec(rest);
      if (match === null) {
        return null;
      }
      const name = match[1];
      if (name === undefined) {
        return null;
      }
      classes.push(name);
      rest = rest.slice(match[0].length);
      continue;
    }
    if (rest.startsWith(':not(')) {
      const end = rest.indexOf(')');
      if (end < 0) {
        return null;
      }
      const attribute = parseAttributeSelector(
        rest.slice(':not('.length, end),
      );
      if (attribute === null) {
        return null;
      }
      excludedAttributes.push(attribute);
      rest = rest.slice(end + 1);
      continue;
    }
    if (rest.startsWith('[')) {
      const end = rest.indexOf(']');
      if (end < 0) {
        return null;
      }
      const attribute = parseAttributeSelector(rest.slice(0, end + 1));
      if (attribute === null) {
        return null;
      }
      attributes.push(attribute);
      rest = rest.slice(end + 1);
      continue;
    }
    return null;
  }
  return { classes, attributes, excludedAttributes };
}

function attributeMatches(
  element: TestElement,
  [name, value]: readonly [string, string | null],
): boolean {
  if (!Object.hasOwn(element.attributes, name)) {
    return false;
  }
  const actual = element.attributes[name];
  return value === null ? actual !== undefined : actual === value;
}

function compoundMatches(
  element: TestElement,
  compound: CompoundSelector,
): boolean {
  return (
    compound.classes.every((name) => element.classes.includes(name)) &&
    compound.attributes.every((attribute) =>
      attributeMatches(element, attribute),
    ) &&
    compound.excludedAttributes.every(
      (attribute) => !attributeMatches(element, attribute),
    )
  );
}

/**
 * A miniature descendant-combinator matcher for the selectors this file
 * exercises. Returns the selector specificity when it matches, or null when it
 * does not match or uses syntax outside this guard's scope.
 */
function selectorMatchesElement(
  selector: string,
  element: TestElement,
): number | null {
  const parts = selector.trim().split(/\s+/);
  const compounds: CompoundSelector[] = [];
  for (const part of parts) {
    const parsed = parseCompoundSelector(part);
    if (parsed === null) {
      return null;
    }
    compounds.push(parsed);
  }
  const target = compounds[compounds.length - 1];
  if (target === undefined || !compoundMatches(element, target)) {
    return null;
  }
  let ancestors = element.ancestors;
  for (let index = compounds.length - 2; index >= 0; index -= 1) {
    const compound = compounds[index];
    if (compound === undefined) {
      return null;
    }
    let matched: TestElement | null = null;
    for (const ancestor of ancestors) {
      if (compoundMatches(ancestor, compound)) {
        matched = ancestor;
        break;
      }
    }
    if (matched === null) {
      return null;
    }
    ancestors = matched.ancestors;
  }
  return compounds.reduce(
    (total, compound) =>
      total +
      compound.classes.length +
      compound.attributes.length +
      compound.excludedAttributes.length,
    0,
  );
}

/** Resolve the winning `display` value for a concrete element and cascade. */
function effectiveDisplay(
  element: TestElement,
  context: MediaContext,
): string | null {
  let winner: { specificity: number; order: number; value: string } | null =
    null;
  for (const [index, rule] of RULES.entries()) {
    if (rule.media !== null && !mediaMatches(rule.media, context)) {
      continue;
    }
    for (const selector of rule.selectors) {
      const specificity = selectorMatchesElement(selector, element);
      if (specificity === null) {
        continue;
      }
      let display: string | undefined;
      for (const [property, value] of rule.declarations) {
        if (property === 'display') {
          display = value;
        }
      }
      if (display === undefined) {
        continue;
      }
      if (
        winner === null ||
        specificity > winner.specificity ||
        (specificity === winner.specificity && index >= winner.order)
      ) {
        winner = { specificity, order: index, value: display };
      }
    }
  }
  return winner?.value ?? null;
}

describe('tetris duel CSS contract', () => {
  it('defines a base rule for every duel class name in the shared contract', () => {
    const baseSelectors = new Set(
      RULES.filter((rule) => rule.media === null).flatMap(
        (rule) => rule.selectors,
      ),
    );
    for (const className of Object.values(DUEL_CLASS_NAMES)) {
      expect(baseSelectors.has(`.${className}`), `.${className}`).toBe(true);
    }
  });

  it('covers every duel data-testid in the shared contract', () => {
    const allSelectors = new Set(RULES.flatMap((rule) => rule.selectors));
    for (const testId of Object.values(DUEL_TEST_IDS)) {
      expect(allSelectors.has(`[data-testid="${testId}"]`), testId).toBe(true);
    }
  });

  it('shows the duel entry on desktop but hides it on narrow and coarse pointers', () => {
    for (const selector of ENTRY_SELECTORS) {
      expect(
        declarationsAt(selector, DESKTOP).get('display'),
        `${selector} desktop`,
      ).not.toBe('none');
    }
    const hiddenContexts: ReadonlyArray<readonly [string, MediaContext]> = [
      ['320x640', PHONE],
      [
        'Pixel 7',
        { width: 412, height: 915, hover: 'none', pointer: 'coarse' },
      ],
      [
        'iPhone SE',
        { width: 375, height: 667, hover: 'none', pointer: 'coarse' },
      ],
      [
        'wide coarse pointer',
        { width: 1024, height: 1366, hover: 'none', pointer: 'coarse' },
      ],
    ];
    for (const [label, context] of hiddenContexts) {
      for (const selector of ENTRY_SELECTORS) {
        expect(
          declarationsAt(selector, context).get('display'),
          `${selector} ${label}`,
        ).toBe('none');
      }
    }
  });

  it('reuses the existing phone and coarse-pointer breakpoints', () => {
    const hidingQueries = RULES.filter(
      (rule) =>
        rule.selectors.includes(`.${DUEL_CLASS_NAMES.start}`) &&
        rule.declarations.some(
          ([property, value]) => property === 'display' && value === 'none',
        ),
    ).map((rule) => rule.media);
    expect(hidingQueries).toContain('(max-width: 560px)');
    expect(hidingQueries).toContain('(hover: none) and (pointer: coarse)');
  });

  it('shows the duel entry, settlement and controls on desktop', () => {
    for (const selector of ENTRY_SELECTORS) {
      expect(
        declarationsAt(selector, DESKTOP).get('display'),
        `${selector} display`,
      ).not.toBe('none');
    }
    for (const selector of [
      `.${DUEL_CLASS_NAMES.overlay}`,
      `[data-testid="${DUEL_TEST_IDS.overlay}"]`,
    ]) {
      expect(
        declarationsAt(selector, DESKTOP).get('display'),
        `${selector} display`,
      ).toBe('grid');
    }
    for (const selector of [
      `.${DUEL_CLASS_NAMES.result}`,
      `[data-testid="${DUEL_TEST_IDS.result}"]`,
      `.${DUEL_CLASS_NAMES.resultTitle}`,
      `[data-testid="${DUEL_TEST_IDS.resultTitle}"]`,
    ]) {
      expect(
        declarationsAt(selector, DESKTOP).get('display'),
        `${selector} display`,
      ).not.toBe('none');
    }
    for (const selector of [
      `.${DUEL_CLASS_NAMES.actions}`,
      `.${DUEL_CLASS_NAMES.playAgain}`,
      `.${DUEL_CLASS_NAMES.backToLobby}`,
      `.${DUEL_CLASS_NAMES.pause}`,
      `.${DUEL_CLASS_NAMES.restart}`,
      `[data-testid="${DUEL_TEST_IDS.playAgain}"]`,
      `[data-testid="${DUEL_TEST_IDS.backToLobby}"]`,
      `[data-testid="${DUEL_TEST_IDS.pause}"]`,
      `[data-testid="${DUEL_TEST_IDS.restart}"]`,
    ]) {
      expect(
        declarationsAt(selector, DESKTOP).get('display'),
        `${selector} display`,
      ).not.toBe('none');
    }
  });

  it('keeps every duel button at least 44px tall', () => {
    for (const className of TOUCH_TARGET_CLASSES) {
      const selector = `.${className}`;
      const value = declarationsAt(selector, DESKTOP).get('min-height');
      const match = /^(\d+(?:\.\d+)?)px$/.exec(value ?? '');
      expect(match, `${selector} min-height (${String(value)})`).not.toBeNull();
      expect(Number(match?.[1]), selector).toBeGreaterThanOrEqual(44);
    }
    for (const selector of TOUCH_TARGET_SELECTORS) {
      const value = declarationsAt(selector, DESKTOP).get('min-height');
      const match = /^(\d+(?:\.\d+)?)px$/.exec(value ?? '');
      expect(match, `${selector} min-height (${String(value)})`).not.toBeNull();
      expect(Number(match?.[1]), selector).toBeGreaterThanOrEqual(44);
    }
  });

  it('renders duel player labels and scores as visible, shrinkable text', () => {
    const labelSelectors = [
      `.${DUEL_CLASS_NAMES.playerLabel}`,
      `[data-testid="${DUEL_TEST_IDS.player1Label}"]`,
      `[data-testid="${DUEL_TEST_IDS.player2Label}"]`,
    ];
    for (const selector of labelSelectors) {
      const declarations = declarationsAt(selector, DESKTOP);
      expect(declarations.get('display'), `${selector} display`).toBe('block');
      expect(declarations.get('min-width'), `${selector} min-width`).toBe('0');
      expect(
        declarations.get('overflow-wrap'),
        `${selector} wrap`,
      ).toBe('anywhere');
    }
    const scoreSelectors = [
      `.${DUEL_CLASS_NAMES.playerScore}`,
      `[data-testid="${DUEL_TEST_IDS.player1Score}"]`,
      `[data-testid="${DUEL_TEST_IDS.player2Score}"]`,
    ];
    for (const selector of scoreSelectors) {
      const declarations = declarationsAt(selector, DESKTOP);
      expect(declarations.get('display'), `${selector} display`).toBe('block');
      expect(declarations.get('min-width'), `${selector} min-width`).toBe('0');
      expect(
        declarations.get('font-variant-numeric'),
        `${selector} numerals`,
      ).toBe('tabular-nums');
    }
  });

  it('distinguishes the two players by border style, not colour alone', () => {
    const player1Selectors = [
      `.${DUEL_CLASS_NAMES.player1}`,
      `[data-testid="${DUEL_TEST_IDS.player1}"]`,
    ];
    const player2Selectors = [
      `.${DUEL_CLASS_NAMES.player2}`,
      `[data-testid="${DUEL_TEST_IDS.player2}"]`,
    ];
    for (const selector of player1Selectors) {
      expect(
        declarationsAt(selector, DESKTOP).get('border-style'),
        `${selector} border-style`,
      ).toBe('solid');
    }
    for (const selector of player2Selectors) {
      expect(
        declarationsAt(selector, DESKTOP).get('border-style'),
        `${selector} border-style`,
      ).toBe('dashed');
    }
    for (const selector of [
      `.${DUEL_CLASS_NAMES.player}`,
      `[data-testid="${DUEL_TEST_IDS.player1}"]`,
      `[data-testid="${DUEL_TEST_IDS.player2}"]`,
    ]) {
      expect(
        declarationsAt(selector, DESKTOP).get('min-width'),
        `${selector} min-width`,
      ).toBe('0');
    }
  });

  it('keeps the duel HUD as a grid and both player columns as flex', () => {
    const hudSelectors = [
      `.${DUEL_CLASS_NAMES.hud}`,
      `[data-testid="${DUEL_TEST_IDS.hud}"]`,
    ];
    const playerSelectors = [
      `.${DUEL_CLASS_NAMES.player}`,
      `[data-testid="${DUEL_TEST_IDS.player1}"]`,
      `[data-testid="${DUEL_TEST_IDS.player2}"]`,
    ];
    const contexts: ReadonlyArray<readonly [string, MediaContext]> = [
      ['desktop', DESKTOP],
      ['phone', PHONE],
      [
        'coarse touch',
        { width: 412, height: 915, hover: 'none', pointer: 'coarse' },
      ],
    ];
    for (const [label, context] of contexts) {
      for (const selector of hudSelectors) {
        expect(
          declarationsAt(selector, context).get('display'),
          `${selector} ${label} display`,
        ).toBe('grid');
      }
      for (const selector of playerSelectors) {
        expect(
          declarationsAt(selector, context).get('display'),
          `${selector} ${label} display`,
        ).toBe('flex');
      }
    }

    for (const [label, context] of contexts) {
      const hud: TestElement = {
        classes: [DUEL_CLASS_NAMES.hud],
        attributes: { 'data-testid': DUEL_TEST_IDS.hud },
        ancestors: [
          {
            classes: ['tetris-game'],
            attributes: { 'data-status': 'running' },
            ancestors: [],
          },
        ],
      };
      expect(
        effectiveDisplay(hud, context),
        `${label} running duel HUD display`,
      ).toBe('grid');
      expect(
        effectiveDisplay(
          {
            ...hud,
            attributes: { ...hud.attributes, hidden: true },
          },
          context,
        ),
        `${label} hidden duel HUD display`,
      ).toBe('none');
      expect(
        effectiveDisplay(
          {
            classes: [DUEL_CLASS_NAMES.player, DUEL_CLASS_NAMES.player1],
            attributes: { 'data-testid': DUEL_TEST_IDS.player1 },
            ancestors: [hud],
          },
          context,
        ),
        `${label} duel player display`,
      ).toBe('flex');
    }
  });

  it('only lets the contract parse HUD and player display selectors', () => {
    const hudOrPlayerSelectors = RULES.flatMap((rule) =>
      rule.declarations.some(([property]) => property === 'display')
        ? rule.selectors.filter((selector) =>
            /duel-(?:hud|player)/.test(selector),
          )
        : [],
    );
    expect(hudOrPlayerSelectors.length).toBeGreaterThan(0);
    for (const selector of hudOrPlayerSelectors) {
      expect(
        selector
          .trim()
          .split(/\s+/)
          .every((part) => parseCompoundSelector(part) !== null),
        `unsupported selector syntax in ${selector}`,
      ).toBe(true);
    }
  });

  it('lays out two shrinkable boards side by side without narrow overflow', () => {
    expect(
      declarationsAt(`.${DUEL_CLASS_NAMES.hud}`, DESKTOP).get(
        'grid-template-columns',
      ),
    ).toBe('repeat(2, minmax(0, 1fr))');
    expect(
      declarationsAt(`.${DUEL_CLASS_NAMES.hud}`, PHONE).get(
        'grid-template-columns',
      ),
    ).toBe('repeat(2, minmax(0, 1fr))');

    const stageSelectors = [
      `.${DUEL_CLASS_NAMES.hud} .tetris-stage`,
      `.${DUEL_CLASS_NAMES.player} .tetris-stage`,
    ];
    for (const selector of stageSelectors) {
      const declarations = declarationsAt(selector, DESKTOP);
      const width = declarations.get('width') ?? '';
      expect(width, `${selector} width (${width})`).toMatch(
        /^min\(\s*100%\s*,\s*clamp\(180px,\s*30dvh,\s*320px\)\s*\)$/,
      );
      expect(declarations.get('max-width'), `${selector} max-width`).toBe(
        '100%',
      );
      expect(declarations.get('min-width'), `${selector} min-width`).toBe('0');
    }

    for (const selector of NARROW_LAYOUT_SELECTORS) {
      expect(
        declarationsAt(selector, PHONE).get('min-width'),
        `${selector} min-width`,
      ).toBe('0');
    }

    const result = declarationsAt(`.${DUEL_CLASS_NAMES.result}`, PHONE);
    expect(result.get('max-width')).toBe('100%');
    const width = result.get('width') ?? '';
    expect(width, `result width (${width})`).toMatch(
      /^min\(380px,\s*100%\)$/,
    );

    for (const rule of RULES) {
      if (rule.media !== null && !mediaMatches(rule.media, PHONE)) {
        continue;
      }
      if (!rule.selectors.some(isDuelSelector)) {
        continue;
      }
      for (const [property, value] of rule.declarations) {
        if (property !== 'width' && property !== 'min-width') {
          continue;
        }
        const match = /^(\d+(?:\.\d+)?)px$/.exec(value);
        if (match !== null) {
          expect(
            Number(match[1]),
            `${rule.selectors.join(', ')} ${property}: ${value}`,
          ).toBeLessThanOrEqual(320);
        }
      }
    }
  });

  it('reuses the existing CSS variables for duel surfaces', () => {
    const expectations: ReadonlyArray<{
      readonly selectors: readonly string[];
      readonly uses: ReadonlyArray<readonly [string, string]>;
    }> = [
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.start}`,
          `[data-testid="${DUEL_TEST_IDS.start}"]`,
        ],
        uses: [['color', '--pink']],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.player}`,
          `[data-testid="${DUEL_TEST_IDS.player1}"]`,
          `[data-testid="${DUEL_TEST_IDS.player2}"]`,
        ],
        uses: [['border', '--border']],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.playerLabel}`,
          `[data-testid="${DUEL_TEST_IDS.player1Label}"]`,
          `[data-testid="${DUEL_TEST_IDS.player2Label}"]`,
        ],
        uses: [
          ['color', '--muted'],
          ['font-family', '--font-mono'],
        ],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.playerScore}`,
          `[data-testid="${DUEL_TEST_IDS.player1Score}"]`,
          `[data-testid="${DUEL_TEST_IDS.player2Score}"]`,
        ],
        uses: [['color', '--text']],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.resultTitle}`,
          `[data-testid="${DUEL_TEST_IDS.resultTitle}"]`,
        ],
        uses: [['color', '--text']],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.playAgain}`,
          `[data-testid="${DUEL_TEST_IDS.playAgain}"]`,
        ],
        uses: [['background', '--pink']],
      },
      {
        selectors: [
          `.${DUEL_CLASS_NAMES.backToLobby}`,
          `[data-testid="${DUEL_TEST_IDS.backToLobby}"]`,
        ],
        uses: [
          ['border', '--border-strong'],
          ['color', '--text'],
        ],
      },
    ];
    for (const { selectors, uses } of expectations) {
      for (const selector of selectors) {
        const declarations = declarationsAt(selector, DESKTOP);
        for (const [property, variable] of uses) {
          const value = declarations.get(property);
          expect(
            value,
            `${selector} ${property} should use var(${variable})`,
          ).toContain(`var(${variable})`);
        }
      }
    }
  });

  it('reuses the single-player terminal fixed scroll layer for duel settlement', () => {
    const base = declarationsAt(`.${DUEL_CLASS_NAMES.overlay}`, DESKTOP);
    expect(base.get('position')).toBe('absolute');
    expect(base.get('inset')).toBe('0');
    expect(base.get('z-index')).toBe('3');

    const overlaySelectors = [
      '.tetris-game[data-status="gameover"] .tetris-duel-overlay:not([hidden])',
      '.tetris-game[data-status="gameover"] [data-testid="duel-overlay"]:not([hidden])',
    ];
    for (const selector of overlaySelectors) {
      const declarations = declarationsAt(selector, DESKTOP);
      expect(declarations.get('position'), `${selector} position`).toBe(
        'fixed',
      );
      expect(declarations.get('inset'), `${selector} inset`).toBe('0');
      expect(declarations.get('z-index'), `${selector} z-index`).toBe('40');
      expect(declarations.get('display'), `${selector} display`).toBe('flex');
      expect(
        declarations.get('flex-direction'),
        `${selector} flex-direction`,
      ).toBe('column');
      expect(
        declarations.get('align-items'),
        `${selector} align-items`,
      ).toBe('center');
      expect(
        declarations.get('justify-content'),
        `${selector} justify-content`,
      ).toBe('flex-start');
      expect(declarations.get('padding'), `${selector} padding`).toBe('12px');
      expect(
        declarations.get('overflow-x'),
        `${selector} overflow-x`,
      ).toBe('hidden');
      expect(declarations.get('overflow-y'), `${selector} overflow-y`).toBe(
        'auto',
      );
      expect(
        declarations.get('overscroll-behavior'),
        `${selector} overscroll-behavior`,
      ).toBe('contain');
    }

    for (const selector of [
      '.tetris-game[data-status="gameover"] .tetris-duel-result',
      '.tetris-game[data-status="gameover"] [data-testid="tetris-duel-result"]',
    ]) {
      expect(
        declarationsAt(selector, DESKTOP).get('margin-block'),
        `${selector} margin-block`,
      ).toBe('auto');
    }

    const terminalRules = RULES.filter((rule) =>
      rule.selectors.some((selector) => overlaySelectors.includes(selector)),
    );
    expect(terminalRules.length).toBeGreaterThan(0);
    for (const rule of terminalRules) {
      expect(rule.media, rule.selectors.join(', ')).toBeNull();
    }
  });

  it('honours hidden on the duel entry, HUD and overlay layers', () => {
    for (const selector of [
      `.${DUEL_CLASS_NAMES.entry}[hidden]`,
      `.${DUEL_CLASS_NAMES.start}[hidden]`,
      `[data-testid="${DUEL_TEST_IDS.start}"][hidden]`,
      `.${DUEL_CLASS_NAMES.hud}[hidden]`,
      `[data-testid="${DUEL_TEST_IDS.hud}"][hidden]`,
      `.${DUEL_CLASS_NAMES.overlay}[hidden]`,
      `[data-testid="${DUEL_TEST_IDS.overlay}"][hidden]`,
    ]) {
      expect(
        declarationsAt(selector, DESKTOP).get('display'),
        selector,
      ).toBe('none');
    }

    for (const hidden of [true, false]) {
      const overlay: TestElement = {
        classes: [DUEL_CLASS_NAMES.overlay],
        attributes: {
          'data-testid': DUEL_TEST_IDS.overlay,
          ...(hidden ? { hidden: true } : {}),
        },
        ancestors: [
          {
            classes: ['tetris-game'],
            attributes: { 'data-status': 'gameover' },
            ancestors: [],
          },
        ],
      };
      expect(
        effectiveDisplay(overlay, DESKTOP),
        `duel overlay hidden=${hidden}`,
      ).toBe(hidden ? 'none' : 'flex');
    }
  });
});
