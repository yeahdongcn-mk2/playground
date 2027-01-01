// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioService } from '../../src/core/audio';
import { SettingsService } from '../../src/core/settings';
import { createBrowserStorage } from '../../src/core/storage';
import {
  TEXT_SCALE_ROOT_FONT_PX,
  TEXT_SCALE_SETTING_VALUES,
} from '../../src/share/settings';
import type { LocalDataResetResult } from '../../src/share/local-data-reset';
import {
  SETTINGS_PAGE_TITLE,
  renderSettingsPage,
  type RenderedSettingsPage,
  type SettingsPageOptions,
} from '../../src/app/settings-page';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(TEST_DIR, '..', '..');
const PAGE_SOURCE = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'settings-page.ts'),
  'utf8',
);
const PAGE_CSS = readFileSync(
  join(REPO_ROOT, 'src', 'app', 'settings-page.css'),
  'utf8',
);
const APP_CSS = readFileSync(
  join(REPO_ROOT, 'src', 'styles', 'app.css'),
  'utf8',
);

const SOUND_KEY = 'playground:v1:settings.sound';
const VOLUME_KEY = 'playground:v1:settings.volume';
const MOTION_KEY = 'playground:v1:settings.motion';
const TEXT_SCALE_KEY = 'playground:v1:settings.textScale';

interface Harness {
  readonly page: RenderedSettingsPage;
  readonly settings: SettingsService;
  readonly audio: AudioService;
}

const rendered: RenderedSettingsPage[] = [];

interface MountOptions {
  readonly clearLocalData?: () => LocalDataResetResult;
}

function mount(options: MountOptions = {}): Harness {
  const storage = createBrowserStorage();
  const settings = new SettingsService(storage);
  const audio = new AudioService(storage);
  const page = renderSettingsPage({
    settings,
    audio,
    clearLocalData: options.clearLocalData,
  });
  document.body.append(page.element);
  rendered.push(page);
  return { page, settings, audio };
}

function pressEscape(target: EventTarget = document): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event;
}

function byTestId<T extends HTMLElement = HTMLElement>(
  root: ParentNode,
  testId: string,
): T {
  const element = root.querySelector<T>(`[data-testid="${testId}"]`);
  if (element === null) {
    throw new Error(`missing [data-testid="${testId}"]`);
  }
  return element;
}

function inputByTestId(testId: string): HTMLInputElement {
  return byTestId<HTMLInputElement>(document, testId);
}

function setRange(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  window.localStorage.clear();
  document.body.replaceChildren();
});

afterEach(() => {
  for (const page of rendered.splice(0)) {
    page.dispose();
    page.element.remove();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  document.body.replaceChildren();
});

describe('settings page rendering', () => {
  it('renders one titled settings section with the return-to-hub link', () => {
    const { page } = mount();

    expect(page.title).toBe('设置');
    expect(page.title).toBe(SETTINGS_PAGE_TITLE);
    expect(page.element.tagName).toBe('SECTION');
    expect(page.element.className).toBe('settings-page');
    expect(page.element.getAttribute('data-testid')).toBe('settings-page');
    expect(page.element.getAttribute('aria-labelledby')).toBe('settings-title');

    const headings = page.element.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0]?.textContent).toBe('设置');
    expect(headings[0]?.id).toBe('settings-title');

    const home = byTestId<HTMLAnchorElement>(page.element, 'settings-home');
    expect(home.tagName).toBe('A');
    expect(home.getAttribute('href')).toBe('#/');
    expect(home.textContent).toBe('返回大厅');
  });

  it('renders the three controls with their default values and visible labels', () => {
    const { page } = mount();

    const sound = byTestId<HTMLInputElement>(page.element, 'settings-sound');
    expect(sound.type).toBe('checkbox');
    expect(sound.checked).toBe(true);
    expect(sound.getAttribute('aria-checked')).toBe('true');
    expect(sound.labels?.[0]?.textContent?.trim()).toBe('音效');

    const volume = byTestId<HTMLInputElement>(page.element, 'settings-volume');
    expect(volume.type).toBe('range');
    expect(volume.min).toBe('0');
    expect(volume.max).toBe('100');
    expect(volume.step).toBe('1');
    expect(volume.value).toBe('100');
    expect(volume.labels?.[0]?.textContent?.trim()).toBe('音量');
    const volumeValue = byTestId(page.element, 'settings-volume-value');
    expect(volumeValue.tagName).toBe('OUTPUT');
    expect(volumeValue.textContent).toBe('100');

    const system = byTestId<HTMLInputElement>(
      page.element,
      'settings-motion-system',
    );
    const reduce = byTestId<HTMLInputElement>(
      page.element,
      'settings-motion-reduce',
    );
    expect(system.type).toBe('radio');
    expect(reduce.type).toBe('radio');
    expect(system.name).toBe(reduce.name);
    expect(system.checked).toBe(true);
    expect(reduce.checked).toBe(false);
    expect(system.getAttribute('aria-checked')).toBe('true');
    expect(reduce.getAttribute('aria-checked')).toBe('false');
    expect(system.labels?.[0]?.textContent?.trim()).toBe('跟随系统');
    expect(reduce.labels?.[0]?.textContent?.trim()).toBe('始终减弱');
  });

  it('shows the defaults for invalid stored values without rewriting the keys', () => {
    window.localStorage.setItem(SOUND_KEY, 'maybe');
    window.localStorage.setItem(VOLUME_KEY, '999');
    window.localStorage.setItem(MOTION_KEY, 'weird');
    window.localStorage.setItem(TEXT_SCALE_KEY, 'giant');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');

    const { page } = mount();

    expect(inputByTestId('settings-sound').checked).toBe(true);
    expect(inputByTestId('settings-volume').value).toBe('100');
    expect(byTestId(page.element, 'settings-volume-value').textContent).toBe('100');
    expect(inputByTestId('settings-motion-system').checked).toBe(true);
    expect(inputByTestId('settings-motion-reduce').checked).toBe(false);

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(SOUND_KEY)).toBe('maybe');
    expect(window.localStorage.getItem(VOLUME_KEY)).toBe('999');
    expect(window.localStorage.getItem(MOTION_KEY)).toBe('weird');
    expect(window.localStorage.getItem(TEXT_SCALE_KEY)).toBe('giant');
  });

  it('reflects valid stored settings on first paint', () => {
    window.localStorage.setItem(SOUND_KEY, 'off');
    window.localStorage.setItem(VOLUME_KEY, '37');
    window.localStorage.setItem(MOTION_KEY, 'reduce');
    window.localStorage.setItem(TEXT_SCALE_KEY, 'xlarge');

    const { page } = mount();

    expect(inputByTestId('settings-sound').checked).toBe(false);
    expect(inputByTestId('settings-sound').getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(inputByTestId('settings-volume').value).toBe('37');
    expect(byTestId(page.element, 'settings-volume-value').textContent).toBe('37');
    expect(inputByTestId('settings-motion-system').checked).toBe(false);
    expect(inputByTestId('settings-motion-reduce').checked).toBe(true);
    expect(inputByTestId('settings-motion-reduce').getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(window.localStorage.getItem(TEXT_SCALE_KEY)).toBe('xlarge');
  });
});

describe('settings page clear-local-data confirmation', () => {
  const RESET_KEY = 'playground:v1:snake.best.easy';
  const VOLUME_KEY_LOCAL = 'playground:v1:settings.volume';
  const REPORT_KEY = 'playground:v1:report.history';
  const OTHER_KEY = 'other-app:keep';
  const OTHER_PREFIX_KEY = 'playground:v10:keep';

  function resetButton(page: RenderedSettingsPage): HTMLButtonElement {
    return byTestId<HTMLButtonElement>(page.element, 'settings-reset');
  }

  function confirmPanel(page: RenderedSettingsPage): HTMLElement {
    return byTestId(page.element, 'settings-reset-confirm');
  }

  it('renders the reset card and does not clear anything before confirmation', () => {
    window.localStorage.setItem(RESET_KEY, '12');
    window.localStorage.setItem(OTHER_KEY, 'keep');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clearLocalData = vi.fn(() => ({ ok: true, removed: 1 }) as const);
    const { page } = mount({ clearLocalData });

    const trigger = resetButton(page);
    const panel = confirmPanel(page);
    expect(trigger.textContent).toBe('清空本机数据');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    expect(
      byTestId(page.element, 'settings-home').closest('footer'),
    ).not.toBeNull();

    trigger.click();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toContain('最高分');
    expect(panel.textContent).toContain('战绩册');
    expect(panel.textContent).toContain('每日打卡');
    expect(panel.textContent).toContain('成就');
    expect(panel.textContent).toContain('幽灵');
    expect(panel.textContent).toContain('未完成续玩');
    expect(panel.textContent).toContain('设置');
    expect(panel.textContent).toContain('不会碰其他应用的数据');
    expect(
      byTestId(page.element, 'settings-reset-confirm-yes').textContent,
    ).toBe('确认清空');
    expect(byTestId(page.element, 'settings-reset-cancel').textContent).toBe(
      '取消',
    );
    expect(clearLocalData).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(RESET_KEY)).toBe('12');
    expect(window.localStorage.getItem(OTHER_KEY)).toBe('keep');
  });

  it('collapses without deleting or clearing on cancel and Escape, restoring focus', () => {
    window.localStorage.setItem(RESET_KEY, '12');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clearLocalData = vi.fn(() => ({ ok: true, removed: 1 }) as const);
    const { page } = mount({ clearLocalData });
    const trigger = resetButton(page);
    const panel = confirmPanel(page);
    const cancel = byTestId<HTMLButtonElement>(
      page.element,
      'settings-reset-cancel',
    );
    const yes = byTestId<HTMLButtonElement>(
      page.element,
      'settings-reset-confirm-yes',
    );

    trigger.click();
    cancel.focus();
    cancel.click();
    expect(panel.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(clearLocalData).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(RESET_KEY)).toBe('12');

    trigger.click();
    yes.focus();
    pressEscape();
    expect(panel.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(clearLocalData).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(RESET_KEY)).toBe('12');
  });

  it('calls the clear seam once, disables immediately and announces the removed count', () => {
    let yes: HTMLButtonElement | null = null;
    let disabledWhileClearing: boolean | null = null;
    const clearLocalData = vi.fn(() => {
      disabledWhileClearing = yes?.disabled ?? null;
      return { ok: true, removed: 3 } as const;
    });
    const { page } = mount({ clearLocalData });
    const trigger = resetButton(page);
    yes = byTestId<HTMLButtonElement>(
      page.element,
      'settings-reset-confirm-yes',
    );

    trigger.click();
    expect(clearLocalData).not.toHaveBeenCalled();
    yes.click();
    yes.click();

    expect(clearLocalData).toHaveBeenCalledTimes(1);
    expect(disabledWhileClearing).toBe(true);
    expect(yes.disabled).toBe(true);
    const status = byTestId(page.element, 'settings-reset-status');
    expect(status.getAttribute('role')).toBe('status');
    expect(status.textContent).toBe('已清空 3 条');
    expect(byTestId(page.element, 'settings-reset-alert').textContent).toBe('');
    expect(confirmPanel(page).hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('announces failures through the alert region without claiming success', () => {
    const clearLocalData = vi.fn(
      (): LocalDataResetResult => ({
        ok: false,
        code: 'storage-remove-failed',
        reason: 'storage remove denied',
        removed: 1,
      }),
    );
    const { page } = mount({ clearLocalData });
    const trigger = resetButton(page);
    const yes = byTestId<HTMLButtonElement>(
      page.element,
      'settings-reset-confirm-yes',
    );

    trigger.click();
    yes.click();

    expect(clearLocalData).toHaveBeenCalledTimes(1);
    expect(yes.disabled).toBe(false);
    expect(document.activeElement).toBe(yes);
    const alert = byTestId(page.element, 'settings-reset-alert');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain('失败');
    expect(byTestId(page.element, 'settings-reset-status').textContent).toBe('');
  });

  it('resets the disabled confirm button and announcements when reopened after success', () => {
    const clearLocalData = vi.fn(() => ({ ok: true, removed: 2 }) as const);
    const { page } = mount({ clearLocalData });
    const trigger = resetButton(page);
    const panel = confirmPanel(page);
    const yes = byTestId<HTMLButtonElement>(
      page.element,
      'settings-reset-confirm-yes',
    );
    const status = byTestId(page.element, 'settings-reset-status');
    const alert = byTestId(page.element, 'settings-reset-alert');

    trigger.click();
    yes.click();
    expect(yes.disabled).toBe(true);
    expect(status.textContent).toBe('已清空 2 条');
    expect(panel.hidden).toBe(true);

    trigger.click();
    expect(panel.hidden).toBe(false);
    expect(yes.disabled).toBe(false);
    expect(status.textContent).toBe('');
    expect(alert.textContent).toBe('');
  });

  it('re-enables retry and clears the alert when reopened after a failure', () => {
    const clearLocalData = vi.fn(
      (): LocalDataResetResult => ({
        ok: false,
        code: 'storage-remove-failed',
        reason: 'storage remove denied',
        removed: 0,
      }),
    );
    const { page } = mount({ clearLocalData });
    const trigger = resetButton(page);
    const panel = confirmPanel(page);
    const cancel = byTestId<HTMLButtonElement>(
      page.element,
      'settings-reset-cancel',
    );
    const yes = byTestId<HTMLButtonElement>(
      page.element,
      'settings-reset-confirm-yes',
    );
    const status = byTestId(page.element, 'settings-reset-status');
    const alert = byTestId(page.element, 'settings-reset-alert');

    trigger.click();
    yes.click();
    expect(yes.disabled).toBe(false);
    expect(document.activeElement).toBe(yes);
    expect(alert.textContent).toContain('失败');

    cancel.click();
    expect(panel.hidden).toBe(true);
    trigger.click();
    expect(panel.hidden).toBe(false);
    expect(yes.disabled).toBe(false);
    expect(alert.textContent).toBe('');
    expect(status.textContent).toBe('');

    yes.click();
    expect(alert.textContent).toContain('失败');
    pressEscape();
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    trigger.click();
    expect(panel.hidden).toBe(false);
    expect(yes.disabled).toBe(false);
    expect(alert.textContent).toBe('');
    expect(status.textContent).toBe('');
  });

  it('treats a throwing injected clear seam as a failure', () => {
    const clearLocalData = vi.fn((): LocalDataResetResult => {
      throw new Error('clear seam exploded');
    });
    const { page } = mount({ clearLocalData });
    resetButton(page).click();
    const yes = byTestId<HTMLButtonElement>(
      page.element,
      'settings-reset-confirm-yes',
    );
    yes.click();

    expect(clearLocalData).toHaveBeenCalledTimes(1);
    expect(yes.disabled).toBe(false);
    expect(
      byTestId(page.element, 'settings-reset-alert').textContent,
    ).toContain('失败');
    expect(byTestId(page.element, 'settings-reset-status').textContent).toBe('');
  });

  it('uses the shared reset contract when no clear callback is injected', () => {
    window.localStorage.setItem(RESET_KEY, '12');
    window.localStorage.setItem(VOLUME_KEY_LOCAL, '80');
    window.localStorage.setItem(REPORT_KEY, '[]');
    window.localStorage.setItem(OTHER_KEY, 'keep');
    window.localStorage.setItem(OTHER_PREFIX_KEY, 'v10');
    const { page } = mount();

    resetButton(page).click();
    byTestId<HTMLButtonElement>(
      page.element,
      'settings-reset-confirm-yes',
    ).click();

    expect(window.localStorage.getItem(RESET_KEY)).toBeNull();
    expect(window.localStorage.getItem(VOLUME_KEY_LOCAL)).toBeNull();
    expect(window.localStorage.getItem(REPORT_KEY)).toBeNull();
    expect(window.localStorage.getItem(OTHER_KEY)).toBe('keep');
    expect(window.localStorage.getItem(OTHER_PREFIX_KEY)).toBe('v10');
    expect(byTestId(page.element, 'settings-reset-status').textContent).toBe(
      '已清空 3 条',
    );
    expect(byTestId(page.element, 'settings-reset-alert').textContent).toBe('');
  });

  it('announces failure when the shared reset contract cannot remove storage', () => {
    window.localStorage.setItem(RESET_KEY, '12');
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('storage remove denied');
    });
    const { page } = mount();

    resetButton(page).click();
    byTestId<HTMLButtonElement>(
      page.element,
      'settings-reset-confirm-yes',
    ).click();

    const alert = byTestId(page.element, 'settings-reset-alert');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain('失败');
    expect(byTestId(page.element, 'settings-reset-status').textContent).toBe('');
    expect(window.localStorage.getItem(RESET_KEY)).toBe('12');
    expect(
      byTestId<HTMLButtonElement>(
        page.element,
        'settings-reset-confirm-yes',
      ).disabled,
    ).toBe(false);
  });

  it('ignores Escape while the confirmation panel is closed', () => {
    const { page } = mount();
    const home = byTestId<HTMLAnchorElement>(page.element, 'settings-home');
    home.focus();

    const event = pressEscape();

    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(home);
    expect(confirmPanel(page).hidden).toBe(true);
    expect(resetButton(page).getAttribute('aria-expanded')).toBe('false');
  });

  it('removes the document keydown listener once on dispose', () => {
    const addListener = vi.spyOn(document, 'addEventListener');
    const removeListener = vi.spyOn(document, 'removeEventListener');
    const { page } = mount();
    const keydownCall = addListener.mock.calls.find(
      ([type]) => type === 'keydown',
    );
    expect(keydownCall).toBeDefined();
    if (keydownCall === undefined) {
      throw new Error('settings page did not register a keydown listener');
    }
    const handler = keydownCall[1];
    expect(addListener).toHaveBeenCalledWith('keydown', handler);

    page.dispose();
    expect(removeListener).toHaveBeenCalledWith('keydown', handler);
    expect(removeListener).toHaveBeenCalledTimes(1);

    page.dispose();
    expect(removeListener).toHaveBeenCalledTimes(1);
  });

  it('cleans up the settings subscription and ignores reset events after dispose', () => {
    const unsubscribe = vi.fn();
    const subscribe = vi
      .spyOn(SettingsService.prototype, 'subscribe')
      .mockReturnValue(unsubscribe);
    const clearLocalData = vi.fn(() => ({ ok: true, removed: 0 }) as const);
    const { page } = mount({ clearLocalData });
    const trigger = resetButton(page);
    const panel = confirmPanel(page);
    const yes = byTestId<HTMLButtonElement>(
      page.element,
      'settings-reset-confirm-yes',
    );

    expect(subscribe).toHaveBeenCalledTimes(1);
    trigger.click();
    page.dispose();
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    yes.click();
    pressEscape();
    trigger.click();
    expect(clearLocalData).not.toHaveBeenCalled();
    expect(yes.disabled).toBe(false);
    expect(panel.hidden).toBe(false);
    page.dispose();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe('settings page immediate writes', () => {
  it('writes settings.volume and calls the AudioService volume capability', () => {
    const { page, audio } = mount();
    const volume = inputByTestId('settings-volume');
    const volumeValue = byTestId(page.element, 'settings-volume-value');
    const setVolume = vi.spyOn(audio, 'setVolume');

    setRange(volume, '42');

    expect(window.localStorage.getItem(VOLUME_KEY)).toBe('42');
    expect(volume.value).toBe('42');
    expect(volumeValue.textContent).toBe('42');
    expect(setVolume).toHaveBeenCalledWith(42);
    expect(audio.volume).toBe(42);

    setRange(volume, '0');
    expect(window.localStorage.getItem(VOLUME_KEY)).toBe('0');
    expect(volumeValue.textContent).toBe('0');
    expect(audio.volume).toBe(0);

    setRange(volume, '100');
    expect(window.localStorage.getItem(VOLUME_KEY)).toBe('100');
    expect(volumeValue.textContent).toBe('100');
    expect(audio.volume).toBe(100);
  });

  it('writes settings.motion for both options and keeps the radios readable', () => {
    mount();
    const system = inputByTestId('settings-motion-system');
    const reduce = inputByTestId('settings-motion-reduce');

    reduce.checked = true;
    reduce.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.localStorage.getItem(MOTION_KEY)).toBe('reduce');
    expect(system.checked).toBe(false);
    expect(reduce.checked).toBe(true);
    expect(reduce.getAttribute('aria-checked')).toBe('true');
    expect(system.getAttribute('aria-checked')).toBe('false');

    system.checked = true;
    system.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.localStorage.getItem(MOTION_KEY)).toBe('system');
    expect(system.checked).toBe(true);
    expect(reduce.checked).toBe(false);
    expect(system.getAttribute('aria-checked')).toBe('true');
    expect(reduce.getAttribute('aria-checked')).toBe('false');
  });

  it('writes settings.sound, applies it to AudioService and follows external changes', () => {
    const { settings, audio } = mount();
    const sound = inputByTestId('settings-sound');
    const setEnabled = vi.spyOn(audio, 'setEnabled');

    sound.checked = false;
    sound.dispatchEvent(new Event('change', { bubbles: true }));

    expect(window.localStorage.getItem(SOUND_KEY)).toBe('off');
    expect(sound.checked).toBe(false);
    expect(sound.getAttribute('aria-checked')).toBe('false');
    expect(audio.enabled).toBe(false);
    expect(setEnabled).toHaveBeenCalledWith(false);

    settings.setSound('on');
    expect(sound.checked).toBe(true);
    expect(sound.getAttribute('aria-checked')).toBe('true');

    settings.setSound('off');
    expect(sound.checked).toBe(false);
    expect(sound.getAttribute('aria-checked')).toBe('false');

    sound.checked = true;
    sound.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.localStorage.getItem(SOUND_KEY)).toBe('on');
    expect(audio.enabled).toBe(true);
  });

  it('keeps the volume and motion controls in sync with external settings writes', () => {
    const { page, settings } = mount();
    const volume = inputByTestId('settings-volume');
    const volumeValue = byTestId(page.element, 'settings-volume-value');

    settings.setVolume(15);
    expect(volume.value).toBe('15');
    expect(volumeValue.textContent).toBe('15');

    settings.setMotion('reduce');
    expect(inputByTestId('settings-motion-reduce').checked).toBe(true);
    expect(inputByTestId('settings-motion-system').checked).toBe(false);

    settings.setMotion('system');
    expect(inputByTestId('settings-motion-system').checked).toBe(true);
  });

  it('stops syncing and handling controls after dispose', () => {
    const { page, settings, audio } = mount();
    const sound = inputByTestId('settings-sound');
    const volume = inputByTestId('settings-volume');

    page.dispose();
    settings.setSound('off');
    settings.setVolume(20);
    settings.setMotion('reduce');
    expect(sound.checked).toBe(true);
    expect(volume.value).toBe('100');

    setRange(volume, '40');
    sound.checked = false;
    sound.dispatchEvent(new Event('change', { bubbles: true }));
    // The detached page must not write through its stale controls either.
    expect(window.localStorage.getItem(VOLUME_KEY)).toBe('20');
    expect(window.localStorage.getItem(SOUND_KEY)).toBe('off');
    expect(window.localStorage.getItem(MOTION_KEY)).toBe('reduce');
    expect(audio.enabled).toBe(true);
    expect(settings.read()).toEqual({
      sound: 'off',
      volume: 20,
      motion: 'reduce',
      textScale: 'normal',
    });
  });

  it('keeps stored values and audio state when storage writes fail', () => {
    window.localStorage.setItem(SOUND_KEY, 'on');
    window.localStorage.setItem(VOLUME_KEY, '50');
    window.localStorage.setItem(MOTION_KEY, 'system');
    const { page, audio } = mount();
    const sound = inputByTestId('settings-sound');
    const volume = inputByTestId('settings-volume');
    const reduce = inputByTestId('settings-motion-reduce');
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('quota exceeded');
      });

    sound.checked = false;
    sound.dispatchEvent(new Event('change', { bubbles: true }));
    expect(setItem).toHaveBeenCalled();
    expect(sound.checked).toBe(true);
    expect(sound.getAttribute('aria-checked')).toBe('true');
    expect(audio.enabled).toBe(true);
    expect(window.localStorage.getItem(SOUND_KEY)).toBe('on');

    setRange(volume, '10');
    expect(volume.value).toBe('50');
    expect(byTestId(page.element, 'settings-volume-value').textContent).toBe('50');
    expect(audio.volume).toBe(50);
    expect(window.localStorage.getItem(VOLUME_KEY)).toBe('50');

    reduce.checked = true;
    reduce.dispatchEvent(new Event('change', { bubbles: true }));
    expect(inputByTestId('settings-motion-system').checked).toBe(true);
    expect(reduce.checked).toBe(false);
    expect(window.localStorage.getItem(MOTION_KEY)).toBe('system');
  });

  it('lets keyboard focus reach every native control through its label', () => {
    const { page } = mount();
    for (const testId of [
      'settings-sound',
      'settings-volume',
      'settings-motion-system',
      'settings-motion-reduce',
    ]) {
      const input = byTestId<HTMLInputElement>(page.element, testId);
      input.focus();
      expect(document.activeElement, testId).toBe(input);
      expect(input.labels?.length, testId).toBeGreaterThanOrEqual(1);
    }
    expect(byTestId(page.element, 'settings-home').tabIndex).toBe(0);
  });
});

describe('settings page text scale control', () => {
  const TIERS = [
    ['settings-text-normal', 'normal', '标准'],
    ['settings-text-large', 'large', '大'],
    ['settings-text-xlarge', 'xlarge', '特大'],
  ] as const;

  it('renders the 正文大小 card with three native radios defaulting to 标准', () => {
    const { page } = mount();
    const card = page.element.querySelector(
      'section.settings-card[aria-labelledby="settings-text-scale-title"]',
    );
    expect(card).not.toBeNull();
    const heading = card?.querySelector('h2');
    expect(heading?.id).toBe('settings-text-scale-title');
    expect(heading?.textContent).toBe('正文大小');
    const fieldset = card?.querySelector('fieldset');
    expect(fieldset).not.toBeNull();
    expect(fieldset?.className).toBe('settings-text-scale');
    expect(fieldset?.querySelector('legend')?.textContent?.trim()).toBe('正文大小');
    expect(card?.textContent).toContain('立即改变整站文字大小');
    expect(card?.textContent).toContain('六款游戏界面');

    for (const [testId, value, label] of TIERS) {
      const input = byTestId<HTMLInputElement>(page.element, testId);
      expect(input.type).toBe('radio');
      expect(input.name).toBe('settings-text-scale');
      expect(input.value).toBe(value);
      expect(input.labels).toHaveLength(1);
      expect(input.labels?.[0]?.textContent?.trim()).toBe(label);
      expect(input.checked).toBe(value === 'normal');
      expect(input.getAttribute('aria-checked')).toBe(String(input.checked));
    }
  });

  it('writes settings.textScale for every tier and keeps the group in sync', () => {
    const { page } = mount();
    const normal = inputByTestId('settings-text-normal');
    const large = inputByTestId('settings-text-large');
    const xlarge = inputByTestId('settings-text-xlarge');

    large.checked = true;
    large.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.localStorage.getItem(TEXT_SCALE_KEY)).toBe('large');
    expect(normal.checked).toBe(false);
    expect(large.checked).toBe(true);
    expect(xlarge.checked).toBe(false);
    expect(large.getAttribute('aria-checked')).toBe('true');
    expect(normal.getAttribute('aria-checked')).toBe('false');
    expect(xlarge.getAttribute('aria-checked')).toBe('false');

    xlarge.checked = true;
    xlarge.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.localStorage.getItem(TEXT_SCALE_KEY)).toBe('xlarge');
    expect(large.checked).toBe(false);
    expect(xlarge.checked).toBe(true);
    expect(xlarge.getAttribute('aria-checked')).toBe('true');

    normal.checked = true;
    normal.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.localStorage.getItem(TEXT_SCALE_KEY)).toBe('normal');
    expect(normal.checked).toBe(true);
    expect(xlarge.checked).toBe(false);
    expect(byTestId(page.element, 'settings-text-normal').getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('reflects external writes through the service and both refresh() paths', () => {
    const { page, settings } = mount();

    settings.setTextScale('large');
    expect(inputByTestId('settings-text-large').checked).toBe(true);
    expect(inputByTestId('settings-text-normal').checked).toBe(false);
    expect(inputByTestId('settings-text-xlarge').checked).toBe(false);

    window.localStorage.setItem(TEXT_SCALE_KEY, 'xlarge');
    page.refresh();
    expect(inputByTestId('settings-text-xlarge').checked).toBe(true);
    expect(inputByTestId('settings-text-large').checked).toBe(false);
    expect(inputByTestId('settings-text-normal').checked).toBe(false);

    window.localStorage.setItem(TEXT_SCALE_KEY, 'large');
    settings.refresh();
    expect(inputByTestId('settings-text-large').checked).toBe(true);
    expect(inputByTestId('settings-text-xlarge').checked).toBe(false);

    settings.setTextScale('normal');
    expect(inputByTestId('settings-text-normal').checked).toBe(true);
  });

  it('falls back to 标准 for invalid stored textScale without rewriting the key', () => {
    window.localStorage.setItem(TEXT_SCALE_KEY, 'giant');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');

    const { page, settings } = mount();

    expect(inputByTestId('settings-text-normal').checked).toBe(true);
    expect(inputByTestId('settings-text-large').checked).toBe(false);
    expect(inputByTestId('settings-text-xlarge').checked).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(TEXT_SCALE_KEY)).toBe('giant');

    page.refresh();
    settings.refresh();

    expect(inputByTestId('settings-text-normal').checked).toBe(true);
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(TEXT_SCALE_KEY)).toBe('giant');
  });

  it('exposes accessible names and keyboard-focusable radios for the 正文大小 group', () => {
    const { page } = mount();
    for (const [testId, , label] of TIERS) {
      const input = byTestId<HTMLInputElement>(page.element, testId);
      expect(input.labels?.length).toBeGreaterThanOrEqual(1);
      expect(input.labels?.[0]?.textContent?.trim()).toBe(label);
      input.focus();
      expect(document.activeElement, testId).toBe(input);
      expect(input.tabIndex).toBeGreaterThanOrEqual(0);
    }
    expect(
      new Set(
        TIERS.map(([testId]) =>
          byTestId<HTMLInputElement>(page.element, testId).name,
        ),
      ).size,
    ).toBe(1);
    expect(
      byTestId(page.element, 'settings-text-normal').closest('fieldset')?.querySelector(
        'legend',
      )?.textContent,
    ).toBe('正文大小');
  });

  it('writes only settings.textScale and makes no network requests while changing the tier', () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no network')));
    const openSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const sendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const WebSocketSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('WebSocket', WebSocketSpy);

    mount();
    expect(window.localStorage.length).toBe(0);
    for (const [testId, value] of TIERS) {
      const input = inputByTestId(testId);
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      expect(window.localStorage.getItem(TEXT_SCALE_KEY)).toBe(value);
      expect(window.localStorage.length).toBe(1);
      expect(window.localStorage.key(0)).toBe(TEXT_SCALE_KEY);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
    expect(WebSocketSpy).not.toHaveBeenCalled();
  });

  it('ignores text scale changes after dispose', () => {
    const { page, settings } = mount();
    page.dispose();

    settings.setTextScale('large');
    expect(inputByTestId('settings-text-normal').checked).toBe(true);
    expect(inputByTestId('settings-text-large').checked).toBe(false);

    const xlarge = inputByTestId('settings-text-xlarge');
    xlarge.checked = true;
    xlarge.dispatchEvent(new Event('change', { bubbles: true }));
    expect(window.localStorage.getItem(TEXT_SCALE_KEY)).toBe('large');
  });
});

describe('settings page boundaries', () => {
  it('makes no network requests while rendering and changing every control', () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('no network')));
    const openSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const sendSpy = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const WebSocketSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('WebSocket', WebSocketSpy);

    mount();
    setRange(inputByTestId('settings-volume'), '55');
    const reduce = inputByTestId('settings-motion-reduce');
    reduce.checked = true;
    reduce.dispatchEvent(new Event('change', { bubbles: true }));
    const sound = inputByTestId('settings-sound');
    sound.checked = false;
    sound.dispatchEvent(new Event('change', { bubbles: true }));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(openSpy).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
    expect(WebSocketSpy).not.toHaveBeenCalled();
  });

  it('uses the shared contract and services instead of storage or duplicate defaults', () => {
    // Contract keys / parsers / defaults live in #2027; this page only calls
    // the services and never names the storage namespace or raw keys.
    expect(PAGE_SOURCE).toContain("from '../core/settings'");
    expect(PAGE_SOURCE).toContain("from '../core/audio'");
    expect(PAGE_SOURCE).toContain("from '../share/settings'");
    expect(PAGE_SOURCE).toContain("from '../share/local-data-reset'");
    expect(PAGE_SOURCE).toContain('resetLocalData');
    expect(PAGE_SOURCE).not.toMatch(/playground:v1/);
    expect(PAGE_SOURCE).not.toMatch(/settings\.(?:sound|volume|motion)/);
    expect(PAGE_SOURCE).not.toMatch(/SETTINGS_DEFAULTS/);
    expect(PAGE_SOURCE).not.toMatch(/\bsessionStorage\b/);
    expect(PAGE_SOURCE).not.toMatch(/\bindexedDB\b/);
    expect(PAGE_SOURCE).not.toMatch(/\bDate\b/);
    expect(PAGE_SOURCE).not.toMatch(/\bperformance\.now\b/);
    // Raw browser storage is only handed to the shared reset contract; the
    // page must never enumerate or delete keys itself.
    expect(PAGE_SOURCE).toMatch(/window\.localStorage/);
    expect(PAGE_SOURCE).not.toMatch(
      /localStorage\s*\.\s*(?:key|removeItem|clear|length)/,
    );
    expect(PAGE_SOURCE).not.toMatch(/\.key\s*\(/);
    expect(PAGE_SOURCE).not.toMatch(/removeItem\s*\(/);
    expect(PAGE_SOURCE).not.toMatch(/\.clear\s*\(/);
    for (const forbidden of [
      /\bfetch\s*\(/,
      /\bXMLHttpRequest\b/,
      /\bWebSocket\b/,
    ]) {
      expect(PAGE_SOURCE, `settings-page.ts must not reference ${forbidden}`).not.toMatch(
        forbidden,
      );
    }
    expect(PAGE_SOURCE).toMatch(/^import '\.\/settings-page\.css';$/m);
  });

  it('reuses the shared document, card, button and live-region helpers', () => {
    for (const helper of [
      'requireDocument',
      'cardMarkup',
      'buttonMarkup',
      'feedbackRegionsMarkup',
      'homeButtonMarkup',
      'pageElement',
      'announceStatus',
    ]) {
      expect(
        PAGE_SOURCE,
        `settings-page should import shared ${helper}`,
      ).toMatch(
        new RegExp(
          `import\\s*\\{[^}]*\\b${helper}\\b[^}]*\\}\\s*from\\s*'\\./page-shared'`,
        ),
      );
      expect(
        PAGE_SOURCE,
        `settings-page should call shared ${helper}`,
      ).toMatch(new RegExp(`\\b${helper}\\s*\\(`));
      expect(
        PAGE_SOURCE,
        `settings-page should not keep a local ${helper}`,
      ).not.toMatch(
        new RegExp(`\\b(?:function|const|let|var)\\s+${helper}\\b`),
      );
    }
    // Cards, action buttons and status/alert regions must all come from the
    // shared helpers rather than hand-written local markup.
    expect(PAGE_SOURCE).not.toMatch(/\btypeof\s+document\b/);
    expect(PAGE_SOURCE).not.toMatch(/<button\b/);
    expect(PAGE_SOURCE).not.toMatch(/<a\s+class="button\b/);
    expect(PAGE_SOURCE).not.toMatch(/<section\s+class="settings-card"/);
    expect(PAGE_SOURCE).not.toMatch(
      /<p\s+data-testid="settings-reset-(?:status|alert)"/,
    );
  });

  it('fails with the page-specific error when no browser document exists', () => {
    vi.stubGlobal('document', undefined);
    expect(() =>
      renderSettingsPage({} as SettingsPageOptions),
    ).toThrow('设置页需要在浏览器文档中渲染');
  });

  it('guards the shell top-bar settings entry 44px target and narrow visibility', () => {
    const shellRule = /\.nav-link--settings\s*\{([^}]*)\}/s.exec(APP_CSS);
    expect(shellRule).not.toBeNull();
    expect(shellRule?.[1]).toMatch(/display:\s*inline-flex;/);
    expect(shellRule?.[1]).toMatch(/min-width:\s*44px;/);
    expect(shellRule?.[1]).toMatch(/min-height:\s*44px;/);
    expect(shellRule?.[1]).toMatch(/white-space:\s*nowrap;/);

    const narrowStart = APP_CSS.indexOf('@media (max-width: 560px)');
    expect(narrowStart).toBeGreaterThanOrEqual(0);
    const narrow = APP_CSS.slice(narrowStart);
    const hiddenTextNav = /\.nav-link\s*\{\s*display:\s*none;\s*\}/.exec(narrow);
    const visibleSettings = /\.nav-link--settings\s*\{([^}]*)\}/s.exec(narrow);
    expect(hiddenTextNav).not.toBeNull();
    expect(visibleSettings).not.toBeNull();
    expect(visibleSettings?.[1]).toMatch(/display:\s*inline-flex;/);
    expect(visibleSettings?.index ?? -1).toBeGreaterThan(hiddenTextNav?.index ?? -1);
    const narrowHeader = /\.site-header\s*\{([^}]*)\}/s.exec(narrow);
    expect(narrowHeader).not.toBeNull();
    expect(narrowHeader?.[1]).toMatch(/padding:\s*11px 0;/);
    expect(narrowHeader?.[1]).toMatch(/gap:\s*6px;/);
  });

  it('maps the three root text-scale tiers to 16 / 20 / 24 px without changing normal body text', () => {
    for (const tier of TEXT_SCALE_SETTING_VALUES) {
      expect(APP_CSS).toMatch(
        new RegExp(
          `html\\[data-text-scale="${tier}"\\]\\s*\\{[^}]*font-size:\\s*${TEXT_SCALE_ROOT_FONT_PX[tier]}px;`,
          's',
        ),
      );
    }
    expect(APP_CSS).toMatch(/body\s*\{[^}]*font-size:\s*1rem;/s);
    expect(APP_CSS).not.toMatch(/body\s*\{[^}]*font-size:\s*16px;/s);
  });

  it('declares the 44px touch targets, narrow layout and root-motion-aware CSS contract', () => {
    expect(PAGE_CSS).toContain('.view--settings');
    expect(PAGE_CSS).toContain('.settings-page');
    expect(PAGE_CSS).toMatch(/\.settings-page__home\s*\{[^}]*min-height:\s*44px/s);
    expect(PAGE_CSS).toMatch(/\.settings-switch\s*\{[^}]*min-height:\s*44px/s);
    expect(PAGE_CSS).toMatch(/\.settings-choice\s*\{[^}]*min-height:\s*44px/s);
    expect(PAGE_CSS).toMatch(/\.settings-choice__input\s*\{[^}]*inset:\s*-1px/s);
    expect(PAGE_CSS).toMatch(/\.settings-text-scale\s*\{[^}]*display:\s*grid/s);
    expect(PAGE_CSS).toMatch(
      /\.settings-text-scale\s+\.settings-choice\s*\{[^}]*min-height:\s*44px/s,
    );
    expect(PAGE_CSS).toMatch(/\.settings-volume__input\s*\{[^}]*min-height:\s*44px/s);
    expect(PAGE_CSS).toMatch(
      /\.settings-card\s*>\s*\[data-testid="settings-reset"\]\s*\{[^}]*min-width:\s*44px/s,
    );
    expect(PAGE_CSS).toMatch(
      /\.settings-card\s*>\s*\[data-testid="settings-reset"\]\s*\{[^}]*min-height:\s*44px/s,
    );
    expect(PAGE_CSS).toMatch(
      /\[data-testid="settings-reset-confirm"\]\s+\.button\s*\{[^}]*min-width:\s*44px/s,
    );
    expect(PAGE_CSS).toMatch(
      /\[data-testid="settings-reset-confirm"\]\s+\.button\s*\{[^}]*min-height:\s*44px/s,
    );
    expect(PAGE_CSS).toMatch(
      /\[data-testid="settings-reset-confirm"\]\[hidden\]\s*\{[^}]*display:\s*none/s,
    );
    expect(PAGE_CSS).toMatch(
      /\[data-testid="settings-reset-confirm"\]\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/s,
    );
    expect(PAGE_CSS).toMatch(/@media \(max-width: 560px\)/);
    // The app shell's global reduced-motion rules (including its
    // html[data-motion="reduce"] mirror) cover this page, so it must not add a
    // second unmirrored prefers-reduced-motion block.
    expect(PAGE_CSS).not.toMatch(/prefers-reduced-motion/);
  });
});
