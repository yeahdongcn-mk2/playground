/**
 * Read-only report deep-link page (`#/report/<game>/<code>`).
 *
 * The page is the only place that turns a shared share code back into a card.
 * It parses the route with {@link parseReportRoute}, decodes the code with
 * {@link decodeReportLink} and paints the shared {@link drawReportCard} on the
 * page canvas, so the browser renders the same 1080 x 1440 card the game
 * exported without mounting a game or reading any stored state.
 *
 * The page is deliberately lazy: `src/app/app.ts` imports it only when the hash
 * is a report deep link, keeping the card renderer and the page code out of the
 * eagerly loaded shell bundle. It reads the URL it is given and nothing else: no
 * clock, no storage, no high score and no save. Every malformed or hostile link
 * becomes a Chinese error state instead of an exception, and the route's game id
 * must both match the decoded card and belong to the six reportable games (the
 * `blank` example has no result to report).
 */

import { escapeHtml } from '../core/dom';
import {
  REPORT_CARD_HEIGHT,
  REPORT_CARD_WIDTH,
  type ReportCard,
} from '../share/report-card';
import { drawReportCard } from '../share/report-card-renderer';
import type { ReportLinkErrorCode } from '../share/report-link';
import { decodeReportLink } from '../share/report-link';
import { REPORT_SUMMARY_GAME_IDS } from '../share/report-summary';
import { gameHref, parseReportRoute } from './router';

/** One of the six games that publish a report summary. */
type ReportSummaryGameId = (typeof REPORT_SUMMARY_GAME_IDS)[number];

/** Heading of every error state; a page always has exactly one `h1`. */
export const REPORT_PAGE_ERROR_TITLE = '战报链接不可用';

/** Machine reason behind the error state, used by tests and diagnostics. */
export type ReportPageErrorReason =
  | 'invalid-route'
  | 'unreadable-link'
  | 'game-mismatch'
  | 'unsupported-game';

/** Fixed Chinese copy per codec error; no decoded input is echoed back. */
const LINK_ERROR_MESSAGES: Readonly<Record<ReportLinkErrorCode, string>> = {
  'not-a-string': '战报链接内容无法读取。',
  empty: '战报链接为空，无法打开。',
  'too-long': '战报链接过长，无法打开。',
  'invalid-base64url': '战报链接已损坏或包含非法字符。',
  'invalid-utf8': '战报链接编码无法识别。',
  'invalid-json': '战报链接内容不是合法的战报数据。',
  'invalid-payload': '战报链接内容不完整。',
  'unsupported-version': '战报链接版本不受支持。',
  'unknown-game': '战报链接中的游戏暂不支持战报。',
  'invalid-field': '战报链接内容不完整或格式有误。',
};

/** Visible result copy, matching the three shared card outcomes. */
const RESULT_LABELS: Readonly<Record<ReportCard['result'], string>> = {
  won: '胜利',
  lost: '失败',
  ended: '结束',
};

/** A card the page can render: its game id is one of the six reportable games. */
export interface ReportPageCard extends ReportCard {
  readonly gameId: ReportSummaryGameId;
}

/** Resolved page state, ready to render or showing why the link is unusable. */
export type ReportPageState =
  | { readonly kind: 'ready'; readonly card: ReportPageCard }
  | {
      readonly kind: 'error';
      readonly reason: ReportPageErrorReason;
      readonly message: string;
    };

/** Options for {@link renderReportPage}. */
export interface ReportPageRenderOptions {
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
}

/** The created page and the document title it asks the shell to display. */
export interface RenderedReportPage {
  /** Page content, already containing exactly one `h1`. */
  readonly element: HTMLElement;
  /** Title without the `· Playground Arcade` suffix. */
  readonly title: string;
  /** Parsed state; `error` means the canvas is absent. */
  readonly state: ReportPageState;
  /**
   * Painted canvas on a ready page. `null` on an error page and whenever the
   * card cannot be painted (for example because the browser cannot create a
   * 2D context): the page then shows the visible text summary instead of the
   * card pixels.
   */
  readonly canvas: HTMLCanvasElement | null;
}

function isReportSummaryGameId(value: string): value is ReportSummaryGameId {
  return (REPORT_SUMMARY_GAME_IDS as readonly string[]).includes(value);
}

function requireDocument(candidate?: Document): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  if (typeof document === 'undefined') {
    throw new Error('战报页面需要在浏览器文档中渲染');
  }
  return document;
}

/**
 * Resolve one hash into a card or a Chinese error state without throwing.
 *
 * The route game id must equal the decoded card's game id and both must name a
 * reportable game, so a link cannot render one game's numbers under another
 * game's title, and the blank example never gets a report card.
 */
export function resolveReportPageState(hash: string): ReportPageState {
  const route = parseReportRoute(hash);
  if (route === null) {
    return {
      kind: 'error',
      reason: 'invalid-route',
      message: '战报链接格式不正确，请确认链接完整。',
    };
  }

  const decoded = decodeReportLink(route.code);
  if (!decoded.ok) {
    return {
      kind: 'error',
      reason: 'unreadable-link',
      message: LINK_ERROR_MESSAGES[decoded.code],
    };
  }

  const card = decoded.card;
  if (card.gameId !== route.gameId) {
    return {
      kind: 'error',
      reason: 'game-mismatch',
      message: '战报链接与页面中的游戏不一致。',
    };
  }
  if (!isReportSummaryGameId(card.gameId)) {
    return {
      kind: 'error',
      reason: 'unsupported-game',
      message: '战报链接中的游戏暂不支持战报。',
    };
  }

  // Re-state the narrowed game id so the object keeps the ReportPageCard type.
  return { kind: 'ready', card: { ...card, gameId: card.gameId } };
}

/**
 * Format one card number exactly as the shared renderer paints it.
 *
 * The renderer rounds fractions to at most three decimals, so the text
 * alternative must say the same value a sighted reader sees instead of echoing
 * the raw JSON float. Keep in sync with `formatNumber` in
 * src/share/report-card-renderer.ts.
 */
function displayNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  if (Number.isInteger(value)) {
    return `${value}`;
  }
  return `${Math.round(value * 1000) / 1000}`;
}

/**
 * Text alternative for the visual card; it repeats every visible summary value,
 * including the up-to-three supporting numbers that otherwise exist only in
 * the canvas pixels.
 */
function canvasTextAlternative(card: ReportPageCard): string {
  const secondary =
    card.secondaryNumbers.length === 0
      ? ''
      : `，附加数字 ${card.secondaryNumbers.map(displayNumber).join('、')}`;
  return [
    `${card.gameTitle}战报：结果${RESULT_LABELS[card.result]}`,
    `主数字 ${displayNumber(card.primaryNumber)}${secondary}`,
    `时间 ${card.timeLabel}`,
  ].join('，');
}

function buildErrorElement(doc: Document, message: string): HTMLElement {
  const section = doc.createElement('section');
  section.className = 'report-page report-page--error';
  section.setAttribute('aria-labelledby', 'report-title');
  section.innerHTML = `
    <p class="panel-kicker">REPORT · 战报</p>
    <h1 id="report-title">${REPORT_PAGE_ERROR_TITLE}</h1>
    <p class="report-page__error-detail">${escapeHtml(message)}</p>
    <div class="report-page__actions">
      <a class="button button--primary" href="#/" data-testid="report-home">返回大厅</a>
    </div>
    <p class="report-page__meta">战报只读取链接本身，不会读取或修改你的存档。</p>
  `;
  return section;
}

function buildCardElement(doc: Document, card: ReportPageCard): HTMLElement {
  const section = doc.createElement('section');
  section.className = 'report-page';
  section.setAttribute('aria-labelledby', 'report-title');
  section.innerHTML = `
    <p class="panel-kicker">REPORT · 战报</p>
    <h1 id="report-title">${escapeHtml(card.gameTitle)}</h1>
    <p class="report-page__result">结果：<strong>${escapeHtml(RESULT_LABELS[card.result])}</strong></p>
    <figure class="report-page__card">
      <canvas class="report-page__canvas" role="img"
        width="${REPORT_CARD_WIDTH}" height="${REPORT_CARD_HEIGHT}"
        aria-label="${escapeHtml(canvasTextAlternative(card))}"></canvas>
    </figure>
    <div class="report-page__actions">
      <a class="button button--primary" href="${gameHref(card.gameId)}" data-testid="report-play-again">再玩一局</a>
      <a class="button button--ghost" href="#/" data-testid="report-home">返回大厅</a>
    </div>
    <p class="report-page__meta">分享时间：${escapeHtml(card.timeLabel)}</p>
  `;
  return section;
}

/**
 * Visible text summary used when the card cannot be painted.
 *
 * It reuses {@link canvasTextAlternative} so the fallback, the canvas
 * `aria-label` and a painted card all state the same primary number,
 * supporting numbers and time. The page keeps the title, result and both CTAs;
 * only the card pixels are replaced by readable text, so a broken canvas never
 * becomes a network-error page. The caller decides that a paint failure is a
 * capability or renderer problem rather than a link or network error.
 */
function buildCardFallback(doc: Document, card: ReportPageCard): HTMLElement {
  const fallback = doc.createElement('div');
  fallback.className = 'report-page__fallback';
  fallback.setAttribute('data-testid', 'report-text-summary');

  const kicker = doc.createElement('p');
  kicker.className = 'report-page__fallback-kicker';
  kicker.textContent = '战报卡文字摘要';

  const summary = doc.createElement('p');
  summary.className = 'report-page__fallback-summary';
  summary.textContent = canvasTextAlternative(card);

  fallback.append(kicker, summary);
  return fallback;
}

/**
 * Render one report deep link into a detached page element.
 *
 * A ready link paints the shared card on a 1080 x 1440 backing canvas (CSS
 * scales it to the container) and exposes the game title, the result and the
 * two calls to action. If painting the card fails (for example because the
 * browser cannot create a 2D context), the card is replaced by the visible text
 * summary instead of throwing or showing a network error. A malformed link
 * renders the error state and no canvas.
 */
export function renderReportPage(
  hash: string,
  options: ReportPageRenderOptions = {},
): RenderedReportPage {
  const doc = requireDocument(options.document);
  const state = resolveReportPageState(hash);

  if (state.kind === 'error') {
    return {
      element: buildErrorElement(doc, state.message),
      title: REPORT_PAGE_ERROR_TITLE,
      state,
      canvas: null,
    };
  }

  const element = buildCardElement(doc, state.card);
  const canvas = element.querySelector<HTMLCanvasElement>('.report-page__canvas');
  if (canvas === null) {
    throw new Error('战报页面缺少 canvas 容器');
  }

  let painted: HTMLCanvasElement | null = canvas;
  try {
    drawReportCard(canvas, state.card);
  } catch (error) {
    // A paint failure (for example a missing 2D context) is a capability or
    // renderer problem, not a link or network error: keep the page and expose
    // the same values as readable text.
    console.warn('Failed to paint the report card; showing the text summary', error);
    canvas.replaceWith(buildCardFallback(doc, state.card));
    painted = null;
  }

  return {
    element,
    title: `${state.card.gameTitle} 战报`,
    state,
    canvas: painted,
  };
}
