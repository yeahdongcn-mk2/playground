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
 * The wall shows a summary (`已解锁 X / 18`), one group per tracked game with
 * its two badges, and a final「全局」group with the six aggregate badges. Every
 * badge carries the shared evaluation as data attributes (`data-state`,
 * `data-progress`, `data-target`) so an e2e test can assert the page without
 * depending on layout, and its accessible name repeats the title, condition,
 * progress and lock state.
 *
 * Badge text comes from the catalogue, which is untrusted only in the sense
 * that the page must not be able to turn it into markup: every title and
 * condition goes through {@link escapeHtml} before it is interpolated into a
 * template. The shell lazily dispatches `#/achievements` and mounts this page;
 * only the hub entry link is left to a later ticket.
 */

import { escapeHtml } from '../core/dom';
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

function requireDocument(candidate?: Document): Document {
  if (candidate !== undefined) {
    return candidate;
  }
  if (typeof document === 'undefined') {
    throw new Error('成就墙页面需要在浏览器文档中渲染');
  }
  return document;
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

/** One group, labelled by its own heading. */
function groupMarkup(group: BadgeGroup, index: number): string {
  // The index keeps heading ids unique even if a caller ever renders two walls
  // in one document; the visible title itself stays the plain game name.
  const headingId = `achievements-group-${index}-title`;
  const key = escapeHtml(group.key);
  const title = escapeHtml(group.title);
  return `<section class="achievements-page__group" data-testid="achievements-group-${key}" aria-labelledby="${escapeHtml(
    headingId,
  )}">
    <h2 class="achievements-page__group-title" id="${headingId}">${title}</h2>
    <ul class="achievements-page__badges">
      ${group.badges.map(badgeMarkup).join('')}
    </ul>
  </section>`;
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
  const doc = requireDocument(options.document);
  const views = badgeViews(options.progress);
  const groups = badgeGroups(views);
  const summary = `已解锁 ${unlockedAchievementCount(options.progress)} / ${ACHIEVEMENT_TOTAL}`;

  const section = doc.createElement('section');
  section.className = 'achievements-page';
  section.setAttribute('aria-labelledby', 'achievements-title');
  section.setAttribute('data-testid', 'achievements-page');
  section.innerHTML = `
    <header class="achievements-page__header">
      <p class="panel-kicker">ACHIEVEMENTS · 成就墙</p>
      <h1 id="achievements-title">${escapeHtml(ACHIEVEMENTS_PAGE_TITLE)}</h1>
      <p class="achievements-page__summary" data-testid="achievements-summary">${escapeHtml(
        summary,
      )}</p>
      <p class="achievements-page__intro">${escapeHtml(INTRO_TEXT)}</p>
    </header>
    <div class="achievements-page__groups">
      ${groups.map(groupMarkup).join('')}
    </div>
    <footer class="achievements-page__footer">
      <a class="button button--ghost achievements-page__home" href="#/" data-testid="achievements-home">返回大厅</a>
    </footer>
  `;

  return { element: section, title: ACHIEVEMENTS_PAGE_TITLE };
}
