import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  EVIDENCE_PIN_STATUS,
  EVIDENCE_PIN_UNKNOWN_REASONS,
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';

const tempRoots: string[] = [];

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempDir(prefix = 'evidence-pin-'): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  tempRoots.push(root);
  return root;
}

function git(cwd: string, args: readonly string[]): string {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Evidence Pin Test',
      GIT_AUTHOR_EMAIL: 'evidence-pin@example.com',
      GIT_COMMITTER_NAME: 'Evidence Pin Test',
      GIT_COMMITTER_EMAIL: 'evidence-pin@example.com',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
  if (result.status !== 0) {
    throw new Error(
      `git ${args.join(' ')} failed: ${result.stderr ?? result.error ?? ''}`,
    );
  }
  return result.stdout.trim();
}

interface Fixture {
  readonly root: string;
  readonly base: string;
  readonly feature: string;
  readonly main: string;
}

/**
 * A full repository with `origin/main` pointing at a two-commit mainline and a
 * feature branch whose commit diverged from the first mainline commit.
 */
function createRepository(): Fixture {
  const root = tempDir();
  git(root, ['init', '-b', 'main']);
  writeFileSync(join(root, 'fixture.txt'), 'base\n');
  git(root, ['add', 'fixture.txt']);
  git(root, ['commit', '-m', 'base']);
  const base = git(root, ['rev-parse', 'HEAD']);

  git(root, ['checkout', '-b', 'feature']);
  writeFileSync(join(root, 'fixture.txt'), 'feature\n');
  git(root, ['commit', '-am', 'feature']);
  const feature = git(root, ['rev-parse', 'HEAD']);

  git(root, ['checkout', 'main']);
  writeFileSync(join(root, 'fixture.txt'), 'main\n');
  git(root, ['commit', '-am', 'main']);
  const main = git(root, ['rev-parse', 'HEAD']);
  git(root, ['update-ref', 'refs/remotes/origin/main', main]);

  return { root, base, feature, main };
}

/**
 * A shallow clone of a three-commit mainline, with the oldest commit also
 * reachable from a side branch so the test can fetch its object without
 * restoring the missing ancestry edge under `origin/main`.
 */
function createShallowRepository(): {
  root: string;
  oldest: string;
  sideSource: string;
} {
  const source = tempDir('evidence-pin-source-');
  git(source, ['init', '-b', 'main']);
  writeFileSync(join(source, 'fixture.txt'), 'one\n');
  git(source, ['add', 'fixture.txt']);
  git(source, ['commit', '-m', 'one']);
  const oldest = git(source, ['rev-parse', 'HEAD']);
  git(source, ['branch', 'side']);
  writeFileSync(join(source, 'fixture.txt'), 'two\n');
  git(source, ['commit', '-am', 'two']);
  writeFileSync(join(source, 'fixture.txt'), 'three\n');
  git(source, ['commit', '-am', 'three']);

  const root = tempDir('evidence-pin-shallow-');
  rmSync(root, { recursive: true, force: true });
  git(tempDir('evidence-pin-parent-'), [
    'clone',
    '--depth=1',
    '--branch',
    'main',
    `file://${source}`,
    root,
  ]);
  return { root, oldest, sideSource: source };
}

describe('extractEvidenceReproPins', () => {
  it('extracts unique git archive commit pins in README order', () => {
    const readme = [
      'mkdir -p .plan/before .plan/after',
      'git archive 0123456789abcdef0123456789abcdef01234567 | tar -x -C .plan/before',
      'git archive abcdef1 | tar -x -C .plan/after',
      'git archive 0123456789abcdef0123456789abcdef01234567 | tar -x -C .plan/before',
      'git archive ABCDEF123456 | tar -x -C .plan/third',
      'git archive --format=zip deadbeef | tar -x -C .plan/ignored',
      'git archive origin/main | tar -x -C .plan/ignored',
    ].join('\n');
    expect(extractEvidenceReproPins(readme)).toEqual([
      {
        commit: '0123456789abcdef0123456789abcdef01234567',
        short: '01234567',
      },
      { commit: 'abcdef1', short: 'abcdef1' },
      { commit: 'abcdef123456', short: 'abcdef12' },
    ]);
  });

  it('extracts unique --after-commit flags in README order alongside archives', () => {
    const readme = [
      'git archive 0123456789abcdef0123456789abcdef01234567 | tar -x -C .plan/before',
      'npm run screenshots:container -- evidence/example/capture.mjs \\',
      '  --after-commit abcdef1234567890abcdef1234567890abcdef12',
      '--after-commit=0123456789abcdef0123456789abcdef01234567',
      '--after-commit <not-a-pin>',
      '--after-commit origin/main',
    ].join('\n');
    expect(extractEvidenceReproPins(readme)).toEqual([
      {
        commit: '0123456789abcdef0123456789abcdef01234567',
        short: '01234567',
      },
      {
        commit: 'abcdef1234567890abcdef1234567890abcdef12',
        short: 'abcdef12',
      },
    ]);
  });

  it('returns no pins for an absent or pin-free README', () => {
    expect(extractEvidenceReproPins('')).toEqual([]);
    expect(
      extractEvidenceReproPins(
        'npm run screenshots:container -- evidence/example/capture.mjs',
      ),
    ).toEqual([]);
  });
});

describe('checkEvidenceReproPin', () => {
  it('returns reachable for mainline ancestors, including abbreviated pins', () => {
    const { root, base, main } = createRepository();
    expect(checkEvidenceReproPin(base, { root })).toMatchObject({
      status: EVIDENCE_PIN_STATUS.REACHABLE,
      reason: null,
      resolvedCommit: base,
      baseCommit: main,
    });
    expect(checkEvidenceReproPin(main.slice(0, 8), { root })).toMatchObject({
      status: EVIDENCE_PIN_STATUS.REACHABLE,
      resolvedCommit: main,
    });
  });

  it('returns unreachable for a commit outside mainline history', () => {
    const { root, feature, main } = createRepository();
    expect(checkEvidenceReproPin(feature, { root })).toMatchObject({
      status: EVIDENCE_PIN_STATUS.UNREACHABLE,
      reason: 'not-ancestor',
      resolvedCommit: feature,
      baseCommit: main,
    });
  });

  it('returns unknown when origin/main is missing', () => {
    const { root, base } = createRepository();
    git(root, ['update-ref', '-d', 'refs/remotes/origin/main']);
    expect(checkEvidenceReproPin(base, { root })).toMatchObject({
      status: EVIDENCE_PIN_STATUS.UNKNOWN,
      reason: EVIDENCE_PIN_UNKNOWN_REASONS.MISSING_ORIGIN_MAIN,
    });
  });

  it('returns unknown when the commit object is missing', () => {
    const { root } = createRepository();
    expect(checkEvidenceReproPin('f'.repeat(40), { root })).toMatchObject({
      status: EVIDENCE_PIN_STATUS.UNKNOWN,
      reason: EVIDENCE_PIN_UNKNOWN_REASONS.MISSING_COMMIT,
    });
  });

  it('returns unknown in a shallow clone when the commit is before the boundary', () => {
    const { root, oldest } = createShallowRepository();
    expect(checkEvidenceReproPin(oldest, { root })).toMatchObject({
      status: EVIDENCE_PIN_STATUS.UNKNOWN,
      reason: EVIDENCE_PIN_UNKNOWN_REASONS.MISSING_COMMIT,
    });
  });

  it('returns unknown when shallow history cuts a real mainline ancestor', () => {
    const { root, oldest } = createShallowRepository();
    git(root, [
      'fetch',
      '--depth=1',
      'origin',
      'refs/heads/side:refs/heads/side',
    ]);
    expect(checkEvidenceReproPin(oldest, { root })).toMatchObject({
      status: EVIDENCE_PIN_STATUS.UNKNOWN,
      reason: EVIDENCE_PIN_UNKNOWN_REASONS.SHALLOW_REPOSITORY,
    });
  });

  it('returns unknown for an invalid pin or a non-repository root', () => {
    const { root } = createRepository();
    expect(checkEvidenceReproPin('origin/main', { root })).toMatchObject({
      status: EVIDENCE_PIN_STATUS.UNKNOWN,
      reason: EVIDENCE_PIN_UNKNOWN_REASONS.INVALID_COMMIT,
    });
    expect(checkEvidenceReproPin('f'.repeat(40), { root: tempDir() })).toMatchObject({
      status: EVIDENCE_PIN_STATUS.UNKNOWN,
      reason: EVIDENCE_PIN_UNKNOWN_REASONS.NOT_A_REPOSITORY,
    });
  });
});

describe('assertEvidenceReproPinsReachable', () => {
  it('checks reachable pins and reports skipped unknown pins', () => {
    const { root, base } = createRepository();
    const summary = assertEvidenceReproPinsReachable(
      [{ commit: base, short: base.slice(0, 8) }, 'f'.repeat(40)],
      { root },
    );
    expect(summary.checked.map((verdict) => verdict.commit)).toEqual([base]);
    expect(summary.skipped).toHaveLength(1);
    expect(summary.skipped[0]?.reason).toBe(
      EVIDENCE_PIN_UNKNOWN_REASONS.MISSING_COMMIT,
    );
  });

  it('throws with the offending pin when a reproduction pin is unreachable', () => {
    const { root, feature } = createRepository();
    expect(() =>
      assertEvidenceReproPinsReachable([feature], { root }),
    ).toThrow(new RegExp(`${feature}.*not an ancestor of origin/main`));
  });

  it('skips every unknown pin in a shallow clone instead of failing', () => {
    const { root, oldest } = createShallowRepository();
    const summary = assertEvidenceReproPinsReachable([oldest], { root });
    expect(summary.checked).toEqual([]);
    expect(summary.skipped).toHaveLength(1);
    expect(summary.skipped[0]?.status).toBe(EVIDENCE_PIN_STATUS.UNKNOWN);
  });
});
