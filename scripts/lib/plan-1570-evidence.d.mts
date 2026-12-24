/**
 * Types for the shared fixed-archive capture scaffold of the Issue #1570
 * evidence (`scripts/lib/plan-1570-evidence.mjs`).
 */
import type { ChildProcess } from 'node:child_process';
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Page,
} from '@playwright/test';
import type { CaptureScreenshotOptions } from './capture-runtime.mjs';
import type {
  Plan1570AssertionRecorder,
  Plan1570CaptureSettings,
} from './plan-1570-shared.mjs';

export type {
  Plan1570AssertionRecorder,
  Plan1570CaptureSettings,
} from './plan-1570-shared.mjs';

/** Fixed dark / reduced-motion / zh-CN / UTC capture environment. */
export const DEFAULT_CAPTURE_SETTINGS: Readonly<Plan1570CaptureSettings>;

/** Shared stable-frame screenshot options used by both evidence scripts. */
export const DEFAULT_SCREENSHOT_OPTIONS: Readonly<{
  engine: 'chromium';
  animations: 'disabled';
  stableFrames: number;
  stableIntervalMs: number;
  stableAttempts: number;
  fullPage: boolean;
}>;

export class Plan1570EvidenceError extends Error {
  constructor(message: string, options?: ErrorOptions);
}

export function check(condition: unknown, message: string): asserts condition;

export function displayRoot(root: string, repoRoot?: string): string;

export interface Plan1570PathStats {
  isSymbolicLink(): boolean;
  isDirectory(): boolean;
}

export interface Plan1570LinkSharedDependenciesOptions {
  readonly repoRoot?: string;
  readonly nodeModules?: string;
  readonly lstat?: (path: string) => Plan1570PathStats;
  readonly readLink?: (path: string) => string;
  readonly unlink?: (path: string) => void;
  readonly symlink?: (
    target: string,
    path: string,
    type?: 'dir' | 'file' | 'junction',
  ) => void;
}

/**
 * Point `<root>/node_modules` at the shared checkout `node_modules`,
 * replacing a stale symlink and rejecting a real directory.
 */
export function linkSharedDependencies(
  root: string,
  options?: Plan1570LinkSharedDependenciesOptions,
): void;

export type Plan1570ArchivePhase = 'before' | 'after';

export interface Plan1570ArchiveCommits {
  readonly before: string;
  readonly after: string;
}

export interface Plan1570PinnedTree {
  readonly root: string;
  readonly commit: string;
  readonly short: string;
  readonly productTreeSha256: string;
  readonly fileCount: number;
}

export interface Plan1570ProductTreeDigest {
  readonly sha256: string;
  readonly files: Readonly<Record<string, string>>;
}

export interface Plan1570ContentGuardContext {
  readonly phase: Plan1570ArchivePhase;
  readonly root: string;
  readonly shownRoot: string;
  readonly commit: string;
  readonly readSource: (file: string) => string;
  readonly check: typeof check;
}

export type Plan1570ContentGuard = (
  context: Plan1570ContentGuardContext,
) => void;

export interface Plan1570PrepareTreeOptions {
  readonly repoRoot?: string;
  readonly commits: Plan1570ArchiveCommits;
  readonly requiredFiles?: readonly string[];
  readonly contentGuards?: Partial<
    Record<Plan1570ArchivePhase, Plan1570ContentGuard>
  >;
  readonly patches?: Partial<Record<Plan1570ArchivePhase, string>>;
  readonly exists?: (path: string) => boolean;
  readonly readFile?: (path: string, encoding: 'utf8') => string;
  readonly computeDigest?: (root: string) => Plan1570ProductTreeDigest;
}

/**
 * Validate and fingerprint one prepared fixed archive tree, then return its
 * provenance record for `capture-report.json`.
 */
export function prepareTree(
  root: string,
  phase: Plan1570ArchivePhase,
  options: Plan1570PrepareTreeOptions,
): Plan1570PinnedTree;

export interface Plan1570SpawnResult {
  readonly status: number | null;
}

export interface Plan1570BuildTreeOptions {
  readonly repoRoot?: string;
  readonly nodeModules?: string;
  readonly linkOptions?: Plan1570LinkSharedDependenciesOptions;
  readonly spawnSync?: (
    command: string,
    args: readonly string[],
    options: { readonly cwd: string; readonly stdio: 'inherit' },
  ) => Plan1570SpawnResult;
  readonly execPath?: string;
  readonly log?: Pick<Console, 'log'>;
}

/** Link dependencies and run the tree's `vite build` + PWA generation. */
export function buildTree(
  root: string,
  label: string,
  options?: Plan1570BuildTreeOptions,
): {
  readonly build: Plan1570SpawnResult;
  readonly pwa: Plan1570SpawnResult;
};

export interface Plan1570StartPreviewOptions {
  readonly port: number;
  readonly host?: string;
  readonly spawn?: typeof import('node:child_process').spawn;
  readonly execPath?: string;
}

export interface Plan1570PreviewProcess extends ChildProcess {
  readonly stderrText?: () => string;
}

/** Start `vite preview` for one fixed archive tree on a strict port. */
export function startPreview(
  root: string,
  options: Plan1570StartPreviewOptions,
): Plan1570PreviewProcess;

export interface Plan1570StopPreviewOptions {
  readonly graceMs?: number;
}

/** SIGTERM, then SIGKILL after `graceMs`; an already-exited child is a no-op. */
export function stopPreview(
  child: ChildProcess | null | undefined,
  options?: Plan1570StopPreviewOptions,
): Promise<void>;

/** Read a PNG's IHDR dimensions, rejecting a non-PNG header. */
export function screenshotSize(buffer: Buffer | Uint8Array): {
  width: number;
  height: number;
};

/** Attach console-error / pageerror collectors to a page. */
export function attachPageErrorCollectors(page: Page): string[];

/** Fixed lead time between the installed capture clock and the pause target. */
export const CAPTURE_CLOCK_PAUSE_OFFSET_MS: number;

/**
 * Pause a Playwright fake clock at a fixed target derived from the installed
 * time, never from a value read out of the page; returns the pause target.
 * `fixedClock` must match the time passed to `page.clock.install({ time })`,
 * and `offsetMs` must exceed the time elapsed before pausing.
 */
export function pauseCaptureClock(
  page: Page,
  fixedClock: Date | number | string,
  offsetMs?: number,
): Promise<Date>;

/** Re-export of the shared assertion recorder factory. */
export function createAssertionRecorder(
  label: string,
): Plan1570AssertionRecorder;

export interface Plan1570Viewport {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

export interface Plan1570ScenarioContext {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly phase: Plan1570ArchivePhase;
  readonly viewport: Plan1570Viewport;
  readonly origin: string;
  readonly label: string;
  readonly errors: string[];
}

export interface Plan1570ScenarioResult {
  readonly probe: unknown;
  readonly fileName?: string;
  readonly [key: string]: unknown;
}

export interface Plan1570AssertionContext {
  readonly assert: (
    name: string,
    condition: unknown,
    detail?: string,
  ) => void;
  readonly probe: unknown;
  readonly errors: readonly string[];
  readonly size: { readonly width: number; readonly height: number };
  readonly bytes: Buffer;
  readonly viewport: Plan1570Viewport;
  readonly phase: Plan1570ArchivePhase;
  readonly label: string;
  readonly origin: string;
  readonly root: string;
  readonly productTree: Plan1570PinnedTree;
  readonly scenarioResult: Plan1570ScenarioResult;
  readonly fileName: string;
}

export interface Plan1570CaptureRow {
  readonly phase: Plan1570ArchivePhase;
  readonly viewport: string;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly probe: unknown;
  readonly assertions: readonly string[];
  readonly [key: string]: unknown;
}

export interface Plan1570PhaseResult {
  readonly phase: Plan1570ArchivePhase;
  readonly productTree: Plan1570PinnedTree;
  readonly captures: Plan1570CaptureRow[];
  readonly assertions: Record<string, string[]>;
}

export interface Plan1570CapturePhaseOptions {
  readonly repoRoot?: string;
  readonly port: number;
  readonly evidenceDir: string;
  readonly viewports: readonly Plan1570Viewport[];
  readonly screenshotName: (
    phase: Plan1570ArchivePhase,
    viewport: Plan1570Viewport,
  ) => string;
  readonly scenario: (
    context: Plan1570ScenarioContext,
  ) => Plan1570ScenarioResult | Promise<Plan1570ScenarioResult>;
  readonly assertPhase?: (
    context: Plan1570AssertionContext,
  ) => Promise<void> | void;
  readonly settings?: Partial<Plan1570CaptureSettings>;
  readonly screenshotOptions?: Partial<CaptureScreenshotOptions>;
  readonly startPreview?: (
    root: string,
    options: Plan1570StartPreviewOptions,
  ) => Plan1570PreviewProcess;
  readonly stopPreview?: (
    child: ChildProcess | null | undefined,
    options?: Plan1570StopPreviewOptions,
  ) => Promise<void>;
  readonly waitForPreviewServer?: (
    child: ChildProcess,
    options: {
      readonly origin: string;
      readonly port?: number;
      readonly timeoutMs?: number;
      readonly probeIntervalMs?: number;
      readonly probeTimeoutMs?: number;
      readonly serverName?: string;
    },
  ) => Promise<void>;
  readonly createDesktopContext?: (
    browser: Browser,
    options?: BrowserContextOptions,
  ) => Promise<BrowserContext>;
  readonly captureScreenshot?: (
    page: Page,
    name: string,
    options: CaptureScreenshotOptions,
  ) => Promise<void>;
  readonly readFile?: (path: string) => Buffer;
}

/**
 * Capture both viewports of one fixed archive tree through the shared loop,
 * owning the preview lifecycle, desktop contexts, error collection, screenshot
 * rows and assertion map.
 */
export function capturePhase(
  browser: Browser,
  phase: Plan1570ArchivePhase,
  root: string,
  productTree: Plan1570PinnedTree,
  options: Plan1570CapturePhaseOptions,
): Promise<Plan1570PhaseResult>;

export interface Plan1570WriteReportOptions {
  readonly serialize?: (value: unknown) => string;
  readonly writeFile?: (path: string, data: string) => void;
  readonly rename?: (oldPath: string, newPath: string) => void;
  readonly unlink?: (path: string) => void;
}

/**
 * Write `${JSON.stringify(report, null, 2)}\n` through a same-directory
 * temporary file + rename, cleaning the temporary file on failure.
 */
export function writeReportAtomically<T = unknown>(
  filePath: string,
  report: T,
  options?: Plan1570WriteReportOptions,
): string;
