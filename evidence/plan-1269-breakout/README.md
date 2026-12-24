# Issue #1269 — Breakout difficulty Before / After evidence

Before/After visual evidence for the Breakout three-tier difficulty selector.
The Before build is the pre-feature main baseline; the After build is the
main squash merge commit `0a16bbd5` (#1283) that adds the selector, local
preference, challenge tier and engine reconfiguration.

## Pinned revisions

| Phase | Commit | Product tree sha256 | Files |
| --- | --- | --- | --- |
| Before (main) | `3b556a49ab49dde302585df575a463c64077b802` | `5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f` | 151 |
| After (main) | `0a16bbd500952b7f8d4ae7c7cca8f2716a0dd41f` | `d7ebc62a3b4f0a4a34abb8f5a734313f31fc2d872b019f13d819051e182eca99` | 156 |

Both commits are checked against the pinned product-tree digest and
phase-specific source markers before building: Before has no
`src/games/breakout/difficulty.ts` and no difficulty selector in the view;
After has the difficulty table, the selector contract, the preference wiring,
`applyBreakoutDifficulty` and `BreakoutEngine.setConfig`.

## Scenario

- Route (READY overlay, initial state): `#/games/breakout?debug=1&seed=135`
- State: READY overlay (`击碎整面砖墙`), normal difficulty, 3 lives, zero
  score, initial board; the fixed debug seed keeps the opening board
  byte-identical between phases.
- Theme: dark, reduced motion, locale `zh-CN`, timezone `UTC`.
- Viewports: `1440x1000` and `320x640`, DPR 1, viewport screenshots.
- Desktop captures stay at `scrollY = 0`. The `320x640` captures scroll the
  breakout side panel to the top (`scrollY = 745` in both phases) so the After
  difficulty selector is inside the viewport while Before shows that panel
  without a selector.
- Fixed capture container: Playwright `v1.64.1-noble` on `linux/amd64`,
  Chromium `156.0.8078.80`, recorded in `capture-report.json`.

## Before / After

### Breakout — desktop 1440×1000

Before (`3b556a49`):

![Breakout before desktop 1440x1000](before-breakout-difficulty-1440x1000.png)

After (`0a16bbd5`):

![Breakout after desktop 1440x1000](after-breakout-difficulty-1440x1000.png)

### Breakout — phone 320×640

Before (`3b556a49`):

![Breakout before 320x640](before-breakout-difficulty-320x640.png)

After (`0a16bbd5`):

![Breakout after 320x640](after-breakout-difficulty-320x640.png)

## Captures

All four captures passed the capture script's READY-state, selector,
touch-target, no-overflow, PNG-dimension and console-error checks. The two
After captures render the selector with `简单 / 普通 / 困难`, normal pressed,
one `aria-pressed="true"` and 44px button heights; the two Before captures
render no selector. Both phases report zero horizontal overflow.

| Phase | Viewport | File | PNG sha256 |
| --- | --- | --- | --- |
| Before | 1440x1000 | [`before-breakout-difficulty-1440x1000.png`](before-breakout-difficulty-1440x1000.png) | `f8387b1374f0711526d3816f252f210f1f2bb42f9e1f33e400130a92dd6874a5` |
| Before | 320x640 | [`before-breakout-difficulty-320x640.png`](before-breakout-difficulty-320x640.png) | `79de86d38a209f94a24c3ddf5a7cf892e48d4bacbc8b61c11365c409200e07cc` |
| After | 1440x1000 | [`after-breakout-difficulty-1440x1000.png`](after-breakout-difficulty-1440x1000.png) | `d908729a143dc1721f4f71ab83e8358b4d9346bde4b51cd148a58e52aa69c56a` |
| After | 320x640 | [`after-breakout-difficulty-320x640.png`](after-breakout-difficulty-320x640.png) | `eb8845476cbbe6700f1c875733a260bc52b238a780b3419f3f5aae2e1125f641` |

## Reproduce

Prepare the two pinned product trees on the host (the trees live in the
gitignored `.plan/` directory):

```bash
mkdir -p .plan/plan-1269-breakout-before .plan/plan-1269-breakout-after
git archive 3b556a49ab49dde302585df575a463c64077b802 | tar -x -C .plan/plan-1269-breakout-before
git archive 0a16bbd500952b7f8d4ae7c7cca8f2716a0dd41f | tar -x -C .plan/plan-1269-breakout-after
```

Then run the fixed screenshot container entry from the repository root:

```bash
npm run screenshots:container -- evidence/plan-1269-breakout/capture.mjs
```

The script builds each tree with its own Vite build plus PWA generation, serves
each build on its own local preview port, captures Breakout at both viewports
per phase, and rewrites `capture-report.json`. It fails closed on a stale tree,
a digest or source-marker mismatch, a missing selector or label, an unexpected
press state, a button below 44px, a selector outside the viewport, horizontal
overflow, a console/page error, or a non-READY state.
