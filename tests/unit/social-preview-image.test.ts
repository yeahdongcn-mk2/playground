import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PREVIEW_PORT } from '../../scripts/lib/preview-port.mjs';

/**
 * Guards the committed social preview image (#1051 work0-t2).
 *
 * `public/social-preview.png` must be the real 1200x630 hub capture that the
 * evidence script writes, not a hand-made mockup or an image of another size.
 * The PNG's IHDR is read directly (signature + width/height, no decoder), and
 * the script's own `--print-capture-targets` declaration is spawned exactly as
 * the container entry reads it. The evidence README must keep naming the real
 * capture source, the retake command and the missing-before situation.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT_NAME = 'evidence/plan-1051/capture-social-preview.mjs';
const SCRIPT_PATH = join(ROOT, SCRIPT_NAME);
const IMAGE_PATH = join(ROOT, 'public', 'social-preview.png');
const README_PATH = join(ROOT, 'evidence', 'plan-1051', 'README.md');

/** The link-preview size the social metadata expects. */
const PREVIEW_WIDTH = 1200;
const PREVIEW_HEIGHT = 630;

/** Script-owned default port; 4360 must stay distinct from the shared 4192. */
const SCRIPT_PREVIEW_PORT = 4360;

/** PNG signature and IHDR layout: 8-byte signature, length, type, w, h. */
const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const IHDR_LENGTH_OFFSET = 8;
const IHDR_TYPE_OFFSET = 12;
const IHDR_WIDTH_OFFSET = 16;
const IHDR_HEIGHT_OFFSET = 20;

const SPAWN_TIMEOUT_MS = 60_000;
const CASE_TIMEOUT_MS = 90_000;

interface Declaration {
  readonly script: string;
  readonly targets: readonly string[];
  readonly previewPort: number;
}

function runPrintMode(): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(
    process.execPath,
    [SCRIPT_PATH, '--print-capture-targets'],
    {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: SPAWN_TIMEOUT_MS,
    },
  );
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: `${result.stderr ?? ''}${
      result.error === undefined ? '' : String(result.error)
    }`,
  };
}

function declaredTargets(): Declaration {
  const result = runPrintMode();
  expect(result.status, '--print-capture-targets 必须正常退出').toBe(0);
  expect(result.stderr, '声明模式不能写 stderr').toBe('');
  return JSON.parse(result.stdout) as Declaration;
}

describe('public/social-preview.png', () => {
  it('is a real PNG whose IHDR is exactly 1200x630', () => {
    const bytes = readFileSync(IMAGE_PATH);

    expect(bytes.subarray(0, PNG_SIGNATURE.length)).toEqual(PNG_SIGNATURE);
    expect(bytes.readUInt32BE(IHDR_LENGTH_OFFSET), 'IHDR 数据长度').toBe(13);
    expect(bytes.toString('ascii', IHDR_TYPE_OFFSET, IHDR_WIDTH_OFFSET)).toBe(
      'IHDR',
    );

    const width = bytes.readUInt32BE(IHDR_WIDTH_OFFSET);
    const height = bytes.readUInt32BE(IHDR_HEIGHT_OFFSET);
    expect({ width, height }, '社交预览图的 IHDR 尺寸').toEqual({
      width: PREVIEW_WIDTH,
      height: PREVIEW_HEIGHT,
    });
  });

  it(
    'declares the desktop target, the script path and its own preview port',
    { timeout: CASE_TIMEOUT_MS },
    () => {
      const declaration = declaredTargets();

      expect(declaration.script, '声明必须指向本脚本').toBe(SCRIPT_NAME);
      expect(declaration.targets, '只捕获一个 desktop DPR-1 上下文').toEqual([
        'desktop',
      ]);
      expect(declaration.previewPort, '声明脚本自带默认端口').toBe(
        SCRIPT_PREVIEW_PORT,
      );
      expect(
        declaration.previewPort,
        '自带默认端口不能退回共享默认端口',
      ).not.toBe(DEFAULT_PREVIEW_PORT);
    },
  );

  it('names the same target file the declaration and the README document', () => {
    const scriptSource = readFileSync(SCRIPT_PATH, 'utf8');
    // The script must write the committed image, not a sibling or a temporary
    // file, so the captured bytes and the reviewed PNG are the same artefact.
    expect(scriptSource).toContain("const OUTPUT_DIR = 'public';");
    expect(scriptSource).toContain("const OUTPUT_FILE = 'social-preview.png';");
    expect(scriptSource).toContain(
      'npm run build && npm run screenshots:container -- evidence/plan-1051/capture-social-preview.mjs',
    );

    // Markdown wraps Chinese prose across lines, so compare the collapsed text
    // and keep the content assertions independent of where a line breaks.
    const readme = readFileSync(README_PATH, 'utf8');
    const compactReadme = readme.replace(/\s+/g, ' ');
    expect(compactReadme, 'README 必须命名提交的 PNG').toContain(
      'public/social-preview.png',
    );
    expect(compactReadme, 'README 必须给出可重拍的容器命令').toContain(
      'npm run build && npm run screenshots:container -- evidence/plan-1051/capture-social-preview.mjs',
    );
    expect(compactReadme, 'README 必须记录 1200×630 尺寸').toContain(
      '1200×630',
    );
    // There was no preview image before this ticket, so the evidence must say
    // that honestly instead of inventing a Before screenshot.
    expect(compactReadme, 'README 必须说明变更前没有预览图').toMatch(
      /没有[^。]*预览图|此前不存在/,
    );
    // The image is a real capture, not a drawn mockup; the README must say so.
    expect(compactReadme, 'README 必须声明这不是 mockup').toMatch(
      /不是[^。]*mockup|不是示意图|not a mockup/i,
    );
  });
});
