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
  publishTempFiles,
  removeTempFiles,
  trackAndAssert,
  type TempFileRecord,
} from '../../evidence/plan-915-t1/temp-files.mjs';

/**
 * Contract for the #915 t1 capture's temporary-file bookkeeping.
 *
 * The capture writes `<final>.png.tmp` files and only renames them after every
 * assertion passed. These cases cover the failure path that leaked a `.tmp`:
 * the record must be registered before its assertion throws, and cleanup must
 * remove it, tolerate already missing files, and still report real unlink
 * errors.
 */
let tempRoot: string;

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'plan-915-t1-temp-files-'));
});

afterEach(() => {
  rmSync(tempRoot, { recursive: true, force: true });
});

/** Write one `<name>.tmp` fixture and return its absolute path. */
function createTempFile(name: string, bytes = `bytes:${name}`): string {
  const path = join(tempRoot, `${name}.tmp`);
  writeFileSync(path, bytes);
  return path;
}

describe('removeTempFiles', () => {
  it('removes present temp files and tolerates missing and repeated cleanup', () => {
    const present = createTempFile('present-320x640');
    const missing = join(tempRoot, 'missing-320x640.tmp');

    // Anti-tautology: the surviving fixture must exist before cleanup runs, so
    // the final "deleted" assertion cannot pass on an empty fixture.
    expect(existsSync(present)).toBe(true);
    expect(existsSync(missing)).toBe(false);

    const records: TempFileRecord[] = [
      { tempPath: present },
      { tempPath: missing },
      // The same path twice simulates a cleanup pass after a partial rename.
      { tempPath: present },
    ];
    expect(() => removeTempFiles(records)).not.toThrow();
    expect(existsSync(present)).toBe(false);

    // A later cleanup over the same records must stay quiet too.
    expect(() => removeTempFiles(records)).not.toThrow();
  });

  it('rethrows unlink errors other than ENOENT', () => {
    const directory = join(tempRoot, 'not-a-file.tmp');
    mkdirSync(directory);

    expect(() => removeTempFiles([{ tempPath: directory }])).toThrow();
    expect(existsSync(directory)).toBe(true);
  });
});

describe('trackAndAssert', () => {
  it('registers the record before asserting so a failed capture stays cleanable', () => {
    const tempPath = createTempFile('before-export-success-320x640');
    const record = { tempPath, name: 'before-export-success-320x640.png' };
    const records: (typeof record)[] = [];
    const seenByAssertion: (typeof record)[] = [];

    expect(() =>
      trackAndAssert(records, record, (current) => {
        // Snapshot what the assertion can see: a push-after-assert order leaves
        // this empty and fails the expectations below.
        seenByAssertion.push(...records);
        expect(current).toBe(record);
        throw new Error(`forced assertion failure for ${record.name}`);
      }),
    ).toThrow(`forced assertion failure for ${record.name}`);

    expect(seenByAssertion).toEqual([record]);
    expect(records).toEqual([record]);
    expect(existsSync(tempPath)).toBe(true);

    removeTempFiles(records);
    expect(existsSync(tempPath)).toBe(false);
  });

  it('returns the registered record after a passing assertion', () => {
    const tempPath = createTempFile('after-export-success-320x640');
    const record = { tempPath };
    const records: TempFileRecord[] = [];
    const asserted: TempFileRecord[] = [];

    expect(
      trackAndAssert(records, record, (current) => asserted.push(current)),
    ).toBe(record);
    expect(records).toEqual([record]);
    expect(asserted).toEqual([record]);
  });
});

describe('publishTempFiles', () => {
  it('renames every registered temp file to its final evidence path', () => {
    const first = join(tempRoot, 'before-export-success-320x640.png');
    const second = join(tempRoot, 'after-export-success-320x640.png');
    const firstTemp = `${first}.tmp`;
    const secondTemp = `${second}.tmp`;
    writeFileSync(firstTemp, 'before bytes');
    writeFileSync(secondTemp, 'after bytes');

    publishTempFiles([
      { tempPath: firstTemp, path: first },
      { tempPath: secondTemp, path: second },
    ]);

    expect(readFileSync(first, 'utf8')).toBe('before bytes');
    expect(readFileSync(second, 'utf8')).toBe('after bytes');
    expect(existsSync(firstTemp)).toBe(false);
    expect(existsSync(secondTemp)).toBe(false);
  });
});
