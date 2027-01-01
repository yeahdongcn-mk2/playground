import type { AudioService } from '../core/audio';
import type { SettingsService } from '../core/settings';
import {
  resetLocalData,
  type LocalDataResetResult,
} from '../share/local-data-reset';
import type { Settings } from '../share/settings';
import { bindEscapeClose, focusIfConnected } from './page-modal';
import {
  announceStatus,
  buttonMarkup,
  cardMarkup,
  feedbackRegionsMarkup,
  homeButtonMarkup,
  pageElement,
  requireDocument,
} from './page-shared';
import './settings-page.css';

/** Page heading and document-title fragment for the settings route. */
export const SETTINGS_PAGE_TITLE = '设置';

/** Page header copy. */
const SETTINGS_HEADER = {
  kicker: 'SETTINGS · 设置',
  title: SETTINGS_PAGE_TITLE,
  introClassName: 'settings-page__lede',
  intro: '音量、动画与音效的改动立即生效，并保存在本机。',
};

/** Dependencies the shell hands to the lazily loaded settings page. */
export interface SettingsPageOptions {
  /** Shared settings contract service (read / write / subscribe). */
  readonly settings: SettingsService;
  /** Shared sound bus whose enabled state and volume follow the controls. */
  readonly audio: AudioService;
  /**
   * Optional clear-local-data seam (#2136). Called once after the in-page
   * confirmation; the returned shared result drives the status / alert
   * announcement. When omitted, the page calls the shared `resetLocalData`
   * contract (#2134) over browser storage.
   */
  readonly clearLocalData?: () => LocalDataResetResult;
}

/** Rendered settings page and the teardown handle for its subscription. */
export interface RenderedSettingsPage {
  readonly element: HTMLElement;
  readonly title: string;
  /** Re-read the effective settings into the controls. */
  readonly refresh: () => void;
  /** Cancel the settings subscription and ignore later control events. */
  readonly dispose: () => void;
}

type MotionSetting = Settings['motion'];
type TextScaleSetting = Settings['textScale'];

/**
 * Render the lazily loaded settings page.
 *
 * All reads and writes go through the shared `SettingsService` and
 * `AudioService`; the page never touches storage directly, never duplicates
 * the defaults or fallbacks, and never starts a network request. Changes made
 * elsewhere (for example the shell's sound toggle) reach the controls through
 * the `SettingsService` subscription, and the shell listens to the same
 * service to refresh its header button.
 */
export function renderSettingsPage(
  options: SettingsPageOptions,
): RenderedSettingsPage {
  const { settings, audio } = options;
  const doc = requireDocument(undefined, '设置页');
  const soundCard = cardMarkup({
    tag: 'section',
    className: 'settings-card',
    ariaLabelledBy: 'settings-sound-title',
    content: `
        <div class="settings-card__head">
          <div>
            <p class="panel-kicker">SOUND</p>
            <h2 id="settings-sound-title">音效</h2>
          </div>
          <p class="settings-card__hint">关闭后游戏静音，与顶栏喇叭开关保持同步。</p>
        </div>
        <label class="settings-switch" for="settings-sound-input">
          <input id="settings-sound-input" class="settings-switch__input" type="checkbox"
            role="switch" data-testid="settings-sound" aria-checked="true" />
          <span class="settings-switch__track" aria-hidden="true"></span>
          <span class="settings-switch__label">音效</span>
        </label>`,
  });
  const volumeCard = cardMarkup({
    tag: 'section',
    className: 'settings-card',
    ariaLabelledBy: 'settings-volume-title',
    content: `
        <div class="settings-card__head">
          <div>
            <p class="panel-kicker">VOLUME</p>
            <h2 id="settings-volume-title">音量</h2>
          </div>
          <p class="settings-card__hint">0 为静音，100 为最大音量。</p>
        </div>
        <label class="settings-volume__label" for="settings-volume-input">音量</label>
        <div class="settings-volume__row">
          <input id="settings-volume-input" class="settings-volume__input" type="range"
            min="0" max="100" step="1" data-testid="settings-volume" />
          <output class="settings-volume__value" for="settings-volume-input"
            data-testid="settings-volume-value">100</output>
          <span class="settings-volume__unit" aria-hidden="true">%</span>
        </div>`,
  });
  const motionCard = cardMarkup({
    tag: 'section',
    className: 'settings-card',
    ariaLabelledBy: 'settings-motion-title',
    content: `
        <div class="settings-card__head">
          <div>
            <p class="panel-kicker">MOTION</p>
            <h2 id="settings-motion-title">动画</h2>
          </div>
          <p class="settings-card__hint">选择「始终减弱」会立刻停用界面与游戏的动态效果。</p>
        </div>
        <fieldset class="settings-motion">
          <legend class="settings-volume__label">动画</legend>
          <label class="settings-choice" for="settings-motion-system-input">
            <input id="settings-motion-system-input" class="settings-choice__input" type="radio"
              name="settings-motion" value="system" data-testid="settings-motion-system" />
            <span class="settings-choice__dot" aria-hidden="true"></span>
            <span class="settings-choice__text">跟随系统</span>
          </label>
          <label class="settings-choice" for="settings-motion-reduce-input">
            <input id="settings-motion-reduce-input" class="settings-choice__input" type="radio"
              name="settings-motion" value="reduce" data-testid="settings-motion-reduce" />
            <span class="settings-choice__dot" aria-hidden="true"></span>
            <span class="settings-choice__text">始终减弱</span>
          </label>
        </fieldset>`,
  });
  const textScaleCard = cardMarkup({
    tag: 'section',
    className: 'settings-card',
    ariaLabelledBy: 'settings-text-scale-title',
    content: `
        <div class="settings-card__head">
          <div>
            <p class="panel-kicker">TEXT SIZE</p>
            <h2 id="settings-text-scale-title">正文大小</h2>
          </div>
          <p class="settings-card__hint">会立即改变整站文字大小，并作用于六款游戏界面。</p>
        </div>
        <fieldset class="settings-text-scale">
          <legend class="settings-volume__label">正文大小</legend>
          <label class="settings-choice" for="settings-text-normal-input">
            <input id="settings-text-normal-input" class="settings-choice__input" type="radio"
              name="settings-text-scale" value="normal" data-testid="settings-text-normal" />
            <span class="settings-choice__dot" aria-hidden="true"></span>
            <span class="settings-choice__text">标准</span>
          </label>
          <label class="settings-choice" for="settings-text-large-input">
            <input id="settings-text-large-input" class="settings-choice__input" type="radio"
              name="settings-text-scale" value="large" data-testid="settings-text-large" />
            <span class="settings-choice__dot" aria-hidden="true"></span>
            <span class="settings-choice__text">大</span>
          </label>
          <label class="settings-choice" for="settings-text-xlarge-input">
            <input id="settings-text-xlarge-input" class="settings-choice__input" type="radio"
              name="settings-text-scale" value="xlarge" data-testid="settings-text-xlarge" />
            <span class="settings-choice__dot" aria-hidden="true"></span>
            <span class="settings-choice__text">特大</span>
          </label>
        </fieldset>`,
  });
  const resetCard = cardMarkup({
    tag: 'section',
    className: 'settings-card',
    content: `
        <h2>本机数据</h2>
        ${buttonMarkup({
          content: '清空本机数据',
          variant: 'ghost',
          testId: 'settings-reset',
          expanded: false,
        })}
        <div data-testid="settings-reset-confirm" hidden>
          <p>会删除本机最高分、战绩册、每日打卡、成就、幽灵、未完成续玩与设置，不会碰其他应用的数据。</p>
          ${buttonMarkup({
            content: '确认清空',
            variant: 'primary',
            testId: 'settings-reset-confirm-yes',
          })}
          ${buttonMarkup({
            content: '取消',
            variant: 'ghost',
            testId: 'settings-reset-cancel',
          })}
        </div>
        ${feedbackRegionsMarkup({ testIdPrefix: 'settings-reset' })}`,
  });
  const element = pageElement(
    doc,
    'settings-page',
    'settings-title',
    SETTINGS_HEADER,
    `
    <div class="settings-page__groups">
      ${soundCard}
      ${volumeCard}
      ${motionCard}
      ${textScaleCard}
      ${resetCard}
    </div>
    <footer class="settings-page__footer">
      ${homeButtonMarkup({
        testId: 'settings-home',
        className: 'settings-page__home',
      })}
    </footer>
  `,
    'settings-page',
  );

  const byId = <T extends HTMLElement = HTMLElement>(testId: string): T => {
    const control = element.querySelector<T>(`[data-testid="${testId}"]`);
    if (control === null) {
      throw new Error(`settings page is missing [data-testid="${testId}"]`);
    }
    return control;
  };
  const soundInput = byId<HTMLInputElement>('settings-sound');
  const volumeInput = byId<HTMLInputElement>('settings-volume');
  const volumeValue = byId<HTMLOutputElement>('settings-volume-value');
  const motionSystem = byId<HTMLInputElement>('settings-motion-system');
  const motionReduce = byId<HTMLInputElement>('settings-motion-reduce');
  const textNormal = byId<HTMLInputElement>('settings-text-normal');
  const textLarge = byId<HTMLInputElement>('settings-text-large');
  const textXlarge = byId<HTMLInputElement>('settings-text-xlarge');
  const resetButton = byId<HTMLButtonElement>('settings-reset');
  const resetConfirm = byId('settings-reset-confirm');
  const resetYes = byId<HTMLButtonElement>('settings-reset-confirm-yes');
  const resetCancel = byId<HTMLButtonElement>('settings-reset-cancel');
  const resetStatus = byId('settings-reset-status');
  const resetAlert = byId('settings-reset-alert');

  let disposed = false;

  const syncControls = (snapshot: Settings = settings.read()): void => {
    if (disposed) {
      return;
    }
    soundInput.checked = snapshot.sound === 'on';
    soundInput.setAttribute('aria-checked', String(soundInput.checked));
    volumeInput.value = String(snapshot.volume);
    volumeValue.textContent = String(snapshot.volume);
    const motion: MotionSetting = snapshot.motion;
    motionSystem.checked = motion === 'system';
    motionReduce.checked = motion === 'reduce';
    motionSystem.setAttribute('aria-checked', String(motionSystem.checked));
    motionReduce.setAttribute('aria-checked', String(motionReduce.checked));
    const textScale: TextScaleSetting = snapshot.textScale;
    textNormal.checked = textScale === 'normal';
    textLarge.checked = textScale === 'large';
    textXlarge.checked = textScale === 'xlarge';
    textNormal.setAttribute('aria-checked', String(textNormal.checked));
    textLarge.setAttribute('aria-checked', String(textLarge.checked));
    textXlarge.setAttribute('aria-checked', String(textXlarge.checked));
  };

  const applyVolume = (): void => {
    if (disposed) {
      return;
    }
    const effective = settings.setVolume(volumeInput.value);
    const audioVolume = audio.setVolume(effective);
    volumeInput.value = String(audioVolume);
    volumeValue.textContent = String(audioVolume);
    syncControls();
  };

  const applySound = (): void => {
    if (disposed) {
      return;
    }
    const effective = settings.setSound(soundInput.checked ? 'on' : 'off');
    const enabled = effective === 'on';
    if (audio.enabled !== enabled) {
      audio.setEnabled(enabled);
    }
    syncControls();
  };

  const applyMotion = (value: MotionSetting): void => {
    if (disposed) {
      return;
    }
    settings.setMotion(value);
    syncControls();
  };

  const applyTextScale = (value: TextScaleSetting): void => {
    if (disposed) {
      return;
    }
    settings.setTextScale(value);
    syncControls();
  };

  soundInput.addEventListener('change', applySound);
  volumeInput.addEventListener('input', applyVolume);
  volumeInput.addEventListener('change', applyVolume);
  motionSystem.addEventListener('change', () => {
    if (motionSystem.checked) {
      applyMotion('system');
    }
  });
  motionReduce.addEventListener('change', () => {
    if (motionReduce.checked) {
      applyMotion('reduce');
    }
  });
  textNormal.addEventListener('change', () => {
    if (textNormal.checked) {
      applyTextScale('normal');
    }
  });
  textLarge.addEventListener('change', () => {
    if (textLarge.checked) {
      applyTextScale('large');
    }
  });
  textXlarge.addEventListener('change', () => {
    if (textXlarge.checked) {
      applyTextScale('xlarge');
    }
  });

  const setResetOpen = (open: boolean): void => {
    resetConfirm.hidden = !open;
    resetButton.ariaExpanded = String(open);
  };

  const closeReset = (): void => {
    if (disposed) {
      return;
    }
    setResetOpen(false);
    focusIfConnected(resetButton, false);
  };

  const openReset = (): void => {
    if (disposed) {
      return;
    }
    setResetOpen(true);
    resetYes.disabled = false;
    announceStatus(resetStatus, '');
    announceStatus(resetAlert, '');
  };

  const confirmReset = (): void => {
    if (disposed || resetConfirm.hidden || resetYes.disabled) {
      return;
    }
    resetYes.disabled = true;
    let result: LocalDataResetResult | null = null;
    try {
      const clear = options.clearLocalData;
      result = clear ? clear() : resetLocalData(window.localStorage);
    } catch {}
    if (result?.ok) {
      announceStatus(resetStatus, `已清空 ${result.removed} 条`);
      closeReset();
    } else {
      resetYes.disabled = false;
      focusIfConnected(resetYes, false);
      announceStatus(resetAlert, '清空失败，请重试');
    }
  };

  resetButton.addEventListener('click', openReset);
  resetCancel.addEventListener('click', closeReset);
  resetYes.addEventListener('click', confirmReset);
  const unbindEscape = bindEscapeClose({
    document: doc,
    isOpen: () => !disposed && !resetConfirm.hidden,
    onClose: closeReset,
  });

  const unsubscribe = settings.subscribe(syncControls);
  syncControls();

  return {
    element,
    title: SETTINGS_PAGE_TITLE,
    refresh: () => syncControls(),
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      unbindEscape();
      unsubscribe();
    },
  };
}
