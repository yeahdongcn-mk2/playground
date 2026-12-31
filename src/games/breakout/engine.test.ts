import { describe, expect, it } from 'vitest';
import {
  ballSpeedForLevel,
  BRICK_COLOR_TIERS,
  brickColorTierForRow,
  brickRowsForLevel,
  BreakoutEngine,
  createLevelBricks,
  createSeededRng,
  DEFAULT_BREAKOUT_CONFIG,
  FIXED_STEP_MS,
  validateBreakoutEngineSnapshot,
  type BreakoutConfig,
  type BreakoutEngineOptions,
  type Brick,
} from './engine';
import { applyBreakoutDifficulty } from './difficulty';

const WIDTH = DEFAULT_BREAKOUT_CONFIG.width;
const HEIGHT = DEFAULT_BREAKOUT_CONFIG.height;
const PADDLE_TOP = HEIGHT - DEFAULT_BREAKOUT_CONFIG.paddleBottomMargin -
  DEFAULT_BREAKOUT_CONFIG.paddleHeight;
const PADDLE_HALF = DEFAULT_BREAKOUT_CONFIG.paddleWidth / 2;
const RADIUS = DEFAULT_BREAKOUT_CONFIG.ballRadius;
const BALL_SPEED = DEFAULT_BREAKOUT_CONFIG.ballSpeed;

function makeEngine(options: BreakoutEngineOptions = {}): BreakoutEngine {
  return new BreakoutEngine({ rng: createSeededRng(1), ...options });
}

function brickAt(bricks: readonly Brick[], index = 0): Brick {
  const brick = bricks[index];
  if (!brick) {
    throw new Error(`Expected a brick at index ${index}.`);
  }
  return brick;
}

/** Aim a still ball at the bottom edge of one brick from directly below it. */
function ballUnderBrick(brick: Brick): {
  x: number;
  y: number;
  vx: number;
  vy: number;
} {
  return {
    x: brick.x + brick.width / 2,
    y: brick.y + brick.height + RADIUS - 1,
    vx: 0,
    vy: -200,
  };
}

/**
 * Serve and keep the paddle on the opposite half from the ball until it falls
 * past the bottom. Returns true when exactly one life was lost.
 */
function forceMiss(engine: BreakoutEngine): boolean {
  const lives = engine.state.lives;
  engine.setPaddleDirection(0);
  engine.movePaddleTo(WIDTH - PADDLE_HALF);
  if (!engine.start()) {
    return false;
  }

  let elapsed = 0;
  while (engine.state.lives === lives && elapsed < 60_000) {
    const ballX = engine.state.ball.x;
    engine.movePaddleTo(ballX < WIDTH / 2 ? WIDTH - PADDLE_HALF : PADDLE_HALF);
    engine.update(50);
    elapsed += 50;
  }
  return engine.state.lives === lives - 1;
}

describe('paddle movement', () => {
  it('moves at the configured speed and keeps the ball on top while ready', () => {
    const engine = makeEngine();
    const startX = engine.state.paddle.x;

    engine.setPaddleDirection(1);
    engine.step();

    const expectedStep = DEFAULT_BREAKOUT_CONFIG.paddleSpeed * (FIXED_STEP_MS / 1000);
    expect(engine.state.paddle.x - startX).toBeCloseTo(expectedStep, 6);
    expect(engine.state.ball.x).toBeCloseTo(engine.state.paddle.x, 6);
    expect(engine.state.ball.y).toBeCloseTo(PADDLE_TOP - RADIUS, 6);
    expect(engine.state.ball.attached).toBe(true);
    expect(engine.state.status).toBe('ready');
  });

  it('clamps the paddle centre to both walls while moving', () => {
    const engine = makeEngine();

    engine.setPaddleDirection(1);
    for (let step = 0; step < 300; step += 1) {
      engine.step();
    }
    expect(engine.state.paddle.x).toBeCloseTo(WIDTH - PADDLE_HALF, 6);

    engine.setPaddleDirection(-1);
    for (let step = 0; step < 300; step += 1) {
      engine.step();
    }
    expect(engine.state.paddle.x).toBeCloseTo(PADDLE_HALF, 6);
  });

  it('clamps immediate and touch-style paddle moves', () => {
    const engine = makeEngine();

    engine.movePaddleTo(-100);
    expect(engine.state.paddle.x).toBe(PADDLE_HALF);
    expect(engine.state.ball.x).toBe(PADDLE_HALF);
    engine.movePaddleTo(WIDTH + 100);
    expect(engine.state.paddle.x).toBe(WIDTH - PADDLE_HALF);
    expect(engine.state.ball.x).toBe(WIDTH - PADDLE_HALF);
    engine.movePaddle(-1_000);
    expect(engine.state.paddle.x).toBe(PADDLE_HALF);
    engine.movePaddle(1_000);
    expect(engine.state.paddle.x).toBe(WIDTH - PADDLE_HALF);
    engine.movePaddle(Number.NaN);
    expect(engine.state.paddle.x).toBe(WIDTH - PADDLE_HALF);
  });

  it('rejects an unknown paddle direction at runtime', () => {
    const engine = makeEngine();
    expect(() => {
      engine.setPaddleDirection(2 as -1 | 0 | 1);
    }).toThrow(RangeError);
  });
});

describe('ball collisions', () => {
  it('bounces off the left, right and top walls while preserving speed', () => {
    const left = makeEngine({
      initialBall: { x: RADIUS, y: 300, vx: -120, vy: 0 },
    });
    left.step();
    expect(left.state.ball.x).toBeCloseTo(RADIUS, 6);
    expect(left.state.ball.vx).toBeGreaterThan(0);
    expect(Math.hypot(left.state.ball.vx, left.state.ball.vy)).toBeCloseTo(120, 6);

    const right = makeEngine({
      initialBall: { x: WIDTH - RADIUS, y: 300, vx: 120, vy: 0 },
    });
    right.step();
    expect(right.state.ball.x).toBeCloseTo(WIDTH - RADIUS, 6);
    expect(right.state.ball.vx).toBeLessThan(0);
    expect(Math.hypot(right.state.ball.vx, right.state.ball.vy)).toBeCloseTo(120, 6);

    const top = makeEngine({
      initialBall: { x: WIDTH / 2, y: RADIUS, vx: 0, vy: -120 },
    });
    top.step();
    expect(top.state.ball.y).toBeCloseTo(RADIUS, 6);
    expect(top.state.ball.vy).toBeGreaterThan(0);
    expect(Math.hypot(top.state.ball.vx, top.state.ball.vy)).toBeCloseTo(120, 6);

    const awayFromLeft = makeEngine({
      initialBall: { x: RADIUS, y: 300, vx: 120, vy: 0 },
    });
    awayFromLeft.step();
    expect(awayFromLeft.state.ball.vx).toBeCloseTo(120, 6);

    const awayFromTop = makeEngine({
      initialBall: { x: WIDTH / 2, y: RADIUS, vx: 0, vy: 120 },
    });
    awayFromTop.step();
    expect(awayFromTop.state.ball.vy).toBeCloseTo(120, 6);
  });

  it('uses the paddle hit offset to choose the rebound angle', () => {
    const hit = (x: number) => {
      const engine = makeEngine({
        initialBall: {
          x,
          y: PADDLE_TOP - RADIUS - 0.5,
          vx: 0,
          vy: 120,
        },
      });
      engine.step();
      return engine.state.ball;
    };

    const centre = hit(WIDTH / 2);
    expect(centre.vx).toBeCloseTo(0, 6);
    expect(centre.vy).toBeCloseTo(-BALL_SPEED, 6);

    const left = hit(WIDTH / 2 - PADDLE_HALF / 2);
    const leftAngle = (Math.atan2(left.vx, -left.vy) * 180) / Math.PI;
    expect(left.vx).toBeLessThan(0);
    expect(leftAngle).toBeCloseTo(
      -DEFAULT_BREAKOUT_CONFIG.maxBounceAngleDegrees / 2,
      5,
    );

    const right = hit(WIDTH / 2 + PADDLE_HALF / 2);
    const rightAngle = (Math.atan2(right.vx, -right.vy) * 180) / Math.PI;
    expect(right.vx).toBeGreaterThan(0);
    expect(rightAngle).toBeCloseTo(
      DEFAULT_BREAKOUT_CONFIG.maxBounceAngleDegrees / 2,
      5,
    );

    for (const ball of [centre, left, right]) {
      expect(Math.hypot(ball.vx, ball.vy)).toBeCloseTo(BALL_SPEED, 6);
      expect(ball.vy).toBeLessThan(0);
    }

    const edge = hit(WIDTH / 2 + PADDLE_HALF + 2);
    const edgeAngle = (Math.atan2(edge.vx, -edge.vy) * 180) / Math.PI;
    expect(edge.vx).toBeGreaterThan(0);
    expect(edgeAngle).toBeCloseTo(
      DEFAULT_BREAKOUT_CONFIG.maxBounceAngleDegrees,
      5,
    );
    expect(Math.hypot(edge.vx, edge.vy)).toBeCloseTo(BALL_SPEED, 6);
  });

  it('reports paddleHit on a top-face bounce and stays false on ordinary steps', () => {
    const hit = makeEngine({
      initialBall: {
        x: WIDTH / 2,
        y: PADDLE_TOP - RADIUS - 0.5,
        vx: 0,
        vy: 120,
      },
    });
    const hitStep = hit.step();
    expect(hitStep.paddleHit).toBe(true);
    expect(hit.state.ball.vy).toBeLessThan(0);

    const ordinary = makeEngine({
      initialBall: { x: 200, y: 300, vx: 120, vy: -240 },
    });
    const ordinaryStep = ordinary.step();
    expect(ordinaryStep.paddleHit).toBe(false);
    expect(ordinary.update(2 * FIXED_STEP_MS).paddleHit).toBe(false);
  });

  it('does not save a ball whose centre has already passed the paddle', () => {
    const paddleBottom = PADDLE_TOP + DEFAULT_BREAKOUT_CONFIG.paddleHeight;
    const engine = makeEngine({
      initialBall: {
        x: WIDTH / 2,
        y: paddleBottom + 2,
        vx: 0,
        vy: 100,
      },
    });

    const result = engine.step();
    expect(result.paddleHit).toBe(false);
    expect(engine.state.ball.vy).toBeGreaterThan(0);
    expect(engine.state.ball.y).toBeGreaterThan(paddleBottom);
    expect(engine.state.ball.attached).toBe(false);
  });

  it('nudges a side graze out instead of teleporting it onto the paddle top', () => {
    const paddleLeft = WIDTH / 2 - PADDLE_HALF;
    const engine = makeEngine({
      initialBall: {
        x: paddleLeft - RADIUS + 1,
        y: PADDLE_TOP + 4,
        vx: 100,
        vy: 100,
      },
    });

    const result = engine.step();
    expect(result.paddleHit).toBe(true);
    expect(engine.state.ball.y).toBeGreaterThan(PADDLE_TOP);
    expect(engine.state.ball.vy).toBeGreaterThan(0);
    expect(engine.state.ball.vx).toBeLessThan(0);
  });

  it('nudges a right-side graze out to the right of the paddle', () => {
    const paddleRight = WIDTH / 2 + PADDLE_HALF;
    const engine = makeEngine({
      initialBall: {
        x: paddleRight + RADIUS - 1,
        y: PADDLE_TOP + 4,
        vx: -100,
        vy: 100,
      },
    });

    const result = engine.step();
    expect(result.paddleHit).toBe(true);
    expect(engine.state.ball.x).toBeCloseTo(paddleRight + RADIUS, 6);
    expect(engine.state.ball.y).toBeGreaterThan(PADDLE_TOP);
    expect(engine.state.ball.vx).toBeGreaterThan(0);
    expect(engine.state.ball.vy).toBeGreaterThan(0);
  });

  it('removes a brick, scores it and rebounds away from the brick', () => {
    const brick = brickAt(createLevelBricks(1));
    const engine = makeEngine({
      initialBricks: [
        { row: 0, col: 0 },
        { row: 0, col: 9 },
      ],
      initialBall: ballUnderBrick(brick),
    });

    expect(engine.state.bricks).toHaveLength(2);
    const update = engine.update(20);

    expect(update.destroyedBricks).toHaveLength(1);
    expect(update.destroyedBricks[0]?.id).toBe(0);
    expect(update.scoreGained).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick);
    expect(engine.state.score).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick);
    expect(engine.state.bricks).toHaveLength(1);
    expect(engine.state.bricks[0]?.id).toBe(1);
    expect(engine.state.ball.vy).toBeGreaterThan(0);
    expect(Math.hypot(engine.state.ball.vx, engine.state.ball.vy)).toBeCloseTo(200, 6);
    expect(engine.state.status).toBe('running');
    expect(update.gameOver).toBe(false);
  });

  it('handles custom brick points and colour tiers', () => {
    const brick = brickAt(createLevelBricks(1));
    const engine = makeEngine({
      initialBricks: [
        { row: 0, col: 0, colorTier: 99, points: 42 },
        { row: 0, col: 9 },
      ],
      initialBall: ballUnderBrick(brick),
    });

    expect(engine.state.bricks[0]?.colorTier).toBe(BRICK_COLOR_TIERS - 1);
    expect(engine.state.bricks[0]?.points).toBe(42);

    const update = engine.update(20);
    expect(update.scoreGained).toBe(42);
    expect(engine.state.score).toBe(42);
  });

  it('only resolves one brick per fixed step', () => {
    const brick = brickAt(createLevelBricks(1));
    const engine = makeEngine({
      initialBricks: [
        { row: 0, col: 0 },
        { row: 0, col: 1 },
      ],
      // Sit in the gap between both bricks so both are in collision range.
      initialBall: {
        ...ballUnderBrick(brick),
        x: brick.x + brick.width + DEFAULT_BREAKOUT_CONFIG.brickGap / 2,
      },
    });
    const step = engine.step();
    expect(step.destroyedBricks).toHaveLength(1);
    expect(engine.state.bricks).toHaveLength(1);
  });

  it('accumulates the score when consecutive steps destroy bricks', () => {
    const brick = brickAt(createLevelBricks(1));
    const engine = makeEngine({
      initialBricks: [
        { row: 0, col: 0 },
        { row: 0, col: 1 },
      ],
      // Sit in the gap between both bricks so each step finds another brick.
      initialBall: {
        ...ballUnderBrick(brick),
        x: brick.x + brick.width + DEFAULT_BREAKOUT_CONFIG.brickGap / 2,
      },
    });

    const first = engine.step();
    expect(first.destroyedBricks).toHaveLength(1);
    expect(engine.state.score).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick);

    const second = engine.step();
    expect(second.destroyedBricks).toHaveLength(1);
    expect(engine.state.bricks).toHaveLength(0);
    expect(first.destroyedBricks[0]?.id).not.toBe(second.destroyedBricks[0]?.id);
    expect(first.scoreGained + second.scoreGained).toBe(
      DEFAULT_BREAKOUT_CONFIG.scorePerBrick * 2,
    );
    expect(engine.state.score).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick * 2);
  });

  it('sums scoreGained across fixed steps inside one update', () => {
    const brick = brickAt(createLevelBricks(1));
    const engine = makeEngine({
      initialBricks: [
        { row: 0, col: 0 },
        { row: 0, col: 1 },
      ],
      initialBall: {
        ...ballUnderBrick(brick),
        x: brick.x + brick.width + DEFAULT_BREAKOUT_CONFIG.brickGap / 2,
      },
    });

    const update = engine.update(20);
    expect(update.steps).toBe(2);
    expect(update.destroyedBricks).toHaveLength(2);
    expect(update.scoreGained).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick * 2);
    expect(engine.state.score).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick * 2);
  });

  it('rebounds off a brick side and removes it', () => {
    const brick = brickAt(createLevelBricks(1));
    const engine = makeEngine({
      initialBricks: [
        { row: 0, col: 0 },
        { row: 0, col: 9 },
      ],
      initialBall: {
        x: brick.x - RADIUS + 1,
        y: brick.y + brick.height / 2,
        vx: 200,
        vy: 0,
      },
    });

    const step = engine.step();
    expect(step.destroyedBricks).toHaveLength(1);
    expect(engine.state.ball.vx).toBeLessThan(0);
    expect(Math.hypot(engine.state.ball.vx, engine.state.ball.vy)).toBeCloseTo(200, 6);
    expect(engine.state.bricks).toHaveLength(1);
  });

  it('rebounds off a brick right side and removes it', () => {
    const brick = brickAt(createLevelBricks(1));
    const engine = makeEngine({
      initialBricks: [
        { row: 0, col: 0 },
        { row: 0, col: 1 },
      ],
      initialBall: {
        x: brick.x + brick.width + RADIUS - 1,
        y: brick.y + brick.height / 2,
        vx: -200,
        vy: 0,
      },
    });

    const step = engine.step();
    expect(step.destroyedBricks).toHaveLength(1);
    expect(engine.state.ball.vx).toBeGreaterThan(0);
    expect(Math.hypot(engine.state.ball.vx, engine.state.ball.vy)).toBeCloseTo(200, 6);
    expect(engine.state.bricks).toHaveLength(1);
  });

  it('rebounds off a brick top and removes it', () => {
    const brick = brickAt(createLevelBricks(1));
    const engine = makeEngine({
      initialBricks: [
        { row: 0, col: 0 },
        { row: 0, col: 9 },
      ],
      initialBall: {
        x: brick.x + brick.width / 2,
        y: brick.y - RADIUS + 1,
        vx: 0,
        vy: 200,
      },
    });

    const step = engine.step();
    expect(step.destroyedBricks).toHaveLength(1);
    expect(engine.state.ball.vy).toBeLessThan(0);
    expect(Math.hypot(engine.state.ball.vx, engine.state.ball.vy)).toBeCloseTo(200, 6);
    expect(engine.state.bricks).toHaveLength(1);
  });
});

describe('lives and game over', () => {
  it('loses one life when the ball falls past the bottom', () => {
    const engine = makeEngine({
      initialBall: { x: WIDTH / 2, y: HEIGHT + 20, vx: 0, vy: 50 },
    });
    expect(engine.state.lives).toBe(3);

    const update = engine.update(100);
    expect(update.lifeLost).toBe(true);
    expect(update.gameOver).toBe(false);
    expect(engine.state.lives).toBe(2);
    expect(engine.state.status).toBe('ready');
    expect(engine.state.ball.attached).toBe(true);
    expect(engine.state.ball.y).toBeCloseTo(PADDLE_TOP - RADIUS, 6);
  });

  it('ends the game after three missed balls', () => {
    const engine = makeEngine({
      rng: () => 0.99,
      initialBricks: [{ row: 0, col: 0 }],
    });

    expect(forceMiss(engine)).toBe(true);
    expect(engine.state.lives).toBe(2);
    expect(engine.state.status).toBe('ready');

    expect(forceMiss(engine)).toBe(true);
    expect(engine.state.lives).toBe(1);
    expect(engine.state.status).toBe('ready');

    expect(forceMiss(engine)).toBe(true);
    expect(engine.state.lives).toBe(0);
    expect(engine.state.status).toBe('gameover');
    expect(engine.state.ball.attached).toBe(true);
    expect(engine.start()).toBe(false);
    expect(engine.update(100).steps).toBe(0);
    expect(engine.state.bricks).toHaveLength(1);
  });

  it('supports a single-life game over through configuration', () => {
    const engine = makeEngine({
      lives: 1,
      initialBall: { x: WIDTH / 2, y: HEIGHT + 20, vx: 0, vy: 50 },
    });
    const update = engine.update(100);
    expect(update.gameOver).toBe(true);
    expect(engine.state.lives).toBe(0);
    expect(engine.state.status).toBe('gameover');
  });
});

describe('level progression', () => {
  it('clears the level and advances to a faster next level', () => {
    const brick = brickAt(createLevelBricks(1));
    const engine = makeEngine({
      initialBricks: [{ row: 0, col: 0 }],
      initialBall: ballUnderBrick(brick),
    });
    engine.movePaddleTo(100);
    engine.setPaddleDirection(1);

    const update = engine.update(20);
    expect(update.levelCleared).toBe(true);
    expect(engine.state.status).toBe('levelclear');
    expect(engine.state.level).toBe(1);
    expect(engine.state.bricks).toHaveLength(0);
    expect(engine.state.score).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick);
    expect(engine.state.ball.vx).toBe(0);
    expect(engine.state.ball.vy).toBe(0);
    expect(engine.update(100).steps).toBe(0);
    expect(engine.start()).toBe(false);
    expect(engine.nextLevel()).toBe(true);
    const next = engine.state;
    expect(next.level).toBe(2);
    expect(next.status).toBe('ready');
    expect(next.ball.attached).toBe(true);
    expect(next.paddle.x).toBeCloseTo(WIDTH / 2, 6);
    expect(next.ball.x).toBeCloseTo(WIDTH / 2, 6);
    expect(next.ballSpeed).toBe(ballSpeedForLevel(2));
    expect(next.ballSpeed).toBeGreaterThan(ballSpeedForLevel(1));
    expect(next.bricks).toHaveLength(
      DEFAULT_BREAKOUT_CONFIG.brickColumns * brickRowsForLevel(2),
    );
    expect(next.score).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick);
    expect(next.lives).toBe(DEFAULT_BREAKOUT_CONFIG.lives);
    expect(engine.nextLevel()).toBe(false);

    expect(engine.start()).toBe(true);
    expect(engine.state.status).toBe('running');
    expect(Math.hypot(engine.state.ball.vx, engine.state.ball.vy)).toBeCloseTo(
      next.ballSpeed,
      6,
    );

    // The fresh level clears the prior level's paddle direction and speed.
    engine.step();
    expect(engine.state.paddle.x).toBeCloseTo(WIDTH / 2, 6);

    engine.restart();
    expect(engine.state.level).toBe(1);
    expect(engine.state.score).toBe(0);
    expect(engine.state.ballSpeed).toBe(ballSpeedForLevel(1));
  });

  it('builds reproducible row-layered brick data with colour tiers', () => {
    expect(brickRowsForLevel(1)).toBe(4);
    expect(brickRowsForLevel(2)).toBe(5);
    expect(brickRowsForLevel(4)).toBe(7);
    expect(brickRowsForLevel(5)).toBe(8);
    expect(brickRowsForLevel(99)).toBe(DEFAULT_BREAKOUT_CONFIG.brickMaxRows);

    expect(brickColorTierForRow(0)).toBe(0);
    expect(brickColorTierForRow(1)).toBe(0);
    expect(brickColorTierForRow(2)).toBe(1);
    expect(brickColorTierForRow(5)).toBe(2);
    expect(brickColorTierForRow(7)).toBe(BRICK_COLOR_TIERS - 1);
    expect(brickColorTierForRow(100)).toBe(BRICK_COLOR_TIERS - 1);

    const bricks = createLevelBricks(5);
    expect(bricks).toHaveLength(
      DEFAULT_BREAKOUT_CONFIG.brickColumns * DEFAULT_BREAKOUT_CONFIG.brickMaxRows,
    );
    expect(new Set(bricks.map((brick) => brick.colorTier))).toEqual(
      new Set([0, 1, 2, 3]),
    );

    for (const brick of bricks) {
      expect(brick.row).toBeGreaterThanOrEqual(0);
      expect(brick.row).toBeLessThan(DEFAULT_BREAKOUT_CONFIG.brickMaxRows);
      expect(brick.col).toBeGreaterThanOrEqual(0);
      expect(brick.col).toBeLessThan(DEFAULT_BREAKOUT_CONFIG.brickColumns);
      expect(brick.x).toBeGreaterThanOrEqual(DEFAULT_BREAKOUT_CONFIG.brickSideMargin);
      expect(
        brick.x + brick.width,
      ).toBeLessThanOrEqual(WIDTH - DEFAULT_BREAKOUT_CONFIG.brickSideMargin + 1e-9);
      expect(brick.y).toBeGreaterThanOrEqual(DEFAULT_BREAKOUT_CONFIG.brickTop);
      expect(brick.y + brick.height).toBeLessThan(PADDLE_TOP);
      expect(brick.colorTier).toBe(brickColorTierForRow(brick.row));
      expect(brick.points).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick);
    }

    const sameLevel = createLevelBricks(5);
    expect(sameLevel).toEqual(bricks);
    expect(sameLevel).not.toBe(bricks);
    const first = brickAt(sameLevel);
    (first as { x: number }).x = -1;
    expect(brickAt(bricks).x).toBeGreaterThanOrEqual(0);
  });

  it('starts at a configured level with the matching layout and speed', () => {
    const engine = makeEngine({ initialLevel: 3 });
    expect(engine.state.level).toBe(3);
    expect(engine.state.status).toBe('ready');
    expect(engine.state.ballSpeed).toBe(ballSpeedForLevel(3));
    expect(engine.state.bricks).toHaveLength(
      DEFAULT_BREAKOUT_CONFIG.brickColumns * brickRowsForLevel(3),
    );
  });

  it('assigns stable ids and default tiers across standard and custom brick layouts', () => {
    const standard = createLevelBricks(4);
    for (const brick of standard) {
      expect(brick.id).toBe(
        brick.row * DEFAULT_BREAKOUT_CONFIG.brickColumns + brick.col,
      );
      expect(brick.colorTier).toBe(brickColorTierForRow(brick.row));
      expect(brick.points).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick);
    }

    const custom = makeEngine({
      initialBricks: [
        { row: 0, col: 2, colorTier: 99, points: 0 },
        { row: 3, col: 7 },
      ],
    }).state.bricks;
    const width =
      (WIDTH -
        2 * DEFAULT_BREAKOUT_CONFIG.brickSideMargin -
        (DEFAULT_BREAKOUT_CONFIG.brickColumns - 1) *
          DEFAULT_BREAKOUT_CONFIG.brickGap) /
      DEFAULT_BREAKOUT_CONFIG.brickColumns;
    expect(custom).toEqual([
      {
        id: 0,
        row: 0,
        col: 2,
        x: DEFAULT_BREAKOUT_CONFIG.brickSideMargin +
          2 * (width + DEFAULT_BREAKOUT_CONFIG.brickGap),
        y: DEFAULT_BREAKOUT_CONFIG.brickTop,
        width,
        height: DEFAULT_BREAKOUT_CONFIG.brickHeight,
        colorTier: BRICK_COLOR_TIERS - 1,
        points: 0,
      },
      {
        id: 1,
        row: 3,
        col: 7,
        x: DEFAULT_BREAKOUT_CONFIG.brickSideMargin +
          7 * (width + DEFAULT_BREAKOUT_CONFIG.brickGap),
        y: DEFAULT_BREAKOUT_CONFIG.brickTop +
          3 * (DEFAULT_BREAKOUT_CONFIG.brickHeight + DEFAULT_BREAKOUT_CONFIG.brickGap),
        width,
        height: DEFAULT_BREAKOUT_CONFIG.brickHeight,
        colorTier: brickColorTierForRow(3),
        points: DEFAULT_BREAKOUT_CONFIG.scorePerBrick,
      },
    ]);
  });

  it('follows a capped speed curve and honours a custom layout configuration', () => {
    expect(ballSpeedForLevel(1)).toBe(BALL_SPEED);
    expect(ballSpeedForLevel(2)).toBe(BALL_SPEED + DEFAULT_BREAKOUT_CONFIG.ballSpeedGain);
    expect(ballSpeedForLevel(5)).toBe(
      BALL_SPEED + 4 * DEFAULT_BREAKOUT_CONFIG.ballSpeedGain,
    );
    expect(ballSpeedForLevel(100)).toBe(DEFAULT_BREAKOUT_CONFIG.maxBallSpeed);
    expect(
      ballSpeedForLevel(3, {
        ballSpeed: 200,
        ballSpeedGain: 50,
        maxBallSpeed: 260,
      }),
    ).toBe(260);

    const custom = createLevelBricks(2, {
      brickColumns: 6,
      brickRows: 1,
      brickMaxRows: 3,
      brickRowsPerLevel: 1,
    });
    expect(custom).toHaveLength(12);
    expect(brickRowsForLevel(2, {
      brickColumns: 6,
      brickRows: 1,
      brickMaxRows: 3,
      brickRowsPerLevel: 1,
    })).toBe(2);
  });
});

describe('fixed-step updates', () => {
  it('advances physics by an exact fixed step', () => {
    const engine = makeEngine({
      initialBall: { x: 200, y: 400, vx: 120, vy: -240 },
    });
    const before = engine.state.ball;
    engine.step();
    const after = engine.state.ball;

    expect(after.x - before.x).toBeCloseTo(120 * (FIXED_STEP_MS / 1000), 6);
    expect(after.y - before.y).toBeCloseTo(-240 * (FIXED_STEP_MS / 1000), 6);
  });

  it('keeps single-step results free of the aggregate steps field', () => {
    const engine = makeEngine({
      initialBall: { x: WIDTH / 2, y: 300, vx: 0, vy: 0 },
    });
    const step = engine.step();
    expect(Object.keys(step).sort()).toEqual([
      'destroyedBricks',
      'gameOver',
      'levelCleared',
      'lifeLost',
      'paddleHit',
      'scoreGained',
      'status',
    ]);
    expect('steps' in step).toBe(false);

    const frame = engine.update(2 * FIXED_STEP_MS);
    expect(frame.steps).toBe(2);
    expect(frame.status).toBe('running');
    expect(frame.destroyedBricks).toEqual([]);
  });

  it('accumulates frame time into whole fixed steps', () => {
    const engine = makeEngine({
      initialBall: { x: WIDTH / 2, y: 300, vx: 0, vy: 0 },
    });

    const frame = engine.update(100);
    expect(frame.steps).toBe(12);
    expect(frame.status).toBe('running');
    expect(frame.paddleHit).toBe(false);
    expect(engine.update(10).steps).toBe(1);
    expect(engine.update(-5).steps).toBe(0);
    expect(engine.update(Number.NaN).steps).toBe(0);
  });

  it('merges paddleHit across multiple fixed steps with logical OR', () => {
    const engine = makeEngine({
      initialBall: {
        x: WIDTH / 2,
        y: PADDLE_TOP - RADIUS - 1.5,
        vx: 0,
        vy: 120,
      },
    });

    const frame = engine.update(2 * FIXED_STEP_MS);
    expect(frame.steps).toBe(2);
    expect(frame.paddleHit).toBe(true);

    const quiet = makeEngine({
      initialBall: { x: WIDTH / 2, y: 300, vx: 0, vy: 0 },
    });
    const quietFrame = quiet.update(2 * FIXED_STEP_MS);
    expect(quietFrame.steps).toBe(2);
    expect(quietFrame.paddleHit).toBe(false);
  });

  it('keeps paddleHit true when an early step hits and a later step does not', () => {
    const options: BreakoutEngineOptions = {
      initialBall: {
        x: WIDTH / 2,
        y: PADDLE_TOP - RADIUS - 0.5,
        vx: 0,
        vy: 120,
      },
    };

    // Confirm the fixture shape: step 1 hits the top face, step 2 moves away.
    const twoSingleSteps = makeEngine(options);
    expect(twoSingleSteps.update(FIXED_STEP_MS).paddleHit).toBe(true);
    expect(twoSingleSteps.update(FIXED_STEP_MS).paddleHit).toBe(false);

    // A single frame aggregates both steps with logical OR; overwriting with the
    // last step's value would drop the first hit and return false here.
    const frame = makeEngine(options).update(2 * FIXED_STEP_MS);
    expect(frame.steps).toBe(2);
    expect(frame.paddleHit).toBe(true);
  });

  it('does not depend on how a total frame time is partitioned', () => {
    const options: BreakoutEngineOptions = {
      initialBall: { x: 200, y: 300, vx: 37, vy: -53 },
    };
    const single = makeEngine(options);
    const partitioned = makeEngine(options);

    expect(single.update(150).steps).toBe(18);
    for (let frame = 0; frame < 3; frame += 1) {
      partitioned.update(50);
    }
    expect(partitioned.state.ball).toEqual(single.state.ball);
  });

  it('caps an outsized frame gap instead of simulating all of it', () => {
    const engine = makeEngine({
      initialBall: { x: WIDTH / 2, y: 300, vx: 0, vy: 0 },
    });
    expect(engine.update(250).steps).toBe(30);
    expect(engine.update(10_000).steps).toBe(30);
  });
});

describe('serving randomness', () => {
  it('uses the injected random source for the serve direction and angle', () => {
    const angle = (DEFAULT_BREAKOUT_CONFIG.serveAngleDegrees * Math.PI) / 180;
    const left = makeEngine({ rng: () => 0.1 });
    expect(left.start()).toBe(true);
    expect(left.state.ball.vx).toBeCloseTo(-Math.sin(angle) * BALL_SPEED, 6);
    expect(left.state.ball.vy).toBeCloseTo(-Math.cos(angle) * BALL_SPEED, 6);
    expect(Math.hypot(left.state.ball.vx, left.state.ball.vy)).toBeCloseTo(
      BALL_SPEED,
      6,
    );

    const right = makeEngine({ rng: () => 0.9 });
    expect(right.start()).toBe(true);
    expect(right.state.ball.vx).toBeCloseTo(Math.sin(angle) * BALL_SPEED, 6);
    expect(right.state.ball.vy).toBeCloseTo(-Math.cos(angle) * BALL_SPEED, 6);
  });

  it('honours a custom serveAngleDegrees', () => {
    const angle = (45 * Math.PI) / 180;
    const engine = makeEngine({ rng: () => 0.9, serveAngleDegrees: 45 });
    expect(engine.start()).toBe(true);
    expect(engine.state.ball.vx).toBeCloseTo(Math.sin(angle) * BALL_SPEED, 6);
    expect(engine.state.ball.vy).toBeCloseTo(-Math.cos(angle) * BALL_SPEED, 6);
    expect(
      (Math.atan2(engine.state.ball.vx, -engine.state.ball.vy) * 180) / Math.PI,
    ).toBeCloseTo(45, 6);
  });

  it('is deterministic when seeded', () => {
    const first = makeEngine({ rng: createSeededRng(42) });
    const second = makeEngine({ rng: createSeededRng(42) });
    first.start();
    second.start();
    expect(first.state.ball).toEqual(second.state.ball);
  });

  it('handles a broken random source without breaking the serve', () => {
    const engine = makeEngine({ rng: () => Number.NaN });
    expect(engine.start()).toBe(true);
    expect(Number.isFinite(engine.state.ball.vx)).toBe(true);
    expect(Number.isFinite(engine.state.ball.vy)).toBe(true);
    expect(Math.hypot(engine.state.ball.vx, engine.state.ball.vy)).toBeCloseTo(
      BALL_SPEED,
      6,
    );
  });
});

describe('restart', () => {
  it('resets score, lives, level, paddle and ball to a fresh game', () => {
    const engine = makeEngine({ rng: () => 0.99 });
    expect(forceMiss(engine)).toBe(true);
    expect(engine.state.lives).toBe(2);
    engine.movePaddleTo(100);
    engine.start();
    engine.setPaddleDirection(1);
    expect(engine.state.status).toBe('running');

    engine.restart();
    const state = engine.state;
    expect(state.score).toBe(0);
    expect(state.lives).toBe(DEFAULT_BREAKOUT_CONFIG.lives);
    expect(state.level).toBe(1);
    expect(state.status).toBe('ready');
    expect(state.ball.attached).toBe(true);
    expect(state.ball.x).toBeCloseTo(WIDTH / 2, 6);
    expect(state.paddle.x).toBeCloseTo(WIDTH / 2, 6);
    expect(state.ballSpeed).toBe(ballSpeedForLevel(1));
    expect(state.bricks).toHaveLength(
      DEFAULT_BREAKOUT_CONFIG.brickColumns * DEFAULT_BREAKOUT_CONFIG.brickRows,
    );

    engine.step();
    expect(engine.state.paddle.x).toBeCloseTo(WIDTH / 2, 6);
  });

  it('rebuilds the RNG from a seed so a seeded restart matches a new seeded game', () => {
    const engine = makeEngine({ rng: createSeededRng(1) });
    expect(forceMiss(engine)).toBe(true);
    engine.movePaddleTo(120);
    expect(engine.state.lives).toBe(2);

    engine.restart(42);
    const fresh = new BreakoutEngine({ rng: createSeededRng(42) });
    expect(engine.state).toEqual(fresh.state);
    expect(engine.state.status).toBe('ready');
    expect(engine.state.ball.attached).toBe(true);

    expect(engine.start()).toBe(true);
    expect(fresh.start()).toBe(true);
    expect(engine.state.ball).toEqual(fresh.state.ball);
  });

  it('rebuilds the RNG when the seed is zero', () => {
    const engine = makeEngine();
    engine.restart(0);
    const fresh = new BreakoutEngine({ rng: createSeededRng(0) });
    expect(engine.state).toEqual(fresh.state);

    expect(engine.start()).toBe(true);
    expect(fresh.start()).toBe(true);
    // Seed 0 serves left while the engine's previous stream (seed 1) serves
    // right, so a truthiness check such as `if (seed)` would fail here.
    expect(engine.state.ball).toEqual(fresh.state.ball);
    expect(Math.sign(engine.state.ball.vx)).toBe(-1);
  });

  it('serves in a different direction for a different seed', () => {
    const serveWithSeed = (seed: number): number => {
      const engine = makeEngine();
      engine.restart(seed);
      expect(engine.start()).toBe(true);
      return engine.state.ball.vx;
    };

    expect(Math.sign(serveWithSeed(42))).toBe(1);
    expect(Math.sign(serveWithSeed(7))).toBe(-1);
  });

  it('keeps advancing the current RNG stream when restarted without a seed', () => {
    const engine = makeEngine({ rng: createSeededRng(1) });
    expect(engine.start()).toBe(true);
    expect(Math.sign(engine.state.ball.vx)).toBe(1);

    engine.restart();
    expect(engine.start()).toBe(true);
    // The second value from seed 1 is below 0.5; a reseeded RNG would serve right again.
    expect(Math.sign(engine.state.ball.vx)).toBe(-1);
  });

  it('resets score and restores configured custom starting bricks after a restart', () => {
    const brick = brickAt(createLevelBricks(1));
    const engine = makeEngine({
      initialBricks: [
        { row: 0, col: 0 },
        { row: 0, col: 9 },
      ],
      initialBall: ballUnderBrick(brick),
    });
    engine.update(20);
    expect(engine.state.score).toBe(DEFAULT_BREAKOUT_CONFIG.scorePerBrick);
    engine.movePaddleTo(120);
    engine.restart();

    expect(engine.state.score).toBe(0);
    expect(engine.state.level).toBe(1);
    expect(engine.state.lives).toBe(DEFAULT_BREAKOUT_CONFIG.lives);
    expect(engine.state.ballSpeed).toBe(ballSpeedForLevel(1));
    expect(engine.state.bricks).toHaveLength(2);
    expect(engine.state.bricks.map((brick) => brick.id)).toEqual([0, 1]);
    // initialBall keeps custom-state engines running after a restart.
    expect(engine.state.status).toBe('running');
  });
});

describe('snapshots and validation', () => {
  it('returns defensive copies of mutable state', () => {
    const engine = makeEngine();
    const snapshot = engine.state;
    (snapshot.ball as { x: number }).x = -1;
    const brick = brickAt(snapshot.bricks);
    (brick as { x: number }).x = -1;

    expect(engine.state.ball.x).not.toBe(-1);
    expect(engine.state.bricks[0]?.x).not.toBe(-1);
    expect(engine.state.bricks).toHaveLength(
      DEFAULT_BREAKOUT_CONFIG.brickColumns * DEFAULT_BREAKOUT_CONFIG.brickRows,
    );
  });

  it('rejects invalid configuration and starting state', () => {
    expect(() => new BreakoutEngine({ width: 0 })).toThrow(RangeError);
    expect(() => new BreakoutEngine({ paddleWidth: WIDTH + 1 })).toThrow(RangeError);
    expect(() => new BreakoutEngine({ paddleBottomMargin: HEIGHT })).toThrow(RangeError);
    expect(() => new BreakoutEngine({ lives: 0 })).toThrow(RangeError);
    expect(() => new BreakoutEngine({ maxBallSpeed: 1 })).toThrow(RangeError);
    expect(
      () => new BreakoutEngine({ ballSpeed: 5_000, maxBallSpeed: 5_000 }),
    ).toThrow(RangeError);
    expect(() => new BreakoutEngine({ serveAngleDegrees: 0 })).toThrow(
      /must be greater than 0 and less than 90 degrees/,
    );
    expect(() => new BreakoutEngine({ serveAngleDegrees: 90 })).toThrow(
      /must be greater than 0 and less than 90 degrees/,
    );
    expect(() => new BreakoutEngine({ maxBounceAngleDegrees: 0 })).toThrow(
      /must be greater than 0 and less than 90 degrees/,
    );
    expect(() => new BreakoutEngine({ maxBounceAngleDegrees: 90 })).toThrow(
      /must be greater than 0 and less than 90 degrees/,
    );
    expect(() => new BreakoutEngine({ initialLevel: 0 })).toThrow(RangeError);
    expect(() => new BreakoutEngine({ initialBricks: [] })).toThrow(RangeError);
    expect(
      () =>
        new BreakoutEngine({
          initialBricks: [{ row: 0, col: DEFAULT_BREAKOUT_CONFIG.brickColumns }],
        }),
    ).toThrow(RangeError);
    expect(
      () =>
        new BreakoutEngine({
          initialBall: { x: Number.NaN, y: 300, vx: 0, vy: 0 },
        }),
    ).toThrow(RangeError);
  });
});

function thrownMessage(action: () => unknown): string | undefined {
  try {
    action();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return undefined;
}

describe('compact diagnostic messages', () => {
  it('reports every shortened configuration error verbatim', () => {
    const cases: Array<[BreakoutEngineOptions, string]> = [
      [{ width: Number.NaN }, 'width must be finite.'],
      [{ width: 0 }, 'width must be > 0.'],
      [{ paddleBottomMargin: -1 }, 'paddleBottomMargin must be >= 0.'],
      [{ lives: 0 }, 'lives must be an integer >= 1.'],
      [{ brickRowsPerLevel: -1 }, 'brickRowsPerLevel must be an integer >= 0.'],
      [{ paddleWidth: WIDTH + 1 }, 'paddleWidth > width'],
      [{ paddleBottomMargin: HEIGHT }, 'paddle does not fit'],
      [{ ballRadius: WIDTH / 2 }, 'ballRadius too large'],
      [
        { ballSpeed: DEFAULT_BREAKOUT_CONFIG.maxBallSpeed + 1 },
        'ballSpeed > maxBallSpeed',
      ],
      [{ maxBallSpeed: 4000 }, 'maxBallSpeed too high'],
      [{ brickSideMargin: 1000 }, 'brick width <= 0'],
      [{ brickTop: 700 }, 'bricks overlap paddle'],
      [{ initialBricks: [] }, 'initialBricks empty'],
      [{ initialBricks: [{ row: 99, col: 0 }] }, 'row >= 8'],
      [{ initialBricks: [{ row: 0, col: 99 }] }, 'col >= 10'],
      [
        { initialBricks: [{ row: -1, col: 0 }] },
        'initialBricks[].row must be an integer >= 0.',
      ],
      [
        { initialBricks: [{ row: 0, col: 0, colorTier: -1 }] },
        'initialBricks[].colorTier must be an integer >= 0.',
      ],
      [
        { initialBricks: [{ row: 0, col: 0, points: -1 }] },
        'initialBricks[].points must be >= 0.',
      ],
    ];
    for (const [overrides, message] of cases) {
      expect(
        thrownMessage(() => new BreakoutEngine(overrides)),
        JSON.stringify(overrides),
      ).toBe(message);
    }
  });

  it('reports shortened method errors verbatim', () => {
    expect(thrownMessage(() => new BreakoutEngine().snapshot())).toBe(
      'Breakout snapshots require seeded RNG.',
    );
    const engine = makeEngine();
    expect(
      thrownMessage(() => engine.setConfig({ ...DEFAULT_BREAKOUT_CONFIG, width: WIDTH + 1 })),
    ).toBe('Breakout court size cannot change.');
  });

  it('reports every shortened snapshot error with its full wrapper message', () => {
    const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
    const ready = clone(makeEngine().snapshot());
    const live = makeEngine();
    live.start();
    live.update(FIXED_STEP_MS * 2);
    const base = clone(live.snapshot());
    const firstBrick = base.bricks[0]!;
    const prefix = 'Invalid Breakout engine snapshot: ';
    const cases: Array<[unknown, string]> = [
      ['snapshot', `${prefix}snapshot object`],
      [{ ...base, config: 'nope' }, `${prefix}config must be object`],
      [
        { ...base, config: { ...base.config, lives: 1.5 } },
        `${prefix}lives must be an integer >= 1.`,
      ],
      [{ ...base, initialLevel: 1.5 }, `${prefix}initialLevel must be an integer >= 1.`],
      [{ ...base, initialBricks: 'nope' }, `${prefix}initialBricks array|null`],
      [{ ...base, initialBricks: [] }, `${prefix}initialBricks empty`],
      [{ ...base, initialBricks: [null] }, `${prefix}initialBricks[0] must be object`],
      [
        { ...base, initialBricks: [{ row: 1.5, col: 0 }] },
        `${prefix}initialBricks[0].row must be an integer >= 0.`,
      ],
      [{ ...base, initialBricks: [{ row: 99, col: 0 }] }, `${prefix}row >= 8`],
      [{ ...base, initialBricks: [{ row: 0, col: 99 }] }, `${prefix}col >= 10`],
      [
        { ...base, initialBricks: [{ row: 0, col: 0, colorTier: 1.5 }] },
        `${prefix}initialBricks[0].colorTier must be an integer >= 0.`,
      ],
      [
        { ...base, initialBricks: [{ row: 0, col: 0, points: -1 }] },
        `${prefix}initialBricks[].points must be >= 0.`,
      ],
      [{ ...base, initialBall: 'nope' }, `${prefix}initialBall object|null`],
      [{ ...base, paddleX: -1 }, `${prefix}paddleX range`],
      [{ ...base, paddleDirection: 2 }, `${prefix}paddleDirection range`],
      [{ ...base, ball: null }, `${prefix}ball object`],
      [{ ...base, ball: { ...base.ball, attached: 'no' } }, `${prefix}ball.attached boolean`],
      [{ ...base, bricks: 'nope' }, `${prefix}bricks array`],
      [{ ...base, bricks: [null] }, `${prefix}bricks[0] must be object`],
      [{ ...base, bricks: [{ ...firstBrick, row: 999 }] }, `${prefix}bricks[0].row range`],
      [{ ...base, bricks: [{ ...firstBrick, col: 999 }] }, `${prefix}bricks[0].col range`],
      [
        { ...base, bricks: [{ ...firstBrick, width: firstBrick.width + 1 }] },
        `${prefix}bricks[0] dims`,
      ],
      [
        { ...base, bricks: [{ ...firstBrick, x: firstBrick.x + 1 }] },
        `${prefix}bricks[0] coords`,
      ],
      [
        { ...base, bricks: [{ ...firstBrick, colorTier: 99 }] },
        `${prefix}bricks[0].colorTier range`,
      ],
      [{ ...base, bricks: [{ ...firstBrick, points: -1 }] }, `${prefix}bricks[0].points < 0`],
      [{ ...base, bricks: [firstBrick, { ...firstBrick }] }, `${prefix}duplicate brick id`],
      [{ ...base, score: -1 }, `${prefix}score < 0`],
      [{ ...base, lives: 99 }, `${prefix}lives > config.lives`],
      [{ ...base, initialLevel: 2, level: 1 }, `${prefix}level < initialLevel`],
      [{ ...base, ballSpeed: 1 }, `${prefix}ballSpeed mismatch`],
      [{ ...base, status: 'paused' }, `${prefix}bad status`],
      [{ ...base, accumulatorMs: -1 }, `${prefix}accumulator range`],
      [{ ...base, rngState: -1 }, `${prefix}rngState uint32`],
      [{ ...ready, status: 'running' }, `${prefix}ball.attached mismatch`],
      [{ ...ready, ball: { ...ready.ball, vx: 5 } }, `${prefix}attached velocity`],
      [
        { ...ready, ball: { ...ready.ball, x: ready.ball.x + 1 } },
        `${prefix}attached position`,
      ],
      [{ ...ready, status: 'gameover', lives: 1 }, `${prefix}gameover lives`],
      [{ ...ready, lives: 0 }, `${prefix}zero lives`],
      [{ ...base, status: 'levelclear' }, `${prefix}levelclear bricks`],
      [
        {
          ...base,
          status: 'levelclear',
          bricks: [],
          ball: { ...base.ball, vx: 1, vy: 0 },
        },
        `${prefix}levelclear moving`,
      ],
      [{ ...base, bricks: [] }, `${prefix}no bricks`],
    ];
    for (const [corrupt, message] of cases) {
      expect(thrownMessage(() => BreakoutEngine.fromSnapshot(corrupt))).toBe(message);
    }

    const configCases: Array<[Partial<BreakoutConfig>, string]> = [
      [{ width: Number.NaN }, `${prefix}config.width must be a finite number.`],
      [{ width: 0 }, `${prefix}width must be > 0.`],
      [{ paddleBottomMargin: -1 }, `${prefix}paddleBottomMargin must be >= 0.`],
      [{ lives: 0 }, `${prefix}lives must be an integer >= 1.`],
      [{ brickRowsPerLevel: -1 }, `${prefix}brickRowsPerLevel must be an integer >= 0.`],
      [{ paddleWidth: WIDTH + 1 }, `${prefix}paddleWidth > width`],
      [{ paddleBottomMargin: HEIGHT }, `${prefix}paddle does not fit`],
      [{ ballRadius: WIDTH / 2 }, `${prefix}ballRadius too large`],
      [
        { ballSpeed: DEFAULT_BREAKOUT_CONFIG.maxBallSpeed + 1 },
        `${prefix}ballSpeed > maxBallSpeed`,
      ],
      [{ maxBallSpeed: 4000 }, `${prefix}maxBallSpeed too high`],
      [{ brickSideMargin: 1000 }, `${prefix}brick width <= 0`],
      [{ brickTop: 700 }, `${prefix}bricks overlap paddle`],
    ];
    for (const [overrides, message] of configCases) {
      const corrupt = { ...base, config: { ...base.config, ...overrides } };
      expect(
        thrownMessage(() => BreakoutEngine.fromSnapshot(corrupt)),
        JSON.stringify(overrides),
      ).toBe(message);
    }
  });
});

describe('configuration field coverage', () => {
  const overrides = {
    width: 500,
    height: 760,
    paddleWidth: 100,
    paddleHeight: 16,
    paddleSpeed: 600,
    paddleBottomMargin: 30,
    ballRadius: 7,
    ballSpeed: 300,
    ballSpeedGain: 35,
    maxBallSpeed: 700,
    lives: 4,
    brickColumns: 8,
    brickRows: 3,
    brickMaxRows: 6,
    brickRowsPerLevel: 2,
    brickTop: 60,
    brickSideMargin: 20,
    brickGap: 5,
    brickHeight: 20,
    scorePerBrick: 20,
    serveAngleDegrees: 25,
    maxBounceAngleDegrees: 55,
  } satisfies Partial<BreakoutConfig>;

  it('applies every configuration override and leaves the rest at defaults', () => {
    const engine = new BreakoutEngine({ rng: createSeededRng(1), ...overrides });
    expect(engine.snapshot().config).toEqual({
      ...DEFAULT_BREAKOUT_CONFIG,
      ...overrides,
    });
  });

  it('falls back to defaults for undefined and null overrides at runtime', () => {
    const engine = new BreakoutEngine({
      rng: createSeededRng(1),
      paddleWidth: undefined,
      ballSpeed: null,
    } as unknown as BreakoutEngineOptions);
    expect(engine.snapshot().config).toEqual(DEFAULT_BREAKOUT_CONFIG);
  });

  it('reports a field-specific error for every non-finite snapshot config value', () => {
    const snapshot = makeEngine().snapshot();
    expect(Object.keys(snapshot.config)).toEqual(Object.keys(DEFAULT_BREAKOUT_CONFIG));
    for (const key of Object.keys(DEFAULT_BREAKOUT_CONFIG) as (keyof BreakoutConfig)[]) {
      const corrupted = {
        ...snapshot,
        config: { ...snapshot.config, [key]: Number.NaN },
      };
      expect(() => BreakoutEngine.fromSnapshot(corrupted), key).toThrow(
        `Invalid Breakout engine snapshot: config.${key} must be a finite number.`,
      );
    }
  });
});

/**
 * The breakout capture script pins this seed and step count. These expected
 * numbers are what `after-breakout-playing-{desktop,mobile,webkit}.png` draw;
 * changing the serve, physics or fixed-step behaviour without re-capturing the
 * committed PNGs fails here.
 */
describe('deterministic screenshot scenario', () => {
  const SCREENSHOT_SEED = 7;
  const SCREENSHOT_STEPS = 120;

  function advanceScreenshotRun(): BreakoutEngine {
    const engine = new BreakoutEngine({ rng: createSeededRng(SCREENSHOT_SEED) });
    expect(engine.start()).toBe(true);
    for (let index = 0; index < SCREENSHOT_STEPS; index += 1) {
      engine.update(FIXED_STEP_MS);
    }
    return engine;
  }

  it('reaches the same state on the same seed and fixed step count', () => {
    const first = advanceScreenshotRun();
    const second = advanceScreenshotRun();

    expect(second.state).toEqual(first.state);
    expect(first.state).toMatchObject({
      status: 'running',
      score: 0,
      lives: 3,
      level: 1,
      ballSpeed: 320,
    });
    expect(first.state.paddle.x).toBe(240);
    expect(first.state.bricks).toHaveLength(40);
    expect(first.state.ball).toEqual({
      x: 79.99999999999939,
      y: 384.87187078898114,
      vx: -159.99999999999997,
      vy: -277.1281292110204,
      radius: 8,
      attached: false,
    });
  });

  it('serves in the seed-dependent direction, not a wall-clock one', () => {
    const screenshotRun = advanceScreenshotRun();
    const otherSeed = new BreakoutEngine({ rng: createSeededRng(1) });
    expect(otherSeed.start()).toBe(true);
    for (let index = 0; index < SCREENSHOT_STEPS; index += 1) {
      otherSeed.update(FIXED_STEP_MS);
    }

    expect(screenshotRun.state.ball.vx).toBeLessThan(0);
    expect(otherSeed.state.ball.vx).toBeGreaterThan(0);
  });
});

describe('BreakoutEngine.setConfig', () => {
  it('switches difficulty tuning and resets to a fresh initial round', () => {
    const engine = makeEngine();
    expect(engine.start()).toBe(true);
    engine.update(500);
    const hard = applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, 'hard');

    engine.setConfig(hard, 42);

    const state = engine.state;
    expect(state).toMatchObject({
      status: 'ready',
      score: 0,
      level: 1,
      lives: 2,
      ballSpeed: 380,
    });
    expect(state.paddle.width).toBe(72);
    const fresh = new BreakoutEngine({
      ...hard,
      rng: createSeededRng(42),
    });
    expect(state).toEqual(fresh.state);
    expect(engine.start()).toBe(true);
    expect(engine.state.ball.vx).toBe(
      (() => {
        const reference = new BreakoutEngine({
          ...hard,
          rng: createSeededRng(42),
        });
        reference.start();
        return reference.state.ball.vx;
      })(),
    );
  });

  it('rejects a court size change and invalid tuning without touching the round', () => {
    const engine = makeEngine();
    engine.setConfig(
      applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, 'easy'),
    );
    const before = engine.state;

    expect(() =>
      engine.setConfig({
        ...applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, 'hard'),
        width: WIDTH + 1,
      }),
    ).toThrow(/court size cannot change/);
    expect(engine.state).toEqual(before);

    expect(() =>
      engine.setConfig({
        ...applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, 'hard'),
        ballSpeed: 5_000,
        maxBallSpeed: 5_000,
      }),
    ).toThrow(RangeError);
    expect(engine.state).toEqual(before);
  });
});

describe('BreakoutEngine snapshot and restore', () => {
  function jsonRoundTrip<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
  }

  it('continues a running round in a fresh engine field for field', () => {
    const hard = applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, 'hard');
    const target = brickAt(createLevelBricks(1));
    const original = new BreakoutEngine({
      ...hard,
      rng: createSeededRng(2024),
      initialLevel: 2,
      initialBricks: [
        { row: 0, col: 0 },
        { row: 0, col: 1 },
      ],
      initialBall: ballUnderBrick(target),
    });
    original.setPaddleDirection(1);
    original.update(FIXED_STEP_MS * 3 + 5);

    const saved = jsonRoundTrip(original.snapshot());
    expect(saved.accumulatorMs).toBeGreaterThan(0);
    expect(saved.bricks).toHaveLength(1);
    expect(saved.initialBricks).toEqual([
      { row: 0, col: 0 },
      { row: 0, col: 1 },
    ]);
    expect(saved.config).toMatchObject({
      lives: 2,
      paddleWidth: 72,
      ballSpeed: 380,
      ballSpeedGain: 50,
      maxBallSpeed: 760,
    });
    expect(saved).toMatchObject({
      initialLevel: 2,
      score: 10,
      lives: 2,
      level: 2,
      ballSpeed: ballSpeedForLevel(2, hard),
      status: 'running',
    });

    const restored = BreakoutEngine.fromSnapshot(saved);
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());

    const frames = [5.5, 16.25, 50, FIXED_STEP_MS + 3.2, 0, Number.NaN];
    for (const frame of frames) {
      expect(restored.update(frame)).toEqual(original.update(frame));
      expect(restored.state).toEqual(original.state);
      expect(restored.snapshot()).toEqual(original.snapshot());
      original.setPaddleDirection(-1);
      restored.setPaddleDirection(-1);
    }

    original.restart();
    restored.restart();
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.state.level).toBe(2);
    expect(restored.state.status).toBe('running');

    original.restart(77);
    restored.restart(77);
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());
  });

  it('captures seeded RNG progress so the next serve matches', () => {
    const rng = createSeededRng(123);
    rng();
    const savedState = rng.getState();
    const expected = [rng(), rng(), rng()];
    const copy = createSeededRng(0);
    copy.setState(savedState);
    expect([copy(), copy(), copy()]).toEqual(expected);
    expect(copy.getState()).toBe(rng.getState());
    expect(() => rng.setState(-1)).toThrow(/uint32/);
    expect(() => rng.setState(0x1_0000_0000)).toThrow(/uint32/);
    expect(() => rng.setState(1.5)).toThrow(/uint32/);

    const original = makeEngine({ rng: createSeededRng(1) });
    expect(original.start()).toBe(true);
    expect(Math.sign(original.state.ball.vx)).toBe(1);
    const reference = createSeededRng(1);
    reference();
    expect(original.snapshot().rngState).toBe(reference.getState());

    const lives = original.state.lives;
    let elapsed = 0;
    original.setPaddleDirection(0);
    while (original.state.lives === lives && elapsed < 60_000) {
      const ballX = original.state.ball.x;
      original.movePaddleTo(ballX < WIDTH / 2 ? WIDTH - PADDLE_HALF : PADDLE_HALF);
      original.update(50);
      elapsed += 50;
    }
    expect(original.state.lives).toBe(lives - 1);
    expect(original.state.status).toBe('ready');

    const restored = BreakoutEngine.fromSnapshot(
      jsonRoundTrip(original.snapshot()),
    );
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.start()).toBe(original.start());
    expect(Math.sign(original.state.ball.vx)).toBe(-1);
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());
    for (let frame = 0; frame < 4; frame += 1) {
      expect(restored.update(FIXED_STEP_MS + 2.5)).toEqual(
        original.update(FIXED_STEP_MS + 2.5),
      );
      expect(restored.state).toEqual(original.state);
      expect(restored.snapshot()).toEqual(original.snapshot());
    }

    expect(() => new BreakoutEngine().snapshot()).toThrow(/seeded RNG/);
    expect(() => new BreakoutEngine({ rng: () => 0.5 }).snapshot()).toThrow(
      /seeded RNG/,
    );
  });

  it('restores a snapshot whose initialBricks and initialBall are both null', () => {
    const original = makeEngine({ rng: createSeededRng(41) });
    const saved = jsonRoundTrip(original.snapshot());
    expect(saved.initialBricks).toBeNull();
    expect(saved.initialBall).toBeNull();

    const restored = BreakoutEngine.fromSnapshot(saved);
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.snapshot().initialBricks).toBeNull();
    expect(restored.snapshot().initialBall).toBeNull();

    original.start();
    restored.start();
    expect(restored.update(25)).toEqual(original.update(25));
    expect(restored.state).toEqual(original.state);
    original.restart(13);
    restored.restart(13);
    expect(restored.snapshot()).toEqual(original.snapshot());
  });

  it('preserves levelclear and gameover snapshots', () => {
    const target = brickAt(createLevelBricks(1));
    const clearing = makeEngine({
      initialBricks: [{ row: 0, col: 0 }],
      initialBall: ballUnderBrick(target),
    });
    expect(clearing.update(20).levelCleared).toBe(true);
    expect(clearing.state.status).toBe('levelclear');
    const clearSnapshot = jsonRoundTrip(clearing.snapshot());
    expect(clearSnapshot.status).toBe('levelclear');
    expect(clearSnapshot.bricks).toEqual([]);
    const restoredClear = BreakoutEngine.fromSnapshot(clearSnapshot);
    expect(restoredClear.state).toEqual(clearing.state);
    expect(restoredClear.snapshot()).toEqual(clearing.snapshot());
    expect(clearing.nextLevel()).toBe(true);
    expect(restoredClear.nextLevel()).toBe(true);
    expect(restoredClear.state).toEqual(clearing.state);
    expect(restoredClear.snapshot()).toEqual(clearing.snapshot());

    const doomed = makeEngine({
      lives: 1,
      initialBall: { x: WIDTH / 2, y: HEIGHT + RADIUS + 10, vx: 0, vy: 120 },
    });
    expect(doomed.update(20).gameOver).toBe(true);
    expect(doomed.state).toMatchObject({ status: 'gameover', lives: 0 });
    expect(doomed.state.ball.attached).toBe(true);
    const restoredDoomed = BreakoutEngine.fromSnapshot(
      jsonRoundTrip(doomed.snapshot()),
    );
    expect(restoredDoomed.state).toEqual(doomed.state);
    expect(restoredDoomed.snapshot()).toEqual(doomed.snapshot());
    expect(restoredDoomed.update(100)).toEqual(doomed.update(100));
    expect(restoredDoomed.update(100).steps).toBe(0);
  });

  it('restores configuration, injected starting options and restart output', () => {
    const easy = applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, 'easy');
    const original = new BreakoutEngine({
      ...easy,
      rng: createSeededRng(31),
      initialLevel: 3,
      initialBricks: [
        { row: 0, col: 0, points: 25, colorTier: 2 },
        { row: 1, col: 2, points: 7 },
      ],
      initialBall: { x: 120, y: 300, vx: 15, vy: -45 },
    });
    original.movePaddleTo(180);
    original.setPaddleDirection(-1);
    original.update(FIXED_STEP_MS * 2 + 3);

    const saved = jsonRoundTrip(original.snapshot());
    expect(saved.config).toMatchObject({
      lives: 5,
      paddleWidth: 128,
      ballSpeed: 280,
      ballSpeedGain: 30,
      maxBallSpeed: 600,
    });
    expect(saved).toMatchObject({
      initialLevel: 3,
      paddleDirection: -1,
      status: 'running',
    });
    expect(saved.initialBricks).toEqual([
      { row: 0, col: 0, points: 25, colorTier: 2 },
      { row: 1, col: 2, points: 7 },
    ]);
    expect(saved.initialBall).toEqual({ x: 120, y: 300, vx: 15, vy: -45 });

    const restored = BreakoutEngine.fromSnapshot(saved);
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());

    original.restart();
    restored.restart();
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.state.level).toBe(3);
    expect(restored.state.bricks.map((brick) => brick.points)).toEqual([25, 7]);
    expect(restored.state.status).toBe('running');

    const nextConfig = applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, 'hard');
    original.setConfig(nextConfig, 99);
    restored.setConfig(nextConfig, 99);
    expect(restored.state).toEqual(original.state);
    expect(restored.snapshot()).toEqual(original.snapshot());
    expect(restored.state.lives).toBe(2);
    expect(restored.state.ballSpeed).toBe(ballSpeedForLevel(3, nextConfig));
  });

  it('returns defensive snapshots and restores from defensive copies', () => {
    const original = new BreakoutEngine({
      ...applyBreakoutDifficulty(DEFAULT_BREAKOUT_CONFIG, 'easy'),
      rng: createSeededRng(7),
      initialLevel: 2,
      initialBricks: [
        { row: 0, col: 0 },
        { row: 0, col: 1 },
      ],
      initialBall: ballUnderBrick(brickAt(createLevelBricks(1))),
    });
    const clean = jsonRoundTrip(original.snapshot());
    const saved = original.snapshot();
    const restored = BreakoutEngine.fromSnapshot(saved);
    expect(validateBreakoutEngineSnapshot(clean)).toEqual(clean);

    const mutable = saved as unknown as {
      config: { width: number };
      initialBricks: Array<{ row: number }>;
      initialBall: { x: number };
      ball: { x: number };
      bricks: Array<{ x: number }>;
    };
    mutable.config.width = 1;
    mutable.initialBricks[0]!.row = 4;
    mutable.initialBall.x = -1;
    mutable.ball.x = -1;
    mutable.bricks[0]!.x = -1;
    expect(original.snapshot()).toEqual(clean);
    expect(restored.snapshot()).toEqual(clean);

    const defensive = original.snapshot();
    const defensiveMutable = defensive as unknown as {
      config: { width: number };
      initialBricks: Array<{ row: number }>;
      initialBall: { x: number };
      ball: { x: number };
      bricks: Array<{ x: number }>;
    };
    defensiveMutable.config.width = 1;
    defensiveMutable.initialBricks[0]!.row = 4;
    defensiveMutable.initialBall.x = -1;
    defensiveMutable.ball.x = -1;
    defensiveMutable.bricks[0]!.x = -1;
    expect(original.snapshot()).toEqual(clean);
  });

  it('rejects malformed and corrupt snapshots', () => {
    const engine = makeEngine({ rng: createSeededRng(7) });
    expect(engine.start()).toBe(true);
    expect(engine.update(40).steps).toBeGreaterThan(0);
    const snapshot = jsonRoundTrip(engine.snapshot());
    expect(snapshot.accumulatorMs).toBeGreaterThan(0);
    expect(validateBreakoutEngineSnapshot(snapshot)).toEqual(snapshot);

    const readySnapshot = jsonRoundTrip(
      makeEngine({ rng: createSeededRng(9) }).snapshot(),
    );
    const base = snapshot as unknown as Record<string, unknown>;
    const ready = readySnapshot as unknown as Record<string, unknown>;
    const bricks = base.bricks as Array<Record<string, unknown>>;
    const firstBrick = bricks[0];
    if (!firstBrick) {
      throw new Error('Expected a brick in the snapshot.');
    }
    const baseConfig = base.config as Record<string, unknown>;
    const baseBall = base.ball as Record<string, unknown>;
    const readyBall = ready.ball as Record<string, unknown>;

    const corruptions: unknown[] = [
      null,
      undefined,
      [],
      'snapshot',
      3,
      {},
      { ...base, config: undefined },
      { ...base, config: 'nope' },
      { ...base, config: { ...baseConfig, width: undefined } },
      { ...base, config: { ...baseConfig, width: 0 } },
      { ...base, config: { ...baseConfig, paddleWidth: WIDTH + 1 } },
      { ...base, config: { ...baseConfig, lives: 1.5 } },
      { ...base, config: { ...baseConfig, serveAngleDegrees: 90 } },
      { ...base, initialLevel: 0 },
      { ...base, initialLevel: 1.5 },
      { ...base, initialLevel: '1' },
      { ...base, initialBricks: undefined },
      { ...base, initialBricks: [] },
      { ...base, initialBricks: 'nope' },
      { ...base, initialBricks: [{ row: 99, col: 0 }] },
      { ...base, initialBricks: [{ row: 0, col: 0, points: -1 }] },
      { ...base, initialBricks: [{ row: 0, col: 0, colorTier: 1.5 }] },
      { ...base, initialBall: undefined },
      { ...base, initialBall: { x: Number.NaN, y: 0, vx: 0, vy: 0 } },
      { ...base, initialBall: 'nope' },
      { ...base, paddleX: -1 },
      { ...base, paddleX: WIDTH + 1 },
      { ...base, paddleX: '240' },
      { ...base, paddleDirection: 2 },
      { ...base, paddleDirection: 0.5 },
      { ...base, paddleDirection: '1' },
      { ...base, ball: null },
      { ...base, ball: { ...baseBall, x: Number.NaN } },
      { ...base, ball: { ...baseBall, attached: 'no' } },
      { ...base, ball: { ...baseBall, attached: true } },
      { ...base, bricks: 'nope' },
      { ...base, bricks: [{ ...firstBrick, id: -1 }] },
      { ...base, bricks: [firstBrick, { ...firstBrick }] },
      { ...base, bricks: [{ ...firstBrick, x: (firstBrick.x as number) + 1 }] },
      {
        ...base,
        bricks: [{ ...firstBrick, width: (firstBrick.width as number) + 1 }],
      },
      { ...base, bricks: [{ ...firstBrick, row: 999 }] },
      { ...base, bricks: [{ ...firstBrick, col: 999 }] },
      { ...base, bricks: [{ ...firstBrick, colorTier: 99 }] },
      { ...base, bricks: [{ ...firstBrick, points: -1 }] },
      { ...base, bricks: [{ ...firstBrick, id: undefined }] },
      { ...base, bricks: [] },
      { ...base, status: 'levelclear' },
      { ...base, status: 'gameover' },
      { ...base, status: 'paused' },
      { ...base, status: 1 },
      { ...base, score: -1 },
      { ...base, score: '1' },
      { ...base, lives: -1 },
      { ...base, lives: 1.5 },
      { ...base, lives: 99 },
      { ...base, level: 0 },
      { ...base, level: 1.5 },
      { ...base, level: (base.level as number) + 1 },
      { ...base, ballSpeed: 0 },
      { ...base, ballSpeed: 1 },
      { ...base, ballSpeed: '320' },
      { ...base, accumulatorMs: -1 },
      { ...base, accumulatorMs: FIXED_STEP_MS },
      { ...base, accumulatorMs: '0' },
      { ...base, rngState: -1 },
      { ...base, rngState: 0x1_0000_0000 },
      { ...base, rngState: 1.5 },
      { ...base, rngState: '7' },
      {
        ...ready,
        ball: { ...readyBall, x: (readyBall.x as number) + 1 },
      },
      { ...ready, ball: { ...readyBall, vx: 5 } },
      { ...ready, status: 'running' },
      { ...ready, lives: 0 },
    ];

    for (const corrupt of corruptions) {
      expect(validateBreakoutEngineSnapshot(corrupt)).toBeNull();
      expect(() => BreakoutEngine.fromSnapshot(corrupt)).toThrow(
        /Invalid Breakout engine snapshot/,
      );
    }
  });
});
