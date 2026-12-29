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
import {
  actionsMarkup,
  buttonMarkup,
  canvasTextAlternative,
  cardMarkup,
  requireDocument,
  resultLabel,
} from './page-shared';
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

/** A card the page can render: its game id is one of the six reportable games. */
interface ReportPageCard extends ReportCard {
  readonly gameId: ReportSummaryGameId;
}

/** Resolved page state, ready to render or showing why the link is unusable. */
type ReportPageState =
  | { readonly kind: 'ready'; readonly card: ReportPageCard }
  | {
      readonly kind: 'error';
      readonly reason: ReportPageErrorReason;
      readonly message: string;
    };

/** Options for {@link renderReportPage}. */
interface ReportPageRenderOptions {
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
}

/** The created page and the document title it asks the shell to display. */
interface RenderedReportPage {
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

function elementFromMarkup(doc: Document, markup: string): HTMLElement {
  const wrapper = doc.createElement('div');
  wrapper.innerHTML = markup;
  const element = wrapper.firstElementChild;
  if (element === null) {
    throw new Error('战报页面模板为空');
  }
  return element as HTMLElement;
}

function buildErrorElement(doc: Document, message: string): HTMLElement {
  const actions = actionsMarkup({
    className: 'report-page__actions',
    items: [
      buttonMarkup({
        content: '返回大厅',
        variant: 'primary',
        href: '#/',
        testId: 'report-home',
      }),
    ],
  });
  const content = `
    <p class="panel-kicker">REPORT · 战报</p>
    <h1 id="report-title">${REPORT_PAGE_ERROR_TITLE}</h1>
    <p class="report-page__error-detail">${escapeHtml(message)}</p>
    ${actions}
    <p class="report-page__meta">战报只读取链接本身，不会读取或修改你的存档。</p>
  `;
  return elementFromMarkup(
    doc,
    cardMarkup({
      content,
      tag: 'section',
      className: 'report-page report-page--error',
      ariaLabelledBy: 'report-title',
    }),
  );
}

function buildCardElement(doc: Document, card: ReportPageCard): HTMLElement {
  const actions = actionsMarkup({
    className: 'report-page__actions',
    items: [
      buttonMarkup({
        content: '再玩一局',
        variant: 'primary',
        href: gameHref(card.gameId),
        testId: 'report-play-again',
      }),
      buttonMarkup({
        content: '返回大厅',
        variant: 'ghost',
        href: '#/',
        testId: 'report-home',
      }),
    ],
  });
  const content = `
    <p class="panel-kicker">REPORT · 战报</p>
    <h1 id="report-title">${escapeHtml(card.gameTitle)}</h1>
    <p class="report-page__result">结果：<strong>${escapeHtml(resultLabel(card.result))}</strong></p>
    <figure class="report-page__card">
      <canvas class="report-page__canvas" role="img"
        width="${REPORT_CARD_WIDTH}" height="${REPORT_CARD_HEIGHT}"
        aria-label="${escapeHtml(canvasTextAlternative(card))}"></canvas>
    </figure>
    ${actions}
    <p class="report-page__meta">分享时间：${escapeHtml(card.timeLabel)}</p>
  `;
  return elementFromMarkup(
    doc,
    cardMarkup({
      content,
      tag: 'section',
      className: 'report-page',
      ariaLabelledBy: 'report-title',
    }),
  );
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
  return elementFromMarkup(
    doc,
    cardMarkup({
      content: `<p class="report-page__fallback-kicker">战报卡文字摘要</p><p class="report-page__fallback-summary">${escapeHtml(canvasTextAlternative(card))}</p>`,
      tag: 'div',
      className: 'report-page__fallback',
      testId: 'report-text-summary',
    }),
  );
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
  const doc = requireDocument(options.document, '战报页面');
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
