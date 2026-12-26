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
 * The same action area also owns「导出存档」: it calls the existing
 * {@link downloadSaveFile} wiring in `src/app/save-export.ts`, never duplicates
 * the save-file validation and only reads storage. The button is disabled with
 * a visible, described reason whenever {@link probeSaveStorage} cannot read the
 * injected raw `localStorage`-shaped seam, and the outcome is announced through
 * a `role="status"` region (success) or `role="alert"` region (failure). A
 * failure alert is the user-facing Chinese copy from
 * {@link saveExportFailureMessage}; the `reason` on a failed export stays the
 * developer-facing detail and is never painted. An export never writes storage,
 * changes the route or touches the records list.
 *
 * The action area also owns「导入存档」: a hidden file input with
 * `accept=".json,application/json"` feeds the first selected file to
 * `src/app/save-import.ts`, which validates it with the shared save contract,
 * asks for confirmation and replaces the whole `playground:v1:` namespace. The
 * page never re-implements a rule and never writes storage itself: a rejected
 * file lands in an import-specific `role="alert"` with the module's own reason,
 * a cancel or Escape leaves storage untouched, and a confirmed import repaints
 * the body through the same history seam before announcing the written key
 * count in an import-specific `role="status"`. The two import live regions are
 * mounted outside the repainted content, so the success count is announced from
 * a region that already existed, and focus returns to the freshly painted
 * import button while the page is still in the document. An optional
 * `AbortSignal` is passed through to the confirmation layer so leaving the
 * route can cancel an open import. The import seam and clock are injectable so
 * jsdom unit tests can drive both without a real file picker.
 *
 * The page also always renders a「本机最高分」section (empty or non-empty
 * history) with the four local games × three difficulties. Every value comes
 * from the shared {@link readBestScores} contract over the injected
 * {@link StorageService}: the normal tier keeps its legacy-key fallback and
 * `max`, and missing, invalid or negative stored values paint as `0`. Each
 * value carries the stable `records-best-<gameId>-<difficulty>` test id and
 * readable Chinese game/tier labels. Rendering and clearing never write a
 * best-score key, and a confirmed import repaint re-reads the section so it
 * shows the imported scores immediately. The action area is painted before the
 * best-scores board and the list / empty state so the export / import CTAs stay
 * inside the initial 320 x 640 viewport.
 *
 * The page is deliberately lazy: `src/app/app.ts` imports it only for the
 * `#/records` route, so the history list and its CSS stay out of the eagerly
 * loaded shell chunk. It reads the injected history (a `ReportHistory` by
 * default) and the injected storage for best scores: no clock beyond
 * constructing that history or an import confirmation, no game mount, no
 * network request and no last-played key.
 *
 * Stored cards are untrusted input. Every card text reaches the DOM through
 * {@link escapeHtml}, and a card whose game is unknown or whose link cannot be
 * encoded becomes a non-clickable row with a hub link instead of throwing.
 */

import { escapeHtml } from '../core/dom';
import { createBrowserStorage, type StorageService } from '../core/storage';
import {
  BEST_SCORE_GAME_IDS,
  readBestScores,
  type BestScoreGameId,
} from '../share/best-scores';
import {
  DIFFICULTY_LABELS,
  DIFFICULTY_TIERS,
} from '../share/difficulty';
import type { ReportCard } from '../share/report-card';
import {
  createReportHistory,
  type ReportHistory,
  type ReportHistoryClock,
  type ReportHistoryEntry,
} from '../share/report-history';
import { encodeReportLink, reportHref } from '../share/report-link';
import { REPORT_SUMMARY_GAME_IDS } from '../share/report-summary';
import type { SaveFileStorage } from '../share/save-file';
import { saveExportFailureMessage } from './save-export-messages';
import {
  downloadSaveFile,
  probeSaveStorage,
  type SaveExportOptions,
  type SaveExportResult,
  type SaveStorageProbe,
} from './save-export';
import {
  importSaveFile,
  type SaveImportFile,
  type SaveImportOptions,
  type SaveImportResult,
} from './save-import';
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
 * Chinese display title for each game in the best-scores section.
 *
 * Kept local to the page like the achievements wall: this is a presentation
 * choice, so the shared best-score contract does not grow a display field.
 */
const BEST_SCORE_GAME_TITLES: Readonly<Record<BestScoreGameId, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
};

/**
 * Data seam the page needs; a real {@link ReportHistory} satisfies it.
 *
 * Narrowing to the two public methods keeps the page independent of how the
 * history is stored and lets unit tests inject a deterministic list.
 */
export type RecordsHistory = Pick<ReportHistory, 'list' | 'clear'>;

/** Export seam; the real one is {@link downloadSaveFile}. */
export type RecordsSaveExporter = (
  storage: SaveFileStorage | null,
  options?: SaveExportOptions,
) => SaveExportResult;

/** Import seam; the real one is {@link importSaveFile}. */
export type RecordsSaveImporter = (
  file: SaveImportFile | null,
  options: SaveImportOptions,
) => Promise<SaveImportResult>;

/** Options for {@link renderRecordsPage}; every dependency can be injected. */
export interface RecordsPageOptions {
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
  /** History to read and clear. Defaults to a browser-backed one. */
  readonly history?: RecordsHistory;
  /**
   * Namespaced storage seam.
   *
   * Read-only for the always-rendered「本机最高分」section on every paint, even
   * when `history` is injected, and the backing store of the default history
   * when `history` is omitted.
   */
  readonly storage?: StorageService;
  /** Clock seam used only when the default history is constructed. */
  readonly now?: ReportHistoryClock;
  /**
   * Raw `localStorage`-shaped seam for「导出存档」.
   *
   * This is the `SaveFileStorage` surface {@link probeSaveStorage} and
   * {@link downloadSaveFile} need, not the namespaced {@link StorageService}.
   * Omitted, the ambient `localStorage` is probed safely; `null` marks storage
   * unavailable explicitly.
   */
  readonly saveStorage?: SaveFileStorage | null;
  /** Export seam; defaults to {@link downloadSaveFile}. */
  readonly exportSave?: RecordsSaveExporter;
  /**
   * Document that receives the synthetic download anchor.
   *
   * Defaults to the page's own document; `null` simulates a DOM without
   * download support.
   */
  readonly exportDocument?: Document | null;
  /** Object-URL factory for the export; defaults to the browser global. */
  readonly createObjectURL?: ((blob: Blob) => string) | null;
  /** Object-URL release for the export; defaults to the browser global. */
  readonly revokeObjectURL?: ((url: string) => void) | null;
  /**
   * Import seam for「导入存档」; defaults to {@link importSaveFile}.
   *
   * The page passes the selected file, the probed raw storage, its document and
   * {@link importNow}, so a unit test can replace the whole browser half
   * without a real file picker.
   */
  readonly importSave?: RecordsSaveImporter;
  /** Import clock; defaults to `Date.now`. */
  readonly importNow?: () => number;
  /**
   * Notified after a confirmed import succeeds (`ok: true`) and storage has
   * been replaced.
   *
   * The shell uses it to re-read settings that the save file changed directly.
   * Cancel, rejection, a throwing seam and a malformed or failed outcome never
   * call it. A callback failure is isolated so the completed import still
   * paints its success status and repaint.
   */
  readonly onImportSuccess?: () => void;
  /**
   * Cancels an in-flight import, typically when the route is left.
   *
   * Passed through to {@link SaveImportOptions.signal}: an abort before the
   * confirmation opens skips it, an abort while it is open closes the layer
   * without writing, and every stored key stays untouched. The page never
   * creates a controller itself.
   */
  readonly signal?: AbortSignal;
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

/** Ids shared by the export button, its disabled reason and its live regions. */
const EXPORT_REASON_ID = 'records-export-reason';
const EXPORT_STATUS_ID = 'records-export-status';
const EXPORT_ALERT_ID = 'records-export-alert';

/**
 * The export button, shared by the empty and the non-empty action areas.
 *
 * A disabled button still renders a visible reason and points at it with
 * `aria-describedby`, so the state is never conveyed by colour or a bare
 * `disabled` flag.
 */
function exportButtonMarkup(probe: SaveStorageProbe): string {
  const disabled = probe.available ? '' : ' disabled';
  const describedBy = probe.available
    ? ''
    : ` aria-describedby="${EXPORT_REASON_ID}"`;
  return `<button class="button button--ghost records-page__export" type="button" data-testid="save-export"${disabled}${describedBy}>导出存档</button>`;
}

/**
 * The disabled reason plus the two live regions, rendered after the buttons.
 *
 * The regions stay mounted and empty (hidden by CSS while empty) so a click can
 * populate them without re-creating the region.
 */
function exportFeedbackMarkup(probe: SaveStorageProbe): string {
  const reason = probe.available
    ? ''
    : `<p class="records-page__export-reason" id="${EXPORT_REASON_ID}" data-testid="save-export-reason">${escapeHtml(
        probe.reason,
      )}</p>`;
  return `${reason}
    <p class="records-page__export-status" id="${EXPORT_STATUS_ID}" data-testid="save-export-status" role="status"></p>
    <p class="records-page__export-alert" id="${EXPORT_ALERT_ID}" data-testid="save-export-alert" role="alert"></p>`;
}

/** Ids shared by the import button, its disabled reason and its live regions. */
const IMPORT_REASON_ID = 'records-import-reason';
const IMPORT_STATUS_ID = 'records-import-status';
const IMPORT_ALERT_ID = 'records-import-alert';

/**
 * Import-unavailable copy derived from the shared storage probe.
 *
 * The probe's own `reason` is worded for the export button, so the page keeps
 * the probe's distinction between a missing and an unreadable storage but
 * names the import action instead of reusing the export sentence verbatim.
 */
function importDisabledReason(probe: SaveStorageProbe): string {
  if (probe.available) {
    return '';
  }
  return probe.reason.startsWith('无法读取')
    ? '无法读取浏览器本地存储，无法导入存档。'
    : '浏览器本地存储不可用，无法导入存档。';
}

/**
 * The import button and its hidden file input, shared by both action areas.
 *
 * The button is disabled with the same probe as the export button, and the
 * input stays out of the layout (`hidden`); a click forwards to it so the
 * browser opens the file picker from the user's gesture.
 */
function importControlsMarkup(probe: SaveStorageProbe): string {
  const disabled = probe.available ? '' : ' disabled';
  const describedBy = probe.available
    ? ''
    : ` aria-describedby="${IMPORT_REASON_ID}"`;
  return `<button class="button button--ghost records-page__import" type="button" data-testid="save-import"${disabled}${describedBy}>导入存档</button>
    <input class="records-page__import-input" type="file" accept=".json,application/json" data-testid="save-import-input" hidden>`;
}

/**
 * The import disabled reason, rendered next to the import button.
 *
 * This is not a live region: it appears with the disabled button and is
 * repainted with the action area like every other control.
 */
function importReasonMarkup(probe: SaveStorageProbe): string {
  if (probe.available) {
    return '';
  }
  return `<p class="records-page__import-reason" id="${IMPORT_REASON_ID}" data-testid="save-import-reason">${escapeHtml(
    importDisabledReason(probe),
  )}</p>`;
}

/**
 * The two import live regions, mounted once outside the repainted content.
 *
 * A confirmed import repaints the list and the action area in place. If these
 * regions were rebuilt by that same paint, a screen reader could miss the
 * `已导入 N 个键` update, so they live beside the repainted container and are
 * never re-created. The export feedback stays inside the action area because
 * an export never repaints the page.
 */
function importLiveRegionMarkup(): string {
  return `<p class="records-page__import-status" id="${IMPORT_STATUS_ID}" data-testid="save-import-status" role="status"></p>
    <p class="records-page__import-alert" id="${IMPORT_ALERT_ID}" data-testid="save-import-alert" role="alert"></p>`;
}

/**
 * The「成就墙」entry, shared by the empty and the non-empty action areas.
 *
 * It is a plain hash link: it reads no storage, never repaints the page and
 * uses the canonical `#/achievements` spelling literally (pinned by
 * `router.test.ts`) instead of importing the router, so the lazy records chunk
 * keeps no static dependency on the shell router and the import, clear and
 * export controls beside it keep their existing behaviour.
 */
function achievementsEntryMarkup(): string {
  return '<a class="button button--ghost" href="#/achievements" data-testid="enter-achievements">成就墙</a>';
}

/** Format one best score defensively as a non-negative integer. */
function bestScoreText(value: unknown): string {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? `${value}`
    : '0';
}

/**
 * The「本机最高分」section: four games × three tiers, always rendered.
 *
 * Every value is read through {@link readBestScores} over the injected
 * storage, so normal-tier legacy fallback and `max`, and the `0` fallback for
 * missing/invalid/negative stored values stay owned by the shared contract.
 * The page only reads here: it never writes a best-score key.
 */
function bestScoresMarkup(storage: StorageService): string {
  const games = BEST_SCORE_GAME_IDS.map((gameId) => {
    const scores = readBestScores(storage, gameId);
    const tiers = DIFFICULTY_TIERS.map((difficulty) => {
      const value = bestScoreText(scores[difficulty]);
      return `<div class="records-page__best-row">
        <dt class="records-page__best-tier">${escapeHtml(DIFFICULTY_LABELS[difficulty])}</dt>
        <dd class="records-page__best-value" data-testid="records-best-${gameId}-${difficulty}">${value}</dd>
      </div>`;
    }).join('');
    return `<li class="records-page__best-game" data-testid="records-best-game-${gameId}">
      <h3 class="records-page__best-game-title">${escapeHtml(BEST_SCORE_GAME_TITLES[gameId])}</h3>
      <dl class="records-page__best-scores">${tiers}</dl>
    </li>`;
  }).join('');
  return `<section class="records-page__best" data-testid="records-best" aria-labelledby="records-best-title">
    <div class="records-page__best-header">
      <h2 class="records-page__best-title" id="records-best-title">本机最高分</h2>
      <p class="records-page__best-note">按游戏与难度分档保存在本机。</p>
    </div>
    <ul class="records-page__best-list">${games}</ul>
  </section>`;
}

/**
 * The action area shared by the empty and the list states.
 *
 * It is painted above the best-scores board and the list / empty state, so the
 * export and import CTAs keep their place in the initial 320 x 640 viewport
 * even though the always-rendered best-scores board now sits on the same page.
 * The clear action exists only when there is history to clear.
 */
function actionsMarkup(
  hasEntries: boolean,
  probe: SaveStorageProbe,
): string {
  const clear = hasEntries
    ? '<button class="button button--ghost" type="button" data-testid="records-clear">清空战绩</button>'
    : '';
  const homeClass = hasEntries ? 'button button--ghost' : 'button button--primary';
  return `<div class="records-page__actions">
    ${exportButtonMarkup(probe)}
    ${importControlsMarkup(probe)}
    ${clear}
    ${achievementsEntryMarkup()}
    <a class="${homeClass}" href="#/" data-testid="records-home">返回大厅</a>
    ${exportFeedbackMarkup(probe)}
    ${importReasonMarkup(probe)}
  </div>`;
}

function emptyMarkup(): string {
  return `<div class="records-page__empty" data-testid="records-empty" tabindex="-1">
    <p class="records-page__empty-title">还没有战绩</p>
    <p class="records-page__empty-text">玩完一局后，战报会自动保存在本机，方便随时回看。</p>
  </div>`;
}

function listMarkup(entries: readonly ReportHistoryEntry[]): string {
  return `<ul class="records-page__list" data-testid="records-list">
    ${entries.map(entryMarkup).join('')}
  </ul>`;
}

/** Everything one painted body needs to bind its actions. */
interface PaintContext {
  readonly history: RecordsHistory;
  /** Namespaced storage used read-only for the best-scores section. */
  readonly storage: StorageService;
  readonly saveStorage: SaveFileStorage | null | undefined;
  readonly exportSave: RecordsSaveExporter;
  readonly exportDocument: Document | null;
  readonly createObjectURL: ((blob: Blob) => string) | null | undefined;
  readonly revokeObjectURL: ((url: string) => void) | null | undefined;
  readonly importSave: RecordsSaveImporter;
  readonly importNow: () => number;
  /** Published after a successful import replaces storage. */
  readonly onImportSuccess?: () => void;
  /** Passed through to the confirmation layer; never created by the page. */
  readonly importSignal?: AbortSignal;
}

/** Replace both live-region texts so a new outcome never leaves stale copy. */
function paintExportFeedback(
  body: HTMLElement,
  kind: 'status' | 'alert' | null,
  text: string,
): void {
  const status = body.querySelector<HTMLElement>(
    '[data-testid="save-export-status"]',
  );
  const alert = body.querySelector<HTMLElement>(
    '[data-testid="save-export-alert"]',
  );
  if (status !== null) {
    status.textContent = kind === 'status' ? text : '';
  }
  if (alert !== null) {
    alert.textContent = kind === 'alert' ? text : '';
  }
}

/** Replace both import live-region texts, leaving the export regions alone. */
function paintImportFeedback(
  body: HTMLElement,
  kind: 'status' | 'alert' | null,
  text: string,
): void {
  const status = body.querySelector<HTMLElement>(
    '[data-testid="save-import-status"]',
  );
  const alert = body.querySelector<HTMLElement>(
    '[data-testid="save-import-alert"]',
  );
  if (status !== null) {
    status.textContent = kind === 'status' ? text : '';
  }
  if (alert !== null) {
    alert.textContent = kind === 'alert' ? text : '';
  }
}

/**
 * Run one selected file through the injected import seam and paint the result.
 *
 * A confirmed import writes through `save-import.ts`; the page then repaints
 * the same body through the existing history seam, so an imported
 * `report.history` is visible immediately, before the success key count lands
 * in the import `role="status"`. The live region is outside the repainted
 * content, so the status text is written into an element that was already in
 * the document. A rejection keeps every stored key untouched and puts the
 * module's own Chinese reason in the import `role="alert"`. A user-initiated
 * cancel, including an abort of {@link PaintContext.importSignal}, is announced
 * politely in the status region instead of an assertive alert, because no
 * failure occurred.
 */
async function runImport(
  body: HTMLElement,
  context: PaintContext,
  storage: SaveFileStorage,
  file: SaveImportFile,
): Promise<void> {
  try {
    let result: SaveImportResult;
    try {
      result = await context.importSave(file, {
        storage,
        document: body.ownerDocument,
        now: context.importNow,
        signal: context.importSignal,
      });
    } catch {
      result = {
        ok: false,
        code: 'invalid-input',
        reason: '导入存档时发生意外错误，请重试。',
      };
    }

    // The import seam is injectable, so its result is untrusted at runtime: a
    // missing or malformed outcome must not leak `undefined` into the alert.
    // That includes a success outcome without a usable key count, which would
    // otherwise paint 「已导入 undefined 个键」. Treat every malformed outcome
    // exactly like an unexpected failure.
    if (
      result === null ||
      typeof result !== 'object' ||
      typeof result.ok !== 'boolean' ||
      (result.ok === false && typeof result.reason !== 'string') ||
      (result.ok === true &&
        !(
          typeof result.keyCount === 'number' &&
          Number.isFinite(result.keyCount) &&
          result.keyCount >= 0
        ))
    ) {
      paintImportFeedback(body, 'alert', '导入存档失败，请重试。');
      return;
    }

    if (!result.ok) {
      if (result.code === 'cancelled') {
        paintImportFeedback(body, 'status', result.reason);
        return;
      }
      paintImportFeedback(
        body,
        'alert',
        result.reason === '' ? '导入存档失败，请重试。' : result.reason,
      );
      return;
    }

    // The import has already replaced storage; notify the shell now so the
    // refreshed settings state matches what was just written. A callback
    // failure must not turn the completed import into a failure alert.
    if (context.onImportSuccess !== undefined) {
      try {
        context.onImportSuccess();
      } catch {
        // The save is already written; keep the success outcome below.
      }
    }

    // Repaint first so the imported history is the list the player sees, then
    // announce the key count on the freshly painted body. The live region is
    // outside the repainted content, so it was already mounted before this
    // write; only then return focus to the new import button.
    paintBody(body, context, false);
    paintImportFeedback(body, 'status', `已导入 ${result.keyCount} 个键`);
    focusRepaintedImport(body);
  } catch {
    // A paint failure must not escape as an unhandled rejection; the import
    // alert reports it instead.
    paintImportFeedback(body, 'alert', '导入存档失败，请重试。');
  }
}

/**
 * Page-scoped in-flight guard for「导入存档」.
 *
 * The page body is repainted in place (for example when「清空战绩」runs), which
 * rebinds the file input; a guard captured by one binding would be reset and
 * allow a second confirmation layer stacked over the first. Keyed by the page
 * body, the guard survives repaints, so the first confirmation stays
 * authoritative until it settles.
 */
const pendingImports = new WeakSet<HTMLElement>();

/**
 * Bind「导入存档」to the hidden file input and the injected import seam.
 *
 * The probe result is reused from the paint: when it is unavailable the button
 * is disabled and explained, and no picker can open. The first selected file is
 * read once; the input is reset after the flow so choosing the same file again
 * still fires `change`. The in-flight guard is page-scoped (see
 * {@link pendingImports}), so a repaint cannot reset it: while one import is
 * awaiting confirmation a second selection is ignored, and two confirmation
 * layers cannot stack.
 */
function bindImportAction(
  body: HTMLElement,
  context: PaintContext,
  probe: SaveStorageProbe,
): void {
  if (!probe.available) {
    return;
  }
  const button = body.querySelector<HTMLButtonElement>(
    '[data-testid="save-import"]',
  );
  const input = body.querySelector<HTMLInputElement>(
    '[data-testid="save-import-input"]',
  );
  if (button === null || input === null || button.disabled) {
    return;
  }

  button.addEventListener('click', () => {
    input.click();
  });

  input.addEventListener('change', () => {
    if (pendingImports.has(body)) {
      // The first confirmation is still open (possibly across a repaint that
      // replaced this input); a second selection must not stack a layer.
      input.value = '';
      return;
    }
    const file: SaveImportFile | null = input.files?.[0] ?? null;
    if (file === null) {
      return;
    }
    pendingImports.add(body);
    // A new file supersedes the previous outcome; the dialog is the only
    // current feedback until it settles.
    paintImportFeedback(body, null, '');
    void runImport(body, context, probe.storage, file).finally(() => {
      pendingImports.delete(body);
      // Reset after every outcome so selecting the same file fires `change`
      // again instead of being ignored by an unchanged input value.
      input.value = '';
    });
  });
}

/**
 * Return focus to the freshly repainted import button after a successful
 * import.
 *
 * The confirmed import repaints the action area in place, so the button that
 * opened the picker (restored by the confirmation layer when it closes) is no
 * longer connected and focus would otherwise fall back to `<body>`. A detached
 * page is left alone: a late import must not steal focus from the route the
 * player moved to, and its live region still updates in the detached DOM.
 */
function focusRepaintedImport(body: HTMLElement): void {
  if (!body.isConnected) {
    return;
  }
  const button = body.querySelector<HTMLButtonElement>(
    '[data-testid="save-import"]',
  );
  if (button === null || button.disabled) {
    return;
  }
  button.focus({ preventScroll: true });
}

/**
 * Bind the export button to the injected seams.
 *
 * The probe result is computed when the body is painted; a storage that turns
 * unreadable afterwards is still handled by {@link downloadSaveFile}, whose
 * failure lands in the alert region as the mapped Chinese copy. Every exception
 * the injected exporter can throw is contained here: a throw has no trustworthy
 * error code, so it paints one explicit Chinese sentence instead of being
 * mapped to a misleading save-contract code.
 */
function bindExportAction(
  body: HTMLElement,
  context: PaintContext,
  probe: SaveStorageProbe,
): void {
  if (!probe.available) {
    return;
  }
  const button = body.querySelector<HTMLButtonElement>(
    '[data-testid="save-export"]',
  );
  if (button === null || button.disabled) {
    return;
  }

  button.addEventListener('click', () => {
    let result: SaveExportResult;
    try {
      result = context.exportSave(probe.storage, {
        document: context.exportDocument,
        createObjectURL: context.createObjectURL,
        revokeObjectURL: context.revokeObjectURL,
      });
    } catch {
      // The exporter threw, so there is no `SaveExportErrorCode` to map. Keep
      // the explicit Chinese fallback rather than mislabelling the failure as a
      // browser that cannot download.
      paintExportFeedback(body, 'alert', '导出存档时发生意外错误，请重试。');
      return;
    }

    if (result.ok) {
      paintExportFeedback(body, 'status', `已导出 ${result.keyCount} 个键`);
      return;
    }
    paintExportFeedback(body, 'alert', saveExportFailureMessage(result.code));
  });
}

/**
 * Paint the current history into the page body and bind the clear and export
 * actions.
 *
 * Clearing calls only `history.clear()` (never a raw storage reset), then
 * repaints the same body: the page stays mounted and every unrelated stored
 * key, such as a best time or the last-played entry, is left alone. Focus moves
 * to the empty state so a keyboard user is not left on a removed button. The
 * export action only reads storage.
 */
function paintBody(
  body: HTMLElement,
  context: PaintContext,
  focusEmpty: boolean,
): void {
  // Only this container is replaced. The import live regions beside it stay
  // mounted, so a success announcement survives the repaint.
  const content = body.querySelector<HTMLElement>(
    '[data-testid="records-content"]',
  );
  if (content === null) {
    throw new Error('战绩册页面缺少重绘容器');
  }
  const entries = sortedEntries(context.history);
  const probe = probeSaveStorage(context.saveStorage);
  // The action area comes first so the export / import CTAs stay in the first
  // 320 x 640 screen, then the always-rendered best-scores section, then the
  // list or empty state. Clearing keeps the action area and best-scores section
  // in place and repaints the list as the empty state; a confirmed import
  // repaint refreshes best scores from the same storage.
  const actions = actionsMarkup(entries.length > 0, probe);
  const best = bestScoresMarkup(context.storage);
  const tail = entries.length === 0 ? emptyMarkup() : listMarkup(entries);
  content.innerHTML = `${actions}${best}${tail}`;
  content
    .querySelector<HTMLButtonElement>('[data-testid="records-clear"]')
    ?.addEventListener('click', () => {
      try {
        context.history.clear();
      } catch {
        // A throwing history seam must not break the page; repaint below sees
        // whatever the history still returns.
      }
      // The import regions are outside the repaint; clear stale success or
      // failure copy so it does not outlive the history it described.
      paintImportFeedback(body, null, '');
      paintBody(body, context, true);
    });
  bindExportAction(body, context, probe);
  bindImportAction(body, context, probe);

  if (entries.length === 0 && focusEmpty) {
    content
      .querySelector<HTMLElement>('[data-testid="records-empty"]')
      ?.focus({ preventScroll: true });
  }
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
  const storage = options.storage ?? createBrowserStorage();
  const history =
    options.history ?? createReportHistory(storage, options.now ?? null);
  const context: PaintContext = {
    history,
    storage,
    saveStorage: options.saveStorage,
    exportSave: options.exportSave ?? downloadSaveFile,
    exportDocument:
      options.exportDocument === undefined ? doc : options.exportDocument,
    createObjectURL: options.createObjectURL,
    revokeObjectURL: options.revokeObjectURL,
    importSave: options.importSave ?? importSaveFile,
    importNow: options.importNow ?? Date.now,
    onImportSuccess: options.onImportSuccess,
    importSignal: options.signal,
  };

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
    <div class="records-page__body" data-testid="records-body">
      <div class="records-page__content" data-testid="records-content"></div>
      ${importLiveRegionMarkup()}
    </div>
  `;

  const body = section.querySelector<HTMLElement>('[data-testid="records-body"]');
  if (body === null) {
    throw new Error('战绩册页面缺少内容容器');
  }
  paintBody(body, context, false);

  return { element: section, title: RECORDS_PAGE_TITLE };
}
