/**
 * Save-file import: validate one selected file, ask for confirmation, replace
 * the local `playground:v1:` data.
 *
 * This module owns the browser-facing half of the #904 import flow and never
 * re-implements the save contract. {@link parseSaveFile} from
 * `src/share/save-file.ts` validates the file before anything is shown, and
 * {@link applySaveFile} with `{ mode: 'replace' }` performs the whole
 * replacement only after the player confirms. Parsing the text here is not a
 * second set of rules: it is the same function the write path calls again, used
 * once to produce the confirmation's key count and the specific Chinese
 * rejection reason.
 *
 * The size guard runs before any read: a file whose injected `size` is over
 * {@link SAVE_FILE_MAX_BYTES} (524288 bytes, 512 KiB) is rejected without
 * calling `text()`, so a huge or hostile file never becomes one unbounded
 * string. A file that under-reports its size still lands in
 * {@link parseSaveFile}'s own byte ceiling.
 *
 * Storage, document and clock are injected. The module never reads the global
 * `localStorage`, never reads `Date.now` and never touches the network
 * (`fetch`, XHR or WebSocket). It writes through {@link applySaveFile} only, so
 * no key outside `playground:v1:` can be touched, and a rejected file leaves
 * every stored key byte-for-byte unchanged.
 *
 * The confirmation layer is created in the injected document and appended to
 * its body: an overlay whose dialog has `role="alertdialog"`, the exact copy
 * `将用存档里的 N 个键整份覆盖本机数据。`, a 「取消」 button focused by default
 * and a 「确认导入」 button. Escape cancels. While the layer is open every other
 * top-level body node is `inert` and Tab / Shift+Tab cycle between the dialog's
 * controls instead of reaching the page behind it; closing restores the
 * recorded `inert` values. An optional {@link SaveImportOptions.signal}
 * cancels the layer, whether it aborts before opening (the DOM is then left
 * untouched) or while the layer is open. Focus returns to where it was when
 * the layer closes. Page CSS can style the classes `save-import-overlay`,
 * `save-import-dialog`, `save-import-actions`, `save-import-cancel` and
 * `save-import-confirm`; tests can address `data-testid="save-import-overlay"`,
 * `save-import-cancel` and `save-import-confirm`.
 */

import {
  SAVE_FILE_FORMAT,
  SAVE_FILE_KEY_PREFIX,
  SAVE_FILE_MAX_BYTES,
  SAVE_FILE_MAX_KEYS,
  SAVE_FILE_VERSION,
  applySaveFile,
  parseSaveFile,
  type SaveFileApplyResult,
  type SaveFileErrorCode,
  type SaveFileStorage,
} from '../share/save-file';

/** The save-file ceiling expressed in KiB, for the user-facing copy. */
const SAVE_FILE_MAX_KIB = SAVE_FILE_MAX_BYTES / 1024;

/**
 * The part of a selected `File` this module needs.
 *
 * A real `File` satisfies it directly. Tests substitute a small object so no
 * browser file system is required.
 */
export interface SaveImportFile {
  /** Size of the selected file in bytes, checked before reading it. */
  readonly size: number;
  /** Reads the whole file as UTF-8 text; only called after the size guard. */
  text(): Promise<string>;
}

/**
 * Why an import did not write anything.
 *
 * Save-contract failures keep their original {@link SaveFileErrorCode};
 * `file-unreadable` covers a `text()` read that rejected, and `cancelled`
 * covers the player closing the confirmation layer.
 */
export type SaveImportErrorCode =
  | SaveFileErrorCode
  | 'file-unreadable'
  | 'cancelled';

/** A failed or cancelled import; `reason` is always non-empty Chinese copy. */
export interface SaveImportFailure {
  readonly ok: false;
  readonly code: SaveImportErrorCode;
  readonly reason: string;
}

/** A completed import, measured on the real storage. */
export interface SaveImportSuccess {
  readonly ok: true;
  /** Number of `playground:v1:` keys written from the save file. */
  readonly keyCount: number;
  /** Number of previously stored `playground:v1:` keys replaced. */
  readonly removed: number;
  /** Import time from the injected clock, in milliseconds since the epoch. */
  readonly importedAt: number;
}

/** Discriminated outcome of {@link importSaveFile}. */
export type SaveImportResult = SaveImportSuccess | SaveImportFailure;

/** Every external seam the import needs; nothing is read from a global. */
export interface SaveImportOptions {
  /** Raw storage to replace; `null` marks browser storage unavailable. */
  readonly storage: SaveFileStorage | null;
  /** Document that receives the confirmation layer. */
  readonly document: Document;
  /** Injected clock used only for the success `importedAt` value. */
  readonly now: () => number;
  /**
   * Cancels the confirmation layer without writing.
   *
   * An already-aborted signal returns `cancelled` before the layer mounts (the
   * DOM is left untouched); an abort while the layer is open closes it,
   * restores the page and settles the import as `cancelled`.
   */
  readonly signal?: AbortSignal;
}

/** Chinese copy for outcomes the save-file contract does not produce. */
const FILE_UNREADABLE_REASON = '无法读取所选的存档文件，请重新选择。';
const CANCELLED_REASON = '已取消导入，本机数据未改变。';
const CLOCK_REASON = '无法读取当前时间，导入未执行，本机数据未改变。';

/**
 * One Chinese reason per save-contract code.
 *
 * This is the only wording the page needs: the returned failure already carries
 * a `reason`, so the UI never maps a machine code itself. Ceilings and markers
 * come from `src/share/save-file.ts`, so the numbers and names in the copy
 * cannot drift from the validation that produced the code.
 */
const SAVE_IMPORT_FAILURE_MESSAGES: Record<SaveFileErrorCode, string> = {
  'storage-unavailable': '浏览器本地存储不可用，无法导入存档。',
  'invalid-input': '存档文件内容无效，无法导入。',
  'invalid-json': '存档文件不是有效的 JSON，无法解析，请重新选择。',
  'invalid-format': `存档文件格式不正确（需要 "${SAVE_FILE_FORMAT}"），请选择本应用导出的存档文件。`,
  'unsupported-version': `存档文件版本不受支持（需要版本 ${SAVE_FILE_VERSION}），请更新应用后重试。`,
  'invalid-app': '存档文件不属于本应用，无法导入。',
  'invalid-exported-at': '存档文件的导出时间无效，无法导入。',
  'invalid-keys': '存档文件的数据结构无效，无法导入。',
  'invalid-key': `存档文件包含本应用之外的键（必须以 "${SAVE_FILE_KEY_PREFIX}" 开头），无法导入。`,
  'prototype-key': '存档文件包含不安全的键名，无法导入。',
  'invalid-value': '存档文件的每个键值都必须是字符串，文件中有值类型不正确。',
  'too-many-keys': `存档文件包含超过 ${SAVE_FILE_MAX_KEYS} 个键，无法导入。`,
  'too-large': `存档文件超过 ${SAVE_FILE_MAX_BYTES} 字节（${SAVE_FILE_MAX_KIB} KiB），无法导入。`,
  'unsupported-mode': '不支持该存档操作模式，无法导入。',
};

/** Generic Chinese copy for an unknown code, so the UI never shows English. */
const FALLBACK_REASON = '导入存档失败，请重试。';

/** Per-document counter so every confirmation layer gets unique element ids. */
let confirmationSequence = 0;

function failure(
  code: SaveImportErrorCode,
  reason: string,
): SaveImportFailure {
  return { ok: false, code, reason };
}

/**
 * Return the user-facing Chinese reason for one save-contract code.
 *
 * Known codes always map to non-empty copy. An unknown code (for example a
 * newer code persisted by another build, or an object key such as
 * `constructor`) falls back to {@link FALLBACK_REASON}; the `hasOwnProperty`
 * guard makes sure inherited properties are never treated as messages.
 */
export function saveImportFailureMessage(code: SaveFileErrorCode): string {
  if (Object.prototype.hasOwnProperty.call(SAVE_IMPORT_FAILURE_MESSAGES, code)) {
    return SAVE_IMPORT_FAILURE_MESSAGES[code];
  }
  return FALLBACK_REASON;
}

/** The player's choice in the confirmation layer. */
type ImportChoice = 'confirm' | 'cancel';

/** Create one element with a class, optional test id and text. */
function element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  text: string,
  testId?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  node.className = className;
  node.textContent = text;
  if (testId !== undefined) {
    node.setAttribute('data-testid', testId);
  }
  return node;
}

/**
 * One background node's original `inert` state, restored when the layer closes.
 *
 * `value` is `null` when the node had no `inert` attribute, so closing can tell
 * "never inert" apart from `inert=""` and restore either exactly.
 */
interface InertSnapshot {
  readonly node: Element;
  readonly value: string | null;
}

/** Controls that can take keyboard focus, in DOM order. */
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Every focusable control inside the open dialog, in DOM order. */
function focusableControls(dialog: HTMLElement): HTMLElement[] {
  return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

/**
 * Make every top-level body node except the overlay inert.
 *
 * The screen behind a modal must not stay keyboard- or screen-reader-reachable,
 * so the app root (`#app` in production) is removed from the accessibility tree
 * while the confirmation is open. Each node's previous `inert` value is kept so
 * {@link restoreBackground} can put it back byte-for-byte.
 */
function inertBackground(
  host: HTMLElement,
  overlay: HTMLElement,
): InertSnapshot[] {
  const snapshots: InertSnapshot[] = [];
  for (const node of Array.from(host.children)) {
    if (node === overlay) {
      continue;
    }
    snapshots.push({ node, value: node.getAttribute('inert') });
    node.setAttribute('inert', '');
  }
  return snapshots;
}

/** Restore each recorded background node's exact previous `inert` state. */
function restoreBackground(snapshots: readonly InertSnapshot[]): void {
  for (const { node, value } of snapshots) {
    if (value === null) {
      node.removeAttribute('inert');
    } else {
      node.setAttribute('inert', value);
    }
  }
}

/**
 * Build, mount and wait on the `role="alertdialog"` confirmation layer.
 *
 * The layer is mounted into the injected document's body before focus moves, so
 * 「取消」 can be focused immediately and Tab reaches 「确认导入」 next. Escape
 * anywhere in the document cancels. Tab and Shift+Tab cycle inside the dialog
 * (whose background is inert), so focus never reaches the page behind it.
 * Exactly one click, key press or abort settles the promise: later actions are
 * ignored, the layer is removed, the background is restored and focus returns
 * to the element that had it before the layer opened.
 *
 * The copy states how many keys the file carries and that the replacement is a
 * whole-file overwrite, so confirming is an informed decision rather than a
 * blind destructive action.
 */
function openConfirmation(
  doc: Document,
  keyCount: number,
  signal?: AbortSignal,
): Promise<ImportChoice> {
  if (signal?.aborted === true) {
    // A pre-aborted caller must not see a layer flash on screen.
    return Promise.resolve('cancel');
  }

  confirmationSequence += 1;
  const sequence = confirmationSequence;
  const titleId = `save-import-title-${sequence}`;
  const messageId = `save-import-message-${sequence}`;
  const previousFocus =
    doc.activeElement instanceof HTMLElement ? doc.activeElement : null;

  const overlay = element(
    doc,
    'div',
    'save-import-overlay',
    '',
    'save-import-overlay',
  );
  const dialog = element(doc, 'div', 'save-import-dialog', '');
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', titleId);
  dialog.setAttribute('aria-describedby', messageId);

  const title = element(doc, 'h2', 'save-import-title', '导入存档');
  title.id = titleId;
  const message = element(
    doc,
    'p',
    'save-import-message',
    `将用存档里的 ${keyCount} 个键整份覆盖本机数据。`,
  );
  message.id = messageId;
  const warning = element(
    doc,
    'p',
    'save-import-warning',
    '导入会删除本机当前的战绩、每日记录与最高分，且无法撤销。',
  );
  const actions = element(doc, 'div', 'save-import-actions', '');
  const cancel = element(
    doc,
    'button',
    'button button--ghost save-import-cancel',
    '取消',
    'save-import-cancel',
  );
  cancel.type = 'button';
  const confirm = element(
    doc,
    'button',
    'button button--primary save-import-confirm',
    '确认导入',
    'save-import-confirm',
  );
  confirm.type = 'button';

  actions.append(cancel, confirm);
  dialog.append(title, message, warning, actions);
  overlay.append(dialog);

  const host = doc.body ?? doc.documentElement;

  return new Promise<ImportChoice>((resolve) => {
    let settled = false;
    let inerted: InertSnapshot[] = [];

    const finish = (choice: ImportChoice): void => {
      if (settled) {
        return;
      }
      settled = true;
      doc.removeEventListener('keydown', onKeyDown);
      signal?.removeEventListener('abort', onAbort);
      overlay.remove();
      restoreBackground(inerted);
      inerted = [];
      if (previousFocus !== null && previousFocus.isConnected) {
        try {
          previousFocus.focus({ preventScroll: true });
        } catch {
          // Focus restoration is best-effort; cancelling must still succeed.
        }
      }
      resolve(choice);
    };

    const onAbort = (): void => {
      finish('cancel');
    };

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish('cancel');
        return;
      }
      if (event.key !== 'Tab') {
        return;
      }
      // The page behind the overlay is inert, but keep the keyboard cycle
      // explicit so Tab never escapes even if a browser ignores `inert`.
      const controls = focusableControls(dialog);
      if (controls.length === 0) {
        event.preventDefault();
        return;
      }
      const active = doc.activeElement;
      const current =
        active instanceof HTMLElement ? controls.indexOf(active) : -1;
      const next =
        current === -1
          ? event.shiftKey
            ? controls.length - 1
            : 0
          : (current + (event.shiftKey ? -1 : 1) + controls.length) %
            controls.length;
      event.preventDefault();
      controls[next]?.focus();
    };

    cancel.addEventListener('click', () => finish('cancel'));
    confirm.addEventListener('click', () => finish('confirm'));
    doc.addEventListener('keydown', onKeyDown);
    signal?.addEventListener('abort', onAbort, { once: true });

    inerted = inertBackground(host, overlay);
    host.append(overlay);
    // 「取消」 is the default action: a destructive overwrite must be confirmed
    // deliberately, never by pressing Enter on the layer's first button.
    cancel.focus();
  });
}

/**
 * Import one selected save file: validate, confirm, then replace local data.
 *
 * The order is deliberate and observable:
 *
 * 1. Reject a `null` file, an invalid size or a size over the 512 KiB ceiling
 *    without calling `text()`.
 * 2. Read the text, then run {@link parseSaveFile}. A rejected file returns the
 *    contract's code with a specific Chinese reason and touches no storage.
 * 3. Check {@link SaveImportOptions.signal}: an abort before the layer opens
 *    returns `cancelled` without touching the DOM, and an abort while it is
 *    open closes it and settles `cancelled`.
 * 4. Show the confirmation layer, whose copy states the file's key count.
 * 5. Only a confirm click reaches {@link applySaveFile} with the replace mode;
 *    cancel, Escape or abort returns `cancelled` with every stored key
 *    unchanged.
 *
 * Never throws for a recoverable problem: a failing `text()`, clock, document
 * or storage is reported as a {@link SaveImportFailure} with a non-empty
 * {@link SaveImportFailure.reason}. A failed write keeps the previous data via
 * {@link applySaveFile}'s rollback and reports `storage-unavailable`.
 */
export async function importSaveFile(
  file: SaveImportFile | null,
  options: SaveImportOptions,
): Promise<SaveImportResult> {
  if (file === null) {
    return failure('invalid-input', '没有选择要导入的存档文件。');
  }
  if (
    typeof file.size !== 'number' ||
    !Number.isFinite(file.size) ||
    file.size < 0
  ) {
    return failure('invalid-input', '所选存档文件的大小无效，无法导入。');
  }
  if (file.size > SAVE_FILE_MAX_BYTES) {
    return failure('too-large', saveImportFailureMessage('too-large'));
  }

  let text: string;
  try {
    text = await file.text();
  } catch {
    return failure('file-unreadable', FILE_UNREADABLE_REASON);
  }

  const parsed = parseSaveFile(text);
  if (!parsed.ok) {
    return failure(parsed.code, saveImportFailureMessage(parsed.code));
  }

  if (options.signal?.aborted === true) {
    return failure('cancelled', CANCELLED_REASON);
  }

  let choice: ImportChoice;
  try {
    choice = await openConfirmation(
      options.document,
      parsed.save.keys.size,
      options.signal,
    );
  } catch {
    return failure('invalid-input', '无法显示导入确认，导入未执行，本机数据未改变。');
  }
  if (choice === 'cancel') {
    return failure('cancelled', CANCELLED_REASON);
  }

  let importedAt: number;
  try {
    importedAt = options.now();
  } catch {
    return failure('invalid-input', CLOCK_REASON);
  }
  if (typeof importedAt !== 'number' || !Number.isFinite(importedAt)) {
    return failure('invalid-input', CLOCK_REASON);
  }

  let applied: SaveFileApplyResult;
  try {
    applied = applySaveFile(options.storage, text, { mode: 'replace' });
  } catch {
    return failure(
      'storage-unavailable',
      '写入存档时发生意外错误，导入未完成。',
    );
  }
  if (!applied.ok) {
    return failure(applied.code, saveImportFailureMessage(applied.code));
  }

  return {
    ok: true,
    keyCount: applied.written,
    removed: applied.removed,
    importedAt,
  };
}
