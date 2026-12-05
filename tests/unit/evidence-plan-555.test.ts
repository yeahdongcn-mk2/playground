import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_DIR = join(ROOT, 'evidence', 'plan-555');
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const E2E_LOG = join(EVIDENCE_DIR, 'e2e-online-series.log');
const SERIES_UI_DIR = join(ROOT, 'evidence', 'plan-579-series-ui');
const CAPTURE_REPORT = join(SERIES_UI_DIR, 'capture-report.json');
const E2E_SPEC = join(ROOT, 'tests', 'e2e', 'online-series.spec.ts');
const ROOM_VIEW = join(
  ROOT,
  'src',
  'games',
  'minesweeper',
  'online',
  'client',
  'room-view.ts',
);

/** The fixed Playwright image both archived CI runs used. */
const PLAYWRIGHT_IMAGE_PIN =
  'mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05f8a734509a7b3f26a912639488ee08f58a7b292d14d62271bcff9038768f';

/** The 16 Before/After captures the index must register one by one. */
const PNG_FILES = [
  'before-playing-1-0-desktop.png',
  'before-playing-1-1-desktop.png',
  'before-finished-2-1-desktop.png',
  'before-finished-1-0-pending-desktop.png',
  'before-playing-1-0-mobile.png',
  'before-playing-1-1-mobile.png',
  'before-finished-2-1-mobile.png',
  'before-finished-1-0-pending-mobile.png',
  'after-playing-1-0-desktop.png',
  'after-playing-1-1-desktop.png',
  'after-finished-2-1-desktop.png',
  'after-finished-1-0-pending-desktop.png',
  'after-playing-1-0-mobile.png',
  'after-playing-1-1-mobile.png',
  'after-finished-2-1-mobile.png',
  'after-finished-1-0-pending-mobile.png',
];

/** The PNG file signature; a renamed text/mockup file must not pass. */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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

interface CaptureRow {
  readonly file: string;
  readonly phase: 'before' | 'after';
  readonly viewport: string;
  readonly deviceScaleFactor: number;
  readonly theme: string;
  readonly seriesVisible: boolean;
}

interface CaptureReport {
  readonly engine: string;
  readonly imageDigest: string;
  readonly rows: readonly CaptureRow[];
}

const README = readFileSync(README_PATH, 'utf8');

describe('evidence/plan-555 evidence index', () => {
  it('exists and records the #555 scope honestly', () => {
    expect(existsSync(README_PATH), '缺少 evidence/plan-555/README.md').toBe(true);
    expect(README.length).toBeGreaterThan(0);

    for (const marker of ['#555', '#579', '系列比分', '双浏览器']) {
      expect(README, `README 缺少诚实声明标记：${marker}`).toContain(marker);
    }

    // The two evidence gaps #579 t0 closed must not be declared open again.
    for (const stale of ['缺失', '待 t2', '仍未归档', '只有这份 README']) {
      expect(README, `README 仍保留旧缺口声明：${stale}`).not.toContain(stale);
    }
  });

  it('records the delivered UI and spec plus the archived Before/After evidence', () => {
    expect(README).toContain('#556');
    expect(README).toContain('room-view.ts');
    expect(README).toContain('series-score');
    expect(README).toContain('series-round');
    expect(README).toContain('series-status');

    expect(README).toContain('#554');
    expect(README).toContain('tests/e2e/online-series.spec.ts');
    expect(README).toContain('双浏览器');

    expect(README).toContain('Before/After');
    expect(README).toContain('#579');
    expect(README).toContain('capture-report.json');
    expect(README).toContain('e2e-online-series.log');

    // The delivered UI/spec must not still be described as missing.
    expect(README).not.toContain('未合入 main');
    expect(README).not.toMatch(/online-series\.spec\.ts[^\n]*不存在/);
  });

  it('links only repository paths that exist', () => {
    expect(README).toContain('[`evidence/plan-540/`](../plan-540/README.md)');
    expect(README).toContain('不包含系列比分');
    expect(README).toContain('不能用它代替 #556 的系列比分证据');

    const links = localLinkTargets(README);
    expect(links, 'README 应至少有一个仓库内相对链接').not.toHaveLength(0);

    const expectedLinks = [
      '../../docs/minesweeper-online-design.md',
      '../../tests/unit/online-series-contracts.test.ts',
      '../../tests/unit/online-room-series-state.test.ts',
      '../../src/games/minesweeper/online/client/series.ts',
      '../../src/games/minesweeper/online/client/room-view.ts',
      '../../tests/e2e/online-series.spec.ts',
      '../plan-540/README.md',
      '../plan-579-series-ui/README.md',
      '../plan-579-series-ui/capture-report.json',
      'e2e-online-series.log',
      ...PNG_FILES.map((file) => `../plan-579-series-ui/${file}`),
    ];
    for (const link of expectedLinks) {
      expect(links, `README 缺少链接：${link}`).toContain(link);
    }

    for (const link of links) {
      const target = resolve(EVIDENCE_DIR, link);
      expect(
        existsSync(target),
        `README 的链接目标不存在：${link}（解析为 ${target}）`,
      ).toBe(true);
    }
  });

  it('makes no unverified shipped or playtested claims', () => {
    for (const claim of ['已上线', '已试玩', '公网可玩']) {
      expect(README, `README 不应声称：${claim}`).not.toContain(claim);
    }
  });

  it('archives 16 real PNGs with a matching capture report', () => {
    const pngs = readdirSync(SERIES_UI_DIR)
      .filter((name) => name.endsWith('.png'))
      .sort();
    expect(pngs, '系列比分证据目录应有 16 张 PNG').toEqual([...PNG_FILES].sort());

    const links = localLinkTargets(README);
    for (const file of PNG_FILES) {
      const bytes = readFileSync(join(SERIES_UI_DIR, file));
      expect(
        bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE),
        `${file} 不是真实 PNG 字节`,
      ).toBe(true);
      expect(links, `README 应逐张登记 ${file}`).toContain(
        `../plan-579-series-ui/${file}`,
      );
    }

    const report = JSON.parse(readFileSync(CAPTURE_REPORT, 'utf8')) as CaptureReport;
    expect(report.engine).toBe('Chromium');
    expect(report.imageDigest).toBe(PLAYWRIGHT_IMAGE_PIN.split('@')[1]);
    expect(report.rows).toHaveLength(PNG_FILES.length);
    expect(report.rows.map((row) => row.file).sort()).toEqual([...PNG_FILES].sort());
    for (const row of report.rows) {
      expect(['1440x1000', '390x844']).toContain(row.viewport);
      expect(row.deviceScaleFactor).toBe(row.viewport === '390x844' ? 2 : 1);
      expect(row.theme).toBe('dark');
      // Before must not render the series block; After must render it.
      expect(row.seriesVisible).toBe(row.phase === 'after');
    }

    // The index links the registered files; it must not inline a substitute
    // image that bypasses the per-file registration above.
    expect(README, '证据索引不应嵌入图片').not.toMatch(/!\[[^\]]*\]\(/);
    expect(README, '证据索引不应嵌入 img 标签').not.toContain('<img');

    const files = readdirSync(EVIDENCE_DIR).sort();
    expect(files, '证据索引目录应只有 README 与归档日志').toEqual([
      'README.md',
      'e2e-online-series.log',
    ]);
  });

  it('archives the real two-browser e2e CI output', () => {
    expect(existsSync(E2E_LOG), '缺少 e2e-online-series.log').toBe(true);
    const log = readFileSync(E2E_LOG, 'utf8');
    expect(log.length).toBeGreaterThan(0);

    for (const run of [
      'https://github.com/yeahdongcn-mk2/playground/actions/runs/47486443040',
      'https://github.com/yeahdongcn-mk2/playground/actions/runs/47488126732',
    ]) {
      expect(log, `e2e 日志缺少 run URL：${run}`).toContain(run);
    }
    for (const sha of [
      '9c65859933289210e39e1367485d8126f08299fe',
      'd63ea9cc2bdef10140c1c455535ab1ea69f45f6f',
    ]) {
      expect(log, `e2e 日志缺少 head sha：${sha}`).toContain(sha);
    }
    expect(log).toContain(PLAYWRIGHT_IMAGE_PIN);
    expect(log).toContain('npm run test:e2e');

    const passingLines =
      log.match(
        /✓\s+72 \[chromium\] › tests\/e2e\/online-series\.spec\.ts:312:3 › .*plays a deterministic 2:1 series across two browsers, reconnects mid-round and resets on rematch/g,
      ) ?? [];
    expect(passingLines, '两个 run 各应有一条 online-series 通过行').toHaveLength(2);
    expect(
      log.match(/^\S+Z\s+249 passed \(/gm),
      '两个 run 各应有一条 249 passed 步骤日志行',
    ).toHaveLength(2);

    expect(README, '索引应链接归档日志').toContain('e2e-online-series.log');
  });

  it('records the wired series DOM and the delivered two-browser e2e spec', () => {
    const roomView = readFileSync(ROOM_VIEW, 'utf8');
    for (const domMarker of ['series-score', 'series-round', 'series-status']) {
      expect(
        roomView,
        `room-view.ts 应已接入 ${domMarker}（#579 t1）`,
      ).toContain(domMarker);
    }
    expect(
      existsSync(E2E_SPEC),
      'tests/e2e/online-series.spec.ts 应在 #579 t0（PR #607）合入',
    ).toBe(true);
  });
});
