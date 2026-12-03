import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CAPTURE_SCRIPT_TARGET_EXAMPLE,
  assertCaptureDeclarationScript,
  captureTargetLogSlug,
  isCaptureScriptTarget,
  resolveCaptureScriptTarget,
} from '../../scripts/lib/capture-script-target.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = 'evidence/plan-579-series-ui/capture-series.mjs';

let repoRoot: string;

beforeEach(() => {
  repoRoot = mkdtempSync(join(tmpdir(), 'capture-script-target-'));
  mkdirSync(join(repoRoot, 'evidence', 'plan-579-series-ui'), { recursive: true });
  writeFileSync(join(repoRoot, SCRIPT), '// capture script fixture\n');
  mkdirSync(join(repoRoot, '..legacy'), { recursive: true });
  writeFileSync(join(repoRoot, '..legacy', 'capture.mjs'), '// edge fixture\n');
});

afterEach(() => {
  rmSync(repoRoot, { recursive: true, force: true });
});

describe('isCaptureScriptTarget', () => {
  it('accepts a repository-relative .mjs path', () => {
    expect(isCaptureScriptTarget(SCRIPT)).toBe(true);
    expect(isCaptureScriptTarget(`./${SCRIPT}`)).toBe(true);
    expect(isCaptureScriptTarget(`.//${SCRIPT}`)).toBe(true);
    expect(isCaptureScriptTarget('capture.mjs')).toBe(true);
    expect(isCaptureScriptTarget(CAPTURE_SCRIPT_TARGET_EXAMPLE)).toBe(true);
  });

  it('rejects absolute paths, drive letters and backslashes', () => {
    for (const value of [
      `/repo/${SCRIPT}`,
      `C:\\repo\\${SCRIPT}`,
      `C:/repo/${SCRIPT}`,
      `evidence\\plan-579-series-ui\\capture-series.mjs`,
      'file:///evidence/capture.mjs',
    ]) {
      expect(isCaptureScriptTarget(value), value).toBe(false);
    }
  });

  it('rejects empty values, non-.mjs files and traversal', () => {
    for (const value of [
      '',
      '   ',
      'evidence/capture.js',
      'evidence/capture.mjs.txt',
      'evidence/CAPTURE.MJS',
      '..',
      '../capture.mjs',
      'evidence/../../capture.mjs',
      ' evidence/capture.mjs',
    ]) {
      expect(isCaptureScriptTarget(value), value).toBe(false);
    }
  });

  it('rejects non-string values', () => {
    for (const value of [undefined, null, 42, {}, ['capture.mjs']]) {
      expect(isCaptureScriptTarget(value), String(value)).toBe(false);
    }
  });

  it('rejects a NUL byte before probing the filesystem', () => {
    const probed: string[] = [];
    const existsSync = (path: string): boolean => {
      probed.push(path);
      return true;
    };

    expect(isCaptureScriptTarget('evidence/\0capture.mjs')).toBe(false);
    expect(() =>
      resolveCaptureScriptTarget('evidence/\0capture.mjs', { repoRoot, existsSync }),
    ).toThrow(/NUL byte/);
    expect(probed).toEqual([]);
  });
});

describe('resolveCaptureScriptTarget', () => {
  it('normalizes ./ and repeated / to a POSIX repository-relative path', () => {
    const resolved = resolveCaptureScriptTarget(
      './evidence//plan-579-series-ui/./capture-series.mjs',
      { repoRoot },
    );

    expect(resolved.script).toBe(SCRIPT);
    expect(resolved.absolutePath).toBe(join(repoRoot, SCRIPT));
  });

  it('probes the resolved absolute path through the injected existsSync', () => {
    const probed: string[] = [];
    const resolved = resolveCaptureScriptTarget(SCRIPT, {
      repoRoot,
      existsSync: (path) => {
        probed.push(path);
        return true;
      },
    });

    expect(probed).toEqual([join(repoRoot, SCRIPT)]);
    expect(resolved.absolutePath).toBe(join(repoRoot, SCRIPT));
  });

  it('accepts the committed evidence script through the real filesystem', () => {
    const resolved = resolveCaptureScriptTarget(SCRIPT, { repoRoot: ROOT });

    expect(resolved.script).toBe(SCRIPT);
    expect(resolved.absolutePath).toBe(join(ROOT, SCRIPT));
  });

  it('rejects an absolute path with a readable repository-relative expectation', () => {
    expect(() => resolveCaptureScriptTarget(`/repo/${SCRIPT}`, { repoRoot })).toThrow(
      /absolute path.*repository-relative/,
    );
  });

  it('rejects Windows drive paths and backslashes', () => {
    expect(() =>
      resolveCaptureScriptTarget(`C:\\repo\\${SCRIPT}`, { repoRoot }),
    ).toThrow(/Windows drive path/);
    expect(() =>
      resolveCaptureScriptTarget(`evidence\\plan-579-series-ui\\capture-series.mjs`, {
        repoRoot,
      }),
    ).toThrow(/backslashes/);
  });

  it('rejects .. traversal beyond the repository before probing the filesystem', () => {
    const probed: string[] = [];
    const existsSync = (path: string): boolean => {
      probed.push(path);
      return true;
    };

    expect(() =>
      resolveCaptureScriptTarget('../outside.mjs', { repoRoot, existsSync }),
    ).toThrow(/"\.\." segment.*escape the repository/);
    expect(() =>
      resolveCaptureScriptTarget('evidence/../../outside.mjs', {
        repoRoot,
        existsSync,
      }),
    ).toThrow(/"\.\." segment/);
    expect(probed).toEqual([]);
  });

  it('rejects an empty target', () => {
    expect(() => resolveCaptureScriptTarget('', { repoRoot })).toThrow(
      /Invalid capture script target "": it is empty/,
    );
  });

  it('rejects a non-.mjs file', () => {
    expect(() => resolveCaptureScriptTarget('evidence/capture.js', { repoRoot })).toThrow(
      /does not end with "\.mjs"/,
    );
  });

  it('accepts a path segment that merely starts with two dots', () => {
    const resolved = resolveCaptureScriptTarget('..legacy/capture.mjs', { repoRoot });

    expect(resolved.script).toBe('..legacy/capture.mjs');
    expect(resolved.absolutePath).toBe(join(repoRoot, '..legacy', 'capture.mjs'));
  });

  it('rejects a script that does not exist and names the resolved path', () => {
    expect(() =>
      resolveCaptureScriptTarget('evidence/plan-579-series-ui/missing.mjs', {
        repoRoot,
      }),
    ).toThrow(
      new RegExp(
        `Capture script not found: "evidence/plan-579-series-ui/missing\\.mjs" ` +
          `\\(resolved to .*missing\\.mjs\\)`,
      ),
    );
  });

  it('requires an absolute repoRoot', () => {
    expect(() =>
      resolveCaptureScriptTarget(SCRIPT, { repoRoot: 'relative/repo' }),
    ).toThrow(/absolute repoRoot/);
  });
});

describe('captureTargetLogSlug', () => {
  it('keeps an npm target readable and free of separators', () => {
    expect(captureTargetLogSlug('screenshots:minesweeper:scores:clear')).toBe(
      'screenshots-minesweeper-scores-clear',
    );
    expect(captureTargetLogSlug('screenshots')).toBe('screenshots');
  });

  it('flattens a capture script path into one log file name', () => {
    expect(captureTargetLogSlug(SCRIPT)).toBe(
      'evidence-plan-579-series-ui-capture-series.mjs',
    );
    expect(
      captureTargetLogSlug('./evidence//plan-579-series-ui/capture-series.mjs'),
    ).toBe('evidence-plan-579-series-ui-capture-series.mjs');
  });

  it('never leaves a path separator or a character outside the allowed set', () => {
    for (const target of [
      'screenshots:2048',
      SCRIPT,
      `/repo/${SCRIPT}`,
      `C:\\repo\\${SCRIPT}`,
      'screenshots:webkit-narrow:before',
    ]) {
      const slug = captureTargetLogSlug(target);
      expect(slug, target).toMatch(/^[a-zA-Z0-9._-]+$/);
      expect(slug, target).not.toContain('/');
      expect(slug, target).not.toContain('\\');
    }
  });

  it('falls back to a stable non-empty name for unusable input', () => {
    expect(captureTargetLogSlug('')).toBe('capture');
    expect(captureTargetLogSlug('./')).toBe('capture');
    expect(captureTargetLogSlug(':?*')).toBe('capture');
  });
});

describe('assertCaptureDeclarationScript', () => {
  it('accepts a declaration that names the normalized script path', () => {
    expect(() =>
      assertCaptureDeclarationScript(
        { script: SCRIPT, targets: ['desktop'], previewPort: 4195 },
        SCRIPT,
      ),
    ).not.toThrow();
  });

  it('reports both the expected and declared script on a mismatch', () => {
    expect(() =>
      assertCaptureDeclarationScript(
        { script: 'evidence/plan-579-series-ui/other.mjs' },
        SCRIPT,
      ),
    ).toThrow(
      'Capture target declaration script mismatch: expected ' +
        `"${SCRIPT}", got "evidence/plan-579-series-ui/other.mjs".`,
    );
  });

  it('rejects a missing declaration or script field', () => {
    expect(() => assertCaptureDeclarationScript(null, SCRIPT)).toThrow(
      /expected .*got undefined/,
    );
    expect(() => assertCaptureDeclarationScript({}, SCRIPT)).toThrow(
      /got undefined/,
    );
  });

  it('rejects a non-object declaration', () => {
    expect(() => assertCaptureDeclarationScript(SCRIPT, SCRIPT)).toThrow(
      /got undefined/,
    );
  });
});
