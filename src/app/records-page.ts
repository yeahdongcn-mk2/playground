/**
 * Read-only records page (`#/records`).
 *
 * The page lists the local report history ("战绩册"), newest save first. Every
 * row shows the saved card's title, Chinese result label, its primary and
 * supporting numbers and the caller-formatted time label, and links to the
 * existing read-only report deep link (`#/report/<game>/<code>`) built from the
 * shared codec. With no records it shows an empty state and a way back to the
 * hub; clearing the history removes only the report-history key and repaints
 * the same page in place.
 *
 * The page is deliberately lazy: `src/app/app.ts` imports it only for the
 * `#/records` route, so the history list and its CSS stay out of the eagerly
 * loaded shell chunk. It reads the injected history (a `ReportHistory` by
 * default) and nothing else: no clock beyond constructing that history, no
 * game mount, no high-score or last-played key.
 *
 * Stored cards are untrusted input. Every card text reaches the DOM through
 * {@link escapeHtml}, and a card whose game is unknown or whose link cannot be
 * encoded becomes a non-clickable row with a hub link instead of throwing.
 */

import { escapeHtml } from '../core/dom';
import { createBrowserStorage, type StorageService } from '../core/storage';
import type { ReportCard } from '../share/report-card';
import {
  createReportHistory,
  type ReportHistory,
  type ReportHistoryClock,
  type ReportHistoryEntry,
} from '../share/report-history';
import { encodeReportLink, reportHref } from '../share/report-link';
import { REPORT_SUMMARY_GAME_IDS } from '../share/report-summary';
import './records-page.css';

/** Page heading; the shell appends its own suffix to {@link RenderedRecordsPage.title}. */
export const RECORDS_PAGE_TITLE = '战绩册';

/** Visible result copy, matching the shared card and the report page. */
const RESULT_LABELS: Readonly<Record<ReportCard['result'], string>> = {
  won: '胜利',
  lost: '失败',
  ended: '结束',
};

/** Games that can render a report deep link (the blank example has no result). */
const REPORTABLE_GAMES: ReadonlySet<string> = new Set(REPORT_SUMMARY_GAME_IDS);

/**
 * Data seam the page needs; a real {@link ReportHistory} satisfies it.
 *
 * Narrowing to the two public methods keeps the page independent of how the
 * history is stored and lets unit tests inject a deterministic list.
 */
export type RecordsHistory = Pick<ReportHistory, 'list' | 'clear'>;

/** Options for {@link renderRecordsPage}; every dependency can be injected. */
export interface RecordsPageOptions {
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
  /** History to read and clear. Defaults to a browser-backed one. */
  readonly history?: RecordsHistory;
  /** Storage seam used only when `history` is omitted. */
  readonly storage?: StorageService;
  /** Clock seam used only when the default history is constructed. */
  readonly now?: ReportHistoryClock;
}

/** The created page and the document title it asks the shell to display. */
export interface RenderedRecordsPage {
  /** Page content, already containing exactly one `h1`. */
  readonly element: HTMLElement;
  /** Title without the `· Playground Arcade` suffix. */
  readonly title: string;
}

/** Visible data of one row, already escaped for an HTML template. */
interface EntryContent {
  readonly title: string;
  readonly result: string;
  readonly numbers: string;
  readonly time: string;
}

function requireDocument(candidate?: Document): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  if (typeof document === 'undefined') {
    throw new Error('战绩册页面需要在浏览器文档中渲染');
  }
  return document;
}

function isFiniteTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * True when a history entry can be rendered without touching invalid values.
 *
 * `ReportHistory.list()` already returns validated entries, but the page is
 * also fed by an injectable seam, so a stale or hostile implementation must not
 * be able to throw through it.
 */
function isRenderableEntry(value: unknown): value is ReportHistoryEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as { readonly at?: unknown; readonly card?: unknown };
  return (
    isFiniteTime(entry.at) &&
    typeof entry.card === 'object' &&
    entry.card !== null
  );
}

/** Read the injected history newest-first, falling back to an empty list. */
function sortedEntries(history: RecordsHistory): ReportHistoryEntry[] {
  let raw: readonly unknown[];
  try {
    raw = history.list();
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) {
    return [];
  }
  return [...raw].filter(isRenderableEntry).sort((left, right) => right.at - left.at);
}

/**
 * Format one card number exactly as the shared renderer paints it.
 *
 * Keep in sync with `displayNumber` in `src/app/report-page.ts` and
 * `formatNumber` in `src/share/report-card-renderer.ts`.
 */
function formatNumber(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '0';
  }
  if (Number.isInteger(value)) {
    return `${value}`;
  }
  return `${Math.round(value * 1000) / 1000}`;
}

function safeText(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function resultLabel(value: unknown): string {
  const labels: Readonly<Record<string, string>> = RESULT_LABELS;
  return labels[String(value)] ?? '结果未知';
}

/**
 * Build the deep link for one saved card, or `null` when it cannot be built.
 *
 * `encodeReportLink` throws a `TypeError` for a card it cannot validate
 * (including the `unknown` game id), and a game outside the six report-summary
 * games would only reach the report page's "unsupported game" error. Both fall
 * back to the non-clickable row instead of breaking the whole page.
 */
function reportHrefForEntry(entry: ReportHistoryEntry): string | null {
  try {
    const { card } = entry;
    if (!REPORTABLE_GAMES.has(card.gameId)) {
      return null;
    }
    return reportHref(card.gameId, encodeReportLink(card));
  } catch {
    return null;
  }
}

function numbersMarkup(card: ReportCard): string {
  const primary = `<span class="records-page__number"><span class="records-page__number-label">主数字</span><strong>${escapeHtml(
    formatNumber(card.primaryNumber),
  )}</strong></span>`;
  const secondary = Array.isArray(card.secondaryNumbers)
    ? card.secondaryNumbers
    : [];
  if (secondary.length === 0) {
    return primary;
  }
  const values = secondary.map((value) => escapeHtml(formatNumber(value))).join('、');
  return `${primary}<span class="records-page__number"><span class="records-page__number-label">附加数字</span><span>${values}</span></span>`;
}

/** Escape every stored string once, before it is interpolated into a template. */
function entryContent(entry: ReportHistoryEntry): EntryContent {
  const { card } = entry;
  return {
    title: escapeHtml(safeText(card.gameTitle, '未知游戏')),
    result: escapeHtml(resultLabel(card.result)),
    numbers: numbersMarkup(card),
    time: escapeHtml(safeText(card.timeLabel, '时间未知')),
  };
}

function entryMainMarkup(content: EntryContent): string {
  return `<span class="records-page__entry-content">
    <span class="records-page__entry-main">
      <span class="records-page__title">${content.title}</span>
      <span class="records-page__result">${content.result}</span>
    </span>
    <span class="records-page__numbers">${content.numbers}</span>
    <span class="records-page__time">${content.time}</span>
  </span>`;
}

/** One non-clickable row for an unknown game or an unencodable saved card. */
function unavailableMarkup(content: EntryContent | null): string {
  const body =
    content === null
      ? '<span class="records-page__title">这条战绩无法显示。</span>'
      : entryMainMarkup(content);
  return `<li class="records-page__item">
    <div class="records-page__entry records-page__entry--unavailable" data-testid="records-entry" aria-disabled="true">
      ${body}
      <span class="records-page__unavailable">这条战绩无法生成战报链接，<a class="records-page__home-inline" href="#/">返回大厅</a>。</span>
    </div>
  </li>`;
}

function entryMarkup(entry: ReportHistoryEntry): string {
  let content: EntryContent;
  let href: string | null;
  try {
    content = entryContent(entry);
    href = reportHrefForEntry(entry);
  } catch {
    return unavailableMarkup(null);
  }

  if (href === null) {
    return unavailableMarkup(content);
  }

  const gameId = escapeHtml(safeText(entry.card.gameId, 'unknown'));
  return `<li class="records-page__item">
    <a class="records-page__entry" href="${escapeHtml(href)}" data-testid="records-entry" data-game-id="${gameId}">
      ${entryMainMarkup(content)}
      <span class="records-page__open" aria-hidden="true">查看战报 →</span>
    </a>
  </li>`;
}

function emptyMarkup(): string {
  return `<div class="records-page__empty" data-testid="records-empty" tabindex="-1">
    <p class="records-page__empty-title">还没有战绩</p>
    <p class="records-page__empty-text">玩完一局后，战报会自动保存在本机，方便随时回看。</p>
    <a class="button button--primary" href="#/" data-testid="records-home">返回大厅</a>
  </div>`;
}

function listMarkup(entries: readonly ReportHistoryEntry[]): string {
  return `<ul class="records-page__list" data-testid="records-list">
    ${entries.map(entryMarkup).join('')}
  </ul>
  <div class="records-page__actions">
    <a class="button button--ghost" href="#/" data-testid="records-home">返回大厅</a>
    <button class="button button--ghost" type="button" data-testid="records-clear">清空战绩</button>
  </div>`;
}

/**
 * Paint the current history into the page body and, when it is non-empty,
 * bind the clear button.
 *
 * Clearing calls only `history.clear()` (never a raw storage reset), then
 * repaints the same body: the page stays mounted and every unrelated stored
 * key, such as a best time or the last-played entry, is left alone. Focus moves
 * to the empty state so a keyboard user is not left on a removed button.
 */
function paintBody(
  body: HTMLElement,
  history: RecordsHistory,
  focusEmpty: boolean,
): void {
  const entries = sortedEntries(history);
  if (entries.length === 0) {
    body.innerHTML = emptyMarkup();
    if (focusEmpty) {
      body
        .querySelector<HTMLElement>('[data-testid="records-empty"]')
        ?.focus({ preventScroll: true });
    }
    return;
  }

  body.innerHTML = listMarkup(entries);
  body
    .querySelector<HTMLButtonElement>('[data-testid="records-clear"]')
    ?.addEventListener('click', () => {
      try {
        history.clear();
      } catch {
        // A throwing history seam must not break the page; repaint below sees
        // whatever the history still returns.
      }
      paintBody(body, history, true);
    });
}

/**
 * Render the records page into a detached element.
 *
 * The returned `element` already contains exactly one `h1`; the caller mounts
 * it and uses `title` as the page title. Clearing the history repaints the same
 * element in place, so no shell re-route is needed.
 */
export function renderRecordsPage(
  options: RecordsPageOptions = {},
): RenderedRecordsPage {
  const doc = requireDocument(options.document);
  const history =
    options.history ??
    createReportHistory(
      options.storage ?? createBrowserStorage(),
      options.now ?? null,
    );

  const section = doc.createElement('section');
  section.className = 'records-page';
  section.setAttribute('aria-labelledby', 'records-title');
  section.setAttribute('data-testid', 'records-page');
  section.innerHTML = `
    <header class="records-page__header">
      <p class="panel-kicker">ARCHIVE · 战绩册</p>
      <h1 id="records-title">${RECORDS_PAGE_TITLE}</h1>
      <p class="records-page__intro">最近保存的战绩，最新在前。点一条即可重看战报。</p>
    </header>
    <div class="records-page__body" data-testid="records-body"></div>
  `;

  const body = section.querySelector<HTMLElement>('[data-testid="records-body"]');
  if (body === null) {
    throw new Error('战绩册页面缺少内容容器');
  }
  paintBody(body, history, false);

  return { element: section, title: RECORDS_PAGE_TITLE };
}
