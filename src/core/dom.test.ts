// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INTERACTIVE_FOCUS_SELECTOR } from '../share/keyboard-controls';
import {
  escapeHtml,
  isDocumentCandidate,
  query,
  requireDocument,
  resolveAmbientDocument,
  resolveDocument,
} from './dom';
import { isEditableTarget as isEditableTargetFromInput } from './input';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('document resolution helpers', () => {
  it('shares the ambient lookup between resolveDocument and requireDocument', () => {
    expect(resolveAmbientDocument()).toBe(document);
    expect(resolveDocument(document, '缺失文档')).toBe(document);
    expect(resolveDocument(undefined, '缺失文档')).toBe(document);
    expect(requireDocument(document, '缺失文档')).toBe(document);
    expect(requireDocument(undefined, '缺失文档')).toBe(document);
    expect(isDocumentCandidate(document)).toBe(true);
    expect(isDocumentCandidate({})).toBe(false);
  });

  it('returns null when the ambient document is missing and throws on demand', () => {
    vi.stubGlobal('document', undefined);
    expect(resolveAmbientDocument()).toBeNull();
    expect(() => resolveDocument(undefined, 'no document')).toThrow(
      'no document',
    );
    expect(() => requireDocument(undefined, 'no document')).toThrow(
      'no document',
    );
    expect(() =>
      requireDocument({} as unknown as Document, 'no document', 'bad document'),
    ).toThrow('bad document');
  });
});

describe('escapeHtml', () => {
  it('escapes the five HTML-sensitive characters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    );
    expect(escapeHtml('普通文本')).toBe('普通文本');
  });
});

describe('query', () => {
  it('returns the first matching element and throws for missing elements', () => {
    document.body.innerHTML = '<div class="a">first</div><div class="a">second</div>';
    expect(query<HTMLElement>(document, '.a').textContent).toBe('first');
    expect(() => query(document, '.missing')).toThrow('Expected element not found: .missing');
  });
});

describe('isEditableTarget', () => {
  function elementFromHtml(html: string): HTMLElement {
    const host = document.createElement('div');
    host.innerHTML = html;
    const element = host.firstElementChild;
    if (!(element instanceof HTMLElement)) {
      throw new Error(`Expected an HTMLElement from ${html}`);
    }
    return element;
  }

  const CONTENTEDITABLE_CASES: readonly (readonly [string, boolean])[] = [
    ['<div contenteditable="">x</div>', true],
    ['<div contenteditable="true">x</div>', true],
    ['<div contenteditable="TRUE">x</div>', true],
    ['<div contenteditable="plaintext-only">x</div>', true],
    ['<div contenteditable="PLAINTEXT-ONLY">x</div>', true],
    ['<div contenteditable="false">x</div>', false],
  ];

  const TEXTBOX_ROLE_CASES: readonly (readonly [string, boolean])[] = [
    ['<div role="textbox">x</div>', true],
    ['<div role="TEXTBOX">x</div>', true],
    ['<div role="search textbox">x</div>', true],
    ['<div role="SEARCH TEXTBOX">x</div>', true],
    ['<div role="textbox search">x</div>', true],
    ['<div role="textbox-search">x</div>', false],
    ['<div role="textboxes">x</div>', false],
  ];

  const EDITABLE_TARGETS: readonly string[] = [
    '<input>',
    '<textarea></textarea>',
    '<select></select>',
    ...CONTENTEDITABLE_CASES.filter(([, editable]) => editable).map(
      ([html]) => html,
    ),
    ...TEXTBOX_ROLE_CASES.filter(([, editable]) => editable).map(
      ([html]) => html,
    ),
  ];

  it('ignores form fields and editors but not buttons or the body', () => {
    const input = document.createElement('input');
    const button = document.createElement('button');
    expect(isEditableTargetFromInput(input)).toBe(true);
    expect(isEditableTargetFromInput(button)).toBe(false);
    expect(isEditableTargetFromInput(document.body)).toBe(false);
    expect(isEditableTargetFromInput(null)).toBe(false);
  });

  it('matches the shared focus contract for contenteditable values', () => {
    for (const [html, expected] of CONTENTEDITABLE_CASES) {
      const target = elementFromHtml(html);
      expect(isEditableTargetFromInput(target), html).toBe(expected);
      expect(target.closest(INTERACTIVE_FOCUS_SELECTOR) !== null, html).toBe(
        expected,
      );
    }
  });

  it('matches textbox roles with whitespace tokens and case-insensitive values', () => {
    for (const [html, expected] of TEXTBOX_ROLE_CASES) {
      const target = elementFromHtml(html);
      expect(isEditableTargetFromInput(target), html).toBe(expected);
      expect(target.closest(INTERACTIVE_FOCUS_SELECTOR) !== null, html).toBe(
        expected,
      );
    }
  });

  it('treats descendants of editable targets as editable', () => {
    for (const html of [
      '<div contenteditable=""><span tabindex="0">x</span></div>',
      '<div contenteditable="true"><span tabindex="0">x</span></div>',
      '<div contenteditable="TRUE"><span tabindex="0">x</span></div>',
      '<div contenteditable="true"><span contenteditable="false" tabindex="0">x</span></div>',
      '<div contenteditable="plaintext-only"><span tabindex="0">x</span></div>',
      '<div contenteditable="PLAINTEXT-ONLY"><span tabindex="0">x</span></div>',
      '<div role="search textbox"><span tabindex="0">x</span></div>',
    ]) {
      const host = elementFromHtml(html);
      const target = host.firstElementChild;
      expect(target instanceof HTMLElement, html).toBe(true);
      if (!(target instanceof HTMLElement)) {
        continue;
      }
      expect(isEditableTargetFromInput(target), html).toBe(true);
      expect(target.closest(INTERACTIVE_FOCUS_SELECTOR), html).not.toBeNull();
    }

    const svgHost = elementFromHtml(
      '<div contenteditable="true"><svg><rect tabindex="0"></rect></svg></div>',
    );
    const svgTarget = svgHost.querySelector('svg');
    expect(svgTarget, 'svg descendant').not.toBeNull();
    if (svgTarget !== null) {
      expect(isEditableTargetFromInput(svgTarget), 'svg descendant').toBe(true);
      expect(
        svgTarget.closest(INTERACTIVE_FOCUS_SELECTOR),
        'svg descendant',
      ).not.toBeNull();
    }
  });

  it('agrees with the shared editable focus contract', () => {
    for (const html of EDITABLE_TARGETS) {
      const target = elementFromHtml(html);
      expect(isEditableTargetFromInput(target), html).toBe(true);
      expect(target.closest(INTERACTIVE_FOCUS_SELECTOR), html).not.toBeNull();
    }

    for (const html of ['<button>x</button>', '<a href="#target">x</a>', '<div role="button">x</div>']) {
      const target = elementFromHtml(html);
      expect(isEditableTargetFromInput(target), html).toBe(false);
      expect(target.closest(INTERACTIVE_FOCUS_SELECTOR), html).not.toBeNull();
    }

    for (const html of ['<div contenteditable="false">x</div>', '<div>x</div>']) {
      const target = elementFromHtml(html);
      expect(isEditableTargetFromInput(target), html).toBe(false);
      expect(target.closest(INTERACTIVE_FOCUS_SELECTOR), html).toBeNull();
    }

    const standaloneSvgHost = document.createElement('div');
    standaloneSvgHost.innerHTML = '<svg><rect tabindex="0"></rect></svg>';
    const standaloneSvg = standaloneSvgHost.querySelector('svg');
    expect(standaloneSvg, 'standalone svg').not.toBeNull();
    if (standaloneSvg !== null) {
      expect(isEditableTargetFromInput(standaloneSvg), 'standalone svg').toBe(
        false,
      );
      expect(
        standaloneSvg.closest(INTERACTIVE_FOCUS_SELECTOR),
        'standalone svg',
      ).toBeNull();
    }

    expect(isEditableTargetFromInput(document.body)).toBe(false);
    expect(document.body.closest(INTERACTIVE_FOCUS_SELECTOR)).toBeNull();
    expect(isEditableTargetFromInput(null)).toBe(false);
  });
});
