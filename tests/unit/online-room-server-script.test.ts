import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer as createNetServer, connect, type Server } from 'node:net';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const NPM = 'npm';

interface ChildExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

interface CapturedOutput {
  readonly stdout: () => string;
  readonly stderr: () => string;
  readonly spawnError: () => Error | undefined;
  /** Resolves after both stdio streams are drained and closed. */
  readonly closed: Promise<void>;
}

const children: ChildProcess[] = [];

afterEach(async () => {
  await Promise.all(children.splice(0).map((child) => stopChild(child)));
});

/** True once the child has exited, normally or through a signal. */
function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

/** Start capturing a child's pipes and remember any spawn failure. */
function captureOutput(child: ChildProcess): CapturedOutput {
  let stdout = '';
  let stderr = '';
  let spawnError: Error | undefined;
  const closed = new Promise<void>((resolveClose) => {
    // 'close' fires after the stdio streams are drained, so output read after
    // this promise settles is complete even for a process that exited early.
    child.once('close', () => resolveClose());
  });

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    stderr += chunk;
  });
  // A failed spawn emits 'error' on the child; without a listener Node would
  // surface it as an uncaught exception instead of a readable test failure.
  child.once('error', (error: Error) => {
    spawnError = error;
  });

  return {
    stdout: () => stdout,
    stderr: () => stderr,
    spawnError: () => spawnError,
    closed,
  };
}

function spawnRoomProcess(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv = {},
): ChildProcess {
  const child = spawn(command, [...args], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      ...env,
    },
    // A detached child is its own process-group leader. npm does not forward
    // SIGTERM, so the group is what the tests signal and clean up.
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  child.once('exit', () => {
    const index = children.indexOf(child);
    if (index >= 0) {
      children.splice(index, 1);
    }
  });
  return child;
}

/** Send a signal to the child's process group, falling back to the child. */
function signalProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) {
    return;
  }
  try {
    process.kill(-child.pid, signal);
    return;
  } catch {
    // The group may already be gone; fall through to a direct kill.
  }
  try {
    child.kill(signal);
  } catch {
    // Already exited.
  }
}

/**
 * Force-stop everything a failed assertion left running.
 *
 * The group is signalled even when the leader already exited: in the npm case
 * the leader can die from SIGTERM while the tsx/node server keeps the group
 * (and the temp port) alive. Cleanup failures are warned about instead of
 * silently swallowed.
 */
async function stopChild(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) {
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // ESRCH: the whole group is already gone.
  }
  if (!hasExited(child)) {
    try {
      child.kill('SIGKILL');
    } catch {
      // Already exited between the check and the kill.
    }
  }
  await waitForExit(child, 5_000).catch(() => undefined);
  await waitForProcessGroupGone(pid, 5_000).catch((error: unknown) => {
    console.warn(
      `room-server test cleanup could not verify process group ${pid}: ${errorText(error)}`,
    );
  });
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<ChildExit> {
  if (hasExited(child)) {
    return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
  }
  return new Promise((resolveExit, reject) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      reject(new Error(`process ${child.pid} did not exit within ${timeoutMs}ms`));
    }, timeoutMs);
    const onExit = (code: number | null, signal: NodeJS.Signals | null): void => {
      clearTimeout(timer);
      resolveExit({ code, signal });
    };
    child.once('exit', onExit);
  });
}

/** Bind and release an ephemeral port so the process tests get a free one. */
async function freePort(): Promise<number> {
  const server: Server = createNetServer();
  await new Promise<void>((resolveListen, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: 0 }, () => resolveListen());
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  await new Promise<void>((resolveClose, reject) => {
    server.close((error) => (error ? reject(error) : resolveClose()));
  });
  return port;
}

/** Describe how a failed child left the world, for readable assertion errors. */
function exitState(child: ChildProcess): string {
  if (child.signalCode !== null) {
    return `was terminated by ${child.signalCode}`;
  }
  if (child.exitCode !== null) {
    return `exited with code ${child.exitCode}`;
  }
  return 'is still running';
}

function unreachableDetail(
  child: ChildProcess,
  output: CapturedOutput,
  phase: string,
): string {
  return (
    `room server ${phase} (${exitState(child)}).\n` +
    `stdout:\n${output.stdout()}\n` +
    `stderr:\n${output.stderr()}`
  );
}

/**
 * Poll `/health` until it answers, failing fast when the child dies or its
 * spawn fails. The actual JSON body is asserted by the caller.
 */
async function waitForHealth(
  child: ChildProcess,
  output: CapturedOutput,
  port: number,
  timeoutMs = 30_000,
): Promise<Response> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    const error = output.spawnError();
    if (error !== undefined) {
      throw error;
    }
    if (hasExited(child)) {
      throw new Error(unreachableDetail(child, output, 'exited before /health answered'));
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(1_000),
      });
      if (response.status === 200) {
        return response;
      }
      lastError = new Error(`/health answered ${response.status}`);
    } catch (caught) {
      lastError = caught;
    }
    await delay(50);
  }
  throw new Error(
    `${unreachableDetail(child, output, 'never answered /health')}\nlast error: ${String(lastError)}`,
  );
}

/** Wait until the startup line naming the actual bound port reaches stdout. */
async function waitForListeningLine(
  child: ChildProcess,
  output: CapturedOutput,
  port: number,
  timeoutMs = 10_000,
): Promise<void> {
  const expected = `room server listening on http://127.0.0.1:${port}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (output.stdout().includes(expected)) {
      return;
    }
    if (hasExited(child)) {
      throw new Error(unreachableDetail(child, output, 'exited before printing its address'));
    }
    await delay(25);
  }
  throw new Error(
    `${unreachableDetail(child, output, 'did not print its listening address')}\n` +
      `expected stdout to contain: ${expected}`,
  );
}

/** True when a fresh TCP connection to the port is refused. */
function isPortClosed(port: number): Promise<boolean> {
  return new Promise((resolveCheck) => {
    const socket = connect({ host: '127.0.0.1', port });
    socket.setTimeout(1_000, () => {
      socket.destroy();
      resolveCheck(false);
    });
    socket.once('connect', () => {
      socket.destroy();
      resolveCheck(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolveCheck(true);
    });
  });
}

/** Poll until the port cannot be connected to, failing if it still accepts. */
async function waitForPortRelease(port: number, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isPortClosed(port)) {
      return;
    }
    await delay(50);
  }
  throw new Error(`port ${port} still accepts connections after the server was stopped`);
}

/** The `/proc/<pid>/stat` fields this test needs: process state and group id. */
interface ProcessStat {
  readonly state: string;
  readonly processGroup: number;
}

/**
 * Read `state` and `pgrp` from one `/proc/<pid>/stat` line.
 *
 * The comm field is parenthesised and may itself contain spaces or parentheses,
 * so the fields after the last `)` are parsed instead of splitting the line.
 */
function parseProcessStat(stat: string): ProcessStat | null {
  const commEnd = stat.lastIndexOf(')');
  if (commEnd === -1) {
    return null;
  }
  // After comm come state, ppid, pgrp.
  const fields = stat.slice(commEnd + 2).split(' ');
  const state = fields[0];
  const rawProcessGroup = fields[2];
  if (state === undefined || rawProcessGroup === undefined) {
    return null;
  }
  const processGroup = Number(rawProcessGroup);
  if (!Number.isInteger(processGroup)) {
    return null;
  }
  return { state, processGroup };
}

/**
 * True when the listed pids contain a non-zombie member of `groupId`.
 *
 * Separated from `/proc` access so the zombie filter can be tested with
 * synthetic stat lines. A pid whose stat cannot be read or parsed leaves the
 * group's state unknown, so the answer stays conservative (`true`).
 */
function hasLiveGroupMember(
  groupId: number,
  listPids: () => readonly string[],
  readStat: (pid: string) => string | null,
): boolean {
  let sawUnknownMember = false;
  for (const pid of listPids()) {
    if (!/^\d+$/.test(pid)) {
      continue;
    }
    const stat = readStat(pid);
    if (stat === null) {
      sawUnknownMember = true;
      continue;
    }
    const parsed = parseProcessStat(stat);
    if (parsed === null) {
      sawUnknownMember = true;
      continue;
    }
    if (parsed.processGroup === groupId && parsed.state !== 'Z') {
      return true;
    }
  }
  return sawUnknownMember;
}

/** One row of `ps -A -o pid=,stat=,pgid=`: pid, full state field and group id. */
interface PsProcessRow {
  readonly pid: number;
  readonly stat: string;
  readonly processGroup: number;
}

/**
 * Parse one row of `ps -A -o pid=,stat=,pgid=` output.
 *
 * The `stat` field is kept whole because its first character is the process
 * state (`Z` for a zombie). The `=` suffixes suppress the header and the three
 * columns are whitespace separated, so a valid row has exactly three fields.
 */
function parsePsRow(line: string): PsProcessRow | null {
  const fields = line.trim().split(/\s+/);
  if (fields.length !== 3) {
    return null;
  }
  const [rawPid, stat, rawProcessGroup] = fields;
  if (rawPid === undefined || stat === undefined || rawProcessGroup === undefined) {
    return null;
  }
  if (!/^\d+$/.test(rawPid) || !/^[A-Za-z][A-Za-z0-9+<>.-]*$/.test(stat)) {
    return null;
  }
  if (!/^\d+$/.test(rawProcessGroup)) {
    return null;
  }
  const pid = Number(rawPid);
  const processGroup = Number(rawProcessGroup);
  if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(processGroup)) {
    return null;
  }
  return { pid, stat, processGroup };
}

/** True for a `ps` state field whose process is a zombie (`Z`, `Z+`, ...). */
function isZombieStat(stat: string): boolean {
  return stat.startsWith('Z');
}

/**
 * True when `ps` output lists a non-zombie member of `groupId`.
 *
 * Separated from command execution so the zombie filter can be tested with
 * synthetic output on Linux CI. Empty or unparsable output leaves the group's
 * state unknown, so the answer stays conservative (`true`) and `warn` receives
 * a diagnostic instead of the group being silently treated as gone.
 */
function hasLivePsGroupMember(
  groupId: number,
  psOutput: string,
  warn: (message: string) => void,
): boolean {
  const lines = psOutput.split('\n').filter((line) => line.trim() !== '');
  if (lines.length === 0) {
    warn(`ps returned no rows while checking process group ${groupId}; assuming it is still alive`);
    return true;
  }

  let sawLiveMember = false;
  let sawUnparsableRow = false;
  for (const line of lines) {
    const row = parsePsRow(line);
    if (row === null) {
      sawUnparsableRow = true;
      continue;
    }
    if (row.processGroup === groupId && !isZombieStat(row.stat)) {
      sawLiveMember = true;
    }
  }

  if (sawUnparsableRow) {
    warn(
      `could not parse a ps row while checking process group ${groupId}; ` +
        'assuming it is still alive',
    );
    return true;
  }
  return sawLiveMember;
}

/** What a `ps -A -o pid=,stat=,pgid=` invocation produced. */
interface PsCommandResult {
  readonly stdout: string;
  readonly error: Error | undefined;
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
}

/** Run the POSIX `ps` table used for the non-Linux group liveness check. */
function runPsProcessTable(): PsCommandResult {
  const result = spawnSync('ps', ['-A', '-o', 'pid=,stat=,pgid='], {
    encoding: 'utf8',
    timeout: 5_000,
  });
  return {
    stdout: result.stdout ?? '',
    error: result.error,
    status: result.status,
    signal: result.signal,
  };
}

/**
 * True while `ps` reports a live non-zombie member of `groupId`.
 *
 * A command failure, timeout or unusable output keeps the conservative answer
 * (`true`) and emits a diagnostic warning so the failure is not read as a gone
 * group. `runPs` is injectable so the failure paths are testable on any OS.
 */
function isProcessGroupAliveViaPs(
  groupId: number,
  runPs: () => PsCommandResult = runPsProcessTable,
  warn: (message: string) => void = console.warn,
): boolean {
  const result = runPs();
  if (result.error !== undefined) {
    warn(
      `ps failed while checking process group ${groupId}: ${result.error.message}; ` +
        'assuming it is still alive',
    );
    return true;
  }
  if (result.signal !== null) {
    warn(
      `ps was killed by ${result.signal} while checking process group ${groupId}; ` +
        'assuming it is still alive',
    );
    return true;
  }
  if (result.status !== 0) {
    warn(
      `ps exited with status ${String(result.status)} while checking process group ${groupId}; ` +
        'assuming it is still alive',
    );
    return true;
  }
  return hasLivePsGroupMember(groupId, result.stdout, warn);
}

/** Platforms whose `ps` accepts the POSIX `-A -o pid=,stat=,pgid=` form. */
function hasPosixPsTable(platform: NodeJS.Platform): boolean {
  return (
    platform === 'darwin' ||
    platform === 'freebsd' ||
    platform === 'openbsd' ||
    platform === 'netbsd'
  );
}

/**
 * True while the child's process group still has a live (non-zombie) member.
 *
 * `kill(-pgid, 0)` also succeeds for an unreaped zombie. In a CI container PID 1
 * does not always reap orphans, so the server killed by SIGTERM can linger as a
 * zombie and make that probe report a live group forever.
 *
 * On Linux this mirrors the `/proc` check in `isProcessGroupAlive` in
 * `scripts/install-playwright-ci.mjs`, which only runs on Linux CI. This test
 * helper additionally handles darwin/BSD through `ps`, because the room-server
 * tests also run locally on macOS. The wrapper is not used there, so the two
 * implementations are no longer identical.
 */
function isProcessGroupAlive(groupId: number): boolean {
  try {
    process.kill(-groupId, 0);
  } catch (error) {
    // ESRCH means the group is gone. EPERM means it still exists but we may not
    // signal it, so fall through to the platform-specific check instead of
    // guessing.
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') {
      return false;
    }
  }

  if (process.platform === 'linux') {
    try {
      return hasLiveGroupMember(
        groupId,
        () => readdirSync('/proc'),
        (pid) => {
          try {
            return readFileSync(`/proc/${pid}/stat`, 'utf8');
          } catch {
            // The process exited between listing /proc and reading its stat.
            return null;
          }
        },
      );
    } catch {
      // If /proc is unreadable, keep the conservative kill(0) answer.
      return true;
    }
  }

  if (hasPosixPsTable(process.platform)) {
    return isProcessGroupAliveViaPs(groupId);
  }

  // Windows has no POSIX process groups; keep the conservative kill(0) answer.
  return true;
}

/** Resolve once no live (non-zombie) process remains in the child's group. */
async function waitForProcessGroupGone(
  groupId: number,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isProcessGroupAlive(groupId)) {
      return;
    }
    await delay(50);
  }
  throw new Error(`process group ${groupId} still has live members`);
}

// npm does not forward SIGTERM to the tsx process it starts, so the process
// tests rely on POSIX process groups to stop and verify the whole tree.
describe.skipIf(process.platform === 'win32')('room server entry point', () => {
  it('starts through npm run server:room and stops its whole process group', async () => {
    const port = await freePort();
    const child = spawnRoomProcess(NPM, ['run', 'server:room'], { PORT: String(port) });
    const output = captureOutput(child);

    try {
      const response = await waitForHealth(child, output, port);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok' });
      await waitForListeningLine(child, output, port);

      expect(child.exitCode).toBeNull();
      // Signal the detached group, not just npm: the wrapper and the tsx/node
      // server both have to go for the port to be released.
      signalProcessGroup(child, 'SIGTERM');
      await waitForExit(child, 15_000);

      await waitForPortRelease(port);
      expect(child.pid).toBeTypeOf('number');
      await waitForProcessGroupGone(child.pid as number);
    } finally {
      await stopChild(child);
    }
  }, 60_000);

  it.each(['SIGTERM', 'SIGINT'] as const)(
    'runs the entry directly and exits cleanly with code 0 on %s',
    async (signal) => {
      const port = await freePort();
      const child = spawnRoomProcess(
        process.execPath,
        ['--import', 'tsx', 'server/room/main.ts'],
        { PORT: String(port) },
      );
      const output = captureOutput(child);

      try {
        const response = await waitForHealth(child, output, port);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ status: 'ok' });
        await waitForListeningLine(child, output, port);

        expect(child.exitCode).toBeNull();
        child.kill(signal);

        const exit = await waitForExit(child, 15_000);
        expect(exit.signal).toBeNull();
        expect(exit.code).toBe(0);
        await waitForPortRelease(port);
      } finally {
        await stopChild(child);
      }
    },
    60_000,
  );

  it.each(['abc', '70000'])(
    'prints a readable error and exits non-zero for PORT=%s',
    async (rawPort) => {
      const child = spawnRoomProcess(
        process.execPath,
        ['--import', 'tsx', 'server/room/main.ts'],
        { PORT: rawPort },
      );
      const output = captureOutput(child);

      try {
        const exit = await waitForExit(child, 15_000);
        await output.closed;
        expect(exit.signal).toBeNull();
        expect(exit.code).toBe(1);
        expect(output.stderr()).toContain(`Invalid PORT "${rawPort}"`);
        expect(output.stderr()).toContain('0 and 65535');
      } finally {
        await stopChild(child);
      }
    },
    30_000,
  );
});

describe('process group liveness parsing', () => {
  /** Build a minimal `/proc/<pid>/stat` line; comm may contain spaces/parens. */
  function statLine(pid: number, comm: string, state: string, processGroup: number): string {
    return `${pid} (${comm}) ${state} ${pid} ${processGroup} 0 -1 0 0 0 0 0 0 0 0 0 0 20 0 1 0 0`;
  }

  it('treats a group that only has zombie members as gone', () => {
    const stats: Record<string, string> = {
      11: statLine(11, 'tsx server/room/main.ts', 'Z', 11),
      12: statLine(12, 'node (room worker)', 'Z', 11),
    };
    expect(
      hasLiveGroupMember(
        11,
        () => Object.keys(stats),
        (pid) => stats[pid] ?? null,
      ),
    ).toBe(false);
  });

  it('still reports a live member of the group as alive', () => {
    const stats: Record<string, string> = { 21: statLine(21, 'node (room worker)', 'S', 21) };
    expect(
      hasLiveGroupMember(
        21,
        () => Object.keys(stats),
        (pid) => stats[pid] ?? null,
      ),
    ).toBe(true);
  });

  it('still reports a mixed group with a live member as alive', () => {
    const stats: Record<string, string> = {
      21: statLine(21, 'node (room worker)', 'S', 21),
      22: statLine(22, 'defunct', 'Z', 21),
    };
    expect(
      hasLiveGroupMember(
        21,
        () => Object.keys(stats),
        (pid) => stats[pid] ?? null,
      ),
    ).toBe(true);
  });

  it('ignores live processes in other groups', () => {
    const stats: Record<string, string> = { 31: statLine(31, 'node', 'R', 99) };
    expect(
      hasLiveGroupMember(
        31,
        () => Object.keys(stats),
        (pid) => stats[pid] ?? null,
      ),
    ).toBe(false);
  });

  it('stays conservative when a stat entry cannot be inspected', () => {
    const unreadable: Record<string, string | undefined> = { 41: undefined };
    expect(
      hasLiveGroupMember(
        41,
        () => Object.keys(unreadable),
        (pid) => unreadable[pid] ?? null,
      ),
    ).toBe(true);

    const malformed: Record<string, string> = { 42: 'garbage without a comm field' };
    expect(
      hasLiveGroupMember(
        42,
        () => Object.keys(malformed),
        (pid) => malformed[pid] ?? null,
      ),
    ).toBe(true);
  });
});

describe('process group liveness parsing through ps', () => {
  /** Build one `ps -A -o pid=,stat=,pgid=` table row. */
  function psRow(pid: number, stat: string, processGroup: number): string {
    return `${pid} ${stat} ${processGroup}`;
  }

  function warningCollector(): { warn: (message: string) => void; warnings: string[] } {
    const warnings: string[] = [];
    return { warnings, warn: (message) => warnings.push(message) };
  }

  it('treats a group that only has zombie members as gone', () => {
    const { warn, warnings } = warningCollector();
    expect(
      hasLivePsGroupMember(11, [psRow(11, 'Z', 11), psRow(12, 'Z+', 11)].join('\n'), warn),
    ).toBe(false);
    expect(warnings).toEqual([]);
  });

  it('reports a mixed group with a live member as alive', () => {
    const { warn, warnings } = warningCollector();
    expect(
      hasLivePsGroupMember(21, [psRow(21, 'Z', 21), psRow(22, 'S+', 21)].join('\n'), warn),
    ).toBe(true);
    expect(warnings).toEqual([]);
  });

  it('ignores live processes in other groups', () => {
    const { warn, warnings } = warningCollector();
    expect(hasLivePsGroupMember(31, psRow(32, 'R', 99), warn)).toBe(false);
    expect(warnings).toEqual([]);
  });

  it('stays conservative when ps returns no rows', () => {
    const { warn, warnings } = warningCollector();
    expect(hasLivePsGroupMember(41, '', warn)).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('41');
  });

  it('stays conservative when a ps row cannot be parsed', () => {
    const { warn, warnings } = warningCollector();
    // The valid row has no live member of group 42, but the malformed row
    // leaves the table's completeness in doubt.
    expect(
      hasLivePsGroupMember(42, [psRow(43, 'S', 99), 'not a ps row'].join('\n'), warn),
    ).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('42');
  });

  it('stays conservative when the ps command fails', () => {
    const { warn, warnings } = warningCollector();
    const failure = Object.assign(new Error('spawn ps EACCES'), { code: 'EACCES' });
    expect(
      isProcessGroupAliveViaPs(
        51,
        () => ({ stdout: '', error: failure, status: null, signal: null }),
        warn,
      ),
    ).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('51');
    expect(warnings[0]).toContain('EACCES');
  });

  it('stays conservative when the ps command times out', () => {
    const { warn, warnings } = warningCollector();
    const timeout = Object.assign(new Error('ps timed out'), { code: 'ETIMEDOUT' });
    expect(
      isProcessGroupAliveViaPs(
        52,
        () => ({ stdout: '', error: timeout, status: null, signal: null }),
        warn,
      ),
    ).toBe(true);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('52');
  });
});

const PS_TABLE_PLATFORMS: readonly NodeJS.Platform[] = [
  'linux',
  'darwin',
  'freebsd',
  'openbsd',
  'netbsd',
];

it.skipIf(!PS_TABLE_PLATFORMS.includes(process.platform))(
  'parses the real ps process table and sees this live process',
  () => {
    const result = runPsProcessTable();
    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    expect(result.status).toBe(0);

    const lines = result.stdout.split('\n').filter((line) => line.trim() !== '');
    expect(lines.length).toBeGreaterThan(0);

    const rows = lines.map(parsePsRow);
    expect(rows.filter((row) => row === null)).toEqual([]);
    const ownRows = rows.filter(
      (row): row is PsProcessRow => row !== null && row.pid === process.pid,
    );
    expect(ownRows).toHaveLength(1);
    const ownRow = ownRows[0];
    if (ownRow === undefined) {
      throw new Error('ps output did not contain this process');
    }

    // This test runner is alive, so its own non-zombie row must keep the group
    // alive; that also proves the command's output columns parse as expected.
    expect(isProcessGroupAliveViaPs(ownRow.processGroup)).toBe(true);
  },
);

describe.skipIf(process.platform === 'win32')('process group liveness probe', () => {
  it('reports a group with a live member as still alive', async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1_000)'], {
      detached: true,
      stdio: 'ignore',
    });
    // A failed spawn emits 'error'; without a listener it surfaces as an
    // uncaught exception instead of the readable failure below.
    child.once('error', () => undefined);

    try {
      const pid = child.pid;
      if (pid === undefined) {
        throw new Error('failed to spawn the process-group liveness fixture');
      }
      await expect(waitForProcessGroupGone(pid, 500)).rejects.toThrow(
        `process group ${pid} still has live members`,
      );
    } finally {
      await stopChild(child);
    }
  }, 15_000);
});
