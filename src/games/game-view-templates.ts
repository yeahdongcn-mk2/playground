/**
 * Lightweight HTML/DOM template helpers shared by game views.
 *
 * These helpers render the shared page shell, heading, panel cards, overlay
 * and announcer markup, and sync the shared difficulty selector. They depend
 * only on the shared difficulty contract, so a view that does not use the full
 * game-view skeleton (such as the blank example) can import them without
 * pulling in `game-view-shared` and its settlement / report modules.
 *
 * `game-view-shared.ts` imports and re-exports every helper here so the six
 * complete games keep their existing imports and behaviour.
 */

import { DIFFICULTY_LABELS, DIFFICULTY_TIERS } from '../share/difficulty';

/**
 * Sync a difficulty selector inside `root` so exactly the button matching
 * `difficulty` is pressed, or none when `difficulty` is `null`.
 *
 * Selector markup is game-specific, but the `[data-difficulty]` buttons and
 * the `aria-pressed` contract are shared. `selector` names the container that
 * holds those buttons and defaults to `[data-testid="difficulty-selector"]`;
 * a game whose preset group has another test id (for example Minesweeper's
 * `[data-testid="difficulty-presets"]`) passes it explicitly. A custom board
 * passes `null` so no preset stays pressed.
 */
export const syncDifficultySelector = (
  root: ParentNode,
  difficulty: string | null,
  selector = '[data-testid="difficulty-selector"]',
): void => {
  for (const button of root.querySelectorAll<HTMLButtonElement>(
    selector + ' [data-difficulty]',
  )) {
    button.ariaPressed = `${button.dataset.difficulty === difficulty}`;
  }
};

/** Options for {@link difficultyButtonsHtml}. */
interface DifficultyButtonsOptions {
  readonly testIds?: boolean;
  readonly disabled?: boolean;
}

/**
 * Render the three shared difficulty-tier selector buttons.
 *
 * `active` marks the matching tier pressed, or `null` when no tier is active.
 * The shared contract keeps the button order and labels from
 * `DIFFICULTY_TIERS` / `DIFFICULTY_LABELS`, and every button carries
 * `data-difficulty` and `aria-pressed` so {@link syncDifficultySelector} and
 * the existing click handlers keep working. `className` supplies the game's
 * own button class list; it is inserted as a literal class attribute and must
 * be trusted static markup.
 *
 * By default every button also carries `data-testid="difficulty-<tier>"`.
 * `options.testIds: false` omits that attribute for existing selectors that
 * only query `data-difficulty` (2048 and Tetris), and `options.disabled: true`
 * starts the buttons disabled (Tetris disables the selector until the scene is
 * ready). The defaults keep the Breakout and Minesweeper DOM unchanged.
 */
export const difficultyButtonsHtml = (
  active: string | null,
  className = 'button button--ghost',
  options: DifficultyButtonsOptions = {},
): string => {
  const { testIds = true, disabled = false } = options;
  return DIFFICULTY_TIERS.map(
    (tier) =>
      `<button class="${className}" type=button data-difficulty="${tier}"${
        testIds ? ` data-testid="difficulty-${tier}"` : ''
      } aria-pressed="${tier === active}"${disabled ? ' disabled' : ''}>${DIFFICULTY_LABELS[tier]}</button>`,
  ).join('');
};

/** One HUD stat shown in {@link gameHeadingHtml}. */
interface GameHeadingStat {
  readonly label: string;
  readonly value: string;
  readonly testId: string;
}

/** Options for {@link gameHeadingHtml}; every string is trusted static markup. */
interface GameHeadingOptions {
  readonly prefix: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly englishTitle: string;
  readonly stats?: readonly GameHeadingStat[];
  readonly trailingHtml?: string;
}

/**
 * Render the shared game page heading: the back-to-hub link, the title block
 * and the per-game HUD stats.
 *
 * `prefix` supplies the HUD class prefix (`<prefix>-hud` / `<prefix>-stat`).
 * An empty or omitted `stats` list omits the whole HUD, and `trailingHtml`
 * adds trusted static markup after it (for example a route pill). The copy,
 * class names and `aria-label` keep the existing game page contract.
 */
export const gameHeadingHtml = ({
  prefix,
  eyebrow,
  title,
  englishTitle,
  stats = [],
  trailingHtml = '',
}: GameHeadingOptions): string => {
  const hud = stats.length
    ? `<dl class="${prefix}-hud" aria-label=游戏数据>${stats
        .map(
          (stat) =>
            `<div class="${prefix}-stat"><dt>${stat.label}<dd data-testid="${stat.testId}">${stat.value}</div>`,
        )
        .join('')}</dl>`
    : '';
  return `<div class=game-heading><a class=back-link href=#/><span aria-hidden=true>←</span> 返回大厅</a><div class=game-heading-copy><p class=eyebrow><span class=status-dot aria-hidden=true></span> ${eyebrow}<h1>${title} <span>${englishTitle}</span></h1></div>${hud}${trailingHtml}</div>`;
}

/** Options for {@link panelCardHtml}; `body` is trusted static markup. */
interface PanelCardOptions {
  readonly kicker: string;
  readonly title: string;
  readonly body: string;
  readonly className?: string;
  readonly titleId?: string;
  /**
   * When `titleId` sets the heading id, also label the card with it (default
   * `true`). Set `false` when another element (for example a panel `<aside>`)
   * already owns `aria-labelledby` referencing that title, so the card itself
   * keeps no extra accessibility attribute.
   */
  readonly titleLabelsCard?: boolean;
  readonly testId?: string;
  readonly role?: string;
}

/**
 * Render one side-panel card: the `panel-card` wrapper, kicker, title and
 * view-provided body markup.
 *
 * `className` appends game-specific classes after `panel-card`. When
 * `titleId` is set it is put on the `h2` and referenced by the card's
 * `aria-labelledby`; `titleLabelsCard: false` keeps only the heading id when
 * an outer container owns that reference. `testId` and `role` add the optional
 * attributes a panel needs (for example a difficulty group or a scores
 * region).
 */
export const panelCardHtml = ({
  kicker,
  title,
  body,
  className,
  titleId,
  titleLabelsCard = true,
  testId,
  role,
}: PanelCardOptions): string => {
  const attributes = `class="panel-card${className ? ` ${className}` : ''}"${
    testId ? ` data-testid="${testId}"` : ''
  }${role ? ` role="${role}"` : ''}${
    titleId && titleLabelsCard ? ` aria-labelledby="${titleId}"` : ''
  }`;
  return `<div ${attributes}><p class=panel-kicker>${kicker}<h2${
    titleId ? ` id="${titleId}"` : ''
  }>${title}</h2>${body}</div>`;
}

/** Options for {@link gameOverlayHtml}; copy and actions are trusted markup. */
interface GameOverlayOptions {
  readonly prefix: string;
  readonly kicker: string;
  readonly title: string;
  readonly body: string;
  readonly actionsHtml: string;
  /**
   * Trusted static markup appended after the actions container inside the
   * overlay card (for example Snake and Tetris's duel entry control). Empty by
   * default so the Breakout and Minesweeper card DOM stays unchanged.
   */
  readonly afterActionsHtml?: string;
  readonly hidden?: boolean;
  readonly showScore?: boolean;
}

/**
 * Render the shared game overlay skeleton used for loading, ready and
 * settlement states.
 *
 * `prefix` derives every game-specific class and the default
 * `<prefix>-overlay-title` id used by `aria-labelledby`. The overlay keeps the
 * shared `overlay` / `overlay-kicker` / `overlay-title` / `overlay-body` /
 * `overlay-actions` test ids and DOM order. `hidden` starts a closed overlay
 * hidden (as Minesweeper's result overlay does); `showScore` includes the
 * initially hidden score line (as the engine games do); `afterActionsHtml`
 * appends static markup after the actions slot (as Snake and Tetris do for
 * their duel entry).
 */
export const gameOverlayHtml = ({
  prefix,
  kicker,
  title,
  body,
  actionsHtml,
  afterActionsHtml = '',
  hidden = false,
  showScore = true,
}: GameOverlayOptions): string => {
  const titleId = `${prefix}-overlay-title`;
  const score = showScore
    ? `<p class="${prefix}-overlay-score" data-testid=overlay-score hidden></p>`
    : '';
  return `<div class="${prefix}-overlay" data-testid=overlay role=group aria-labelledby="${titleId}"${
    hidden ? ' hidden' : ''
  }><div class="${prefix}-overlay-card"><p class=panel-kicker data-testid=overlay-kicker>${kicker}<h2 id="${titleId}" data-testid=overlay-title>${title}</h2><p class="${prefix}-overlay-body" data-testid=overlay-body>${body}${score}<div class="${prefix}-overlay-actions" data-testid=overlay-actions>${actionsHtml}</div>${afterActionsHtml}</div></div>`;
}

/** Render the shared visually-hidden live region every game view announces through. */
export const announcerHtml = (): string =>
  '<p class=sr-only data-testid=announcer aria-live=polite></p>';

/** Options for {@link gamePageShellHtml}; heading and content are trusted markup. */
interface GamePageShellOptions {
  readonly className: string;
  readonly testId: string;
  readonly status?: string;
  readonly headingHtml: string;
  readonly contentHtml: string;
}

/**
 * Render the outer `<section>` of a game page with its optional status marker,
 * shared heading placement and view-specific content.
 *
 * Views compose `headingHtml` and `contentHtml` from {@link gameHeadingHtml},
 * {@link panelCardHtml}, {@link gameOverlayHtml} and {@link announcerHtml}, so
 * the section class, test id and child order stay consistent across games.
 */
export const gamePageShellHtml = ({
  className,
  testId,
  status,
  headingHtml,
  contentHtml,
}: GamePageShellOptions): string =>
  `<section class="${className}" data-testid="${testId}"${
    status ? ` data-status="${status}"` : ''
  }>${headingHtml}${contentHtml}</section>`;
