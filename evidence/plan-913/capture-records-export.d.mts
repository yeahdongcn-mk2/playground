/**
 * Test surface for the #913 fixed-archive capture entry.
 *
 * The capture script exports its archive preparation and pipeline seams so the
 * guard suite can exercise drift rejection and verify the roots handed to the
 * builds and preview servers without launching Vite or Chromium.
 */

import type { CaptureEngine } from '../../scripts/lib/capture-runtime.mjs';

export interface Plan913TreeDigest {
  readonly sha256: string;
  readonly fileCount: number;
}

export interface Plan913Viewport {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
}

export interface Plan913CapturePhaseOptions {
  readonly capture?: (
    browser: unknown,
    origin: string,
    phase: string,
    viewport: Plan913Viewport,
  ) => Promise<unknown>;
  readonly assertRecord?: (record: unknown) => void;
  readonly unlink?: (path: string) => void;
  readonly log?: { log: (message: string) => void };
}

export interface Plan913PrepareAfterOptions {
  readonly computeDigest?: (root: string) => {
    readonly sha256: string;
    readonly files: Record<string, string>;
  };
  readonly linkDependencies?: (root: string) => void;
}

export interface Plan913BuildTreeOptions {
  readonly exists?: (path: string) => boolean;
  readonly execFile?: (
    file: string,
    args: readonly string[],
    options: { readonly cwd: string; readonly stdio: string },
  ) => unknown;
  readonly viteEntry?: string;
  readonly log?: { log: (message: string) => void };
}

export interface Plan913StartPreviewOptions {
  readonly spawnChild?: (
    command: string,
    args: readonly string[],
    options: { readonly cwd: string; readonly stdio: readonly string[] },
  ) => unknown;
  readonly viteEntry?: string;
  readonly execPath?: string;
}

export interface Plan913CaptureOptions {
  readonly repoRoot?: string;
  readonly env?: Record<string, string | undefined>;
  readonly engine?: CaptureEngine;
  readonly beforeRoot?: string;
  readonly afterRoot?: string;
  readonly prepareBefore?: (root: string) => void;
  readonly prepareAfter?: (root: string) => Plan913TreeDigest;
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
    options: { readonly origin: string; readonly port: number; readonly timeoutMs: number },
  ) => Promise<void>;
  readonly launchBrowser?: (engine: unknown) => Promise<unknown>;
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

export function prepareAfterRoot(
  afterRoot: string,
  options?: Plan913PrepareAfterOptions,
): Plan913TreeDigest;
export function buildTree(
  root: string,
  label: string,
  options?: Plan913BuildTreeOptions,
): void;
export function startPreview(
  root: string,
  port: number,
  options?: Plan913StartPreviewOptions,
): unknown;
export function capturePhase(
  browser: unknown,
  origin: string,
  phase: string,
  options?: Plan913CapturePhaseOptions,
): Promise<readonly unknown[]>;
export function runCapture(options?: Plan913CaptureOptions): Promise<void>;
