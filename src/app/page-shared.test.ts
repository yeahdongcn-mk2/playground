// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as pageShared from './page-shared';
import { failure as sharedFailure } from '../share/failure';
import { formatNumber } from '../share/format';
import {
  actionsMarkup,
  announceStatus,
  buttonMarkup,
  canvasTextAlternative,
  cardMarkup,
  elementFromMarkup,
  emptyMarkup,
  entryMarkup,
  failure,
  feedbackRegionsMarkup,
  formatCount,
  formatDuration,
  FRAMEWORK_DOC_URL,
  homeButtonMarkup,
  isRenderableEntry,
  listMarkup,
  liveRegionMarkup,
  loadingStatusMarkup,
  localDateTimeParts,
  noticeMarkup,
  pageElement,
  REPO_URL,
  reportNumberParts,
  requireDocument,
  resultLabel,
  sortedEntries,
  type RenderableEntry,
} from './page-shared';

type TestEntryGuard<T extends RenderableEntry = RenderableEntry> = (
  entry: RenderableEntry,
) => entry is T;

type TestAttributes = Readonly<
  Record<string, string | number | boolean | null | undefined>
>;

const PAGE_SHARED_SOURCE = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'page-shared.ts'),
  'utf8',
);

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');

interface SourceToken {
  readonly kind: 'identifier' | 'string' | 'number' | 'punctuation';
  readonly value: string;
}

const REGEX_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'do',
  'else',
  'extends',
  'in',
  'instanceof',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

/** Whether a `/` after these tokens opens a regex instead of division. */
function canStartRegexLiteral(tokens: readonly SourceToken[]): boolean {
  const previous = tokens[tokens.length - 1];
  if (previous === undefined) {
    return true;
  }
  if (previous.kind === 'identifier') {
    return REGEX_PREFIX_KEYWORDS.has(previous.value);
  }
  if (previous.kind === 'number' || previous.kind === 'string') {
    return false;
  }
  return previous.value !== ')' && previous.value !== ']';
}

/** Tokenize enough of a module to read its static import declarations. */
function sourceTokens(source: string): SourceToken[] {
  const tokens: SourceToken[] = [];
  const length = source.length;
  let index = 0;

  function skipRegex(): void {
    index += 1;
    let inCharacterClass = false;
    while (index < length) {
      const char = source[index];
      if (char === '\\') {
        index += 2;
        continue;
      }
      if (char === '\n' || char === '\r') {
        break;
      }
      if (char === '[') {
        inCharacterClass = true;
      } else if (char === ']') {
        inCharacterClass = false;
      } else if (char === '/' && !inCharacterClass) {
        index += 1;
        break;
      }
      index += 1;
    }
    while (index < length && /[a-z]/i.test(source[index] ?? '')) {
      index += 1;
    }
  }

  function skipQuoted(quote: string): string {
    let value = '';
    index += 1;
    while (index < length) {
      const char = source[index];
      if (char === '\\') {
        value += source[index + 1] ?? '';
        index += 2;
        continue;
      }
      index += 1;
      if (char === quote) {
        break;
      }
      value += char ?? '';
    }
    return value;
  }

  function skipLineComment(): void {
    while (index < length && source[index] !== '\n') {
      index += 1;
    }
  }

  function skipBlockComment(): void {
    const end = source.indexOf('*/', index + 2);
    index = end === -1 ? length : end + 2;
  }

  function skipTemplate(): void {
    index += 1;
    while (index < length) {
      const char = source[index];
      if (char === '\\') {
        index += 2;
      } else if (char === '`') {
        index += 1;
        return;
      } else if (char === '$' && source[index + 1] === '{') {
        index += 2;
        skipBraced();
      } else {
        index += 1;
      }
    }
  }

  function skipBraced(): void {
    let depth = 1;
    while (index < length && depth > 0) {
      const char = source[index];
      if (char === "'" || char === '"') {
        skipQuoted(char);
      } else if (char === '`') {
        skipTemplate();
      } else if (char === '/' && source[index + 1] === '/') {
        skipLineComment();
      } else if (char === '/' && source[index + 1] === '*') {
        skipBlockComment();
      } else {
        if (char === '{') {
          depth += 1;
        } else if (char === '}') {
          depth -= 1;
        }
        index += 1;
      }
    }
  }

  while (index < length) {
    const char = source[index];
    if (char === undefined) {
      break;
    }
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === '/' && source[index + 1] === '/') {
      skipLineComment();
      continue;
    }
    if (char === '/' && source[index + 1] === '*') {
      skipBlockComment();
      continue;
    }
    if (char === '/' && canStartRegexLiteral(tokens)) {
      skipRegex();
      continue;
    }
    if (char === "'" || char === '"') {
      tokens.push({ kind: 'string', value: skipQuoted(char) });
      continue;
    }
    if (char === '`') {
      skipTemplate();
      tokens.push({ kind: 'string', value: '' });
      continue;
    }
    if (/[A-Za-z_$]/.test(char)) {
      let end = index + 1;
      while (end < length && /[\w$]/.test(source[end] ?? '')) {
        end += 1;
      }
      tokens.push({ kind: 'identifier', value: source.slice(index, end) });
      index = end;
      continue;
    }
    if (/[0-9]/.test(char)) {
      let end = index + 1;
      while (end < length && /[0-9A-Za-z_.]/.test(source[end] ?? '')) {
        end += 1;
      }
      tokens.push({ kind: 'number', value: source.slice(index, end) });
      index = end;
      continue;
    }
    tokens.push({ kind: 'punctuation', value: char });
    index += 1;
  }
  return tokens;
}

const PAGE_SHARED_IMPORT = /(?:^|\/)page-shared(?:\.[cm]?[jt]sx?)?$/;

function collectSpecifier(
  tokens: readonly SourceToken[],
  start: number,
  end: number,
  names: string[],
): void {
  let position = start;
  while (
    position < end &&
    tokens[position]?.kind === 'punctuation' &&
    tokens[position]?.value === ','
  ) {
    position += 1;
  }
  const first = tokens[position];
  if (position >= end || first === undefined) {
    return;
  }
  const second = position + 1 < end ? tokens[position + 1] : undefined;
  if (
    first.kind === 'identifier' &&
    first.value === 'type' &&
    second !== undefined &&
    !(second.kind === 'identifier' && second.value === 'as')
  ) {
    return;
  }
  if (first.kind === 'identifier' || first.kind === 'string') {
    names.push(first.value);
  }
}

function collectNamedImports(
  tokens: readonly SourceToken[],
  start: number,
  end: number,
  names: string[],
): void {
  let depth = 0;
  let specifierStart = -1;
  for (let scan = start; scan < end; scan += 1) {
    const token = tokens[scan];
    if (token?.kind !== 'punctuation') {
      continue;
    }
    if (token.value === '{') {
      depth += 1;
      if (depth === 1) {
        specifierStart = scan + 1;
      }
    } else if (token.value === '}') {
      if (depth === 1 && specifierStart !== -1) {
        collectSpecifier(tokens, specifierStart, scan, names);
        specifierStart = -1;
      }
      depth -= 1;
    } else if (
      token.value === ',' &&
      depth === 1 &&
      specifierStart !== -1
    ) {
      collectSpecifier(tokens, specifierStart, scan, names);
      specifierStart = scan + 1;
    }
  }
}

/** Named runtime value bindings one module imports from page-shared. */
function importedPageSharedNames(source: string): string[] {
  const tokens = sourceTokens(source);
  const names: string[] = [];
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index];
    index += 1;
    if (token?.kind !== 'identifier' || token.value !== 'import') {
      continue;
    }
    const first = tokens[index];
    if (
      first === undefined ||
      first.kind === 'string' ||
      (first.kind === 'punctuation' &&
        (first.value === '(' || first.value === '.'))
    ) {
      continue;
    }
    let typeOnly = false;
    if (first.kind === 'identifier' && first.value === 'type') {
      const next = tokens[index + 1];
      const isTypeOnlyPrefix =
        next !== undefined &&
        (next.value === '{' ||
          next.value === '*' ||
          (next.kind === 'identifier' && next.value !== 'from'));
      if (isTypeOnlyPrefix) {
        typeOnly = true;
        index += 1;
      }
    }
    const clauseStart = index;
    let depth = 0;
    let fromIndex = -1;
    for (let scan = clauseStart; scan < tokens.length; scan += 1) {
      const current = tokens[scan];
      if (current === undefined) {
        break;
      }
      if (current.kind === 'punctuation') {
        if (current.value === '{') {
          depth += 1;
        } else if (current.value === '}') {
          depth -= 1;
        } else if (current.value === ';' && depth === 0) {
          break;
        }
      }
      if (
        depth === 0 &&
        current.kind === 'identifier' &&
        current.value === 'from'
      ) {
        fromIndex = scan;
        break;
      }
    }
    if (fromIndex === -1) {
      continue;
    }
    const specifier = tokens[fromIndex + 1];
    index = fromIndex + 1;
    if (
      specifier?.kind !== 'string' ||
      !PAGE_SHARED_IMPORT.test(specifier.value)
    ) {
      continue;
    }
    if (!typeOnly) {
      collectNamedImports(tokens, clauseStart, fromIndex, names);
    }
  }
  return names;
}

const TEST_SOURCE_PATTERN =
  /(?:^|\/)(?:tests|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** Runtime modules only; tests must not keep an export alive by themselves. */
function isRuntimeSource(file: string): boolean {
  return !TEST_SOURCE_PATTERN.test(file);
}

/** Every script file under the repository's source, test and tooling roots. */
function repositorySourceFiles(): string[] {
  const files: string[] = [];
  const visit = (relative: string): void => {
    for (const entry of readdirSync(join(REPO_ROOT, relative), {
      withFileTypes: true,
    })) {
      const path = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (
          entry.name === 'node_modules' ||
          entry.name === 'dist' ||
          entry.name === 'evidence'
        ) {
          continue;
        }
        visit(path);
      } else if (/\.(ts|tsx|mts|js|mjs)$/.test(entry.name)) {
        files.push(path);
      }
    }
  };
  for (const root of ['src', 'tests', 'scripts', 'server']) {
    visit(root);
  }
  return files;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('requireDocument', () => {
  it('returns an explicitly injected document', () => {
    const other = document.implementation.createHTMLDocument('other');
    expect(requireDocument(other, '战绩册页面')).toBe(other);
  });

  it('returns the ambient document when no candidate is given', () => {
    expect(requireDocument()).toBe(document);
  });

  it('accepts a document-shaped injection', () => {
    const fake = {
      createElement: () => ({}),
      querySelector: () => null,
    } as unknown as Document;
    expect(requireDocument(fake)).toBe(fake);
  });

  it('rejects a candidate missing one document method', () => {
    expect(() =>
      requireDocument({ createElement: () => ({}) } as unknown as Document),
    ).toThrow(TypeError);
    expect(() =>
      requireDocument({ querySelector: () => null } as unknown as Document),
    ).toThrow(TypeError);
  });

  it('throws the page-specific error when no browser document exists', () => {
    vi.stubGlobal('document', undefined);
    expect(() => requireDocument()).toThrow('页面需要在浏览器文档中渲染');
    expect(() => requireDocument(undefined, '幽灵墙页面')).toThrow(
      '幽灵墙页面需要在浏览器文档中渲染',
    );
  });

  it('rejects illegal candidates and page labels', () => {
    expect(() => requireDocument(null as unknown as Document)).toThrow(
      '页面需要一个有效的 Document',
    );
    expect(() => requireDocument({} as Document)).toThrow(
      '页面需要一个有效的 Document',
    );
    expect(() => requireDocument('doc' as unknown as Document)).toThrow(
      TypeError,
    );
    expect(() => requireDocument(undefined, '')).toThrow(
      'Expected a page name.',
    );
    expect(() => requireDocument(undefined, 1 as unknown as string)).toThrow(
      'Expected a page name.',
    );
  });
});

describe('elementFromMarkup', () => {
  it('parses shared helper markup into a detached element', () => {
    const element = elementFromMarkup(
      document,
      buttonMarkup({ content: '返回大厅', href: '#/', testId: 'home' }),
    );
    expect(element.tagName).toBe('A');
    expect(element.getAttribute('href')).toBe('#/');
    expect(element.getAttribute('data-testid')).toBe('home');
    expect(element.textContent).toBe('返回大厅');
    expect(element.isConnected).toBe(false);
    expect(element.ownerDocument).toBe(document);
  });

  it('keeps the injected document as the ownerDocument', () => {
    const other = document.implementation.createHTMLDocument('other');
    const element = elementFromMarkup(
      other,
      cardMarkup({ className: 'card', content: '<h1>标题</h1>' }),
    );
    expect(element.tagName).toBe('ARTICLE');
    expect(element.ownerDocument).toBe(other);
    expect(element.ownerDocument).not.toBe(document);
    expect(element.isConnected).toBe(false);
    expect(element.querySelector('h1')?.ownerDocument).toBe(other);
  });

  it('throws on empty or text-only markup with the default copy', () => {
    for (const markup of ['', '   ', 'text only']) {
      expect(() => elementFromMarkup(document, markup)).toThrow(
        '页面模板为空',
      );
    }
  });

  it('uses a caller-supplied empty-template message', () => {
    expect(() =>
      elementFromMarkup(document, '', '战报页面模板为空'),
    ).toThrow(new Error('战报页面模板为空'));
    expect(() =>
      elementFromMarkup(document, '', '成就墙页面模板为空'),
    ).toThrow('成就墙页面模板为空');
  });

  it('rejects invalid documents, markup and messages', () => {
    expect(() => elementFromMarkup(document, 1 as never)).toThrow(TypeError);
    expect(() => elementFromMarkup({} as Document, '<p>x</p>')).toThrow(
      TypeError,
    );
    expect(() =>
      elementFromMarkup(
        { createElement: () => ({}) } as unknown as Document,
        '<p>x</p>',
      ),
    ).toThrow(TypeError);
    expect(() => elementFromMarkup(document, '<p>x</p>', '')).toThrow(
      TypeError,
    );
    expect(() =>
      elementFromMarkup(document, '<p>x</p>', 1 as never),
    ).toThrow(TypeError);
  });

  it('source guard: never reaches for the global document', () => {
    const match =
      /export function elementFromMarkup\([\s\S]*?\n\}/.exec(
        PAGE_SHARED_SOURCE,
      );
    expect(match, 'elementFromMarkup must be exported').not.toBeNull();
    expect(match?.[0] ?? '').not.toMatch(/\bdocument\./);
  });
});

describe('homeButtonMarkup', () => {
  it('builds the standard home link in ghost and primary variants', () => {
    expect(homeButtonMarkup({ testId: 'sample-home' })).toBe(
      '<a class="button button--ghost" href="#/" data-testid="sample-home">返回大厅</a>',
    );
    expect(
      homeButtonMarkup({
        testId: 'sample-home',
        variant: 'primary',
        className: 'sample-page__home',
      }),
    ).toBe(
      '<a class="button button--primary sample-page__home" href="#/" data-testid="sample-home">返回大厅</a>',
    );
    expect(
      homeButtonMarkup({ testId: 'sample-home', variant: 'ghost' }),
    ).toBe(
      '<a class="button button--ghost" href="#/" data-testid="sample-home">返回大厅</a>',
    );
  });
});

describe('pageElement', () => {
  it('builds a page section with the shared header skeleton', () => {
    const element = pageElement(
      document,
      'sample-page',
      'sample-title',
      {
        kicker: 'SAMPLE · 示例',
        title: '示例<页>',
        intro: '说明"文本"',
        introClassName: 'sample-page__lede',
        summary: {
          className: 'sample-page__summary',
          testId: 'sample-summary',
          content: '1 / 2',
        },
      },
      '<div data-testid="sample-body"></div>',
      'sample-page',
    );
    expect(element.tagName).toBe('SECTION');
    expect(element.className).toBe('sample-page');
    expect(element.getAttribute('aria-labelledby')).toBe('sample-title');
    expect(element.getAttribute('data-testid')).toBe('sample-page');
    expect(element.querySelector('header')?.className).toBe(
      'sample-page__header',
    );
    expect(element.querySelector('.panel-kicker')?.textContent).toBe(
      'SAMPLE · 示例',
    );
    expect(element.querySelector('h1')?.id).toBe('sample-title');
    expect(element.querySelector('h1')?.textContent).toBe('示例<页>');
    expect(element.querySelector('.sample-page__summary')?.textContent).toBe(
      '1 / 2',
    );
    expect(element.querySelector('.sample-page__lede')?.textContent).toBe(
      '说明"文本"',
    );
    expect(element.querySelector('[data-testid="sample-body"]')).not.toBeNull();
  });

  it('omits the header and test id when they are not requested', () => {
    const element = pageElement(
      document,
      'report-page report-page--error',
      'report-title',
      undefined,
      '<p id="report-title">报告</p>',
    );
    expect(element.className).toBe('report-page report-page--error');
    expect(element.hasAttribute('data-testid')).toBe(false);
    expect(element.querySelector('header')).toBeNull();
    expect(element.querySelector('h1')).toBeNull();
  });

  it('accepts a class-only page without optional header fields', () => {
    const element = pageElement(
      document,
      'minimal-page',
      'minimal-title',
      undefined,
      '<p>body</p>',
    );
    expect(element.className).toBe('minimal-page');
    expect(element.getAttribute('aria-labelledby')).toBe('minimal-title');
    expect(element.hasAttribute('data-testid')).toBe(false);
    expect(element.querySelector('header')).toBeNull();
    expect(element.innerHTML).toBe('<p>body</p>');
  });
});

describe('buttonMarkup', () => {
  it('builds a default ghost button with a test id', () => {
    expect(buttonMarkup({ content: '导出存档', testId: 'save-export' })).toBe(
      '<button class="button button--ghost" type="button" data-testid="save-export">导出存档</button>',
    );
  });

  it('treats a null variant as its default', () => {
    expect(
      buttonMarkup({
        content: 'x',
        variant: null as never,
      }),
    ).toBe(
      '<button class="button button--ghost" type="button">x</button>',
    );
  });

  it('escapes accessibility attributes on an anchor', () => {
    expect(
      buttonMarkup({
        content: 'x',
        href: '#/a?b="c"',
        testId: 'id"q',
        describedBy: 'why<&',
      }),
    ).toBe(
      '<a class="button button--ghost" href="#/a?b=&quot;c&quot;" data-testid="id&quot;q" aria-describedby="why&lt;&amp;">x</a>',
    );
  });

  it('builds a primary anchor with extra classes and accessibility attributes', () => {
    expect(
      buttonMarkup({
        content: '开始 <span aria-hidden="true">→</span>',
        variant: 'primary',
        className: 'hero-entry',
        href: '#/games/zhen-sha',
        testId: 'enter-zhen-sha',
        describedBy: 'hero-reason',
        expanded: false,
        attributes: { 'data-kind': 'play', hidden: false },
      }),
    ).toBe(
      '<a class="button button--primary hero-entry" href="#/games/zhen-sha" data-testid="enter-zhen-sha" aria-describedby="hero-reason" aria-expanded="false" data-kind="play">开始 <span aria-hidden="true">→</span></a>',
    );
  });

  it('builds a disabled button with a described reason and boolean attributes', () => {
    expect(
      buttonMarkup({
        content: '导入存档',
        testId: 'save-import',
        disabled: true,
        describedBy: 'save-import-reason',
        expanded: true,
        attributes: { hidden: true, 'data-x': 3 },
      }),
    ).toBe(
      '<button class="button button--ghost" type="button" data-testid="save-import" disabled aria-describedby="save-import-reason" aria-expanded="true" hidden data-x="3">导入存档</button>',
    );
  });

  it('escapes attribute values on a default-type button', () => {
    expect(
      buttonMarkup({
        content: '提交',
        variant: 'primary',
        className: 'a"b',
        attributes: { title: `x"y<&` },
      }),
    ).toBe(
      '<button class="button button--primary a&quot;b" type="button" title="x&quot;y&lt;&amp;">提交</button>',
    );
  });

  it('rejects illegal options', () => {
    expect(() => buttonMarkup(null as never)).toThrow(TypeError);
    expect(() => buttonMarkup([] as never)).toThrow(TypeError);
    expect(() => buttonMarkup({ content: 1 as never })).toThrow(TypeError);
    expect(() =>
      buttonMarkup({ content: 'x', variant: 'danger' as never }),
    ).toThrow(TypeError);
    expect(() => buttonMarkup({ content: 'x', className: 1 as never })).toThrow(
      TypeError,
    );
    expect(() => buttonMarkup({ content: 'x', href: '' })).toThrow(TypeError);
    expect(() => buttonMarkup({ content: 'x', href: 1 as never })).toThrow(
      TypeError,
    );
    expect(() => buttonMarkup({ content: 'x', href: '#/', disabled: true })).toThrow(
      TypeError,
    );
    expect(() => buttonMarkup({ content: 'x', disabled: 'yes' as never })).toThrow(
      TypeError,
    );
    expect(() => buttonMarkup({ content: 'x', expanded: 'yes' as never })).toThrow(
      TypeError,
    );
    expect(() => buttonMarkup({ content: 'x', testId: '' })).toThrow(TypeError);
    expect(() =>
      buttonMarkup({ content: 'x', describedBy: '' }),
    ).toThrow(TypeError);
    expect(() =>
      buttonMarkup({ content: 'x', attributes: { 'bad name': 'x' } }),
    ).toThrow(TypeError);
    expect(() =>
      buttonMarkup({
        content: 'x',
        attributes: { title: {} as unknown as string },
      }),
    ).toThrow(TypeError);
    expect(() =>
      buttonMarkup({ content: 'x', attributes: [] as unknown as TestAttributes }),
    ).toThrow(TypeError);
  });
});

describe('cardMarkup', () => {
  it('builds an article card by default', () => {
    expect(
      cardMarkup({ className: 'feature-card', content: '<h3>标题</h3>' }),
    ).toBe('<article class="feature-card"><h3>标题</h3></article>');
  });

  it('builds an anchor card with href, test id, label and attributes', () => {
    expect(
      cardMarkup({
        className: 'game-card',
        content: '正文',
        href: '#/games/snake',
        testId: 'game-card-snake',
        ariaLabelledBy: 'snake-title',
        attributes: { style: '--game-accent: #a3e635' },
      }),
    ).toBe(
      '<a class="game-card" href="#/games/snake" data-testid="game-card-snake" aria-labelledby="snake-title" style="--game-accent: #a3e635">正文</a>',
    );
  });

  it('treats a null tag as the default article or anchor', () => {
    expect(
      cardMarkup({ className: 'c', content: 'x', tag: null as never }),
    ).toBe('<article class="c">x</article>');
    expect(
      cardMarkup({
        className: 'c',
        content: 'x',
        tag: null as never,
        href: '#/',
      }),
    ).toBe('<a class="c" href="#/">x</a>');
  });

  it('supports explicit section/div tags and empty content', () => {
    expect(
      cardMarkup({
        className: 'settings-card',
        tag: 'section',
        ariaLabelledBy: 'sound-title',
        content: '',
      }),
    ).toBe(
      '<section class="settings-card" aria-labelledby="sound-title"></section>',
    );
    expect(
      cardMarkup({ className: 'plain', tag: 'div', content: 'x' }),
    ).toBe('<div class="plain">x</div>');
  });

  it('rejects illegal options and tag/href combinations', () => {
    expect(() => cardMarkup(null as never)).toThrow(TypeError);
    expect(() => cardMarkup({ className: '', content: 'x' })).toThrow(TypeError);
    expect(() => cardMarkup({ className: 1 as never, content: 'x' })).toThrow(
      TypeError,
    );
    expect(() => cardMarkup({ className: 'c', content: 1 as never })).toThrow(
      TypeError,
    );
    expect(() =>
      cardMarkup({ className: 'c', content: 'x', tag: 'main' as never }),
    ).toThrow(TypeError);
    expect(() =>
      cardMarkup({ className: 'c', content: 'x', tag: 'a' }),
    ).toThrow(TypeError);
    expect(() =>
      cardMarkup({ className: 'c', content: 'x', tag: 'article', href: '#/' }),
    ).toThrow(TypeError);
    expect(() =>
      cardMarkup({ className: 'c', content: 'x', href: '' }),
    ).toThrow(TypeError);
    expect(() =>
      cardMarkup({ className: 'c', content: 'x', testId: '' }),
    ).toThrow(TypeError);
    expect(() =>
      cardMarkup({ className: 'c', content: 'x', ariaLabelledBy: '' }),
    ).toThrow(TypeError);
  });
});

describe('actionsMarkup', () => {
  it('builds an action group and omits falsy items', () => {
    expect(
      actionsMarkup({
        className: 'records-page__actions',
        items: ['<button>a</button>', false, null, undefined, '<a>b</a>'],
      }),
    ).toBe(
      '<div class="records-page__actions"><button>a</button><a>b</a></div>',
    );
  });

  it('rejects primitive options values', () => {
    expect(() => actionsMarkup('actions' as never)).toThrow(TypeError);
    expect(() => actionsMarkup(1 as never)).toThrow(TypeError);
  });

  it('handles empty and all-falsy item lists', () => {
    expect(actionsMarkup({ className: 'actions', items: [] })).toBe(
      '<div class="actions"></div>',
    );
    expect(
      actionsMarkup({ className: 'actions', items: [false, null, undefined] }),
    ).toBe('<div class="actions"></div>');
  });

  it('rejects illegal options and items', () => {
    expect(() => actionsMarkup(null as never)).toThrow(TypeError);
    expect(() => actionsMarkup({ className: '', items: [] })).toThrow(TypeError);
    expect(() =>
      actionsMarkup({ className: 'a', items: 'x' as unknown as [] }),
    ).toThrow(TypeError);
    expect(() =>
      actionsMarkup({ className: 'a', items: [1 as unknown as string] }),
    ).toThrow(TypeError);
  });
});

describe('listMarkup', () => {
  it('renders each item with its index and wraps the list', () => {
    const seen: Array<[string, number]> = [];
    expect(
      listMarkup({
        className: 'records-page__list',
        testId: 'records-list',
        items: ['a', 'b'],
        item: (item, index) => {
          seen.push([item, index]);
          return `<li>${item}-${index}</li>`;
        },
      }),
    ).toBe(
      '<ul class="records-page__list" data-testid="records-list"><li>a-0</li><li>b-1</li></ul>',
    );
    expect(seen).toEqual([
      ['a', 0],
      ['b', 1],
    ]);
  });

  it('renders an empty list without calling the item renderer', () => {
    let calls = 0;
    expect(
      listMarkup({
        className: 'list',
        items: [],
        item: () => {
          calls += 1;
          return '<li>x</li>';
        },
      }),
    ).toBe('<ul class="list"></ul>');
    expect(calls).toBe(0);
  });

  it('escapes the test id', () => {
    expect(
      listMarkup({
        className: 'l',
        items: [],
        item: () => '',
        testId: 't"q',
      }),
    ).toBe('<ul class="l" data-testid="t&quot;q"></ul>');
  });

  it('rejects illegal options and non-string item results', () => {
    expect(() => listMarkup(null as never)).toThrow(TypeError);
    expect(() =>
      listMarkup({ className: '', items: [], item: () => '' }),
    ).toThrow(TypeError);
    expect(() =>
      listMarkup({ className: 'l', items: 1 as unknown as [], item: () => '' }),
    ).toThrow(TypeError);
    expect(() =>
      listMarkup({ className: 'l', items: [], item: 1 as never }),
    ).toThrow(TypeError);
    expect(() =>
      listMarkup({
        className: 'l',
        items: [1],
        item: () => 1 as unknown as string,
      }),
    ).toThrow(TypeError);
    expect(() =>
      listMarkup({ className: 'l', items: [], item: () => '', testId: '' }),
    ).toThrow(TypeError);
  });
});

describe('emptyMarkup', () => {
  it('builds an empty state with escaped title/text and default classes', () => {
    expect(
      emptyMarkup({
        className: 'ghosts-page__empty',
        testId: 'ghosts-empty',
        tabIndex: -1,
        title: '还没有<幽灵>',
        text: `在镇煞里打完一局 & 再来。`,
        actions: '<a class="button">去镇煞</a>',
      }),
    ).toBe(
      '<div class="ghosts-page__empty" data-testid="ghosts-empty" tabindex="-1"><p class="ghosts-page__empty-title">还没有&lt;幽灵&gt;</p><p class="ghosts-page__empty-text">在镇煞里打完一局 &amp; 再来。</p><div class="ghosts-page__empty-actions"><a class="button">去镇煞</a></div></div>',
    );
  });

  it('omits text and actions and keeps the default classes', () => {
    expect(
      emptyMarkup({
        className: 'daily-page__empty',
        testId: 'daily-invalid',
        title: '日期不可用',
      }),
    ).toBe(
      '<div class="daily-page__empty" data-testid="daily-invalid"><p class="daily-page__empty-title">日期不可用</p></div>',
    );
    expect(
      emptyMarkup({
        className: 'c',
        title: '',
        text: '',
        actions: '',
        tabIndex: 0,
      }),
    ).toBe(
      '<div class="c" tabindex="0"><p class="c-title"></p><p class="c-text"></p><div class="c-actions"></div></div>',
    );
  });

  it('rejects non-finite tab indexes and primitive options', () => {
    for (const tabIndex of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      expect(() =>
        emptyMarkup({ className: 'c', title: 'x', tabIndex }),
      ).toThrow(TypeError);
    }
    expect(() => emptyMarkup('empty' as never)).toThrow(TypeError);
  });

  it('rejects illegal options', () => {
    expect(() => emptyMarkup(null as never)).toThrow(TypeError);
    expect(() =>
      emptyMarkup({ className: '', title: 'x' }),
    ).toThrow(TypeError);
    expect(() =>
      emptyMarkup({ className: 'c', title: 1 as never }),
    ).toThrow(TypeError);
    expect(() =>
      emptyMarkup({ className: 'c', title: 'x', text: 1 as never }),
    ).toThrow(TypeError);
    expect(() =>
      emptyMarkup({ className: 'c', title: 'x', actions: 1 as never }),
    ).toThrow(TypeError);
    expect(() =>
      emptyMarkup({ className: 'c', title: 'x', testId: '' }),
    ).toThrow(TypeError);
    expect(() =>
      emptyMarkup({ className: 'c', title: 'x', tabIndex: 1.5 }),
    ).toThrow(TypeError);
    expect(() =>
      emptyMarkup({ className: 'c', title: 'x', tabIndex: '1' as never }),
    ).toThrow(TypeError);
  });
});

describe('entryMarkup', () => {
  it('builds an interactive anchor row with trailing open markup', () => {
    expect(
      entryMarkup({
        className: 'ghosts-page__entry',
        itemClassName: 'ghosts-page__item',
        itemTestId: 'ghosts-row',
        testId: 'ghosts-entry',
        href: '#/games/zhen-sha?ghost=a"b',
        content: '<span>body</span>',
        openContent: '<span class="open">再打一局</span>',
        attributes: { 'data-at': '5', 'data-result': 'won' },
      }),
    ).toBe(
      '<li class="ghosts-page__item" data-testid="ghosts-row"><a class="ghosts-page__entry" href="#/games/zhen-sha?ghost=a&quot;b" data-testid="ghosts-entry" data-at="5" data-result="won"><span>body</span><span class="open">再打一局</span></a></li>',
    );
  });

  it('builds a non-clickable unavailable row for a null href', () => {
    expect(
      entryMarkup({
        className: 'records-page__entry',
        itemClassName: 'records-page__item',
        testId: 'records-entry',
        href: null,
        content: '<span>body</span>',
        openContent: '<span>ignored</span>',
        unavailableContent: '<span>无法生成链接</span>',
        attributes: { 'data-at': '1' },
      }),
    ).toBe(
      '<li class="records-page__item"><div class="records-page__entry records-page__entry--unavailable" data-testid="records-entry" aria-disabled="true" data-at="1"><span>body</span><span>无法生成链接</span></div></li>',
    );
  });

  it('escapes test ids while keeping unavailable ordering', () => {
    expect(
      entryMarkup({
        className: 'e"q',
        itemClassName: 'i<&',
        content: 'x',
        itemTestId: 'item"q',
        testId: 'row<&',
        attributes: { 'data-k': 'a&b' },
      }),
    ).toBe(
      '<li class="i&lt;&amp;" data-testid="item&quot;q"><div class="e&quot;q e&quot;q--unavailable" data-testid="row&lt;&amp;" aria-disabled="true" data-k="a&amp;b">x</div></li>',
    );
  });

  it('treats an omitted href as unavailable and allows empty content', () => {
    expect(
      entryMarkup({
        className: 'entry',
        itemClassName: 'item',
        content: '',
      }),
    ).toBe(
      '<li class="item"><div class="entry entry--unavailable" aria-disabled="true"></div></li>',
    );
  });

  it('rejects illegal options', () => {
    const base = {
      className: 'entry',
      itemClassName: 'item',
      content: 'x',
    };
    expect(() => entryMarkup(null as never)).toThrow(TypeError);
    expect(() => entryMarkup({ ...base, className: '' })).toThrow(TypeError);
    expect(() => entryMarkup({ ...base, itemClassName: '' })).toThrow(
      TypeError,
    );
    expect(() => entryMarkup({ ...base, content: 1 as never })).toThrow(
      TypeError,
    );
    expect(() => entryMarkup({ ...base, href: '' })).toThrow(TypeError);
    expect(() => entryMarkup({ ...base, href: 1 as never })).toThrow(TypeError);
    expect(() => entryMarkup({ ...base, testId: '' })).toThrow(TypeError);
    expect(() => entryMarkup({ ...base, itemTestId: '' })).toThrow(TypeError);
    expect(() =>
      entryMarkup({ ...base, openContent: 1 as never }),
    ).toThrow(TypeError);
    expect(() =>
      entryMarkup({ ...base, unavailableContent: 1 as never }),
    ).toThrow(TypeError);
  });
});

describe('isRenderableEntry', () => {
  interface CodedEntry extends RenderableEntry {
    readonly kind: string;
  }
  const isCodedEntry: TestEntryGuard<CodedEntry> = (
    entry: RenderableEntry,
  ): entry is CodedEntry =>
    typeof (entry as { readonly kind?: unknown }).kind === 'string';

  it('accepts a non-null object with a finite timestamp', () => {
    expect(isRenderableEntry({ at: 0 })).toBe(true);
    expect(isRenderableEntry({ at: -5, card: {} })).toBe(true);
    expect(isRenderableEntry({ at: Number.MAX_SAFE_INTEGER })).toBe(true);
  });

  it('applies an optional page-specific guard after the base check', () => {
    expect(isRenderableEntry({ at: 1, kind: 'ok' }, isCodedEntry)).toBe(true);
    expect(isRenderableEntry({ at: 1 }, isCodedEntry)).toBe(false);
    expect(
      isRenderableEntry(
        { at: 1, kind: 'ok' },
        ((entry: RenderableEntry): entry is CodedEntry => {
          void entry;
          throw new Error('boom');
        }),
      ),
    ).toBe(false);
  });

  it('rejects null, primitives, arrays and invalid timestamps', () => {
    for (const value of [
      null,
      undefined,
      0,
      'x',
      true,
      [],
      {},
      { at: Number.NaN },
      { at: Number.POSITIVE_INFINITY },
      { at: '1' },
      { at: null },
    ]) {
      expect(isRenderableEntry(value), String(value)).toBe(false);
    }
  });

  it('rejects a guard that returns a truthy non-boolean', () => {
    const truthy = (() => 1) as unknown as TestEntryGuard<RenderableEntry>;
    const falsy = (() => 0) as unknown as TestEntryGuard<RenderableEntry>;
    expect(isRenderableEntry({ at: 1 }, truthy)).toBe(false);
    expect(isRenderableEntry({ at: 1 }, falsy)).toBe(false);
  });

  it('rejects a non-function guard', () => {
    expect(() =>
      isRenderableEntry({ at: 1 }, 'nope' as unknown as TestEntryGuard),
    ).toThrow(TypeError);
  });
});

describe('sortedEntries', () => {
  interface CodedEntry extends RenderableEntry {
    readonly kind: string;
  }
  const isCodedEntry: TestEntryGuard<CodedEntry> = (
    entry: RenderableEntry,
  ): entry is CodedEntry =>
    typeof (entry as { readonly kind?: unknown }).kind === 'string';

  function source<T>(value: unknown) {
    return { list: () => value as T };
  }

  it('sorts newest first and filters invalid entries', () => {
    const raw = [
      { at: 5, id: 'middle' },
      null,
      { at: Number.NaN, id: 'bad' },
      { at: 9, id: 'newest' },
      { at: 1, id: 'oldest' },
      'not an entry',
    ];
    expect(
      sortedEntries(source<readonly unknown[]>(raw)).map(
        (entry) => (entry as { readonly id?: string }).id,
      ),
    ).toEqual(['newest', 'middle', 'oldest']);
  });

  it('keeps stable order for equal timestamps and preserves source order', () => {
    const raw = [
      { at: 5, id: 'first' },
      { at: 5, id: 'second' },
      { at: 9, id: 'newest' },
    ];
    expect(
      sortedEntries(source<readonly unknown[]>(raw)).map(
        (entry) => (entry as { readonly id?: string }).id,
      ),
    ).toEqual(['newest', 'first', 'second']);
    expect(raw.map((entry) => entry.id)).toEqual(['first', 'second', 'newest']);
  });

  it('supports a page-specific validator', () => {
    const raw = [
      { at: 2, kind: 'a' },
      { at: 1 },
      { at: 3, kind: 'b' },
    ];
    expect(
      sortedEntries(source<readonly unknown[]>(raw), {
        validate: isCodedEntry,
      }),
    ).toEqual([
      { at: 3, kind: 'b' },
      { at: 2, kind: 'a' },
    ]);
  });

  it('skips entries whose guard throws or returns a non-true value', () => {
    const throwingGuard = ((entry: RenderableEntry): entry is CodedEntry => {
      if (entry.at === 2) {
        throw new Error('boom');
      }
      return entry.at === 1;
    }) as TestEntryGuard<CodedEntry>;
    expect(
      sortedEntries(
        source<readonly unknown[]>([
          { at: 1, kind: 'a' },
          { at: 2, kind: 'b' },
          { at: 3, kind: 'c' },
        ]),
        { validate: throwingGuard },
      ),
    ).toEqual([{ at: 1, kind: 'a' }]);
    const nonBooleanGuard = (() => 'yes') as unknown as TestEntryGuard<CodedEntry>;
    expect(
      sortedEntries(source<readonly unknown[]>([{ at: 1, kind: 'a' }]), {
        validate: nonBooleanGuard,
      }),
    ).toEqual([]);
  });

  it('returns an empty list for empty, missing or malformed seams', () => {
    expect(sortedEntries(source<readonly unknown[]>([]))).toEqual([]);
    expect(sortedEntries(null)).toEqual([]);
    expect(sortedEntries(undefined)).toEqual([]);
    expect(sortedEntries(42 as never)).toEqual([]);
    expect(sortedEntries({} as never)).toEqual([]);
    expect(sortedEntries({ list: 1 } as never)).toEqual([]);
    expect(sortedEntries(source<unknown>(null))).toEqual([]);
    expect(sortedEntries(source<unknown>({ length: 1 }))).toEqual([]);
    expect(
      sortedEntries({
        list: () => {
          throw new Error('storage failed');
        },
      }),
    ).toEqual([]);
    expect(
      sortedEntries({
        get list(): () => unknown {
          throw new Error('getter failed');
        },
      }),
    ).toEqual([]);
  });

  it('returns a new array and leaves the source list untouched', () => {
    const raw = [{ at: 2 }, { at: 1 }];
    const sorted = sortedEntries(source<readonly unknown[]>(raw));
    expect(sorted).toEqual([{ at: 2 }, { at: 1 }]);
    expect(sorted).not.toBe(raw);
    expect(raw).toEqual([{ at: 2 }, { at: 1 }]);
  });

  it('calls the list method with the source as its receiver', () => {
    const raw = [{ at: 1 }];
    const seam = {
      raw,
      list() {
        return this.raw;
      },
    };
    expect(sortedEntries(seam)).toEqual(raw);
  });

  it('rejects illegal options', () => {
    const list = source<readonly unknown[]>([]);
    expect(() => sortedEntries(list, null as never)).toThrow(TypeError);
    expect(() => sortedEntries(list, [] as never)).toThrow(TypeError);
    expect(() =>
      sortedEntries(list, { validate: 'nope' as never }),
    ).toThrow(TypeError);
  });
});

describe('formatNumber', () => {
  it('formats integers and rounds fractions to three decimals', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(120)).toBe('120');
    expect(formatNumber(-12)).toBe('-12');
    expect(formatNumber(42.5)).toBe('42.5');
    expect(formatNumber(1.2345)).toBe('1.235');
    expect(formatNumber(1.2344)).toBe('1.234');
  });

  it('handles boundary values', () => {
    expect(formatNumber(-0)).toBe('0');
    expect(formatNumber(0.0004)).toBe('0');
    expect(formatNumber(-0.5)).toBe('-0.5');
    expect(formatNumber(999.9999)).toBe('1000');
    expect(formatNumber(Number.MAX_SAFE_INTEGER)).toBe('9007199254740991');
    expect(formatNumber(1e21)).toBe('1e+21');
  });

  it('degrades invalid input to zero', () => {
    for (const value of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '12',
      null,
      undefined,
      {},
      [],
      new Number(5),
    ]) {
      expect(formatNumber(value), String(value)).toBe('0');
    }
  });
});

describe('formatCount', () => {
  it('formats non-negative numbers as floored integers', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(7)).toBe('7');
    expect(formatCount(3.9)).toBe('3');
    expect(formatCount(999.99)).toBe('999');
    expect(formatCount(Number.MAX_SAFE_INTEGER)).toBe('9007199254740991');
  });

  it('degrades invalid or negative values to zero', () => {
    for (const value of [
      -1,
      -0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '12',
      null,
      undefined,
      {},
    ]) {
      expect(formatCount(value), String(value)).toBe('0');
    }
    expect(formatCount(-0)).toBe('0');
  });
});

describe('resultLabel', () => {
  it('maps known result keys', () => {
    expect(resultLabel('won')).toBe('胜利');
    expect(resultLabel('lost')).toBe('失败');
    expect(resultLabel('ended')).toBe('结束');
  });

  it('falls back for unknown, missing, inherited and non-string inputs', () => {
    for (const value of [
      'unknown',
      '',
      'WON',
      'constructor',
      'toString',
      '__proto__',
      null,
      undefined,
      1,
      {},
      { toString: () => 'won' },
    ]) {
      expect(resultLabel(value), String(value)).toBe('结果未知');
    }
  });
});

describe('formatDuration', () => {
  it('formats milliseconds as seconds with at most two decimals', () => {
    expect(formatDuration(0)).toBe('用时 0 秒');
    expect(formatDuration(1000)).toBe('用时 1 秒');
    expect(formatDuration(1234)).toBe('用时 1.23 秒');
    expect(formatDuration(1500)).toBe('用时 1.5 秒');
    expect(formatDuration(10)).toBe('用时 0.01 秒');
    expect(formatDuration(1005)).toBe('用时 1.01 秒');
  });

  it('rounds small values to zero and formats large values', () => {
    expect(formatDuration(1)).toBe('用时 0 秒');
    expect(formatDuration(1000000000)).toBe('用时 1000000 秒');
  });

  it('keeps centisecond formatting for large non-integer seconds', () => {
    expect(formatDuration(90071992547390100)).toBe(
      '用时 90071992547390.09 秒',
    );
    expect(formatDuration(92226223933721620)).toBe(
      '用时 92226223933721.63 秒',
    );
  });

  it('rounds to centiseconds at the half boundary', () => {
    expect(formatDuration(4)).toBe('用时 0 秒');
    expect(formatDuration(5)).toBe('用时 0.01 秒');
    expect(formatDuration(14)).toBe('用时 0.01 秒');
    expect(formatDuration(15)).toBe('用时 0.02 秒');
  });

  it('degrades huge finite values instead of printing scientific notation', () => {
    for (const value of [1e25, Number.MAX_VALUE]) {
      const text = formatDuration(value);
      expect(text, String(value)).toBe('用时未知');
      expect(text, String(value)).not.toMatch(/e[+-]?\d/i);
    }
  });

  it('keeps plain decimal seconds below the 1e21 second threshold', () => {
    expect(formatDuration(1e23)).toBe('用时 100000000000000000000 秒');
  });

  it('degrades from the first rounded second count at or above 1e21', () => {
    expect(formatDuration(1.0000000000000001e24)).toBe('用时未知');
  });

  it('degrades invalid or negative values to the unknown label', () => {
    for (const value of [
      -1,
      -0.001,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '100',
      null,
      undefined,
      {},
    ]) {
      expect(formatDuration(value), String(value)).toBe('用时未知');
    }
  });
});

describe('reportNumberParts', () => {
  it('formats primary and supporting numbers with the shared rules', () => {
    expect(
      reportNumberParts({
        gameTitle: '贪吃蛇',
        result: 'won',
        primaryNumber: 42.5,
        secondaryNumbers: [1.2345, -3, 'not-a-number'],
        timeLabel: '2026-01-01 00:00',
      }),
    ).toEqual({
      primary: '42.5',
      secondary: ['1.235', '-3', '0'],
    });
  });

  it('treats missing, malformed and empty supporting lists as empty', () => {
    for (const secondaryNumbers of [undefined, null, 'x', { 0: 1 }]) {
      expect(
        reportNumberParts({
          gameTitle: '贪吃蛇',
          result: 'won',
          primaryNumber: 7,
          secondaryNumbers,
          timeLabel: '时间未知',
        }),
      ).toEqual({ primary: '7', secondary: [] });
    }
  });

  it('defaults missing card fields and rejects null cards', () => {
    expect(reportNumberParts({} as never)).toEqual({
      primary: '0',
      secondary: [],
    });
    expect(() => reportNumberParts(null as never)).toThrow(TypeError);
  });
});

describe('canvasTextAlternative', () => {
  const card = {
    gameTitle: '贪食蛇',
    result: 'won',
    primaryNumber: 120,
    secondaryNumbers: [4, 132],
    timeLabel: '2026-12-03 21:25',
  };

  it('repeats every visible card value', () => {
    expect(canvasTextAlternative(card)).toBe(
      '贪食蛇战报：结果胜利，主数字 120，附加数字 4、132，时间 2026-12-03 21:25',
    );
  });

  it('handles empty, non-array and malformed supporting values', () => {
    expect(
      canvasTextAlternative({ ...card, secondaryNumbers: [] }),
    ).toBe('贪食蛇战报：结果胜利，主数字 120，时间 2026-12-03 21:25');
    expect(
      canvasTextAlternative({ ...card, secondaryNumbers: 'bad' }),
    ).toBe('贪食蛇战报：结果胜利，主数字 120，时间 2026-12-03 21:25');
    expect(
      canvasTextAlternative({
        ...card,
        result: 'unknown',
        primaryNumber: Number.NaN,
        secondaryNumbers: [Number.NaN, 'x'],
      }),
    ).toBe(
      '贪食蛇战报：结果结果未知，主数字 0，附加数字 0、0，时间 2026-12-03 21:25',
    );
    expect(
      canvasTextAlternative({ ...card, primaryNumber: 1.2345 }),
    ).toContain('主数字 1.235，');
  });

  it('rejects illegal card shapes', () => {
    expect(() => canvasTextAlternative(null as never)).toThrow(TypeError);
    expect(() => canvasTextAlternative([] as never)).toThrow(TypeError);
    expect(() => canvasTextAlternative('card' as never)).toThrow(TypeError);
    expect(() =>
      canvasTextAlternative({
        result: 'won',
        primaryNumber: 1,
        timeLabel: 't',
      } as never),
    ).toThrow(TypeError);
    expect(() =>
      canvasTextAlternative({
        gameTitle: 1 as unknown as string,
        result: 'won',
        primaryNumber: 1,
        timeLabel: 't',
      }),
    ).toThrow(TypeError);
    expect(() =>
      canvasTextAlternative({
        gameTitle: 'x',
        result: 'won',
        primaryNumber: 1,
        timeLabel: 1 as unknown as string,
      }),
    ).toThrow(TypeError);
  });
});

describe('failure', () => {
  it('constructs a typed failed result', () => {
    const result = failure('bad-code', '原因');
    expect(result).toEqual({ ok: false, code: 'bad-code', reason: '原因' });
    expect(result.ok).toBe(false);
    expect(failure).toBe(sharedFailure);
  });

  it('accepts boundary-length code and reason strings', () => {
    expect(failure('x', ' ')).toEqual({ ok: false, code: 'x', reason: ' ' });
    expect(failure('a-b', '很长的原因'.repeat(100))).toMatchObject({
      ok: false,
      code: 'a-b',
    });
  });

  it('rejects empty or non-string code and reason', () => {
    expect(() => failure('', 'reason')).toThrow(TypeError);
    expect(() => failure(1 as unknown as string, 'reason')).toThrow(TypeError);
    expect(() => failure('code', '')).toThrow(TypeError);
    expect(() => failure('code', null as unknown as string)).toThrow(TypeError);
  });
});

describe('liveRegionMarkup', () => {
  it('builds a status region with all attributes', () => {
    expect(
      liveRegionMarkup({
        role: 'status',
        className: 'records-page__import-status',
        id: 'records-import-status',
        testId: 'save-import-status',
        live: 'polite',
      }),
    ).toBe(
      '<p class="records-page__import-status" id="records-import-status" data-testid="save-import-status" role="status" aria-live="polite"></p>',
    );
  });

  it('builds an alert region with defaults and a live mode', () => {
    expect(liveRegionMarkup({ role: 'alert' })).toBe(
      '<p role="alert"></p>',
    );
    expect(
      liveRegionMarkup({
        role: 'alert',
        live: 'assertive',
      }),
    ).toBe('<p role="alert" aria-live="assertive"></p>');
    expect(
      liveRegionMarkup({ role: 'status', live: 'off' }),
    ).toBe('<p role="status" aria-live="off"></p>');
  });

  it('keeps optional content inside the region and escapes nothing itself', () => {
    expect(
      liveRegionMarkup({ role: 'status', content: '<strong>标题</strong>' }),
    ).toBe('<p role="status"><strong>标题</strong></p>');
    expect(liveRegionMarkup({ role: 'status', content: '' })).toBe(
      '<p role="status"></p>',
    );
    expect(() =>
      liveRegionMarkup({ role: 'status', content: 1 as never }),
    ).toThrow(TypeError);
  });

  it('rejects illegal options', () => {
    expect(() => liveRegionMarkup(null as never)).toThrow(TypeError);
    expect(() => liveRegionMarkup({ role: 'log' as never })).toThrow(TypeError);
    expect(() => liveRegionMarkup({} as never)).toThrow(TypeError);
    expect(() =>
      liveRegionMarkup({ role: 'status', className: '' }),
    ).toThrow(TypeError);
    expect(() =>
      liveRegionMarkup({ role: 'status', id: '' }),
    ).toThrow(TypeError);
    expect(() =>
      liveRegionMarkup({ role: 'status', testId: '' }),
    ).toThrow(TypeError);
    expect(() =>
      liveRegionMarkup({ role: 'status', live: 'loud' as never }),
    ).toThrow(TypeError);
  });
});

describe('feedbackRegionsMarkup', () => {
  it('builds paired status and alert regions from shared prefixes', () => {
    expect(
      feedbackRegionsMarkup({
        testIdPrefix: 'save-import',
        idPrefix: 'records-import',
        classNamePrefix: 'records-page__import',
      }),
    ).toBe(
      '<p class="records-page__import-status" id="records-import-status" data-testid="save-import-status" role="status"></p>' +
        '<p class="records-page__import-alert" id="records-import-alert" data-testid="save-import-alert" role="alert"></p>',
    );
  });

  it('keeps optional class and id attributes omitted', () => {
    expect(feedbackRegionsMarkup({ testIdPrefix: 'settings-reset' })).toBe(
      '<p data-testid="settings-reset-status" role="status"></p>' +
        '<p data-testid="settings-reset-alert" role="alert"></p>',
    );
  });
});

describe('announceStatus', () => {
  it('sets and clears a single status region', () => {
    const status = document.createElement('p');
    const alert = document.createElement('p');
    alert.textContent = 'untouched';
    announceStatus(status, '已保存');
    expect(status.textContent).toBe('已保存');
    expect(alert.textContent).toBe('untouched');
    announceStatus(status, '');
    expect(status.textContent).toBe('');
  });

  it('treats absent regions as a no-op and validates messages', () => {
    expect(() => announceStatus(null, 'x')).not.toThrow();
    expect(() => announceStatus(undefined, 'x')).not.toThrow();
    expect(() => announceStatus(null, 1 as unknown as string)).toThrow(
      TypeError,
    );
  });

  it('rejects non-element regions', () => {
    expect(() => announceStatus({} as Element, 'x')).toThrow(TypeError);
    expect(() => announceStatus('node' as unknown as Element, 'x')).toThrow(
      TypeError,
    );
  });
});

describe('shared site links', () => {
  it('pins the repository URL and derives the framework guide link from it', () => {
    expect(REPO_URL).toBe('https://github.com/yeahdongcn-mk2/playground');
    expect(FRAMEWORK_DOC_URL).toBe(
      'https://github.com/yeahdongcn-mk2/playground/blob/main/docs/framework.md',
    );
    expect(FRAMEWORK_DOC_URL.startsWith(`${REPO_URL}/`)).toBe(true);
  });
});

describe('localDateTimeParts', () => {
  it('formats every local calendar and clock field with fixed padding', () => {
    expect(localDateTimeParts(new Date(2026, 0, 2, 3, 4, 5))).toEqual({
      year: '2026',
      month: '01',
      day: '02',
      hours: '03',
      minutes: '04',
      seconds: '05',
    });
  });

  it('keeps two-digit fields intact and reads no UTC fields', () => {
    expect(localDateTimeParts(new Date(2027, 10, 19, 18, 27, 36))).toEqual({
      year: '2027',
      month: '11',
      day: '19',
      hours: '18',
      minutes: '27',
      seconds: '36',
    });
  });

  it('rejects invalid dates instead of returning padded NaN fields', () => {
    expect(() => localDateTimeParts(new Date(Number.NaN))).toThrow(TypeError);
    expect(() => localDateTimeParts(null as unknown as Date)).toThrow(TypeError);
  });
});

describe('noticeMarkup', () => {
  it('builds a status notice with escaped title and detail', () => {
    expect(
      noticeMarkup({
        title: '每日<一局>',
        detail: '链接里没有"日期"',
        className: 'challenge-notice',
        testId: 'daily-notice',
      }),
    ).toBe(
      '<p class="challenge-notice" data-testid="daily-notice" role="status"><strong>每日&lt;一局&gt;</strong><span>链接里没有&quot;日期&quot;</span></p>',
    );
  });

  it('defaults to the status role and supports an explicit alert role', () => {
    expect(noticeMarkup({ title: '标题', detail: '详情' })).toBe(
      '<p role="status"><strong>标题</strong><span>详情</span></p>',
    );
    expect(
      noticeMarkup({ title: '标题', detail: '详情', role: 'alert' }),
    ).toBe(
      '<p role="alert"><strong>标题</strong><span>详情</span></p>',
    );
  });

  it('rejects illegal notice options', () => {
    expect(() => noticeMarkup(null as never)).toThrow(TypeError);
    expect(() => noticeMarkup({ title: 1 as never, detail: 'x' })).toThrow(
      TypeError,
    );
    expect(() => noticeMarkup({ title: 'x', detail: null as never })).toThrow(
      TypeError,
    );
    expect(() => noticeMarkup({ title: 'x', detail: 'y', className: '' })).toThrow(
      TypeError,
    );
    expect(() => noticeMarkup({ title: 'x', detail: 'y', role: 'log' as never })).toThrow(
      TypeError,
    );
  });
});

describe('loadingStatusMarkup', () => {
  it('builds the shared loading status placeholder with an escaped message', () => {
    expect(loadingStatusMarkup('正在加载「<联机>」…')).toBe(`
    <div class="route-loading" role="status">
      <span class="spinner" aria-hidden="true"></span>
      <p>正在加载「&lt;联机&gt;」…</p>
    </div>
  `);
  });

  it('rejects non-string messages', () => {
    expect(() => loadingStatusMarkup(1 as never)).toThrow(TypeError);
    expect(() => loadingStatusMarkup(null as never)).toThrow(TypeError);
  });
});

describe('export surface', () => {
  it('only exposes helpers used by runtime pages or the shared skeleton API', () => {
    const exported = Object.keys(pageShared).sort();
    expect(exported).toEqual([
      'FRAMEWORK_DOC_URL',
      'REPO_URL',
      'actionsMarkup',
      'announceStatus',
      'buttonMarkup',
      'canvasTextAlternative',
      'cardMarkup',
      'elementFromMarkup',
      'emptyMarkup',
      'entryMarkup',
      'failure',
      'feedbackRegionsMarkup',
      'formatCount',
      'formatDuration',
      'homeButtonMarkup',
      'isRenderableEntry',
      'listMarkup',
      'liveRegionMarkup',
      'loadingStatusMarkup',
      'localDateTimeParts',
      'noticeMarkup',
      'pageElement',
      'reportNumberParts',
      'requireDocument',
      'resultLabel',
      'sortedEntries',
    ]);

    const imported = new Set<string>();
    for (const file of repositorySourceFiles()) {
      if (file === 'src/app/page-shared.ts' || !isRuntimeSource(file)) {
        continue;
      }
      const source = readFileSync(join(REPO_ROOT, file), 'utf8');
      for (const name of importedPageSharedNames(source)) {
        imported.add(name);
      }
    }
    expect(exported.filter((name) => !imported.has(name))).toEqual([]);

    expect(pageShared.failure).toBe(sharedFailure);
    const specifiers = [...PAGE_SHARED_SOURCE.matchAll(/\bfrom\s+'([^']+)'/g)].map(
      (match) => match[1] ?? '',
    );
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(specifier).toMatch(/^\.\.\/(?:core|share)\//);
    }
    expect(PAGE_SHARED_SOURCE).not.toMatch(
      /\bfunction\s+(?:failure|formatNumber|isFiniteNumber|isUsableTime|isRecord|isDocumentCandidate)\b/,
    );
    expect(PAGE_SHARED_SOURCE).not.toContain('globalThis.document');
  });

  it('counts only runtime value imports from page-shared', () => {
    const source = [
      "import type { actionsMarkup } from './page-shared';",
      "import { type buttonMarkup, cardMarkup as card, formatCount } from './page-shared';",
      "import * as pageShared from './page-shared';",
      "import { failure } from './other-module';",
      "// import { listMarkup } from './page-shared';",
      "const text = \"import { emptyMarkup } from './page-shared'\";",
      "const template = `import { liveRegionMarkup } from './page-shared'`;",
      "const dynamic = import('./page-shared');",
      "const regex = /import { foo } from '.\\/page-shared'/;",
      "const slashRegex = /\\/\\/ not a comment \\/\\* still a regex \\*\\//;",
      'const division = 100 / 2;',
    ].join('\n');
    expect(importedPageSharedNames(source)).toEqual([
      'cardMarkup',
      'formatCount',
    ]);
  });

  it('never counts test files as runtime importers', () => {
    expect(isRuntimeSource('src/app/page-shared.test.ts')).toBe(false);
    expect(isRuntimeSource('src/app/app.test.tsx')).toBe(false);
    expect(isRuntimeSource('src/app/app.spec.mts')).toBe(false);
    expect(isRuntimeSource('tests/unit/page-shared.test.ts')).toBe(false);
    expect(isRuntimeSource('tests/e2e/hub.spec.ts')).toBe(false);
    expect(isRuntimeSource('src/app/hub.ts')).toBe(true);
    expect(isRuntimeSource('scripts/check-budget.mjs')).toBe(true);

    const allSources = repositorySourceFiles();
    expect(allSources).toContain('src/app/page-shared.test.ts');
    const runtimeImporters = allSources.filter(
      (file) =>
        file !== 'src/app/page-shared.ts' &&
        isRuntimeSource(file) &&
        importedPageSharedNames(
          readFileSync(join(REPO_ROOT, file), 'utf8'),
        ).length > 0,
    );
    expect(runtimeImporters).not.toContain('src/app/page-shared.test.ts');
    expect(
      runtimeImporters.filter(
        (file) =>
          file.startsWith('src/share/') ||
          file.startsWith('src/games/') ||
          file.startsWith('src/core/'),
      ),
    ).toEqual([]);
  });

  it('drops unused template, date and alert helpers', () => {
    for (const name of [
      'html',
      'rawHtml',
      'formatLocalDate',
      'formatLocalDateTime',
      'formatIsoDateTime',
      'announce',
      'announceAlert',
      'RESULT_LABELS',
    ]) {
      expect(pageShared, name).not.toHaveProperty(name);
    }
  });
});
