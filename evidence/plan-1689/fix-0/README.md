# Plan 1689 / PR 1731 fix: Minesweeper keyboard help Before / After

This directory records the real-browser Before / After comparison for the
visible keyboard help legends added to the three Minesweeper side panels
(操作 / 难度 / 成绩) by PR #1731 and its review fixes.

## Revisions

| Phase | Revision | `src/games/minesweeper/view.ts` sha256 |
| --- | --- | --- |
| Before | `9bcfbf1916a28e2afd55639eaa17fafe4d4e2d25` (`main`) | `07bb6af9283d7544093969dc3c6bde434b977810ec568984ad02f67f0b2d0eca` |
| After | main baseline `9bcfbf1916a28e2afd55639eaa17fafe4d4e2d25` (`9bcfbf19`) + [`after-product.patch`](./after-product.patch) (sha256 `2bb663b336fa33079a4621bbf0f66d1ca55e1d6aba1f698f8bfa5b24923579eb`) | `b686a23f8ca8380fedd964630bfc080b0c9df3c21d06ef7e6fc9d334e00773de` |

The After patch reconstructs historical PR branch commit
`2db2d81003485309b13d14920923b3ec7a66e2c5` (`2db2d810`), which contains the three
review fixes: native `<button>` activation is preserved for Enter/Space (no
synthetic cell click), repeated owned keys are still `preventDefault()`-ed, and
the first reveal announces both 「游戏开始」 and the revealed cell label. That
historical commit is provenance only and does not appear in reproduction
commands.

## Scene and environment

Both captures use the same deterministic ready scene and settings:

- URL: `#/games/minesweeper?debug=1&mines=0%2C0%3B0%2C1%3B0%2C2%3B1%2C0%3B1%2C1%3B1%2C2%3B2%2C0%3B2%2C1%3B2%2C2%3B0%2C3`
- State: ready （状态「待开始」）, full-page screenshot
- Theme: dark; reduced motion; locale `zh-CN`; timezone `UTC`
- Engine: Chromium 156.0.8078.80 in the pinned Playwright container
- Desktop: 1440×1000, DPR 1 → PNG 1440×1529 (Before) / 1440×2104 (After)
- Touch mobile: Pixel 7 viewport 412×839, DPR 2.625 → PNG 1082×5523 (Before) / 1082×6880 (After)

Before page has zero keyboard-help legends; After page has all three legends,
each visible and rendering the shared `↑ ↓ ← →`, `Enter`, `空格` and `F`
shortcut contract from `src/share/keyboard-controls.ts`. Both pages have no
horizontal overflow and no console/page errors.

## Files

- `before-minesweeper-keyboard-help-desktop-1440x1000.png`
- `after-minesweeper-keyboard-help-desktop-1440x1000.png`
- `before-minesweeper-keyboard-help-mobile-pixel7.png`
- `after-minesweeper-keyboard-help-mobile-pixel7.png`
- `capture-report.json` — SHA-256, PNG dimensions, DOM state and assertions
- `capture.mjs` — reproducible capture script
- `after-product.patch` — zero-context patch rebuilding the After product tree
  from main baseline `9bcfbf19`

## Reproduce

Prepare the two archive trees on the host (the container does not see `.git`):

```bash
mkdir -p .plan/plan-1689-fix-0-before .plan/plan-1689-fix-0-after
git archive 9bcfbf1916a28e2afd55639eaa17fafe4d4e2d25 | tar -x -C .plan/plan-1689-fix-0-before
git archive 9bcfbf1916a28e2afd55639eaa17fafe4d4e2d25 | tar -x -C .plan/plan-1689-fix-0-after
git apply --unidiff-zero --directory=.plan/plan-1689-fix-0-after evidence/plan-1689/fix-0/after-product.patch
```

Then run through the repository container entry:

```bash
npm run screenshots:container -- evidence/plan-1689/fix-0/capture.mjs
```

The script verifies both archive trees by the pinned `view.ts` SHA-256, builds
each tree (`vite build` + `scripts/generate-pwa.mjs`), previews both, captures
the same states, and refuses to publish if the Before/After assertions drift.
