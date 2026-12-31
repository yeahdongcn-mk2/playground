/**
 * Shared skeleton for game views.
 *
 * The six complete games repeat the same view plumbing around their own
 * engines: per-difficulty best-score persistence, settlement actions, the
 * difficulty selector state, the gamepad connection hint and one-shot action
 * routing, and the resume-save entry. This module owns those shared mechanics
 * so a game view only contributes its own state mapping, copy and handlers.
 *
 * The module sits in the game layer (`src/games/`, beside the per-game
 * folders) and never imports a specific game engine, scene or view. It reads
 * DOM and browser storage only through the passed-in elements, services and
 * callbacks, so it stays testable in jsdom and keeps the `core/` boundary
 * rules intact.
 */

import type { GameStart, GameServices } from '../core/game';
import type { GamepadEvent, GamepadRuntime } from '../core/gamepad';
import {
  hasRecordedAchievementProgress,
  readAchievementProgressSnapshot,
} from '../share/achievements';
import {
  readBestScore,
  type BestScoreDifficulty,
  type BestScoreGameId,
} from '../share/best-scores';
import { recordBestScore } from '../share/best-score-lock';
import type {
  ChallengeGameId,
  ChallengeStartConfig,
} from '../share/challenge-link';
import type { DailyGameId } from '../share/daily';
import { DIFFICULTY_LABELS, DIFFICULTY_TIERS } from '../share/difficulty';
import type { GamepadAction } from '../share/gamepad-controls';
import type { ReportCard } from '../share/report-card';
import {
  clearRunSave,
  readRunSave,
  runSaveModeForStart,
  writeRunSave,
  type RunSaveGameId,
  type RunSaveMode,
} from '../share/run-save';
import { createAchievementSettlement } from './achievement-settlement';
import {
  createChallengeSettlement,
} from './challenge-settlement';
import { recordDaily, recordReportCard } from './report-record';
import { toReportSummary } from './report-summary';
import {
  createReportSaveAction,
  formatReportTimeLabel,
} from './report-save-action';

/** Game ids supported by both the challenge-link and daily-round contracts. */
type SettlementGameId = ChallengeGameId & DailyGameId;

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

/**
 * Shared settlement action lifecycle for one mounted game view:
 * `[ensure, clear]`.
 *
 * `ensure(state, seed, config, terminal?)` creates the settlement actions for
 * the first sync of this settlement. Repeated calls while the same actions
 * are mounted are a no-op, so the settlement time and every action stay pinned
 * to the first call. `seed` and `config` describe the round currently on
 * screen and feed the challenge link. `terminal` (default `true`) selects a
 * terminal settlement; `false` describes a non-terminal settlement such as a
 * cleared level, which renders only the save and challenge actions and skips
 * the report-history, daily, extra-action and achievement work. `clear()`
 * removes the actions when leaving the settlement state before a later
 * outcome.
 */
type SettlementActions<TState> = readonly [
  ensure: (
    state: TState,
    seed: number,
    config: ChallengeStartConfig,
    terminal?: boolean,
  ) => void,
  clear: () => void,
];

/**
 * Frozen facts passed to a view's custom settlement action factories, so every
 * custom action uses the same summary and settlement instant as the shared
 * actions and records.
 */
interface SettlementActionContext<TState> {
  readonly state: TState;
  readonly seed: number;
  readonly config: ChallengeStartConfig;
  readonly summary: ReportCard;
  readonly settledAt: Date;
}

/** One custom action: an element (or list) the lifecycle appends and clears. */
type SettlementActionInput =
  | HTMLElement
  | readonly (HTMLElement | null | undefined)[]
  | null
  | undefined;

/** Build one custom settlement action from the frozen round context. */
type SettlementActionFactory<TState> = (
  context: SettlementActionContext<TState>,
) => SettlementActionInput;

/** Settlement action slots whose DOM order a view can customize. */
type SettlementActionSlot =
  | 'save'
  | 'extra'
  | 'achievement'
  | 'challenge';

const DEFAULT_SETTLEMENT_ACTION_ORDER: readonly SettlementActionSlot[] = [
  'save',
  'extra',
  'achievement',
  'challenge',
];

/**
 * Optional settlement customization:
 * - `createSaveAction` replaces the shared report-card save action; return
 *   `null` when the view already owns a static save control.
 * - `createExtraActions` adds more actions (links, replay buttons, ...) built
 *   at the same settlement time, after the report and daily writes. It is not
 *   consulted for a non-terminal settlement, which renders only save and
 *   challenge.
 * - `compactAchievement` renders the achievement feedback in compact layout.
 * - `actionOrder` lists the slots in DOM order. Slots not listed keep their
 *   default relative order after the listed ones. Defaults to `save`,
 *   `extra`, `achievement`, `challenge`; a view whose existing layout differs
 *   (for example save, challenge, achievement) sets its order explicitly so
 *   the shared controller reproduces it without moving nodes afterwards.
 * - `skipAfterFailedRead` skips the after-write achievement snapshot when the
 *   before-write snapshot failed, matching views that expect two achievement
 *   reads instead of the default third read.
 *
 * `createSaveAction` stays isolated: a throwing factory falls back to the
 * shared save action. A throwing `createExtraActions` drops only the extra
 * actions when `isRecoverableExtraActionError` classifies its error as
 * recoverable; the remaining save / achievement / challenge actions then
 * still settle. Any other error propagates after the report and daily writes
 * have completed, without building or appending later actions.
 */
interface SettlementActionsOptions<TState> {
  readonly createSaveAction?: SettlementActionFactory<TState>;
  readonly createExtraActions?: SettlementActionFactory<TState>;
  /**
   * Classifies an error thrown by `createExtraActions` as recoverable. A
   * recoverable error drops only the extra actions; every other error
   * propagates out of `ensure()`. Views declare their own recoverable boundary
   * here instead of relying on a blanket catch in the shared controller.
   */
  readonly isRecoverableExtraActionError?: (error: unknown) => boolean;
  readonly compactAchievement?: boolean;
  readonly actionOrder?: readonly SettlementActionSlot[];
  readonly skipAfterFailedRead?: boolean;
}

/**
 * Create the controller that builds and cleans up one round's settlement
 * actions: the save action (shared or custom), any extra actions, the
 * achievement feedback, the challenge action and the report-history / daily
 * writes.
 *
 * The settlement time is sampled once on the first `ensure()` call, so the
 * save button, custom actions, report history, daily check-in, challenge link
 * and achievement feedback all describe the same instant. A non-terminal
 * settlement (`ensure(..., false)`) still renders the save and challenge
 * actions at that instant but never writes the report, daily check-in or
 * achievements and never builds extra actions. `clear()` removes every action
 * node this controller created; a later `ensure()` starts a fresh settlement.
 */
export const createSettlementActions = <TState>(
  gameId: SettlementGameId,
  storage: GameServices['storage'],
  overlayActions: HTMLElement,
  announcer: HTMLElement,
  dailyDate: string | null,
  friendCard: ReportCard | null,
  options: SettlementActionsOptions<TState> = {},
): SettlementActions<TState> => {
  const { createSaveAction, createExtraActions } = options;
  const slots = {} as Record<SettlementActionSlot, HTMLElement[]>;
  let mounted = false;

  const clear = (): void => {
    for (const slot of DEFAULT_SETTLEMENT_ACTION_ORDER) {
      slots[slot]?.forEach((element) => element.remove());
      slots[slot] = [];
    }
    mounted = false;
  };

  const addAction = (
    slot: SettlementActionSlot,
    action: SettlementActionInput,
  ): void => {
    for (const element of [action].flat()) {
      if (element) {
        slots[slot].push(element);
      }
    }
  };

  const ensure = (
    state: TState,
    seed: number,
    config: ChallengeStartConfig,
    terminal = true,
  ): void => {
    if (mounted) {
      return;
    }
    clear();
    const settledAt = new Date();
    const summary = toReportSummary(
      gameId,
      state,
      formatReportTimeLabel(settledAt),
    );
    const context: SettlementActionContext<TState> = {
      state,
      seed,
      config,
      summary,
      settledAt,
    };
    // A non-terminal settlement (for example a cleared level) writes nothing:
    // no report history, daily check-in, extra actions or achievement snapshot
    // reads, only the save and challenge actions built below. The shared
    // snapshot reader reports a failed read as `status: 'failed'` with a
    // `null` progress value, so a failed read only hides achievement feedback.
    const achievementBefore = terminal
      ? readAchievementProgressSnapshot(storage).progress
      : null;
    let saved = false;
    if (createSaveAction) {
      try {
        addAction('save', createSaveAction(context));
        saved = true;
      } catch {
        // A failed custom save action falls back to the shared save button.
      }
    }
    if (!saved) {
      slots.save.push(createReportSaveAction(summary, { announcer }).element);
    }
    if (terminal) {
      // Record the history before building the optional challenge action, so a
      // link problem can never lose the finished run's report record.
      recordReportCard(summary, storage, +settledAt);
      if (dailyDate) {
        recordDaily(dailyDate, gameId, summary, storage);
      }
      if (createExtraActions) {
        try {
          addAction('extra', createExtraActions(context));
        } catch (error) {
          // The view owns the recoverable boundary: drop only errors it
          // explicitly classifies, and let unexpected failures surface after
          // the report / daily writes above.
          if (!options.isRecoverableExtraActionError?.(error)) {
            throw error;
          }
        }
      }
      const achievementAfter =
        achievementBefore || !options.skipAfterFailedRead
          ? readAchievementProgressSnapshot(storage).progress
          : null;
      if (
        achievementBefore &&
        achievementAfter &&
        hasRecordedAchievementProgress(achievementAfter)
      ) {
        try {
          slots.achievement.push(
            createAchievementSettlement(achievementBefore, achievementAfter, {
              compact: options.compactAchievement,
            }),
          );
        } catch {
          // A malformed achievement entry never blocks the other actions.
        }
      }
    }
    slots.challenge.push(
      createChallengeSettlement({
        gameId,
        seed,
        config,
        card: summary,
        friendCard,
      }).element,
    );
    for (const slot of new Set([
      ...(options.actionOrder ?? []),
      ...DEFAULT_SETTLEMENT_ACTION_ORDER,
    ])) {
      overlayActions.append(...slots[slot]);
    }
    mounted = true;
  };

  return [ensure, clear];
};

/**
 * Shared per-difficulty best-score state and asynchronous write reconciler:
 * `[getBest, beginRound, syncScore, isNewRecord, destroy]`.
 *
 * - `getBest()` returns the highest score known for the current tier,
 *   including pending writes.
 * - `beginRound(difficulty, reread?)` advances to a new run (start, restart,
 *   resume or tier switch): the round identity and tier advance and the
 *   new-record flags reset. With `reread` the best score is read from the new
 *   tier again, matching a restart or switch.
 * - `syncScore(score, difficulty)` reconciles the score against storage and
 *   schedules one serialised write when it is a new in-memory maximum.
 * - `isNewRecord(score)` reports whether the score beats the pre-run record
 *   and is still this run's record.
 * - `destroy()` ignores completions of already-started writes after the view
 *   is gone.
 */
type BestScoreTracker = readonly [
  getBest: () => number,
  beginRound: (difficulty: BestScoreDifficulty, reread?: boolean) => void,
  syncScore: (score: number, difficulty: BestScoreDifficulty) => void,
  isNewRecord: (score: number) => boolean,
  destroy: () => void,
];

interface PendingBestWrite {
  readonly s: number;
  readonly d: BestScoreDifficulty;
  /** Token of the latest round that requested or coalesced into this write. */
  t: number;
}

/**
 * Create the best-score tracker for one mounted view.
 *
 * Writes run through the shared Web Locks writer so they serialise across
 * tabs. Their completion is reconciled against the captured tier, round and
 * score: a stale round, tier switch, later score or destroyed view can never
 * overwrite the current HUD or new-record flag. An equal stored record is this
 * run's own write only when a successful write set it or its entry is still
 * pending; otherwise it is another tab's tie. A later round that reaches the
 * same tier and score while a write is in flight coalesces into that write
 * and shares its recorded ownership instead of queueing a duplicate.
 */
export const createBestScoreTracker = (
  storage: GameServices['storage'],
  gameId: BestScoreGameId,
  difficulty: BestScoreDifficulty,
  readScore: () => number,
  onChange: () => void,
): BestScoreTracker => {
  let tier = difficulty;
  let best = readBestScore(storage, gameId, tier);
  let runStartBest = best;
  let runRaisedBest = false;
  let runRecordedBest = 0;
  let runToken = 0;
  let destroyed: boolean | undefined;
  let pendingBestWrites: PendingBestWrite[] = [];

  const pendingBestWrite = (
    score: number,
    difficulty: BestScoreDifficulty,
  ): PendingBestWrite | undefined =>
    pendingBestWrites.find(
      (write) => write.d === difficulty && write.s === score,
    );

  const beginRound = (
    difficulty: BestScoreDifficulty,
    reread?: boolean,
  ): void => {
    tier = difficulty;
    runToken++;
    if (reread) {
      best = readBestScore(storage, gameId, tier);
    }
    runStartBest = best;
    runRaisedBest = false;
    runRecordedBest = 0;
  };

  const syncScore = (score: number, difficulty: BestScoreDifficulty): void => {
    tier = difficulty;
    // Reconcile with storage on every sync, not only when the score grows:
    // another tab can raise this tier's record after this run already wrote
    // its own best, and the HUD / settlement must then follow the stored
    // value instead of keeping a stale in-memory best and new-record flag.
    const storedBest = readBestScore(storage, gameId, difficulty);
    if (storedBest > best) {
      best = storedBest;
    }
    if (score > best) {
      // The HUD, settlement copy and new-record check always follow the
      // in-memory best immediately, even while the asynchronous write is
      // pending or storage is unavailable (private mode, quota).
      // Persistence is attempted once per new in-memory maximum, not on
      // every sync; the stored value stays authoritative across restarts.
      best = score;
      runRaisedBest = true;
      const pending = pendingBestWrite(score, difficulty);
      if (pending) {
        // A later round reaching the same tier and score reuses the in-flight
        // write and shares ownership of its result, so it still claims the new
        // record its own score raised instead of reading the old write as an
        // external tie.
        pending.t = runToken;
        return;
      }
      const entry: PendingBestWrite = {
        s: score,
        d: difficulty,
        t: runToken,
      };
      pendingBestWrites.push(entry);
      const settle = (recorded: boolean): void => {
        pendingBestWrites = pendingBestWrites.filter((write) => write !== entry);
        if (destroyed || difficulty !== tier) {
          return;
        }
        const stored = readBestScore(storage, gameId, difficulty);
        const stateScore = readScore();
        const ownsWrite = entry.t === runToken;
        if (ownsWrite && recorded && score > runRecordedBest) {
          runRecordedBest = score;
        }
        if (ownsWrite && stateScore === score) {
          runRaisedBest = recorded ? stored <= score : stored < score;
          best = runRaisedBest ? score : stored;
        } else {
          // A higher score arrived while this write was queued, or a stale
          // round's write settled: the stored record still wins when another
          // tab raised it above the current score, while the in-flight write
          // for the new maximum owns the new-record flag.
          if (stored > best) {
            best = stored;
          }
          if (stored > stateScore) {
            runRaisedBest = false;
          }
        }
        onChange();
      };
      void recordBestScore(storage, gameId, difficulty, score).then(
        settle,
        () => settle(false),
      );
    } else {
      // Keep the flag when storage merely equals the score this run wrote
      // itself, including while that asynchronous write is still pending; a
      // higher stored record, or an equal one after this run's write failed,
      // belongs to another tab and is only a tie.
      if (
        storedBest > score ||
        (storedBest === score &&
          runRecordedBest !== score &&
          pendingBestWrite(score, difficulty)?.t !== runToken)
      ) {
        runRaisedBest = false;
      }
    }
  };

  return [
    () => best,
    beginRound,
    syncScore,
    (score: number) => score > runStartBest && score > 0 && runRaisedBest,
    () => (destroyed = true),
  ];
}

/** Action phases the gamepad view can route to the game's handler. */
export type GamepadViewPhase = 'press' | 'release';

/** Where the connection hint node is inserted relative to its anchor. */
type GamepadHintPlacement = 'before' | 'after' | 'append';

/**
 * Optional gamepad view configuration:
 * - `hintTag` is the hint node's tag name (default `p`).
 * - `hintPlacement` is `before` (insert before the passed anchor, default),
 *   `after` (insert after the passed anchor) or `append` (use the passed
 *   anchor as the host and append the hint to it).
 * - `phases` selects what the runtime input means to the view; defaults to
 *   `['press']`, preserving press-only consumers. Including `release` routes
 *   held presses and their owned releases (the controller that pressed an
 *   action owns its release even after the first controller changes).
 * - `tap` treats a `tap` edge as a press fallback when it is not paired with an
 *   accepted press edge from that controller, and suppresses the paired tap
 *   after an accepted press edge. A rejected press does not claim ownership,
 *   so its paired tap is still offered as a press fallback.
 * - `first` returns the first connected controller index, or `null` when
 *   none is connected. When provided, presses from any other controller are
 *   ignored; a held action's release still reaches the controller that pressed
 *   it.
 *
 * `onAction` may return `false` from a press to reject it (a void return is
 * accepted, preserving existing handlers). Only an accepted press claims
 * ownership, so a rejected press from another controller leaves the existing
 * owner and its later release intact.
 */
export interface GamepadViewOptions {
  readonly hintTag?: string;
  readonly hintPlacement?: GamepadHintPlacement;
  readonly phases?: readonly GamepadViewPhase[];
  readonly tap?: boolean;
  readonly first?: () => number | null;
}

/**
 * Shared gamepad connection hint and action event routing:
 * `[syncHint, handleEvent, dispose]`.
 *
 * - `syncHint(connected)` reconciles the single connection hint with the
 *   connected state now.
 * - `handleEvent(event)` routes one runtime event; connection, controller,
 *   direction and phase semantics live here.
 * - `dispose()` removes the hint, forgets held directions / handled presses
 *   and ignores any later event.
 */
export type GamepadView = readonly [
  syncHint: (connected: boolean) => void,
  handleEvent: (event: GamepadEvent) => void,
  dispose: () => void,
];

/**
 * Action callback for one view: return `false` from a press to reject it;
 * returning `void` accepts it, so existing press-only handlers stay compatible.
 */
type GamepadViewActionHandler = (
  action: GamepadAction,
  index: number,
  phase: GamepadViewPhase,
) => boolean | void;

/**
 * Create the gamepad event plumbing for one view: the single `gamepad-hint`
 * node shown while at least one controller is connected, and action routing.
 *
 * The shared runtime emits both `press` and `tap` for one press edge and
 * nothing further while held; only the configured phases are routed (by
 * default `press` alone, so each edge fires once and the paired `tap` /
 * `release` edges are ignored). Pass `phases: ['press', 'release']` for a game
 * whose held action has distinct press and release phases, or set `tap` to
 * treat tap-only input as a press fallback. Connection events always reconcile
 * the hint. {@link connectGamepadView} owns the runtime subscription, initial
 * hint synchronisation and lifecycle cleanup for the returned view.
 */
export const createGamepadView = (
  hintAnchor: HTMLElement,
  hintClassName: string,
  hintText: string | null,
  onAction: GamepadViewActionHandler,
  options: GamepadViewOptions = {},
): GamepadView => {
  let hintElement: HTMLElement | null = null;
  let disposed: boolean | undefined;
  const {
    hintTag = 'p',
    hintPlacement = 'before',
    phases = ['press'],
    tap,
    first,
  } = options;
  /** Controller index that currently owns each held or handled action. */
  const owners: Record<string, number | undefined> = {};

  const syncHint = (connected: boolean): void => {
    if (hintText && connected) {
      if (!hintElement) {
        const hint = document.createElement(hintTag);
        hint.className = hintClassName;
        hint.dataset.testid = 'gamepad-hint';
        hint.textContent = hintText;
        hintElement = hint;
      }
      hintAnchor[hintPlacement](hintElement);
    } else {
      hintElement?.remove();
      hintElement = null;
    }
  };

  const handleEvent = (event: GamepadEvent): void => {
    if (disposed) {
      return;
    }
    if (event.type === 'connection') {
      return syncHint(event.connectedIndices.length > 0);
    }
    const { index, action, phase } = event;
    const owner = owners[action];
    if (phase === 'release') {
      // Release the action this view actually applied, even when a disconnect
      // changed the first connected index before the edge.
      if (owner === index) {
        owners[action] = -1;
        if (phases.includes(phase)) {
          onAction(action, index, phase);
        }
      }
      return;
    }
    if (
      (phase === 'press' || tap) &&
      !(first && index !== first()) &&
      !(tap && owner === index) &&
      phases.includes('press')
    ) {
      // Only a real press edge holds the action until release, and only an
      // accepted press claims ownership. A rejected press from another
      // controller must not take the action away from its current owner. A
      // tap-only fallback has no release edge, so it must stay repeatable and
      // must not swallow a later press or tap for the same action.
      const accepted = onAction(action, index, 'press');
      if (phase === 'press' && accepted !== false) {
        owners[action] = index;
      }
    }
  };

  return [
    syncHint,
    handleEvent,
    () => {
      disposed = true;
      syncHint(false);
    },
  ];
}

/**
 * Bind one gamepad view to the shared runtime and mount lifecycle.
 *
 * Subscribes the view's event handler with the game id filter, initialises
 * the connection hint from the controllers already connected at mount time,
 * and returns one idempotent cleanup that unsubscribes, releases the
 * subscription closure reference, disposes the view (removing the hint and
 * ignoring later events) and drops the abort listener.
 * Aborting `signal` runs that cleanup immediately, which is the same teardown
 * the view calls on destroy. Without a runtime the view still gets the same
 * disposer so a mount has one cleanup path.
 *
 * A runtime whose connected list cannot be read is treated as disconnected:
 * the view stays subscribed and still shows the hint on a later connection
 * event instead of failing the mount.
 */
export const connectGamepadView = (
  view: GamepadView,
  runtime: GamepadRuntime | undefined,
  gameId: string,
  signal?: AbortSignal,
): () => void => {
  const [syncHint, handleEvent, dispose] = view;
  let detached: boolean | undefined;
  let unsubscribe: (() => void) | undefined;
  const detach = (): void => {
    if (detached) {
      return;
    }
    detached = true;
    signal?.removeEventListener('abort', detach);
    unsubscribe?.();
    // Release the subscription closure so cleanup does not keep the runtime
    // and listener it captured reachable for as long as the cleanup exists.
    unsubscribe = undefined;
    dispose();
  };
  if (signal?.aborted) {
    detach();
    return detach;
  }
  signal?.addEventListener('abort', detach, { once: true });
  if (runtime) {
    const subscription = runtime.subscribe(handleEvent, { gameId });
    // subscribe may synchronously poll and abort the signal before it returns.
    if (detached) {
      return subscription(), detach;
    }
    unsubscribe = subscription;
    let connected = false;
    try {
      connected = runtime.connectedIndices().length > 0;
    } catch {
      // An unreadable connected list simply shows no hint.
    }
    syncHint(connected);
  }
  return detach;
};

/**
 * Shared resume-save entry state for one mounted view:
 * `[mode, dailyDate, pending, write, clear]`.
 *
 * - `mode` is the resume-save mode for this start, or `null` for challenge /
 *   ghost rounds.
 * - `dailyDate` is the local daily date key of this mount, or `null`.
 * - `pending` is the validated saved round waiting behind the ready prompt, or
 *   `null`. Views copy it into their own state once the player resumes,
 *   discards or restarts.
 * - `write(state, force?)` persists one unfinished snapshot. Unchanged
 *   snapshots are skipped unless `force` is set; a non-resumable mount or
 *   storage failure returns `false` and leaves keys untouched.
 * - `clear()` removes only this game's resume key and forgets the last
 *   fingerprint.
 */
type ResumeController<TState> = readonly [
  mode: RunSaveMode | null,
  dailyDate: string | null,
  pending: TState | null,
  write: (state: TState, force?: boolean) => boolean,
  clear: () => void,
];

/**
 * Create the resume-save controller for one mounted view.
 *
 * Reading follows the shared `<gameId>.run` contract: a normal / daily start
 * reads its expected mode and day, a challenge or ghost start leaves the key
 * untouched, and corrupt data self-heals only its own key. Writes fingerprint
 * the snapshot so unchanged state is skipped, while `force` refreshes
 * `savedAt` on pause / page hide.
 */
export const createResumeController = <TState>(
  storage: GameServices['storage'],
  gameId: RunSaveGameId,
  start: GameStart | undefined,
  validateState: (state: unknown) => TState | null | false,
): ResumeController<TState> => {
  const mode = runSaveModeForStart(start);
  const daily = start?.daily;
  const pending =
    (mode &&
      readRunSave<TState>(storage, gameId, validateState, { mode, daily })
        ?.state) ??
    null;
  let lastSavedFingerprint: string | null = null;

  return [
    mode,
    daily ?? null,
    pending,
    (state: TState, force?: boolean): boolean => {
      if (!mode) {
        return false;
      }
      const fingerprint = JSON.stringify(state);
      if (!force && fingerprint === lastSavedFingerprint) {
        return false;
      }
      return (
        writeRunSave(storage, gameId, {
          mode,
          daily,
          savedAt: Date.now(),
          state,
        }) && ((lastSavedFingerprint = fingerprint), true)
      );
    },
    (): void => {
      if (mode) {
        clearRunSave(storage, gameId);
      }
      lastSavedFingerprint = null;
    },
  ];
};

/**
 * Toggle the resume prompt attributes on the existing ready-overlay controls.
 *
 * The primary button adopts `data-testid="run-resume"`, the discard button is
 * unhidden and the game root carries `data-run-save="resume"` only while a
 * saved round is waiting; otherwise all three revert to the ordinary ready
 * state without changing any copy or structure.
 */
export const syncResumePrompt = (
  active: boolean,
  primaryButton: HTMLButtonElement,
  discardButton: HTMLButtonElement,
  gameRoot: HTMLElement,
): void => {
  discardButton.hidden = !active;
  if (active) {
    primaryButton.dataset.testid = 'run-resume';
    gameRoot.dataset.runSave = 'resume';
  } else {
    delete primaryButton.dataset.testid;
    delete gameRoot.dataset.runSave;
  }
};
