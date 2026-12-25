/**
 * Test surface for the #903 fixed-archive capture entry.
 *
 * The capture script exports its archive preparation, build/preview commands
 * and capture pipeline seams so the guard suite can exercise the failure
 * cleanup paths (failed assertions, partial publish and teardown errors)
 * without launching Vite or Chromium.
 */

import type { CaptureEngine } from '../../scripts/lib/capture-runtime.mjs';
import type { ProductTreeDigest } from './provenance.mjs';

export interface Plan903Viewport {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
}

export interface Plan903CaptureRecord {
  readonly name?: string;
  readonly path: string;
  readonly tempPath: string;
  readonly phase?: string;
  readonly viewport?: Plan903Viewport;
  readonly url?: string;
  readonly state?: Record<string, unknown>;
  readonly pageErrors?: readonly string[];
  readonly png?: { readonly width: number; readonly height: number };
  readonly sha256?: string;
}

export interface Plan903PrepareProductRootOptions {
  readonly exists?: (path: string) => boolean;
  readonly expand?: (commit: string, root: string) => unknown;
  readonly linkDependencies?: (root: string) => void;
}

export interface Plan903PrepareProductRootInput {
  readonly commit: string;
  readonly name: string;
}

export interface Plan903BuildTreeOptions {
  readonly exists?: (path: string) => boolean;
  readonly execFile?: (
    file: string,
    args: readonly string[],
    options: { readonly cwd: string; readonly stdio: string },
  ) => unknown;
  readonly viteEntry?: string;
  readonly log?: { log: (message: string) => void };
}

export interface Plan903StartPreviewOptions {
  readonly spawnChild?: (
    command: string,
    args: readonly string[],
    options: { readonly cwd: string; readonly stdio: readonly string[] },
  ) => unknown;
  readonly viteEntry?: string;
  readonly execPath?: string;
}

export interface Plan903CapturePhaseOptions {
  readonly capture?: (
    browser: unknown,
    origin: string,
    phase: string,
    viewport: Plan903Viewport,
  ) => Promise<Plan903CaptureRecord>;
  readonly assertRecord?: (record: Plan903CaptureRecord) => void;
  readonly unlink?: (path: string) => void;
  readonly log?: { log: (message: string) => void };
}

export interface Plan903CaptureOptions {
  readonly repoRoot?: string;
  readonly env?: Record<string, string | undefined>;
  readonly engine?: CaptureEngine;
  readonly afterCommitArg?: string | null;
  readonly beforeRoot?: string;
  readonly afterRoot?: string;
  readonly prepareProductRoot?: (
    root: string,
    input: Plan903PrepareProductRootInput,
  ) => void;
  readonly computeDigest?: (root: string) => ProductTreeDigest;
  readonly assertProductTrees?: (input: {
    readonly beforeRoot: string;
    readonly afterRoot: string;
    readonly beforeActual?: ProductTreeDigest;
    readonly afterActual?: ProductTreeDigest;
  }) => unknown;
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
  readonly launchBrowser?: (engine: unknown) => Promise<unknown>;
  readonly closeBrowser?: (browser: unknown) => Promise<void>;
  readonly capturePhase?: (
    browser: unknown,
    origin: string,
    phase: string,
  ) => Promise<readonly Plan903CaptureRecord[]>;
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

export function prepareProductRoot(
  root: string,
  input: Plan903PrepareProductRootInput,
  options?: Plan903PrepareProductRootOptions,
): void;
export function buildTree(
  root: string,
  label: string,
  options?: Plan903BuildTreeOptions,
): void;
export function startPreview(
  root: string,
  port: number,
  options?: Plan903StartPreviewOptions,
): unknown;
export function capturePhase(
  browser: unknown,
  origin: string,
  phase: string,
  options?: Plan903CapturePhaseOptions,
): Promise<readonly Plan903CaptureRecord[]>;
export function runCapture(options?: Plan903CaptureOptions): Promise<void>;
