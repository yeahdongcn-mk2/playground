/**
 * Shared "start a challenge" settlement action ("发起挑战").
 *
 * One finished round becomes a deterministic challenge link that carries the
 * game id, the round's seed and start configuration, and the player's own
 * {@link ReportCard}. The canonical hash comes from the share codec
 * (`challengeHref`) and is made absolute against the current page path, so the
 * link opens the same round on another device.
 *
 * Clicking prefers the Clipboard API; when `navigator.clipboard.writeText` is
 * missing or rejects, the action reveals a read-only input holding the whole
 * link and selects it, so the player can copy manually. Neither path throws
 * and neither reaches the network: the module only writes text it already
 * built and never fetches, opens an XHR/socket or reads a clock.
 *
 * When the round was opened from a challenge link, the friend's card rides on
 * `GameStart.challenge`. Passing it as `friendCard` also renders the shared
 * comparison block (`compareChallenge` + `renderChallengeCompareView`), so the
 * settlement shows 你 / 朋友 and 胜-负-平. The action decides only what to
 * append; the game views own when to call it and when to remove it again.
 *
 * This is the only place a game obtains the action: a game hands in its real
 * game id, seed, start configuration and report card, then appends the
 * returned element to its existing result action group. The URL encoding is
 * never copied into a game module.
 */

import { compareChallenge } from '../share/challenge-compare';
import { renderChallengeCompareView } from '../share/challenge-compare-view';
import {
  challengeHref,
  encodeChallengeLink,
  type ChallengeGameId,
  type ChallengeStartConfig,
} from '../share/challenge-link';
import type { ReportCard } from '../share/report-card';
import './challenge-settlement.css';

/** Visible text on the "发起挑战" button. */
export const CHALLENGE_ACTION_LABEL = '发起挑战';

/** Accessible name explaining what the button produces. */
export const CHALLENGE_ACTION_ARIA_LABEL =
  '发起挑战：复制本局挑战链接，让朋友打开同一局';

/** Accessible name for the manual-copy fallback field. */
export const CHALLENGE_LINK_INPUT_ARIA_LABEL =
  '挑战链接，可全选后复制';

/** Live-region text after a successful clipboard write. */
export const CHALLENGE_COPIED_MESSAGE = '挑战链接已复制';

/** Live-region text after the clipboard is unavailable or rejects. */
export const CHALLENGE_FALLBACK_MESSAGE =
  '剪贴板不可用，已为你选中挑战链接，请手动复制';

/** Minimal Clipboard seam so unit tests need no real browser permission. */
export interface ChallengeClipboard {
  writeText(text: string): Promise<void>;
}

/** What one finished round contributes to its challenge link. */
export interface ChallengeSettlementInput {
  /** The game the round belongs to; must be one of the six challenge games. */
  readonly gameId: ChallengeGameId;
  /** Seed that actually drove this round. */
  readonly seed: number;
  /** Start configuration that actually opened this round. */
  readonly config: ChallengeStartConfig;
  /** This round's finished card. */
  readonly card: ReportCard;
  /**
   * Friend's card from the challenge link that opened this round, or `null`
   * for an ordinary round. When present the comparison block is rendered.
   */
  readonly friendCard?: ReportCard | null;
}

/** Options for {@link challengeSettlementUrl}. */
export interface ChallengeSettlementUrlOptions {
  /** Document whose page path is used. Defaults to the global document. */
  readonly document?: Document;
  /**
   * Absolute page URL used instead of `document.baseURI`. The current query
   * and hash are dropped, just like the document-derived path.
   */
  readonly baseUrl?: string;
}

/** Injectable dependencies for the action factory. */
export interface ChallengeSettlementDependencies {
  /**
   * Clipboard to write to. Omit to use the document's `navigator.clipboard`;
   * pass `null` to exercise the fallback path.
   */
  readonly clipboard?: ChallengeClipboard | null;
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
  /** Absolute page URL override, mainly for deterministic tests. */
  readonly baseUrl?: string;
}

/** The created settlement action, ready to append to a result action group. */
export interface ChallengeSettlement {
  /** Wrapper holding the button, fallback field, live region and comparison. */
  readonly element: HTMLElement;
  /** Keyboard-focusable challenge button reusing the global `.button` style. */
  readonly button: HTMLButtonElement;
  /** Read-only link field, hidden until the clipboard is unavailable. */
  readonly linkInput: HTMLInputElement;
  /** Polite live region that announces success and fallback. */
  readonly status: HTMLElement;
  /**
   * Mount holding the rendered comparison, or `null` when the round has no
   * friend card. Its content is a `role="status"` block from the shared view.
   */
  readonly compare: HTMLElement | null;
  /** The absolute challenge URL this action copies. */
  readonly link: string;
}

/** The document the action uses when no explicit one is injected. */
function requireDocument(candidate?: Document): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  if (typeof document === 'undefined') {
    throw new Error('发起挑战需要在浏览器文档中创建');
  }
  return document;
}

/** Read the document's Clipboard implementation, or `null` when absent. */
function documentClipboard(document: Document): ChallengeClipboard | null {
  const navigator = document.defaultView?.navigator ?? globalThis.navigator;
  const clipboard = navigator?.clipboard;
  if (clipboard === undefined || typeof clipboard.writeText !== 'function') {
    return null;
  }
  return clipboard;
}

/**
 * Build the absolute challenge URL for one finished round.
 *
 * The link keeps the current page path (origin + pathname, honouring
 * `document.baseURI`) and appends the canonical
 * `#/games/<game>?challenge=<code>` hash. The current query and hash are
 * dropped so a copied link never carries a game's transient `?debug=` state or
 * its old route.
 *
 * The payload is encoded immediately, so an invalid card or config fails fast
 * at the call site instead of producing a link the route would reject.
 */
export function challengeSettlementUrl(
  input: ChallengeSettlementInput,
  options: ChallengeSettlementUrlOptions = {},
): string {
  const base = new URL(
    options.baseUrl ?? requireDocument(options.document).baseURI,
  );
  base.search = '';
  base.hash = '';

  const code = encodeChallengeLink({
    gameId: input.gameId,
    seed: input.seed,
    config: input.config,
    card: input.card,
  });
  return `${base.href}${challengeHref(input.gameId, code)}`;
}

/**
 * Create the "发起挑战" action for one finished round.
 *
 * The comparison block is rendered eagerly when `friendCard` is supplied, so
 * the settlement has it available immediately; a short microtask re-renders it
 * after the caller appends the action, which lets the shared live region attach
 * empty and then fill while it is in the document. A re-settled round builds a
 * fresh action instead of mutating this one. Clipboard failures never throw:
 * they reveal and select the fallback field and announce the reason through
 * the polite live region.
 */
export function createChallengeSettlement(
  input: ChallengeSettlementInput,
  dependencies: ChallengeSettlementDependencies = {},
): ChallengeSettlement {
  const document = requireDocument(dependencies.document);
  const link = challengeSettlementUrl(input, {
    document,
    baseUrl: dependencies.baseUrl,
  });

  const element = document.createElement('div');
  element.className = 'challenge-settlement';
  element.dataset.testid = 'challenge-action';

  const actions = document.createElement('div');
  actions.className = 'challenge-settlement__actions';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button button--ghost challenge-settlement__button';
  button.textContent = CHALLENGE_ACTION_LABEL;
  button.setAttribute('aria-label', CHALLENGE_ACTION_ARIA_LABEL);
  button.dataset.testid = 'challenge-button';

  const linkInput = document.createElement('input');
  linkInput.type = 'text';
  linkInput.readOnly = true;
  linkInput.className = 'challenge-settlement__fallback';
  linkInput.value = link;
  linkInput.hidden = true;
  linkInput.setAttribute('aria-label', CHALLENGE_LINK_INPUT_ARIA_LABEL);
  linkInput.dataset.testid = 'challenge-link-input';

  const status = document.createElement('p');
  status.className = 'challenge-settlement__status sr-only';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  status.dataset.testid = 'challenge-settlement-status';

  actions.append(button, linkInput);
  element.append(actions, status);

  function announce(message: string): void {
    status.textContent = message;
  }

  function showFallback(): void {
    linkInput.hidden = false;
    linkInput.value = link;
    linkInput.focus();
    linkInput.select();
    announce(CHALLENGE_FALLBACK_MESSAGE);
  }

  function announceCopied(): void {
    linkInput.hidden = true;
    announce(CHALLENGE_COPIED_MESSAGE);
  }

  function clipboardForClick(): ChallengeClipboard | null {
    if (dependencies.clipboard !== undefined) {
      return dependencies.clipboard;
    }
    return documentClipboard(document);
  }

  /**
   * Click generation, so a slow write from an earlier click cannot announce
   * over a later one (for example a late rejection re-showing the fallback
   * after a newer success).
   */
  let copyAttempt = 0;

  function attemptCopy(): void {
    const attempt = ++copyAttempt;
    const clipboard = clipboardForClick();
    if (clipboard === null) {
      showFallback();
      return;
    }

    let written: Promise<void>;
    try {
      written = Promise.resolve(clipboard.writeText(link));
    } catch {
      // A clipboard implementation may throw synchronously (for example a
      // permission error instead of a rejected promise); degrade the same way.
      showFallback();
      return;
    }

    written.then(
      () => {
        if (attempt === copyAttempt) {
          announceCopied();
        }
      },
      () => {
        if (attempt === copyAttempt) {
          showFallback();
        }
      },
    );
  }

  button.addEventListener('click', attemptCopy);

  let compare: HTMLElement | null = null;
  const friendCard = input.friendCard;
  if (friendCard !== undefined && friendCard !== null) {
    compare = document.createElement('div');
    compare.className = 'challenge-settlement__compare';
    compare.dataset.testid = 'challenge-compare';
    element.append(compare);

    const renderCompare = (): void => {
      if (compare === null) {
        return;
      }
      renderChallengeCompareView(
        compare,
        compareChallenge(input.card, friendCard),
      );
    };

    // Render eagerly so the block is available as soon as the action exists,
    // then re-render once after the caller has had a chance to append the
    // settlement in the same task. The shared view attaches its empty
    // `role="status"` region before filling it, so this second pass turns an
    // already-populated detached region into an announcement that starts from
    // an empty, attached one.
    renderCompare();
    queueMicrotask(() => {
      if (compare !== null && compare.isConnected) {
        renderCompare();
      }
    });
  }

  return { element, button, linkInput, status, compare, link };
}
