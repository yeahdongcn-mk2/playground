import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseCommitFlagValue } from '../../scripts/lib/capture-flags.mjs';
import {
  assertProductTree,
  readProductTreeManifest,
} from '../../scripts/lib/product-tree-provenance.mjs';

/**
 * Parameter contract for `evidence/plan-968-wire-0/capture.mjs`.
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
 * That #968 evidence lane is frozen: this file changes no PNG, capture report or
 * README. The provenance cases below read the committed manifest and the script
 * source only, so they stay on the same no-Docker, no-build path.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT_PATH = join(
  ROOT,
  'evidence',
  'plan-968-wire-0',
  'capture.mjs',
);
const SCRIPT_NAME = 'evidence/plan-968-wire-0/capture.mjs';
const DEFAULT_PREVIEW_PORT = 4340;
const AFTER_MANIFEST_PATH = join(
  ROOT,
  'evidence',
  'plan-968-wire-0',
  'after-product-tree.json',
);

/** Any syntactically valid 40-character lower-case sha fixture. */
const AFTER_COMMIT = '0123456789abcdef0123456789abcdef01234567';

/**
 * Explicit budget for the spawn cases: eight children serially import the
 * capture script (and Playwright) from disk, which can exceed the Vitest
 * default on a loaded host.
 */
const SPAWN_CASE_TIMEOUT_MS = 60_000;

interface ScriptResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function runCaptureScript(args: readonly string[]): ScriptResult {
  const result = spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30_000,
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
