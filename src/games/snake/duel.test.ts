import { describe, expect, it } from 'vitest';
import {
  createSeededRng,
  DEFAULT_SNAKE_CONFIG,
  type Cell,
  type Direction,
} from './engine';
import {
  SnakeDuel,
  type DuelPlayer,
  type SnakeDuelOptions,
  type SnakeDuelSnapshot,
} from './duel';

function cell(x: number, y: number): Cell {
  return { x, y };
}

function makeDuel(options: SnakeDuelOptions = {}): SnakeDuel {
  return new SnakeDuel({ seed: 7, initialFood: cell(0, 0), ...options });
}

function at<T>(items: readonly T[], index: number): T {
  const value = items[((index % items.length) + items.length) % items.length];
  if (value === undefined) {
    throw new Error('Test fixture index is out of range.');
  }
  return value;
}

function occupiedKeys(snapshot: SnakeDuelSnapshot): Set<string> {
  return new Set(
    [...snapshot.player1.snake, ...snapshot.player2.snake].map((c) => `${c.x},${c.y}`),
  );
}

function expectFoodOffSnakes(snapshot: SnakeDuelSnapshot): void {
  if (snapshot.food === null) {
    return;
  }
  expect(snapshot.food.x).toBeGreaterThanOrEqual(0);
  expect(snapshot.food.x).toBeLessThan(snapshot.width);
  expect(snapshot.food.y).toBeGreaterThanOrEqual(0);
  expect(snapshot.food.y).toBeLessThan(snapshot.height);
  expect(occupiedKeys(snapshot).has(`${snapshot.food.x},${snapshot.food.y}`)).toBe(false);
}

function expectedFoodForRoll(roll: number, snapshot: SnakeDuelSnapshot): Cell | null {
  const occupied = occupiedKeys(snapshot);
  const free: Cell[] = [];
  for (let y = 0; y < snapshot.height; y += 1) {
    for (let x = 0; x < snapshot.width; x += 1) {
      if (!occupied.has(`${x},${y}`)) {
        free.push(cell(x, y));
      }
    }
  }
  if (free.length === 0) {
    return null;
  }
  const clamped = Math.min(1, Math.max(0, roll));
  return free[Math.min(free.length - 1, Math.floor(clamped * free.length))] ?? null;
}

function expectedNextFood(seed: number, snapshot: SnakeDuelSnapshot): Cell | null {
  return expectedFoodForRoll(createSeededRng(seed)(), snapshot);
}

describe('SnakeDuel opening state', () => {
  it('starts a 20x20 ready duel with mirrored length-3 snakes and one loose fruit', () => {
    const duel = new SnakeDuel({ seed: 7 });

    expect(duel.currentStatus).toBe('ready');
    const state = duel.snapshot();
    expect(state.width).toBe(20);
    expect(state.height).toBe(20);
    expect(state.player1).toEqual({
      snake: [cell(5, 10), cell(4, 10), cell(3, 10)],
      direction: 'right',
      score: 0,
      alive: true,
    });
    expect(state.player2).toEqual({
      snake: [cell(14, 10), cell(15, 10), cell(16, 10)],
      direction: 'left',
      score: 0,
      alive: true,
    });
    expect(state.stepMs).toBe(DEFAULT_SNAKE_CONFIG.initialStepMs);
    expect(state.stepMs).toBe(150);
    expect(state.winner).toBeNull();
    expect(state.status).toBe('ready');
    expect(state.food).not.toBeNull();
    expectFoodOffSnakes(state);

    for (const [index, player1Cell] of state.player1.snake.entries()) {
      const player2Cell = state.player2.snake[index];
      expect(player2Cell).toEqual({
        x: state.width - 1 - player1Cell.x,
        y: player1Cell.y,
      });
    }
    expect(DEFAULT_SNAKE_CONFIG.initialLength).toBe(3);
    expect(DEFAULT_SNAKE_CONFIG.scorePerFood).toBe(10);
    expect(DEFAULT_SNAKE_CONFIG.speedUpMs).toBe(6);
    expect(DEFAULT_SNAKE_CONFIG.minStepMs).toBe(70);
  });

  it('returns JSON-serializable snapshots that do not alias internal state', () => {
    const duel = makeDuel();
    const snapshot = duel.state;
    const roundTrip = JSON.parse(JSON.stringify(snapshot)) as SnakeDuelSnapshot;
    expect(roundTrip).toEqual(snapshot);
    expect(JSON.stringify(duel.snapshot())).toBe(JSON.stringify(snapshot));

    const mutable = snapshot as unknown as {
      player1: { snake: Array<{ x: number; y: number }> };
      food: { x: number; y: number };
    };
    mutable.player1.snake.push({ x: 19, y: 19 });
    mutable.player1.snake[0]!.x = 19;
    mutable.food.x = 18;
    mutable.food.y = 18;

    expect(duel.snapshot()).toEqual(roundTrip);
  });
});

describe('SnakeDuel movement and input', () => {
  it('ignores turns and ticks before start, then moves both snakes together', () => {
    const duel = makeDuel();

    expect(duel.step()).toBe('idle');
    expect(duel.turn('player1', 'up')).toBe(false);
    duel.start();
    expect(duel.currentStatus).toBe('running');

    expect(duel.step()).toBe('moved');
    const state = duel.snapshot();
    expect(state.player1.snake).toEqual([cell(6, 10), cell(5, 10), cell(4, 10)]);
    expect(state.player2.snake).toEqual([cell(13, 10), cell(14, 10), cell(15, 10)]);
    expect(state.player1.alive).toBe(true);
    expect(state.player2.alive).toBe(true);
    expect(state.food).toEqual(cell(0, 0));
  });

  it('applies one queued turn per tick and ignores 180-degree reversals', () => {
    const duel = makeDuel();
    duel.start();

    expect(duel.turn('player1', 'left')).toBe(false);
    expect(duel.turn('player2', 'right')).toBe(false);
    expect(duel.turn('player1', 'right')).toBe(false);
    expect(duel.turn('player1', 'up')).toBe(true);
    expect(duel.turn('player1', 'down')).toBe(false);
    expect(duel.turn('player1', 'left')).toBe(true);
    expect(duel.turn('player1', 'up')).toBe(false);
    expect(duel.snapshot().player1.direction).toBe('right');

    expect(duel.tick()).toBe('moved');
    expect(duel.snapshot().player1.direction).toBe('up');
    expect(duel.snapshot().player1.snake[0]).toEqual(cell(5, 9));

    expect(duel.step()).toBe('moved');
    expect(duel.snapshot().player1.direction).toBe('left');
    expect(duel.snapshot().player1.snake[0]).toEqual(cell(4, 9));
  });

  it('ignores an illegal direction while running without queueing it', () => {
    const duel = makeDuel();
    duel.start();

    expect(duel.turn('player1', 'sideways' as Direction)).toBe(false);
    expect(duel.turn('player2', 'diagonal' as Direction)).toBe(false);
    expect(duel.step()).toBe('moved');
    const state = duel.snapshot();
    expect(state.player1.direction).toBe('right');
    expect(state.player2.direction).toBe('left');
    expect(state.player1.snake[0]).toEqual(cell(6, 10));
    expect(state.player2.snake[0]).toEqual(cell(13, 10));
  });
});

describe('SnakeDuel custom layouts', () => {
  it('derives up and right opening directions from the neck', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(5, 5), cell(5, 6), cell(5, 7)],
      initialPlayer2: [cell(10, 5), cell(9, 5), cell(8, 5)],
    });
    const opening = duel.snapshot();
    expect(opening.player1.direction).toBe('up');
    expect(opening.player2.direction).toBe('right');

    duel.start();
    expect(duel.step()).toBe('moved');
    const state = duel.snapshot();
    expect(state.player1.direction).toBe('up');
    expect(state.player1.snake[0]).toEqual(cell(5, 4));
    expect(state.player2.direction).toBe('right');
    expect(state.player2.snake[0]).toEqual(cell(11, 5));
  });

  it('derives down and left opening directions from the neck', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(5, 5), cell(5, 4), cell(5, 3)],
      initialPlayer2: [cell(10, 5), cell(11, 5), cell(12, 5)],
    });
    const opening = duel.snapshot();
    expect(opening.player1.direction).toBe('down');
    expect(opening.player2.direction).toBe('left');

    duel.start();
    expect(duel.step()).toBe('moved');
    const state = duel.snapshot();
    expect(state.player1.direction).toBe('down');
    expect(state.player1.snake[0]).toEqual(cell(5, 6));
    expect(state.player2.direction).toBe('left');
    expect(state.player2.snake[0]).toEqual(cell(9, 5));
  });
});

describe('SnakeDuel deaths and winners', () => {
  it('awards player2 the win when player1 hits a wall', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(18, 5), cell(17, 5), cell(16, 5)],
      initialPlayer2: [cell(8, 15), cell(8, 14), cell(8, 13)],
      initialDirections: { player1: 'right', player2: 'down' },
    });
    duel.start();

    expect(duel.step()).toBe('moved');
    expect(duel.snapshot().player1.snake[0]).toEqual(cell(19, 5));
    expect(duel.step()).toBe('finished');

    const state = duel.snapshot();
    expect(state.status).toBe('over');
    expect(state.winner).toBe('player2');
    expect(state.player1.alive).toBe(false);
    expect(state.player2.alive).toBe(true);
    expect(state.player1.snake[0]).toEqual(cell(19, 5));
    expect(state.player2.snake[0]).toEqual(cell(8, 17));
    expect(duel.step()).toBe('idle');
    expect(duel.turn('player2', 'left')).toBe(false);
  });

  it('lets the survivor eat and respawn food when the other snake dies on the same tick', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(18, 5), cell(17, 5), cell(16, 5)],
      initialPlayer2: [cell(8, 5), cell(7, 5), cell(6, 5)],
      initialDirections: { player1: 'right', player2: 'right' },
      initialFood: cell(10, 5),
      seed: 3,
    });
    duel.start();

    expect(duel.step()).toBe('moved');
    expect(duel.snapshot().player1.snake[0]).toEqual(cell(19, 5));
    expect(duel.snapshot().player2.snake[0]).toEqual(cell(9, 5));
    expect(duel.step()).toBe('finished');

    const state = duel.snapshot();
    expect(state.status).toBe('over');
    expect(state.winner).toBe('player2');
    expect(state.player1.alive).toBe(false);
    expect(state.player1.snake).toEqual([cell(19, 5), cell(18, 5), cell(17, 5)]);
    expect(state.player2.alive).toBe(true);
    expect(state.player2.snake).toEqual([
      cell(10, 5),
      cell(9, 5),
      cell(8, 5),
      cell(7, 5),
    ]);
    expect(state.player2.score).toBe(10);
    expect(state.stepMs).toBe(144);
    expect(state.food).not.toBeNull();
    expect(state.food).not.toEqual(cell(10, 5));
    expect(state.food).toEqual(expectedNextFood(3, state));
    expectFoodOffSnakes(state);
  });

  it('awards player1 the win when player2 hits a wall', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(8, 15), cell(8, 14), cell(8, 13)],
      initialPlayer2: [cell(1, 5), cell(2, 5), cell(3, 5)],
      initialDirections: { player1: 'down', player2: 'left' },
    });
    duel.start();

    expect(duel.step()).toBe('moved');
    expect(duel.snapshot().player2.snake[0]).toEqual(cell(0, 5));
    expect(duel.step()).toBe('finished');

    const state = duel.snapshot();
    expect(state.winner).toBe('player1');
    expect(state.player1.alive).toBe(true);
    expect(state.player2.alive).toBe(false);
    expect(state.player2.snake[0]).toEqual(cell(0, 5));
    expect(state.player1.snake[0]).toEqual(cell(8, 17));
  });

  it('kills player1 when its head runs into its own body', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(2, 2), cell(2, 3), cell(1, 3), cell(1, 2), cell(1, 1)],
      initialPlayer2: [cell(8, 8), cell(7, 8), cell(6, 8)],
      initialDirections: { player1: 'up', player2: 'right' },
    });
    duel.start();

    expect(duel.turn('player1', 'left')).toBe(true);
    expect(duel.step()).toBe('finished');
    const state = duel.snapshot();
    expect(state.winner).toBe('player2');
    expect(state.player1.alive).toBe(false);
    expect(state.player2.alive).toBe(true);
    expect(state.player1.snake[0]).toEqual(cell(2, 2));
    expect(state.player2.snake[0]).toEqual(cell(9, 8));
  });

  it('kills player2 when its head runs into its own body', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(5, 15), cell(5, 14), cell(5, 13)],
      initialPlayer2: [cell(17, 2), cell(17, 3), cell(18, 3), cell(18, 2), cell(18, 1)],
      initialDirections: { player1: 'down', player2: 'up' },
    });
    duel.start();

    expect(duel.turn('player2', 'right')).toBe(true);
    expect(duel.step()).toBe('finished');
    const state = duel.snapshot();
    expect(state.winner).toBe('player1');
    expect(state.player1.alive).toBe(true);
    expect(state.player2.alive).toBe(false);
    expect(state.player2.snake[0]).toEqual(cell(17, 2));
    expect(state.player1.snake[0]).toEqual(cell(5, 16));
  });

  it('kills a snake that enters the other snake body', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(5, 5), cell(4, 5), cell(3, 5)],
      initialPlayer2: [cell(6, 4), cell(6, 5), cell(6, 6)],
      initialDirections: { player1: 'right', player2: 'up' },
    });
    duel.start();

    expect(duel.step()).toBe('finished');
    const state = duel.snapshot();
    expect(state.winner).toBe('player2');
    expect(state.player1.alive).toBe(false);
    expect(state.player2.alive).toBe(true);
    expect(state.player1.snake[0]).toEqual(cell(5, 5));
    expect(state.player2.snake[0]).toEqual(cell(6, 3));
  });

  it('kills player2 when it enters player1 body', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(9, 4), cell(9, 5), cell(9, 6)],
      initialPlayer2: [cell(8, 5), cell(7, 5), cell(6, 5)],
      initialDirections: { player1: 'up', player2: 'right' },
    });
    duel.start();

    expect(duel.step()).toBe('finished');
    const state = duel.snapshot();
    expect(state.winner).toBe('player1');
    expect(state.player1.alive).toBe(true);
    expect(state.player2.alive).toBe(false);
    expect(state.player1.snake[0]).toEqual(cell(9, 3));
    expect(state.player2.snake[0]).toEqual(cell(8, 5));
  });
});

describe('SnakeDuel tail vacating', () => {
  it('lets a snake follow its own vacating tail when it does not eat', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(1, 1), cell(2, 1), cell(2, 2), cell(1, 2)],
      initialPlayer2: [cell(8, 8), cell(7, 8), cell(6, 8)],
      initialDirections: { player1: 'down', player2: 'right' },
    });
    duel.start();

    expect(duel.step()).toBe('moved');
    const state = duel.snapshot();
    expect(state.status).toBe('running');
    expect(state.winner).toBeNull();
    expect(state.player1.alive).toBe(true);
    expect(state.player1.snake).toEqual([
      cell(1, 2),
      cell(1, 1),
      cell(2, 1),
      cell(2, 2),
    ]);
    expect(state.player2.alive).toBe(true);
    expect(state.player2.snake).toEqual([cell(9, 8), cell(8, 8), cell(7, 8)]);
  });

  it('lets a snake enter the other snake tail when it vacates this tick', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(9, 5), cell(10, 5), cell(11, 5)],
      initialPlayer2: [cell(6, 5), cell(7, 5), cell(8, 5)],
      initialDirections: { player1: 'left', player2: 'left' },
    });
    duel.start();

    expect(duel.step()).toBe('moved');
    const state = duel.snapshot();
    expect(state.status).toBe('running');
    expect(state.winner).toBeNull();
    expect(state.player1.alive).toBe(true);
    expect(state.player1.snake).toEqual([cell(8, 5), cell(9, 5), cell(10, 5)]);
    expect(state.player2.alive).toBe(true);
    expect(state.player2.snake).toEqual([cell(5, 5), cell(6, 5), cell(7, 5)]);
  });

  it('kills player2 when it enters player1 tail while player1 grows', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(5, 5), cell(4, 5), cell(3, 5)],
      initialPlayer2: [cell(2, 5), cell(1, 5), cell(0, 5)],
      initialDirections: { player1: 'right', player2: 'right' },
      initialFood: cell(6, 5),
    });
    duel.start();

    expect(duel.step()).toBe('finished');
    const state = duel.snapshot();
    expect(state.status).toBe('over');
    expect(state.winner).toBe('player1');
    expect(state.player1.alive).toBe(true);
    expect(state.player1.snake).toEqual([
      cell(6, 5),
      cell(5, 5),
      cell(4, 5),
      cell(3, 5),
    ]);
    expect(state.player2.alive).toBe(false);
    expect(state.player2.snake).toEqual([cell(2, 5), cell(1, 5), cell(0, 5)]);
    expect(state.player1.score).toBe(10);
    expect(state.stepMs).toBe(144);
    expectFoodOffSnakes(state);
  });

  it('kills a snake that enters the other tail when the other snake grows', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(9, 5), cell(10, 5), cell(11, 5)],
      initialPlayer2: [cell(6, 5), cell(7, 5), cell(8, 5)],
      initialDirections: { player1: 'left', player2: 'left' },
      initialFood: cell(5, 5),
    });
    duel.start();

    expect(duel.step()).toBe('finished');
    const state = duel.snapshot();
    expect(state.status).toBe('over');
    expect(state.winner).toBe('player2');
    expect(state.player1.alive).toBe(false);
    expect(state.player1.snake).toEqual([cell(9, 5), cell(10, 5), cell(11, 5)]);
    expect(state.player2.alive).toBe(true);
    expect(state.player2.snake).toEqual([
      cell(5, 5),
      cell(6, 5),
      cell(7, 5),
      cell(8, 5),
    ]);
    expect(state.player2.score).toBe(10);
    expect(state.stepMs).toBe(144);
    expectFoodOffSnakes(state);
  });

  it('ends in a draw when a snake enters a tail that stays because the other snake dies', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(4, 5), cell(5, 5), cell(6, 5)],
      initialPlayer2: [cell(1, 5), cell(2, 5), cell(3, 5)],
      initialDirections: { player1: 'left', player2: 'left' },
    });
    duel.start();

    expect(duel.step()).toBe('moved');
    expect(duel.snapshot().player1.snake[0]).toEqual(cell(3, 5));
    expect(duel.snapshot().player2.snake[0]).toEqual(cell(0, 5));
    expect(duel.step()).toBe('finished');
    const state = duel.snapshot();
    expect(state.status).toBe('over');
    expect(state.winner).toBe('draw');
    expect(state.player1.alive).toBe(false);
    expect(state.player2.alive).toBe(false);
    expect(state.player1.snake[0]).toEqual(cell(3, 5));
    expect(state.player2.snake[0]).toEqual(cell(0, 5));
  });

  it('ends in a draw when player1 dies and player2 enters its stationary tail', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(1, 5), cell(2, 5), cell(3, 5)],
      initialPlayer2: [cell(4, 5), cell(5, 5), cell(6, 5)],
      initialDirections: { player1: 'left', player2: 'left' },
    });
    duel.start();

    expect(duel.step()).toBe('moved');
    expect(duel.snapshot().player1.snake[0]).toEqual(cell(0, 5));
    expect(duel.snapshot().player2.snake[0]).toEqual(cell(3, 5));
    expect(duel.step()).toBe('finished');
    const state = duel.snapshot();
    expect(state.status).toBe('over');
    expect(state.winner).toBe('draw');
    expect(state.player1.alive).toBe(false);
    expect(state.player2.alive).toBe(false);
    expect(state.player1.snake[0]).toEqual(cell(0, 5));
    expect(state.player2.snake[0]).toEqual(cell(3, 5));
  });
});

describe('SnakeDuel simultaneous deaths', () => {
  it('ends in a draw when both heads claim the same empty cell', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(5, 5), cell(4, 5), cell(3, 5)],
      initialPlayer2: [cell(7, 5), cell(8, 5), cell(9, 5)],
      initialDirections: { player1: 'right', player2: 'left' },
    });
    duel.start();

    expect(duel.step()).toBe('finished');
    const state = duel.snapshot();
    expect(state.status).toBe('over');
    expect(state.winner).toBe('draw');
    expect(state.player1.alive).toBe(false);
    expect(state.player2.alive).toBe(false);
    expect(state.player1.snake[0]).toEqual(cell(5, 5));
    expect(state.player2.snake[0]).toEqual(cell(7, 5));
    expect(state.stepMs).toBe(150);
  });

  it('ends in a draw when the snakes swap heads', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(5, 5), cell(4, 5), cell(3, 5)],
      initialPlayer2: [cell(6, 5), cell(7, 5), cell(8, 5)],
      initialDirections: { player1: 'right', player2: 'left' },
    });
    duel.start();

    expect(duel.step()).toBe('finished');
    const state = duel.snapshot();
    expect(state.winner).toBe('draw');
    expect(state.player1.alive).toBe(false);
    expect(state.player2.alive).toBe(false);
    expect(state.player1.snake[0]).toEqual(cell(5, 5));
    expect(state.player2.snake[0]).toEqual(cell(6, 5));
  });

  it('ends in a draw when both heads reach the same fruit without scoring', () => {
    const duel = makeDuel({
      initialPlayer1: [cell(5, 5), cell(4, 5), cell(3, 5)],
      initialPlayer2: [cell(7, 5), cell(8, 5), cell(9, 5)],
      initialDirections: { player1: 'right', player2: 'left' },
      initialFood: cell(6, 5),
    });
    duel.start();

    expect(duel.step()).toBe('finished');
    const state = duel.snapshot();
    expect(state.winner).toBe('draw');
    expect(state.player1.alive).toBe(false);
    expect(state.player2.alive).toBe(false);
    expect(state.player1.score).toBe(0);
    expect(state.player2.score).toBe(0);
    expect(state.player1.snake).toHaveLength(3);
    expect(state.player2.snake).toHaveLength(3);
    expect(state.food).toEqual(cell(6, 5));
    expect(state.stepMs).toBe(150);
  });
});

describe('SnakeDuel food and shared speed', () => {
  it('grows and scores player1, then spawns the seeded next fruit off both snakes', () => {
    const seed = 2024;
    const duel = new SnakeDuel({ seed, initialFood: cell(6, 10) });
    duel.start();

    expect(duel.step()).toBe('ate');
    const state = duel.snapshot();
    expect(state.player1.snake).toEqual([
      cell(6, 10),
      cell(5, 10),
      cell(4, 10),
      cell(3, 10),
    ]);
    expect(state.player1.score).toBe(10);
    expect(state.player2.snake).toEqual([cell(13, 10), cell(14, 10), cell(15, 10)]);
    expect(state.player2.score).toBe(0);
    expect(state.stepMs).toBe(144);
    expect(state.status).toBe('running');
    expect(state.winner).toBeNull();
    expect(state.food).toEqual(expectedNextFood(seed, state));
    expect(state.food).not.toEqual(cell(6, 10));
    expectFoodOffSnakes(state);
  });

  it('grows and scores player2 when player2 eats', () => {
    const seed = 31;
    const duel = new SnakeDuel({ seed, initialFood: cell(13, 10) });
    duel.start();

    expect(duel.step()).toBe('ate');
    const state = duel.snapshot();
    expect(state.player1.snake).toEqual([cell(6, 10), cell(5, 10), cell(4, 10)]);
    expect(state.player1.score).toBe(0);
    expect(state.player2.snake).toEqual([
      cell(13, 10),
      cell(14, 10),
      cell(15, 10),
      cell(16, 10),
    ]);
    expect(state.player2.score).toBe(10);
    expect(state.stepMs).toBe(144);
    expect(state.food).toEqual(expectedNextFood(seed, state));
    expectFoodOffSnakes(state);
  });

  it('speeds the shared tick from 150 ms by 6 ms per fruit down to 70 ms', () => {
    const cycle = [cell(17, 17), cell(18, 17), cell(18, 18), cell(17, 18)];
    const turns: readonly Direction[] = ['right', 'down', 'left', 'up'];
    let roll = 0;
    const duel = new SnakeDuel({
      rng: () => roll,
      initialPlayer1: [cell(2, 10), cell(1, 10), cell(0, 10)],
      initialPlayer2: [cell(17, 17), cell(17, 18), cell(18, 18)],
      initialDirections: { player1: 'right', player2: 'up' },
      initialFood: cell(3, 10),
    });
    duel.start();

    for (let tick = 1; tick <= 15; tick += 1) {
      expect(duel.turn('player2', at(turns, tick - 1))).toBe(true);

      const p1PostBody: Cell[] = [];
      for (let x = 2 + tick; x >= 0; x -= 1) {
        p1PostBody.push(cell(x, 10));
      }
      const p2PostBody = [
        at(cycle, tick),
        at(cycle, tick - 1),
        at(cycle, tick - 2),
      ];
      const occupied = new Set(
        [...p1PostBody, ...p2PostBody].map((c) => `${c.x},${c.y}`),
      );
      const free: Cell[] = [];
      for (let y = 0; y < 20; y += 1) {
        for (let x = 0; x < 20; x += 1) {
          if (!occupied.has(`${x},${y}`)) {
            free.push(cell(x, y));
          }
        }
      }
      const nextFood = cell(3 + tick, 10);
      const index = free.findIndex((c) => c.x === nextFood.x && c.y === nextFood.y);
      expect(index).toBeGreaterThanOrEqual(0);
      roll = (index + 0.5) / free.length;

      expect(duel.step()).toBe('ate');
      const state = duel.snapshot();
      expect(state.player1.snake).toHaveLength(3 + tick);
      expect(state.player1.snake[0]).toEqual(cell(2 + tick, 10));
      expect(state.player1.score).toBe(tick * 10);
      expect(state.player2.score).toBe(0);
      expect(state.player2.snake).toEqual(p2PostBody);
      expect(state.food).toEqual(nextFood);
      expect(state.stepMs).toBe(
        Math.max(
          DEFAULT_SNAKE_CONFIG.minStepMs,
          DEFAULT_SNAKE_CONFIG.initialStepMs - tick * DEFAULT_SNAKE_CONFIG.speedUpMs,
        ),
      );
      expectFoodOffSnakes(state);
    }
    expect(duel.snapshot().stepMs).toBe(70);
  });

  it('sets food to null and keeps running when an eat fills the board', () => {
    const duel = makeDuel({
      width: 4,
      height: 4,
      initialLength: 2,
      initialPlayer1: [
        cell(2, 3),
        cell(1, 3),
        cell(0, 3),
        cell(0, 2),
        cell(1, 2),
        cell(2, 2),
        cell(3, 2),
        cell(3, 1),
        cell(2, 1),
        cell(2, 0),
        cell(3, 0),
      ],
      initialPlayer2: [cell(0, 0), cell(1, 0), cell(1, 1), cell(0, 1)],
      initialDirections: { player1: 'right', player2: 'down' },
      initialFood: cell(3, 3),
    });
    duel.start();

    expect(duel.step()).toBe('ate');
    const state = duel.snapshot();
    expect(state.status).toBe('running');
    expect(state.winner).toBeNull();
    expect(state.food).toBeNull();
    expect(state.player1.score).toBe(10);
    expect(state.player1.snake).toEqual([
      cell(3, 3),
      cell(2, 3),
      cell(1, 3),
      cell(0, 3),
      cell(0, 2),
      cell(1, 2),
      cell(2, 2),
      cell(3, 2),
      cell(3, 1),
      cell(2, 1),
      cell(2, 0),
      cell(3, 0),
    ]);
    expect(state.player2.snake).toEqual([
      cell(0, 1),
      cell(0, 0),
      cell(1, 0),
      cell(1, 1),
    ]);
    const allCells = new Set(
      [...state.player1.snake, ...state.player2.snake].map((c) => `${c.x},${c.y}`),
    );
    expect(allCells.size).toBe(16);
  });

  it('never spawns food on either snake across seeds and extreme RNG rolls', () => {
    for (let seed = 0; seed < 64; seed += 1) {
      const opening = new SnakeDuel({ seed });
      expect(opening.snapshot().food).not.toBeNull();
      expectFoodOffSnakes(opening.snapshot());

      const eating = new SnakeDuel({ seed, initialFood: cell(6, 10) });
      eating.start();
      expect(eating.step()).toBe('ate');
      expectFoodOffSnakes(eating.snapshot());
    }

    for (const value of [0, 1, -5, 5]) {
      const duel = new SnakeDuel({ rng: () => value, initialFood: cell(6, 10) });
      duel.start();
      expect(duel.step()).toBe('ate');
      expect(duel.snapshot().food).not.toBeNull();
      expectFoodOffSnakes(duel.snapshot());
    }
  });
});

describe('SnakeDuel determinism and reset', () => {
  it('produces field-for-field identical snapshots for the same seed and inputs', () => {
    const turnsByTick: ReadonlyArray<ReadonlyArray<readonly [DuelPlayer, Direction]>> = [
      [
        ['player1', 'up'],
        ['player2', 'down'],
      ],
      [],
      [
        ['player1', 'left'],
        ['player2', 'right'],
      ],
      [],
      [
        ['player1', 'down'],
        ['player2', 'up'],
      ],
      [],
      [
        ['player1', 'right'],
        ['player2', 'left'],
      ],
      [],
    ];

    const run = (seed: number): SnakeDuelSnapshot[] => {
      const duel = new SnakeDuel({ seed });
      duel.start();
      const snapshots = [duel.snapshot()];
      for (const turns of turnsByTick) {
        for (const [player, direction] of turns) {
          expect(duel.turn(player, direction)).toBe(true);
        }
        expect(duel.step()).not.toBe('idle');
        snapshots.push(duel.snapshot());
      }
      return snapshots;
    };

    const first = run(77);
    const second = run(77);
    expect(second).toEqual(first);
    expect(second.map((snapshot) => JSON.stringify(snapshot))).toEqual(
      first.map((snapshot) => JSON.stringify(snapshot)),
    );
    for (const snapshot of first) {
      expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
      expectFoodOffSnakes(snapshot);
    }
  });

  it('restores the exact seeded opening with reset(seed)', () => {
    const fresh = new SnakeDuel({ seed: 99 });
    const opening = fresh.snapshot();

    const duel = new SnakeDuel({ seed: 99 });
    duel.start();
    duel.turn('player1', 'up');
    duel.step();
    expect(duel.snapshot()).not.toEqual(opening);

    duel.reset(99);
    expect(duel.currentStatus).toBe('ready');
    expect(duel.snapshot()).toEqual(opening);
    expect(duel.step()).toBe('idle');
  });

  it('keeps advancing the current RNG stream when reset() has no seed', () => {
    const seed = 99;
    const duel = new SnakeDuel({ seed });
    const opening = duel.snapshot();
    const rng = createSeededRng(seed);
    const firstRoll = rng();
    const secondRoll = rng();
    expect(opening.food).toEqual(expectedFoodForRoll(firstRoll, opening));
    const nextOpeningFood = expectedFoodForRoll(secondRoll, opening);
    expect(nextOpeningFood).not.toEqual(opening.food);

    duel.start();
    duel.turn('player1', 'up');
    duel.reset();
    const afterReset = duel.snapshot();
    expect(afterReset.status).toBe('ready');
    expect(afterReset.player1).toEqual(opening.player1);
    expect(afterReset.player2).toEqual(opening.player2);
    expect(afterReset.food).toEqual(nextOpeningFood);
    expect(afterReset.food).not.toEqual(opening.food);
  });
});

describe('SnakeDuel validation', () => {
  it('rejects invalid configs, overlapping layouts and food on a snake', () => {
    expect(() => new SnakeDuel({ width: 3 })).toThrow(/at least 4x4/);
    expect(() => new SnakeDuel({ initialLength: 1 })).toThrow(/at least 2/);
    expect(() => new SnakeDuel({ minStepMs: 200 })).toThrow(/step timing/);
    expect(
      () =>
        new SnakeDuel({
          initialPlayer2: [cell(4, 10), cell(5, 10), cell(6, 10)],
          initialDirections: { player2: 'right' },
        }),
    ).toThrow(/same cell/);
    expect(() => new SnakeDuel({ initialFood: cell(5, 10) })).toThrow(/food/i);
    expect(
      () =>
        new SnakeDuel({
          initialPlayer1: [cell(5, 5), cell(6, 5), cell(7, 5)],
          initialDirections: { player1: 'right' },
        }),
    ).toThrow(/points into the snake/);
    expect(
      () =>
        new SnakeDuel({
          initialDirections: { player1: 'sideways' as Direction },
        }),
    ).toThrow(/valid direction/);
  });

  it('rejects narrow boards whose default mirrored layout would overlap', () => {
    expect(
      () => new SnakeDuel({ width: 4, height: 4, initialLength: 3, seed: 1 }),
    ).toThrow(/at least twice the initial snake length/);
  });

  it('accepts the minimum width where both default layouts fit side by side', () => {
    const fitted = new SnakeDuel({ width: 6, height: 4, initialLength: 3, seed: 1 });
    const opening = fitted.snapshot();
    expect(opening.player1.snake).toEqual([cell(2, 2), cell(1, 2), cell(0, 2)]);
    expect(opening.player2.snake).toEqual([cell(3, 2), cell(4, 2), cell(5, 2)]);
    expectFoodOffSnakes(opening);
  });

  it('accepts a narrow board when both starting layouts are supplied', () => {
    const duel = new SnakeDuel({
      width: 5,
      height: 4,
      initialLength: 3,
      seed: 1,
      initialPlayer1: [cell(1, 2), cell(1, 1), cell(1, 0)],
      initialPlayer2: [cell(3, 2), cell(3, 1), cell(3, 0)],
    });
    const opening = duel.snapshot();
    expect(opening.player1.snake).toEqual([cell(1, 2), cell(1, 1), cell(1, 0)]);
    expect(opening.player2.snake).toEqual([cell(3, 2), cell(3, 1), cell(3, 0)]);
    expect(opening.player1.direction).toBe('down');
    expect(opening.player2.direction).toBe('down');
    expectFoodOffSnakes(opening);
  });

  it('accepts a narrow board when one default layout fits beside a custom layout', () => {
    const duel = new SnakeDuel({
      width: 5,
      height: 4,
      initialLength: 3,
      seed: 1,
      initialPlayer1: [cell(2, 1), cell(1, 1), cell(0, 1)],
    });
    const opening = duel.snapshot();
    expect(opening.player1.snake).toEqual([cell(2, 1), cell(1, 1), cell(0, 1)]);
    expect(opening.player2.snake).toEqual([cell(2, 2), cell(3, 2), cell(4, 2)]);
    expect(opening.player1.direction).toBe('right');
    expect(opening.player2.direction).toBe('left');
    expectFoodOffSnakes(opening);
  });

  it('rejects malformed custom layouts: bounds, duplicates, gaps and short paths', () => {
    expect(
      () =>
        new SnakeDuel({
          initialPlayer1: [cell(20, 5), cell(19, 5), cell(18, 5)],
        }),
    ).toThrow(/out of bounds/);
    expect(
      () =>
        new SnakeDuel({
          initialPlayer1: [cell(5, 5), cell(4, 5), cell(4, 5)],
        }),
    ).toThrow(/duplicate cells/);
    expect(
      () =>
        new SnakeDuel({
          initialPlayer1: [cell(5, 5), cell(4, 5), cell(2, 5)],
          initialDirections: { player1: 'right' },
        }),
    ).toThrow(/contiguous path/);
    expect(
      () =>
        new SnakeDuel({
          initialPlayer1: [cell(5, 5)],
          initialDirections: { player1: 'right' },
        }),
    ).toThrow(/at least two cells/);
  });

  it('rejects an initial direction that points off the board', () => {
    expect(
      () =>
        new SnakeDuel({
          initialPlayer1: [cell(0, 5), cell(1, 5), cell(2, 5)],
          initialDirections: { player1: 'left' },
        }),
    ).toThrow(/points off the board/);
  });
});
