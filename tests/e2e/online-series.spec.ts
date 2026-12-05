import type { Page } from '@playwright/test';

import { getDifficulty } from '../../src/games/minesweeper/difficulty';
import { createMatchEngine } from '../../src/games/minesweeper/online/adapter';
import type {
  EndMessage,
  RoomStateMessage,
} from '../../src/games/minesweeper/online/types';
import { expect, test } from './fixtures';
import {
  createOnlineRoom,
  createServerFrameRecorder,
  expectedFirstMoverId,
  joinOnlineRoom,
  latestRoomState,
  latestSeriesView,
  openOnlineRoom,
  readSeriesPage,
  reconnectSeat,
  revealCell,
  seriesView,
  seriesWins,
  setOnlineReady,
  startNextRound,
  startOnlineMatch,
  waitForMatchEnd,
  waitForMyTurn,
  waitForRoomPhase,
  waitForSeriesDecided,
  waitForSeriesRound,
  waitForSeriesScore,
  type ServerFrameRecorder,
  type SeriesFrameState,
  type SeriesSeats,
  type WaitForServerMessageOptions,
} from './minesweeper-online-helpers';
import { ONLINE_ROOM_MANAGER_OPTIONS } from './online-room-server';

/**
 * Two-browser best-of-three series contract for online Minesweeper (#554).
 *
 * The room page already renders the series score / round / verdict (#640) and
 * the e2e helpers already expose the frame and page readers (#569); this spec
 * is the missing end-to-end proof that those pieces agree with the real room
 * service across three rounds, a reconnect and a rematch.
 *
 * Determinism: the test launcher fixes `ONLINE_ROOM_MANAGER_OPTIONS.createSeed`
 * for every round. The spec replays the same seed through the same engine to
 * pre-compute one opening cell and one hidden mine. Both seats then open on
 * that cell, so the first mover always survives the opening reveal and the
 * second mover always steps on the pre-computed mine. That makes the winner of
 * each round deterministic without touching production code.
 */

/** Board preset the create form selects by default. */
const CONFIG = getDifficulty('beginner');

/** Fixed seed the test launcher hands to every round. */
const SERIES_SEED = ONLINE_ROOM_MANAGER_OPTIONS.createSeed();

type SeatRole = 'host' | 'guest';

interface Seat {
  readonly role: SeatRole;
  readonly page: Page;
  readonly recorder: ServerFrameRecorder;
}

interface Cell {
  readonly row: number;
  readonly col: number;
}

interface RoundPlan {
  /** Cell the first mover reveals; it is always inside the safe zone. */
  readonly opening: Cell;
  /** Hidden mine the second mover reveals to end the round. */
  readonly mine: Cell;
}

interface RoundExpectation {
  readonly round: number;
  readonly firstMover: SeatRole;
  readonly winner: SeatRole;
  readonly hostWins: number;
  readonly guestWins: number;
}

/**
 * Host wins rounds 1 and 3, the guest wins round 2, and the host therefore
 * takes the series 2:1 in round 3. The first mover alternates host/guest/host
 * and the second mover loses each round by the pre-computed mine.
 */
const ROUND_EXPECTATIONS: readonly RoundExpectation[] = [
  { round: 1, firstMover: 'host', winner: 'host', hostWins: 1, guestWins: 0 },
  { round: 2, firstMover: 'guest', winner: 'guest', hostWins: 1, guestWins: 1 },
  { round: 3, firstMover: 'host', winner: 'host', hostWins: 2, guestWins: 1 },
];

/**
 * Replay the launcher seed once per candidate opening until a reveal leaves a
 * hidden mine; that opening can never win the round immediately. The first
 * matching cell is stable because the engine, config and seed are fixed.
 */
function planRound(): RoundPlan {
  for (let row = 0; row < CONFIG.rows; row += 1) {
    for (let col = 0; col < CONFIG.cols; col += 1) {
      const engine = createMatchEngine(CONFIG, SERIES_SEED);
      const result = engine.reveal(row, col);
      if (result.status !== 'playing') {
        continue;
      }
      const mine = engine.state.board
        .flat()
        .find((cell) => cell.mine && !cell.revealed);
      if (mine !== undefined) {
        return { opening: { row, col }, mine: { row: mine.row, col: mine.col } };
      }
    }
  }
  throw new Error(
    `seed ${String(SERIES_SEED)} has no opening that leaves a hidden mine`,
  );
}

function seatFor(seats: { readonly host: Seat; readonly guest: Seat }, role: SeatRole): Seat {
  return role === 'host' ? seats.host : seats.guest;
}

function playerIdFor(role: SeatRole, seats: SeriesSeats): string {
  return role === 'host' ? seats.hostId : seats.opponentId;
}

function requireMatchId(state: RoomStateMessage): string {
  if (state.matchId === null) {
    throw new Error('a playing room_state must carry a match id');
  }
  return state.matchId;
}

function requireSeries(state: RoomStateMessage): SeriesFrameState {
  if (state.series === undefined) {
    throw new Error(`match ${requireMatchId(state)} has no series state`);
  }
  return state.series;
}

/** Wait for one `room_state` accepted by `predicate`. */
async function waitForRoomState(
  seat: Seat,
  predicate: (state: RoomStateMessage) => boolean,
  options: WaitForServerMessageOptions = {},
): Promise<RoomStateMessage> {
  const message = await seat.recorder.waitForServerMessage(
    (candidate) => candidate.type === 'room_state' && predicate(candidate),
    options,
  );
  if (message.type !== 'room_state') {
    throw new Error('the recorder returned a non-room_state message');
  }
  return message;
}

/** Wait for the playing `room_state` of one round; old rounds do not match. */
async function waitForPlayingRound(
  seat: Seat,
  round: number,
): Promise<RoomStateMessage> {
  return await waitForRoomState(
    seat,
    (state) =>
      state.state === 'playing' &&
      state.matchId !== null &&
      state.series?.round === round,
  );
}

/** Wait for the finished `room_state` that recorded `round` in its history. */
async function waitForFinishedRound(
  seat: Seat,
  round: number,
): Promise<RoomStateMessage> {
  return await waitForRoomState(
    seat,
    (state) =>
      state.state === 'finished' &&
      state.series?.history.length === round,
  );
}

/** Wait for the `end` of `matchId` produced after `afterMessageCount` frames. */
async function waitForEnd(
  seat: Seat,
  matchId: string,
  afterMessageCount: number,
): Promise<EndMessage> {
  const message = await seat.recorder.waitForServerMessage(
    (candidate) => candidate.type === 'end' && candidate.matchId === matchId,
    { afterMessageCount },
  );
  if (message.type !== 'end') {
    throw new Error('the recorder returned a non-end message');
  }
  return message;
}

/**
 * Assert the series frame broadcast when a round starts.
 *
 * The frame still carries the previous round's score and history, because the
 * new round has not been recorded yet; only the round counter and the first
 * mover have advanced.
 */
function expectPlayingSeriesFrame(
  series: SeriesFrameState,
  expected: RoundExpectation,
  seats: SeriesSeats,
): void {
  const view = seriesView(series, seats);
  const previous = expected.round === 1 ? null : ROUND_EXPECTATIONS[expected.round - 2];

  expect(view.round).toBe(expected.round);
  expect(view.firstMoverId).toBe(expectedFirstMoverId(expected.round, seats));
  expect(view.firstMoverId).toBe(playerIdFor(expected.firstMover, seats));
  expect(view.hostWins).toBe(previous?.hostWins ?? 0);
  expect(view.opponentWins).toBe(previous?.guestWins ?? 0);
  expect(view.decided).toBe(false);
  expect(view.winnerId).toBeNull();
  expect(view.history).toHaveLength(expected.round - 1);
}

/** Assert the authoritative finished series frame after one round. */
function expectFinishedSeriesFrame(
  series: SeriesFrameState,
  expected: RoundExpectation,
  seats: SeriesSeats,
): void {
  const view = seriesView(series, seats);
  const expectedMover = expectedFirstMoverId(expected.round, seats);
  const decided = expected.round === 3;

  expect(view.round).toBe(expected.round);
  expect(view.firstMoverId).toBe(expectedMover);
  expect(view.hostWins).toBe(expected.hostWins);
  expect(view.opponentWins).toBe(expected.guestWins);
  expect(view.decided).toBe(decided);
  expect(view.winnerId).toBe(decided ? playerIdFor(expected.winner, seats) : null);
  expect(view.history).toHaveLength(expected.round);
  expect(view.history.at(-1)).toMatchObject({
    round: expected.round,
    matchId: expect.any(String),
    firstMoverId: expectedMover,
    winnerId: playerIdFor(expected.winner, seats),
    loserId: playerIdFor(
      expected.winner === 'host' ? 'guest' : 'host',
      seats,
    ),
    reason: 'mine-hit',
  });
}

/**
 * Assert both seats' rendered score and round against the authoritative counts.
 *
 * `series-score` is self-first (`<self> : <opponent>`), so the host reads
 * `1 : 0` where the guest reads `0 : 1`; the round and decided text are
 * viewer-independent. Waiting for the score first is safe because one render
 * pass paints the whole series block.
 */
async function expectPageSeries(
  seats: { readonly host: Seat; readonly guest: Seat },
  expected: RoundExpectation,
): Promise<void> {
  const hostScore = `${expected.hostWins} : ${expected.guestWins}`;
  const guestScore = `${expected.guestWins} : ${expected.hostWins}`;

  await waitForSeriesScore(seats.host.page, hostScore);
  await waitForSeriesScore(seats.guest.page, guestScore);
  await waitForSeriesRound(seats.host.page, `第 ${expected.round} 局`);
  await waitForSeriesRound(seats.guest.page, `第 ${expected.round} 局`);
  if (expected.round === 3) {
    await waitForSeriesDecided(seats.host.page);
    await waitForSeriesDecided(seats.guest.page);
  }

  const hostPage = await readSeriesPage(seats.host.page);
  const guestPage = await readSeriesPage(seats.guest.page);
  expect(hostPage.score).toEqual({
    leftWins: expected.hostWins,
    rightWins: expected.guestWins,
  });
  expect(guestPage.score).toEqual({
    leftWins: expected.guestWins,
    rightWins: expected.hostWins,
  });
  expect(hostPage.round?.round).toBe(expected.round);
  expect(guestPage.round?.round).toBe(expected.round);
  expect(hostPage.decided).toBe(expected.round === 3);
  expect(guestPage.decided).toBe(expected.round === 3);
  expect(hostPage.statusText).toContain(`你 ${hostScore} 对手`);
  expect(guestPage.statusText).toContain(`你 ${guestScore} 对手`);

  if (expected.round === 3) {
    expect(hostPage.statusText).toContain('你获胜');
    expect(guestPage.statusText).toContain('对手获胜');
    expect(hostPage.rematchKind).toBe('new-series');
    expect(guestPage.rematchKind).toBe('new-series');
  }
}

test.describe('online Minesweeper best-of-three series', () => {
  test('plays a deterministic 2:1 series across two browsers, reconnects mid-round and resets on rematch', async ({
    browser,
  }, testInfo) => {
    test.setTimeout(180_000);
    const baseURL = testInfo.project.use.baseURL;
    if (baseURL === undefined) {
      throw new Error('the chromium project must define a baseURL');
    }

    const contexts = await Promise.all([
      browser.newContext({ baseURL }),
      browser.newContext({ baseURL }),
    ]);
    const [hostContext, guestContext] = contexts;
    const hostPage = await hostContext.newPage();
    const guestPage = await guestContext.newPage();

    const pageErrors: string[] = [];
    hostPage.on('pageerror', (error) => pageErrors.push(`host: ${error.message}`));
    guestPage.on('pageerror', (error) => pageErrors.push(`guest: ${error.message}`));

    // Recorders must attach before navigation: the first room_state already
    // carries the seat token and the series block.
    const host: Seat = {
      role: 'host',
      page: hostPage,
      recorder: createServerFrameRecorder(hostPage),
    };
    const guest: Seat = {
      role: 'guest',
      page: guestPage,
      recorder: createServerFrameRecorder(guestPage),
    };
    const seats = { host, guest };

    try {
      await openOnlineRoom(host.page);
      const roomId = await createOnlineRoom(host.page, { nickname: 'Ada' });

      // The guest enters through the invitation deep link, so a reload keeps
      // the room id in the URL and can resume the stored seat token.
      await openOnlineRoom(guest.page, { roomId });
      expect(guest.page.url()).toContain(roomId);
      await joinOnlineRoom(guest.page, { nickname: 'Grace', roomId });

      const joinedRoom = await waitForRoomState(
        host,
        (state) => state.players.length === 2,
      );
      const hostId = joinedRoom.hostId;
      const guestPlayer = joinedRoom.players.find(
        (player) => player.playerId !== hostId,
      );
      if (guestPlayer === undefined) {
        throw new Error('the room must have a second seat after the guest joins');
      }
      const seriesSeats: SeriesSeats = {
        hostId,
        opponentId: guestPlayer.playerId,
      };

      await setOnlineReady(host.page);
      await setOnlineReady(guest.page);
      await startOnlineMatch(host.page);
      await waitForRoomPhase(guest.page, 'playing');

      const plan = planRound();
      let previousMatchId: string | null = null;

      for (const expected of ROUND_EXPECTATIONS) {
        const hostPlaying = await waitForPlayingRound(host, expected.round);
        const guestPlaying = await waitForPlayingRound(guest, expected.round);
        const matchId = requireMatchId(hostPlaying);
        expect(requireMatchId(guestPlaying)).toBe(matchId);
        expect(requireSeries(guestPlaying)).toEqual(requireSeries(hostPlaying));
        expectPlayingSeriesFrame(requireSeries(hostPlaying), expected, seriesSeats);

        const firstMover = seatFor(seats, expected.firstMover);
        const secondMover = seatFor(seats, expected.winner === 'host' ? 'guest' : 'host');

        await waitForMyTurn(firstMover.page);
        await revealCell(firstMover.page, plan.opening.row, plan.opening.col);

        // Round 2 is the reconnect case: the guest opened it and then reloads
        // while the host is on turn. The reload must restore the score, the
        // round, the first mover and the live turn before play continues.
        if (expected.round === 2) {
          const reconnected = await reconnectSeat(guest.page, {
            recorder: guest.recorder,
            mode: 'reload',
            expectedPhase: 'playing',
          });
          expect(reconnected.afterSeq).toBeGreaterThanOrEqual(reconnected.beforeSeq);

          const restoredState = latestRoomState(guest.recorder.messages);
          if (restoredState === null) {
            throw new Error('the guest must see a room_state after reconnecting');
          }
          const restoredSeries = requireSeries(restoredState);
          expect(restoredState.state).toBe('playing');
          expect(restoredState.turnPlayerId).toBe(hostId);
          expect(restoredSeries.round).toBe(2);
          expect(restoredSeries.firstMoverId).toBe(seriesSeats.opponentId);
          expect(seriesWins(restoredSeries, hostId)).toBe(1);
          expect(seriesWins(restoredSeries, guestPlayer.playerId)).toBe(0);

          const restoredView = latestSeriesView(guest.recorder.messages, seriesSeats);
          expect(restoredView?.round).toBe(2);
          expect(restoredView?.firstMoverId).toBe(seriesSeats.opponentId);
          expect(restoredView?.hostWins).toBe(1);
          expect(restoredView?.opponentWins).toBe(0);

          await waitForSeriesScore(guest.page, '0 : 1');
          await waitForSeriesRound(guest.page, '第 2 局');
          const restoredPage = await readSeriesPage(guest.page);
          expect(restoredPage.score).toEqual({ leftWins: 0, rightWins: 1 });
          expect(restoredPage.round?.round).toBe(2);
          expect(restoredPage.decided).toBe(false);
        }

        await waitForMyTurn(secondMover.page);
        const hostEndSeen = host.recorder.messages.length;
        const guestEndSeen = guest.recorder.messages.length;
        await revealCell(secondMover.page, plan.mine.row, plan.mine.col);

        const [hostEnd, guestEnd] = await Promise.all([
          waitForEnd(host, matchId, hostEndSeen),
          waitForEnd(guest, matchId, guestEndSeen),
        ]);
        await Promise.all([waitForMatchEnd(host.page), waitForMatchEnd(guest.page)]);

        const winnerId = playerIdFor(expected.winner, seriesSeats);
        const loserId = playerIdFor(
          expected.winner === 'host' ? 'guest' : 'host',
          seriesSeats,
        );
        for (const end of [hostEnd, guestEnd]) {
          expect(end.matchId).toBe(matchId);
          expect(end.reason).toBe('mine-hit');
          expect(end.seed).toBe(SERIES_SEED);
          expect(end.winnerId).toBe(winnerId);
          expect(end.loserId).toBe(loserId);
          const hitCell = end.finalSnapshot[plan.mine.row]?.[plan.mine.col];
          expect(hitCell?.mine, 'the pre-computed mine must be the hit cell').toBe(true);
          expect(hitCell?.revealed).toBe(true);
        }

        const hostFinished = await waitForFinishedRound(host, expected.round);
        const guestFinished = await waitForFinishedRound(guest, expected.round);
        expect(requireSeries(guestFinished)).toEqual(requireSeries(hostFinished));
        const finishedSeries = requireSeries(hostFinished);
        expectFinishedSeriesFrame(finishedSeries, expected, seriesSeats);
        expect(seriesWins(finishedSeries, winnerId)).toBe(
          expected.winner === 'host' ? expected.hostWins : expected.guestWins,
        );
        expect(seriesWins(finishedSeries, loserId)).toBe(
          expected.winner === 'host' ? expected.guestWins : expected.hostWins,
        );

        await expectPageSeries(seats, expected);
        previousMatchId = matchId;

        if (expected.round < 3) {
          await Promise.all([
            startNextRound(host.page, { recorder: host.recorder, previousMatchId: matchId }),
            startNextRound(guest.page, { recorder: guest.recorder, previousMatchId: matchId }),
          ]);
        }
      }

      expect(previousMatchId).not.toBeNull();

      // A decided 2:1 series must not offer a fourth round: both seats accept
      // the rematch and the server resets the series to 0:0 in round 1.
      const hostResetSeen = host.recorder.messages.length;
      const guestResetSeen = guest.recorder.messages.length;
      await Promise.all([
        host.page.getByTestId('rematch').click(),
        guest.page.getByTestId('rematch').click(),
      ]);
      await Promise.all([
        waitForRoomPhase(host.page, 'ready'),
        waitForRoomPhase(guest.page, 'ready'),
      ]);
      const hostReset = await waitForRoomState(
        host,
        (state) =>
          state.state === 'ready' &&
          state.series?.round === 1 &&
          state.series.decided === false,
        { afterMessageCount: hostResetSeen },
      );
      const guestReset = await waitForRoomState(
        guest,
        (state) =>
          state.state === 'ready' &&
          state.series?.round === 1 &&
          state.series.decided === false,
        { afterMessageCount: guestResetSeen },
      );
      const resetSeries = requireSeries(hostReset);
      expect(resetSeries.round).toBe(1);
      expect(resetSeries.firstMoverId).toBe(hostId);
      expect(resetSeries.decided).toBe(false);
      expect(resetSeries.winnerId).toBeNull();
      expect(resetSeries.history).toEqual([]);
      expect(resetSeries.wins).toEqual({ [hostId]: 0, [guestPlayer.playerId]: 0 });
      expect(requireSeries(guestReset)).toEqual(resetSeries);

      // Prove the reset on the live page too: the next start is round 1 of a
      // fresh 0:0 series, never a fourth round. The spec stops here; leaving
      // the room is the test teardown, not another case.
      const newSeriesSeen = host.recorder.messages.length;
      await startOnlineMatch(host.page);
      await waitForRoomPhase(guest.page, 'playing');
      const newSeriesState = await waitForRoomState(
        host,
        (state) =>
          state.state === 'playing' &&
          state.matchId !== null &&
          state.matchId !== previousMatchId &&
          state.series?.round === 1,
        { afterMessageCount: newSeriesSeen },
      );
      const newSeries = requireSeries(newSeriesState);
      expect(newSeries.round).toBe(1);
      expect(newSeries.firstMoverId).toBe(hostId);
      expect(newSeries.wins).toEqual({ [hostId]: 0, [guestPlayer.playerId]: 0 });
      expect(newSeries.history).toEqual([]);

      await waitForSeriesScore(host.page, '0 : 0');
      await waitForSeriesScore(guest.page, '0 : 0');
      await waitForSeriesRound(host.page, '第 1 局');
      await waitForSeriesRound(guest.page, '第 1 局');

      const roundsSeen = [...host.recorder.messages, ...guest.recorder.messages]
        .flatMap((message) =>
          message.type === 'room_state' && message.series !== undefined
            ? [message.series.round]
            : [],
        );
      expect(roundsSeen, 'a decided series must never reach round 4').not.toContain(4);
      expect(roundsSeen.filter((round) => round === 3)).not.toHaveLength(0);

      expect(pageErrors, 'neither browser page may throw').toEqual([]);
    } finally {
      host.recorder.dispose();
      guest.recorder.dispose();
      await hostContext.close();
      await guestContext.close();
    }
  });
});
