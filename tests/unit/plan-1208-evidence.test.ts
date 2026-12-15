import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CAPTURE_PLATFORM,
  PLAYWRIGHT_IMAGE_PIN,
  dprForCaptureTarget,
} from '../../scripts/lib/capture-env.mjs';
import { digestProductTreeFiles } from '../../scripts/lib/product-tree-provenance.mjs';
import {
  BEFORE_BASELINE_COMMIT,
  BEFORE_BASELINE_SHORT,
  EVIDENCE_MATRIX,
  FIXED_ENVIRONMENT,
  PHASES,
  PLAN_1208_CAPTURE_SCRIPT,
  PLAN_1208_EVIDENCE_DIR,
  PLAN_1208_ISSUE,
  Plan1208EvidenceError,
  SCENARIO_CONTRACT,
  SCENARIO_ROUTES,
  SCENARIO_VIEWPORTS,
  SCENARIOS,
  VIEWPORTS,
  assertEvidenceSha256Manifest,
  assertProductTreePinMatchesManifest,
  captureSha256Manifest,
  evidenceMatrixEntry,
  parseCaptureReport,
  parseProductTreePin,
} from '../../scripts/lib/plan-1208-evidence.mjs';
import type {
  Plan1208CaptureReport,
  Plan1208MatrixEntry,
  Plan1208Phase,
  Plan1208Scene,
  Plan1208ViewportName,
} from '../../scripts/lib/plan-1208-evidence.mjs';

const AFTER_COMMIT = 'b'.repeat(40);
const BEFORE_TREE_SHA256 = '1'.repeat(64);
const AFTER_TREE_SHA256 = '2'.repeat(64);
const BEFORE_FILE_COUNT = 147;
const AFTER_FILE_COUNT = 149;
const REPORT_TITLE = 'Closure evidence for #1203-#1207 Canvas 2D migrations';

type MutableCapture = {
  phase: string;
  scene: string;
  viewport: string;
  target: string;
  file: string;
  width: number;
  height: number;
  sha256: string;
  [key: string]: unknown;
};

type MutableScenario = {
  theme: string;
  reducedMotion: string;
  locale: string;
  timezone: string;
  state: string;
  deviceScaleFactor: number;
  viewports: Array<{ name: string; width: number; height: number }>;
  [key: string]: unknown;
};

type MutableEnvironment = {
  source: string;
  target: string;
  dpr: string | number;
  platform: string;
  imageTag: string;
  imageDigest: string;
  [key: string]: unknown;
};

type MutableReport = {
  script: string;
  issue: number;
  title: string;
  subtask?: string;
  beforeCommit: Record<string, unknown>;
  afterCommit: Record<string, unknown>;
  scenario: MutableScenario;
  environment: MutableEnvironment;
  captures: MutableCapture[];
  [key: string]: unknown;
};

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function matrixEntryAt(index: number): Plan1208MatrixEntry {
  const entry = EVIDENCE_MATRIX[index];
  if (entry === undefined) {
    throw new Error(`Missing evidence matrix entry ${index}`);
  }
  return entry;
}

function captureFor(entry: Plan1208MatrixEntry): MutableCapture {
  return {
    phase: entry.phase,
    scene: entry.scene,
    viewport: entry.viewport,
    target: entry.target,
    file: entry.file,
    width: entry.width,
    height: entry.height,
    sha256: sha256(entry.key),
  };
}

function makeScenario(): MutableScenario {
  return {
    theme: SCENARIO_CONTRACT.theme,
    reducedMotion: SCENARIO_CONTRACT.reducedMotion,
    locale: SCENARIO_CONTRACT.locale,
    timezone: SCENARIO_CONTRACT.timezone,
    state: SCENARIO_CONTRACT.state,
    deviceScaleFactor: SCENARIO_CONTRACT.deviceScaleFactor,
    viewports: SCENARIO_VIEWPORTS.map((viewport) => ({
      name: viewport.name,
      width: viewport.width,
      height: viewport.height,
    })),
  };
}

function makeEnvironment(): MutableEnvironment {
  return {
    source: FIXED_ENVIRONMENT.source,
    target: FIXED_ENVIRONMENT.target,
    dpr: FIXED_ENVIRONMENT.dpr,
    platform: FIXED_ENVIRONMENT.platform,
    imageTag: FIXED_ENVIRONMENT.imageTag,
    imageDigest: FIXED_ENVIRONMENT.imageDigest,
  };
}

function makeReport(): MutableReport {
  return {
    script: PLAN_1208_CAPTURE_SCRIPT,
    issue: PLAN_1208_ISSUE,
    title: REPORT_TITLE,
    subtask: 't2',
    beforeCommit: {
      commit: BEFORE_BASELINE_COMMIT,
      sha256: BEFORE_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    },
    afterCommit: {
      commit: AFTER_COMMIT,
      sha256: AFTER_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    },
    scenario: makeScenario(),
    environment: makeEnvironment(),
    captures: EVIDENCE_MATRIX.map(captureFor),
  };
}

function firstCapture(report: MutableReport): MutableCapture {
  const capture = report.captures[0];
  if (capture === undefined) {
    throw new Error('The fixture report has no captures');
  }
  return capture;
}

function withoutField(
  record: Record<string, unknown>,
  field: string,
): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key !== field) {
      copy[key] = value;
    }
  }
  return copy;
}

function errorFrom(run: () => unknown): Plan1208EvidenceError {
  try {
    run();
  } catch (error) {
    if (error instanceof Plan1208EvidenceError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected Plan1208EvidenceError');
}

describe('#1208 evidence contract constants', () => {
  it('pins the Before baseline, five scenarios, two phases and their routes', () => {
    expect(PLAN_1208_ISSUE).toBe(1208);
    expect(PLAN_1208_EVIDENCE_DIR).toBe('evidence/plan-1208');
    expect(PLAN_1208_CAPTURE_SCRIPT).toBe('evidence/plan-1208/capture.mjs');
    expect(BEFORE_BASELINE_COMMIT).toBe(
      '5161223d12b1bd6397935e350d7e0e2e2285ef32',
    );
    expect(BEFORE_BASELINE_COMMIT.startsWith(BEFORE_BASELINE_SHORT)).toBe(true);
    expect(BEFORE_BASELINE_SHORT).toBe('5161223d');
    expect(SCENARIOS).toEqual(['2048', 'snake', 'breakout', 'tetris', 'blank']);
    expect(PHASES).toEqual(['before', 'after']);
    expect(SCENARIO_ROUTES).toEqual({
      '2048': '#/games/2048',
      snake: '#/games/snake',
      breakout: '#/games/breakout',
      tetris: '#/games/tetris',
      blank: '#/games/blank',
    });
  });

  it('pins the desktop and mobile viewports at desktop DPR 1', () => {
    expect(
      VIEWPORTS.map((viewport) => ({
        label: viewport.label,
        name: viewport.name,
        width: viewport.width,
        height: viewport.height,
        target: viewport.target,
        deviceScaleFactor: viewport.deviceScaleFactor,
      })),
    ).toEqual([
      {
        label: 'desktop',
        name: '1440x1000',
        width: 1440,
        height: 1000,
        target: 'desktop',
        deviceScaleFactor: 1,
      },
      {
        label: 'mobile',
        name: '320x640',
        width: 320,
        height: 640,
        target: 'desktop',
        deviceScaleFactor: 1,
      },
    ]);
    expect(SCENARIO_VIEWPORTS).toEqual([
      { name: '1440x1000', width: 1440, height: 1000 },
      { name: '320x640', width: 320, height: 640 },
    ]);
    expect(SCENARIO_CONTRACT).toEqual({
      theme: 'dark',
      reducedMotion: 'reduce',
      locale: 'zh-CN',
      timezone: 'UTC',
      state: 'READY',
      deviceScaleFactor: 1,
    });
  });

  it('reuses the shared capture-env image, platform and DPR contract', () => {
    expect(FIXED_ENVIRONMENT).toEqual({
      source: 'container',
      target: 'desktop',
      dpr: '1',
      platform: CAPTURE_PLATFORM,
      imageTag: PLAYWRIGHT_IMAGE_PIN.tag,
      imageDigest: PLAYWRIGHT_IMAGE_PIN.digest,
    });
    expect(Number(FIXED_ENVIRONMENT.dpr)).toBe(
      dprForCaptureTarget('desktop'),
    );
    expect(SCENARIO_CONTRACT.deviceScaleFactor).toBe(
      dprForCaptureTarget('desktop'),
    );
  });
});

describe('#1208 evidence matrix', () => {
  it('covers all 5 scenarios x 2 viewports x 2 phases with distinct files', () => {
    expect(EVIDENCE_MATRIX).toHaveLength(20);
    expect(new Set(EVIDENCE_MATRIX.map((entry) => entry.key)).size).toBe(20);
    expect(new Set(EVIDENCE_MATRIX.map((entry) => entry.file)).size).toBe(20);
    expect(
      EVIDENCE_MATRIX.map((entry) => entry.key).sort(),
    ).toEqual(
      PHASES.flatMap((phase) =>
        SCENARIOS.flatMap((scene) =>
          VIEWPORTS.map((viewport) => `${phase}:${scene}:${viewport.name}`),
        ),
      ).sort(),
    );

    for (const phase of PHASES) {
      for (const scene of SCENARIOS) {
        for (const viewport of VIEWPORTS) {
          const entry = evidenceMatrixEntry(phase, scene, viewport.name);
          expect(entry.key).toBe(`${phase}:${scene}:${viewport.name}`);
          expect(entry.phase).toBe(phase);
          expect(entry.scene).toBe(scene);
          expect(entry.viewport).toBe(viewport.name);
          expect(entry.route).toBe(SCENARIO_ROUTES[scene]);
          expect(entry.target).toBe('desktop');
          expect(entry.width).toBe(viewport.width);
          expect(entry.height).toBe(viewport.height);
          expect(entry.deviceScaleFactor).toBe(1);
          expect(entry.file).toBe(
            `evidence/plan-1208/${phase}-${scene}-ready-${viewport.name}.png`,
          );
        }
      }
    }
  });

  it('rejects unknown phase, scenario and viewport coordinates', () => {
    expect(
      errorFrom(() =>
        evidenceMatrixEntry(
          'during' as Plan1208Phase,
          '2048',
          '1440x1000',
        ),
      ).message,
    ).toMatch(/Unknown phase "during"/);
    expect(
      errorFrom(() =>
        evidenceMatrixEntry(
          'before',
          'minesweeper' as Plan1208Scene,
          '1440x1000',
        ),
      ).message,
    ).toMatch(/Unknown scenario "minesweeper"/);
    expect(
      errorFrom(() =>
        evidenceMatrixEntry(
          'after',
          'snake',
          '999x999' as Plan1208ViewportName,
        ),
      ).message,
    ).toMatch(/Unknown viewport "999x999"/);
  });
});

describe('product-tree provenance pins', () => {
  const validPin = {
    commit: BEFORE_BASELINE_COMMIT,
    sha256: BEFORE_TREE_SHA256,
    fileCount: BEFORE_FILE_COUNT,
  };

  it('accepts a complete pin and checks optional expected values', () => {
    expect(
      parseProductTreePin(validPin, {
        expectedCommit: BEFORE_BASELINE_COMMIT,
        expectedSha256: BEFORE_TREE_SHA256,
      }),
    ).toEqual(validPin);
  });

  it('rejects malformed commit, digest and file count values', () => {
    const cases: Array<{ value: unknown; pattern: RegExp }> = [
      { value: null, pattern: /must be an object/ },
      { value: [], pattern: /must be an object/ },
      {
        value: { ...validPin, commit: BEFORE_BASELINE_SHORT },
        pattern: /commit .*40-character/,
      },
      {
        value: { ...validPin, commit: BEFORE_BASELINE_COMMIT.toUpperCase() },
        pattern: /commit .*40-character/,
      },
      {
        value: withoutField(validPin, 'commit'),
        pattern: /commit .*40-character/,
      },
      {
        value: { ...validPin, sha256: 'abc' },
        pattern: /sha256 .*64 lower-case/,
      },
      {
        value: { ...validPin, sha256: 'A'.repeat(64) },
        pattern: /sha256 .*64 lower-case/,
      },
      {
        value: withoutField(validPin, 'sha256'),
        pattern: /sha256 .*64 lower-case/,
      },
      {
        value: { ...validPin, fileCount: 0 },
        pattern: /fileCount .*positive integer/,
      },
      {
        value: { ...validPin, fileCount: -1 },
        pattern: /fileCount .*positive integer/,
      },
      {
        value: { ...validPin, fileCount: 1.5 },
        pattern: /fileCount .*positive integer/,
      },
      {
        value: { ...validPin, fileCount: '147' },
        pattern: /fileCount .*positive integer/,
      },
    ];
    for (const { value, pattern } of cases) {
      expect(errorFrom(() => parseProductTreePin(value)).message).toMatch(
        pattern,
      );
    }
  });

  it('rejects mismatched expected commit and digest pins', () => {
    expect(
      errorFrom(() =>
        parseProductTreePin(validPin, {
          expectedCommit: AFTER_COMMIT,
        }),
      ).message,
    ).toMatch(/commit .*expected/);
    expect(
      errorFrom(() =>
        parseProductTreePin(validPin, {
          expectedSha256: AFTER_TREE_SHA256,
        }),
      ).message,
    ).toMatch(/sha256 .*expected/);
  });
});

describe('product-tree provenance manifest cross-check', () => {
  const files = {
    'index.html': 'a'.repeat(64),
    'src/main.ts': 'b'.repeat(64),
  };
  const treeSha256 = digestProductTreeFiles(files);

  function validPin() {
    return {
      commit: AFTER_COMMIT,
      sha256: treeSha256,
      fileCount: Object.keys(files).length,
    };
  }

  function validManifest() {
    return {
      commit: AFTER_COMMIT,
      productTreeSha256: treeSha256,
      fileCount: Object.keys(files).length,
      files: { ...files },
    };
  }

  it('accepts a pin that matches a shared product-tree manifest', () => {
    const pin = validPin();
    expect(
      assertProductTreePinMatchesManifest(pin, validManifest()),
    ).toEqual(pin);
  });

  it('rejects wrong commit, digest, file count and inconsistent files', () => {
    const pin = validPin();
    expect(
      errorFrom(() =>
        assertProductTreePinMatchesManifest(pin, {
          ...validManifest(),
          commit: BEFORE_BASELINE_COMMIT,
        }),
      ).message,
    ).toMatch(/\.commit .*expected/);
    expect(
      errorFrom(() =>
        assertProductTreePinMatchesManifest(pin, {
          ...validManifest(),
          productTreeSha256: '0'.repeat(64),
        }),
      ).message,
    ).toMatch(/productTreeSha256 .*expected/);
    expect(
      errorFrom(() =>
        assertProductTreePinMatchesManifest(pin, {
          ...validManifest(),
          fileCount: 3,
        }),
      ).message,
    ).toMatch(/fileCount .*expected/);
    expect(
      errorFrom(() =>
        assertProductTreePinMatchesManifest(
          pin,
          withoutField(validManifest(), 'files'),
        ),
      ).message,
    ).toMatch(/files must map/);
    expect(
      errorFrom(() =>
        assertProductTreePinMatchesManifest(pin, {
          ...validManifest(),
          files: { ...files, 'src/main.ts': 'c'.repeat(64) },
        }),
      ).message,
    ).toMatch(/files hash to/);
    expect(
      errorFrom(() =>
        assertProductTreePinMatchesManifest(pin, {
          ...validManifest(),
          files: { ...files, 'src/extra.ts': 'c'.repeat(64) },
        }),
      ).message,
    ).toMatch(/files lists 3 files/);
    expect(
      errorFrom(() =>
        assertProductTreePinMatchesManifest(pin, {
          ...validManifest(),
          files: { 'index.html': 'not-a-sha', 'src/main.ts': 'b'.repeat(64) },
        }),
      ).message,
    ).toMatch(/files cannot be hashed/);
    expect(
      errorFrom(() =>
        assertProductTreePinMatchesManifest(
          { ...pin, commit: BEFORE_BASELINE_SHORT },
          validManifest(),
          { pinLabel: 'report.afterCommit' },
        ),
      ).message,
    ).toMatch(/report\.afterCommit\.commit/);
  });
});

describe('capture report parsing', () => {
  it('accepts a complete report, normalizes fixed fields and orders captures', () => {
    const report = makeReport();
    report.captures = [...report.captures].reverse();
    const parsed: Plan1208CaptureReport = parseCaptureReport(report);

    expect(parsed.issue).toBe(PLAN_1208_ISSUE);
    expect(parsed.script).toBe(PLAN_1208_CAPTURE_SCRIPT);
    expect(parsed.title).toBe(REPORT_TITLE);
    expect(parsed.subtask).toBe('t2');
    expect(parsed.beforeCommit).toEqual({
      commit: BEFORE_BASELINE_COMMIT,
      sha256: BEFORE_TREE_SHA256,
      fileCount: BEFORE_FILE_COUNT,
    });
    expect(parsed.afterCommit).toEqual({
      commit: AFTER_COMMIT,
      sha256: AFTER_TREE_SHA256,
      fileCount: AFTER_FILE_COUNT,
    });
    expect(parsed.scenario).toEqual({
      ...SCENARIO_CONTRACT,
      viewports: SCENARIO_VIEWPORTS,
    });
    expect(parsed.scenario.viewports).toEqual(SCENARIO_VIEWPORTS);
    expect(parsed.environment).toEqual(FIXED_ENVIRONMENT);
    expect(parsed.captures).toHaveLength(20);

    parsed.captures.forEach((capture, index) => {
      const expected = matrixEntryAt(index);
      expect(capture.phase).toBe(expected.phase);
      expect(capture.scene).toBe(expected.scene);
      expect(capture.viewport).toBe(expected.viewport);
      expect(capture.target).toBe(expected.target);
      expect(capture.file).toBe(expected.file);
      expect(capture.width).toBe(expected.width);
      expect(capture.height).toBe(expected.height);
      expect(capture.sha256).toBe(sha256(expected.key));
    });
  });

  it('accepts JSON text, numeric desktop DPR and an expected After commit', () => {
    const report = makeReport();
    report.environment.dpr = 1;
    const parsed = parseCaptureReport(JSON.stringify(report), {
      expectedAfterCommit: AFTER_COMMIT,
    });
    expect(parsed.environment.dpr).toBe('1');
    expect(parsed.afterCommit.commit).toBe(AFTER_COMMIT);
    expect(parseCaptureReport(parsed).captures).toEqual(parsed.captures);
  });

  it('rejects a mismatched expected After commit', () => {
    expect(
      errorFrom(() =>
        parseCaptureReport(makeReport(), {
          expectedAfterCommit: 'c'.repeat(40),
        }),
      ).message,
    ).toMatch(/afterCommit\.commit .*expected/);
  });

  it('rejects malformed JSON, non-object reports and wrong metadata', () => {
    expect(errorFrom(() => parseCaptureReport('{')).message).toMatch(
      /not valid JSON/,
    );
    for (const value of [null, [], 42, 'null']) {
      expect(errorFrom(() => parseCaptureReport(value)).message).toMatch(
        /must be an object/,
      );
    }

    const wrongIssue = makeReport();
    wrongIssue.issue = 1207;
    expect(errorFrom(() => parseCaptureReport(wrongIssue)).message).toMatch(
      /\.issue .*expected 1208/,
    );

    const wrongScript = makeReport();
    wrongScript.script = 'evidence/plan-1207-t2/capture.mjs';
    expect(errorFrom(() => parseCaptureReport(wrongScript)).message).toMatch(
      /\.script .*expected/,
    );

    expect(
      errorFrom(() => parseCaptureReport(withoutField(makeReport(), 'title')))
        .message,
    ).toMatch(/\.title must be a non-empty string/);

    const emptySubtask = makeReport();
    emptySubtask.subtask = '   ';
    expect(errorFrom(() => parseCaptureReport(emptySubtask)).message).toMatch(
      /\.subtask must be a non-empty string/,
    );
  });

  it('rejects a wrong Before baseline and malformed or non-final After pins', () => {
    const wrongBefore = makeReport();
    wrongBefore.beforeCommit.commit = '0'.repeat(40);
    expect(
      errorFrom(() => parseCaptureReport(wrongBefore)).message,
    ).toMatch(/beforeCommit\.commit .*expected/);

    const malformedAfter = makeReport();
    malformedAfter.afterCommit.commit = 'abc';
    expect(
      errorFrom(() => parseCaptureReport(malformedAfter)).message,
    ).toMatch(/afterCommit\.commit .*40-character/);

    const afterBaseline = makeReport();
    afterBaseline.afterCommit.commit = BEFORE_BASELINE_COMMIT;
    expect(
      errorFrom(() => parseCaptureReport(afterBaseline)).message,
    ).toMatch(/afterCommit\.commit .*Before baseline/);

    const sameTree = makeReport();
    sameTree.afterCommit.sha256 = BEFORE_TREE_SHA256;
    expect(errorFrom(() => parseCaptureReport(sameTree)).message).toMatch(
      /afterCommit\.sha256 equals beforeCommit\.sha256/,
    );

    const badBeforeDigest = makeReport();
    badBeforeDigest.beforeCommit.sha256 = 'xyz';
    expect(
      errorFrom(() => parseCaptureReport(badBeforeDigest)).message,
    ).toMatch(/beforeCommit\.sha256 .*64 lower-case/);

    const badAfterCount = makeReport();
    badAfterCount.afterCommit.fileCount = 0;
    expect(
      errorFrom(() => parseCaptureReport(badAfterCount)).message,
    ).toMatch(/afterCommit\.fileCount .*positive integer/);
  });

  it('rejects wrong scenario values and viewport rows', () => {
    const cases: Array<{
      mutate: (report: MutableReport) => void;
      pattern: RegExp;
    }> = [
      {
        mutate: (report) => {
          report.scenario.theme = 'light';
        },
        pattern: /scenario\.theme .*expected "dark"/,
      },
      {
        mutate: (report) => {
          report.scenario.reducedMotion = 'no-preference';
        },
        pattern: /scenario\.reducedMotion .*expected "reduce"/,
      },
      {
        mutate: (report) => {
          report.scenario.locale = 'en-US';
        },
        pattern: /scenario\.locale .*expected "zh-CN"/,
      },
      {
        mutate: (report) => {
          report.scenario.timezone = 'Asia/Shanghai';
        },
        pattern: /scenario\.timezone .*expected "UTC"/,
      },
      {
        mutate: (report) => {
          report.scenario.state = 'PLAYING';
        },
        pattern: /scenario\.state .*expected "READY"/,
      },
      {
        mutate: (report) => {
          report.scenario.deviceScaleFactor = 2;
        },
        pattern: /scenario\.deviceScaleFactor .*expected 1/,
      },
      {
        mutate: (report) => {
          report.scenario.viewports = report.scenario.viewports.slice(0, 1);
        },
        pattern: /scenario\.viewports must list exactly/,
      },
      {
        mutate: (report) => {
          report.scenario.viewports.reverse();
        },
        pattern: /scenario\.viewports\[0\]\.name .*expected "1440x1000"/,
      },
      {
        mutate: (report) => {
          const viewport = report.scenario.viewports[1];
          if (viewport === undefined) {
            throw new Error('Missing mobile viewport fixture');
          }
          viewport.width = 375;
        },
        pattern: /scenario\.viewports\[1\]\.width .*expected 320/,
      },
    ];
    for (const { mutate, pattern } of cases) {
      const report = makeReport();
      mutate(report);
      expect(errorFrom(() => parseCaptureReport(report)).message).toMatch(
        pattern,
      );
    }
  });

  it('rejects a host or differently pinned capture environment', () => {
    const cases: Array<{
      mutate: (report: MutableReport) => void;
      pattern: RegExp;
    }> = [
      {
        mutate: (report) => {
          report.environment.source = 'host';
        },
        pattern: /environment\.source .*expected "container"/,
      },
      {
        mutate: (report) => {
          report.environment.target = 'mobile';
        },
        pattern: /environment\.target .*expected "desktop"/,
      },
      {
        mutate: (report) => {
          report.environment.dpr = '2';
        },
        pattern: /environment\.dpr .*expected "1"/,
      },
      {
        mutate: (report) => {
          report.environment.platform = 'linux/arm64';
        },
        pattern: /environment\.platform .*expected "linux\/amd64"/,
      },
      {
        mutate: (report) => {
          report.environment.imageTag = 'v1.65.0-noble';
        },
        pattern: /environment\.imageTag .*expected/,
      },
      {
        mutate: (report) => {
          report.environment.imageDigest = `sha256:${'0'.repeat(64)}`;
        },
        pattern: /environment\.imageDigest .*expected/,
      },
      {
        mutate: (report) => {
          report.environment = withoutField(
            report.environment,
            'platform',
          ) as unknown as MutableEnvironment;
        },
        pattern: /environment\.platform .*expected/,
      },
    ];
    for (const { mutate, pattern } of cases) {
      const report = makeReport();
      mutate(report);
      expect(errorFrom(() => parseCaptureReport(report)).message).toMatch(
        pattern,
      );
    }
  });

  it('rejects reports with missing, duplicate or non-array captures', () => {
    const missing = makeReport();
    const missingFile = matrixEntryAt(1).file;
    missing.captures = missing.captures.filter(
      (capture) => capture.file !== missingFile,
    );
    const missingError = errorFrom(() => parseCaptureReport(missing));
    expect(missingError.message).toMatch(/captures is missing 1 required/);
    expect(missingError.message).toContain(matrixEntryAt(1).key);
    expect(missingError.message).toContain(missingFile);

    const empty = makeReport();
    empty.captures = [];
    expect(errorFrom(() => parseCaptureReport(empty)).message).toMatch(
      /captures is missing 20 required/,
    );

    const duplicate = makeReport();
    duplicate.captures.push({ ...firstCapture(duplicate) });
    expect(errorFrom(() => parseCaptureReport(duplicate)).message).toMatch(
      /captures\[20\] duplicates the before:2048:1440x1000 capture/,
    );

    const notArray = makeReport();
    notArray.captures = {} as unknown as MutableCapture[];
    expect(errorFrom(() => parseCaptureReport(notArray)).message).toMatch(
      /captures must be an array/,
    );
  });

  it('rejects missing capture fields, unknown coordinates and wrong file paths', () => {
    const missingSha = makeReport();
    missingSha.captures[0] = withoutField(
      firstCapture(missingSha),
      'sha256',
    ) as unknown as MutableCapture;
    expect(errorFrom(() => parseCaptureReport(missingSha)).message).toMatch(
      /captures\[0\]\.sha256 .*64 lower-case/,
    );

    const notObject = makeReport();
    notObject.captures[0] = null as unknown as MutableCapture;
    expect(errorFrom(() => parseCaptureReport(notObject)).message).toMatch(
      /captures\[0\] must be an object/,
    );

    const coordinates: Array<{
      mutate: (capture: MutableCapture) => void;
      pattern: RegExp;
    }> = [
      {
        mutate: (capture) => {
          capture.phase = 'during';
        },
        pattern: /captures\[0\]\.phase .*expected "before" or "after"/,
      },
      {
        mutate: (capture) => {
          capture.scene = 'minesweeper';
        },
        pattern: /captures\[0\]\.scene .*expected one of/,
      },
      {
        mutate: (capture) => {
          capture.viewport = '999x999';
        },
        pattern: /captures\[0\]\.viewport .*expected one of/,
      },
      {
        mutate: (capture) => {
          capture.target = 'mobile';
        },
        pattern: /captures\[0\]\.target .*expected "desktop"/,
      },
      {
        mutate: (capture) => {
          capture.file = 'evidence/plan-1208/wrong.png';
        },
        pattern: /captures\[0\]\.file .*expected/,
      },
    ];
    for (const { mutate, pattern } of coordinates) {
      const report = makeReport();
      mutate(firstCapture(report));
      expect(errorFrom(() => parseCaptureReport(report)).message).toMatch(
        pattern,
      );
    }
  });

  it('rejects captures whose viewport dimensions do not match the matrix', () => {
    const wrongWidth = makeReport();
    firstCapture(wrongWidth).width = 320;
    expect(errorFrom(() => parseCaptureReport(wrongWidth)).message).toMatch(
      /captures\[0\]\.width .*expected 1440 for viewport 1440x1000/,
    );

    const wrongHeight = makeReport();
    firstCapture(wrongHeight).height = 999;
    expect(errorFrom(() => parseCaptureReport(wrongHeight)).message).toMatch(
      /captures\[0\]\.height .*expected 1000 for viewport 1440x1000/,
    );

    const mobileWidth = makeReport();
    const mobileCapture = mobileWidth.captures[1];
    if (mobileCapture === undefined) {
      throw new Error('Missing mobile capture fixture');
    }
    mobileCapture.width = 1440;
    expect(errorFrom(() => parseCaptureReport(mobileWidth)).message).toMatch(
      /captures\[1\]\.width .*expected 320 for viewport 320x640/,
    );
  });

  it('rejects malformed capture sha256 values', () => {
    const badHashes = [
      '',
      'abc',
      sha256('x').toUpperCase(),
      'g'.repeat(64),
      '1'.repeat(63),
      '1'.repeat(65),
    ];
    for (const badHash of badHashes) {
      const report = makeReport();
      firstCapture(report).sha256 = badHash;
      expect(errorFrom(() => parseCaptureReport(report)).message).toMatch(
        /captures\[0\]\.sha256 .*64 lower-case hex/,
      );
    }
  });
});

describe('capture sha256 manifest', () => {
  it('extracts the 20 ordered file/hash entries from the report', () => {
    const manifest = captureSha256Manifest(makeReport());
    expect(manifest).toHaveLength(20);
    manifest.forEach((entry, index) => {
      const expected = matrixEntryAt(index);
      expect(entry).toEqual({
        phase: expected.phase,
        scene: expected.scene,
        viewport: expected.viewport,
        file: expected.file,
        sha256: sha256(expected.key),
      });
    });
    expect(captureSha256Manifest(JSON.stringify(makeReport()))).toEqual(
      manifest,
    );
  });

  it('compares a manifest with actual hashes and rejects drift', () => {
    const report = makeReport();
    const manifest = captureSha256Manifest(report);
    const actual = Object.fromEntries(
      manifest.map((entry) => [entry.file, entry.sha256]),
    );
    expect(assertEvidenceSha256Manifest(report, actual)).toEqual(manifest);

    const first = manifest[0];
    if (first === undefined) {
      throw new Error('Missing sha256 manifest fixture');
    }
    const missing = withoutField(actual, first.file);
    expect(
      errorFrom(() => assertEvidenceSha256Manifest(report, missing)).message,
    ).toMatch(/missing evidence\/plan-1208\/before-2048-ready-1440x1000\.png/);

    const wrongHash = { ...actual, [first.file]: '0'.repeat(64) };
    expect(
      errorFrom(() => assertEvidenceSha256Manifest(report, wrongHash)).message,
    ).toMatch(/expected sha256/);

    const invalidHash = { ...actual, [first.file]: 42 };
    expect(
      errorFrom(() =>
        assertEvidenceSha256Manifest(report, invalidHash),
      ).message,
    ).toMatch(/expected sha256/);

    const extra = {
      ...actual,
      'evidence/plan-1208/extra-ready-1440x1000.png': '0'.repeat(64),
    };
    expect(
      errorFrom(() => assertEvidenceSha256Manifest(report, extra)).message,
    ).toMatch(/unexpected file evidence\/plan-1208\/extra-ready-1440x1000\.png/);
  });

  it('rejects an invalid report before comparing hashes', () => {
    const report = makeReport();
    firstCapture(report).sha256 = 'bad';
    expect(errorFrom(() => captureSha256Manifest(report)).message).toMatch(
      /captures\[0\]\.sha256/,
    );
    const actual = Object.fromEntries(
      captureSha256Manifest(makeReport()).map((entry) => [
        entry.file,
        entry.sha256,
      ]),
    );
    expect(
      errorFrom(() =>
        assertEvidenceSha256Manifest(report, actual),
      ).message,
    ).toMatch(/captures\[0\]\.sha256/);
  });
});
