import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parsePreviewPortPair } from '../../scripts/lib/preview-port.mjs';

/**
 * Behaviour guards for `evidence/plan-634-2048/capture.mjs`'s paired preview
 * port validation (Issue #1962).
 *
 * The capture script starts two preview servers on adjacent ports: After uses
 * `PREVIEW_PORT` and Before uses `PREVIEW_PORT + 1`. It used to validate only
 * the base port and increment by hand, so `PREVIEW_PORT=65535` passed the
 * guard and failed later when the paired port overflowed to 65536, after builds
 * or directory side effects had already started. These tests run the real
 * script as a child process and require the shared pair parser to reject the
 * overflowing pair before any side effect, while accepting `65534`/`65535`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT_PATH = join(ROOT, 'evidence', 'plan-634-2048', 'capture.mjs');
const SCRIPT_SOURCE = readFileSync(SCRIPT_PATH, 'utf8');

/** Every case aborts before a real Vite build, but spawning Node on a busy host can overrun Vitest's 5s default. */
const SPAWN_TIMEOUT_MS = 30_000;

interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run the capture script exactly as a caller would, with optional env. */
function runScript(env: NodeJS.ProcessEnv = {}): RunResult {
  const result = spawnSync(process.execPath, [SCRIPT_PATH], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: SPAWN_TIMEOUT_MS,
    env: { ...process.env, ...env },
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

/** The shared parser owns the 65534 -> 65534/65535 boundary. */
const PLAN634_PORT_PAIR_DESTRUCTURE =
  /const \{\s*port: AFTER_PORT,\s*pairedPort: BEFORE_PORT\s*\} =\s*parsePreviewPortPair\(\s*process\.env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/;

describe('evidence/plan-634-2048 preview port pair guard', () => {
  it(
    'rejects an overflowing PREVIEW_PORT pair before side effects and accepts 65534',
    () => {
      const sandbox = mkdtempSync(join(tmpdir(), 'plan-634-2048-port-guard-'));
      const existingBefore = join(sandbox, 'existing-before');
      mkdirSync(existingBefore);
      const packageJson = '{"name":"plan-634-2048-before","private":true}\n';
      writeFileSync(join(existingBefore, 'package.json'), packageJson);
      try {
        const overflow = runScript({
          PREVIEW_PORT: '65535',
          BEFORE_ROOT: existingBefore,
        });
        expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
        expect(overflow.stderr).toContain('PREVIEW_PORT');
        expect(overflow.stderr).toContain('paired port 65536');
        expect(overflow.stderr).toContain('1..65535');
        expect(overflow.stderr, '配对端口校验必须先于 Before 树准备').not.toContain(
          'Before worktree',
        );
        expect(overflow.stdout, '失败必须发生在构建开始前').not.toContain(
          'building',
        );
        expect(
          existsSync(join(existingBefore, 'node_modules')),
          '端口校验失败时不能改动已存在的 Before 树',
        ).toBe(false);
        expect(
          readFileSync(join(existingBefore, 'package.json'), 'utf8'),
          '端口校验失败时不能改写 Before 树文件',
        ).toBe(packageJson);

        const highestAcceptable = runScript({
          PREVIEW_PORT: '65534',
          BEFORE_ROOT: join(sandbox, 'missing-before'),
        });
        expect(highestAcceptable.status).toBe(1);
        expect(
          highestAcceptable.stderr,
          '65534/65535 必须通过端口校验',
        ).not.toContain('Invalid PREVIEW_PORT');
        // Reaching Before tree preparation proves the 65534/65535 pair passed
        // the port guard; the deliberately missing tree stops before any build.
        expect(highestAcceptable.stderr).toContain('Before worktree');
        expect(
          highestAcceptable.stdout,
          '失败必须发生在构建开始前',
        ).not.toContain('building');
      } finally {
        rmSync(sandbox, { recursive: true, force: true });
      }

      expect(
        parsePreviewPortPair('65534', 4196),
        '共享解析必须把 65534 配对为 65535',
      ).toEqual({ port: 65534, pairedPort: 65535 });

      expect(SCRIPT_SOURCE, '必须复用共享配对端口解析').toMatch(
        PLAN634_PORT_PAIR_DESTRUCTURE,
      );
      expect(SCRIPT_SOURCE, '不能再用单端口解析后手动 +1').not.toContain(
        'parsePreviewPort(',
      );
      expect(SCRIPT_SOURCE).not.toContain('AFTER_PORT + 1');

      // Both ports must keep flowing into the existing port probes and preview
      // starts, with Before on the paired port and After on the base port.
      expect(SCRIPT_SOURCE).toContain('assertPortAvailable(AFTER_PORT');
      expect(SCRIPT_SOURCE).toContain('assertPortAvailable(BEFORE_PORT');
      expect(SCRIPT_SOURCE).toContain('startPreview(beforeRoot, BEFORE_PORT)');
      expect(SCRIPT_SOURCE).toContain('startPreview(REPO_ROOT, AFTER_PORT)');
      expect(SCRIPT_SOURCE).toContain('previewPort: AFTER_PORT,');
      expect(SCRIPT_SOURCE).toContain('beforePort: BEFORE_PORT,');

      // The pair guard must run before creating the evidence directory or any
      // build/preview work.
      const parseAt = SCRIPT_SOURCE.indexOf('parsePreviewPortPair(');
      const mkdirAt = SCRIPT_SOURCE.indexOf('mkdirSync(');
      const prepareAt = SCRIPT_SOURCE.indexOf('prepareBeforeRoot(beforeRoot);');
      const firstBuildAt = SCRIPT_SOURCE.indexOf('buildTree(beforeRoot');
      const firstStartAt = SCRIPT_SOURCE.indexOf(
        'startPreview(beforeRoot, BEFORE_PORT)',
      );
      expect(parseAt, '必须调用配对端口解析器').toBeGreaterThanOrEqual(0);
      expect(parseAt, '端口校验必须先于证据目录创建').toBeLessThan(mkdirAt);
      expect(parseAt, '端口校验必须先于 Before 树准备').toBeLessThan(
        prepareAt,
      );
      expect(parseAt, '端口校验必须先于构建').toBeLessThan(firstBuildAt);
      expect(parseAt, '端口校验必须先于预览启动').toBeLessThan(firstStartAt);
    },
    SPAWN_TIMEOUT_MS,
  );
});
