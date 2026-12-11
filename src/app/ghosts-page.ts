/**
 * Local ghost wall page (`#/ghosts`).
 *
 * The page lists the runs the player saved in the local Zhen Sha ghost ledger
 * ("幽灵墙"), newest save first. Every row shows the save date, the recorded
 * result and the duel duration, and links to the existing read-only replay
 * route (`#/games/zhen-sha?ghost=<code>`) built from the shared codec. With an
 * empty ledger it explains how the first ghost is left behind and offers a
 * direct link to the game.
 *
 * The page is a pure projection of {@link GhostLedger.list()}: storage is read
 * through the shared ledger, every recorded run is validated and rebuilt there,
 * so corrupt JSON, an invalid entry or another game's run never reaches the
 * page. Encoding a row's replay link also reuses
 * {@link tryEncodeGhostLink} and {@link ghostHref}; this module never grows a
 * second codec and never decodes a ghost link.
 *
 * Clearing is a two-step, in-page confirmation. The first click opens a
 * confirmation panel, and only the confirm action calls `ledger.clear()`, which
 * removes exactly the `playground:v1:ghost.history` key. The page then returns
 * to the empty state in place and announces the outcome through its
 * `aria-live` region. The page never touches another storage key, never reads a
 * clock beyond the saved ledger time, never changes the route and never uses
 * the network.
 *
 * An injected {@link AbortSignal} ties the page to the route lifetime: when the
 * shell leaves `#/ghosts` it aborts the signal, and the page removes its
 * document-level `keydown` listener (the Escape shortcut for the confirmation
 * panel) together with the `aria-live` region.
 */

import { escapeHtml } from '../core/dom';
import { createBrowserStorage, type StorageService } from '../core/storage';
import {
  GHOST_LEDGER_GAME_ID,
  createGhostLedger,
  type GhostLedger,
  type GhostLedgerEntry,
} from '../share/ghost-ledger';
import { ghostHref, tryEncodeGhostLink } from '../share/ghost-link';
import { formatReportTimeLabel } from '../share/report-time';
import './ghosts-page.css';

/** Page heading; the shell appends its own `· Playground Arcade` suffix. */
export const GHOSTS_PAGE_TITLE = '幽灵墙';

/** Short introduction shown under the heading. */
const INTRO_TEXT = '本机保存的镇煞幽灵，最新在前。点一条即可再打一局。';

/** Empty-state title. */
const EMPTY_TITLE = '还没有幽灵';

/** Empty-state copy explaining where the first ghost comes from. */
const EMPTY_TEXT =
  '在镇煞里打完一局，结算时会把这一局冻结成本机幽灵；之后回到这里，就能再打一局。';

/** Warning shown by the in-page clear confirmation. */
const CLEAR_CONFIRM_TEXT =
  '只删除本机的幽灵记录，战绩册、每日记录和成就都不受影响。';

/** Shown when a recorded run cannot be encoded into a replay link. */
const UNPLAYABLE_TEXT = '这条幽灵无法生成回放链接。';

/**
 * Data seam the page needs; a real {@link GhostLedger} satisfies it.
 *
 * Narrowing to the two public methods keeps the page independent of how the
 * ledger is stored and lets unit tests inject a deterministic list. An injected
 * seam is treated as untrusted just like storage: entries are re-checked before
 * they are painted.
 */
export type GhostsLedger = Pick<GhostLedger, 'list' | 'clear'>;

/** Options for {@link renderGhostsPage}; every dependency can be injected. */
export interface GhostsPageOptions {
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
  /** Storage seam; defaults to browser storage. */
  readonly storage?: StorageService;
  /**
   * Ledger seam; defaults to a ledger over {@link GhostsPageOptions.storage}.
   *
   * Supplying it bypasses constructing a ledger but never bypasses rendering:
   * every entry is still validated defensively before it is interpolated.
   */
  readonly ledger?: GhostsLedger;
  /**
   * Cancels the page when the route is left.
   *
   * Aborting removes the document-level `keydown` listener (Escape closes the
   * confirmation panel) and the `aria-live` status region. The page never
   * creates a controller itself.
   */
  readonly signal?: AbortSignal;
}

/** The created page and the document title it asks the shell to display. */
export interface RenderedGhostsPage {
  /** Page content, already containing exactly one `h1`. */
  readonly element: HTMLElement;
  /** Title without the `· Playground Arcade` suffix. */
  readonly title: string;
}

/** Display state of one row, already escaped for an HTML template. */
interface GhostView {
  readonly at: number;
  /** Local `YYYY-MM-DD HH:mm` label, escaped. */
  readonly time: string;
  readonly resultKind: 'won' | 'lost' | 'unknown';
  /** Chinese result label, escaped. */
  readonly resultLabel: string;
  /** `用时 … 秒` label, escaped. */
  readonly duration: string;
  /** Exact recorded duration, or `null` when the entry carries no usable one. */
  readonly elapsedMs: number | null;
  /** Canonical replay href, or `null` when the run cannot be encoded. */
  readonly href: string | null;
}

/** The mutable part of the page: whether the clear panel is open and for how many rows. */
interface PageState {
  confirmationOpen: boolean;
  confirmationCount: number;
}

function requireDocument(candidate?: Document): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  if (typeof document === 'undefined') {
    throw new Error('幽灵墙页面需要在浏览器文档中渲染');
  }
  return document;
}

function requireElement<T extends Element>(
  root: ParentNode,
  selector: string,
): T {
  const element = root.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`幽灵墙页面缺少元素：${selector}`);
  }
  return element;
}

/**
 * True when an entry can be painted without touching invalid values.
 *
 * `GhostLedger.list()` already returns validated entries, but the page also
 * accepts an injectable seam, so a stale or hostile implementation must not be
 * able to throw through rendering. A missing result object is rejected here;
 * individual result fields are still tolerated below so one odd value degrades
 * to a label instead of dropping the whole row.
 */
function isRenderableEntry(value: unknown): value is GhostLedgerEntry {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as {
    readonly game?: unknown;
    readonly at?: unknown;
    readonly run?: unknown;
  };
  // The real ledger already drops another game's entry; checking the id here
  // keeps an injected seam from turning it into a Zhen Sha replay link.
  if (entry.game !== GHOST_LEDGER_GAME_ID) {
    return false;
  }
  if (typeof entry.at !== 'number' || !Number.isFinite(entry.at)) {
    return false;
  }
  if (typeof entry.run !== 'object' || entry.run === null) {
    return false;
  }
  const result = (entry.run as { readonly result?: unknown }).result;
  return typeof result === 'object' && result !== null;
}

/** Read the ledger newest-first without letting a throwing seam escape. */
function sortedEntries(ledger: GhostsLedger): GhostLedgerEntry[] {
  let raw: readonly unknown[];
  try {
    raw = ledger.list();
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) {
    return [];
  }
  // The ledger already sorts, but the injectable seam may not; sorting here
  // keeps the visible order the page promises. `sort` is stable, so equal
  // save times keep their list order.
  return [...raw].filter(isRenderableEntry).sort((left, right) => right.at - left.at);
}

/** A Chinese result label plus the class-safe state name for one recorded run. */
function resultOf(entry: GhostLedgerEntry): {
  readonly kind: GhostView['resultKind'];
  readonly label: string;
} {
  const status: unknown = entry.run.result.status;
  if (status === 'won') {
    return { kind: 'won', label: '胜利' };
  }
  if (status === 'lost') {
    return { kind: 'lost', label: '失败' };
  }
  return { kind: 'unknown', label: '结果未知' };
}

/**
 * Format one recorded duration as `用时 n 秒`.
 *
 * The ledger contract stores milliseconds; the wall shows seconds with at most
 * two decimals so a saved duel is readable at a glance. A value outside the
 * contract degrades to `用时未知` instead of painting `NaN`.
 */
function formatDuration(elapsedMs: unknown): string {
  if (
    typeof elapsedMs !== 'number' ||
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0
  ) {
    return '用时未知';
  }
  const seconds = Math.round(elapsedMs / 10) / 100;
  const text = Number.isInteger(seconds)
    ? String(seconds)
    : seconds
        .toFixed(2)
        .replace(/0+$/, '')
        .replace(/\.$/, '');
  return `用时 ${text} 秒`;
}

/** Escaped display view of one entry, including its replay link when encodable. */
function viewOf(entry: GhostLedgerEntry): GhostView {
  const result = resultOf(entry);
  const elapsed: unknown = entry.run.result.elapsedMs;
  const elapsedMs =
    typeof elapsed === 'number' && Number.isFinite(elapsed) && elapsed >= 0
      ? elapsed
      : null;
  // Encoding reuses the shared codec; an injected seam may hand the page a run
  // the codec rejects, which becomes a non-clickable row instead of a throw.
  const encoded = tryEncodeGhostLink(entry.run);
  return {
    at: entry.at,
    time: escapeHtml(formatReportTimeLabel(new Date(entry.at))),
    resultKind: result.kind,
    resultLabel: escapeHtml(result.label),
    duration: escapeHtml(formatDuration(elapsed)),
    elapsedMs,
    href: encoded.ok ? ghostHref(encoded.code) : null,
  };
}

/** Date, result and duration of one row; every text value is already escaped. */
function metaMarkup(view: GhostView): string {
  const elapsed =
    view.elapsedMs === null
      ? ''
      : ` data-elapsed-ms="${escapeHtml(String(view.elapsedMs))}"`;
  return `<span class="ghosts-page__meta">
    <span class="ghosts-page__time" data-testid="ghosts-entry-time">${view.time}</span>
    <span class="ghosts-page__result ghosts-page__result--${view.resultKind}" data-testid="ghosts-entry-result">${view.resultLabel}</span>
    <span class="ghosts-page__duration" data-testid="ghosts-entry-duration"${elapsed}>${view.duration}</span>
  </span>`;
}

/** One row: a replay link when the run encodes, otherwise a labelled dead row. */
function entryMarkup(view: GhostView): string {
  const at = escapeHtml(String(view.at));
  if (view.href === null) {
    return `<li class="ghosts-page__item" data-testid="ghosts-row">
      <div class="ghosts-page__entry ghosts-page__entry--unavailable" data-testid="ghosts-entry" data-at="${at}" aria-disabled="true">
        ${metaMarkup(view)}
        <span class="ghosts-page__unavailable">${escapeHtml(UNPLAYABLE_TEXT)}</span>
      </div>
    </li>`;
  }
  return `<li class="ghosts-page__item" data-testid="ghosts-row">
    <a class="ghosts-page__entry" href="${escapeHtml(view.href)}" data-testid="ghosts-entry" data-at="${at}" data-result="${view.resultKind}">
      ${metaMarkup(view)}
      <span class="ghosts-page__open" data-testid="ghosts-replay">再打一局 <span aria-hidden="true">→</span></span>
    </a>
  </li>`;
}

function listMarkup(views: readonly GhostView[], confirmationOpen: boolean): string {
  return `<ul class="ghosts-page__list" data-testid="ghosts-list">
    ${views.map(entryMarkup).join('')}
  </ul>
  <div class="ghosts-page__actions">
    <button class="button button--ghost" type="button" data-testid="ghosts-clear" aria-expanded="${confirmationOpen ? 'true' : 'false'}">清空幽灵墙</button>
    <a class="button button--ghost" href="#/" data-testid="ghosts-home">返回大厅</a>
  </div>
  ${confirmationOpen ? confirmationMarkup(views.length) : ''}`;
}

/** In-page second confirmation; only its confirm button clears the ledger. */
function confirmationMarkup(count: number): string {
  return `<div class="ghosts-page__confirm" id="ghosts-clear-confirm" data-testid="ghosts-clear-confirm" role="group" tabindex="-1" aria-labelledby="ghosts-clear-confirm-title" aria-describedby="ghosts-clear-confirm-text">
    <p class="ghosts-page__confirm-title" id="ghosts-clear-confirm-title">确定清空这 ${escapeHtml(String(count))} 条幽灵吗？</p>
    <p class="ghosts-page__confirm-text" id="ghosts-clear-confirm-text">${escapeHtml(CLEAR_CONFIRM_TEXT)}</p>
    <div class="ghosts-page__confirm-actions">
      <button class="button button--primary" type="button" data-testid="ghosts-clear-confirm-yes">确认清空</button>
      <button class="button button--ghost" type="button" data-testid="ghosts-clear-cancel">取消</button>
    </div>
  </div>`;
}

/** The empty state, including how to leave a first ghost and a way back home. */
function emptyMarkup(): string {
  return `<div class="ghosts-page__empty" data-testid="ghosts-empty" tabindex="-1">
    <p class="ghosts-page__empty-title">${escapeHtml(EMPTY_TITLE)}</p>
    <p class="ghosts-page__empty-text">${escapeHtml(EMPTY_TEXT)}</p>
    <div class="ghosts-page__empty-actions">
      <a class="button button--primary" href="#/games/zhen-sha" data-testid="ghosts-start">去镇煞打一局</a>
      <a class="button button--ghost" href="#/" data-testid="ghosts-home">返回大厅</a>
    </div>
  </div>`;
}

/**
 * Render the ghost wall into a detached element.
 *
 * The returned `element` already contains exactly one `h1`; the caller mounts
 * it and uses `title` as the page title. Clearing repaints the same element in
 * place, so no shell re-route is needed and the `aria-live` region beside the
 * repainted content keeps announcing later outcomes.
 */
export function renderGhostsPage(
  options: GhostsPageOptions = {},
): RenderedGhostsPage {
  const doc = requireDocument(options.document);
  const ledger =
    options.ledger ??
    createGhostLedger(options.storage ?? createBrowserStorage());
  const state: PageState = {
    confirmationOpen: false,
    confirmationCount: 0,
  };

  const section = doc.createElement('section');
  section.className = 'ghosts-page';
  section.setAttribute('aria-labelledby', 'ghosts-title');
  section.setAttribute('data-testid', 'ghosts-page');
  section.innerHTML = `
    <header class="ghosts-page__header">
      <p class="panel-kicker">ECHOES · 幽灵墙</p>
      <h1 id="ghosts-title">${escapeHtml(GHOSTS_PAGE_TITLE)}</h1>
      <p class="ghosts-page__intro">${escapeHtml(INTRO_TEXT)}</p>
    </header>
    <div class="ghosts-page__body" data-testid="ghosts-body">
      <div class="ghosts-page__content" data-testid="ghosts-content"></div>
      <p class="ghosts-page__status" data-testid="ghosts-status" role="status" aria-live="polite"></p>
    </div>
  `;

  const content = requireElement<HTMLElement>(
    section,
    '[data-testid="ghosts-content"]',
  );
  const status = requireElement<HTMLElement>(
    section,
    '[data-testid="ghosts-status"]',
  );

  function focusIfConnected(element: Element | null): void {
    if (element !== null && section.isConnected) {
      (element as HTMLElement).focus({ preventScroll: true });
    }
  }

  /**
   * Read and format every entry, skipping anything an injected seam makes
   * unrenderable. The real ledger validates first, so this defensive loop only
   * protects a hostile test seam; it never hides a readable run.
   */
  function readViews(): GhostView[] {
    let entries: GhostLedgerEntry[];
    try {
      entries = sortedEntries(ledger);
    } catch {
      // `GhostLedger.list()` never throws: it falls back to an empty list when
      // storage is unavailable. This catch only covers an injected seam and
      // deliberately paints the empty state; the wall has no read-error UI.
      return [];
    }
    const views: GhostView[] = [];
    for (const entry of entries) {
      try {
        views.push(viewOf(entry));
      } catch {
        // One unreadable entry must not take down the rest of the wall.
      }
    }
    return views;
  }

  function renderViews(views: readonly GhostView[]): void {
    content.innerHTML = listMarkup(views, state.confirmationOpen);
    bindActions();
  }

  function paintEmpty(): void {
    state.confirmationOpen = false;
    state.confirmationCount = 0;
    content.innerHTML = emptyMarkup();
  }

  function paintList(): void {
    const views = readViews();
    if (views.length === 0) {
      paintEmpty();
      return;
    }
    renderViews(views);
  }

  function openConfirmation(): void {
    if (state.confirmationOpen) {
      return;
    }
    const views = readViews();
    if (views.length === 0) {
      paintEmpty();
      return;
    }
    state.confirmationOpen = true;
    state.confirmationCount = views.length;
    status.textContent = '';
    // One read supplies both the list and the confirmation count, so the
    // panel always names the same rows the player is looking at.
    renderViews(views);
    focusIfConnected(
      content.querySelector('[data-testid="ghosts-clear-confirm"]'),
    );
  }

  function closeConfirmation(): void {
    if (!state.confirmationOpen) {
      return;
    }
    state.confirmationOpen = false;
    state.confirmationCount = 0;
    paintList();
    focusIfConnected(content.querySelector('[data-testid="ghosts-clear"]'));
  }

  function confirmClear(): void {
    if (!state.confirmationOpen) {
      return;
    }
    const count = state.confirmationCount;
    let cleared = true;
    try {
      // The page's only direct storage mutation: the ledger owns the key and
      // removes exactly `playground:v1:ghost.history`.
      ledger.clear();
    } catch {
      cleared = false;
    }

    // `GhostLedger.clear()` is best-effort and swallows storage errors, so a
    // throw-free call is not proof of success. Only claim the ledger is empty
    // when a fresh read agrees; otherwise keep the authoritative list.
    const remaining = readViews();
    if (cleared && remaining.length === 0) {
      paintEmpty();
      status.textContent = `已清空 ${count} 条幽灵`;
      focusIfConnected(content.querySelector('[data-testid="ghosts-empty"]'));
      return;
    }

    state.confirmationOpen = false;
    state.confirmationCount = 0;
    if (remaining.length === 0) {
      paintEmpty();
    } else {
      renderViews(remaining);
    }
    status.textContent = '清空失败，请重试';
    focusIfConnected(content.querySelector('[data-testid="ghosts-clear"]'));
  }

  function bindActions(): void {
    content
      .querySelector<HTMLButtonElement>('[data-testid="ghosts-clear"]')
      ?.addEventListener('click', openConfirmation);
    content
      .querySelector<HTMLButtonElement>('[data-testid="ghosts-clear-cancel"]')
      ?.addEventListener('click', closeConfirmation);
    content
      .querySelector<HTMLButtonElement>(
        '[data-testid="ghosts-clear-confirm-yes"]',
      )
      ?.addEventListener('click', confirmClear);
  }

  /**
   * Escape closes an open confirmation, matching the cancel button.
   *
   * The listener lives on the injected document for the whole page lifetime so
   * it still works after an in-place repaint; aborting the route signal removes
   * it again below.
   */
  const onKeydown = (event: KeyboardEvent): void => {
    if (!state.confirmationOpen || event.key !== 'Escape') {
      return;
    }
    event.preventDefault();
    closeConfirmation();
  };

  // Paint before installing the document listener: if the injected seam makes
  // the first render throw, no listener is left behind without a cleanup path.
  paintList();

  doc.addEventListener('keydown', onKeydown);

  let disposed = false;
  const cleanup = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    doc.removeEventListener('keydown', onKeydown);
    // Drop the live-region semantics as well as the element, so a reference
    // kept by a caller cannot keep announcing from a detached region.
    status.removeAttribute('aria-live');
    status.removeAttribute('role');
    status.remove();
  };

  if (options.signal !== undefined) {
    if (options.signal.aborted) {
      cleanup();
    } else {
      options.signal.addEventListener('abort', cleanup, { once: true });
    }
  }

  return { element: section, title: GHOSTS_PAGE_TITLE };
}
