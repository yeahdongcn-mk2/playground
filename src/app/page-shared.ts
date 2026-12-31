/**
 * Shared building blocks for page and shell modules.
 *
 * The lobby shell and the lazily loaded pages repeat the same page-level
 * plumbing: resolving the owning `Document`, parsing shared markup into
 * detached injected-document elements, building buttons / cards / lists / empty
 * states / rows, validating and sorting stored entries without trusting an
 * injected seam, formatting numbers, result labels and durations, building
 * failure results and announcing outcomes through `role="status"` regions.
 *
 * This module owns those mechanics so pages only contribute their own DOM
 * class names, test ids, copy and data mapping. Every user-facing string and
 * every page-specific class stays at the call site; helpers here take content
 * and copy as arguments and never import a page, shell or game module. Its
 * runtime dependencies are the lightweight `core/dom` and `core/validation`
 * helpers plus the `share/failure` and `share/format` re-exports (which resolve
 * to `core/storage` and `core/validation`), so importing this module can never
 * pull a lazy page or a game runtime into the eager entry chunk.
 */

import {
  escapeHtml,
  isDocumentCandidate,
  requireDocument as requireSharedDocument,
} from '../core/dom';
import { isRecord, isUsableTime } from '../core/validation';
import { failure as sharedFailure } from '../share/failure';
import { formatNumber } from '../share/format';
import { padDecimal } from '../share/report-card';


/** Public repository URL shared by the shell, lobby and about page. */
export const REPO_URL = 'https://github.com/yeahdongcn-mk2/playground';

/** Authoritative framework guide URL shared by the shell and about page. */
export const FRAMEWORK_DOC_URL = `${REPO_URL}/blob/main/docs/framework.md`;

/** Construct one failed result with the shared validation contract. */
export const failure = sharedFailure;

/** Value an HTML attribute can carry. Boolean attributes render bare when true. */
type HtmlAttributeValue =
  | string
  | number
  | boolean
  | null
  | undefined;

/** Attributes appended to a generated element; invalid names throw. */
type HtmlAttributes = Readonly<Record<string, HtmlAttributeValue>>;

const ATTRIBUTE_NAME = /^[A-Za-z_:][A-Za-z0-9_.:-]*$/;

function assertRecord(value: unknown, message: string): void {
  if (!isRecord(value)) {
    throw new TypeError(message);
  }
}

function assertOptions(value: unknown): void {
  assertRecord(value, 'Expected an options object.');
}

function assertValidator(value: unknown): void {
  if (typeof value !== 'function') {
    throw new TypeError('Expected a validate function.');
  }
}

function requireString(value: unknown): string {
  if (typeof value !== 'string') {
    throw new TypeError('Expected a string.');
  }
  return value;
}

function requireNonEmptyString(
  value: unknown,
  message = 'Expected a non-empty string.',
): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(message);
  }
  return value;
}

function optionalString(
  value: unknown,
  nonEmpty = false,
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  return nonEmpty
    ? requireNonEmptyString(value)
    : requireString(value);
}

function optionalBoolean(value: unknown): boolean | undefined {
  if (value !== undefined && typeof value !== 'boolean') {
    throw new TypeError('Expected a boolean.');
  }
  return value as boolean | undefined;
}

/** Validate one enum option; outside the allowed literals throw a TypeError. */
function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  if (!allowed.includes(value as T)) {
    throw new TypeError('Invalid option.');
  }
  return value as T;
}

function attr(
  name: string,
  value: string | number | boolean | undefined,
): string {
  return value === undefined
    ? ''
    : ` ${name}="${escapeHtml(String(value))}"`;
}

function renderAttributes(attributes: HtmlAttributes | undefined): string {
  if (attributes === undefined) {
    return '';
  }
  assertOptions(attributes);
  let rendered = '';
  for (const [name, value] of Object.entries(attributes)) {
    if (!ATTRIBUTE_NAME.test(name)) {
      throw new TypeError('Invalid HTML attribute.');
    }
    if (value === undefined || value === null || value === false) {
      continue;
    }
    if (value === true) {
      rendered += ` ${name}`;
    } else if (typeof value === 'string' || typeof value === 'number') {
      rendered += ` ${name}="${escapeHtml(String(value))}"`;
    } else {
      throw new TypeError('Invalid HTML attribute.');
    }
  }
  return rendered;
}

/* --------------------------------------------------------------------------
 * Document
 * ------------------------------------------------------------------------ */

/** Resolve the page document with page-specific diagnostic copy. */
export function requireDocument(
  candidate?: Document,
  pageName = '页面',
): Document {
  requireNonEmptyString(pageName, 'Expected a page name.');
  return requireSharedDocument(
    candidate,
    `${pageName}需要在浏览器文档中渲染`,
    `${pageName}需要一个有效的 Document`,
  );
}

/**
 * Parse one shared helper's markup into a detached element owned by `doc`.
 *
 * The temporary wrapper never enters the document tree, so the returned
 * element stays detached and its `ownerDocument` is the injected document. A
 * markup string without an element child throws with `emptyMessage`, letting
 * each page keep its own diagnostic copy.
 */
export function elementFromMarkup(
  doc: Document,
  markup: string,
  emptyMessage = '页面模板为空',
): HTMLElement {
  if (!isDocumentCandidate(doc)) {
    throw new TypeError('Expected a Document.');
  }
  const source = requireString(markup);
  const message = requireNonEmptyString(emptyMessage);
  const wrapper = doc.createElement('div');
  wrapper.innerHTML = source;
  const element = wrapper.firstElementChild;
  if (element == null) {
    throw new Error(message);
  }
  return element as HTMLElement;
}

/** Optional summary line shown between the page title and intro. */
interface PageHeaderSummary {
  readonly className: string;
  readonly content: string;
  readonly testId?: string;
}

/** Header copy and class names for {@link pageElement}. */
interface PageHeaderOptions {
  readonly kicker: string;
  readonly title: string;
  readonly intro: string;
  readonly introClassName?: string;
  readonly summary?: PageHeaderSummary;
}

/**
 * Build one page root section with its optional header skeleton.
 *
 * Every lazy page uses the same root `<section>` / `<header>` structure, so
 * this helper owns the class naming, the `aria-labelledby` link to the page
 * title and the `panel-kicker` / `h1` / intro order. Pages keep their own
 * class names, copy and body markup; pass no header for pages that render
 * their own heading.
 */
export function pageElement(
  doc: Document,
  className: string,
  titleId: string,
  header: PageHeaderOptions | undefined,
  content: string,
  testId?: string,
): HTMLElement {
  const headerMarkup =
    header === undefined
      ? ''
      : `<header class="${escapeHtml(className)}__header"><p class="panel-kicker">${escapeHtml(header.kicker)}</p><h1 id="${escapeHtml(titleId)}">${escapeHtml(header.title)}</h1>${headerSummaryMarkup(header.summary)}<p class="${escapeHtml(header.introClassName ?? `${className}__intro`)}">${escapeHtml(header.intro)}</p></header>`;
  return elementFromMarkup(
    doc,
    `<section class="${escapeHtml(className)}" aria-labelledby="${escapeHtml(titleId)}"${attr('data-testid', testId)}>${headerMarkup}${content}</section>`,
  );
}

function headerSummaryMarkup(summary: PageHeaderSummary | undefined): string {
  if (summary === undefined) {
    return '';
  }
  return `<p class="${escapeHtml(summary.className)}"${attr('data-testid', summary.testId)}>${escapeHtml(summary.content)}</p>`;
}

/* --------------------------------------------------------------------------
 * Page skeletons: buttons, cards, actions, lists, empty states and rows
 * ------------------------------------------------------------------------ */

/** Shared button look; pages may append their own class names. */
type ButtonVariant = 'primary' | 'ghost';

/** Options for {@link buttonMarkup}. */
interface ButtonMarkupOptions {
  /** Already-safe inner markup or text. */
  readonly content: string;
  /** `primary` or `ghost`; defaults to `ghost`. */
  readonly variant?: ButtonVariant;
  /** Extra page-specific classes appended after `button button--<variant>`. */
  readonly className?: string;
  /** When present, render an anchor instead of a button. */
  readonly href?: string;
  readonly testId?: string;
  /** Only valid for a button; throws when combined with `href`. */
  readonly disabled?: boolean;
  readonly describedBy?: string;
  readonly expanded?: boolean;
  readonly attributes?: HtmlAttributes;
}

/** Build one shared `.button` control, either a button or a hash link. */
export function buttonMarkup(options: ButtonMarkupOptions): string {
  assertOptions(options);
  const content = requireString(options.content);
  const variant =
    options.variant == null
      ? 'ghost'
      : oneOf(options.variant, ['primary', 'ghost'] as const);
  const extraClass = optionalString(options.className);
  const testId = optionalString(options.testId, true);
  const describedBy = optionalString(options.describedBy, true);
  const href = options.href;
  if (href !== undefined) {
    requireNonEmptyString(href);
  }
  const disabled = optionalBoolean(options.disabled);
  if (href !== undefined && disabled === true) {
    throw new TypeError('buttonMarkup cannot combine href with disabled.');
  }
  const expanded = optionalBoolean(options.expanded);
  const className = extraClass
    ? `button button--${variant} ${extraClass}`
    : `button button--${variant}`;
  const trailing = `${attr('aria-describedby', describedBy)}${attr('aria-expanded', expanded)}${renderAttributes(options.attributes)}`;
  const testIdAttr = attr('data-testid', testId);
  if (href !== undefined) {
    return `<a class="${escapeHtml(className)}" href="${escapeHtml(href)}"${testIdAttr}${trailing}>${content}</a>`;
  }
  return `<button class="${escapeHtml(className)}" type="button"${testIdAttr}${disabled === true ? ' disabled' : ''}${trailing}>${content}</button>`;
}

/** Options for {@link homeButtonMarkup}. */
interface HomeButtonOptions {
  readonly testId?: string;
  readonly variant?: 'primary' | 'ghost';
  readonly className?: string;
}

/** Build the standard "返回大厅" link button shared by every page. */
export function homeButtonMarkup(options: HomeButtonOptions): string {
  return buttonMarkup({
    content: '返回大厅',
    variant: options.variant ?? 'ghost',
    className: options.className,
    href: '#/',
    testId: options.testId,
  });
}

/** Tags a {@link cardMarkup} skeleton may use. */
type CardTag = 'article' | 'section' | 'div' | 'a';

/** Options for {@link cardMarkup}. */
interface CardMarkupOptions {
  /** Already-safe card body markup. */
  readonly content: string;
  readonly className: string;
  /** Defaults to `a` when `href` is present and `article` otherwise. */
  readonly tag?: CardTag;
  /** Link target; only valid on an `a` card. */
  readonly href?: string;
  readonly testId?: string;
  readonly ariaLabelledBy?: string;
  readonly attributes?: HtmlAttributes;
}

/** Build one card container around caller-supplied content and classes. */
export function cardMarkup(options: CardMarkupOptions): string {
  assertOptions(options);
  const content = requireString(options.content);
  const className = requireNonEmptyString(options.className);
  const href = options.href;
  if (href !== undefined) {
    requireNonEmptyString(href);
  }
  const tag = oneOf(
    options.tag ?? (href !== undefined ? 'a' : 'article'),
    ['article', 'section', 'div', 'a'] as const,
  );
  if (tag === 'a' && href === undefined) {
    throw new TypeError('cardMarkup requires href for an anchor card.');
  }
  if (tag !== 'a' && href !== undefined) {
    throw new TypeError('cardMarkup href is only valid for an anchor card.');
  }
  const testId = optionalString(options.testId, true);
  const ariaLabelledBy = optionalString(options.ariaLabelledBy, true);
  return `<${tag} class="${escapeHtml(className)}"${attr('href', href)}${attr('data-testid', testId)}${attr('aria-labelledby', ariaLabelledBy)}${renderAttributes(options.attributes)}>${content}</${tag}>`;
}

/** Options for {@link actionsMarkup}. */
interface ActionsMarkupOptions {
  readonly className: string;
  /** Pre-built actions; false / null / undefined entries are omitted. */
  readonly items: readonly (string | false | null | undefined)[];
}

/** Build one action-group container from already-built button/link markup. */
export function actionsMarkup(options: ActionsMarkupOptions): string {
  assertOptions(options);
  const className = requireNonEmptyString(options.className);
  if (!Array.isArray(options.items)) {
    throw new TypeError('Expected an action list.');
  }
  const items: string[] = [];
  for (const item of options.items as readonly unknown[]) {
    if (item === false || item === null || item === undefined) {
      continue;
    }
    if (typeof item !== 'string') {
      throw new TypeError('Invalid action item.');
    }
    items.push(item);
  }
  return `<div class="${escapeHtml(className)}">${items.join('')}</div>`;
}

/** Options for {@link listMarkup}. */
interface ListMarkupOptions<T> {
  readonly className: string;
  readonly items: readonly T[];
  /** Render one list item, including its `<li>` wrapper. */
  readonly item: (item: T, index: number) => string;
  readonly testId?: string;
}

/** Build one `<ul>` list from caller-rendered item markup. */
export function listMarkup<T>(options: ListMarkupOptions<T>): string {
  assertOptions(options);
  const className = requireNonEmptyString(options.className);
  if (!Array.isArray(options.items)) {
    throw new TypeError('Expected a list of items.');
  }
  if (typeof options.item !== 'function') {
    throw new TypeError('Expected an item renderer.');
  }
  const testId = optionalString(options.testId, true);
  const rendered = options.items
    .map((item, index) => {
      const markup = options.item(item, index);
      if (typeof markup !== 'string') {
        throw new TypeError('Expected rendered item markup.');
      }
      return markup;
    })
    .join('');
  return `<ul class="${escapeHtml(className)}"${attr('data-testid', testId)}>${rendered}</ul>`;
}

/** Options for {@link emptyMarkup}. */
interface EmptyStateOptions {
  readonly className: string;
  readonly title: string;
  readonly text?: string;
  /** Pre-built action controls inside the default empty-actions wrapper. */
  readonly actions?: string;
  readonly testId?: string;
  readonly tabIndex?: number;
}

/** Build one empty state: escaped title/text plus optional action controls. */
export function emptyMarkup(options: EmptyStateOptions): string {
  assertOptions(options);
  const className = requireNonEmptyString(options.className);
  const title = requireString(options.title);
  const text = optionalString(options.text);
  const actions = optionalString(options.actions);
  const testId = optionalString(options.testId, true);
  const tabIndex = options.tabIndex;
  if (
    tabIndex !== undefined &&
    (typeof tabIndex !== 'number' || !Number.isInteger(tabIndex))
  ) {
    throw new TypeError('Expected an integer tab index.');
  }
  const titleMarkup = `<p class="${escapeHtml(`${className}-title`)}">${escapeHtml(title)}</p>`;
  const textMarkup =
    text === undefined
      ? ''
      : `<p class="${escapeHtml(`${className}-text`)}">${escapeHtml(text)}</p>`;
  const actionsMarkup =
    actions === undefined
      ? ''
      : `<div class="${escapeHtml(`${className}-actions`)}">${actions}</div>`;
  return `<div class="${escapeHtml(className)}"${attr('data-testid', testId)}${tabIndex === undefined ? '' : ` tabindex="${tabIndex}"`}>${titleMarkup}${textMarkup}${actionsMarkup}</div>`;
}

/** Options for {@link entryMarkup}. */
interface EntryMarkupOptions {
  /** Class of the interactive anchor or non-clickable unavailable row body. */
  readonly className: string;
  /** Class of the wrapping `<li>`. */
  readonly itemClassName: string;
  /** Already-safe row body markup. */
  readonly content: string;
  /** Link target; `null` / `undefined` renders the unavailable row. */
  readonly href?: string | null;
  readonly testId?: string;
  readonly itemTestId?: string;
  /** Trailing markup on an interactive row, e.g. the open/replay hint. */
  readonly openContent?: string;
  /** Trailing markup on an unavailable row, e.g. the fallback message. */
  readonly unavailableContent?: string;
  readonly attributes?: HtmlAttributes;
}

/**
 * Build one list row around caller-supplied content.
 *
 * A present `href` produces an anchor row; absent `href` produces a
 * non-clickable `<div>` carrying `aria-disabled="true"` and the
 * `<className>--unavailable` modifier, so pages never paint a dead link.
 */
export function entryMarkup(options: EntryMarkupOptions): string {
  assertOptions(options);
  const className = requireNonEmptyString(options.className);
  const itemClassName = requireNonEmptyString(options.itemClassName);
  const content = requireString(options.content);
  const testId = optionalString(options.testId, true);
  const itemTestId = optionalString(options.itemTestId, true);
  const openContent = optionalString(options.openContent);
  const unavailableContent = optionalString(options.unavailableContent);
  const href = options.href;
  if (href !== undefined && href !== null) {
    requireNonEmptyString(href);
  }
  const itemMarkup = `<li class="${escapeHtml(itemClassName)}"${attr('data-testid', itemTestId)}>`;
  const testIdAttr = attr('data-testid', testId);
  const attributes = renderAttributes(options.attributes);
  if (href !== undefined && href !== null) {
    return `${itemMarkup}<a class="${escapeHtml(className)}" href="${escapeHtml(href)}"${testIdAttr}${attributes}>${content}${openContent ?? ''}</a></li>`;
  }
  return `${itemMarkup}<div class="${escapeHtml(className)} ${escapeHtml(className)}--unavailable"${testIdAttr} aria-disabled="true"${attributes}>${content}${unavailableContent ?? ''}</div></li>`;
}

/* --------------------------------------------------------------------------
 * Stored-entry validation and sorting
 * ------------------------------------------------------------------------ */

/** Minimum shape a renderable stored entry carries: a finite timestamp. */
export interface RenderableEntry {
  readonly at: number;
}

/** Optional page-specific guard applied after the base timestamp check. */
type EntryGuard<T extends RenderableEntry = RenderableEntry> = (
  entry: RenderableEntry,
) => entry is T;

/** Minimal read seam for a stored-entry list. */
interface EntryListSource {
  list(): unknown;
}

/** Options for {@link sortedEntries}. */
interface SortedEntriesOptions<
  T extends RenderableEntry = RenderableEntry,
> {
  readonly validate?: EntryGuard<T>;
}

/**
 * True when a value is a non-null object with a finite timestamp.
 *
 * An optional page-specific guard narrows the result further; a guard that
 * throws is treated as rejecting the entry so a hostile seam cannot escape
 * rendering.
 */
export function isRenderableEntry(value: unknown): value is RenderableEntry;
export function isRenderableEntry<T extends RenderableEntry>(
  value: unknown,
  validate: EntryGuard<T>,
): value is T;
export function isRenderableEntry<T extends RenderableEntry>(
  value: unknown,
  validate?: EntryGuard<T>,
): value is RenderableEntry | T {
  if (validate !== undefined) {
    assertValidator(validate);
  }
  if (!isRecord(value)) {
    return false;
  }
  if (!isUsableTime(value.at)) {
    return false;
  }
  if (validate === undefined) {
    return true;
  }
  try {
    return validate(value as unknown as RenderableEntry) === true;
  } catch {
    return false;
  }
}

/**
 * Read an injectable entry list defensively, filter unrenderable rows and
 * return a new list ordered by timestamp.
 *
 * A throwing or malformed seam (`list` missing, not a function, returning a
 * non-array, or throwing) produces an empty list, mirroring the pages' existing
 * defensive behavior. Input order is never mutated; equal timestamps keep
 * their original relative order because `Array.prototype.sort` is stable.
 */
export function sortedEntries<T extends RenderableEntry = RenderableEntry>(
  source: EntryListSource | null | undefined,
  options: SortedEntriesOptions<T> = {},
): T[] {
  assertRecord(options, 'Expected options.');
  const validate = options.validate;
  if (validate !== undefined) {
    assertValidator(validate);
  }
  if (source === null || source === undefined) {
    return [];
  }
  let raw: unknown;
  try {
    const list = (source as { readonly list?: unknown }).list;
    raw =
      typeof list === 'function'
        ? (list as () => unknown).call(source)
        : undefined;
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) {
    return [];
  }
  const accepted: T[] = [];
  for (const candidate of raw as readonly unknown[]) {
    if (
      validate === undefined
        ? isRenderableEntry(candidate)
        : isRenderableEntry(candidate, validate)
    ) {
      accepted.push(candidate as T);
    }
  }
  accepted.sort((left, right) => right.at - left.at);
  return accepted;
}

/* --------------------------------------------------------------------------
 * Formatting
 * ------------------------------------------------------------------------ */

/** Zero-padded local calendar and clock fields for one valid instant. */
export interface LocalDateTimeParts {
  /** Four-digit local year. */
  readonly year: string;
  /** Two-digit month, `01` to `12`. */
  readonly month: string;
  /** Two-digit day of month. */
  readonly day: string;
  /** Two-digit local hour, `00` to `23`. */
  readonly hours: string;
  /** Two-digit local minute. */
  readonly minutes: string;
  /** Two-digit local second. */
  readonly seconds: string;
}

/**
 * Read the local calendar and clock fields of one valid {@link Date}.
 *
 * Every field is zero-padded to its fixed width so callers can assemble their
 * own stable local timestamp without repeating the padding rules. An invalid
 * `Date` throws a `TypeError`; callers that need page-specific fallbacks or
 * diagnostics validate the instant before calling.
 */
export function localDateTimeParts(date: Date): LocalDateTimeParts {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new TypeError('Expected a valid Date.');
  }
  return {
    year: padDecimal(date.getFullYear(), 4),
    month: padDecimal(date.getMonth() + 1, 2),
    day: padDecimal(date.getDate(), 2),
    hours: padDecimal(date.getHours(), 2),
    minutes: padDecimal(date.getMinutes(), 2),
    seconds: padDecimal(date.getSeconds(), 2),
  };
}

const RESULT_LABELS = Object.freeze({
  won: '胜利',
  lost: '失败',
  ended: '结束',
} as const);

/**
 * Format a count defensively as a non-negative integer.
 *
 * Missing, non-finite, negative, fractional or non-numeric values degrade to a
 * floored non-negative integer, with invalid input becoming `'0'`.
 */
export function formatCount(value: unknown): string {
  if (!isUsableTime(value) || value < 0) {
    return '0';
  }
  return String(Math.floor(value));
}

/**
 * Map a report result key to its visible Chinese label.
 *
 * Only own keys of the shared label table match; unknown, missing, non-string
 * and inherited-key inputs fall back to `结果未知`.
 */
export function resultLabel(value: unknown): string {
  if (typeof value === 'string' && Object.hasOwn(RESULT_LABELS, value)) {
    return RESULT_LABELS[value as keyof typeof RESULT_LABELS];
  }
  return '结果未知';
}

/**
 * Format one recorded duration as `用时 n 秒`.
 *
 * Milliseconds round to centiseconds with at most two decimals; invalid,
 * negative or non-finite values degrade to `用时未知`. Finite values whose
 * rounded second count reaches `1e21` (for example `1e25` milliseconds or
 * `Number.MAX_VALUE`) also degrade to `用时未知` instead of letting
 * JavaScript print scientific notation, so output is always plain decimal
 * seconds.
 */
export function formatDuration(elapsedMs: unknown): string {
  if (!isUsableTime(elapsedMs) || elapsedMs < 0) {
    return '用时未知';
  }
  const seconds = Math.round(elapsedMs / 10) / 100;
  if (seconds >= 1e21) {
    return '用时未知';
  }
  // Keep the toFixed/trim path: it preserves the historical output for large
  // non-integer seconds that String(seconds) would print differently.
  const text = Number.isInteger(seconds)
    ? String(seconds)
    : seconds
        .toFixed(2)
        .replace(/0+$/, '')
        .replace(/\.$/, '');
  return `用时 ${text} 秒`;
}

/** Visible summary fields of a report card used for its text alternative. */
interface ReportCardTextSource {
  readonly gameTitle: string;
  readonly result: unknown;
  readonly primaryNumber: unknown;
  readonly secondaryNumbers?: unknown;
  readonly timeLabel: string;
}

/** Formatted primary and secondary numbers of one report card summary. */
export interface ReportNumberParts {
  readonly primary: string;
  readonly secondary: readonly string[];
}

/**
 * Format a report card's visible numbers once for every page summary.
 *
 * A missing or non-array supporting list is treated as empty, matching the
 * pages' existing tolerance for stored or injected cards.
 */
export function reportNumberParts(
  card: ReportCardTextSource,
): ReportNumberParts {
  const secondary: readonly unknown[] = Array.isArray(card.secondaryNumbers)
    ? (card.secondaryNumbers as readonly unknown[])
    : [];
  return {
    primary: formatNumber(card.primaryNumber),
    secondary: secondary.map((value) => formatNumber(value)),
  };
}

/**
 * Text alternative for a report card canvas, repeating every visible value.
 *
 * Valid cards produce the same copy the daily and report pages already paint;
 * missing or non-array supporting numbers are treated as an empty list, while
 * a missing/non-string title or time label is a programming error.
 */
export function canvasTextAlternative(card: ReportCardTextSource): string {
  assertRecord(card, 'Expected a card object.');
  if (typeof card.gameTitle !== 'string') {
    throw new TypeError('Expected a string.');
  }
  if (typeof card.timeLabel !== 'string') {
    throw new TypeError('Expected a string.');
  }
  const numbers = reportNumberParts(card);
  const secondaryText =
    numbers.secondary.length === 0
      ? ''
      : `，附加数字 ${numbers.secondary.join('、')}`;
  return [
    `${card.gameTitle}战报：结果${resultLabel(card.result)}`,
    `主数字 ${numbers.primary}${secondaryText}`,
    `时间 ${card.timeLabel}`,
  ].join('，');
}

/* --------------------------------------------------------------------------
 * Live-region markup and announcements
 * ------------------------------------------------------------------------ */

/** ARIA live roles a page region or announcement may use. */
type LiveRegionRole = 'status' | 'alert';

/** Options for {@link liveRegionMarkup}. */
interface LiveRegionMarkupOptions {
  readonly role: LiveRegionRole;
  readonly className?: string;
  readonly id?: string;
  readonly testId?: string;
  readonly live?: 'polite' | 'assertive' | 'off';
  /** Already-safe inner markup; omitted values keep an empty region. */
  readonly content?: string;
}

/** Build one `role="status"` or `role="alert"` live region. */
export function liveRegionMarkup(options: LiveRegionMarkupOptions): string {
  assertOptions(options);
  const role = oneOf(options.role, ['status', 'alert'] as const);
  const className = optionalString(options.className, true);
  const id = optionalString(options.id, true);
  const testId = optionalString(options.testId, true);
  const live =
    options.live === undefined
      ? undefined
      : oneOf(options.live, ['polite', 'assertive', 'off'] as const);
  const content = optionalString(options.content) ?? '';
  return `<p${attr('class', className)}${attr('id', id)}${attr('data-testid', testId)} role="${role}"${attr('aria-live', live)}>${content}</p>`;
}

/** Options for {@link feedbackRegionsMarkup}. */
interface FeedbackRegionsOptions {
  /** Prefix of both `data-testid` values, suffixed with `-status` / `-alert`. */
  readonly testIdPrefix: string;
  /** Optional id prefix, suffixed with `-status` / `-alert`. */
  readonly idPrefix?: string;
  /** Optional class prefix, suffixed with `-status` / `-alert`. */
  readonly classNamePrefix?: string;
}

/** Build the paired polite status and assertive alert live regions. */
export function feedbackRegionsMarkup(
  options: FeedbackRegionsOptions,
): string {
  const region = (kind: 'status' | 'alert'): string =>
    liveRegionMarkup({
      role: kind,
      className:
        options.classNamePrefix === undefined
          ? undefined
          : `${options.classNamePrefix}-${kind}`,
      id: options.idPrefix === undefined ? undefined : `${options.idPrefix}-${kind}`,
      testId: `${options.testIdPrefix}-${kind}`,
    });
  return `${region('status')}${region('alert')}`;
}

/** Options for {@link noticeMarkup}. */
interface NoticeMarkupOptions {
  readonly title: string;
  readonly detail: string;
  readonly className?: string;
  readonly testId?: string;
  readonly role?: LiveRegionRole;
}

/**
 * Build one notice live region with an escaped title and detail.
 *
 * The visible copy stays at the call site; this helper owns only the shared
 * `strong` / `span` structure so every route notice keeps the same markup and
 * escaping. The role defaults to `status`.
 */
export function noticeMarkup(options: NoticeMarkupOptions): string {
  assertOptions(options);
  const title = requireString(options.title);
  const detail = requireString(options.detail);
  const className = optionalString(options.className, true);
  const testId = optionalString(options.testId, true);
  const role = oneOf(options.role ?? 'status', ['status', 'alert'] as const);
  return liveRegionMarkup({
    role,
    className,
    testId,
    content: `<strong>${escapeHtml(title)}</strong><span>${escapeHtml(detail)}</span>`,
  });
}

/**
 * Build the shared loading status placeholder for one lazy route.
 *
 * The message is escaped; the spinner is decorative and hidden from assistive
 * technology. Callers own the route-specific loading copy.
 */
export function loadingStatusMarkup(message: string): string {
  const text = requireString(message);
  return `
    <div class="route-loading" role="status">
      <span class="spinner" aria-hidden="true"></span>
      <p>${escapeHtml(text)}</p>
    </div>
  `;
}

function requireRegion(region: unknown): Element | null {
  if (region === undefined || region === null) {
    return null;
  }
  if (!isRecord(region) || !('textContent' in region)) {
    throw new TypeError('Expected an Element.');
  }
  return region as unknown as Element;
}

/** Set one status region's text, or no-op when it is absent. */
export function announceStatus(
  region: Element | null | undefined,
  message: string,
): void {
  const target = requireRegion(region);
  requireString(message);
  if (target !== null) {
    target.textContent = message;
  }
}
