import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PRE_COMMIT_ASSET_DIR,
  PRE_COMMIT_MANIFEST_FILENAME,
  PRE_COMMIT_VERSION,
  readPreCommitManifest,
  verifyPreCommitSource,
} from '../../scripts/lib/precommit-bootstrap.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ASSET_DIR = join(ROOT, ...PRE_COMMIT_ASSET_DIR.split('/'));
const MANIFEST_PATH = join(ASSET_DIR, PRE_COMMIT_MANIFEST_FILENAME);
const WHEELHOUSE_DIR = join(ASSET_DIR, 'wheelhouse');
const GET_PIP_PATH = join(ASSET_DIR, 'get-pip.py');

/** Top-level and transitive runtime dependencies of pinned pre-commit 4.7.0. */
const REQUIRED_PACKAGES = [
  'cfgv',
  'distlib',
  'filelock',
  'identify',
  'nodeenv',
  'packaging',
  'pip',
  'platformdirs',
  'pre_commit',
  'python_discovery',
  'pyyaml',
  'typing_extensions',
  'virtualenv',
];

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function wheelPackageName(filename: string): string {
  return filename.slice(0, filename.indexOf('-')).toLowerCase();
}

describe('committed offline pre-commit assets', () => {
  it('ships a manifest pinned to pre-commit 4.7.0 in the default asset directory', () => {
    expect(existsSync(MANIFEST_PATH)).toBe(true);
    expect(existsSync(GET_PIP_PATH)).toBe(true);
    expect(existsSync(WHEELHOUSE_DIR)).toBe(true);
    expect(statSync(GET_PIP_PATH).isFile()).toBe(true);

    const manifest = readPreCommitManifest();
    expect(manifest.preCommitVersion).toBe('4.7.0');
    expect(manifest.preCommitVersion).toBe(PRE_COMMIT_VERSION);
    expect(manifest.files.map((file) => file.path)).toContain('get-pip.py');
    expect(
      manifest.files.filter(
        (file) => file.path.startsWith('wheelhouse/') && file.path.endsWith('.whl'),
      ).length,
    ).toBeGreaterThan(0);
  });

  it('passes default source verification with matching per-file sha256 hashes', () => {
    const verified = verifyPreCommitSource();

    expect(verified.manifest.preCommitVersion).toBe('4.7.0');
    expect(verified.sourceDir).toBe(ASSET_DIR);
    expect(verified.manifestPath).toBe(MANIFEST_PATH);
    expect(verified.files.length).toBe(verified.manifest.files.length);

    for (const file of verified.files) {
      expect(file.hostPath).toBe(join(ASSET_DIR, ...file.path.split('/')));
      expect(existsSync(file.hostPath)).toBe(true);
      expect(statSync(file.hostPath).isFile()).toBe(true);
      expect(sha256(file.hostPath)).toBe(file.sha256);
    }
  });

  it('bootstraps pip from the adjacent wheelhouse without an index', () => {
    const getPip = readFileSync(GET_PIP_PATH, 'utf8');

    expect(getPip).toContain('--no-index');
    expect(getPip).toContain('"wheelhouse"');
  });

  it('lists every wheel file on disk and covers all pinned dependencies', () => {
    const manifest = readPreCommitManifest();
    const manifestWheels = manifest.files
      .map((file) => file.path)
      .filter((filePath) => filePath.startsWith('wheelhouse/'))
      .sort();
    const diskWheels = readdirSync(WHEELHOUSE_DIR)
      .filter((name) => name.endsWith('.whl'))
      .sort()
      .map((name) => `wheelhouse/${name}`);

    expect(manifestWheels).toEqual(diskWheels);
    expect(manifestWheels).toContain(
      'wheelhouse/pre_commit-4.7.0-py2.py3-none-any.whl',
    );

    const packaged = manifestWheels.map((filePath) =>
      wheelPackageName(filePath.slice('wheelhouse/'.length)),
    );
    for (const packageName of REQUIRED_PACKAGES) {
      expect(packaged, `missing ${packageName} wheel`).toContain(packageName);
    }
  });
});
