/**
 * Shared, accessible "challenge comparison" result block ("挑战比较结果块").
 *
 * One {@link ChallengeComparison} becomes a self-contained block that names
 * both sides (你 / 朋友), shows each side's game title, headline number and
 * caller-formatted time label, and states the outcome (胜 / 负 / 平 /
 * 无法比较). The block is a polite live region (`role="status"`): it attaches
 * the empty region to the mount first and then fills it, so assistive
 * technology observes a content update when the mount is already in the
 * document.
 *
 * The module owns only presentation: the types and the four stable outcome
 * labels come from `challenge-contract.ts`, and the comparison outcome arrives
 * already computed. It never imports the comparison function, never reads a
 * clock, storage or the network, and never touches the shared report-card
 * renderer. Rendering again into the same mount replaces the previous block, so
 * a re-settled round cannot leave stale numbers behind. The mount belongs to
 * the block: rendering replaces all of its children.
 *
 * Every caller-provided text (`gameTitle`, `timeLabel`) is written with
 * `textContent`, never with an HTML-parsing API, so a title containing `<`,
 * `&` or quotes is rendered literally instead of creating elements.
 */

import {
  CHALLENGE_OUTCOME_LABELS,
  type ChallengeComparison,
  type ChallengeIncomparableReason,
  type ChallengeSide,
} from './challenge-contract';
import './challenge-compare-view.css';

/**
 * Copy explaining each enumerated incomparable reason to the player.
 *
 * The contract deliberately leaves the reasons machine-readable, so the
 * user-facing explanation lives next to the block that shows it and stays
 * private to this module. The outcome word itself is never duplicated here: it
 * is always {@link CHALLENGE_OUTCOME_LABELS}.
 */
const CHALLENGE_INCOMPARABLE_REASON_LABELS = Object.freeze({
  'target-missing': '缺少朋友的挑战记录',
  'unsupported-game': '游戏不在可比较范围内',
  'game-mismatch': '双方玩的不是同一个游戏',
  'invalid-field': '战绩字段不完整',
} as const satisfies Readonly<Record<ChallengeIncomparableReason, string>>);

/** Placeholder for a field the comparison cannot show. */
const PLACEHOLDER = '—';

/** Side captions, in the block's fixed display order. */
const SIDE_LABELS = Object.freeze({ yours: '你', target: '朋友' });

/** One side of the block and the field test-id prefix it owns. */
type SideKind = keyof typeof SIDE_LABELS;

/**
 * Format a contract number deterministically, without locale formatting.
 *
 * The caller passes a display-ready value, so integers print verbatim and
 * fractions keep the precision they were given; only a non-finite number
 * (which a valid comparison should never carry) degrades to the placeholder.
 */
function formatPrimaryNumber(value: number): string {
  return Number.isFinite(value) ? `${value}` : PLACEHOLDER;
}

/**
 * Create one text-only element with a class, a stable test id and literal text.
 *
 * `textContent` is the only text channel used, so no input can create markup.
 */
function textElement(
  document: Document,
  tagName: keyof HTMLElementTagNameMap,
  className: string,
  testId: string,
  text: string,
): HTMLElement {
  const element = document.createElement(tagName);
  element.className = className;
  element.dataset.testid = testId;
  element.textContent = text;
  return element;
}

/** Build one side panel (你 or 朋友) for the comparison. */
function sideElement(
  document: Document,
  kind: SideKind,
  side: ChallengeSide | null,
  showPrimaryNumber: boolean,
): HTMLElement {
  const container = document.createElement('div');
  container.className = `challenge-compare__side challenge-compare__side--${kind}`;
  container.dataset.testid = `challenge-compare-${kind}`;

  const primaryText =
    side !== null && showPrimaryNumber
      ? formatPrimaryNumber(side.primaryNumber)
      : PLACEHOLDER;

  container.append(
    textElement(
      document,
      'p',
      'challenge-compare__side-label',
      `challenge-compare-${kind}-label`,
      SIDE_LABELS[kind],
    ),
    textElement(
      document,
      'p',
      'challenge-compare__side-title',
      `challenge-compare-${kind}-title`,
      side === null ? PLACEHOLDER : side.gameTitle,
    ),
    textElement(
      document,
      'p',
      'challenge-compare__side-primary',
      `challenge-compare-${kind}-primary`,
      primaryText,
    ),
    textElement(
      document,
      'p',
      'challenge-compare__side-time',
      `challenge-compare-${kind}-time`,
      side === null ? PLACEHOLDER : side.timeLabel,
    ),
  );
  return container;
}

/**
 * Render one comparison into `mount`, replacing whatever it held before.
 *
 * The returned element is the rendered block, already attached to `mount`.
 * Callers that show a fresh comparison simply call this again with the same
 * mount; the old block is removed first, so the page never keeps two outcomes
 * or duplicate element ids.
 *
 * The empty live region is attached before its content is written: some
 * assistive technology announces content that changes inside an existing
 * `role="status"` region, but not a fully populated region inserted at once.
 * Announcement still requires the mount itself to be in the document.
 *
 * A comparable result shows both headline numbers. An incomparable one always
 * shows the reason and replaces the friend's number with a placeholder, so a
 * value that was never compared is never presented as the friend's result.
 */
export function renderChallengeCompareView(
  mount: HTMLElement,
  comparison: ChallengeComparison,
): HTMLElement {
  const document = mount.ownerDocument;
  const comparable = comparison.outcome !== 'incomparable';
  const target = comparison.target ?? null;

  const root = document.createElement('section');
  root.className = 'challenge-compare';
  root.dataset.testid = 'challenge-compare-view';
  root.dataset.outcome = comparison.outcome;
  root.setAttribute('role', 'status');

  // Attach the live region while it is still empty, then fill it.
  mount.replaceChildren(root);

  root.append(
    textElement(
      document,
      'p',
      'challenge-compare__outcome',
      'challenge-compare-outcome',
      CHALLENGE_OUTCOME_LABELS[comparison.outcome],
    ),
  );

  if (comparison.outcome === 'incomparable') {
    root.dataset.reason = comparison.reason;
    root.append(
      textElement(
        document,
        'p',
        'challenge-compare__reason',
        'challenge-compare-reason',
        CHALLENGE_INCOMPARABLE_REASON_LABELS[comparison.reason],
      ),
    );
  }

  const sides = document.createElement('div');
  sides.className = 'challenge-compare__sides';
  sides.append(
    sideElement(document, 'yours', comparison.yours, true),
    sideElement(document, 'target', target, comparable),
  );
  root.append(sides);

  return root;
}
