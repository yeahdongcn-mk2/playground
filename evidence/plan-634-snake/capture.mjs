/**
 * Capture the #634 snake Before / After evidence.
 *
 * Usage:
 *   node evidence/plan-634-snake/capture.mjs --mode before --base-url <url>
 *   node evidence/plan-634-snake/capture.mjs --mode after  --base-url <url>
 *
 * `--base-url` must serve the production build of the revision named in the
 * README (Before: `main` baseline; After: the branch's UI commit). The script
 * drives the real game to the terminal overlay the same way a player does,
 * captures one viewport-sized PNG per viewport, and checks the facts the README
 * claims: no save button in the baseline, exactly one complete 44px+ button in
 * the After run, both terminal actions inside a 320px-wide first screen, no
 * horizontal scroll, and (After) a real 1080x1440 PNG download named for snake.
 *
 * Both runs use Chromium, DPR 1, the dark theme and `reducedMotion: reduce`,
 * because those are the conditions the evidence describes.
 */
import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'mobile', width: 320, height: 640 },
];
const SAVE_BUTTON = '[data-testid="report-save-button"]';
const PNG_SIGNATURE = '89504e470d0a1a0a';

function parseArgs(argv) {
  const options = { mode: null, baseUrl: null, outDir: SCRIPT_DIR };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--mode') {
      options.mode = argv[index + 1];
      index += 1;
    } else if (argument === '--base-url') {
      options.baseUrl = argv[index + 1];
      index += 1;
    } else if (argument === '--out-dir') {
      options.outDir = resolve(argv[index + 1] ?? SCRIPT_DIR);
      index += 1;
    } else {
      throw new Error(`Unknown option "${argument}"`);
    }
  }
  if (options.mode !== 'before' && options.mode !== 'after') {
    throw new Error('--mode must be "before" or "after"');
  }
  if (!options.baseUrl) {
    throw new Error('--base-url is required');
  }
  return options;
}

function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exitCode = 1;
}

function readPngSize(file) {
  const buffer = readFileSync(file);
  if (buffer.subarray(0, 8).toString('hex') !== PNG_SIGNATURE) {
    throw new Error(`${file} is not a PNG`);
  }
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    bytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'),
  };
}

async function checkLabelFits(locator, label) {
  const fit = await locator.evaluate((element) => ({
    visible: element.checkVisibility(),
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }));
  if (!fit.visible) {
    fail(`${label} is not visible`);
  }
  if (fit.scrollWidth > fit.clientWidth + 1 || fit.scrollHeight > fit.clientHeight + 1) {
    fail(
      `${label} clips its label (${fit.scrollWidth}x${fit.scrollHeight} content in ` +
        `${fit.clientWidth}x${fit.clientHeight})`,
    );
  }
}

function checkBox(label, box, viewport, minimum = 0) {
  if (box === null) {
    fail(`${label} has no bounding box`);
    return;
  }
  if (box.width < minimum || box.height < minimum) {
    fail(
      `${label} is ${box.width}x${box.height}, smaller than the ${minimum}px target`,
    );
  }
  if (
    box.x < 0 ||
    box.y < 0 ||
    box.x + box.width > viewport.width + 0.5 ||
    box.y + box.height > viewport.height + 0.5
  ) {
    fail(
      `${label} at ${box.x},${box.y} ${box.width}x${box.height} is outside the ` +
        `${viewport.width}x${viewport.height} first screen`,
    );
  }
}

function screenshotPaths(options, viewport) {
  const screenshot = resolve(
    options.outDir,
    `${options.mode}-${viewport.name}.png`,
  );
  return { screenshot, temporaryScreenshot: `${screenshot}.tmp` };
}

async function captureViewport(browser, options, viewport, paths) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto(`${options.baseUrl}/#/games/snake?debug=1&food=0,0`, {
    waitUntil: 'networkidle',
  });
  await page.locator('[data-testid="snake-board"] canvas').waitFor();
  await page.getByTestId('overlay').getByRole('button', { name: '开始游戏' }).click();
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(
    () => window.__playground?.getState().status === 'gameover',
    undefined,
    { timeout: 10_000 },
  );
  await page.getByTestId('overlay-title').filter({ hasText: '撞上了' }).waitFor();

  const saveCount = await page.locator(SAVE_BUTTON).count();
  let saveBox = null;
  let replayBox = null;
  let report = null;

  if (options.mode === 'before') {
    if (saveCount !== 0) {
      fail(`the baseline unexpectedly has ${saveCount} save buttons`);
    }
  } else {
    if (saveCount !== 1) {
      fail(`the After run should have exactly one save button, found ${saveCount}`);
    }
    const saveButton = page.getByTestId('report-save-button');
    await saveButton.waitFor();
    const ariaLabel = (await saveButton.getAttribute('aria-label')) ?? '';
    if (!ariaLabel.includes('1080×1440')) {
      fail(`save aria-label does not name 1080×1440: "${ariaLabel}"`);
    }
    saveBox = await saveButton.boundingBox();
    checkBox(`${viewport.name} save button`, saveBox, viewport, 44);
    await checkLabelFits(saveButton, `${viewport.name} save button`);

    const replayButton = page
      .getByTestId('overlay')
      .getByRole('button', { name: '再来一局' });
    replayBox = await replayButton.boundingBox();
    checkBox(`${viewport.name} replay button`, replayBox, viewport, 44);
    await checkLabelFits(replayButton, `${viewport.name} replay button`);
  }

  if (viewport.width === 320) {
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    if (overflow !== 0) {
      fail(
        `320px page scrolls horizontally by ${overflow}px (scrollWidth != clientWidth)`,
      );
    }
  }

  const { screenshot, temporaryScreenshot } = paths;
  // Capture into a temporary file: the committed PNGs must stay untouched when
  // any check below fails, so a bad build cannot overwrite valid evidence.
  // The `.tmp` suffix defeats extension-based type detection, so name the
  // format explicitly.
  await page.screenshot({ path: temporaryScreenshot, type: 'png' });
  const image = readPngSize(temporaryScreenshot);
  if (image.width !== viewport.width || image.height !== viewport.height) {
    fail(
      `${screenshot} is ${image.width}x${image.height}, expected ` +
        `${viewport.width}x${viewport.height}`,
    );
  }

  // The screenshot is the freshly settled overlay in both modes, before any
  // save click, so Before and After show the same interaction state. The After
  // download check then runs on a separate click after the capture.
  if (options.mode === 'after') {
    const saveButton = page.getByTestId('report-save-button');
    const downloadPromise = page.waitForEvent('download');
    await saveButton.click();
    const download = await downloadPromise;
    const filename = download.suggestedFilename();
    if (!filename.includes('snake')) {
      fail(`download file name does not include snake: "${filename}"`);
    }
    const downloadPath = await download.path();
    if (downloadPath === null) {
      fail('the download has no path');
    } else {
      report = readPngSize(downloadPath);
      if (report.width !== 1080 || report.height !== 1440) {
        fail(
          `downloaded report is ${report.width}x${report.height}, expected 1080x1440`,
        );
      }
      if (report.bytes === 0) {
        fail('the downloaded report is empty');
      }
    }
  }

  if (pageErrors.length > 0) {
    fail(`page errors: ${pageErrors.join('; ')}`);
  }

  await context.close();
  return {
    mode: options.mode,
    viewport: `${viewport.width}x${viewport.height}`,
    screenshot: screenshot.replace(`${process.cwd()}/`, ''),
    screenshotPath: screenshot,
    temporaryScreenshot,
    image,
    saveButton: saveBox,
    replayButton: replayBox,
    saveCount,
    report,
  };
}

const options = parseArgs(process.argv.slice(2));
mkdirSync(options.outDir, { recursive: true });

const browser = await chromium.launch();
const captures = [];
// Track every temporary file this run may create, including the in-flight
// viewport: a capture that throws after `page.screenshot` never reaches
// `captures`, but its `.tmp` still has to be removed.
const temporaryScreenshots = [];
try {
  for (const viewport of VIEWPORTS) {
    const paths = screenshotPaths(options, viewport);
    temporaryScreenshots.push(paths.temporaryScreenshot);
    captures.push(await captureViewport(browser, options, viewport, paths));
  }
} catch (error) {
  for (const temporaryScreenshot of temporaryScreenshots) {
    rmSync(temporaryScreenshot, { force: true });
  }
  throw error;
} finally {
  await browser.close();
}

// Publish the new PNGs only after every viewport passed. A failed run removes
// its temporary captures and leaves the committed evidence untouched.
const results = [];
for (const capture of captures) {
  const { temporaryScreenshot, screenshotPath, ...published } = capture;
  if (process.exitCode === 1) {
    rmSync(temporaryScreenshot, { force: true });
  } else {
    renameSync(temporaryScreenshot, screenshotPath);
  }
  results.push(published);
}

console.log(JSON.stringify({ results }, null, 2));
console.log(process.exitCode === 1 ? 'RESULT: FAIL' : 'RESULT: PASS');
