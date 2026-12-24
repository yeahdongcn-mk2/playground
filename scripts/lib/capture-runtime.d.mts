import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Page,
} from '@playwright/test';
import type { ChildProcess } from 'node:child_process';
import type {
  CaptureEnvironmentFingerprint,
  CaptureFingerprintRun,
  CaptureTarget,
} from './capture-env.mjs';
import type { ScreenshotSha256Manifest } from './screenshot-sha256.mjs';

export const WEBKIT_FLAG: string;
export const WEBKIT_NARROW_FLAG: string;
export const WEBKIT_NARROW_BEFORE_FLAG: string;
export const CHROMIUM_ENGINE: 'chromium';
export const WEBKIT_ENGINE: 'webkit';
export const WEBKIT_DEVICE: string;
export const TOUCH_MOBILE_DEVICE: string;

export type CaptureEngine = 'chromium' | 'webkit';

export function parseCaptureEngine(args?: readonly string[]): CaptureEngine;
export function engineLabel(engine: CaptureEngine): 'Chromium' | 'WebKit';
export function launchCaptureBrowser(engine: CaptureEngine): Promise<Browser>;
export function closeCaptureBrowser(browser?: Browser | null): Promise<void>;

export interface LogCaptureEnvironmentOptions {
  env?: Record<string, string | undefined>;
  run?: {
    browserVersion?: string | null;
    nodeVersion?: string;
    playwrightVersion?: string;
    fontPackages?: CaptureEnvironmentFingerprint['fonts'];
  };
}

export function assertContainerCaptureTarget(
  target: CaptureTarget,
  env?: Record<string, string | undefined>,
): void;

export function logCaptureEnvironment(
  target: CaptureTarget,
  browser: Pick<Browser, 'version'>,
  options?: LogCaptureEnvironmentOptions,
): void;

/** Capture targets recorded so far in this process, in first-recording order. */
export function recordedCaptureTargets(): CaptureTarget[];
/** Clear the process-wide recorded set; used by unit tests. */
export function resetRecordedCaptureTargets(): void;

export interface AssertDeclaredCaptureTargetsOptions {
  /** Label of the declaration that is compared, named in the error. */
  source?: string;
  /** Recorded targets to compare; defaults to the process-wide set. */
  recorded?: readonly string[];
}

export function assertAllDeclaredCaptureTargets(
  declared: string | readonly string[] | null | undefined,
  options?: AssertDeclaredCaptureTargetsOptions,
): void;

export function createDesktopContext(
  browser: Browser,
  options?: BrowserContextOptions,
): Promise<BrowserContext>;
export function createMobileContext(
  browser: Browser,
  options?: BrowserContextOptions,
): Promise<BrowserContext>;
export function createTouchMobileContext(
  browser: Browser,
  options?: BrowserContextOptions,
): Promise<BrowserContext>;

export interface StartPreviewServerOptions {
  port: number;
  host?: string;
  entry?: string;
  stdio?: 'ignore' | 'inherit' | Array<'ignore' | 'pipe' | 'inherit'>;
}

export function startPreviewServer(options: StartPreviewServerOptions): ChildProcess;
export function stopPreviewServer(server?: ChildProcess | null): void;

export interface Viewport {
  width: number;
  height: number;
}

export interface PhoneContextOptions {
  viewport?: Viewport;
  screen?: Viewport;
  deviceScaleFactor?: number;
  isMobile?: boolean;
  hasTouch?: boolean;
  colorScheme?: 'dark' | 'light';
  reducedMotion?: 'reduce' | 'no-preference';
}

export interface PhoneContextResult {
  viewport?: Viewport;
  screen?: Viewport;
  deviceScaleFactor?: number;
  isMobile?: boolean;
  hasTouch?: boolean;
  userAgent?: string;
  colorScheme?: 'dark' | 'light';
  reducedMotion?: 'reduce' | 'no-preference';
}

export function phoneContextOptions(
  engine: CaptureEngine,
  options?: PhoneContextOptions,
): PhoneContextResult;
export function createPhoneContext(
  browser: Browser,
  engine: CaptureEngine,
  options?: PhoneContextOptions,
): Promise<BrowserContext>;

export function captureRecord(
  name: string,
  engine: CaptureEngine,
  viewport: Viewport | null | undefined,
  colorScheme?: string,
  reducedMotion?: string,
): string;

/** Replaceable final rename for the atomic write path; unit tests inject a failure. */
export interface CaptureAtomicWriteOperations {
  renameSync?: (oldPath: string, newPath: string) => void;
}

export interface CaptureScreenshotOptions {
  engine: CaptureEngine;
  fullPage?: boolean;
  outputDir?: string;
  colorScheme?: string;
  reducedMotion?: string;
  animations?: 'allow' | 'disabled';
  /** Use the settle-based stable-capture loop (Issue #199); default false. */
  stable?: boolean;
  /**
   * Require this many consecutive byte-identical whole-image frames before
   * writing (default 1 keeps the previous single-shot capture).
   */
  stableFrames?: number;
  /** Delay between stable-frame screenshots, in milliseconds. */
  stableIntervalMs?: number;
  /** Extra frames the stable-frame check may read before failing. */
  stableAttempts?: number;
  /**
   * Bytes a caller already validated (for example against the manifest sha256
   * while resampling a fresh page). The writer skips the screenshot and, for a
   * manifested file, still applies the environment guard and the atomic write;
   * it takes precedence over `stable` / `stableFrames`.
   */
  capturedBytes?: Buffer | Uint8Array;
  /**
   * Validate the manifested environment, then return without capturing or
   * writing (default false). A file no manifest records returns immediately
   * unless `requireRecorded` is set.
   */
  checkOnly?: boolean;
  /**
   * With `checkOnly`, fail when no manifest records the file (default false).
   * Callers that borrow a sibling's entry to guard an unrecorded image use
   * this to fail closed when the entry disappears.
   */
  requireRecorded?: boolean;
  /** Override the target of the context that produced the page (tests / edge cases). */
  target?: CaptureTarget;
  /**
   * Parsed single manifest that bypasses set discovery (tests / compatibility).
   * Precedence is `manifest` > `manifestPath` > the discovered set; `null`
   * keeps the pre-guard behaviour, and omitting it resolves the owning
   * manifest from the discovered set. When it and `manifestPath` are both
   * present, the latter only labels messages and the caller is responsible for
   * it describing this manifest.
   */
  manifest?: ScreenshotSha256Manifest | null;
  /**
   * Read exactly this manifest instead of the discovered set (tests /
   * compatibility). A missing file means the name is unrecorded.
   */
  manifestPath?: string;
  /**
   * Directory the write-time guard discovers sha256 manifests in
   * (`capture-sha256-manifest*.json`). The default is resolved against the
   * repository root; an explicit value is used as given (a relative value
   * resolves against the working directory). A missing directory means every
   * name is unrecorded.
   */
  manifestDir?: string;
  readFile?: (path: string, encoding: 'utf8') => string;
  /** Replaceable atomic rename (unit tests inject a failure). */
  fileOperations?: CaptureAtomicWriteOperations;
  /** Environment used when no context fingerprint is available; defaults to `process.env`. */
  env?: Record<string, string | undefined>;
  /** Extra fingerprint inputs (browser version, font packages) for tests. */
  run?: CaptureFingerprintRun;
  /** Explicit fingerprint; skips the context / env probe. */
  fingerprint?: CaptureEnvironmentFingerprint;
  /** Warning sink for the manifest hash-drift checklist (default `console`). */
  log?: { warn: (message: string) => void };
}

export function captureScreenshot(
  page: Page,
  name: string,
  options: CaptureScreenshotOptions,
): Promise<void>;

export interface ExpectedCaptureSha256Options {
  /**
   * Parsed single manifest that bypasses set discovery (tests / compatibility).
   * Precedence is `manifest` > `manifestPath` > the discovered set; `null`
   * records no evidence, so the lookup returns null. Omit it to resolve the
   * owning manifest from the discovered set.
   */
  manifest?: ScreenshotSha256Manifest | null;
  /**
   * Read exactly this manifest instead of the discovered set (tests /
   * compatibility). A missing file means the name is unrecorded.
   */
  manifestPath?: string;
  /**
   * Directory the sha256 manifests are discovered in
   * (`capture-sha256-manifest*.json`). The default is resolved against the
   * repository root; an explicit value is used as given (a relative value
   * resolves against the working directory).
   */
  manifestDir?: string;
  readFile?: (path: string, encoding: 'utf8') => string;
}

/**
 * The sha256 recorded for `name` in its owning screenshot manifest, or null
 * when no manifest in the set records the file (for example a trimmed
 * checkout).
 */
export function expectedCaptureSha256(
  name: string,
  options?: ExpectedCaptureSha256Options,
): string | null;

/** Fresh pages the manifest-resample capture may sample before failing. */
export const MANIFEST_CAPTURE_ATTEMPTS: number;

export interface CaptureManifestedLog {
  warn: (message: string) => void;
  log?: (message: string) => void;
}

export interface CaptureManifestedScreenshotOptions<Sample = unknown> {
  name: string;
  engine: CaptureEngine;
  fullPage?: boolean;
  /** Return one fresh page for this sample. */
  openPage: () => Promise<Page>;
  /**
   * Set up the target state and run its paint seams on the sampled page. The
   * returned value is the sample payload (for example `{ probe, errors }`) the
   * helper returns for the accepted sample.
   */
  prepare: (page: Page) => Promise<Sample> | Sample;
  /** Capture the sample's bytes; defaults to a single screenshot. */
  captureBytes?: (page: Page) => Promise<Buffer | Uint8Array>;
  /** Run once on the first sample, before `prepare`; use for the environment preflight. */
  checkEnvironment?: (page: Page) => Promise<void> | void;
  /** Write a canonical match; defaults to `captureScreenshot` with `capturedBytes`. */
  write?: (page: Page, bytes: Buffer) => Promise<void> | void;
  /** Close one sampled page; defaults to `page.close()`. */
  closePage?: (page: Page) => Promise<void> | void;
  attempts?: number;
  allowNewBytes?: boolean;
  expectedSha256?: string | null;
  /**
   * Tail advice after the miss error's `Nothing was written.` prefix. Pass a
   * caller-specific next step when the capture flow does not support
   * `--allow-new-bytes` or manifest updates; omitting it keeps that default.
   */
  missHint?: string;
  /**
   * Additional sha256 values accepted as byte-stable equivalent rasters. A
   * sample matching one of these is returned without calling `write`, so the
   * committed canonical bytes stay untouched.
   */
  equivalentSha256s?: readonly string[];
  log?: CaptureManifestedLog;
}

/**
 * Sample fresh pages until the screenshot bytes equal the manifest sha256
 * (which calls `write`) or a listed equivalent sha256 (which skips `write`),
 * then return the accepted sample returned by `prepare`; throw without writing
 * when no sample matches.
 */
export function captureManifestedScreenshot<Sample = void>(
  options: CaptureManifestedScreenshotOptions<Sample>,
): Promise<Sample>;

/** Consecutive whole-image frames the WebKit READY capture must repeat. */
export const READY_CAPTURE_STABLE_FRAMES: number;

/** Delay between the WebKit READY stability frames, in milliseconds. */
export const READY_CAPTURE_STABLE_INTERVAL_MS: number;

/** Extra frames the WebKit READY stability check may read before failing. */
export const READY_CAPTURE_STABLE_ATTEMPTS: number;

export interface CaptureStableFramesBytesOptions {
  /** Name used in the failure message. */
  name: string;
  fullPage?: boolean;
  animations?: 'allow' | 'disabled';
  /** Consecutive byte-identical frames required; `1` is a single screenshot. */
  stableFrames: number;
  /** Delay between frames, in milliseconds. */
  stableIntervalMs: number;
  /** Extra frames read after the first one before failing. */
  stableAttempts: number;
}

/**
 * Screenshot until `stableFrames` consecutive whole-image frames are
 * byte-identical and return those bytes (throws instead of returning a
 * transient frame). Exported for the manifest resampler, which compares a
 * freshly sampled page's bytes with the recorded sha256 before writing.
 */
export function captureStableFramesBytes(
  page: Page,
  options: CaptureStableFramesBytesOptions,
): Promise<Buffer>;

/** Animation frames the shared capture settle seam waits for. */
export const CAPTURE_SETTLE_FRAMES: number;
/** Screenshots the settle-based stable-capture loop may take before giving up. */
export const CAPTURE_STABLE_ATTEMPTS: number;

export interface CaptureStableBytesOptions {
  fullPage?: boolean;
  animations?: 'allow' | 'disabled';
  /** Total screenshots allowed; at least 2 (default {@link CAPTURE_STABLE_ATTEMPTS}). */
  attempts?: number;
  /** Settle seam run between screenshots; defaults to {@link settleCapturePaint}. */
  settle?: (page: Page) => Promise<void>;
}

/**
 * Capture until two consecutive screenshots are byte-identical; throws if the
 * page never settles within `attempts` screenshots.
 */
export function captureStableBytes(
  page: Page,
  options?: CaptureStableBytesOptions,
): Promise<Buffer>;


/** Fallback wait after those frames, in milliseconds. */
export const CAPTURE_SETTLE_TIMEOUT_MS: number;

/** Wait until fonts, two animation frames and a short fallback timeout settle. */
export function settleCapturePaint(page: Page): Promise<void>;

export interface SettleWebkitReadyPaintOptions {
  /** Scroll distance used to force the sticky header repaint; defaults to 200. */
  offset?: number;
}

/**
 * Repaint the sticky site header with a scroll round-trip, then settle fonts
 * and frames before a WebKit capture (2048 and snake READY, minesweeper
 * READY/scores-win).
 */
export function settleWebkitReadyPaint(
  page: Page,
  options?: SettleWebkitReadyPaintOptions,
): Promise<void>;

export interface RepaintWebkitReadyOverlayOptions {
  /** Settle seam run after the repaint; defaults to {@link settleCapturePaint}. */
  settle?: (page: Page) => Promise<void>;
}

/**
 * Hide the overlay (the READY card, the minesweeper loss panel or the
 * minesweeper scores win card) for two frames and restore it, then settle, so
 * its backdrop is painted on the canonical path instead of a load-dependent
 * composite.
 */
export function repaintWebkitReadyOverlay(
  page: Page,
  options?: RepaintWebkitReadyOverlayOptions,
): Promise<void>;
