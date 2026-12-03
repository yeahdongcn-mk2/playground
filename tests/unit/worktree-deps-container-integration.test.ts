import { spawn, spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CAPTURE_LOCK_HASH_FILE,
  ensureContainerDependencies,
} from '../../scripts/run-container-capture.mjs';
import type { RunContainerCaptureOptions } from '../../scripts/run-container-capture.mjs';
import { ciInnerScript } from '../../scripts/run-ci-container.mjs';
import {
  WORKTREE_DEPS_MARKER,
  hashLockfile,
} from '../../scripts/worktree-deps.mjs';

/**
 * Cross-entry acceptance for the shared lock marker: `deps:worktree` must leave
 * the marker both container entries read, so neither `ci:container` nor
 * `screenshots:container` replaces the hard-link tree with its own `npm ci`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'worktree-deps.mjs');
const CACHE_DIRECTORY = '.node_modules-cache';
const WORKTREE_NAME = 'plan-629-t0-integration-aaaaaaaaaaaa';

const LOCK_BODY = JSON.stringify({
  name: 'fake-worktree',
  version: '1.0.0',
  lockfileVersion: 3,
  requires: true,
  packages: { '': { name: 'fake-worktree', version: '1.0.0' } },
});

/** npm fake for `deps:worktree`: record the call and create a linked tree. */
const INSTALL_NPM_SOURCE = `
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const logPath = process.env.FAKE_NPM_LOG;
if (logPath !== undefined) {
  appendFileSync(
    logPath,
    JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }) + '\\n',
  );
}
const nodeModules = join(process.cwd(), 'node_modules');
mkdirSync(join(nodeModules, 'fake-pkg'), { recursive: true });
writeFileSync(join(nodeModules, 'fake-pkg', 'index.js'), 'module.exports = "fake";\\n');
process.exit(0);
`;

/** npm fake on the install shell's PATH: any call is a test failure. */
const SHELL_NPM_SOURCE = `
import { appendFileSync } from 'node:fs';

const logPath = process.env.FAKE_NPM_LOG;
if (logPath !== undefined) {
  appendFileSync(
    logPath,
    JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }) + '\\n',
  );
}
console.error('fake shell npm: npm ci must not run on a linked tree');
process.exit(1);
`;

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'worktree-deps-container-'));
  tempDirs.push(dir);
  return dir;
}

function makeWorktree(workRoot: string): string {
  const repoRoot = join(workRoot, WORKTREE_NAME);
  mkdirSync(repoRoot, { recursive: true });
  writeFileSync(join(repoRoot, '.git'), 'gitdir: /main/.git/worktrees/example\n');
  writeFileSync(
    join(repoRoot, 'package.json'),
    `${JSON.stringify({ name: 'fake-worktree', version: '1.0.0', private: true })}\n`,
  );
  writeFileSync(join(repoRoot, 'package-lock.json'), LOCK_BODY);
  return repoRoot;
}

function cacheNodeModulesFor(workRoot: string): string {
  return join(workRoot, CACHE_DIRECTORY, hashLockfile(LOCK_BODY), 'node_modules');
}

interface FakeNpm {
  binDir: string;
  logPath: string;
  env: NodeJS.ProcessEnv;
}

function createFakeNpm(source: string): FakeNpm {
  const root = makeTempDir();
  const binDir = join(root, 'bin');
  mkdirSync(binDir, { recursive: true });
  const logPath = join(root, 'calls.ndjson');
  writeFileSync(logPath, '');
  const npmPath = join(binDir, process.platform === 'win32' ? 'npm.cmd' : 'npm');
  writeFileSync(npmPath, `#!/usr/bin/env node\n${source}`);
  chmodSync(npmPath, 0o755);
  return {
    binDir,
    logPath,
    env: { WORKTREE_DEPS_NPM: npmPath, FAKE_NPM_LOG: logPath },
  };
}

interface NpmCall {
  cwd: string;
  args: string[];
}

function readNpmCalls(logPath: string): NpmCall[] {
  return readFileSync(logPath, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as NpmCall);
}

interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runCli(
  cwd: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<CliResult> {
  const child: ChildProcess = spawn(process.execPath, [SCRIPT, ...args], {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  return new Promise<CliResult>((resolveResult, rejectResult) => {
    child.once('error', rejectResult);
    child.once('close', (code) => {
      resolveResult({ code, stdout, stderr });
    });
  });
}

describe('worktree-deps container integration', () => {
  it('keeps ci:container and screenshots:container from replacing a linked tree', async () => {
    const workRoot = makeTempDir();
    const tree = makeWorktree(workRoot);
    const installNpm = createFakeNpm(INSTALL_NPM_SOURCE);
    const lockHash = hashLockfile(LOCK_BODY);

    const linked = await runCli(tree, [], installNpm.env);
    expect(linked.code).toBe(0);
    expect(linked.stderr).toBe('');
    expect(readNpmCalls(installNpm.logPath)).toHaveLength(1);

    const nodeModules = join(tree, 'node_modules');
    expect(existsSync(join(nodeModules, WORKTREE_DEPS_MARKER))).toBe(true);
    expect(readFileSync(join(tree, CAPTURE_LOCK_HASH_FILE), 'utf8')).toBe(
      `${lockHash}\n`,
    );

    const cacheFile = join(cacheNodeModulesFor(workRoot), 'fake-pkg', 'index.js');
    const treeFile = join(nodeModules, 'fake-pkg', 'index.js');
    const installedIno = statSync(cacheFile).ino;
    expect(statSync(treeFile).ino).toBe(installedIno);

    // (a) The real `ci:container` install shell sees the marker and leaves the
    // tree alone; the PATH-prepended npm records any unexpected `npm ci`.
    const shellNpm = createFakeNpm(SHELL_NPM_SOURCE);
    const installScript = ciInnerScript(['install'], { lockHash, workdir: tree });
    const shell = spawnSync(
      'bash',
      ['-e', '-u', '-o', 'pipefail', '-c', installScript],
      {
        cwd: tree,
        env: {
          ...process.env,
          PATH: `${shellNpm.binDir}${delimiter}${process.env.PATH ?? ''}`,
        },
        encoding: 'utf8',
      },
    );
    expect(shell.status).toBe(0);
    expect(readNpmCalls(shellNpm.logPath)).toHaveLength(0);

    // (b) The real capture entry's on-demand install returns false without
    // spawning `npm ci` as well.
    const captureSpawnCalls: string[] = [];
    const failSpawn = ((command: string) => {
      captureSpawnCalls.push(command);
      throw new Error('ensureContainerDependencies must not spawn npm ci');
    }) as unknown as NonNullable<RunContainerCaptureOptions['spawn']>;
    await expect(
      ensureContainerDependencies({
        repoRoot: tree,
        env: {},
        spawn: failSpawn,
      }),
    ).resolves.toBe(false);
    expect(captureSpawnCalls).toEqual([]);

    // (c) Neither run changed the hard-link tree or removed the markers.
    expect(statSync(cacheFile).ino).toBe(installedIno);
    expect(statSync(treeFile).ino).toBe(installedIno);
    expect(readFileSync(join(tree, CAPTURE_LOCK_HASH_FILE), 'utf8')).toBe(
      `${lockHash}\n`,
    );
    expect(existsSync(join(nodeModules, WORKTREE_DEPS_MARKER))).toBe(true);
    expect(readNpmCalls(installNpm.logPath)).toHaveLength(1);

    // (d) A later deps:worktree run reuses the tree instead of refusing it.
    const reused = await runCli(tree, [], installNpm.env);
    expect(reused.code).toBe(0);
    expect(reused.stdout).toMatch(/already hard-links/);
    expect(readNpmCalls(installNpm.logPath)).toHaveLength(1);

    const status = await runCli(tree, ['--status'], installNpm.env);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout.trim())).toEqual({
      action: 'reuse',
      cacheDir: cacheNodeModulesFor(workRoot),
    });
  }, 30_000);
});
