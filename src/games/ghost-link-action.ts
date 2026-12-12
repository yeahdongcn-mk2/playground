/**
 * Shared, degradable ghost settlement actions: "复制幽灵链接" and
 * "再打这个影子".
 *
 * One finished Zhen Sha run becomes a canonical
 * `#/games/zhen-sha?ghost=<code>` deep link (see `src/share/ghost-link.ts`),
 * made absolute against the current page path for the copy action. Clicking
 * copy prefers the Clipboard API; when `navigator.clipboard.writeText` is
 * missing or rejects, it reveals a read-only input holding the whole link and
 * selects it, so the player can copy manually. The replay link reuses
 * `ghostReplayHref` for the same codec and route, so both actions always point
 * at the same ghost. Neither path throws and neither reaches the network or
 * reads a clock.
 *
 * Encoding a run never throws either: when the codec rejects the recording
 * (invalid or past the share-link ceiling) the action still returns an
 * appendable element, hides both actions and shows a visible status line
 * instead. The replay link gets no href in that state, so a degraded action is
 * never a dead link. A settlement view only needs to append the returned
 * element; encoding failures need no try/catch at the call site.
 *
 * This is the only place a game obtains the actions: a game hands in its
 * finished recording and appends the returned element to its existing result
 * action group. The URL encoding itself is never copied into a game module.
 */

import type { GhostRun } from '../share/ghost-contract';
import {
  ghostReplayHref,
  ghostSettlementUrl,
  type GhostLinkEncodeErrorCode,
} from '../share/ghost-link';
import { createClipboardCopyHandler } from './clipboard-copy';
import './ghost-link-action.css';

/** Visible text on the copy button. */
export const GHOST_ACTION_LABEL = '复制幽灵链接';

/** Accessible name explaining what the button does. */
export const GHOST_ACTION_ARIA_LABEL =
  '复制本局幽灵链接，让朋友在同一局里和你比';

/** Visible text on the replay link. */
export const GHOST_REPLAY_LABEL = '再打这个影子';

/** Accessible name explaining what the replay link does. */
export const GHOST_REPLAY_ARIA_LABEL = '打开本局幽灵回放，再打这个影子';

/** Accessible name for the manual-copy fallback field. */
export const GHOST_LINK_INPUT_ARIA_LABEL = '幽灵链接，可全选后复制';

/** Live-region text after a successful clipboard write. */
export const GHOST_COPIED_MESSAGE = '幽灵链接已复制';

/** Live-region text after the clipboard is unavailable or rejects. */
export const GHOST_FALLBACK_MESSAGE =
  '剪贴板不可用，已为你选中幽灵链接，请手动复制';

/** Visible status when the finished recording fails validation. */
export const GHOST_LINK_INVALID_RUN_MESSAGE = '本局录制无效，无法生成链接';

/** Visible status when the encoded link would exceed the share-link ceiling. */
export const GHOST_LINK_TOO_LONG_MESSAGE = '本局录制过长，无法生成链接';

/** Player-facing status text for each stable codec rejection code. */
const GHOST_LINK_FAILURE_MESSAGES: Readonly<
  Record<GhostLinkEncodeErrorCode, string>
> = {
  'invalid-run': GHOST_LINK_INVALID_RUN_MESSAGE,
  'too-long': GHOST_LINK_TOO_LONG_MESSAGE,
};

/** Minimal Clipboard seam so unit tests need no real browser permission. */
export interface GhostLinkClipboard {
  writeText(text: string): Promise<void>;
}

/** Injectable dependencies for the action factory. */
export interface GhostLinkActionDependencies {
  /**
   * Clipboard to write to. Omit to use the document's `navigator.clipboard`;
   * pass `null` to exercise the fallback path.
   */
  readonly clipboard?: GhostLinkClipboard | null;
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
  /** Absolute page URL override, mainly for deterministic tests. */
  readonly baseUrl?: string;
}

/** Stable reason one action could not build a shareable link. */
export interface GhostLinkActionFailure {
  /** Codec rejection code; stable for the same recording. */
  readonly code: GhostLinkEncodeErrorCode;
  /** Fixed explanation of the rejection, for logs and tests. */
  readonly message: string;
}

/** The created action, ready to append to a result action group. */
export interface GhostLinkAction {
  /** Wrapper holding both actions, the fallback field and the live region. */
  readonly element: HTMLElement;
  /**
   * Keyboard-focusable copy button on success; `display:none` and unfocusable
   * in the failure state, where no copy target exists.
   */
  readonly button: HTMLButtonElement;
  /**
   * In-app replay link ("再打这个影子") beside the copy button. It carries the
   * canonical `#/games/zhen-sha?ghost=<code>` href, so it is a real link that
   * keyboard and middle-click can follow. In the failure state it keeps no
   * href and is hidden, so a degraded settlement never offers a dead link.
   */
  readonly replay: HTMLAnchorElement;
  /**
   * Read-only link field, hidden until the clipboard is unavailable; empty and
   * permanently hidden in the failure state.
   */
  readonly linkInput: HTMLInputElement;
  /**
   * Polite live region that announces success and fallback; in the failure
   * state it also carries the visible explanation.
   */
  readonly status: HTMLElement;
  /** The absolute ghost URL this action copies, or `''` when encoding failed. */
  readonly link: string;
  /** Encoding failure that disables the action, or `null` on success. */
  readonly failure: GhostLinkActionFailure | null;
}

/** The document the action uses when no explicit one is injected. */
function requireDocument(candidate?: Document): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  if (typeof document === 'undefined') {
    throw new Error('复制幽灵链接需要在浏览器文档中创建');
  }
  return document;
}

/** Read the document's Clipboard implementation, or `null` when absent. */
function documentClipboard(document: Document): GhostLinkClipboard | null {
  const navigator = document.defaultView?.navigator ?? globalThis.navigator;
  const clipboard = navigator?.clipboard;
  if (clipboard === undefined || typeof clipboard.writeText !== 'function') {
    return null;
  }
  return clipboard;
}

/**
 * Create the settlement actions for one finished run.
 *
 * The run is encoded immediately through the result-shaped codec, so an
 * invalid or oversized recording never throws here. On success the element
 * holds the replay link ("再打这个影子"), the copy button ("复制幽灵链接"), the
 * manual-copy fallback and the live region; both actions share this one
 * wrapper so a settlement view appends and removes them together. On failure
 * it still returns a DOM element that is safe to append: both actions are
 * hidden, the replay link carries no href, the link field stays empty and
 * hidden, and a visible `role=status` paragraph explains that this recording
 * cannot become a link. The structured `failure` is exposed so a caller can
 * log or test the exact reason, while the settlement view only needs to append
 * the element and read `failure` when it wants to change its own copy.
 *
 * The click handler is the shared clipboard handler, so a late result from an
 * older click never overwrites the newest click's announcement. Clipboard
 * failures never throw: they reveal and select the fallback field and announce
 * the reason through the polite live region.
 */
export function createGhostLinkAction(
  run: GhostRun,
  dependencies: GhostLinkActionDependencies = {},
): GhostLinkAction {
  const document = requireDocument(dependencies.document);
  const settlement = ghostSettlementUrl(run, {
    document,
    baseUrl: dependencies.baseUrl,
  });
  // The replay href comes from the shared codec helper, which reports `null`
  // for exactly the runs `ghostSettlementUrl` rejects; the action never
  // re-implements the encoding or builds a dead link from the failure text.
  const replayHref = ghostReplayHref(run);
  const failure: GhostLinkActionFailure | null = settlement.ok
    ? null
    : { code: settlement.code, message: settlement.message };
  const link = settlement.ok ? settlement.url : '';

  const element = document.createElement('div');
  element.className = 'ghost-link-action';
  element.dataset.testid = 'ghost-action';

  const replay = document.createElement('a');
  replay.className = 'button button--ghost ghost-link-action__replay';
  replay.textContent = GHOST_REPLAY_LABEL;
  replay.setAttribute('aria-label', GHOST_REPLAY_ARIA_LABEL);
  replay.dataset.testid = 'ghost-replay';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button button--ghost ghost-link-action__button';
  button.textContent = GHOST_ACTION_LABEL;
  button.setAttribute('aria-label', GHOST_ACTION_ARIA_LABEL);
  button.dataset.testid = 'ghost-button';

  const linkInput = document.createElement('input');
  linkInput.type = 'text';
  linkInput.readOnly = true;
  linkInput.className = 'ghost-link-action__fallback';
  linkInput.value = link;
  linkInput.hidden = true;
  linkInput.setAttribute('aria-label', GHOST_LINK_INPUT_ARIA_LABEL);
  linkInput.dataset.testid = 'ghost-link-input';

  const status = document.createElement('p');
  // The success/fallback announcements are for screen readers only; a failure
  // is player-facing and must stay visible, so it drops the `sr-only` class.
  status.className =
    failure === null
      ? 'ghost-link-action__status sr-only'
      : 'ghost-link-action__status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  status.dataset.testid = 'ghost-link-status';

  function announce(message: string): void {
    status.textContent = message;
  }

  function showFallback(): void {
    linkInput.hidden = false;
    linkInput.value = link;
    linkInput.focus();
    linkInput.select();
    announce(GHOST_FALLBACK_MESSAGE);
  }

  function announceCopied(): void {
    linkInput.hidden = true;
    announce(GHOST_COPIED_MESSAGE);
  }

  function clipboardForClick(): GhostLinkClipboard | null {
    if (dependencies.clipboard !== undefined) {
      return dependencies.clipboard;
    }
    return documentClipboard(document);
  }

  if (failure === null && replayHref !== null) {
    // A hash-only href keeps the canonical `#/games/zhen-sha?ghost=<code>`
    // route in the attribute while still navigating in the same document.
    replay.setAttribute('href', replayHref);
  } else {
    // A rejected recording has no code, so hide the replay link and leave it
    // without an href; a placeholder href would be a dead link.
    replay.hidden = true;
  }

  if (failure === null) {
    button.addEventListener(
      'click',
      createClipboardCopyHandler({
        clipboard: clipboardForClick,
        text: link,
        onCopied: announceCopied,
        onFallback: showFallback,
      }),
    );
  } else {
    // No copy target exists, so the control must not look or behave usable.
    button.hidden = true;
    announce(GHOST_LINK_FAILURE_MESSAGES[failure.code]);
  }

  // The replay link comes first: "再打这个影子" is the primary follow-up, and
  // both actions share this wrapper so a settlement appends and removes them
  // as one element.
  element.append(replay, button, linkInput, status);

  return { element, button, replay, linkInput, status, link, failure };
}
