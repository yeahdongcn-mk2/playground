import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCREENSHOTS_README = readFileSync(
  join(ROOT, 'docs', 'screenshots', 'README.md'),
  'utf8',
);
const ROOT_README = readFileSync(join(ROOT, 'README.md'), 'utf8');
const SNAKE_DESIGN = readFileSync(join(ROOT, 'docs', 'snake-design.md'), 'utf8');
const HISTORICAL_SECTION = SCREENSHOTS_README.slice(
  SCREENSHOTS_README.indexOf('## 历史 After 证据与当前构建不一致（Issue #137）'),
  SCREENSHOTS_README.indexOf('## CI：截图文档整页尺寸校验（Issue #134）'),
);

const SCORES_HEADING = '## scores：扫雷本地最高用时榜';
const SCORES_CLEAR_HEADING = '## scores-clear：扫雷最高用时「清空记录」';
const HISTORICAL_COMMIT = '338d06c';
const PLAIN_COMMAND = 'npm run screenshots:minesweeper:scores';
const OVERWRITE_FLAG = '--allow-historical-overwrite';
const DESKTOP_AFTER = 'after-minesweeper-scores-desktop.png';
const MOBILE_AFTER = 'after-minesweeper-scores-320x640.png';
const DESKTOP_CLEAR = 'after-minesweeper-clear-scores-desktop.png';
const MOBILE_CLEAR = 'after-minesweeper-clear-scores-320x640.png';

/** The text of one level-2 section, up to the next level-2 heading. */
function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start < 0) {
    throw new Error(`missing section: ${heading}`);
  }
  const end = text.indexOf('\n## ', start + heading.length);
  return text.slice(start, end === -1 ? undefined : end);
}

/** The Markdown table row that names the given screenshot. */
function screenshotRow(text: string, file: string): string {
  const row = text
    .split('\n')
    .find((line) => line.startsWith('|') && line.includes(`\`${file}\``));
  if (row === undefined) {
    throw new Error(`missing table row for: ${file}`);
  }
  return row;
}

const SCORES = section(SCREENSHOTS_README, SCORES_HEADING);
const SCORES_CLEAR = section(SCREENSHOTS_README, SCORES_CLEAR_HEADING);

describe('scores screenshot historical evidence docs', () => {
  it('marks both scores After screenshots as #45 subtask 1 historical evidence', () => {
    expect(SCORES).toContain('历史证据');
    expect(SCORES).toContain('#45 子任务 1');
    expect(SCORES).toContain(HISTORICAL_COMMIT);
    expect(SCORES).toContain(DESKTOP_AFTER);
    expect(SCORES).toContain(MOBILE_AFTER);
    expect(SCORES).toContain('不代表当前 UI');
    expect(screenshotRow(SCORES, DESKTOP_AFTER)).toContain('#45 子任务 1 历史证据');
    expect(screenshotRow(SCORES, MOBILE_AFTER)).toContain('#45 子任务 1 历史证据');
  });

  it('no longer presents the plain command as how the historical After images are generated', () => {
    const legacyInstruction = /^-\s*生成 After：`npm run screenshots:minesweeper:scores`/m;
    expect(SCORES).not.toMatch(legacyInstruction);

    const generationLines = SCORES.split('\n').filter(
      (line) => line.includes('生成 After') && line.includes(PLAIN_COMMAND),
    );
    expect(generationLines.length).toBeGreaterThan(0);
    for (const line of generationLines) {
      expect(line).toContain('历史证据');
      expect(line).toContain(OVERWRITE_FLAG);
    }
  });

  it('documents the default refusal and the explicit overwrite flag', () => {
    expect(SCORES).toContain('默认拒绝覆盖');
    expect(SCORES).toContain(OVERWRITE_FLAG);
    expect(SCORES).toMatch(/启动 preview[^。]*之前/);
    expect(SCORES).toContain('整页尺寸');
    expect(SCORES).toContain('重建');
  });

  it('points to scores-clear as the current UI evidence', () => {
    expect(SCORES).toContain('scores-clear');
    expect(SCORES).toContain('当前 UI');
    expect(SCORES_CLEAR).toContain('清空记录');
    expect(SCORES_CLEAR).toContain(DESKTOP_CLEAR);
    expect(SCORES_CLEAR).toContain(MOBILE_CLEAR);
  });

  it('keeps the historical full-page sizes and descriptions, not the current panel sizes', () => {
    const desktop = screenshotRow(SCORES, DESKTOP_AFTER);
    const mobile = screenshotRow(SCORES, MOBILE_AFTER);
    expect(desktop).toContain('1440×1606');
    expect(mobile).toContain('640×4098');
    expect(desktop).toContain('还没有「清空记录」');
    expect(mobile).toContain('还没有「清空记录」');
    expect(desktop).not.toContain('1440×1661');
    expect(mobile).not.toContain('640×4210');
  });

  it('marks the root README screenshot command row as historical evidence too', () => {
    const row = ROOT_README.split('\n').find((line) =>
      line.startsWith('| `npm run screenshots:minesweeper:scores`'),
    );
    expect(row).toBeDefined();
    expect(row).toContain('历史证据');
    expect(row).toContain('清空记录');
    expect(row).toContain(OVERWRITE_FLAG);
  });
});

describe('fixed-container historical overwrite docs (Issue #199)', () => {
  it('documents that the overwrite flag only works inside the fixed container', () => {
    expect(HISTORICAL_SECTION).toContain('npm run screenshots:container');
    expect(HISTORICAL_SECTION).toContain(OVERWRITE_FLAG);
    expect(HISTORICAL_SECTION).toContain('固定容器');
    expect(HISTORICAL_SECTION).toContain('source=container');
  });

  it('documents the docs capture commit and sha256 manifest update checklist', () => {
    expect(HISTORICAL_SECTION).toContain('capture-sha256-manifest.json');
    expect(HISTORICAL_SECTION).toContain('捕获 commit');
    expect(HISTORICAL_SECTION).toContain('checklist');
  });

  it('shows the container form of the snake overwrite command', () => {
    expect(SNAKE_DESIGN).toContain(
      'npm run screenshots:container -- screenshots:snake --allow-historical-overwrite',
    );
    expect(SNAKE_DESIGN).toContain('capture-sha256-manifest.json');
  });

  it('shows the container form in every root README screenshot row that mentions the flag', () => {
    const rows = ROOT_README.split('\n').filter(
      (line) => line.startsWith('| `npm run screenshots') && line.includes(OVERWRITE_FLAG),
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row).toContain('npm run screenshots:container');
    }
  });
});

describe('#1208 t3 Canvas 2D recapture evidence', () => {
  const T3_HEADING =
    '## #1208 t3：Canvas 2D 迁移与引擎 / 页脚文案后的截图重拍';
  const T3 = section(SCREENSHOTS_README, T3_HEADING);
  const CAPTURE_COMMIT = 'e879bfd5ed7955bc53acb68bfbb00b890dcdc830';

  function manifests(): Array<{
    captures: Array<{
      file: string;
      sha256: string;
      command: string;
      provenance: { captureCommit: string };
    }>;
  }> {
    return [
      'capture-sha256-manifest.json',
      'capture-sha256-manifest-desktop.json',
      'capture-sha256-manifest-mobile.json',
    ].map(
      (name) =>
        JSON.parse(
          readFileSync(join(ROOT, 'docs', 'screenshots', name), 'utf8'),
        ) as {
          captures: Array<{
            file: string;
            sha256: string;
            command: string;
            provenance: { captureCommit: string };
          }>;
        },
    );
  }

  it('pins every recaptured manifest hash, command and capture commit', () => {
    const captures = new Map(
      manifests().flatMap((manifest) =>
        manifest.captures.map((capture) => [capture.file, capture] as const),
      ),
    );
    const expected = [
      [
        'after-blank-desktop.png',
        '47a433396b02b843d36b7b44e1eb832f72a810b1350b2ffc5586bc9586293f18',
        'npm run screenshots:container -- screenshots',
      ],
      [
        'after-blank-mobile.png',
        'fedf079af4a98057792d19d1029ccffce24a2752b705f894ffa0d1f1c999cd80',
        'npm run screenshots:container -- screenshots',
      ],
      [
        'after-blank-webkit.png',
        '6bbbfb9329925b4b8fbd621811fc83d75317f7e9a3c0fddc82b13108637d7180',
        'npm run screenshots:container -- screenshots:webkit',
      ],
      [
        'after-hub-webkit.png',
        '9f34bbd572baff94e78da26e2f8bee3012cac58687049d497d136d2bd9f304fe',
        'npm run screenshots:container -- screenshots:webkit',
      ],
      [
        'after-snake-webkit.png',
        '17f5b15af8a9967f265681e7b85b317715783530f37ac5e7ab89f4323f369263',
        'npm run screenshots:container -- screenshots:snake:webkit',
      ],
      [
        'after-breakout-playing-webkit.png',
        '4f63eeb016c2a3def1b4fc6e6a727a63e81eb8b241291e9bd827badb2913388c',
        'npm run screenshots:container -- screenshots:breakout:webkit',
      ],
      [
        'after-breakout-ready-webkit.png',
        '5d4bc49262d3f0ca8c7a889a6b96c173a7dde01f584dd23d69aab89f7b8b2471',
        'npm run screenshots:container -- screenshots:breakout:webkit',
      ],
      [
        'after-breakout-levelclear-webkit.png',
        '1b9b358396397a4c7bdec2c15ce092e437adf026bb508708701008acb71e06d5',
        'npm run screenshots:container -- screenshots:breakout:webkit',
      ],
      [
        'after-breakout-gameover-webkit.png',
        '7ea0a97a63d22859fb6c5c27b7af26425516330bbb7768fe9ec9659b5ae9c761',
        'npm run screenshots:container -- screenshots:breakout:webkit',
      ],
      [
        'after-minesweeper-scores-webkit.png',
        'b96cd4e713a53795bed7e048678246fbc70f93ecc084a2f71191ded4dc8cbe61',
        'npm run screenshots:container -- screenshots:minesweeper:scores:webkit',
      ],
    ] as const;

    for (const [file, sha256, command] of expected) {
      const capture = captures.get(file);
      expect(capture, `missing manifest capture for ${file}`).toBeDefined();
      expect(capture?.sha256).toBe(sha256);
      expect(capture?.command).toBe(command);
      expect(capture?.provenance.captureCommit).toBe(CAPTURE_COMMIT);
      expect(T3).toContain(`\`${file}\``);
      expect(T3).toContain(`\`${sha256}\``);
      expect(T3).toContain(command);
      const row = screenshotRow(SCREENSHOTS_README, file);
      expect(row).toContain(`\`${sha256}\``);
      expect(row).toContain(`\`${CAPTURE_COMMIT}\``);
    }

    // #1208 t3 keeps its original 2048 records as history even though the
    // current manifest moved on with #1358 t2.
    expect(T3).toContain(
      '94b72d519e477efdce5517c04ee4dfb61fc85608121d3beca23007798e9d8497',
    );
    expect(T3).toContain(
      '286bf7da0fc81d10ff777c8cd39f74f36b1d0f1a312b48b971cf218318af5794',
    );
    expect(T3).toContain(CAPTURE_COMMIT);
  });

  it('records the #1358 t2 2048 settlement recapture with its baseline and capture commit', () => {
    const RECAPTURE_HEADING =
      '## 2048 新纪录结算文案后的截图重拍（Issue #1358 / 子任务 2）';
    const RECAPTURE = section(SCREENSHOTS_README, RECAPTURE_HEADING);
    const BEFORE = '73faf5a2a3f889f0df924483a36347b33776e1af';
    const CAPTURE_COMMIT = '53d9038d35cebea278cbe07ace101cc99d2ffc49';
    expect(RECAPTURE).toContain(BEFORE);
    expect(RECAPTURE).toContain(CAPTURE_COMMIT);
    expect(RECAPTURE).toContain('新纪录！');
    expect(RECAPTURE).toContain('这局刷新了你的最高分。');
    expect(RECAPTURE).toContain('最高 4 分');
    expect(RECAPTURE).toContain('无路可走');
    expect(RECAPTURE).toContain('最高 100 分');
    expect(RECAPTURE).toContain('93820da8edeb9c95b172a2d6d1ec79183cb0260a86546a57dc2ff5623b7407ea');
    expect(RECAPTURE).toContain('2902f82adbf8a0a0af8807318929b71b077d93180704979759bd7c0177217884');
    expect(RECAPTURE).toContain('286bf7da0fc81d10ff777c8cd39f74f36b1d0f1a312b48b971cf218318af5794');

    const captures = new Map(
      manifests().flatMap((manifest) =>
        manifest.captures.map((capture) => [capture.file, capture] as const),
      ),
    );
    const expected = [
      [
        'after-2048-playing-webkit.png',
        'ac0ae4cbee6da268245ac7d5db327deb0f2fa6177a23210db49c77d1fdaf9208',
      ],
      [
        'after-2048-gameover-webkit.png',
        '4d235d6dfaf10bd8c63ea544759e8c71d381a9ee807017aec2ac1fd988c4a0a1',
      ],
    ] as const;
    for (const [file, sha256] of expected) {
      const capture = captures.get(file);
      expect(capture, `missing manifest capture for ${file}`).toBeDefined();
      expect(capture?.sha256).toBe(sha256);
      expect(capture?.command).toBe(
        'npm run screenshots:container -- screenshots:2048:webkit',
      );
      expect(capture?.provenance.captureCommit).toBe(CAPTURE_COMMIT);
      expect(RECAPTURE).toContain(`\`${sha256}\``);
      expect(SCREENSHOTS_README).toContain(`\`${sha256}\``);
      const row = screenshotRow(SCREENSHOTS_README, file);
      expect(row).toContain(`\`${sha256}\``);
      expect(row).toContain(`\`${CAPTURE_COMMIT}\``);
    }

    const desktopGameover = createHash('sha256')
      .update(
        readFileSync(
          join(ROOT, 'docs', 'screenshots', 'after-2048-gameover-desktop.png'),
        ),
      )
      .digest('hex');
    const mobileGameover = createHash('sha256')
      .update(
        readFileSync(
          join(ROOT, 'docs', 'screenshots', 'after-2048-gameover-mobile.png'),
        ),
      )
      .digest('hex');
    expect(RECAPTURE).toContain(desktopGameover);
    expect(RECAPTURE).toContain(mobileGameover);
  });

  it('updates hub / blank README tables and the current screenshot hashes', () => {
    const hubDesktop = screenshotRow(SCREENSHOTS_README, 'after-hub-desktop.png');
    const hubMobile = screenshotRow(SCREENSHOTS_README, 'after-hub-mobile.png');
    expect(hubDesktop).toContain('整页 1440×2401');
    expect(hubDesktop).toContain(
      '9a35822ede97b80120906a69e2b1f6176fd56637db691d7f7310766e11f2329a',
    );
    expect(hubMobile).toContain('整页 780×9140');
    expect(hubMobile).toContain(
      'd2a1942f3aa57692f72562bffefe54b7cea2b7952bf5f35ff11c37bf5e59a8b5',
    );
    expect(SCREENSHOTS_README).toContain(
      '47a433396b02b843d36b7b44e1eb832f72a810b1350b2ffc5586bc9586293f18',
    );
    expect(SCREENSHOTS_README).toContain(
      'fedf079af4a98057792d19d1029ccffce24a2752b705f894ffa0d1f1c999cd80',
    );
    expect(T3).not.toContain('62a1773e0bd825bcef44a0b0e0e70b47bc434b84c36ea22647a0e109ed353046');
    expect(T3).not.toContain('4230fb8c15285331686cedffae816e69dcaaa850443ab571b8ae9828a2446850');
  });

  it('records frozen historical evidence and the evidence/plan-1208 source index', () => {
    expect(T3).toContain('冻结历史证据');
    expect(T3).toContain('2048 ready 桌面 / 手机');
    expect(T3).toContain('贪食蛇 ready / gameover 桌面、ready / gameover 手机');
    expect(T3).toContain(
      '打砖块 ready / levelclear / gameover 桌面、ready / gameover 手机',
    );
    expect(T3).toContain('扫雷 ready / playing / lost / won 桌面与手机');
    expect(T3).toContain('所有 `before-*` 图');
    expect(T3).toContain('evidence/plan-1208/README.md');
    expect(SCREENSHOTS_README).toContain(
      '[`evidence/plan-1208/`](../../evidence/plan-1208/README.md)',
    );
    expect(T3).toContain('after-minesweeper-clear-scores-desktop.png');
    expect(T3).toContain('after-minesweeper-clear-scores-320x640.png');
    expect(T3).toContain('npm run screenshots:container -- screenshots:minesweeper:scores-clear');
  });
});

describe('#1271 t2 four-game difficulty evidence source index', () => {
  const EVIDENCE_HEADING =
    '## 四款游戏难度 Before/After 来源（Issue #1271 / 子任务 2）';
  const SECTION = section(SCREENSHOTS_README, EVIDENCE_HEADING);
  const BEFORE_COMMIT = '3b556a49ab49dde302585df575a463c64077b802';
  const AFTER_COMMIT = '08b1fe70a8399ce59eafe019579361977ea0195a';
  const BEFORE_TREE =
    '5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f';
  const AFTER_TREE =
    '31ec9a6831cae0088e6f71b84ee1242b0acfc0ce6ec83f1736b748621d46ab95';
  const CAPTURE_COMMAND =
    'npm run screenshots:container -- evidence/plan-1271/capture.mjs';

  it('links evidence/plan-1271/README.md with the pinned Before/After revisions and 16 captures', () => {
    expect(SECTION).toContain(
      '[`evidence/plan-1271/`](../../evidence/plan-1271/README.md)',
    );
    expect(SECTION).toContain('16 张 PNG');
    expect(SECTION).toContain(BEFORE_COMMIT);
    expect(SECTION).toContain('3b556a49');
    expect(SECTION).toContain(AFTER_COMMIT);
    expect(SECTION).toContain('08b1fe70');
    expect(SECTION).toContain(BEFORE_TREE);
    expect(SECTION).toContain(AFTER_TREE);
    expect(SECTION).toContain(CAPTURE_COMMAND);
    expect(SECTION).toContain('1440×1000');
    expect(SECTION).toContain('320×640');

    const linkedReadme = readFileSync(
      resolve(
        join(ROOT, 'docs', 'screenshots'),
        '../../evidence/plan-1271/README.md',
      ),
      'utf8',
    );
    expect(linkedReadme).toContain(BEFORE_COMMIT);
    expect(linkedReadme).toContain(AFTER_COMMIT);
    expect(linkedReadme).toContain(CAPTURE_COMMAND);
  });

  it('names the read-only evidence guard tests', () => {
    expect(SECTION).toContain('tests/unit/evidence-plan-1271.test.ts');
    expect(SECTION).toContain('tests/unit/screenshot-evidence-docs.test.ts');
    expect(SECTION).toContain('不启动浏览器或容器');
  });
});

describe('#1480 snake settlement overlay Before/After evidence source index', () => {
  const EVIDENCE_HEADING =
    '## 贪食蛇终局结算遮罩宽/高组合断点 Before/After（Issue #1480）';
  const SECTION = section(SCREENSHOTS_README, EVIDENCE_HEADING);
  const BEFORE_COMMIT = '3ff4bec16af328a32052906438fff843bbec6fc6';
  const AFTER_PRODUCT_HEAD = 'efcb38ec4e56e1254e8b36a9017d9f30799812ce';
  const AFTER_MERGE = '685d87ea1671b406b6b69afb3e72dd64cfd366b7';
  const CAPTURE_COMMAND =
    'npm run screenshots:container -- evidence/plan-1480/capture.mjs';
  const VIEWPORTS = [
    '768×640',
    '667×375',
    '1280×720',
    '860×900',
    '861×721',
    '320×640',
    '1440×1000',
  ] as const;

  it('links evidence/plan-1480/README.md with the pinned revisions, viewports, 14 captures and PR evidence link convention', () => {
    expect(SECTION).toContain(
      '[`evidence/plan-1480/`](../../evidence/plan-1480/README.md)',
    );
    expect(SECTION).toContain('14 张 PNG');
    expect(SECTION).toContain('7 视口 × Before/After');
    expect(SECTION).toContain(BEFORE_COMMIT);
    expect(SECTION).toContain('3ff4bec1');
    expect(SECTION).toContain(AFTER_PRODUCT_HEAD);
    expect(SECTION).toContain('efcb38ec');
    expect(SECTION).toContain(AFTER_MERGE);
    expect(SECTION).toContain('685d87ea');
    for (const viewport of VIEWPORTS) {
      expect(SECTION).toContain(viewport);
    }
    expect(SECTION).toContain('#/games/snake?debug=1&food=0,0');
    expect(SECTION).toContain('dark');
    expect(SECTION).toContain('reduce');
    expect(SECTION).toContain('zh-CN');
    expect(SECTION).toContain('UTC');
    expect(SECTION).toContain('撞上了');
    expect(SECTION).toContain('gameover');
    expect(SECTION).toContain('同一成就进度');
    expect(SECTION).toContain('固定 Playwright 容器');
    expect(SECTION).toContain(CAPTURE_COMMAND);

    const convention = section(SCREENSHOTS_README, '## PR 描述证据链接固定约定（强制）');
    expect(convention).toContain(
      'PR 描述中的 Before/After 证据链接必须固定到 commit SHA 或 `main`',
    );
    expect(convention).toContain('`blob` / `raw`');
    expect(convention).toContain('禁止 `blob/agent/...` 等分支链接');
    expect(convention).toContain('分支清理');
    expect(convention).toContain('返回 200');
    expect(convention).toContain('fc29ca9285d1a0e784bc3ef6ec2329410aac50d6');
    expect(SCREENSHOTS_README).not.toMatch(/github\.com\/[^)\s]+\/(?:blob|raw)\/agent\//);
    const linkedRefs = [
      ...SCREENSHOTS_README.matchAll(
        /https:\/\/github\.com\/[^)\s]+\/(?:blob|raw)\/([^/)\s]+)/g,
      ),
    ];
    for (const match of linkedRefs) {
      const ref = match[1] ?? '';
      expect(
        ref === 'main' || /^[0-9a-f]{7,40}$/.test(ref),
        `evidence link ref must be main or a commit SHA: ${ref}`,
      ).toBe(true);
    }
  });

  it('points to an existing evidence README that records the same revisions, viewports, scene and command', () => {
    const linkedReadmePath = resolve(
      join(ROOT, 'docs', 'screenshots'),
      '../../evidence/plan-1480/README.md',
    );
    expect(existsSync(linkedReadmePath)).toBe(true);
    const linkedReadme = readFileSync(linkedReadmePath, 'utf8');
    expect(linkedReadme).toContain(BEFORE_COMMIT);
    expect(linkedReadme).toContain('3ff4bec1');
    expect(linkedReadme).toContain(AFTER_PRODUCT_HEAD);
    expect(linkedReadme).toContain('efcb38ec');
    expect(linkedReadme).toContain(AFTER_MERGE);
    expect(linkedReadme).toContain('685d87ea');
    expect(linkedReadme).toContain('14 张 PNG');
    for (const viewport of VIEWPORTS) {
      expect(linkedReadme).toContain(viewport);
    }
    expect(linkedReadme).toContain('#/games/snake?debug=1&food=0,0');
    expect(linkedReadme).toContain('撞上了');
    expect(linkedReadme).toContain('固定 Playwright 容器');
    expect(linkedReadme).toContain(CAPTURE_COMMAND);
    expect(linkedReadme).toContain('tests/unit/evidence-plan-1480.test.ts');
  });

  it('names the fixed archive extraction and read-only guard tests', () => {
    expect(SECTION).toContain('git archive 3ff4bec1');
    expect(SECTION).toContain('git archive 685d87ea');
    expect(SECTION).toContain('tests/unit/evidence-plan-1480.test.ts');
    expect(SECTION).toContain('tests/unit/screenshot-evidence-docs.test.ts');
  });

  it('keeps #1480 evidence out of docs/screenshots tables and PNG copies', () => {
    expect(SECTION).not.toMatch(/^\|/m);
    for (const phase of ['before', 'after']) {
      for (const viewport of VIEWPORTS) {
        const size = viewport.replace('×', 'x');
        expect(
          existsSync(
            join(
              ROOT,
              'docs',
              'screenshots',
              `${phase}-snake-settlement-${size}.png`,
            ),
          ),
        ).toBe(false);
      }
    }
  });
});
