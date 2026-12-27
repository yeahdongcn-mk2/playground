import type { SoundEvent } from '../../core/audio';
import { query, setText } from '../../core/dom';
import type { GamepadEvent } from '../../core/gamepad';
import type { GameHandle, GameServices, GameStart } from '../../core/game';
import {
  hasRecordedAchievementProgress,
  readAchievementProgressSnapshot,
  type AchievementProgress,
} from '../../share/achievements';
import type { ChallengeStartConfig } from '../../share/challenge-link';
import type { GhostRun, GhostRunResult } from '../../share/ghost-contract';
import { createGhostLedger } from '../../share/ghost-ledger';
import { gamepadHintFor } from '../../share/gamepad-controls';
import {
  INTERACTIVE_FOCUS_SELECTOR,
  keyboardActionForCode,
  keyboardKeycapsFor,
} from '../../share/keyboard-controls';
import { formatReportTimeLabel } from '../../share/report-time';
import { createAchievementSettlement } from '../achievement-settlement';
import {
  createChallengeSettlement,
  type ChallengeSettlement,
} from '../challenge-settlement';
import { createGhostLinkAction, type GhostLinkAction } from '../ghost-link-action';
import { recordDaily, recordReportCard } from '../report-record';
import { toReportSummary } from '../report-summary';
import {
  clearRunSave,
  readRunSave,
  runSaveModeForStart,
  writeRunSave,
  type RunSaveExpected,
} from '../../share/run-save';
import {
  FIXED_STEP_MS,
  MAX_HITS,
  MOMENTUM_FOR_BREAK,
  TELEGRAPH_TICKS,
  TICKS_PER_SECOND,
  ZhenShaEngine,
  parseZhenShaSavedState,
  type ZhenShaAction,
  type ZhenShaEvent,
  type ZhenShaEventType,
  type ZhenShaSavedState,
  type ZhenShaSnapshot,
  type ZhenShaStatus,
  type ZhenShaTimingOverride,
} from './engine';
import {
  GhostReplayError,
  type GhostComparison,
  type GhostRaceDisplay,
  type GhostRaceState,
} from './ghost';
import { createGhostSession, type GhostSession } from './ghost-session';
import {
  markTutorialDone,
  readTutorialState,
  TUTORIAL_DONE_STATE,
  TUTORIAL_HINT_TEXT,
  type TutorialState,
} from './tutorial';
import {
  debugQueryFromHash,
  MAX_DEBUG_STEP_TICKS,
  parseDebugQuery,
  type ZhenShaDebugApi,
  type ZhenShaDebugOptions,
  type ZhenShaDebugState,
  type ZhenShaDebugWindow,
} from './debug';
import { createModalFocus } from './modal-focus';
import {
  SETTLEMENT_HEIGHT,
  SETTLEMENT_WIDTH,
  createSettlement,
  downloadSettlementPng,
  drawSettlement,
  formatSettlementElapsed,
  type ZhenShaSettlement,
} from './settlement';
import { abortError } from '../view-runtime';
import './zhen-sha.css';

/**
 * Upper bound for the drained event trail stored in `zhen-sha.run`.
 *
 * The shared run-save envelope caps the whole serialized state at
 * `RUN_SAVE_MAX_BYTES` (64 KiB), and one event is roughly 30-40 bytes, so an
 * unbounded trail eventually makes every later snapshot write fail silently
 * and loses the newest progress. Keeping the newest 512 events (well under
 * half the ceiling even with the largest safe-integer step) bounds the payload
 * for arbitrarily long duels. The live in-memory trail still holds the whole
 * session for the current settlement; only the resumable tail is bounded.
 */
export const MAX_PERSISTED_DUEL_EVENTS = 512;

/** Hold this long without lifting to turn the tap into a charged strike. */
export const HOLD_TO_CHARGE_MS = 220;
/** Logical canvas size; CSS scales it down to the available 320px-wide stage. */
const CANVAS_WIDTH = 360;
const CANVAS_HEIGHT = 560;
/** How long a successful/failed exchange stays visible on the canvas. */
const FLASH_MS = 420;
const RESULT_FLASH_MS = 900;
const TAU = Math.PI * 2;
/** Hint ring pulse; keep in sync with the @keyframes name in zhen-sha.css. */
const TUTORIAL_PULSE_ANIMATION = 'zhen-sha-tutorial-pulse 1100ms ease-in-out infinite';

/** Keyboard game id used to look up the shared press / release bindings. */
const KEYBOARD_GAME_ID = 'zhen-sha';
/** Shared game id used to look up the gamepad action filter and hint. */
const GAMEPAD_GAME_ID = 'zhen-sha';
const GAMEPAD_HINT = gamepadHintFor(GAMEPAD_GAME_ID);

/**
 * Keys and action copy come straight from the shared keyboard contract so the
 * hints, CONTROLS panel and key handling cannot drift from the other games.
 */
const KEYBOARD_KEYCAPS = keyboardKeycapsFor(KEYBOARD_GAME_ID);
const KEYBOARD_CODES: readonly string[] = Object.freeze(
  KEYBOARD_KEYCAPS.map((entry) => entry.code),
);
const KEYBOARD_LABEL = KEYBOARD_KEYCAPS.map((entry) => entry.keycap).join(' / ');
const KEYBOARD_KEYCAP_HTML = KEYBOARD_KEYCAPS.map(
  (entry) => `<kbd>${entry.keycap}</kbd>`,
).join(' / ');

function keyboardCopyFor(phase: 'press' | 'release'): string {
  const actions: string[] = [];
  for (const code of KEYBOARD_CODES) {
    const action = keyboardActionForCode(KEYBOARD_GAME_ID, code, phase);
    if (action !== null && !actions.includes(action)) {
      actions.push(action);
    }
  }
  return actions.join(' / ');
}

const KEYBOARD_PRESS_COPY = keyboardCopyFor('press');
const KEYBOARD_RELEASE_COPY = keyboardCopyFor('release');

const STATUS_LABELS: Readonly<Record<ZhenShaStatus, string>> = {
  playing: '进行中',
  won: '胜利',
  lost: '失败',
};

/**
 * Colour-independent live race copy. The ghost is only drawn as a translucent
 * second staff, so the same lead/behind state is always spelled out in the HUD
 * and the canvas aria label.
 */
const GHOST_STATE_LABELS: Readonly<Record<GhostRaceState, string>> = {
  level: '与幽灵并驾齐驱',
  'ghost-ahead': '幽灵领先，你在追',
  'ghost-overtaken': '你已反超幽灵',
  'ghost-finished': '幽灵已完赛',
  'player-finished': '本局已结束',
};

const CANVAS_LABEL = '黑宣纸上的黑煞首领与金棍';

const SOUND_BY_EVENT: Readonly<Record<ZhenShaEventType, SoundEvent | null>> = {
  perfect: 'perfect',
  normal: 'normal',
  miss: 'miss',
  hit: 'hit',
  strike: 'strike',
  break: 'break',
  'break-end': null,
  finisher: 'finisher',
  win: 'win',
  lose: 'lose',
};

const VIEW_HTML = `<section class="zhen-sha-game" data-testid="zhen-sha-game" data-status="playing">
<div class="game-heading">
<a class="back-link" href="#/">
<span aria-hidden="true">←</span> 返回大厅
</a>
<div class="game-heading-copy">
<p class="eyebrow"><span class="status-dot" aria-hidden="true"></span> DOM · 动作 · 弹反</p>
<h1>镇煞 <span>Zhen Sha</span></h1>
</div>
<dl class="zhen-sha-hud" aria-label="游戏数据">
<div class="zhen-sha-stat">
<dt>势</dt>
<dd class="zhen-sha-momentum" data-testid="momentum" data-filled="0"
aria-label="势 0 / 3">
<span class="zhen-sha-pip" aria-hidden="true"></span>
<span class="zhen-sha-pip" aria-hidden="true"></span>
<span class="zhen-sha-pip" aria-hidden="true"></span>
</dd>
</div>
<div class="zhen-sha-stat">
<dt>完美</dt>
<dd data-testid="perfects">0</dd>
</div>
<div class="zhen-sha-stat">
<dt>中招</dt>
<dd data-testid="hits">0 / ${MAX_HITS}</dd>
</div>
</dl>
</div>
<div class="zhen-sha-layout">
<div class="zhen-sha-main">
<div class="zhen-sha-stage" data-testid="zhen-sha-stage">
<canvas class="zhen-sha-canvas" data-testid="zhen-sha-canvas"
role="img" aria-label="${CANVAS_LABEL}"></canvas>
<div class="zhen-sha-tutorial" data-testid="tutorial-hint"
data-motion="animated" hidden>
<span class="zhen-sha-tutorial-ring" data-testid="tutorial-ring" aria-hidden="true"></span>
<span class="zhen-sha-tutorial-copy" data-testid="tutorial-copy">${TUTORIAL_HINT_TEXT}</span>
</div>
<div class=zhen-sha-marks aria-hidden=true><span class=zhen-sha-wordmark>镇煞</span><span class=zhen-sha-seal>镇煞</span><span class=zhen-sha-arc-glow></span><span class=zhen-sha-arc-edge></span></div>
<div class="zhen-sha-overlay" data-testid="overlay" role="dialog" aria-modal="true"
aria-labelledby="zhen-sha-overlay-title" aria-describedby="zhen-sha-overlay-body" hidden>
<div class="zhen-sha-overlay-card zhen-sha-settlement" data-testid="settlement">
<p class="panel-kicker" data-testid="overlay-kicker">RESULT</p>
<h2 id="zhen-sha-overlay-title" data-testid="overlay-title">对决结束</h2>
<canvas class="zhen-sha-settlement-canvas" data-testid="settlement-canvas"
data-stamps="0"
width="${SETTLEMENT_WIDTH}" height="${SETTLEMENT_HEIGHT}" role="img"
aria-label="战绩符：朱印、完美数、用时、首领阶段与弹回刀光"></canvas>
<dl class="zhen-sha-settlement-stats" id="zhen-sha-overlay-body">
<div><dt>完美</dt><dd data-testid="settlement-perfects">0</dd></div>
<div><dt>用时</dt><dd data-testid="settlement-elapsed">0.0s</dd></div>
<div><dt>刀光</dt><dd data-testid="settlement-slashes">0 道</dd></div>
<div><dt>首领</dt><dd data-testid="settlement-boss">—</dd></div>
</dl>
<p class="zhen-sha-ghost-compare" data-testid="ghost-compare" role="status"
aria-live="polite" hidden></p>
<div class="zhen-sha-overlay-actions">
<button class="button button--primary" type="button" data-action="restart"
data-testid="overlay-restart">再来一局</button>
<button class="button button--ghost" type="button" data-action="save-seal"
data-testid="overlay-save-seal">保存战绩符</button>
<a class="button button--ghost" href="#/" data-testid="overlay-lobby">返回大厅</a>
</div>
</div>
</div>
</div>
<ul class="zhen-sha-hints" data-testid="gesture-hints" aria-label="手势与键盘键位">
<li><span>轻点 / 长按 / 松手</span>格挡 / 蓄势 / 棍击</li>
<li><span>${KEYBOARD_LABEL}</span>${KEYBOARD_PRESS_COPY}</li>
<li><span>${KEYBOARD_LABEL}</span>${KEYBOARD_RELEASE_COPY}</li>
</ul>
<p class="zhen-sha-gesture-note" data-testid="gesture-note">
杀招出手前一瞬轻点才是完美格挡。完美三次破防，破防后按住蓄势、松手终结。
</p>
</div>
<aside class="zhen-sha-panel" aria-label="操作与状态">
<div class="panel-card">
<p class="panel-kicker">CONTROLS</p>
<h2>手势与键位</h2>
<dl class="control-list" data-testid="control-list">
<div><dt>轻点</dt><dd>格挡杀招</dd></div>
<div><dt>长按</dt><dd>蓄起金棍</dd></div>
<div><dt>松手</dt><dd>一棍击出</dd></div>
<div><dt>${KEYBOARD_KEYCAP_HTML}</dt><dd>${KEYBOARD_PRESS_COPY}</dd></div>
<div><dt>${KEYBOARD_KEYCAP_HTML}</dt><dd>${KEYBOARD_RELEASE_COPY}</dd></div>
</dl>
</div>
<div class="panel-card">
<p class="panel-kicker">STATUS</p>
<h2>本局</h2>
<p class="zhen-sha-row"><span>判定</span><strong data-testid="judgement">等待出手</strong></p>
<p class="zhen-sha-row"><span>得分</span><strong data-testid="score">0</strong></p>
<p class="zhen-sha-row"><span>状态</span><strong data-testid="status">进行中</strong></p>
<p class="zhen-sha-row" data-testid="ghost-row" hidden><span>幽灵</span><strong
data-testid="ghost-status" role="status" aria-live="polite">—</strong></p>
<div class="panel-actions">
<button class="button button--ghost" type="button" data-action="restart"
data-testid="restart-button">重开</button>
</div>
</div>
<p class="zhen-sha-note" data-testid="sidebar-note">
首领只有一招：长枪突刺。看准枪尖亮起的时机轻点，三次完美便破防。
</p>
<p class="sr-only" data-testid="announcer" aria-live="polite"></p>
</aside>
</div>
</section>`;

/**
 * Debug seam: only an explicit `?debug=1` after the hash route enables it.
 * The dev server does not turn it on implicitly, so a normal entry never
 * installs `window.__playground` and never loses its live frame loop.
 */
function currentDebugOptions(): ZhenShaDebugOptions {
  return parseDebugQuery(
    debugQueryFromHash(window.location.hash, window.location.search),
  );
}

function debugWindow(): ZhenShaDebugWindow {
  return window as unknown as ZhenShaDebugWindow;
}

/** Metadata elements that cannot receive focus and should not be made inert. */
const NON_RENDERED_TAGS = new Set(['LINK', 'META', 'NOSCRIPT', 'SCRIPT', 'STYLE', 'TEMPLATE']);

/**
 * Everything outside the game's mount subtree that receives focus: the page
 * shell (skip link, site header and nav, footer). The settlement overlay lives
 * inside the mount root, so walking up and inverting each ancestor's children
 * never contains an ancestor of the overlay and cannot inert it.
 */
function collectPageShell(root: HTMLElement): HTMLElement[] {
  const shell: HTMLElement[] = [];
  let node: HTMLElement = root;
  while (node.parentElement !== null && node.parentElement !== document.documentElement) {
    const parent: HTMLElement = node.parentElement;
    for (const sibling of parent.children) {
      if (
        sibling !== node
        && sibling instanceof HTMLElement
        && !NON_RENDERED_TAGS.has(sibling.tagName)
      ) {
        shell.push(sibling);
      }
    }
    node = parent;
  }
  return shell;
}

function removeDebugApi(owner: () => void): void {
  const win = debugWindow();
  const api = win.__playground;
  if (api !== undefined && api.gameId === 'zhen-sha' && api.destroy === owner) {
    delete win.__playground;
  }
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Only a pending tutorial overrides the chart's opening; done keeps it. */
function tutorialTiming(state: TutorialState): ZhenShaTimingOverride {
  return state.pending ? { firstTelegraphTicks: state.firstTelegraphTicks } : {};
}

interface Flash {
  readonly type: ZhenShaEventType;
  remainingMs: number;
}

/** Debug state plus the settlement of the same duel, read through the seam. */
export interface ZhenShaDebugStateWithSettlement extends ZhenShaDebugState {
  readonly settlement: ZhenShaSettlement | null;
}

/** The shared seam, narrowed so `getState()` exposes this view's settlement. */
export interface ZhenShaDebugApiWithSettlement extends ZhenShaDebugApi {
  readonly getState: () => ZhenShaDebugStateWithSettlement;
}

/**
 * State stored behind `zhen-sha.run`: the complete engine snapshot plus the
 * newest bounded slice of the view's drained event trail, so a resumed duel
 * settles with the same recent slashes and seal readout as an uninterrupted
 * one without ever outgrowing `RUN_SAVE_MAX_BYTES`.
 */
interface ZhenShaRunState {
  readonly engine: ZhenShaSavedState;
  readonly events: readonly ZhenShaEvent[];
}

/**
 * Validate an untrusted `zhen-sha.run` state. Only an unfinished (playing)
 * duel is resumable; finished or malformed data self-heals like corrupt JSON.
 */
function parseZhenShaRunState(value: unknown): ZhenShaRunState | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const engine = parseZhenShaSavedState(record.engine);
  if (engine === null || engine.status !== 'playing') {
    return null;
  }
  const rawEvents = record.events;
  if (!Array.isArray(rawEvents)) {
    return null;
  }
  const events: ZhenShaEvent[] = [];
  for (let index = 0; index < rawEvents.length; index += 1) {
    if (!Object.hasOwn(rawEvents, index)) {
      return null;
    }
    const rawEvent: unknown = rawEvents[index];
    if (typeof rawEvent !== 'object' || rawEvent === null || Array.isArray(rawEvent)) {
      return null;
    }
    const event = rawEvent as Record<string, unknown>;
    const { type, step } = event;
    if (
      typeof type !== 'string' ||
      !Object.hasOwn(SOUND_BY_EVENT, type) ||
      typeof step !== 'number' ||
      !Number.isSafeInteger(step) ||
      step < 0
    ) {
      return null;
    }
    events.push({ type: type as ZhenShaEventType, step });
  }
  // Older or hand-edited saves may carry a larger trail; keep the newest
  // bounded slice instead of dropping a valid duel.
  return {
    engine,
    events:
      events.length > MAX_PERSISTED_DUEL_EVENTS
        ? events.slice(-MAX_PERSISTED_DUEL_EVENTS)
        : events,
  };
}

/** Mount the playable Zhen Sha duel; a validated challenge start carries its seed and config unchanged. */
export function mountZhenSha(
  root: HTMLElement,
  services: GameServices,
  mountSignal: AbortSignal, start?: GameStart,
): GameHandle {
  if (mountSignal.aborted) {
    throw abortError();
  }

  root.innerHTML = VIEW_HTML;

  const gameRoot = query<HTMLElement>(root, '[data-testid="zhen-sha-game"]');
  const stage = query<HTMLElement>(root, '[data-testid="zhen-sha-stage"]');
  const canvas = query<HTMLCanvasElement>(root, '[data-testid="zhen-sha-canvas"]');
  const tutorialHint = query<HTMLElement>(root, '[data-testid="tutorial-hint"]');
  const tutorialRing = query<HTMLElement>(root, '[data-testid="tutorial-ring"]');
  const gestureHints = query<HTMLElement>(root, '[data-testid="gesture-hints"]');
  const gestureNote = query<HTMLElement>(root, '[data-testid="gesture-note"]');
  const sidebarNote = query<HTMLElement>(root, '[data-testid="sidebar-note"]');
  const overlay = query<HTMLElement>(root, '[data-testid="overlay"]');
  const overlayKicker = query<HTMLElement>(root, '[data-testid="overlay-kicker"]');
  const overlayTitle = query<HTMLElement>(root, '[data-testid="overlay-title"]');
  const overlayRestart = query<HTMLButtonElement>(root, '[data-testid="overlay-restart"]');
  const saveSealButton = query<HTMLButtonElement>(root, '[data-testid="overlay-save-seal"]');
  const overlayActions = query<HTMLElement>(root, '.zhen-sha-overlay-actions');
  const restartButton = query<HTMLButtonElement>(root, '[data-testid="restart-button"]');
  const backLink = query<HTMLAnchorElement>(root, '.back-link');
  const momentumElement = query<HTMLElement>(root, '[data-testid="momentum"]');
  const pips = Array.from(momentumElement.querySelectorAll<HTMLElement>('.zhen-sha-pip'));
  const perfectsElement = query<HTMLElement>(root, '[data-testid="perfects"]');
  const hitsElement = query<HTMLElement>(root, '[data-testid="hits"]');
  const scoreElement = query<HTMLElement>(root, '[data-testid="score"]');
  const statusElement = query<HTMLElement>(root, '[data-testid="status"]');
  const judgementElement = query<HTMLElement>(root, '[data-testid="judgement"]');
  const announcer = query<HTMLElement>(root, '[data-testid="announcer"]');
  const settlementCanvas = query<HTMLCanvasElement>(
    root,
    '[data-testid="settlement-canvas"]',
  );
  const settlementPerfects = query<HTMLElement>(root, '[data-testid="settlement-perfects"]');
  const settlementElapsed = query<HTMLElement>(root, '[data-testid="settlement-elapsed"]');
  const settlementSlashes = query<HTMLElement>(root, '[data-testid="settlement-slashes"]');
  const settlementBoss = query<HTMLElement>(root, '[data-testid="settlement-boss"]');
  const ghostCompare = query<HTMLElement>(root, '[data-testid="ghost-compare"]');
  const ghostRow = query<HTMLElement>(root, '[data-testid="ghost-row"]');
  const ghostStatusValue = query<HTMLElement>(root, '[data-testid="ghost-status"]');

  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;
  const context = canvas.getContext('2d');
  settlementCanvas.width = SETTLEMENT_WIDTH;
  settlementCanvas.height = SETTLEMENT_HEIGHT;
  const settlementContext = settlementCanvas.getContext('2d');

  const debugOptions = currentDebugOptions();
  /**
   * Seed recorded in this round's challenge link. A validated challenge start
   * wins over the debug `?seed=` value; every other mount records the debug
   * default so a copied link still opens the same deterministic round. The
   * duel itself has no randomness yet, so this value changes no rules.
   */
  const roundSeed = start?.seed ?? debugOptions.seed;
  /**
   * Start configuration recorded in this round's challenge link. Zhen Sha has
   * no difficulty tier, so an ordinary round records the codec-required
   * default; a challenge start carries its own config through unchanged.
   */
  const roundConfig: ChallengeStartConfig = start?.config ?? {
    difficulty: 'normal',
  };
  /** Friend's card from the link that opened this round, if any. */
  const friendCard = start?.challenge?.card ?? null;
  /**
   * Local date key of the daily round this mount settles for. Captured once so
   * a restart keeps writing the same date, and null for ordinary and challenge
   * rounds, which never touch the daily check-in list.
   */
  const dailyDate = start?.daily ?? null;
  const runMode = runSaveModeForStart(start);
  const runExpected: RunSaveExpected | undefined =
    runMode === 'daily'
      ? { mode: 'daily', daily: dailyDate ?? undefined }
      : runMode === 'normal'
        ? { mode: 'normal' }
        : undefined;
  // Read once before the first tick. Challenge and ghost starts have no mode
  // and never read, write or clear another round's resume key.
  const savedRun =
    runMode === null || runExpected === undefined
      ? null
      : readRunSave(services.storage, 'zhen-sha', parseZhenShaRunState, runExpected);
  // The debug seam promises `seed + inputs` fully describes a run. Absolute
  // tick inputs must therefore not shift with first-visit storage: debug runs
  // use the returning-player state, which also keeps their restarts stable.
  const ghostRun = start?.ghost;
  /**
   * Local ghost ledger for this mount. Only a locally recorded duel appends to
   * it, at the same instant as its report card; a replay carries someone
   * else's run and must never duplicate it locally. The ledger keeps every
   * storage failure silent, so saving a ghost can never break the settlement.
   */
  const ghostLedger = createGhostLedger(services.storage);
  let tutorial = debugOptions.enabled
    ? TUTORIAL_DONE_STATE
    : readTutorialState(services.storage);
  /**
   * Opening shared by both engines. A recorded ghost fixes it for the local
   * duel too, so the tutorial's stretched first wind-up cannot desynchronise a
   * replay; without a ghost the first-visit tutorial keeps its own opening.
   */
  function roundTiming(state: TutorialState): ZhenShaTimingOverride {
    if (ghostRun !== undefined) {
      return { firstTelegraphTicks: ghostRun.firstTelegraphTicks };
    }
    return tutorialTiming(state);
  }
  let engine = new ZhenShaEngine(undefined, roundTiming(tutorial));
  /**
   * One session for the whole mount: recording without `start.ghost`, replaying
   * the carried run with it. Restart rebuilds it from the (possibly re-read)
   * tutorial state so a replay always starts at tick 0.
   */
  function makeGhostSession(): GhostSession {
    return ghostRun === undefined
      ? createGhostSession({
          firstTelegraphTicks: roundTiming(tutorial).firstTelegraphTicks,
        })
      : createGhostSession({ run: ghostRun });
  }
  let ghostSession = makeGhostSession();
  const audio = services.audio;
  tutorialHint.dataset.motion = services.reduceMotion ? 'static' : 'animated';
  // The pulse is applied from the view, not declared in the stylesheet:
  // motion.test.ts reserves every CSS animation outside the reduced-motion
  // override for the two stage pseudo-elements, and the hint already decides
  // its branch from `services.reduceMotion` here.
  if (!services.reduceMotion) {
    tutorialRing.style.setProperty('animation', TUTORIAL_PULSE_ANIMATION);
  }
  const settlementFocus = createModalFocus({
    container: overlay,
    initialFocus: overlayRestart,
    background: collectPageShell(root),
  });

  function scheduleDebugInputs(): void {
    if (!debugOptions.enabled) {
      return;
    }
    for (const input of debugOptions.inputs) {
      applyInput(input.action, input.tick);
    }
  }

  let lastStatus: ZhenShaStatus = engine.currentStatus;
  /** Whether the opening resume prompt is blocking the duel. */
  let resumePending = savedRun !== null;
  /** Validated snapshot waiting behind the resume prompt. */
  let pendingResumeState: ZhenShaRunState | null = savedRun?.state ?? null;
  /** Whether this duel has had its first effective input or tick. */
  let runStarted = savedRun !== null;
  let resumePromptElement: HTMLElement | null = null;
  let resumePromptButton: HTMLButtonElement | null = null;
  let discardPromptButton: HTMLButtonElement | null = null;
  let pointerDown = false;
  /** Which input started the current held press; null while nothing is held. */
  let pressSource: 'pointer' | 'keyboard' | 'gamepad' | null = null;
  /** The key currently driving a held press, so its keyup can release it. */
  let activeKeyboardCode: string | null = null;
  /** Controller index driving a held A press, so its release can end it. */
  let activeGamepadIndex: number | null = null;
  /** The single connection hint, present only while a controller is connected. */
  let gamepadHintElement: HTMLElement | null = null;
  let unsubscribeGamepad: (() => void) | null = null;
  let charged = false;
  let holdMs = 0;
  let flash: Flash | null = null;
  let running = true;
  let frameId: number | null = null;
  let lastFrameMs: number | null = null;
  /** Every engine event of this duel, in order, kept for the settlement trail. */
  let duelEvents: ZhenShaEvent[] = [];
  /** Created once when the duel ends; later frames never rebuild or redraw it. */
  let settlement: ZhenShaSettlement | null = null;
  /**
   * The "发起挑战" action for the current finished duel. It is kept across
   * repeated terminal syncs so the link is created exactly once per round, and
   * removed when the round leaves its result (restart, leaving, destroy).
   */
  let challengeSettlement: ChallengeSettlement | null = null;
  /** The shared achievement feedback created with the same finished duel. */
  let achievementSettlement: HTMLElement | null = null;
  /**
   * The recording settlement's ghost actions ("再打这个影子" + "复制幽灵链接")
   * for the current recorded duel. Like the challenge action it is built once
   * per settlement and removed when the round leaves its result; a replay never
   * creates one because it records no local run.
   */
  let ghostSettlement: GhostLinkAction | null = null;
  /** Latest local-versus-ghost comparison; null while recording or playing. */
  let ghostComparison: GhostComparison | null = null;
  /** Latest ghost visibility decision, null while recording or without a body. */
  let ghostDisplay: GhostRaceDisplay | null = null;
  /** Latest replayed ghost snapshot, null while recording. */
  let ghostSnapshot: ZhenShaSnapshot | null = null;
  /**
   * True after the recorder rejected an input (its contract limit) or the
   * recording failed to freeze. The duel keeps playing; only the shareable
   * ghost run is dropped, so the result page never offers a truncated link.
   */
  let ghostRecordingStopped = false;
  /**
   * Last ghost label written to the HUD live region and the canvas aria label.
   * The view refreshes the ghost every frame, so writing unconditionally would
   * replace the text node ~60 times a second and make screen readers re-announce
   * an unchanged race state.
   */
  let ghostLabel: string | null = null;
  /**
   * Recorded inputs whose absolute tick has not been reached yet. They are
   * flushed in engine application order, so a pre-scheduled URL run and live
   * gestures produce the same schedule the engine actually applied.
   */
  let pendingRecordings: { action: ZhenShaAction; tick: number }[] = [];
  /** Guards the async export so a double tap cannot start two downloads. */
  let savingSeal = false;
  /** Bumped on restart so an in-flight save cannot announce over the new duel. */
  let duelGeneration = 0;

  /**
   * Queue one logical action and remember its effective absolute tick for the
   * recording. `Engine.input()` clamps a past tick to the current one and
   * ignores input after the duel ends; mirroring that here keeps the recording
   * equal to the schedule the engine actually applies.
   */
  function applyInput(action: ZhenShaAction, atStep?: number): void {
    if (resumePending || engine.currentStatus !== 'playing') {
      return;
    }
    const effective =
      atStep === undefined || !Number.isFinite(atStep)
        ? engine.state.step
        : Math.max(engine.state.step, Math.floor(atStep));
    engine.input(action, atStep);
    if (ghostSession.mode === 'recording' && !ghostRecordingStopped) {
      pendingRecordings.push({ action, tick: effective });
      // The engine sorts equal-tick inputs by call order; a stable sort keeps
      // that order while a pre-scheduled URL schedule lands on its real ticks.
      pendingRecordings.sort((left, right) => left.tick - right.tick);
    }
    // An input can be the first effective change of a fresh duel; write it at
    // once even before the next tick applies it.
    runStarted = true;
    persistRun();
  }

  /**
   * Move every input the engine has already applied into the recorder, in
   * application order. A step at tick T leaves `step === T + 1`, so an input is
   * applied exactly when its tick is below the current step; inputs scheduled
   * past a terminal tick stay out because the engine dropped them. Inputs
   * queued at the terminal tick behind the action that ended the round are
   * still recorded; a replay applies the same prefix and drops the same tail on
   * that tick, so the frozen run is still bit-for-bit reproducible.
   */
  function flushRecordedInputs(): void {
    if (ghostSession.mode !== 'recording' || ghostRecordingStopped) {
      return;
    }
    const appliedThrough = engine.state.step;
    try {
      while (pendingRecordings.length > 0) {
        const next = pendingRecordings[0];
        if (next === undefined || next.tick >= appliedThrough) {
          break;
        }
        ghostSession.recordInput(next.action, next.tick);
        pendingRecordings.shift();
      }
    } catch (error) {
      // The recorder's contract limit (input count, tick or duration) is a
      // RangeError. A long or pathological duel must not lose its frame loop
      // or result page because the recording cannot be shared, so stop
      // recording and let the game keep running without a copy action. Any
      // other error is a programming error and must stay visible.
      if (!(error instanceof RangeError)) {
        throw error;
      }
      pendingRecordings = [];
      ghostRecordingStopped = true;
    }
  }

  /** Advance the replayed ghost by the fixed ticks the local engine consumed. */
  function advanceGhost(ticks: number): void {
    if (ticks <= 0 || ghostSession.mode !== 'replay') {
      return;
    }
    ghostSession.advanceTicks(ticks);
  }

  /** Read the ghost's latest snapshot and visibility decision for this frame. */
  function refreshGhost(state: ZhenShaSnapshot): void {
    if (ghostSession.mode === 'recording') {
      ghostSnapshot = null;
      ghostDisplay = null;
      if (!ghostRow.hidden) {
        ghostRow.hidden = true;
      }
      return;
    }
    ghostSnapshot = ghostSession.ghostSnapshot();
    ghostDisplay = ghostSession.displayFor(state);
    if (ghostRow.hidden) {
      ghostRow.hidden = false;
    }
    const label = ghostDisplay === null ? '—' : GHOST_STATE_LABELS[ghostDisplay.state];
    if (label === ghostLabel) {
      return;
    }
    ghostLabel = label;
    setText(ghostStatusValue, label);
    canvas.setAttribute(
      'aria-label',
      ghostDisplay === null ? CANVAS_LABEL : `${CANVAS_LABEL}；${label}`,
    );
  }

  // Pre-schedule the URL's absolute-tick replay before the first snapshot, so
  // `step(n)` alone reproduces the whole run. The pending recording buffer is
  // ready by now, so those inputs enter the recorder at their real ticks too.
  // A resume prompt defers the duel entirely until the player chooses.
  if (!resumePending) {
    scheduleDebugInputs();
  }

  function sync(): void {
    const state = engine.snapshot();
    refreshGhost(state);

    gameRoot.dataset.status = state.status;
    setText(perfectsElement, String(state.perfects));
    setText(hitsElement, `${state.hits} / ${MAX_HITS}`);
    setText(scoreElement, String(state.score));
    setText(statusElement, STATUS_LABELS[state.status]);
    setText(judgementElement, judgementText(state));

    momentumElement.dataset.filled = String(state.momentum);
    momentumElement.setAttribute(
      'aria-label',
      `势 ${state.momentum} / ${MOMENTUM_FOR_BREAK}`,
    );
    for (const [index, pip] of pips.entries()) {
      pip.classList.toggle('is-filled', index < state.momentum);
    }
    // Decorative CSS gold edge: one class, one clip-path per lift state.
    stage.classList.toggle('is-arc-lifted', staffArcLift(state, flash) > 0);

    const previousStatus = lastStatus;
    lastStatus = state.status;
    if (state.status === 'playing') {
      closeSettlement();
      clearChallengeSettlement();
      clearAchievementSettlement();
      clearGhostSettlement();
      ghostComparison = null;
      ghostCompare.hidden = true;
      overlay.hidden = true;
    } else {
      clearResumableRun();
      overlay.hidden = false;
      if (settlement === null) {
        // One stamp per duel: the model freezes this snapshot and the whole
        // event list, the seal canvas is drawn exactly once and the same
        // settlement time labels and timestamps this duel's one history
        // record. A daily start additionally writes the day's first check-in;
        // the store's first-write-wins rule keeps a replay from changing it.
        // The shared challenge action rides on the same summary, so its link
        // always matches the recorded result card.
        settlement = createSettlement(state, duelEvents);
        const settledAt = new Date();
        const summary = toReportSummary(
          'zhen-sha',
          { settlement, status: state.status },
          formatReportTimeLabel(settledAt),
        );
        // Snapshot the achievement progress before this settlement advances
        // it, so the shared feedback lists exactly the badges this round
        // unlocked. A failed read silently hides the feedback instead of
        // blocking the report, daily, seal, challenge or ghost writes/actions.
        const achievementBefore = readAchievementSnapshot();
        recordReportCard(summary, services.storage, settledAt.getTime());
        if (dailyDate !== null) {
          recordDaily(dailyDate, 'zhen-sha', summary, services.storage);
        }
        stampSeal(settlement);
        showSettlement(settlement);
        challengeSettlement = createChallengeSettlement({
          gameId: 'zhen-sha',
          seed: roundSeed,
          config: roundConfig,
          card: summary,
          friendCard,
        });
        overlayActions.append(challengeSettlement.element);

        // Freeze the race at the same instant. Recording builds the shareable
        // run and its copy action; replay only verifies the replayed ghost and
        // compares it, so it never offers to record this duel.
        const result: GhostRunResult = {
          status: state.status,
          elapsedMs: state.elapsedMs,
          perfects: state.perfects,
        };
        // Freezing the recording can fail at the contract limit (RangeError)
        // and verifying a replayed ghost can fail when it does not reproduce
        // (GhostReplayError). Neither may take down the local result page: the
        // seal, report and challenge action are already settled, so drop only
        // the ghost run. An unverified replay also hides the comparison, since
        // that comparison would describe a run this device could not reproduce.
        let finishedRun: GhostRun | null = null;
        let ghostVerified = true;
        if (ghostSession.mode !== 'recording' || !ghostRecordingStopped) {
          try {
            finishedRun = ghostSession.finishLocal(result);
          } catch (error) {
            if (!(error instanceof RangeError) && !(error instanceof GhostReplayError)) {
              throw error;
            }
            ghostVerified = false;
            pendingRecordings = [];
            if (ghostSession.mode === 'recording') {
              ghostRecordingStopped = true;
            }
          }
        }
        ghostComparison = ghostVerified ? ghostSession.compareLocal(result) : null;
        if (ghostComparison !== null) {
          setText(ghostCompare, ghostComparison.label);
          ghostCompare.hidden = false;
        } else {
          setText(ghostCompare, '');
          ghostCompare.hidden = true;
        }
        if (ghostSession.mode === 'recording' && finishedRun !== null) {
          // The record and the seal share one settlement instant, so the ledger
          // entry is stamped with the same time as the report card. This is
          // the only write: a replay never enters this branch, a failed freeze
          // leaves `finishedRun` null, and a repeated terminal sync reuses the
          // frozen settlement instead of settling again.
          ghostLedger.append(finishedRun, settledAt.getTime());
          // The action never throws for a codec rejection: an invalid or
          // oversized recording returns a visible failure element instead, so
          // the settlement only needs to append it.
          ghostSettlement = createGhostLinkAction(finishedRun);
          overlayActions.append(ghostSettlement.element);
        }
        // Every settlement write (report, daily, ghost ledger) has finished;
        // read the progress afterwards and append one shared feedback block.
        // A failed read silently hides the feedback without disturbing the
        // existing save, challenge or ghost actions.
        const achievementAfter =
          achievementBefore === null ? null : readAchievementSnapshot();
        if (
          achievementBefore !== null &&
          achievementAfter !== null &&
          hasRecordedAchievementProgress(achievementAfter)
        ) {
          try {
            const feedback = createAchievementSettlement(
              achievementBefore,
              achievementAfter,
              { compact: true },
            );
            achievementSettlement = feedback;
            overlayActions.append(feedback);
          } catch {
            achievementSettlement = null;
          }
        }
      }
      if (state.status === 'won') {
        setText(overlayKicker, 'VICTORY');
        setText(overlayTitle, '一棍定魂');
      } else {
        setText(overlayKicker, 'DEFEAT');
        setText(overlayTitle, '被黑煞击倒');
      }
      if (previousStatus === 'playing') {
        settlementFocus.open();
      }
    }

    if (previousStatus !== state.status) {
      if (state.status === 'won') {
        setText(announcer, '你赢了，一棍定魂');
      } else if (state.status === 'lost') {
        setText(announcer, '你被黑煞击倒');
      } else {
        setText(announcer, '新的一局开始');
      }
    }

    // The first-visit hint replaces the long gesture/sidebar copy while the
    // duel is live; a result overlay always wins, so the hint never covers it.
    const showTutorial = tutorial.pending && state.status === 'playing';
    tutorialHint.hidden = !showTutorial;
    gestureNote.hidden = showTutorial;
    sidebarNote.hidden = showTutorial;
  }

  /** Paint the battle seal once and bump the observable stamp counter. */
  function stampSeal(model: ZhenShaSettlement): void {
    if (settlementContext === null) {
      return;
    }
    drawSettlement(settlementContext, model, {
      width: SETTLEMENT_WIDTH,
      height: SETTLEMENT_HEIGHT,
    });
    settlementCanvas.dataset.stamps = String(
      Number(settlementCanvas.dataset.stamps ?? '0') + 1,
    );
  }

  /** Copy the settlement numbers into the visible readout under the seal. */
  function showSettlement(model: ZhenShaSettlement): void {
    setText(settlementPerfects, String(model.perfects));
    setText(settlementElapsed, formatSettlementElapsed(model.elapsedMs));
    setText(settlementSlashes, `${model.slashes.length} 道`);
    setText(settlementBoss, `${model.boss.name} · 第 ${model.boss.phase} 阶段`);
  }

  /**
   * Remove the finished duel's "发起挑战" action, if any, and reset the slot so
   * the next terminal state builds a fresh link instead of appending a second
   * button. Safe to call on every playing frame.
   */
  function clearChallengeSettlement(): void {
    if (challengeSettlement === null) {
      return;
    }
    challengeSettlement.element.remove();
    challengeSettlement = null;
  }

  /**
   * Read one achievement progress snapshot, or `null` when the read fails.
   *
   * A `failed` snapshot means the backing store could not be read, so the view
   * hides the feedback rather than showing a misleading next-badge line. An
   * unexpected throw is treated the same way so a broken read can never block
   * the settlement.
   */
  function readAchievementSnapshot(): AchievementProgress | null {
    try {
      const snapshot = readAchievementProgressSnapshot(services.storage);
      return snapshot.status === 'failed' ? null : snapshot.progress;
    } catch {
      return null;
    }
  }

  /**
   * Remove the shared achievement feedback for the finished duel, if any, so a
   * restart, route leave or destroy never leaves a stale feedback node behind.
   */
  function clearAchievementSettlement(): void {
    if (achievementSettlement === null) {
      return;
    }
    achievementSettlement.remove();
    achievementSettlement = null;
  }

  /**
   * Remove the recorded duel's ghost actions ("再打这个影子" +
   * "复制幽灵链接"), if any, so the next terminal state builds a fresh run
   * instead of appending a second pair. Safe to call on every playing frame and
   * on restart, leave and destroy.
   */
  function clearGhostSettlement(): void {
    if (ghostSettlement === null) {
      return;
    }
    ghostSettlement.element.remove();
    ghostSettlement = null;
  }

  /**
   * Rebuild the ghost session for a fresh duel. A replay starts from tick 0 at
   * the recording's opening again; a recording drops the finished buffer so the
   * new duel is recorded from its own first input.
   */
  function resetGhostSession(): void {
    pendingRecordings = [];
    ghostComparison = null;
    ghostDisplay = null;
    ghostSnapshot = null;
    ghostRecordingStopped = false;
    ghostLabel = null;
    ghostSession = makeGhostSession();
  }

  /**
   * Drop every ghost observation on teardown without building a new session:
   * nothing will read it again, and rebuilding a replay would re-validate the
   * carried run. Restore the race UI to its non-ghost baseline too.
   */
  function teardownGhost(): void {
    pendingRecordings = [];
    ghostComparison = null;
    ghostDisplay = null;
    ghostSnapshot = null;
    ghostRecordingStopped = true;
    ghostLabel = null;
    ghostRow.hidden = true;
    setText(ghostStatusValue, '—');
    canvas.setAttribute('aria-label', CANVAS_LABEL);
  }

  /**
   * Save this duel's battle seal as a 1080x1440 PNG. The settlement module
   * draws a detached canvas and downloads it through a blob URL and synthetic
   * `<a download>`, so the whole path works offline and needs no fetch/XHR.
   * The download helper schedules the object URL release itself.
   */
  async function saveSeal(): Promise<void> {
    if (!running || settlement === null || savingSeal) {
      return;
    }
    const generation = duelGeneration;
    savingSeal = true;
    saveSealButton.setAttribute('aria-busy', 'true');
    saveSealButton.setAttribute('aria-disabled', 'true');
    try {
      await downloadSettlementPng(settlement, { timestamp: Date.now() });
      if (running && generation === duelGeneration) {
        setText(announcer, '战绩符已保存');
      }
    } catch {
      if (running && generation === duelGeneration) {
        setText(announcer, '战绩符保存失败，请重试');
      }
    } finally {
      // A restart owns the button state for the new duel; the old export must
      // not clear its busy state or announce over it.
      if (generation === duelGeneration) {
        savingSeal = false;
        saveSealButton.removeAttribute('aria-busy');
        saveSealButton.removeAttribute('aria-disabled');
      }
    }
  }

  /**
   * Closes the settlement modal at the point the overlay stops being the
   * active surface, restoring the background and the pre-open focus. If that
   * focus owner is gone, leave focus on the game's back link instead of on a
   * hidden modal or `<body>`.
   */
  function closeSettlement(): void {
    if (!settlementFocus.isOpen()) {
      return;
    }
    settlementFocus.close();
    const active = document.activeElement;
    if (active === null || active === document.body || overlay.contains(active)) {
      backLink.focus({ preventScroll: true });
    }
  }

  function render(): void {
    sync();
    draw(
      context,
      engine.snapshot(),
      flash,
      services.reduceMotion,
      ghostSnapshot,
      ghostDisplay,
    );
  }

  function frame(time: number): void {
    frameId = null;
    if (!running) {
      return;
    }
    const delta =
      lastFrameMs === null ? 0 : Math.min(250, Math.max(0, time - lastFrameMs));
    lastFrameMs = time;

    if (pointerDown && !charged) {
      holdMs += delta;
      if (holdMs >= HOLD_TO_CHARGE_MS) {
        charged = true;
        applyInput('charge');
      }
    }

    const stepBefore = engine.state.step;
    engine.update(delta);
    const stepAfter = engine.state.step;
    // The replayed ghost consumes exactly the fixed ticks the local engine did
    // in this frame, so both stay on one progress line.
    advanceGhost(stepAfter - stepBefore);
    flushRecordedInputs();

    const events = engine.drainEvents();
    if (events.length > 0) {
      handleEvents(events);
    }
    if (flash !== null) {
      flash.remainingMs -= delta;
      if (flash.remainingMs <= 0) {
        flash = null;
      }
    }

    render();
    if (stepAfter !== stepBefore) {
      runStarted = true;
      persistRun();
    }
    scheduleFrame();
  }

  function scheduleFrame(): void {
    if (!running || frameId !== null) {
      return;
    }
    frameId = window.requestAnimationFrame(frame);
  }

  function startLoop(): void {
    // The debug seam owns time: `step(n)` advances exact fixed ticks, so the
    // wall-clock frame loop must not run behind the test's back. A pending
    // resume prompt also freezes the duel until the player chooses.
    if (!running || debugOptions.enabled || resumePending) {
      return;
    }
    lastFrameMs = null;
    scheduleFrame();
  }

  function stopLoop(): void {
    if (frameId !== null) {
      window.cancelAnimationFrame(frameId);
      frameId = null;
    }
    lastFrameMs = null;
  }

  /** Remove only `zhen-sha.run`; challenge and ghost mounts never call it. */
  function clearResumableRun(): void {
    if (runMode === null) {
      return;
    }
    clearRunSave(services.storage, 'zhen-sha');
  }

  /**
   * Save the active duel, never before the first input or tick and never
   * while the resume prompt is waiting for a choice. A finished duel is cleared
   * by {@link sync} before settlement actions are built.
   */
  function persistRun(): void {
    if (runMode === null || resumePending || !runStarted) {
      return;
    }
    if (engine.currentStatus !== 'playing') {
      return;
    }
    if (runMode === 'daily' && dailyDate === null) {
      return;
    }
    const state: ZhenShaRunState = {
      engine: engine.exportState(),
      events: duelEvents
        .slice(-MAX_PERSISTED_DUEL_EVENTS)
        .map((event) => ({ ...event })),
    };
    writeRunSave(services.storage, 'zhen-sha', {
      mode: runMode,
      ...(runMode === 'daily' && dailyDate !== null ? { daily: dailyDate } : {}),
      savedAt: Date.now(),
      state,
    });
  }

  function removeResumePrompt(): void {
    resumePromptButton?.removeEventListener('click', onResumePromptClick);
    discardPromptButton?.removeEventListener('click', onDiscardPromptClick);
    resumePromptButton = null;
    discardPromptButton = null;
    resumePromptElement?.remove();
    resumePromptElement = null;
  }

  function onResumePromptClick(): void {
    resumeRound();
  }

  function onDiscardPromptClick(): void {
    discardResume();
  }

  /**
   * Show the opening resume prompt above the untouched initial scene. No tick
   * runs and nothing is written until the player chooses one of its buttons.
   */
  function showResumePrompt(saved: ZhenShaRunState): void {
    const prompt = document.createElement('div');
    prompt.className = 'zhen-sha-overlay zhen-sha-resume';
    prompt.dataset.testid = 'run-resume-prompt';
    prompt.setAttribute('role', 'dialog');
    prompt.setAttribute('aria-modal', 'true');
    prompt.setAttribute('aria-labelledby', 'zhen-sha-resume-title');
    const elapsedSeconds = Math.floor(
      (saved.engine.stepIndex * FIXED_STEP_MS) / 1000,
    );
    prompt.innerHTML = `
      <div class="zhen-sha-overlay-card zhen-sha-resume-card">
        <p class="panel-kicker">RESUME</p>
        <h2 id="zhen-sha-resume-title">继续上一局？</h2>
        <p class="zhen-sha-overlay-body">上一局已进行 ${elapsedSeconds} 秒，势 ${
          saved.engine.momentum
        } / ${MOMENTUM_FOR_BREAK}。</p>
        <div class="zhen-sha-overlay-actions zhen-sha-resume-actions">
          <button class="button button--primary" type="button"
            data-testid="run-resume">继续上一局</button>
          <button class="button button--ghost" type="button"
            data-testid="run-discard">重新开始</button>
        </div>
      </div>`;
    resumePromptElement = prompt;
    resumePromptButton = query<HTMLButtonElement>(prompt, '[data-testid="run-resume"]');
    discardPromptButton = query<HTMLButtonElement>(prompt, '[data-testid="run-discard"]');
    resumePromptButton.addEventListener('click', onResumePromptClick);
    discardPromptButton.addEventListener('click', onDiscardPromptClick);
    stage.append(prompt);
    resumePromptButton.focus({ preventScroll: true });
  }

  function resumeRound(): void {
    const saved = pendingResumeState;
    if (!resumePending || saved === null) {
      return;
    }
    const restored = ZhenShaEngine.restore(saved.engine);
    resumePending = false;
    pendingResumeState = null;
    removeResumePrompt();
    if (restored === null) {
      clearResumableRun();
      restart();
      return;
    }
    engine = restored;
    duelEvents = saved.events.map((event) => ({ ...event }));
    runStarted = true;
    // A resumed duel cannot vouch for the inputs before the refresh, so it
    // does not record a truncated ghost link; fresh rounds keep recording.
    ghostRecordingStopped = true;
    pendingRecordings = [];
    resetPointer();
    flash = null;
    settlement = null;
    clearChallengeSettlement();
    clearAchievementSettlement();
    clearGhostSettlement();
    ghostCompare.hidden = true;
    ghostCompare.textContent = '';
    duelGeneration += 1;
    savingSeal = false;
    saveSealButton.removeAttribute('aria-busy');
    saveSealButton.removeAttribute('aria-disabled');
    settlementCanvas.dataset.stamps = '0';
    lastStatus = engine.currentStatus;
    overlay.hidden = true;
    startLoop();
    render();
  }

  function discardResume(): void {
    if (!resumePending) {
      return;
    }
    resumePending = false;
    pendingResumeState = null;
    removeResumePrompt();
    clearResumableRun();
    restart();
  }

  /** Play the cues, flash the scene and keep every event for the settlement. */
  function handleEvents(events: readonly ZhenShaEvent[]): void {
    for (const event of events) {
      duelEvents.push(event);
      // The first perfect parry is the tutorial's whole goal: hide the hint in
      // this same frame and persist the finished state for later visits.
      if (event.type === 'perfect' && tutorial.pending) {
        tutorial = markTutorialDone(services.storage);
      }
      flash = {
        type: event.type,
        remainingMs: isResultFlash(event.type) ? RESULT_FLASH_MS : FLASH_MS,
      };
      const sound = SOUND_BY_EVENT[event.type];
      if (sound !== null) {
        audio.play(sound);
      }
    }
  }

  function resetPointer(): void {
    pointerDown = false;
    pressSource = null;
    activeKeyboardCode = null;
    activeGamepadIndex = null;
    charged = false;
    holdMs = 0;
    stage.classList.remove('is-pressed');
  }

  /**
   * Shared press entry for pointer and keyboard: hold `block` and start the
   * 220ms charge timer. The caller has already checked playing/resume guards.
   */
  function beginPress(): void {
    pointerDown = true;
    charged = false;
    holdMs = 0;
    stage.classList.add('is-pressed');
    audio.unlock();
    applyInput('block');
    render();
  }

  /** Shared release entry: a charged hold strikes, a short tap only blocked. */
  function endPress(): void {
    const wasCharged = charged;
    resetPointer();
    if (wasCharged) {
      applyInput('strike');
    }
    render();
  }

  function onPointerDown(event: PointerEvent): void {
    if (
      !running ||
      resumePending ||
      engine.currentStatus !== 'playing' ||
      pointerDown
    ) {
      return;
    }
    event.preventDefault();
    pressSource = 'pointer';
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events have no active pointer to capture.
    }
    beginPress();
  }

  function onPointerUp(event: PointerEvent): void {
    if (!running || !pointerDown || pressSource !== 'pointer') {
      return;
    }
    event.preventDefault();
    endPress();
    try {
      if (
        typeof stage.hasPointerCapture === 'function' &&
        stage.hasPointerCapture(event.pointerId)
      ) {
        stage.releasePointerCapture(event.pointerId);
      }
    } catch {
      // The capture may already be gone.
    }
  }

  function onPointerCancel(): void {
    resetPointer();
    render();
  }

  function onLostPointerCapture(): void {
    // The browser can steal the capture without a pointerup/pointercancel. The
    // held flag must not outlive the gesture, or every later press is ignored.
    if (!running || !pointerDown || pressSource !== 'pointer') {
      return;
    }
    resetPointer();
    render();
  }

  /** Whether focus currently sits on a control that owns its own activation. */
  function hasInteractiveFocus(): boolean {
    const active = document.activeElement;
    return active instanceof Element && active.closest(INTERACTIVE_FOCUS_SELECTOR) !== null;
  }

  function isInteractiveKeyboardTarget(event: KeyboardEvent): boolean {
    const target = event.target;
    if (target instanceof Element && target.closest(INTERACTIVE_FOCUS_SELECTOR) !== null) {
      return true;
    }
    return hasInteractiveFocus();
  }

  /**
   * Keep exactly one `gamepad-hint` in the gesture hints while any controller
   * is connected, and restore the untouched DOM once every controller leaves.
   */
  function syncGamepadHint(connected: boolean): void {
    if (!connected) {
      gamepadHintElement?.remove();
      gamepadHintElement = null;
      return;
    }
    if (gamepadHintElement !== null || GAMEPAD_HINT === null) {
      return;
    }
    const hint = document.createElement('li');
    hint.className = 'zhen-sha-gamepad-hint';
    hint.dataset.testid = 'gamepad-hint';
    hint.textContent = GAMEPAD_HINT;
    gestureHints.append(hint);
    gamepadHintElement = hint;
  }

  /**
   * Map the shared gamepad contract onto the same press lifecycle as pointer
   * and keyboard input: A press / release drives block / charge / strike, Y
   * runs the existing restart, and `tap` is ignored so a held action never
   * double-fires. No DOM events are synthesised for either action.
   */
  function onGamepadEvent(event: GamepadEvent): void {
    if (!running) {
      return;
    }
    if (event.type === 'connection') {
      syncGamepadHint(event.connectedIndices.length > 0);
      return;
    }
    if (event.action === 'restart') {
      if (event.phase === 'press') {
        restart();
      }
      return;
    }
    if (event.action !== 'primary') {
      return;
    }
    if (event.phase === 'press') {
      // Space / Enter keep native activation on interactive controls; A must
      // not start a duel press while focus sits on one of them either.
      if (
        hasInteractiveFocus() ||
        resumePending ||
        engine.currentStatus !== 'playing' ||
        pointerDown
      ) {
        return;
      }
      pressSource = 'gamepad';
      activeGamepadIndex = event.index;
      beginPress();
    } else if (
      event.phase === 'release' &&
      pressSource === 'gamepad' &&
      activeGamepadIndex === event.index
    ) {
      endPress();
    }
  }

  function isZhenShaKeyboardCode(code: string): boolean {
    return KEYBOARD_CODES.includes(code);
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (!isZhenShaKeyboardCode(event.code)) {
      return;
    }
    // Buttons, links and other interactive controls keep their native
    // Enter / Space activation; never swallow the key or start a duel press.
    if (isInteractiveKeyboardTarget(event)) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (event.repeat) {
      if (running && !resumePending && engine.currentStatus === 'playing') {
        event.preventDefault();
      }
      return;
    }
    if (
      !running ||
      resumePending ||
      engine.currentStatus !== 'playing' ||
      pointerDown
    ) {
      return;
    }
    event.preventDefault();
    pressSource = 'keyboard';
    activeKeyboardCode = event.code;
    beginPress();
  }

  function onKeyUp(event: KeyboardEvent): void {
    if (!isZhenShaKeyboardCode(event.code)) {
      return;
    }
    if (pressSource !== 'keyboard' || activeKeyboardCode !== event.code) {
      return;
    }
    event.preventDefault();
    endPress();
  }

  function onWindowBlur(): void {
    // A window blur can swallow the matching keyup, so clear the held state
    // just like pointer capture loss or a hidden page.
    if (!running) {
      return;
    }
    resetPointer();
    render();
  }

  function restart(): void {
    if (resumePending) {
      return;
    }
    clearResumableRun();
    runStarted = false;
    audio.unlock();
    audio.play('reset');
    // Re-read storage so clearing the key while the view is mounted restores
    // the first-visit hint and the stretched opening on the next duel. Debug
    // runs stay on the returning-player state so their replay is stable.
    tutorial = debugOptions.enabled
      ? TUTORIAL_DONE_STATE
      : readTutorialState(services.storage);
    engine.restart(roundTiming(tutorial));
    resetGhostSession();
    scheduleDebugInputs();
    resetPointer();
    flash = null;
    duelEvents = [];
    settlement = null;
    clearChallengeSettlement();
    clearAchievementSettlement();
    clearGhostSettlement();
    ghostCompare.hidden = true;
    ghostCompare.textContent = '';
    duelGeneration += 1;
    savingSeal = false;
    saveSealButton.removeAttribute('aria-busy');
    saveSealButton.removeAttribute('aria-disabled');
    settlementCanvas.dataset.stamps = '0';
    lastStatus = engine.currentStatus;
    overlay.hidden = true;
    startLoop();
    render();
  }

  /**
   * Test seam: advance exactly `ticks` fixed steps, mirroring one live frame's
   * bookkeeping (held-press ageing, event drain, flash decay) without any
   * wall-clock dependency. The held gesture uses `FIXED_STEP_MS`, so a 220 ms
   * long press becomes `charge` on tick 27 of a fixed-step run too.
   */
  function stepTicks(ticks: number): void {
    if (
      !running ||
      resumePending ||
      !debugOptions.enabled ||
      !Number.isFinite(ticks)
    ) {
      return;
    }
    const count = Math.min(MAX_DEBUG_STEP_TICKS, Math.max(0, Math.floor(ticks)));
    const startStep = engine.state.step;
    for (let index = 0; index < count; index += 1) {
      if (pointerDown && !charged) {
        holdMs += FIXED_STEP_MS;
        if (holdMs >= HOLD_TO_CHARGE_MS) {
          charged = true;
          applyInput('charge');
        }
      }
      engine.step();
      if (engine.currentStatus !== 'playing') {
        break;
      }
    }
    const finalStep = engine.state.step;
    // The replayed ghost takes exactly the ticks this call actually consumed
    // (a terminal local step breaks early), keeping both engines aligned.
    advanceGhost(finalStep - startStep);
    flushRecordedInputs();

    const events = engine.drainEvents();
    if (events.length > 0) {
      handleEvents(events);
    }
    if (flash !== null) {
      // Age the flash from the tick that raised it. One `step(n)` call can
      // cross its event by hundreds of ticks; charging that whole span against
      // a flash that only appeared on the last tick would hide it entirely.
      const lastEvent = events.at(-1);
      const elapsedTicks =
        lastEvent === undefined ? finalStep - startStep : finalStep - lastEvent.step;
      flash.remainingMs -= elapsedTicks * FIXED_STEP_MS;
      if (flash.remainingMs <= 0) {
        flash = null;
      }
    }
    render();
    if (finalStep !== startStep) {
      runStarted = true;
      persistRun();
    }
  }

  function onVisibilityChange(): void {
    if (document.hidden) {
      persistRun();
      resetPointer();
      stopLoop();
    } else if (!resumePending) {
      startLoop();
    }
  }

  function onPageHide(): void {
    persistRun();
    resetPointer();
    render();
  }

  function onAbort(): void {
    destroy();
  }

  /** Keep the click handler a plain callback; the export promise owns errors. */
  function onSaveSeal(): void {
    void saveSeal();
  }

  function detachListeners(): void {
    mountSignal.removeEventListener('abort', onAbort);
    stage.removeEventListener('pointerdown', onPointerDown);
    stage.removeEventListener('pointerup', onPointerUp);
    stage.removeEventListener('pointercancel', onPointerCancel);
    stage.removeEventListener('lostpointercapture', onLostPointerCapture);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    restartButton.removeEventListener('click', restart);
    overlayRestart.removeEventListener('click', restart);
    saveSealButton.removeEventListener('click', onSaveSeal);
    unsubscribeGamepad?.();
    unsubscribeGamepad = null;
    syncGamepadHint(false);
  }

  stage.addEventListener('pointerdown', onPointerDown);
  stage.addEventListener('pointerup', onPointerUp);
  stage.addEventListener('pointercancel', onPointerCancel);
  stage.addEventListener('lostpointercapture', onLostPointerCapture);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  restartButton.addEventListener('click', restart);
  overlayRestart.addEventListener('click', restart);
  saveSealButton.addEventListener('click', onSaveSeal);
  mountSignal.addEventListener('abort', onAbort, { once: true });

  render();
  if (resumePending && savedRun !== null) {
    showResumePrompt(savedRun.state);
  }
  startLoop();
  if (services.gamepad !== undefined) {
    unsubscribeGamepad = services.gamepad.subscribe(onGamepadEvent, {
      gameId: GAMEPAD_GAME_ID,
    });
    // Controllers that were already connected before subscribing may not emit
    // a fresh connection event; sync the hint from the runtime's reported list.
    try {
      const connected = services.gamepad.connectedIndices();
      if (Array.isArray(connected)) {
        syncGamepadHint(connected.length > 0);
      }
    } catch {
      // An unreadable connected list simply shows no hint.
    }
  }

  let destroyed = false;
  const destroy: () => void = () => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    // Leaving the route flushes the latest active duel; settled, pre-start
    // and prompt-blocked duels are no-ops inside persistRun.
    persistRun();
    running = false;
    closeSettlement();
    clearChallengeSettlement();
    clearAchievementSettlement();
    clearGhostSettlement();
    teardownGhost();
    removeResumePrompt();
    resetPointer();
    stopLoop();
    detachListeners();
    removeDebugApi(destroy);
  };

  if (debugOptions.enabled) {
    const api: ZhenShaDebugApiWithSettlement = {
      gameId: 'zhen-sha',
      getState: (): ZhenShaDebugStateWithSettlement => ({
        ...engine.snapshot(),
        seed: roundSeed,
        settlement,
        ghost: {
          mode: ghostSession.mode,
          snapshot: ghostSession.ghostSnapshot(),
          display: ghostSession.displayFor(engine.snapshot()),
          comparison: ghostComparison,
        },
      }),
      input: (action, atStep) => {
        if (!running) {
          return;
        }
        applyInput(action, atStep);
      },
      step: stepTicks,
      restart,
      destroy,
    };
    debugWindow().__playground = api;
  }

  return { destroy };
}

function judgementText(state: ZhenShaSnapshot): string {
  if (state.status === 'won') {
    return '一棍定魂';
  }
  if (state.status === 'lost') {
    return '败于黑煞';
  }
  if (state.breakTicksLeft > 0) {
    return `破防 ${(state.breakTicksLeft / TICKS_PER_SECOND).toFixed(1)}s · 松手终结`;
  }
  if (state.lastJudgement === 'perfect') {
    return '完美格挡';
  }
  if (state.lastJudgement === 'normal') {
    return '普通格挡';
  }
  if (state.lastJudgement === 'miss') {
    return '落空';
  }
  if (state.attack !== null) {
    return state.attack.committed ? '杀招将至 · 已落空' : '杀招将至 · 看准再点';
  }
  return '等待出手';
}

function isResultFlash(type: ZhenShaEventType): boolean {
  return type === 'finisher' || type === 'win' || type === 'lose';
}

function draw(
  context: CanvasRenderingContext2D | null,
  state: ZhenShaSnapshot,
  flash: Flash | null,
  reduceMotion: boolean,
  ghost: ZhenShaSnapshot | null,
  ghostDisplay: GhostRaceDisplay | null,
): void {
  if (context === null) {
    return;
  }
  const ctx = context;
  const flashAlpha =
    flash === null || reduceMotion
      ? 0
      : clamp01(flash.remainingMs / (isResultFlash(flash.type) ? RESULT_FLASH_MS : FLASH_MS));

  ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  // Black xuan paper: a deep ink base with a few fixed wash blooms.
  ctx.fillStyle = '#08070a';
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  for (const [x, y, radius, alpha] of INK_BLOOMS) {
    ctx.fillStyle = `rgba(226, 232, 240, ${alpha})`;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.fill();
  }
  for (const [x1, y1, x2, y2] of INK_STROKES) {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  drawBoss(ctx, state);
  drawStaff(ctx, state, flash);
  drawGhost(ctx, ghost, ghostDisplay, reduceMotion);
  drawMomentum(ctx, state);
  drawFlash(ctx, flash, flashAlpha);
}

/**
 * Overlay the replayed ghost as a translucent second gold staff and ink
 * silhouette. The visibility/opacity come from `ghost.ts`'s contract, so a
 * ghost you have overtaken disappears while one that is still ahead stays
 * visible. A reduced-motion mount drops the extra static stance circle but
 * keeps the body and staff, so the state never depends on animation alone.
 */
function drawGhost(
  ctx: CanvasRenderingContext2D,
  ghost: ZhenShaSnapshot | null,
  display: GhostRaceDisplay | null,
  reduceMotion: boolean,
): void {
  if (ghost === null || display === null || !display.visible || display.opacity === 0) {
    return;
  }
  const lift = staffArcLift(ghost, null);
  ctx.save();
  ctx.globalAlpha = (reduceMotion ? 0.34 : 0.46) * display.opacity;

  // A second, slightly higher staff arc: the same shape the player wields.
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255, 233, 168, 0.72)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(54, 462);
  ctx.quadraticCurveTo(178, 394 - lift, 306, 432 - lift * 0.4);
  ctx.stroke();

  // Faint rival silhouette painted over the arc so the ghost reads as a fighter.
  ctx.fillStyle = 'rgba(233, 223, 204, 0.24)';
  ctx.beginPath();
  ctx.arc(86, 418, 20, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(86, 436);
  ctx.quadraticCurveTo(58, 472, 62, 512);
  ctx.lineTo(116, 512);
  ctx.quadraticCurveTo(118, 472, 86, 436);
  ctx.closePath();
  ctx.fill();

  if (!reduceMotion) {
    // Static outline of the rival's stance; present only in the animated
    // branch, so reduced motion never depends on a moving element.
    ctx.strokeStyle = 'rgba(246, 196, 83, 0.3)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(86, 418, 30, 0, TAU);
    ctx.stroke();
  }

  ctx.restore();
}

const INK_BLOOMS: readonly (readonly [number, number, number, number])[] = [
  [40, 96, 76, 0.035],
  [310, 120, 92, 0.028],
  [70, 410, 104, 0.03],
  [286, 470, 70, 0.026],
  [180, 60, 54, 0.022],
];

const INK_STROKES: readonly (readonly [number, number, number, number])[] = [
  [20, 24, 340, 24],
  [20, 536, 340, 536],
  [24, 20, 24, 540],
  [336, 20, 336, 540],
];

function drawBoss(ctx: CanvasRenderingContext2D, state: ZhenShaSnapshot): void {
  const attack = state.attack;
  const windup =
    attack === null ? 0 : clamp01(attack.ticksUntilImpact / TELEGRAPH_TICKS);
  const broken = state.boss.guard === 'broken';

  if (attack !== null) {
    // The killing move's telegraph: a shrinking ring that turns gold on a break.
    ctx.strokeStyle = attack.committed
      ? 'rgba(224, 66, 79, 0.55)'
      : 'rgba(246, 196, 83, 0.42)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(180, 220, 62 + 108 * windup, 0, TAU);
    ctx.stroke();
  }

  // Ink-wash silhouette: hood, shoulders and a ragged robe.
  ctx.fillStyle = '#121016';
  ctx.beginPath();
  ctx.moveTo(180, 132);
  ctx.quadraticCurveTo(104, 176, 84, 334);
  ctx.lineTo(276, 334);
  ctx.quadraticCurveTo(256, 176, 180, 132);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#0c0a10';
  ctx.beginPath();
  ctx.arc(180, 176, 46, 0, TAU);
  ctx.fill();

  ctx.strokeStyle = 'rgba(226, 232, 240, 0.12)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(84, 334);
  ctx.quadraticCurveTo(140, 300, 180, 308);
  ctx.quadraticCurveTo(220, 300, 276, 334);
  ctx.stroke();

  // Eyes: embers while the killing move is coming.
  const eyeAlpha = attack === null ? 0.34 : 0.92;
  ctx.fillStyle = `rgba(224, 66, 79, ${eyeAlpha})`;
  ctx.beginPath();
  ctx.arc(164, 174, 5, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(196, 174, 5, 0, TAU);
  ctx.fill();

  if (broken) {
    // Three perfect parries crack the mask and open the guard.
    ctx.strokeStyle = 'rgba(246, 196, 83, 0.82)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(150, 150);
    ctx.lineTo(172, 182);
    ctx.lineTo(158, 208);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(212, 158);
    ctx.lineTo(196, 190);
    ctx.lineTo(214, 210);
    ctx.stroke();
  }
}

/**
 * Vertical lift of the staff arc in logical canvas pixels. `drawStaff()` and
 * the decorative CSS gold edge both read this, so the two stay aligned while
 * charging, breaking or swinging (issue #249 t2 review). The CSS keeps one
 * clip-path polygon per lift state.
 */
export function staffArcLift(state: ZhenShaSnapshot, flash: Flash | null): number {
  const swinging =
    flash?.type === 'perfect' ||
    flash?.type === 'strike' ||
    flash?.type === 'finisher' ||
    flash?.type === 'win';
  return state.charging || state.breakTicksLeft > 0 || swinging ? 34 : 0;
}

function drawStaff(
  ctx: CanvasRenderingContext2D,
  state: ZhenShaSnapshot,
  flash: Flash | null,
): void {
  const lift = staffArcLift(state, flash);

  const arc = (): void => {
    ctx.beginPath();
    ctx.moveTo(42, 486);
    ctx.quadraticCurveTo(178, 420 - lift, 318, 456 - lift * 0.4);
    ctx.stroke();
  };

  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(246, 196, 83, 0.16)';
  ctx.lineWidth = 20;
  arc();
  ctx.strokeStyle = '#f6c453';
  ctx.lineWidth = 7;
  arc();
  ctx.strokeStyle = '#ffe9a8';
  ctx.lineWidth = 2.5;
  arc();
}

function drawMomentum(ctx: CanvasRenderingContext2D, state: ZhenShaSnapshot): void {
  for (let index = 0; index < MOMENTUM_FOR_BREAK; index += 1) {
    const filled = index < state.momentum;
    ctx.fillStyle = filled ? '#f6c453' : 'rgba(246, 196, 83, 0.18)';
    ctx.beginPath();
    ctx.arc(48 + index * 24, 526, 6.5, 0, TAU);
    ctx.fill();
  }
}

function drawFlash(
  ctx: CanvasRenderingContext2D,
  flash: Flash | null,
  alpha: number,
): void {
  if (flash === null || alpha <= 0) {
    return;
  }
  if (flash.type === 'hit' || flash.type === 'lose') {
    ctx.fillStyle = `rgba(224, 66, 79, ${0.22 * alpha})`;
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  }
  if (flash.type === 'miss') {
    ctx.strokeStyle = `rgba(148, 163, 184, ${0.5 * alpha})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(180, 220, 120 - 24 * alpha, 0, TAU);
    ctx.stroke();
  }
  if (
    flash.type === 'perfect' ||
    flash.type === 'normal' ||
    flash.type === 'break' ||
    flash.type === 'finisher' ||
    flash.type === 'win'
  ) {
    const gold = flash.type === 'normal' ? '246, 196, 83' : '255, 233, 168';
    ctx.strokeStyle = `rgba(${gold}, ${0.75 * alpha})`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(180, 260, 70 + 110 * (1 - alpha), 0, TAU);
    ctx.stroke();
  }
}
