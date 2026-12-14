import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import config, * as viteConfig from '../../vite.config';

/**
 * Structural guard for the Phaser removal (#1207), replacing the old test that
 * pinned the arcade-physics alias. The package manifests must not declare or
 * lock Phaser, the Vite config must not alias or import Phaser, the source tree
 * must not import Phaser or reference the deleted adapter, and the shared game
 * tests must not mock a runtime that no longer exists.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHARED_GAME_TESTS = [
  'report-history-games.test.ts',
  'daily-wiring.test.ts',
  'daily-start.test.ts',
  'challenge-start.test.ts',
] as const;
const DEPENDENCY_SECTIONS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

interface PackageEntry {
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
}

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as Record<
    string,
    unknown
  >;
}

function isPhaserName(name: string): boolean {
  return name.toLowerCase() === 'phaser';
}

/** List every dependency declaration named Phaser in a package entry. */
function phaserDeclarations(entry: PackageEntry | undefined): string[] {
  if (entry === undefined) {
    return [];
  }
  return DEPENDENCY_SECTIONS.flatMap((section) =>
    Object.keys(entry[section] ?? {})
      .filter(isPhaserName)
      .map((name) => `${section}.${name}`),
  );
}

/** Package paths in package-lock v2/v3 that install the Phaser package. */
function phaserPackagePaths(packages: Record<string, unknown>): string[] {
  return Object.keys(packages).filter((path) => {
    const segments = path.split('/');
    const nodeModulesIndex = segments.lastIndexOf('node_modules');
    return (
      nodeModulesIndex >= 0 &&
      segments.length === nodeModulesIndex + 2 &&
      isPhaserName(segments[nodeModulesIndex + 1] ?? '')
    );
  });
}

function listSourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      files.push(...listSourceFiles(path));
    } else if (entry.endsWith('.ts')) {
      files.push(path);
    }
  }
  return files;
}

/** Drop comments so a commented-out import or adapter mention is ignored. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** Render the runtime Vite alias shape as text so RegExp entries stay visible. */
function aliasText(alias: unknown): string {
  if (alias === undefined || alias === null) {
    return '';
  }
  if (typeof alias === 'string') {
    return alias;
  }
  if (alias instanceof RegExp) {
    return alias.source;
  }
  if (Array.isArray(alias)) {
    return alias.map(aliasText).join('\n');
  }
  if (typeof alias === 'object') {
    return Object.entries(alias)
      .map(([key, value]) => `${key}:${aliasText(value)}`)
      .join('\n');
  }
  return String(alias);
}

describe('Phaser removal guard (#1207)', () => {
  it('removes the Phaser dependency from package.json', () => {
    const manifest = readJson('package.json');
    expect(phaserDeclarations(manifest as PackageEntry)).toEqual([]);
  });

  it('removes Phaser package entries and dependencies from package-lock.json', () => {
    const lock = readJson('package-lock.json');
    const packages = (lock.packages ?? {}) as Record<string, PackageEntry>;

    expect(phaserPackagePaths(packages)).toEqual([]);
    expect(phaserDeclarations(packages[''])).toEqual([]);

    const carriers = Object.entries(packages).flatMap(([path, entry]) =>
      phaserDeclarations(entry).map(
        (declaration) => `${path || '<root>'}: ${declaration}`,
      ),
    );
    expect(carriers).toEqual([]);

    const legacyDependencies = (lock.dependencies ?? {}) as Record<
      string,
      unknown
    >;
    expect(Object.keys(legacyDependencies).filter(isPhaserName)).toEqual([]);
  });

  it('removes the Phaser alias and constants from the Vite config', () => {
    const source = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8');
    expect(source).not.toMatch(/phaser/i);

    const exportedConstants = Object.keys(viteConfig).filter((key) =>
      /^PHASER/i.test(key),
    );
    expect(exportedConstants).toEqual([]);
    expect(aliasText(config.resolve?.alias)).not.toMatch(/phaser/i);
  });

  it('removes Phaser imports and the old adapter references from src', () => {
    const files = listSourceFiles(join(ROOT, 'src'));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const relativePath = file.slice(ROOT.length + 1);
      const source = stripComments(readFileSync(file, 'utf8'));
      expect(source, relativePath).not.toMatch(
        /(?:from|import|require\()\s*\(?\s*['"]phaser['"]/,
      );
      if (!relativePath.endsWith('.test.ts')) {
        expect(source, relativePath).not.toContain('phaser2d');
        expect(source, relativePath).not.toContain('createPhaser2DGame');
      }
    }

    expect(existsSync(join(ROOT, 'src', 'engine', 'phaser2d.ts'))).toBe(false);
  });

  it('stops mocking the removed adapter in the shared game tests', () => {
    for (const file of SHARED_GAME_TESTS) {
      const source = readFileSync(join(ROOT, 'tests', 'unit', file), 'utf8');
      expect(source, file).not.toContain('phaser2d');
      expect(source, file).not.toContain('createPhaser2DGame');
      expect(source, file).not.toContain('两套 runtime mock');
    }
  });
});
