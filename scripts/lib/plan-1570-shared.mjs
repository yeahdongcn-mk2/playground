/**
 * Shared fixed capture contract for the Issue #1570 / #1571 resume evidence.
 *
 * This module is the single source of truth for the fixed capture environment
 * (dark, reduced motion, zh-CN, UTC) and the assertion recorder used by the
 * evidence capture scripts and shared plan-1570 modules. The environment
 * literals are defined once in {@link PLAN_1570_CAPTURE_SETTINGS};
 * {@link PLAN_1570_CAPTURE_ENVIRONMENT} only projects those values into the
 * report field names.
 */

/** Raised when a shared capture contract value or assertion fails. */
export class Plan1570CaptureError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = 'Plan1570CaptureError';
  }
}

/** Fixed dark / reduced-motion / zh-CN / UTC capture environment. */
export const PLAN_1570_CAPTURE_SETTINGS = Object.freeze({
  colorScheme: 'dark',
  reducedMotion: 'reduce',
  locale: 'zh-CN',
  timezoneId: 'UTC',
});

/** Report environment fields derived from {@link PLAN_1570_CAPTURE_SETTINGS}. */
export const PLAN_1570_CAPTURE_ENVIRONMENT = Object.freeze({
  theme: PLAN_1570_CAPTURE_SETTINGS.colorScheme,
  reducedMotion: PLAN_1570_CAPTURE_SETTINGS.reducedMotion,
  locale: PLAN_1570_CAPTURE_SETTINGS.locale,
  timezone: PLAN_1570_CAPTURE_SETTINGS.timezoneId,
});

/**
 * Create the assertion recorder used by one capture phase.
 *
 * Passing assertions are appended to `assertions` in call order. A failing
 * assertion throws {@link Plan1570CaptureError} with the exact
 * `<label>: <name> failed (<detail>)` message (or
 * `<label>: <name> failed` when no detail is supplied) and never appends the
 * failing assertion.
 *
 * @param {string} label
 * @returns {{
 *   assertions: string[],
 *   assert: (name: string, condition: unknown, detail?: string) => void,
 * }}
 */
export function createAssertionRecorder(label) {
  const assertions = [];
  const assert = (name, condition, detail) => {
    if (!condition) {
      throw new Plan1570CaptureError(
        `${label}: ${name} failed${detail ? ` (${detail})` : ''}`,
      );
    }
    assertions.push(name);
  };
  return { assertions, assert };
}
