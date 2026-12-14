import { escapeHtml } from '../core/dom';
import type { GameModule } from '../core/game';
import {
  ACHIEVEMENT_CATALOG,
  ACHIEVEMENT_TOTAL,
  evaluateAchievements,
  type AchievementGameId,
  type AchievementProgress,
} from '../share/achievements';
import { dailyPlanFor, formatDailyDateKey } from '../share/daily';
import type { GhostLedgerEntry } from '../share/ghost-ledger';
import { ghostReplayHref } from '../share/ghost-link';
import { formatLastPlayed, type PlayHistoryReader } from './play-history';
import {
  aboutHref,
  achievementsHref,
  dailyHref,
  gameHref,
  ghostsHref,
  onlineRoomHref,
  recordsHref,
} from './router';

const GITHUB_URL = 'https://github.com/yeahdongcn-mk2/playground';

/** The featured game promoted from the grid into the hero visual. */
const FEATURE_GAME_ID = 'zhen-sha';

/** One tracked game's unlocked badge count and the size of its badge pair. */
interface GameAchievementSummary {
  readonly unlocked: number;
  readonly total: number;
}

/**
 * The local "today" summary the shell reads before rendering the lobby.
 *
 * The shell owns every storage read (`DailyRecords`, `ReportHistory` and the
 * achievement progress) and hands the already-read values to this renderer, so
 * the hub keeps its no-storage constraint. The counts are plain numbers rather
 * than the storage records themselves: the lobby only paints how many, and a
 * count is all a stale or self-healed store can be projected into here.
 */
export interface HubTodaySummary {
  /** True when `DailyRecords.find(todayKey)` found today's check-in. */
  readonly dailyPlayed: boolean;
  /** `ReportHistory.list().length`. */
  readonly recordCount: number;
  /** `unlockedAchievementCount(progress)`, 0 to `achievementTotal`. */
  readonly achievementUnlocked: number;
  /** The shell's `ACHIEVEMENT_TOTAL` for the `X/18` label. */
  readonly achievementTotal: number;
}

/**
 * The neutral summary used by the older call shapes that predate the "today"
 * row: today unplayed, no records and no badges. The shell always passes the
 * stored values, so this default only keeps those renders complete instead of
 * dropping an entry.
 */
const EMPTY_TODAY_SUMMARY: HubTodaySummary = {
  dailyPlayed: false,
  recordCount: 0,
  achievementUnlocked: 0,
  achievementTotal: ACHIEVEMENT_TOTAL,
};

/**
 * Group the catalogue's per-game badges by game and count how many of each
 * pair `evaluateAchievements` reports as unlocked.
 *
 * The catalogue is evaluated once per render, so the six cards share one read
 * of the progress object instead of evaluating it per card. A game without
 * catalogue badges (the blank canvas) is absent from the map and keeps the old
 * card body. A missing progress argument is the empty progress: the shell
 * always passes the stored value, while the legacy two- and three-argument
 * calls still get a complete card with zero unlocked badges.
 */
function summarizeGameAchievements(
  progress: AchievementProgress | undefined,
): ReadonlyMap<string, GameAchievementSummary> {
  const unlockedById = new Map<string, boolean>();
  if (progress !== undefined) {
    for (const evaluation of evaluateAchievements(progress)) {
      unlockedById.set(evaluation.id, evaluation.unlocked);
    }
  }

  const unlocked = new Map<AchievementGameId, number>();
  const totals = new Map<AchievementGameId, number>();
  for (const definition of ACHIEVEMENT_CATALOG) {
    if (definition.gameId === null) {
      continue;
    }
    totals.set(definition.gameId, (totals.get(definition.gameId) ?? 0) + 1);
    if (unlockedById.get(definition.id) === true) {
      unlocked.set(definition.gameId, (unlocked.get(definition.gameId) ?? 0) + 1);
    }
  }

  const summary = new Map<string, GameAchievementSummary>();
  for (const [gameId, total] of totals) {
    summary.set(gameId, { unlocked: unlocked.get(gameId) ?? 0, total });
  }
  return summary;
}

/**
 * Render the whole lobby.
 *
 * `lastGhost` is the entry the shell got from the local ghost ledger
 * (`GhostLedger.latest()`); this renderer only consumes the value and never
 * touches storage itself. It stays an optional trailing argument so the older
 * call shapes keep rendering, and an empty ledger simply paints no ghost block.
 *
 * `today` is the local "today" summary the shell read from its own storage
 * (`HubTodaySummary`): whether the daily round is already checked in, how many
 * report records exist and how many achievement badges are unlocked. It is
 * optional only for the legacy call shapes, which get the neutral zero state.
 */
export function renderHub(
  games: readonly GameModule[],
  playHistory: PlayHistoryReader,
  now = Date.now(),
  progress?: AchievementProgress,
  lastGhost?: GhostLedgerEntry | null,
  today: HubTodaySummary = EMPTY_TODAY_SUMMARY,
): string {
  const featureGame = games.find((game) => game.meta.id === FEATURE_GAME_ID);
  const gridGames = games.filter((game) => game.meta.id !== FEATURE_GAME_ID);
  // Evaluate the whole catalogue once for this render and hand the grouped
  // counts to both card renderers.
  const achievements = summarizeGameAchievements(progress);
  return `
    <section class="hub">
      <section class="hero" aria-labelledby="hero-title">
        <div class="hero-copy">
          <p class="eyebrow"><span class="status-dot" aria-hidden="true"></span> ARCADE OPEN · 六款游戏 · 今天这一局</p>
          <h1 id="hero-title">街机厅开场，<br /><span>今天这一局。</span></h1>
          <p class="lede">
            贪食蛇、俄罗斯方块、2048、打砖块、扫雷与《镇煞》，六款游戏都已摆上机台；
            今天这一局也排好了，推门就开打。
          </p>
          <div class="hero-actions">
            <a class="button button--primary" href="${gameHref(FEATURE_GAME_ID)}" data-testid="enter-zhen-sha">
              开始《镇煞》 <span aria-hidden="true">→</span>
            </a>
            <a class="button button--ghost" href="${onlineRoomHref()}" data-testid="enter-online-minesweeper">
              联机扫雷 <span aria-hidden="true">→</span>
            </a>
            <a class="button button--ghost" href="${gameHref('blank')}" data-testid="enter-blank">
              进入空白画布
            </a>
          </div>
          <p class="hero-made">
            <a href="${GITHUB_URL}" target="_blank" rel="noreferrer">这是流水线做的 · GitHub 源码</a>
          </p>
        </div>
        <div class="hero-visual">
          ${renderSecondaryEntries(games, now, today)}
          ${
            featureGame === undefined
              ? ''
              : renderFeaturedCard(featureGame, playHistory, now, achievements)
          }
        </div>
      </section>
      ${renderGhostEntry(lastGhost)}

      <section class="section" id="games" aria-labelledby="games-title">
        <div class="section-heading">
          <div>
            <p class="panel-kicker">PLAY</p>
            <h2 id="games-title">游戏大厅</h2>
          </div>
          <p>每个游戏一个动态 import；引擎随游戏 chunk 加载，大厅首屏不为未启动的游戏买单。</p>
        </div>
        <div class="game-grid">
          ${gridGames
            .map((game) => renderGameCard(game, playHistory, now, achievements))
            .join('')}
        </div>
        <p class="section-note">
          <a class="button button--ghost" href="${aboutHref()}" data-testid="enter-about">
            这个街机厅是怎么造的 <span aria-hidden="true">→</span>
          </a>
        </p>
      </section>
    </section>
  `;
}

/**
 * Side-effect-free "本机幽灵" strip: the newest saved Zhen Sha run and a replay
 * link. The shell reads the ledger (including its self-heal write); this helper
 * only formats the entry it is handed.
 *
 * The shell passes `GhostLedger.latest()`, so this helper never reads storage,
 * a clock or a route. An absent entry (empty ledger) or a run the shared replay
 * codec cannot encode omits the whole block, because that state must not paint
 * a dead "play again" control. The anchor reuses `ghostReplayHref`, so the hub
 * never owns a second codec and the replay route keeps its one spelling.
 */
function renderGhostEntry(entry: GhostLedgerEntry | null | undefined): string {
  if (entry === null || entry === undefined) {
    return '';
  }
  const href = ghostReplayHref(entry.run);
  if (href === null) {
    return '';
  }

  const won = entry.run.result.status === 'won';
  const resultKind = won ? 'won' : 'lost';
  const resultLabel = won ? '胜利' : '失败';
  const elapsedMs = entry.run.result.elapsedMs;
  return `
      <section class="hub-ghost" aria-labelledby="hub-ghost-title"
        data-testid="hub-ghost" data-result="${resultKind}">
        <div class="hub-ghost__copy">
          <p class="panel-kicker">REPLAY</p>
          <h2 id="hub-ghost-title">本机幽灵</h2>
          <p class="hub-ghost__meta">
            <span>最近一局</span>
            <span class="hub-ghost__result hub-ghost__result--${resultKind}"
              data-testid="hub-ghost-result">${resultLabel}</span>
            <span class="hub-ghost__duration" data-testid="hub-ghost-duration"
              data-elapsed-ms="${escapeHtml(String(elapsedMs))}">${escapeHtml(
                formatGhostDuration(elapsedMs),
              )}</span>
          </p>
        </div>
        <a class="button button--ghost hub-ghost__replay" href="${escapeHtml(href)}"
          data-testid="hub-ghost-replay">再打一局 <span aria-hidden="true">→</span></a>
      </section>
    `;
}

/**
 * Format one recorded duration as `用时 n 秒`, matching the ghost wall.
 *
 * Intentionally duplicated from `ghosts-page.ts`'s `formatDuration`: the hub is
 * part of the initial shell, so importing the lazy ghost wall would pull that
 * chunk into the entry bundle. Production passes only ledger-validated entries,
 * so `elapsedMs` is finite and non-negative and the wall's `用时未知` guard has
 * no input to catch here.
 */
function formatGhostDuration(elapsedMs: number): string {
  const seconds = Math.round(elapsedMs / 10) / 100;
  const text = Number.isInteger(seconds)
    ? String(seconds)
    : seconds
        .toFixed(2)
        .replace(/0+$/, '')
        .replace(/\.$/, '');
  return `用时 ${text} 秒`;
}

function renderGameCard(
  game: GameModule,
  playHistory: PlayHistoryReader,
  now: number,
  achievements: ReadonlyMap<string, GameAchievementSummary>,
): string {
  const meta = game.meta;
  const art = cardArtFor(meta.id);
  return `
    <a class="game-card" href="${gameHref(meta.id)}" data-testid="game-card-${escapeHtml(meta.id)}"
      style="--game-accent: ${escapeHtml(meta.accent)}">
      <div class="game-card-art${art === 'default' ? '' : ` game-card-art--${art}`}"
        aria-hidden="true">
        <span class="game-card-engine">${escapeHtml(engineLabel(meta.engine))}</span>
        ${renderCardArt(art)}
      </div>
      ${renderCardBody(meta, playHistory, now, achievements)}
    </a>
  `;
}

/**
 * The hero feature card is the same interactive game-card as the grid, but its
 * art is inline SVG drawn here (not in app.css) because it now lives above the
 * grid. The decorative art layer keeps `aria-hidden`, while the card link and
 * its body stay in the accessibility tree.
 */
function renderFeaturedCard(
  game: GameModule,
  playHistory: PlayHistoryReader,
  now: number,
  achievements: ReadonlyMap<string, GameAchievementSummary>,
): string {
  const meta = game.meta;
  const art = cardArtFor(meta.id);
  return `
          <a class="game-card game-card--feature" href="${gameHref(meta.id)}"
            data-testid="game-card-${escapeHtml(meta.id)}"
            style="--game-accent: ${escapeHtml(meta.accent)}">
            <div class="game-card-art game-card-art--${art}" aria-hidden="true">
              <span class="game-card-engine">${escapeHtml(engineLabel(meta.engine))}</span>
              ${renderCardArt(art)}
            </div>
            ${renderCardBody(meta, playHistory, now, achievements)}
          </a>
  `;
}

/**
 * The four secondary lobby entries above the featured card, kept as one grid
 * child of the hero visual.
 *
 * `.button` is `display: inline-flex`, so one wrapper keeps the daily, records,
 * achievements and ghost-wall anchors together instead of letting them become
 * four separate `.hero-visual` children. The row leads the visual column, so
 * after the hero copy and primary CTA it is the next content on a narrow
 * screen: at 320x640 the whole row, ghost wall included, sits inside the first
 * screen at `scrollY = 0` instead of waiting below the featured card. The four
 * labels are wider than the old three-link row, so the row wraps whenever its
 * max-content exceeds the available track, including phones and the narrow
 * two-column band (see `.hero-secondary-entries` in `app.css`): every entry
 * still reaches the 44px touch target, and the row wraps instead of scrolling
 * sideways at 320px. The wrapper carries the `hero-secondary-entries` hook the
 * shared stylesheet uses to tighten the row's horizontal spacing; the shared
 * button styles still own the controls.
 */
function renderSecondaryEntries(
  games: readonly GameModule[],
  now: number,
  today: HubTodaySummary,
): string {
  return `<div class="hero-secondary-entries">${renderDailyEntry(games, now, today.dailyPlayed)}
            ${renderRecordsEntry(today.recordCount)}
            ${renderAchievementsEntry(today)}
            ${renderGhostsEntry()}</div>`;
}

/**
 * Format a shell-supplied count as a non-negative integer for display.
 *
 * The shell reads counts from storage, which is already validated, but the
 * renderer is a public function and must not paint `NaN`, a fraction or a
 * negative number if a caller passes one. An unusable value degrades to zero.
 */
function formatCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    return '0';
  }
  return String(Math.floor(value));
}

/**
 * Lobby entry to today's daily round (`#/daily`) with its local check-in state.
 *
 * `now` is the same injected clock `renderHub` already uses for "last played".
 * `share/daily.ts` owns the local `YYYY-MM-DD` formatting and the six-game
 * rotation, so the hub only resolves the title from the caller's `games`
 * metadata and never keeps a second rotation table. An invalid instant or a
 * daily game that is missing from the registry omits the entry instead of
 * guessing.
 *
 * `played` is the shell's `DailyRecords.find(today)` result. The status text is
 * the fixed pair `今日一局 · 已打` / `今日一局 · 未打`; the game title stays in
 * the trailing `<small>` so the entry still says which round today is.
 */
function renderDailyEntry(
  games: readonly GameModule[],
  now: number,
  played: boolean,
): string {
  const dateKey = formatDailyDateKey(new Date(now));
  if (typeof dateKey !== 'string') {
    return '';
  }
  const plan = dailyPlanFor(dateKey);
  if (!plan.ok) {
    return '';
  }
  const game = games.find((candidate) => candidate.meta.id === plan.gameId);
  if (game === undefined) {
    return '';
  }
  const status = played ? '已打' : '未打';
  return `<a class="button button--ghost hero-records-entry" href="${dailyHref()}"
            data-testid="enter-daily">今日一局 · ${status} <small>${escapeHtml(game.meta.title)}</small></a>`;
}

/**
 * Lobby entry to the local records page (`#/records`) with its record count.
 *
 * It shares the single secondary row above the featured card with the daily,
 * achievements and ghost-wall entries (see {@link renderSecondaryEntries}); the
 * row keeps the same 45.5px touch height the records link had alone. At 320x640
 * the row sits inside the first screen, before the featured card, and wraps
 * instead of scrolling. It stays a real anchor, so it is keyboard focusable and
 * can be opened in a new tab, and it reuses the shared button vocabulary
 * instead of adding a one-off control.
 */
function renderRecordsEntry(recordCount: number): string {
  return `<a class="button button--ghost hero-records-entry" href="${recordsHref()}"
            data-testid="enter-records">战绩册 · ${formatCount(recordCount)} 条</a>`;
}

/**
 * Lobby entry to the achievements wall (`#/achievements`).
 *
 * The shell owns the achievement storage read and passes the unlocked count and
 * the shared total, so the hub only formats `成就墙 · X/18` and never imports the
 * progress reader. It joins the secondary row after the records entry. The
 * wall itself stays a lazy-loaded page: the hub only builds the canonical
 * `achievementsHref()`, so the entry chunk never pulls in the wall's catalogue
 * projection or styles. It stays a real anchor, so it is keyboard focusable and
 * can be opened in a new tab.
 */
function renderAchievementsEntry(today: HubTodaySummary): string {
  return `<a class="button button--ghost hero-records-entry" href="${achievementsHref()}"
            data-testid="enter-achievements">成就墙 · ${formatCount(
              today.achievementUnlocked,
            )}/${formatCount(today.achievementTotal)}</a>`;
}

/**
 * Lobby entry to the local ghost wall (`#/ghosts`).
 *
 * It joins the same row as the daily, records and achievements entries (see
 * {@link renderSecondaryEntries}). The ghost wall itself stays a lazy-loaded
 * page: the hub only builds the canonical `ghostsHref()`, so the entry chunk
 * never pulls in the wall's ledger projection or styles. The "本机幽灵" strip
 * is conditional on a saved run, but this link is not, so a player with an
 * empty ledger can still reach the wall's empty state. It stays a real anchor,
 * so it is keyboard focusable and can be opened in a new tab, and it reuses
 * the shared ghost button vocabulary instead of adding a one-off control.
 */
function renderGhostsEntry(): string {
  return `<a class="button button--ghost hero-records-entry" href="${ghostsHref()}"
            data-testid="enter-ghosts">幽灵墙 <span aria-hidden="true">→</span></a>`;
}

function renderCardBody(
  meta: GameModule['meta'],
  playHistory: PlayHistoryReader,
  now: number,
  achievements: ReadonlyMap<string, GameAchievementSummary>,
): string {
  return `<div class="game-card-body">
        <p class="game-card-genre">${escapeHtml(meta.genre)} · ${escapeHtml(meta.controls.join(' · '))}</p>
        <h3>${escapeHtml(meta.title)} <span>${escapeHtml(meta.englishTitle)}</span></h3>
        <p>${escapeHtml(meta.description)}</p>
        ${renderAchievementLine(meta.id, achievements)}
        ${renderLastPlayed(meta.id, playHistory.lastPlayed(meta.id), now)}
        <p class="game-card-cta">打开 <span aria-hidden="true">→</span></p>
      </div>`;
}

/**
 * One line of the card body showing how many of the game's two badges are
 * unlocked. Games outside the achievement catalogue (the blank canvas) have no
 * badges and keep the old body.
 */
function renderAchievementLine(
  gameId: string,
  achievements: ReadonlyMap<string, GameAchievementSummary>,
): string {
  const summary = achievements.get(gameId);
  if (summary === undefined) {
    return '';
  }
  return `
        <p class="game-card-achievements" data-testid="game-card-achievements-${escapeHtml(gameId)}">成就 ${summary.unlocked}/${summary.total}</p>`;
}

function renderLastPlayed(gameId: string, lastPlayed: number | null, now: number): string {
  const testId = `data-testid="game-card-last-played-${escapeHtml(gameId)}"`;
  if (lastPlayed === null) {
    return `
        <p class="game-card-played game-card-played--empty" ${testId}>
          <span class="game-card-played-label">最近游玩</span>
          <span class="game-card-played-value">还没玩过</span>
        </p>`;
  }

  const playedAt = new Date(lastPlayed);
  const datetime = Number.isNaN(playedAt.getTime())
    ? ''
    : ` datetime="${playedAt.toISOString()}"`;
  return `
        <p class="game-card-played" ${testId}>
          <span class="game-card-played-label">最近游玩</span>
          <time class="game-card-played-value"${datetime}>${escapeHtml(
            formatLastPlayed(lastPlayed, now),
          )}</time>
        </p>`;
}

type CardArt = 'snake' | 'tetris' | '2048' | 'breakout' | 'minesweeper' | 'zhen-sha' | 'default';

// 镇煞的专属卡面由这里的 renderCardArt 内联 SVG 绘制（水墨圆环 + 金色棍弧），
// app.css 只用 `.game-card-art--zhen-sha` 负责背景、尺寸与描边。它不再放在大厅
// 网格里：renderHub 会把它提升到 hero 视觉区，网格只渲染其余游戏。
function cardArtFor(gameId: string): CardArt {
  if (gameId === 'snake') {
    return 'snake';
  }
  if (gameId === 'tetris') {
    return 'tetris';
  }
  if (gameId === '2048') {
    return '2048';
  }
  if (gameId === 'breakout') {
    return 'breakout';
  }
  if (gameId === 'minesweeper') {
    return 'minesweeper';
  }
  if (gameId === 'zhen-sha') {
    return 'zhen-sha';
  }
  return 'default';
}

function renderCardArt(art: CardArt): string {
  if (art === 'snake') {
    return `
      <svg class="snake-card-art" viewBox="0 0 220 132" aria-hidden="true">
        <defs>
          <linearGradient id="snake-card-body" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stop-color="#4d7c0f" />
            <stop offset="1" stop-color="#bef264" />
          </linearGradient>
        </defs>
        <g stroke="rgba(148,163,184,0.12)" stroke-width="1">
          <path d="M0 22H220M0 44H220M0 66H220M0 88H220M0 110H220" />
          <path d="M22 0V132M44 0V132M66 0V132M88 0V132M110 0V132M132 0V132M154 0V132M176 0V132M198 0V132" />
        </g>
        <path d="M34 104 H96 V54 H142 V88 H178" fill="none" stroke="url(#snake-card-body)"
          stroke-width="14" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="178" cy="40" r="9" fill="#fb7185" />
        <circle cx="175" cy="37" r="2.4" fill="#fff" opacity="0.7" />
        <circle cx="186" cy="34" r="3.2" fill="#4ade80" />
      </svg>
      <span class="mini-grid"></span>
    `;
  }
  if (art === 'tetris') {
    return `
      <svg class="tetris-card-art" viewBox="0 0 220 132" aria-hidden="true">
        <g stroke="rgba(255,255,255,0.2)" stroke-width="1">
          <g fill="#c084fc">
            <rect x="84" y="14" width="20" height="20" rx="4" />
            <rect x="106" y="14" width="20" height="20" rx="4" />
            <rect x="128" y="14" width="20" height="20" rx="4" />
            <rect x="106" y="36" width="20" height="20" rx="4" />
          </g>
          <g fill="#38bdf8">
            <rect x="40" y="96" width="20" height="20" rx="4" />
            <rect x="62" y="96" width="20" height="20" rx="4" />
          </g>
          <g fill="#fb923c">
            <rect x="84" y="96" width="20" height="20" rx="4" />
          </g>
          <g fill="#4ade80">
            <rect x="106" y="96" width="20" height="20" rx="4" />
            <rect x="128" y="96" width="20" height="20" rx="4" />
          </g>
          <g fill="#f87171">
            <rect x="150" y="96" width="20" height="20" rx="4" />
          </g>
          <g fill="#60a5fa">
            <rect x="84" y="74" width="20" height="20" rx="4" />
            <rect x="106" y="74" width="20" height="20" rx="4" />
          </g>
          <g fill="#facc15">
            <rect x="128" y="74" width="20" height="20" rx="4" />
          </g>
        </g>
      </svg>
      <span class="mini-grid"></span>
    `;
  }
  if (art === '2048') {
    return `
      <svg class="game-2048-card-art" viewBox="0 0 220 132" aria-hidden="true">
        <g>
          <rect x="46" y="8" width="28" height="28" rx="6" fill="#1b2740" />
          <rect x="78" y="8" width="28" height="28" rx="6" fill="#e2e8f0" />
          <rect x="110" y="8" width="28" height="28" rx="6" fill="#cbd5e1" />
          <rect x="142" y="8" width="28" height="28" rx="6" fill="#1b2740" />
          <rect x="46" y="40" width="28" height="28" rx="6" fill="#fbbf24" />
          <rect x="78" y="40" width="28" height="28" rx="6" fill="#f59e0b" />
          <rect x="110" y="40" width="28" height="28" rx="6" fill="#1b2740" />
          <rect x="142" y="40" width="28" height="28" rx="6" fill="#1b2740" />
          <rect x="46" y="72" width="28" height="28" rx="6" fill="#1b2740" />
          <rect x="78" y="72" width="28" height="28" rx="6" fill="#f97316" />
          <rect x="110" y="72" width="28" height="28" rx="6" fill="#ef4444" />
          <rect x="142" y="72" width="28" height="28" rx="6" fill="#1b2740" />
          <rect x="46" y="104" width="28" height="28" rx="6" fill="#1b2740" />
          <rect x="78" y="104" width="28" height="28" rx="6" fill="#1b2740" />
          <rect x="110" y="104" width="28" height="28" rx="6" fill="#a855f7" />
          <rect x="142" y="104" width="28" height="28" rx="6" fill="#22d3ee" />
        </g>
        <g font-family="ui-sans-serif, system-ui, sans-serif" font-size="12" font-weight="700"
          text-anchor="middle">
          <text x="92" y="26" fill="#0b1220">2</text>
          <text x="124" y="26" fill="#0b1220">4</text>
          <text x="60" y="58" fill="#0b1220">8</text>
          <text x="92" y="58" fill="#0b1220">16</text>
          <text x="92" y="90" fill="#ffffff">32</text>
          <text x="124" y="90" fill="#ffffff">64</text>
          <text x="124" y="122" fill="#ffffff">128</text>
          <text x="156" y="122" fill="#04121a">2048</text>
        </g>
      </svg>
      <span class="mini-grid"></span>
    `;
  }
  if (art === 'minesweeper') {
    return `
      <svg class="minesweeper-card-art" viewBox="0 0 220 132" aria-hidden="true">
        <g fill="#1d2f4d" stroke="rgba(148,163,184,0.25)" stroke-width="1">
          <rect x="40" y="20" width="20" height="20" rx="4" />
          <rect x="64" y="20" width="20" height="20" rx="4" />
          <rect x="88" y="20" width="20" height="20" rx="4" />
          <rect x="112" y="20" width="20" height="20" rx="4" />
          <rect x="136" y="20" width="20" height="20" rx="4" />
          <rect x="160" y="20" width="20" height="20" rx="4" />
          <rect x="112" y="44" width="20" height="20" rx="4" />
          <rect x="160" y="44" width="20" height="20" rx="4" />
          <rect x="136" y="68" width="20" height="20" rx="4" />
          <rect x="40" y="92" width="20" height="20" rx="4" />
          <rect x="64" y="92" width="20" height="20" rx="4" />
          <rect x="136" y="92" width="20" height="20" rx="4" />
          <rect x="160" y="92" width="20" height="20" rx="4" />
        </g>
        <g fill="#08101e" stroke="rgba(148,163,184,0.14)" stroke-width="1">
          <rect x="40" y="44" width="20" height="20" rx="4" />
          <rect x="64" y="44" width="20" height="20" rx="4" />
          <rect x="88" y="44" width="20" height="20" rx="4" />
          <rect x="40" y="68" width="20" height="20" rx="4" />
          <rect x="64" y="68" width="20" height="20" rx="4" />
          <rect x="112" y="68" width="20" height="20" rx="4" />
          <rect x="88" y="92" width="20" height="20" rx="4" />
          <rect x="112" y="92" width="20" height="20" rx="4" />
        </g>
        <g font-family="ui-monospace, monospace" font-size="11" font-weight="700"
          text-anchor="middle">
          <text x="50" y="58" fill="#67e8f9">1</text>
          <text x="74" y="58" fill="#67e8f9">1</text>
          <text x="98" y="58" fill="#a3e635">2</text>
          <text x="74" y="82" fill="#67e8f9">1</text>
          <text x="122" y="82" fill="#67e8f9">1</text>
          <text x="98" y="106" fill="#67e8f9">1</text>
          <text x="122" y="106" fill="#67e8f9">1</text>
        </g>
        <rect x="136" y="44" width="20" height="20" rx="4" fill="rgba(244,114,182,0.18)"
          stroke="rgba(244,114,182,0.45)" stroke-width="1" />
        <path d="M145 50 V62" stroke="#f9a8d4" stroke-width="1.8" stroke-linecap="round" />
        <path d="M146 50 L157 54 L146 58 Z" fill="#f472b6" />
        <rect x="88" y="68" width="20" height="20" rx="4" fill="rgba(244,63,94,0.18)"
          stroke="rgba(244,63,94,0.42)" stroke-width="1" />
        <circle cx="98" cy="78" r="4.6" fill="#fb7185" />
        <g stroke="#fb7185" stroke-width="1.4" stroke-linecap="round">
          <path d="M98 70.5 V72M98 84 V85.5M90.5 78 H92M104 78 H105.5" />
        </g>
      </svg>
      <span class="mini-grid"></span>
    `;
  }
  if (art === 'zhen-sha') {
    return `
      <svg class="zhen-sha-card-art" viewBox="0 0 220 132" aria-hidden="true">
        <defs>
          <radialGradient id="zhen-sha-ink" cx="50%" cy="50%" r="50%">
            <stop offset="0" stop-color="#f6c453" stop-opacity="0.36" />
            <stop offset="0.55" stop-color="#b98a2b" stop-opacity="0.14" />
            <stop offset="1" stop-color="#08070a" stop-opacity="0" />
          </radialGradient>
          <linearGradient id="zhen-sha-staff" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stop-color="#8a5a12" />
            <stop offset="0.5" stop-color="#f6c453" />
            <stop offset="1" stop-color="#fff4c9" />
          </linearGradient>
        </defs>
        <circle cx="110" cy="66" r="56" fill="url(#zhen-sha-ink)" />
        <circle cx="110" cy="66" r="41" fill="#08070a" fill-opacity="0.72" />
        <circle cx="110" cy="66" r="41" fill="none" stroke="#f6c453" stroke-opacity="0.5"
          stroke-width="1.4" />
        <circle cx="110" cy="66" r="33" fill="none" stroke="#f6c453" stroke-opacity="0.22"
          stroke-width="1" stroke-dasharray="3 7" />
        <g fill="#08070a" fill-opacity="0.8">
          <ellipse cx="70" cy="40" rx="8" ry="4.4" transform="rotate(-24 70 40)" />
          <ellipse cx="152" cy="94" rx="9" ry="4.2" transform="rotate(-18 152 94)" />
          <circle cx="164" cy="30" r="2.6" />
          <circle cx="54" cy="94" r="2" />
        </g>
        <path d="M50 102 C84 88 130 74 168 32" fill="none" stroke="url(#zhen-sha-staff)"
          stroke-width="6" stroke-linecap="round" />
        <path d="M50 102 C84 88 130 74 168 32" fill="none" stroke="#fff6d6" stroke-width="1.5"
          stroke-linecap="round" stroke-opacity="0.85" />
        <circle cx="168" cy="32" r="5.5" fill="#f6c453" />
        <circle cx="168" cy="32" r="2.2" fill="#fff6d6" />
      </svg>
      <span class="mini-grid"></span>
    `;
  }
  if (art === 'breakout') {
    return `
      <svg class="breakout-card-art" viewBox="0 0 220 132" aria-hidden="true">
        <g fill="#22d3ee">
          <rect x="30" y="10" width="24" height="11" rx="3" />
          <rect x="60" y="10" width="24" height="11" rx="3" />
          <rect x="90" y="10" width="24" height="11" rx="3" />
          <rect x="120" y="10" width="24" height="11" rx="3" />
          <rect x="150" y="10" width="24" height="11" rx="3" />
        </g>
        <g fill="#60a5fa">
          <rect x="30" y="27" width="24" height="11" rx="3" />
          <rect x="60" y="27" width="24" height="11" rx="3" />
          <rect x="90" y="27" width="24" height="11" rx="3" />
          <rect x="120" y="27" width="24" height="11" rx="3" />
        </g>
        <g fill="#a78bfa">
          <rect x="30" y="44" width="24" height="11" rx="3" />
          <rect x="60" y="44" width="24" height="11" rx="3" />
          <rect x="90" y="44" width="24" height="11" rx="3" />
        </g>
        <g fill="#f472b6">
          <rect x="30" y="61" width="24" height="11" rx="3" />
          <rect x="60" y="61" width="24" height="11" rx="3" />
        </g>
        <rect x="76" y="112" width="68" height="9" rx="4.5" fill="#67e8f9" />
        <rect x="80" y="114" width="60" height="3" rx="1.5" fill="#e0f2fe" opacity="0.65" />
        <circle cx="150" cy="88" r="10" fill="#22d3ee" opacity="0.2" />
        <circle cx="150" cy="88" r="5" fill="#f8fafc" />
        <path d="M150 88 L184 54" fill="none" stroke="#67e8f9" stroke-width="1.5"
          stroke-dasharray="3 5" opacity="0.65" />
      </svg>
      <span class="mini-grid"></span>
    `;
  }
  return `
    <span class="mini-orb"></span>
    <span class="mini-grid"></span>
  `;
}

function engineLabel(engine: GameModule['meta']['engine']): string {
  switch (engine) {
    case 'canvas2d':
      return 'Canvas 2D';
    case 'three':
      return 'Three.js';
    case 'dom':
      return 'DOM / Canvas';
  }
}
