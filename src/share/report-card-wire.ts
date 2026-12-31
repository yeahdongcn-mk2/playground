/**
 * Shared report-card field validation for the share-link wire formats.
 *
 * The implementation lives in {@link ./link-codec} so every link shares one
 * pure codec chunk; this module keeps the stable import site for link callers.
 */

export { validateReportCardWire } from './link-codec';
export type {
  ReportCardWireError,
  ReportCardWireFieldOrder,
  ReportCardWireOptions,
  ReportCardWireResult,
} from './link-codec';
