/**
 * Achievements wall page (`#/achievements`).
 *
 * The page is a pure projection of an already-read
 * {@link AchievementProgress}: it never reads or writes storage, never asks for
 * the current time, never touches the network and never installs
 * `window.__playground`. The caller reads the progress through
 * `src/share/achievements.ts`, and the page calls only
 * {@link evaluateAchievements} / {@link unlockedAchievementCount} to turn that
 * value into 18 badge results.
 *
 * The wall shows a summary (`已解锁 X / 18`), the shared next-badge callout
 * (`下一枚徽章`: title, condition and `还差 N 局 / 天 / 款` from the shared
 * unit copy table, or the all-unlocked message once every badge is earned),
 * one group per tracked game with its two
 * badges, and a final「全局」group with the six aggregate badges. The next badge
 * comes straight from {@link nextAchievement} so the wall never reimplements
 * its ordering or unit rules. Every badge carries the shared evaluation as
 * data attributes (`data-state`, `data-progress`, `data-target`) so an e2e test
 * can assert the page without depending on layout, and its accessible name
 * repeats the title, condition, progress and lock state.
 *
 * Badge text comes from the catalogue, which is untrusted only in the sense
 * that the page must not be able to turn it into markup: every title and
 * condition goes through {@link escapeHtml} before it is interpolated into a
 * template. The page sections, badge lists and home link are built with the
 * shared page helpers in `page-shared` instead of local DOM templates. The
 * shell lazily dispatches `#/achievements` and mounts this page; only the hub
 * entry link is left to a later ticket.
 */

import { escapeHtml } from '../core/dom';
import { achievementUnitLabel } from '../share/achievement-copy';
import { nextAchievement } from '../share/achievement-feedback';
import {
  ACHIEVEMENT_CATALOG,
  ACHIEVEMENT_GAME_IDS,
  ACHIEVEMENT_TOTAL,
  evaluateAchievements,
  unlockedAchievementCount,
  type AchievementDefinition,
  type AchievementEvaluation,
  type AchievementGameId,
  type AchievementProgress,
} from '../share/achievements';
import {
  buttonMarkup,
  cardMarkup,
  listMarkup,
  requireDocument,
} from './page-shared';
import './achievements-page.css';

/** Page heading; the shell appends its own `· Playground Arcade` suffix. */
export const ACHIEVEMENTS_PAGE_TITLE = '成就墙';

/** Short introduction shown under the summary on the wall. */
const INTRO_TEXT = '每完成一局就离下一枚徽章更近，进度只保存在本机。';

/**
 * Chinese group title for each tracked game.
 *
 * Kept local to the page: the group headings are a presentation choice, so the
 * shared achievement contract (`src/share/achievements.ts`) does not need to
 * grow another display field or change for this page.
 */
const GAME_GROUP_TITLES: Readonly<Record<AchievementGameId, string>> = {
  snake: '贪食蛇',
  tetris: '俄罗斯方块',
  '2048': '2048',
  breakout: '打砖块',
  minesweeper: '扫雷',
  'zhen-sha': '镇煞',
};

/** Group title for the six aggregate badges. */
const GLOBAL_GROUP_TITLE = '全局';

/** Kicker shared by both states of the next-badge callout. */
const NEXT_BADGE_KICKER = '下一枚徽章';

/** Message shown once every catalogue badge is unlocked. */
const NEXT_BADGE_COMPLETE_TEXT = '18 枚徽章已全部解锁';

/** Options for {@link renderAchievementsPage}. */
export interface AchievementsPageOptions {
  /**
   * Progress already read by the caller through `readAchievementProgress`.
   *
   * The page never reads storage itself, so the same value always renders the
   * same page and a unit test needs no storage double.
   */
  readonly progress: AchievementProgress;
  /** Document that owns the created elements. Defaults to the global one. */
  readonly document?: Document;
}

/** The created page and the document title it asks the shell to display. */
export interface RenderedAchievementsPage {
  /** Page content, already containing exactly one `h1`. */
  readonly element: HTMLElement;
  /** Title without the `· Playground Arcade` suffix. */
  readonly title: string;
}

/** One catalogue entry paired with its evaluated state. */
interface BadgeView {
  readonly definition: AchievementDefinition;
  readonly evaluation: AchievementEvaluation;
}

/** One visible group: six game groups plus the final global group. */
interface BadgeGroup {
  readonly key: string;
  readonly title: string;
  readonly badges: readonly BadgeView[];
}

/** A locked-at-zero fallback if an evaluation ever omits a catalogue entry. */
function lockedEvaluation(
  definition: AchievementDefinition,
): AchievementEvaluation {
  return {
    id: definition.id,
    unlocked: false,
    progress: 0,
    target: definition.target,
  };
}

/**
 * Pair every catalogue entry with its evaluation, preserving catalogue order.
 *
 * `evaluateAchievements` evaluates the whole catalogue, so the fallback only
 * keeps the page rendering if that contract is ever narrowed by a caller or a
 * mock; it never invents an unlocked badge.
 */
function badgeViews(progress: AchievementProgress): BadgeView[] {
  const evaluations = evaluateAchievements(progress);
  const byId = new Map(
    evaluations.map((evaluation) => [evaluation.id, evaluation]),
  );
  return ACHIEVEMENT_CATALOG.map((definition) => ({
    definition,
    evaluation: byId.get(definition.id) ?? lockedEvaluation(definition),
  }));
}

/**
 * Group the badge views into the six game groups and the global group.
 *
 * Game groups follow {@link ACHIEVEMENT_GAME_IDS} (the registry order the
 * catalogue already uses), and the global group is always last. Filtering the
 * catalogue keeps each group's badges in catalogue order.
 */
function badgeGroups(views: readonly BadgeView[]): BadgeGroup[] {
  const groups: BadgeGroup[] = ACHIEVEMENT_GAME_IDS.map((gameId) => ({
    key: gameId,
    title: GAME_GROUP_TITLES[gameId],
    badges: views.filter((view) => view.definition.gameId === gameId),
  }));
  groups.push({
    key: 'global',
    title: GLOBAL_GROUP_TITLE,
    badges: views.filter((view) => view.definition.gameId === null),
  });
  return groups;
}

/**
 * One badge, carrying its evaluated state as data attributes.
 *
 * The visible text repeats the title, the condition and `n/m`; the
 * `aria-label` additionally names the unlocked / locked state, because the
 * small state chip is `aria-hidden` and the colour alone must not carry the
 * outcome.
 */
function badgeMarkup(view: BadgeView): string {
  const { definition, evaluation } = view;
  const state = evaluation.unlocked ? 'unlocked' : 'locked';
  const stateText = evaluation.unlocked ? '已解锁' : '未解锁';
  const progressText = `${evaluation.progress}/${evaluation.target}`;
  const label = `${definition.title}：${definition.condition}，进度 ${progressText}，${stateText}`;

  return `<li class="achievements-page__badge" data-testid="achievement-${escapeHtml(
    definition.id,
  )}" data-state="${state}" data-progress="${escapeHtml(
    String(evaluation.progress),
  )}" data-target="${escapeHtml(String(evaluation.target))}" aria-label="${escapeHtml(
    label,
  )}">
    <span class="achievements-page__badge-title">${escapeHtml(definition.title)}</span>
    <span class="achievements-page__badge-state achievements-page__badge-state--${state}" aria-hidden="true">${stateText}</span>
    <span class="achievements-page__badge-condition">${escapeHtml(definition.condition)}</span>
    <span class="achievements-page__badge-progress">进度 ${escapeHtml(progressText)}</span>
  </li>`;
}

/**
 * The「下一枚徽章」callout between the summary and the first group.
 *
 * It asks the shared {@link nextAchievement} helper for the closest locked
 * badge and renders its title, condition and remaining amount. The visible
 * text carries the complete meaning without colour; `aria-label` repeats the
 * full sentence for an accessible name. Once every badge is unlocked the
 * helper returns `null` and the block switches to the complete message with
 * `data-state="complete"`.
 */
function nextBadgeMarkup(progress: AchievementProgress): string {
  const next = nextAchievement(progress);
  if (next === null) {
    return cardMarkup({
      tag: 'section',
      className:
        'achievements-page__next achievements-page__next--complete',
      testId: 'achievement-next',
      attributes: {
        'data-state': 'complete',
        'aria-label': NEXT_BADGE_COMPLETE_TEXT,
      },
      content: `
      <p class="achievements-page__next-kicker">${escapeHtml(NEXT_BADGE_KICKER)}</p>
      <p class="achievements-page__next-complete">${escapeHtml(NEXT_BADGE_COMPLETE_TEXT)}</p>
    `,
    });
  }

  const title = next.definition.title;
  const condition = next.definition.condition;
  const unit = achievementUnitLabel(next.unit);
  const remainingText = `还差 ${next.remaining} ${unit}`;
  const label = `${NEXT_BADGE_KICKER}：${title}，${condition}，${remainingText}`;
  return cardMarkup({
    tag: 'section',
    className: 'achievements-page__next',
    testId: 'achievement-next',
    attributes: {
      'data-state': 'in-progress',
      'aria-label': label,
    },
    content: `
    <p class="achievements-page__next-kicker">${escapeHtml(NEXT_BADGE_KICKER)}</p>
    <p class="achievements-page__next-title">${escapeHtml(title)}</p>
    <p class="achievements-page__next-condition">${escapeHtml(condition)}</p>
    <p class="achievements-page__next-remaining">${escapeHtml(remainingText)}</p>
  `,
  });
}

/** One group, labelled by its own heading. */
function groupMarkup(group: BadgeGroup, index: number): string {
  // The index keeps heading ids unique even if a caller ever renders two walls
  // in one document; the visible title itself stays the plain game name.
  const headingId = `achievements-group-${index}-title`;
  return cardMarkup({
    tag: 'section',
    className: 'achievements-page__group',
    testId: `achievements-group-${group.key}`,
    ariaLabelledBy: headingId,
    content: `
    <h2 class="achievements-page__group-title" id="${headingId}">${escapeHtml(group.title)}</h2>
    ${listMarkup({
      className: 'achievements-page__badges',
      items: group.badges,
      item: badgeMarkup,
    })}
  `,
  });
}

/** Parse one shared helper's markup into an element owned by `doc`. */
function elementFromMarkup(doc: Document, markup: string): HTMLElement {
  const wrapper = doc.createElement('div');
  wrapper.innerHTML = markup;
  const element = wrapper.firstElementChild;
  if (element === null) {
    throw new Error('成就墙页面模板为空');
  }
  return element as HTMLElement;
}

/**
 * Render the achievements wall into a detached element.
 *
 * The caller mounts `element` and uses `title` for the document title. The
 * page reads nothing but `options.progress`: no storage, clock, network or
 * global game state is touched, so two calls with the same progress are
 * deep-equal.
 */
export function renderAchievementsPage(
  options: AchievementsPageOptions,
): RenderedAchievementsPage {
  const doc = requireDocument(options.document, '成就墙页面');
  const views = badgeViews(options.progress);
  const groups = badgeGroups(views);
  const summary = `已解锁 ${unlockedAchievementCount(options.progress)} / ${ACHIEVEMENT_TOTAL}`;

  const section = elementFromMarkup(
    doc,
    cardMarkup({
      tag: 'section',
      className: 'achievements-page',
      testId: 'achievements-page',
      ariaLabelledBy: 'achievements-title',
      content: `
    <header class="achievements-page__header">
      <p class="panel-kicker">ACHIEVEMENTS · 成就墙</p>
      <h1 id="achievements-title">${escapeHtml(ACHIEVEMENTS_PAGE_TITLE)}</h1>
      <p class="achievements-page__summary" data-testid="achievements-summary">${escapeHtml(
        summary,
      )}</p>
      <p class="achievements-page__intro">${escapeHtml(INTRO_TEXT)}</p>
    </header>
    ${nextBadgeMarkup(options.progress)}
    <div class="achievements-page__groups">
      ${groups.map(groupMarkup).join('')}
    </div>
    <footer class="achievements-page__footer">
      ${buttonMarkup({
        content: '返回大厅',
        variant: 'ghost',
        className: 'achievements-page__home',
        href: '#/',
        testId: 'achievements-home',
      })}
    </footer>
  `,
    }),
  );

  return { element: section, title: ACHIEVEMENTS_PAGE_TITLE };
}
