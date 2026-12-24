# Issue #1204 work0-t0 — 2048 Canvas 2D migration evidence

Before/After visual evidence for migrating `src/games/2048/` from Phaser to the
shared Canvas 2D runtime (`src/engine/canvas2d.ts`). The scene and view move to
`createCanvas2D` / `Game2048Scene`; the rules, palette, board geometry, tile
radius, strokes, number text layout, HUD, overlay, and fixed board are
unchanged. `meta.engine` remains `'phaser'` (owned by #1207), so the visible
eyebrow is intentionally `2D · 益智 · Phaser 4` in both phases.

## Pinned revisions

| Phase | Commit | Product tree sha256 | Files |
| --- | --- | --- | --- |
| Before (main, Phaser) | `56fc6fbc4a431f4598515e7ac54448d291200dde` | `b64757f33eb2b6b3265038c27299b22c12a76faa73292a13fa57c534da3bce9f` | 152 |
| After (main baseline + patch, Canvas 2D) | `56fc6fbc4a431f4598515e7ac54448d291200dde` + [`after-product.patch`](./after-product.patch) | `aae92271f0fe092da53f302434901b13078a1fc5915cc645f93e1b6f3c411ab6` | 152 |

Historical PR-branch commit `0cded1201b4ddfee3427a4ff073f877bc77730fa`
(`0cded120`) has no product-tree-identical squash commit on `origin/main`: the
main #1228 commit `8c846223` also carries the snake migration merged in
between. Per Issue #1908, After is rebuilt from main-reachable baseline
`56fc6fbc` plus the in-repo `after-product.patch`
(`sha256 b4098c000b954aa63066944fdcd663e57809142f3a1f5a8e102702351199882d`), which restores the exact historical product tree
and digest; `0cded120` remains only as a historical provenance note and is not
a reproduction pin. Both trees are checked against the pinned digest and
phase-specific source markers before building.
The Before tree imports `phaser` in `scene.ts` and `phaser2d` /
`createPhaser2DGame` in `view.ts`; the After tree dynamically imports only
`../../engine/canvas2d` and `./scene`.

## Scenario

- Route: `#/games/2048?debug=1&board=2,2,4,4/8,8,16,16/.,.,.,./.,.,.,.&seed=135&renderer=canvas`
- State: READY overlay (`合并出 2048` / `准备开始`), fixed board with
  2/4/8/16 tiles visible
- Theme: dark, reduced motion, locale `zh-CN`, timezone `UTC`
- Viewports: `1440x1000` and `320x640`, DPR 1, viewport screenshots at
  `scrollY = 0` (top of page)
- Fixed capture container: Playwright `v1.64.1-noble` on `linux/amd64`,
  Chromium `156.0.8078.80`, recorded in `capture-report.json`
- `renderer=canvas` is required by the Before Phaser build so its canvas
  exposes a readable 2D context; the After Canvas 2D build ignores the unknown
  query parameter, so both phases use the same URL.

## Captures

All four captures passed the capture script's READY-state, palette-fill,
first-screen, overflow, PNG-dimension and console-error checks. Both phases
produced the same DOM viewport and canvas geometry (`478x478` at 1440x1000,
`294x294` at 320x640, identical canvas rects), and both report zero horizontal
overflow.

| Phase | Viewport | File | PNG sha256 |
| --- | --- | --- | --- |
| Before | 1440x1000 | [`before-2048-ready-1440x1000.png`](before-2048-ready-1440x1000.png) | `da2bea1bb952df538ade8a809ad83ff7c275076489d57966e2d3b4e610095a9c` |
| Before | 320x640 | [`before-2048-ready-320x640.png`](before-2048-ready-320x640.png) | `ce463234a577da87b4f23cb81db659a6e377fbc6c4a0fede9c56bc68a3d06faf` |
| After | 1440x1000 | [`after-2048-ready-1440x1000.png`](after-2048-ready-1440x1000.png) | `aba0d67779a825c4a412118215be03c83b521635283e68715110342c27b0f309` |
| After | 320x640 | [`after-2048-ready-320x640.png`](after-2048-ready-320x640.png) | `3fcc7ea455c0278c4b0e9433271dd623714d9dc9468c2c906988d27b4b291b90` |

Before/After pixel comparison (host-side Pillow check): differences are
localized to the board canvas, 0.25% of pixels at 1440x1000 and 0.76% at
320x640, mean non-zero channel difference 6.1 / 2.9 (maximum 54 / 46). These
are the expected text/stroke antialiasing differences between the Phaser
renderer and the Canvas 2D runtime; board geometry, palette fills and the rest
of the page are unchanged. The exact per-color pixel counts and shares are in
`capture-report.json`.

## Reproduce

Prepare the two pinned product trees on the host (the trees live in the
gitignored `.plan/` directory):

```bash
mkdir -p .plan/plan-1204-2048-before .plan/plan-1204-2048-after
git archive 56fc6fbc4a431f4598515e7ac54448d291200dde | tar -x -C .plan/plan-1204-2048-before
git archive 56fc6fbc4a431f4598515e7ac54448d291200dde | tar -x -C .plan/plan-1204-2048-after
git apply --directory=.plan/plan-1204-2048-after evidence/plan-1204-2048/after-product.patch
```

Then run the fixed screenshot container entry from the repository root:

```bash
npm run screenshots:container -- evidence/plan-1204-2048/capture.mjs
```

The script builds each tree with its own Vite build plus PWA generation, serves
each build on its own local preview port, captures both viewports per phase,
and rewrites `capture-report.json`. It fails closed on a stale tree, a digest
or source-marker mismatch, a missing color, a console error, an unexpected
viewport, or a non-READY state.
