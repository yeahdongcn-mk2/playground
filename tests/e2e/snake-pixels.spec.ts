import { defineSnakePixelCases } from './snake-pixels';

/**
 * The desktop Chromium entry point for the shared Snake canvas-pixel cases.
 * The Pixel 7 and WebKit entries are `snake-pixels.mobile.spec.ts` and
 * `snake-pixels.mobile.webkit.spec.ts`; all three wire the same module in.
 */
defineSnakePixelCases();
