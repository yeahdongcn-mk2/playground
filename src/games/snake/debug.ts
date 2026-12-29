import type { SnakeSnapshot } from './engine';
import type { SnakeDuelSnapshot } from './duel';

export { resolveDebugSeed, resolveDebugTicks } from '../view-runtime';

declare global {
  interface Window {
    /**
     * Test seam. Installed on the Vite dev server, and in production builds
     * only when the page is opened with `?debug=1`.
     */
    __playground?: {
      gameId: 'snake';
      getState: () => SnakeSnapshot;
      /**
       * Read-only duel snapshot exposed by the duel debug seam; returns `null`
       * outside a duel. Optional so the single-player seam stays unchanged.
       */
      readonly getDuelState?: () => SnakeDuelSnapshot | null;
    };
  }
}
