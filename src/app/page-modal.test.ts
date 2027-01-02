// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bindEscapeClose,
  bindModalKeyboard,
  cycleFocus,
  focusIfConnected,
  focusableControls,
  inertBackground,
  restoreBackground,
  type ModalKeyboardOptions,
} from './page-modal';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));

function sourceOf(file: string): string {
  return readFileSync(join(SRC_DIR, file), 'utf8');
}

const unbinders: Array<() => void> = [];

function bind(options: ModalKeyboardOptions): () => void {
  const unbind = bindModalKeyboard(options);
  unbinders.push(unbind);
  return unbind;
}

function must<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`missing fixture element: ${selector}`);
  }
  return element;
}

function keydown(key: string, shiftKey = false): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    key,
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
}

function press(target: EventTarget, event: KeyboardEvent): KeyboardEvent {
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  for (const unbind of unbinders.splice(0)) {
    unbind();
  }
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('focusableControls', () => {
  it('collects only enabled focusable controls in DOM order', () => {
    document.body.innerHTML = `
      <button id="first" type="button">first</button>
      <button id="disabled" type="button" disabled>disabled</button>
      <a id="link" href="#somewhere">link</a>
      <input id="input" />
      <input id="disabled-input" disabled />
      <select id="select"></select>
      <textarea id="textarea"></textarea>
      <div id="negative" tabindex="-1"></div>
      <div id="zero" tabindex="0"></div>
    `;

    expect(focusableControls(document.body).map((node) => node.id)).toEqual([
      'first',
      'link',
      'input',
      'select',
      'textarea',
      'zero',
    ]);
  });

  it('reads controls from an injected document', () => {
    const injected = document.implementation.createHTMLDocument('injected');
    const container = injected.createElement('div');
    container.innerHTML = '<button id="a">a</button><a id="b" href="#b">b</a>';
    injected.body.append(container);

    expect(focusableControls(container).map((node) => node.id)).toEqual([
      'a',
      'b',
    ]);
  });
});

describe('inertBackground and restoreBackground', () => {
  it('snapshots every top-level host child except the overlay and restores exact values', () => {
    document.body.innerHTML = `
      <div id="app"></div>
      <div id="empty-inert" inert=""></div>
      <div id="true-inert" inert="true"></div>
      <div id="overlay"></div>
    `;
    const host = document.body;
    const app = must<HTMLElement>('#app');
    const emptyInert = must<HTMLElement>('#empty-inert');
    const trueInert = must<HTMLElement>('#true-inert');
    const overlay = must<HTMLElement>('#overlay');

    const snapshots = inertBackground(host, overlay);

    expect(snapshots).toHaveLength(3);
    expect(snapshots.map(({ node, value }) => [node.id, value])).toEqual([
      ['app', null],
      ['empty-inert', ''],
      ['true-inert', 'true'],
    ]);
    expect(app.getAttribute('inert')).toBe('');
    expect(emptyInert.getAttribute('inert')).toBe('');
    expect(trueInert.getAttribute('inert')).toBe('');
    expect(overlay.hasAttribute('inert')).toBe(false);

    restoreBackground(snapshots);

    expect(app.hasAttribute('inert')).toBe(false);
    expect(emptyInert.getAttribute('inert')).toBe('');
    expect(trueInert.getAttribute('inert')).toBe('true');
  });
});

describe('cycleFocus', () => {
  function mountDialog(): {
    readonly container: HTMLElement;
    readonly first: HTMLButtonElement;
    readonly second: HTMLButtonElement;
  } {
    document.body.innerHTML = `
      <button id="outside" type="button">outside</button>
      <div id="dialog">
        <button id="first" type="button">first</button>
        <button id="second" type="button">second</button>
      </div>
    `;
    return {
      container: must<HTMLElement>('#dialog'),
      first: must<HTMLButtonElement>('#first'),
      second: must<HTMLButtonElement>('#second'),
    };
  }

  it('cycles forward and backward and wraps at both ends', () => {
    const { container, first, second } = mountDialog();
    first.focus();

    const forward = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    cycleFocus(document, container, forward);
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(second);

    const wrapForward = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    cycleFocus(document, container, wrapForward);
    expect(document.activeElement).toBe(first);

    const wrapBackward = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    cycleFocus(document, container, wrapBackward);
    expect(document.activeElement).toBe(second);
  });

  it('pulls focus back inside when it started outside the container', () => {
    const { container, first, second } = mountDialog();
    const outside = must<HTMLButtonElement>('#outside');
    outside.focus();

    const forward = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    cycleFocus(document, container, forward);
    expect(document.activeElement).toBe(first);

    outside.focus();
    const backward = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    cycleFocus(document, container, backward);
    expect(document.activeElement).toBe(second);
  });

  it('still consumes Tab when the container has no controls', () => {
    document.body.innerHTML = '<div id="dialog"></div>';
    const container = must<HTMLElement>('#dialog');
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });

    cycleFocus(document, container, event);

    expect(event.defaultPrevented).toBe(true);
  });

  it('moves focus relative to the current control in a cross-realm iframe document', () => {
    const iframe = document.createElement('iframe');
    document.body.append(iframe);
    const frameDocument = iframe.contentDocument;
    const frameWindow = frameDocument?.defaultView ?? null;
    if (frameDocument === null || frameWindow === null) {
      throw new Error('iframe did not expose a cross-realm document');
    }
    expect(frameWindow.HTMLElement).not.toBe(HTMLElement);

    frameDocument.body.innerHTML = `
      <button id="cancel" type="button">取消</button>
      <button id="confirm" type="button">确认导入</button>
    `;
    const cancel = frameDocument.querySelector<HTMLButtonElement>('#cancel');
    const confirm = frameDocument.querySelector<HTMLButtonElement>('#confirm');
    if (cancel === null || confirm === null) {
      throw new Error('missing cross-realm fixture controls');
    }
    expect(cancel instanceof HTMLElement).toBe(false);
    expect(cancel instanceof frameWindow.HTMLElement).toBe(true);

    const tab = (shiftKey = false): KeyboardEvent =>
      new frameWindow.KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey,
        bubbles: true,
        cancelable: true,
      });

    cancel.focus();
    expect(frameDocument.activeElement).toBe(cancel);

    const forward = tab();
    cycleFocus(frameDocument, frameDocument.body, forward);
    expect(forward.defaultPrevented).toBe(true);
    expect(frameDocument.activeElement).toBe(confirm);

    const wrapForward = tab();
    cycleFocus(frameDocument, frameDocument.body, wrapForward);
    expect(wrapForward.defaultPrevented).toBe(true);
    expect(frameDocument.activeElement).toBe(cancel);

    const wrapBackward = tab(true);
    cycleFocus(frameDocument, frameDocument.body, wrapBackward);
    expect(wrapBackward.defaultPrevented).toBe(true);
    expect(frameDocument.activeElement).toBe(confirm);

    const backward = tab(true);
    cycleFocus(frameDocument, frameDocument.body, backward);
    expect(backward.defaultPrevented).toBe(true);
    expect(frameDocument.activeElement).toBe(cancel);
  });

  it('falls back to the host HTMLElement in a document without a window', () => {
    const windowless = document.implementation.createHTMLDocument('windowless');
    expect(windowless.defaultView).toBeNull();
    const container = windowless.createElement('div');
    container.innerHTML = `
      <button id="first" type="button">first</button>
      <button id="second" type="button">second</button>
    `;
    windowless.body.append(container);
    const first = container.querySelector<HTMLButtonElement>('#first');
    const second = container.querySelector<HTMLButtonElement>('#second');
    if (first === null || second === null) {
      throw new Error('missing windowless fixture controls');
    }
    // jsdom still creates host-realm nodes here but never focuses elements in a
    // document without a window, so track focus through the getter and focus
    // methods cycleFocus reads and calls.
    expect(first instanceof HTMLElement).toBe(true);
    let active: Element = first;
    vi.spyOn(windowless, 'activeElement', 'get').mockImplementation(
      () => active,
    );
    vi.spyOn(first, 'focus').mockImplementation(() => {
      active = first;
    });
    vi.spyOn(second, 'focus').mockImplementation(() => {
      active = second;
    });

    const tab = (shiftKey = false): KeyboardEvent =>
      new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey,
        bubbles: true,
        cancelable: true,
      });

    const forward = tab();
    cycleFocus(windowless, container, forward);
    expect(forward.defaultPrevented).toBe(true);
    expect(windowless.activeElement).toBe(second);

    const wrapForward = tab();
    cycleFocus(windowless, container, wrapForward);
    expect(wrapForward.defaultPrevented).toBe(true);
    expect(windowless.activeElement).toBe(first);

    const wrapBackward = tab(true);
    cycleFocus(windowless, container, wrapBackward);
    expect(wrapBackward.defaultPrevented).toBe(true);
    expect(windowless.activeElement).toBe(second);

    const backward = tab(true);
    cycleFocus(windowless, container, backward);
    expect(backward.defaultPrevented).toBe(true);
    expect(windowless.activeElement).toBe(first);
  });
});

describe('bindModalKeyboard', () => {
  it('closes on Escape only while open and stops after unbind', () => {
    document.body.innerHTML = '<button id="opener" type="button">open</button>';
    const opener = must<HTMLButtonElement>('#opener');
    opener.focus();
    let open = false;
    const onEscape = vi.fn();
    const unbind = bind({
      document,
      isOpen: () => open,
      onEscape,
    });

    const closed = press(opener, keydown('Escape'));
    expect(closed.defaultPrevented).toBe(false);
    expect(onEscape).not.toHaveBeenCalled();

    open = true;
    const opened = press(opener, keydown('Escape'));
    expect(opened.defaultPrevented).toBe(true);
    expect(onEscape).toHaveBeenCalledTimes(1);

    unbind();
    press(opener, keydown('Escape'));
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it('ignores other keys and Tab when no trap container is configured', () => {
    document.body.innerHTML = `
      <button id="one" type="button">one</button>
      <button id="two" type="button">two</button>
    `;
    const one = must<HTMLButtonElement>('#one');
    one.focus();
    const onEscape = vi.fn();
    bind({ document, onEscape });

    const tab = press(one, keydown('Tab'));
    expect(tab.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(one);

    const enter = press(one, keydown('Enter'));
    expect(enter.defaultPrevented).toBe(false);
    expect(onEscape).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(one);
  });

  it('traps Tab in the supplied container and still closes on Escape', () => {
    document.body.innerHTML = `
      <button id="outside" type="button">outside</button>
      <div id="dialog">
        <button id="first" type="button">first</button>
        <button id="second" type="button">second</button>
      </div>
    `;
    const outside = must<HTMLButtonElement>('#outside');
    const dialog = must<HTMLElement>('#dialog');
    const first = must<HTMLButtonElement>('#first');
    const second = must<HTMLButtonElement>('#second');
    const onEscape = vi.fn();
    bind({
      document,
      onEscape,
      trapFocusIn: () => dialog,
    });

    outside.focus();
    const tab = press(outside, keydown('Tab'));
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    press(first, keydown('Tab'));
    expect(document.activeElement).toBe(second);
    press(second, keydown('Tab', true));
    expect(document.activeElement).toBe(first);

    const escape = press(first, keydown('Escape'));
    expect(escape.defaultPrevented).toBe(true);
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it('leaves Tab to the browser when the trap container is absent', () => {
    document.body.innerHTML = '<button id="one" type="button">one</button>';
    const one = must<HTMLButtonElement>('#one');
    one.focus();
    const trapFocusIn = vi.fn(() => null);
    bind({ document, trapFocusIn });

    const tab = press(one, keydown('Tab'));

    expect(trapFocusIn).toHaveBeenCalledTimes(1);
    expect(tab.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(one);
  });

  it('ignores Escape without preventing it when no onEscape is configured', () => {
    document.body.innerHTML = `
      <button id="one" type="button">one</button>
      <div id="dialog"><button type="button">first</button></div>
    `;
    const one = must<HTMLButtonElement>('#one');
    one.focus();
    const trapFocusIn = vi.fn(() => must<HTMLElement>('#dialog'));
    bind({ document, trapFocusIn });

    const escape = press(one, keydown('Escape'));

    expect(escape.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(one);
    expect(trapFocusIn).not.toHaveBeenCalled();
  });

  it('binds the listener to the injected document, not the ambient one', () => {
    const injected = document.implementation.createHTMLDocument('injected');
    const onEscape = vi.fn();
    const onMainDocument = vi.fn();
    document.addEventListener('keydown', onMainDocument);
    try {
      bind({
        document: injected,
        onEscape,
      });

      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      injected.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      expect(onEscape).toHaveBeenCalledTimes(1);
      expect(onMainDocument).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', onMainDocument);
    }
  });

  it('binds Escape-only closers for inline panels', () => {
    let open = true;
    const onClose = vi.fn();
    unbinders.push(
      bindEscapeClose({
        document,
        isOpen: () => open,
        onClose,
      }),
    );

    const tab = press(document.body, keydown('Tab'));
    expect(tab.defaultPrevented).toBe(false);

    const escape = press(document.body, keydown('Escape'));
    expect(escape.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    open = false;
    const closed = press(document.body, keydown('Escape'));
    expect(closed.defaultPrevented).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('focusIfConnected', () => {
  it('focuses a connected element with the requested scroll option', () => {
    document.body.innerHTML = '<button id="opener" type="button">open</button>';
    const opener = must<HTMLButtonElement>('#opener');
    const focus = vi.spyOn(opener, 'focus');

    expect(focusIfConnected(opener)).toBe(true);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });

    focus.mockClear();
    expect(focusIfConnected(opener, false)).toBe(true);
    expect(focus).toHaveBeenCalledWith({ preventScroll: false });
  });

  it('skips detached or missing targets and swallows focus errors', () => {
    const detached = document.createElement('button');
    const detachedFocus = vi.spyOn(detached, 'focus');
    expect(focusIfConnected(detached)).toBe(false);
    expect(focusIfConnected(null)).toBe(false);
    expect(focusIfConnected(undefined)).toBe(false);
    expect(detachedFocus).not.toHaveBeenCalled();

    document.body.innerHTML = '<button id="hostile" type="button">x</button>';
    const hostile = must<HTMLButtonElement>('#hostile');
    vi.spyOn(hostile, 'focus').mockImplementation(() => {
      throw new Error('focus blocked');
    });
    expect(focusIfConnected(hostile)).toBe(false);
  });
});

describe('page integration', () => {
  it('ghosts-page reuses the shared Escape and focus helpers', () => {
    const source = sourceOf('ghosts-page.ts');

    expect(source).toMatch(
      /import\s*\{[^}]*\bbindEscapeClose\b[^}]*\}\s*from\s*'\.\/page-modal'/,
    );
    expect(source).toMatch(
      /import\s*\{[^}]*\bfocusIfConnected\b[^}]*\}\s*from\s*'\.\/page-modal'/,
    );
    expect(source).toMatch(/\bbindEscapeClose\s*\(/);
    expect(source).toMatch(/\bfocusIfConnected\s*\(/);
    expect(source).not.toMatch(/\bfunction\s+focusIfConnected\b/);
    expect(source).not.toContain("addEventListener('keydown'");
  });

  it('save-import reuses the shared keyboard, inert and focus helpers', () => {
    const source = sourceOf('save-import.ts');

    for (const helper of [
      'bindModalKeyboard',
      'focusIfConnected',
      'inertBackground',
      'restoreBackground',
      'InertSnapshot',
    ]) {
      expect(source, `save-import should import ${helper}`).toMatch(
        new RegExp(
          `import\\s*\\{[^}]*\\b${helper}\\b[^}]*\\}\\s*from\\s*'\\.\\/page-modal'`,
        ),
      );
    }
    for (const helper of [
      'bindModalKeyboard',
      'focusIfConnected',
      'inertBackground',
      'restoreBackground',
    ]) {
      expect(source, `save-import should call ${helper}`).toMatch(
        new RegExp(`\\b${helper}\\s*\\(`),
      );
    }
    expect(source).not.toMatch(/\bconst\s+FOCUSABLE_SELECTOR\b/);
    expect(source).not.toMatch(/\bfunction\s+focusableControls\b/);
    expect(source).not.toMatch(/\bfunction\s+inertBackground\b/);
    expect(source).not.toMatch(/\bfunction\s+restoreBackground\b/);
    expect(source).not.toMatch(/\binterface\s+InertSnapshot\b/);
    expect(source).not.toContain("addEventListener('keydown'");
  });

  it('settings-page reuses the shared Escape and focus helpers', () => {
    const source = sourceOf('settings-page.ts');

    expect(source).toMatch(
      /import\s*\{[^}]*\bbindEscapeClose\b[^}]*\}\s*from\s*'\.\/page-modal'/,
    );
    expect(source).toMatch(
      /import\s*\{[^}]*\bfocusIfConnected\b[^}]*\}\s*from\s*'\.\/page-modal'/,
    );
    expect(source).toMatch(/\bbindEscapeClose\s*\(/);
    expect(source).toMatch(/\bfocusIfConnected\s*\(/);
    expect(source).not.toMatch(/\bconst\s+onKeydown\b/);
    expect(source).not.toContain("addEventListener('keydown'");
    expect(source).not.toMatch(/\bresetButton\.focus\s*\(/);
    expect(source).not.toMatch(/\bresetYes\.focus\s*\(/);
  });
});
