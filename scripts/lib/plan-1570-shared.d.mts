/**
 * Types for the shared fixed capture contract of the Issue #1570 / #1571
 * resume evidence (`scripts/lib/plan-1570-shared.mjs`).
 */

/** Fixed dark / reduced-motion / zh-CN / UTC capture environment. */
export interface Plan1570CaptureSettings {
  readonly colorScheme: 'dark';
  readonly reducedMotion: 'reduce';
  readonly locale: 'zh-CN';
  readonly timezoneId: 'UTC';
}

/** Report environment fields derived from the fixed capture settings. */
export interface Plan1570CaptureEnvironment {
  readonly theme: 'dark';
  readonly reducedMotion: 'reduce';
  readonly locale: 'zh-CN';
  readonly timezone: 'UTC';
}

/** Fixed dark / reduced-motion / zh-CN / UTC capture environment. */
export const PLAN_1570_CAPTURE_SETTINGS: Readonly<Plan1570CaptureSettings>;

/** Report environment fields derived from the fixed capture settings. */
export const PLAN_1570_CAPTURE_ENVIRONMENT: Readonly<Plan1570CaptureEnvironment>;

export class Plan1570CaptureError extends Error {
  constructor(message: string, options?: ErrorOptions);
}

export interface Plan1570AssertionRecorder {
  readonly assertions: string[];
  readonly assert: (
    name: string,
    condition: unknown,
    detail?: string,
  ) => void;
}

/** Create the assertion recorder used by one capture phase. */
export function createAssertionRecorder(
  label: string,
): Plan1570AssertionRecorder;
