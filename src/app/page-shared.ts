/**
 * Shared building blocks for page and shell modules.
 *
 * The lobby shell and the lazily loaded pages repeat the same page-level
 * plumbing: resolving the owning `Document`, escaping HTML templates, building
 * buttons / cards / lists / empty states / rows, validating and sorting stored
 * entries without trusting an injected seam, formatting numbers, result labels,
 * durations and dates, building failure results and announcing outcomes through
 * `role="status"` / `role="alert"` regions.
 *
 * This module owns those mechanics so pages only contribute their own DOM
 * class names, test ids, copy and data mapping. Every user-facing string and
 * every page-specific class stays at the call site; helpers here take content
 * and copy as arguments and never import a page, shell or game module. The only
 * dependency is the lightweight `core/dom` escaping helper, so importing this
 * module can never pull a lazy page or a game runtime into the eager entry
 * chunk.
 */

import { escapeHtml } from '../core/dom';

/** Value an HTML attribute can carry. Boolean attributes render bare when true. */
export type HtmlAttributeValue =
  | string
  | number
  | boolean
  | null
  | undefined;

/** Attributes appended to a generated element; invalid names throw. */
export type HtmlAttributes = Readonly<Record<string, HtmlAttributeValue>>;

/** Branded raw HTML produced by {@link rawHtml} and trusted by {@link html}. */
export interface SafeHtml {
  readonly __safeHtml: true;
  readonly html: string;
}

/** Values accepted by the {@link html} template tag. */
export type HtmlValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | SafeHtml
  | readonly HtmlValue[];

const ATTRIBUTE_NAME = /^[A-Za-z_:][A-Za-z0-9_.:-]*$/;

function ensureOptions(value: unknown, name: string): void {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    throw new TypeError(`${name} requires an options object.`);
  }
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string') {
    throw new TypeError(`${name} must be a string.`);
  }
  return value;
}

function requireNonEmptyString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string.`);
  }
  return value;
}

function optionalString(
  value: unknown,
  name: string,
  nonEmpty = false,
): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  return nonEmpty
    ? requireNonEmptyString(value, name)
    : requireString(value, name);
}

function renderAttributes(attributes: HtmlAttributes | undefined): string {
  if (attributes === undefined) {
    return '';
  }
  ensureOptions(attributes, 'attributes');
  let rendered = '';
  for (const [name, value] of Object.entries(attributes)) {
    if (!ATTRIBUTE_NAME.test(name)) {
      throw new TypeError(`Invalid HTML attribute name: ${name}`);
    }
    if (value === undefined || value === null || value === false) {
      continue;
    }
    if (value === true) {
      rendered += ` ${name}`;
      continue;
    }
    if (typeof value !== 'string' && typeof value !== 'number') {
      throw new TypeError(`Invalid value for HTML attribute: ${name}`);
    }
    rendered += ` ${name}="${escapeHtml(String(value))}"`;
  }
  return rendered;
}

function joinClasses(parts: readonly (string | undefined)[]): string {
  return parts
    .filter((part): part is string => part !== undefined && part.length > 0)
    .join(' ');
}

function testIdAttribute(testId: string | undefined): string {
  return testId === undefined ? '' : ` data-testid="${escapeHtml(testId)}"`;
}

interface DateLike {
  getTime(): number;
}

function isDateLike(value: unknown): value is DateLike & Date {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.prototype.toString.call(value) === '[object Date]'
  );
}

function toValidDate(value: unknown): Date | null {
  let date: Date;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return null;
    }
    date = new Date(value);
  } else if (isDateLike(value)) {
    date = new Date(value.getTime());
  } else {
    return null;
  }
  return Number.isFinite(date.getTime()) ? date : null;
}

function supportsLocalYear(date: Date): boolean {
  const year = date.getFullYear();
  return year >= 0 && year <= 9999;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function localDatePart(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  return `${year}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/* --------------------------------------------------------------------------
 * Document
 * ------------------------------------------------------------------------ */

function isDocumentCandidate(value: unknown): value is Document {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as {
    readonly createElement?: unknown;
    readonly querySelector?: unknown;
  };
  return (
    typeof candidate.createElement === 'function' &&
    typeof candidate.querySelector === 'function'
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
  if (typeof pageName !== 'string' || pageName.length === 0) {
    throw new TypeError('pageName must be a non-empty string.');
  }
  if (candidate !== undefined) {
    if (!isDocumentCandidate(candidate)) {
      throw new TypeError(`${pageName}需要一个有效的 Document`);
    }
    return candidate;
  }
  const ambient = globalThis.document as Document | null | undefined;
  if (ambient === undefined || ambient === null) {
    throw new Error(`${pageName}需要在浏览器文档中渲染`);
  }
  return ambient;
}

/* --------------------------------------------------------------------------
 * HTML escaping template
 * ------------------------------------------------------------------------ */

/** Mark one already-safe HTML string so {@link html} inserts it verbatim. */
export function rawHtml(value: string): SafeHtml {
  if (typeof value !== 'string') {
    throw new TypeError('rawHtml expects a string.');
  }
  return Object.freeze({ __safeHtml: true as const, html: value });
}

function isSafeHtml(value: unknown): value is SafeHtml {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { readonly __safeHtml?: unknown }).__safeHtml === true &&
    typeof (value as { readonly html?: unknown }).html === 'string'
  );
}

function htmlValue(value: HtmlValue, depth: number): string {
  if (depth > 64) {
    throw new TypeError('html template nesting is too deep.');
  }
  if (value === null || value === undefined || value === false) {
    return '';
  }
  if (value === true) {
    return 'true';
  }
  if (typeof value === 'string') {
    return escapeHtml(value);
  }
  if (typeof value === 'number') {
    return escapeHtml(String(value));
  }
  if (Array.isArray(value)) {
    return (value as readonly HtmlValue[])
      .map((item) => htmlValue(item, depth + 1))
      .join('');
  }
  if (isSafeHtml(value)) {
    return value.html;
  }
  throw new TypeError('Unsupported value in html template.');
}

/**
 * Tagged template that escapes every interpolation by default.
 *
 * Static template text is trusted markup; plain strings, numbers and arrays of
 * values are passed through {@link escapeHtml}, booleans render as `'true'` /
 * `''` and markup produced by another helper is wrapped in {@link rawHtml} to
 * opt out of escaping.
 */
export function html(
  strings: TemplateStringsArray,
  ...values: readonly HtmlValue[]
): string {
  const segments: unknown = strings;
  if (!Array.isArray(segments)) {
    throw new TypeError('html must be used as a template tag.');
  }
  const parts: readonly unknown[] = segments;
  if (parts.some((part) => typeof part !== 'string')) {
    throw new TypeError('html template segments must be strings.');
  }
  if (parts.length !== values.length + 1) {
    throw new TypeError('html template values do not match its segments.');
  }
  let output = '';
  for (let index = 0; index < parts.length; index += 1) {
    output += parts[index] as string;
    if (index < values.length) {
      output += htmlValue(values[index] as HtmlValue, 0);
    }
  }
  return output;
}

/* --------------------------------------------------------------------------
 * Page skeletons: buttons, cards, actions, lists, empty states and rows
 * ------------------------------------------------------------------------ */

/** Shared button look; pages may append their own class names. */
export type ButtonVariant = 'primary' | 'ghost';

/** Options for {@link buttonMarkup}. */
export interface ButtonMarkupOptions {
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
  ensureOptions(options, 'buttonMarkup');
  const content = requireString(options.content, 'buttonMarkup content');
  const variant = options.variant ?? 'ghost';
  if (variant !== 'primary' && variant !== 'ghost') {
    throw new TypeError('buttonMarkup variant must be primary or ghost.');
  }
  const extraClass = optionalString(options.className, 'buttonMarkup className');
  const testId = optionalString(options.testId, 'buttonMarkup testId', true);
  const describedBy = optionalString(
    options.describedBy,
    'buttonMarkup describedBy',
    true,
  );
  const ariaLabel = optionalString(options.ariaLabel, 'buttonMarkup ariaLabel');
  const href = options.href;
  if (href !== undefined) {
    requireNonEmptyString(href, 'buttonMarkup href');
  }
  const disabled = options.disabled;
  if (disabled !== undefined && typeof disabled !== 'boolean') {
    throw new TypeError('buttonMarkup disabled must be a boolean.');
  }
  if (href !== undefined && disabled === true) {
    throw new TypeError('buttonMarkup cannot combine href with disabled.');
  }
  const expanded = options.expanded;
  if (expanded !== undefined && typeof expanded !== 'boolean') {
    throw new TypeError('buttonMarkup expanded must be a boolean.');
  }
  const type = options.type ?? 'button';
  if (type !== 'button' && type !== 'submit' && type !== 'reset') {
    throw new TypeError('buttonMarkup type must be button, submit or reset.');
  }
  const className = joinClasses(['button', `button--${variant}`, extraClass]);
  const testIdAttr = testIdAttribute(testId);
  const describedByAttr =
    describedBy === undefined
      ? ''
      : ` aria-describedby="${escapeHtml(describedBy)}"`;
  const expandedAttr =
    expanded === undefined ? '' : ` aria-expanded="${expanded}"`;
  const ariaLabelAttr =
    ariaLabel === undefined ? '' : ` aria-label="${escapeHtml(ariaLabel)}"`;
  const attributes = renderAttributes(options.attributes);
  if (href !== undefined) {
    return `<a class="${escapeHtml(className)}" href="${escapeHtml(href)}"${testIdAttr}${describedByAttr}${expandedAttr}${ariaLabelAttr}${attributes}>${content}</a>`;
  }
  const disabledAttr = disabled === true ? ' disabled' : '';
  return `<button class="${escapeHtml(className)}" type="${type}"${testIdAttr}${disabledAttr}${describedByAttr}${expandedAttr}${ariaLabelAttr}${attributes}>${content}</button>`;
}

/** Tags a {@link cardMarkup} skeleton may use. */
export type CardTag = 'article' | 'section' | 'div' | 'a';

/** Options for {@link cardMarkup}. */
export interface CardMarkupOptions {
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
  ensureOptions(options, 'cardMarkup');
  const content = requireString(options.content, 'cardMarkup content');
  const className = requireNonEmptyString(
    options.className,
    'cardMarkup className',
  );
  const href = options.href;
  if (href !== undefined) {
    requireNonEmptyString(href, 'cardMarkup href');
  }
  const tag: unknown = options.tag ?? (href !== undefined ? 'a' : 'article');
  if (
    tag !== 'article' &&
    tag !== 'section' &&
    tag !== 'div' &&
    tag !== 'a'
  ) {
    throw new TypeError('cardMarkup tag must be article, section, div or a.');
  }
  if (tag === 'a' && href === undefined) {
    throw new TypeError('cardMarkup requires href for an anchor card.');
  }
  if (tag !== 'a' && href !== undefined) {
    throw new TypeError('cardMarkup href is only valid for an anchor card.');
  }
  const testId = optionalString(options.testId, 'cardMarkup testId', true);
  const ariaLabelledBy = optionalString(
    options.ariaLabelledBy,
    'cardMarkup ariaLabelledBy',
    true,
  );
  const hrefAttr =
    href === undefined ? '' : ` href="${escapeHtml(href)}"`;
  const labelledByAttr =
    ariaLabelledBy === undefined
      ? ''
      : ` aria-labelledby="${escapeHtml(ariaLabelledBy)}"`;
  return `<${tag} class="${escapeHtml(className)}"${hrefAttr}${testIdAttribute(testId)}${labelledByAttr}${renderAttributes(options.attributes)}>${content}</${tag}>`;
}

/** Roles accepted by {@link actionsMarkup}. */
export type ActionsRole =
  | 'group'
  | 'toolbar'
  | 'menu'
  | 'none'
  | 'presentation';

/** Options for {@link actionsMarkup}. */
export interface ActionsMarkupOptions {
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
  ensureOptions(options, 'actionsMarkup');
  const className = requireNonEmptyString(
    options.className,
    'actionsMarkup className',
  );
  if (!Array.isArray(options.items)) {
    throw new TypeError('actionsMarkup items must be an array.');
  }
  const role = options.role;
  if (
    role !== undefined &&
    role !== 'group' &&
    role !== 'toolbar' &&
    role !== 'menu' &&
    role !== 'none' &&
    role !== 'presentation'
  ) {
    throw new TypeError('actionsMarkup role is invalid.');
  }
  const testId = optionalString(options.testId, 'actionsMarkup testId', true);
  const ariaLabel = optionalString(
    options.ariaLabel,
    'actionsMarkup ariaLabel',
    true,
  );
  const items: string[] = [];
  for (const item of options.items as readonly unknown[]) {
    if (item === false || item === null || item === undefined) {
      continue;
    }
    if (typeof item !== 'string') {
      throw new TypeError('actionsMarkup items must be strings or falsy.');
    }
    items.push(item);
  }
  const roleAttr = role === undefined ? '' : ` role="${role}"`;
  const ariaLabelAttr =
    ariaLabel === undefined
      ? ''
      : ` aria-label="${escapeHtml(ariaLabel)}"`;
  return `<div class="${escapeHtml(className)}"${testIdAttribute(testId)}${roleAttr}${ariaLabelAttr}${renderAttributes(options.attributes)}>${items.join('')}</div>`;
}

/** Options for {@link listMarkup}. */
export interface ListMarkupOptions<T> {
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
  ensureOptions(options, 'listMarkup');
  const className = requireNonEmptyString(
    options.className,
    'listMarkup className',
  );
  if (!Array.isArray(options.items)) {
    throw new TypeError('listMarkup items must be an array.');
  }
  if (typeof options.item !== 'function') {
    throw new TypeError('listMarkup item must be a function.');
  }
  const testId = optionalString(options.testId, 'listMarkup testId', true);
  const ariaLabel = optionalString(
    options.ariaLabel,
    'listMarkup ariaLabel',
    true,
  );
  const items = options.items as readonly T[];
  const rendered = items
    .map((item, index) => {
      const markup = options.item(item, index);
      if (typeof markup !== 'string') {
        throw new TypeError('listMarkup item must return a string.');
      }
      return markup;
    })
    .join('');
  const ariaLabelAttr =
    ariaLabel === undefined
      ? ''
      : ` aria-label="${escapeHtml(ariaLabel)}"`;
  return `<ul class="${escapeHtml(className)}"${testIdAttribute(testId)}${ariaLabelAttr}${renderAttributes(options.attributes)}>${rendered}</ul>`;
}

/** Options for {@link emptyMarkup}. */
export interface EmptyStateOptions {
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
  ensureOptions(options, 'emptyMarkup');
  const className = requireNonEmptyString(
    options.className,
    'emptyMarkup className',
  );
  const title = requireString(options.title, 'emptyMarkup title');
  const text = optionalString(options.text, 'emptyMarkup text');
  const actions = optionalString(options.actions, 'emptyMarkup actions');
  const testId = optionalString(options.testId, 'emptyMarkup testId', true);
  const tabIndex = options.tabIndex;
  if (
    tabIndex !== undefined &&
    (typeof tabIndex !== 'number' || !Number.isInteger(tabIndex))
  ) {
    throw new TypeError('emptyMarkup tabIndex must be an integer.');
  }
  const role = optionalString(options.role, 'emptyMarkup role', true);
  const titleClassName =
    optionalString(
      options.titleClassName,
      'emptyMarkup titleClassName',
      true,
    ) ?? `${className}-title`;
  const textClassName =
    optionalString(
      options.textClassName,
      'emptyMarkup textClassName',
      true,
    ) ?? `${className}-text`;
  const actionsClassName =
    optionalString(
      options.actionsClassName,
      'emptyMarkup actionsClassName',
      true,
    ) ?? `${className}-actions`;
  const tabIndexAttr =
    tabIndex === undefined ? '' : ` tabindex="${tabIndex}"`;
  const roleAttr = role === undefined ? '' : ` role="${escapeHtml(role)}"`;
  const titleMarkup = `<p class="${escapeHtml(titleClassName)}">${escapeHtml(title)}</p>`;
  const textMarkup =
    text === undefined
      ? ''
      : `<p class="${escapeHtml(textClassName)}">${escapeHtml(text)}</p>`;
  const actionsMarkup =
    actions === undefined
      ? ''
      : `<div class="${escapeHtml(actionsClassName)}">${actions}</div>`;
  return `<div class="${escapeHtml(className)}"${testIdAttribute(testId)}${tabIndexAttr}${roleAttr}${renderAttributes(options.attributes)}>${titleMarkup}${textMarkup}${actionsMarkup}</div>`;
}

/** Options for {@link entryMarkup}. */
export interface EntryMarkupOptions {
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
  ensureOptions(options, 'entryMarkup');
  const className = requireNonEmptyString(
    options.className,
    'entryMarkup className',
  );
  const itemClassName = requireNonEmptyString(
    options.itemClassName,
    'entryMarkup itemClassName',
  );
  const content = requireString(options.content, 'entryMarkup content');
  const testId = optionalString(options.testId, 'entryMarkup testId', true);
  const itemTestId = optionalString(
    options.itemTestId,
    'entryMarkup itemTestId',
    true,
  );
  const openContent = optionalString(
    options.openContent,
    'entryMarkup openContent',
  );
  const unavailableContent = optionalString(
    options.unavailableContent,
    'entryMarkup unavailableContent',
  );
  const href = options.href;
  if (href !== undefined && href !== null) {
    requireNonEmptyString(href, 'entryMarkup href');
  }
  const itemAttributes = `<li class="${escapeHtml(itemClassName)}"${testIdAttribute(itemTestId)}${renderAttributes(options.itemAttributes)}>`;
  const entryTestId = testIdAttribute(testId);
  const attributes = renderAttributes(options.attributes);
  if (href !== undefined && href !== null) {
    return `${itemAttributes}<a class="${escapeHtml(className)}" href="${escapeHtml(href)}"${entryTestId}${attributes}>${content}${openContent ?? ''}</a></li>`;
  }
  return `${itemAttributes}<div class="${escapeHtml(className)} ${escapeHtml(className)}--unavailable"${entryTestId} aria-disabled="true"${attributes}>${content}${unavailableContent ?? ''}</div></li>`;
}

/* --------------------------------------------------------------------------
 * Stored-entry validation and sorting
 * ------------------------------------------------------------------------ */

/** Minimum shape a renderable stored entry carries: a finite timestamp. */
export interface RenderableEntry {
  readonly at: number;
}

/** Optional page-specific guard applied after the base timestamp check. */
export type EntryGuard<T extends RenderableEntry = RenderableEntry> = (
  entry: RenderableEntry,
) => entry is T;

/** Minimal read seam for a stored-entry list. */
export interface EntryListSource {
  list(): unknown;
}

/** Options for {@link sortedEntries}. */
export interface SortedEntriesOptions<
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
  if (validate !== undefined && typeof validate !== 'function') {
    throw new TypeError('isRenderableEntry validate must be a function.');
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    return false;
  }
  const at = (value as { readonly at?: unknown }).at;
  if (typeof at !== 'number' || !Number.isFinite(at)) {
    return false;
  }
  if (validate === undefined) {
    return true;
  }
  try {
    return validate(value as RenderableEntry) === true;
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
  if (
    typeof options !== 'object' ||
    options === null ||
    Array.isArray(options)
  ) {
    throw new TypeError('sortedEntries options must be an object.');
  }
  const newestFirst = options.newestFirst ?? true;
  if (typeof newestFirst !== 'boolean') {
    throw new TypeError('sortedEntries newestFirst must be a boolean.');
  }
  const validate = options.validate;
  if (validate !== undefined && typeof validate !== 'function') {
    throw new TypeError('sortedEntries validate must be a function.');
  }
  if (source === null || source === undefined) {
    return [];
  }
  let raw: unknown;
  try {
    if (typeof source !== 'object' && typeof source !== 'function') {
      return [];
    }
    const list = (source as { readonly list?: unknown }).list;
    if (typeof list !== 'function') {
      return [];
    }
    raw = (list as () => unknown).call(source);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) {
    return [];
  }
  const accepted: T[] = [];
  for (const candidate of raw as readonly unknown[]) {
    if (!isRenderableEntry(candidate)) {
      continue;
    }
    if (validate !== undefined) {
      let acceptedByGuard = false;
      try {
        acceptedByGuard = validate(candidate) === true;
      } catch {
        acceptedByGuard = false;
      }
      if (!acceptedByGuard) {
        continue;
      }
    }
    accepted.push(candidate as T);
  }
  accepted.sort((left, right) =>
    newestFirst ? right.at - left.at : left.at - right.at,
  );
  return accepted;
}

/* --------------------------------------------------------------------------
 * Formatting
 * ------------------------------------------------------------------------ */

/** Visible result labels shared by every report card surface. */
export const RESULT_LABELS = Object.freeze({
  won: '胜利',
  lost: '失败',
  ended: '结束',
} as const);

/** One known report outcome key. */
export type ReportResult = keyof typeof RESULT_LABELS;

/**
 * Format one card number exactly as the shared renderer paints it.
 *
 * Fractions round to at most three decimals; non-finite or non-numeric values
 * degrade to `'0'` instead of painting `NaN`.
 */
export function formatNumber(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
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
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return '0';
  }
  return String(Math.floor(value));
}

/**
 * Map a report result key to its visible Chinese label.
 *
 * Only own keys of {@link RESULT_LABELS} match; unknown, missing, non-string
 * and inherited-key inputs fall back to `结果未知`.
 */
export function resultLabel(value: unknown): string {
  if (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(RESULT_LABELS, value)
  ) {
    return RESULT_LABELS[value as ReportResult];
  }
  return '结果未知';
}

/**
 * Format one recorded duration as `用时 n 秒`.
 *
 * Milliseconds round to centiseconds with at most two decimals; invalid,
 * negative or non-finite values degrade to `用时未知`.
 */
export function formatDuration(elapsedMs: unknown): string {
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

/** Format a date-like value as a local `YYYY-MM-DD` key, or `null` when invalid. */
export function formatLocalDate(value: unknown): string | null {
  const date = toValidDate(value);
  if (date === null || !supportsLocalYear(date)) {
    return null;
  }
  return localDatePart(date);
}

/** Format a date-like value as a local `YYYY-MM-DD HH:mm` label, or `null`. */
export function formatLocalDateTime(value: unknown): string | null {
  const date = toValidDate(value);
  if (date === null || !supportsLocalYear(date)) {
    return null;
  }
  return `${localDatePart(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Format a date-like value as an ISO 8601 timestamp (UTC), or `null`. */
export function formatIsoDateTime(value: unknown): string | null {
  const date = toValidDate(value);
  return date === null ? null : date.toISOString();
}

/** Visible summary fields of a report card used for its text alternative. */
export interface ReportCardTextSource {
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
  if (
    typeof card !== 'object' ||
    card === null ||
    Array.isArray(card)
  ) {
    throw new TypeError('canvasTextAlternative expects a card object.');
  }
  if (typeof card.gameTitle !== 'string') {
    throw new TypeError('canvasTextAlternative gameTitle must be a string.');
  }
  if (typeof card.timeLabel !== 'string') {
    throw new TypeError('canvasTextAlternative timeLabel must be a string.');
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
export interface FailureResult<TCode extends string = string> {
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
  if (typeof code !== 'string' || code.length === 0) {
    throw new TypeError('failure code must be a non-empty string.');
  }
  if (typeof reason !== 'string' || reason.length === 0) {
    throw new TypeError('failure reason must be a non-empty string.');
  }
  return { ok: false, code, reason };
}

/* --------------------------------------------------------------------------
 * Live-region markup and announcements
 * ------------------------------------------------------------------------ */

/** ARIA live roles a page region or announcement may use. */
export type LiveRegionRole = 'status' | 'alert';

/** Options for {@link liveRegionMarkup}. */
export interface LiveRegionMarkupOptions {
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
  ensureOptions(options, 'liveRegionMarkup');
  const role = options.role;
  if (role !== 'status' && role !== 'alert') {
    throw new TypeError('liveRegionMarkup role must be status or alert.');
  }
  const tag: unknown = options.tag ?? 'p';
  if (tag !== 'p' && tag !== 'div' && tag !== 'span') {
    throw new TypeError('liveRegionMarkup tag must be p, div or span.');
  }
  const className = optionalString(
    options.className,
    'liveRegionMarkup className',
    true,
  );
  const id = optionalString(options.id, 'liveRegionMarkup id', true);
  const testId = optionalString(
    options.testId,
    'liveRegionMarkup testId',
    true,
  );
  const live = options.live;
  if (
    live !== undefined &&
    live !== 'polite' &&
    live !== 'assertive' &&
    live !== 'off'
  ) {
    throw new TypeError('liveRegionMarkup live must be polite, assertive or off.');
  }
  const atomic = options.atomic;
  if (atomic !== undefined && typeof atomic !== 'boolean') {
    throw new TypeError('liveRegionMarkup atomic must be a boolean.');
  }
  const classAttr =
    className === undefined ? '' : ` class="${escapeHtml(className)}"`;
  const idAttr = id === undefined ? '' : ` id="${escapeHtml(id)}"`;
  const liveAttr = live === undefined ? '' : ` aria-live="${live}"`;
  const atomicAttr =
    atomic === undefined ? '' : ` aria-atomic="${atomic}"`;
  return `<${tag}${classAttr}${idAttr}${testIdAttribute(testId)} role="${role}"${liveAttr}${atomicAttr}${renderAttributes(options.attributes)}></${tag}>`;
}

function resolveRegion(
  region: Element | null | undefined,
  name: string,
): Element | null {
  if (region === undefined || region === null) {
    return null;
  }
  if (
    typeof region !== 'object' ||
    !('textContent' in region)
  ) {
    throw new TypeError(`${name} region must be an Element.`);
  }
  return region;
}

function requireMessage(message: string, name: string): string {
  if (typeof message !== 'string') {
    throw new TypeError(`${name} message must be a string.`);
  }
  return message;
}

/** Set one status region's text, or no-op when it is absent. */
export function announceStatus(
  region: Element | null | undefined,
  message: string,
): void {
  const target = resolveRegion(region, 'announceStatus');
  const text = requireMessage(message, 'announceStatus');
  if (target !== null) {
    target.textContent = text;
  }
}

/** Set one alert region's text, or no-op when it is absent. */
export function announceAlert(
  region: Element | null | undefined,
  message: string,
): void {
  const target = resolveRegion(region, 'announceAlert');
  const text = requireMessage(message, 'announceAlert');
  if (target !== null) {
    target.textContent = text;
  }
}

/** The two live regions one page keeps for success and failure outcomes. */
export interface LiveRegionPair {
  readonly status?: Element | null;
  readonly alert?: Element | null;
}

/**
 * Paint a pair of status / alert regions for one outcome.
 *
 * Both regions are cleared first so stale copy never lingers; then `kind`
 * selects which region receives `message`. `null` (or `undefined`) only clears
 * both regions.
 */
export function announce(
  regions: LiveRegionPair,
  kind: LiveRegionRole | null,
  message: string,
): void {
  if (
    typeof regions !== 'object' ||
    regions === null ||
    Array.isArray(regions)
  ) {
    throw new TypeError('announce regions must be an object.');
  }
  if (
    kind !== null &&
    kind !== undefined &&
    kind !== 'status' &&
    kind !== 'alert'
  ) {
    throw new TypeError('announce kind must be status, alert or null.');
  }
  const text = requireMessage(message, 'announce');
  if (regions.status !== undefined && regions.status !== null) {
    announceStatus(regions.status, '');
  }
  if (regions.alert !== undefined && regions.alert !== null) {
    announceAlert(regions.alert, '');
  }
  if (kind === 'status') {
    announceStatus(regions.status, text);
  } else if (kind === 'alert') {
    announceAlert(regions.alert, text);
  }
}
