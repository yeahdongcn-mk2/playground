import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import {
  FINISHED_RETENTION_MS,
  JOIN_TIMEOUT_MS,
  MATCH_TIMEOUT_MS,
  TURN_TIMEOUT_MS,
  type MatchCommandResult,
  type RoomCommandResult,
  type RoomCommandSuccess,
  type RoomConnection,
  type RoomDelivery,
} from '../../server/room/contracts';
import {
  createDeadlineScheduler,
  type DeadlineClock,
  type DeadlineScheduler,
  type DeadlineTimer,
} from '../../server/room/deadline-scheduler';
import {
  createRoomManager,
  type InMemoryRoomManager,
  type RoomManagerOptions,
} from '../../server/room/room-manager';
import { ROOM_WS_PATH, startRoomServer, type RoomServer } from '../../server/room/ws-server';
import {
  PROTOCOL_VERSION,
  type ActionMessage,
  type ClientToServerMessage,
  type CreateMessage,
  type JoinMessage,
  type ReadyMessage,
  type RematchMessage,
  type RoomStateMessage,
  type ServerToClientMessage,
  type StartMessage,
} from '../../src/games/minesweeper/online/index';
import type { MinesweeperConfig } from '../../src/games/minesweeper/engine';

const NOW = 1_700_000_000_000;
const SEED = 7;

const CONFIG: MinesweeperConfig = {
  rows: 9,
  cols: 9,
  mines: 10,
  firstClickSafe: true,
};

let connectionSequence = 0;

function connection(playerToken: string | null = null): RoomConnection {
  connectionSequence += 1;
  return { connectionId: `connection_${connectionSequence}`, playerToken };
}

function createMessage(config: MinesweeperConfig = CONFIG): CreateMessage {
  return {
    type: 'create',
    requestId: 'req_create',
    protocolVersion: PROTOCOL_VERSION,
    config,
    displayName: 'Ada',
  };
}

function joinMessage(roomId: string, playerToken?: string): JoinMessage {
  return {
    type: 'join',
    requestId: 'req_join',
    protocolVersion: PROTOCOL_VERSION,
    roomId,
    displayName: 'Grace',
    ...(playerToken === undefined ? {} : { playerToken }),
  };
}

function readyMessage(roomId: string, ready: boolean): ReadyMessage {
  return { type: 'ready', roomId, requestId: 'req_ready', ready };
}

function rematchMessage(roomId: string): RematchMessage {
  return { type: 'rematch', roomId, requestId: 'req_rematch', accept: true };
}

function startMessage(roomId: string): StartMessage {
  return { type: 'start', roomId, requestId: 'req_start' };
}

function expectOk(result: RoomCommandResult | MatchCommandResult): RoomCommandSuccess {
  if (!result.ok) {
    throw new Error(`expected success, got ${result.code}: ${result.error.message}`);
  }
  return result;
}

/** Every message handed to a sink or delivery batch, in order. */
function allMessages(
  batches: readonly (readonly RoomDelivery[])[],
): ServerToClientMessage[] {
  return batches.flatMap((batch) => batch.map((delivery) => delivery.message));
}

/** Every delivered message of one type, in delivery order. */
function messagesOfType<T extends ServerToClientMessage['type']>(
  batches: readonly (readonly RoomDelivery[])[],
  type: T,
): Extract<ServerToClientMessage, { readonly type: T }>[] {
  return allMessages(batches).flatMap((message) =>
    message.type === type
      ? [message as Extract<ServerToClientMessage, { readonly type: T }>]
      : [],
  );
}

interface FakeTimer {
  readonly dueAt: number;
  readonly callback: () => void;
}

/**
 * Deterministic clock and one-shot timer double shared by the real manager,
 * the real scheduler and the real WebSocket transport. Nothing sleeps and no
 * test event loop timing is involved: `advance` moves virtual time and runs
 * every due callback in due/creation order.
 */
class FakeClock implements DeadlineClock {
  private current: number;
  private nextHandle = 0;
  private readonly timers = new Map<number, FakeTimer>();
  private readonly fired: (() => void)[] = [];

  constructor(start: number) {
    this.current = start;
  }

  now(): number {
    return this.current;
  }

  setTimeout(callback: () => void, delayMs: number): DeadlineTimer {
    const handle = (this.nextHandle += 1);
    this.timers.set(handle, { dueAt: this.current + Math.max(0, delayMs), callback });
    return handle as unknown as DeadlineTimer;
  }

  clearTimeout(handle: DeadlineTimer): void {
    this.timers.delete(handle as unknown as number);
  }

  get timerCount(): number {
    return this.timers.size;
  }

  /** Earliest pending due time, or null when nothing is armed. */
  nextDueAt(): number | null {
    let earliest: number | null = null;
    for (const timer of this.timers.values()) {
      if (earliest === null || timer.dueAt < earliest) {
        earliest = timer.dueAt;
      }
    }
    return earliest;
  }

  advance(ms: number): void {
    const target = this.current + Math.max(0, ms);
    for (let guard = 0; guard < 10_000; guard += 1) {
      let nextHandle: number | null = null;
      let nextTimer: FakeTimer | null = null;
      for (const [handle, timer] of this.timers) {
        if (timer.dueAt > target) {
          continue;
        }
        const earlier =
          nextTimer === null ||
          timer.dueAt < nextTimer.dueAt ||
          (timer.dueAt === nextTimer.dueAt && handle < (nextHandle ?? 0));
        if (earlier) {
          nextHandle = handle;
          nextTimer = timer;
        }
      }
      if (nextHandle === null || nextTimer === null) {
        this.current = target;
        return;
      }
      this.timers.delete(nextHandle);
      this.current = Math.max(this.current, nextTimer.dueAt);
      this.fired.push(nextTimer.callback);
      nextTimer.callback();
    }
    throw new Error('test clock fired too many timers');
  }

  /** Re-run callbacks that already fired, to model a duplicate wakeup. */
  replayFired(): void {
    for (const callback of this.fired) {
      callback();
    }
  }
}

interface ScheduledHarness {
  readonly clock: FakeClock;
  readonly manager: InMemoryRoomManager;
  readonly scheduler: DeadlineScheduler;
  readonly delivered: (readonly RoomDelivery[])[];
}

/** Real manager + real scheduler sharing one deterministic clock. */
function createScheduledHarness(options: RoomManagerOptions = {}): ScheduledHarness {
  const clock = new FakeClock(NOW);
  const manager = createRoomManager({
    now: () => clock.now(),
    createSeed: () => SEED,
    ...options,
  });
  const delivered: (readonly RoomDelivery[])[] = [];
  const scheduler = createDeadlineScheduler({
    manager,
    clock,
    deliver: (deliveries) => delivered.push(deliveries),
  });
  return { clock, manager, scheduler, delivered };
}

interface StartedRoom {
  readonly roomId: string;
  readonly hostToken: string;
  readonly guestToken: string;
  readonly matchId: string;
}

/** create → join → both ready → start; the room is playing. */
function startRoom(manager: InMemoryRoomManager): StartedRoom {
  const created = expectOk(manager.create(connection(), createMessage()));
  const hostToken = created.boundToken;
  if (hostToken === undefined) {
    throw new Error('create must bind the host token');
  }
  const createdState = created.deliveries[0]?.message;
  if (createdState?.type !== 'room_state') {
    throw new Error('create must deliver the room state');
  }

  const joined = expectOk(manager.join(connection(), joinMessage(createdState.roomId)));
  const guestToken = joined.boundToken;
  if (guestToken === undefined) {
    throw new Error('join must bind the guest token');
  }

  expectOk(manager.ready(connection(hostToken), readyMessage(createdState.roomId, true)));
  expectOk(manager.ready(connection(guestToken), readyMessage(createdState.roomId, true)));
  expectOk(manager.start(connection(hostToken), startMessage(createdState.roomId)));
  const match = manager.getMatch(createdState.roomId);
  if (match === null) {
    throw new Error('start must create a match');
  }
  return {
    roomId: createdState.roomId,
    hostToken,
    guestToken,
    matchId: match.matchId,
  };
}

/** First hidden mine on the authoritative server-only board. */
function hiddenMine(manager: InMemoryRoomManager, roomId: string): { row: number; col: number } {
  const match = manager.getMatch(roomId);
  if (match === null) {
    throw new Error(`room ${roomId} has no match`);
  }
  const board = match.state.engine.state.board;
  for (let row = 0; row < board.length; row += 1) {
    const cells = board[row];
    if (cells === undefined) {
      continue;
    }
    for (let col = 0; col < cells.length; col += 1) {
      const cell = cells[col];
      if (cell !== undefined && cell.mine && !cell.revealed) {
        return { row, col };
      }
    }
  }
  throw new Error('the authoritative board has no hidden mine');
}

describe('finished retention window with the real manager and scheduler', () => {
  it('dissolves once when the window fires and publishes one room_closed per seat', () => {
    const harness = createScheduledHarness();
    const room = startRoom(harness.manager);
    expectOk(harness.manager.finishMatch(room.roomId, room.matchId, 'mine-hit'));

    const finished = harness.manager.getRoom(room.roomId);
    if (finished === undefined || finished.finishedDeadlineAt === null) {
      throw new Error('a finished room must record its retention deadline');
    }
    expect(finished.finishedDeadlineAt).toBe(NOW + FINISHED_RETENTION_MS);

    harness.scheduler.refresh(room.roomId);
    expect(harness.scheduler.scheduledRoomCount).toBe(1);
    expect(harness.clock.nextDueAt()).toBe(finished.finishedDeadlineAt);

    harness.clock.advance(FINISHED_RETENTION_MS - 1);
    expect(harness.delivered).toHaveLength(0);
    harness.clock.advance(1);

    const closed = messagesOfType(harness.delivered, 'room_closed');
    expect(closed).toHaveLength(2);
    expect(new Set(closed.map((message) => message.reason))).toEqual(
      new Set(['retention-expired']),
    );
    expect(closed.every((message) => message.finalState === 'dissolved')).toBe(true);
    expect(messagesOfType(harness.delivered, 'timeout')).toHaveLength(0);
    expect(messagesOfType(harness.delivered, 'end')).toHaveLength(0);
    expect(harness.manager.getRoom(room.roomId)).toBeUndefined();
    expect(harness.scheduler.scheduledRoomCount).toBe(0);

    // Duplicate wakeups and a manual repeated expiry add nothing.
    harness.clock.replayFired();
    const repeated = harness.manager.expireFinishedRetention(room.roomId);
    expect(repeated.ok).toBe(false);
    if (!repeated.ok) {
      expect(repeated.code).toBe('room-not-found');
    }
    expect(messagesOfType(harness.delivered, 'room_closed')).toHaveLength(2);
  });

  it('cancels the old window when a rematch succeeds inside it', () => {
    const harness = createScheduledHarness();
    const room = startRoom(harness.manager);
    expectOk(harness.manager.finishMatch(room.roomId, room.matchId, 'mine-hit'));
    const finished = harness.manager.getRoom(room.roomId);
    if (finished === undefined || finished.finishedDeadlineAt === null) {
      throw new Error('a finished room must record its retention deadline');
    }
    harness.scheduler.refresh(room.roomId);

    harness.clock.advance(10_000);
    expectOk(
      harness.manager.rematch(connection(room.hostToken), rematchMessage(room.roomId)),
    );
    harness.scheduler.refresh(room.roomId);
    expectOk(
      harness.manager.rematch(connection(room.guestToken), rematchMessage(room.roomId)),
    );
    harness.scheduler.refresh(room.roomId);

    const ready = harness.manager.getRoom(room.roomId);
    if (ready === undefined) {
      throw new Error('the rematch must keep the room');
    }
    expect(ready.state).toBe('ready');
    expect(ready.finishedDeadlineAt).toBeNull();
    expect(harness.clock.nextDueAt()).toBe(ready.joinDeadlineAt);
    expect(harness.clock.nextDueAt()).toBe(NOW + 10_000 + JOIN_TIMEOUT_MS);

    // The retired retention deadline passes without an extra terminal state.
    harness.clock.advance(finished.finishedDeadlineAt - harness.clock.now());
    expect(harness.manager.getRoom(room.roomId)?.state).toBe('ready');
    expect(messagesOfType(harness.delivered, 'room_closed')).toHaveLength(0);

    harness.clock.advance(JOIN_TIMEOUT_MS);
    expect(harness.manager.getRoom(room.roomId)).toBeUndefined();
    expect(messagesOfType(harness.delivered, 'room_closed')).toHaveLength(2);
    expect(messagesOfType(harness.delivered, 'timeout')[0]?.timer).toBe('join');
  });

  it.each([
    {
      label: 'turn',
      advanceMs: TURN_TIMEOUT_MS,
      options: {} as RoomManagerOptions,
    },
    {
      label: 'match',
      advanceMs: MATCH_TIMEOUT_MS,
      options: { turnTimeoutMs: MATCH_TIMEOUT_MS * 2 } as RoomManagerOptions,
    },
  ])(
    'arms the retention window when a $label timeout finishes the room',
    ({ advanceMs, options }) => {
      const harness = createScheduledHarness(options);
      const room = startRoom(harness.manager);
      harness.scheduler.refresh(room.roomId);

      harness.clock.advance(advanceMs);
      expect(harness.manager.getRoom(room.roomId)?.state).toBe('finished');
      const finished = harness.manager.getRoom(room.roomId);
      if (finished === undefined || finished.finishedDeadlineAt === null) {
        throw new Error('a timeout-finished room must record its retention deadline');
      }
      expect(finished.finishedDeadlineAt).toBe(NOW + advanceMs + FINISHED_RETENTION_MS);
      const timeoutsBefore = messagesOfType(harness.delivered, 'timeout').length;
      expect(timeoutsBefore).toBe(2);

      // The transport refreshes after the timeout batch; without it the direct
      // scheduler leaves the finished room unarmed because its sink is not the
      // real delivery path.
      harness.scheduler.refresh(room.roomId);
      expect(harness.scheduler.scheduledRoomCount).toBe(1);
      expect(harness.clock.nextDueAt()).toBe(finished.finishedDeadlineAt);

      harness.clock.advance(FINISHED_RETENTION_MS);
      expect(messagesOfType(harness.delivered, 'room_closed')).toHaveLength(2);
      expect(messagesOfType(harness.delivered, 'timeout')).toHaveLength(timeoutsBefore);
      expect(harness.manager.getRoom(room.roomId)).toBeUndefined();
    },
  );
});

/** Real WebSocket client that queues server frames for ordered assertions. */
class TestClient {
  private readonly socket: WebSocket;
  private readonly waiting: ((message: ServerToClientMessage) => void)[] = [];
  /** Every frame received, kept for "exactly once" assertions. */
  readonly received: ServerToClientMessage[] = [];

  private constructor(socket: WebSocket) {
    this.socket = socket;
    socket.on('message', (data) => {
      const message = JSON.parse(data.toString()) as ServerToClientMessage;
      this.received.push(message);
      const waiter = this.waiting.shift();
      if (waiter !== undefined) {
        waiter(message);
      }
    });
    socket.on('error', () => undefined);
  }

  static async connect(port: number): Promise<TestClient> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${ROOM_WS_PATH}`);
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', (error) => reject(error));
    });
    return new TestClient(socket);
  }

  send(message: ClientToServerMessage): void {
    this.socket.send(JSON.stringify(message));
  }

  terminate(): void {
    this.socket.terminate();
  }
}

const servers: RoomServer[] = [];
const clients: TestClient[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) {
    client.terminate();
  }
  await Promise.all(servers.splice(0).map((server) => server.close()));
  vi.restoreAllMocks();
});

async function waitForMessage(
  client: TestClient,
  type: ServerToClientMessage['type'],
  predicate: (message: ServerToClientMessage) => boolean = () => true,
  description: string = type,
  fromIndex: number = 0,
): Promise<ServerToClientMessage> {
  await vi.waitFor(
    () => {
      if (
        !client.received
          .slice(fromIndex)
          .some((message) => message.type === type && predicate(message))
      ) {
        throw new Error(`timed out waiting for ${description}`);
      }
    },
    { interval: 5, timeout: 2_000 },
  );
  const found = client.received
    .slice(fromIndex)
    .find((message) => message.type === type && predicate(message));
  if (found === undefined) {
    throw new Error(`missing ${description} after wait`);
  }
  return found;
}

async function waitForRoomState(
  client: TestClient,
  predicate: (message: RoomStateMessage) => boolean,
  description: string,
  fromIndex: number,
): Promise<RoomStateMessage> {
  const message = await waitForMessage(
    client,
    'room_state',
    (candidate) => candidate.type === 'room_state' && predicate(candidate),
    description,
    fromIndex,
  );
  if (message.type !== 'room_state') {
    throw new Error(`expected room_state, received ${message.type}`);
  }
  return message;
}

interface WiredRoom {
  readonly clock: FakeClock;
  readonly manager: InMemoryRoomManager;
  readonly scheduler: DeadlineScheduler;
  readonly server: RoomServer;
  readonly host: TestClient;
  readonly guest: TestClient;
  readonly roomId: string;
  readonly hostToken: string;
  readonly guestToken: string;
  readonly matchId: string;
}

/** Drive the real transport through create → join → ready → start. */
async function openWiredRoom(config: MinesweeperConfig = CONFIG): Promise<WiredRoom> {
  const clock = new FakeClock(NOW);
  const manager = createRoomManager({
    now: () => clock.now(),
    createSeed: () => SEED,
  });
  let server: RoomServer | null = null;
  const scheduler = createDeadlineScheduler({
    manager,
    clock,
    deliver: (deliveries) => server?.deliver(deliveries),
  });
  server = await startRoomServer({
    manager,
    deadlines: scheduler,
    host: '127.0.0.1',
    port: 0,
  });
  servers.push(server);

  const host = await TestClient.connect(server.port);
  clients.push(host);
  const guest = await TestClient.connect(server.port);
  clients.push(guest);

  host.send(createMessage(config));
  const created = await waitForRoomState(
    host,
    (message) => message.players.length === 1,
    'created room_state',
    0,
  );
  if (created.playerToken === undefined) {
    throw new Error('create must bind the host token');
  }

  const beforeJoin = host.received.length;
  guest.send(joinMessage(created.roomId));
  const joined = await waitForRoomState(
    guest,
    (message) => message.players.length === 2,
    'joined room_state',
    0,
  );
  if (joined.playerToken === undefined) {
    throw new Error('join must bind the guest token');
  }
  await waitForRoomState(
    host,
    (message) => message.players.length === 2,
    'host guest room_state',
    beforeJoin,
  );

  const hostReadyFrom = host.received.length;
  host.send(readyMessage(created.roomId, true));
  await waitForRoomState(
    host,
    (message) => message.players.some((player) => player.ready),
    'host-ready room_state',
    hostReadyFrom,
  );
  const guestReadyFrom = guest.received.length;
  guest.send(readyMessage(created.roomId, true));
  await waitForRoomState(
    guest,
    (message) => message.players.every((player) => player.ready),
    'all-ready guest room_state',
    guestReadyFrom,
  );
  await waitForRoomState(
    host,
    (message) => message.players.every((player) => player.ready),
    'all-ready host room_state',
    hostReadyFrom,
  );

  const beforeStart = host.received.length;
  host.send(startMessage(created.roomId));
  const playing = await waitForRoomState(
    host,
    (message) => message.state === 'playing',
    'playing room_state',
    beforeStart,
  );
  if (playing.matchId === null) {
    throw new Error('start must publish the match id');
  }
  return {
    clock,
    manager,
    scheduler,
    server,
    host,
    guest,
    roomId: created.roomId,
    hostToken: created.playerToken,
    guestToken: joined.playerToken,
    matchId: playing.matchId,
  };
}

/** Send one real action and wait for its accepted `action_result`. */
async function sendReveal(
  room: WiredRoom,
  actor: TestClient,
  actionId: string,
  row: number,
  col: number,
): Promise<boolean> {
  const record = room.manager.getRoom(room.roomId);
  const match = room.manager.getMatch(room.roomId);
  if (record === undefined || match === null) {
    throw new Error('the wired room must be playing');
  }
  const fromIndex = actor.received.length;
  const action: ActionMessage = {
    type: 'action',
    roomId: room.roomId,
    matchId: room.matchId,
    actionId,
    seq: record.seq,
    turnId: match.state.turnId,
    kind: 'reveal',
    row,
    col,
    clientTimeMs: room.clock.now(),
  };
  actor.send(action);
  await waitForMessage(
    actor,
    'action_result',
    (message) => message.type === 'action_result' && message.accepted,
    `accepted ${actionId}`,
    fromIndex,
  );
  return actor.received
    .slice(fromIndex)
    .some((message) => message.type === 'end');
}

/**
 * End the wired room through real accepted actions.
 *
 * Mines are planted lazily on the first reveal, so the first safe click opens
 * the board and a second reveal on a now-known hidden mine ends the match.
 */
async function finishByMineHit(room: WiredRoom): Promise<void> {
  const record = room.manager.getRoom(room.roomId);
  if (record === undefined) {
    throw new Error('the wired room must be playing');
  }
  const opener =
    record.turnPlayerId === record.hostId ? room.host : room.guest;
  const opened = await sendReveal(room, opener, 'action-open', 0, 0);
  if (opened) {
    return;
  }

  const afterOpen = room.manager.getRoom(room.roomId);
  if (afterOpen === undefined) {
    throw new Error('the first reveal must not dissolve the room');
  }
  const mine = hiddenMine(room.manager, room.roomId);
  const closer =
    afterOpen.turnPlayerId === afterOpen.hostId ? room.host : room.guest;
  const ended = await sendReveal(room, closer, 'action-mine-hit', mine.row, mine.col);
  expect(ended).toBe(true);
  expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');
}

describe('finished retention window over the real WebSocket transport', () => {
  it('broadcasts exactly one room_closed per client when the window expires', async () => {
    const room = await openWiredRoom();
    await finishByMineHit(room);
    const finished = room.manager.getRoom(room.roomId);
    if (finished === undefined || finished.finishedDeadlineAt === null) {
      throw new Error('the action-ended room must record its retention deadline');
    }
    expect(finished.state).toBe('finished');
    expect(finished.finishedDeadlineAt).toBe(NOW + FINISHED_RETENTION_MS);
    // Ending the match was a delivered batch, so the transport already armed
    // exactly one retention timer for the finished room.
    expect(room.scheduler.scheduledRoomCount).toBe(1);
    expect(room.clock.nextDueAt()).toBe(finished.finishedDeadlineAt);

    const hostClosedFrom = room.host.received.length;
    const guestClosedFrom = room.guest.received.length;
    room.clock.advance(FINISHED_RETENTION_MS - 1);
    expect(room.manager.getRoom(room.roomId)?.state).toBe('finished');

    room.clock.advance(1);
    await waitForMessage(
      room.host,
      'room_closed',
      (message) => message.type === 'room_closed',
      'host retention room_closed',
      hostClosedFrom,
    );
    await waitForMessage(
      room.guest,
      'room_closed',
      (message) => message.type === 'room_closed',
      'guest retention room_closed',
      guestClosedFrom,
    );

    const closed = (message: ServerToClientMessage): boolean =>
      message.type === 'room_closed';
    expect(room.host.received.filter(closed)).toHaveLength(1);
    expect(room.guest.received.filter(closed)).toHaveLength(1);
    for (const client of [room.host, room.guest]) {
      const messages = client.received.filter(closed);
      expect(messages[0]).toMatchObject({
        type: 'room_closed',
        roomId: room.roomId,
        reason: 'retention-expired',
        finalState: 'dissolved',
      });
      expect(client.received.filter((message) => message.type === 'timeout')).toHaveLength(0);
    }
    expect(room.manager.getRoom(room.roomId)).toBeUndefined();
    expect(room.scheduler.scheduledRoomCount).toBe(0);
    expect(room.clock.nextDueAt()).toBeNull();

    room.clock.replayFired();
    expect(room.host.received.filter(closed)).toHaveLength(1);
    expect(room.guest.received.filter(closed)).toHaveLength(1);

    // The dissolved room cannot be resumed with an old seat token: the late
    // join gets the terminal `room-not-found` error instead of `end`.
    const late = await TestClient.connect(room.server.port);
    clients.push(late);
    late.send(joinMessage(room.roomId, room.hostToken));
    const lateError = await waitForMessage(
      late,
      'error',
      (message) => message.type === 'error' && message.code === 'room-not-found',
      'late join room-not-found',
    );
    expect(lateError).toMatchObject({ type: 'error', code: 'room-not-found' });
  });

  it('keeps the room alive after a window rematch and lets the join timer close it later', async () => {
    const room = await openWiredRoom();
    await finishByMineHit(room);
    const finished = room.manager.getRoom(room.roomId);
    if (finished === undefined || finished.finishedDeadlineAt === null) {
      throw new Error('the action-ended room must record its retention deadline');
    }

    // Spend part of the window, then complete the rematch over the wire.
    room.clock.advance(10_000);
    room.host.send(rematchMessage(room.roomId));
    const guestReadyFrom = room.guest.received.length;
    room.guest.send(rematchMessage(room.roomId));
    const ready = await waitForRoomState(
      room.guest,
      (message) => message.state === 'ready' && message.stateReason === 'rematch',
      'rematch ready room_state',
      guestReadyFrom,
    );
    expect(ready.roomId).toBe(room.roomId);
    const record = room.manager.getRoom(room.roomId);
    if (record === undefined) {
      throw new Error('the rematch must keep the room');
    }
    expect(record.finishedDeadlineAt).toBeNull();
    expect(record.joinDeadlineAt).toBe(NOW + 10_000 + JOIN_TIMEOUT_MS);
    expect(room.scheduler.scheduledRoomCount).toBe(1);
    expect(room.clock.nextDueAt()).toBe(record.joinDeadlineAt);

    // The retired retention deadline passes without closing the room.
    const closedFrom = room.host.received.length;
    room.clock.advance(finished.finishedDeadlineAt - room.clock.now());
    expect(room.manager.getRoom(room.roomId)?.state).toBe('ready');
    expect(
      room.host.received.slice(closedFrom).filter((message) => message.type === 'room_closed'),
    ).toHaveLength(0);

    // The restarted join window remains authoritative.
    room.clock.advance(JOIN_TIMEOUT_MS);
    await waitForMessage(
      room.host,
      'timeout',
      (message) => message.type === 'timeout' && message.timer === 'join',
      'join timeout after rematch',
      closedFrom,
    );
    expect(room.manager.getRoom(room.roomId)).toBeUndefined();
    expect(room.scheduler.scheduledRoomCount).toBe(0);
  });
});
