/**
 * Types for the shared resume-prompt probe, common assertions and report
 * schema of the Issue #1570 Before / After evidence
 * (`scripts/lib/plan-1570-probe.mjs`).
 */
import type { Page } from '@playwright/test';

/** Fixed dark theme shared by both resume-prompt evidence captures. */
export const PROBE_THEME: 'dark';
/** Fixed reduced-motion mode shared by both resume-prompt evidence captures. */
export const PROBE_REDUCED_MOTION: 'reduce';
/** Fixed locale shared by both resume-prompt evidence captures. */
export const PROBE_LOCALE: 'zh-CN';
/** Fixed timezone shared by both resume-prompt evidence captures. */
export const PROBE_TIMEZONE: 'UTC';
/** Selector of the shared resume-prompt overlay box. */
export const RESUME_PROMPT_SELECTOR: string;

/** Environment defaults recorded in every resume-prompt capture report. */
export const PROBE_ENVIRONMENT: Readonly<{
  theme: 'dark';
  reducedMotion: 'reduce';
  locale: 'zh-CN';
  timezone: 'UTC';
}>;

export class Plan1570ProbeError extends Error {}

/** Rounded bounding box of one resume-prompt button. */
export interface ProbeRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly right: number;
  readonly bottom: number;
}

/** One button inside the resume prompt. */
export interface ProbeButton {
  readonly testid: string;
  readonly text: string;
  readonly className: string;
  readonly hidden: boolean;
  readonly disabled: boolean | null;
  readonly rect: ProbeRect | null;
  readonly minHeight: string;
  readonly display: string;
  readonly visibility: string;
}

/** Pairwise button overlap measurement. */
export interface ProbeOverlapPair {
  readonly left: string;
  readonly right: string;
  readonly overlapArea: number;
}

/** Common run-save envelope fields parsed from localStorage. */
export interface SavedRunEnvelope<TState = unknown> {
  readonly version: unknown;
  readonly gameId: unknown;
  readonly mode: unknown;
  readonly daily: unknown;
  readonly savedAt: unknown;
  readonly state: TState;
}

/** Marker returned when the stored run save cannot be parsed. */
export interface CorruptSavedRun {
  readonly corrupt: true;
}

/** Probe `saved` field: absent (`null`), corrupt or parsed envelope. */
export type ProbedSaved<TState = unknown> =
  | SavedRunEnvelope<TState>
  | CorruptSavedRun
  | null;

/** Viewport dimensions. */
export interface ProbeViewport {
  readonly width: number;
  readonly height: number;
}

/** Document scroll metrics read from `<html>`. */
export interface ProbeDocumentMetrics {
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

/** Browser environment flags read in the page. */
export interface ProbeEnvironmentState {
  readonly prefersDark: boolean;
  readonly prefersReducedMotion: boolean;
  readonly locale: string;
  readonly timezone: string;
}

/** Shared browser-side probe result. */
export interface ResumeProbeResult<TSaved = ProbedSaved> {
  readonly resumePromptPresent: boolean;
  readonly resumePromptHidden: boolean | null;
  readonly promptTitle: string;
  readonly promptBody: string;
  readonly runResumePresent: boolean;
  readonly runDiscardPresent: boolean;
  readonly buttons: ProbeButton[];
  readonly pairs: ProbeOverlapPair[];
  readonly saved: TSaved;
  readonly savedRawPresent: boolean;
  readonly viewport: ProbeViewport;
  readonly document: ProbeDocumentMetrics;
  readonly environment: ProbeEnvironmentState;
}

/** Options for parsing one raw run-save value. */
export interface ParseSavedRunOptions<TState = unknown> {
  /** Project the game-specific `state` from the parsed raw `state`. */
  readonly projectState?: (state: unknown) => TState;
}

/**
 * Parse one raw localStorage run-save value into the common probe envelope.
 * `raw === null` returns `null`; invalid JSON, a non-object value or a state
 * projection failure returns `{ corrupt: true }`.
 */
export function parseSavedRun<TState = unknown>(
  raw: string | null,
  options?: ParseSavedRunOptions<TState>,
): ProbedSaved<TState>;

/** Options for the shared resume-prompt probe. */
export interface ProbeResumeOpeningOptions<TState = unknown> {
  /** Full localStorage key of the game's run save. */
  readonly runKey: string;
  /** Selector of the game's resume-prompt title element. */
  readonly titleSelector: string;
  /** Selector of the game's resume-prompt body element within the prompt. */
  readonly bodySelector: string;
  /** Motion preference passed to the `prefers-reduced-motion` query. */
  readonly reducedMotion?: 'reduce' | 'no-preference';
  /** Selector of the resume-prompt overlay box. */
  readonly promptSelector?: string;
  /** Project the game-specific saved state from the parsed raw state. */
  readonly projectSavedState?: (state: unknown) => TState;
}

/**
 * Collect the shared resume-prompt probe fields from one page. The game script
 * injects its run key, title / body selectors and saved-state projection.
 */
export function probeResumeOpening<TState = unknown>(
  page: Page,
  options: ProbeResumeOpeningOptions<TState>,
): Promise<ResumeProbeResult<ProbedSaved<TState>>>;

/** Phase assertion recorder used by the capture scripts. */
export interface CaptureAsserter {
  readonly assert: (name: string, condition: unknown, detail?: string) => void;
  readonly assertions: string[];
}

/** Create the phase assertion recorder; failures throw `Plan1570ProbeError`. */
export function createCaptureAsserter(label: string): CaptureAsserter;

/** Input for the shared assertions that apply to every capture. */
export interface CommonCaptureAssertionInput {
  readonly errors: readonly string[];
  readonly probe: ResumeProbeResult;
  readonly viewport: ProbeViewport;
  readonly size: ProbeViewport;
  readonly locale?: string;
  readonly timezone?: string;
}

/**
 * Run the shared common assertions: no console/page errors, viewport, PNG size,
 * dark reduced motion, locale/timezone and no horizontal scroll.
 */
export function assertCommonCapture(
  assert: CaptureAsserter['assert'],
  input: CommonCaptureAssertionInput,
): void;

/**
 * Run the shared Before-phase assertions: no resume prompt, no resume / discard
 * entry and no run save.
 */
export function assertNoResumePrompt(
  assert: CaptureAsserter['assert'],
  probe: ResumeProbeResult,
): void;

/** Input for the shared After-phase resume-prompt assertions. */
export interface ResumePromptAssertionInput {
  readonly viewport: ProbeViewport;
  readonly title: string | RegExp;
  readonly body: string | RegExp;
  readonly resumeLabel?: string;
  readonly discardLabel?: string;
}

/**
 * Run the shared After-phase resume-prompt assertions: visible prompt, title
 * and body, entries and labels, button touch / visibility / viewport bounds and
 * pairwise non-overlap.
 */
export function assertResumePrompt(
  assert: CaptureAsserter['assert'],
  probe: ResumeProbeResult,
  input: ResumePromptAssertionInput,
): void;

/** Environment block of `capture-report.json`. */
export interface CaptureReportEnvironment {
  readonly source: 'host' | 'container';
  readonly target: string;
  readonly engine: string;
  readonly dpr: string;
  readonly platform: string;
  readonly expectedPlatform: string;
  readonly imageRepository: string;
  readonly imageTag: string;
  readonly imageDigest: string;
  readonly browserVersion: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
}

/** Options for building the shared capture report environment block. */
export interface BuildCaptureEnvironmentOptions {
  readonly browserVersion: string;
  readonly env?: Record<string, string | undefined>;
  readonly engine?: string;
  readonly target?: string;
  readonly theme?: string;
  readonly reducedMotion?: string;
  readonly locale?: string;
  readonly timezone?: string;
}

/**
 * Build the shared `environment` block of `capture-report.json` from the fixed
 * capture-env contract and the current process environment.
 */
export function buildCaptureEnvironment(
  options: BuildCaptureEnvironmentOptions,
): CaptureReportEnvironment;

/** Shared `capture-report.json` schema. */
export interface CaptureReport<
  TProvenance = Record<string, unknown>,
  TScenario = Record<string, unknown>,
  TCapture = unknown,
> {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly title: string;
  readonly captureCommand: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly provenance: TProvenance;
  readonly environment: CaptureReportEnvironment;
  readonly scenario: TScenario;
  readonly captures: TCapture[];
  readonly assertions: {
    readonly before: Record<string, string[]>;
    readonly after: Record<string, string[]>;
  };
}

/** Options for building the shared `capture-report.json` schema. */
export interface BuildCaptureReportOptions<
  TProvenance = Record<string, unknown>,
  TScenario = Record<string, unknown>,
  TCapture = unknown,
> {
  readonly script: string;
  readonly issue: number;
  readonly subtask: string;
  readonly title: string;
  readonly baselineCommit: string;
  readonly afterCommit: string;
  readonly provenance: TProvenance;
  readonly environment: CaptureReportEnvironment;
  readonly scenario: TScenario;
  readonly captures: TCapture[];
  readonly assertions: {
    readonly before: Record<string, string[]>;
    readonly after: Record<string, string[]>;
  };
}

/**
 * Build the shared `capture-report.json` schema; derives `captureCommand`,
 * `baselineShort` and `afterShort` from the script path and fixed commits.
 */
export function buildCaptureReport<
  TProvenance = Record<string, unknown>,
  TScenario = Record<string, unknown>,
  TCapture = unknown,
>(
  options?: BuildCaptureReportOptions<TProvenance, TScenario, TCapture>,
): CaptureReport<TProvenance, TScenario, TCapture>;
