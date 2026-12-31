#!/usr/bin/env node
/**
 * Before / After evidence for PR #2404 (Issue #2396 t1): shared
 * `settings.textScale` contract with `html[data-text-scale]` root font sizes.
 *
 *   before: main e19ec7b4 — the app ignores `playground:v1:settings.textScale`
 *           and never sets `html[data-text-scale]`, so the root stays 16px.
 *   after:  PR #2404 head 525bf224 — startup mirrors the effective tier onto
 *           `html[data-text-scale]` and `src/styles/app.css` maps `large` to a
 *           20px root font size; all rem-based text scales uniformly.
 *
 * Both fixed trees are prepared on the host from `git archive`:
 *
 *   mkdir -p .plan/plan-2396-before .plan/plan-2396-after
 *   git archive e19ec7b4 | tar -x -C .plan/plan-2396-before
 *   git archive 525bf224 | tar -x -C .plan/plan-2396-after
 *
 * Then run through the container entry:
 *
 *   npm run screenshots:container -- evidence/plan-2396/capture.mjs
 *
 * The same scenario/viewport/theme/state is captured for both revisions:
 * Chromium desktop 1440×1000, dark theme, zh-CN, UTC, DPR 1, reduced motion,
 * and `localStorage['playground:v1:settings.textScale'] = 'large'` set before
 * the app boots. Both `#/` (hub) and `#/settings` are captured.
 */
import { chromium } from '@playwright/test';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  createServer,
} from 'node:http';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const SCRIPT_NAME = 'evidence/plan-2396/capture.mjs';
const WORKDIR = resolve(SCRIPT_DIR, '..', '..');
const BEFORE_ROOT = join(WORKDIR, '.plan', 'plan-2396-before');
const AFTER_ROOT = join(WORKDIR, '.plan', 'plan-2396-after');
const BEFORE_COMMIT = 'e19ec7b47f88469db7aab93b812c864f5dc37e85';
const AFTER_COMMIT = '525bf224e9fd32c3114a3c3f83a4cfb94effe3c3';
const TEXT_SCALE_KEY = 'playground:v1:settings.textScale';
const TEXT_SCALE_VALUE = 'large';
const VIEWPORT = { width: 1440, height: 1000 };
const PREVIEW_PORT = 4793;
const SCENES = [
  {
    id: 'hub',
    route: '#/',
    waitFor: '[data-testid="game-card-zhen-sha"]',
  },
  {
    id: 'settings',
    route: '#/settings',
    waitFor: '[data-testid="settings-page"]',
  },
];
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

function printDeclaration() {
  console.log(
    JSON.stringify({
      script: SCRIPT_NAME,
      targets: ['desktop'],
      previewPort: PREVIEW_PORT,
    }),
  );
}

if (process.argv.includes('--print-capture-targets')) {
  printDeclaration();
  process.exit(0);
}

function ensureTreeModules(root) {
  const modules = join(root, 'node_modules');
  if (existsSync(modules)) return;
  symlinkSync('../../node_modules', modules, 'dir');
}

function buildTree(root) {
  ensureTreeModules(root);
  const env = { ...process.env, NODE_ENV: 'production' };
  delete env.PAGES_BASE_PATH;
  const result = spawnSync(
    join(root, 'node_modules', '.bin', 'vite'),
    ['build', '--outDir', 'dist', '--emptyOutDir'],
    { cwd: root, encoding: 'utf8', env },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `vite build failed in ${root} (status ${String(result.status)}):\n` +
        `${result.stdout}\n${result.stderr}`,
    );
  }
}

function serveDist(distDir) {
  const server = createServer((request, response) => {
    const requestPath = decodeURIComponent(
      new URL(request.url ?? '/', 'http://127.0.0.1').pathname,
    );
    const relative = requestPath === '/' ? 'index.html' : requestPath.slice(1);
    let filePath = resolve(distDir, relative);
    if (!filePath.startsWith(resolve(distDir))) {
      response.writeHead(403).end('forbidden');
      return;
    }
    if (!existsSync(filePath) || !extname(filePath)) {
      filePath = resolve(distDir, 'index.html');
    }
    try {
      const body = readFileSync(filePath);
      response.writeHead(200, {
        'content-type': MIME_TYPES[extname(filePath)] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end('not found');
    }
  });
  return new Promise((resolveServer, rejectServer) => {
    server.once('error', rejectServer);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolveServer({ server, port: address.port });
    });
  });
}

async function captureRevision(browser, origin, mode) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    locale: 'zh-CN',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
  });
  await context.addInitScript(({ key, value }) => {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Storage-disabled failures are surfaced by the assertions below.
    }
  }, { key: TEXT_SCALE_KEY, value: TEXT_SCALE_VALUE });
  const results = [];
  try {
    for (const scene of SCENES) {
      const page = await context.newPage();
      await page.goto(`${origin}/${scene.route}`, { waitUntil: 'networkidle' });
      await page.waitForSelector(scene.waitFor);
      await page.waitForTimeout(250);
      const state = await page.evaluate(() => ({
        datasetTextScale: document.documentElement.dataset.textScale ?? null,
        rootFontSizePx: getComputedStyle(document.documentElement).fontSize,
        bodyFontSizePx: getComputedStyle(document.body).fontSize,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      const file = `${mode}-${scene.id}-${VIEWPORT.width}x${VIEWPORT.height}-${TEXT_SCALE_VALUE}.png`;
      const path = join(SCRIPT_DIR, file);
      const buffer = await page.screenshot({ path, fullPage: false });
      results.push({
        id: scene.id,
        route: scene.route,
        screenshot: file,
        bytes: buffer.length,
        sha256: createHash('sha256').update(buffer).digest('hex'),
        state,
      });
      await page.close();
    }
  } finally {
    await context.close();
  }
  return results;
}

async function main() {
  mkdirSync(SCRIPT_DIR, { recursive: true });
  buildTree(BEFORE_ROOT);
  buildTree(AFTER_ROOT);

  const beforeServer = await serveDist(join(BEFORE_ROOT, 'dist'));
  const afterServer = await serveDist(join(AFTER_ROOT, 'dist'));
  const browser = await chromium.launch();
  try {
    const before = await captureRevision(
      browser,
      `http://127.0.0.1:${beforeServer.port}`,
      'before',
    );
    const after = await captureRevision(
      browser,
      `http://127.0.0.1:${afterServer.port}`,
      'after',
    );

    const problems = [];
    for (const result of before) {
      if (result.state.datasetTextScale !== null) {
        problems.push(
          `before ${result.id}: expected no data-text-scale, got ${String(result.state.datasetTextScale)}`,
        );
      }
      if (result.state.rootFontSizePx !== '16px') {
        problems.push(
          `before ${result.id}: expected 16px root font, got ${result.state.rootFontSizePx}`,
        );
      }
    }
    for (const result of after) {
      if (result.state.datasetTextScale !== TEXT_SCALE_VALUE) {
        problems.push(
          `after ${result.id}: expected data-text-scale="${TEXT_SCALE_VALUE}", got ${String(result.state.datasetTextScale)}`,
        );
      }
      if (result.state.rootFontSizePx !== '20px') {
        problems.push(
          `after ${result.id}: expected 20px root font, got ${result.state.rootFontSizePx}`,
        );
      }
    }
    const report = {
      script: SCRIPT_NAME,
      scenario:
        'localStorage settings.textScale=large before boot, same viewport/theme/state for both revisions',
      viewport: VIEWPORT,
      theme: 'dark',
      locale: 'zh-CN',
      timezone: 'UTC',
      dpr: 1,
      reducedMotion: 'reduce',
      before: {
        commit: BEFORE_COMMIT,
        title: 'main e19ec7b4: no html[data-text-scale], 16px root',
      },
      after: {
        commit: AFTER_COMMIT,
        branch: 'agent/plan-2396-t0 (PR #2404 product commit)',
        title: 'PR #2404: html[data-text-scale="large"], 20px root',
      },
      scenarios: SCENES.map((scene) => ({
        id: scene.id,
        route: scene.route,
        before: before.find((entry) => entry.id === scene.id),
        after: after.find((entry) => entry.id === scene.id),
      })),
      problems,
    };
    writeFileSync(
      join(SCRIPT_DIR, 'capture-report.json'),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    if (problems.length > 0) {
      console.error(problems.join('\n'));
      process.exitCode = 1;
      return;
    }
    console.log(`Capture OK: ${SCENES.length * 2} screenshots, before=16px after=20px`);
  } finally {
    await browser.close();
    beforeServer.server.close();
    afterServer.server.close();
  }
}

await main();
