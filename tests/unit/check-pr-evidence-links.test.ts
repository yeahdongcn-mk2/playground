import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PrEvidenceInputError,
  PrEvidenceUsageError,
  USAGE,
  main,
  parseArgs,
  parseChangedFilesText,
} from '../../scripts/check-pr-evidence-links.mjs';
import {
  DEFAULT_PR_EVIDENCE_URL_TIMEOUT_MS,
  NON_VISUAL_DECLARATION_SYNTAX,
} from '../../scripts/lib/pr-evidence-links.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'scripts', 'check-pr-evidence-links.mjs');
const OWNER = 'yeahdongcn-mk2';
const REPO = 'playground';
const COMMIT_40 = '8564ef9c6e722518d00775c288ff0dbbf81f40ea';
const AGENT_REF = 'agent/plan-1480-t0';
const BEFORE_PATH = 'evidence/plan-1622/before.png';
const AFTER_PATH = 'evidence/plan-1622/after.png';
const UI_FILE = 'src/games/snake/snake-view.ts';
const NON_UI_FILES = [
  'scripts/check-pr-evidence-links.mjs',
  'tests/unit/check-pr-evidence-links.test.ts',
];
const NON_VISUAL_SOURCE = 'src/games/breakout/scene.ts';
const NON_VISUAL_TEST = 'src/games/breakout/scene.test.ts';

/**
 * Explicit budget for every case in this file.
 *
 * The standalone CLI case spawns the real Node CLI synchronously several times
 * in one case. On a host running several container CI jobs at once, those
 * serial Node startups can exceed Vitest's 5000ms default even though the CLI
 * exits normally. The file-level budget covers the serial spawns; assertions,
 * case counts and the subprocess invocations are unchanged.
 */
const PR_EVIDENCE_CLI_TEST_TIMEOUT_MS = 60_000;
vi.setConfig({ testTimeout: PR_EVIDENCE_CLI_TEST_TIMEOUT_MS });

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'check-pr-evidence-links-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function writeTempFile(dir: string, name: string, content: string): string {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

function blobUrl(ref: string, path: string): string {
  return `https://github.com/${OWNER}/${REPO}/blob/${ref}/${path}`;
}

function rawContentUrl(ref: string, path: string): string {
  return `https://raw.githubusercontent.com/${OWNER}/${REPO}/${ref}/${path}`;
}

function validBody(beforeRef = COMMIT_40, afterRef = 'main'): string {
  return [
    '## Before / After 证据',
    '',
    `- Before: [before](${blobUrl(beforeRef, BEFORE_PATH)})`,
    `- After: ![after](${rawContentUrl(afterRef, AFTER_PATH)})`,
  ].join('\n');
}

function nonVisualDeclaration(source: string, reason: string): string {
  return `Non-visual change: ${source} — ${reason}`;
}

interface InputFixture {
  dir: string;
  bodyFile: string;
  changedFilesFile: string;
}

function makeInputs(
  options: { body?: string; changedFiles?: string[] } = {},
): InputFixture {
  const dir = makeTempDir();
  const bodyFile = writeTempFile(dir, 'body.md', options.body ?? validBody());
  const changedFilesFile = writeTempFile(
    dir,
    'changed-files.json',
    JSON.stringify(options.changedFiles ?? [UI_FILE]),
  );
  return { dir, bodyFile, changedFilesFile };
}

interface CliRunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(
  argv: string[],
  options: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
): Promise<CliRunResult> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await main(argv, {
    env: options.env ?? {},
    fetchImpl: options.fetchImpl,
    log: (...args: unknown[]) => {
      stdout.push(args.map((value) => String(value)).join(' '));
    },
    error: (...args: unknown[]) => {
      stderr.push(args.map((value) => String(value)).join(' '));
    },
  });
  return { code, stdout: stdout.join('\n'), stderr: stderr.join('\n') };
}

type FetchHandler = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Response | Promise<Response>;

function makeFetch(handler: FetchHandler): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(input, init))) as unknown as typeof fetch;
}

function statusResponse(status: number): Response {
  return new Response(null, { status });
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function prApiUrl(number: number, suffix = ''): string {
  return `https://api.github.com/repos/${OWNER}/${REPO}/pulls/${number}${suffix}`;
}

function bodyApiResponse(body: string | null): Response {
  return jsonResponse({ body });
}

describe('parseArgs', () => {
  it('uses the documented defaults', () => {
    expect(parseArgs([])).toEqual({
      help: false,
      bodyFile: null,
      changedFiles: null,
      checkUrls: false,
      timeoutMs: DEFAULT_PR_EVIDENCE_URL_TIMEOUT_MS,
    });
  });

  it('parses separate and = option forms', () => {
    expect(
      parseArgs([
        '--body-file',
        'body.md',
        '--changed-files=files.txt',
        '--check-urls',
        '--timeout-ms',
        '2500',
      ]),
    ).toEqual({
      help: false,
      bodyFile: 'body.md',
      changedFiles: 'files.txt',
      checkUrls: true,
      timeoutMs: 2500,
    });
    expect(parseArgs(['--body-file=body.md', '--timeout-ms=50'])).toMatchObject(
      {
        bodyFile: 'body.md',
        timeoutMs: 50,
      },
    );
  });

  it('lets help win when it is encountered first', () => {
    expect(parseArgs(['-h', '--nope'])).toMatchObject({ help: true });
    expect(parseArgs(['--help', '--timeout-ms', '0'])).toMatchObject({
      help: true,
    });
  });

  it('rejects unknown options, positionals and missing or invalid values', () => {
    const cases: string[][] = [
      ['--nope'],
      ['body.md'],
      ['--body-file'],
      ['--body-file', '--check-urls'],
      ['--changed-files'],
      ['--timeout-ms'],
      ['--timeout-ms', '0'],
      ['--timeout-ms', '-5'],
      ['--timeout-ms', 'abc'],
      ['--timeout-ms', '1.5'],
      ['--body-file='],
    ];
    for (const argv of cases) {
      expect(() => parseArgs(argv), argv.join(' ')).toThrow(
        PrEvidenceUsageError,
      );
    }
  });
});

describe('parseChangedFilesText', () => {
  it('parses JSON arrays and one-path-per-line inputs', () => {
    expect(parseChangedFilesText('["src/a.ts", "evidence/b.png"]')).toEqual([
      'src/a.ts',
      'evidence/b.png',
    ]);
    expect(parseChangedFilesText('  src/a.ts \n\n evidence/b.png\r\n')).toEqual(
      ['src/a.ts', 'evidence/b.png'],
    );
    expect(parseChangedFilesText('')).toEqual([]);
    expect(parseChangedFilesText('   \n')).toEqual([]);
    expect(parseChangedFilesText('[]')).toEqual([]);
    expect(parseChangedFilesText('["", " src/a.ts "]')).toEqual(['src/a.ts']);
  });

  it('rejects malformed or non-string JSON arrays', () => {
    expect(() => parseChangedFilesText('[broken')).toThrow(
      PrEvidenceInputError,
    );
    expect(() => parseChangedFilesText('[1]')).toThrow(PrEvidenceInputError);
    expect(() => parseChangedFilesText('["a", 2]')).toThrow(
      PrEvidenceInputError,
    );
    expect(() =>
      parseChangedFilesText(42 as unknown as string),
    ).toThrow(TypeError);
  });
});

describe('main evidence validation', () => {
  it('passes a UI PR with Before/After links pinned to main or a commit SHA', async () => {
    const { bodyFile, changedFilesFile } = makeInputs();
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('PR evidence links OK');
  });

  it('accepts a newline-separated changed-files file', async () => {
    const { dir, bodyFile } = makeInputs();
    const changedFilesFile = writeTempFile(
      dir,
      'changed-files.txt',
      `${UI_FILE}\n`,
    );
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('PR evidence links OK');
  });

  it('skips non-UI/evidence PRs without requiring evidence links', async () => {
    const { bodyFile, changedFilesFile } = makeInputs({
      body: 'Docs-only change with no evidence links.',
      changedFiles: NON_UI_FILES,
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('PR evidence links skipped');
  });

  it('skips PRs whose only UI-like change is a colocated test file', async () => {
    const { bodyFile, changedFilesFile } = makeInputs({
      body: 'No evidence links.',
      changedFiles: ['src/games/snake/snake-view.test.ts'],
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('PR evidence links skipped');
  });

  it('skips PRs that only change the pure zhen-sha modal focus controller and its colocated test even with --check-urls', async () => {
    const { bodyFile, changedFilesFile } = makeInputs({
      body: 'No evidence links.',
      changedFiles: [
        'src/games/zhen-sha/modal-focus.ts',
        'src/games/zhen-sha/modal-focus.test.ts',
      ],
    });
    const result = await runCli(
      [
        '--body-file',
        bodyFile,
        '--changed-files',
        changedFilesFile,
        '--check-urls',
      ],
      {
        fetchImpl: makeFetch(() => {
          throw new Error('unexpected network request');
        }),
      },
    );

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('PR evidence links skipped');
  });

  it('skips PRs that only change the pure keyboard contract and its colocated test even with --check-urls', async () => {
    const { bodyFile, changedFilesFile } = makeInputs({
      body: 'No evidence links.',
      changedFiles: [
        'src/share/keyboard-controls.ts',
        'src/share/keyboard-controls.test.ts',
      ],
    });
    const result = await runCli(
      [
        '--body-file',
        bodyFile,
        '--changed-files',
        changedFilesFile,
        '--check-urls',
      ],
      {
        fetchImpl: makeFetch(() => {
          throw new Error('unexpected network request');
        }),
      },
    );

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('PR evidence links skipped');
  });

  it('skips PRs that only change the shared local-data-reset contract and its unit test even with --check-urls', async () => {
    const { bodyFile, changedFilesFile } = makeInputs({
      body: 'No evidence links.',
      changedFiles: [
        'src/share/local-data-reset.ts',
        'tests/unit/local-data-reset.test.ts',
      ],
    });
    const result = await runCli(
      [
        '--body-file',
        bodyFile,
        '--changed-files',
        changedFilesFile,
        '--check-urls',
      ],
      {
        fetchImpl: makeFetch(() => {
          throw new Error('unexpected network request');
        }),
      },
    );

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('PR evidence links skipped');
  });

  it('reads the PR body and changed files from the GITHUB_EVENT_PATH event JSON', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        pull_request: { body: validBody(), changed_files: [UI_FILE] },
      }),
    );
    const result = await runCli([], { env: { GITHUB_EVENT_PATH: eventFile } });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('PR evidence links OK');
  });

  it('lets --body-file override the event body while changed files come from the event', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        pull_request: { body: 'No evidence links.', changed_files: [UI_FILE] },
      }),
    );
    const bodyFile = writeTempFile(dir, 'body.md', validBody());
    const result = await runCli(['--body-file', bodyFile], {
      env: { GITHUB_EVENT_PATH: eventFile },
    });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('PR evidence links OK');
  });

  it('treats a null pull_request.body as an empty body', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        pull_request: { body: null, changed_files: NON_UI_FILES },
      }),
    );
    const result = await runCli([], { env: { GITHUB_EVENT_PATH: eventFile } });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('PR evidence links skipped');
  });

  it('reports a missing Before group with its group name and reason', async () => {
    const { bodyFile, changedFilesFile } = makeInputs({
      body: `## After\n\n![after](${blobUrl(COMMIT_40, AFTER_PATH)})`,
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('PR evidence links failed:');
    expect(result.stderr).toContain('missing group: before');
    expect(result.stderr).toContain('Before evidence');
    expect(result.stderr).not.toContain('missing group: after');
  });

  it('reports a missing After group when only Before evidence exists', async () => {
    const { bodyFile, changedFilesFile } = makeInputs({
      body: `- Before: [before](${blobUrl(COMMIT_40, BEFORE_PATH)})`,
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('missing group: after');
    expect(result.stderr).not.toContain('missing group: before');
  });

  it('reports both groups when a UI PR has no evidence links', async () => {
    const { bodyFile, changedFilesFile } = makeInputs({
      body: 'Just prose, no evidence links.',
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('missing group: before');
    expect(result.stderr).toContain('missing group: after');
  });

  it('skips evidence-only script, declaration and Markdown note changes', async () => {
    const { bodyFile, changedFilesFile } = makeInputs({
      body: 'No evidence links.',
      changedFiles: [
        'evidence/plan-1882/capture.mjs',
        'evidence/plan-1882/helper.js',
        'evidence/plan-1882/helper.cjs',
        'evidence/plan-1882/harness.ts',
        'evidence/plan-1882/provenance.d.mts',
        'evidence/plan-1882/README.md',
      ],
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('PR evidence links skipped');
  });

  it('fails an evidence artifact path PR without evidence links', async () => {
    const { bodyFile, changedFilesFile } = makeInputs({
      body: 'No links.',
      changedFiles: [
        'evidence/plan-1622/capture-report.json',
        'evidence/plan-1622/manifest.json',
        'evidence/plan-1622/before.png',
      ],
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('missing group: before');
    expect(result.stderr).toContain('missing group: after');
  });

  it('still fails a mixed evidence script and artifact or UI PR without evidence links', async () => {
    for (const changedFiles of [
      [
        'evidence/plan-1882/capture.mjs',
        'evidence/plan-1622/capture-report.json',
      ],
      ['evidence/plan-1882/README.md', UI_FILE],
    ]) {
      const label = changedFiles.join(', ');
      const { bodyFile, changedFilesFile } = makeInputs({
        body: 'No links.',
        changedFiles,
      });
      const result = await runCli([
        '--body-file',
        bodyFile,
        '--changed-files',
        changedFilesFile,
      ]);

      expect(result.code, label).toBe(1);
      expect(result.stderr, label).toContain('missing group: before');
      expect(result.stderr, label).toContain('missing group: after');
    }
  });

  it('reports every mutable branch link with its concrete URL and ref', async () => {
    const beforeUrl = blobUrl(AGENT_REF, BEFORE_PATH);
    const afterUrl = rawContentUrl(AGENT_REF, AFTER_PATH);
    const { bodyFile, changedFilesFile } = makeInputs({
      body: [
        `- Before: [before](${beforeUrl})`,
        `- After: ![after](${afterUrl})`,
      ].join('\n'),
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`non-immutable ref: ${AGENT_REF}`);
    expect(result.stderr).toContain(beforeUrl);
    expect(result.stderr).toContain(afterUrl);
    expect(result.stderr).not.toContain('missing group:');
  });

  it('rejects a malformed short SHA link even on a non-UI/evidence PR', async () => {
    const url = blobUrl('8564ef', BEFORE_PATH);
    const { bodyFile, changedFilesFile } = makeInputs({
      body: `See [evidence](${url})`,
      changedFiles: NON_UI_FILES,
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(url);
    expect(result.stderr).toContain('non-immutable ref: 8564ef');
  });
});

describe('main non-visual declaration validation', () => {
  const source = NON_VISUAL_SOURCE;
  const pairedTest = NON_VISUAL_TEST;

  const invalidDeclarations: Array<{
    label: string;
    declaration: string;
    changedFiles: string[];
    code: string;
    line: number;
    path: string;
    reason: string;
  }> = [
    {
      label: 'malformed declaration with a Markdown-wrapped path',
      declaration: nonVisualDeclaration(
        '`src/games/breakout/scene.ts`',
        'callback only',
      ),
      changedFiles: [source, pairedTest],
      code: 'malformed',
      line: 1,
      path: '`src/games/breakout/scene.ts`',
      reason: 'repository-relative path',
    },
    {
      label: 'malformed declaration without an em dash',
      declaration:
        'Non-visual change: src/games/breakout/scene.ts callback only',
      changedFiles: [source, pairedTest],
      code: 'malformed',
      line: 1,
      path: 'src/games/breakout/scene.ts callback only',
      reason: 'missing the em dash',
    },
    {
      label: 'empty reason',
      declaration: `Non-visual change: ${source} —`,
      changedFiles: [source, pairedTest],
      code: 'empty-reason',
      line: 1,
      path: source,
      reason: 'empty reason',
    },
    {
      label: 'unpaired source',
      declaration: nonVisualDeclaration(
        'src/games/breakout/engine.ts',
        'pure rules',
      ),
      changedFiles: [source, pairedTest, 'src/games/breakout/engine.ts'],
      code: 'source-not-paired',
      line: 1,
      path: 'src/games/breakout/engine.ts',
      reason: 'not a listed view/scene source',
    },
    {
      label: 'declared file not changed',
      declaration: nonVisualDeclaration(
        'src/games/2048/view.ts',
        'audio callback only',
      ),
      changedFiles: [source, pairedTest],
      code: 'source-not-changed',
      line: 1,
      path: 'src/games/2048/view.ts',
      reason: 'not in changedFiles',
    },
    {
      label: 'missing paired test',
      declaration: nonVisualDeclaration(source, 'callback only'),
      changedFiles: [source],
      code: 'missing-paired-test',
      line: 1,
      path: source,
      reason: pairedTest,
    },
    {
      label: 'duplicate declaration',
      declaration: [
        nonVisualDeclaration(source, 'first reason'),
        nonVisualDeclaration(source, 'second reason'),
      ].join('\n'),
      changedFiles: [source, pairedTest],
      code: 'duplicate',
      line: 2,
      path: source,
      reason: 'duplicate non-visual declaration',
    },
  ];

  const nonUiInvalidDeclarations = invalidDeclarations.filter(
    (testCase) => testCase.code !== 'missing-paired-test',
  );

  it('fails with code, line, path and reason for every invalid declaration even with complete Before/After evidence', async () => {
    for (const testCase of invalidDeclarations) {
      const { bodyFile, changedFilesFile } = makeInputs({
        body: `${testCase.declaration}\n${validBody()}`,
        changedFiles: testCase.changedFiles,
      });
      const result = await runCli([
        '--body-file',
        bodyFile,
        '--changed-files',
        changedFilesFile,
      ]);

      expect(result.code, testCase.label).toBe(1);
      expect(result.stdout, testCase.label).toBe('');
      expect(result.stderr, testCase.label).toContain(
        'PR evidence links failed:',
      );
      expect(result.stderr, testCase.label).not.toContain('missing group:');
      expect(result.stderr, testCase.label).not.toContain('non-immutable ref:');
      expect(result.stderr, testCase.label).toContain(`code=${testCase.code}`);
      expect(result.stderr, testCase.label).toContain(
        `line=${testCase.line} `,
      );
      expect(result.stderr, testCase.label).toContain(
        `path=${testCase.path} `,
      );
      expect(result.stderr, testCase.label).toContain(testCase.reason);
      const failureLines = result.stderr
        .split('\n')
        .filter((line) =>
          line.startsWith('  - non-visual declaration issue:'),
        );
      expect(failureLines, testCase.label).toHaveLength(1);
    }
  });

  it('fails invalid declarations on a non-UI PR instead of reporting an empty failure', async () => {
    for (const testCase of nonUiInvalidDeclarations) {
      const { bodyFile, changedFilesFile } = makeInputs({
        body: testCase.declaration,
        changedFiles: NON_UI_FILES,
      });
      const result = await runCli([
        '--body-file',
        bodyFile,
        '--changed-files',
        changedFilesFile,
      ]);

      expect(result.code, testCase.label).toBe(1);
      expect(result.stdout, testCase.label).toBe('');
      expect(result.stderr, testCase.label).toContain(
        'PR evidence links failed:',
      );
      expect(result.stderr, testCase.label).not.toContain('missing group:');
      expect(result.stderr, testCase.label).not.toContain(
        'no UI/evidence changes',
      );
      expect(result.stderr, testCase.label).toContain(`code=${testCase.code}`);
      expect(result.stderr, testCase.label).toContain(
        `line=${testCase.line} `,
      );
      expect(result.stderr, testCase.label).toContain(
        `path=${testCase.path} `,
      );
      expect(result.stderr, testCase.label).toContain(testCase.reason);
      const failureLines = result.stderr
        .split('\n')
        .filter((line) =>
          line.startsWith('  - non-visual declaration issue:'),
        );
      expect(failureLines, testCase.label).toHaveLength(1);
    }
  });

  it('prints every invalid declaration issue, not only the first', async () => {
    const body = [
      'Non-visual change: `src/games/breakout/scene.ts` — callback only',
      `Non-visual change: ${source} —`,
      nonVisualDeclaration(source, 'first reason'),
      nonVisualDeclaration(source, 'second reason'),
    ].join('\n');
    const { bodyFile, changedFilesFile } = makeInputs({
      body: `${body}\n${validBody()}`,
      changedFiles: [source, pairedTest],
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(1);
    const failureLines = result.stderr
      .split('\n')
      .filter((line) => line.startsWith('  - non-visual declaration issue:'));
    expect(failureLines).toHaveLength(3);
    expect(failureLines[0]).toContain('code=malformed');
    expect(failureLines[1]).toContain('code=empty-reason');
    expect(failureLines[2]).toContain('code=duplicate');
  });

  it('passes valid declarations and lists every waived source instead of claiming no UI/evidence changes', async () => {
    const secondSource = 'src/games/2048/view.ts';
    const secondTest = 'src/games/2048/view.test.ts';
    const body = [
      nonVisualDeclaration(source, 'step callback only'),
      nonVisualDeclaration(secondSource, 'audio callback only'),
    ].join('\n');
    const { bodyFile, changedFilesFile } = makeInputs({
      body,
      changedFiles: [
        source,
        pairedTest,
        secondSource,
        secondTest,
        'README.md',
      ],
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('PR evidence links skipped');
    expect(result.stdout).toContain('Before/After evidence waived');
    expect(result.stdout).toContain(source);
    expect(result.stdout).toContain(secondSource);
    expect(result.stdout).not.toContain('no UI/evidence changes');
  });

  it('keeps requiring evidence for other visual changes while listing waived sources', async () => {
    const body = [
      nonVisualDeclaration(source, 'step callback only'),
      '',
      validBody(),
    ].join('\n');
    const { bodyFile, changedFilesFile } = makeInputs({
      body,
      changedFiles: [source, pairedTest, 'src/games/breakout/palette.ts'],
    });
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      changedFilesFile,
    ]);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('PR evidence links OK');
    expect(result.stdout).toContain('waived non-visual source(s)');
    expect(result.stdout).toContain(source);
  });

  it('documents the declaration syntax and constraints in USAGE and --help', async () => {
    const usageText = USAGE.replace(/\s+/g, ' ');
    expect(USAGE).toContain(NON_VISUAL_DECLARATION_SYNTAX);
    expect(usageText).toContain('paired colocated unit test');
    expect(usageText).toContain('non-empty');
    expect(usageText).toContain('each source may be declared once');
    expect(usageText).toContain('still require Before/After evidence');
    expect(usageText).toContain('invalid non-visual declaration');

    const result = await runCli(['--help']);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain(NON_VISUAL_DECLARATION_SYNTAX);
    expect(result.stdout).toContain('invalid non-visual declaration');
  });
});

describe('main input and usage errors', () => {
  it('prints usage and exits 0 for --help', async () => {
    const result = await runCli(['--help']);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain(USAGE);
    expect(result.stderr).toBe('');
  });

  it('exits 2 with the usage on stderr for usage errors', async () => {
    const result = await runCli(['--nope']);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('unknown option: --nope');
    expect(result.stderr).toContain(
      'Usage: node scripts/check-pr-evidence-links.mjs',
    );
  });

  it('exits 2 when no body input is available', async () => {
    const result = await runCli([]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('GITHUB_EVENT_PATH');
  });

  it('exits 2 for missing body files and missing changed-files input', async () => {
    const missing = await runCli(['--body-file', '/nonexistent/body.md']);
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain('cannot read PR body file');

    const dir = makeTempDir();
    const bodyFile = writeTempFile(dir, 'body.md', validBody());
    const noChanged = await runCli(['--body-file', bodyFile], { env: {} });
    expect(noChanged.code).toBe(2);
    expect(noChanged.stderr).toContain('GITHUB_EVENT_PATH');
  });

  it('exits 2 for malformed changed-files JSON', async () => {
    const dir = makeTempDir();
    const bodyFile = writeTempFile(dir, 'body.md', validBody());
    const badChanged = writeTempFile(dir, 'changed.json', '[broken');
    const result = await runCli([
      '--body-file',
      bodyFile,
      '--changed-files',
      badChanged,
    ]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('invalid changed-files JSON');
  });

  it('exits 2 for malformed event JSON or a missing pull_request object', async () => {
    const dir = makeTempDir();
    const badEvent = writeTempFile(dir, 'bad-event.json', '{nope');
    const bad = await runCli([], { env: { GITHUB_EVENT_PATH: badEvent } });
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain('cannot parse GitHub event JSON');

    const eventFile = writeTempFile(
      dir,
      'no-pr.json',
      JSON.stringify({ action: 'opened' }),
    );
    const changedFilesFile = writeTempFile(
      dir,
      'changed.json',
      JSON.stringify([UI_FILE]),
    );
    const noPr = await runCli(['--changed-files', changedFilesFile], {
      env: { GITHUB_EVENT_PATH: eventFile },
    });
    expect(noPr.code).toBe(2);
    expect(noPr.stderr).toContain('no pull_request object');
  });
});

describe('main GitHub API changed-files fallback', () => {
  it('fetches PR files with the token when the event only has a file count', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        repository: { full_name: `${OWNER}/${REPO}` },
        pull_request: { number: 42, body: validBody(), changed_files: 1 },
      }),
    );
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = makeFetch((input, init) => {
      const url = String(input);
      calls.push({ url, init });
      return url === prApiUrl(42)
        ? bodyApiResponse(validBody())
        : jsonResponse([{ filename: UI_FILE }]);
    });
    const result = await runCli([], {
      env: { GITHUB_EVENT_PATH: eventFile, GITHUB_TOKEN: 'test-token' },
      fetchImpl,
    });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('PR evidence links OK');
    expect(calls.map((call) => call.url)).toEqual([
      prApiUrl(42),
      prApiUrl(42, '/files?per_page=100&page=1'),
    ]);
    for (const call of calls) {
      const headers = call.init?.headers as Record<string, string>;
      expect(headers.authorization).toBe('Bearer test-token');
      expect(headers.accept).toBe('application/vnd.github+json');
    }
  });

  it('paginates PR files and uses GITHUB_REPOSITORY with GH_TOKEN', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        pull_request: { number: 7, body: validBody(), changed_files: 101 },
      }),
    );
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      filename: `docs/file-${index}.md`,
    }));
    const calls: string[] = [];
    const fetchImpl = makeFetch((input) => {
      const url = String(input);
      calls.push(url);
      if (url === prApiUrl(7)) {
        return bodyApiResponse(validBody());
      }
      return jsonResponse(
        url.endsWith('page=1') ? firstPage : [{ filename: UI_FILE }],
      );
    });
    const result = await runCli([], {
      env: {
        GITHUB_EVENT_PATH: eventFile,
        GITHUB_REPOSITORY: `${OWNER}/${REPO}`,
        GH_TOKEN: 'gh-token',
      },
      fetchImpl,
    });

    expect(result.code).toBe(0);
    expect(calls).toEqual([
      prApiUrl(7),
      prApiUrl(7, '/files?per_page=100&page=1'),
      prApiUrl(7, '/files?per_page=100&page=2'),
    ]);
  });

  it('exits 2 when the event has no changed files and no API credentials', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        pull_request: { number: 42, body: validBody(), changed_files: 1 },
      }),
    );
    const result = await runCli([], {
      env: { GITHUB_EVENT_PATH: eventFile },
    });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('changed files are required');
  });

  it('exits 2 when the API request fails or returns malformed data', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        repository: { full_name: `${OWNER}/${REPO}` },
        pull_request: { number: 42, body: validBody(), changed_files: 1 },
      }),
    );
    const env = { GITHUB_EVENT_PATH: eventFile, GITHUB_TOKEN: 'test-token' };
    const filesFetch = (handler: () => Response): typeof fetch =>
      makeFetch((input) =>
        String(input) === prApiUrl(42)
          ? bodyApiResponse(validBody())
          : handler(),
      );

    const httpError = await runCli([], {
      env,
      fetchImpl: filesFetch(() => statusResponse(403)),
    });
    expect(httpError.code).toBe(2);
    expect(httpError.stderr).toContain('cannot fetch changed files from GitHub API');
    expect(httpError.stderr).toContain('HTTP 403');

    const networkError = await runCli([], {
      env,
      fetchImpl: filesFetch(() => {
        throw new Error('offline');
      }),
    });
    expect(networkError.code).toBe(2);
    expect(networkError.stderr).toContain('cannot fetch changed files from GitHub API');
    expect(networkError.stderr).toContain('offline');

    const malformed = await runCli([], {
      env,
      fetchImpl: filesFetch(() => jsonResponse({ message: 'bad' })),
    });
    expect(malformed.code).toBe(2);
    expect(malformed.stderr).toContain('not a JSON array');
  });
});

describe('main GitHub API PR body resolution', () => {
  it('prefers the current API body over a stale event body', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        repository: { full_name: `${OWNER}/${REPO}` },
        pull_request: {
          number: 42,
          body: 'Stale event body without evidence links.',
          changed_files: [UI_FILE],
        },
      }),
    );
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = makeFetch((input, init) => {
      calls.push({ url: String(input), init });
      return bodyApiResponse(validBody());
    });
    const result = await runCli([], {
      env: { GITHUB_EVENT_PATH: eventFile, GITHUB_TOKEN: 'test-token' },
      fetchImpl,
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('PR evidence links OK');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(prApiUrl(42));
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer test-token');
    expect(headers.accept).toBe('application/vnd.github+json');
    expect(headers['user-agent']).toBe('check-pr-evidence-links');
  });

  it('uses the API body as the source of truth with GITHUB_REPOSITORY and GH_TOKEN', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        pull_request: {
          number: 9,
          body: validBody(),
          changed_files: [UI_FILE],
        },
      }),
    );
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = makeFetch((input, init) => {
      calls.push({ url: String(input), init });
      return bodyApiResponse('Current API body without evidence links.');
    });
    const result = await runCli([], {
      env: {
        GITHUB_EVENT_PATH: eventFile,
        GITHUB_REPOSITORY: `${OWNER}/${REPO}`,
        GH_TOKEN: 'gh-token',
      },
      fetchImpl,
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('missing group: before');
    expect(result.stderr).toContain('missing group: after');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(prApiUrl(9));
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer gh-token');
  });

  it('treats a null API body as empty instead of falling back to the event body', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        repository: { full_name: `${OWNER}/${REPO}` },
        pull_request: {
          number: 42,
          body: validBody(),
          changed_files: [UI_FILE],
        },
      }),
    );
    const result = await runCli([], {
      env: { GITHUB_EVENT_PATH: eventFile, GITHUB_TOKEN: 'test-token' },
      fetchImpl: makeFetch(() => bodyApiResponse(null)),
    });

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('missing group: before');
    expect(result.stderr).toContain('missing group: after');
  });

  it('falls back to the event body when no API token is available', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        repository: { full_name: `${OWNER}/${REPO}` },
        pull_request: {
          number: 42,
          body: validBody(),
          changed_files: [UI_FILE],
        },
      }),
    );
    let calls = 0;
    const fetchImpl = makeFetch(() => {
      calls += 1;
      return bodyApiResponse(validBody());
    });
    const result = await runCli([], {
      env: {
        GITHUB_EVENT_PATH: eventFile,
        GITHUB_REPOSITORY: `${OWNER}/${REPO}`,
      },
      fetchImpl,
    });

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('PR evidence links OK');
    expect(calls).toBe(0);
  });

  it('falls back to the event body when the repository or PR number is missing', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        pull_request: {
          number: 42,
          body: validBody(),
          changed_files: [UI_FILE],
        },
      }),
    );
    let calls = 0;
    const fetchImpl = makeFetch(() => {
      calls += 1;
      return bodyApiResponse(validBody());
    });
    const result = await runCli([], {
      env: { GITHUB_EVENT_PATH: eventFile, GITHUB_TOKEN: 'test-token' },
      fetchImpl,
    });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('PR evidence links OK');
    expect(calls).toBe(0);
  });

  it('lets --body-file bypass the API even when API context is available', async () => {
    const { bodyFile, changedFilesFile } = makeInputs();
    let calls = 0;
    const fetchImpl = makeFetch(() => {
      calls += 1;
      return bodyApiResponse(validBody());
    });
    const result = await runCli(
      ['--body-file', bodyFile, '--changed-files', changedFilesFile],
      {
        env: {
          GITHUB_REPOSITORY: `${OWNER}/${REPO}`,
          GITHUB_TOKEN: 'test-token',
        },
        fetchImpl,
      },
    );

    expect(result.code).toBe(0);
    expect(result.stdout).toContain('PR evidence links OK');
    expect(calls).toBe(0);
  });

  it('exits 2 with a clear API error instead of silently using the stale event body', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        repository: { full_name: `${OWNER}/${REPO}` },
        pull_request: {
          number: 42,
          body: validBody(),
          changed_files: [UI_FILE],
        },
      }),
    );
    const env = { GITHUB_EVENT_PATH: eventFile, GITHUB_TOKEN: 'test-token' };

    const httpError = await runCli([], {
      env,
      fetchImpl: makeFetch(() => statusResponse(403)),
    });
    expect(httpError.code).toBe(2);
    expect(httpError.stdout).toBe('');
    expect(httpError.stderr).toContain('cannot fetch PR body from GitHub API');
    expect(httpError.stderr).toContain('HTTP 403');

    const networkError = await runCli([], {
      env,
      fetchImpl: makeFetch(() => {
        throw new Error('offline');
      }),
    });
    expect(networkError.code).toBe(2);
    expect(networkError.stdout).toBe('');
    expect(networkError.stderr).toContain('cannot fetch PR body from GitHub API');
    expect(networkError.stderr).toContain('offline');

    const malformedObject = await runCli([], {
      env,
      fetchImpl: makeFetch(() => jsonResponse({ message: 'bad' })),
    });
    expect(malformedObject.code).toBe(2);
    expect(malformedObject.stderr).toContain(
      'cannot fetch PR body from GitHub API',
    );
    expect(malformedObject.stderr).toContain(
      'response body field must be a string or null',
    );

    const malformedShape = await runCli([], {
      env,
      fetchImpl: makeFetch(() => jsonResponse([])),
    });
    expect(malformedShape.code).toBe(2);
    expect(malformedShape.stderr).toContain(
      'cannot fetch PR body from GitHub API',
    );
    expect(malformedShape.stderr).toContain('not a JSON object');
  });

  it('exits 2 when the API body request times out', async () => {
    const dir = makeTempDir();
    const eventFile = writeTempFile(
      dir,
      'event.json',
      JSON.stringify({
        repository: { full_name: `${OWNER}/${REPO}` },
        pull_request: {
          number: 42,
          body: validBody(),
          changed_files: [UI_FILE],
        },
      }),
    );
    const stalled = (() =>
      new Promise<Response>(() => {})) as unknown as typeof fetch;
    const result = await runCli(['--timeout-ms', '15'], {
      env: { GITHUB_EVENT_PATH: eventFile, GITHUB_TOKEN: 'test-token' },
      fetchImpl: stalled,
    });

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('cannot fetch PR body from GitHub API');
    expect(result.stderr).toContain('timed out after 15ms');
  });
});

describe('main URL probing', () => {
  it('probes every unique evidence URL with HEAD and passes on HTTP 200', async () => {
    const requestUrls: string[] = [];
    const methods: Array<string | undefined> = [];
    const fetchImpl = makeFetch((input, init) => {
      requestUrls.push(String(input));
      methods.push(init?.method);
      return statusResponse(200);
    });
    const beforeUrl = blobUrl(COMMIT_40, BEFORE_PATH);
    const afterUrl = rawContentUrl('main', AFTER_PATH);
    const body = [
      `- Before: [before](${beforeUrl})`,
      `- After: ![after](${afterUrl})`,
      `- After raw: ${afterUrl}`,
    ].join('\n');
    const { bodyFile, changedFilesFile } = makeInputs({ body });
    const result = await runCli(
      [
        '--body-file',
        bodyFile,
        '--changed-files',
        changedFilesFile,
        '--check-urls',
      ],
      { fetchImpl },
    );

    expect(result.code).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('2 evidence URL(s) returned HTTP 200');
    expect(requestUrls).toEqual([beforeUrl, afterUrl]);
    expect(methods).toEqual(['HEAD', 'HEAD']);
  });

  it('does not call fetch when --check-urls is absent', async () => {
    let calls = 0;
    const fetchImpl = makeFetch(() => {
      calls += 1;
      return statusResponse(200);
    });
    const { bodyFile, changedFilesFile } = makeInputs();
    const result = await runCli(
      ['--body-file', bodyFile, '--changed-files', changedFilesFile],
      { fetchImpl },
    );

    expect(result.code).toBe(0);
    expect(calls).toBe(0);
  });

  it('fails with the failing URL and status when a probe returns non-200', async () => {
    const beforeUrl = blobUrl(COMMIT_40, BEFORE_PATH);
    const afterUrl = rawContentUrl('main', AFTER_PATH);
    const fetchImpl = makeFetch((input) =>
      statusResponse(String(input) === afterUrl ? 404 : 200),
    );
    const { bodyFile, changedFilesFile } = makeInputs();
    const result = await runCli(
      [
        '--body-file',
        bodyFile,
        '--changed-files',
        changedFilesFile,
        '--check-urls',
      ],
      { fetchImpl },
    );

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('PR evidence link URL check failed:');
    expect(result.stderr).toContain(afterUrl);
    expect(result.stderr).toContain('HTTP 404');
    expect(result.stderr).not.toContain(beforeUrl);
  });

  it('fails with the URL and error when a probe request throws', async () => {
    const fetchImpl = makeFetch(() => {
      throw new Error('network down');
    });
    const { bodyFile, changedFilesFile } = makeInputs();
    const result = await runCli(
      [
        '--body-file',
        bodyFile,
        '--changed-files',
        changedFilesFile,
        '--check-urls',
      ],
      { fetchImpl },
    );

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('network down');
    expect(result.stderr).toContain(blobUrl(COMMIT_40, BEFORE_PATH));
  });

  it('fails when a probe times out', async () => {
    const stalled = (() =>
      new Promise<Response>(() => {})) as unknown as typeof fetch;
    const { bodyFile, changedFilesFile } = makeInputs();
    const result = await runCli(
      [
        '--body-file',
        bodyFile,
        '--changed-files',
        changedFilesFile,
        '--check-urls',
        '--timeout-ms',
        '15',
      ],
      { fetchImpl: stalled },
    );

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('timed out after 15ms');
  });

  it('does not probe URLs when validation already failed', async () => {
    let calls = 0;
    const fetchImpl = makeFetch(() => {
      calls += 1;
      return statusResponse(200);
    });
    const { bodyFile, changedFilesFile } = makeInputs({
      body: 'No evidence links.',
    });
    const result = await runCli(
      [
        '--body-file',
        bodyFile,
        '--changed-files',
        changedFilesFile,
        '--check-urls',
      ],
      { fetchImpl },
    );

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('missing group: before');
    expect(calls).toBe(0);
  });
});

describe('standalone CLI and package script', () => {
  it('runs as a Node CLI with the documented exit codes', () => {
    const env = { ...process.env };
    delete env.GITHUB_EVENT_PATH;

    const help = spawnSync(process.execPath, [CLI, '--help'], {
      encoding: 'utf8',
      env,
    });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain(
      'Usage: node scripts/check-pr-evidence-links.mjs',
    );
    expect(help.stderr).toBe('');

    const passInputs = makeInputs();
    const pass = spawnSync(
      process.execPath,
      [
        CLI,
        '--body-file',
        passInputs.bodyFile,
        '--changed-files',
        passInputs.changedFilesFile,
      ],
      { encoding: 'utf8', env },
    );
    expect(pass.status).toBe(0);
    expect(pass.stdout).toContain('PR evidence links OK');

    const failInputs = makeInputs({
      body: 'No evidence links.',
      changedFiles: [UI_FILE],
    });
    const fail = spawnSync(
      process.execPath,
      [
        CLI,
        '--body-file',
        failInputs.bodyFile,
        '--changed-files',
        failInputs.changedFilesFile,
      ],
      { encoding: 'utf8', env },
    );
    expect(fail.status).toBe(1);
    expect(fail.stderr).toContain('missing group: before');
    expect(fail.stderr).toContain('missing group: after');

    const usage = spawnSync(process.execPath, [CLI, '--nope'], {
      encoding: 'utf8',
      env,
    });
    expect(usage.status).toBe(2);
    expect(usage.stderr).toContain('unknown option: --nope');
  });

  it('spawns the CLI for invalid and waived non-visual declarations', () => {
    const env = { ...process.env };
    delete env.GITHUB_EVENT_PATH;
    const source = NON_VISUAL_SOURCE;
    const pairedTest = NON_VISUAL_TEST;

    const invalidInputs = makeInputs({
      body: `${nonVisualDeclaration(source, 'callback only')}\n${validBody()}`,
      changedFiles: [source],
    });
    const invalid = spawnSync(
      process.execPath,
      [
        CLI,
        '--body-file',
        invalidInputs.bodyFile,
        '--changed-files',
        invalidInputs.changedFilesFile,
      ],
      { encoding: 'utf8', env },
    );
    expect(invalid.status).toBe(1);
    expect(invalid.stdout).toBe('');
    expect(invalid.stderr).toContain('PR evidence links failed:');
    expect(invalid.stderr).toContain('code=missing-paired-test');
    expect(invalid.stderr).toContain('line=1 ');
    expect(invalid.stderr).toContain(`path=${source} `);
    expect(invalid.stderr).toContain(pairedTest);

    const validInputs = makeInputs({
      body: nonVisualDeclaration(source, 'callback only'),
      changedFiles: [source, pairedTest],
    });
    const valid = spawnSync(
      process.execPath,
      [
        CLI,
        '--body-file',
        validInputs.bodyFile,
        '--changed-files',
        validInputs.changedFilesFile,
      ],
      { encoding: 'utf8', env },
    );
    expect(valid.status).toBe(0);
    expect(valid.stderr).toBe('');
    expect(valid.stdout).toContain('PR evidence links skipped');
    expect(valid.stdout).toContain(source);
    expect(valid.stdout).not.toContain('no UI/evidence changes');
  });

  it('exposes the gate command through package.json', () => {
    const packageJson = JSON.parse(
      readFileSync(join(ROOT, 'package.json'), 'utf8'),
    ) as { scripts?: Record<string, string> };

    expect(packageJson.scripts?.['check:pr-evidence-links']).toBe(
      'node scripts/check-pr-evidence-links.mjs',
    );
  });
});
