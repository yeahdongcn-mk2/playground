export type Plan1208Phase = 'before' | 'after';
export type Plan1208Scene = '2048' | 'snake' | 'breakout' | 'tetris' | 'blank';
export type Plan1208ViewportName = '1440x1000' | '320x640';
export type Plan1208ViewportLabel = 'desktop' | 'mobile';

export interface Plan1208ViewportDefinition {
  readonly label: Plan1208ViewportLabel;
  readonly name: Plan1208ViewportName;
  readonly width: number;
  readonly height: number;
  readonly target: 'desktop';
  readonly deviceScaleFactor: number;
}

export interface Plan1208ScenarioViewport {
  readonly name: Plan1208ViewportName;
  readonly width: number;
  readonly height: number;
}

export interface Plan1208ScenarioContract {
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly state: string;
  readonly deviceScaleFactor: number;
}

export interface Plan1208Environment {
  readonly source: 'container';
  readonly target: 'desktop';
  readonly dpr: string;
  readonly platform: string;
  readonly imageTag: string;
  readonly imageDigest: string;
  [key: string]: unknown;
}

export interface Plan1208ProductTreePin {
  readonly commit: string;
  readonly sha256: string;
  readonly fileCount: number;
}

export interface Plan1208MatrixEntry {
  readonly key: string;
  readonly phase: Plan1208Phase;
  readonly scene: Plan1208Scene;
  readonly viewport: Plan1208ViewportName;
  readonly route: string;
  readonly target: 'desktop';
  readonly width: number;
  readonly height: number;
  readonly deviceScaleFactor: number;
  readonly file: string;
}

export interface Plan1208Scenario {
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly state: string;
  readonly deviceScaleFactor: number;
  readonly viewports: readonly Plan1208ScenarioViewport[];
  [key: string]: unknown;
}

export interface Plan1208Capture {
  readonly phase: Plan1208Phase;
  readonly scene: Plan1208Scene;
  readonly viewport: Plan1208ViewportName;
  readonly target: 'desktop';
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
  [key: string]: unknown;
}

export interface Plan1208CaptureReport {
  readonly issue: 1208;
  readonly script: string;
  readonly title: string;
  readonly subtask?: string;
  readonly beforeCommit: Plan1208ProductTreePin;
  readonly afterCommit: Plan1208ProductTreePin;
  readonly scenario: Plan1208Scenario;
  readonly environment: Plan1208Environment;
  readonly captures: readonly Plan1208Capture[];
  [key: string]: unknown;
}

export interface Plan1208Sha256ManifestEntry {
  readonly phase: Plan1208Phase;
  readonly scene: Plan1208Scene;
  readonly viewport: Plan1208ViewportName;
  readonly file: string;
  readonly sha256: string;
}

export interface ParseProductTreePinOptions {
  label?: string;
  expectedCommit?: string | null;
  expectedSha256?: string | null;
}

export interface AssertProductTreePinMatchesManifestOptions {
  pinLabel?: string;
  manifestLabel?: string;
}

export interface ParseCaptureReportOptions {
  source?: string;
  expectedAfterCommit?: string | null;
}

export interface AssertEvidenceSha256ManifestOptions
  extends ParseCaptureReportOptions {
  label?: string;
}

export const PLAN_1208_ISSUE: 1208;
export const PLAN_1208_EVIDENCE_DIR: string;
export const PLAN_1208_CAPTURE_SCRIPT: string;
export const PLAN_1208_CAPTURE_REPORT: string;
export const BEFORE_BASELINE_COMMIT: string;
export const BEFORE_BASELINE_SHORT: string;
export const SCENARIOS: readonly Plan1208Scene[];
export const SCENARIO_ROUTES: Readonly<Record<Plan1208Scene, string>>;
export const PHASES: readonly Plan1208Phase[];
export const VIEWPORTS: readonly Plan1208ViewportDefinition[];
export const SCENARIO_VIEWPORTS: readonly Plan1208ScenarioViewport[];
export const SCENARIO_CONTRACT: Plan1208ScenarioContract;
export const FIXED_ENVIRONMENT: Plan1208Environment;
export const EVIDENCE_MATRIX: readonly Plan1208MatrixEntry[];

export class Plan1208EvidenceError extends Error {}

export function evidenceMatrixEntry(
  phase: Plan1208Phase,
  scene: Plan1208Scene,
  viewport: Plan1208ViewportName,
): Plan1208MatrixEntry;
export function parseProductTreePin(
  value: unknown,
  options?: ParseProductTreePinOptions,
): Plan1208ProductTreePin;
export function assertProductTreePinMatchesManifest(
  pin: unknown,
  manifest: unknown,
  options?: AssertProductTreePinMatchesManifestOptions,
): Plan1208ProductTreePin;
export function parseCaptureReport(
  input: unknown,
  options?: ParseCaptureReportOptions,
): Plan1208CaptureReport;
export function captureSha256Manifest(
  input: unknown,
  options?: ParseCaptureReportOptions,
): Plan1208Sha256ManifestEntry[];
export function assertEvidenceSha256Manifest(
  input: unknown,
  actualSha256ByFile: Readonly<Record<string, unknown>>,
  options?: AssertEvidenceSha256ManifestOptions,
): Plan1208Sha256ManifestEntry[];
