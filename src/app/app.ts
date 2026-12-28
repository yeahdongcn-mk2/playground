import { AudioService } from '../core/audio';
import { escapeHtml, query } from '../core/dom';
import type { GameHandle, GameServices, GameStart } from '../core/game';
import { GamepadService } from '../core/gamepad';
import { SettingsService } from '../core/settings';
import { createBrowserStorage } from '../core/storage';
import {
  parseChallengeRoute,
  type ChallengeRouteInvalidReason,
} from '../games/challenge-start';
import {
  parseDailyRoute,
  type DailyRouteInvalidReason,
} from '../games/daily-start';
import {
  GHOST_ROUTE_DEFAULT_START,
  parseGhostRoute,
  type GhostRouteInvalidReason,
} from '../games/ghost-start';
import { findGame, games } from '../games/registry';
import {
  ACHIEVEMENT_TOTAL,
  readAchievementProgress,
  unlockedAchievementCount,
} from '../share/achievements';
import { formatDailyDateKey } from '../share/daily';
import { DailyRecords } from '../share/daily-record';
import { createGhostLedger } from '../share/ghost-ledger';
import { resetLocalData } from '../share/local-data-reset';
import { ReportHistory } from '../share/report-history';
import { resolveReduceMotion } from '../share/settings';
import { renderHub } from './hub';
import {
  loadOnlineRoomClient,
  OnlineRoomLoadError,
  openOnlineRoute,
  type OnlineRoomModuleLoader,
  type OnlineRouteHandle,
} from './online-route';
import { PlayHistory } from './play-history';
import type { PwaUpdateController } from './pwa-update';
import {
  createPwaUpdatePrompt,
  shouldShowPwaUpdatePrompt,
  type PwaUpdatePrompt,
  type PwaUpdatePromptEnvironment,
} from './pwa-update-prompt';
import { gameHref, parseRoute, settingsHref } from './router';

const REPO_URL = 'https://github.com/yeahdongcn-mk2/playground';
const FRAMEWORK_DOC_URL = `${REPO_URL}/blob/main/docs/framework.md`;
const MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Optional shell seams; production uses the real lazy online client. */
export interface AppOptions {
  /** Override the lazy online room loader, for deterministic shell tests. */
  readonly loadOnlineRoom?: OnlineRoomModuleLoader;
}

const SOUND_ICON = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4 9.5h3.2L12 5.5v13L7.2 14.5H4z" fill="currentColor" stroke="none" />
    <path class="sound-waves" d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" />
    <path class="sound-cross" d="M15.5 9.5l5 5M20.5 9.5l-5 5" />
  </svg>
`;

const GITHUB_ICON = `
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.54 2.87 8.39 6.84 9.75.5.1.68-.22.68-.49
      0-.24-.01-.87-.01-1.7-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.62.07-.62
      1 .07 1.53 1.06 1.53 1.06.89 1.57 2.34 1.12 2.91.86.09-.66.35-1.12.63-1.38-2.22-.26-4.55-1.14-4.55-5.07
      0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05a9.36 9.36 0 0 1 5 0
      c1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75
      0 3.94-2.34 4.8-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.6.69.49
      A10.27 10.27 0 0 0 22 12.26C22 6.58 17.52 2 12 2z" />
  </svg>
`;

const SHELL_HTML = `
  <a class="skip-link" href="#/">跳到主要内容</a>
  <header class="site-header">
    <a class="brand" href="#/" aria-label="Playground Arcade 首页">
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32">
          <rect x="2.5" y="2.5" width="27" height="27" rx="8" fill="#0b1526"
            stroke="rgba(34, 211, 238, 0.45)" />
          <path d="M9 21h6v-5h5v5h4" fill="none" stroke="#67e8f9" stroke-width="3"
            stroke-linecap="round" stroke-linejoin="round" />
          <circle cx="10" cy="10" r="2" fill="#f0abfc" />
        </svg>
      </span>
      <span class="brand-text"><strong>PLAYGROUND</strong><span>ARCADE</span></span>
    </a>
    <nav class="site-nav" aria-label="站点导航">
      <a class="nav-link" href="#/">大厅</a>
      <a class="nav-link nav-link--docs" href="${FRAMEWORK_DOC_URL}" target="_blank" rel="noreferrer">
        框架说明
      </a>
      <button class="icon-button" type="button" data-action="sound" data-testid="sound-toggle"
        aria-pressed="true" aria-label="关闭音效" title="关闭音效">
        ${SOUND_ICON}
      </button>
      <a class="icon-button" href="${REPO_URL}" target="_blank" rel="noreferrer"
        aria-label="GitHub 仓库" title="GitHub 仓库">
        ${GITHUB_ICON}
      </a>
      <a class="nav-link nav-link--settings" href="${settingsHref()}" data-testid="enter-settings">设置</a>
    </nav>
  </header>
  <main id="view" class="view" tabindex="-1"></main>
  <footer class="site-footer">
    <div class="footer-brand">
      <strong>Playground Arcade</strong>
      <span>共享游戏框架 · 六款游戏已上线</span>
    </div>
    <div class="footer-links">
      <a href="${REPO_URL}" target="_blank" rel="noreferrer">GitHub</a>
      <a href="${FRAMEWORK_DOC_URL}" target="_blank" rel="noreferrer">框架说明</a>
      <span>Vite 8 · TypeScript 7 · Canvas 2D</span>
    </div>
  </footer>
`;

/** Options for {@link App}; tests inject the page reload seam. */
export interface AppOptions {
  /**
   * Reload the whole document after a lazy chunk fails (report, records,
   * ghost wall, daily page, achievements page, about page, settings page or
   * online room).
   *
   * A failed dynamic `import()` stays cached in the module map, so re-running
   * the route cannot recover from a transient chunk failure. The default
   * reloads the page, which starts a fresh module graph; tests inject a spy
   * because jsdom's `location.reload` is not spyable.
   */
  readonly reload?: () => void;

  /**
   * Clock seam for date-derived routes. The daily page renders the local
   * `YYYY-MM-DD` "today" taken from this instant, so a test can pin the
   * rotation day without touching the global clock.
   */
  readonly now?: () => Date;
}

export class App {
  private readonly root: HTMLElement;
  private readonly storage = createBrowserStorage();
  private readonly audio: AudioService;
  private readonly gamepad: GamepadService;
  private readonly playHistory: PlayHistory;
  /** Shared settings store; writers call `setMotion` so the root attribute updates. */
  readonly settings: SettingsService;
  private readonly motionDisposers: Array<() => void> = [];
  private readonly reload: () => void;
  private readonly now: () => Date;
  private readonly view: HTMLElement;
  private readonly soundButton: HTMLButtonElement;
  private readonly loadOnlineRoom: OnlineRoomModuleLoader;
  private currentHandle: GameHandle | null = null;
  private currentController: AbortController | null = null;
  private currentOnlineRoute: OnlineRouteHandle | null = null;
  private currentOnlineController: AbortController | null = null;
  private currentRecordsController: AbortController | null = null;
  private currentGhostsController: AbortController | null = null;
  private currentSettingsPage: { dispose: () => void } | null = null;
  private updatePrompt: PwaUpdatePrompt | null = null;
  private renderToken = 0;

  constructor(root: HTMLElement, options: AppOptions = {}) {
    this.root = root;
    this.reload = options.reload ?? (() => window.location.reload());
    this.now = options.now ?? (() => new Date());
    this.audio = new AudioService(this.storage);
    this.gamepad = new GamepadService();
    this.playHistory = new PlayHistory(this.storage);
    this.settings = new SettingsService(this.storage);
    this.loadOnlineRoom = options.loadOnlineRoom ?? loadOnlineRoomClient;
    this.root.innerHTML = SHELL_HTML;

    this.view = query<HTMLElement>(this.root, '#view');
    this.soundButton = query<HTMLButtonElement>(this.root, '[data-action="sound"]');
    this.bindChrome();
    this.renderSoundState();
    this.bindSettings();
  }

  start(): void {
    window.addEventListener('hashchange', this.handleHashChange);
    window.addEventListener('beforeunload', this.handleBeforeUnload);
    void this.renderRoute();
  }

  /**
   * Mount the shell-wide "new version ready" prompt between the header and the
   * route view once the service-worker registration resolves to a controller.
   *
   * The prompt only appears in a production secure context; in development or
   * an insecure context this is a no-op. It is a normal flow element, so it
   * cannot cover the header settings entry or game controls. Returns whether
   * the prompt is mounted.
   */
  attachPwaUpdatePrompt(
    controller: PwaUpdateController,
    environment: PwaUpdatePromptEnvironment,
  ): boolean {
    if (!shouldShowPwaUpdatePrompt(environment)) {
      return false;
    }
    if (this.updatePrompt !== null) {
      return true;
    }
    const prompt = createPwaUpdatePrompt(controller, { environment });
    const header = query<HTMLElement>(this.root, '.site-header');
    header.after(prompt.element);
    this.updatePrompt = prompt;
    return true;
  }

  /** Detach the shell listeners and destroy the active route. */
  stop(): void {
    // Invalidate a lazy route that is still in flight: without this bump its
    // continuation would pass the token check and paint a stopped shell.
    this.renderToken += 1;
    window.removeEventListener('hashchange', this.handleHashChange);
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    for (const dispose of this.motionDisposers.splice(0)) {
      dispose();
    }
    this.updatePrompt?.destroy();
    this.updatePrompt = null;
    this.destroyCurrentRoute();
    this.gamepad.destroy();
  }

  private readonly handleHashChange = (): void => {
    void this.renderRoute();
  };

  private readonly handleBeforeUnload = (): void => {
    this.destroyCurrentRoute();
  };

  private bindChrome(): void {
    this.soundButton.addEventListener('click', () => {
      // Route the header toggle through the shared settings contract so the
      // settings page receives the same change event as every other writer.
      const requested = this.audio.enabled ? 'off' : 'on';
      const effective = this.settings.setSound(requested);
      this.syncSoundState(effective);
      if (requested === 'on' && effective === 'on') {
        this.audio.play('blip');
      }
    });

    const skipLink = query<HTMLAnchorElement>(this.root, '.skip-link');
    skipLink.addEventListener('click', (event) => {
      event.preventDefault();
      this.view.focus({ preventScroll: false });
    });
  }

  /**
   * Mirror the effective motion value on the document root and keep it fresh
   * when the stored preference or the system media query changes. `<html>`
   * carries `data-motion="reduce"` while reduced motion is effective and
   * `data-motion="system"` otherwise; every game mount reads the same value.
   *
   * The same subscription keeps the header sound toggle and the shared audio
   * service in sync with every settings writer, including the settings page.
   */
  private bindSettings(): void {
    this.applyMotionAttribute();
    this.motionDisposers.push(
      this.settings.subscribe((settings) => {
        this.applyMotionAttribute();
        this.syncSoundState(settings.sound);
      }),
    );
    try {
      const media = window.matchMedia(MOTION_QUERY);
      if (typeof media.addEventListener === 'function') {
        const onChange = (): void => {
          this.applyMotionAttribute();
        };
        media.addEventListener('change', onChange);
        this.motionDisposers.push(() => {
          media.removeEventListener('change', onChange);
        });
      }
      // Target browsers (es2022 / modern WebKit) expose addEventListener; a
      // legacy addListener-only MediaQueryList is not subscribed, so system
      // preference changes do not update the attribute there (setting changes
      // still do).
    } catch {
      // When matchMedia is unavailable or throws, system preference changes
      // cannot be subscribed to; keep the current effective value (setting
      // changes still update it).
    }
  }

  private applyMotionAttribute(): void {
    document.documentElement.dataset.motion = this.effectiveReduceMotion()
      ? 'reduce'
      : 'system';
  }

  private effectiveReduceMotion(): boolean {
    return resolveReduceMotion({
      motion: this.settings.motion,
      systemPrefersReducedMotion: prefersReducedMotion(),
    });
  }

  private renderSoundState(): void {
    this.soundButton.setAttribute('aria-pressed', String(this.audio.enabled));
    const label = this.audio.enabled ? '关闭音效' : '开启音效';
    this.soundButton.setAttribute('aria-label', label);
    this.soundButton.title = label;
  }

  /** Apply one effective sound setting to the audio bus and header button. */
  private syncSoundState(sound: 'on' | 'off'): void {
    const enabled = sound === 'on';
    if (this.audio.enabled !== enabled) {
      // Persistence for user-initiated changes happens in SettingsService and
      // read-only refreshes (such as after a save import) must not write a
      // canonical `settings.sound` back; keep this path memory-only.
      this.audio.syncEnabled(enabled);
    }
    this.renderSoundState();
  }

  /**
   * Re-read effective settings after a successful save import while keeping
   * the imported namespace exact.
   *
   * `SettingsService.refresh` is read-only, and the shell's subscriber brings
   * the audio gate in line through the non-persistent
   * `AudioService.syncEnabled` entry. The imported `settings.sound` may be
   * omitted or invalid, and storage reads may fail during the refresh; neither
   * path writes a canonical value back. Effective audio state, header toggle
   * and root `data-motion` keep the refreshed values.
   */
  private syncImportedSettings(): void {
    this.settings.refresh();
  }

  private async renderRoute(): Promise<void> {
    const token = (this.renderToken += 1);
    this.destroyCurrentRoute();
    this.view.removeAttribute('aria-busy');
    window.scrollTo(0, 0);

    const hash = window.location.hash;

    // Hand every report deep link, including malformed ones, to the lazily
    // loaded read-only page. The prefix check is local to the shell so this
    // page task does not change the shared router's public surface; the card
    // renderer and page code stay out of the shell, and the page owns the
    // Chinese error state.
    if (isReportHash(hash)) {
      // Clear the previous route before awaiting the lazy chunk: on a cold
      // deep link the shell must show a loading status, and when switching
      // from a game the old game DOM must not stay visible under a report URL.
      this.root.dataset.route = 'report';
      this.view.className = 'view view--report';
      this.view.setAttribute('aria-busy', 'true');
      this.view.innerHTML = renderReportLoading();

      let reportModule: typeof import('./report-page') | null = null;
      try {
        reportModule = await import('./report-page');
      } catch (error) {
        // A failed chunk import stays cached in the module map, so retrying
        // this route in place cannot recover: reload the document instead.
        if (token === this.renderToken) {
          console.error('Failed to load the report page', error);
          this.root.dataset.route = 'report';
          this.renderRouteError(
            '战报页面加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
            () => this.reload(),
          );
        }
        return;
      }

      if (reportModule === null || token !== this.renderToken) {
        return;
      }

      try {
        const page = reportModule.renderReportPage(hash);
        this.view.className = 'view view--report';
        this.view.replaceChildren(page.element);
        this.view.removeAttribute('aria-busy');
        document.title = `${page.title} · Playground Arcade`;
      } catch (error) {
        // A render-time failure is not a chunk/network failure: keep the
        // in-place retry so a deterministic bug does not reload-loop.
        if (token === this.renderToken) {
          console.error('Failed to render the report page', error);
          this.root.dataset.route = 'report';
          this.renderRouteError(
            '战报页面加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
          );
        }
      }
      return;
    }

    const route = parseRoute(hash);
    this.root.dataset.route = route.kind;

    if (route.kind === 'home') {
      // The hub projects local state: stored progress, the newest local ghost,
      // today's check-in and the record count. Read everything once per render
      // here (the renderer never touches storage) and hand the already-read
      // values to `renderHub`. The render path adds no write of its own; the
      // readers keep their documented corrupt-payload self-heal removals
      // (`readAchievementProgress`, `DailyRecords.find`, `ReportHistory.list`
      // and the ghost ledger's `latest()`). One `now` call is shared by the
      // status, the daily rotation and "last played", so a clock that crosses
      // midnight between reads cannot mix two days.
      const now = this.now();
      const progress = readAchievementProgress(this.storage);
      const lastGhost = createGhostLedger(this.storage).latest();
      const todayKey = formatDailyDateKey(now);
      const dailyPlayed =
        typeof todayKey === 'string' &&
        new DailyRecords(this.storage).find(todayKey) !== null;
      const recordCount = new ReportHistory(this.storage).list().length;
      this.view.className = 'view';
      this.view.innerHTML = renderHub(
        games,
        this.playHistory,
        now.getTime(),
        progress,
        lastGhost,
        {
          dailyPlayed,
          recordCount,
          achievementUnlocked: unlockedAchievementCount(progress),
          achievementTotal: ACHIEVEMENT_TOTAL,
        },
      );
      document.title = 'Playground Arcade · 六款游戏，打开就玩';
      return;
    }

    if (route.kind === 'unknown') {
      this.renderRouteError('没有找到这个页面', `路由 #${route.path} 不存在。`, false);
      return;
    }

    if (route.kind === 'daily') {
      // Mirror the report / records dispatch: paint the lazy page's loading
      // state before awaiting the chunk, reload the document when the chunk
      // itself fails (a failed dynamic import stays cached), and keep an
      // in-place retry for a render failure so a deterministic bug cannot
      // reload-loop. Every continuation re-checks the render token so a late
      // import cannot overwrite a newer route.
      this.view.className = 'view view--daily';
      this.view.setAttribute('aria-busy', 'true');
      this.view.innerHTML = renderDailyLoading();

      let dailyModule: typeof import('./daily-page') | null = null;
      try {
        dailyModule = await import('./daily-page');
      } catch (error) {
        if (token === this.renderToken) {
          console.error('Failed to load the daily page', error);
          this.root.dataset.route = 'daily';
          this.renderRouteError(
            '每日一局加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
            () => this.reload(),
          );
        }
        return;
      }

      if (dailyModule === null || token !== this.renderToken) {
        return;
      }

      try {
        const dateKey = formatDailyDateKey(this.now());
        const page = dailyModule.renderDailyPage({
          // An unusable clock still renders the page's own Chinese invalid-date
          // state instead of throwing from the shell.
          today: typeof dateKey === 'string' ? dateKey : '',
          storage: this.storage,
        });
        this.view.className = 'view view--daily';
        this.view.replaceChildren(page.element);
        this.view.removeAttribute('aria-busy');
        document.title = `${page.title} · Playground Arcade`;
      } catch (error) {
        // A render-time failure is not a cached chunk failure: retry in place.
        if (token === this.renderToken) {
          console.error('Failed to render the daily page', error);
          this.root.dataset.route = 'daily';
          this.renderRouteError(
            '每日一局加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
          );
        }
      }
      return;
    }

    if (route.kind === 'achievements') {
      // Mirror the daily / records dispatch: paint the lazy page's loading
      // state before awaiting the chunk, reload the document when the chunk
      // itself fails (a failed dynamic import stays cached), and keep an
      // in-place retry for a render failure so a deterministic bug cannot
      // reload-loop. Every continuation re-checks the render token so a late
      // import cannot overwrite a newer route or a stopped shell.
      this.view.className = 'view view--achievements';
      this.view.setAttribute('aria-busy', 'true');
      this.view.innerHTML = renderAchievementsLoading();

      let achievementsModule: typeof import('./achievements-page') | null = null;
      try {
        achievementsModule = await import('./achievements-page');
      } catch (error) {
        if (token === this.renderToken) {
          console.error('Failed to load the achievements page', error);
          this.root.dataset.route = 'achievements';
          this.renderRouteError(
            '成就墙加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
            () => this.reload(),
          );
        }
        return;
      }

      if (achievementsModule === null || token !== this.renderToken) {
        return;
      }

      try {
        // The wall is a read-only projection: read the stored progress once,
        // then hand the value to the page. The page itself never touches
        // storage, the clock or the network, and the shell never presets or
        // writes progress; `readAchievementProgress` only self-heals a corrupt
        // payload by removing that one key.
        const progress = readAchievementProgress(this.storage);
        const page = achievementsModule.renderAchievementsPage({ progress });
        this.view.className = 'view view--achievements';
        this.view.replaceChildren(page.element);
        this.view.removeAttribute('aria-busy');
        document.title = `${page.title} · Playground Arcade`;
      } catch (error) {
        // A render-time failure is not a cached chunk failure: retry in place.
        if (token === this.renderToken) {
          console.error('Failed to render the achievements page', error);
          this.root.dataset.route = 'achievements';
          this.renderRouteError(
            '成就墙加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
          );
        }
      }
      return;
    }

    if (route.kind === 'about') {
      // Mirror the achievements dispatch: paint the lazy page's loading state
      // before awaiting the chunk, reload the document when the chunk itself
      // fails (a failed dynamic import stays cached), and keep an in-place
      // retry for a render failure so a deterministic bug cannot reload-loop.
      // Every continuation re-checks the render token so a late import cannot
      // overwrite a newer route or a stopped shell.
      this.view.className = 'view view--about';
      this.view.setAttribute('aria-busy', 'true');
      this.view.innerHTML = renderAboutLoading();

      let aboutModule: typeof import('./about-page') | null = null;
      try {
        aboutModule = await import('./about-page');
      } catch (error) {
        if (token === this.renderToken) {
          console.error('Failed to load the about page', error);
          this.root.dataset.route = 'about';
          this.renderRouteError(
            '关于页加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
            () => this.reload(),
          );
        }
        return;
      }

      if (aboutModule === null || token !== this.renderToken) {
        return;
      }

      try {
        const page = aboutModule.renderAboutPage();
        this.view.className = 'view view--about';
        this.view.replaceChildren(page.element);
        this.view.removeAttribute('aria-busy');
        document.title = `${page.title} · Playground Arcade`;
      } catch (error) {
        // A render-time failure is not a cached chunk failure: retry in place.
        if (token === this.renderToken) {
          console.error('Failed to render the about page', error);
          this.root.dataset.route = 'about';
          this.renderRouteError(
            '关于页加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
          );
        }
      }
      return;
    }

    if (route.kind === 'settings') {
      // Mirror the other lazy pages: paint a Chinese loading status before the
      // chunk resolves, reload on a chunk failure (the failed import stays
      // cached), retry a render failure in place, and guard every continuation
      // with the render token so a late import cannot overwrite a newer route.
      this.view.className = 'view view--settings';
      this.view.setAttribute('aria-busy', 'true');
      this.view.innerHTML = renderSettingsLoading();

      let settingsModule: typeof import('./settings-page') | null = null;
      try {
        settingsModule = await import('./settings-page');
      } catch (error) {
        if (token === this.renderToken) {
          console.error('Failed to load the settings page', error);
          this.root.dataset.route = 'settings';
          this.renderRouteError(
            '设置页加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
            () => this.reload(),
          );
        }
        return;
      }

      if (settingsModule === null || token !== this.renderToken) {
        return;
      }

      try {
        const page = settingsModule.renderSettingsPage({
          settings: this.settings,
          audio: this.audio,
          // Clear through the shared namespace contract; only a successful
          // clear re-reads settings, so the subscription syncs data-motion,
          // the header toggle and AudioService without writing defaults back.
          clearLocalData: () => {
            const result = resetLocalData(window.localStorage);
            if (result.ok) {
              this.settings.refresh();
            }
            return result;
          },
        });
        this.currentSettingsPage = page;
        this.view.className = 'view view--settings';
        this.view.replaceChildren(page.element);
        this.view.removeAttribute('aria-busy');
        document.title = `${page.title} · Playground Arcade`;
      } catch (error) {
        this.destroyCurrentSettingsRoute();
        // A render-time failure is not a cached chunk failure: retry in place.
        if (token === this.renderToken) {
          console.error('Failed to render the settings page', error);
          this.root.dataset.route = 'settings';
          this.renderRouteError(
            '设置页加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
          );
        }
      }
      return;
    }

    if (route.kind === 'records') {
      // Mirror the report dispatch: show a Chinese status while the lazy chunk
      // loads, reload the document when the chunk itself fails (a failed
      // dynamic import stays cached), and keep an in-place retry for a render
      // failure so a deterministic bug cannot reload-loop. Every continuation
      // re-checks the render token so a late import cannot overwrite a newer
      // route.
      this.view.className = 'view view--records';
      this.view.setAttribute('aria-busy', 'true');
      this.view.innerHTML = renderRecordsLoading();

      // Register the page-level controller before the lazy import so every
      // later route leave (hashchange, another renderRoute, stop() or
      // beforeunload) can cancel an open import layer, remove its document
      // keydown listener and restore the background's inert state. A signal
      // must never be reused: each render creates a fresh controller.
      const controller = new AbortController();
      this.currentRecordsController = controller;

      let recordsModule: typeof import('./records-page') | null = null;
      try {
        recordsModule = await import('./records-page');
      } catch (error) {
        if (token === this.renderToken) {
          this.destroyCurrentRecordsRoute();
          console.error('Failed to load the records page', error);
          this.root.dataset.route = 'records';
          this.renderRouteError(
            '战绩册加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
            () => this.reload(),
          );
        }
        return;
      }

      if (recordsModule === null || token !== this.renderToken) {
        // A route that superseded this import already aborted its controller
        // through destroyCurrentRoute(); do not abort the newer route's one.
        return;
      }

      try {
        const page = recordsModule.renderRecordsPage({
          signal: controller.signal,
          // A save import replaces storage directly, so wrap the page's
          // existing importer seam to re-read the effective settings after a
          // confirmed success. Cancel, malformed files, rejections and failed
          // writes return ok:false and never refresh. The importer stays lazy
          // so the shell entry chunk does not grow.
          importSave: async (file, options) => {
            const { importSaveFile } = await import('./save-import');
            const result = await importSaveFile(file, options);
            if (result.ok) {
              this.syncImportedSettings();
            }
            return result;
          },
        });
        this.view.className = 'view view--records';
        this.view.replaceChildren(page.element);
        this.view.removeAttribute('aria-busy');
        document.title = `${page.title} · Playground Arcade`;
      } catch (error) {
        // A render-time failure is not a cached chunk failure: retry in place.
        if (token === this.renderToken) {
          this.destroyCurrentRecordsRoute();
          console.error('Failed to render the records page', error);
          this.root.dataset.route = 'records';
          this.renderRouteError(
            '战绩册加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
          );
        }
      }
      return;
    }

    if (route.kind === 'ghosts') {
      // Mirror the records dispatch: show a Chinese status while the lazy chunk
      // loads, reload the document when the chunk itself fails (a failed
      // dynamic import stays cached), and keep an in-place retry for a render
      // failure so a deterministic bug cannot reload-loop. Every continuation
      // re-checks the render token so a late import cannot overwrite a newer
      // route or a stopped shell.
      this.view.className = 'view view--ghosts';
      this.view.setAttribute('aria-busy', 'true');
      this.view.innerHTML = renderGhostsLoading();

      // Register the page-level controller before the lazy import so every
      // later route leave (hashchange, another renderRoute, stop() or
      // beforeunload) can abort an in-flight import and make the page remove
      // its document keydown listener and live region. A signal must never be
      // reused: each render creates a fresh controller.
      const controller = new AbortController();
      this.currentGhostsController = controller;

      let ghostsModule: typeof import('./ghosts-page') | null = null;
      try {
        ghostsModule = await import('./ghosts-page');
      } catch (error) {
        if (token === this.renderToken) {
          this.destroyCurrentGhostsRoute();
          console.error('Failed to load the ghosts page', error);
          this.root.dataset.route = 'ghosts';
          this.renderRouteError(
            '幽灵墙加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
            () => this.reload(),
          );
        }
        return;
      }

      if (ghostsModule === null || token !== this.renderToken) {
        // A route that superseded this import already aborted its controller
        // through destroyCurrentRoute(); do not abort the newer route's one.
        return;
      }

      try {
        const page = ghostsModule.renderGhostsPage({ signal: controller.signal });
        this.view.className = 'view view--ghosts';
        this.view.replaceChildren(page.element);
        this.view.removeAttribute('aria-busy');
        document.title = `${page.title} · Playground Arcade`;
      } catch (error) {
        // A render-time failure is not a cached chunk failure: retry in place.
        if (token === this.renderToken) {
          this.destroyCurrentGhostsRoute();
          console.error('Failed to render the ghosts page', error);
          this.root.dataset.route = 'ghosts';
          this.renderRouteError(
            '幽灵墙加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
          );
        }
      }
      return;
    }

    if (route.kind === 'online') {
      this.view.className = 'view view--game';
      this.view.innerHTML = renderRouteLoading('联机扫雷');
      document.title = '联机扫雷 · Playground Arcade';

      const controller = new AbortController();
      this.currentOnlineController = controller;
      const online = openOnlineRoute(this.view, route.roomId, {
        load: this.loadOnlineRoom,
        signal: controller.signal,
      });
      this.currentOnlineRoute = online;

      try {
        await online.ready;
        if (token !== this.renderToken || controller.signal.aborted) {
          return;
        }
        this.currentOnlineController = null;
        this.focusViewWhenOutside();
      } catch (error) {
        if (token !== this.renderToken || controller.signal.aborted) {
          return;
        }
        this.destroyCurrentOnlineRoute();
        // A failed dynamic import may stay cached in the module map, so an
        // in-place retry is not guaranteed to recover from a transient chunk
        // failure: reload the document. A mount error is a different stage —
        // retry that route in place so a deterministic bug does not
        // reload-loop.
        if (error instanceof OnlineRoomLoadError) {
          console.error('Failed to load the online room client', error);
          this.renderRouteError(
            '联机房间加载失败',
            '请检查网络后重试，或先返回大厅。',
            true,
            () => this.reload(),
          );
        } else {
          console.error('Failed to mount the online room', error);
          this.renderRouteError('联机房间加载失败', '请检查网络后重试，或先返回大厅。', true);
        }
      }
      return;
    }

    const game = findGame(route.id);
    if (!game) {
      this.renderRouteError('没有找到这个游戏', `游戏 ${route.id} 尚未注册到大厅。`, true);
      return;
    }

    // Read the deterministic opening for this render only: the hash is the
    // source of truth, so a later hashchange re-parses it instead of caching a
    // challenge or daily round in app state. A valid challenge passes its
    // seed, config and friend card to the game; an unusable one keeps the
    // game's normal random opening and gets a visible notice beside the game
    // container. A valid daily round passes its seed, config and date key.
    //
    // Precedence when both parameters are present: the challenge parameter
    // wins even when it cannot open, so the daily parameter is ignored as a
    // whole and the shell says so. This keeps the two deterministic routes
    // from silently fighting over the opening.
    //
    // The ghost parameter is parsed after both and is orthogonal to them: a
    // valid ghost is appended to whichever local opening they selected (or to
    // the game's default opening when it is the only parameter), while an
    // unusable ghost leaves that opening untouched.
    const challengeRoute = parseChallengeRoute(hash, game.meta.id);
    const dailyRoute = parseDailyRoute(hash, game.meta.id);
    const ghostRoute = parseGhostRoute(hash, game.meta.id);
    const hasChallenge = challengeRoute.status !== 'none';
    const hasDaily = dailyRoute.status !== 'none';

    const notices: HTMLElement[] = [];
    let start: GameStart | undefined;
    if (challengeRoute.status === 'valid') {
      start = {
        seed: challengeRoute.seed,
        config: challengeRoute.config,
        challenge: challengeRoute.challenge,
      };
    } else if (challengeRoute.status === 'invalid') {
      // An unusable challenge wins over a present daily parameter, so the one
      // challenge notice also states that the daily parameter was ignored.
      // Rendering a second live region would repeat the same random-opening
      // outcome and make screen readers announce it twice.
      notices.push(renderChallengeNotice(challengeRoute.reason, hasDaily));
    }

    if (hasDaily && challengeRoute.status !== 'invalid') {
      if (hasChallenge) {
        // A valid challenge actually opened, so this notice only explains why
        // the daily round lost.
        notices.push(renderDailyNotice('challenge-priority'));
      } else if (dailyRoute.status === 'valid') {
        start = {
          seed: dailyRoute.seed,
          config: dailyRoute.config,
          daily: dailyRoute.daily,
        };
      } else {
        notices.push(renderDailyNotice(dailyRoute.reason));
      }
    }

    if (ghostRoute.status === 'valid') {
      // The recording replays beside this round, so append it instead of
      // replacing the local seed/config. A ghost-only link still needs a
      // `GameStart`, which uses the game's ordinary opening defaults.
      start =
        start === undefined
          ? { ...GHOST_ROUTE_DEFAULT_START, ghost: ghostRoute.run }
          : { ...start, ghost: ghostRoute.run };
    } else if (ghostRoute.status === 'invalid') {
      // The ghost notice only explains the ghost: stating the opening outcome
      // here as well would announce the same random/daily/challenge round a
      // second time beside the notice that already owns it.
      notices.push(renderGhostNotice(ghostRoute.reason));
    }

    this.view.className = 'view view--game';
    document.title = `${game.meta.title} · Playground Arcade`;

    const mountPoint = document.createElement('div');
    mountPoint.className = 'game-mount';
    mountPoint.innerHTML = renderRouteLoading(game.meta.title);
    // Keep notices outside the game mount: the game replaces its own
    // container's contents, so a notice inside it would disappear on mount.
    this.view.replaceChildren(...notices, mountPoint);

    const services: GameServices = {
      storage: this.storage,
      audio: this.audio,
      gamepad: this.gamepad,
      reduceMotion: this.effectiveReduceMotion(),
    };

    const controller = new AbortController();
    this.currentController = controller;

    try {
      const handle = await game.mount(mountPoint, services, controller.signal, start);
      if (token !== this.renderToken || controller.signal.aborted) {
        handle.destroy();
        return;
      }
      this.currentHandle = handle;
      this.playHistory.record(game.meta.id);
      this.focusViewWhenOutside();
    } catch (error) {
      if (token === this.renderToken) {
        this.currentController = null;
        if (controller.signal.aborted) {
          return;
        }
        console.error(`Failed to mount game "${game.meta.id}"`, error);
        this.renderRouteError(
          `「${game.meta.title}」加载失败`,
          '请检查网络后重试，或先返回大厅。',
          true,
        );
      }
    }
  }

  /**
   * Focus the route view after a mount, unless the mounted view already put
   * focus inside itself (for example the READY primary action a game focuses
   * on first paint). Stealing that focus would move it back to the container.
   */
  private focusViewWhenOutside(): void {
    if (this.view.contains(document.activeElement)) {
      return;
    }
    this.view.focus({ preventScroll: true });
  }

  private renderRouteError(
    title: string,
    message: string,
    retry: boolean,
    onRetry?: () => void,
  ): void {
    this.view.removeAttribute('aria-busy');
    this.view.className = 'view view--game';
    this.view.replaceChildren();
    const section = document.createElement('section');
    section.className = 'route-error';
    section.innerHTML = `
      <p class="panel-kicker">ROUTE ERROR</p>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(message)}</p>
      <div class="route-error-actions">
        <a class="button button--primary" href="#/">返回大厅</a>
        ${retry ? '<button class="button button--ghost" type="button" data-action="retry">重试</button>' : ''}
      </div>
      <p class="route-error-hint">可用入口：<a href="${gameHref('blank')}">#/games/blank</a></p>
    `;
    this.view.append(section);
    document.title = `${title} · Playground Arcade`;

    section.querySelector<HTMLButtonElement>('[data-action="retry"]')?.addEventListener('click', () => {
      if (onRetry !== undefined) {
        onRetry();
        return;
      }
      void this.renderRoute();
    });
  }

  private destroyCurrentRoute(): void {
    this.currentController?.abort();
    this.currentController = null;
    const handle = this.currentHandle;
    this.currentHandle = null;
    if (handle !== null) {
      try {
        handle.destroy();
      } catch (error) {
        console.error('Failed to destroy the previous game', error);
      }
    }
    this.destroyCurrentOnlineRoute();
    this.destroyCurrentRecordsRoute();
    this.destroyCurrentGhostsRoute();
    this.destroyCurrentSettingsRoute();
  }

  private destroyCurrentOnlineRoute(): void {
    const online = this.currentOnlineRoute;
    this.currentOnlineRoute = null;
    this.currentOnlineController?.abort();
    this.currentOnlineController = null;
    if (online === null) {
      return;
    }
    try {
      online.destroy();
    } catch (error) {
      console.error('Failed to destroy the online room', error);
    }
  }

  /**
   * Cancel the mounted records page's open import layer.
   *
   * The page has no destroy handle: its abort signal owns the confirmation
   * overlay, the document keydown listener, the background `inert` state and
   * any import promise that has not settled yet. Aborting once and clearing
   * the reference makes a later teardown idempotent and keeps a new route from
   * reusing a dead signal.
   */
  private destroyCurrentRecordsRoute(): void {
    this.currentRecordsController?.abort();
    this.currentRecordsController = null;
  }

  /**
   * Cancel the mounted ghost wall's page lifetime.
   *
   * The page has no destroy handle: its abort signal owns the document keydown
   * listener (Escape closes the in-page clear confirmation) and the `aria-live`
   * status region. Aborting once and clearing the reference makes a later
   * teardown idempotent and keeps a new route from reusing a dead signal.
   */
  private destroyCurrentGhostsRoute(): void {
    this.currentGhostsController?.abort();
    this.currentGhostsController = null;
  }

  /**
   * Dispose the mounted settings page so its shared-settings subscription
   * cannot keep the detached controls alive or touch them after a route leave.
   */
  private destroyCurrentSettingsRoute(): void {
    const page = this.currentSettingsPage;
    this.currentSettingsPage = null;
    if (page === null) {
      return;
    }
    try {
      page.dispose();
    } catch (error) {
      console.error('Failed to dispose the settings page', error);
    }
  }
}

/** Player-facing explanation for each unusable challenge route. */
const CHALLENGE_INVALID_REASON: Readonly<
  Record<ChallengeRouteInvalidReason, string>
> = {
  'unsupported-game': '这款游戏不支持挑战链接',
  'empty-code': '链接里没有挑战码',
  'malformed-code': '挑战码已损坏',
  'game-mismatch': '链接属于另一款游戏',
};

/**
 * Visible, polite notice shown beside a game opened from an unusable challenge
 * link. The game still mounts with its normal random opening; the notice only
 * explains why the requested challenge was not applied.
 *
 * When a daily parameter is also present it is ignored because the challenge
 * parameter wins, so the same notice states that outcome too. Keeping the
 * consequences in one live region avoids announcing the same random opening
 * twice.
 */
function renderChallengeNotice(
  reason: ChallengeRouteInvalidReason,
  dailyIgnored = false,
): HTMLElement {
  const notice = document.createElement('p');
  notice.className = 'challenge-notice';
  notice.dataset.testid = 'challenge-notice';
  notice.setAttribute('role', 'status');

  const title = document.createElement('strong');
  title.textContent = '挑战链接不可用';
  const detail = document.createElement('span');
  const daily = dailyIgnored ? '每日参数已忽略，' : '';
  detail.textContent = `${CHALLENGE_INVALID_REASON[reason]}，${daily}已按普通随机开局。`;
  notice.append(title, detail);
  return notice;
}

/** Player-facing explanation for each unusable daily route. */
const DAILY_INVALID_REASON: Readonly<
  Record<DailyRouteInvalidReason, string>
> = {
  'unsupported-game': '这款游戏没有每日一局',
  'empty-date': '链接里没有日期',
  'invalid-date': '日期不是合法的 YYYY-MM-DD 自然日',
  'game-mismatch': '这个日期属于另一款游戏',
};

/** Why the daily parameter did not open a daily round. */
type DailyNoticeReason = DailyRouteInvalidReason | 'challenge-priority';

/**
 * Visible, polite notice shown beside a game opened from an unusable daily
 * link, or when a present daily parameter lost to a valid challenge parameter.
 * The game still mounts normally; the notice only explains why the requested
 * daily round was not applied. It reuses the challenge notice styling so both
 * route hints stay visually consistent.
 *
 * An unusable challenge does not use this notice: its own notice already
 * states that the daily parameter was ignored, so the shell keeps one live
 * region for that combination.
 */
function renderDailyNotice(reason: DailyNoticeReason): HTMLElement {
  const notice = document.createElement('p');
  notice.className = 'challenge-notice';
  notice.dataset.testid = 'daily-notice';
  notice.setAttribute('role', 'status');

  const title = document.createElement('strong');
  const detail = document.createElement('span');
  if (reason === 'challenge-priority') {
    title.textContent = '挑战链接优先';
    detail.textContent = '同时带有每日参数与挑战参数，已按挑战链接开局。';
  } else {
    title.textContent = '每日一局不可用';
    detail.textContent = `${DAILY_INVALID_REASON[reason]}，已按普通随机开局。`;
  }
  notice.append(title, detail);
  return notice;
}

/** Player-facing explanation for each unusable ghost route. */
const GHOST_INVALID_REASON: Readonly<
  Record<GhostRouteInvalidReason, string>
> = {
  'unsupported-game': '这款游戏不支持幽灵同场',
  'empty-code': '链接里没有幽灵记录',
  'malformed-code': '幽灵记录已损坏',
  'non-standard-opening': '这局幽灵的开局节奏不是镇煞标准开局',
};

/**
 * Visible, polite notice shown beside a game opened from an unusable ghost
 * link. The game still mounts with the local opening the other parameters (or
 * defaults) select; the notice only explains why the recording was not
 * replayed. Its copy deliberately omits "已按普通随机开局": when a challenge
 * or daily notice is also present, that notice already states the opening, and
 * repeating it here would announce the same outcome twice. It reuses the
 * challenge notice styling so every route hint stays visually consistent.
 */
function renderGhostNotice(reason: GhostRouteInvalidReason): HTMLElement {
  const notice = document.createElement('p');
  notice.className = 'challenge-notice';
  notice.dataset.testid = 'ghost-notice';
  notice.setAttribute('role', 'status');

  const title = document.createElement('strong');
  title.textContent = '幽灵链接不可用';
  const detail = document.createElement('span');
  detail.textContent = `${GHOST_INVALID_REASON[reason]}，本局未加载幽灵。`;
  notice.append(title, detail);
  return notice;
}

function renderRouteLoading(title: string): string {
  return renderLoadingStatus(`正在加载「${title}」…`);
}

/**
 * Loading placeholder for the lazily imported report page.
 *
 * The copy is static, so a hostile deep link cannot inject markup into the
 * status region before the page validates it.
 */
function renderReportLoading(): string {
  return renderLoadingStatus('正在加载战报…');
}

/**
 * Loading placeholder for the lazily imported records page.
 *
 * The copy is static, so the status region cannot echo a hostile hash before
 * the page reads local storage.
 */
function renderRecordsLoading(): string {
  return renderLoadingStatus('正在加载战绩册…');
}

/**
 * Loading placeholder for the lazily imported ghost wall.
 *
 * The copy is static, so the status region cannot echo a hostile hash before
 * the page reads the local ledger.
 */
function renderGhostsLoading(): string {
  return renderLoadingStatus('正在加载幽灵墙…');
}

/**
 * Loading placeholder for the lazily imported daily page.
 *
 * The copy is static, so no route input can reach the status region before
 * the page resolves today's rotation from the injected clock.
 */
function renderDailyLoading(): string {
  return renderLoadingStatus('正在加载每日一局…');
}

/**
 * Loading placeholder for the lazily imported achievements page.
 *
 * The copy is static, so the status region never echoes the hash before the
 * page renders the read-only achievement wall.
 */
function renderAchievementsLoading(): string {
  return renderLoadingStatus('正在加载成就墙…');
}

/**
 * Loading placeholder for the lazily imported about page.
 *
 * The copy is static, so the status region never echoes the hash before the
 * page renders its own sections.
 */
function renderAboutLoading(): string {
  return renderLoadingStatus('正在加载关于页…');
}

/**
 * Loading placeholder for the lazily imported settings page.
 *
 * The copy is static, so the status region never echoes the hash before the
 * page reads the shared settings contract.
 */
function renderSettingsLoading(): string {
  return renderLoadingStatus('正在加载设置页…');
}

/** One Chinese status region shared by the game, report, records, ghost wall, daily, achievements, about and settings loading states. */
function renderLoadingStatus(message: string): string {
  return `
    <div class="route-loading" role="status">
      <span class="spinner" aria-hidden="true"></span>
      <p>${escapeHtml(message)}</p>
    </div>
  `;
}

/**
 * True for every `#/report...` path, including malformed deep links.
 *
 * The shared router intentionally parses only well-formed report links, so
 * the shell's dispatch check stays local: any hash under the report path must
 * reach the report page's own Chinese error state instead of falling through
 * to the generic not-found page. Keeping it here also keeps this page task
 * from changing the shared router's public surface.
 */
function isReportHash(hash: string): boolean {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const queryStart = raw.indexOf('?');
  const path = (queryStart === -1 ? raw : raw.slice(0, queryStart)).replace(
    /^\/+|\/+$/g,
    '',
  );
  return path === 'report' || path.startsWith('report/');
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia(MOTION_QUERY).matches;
  } catch {
    return false;
  }
}
