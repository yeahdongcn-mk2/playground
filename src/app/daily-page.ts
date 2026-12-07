/**
 * Daily round page (`#/daily`).
 *
 * The page answers three questions in one screen: which game today rotates to,
 * whether today's round has been played, and how many consecutive days the
 * player has checked in. An unplayed day shows the game name and one primary
 * "open today's round" call to action; a played day shows the saved score, the
 * streak and a "challenge a friend again" link built from the same round's
 * seed, start configuration and stored card. Corrupt storage already falls back
 * to an empty list in `share/daily-record.ts`, so the page simply shows the
 * unplayed state and stays playable.
 *
 * "Today" is always injected by the caller as a local `YYYY-MM-DD` date key:
 * this module never reads a clock, the network or global game state. It also
 * never installs `window.__playground`; mounting the round belongs to the game
 * route the call to action links to.
 *
 * The saved card reuses the shared {@link ReportCard} contract and the existing
 * {@link drawReportCard} canvas renderer, so the daily page never grows a second
 * battle-report card. Every saved card text reaches the DOM through
 * {@link escapeHtml}, and a stored card whose challenge link cannot be encoded
 * (for example a hand-edited game mismatch) falls back to a played page without
 * that link instead of breaking the page.
 */

import { escapeHtml } from '../core/dom';
import { createBrowserStorage, type StorageService } from '../core/storage';
import { findGame } from '../games/registry';
import {
  challengeHref,
  encodeChallengeLink,
} from '../share/challenge-link';
import { dailyPlanFor, type DailyGameId, type DailyPlan } from '../share/daily';
import {
  createDailyRecords,
  type DailyRecordEntry,
} from '../share/daily-record';
import {
  REPORT_CARD_HEIGHT,
  REPORT_CARD_WIDTH,
  type ReportCard,
} from '../share/report-card';
import { drawReportCard } from '../share/report-card-renderer';
import './daily-page.css';

/** Page heading; the shell appends its own suffix to {@link DAILY_PAGE_TITLE}. */
export const DAILY_PAGE_TITLE = '每日一局';

/** Visible result copy, matching the shared card and the report page. */
const RESULT_LABELS: Readonly<Record<ReportCard['result'], string>> = {
  won: '胜利',
  lost: '失败',
  ended: '结束',
};

/** Fallback game name when the registry no longer knows a daily game id. */
const GAME_TITLE_FALLBACK: Readonly<Record<DailyGameId, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
};

/** Options for {@link renderDailyPage}; every dependency can be injected. */
export interface DailyPageOptions {
  /**
   * The caller's local `YYYY-MM-DD` date key. The page never asks for the
   * current time itself, so a fixed date renders the same page in tests.
   */
  readonly today: string;
  /** Storage seam; defaults to browser storage. */
  readonly storage?: StorageService;
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
}

/** Today's round has not been played yet. */
export interface DailyUnplayedState {
  readonly kind: 'unplayed';
  readonly date: string;
  readonly gameId: DailyGameId;
  readonly gameTitle: string;
  /** Consecutive days ending yesterday (or today once it is played). */
  readonly streak: number;
  /** Canonical `#/games/<id>?daily=<date>` link. */
  readonly startHref: string;
}

/** Today's round has been played and its first saved card is shown. */
export interface DailyPlayedState {
  readonly kind: 'played';
  readonly date: string;
  readonly gameId: DailyGameId;
  readonly gameTitle: string;
  readonly card: ReportCard;
  /** Consecutive days ending today. */
  readonly streak: number;
  /** Challenge link built from today's plan and saved card; `null` if unencodable. */
  readonly challengeHref: string | null;
}

/** The injected date is not a real `YYYY-MM-DD` calendar day. */
export interface DailyInvalidState {
  readonly kind: 'invalid-date';
  readonly date: string;
  readonly message: string;
}

/** Resolved page state, ready to render. */
export type DailyPageState =
  | DailyUnplayedState
  | DailyPlayedState
  | DailyInvalidState;

/** The created page and the document title it asks the shell to display. */
export interface RenderedDailyPage {
  /** Page content, already containing exactly one `h1`. */
  readonly element: HTMLElement;
  /** Title without the `· Playground Arcade` suffix. */
  readonly title: string;
  /** Parsed state, including the values the page rendered from. */
  readonly state: DailyPageState;
  /**
   * Painted canvas on a played page. `null` on the other states and whenever
   * the card cannot be painted (for example without a 2D context): the page
   * still shows the saved numbers as readable text.
   */
  readonly canvas: HTMLCanvasElement | null;
}

function requireDocument(candidate?: Document): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  if (typeof document === 'undefined') {
    throw new Error('每日一局页面需要在浏览器文档中渲染');
  }
  return document;
}

/** A real game name from the registry, with a stable fallback per game id. */
function gameTitleFor(gameId: DailyGameId): string {
  return findGame(gameId)?.meta.title ?? GAME_TITLE_FALLBACK[gameId] ?? gameId;
}

/** The canonical daily start link for one game and date. */
export function dailyStartHref(gameId: DailyGameId, date: string): string {
  return `#/games/${gameId}?daily=${date}`;
}

/**
 * Text for the streak line.
 *
 * A played day always has a positive streak; an unplayed day with no run yet
 * gets an encouraging line instead of "连续 0 天".
 */
function streakText(streak: number): string {
  return streak > 0 ? `连续 ${streak} 天` : '今天开个头，明天就能连起来';
}

/**
 * Format one card number exactly as the shared renderer paints it.
 *
 * Keep in sync with `formatNumber` in `src/share/report-card-renderer.ts` and
 * `src/app/report-page.ts`.
 */
function formatNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  if (Number.isInteger(value)) {
    return `${value}`;
  }
  return `${Math.round(value * 1000) / 1000}`;
}

function resultLabel(value: ReportCard['result']): string {
  return RESULT_LABELS[value] ?? '结果未知';
}

/** Visible result and numbers for the saved card, escaped for a template. */
function scoreMarkup(card: ReportCard): string {
  const secondary = Array.isArray(card.secondaryNumbers)
    ? card.secondaryNumbers
    : [];
  const secondaryMarkup =
    secondary.length === 0
      ? ''
      : `<div class="daily-page__number">
          <dt>附加数字</dt>
          <dd>${secondary.map((value) => escapeHtml(formatNumber(value))).join('、')}</dd>
        </div>`;

  return `
    <p class="daily-page__result">结果：<strong data-testid="daily-result">${escapeHtml(
      resultLabel(card.result),
    )}</strong></p>
    <dl class="daily-page__numbers" data-testid="daily-numbers">
      <div class="daily-page__number">
        <dt>主数字</dt>
        <dd>${escapeHtml(formatNumber(card.primaryNumber))}</dd>
      </div>
      ${secondaryMarkup}
      <div class="daily-page__number">
        <dt>时间</dt>
        <dd>${escapeHtml(card.timeLabel)}</dd>
      </div>
    </dl>
  `;
}

/** Text alternative for the canvas, repeating every visible card value. */
function canvasTextAlternative(card: ReportCard): string {
  const secondary = Array.isArray(card.secondaryNumbers)
    ? card.secondaryNumbers
    : [];
  const secondaryText =
    secondary.length === 0
      ? ''
      : `，附加数字 ${secondary.map(formatNumber).join('、')}`;
  return [
    `${card.gameTitle}战报：结果${resultLabel(card.result)}`,
    `主数字 ${formatNumber(card.primaryNumber)}${secondaryText}`,
    `时间 ${card.timeLabel}`,
  ].join('，');
}

/**
 * Build the challenge link for the saved card, or `null` when it cannot be
 * encoded.
 *
 * `encodeChallengeLink` throws a `TypeError` for a card or config it cannot
 * validate, and a hand-edited record can pair a valid card with another game.
 * The page then keeps showing the saved score without the share link.
 */
function buildChallengeHref(
  plan: DailyPlan,
  card: ReportCard,
): string | null {
  try {
    const code = encodeChallengeLink({
      gameId: plan.gameId,
      seed: plan.seed,
      config: plan.config,
      card,
    });
    return challengeHref(plan.gameId, code);
  } catch {
    return null;
  }
}

function headerMarkup(): string {
  return `
    <header class="daily-page__header">
      <p class="panel-kicker">DAILY · 每日一局</p>
      <h1 id="daily-title">${escapeHtml(DAILY_PAGE_TITLE)}</h1>
      <p class="daily-page__intro">每天一款游戏，打一局就算打卡。今天的轮换由日期决定，成绩只保存在本机。</p>
    </header>
  `;
}

function todayMarkup(
  state: DailyUnplayedState | DailyPlayedState,
  bodyMarkup: string,
): string {
  return `
    <section class="daily-page__today" data-testid="daily-today"
      data-date="${escapeHtml(state.date)}" data-game-id="${escapeHtml(
        state.gameId,
      )}" aria-labelledby="daily-today-title">
      <p class="daily-page__date" data-testid="daily-date">今天 ·
        <time datetime="${escapeHtml(state.date)}">${escapeHtml(state.date)}</time>
      </p>
      <p class="daily-page__game-label">今天轮到</p>
      <h2 class="daily-page__game" id="daily-today-title" data-testid="daily-game">${escapeHtml(
        state.gameTitle,
      )}</h2>
      ${bodyMarkup}
    </section>
  `;
}

function actionsMarkup(primaryHref: string, primaryTestId: string): string {
  return `
    <div class="daily-page__actions">
      <a class="button button--primary daily-page__cta" href="${escapeHtml(
        primaryHref,
      )}" data-testid="${primaryTestId}">开打今天这一局</a>
      <a class="button button--ghost" href="#/" data-testid="daily-home">返回大厅</a>
    </div>
  `;
}

function unplayedMarkup(state: DailyUnplayedState): string {
  const status = `
      <div class="daily-page__status daily-page__status--unplayed" data-testid="daily-unplayed">
        <p class="daily-page__status-title">今天还没打</p>
        <p class="daily-page__streak" data-testid="daily-streak">${escapeHtml(
          streakText(state.streak),
        )}</p>
        <p class="daily-page__hint">打一局今天的 ${escapeHtml(
          state.gameTitle,
        )} 就算打卡。</p>
        ${actionsMarkup(state.startHref, 'daily-start')}
      </div>
  `;
  return `${headerMarkup()}${todayMarkup(state, status)}`;
}

function playedMarkup(state: DailyPlayedState): string {
  const challenge =
    state.challengeHref === null
      ? ''
      : `<a class="button button--primary daily-page__cta" href="${escapeHtml(
          state.challengeHref,
        )}" data-testid="daily-challenge">再去挑战朋友</a>`;

  const status = `
      <div class="daily-page__status daily-page__status--played"
        data-testid="daily-played" data-game-id="${escapeHtml(state.gameId)}">
        <p class="daily-page__status-title">今天已打</p>
        <p class="daily-page__streak" data-testid="daily-streak">连续 ${state.streak} 天</p>
        ${scoreMarkup(state.card)}
        <figure class="daily-page__card">
          <canvas class="daily-page__canvas" role="img"
            width="${REPORT_CARD_WIDTH}" height="${REPORT_CARD_HEIGHT}"
            aria-label="${escapeHtml(canvasTextAlternative(state.card))}"></canvas>
        </figure>
        <div class="daily-page__actions">
          ${challenge}
          <a class="button button--ghost" href="#/" data-testid="daily-home">返回大厅</a>
        </div>
      </div>
  `;
  return `${headerMarkup()}${todayMarkup(state, status)}`;
}

function invalidMarkup(state: DailyInvalidState): string {
  return `
    ${headerMarkup()}
    <div class="daily-page__empty" data-testid="daily-invalid" role="status">
      <p class="daily-page__empty-title">今天的日期不可用</p>
      <p class="daily-page__empty-text">${escapeHtml(state.message)}</p>
      <a class="button button--ghost" href="#/" data-testid="daily-home">返回大厅</a>
    </div>
  `;
}

function buildElement(doc: Document, markup: string): HTMLElement {
  const section = doc.createElement('section');
  section.className = 'daily-page';
  section.setAttribute('aria-labelledby', 'daily-title');
  section.setAttribute('data-testid', 'daily-page');
  section.innerHTML = markup;
  return section;
}

/**
 * Paint the shared report card on the page canvas.
 *
 * A missing 2D context or a renderer failure is a capability problem, not a
 * data problem: the canvas is replaced by a short note and the already visible
 * numbers stay readable. The function never throws.
 */
function paintCard(
  element: HTMLElement,
  card: ReportCard,
  doc: Document,
): HTMLCanvasElement | null {
  const canvas = element.querySelector<HTMLCanvasElement>(
    '.daily-page__canvas',
  );
  if (canvas === null) {
    return null;
  }
  try {
    drawReportCard(canvas, card);
    return canvas;
  } catch (error) {
    console.warn(
      'Failed to paint the daily report card; keeping the text summary',
      error,
    );
    const fallback = doc.createElement('p');
    fallback.className = 'daily-page__fallback';
    fallback.dataset.testid = 'daily-card-fallback';
    fallback.textContent = '战报卡暂时无法绘制，上面的数字就是今天的成绩。';
    canvas.replaceWith(fallback);
    return null;
  }
}

/**
 * Read today's record and streak from the injected storage.
 *
 * `daily-record.ts` already treats corrupt or unavailable storage as an empty
 * list, so the page only has to keep the empty state playable.
 */
function readToday(
  storage: StorageService,
  today: string,
): { readonly entry: DailyRecordEntry | null; readonly streak: number } {
  const records = createDailyRecords(storage);
  return { entry: records.find(today), streak: records.streak(today) };
}

/**
 * Render the daily page into a detached element.
 *
 * The caller injects today's date key and (optionally) the storage seam; the
 * page derives the game from `dailyPlanFor`, the saved card from
 * `DailyRecords.find` and the streak from `DailyRecords.streak`. It never
 * reads a clock, so the same inputs always produce the same page.
 */
export function renderDailyPage(
  options: DailyPageOptions,
): RenderedDailyPage {
  const doc = requireDocument(options.document);
  const plan = dailyPlanFor(options.today);

  if (!plan.ok) {
    const state: DailyInvalidState = {
      kind: 'invalid-date',
      date: options.today,
      message: plan.message,
    };
    return {
      element: buildElement(doc, invalidMarkup(state)),
      title: DAILY_PAGE_TITLE,
      state,
      canvas: null,
    };
  }

  const gameTitle = gameTitleFor(plan.gameId);
  const storage = options.storage ?? createBrowserStorage();
  const { entry, streak } = readToday(storage, plan.date);

  if (entry === null) {
    const state: DailyUnplayedState = {
      kind: 'unplayed',
      date: plan.date,
      gameId: plan.gameId,
      gameTitle,
      streak,
      startHref: dailyStartHref(plan.gameId, plan.date),
    };
    return {
      element: buildElement(doc, unplayedMarkup(state)),
      title: DAILY_PAGE_TITLE,
      state,
      canvas: null,
    };
  }

  const state: DailyPlayedState = {
    kind: 'played',
    date: plan.date,
    gameId: plan.gameId,
    gameTitle,
    card: entry.card,
    streak,
    challengeHref: buildChallengeHref(plan, entry.card),
  };
  const element = buildElement(doc, playedMarkup(state));
  return {
    element,
    title: DAILY_PAGE_TITLE,
    state,
    canvas: paintCard(element, state.card, doc),
  };
}
