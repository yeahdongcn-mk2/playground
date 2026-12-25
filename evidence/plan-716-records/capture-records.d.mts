/**
 * Test surface for the #716 fixed-archive capture entry.
 *
 * The capture script exports its phase and pipeline seams so the guard suite
 * can exercise failure-path cleanup and teardown without launching Vite or
 * Chromium, while the CLI keeps its fixed-tree validation and output.
 */

import type { CaptureEngine } from '../../scripts/lib/capture-runtime.mjs';

export interface Plan716Page {
  readonly name: string;
  readonly hash: string;
  readonly label: string;
}

export interface Plan716Viewport {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
}

export interface Plan716PreparedTree {
  readonly sha256: string;
  readonly fileCount: number;
  readonly rootLabel: string;
}

export interface Plan716CapturePhaseOptions {
  readonly capture?: (
    browser: unknown,
    origin: string,
    phase: string,
    page: Plan716Page,
    viewport: Plan716Viewport,
  ) => Promise<unknown>;
  readonly assertRecord?: (record: unknown) => void;
  readonly unlink?: (path: string) => void;
  readonly log?: { log: (message: string) => void };
}

export interface Plan716CaptureOptions {
  readonly repoRoot?: string;
  readonly env?: Record<string, string | undefined>;
  readonly engine?: CaptureEngine;
  readonly afterCommitArg?: string | null;
  readonly beforeRoot?: string;
  readonly afterRoot?: string;
  readonly prepareBefore?: (root: string) => Plan716PreparedTree;
  readonly prepareAfter?: (root: string) => Plan716PreparedTree;
  readonly build?: (root: string, label: string) => void;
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
  options?: Plan716CapturePhaseOptions,
): Promise<readonly unknown[]>;

export function runCapture(options?: Plan716CaptureOptions): Promise<void>;
