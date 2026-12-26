import type { AudioService } from '../core/audio';
import type { SettingsService } from '../core/settings';
import type { Settings } from '../share/settings';
import './settings-page.css';

/** Page heading and document-title fragment for the settings route. */
export const SETTINGS_PAGE_TITLE = '设置';

/** Dependencies the shell hands to the lazily loaded settings page. */
export interface SettingsPageOptions {
  /** Shared settings contract service (read / write / subscribe). */
  readonly settings: SettingsService;
  /** Shared sound bus whose enabled state and volume follow the controls. */
  readonly audio: AudioService;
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
  const element = document.createElement('section');
  element.className = 'settings-page';
  element.dataset.testid = 'settings-page';
  element.setAttribute('aria-labelledby', 'settings-title');
  element.innerHTML = `
    <header class="settings-page__header">
      <p class="panel-kicker">SETTINGS · 设置</p>
      <h1 id="settings-title">${SETTINGS_PAGE_TITLE}</h1>
      <p class="settings-page__lede">音量、动画与音效的改动立即生效，并保存在本机。</p>
    </header>
    <div class="settings-page__groups">
      <section class="settings-card" aria-labelledby="settings-sound-title">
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
        </label>
      </section>
      <section class="settings-card" aria-labelledby="settings-volume-title">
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
        </div>
      </section>
      <section class="settings-card" aria-labelledby="settings-motion-title">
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
        </fieldset>
      </section>
    </div>
    <footer class="settings-page__footer">
      <a class="button button--ghost settings-page__home" href="#/"
        data-testid="settings-home">返回大厅</a>
    </footer>
  `;

  const soundInput = requiredInput(element, 'settings-sound');
  const volumeInput = requiredInput(element, 'settings-volume');
  const volumeValue = element.querySelector<HTMLOutputElement>(
    '[data-testid="settings-volume-value"]',
  );
  const motionSystem = requiredInput(element, 'settings-motion-system');
  const motionReduce = requiredInput(element, 'settings-motion-reduce');
  if (volumeValue === null) {
    throw new Error('settings page is missing the volume value output');
  }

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
      unsubscribe();
    },
  };
}

/** Look up one required control by `data-testid`. */
function requiredInput(
  root: ParentNode,
  testId: string,
): HTMLInputElement {
  const input = root.querySelector<HTMLInputElement>(
    `input[data-testid="${testId}"]`,
  );
  if (input === null) {
    throw new Error(`settings page is missing input [data-testid="${testId}"]`);
  }
  return input;
}
