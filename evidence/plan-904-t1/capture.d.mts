/**
 * Test surface for the #904 t1 capture entry.
 *
 * The capture script exports its phase and pipeline seams so the guard suite
 * can exercise failure-path cleanup and teardown without launching Vite or
 * Chromium, while the CLI keeps its flags, fixed-tree check and output.
 */

import type { CaptureEngine } from '../../scripts/lib/capture-runtime.mjs';

export interface Plan904Viewport {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
}

export interface Plan904CaptureRecord {
  readonly name: string;
  readonly path: string;
  readonly tempPath: string;
  readonly phase: string;
  readonly scenario: string;
  readonly viewport: Plan904Viewport;
  readonly url: string;
  readonly state: Record<string, unknown>;
  readonly pageErrors: readonly string[];
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
}

export interface Plan904CapturePhaseOptions {
  readonly capture?: (
    browser: unknown,
    origin: string,
    phase: string,
    viewport: Plan904Viewport,
    state: string,
  ) => Promise<Plan904CaptureRecord>;
  readonly assertRecord?: (record: Plan904CaptureRecord) => void;
  readonly unlink?: (path: string) => void;
  readonly log?: { log: (message: string) => void };
}

export interface Plan904CaptureOptions {
  readonly repoRoot?: string;
  readonly env?: Record<string, string | undefined>;
  readonly engine?: CaptureEngine;
  readonly afterCommitArg?: string | null;
  readonly beforeRoot?: string;
  readonly prepareBeforeRoot?: (root: string) => void;
  readonly afterCommit?: (
    afterCommitArg: string | null,
    repoRoot: string,
  ) => string;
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
  readonly capturePhase?: (
    browser: unknown,
    origin: string,
    phase: string,
  ) => Promise<readonly Plan904CaptureRecord[]>;
  readonly captureAfterImportStates?: (
    browser: unknown,
    origin: string,
  ) => Promise<readonly Plan904CaptureRecord[]>;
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
  options?: Plan904CapturePhaseOptions,
): Promise<readonly Plan904CaptureRecord[]>;

export function captureAfterImportStates(
  browser: unknown,
  origin: string,
  options?: Plan904CapturePhaseOptions,
): Promise<readonly Plan904CaptureRecord[]>;

export function runCapture(options?: Plan904CaptureOptions): Promise<void>;
