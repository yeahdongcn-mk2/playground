/**
 * Shared, silent write entry point for the local report history ("战绩册").
 *
 * #718 needs six game-over sites to append one already-built
 * {@link ReportCard} without each game re-implementing storage handling. This
 * module is that single seam: it forwards the card and the caller-injected time
 * to {@link createReportHistory}, which owns the storage shape, validation,
 * content deduplication and the 30-record cap.
 *
 * The wrapper deliberately does nothing else for the history write. It never
 * builds a card, reads game state or the DOM, draws a canvas, touches the
 * network, changes a save button or alters gameplay. Missing storage, a card
 * that fails the shared contract, an unusable time and a duplicate card all
 * stay silent, so a finished game never breaks because its record could not be
 * saved.
 *
 * #834 adds {@link recordDaily}, the same silent seam for the daily check-in
 * list. It forwards one round's date key and already-built card to
 * {@link createDailyRecords}, which owns the storage shape, validation and the
 * first-write-wins rule; the wrapper stays just as thin and silent.
 *
 * #967 also advances the local achievement progress from these same two seam
 * calls: one finished round per {@link recordReportCard} when the card carries
 * one of the six tracked game ids, and one daily check-in day only when the
 * daily list first accepts a date. The achievement write and the list write
 * each have their own try/catch, so neither error escapes into the other and
 * neither makes the game-over path throw. A play is still counted when the
 * report history rejects the card or the time, because every settlement call
 * first records one play; a card whose `gameId` is `blank` or `unknown`, or a
 * null card, is not a tracked game and counts no play.
 */

import type { StorageService } from '../core/storage';
import {
  recordAchievementDailyDay,
  recordAchievementPlay,
} from '../share/achievements';
import type { DailyGameId } from '../share/daily';
import { createDailyRecords } from '../share/daily-record';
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
 * without surfacing an error to the game-over path. Achievement progress is
 * advanced first, before the card and the time are validated, so a card the
 * history rejects or a non-finite `at` still counts one played round when the
 * card's `gameId` is one of the six tracked games; only the history write is
 * skipped. `blank`, `unknown` and a null card are not tracked game ids and
 * count no play. The two writes are isolated: an error in one never escapes
 * into the other, so a failing achievement store still leaves the report saved
 * and vice versa.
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
    recordAchievementPlay(card.gameId, storage);
  } catch {
    // Achievement progress is best-effort; the report history still goes in.
  }

  try {
    createReportHistory(storage).append(card, at);
  } catch {
    // A finished game must never fail because its record could not be saved.
  }
}

/**
 * Save one day's first finished daily round to the local daily records.
 *
 * `date` is the caller-injected local `YYYY-MM-DD` key, `gameId` the game that
 * date rotates to and `card` the already-built report card. The first accepted
 * write for a date wins: a later result on the same day is ignored by the
 * daily record store and leaves the stored payload untouched, so replaying a
 * round never changes that day's record.
 *
 * The function never throws and returns nothing: a missing storage, a storage
 * that fails to read or write, an invalid date, an unknown game or an unusable
 * card is skipped without surfacing an error to the game-over path. The daily
 * check-in count only advances when the list accepted the date for the first
 * time, so a replay or a refreshed page never adds a second day.
 */
export function recordDaily(
  date: string,
  gameId: DailyGameId,
  card: ReportCard,
  storage: StorageService | null | undefined,
): void {
  if (storage === null || storage === undefined) {
    return;
  }

  let accepted = false;
  try {
    accepted = createDailyRecords(storage).add(date, gameId, card);
  } catch {
    // A finished daily round must never fail because its record could not be saved.
  }

  if (!accepted) {
    return;
  }

  try {
    recordAchievementDailyDay(storage);
  } catch {
    // Achievement progress is best-effort; the daily record is already saved.
  }
}
