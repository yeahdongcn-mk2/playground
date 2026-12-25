/**
 * Test surface for the #1053 work0-t5 fixed-archive capture entry.
 *
 * The capture script exports its phase and pipeline seams so the guard suite
 * can exercise failure-path cleanup and teardown without launching Vite or
 * Chromium, while the CLI keeps its fixed-tree validation and output.
 */

import type { CaptureEngine } from '../../scripts/lib/capture-runtime.mjs';

export interface Plan1053Viewport {
  readonly label: string;
  readonly width: number;
  readonly height: number;
}

export interface Plan1053CapturePhaseOptions {
  readonly capture?: (
    browser: unknown,
    origin: string,
    phase: string,
    viewport: Plan1053Viewport,
  ) => Promise<unknown>;
  readonly assertRecord?: (record: unknown) => void;
  readonly unlink?: (path: string) => void;
  readonly log?: { log: (message: string) => void };
}

export interface Plan1053CaptureOptions {
  readonly repoRoot?: string;
  readonly env?: Record<string, string | undefined>;
  readonly engine?: CaptureEngine;
  readonly beforeRoot?: string;
  readonly afterRoot?: string;
  readonly prepareRoot?: (root: string, phase: string) => void;
  readonly assertFixedTree?: (root: string, phase: string) => void;
  readonly buildTree?: (root: string, label: string) => void;
  readonly startPreview?: (root: string, port: number) => unknown;
  readonly stopServer?: (server: unknown) => Promise<void>;
  readonly assertPort?: (
    port: number,
    host: string,
    options?: { readonly serverName?: string },
  ) => Promise<void>;
  readonly waitForPreview?: (
    server: unknown,
    options: {
      readonly origin: string;
      readonly port: number;
      readonly timeoutMs: number;
    },
  ) => Promise<void>;
  readonly launchBrowser?: (engine: CaptureEngine) => Promise<unknown>;
  readonly closeBrowser?: (browser: unknown) => Promise<void>;
  readonly capture?: (
    browser: unknown,
    origin: string,
    phase: string,
  ) => Promise<readonly unknown[]>;
  readonly assertTargets?: (
    targets: readonly string[],
    context: { readonly source: string },
  ) => void;
  readonly mkdir?: (
    path: string,
    options?: { readonly recursive?: boolean },
  ) => unknown;
  readonly rename?: (from: string, to: string) => void;
  readonly unlink?: (path: string) => void;
  readonly writeFile?: (path: string, content: string) => void;
  readonly log?: { log: (message: string) => void };
}

export function capturePhase(
  browser: unknown,
  origin: string,
  phase: string,
  options?: Plan1053CapturePhaseOptions,
): Promise<readonly unknown[]>;

export function runCapture(options?: Plan1053CaptureOptions): Promise<void>;
