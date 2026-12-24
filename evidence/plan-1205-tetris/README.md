# Issue #1205 work0 — Tetris Canvas 2D migration Before/After evidence

Before/After visual evidence for migrating `src/games/tetris/` from Phaser to
the shared Canvas 2D runtime (`src/engine/canvas2d.ts`). The scene and view move
to `createCanvas2D` / `TetrisScene`; the rules, palette, board geometry, number
layout, HUD, overlay, touch targets, debug seams and the visible page eyebrow
stay unchanged (`meta.engine` and the eyebrow belong to #1207, so both phases
still show `2D · 街机 · Phaser 4`).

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
in `scene.ts` and `phaser2d` / `createPhaser2DGame` in `tetris-view.ts`; the
After tree dynamically imports only `../../engine/canvas2d` and `./scene` and
has no runtime Phaser reference.

## Scenario

- Route: `#/games/tetris?debug=1&seed=135&piece=T&board=<fixed>`
- Board: 17 empty rows followed by `.LL....JJ.`, `.LLSSZZJJ.`, `IIIISSZZOO`
  (fixed bottom stack with L/J/S/Z/I/O cells), active piece `T`
- State: READY overlay (`堆出你的最高分` / `READY` / `待开始`), HUD `0` / `1` / `0`
- Theme: dark, reduced motion, locale `zh-CN`, timezone `UTC`
- Viewports: `1440x1000` and `320x640`, DPR 1, viewport screenshots at
  `scrollY = 0` (top of page)
- Fixed capture container: Playwright `v1.64.1-noble` on `linux/amd64`,
  Chromium `156.0.8078.80` (version observed from the pinned container image);
  `capture-report.json` records the image tag/digest, source, target, DPR and
  platform

## Captures

All four captures passed the capture script's READY-state, HUD, eyebrow,
first-screen, overflow, canvas-geometry, PNG-dimension and console-error checks.
The DOM canvas rect is identical between phases (`348x698` at 1440x1000,
`215.59375x433.1875` at 320x640). The Before Phaser build uses its default
WebGL renderer and exposes no readable 2D context, so Before records canvas
dimensions and visual screenshots; the After Canvas 2D runtime records exact
palette pixel counts (`canvas`, `frame`, `board` and the active `T` fill).

| Phase | Viewport | File | Canvas | PNG sha256 |
| --- | --- | --- | --- | --- |
| Before | 1440x1000 | [`before-tetris-ready-1440x1000.png`](before-tetris-ready-1440x1000.png) | 348x698 | `b136db58f8fda060880758c337678e7f5ab31651c75aed9a8fe12f103b5c7813` |
| Before | 320x640 | [`before-tetris-ready-320x640.png`](before-tetris-ready-320x640.png) | 215x433 | `d97f956789f283891fe30e22b5120b79532afaaeb04a19c11eedfabc0a70c2bb` |
| After | 1440x1000 | [`after-tetris-ready-1440x1000.png`](after-tetris-ready-1440x1000.png) | 348x698 | `cbc0f8e1cab13b3d49672acdda979b75d56192772c296411d9867b8a9b9ac0fd` |
| After | 320x640 | [`after-tetris-ready-320x640.png`](after-tetris-ready-320x640.png) | 216x433 | `3493873b62c0b4d7bab52790333c064162847d6f3e17811d57d1fbc60017d4dc` |

Before/After pixel comparison (host-side Pillow check): differences are
localized to the board canvas, 1.38% of pixels at 1440x1000 and 5.22% at
320x640, maximum channel difference 34 / 40. These are the expected antialiasing
and one-pixel backing-store rounding differences between the Phaser renderer and
the Canvas 2D runtime; DOM layout, board geometry, palette fills and the rest of
the page are unchanged. Reproduce the comparison with Pillow and numpy by
loading the committed Before/After PNG pair as RGB, counting pixels with any
differing channel, and taking the maximum channel delta. The exact per-color
pixel counts and shares are in `capture-report.json`.

## Reproduce

Prepare the two pinned product trees on the host (the trees live in the
gitignored `.plan/` directory):

```bash
mkdir -p .plan/plan-1205-tetris-before .plan/plan-1205-tetris-after
git archive 7f7b5f48261f056ba88a036d28245869d42e75e0 | tar -x -C .plan/plan-1205-tetris-before
git archive b094ad8b5ebeda075040e07c5c4894f447e91b05 | tar -x -C .plan/plan-1205-tetris-after
git apply --directory=.plan/plan-1205-tetris-after evidence/plan-1205-tetris/after-product.patch
```

Then run the fixed screenshot container entry from the repository root:

```bash
npm run screenshots:container -- evidence/plan-1205-tetris/capture.mjs
```

The script builds each tree with its own Vite build, serves each with
`vite preview`, captures the same READY scene at both viewports and writes the
PNGs plus `capture-report.json`; any state, eyebrow, overflow, canvas,
palette, PNG-dimension or provenance check failure exits non-zero.
