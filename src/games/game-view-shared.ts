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
import type { GamepadEvent } from '../core/gamepad';
import {
  hasRecordedAchievementProgress,
  readAchievementProgressSnapshot,
  type AchievementProgress,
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
export type SettlementGameId = ChallengeGameId & DailyGameId;

/**
 * Sync the shared difficulty selector inside `root` so exactly the button
 * matching `difficulty` is pressed. Selector markup is game-specific, but the
 * `[data-testid="difficulty-selector"] [data-difficulty]` lookup and the
 * `aria-pressed` contract are shared.
 */
export function syncDifficultySelector(
  root: ParentNode,
  difficulty: BestScoreDifficulty,
): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>(
    '[data-testid="difficulty-selector"] [data-difficulty]',
  )) {
    button.ariaPressed = `${button.dataset.difficulty === difficulty}`;
  }
}

/**
 * Read one achievement snapshot, or `null` when the read fails.
 *
 * The shared snapshot reader reports a failed backing-store read as
 * `status: 'failed'` with a `null` progress value, so a failed read hides the
 * settlement feedback while the existing save, challenge and best-score paths
 * still proceed.
 */
export function readAchievementSnapshot(
  storage: GameServices['storage'],
): AchievementProgress | null {
  return readAchievementProgressSnapshot(storage).progress;
}

/**
 * Shared settlement action lifecycle for one mounted game view:
 * `[ensure, clear]`.
 *
 * `ensure(state, seed, config)` creates the settlement actions for the first
 * terminal sync of this round. Repeated calls for the same round are a no-op,
 * so the settlement time and every action stay pinned to the first call.
 * `seed` and `config` describe the round currently on screen and feed the
 * challenge link. `clear()` removes the finished round's actions when leaving
 * the terminal state.
 */
export type SettlementActions<TState> = readonly [
  ensure: (
    state: TState,
    seed: number,
    config: ChallengeStartConfig,
  ) => void,
  clear: () => void,
];

/**
 * Frozen facts passed to a view's custom settlement action factories, so every
 * custom action uses the same summary and settlement instant as the shared
 * actions and records.
 */
export interface SettlementActionContext<TState> {
  readonly state: TState;
  readonly seed: number;
  readonly config: ChallengeStartConfig;
  readonly summary: ReportCard;
  readonly settledAt: Date;
}

/** One custom action: an element (or list) the lifecycle appends and clears. */
export type SettlementActionInput =
  | HTMLElement
  | readonly (HTMLElement | null | undefined)[]
  | null
  | undefined;

/** Build one custom settlement action from the frozen round context. */
export type SettlementActionFactory<TState> = (
  context: SettlementActionContext<TState>,
) => SettlementActionInput;

/** Settlement action slots whose DOM order a view can customize. */
export type SettlementActionSlot =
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
 *   at the same settlement time, after the report and daily writes.
 * - `compactAchievement` renders the achievement feedback in compact layout.
 * - `actionOrder` lists the slots in DOM order. Slots not listed keep their
 *   default relative order after the listed ones. Defaults to `save`,
 *   `extra`, `achievement`, `challenge`; a view whose existing layout differs
 *   (for example challenge, extra, achievement) sets its order explicitly so
 *   the shared controller reproduces it without moving nodes afterwards.
 *
 * Each custom factory is isolated: a throwing `createSaveAction` falls back to
 * the shared save action, a throwing `createExtraActions` adds no extra
 * actions, and the settlement writes and remaining actions still run.
 */
export interface SettlementActionsOptions<TState> {
  readonly createSaveAction?: SettlementActionFactory<TState>;
  readonly createExtraActions?: SettlementActionFactory<TState>;
  readonly compactAchievement?: boolean;
  readonly actionOrder?: readonly SettlementActionSlot[];
}

/** Normalize an action order to one entry per known slot, listed first. */
function settlementActionOrder(
  requested: readonly SettlementActionSlot[] | undefined,
): readonly SettlementActionSlot[] {
  const order: SettlementActionSlot[] = [];
  for (const slot of [...(requested ?? []), ...DEFAULT_SETTLEMENT_ACTION_ORDER]) {
    if (!order.includes(slot)) {
      order.push(slot);
    }
  }
  return order;
}

/**
 * Create the controller that builds and cleans up one round's settlement
 * actions: the save action (shared or custom), any extra actions, the
 * achievement feedback, the challenge action and the report-history / daily
 * writes.
 *
 * The settlement time is sampled once on the first `ensure()` call, so the
 * save button, custom actions, report history, daily check-in, challenge link
 * and achievement feedback all describe the same instant. `clear()` removes
 * every action node this controller created; a later `ensure()` starts a
 * fresh settlement.
 */
export function createSettlementActions<TState>(
  gameId: SettlementGameId,
  storage: GameServices['storage'],
  overlayActions: HTMLElement,
  announcer: HTMLElement,
  dailyDate: string | null,
  friendCard: ReportCard | null,
  options: SettlementActionsOptions<TState> = {},
): SettlementActions<TState> {
  const elements: HTMLElement[] = [];

  function clearSlots(): void {
    for (const slot of DEFAULT_SETTLEMENT_ACTION_ORDER) {
      slots[slot].length = 0;
    }
  }

  function clear(): void {
    elements.forEach((element) => element.remove());
    elements.length = 0;
    clearSlots();
  }

  function addAction(
    slot: SettlementActionSlot,
    action: SettlementActionInput,
  ): void {
    if (action === null || action === undefined) {
      return;
    }
    if (Array.isArray(action)) {
      for (const element of action) {
        if (element) {
          slots[slot].push(element);
        }
      }
    } else {
      slots[slot].push(action as HTMLElement);
    }
  }

  const slots: Record<SettlementActionSlot, HTMLElement[]> = {
    save: [],
    extra: [],
    achievement: [],
    challenge: [],
  };

  function ensure(state: TState, seed: number, config: ChallengeStartConfig): void {
    if (elements.length > 0) {
      return;
    }
    clearSlots();
    const settledAt = new Date();
    const summary = toReportSummary(gameId, state, formatReportTimeLabel(settledAt));
    const context: SettlementActionContext<TState> = {
      state,
      seed,
      config,
      summary,
      settledAt,
    };
    // Snapshot the achievement progress before the settlement writes so the
    // feedback block lists exactly what this round unlocked. A failed read
    // silently hides the feedback and never blocks the existing writes.
    const achievementBefore = readAchievementSnapshot(storage);
    if (options.createSaveAction) {
      try {
        addAction('save', options.createSaveAction(context));
      } catch {
        // A failed custom save action falls back to the shared save button.
        slots.save.push(createReportSaveAction(summary, { announcer }).element);
      }
    } else {
      slots.save.push(createReportSaveAction(summary, { announcer }).element);
    }
    // Record the history before building the optional challenge action, so a
    // link problem can never lose the finished run's report record.
    recordReportCard(summary, storage, settledAt.getTime());
    if (dailyDate) {
      recordDaily(dailyDate, gameId, summary, storage);
    }
    if (options.createExtraActions) {
      try {
        addAction('extra', options.createExtraActions(context));
      } catch {
        // A failed custom action factory never blocks the other actions.
      }
    }
    const achievementAfter = readAchievementSnapshot(storage);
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
    slots.challenge.push(
      createChallengeSettlement({
        gameId,
        seed,
        config,
        card: summary,
        friendCard,
      }).element,
    );
    for (const slot of settlementActionOrder(options.actionOrder)) {
      elements.push(...slots[slot]);
    }
    overlayActions.append(...elements);
  }

  return [ensure, clear];
}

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
export type BestScoreTracker = readonly [
  getBest: () => number,
  beginRound: (difficulty: BestScoreDifficulty, reread?: boolean) => void,
  syncScore: (score: number, difficulty: BestScoreDifficulty) => void,
  isNewRecord: (score: number) => boolean,
  destroy: () => void,
];

interface PendingBestWrite {
  readonly s: number;
  readonly d: BestScoreDifficulty;
  readonly t: number;
}

/**
 * Create the best-score tracker for one mounted view.
 *
 * Writes run through the shared Web Locks writer so they serialise across
 * tabs. Their completion is reconciled against the captured tier, round and
 * score: a stale round, tier switch, later score or destroyed view can never
 * overwrite the current HUD or new-record flag. An equal stored record is this
 * run's own write only when a successful write set it or its entry is still
 * pending; otherwise it is another tab's tie.
 */
export function createBestScoreTracker(
  storage: GameServices['storage'],
  gameId: BestScoreGameId,
  difficulty: BestScoreDifficulty,
  readScore: () => number,
  onChange: () => void,
): BestScoreTracker {
  let tier = difficulty;
  let best = readBestScore(storage, gameId, tier);
  let runStartBest = best;
  let runRaisedBest = false;
  let runRecordedBest = 0;
  let runToken = 0;
  let destroyed: boolean | undefined;
  let pendingBestWrites: PendingBestWrite[] = [];

  function applyBestScoreWrite(
    score: number,
    difficulty: BestScoreDifficulty,
    token: number,
    recorded: boolean,
  ): void {
    if (destroyed || difficulty !== tier) {
      return;
    }
    const storedBest = readBestScore(storage, gameId, difficulty);
    const stateScore = readScore();
    // Defensive isolation for a stale round's settle: the score-mismatch path
    // would reach the same final HUD and new-record state, but this guard also
    // keeps the stale settle from touching this round's recorded score or
    // clearing its optimistic new-record flag while this round's own write is
    // still pending.
    const sameRound = token === runToken;
    if (sameRound && recorded && score > runRecordedBest) {
      runRecordedBest = score;
    }
    if (sameRound && stateScore === score) {
      if (storedBest > score) {
        best = storedBest;
        runRaisedBest = false;
      } else {
        // Another tab holds exactly this score, so only an own write raises it.
        best = score;
        runRaisedBest = recorded || storedBest < score;
      }
    } else {
      // A higher score arrived while this write was queued, or a stale round's
      // write settled: the stored record still wins when another tab raised it
      // above the current score, while the in-flight write for the new maximum
      // owns the new-record flag.
      if (storedBest > best) {
        best = storedBest;
      }
      if (storedBest > stateScore) {
        runRaisedBest = false;
      }
    }
    onChange();
  }

  function persistBestScore(
    score: number,
    difficulty: BestScoreDifficulty,
    token: number,
  ): void {
    const pending: PendingBestWrite = { s: score, d: difficulty, t: token };
    pendingBestWrites.push(pending);
    const settle = (recorded: boolean): void => {
      pendingBestWrites = pendingBestWrites.filter((write) => write !== pending);
      applyBestScoreWrite(score, difficulty, token, recorded);
    };
    void recordBestScore(storage, gameId, difficulty, score).then(
      settle,
      () => settle(false),
    );
  }

  function beginRound(
    difficulty: BestScoreDifficulty,
    reread = false,
  ): void {
    tier = difficulty;
    runToken += 1;
    if (reread) {
      best = readBestScore(storage, gameId, tier);
    }
    runStartBest = best;
    runRaisedBest = false;
    runRecordedBest = 0;
  }

  function syncScore(score: number, difficulty: BestScoreDifficulty): void {
    tier = difficulty;
    // Reconcile with storage on every sync, not only when the score grows:
    // another tab can raise this tier's record after this run already wrote
    // its own best, and the HUD / settlement must then follow the stored
    // value instead of keeping a stale in-memory best and new-record flag.
    const storedBest = readBestScore(storage, gameId, difficulty);
    const standingBest = storedBest > best ? storedBest : best;
    if (score > standingBest) {
      // The HUD, settlement copy and new-record check always follow the
      // in-memory best immediately, even while the asynchronous write is
      // pending or storage is unavailable (private mode, quota).
      // Persistence is attempted once per new in-memory maximum, not on
      // every sync; the stored value stays authoritative across restarts.
      best = score;
      runRaisedBest = true;
      persistBestScore(score, difficulty, runToken);
      return;
    }
    best = standingBest;
    // Keep the flag when storage merely equals the score this run wrote
    // itself, including while that asynchronous write is still pending; a
    // higher stored record, or an equal one after this run's write failed,
    // belongs to another tab and is only a tie.
    if (
      storedBest > score ||
      (storedBest === score &&
        runRecordedBest !== score &&
        !pendingBestWrites.some(
          (write) =>
            write.t === runToken &&
            write.d === difficulty &&
            write.s === score,
        ))
    ) {
      runRaisedBest = false;
    }
  }

  function isNewRecord(score: number): boolean {
    return score > runStartBest && score > 0 && runRaisedBest;
  }

  return [
    () => best,
    beginRound,
    syncScore,
    isNewRecord,
    () => (destroyed = true),
  ];
}

/** Action phases the gamepad view can route to the game's handler. */
export type GamepadViewPhase = 'press' | 'release';

/**
 * Optional gamepad view configuration:
 * - `hintTag` is the hint node's tag name (default `p`).
 * - `hintPlacement` is `before` (insert before the passed anchor, default) or
 *   `append` (use the passed anchor as the host and append the hint to it).
 * - `phases` selects the action phases delivered to `onAction`; defaults to
 *   `['press']`, preserving press-only consumers.
 */
export interface GamepadViewOptions {
  readonly hintTag?: string;
  readonly hintPlacement?: 'before' | 'append';
  readonly phases?: readonly GamepadViewPhase[];
}

/**
 * Shared gamepad connection hint and action event routing:
 * `[syncHint, handleEvent, dispose]`.
 *
 * - `syncHint(connected)` reconciles the single connection hint with the
 *   connected state now.
 * - `handleEvent(event)` routes one runtime event; connection and phase
 *   semantics live here.
 * - `dispose()` removes the hint and ignores any later event.
 */
export type GamepadView = readonly [
  syncHint: (connected: boolean) => void,
  handleEvent: (event: GamepadEvent) => void,
  dispose: () => void,
];

/**
 * Create the gamepad event plumbing for one view: the single `gamepad-hint`
 * node shown while at least one controller is connected, and action routing.
 *
 * The shared runtime emits both `press` and `tap` for one press edge and
 * nothing further while held; only the configured phases are routed (by
 * default `press` alone, so each edge fires once and the paired `tap` /
 * `release` edges are ignored). Pass `phases: ['press', 'release']` for a game
 * whose held action has distinct press and release phases. Connection events
 * always reconcile the hint. The caller keeps the one-line subscription with
 * its `gameId` filter and lifecycle signal, then forwards every event here.
 */
export function createGamepadView(
  hintAnchor: HTMLElement,
  hintClassName: string,
  hintText: string | null,
  onAction: (action: GamepadAction, index: number, phase: GamepadViewPhase) => void,
  options: GamepadViewOptions = {},
): GamepadView {
  let hintElement: HTMLElement | null = null;
  let disposed: boolean | undefined;
  const hintTag = options.hintTag ?? 'p';
  const hintPlacement = options.hintPlacement ?? 'before';
  const phases = options.phases ?? ['press'];

  function syncHint(connected: boolean): void {
    if (hintText && connected) {
      if (!hintElement) {
        const hint = document.createElement(hintTag);
        hint.className = hintClassName;
        hint.dataset.testid = 'gamepad-hint';
        hint.textContent = hintText;
        hintElement = hint;
      }
      if (hintPlacement === 'append') {
        hintAnchor.append(hintElement);
      } else {
        hintAnchor.before(hintElement);
      }
      return;
    }
    hintElement?.remove();
    hintElement = null;
  }

  function handleEvent(event: GamepadEvent): void {
    if (disposed) {
      return;
    }
    if (event.type === 'connection') {
      syncHint(event.connectedIndices.length > 0);
    } else if (
      (event.phase === 'press' || event.phase === 'release') &&
      phases.includes(event.phase)
    ) {
      onAction(event.action, event.index, event.phase);
    }
  }

  function dispose(): void {
    disposed = true;
    syncHint(false);
  }

  return [syncHint, handleEvent, dispose];
}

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
export type ResumeController<TState> = readonly [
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
export function createResumeController<TState>(
  storage: GameServices['storage'],
  gameId: RunSaveGameId,
  start: GameStart | undefined,
  validateState: (state: unknown) => TState | null | false,
): ResumeController<TState> {
  const mode = runSaveModeForStart(start);
  const daily = start?.daily;
  const pending = mode
    ? (readRunSave<TState>(storage, gameId, validateState, { mode, daily })
        ?.state ?? null)
    : null;
  let lastSavedFingerprint: string | null = null;

  function write(state: TState, force = false): boolean {
    if (!mode) {
      return false;
    }
    const fingerprint = JSON.stringify(state);
    if (!force && fingerprint === lastSavedFingerprint) {
      return false;
    }
    const written = writeRunSave(storage, gameId, {
      mode,
      daily,
      savedAt: Date.now(),
      state,
    });
    if (written) {
      lastSavedFingerprint = fingerprint;
    }
    return written;
  }

  function clear(): void {
    if (mode) {
      clearRunSave(storage, gameId);
    }
    lastSavedFingerprint = null;
  }

  return [mode, daily ?? null, pending, write, clear];
}

/**
 * Toggle the resume prompt attributes on the existing ready-overlay controls.
 *
 * The primary button adopts `data-testid="run-resume"`, the discard button is
 * unhidden and the game root carries `data-run-save="resume"` only while a
 * saved round is waiting; otherwise all three revert to the ordinary ready
 * state without changing any copy or structure.
 */
export function syncResumePrompt(
  active: boolean,
  primaryButton: HTMLButtonElement,
  discardButton: HTMLButtonElement,
  gameRoot: HTMLElement,
): void {
  discardButton.hidden = !active;
  if (active) {
    primaryButton.dataset.testid = 'run-resume';
    gameRoot.dataset.runSave = 'resume';
  } else {
    delete primaryButton.dataset.testid;
    delete gameRoot.dataset.runSave;
  }
}
