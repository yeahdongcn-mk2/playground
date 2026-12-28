import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PlaybookGenerateError,
  composePlaybookContent,
  generatePlaybook,
  parsePlaybookCliArgs,
} from '../../scripts/generate-playbook';
import { PLAYBOOK_GAMES_CONTENT } from '../../scripts/playbook/content/games';
import { PLAYBOOK_SYSTEM_CONTENT } from '../../scripts/playbook/content/system';
import type { PlaybookContent } from '../../scripts/playbook/types';

/**
 * Contract tests for the build-time playbook generator CLI (#2164 t3).
 *
 * The CLI composes the games and system content modules, renders the page
 * with the shared renderer and atomically writes `<dist>/playbook/index.html`.
 * These cases pin byte-identical repeat output, HTML escaping, both base paths
 * (`/` and `/playground/`), the `PAGES_BASE_PATH` fallback, the default `dist`
 * location relative to the working directory, explicit dist/base flags,
 * missing or invalid content, arguments and write failures leaving no partial
 * or temporary file behind, and the exact build-script wiring.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(ROOT, 'scripts', 'generate-playbook.ts');
/** Absolute tsx loader so the CLI can run from a temporary working directory. */
const TSX_LOADER = pathToFileURL(
  join(ROOT, 'node_modules', 'tsx', 'dist', 'loader.mjs'),
).href;

/**
 * Explicit timeout for cases that spawn the TypeScript CLI. On a busy host,
 * Node startup plus tsx transpilation can exceed Vitest's 5000ms default even
 * when the generator exits normally.
 */
vi.setConfig({ testTimeout: 60_000 });

const OUTPUT_RELATIVE_PATH = ['playbook', 'index.html'] as const;
const SENTINEL_PAGE = '<!-- sentinel page, must stay untouched -->\n';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function outputPath(distDir: string): string {
  return join(distDir, ...OUTPUT_RELATIVE_PATH);
}

function readOutput(distDir: string): string {
  return readFileSync(outputPath(distDir), 'utf8');
}

interface CliResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Spawn the real CLI in a child Node process with tsx loaded.
 *
 * `PAGES_BASE_PATH` is removed from the inherited environment unless the case
 * sets it explicitly, so the host environment cannot change the default.
 */
function runCli(
  args: string[],
  envOverrides: Record<string, string | undefined> = {},
  cwd: string = ROOT,
): CliResult {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1' };
  delete env.PAGES_BASE_PATH;
  for (const [key, value] of Object.entries(envOverrides)) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }
  const result = spawnSync(
    process.execPath,
    ['--import', TSX_LOADER, CLI, ...args],
    { cwd, encoding: 'utf8', env },
  );
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function expectCliSuccess(result: CliResult): void {
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('Playbook build OK:');
}

/** Raw `href` attribute values in document order. */
function extractHrefs(html: string): string[] {
  return [...html.matchAll(/\shref="([^"]*)"/g)].map((match) => match[1] ?? '');
}

function minimalContent(id: string): PlaybookContent {
  return {
    chapters: [{ id, order: 0, title: id, entries: [] }],
  };
}

const SPECIAL_TEXT = '<script>alert("x") & \'y\'</script>';
const ESCAPED_SPECIAL_TEXT =
  '&lt;script&gt;alert(&quot;x&quot;) &amp; &#39;y&#39;&lt;/script&gt;';

/** Content exercising every escaped field and both internal link forms. */
const SPECIAL_CONTENT: PlaybookContent = {
  chapters: [
    {
      id: 'game-special',
      order: 0,
      title: `标题 ${SPECIAL_TEXT}`,
      summary: SPECIAL_TEXT,
      entries: [
        {
          id: 'game-special-entry',
          order: 0,
          title: SPECIAL_TEXT,
          blocks: [
            { kind: 'paragraph', text: SPECIAL_TEXT },
            { kind: 'note', text: SPECIAL_TEXT },
            { kind: 'code', text: SPECIAL_TEXT },
            { kind: 'list', ordered: true, items: [SPECIAL_TEXT] },
            {
              kind: 'links',
              items: [{ href: '/games/snake/', label: SPECIAL_TEXT }],
            },
            {
              kind: 'table',
              caption: SPECIAL_TEXT,
              columns: [SPECIAL_TEXT],
              rows: [[SPECIAL_TEXT]],
            },
          ],
        },
      ],
    },
  ],
};

describe('playbook generator CLI', () => {
  it('writes dist/playbook/index.html byte-identically across runs', () => {
    const distA = makeTempDir('playbook-dist-a-');
    const distB = makeTempDir('playbook-dist-b-');

    const first = runCli(['--dist', distA]);
    expectCliSuccess(first);
    const htmlA = readOutput(distA);

    const second = runCli(['--dist', distB]);
    expectCliSuccess(second);
    expect(readOutput(distB)).toBe(htmlA);

    const repeat = runCli(['--dist', distA]);
    expectCliSuccess(repeat);
    expect(readOutput(distA)).toBe(htmlA);
  });

  it('defaults to dist/playbook/index.html under the current directory', () => {
    const cwd = makeTempDir('playbook-default-cwd-');
    expect(parsePlaybookCliArgs([], cwd).distDir).toBe(join(cwd, 'dist'));

    expectCliSuccess(runCli([], {}, cwd));
    const defaultHtml = readOutput(join(cwd, 'dist'));

    const explicitDist = makeTempDir('playbook-explicit-dist-');
    expectCliSuccess(runCli(['--dist', explicitDist]));
    expect(defaultHtml).toBe(readOutput(explicitDist));
  });

  it('renders games before system and emits no script or external resource', () => {
    const dist = makeTempDir('playbook-dist-');
    expectCliSuccess(runCli(['--dist', dist]));
    const html = readOutput(dist);

    expect(html.startsWith('<!DOCTYPE html>\n')).toBe(true);
    expect(html).toContain('<html lang="zh-CN">');
    expect(html).toContain('id="game-snake"');
    expect(html).toContain('id="system-daily"');
    expect(html).toContain('id="system-offline"');
    expect(html.indexOf('id="game-snake"')).toBeLessThan(
      html.indexOf('id="system-daily"'),
    );
    expect(html.indexOf('id="game-zhen-sha"')).toBeLessThan(
      html.indexOf('id="system-daily"'),
    );

    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/\bfetch\b/i);
    expect(html).not.toMatch(/XMLHttpRequest/);
  });

  it('supports --base / and --base /playground/, with PAGES_BASE_PATH fallback', () => {
    const rootDist = makeTempDir('playbook-root-');
    expectCliSuccess(runCli(['--dist', rootDist, '--base', '/']));
    const rootHtml = readOutput(rootDist);
    expect(rootHtml).toContain('<a class="playbook-back" href="/">');
    for (const href of extractHrefs(rootHtml)) {
      if (href.startsWith('#')) continue;
      expect(href.startsWith('/')).toBe(true);
      expect(href.startsWith('/playground/')).toBe(false);
    }

    const subDist = makeTempDir('playbook-sub-');
    expectCliSuccess(runCli(['--dist', subDist, '--base', '/playground/']));
    const subHtml = readOutput(subDist);
    expect(subHtml).toContain(
      '<a class="playbook-back" href="/playground/">',
    );
    for (const href of extractHrefs(subHtml)) {
      if (href.startsWith('#')) continue;
      expect(href.startsWith('/playground/')).toBe(true);
    }

    const envDist = makeTempDir('playbook-env-');
    expectCliSuccess(
      runCli(['--dist', envDist], { PAGES_BASE_PATH: '/playground/' }),
    );
    expect(readOutput(envDist)).toContain(
      '<a class="playbook-back" href="/playground/">',
    );

    const overrideDist = makeTempDir('playbook-override-');
    expectCliSuccess(
      runCli(['--dist', overrideDist, '--base', '/'], {
        PAGES_BASE_PATH: '/playground/',
      }),
    );
    expect(readOutput(overrideDist)).toContain(
      '<a class="playbook-back" href="/">',
    );

    const equalsDist = makeTempDir('playbook-equals-');
    expectCliSuccess(
      runCli([`--dist=${equalsDist}`, '--base=/playground/']),
    );
    expect(readOutput(equalsDist)).toContain(
      '<a class="playbook-back" href="/playground/">',
    );
  });

  it('escapes <>&" in content and rebases content links into the base', () => {
    const rootDist = makeTempDir('playbook-escape-root-');
    const rootGenerated = generatePlaybook({
      distDir: rootDist,
      basePath: '/',
      content: { games: SPECIAL_CONTENT, system: PLAYBOOK_SYSTEM_CONTENT },
    });
    const rootHtml = readOutput(rootDist);
    expect(rootHtml).toBe(rootGenerated.html);
    expect(rootHtml).not.toContain(SPECIAL_TEXT);
    expect(rootHtml).toContain(ESCAPED_SPECIAL_TEXT);
    expect(rootHtml).toContain('href="/games/snake/"');
    expect(rootHtml).not.toMatch(/<script/i);

    const subDist = makeTempDir('playbook-escape-sub-');
    generatePlaybook({
      distDir: subDist,
      basePath: '/playground/',
      content: { games: SPECIAL_CONTENT, system: PLAYBOOK_SYSTEM_CONTENT },
    });
    const subHtml = readOutput(subDist);
    expect(subHtml).toContain(ESCAPED_SPECIAL_TEXT);
    expect(subHtml).toContain('href="/playground/games/snake/"');
    for (const href of extractHrefs(subHtml)) {
      if (href.startsWith('#')) continue;
      expect(href.startsWith('/playground/')).toBe(true);
    }
  });
});

describe('playbook generator failures', () => {
  it('fails on missing or empty content without creating a page', () => {
    const missingGamesDist = makeTempDir('playbook-missing-games-');
    expect(() =>
      generatePlaybook({
        distDir: missingGamesDist,
        content: { games: undefined, system: PLAYBOOK_SYSTEM_CONTENT },
      }),
    ).toThrowError(/missing games content/);
    expect(existsSync(join(missingGamesDist, 'playbook'))).toBe(false);

    const missingSystemDist = makeTempDir('playbook-missing-system-');
    expect(() =>
      generatePlaybook({
        distDir: missingSystemDist,
        content: { games: PLAYBOOK_GAMES_CONTENT, system: undefined },
      }),
    ).toThrowError(/missing system content/);
    expect(existsSync(join(missingSystemDist, 'playbook'))).toBe(false);

    const emptyDist = makeTempDir('playbook-empty-');
    expect(() =>
      generatePlaybook({
        distDir: emptyDist,
        content: {
          games: { chapters: [] },
          system: PLAYBOOK_SYSTEM_CONTENT,
        },
      }),
    ).toThrowError(/games content must provide a non-empty chapters array/);
    expect(existsSync(join(emptyDist, 'playbook'))).toBe(false);
  });

  it('rejects malformed content and duplicate anchor ids', () => {
    const invalidIdDist = makeTempDir('playbook-bad-id-');
    expect(() =>
      generatePlaybook({
        distDir: invalidIdDist,
        content: {
          games: minimalContent('Bad_ID'),
          system: PLAYBOOK_SYSTEM_CONTENT,
        },
      }),
    ).toThrowError(/id must match/);
    expect(existsSync(join(invalidIdDist, 'playbook'))).toBe(false);

    const duplicateDist = makeTempDir('playbook-duplicate-');
    expect(() =>
      generatePlaybook({
        distDir: duplicateDist,
        content: {
          games: minimalContent('duplicate-id'),
          system: minimalContent('duplicate-id'),
        },
      }),
    ).toThrowError(/duplicate playbook anchor id: duplicate-id/);
    expect(existsSync(join(duplicateDist, 'playbook'))).toBe(false);

    const badBlockContent = {
      chapters: [
        {
          id: 'game-invalid',
          order: 0,
          title: 'Invalid',
          entries: [
            {
              id: 'game-invalid-entry',
              order: 0,
              title: 'Invalid',
              blocks: [{ kind: 'video', text: 'x' }],
            },
          ],
        },
      ],
    } as unknown as PlaybookContent;
    const badBlockDist = makeTempDir('playbook-bad-block-');
    expect(() =>
      generatePlaybook({
        distDir: badBlockDist,
        content: {
          games: badBlockContent,
          system: PLAYBOOK_SYSTEM_CONTENT,
        },
      }),
    ).toThrowError(/kind must be one of/);
    expect(existsSync(join(badBlockDist, 'playbook'))).toBe(false);

    const compose = () =>
      composePlaybookContent(
        { chapters: [] },
        PLAYBOOK_SYSTEM_CONTENT,
      );
    expect(compose).toThrowError(PlaybookGenerateError);
  });

  it('keeps an existing page untouched when rendering fails', () => {
    const dist = makeTempDir('playbook-sentinel-');
    mkdirSync(join(dist, 'playbook'), { recursive: true });
    writeFileSync(outputPath(dist), SENTINEL_PAGE);

    const externalLinkContent: PlaybookContent = {
      chapters: [
        {
          id: 'game-external',
          order: 0,
          title: 'External',
          entries: [
            {
              id: 'game-external-entry',
              order: 0,
              title: 'External',
              blocks: [
                {
                  kind: 'links',
                  items: [
                    { href: 'https://example.com/', label: 'outside' },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    expect(() =>
      generatePlaybook({
        distDir: dist,
        content: {
          games: externalLinkContent,
          system: PLAYBOOK_SYSTEM_CONTENT,
        },
      }),
    ).toThrowError(/playbook links must stay inside the site/);

    expect(readOutput(dist)).toBe(SENTINEL_PAGE);
    expect(readdirSync(join(dist, 'playbook'))).toEqual(['index.html']);
  });

  it('removes the temporary file when the atomic rename fails', () => {
    const dist = makeTempDir('playbook-rename-fails-');
    const playbookDir = join(dist, 'playbook');
    // A directory at the target path makes file -> path rename fail with EISDIR.
    mkdirSync(outputPath(dist), { recursive: true });

    expect(() => generatePlaybook({ distDir: dist })).toThrow();

    expect(readdirSync(playbookDir)).toEqual(['index.html']);
  });

  it('reports invalid arguments and base paths without writing output', () => {
    const unknownDist = makeTempDir('playbook-unknown-arg-');
    const unknown = runCli(['--dist', unknownDist, '--wat']);
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toMatch(/unknown option: --wat/);
    expect(existsSync(join(unknownDist, 'playbook'))).toBe(false);

    const missingValue = runCli(['--dist']);
    expect(missingValue.status).toBe(2);
    expect(missingValue.stderr).toMatch(/--dist needs a directory path/);

    const badBaseDist = makeTempDir('playbook-bad-base-');
    const badBase = runCli([
      '--dist',
      badBaseDist,
      '--base',
      'https://example.com/',
    ]);
    expect(badBase.status).not.toBe(0);
    expect(badBase.stderr).toMatch(/must be a path, not an absolute URL/);
    expect(existsSync(join(badBaseDist, 'playbook'))).toBe(false);

    const badEnvDist = makeTempDir('playbook-bad-env-');
    const badEnv = runCli(['--dist', badEnvDist], {
      PAGES_BASE_PATH: 'https://example.com/',
    });
    expect(badEnv.status).not.toBe(0);
    expect(badEnv.stderr).toMatch(/must be a path, not an absolute URL/);
    expect(existsSync(join(badEnvDist, 'playbook'))).toBe(false);

    const help = runCli(['--help']);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('Usage: tsx scripts/generate-playbook.ts');
  });
});

describe('playbook build wiring', () => {
  it('runs the generator with tsx after vite build and before generate-pwa', () => {
    const packageJson = JSON.parse(
      readFileSync(join(ROOT, 'package.json'), 'utf8'),
    ) as { scripts?: Record<string, string> };
    const steps = (packageJson.scripts?.build ?? '')
      .split('&&')
      .map((step) => step.trim());

    expect(steps).toEqual([
      'tsc --noEmit',
      'vite build',
      'tsx scripts/generate-playbook.ts',
      'node scripts/generate-pwa.mjs',
    ]);
  });
});
