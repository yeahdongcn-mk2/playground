export type Plan1271Phase = 'before' | 'after';
export type Plan1271Game = 'snake' | 'tetris' | '2048' | 'breakout';
export type Plan1271ViewportName = '1440x1000' | '320x640';
export type Plan1271ViewportLabel = 'desktop' | 'mobile';

export interface Plan1271ViewportDefinition {
  readonly label: Plan1271ViewportLabel;
  readonly name: Plan1271ViewportName;
  readonly width: number;
  readonly height: number;
  readonly target: 'desktop';
  readonly deviceScaleFactor: number;
}

export interface Plan1271ScenarioViewport {
  readonly name: Plan1271ViewportName;
  readonly width: number;
  readonly height: number;
}

export interface Plan1271ScenarioContract {
  readonly state: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly deviceScaleFactor: number;
  readonly minTouchTarget: number;
  readonly engine: string;
  readonly screenshot: string;
  readonly mobileScroll: string;
}

export interface Plan1271Environment {
  readonly source: 'container';
  readonly target: 'desktop';
  readonly dpr: string;
  readonly platform: string;
  readonly imageTag: string;
  readonly imageDigest: string;
  [key: string]: unknown;
}

export interface Plan1271ProductTreePin {
  readonly commit: string;
  readonly sha256: string;
  readonly fileCount: number;
}

export interface Plan1271MatrixEntry {
  readonly key: string;
  readonly phase: Plan1271Phase;
  readonly game: Plan1271Game;
  readonly viewport: Plan1271ViewportName;
  readonly route: string;
  readonly hash: string;
  readonly target: 'desktop';
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
  readonly file: string;
}

export interface Plan1271DifficultyLabel {
  readonly difficulty: 'easy' | 'normal' | 'hard';
  readonly text: string;
  readonly pressed: 'true' | 'false';
  readonly height?: number;
  readonly disabled?: boolean;
}

export interface Plan1271SelectorRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly top: number;
  readonly bottom: number;
}

export interface Plan1271Canvas {
  readonly width: number;
  readonly height: number;
  readonly clientWidth: number;
  readonly clientHeight: number;
}

export interface Plan1271Scenario {
  readonly state: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly deviceScaleFactor: number;
  readonly minTouchTarget: number;
  readonly engine: string;
  readonly screenshot: string;
  readonly mobileScroll: string;
  readonly viewports: readonly Plan1271ScenarioViewport[];
  readonly routes: Readonly<Record<Plan1271Game, string>>;
  readonly hashes: Readonly<Record<Plan1271Game, string>>;
  [key: string]: unknown;
}

export interface Plan1271Capture {
  readonly phase: Plan1271Phase;
  readonly game: Plan1271Game;
  readonly viewport: Plan1271ViewportName;
  readonly target: 'desktop';
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
  readonly bytes: number;
  readonly route: string;
  readonly hash: string;
  readonly state: string;
  readonly title: string;
  readonly overlayTitle: string;
  readonly overlayKicker: string;
  readonly statusText: string | null;
  readonly lives: string | null;
  readonly eyebrow: string;
  readonly scrollY: number;
  readonly overflow: number;
  readonly selectorCount: number;
  readonly selectorRole: string | null;
  readonly selectorRect: Plan1271SelectorRect | null;
  readonly selectorVisible: boolean;
  readonly labels: readonly Plan1271DifficultyLabel[];
  readonly pressedCount: number;
  readonly pressedDifficulty: 'normal' | null;
  readonly canvas: Plan1271Canvas;
  [key: string]: unknown;
}

export interface Plan1271CaptureReport {
  readonly issue: 1271;
  readonly script: string;
  readonly subtask: string;
  readonly title: string;
  readonly beforeCommit: Plan1271ProductTreePin;
  readonly afterCommit: Plan1271ProductTreePin;
  readonly scenario: Plan1271Scenario;
  readonly environment: Plan1271Environment;
  readonly captures: readonly Plan1271Capture[];
  [key: string]: unknown;
}

export interface Plan1271Sha256ManifestEntry {
  readonly phase: Plan1271Phase;
  readonly game: Plan1271Game;
  readonly viewport: Plan1271ViewportName;
  readonly file: string;
  readonly sha256: string;
}

export interface ParsePlan1271ProductTreePinOptions {
  label?: string;
  expectedCommit?: string | null;
  expectedSha256?: string | null;
  expectedFileCount?: number | null;
}

export interface ParsePlan1271CaptureReportOptions {
  source?: string;
  expectedAfterCommit?: string | null;
}

export interface AssertPlan1271EvidenceSha256ManifestOptions
  extends ParsePlan1271CaptureReportOptions {
  label?: string;
}

export const PLAN_1271_ISSUE: 1271;
export const PLAN_1271_SUBTASK: 't2';
export const PLAN_1271_EVIDENCE_DIR: string;
export const PLAN_1271_CAPTURE_SCRIPT: string;
export const PLAN_1271_CAPTURE_REPORT: string;
export const BEFORE_BASELINE_COMMIT: string;
export const BEFORE_BASELINE_SHORT: string;
export const AFTER_PRODUCT_COMMIT: string;
export const AFTER_PRODUCT_SHORT: string;
export const BEFORE_TREE_SHA256: string;
export const AFTER_TREE_SHA256: string;
export const BEFORE_FILE_COUNT: number;
export const AFTER_FILE_COUNT: number;
export const GAMES: readonly Plan1271Game[];
export const SCENARIO_ROUTES: Readonly<Record<Plan1271Game, string>>;
export const SCENARIO_HASHES: Readonly<Record<Plan1271Game, string>>;
export const READY_TITLES: Readonly<Record<Plan1271Game, string>>;
export const EYEBROWS: Readonly<Record<Plan1271Game, string>>;
export const STATUS_TEXTS: Readonly<Record<Plan1271Game, string | null>>;
export const LIVES_TEXTS: Readonly<Record<Plan1271Game, string | null>>;
export const PHASES: readonly Plan1271Phase[];
export const MIN_TOUCH_TARGET: number;
export const DIFFICULTY_SELECTOR_CONTRACT: readonly Plan1271DifficultyLabel[];
export const VIEWPORTS: readonly Plan1271ViewportDefinition[];
export const SCENARIO_VIEWPORTS: readonly Plan1271ScenarioViewport[];
export const SCENARIO_CONTRACT: Plan1271ScenarioContract;
export const FIXED_ENVIRONMENT: Plan1271Environment;
export const EVIDENCE_MATRIX: readonly Plan1271MatrixEntry[];

export class Plan1271EvidenceError extends Error {}

export function evidenceMatrixEntry(
  phase: Plan1271Phase,
  game: Plan1271Game,
  viewport: Plan1271ViewportName,
): Plan1271MatrixEntry;
export function parseProductTreePin(
  value: unknown,
  options?: ParsePlan1271ProductTreePinOptions,
): Plan1271ProductTreePin;
export function parseCaptureReport(
  input: unknown,
  options?: ParsePlan1271CaptureReportOptions,
): Plan1271CaptureReport;
export function captureSha256Manifest(
  input: unknown,
  options?: ParsePlan1271CaptureReportOptions,
): Plan1271Sha256ManifestEntry[];
export function assertEvidenceSha256Manifest(
  input: unknown,
  actualSha256ByFile: Readonly<Record<string, unknown>>,
  options?: AssertPlan1271EvidenceSha256ManifestOptions,
): Plan1271Sha256ManifestEntry[];
