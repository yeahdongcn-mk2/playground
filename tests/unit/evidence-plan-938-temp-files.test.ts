import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  publishEvidence,
  removeTempFiles,
  trackTempFile,
  type PublishableTempFileRecord,
} from '../../evidence/plan-938/temp-files.mjs';

/**
 * Contract for the #938 capture's temporary-file bookkeeping and publish
 * rollback.
 *
 * The capture writes every PNG to `<final>.png.tmp`, registers it before the
 * assertions run, and only publishes after every phase passed. These cases
 * drive the real filesystem: a failed assertion must be cleanable without
 * overwriting committed evidence, a partial publish must restore the previous
 * PNGs and report, and cleanup must tolerate already missing files.
 */
let tempRoot: string;
let evidenceDir: string;
let rollbackDir: string;

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'plan-938-temp-files-'));
  evidenceDir = join(tempRoot, 'evidence');
  rollbackDir = join(evidenceDir, '.rollback');
  mkdirSync(evidenceDir, { recursive: true });
});

afterEach(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

/**
 * Write one committed evidence file and/or its staged `.tmp` sibling.
 *
 * `null` deliberately leaves that side absent, so a missing temp file or a
 * brand-new evidence file is part of the fixture rather than an accident.
 */
function createRecord(
  name: string,
  finalBytes: string | null,
  tempBytes: string | null,
): PublishableTempFileRecord {
  const path = join(evidenceDir, name);
  const tempPath = `${path}.tmp`;
  if (finalBytes !== null) {
    writeFileSync(path, finalBytes);
  }
  if (tempBytes !== null) {
    writeFileSync(tempPath, tempBytes);
  }
  return { name, path, tempPath };
}

describe('trackTempFile / removeTempFiles', () => {
  it('cleans a failed assertion without replacing committed evidence', () => {
    const file = createRecord(
      'after-focus-trap-1440x1000.png',
      'committed bytes',
      'new bytes',
    );
    const tempFiles = new Set<string>();

    expect(() => {
      expect(trackTempFile(tempFiles, file.tempPath)).toBe(file.tempPath);
      // Registration must precede the assertion: the throw below leaves the
      // path visible to the run-level cleanup, which removes it afterwards.
      expect(tempFiles.has(file.tempPath)).toBe(true);
      expect(existsSync(file.tempPath)).toBe(true);
      throw new Error('forced assertion failure');
    }).toThrow('forced assertion failure');

    expect(tempFiles.has(file.tempPath)).toBe(true);
    removeTempFiles(tempFiles);

    expect(existsSync(file.tempPath)).toBe(false);
    expect(readFileSync(file.path, 'utf8')).toBe('committed bytes');
    expect(tempFiles.size).toBe(0);
  });

  it('tolerates missing temp files and repeated cleanup', () => {
    const present = createRecord('present-320x640.png', null, 'staged');
    const missing = join(evidenceDir, 'missing-320x640.png.tmp');
    const tempFiles = new Set([present.tempPath, missing]);

    // Anti-tautology: the surviving fixture exists before cleanup runs.
    expect(existsSync(present.tempPath)).toBe(true);
    expect(existsSync(missing)).toBe(false);

    expect(() => removeTempFiles(tempFiles)).not.toThrow();
    expect(existsSync(present.tempPath)).toBe(false);

    // A later cleanup of an already missing file must stay quiet too (the
    // first call cleared its Set, so build a fresh one with the missing path).
    expect(() => removeTempFiles(new Set([missing]))).not.toThrow();
    expect(() => removeTempFiles(new Set([present.tempPath]))).not.toThrow();
  });

  it('rethrows unlink errors other than ENOENT', () => {
    const directory = join(evidenceDir, 'not-a-file.png.tmp');
    mkdirSync(directory);

    expect(() => removeTempFiles(new Set([directory]))).toThrow();
    expect(existsSync(directory)).toBe(true);
  });
});

describe('publishEvidence', () => {
  it('publishes every staged PNG and the report after all assertions passed', () => {
    const first = createRecord('a-1440x1000.png', 'old a', 'new a');
    const second = createRecord('b-320x640.png', 'old b', 'new b');
    const reportPath = join(evidenceDir, 'capture-report.json');
    const reportTempPath = `${reportPath}.tmp`;
    writeFileSync(reportPath, '{"generation":"old"}');
    writeFileSync(reportTempPath, '{"generation":"new"}');
    const tempFiles = new Set([
      first.tempPath,
      second.tempPath,
      reportTempPath,
    ]);

    publishEvidence({
      records: [first, second],
      reportTempPath,
      reportPath,
      rollbackDir,
      tempFiles,
    });

    expect(readFileSync(first.path, 'utf8')).toBe('new a');
    expect(readFileSync(second.path, 'utf8')).toBe('new b');
    expect(readFileSync(reportPath, 'utf8')).toBe('{"generation":"new"}');
    expect(existsSync(first.tempPath)).toBe(false);
    expect(existsSync(second.tempPath)).toBe(false);
    expect(existsSync(reportTempPath)).toBe(false);
    expect(existsSync(rollbackDir)).toBe(false);
    expect(tempFiles.size).toBe(0);
  });

  it('rolls a partial publish back to the committed evidence and report', () => {
    const restored = createRecord('a-1440x1000.png', 'committed a', 'new a');
    const created = createRecord('b-320x640.png', null, 'new b');
    // The third rename fails because its staged temp file was never written.
    const failing = createRecord('c-320x640.png', 'committed c', null);
    const reportPath = join(evidenceDir, 'capture-report.json');
    const reportTempPath = `${reportPath}.tmp`;
    writeFileSync(reportPath, '{"generation":"committed"}');
    writeFileSync(reportTempPath, '{"generation":"new"}');
    const tempFiles = new Set([
      restored.tempPath,
      created.tempPath,
      failing.tempPath,
      reportTempPath,
    ]);

    expect(() =>
      publishEvidence({
        records: [restored, created, failing],
        reportTempPath,
        reportPath,
        rollbackDir,
        tempFiles,
      }),
    ).toThrow();

    // The two already renamed files are undone: the existing one is restored,
    // the new one is removed. The failing and report temps are untouched.
    expect(readFileSync(restored.path, 'utf8')).toBe('committed a');
    expect(existsSync(created.path)).toBe(false);
    expect(readFileSync(failing.path, 'utf8')).toBe('committed c');
    expect(readFileSync(reportPath, 'utf8')).toBe('{"generation":"committed"}');
    expect(readFileSync(reportTempPath, 'utf8')).toBe('{"generation":"new"}');
    expect(existsSync(rollbackDir)).toBe(false);

    // Renamed temps were consumed by the publish; the never-written temp and
    // the report temp stay in the run-level set so the caller can clean them.
    expect(tempFiles.has(restored.tempPath)).toBe(false);
    expect(tempFiles.has(created.tempPath)).toBe(false);
    expect(tempFiles.has(failing.tempPath)).toBe(true);
    expect(tempFiles.has(reportTempPath)).toBe(true);

    removeTempFiles(tempFiles);
    expect(existsSync(failing.tempPath)).toBe(false);
    expect(existsSync(reportTempPath)).toBe(false);
  });
});
