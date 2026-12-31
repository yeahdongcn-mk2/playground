/**
 * Shared local-time label for one finished round's report card.
 *
 * The label is exactly `YYYY-MM-DD HH:mm` in the machine's local time zone and
 * is derived only from the supplied {@link Date}, so the same instant always
 * produces the same string on the same machine. An invalid date falls back to
 * the report card's own "unknown time" label instead of throwing.
 *
 * Keeping this rule in its own module lets games that only need the label avoid
 * importing the PNG renderer or the save action. This module never reads a
 * clock, storage, browser globals or the network. Its only imports are the
 * pure shared date-key padding helpers and the read-only report-card contract
 * that owns the fallback label.
 */

import { formatClockParts, formatDateKeyParts } from './date-key';
import { REPORT_CARD_PLACEHOLDER } from './report-card';

/**
 * Format one instant as a `YYYY-MM-DD HH:mm` local-time label.
 *
 * @param date Instant to format. Pass `new Date()` to label a round that just
 * finished; the module itself never calls the clock.
 * @returns The local-time label, or {@link REPORT_CARD_PLACEHOLDER.timeLabel}
 * when `date` is invalid.
 */
export function formatReportTimeLabel(date: Date): string {
  if (!Number.isFinite(date.getTime())) {
    return REPORT_CARD_PLACEHOLDER.timeLabel;
  }

  return `${formatDateKeyParts(
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
  )} ${formatClockParts(date.getHours(), date.getMinutes())}`;
}
