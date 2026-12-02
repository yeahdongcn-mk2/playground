import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  broadcastToSeats,
  createRoomId,
  DEFAULT_ROOM_SERVER_PORT,
  FINISHED_RETENTION_MS,
  issuePlayerToken,
  JOIN_TIMEOUT_MS,
  MATCH_TIMEOUT_MS,
  publicRoomState,
  ROOM_CAPACITY,
  ROOM_ERROR_CODES,
  ROOM_ERROR_PROTOCOL_CODE,
  roomErrorMessage,
  roomStateDeliveries,
  seatedCommandSuccess,
  TURN_TIMEOUT_MS,
  type MatchCommandResult,
  type MatchRoomManager,
  type PublicRoomState,
  type RoomCommandResult,
  type RoomConnection,
  type RoomErrorCode,
  type RoomManager,
  type RoomRecord,
  type RoomSeat,
} from '../../server/room/contracts';
import type { DeadlineRoomManager } from '../../server/room/deadline-scheduler';
import {
  createRoomManager,
  type InMemoryRoomManager,
} from '../../server/room/room-manager';
import {
  createProtocolError,
  validateClientMessage,
  validateServerMessage,
} from '../../src/games/minesweeper/online/index';
import type {
  ActionMessage,
  CreateMessage,
  JoinMessage,
  LeaveMessage,
  ProtocolErrorCode,
  ReadyMessage,
  RematchMessage,
  RoomStateMessage,
  StartMessage,
  TimeoutMessage,
} from '../../src/games/minesweeper/online/index';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DESIGN = readFileSync(join(ROOT, 'docs', 'minesweeper-online-design.md'), 'utf8');

interface LifecycleTimer {
  readonly defaultMs: number;
}

interface LifecycleEvent {
  readonly name: string;
}

interface LifecycleDesign {
  readonly capacity: number;
  readonly timers: {
    readonly join: LifecycleTimer;
    readonly turn: LifecycleTimer;
    readonly match: LifecycleTimer;
    readonly finished: LifecycleTimer;
  };
  readonly events: readonly LifecycleEvent[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Parse the JSON fenced block immediately after a design marker. */
function readJsonBlock(marker: string): unknown {
  const pattern = new RegExp(
    '<!--\\s*' + escapeRegExp(marker) + '\\s*-->\\s*```json\\s*\\n([\\s\\S]*?)\\n```',
  );
  const match = pattern.exec(DESIGN);
  if (match === null) {
    throw new Error(`Missing ${marker} JSON block in docs/minesweeper-online-design.md.`);
  }
  const block = match[1];
  if (block === undefined || block.trim().length === 0) {
    throw new Error(`Empty ${marker} JSON block in docs/minesweeper-online-design.md.`);
  }
  return JSON.parse(block) as unknown;
}

const LIFECYCLE = readJsonBlock('design:room-lifecycle') as LifecycleDesign;

const CONFIG = {
  rows: 9,
  cols: 9,
  mines: 10,
  firstClickSafe: true,
} as const satisfies CreateMessage['config'];

const JOINED_AT = 1_700_000_000_000;

interface RoomWireExpectation {
  readonly code: RoomErrorCode;
  readonly wireCode: ProtocolErrorCode;
  readonly message: string;
}

/**
 * Independent wire contract for every room failure.
 *
 * This table is deliberately hand-written. It must NOT be derived from
 * `ROOM_ERROR_PROTOCOL_CODE` / the private message table, otherwise a wrong
 * mapping or default text would keep the tests green.
 */
const ROOM_ERROR_WIRE_EXPECTATIONS: readonly RoomWireExpectation[] = [
  { code: 'room-not-found', wireCode: 'room-not-found', message: 'room not found' },
  { code: 'room-full', wireCode: 'bad-request', message: 'room is full' },
  { code: 'not-in-room', wireCode: 'bad-request', message: 'player is not in this room' },
  { code: 'not-host', wireCode: 'bad-request', message: 'only the room host may do that' },
  {
    code: 'not-ready',
    wireCode: 'bad-request',
    message: 'both players must be ready first',
  },
  {
    code: 'invalid-state',
    wireCode: 'bad-request',
    message: 'event is not valid in the current room state',
  },
  {
    code: 'deadline-passed',
    wireCode: 'deadline-passed',
    message: 'the room deadline has passed',
  },
  { code: 'bad-request', wireCode: 'bad-request', message: 'bad request' },
];

function hostSeat(): RoomSeat {
  return {
    playerId: 'player_host',
    playerToken: issuePlayerToken(),
    displayName: 'Ada',
    ready: true,
    presence: 'online',
    isHost: true,
    joinedAt: JOINED_AT,
  };
}

function guestSeat(): RoomSeat {
  return {
    playerId: 'player_guest',
    playerToken: issuePlayerToken(),
    displayName: 'Grace',
    ready: false,
    presence: 'online',
    isHost: false,
    joinedAt: JOINED_AT + 1,
  };
}

/** A complete room record; overrides replace whole fields, never mutate. */
function makeRoom(overrides: Partial<RoomRecord> = {}): RoomRecord {
  const seat = hostSeat();
  return {
    roomId: 'room_contract_test',
    config: CONFIG,
    capacity: ROOM_CAPACITY,
    state: 'waiting',
    seq: 3,
    hostId: seat.playerId,
    seats: [seat, guestSeat()],
    matchId: null,
    turnPlayerId: null,
    joinDeadlineAt: JOINED_AT + JOIN_TIMEOUT_MS,
    deadlineAt: null,
    finishedDeadlineAt: null,
    stateReason: null,
    ...overrides,
  };
}

const CREATE_MESSAGE: CreateMessage = {
  type: 'create',
  requestId: 'req_create',
  protocolVersion: 1,
  config: CONFIG,
  displayName: 'Ada',
};

const JOIN_MESSAGE: JoinMessage = {
  type: 'join',
  requestId: 'req_join',
  protocolVersion: 1,
  roomId: 'room_contract_test',
  displayName: 'Grace',
};

const RESUME_JOIN_MESSAGE: JoinMessage = {
  ...JOIN_MESSAGE,
  playerToken: issuePlayerToken(),
};

const READY_MESSAGE: ReadyMessage = {
  type: 'ready',
  roomId: 'room_contract_test',
  requestId: 'req_ready',
  ready: true,
};

const START_MESSAGE: StartMessage = {
  type: 'start',
  roomId: 'room_contract_test',
  requestId: 'req_start',
};

const LEAVE_MESSAGE: LeaveMessage = {
  type: 'leave',
  roomId: 'room_contract_test',
  requestId: 'req_leave',
};

const REMATCH_MESSAGE: RematchMessage = {
  type: 'rematch',
  roomId: 'room_contract_test',
  requestId: 'req_rematch',
  accept: true,
};

const ACTION_MESSAGE: ActionMessage = {
  type: 'action',
  roomId: 'room_contract_test',
  matchId: 'match_contract_test',
  actionId: 'action_1',
  seq: 5,
  turnId: 2,
  kind: 'reveal',
  row: 3,
  col: 4,
  clientTimeMs: JOINED_AT + 10,
};

const TIMEOUT_MESSAGE: TimeoutMessage = {
  type: 'timeout',
  roomId: 'room_contract_test',
  matchId: null,
  seq: 4,
  timer: 'join',
  subjectId: null,
  deadlineAt: JOINED_AT + JOIN_TIMEOUT_MS,
  resultingState: 'dissolved',
  reason: 'join-timeout',
};

const CONNECTION: RoomConnection = {
  connectionId: 'connection_1',
  playerToken: null,
};

/**
 * Every design event the room manager owns. The `satisfies` clause makes
 * deleting or renaming a `RoomManager` method a type error here too.
 */
const ROOM_MANAGER_EVENTS = [
  'create',
  'join',
  'ready',
  'start',
  'leave',
  'dissolve',
  'rematch',
  'timeout',
] as const satisfies readonly (keyof RoomManager)[];

/** Events owned by the authoritative match layer (#484), not the room manager. */
const MATCH_LAYER_EVENTS = ['action', 'end'] as const;
const ROOM_MANAGER_EVENT_SET: ReadonlySet<string> = new Set(ROOM_MANAGER_EVENTS);

/**
 * The extended contract adds exactly one command. The `satisfies` clause proves
 * `action` is part of `MatchRoomManager`; the conditional type rejects any
 * additional key beyond the inherited `RoomManager` surface.
 */
const MATCH_MANAGER_EVENTS = ['action'] as const satisfies readonly (keyof MatchRoomManager)[];

type MatchManagerAddedKeys = Exclude<keyof MatchRoomManager, keyof RoomManager>;
type MatchManagerOnlyAddsAction = MatchManagerAddedKeys extends 'action' ? true : false;
const MATCH_MANAGER_ONLY_ADDS_ACTION: MatchManagerOnlyAddsAction = true;

/** Every lifecycle command answers with the same rejection shape. */
function stubManager(): RoomManager {
  const reject = (): RoomCommandResult => ({
    ok: false,
    code: 'room-not-found',
    error: roomErrorMessage('room-not-found'),
  });
  return {
    create: () => reject(),
    join: () => reject(),
    ready: () => reject(),
    start: () => reject(),
    leave: () => reject(),
    rematch: () => reject(),
    dissolve: () => reject(),
    timeout: () => reject(),
  };
}

/** Fake match manager: the lifecycle stub plus the one added command. */
function stubMatchManager(
  action: (connection: RoomConnection, message: ActionMessage) => MatchCommandResult,
): MatchRoomManager {
  return { ...stubManager(), action };
}

describe('online room contracts constants', () => {
  it('pins the join, turn, match and finished-retention timeouts, capacity and default port', () => {
    expect(JOIN_TIMEOUT_MS).toBe(120_000);
    expect(TURN_TIMEOUT_MS).toBe(30_000);
    expect(MATCH_TIMEOUT_MS).toBe(900_000);
    expect(FINISHED_RETENTION_MS).toBe(120_000);
    expect(ROOM_CAPACITY).toBe(2);
    expect(DEFAULT_ROOM_SERVER_PORT).toBe(8787);
  });

  it('matches the capacity and every timer in design:room-lifecycle', () => {
    expect(ROOM_CAPACITY).toBe(LIFECYCLE.capacity);
    expect(JOIN_TIMEOUT_MS).toBe(LIFECYCLE.timers.join.defaultMs);
    expect(TURN_TIMEOUT_MS).toBe(LIFECYCLE.timers.turn.defaultMs);
    expect(MATCH_TIMEOUT_MS).toBe(LIFECYCLE.timers.match.defaultMs);
    expect(FINISHED_RETENTION_MS).toBe(LIFECYCLE.timers.finished.defaultMs);
  });

  it('declares every lifecycle event the room manager owns', () => {
    const events = LIFECYCLE.events.map((event) => event.name);
    for (const event of ROOM_MANAGER_EVENTS) {
      expect(events, `design:room-lifecycle should declare ${event}`).toContain(event);
    }
    const unmanaged = events.filter((event) => !ROOM_MANAGER_EVENT_SET.has(event));
    expect(unmanaged.sort()).toEqual([...MATCH_LAYER_EVENTS]);
  });
});

describe('online room identifiers', () => {
  it('mints unique room ids', () => {
    const ids = Array.from({ length: 500 }, () => createRoomId());
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^room_[0-9a-f-]{36}$/);
    }
  });

  it('mints unique, high-entropy player tokens', () => {
    const tokens = Array.from({ length: 500 }, () => issuePlayerToken());
    expect(new Set(tokens).size).toBe(tokens.length);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    }
  });

  it('does not derive a token from the room state it protects', () => {
    const room = makeRoom();
    const state = publicRoomState(room);
    const publicJson = JSON.stringify(state);
    for (const seat of room.seats) {
      expect(publicJson).not.toContain(seat.playerToken);
      expect(seat.playerToken).not.toContain(room.roomId);
    }
  });
});

/**
 * The `room_state.series` shape, read through the exported wire DTO.
 *
 * `SeriesState` itself is private to the online types module; the room record
 * reuses it through `NonNullable<RoomStateMessage['series']>`, so this alias
 * pins that same contract without adding a test-local DTO.
 */
type SeriesState = NonNullable<RoomStateMessage['series']>;

/**
 * One open best-of-three series: the host already won round 1, so round 2 is
 * in progress and the first mover has alternated to the guest. No seed or mine
 * layout belongs here; only round metadata and the score.
 */
const SERIES_FIXTURE: SeriesState = {
  bestOf: 3,
  winsRequired: 2,
  maxRounds: 3,
  round: 2,
  wins: { player_host: 1, player_guest: 0 },
  firstMoverId: 'player_guest',
  decided: false,
  winnerId: null,
  history: [
    {
      round: 1,
      matchId: 'match_contract_1',
      winnerId: 'player_host',
      loserId: 'player_guest',
      reason: 'mine-hit',
      firstMoverId: 'player_host',
    },
  ],
};

describe('online room public state', () => {
  it('projects the client-safe room shape without a playerToken', () => {
    const room = makeRoom({ state: 'ready', stateReason: 'all-ready' });
    const state = publicRoomState(room);

    expect(state).toEqual({
      type: 'room_state',
      roomId: room.roomId,
      seq: room.seq,
      state: 'ready',
      hostId: room.hostId,
      capacity: ROOM_CAPACITY,
      players: [
        {
          playerId: 'player_host',
          displayName: 'Ada',
          ready: true,
          presence: 'online',
          isHost: true,
        },
        {
          playerId: 'player_guest',
          displayName: 'Grace',
          ready: false,
          presence: 'online',
          isHost: false,
        },
      ],
      config: CONFIG,
      matchId: null,
      turnPlayerId: null,
      joinDeadlineAt: JOINED_AT + JOIN_TIMEOUT_MS,
      deadlineAt: null,
      stateReason: 'all-ready',
    });
    expect(Object.hasOwn(state, 'playerToken')).toBe(false);
    expect(JSON.stringify(state)).not.toContain('playerToken');
  });

  it('cannot grow a playerToken field without a type error', () => {
    const room = makeRoom();
    // @ts-expect-error publicRoomState deliberately has no playerToken field.
    const leaked: PublicRoomState = { ...publicRoomState(room), playerToken: 'leaked' };
    expect(leaked.roomId).toBe(room.roomId);
  });

  it('keeps the finished retention deadline server-internal', () => {
    const room = makeRoom({
      state: 'finished',
      stateReason: 'mine-hit',
      finishedDeadlineAt: JOINED_AT + FINISHED_RETENTION_MS,
    });
    const state = publicRoomState(room);

    expect(Object.hasOwn(state, 'finishedDeadlineAt')).toBe(false);
    expect(JSON.stringify(state)).not.toContain('finishedDeadlineAt');
    expect(validateServerMessage(state).ok).toBe(true);
  });

  it('produces a public state the #482 server validator accepts', () => {
    const state = publicRoomState(makeRoom());
    const validation = validateServerMessage(state);
    expect(validation.ok, JSON.stringify(validation)).toBe(true);
  });

  it('keeps the room id and public player ids from the record', () => {
    const room = makeRoom();
    const state = publicRoomState(room);
    expect(state.roomId).toBe(room.roomId);
    expect(state.players.map((player) => player.playerId)).toEqual(
      room.seats.map((seat) => seat.playerId),
    );
  });

  it('projects the record series unchanged when it is present', () => {
    const room = makeRoom({ state: 'finished', series: SERIES_FIXTURE });
    const state = publicRoomState(room);

    expect(Object.hasOwn(state, 'series')).toBe(true);
    expect(state.series).toBe(room.series);
    expect(state.series).toEqual(SERIES_FIXTURE);

    const roundTripped = JSON.parse(JSON.stringify(state)) as { series?: SeriesState };
    expect(roundTripped.series).toEqual(SERIES_FIXTURE);
  });

  it('leaves the series field absent while the room has none', () => {
    // `waiting` covers create/join, `ready` the readiness phase: neither may
    // grow a series field before the first round starts.
    for (const state of ['waiting', 'ready'] as const) {
      const room = makeRoom({ state, stateReason: state === 'ready' ? 'all-ready' : null });
      const projected = publicRoomState(room);

      expect(Object.hasOwn(projected, 'series'), state).toBe(false);
      expect(JSON.parse(JSON.stringify(projected)), state).not.toHaveProperty('series');
    }
  });

  it('never serializes a seed, mine board or player token with the series', () => {
    const room = makeRoom({ state: 'finished', series: SERIES_FIXTURE });
    const json = JSON.stringify(publicRoomState(room));

    expect(json).not.toMatch(/"(seed|seedHash|board|mineLayout|minePositions)"/);
    expect(json).not.toContain('playerToken');
    for (const seat of room.seats) {
      expect(json).not.toContain(seat.playerToken);
    }
  });
});

describe('online room delivery model', () => {
  it('sends each seat only its own token in a room_state broadcast', () => {
    const room = makeRoom();
    const deliveries = roomStateDeliveries(room);

    expect(deliveries).toHaveLength(room.seats.length);
    expect(deliveries.map((delivery) => delivery.playerToken)).toEqual(
      room.seats.map((seat) => seat.playerToken),
    );

    for (const delivery of deliveries) {
      expect(delivery.message).toMatchObject({
        type: 'room_state',
        playerToken: delivery.playerToken,
      });
      expect(validateServerMessage(delivery.message).ok).toBe(true);

      const json = JSON.stringify(delivery.message);
      for (const seat of room.seats) {
        if (seat.playerToken !== delivery.playerToken) {
          expect(json).not.toContain(seat.playerToken);
        }
      }
    }
  });

  it('binds the calling connection to the token of the seat it just took', () => {
    const room = makeRoom();
    const host = room.seats[0];
    expect(host).toBeDefined();
    if (host === undefined) {
      return;
    }

    const success = seatedCommandSuccess(room, host);
    expect(success.ok).toBe(true);
    expect(success.boundToken).toBe(host.playerToken);
    expect(success.deliveries).toEqual(roomStateDeliveries(room));
  });

  it('broadcasts one seat-independent message to every seat', () => {
    const room = makeRoom();
    expect(validateServerMessage(TIMEOUT_MESSAGE).ok).toBe(true);

    const deliveries = broadcastToSeats(room, TIMEOUT_MESSAGE);
    expect(deliveries.map((delivery) => delivery.playerToken)).toEqual(
      room.seats.map((seat) => seat.playerToken),
    );
    for (const delivery of deliveries) {
      expect(delivery.message).toBe(TIMEOUT_MESSAGE);
    }
  });

  it('delivers nothing to a room without seats', () => {
    const room = makeRoom({ seats: [] });
    expect(roomStateDeliveries(room)).toEqual([]);
    expect(broadcastToSeats(room, TIMEOUT_MESSAGE)).toEqual([]);
  });
});

describe('online room protocol reuse', () => {
  it('accepts every lifecycle message with the #482 client validator', () => {
    for (const message of [
      CREATE_MESSAGE,
      JOIN_MESSAGE,
      RESUME_JOIN_MESSAGE,
      READY_MESSAGE,
      START_MESSAGE,
      LEAVE_MESSAGE,
      REMATCH_MESSAGE,
    ]) {
      const validation = validateClientMessage(message);
      expect(validation.ok, `${message.type}: ${JSON.stringify(validation)}`).toBe(true);
    }
  });

  it('rejects malformed lifecycle messages with the #482 client validator', () => {
    const invalid: readonly unknown[] = [
      { ...CREATE_MESSAGE, displayName: undefined },
      { ...CREATE_MESSAGE, config: { ...CONFIG, mines: undefined } },
      { ...CREATE_MESSAGE, protocolVersion: 999 },
      { ...JOIN_MESSAGE, seat: 'player_guest' },
      { ...JOIN_MESSAGE, playerToken: 42 },
      { ...READY_MESSAGE, roomId: undefined },
      { ...START_MESSAGE, requestId: 7 },
      { ...LEAVE_MESSAGE, roomId: 42 },
      { ...REMATCH_MESSAGE, accept: 'yes' },
    ];
    for (const message of invalid) {
      const validation = validateClientMessage(message);
      expect(validation.ok, JSON.stringify(message)).toBe(false);
    }
  });

  it('rejects a server message sent in the client direction', () => {
    expect(validateClientMessage(TIMEOUT_MESSAGE).ok).toBe(false);
    expect(validateServerMessage(START_MESSAGE).ok).toBe(false);
  });

  it('pins every room failure to its exact wire code and default message', () => {
    for (const { code, wireCode, message } of ROOM_ERROR_WIRE_EXPECTATIONS) {
      expect(ROOM_ERROR_PROTOCOL_CODE[code], code).toBe(wireCode);

      const error = roomErrorMessage(code, {
        requestId: 'req_create',
        roomId: 'room_contract_test',
        currentSeq: 3,
      });

      expect(error.type).toBe('error');
      expect(error.code, code).toBe(wireCode);
      expect(error.message, code).toBe(message);
      expect(error.requestId).toBe('req_create');
      expect(error.roomId).toBe('room_contract_test');
      expect(error.currentSeq).toBe(3);
      expect(validateServerMessage(error).ok, `${code}: ${JSON.stringify(error)}`).toBe(true);
    }
  });

  it('declares exactly one wire expectation for every defined room error code', () => {
    const expectedCodes = ROOM_ERROR_WIRE_EXPECTATIONS.map(({ code }) => code);
    expect(expectedCodes.slice().sort()).toEqual([...ROOM_ERROR_CODES].sort());
    expect(new Set(expectedCodes).size).toBe(expectedCodes.length);
  });

  it('keeps room-not-found and its retry policy stable', () => {
    const error = roomErrorMessage('room-not-found', { roomId: 'room_missing' });
    expect(error.code).toBe('room-not-found');
    expect(error.message).toBe('room not found');
    expect(error.retryable).toBe(false);
    expect(error.currentSeq).toBeNull();
  });

  it('lets a caller override the human-readable room error message', () => {
    const error = roomErrorMessage('room-full', { message: 'both seats are taken' });
    expect(error.code).toBe('bad-request');
    expect(error.message).toBe('both seats are taken');
  });
});

describe('online room manager contract', () => {
  it('returns one unified error result for every lifecycle command', () => {
    const manager = stubManager();
    const results = [
      manager.create(CONNECTION, CREATE_MESSAGE),
      manager.join(CONNECTION, JOIN_MESSAGE),
      manager.ready(CONNECTION, READY_MESSAGE),
      manager.start(CONNECTION, START_MESSAGE),
      manager.leave(CONNECTION, LEAVE_MESSAGE),
      manager.rematch(CONNECTION, REMATCH_MESSAGE),
      manager.dissolve('room_contract_test', 'host-closed'),
      manager.timeout('room_contract_test', 'join'),
    ];

    expect(results).toHaveLength(8);
    for (const result of results) {
      expect(result.ok).toBe(false);
      if (result.ok) {
        continue;
      }
      expect(result.code).toBe('room-not-found');
      expect(result.error).toMatchObject({
        type: 'error',
        code: 'room-not-found',
        retryable: false,
      });
    }
  });
});

describe('online match manager contract', () => {
  it('extends the room manager with exactly the action command', () => {
    const manager = stubMatchManager(() => ({ ok: true, deliveries: [] }));
    const roomManager: RoomManager = manager;

    expect(roomManager).toBe(manager);
    expect(MATCH_MANAGER_EVENTS).toEqual(['action']);
    expect(MATCH_MANAGER_ONLY_ADDS_ACTION).toBe(true);
    expect(Object.keys(manager).sort()).toEqual(
      [...ROOM_MANAGER_EVENTS, ...MATCH_MANAGER_EVENTS].sort(),
    );
  });

  it('accepts the action message with the #482 client validator', () => {
    const validation = validateClientMessage(ACTION_MESSAGE);
    expect(validation.ok, JSON.stringify(validation)).toBe(true);
  });

  it('passes the connection and action through and returns a deliverable success', () => {
    const calls: unknown[] = [];
    const manager = stubMatchManager((connection, message) => {
      calls.push(connection, message);
      return { ok: true, deliveries: [] };
    });

    const result = manager.action(CONNECTION, ACTION_MESSAGE);

    expect(calls).toEqual([CONNECTION, ACTION_MESSAGE]);
    expect(result.ok).toBe(true);
    expect(result).toEqual({ ok: true, deliveries: [] });
    expect(Object.keys(result).sort()).toEqual(['deliveries', 'ok']);
  });

  it('returns a protocol-coded failure the #482 server validator accepts', () => {
    const manager = stubMatchManager(() => ({
      ok: false,
      code: 'not-your-turn',
      error: createProtocolError('not-your-turn', {
        roomId: ACTION_MESSAGE.roomId,
        currentSeq: ACTION_MESSAGE.seq,
      }),
    }));

    const result = manager.action(CONNECTION, ACTION_MESSAGE);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(Object.keys(result).sort()).toEqual(['code', 'error', 'ok']);
    expect(result.code).toBe('not-your-turn');
    expect(result.error).toMatchObject({
      type: 'error',
      code: 'not-your-turn',
      roomId: ACTION_MESSAGE.roomId,
      currentSeq: ACTION_MESSAGE.seq,
    });
    expect(result.error.code).toBe(result.code);
    expect(validateServerMessage(result.error).ok).toBe(true);
  });

  it('codes action failures with shared protocol codes, not internal room codes', () => {
    type MatchFailureCode = Extract<MatchCommandResult, { ok: false }>['code'];
    const protocolCode: MatchFailureCode = 'invalid-action';
    // @ts-expect-error `room-full` is an internal RoomErrorCode, not a wire protocol code.
    const roomCode: MatchFailureCode = 'room-full';

    expect(protocolCode).toBe('invalid-action');
    expect(roomCode).toBe('room-full');
  });
});

/** Connection for a manager-level test command; `playerToken` proves a seat. */
function managerConnection(connectionId: string, playerToken: string | null): RoomConnection {
  return { connectionId, playerToken };
}

interface CreatedRoom {
  readonly roomId: string;
  readonly hostToken: string;
}

/** `create` a room through the real manager and return its id and host seat. */
function createHostRoom(manager: InMemoryRoomManager): CreatedRoom {
  const created = manager.create(
    managerConnection('connection_manager_host', null),
    CREATE_MESSAGE,
  );
  if (!created.ok || created.boundToken === undefined) {
    throw new Error('create did not seat the host');
  }
  const roomState = created.deliveries[0]?.message;
  if (roomState?.type !== 'room_state') {
    throw new Error('create did not deliver a room_state');
  }
  return { roomId: roomState.roomId, hostToken: created.boundToken };
}

interface SeatedMatch extends CreatedRoom {
  readonly guestToken: string;
  readonly matchId: string;
}

/** join → both ready → start, so the real manager holds a playing match. */
function joinAndStartMatch(manager: InMemoryRoomManager, room: CreatedRoom): SeatedMatch {
  const joined = manager.join(managerConnection('connection_manager_guest', null), {
    ...JOIN_MESSAGE,
    roomId: room.roomId,
  });
  if (!joined.ok || joined.boundToken === undefined) {
    throw new Error('join did not seat the guest');
  }
  const guestToken = joined.boundToken;
  const host = managerConnection('connection_manager_host', room.hostToken);
  const guest = managerConnection('connection_manager_guest', guestToken);
  for (const connection of [host, guest]) {
    if (!manager.ready(connection, { ...READY_MESSAGE, roomId: room.roomId }).ok) {
      throw new Error('ready was rejected');
    }
  }
  if (!manager.start(host, { ...START_MESSAGE, roomId: room.roomId }).ok) {
    throw new Error('start was rejected');
  }
  const match = manager.getMatch(room.roomId);
  if (match === null) {
    throw new Error('start did not create a match');
  }
  return { ...room, guestToken, matchId: match.matchId };
}

describe('online room finished retention window', () => {
  it('records create, finish and rematch deadlines from the retention window', () => {
    let now = JOINED_AT;
    const manager = createRoomManager({ now: () => now, createSeed: () => 7 });
    const created = createHostRoom(manager);

    expect(manager.getRoom(created.roomId)?.finishedDeadlineAt).toBeNull();

    const room = joinAndStartMatch(manager, created);
    now = JOINED_AT + 500_000;
    const finished = manager.finishMatch(room.roomId, room.matchId, 'forfeit');
    expect(finished.ok).toBe(true);
    const finishedRoom = manager.getRoom(room.roomId);
    expect(finishedRoom?.state).toBe('finished');
    expect(finishedRoom?.finishedDeadlineAt).toBe(now + FINISHED_RETENTION_MS);

    const host = managerConnection('connection_manager_host', room.hostToken);
    const guest = managerConnection('connection_manager_guest', room.guestToken);
    expect(manager.rematch(host, { ...REMATCH_MESSAGE, roomId: room.roomId }).ok).toBe(true);
    expect(manager.rematch(guest, { ...REMATCH_MESSAGE, roomId: room.roomId }).ok).toBe(true);
    const rematched = manager.getRoom(room.roomId);
    expect(rematched?.state).toBe('ready');
    expect(rematched?.finishedDeadlineAt).toBeNull();
  });

  it('honours RoomManagerOptions.finishedRetentionMs', () => {
    let now = JOINED_AT;
    const manager = createRoomManager({
      now: () => now,
      createSeed: () => 7,
      finishedRetentionMs: 5_000,
    });
    const room = joinAndStartMatch(manager, createHostRoom(manager));

    now += 1_000;
    expect(manager.finishMatch(room.roomId, room.matchId, 'mine-hit').ok).toBe(true);
    expect(manager.getRoom(room.roomId)?.finishedDeadlineAt).toBe(now + 5_000);
  });

  it('keeps the retention seam on the manager the deadline scheduler drives', () => {
    const manager = createRoomManager();
    const seam: DeadlineRoomManager = manager;
    expect(typeof seam.expireFinishedRetention).toBe('function');

    const missing = seam.expireFinishedRetention('room_missing');
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.code).toBe('room-not-found');
    }
  });

  it('rejects a retention expiry for a room that is not finished', () => {
    const manager = createRoomManager({ createSeed: () => 7 });
    const created = createHostRoom(manager);
    const before = manager.getRoom(created.roomId);

    const result = manager.expireFinishedRetention(created.roomId);
    expect(result.ok).toBe(false);
    expect(manager.getRoom(created.roomId)).toBe(before);
  });
});
