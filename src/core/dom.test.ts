// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { INTERACTIVE_FOCUS_SELECTOR } from '../share/keyboard-controls';
import { escapeHtml, query } from './dom';
import { isEditableTarget as isEditableTargetFromInput } from './input';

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

  it('ignores form fields and editors but not buttons or the body', () => {
    const input = document.createElement('input');
    const button = document.createElement('button');
    expect(isEditableTargetFromInput(input)).toBe(true);
    expect(isEditableTargetFromInput(button)).toBe(false);
    expect(isEditableTargetFromInput(document.body)).toBe(false);
    expect(isEditableTargetFromInput(null)).toBe(false);
  });

  it('matches the shared focus contract for contenteditable values', () => {
    const cases: readonly (readonly [string, boolean, boolean])[] = [
      ['<div contenteditable="">x</div>', true, true],
      ['<div contenteditable="true">x</div>', true, true],
      ['<div contenteditable="TRUE">x</div>', true, true],
      ['<div contenteditable="plaintext-only">x</div>', true, true],
      ['<div contenteditable="PLAINTEXT-ONLY">x</div>', true, true],
      ['<div contenteditable="false">x</div>', false, false],
      ['<button>x</button>', false, true],
    ];
    for (const [html, editable, interactive] of cases) {
      const target = elementFromHtml(html);
      expect(isEditableTargetFromInput(target), html).toBe(editable);
      expect(
        target.closest(INTERACTIVE_FOCUS_SELECTOR) !== null,
        html,
      ).toBe(interactive);
    }
  });

  it('agrees with the shared editable focus contract on editable targets', () => {
    for (const selector of [
      '[contenteditable=""]',
      '[contenteditable="true" i]',
      '[contenteditable="plaintext-only" i]',
      '[role~="textbox" i]',
    ]) {
      expect(INTERACTIVE_FOCUS_SELECTOR, selector).toContain(selector);
    }
    for (const html of [
      '<input>',
      '<textarea></textarea>',
      '<select></select>',
      '<div role="textbox">x</div>',
      '<div role="TEXTBOX">x</div>',
      '<div role="search textbox">x</div>',
      '<div contenteditable="">x</div>',
      '<div contenteditable="true">x</div>',
      '<div contenteditable="TRUE">x</div>',
      '<div contenteditable="plaintext-only">x</div>',
      '<div contenteditable="PLAINTEXT-ONLY">x</div>',
    ]) {
      const target = elementFromHtml(html);
      expect(isEditableTargetFromInput(target), html).toBe(true);
      expect(target.closest(INTERACTIVE_FOCUS_SELECTOR), html).not.toBeNull();
    }
  });

  it('treats descendants of editable targets as editable', () => {
    for (const html of [
      '<div contenteditable=""><span tabindex="0">x</span></div>',
      '<div contenteditable="plaintext-only"><span tabindex="0">x</span></div>',
    ]) {
      const target = elementFromHtml(html).firstElementChild;
      expect(target instanceof HTMLElement, html).toBe(true);
      if (!(target instanceof HTMLElement)) {
        continue;
      }
      expect(isEditableTargetFromInput(target), html).toBe(true);
      expect(target.closest(INTERACTIVE_FOCUS_SELECTOR), html).not.toBeNull();
    }
  });
});
