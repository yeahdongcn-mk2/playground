import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FINISHED_RETENTION_MS,
  JOIN_TIMEOUT_MS,
  MATCH_TIMEOUT_MS,
  RECONNECT_GRACE_MS,
  ROOM_CAPACITY,
  TURN_TIMEOUT_MS,
  publicRoomState,
  type MatchCommandResult,
  type RoomCommandFailure,
  type RoomCommandResult,
  type RoomCommandSuccess,
  type RoomConnection,
  type RoomErrorCode,
  type RoomRecord,
} from '../../server/room/contracts';
import {
  InMemoryRoomManager,
  createRoomManager,
  type RoomManagerOptions,
  type RoomMatch,
} from '../../server/room/room-manager';
import {
  PROTOCOL_VERSION,
  createMatchEngine,
  hashSeed,
  replayMatch,
  validateServerMessage,
  type ActionMessage,
  type CreateMessage,
  type EndMessage,
  type JoinMessage,
  type LeaveMessage,
  type PlayerPresence,
  type ProtocolErrorCode,
  type ReadyMessage,
  type RematchMessage,
  type ReplayRecord,
  type RoomStateMessage,
  type ServerToClientMessage,
  type StartMessage,
} from '../../src/games/minesweeper/online/index';
import type {
  MinesweeperCell,
  MinesweeperConfig,
} from '../../src/games/minesweeper/engine';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MANAGER_PATH = join(ROOT, 'server', 'room', 'room-manager.ts');
const MANAGER_SOURCE = readFileSync(MANAGER_PATH, 'utf8');

const NOW = 1_700_000_000_000;

const CONFIG: MinesweeperConfig = {
  rows: 9,
  cols: 9,
  mines: 10,
  firstClickSafe: true,
};

let connectionSeq = 0;

function connection(playerToken: string | null = null): RoomConnection {
  connectionSeq += 1;
  return { connectionId: `connection_${connectionSeq}`, playerToken };
}

function createMessage(overrides: Partial<CreateMessage> = {}): CreateMessage {
  return {
    type: 'create',
    requestId: 'req_create',
    protocolVersion: PROTOCOL_VERSION,
    config: CONFIG,
    displayName: 'Ada',
    ...overrides,
  };
}

function joinMessage(roomId: string, overrides: Partial<JoinMessage> = {}): JoinMessage {
  return {
    type: 'join',
    requestId: 'req_join',
    protocolVersion: PROTOCOL_VERSION,
    roomId,
    displayName: 'Grace',
    ...overrides,
  };
}

function readyMessage(roomId: string, ready: boolean): ReadyMessage {
  return { type: 'ready', roomId, requestId: 'req_ready', ready };
}

function startMessage(roomId: string): StartMessage {
  return { type: 'start', roomId, requestId: 'req_start' };
}

function leaveMessage(roomId: string): LeaveMessage {
  return { type: 'leave', roomId, requestId: 'req_leave' };
}

function rematchMessage(roomId: string, accept = true): RematchMessage {
  return { type: 'rematch', roomId, requestId: 'req_rematch', accept };
}

/** Manager with a fixed clock unless a test supplies its own options. */
function makeManager(options: RoomManagerOptions = {}): InMemoryRoomManager {
  return createRoomManager({ now: () => NOW, ...options });
}

/** Deep copy of a live record, so later in-place mutation cannot pass unnoticed. */
function snapshot(manager: InMemoryRoomManager, roomId: string): RoomRecord {
  const room = manager.getRoom(roomId);
  if (room === undefined) {
    throw new Error(`room ${roomId} is not in the table`);
  }
  return structuredClone(room);
}

/**
 * Assert a delivery set cannot cross-talk.
 *
 * Every message must pass the shared #482 server validator, and the JSON of a
 * delivery must never contain another seat's token. `allTokens` lets a
 * single-delivery path (seat resume) still check the other seats' secrets.
 */
function expectNoCrossTalk(
  result: RoomCommandSuccess,
  allTokens: readonly string[] = [],
): void {
  const tokens = new Set([...allTokens, ...result.deliveries.map((delivery) => delivery.playerToken)]);
  for (const delivery of result.deliveries) {
    const validation = validateServerMessage(delivery.message);
    expect(validation.ok, JSON.stringify(validation)).toBe(true);

    const json = JSON.stringify(delivery.message);
    for (const token of tokens) {
      if (token !== delivery.playerToken) {
        expect(json).not.toContain(token);
      }
    }
    if (delivery.message.type === 'room_state') {
      expect(delivery.message.playerToken).toBe(delivery.playerToken);
    } else {
      expect(json).not.toContain('playerToken');
    }
  }
}

function expectOk(
  result: RoomCommandResult | MatchCommandResult,
  allTokens: readonly string[] = [],
): RoomCommandSuccess {
  if (!result.ok) {
    throw new Error(`expected success, got ${result.code}: ${result.error.message}`);
  }
  expectNoCrossTalk(result, allTokens);
  return result;
}

function expectError(result: RoomCommandResult, code: RoomErrorCode): RoomCommandFailure {
  expect(result.ok, `expected failure ${code}`).toBe(false);
  if (result.ok) {
    throw new Error(`expected failure ${code}`);
  }
  expect(result.code).toBe(code);
  expect(validateServerMessage(result.error).ok, JSON.stringify(result.error)).toBe(true);
  return result;
}

/** First `room_state` in a successful command's deliveries. */
function roomStateOf(result: RoomCommandResult): RoomStateMessage {
  const success = expectOk(result);
  const message = success.deliveries[0]?.message;
  if (message?.type !== 'room_state') {
    throw new Error('expected a room_state delivery');
  }
  return message;
}

/**
 * Assert the `room_state` copies in a successful command.
 *
 * Start also broadcasts a `snapshot` per seat, so this helper takes the
 * already-filtered `room_state` messages and a separate count assertion keeps
 * lifecycle commands from silently changing their delivery count.
 */
function expectRoomStateMessages(
  messages: readonly RoomStateMessage[],
  expected: {
    readonly state: RoomStateMessage['state'];
    readonly seq: number;
    readonly ready: readonly boolean[];
    readonly playerIds?: readonly string[];
    readonly stateReason?: string | null;
    readonly matchId?: string | null;
    readonly turnPlayerId?: string | null;
  },
): void {
  expect(messages).toHaveLength(expected.ready.length);
  for (const message of messages) {
    expect(message.state).toBe(expected.state);
    expect(message.seq).toBe(expected.seq);
    expect(message.players.map((player) => player.ready)).toEqual(expected.ready);
    if (expected.playerIds !== undefined) {
      expect(message.players.map((player) => player.playerId)).toEqual(expected.playerIds);
    }
    if (expected.stateReason !== undefined) {
      expect(message.stateReason).toBe(expected.stateReason);
    }
    if (expected.matchId !== undefined) {
      expect(message.matchId).toBe(expected.matchId);
    }
    if (expected.turnPlayerId !== undefined) {
      expect(message.turnPlayerId).toBe(expected.turnPlayerId);
    }
  }
}

/**
 * Assert a successful command broadcast one `room_state` per seat.
 *
 * Each per-seat copy must carry the transition's state and sequence, preserve
 * the seat order/readiness, and (when given) its reason and match id. A
 * command that delivers nothing, an old record, or a record with the wrong
 * sequence fails here.
 */
function expectRoomStateBroadcast(
  result: RoomCommandResult,
  expected: {
    readonly state: RoomStateMessage['state'];
    readonly seq: number;
    readonly ready: readonly boolean[];
    readonly playerIds?: readonly string[];
    readonly stateReason?: string | null;
    readonly matchId?: string | null;
    readonly turnPlayerId?: string | null;
  },
): void {
  const success = expectOk(result);
  expect(success.deliveries).toHaveLength(expected.ready.length);
  expect(new Set(success.deliveries.map((delivery) => delivery.playerToken)).size).toBe(
    expected.ready.length,
  );
  expectRoomStateMessages(
    success.deliveries.map((delivery) => {
      if (delivery.message.type !== 'room_state') {
        throw new Error(`expected a room_state delivery, got ${delivery.message.type}`);
      }
      return delivery.message;
    }),
    expected,
  );
}

/** Every message of one type in a successful command, in delivery order. */
function messagesOfType<T extends ServerToClientMessage['type']>(
  result: RoomCommandResult | MatchCommandResult,
  type: T,
): Extract<ServerToClientMessage, { readonly type: T }>[] {
  const success = expectOk(result);
  return success.deliveries.flatMap((delivery) =>
    delivery.message.type === type
      ? [delivery.message as Extract<ServerToClientMessage, { readonly type: T }>]
      : [],
  );
}

/**
 * Assert one message type reached every given seat exactly once.
 *
 * `room_state` copies are seat-specific and `snapshot`/`end` copies are
 * identical, but none of them carries the recipient token inside the payload,
 * so a count or content assertion alone cannot tell a real broadcast from two
 * copies to the same seat. Comparing the sorted recipient lists pins both the
 * recipient set and the one-copy-per-seat property; delivery order is not part
 * of the protocol. `room_state` keeps its per-seat uniqueness through the same
 * comparison, so two copies to one seat fail here.
 */
function expectSeatBroadcast(
  result: RoomCommandResult | MatchCommandResult,
  type: ServerToClientMessage['type'],
  playerTokens: readonly string[],
): void {
  const success = expectOk(result);
  const recipients = success.deliveries
    .filter((delivery) => delivery.message.type === type)
    .map((delivery) => delivery.playerToken);
  expect(new Set(recipients).size).toBe(playerTokens.length);
  expect([...recipients].sort()).toEqual([...playerTokens].sort());
}

/**
 * The join timeout must consume the room's next two sequence numbers.
 *
 * A client that applied the timeout at N+1 would drop a `room_closed` that
 * reused the same seq, so the pair has to be pinned as consecutive on every
 * per-seat copy.
 */
function expectTimeoutThenClose(
  success: RoomCommandSuccess,
  beforeSeq: number,
): void {
  const timeouts = success.deliveries.flatMap((delivery) =>
    delivery.message.type === 'timeout' ? [delivery.message] : [],
  );
  const closes = success.deliveries.flatMap((delivery) =>
    delivery.message.type === 'room_closed' ? [delivery.message] : [],
  );
  const timeout = timeouts[0];
  if (timeout === undefined) {
    throw new Error('expected a timeout delivery');
  }
  expect(timeouts).toHaveLength(2);
  expect(closes).toHaveLength(2);
  expect(timeout.seq).toBe(beforeSeq + 1);
  for (const copy of timeouts) {
    expect(copy.seq).toBe(timeout.seq);
  }
  for (const close of closes) {
    expect(close.seq).toBe(timeout.seq + 1);
  }
}

/**
 * Assert a successful command notified every current seat that the room closed.
 *
 * `room_closed` is the only terminal notification, so its `seq` has to be the
 * sequence of the dissolving transition: reusing the pre-transition seq would
 * let a client drop it as a duplicate. The payload, per-seat recipients and
 * delivery count are pinned too, so an empty or stale broadcast fails here.
 */
function expectRoomClosedBroadcast(
  result: RoomCommandResult,
  expected: {
    readonly roomId: string;
    readonly seq: number;
    readonly reason: string;
    readonly playerTokens: readonly string[];
  },
): void {
  const success = expectOk(result);
  expect(success.deliveries).toHaveLength(expected.playerTokens.length);
  expect(success.deliveries.map((delivery) => delivery.playerToken)).toEqual(
    expected.playerTokens,
  );
  for (const delivery of success.deliveries) {
    const message = delivery.message;
    if (message.type !== 'room_closed') {
      throw new Error(`expected a room_closed delivery, got ${message.type}`);
    }
    expect(message.roomId).toBe(expected.roomId);
    expect(message.seq).toBe(expected.seq);
    expect(message.reason).toBe(expected.reason);
    expect(message.finalState).toBe('dissolved');
  }
}

interface CreatedRoom {
  readonly manager: InMemoryRoomManager;
  readonly roomId: string;
  readonly hostToken: string;
  readonly result: RoomCommandSuccess;
}

function createRoom(
  manager: InMemoryRoomManager,
  overrides: Partial<CreateMessage> = {},
): CreatedRoom {
  const result = expectOk(manager.create(connection(), createMessage(overrides)));
  const hostToken = result.boundToken;
  if (hostToken === undefined) {
    throw new Error('create must bind the host token');
  }
  return { manager, roomId: roomStateOf(result).roomId, hostToken, result };
}

interface JoinedRoom {
  readonly guestToken: string;
  readonly result: RoomCommandSuccess;
}

function joinRoom(
  manager: InMemoryRoomManager,
  roomId: string,
  overrides: Partial<JoinMessage> = {},
): JoinedRoom {
  const result = expectOk(manager.join(connection(), joinMessage(roomId, overrides)));
  const guestToken = result.boundToken;
  if (guestToken === undefined) {
    throw new Error('join must bind the guest token');
  }
  return { guestToken, result };
}

interface ReadyRoom extends CreatedRoom {
  readonly guestToken: string;
}

/** create → join → both ready; the room is in `ready`. */
function readyRoom(options: RoomManagerOptions = {}): ReadyRoom {
  const manager = makeManager(options);
  const created = createRoom(manager);
  const joined = joinRoom(manager, created.roomId);
  expectOk(manager.ready(connection(created.hostToken), readyMessage(created.roomId, true)));
  expectOk(manager.ready(connection(joined.guestToken), readyMessage(created.roomId, true)));
  expect(manager.getRoom(created.roomId)?.state).toBe('ready');
  return { ...created, guestToken: joined.guestToken };
}

interface PlayingRoom extends ReadyRoom {
  readonly match: RoomMatch;
}

/** create → join → ready → start; the room is playing with a held engine. */
function playingRoom(options: RoomManagerOptions = {}): PlayingRoom {
  const room = readyRoom(options);
  expectOk(room.manager.start(connection(room.hostToken), startMessage(room.roomId)));
  const match = room.manager.getMatch(room.roomId);
  if (match === null) {
    throw new Error('start must create a match handle');
  }
  return { ...room, match };
}

/** The retained match of a room that must be playing or finished. */
function matchOf(manager: InMemoryRoomManager, roomId: string): RoomMatch {
  const match = manager.getMatch(roomId);
  if (match === null) {
    throw new Error(`room ${roomId} has no match`);
  }
  return match;
}

interface ActionOverrides {
  readonly actionId?: string;
  readonly seq?: number;
  readonly turnId?: number;
  readonly kind?: 'reveal' | 'flag';
  readonly row?: number;
  readonly col?: number;
  readonly matchId?: string;
}

/**
 * Build an action against the room's current seq/turn, letting a test override
 * exactly the field it wants to make stale or invalid.
 */
function actionFor(
  manager: InMemoryRoomManager,
  roomId: string,
  overrides: ActionOverrides = {},
): ActionMessage {
  const room = manager.getRoom(roomId);
  if (room === undefined || room.matchId === null) {
    throw new Error(`room ${roomId} has no running match`);
  }
  const match = matchOf(manager, roomId);
  return {
    type: 'action',
    roomId,
    matchId: match.matchId,
    actionId: `action_${room.seq + 1}`,
    seq: room.seq,
    turnId: match.state.turnId,
    kind: 'reveal',
    row: 0,
    col: 0,
    clientTimeMs: NOW,
    ...overrides,
  };
}

/** Assert a match-layer rejection carries a shared protocol code. */
function expectMatchError(
  result: MatchCommandResult,
  code: ProtocolErrorCode,
): Extract<MatchCommandResult, { readonly ok: false }> {
  expect(result.ok, `expected match failure ${code}`).toBe(false);
  if (result.ok) {
    throw new Error(`expected match failure ${code}, but the command succeeded`);
  }
  expect(result.code).toBe(code);
  expect(validateServerMessage(result.error).ok, JSON.stringify(result.error)).toBe(true);
  return result;
}

/**
 * A rejected action must not move the room or the match: the record and the
 * match handle are compared as before/after values, and the match handle must
 * be the exact same object (a rejection never replaces it).
 */
function expectMatchRejectedWithoutChange(
  manager: InMemoryRoomManager,
  roomId: string,
  call: () => MatchCommandResult,
  code: ProtocolErrorCode,
): void {
  const beforeRoom = snapshot(manager, roomId);
  const beforeMatch = manager.getMatch(roomId);
  const beforeBoard = JSON.stringify(beforeMatch?.state.engine.state.board ?? null);
  const beforeReplay = JSON.stringify(manager.getReplayRecord(roomId));
  const failure = expectMatchError(call(), code);
  expect(manager.getRoom(roomId)).toEqual(beforeRoom);
  expect(manager.getMatch(roomId)).toBe(beforeMatch);
  expect(JSON.stringify(manager.getMatch(roomId)?.state.engine.state.board ?? null)).toBe(
    beforeBoard,
  );
  expect(JSON.stringify(manager.getReplayRecord(roomId))).toBe(beforeReplay);
  expect(failure.error.roomId).toBe(roomId);
}

/** The host and guest player ids of a two-seat room. */
function seatIds(
  manager: InMemoryRoomManager,
  roomId: string,
): { readonly hostId: string; readonly guestId: string } {
  const seats = manager.getRoom(roomId)?.seats ?? [];
  const host = seats.find((seat) => seat.isHost);
  const guest = seats.find((seat) => !seat.isHost);
  if (host === undefined || guest === undefined) {
    throw new Error(`room ${roomId} does not have two seats`);
  }
  return { hostId: host.playerId, guestId: guest.playerId };
}

/** First hidden, unflagged cell of the retained match; any reveal target. */
function firstHiddenCell(manager: InMemoryRoomManager, roomId: string): MinesweeperCell {
  const cell = matchOf(manager, roomId)
    .state.engine.state.board.flat()
    .find((candidate) => !candidate.revealed && !candidate.flagged);
  if (cell === undefined) {
    throw new Error('expected a hidden cell in the match');
  }
  return cell;
}

/** First hidden, unflagged safe cell of the retained match. */
function firstHiddenSafeCell(
  manager: InMemoryRoomManager,
  roomId: string,
): MinesweeperCell {
  const cell = matchOf(manager, roomId)
    .state.engine.state.board.flat()
    .find((candidate) => !candidate.revealed && !candidate.flagged && !candidate.mine);
  if (cell === undefined) {
    throw new Error('expected a hidden safe cell in the match');
  }
  return cell;
}

/** Number of mine cells in an end-only board. */
function countMines(end: EndMessage): number {
  return end.finalSnapshot.flat().filter((cell) => cell.mine).length;
}

/** The single `end` broadcast of a terminal command. */
function endOf(result: RoomCommandResult | MatchCommandResult): EndMessage {
  const end = messagesOfType(result, 'end')[0];
  if (end === undefined) {
    throw new Error('expected an end delivery');
  }
  return end;
}

/**
 * Canonical probe cell of `design:protocol.seed.unplayedEndProbe`.
 *
 * Design 2.3/4.6 fixes it at `(0, 0)`; the room layer publishes the mine layout
 * of a match that ended while the engine was still `ready` from a throwaway
 * engine that reveals exactly this cell.
 */
const UNPLAYED_END_PROBE_ROW = 0;
const UNPLAYED_END_PROBE_COL = 0;

/**
 * Audit an unplayed end board from the room's public replay record.
 *
 * The engine plants mines on the first reveal, so a forfeit or timeout that
 * ends the match while the engine is still `ready` has no reveal in the replay
 * log. Design 2.3/4.6 (`design:protocol.seed.unplayedEndProbe`) therefore
 * derives the published mine layout from the public `seed` + `config` alone: a
 * fresh engine reveals `(0, 0)` once, and its `mine`/`adjacentMines` must match
 * `end.finalSnapshot` cell by cell. The probe never enters the replay record,
 * so the logged flags must still be exactly the published flags and the real
 * board must stay unrevealed.
 */
function expectUnplayedEndAudit(
  manager: InMemoryRoomManager,
  roomId: string,
  end: EndMessage,
  match: RoomMatch,
): ReplayRecord {
  const record = manager.getReplayRecord(roomId);
  if (record === null) {
    throw new Error('a finished match must retain its replay record');
  }
  // The public record still describes the same match and the opening inputs.
  expect(record.matchId).toBe(match.matchId);
  expect(record.matchId).toBe(end.matchId);
  expect(record.seed).toBe(match.seed);
  expect(record.seed).toBe(end.seed);
  expect(record.config).toEqual(CONFIG);

  // No reveal — the audit probe in particular — leaked into the action log.
  expect(record.actions.filter((action) => action.kind === 'reveal')).toEqual([]);
  // Replaying only the public actions leaves the engine unplayed.
  expect(replayMatch(record).status).toBe('ready');

  // Flags are public actions, so the published flags must be exactly theirs.
  const recordedFlags = record.actions
    .filter((action) => action.kind === 'flag')
    .map((action) => `${action.row},${action.col}`)
    .sort();
  const publishedFlags = end.finalSnapshot
    .flat()
    .filter((cell) => cell.flagged)
    .map((cell) => `${cell.row},${cell.col}`)
    .sort();
  expect(publishedFlags).toEqual(recordedFlags);

  // Recompute the committed mine layout from `seed` + `config` only.
  const probe = createMatchEngine(record.config, record.seed);
  probe.reveal(UNPLAYED_END_PROBE_ROW, UNPLAYED_END_PROBE_COL);
  const probeBoard = probe.state.board;
  expect(end.finalSnapshot).toHaveLength(CONFIG.rows);
  for (let row = 0; row < CONFIG.rows; row += 1) {
    const publishedRow = end.finalSnapshot[row]!;
    const probeRow = probeBoard[row]!;
    expect(publishedRow).toHaveLength(CONFIG.cols);
    for (let col = 0; col < CONFIG.cols; col += 1) {
      const published = publishedRow[col]!;
      const probed = probeRow[col]!;
      expect(published.row, `row at (${row}, ${col})`).toBe(row);
      expect(published.col, `col at (${row}, ${col})`).toBe(col);
      expect(published.mine, `mine at (${row}, ${col})`).toBe(probed.mine);
      expect(published.adjacentMines, `adjacentMines at (${row}, ${col})`).toBe(
        probed.adjacentMines,
      );
      // The probe never advances the real board, so nothing is revealed.
      expect(published.revealed, `revealed at (${row}, ${col})`).toBe(false);
    }
  }
  expect(countMines(end)).toBe(CONFIG.mines);
  return record;
}

/** Run a command that must be rejected without changing the stored record. */
function expectRejectedWithoutChange(
  manager: InMemoryRoomManager,
  roomId: string,
  action: () => RoomCommandResult,
  code: RoomErrorCode,
): RoomCommandFailure {
  const before = snapshot(manager, roomId);
  const beforeCount = manager.roomCount;
  const failure = expectError(action(), code);
  expect(manager.getRoom(roomId)).toEqual(before);
  expect(manager.roomCount).toBe(beforeCount);
  return failure;
}

beforeEach(() => {
  connectionSeq = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('online room creation and joining', () => {
  it('creates a waiting room and seats the host with a 120 s join window', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    const room = manager.getRoom(created.roomId);

    expect(room).toMatchObject({
      roomId: created.roomId,
      capacity: ROOM_CAPACITY,
      state: 'waiting',
      seq: 1,
      matchId: null,
      turnPlayerId: null,
      joinDeadlineAt: NOW + JOIN_TIMEOUT_MS,
      deadlineAt: null,
      stateReason: null,
    });
    expect(room?.config).toEqual(CONFIG);
    expect(room?.seats).toHaveLength(1);
    expect(room?.seats[0]).toMatchObject({
      ready: false,
      presence: 'online',
      isHost: true,
      joinedAt: NOW,
    });
    expect(room?.hostId).toBe(room?.seats[0]?.playerId);

    expect(created.result.deliveries).toHaveLength(1);
    expect(created.hostToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(roomStateOf(created.result)).toMatchObject({
      type: 'room_state',
      roomId: created.roomId,
      state: 'waiting',
      seq: 1,
      playerToken: created.hostToken,
    });
    expect(JSON.stringify(created.result.deliveries[0]?.message)).toContain(
      created.hostToken,
    );
  });

  it('fills both seats on join without exposing either token to the other seat', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    const beforeJoin = snapshot(manager, created.roomId);
    const joined = joinRoom(manager, created.roomId);
    const room = manager.getRoom(created.roomId);
    if (room === undefined) {
      throw new Error('join must keep the room in the table');
    }

    expect(room.state).toBe('waiting');
    expect(room.seats).toHaveLength(2);
    expect(room.seq).toBe(beforeJoin.seq + 1);
    expect(room.seats.map((seat) => seat.isHost)).toEqual([true, false]);
    expect(room.seats.map((seat) => seat.ready)).toEqual([false, false]);
    expect(new Set(room.seats.map((seat) => seat.playerToken)).size).toBe(2);

    expect(joined.result.boundToken).toBe(joined.guestToken);
    expect(joined.result.deliveries).toHaveLength(2);
    expect(joined.result.deliveries.map((delivery) => delivery.playerToken)).toEqual([
      created.hostToken,
      joined.guestToken,
    ]);

    for (const delivery of joined.result.deliveries) {
      const message = delivery.message;
      if (message.type !== 'room_state') {
        throw new Error('join should broadcast room_state');
      }
      expect(message.playerToken).toBe(delivery.playerToken);
      const json = JSON.stringify(message);
      expect(json).not.toContain(
        delivery.playerToken === created.hostToken ? joined.guestToken : created.hostToken,
      );
    }

    // The host already applied create's seq=1; a join broadcast that reused it
    // would be dropped as a duplicate, so pin the transition's seq, state and
    // reason on every per-seat copy.
    expectRoomStateBroadcast(joined.result, {
      state: 'waiting',
      seq: beforeJoin.seq + 1,
      ready: [false, false],
      playerIds: room.seats.map((seat) => seat.playerId),
      stateReason: 'guest-joined',
    });
  });

  it('resumes a seat by token without adding a player or changing the sequence', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);
    const before = snapshot(manager, created.roomId);
    const allTokens = [created.hostToken, joined.guestToken];

    const resumed = expectOk(
      manager.join(
        connection(),
        joinMessage(created.roomId, { playerToken: joined.guestToken }),
      ),
      allTokens,
    );
    expect(resumed.boundToken).toBe(joined.guestToken);
    expect(resumed.deliveries).toHaveLength(1);
    expect(resumed.deliveries[0]?.playerToken).toBe(joined.guestToken);
    // A reconnecting seat learns the current state only from this message: it
    // must be the stored record's public projection, not a stale or zeroed
    // copy whose seq the client would discard as already applied.
    expect(resumed.deliveries[0]?.message).toEqual({
      ...publicRoomState(before),
      playerToken: joined.guestToken,
    });
    expect(manager.getRoom(created.roomId)).toEqual(before);
    expect(manager.getRoom(created.roomId)?.seats).toHaveLength(2);

    // The transport may already have bound the seat token to this connection;
    // a retried join without a message token must resume, not seat a third
    // player or rebind the connection to a fresh token.
    const boundResume = expectOk(
      manager.join(connection(joined.guestToken), joinMessage(created.roomId)),
      allTokens,
    );
    expect(boundResume.boundToken).toBe(joined.guestToken);
    expect(boundResume.deliveries).toHaveLength(1);
    expect(manager.getRoom(created.roomId)).toEqual(before);

    // A token that names no live seat cannot resume: answer like a dissolved
    // room so the client's `room-not-found` terminal path can drop it and let
    // the player join afresh, without touching the live room.
    const bogus = expectError(
      manager.join(
        connection(),
        joinMessage(created.roomId, { playerToken: 'not-a-real-token' }),
      ),
      'room-not-found',
    );
    expect(bogus.error.code).toBe('room-not-found');
    expect(manager.getRoom(created.roomId)).toEqual(before);

    // An empty optional token is treated as absent, so it can still join an
    // open seat instead of failing as an unknown resume token.
    const solo = createRoom(manager);
    const emptyToken = expectOk(
      manager.join(connection(), joinMessage(solo.roomId, { playerToken: '' })),
    );
    expect(emptyToken.boundToken).toBeDefined();
    expect(manager.getRoom(solo.roomId)?.seats).toHaveLength(2);
  });

  it('returns room-not-found for a join token that names no live seat', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);
    const other = createRoom(manager);
    const before = snapshot(manager, created.roomId);

    // The room itself exists, so this does not take the unknown-room branch:
    // only the token is stale (it belongs to another live room here). It
    // cannot resume anything, so it answers exactly like a dissolved room on
    // the wire, while still carrying the live room's seq for the client's
    // stale-state bookkeeping.
    const foreign = manager.join(
      connection(),
      joinMessage(created.roomId, {
        requestId: 'req_foreign_token',
        playerToken: other.hostToken,
      }),
    );
    expectError(foreign, 'room-not-found');
    if (!foreign.ok) {
      expect(foreign.error).toMatchObject({
        code: 'room-not-found',
        requestId: 'req_foreign_token',
        roomId: created.roomId,
        currentSeq: before.seq,
      });
    }
    expect(manager.getRoom(created.roomId)).toEqual(before);
    expect(manager.getRoom(other.roomId)?.seats).toHaveLength(1);

    // A connection bound to a stale token selects the resume path even without
    // a message token; it must be rejected the same way, never fall through to
    // seating a fresh player.
    const bound = expectError(
      manager.join(
        connection('stale-bound-token'),
        joinMessage(created.roomId, { requestId: 'req_stale_bound_token' }),
      ),
      'room-not-found',
    );
    expect(bound.error.code).toBe('room-not-found');
    expect(bound.error.requestId).toBe('req_stale_bound_token');
    expect(manager.getRoom(created.roomId)).toEqual(before);

    // Rejections did not disturb the room: an actual seat token still resumes.
    const resumed = expectOk(
      manager.join(
        connection(),
        joinMessage(created.roomId, { playerToken: joined.guestToken }),
      ),
      [created.hostToken, joined.guestToken],
    );
    expect(resumed.boundToken).toBe(joined.guestToken);
    expect(manager.getRoom(created.roomId)).toEqual(before);
  });

  it('resumes playing with a snapshot and finished with the retained end', () => {
    const room = playingRoom();
    const allTokens = [room.hostToken, room.guestToken];
    const playing = snapshot(room.manager, room.roomId);
    const playingResume = expectOk(
      room.manager.join(
        connection(),
        joinMessage(room.roomId, { playerToken: room.guestToken }),
      ),
      allTokens,
    );
    // A reconnect gets the room state and one full snapshot at the current
    // seq; it must never replay offline action results or an old board.
    expect(
      playingResume.deliveries.map((delivery) => delivery.message.type),
    ).toEqual(['room_state', 'snapshot']);
    expect(playingResume.boundToken).toBe(room.guestToken);
    expect(playingResume.deliveries[0]?.message).toEqual({
      ...publicRoomState(playing),
      playerToken: room.guestToken,
    });
    const playingSnapshot = messagesOfType(playingResume, 'snapshot')[0];
    expect(playingSnapshot).toMatchObject({
      roomId: room.roomId,
      seq: playing.seq,
      matchId: room.match.matchId,
      turnId: room.match.state.turnId,
      turnPlayerId: room.match.state.turnPlayerId,
      deadlineAt: room.match.state.turnDeadlineAt,
      matchDeadlineAt: room.match.state.matchDeadlineAt,
    });
    expect(messagesOfType(playingResume, 'action_result')).toHaveLength(0);
    expect(room.manager.getRoom(room.roomId)).toEqual(playing);
    expect(room.manager.getMatch(room.roomId)).toBe(room.match);

    // Finish through a real forfeit so the match retains an end result to
    // recover. A reconnect then receives that end plus the finished state.
    const { hostId, guestId } = seatIds(room.manager, room.roomId);
    expectOk(room.manager.forfeit(room.roomId, room.match.matchId, guestId));
    const finished = snapshot(room.manager, room.roomId);
    const finishedResume = expectOk(
      room.manager.join(
        connection(),
        joinMessage(room.roomId, { playerToken: room.hostToken }),
      ),
      allTokens,
    );
    expect(
      finishedResume.deliveries.map((delivery) => delivery.message.type),
    ).toEqual(['room_state', 'end']);
    expect(finishedResume.boundToken).toBe(room.hostToken);
    expect(finishedResume.deliveries[0]?.message).toEqual({
      ...publicRoomState(finished),
      playerToken: room.hostToken,
    });
    expect(messagesOfType(finishedResume, 'end')[0]).toMatchObject({
      roomId: room.roomId,
      seq: finished.seq,
      matchId: room.match.matchId,
      reason: 'forfeit',
      winnerId: hostId,
      loserId: guestId,
    });
    expect(messagesOfType(finishedResume, 'action_result')).toHaveLength(0);
    expect(room.manager.getRoom(room.roomId)).toEqual(finished);
  });

  it('rejects a blank display name without seating anyone', () => {
    const manager = makeManager();
    expectError(manager.create(connection(), createMessage({ displayName: '   ' })), 'bad-request');
    expect(manager.roomCount).toBe(0);

    const created = createRoom(manager);
    expectError(
      manager.join(connection(), joinMessage(created.roomId, { displayName: '\t' })),
      'bad-request',
    );
    expect(manager.getRoom(created.roomId)?.seats).toHaveLength(1);
  });

  it('rejects a third seat with room-full and keeps the record unchanged', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    joinRoom(manager, created.roomId);
    const before = snapshot(manager, created.roomId);

    const failure = expectRejectedWithoutChange(
      manager,
      created.roomId,
      () => manager.join(connection(), joinMessage(created.roomId, { displayName: 'Alan' })),
      'room-full',
    );
    expect(failure.error.roomId).toBe(created.roomId);
    expect(failure.error.currentSeq).toBe(before.seq);
    expect(manager.getRoom(created.roomId)?.seats).toHaveLength(2);
  });

  it('rejects a new join once the room has started', () => {
    const room = playingRoom();
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () =>
        room.manager.join(
          connection(),
          joinMessage(room.roomId, { displayName: 'Late' }),
        ),
      'invalid-state',
    );
  });

  it('rejects an invalid config or protocol version without creating or mutating a room', () => {
    const manager = makeManager();
    expect(
      expectError(
        manager.create(
          connection(),
          createMessage({ config: { ...CONFIG, mines: CONFIG.rows * CONFIG.cols } }),
        ),
        'bad-request',
      ).error.code,
    ).toBe('bad-request');
    expect(manager.roomCount).toBe(0);

    expectError(
      manager.create(connection(), createMessage({ protocolVersion: PROTOCOL_VERSION + 1 })),
      'bad-request',
    );
    expect(manager.roomCount).toBe(0);

    const created = createRoom(manager);
    expect(manager.roomCount).toBe(1);

    // `join` repeats the same manager-level version guard; a mismatched
    // client must not take the second seat.
    expectRejectedWithoutChange(
      manager,
      created.roomId,
      () =>
        manager.join(
          connection(),
          joinMessage(created.roomId, { protocolVersion: PROTOCOL_VERSION + 1 }),
        ),
      'bad-request',
    );
    expect(manager.getRoom(created.roomId)?.seats).toHaveLength(1);
  });

  it('mints unique room ids and seat tokens across many creates', () => {
    const manager = makeManager();
    const ids: string[] = [];
    const tokens: string[] = [];
    for (let index = 0; index < 40; index += 1) {
      const created = createRoom(manager);
      ids.push(created.roomId);
      tokens.push(created.hostToken);
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(tokens).size).toBe(tokens.length);
    expect(manager.roomCount).toBe(ids.length);
  });
});

describe('online room one live seat per connection', () => {
  it('rejects a second create from a connection that already holds a live seat', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    const before = snapshot(manager, created.roomId);
    const host = connection(created.hostToken);

    const failure = expectError(
      manager.create(
        host,
        createMessage({ requestId: 'req_second_create', displayName: 'Ada again' }),
      ),
      'bad-request',
    );
    expect(failure.error.requestId).toBe('req_second_create');
    expect(failure.error.roomId).toBeNull();
    expect(manager.roomCount).toBe(1);
    expect(manager.getRoom(created.roomId)).toEqual(before);

    // The rejected create must not have disturbed the original seat: it still
    // answers lifecycle commands and can leave its room normally.
    expectOk(manager.ready(host, readyMessage(created.roomId, true)), [created.hostToken]);
    expectOk(manager.leave(host, leaveMessage(created.roomId)), [created.hostToken]);
    expect(manager.getRoom(created.roomId)).toBeUndefined();
    expect(manager.roomCount).toBe(0);
  });

  it('rejects joining another room from a connection that already holds a live seat', () => {
    const manager = makeManager();
    const first = createRoom(manager);
    const second = createRoom(manager);
    const firstBefore = snapshot(manager, first.roomId);
    const secondBefore = snapshot(manager, second.roomId);
    const bound = connection(first.hostToken);

    const withoutToken = expectError(
      manager.join(
        bound,
        joinMessage(second.roomId, { requestId: 'req_cross_room_without_token' }),
      ),
      'bad-request',
    );
    expect(withoutToken.error.requestId).toBe('req_cross_room_without_token');
    expect(withoutToken.error.roomId).toBe(second.roomId);
    expect(manager.getRoom(first.roomId)).toEqual(firstBefore);
    expect(manager.getRoom(second.roomId)).toEqual(secondBefore);

    const withToken = expectError(
      manager.join(
        bound,
        joinMessage(second.roomId, {
          requestId: 'req_cross_room_with_token',
          playerToken: second.hostToken,
        }),
      ),
      'bad-request',
    );
    expect(withToken.error.requestId).toBe('req_cross_room_with_token');
    expect(manager.getRoom(first.roomId)).toEqual(firstBefore);
    expect(manager.getRoom(second.roomId)).toEqual(secondBefore);
    expect(manager.roomCount).toBe(2);
  });

  it('rejects swapping a bound seat onto the other seat of the same room', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);
    const before = snapshot(manager, created.roomId);
    const host = connection(created.hostToken);

    const failure = expectError(
      manager.join(
        host,
        joinMessage(created.roomId, {
          requestId: 'req_swap_seat',
          playerToken: joined.guestToken,
          displayName: 'Host as guest',
        }),
      ),
      'bad-request',
    );
    expect(failure.error.requestId).toBe('req_swap_seat');
    expect(failure.error.roomId).toBe(created.roomId);
    expect(manager.getRoom(created.roomId)).toEqual(before);
  });

  it('counts a finished-room seat as live until its window is cleaned up', () => {
    const room = playingRoom();
    const { guestId } = seatIds(room.manager, room.roomId);
    expectOk(room.manager.forfeit(room.roomId, room.match.matchId, guestId));
    const finished = snapshot(room.manager, room.roomId);
    expect(finished.state).toBe('finished');
    const finishedHost = connection(room.hostToken);

    // The finished room retains its seats until #528's cleanup window closes,
    // so the bound host cannot already start over in a new room.
    expectError(
      room.manager.create(
        finishedHost,
        createMessage({ requestId: 'req_finished_create', displayName: 'Ada again' }),
      ),
      'bad-request',
    );
    const other = createRoom(room.manager);
    const otherBefore = snapshot(room.manager, other.roomId);
    expectError(
      room.manager.join(
        finishedHost,
        joinMessage(other.roomId, { requestId: 'req_finished_join' }),
      ),
      'bad-request',
    );
    expect(room.manager.getRoom(room.roomId)).toEqual(finished);
    expect(room.manager.getRoom(other.roomId)).toEqual(otherBefore);
  });

  it('keeps the same-room same-token join on the resume path', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    const before = snapshot(manager, created.roomId);
    const host = connection(created.hostToken);

    // The transport may call join again with no message token after binding
    // the seat on create; that is the retried/duplicate resume, not a rebind.
    const implicit = expectOk(
      manager.join(host, joinMessage(created.roomId, { requestId: 'req_resume_implicit' })),
      [created.hostToken],
    );
    expect(implicit.boundToken).toBe(created.hostToken);
    expect(implicit.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'room_state',
    ]);
    expect(manager.getRoom(created.roomId)).toEqual(before);

    const explicit = expectOk(
      manager.join(
        host,
        joinMessage(created.roomId, {
          requestId: 'req_resume_explicit',
          playerToken: created.hostToken,
        }),
      ),
      [created.hostToken],
    );
    expect(explicit.boundToken).toBe(created.hostToken);
    expect(manager.getRoom(created.roomId)).toEqual(before);
  });

  it('lets a stale token create a new room after its join-timeout dissolve', () => {
    let now = NOW;
    const manager = createRoomManager({ now: () => now });
    const created = createRoom(manager);
    const stale = connection(created.hostToken);

    now += JOIN_TIMEOUT_MS;
    expectOk(manager.timeout(created.roomId, 'join'));
    expect(manager.getRoom(created.roomId)).toBeUndefined();
    expect(manager.roomCount).toBe(0);

    // The dissolved room released the seat, so the old token no longer blocks
    // the connection; create issues a fresh token and room.
    const recreated = expectOk(
      manager.create(stale, createMessage({ requestId: 'req_recreate', displayName: 'Ada' })),
    );
    expect(recreated.boundToken).toBeDefined();
    expect(recreated.boundToken).not.toBe(created.hostToken);
    expect(manager.roomCount).toBe(1);
    const room = roomStateOf(recreated);
    expect(room.players).toHaveLength(1);
    expect(room.players[0]?.presence).toBe('online');
  });

  it('lets a token released by guest grace expiry create a new room', () => {
    let now = NOW;
    const manager = createRoomManager({ now: () => now });
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);

    // Grace expiry removes the guest seat, leaving its old token stale even
    // though the connection still carries the binding.
    expectOk(manager.setPresence(joined.guestToken, 'offline'), [
      created.hostToken,
      joined.guestToken,
    ]);
    now += RECONNECT_GRACE_MS;
    expectOk(manager.graceExpired(joined.guestToken), [created.hostToken]);
    expect(manager.getRoom(created.roomId)?.seats).toHaveLength(1);

    const stale = connection(joined.guestToken);
    const recreated = expectOk(
      manager.create(
        stale,
        createMessage({ requestId: 'req_stale_grace_create', displayName: 'Grace' }),
      ),
    );
    expect(recreated.boundToken).toBeDefined();
    expect(recreated.boundToken).not.toBe(joined.guestToken);
    expect(manager.roomCount).toBe(2);
    expect(roomStateOf(recreated).players).toHaveLength(1);
  });
});

describe('online room readiness and start', () => {
  it('moves waiting → ready when both seats are ready and back on unready', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    const host = connection(created.hostToken);

    const beforeHostReady = snapshot(manager, created.roomId);
    expectRoomStateBroadcast(manager.ready(host, readyMessage(created.roomId, true)), {
      state: 'waiting',
      seq: beforeHostReady.seq + 1,
      stateReason: null,
      ready: [true],
      playerIds: [beforeHostReady.hostId],
    });
    expect(manager.getRoom(created.roomId)?.state).toBe('waiting');

    const joined = joinRoom(manager, created.roomId);
    const guest = connection(joined.guestToken);
    expect(manager.getRoom(created.roomId)?.state).toBe('waiting');

    const beforeAllReady = snapshot(manager, created.roomId);
    expectRoomStateBroadcast(manager.ready(guest, readyMessage(created.roomId, true)), {
      state: 'ready',
      seq: beforeAllReady.seq + 1,
      stateReason: 'all-ready',
      ready: [true, true],
      playerIds: beforeAllReady.seats.map((seat) => seat.playerId),
    });
    expect(manager.getRoom(created.roomId)?.state).toBe('ready');
    expect(manager.getRoom(created.roomId)?.seats.every((seat) => seat.ready)).toBe(true);

    const beforeUnready = snapshot(manager, created.roomId);
    expectRoomStateBroadcast(manager.ready(host, readyMessage(created.roomId, false)), {
      state: 'waiting',
      seq: beforeUnready.seq + 1,
      stateReason: 'unready',
      ready: [false, true],
      playerIds: beforeUnready.seats.map((seat) => seat.playerId),
    });
    expect(manager.getRoom(created.roomId)?.state).toBe('waiting');

    const beforeReReady = snapshot(manager, created.roomId);
    expectRoomStateBroadcast(manager.ready(host, readyMessage(created.roomId, true)), {
      state: 'ready',
      seq: beforeReReady.seq + 1,
      stateReason: 'all-ready',
      ready: [true, true],
      playerIds: beforeReReady.seats.map((seat) => seat.playerId),
    });
    expect(manager.getRoom(created.roomId)?.state).toBe('ready');
  });

  it('rejects a non-boolean ready flag without changing the room', () => {
    const room = readyRoom();
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () =>
        room.manager.ready(connection(room.hostToken), {
          ...readyMessage(room.roomId, true),
          ready: 'yes' as unknown as boolean,
        }),
      'bad-request',
    );
  });

  it('rejects readiness and start from the wrong seat or state', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);

    expectRejectedWithoutChange(
      manager,
      created.roomId,
      () => manager.ready(connection('stale-token'), readyMessage(created.roomId, true)),
      'not-in-room',
    );
    expectRejectedWithoutChange(
      manager,
      created.roomId,
      () => manager.start(connection(created.hostToken), startMessage(created.roomId)),
      'invalid-state',
    );

    expectOk(manager.ready(connection(created.hostToken), readyMessage(created.roomId, true)));
    expectOk(manager.ready(connection(joined.guestToken), readyMessage(created.roomId, true)));
    const ready = manager.getRoom(created.roomId);
    expect(ready?.state).toBe('ready');

    expectRejectedWithoutChange(
      manager,
      created.roomId,
      () => manager.start(connection(joined.guestToken), startMessage(created.roomId)),
      'not-host',
    );
    expectRejectedWithoutChange(
      manager,
      created.roomId,
      () => manager.start(connection('stale-token'), startMessage(created.roomId)),
      'not-in-room',
    );
  });

  it('starts from ready with a new match id, seed and held engine', () => {
    const room = readyRoom();
    const before = snapshot(room.manager, room.roomId);

    const started = room.manager.start(
      connection(room.hostToken),
      startMessage(room.roomId),
    );
    const record = room.manager.getRoom(room.roomId);
    const match = room.manager.getMatch(room.roomId);

    expect(record).toMatchObject({
      state: 'playing',
      seq: before.seq + 1,
      hostId: before.hostId,
      turnPlayerId: before.hostId,
      stateReason: 'match-started',
      deadlineAt: NOW + TURN_TIMEOUT_MS,
    });
    expect(record?.matchId).toMatch(/^match_[0-9a-f-]{36}$/);
    expect(record?.matchId).not.toBeNull();

    expect(match).not.toBeNull();
    if (match === null) {
      return;
    }
    expect(match.matchId).toBe(record?.matchId);
    expect(Number.isSafeInteger(match.seed)).toBe(true);
    expect(match.seed).toBeGreaterThanOrEqual(0);
    expect(match.seed).toBeLessThan(0x1_0000_0000);
    expect(match.engine.state.status).toBe('ready');
    expect(match.engine.state.mineCount).toBe(CONFIG.mines);
    // The host moves first and the initial deadlines come from the defaults.
    expect(match.state.turnId).toBe(0);
    expect(match.state.turnPlayerId).toBe(before.hostId);
    expect(match.state.turnDeadlineAt).toBe(NOW + TURN_TIMEOUT_MS);
    expect(match.state.matchDeadlineAt).toBe(NOW + MATCH_TIMEOUT_MS);
    expect(match.state.seq).toBe(before.seq + 1);

    // start broadcasts the room state first, then the redacted snapshot to
    // both seats: one state change, one shared sequence.
    expect(messagesOfType(started, 'room_state')).toHaveLength(2);
    expect(messagesOfType(started, 'snapshot')).toHaveLength(2);
    // Two copies alone do not prove a broadcast: each seat must receive its
    // own `room_state`, and both must receive the shared snapshot.
    expectSeatBroadcast(started, 'room_state', [room.hostToken, room.guestToken]);
    expectSeatBroadcast(started, 'snapshot', [room.hostToken, room.guestToken]);
    expectRoomStateMessages(messagesOfType(started, 'room_state'), {
      state: 'playing',
      seq: before.seq + 1,
      ready: [true, true],
      playerIds: before.seats.map((seat) => seat.playerId),
      stateReason: 'match-started',
      matchId: record?.matchId ?? null,
      turnPlayerId: before.hostId,
    });
    const snapshots = messagesOfType(started, 'snapshot');
    expect(snapshots[0]).toMatchObject({
      type: 'snapshot',
      roomId: room.roomId,
      matchId: record?.matchId,
      seq: before.seq + 1,
      turnId: 0,
      turnPlayerId: before.hostId,
      deadlineAt: NOW + TURN_TIMEOUT_MS,
      matchDeadlineAt: NOW + MATCH_TIMEOUT_MS,
      seedHash: hashSeed(match.seed),
    });
    expect(snapshots[0]).toEqual(snapshots[1]);
    expect(JSON.stringify(snapshots[0])).not.toContain('"seed"');
    expect(JSON.stringify(snapshots[0])).not.toContain('"mine"');
    expect(snapshots[0]?.board.flat().every((cell) => !cell.revealed)).toBe(true);
  });

  it('rejects ready, leave and rematch while the match is playing', () => {
    const room = playingRoom();
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.ready(connection(room.hostToken), readyMessage(room.roomId, true)),
      'invalid-state',
    );
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.leave(connection(room.hostToken), leaveMessage(room.roomId)),
      'invalid-state',
    );
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.rematch(connection(room.hostToken), rematchMessage(room.roomId)),
      'invalid-state',
    );
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.start(connection(room.hostToken), startMessage(room.roomId)),
      'invalid-state',
    );
  });
});

describe('online room leave and dissolve', () => {
  it('keeps the room waiting when a waiting guest leaves', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);

    const beforeLeave = snapshot(manager, created.roomId);
    const left = expectOk(
      manager.leave(connection(joined.guestToken), leaveMessage(created.roomId)),
    );
    const room = manager.getRoom(created.roomId);
    expect(room?.state).toBe('waiting');
    expect(room?.seats).toHaveLength(1);
    expect(room?.seats[0]?.playerId).toBe(room?.hostId);
    expect(room?.stateReason).toBe('player-left');
    expectRoomStateBroadcast(left, {
      state: 'waiting',
      seq: beforeLeave.seq + 1,
      ready: [false],
      playerIds: [beforeLeave.hostId],
      stateReason: 'player-left',
    });
    expect(left.deliveries.map((delivery) => delivery.playerToken)).toEqual([
      created.hostToken,
    ]);

    // A fresh guest joins the same waiting room; the stale leave reason must
    // not survive into the new full-lobby broadcast.
    const rejoined = joinRoom(manager, created.roomId);
    expect(rejoined.guestToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(manager.getRoom(created.roomId)?.stateReason).toBe('guest-joined');
  });

  it('rejects leave and rematch from a connection with no seat', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    joinRoom(manager, created.roomId);

    // Both commands look the seat up before their state guard, so an unknown
    // token must be rejected as `not-in-room` instead of dereferencing null.
    expectRejectedWithoutChange(
      manager,
      created.roomId,
      () => manager.leave(connection('stale-token'), leaveMessage(created.roomId)),
      'not-in-room',
    );
    expectRejectedWithoutChange(
      manager,
      created.roomId,
      () => manager.rematch(connection('stale-token'), rematchMessage(created.roomId)),
      'not-in-room',
    );
    expect(manager.getRoom(created.roomId)?.seats).toHaveLength(2);
  });

  it('returns a ready room to waiting when the guest leaves', () => {
    const room = readyRoom();
    const before = snapshot(room.manager, room.roomId);
    const left = expectOk(
      room.manager.leave(connection(room.guestToken), leaveMessage(room.roomId)),
    );
    const next = room.manager.getRoom(room.roomId);

    expect(before.seats).toHaveLength(2);
    expect(next?.state).toBe('waiting');
    expect(next?.seats).toHaveLength(1);
    expect(next?.seq).toBe(before.seq + 1);
    expect(next?.stateReason).toBe('player-left');
    expectRoomStateBroadcast(left, {
      state: 'waiting',
      seq: before.seq + 1,
      ready: [true],
      playerIds: [before.hostId],
      stateReason: 'player-left',
    });
    expect(left.deliveries).toHaveLength(1);
    expect(left.deliveries[0]?.playerToken).toBe(room.hostToken);
  });

  it('dissolves the room when the host leaves waiting or ready', () => {
    for (const state of ['waiting', 'ready'] as const) {
      const manager = makeManager();
      const created = createRoom(manager);
      const joined = joinRoom(manager, created.roomId);
      if (state === 'ready') {
        expectOk(manager.ready(connection(created.hostToken), readyMessage(created.roomId, true)));
        expectOk(manager.ready(connection(joined.guestToken), readyMessage(created.roomId, true)));
      }
      expect(manager.getRoom(created.roomId)?.state).toBe(state);
      const beforeLeave = snapshot(manager, created.roomId);

      // The terminal broadcast must carry the dissolving transition's seq;
      // reusing the pre-dissolve seq would make clients drop the only message
      // that tells them the room is gone.
      expectRoomClosedBroadcast(
        manager.leave(connection(created.hostToken), leaveMessage(created.roomId)),
        {
          roomId: created.roomId,
          seq: beforeLeave.seq + 1,
          reason: 'host-left',
          playerTokens: [created.hostToken, joined.guestToken],
        },
      );
      expect(manager.getRoom(created.roomId)).toBeUndefined();
      expect(manager.roomCount).toBe(0);

      expectError(
        manager.join(connection(), joinMessage(created.roomId)),
        'room-not-found',
      );
    }
  });

  it('lets the server dissolve playing and finished rooms exactly once', () => {
    const playing = playingRoom();
    const beforePlayingDissolve = snapshot(playing.manager, playing.roomId);
    expectRoomClosedBroadcast(playing.manager.dissolve(playing.roomId, 'server-shutdown'), {
      roomId: playing.roomId,
      seq: beforePlayingDissolve.seq + 1,
      reason: 'server-shutdown',
      playerTokens: [playing.hostToken, playing.guestToken],
    });
    expect(playing.manager.getRoom(playing.roomId)).toBeUndefined();
    expectError(playing.manager.dissolve(playing.roomId, 'again'), 'room-not-found');

    const finished = playingRoom();
    expectOk(finished.manager.finishMatch(finished.roomId, finished.match.matchId, 'mine-hit'));
    const beforeFinishedDissolve = snapshot(finished.manager, finished.roomId);
    expectRoomClosedBroadcast(finished.manager.dissolve(finished.roomId, 'host-closed'), {
      roomId: finished.roomId,
      seq: beforeFinishedDissolve.seq + 1,
      reason: 'host-closed',
      playerTokens: [finished.hostToken, finished.guestToken],
    });
    expect(finished.manager.getRoom(finished.roomId)).toBeUndefined();

    // A blank server reason falls back to the neutral default instead of
    // broadcasting an empty room_closed reason.
    const blankReason = playingRoom();
    const beforeBlankDissolve = snapshot(blankReason.manager, blankReason.roomId);
    expectRoomClosedBroadcast(blankReason.manager.dissolve(blankReason.roomId, '   '), {
      roomId: blankReason.roomId,
      seq: beforeBlankDissolve.seq + 1,
      reason: 'dissolved',
      playerTokens: [blankReason.hostToken, blankReason.guestToken],
    });
  });

  it('rejects leave in finished because the room closes through dissolve', () => {
    const room = playingRoom();
    expectOk(room.manager.finishMatch(room.roomId, room.match.matchId, 'forfeit'));
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.leave(connection(room.hostToken), leaveMessage(room.roomId)),
      'invalid-state',
    );
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.leave(connection(room.guestToken), leaveMessage(room.roomId)),
      'invalid-state',
    );
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');
  });
});

describe('online room join timeout', () => {
  it('uses a 120 s deadline and rejects an early timeout without changing state', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const manager = makeManager({ now: () => Date.now() });
    const created = createRoom(manager);
    joinRoom(manager, created.roomId);
    const room = manager.getRoom(created.roomId);
    expect(room?.joinDeadlineAt).toBe(NOW + JOIN_TIMEOUT_MS);

    vi.advanceTimersByTime(JOIN_TIMEOUT_MS - 1);
    expectRejectedWithoutChange(
      manager,
      created.roomId,
      () => manager.timeout(created.roomId, 'join'),
      'deadline-passed',
    );
    expect(manager.getRoom(created.roomId)?.state).toBe('waiting');
  });

  it('dissolves after 120 s and delivers timeout + room_closed to both seats', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const manager = makeManager({ now: () => Date.now() });
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);
    const before = snapshot(manager, created.roomId);

    const results: RoomCommandResult[] = [];
    setTimeout(() => {
      results.push(manager.timeout(created.roomId, 'join'));
    }, JOIN_TIMEOUT_MS);

    vi.advanceTimersByTime(JOIN_TIMEOUT_MS - 1);
    expectError(manager.timeout(created.roomId, 'join'), 'deadline-passed');
    expect(manager.getRoom(created.roomId)).toEqual(before);

    vi.advanceTimersByTime(1);
    const result = results[0];
    if (result === undefined) {
      throw new Error('join timer did not fire');
    }
    const success = expectOk(result);

    expect(success.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'timeout',
      'timeout',
      'room_closed',
      'room_closed',
    ]);
    expect(success.deliveries.map((delivery) => delivery.playerToken)).toEqual([
      created.hostToken,
      joined.guestToken,
      created.hostToken,
      joined.guestToken,
    ]);
    expect(success.deliveries[0]?.message).toMatchObject({
      type: 'timeout',
      roomId: created.roomId,
      matchId: null,
      timer: 'join',
      subjectId: null,
      deadlineAt: before.joinDeadlineAt,
      resultingState: 'dissolved',
      reason: 'join-timeout',
    });
    expect(success.deliveries[2]?.message).toMatchObject({
      type: 'room_closed',
      roomId: created.roomId,
      reason: 'join-timeout',
      finalState: 'dissolved',
    });
    expectTimeoutThenClose(success, before.seq);

    expect(manager.getRoom(created.roomId)).toBeUndefined();
    expect(manager.roomCount).toBe(0);
    expectError(
      manager.join(connection(), joinMessage(created.roomId)),
      'room-not-found',
    );
  });

  it('uses the rematch-reset join window for the next timeout', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const manager = makeManager({ now: () => Date.now() });
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);
    expectOk(manager.ready(connection(created.hostToken), readyMessage(created.roomId, true)));
    expectOk(manager.ready(connection(joined.guestToken), readyMessage(created.roomId, true)));
    expectOk(manager.start(connection(created.hostToken), startMessage(created.roomId)));
    const match = manager.getMatch(created.roomId);
    if (match === null) {
      throw new Error('start must create a match');
    }
    expectOk(manager.finishMatch(created.roomId, match.matchId, 'mine-hit'));

    vi.advanceTimersByTime(60_000);
    expectOk(manager.rematch(connection(created.hostToken), rematchMessage(created.roomId, true)));
    expectOk(manager.rematch(connection(joined.guestToken), rematchMessage(created.roomId, true)));
    expect(manager.getRoom(created.roomId)?.joinDeadlineAt).toBe(NOW + 180_000);

    // The original create-time deadline is now stale.
    vi.advanceTimersByTime(60_000);
    expectError(manager.timeout(created.roomId, 'join'), 'deadline-passed');
    expect(manager.getRoom(created.roomId)?.state).toBe('ready');

    const beforeTimeout = snapshot(manager, created.roomId);
    vi.advanceTimersByTime(60_000);
    const success = expectOk(manager.timeout(created.roomId, 'join'));
    expect(success.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'timeout',
      'timeout',
      'room_closed',
      'room_closed',
    ]);
    expectTimeoutThenClose(success, beforeTimeout.seq);
    expect(manager.getRoom(created.roomId)).toBeUndefined();
  });

  it('also dissolves a ready room whose join window expires', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const manager = makeManager({ now: () => Date.now() });
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);
    expectOk(manager.ready(connection(created.hostToken), readyMessage(created.roomId, true)));
    expectOk(manager.ready(connection(joined.guestToken), readyMessage(created.roomId, true)));
    expect(manager.getRoom(created.roomId)?.state).toBe('ready');

    const beforeTimeout = snapshot(manager, created.roomId);
    vi.advanceTimersByTime(JOIN_TIMEOUT_MS);
    const success = expectOk(manager.timeout(created.roomId, 'join'));
    expect(success.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'timeout',
      'timeout',
      'room_closed',
      'room_closed',
    ]);
    expectTimeoutThenClose(success, beforeTimeout.seq);
    expect(manager.getRoom(created.roomId)).toBeUndefined();
  });

  it('rejects early turn/match timers and keeps the join timer out of playing', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const playing = playingRoom({ now: () => Date.now() });
    const beforePlaying = snapshot(playing.manager, playing.roomId);

    // A turn/match timer before its deadline must not end an early match.
    expectRejectedWithoutChange(
      playing.manager,
      playing.roomId,
      () => playing.manager.timeout(playing.roomId, 'turn'),
      'deadline-passed',
    );
    expectRejectedWithoutChange(
      playing.manager,
      playing.roomId,
      () => playing.manager.timeout(playing.roomId, 'match'),
      'deadline-passed',
    );

    // A join timer that was scheduled before `start` can fire after the
    // deadline while the match is running; it must not dissolve the room.
    vi.advanceTimersByTime(JOIN_TIMEOUT_MS + 1);
    expectRejectedWithoutChange(
      playing.manager,
      playing.roomId,
      () => playing.manager.timeout(playing.roomId, 'join'),
      'invalid-state',
    );
    expect(playing.manager.getRoom(playing.roomId)).toEqual(beforePlaying);
    expect(playing.manager.getMatch(playing.roomId)).toBe(playing.match);

    // The same expired join timer must not close a finished room either.
    expectOk(
      playing.manager.finishMatch(playing.roomId, playing.match.matchId, 'mine-hit'),
    );
    const beforeFinished = snapshot(playing.manager, playing.roomId);
    vi.advanceTimersByTime(JOIN_TIMEOUT_MS + 1);
    expectRejectedWithoutChange(
      playing.manager,
      playing.roomId,
      () => playing.manager.timeout(playing.roomId, 'join'),
      'invalid-state',
    );
    expect(playing.manager.getRoom(playing.roomId)).toEqual(beforeFinished);
  });
});

describe('online room reconnect and presence', () => {
  it('restores an offline seat at the current seq without moving deadlines', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now(), createSeed: () => 2_024 });
    const allTokens = [room.hostToken, room.guestToken];
    const before = snapshot(room.manager, room.roomId);
    const beforeMatch = room.match;

    // Going offline is connection state only: no seq bump, no room event and
    // no deadline reset.
    const offline = expectOk(
      room.manager.setPresence(room.guestToken, 'offline'),
      allTokens,
    );
    expect(offline.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'room_state',
      'room_state',
    ]);
    expect(room.manager.getRoom(room.roomId)?.seq).toBe(before.seq);
    expect(room.manager.getRoom(room.roomId)?.joinDeadlineAt).toBe(before.joinDeadlineAt);
    expect(room.manager.getRoom(room.roomId)?.deadlineAt).toBe(before.deadlineAt);
    expect(room.manager.getMatch(room.roomId)).toBe(beforeMatch);
    expect(
      room.manager.getRoom(room.roomId)?.seats.find((seat) => seat.playerToken === room.guestToken)
        ?.presence,
    ).toBe('offline');

    // A repeated presence value is idempotent and delivers nothing.
    expect(expectOk(room.manager.setPresence(room.guestToken, 'offline'))).toEqual({
      ok: true,
      deliveries: [],
    });

    // The opponent keeps playing while the guest is offline. The room seq
    // advances and the board changes, so a resume that only replays the
    // pre-offline state (or loses the offline increment) fails the assertions
    // below instead of passing them.
    const safe = firstHiddenSafeCell(room.manager, room.roomId);
    const action = expectOk(
      room.manager.action(
        connection(room.hostToken),
        actionFor(room.manager, room.roomId, { row: safe.row, col: safe.col }),
      ),
      allTokens,
    );
    expect(action.deliveries.some((delivery) => delivery.message.type === 'action_result')).toBe(
      true,
    );
    const afterAction = snapshot(room.manager, room.roomId);
    const afterMatch = matchOf(room.manager, room.roomId);
    expect(afterAction.seq).toBe(before.seq + 1);
    expect(afterMatch.state.seq).toBe(afterAction.seq);
    expect(afterMatch.state.finished).toBe(false);
    expect(afterMatch.state.turnId).toBe(beforeMatch.state.turnId + 1);
    expect(afterMatch.state.stats.revealedSafeCount).toBeGreaterThan(
      beforeMatch.state.stats.revealedSafeCount,
    );

    vi.advanceTimersByTime(RECONNECT_GRACE_MS - 1);
    const resumed = expectOk(
      room.manager.join(
        connection(),
        joinMessage(room.roomId, { playerToken: room.guestToken }),
      ),
      allTokens,
    );
    // Presence came back online, so both seats learn it; only the reconnecting
    // seat receives the full snapshot, and nothing replays offline actions.
    expect(resumed.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'room_state',
      'room_state',
      'snapshot',
    ]);
    expect(resumed.boundToken).toBe(room.guestToken);
    const resumedStates = messagesOfType(resumed, 'room_state');
    expect(resumedStates).toHaveLength(2);
    for (const state of resumedStates) {
      expect(state.state).toBe('playing');
      expect(state.seq).toBe(afterAction.seq);
      expect(state.players.every((player) => player.presence === 'online')).toBe(true);
    }
    // The reconnect snapshot is the current seq, not the one from before the
    // guest went offline, and it carries the board/turn caused by the action
    // the guest missed.
    const resumedSnapshot = messagesOfType(resumed, 'snapshot')[0];
    expect(resumedSnapshot).toMatchObject({
      seq: afterAction.seq,
      matchId: room.match.matchId,
      turnId: afterMatch.state.turnId,
      turnPlayerId: afterMatch.state.turnPlayerId,
      deadlineAt: afterMatch.state.turnDeadlineAt,
      matchDeadlineAt: afterMatch.state.matchDeadlineAt,
      revealedSafeCount: afterMatch.state.stats.revealedSafeCount,
    });
    expect(resumedSnapshot?.board[safe.row]?.[safe.col]?.revealed).toBe(true);
    expect(messagesOfType(resumed, 'action_result')).toHaveLength(0);
    expect(room.manager.getRoom(room.roomId)?.seq).toBe(afterAction.seq);
    expect(room.manager.getRoom(room.roomId)?.deadlineAt).toBe(afterAction.deadlineAt);
    expect(room.manager.getMatch(room.roomId)).toBe(afterMatch);

    // A repeated join is idempotent: no new seat, no seq/deadline movement,
    // and still exactly one snapshot for the resuming seat.
    const duplicate = expectOk(
      room.manager.join(
        connection(),
        joinMessage(room.roomId, { playerToken: room.guestToken }),
      ),
      allTokens,
    );
    expect(duplicate.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'room_state',
      'snapshot',
    ]);
    expect(duplicate.boundToken).toBe(room.guestToken);
    expect(room.manager.getRoom(room.roomId)?.seq).toBe(afterAction.seq);
    expect(room.manager.getRoom(room.roomId)?.deadlineAt).toBe(afterAction.deadlineAt);
    expect(room.manager.getRoom(room.roomId)?.seats).toHaveLength(ROOM_CAPACITY);
    expect(room.manager.getMatch(room.roomId)).toBe(afterMatch);
  });

  it('keeps the host identity and the start guard across a lobby reconnect', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = readyRoom({ now: () => Date.now() });
    const allTokens = [room.hostToken, room.guestToken];
    const { hostId } = seatIds(room.manager, room.roomId);

    expectOk(room.manager.setPresence(room.hostToken, 'offline'), allTokens);
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.start(connection(room.hostToken), startMessage(room.roomId)),
      'invalid-state',
    );
    expect(room.manager.getMatch(room.roomId)).toBeNull();

    // Within the grace window the same token restores the host seat instead
    // of seating a third player or dropping the host flag.
    const resumed = expectOk(
      room.manager.join(
        connection(),
        joinMessage(room.roomId, { playerToken: room.hostToken }),
      ),
      allTokens,
    );
    const state = messagesOfType(resumed, 'room_state')[0];
    expect(state?.state).toBe('ready');
    expect(state?.hostId).toBe(hostId);
    expect(state?.players.find((player) => player.isHost)).toMatchObject({
      playerId: hostId,
      presence: 'online',
      isHost: true,
    });

    expectOk(room.manager.start(connection(room.hostToken), startMessage(room.roomId)));
    expect(room.manager.getRoom(room.roomId)?.state).toBe('playing');
  });

  it('rejects start while the guest seat is offline', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = readyRoom({ now: () => Date.now() });
    const allTokens = [room.hostToken, room.guestToken];

    // The requester is the online host, so a guard that only checks the
    // requester accepts this start. The guest's presence must gate it too.
    expectOk(room.manager.setPresence(room.guestToken, 'offline'), allTokens);
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.start(connection(room.hostToken), startMessage(room.roomId)),
      'invalid-state',
    );
    expect(room.manager.getRoom(room.roomId)?.state).toBe('ready');
    expect(room.manager.getMatch(room.roomId)).toBeNull();
    expect(room.manager.getRoom(room.roomId)?.seats).toHaveLength(ROOM_CAPACITY);

    // The same request is accepted once the guest reconnects.
    expectOk(
      room.manager.join(
        connection(),
        joinMessage(room.roomId, { playerToken: room.guestToken }),
      ),
      allTokens,
    );
    expectOk(room.manager.start(connection(room.hostToken), startMessage(room.roomId)), allTokens);
    expect(room.manager.getRoom(room.roomId)?.state).toBe('playing');
    expect(room.manager.getMatch(room.roomId)).not.toBeNull();
  });

  it('releases a guest seat on grace expiry and invalidates its token', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const manager = makeManager({ now: () => Date.now() });
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);
    const before = snapshot(manager, created.roomId);
    expectOk(manager.setPresence(joined.guestToken, 'offline'));

    const expired = expectOk(manager.graceExpired(joined.guestToken), [
      created.hostToken,
      joined.guestToken,
    ]);
    expect(expired.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'room_state',
    ]);
    expect(manager.getRoom(created.roomId)?.state).toBe('waiting');
    expect(manager.getRoom(created.roomId)?.seq).toBe(before.seq + 1);
    expect(manager.getRoom(created.roomId)?.seats).toHaveLength(1);
    expect(manager.getRoom(created.roomId)?.stateReason).toBe('grace-expired');

    const expiredJoin = expectError(
      manager.join(connection(), joinMessage(created.roomId, { playerToken: joined.guestToken })),
      'room-not-found',
    );
    expect(expiredJoin.error.code).toBe('room-not-found');
    // A connection still bound to the released seat cannot resume it either.
    expectError(
      manager.join(connection(joined.guestToken), joinMessage(created.roomId)),
      'room-not-found',
    );
    // The freed seat is still fillable through a fresh join.
    const rejoin = joinRoom(manager, created.roomId);
    expect(rejoin.guestToken).not.toBe(joined.guestToken);
    expect(manager.getRoom(created.roomId)?.seats).toHaveLength(ROOM_CAPACITY);
  });

  it('returns a ready room to waiting when a guest grace runs out', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = readyRoom({ now: () => Date.now() });
    const before = snapshot(room.manager, room.roomId);
    expectOk(room.manager.setPresence(room.guestToken, 'offline'));

    const expired = expectOk(room.manager.graceExpired(room.guestToken), [
      room.hostToken,
      room.guestToken,
    ]);
    expect(expired.deliveries).toHaveLength(1);
    expect(room.manager.getRoom(room.roomId)?.state).toBe('waiting');
    expect(room.manager.getRoom(room.roomId)?.seq).toBe(before.seq + 1);
    expect(room.manager.getRoom(room.roomId)?.seats).toHaveLength(1);
    const expiredJoin = expectError(
      room.manager.join(
        connection(),
        joinMessage(room.roomId, { playerToken: room.guestToken }),
      ),
      'room-not-found',
    );
    expect(expiredJoin.error.code).toBe('room-not-found');
  });

  it('dissolves the room when a host grace runs out in waiting and ready', () => {
    for (const lobbyState of ['waiting', 'ready'] as const) {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      const base =
        lobbyState === 'ready'
          ? (() => {
              const room = readyRoom({ now: () => Date.now() });
              return {
                manager: room.manager,
                roomId: room.roomId,
                hostToken: room.hostToken,
                guestToken: room.guestToken,
              };
            })()
          : (() => {
              const manager = makeManager({ now: () => Date.now() });
              const created = createRoom(manager);
              const joined = joinRoom(manager, created.roomId);
              return {
                manager,
                roomId: created.roomId,
                hostToken: created.hostToken,
                guestToken: joined.guestToken,
              };
            })();
      const allTokens = [base.hostToken, base.guestToken];
      expect(base.manager.getRoom(base.roomId)?.state).toBe(lobbyState);
      const before = snapshot(base.manager, base.roomId);
      expectOk(base.manager.setPresence(base.hostToken, 'offline'), allTokens);

      const expired = expectOk(base.manager.graceExpired(base.hostToken), allTokens);
      expect(expired.deliveries.map((delivery) => delivery.message.type)).toEqual([
        'room_closed',
        'room_closed',
      ]);
      // The client-visible reason distinguishes a host grace timeout from an
      // explicit host leave, and the close carries the recorded final state.
      for (const closed of messagesOfType(expired, 'room_closed')) {
        expect(closed).toMatchObject({
          reason: 'host-grace-expired',
          finalState: 'dissolved',
          seq: before.seq + 1,
        });
      }
      expect(base.manager.getRoom(base.roomId)).toBeUndefined();
      expectError(
        base.manager.join(connection(), joinMessage(base.roomId, { playerToken: base.hostToken })),
        'room-not-found',
      );
      expectError(base.manager.graceExpired(base.guestToken), 'not-in-room');
      vi.useRealTimers();
    }
  });

  it('rejects a stale grace callback after the seat reconnected', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now() });
    const allTokens = [room.hostToken, room.guestToken];
    const { hostId } = seatIds(room.manager, room.roomId);
    // The host is on turn, so a grace callback that ignores presence would
    // forfeit a player who is already back online.
    expect(matchOf(room.manager, room.roomId).state.turnPlayerId).toBe(hostId);

    expectOk(room.manager.setPresence(room.hostToken, 'offline'), allTokens);
    expectOk(room.manager.setPresence(room.hostToken, 'online'), allTokens);
    const before = snapshot(room.manager, room.roomId);
    const beforeMatch = matchOf(room.manager, room.roomId);

    // The grace callback arrived after the reconnect won the race, so it is a
    // stale no-op instead of the second terminal transition.
    expectError(room.manager.graceExpired(room.hostToken), 'invalid-state');
    expect(room.manager.getRoom(room.roomId)).toEqual(before);
    expect(room.manager.getRoom(room.roomId)?.state).toBe('playing');
    expect(room.manager.getRoom(room.roomId)?.stateReason).not.toBe('turn-timeout');
    expect(room.manager.getMatch(room.roomId)).toBe(beforeMatch);
    expect(room.manager.getMatch(room.roomId)?.state.finished).toBe(false);
    expect(room.manager.getMatch(room.roomId)?.state.end).toBeNull();

    // The same late callback in a lobby must not release the online seat or
    // dissolve the room for its online host.
    const lobby = readyRoom({ now: () => Date.now() });
    const lobbyTokens = [lobby.hostToken, lobby.guestToken];
    expectOk(lobby.manager.setPresence(lobby.hostToken, 'offline'), lobbyTokens);
    expectOk(lobby.manager.setPresence(lobby.hostToken, 'online'), lobbyTokens);
    const beforeLobby = snapshot(lobby.manager, lobby.roomId);
    expectError(lobby.manager.graceExpired(lobby.hostToken), 'invalid-state');
    expect(lobby.manager.getRoom(lobby.roomId)).toEqual(beforeLobby);
    expect(lobby.manager.getRoom(lobby.roomId)?.state).toBe('ready');
    expect(lobby.manager.getRoom(lobby.roomId)?.seats).toHaveLength(ROOM_CAPACITY);
  });

  it('validates presence updates without moving the room sequence', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = readyRoom({ now: () => Date.now() });
    const allTokens = [room.hostToken, room.guestToken];
    const before = snapshot(room.manager, room.roomId);

    // Unknown tokens and illegal values are command errors, never a silent
    // success that would make the connection layer believe presence synced.
    expectError(room.manager.setPresence('no-such-token', 'offline'), 'not-in-room');
    expectError(room.manager.setPresence(room.guestToken, 'away' as PlayerPresence), 'bad-request');
    expect(room.manager.getRoom(room.roomId)).toEqual(before);

    // Every legal update rewrites only the seat's presence; the room sequence
    // and both deadlines stay exactly where they were.
    for (const presence of ['reconnecting', 'online'] as const) {
      const updated = expectOk(room.manager.setPresence(room.guestToken, presence), allTokens);
      expect(updated.deliveries.map((delivery) => delivery.message.type)).toEqual([
        'room_state',
        'room_state',
      ]);
      expect(room.manager.getRoom(room.roomId)?.seq).toBe(before.seq);
      expect(room.manager.getRoom(room.roomId)?.deadlineAt).toBe(before.deadlineAt);
      expect(room.manager.getRoom(room.roomId)?.joinDeadlineAt).toBe(before.joinDeadlineAt);
      expect(
        room.manager
          .getRoom(room.roomId)
          ?.seats.find((seat) => seat.playerToken === room.guestToken)?.presence,
      ).toBe(presence);
    }
    expect(room.manager.getRoom(room.roomId)?.seats.map((seat) => seat.playerToken)).toEqual(
      before.seats.map((seat) => seat.playerToken),
    );
    expect(room.manager.getRoom(room.roomId)?.state).toBe('ready');
    expect(room.manager.getMatch(room.roomId)).toBeNull();
  });

  it('retains a finished result and lets a reconnected pair rematch', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now() });
    const allTokens = [room.hostToken, room.guestToken];
    const { guestId } = seatIds(room.manager, room.roomId);
    expectOk(room.manager.forfeit(room.roomId, room.match.matchId, guestId));
    const finished = snapshot(room.manager, room.roomId);

    expectOk(room.manager.setPresence(room.hostToken, 'offline'), allTokens);
    expect(expectOk(room.manager.graceExpired(room.hostToken))).toEqual({
      ok: true,
      deliveries: [],
    });
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');
    expect(room.manager.getRoom(room.roomId)?.seq).toBe(finished.seq);

    const resumed = expectOk(
      room.manager.join(
        connection(),
        joinMessage(room.roomId, { playerToken: room.hostToken }),
      ),
      allTokens,
    );
    expect(resumed.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'room_state',
      'room_state',
      'end',
    ]);
    expect(messagesOfType(resumed, 'end')[0]).toMatchObject({
      reason: 'forfeit',
      seq: finished.seq,
      matchId: room.match.matchId,
      loserId: guestId,
    });

    // Both seats are back and can complete the rematch recovery path.
    expectOk(room.manager.rematch(connection(room.hostToken), rematchMessage(room.roomId, true)));
    expectOk(room.manager.rematch(connection(room.guestToken), rematchMessage(room.roomId, true)));
    expect(room.manager.getRoom(room.roomId)?.state).toBe('ready');
    expect(room.manager.getRoom(room.roomId)?.matchId).toBeNull();
    expect(room.manager.getRoom(room.roomId)?.joinDeadlineAt).toBe(NOW + JOIN_TIMEOUT_MS);
  });

  it('treats a dissolved room as unrecoverable', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);
    expectOk(manager.dissolve(created.roomId, 'host-left'));
    expect(manager.getRoom(created.roomId)).toBeUndefined();

    expectError(
      manager.join(connection(), joinMessage(created.roomId, { playerToken: joined.guestToken })),
      'room-not-found',
    );
    expectError(manager.graceExpired(joined.guestToken), 'not-in-room');
  });

  it('does not complete a rematch while one seat is offline', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now() });
    const allTokens = [room.hostToken, room.guestToken];
    const { guestId } = seatIds(room.manager, room.roomId);
    expectOk(room.manager.forfeit(room.roomId, room.match.matchId, guestId));

    // The guest votes while still online, then the host votes last while the
    // guest is offline. Both votes are in but the transition must still wait:
    // a guard that only checks the requesting seat would advance to `ready`
    // here even though the guest cannot see it.
    expectOk(room.manager.rematch(connection(room.guestToken), rematchMessage(room.roomId, true)));
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');
    expect(room.manager.getRoom(room.roomId)?.stateReason).toBe('rematch-pending');
    expectOk(room.manager.setPresence(room.guestToken, 'offline'), allTokens);
    const pendingSeats = snapshot(room.manager, room.roomId).seats;

    const blocked = expectOk(
      room.manager.rematch(connection(room.hostToken), rematchMessage(room.roomId, true)),
      allTokens,
    );
    expect(blocked.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'room_state',
      'room_state',
    ]);
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');
    expect(room.manager.getRoom(room.roomId)?.stateReason).toBe('rematch-waiting-online');
    expect(room.manager.getRoom(room.roomId)?.matchId).toBe(room.match.matchId);
    expect(room.manager.getRoom(room.roomId)?.seats).toEqual(pendingSeats);

    expectOk(
      room.manager.join(
        connection(),
        joinMessage(room.roomId, { playerToken: room.guestToken }),
      ),
      allTokens,
    );
    expectOk(room.manager.rematch(connection(room.guestToken), rematchMessage(room.roomId, true)));
    expect(room.manager.getRoom(room.roomId)?.state).toBe('ready');
    expect(room.manager.getRoom(room.roomId)?.matchId).toBeNull();
    expect(room.manager.getRoom(room.roomId)?.joinDeadlineAt).toBe(NOW + JOIN_TIMEOUT_MS);
  });
});

describe('online room turn and match timeouts', () => {
  it('forfeits the current player once when the turn timer expires', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now() });
    const allTokens = [room.hostToken, room.guestToken];
    const { hostId, guestId } = seatIds(room.manager, room.roomId);
    const before = snapshot(room.manager, room.roomId);
    expect(before.deadlineAt).toBe(NOW + TURN_TIMEOUT_MS);

    vi.advanceTimersByTime(TURN_TIMEOUT_MS);
    const expired = expectOk(room.manager.timeout(room.roomId, 'turn'), allTokens);
    expect(expired.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'timeout',
      'timeout',
      'end',
      'end',
      'room_state',
      'room_state',
    ]);
    for (const timeout of messagesOfType(expired, 'timeout')) {
      expect(timeout).toMatchObject({
        timer: 'turn',
        matchId: room.match.matchId,
        subjectId: hostId,
        deadlineAt: before.deadlineAt,
        resultingState: 'finished',
        reason: 'turn-timeout',
        seq: before.seq + 1,
      });
    }
    for (const end of messagesOfType(expired, 'end')) {
      expect(end).toMatchObject({
        reason: 'turn-timeout',
        winnerId: guestId,
        loserId: hostId,
        seq: before.seq + 1,
      });
      expect(countMines(end)).toBe(CONFIG.mines);
    }
    for (const state of messagesOfType(expired, 'room_state')) {
      expect(state).toMatchObject({
        state: 'finished',
        seq: before.seq + 1,
        turnPlayerId: null,
        deadlineAt: null,
        stateReason: 'turn-timeout',
      });
    }
    expect(room.manager.getRoom(room.roomId)?.seq).toBe(before.seq + 1);
    expect(room.manager.getMatch(room.roomId)?.state.end?.reason).toBe('turn-timeout');

    // Repeating the turn or match timer cannot produce a second terminal.
    const after = snapshot(room.manager, room.roomId);
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.timeout(room.roomId, 'turn'),
      'invalid-state',
    );
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.timeout(room.roomId, 'match'),
      'invalid-state',
    );
    expect(room.manager.getRoom(room.roomId)).toEqual(after);
  });

  it('forfeits the guest once when the guest is the current player at turn timeout', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now() });
    const allTokens = [room.hostToken, room.guestToken];
    const { hostId, guestId } = seatIds(room.manager, room.roomId);
    const safe = firstHiddenSafeCell(room.manager, room.roomId);
    expectOk(
      room.manager.action(
        connection(room.hostToken),
        actionFor(room.manager, room.roomId, { row: safe.row, col: safe.col }),
      ),
      allTokens,
    );
    // The accepted reveal rotates the turn to the guest, so this timeout must
    // forfeit the guest. A verdict that always picks the host seat would name
    // the wrong subject/winner/loser below.
    expect(matchOf(room.manager, room.roomId).state.turnPlayerId).toBe(guestId);
    const before = snapshot(room.manager, room.roomId);

    vi.advanceTimersByTime(TURN_TIMEOUT_MS);
    const expired = expectOk(room.manager.timeout(room.roomId, 'turn'), allTokens);
    expect(expired.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'timeout',
      'timeout',
      'end',
      'end',
      'room_state',
      'room_state',
    ]);
    for (const timeout of messagesOfType(expired, 'timeout')) {
      expect(timeout).toMatchObject({
        timer: 'turn',
        matchId: room.match.matchId,
        subjectId: guestId,
        deadlineAt: before.deadlineAt,
        resultingState: 'finished',
        reason: 'turn-timeout',
        seq: before.seq + 1,
      });
    }
    for (const end of messagesOfType(expired, 'end')) {
      expect(end).toMatchObject({
        reason: 'turn-timeout',
        winnerId: hostId,
        loserId: guestId,
        seq: before.seq + 1,
      });
    }
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');
    expect(room.manager.getRoom(room.roomId)?.stateReason).toBe('turn-timeout');
    expect(room.manager.getMatch(room.roomId)?.state.end).toMatchObject({
      reason: 'turn-timeout',
      winnerId: hostId,
      loserId: guestId,
    });
  });

  it('ranks players by revealed safe cells when the match timer expires', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now(), createSeed: () => 2_024 });
    const allTokens = [room.hostToken, room.guestToken];
    const { hostId, guestId } = seatIds(room.manager, room.roomId);
    const safe = firstHiddenSafeCell(room.manager, room.roomId);
    expectOk(
      room.manager.action(
        connection(room.hostToken),
        actionFor(room.manager, room.roomId, { row: safe.row, col: safe.col }),
      ),
      allTokens,
    );
    const counts = matchOf(room.manager, room.roomId).state.revealedSafeByPlayer;
    expect(counts[hostId]).toBeGreaterThan(0);
    expect(counts[guestId]).toBe(0);
    const before = snapshot(room.manager, room.roomId);

    vi.advanceTimersByTime(MATCH_TIMEOUT_MS);
    const expired = expectOk(room.manager.timeout(room.roomId, 'match'), allTokens);
    expect(expired.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'timeout',
      'timeout',
      'end',
      'end',
      'room_state',
      'room_state',
    ]);
    for (const timeout of messagesOfType(expired, 'timeout')) {
      expect(timeout).toMatchObject({
        timer: 'match',
        subjectId: null,
        deadlineAt: matchOf(room.manager, room.roomId).state.matchDeadlineAt,
        resultingState: 'finished',
        reason: 'match-timeout',
        seq: before.seq + 1,
      });
    }
    for (const end of messagesOfType(expired, 'end')) {
      expect(end).toMatchObject({
        reason: 'match-timeout',
        winnerId: hostId,
        loserId: guestId,
        seq: before.seq + 1,
      });
    }
    // Symmetric with the turn case: the match timer records its own reason on
    // the finished room, not the turn-forfeit one.
    for (const state of messagesOfType(expired, 'room_state')) {
      expect(state).toMatchObject({
        state: 'finished',
        seq: before.seq + 1,
        turnPlayerId: null,
        deadlineAt: null,
        stateReason: 'match-timeout',
      });
    }
    expect(room.manager.getRoom(room.roomId)?.stateReason).toBe('match-timeout');
    const after = snapshot(room.manager, room.roomId);
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.timeout(room.roomId, 'match'),
      'invalid-state',
    );
    expect(room.manager.getRoom(room.roomId)).toEqual(after);
  });

  it('treats equal safe-cell counts at match timeout as a draw', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now() });
    const allTokens = [room.hostToken, room.guestToken];
    const before = snapshot(room.manager, room.roomId);

    vi.advanceTimersByTime(MATCH_TIMEOUT_MS);
    const expired = expectOk(room.manager.timeout(room.roomId, 'match'), allTokens);
    const end = messagesOfType(expired, 'end')[0];
    expect(end).toMatchObject({
      reason: 'match-timeout',
      winnerId: null,
      loserId: null,
      seq: before.seq + 1,
    });
    // The match ended before the first reveal; the end board still publishes
    // the complete committed mine layout.
    expect(countMines(end as EndMessage)).toBe(CONFIG.mines);
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');
    expect(room.manager.getRoom(room.roomId)?.stateReason).toBe('match-timeout');
  });

  it('forfeits an offline current player and reserves an offline non-current seat', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now() });
    const allTokens = [room.hostToken, room.guestToken];
    const { guestId } = seatIds(room.manager, room.roomId);

    // The guest is not on turn: grace expiry only keeps the seat reserved.
    expectOk(room.manager.setPresence(room.guestToken, 'offline'), allTokens);
    const before = snapshot(room.manager, room.roomId);
    expect(expectOk(room.manager.graceExpired(room.guestToken), allTokens)).toEqual({
      ok: true,
      deliveries: [],
    });
    expect(room.manager.getRoom(room.roomId)).toEqual(before);
    expect(room.manager.getRoom(room.roomId)?.seats).toHaveLength(ROOM_CAPACITY);

    // Now the host, who is on turn, goes offline; grace expiry forfeits once.
    expectOk(room.manager.setPresence(room.hostToken, 'offline'), allTokens);
    const expired = expectOk(room.manager.graceExpired(room.hostToken), allTokens);
    expect(expired.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'timeout',
      'timeout',
      'end',
      'end',
      'room_state',
      'room_state',
    ]);
    expect(messagesOfType(expired, 'timeout')[0]).toMatchObject({
      timer: 'turn',
      reason: 'turn-timeout',
    });
    expect(messagesOfType(expired, 'end')[0]).toMatchObject({
      reason: 'turn-timeout',
      loserId: room.manager.getRoom(room.roomId)?.hostId,
    });
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');
    expect(room.manager.getMatch(room.roomId)?.state.end?.reason).toBe('turn-timeout');
    expect(guestId).not.toBe(room.manager.getRoom(room.roomId)?.hostId);

    // A second grace expiry resolves the already-finished room idempotently.
    const finished = snapshot(room.manager, room.roomId);
    expect(expectOk(room.manager.graceExpired(room.hostToken))).toEqual({
      ok: true,
      deliveries: [],
    });
    expect(room.manager.getRoom(room.roomId)).toEqual(finished);
  });

  it('forfeits an offline guest on its turn and reserves the offline host', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now() });
    const allTokens = [room.hostToken, room.guestToken];
    const { hostId, guestId } = seatIds(room.manager, room.roomId);

    // Host first reveal rotates the turn to the guest; the offline host is
    // then the non-current seat, so its grace expiry must keep the seat.
    const safe = firstHiddenSafeCell(room.manager, room.roomId);
    expectOk(
      room.manager.action(
        connection(room.hostToken),
        actionFor(room.manager, room.roomId, { row: safe.row, col: safe.col }),
      ),
      allTokens,
    );
    expect(matchOf(room.manager, room.roomId).state.turnPlayerId).toBe(guestId);

    expectOk(room.manager.setPresence(room.hostToken, 'offline'), allTokens);
    const beforeHostGrace = snapshot(room.manager, room.roomId);
    expect(expectOk(room.manager.graceExpired(room.hostToken), allTokens)).toEqual({
      ok: true,
      deliveries: [],
    });
    expect(room.manager.getRoom(room.roomId)).toEqual(beforeHostGrace);
    expect(room.manager.getRoom(room.roomId)?.seats).toHaveLength(ROOM_CAPACITY);

    // The guest is the current player: its grace expiry forfeits exactly once
    // and the host wins. A host-seat verdict would name the wrong loser.
    expectOk(room.manager.setPresence(room.guestToken, 'offline'), allTokens);
    const before = snapshot(room.manager, room.roomId);
    const expired = expectOk(room.manager.graceExpired(room.guestToken), allTokens);
    expect(expired.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'timeout',
      'timeout',
      'end',
      'end',
      'room_state',
      'room_state',
    ]);
    expect(messagesOfType(expired, 'timeout')[0]).toMatchObject({
      timer: 'turn',
      matchId: room.match.matchId,
      subjectId: guestId,
      deadlineAt: before.deadlineAt,
      reason: 'turn-timeout',
    });
    expect(messagesOfType(expired, 'end')[0]).toMatchObject({
      reason: 'turn-timeout',
      winnerId: hostId,
      loserId: guestId,
    });
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');
    expect(room.manager.getRoom(room.roomId)?.stateReason).toBe('turn-timeout');
    expect(room.manager.getMatch(room.roomId)?.state.end).toMatchObject({
      reason: 'turn-timeout',
      winnerId: hostId,
      loserId: guestId,
    });
  });
});

describe('online room finished and rematch', () => {
  it('keeps the finished result until both players accept the rematch', () => {
    const room = playingRoom();
    const beforeFinish = snapshot(room.manager, room.roomId);
    expectRoomStateBroadcast(
      room.manager.finishMatch(room.roomId, room.match.matchId, 'mine-hit'),
      {
        state: 'finished',
        seq: beforeFinish.seq + 1,
        stateReason: 'mine-hit',
        ready: [true, true],
        playerIds: beforeFinish.seats.map((seat) => seat.playerId),
        matchId: room.match.matchId,
      },
    );
    const finishedRecord = room.manager.getRoom(room.roomId);
    expect(finishedRecord).toMatchObject({
      state: 'finished',
      turnPlayerId: null,
      deadlineAt: null,
      stateReason: 'mine-hit',
    });
    expect(finishedRecord?.matchId).toBe(room.match.matchId);
    expect(room.manager.getMatch(room.roomId)).toBe(room.match);

    const beforeHostRematch = snapshot(room.manager, room.roomId);
    expectRoomStateBroadcast(
      room.manager.rematch(connection(room.hostToken), rematchMessage(room.roomId, true)),
      {
        state: 'finished',
        seq: beforeHostRematch.seq + 1,
        stateReason: 'rematch-pending',
        ready: [true, true],
        playerIds: beforeHostRematch.seats.map((seat) => seat.playerId),
        matchId: room.match.matchId,
      },
    );
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');
    expect(room.manager.getRoom(room.roomId)?.matchId).toBe(room.match.matchId);

    const beforeGuestRematch = snapshot(room.manager, room.roomId);
    expectRoomStateBroadcast(
      room.manager.rematch(connection(room.guestToken), rematchMessage(room.roomId, true)),
      {
        state: 'ready',
        seq: beforeGuestRematch.seq + 1,
        stateReason: 'rematch',
        ready: [true, true],
        playerIds: beforeGuestRematch.seats.map((seat) => seat.playerId),
        matchId: null,
      },
    );
    const ready = room.manager.getRoom(room.roomId);
    expect(ready).toMatchObject({
      state: 'ready',
      matchId: null,
      turnPlayerId: null,
      deadlineAt: null,
      stateReason: 'rematch',
      joinDeadlineAt: NOW + JOIN_TIMEOUT_MS,
    });
    expect(ready?.seats).toHaveLength(2);
    expect(ready?.seats.map((seat) => seat.playerId)).toEqual(
      finishedRecord?.seats.map((seat) => seat.playerId),
    );
    expect(ready?.seats.every((seat) => seat.ready)).toBe(true);
    expect(room.manager.getMatch(room.roomId)).toBeNull();
  });

  it('lets a decline cancel the whole pending rematch', () => {
    const room = playingRoom();
    expectOk(room.manager.finishMatch(room.roomId, room.match.matchId, 'forfeit'));
    expectOk(room.manager.rematch(connection(room.hostToken), rematchMessage(room.roomId, true)));
    const beforeDecline = snapshot(room.manager, room.roomId);
    // A decline is not a state transfer, but its broadcast still advances the
    // seq and must say why: clients may otherwise keep showing rematch-pending.
    expectRoomStateBroadcast(
      room.manager.rematch(connection(room.guestToken), rematchMessage(room.roomId, false)),
      {
        state: 'finished',
        seq: beforeDecline.seq + 1,
        stateReason: 'rematch-declined',
        ready: [true, true],
        playerIds: beforeDecline.seats.map((seat) => seat.playerId),
        matchId: room.match.matchId,
      },
    );
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');
    expect(room.manager.getRoom(room.roomId)?.matchId).toBe(room.match.matchId);

    // The host's earlier accept must have been cancelled too: one fresh
    // acceptance is not enough to restart the room.
    expectOk(room.manager.rematch(connection(room.guestToken), rematchMessage(room.roomId, true)));
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');

    expectOk(room.manager.rematch(connection(room.hostToken), rematchMessage(room.roomId, true)));
    expect(room.manager.getRoom(room.roomId)?.state).toBe('ready');
  });

  it('rejects a late end from an earlier match', () => {
    const room = playingRoom();
    const firstMatchId = room.match.matchId;
    expectOk(room.manager.finishMatch(room.roomId, firstMatchId, 'forfeit'));
    expectOk(room.manager.rematch(connection(room.hostToken), rematchMessage(room.roomId, true)));
    expectOk(room.manager.rematch(connection(room.guestToken), rematchMessage(room.roomId, true)));
    expectOk(room.manager.start(connection(room.hostToken), startMessage(room.roomId)));

    const failure = expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.finishMatch(room.roomId, firstMatchId, 'forfeit'),
      'invalid-state',
    );
    expect(failure.error.roomId).toBe(room.roomId);
    expect(room.manager.getRoom(room.roomId)?.state).toBe('playing');
  });

  it('starts the next match with a fresh id, seed and engine after rematch', () => {
    let now = NOW;
    let nextSeed = 1_000;
    const manager = createRoomManager({
      now: () => now,
      createSeed: () => {
        nextSeed += 1_000;
        return nextSeed;
      },
    });
    const created = createRoom(manager);
    const joined = joinRoom(manager, created.roomId);
    expectOk(manager.ready(connection(created.hostToken), readyMessage(created.roomId, true)));
    expectOk(manager.ready(connection(joined.guestToken), readyMessage(created.roomId, true)));
    const firstStart = expectOk(
      manager.start(connection(created.hostToken), startMessage(created.roomId)),
    );
    expect(firstStart.deliveries).toHaveLength(4);
    const firstMatch = manager.getMatch(created.roomId);
    if (firstMatch === null) {
      throw new Error('first start must create a match');
    }
    expect(firstMatch.seed).toBe(2_000);
    const firstMatchId = manager.getRoom(created.roomId)?.matchId;

    expectOk(manager.finishMatch(created.roomId, firstMatch.matchId, 'all-safe-revealed'));
    now += 30_000;
    expectOk(manager.rematch(connection(created.hostToken), rematchMessage(created.roomId, true)));
    expectOk(manager.rematch(connection(joined.guestToken), rematchMessage(created.roomId, true)));
    const rematchDeadline = manager.getRoom(created.roomId)?.joinDeadlineAt;
    expect(rematchDeadline).toBe(now + JOIN_TIMEOUT_MS);

    now += 5_000;
    expectOk(manager.start(connection(created.hostToken), startMessage(created.roomId)));
    const secondMatch = manager.getMatch(created.roomId);
    if (secondMatch === null) {
      throw new Error('second start must create a match');
    }
    expect(manager.getRoom(created.roomId)?.matchId).not.toBe(firstMatchId);
    expect(secondMatch.matchId).toBe(manager.getRoom(created.roomId)?.matchId);
    expect(secondMatch.seed).not.toBe(firstMatch.seed);
    expect(secondMatch.seed).toBe(3_000);
    expect(secondMatch.engine).not.toBe(firstMatch.engine);
    expect(manager.getRoom(created.roomId)?.state).toBe('playing');
  });

  it('rejects finish and rematch outside their allowed states', () => {
    const manager = makeManager();
    const created = createRoom(manager);
    expectRejectedWithoutChange(
      manager,
      created.roomId,
      () => manager.finishMatch(created.roomId, 'match_missing', 'mine-hit'),
      'invalid-state',
    );
    expectRejectedWithoutChange(
      manager,
      created.roomId,
      () => manager.rematch(connection(created.hostToken), rematchMessage(created.roomId)),
      'invalid-state',
    );
  });
});

describe('online room finished retention expiry', () => {
  it('dissolves at the deadline with one room_closed per seat and no timeout or end', () => {
    let now = NOW;
    const room = playingRoom({ now: () => now });
    expectOk(room.manager.finishMatch(room.roomId, room.match.matchId, 'forfeit'));

    const finished = snapshot(room.manager, room.roomId);
    expect(finished.state).toBe('finished');
    expect(finished.finishedDeadlineAt).toBe(NOW + FINISHED_RETENTION_MS);
    const playerTokens = finished.seats.map((seat) => seat.playerToken);

    // The window closes exactly at its deadline: the boundary is inclusive.
    now = finished.finishedDeadlineAt!;
    const result = room.manager.expireFinishedRetention(room.roomId);

    expectRoomClosedBroadcast(result, {
      roomId: room.roomId,
      seq: finished.seq + 1,
      reason: 'retention-expired',
      playerTokens,
    });
    expect(messagesOfType(result, 'room_closed')).toHaveLength(playerTokens.length);
    expect(messagesOfType(result, 'timeout')).toEqual([]);
    expect(messagesOfType(result, 'end')).toEqual([]);
    expect(room.manager.getRoom(room.roomId)).toBeUndefined();
    expect(room.manager.getMatch(room.roomId)).toBeNull();
    expect(room.manager.roomCount).toBe(0);
  });

  it('returns deadline-passed one millisecond early without touching the table', () => {
    let now = NOW;
    const room = playingRoom({ now: () => now });
    expectOk(room.manager.finishMatch(room.roomId, room.match.matchId, 'forfeit'));

    const before = snapshot(room.manager, room.roomId);
    const beforeMatch = room.manager.getMatch(room.roomId);
    now = before.finishedDeadlineAt! - 1;
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.expireFinishedRetention(room.roomId),
      'deadline-passed',
    );

    const after = room.manager.getRoom(room.roomId);
    expect(after?.state).toBe('finished');
    expect(after?.seq).toBe(before.seq);
    expect(after?.seats).toEqual(before.seats);
    expect(after?.finishedDeadlineAt).toBe(before.finishedDeadlineAt);
    expect(room.manager.getMatch(room.roomId)).toBe(beforeMatch);
    expect(room.manager.roomCount).toBe(1);
  });

  it('returns room-not-found after the dissolve and emits no second room_closed', () => {
    let now = NOW;
    const room = playingRoom({ now: () => now });
    expectOk(room.manager.finishMatch(room.roomId, room.match.matchId, 'forfeit'));
    const finished = snapshot(room.manager, room.roomId);

    now = finished.finishedDeadlineAt!;
    const first = room.manager.expireFinishedRetention(room.roomId);
    expectRoomClosedBroadcast(first, {
      roomId: room.roomId,
      seq: finished.seq + 1,
      reason: 'retention-expired',
      playerTokens: finished.seats.map((seat) => seat.playerToken),
    });

    const second = room.manager.expireFinishedRetention(room.roomId);
    expectError(second, 'room-not-found');
    expect('deliveries' in second).toBe(false);
    expect(room.manager.getRoom(room.roomId)).toBeUndefined();
    expect(room.manager.roomCount).toBe(0);
  });

  it('clears the window on a successful rematch and rejects the stale expiry', () => {
    let now = NOW;
    const room = playingRoom({ now: () => now });
    expectOk(room.manager.finishMatch(room.roomId, room.match.matchId, 'forfeit'));
    const finished = snapshot(room.manager, room.roomId);
    const oldDeadline = finished.finishedDeadlineAt!;

    now += 1_000;
    expectOk(
      room.manager.rematch(connection(room.hostToken), rematchMessage(room.roomId, true)),
    );
    expectOk(
      room.manager.rematch(connection(room.guestToken), rematchMessage(room.roomId, true)),
    );
    const ready = room.manager.getRoom(room.roomId);
    expect(ready?.state).toBe('ready');
    expect(ready?.finishedDeadlineAt).toBeNull();

    // The old window would have elapsed, but the rematch already cleared it.
    now = oldDeadline;
    expectRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.expireFinishedRetention(room.roomId),
      'invalid-state',
    );
    expect(room.manager.getRoom(room.roomId)?.state).toBe('ready');
    expect(room.manager.getRoom(room.roomId)?.finishedDeadlineAt).toBeNull();
    expect(room.manager.roomCount).toBe(1);
  });
});

describe('online authoritative match', () => {
  it('uses the configured turn and match timeouts for the start deadlines', () => {
    const room = playingRoom({ turnTimeoutMs: 1_000, matchTimeoutMs: 5_000 });
    const match = matchOf(room.manager, room.roomId);
    const record = room.manager.getRoom(room.roomId);

    expect(match.state.turnDeadlineAt).toBe(NOW + 1_000);
    expect(match.state.matchDeadlineAt).toBe(NOW + 5_000);
    expect(record?.deadlineAt).toBe(NOW + 1_000);
  });

  it('rotates the turn and resets the turn deadline from each accepted action', () => {
    let now = NOW;
    const room = playingRoom({
      now: () => now,
      turnTimeoutMs: 1_000,
      matchTimeoutMs: 60_000,
    });
    const { hostId, guestId } = seatIds(room.manager, room.roomId);

    now += 400;
    expectOk(
      room.manager.action(
        connection(room.hostToken),
        actionFor(room.manager, room.roomId, { actionId: 'rotate-1' }),
      ),
    );
    expect(room.manager.getRoom(room.roomId)).toMatchObject({
      turnPlayerId: guestId,
      deadlineAt: now + 1_000,
    });
    expect(matchOf(room.manager, room.roomId).state.turnDeadlineAt).toBe(now + 1_000);

    now += 500;
    const hidden = firstHiddenCell(room.manager, room.roomId);
    expectOk(
      room.manager.action(
        connection(room.guestToken),
        actionFor(room.manager, room.roomId, {
          actionId: 'rotate-2',
          kind: 'flag',
          row: hidden.row,
          col: hidden.col,
        }),
      ),
    );
    expect(room.manager.getRoom(room.roomId)).toMatchObject({
      turnPlayerId: hostId,
      deadlineAt: now + 1_000,
    });
    expect(matchOf(room.manager, room.roomId).state.turnId).toBe(2);
  });

  it('never lets a reset turn deadline run past the match deadline', () => {
    let now = NOW;
    const room = playingRoom({
      now: () => now,
      turnTimeoutMs: 10_000,
      matchTimeoutMs: 1_000,
    });

    now += 400;
    expectOk(
      room.manager.action(
        connection(room.hostToken),
        actionFor(room.manager, room.roomId, { actionId: 'capped-deadline' }),
      ),
    );
    expect(room.manager.getRoom(room.roomId)?.deadlineAt).toBe(NOW + 1_000);
    expect(matchOf(room.manager, room.roomId).state.turnDeadlineAt).toBe(NOW + 1_000);
  });

  it('accepts one action: room seq/turn advance, action_result then snapshot', () => {
    const room = playingRoom({ turnTimeoutMs: 1_000, matchTimeoutMs: 60_000 });
    const { guestId } = seatIds(room.manager, room.roomId);
    const before = snapshot(room.manager, room.roomId);
    const beforeMatch = matchOf(room.manager, room.roomId);

    const message = actionFor(room.manager, room.roomId, { actionId: 'host-reveal' });
    const result = room.manager.action(connection(room.hostToken), message);

    const success = expectOk(result);
    expect(success.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'action_result',
      'snapshot',
      'snapshot',
    ]);
    // The verdict goes to the actor first; the snapshot is a broadcast.
    expect(success.deliveries[0]?.playerToken).toBe(room.hostToken);
    expectSeatBroadcast(result, 'action_result', [room.hostToken]);

    const actionResult = messagesOfType(result, 'action_result')[0];
    if (actionResult === undefined) {
      throw new Error('expected an action_result delivery');
    }
    expect(actionResult).toMatchObject({
      type: 'action_result',
      roomId: room.roomId,
      matchId: room.match.matchId,
      actionId: 'host-reveal',
      seq: before.seq + 1,
      turnId: 1,
      accepted: true,
      reason: null,
      turnPlayerId: guestId,
      deadlineAt: NOW + 1_000,
    });
    expect(actionResult.revealedCells.length).toBeGreaterThan(0);
    expect(actionResult.flaggedCell).toBeNull();

    const snapshots = messagesOfType(result, 'snapshot');
    expect(snapshots).toHaveLength(2);
    // The accepted-action snapshot must reach both seats, not twice the actor.
    expectSeatBroadcast(result, 'snapshot', [room.hostToken, room.guestToken]);
    expect(snapshots[0]).toEqual(snapshots[1]);
    expect(snapshots[0]).toMatchObject({
      type: 'snapshot',
      roomId: room.roomId,
      matchId: room.match.matchId,
      seq: before.seq + 1,
      turnId: 1,
      turnPlayerId: guestId,
      deadlineAt: NOW + 1_000,
      matchDeadlineAt: NOW + 60_000,
      seedHash: beforeMatch.state.seedHash,
    });

    const after = snapshot(room.manager, room.roomId);
    expect(after).toMatchObject({
      state: 'playing',
      seq: before.seq + 1,
      turnPlayerId: guestId,
      deadlineAt: NOW + 1_000,
    });
    const afterMatch = matchOf(room.manager, room.roomId);
    expect(afterMatch.state.seq).toBe(before.seq + 1);
    expect(afterMatch.state.turnId).toBe(1);
    expect(afterMatch.state.turnPlayerId).toBe(guestId);
    expect(afterMatch.state.actions).toHaveLength(1);
    expect(afterMatch.state.digests).toHaveLength(1);
    expect(afterMatch.state.engine.state.board[0]?.[0]?.revealed).toBe(true);
  });

  it('returns the cached action_result for a repeated actionId without moving seq/turn', () => {
    const room = playingRoom();
    const message = actionFor(room.manager, room.roomId, { actionId: 'retry-me' });
    expectOk(room.manager.action(connection(room.hostToken), message));
    const before = snapshot(room.manager, room.roomId);
    const beforeMatch = matchOf(room.manager, room.roomId);

    // The host's turn has already passed when the retry arrives; idempotency
    // must win and return the cached verdict without applying a second step.
    const duplicate = room.manager.action(connection(room.hostToken), message);
    const success = expectOk(duplicate);
    expect(success.deliveries).toHaveLength(1);
    expect(success.deliveries[0]?.playerToken).toBe(room.hostToken);
    expect(success.deliveries[0]?.message.type).toBe('action_result');
    const cached = messagesOfType(duplicate, 'action_result')[0];
    if (cached === undefined) {
      throw new Error('expected the cached action_result');
    }
    expect(cached).toMatchObject({
      actionId: 'retry-me',
      accepted: true,
      seq: before.seq,
      turnId: beforeMatch.state.turnId,
    });

    expect(room.manager.getRoom(room.roomId)).toEqual(before);
    expect(matchOf(room.manager, room.roomId)).toBe(beforeMatch);
  });

  it('rejects another player reusing an accepted actionId without moving seq/turn', () => {
    const room = playingRoom();
    const message = actionFor(room.manager, room.roomId, { actionId: 'shared-id' });
    expectOk(room.manager.action(connection(room.hostToken), message));

    expectMatchRejectedWithoutChange(
      room.manager,
      room.roomId,
      () => room.manager.action(connection(room.guestToken), message),
      'invalid-action',
    );
  });

  it('rejects non-current, stale, expired, out-of-bounds and foreign actions unchanged', () => {
    const room = playingRoom({ turnTimeoutMs: 1_000, matchTimeoutMs: 60_000 });
    const manager = room.manager;
    const host = connection(room.hostToken);
    const guest = connection(room.guestToken);

    expectMatchRejectedWithoutChange(
      manager,
      room.roomId,
      () => manager.action(guest, actionFor(manager, room.roomId, { actionId: 'not-my-turn' })),
      'not-your-turn',
    );
    expectMatchRejectedWithoutChange(
      manager,
      room.roomId,
      () =>
        manager.action(
          host,
          actionFor(manager, room.roomId, {
            actionId: 'stale-seq',
            seq: (manager.getRoom(room.roomId)?.seq ?? 1) - 1,
          }),
        ),
      'stale-state',
    );
    expectMatchRejectedWithoutChange(
      manager,
      room.roomId,
      () =>
        manager.action(
          host,
          actionFor(manager, room.roomId, { actionId: 'stale-turn', turnId: 99 }),
        ),
      'stale-state',
    );
    expectMatchRejectedWithoutChange(
      manager,
      room.roomId,
      () =>
        manager.action(
          host,
          actionFor(manager, room.roomId, {
            actionId: 'out-of-bounds',
            row: CONFIG.rows,
            col: 0,
          }),
        ),
      'invalid-action',
    );
    expectMatchRejectedWithoutChange(
      manager,
      room.roomId,
      () =>
        manager.action(
          host,
          actionFor(manager, room.roomId, { actionId: 'other-match', matchId: 'match_other' }),
        ),
      'invalid-action',
    );
    expectMatchRejectedWithoutChange(
      manager,
      room.roomId,
      () => manager.action(connection('stale-token'), actionFor(manager, room.roomId)),
      'invalid-action',
    );

    expectMatchError(
      manager.action(host, {
        ...actionFor(manager, room.roomId, { actionId: 'missing-room' }),
        roomId: 'room_missing',
      }),
      'room-not-found',
    );

    // A cell that is already revealed is not a legal target, and the rejected
    // attempt must not consume the guest's turn either.
    expectOk(
      manager.action(host, actionFor(manager, room.roomId, { actionId: 'open-corner' })),
    );
    expectMatchRejectedWithoutChange(
      manager,
      room.roomId,
      () =>
        manager.action(
          guest,
          actionFor(manager, room.roomId, { actionId: 'already-revealed', row: 0, col: 0 }),
        ),
      'invalid-action',
    );

    // The deadline is exclusive: arriving exactly at it is already too late.
    let now = NOW;
    const timed = playingRoom({
      now: () => now,
      turnTimeoutMs: 1_000,
      matchTimeoutMs: 60_000,
    });
    now += 1_000;
    expectMatchRejectedWithoutChange(
      timed.manager,
      timed.roomId,
      () =>
        timed.manager.action(
          connection(timed.hostToken),
          actionFor(timed.manager, timed.roomId, { actionId: 'too-late' }),
        ),
      'deadline-passed',
    );

    // No action is valid before start; the lobby has no match at all.
    const lobby = readyRoom();
    expectMatchRejectedWithoutChange(
      lobby.manager,
      lobby.roomId,
      () =>
        lobby.manager.action(connection(lobby.hostToken), {
          type: 'action',
          roomId: lobby.roomId,
          matchId: 'match_missing',
          actionId: 'lobby-action',
          seq: 0,
          turnId: 0,
          kind: 'reveal',
          row: 0,
          col: 0,
          clientTimeMs: NOW,
        }),
      'invalid-action',
    );
  });

  it('broadcasts end and finishes the room when the current player hits a mine', () => {
    const room = playingRoom({ createSeed: () => 2_024 });
    const manager = room.manager;
    const { hostId, guestId } = seatIds(manager, room.roomId);
    const before = snapshot(manager, room.roomId);

    expectOk(
      manager.action(connection(room.hostToken), actionFor(manager, room.roomId, {
        actionId: 'first-reveal',
      })),
    );
    const mine = matchOf(manager, room.roomId)
      .state.engine.state.board.flat()
      .find((cell) => cell.mine && !cell.revealed && !cell.flagged);
    if (mine === undefined) {
      throw new Error('expected a hidden mine after the first reveal');
    }

    const result = manager.action(
      connection(room.guestToken),
      actionFor(manager, room.roomId, {
        actionId: 'hit-the-mine',
        row: mine.row,
        col: mine.col,
      }),
    );
    const success = expectOk(result);
    expect(success.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'action_result',
      'snapshot',
      'snapshot',
      'end',
      'end',
      'room_state',
      'room_state',
    ]);

    // The terminal snapshot and end are broadcasts: both seats must receive
    // one copy each, not two copies to the actor.
    expectSeatBroadcast(result, 'snapshot', [room.hostToken, room.guestToken]);
    expectSeatBroadcast(result, 'end', [room.hostToken, room.guestToken]);

    const ends = messagesOfType(result, 'end');
    expect(ends).toHaveLength(2);
    expect(ends[0]).toEqual(ends[1]);
    if (ends[0] === undefined) {
      throw new Error('expected an end delivery');
    }
    expect(ends[0]).toMatchObject({
      type: 'end',
      roomId: room.roomId,
      matchId: room.match.matchId,
      reason: 'mine-hit',
      winnerId: hostId,
      loserId: guestId,
      seed: room.match.seed,
      // Two accepted actions: the host's opening reveal and the fatal reveal.
      seq: before.seq + 2,
    });
    expect(countMines(ends[0])).toBe(CONFIG.mines);

    expectRoomStateMessages(messagesOfType(result, 'room_state'), {
      state: 'finished',
      seq: before.seq + 2,
      ready: [true, true],
      stateReason: 'mine-hit',
      matchId: room.match.matchId,
      turnPlayerId: null,
    });

    const record = manager.getRoom(room.roomId);
    expect(record).toMatchObject({
      state: 'finished',
      seq: before.seq + 2,
      turnPlayerId: null,
      deadlineAt: null,
      matchId: room.match.matchId,
    });
    const match = matchOf(manager, room.roomId);
    expect(match.state.finished).toBe(true);
    expect(match.state.end?.reason).toBe('mine-hit');
    expect(match.state.seq).toBe(before.seq + 2);

    expectMatchRejectedWithoutChange(
      manager,
      room.roomId,
      () => manager.action(connection(room.hostToken), actionFor(manager, room.roomId)),
      'invalid-action',
    );
  });

  it('forfeits into exactly one end per seat and a finished room', () => {
    const room = playingRoom();
    const manager = room.manager;
    const { guestId } = seatIds(manager, room.roomId);
    const before = snapshot(manager, room.roomId);

    expectMatchRejectedWithoutChange(
      manager,
      room.roomId,
      () => manager.forfeit(room.roomId, 'match_other', guestId),
      'invalid-action',
    );
    expectMatchRejectedWithoutChange(
      manager,
      room.roomId,
      () => manager.forfeit(room.roomId, room.match.matchId, 'player_missing'),
      'invalid-action',
    );

    const result = manager.forfeit(room.roomId, room.match.matchId, guestId);
    const success = expectOk(result);
    expect(success.deliveries.map((delivery) => delivery.message.type)).toEqual([
      'end',
      'end',
      'room_state',
      'room_state',
    ]);

    // One end per seat, not two to the forfeiting seat.
    expectSeatBroadcast(result, 'end', [room.hostToken, room.guestToken]);

    const ends = messagesOfType(result, 'end');
    expect(ends).toHaveLength(2);
    expect(ends[0]).toEqual(ends[1]);
    if (ends[0] === undefined) {
      throw new Error('expected an end delivery');
    }
    expect(ends[0]).toMatchObject({
      type: 'end',
      roomId: room.roomId,
      matchId: room.match.matchId,
      reason: 'forfeit',
      winnerId: before.hostId,
      loserId: guestId,
      seed: room.match.seed,
      seq: before.seq + 1,
    });
    expect(countMines(ends[0])).toBe(CONFIG.mines);

    expectRoomStateMessages(messagesOfType(result, 'room_state'), {
      state: 'finished',
      seq: before.seq + 1,
      ready: [true, true],
      stateReason: 'forfeit',
      matchId: room.match.matchId,
      turnPlayerId: null,
    });

    expect(manager.getRoom(room.roomId)).toMatchObject({
      state: 'finished',
      turnPlayerId: null,
      deadlineAt: null,
    });
    const match = matchOf(manager, room.roomId);
    expect(match.state.finished).toBe(true);
    expect(match.state.end?.reason).toBe('forfeit');
    expect(match.state.seq).toBe(before.seq + 1);

    expectMatchRejectedWithoutChange(
      manager,
      room.roomId,
      () => manager.forfeit(room.roomId, room.match.matchId, guestId),
      'invalid-action',
    );
  });

  it('clears the match runtime state on rematch and starts a fresh match', () => {
    const room = playingRoom();
    const manager = room.manager;
    const { guestId } = seatIds(manager, room.roomId);
    const firstMatchId = room.match.matchId;
    expectOk(manager.forfeit(room.roomId, firstMatchId, guestId));

    expectOk(manager.rematch(connection(room.hostToken), rematchMessage(room.roomId, true)));
    expectOk(manager.rematch(connection(room.guestToken), rematchMessage(room.roomId, true)));

    expect(manager.getRoom(room.roomId)).toMatchObject({
      state: 'ready',
      matchId: null,
      turnPlayerId: null,
      deadlineAt: null,
    });
    expect(manager.getMatch(room.roomId)).toBeNull();
    expect(manager.getReplayRecord(room.roomId)).toBeNull();
    expect(manager.getReplayDigests(room.roomId)).toBeNull();

    const restarted = manager.start(
      connection(room.hostToken),
      startMessage(room.roomId),
    );
    expectOk(restarted);
    const second = matchOf(manager, room.roomId);
    expect(second.matchId).not.toBe(firstMatchId);
    expect(second.state.actions).toEqual([]);
    expect(second.state.digests).toEqual([]);
    expect(second.state.finished).toBe(false);
    expect(second.state.seq).toBe(manager.getRoom(room.roomId)?.seq);
    expect(messagesOfType(restarted, 'snapshot')[0]?.seq).toBe(
      manager.getRoom(room.roomId)?.seq,
    );
  });

  it('exposes the replay record and digests of the accepted actions', () => {
    const room = playingRoom({ turnTimeoutMs: 1_000, matchTimeoutMs: 60_000 });
    const manager = room.manager;
    const before = snapshot(manager, room.roomId);

    expect(manager.getReplayRecord('room_missing')).toBeNull();
    expect(manager.getReplayDigests('room_missing')).toBeNull();
    const empty = manager.getReplayRecord(room.roomId);
    if (empty === null) {
      throw new Error('a started match must expose a replay record');
    }
    expect(empty.actions).toEqual([]);
    expect(manager.getReplayDigests(room.roomId)).toEqual([]);

    expectOk(
      manager.action(
        connection(room.hostToken),
        actionFor(manager, room.roomId, { actionId: 'replay-reveal' }),
      ),
    );
    const hidden = firstHiddenCell(manager, room.roomId);
    expectOk(
      manager.action(
        connection(room.guestToken),
        actionFor(manager, room.roomId, {
          actionId: 'replay-flag',
          kind: 'flag',
          row: hidden.row,
          col: hidden.col,
        }),
      ),
    );

    const record = manager.getReplayRecord(room.roomId);
    const digests = manager.getReplayDigests(room.roomId);
    if (record === null || digests === null) {
      throw new Error('the accepted actions must be recorded for replay');
    }
    expect(record.matchId).toBe(room.match.matchId);
    expect(record.seed).toBe(room.match.seed);
    expect(record.config).toEqual(CONFIG);
    expect(record.actions.map((action) => action.seq)).toEqual([
      before.seq + 1,
      before.seq + 2,
    ]);
    expect(record.actions.map((action) => action.actionId)).toEqual([
      'replay-reveal',
      'replay-flag',
    ]);
    expect(record.actions.map((action) => action.kind)).toEqual(['reveal', 'flag']);
    expect(digests.map((digest) => digest.seq)).toEqual([before.seq + 1, before.seq + 2]);

    const outcome = replayMatch(record, digests);
    expect(outcome.digests).toEqual([...digests]);
    expect(outcome.status).toBe('playing');
  });
});

describe('online room unplayed end replay audit', () => {
  const UNPLAYED_END_SEED = 2_024;

  it('recomputes an unplayed forfeit board from the public replay record', () => {
    const room = playingRoom({ createSeed: () => UNPLAYED_END_SEED });
    const { guestId } = seatIds(room.manager, room.roomId);

    // No reveal was ever attempted, so the engine is still `ready` when the
    // room forfeits; the published end board still carries every mine.
    const end = endOf(room.manager.forfeit(room.roomId, room.match.matchId, guestId));
    expect(end).toMatchObject({
      reason: 'forfeit',
      matchId: room.match.matchId,
      loserId: guestId,
      seed: UNPLAYED_END_SEED,
    });
    const record = expectUnplayedEndAudit(room.manager, room.roomId, end, room.match);
    expect(record.actions).toEqual([]);
  });

  it('recomputes an unplayed turn-timeout board from the public replay record', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now(), createSeed: () => UNPLAYED_END_SEED });
    vi.advanceTimersByTime(TURN_TIMEOUT_MS);

    const end = endOf(room.manager.timeout(room.roomId, 'turn'));
    expect(end).toMatchObject({
      reason: 'turn-timeout',
      matchId: room.match.matchId,
      seed: UNPLAYED_END_SEED,
    });
    // The turn timer can fire without any accepted action.
    expect(matchOf(room.manager, room.roomId).state.end?.reason).toBe('turn-timeout');
    const record = expectUnplayedEndAudit(room.manager, room.roomId, end, room.match);
    expect(record.actions).toEqual([]);
  });

  it('recomputes an unplayed match-timeout board from the public replay record', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const room = playingRoom({ now: () => Date.now(), createSeed: () => UNPLAYED_END_SEED });
    vi.advanceTimersByTime(MATCH_TIMEOUT_MS);

    const end = endOf(room.manager.timeout(room.roomId, 'match'));
    expect(end).toMatchObject({
      reason: 'match-timeout',
      matchId: room.match.matchId,
      seed: UNPLAYED_END_SEED,
    });
    const record = expectUnplayedEndAudit(room.manager, room.roomId, end, room.match);
    expect(record.actions).toEqual([]);
  });

  it('recomputes a flag-only unplayed board without recording a reveal probe', () => {
    const room = playingRoom({ createSeed: () => UNPLAYED_END_SEED });
    const manager = room.manager;
    const { guestId } = seatIds(manager, room.roomId);
    // Two distinct cells, each toggled once, so the public flag set is unambiguous.
    const [hostCell, guestCell] = matchOf(manager, room.roomId)
      .state.engine.state.board.flat()
      .filter((cell) => !cell.revealed && !cell.flagged);
    if (hostCell === undefined || guestCell === undefined) {
      throw new Error('expected two hidden cells for the flag-only opening');
    }
    expectOk(
      manager.action(
        connection(room.hostToken),
        actionFor(manager, room.roomId, {
          actionId: 'flag-host',
          kind: 'flag',
          row: hostCell.row,
          col: hostCell.col,
        }),
      ),
    );
    expectOk(
      manager.action(
        connection(room.guestToken),
        actionFor(manager, room.roomId, {
          actionId: 'flag-guest',
          kind: 'flag',
          row: guestCell.row,
          col: guestCell.col,
        }),
      ),
    );
    // Flags are public actions, but they still never plant the mines.
    expect(matchOf(manager, room.roomId).state.engine.state.status).toBe('ready');

    const end = endOf(manager.forfeit(room.roomId, room.match.matchId, guestId));
    expect(end).toMatchObject({ reason: 'forfeit', seed: UNPLAYED_END_SEED });
    expect(end.finalSnapshot.flat().filter((cell) => cell.flagged)).toHaveLength(2);

    const record = expectUnplayedEndAudit(manager, room.roomId, end, room.match);
    expect(record.actions.map((action) => [action.kind, action.row, action.col])).toEqual([
      ['flag', hostCell.row, hostCell.col],
      ['flag', guestCell.row, guestCell.col],
    ]);
  });
});

describe('online room isolation and source constraints', () => {
  it('returns room-not-found for every command against an unknown room', () => {
    const manager = makeManager();
    const missing = 'room_missing';
    const token = 'stale-token';
    const results: ReadonlyArray<readonly [string, RoomCommandResult]> = [
      ['join', manager.join(connection(), joinMessage(missing))],
      ['ready', manager.ready(connection(token), readyMessage(missing, true))],
      ['start', manager.start(connection(token), startMessage(missing))],
      ['leave', manager.leave(connection(token), leaveMessage(missing))],
      ['rematch', manager.rematch(connection(token), rematchMessage(missing))],
      ['dissolve', manager.dissolve(missing, 'server-shutdown')],
      ['timeout', manager.timeout(missing, 'join')],
      // Match-layer seam (#484): not a wire command, but it has its own
      // explicit room-not-found branch and must not throw on a missing room.
      ['finishMatch', manager.finishMatch(missing, 'match_missing', 'mine-hit')],
    ];

    for (const [name, result] of results) {
      expectError(result, 'room-not-found');
      if (!result.ok) {
        expect(result.error.code, name).toBe('room-not-found');
      }
      expect(result.ok, name).toBe(false);
    }
    expect(manager.roomCount).toBe(0);
  });

  it('cannot recover a live room from another manager instance', () => {
    const first = makeManager();
    const created = createRoom(first);
    joinRoom(first, created.roomId);
    expect(first.roomCount).toBe(1);

    const second = makeManager();
    expect(second.roomCount).toBe(0);
    expect(second.getRoom(created.roomId)).toBeUndefined();
    expectError(second.join(connection(), joinMessage(created.roomId)), 'room-not-found');
    expectError(
      second.rematch(
        connection('unknown-token'),
        rematchMessage(created.roomId),
      ),
      'room-not-found',
    );
  });

  it('keeps the room table free of filesystem and database imports', () => {
    expect(MANAGER_SOURCE).not.toMatch(/node:fs|from\s+['"]fs['"]|import\s*\(\s*['"]fs['"]/);
    expect(MANAGER_SOURCE).not.toMatch(/\b(readFile|writeFile|appendFile|createReadStream)\b/);
    expect(MANAGER_SOURCE).not.toMatch(
      /from\s+['"](?:node:)?(?:sqlite|better-sqlite3|pg|mysql|mysql2|mongodb|redis|ioredis|prisma|knex|typeorm)['"]/,
    );
  });
});
