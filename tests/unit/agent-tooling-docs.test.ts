import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CI_DEFAULT_STEP_NAMES, CI_E2E_STEP } from '../../scripts/run-ci-container.mjs';

/**
 * Issue #520 added three host-side tooling commands. Their names alone do not
 * tell an operator when to use them, so both the README command table and
 * `docs/framework.md` section 13 must keep the same flags and paths, the
 * purpose, the root cause and the deployment boundary next to the commands.
 * Issue #1529 moved the container pre-commit bootstrap to a verified offline
 * source under `scripts/precommit/`; both documents and the README local
 * pre-commit section must explain that source, its manifest checks and the
 * `CI_PRE_COMMIT_SOURCE_DIR` read-only override.
 * These cases read tracked repository files only, never `node_modules`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const FRAMEWORK = readFileSync(join(ROOT, 'docs', 'framework.md'), 'utf8');

const README_COMMANDS_HEADING = '## 命令';
const README_TOOLING_NOTE_PREFIX = '**容器 CI 与工作树依赖（#520）**：';
const README_LOCAL_PRE_COMMIT_HEADING = '### 本地 pre-commit';
const FRAMEWORK_ENV_HEADING = '## 13. 环境与命令';
const FRAMEWORK_TOOLING_NOTE_PREFIX = '这三条命令';

interface ToolingCommand {
  /** npm script name, without the `npm run ` prefix. */
  readonly name: string;
  /** Terms the command's own line must explain so it is not listed bare. */
  readonly purpose: readonly string[];
}

const TOOLING_COMMANDS: readonly ToolingCommand[] = [
  {
    name: 'ci:container',
    purpose: ['typecheck', 'lint', 'test:unit', 'build', 'check:pages-build', 'e2e', 'uid/gid'],
  },
  {
    name: 'deps:worktree',
    purpose: ['node_modules', '缓存', '硬链接'],
  },
  {
    name: 'reclaim:root-owned',
    purpose: ['dist/', 'test-results/', 'node_modules/.vite/', '--dry-run'],
  },
];

/** Flag and path literals both documents must keep identical per command. */
const SHARED_COMMAND_LITERALS: readonly {
  readonly name: string;
  readonly literals: readonly string[];
}[] = [
  {
    name: 'ci:container',
    literals: ['固定 Playwright 镜像', 'npm ci', '--e2e', '--steps', '--dry-run', 'uid/gid'],
  },
  {
    name: 'deps:worktree',
    literals: [
      '.node_modules-cache/<lockHash>/node_modules',
      '硬链接',
      '--status',
      '--dry-run',
      '--prune',
    ],
  },
  {
    name: 'reclaim:root-owned',
    literals: ['--root', '$HOME/dsh-3090/work', 'chown', '--dry-run'],
  },
];

/** Offline pre-commit source terms both documents must state consistently. */
const PRE_COMMIT_OFFLINE_TERMS = [
  'scripts/precommit/',
  'manifest.json',
  'sha256',
  'get-pip.py',
  'wheelhouse/',
  'pre-commit==4.7.0',
  'bootstrap.pypa.io',
  'CI_PRE_COMMIT_SOURCE_DIR',
  '只读挂载',
] as const;

/** Exclusive in-repo-only wording that contradicts the external source override. */
const EXCLUSIVE_PRE_COMMIT_SOURCE_PATTERNS = [
  /(?:只|仅)(?:能|可)?(?:从|使用|用|在)?仓库内/,
] as const;

/** Root cause: the container writes as root, and every tree copies node_modules. */
const ROOT_CAUSE_TERMS = ['容器', 'root', '每棵', 'node_modules', '线性增长'] as const;
/** Boundary: prepare runs outside this repo and nothing here calls the commands. */
const BOUNDARY_TERMS = ['部署侧', '不会自动执行'] as const;

/** The text of a level-2 section, up to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const afterHeading = text.slice(start + heading.length);
  const next = afterHeading.indexOf('\n## ');
  return next < 0 ? text.slice(start) : text.slice(start, start + heading.length + next);
}

/** The paragraph whose first line starts with `marker`, up to the next blank line. */
function paragraphStartingWith(text: string, marker: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith(marker));
  if (start < 0) {
    throw new Error(`missing paragraph: ${marker}`);
  }
  const paragraph: string[] = [];
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (index > start && line.trim() === '') {
      break;
    }
    paragraph.push(line);
  }
  return paragraph.join('\n');
}

function lineWithCommand(text: string, command: string): string {
  const expected = `npm run ${command}`;
  const line = text.split('\n').find((candidate) => candidate.includes(expected));
  if (line === undefined) {
    throw new Error(`missing command: ${expected}`);
  }
  return line;
}

/**
 * The arrow-separated step list on a document's `ci:container` line. The
 * first arrow run is the default sequence; callers pin it to the entrypoint's
 * exported `CI_DEFAULT_STEP_NAMES` instead of a hand-copied list. A later
 * `test:e2e` → `check:e2e-flakes` run under `--e2e` is ignored here.
 */
function localCiSequence(text: string, docName: string): string[] {
  const line = lineWithCommand(text, 'ci:container').replaceAll('`', '');
  const match = /([a-z][a-z0-9:.-]*(?:\s*→\s*[a-z][a-z0-9:.-]*)+)/.exec(line);
  const body = match?.[1];
  if (body === undefined) {
    throw new Error(`${docName} ci:container line should list its steps in arrow order`);
  }
  return body.split('→').map((step) => step.trim());
}

/** The arrow-separated step list describing the remote `verify` job. */
function remoteCiSequence(frameworkText: string): string[] {
  const match =
    /CI（`\.github\/workflows\/ci\.yml`）按 (.+?)的顺序执行/.exec(frameworkText);
  const body = match?.[1];
  if (body === undefined) {
    throw new Error('docs/framework.md should describe the remote CI order');
  }
  return body
    .replaceAll('`', '')
    .split('→')
    .map((step) => step.trim());
}

function expectRootCauseAndBoundary(docName: string, scope: string): void {
  for (const term of ROOT_CAUSE_TERMS) {
    expect(scope, `${docName} should explain the root cause with "${term}"`).toContain(term);
  }
  for (const term of BOUNDARY_TERMS) {
    expect(scope, `${docName} should explain the boundary with "${term}"`).toContain(term);
  }
}

describe('agent tooling documentation', () => {
  const commandSection = section(README, README_COMMANDS_HEADING);
  const frameworkSection = section(FRAMEWORK, FRAMEWORK_ENV_HEADING);
  const readmeLocalPreCommit = section(README, README_LOCAL_PRE_COMMIT_HEADING);
  const readmeNote = paragraphStartingWith(commandSection, README_TOOLING_NOTE_PREFIX);
  const frameworkNote = paragraphStartingWith(frameworkSection, FRAMEWORK_TOOLING_NOTE_PREFIX);

  it('lists the three tooling commands with their purpose in the README command table', () => {
    for (const { name, purpose } of TOOLING_COMMANDS) {
      const line = lineWithCommand(commandSection, name);
      expect(
        line.trim().startsWith(`| \`npm run ${name}\``),
        `README command table should list ${name}`,
      ).toBe(true);
      for (const term of purpose) {
        expect(line, `README should explain ${name} with "${term}"`).toContain(term);
      }
    }
  });

  it('lists the three tooling commands with their purpose in docs/framework.md section 13', () => {
    for (const { name, purpose } of TOOLING_COMMANDS) {
      const line = lineWithCommand(frameworkSection, name);
      expect(
        line.trim().startsWith(`npm run ${name}`),
        `docs/framework.md should list ${name} in the environment command block`,
      ).toBe(true);
      for (const term of purpose) {
        expect(line, `docs/framework.md should explain ${name} with "${term}"`).toContain(term);
      }
    }
  });

  it('keeps command flags and paths consistent across both documents', () => {
    for (const { name, literals } of SHARED_COMMAND_LITERALS) {
      const readmeLine = lineWithCommand(commandSection, name);
      const frameworkLine = lineWithCommand(frameworkSection, name);
      for (const literal of literals) {
        expect(readmeLine, `README should document "${literal}" for ${name}`).toContain(literal);
        expect(frameworkLine, `docs/framework.md should document "${literal}" for ${name}`).toContain(
          literal,
        );
      }
    }

    const readmeCiLine = lineWithCommand(commandSection, 'ci:container');
    const frameworkCiLine = lineWithCommand(frameworkSection, 'ci:container');
    for (const term of PRE_COMMIT_OFFLINE_TERMS) {
      expect(
        readmeCiLine,
        `README ci:container line should document offline pre-commit term "${term}"`,
      ).toContain(term);
      expect(
        frameworkCiLine,
        `docs/framework.md ci:container line should document offline pre-commit term "${term}"`,
      ).toContain(term);
      expect(
        readmeLocalPreCommit,
        `README local pre-commit section should document "${term}"`,
      ).toContain(term);
    }
    expect(
      frameworkSection,
      'docs/framework.md section 13 should describe the read-only CI_PRE_COMMIT_SOURCE_DIR override',
    ).toContain('CI_PRE_COMMIT_SOURCE_DIR');
  });

  it('lists the default ci:container steps in the entrypoint order in both documents', () => {
    for (const [docName, scope] of [
      ['README.md', commandSection],
      ['docs/framework.md', frameworkSection],
    ] as const) {
      const steps = localCiSequence(scope, docName);
      expect(
        steps,
        `${docName} should list every default ci:container step in order`,
      ).toEqual([...CI_DEFAULT_STEP_NAMES]);

      const build = steps.indexOf('build');
      const pagesBuild = steps.indexOf('check:pages-build');
      const pwa = steps.indexOf('check:pwa');
      expect(build, `${docName} should run the build before any dist/ gate`).toBeGreaterThanOrEqual(
        0,
      );
      expect(
        pagesBuild,
        `${docName} should run check:pages-build right after build`,
      ).toBe(build + 1);
      expect(
        pwa,
        `${docName} should run check:pwa after check:pages-build`,
      ).toBe(pagesBuild + 1);

      const line = lineWithCommand(scope, 'ci:container');
      expect(line, `${docName} should append ${CI_E2E_STEP} under --e2e`).toContain(CI_E2E_STEP);
      expect(line, `${docName} should append check:e2e-flakes under --e2e`).toContain(
        'check:e2e-flakes',
      );
      expect(line, `${docName} should keep the WebKit smoke remote-only`).toContain('WebKit');
      expect(line, `${docName} should name the WebKit smoke remote-only`).toContain('远端专属例外');
    }
  });

  it('keeps the README six post-build gates in sync with the dist/ gates', () => {
    const steps = localCiSequence(commandSection, 'README.md');
    const build = steps.indexOf('build');
    expect(build, 'README.md should run the build before any dist/ gate').toBeGreaterThanOrEqual(0);
    const buildGates = CI_DEFAULT_STEP_NAMES.slice(
      CI_DEFAULT_STEP_NAMES.indexOf('build') + 1,
    );
    expect(buildGates, 'the entrypoint should keep six gates after build').toHaveLength(6);
    expect(steps.slice(build + 1)).toEqual([...buildGates]);
    expect(lineWithCommand(commandSection, 'ci:container')).toContain('后的六项');
  });

  it('keeps the docs/framework.md remote CI order aligned with .github/workflows/ci.yml', () => {
    const steps = remoteCiSequence(frameworkSection);
    const build = steps.indexOf('build');
    const pagesBuild = steps.indexOf('Pages build check');
    const pwa = steps.indexOf('check:pwa');
    expect(build, 'remote CI order should include build').toBeGreaterThanOrEqual(0);
    expect(pagesBuild, 'remote CI order should include the Pages build check').toBe(build + 1);
    expect(pwa, 'remote CI order should keep check:pwa after the Pages build check').toBe(
      pagesBuild + 1,
    );
  });

  it('explains the root cause and boundary in the README tooling note', () => {
    expectRootCauseAndBoundary('README.md', readmeNote);
  });

  it('explains the root cause and boundary in docs/framework.md section 13', () => {
    expectRootCauseAndBoundary('docs/framework.md', frameworkNote);
  });

  it('documents the in-repo default pre-commit source and external read-only override', () => {
    const readmeCiLine = lineWithCommand(commandSection, 'ci:container');
    const scopes = [
      ['README.md ci:container command', readmeCiLine],
      ['README.md local pre-commit section', readmeLocalPreCommit],
      ['docs/framework.md section 13', frameworkSection],
    ] as const;
    for (const [scopeName, scope] of scopes) {
      expect(scope, `${scopeName} should document the in-repo offline source`).toContain(
        'scripts/precommit/',
      );
      expect(scope, `${scopeName} should document the repository-local source`).toContain('仓库内');
      expect(scope, `${scopeName} should document the external source override`).toContain(
        'CI_PRE_COMMIT_SOURCE_DIR',
      );
      expect(scope, `${scopeName} should document the external source location`).toContain(
        '仓库外',
      );
      expect(scope, `${scopeName} should document the read-only mount`).toContain('只读挂载');
    }
    expect(
      readmeLocalPreCommit,
      'README.md local pre-commit section should call the in-repo source the default',
    ).toContain('默认从仓库内');
    expect(
      frameworkSection,
      'docs/framework.md section 13 should call the in-repo source the default',
    ).toContain('默认从仓库内');
  });

  it('rejects exclusive in-repo-only pre-commit source wording in both documents', () => {
    for (const [docName, text] of [
      ['README.md', README],
      ['docs/framework.md', FRAMEWORK],
    ] as const) {
      for (const pattern of EXCLUSIVE_PRE_COMMIT_SOURCE_PATTERNS) {
        expect(
          text,
          `${docName} should not claim the pre-commit source is in-repo only`,
        ).not.toMatch(pattern);
      }
    }
  });
});
