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
 * and copy as arguments and never import a page, shell or game module. The only
 * dependency is the lightweight `core/dom` escaping helper, so importing this
 * module can never pull a lazy page or a game runtime into the eager entry
 * chunk.
 */

import { escapeHtml, resolveDocument } from '../core/dom';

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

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

function isElementFactory(
  value: unknown,
): value is Record<string, unknown> & {
  createElement: Document['createElement'];
} {
  return isRecord(value) && typeof value.createElement === 'function';
}

function isDocumentCandidate(value: unknown): value is Document {
  return (
    isElementFactory(value) && typeof value.querySelector === 'function'
  );
}

/**
 * Return the injected document or the ambient browser one.
 *
 * `pageName` is the caller's page label, e.g. `战绩册页面`; it keeps the
 * existing Chinese error message when no document exists. Passing a value that
 * is not a document-like object is a programming error and throws a
 * `TypeError` instead of failing later with an obscure property access.
 */
export function requireDocument(
  candidate?: Document,
  pageName = '页面',
): Document {
  requireNonEmptyString(pageName, 'Expected a page name.');
  if (candidate !== undefined) {
    if (!isDocumentCandidate(candidate)) {
      throw new TypeError(`${pageName}需要一个有效的 Document`);
    }
    return candidate;
  }
  return resolveDocument(undefined, `${pageName}需要在浏览器文档中渲染`);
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
  if (!isElementFactory(doc)) {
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
  /** Button `type`; defaults to `button`. */
  readonly type?: 'button' | 'submit' | 'reset';
  /** Only valid for a button; throws when combined with `href`. */
  readonly disabled?: boolean;
  readonly describedBy?: string;
  readonly expanded?: boolean;
  readonly ariaLabel?: string;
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
  const ariaLabel = optionalString(options.ariaLabel);
  const href = options.href;
  if (href !== undefined) {
    requireNonEmptyString(href);
  }
  const disabled = optionalBoolean(options.disabled);
  if (href !== undefined && disabled === true) {
    throw new TypeError('buttonMarkup cannot combine href with disabled.');
  }
  const expanded = optionalBoolean(options.expanded);
  const type =
    options.type == null
      ? 'button'
      : oneOf(options.type, ['button', 'submit', 'reset'] as const);
  const className = extraClass
    ? `button button--${variant} ${extraClass}`
    : `button button--${variant}`;
  const trailing = `${attr('aria-describedby', describedBy)}${attr('aria-expanded', expanded)}${attr('aria-label', ariaLabel)}${renderAttributes(options.attributes)}`;
  const testIdAttr = attr('data-testid', testId);
  if (href !== undefined) {
    return `<a class="${escapeHtml(className)}" href="${escapeHtml(href)}"${testIdAttr}${trailing}>${content}</a>`;
  }
  return `<button class="${escapeHtml(className)}" type="${type}"${testIdAttr}${disabled === true ? ' disabled' : ''}${trailing}>${content}</button>`;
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

/** Roles accepted by {@link actionsMarkup}. */
type ActionsRole =
  | 'group'
  | 'toolbar'
  | 'menu'
  | 'none'
  | 'presentation';

/** Options for {@link actionsMarkup}. */
interface ActionsMarkupOptions {
  readonly className: string;
  /** Pre-built actions; false / null / undefined entries are omitted. */
  readonly items: readonly (string | false | null | undefined)[];
  readonly testId?: string;
  readonly role?: ActionsRole;
  readonly ariaLabel?: string;
  readonly attributes?: HtmlAttributes;
}

/** Build one action-group container from already-built button/link markup. */
export function actionsMarkup(options: ActionsMarkupOptions): string {
  assertOptions(options);
  const className = requireNonEmptyString(options.className);
  if (!Array.isArray(options.items)) {
    throw new TypeError('Expected an action list.');
  }
  const role =
    options.role === undefined
      ? undefined
      : oneOf(options.role, [
          'group',
          'toolbar',
          'menu',
          'none',
          'presentation',
        ] as const);
  const testId = optionalString(options.testId, true);
  const ariaLabel = optionalString(options.ariaLabel, true);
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
  return `<div class="${escapeHtml(className)}"${attr('data-testid', testId)}${role === undefined ? '' : ` role="${role}"`}${attr('aria-label', ariaLabel)}${renderAttributes(options.attributes)}>${items.join('')}</div>`;
}

/** Options for {@link listMarkup}. */
interface ListMarkupOptions<T> {
  readonly className: string;
  readonly items: readonly T[];
  /** Render one list item, including its `<li>` wrapper. */
  readonly item: (item: T, index: number) => string;
  readonly testId?: string;
  readonly ariaLabel?: string;
  readonly attributes?: HtmlAttributes;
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
  const ariaLabel = optionalString(options.ariaLabel, true);
  const rendered = options.items
    .map((item, index) => {
      const markup = options.item(item, index);
      if (typeof markup !== 'string') {
        throw new TypeError('Expected rendered item markup.');
      }
      return markup;
    })
    .join('');
  return `<ul class="${escapeHtml(className)}"${attr('data-testid', testId)}${attr('aria-label', ariaLabel)}${renderAttributes(options.attributes)}>${rendered}</ul>`;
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
  readonly role?: string;
  /** Override the default `<className>-title` class. */
  readonly titleClassName?: string;
  /** Override the default `<className>-text` class. */
  readonly textClassName?: string;
  /** Override the default `<className>-actions` class. */
  readonly actionsClassName?: string;
  readonly attributes?: HtmlAttributes;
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
  const role = optionalString(options.role, true);
  const titleClassName =
    optionalString(options.titleClassName, true) ?? `${className}-title`;
  const textClassName =
    optionalString(options.textClassName, true) ?? `${className}-text`;
  const actionsClassName =
    optionalString(options.actionsClassName, true) ?? `${className}-actions`;
  const titleMarkup = `<p class="${escapeHtml(titleClassName)}">${escapeHtml(title)}</p>`;
  const textMarkup =
    text === undefined
      ? ''
      : `<p class="${escapeHtml(textClassName)}">${escapeHtml(text)}</p>`;
  const actionsMarkup =
    actions === undefined
      ? ''
      : `<div class="${escapeHtml(actionsClassName)}">${actions}</div>`;
  return `<div class="${escapeHtml(className)}"${attr('data-testid', testId)}${tabIndex === undefined ? '' : ` tabindex="${tabIndex}"`}${attr('role', role)}${renderAttributes(options.attributes)}>${titleMarkup}${textMarkup}${actionsMarkup}</div>`;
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
  readonly itemAttributes?: HtmlAttributes;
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
  const itemMarkup = `<li class="${escapeHtml(itemClassName)}"${attr('data-testid', itemTestId)}${renderAttributes(options.itemAttributes)}>`;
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
  /** Defaults to true (newest first). */
  readonly newestFirst?: boolean;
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
  if (!isFiniteNumber(value.at)) {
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
  const newestFirst = options.newestFirst ?? true;
  if (typeof newestFirst !== 'boolean') {
    throw new TypeError('Expected a boolean.');
  }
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
  accepted.sort((left, right) =>
    newestFirst ? right.at - left.at : left.at - right.at,
  );
  return accepted;
}

/* --------------------------------------------------------------------------
 * Formatting
 * ------------------------------------------------------------------------ */

const RESULT_LABELS = Object.freeze({
  won: '胜利',
  lost: '失败',
  ended: '结束',
} as const);

/**
 * Format one card number exactly as the shared renderer paints it.
 *
 * Fractions round to at most three decimals; non-finite or non-numeric values
 * degrade to `'0'` instead of painting `NaN`.
 */
export function formatNumber(value: unknown): string {
  if (!isFiniteNumber(value)) {
    return '0';
  }
  if (Number.isInteger(value)) {
    return `${value}`;
  }
  return `${Math.round(value * 1000) / 1000}`;
}

/**
 * Format a count defensively as a non-negative integer.
 *
 * Missing, non-finite, negative, fractional or non-numeric values degrade to a
 * floored non-negative integer, with invalid input becoming `'0'`.
 */
export function formatCount(value: unknown): string {
  if (!isFiniteNumber(value) || value < 0) {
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
  if (!isFiniteNumber(elapsedMs) || elapsedMs < 0) {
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
  const secondary: readonly unknown[] = Array.isArray(card.secondaryNumbers)
    ? (card.secondaryNumbers as readonly unknown[])
    : [];
  const secondaryText =
    secondary.length === 0
      ? ''
      : `，附加数字 ${secondary.map((value) => formatNumber(value)).join('、')}`;
  return [
    `${card.gameTitle}战报：结果${resultLabel(card.result)}`,
    `主数字 ${formatNumber(card.primaryNumber)}${secondaryText}`,
    `时间 ${card.timeLabel}`,
  ].join('，');
}

/** Failed operation result with a machine code and non-empty user reason. */
interface FailureResult<TCode extends string = string> {
  readonly ok: false;
  readonly code: TCode;
  readonly reason: string;
}

/**
 * Construct one failed result for save import/export style outcomes.
 *
 * Both `code` and `reason` must be non-empty strings; the returned object keeps
 * the caller's literal code type.
 */
export function failure<TCode extends string = string>(
  code: TCode,
  reason: string,
): FailureResult<TCode> {
  requireNonEmptyString(code);
  requireNonEmptyString(reason);
  return { ok: false, code, reason };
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
  readonly atomic?: boolean;
  /** Element tag; defaults to `p`. */
  readonly tag?: 'p' | 'div' | 'span';
  readonly attributes?: HtmlAttributes;
}

/** Build one empty `role="status"` or `role="alert"` live region. */
export function liveRegionMarkup(options: LiveRegionMarkupOptions): string {
  assertOptions(options);
  const role = oneOf(options.role, ['status', 'alert'] as const);
  const tag =
    options.tag == null
      ? 'p'
      : oneOf(options.tag, ['p', 'div', 'span'] as const);
  const className = optionalString(options.className, true);
  const id = optionalString(options.id, true);
  const testId = optionalString(options.testId, true);
  const live =
    options.live === undefined
      ? undefined
      : oneOf(options.live, ['polite', 'assertive', 'off'] as const);
  const atomic = optionalBoolean(options.atomic);
  return `<${tag}${attr('class', className)}${attr('id', id)}${attr('data-testid', testId)} role="${role}"${attr('aria-live', live)}${attr('aria-atomic', atomic)}${renderAttributes(options.attributes)}></${tag}>`;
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
