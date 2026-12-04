/**
 * Evidence-only harness for the online Minesweeper series score block (#579 t1).
 *
 * The real `#/online/minesweeper` route is still on the open entry PR (#607),
 * not on main, so the built site cannot reach the room view yet. This page is
 * not part of the product build: it renders the real application shell (`App`)
 * and mounts the production composition root (`mountOnlineRoom`) in the same
 * `.view.view--game` wrapper the entry route uses. Only the WebSocket is faked
 * through the documented `OnlineRoomEnvironment.socketFactory` seam, so every
 * pixel after the handshake comes from the production room view, CSS and board
 * renderer.
 *
 * Besides the faked WebSocket, the frozen wall clock is another input this
 * page deliberately fixes: `Date.now` is pinned before any deadline is
 * computed, so the playing HUD always reads 0:30 / 10:00 and the committed
 * captures do not depend on when they run. The override is global because the
 * Before tree's `src/` has no clock-injection seam; the same file is copied
 * into it.
 *
 * The same file is copied into the Before worktree (base main), so Before and
 * After load an identical page and only the product code differs.
 */
import '/src/styles/app.css';
import { App } from '/src/app/app';
import { mountOnlineRoom } from '/src/games/minesweeper/online/client/online-room';
import { onlineSeatStorageKey } from '/src/games/minesweeper/online/client/online-room';
import type { RoomTransportSocket } from '/src/games/minesweeper/online/client/transport';
import type {
  EndMessage,
  PlayerView,
  RedactedBoard,
  RoomStateMessage,
  SnapshotMessage,
} from '/src/games/minesweeper/online/types';

const ROOM_ID = 'series-evidence-room';
const HOST_ID = 'player_host';
const GUEST_ID = 'player_guest';
const CONFIG = { rows: 9, cols: 9, mines: 10, firstClickSafe: true } as const;
/**
 * Frozen page clock. Both the fixture deadlines below and the production room
 * view's countdown refresh read `Date.now`, so pinning it globally makes the
 * playing HUD read exactly 0:30 / 10:00 regardless of the capture wall clock.
 */
const FROZEN_NOW = 1_700_000_000_000;
Date.now = () => FROZEN_NOW;
const NOW = FROZEN_NOW;

type ScenarioId =
  | 'playing-1-0'
  | 'playing-1-1'
  | 'finished-2-1'
  | 'finished-1-0';

interface Scenario {
  readonly id: ScenarioId;
  readonly finished: boolean;
  readonly pending: boolean;
  readonly matchId: string;
  readonly series: NonNullable<RoomStateMessage['series']>;
  readonly end: EndMessage;
}

function hostPlayer(): PlayerView {
  return {
    playerId: HOST_ID,
    displayName: 'Ada',
    ready: true,
    presence: 'online',
    isHost: true,
  };
}

function guestPlayer(): PlayerView {
  return {
    playerId: GUEST_ID,
    displayName: 'Grace',
    ready: true,
    presence: 'online',
    isHost: false,
  };
}

function round(
  roundNumber: number,
  matchId: string,
  winnerId: string | null,
  firstMoverId: string,
): NonNullable<RoomStateMessage['series']>['history'][number] {
  return {
    round: roundNumber,
    matchId,
    winnerId,
    loserId: winnerId === null ? null : winnerId === HOST_ID ? GUEST_ID : HOST_ID,
    reason: 'mine-hit',
    firstMoverId,
  };
}

function seriesFor(
  scenarioId: ScenarioId,
): NonNullable<RoomStateMessage['series']> {
  switch (scenarioId) {
    case 'playing-1-0':
      return {
        bestOf: 3,
        winsRequired: 2,
        maxRounds: 3,
        round: 2,
        wins: { [HOST_ID]: 1, [GUEST_ID]: 0 },
        firstMoverId: GUEST_ID,
        decided: false,
        winnerId: null,
        history: [round(1, 'series-match-1', HOST_ID, HOST_ID)],
      };
    case 'playing-1-1':
      return {
        bestOf: 3,
        winsRequired: 2,
        maxRounds: 3,
        round: 3,
        wins: { [HOST_ID]: 1, [GUEST_ID]: 1 },
        firstMoverId: HOST_ID,
        decided: false,
        winnerId: null,
        history: [
          round(1, 'series-match-1', HOST_ID, HOST_ID),
          round(2, 'series-match-2', GUEST_ID, GUEST_ID),
        ],
      };
    case 'finished-2-1':
      return {
        bestOf: 3,
        winsRequired: 2,
        maxRounds: 3,
        round: 3,
        wins: { [HOST_ID]: 2, [GUEST_ID]: 1 },
        firstMoverId: HOST_ID,
        decided: true,
        winnerId: HOST_ID,
        history: [
          round(1, 'series-match-1', HOST_ID, HOST_ID),
          round(2, 'series-match-2', GUEST_ID, GUEST_ID),
          round(3, 'series-match-3', HOST_ID, HOST_ID),
        ],
      };
    case 'finished-1-0':
      // Round 1 has just finished: the series stays on round 1 until a
      // rematch advances it, so this is the reachable state right after the
      // first round (not a finished round 2 still at 1:0).
      return {
        bestOf: 3,
        winsRequired: 2,
        maxRounds: 3,
        round: 1,
        wins: { [HOST_ID]: 1, [GUEST_ID]: 0 },
        firstMoverId: HOST_ID,
        decided: false,
        winnerId: null,
        history: [round(1, 'series-match-1', HOST_ID, HOST_ID)],
      };
  }
}

function scenarioFromQuery(): Scenario {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('state') ?? 'playing-1-0';
  const allowed: readonly ScenarioId[] = [
    'playing-1-0',
    'playing-1-1',
    'finished-2-1',
    'finished-1-0',
  ];
  const id = (allowed as readonly string[]).includes(raw)
    ? (raw as ScenarioId)
    : 'playing-1-0';
  const finished = id.startsWith('finished');
  const pending = finished && params.get('rematch') === 'pending';
  const series = seriesFor(id);
  const matchId = `series-match-${series.round}`;
  return {
    id,
    finished,
    pending,
    matchId,
    series,
    end: {
      type: 'end',
      roomId: ROOM_ID,
      seq: 20,
      matchId,
      reason: 'mine-hit',
      winnerId: HOST_ID,
      loserId: GUEST_ID,
      finalSnapshot: [],
      seed: 42,
      stats: {
        turnCount: 8,
        revealedSafeCount: 5,
        flagsPlaced: 2,
        durationMs: 125_000,
      },
    },
  };
}

function redactedBoard(): RedactedBoard {
  const rows = [];
  for (let row = 0; row < CONFIG.rows; row += 1) {
    const cells = [];
    for (let col = 0; col < CONFIG.cols; col += 1) {
      const revealed = (row <= 1 && col <= 2) || (row === 2 && col === 2);
      cells.push({
        row,
        col,
        revealed,
        flagged: row === 4 && col === 4,
        adjacentMines: revealed ? (row + col) % 3 : 0,
      });
    }
    rows.push(cells);
  }
  return rows;
}

function snapshot(scenario: Scenario): SnapshotMessage {
  return {
    type: 'snapshot',
    roomId: ROOM_ID,
    matchId: scenario.matchId,
    seq: 9,
    // Mid-round fixture: several moves already happened, so the current turn
    // is not necessarily the round's first mover.
    turnPlayerId: HOST_ID,
    turnId: 3,
    seedHash: 'series-seed-hash',
    deadlineAt: NOW + 30_000,
    matchDeadlineAt: NOW + 600_000,
    elapsedMs: 5_000,
    engineStatus: 'playing',
    mineCount: CONFIG.mines,
    remainingMines: 8,
    revealedSafeCount: 5,
    board: redactedBoard(),
  };
}

function roomState(scenario: Scenario): RoomStateMessage {
  return {
    type: 'room_state',
    roomId: ROOM_ID,
    seq: scenario.finished ? 20 : 9,
    state: scenario.finished ? 'finished' : 'playing',
    hostId: HOST_ID,
    capacity: 2,
    players: [hostPlayer(), guestPlayer()],
    config: CONFIG,
    matchId: scenario.matchId,
    turnPlayerId: HOST_ID,
    joinDeadlineAt: NOW + 90_000,
    deadlineAt: NOW + 30_000,
    stateReason: null,
    series: scenario.series,
  };
}

/** Minimal browser WebSocket; the only fake seam used by this page. */
class EvidenceSocket implements RoomTransportSocket {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: ((event: { readonly code?: number; readonly reason?: string }) => void) | null =
    null;
  onerror: ((event: unknown) => void) | null = null;
  private responded = false;

  constructor(private readonly scenario: Scenario) {}

  open(): void {
    this.onopen?.(undefined);
  }

  send(data: string): void {
    let type = '';
    try {
      type = (JSON.parse(data) as { type?: string }).type ?? '';
    } catch {
      return;
    }
    if (type !== 'join' || this.responded) {
      return;
    }
    this.responded = true;
    window.setTimeout(() => this.respond(), 30);
  }

  close(): void {
    this.onclose?.({ code: 1000, reason: 'evidence-close' });
  }

  private receive(message: RoomStateMessage | SnapshotMessage | EndMessage): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  private respond(): void {
    const scenario = this.scenario;
    this.receive(roomState(scenario));
    if (!scenario.finished) {
      this.receive(snapshot(scenario));
    } else {
      this.receive(scenario.end);
    }

    const finish = (): void => {
      document.body.dataset.evidenceReady = 'true';
    };
    if (scenario.pending) {
      window.setTimeout(() => {
        document
          .querySelector<HTMLButtonElement>('[data-testid="rematch"]')
          ?.click();
        window.requestAnimationFrame(() => window.requestAnimationFrame(finish));
      }, 150);
    } else {
      window.requestAnimationFrame(() => window.requestAnimationFrame(finish));
    }
  }
}

const scenario = scenarioFromQuery();
document.body.dataset.evidenceScenario = scenario.id;
document.body.dataset.evidenceReady = 'false';

const root = document.getElementById('app');
if (root === null) {
  throw new Error('Missing #app root element');
}

// Pre-seed the host seat so the join form resumes it and the score is shown
// from the host's point of view (the series view treats self as the first id).
window.sessionStorage.setItem(
  onlineSeatStorageKey(ROOM_ID),
  JSON.stringify({
    roomId: ROOM_ID,
    playerToken: 'series-evidence-token',
    displayName: 'Ada',
    role: 'host',
  }),
);

// Constructing App builds the production header, view container and footer.
// Do not call start(): its home route would overwrite the evidence mount.
new App(root);

const view = root.querySelector<HTMLElement>('#view');
if (view === null) {
  throw new Error('Missing #view container');
}

view.className = 'view view--game';
view.replaceChildren();
document.title = '联机扫雷 · Playground Arcade';

const mountPoint = document.createElement('div');
mountPoint.className = 'game-mount';
view.append(mountPoint);

let socket: EvidenceSocket | null = null;
mountOnlineRoom(mountPoint, { roomId: ROOM_ID }, {
  socketFactory: () => {
    socket = new EvidenceSocket(scenario);
    return socket;
  },
});

const nickname = mountPoint.querySelector<HTMLInputElement>(
  '[data-testid="nickname"]',
);
if (nickname === null) {
  throw new Error('Missing nickname input');
}
nickname.value = 'Ada';

const joinForm = mountPoint.querySelector<HTMLFormElement>(
  '[data-testid="join-form"]',
);
if (joinForm === null) {
  throw new Error('Missing join form');
}
joinForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
socket?.open();
