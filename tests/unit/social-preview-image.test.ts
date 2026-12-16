import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PRINT_CAPTURE_TARGETS_FLAG,
  WEBKIT_FLAG,
  WEBKIT_NARROW_BEFORE_FLAG,
  WEBKIT_NARROW_FLAG,
} from '../../scripts/lib/capture-targets.mjs';
import { DEFAULT_PREVIEW_PORT } from '../../scripts/lib/preview-port.mjs';
import {
  ARCADE_HERO_PHRASES,
  RETIRED_HERO_TERMS,
  assertArcadeHero,
  assertRenderedArcadeHero,
} from '../../evidence/plan-1051/social-preview-content.mjs';

/**
 * Guards the committed social preview image (#1051 work0-t2, re-shot by #1150).
 *
 * `public/social-preview.png` must be the real 1200x630 hub capture that the
 * evidence script writes, not a hand-made mockup or an image of another size.
 * The PNG's IHDR is read directly (signature + width/height, no decoder), and
 * the script's own `--print-capture-targets` declaration is spawned exactly as
 * the container entry reads it. #1150 also keeps the #1051 capture as the real
 * Before image and makes the script fail on the retired first screen before it
 * writes the PNG; both are covered here. The evidence README must record the
 * Before/After hashes, the capture commit, the product tree digest and the
 * hero content guard.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT_NAME = 'evidence/plan-1051/capture-social-preview.mjs';
const SCRIPT_PATH = join(ROOT, SCRIPT_NAME);
const IMAGE_PATH = join(ROOT, 'public', 'social-preview.png');
const BEFORE_IMAGE_PATH = join(
  ROOT,
  'evidence',
  'plan-1051',
  'before-social-preview.png',
);
const README_PATH = join(ROOT, 'evidence', 'plan-1051', 'README.md');

/** The link-preview size the social metadata expects. */
const PREVIEW_WIDTH = 1200;
const PREVIEW_HEIGHT = 630;

/** Script-owned default port; 4360 must stay distinct from the shared 4192. */
const SCRIPT_PREVIEW_PORT = 4360;

/**
 * Provenance pins for the committed captures.
 *
 * The fixed container reproduced each hash twice, so a hand-made mockup that
 * happens to be 1200x630 cannot satisfy the suite: the committed bytes, the
 * evidence README and these constants must all agree. A deliberate re-capture
 * updates all three together.
 *
 * `PREVIEW_*` is the #1150 After image; `BEFORE_*` is the #1051 image kept as
 * the real Before baseline.
 */
const PREVIEW_SHA256 =
  'cd90bc55d731585bdbdd8c9d6b1fbb47eac0236adae0ea5a1baa7470e2ff3dec';
const PREVIEW_BYTES = 265_980;
const BEFORE_SHA256 =
  'd02dcaa104db29dc6e5e2b5cb8c1af04c08e2fd0f1d1845befee0249147d0072';
const BEFORE_BYTES = 276_189;

/** Product commit the #1150 capture was built from (#1151 merged to main). */
const CAPTURE_COMMIT = '977777c26c31bcb76b10c51e399ff5fab42a66f4';
/** Aggregate digest of that commit's product tree (149 product files). */
const CAPTURE_TREE_SHA256 =
  'bfa3db504057a3fac968321bd47918b5e6da86986de7a34acc0a953a4baf1f4d';

/** Shared flags `parseCaptureEngine` maps to WebKit; this script rejects them. */
const WEBKIT_FLAGS = [
  WEBKIT_FLAG,
  WEBKIT_NARROW_FLAG,
  WEBKIT_NARROW_BEFORE_FLAG,
] as const;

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

function runScript(
  args: readonly string[],
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(
    process.execPath,
    [SCRIPT_PATH, ...args],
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

function runPrintMode(): { status: number | null; stdout: string; stderr: string } {
  return runScript([PRINT_CAPTURE_TARGETS_FLAG]);
}

function declaredTargets(): Declaration {
  const result = runPrintMode();
  expect(result.status, '--print-capture-targets 必须正常退出').toBe(0);
  expect(result.stderr, '声明模式不能写 stderr').toBe('');
  return JSON.parse(result.stdout) as Declaration;
}

/** Read the PNG IHDR dimensions without decoding the pixel data. */
function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.subarray(0, PNG_SIGNATURE.length)).toEqual(PNG_SIGNATURE);
  expect(bytes.readUInt32BE(IHDR_LENGTH_OFFSET), 'IHDR 数据长度').toBe(13);
  expect(bytes.toString('ascii', IHDR_TYPE_OFFSET, IHDR_WIDTH_OFFSET)).toBe(
    'IHDR',
  );
  return {
    width: bytes.readUInt32BE(IHDR_WIDTH_OFFSET),
    height: bytes.readUInt32BE(IHDR_HEIGHT_OFFSET),
  };
}

/** One labeled SHA-256 / byte-size record from the evidence README. */
function readmePngRecord(
  readme: string,
  label: 'After' | 'Before',
): { sha256: string; bytes: number } {
  const pattern = new RegExp(
    `${label}[^\\n]*SHA-256[：:]\\s*\`([0-9a-f]{64})\`\\s*[（(](\\d+)\\s*(?:字节|bytes)[）)]`,
    'i',
  );
  const record = pattern.exec(readme);
  expect(
    record?.[1],
    `README 必须记录 ${label} PNG 的 SHA-256`,
  ).toBeDefined();
  return {
    sha256: record?.[1] ?? '',
    bytes: Number(record?.[2]),
  };
}

const CURRENT_HERO_TEXT = [
  'ARCADE OPEN · 六款游戏 · 今天这一局',
  '街机厅开场，',
  '今天这一局。',
  '贪食蛇、俄罗斯方块、2048、打砖块、扫雷与《镇煞》，六款游戏都已摆上机台；',
  '今天这一局也排好了，推门就开打。',
  '开始《镇煞》 → 联机扫雷 → 进入空白画布',
].join('\n');

const RETIRED_HERO_TEXT = [
  '街机厅开场，今天这一局。',
  'SHARED GAME SHELL · 六款可玩游戏已上线',
  '一块画布，',
  '无限种玩法。',
  '用 Vite 8 + TypeScript 7 + Phaser 4 搭起的共享游戏底座',
  '进入空白画布',
  '看看框架能力',
  'Phaser 4 / 原生 TS / Three.js 预留',
].join('\n');

describe('public/social-preview.png', () => {
  it('is the recorded 1200x630 Chromium capture, not a same-size mockup', () => {
    const bytes = readFileSync(IMAGE_PATH);

    expect(pngSize(bytes), '社交预览图的 IHDR 尺寸').toEqual({
      width: PREVIEW_WIDTH,
      height: PREVIEW_HEIGHT,
    });

    // The IHDR only proves the dimensions; a hand-drawn 1200x630 mockup would
    // pass it. Pin the reviewed container capture instead.
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect(bytes.length, '提交 PNG 的字节数').toBe(PREVIEW_BYTES);
    expect(digest, '提交 PNG 的 SHA-256').toBe(PREVIEW_SHA256);
  });

  it('keeps the #1051 capture as the real Before image', () => {
    const bytes = readFileSync(BEFORE_IMAGE_PATH);

    expect(pngSize(bytes), 'Before 图的 IHDR 尺寸').toEqual({
      width: PREVIEW_WIDTH,
      height: PREVIEW_HEIGHT,
    });
    const digest = createHash('sha256').update(bytes).digest('hex');
    expect(bytes.length, 'Before PNG 的字节数').toBe(BEFORE_BYTES);
    expect(digest, 'Before PNG 的 SHA-256').toBe(BEFORE_SHA256);
  });

  it('matches the sha256 and byte size recorded in the evidence README', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    expect(readmePngRecord(readme, 'After')).toEqual({
      sha256: PREVIEW_SHA256,
      bytes: PREVIEW_BYTES,
    });
    expect(readmePngRecord(readme, 'Before')).toEqual({
      sha256: BEFORE_SHA256,
      bytes: BEFORE_BYTES,
    });
  });

  it('records both consecutive capture runs with identical bytes', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    const runRows = [
      ...readme.matchAll(
        /^\|\s*第\s*([12])\s*次\s*\|[^|\n]*\|\s*`([0-9a-f]{64})`\s*\|\s*([\d_]+)\s*字节\s*\|$/gm,
      ),
    ];

    expect(
      runRows.map((row) => row[1]),
      'README 必须记录连续两次容器重拍',
    ).toEqual(['1', '2']);
    for (const row of runRows) {
      expect(row[2], `第 ${row[1]} 次重拍的 SHA-256`).toBe(PREVIEW_SHA256);
      expect(
        Number((row[3] ?? '').replace(/_/g, '')),
        `第 ${row[1]} 次重拍的字节数`,
      ).toBe(PREVIEW_BYTES);
    }
  });

  it('records the capture commit and the product tree digest', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    const compactReadme = readme.replace(/\s+/g, ' ');
    expect(
      /捕获所用产品提交[：:]\s*`([0-9a-f]{40})`/.exec(readme)?.[1],
      'README 必须记录捕获所用产品提交',
    ).toBe(CAPTURE_COMMIT);
    expect(
      /产品树摘要[^\n]*`([0-9a-f]{64})`/.exec(readme)?.[1],
      'README 必须记录捕获提交的产品树摘要',
    ).toBe(CAPTURE_TREE_SHA256);
    // The digest must be verifiable from the recorded commit, not from the
    // working tree whose re-shot PNG bytes have already changed.
    expect(compactReadme).toContain(`git archive ${CAPTURE_COMMIT}`);
    expect(compactReadme).toContain('product-tree-provenance.mjs');
  });

  it('documents the hero content guard it applies', () => {
    const readme = readFileSync(README_PATH, 'utf8');
    const compactReadme = readme.replace(/\s+/g, ' ');
    expect(compactReadme, 'README 必须说明守卫检查 .hero').toContain('.hero');
    for (const phrase of ARCADE_HERO_PHRASES) {
      expect(compactReadme, `README 必须记录必含文案 ${phrase}`).toContain(
        phrase,
      );
    }
    for (const term of RETIRED_HERO_TERMS) {
      expect(compactReadme, `README 必须记录退役文案 ${term}`).toContain(term);
    }
  });

  it('pins the capture configuration that makes the PNG a real hub capture', () => {
    const scriptSource = readFileSync(SCRIPT_PATH, 'utf8');
    const pins: ReadonlyArray<readonly [string, RegExp]> = [
      [
        '1200x630 视口',
        /const VIEWPORT\s*=\s*\{\s*width:\s*1200,\s*height:\s*630\s*\};/,
      ],
      ['DPR 1', /deviceScaleFactor:\s*1/],
      ['深色主题', /colorScheme:\s*'dark'/],
      ['reduced motion', /reducedMotion:\s*'reduce'/],
      ['视口截图而非整页', /fullPage:\s*false/],
      ['两帧稳定门', /stable:\s*true/],
      ['等待大厅 hero 渲染', /await page\.waitForSelector\(\s*HUB_HERO_SELECTOR\s*\)/],
    ];
    for (const [label, pattern] of pins) {
      expect(scriptSource, `脚本必须固定：${label}`).toMatch(pattern);
    }
  });

  it('reads the rendered arcade hero and guards it before it can write the PNG', () => {
    const scriptSource = readFileSync(SCRIPT_PATH, 'utf8');
    expect(scriptSource).toContain("const HERO_CONTENT_SELECTOR = '.hero';");
    // The guard must be handed the live Playwright page and the rendered hero
    // selector. A constant hero string would satisfy a naive source check but
    // could no longer catch a stale build, so pin the DOM-reading call shape.
    expect(
      scriptSource,
      '脚本必须把 Playwright page 与 .hero 选择器交给守卫',
    ).toMatch(
      /await assertRenderedArcadeHero\(\s*page,\s*HERO_CONTENT_SELECTOR\s*,/,
    );
    expect(
      scriptSource,
      '脚本不能再绕过 DOM 读取直接调用纯断言',
    ).not.toMatch(/\bassertArcadeHero\s*\(/);
    const guardIndex = scriptSource.search(
      /await assertRenderedArcadeHero\(\s*page,\s*HERO_CONTENT_SELECTOR/,
    );
    const captureIndex = scriptSource.indexOf('captureScreenshot(');
    expect(guardIndex, '脚本必须调用首屏守卫').toBeGreaterThan(-1);
    expect(
      captureIndex,
      '守卫必须在 captureScreenshot 之前执行',
    ).toBeGreaterThan(guardIndex);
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

  it(
    'rejects the shared WebKit flags instead of declaring a desktop capture',
    { timeout: CASE_TIMEOUT_MS },
    () => {
      for (const flag of WEBKIT_FLAGS) {
        const result = runScript([flag, PRINT_CAPTURE_TARGETS_FLAG]);
        expect(
          result.status,
          `${flag} 的声明模式必须失败而不是退回 desktop`,
        ).toBe(1);
        expect(result.stdout, `${flag} 失败时不能打印声明`).toBe('');
        expect(result.stderr, `${flag} 必须说明只支持 Chromium`).toContain(
          'Chromium-only',
        );
        expect(result.stderr, `${flag} 的错误必须点名该标志`).toContain(flag);
      }
    },
  );

  it(
    'rejects --webkit at runtime before it can write WebKit pixels as desktop',
    { timeout: CASE_TIMEOUT_MS },
    () => {
      const result = runScript(['--webkit']);
      expect(result.status, '运行模式也必须失败').toBe(1);
      expect(result.stderr, '错误必须说明只支持 Chromium').toContain(
        'Chromium-only',
      );
    },
  );

  it(
    'rejects unknown arguments instead of silently ignoring them',
    { timeout: CASE_TIMEOUT_MS },
    () => {
      const result = runScript(['--before']);
      expect(result.status, '未知参数必须失败').toBe(1);
      expect(result.stderr).toContain('does not accept --before');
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
    // #1150 turned the old "no image existed" note into a real Before: the
    // #1051 PNG is preserved and linked, and the README must not claim there
    // was no preview image before this ticket.
    expect(compactReadme, 'README 必须保留 #1051 旧图作为 Before').toContain(
      'before-social-preview.png',
    );
    expect(compactReadme, 'README 必须写 Before → After').toMatch(
      /Before[^。]*After/s,
    );
    expect(
      compactReadme,
      'README 不能再声称此前没有预览图',
    ).not.toMatch(/没有[^。]*预览图|此前不存在/);
    // The shared WebKit flags must be documented as rejected, so the
    // declaration can never silently disagree with the engine again.
    expect(compactReadme, 'README 必须说明脚本拒绝 WebKit 标志').toMatch(
      /拒绝[^。]*--webkit/,
    );
    // The image is a real capture, not a drawn mockup; the README must say so.
    expect(compactReadme, 'README 必须声明这不是 mockup').toMatch(
      /不是[^。]*mockup|不是示意图|not a mockup/i,
    );
  });
});

describe('arcade-hall hero content guard (#1150)', () => {
  it('accepts the current arcade-opening hero', () => {
    expect(assertArcadeHero(CURRENT_HERO_TEXT)).toContain('街机厅开场');
  });

  it('normalizes block breaks so a wrapped headline still matches', () => {
    expect(assertArcadeHero('街机厅开场，\n今天这一局。')).toBe(
      '街机厅开场， 今天这一局。',
    );
  });

  it('reads the rendered .hero and guards exactly the text it read', async () => {
    const selectors: string[] = [];
    const fakePage = {
      locator(selector: string) {
        selectors.push(selector);
        return { innerText: async () => CURRENT_HERO_TEXT };
      },
    };

    await expect(assertRenderedArcadeHero(fakePage, '.hero')).resolves.toBe(
      assertArcadeHero(CURRENT_HERO_TEXT),
    );
    expect(selectors, '守卫必须读取传入的选择器').toEqual(['.hero']);
  });

  it('rejects the retired first screen through the rendered DOM read', async () => {
    const fakePage = {
      locator: () => ({ innerText: async () => RETIRED_HERO_TEXT }),
    };

    await expect(assertRenderedArcadeHero(fakePage, '.hero')).rejects.toThrow(
      '一块画布',
    );
  });

  it('rejects the retired first screen and names its old copy', () => {
    expect(() => assertArcadeHero(RETIRED_HERO_TEXT)).toThrow('一块画布');
  });

  it('rejects every retired stack term next to the current copy', () => {
    for (const term of RETIRED_HERO_TERMS) {
      const text = `街机厅开场，今天这一局。 ${term}`;
      expect(() => assertArcadeHero(text), term).toThrow(term);
    }
  });

  it('rejects an empty hero instead of treating it as a match', () => {
    expect(() => assertArcadeHero(' \n ')).toThrow('empty');
  });

  it('names each missing arcade phrase', () => {
    for (const phrase of ARCADE_HERO_PHRASES) {
      const text = ARCADE_HERO_PHRASES.filter(
        (candidate) => candidate !== phrase,
      ).join('，');
      expect(() => assertArcadeHero(text), phrase).toThrow(phrase);
    }
  });
});
