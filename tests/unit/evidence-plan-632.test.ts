import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_ROOT = join(ROOT, 'evidence');
const SCREENSHOTS_DIR = join(ROOT, 'docs', 'screenshots');
const SCREENSHOTS_README = join(SCREENSHOTS_DIR, 'README.md');
const INDEX_HEADING = '## #633–#636 战报保存 Before/After 来源';

interface EvidenceSpec {
  /** Directory named under `evidence/`. */
  dir: string;
  /** Game name used in the screenshots index. */
  game: string;
  /** Commit the Before screenshots were built from. */
  baseline: string;
  /** Product commit the After screenshots were built from. */
  after: string;
  /** Markers that prove the READMEs describe a real browser capture. */
  captureMarkers: string[];
  /** Capture script committed next to the PNGs. */
  captureScript: string;
  /** Exact PNG inventory audited for this directory. */
  pngs: string[];
  /** Audited PNG dimensions for each file (IHDR size). */
  sizes: Record<string, { width: number; height: number }>;
}

/**
 * The five 保存战报 Before / After directories audited for Issue #632 t3.
 *
 * These PNGs are historical evidence tied to the wiring PRs, so they stay in
 * `evidence/` instead of `docs/screenshots/` and are never recaptured here.
 */
const EVIDENCE_SPECS: EvidenceSpec[] = [
  {
    dir: 'plan-634-snake',
    game: '贪食蛇',
    baseline: 'b4d55eb96cf15a944fa85616067ed738c7eaffba',
    after: '5d65f5ab',
    captureMarkers: ['Chromium'],
    captureScript: 'capture.mjs',
    pngs: [
      'after-desktop.png',
      'after-mobile.png',
      'before-desktop.png',
      'before-mobile.png',
    ],
    sizes: {
      'after-desktop.png': { width: 1440, height: 1000 },
      'after-mobile.png': { width: 320, height: 640 },
      'before-desktop.png': { width: 1440, height: 1000 },
      'before-mobile.png': { width: 320, height: 640 },
    },
  },
  {
    dir: 'plan-634-2048',
    game: '2048',
    baseline: 'b4d55eb96cf15a944fa85616067ed738c7eaffba',
    after: 'cf68df774da30fe191a5a7a609119d0ecbb407ef',
    captureMarkers: ['容器', 'Chromium', 'headless'],
    captureScript: 'capture.mjs',
    pngs: [
      'after-2048-gameover-1440x1000.png',
      'after-2048-gameover-320x640.png',
      'after-2048-save-report-1080x1440.png',
      'before-2048-gameover-1440x1000.png',
      'before-2048-gameover-320x640.png',
    ],
    sizes: {
      'after-2048-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'after-2048-gameover-320x640.png': { width: 640, height: 1280 },
      'after-2048-save-report-1080x1440.png': { width: 1080, height: 1440 },
      'before-2048-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'before-2048-gameover-320x640.png': { width: 640, height: 1280 },
    },
  },
  {
    dir: 'plan-634-tetris',
    game: '俄罗斯方块',
    baseline: 'b4d55eb96cf15a944fa85616067ed738c7eaffba',
    after: '8e654921b8a435e1298187ab5a0cae350f34f438',
    captureMarkers: ['Chromium', 'headless'],
    captureScript: 'capture-tetris.mjs',
    pngs: [
      'after-tetris-gameover-1440x1000.png',
      'after-tetris-gameover-320x640.png',
      'before-tetris-gameover-1440x1000.png',
      'before-tetris-gameover-320x640.png',
    ],
    sizes: {
      'after-tetris-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'after-tetris-gameover-320x640.png': { width: 320, height: 640 },
      'before-tetris-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'before-tetris-gameover-320x640.png': { width: 320, height: 640 },
    },
  },
  {
    dir: 'plan-632-breakout',
    game: '打砖块',
    baseline: 'd8a0e6c4',
    after: '048cf47e',
    captureMarkers: ['容器', 'headless', 'Chromium'],
    captureScript: 'capture.mjs',
    pngs: [
      'after-breakout-gameover-1440x1000.png',
      'after-breakout-gameover-320x640.png',
      'after-breakout-save-report-1080x1440.png',
      'before-breakout-gameover-1440x1000.png',
      'before-breakout-gameover-320x640.png',
    ],
    sizes: {
      'after-breakout-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'after-breakout-gameover-320x640.png': { width: 640, height: 1280 },
      'after-breakout-save-report-1080x1440.png': { width: 1080, height: 1440 },
      'before-breakout-gameover-1440x1000.png': { width: 1440, height: 1000 },
      'before-breakout-gameover-320x640.png': { width: 640, height: 1280 },
    },
  },
  {
    dir: 'plan-632-minesweeper',
    game: '扫雷',
    baseline: 'd8a0e6c4',
    after: '048cf47e',
    captureMarkers: ['容器', 'headless', 'Chromium'],
    captureScript: 'capture.mjs',
    pngs: [
      'after-minesweeper-lost-1440x1000.png',
      'after-minesweeper-lost-320x640.png',
      'after-minesweeper-save-report-1080x1440.png',
      'before-minesweeper-lost-1440x1000.png',
      'before-minesweeper-lost-320x640.png',
    ],
    sizes: {
      'after-minesweeper-lost-1440x1000.png': { width: 1440, height: 1000 },
      'after-minesweeper-lost-320x640.png': { width: 640, height: 1280 },
      'after-minesweeper-save-report-1080x1440.png': { width: 1080, height: 1440 },
      'before-minesweeper-lost-1440x1000.png': { width: 1440, height: 1000 },
      'before-minesweeper-lost-320x640.png': { width: 640, height: 1280 },
    },
  },
];

function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Read a PNG's IHDR width / height without decoding the image. */
function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  if (bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
    throw new Error(`不是 PNG：${path}`);
  }
  if (bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error(`PNG 缺少 IHDR：${path}`);
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function pngNames(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith('.png'))
    .sort();
}

/** Relative Markdown link targets in a chunk of text. */
function localLinkTargets(markdown: string): string[] {
  const targets: string[] = [];
  for (const match of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1];
    if (target === undefined || target === '') {
      continue;
    }
    if (target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target)) {
      continue;
    }
    const [path] = target.split('#');
    if (path !== undefined && path !== '') {
      targets.push(path);
    }
  }
  return targets;
}

/** One Markdown level-2 section, from its heading to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`缺少小节：${heading}`);
  }
  const next = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, next < 0 ? undefined : next);
}

/**
 * Read the sha256 values documented next to PNGs in README table rows.
 *
 * Hash slots are aligned to the row's files from the right, matching the
 * documentation convention where the last cell is the sha256 column.
 */
function recordedPngHashes(markdown: string, pngs: readonly string[]): Map<string, string> {
  const known = new Set(pngs);
  const recorded = new Map<string, string>();

  for (const line of markdown.split(/\r?\n/)) {
    if (!line.startsWith('|')) {
      continue;
    }

    const files: string[] = [];
    for (const match of line.matchAll(/`([^`\n]+\.png)`/g)) {
      const file = match[1];
      // Rows may also name a downloaded report card; only committed evidence
      // PNGs own a sha256 slot in this directory.
      if (file !== undefined && known.has(file) && !files.includes(file)) {
        files.push(file);
      }
    }
    if (files.length === 0) {
      continue;
    }

    const cells = line
      .split('|')
      .map((cell) => cell.trim())
      .filter((cell) => cell !== '');
    const hashCell = cells.at(-1) ?? '';
    const hashes: string[] = [];
    for (const match of hashCell.matchAll(/`([0-9a-fA-F]{64})`/g)) {
      const hash = match[1];
      if (hash !== undefined) {
        hashes.push(hash.toLowerCase());
      }
    }

    const aligned =
      hashes.length > files.length ? hashes.slice(hashes.length - files.length) : hashes;
    for (const [index, file] of files.entries()) {
      const hash = aligned[index];
      if (hash === undefined) {
        continue;
      }
      const previous = recorded.get(file);
      if (previous !== undefined && previous !== hash) {
        throw new Error(`README 对 ${file} 记录了不一致的 sha256：${previous} / ${hash}`);
      }
      recorded.set(file, hash);
    }
  }

  return recorded;
}

describe.each(EVIDENCE_SPECS)('evidence/$dir', (spec) => {
  const dir = join(EVIDENCE_ROOT, spec.dir);
  const readme = readText(join(dir, 'README.md'));

  it('uses a real Chromium capture script and never calls the evidence a mockup', () => {
    expect(existsSync(dir), `缺少 evidence/${spec.dir}/`).toBe(true);
    expect(existsSync(join(dir, 'README.md')), `缺少 evidence/${spec.dir}/README.md`).toBe(true);

    for (const marker of spec.captureMarkers) {
      expect(readme, `${spec.dir}/README.md 缺少真实捕获来源标记：${marker}`).toContain(marker);
    }
    expect(readme, `${spec.dir}/README.md 不应把证据说成 mockup`).not.toMatch(/mockup/i);

    expect(existsSync(join(dir, spec.captureScript)), `缺少 evidence/${spec.dir}/${spec.captureScript}`).toBe(true);
    const script = readText(join(dir, spec.captureScript));
    expect(
      script,
      `${spec.dir}/${spec.captureScript} 应使用 Playwright Chromium / 真实捕获浏览器`,
    ).toMatch(/chromium|launchCaptureBrowser/i);
    expect(script, `${spec.dir}/${spec.captureScript} 不应生成 mockup`).not.toMatch(/mockup/i);
  });

  it('keeps exactly the audited Before/After PNG inventory with a matched pair', () => {
    expect(pngNames(dir), `${spec.dir} 的 PNG 清单与审计结果不一致`).toEqual(
      [...spec.pngs].sort(),
    );

    const after = new Set(
      spec.pngs.filter((name) => name.startsWith('after-')),
    );
    const pairs = spec.pngs
      .filter((name) => name.startsWith('before-'))
      .map((name) => name.slice('before-'.length))
      .filter((stem) => after.has(`after-${stem}`));
    expect(
      pairs.length,
      `${spec.dir} 至少应有一对同一场景的 Before / After 截图`,
    ).toBeGreaterThanOrEqual(1);
  });

  it('keeps the audited PNG viewport matrix', () => {
    for (const name of spec.pngs) {
      const expected = spec.sizes[name];
      expect(expected, `${spec.dir}/${name} 缺少审计尺寸`).toBeDefined();
      if (expected === undefined) {
        continue;
      }
      expect(
        pngSize(join(dir, name)),
        `${spec.dir}/${name} 的 PNG 尺寸与审计视口不一致`,
      ).toEqual(expected);
    }
  });

  it('records the audited baseline, changed revision, scenario, viewport and theme markers', () => {
    for (const marker of [
      spec.baseline,
      spec.after,
      'Before',
      'After',
      '场景',
      '1440×1000',
      '320×640',
      'reducedMotion',
      'sha256',
    ]) {
      expect(readme, `${spec.dir}/README.md 缺少审计标记：${marker}`).toContain(marker);
    }
    expect(readme, `${spec.dir}/README.md 应记录深色主题`).toMatch(/深色|dark/i);
  });

  it('records a sha256 for every PNG that matches the committed bytes', () => {
    const recorded = recordedPngHashes(readme, spec.pngs);

    for (const name of spec.pngs) {
      const actual = sha256(join(dir, name));
      expect(recorded.get(name), `${spec.dir}/README.md 未记录 ${name} 的 sha256`).toBe(actual);
      expect(readme, `${spec.dir}/README.md 正文未出现 ${name} 的 sha256`).toContain(actual);
    }

    for (const [name, hash] of recorded) {
      expect(spec.pngs, `${spec.dir}/README.md 记录了清单外文件：${name}`).toContain(name);
      expect(hash, `${name} 的 sha256 应为 64 位小写十六进制`).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('links only repository paths that exist', () => {
    const links = localLinkTargets(readme);
    expect(links, `${spec.dir}/README.md 应至少有一个相对链接`).not.toHaveLength(0);

    for (const link of links) {
      expect(
        existsSync(resolve(dir, link)),
        `${spec.dir}/README.md 的链接目标不存在：${link}`,
      ).toBe(true);
    }
  });
});

describe('docs/screenshots README #633–#636 evidence index', () => {
  const readme = readText(SCREENSHOTS_README);
  const indexSection = section(readme, INDEX_HEADING);

  it('records each evidence README entry, baseline, revision, viewport and capture environment', () => {
    for (const spec of EVIDENCE_SPECS) {
      const link = `../../evidence/${spec.dir}/README.md`;
      const bullet = indexSection.split('\n').find((line) => line.includes(link));
      expect(bullet, `索引节缺少 ${spec.dir} 的条目`).toBeDefined();
      if (bullet === undefined) {
        continue;
      }

      const environment = spec.captureMarkers.includes('容器') ? '容器' : '宿主';
      const otherEnvironment = environment === '容器' ? '宿主' : '容器';
      for (const marker of [
        spec.game,
        spec.baseline,
        spec.after,
        environment,
        '1440×1000',
        '320×640',
        'DPR',
      ]) {
        expect(bullet, `索引节 ${spec.dir} 条目缺少：${marker}`).toContain(marker);
      }
      expect(bullet, `索引节 ${spec.dir} 条目混淆了捕获环境`).not.toContain(otherEnvironment);
      expect(bullet, `索引节 ${spec.dir} 条目不应指向 PNG`).not.toMatch(/\.png/);
    }

    const indexLinks = localLinkTargets(indexSection);
    expect(indexLinks).toHaveLength(EVIDENCE_SPECS.length);
    expect(indexLinks.filter((target) => target.endsWith('.png'))).toEqual([]);
    for (const link of indexLinks) {
      expect(existsSync(resolve(SCREENSHOTS_DIR, link)), `目录链接不存在：${link}`).toBe(true);
    }

    expect(indexSection, '索引节应声明证据不是 mockup').toContain('不是 mockup');
    expect(indexSection, '索引节应说明这些是历史证据').toContain('历史证据');
    expect(indexSection, '索引节应引用 #137 口径').toContain('#137');
  });

  it('does not turn evidence PNGs into docs/screenshots rows or copies', () => {
    expect(
      indexSection,
      '索引节不应把 evidence PNG 以反引号文件行写成本目录的截图',
    ).not.toMatch(/`[^`\n]+\.png`/);

    for (const spec of EVIDENCE_SPECS) {
      for (const name of spec.pngs) {
        expect(
          existsSync(join(SCREENSHOTS_DIR, name)),
          `evidence PNG 不应复制到 docs/screenshots：${name}`,
        ).toBe(false);
      }
    }
  });
});
