# Issue #1207 t2 — Canvas 2D engine identity and copy evidence

Before/After visual evidence for switching the 2D engine identity and visible
copy from Phaser to the self-built Canvas 2D runtime: the `GameEngine` union,
the five 2D game registrations, the lobby card label, the shell footer, the
about page feature copy and the four 2D game eyebrows. No layout, palette or
DOM game was changed; the Three.js 3D reservation stays in place.

## Pinned revisions

| Phase | Commit | Product tree sha256 | Files |
| --- | --- | --- | --- |
| Before (main, Phaser copy) | `2bd16a4c368359e495341df91aac631a1ffec1f6` | `b80cc8c2bb2fa4ec3cdce89d694f6fd55eb8b86523955ef44a81c385f876926a` | 151 |
| After (main baseline + patch, Canvas 2D copy) | `2bd16a4c368359e495341df91aac631a1ffec1f6` + [`after-product.patch`](./after-product.patch) | `6bf35dc469ae0f8c376ff88be3e99a6eee1c9de90c38f708163f7de9f82e7ff2` | 151 |

Historical PR #1240 branch commit `8f45d28046bab03dc88670dd8683d0d7c29ae563`
(`8f45d280`) is not an ancestor of main and is not transferred by a plain
clone. Main commit `e509642b` differs from its product tree only by the later
Phaser dependency removal, so per Issue #1908 After is rebuilt from
main-reachable baseline `2bd16a4c` plus the in-repo `after-product.patch`
(sha256 `49cc5622583ea1567d3345c35569673de065e95d623d7cfa220669e3f0107f46`), which restores the exact historical product tree and
digest; `8f45d280` remains only as historical provenance and is not a
reproduction pin. The patch contains the production, test and documentation
changes; the captured evidence is stored separately under
`evidence/plan-1207-t2/`. Both
commits are checked against the pinned product-tree digest and
phase-specific source markers before building. The Before tree still registers
the five 2D games as `'phaser'`, shows `Phaser 4` in the lobby cards, and uses
Phaser wording in the footer and about page; the After tree registers
`'canvas2d'`, shows `Canvas 2D` in the cards, and describes the self-built
Canvas 2D runtime in the shell and about copy.

## Scenario

- Routes: `#/` (lobby game-card engine labels, shell header and footer) and
  `#/about` (about page feature copy, shell header and footer)
- Theme: dark, reduced motion, locale `zh-CN`, timezone `UTC`, fixed clock
  `2026-12-12T12:00:00Z`
- Viewports: `1440x1000` and `320x640`, DPR 1, full-page screenshots at
  `scrollY = 0`
- Fixed capture container: Playwright `v1.64.1-noble` on `linux/amd64` with
  Chromium `156.0.8078.80` (container environment recorded in
  `capture-report.json`)

## Captures

All eight captures passed the capture script's label, footer, about-copy,
header, overflow, viewport, console-error, PNG-dimension and file-size checks.
The same scenario, theme and viewport pair is used for Before and After.

| Phase | Scene | Viewport | File | PNG sha256 |
| --- | --- | --- | --- | --- |
| Before | lobby | 1440x1000 | [`before-hub-1440x1000.png`](before-hub-1440x1000.png) | `fd72591e5be47dbfc5bd00ce0ade0cea35f17edbfb92ffe88f951a58946d6789` |
| Before | lobby | 320x640 | [`before-hub-320x640.png`](before-hub-320x640.png) | `670994c68f34923b4ba38971552f3b1f9c27411874df13413bdc059a8e87c779` |
| Before | about | 1440x1000 | [`before-about-1440x1000.png`](before-about-1440x1000.png) | `bf3e952e02ccd13428d1a311e8e6bfb5fa5fb98ab34133d03d2feaf2d694cbad` |
| Before | about | 320x640 | [`before-about-320x640.png`](before-about-320x640.png) | `191910140830d966faf9788772b77ef1e9bfd927a86358acb73484328e27ad61` |
| After | lobby | 1440x1000 | [`after-hub-1440x1000.png`](after-hub-1440x1000.png) | `6a6a03cddca89c1ed53d19abfee9cc3dd4a189698ea014d96d3568754b7bc591` |
| After | lobby | 320x640 | [`after-hub-320x640.png`](after-hub-320x640.png) | `f944981209671864a16c673064826eba3e1f1154280aff066c42da3352f82111` |
| After | about | 1440x1000 | [`after-about-1440x1000.png`](after-about-1440x1000.png) | `d46780a2be2e7712e2a4cfe05a2700fb6ba1b20989690dc439a509ab69c9ba71` |
| After | about | 320x640 | [`after-about-320x640.png`](after-about-320x640.png) | `1085ca0901456cf8ae8466e5947bf03168822de4b18a1772feb0fd66656a4e09` |

Visible comparison:

- Lobby cards: the 2048, blank canvas, Breakout, Snake and Tetris cards read
  `Phaser 4` Before and `Canvas 2D` After; the Minesweeper and Zhen Sha cards
  stay `DOM / Canvas` in both phases.
- Shell footer: `Vite 8 · TypeScript 7 · Phaser 4` Before, and
  `Vite 8 · TypeScript 7 · Canvas 2D` After, on both routes.
- About page: feature 01 describes the Phaser update loop / Scene lifecycle
  Before and the self-built Canvas 2D runtime After; feature 06 names the
  Canvas 2D runtime or native DOM After, keeping the Three.js 3D reservation.
- The header and the DOM game cards are unchanged. Both phases report zero
  horizontal overflow and no console or page errors. The page heights differ
  slightly where the new copy wraps in the footer / about card
  (`1440x1000` lobby `2401` both; about `2432` → `2454`; `320x640` lobby
  `4714` → `4745`; about `3310` → `3341`), with no layout redesign.

## Reproduce

Prepare the two pinned product trees on the host (the trees live in the
gitignored `.plan/` directory):

```bash
mkdir -p .plan/plan-1207-t2-before .plan/plan-1207-t2-after
git archive 2bd16a4c368359e495341df91aac631a1ffec1f6 | tar -x -C .plan/plan-1207-t2-before
git archive 2bd16a4c368359e495341df91aac631a1ffec1f6 | tar -x -C .plan/plan-1207-t2-after
git apply --directory=.plan/plan-1207-t2-after evidence/plan-1207-t2/after-product.patch
npm run deps:worktree
```

The last command links this worktree's `node_modules` through the shared cache
required by `AGENTS.md`. Then run the fixed screenshot container entry from the
repository root:

```bash
npm run screenshots:container -- evidence/plan-1207-t2/capture.mjs
```

The script builds each tree with its own Vite build plus PWA generation, serves
each build on its own local preview port, captures both routes and viewports per
phase, and rewrites `capture-report.json`. It fails closed on a stale tree, a
digest or source-marker mismatch, wrong labels or copy, a console error, an
unexpected viewport, horizontal overflow, or an out-of-range PNG.
