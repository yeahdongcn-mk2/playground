/**
 * Shared settlement achievement feedback ("成就反馈").
 *
 * Every game settlement shows the same derived block: the badges unlocked by
 * this round (moving from the `before` progress to the `after` progress) and
 * the closest next badge with its remaining count. The derivation comes from
 * the shared feedback contract (`newlyUnlockedAchievements` and
 * `nextAchievement`), which returns stable unit keys, and the label text comes
 * from the shared `achievement-copy` table, so all four settlement views agree
 * on the unit, tie-breaking and completion copy.
 *
 * The component is a pure presentation layer: it never reads or writes
 * storage, never reads a clock, randomness or network, and never mutates its
 * progress arguments. The game view owns the reads around settlement, then
 * appends the returned element to its existing result action group and removes
 * it with that group. Text carries the state explicitly (new unlock, next
 * badge, remaining count, all unlocked), so nothing depends on colour alone.
 */

import type { AchievementProgress } from '../share/achievements';
import { achievementUnitLabel } from '../share/achievement-copy';
import {
  newlyUnlockedAchievements,
  nextAchievement,
  type AchievementHighlight,
  type NextAchievement,
} from '../share/achievement-feedback';
import './achievement-settlement.css';

/** Copy shown when all 18 catalogue badges are unlocked. */
export const ALL_ACHIEVEMENTS_UNLOCKED_TEXT = '18 枚徽章已全部解锁';

/** Injectable dependencies for deterministic unit tests. */
export interface AchievementSettlementDependencies {
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
  /**
   * Tighten spacing and type sizes for narrow settlement overlays. Compact mode
   * only adds the `achievement-settlement--compact` class; it never removes
   * unlocked badges, the next-badge line or the all-unlocked copy.
   */
  readonly compact?: boolean;
}

/** The document the feedback block uses when none is injected. */
function requireDocument(candidate?: Document): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  if (typeof document === 'undefined') {
    throw new Error('成就反馈需要在浏览器文档中创建');
  }
  return document;
}

/**
 * Build the next-badge line.
 *
 * A selected next badge renders its title and `还差 N <unit>` with the label
 * that {@link achievementUnitLabel} maps from the stable `next.unit` key;
 * `null` means the catalogue is complete and renders the explicit
 * all-unlocked copy instead.
 */
export function formatNextAchievement(next: NextAchievement | null): string {
  if (next === null) {
    return ALL_ACHIEVEMENTS_UNLOCKED_TEXT;
  }
  const unit = achievementUnitLabel(next.unit);
  return `下一枚：${next.definition.title}，还差 ${next.remaining} ${unit}`;
}

/** Build one newly unlocked badge row. */
function unlockedItem(
  document: Document,
  highlight: AchievementHighlight,
): HTMLElement {
  const item = document.createElement('li');
  item.className = 'achievement-settlement__unlocked-item';
  item.dataset.testid = `achievement-unlocked-${highlight.definition.id}`;
  item.textContent = `新解锁：${highlight.definition.title}`;
  return item;
}

/**
 * Create the achievement feedback block for one settlement.
 *
 * `before` is the progress read before the round is recorded and `after` is
 * the progress read once the round's writes finished. Every badge newly
 * unlocked between the two is listed in catalogue order; the next badge row is
 * always present, including when nothing new unlocked, and becomes the
 * complete state once all 18 badges are unlocked.
 *
 * Malformed or partial progress inputs are tolerated by the shared feedback
 * contract (missing counts read as 0), so a corrupt stored payload can never
 * block the settlement.
 */
export function createAchievementSettlement(
  before: AchievementProgress,
  after: AchievementProgress,
  dependencies: AchievementSettlementDependencies = {},
): HTMLElement {
  const document = requireDocument(dependencies.document);
  const element = document.createElement('section');
  element.className = dependencies.compact
    ? 'achievement-settlement achievement-settlement--compact'
    : 'achievement-settlement';
  element.dataset.testid = 'achievement-feedback';
  if (dependencies.compact) {
    element.dataset.compact = 'true';
  }
  element.setAttribute('aria-label', '成就反馈');

  const unlocked = newlyUnlockedAchievements(before, after);
  if (unlocked.length > 0) {
    const list = document.createElement('ul');
    list.className = 'achievement-settlement__unlocked';
    for (const highlight of unlocked) {
      list.append(unlockedItem(document, highlight));
    }
    element.append(list);
  }

  const next = nextAchievement(after);
  const nextRow = document.createElement('p');
  nextRow.className = 'achievement-settlement__next';
  nextRow.dataset.testid = 'achievement-next';
  if (next === null) {
    nextRow.dataset.state = 'complete';
  }
  nextRow.textContent = formatNextAchievement(next);
  element.append(nextRow);

  return element;
}
