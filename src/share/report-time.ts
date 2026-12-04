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
 * clock, storage, browser globals or the network, and it loads no other module
 * besides the read-only report-card contract that owns the fallback label.
 */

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

  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hours}:${minutes}`;
}
