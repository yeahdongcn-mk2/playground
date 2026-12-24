# Issue #1205 work0 — Breakout Canvas 2D migration Before/After evidence

Before/After visual evidence for migrating `src/games/breakout/` from Phaser to
the shared Canvas 2D runtime (`src/engine/canvas2d.ts`). The scene and view move
to `createCanvas2D` / `BreakoutScene`; the rules, palette, court geometry, HUD,
overlay, touch targets, fixed-step seams and the visible page eyebrow stay
unchanged (`meta.engine` and the eyebrow belong to #1207, so both phases still
show `2D · 街机 · Phaser 4`).

## Pinned revisions

| Phase | Commit | Product tree sha256 | Files |
| --- | --- | --- | --- |
| Before (main, Phaser) | `7f7b5f48261f056ba88a036d28245869d42e75e0` | `ce40a340f61e8a78cd035aba83c4e9133c077a3e9b3eeefb05e1f27a8ca0e5a4` | 152 |
| After (main baseline + patch, Canvas 2D) | `b094ad8b5ebeda075040e07c5c4894f447e91b05` + [`after-product.patch`](./after-product.patch) | `2e76b36c0d53928f208109d932423f680a8aeb6baf15579c40235cdc98e24025` | 152 |

Historical PR-branch commit `646bacb3c90ca3e4ce8030b0c5385f2d9ceb71b0`
(`646bacb3`) has no product-tree-identical squash commit on `origin/main`: the
main commit `b094ad8b` differs only in two snake comment files merged in
between. Per Issue #1908, After is rebuilt from main-reachable baseline
`b094ad8b` plus the in-repo `after-product.patch` (sha256
`9ad1fa0119593facb3e0a5578319af6aae4ab614e6024732ba42575c216b16cf`), which restores the exact historical product tree and digest;
`646bacb3` remains only as a historical provenance note and is not a
reproduction pin. Both trees are checked against the pinned digest and
phase-specific source markers before building. The Before tree imports `phaser`
in `scene.ts` and `phaser2d` / `createPhaser2DGame` in
`view.ts`; the After tree dynamically imports only `../../engine/canvas2d` and
`./scene` and has no runtime Phaser reference.

## Scenario

- Route: `#/games/breakout?debug=1&seed=7&renderer=canvas`
- State: READY overlay (`击碎整面砖墙` / `READY` / `待开始`), HUD `0` / `3` / `1`,
  default 4-row brick field
- Theme: dark, reduced motion, locale `zh-CN`, timezone `UTC`
- Viewports: `1440x1000` and `320x640`, DPR 1, viewport screenshots at
  `scrollY = 0` (top of page)
- Fixed capture container: Playwright `v1.64.1-noble` on `linux/amd64`,
  Chromium `156.0.8078.80` (version observed from the pinned container image);
  `capture-report.json` records the image tag/digest, source, target, DPR and
  platform
- `renderer=canvas` is required by the Before Phaser build so its canvas
  exposes a readable 2D context; the After Canvas 2D build ignores the unknown
  query parameter, so both phases use the same URL.

## Captures

All four captures passed the capture script's READY-state, HUD, eyebrow,
first-screen, overflow, canvas-geometry, palette-fill, PNG-dimension and
console-error checks. Both phases expose a readable 2D canvas and pass the same
palette assertions (`canvas`, `court`, both brick color tiers, `paddle` and
`ball`); the DOM canvas rect is identical between phases (`428x643` at
1440x1000, `292.390625x439.578125` at 320x640).

| Phase | Viewport | File | Canvas | PNG sha256 |
| --- | --- | --- | --- | --- |
| Before | 1440x1000 | [`before-breakout-ready-1440x1000.png`](before-breakout-ready-1440x1000.png) | 428x643 | `0ab4187a973362aa821188a4472ec8df144efb67bfca0219de64f505cdf4c66d` |
| Before | 320x640 | [`before-breakout-ready-320x640.png`](before-breakout-ready-320x640.png) | 292x439 | `91ccd1b5c46fc2497d5edfc8317133c407f0ffd99f4a04639334cd1eedcc5d6b` |
| After | 1440x1000 | [`after-breakout-ready-1440x1000.png`](after-breakout-ready-1440x1000.png) | 428x643 | `72dccfd3416f95ea4c0adcabe3e6d4881b6a4a5da504922fbcc60c437788b619` |
| After | 320x640 | [`after-breakout-ready-320x640.png`](after-breakout-ready-320x640.png) | 292x440 | `960eec3d258883e916e1d010241df9be921e2d178d1b89bc6eeaaa761f88a881` |

Before/After pixel comparison (host-side Pillow check): differences are
localized to the court canvas, 0.22% of pixels at 1440x1000 and 5.06% at
320x640, maximum channel difference 37 / 45. These are the expected antialiasing
and one-pixel backing-store rounding differences between the Phaser renderer and
the Canvas 2D runtime; DOM layout, court geometry, palette fills and the rest of
the page are unchanged. Reproduce the comparison with Pillow and numpy by
loading the committed Before/After PNG pair as RGB, counting pixels with any
differing channel, and taking the maximum channel delta. The exact per-color
pixel counts and shares are in `capture-report.json`.

## Reproduce

Prepare the two pinned product trees on the host (the trees live in the
gitignored `.plan/` directory):

```bash
mkdir -p .plan/plan-1205-breakout-before .plan/plan-1205-breakout-after
git archive 7f7b5f48261f056ba88a036d28245869d42e75e0 | tar -x -C .plan/plan-1205-breakout-before
git archive b094ad8b5ebeda075040e07c5c4894f447e91b05 | tar -x -C .plan/plan-1205-breakout-after
git apply --directory=.plan/plan-1205-breakout-after evidence/plan-1205-breakout/after-product.patch
```

Then run the fixed screenshot container entry from the repository root:

```bash
npm run screenshots:container -- evidence/plan-1205-breakout/capture.mjs
```

The script builds each tree with its own Vite build, serves each with
`vite preview`, captures the same READY scene at both viewports and writes the
PNGs plus `capture-report.json`; any state, eyebrow, overflow, canvas,
palette, PNG-dimension or provenance check failure exits non-zero.
