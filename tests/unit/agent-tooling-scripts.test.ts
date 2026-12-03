import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The tooling scripts added for #520 are invoked through npm so callers do not
 * have to remember each file path. Keep that wiring in package.json, not in
 * the scripts: callers pass flags as `npm run <command> -- <args>`, so a
 * baked-in argument would silently shadow or combine with theirs.
 *
 * These cases only read repository files, never `node_modules`, so they keep
 * working on a fresh checkout before `npm ci`.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PACKAGE_JSON_PATH = 'package.json';

interface PackageJson {
  scripts?: Record<string, string>;
}

interface ToolingCommand {
  /** npm script name; it must not carry arguments. */
  readonly name: string;
  /** Repository-relative script the command runs. */
  readonly target: string;
}

const TOOLING_COMMANDS: readonly ToolingCommand[] = [
  { name: 'ci:container', target: 'scripts/run-ci-container.mjs' },
  { name: 'deps:worktree', target: 'scripts/worktree-deps.mjs' },
  { name: 'reclaim:root-owned', target: 'scripts/reclaim-root-owned.mjs' },
];

const PACKAGE = JSON.parse(
  readFileSync(join(ROOT, PACKAGE_JSON_PATH), 'utf8'),
) as PackageJson;
const SCRIPTS = PACKAGE.scripts ?? {};

/** The one exact command a tooling npm script may run. */
function expectedCommand(target: string): string {
  return `node ${target}`;
}

describe('agent tooling npm scripts', () => {
  it('wires each tooling command to its script entry point', () => {
    for (const { name, target } of TOOLING_COMMANDS) {
      expect(SCRIPTS[name], `${PACKAGE_JSON_PATH} should define ${name}`).toBe(
        expectedCommand(target),
      );
    }
  });

  it('points every command at a present scripts file', () => {
    for (const { name, target } of TOOLING_COMMANDS) {
      expect(SCRIPTS[name], `${name} should be wired to ${target}`).toBe(
        expectedCommand(target),
      );
      const targetPath = join(ROOT, target);
      expect(existsSync(targetPath), `${target} should exist`).toBe(true);
      expect(statSync(targetPath).isFile(), `${target} should be a regular file`).toBe(true);
    }
  });

  it('keeps arguments out of the command name and value', () => {
    for (const { name, target } of TOOLING_COMMANDS) {
      // `npm run <name> -- <args>` is the only way callers pass flags.
      expect(name, 'npm script names carry no arguments').toMatch(
        /^[a-z][a-z0-9]*(?::[a-z][a-z0-9-]*)*$/,
      );
      expect(
        (SCRIPTS[name] ?? '').split(/\s+/),
        `${name} should not bake arguments into the command`,
      ).toEqual(['node', target]);
    }
  });
});
