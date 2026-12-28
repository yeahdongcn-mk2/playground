#!/usr/bin/env tsx
/**
 * Build-time generator for the static playbook page (#2164 t3).
 *
 * This CLI is the write side of the playbook contract implemented by
 * `scripts/playbook/types.ts`, `scripts/playbook/content/*` and
 * `scripts/playbook/render.ts`. It composes the two content modules (games
 * first, then system, each in canonical order), renders one complete HTML
 * document with the shared renderer and atomically writes it to
 * `<dist>/playbook/index.html`.
 *
 * Usage:
 *
 *   tsx scripts/generate-playbook.ts [--dist <dir>] [--base <path>]
 *
 * `--dist` defaults to `dist` relative to the current working directory.
 * `--base` overrides `PAGES_BASE_PATH`; when omitted, the environment variable
 * is read with the same validation and normalization as the Pages deployment
 * contract, defaulting to `/`. The optional flags exist so tests can drive
 * temporary directories.
 *
 * The page is generated completely in memory before the first filesystem
 * write: an invalid argument, base path, content module or render throws before
 * anything is created. The final write uses a temporary file in the target
 * directory followed by an atomic rename, so a failure never leaves a partial
 * `index.html` behind and a failed run leaves an existing page untouched.
 * Success prints one line to stdout:
 *
 *   Playbook build OK: <dist>/playbook/index.html
 *
 * Exit codes: 0 page written, 1 invalid content / base / render / I/O error,
 * 2 usage error.
 */

import { randomBytes } from 'node:crypto';
import {
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolvePagesBasePath } from './lib/pages-deploy.mjs';
import { renderPlaybookPage } from './playbook/render';
import { PLAYBOOK_GAMES_CONTENT } from './playbook/content/games';
import { PLAYBOOK_SYSTEM_CONTENT } from './playbook/content/system';
import {
  PLAYBOOK_ANCHOR_ID_PATTERN,
  PLAYBOOK_BODY_BLOCK_KINDS,
  sortPlaybookChapters,
  type PlaybookContent,
} from './playbook/types';

/** Default build output directory, relative to the caller's cwd. */
const DEFAULT_DIST_DIR = 'dist';

/** Fixed relative location of the generated page inside the build output. */
const PLAYBOOK_OUTPUT_SEGMENTS = ['playbook', 'index.html'] as const;

const USAGE = `Usage: tsx scripts/generate-playbook.ts [options]

Generate the static playbook page into a built dist directory:

  <dist>/playbook/index.html

Options:
  --dist <dir>    built output directory (default: dist)
  --base <path>   deployment base path (default: PAGES_BASE_PATH or /)
  -h, --help      show this help

Exit codes: 0 page written, 1 invalid content / base / render / I/O error,
            2 usage error.`;

/** Raised for an invalid generator argument, content value or write. */
export class PlaybookGenerateError extends Error {
  /** @param {string} message */
  constructor(message: string) {
    super(message);
    this.name = 'PlaybookGenerateError';
  }
}

/** The two independent content modules the playbook is composed from. */
export interface PlaybookContentSources {
  readonly games: PlaybookContent | undefined;
  readonly system: PlaybookContent | undefined;
}

/** Input accepted by {@link generatePlaybook}. */
export interface GeneratePlaybookOptions {
  /** Build output directory; the page is written under `playbook/`. */
  readonly distDir: string;
  /**
   * Deployment base path. Defaults to `/`; the CLI resolves
   * `PAGES_BASE_PATH` before calling this function.
   */
  readonly basePath?: string;
  /** Content sources; defaults to the shipped games and system modules. */
  readonly content?: PlaybookContentSources;
}

/** Parsed command-line options. */
export interface PlaybookCliOptions {
  readonly distDir: string;
  readonly base: string | null;
  readonly help: boolean;
}

/** Runtime dependencies of the CLI entry point, injectable for tests. */
export interface PlaybookCliRuntime {
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
  readonly logger?: Pick<Console, 'log' | 'error'>;
}

/** Result of a successful generation. */
export interface GeneratedPlaybook {
  readonly html: string;
  readonly outputPath: string;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireNonEmptyString(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new PlaybookGenerateError(`${path} must be a non-empty string`);
  }
  return value;
}

function requireString(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    throw new PlaybookGenerateError(`${path} must be a string`);
  }
  return value;
}

function requireRecord(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new PlaybookGenerateError(`${path} must be an object`);
  }
  return value;
}

function requireStringArray(value: unknown, path: string): readonly string[] {
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== 'string')
  ) {
    throw new PlaybookGenerateError(`${path} must be an array of strings`);
  }
  return value as readonly string[];
}

function validateBlock(block: unknown, path: string): void {
  const record = requireRecord(block, path);
  const kind = record.kind;
  if (
    typeof kind !== 'string' ||
    !(PLAYBOOK_BODY_BLOCK_KINDS as readonly string[]).includes(kind)
  ) {
    throw new PlaybookGenerateError(
      `${path}.kind must be one of ${PLAYBOOK_BODY_BLOCK_KINDS.join(', ')}`,
    );
  }

  switch (kind) {
    case 'paragraph':
    case 'code':
    case 'note':
      requireString(record.text, `${path}.text`);
      return;
    case 'list': {
      if (
        record.ordered !== undefined &&
        typeof record.ordered !== 'boolean'
      ) {
        throw new PlaybookGenerateError(`${path}.ordered must be a boolean`);
      }
      if (!Array.isArray(record.items)) {
        throw new PlaybookGenerateError(`${path}.items must be an array`);
      }
      record.items.forEach((item, index) => {
        requireString(item, `${path}.items[${index}]`);
      });
      return;
    }
    case 'links': {
      if (!Array.isArray(record.items)) {
        throw new PlaybookGenerateError(`${path}.items must be an array`);
      }
      record.items.forEach((item, index) => {
        const link = requireRecord(item, `${path}.items[${index}]`);
        requireString(link.href, `${path}.items[${index}].href`);
        requireString(link.label, `${path}.items[${index}].label`);
      });
      return;
    }
    case 'table': {
      if (record.caption !== undefined) {
        requireString(record.caption, `${path}.caption`);
      }
      requireStringArray(record.columns, `${path}.columns`);
      if (!Array.isArray(record.rows)) {
        throw new PlaybookGenerateError(`${path}.rows must be an array`);
      }
      record.rows.forEach((row, rowIndex) => {
        requireStringArray(row, `${path}.rows[${rowIndex}]`);
      });
      return;
    }
  }
}

function validateOrderedItem(
  item: unknown,
  path: string,
  seen: Set<string>,
): Record<string, unknown> {
  const record = requireRecord(item, path);
  const id = record.id;
  if (
    typeof id !== 'string' ||
    !PLAYBOOK_ANCHOR_ID_PATTERN.test(id)
  ) {
    throw new PlaybookGenerateError(
      `${path}.id must match ${String(PLAYBOOK_ANCHOR_ID_PATTERN)}`,
    );
  }
  if (seen.has(id)) {
    throw new PlaybookGenerateError(
      `duplicate playbook anchor id: ${id} (${path})`,
    );
  }
  seen.add(id);
  const order = record.order;
  if (typeof order !== 'number' || !Number.isFinite(order)) {
    throw new PlaybookGenerateError(`${path}.order must be a finite number`);
  }
  requireNonEmptyString(record.title, `${path}.title`);
  return record;
}

function validatePlaybookModule(
  label: string,
  content: unknown,
  seen: Set<string>,
): asserts content is PlaybookContent {
  if (!isRecord(content)) {
    throw new PlaybookGenerateError(`missing ${label} content`);
  }
  const chapters = content.chapters;
  if (!Array.isArray(chapters) || chapters.length === 0) {
    throw new PlaybookGenerateError(
      `${label} content must provide a non-empty chapters array`,
    );
  }
  chapters.forEach((chapterValue, chapterIndex) => {
    const path = `${label}.chapters[${chapterIndex}]`;
    const chapter = validateOrderedItem(chapterValue, path, seen);
    if (chapter.summary !== undefined) {
      requireString(chapter.summary, `${path}.summary`);
    }
    if (!Array.isArray(chapter.entries)) {
      throw new PlaybookGenerateError(`${path}.entries must be an array`);
    }
    chapter.entries.forEach((entryValue, entryIndex) => {
      const entryPath = `${path}.entries[${entryIndex}]`;
      const entry = validateOrderedItem(entryValue, entryPath, seen);
      if (!Array.isArray(entry.blocks)) {
        throw new PlaybookGenerateError(`${entryPath}.blocks must be an array`);
      }
      entry.blocks.forEach((block, blockIndex) => {
        validateBlock(block, `${entryPath}.blocks[${blockIndex}]`);
      });
    });
  });
}

/**
 * Validate and combine the two content modules into one document content.
 *
 * Games chapters come first, then system chapters, each kept in its own
 * canonical `order` then `id` order. Their `order` values are renumbered
 * sequentially in that combined order because each module's orders start at
 * zero; feeding both modules to the renderer unchanged would interleave them.
 * Anchor ids stay unique across the whole document. The inputs are never
 * mutated.
 *
 * @param games content from `scripts/playbook/content/games`
 * @param system content from `scripts/playbook/content/system`
 * @returns combined content ready for `renderPlaybookPage`
 */
export function composePlaybookContent(
  games: PlaybookContent | undefined,
  system: PlaybookContent | undefined,
): PlaybookContent {
  const seen = new Set<string>();
  validatePlaybookModule('games', games, seen);
  validatePlaybookModule('system', system, seen);
  const chapters = [
    ...sortPlaybookChapters(games.chapters),
    ...sortPlaybookChapters(system.chapters),
  ].map((chapter, index) => ({ ...chapter, order: index }));
  return { chapters };
}

/**
 * Write one file by renaming a fully written temporary file beside it.
 *
 * The temporary file lives in the target directory (so the rename stays on
 * one filesystem) and is removed on any failure, leaving the target path
 * absent or unchanged.
 */
function writeFileAtomically(targetPath: string, contents: string): void {
  const directory = dirname(targetPath);
  mkdirSync(directory, { recursive: true });
  const temporaryPath = join(
    directory,
    `.index.html.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
  );
  try {
    writeFileSync(temporaryPath, contents, { encoding: 'utf8', flag: 'wx' });
    renameSync(temporaryPath, targetPath);
  } catch (error) {
    try {
      rmSync(temporaryPath, { force: true });
    } catch {
      // Keep the original write or rename error.
    }
    throw error;
  }
}

/**
 * Render and atomically write the playbook page.
 *
 * All validation, content composition and HTML rendering finish before the
 * output directory is created. A thrown error therefore writes no file and
 * leaves any existing page untouched.
 *
 * @param options output directory, base path and optional content sources
 * @returns the rendered HTML and the absolute output path
 */
export function generatePlaybook(
  options: GeneratePlaybookOptions,
): GeneratedPlaybook {
  if (typeof options.distDir !== 'string' || options.distDir.trim() === '') {
    throw new PlaybookGenerateError('dist directory must be a non-empty path');
  }
  const distDir = resolve(options.distDir);
  const basePath = resolvePagesBasePath({
    PAGES_BASE_PATH: options.basePath ?? '/',
  });
  const sources = options.content ?? {
    games: PLAYBOOK_GAMES_CONTENT,
    system: PLAYBOOK_SYSTEM_CONTENT,
  };
  const content = composePlaybookContent(sources.games, sources.system);
  const html = renderPlaybookPage({ content, basePath });
  const outputPath = join(
    distDir,
    ...PLAYBOOK_OUTPUT_SEGMENTS,
  );
  writeFileAtomically(outputPath, html);
  return { html, outputPath };
}

/**
 * Parse `--dist <dir>`, `--base <path>` and their `--flag=value` forms.
 *
 * `base` stays `null` when `--base` is absent so the CLI can fall back to
 * `PAGES_BASE_PATH` at run time.
 *
 * @param argv arguments after the script name
 * @param cwd working directory used to resolve relative dist paths
 */
export function parsePlaybookCliArgs(
  argv: readonly string[],
  cwd: string = process.cwd(),
): PlaybookCliOptions {
  const options: { distDir: string; base: string | null; help: boolean } = {
    distDir: resolve(cwd, DEFAULT_DIST_DIR),
    base: null,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? '';
    if (argument === '-h' || argument === '--help') {
      return { ...options, help: true };
    }
    if (argument === '--dist' || argument === '--base') {
      const value = argv[index + 1];
      if (value === undefined || value === '' || value.startsWith('-')) {
        throw new PlaybookGenerateError(
          argument === '--dist'
            ? '--dist needs a directory path'
            : '--base needs a path',
        );
      }
      if (argument === '--dist') {
        options.distDir = resolve(cwd, value);
      } else {
        options.base = value;
      }
      index += 1;
      continue;
    }
    if (argument.startsWith('--dist=')) {
      const value = argument.slice('--dist='.length);
      if (value === '' || value.startsWith('-')) {
        throw new PlaybookGenerateError('--dist needs a directory path');
      }
      options.distDir = resolve(cwd, value);
      continue;
    }
    if (argument.startsWith('--base=')) {
      const value = argument.slice('--base='.length);
      if (value === '' || value.startsWith('-')) {
        throw new PlaybookGenerateError('--base needs a path');
      }
      options.base = value;
      continue;
    }
    throw new PlaybookGenerateError(`unknown option: ${argument}`);
  }

  return options;
}

/**
 * Run the generator CLI and return a process exit code.
 *
 * @param argv arguments after the script name
 * @param runtime environment, working directory and logger overrides
 * @returns 0 written, 1 content/base/render/write error, 2 usage error
 */
export function runPlaybookCli(
  argv: readonly string[],
  runtime: PlaybookCliRuntime = {},
): number {
  const env = runtime.env ?? process.env;
  const cwd = runtime.cwd ?? process.cwd();
  const logger = runtime.logger ?? console;

  let options: PlaybookCliOptions;
  try {
    options = parsePlaybookCliArgs(argv, cwd);
  } catch (error) {
    logger.error(`error: ${describeError(error)}\n\n${USAGE}`);
    return 2;
  }

  if (options.help) {
    logger.log(USAGE);
    return 0;
  }

  try {
    const basePath =
      options.base === null
        ? resolvePagesBasePath(env)
        : resolvePagesBasePath({ PAGES_BASE_PATH: options.base });
    const generated = generatePlaybook({
      distDir: options.distDir,
      basePath,
      content: {
        games: PLAYBOOK_GAMES_CONTENT,
        system: PLAYBOOK_SYSTEM_CONTENT,
      },
    });
    logger.log(`Playbook build OK: ${generated.outputPath}`);
    return 0;
  } catch (error) {
    logger.error(`error: ${describeError(error)}`);
    return 1;
  }
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  process.exitCode = runPlaybookCli(process.argv.slice(2));
}
