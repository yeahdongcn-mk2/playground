import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

/**
 * Guard for the #1141 lobby-tail evidence capture's archive handling.
 *
 * `evidence/plan-1141-hub/capture.mjs` builds two pinned product trees on the
 * host and captures them inside the fixed Playwright container. This suite
 * locks the two behaviours the clean-worktree recapture depends on:
 *
 * - `expandArchive` must not buffer a ~137 MB `git archive` in an
 *   `execFileSync` pipe (the old default 1 MiB `maxBuffer` failed with ENOBUFS
 *   and was swallowed, leaving only a "missing tree" error). The archive is
 *   either streamed to a temporary tar and extracted in place, or read with an
 *   explicit `maxBuffer` of at least the recorded archive size.
 * - The host-side `--print-capture-targets` declaration preflight expands both
 *   missing trees only for a real capture that names `--after-commit`, so a
 *   plain declaration query never materialises the two product trees.
 *
 * It is a source/text/argument-guard suite: no browser, Vite or container is
 * started, and the only spawns stop at the script's argument / pin preflight
 * before any build. The commit-less bytes of the four delivered PNGs stay
 * guarded by the `evidence/plan-1141-hub regression` block in
 * `tests/unit/evidence-plan-1141-about.test.ts`; this suite checks that guard is
 * still present.
 */

// The guard spawns the capture script's pin preflight; bound the case so a
// stuck guard names the failure instead of hanging under a loaded host.
vi.setConfig({ testTimeout: 90_000 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1141-hub';
const SCRIPT_PATH = join(ROOT, EVIDENCE_RELATIVE, 'capture.mjs');
const README_PATH = join(ROOT, EVIDENCE_RELATIVE, 'README.md');
const ABOUT_GUARD_PATH = join(
  ROOT,
  'tests',
  'unit',
  'evidence-plan-1141-about.test.ts',
);

const SCRIPT_NAME = 'evidence/plan-1141-hub/capture.mjs';
const BEFORE_COMMIT = '7e3398631f3f5b58d0c909cd5cc618dd7f4d83bf';
const AFTER_COMMIT = 'e1a5e66550eaa049c1a5c70a12b214010601aca1';
/** Historical PR-branch commit with the same product tree, not a reproduction pin. */
const HISTORICAL_AFTER_COMMIT = '9a95ce701b4464e49541040f03e4738663ee1f5f';
const PREVIEW_PORT = 4370;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;
const CAPTURE_COMMIT_ARG = `--after-commit ${AFTER_COMMIT}`;
// The two pinned `git archive` trees are 137,134,080 bytes each, far above
// Node's 1 MiB execFileSync default maxBuffer.
const PINNED_ARCHIVE_BYTES = 137_134_080;

const HUB_SHOTS = [
  {
    file: 'before-tail-1440x1000.png',
    sha256:
      '7849697a9d2b89b2215083ac042d4af04139847b6704c577261fb2f3af63984f',
  },
  {
    file: 'after-tail-1440x1000.png',
    sha256:
      'c26944bbc0e8dd1fc242a62da12c897ca867f4f31b46362ee41fa793eabd9570',
  },
  {
    file: 'before-tail-320x640.png',
    sha256:
      '14bac755fbccc3bfc5bfb8aa0acc56db611d8d5901d689548abb03732bb12b24',
  },
  {
    file: 'after-tail-320x640.png',
    sha256:
      'c30138d4ef2895e6ace0105d2c73a9cb7bfc0604ece6d12a258b2dffa92ccf59',
  },
] as const;

/** The `## 复采命令` section, up to the next level-2 heading. */
function reproSection(readme: string): string {
  const heading = '## 复采命令';
  const start = readme.indexOf(heading);
  expect(start, 'README 必须有复采命令段').toBeGreaterThanOrEqual(0);
  const end = readme.indexOf('\n## ', start + heading.length);
  return readme.slice(start, end === -1 ? undefined : end);
}

/**
 * Slice one top-level function declaration out of the capture source.
 *
 * Every assertion about a helper is made on its own body so a grep cannot pass
 * by finding the same call in a different function. The end marker is a
 * column-0 `}`, which is where the top-level declarations in `capture.mjs`
 * close.
 */
function functionBody(source: string, header: string): string {
  const start = source.indexOf(header);
  expect(start, `capture.mjs 缺少 ${header}`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf('\n}', start);
  expect(end, `${header} 缺少函数结束`).toBeGreaterThan(start);
  return source.slice(start, end + 2);
}

describe('evidence/plan-1141-hub archive expansion', () => {
  const script = readFileSync(SCRIPT_PATH, 'utf8');
  const expandBody = functionBody(script, 'function expandArchive(');
  const prepareBody = functionBody(script, 'function prepareTreeIfMissing(');

  it('does not rely on the default 1 MiB execFileSync maxBuffer', () => {
    const buffersGitArchiveInMemory =
      /execFileSync\(\s*'git'\s*,\s*\[\s*'archive'\s*,\s*commit\s*\]/.test(
        expandBody,
      );
    const writesTemporaryTar =
      expandBody.includes(
        "['archive', '--format=tar', `--output=${archivePath}`, commit]",
      ) &&
      expandBody.includes('`.plan-1141-hub-${process.pid}.tar`') &&
      expandBody.includes('spawnSync(') &&
      expandBody.includes('finally');
    const maxBufferMatch = /maxBuffer\s*:\s*([\d_]+)/.exec(expandBody);
    const maxBuffer =
      maxBufferMatch?.[1] === undefined
        ? 0
        : Number(maxBufferMatch[1].replaceAll('_', ''));

    expect(
      writesTemporaryTar || maxBuffer >= PINNED_ARCHIVE_BYTES,
      'expandArchive 必须写临时 tar 解包，或显式设置不小于 ' +
        `${PINNED_ARCHIVE_BYTES} 字节的 maxBuffer；不能依赖默认 1 MiB`,
    ).toBe(true);

    if (writesTemporaryTar) {
      expect(
        buffersGitArchiveInMemory,
        '写临时 tar 的实现不能同时把 git archive 缓冲进 execFileSync',
      ).toBe(false);
      expect(
        expandBody,
        'expandArchive 必须解包同一个临时 tar 并以其退出码为准',
      ).toContain("spawnSync('tar', ['-xf', archivePath, '-C', root]");
      expect(expandBody).toContain('return extracted.status === 0;');
      expect(
        expandBody,
        '临时 tar 必须在 finally 中删除',
      ).toMatch(/finally\s*\{[\s\S]*?unlinkSync\(archivePath\)/);
    }
  });

  it('expands both pinned trees only during a real capture preflight', () => {
    expect(script).toContain(
      "const AFTER_COMMIT_PREFETCH = parseFlagValue(ARGS, '--after-commit');",
    );

    const preflightStart = script.indexOf(
      'if (isPrintCaptureTargetsRequested(ARGS)) {',
    );
    expect(preflightStart, 'capture.mjs 缺少声明预检分支').toBeGreaterThanOrEqual(
      0,
    );
    const preflight = script.slice(
      preflightStart,
      script.indexOf('\n}', preflightStart) + 2,
    );
    expect(preflight).toContain('if (AFTER_COMMIT_PREFETCH !== null) {');
    expect(preflight).toContain('assertPinnedAfterCommit(AFTER_COMMIT_PREFETCH);');
    expect(
      preflight.indexOf('assertPinnedAfterCommit(AFTER_COMMIT_PREFETCH);'),
      '预检必须先校验 after-commit 再展开树',
    ).toBeLessThan(
      preflight.indexOf('prepareTreeIfMissing(BEFORE_COMMIT'),
    );
    expect(preflight).toContain(
      'prepareTreeIfMissing(BEFORE_COMMIT, join(REPO_ROOT, BEFORE_ROOT));',
    );
    expect(preflight).toContain(
      'prepareTreeIfMissing(PINNED_AFTER_COMMIT, join(REPO_ROOT, AFTER_ROOT));',
    );
    expect(
      preflight.indexOf('prepareTreeIfMissing(BEFORE_COMMIT'),
      '预检必须展开 Before 树',
    ).toBeLessThan(preflight.indexOf('prepareTreeIfMissing(PINNED_AFTER_COMMIT'));
    expect(
      preflight.indexOf('prepareTreeIfMissing(PINNED_AFTER_COMMIT'),
      '展开完两棵树后才打印声明',
    ).toBeLessThan(preflight.indexOf('printCaptureTargets('));

    expect(
      prepareBody,
      'prepareTreeIfMissing 必须在缺 package.json 时调用 expandArchive',
    ).toContain('existsSync(join(root, \'package.json\'))');
    expect(prepareBody).toContain('expandArchive(commit, root)');
    expect(prepareBody).toContain(
      'is missing and "git archive ${commit}" failed.',
    );
    expect(script).not.toMatch(/git\s+rev-parse\s+HEAD/);
  });

  it('loads Playwright only for the actual capture, after the preflight', () => {
    expect(script).not.toMatch(/^import \{ chromium \} from '@playwright\/test';/m);
    const runBody = functionBody(script, 'async function run()');
    expect(runBody).toContain("const { chromium } = await import('@playwright/test');");
    expect(runBody).toContain('browser = await chromium.launch();');
  });

  it('rejects a non-pinned After commit before any build', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--after-commit', '0'.repeat(40)],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain(
      `--after-commit must equal the pinned After commit ${AFTER_COMMIT}`,
    );
  });

  it('rejects a non-pinned After commit inside the declaration preflight too', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--after-commit', '0'.repeat(40), '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain(
      `--after-commit must equal the pinned After commit ${AFTER_COMMIT}`,
    );
  });

  it('declares the desktop target and default preview port to the container entry', () => {
    const result = spawnSync(
      process.execPath,
      [SCRIPT_PATH, '--print-capture-targets'],
      { cwd: ROOT, encoding: 'utf8', timeout: 60_000 },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    });
  });
});

describe('evidence/plan-1141-hub README recapture guide', () => {
  const readme = readFileSync(README_PATH, 'utf8');

  it('makes the host preflight auto-expand the default path', () => {
    expect(readme).toContain(CAPTURE_COMMAND);
    expect(readme).toContain(CAPTURE_COMMIT_ARG);
    expect(readme).toContain('--print-capture-targets');
    expect(readme).toContain('声明预检');
    expect(readme).toContain('git archive --format=tar --output=');
    expect(readme).toContain('自动展开');
    expect(readme).toContain('可以直接从干净工作树运行');
    expect(readme).toContain('纯 `--print-capture-targets` 声明查询');
    expect(readme).toContain('不会材料化这两棵产品树');
  });

  it('does not require manual mkdir / git archive before the recapture command', () => {
    const repro = reproSection(readme);
    const commandIndex = repro.indexOf(CAPTURE_COMMAND);
    expect(commandIndex, 'README 必须记录容器复采命令').toBeGreaterThanOrEqual(0);
    const commitArgIndex = repro.indexOf(CAPTURE_COMMIT_ARG);
    expect(commitArgIndex, '复采命令缺少 --after-commit').toBeGreaterThan(
      commandIndex,
    );

    const depsIndex = repro.indexOf('npm run deps:worktree');
    expect(depsIndex, '复采命令缺少 npm run deps:worktree').toBeGreaterThanOrEqual(
      0,
    );
    expect(depsIndex).toBeLessThan(commandIndex);

    for (const manual of [
      'mkdir -p .plan/plan-1141-hub-before .plan/plan-1141-hub-after',
      `git archive ${BEFORE_COMMIT} | tar -x -C`,
      `git archive ${AFTER_COMMIT} | tar -x -C`,
    ]) {
      const index = repro.indexOf(manual);
      if (index !== -1) {
        expect(
          index,
          `手工展开 ${manual} 只能作为命令之后的离线 fallback`,
        ).toBeGreaterThan(commandIndex);
      }
    }
  });

  it('pins every README reproduction commit to origin/main', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit).sort()).toEqual(
      [BEFORE_COMMIT, AFTER_COMMIT].sort(),
    );
    assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(readme).not.toContain(`--after-commit ${HISTORICAL_AFTER_COMMIT}`);
  });

  it('records the main-reachable After commit in capture-report.json', () => {
    const report = JSON.parse(
      readFileSync(join(ROOT, EVIDENCE_RELATIVE, 'capture-report.json'), 'utf8'),
    ) as { afterCommit?: string; beforeCommit?: string };
    expect(report.beforeCommit).toBe(BEFORE_COMMIT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
  });

  it('keeps the pinned commits, 4 PNG sizes and sha256 rows unchanged', () => {
    expect(readme).toContain(BEFORE_COMMIT);
    expect(readme).toContain(AFTER_COMMIT);
    for (const shot of HUB_SHOTS) {
      expect(readme, `README 缺少 ${shot.file} 的 sha256 行`).toContain(
        shot.sha256,
      );
    }
    expect(readme).toContain('1440×1000');
    expect(readme).toContain('320×640');
  });
});

describe('evidence/plan-1141-hub existing PNG guard', () => {
  it('is still covered by the about suite hub regression block', () => {
    const guard = readFileSync(ABOUT_GUARD_PATH, 'utf8');
    expect(guard).toContain("describe('evidence/plan-1141-hub regression'");
    expect(guard).toContain('evidence/plan-1141-hub');
    for (const shot of HUB_SHOTS) {
      expect(guard, `about 套件缺少 ${shot.file} 的 sha256 守卫`).toContain(
        shot.sha256,
      );
    }
  });
});
