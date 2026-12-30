import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assertEvidenceReproPinsReachable,
  checkEvidenceReproPin,
  extractEvidenceReproPins,
} from '../../scripts/lib/evidence-provenance-pin.mjs';
import { computeProductTreeDigest } from '../../scripts/lib/product-tree-provenance.mjs';
import { gamepadHintFor } from '../../src/share/gamepad-controls';

/**
 * Explicit Vitest budget for the README reproduction-pin guard: the shared
 * reachability helper spawns several git commands per pin, which can exceed
 * Vitest's 5000ms default on a loaded host. The helper's own child-process
 * timeouts are unchanged.
 */
const README_PIN_CASE_TIMEOUT_MS = 60_000;

/**
 * Structural guard for the Minesweeper gamepad connection hint Before / After
 * evidence (Issue #1877 / t1).
 *
 * The four PNGs are produced by `evidence/plan-1877/t1/capture.mjs` inside the
 * fixed Playwright container from two git-archive product trees: Before is the
 * main baseline be7968ed and After is the main squash merge 4de690f6, whose
 * product tree is byte-identical to the historical PR branch commit 77ca00c1.
 * Both trees receive the same injected fake standard gamepad. This suite never
 * runs the capture; it re-reads the committed bytes and fails when the file
 * list, PNG dimensions / sha256 values, commit identifiers, provenance, README
 * recipe, injected gamepad scenario or asserted hint copy drifts. It also keeps
 * the merged evidence revision tied to the current Minesweeper view: the view
 * must keep rendering the shared `gamepadHintFor('minesweeper')` copy as the
 * single `gamepad-hint` element shown in the After captures.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const EVIDENCE_RELATIVE = 'evidence/plan-1877/t1';
const EVIDENCE_DIR = join(ROOT, EVIDENCE_RELATIVE);
const README_PATH = join(EVIDENCE_DIR, 'README.md');
const REPORT_PATH = join(EVIDENCE_DIR, 'capture-report.json');
const SCRIPT_PATH = join(EVIDENCE_DIR, 'capture.mjs');
const SCRIPT_NAME = `${EVIDENCE_RELATIVE}/capture.mjs`;
const CAPTURE_COMMAND = `npm run screenshots:container -- ${SCRIPT_NAME}`;

const BEFORE_COMMIT = 'be7968ed38d26f5715206852d44a01e0a231d50a';
const BEFORE_SHORT = 'be7968ed';
const AFTER_COMMIT = '4de690f6cd49b7cbaa542968aefea1399dab3417';
const AFTER_SHORT = '4de690f6';
/** Historical PR branch commit; same product tree, never a reproduction pin. */
const HISTORICAL_AFTER_COMMIT = '77ca00c19eac4729aa2582b15c8d72ec42c360c9';
const HISTORICAL_AFTER_SHORT = '77ca00c1';
const BEFORE_PRODUCT_TREE_SHA256 =
  '1c9fd1c9f15169cc70770b3c8bd3bf9e4ec44573dca5f74f3678c101568733bf';
/** Same digest as the historical PR branch commit 77ca00c1. */
const AFTER_PRODUCT_TREE_SHA256 =
  '7419ffdaf6a748a74a6492bcdd576334c351da7b5b46c5b907a2306a70dd99a8';
const PRODUCT_FILE_COUNT = 178;
const PINNED_FILES = {
  view: 'src/games/minesweeper/view.ts',
  css: 'src/games/minesweeper/minesweeper.css',
  appCss: 'src/styles/app.css',
  keyboard: 'src/share/keyboard-controls.ts',
  gamepadControls: 'src/share/gamepad-controls.ts',
  gamepad: 'src/core/gamepad.ts',
} as const;
const BEFORE_HASHES = {
  view: '998e2f7bc41f7eed290ef2bc8f6f6864eba74a97d82447696f6931ce07780add',
  css: 'f7c800b343d0b51ad10920308d88a969f0d679dccd9da71bb7e56b3b4a0ef756',
  appCss: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
  keyboard: 'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a',
  gamepadControls: 'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119',
  gamepad: '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c',
} as const;
const AFTER_HASHES = {
  view: 'e5df9d867ee55495a55bb7bef3969e0d59519d3142c24add63381eb86699fb0f',
  css: 'f7c800b343d0b51ad10920308d88a969f0d679dccd9da71bb7e56b3b4a0ef756',
  appCss: '318f6302c6245b982208ae59c267a14f05064fc1ad0be6962d10fa18616331fa',
  keyboard: 'b2b1f72d8dc1c9d110ea542733af521e9476897591d2b9c43ee9844be4d2215a',
  gamepadControls: 'feabe2dacfaca452b9153c38ab1c59d36a503d2b534c136161c63020f69c2119',
  gamepad: '30083ac80dc58c1d8574b92e6a9b7fe9ee4ec10e2e53caa7ff213812a7391f4c',
} as const;
const HINT_COPY =
  '方向键 / 左摇杆移动棋盘焦点，A 翻开当前格，X 切换插旗，Y 重新开始';
const SCENARIO_HASH = '#/games/minesweeper?debug=1';
const PNG_SIGNATURE = '89504e470d0a1a0a';

type Phase = 'before' | 'after';
type ViewportName = 'desktop-1440x1000' | 'mobile-320x640';

interface Viewport {
  readonly kind: string;
  readonly name: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
}

interface Shot {
  readonly file: string;
  readonly phase: Phase;
  readonly viewport: ViewportName;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
}

interface Assertions {
  readonly statusReady: boolean;
  readonly noHorizontalOverflow: boolean;
  readonly controlsCount: number;
  readonly keyboardHelp: boolean;
  readonly gamepadHintsCount: number;
  readonly gamepadHintText: string | null;
  readonly gamepadHintInsideControls: boolean;
  readonly boardCells: number;
  readonly pageErrors: number;
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface CaptureState {
  readonly status: string;
  readonly controlsHeading: string;
  readonly controlsRows: number;
  readonly keyboardHelpText: string;
  readonly gamepadHints: readonly string[];
  readonly gamepadHintInsideControls: boolean;
  readonly gamepadHintBox: Box | null;
  readonly boardCells: number;
  readonly overflow: {
    readonly scrollWidth: number;
    readonly clientWidth: number;
  };
}

interface CaptureRecord {
  readonly name: string;
  readonly phase: Phase;
  readonly viewport: ViewportName;
  readonly viewportPixels: { readonly width: number; readonly height: number };
  readonly dpr: number;
  readonly png: { readonly width: number; readonly height: number };
  readonly sha256: string;
  readonly state: CaptureState;
  readonly assertions: Assertions;
}

interface CaptureReport {
  readonly title: string;
  readonly baselineCommit: string;
  readonly baselineShort: string;
  readonly afterCommit: string;
  readonly afterShort: string;
  readonly captureCommand: string;
  readonly engine: string;
  readonly browserVersion: string;
  readonly theme: string;
  readonly reducedMotion: string;
  readonly locale: string;
  readonly timezone: string;
  readonly page: string;
  readonly provenance: {
    readonly before: { readonly commit: string; readonly hashes: typeof BEFORE_HASHES };
    readonly after: { readonly commit: string; readonly hashes: typeof AFTER_HASHES };
  };
  readonly viewports: readonly Viewport[];
  readonly records: readonly CaptureRecord[];
}

const VIEWPORTS: readonly Viewport[] = [
  { kind: 'desktop', name: 'desktop-1440x1000', width: 1440, height: 1000, dpr: 1 },
  {
    kind: 'touch-mobile',
    name: 'mobile-320x640',
    width: 320,
    height: 640,
    dpr: 2.625,
  },
];

const SHOTS: readonly Shot[] = [
  {
    file: 'before-minesweeper-gamepad-hint-desktop-1440x1000.png',
    phase: 'before',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 2104,
    sha256: '8dd4b2b2e4f0d1a11de1fcdcfffc74537193afd23778857beba1796ec73d9cb8',
  },
  {
    file: 'before-minesweeper-gamepad-hint-mobile-320x640.png',
    phase: 'before',
    viewport: 'mobile-320x640',
    width: 840,
    height: 6736,
    sha256: '8c705d83369c6336d5e69c3d1699d02c814551221aa161021ea3a93353d2360b',
  },
  {
    file: 'after-minesweeper-gamepad-hint-desktop-1440x1000.png',
    phase: 'after',
    viewport: 'desktop-1440x1000',
    width: 1440,
    height: 2157,
    sha256: '7b564bce2b058abb6804841b6f1a5e1fb1f8001b5b786a4576edbf0915514925',
  },
  {
    file: 'after-minesweeper-gamepad-hint-mobile-320x640.png',
    phase: 'after',
    viewport: 'mobile-320x640',
    width: 840,
    height: 6878,
    sha256: '5ea1ec4f558567f1ab94569049fd51e64b64d2ca97b04fc49918bf398ba62528',
  },
];

const EXPECTED_FILES = [
  'README.md',
  'capture-report.json',
  'capture.mjs',
  ...SHOTS.map((shot) => shot.file),
].sort();

const readme = readFileSync(README_PATH, 'utf8');
const captureSource = readFileSync(SCRIPT_PATH, 'utf8');
const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8')) as CaptureReport;

function pngSize(bytes: Buffer): { width: number; height: number } {
  expect(
    bytes.subarray(0, 8).equals(Buffer.from(PNG_SIGNATURE, 'hex')),
    'committed file is not a PNG',
  ).toBe(true);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

const GIT_ENV = { ...process.env, GIT_NO_LAZY_FETCH: '1' };

function gitSucceeds(args: readonly string[]): boolean {
  return (
    spawnSync('git', [...args], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

/** True when `git archive` can expand the commit without a lazy fetch. */
function archiveIsLocal(commit: string): boolean {
  if (!gitSucceeds(['cat-file', '-e', `${commit}^{commit}`])) {
    return false;
  }
  return (
    spawnSync('git', ['archive', '--format=tar', commit], {
      cwd: ROOT,
      stdio: 'ignore',
      timeout: 60_000,
      env: GIT_ENV,
    }).status === 0
  );
}

interface ParsedCall {
  readonly args: string[];
  readonly end: number;
}

/**
 * Advance past one quoted literal, handling escapes.
 *
 * This guard's minimal scanner does not recognise regex literals (`/.../`)
 * and treats template literals as opaque, so `${...}` interpolation is not
 * tokenised. The guarded `src/games/minesweeper/view.ts` currently has no
 * regex literal before the shared gamepad wiring, so `callsInSource` and
 * `containsInCode` stay accurate; extend these helpers before adding a regex
 * literal ahead of a guarded call.
 */
function skipQuotedLiteral(source: string, start: number): number {
  const quote = source[start];
  let cursor = start + 1;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '\\') {
      cursor += 2;
      continue;
    }
    if (char === quote) {
      return cursor + 1;
    }
    cursor += 1;
  }
  return source.length;
}

/** Advance past a line or block comment starting at `start`, else return null. */
function skipComment(source: string, start: number): number | null {
  if (source[start] !== '/') {
    return null;
  }
  if (source[start + 1] === '/') {
    const newline = source.indexOf('\n', start + 2);
    return newline === -1 ? source.length : newline + 1;
  }
  if (source[start + 1] === '*') {
    const end = source.indexOf('*/', start + 2);
    return end === -1 ? source.length : end + 2;
  }
  return null;
}

/** Advance past whitespace and comments. */
function skipTrivia(source: string, start: number): number {
  let cursor = start;
  while (cursor < source.length) {
    if (/\s/u.test(source[cursor] ?? '')) {
      cursor += 1;
      continue;
    }
    const commentEnd = skipComment(source, cursor);
    if (commentEnd !== null) {
      cursor = commentEnd;
      continue;
    }
    break;
  }
  return cursor;
}

/** Remove comments while preserving quoted literals and token separation. */
function stripComments(text: string): string {
  let result = '';
  let cursor = 0;
  while (cursor < text.length) {
    const commentEnd = skipComment(text, cursor);
    if (commentEnd !== null) {
      result += ' ';
      cursor = commentEnd;
      continue;
    }
    const char = text[cursor];
    if (char === "'" || char === '"' || char === '`') {
      const end = skipQuotedLiteral(text, cursor);
      result += text.slice(cursor, end);
      cursor = end;
      continue;
    }
    result += char;
    cursor += 1;
  }
  return result;
}

/** Parse the top-level arguments of the call whose `(` is at `openIndex`. */
function parseCall(source: string, openIndex: number): ParsedCall | null {
  if (source[openIndex] !== '(') {
    return null;
  }
  const args: string[] = [];
  let argStart = openIndex + 1;
  let depth = 0;
  let cursor = openIndex + 1;
  while (cursor < source.length) {
    const commentEnd = skipComment(source, cursor);
    if (commentEnd !== null) {
      cursor = commentEnd;
      continue;
    }
    const char = source[cursor];
    if (char === "'" || char === '"' || char === '`') {
      cursor = skipQuotedLiteral(source, cursor);
      continue;
    }
    if (char === '(' || char === '[' || char === '{') {
      depth += 1;
      cursor += 1;
      continue;
    }
    if (char === ')' || char === ']' || char === '}') {
      if (char === ')' && depth === 0) {
        const last = stripComments(source.slice(argStart, cursor)).trim();
        if (last.length > 0) {
          args.push(last);
        }
        return { args, end: cursor + 1 };
      }
      depth -= 1;
      cursor += 1;
      continue;
    }
    if (char === ',' && depth === 0) {
      args.push(stripComments(source.slice(argStart, cursor)).trim());
      argStart = cursor + 1;
    }
    cursor += 1;
  }
  return null;
}

/** Find real calls to `name` outside comments and string literals. */
function callsInSource(source: string, name: string): string[][] {
  const calls: string[][] = [];
  let cursor = 0;
  while (cursor < source.length) {
    const commentEnd = skipComment(source, cursor);
    if (commentEnd !== null) {
      cursor = commentEnd;
      continue;
    }
    const char = source[cursor];
    if (char === "'" || char === '"' || char === '`') {
      cursor = skipQuotedLiteral(source, cursor);
      continue;
    }
    if (!source.startsWith(name, cursor)) {
      cursor += 1;
      continue;
    }
    const before = source[cursor - 1];
    const after = source[cursor + name.length];
    if (
      (before !== undefined && /[\w$]/u.test(before)) ||
      (after !== undefined && /[\w$]/u.test(after))
    ) {
      cursor += 1;
      continue;
    }
    const open = skipTrivia(source, cursor + name.length);
    if (source[open] === '(') {
      const parsed = parseCall(source, open);
      if (parsed !== null) {
        calls.push(parsed.args);
        cursor = parsed.end;
        continue;
      }
    }
    cursor += name.length;
  }
  return calls;
}

/** Parse `text` as exactly one call to `name`, returning its top-level args. */
function singleCallArguments(text: string, name: string): string[] | null {
  const cursor = skipTrivia(text, 0);
  if (!text.startsWith(name, cursor)) {
    return null;
  }
  if (/[\w$]/u.test(text[cursor + name.length] ?? '')) {
    return null;
  }
  const open = skipTrivia(text, cursor + name.length);
  if (text[open] !== '(') {
    return null;
  }
  const parsed = parseCall(text, open);
  if (parsed === null || skipTrivia(text, parsed.end) !== text.length) {
    return null;
  }
  return parsed.args;
}

/** Read a string literal argument; templates with interpolation are rejected. */
function stringLiteralValue(text: string): string | null {
  const source = stripComments(text).trim();
  const quote = source[0];
  if (quote !== "'" && quote !== '"' && quote !== '`') {
    return null;
  }
  let value = '';
  let cursor = 1;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === '\\') {
      value += source[cursor + 1] ?? '';
      cursor += 2;
      continue;
    }
    if (char === quote) {
      return cursor === source.length - 1 ? value : null;
    }
    if (quote === '`' && char === '$' && source[cursor + 1] === '{') {
      return null;
    }
    value += char;
    cursor += 1;
  }
  return null;
}

/** Read a top-level string literal property from an object argument. */
function stringProperty(objectSource: string, property: string): string | null {
  const text = stripComments(objectSource).trim();
  if (!text.startsWith('{') || !text.endsWith('}')) {
    return null;
  }
  const end = text.length - 1;
  let cursor = 1;
  let depth = 0;
  while (cursor < end) {
    const char = text[cursor];
    if (char === "'" || char === '"' || char === '`') {
      cursor = skipQuotedLiteral(text, cursor);
      continue;
    }
    if (char === '(' || char === '[' || char === '{') {
      depth += 1;
      cursor += 1;
      continue;
    }
    if (char === ')' || char === ']' || char === '}') {
      depth -= 1;
      cursor += 1;
      continue;
    }
    if (
      depth === 0 &&
      text.startsWith(property, cursor) &&
      !/[\w$]/u.test(text[cursor - 1] ?? '') &&
      !/[\w$]/u.test(text[cursor + property.length] ?? '')
    ) {
      let valueStart = skipTrivia(text, cursor + property.length);
      if (text[valueStart] === ':') {
        valueStart = skipTrivia(text, valueStart + 1);
        const quote = text[valueStart];
        if (quote !== "'" && quote !== '"' && quote !== '`') {
          return null;
        }
        const valueEnd = skipQuotedLiteral(text, valueStart);
        const afterValue = skipTrivia(text, valueEnd);
        if (text[afterValue] !== ',' && afterValue !== end) {
          return null;
        }
        return stringLiteralValue(text.slice(valueStart, valueEnd));
      }
    }
    cursor += 1;
  }
  return null;
}

/** True when `token` appears in code, ignoring comments and string literals. */
function containsInCode(source: string, token: string): boolean {
  let cursor = 0;
  while (cursor < source.length) {
    const commentEnd = skipComment(source, cursor);
    if (commentEnd !== null) {
      cursor = commentEnd;
      continue;
    }
    const char = source[cursor];
    if (char === "'" || char === '"' || char === '`') {
      cursor = skipQuotedLiteral(source, cursor);
      continue;
    }
    if (source.startsWith(token, cursor)) {
      return true;
    }
    cursor += 1;
  }
  return false;
}

/**
 * Validate the Minesweeper view's shared gamepad wiring by parsing real calls
 * instead of matching source formatting. Equivalent formatting and unrelated
 * comments pass; comment-only mentions, wrong game ids and direct
 * subscriptions fail.
 */
function sharedGamepadWiringProblems(source: string): string[] {
  const problems: string[] = [];
  const connections = callsInSource(source, 'connectGamepadView');
  if (connections.length !== 1) {
    problems.push(
      `expected one connectGamepadView call, found ${connections.length}`,
    );
    return problems;
  }
  const [viewArg, runtimeArg, gameIdArg, signalArg, ...extra] =
    connections[0] ?? [];
  if (extra.length > 0) {
    problems.push('connectGamepadView receives extra arguments');
  }
  if (runtimeArg?.trim() !== 'services.gamepad') {
    problems.push(
      `connectGamepadView runtime should be services.gamepad, got ${runtimeArg ?? '<missing>'}`,
    );
  }
  if (stringLiteralValue(gameIdArg ?? '') !== 'minesweeper') {
    problems.push(
      `connectGamepadView gameId should be 'minesweeper', got ${gameIdArg ?? '<missing>'}`,
    );
  }
  if (signalArg?.trim() !== 'listenerSignal') {
    problems.push(
      `connectGamepadView signal should be listenerSignal, got ${signalArg ?? '<missing>'}`,
    );
  }
  const gamepadView = singleCallArguments(viewArg ?? '', 'createGamepadView');
  if (gamepadView === null) {
    problems.push(
      'connectGamepadView first argument should be a createGamepadView call',
    );
  } else {
    const [anchor, , hintText, , options, ...extraView] = gamepadView;
    if (extraView.length > 0) {
      problems.push('createGamepadView receives extra arguments');
    }
    if (anchor?.trim() !== 'controlsCard') {
      problems.push(
        `createGamepadView anchor should be controlsCard, got ${anchor ?? '<missing>'}`,
      );
    }
    if (hintText?.trim() !== "gamepadHintFor('minesweeper')") {
      problems.push(
        `createGamepadView hint should be gamepadHintFor('minesweeper'), got ${hintText ?? '<missing>'}`,
      );
    }
    if (stringProperty(options ?? '', 'hintPlacement') !== 'append') {
      problems.push(
        "createGamepadView options should set hintPlacement: 'append'",
      );
    }
  }
  if (containsInCode(source, '.subscribe(')) {
    problems.push('view still owns a direct gamepad subscription');
  }
  return problems;
}

/**
 * `git archive` parity needs both pinned commits to be proven reachable from
 * `origin/main`, their objects present and `git archive` able to expand them
 * without a lazy fetch. Unknown verdicts (shallow clone, missing ref or
 * object) or a partial clone missing blobs skip this
 * check instead of failing on history the checkout cannot inspect; a real
 * unreachable pin is reported by the reachability guard below.
 */
const ARCHIVE_PARITY_AVAILABLE =
  process.platform !== 'win32' &&
  [BEFORE_COMMIT, AFTER_COMMIT].every(
    (commit) => checkEvidenceReproPin(commit, { root: ROOT }).status === 'reachable',
  ) &&
  [BEFORE_COMMIT, AFTER_COMMIT].every(archiveIsLocal);

describe('evidence/plan-1877/t1 evidence guard', () => {
  it('commits the capture script, report, README and exactly four PNGs', () => {
    for (const file of EXPECTED_FILES) {
      expect(existsSync(join(EVIDENCE_DIR, file)), `missing ${file}`).toBe(true);
    }
    expect(readdirSync(EVIDENCE_DIR).sort(), 'evidence directory file list').toEqual(
      EXPECTED_FILES,
    );
    expect(
      readdirSync(EVIDENCE_DIR).filter((file) => file.endsWith('.tmp')),
      'no temporary capture leftovers',
    ).toEqual([]);
  });

  it('pins the main Before baseline and the After product commit', () => {
    expect(report.title).toBe(
      'Minesweeper gamepad connection hint Before / After evidence (Issue #1877 / t1)',
    );
    expect(report.baselineCommit).toBe(BEFORE_COMMIT);
    expect(report.baselineShort).toBe(BEFORE_SHORT);
    expect(report.afterCommit).toBe(AFTER_COMMIT);
    expect(report.afterShort).toBe(AFTER_SHORT);
    expect(report.captureCommand).toBe(CAPTURE_COMMAND);
    expect(report.engine).toBe('chromium');
    expect(report.browserVersion).toBe('156.0.8078.80');
    expect(report.theme).toBe('dark');
    expect(report.reducedMotion).toBe('reduce');
    expect(report.locale).toBe('zh-CN');
    expect(report.timezone).toBe('UTC');
    expect(report.page).toBe(SCENARIO_HASH);
    expect(report.viewports).toEqual(VIEWPORTS);
    expect(report.provenance).toEqual({
      before: { commit: BEFORE_COMMIT, hashes: BEFORE_HASHES },
      after: { commit: AFTER_COMMIT, hashes: AFTER_HASHES },
    });

    // The After captures come from 4de690f6, whose product source matches the
    // historical 77ca00c1 tree and the current hint implementation: the shared
    // contract still yields the captured copy, and the shared gamepad view
    // renders exactly one `gamepad-hint` with it. The Minesweeper view wires
    // that shared view with append placement and the shared connectGamepadView
    // subscription helper instead of creating the node or subscribing itself.
    expect(gamepadHintFor('minesweeper'), 'shared minesweeper hint copy').toBe(
      HINT_COPY,
    );
    const currentView = readFileSync(join(ROOT, PINNED_FILES.view), 'utf8');
    expect(currentView, 'view imports the shared gamepad hint lookup').toContain(
      "import { gamepadHintFor, type GamepadAction } from '../../share/gamepad-controls';",
    );
    expect(currentView, 'view derives its hint copy from gamepadHintFor').toContain(
      "gamepadHintFor('minesweeper')",
    );
    expect(
      sharedGamepadWiringProblems(currentView),
      'view routes its gamepad subscription through the shared connectGamepadView helper',
    ).toEqual([]);
    expect(
      currentView.match(/dataset\.testid = 'gamepad-hint'/g) ?? [],
      'view no longer renders a local gamepad-hint test id',
    ).toHaveLength(0);
    const sharedView = readFileSync(
      join(ROOT, 'src/games/game-view-shared.ts'),
      'utf8',
    );
    expect(
      sharedView.match(/dataset\.testid = 'gamepad-hint'/g) ?? [],
      'shared gamepad view renders a single gamepad-hint test id',
    ).toHaveLength(1);
    expect(sharedView, 'shared gamepad view renders the passed hint copy').toContain(
      'hint.textContent = hintText;',
    );

    for (const expected of [
      BEFORE_COMMIT,
      BEFORE_SHORT,
      AFTER_COMMIT,
      AFTER_SHORT,
      HISTORICAL_AFTER_COMMIT,
      HISTORICAL_AFTER_SHORT,
      CAPTURE_COMMAND,
      '.plan/plan-1877-t1-before',
      '.plan/plan-1877-t1-after',
      SCENARIO_HASH,
      HINT_COPY,
      'gamepad-hint',
      'navigator.getGamepads',
      '棋盘焦点上移',
      '翻开当前格',
      '切换插旗',
      ...SHOTS.map((shot) => shot.file),
    ]) {
      expect(readme, `README documents ${expected}`).toContain(expected);
    }
    for (const viewport of VIEWPORTS) {
      expect(readme, `README documents ${viewport.name}`).toContain(viewport.name);
    }
    for (const [key, file] of Object.entries(PINNED_FILES)) {
      const row = `| \`${file}\` | \`${BEFORE_HASHES[key as keyof typeof BEFORE_HASHES]}\` | \`${AFTER_HASHES[key as keyof typeof AFTER_HASHES]}\` |`;
      expect(readme, `README provenance row: ${row}`).toContain(row);
    }
    for (const recipe of [
      'npm run deps:worktree',
      'mkdir -p .plan/plan-1877-t1-before .plan/plan-1877-t1-after',
      `git archive ${BEFORE_COMMIT} | tar -x -C .plan/plan-1877-t1-before`,
      `git archive ${AFTER_COMMIT} | tar -x -C .plan/plan-1877-t1-after`,
      CAPTURE_COMMAND,
    ]) {
      expect(readme, `README recipe: ${recipe}`).toContain(recipe);
    }

    expect(captureSource).toContain(`BEFORE_COMMIT = '${BEFORE_COMMIT}'`);
    expect(captureSource).toContain(`AFTER_COMMIT = '${AFTER_COMMIT}'`);
    for (const hash of [
      ...Object.values(BEFORE_HASHES),
      ...Object.values(AFTER_HASHES),
    ]) {
      expect(captureSource, `capture script pins ${hash}`).toContain(hash);
    }
    for (const expected of [
      'getGamepads',
      'gamepad-hint',
      SCENARIO_HASH,
      'createTouchMobileContext',
      HINT_COPY,
    ]) {
      expect(captureSource, `capture script uses ${expected}`).toContain(expected);
    }
    for (const viewport of VIEWPORTS) {
      expect(captureSource).toContain(`name: '${viewport.name}'`);
      expect(captureSource).toContain(`width: ${viewport.width}`);
      expect(captureSource).toContain(`height: ${viewport.height}`);
    }
  });

  it('parses shared gamepad wiring by call arguments rather than source formatting', () => {
    const wiring = (
      overrides: {
        readonly gameId?: string;
        readonly runtime?: string;
        readonly signal?: string;
        readonly comment?: string;
        readonly subscribe?: string;
      } = {},
    ): string => `${overrides.comment ?? ''}
      mount(() => {
        connectGamepadView(
          createGamepadView(
            controlsCard,
            'minesweeper-hint',
            gamepadHintFor('minesweeper'),
            applyGamepadAction,
            { hintPlacement: 'append', tap: true },
          ),
          ${overrides.runtime ?? 'services.gamepad'},
          ${overrides.gameId ?? "'minesweeper'"},
          ${overrides.signal ?? 'listenerSignal'},
        );
        ${overrides.subscribe ?? ''}
      });`;
    expect(sharedGamepadWiringProblems(wiring())).toEqual([]);
    // Equivalent formatting and comments between arguments must still pass.
    const reformatted = `mount(() => { connectGamepadView( /* view */ createGamepadView(controlsCard, 'minesweeper-hint', gamepadHintFor('minesweeper'), applyGamepadAction, { hintPlacement: 'append', tap: true }), services.gamepad, 'minesweeper', listenerSignal ); /* old .subscribe( gameId: 'minesweeper' */ });`;
    expect(sharedGamepadWiringProblems(reformatted)).toEqual([]);
    expect(
      sharedGamepadWiringProblems(wiring({ gameId: "'breakout'" })),
    ).toContain(
      "connectGamepadView gameId should be 'minesweeper', got 'breakout'",
    );
    expect(sharedGamepadWiringProblems(wiring({ runtime: 'undefined' }))).toContain(
      'connectGamepadView runtime should be services.gamepad, got undefined',
    );
    expect(sharedGamepadWiringProblems(wiring({ signal: 'undefined' }))).toContain(
      'connectGamepadView signal should be listenerSignal, got undefined',
    );
    // Mentions in comments and string literals must not satisfy the guard.
    const commentOnly = `// connectGamepadView(createGamepadView(controlsCard, 'hint', gamepadHintFor('minesweeper'), applyGamepadAction, { hintPlacement: 'append' }), services.gamepad, 'minesweeper', listenerSignal);
const note = 'connectGamepadView(...) .subscribe(';`;
    expect(sharedGamepadWiringProblems(commentOnly)).toEqual([
      'expected one connectGamepadView call, found 0',
    ]);
    expect(
      sharedGamepadWiringProblems(
        wiring({ comment: "// .subscribe( gameId: 'minesweeper'" }),
      ),
    ).toEqual([]);
    expect(
      sharedGamepadWiringProblems(
        wiring({
          subscribe:
            'services.gamepad.subscribe(() => {}, { gameId: "minesweeper" });',
        }),
      ),
    ).toEqual(['view still owns a direct gamepad subscription']);
  });

  it('records the expected hint state and no errors for both phases', () => {
    expect(report.records, 'capture row count').toHaveLength(SHOTS.length);
    for (const shot of SHOTS) {
      const record = report.records.find((row) => row.name === shot.file);
      expect(record, `missing record for ${shot.file}`).toBeDefined();
      if (record === undefined) {
        continue;
      }
      expect(record.phase).toBe(shot.phase);
      expect(record.viewport).toBe(shot.viewport);
      expect(record.png).toEqual({ width: shot.width, height: shot.height });
      expect(record.sha256).toBe(shot.sha256);
      const viewport = VIEWPORTS.find((row) => row.name === shot.viewport);
      expect(viewport, `missing viewport ${shot.viewport}`).toBeDefined();
      if (viewport !== undefined) {
        expect(record.viewportPixels).toEqual({
          width: viewport.width,
          height: viewport.height,
        });
        expect(record.dpr).toBe(viewport.dpr);
      }

      expect(record.assertions).toEqual(
        shot.phase === 'before'
          ? {
              statusReady: true,
              noHorizontalOverflow: true,
              controlsCount: 4,
              keyboardHelp: true,
              gamepadHintsCount: 0,
              gamepadHintText: null,
              gamepadHintInsideControls: false,
              boardCells: 81,
              pageErrors: 0,
            }
          : {
              statusReady: true,
              noHorizontalOverflow: true,
              controlsCount: 4,
              keyboardHelp: true,
              gamepadHintsCount: 1,
              gamepadHintText: HINT_COPY,
              gamepadHintInsideControls: true,
              boardCells: 81,
              pageErrors: 0,
            },
      );

      const { state } = record;
      expect(state.status).toBe('待开始');
      expect(state.controlsHeading).toBe('操作');
      expect(state.controlsRows).toBe(4);
      expect(state.keyboardHelpText).toContain('棋盘焦点上移');
      expect(state.boardCells).toBe(81);
      expect(state.overflow.scrollWidth).toBeLessThanOrEqual(
        state.overflow.clientWidth + 1,
      );
      expect(state.gamepadHintInsideControls).toBe(shot.phase === 'after');
      if (shot.phase === 'before') {
        expect(state.gamepadHints).toEqual([]);
        expect(state.gamepadHintBox).toBeNull();
      } else {
        expect(state.gamepadHints).toEqual([HINT_COPY]);
        expect(state.gamepadHintBox).not.toBeNull();
        expect(state.gamepadHintBox?.width).toBeGreaterThan(0);
        expect(state.gamepadHintBox?.height).toBeGreaterThan(0);
      }
    }
  });

  it('keeps every README reproduction pin reachable from origin/main', () => {
    const pins = extractEvidenceReproPins(readme);
    expect(pins.map((pin) => pin.commit).sort()).toEqual(
      [BEFORE_COMMIT, AFTER_COMMIT].sort(),
    );
    expect(readme).not.toContain(`git archive ${HISTORICAL_AFTER_COMMIT}`);
    expect(captureSource).not.toContain(
      `AFTER_COMMIT = '${HISTORICAL_AFTER_COMMIT}'`,
    );
    // `unknown` (shallow / missing history) is skipped; an unreachable pin
    // throws inside the helper and fails this guard.
    const summary = assertEvidenceReproPinsReachable(pins, { root: ROOT });
    expect(summary.checked.length + summary.skipped.length).toBe(pins.length);
    for (const verdict of summary.skipped) {
      expect(verdict.status).toBe('unknown');
    }
  }, README_PIN_CASE_TIMEOUT_MS);

  it.skipIf(!ARCHIVE_PARITY_AVAILABLE)(
    'digests the pinned main-reachable archives and matches the capture source hashes',
    () => {
      for (const [lane, commit, expectedTreeSha256, expectedHashes] of [
        ['before', BEFORE_COMMIT, BEFORE_PRODUCT_TREE_SHA256, BEFORE_HASHES],
        ['after', AFTER_COMMIT, AFTER_PRODUCT_TREE_SHA256, AFTER_HASHES],
      ] as const) {
        const root = mkdtempSync(join(tmpdir(), `plan-1877-t1-${lane}-archive-`));
        try {
          const extracted = spawnSync(
            'sh',
            [
              '-c',
              `git archive ${commit} | tar -x -C ${JSON.stringify(root)}`,
            ],
            {
              cwd: ROOT,
              encoding: 'utf8',
              timeout: 120_000,
              env: GIT_ENV,
            },
          );
          expect(
            extracted.status,
            `git archive ${commit} failed: ${extracted.stderr ?? ''}`,
          ).toBe(0);

          const tree = computeProductTreeDigest(root);
          expect(tree.sha256, `${lane} archived product tree`).toBe(
            expectedTreeSha256,
          );
          expect(
            Object.keys(tree.files),
            `${lane} archived product file count`,
          ).toHaveLength(PRODUCT_FILE_COUNT);

          for (const [key, file] of Object.entries(PINNED_FILES)) {
            const actual = createHash('sha256')
              .update(readFileSync(join(root, file)))
              .digest('hex');
            expect(actual, `${lane} ${file} sha256`).toBe(
              expectedHashes[key as keyof typeof expectedHashes],
            );
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    },
    120_000,
  );

  it('keeps every committed PNG at its recorded dimensions and sha256', () => {
    for (const shot of SHOTS) {
      const bytes = readFileSync(join(EVIDENCE_DIR, shot.file));
      expect(pngSize(bytes), `${shot.file} IHDR size`).toEqual({
        width: shot.width,
        height: shot.height,
      });
      expect(
        createHash('sha256').update(bytes).digest('hex'),
        `${shot.file} sha256`,
      ).toBe(shot.sha256);
    }
  });
});
