/**
 * Shared keyboard and screen-reader contract for the six complete games.
 *
 * The table is intentionally data-only and deterministic: it reads no clock,
 * storage, browser surface, random source or network, and it imports no game
 * view or engine. Game views consume this contract to decide which key codes
 * they own, which presses must be held / released and which focus states must
 * keep their native activation. The screen-reader contract names the existing
 * `[data-testid="announcer"]` live region and keeps the established messages.
 */

/** The six complete games covered by this contract, in registry order. */
export const KEYBOARD_GAME_IDS = Object.freeze([
  'snake',
  'tetris',
  '2048',
  'breakout',
  'minesweeper',
  'zhen-sha',
] as const);

/** A game id that owns keyboard controls. `blank` is intentionally excluded. */
export type KeyboardGameId = (typeof KEYBOARD_GAME_IDS)[number];

/** How a key press reaches the game. */
export type KeyboardPhase = 'press' | 'release' | 'tap';

/** One stable key binding in the shared contract. */
export interface KeyboardControl {
  /** Stable `KeyboardEvent.code` value, e.g. `ArrowLeft`, `Space` or `KeyF`. */
  readonly code: string;
  /** Human-readable Chinese action copy. */
  readonly action: string;
  /**
   * `press` starts a held action, `release` ends it, and `tap` is a one-shot
   * action fired on keydown. A held action uses a matching press/release pair
   * with the same `code`.
   */
  readonly phase: KeyboardPhase;
}

/** Compact row: `[code, action, phase]`, with `tap` when phase is omitted. */
type KeyboardControlRow = readonly [string, string, KeyboardPhase?];

function defineControls(
  ...rows: KeyboardControlRow[]
): readonly KeyboardControl[] {
  return Object.freeze(
    rows.map(([code, action, phase = 'tap']) =>
      Object.freeze({ code, action, phase }),
    ),
  );
}

const EMPTY_CONTROLS: readonly KeyboardControl[] = Object.freeze([]);

/** Complete keyboard table for the six complete games. */
export const KEYBOARD_CONTROLS: Readonly<
  Record<KeyboardGameId, readonly KeyboardControl[]>
> = Object.freeze({
  snake: defineControls(
    ['ArrowUp', '向上转向'],
    ['ArrowDown', '向下转向'],
    ['ArrowLeft', '向左转向'],
    ['ArrowRight', '向右转向'],
    ['KeyW', '向上转向'],
    ['KeyS', '向下转向'],
    ['KeyA', '向左转向'],
    ['KeyD', '向右转向'],
    ['Space', '开始 / 暂停 / 继续'],
    ['Enter', '开始 / 暂停 / 继续'],
    ['KeyP', '暂停 / 继续'],
    ['Escape', '暂停 / 继续'],
    ['KeyR', '重新开始'],
  ),
  tetris: defineControls(
    ['ArrowLeft', '向左移动方块'],
    ['ArrowRight', '向右移动方块'],
    ['ArrowUp', '旋转方块'],
    ['ArrowDown', '开始加速下落', 'press'],
    ['ArrowDown', '停止加速下落', 'release'],
    ['KeyA', '向左移动方块'],
    ['KeyD', '向右移动方块'],
    ['KeyW', '旋转方块'],
    ['KeyS', '开始加速下落', 'press'],
    ['KeyS', '停止加速下落', 'release'],
    ['Space', '开始 / 继续 / 硬降'],
    ['Enter', '开始 / 继续'],
    ['KeyP', '暂停 / 继续'],
    ['Escape', '暂停 / 继续'],
    ['KeyR', '重新开始'],
  ),
  '2048': defineControls(
    ['ArrowUp', '向上滑动'],
    ['ArrowDown', '向下滑动'],
    ['ArrowLeft', '向左滑动'],
    ['ArrowRight', '向右滑动'],
    ['KeyW', '向上滑动'],
    ['KeyS', '向下滑动'],
    ['KeyA', '向左滑动'],
    ['KeyD', '向右滑动'],
    ['Space', '开始 / 继续'],
    ['Enter', '开始 / 继续'],
    ['KeyP', '暂停 / 继续'],
    ['Escape', '暂停 / 继续'],
    ['KeyR', '开始 / 重新开始'],
  ),
  breakout: defineControls(
    ['ArrowLeft', '按住向左移动挡板', 'press'],
    ['ArrowLeft', '停止向左移动挡板', 'release'],
    ['ArrowRight', '按住向右移动挡板', 'press'],
    ['ArrowRight', '停止向右移动挡板', 'release'],
    ['KeyA', '按住向左移动挡板', 'press'],
    ['KeyA', '停止向左移动挡板', 'release'],
    ['KeyD', '按住向右移动挡板', 'press'],
    ['KeyD', '停止向右移动挡板', 'release'],
    ['ArrowUp', '保留向上键位（打砖块不移动挡板）'],
    ['ArrowDown', '保留向下键位（打砖块不移动挡板）'],
    ['KeyW', '保留向上键位（打砖块不移动挡板）'],
    ['KeyS', '保留向下键位（打砖块不移动挡板）'],
    ['Space', '开始 / 发球 / 继续'],
    ['Enter', '开始 / 发球 / 继续'],
    ['KeyP', '暂停 / 继续'],
    ['Escape', '暂停 / 继续'],
    ['KeyR', '重新开始'],
  ),
  minesweeper: defineControls(
    ['ArrowUp', '棋盘焦点上移'],
    ['ArrowDown', '棋盘焦点下移'],
    ['ArrowLeft', '棋盘焦点左移'],
    ['ArrowRight', '棋盘焦点右移'],
    ['Enter', '翻开当前格'],
    ['Space', '翻开当前格'],
    ['KeyF', '切换插旗'],
  ),
  'zhen-sha': defineControls(
    ['Space', '按下：格挡并开始蓄势', 'press'],
    ['Space', '松开：蓄势后棍击，短按只格挡', 'release'],
    ['Enter', '按下：格挡并开始蓄势', 'press'],
    ['Enter', '松开：蓄势后棍击，短按只格挡', 'release'],
  ),
});

/** Whether `value` is one of the six games that own keyboard controls. */
export function isKeyboardGameId(value: string): value is KeyboardGameId {
  return (KEYBOARD_GAME_IDS as readonly string[]).includes(value);
}

/**
 * Return the keyboard table for a game id.
 *
 * Unknown ids, including `blank`, return an empty frozen list without throwing.
 */
export function keyboardControlsFor(gameId: string): readonly KeyboardControl[] {
  return isKeyboardGameId(gameId) ? KEYBOARD_CONTROLS[gameId] : EMPTY_CONTROLS;
}

/**
 * Return every binding for one `KeyboardEvent.code`.
 *
 * Codes with a press/release pair return two entries: Zhen Sha's `Space` /
 * `Enter`, Tetris's `ArrowDown` / `KeyS`, and Breakout's `ArrowLeft` /
 * `ArrowRight` / `KeyA` / `KeyD`. All other codes return one entry or an empty
 * frozen list.
 */
export function keyboardControlsForCode(
  gameId: string,
  code: string,
): readonly KeyboardControl[] {
  const matches = keyboardControlsFor(gameId).filter(
    (control) => control.code === code,
  );
  return matches.length === 0 ? EMPTY_CONTROLS : Object.freeze(matches);
}

/**
 * Look up one binding by game id and `KeyboardEvent.code`.
 *
 * When `phase` is given only that phase matches. Without a phase, a one-shot
 * `tap` wins, then `press`, then `release`, so a press/release pair resolves to
 * its press entry. Any unknown game, code or phase returns `null`.
 */
export function keyboardControlFor(
  gameId: string,
  code: string,
  phase?: KeyboardPhase,
): KeyboardControl | null {
  const matches = keyboardControlsFor(gameId).filter(
    (control) =>
      control.code === code &&
      (phase === undefined || control.phase === phase),
  );
  return (
    matches.find((control) => control.phase === 'tap') ??
    matches.find((control) => control.phase === 'press') ??
    matches[0] ??
    null
  );
}

/** Return the Chinese action copy for a game/code, or `null` when unmapped. */
export function keyboardActionForCode(
  gameId: string,
  code: string,
  phase?: KeyboardPhase,
): string | null {
  return keyboardControlFor(gameId, code, phase)?.action ?? null;
}

/**
 * Control-panel keycap copy for each `KeyboardEvent.code` in the shared table.
 *
 * The labels preserve the existing visible panel wording: arrow glyphs for
 * direction keys, uppercase letters for WASD and letter shortcuts, `空格` for
 * Space and `Esc` for Escape. This is display-only data; it never changes which
 * keys a game handles or what a press does.
 */
export const KEYCAP_LABELS = Object.freeze({
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  KeyW: 'W',
  KeyA: 'A',
  KeyS: 'S',
  KeyD: 'D',
  Space: '空格',
  Enter: 'Enter',
  KeyP: 'P',
  Escape: 'Esc',
  KeyR: 'R',
  KeyF: 'F',
} as const);

/** `KeyboardEvent.code` values that have explicit control-panel keycap copy. */
export type KeyboardKeycapCode = keyof typeof KEYCAP_LABELS;

/** Display fallback for a code that has no explicit keycap copy. */
export const UNKNOWN_KEYCAP_LABEL = '?';

/** One distinct keycap shown for a game's controls. */
export interface KeyboardKeycap {
  /** Stable `KeyboardEvent.code` value. */
  readonly code: string;
  /** Control-panel keycap copy, e.g. `↑`, `W`, `空格` or `Esc`. */
  readonly keycap: string;
}

const EMPTY_KEYCAPS: readonly KeyboardKeycap[] = Object.freeze([]);

/**
 * Return the control-panel keycap copy for one `KeyboardEvent.code`.
 *
 * Unknown, empty and prototype-inherited names fall back to
 * `UNKNOWN_KEYCAP_LABEL` and never throw. Only own keys of KEYCAP_LABELS match.
 */
export function keycapLabelForCode(code: string): string {
  return Object.hasOwn(KEYCAP_LABELS, code)
    ? KEYCAP_LABELS[code as KeyboardKeycapCode]
    : UNKNOWN_KEYCAP_LABEL;
}

/**
 * Return the distinct keycaps for a game in `keyboardControlsFor` order.
 *
 * A press/release pair yields one keycap entry because the panel shows the
 * code once. Unknown or blank game ids return a frozen empty list without
 * throwing; every entry is a frozen `{ code, keycap }` pair.
 */
export function keyboardKeycapsFor(gameId: string): readonly KeyboardKeycap[] {
  const controls = keyboardControlsFor(gameId);
  if (controls.length === 0) {
    return EMPTY_KEYCAPS;
  }
  return Object.freeze(
    [...new Set(controls.map((control) => control.code))].map((code) =>
      Object.freeze({ code, keycap: keycapLabelForCode(code) }),
    ),
  );
}

/**
 * Return one game/code keycap, or `null` when that game does not bind the code.
 *
 * Unknown games and unknown codes return `null` without throwing, matching
 * `keyboardActionForCode`. The keycap itself still resolves through
 * `keycapLabelForCode`, so known codes always get their stable panel copy.
 */
export function keyboardKeycapFor(gameId: string, code: string): string | null {
  return keyboardControlFor(gameId, code)
    ? keycapLabelForCode(code)
    : null;
}

/** ARIA roles that activate natively with Enter or Space. */
export const INTERACTIVE_ROLES = Object.freeze([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'spinbutton',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'treeitem',
] as const);

/**
 * Selector for focused controls that keep Enter / Space for native activation.
 *
 * A game must not intercept Enter or Space while focus sits on one of these
 * elements; direction keys and other game shortcuts remain available. The role
 * selectors are generated from INTERACTIVE_ROLES with whitespace-tokenized,
 * ASCII case-insensitive matching (`~=`, `i`), and the contenteditable
 * selectors include the empty value plus case-insensitive `true` /
 * `plaintext-only`.
 *
 * For a single element descriptor, `isInteractiveFocusTarget` applies the same
 * criteria as this selector. `closest()` also walks ancestors, so a focused
 * descendant of an interactive element (for example a `span` inside a `button`,
 * or a `contenteditable="false"` child inside a `contenteditable="true"` host)
 * is interactive through that ancestor even when its own descriptor is not.
 * DOM consumers should check `event.target.closest(INTERACTIVE_FOCUS_SELECTOR)`
 * or pass the closest matched element's descriptor to
 * `isInteractiveFocusTarget`.
 */
export const INTERACTIVE_FOCUS_SELECTOR = [
  'a[href]',
  'button',
  'input',
  'select',
  'textarea',
  ...INTERACTIVE_ROLES.map((role) => `[role~="${role}" i]`),
  '[contenteditable=""]',
  '[contenteditable="true" i]',
  '[contenteditable="plaintext-only" i]',
].join(', ');

/** Key codes that must preserve native activation on interactive controls. */
export const NATIVE_ACTIVATION_CODES = Object.freeze([
  'Enter',
  'Space',
] as const);

/** Pure description of the currently focused element, independent of the DOM. */
export interface FocusTargetDescriptor {
  /** Tag name, e.g. `BUTTON` or `a` (case-insensitive). */
  readonly tagName: string;
  /** Present when an anchor has an `href` attribute. */
  readonly href?: string | null;
  /** ARIA role attribute value, if any. */
  readonly role?: string | null;
  /** Whether the element is content-editable. */
  readonly isContentEditable?: boolean;
}

function hasInteractiveRole(role: string | null | undefined): boolean {
  if (typeof role !== 'string') {
    return false;
  }
  // CSS `[role~="..."]` splits on ASCII whitespace only, so use the same
  // separator here instead of the broader JavaScript `\s` class.
  const tokens = role.toLowerCase().trim().split(/[\t\n\f\r ]+/);
  return tokens.some((token) =>
    (INTERACTIVE_ROLES as readonly string[]).includes(token),
  );
}

/**
 * Whether the described focus target is an interactive control.
 *
 * Only the given element descriptor is inspected, not its ancestors; see
 * INTERACTIVE_FOCUS_SELECTOR for the DOM `closest()` convention.
 */
export function isInteractiveFocusTarget(
  target: FocusTargetDescriptor | null | undefined,
): boolean {
  if (target === null || target === undefined) {
    return false;
  }
  const tag =
    typeof target.tagName === 'string'
      ? target.tagName.trim().toUpperCase()
      : '';
  if (
    (tag === 'A' && target.href != null) ||
    tag === 'BUTTON' ||
    tag === 'INPUT' ||
    tag === 'SELECT' ||
    tag === 'TEXTAREA'
  ) {
    return true;
  }
  return target.isContentEditable === true || hasInteractiveRole(target.role);
}

/**
 * Whether a key event must keep native activation instead of firing a game
 * shortcut. Only Enter and Space are reserved, and only on interactive
 * controls; all other keys keep their game meaning.
 */
export function shouldPreserveNativeActivation(
  target: FocusTargetDescriptor | null | undefined,
  code: string,
): boolean {
  return (
    (NATIVE_ACTIVATION_CODES as readonly string[]).includes(code) &&
    isInteractiveFocusTarget(target)
  );
}

/** Selector of the existing polite live region used by all six games. */
export const ANNOUNCER_SELECTOR = '[data-testid="announcer"]';

/** Existing `aria-live` value on the announcer element. */
export const ANNOUNCER_ARIA_LIVE = 'polite';

/** Logical screen-reader announcement events. */
export const ANNOUNCER_EVENTS = Object.freeze([
  'start',
  'pause',
  'resume',
  'restart',
  'end',
  'flag',
  'unflag',
  'mine',
  'win',
  'defeat',
] as const);

/** One logical announcement event. */
export type AnnouncerEvent = (typeof ANNOUNCER_EVENTS)[number];

/** Shared fallback copy for each announcement event. */
export const ANNOUNCER_MESSAGES: Readonly<Record<AnnouncerEvent, string>> =
  Object.freeze({
    start: '游戏开始',
    pause: '游戏已暂停',
    resume: '游戏继续',
    restart: '游戏重新开始',
    end: '游戏结束',
    flag: '已插旗',
    unflag: '已取消插旗',
    mine: '踩到地雷，本局结束',
    win: '游戏胜利',
    defeat: '你被黑煞击倒',
  });

type AnnouncerGameMessages = Partial<Record<AnnouncerEvent, string>>;

/**
 * Existing game-specific announcer copy that differs from the shared fallback.
 *
 * Entries whose existing view copy equals ANNOUNCER_MESSAGES are omitted so the
 * fallback stays the single source; games with no distinct copy keep an empty
 * frozen map and still resolve every event through announcerMessageFor().
 */
export const ANNOUNCER_GAME_MESSAGES: Readonly<
  Record<KeyboardGameId, Readonly<AnnouncerGameMessages>>
> = Object.freeze({
  snake: Object.freeze({
    win: '你赢了，棋盘已被填满',
  }),
  tetris: Object.freeze({}),
  '2048': Object.freeze({
    resume: '继续上一局',
    end: '游戏结束，无路可走',
  }),
  breakout: Object.freeze({
    resume: '继续上一局',
    end: '游戏结束，生命用完了',
  }),
  minesweeper: Object.freeze({
    resume: '已继续上一局',
    win: '扫雷成功，全部安全格已翻开',
  }),
  'zhen-sha': Object.freeze({
    start: '新的一局开始',
    win: '你赢了，一棍定魂',
  }),
});

/** Resolve the announcer copy for one game/event, falling back to shared copy. */
export function announcerMessageFor(
  gameId: string,
  event: AnnouncerEvent,
): string {
  const gameMessages = isKeyboardGameId(gameId)
    ? ANNOUNCER_GAME_MESSAGES[gameId]
    : undefined;
  return gameMessages?.[event] ?? ANNOUNCER_MESSAGES[event];
}
