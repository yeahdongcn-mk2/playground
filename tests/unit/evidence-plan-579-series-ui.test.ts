import { spawnSync as nodeSpawnSync } from 'node:child_process';
import type { SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PLAYWRIGHT_IMAGE_PIN,
  dprForCaptureTarget,
} from '../../scripts/lib/capture-env.mjs';
import { captureTargetLogSlug } from '../../scripts/lib/capture-script-target.mjs';
import {
  parseContainerCaptureArgs,
  readPackageScripts,
  resolveCaptureTargets,
} from '../../scripts/run-container-capture.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_SCRIPT = 'evidence/plan-579-series-ui/capture-series.mjs';
const SCRIPT_PATH = join(ROOT, EVIDENCE_SCRIPT);
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-579-series-ui');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const README = readFileSync(README_PATH, 'utf8');
const CAPTURE_REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPTS = readPackageScripts({ packagePath: join(ROOT, 'package.json') });

/**
 * Declarations of `evidence/plan-579-series-ui/capture-series.mjs`, cached by
 * the exact (target, passthrough) argv.
 *
 * Each miss spawns the real capture script, which imports Playwright from disk,
 * so the cases that resolve a declaration get an explicit 90 s budget while the
 * spawned child gets a 60 s timeout. The child timeout stays below the case
 * budget, so a hung declaration process is killed and reported with the command
 * it ran instead of an opaque "Test timed out".
 */
const PRINT_MODE_TIMEOUT_MS = 60_000;
const SPAWN_CASE_TIMEOUT_MS = 90_000;
/** Two serial capture spawns for the PREVIEW_PORT boundary case. */
const PORT_GUARD_SPAWN_TIMEOUT_MS = 60_000;
const PORT_GUARD_CASE_TIMEOUT_MS = 150_000;
const DECLARATION_CACHE = new Map<string, ReturnType<typeof resolveCaptureTargets>>();

/** Real declaration spawns, so a cached lookup can assert it spawned nothing. */
let declarationSpawns = 0;

/** The entry's `spawnSync` seam, bounded so a stuck child names its command. */
const spawnSyncWithTimeout = ((
  command: string,
  args: readonly string[],
  options: SpawnSyncOptionsWithStringEncoding,
) => {
  declarationSpawns += 1;
  return nodeSpawnSync(command, args, {
    ...options,
    timeout: PRINT_MODE_TIMEOUT_MS,
  });
}) as unknown as typeof nodeSpawnSync;

/** Resolve one declaration at most once per (target, passthrough) pair. */
function declaredCaptureTargets(
  target: string,
  passthrough: readonly string[] = [],
): ReturnType<typeof resolveCaptureTargets> {
  const key = JSON.stringify([target, passthrough]);
  const cached = DECLARATION_CACHE.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const resolved = resolveCaptureTargets(target, [...passthrough], {
    scripts: SCRIPTS,
    repoRoot: ROOT,
    spawnSync: spawnSyncWithTimeout,
  });
  DECLARATION_CACHE.set(key, resolved);
  return resolved;
}

/**
 * One screenshot hash row from the README tables:
 * `| `file.png` | state | viewport | DPR | `sha256` |`.
 */
const HASH_ROW_LINE = /^\|\s*`([^`]+\.png)`\s*\|.*\|\s*`([0-9a-f]{64})`\s*\|\s*$/;
const HASH_ROWS = new RegExp(HASH_ROW_LINE.source, 'gm');

/** The text of one level-2 section, up to the next level-2 heading. */
function section(heading: string): string {
  const start = README.indexOf(heading);
  if (start < 0) {
    throw new Error(`README is missing the section: ${heading}`);
  }
  const end = README.indexOf('\n## ', start + heading.length);
  return README.slice(start, end === -1 ? undefined : end);
}

/**
 * Whether the README still registers a capture target in `package.json`.
 *
 * The removed instruction added a temporary `screenshots:plan-579-series`
 * target to `package.json` and recorded that it was reverted. A plain mention
 * of the entry reading `package.json` scripts is allowed, so only a sentence
 * that also names a screenshots target other than the `screenshots:container`
 * entry counts. Soft line wraps are collapsed first, and both Chinese and
 * English sentence boundaries (including trailing closing punctuation) are
 * honoured so a neighbouring sentence cannot supply the other half of the
 * match. Full stops inside names such as `package.json` are not boundaries.
 */
function mentionsPackageJsonCaptureTarget(text: string): boolean {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[。！？!?])\s*|(?<=[.!?])["'”’)\]`*_]*\s+/)
    .some((sentence) => {
      if (!sentence.includes('package.json')) {
        return false;
      }
      // `screenshots:container` is the documented entry itself, never a target;
      // other names (including a hypothetical `screenshots:container-*`) are.
      return (sentence.match(/screenshots:[a-z0-9-]+/gi) ?? []).some(
        (target) => target.toLowerCase() !== 'screenshots:container',
      );
    });
}

/** The screenshot file → sha256 pairs listed in the README tables. */
function parseReadmeHashes(readme: string): Map<string, string> {
  const hashes = new Map<string, string>();
  for (const match of readme.matchAll(HASH_ROWS)) {
    const file = match[1];
    const hash = match[2];
    if (file === undefined || hash === undefined) {
      continue;
    }
    if (hashes.has(file)) {
      throw new Error(`README repeats the screenshot hash row: ${file}`);
    }
    hashes.set(file, hash);
  }
  return hashes;
}

function sha256(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

/** The committed PNG bytes in the evidence directory, keyed by file name. */
function committedPngHashes(): Map<string, string> {
  const pngs = readdirSync(EVIDENCE_DIR).filter((name) => name.endsWith('.png'));
  return new Map(pngs.map((name) => [name, sha256(join(EVIDENCE_DIR, name))]));
}

/**
 * The README hash tables must cover exactly the committed PNGs and every listed
 * sha256 must match the actual bytes. Parsing and comparison are separate so a
 * tampered table copy can be pushed through the same guard.
 */
function assertReadmeHashesMatch(
  readme: string,
  actualHashes: ReadonlyMap<string, string>,
): void {
  const listed = parseReadmeHashes(readme);
  expect(listed.size, 'README must list 16 screenshot hashes').toBe(16);
  expect([...listed.keys()].sort()).toEqual([...actualHashes.keys()].sort());
  for (const [file, hash] of listed) {
    expect(hash, `README sha256 for ${file}`).toBe(actualHashes.get(file));
  }
}

describe('evidence/plan-579-series-ui container capture target', () => {
  it('accepts the repository-relative evidence script without a screenshots:* target', () => {
    expect(SCRIPTS).not.toHaveProperty('screenshots:plan-579-series');

    expect(
      parseContainerCaptureArgs([EVIDENCE_SCRIPT], {
        scripts: SCRIPTS,
        repoRoot: ROOT,
      }),
    ).toEqual({ target: EVIDENCE_SCRIPT, passthrough: [] });

    // `./` and repeated `/` normalize to the path the entry actually runs.
    expect(
      parseContainerCaptureArgs([`./${EVIDENCE_SCRIPT}`], {
        scripts: SCRIPTS,
        repoRoot: ROOT,
      }),
    ).toEqual({ target: EVIDENCE_SCRIPT, passthrough: [] });
  });

  it(
    'declares desktop + mobile at DPR 1/2 and the script default preview port',
    () => {
      const declaration = declaredCaptureTargets(EVIDENCE_SCRIPT);

      expect(declaration.script).toBe(EVIDENCE_SCRIPT);
      expect(declaration.targets).toEqual(['desktop', 'mobile']);
      expect(declaration.targets.map((target) => dprForCaptureTarget(target))).toEqual([
        1, 2,
      ]);
      expect(declaration.previewPort).toBe(4195);
    },
    SPAWN_CASE_TIMEOUT_MS,
  );

  it(
    'keeps that declaration for evidence-mode passthrough arguments',
    () => {
      const declaration = declaredCaptureTargets(EVIDENCE_SCRIPT, ['--before']);

      expect(declaration.targets).toEqual(['desktop', 'mobile']);
      expect(declaration.previewPort).toBe(4195);

      // An identical (target, passthrough) lookup reuses the cached declaration.
      const spawnsBefore = declarationSpawns;
      expect(declaredCaptureTargets(EVIDENCE_SCRIPT, ['--before'])).toBe(declaration);
      expect(declarationSpawns).toBe(spawnsBefore);
    },
    SPAWN_CASE_TIMEOUT_MS,
  );
});

describe('evidence/plan-579-series-ui README uses the container entry', () => {
  it('documents the entry command for the capture and keeps the baseline setup', () => {
    const reproduction = section('## 复现');

    expect(reproduction).toContain(
      `npm run screenshots:container -- ${EVIDENCE_SCRIPT}`,
    );
    expect(reproduction).toContain('git archive dd80f3e7');
    expect(reproduction).toContain('npm run deps:worktree');
    // The capture is never documented as a host `node <script>` run.
    expect(README).not.toMatch(
      /(?:^|\s)node evidence\/plan-579-series-ui\/capture-series\.mjs/,
    );
  });

  it('records the recapture image digest and the container log path', () => {
    const environment = section('## 采集环境');

    expect(environment).toContain(PLAYWRIGHT_IMAGE_PIN.digest);
    expect(environment).toContain(
      `test-results/capture-container/${captureTargetLogSlug(EVIDENCE_SCRIPT)}-`,
    );
    expect(environment).toContain('capture-env: source=container');
  });

  it('no longer instructs adding a package.json capture target', () => {
    expect(mentionsPackageJsonCaptureTarget(README)).toBe(false);
    expect(README).not.toContain('screenshots:plan-579-series');
    expect(README).not.toContain('撤销');

    // Both helper directions are pinned here: restoring the removed
    // instruction must fail, while a normal mention of the entry reading
    // `package.json` scripts (including the `screenshots:container` command)
    // must pass. `screenshots:*` is a placeholder, not a captured target, and
    // Chinese / English sentence boundaries plus the exact entry exclusion are
    // pinned so the match cannot leak across sentences or drop real targets.
    for (const [label, text, expected] of [
      [
        'removed instruction',
        '按评审要求，本子任务不改 `package.json` 与共享的 `tests/unit/capture-targets.test.ts`，因此脚本最终放在本目录（`capture-series.mjs`），当时的临时 `screenshots:plan-579-series` target 与契约测试登记已撤销；移动位置只改了导入路径与 `SCRIPT_NAME`，采样逻辑未变。',
        true,
      ],
      [
        'entry reads package.json scripts',
        '入口读取 `package.json` 的 `scripts`，再执行 `npm run screenshots:container -- <target>`。',
        false,
      ],
      [
        'screenshots:* placeholder',
        '入口读取 `package.json` 的 `scripts`，不依赖 `screenshots:*` target。',
        false,
      ],
      [
        'English sentence boundary',
        'The entry reads scripts from package.json. The capture target is screenshots:snake.',
        false,
      ],
      [
        'Chinese sentence boundary',
        '本子任务不改 `package.json`。临时 `screenshots:plan-579-series` target 已撤销。',
        false,
      ],
      [
        'closing punctuation before the next sentence',
        'Do not change `package.json`.** The capture target is `screenshots:snake`.',
        false,
      ],
      [
        'another screenshots target next to the entry',
        '`package.json` 的 scripts 同时声明 `screenshots:container` 与 `screenshots:container-web`。',
        true,
      ],
    ] as const) {
      expect(mentionsPackageJsonCaptureTarget(text), label).toBe(expected);
    }
  });
});

describe('evidence/plan-579-series-ui README hash tables', () => {
  it('lists the sha256 of all 16 committed PNGs and matches the capture report rows', () => {
    const actualHashes = committedPngHashes();
    expect(actualHashes.size).toBe(16);

    const report = JSON.parse(readFileSync(CAPTURE_REPORT_PATH, 'utf8')) as {
      rows: Array<{ file: string }>;
    };
    expect(report.rows.map((row) => row.file).sort()).toEqual(
      [...actualHashes.keys()].sort(),
    );

    assertReadmeHashesMatch(README, actualHashes);
    // The report is recaptured with the PNGs, so pin its bytes too.
    expect(README).toContain(sha256(CAPTURE_REPORT_PATH));
  });

  it('fails when a README hash row is tampered with or dropped', () => {
    const actualHashes = committedPngHashes();

    const tamperedHash = README.replace(
      /`([0-9a-f]{64})`/,
      `\`${'0'.repeat(64)}\``,
    );
    expect(tamperedHash).not.toBe(README);
    expect(() => assertReadmeHashesMatch(tamperedHash, actualHashes)).toThrow();

    const lines = README.split('\n');
    const firstRow = lines.findIndex((line) => HASH_ROW_LINE.test(line));
    expect(firstRow).toBeGreaterThan(-1);
    lines.splice(firstRow, 1);
    expect(() => assertReadmeHashesMatch(lines.join('\n'), actualHashes)).toThrow();
  });
});

describe('evidence/plan-579-series-ui README records deterministic recapture', () => {
  it('documents the frozen clock, 0:30 / 10:00 and two identical recaptures', () => {
    const determinism = section('### 本次重采与已提交 PNG 的逐字节差异');

    expect(determinism).toContain('1_700_000_000_000');
    expect(determinism).toContain('Date.now');
    expect(determinism).toContain('mountOnlineRoom');
    expect(determinism).toContain('deadlineAt');
    expect(determinism).toContain('matchDeadlineAt');
    expect(determinism).toContain('0:30');
    expect(determinism).toContain('10:00');
    expect(determinism).toContain('1440×1000');
    expect(determinism).toContain('390×844');
    expect(determinism).toContain('16 张');
    expect(determinism).toContain('连续两次');
    expect(determinism).toContain('逐字节一致');

    // The retired wall-clock conclusions must not come back.
    expect(README).not.toContain('16 张 PNG 中 15 张与已提交字节一致');
    expect(README).not.toContain('本次重采证明入口与固定环境可复现其余 15 张');
    expect(README).not.toContain(
      '6d4d39363f2b374aefd9053673ed62f6ba926d597e47e8c38843aa4a33c8cf36',
    );
  });

  it('records the recapture date, HEAD and the two container logs', () => {
    const environment = section('## 采集环境');

    expect(environment).toContain('2026-12-05');
    expect(environment).toContain('ee509906');

    const logs =
      environment.match(
        /test-results\/capture-container\/evidence-plan-579-series-ui-capture-series\.mjs-[^`\s]+\.log/g,
      ) ?? [];
    expect(new Set(logs).size, 'two distinct recapture logs').toBe(2);
  });
});

/** The entry's `spawnSync` seam for the real capture script, with an env. */
function runCaptureScript(env: NodeJS.ProcessEnv) {
  const result = nodeSpawnSync(process.execPath, [SCRIPT_PATH], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: PORT_GUARD_SPAWN_TIMEOUT_MS,
    env: { ...process.env, PREVIEW_PORT: '', ...env },
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

describe('evidence/plan-579-series-ui preview port pair guard', () => {
  it(
    'rejects an overflowing PREVIEW_PORT pair before any side effect and accepts 65534',
    () => {
      const temp = mkdtempSync(join(tmpdir(), 'plan-579-port-guard-'));
      try {
        const missingBefore = join(temp, 'before');
        const existingBefore = join(temp, 'existing-before');
        mkdirSync(existingBefore);
        writeFileSync(
          join(existingBefore, 'package.json'),
          '{"name":"plan-579-before-fixture"}\n',
        );

        const overflow = runCaptureScript({
          PREVIEW_PORT: '65535',
          BEFORE_ROOT: existingBefore,
        });
        expect(overflow.status, 'PREVIEW_PORT=65535 必须非零退出').toBe(1);
        expect(overflow.stderr).toContain('PREVIEW_PORT');
        expect(overflow.stderr).toContain('1..65535');
        expect(overflow.stderr).toContain('paired port 65536');
        expect(overflow.stderr, '端口校验必须先于产品树准备').not.toContain(
          'Before worktree',
        );
        expect(
          overflow.stdout,
          '失败必须发生在预览启动前',
        ).not.toContain('Captured');
        expect(
          existsSync(
            join(existingBefore, 'evidence', 'plan-579-series-ui', 'harness.html'),
          ),
          '端口校验失败时不能改动已存在的 Before 树',
        ).toBe(false);
        expect(existsSync(join(existingBefore, 'node_modules'))).toBe(false);
        expect(
          readFileSync(join(existingBefore, 'package.json'), 'utf8'),
          '端口校验失败时不能改写 Before 树文件',
        ).toBe('{"name":"plan-579-before-fixture"}\n');

        const highestAcceptable = runCaptureScript({
          PREVIEW_PORT: '65534',
          BEFORE_ROOT: missingBefore,
        });
        expect(highestAcceptable.status).toBe(1);
        expect(highestAcceptable.stderr).not.toContain('Invalid PREVIEW_PORT');
        // Reaching tree preparation proves the 65534/65535 pair passed the
        // port guard; the deliberately missing tree stops before any preview.
        expect(
          highestAcceptable.stderr,
          '65534/65535 必须通过端口校验',
        ).toContain('Before worktree');
        expect(highestAcceptable.stdout).not.toContain('Captured');
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }

      const source = readFileSync(SCRIPT_PATH, 'utf8');
      expect(source, '必须复用共享配对端口解析').toMatch(
        /const \{\s*port: AFTER_PORT,\s*pairedPort: BEFORE_PORT\s*\} =\s*parsePreviewPortPair\(\s*process\.env\.PREVIEW_PORT,\s*DEFAULT_PREVIEW_PORT,?\s*\);/,
      );
      expect(source, '不能再用单端口解析后手动 +1').not.toContain(
        'parsePreviewPort(',
      );
      expect(source).not.toContain('AFTER_PORT + 1');
      expect(source).toContain('previewPort: AFTER_PORT,');
      expect(source).toContain('beforePort: BEFORE_PORT,');

      // The guard must run before preparing or starting either dev server.
      const parseAt = source.indexOf('parsePreviewPortPair(');
      const prepareAt = source.indexOf('prepareBeforeRoot(beforeRoot)');
      const beforeStartAt = source.indexOf(
        'startDevServer(beforeRoot, BEFORE_PORT)',
      );
      const afterStartAt = source.indexOf(
        'startDevServer(REPO_ROOT, AFTER_PORT)',
      );
      expect(parseAt).toBeGreaterThanOrEqual(0);
      expect(prepareAt).toBeGreaterThan(parseAt);
      expect(beforeStartAt).toBeGreaterThan(prepareAt);
      expect(afterStartAt).toBeGreaterThan(beforeStartAt);
    },
    PORT_GUARD_CASE_TIMEOUT_MS,
  );
});
