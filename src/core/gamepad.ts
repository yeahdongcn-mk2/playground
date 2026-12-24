import {
  GAMEPAD_ACTIONS,
  GAMEPAD_ACTION_BINDINGS,
  gamepadControlsFor,
  type GamepadAction,
} from '../share/gamepad-controls';

/** Structural button shape shared by DOM gamepads and test fakes. */
export interface GamepadButtonLike {
  readonly pressed: boolean;
  readonly value?: number;
}

/** Structural gamepad snapshot: the subset the shared runtime reads. */
export interface GamepadLike {
  readonly index?: number;
  readonly connected?: boolean;
  readonly buttons?: readonly (GamepadButtonLike | null | undefined)[];
  readonly axes?: readonly number[];
}

/** Result of one `getGamepads()` read, including the null / undefined cases. */
export type GamepadList =
  | readonly (GamepadLike | null | undefined)[]
  | null
  | undefined;

/** Minimal event source for optional connection events. */
export interface GamepadEventSource {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

/** Injectable dependencies; omitted values resolve to browser defaults. */
export interface GamepadDependencies {
  /** Override the browser `navigator.getGamepads` reader; `null` disables it. */
  readonly getGamepads?: (() => GamepadList) | null;
  /** Override `requestAnimationFrame`; `null` disables the polling loop. */
  readonly requestAnimationFrame?: ((callback: (time: number) => void) => number) | null;
  /** Override `cancelAnimationFrame` for an injected scheduler. */
  readonly cancelAnimationFrame?: ((handle: number) => void) | null;
  /** Override the connection event source; `null` disables connection events. */
  readonly eventSource?: GamepadEventSource | null;
}

/** Edge phase of one gamepad action event. */
export type GamepadEdgePhase = 'press' | 'release' | 'tap';

/** One pressed, released or tapped action from a connected controller. */
export interface GamepadActionEvent {
  readonly type: 'action';
  /** Controller index from `Gamepad.index`. */
  readonly index: number;
  /** Logical action mapped from the standard button / left-stick layout. */
  readonly action: GamepadAction;
  /** `tap` accompanies the initial `press` edge and is never repeated while held. */
  readonly phase: GamepadEdgePhase;
  /** Current held state after the edge; true for `press` / `tap`, false for `release`. */
  readonly pressed: boolean;
}

/** One controller connect or disconnect notification. */
export interface GamepadConnectionEvent {
  readonly type: 'connection';
  readonly index: number;
  readonly connected: boolean;
  /** All currently connected controller indices after the change. */
  readonly connectedIndices: readonly number[];
}

/** Event delivered to subscribers. */
export type GamepadEvent = GamepadActionEvent | GamepadConnectionEvent;

/** Subscription callback. */
export type GamepadListener = (event: GamepadEvent) => void;

/** Optional per-subscription filtering. */
export interface GamepadSubscriptionOptions {
  /**
   * When present, action events are limited to the actions available to this
   * game id. Connection events are always delivered.
   */
  readonly gameId?: string;
}

/** Public contract of the shared gamepad service. */
export interface GamepadRuntime {
  /**
   * Subscribe to controller and action events. The first subscriber starts a
   * single rAF loop while at least one controller is connected; subscribing
   * before any controller is connected still listens for connection events.
   */
  subscribe(
    listener: GamepadListener,
    options?: GamepadSubscriptionOptions,
  ): () => void;
  /** Whether one action is currently held on the controller with `index`. */
  isPressed(index: number, action: GamepadAction): boolean;
  /** Currently held actions on one controller, in standard action order. */
  pressedActions(index: number): readonly GamepadAction[];
  /** Connected controller indices in ascending order. */
  connectedIndices(): readonly number[];
  /** Stop polling, detach listeners and release every subscriber. */
  destroy(): void;
}

interface PadState {
  readonly held: Set<GamepadAction>;
}

interface Subscription {
  readonly listener: GamepadListener;
  readonly allowedActions: ReadonlySet<GamepadAction> | null;
}

function eventGamepadIndex(event: Event): number | null {
  try {
    const gamepad = (event as { readonly gamepad?: { readonly index?: unknown } })
      .gamepad;
    const index = gamepad?.index;
    return typeof index === 'number' &&
      Number.isInteger(index) &&
      index >= 0
      ? index
      : null;
  } catch {
    return null;
  }
}

function defaultGetGamepads(): GamepadList {
  try {
    if (typeof navigator === 'undefined') {
      return null;
    }
    const getter: unknown = navigator.getGamepads;
    if (typeof getter !== 'function') {
      return null;
    }
    return (getter as () => GamepadList).call(navigator);
  } catch {
    return null;
  }
}

function defaultEventSource(): GamepadEventSource | null {
  try {
    return typeof window === 'undefined' ? null : window;
  } catch {
    return null;
  }
}

function readAxis(axes: readonly number[], axis: number): number {
  const value = axes[axis];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function pressedActionsForPad(pad: GamepadLike): Set<GamepadAction> {
  const active = new Set<GamepadAction>();
  try {
    const buttons = pad.buttons ?? [];
    const axes = pad.axes ?? [];
    for (const binding of GAMEPAD_ACTION_BINDINGS) {
      if (binding.button !== undefined) {
        const button = buttons[binding.button];
        if (button?.pressed === true) {
          active.add(binding.action);
        }
        continue;
      }
      if (binding.axis === undefined || binding.direction === undefined) {
        continue;
      }
      const value = readAxis(axes, binding.axis);
      const deadzone = binding.deadzone ?? 0;
      if (
        binding.direction < 0
          ? value < -deadzone
          : value > deadzone
      ) {
        active.add(binding.action);
      }
    }
  } catch {
    return active;
  }
  return active;
}

/**
 * Shared gamepad runtime.
 *
 * Reads `navigator.getGamepads()` through injectable dependencies and keeps
 * one rAF loop shared by every subscriber. Missing API surfaces, null entries,
 * empty lists and throwing reads all degrade quietly to "no controller".
 * Actions carry press / release / tap edges per controller index; holding an
 * action never repeats `tap`, and removing a controller releases everything it
 * still held so no key can stick. Cancelling the last subscription, or calling
 * `destroy()`, stops the loop and removes every listener.
 */
export class GamepadService implements GamepadRuntime {
  private readonly dependencies: GamepadDependencies;
  private readonly subscriptions = new Set<Subscription>();
  private readonly pads = new Map<number, PadState>();
  private readonly suppressedIndices = new Set<number>();
  private rafHandle: number | null = null;
  private attachedSource: GamepadEventSource | null = null;
  private destroyed = false;
  /** Incremented whenever the active subscription set is torn down. */
  private generation = 0;

  constructor(dependencies: GamepadDependencies = {}) {
    this.dependencies = dependencies;
  }

  subscribe(
    listener: GamepadListener,
    options: GamepadSubscriptionOptions = {},
  ): () => void {
    if (this.destroyed) {
      return () => undefined;
    }
    const allowedActions =
      options.gameId === undefined
        ? null
        : new Set(
            gamepadControlsFor(options.gameId).map((control) => control.action),
          );
    const subscription: Subscription = { listener, allowedActions };
    this.subscriptions.add(subscription);
    if (this.subscriptions.size === 1) {
      this.attachEvents();
    }
    this.poll();
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      if (!this.subscriptions.delete(subscription)) {
        return;
      }
      if (this.subscriptions.size === 0) {
        this.stop();
      }
    };
  }

  isPressed(index: number, action: GamepadAction): boolean {
    return this.pads.get(index)?.held.has(action) ?? false;
  }

  pressedActions(index: number): readonly GamepadAction[] {
    const state = this.pads.get(index);
    if (state === undefined) {
      return Object.freeze([]);
    }
    const actions = GAMEPAD_ACTIONS.filter((action) => state.held.has(action));
    return Object.freeze(actions);
  }

  connectedIndices(): readonly number[] {
    return Object.freeze(
      [...this.pads.keys()].sort((left, right) => left - right),
    );
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.generation += 1;
    this.cancelLoop();
    this.detachEvents();
    this.subscriptions.clear();
    this.pads.clear();
    this.suppressedIndices.clear();
  }

  private readonly handleConnected = (event: Event): void => {
    if (this.destroyed || this.subscriptions.size === 0) {
      return;
    }
    const index = eventGamepadIndex(event);
    if (index !== null) {
      this.suppressedIndices.delete(index);
    }
    this.poll();
  };

  private readonly handleDisconnected = (event: Event): void => {
    if (this.destroyed || this.subscriptions.size === 0) {
      return;
    }
    const index = eventGamepadIndex(event);
    if (index !== null && this.pads.has(index)) {
      const generation = this.generation;
      this.suppressedIndices.add(index);
      const state = this.pads.get(index);
      this.pads.delete(index);
      if (state !== undefined) {
        this.releasePad(index, state);
        if (!this.isPollActive(generation)) {
          return;
        }
      }
      this.emitConnection(index, false);
      if (!this.isPollActive(generation)) {
        return;
      }
      this.cancelLoop();
      this.poll();
      return;
    }
    if (index !== null) {
      this.suppressedIndices.add(index);
    }
    this.poll();
  };

  private attachEvents(): void {
    if (this.attachedSource !== null) {
      return;
    }
    const source =
      this.dependencies.eventSource === undefined
        ? defaultEventSource()
        : this.dependencies.eventSource;
    if (source === null) {
      return;
    }
    try {
      source.addEventListener('gamepadconnected', this.handleConnected);
      source.addEventListener('gamepaddisconnected', this.handleDisconnected);
      this.attachedSource = source;
    } catch {
      try {
        source.removeEventListener('gamepadconnected', this.handleConnected);
        source.removeEventListener('gamepaddisconnected', this.handleDisconnected);
      } catch {
        // A partially unavailable event source must not stop polling.
      }
    }
  }

  private detachEvents(): void {
    const source = this.attachedSource;
    if (source === null) {
      return;
    }
    this.attachedSource = null;
    try {
      source.removeEventListener('gamepadconnected', this.handleConnected);
      source.removeEventListener('gamepaddisconnected', this.handleDisconnected);
    } catch {
      // Removal is best-effort; the subscription set is already empty.
    }
  }

  private stop(): void {
    this.generation += 1;
    this.cancelLoop();
    this.detachEvents();
    this.pads.clear();
    this.suppressedIndices.clear();
  }

  private readPads(): Map<number, GamepadLike> {
    const pads = new Map<number, GamepadLike>();
    let raw: GamepadList;
    try {
      raw =
        this.dependencies.getGamepads === undefined
          ? defaultGetGamepads()
          : this.dependencies.getGamepads === null
            ? null
            : this.dependencies.getGamepads();
    } catch {
      return pads;
    }
    if (!Array.isArray(raw)) {
      return pads;
    }
    const reported = new Set<number>();
    for (let slot = 0; slot < raw.length; slot += 1) {
      const pad: GamepadLike | null | undefined = raw[slot];
      if (pad === null || pad === undefined || typeof pad !== 'object') {
        continue;
      }
      const rawIndex: unknown = pad.index;
      const index =
        typeof rawIndex === 'number' &&
        Number.isInteger(rawIndex) &&
        rawIndex >= 0
          ? rawIndex
          : slot;
      reported.add(index);
      if (this.suppressedIndices.has(index)) {
        continue;
      }
      if (pad.connected === false) {
        continue;
      }
      pads.set(index, pad);
    }
    for (const index of Array.from(this.suppressedIndices)) {
      if (!reported.has(index)) {
        this.suppressedIndices.delete(index);
      }
    }
    return pads;
  }

  private isActive(): boolean {
    return !this.destroyed && this.subscriptions.size > 0;
  }

  private isPollActive(generation: number): boolean {
    return generation === this.generation && this.isActive();
  }

  private poll(): void {
    if (!this.isActive()) {
      return;
    }
    const generation = this.generation;
    const nextPads = this.readPads();
    if (!this.isPollActive(generation)) {
      return;
    }

    for (const [index, state] of Array.from(this.pads)) {
      if (!this.isPollActive(generation)) {
        return;
      }
      if (nextPads.has(index)) {
        continue;
      }
      this.pads.delete(index);
      this.releasePad(index, state);
      if (!this.isPollActive(generation)) {
        return;
      }
      this.emitConnection(index, false);
      if (!this.isPollActive(generation)) {
        return;
      }
    }

    for (const index of nextPads.keys()) {
      if (!this.isPollActive(generation)) {
        return;
      }
      if (!this.pads.has(index)) {
        this.pads.set(index, { held: new Set<GamepadAction>() });
        this.emitConnection(index, true);
        if (!this.isPollActive(generation)) {
          return;
        }
      }
    }

    for (const [index, pad] of nextPads) {
      if (!this.isPollActive(generation)) {
        return;
      }
      const state = this.pads.get(index);
      if (state === undefined) {
        continue;
      }
      const nextHeld = pressedActionsForPad(pad);
      for (const action of GAMEPAD_ACTIONS) {
        if (!this.isPollActive(generation)) {
          return;
        }
        if (state.held.has(action) && !nextHeld.has(action)) {
          state.held.delete(action);
          this.emitAction(index, action, 'release', false);
          if (!this.isPollActive(generation)) {
            return;
          }
        }
      }
      for (const action of GAMEPAD_ACTIONS) {
        if (!this.isPollActive(generation)) {
          return;
        }
        if (!state.held.has(action) && nextHeld.has(action)) {
          state.held.add(action);
          this.emitAction(index, action, 'press', true);
          if (!this.isPollActive(generation)) {
            return;
          }
          this.emitAction(index, action, 'tap', true);
          if (!this.isPollActive(generation)) {
            return;
          }
        }
      }
    }

    if (!this.isPollActive(generation)) {
      return;
    }
    this.scheduleLoop();
  }

  private releasePad(index: number, state: PadState): void {
    const generation = this.generation;
    for (const action of GAMEPAD_ACTIONS) {
      if (!this.isPollActive(generation)) {
        return;
      }
      if (!state.held.has(action)) {
        continue;
      }
      state.held.delete(action);
      this.emitAction(index, action, 'release', false);
    }
  }

  private emitAction(
    index: number,
    action: GamepadAction,
    phase: GamepadEdgePhase,
    pressed: boolean,
  ): void {
    this.emit(
      Object.freeze({
        type: 'action',
        index,
        action,
        phase,
        pressed,
      } satisfies GamepadActionEvent),
    );
  }

  private emitConnection(index: number, connected: boolean): void {
    this.emit(
      Object.freeze({
        type: 'connection',
        index,
        connected,
        connectedIndices: this.connectedIndices(),
      } satisfies GamepadConnectionEvent),
    );
  }

  private emit(event: GamepadEvent): void {
    for (const subscription of Array.from(this.subscriptions)) {
      if (!this.subscriptions.has(subscription)) {
        continue;
      }
      if (
        event.type === 'action' &&
        subscription.allowedActions !== null &&
        !subscription.allowedActions.has(event.action)
      ) {
        continue;
      }
      try {
        subscription.listener(event);
      } catch {
        // A consumer failure must not stop polling or other subscribers.
      }
    }
  }

  private scheduleLoop(): void {
    if (
      this.destroyed ||
      this.subscriptions.size === 0 ||
      this.pads.size === 0 ||
      this.rafHandle !== null
    ) {
      return;
    }
    const schedule = this.dependencies.requestAnimationFrame;
    if (schedule === null) {
      return;
    }
    try {
      let handle: number;
      if (schedule === undefined) {
        if (typeof globalThis.requestAnimationFrame !== 'function') {
          return;
        }
        handle = globalThis.requestAnimationFrame(() => this.onFrame());
      } else {
        handle = schedule(() => this.onFrame());
      }
      this.rafHandle = handle;
    } catch {
      this.rafHandle = null;
    }
  }

  private cancelLoop(): void {
    const handle = this.rafHandle;
    if (handle === null) {
      return;
    }
    this.rafHandle = null;
    const cancel = this.dependencies.cancelAnimationFrame;
    if (cancel === null) {
      return;
    }
    try {
      if (cancel !== undefined) {
        cancel(handle);
      } else if (typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(handle);
      }
    } catch {
      // Cancellation is best-effort once the loop is no longer active.
    }
  }

  private onFrame(): void {
    this.rafHandle = null;
    if (this.destroyed || this.subscriptions.size === 0) {
      return;
    }
    this.poll();
  }
}
