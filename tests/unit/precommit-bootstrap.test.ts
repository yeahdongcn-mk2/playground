import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CI_PRE_COMMIT_SOURCE_DIR,
  PRE_COMMIT_ASSET_DIR,
  PRE_COMMIT_INSTALL_FAILURE_MESSAGE,
  PRE_COMMIT_MANIFEST_FILENAME,
  PRE_COMMIT_VERSION,
  PreCommitBootstrapError,
  buildPreCommitInstallCommand,
  parsePreCommitManifest,
  readPreCommitManifest,
  resolvePreCommitSource,
  validatePreCommitManifest,
  verifyPreCommitSource,
} from '../../scripts/lib/precommit-bootstrap.mjs';

const GET_PIP_CONTENTS = '# get-pip.py fixture\nprint("pip bootstrap")\n';
const PRE_COMMIT_WHEEL_CONTENTS = 'pre-commit wheel fixture\n';
const PYYAML_WHEEL_CONTENTS = 'pyyaml wheel fixture\n';

const FIXTURE_FILES: Record<string, string> = {
  'get-pip.py': GET_PIP_CONTENTS,
  'wheelhouse/pre_commit-4.7.0-py3-none-any.whl': PRE_COMMIT_WHEEL_CONTENTS,
  'wheelhouse/pyyaml-6.0.3-py3-none-any.whl': PYYAML_WHEEL_CONTENTS,
};

interface ManifestShape {
  preCommitVersion: string;
  files: { path: string; sha256: string }[];
}

interface SourceFixture {
  readonly dir: string;
  readonly manifest: ManifestShape;
}

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function sha256(contents: string | Buffer): string {
  return createHash('sha256').update(contents).digest('hex');
}

function manifestFor(
  contents: Record<string, string>,
  version = PRE_COMMIT_VERSION,
): ManifestShape {
  return {
    preCommitVersion: version,
    files: Object.entries(contents).map(([path, value]) => ({
      path,
      sha256: sha256(value),
    })),
  };
}

function createSourceFixture({
  version = PRE_COMMIT_VERSION,
  contents = FIXTURE_FILES,
  manifest = manifestFor(contents, version),
}: {
  version?: string;
  contents?: Record<string, string>;
  manifest?: ManifestShape;
} = {}): SourceFixture {
  const dir = mkdtempSync(join(tmpdir(), 'precommit-bootstrap-'));
  tempDirs.push(dir);
  for (const [relativePath, value] of Object.entries(contents)) {
    const path = join(dir, ...relativePath.split('/'));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  }
  writeFileSync(join(dir, PRE_COMMIT_MANIFEST_FILENAME), JSON.stringify(manifest));
  return { dir, manifest };
}

function writeManifest(dir: string, manifest: ManifestShape): void {
  writeFileSync(join(dir, PRE_COMMIT_MANIFEST_FILENAME), JSON.stringify(manifest));
}

function capturedError(action: () => unknown): PreCommitBootstrapError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(PreCommitBootstrapError);
    return error as PreCommitBootstrapError;
  }
  throw new Error('expected action to throw PreCommitBootstrapError');
}

describe('offline pre-commit bootstrap constants', () => {
  it('pins the pre-commit version and names the default offline source', () => {
    expect(PRE_COMMIT_VERSION).toBe('4.7.0');
    expect(PRE_COMMIT_ASSET_DIR).toBe('scripts/precommit');
    expect(CI_PRE_COMMIT_SOURCE_DIR).toBe('CI_PRE_COMMIT_SOURCE_DIR');
    expect(PRE_COMMIT_MANIFEST_FILENAME).toBe('manifest.json');
  });
});

describe('pre-commit manifest parsing and validation', () => {
  it('accepts a valid manifest and returns a frozen normalized copy', () => {
    const fixture = createSourceFixture();
    const parsed = parsePreCommitManifest(JSON.stringify(fixture.manifest));

    expect(parsed).toEqual(fixture.manifest);
    expect(parsed.preCommitVersion).toBe('4.7.0');
    expect(parsed.files.map((file) => file.path)).toEqual([
      'get-pip.py',
      'wheelhouse/pre_commit-4.7.0-py3-none-any.whl',
      'wheelhouse/pyyaml-6.0.3-py3-none-any.whl',
    ]);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed.files)).toBe(true);
    expect(validatePreCommitManifest(fixture.manifest)).toEqual(fixture.manifest);
  });

  it('rejects invalid JSON with the manifest label', () => {
    const error = capturedError(() =>
      parsePreCommitManifest('{', { label: 'Pre-commit manifest /tmp/bad.json' }),
    );

    expect(error.message).toContain('Pre-commit manifest /tmp/bad.json');
    expect(error.message).toContain('not valid JSON');
  });

  it('rejects a non-object manifest or a missing version field', () => {
    expect(capturedError(() => validatePreCommitManifest([])).message).toContain(
      'JSON object',
    );
    expect(
      capturedError(() => validatePreCommitManifest({ files: [] })).message,
    ).toContain('preCommitVersion');
  });

  it('rejects empty files, bad hashes, duplicate paths and unsafe paths', () => {
    const valid = manifestFor(FIXTURE_FILES);
    const cases: [unknown, RegExp][] = [
      [{ preCommitVersion: PRE_COMMIT_VERSION, files: [] }, /non-empty "files" array/],
      [
        {
          ...valid,
          files: [{ path: 'get-pip.py', sha256: 'abc' }],
        },
        /64-character lowercase hex sha256/,
      ],
      [
        {
          ...valid,
          files: [
            ...valid.files,
            { path: 'get-pip.py', sha256: sha256('duplicate') },
          ],
        },
        /more than once/,
      ],
      [
        {
          ...valid,
          files: [{ path: '../escape.py', sha256: sha256('x') }],
        },
        /clean POSIX relative path/,
      ],
      [
        {
          ...valid,
          files: [{ path: '/absolute.py', sha256: sha256('x') }],
        },
        /clean POSIX relative path/,
      ],
      [
        {
          ...valid,
          files: [{ path: 'wheelhouse\\evil.whl', sha256: sha256('x') }],
        },
        /clean POSIX relative path/,
      ],
    ];

    for (const [candidate, pattern] of cases) {
      expect(
        capturedError(() => validatePreCommitManifest(candidate)).message,
      ).toMatch(pattern);
    }
  });

  it('rejects a manifest that pins another pre-commit version with the source hint', () => {
    const mismatch = {
      ...manifestFor(FIXTURE_FILES),
      preCommitVersion: '4.6.0',
    };
    const error = capturedError(() => validatePreCommitManifest(mismatch));

    expect(error.message).toContain('4.6.0');
    expect(error.message).toContain('pre-commit==4.7.0');
    expect(error.message).toContain(CI_PRE_COMMIT_SOURCE_DIR);
  });
});

describe('offline pre-commit source verification', () => {
  it('verifies every listed file against its sha256 and reports host paths', () => {
    const fixture = createSourceFixture();
    const verified = verifyPreCommitSource({ sourceDir: fixture.dir });

    expect(verified.manifest).toEqual(fixture.manifest);
    expect(verified.manifestPath).toBe(
      join(fixture.dir, PRE_COMMIT_MANIFEST_FILENAME),
    );
    expect(verified.sourceDir).toBe(fixture.dir);
    expect(verified.files).toEqual(
      fixture.manifest.files.map((file) => ({
        ...file,
        hostPath: join(fixture.dir, ...file.path.split('/')),
      })),
    );
    expect(readPreCommitManifest({ sourceDir: fixture.dir })).toEqual(
      fixture.manifest,
    );
  });

  it('rejects a tampered file with both hashes and the source override hint', () => {
    const fixture = createSourceFixture();
    writeFileSync(join(fixture.dir, 'get-pip.py'), 'tampered\n');
    const error = capturedError(() =>
      verifyPreCommitSource({ sourceDir: fixture.dir }),
    );

    expect(error.message).toContain('"get-pip.py"');
    expect(error.message).toContain('sha256 mismatch');
    expect(error.message).toContain(sha256(GET_PIP_CONTENTS));
    expect(error.message).toContain(sha256('tampered\n'));
    expect(error.message).toContain(CI_PRE_COMMIT_SOURCE_DIR);
  });

  it('rejects a missing listed file and names the file and source directory', () => {
    const fixture = createSourceFixture();
    rmSync(join(fixture.dir, 'get-pip.py'));
    const error = capturedError(() =>
      verifyPreCommitSource({ sourceDir: fixture.dir }),
    );

    expect(error.message).toContain('"get-pip.py"');
    expect(error.message).toContain(fixture.dir);
    expect(error.message).toContain(CI_PRE_COMMIT_SOURCE_DIR);
  });

  it('rejects a source directory without a manifest and hints at the override', () => {
    const emptyDir = mkdtempSync(join(tmpdir(), 'precommit-empty-'));
    tempDirs.push(emptyDir);
    const error = capturedError(() =>
      verifyPreCommitSource({ sourceDir: emptyDir }),
    );

    expect(error.message).toContain(PRE_COMMIT_MANIFEST_FILENAME);
    expect(error.message).toContain(emptyDir);
    expect(error.message).toContain(CI_PRE_COMMIT_SOURCE_DIR);
  });

  it('rejects a manifest missing get-pip.py or any wheelhouse wheel', () => {
    const fixture = createSourceFixture();
    writeManifest(fixture.dir, {
      preCommitVersion: PRE_COMMIT_VERSION,
      files: [
        {
          path: 'wheelhouse/pre_commit-4.7.0-py3-none-any.whl',
          sha256: sha256(PRE_COMMIT_WHEEL_CONTENTS),
        },
      ],
    });
    const missingGetPip = capturedError(() =>
      verifyPreCommitSource({ sourceDir: fixture.dir }),
    );
    expect(missingGetPip.message).toContain('does not list get-pip.py');
    expect(missingGetPip.message).toContain(CI_PRE_COMMIT_SOURCE_DIR);

    writeManifest(fixture.dir, {
      preCommitVersion: PRE_COMMIT_VERSION,
      files: [{ path: 'get-pip.py', sha256: sha256(GET_PIP_CONTENTS) }],
    });
    const missingWheel = capturedError(() =>
      verifyPreCommitSource({ sourceDir: fixture.dir }),
    );
    expect(missingWheel.message).toContain(
      'does not list any .whl file under wheelhouse/',
    );
    expect(missingWheel.message).toContain(CI_PRE_COMMIT_SOURCE_DIR);
  });

  it('rejects an unlisted wheel in the wheelhouse', () => {
    const fixture = createSourceFixture();
    const extraWheel = 'wheelhouse/unlisted-1.0.0-py3-none-any.whl';
    writeFileSync(join(fixture.dir, ...extraWheel.split('/')), 'extra wheel\n');
    const error = capturedError(() =>
      verifyPreCommitSource({ sourceDir: fixture.dir }),
    );

    expect(error.message).toContain(extraWheel);
    expect(error.message).toContain('not listed');
    expect(error.message).toContain(CI_PRE_COMMIT_SOURCE_DIR);
  });

  it('rejects unlisted files anywhere in the source directory tree', () => {
    const fixture = createSourceFixture();
    writeFileSync(join(fixture.dir, 'extra.py'), 'extra file\n');
    const nestedPath = join(fixture.dir, 'wheelhouse', 'nested', 'notes.txt');
    mkdirSync(dirname(nestedPath), { recursive: true });
    writeFileSync(nestedPath, 'nested extra file\n');
    const error = capturedError(() =>
      verifyPreCommitSource({ sourceDir: fixture.dir }),
    );

    expect(error.message).toContain('"extra.py"');
    expect(error.message).toContain('"wheelhouse/nested/notes.txt"');
    expect(error.message).toContain(CI_PRE_COMMIT_SOURCE_DIR);
  });

  it('verifies the repository default scripts/precommit source', () => {
    const verified = verifyPreCommitSource();

    expect(verified.sourceDir.endsWith(PRE_COMMIT_ASSET_DIR)).toBe(true);
    expect(verified.manifest.preCommitVersion).toBe(PRE_COMMIT_VERSION);
    expect(verified.files.length).toBe(verified.manifest.files.length);
  });

  it('rejects a version mismatch in the source manifest', () => {
    const fixture = createSourceFixture({ version: '4.6.0' });
    const error = capturedError(() =>
      verifyPreCommitSource({ sourceDir: fixture.dir }),
    );

    expect(error.message).toContain(join(fixture.dir, PRE_COMMIT_MANIFEST_FILENAME));
    expect(error.message).toContain('4.6.0');
    expect(error.message).toContain('pre-commit==4.7.0');
    expect(error.message).toContain(CI_PRE_COMMIT_SOURCE_DIR);
  });
});

describe('offline pre-commit source resolution', () => {
  const repoRoot = '/home/tester/work/plan-1529-implement-0';

  it('maps the default scripts/precommit directory to /work', () => {
    expect(resolvePreCommitSource({ repoRoot, env: {} })).toEqual({
      hostPath: join(repoRoot, PRE_COMMIT_ASSET_DIR),
      containerPath: '/work/scripts/precommit',
      inRepo: true,
      relativePath: 'scripts/precommit',
      mount: null,
      fromEnv: false,
    });
  });

  it('maps relative and absolute in-repo overrides to /work without a mount', () => {
    const relativeSource = resolvePreCommitSource({
      repoRoot,
      env: { [CI_PRE_COMMIT_SOURCE_DIR]: 'vendor/precommit' },
    });
    expect(relativeSource).toEqual({
      hostPath: join(repoRoot, 'vendor/precommit'),
      containerPath: '/work/vendor/precommit',
      inRepo: true,
      relativePath: 'vendor/precommit',
      mount: null,
      fromEnv: true,
    });

    const absoluteSource = resolvePreCommitSource({
      repoRoot,
      env: { [CI_PRE_COMMIT_SOURCE_DIR]: `${repoRoot}/local/precommit` },
    });
    expect(absoluteSource).toEqual({
      hostPath: join(repoRoot, 'local/precommit'),
      containerPath: '/work/local/precommit',
      inRepo: true,
      relativePath: 'local/precommit',
      mount: null,
      fromEnv: true,
    });
  });

  it('returns a read-only mount descriptor for an outside-repo host directory', () => {
    const outside = '/opt/precommit-assets';
    expect(
      resolvePreCommitSource({
        repoRoot,
        env: { [CI_PRE_COMMIT_SOURCE_DIR]: outside },
      }),
    ).toEqual({
      hostPath: outside,
      containerPath: outside,
      inRepo: false,
      relativePath: null,
      mount: { source: outside, target: outside },
      fromEnv: true,
    });
  });

  it('treats a sibling directory sharing the repo prefix as outside', () => {
    const sibling = `${repoRoot}-copy/precommit`;
    const source = resolvePreCommitSource({
      repoRoot,
      env: { [CI_PRE_COMMIT_SOURCE_DIR]: sibling },
    });

    expect(source.inRepo).toBe(false);
    expect(source.mount).toEqual({ source: sibling, target: sibling });
  });

  it('ignores a blank override and lets an explicit sourceDir win', () => {
    const blank = resolvePreCommitSource({
      repoRoot,
      env: { [CI_PRE_COMMIT_SOURCE_DIR]: '   ' },
    });
    expect(blank.hostPath).toBe(join(repoRoot, PRE_COMMIT_ASSET_DIR));
    expect(blank.fromEnv).toBe(false);

    const explicit = resolvePreCommitSource({
      repoRoot,
      env: { [CI_PRE_COMMIT_SOURCE_DIR]: '/opt/precommit-assets' },
      sourceDir: 'vendor/precommit',
    });
    expect(explicit.hostPath).toBe(join(repoRoot, 'vendor/precommit'));
    expect(explicit.containerPath).toBe('/work/vendor/precommit');
    expect(explicit.inRepo).toBe(true);
    expect(explicit.fromEnv).toBe(false);
  });
});

describe('offline pre-commit install command', () => {
  it('bootstraps pip and installs the pinned version from local wheels only', () => {
    const command = buildPreCommitInstallCommand();

    expect(command).toContain(
      '/usr/bin/python3 /work/scripts/precommit/get-pip.py --user --break-system-packages',
    );
    expect(command).toContain(
      '/usr/bin/python3 -m pip install --user --break-system-packages ' +
        '--no-index --find-links /work/scripts/precommit/wheelhouse pre-commit==4.7.0',
    );
    expect(command).toContain('/tmp/.local/bin/pre-commit --version');
    expect(command).not.toMatch(/\bcurl\b/);
    expect(command).not.toContain('bootstrap.pypa.io');
    expect(command).not.toContain('http://');
    expect(command).not.toContain('https://');
    expect(command.indexOf('get-pip.py')).toBeLessThan(
      command.indexOf('-m pip install'),
    );
    expect(command.indexOf('-m pip install')).toBeLessThan(
      command.indexOf('--version'),
    );
    expect(command).toContain(PRE_COMMIT_INSTALL_FAILURE_MESSAGE);
    expect(command).toContain('exit "$status"');
  });

  it('names the local source override in the failure message', () => {
    expect(PRE_COMMIT_INSTALL_FAILURE_MESSAGE).toContain('pre-commit==4.7.0');
    expect(PRE_COMMIT_INSTALL_FAILURE_MESSAGE).toContain(
      CI_PRE_COMMIT_SOURCE_DIR,
    );
    expect(PRE_COMMIT_INSTALL_FAILURE_MESSAGE).not.toContain('curl');
    expect(PRE_COMMIT_INSTALL_FAILURE_MESSAGE).not.toContain('bootstrap.pypa.io');
  });

  it('threads custom container source, prefix and interpreter paths through', () => {
    const command = buildPreCommitInstallCommand({
      sourceDir: '/work/custom/precommit assets',
      prefix: '/home/tester/.local',
      python: '/opt/python3.12/bin/python3',
    });

    expect(command).toContain(
      "/opt/python3.12/bin/python3 '/work/custom/precommit assets/get-pip.py' " +
        '--user --break-system-packages',
    );
    expect(command).toContain(
      "--no-index --find-links '/work/custom/precommit assets/wheelhouse' " +
        'pre-commit==4.7.0',
    );
    expect(command).toContain('/home/tester/.local/bin/pre-commit --version');
  });

  it('builds the command from a resolved source container path', () => {
    const source = resolvePreCommitSource({
      repoRoot: '/home/tester/repo',
      env: {},
    });
    const command = buildPreCommitInstallCommand({
      sourceDir: source.containerPath,
    });

    expect(command).toContain(
      '/work/scripts/precommit/get-pip.py --user --break-system-packages',
    );
    expect(command).toContain(
      '--find-links /work/scripts/precommit/wheelhouse pre-commit==4.7.0',
    );
  });

  it('rejects relative container source or prefix paths', () => {
    expect(() =>
      buildPreCommitInstallCommand({ sourceDir: 'scripts/precommit' }),
    ).toThrow(/absolute container path/);
    expect(() => buildPreCommitInstallCommand({ prefix: '.local' })).toThrow(
      /absolute container path/,
    );
  });
});
