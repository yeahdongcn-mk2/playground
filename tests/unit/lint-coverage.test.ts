import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PACKAGE_PATH = join(ROOT, 'package.json');
const OXLINT_BIN = join(ROOT, 'node_modules', 'oxlint', 'bin', 'oxlint');
const BOUNDARY_CHECK = 'node scripts/check-boundaries.mjs';
const EVIDENCE_DIR = join(ROOT, 'evidence');
/** Prefix of the throwaway `.mjs` files the two evidence tests create. */
const EVIDENCE_FIXTURE_PREFIX = 'lint-coverage-';
/**
 * Timeouts for the tests that run a real oxlint scan of every configured target.
 *
 * A full scan reads src, tests, scripts, server and evidence; Issue #910
 * measured one of them above the 5s default while the host was busy. The spawn
 * timeout stays below the per-test budget, so a genuinely hung oxlint process
 * names the failing command instead of surfacing as an opaque "Test timed out".
 */
const OXLINT_SPAWN_TIMEOUT_MS = 60_000;
const OXLINT_CASE_TIMEOUT_MS = 90_000;

interface PackageJson {
  scripts?: Record<string, string>;
}

const packageJson = JSON.parse(readFileSync(PACKAGE_PATH, 'utf8')) as PackageJson;
const lintCommand = packageJson.scripts?.lint ?? '';
/** The `npm run lint` command split into the steps joined by `&&`. */
const lintSteps = lintCommand.split(/\s*&&\s*/);
const oxlintIndex = lintSteps.findIndex((step) => step.startsWith('oxlint '));

/** Arguments passed to oxlint in the first step of the lint command. */
function oxlintArgs(): string[] {
  const step = lintSteps[oxlintIndex];
  return step === undefined ? [] : step.split(/\s+/).slice(1);
}

/** Only the switches of the real command, so a fixture is checked like a real file. */
function oxlintFlags(): string[] {
  return oxlintArgs().filter((argument) => argument.startsWith('-'));
}

/**
 * Run the oxlint step of `npm run lint` with its real arguments, so a fixture
 * is only caught when its directory is actually one of the configured targets.
 */
function runOxlintOnRealTargets(): { status: number | null; output: string } {
  const result = spawnSync(process.execPath, [OXLINT_BIN, ...oxlintArgs()], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: OXLINT_SPAWN_TIMEOUT_MS,
  });
  const output = `${result.stdout}${result.stderr}`;

  expect(result.error, output).toBeUndefined();
  return { status: result.status, output };
}

describe('lint coverage contract', () => {
  beforeAll(() => {
    // A hard-killed run cannot reach the per-test `finally`; drop the
    // deliberately broken fixtures a previous run may have left behind so a
    // stale file cannot fail the real lint gate forever.
    for (const name of readdirSync(EVIDENCE_DIR)) {
      if (name.startsWith(EVIDENCE_FIXTURE_PREFIX) && name.endsWith('.mjs')) {
        rmSync(join(EVIDENCE_DIR, name), { force: true });
      }
    }
  });

  it('makes npm run lint check src, tests, scripts, server and evidence with oxlint', () => {
    expect(lintCommand.startsWith('oxlint ')).toBe(true);
    expect(oxlintArgs()).toEqual(
      expect.arrayContaining(['src', 'tests', 'scripts', 'server', 'evidence']),
    );
  });

  it('keeps the module boundary check after oxlint', () => {
    const boundaryIndex = lintSteps.findIndex((step) => step.startsWith(BOUNDARY_CHECK));

    expect(oxlintIndex).toBeGreaterThanOrEqual(0);
    expect(boundaryIndex).toBeGreaterThan(oxlintIndex);
  });

  it('enables --deny-warnings so oxlint warnings fail npm run lint', () => {
    // Issue #223: a warning used to leave `npm run lint` at exit code 0, so the
    // gate only caught errors. The flag makes warnings blocking too.
    expect(oxlintArgs()).toContain('--deny-warnings');
  });

  it('exits non-zero for a warning-producing fixture under the real oxlint flags', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lint-deny-warnings-'));
    try {
      const fixture = join(dir, 'control-regex.mjs');
      // `no-control-regex` warns by default; the repository only suppresses
      // the rule at its one intentional use (scripts/lib/e2e-flakes.mjs).
      writeFileSync(fixture, 'export const range = /[\\x00-\\x08]/;\n');
      const flags = oxlintFlags();
      const result = spawnSync(process.execPath, [OXLINT_BIN, ...flags, fixture], {
        cwd: ROOT,
        encoding: 'utf8',
      });
      const output = `${result.stdout}${result.stderr}`;

      expect(result.error, output).toBeUndefined();
      expect(output).toContain('warning');
      expect(result.status, output).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, OXLINT_CASE_TIMEOUT_MS);

  it('fails and names an evidence capture script with an unused variable', () => {
    // Same shape as an evidence capture script: a top-level unused function is
    // what `no-unused-vars` reported for evidence/plan-665-report-states/.
    const fixture = join(EVIDENCE_DIR, `lint-coverage-unused-${process.pid}.mjs`);
    try {
      writeFileSync(fixture, 'function sleep(milliseconds) {}\n');
      const { status, output } = runOxlintOnRealTargets();

      expect(status, output).toBeGreaterThan(0);
      expect(output).toContain('no-unused-vars');
      expect(output).toContain(relative(ROOT, fixture));
    } finally {
      rmSync(fixture, { force: true });
    }
  }, OXLINT_CASE_TIMEOUT_MS);

  it('fails and names an evidence capture script that does not parse', () => {
    const fixture = join(EVIDENCE_DIR, `lint-coverage-syntax-${process.pid}.mjs`);
    try {
      writeFileSync(fixture, 'export const broken = ;\n');
      const { status, output } = runOxlintOnRealTargets();

      expect(status, output).toBeGreaterThan(0);
      expect(output).toContain(relative(ROOT, fixture));
    } finally {
      rmSync(fixture, { force: true });
    }
  }, OXLINT_CASE_TIMEOUT_MS);

  it('reports no warnings or errors for src, tests, scripts, server and evidence', () => {
    const result = spawnSync(process.execPath, [OXLINT_BIN, '--format=json', ...oxlintArgs()], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: OXLINT_SPAWN_TIMEOUT_MS,
    });
    const output = `${result.stdout}${result.stderr}`;

    expect(result.error, output).toBeUndefined();
    expect(result.status, output).toBe(0);
    const report = JSON.parse(result.stdout) as { diagnostics?: unknown[] };
    expect(report.diagnostics, output).toEqual([]);
  }, OXLINT_CASE_TIMEOUT_MS);
});
