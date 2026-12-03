/**
 * Pure adapter from one Zhen Sha final state to the shared report summary.
 *
 * The duel's numbers already live in a settlement and its outcome in the
 * engine status. `./report-card-adapter` is the single place that projects
 * those two inputs onto the shared report-card contract, so this module only
 * forwards the final state and never repeats that mapping. Keeping one mapping
 * means a future card change cannot make the card and the summary disagree.
 *
 * The caller supplies the already formatted time label and this module never
 * reads the wall clock, the DOM or storage, so identical inputs always produce
 * identical summaries. A malformed final state, an unknown status, an empty
 * slash trail or a blank time label falls back to the shared placeholder
 * instead of throwing; the card adapter owns the field-level validation.
 */

import {
  reportSummaryPlaceholder,
  type ReportSummaryAdapter,
} from '../../share/report-summary';
import { toReportCard } from './report-card-adapter';
import type { ZhenShaStatus } from './engine';
import type { ZhenShaSettlement } from './settlement';

/**
 * The final state handed to {@link toReportSummary}.
 *
 * `settlement` holds the duel numbers and its blade-light trail; `status` is
 * the engine's outcome for the same duel.
 */
export interface ZhenShaReportState {
  readonly settlement: ZhenShaSettlement;
  readonly status: ZhenShaStatus;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read the two fields the card adapter needs.
 *
 * Returns null for anything that is not a plain object, so the summary falls
 * back exactly like a malformed settlement would. Field values are deliberately
 * left unvalidated: the card adapter owns that validation and would otherwise
 * be duplicated here. A hostile getter is caught by the caller's try/catch.
 */
function readFinalState(value: unknown): {
  settlement: unknown;
  status: unknown;
} | null {
  if (!isRecord(value)) {
    return null;
  }
  return { settlement: value.settlement, status: value.status };
}

/**
 * Project one Zhen Sha final state plus its caller-formatted time label onto
 * the shared report summary.
 *
 * This adapter adds no mapping of its own: it hands the settlement, status and
 * label to {@link toReportCard}, which owns the game id, title, result,
 * headline perfect count, supporting numbers and accent. An unreadable final
 * state returns a fresh shared placeholder instead of throwing.
 */
export const toReportSummary: ReportSummaryAdapter<ZhenShaReportState> = (
  finalState,
  timeLabel,
) => {
  try {
    const state = readFinalState(finalState as unknown);
    if (state === null) {
      return reportSummaryPlaceholder();
    }

    return toReportCard(
      state.settlement as ZhenShaSettlement,
      state.status as ZhenShaStatus,
      timeLabel,
    );
  } catch {
    // Defensive: a hostile getter must not escape as an exception either.
    return reportSummaryPlaceholder();
  }
};
