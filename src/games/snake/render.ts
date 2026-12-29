/**
 * Shared Canvas 2D drawing helpers for the Snake single-player and duel
 * scenes. Both scenes paint the same board, grid, food and snake head, so the
 * geometry and command order live here once instead of in both chunks.
 */

import {
  cssColor,
  type Canvas2DRuntime,
} from '../../engine/canvas2d';
import type { Direction } from './engine';

/** Board geometry derived from the canvas size and a snapshot grid size. */
export interface SnakeBoardMetrics {
  readonly size: number;
  readonly pad: number;
  readonly board: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly cellW: number;
  readonly cellH: number;
}

/** Grid size of the snapshot currently being painted. */
export interface SnakeBoardState {
  readonly width: number;
  readonly height: number;
}

/** Optional board palette shared by the single and duel scenes. */
export interface SnakeBoardColors {
  readonly canvas: number;
  readonly board: number;
  readonly grid: number;
  readonly border: number;
}

/** Food palette shared by the single and duel scenes. */
export interface SnakeFoodColors {
  readonly food: number;
  readonly foodGlow: number;
  readonly leaf: number;
}

/** Compute the same board metrics from any snapshot carrying width/height. */
export function snakeBoardMetrics(
  width: number,
  height: number,
  state: SnakeBoardState,
  shiftX = 0,
  shiftY = 0,
): SnakeBoardMetrics {
  const size = Math.max(1, Math.min(width, height));
  const pad = Math.max(12, Math.round(size * 0.0625));
  const board = Math.max(1, size - pad * 2);
  return {
    size,
    pad,
    board,
    offsetX: (width - size) / 2 + shiftX,
    offsetY: (height - size) / 2 + shiftY,
    cellW: board / state.width,
    cellH: board / state.height,
  };
}

/** Paint the board frame and grid lines. */
export function drawSnakeBoard(
  runtime: Canvas2DRuntime,
  state: SnakeBoardState,
  view: SnakeBoardMetrics,
  colors: SnakeBoardColors,
): void {
  runtime.clear(cssColor(colors.canvas));

  const frame = {
    x: view.offsetX + view.pad - 10,
    y: view.offsetY + view.pad - 10,
    width: view.board + 20,
    height: view.board + 20,
  };
  const frameRadius = Math.min(20, view.board * 0.05);

  runtime.drawRoundedRect(frame, frameRadius, {
    fill: cssColor(colors.board),
  });

  for (let x = 0; x <= state.width; x += 1) {
    runtime.drawRect(
      {
        x: view.offsetX + view.pad + x * view.cellW,
        y: view.offsetY + view.pad,
        width: 1,
        height: view.board,
      },
      { fill: cssColor(colors.grid, 0.75) },
    );
  }
  for (let y = 0; y <= state.height; y += 1) {
    runtime.drawRect(
      {
        x: view.offsetX + view.pad,
        y: view.offsetY + view.pad + y * view.cellH,
        width: view.board,
        height: 1,
      },
      { fill: cssColor(colors.grid, 0.75) },
    );
  }

  runtime.drawRoundedRect(frame, frameRadius, {
    stroke: cssColor(colors.border, 0.9),
    lineWidth: 1,
  });
}

/** Paint the pulsing food highlight, dot, glint and leaf. */
export function drawSnakeFood(
  runtime: Canvas2DRuntime,
  state: { readonly food: { readonly x: number; readonly y: number } | null },
  view: SnakeBoardMetrics,
  time: number,
  reduceMotion: boolean,
  colors: SnakeFoodColors,
): void {
  if (!state.food) {
    return;
  }
  const centerX = view.offsetX + view.pad + (state.food.x + 0.5) * view.cellW;
  const centerY = view.offsetY + view.pad + (state.food.y + 0.5) * view.cellH;
  const pulse = reduceMotion
    ? 0
    : Math.sin(time / 220) * Math.max(1, view.cellW * 0.22);
  runtime.drawCircle(
    { x: centerX, y: centerY, radius: Math.min(view.cellW, view.cellH) * 0.55 + pulse },
    { fill: cssColor(colors.foodGlow, 0.16) },
  );
  runtime.drawCircle(
    {
      x: centerX,
      y: centerY,
      radius: Math.min(view.cellW, view.cellH) * 0.3 + pulse * 0.4,
    },
    { fill: cssColor(colors.food) },
  );
  runtime.drawCircle(
    {
      x: centerX - view.cellW * 0.08,
      y: centerY - view.cellH * 0.08,
      radius: Math.max(1.5, Math.min(view.cellW, view.cellH) * 0.07),
    },
    { fill: cssColor(0xffffff, 0.55) },
  );
  runtime.drawEllipse(
    {
      x: centerX + view.cellW * 0.1,
      y: centerY - view.cellH * 0.33,
      radiusX: view.cellW * 0.1,
      radiusY: view.cellH * 0.05,
    },
    { fill: cssColor(colors.leaf) },
  );
}

/** Paint the rounded snake head and its two eyes. */
export function drawSnakeHead(
  runtime: Canvas2DRuntime,
  head: { readonly x: number; readonly y: number },
  direction: Direction,
  view: SnakeBoardMetrics,
  colors: { readonly head: number; readonly eye: number },
  alpha = 1,
): void {
  const x = view.offsetX + view.pad + head.x * view.cellW;
  const y = view.offsetY + view.pad + head.y * view.cellH;
  const radius = Math.max(1.8, view.cellW * 0.075);
  runtime.drawRoundedRect(
    {
      x: x + view.cellW * 0.18,
      y: y + view.cellH * 0.18,
      width: view.cellW * 0.64,
      height: view.cellH * 0.64,
    },
    Math.min(8, view.cellW * 0.25),
    { fill: cssColor(colors.head, alpha) },
  );

  const eyes = eyePositions(direction, x, y, view.cellW, view.cellH);
  runtime.drawCircle(
    { x: eyes[0].x, y: eyes[0].y, radius },
    { fill: cssColor(colors.eye, alpha) },
  );
  runtime.drawCircle(
    { x: eyes[1].x, y: eyes[1].y, radius },
    { fill: cssColor(colors.eye, alpha) },
  );
}

/** Eye centers for one head cell, oriented by the current direction. */
export function eyePositions(
  direction: Direction,
  x: number,
  y: number,
  cellW: number,
  cellH: number,
): readonly [{ x: number; y: number }, { x: number; y: number }] {
  switch (direction) {
    case 'right':
      return [
        { x: x + cellW * 0.72, y: y + cellH * 0.36 },
        { x: x + cellW * 0.72, y: y + cellH * 0.64 },
      ];
    case 'left':
      return [
        { x: x + cellW * 0.28, y: y + cellH * 0.36 },
        { x: x + cellW * 0.28, y: y + cellH * 0.64 },
      ];
    case 'up':
      return [
        { x: x + cellW * 0.36, y: y + cellH * 0.28 },
        { x: x + cellW * 0.64, y: y + cellH * 0.28 },
      ];
    case 'down':
      return [
        { x: x + cellW * 0.36, y: y + cellH * 0.72 },
        { x: x + cellW * 0.64, y: y + cellH * 0.72 },
      ];
  }
}

/** Interpolate two 0xRRGGBB colours channel by channel. */
export function lerpColor(from: number, to: number, t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  const fromR = (from >> 16) & 0xff;
  const fromG = (from >> 8) & 0xff;
  const fromB = from & 0xff;
  const toR = (to >> 16) & 0xff;
  const toG = (to >> 8) & 0xff;
  const toB = to & 0xff;
  const r = Math.round(fromR + (toR - fromR) * clamped);
  const g = Math.round(fromG + (toG - fromG) * clamped);
  const b = Math.round(fromB + (toB - fromB) * clamped);
  return (r << 16) | (g << 8) | b;
}
