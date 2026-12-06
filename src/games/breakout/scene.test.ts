import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BreakoutEngine, BreakoutSnapshot } from './engine';
import { BreakoutScene, type BreakoutSceneCallbacks } from './scene';

/**
 * The scene runs against a minimal Phaser replacement: enough of the Scene
 * surface for create()/draw() and an EventEmitter that lets the test control
 * when the renderer reports the first POST_RENDER. jsdom is not needed because
 * no drawing command is executed for real.
 */
const phaser = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void;

  interface Entry {
    readonly listener: Listener;
    readonly once: boolean;
  }

  class Emitter {
    private readonly listeners = new Map<string, Entry[]>();

    on(event: string, listener: Listener): this {
      const entries = this.listeners.get(event) ?? [];
      entries.push({ listener, once: false });
      this.listeners.set(event, entries);
      return this;
    }

    once(event: string, listener: Listener): this {
      const entries = this.listeners.get(event) ?? [];
      entries.push({ listener, once: true });
      this.listeners.set(event, entries);
      return this;
    }

    off(event: string, listener?: Listener, _context?: unknown): this {
      const entries = this.listeners.get(event);
      if (!entries) {
        return this;
      }
      if (listener === undefined) {
        this.listeners.delete(event);
        return this;
      }
      const index = entries.findIndex((entry) => entry.listener === listener);
      if (index >= 0) {
        entries.splice(index, 1);
      }
      return this;
    }

    emit(event: string, ...args: unknown[]): void {
      for (const entry of this.listeners.get(event)?.slice() ?? []) {
        if (entry.once) {
          this.off(event, entry.listener);
        }
        entry.listener(...args);
      }
    }

    listenerCount(event: string): number {
      return this.listeners.get(event)?.length ?? 0;
    }

    reset(): void {
      this.listeners.clear();
    }
  }

  const gameEvents = new Emitter();
  const sceneEvents = new Emitter();
  const scaleEvents = new Emitter();
  const game = { events: gameEvents, loop: { sleep: (): void => {} } };
  const scale = {
    width: 480,
    height: 720,
    on(event: string, listener: Listener, _context?: unknown): void {
      scaleEvents.on(event, listener);
    },
    off(event: string, listener?: Listener, _context?: unknown): void {
      scaleEvents.off(event, listener);
    },
  };
  const graphics = new Proxy({}, { get: () => (): void => {} });
  const cameras = { main: { flash: (): void => {}, shake: (): void => {} } };

  class Scene {
    readonly key: string;
    readonly game = game;
    readonly scale = scale;
    readonly events = sceneEvents;
    readonly cameras = cameras;
    readonly add = { graphics: () => graphics };

    constructor(key: string) {
      this.key = key;
    }
  }

  return {
    api: {
      Scene,
      Core: { Events: { POST_RENDER: 'postrender' } },
      Scale: { Events: { RESIZE: 'resize' } },
      Scenes: { Events: { SHUTDOWN: 'shutdown', DESTROY: 'destroy' } },
    },
    gameEvents,
    sceneEvents,
    scaleEvents,
  };
});

vi.mock('phaser', () => ({ default: phaser.api }));

const { gameEvents, sceneEvents } = phaser;
const POST_RENDER = 'postrender';
const SHUTDOWN = 'shutdown';
const DESTROY = 'destroy';

const SNAPSHOT: BreakoutSnapshot = {
  width: 480,
  height: 720,
  paddle: { x: 240, y: 680, width: 88, height: 12 },
  ball: { x: 240, y: 668, radius: 7, vx: 0, vy: 0, attached: true },
  bricks: [],
  score: 0,
  lives: 3,
  level: 1,
  ballSpeed: 340,
  status: 'ready',
};

beforeEach(() => {
  gameEvents.reset();
  sceneEvents.reset();
});

function createScene(): { scene: BreakoutScene; readyCalls: () => number } {
  let calls = 0;
  const callbacks: BreakoutSceneCallbacks = {
    onStep: () => {},
    onReady: () => {
      calls += 1;
    },
  };
  const engine = { state: SNAPSHOT } as unknown as BreakoutEngine;
  const scene = new BreakoutScene(engine, callbacks);
  scene.create();
  return { scene, readyCalls: () => calls };
}

describe('BreakoutScene ready contract', () => {
  it('does not fire onReady while create only queues drawing commands', () => {
    const { readyCalls } = createScene();

    expect(readyCalls()).toBe(0);
    // The callback is queued for the renderer, not invoked by create().
    expect(gameEvents.listenerCount(POST_RENDER)).toBe(1);
  });

  it('fires onReady exactly once after the first POST_RENDER', () => {
    const { readyCalls } = createScene();

    gameEvents.emit(POST_RENDER);
    expect(readyCalls()).toBe(1);
    expect(gameEvents.listenerCount(POST_RENDER)).toBe(0);

    gameEvents.emit(POST_RENDER);
    expect(readyCalls()).toBe(1);
  });

  it('drops a pending callback when the scene shuts down before the first frame', () => {
    const { readyCalls } = createScene();

    sceneEvents.emit(SHUTDOWN);
    expect(gameEvents.listenerCount(POST_RENDER)).toBe(0);

    gameEvents.emit(POST_RENDER);
    expect(readyCalls()).toBe(0);
  });

  it('drops a pending callback when the scene is destroyed before the first frame', () => {
    const { readyCalls } = createScene();

    sceneEvents.emit(DESTROY);
    expect(gameEvents.listenerCount(POST_RENDER)).toBe(0);

    gameEvents.emit(POST_RENDER);
    expect(readyCalls()).toBe(0);
  });

  it('does not queue a second callback when create runs again after ready', () => {
    const { scene, readyCalls } = createScene();
    gameEvents.emit(POST_RENDER);
    expect(readyCalls()).toBe(1);

    scene.create();
    expect(gameEvents.listenerCount(POST_RENDER)).toBe(0);

    gameEvents.emit(POST_RENDER);
    expect(readyCalls()).toBe(1);
  });
});
