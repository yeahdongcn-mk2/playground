/**
 * Evidence-only Vite config: builds the harness page below into a standalone
 * `dist-evidence/` instead of the product shell's `dist/`. Both the Before
 * baseline tree and this After tree use this exact config, so the two builds
 * differ only in their `src/` product sources.
 */
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: '.plan/dist-evidence',
    emptyOutDir: true,
    rollupOptions: {
      input: 'evidence/plan-1053-t4/harness.html',
    },
  },
});
