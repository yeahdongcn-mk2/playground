// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { GamepadAction } from '../share/gamepad-controls';
import {
  GamepadService,
  type GamepadEvent,
  type GamepadEventSource,
  type GamepadLike,
  type GamepadList,
  type GamepadSubscriptionOptions,
} from './gamepad';

const RUNTIME_SOURCE = readFileSync(
  join(process.cwd(), 'src', 'core', 'gamepad.ts'),
  'utf8',
);
const RUNTIME_CODE = RUNTIME_SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(
  /(^|[^:])\/\/.*$/gm,
  '$1',
);

interface FakeButton {
  pressed: boolean;
}

class FakePad {
  readonly index: number;
  connected = true;
  readonly buttons: FakeButton[];
  readonly axes: number[];

  constructor(index = 0, buttonCount = 17) {
    this.index = index;
    this.buttons = Array.from({ length: buttonCount }, () => ({
      pressed: false,
    }));
    this.axes = [0, 0];
  }

  press(button: number): void {
    const state = this.buttons[button];
    if (state === undefined) {
      throw new Error(`missing fake button ${button}`);
    }
    state.pressed = true;
  }

  release(button: number): void {
    const state = this.buttons[button];
    if (state === undefined) {
      throw new Error(`missing fake button ${button}`);
    }
    state.pressed = false;
  }

  setAxis(axis: number, value: number): void {
    this.axes[axis] = value;
  }
}

class FakeScheduler {
  private nextId = 1;
  private readonly frames = new Map<number, (time: number) => void>();
  requested = 0;
  readonly cancelled: number[] = [];

  readonly requestAnimationFrame = (callback: (time: number) => void): number => {
    const id = this.nextId;
    this.nextId += 1;
    this.frames.set(id, callback);
    this.requested += 1;
    return id;
  };

  readonly cancelAnimationFrame = (id: number): void => {
    this.cancelled.push(id);
    this.frames.delete(id);
  };

  get pending(): number {
    return this.frames.size;
  }

  step(time = 0): void {
    const callbacks = [...this.frames.values()];
    this.frames.clear();
    for (const callback of callbacks) {
      callback(time);
    }
  }
}

class FakeEventSource implements GamepadEventSource {
  private readonly listeners = new Map<string, Set<(event: Event) => void>>();
  addCalls = 0;
  removeCalls = 0;

  addEventListener(type: string, listener: (event: Event) => void): void {
    this.addCalls += 1;
    let set = this.listeners.get(type);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.removeCalls += 1;
    const set = this.listeners.get(type);
    if (set === undefined) {
      return;
    }
    set.delete(listener);
    if (set.size === 0) {
      this.listeners.delete(type);
    }
  }

  dispatch(type: string, event: Event): void {
    for (const listener of Array.from(this.listeners.get(type) ?? [])) {
      listener(event);
    }
  }

  listenerCount(): number {
    let count = 0;
    for (const set of this.listeners.values()) {
      count += set.size;
    }
    return count;
  }
}

interface Harness {
  readonly service: GamepadService;
  readonly scheduler: FakeScheduler;
  readonly eventSource: FakeEventSource;
  readonly pads: (FakePad | null)[];
  getCalls(): number;
}

function setup(
  initialPads: (FakePad | null)[] = [],
  customGetGamepads?: () => GamepadList,
): Harness {
  const pads = [...initialPads];
  let calls = 0;
  const scheduler = new FakeScheduler();
  const eventSource = new FakeEventSource();
  const service = new GamepadService({
    getGamepads:
      customGetGamepads ??
      (() => {
        calls += 1;
        return pads;
      }),
    requestAnimationFrame: scheduler.requestAnimationFrame,
    cancelAnimationFrame: scheduler.cancelAnimationFrame,
    eventSource,
  });
  return {
    service,
    scheduler,
    eventSource,
    pads,
    getCalls: () => calls,
  };
}

function subscribeCollect(
  service: GamepadService,
  options?: GamepadSubscriptionOptions,
): { events: GamepadEvent[]; unsubscribe: () => void } {
  const events: GamepadEvent[] = [];
  const unsubscribe = service.subscribe((event) => {
    events.push(event);
  }, options);
  return { events, unsubscribe };
}

type ActionEvent = Extract<GamepadEvent, { type: 'action' }>;

function actionEvents(events: readonly GamepadEvent[]): ActionEvent[] {
  return events.filter(
    (event): event is ActionEvent => event.type === 'action',
  );
}

function edges(events: readonly GamepadEvent[]): string[] {
  return actionEvents(events).map(
    (event) => `${event.index}:${event.action}:${event.phase}`,
  );
}

function connectionEvents(
  events: readonly GamepadEvent[],
): Extract<GamepadEvent, { type: 'connection' }>[] {
  return events.filter(
    (event): event is Extract<GamepadEvent, { type: 'connection' }> =>
      event.type === 'connection',
  );
}

describe('quiet degradation', () => {
  it('treats missing API, null, undefined, empty and throwing reads as no controller', () => {
    const readers: {
      label: string;
      getGamepads: (() => GamepadList) | null;
    }[] = [
      { label: 'null dependency', getGamepads: null },
      { label: 'null result', getGamepads: () => null },
      { label: 'undefined result', getGamepads: () => undefined },
      { label: 'empty result', getGamepads: () => [] },
      { label: 'all null entries', getGamepads: () => [null, undefined] },
      {
        label: 'throwing read',
        getGamepads: () => {
          throw new Error('blocked by permissions policy');
        },
      },
    ];

    for (const { label, getGamepads } of readers) {
      const scheduler = new FakeScheduler();
      const eventSource = new FakeEventSource();
      const service = new GamepadService({
        getGamepads,
        requestAnimationFrame: scheduler.requestAnimationFrame,
        cancelAnimationFrame: scheduler.cancelAnimationFrame,
        eventSource,
      });
      const seen: GamepadEvent[] = [];
      expect(
        () =>
          service.subscribe((event) => {
            seen.push(event);
          }),
        label,
      ).not.toThrow();
      expect(seen, label).toEqual([]);
      expect(service.connectedIndices(), label).toEqual([]);
      expect(service.isPressed(0, 'primary'), label).toBe(false);
      expect(service.pressedActions(0), label).toEqual([]);
      expect(scheduler.requested, label).toBe(0);
      expect(scheduler.pending, label).toBe(0);
      service.destroy();
    }
  });

  it('quietly degrades when the browser navigator has no getGamepads', () => {
    vi.stubGlobal('navigator', {});
    try {
      const scheduler = new FakeScheduler();
      const service = new GamepadService({
        requestAnimationFrame: scheduler.requestAnimationFrame,
        cancelAnimationFrame: scheduler.cancelAnimationFrame,
        eventSource: null,
      });
      const seen: GamepadEvent[] = [];
      expect(() =>
        service.subscribe((event) => {
          seen.push(event);
        }),
      ).not.toThrow();
      expect(seen).toEqual([]);
      expect(service.connectedIndices()).toEqual([]);
      expect(scheduler.requested).toBe(0);
      service.destroy();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('polling lifecycle', () => {
  it('never reads or polls before the first subscription, and does not poll without a controller', () => {
    const harness = setup();
    expect(harness.getCalls()).toBe(0);
    expect(harness.scheduler.requested).toBe(0);
    expect(harness.eventSource.listenerCount()).toBe(0);

    const first = subscribeCollect(harness.service);
    expect(harness.getCalls()).toBe(1);
    expect(harness.scheduler.requested).toBe(0);
    expect(harness.scheduler.pending).toBe(0);
    expect(harness.eventSource.listenerCount()).toBe(2);

    const second = subscribeCollect(harness.service);
    expect(harness.eventSource.listenerCount()).toBe(2);
    expect(harness.scheduler.requested).toBe(0);
    expect(harness.scheduler.pending).toBe(0);

    first.unsubscribe();
    expect(harness.eventSource.listenerCount()).toBe(2);
    second.unsubscribe();
    expect(harness.eventSource.listenerCount()).toBe(0);
    expect(harness.scheduler.pending).toBe(0);
    expect(harness.service.connectedIndices()).toEqual([]);
    harness.service.destroy();
  });

  it('keeps one shared rAF loop while controllers are connected and cleans up on unsubscribe', () => {
    const pad = new FakePad(0);
    const harness = setup([pad]);
    const first = subscribeCollect(harness.service);
    const second = subscribeCollect(harness.service);
    first.events.length = 0;
    second.events.length = 0;

    expect(harness.scheduler.requested).toBe(1);
    expect(harness.scheduler.pending).toBe(1);
    harness.scheduler.step();
    expect(harness.scheduler.requested).toBe(2);
    expect(harness.scheduler.pending).toBe(1);

    const callsBefore = harness.getCalls();
    first.unsubscribe();
    expect(harness.scheduler.pending).toBe(1);
    harness.scheduler.step();
    expect(harness.getCalls()).toBeGreaterThan(callsBefore);

    second.unsubscribe();
    expect(harness.scheduler.pending).toBe(0);
    expect(harness.scheduler.cancelled).toHaveLength(1);
    expect(harness.eventSource.listenerCount()).toBe(0);
    const callsAfter = harness.getCalls();
    harness.scheduler.step();
    expect(harness.getCalls()).toBe(callsAfter);
  });

  it('stops the loop when the last controller disconnects', () => {
    const pad = new FakePad(0);
    const harness = setup([pad]);
    const { events } = subscribeCollect(harness.service);
    expect(connectionEvents(events)).toEqual([
      {
        type: 'connection',
        index: 0,
        connected: true,
        connectedIndices: [0],
      },
    ]);
    events.length = 0;
    expect(harness.scheduler.pending).toBe(1);

    harness.pads.length = 0;
    harness.scheduler.step();
    expect(edgeOrConnection(events)).toEqual(['connection:0:false']);
    expect(harness.scheduler.pending).toBe(0);
    expect(harness.service.connectedIndices()).toEqual([]);
  });
});

function edgeOrConnection(events: readonly GamepadEvent[]): string[] {
  return events.map((event) =>
    event.type === 'action'
      ? `action:${event.index}:${event.action}:${event.phase}`
      : `connection:${event.index}:${String(event.connected)}`,
  );
}

describe('button mapping and edges', () => {
  it('emits press, hold, release and a single tap per press', () => {
    const pad = new FakePad(0);
    const harness = setup([pad]);
    const { events } = subscribeCollect(harness.service);
    events.length = 0;

    pad.press(0);
    harness.scheduler.step();
    expect(actionEvents(events)).toEqual([
      {
        type: 'action',
        index: 0,
        action: 'primary',
        phase: 'press',
        pressed: true,
      },
      {
        type: 'action',
        index: 0,
        action: 'primary',
        phase: 'tap',
        pressed: true,
      },
    ]);
    expect(harness.service.isPressed(0, 'primary')).toBe(true);
    expect(harness.service.pressedActions(0)).toEqual(['primary']);

    const afterPress = events.length;
    harness.scheduler.step();
    harness.scheduler.step();
    expect(events.length).toBe(afterPress);

    pad.press(2);
    harness.scheduler.step();
    expect(edges(events.slice(-2))).toEqual(['0:flag:press', '0:flag:tap']);
    expect(harness.service.pressedActions(0)).toEqual(['primary', 'flag']);

    pad.release(0);
    harness.scheduler.step();
    expect(actionEvents(events).at(-1)).toEqual({
      type: 'action',
      index: 0,
      action: 'primary',
      phase: 'release',
      pressed: false,
    });
    expect(harness.service.isPressed(0, 'primary')).toBe(false);
    expect(harness.service.pressedActions(0)).toEqual(['flag']);

    pad.release(2);
    harness.scheduler.step();
    expect(edges(events.slice(-1))).toEqual(['0:flag:release']);
    expect(harness.service.pressedActions(0)).toEqual([]);
  });

  it('maps A / X / Y / Start to primary / flag / restart / pause and ignores unmapped buttons', () => {
    const pad = new FakePad(0);
    const harness = setup([pad]);
    const { events } = subscribeCollect(harness.service);
    events.length = 0;

    const mapped: readonly (readonly [number, GamepadAction])[] = [
      [0, 'primary'],
      [2, 'flag'],
      [3, 'restart'],
      [9, 'pause'],
    ];
    for (const [button, action] of mapped) {
      const before = events.length;
      pad.press(button);
      harness.scheduler.step();
      expect(edges(events.slice(before)), action).toEqual([
        `0:${action}:press`,
        `0:${action}:tap`,
      ]);
      pad.release(button);
      harness.scheduler.step();
      expect(edges(events.slice(-1)), action).toEqual([
        `0:${action}:release`,
      ]);
      expect(harness.service.pressedActions(0)).toEqual([]);
    }

    const beforeUnmapped = events.length;
    for (const button of [1, 4, 5, 6, 7, 8, 10, 11, 16]) {
      pad.press(button);
      harness.scheduler.step();
      pad.release(button);
      harness.scheduler.step();
    }
    expect(events.length).toBe(beforeUnmapped);
    expect(harness.service.pressedActions(0)).toEqual([]);
  });

  it('maps d-pad buttons 12–15 to the four directions', () => {
    const pad = new FakePad(0);
    const harness = setup([pad]);
    const { events } = subscribeCollect(harness.service);
    events.length = 0;

    const dpad: readonly (readonly [number, GamepadAction])[] = [
      [12, 'up'],
      [13, 'down'],
      [14, 'left'],
      [15, 'right'],
    ];
    for (const [button, action] of dpad) {
      pad.press(button);
      harness.scheduler.step();
      expect(edges(events.slice(-2)), action).toEqual([
        `0:${action}:press`,
        `0:${action}:tap`,
      ]);
      expect(harness.service.isPressed(0, action), action).toBe(true);
      pad.release(button);
      harness.scheduler.step();
      expect(edges(events.slice(-1)), action).toEqual([
        `0:${action}:release`,
      ]);
      expect(harness.service.isPressed(0, action), action).toBe(false);
    }
  });

  it('maps the left stick with a 0.5 deadzone and releases inside the deadzone or at center', () => {
    const pad = new FakePad(0);
    const harness = setup([pad]);
    const { events } = subscribeCollect(harness.service);
    events.length = 0;

    pad.setAxis(1, -0.5);
    harness.scheduler.step();
    expect(edges(events)).toEqual([]);

    pad.setAxis(1, -0.51);
    harness.scheduler.step();
    expect(edges(events)).toEqual(['0:up:press', '0:up:tap']);

    pad.setAxis(1, -0.9);
    harness.scheduler.step();
    expect(edges(events)).toEqual(['0:up:press', '0:up:tap']);

    pad.setAxis(1, -0.2);
    harness.scheduler.step();
    expect(edges(events)).toEqual([
      '0:up:press',
      '0:up:tap',
      '0:up:release',
    ]);
    expect(harness.service.isPressed(0, 'up')).toBe(false);

    pad.setAxis(1, 0.5);
    harness.scheduler.step();
    expect(edges(events)).toHaveLength(3);
    pad.setAxis(1, 0.6);
    harness.scheduler.step();
    expect(edges(events).slice(-2)).toEqual(['0:down:press', '0:down:tap']);
    pad.setAxis(1, 0);
    harness.scheduler.step();
    expect(edges(events).slice(-1)).toEqual(['0:down:release']);

    pad.setAxis(0, -0.7);
    harness.scheduler.step();
    expect(edges(events).slice(-2)).toEqual(['0:left:press', '0:left:tap']);
    pad.setAxis(0, 0);
    harness.scheduler.step();
    expect(edges(events).slice(-1)).toEqual(['0:left:release']);

    pad.setAxis(0, 0.7);
    harness.scheduler.step();
    expect(edges(events).slice(-2)).toEqual(['0:right:press', '0:right:tap']);
    pad.setAxis(0, 0);
    harness.scheduler.step();
    expect(edges(events).slice(-1)).toEqual(['0:right:release']);
    expect(harness.service.pressedActions(0)).toEqual([]);

    const beforeInvalid = events.length;
    pad.setAxis(0, Number.NaN);
    pad.setAxis(1, Number.POSITIVE_INFINITY);
    harness.scheduler.step();
    expect(events.length).toBe(beforeInvalid);
  });

  it('combines d-pad and left-stick sources for one action without duplicate edges', () => {
    const pad = new FakePad(0);
    const harness = setup([pad]);
    const { events } = subscribeCollect(harness.service);
    events.length = 0;

    pad.press(12);
    harness.scheduler.step();
    expect(edges(events)).toEqual(['0:up:press', '0:up:tap']);

    pad.setAxis(1, -0.8);
    harness.scheduler.step();
    expect(edges(events)).toHaveLength(2);

    pad.release(12);
    harness.scheduler.step();
    expect(edges(events)).toHaveLength(2);
    expect(harness.service.isPressed(0, 'up')).toBe(true);

    pad.setAxis(1, 0);
    harness.scheduler.step();
    expect(edges(events).slice(-1)).toEqual(['0:up:release']);
    expect(harness.service.isPressed(0, 'up')).toBe(false);
  });

  it('ignores sparse, malformed and unreadable controller snapshots', () => {
    const hostilePad = {
      index: 7,
      get buttons(): readonly { readonly pressed: boolean }[] {
        throw new Error('blocked');
      },
      axes: [],
    } as GamepadLike;
    const pads: (GamepadLike | null)[] = [
      { index: 4, buttons: [{ pressed: true }], axes: [Number.NaN, Number.NaN] },
      { index: 5 },
      null,
      { index: 6, buttons: [null, { pressed: false }], axes: [] },
      hostilePad,
    ];
    const harness = setup([], () => pads);
    const { events } = subscribeCollect(harness.service);
    expect(harness.service.connectedIndices()).toEqual([4, 5, 6, 7]);
    expect(edges(events)).toEqual(['4:primary:press', '4:primary:tap']);
    expect(harness.service.pressedActions(4)).toEqual(['primary']);
    expect(harness.service.pressedActions(5)).toEqual([]);
    expect(harness.service.pressedActions(6)).toEqual([]);
    expect(harness.service.pressedActions(7)).toEqual([]);
    expect(harness.scheduler.pending).toBe(1);
  });
});

describe('controller lifecycle and isolation', () => {
  it('releases held actions when a controller disappears', () => {
    const pad = new FakePad(0);
    const harness = setup([pad]);
    const { events } = subscribeCollect(harness.service);
    events.length = 0;

    pad.press(0);
    pad.press(13);
    harness.scheduler.step();
    expect(edges(events)).toEqual([
      '0:down:press',
      '0:down:tap',
      '0:primary:press',
      '0:primary:tap',
    ]);

    events.length = 0;
    harness.pads.length = 0;
    harness.scheduler.step();
    expect(edges(events)).toEqual(['0:down:release', '0:primary:release']);
    expect(connectionEvents(events)).toEqual([
      {
        type: 'connection',
        index: 0,
        connected: false,
        connectedIndices: [],
      },
    ]);
    expect(harness.service.isPressed(0, 'down')).toBe(false);
    expect(harness.service.isPressed(0, 'primary')).toBe(false);
    expect(harness.scheduler.pending).toBe(0);
  });

  it('releases held actions on gamepaddisconnected even if the snapshot still lists the pad', () => {
    const pad0 = new FakePad(0);
    const pad1 = new FakePad(5);
    const harness = setup([pad0, pad1]);
    const { events } = subscribeCollect(harness.service);
    events.length = 0;

    pad0.press(0);
    harness.scheduler.step();
    events.length = 0;

    harness.eventSource.dispatch('gamepaddisconnected', {
      gamepad: { index: 0 },
    } as unknown as Event);
    expect(edges(events)).toEqual(['0:primary:release']);
    expect(connectionEvents(events)).toEqual([
      {
        type: 'connection',
        index: 0,
        connected: false,
        connectedIndices: [5],
      },
    ]);
    expect(harness.service.connectedIndices()).toEqual([5]);
    expect(harness.scheduler.pending).toBe(1);

    events.length = 0;
    harness.scheduler.step();
    expect(events).toEqual([]);
    expect(harness.service.connectedIndices()).toEqual([5]);

    harness.pads.splice(0, 1);
    harness.scheduler.step();
    expect(events).toEqual([]);

    pad0.release(0);
    harness.pads.unshift(pad0);
    harness.scheduler.step();
    expect(connectionEvents(events)).toEqual([
      {
        type: 'connection',
        index: 0,
        connected: true,
        connectedIndices: [0, 5],
      },
    ]);
    expect(actionEvents(events)).toEqual([]);
  });

  it('reconnects a single controller that reuses its index after gamepaddisconnected', () => {
    const pad0 = new FakePad(0);
    const harness = setup([pad0]);
    const { events } = subscribeCollect(harness.service);
    events.length = 0;

    pad0.press(0);
    harness.scheduler.step();
    expect(edges(events)).toEqual(['0:primary:press', '0:primary:tap']);
    expect(harness.service.connectedIndices()).toEqual([0]);
    events.length = 0;

    harness.pads.length = 0;
    harness.eventSource.dispatch('gamepaddisconnected', {
      gamepad: { index: 0 },
    } as unknown as Event);
    expect(edges(events)).toEqual(['0:primary:release']);
    expect(connectionEvents(events)).toEqual([
      {
        type: 'connection',
        index: 0,
        connected: false,
        connectedIndices: [],
      },
    ]);
    expect(harness.service.connectedIndices()).toEqual([]);
    expect(harness.scheduler.pending).toBe(0);
    events.length = 0;

    const replacement = new FakePad(0);
    harness.pads.push(replacement);
    harness.eventSource.dispatch('gamepadconnected', {
      gamepad: { index: 0 },
    } as unknown as Event);
    expect(connectionEvents(events)).toEqual([
      {
        type: 'connection',
        index: 0,
        connected: true,
        connectedIndices: [0],
      },
    ]);
    expect(harness.service.connectedIndices()).toEqual([0]);
    expect(harness.scheduler.pending).toBe(1);
    events.length = 0;

    replacement.press(0);
    harness.scheduler.step();
    expect(edges(events)).toEqual(['0:primary:press', '0:primary:tap']);
    expect(harness.service.isPressed(0, 'primary')).toBe(true);
  });

  it('clears controller state when the last listener unsubscribes during poll', () => {
    const pad0 = new FakePad(0);
    const pad5 = new FakePad(5);
    const harness = setup([pad0, pad5]);
    let unsubscribe: () => void = () => undefined;
    const events: GamepadEvent[] = [];
    unsubscribe = harness.service.subscribe((event) => {
      events.push(event);
      if (
        event.type === 'action' &&
        event.index === 0 &&
        event.action === 'primary' &&
        event.phase === 'release'
      ) {
        unsubscribe();
      }
    });

    pad0.press(0);
    harness.scheduler.step();
    expect(harness.service.isPressed(0, 'primary')).toBe(true);
    events.length = 0;

    harness.pads.shift();
    harness.scheduler.step();
    expect(edges(events)).toEqual(['0:primary:release']);
    expect(harness.service.connectedIndices()).toEqual([]);
    expect(harness.scheduler.pending).toBe(0);
    expect(harness.eventSource.listenerCount()).toBe(0);

    const next = subscribeCollect(harness.service);
    expect(connectionEvents(next.events)).toEqual([
      {
        type: 'connection',
        index: 5,
        connected: true,
        connectedIndices: [5],
      },
    ]);
    expect(harness.service.connectedIndices()).toEqual([5]);
    expect(harness.scheduler.pending).toBe(1);
  });

  it('isolates multiple controllers by Gamepad.index and discovers hot-plugged pads', () => {
    const pad0 = new FakePad(0);
    const pad5 = new FakePad(5);
    const harness = setup([pad0, null, pad5]);
    const { events } = subscribeCollect(harness.service);
    expect(connectionEvents(events)).toEqual([
      {
        type: 'connection',
        index: 0,
        connected: true,
        connectedIndices: [0],
      },
      {
        type: 'connection',
        index: 5,
        connected: true,
        connectedIndices: [0, 5],
      },
    ]);
    events.length = 0;

    pad0.press(0);
    pad5.press(13);
    harness.scheduler.step();
    expect(edges(events)).toEqual([
      '0:primary:press',
      '0:primary:tap',
      '5:down:press',
      '5:down:tap',
    ]);
    expect(harness.service.isPressed(0, 'primary')).toBe(true);
    expect(harness.service.isPressed(5, 'down')).toBe(true);
    expect(harness.service.isPressed(0, 'down')).toBe(false);
    expect(harness.service.isPressed(5, 'primary')).toBe(false);

    events.length = 0;
    pad0.release(0);
    harness.scheduler.step();
    expect(edges(events)).toEqual(['0:primary:release']);
    expect(harness.service.isPressed(5, 'down')).toBe(true);

    events.length = 0;
    harness.pads.length = 0;
    harness.pads.push(pad0);
    harness.scheduler.step();
    expect(edges(events)).toEqual(['5:down:release']);
    expect(connectionEvents(events)).toEqual([
      {
        type: 'connection',
        index: 5,
        connected: false,
        connectedIndices: [0],
      },
    ]);
    expect(harness.service.connectedIndices()).toEqual([0]);

    events.length = 0;
    const pad2 = new FakePad(2);
    harness.pads.push(pad2);
    harness.scheduler.step();
    expect(connectionEvents(events)).toEqual([
      {
        type: 'connection',
        index: 2,
        connected: true,
        connectedIndices: [0, 2],
      },
    ]);
    expect(actionEvents(events)).toEqual([]);

    events.length = 0;
    pad2.press(3);
    harness.scheduler.step();
    expect(edges(events)).toEqual(['2:restart:press', '2:restart:tap']);
    expect(harness.service.pressedActions(0)).toEqual([]);
    expect(harness.service.pressedActions(2)).toEqual(['restart']);
    expect(harness.service.pressedActions(5)).toEqual([]);
  });

  it('wakes a no-controller subscription from gamepadconnected and cleans everything on destroy', () => {
    const harness = setup();
    const { events } = subscribeCollect(harness.service);
    expect(harness.scheduler.requested).toBe(0);
    expect(harness.scheduler.pending).toBe(0);
    expect(harness.eventSource.listenerCount()).toBe(2);
    expect(events).toEqual([]);

    const pad = new FakePad(2);
    pad.press(0);
    harness.pads.push(pad);
    harness.eventSource.dispatch('gamepadconnected', {
      gamepad: { index: 2 },
    } as unknown as Event);
    expect(events[0]).toEqual({
      type: 'connection',
      index: 2,
      connected: true,
      connectedIndices: [2],
    });
    expect(edges(events)).toEqual(['2:primary:press', '2:primary:tap']);
    expect(harness.scheduler.requested).toBe(1);
    expect(harness.scheduler.pending).toBe(1);

    events.length = 0;
    harness.service.destroy();
    expect(harness.scheduler.pending).toBe(0);
    expect(harness.scheduler.cancelled).toHaveLength(1);
    expect(harness.eventSource.listenerCount()).toBe(0);
    expect(harness.service.connectedIndices()).toEqual([]);

    harness.scheduler.step();
    harness.eventSource.dispatch('gamepadconnected', {
      gamepad: { index: 2 },
    } as unknown as Event);
    const late = subscribeCollect(harness.service);
    expect(events).toEqual([]);
    expect(late.events).toEqual([]);
    expect(harness.scheduler.pending).toBe(0);
    expect(harness.eventSource.listenerCount()).toBe(0);
    harness.service.destroy();
  });

  it('filters action events per subscription gameId but always delivers connections', () => {
    const pad = new FakePad(0);
    const harness = setup([pad]);
    const snake = subscribeCollect(harness.service, { gameId: 'snake' });
    const minesweeper = subscribeCollect(harness.service, {
      gameId: 'minesweeper',
    });
    const unknown = subscribeCollect(harness.service, { gameId: 'blank' });
    for (const subscription of [snake, minesweeper, unknown]) {
      subscription.events.length = 0;
    }

    pad.press(2);
    harness.scheduler.step();
    expect(edges(snake.events)).toEqual([]);
    expect(edges(minesweeper.events)).toEqual([
      '0:flag:press',
      '0:flag:tap',
    ]);
    expect(edges(unknown.events)).toEqual([]);

    pad.press(0);
    harness.scheduler.step();
    expect(edges(snake.events)).toEqual([
      '0:primary:press',
      '0:primary:tap',
    ]);
    expect(edges(minesweeper.events).slice(-2)).toEqual([
      '0:primary:press',
      '0:primary:tap',
    ]);
    expect(edges(unknown.events)).toEqual([]);

    for (const subscription of [snake, minesweeper, unknown]) {
      subscription.events.length = 0;
    }
    harness.pads.length = 0;
    harness.scheduler.step();
    expect(connectionEvents(snake.events)).toEqual([
      {
        type: 'connection',
        index: 0,
        connected: false,
        connectedIndices: [],
      },
    ]);
    expect(edges(snake.events)).toEqual(['0:primary:release']);
    expect(edges(minesweeper.events)).toEqual([
      '0:primary:release',
      '0:flag:release',
    ]);
    expect(connectionEvents(unknown.events)).toHaveLength(1);
    expect(edges(unknown.events)).toEqual([]);
  });

  it('keeps polling when one listener throws', () => {
    const pad = new FakePad(0);
    const harness = setup([pad]);
    const seen: GamepadAction[] = [];
    const unsubscribeThrowing = harness.service.subscribe(() => {
      throw new Error('listener failure');
    });
    const unsubscribeCollecting = harness.service.subscribe((event) => {
      if (event.type === 'action' && event.phase === 'tap') {
        seen.push(event.action);
      }
    });

    pad.press(0);
    expect(() => harness.scheduler.step()).not.toThrow();
    expect(seen).toEqual(['primary']);

    pad.release(0);
    expect(() => harness.scheduler.step()).not.toThrow();
    expect(seen).toEqual(['primary']);
    expect(harness.service.isPressed(0, 'primary')).toBe(false);
    unsubscribeThrowing();
    unsubscribeCollecting();
    harness.service.destroy();
  });
});

describe('side-effect freedom', () => {
  it('never touches storage, network or dispatches DOM keyboard / click events', () => {
    const storageGet = vi.spyOn(Storage.prototype, 'getItem');
    const storageSet = vi.spyOn(Storage.prototype, 'setItem');
    const storageRemove = vi.spyOn(Storage.prototype, 'removeItem');
    const fetchSpy = vi.fn();
    const xhrSpy = vi.fn();
    const webSocketSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('XMLHttpRequest', xhrSpy);
    vi.stubGlobal('WebSocket', webSocketSpy);
    const keydown = vi.fn();
    const keyup = vi.fn();
    const click = vi.fn();
    const focus = vi.fn();
    window.addEventListener('keydown', keydown);
    window.addEventListener('keyup', keyup);
    window.addEventListener('click', click);
    window.addEventListener('focus', focus, true);

    try {
      const pad = new FakePad(0);
      const harness = setup([pad]);
      const { events } = subscribeCollect(harness.service);
      events.length = 0;
      pad.press(0);
      harness.scheduler.step();
      pad.press(13);
      harness.scheduler.step();
      pad.setAxis(0, 0.9);
      harness.scheduler.step();
      pad.release(0);
      harness.scheduler.step();
      harness.eventSource.dispatch('gamepaddisconnected', {
        gamepad: { index: 0 },
      } as unknown as Event);
      harness.scheduler.step();
      harness.service.destroy();

      expect(actionEvents(events).length).toBeGreaterThan(0);
      expect(storageGet).not.toHaveBeenCalled();
      expect(storageSet).not.toHaveBeenCalled();
      expect(storageRemove).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(xhrSpy).not.toHaveBeenCalled();
      expect(webSocketSpy).not.toHaveBeenCalled();
      expect(keydown).not.toHaveBeenCalled();
      expect(keyup).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
      expect(focus).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', keydown);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('click', click);
      window.removeEventListener('focus', focus, true);
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it('imports only the shared gamepad contract and never touches forbidden modules', () => {
    const specifiers = [
      ...RUNTIME_CODE.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g),
    ].map((match) => match[1]);
    expect(specifiers).toEqual(['../share/gamepad-controls']);
    expect(RUNTIME_CODE).not.toMatch(/\bimport\s*\(/);
    expect(RUNTIME_CODE).not.toMatch(/\brequire\s*\(/);
    expect(RUNTIME_CODE).not.toMatch(/\.\.\/games\//);
    expect(RUNTIME_CODE).not.toMatch(/\.\.\/engine\//);
    expect(RUNTIME_CODE).not.toMatch(/['"]\.\/storage['"]/);
    expect(RUNTIME_CODE).not.toMatch(/\bstorage\b/i);
  });

  it('never reads storage or network and never dispatches DOM activation', () => {
    expect(RUNTIME_CODE).not.toMatch(/\b(?:localStorage|sessionStorage|indexedDB)\b/);
    expect(RUNTIME_CODE).not.toMatch(/\b(?:fetch|XMLHttpRequest|WebSocket)\b/);
    expect(RUNTIME_CODE).not.toMatch(
      /\b(?:KeyboardEvent|MouseEvent|PointerEvent)\b/,
    );
    expect(RUNTIME_CODE).not.toMatch(/\.(?:dispatchEvent|click|focus|blur|requestSubmit)\s*\(/);
    expect(RUNTIME_CODE).not.toMatch(/\bdocument\b/);
  });
});
