import { defineSnakePixelCases } from './snake-pixels';

/**
 * The `mobile-webkit` entry point for the shared Snake canvas-pixel cases.
 * The desktop and Pixel 7 entries wire the same module in, so all three
 * engines run the same pixel assertions.
 */
defineSnakePixelCases();
