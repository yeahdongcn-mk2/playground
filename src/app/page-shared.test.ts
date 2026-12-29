// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RESULT_LABELS,
  actionsMarkup,
  announce,
  announceAlert,
  announceStatus,
  buttonMarkup,
  canvasTextAlternative,
  cardMarkup,
  emptyMarkup,
  entryMarkup,
  failure,
  formatCount,
  formatDuration,
  formatIsoDateTime,
  formatLocalDate,
  formatLocalDateTime,
  formatNumber,
  html,
  isRenderableEntry,
  listMarkup,
  liveRegionMarkup,
  rawHtml,
  requireDocument,
  resultLabel,
  sortedEntries,
  type EntryGuard,
  type HtmlAttributes,
  type HtmlValue,
  type RenderableEntry,
  type SafeHtml,
} from './page-shared';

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

  it('throws the page-specific error when no browser document exists', () => {
    vi.stubGlobal('document', undefined);
    expect(() => requireDocument()).toThrow('页面需要在浏览器文档中渲染');
    expect(() => requireDocument(undefined, '幽灵墙页面')).toThrow(
      '幽灵墙页面需要在浏览器文档中渲染',
    );
  });

  it('rejects illegal candidates and page labels', () => {
    expect(() => requireDocument(null as unknown as Document)).toThrow(
      TypeError,
    );
    expect(() => requireDocument({} as Document)).toThrow(TypeError);
    expect(() => requireDocument('doc' as unknown as Document)).toThrow(
      TypeError,
    );
    expect(() => requireDocument(undefined, '')).toThrow(TypeError);
    expect(() => requireDocument(undefined, 1 as unknown as string)).toThrow(
      TypeError,
    );
  });
});

describe('rawHtml and html template', () => {
  it('marks a raw string without escaping it', () => {
    const raw = rawHtml('<b>ok</b>');
    expect(raw).toEqual({ __safeHtml: true, html: '<b>ok</b>' });
    expect(Object.isFrozen(raw)).toBe(true);
  });

  it('inserts raw HTML into a template verbatim', () => {
    expect(html`<div>${rawHtml('<b>ok</b>')}</div>`).toBe(
      '<div><b>ok</b></div>',
    );
  });

  it('escapes plain interpolations of every accepted primitive type', () => {
    const value = `a<b & "c" 'd'`;
    expect(html`<p>${value}</p>`).toBe(
      '<p>a&lt;b &amp; &quot;c&quot; &#39;d&#39;</p>',
    );
    expect(
      html`${2}${false}${true}${null}${undefined}${['x<', 3]}`,
    ).toBe('2truex&lt;3');
  });

  it('keeps static template text and empty values unchanged', () => {
    expect(html`plain`).toBe('plain');
    expect(html`<b>${'x'}</b>`).toBe('<b>x</b>');
    expect(html`${''}`).toBe('');
    expect(html`${[rawHtml('<i>a</i>'), 'b<c']}`).toBe('<i>a</i>b&lt;c');
  });

  it('rejects non-string rawHtml input and illegal interpolation values', () => {
    expect(() => rawHtml(1 as unknown as string)).toThrow(TypeError);
    expect(() => rawHtml(null as unknown as string)).toThrow(TypeError);
    const illegalValues: readonly unknown[] = [
      {},
      Symbol('x'),
      1n,
      () => 'x',
      [{}, 'x'],
    ];
    for (const value of illegalValues) {
      expect(() => html`${value as HtmlValue}`).toThrow(TypeError);
    }
  });

  it('rejects malformed template calls and excessive nesting', () => {
    expect(() => html(null as unknown as TemplateStringsArray)).toThrow(
      TypeError,
    );
    expect(() =>
      html(['a', 'b'] as unknown as TemplateStringsArray),
    ).toThrow(TypeError);
    expect(() =>
      html(['a', 1] as unknown as TemplateStringsArray, 'x'),
    ).toThrow(TypeError);
    let nested: unknown = 'x';
    for (let index = 0; index < 70; index += 1) {
      nested = [nested];
    }
    expect(() => html`${nested as SafeHtml}`).toThrow(TypeError);
  });
});

describe('buttonMarkup', () => {
  it('builds a default ghost button with a test id', () => {
    expect(buttonMarkup({ content: '导出存档', testId: 'save-export' })).toBe(
      '<button class="button button--ghost" type="button" data-testid="save-export">导出存档</button>',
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
        ariaLabel: '开始镇煞',
        attributes: { 'data-kind': 'play', hidden: false },
      }),
    ).toBe(
      '<a class="button button--primary hero-entry" href="#/games/zhen-sha" data-testid="enter-zhen-sha" aria-describedby="hero-reason" aria-expanded="false" aria-label="开始镇煞" data-kind="play">开始 <span aria-hidden="true">→</span></a>',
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

  it('supports submit/reset types and escaped attribute values', () => {
    expect(
      buttonMarkup({
        content: '提交',
        variant: 'primary',
        type: 'submit',
        className: 'a"b',
        attributes: { title: `x"y<&` },
      }),
    ).toBe(
      '<button class="button button--primary a&quot;b" type="submit" title="x&quot;y&lt;&amp;">提交</button>',
    );
    expect(
      buttonMarkup({ content: '重置', type: 'reset' }),
    ).toContain('type="reset"');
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
    expect(() => buttonMarkup({ content: 'x', type: 'link' as never })).toThrow(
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
      buttonMarkup({ content: 'x', attributes: [] as unknown as HtmlAttributes }),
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
        testId: 'records-actions',
        role: 'group',
        ariaLabel: '战绩操作',
        attributes: { 'data-x': '1' },
      }),
    ).toBe(
      '<div class="records-page__actions" data-testid="records-actions" role="group" aria-label="战绩操作" data-x="1"><button>a</button><a>b</a></div>',
    );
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
    expect(() =>
      actionsMarkup({ className: 'a', items: [], role: 'banner' as never }),
    ).toThrow(TypeError);
    expect(() =>
      actionsMarkup({ className: 'a', items: [], testId: '' }),
    ).toThrow(TypeError);
    expect(() =>
      actionsMarkup({ className: 'a', items: [], ariaLabel: '' }),
    ).toThrow(TypeError);
    expect(() =>
      actionsMarkup({
        className: 'a',
        items: [],
        attributes: { 'bad name': 'x' },
      }),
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
        ariaLabel: '战绩',
        attributes: { 'data-x': '1' },
        items: ['a', 'b'],
        item: (item, index) => {
          seen.push([item, index]);
          return `<li>${item}-${index}</li>`;
        },
      }),
    ).toBe(
      '<ul class="records-page__list" data-testid="records-list" aria-label="战绩" data-x="1"><li>a-0</li><li>b-1</li></ul>',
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
    expect(() =>
      listMarkup({ className: 'l', items: [], item: () => '', ariaLabel: '' }),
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

  it('omits text and actions and supports custom classes, role and attributes', () => {
    expect(
      emptyMarkup({
        className: 'daily-page__empty',
        testId: 'daily-invalid',
        title: '日期不可用',
        role: 'status',
        titleClassName: 'custom-title',
        attributes: { 'data-extra': true },
      }),
    ).toBe(
      '<div class="daily-page__empty" data-testid="daily-invalid" role="status" data-extra><p class="custom-title">日期不可用</p></div>',
    );
    expect(
      emptyMarkup({
        className: 'c',
        title: '',
        text: '',
        actions: '',
        textClassName: 'custom-text',
        actionsClassName: 'custom-actions',
        tabIndex: 0,
      }),
    ).toBe(
      '<div class="c" tabindex="0"><p class="c-title"></p><p class="custom-text"></p><div class="custom-actions"></div></div>',
    );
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
    expect(() =>
      emptyMarkup({ className: 'c', title: 'x', role: '' }),
    ).toThrow(TypeError);
    expect(() =>
      emptyMarkup({ className: 'c', title: 'x', titleClassName: '' }),
    ).toThrow(TypeError);
    expect(() =>
      emptyMarkup({ className: 'c', title: 'x', textClassName: '' }),
    ).toThrow(TypeError);
    expect(() =>
      emptyMarkup({ className: 'c', title: 'x', actionsClassName: '' }),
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
        itemAttributes: { 'data-item': '1' },
      }),
    ).toBe(
      '<li class="ghosts-page__item" data-testid="ghosts-row" data-item="1"><a class="ghosts-page__entry" href="#/games/zhen-sha?ghost=a&quot;b" data-testid="ghosts-entry" data-at="5" data-result="won"><span>body</span><span class="open">再打一局</span></a></li>',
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
  const isCodedEntry: EntryGuard<CodedEntry> = (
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

  it('rejects a non-function guard', () => {
    expect(() =>
      isRenderableEntry({ at: 1 }, 'nope' as unknown as EntryGuard),
    ).toThrow(TypeError);
  });
});

describe('sortedEntries', () => {
  interface CodedEntry extends RenderableEntry {
    readonly kind: string;
  }
  const isCodedEntry: EntryGuard<CodedEntry> = (
    entry: RenderableEntry,
  ): entry is CodedEntry =>
    typeof (entry as { readonly kind?: unknown }).kind === 'string';

  function source<T>(value: unknown) {
    return { list: () => value as T };
  }

  it('sorts newest first by default and filters invalid entries', () => {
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

  it('supports oldest-first order and a page-specific validator', () => {
    const raw = [
      { at: 2, kind: 'a' },
      { at: 1 },
      { at: 3, kind: 'b' },
    ];
    expect(
      sortedEntries(source<readonly unknown[]>(raw), {
        newestFirst: false,
        validate: isCodedEntry,
      }),
    ).toEqual([
      { at: 2, kind: 'a' },
      { at: 3, kind: 'b' },
    ]);
  });

  it('skips entries whose guard throws or returns a non-true value', () => {
    const throwingGuard = ((entry: RenderableEntry): entry is CodedEntry => {
      if (entry.at === 2) {
        throw new Error('boom');
      }
      return entry.at === 1;
    }) as EntryGuard<CodedEntry>;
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
    const nonBooleanGuard = (() => 'yes') as unknown as EntryGuard<CodedEntry>;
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

  it('rejects illegal options', () => {
    const list = source<readonly unknown[]>([]);
    expect(() => sortedEntries(list, null as never)).toThrow(TypeError);
    expect(() => sortedEntries(list, [] as never)).toThrow(TypeError);
    expect(() =>
      sortedEntries(list, { newestFirst: 'no' as never }),
    ).toThrow(TypeError);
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

describe('resultLabel and RESULT_LABELS', () => {
  it('exposes the three shared result labels', () => {
    expect(RESULT_LABELS).toEqual({
      won: '胜利',
      lost: '失败',
      ended: '结束',
    });
    expect(Object.isFrozen(RESULT_LABELS)).toBe(true);
  });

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

describe('date formatting', () => {
  it('formats Date objects and numeric timestamps with local padding', () => {
    const date = new Date(2026, 11, 29, 9, 5, 30);
    expect(formatLocalDate(date)).toBe('2026-12-29');
    expect(formatLocalDate(date.getTime())).toBe('2026-12-29');
    expect(formatLocalDateTime(date)).toBe('2026-12-29 09:05');
    expect(formatLocalDateTime(date.getTime())).toBe('2026-12-29 09:05');
    expect(formatIsoDateTime(date)).toBe(date.toISOString());
    expect(formatIsoDateTime(date.getTime())).toBe(date.toISOString());
  });

  it('pads small years and midnight values', () => {
    const date = new Date(2026, 0, 2, 3, 4, 5);
    date.setFullYear(7);
    expect(formatLocalDate(date)).toBe('0007-01-02');
    expect(formatLocalDateTime(date)).toBe('0007-01-02 03:04');
    const midnight = new Date(2026, 0, 1, 0, 0, 0);
    expect(formatLocalDateTime(midnight)).toBe('2026-01-01 00:00');
  });

  it('returns null for out-of-range or invalid dates', () => {
    const farFuture = new Date(2026, 0, 1, 0, 0, 0);
    farFuture.setFullYear(10000);
    expect(formatLocalDate(farFuture)).toBeNull();
    expect(formatLocalDateTime(farFuture)).toBeNull();
    expect(formatIsoDateTime(farFuture)).toBe(farFuture.toISOString());
    for (const value of [
      new Date(Number.NaN),
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '2026-01-01',
      null,
      undefined,
      {},
      1n,
    ]) {
      expect(formatLocalDate(value), String(value)).toBeNull();
      expect(formatLocalDateTime(value), String(value)).toBeNull();
      expect(formatIsoDateTime(value), String(value)).toBeNull();
    }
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
        atomic: true,
        attributes: { hidden: false, 'data-x': '1' },
      }),
    ).toBe(
      '<p class="records-page__import-status" id="records-import-status" data-testid="save-import-status" role="status" aria-live="polite" aria-atomic="true" data-x="1"></p>',
    );
  });

  it('builds an alert region with defaults and alternate tags', () => {
    expect(liveRegionMarkup({ role: 'alert' })).toBe(
      '<p role="alert"></p>',
    );
    expect(
      liveRegionMarkup({
        role: 'alert',
        tag: 'div',
        live: 'assertive',
        atomic: false,
      }),
    ).toBe(
      '<div role="alert" aria-live="assertive" aria-atomic="false"></div>',
    );
    expect(
      liveRegionMarkup({ role: 'status', tag: 'span' }),
    ).toBe('<span role="status"></span>');
  });

  it('rejects illegal options', () => {
    expect(() => liveRegionMarkup(null as never)).toThrow(TypeError);
    expect(() => liveRegionMarkup({ role: 'log' as never })).toThrow(TypeError);
    expect(() => liveRegionMarkup({} as never)).toThrow(TypeError);
    expect(() =>
      liveRegionMarkup({ role: 'status', tag: 'section' as never }),
    ).toThrow(TypeError);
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
    expect(() =>
      liveRegionMarkup({ role: 'status', atomic: 'yes' as never }),
    ).toThrow(TypeError);
    expect(() =>
      liveRegionMarkup({
        role: 'status',
        attributes: { 'bad name': 'x' },
      }),
    ).toThrow(TypeError);
  });
});

describe('announceStatus, announceAlert and announce', () => {
  function regions() {
    const status = document.createElement('p');
    const alert = document.createElement('p');
    status.textContent = '';
    alert.textContent = '';
    return { status, alert };
  }

  it('sets and clears a single status region', () => {
    const { status, alert } = regions();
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
    expect(() => announceAlert(null, 'x')).not.toThrow();
    expect(() => announceAlert(undefined, 'x')).not.toThrow();
    expect(() => announceStatus(null, 1 as unknown as string)).toThrow(
      TypeError,
    );
    expect(() => announceAlert(null, 1 as unknown as string)).toThrow(
      TypeError,
    );
  });

  it('sets and clears a single alert region', () => {
    const { status, alert } = regions();
    status.textContent = 'untouched';
    announceAlert(alert, '导出失败');
    expect(alert.textContent).toBe('导出失败');
    expect(status.textContent).toBe('untouched');
    announceAlert(alert, '');
    expect(alert.textContent).toBe('');
  });

  it('rejects non-element regions', () => {
    expect(() => announceStatus({} as Element, 'x')).toThrow(TypeError);
    expect(() => announceAlert('node' as unknown as Element, 'x')).toThrow(
      TypeError,
    );
  });

  it('paints one region of a pair and clears the other', () => {
    const pair = regions();
    progressText(pair);
    announce(pair, 'status', '已导入');
    expect(pair.status.textContent).toBe('已导入');
    expect(pair.alert.textContent).toBe('');
    announce(pair, 'alert', '导入失败');
    expect(pair.status.textContent).toBe('');
    expect(pair.alert.textContent).toBe('导入失败');
  });

  it('clears both regions for null, undefined and empty messages', () => {
    const pair = regions();
    progressText(pair);
    announce(pair, null, 'ignored');
    expect(pair.status.textContent).toBe('');
    expect(pair.alert.textContent).toBe('');
    progressText(pair);
    announce(pair, undefined as unknown as null, 'ignored');
    expect(pair.status.textContent).toBe('');
    expect(pair.alert.textContent).toBe('');
    announce(pair, 'status', 'x');
    announce(pair, 'status', '');
    expect(pair.status.textContent).toBe('');
  });

  it('handles missing regions in a pair', () => {
    const pair = regions();
    announce({ status: pair.status }, 'alert', 'bad');
    expect(pair.status.textContent).toBe('');
    expect(() => announce({ status: null, alert: null }, 'status', 'x')).not.toThrow();
    expect(() => announce({}, 'alert', 'x')).not.toThrow();
  });

  it('rejects illegal announce inputs', () => {
    const pair = regions();
    expect(() => announce(null as never, 'status', 'x')).toThrow(TypeError);
    expect(() => announce([] as never, 'status', 'x')).toThrow(TypeError);
    expect(() => announce('pair' as never, 'status', 'x')).toThrow(TypeError);
    expect(() => announce(pair, 'info' as never, 'x')).toThrow(TypeError);
    expect(() => announce(pair, 'status', 1 as unknown as string)).toThrow(
      TypeError,
    );
    expect(() =>
      announce({ status: {} as Element, alert: pair.alert }, 'status', 'x'),
    ).toThrow(TypeError);
  });

  function progressText(pair: { status: Element; alert: Element }): void {
    pair.status.textContent = 'old status';
    pair.alert.textContent = 'old alert';
  }
});

describe('diagnostic messages', () => {
  it('keeps concise messages for representative invalid inputs', () => {
    expect(() =>
      buttonMarkup({ content: 'x', variant: 'bogus' as never }),
    ).toThrow('invalid variant');
    expect(() =>
      listMarkup({ className: 'x', items: [], item: 'nope' as never }),
    ).toThrow('expected function');
    expect(() => requireDocument({} as never)).toThrow('invalid document');
    expect(() => failure('' as never, 'reason')).toThrow('invalid code');
  });
});
