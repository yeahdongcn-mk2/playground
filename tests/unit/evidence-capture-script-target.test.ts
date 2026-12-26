import { spawnSync as nodeSpawnSync } from 'node:child_process';
import type { SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { resolveCaptureTargets } from '../../scripts/run-container-capture.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Per-spawn timeout for the declaration case, which serially spawns one real
 * `--print-capture-targets` child per evidence directory.
 *
 * Every spawn imports Playwright from disk, so four serial spawns can exceed
 * the Vitest default on a loaded host. The 60 s child timeout stays below the
 * case budget, so a hung declaration process is killed and reported with the
 * command it ran instead of an opaque "Test timed out".
 */
const PRINT_MODE_TIMEOUT_MS = 60_000;

/** Real declaration spawns, so the case can pin one spawn per directory. */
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

interface EvidenceCaptureCase {
  /** Repository-relative evidence directory holding README.md and capture.mjs. */
  readonly directory: string;
  /** Baseline tree the README must keep preparing before capture. */
  readonly baselineRoot: string;
  /** Baseline commit prefix the `git archive` step extracts. */
  readonly baselineCommit: string;
  /** Default preview port the capture script declares. */
  readonly previewPort: number;
  /** Extra prerequisites this directory's repro flow already had. */
  readonly extraPrerequisites: readonly string[];
}

/**
 * Evidence directories whose repro flow this contract test locks down.
 *
 * Each README must name the repository-relative capture script through the
 * container entry instead of a temporary `screenshots:plan-*` package target,
 * and each capture script header must repeat that entry. The prerequisites are
 * pinned per directory so the documented repro flow stays executable; plan-665
 * additionally records the capture HEAD instead of a hard-coded product
 * commit. plan-579 is deliberately out of scope: it has its own task and
 * declaration assertions.
 */
const CASES: readonly EvidenceCaptureCase[] = [
  {
    directory: 'evidence/plan-632-breakout',
    baselineRoot: '.plan/plan-632-breakout-before',
    baselineCommit: 'd8a0e6c4',
    previewPort: 4200,
    extraPrerequisites: [],
  },
  {
    directory: 'evidence/plan-632-minesweeper',
    baselineRoot: '.plan/plan-632-minesweeper-before',
    baselineCommit: 'd8a0e6c4',
    previewPort: 4202,
    extraPrerequisites: [],
  },
  {
    directory: 'evidence/plan-634-2048',
    baselineRoot: '.plan/plan-634-before',
    baselineCommit: 'b4d55eb9',
    previewPort: 4196,
    extraPrerequisites: [
      'npm run deps:worktree',
      'git rev-parse HEAD > .plan/plan-634-after-commit',
    ],
  },
  {
    directory: 'evidence/plan-665-report-states',
    baselineRoot: '.plan/plan-665-before',
    baselineCommit: 'f84a56ee',
    previewPort: 4204,
    extraPrerequisites: [
      'git rev-parse HEAD > .plan/plan-665-after-commit',
    ],
  },
];

/**
 * Worst-case serial spawn time for the declaration case: one 60 s child per
 * evidence directory. The explicit Vitest budget adds headroom above it for a
 * loaded host and stays above the per-spawn timeout.
 */
const SPAWN_CASE_MINIMUM_TIMEOUT_MS = CASES.length * PRINT_MODE_TIMEOUT_MS;
const SPAWN_CASE_HEADROOM_MS = 60_000;
const SPAWN_CASE_TIMEOUT_MS =
  SPAWN_CASE_MINIMUM_TIMEOUT_MS + SPAWN_CASE_HEADROOM_MS;

function captureScript(directory: string): string {
  return `${directory}/capture.mjs`;
}

function readRepositoryFile(directory: string, file: string): string {
  return readFileSync(join(ROOT, directory, file), 'utf8');
}

/** The `## 复现` section, up to the next level-2 heading. */
function reproSection(readme: string): string {
  const heading = '## 复现';
  const start = readme.indexOf(heading);
  if (start < 0) {
    throw new Error('README has no 复现 section');
  }
  const end = readme.indexOf('\n## ', start + heading.length);
  return readme.slice(start, end === -1 ? undefined : end);
}

/** The leading block comment of a capture script. */
function scriptHeader(source: string): string {
  const end = source.indexOf('*/');
  if (end < 0) {
    throw new Error('capture script has no leading block comment');
  }
  return source.slice(0, end + '*/'.length);
}

describe.each(CASES)('$directory repro docs', ({ directory, ...rest }) => {
  const script = captureScript(directory);
  const readme = readRepositoryFile(directory, 'README.md');
  const repro = reproSection(readme);

  it('documents the repository-relative container command', () => {
    expect(repro).toContain(`npm run screenshots:container -- ${script}`);
  });

  it('keeps the existing prerequisites before the container command', () => {
    const commandIndex = repro.indexOf(
      `npm run screenshots:container -- ${script}`,
    );
    expect(
      commandIndex,
      'repro section documents the container command',
    ).toBeGreaterThanOrEqual(0);

    const prerequisites = [
      `mkdir -p ${rest.baselineRoot}`,
      `git archive ${rest.baselineCommit}`,
      ...rest.extraPrerequisites,
    ];
    for (const prerequisite of prerequisites) {
      const prerequisiteIndex = repro.indexOf(prerequisite);
      expect(
        prerequisiteIndex,
        `repro section documents prerequisite: ${prerequisite}`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        prerequisiteIndex,
        `prerequisite must come before the container command: ${prerequisite}`,
      ).toBeLessThan(commandIndex);
    }
  });

  it('no longer tells readers to add a package.json screenshot target', () => {
    expect(repro).not.toContain('package.json');
    expect(readme).not.toMatch(/screenshots[:-]plan-/);
    expect(readme).not.toMatch(/临时[^\n]*target|temporary[^\n]*target/i);
  });
});

describe.each(CASES)('$directory capture script header', ({ directory }) => {
  const script = captureScript(directory);
  const header = scriptHeader(readRepositoryFile(directory, 'capture.mjs'));

  it('names the repository-relative container entry', () => {
    expect(header).toContain(`npm run screenshots:container -- ${script}`);
  });

  it('no longer claims a temporary package target recorded the PNGs', () => {
    expect(header).not.toMatch(/temporary|临时/i);
    expect(header).not.toMatch(/screenshots[:-]plan-/);
    expect(header).not.toMatch(/package target|package\.json/i);
  });
});

describe('evidence capture script declarations', () => {
  it(
    'resolve through the container entry to desktop + mobile and their default ports',
    () => {
      // The explicit Vitest budget must cover every serial spawn in the worst
      // case with headroom, while staying above the per-spawn timeout, so a
      // hung declaration reports its own command instead of "Test timed out".
      expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThanOrEqual(
        SPAWN_CASE_MINIMUM_TIMEOUT_MS,
      );
      expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThan(
        SPAWN_CASE_MINIMUM_TIMEOUT_MS,
      );
      expect(SPAWN_CASE_HEADROOM_MS).toBeGreaterThan(0);
      expect(SPAWN_CASE_TIMEOUT_MS).toBeGreaterThan(PRINT_MODE_TIMEOUT_MS);
      const spawnsBefore = declarationSpawns;
      for (const { directory, previewPort } of CASES) {
        const script = captureScript(directory);
        const resolved = resolveCaptureTargets(script, [], {
          repoRoot: ROOT,
          spawnSync: spawnSyncWithTimeout,
        });

        expect(resolved.script).toBe(script);
        expect(resolved.targets).toEqual(['desktop', 'mobile']);
        expect(resolved.previewPort).toBe(previewPort);
      }
      // Each distinct (target, passthrough) resolves from exactly one spawn.
      expect(declarationSpawns - spawnsBefore).toBe(CASES.length);
    },
    SPAWN_CASE_TIMEOUT_MS,
  );
});
