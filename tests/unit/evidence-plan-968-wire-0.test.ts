import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractAllEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import {
  assertProductTree,
  computeProductTreeDigest,
  readProductTreeManifest,
} from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Parameter contract and provenance guards for
 * `evidence/plan-968-wire-0/capture.mjs`.
 *
 * The capture script used to read `--after-commit` with a local `flagValue`
 * helper that only understood the space-separated form, so
 * `--after-commit=<sha>` was silently ignored and the run fell back to the
 * `.plan/plan-968-wire-after-commit` marker. Issue #997 moved every capture
 * script onto the shared `parseCommitFlagValue`; these cases pin that wiring for
 * the #968-wire lane.
 *
 * The child processes below abort during argument parsing or in the
 * `--print-capture-targets` branch, both of which happen before the Before tree
 * is prepared or a Vite build starts. They never need Docker, git or a browser.
 * The provenance cases read the committed manifest, README and report and,
 * when a full clone is available, re-extract the pinned product trees. They
 * never launch a browser, build or capture container.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-968-wire-0';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_NAME = 'evidence/plan-968-wire-0/capture.mjs';
const DEFAULT_PREVIEW_PORT = 4340;
const AFTER_MANIFEST_PATH = join(EVIDENCE_DIR, 'after-product-tree.json');

const PINNED_BASELINE_COMMIT = 'e876509bee11f32f018b1905e4f96d491442e4eb';
const PINNED_BASELINE_SHORT = 'e876509b';
const PINNED_AFTER_COMMIT = '3e744abce1ae6fc32ae646eec4501aa8454a74e1';
const PINNED_AFTER_SHORT = '3e744abc';
/** Historical PR branch commit; same product tree, never a reproduction pin. */
const HISTORICAL_AFTER_COMMIT = '5dc93b9b5fb152055ad382127be7b318c9da66e6';
const HISTORICAL_AFTER_SHORT = '5dc93b9b';
const AFTER_PRODUCT_TREE_SHA256 =
  '114562bb9531b4ac9fc7b993a08855edceb85de7f7b1aa208c6794b7dcfaaa20';
const PRODUCT_FILE_COUNT = 136;
const PNG_SIGNATURE = '89504e470d0a1a0a';

const EXPECTED_PNGS = [
  {
    file: 'before-achievements-1440x1000.png',
    phase: 'before',
    width: 1440,
    height: 1000,
    sha256: '6c64478f5fea33b0f33c7110a1e3409cf95df26948a36437d0ebc176309b1778',
  },
  {
    file: 'before-achievements-320x640.png',
    phase: 'before',
    width: 320,
    height: 640,
    sha256: '6d9f826a6299f6cbd654c2c284924106954ec5bbad39d851dfda6166fa2238c1',
  },
  {
    file: 'after-achievements-1440x1000.png',
    phase: 'after',
    width: 1440,
    height: 1000,
    sha256: 'b34e346b931829923f97ee34c914a839daad6f7bb8326cadc469763276ece8f8',
  },
  {
    file: 'after-achievements-320x640.png',
    phase: 'after',
    width: 320,
    height: 640,
    sha256: '504114644d65c7adacb611131e596fb87dc330917edfc4bda4ab10cb0979c784',
  },
] as const;

/** Any syntactically valid 40-character lower-case sha fixture. */
const AFTER_COMMIT = '0123456789abcdef0123456789abcdef01234567';

interface CaptureReportRow {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly source: string;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
}

interface CaptureReport {
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly captureCommand: string;
  readonly provenance: {
    readonly after: {
      readonly commit: string;
      readonly productTreeSha256: string;
      readonly fileCount: number;
      readonly manifest: string;
    };
  };
  readonly rows: readonly CaptureReportRow[];
}

const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;

const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };

function gitSucceeds(args: readonly string[]): boolean {
  return (
    spawnSync('git', [...args], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

/** True when `git archive` can expand the commit without a lazy fetch. */
function archiveIsLocal(commit: string): boolean {
  if (!gitSucceeds(['cat-file', '-e', `${commit}^{commit}`])) {
    return false;
  }
  return (
    spawnSync('git', ['archive', '--format=tar', commit], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

/**
 * Archive parity needs both pinned commits to be proven reachable from
 * `origin/main`, their objects present and `git archive` able to expand them
 * without a lazy fetch. Unknown verdicts (shallow clone, missing ref or
 * object) skip this check instead of failing on history the checkout cannot
 * inspect; a real unreachable pin is reported by the reachability guard below.
 */
const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  [PINNED_BASELINE_COMMIT, PINNED_AFTER_COMMIT].every(
    (commit) =>
      checkEvidenceReproPin(commit, { root: ROOT }).status === 'reachable' &&
      archiveIsLocal(commit),
  );

/**
 * The historical PR branch commit is not on `origin/main`, so a fresh clone
 * usually lacks it. When its object is present, the suite proves the squash
 * merge has the same product tree.
 */
const HISTORICAL_ARCHIVE_AVAILABLE =
  process.platform !== 'win32' && archiveIsLocal(HISTORICAL_AFTER_COMMIT);

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

function extractArchive(commit: string): string {
  const root = mkdtempSync(
    join(tmpdir(), `plan-968-${commit.slice(0, 8)}-archive-`),
  );
  const extracted = spawnSync(
    'sh',
    ['-c', `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 120_000,
      env: GIT_ENV,
    },
  );
  expect(
    extracted.status,
    `git archive ${commit} failed: ${extracted.stderr ?? ''}`,
  ).toBe(0);
  return root;
}

/**
 * Per-spawn timeout for `runCaptureScript` children, each of which imports the
 * capture script (and Playwright) from disk. It stays below the explicit
 * Vitest budget so a hung child is killed and reported with its own error
 * instead of an opaque "Test timed out".
 */
const CAPTURE_SCRIPT_TIMEOUT_MS = 30_000;

/**
 * Budget for the declaration case, which starts eight real Node children
 * serially through `runCaptureScript`: the declaration, both accepted
 * `--after-commit` spellings, both malformed spellings, the empty value, the
 * bare flag and the swallowed declaration flag. The `for` loop over
 * `[space, equals]` only reuses results and starts no child, so the real worst
 * case is 8 × 30 s = 240 s (Issue #2025's table counted 9 × 30 s = 270 s).
 * The explicit Vitest budget adds 60 s of concurrent-load headroom and stays
 * above both the 270 s issue floor and the per-spawn timeout.
 */
const SPAWN_CASE_SERIAL_SPAWNS = 8;
const SPAWN_CASE_MINIMUM_TIMEOUT_MS =
  SPAWN_CASE_SERIAL_SPAWNS * CAPTURE_SCRIPT_TIMEOUT_MS;
const SPAWN_CASE_HEADROOM_MS = 60_000;
const ISSUE_2025_BUDGET_FLOOR_MS = 270_000;
const SPAWN_CASE_TIMEOUT_MS = Math.max(
  SPAWN_CASE_MINIMUM_TIMEOUT_MS + SPAWN_CASE_HEADROOM_MS,
  ISSUE_2025_BUDGET_FLOOR_MS,
);

interface ScriptResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Real `runCaptureScript` children started so far, across all cases. */
let captureScriptSpawns = 0;

function runCaptureScript(args: readonly string[]): ScriptResult {
  captureScriptSpawns += 1;
  const result = spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: CAPTURE_SCRIPT_TIMEOUT_MS,
    // Every case must abort in argument parsing or the declaration branch.
    // Point both prepared-tree roots at a regular file so a parsing regression
    // fails immediately instead of preparing real trees, running two Vite
    // builds and overwriting the committed evidence.
    env: {
      ...process.env,
      BEFORE_ROOT: join(ROOT, 'package.json'),
      AFTER_ROOT: join(ROOT, 'package.json'),
      PREVIEW_PORT: '',
    },
  });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

describe('evidence/plan-968-wire-0 capture flag parsing', () => {
  it('accepts both --after-commit forms and rejects bad values before printing or building', () => {
    // The explicit Vitest budget must cover this case's serial real spawns in
    // the worst case, keep headroom under load, stay above the per-spawn
    // timeout and never drop below the Issue #2025 floor.
    expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThanOrEqual(
      SPAWN_CASE_MINIMUM_TIMEOUT_MS,
    );
    expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThan(
      SPAWN_CASE_MINIMUM_TIMEOUT_MS,
    );
    expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThanOrEqual(
      ISSUE_2025_BUDGET_FLOOR_MS,
    );
    expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThan(
      CAPTURE_SCRIPT_TIMEOUT_MS,
    );
    expect(SPAWN_CASE_HEADROOM_MS).toBeGreaterThan(0);
    const spawnsBefore = captureScriptSpawns;

    // The shared parser resolves both spellings to the same value.
    expect(parseCommitFlagValue(['--after-commit', AFTER_COMMIT])).toBe(
      AFTER_COMMIT,
    );
    expect(parseCommitFlagValue([`--after-commit=${AFTER_COMMIT}`])).toBe(
      AFTER_COMMIT,
    );

    // `--print-capture-targets` exits before the After tree is prepared, so the
    // real script can compare the two accepted forms without a build. It also
    // proves the marker fallback was not broken: an absent flag still exits 0.
    const declaration = runCaptureScript(['--print-capture-targets']);
    expect(declaration.status, '--print-capture-targets 必须正常退出').toBe(0);
    expect(declaration.stderr).toBe('');
    expect(JSON.parse(declaration.stdout)).toEqual({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: DEFAULT_PREVIEW_PORT,
    });
    expect(declaration.stdout, '声明模式不应触发构建').not.toContain('building');

    const space = runCaptureScript([
      '--after-commit',
      AFTER_COMMIT,
      '--print-capture-targets',
    ]);
    const equals = runCaptureScript([
      `--after-commit=${AFTER_COMMIT}`,
      '--print-capture-targets',
    ]);
    expect(space.status, '空格形式应被接受').toBe(0);
    expect(equals.status, '等号形式应被接受').toBe(0);
    expect(equals.stdout, '两种取值形式必须等价').toBe(space.stdout);
    expect(space.stdout).toContain(SCRIPT_NAME);
    for (const result of [space, equals]) {
      expect(result.stdout, '合法提交不应触发构建').not.toContain('building');
    }

    // Both spellings reject a malformed sha before the declaration prints.
    const malformedEquals = runCaptureScript([
      '--after-commit=not-a-sha',
      '--print-capture-targets',
    ]);
    expect(malformedEquals.status, '非法等号值必须非零退出').toBe(1);
    expect(malformedEquals.stderr).toContain('40-character lowercase sha');
    expect(
      malformedEquals.stdout,
      '解析失败时不能打印目标声明',
    ).not.toContain('"script"');
    expect(malformedEquals.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );

    const malformedSpace = runCaptureScript([
      '--after-commit',
      'not-a-sha',
      '--print-capture-targets',
    ]);
    expect(malformedSpace.status, '非法空格值必须非零退出').toBe(1);
    expect(malformedSpace.stderr).toContain('40-character lowercase sha');
    expect(
      malformedSpace.stdout,
      '解析失败时不能打印目标声明',
    ).not.toContain('"script"');
    expect(malformedSpace.stdout, '失败必须发生在构建开始前').not.toContain(
      'building',
    );

    const empty = runCaptureScript([
      '--after-commit=',
      '--print-capture-targets',
    ]);
    expect(empty.status, '空等号值必须非零退出').toBe(1);
    expect(empty.stderr).toContain('must not be empty');
    expect(empty.stdout, '解析失败时不能打印目标声明').not.toContain('"script"');
    expect(empty.stdout, '失败必须发生在构建开始前').not.toContain('building');

    const bare = runCaptureScript(['--after-commit']);
    expect(bare.status, '只给 --after-commit 必须非零退出').toBe(1);
    expect(bare.stderr).toContain('needs a value');
    expect(bare.stdout, '失败必须发生在构建开始前').not.toContain('building');

    // The declaration flag is an option, never the value of a flag before it.
    const swallowedPrintFlag = runCaptureScript([
      '--after-commit',
      '--print-capture-targets',
    ]);
    expect(
      swallowedPrintFlag.status,
      '不能把 --print-capture-targets 当成值',
    ).toBe(1);
    expect(swallowedPrintFlag.stderr).toContain('followed by the option');
    expect(
      swallowedPrintFlag.stdout,
      '解析失败时不能打印目标声明',
    ).not.toContain('"script"');
    expect(
      swallowedPrintFlag.stdout,
      '失败必须发生在构建开始前',
    ).not.toContain('building');

    // Pin the runtime start count the budget above is derived from, including
    // the loop that reuses results without spawning.
    expect(captureScriptSpawns - spawnsBefore).toBe(SPAWN_CASE_SERIAL_SPAWNS);
  }, SPAWN_CASE_TIMEOUT_MS);

  it('routes --after-commit through the shared parser and keeps the marker fallback', () => {
    const script = readFileSync(SCRIPT_PATH, 'utf8');

    // The local helper would silently ignore the equals form again.
    expect(script).toContain(
      "import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs'",
    );
    expect(script).not.toMatch(/function\s+flagValue\b/);
    expect(script).not.toContain("flagValue('--after-commit')");
    expect(script).not.toContain("indexOf('--after-commit')");

    // The one assignment must be the shared parser's result; a validation-only
    // call plus a second ad-hoc read would still ignore the equals form.
    expect(script).toContain(
      'const AFTER_COMMIT_ARG = parseCommitFlagValue(ARGS);',
    );
    expect(
      script.match(/AFTER_COMMIT_ARG\s*=/g) ?? [],
      'AFTER_COMMIT_ARG 只能赋值一次',
    ).toHaveLength(1);

    // Parsing happens before the declaration branch and before any build, so a
    // malformed explicit value cannot be mistaken for "the option was absent".
    const parseIndex = script.indexOf('parseCommitFlagValue(ARGS)');
    const printIndex = script.indexOf('isPrintCaptureTargetsRequested(ARGS)');
    const firstBuild = script.indexOf('buildTree(beforeRoot');
    expect(parseIndex, '缺少 parseCommitFlagValue(ARGS)').toBeGreaterThanOrEqual(
      0,
    );
    expect(parseIndex, '必须先解析再处理声明模式').toBeLessThan(printIndex);
    expect(parseIndex, '必须早于任何构建').toBeLessThan(firstBuild);

    // The explicit value wins; only an absent option falls back to the prepared
    // marker, so the documented container flow keeps working.
    const resolveStart = script.indexOf('function resolveAfterCommit()');
    const resolveEnd = script.indexOf('const AFTER_COMMIT = resolveAfterCommit()');
    expect(resolveStart, '缺少 resolveAfterCommit()').toBeGreaterThanOrEqual(0);
    expect(resolveEnd, '缺少 AFTER_COMMIT 初始化').toBeGreaterThan(resolveStart);
    const resolveBody = script.slice(resolveStart, resolveEnd);
    const adoptIndex = resolveBody.indexOf('let commit = AFTER_COMMIT_ARG;');
    const markerFallbackIndex = resolveBody.indexOf('AFTER_COMMIT_FILE');
    expect(adoptIndex, '缺少显式参数的采用分支').toBeGreaterThanOrEqual(0);
    expect(markerFallbackIndex, '缺少 marker 回退').toBeGreaterThan(adoptIndex);
  });
});

describe('evidence/plan-968-wire-0 product-tree manifest mapping', () => {
  it('asserts the { sha256, files } view of the committed manifest', () => {
    const committed = readProductTreeManifest(AFTER_MANIFEST_PATH);

    // `readProductTreeManifest` returns the committed record, not the
    // `{ sha256, files }` shape `assertProductTree` accepts. Passing the record
    // through unchanged leaves `expected.sha256` undefined.
    expect(committed.productTreeSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(committed).not.toHaveProperty('sha256');
    const forwarded = { ...committed } as {
      readonly files: Readonly<Record<string, string>>;
      readonly sha256?: string;
    };
    expect(forwarded.sha256).toBeUndefined();

    // Reusing the pinned digest as the computed digest isolates the expected
    // shape from filesystem drift: only the manifest view can make this fail.
    const actual = {
      sha256: committed.productTreeSha256,
      files: committed.files,
    };
    expect(() =>
      assertProductTree(ROOT, forwarded as unknown as never, { actual }),
    ).toThrow(
      /the expected manifest digest is inconsistent with its file map/,
    );

    // The mapping the capture script must perform.
    expect(
      assertProductTree(
        ROOT,
        { sha256: committed.productTreeSha256, files: committed.files },
        { actual },
      ),
    ).toBe(committed.productTreeSha256);
  });

  it('never forwards the reader record straight to assertProductTree', () => {
    const script = readFileSync(SCRIPT_PATH, 'utf8');
    const start = script.indexOf('function ensureAfterProvenance(');
    const end = script.indexOf('\nfunction buildTree(', start);
    expect(start, '缺少 ensureAfterProvenance()').toBeGreaterThanOrEqual(0);
    expect(end, '缺少 buildTree() 边界').toBeGreaterThan(start);
    const ensureBody = script.slice(start, end);

    // The pre-fix call was `assertProductTree(root, committed, {...})`; that
    // record has no `sha256`, so every committed-manifest re-run failed before
    // the build. Keep the record out of the second argument.
    expect(ensureBody).not.toMatch(/assertProductTree\(\s*root,\s*committed\s*,/);

    // The aggregate digest and the file map are mapped explicitly from the
    // committed record.
    expect(ensureBody).toMatch(
      /assertProductTree\(\s*root,\s*\{\s*sha256:\s*committed\.productTreeSha256,\s*files:\s*committed\.files\s*\},/,
    );
    expect(ensureBody).toContain('readProductTreeManifest(manifestPath, {');
  });
});

describe('evidence/plan-968-wire-0 inventory and PNGs', () => {
  it('commits exactly the declared evidence files', () => {
    expect(readdirSync(EVIDENCE_DIR).sort()).toEqual([
      'README.md',
      'after-achievements-1440x1000.png',
      'after-achievements-320x640.png',
      'after-product-tree.json',
      'before-achievements-1440x1000.png',
      'before-achievements-320x640.png',
      'capture-report.json',
      'capture.mjs',
    ]);
  });

  it('keeps every PNG byte-identical with its pinned dimensions and sha256', () => {
    for (const shot of EXPECTED_PNGS) {
      const buffer = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(buffer.subarray(0, 8).toString('hex'), `${shot.file} signature`).toBe(
        PNG_SIGNATURE,
      );
      expect(
        {
          width: buffer.readUInt32BE(16),
          height: buffer.readUInt32BE(20),
        },
        `${shot.file} dimensions`,
      ).toEqual({ width: shot.width, height: shot.height });
      expect(sha256(buffer), `${shot.file} sha256`).toBe(shot.sha256);

      const row = report.rows.find((entry) => entry.file === shot.file);
      expect(row?.phase, `${shot.file} report phase`).toBe(shot.phase);
      expect(row?.png, `${shot.file} report dimensions`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(row?.sha256, `${shot.file} report sha256`).toBe(shot.sha256);
      expect(readme).toContain(shot.file);
      expect(readme).toContain(shot.sha256);
    }
  });
});

describe('evidence/plan-968-wire-0 reproduction pins', () => {
  it('pins the main-reachable After commit everywhere and retires the historical pin', () => {
    expect(report.baselineCommit).toBe(PINNED_BASELINE_COMMIT);
    expect(report.baselineShort).toBe(PINNED_BASELINE_SHORT);
    expect(report.afterCommit).toBe(PINNED_AFTER_COMMIT);
    expect(report.afterShort).toBe(PINNED_AFTER_SHORT);
    expect(report.provenance.after).toEqual({
      commit: PINNED_AFTER_COMMIT,
      productTreeSha256: AFTER_PRODUCT_TREE_SHA256,
      fileCount: PRODUCT_FILE_COUNT,
      manifest: 'after-product-tree.json',
    });
    expect(report.captureCommand).toBe(
      'npm run screenshots:container -- evidence/plan-968-wire-0/capture.mjs ' +
        `--after-commit ${PINNED_AFTER_COMMIT}`,
    );
    expect(report.captureCommand).not.toContain(HISTORICAL_AFTER_COMMIT);

    for (const row of report.rows) {
      const commit =
        row.phase === 'before' ? PINNED_BASELINE_COMMIT : PINNED_AFTER_COMMIT;
      const short =
        row.phase === 'before' ? PINNED_BASELINE_SHORT : PINNED_AFTER_SHORT;
      expect(row.source, `${row.file} source`).toBe(`${short} (${commit})`);
    }

    const manifest = readProductTreeManifest(AFTER_MANIFEST_PATH, {
      expectedCommit: PINNED_AFTER_COMMIT,
      expectedSha256: AFTER_PRODUCT_TREE_SHA256,
    });
    expect(manifest.productTreeSha256).toBe(AFTER_PRODUCT_TREE_SHA256);
    expect(manifest.fileCount).toBe(PRODUCT_FILE_COUNT);
    expect(manifest.commit).toBe(PINNED_AFTER_COMMIT);

    // The capture script and report no longer use the old pin; the README
    // keeps it only as a provenance note, never in a reproduction recipe.
    expect(captureSource).toContain(PINNED_AFTER_COMMIT);
    expect(captureSource).toContain(
      `git archive ${PINNED_AFTER_COMMIT} | tar -x -C .plan/plan-968-wire-after`,
    );
    expect(captureSource).toContain(`--after-commit ${PINNED_AFTER_COMMIT}`);
    expect(captureSource).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(captureSource).not.toContain(HISTORICAL_AFTER_SHORT);
    expect(JSON.stringify(report)).not.toContain(HISTORICAL_AFTER_COMMIT);
    expect(JSON.stringify(report)).not.toContain(HISTORICAL_AFTER_SHORT);

    expect(readme).toContain(PINNED_AFTER_COMMIT);
    expect(readme).toContain(PINNED_AFTER_SHORT);
    expect(readme).toContain(AFTER_PRODUCT_TREE_SHA256);
    expect(readme).toContain(String(PRODUCT_FILE_COUNT));
    expect(readme).toContain(HISTORICAL_AFTER_COMMIT);
    for (const historical of [
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_AFTER_SHORT,
    ]) {
      expect(readme).not.toContain(`git archive ${historical}`);
      expect(readme).not.toContain(`--after-commit ${historical}`);
      expect(readme).not.toContain(`--after-commit=${historical}`);
    }
  });

  it('extracts every README reproduction pin and fails on an unreachable pin', () => {
    const pins = extractAllEvidenceReproPins(readme);
    expect(pins).toEqual([
      {
        kind: 'git-archive',
        commit: PINNED_BASELINE_COMMIT,
        short: PINNED_BASELINE_SHORT,
      },
      {
        kind: 'git-archive',
        commit: PINNED_AFTER_COMMIT,
        short: PINNED_AFTER_SHORT,
      },
      {
        kind: 'after-commit',
        commit: PINNED_AFTER_COMMIT,
        short: PINNED_AFTER_SHORT,
      },
    ]);
    expect(pins.map((pin) => pin.commit)).not.toContain(
      HISTORICAL_AFTER_COMMIT,
    );

    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }

    // An unreadable base ref is `unknown` (skipped), never a false failure.
    const unknown = assertEvidenceReproPinsReachable([PINNED_AFTER_COMMIT], {
      root: ROOT,
      baseRef: 'refs/heads/does-not-exist',
    });
    expect(unknown.checked).toHaveLength(0);
    expect(unknown.skipped).toHaveLength(1);
    expect(unknown.skipped[0]?.status).toBe('unknown');

    // The old pin is provably unreachable when its object is present in this
    // clone; in a fresh clone without it the helper reports `unknown`.
    const historical = checkEvidenceReproPin(HISTORICAL_AFTER_COMMIT, {
      root: ROOT,
    });
    if (historical.status === 'unreachable') {
      expect(() =>
        assertEvidenceReproPinsReachable([HISTORICAL_AFTER_COMMIT], {
          root: ROOT,
        }),
      ).toThrow(/is not reachable from origin\/main/);
    } else {
      expect(historical.status).toBe('unknown');
    }
  }, 60_000);
});

describe('evidence/plan-968-wire-0 product-tree parity', () => {
  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'rebuilds the pinned trees from origin/main history and matches the manifest',
    () => {
      for (const commit of [PINNED_BASELINE_COMMIT, PINNED_AFTER_COMMIT]) {
        const root = extractArchive(commit);
        try {
          const tree = computeProductTreeDigest(root);
          expect(Object.keys(tree.files), `${commit} file count`).toContain(
            'package.json',
          );
          if (commit === PINNED_BASELINE_COMMIT) {
            continue;
          }
          expect(tree.sha256, 'archived After product tree').toBe(
            AFTER_PRODUCT_TREE_SHA256,
          );
          expect(Object.keys(tree.files), 'archived After file count').toHaveLength(
            PRODUCT_FILE_COUNT,
          );
          const manifest = readProductTreeManifest(AFTER_MANIFEST_PATH, {
            expectedCommit: PINNED_AFTER_COMMIT,
            expectedSha256: AFTER_PRODUCT_TREE_SHA256,
          });
          expect(
            assertProductTree(
              root,
              { sha256: manifest.productTreeSha256, files: manifest.files },
              { commit: PINNED_AFTER_COMMIT },
            ),
          ).toBe(AFTER_PRODUCT_TREE_SHA256);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }

      if (HISTORICAL_ARCHIVE_AVAILABLE) {
        const root = extractArchive(HISTORICAL_AFTER_COMMIT);
        try {
          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, 'historical After product tree').toBe(
            AFTER_PRODUCT_TREE_SHA256,
          );
          expect(
            Object.keys(tree.files),
            'historical After file count',
          ).toHaveLength(PRODUCT_FILE_COUNT);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    180_000,
  );
});
