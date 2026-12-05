/**
 * Shared, silent write entry point for the local report history ("战绩册").
 *
 * #718 needs six game-over sites to append one already-built
 * {@link ReportCard} without each game re-implementing storage handling. This
 * module is that single seam: it forwards the card and the caller-injected time
 * to {@link createReportHistory}, which owns the storage shape, validation,
 * content deduplication and the 30-record cap.
 *
 * The wrapper deliberately does nothing else. It never builds a card, reads
 * game state or the DOM, draws a canvas, touches the network, changes a save
 * button or alters gameplay. Missing storage, a card that fails the shared
 * contract, an unusable time and a duplicate card all stay silent, so a
 * finished game never breaks because its record could not be saved.
 */

import type { StorageService } from '../core/storage';
import type { ReportCard } from '../share/report-card';
import { createReportHistory } from '../share/report-history';

/**
 * Append one already-generated report card to the local report history.
 *
 * `at` is the caller-injected save time in milliseconds since the epoch and
 * defaults to the current clock. Appending a card whose content already exists
 * is a no-op even when `at` differs, because the record identity is the card
 * content and deduplication belongs to {@link ReportHistory.append}.
 *
 * The function never throws and returns nothing: a missing storage, a storage
 * that fails to read or write, an invalid card or an unusable time is skipped
 * without surfacing an error to the game-over path.
 */
export function recordReportCard(
  card: ReportCard,
  storage: StorageService | null | undefined,
  at: number = Date.now(),
): void {
  if (storage === null || storage === undefined) {
    return;
  }

  try {
    createReportHistory(storage).append(card, at);
  } catch {
    // A finished game must never fail because its record could not be saved.
  }
}
