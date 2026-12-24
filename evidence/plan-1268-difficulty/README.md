# Issue #1268 — Snake / 2048 difficulty Before / After evidence

Before/After visual evidence for the three-tier difficulty selectors in Snake
and 2048. The Before build is the pre-feature main baseline; the After build is
the branch commit that adds Snake's tiers on top of main's 2048 tiers.

## Pinned revisions

| Phase | Commit | Product tree sha256 | Files |
| --- | --- | --- | --- |
| Before (main) | `3b556a49ab49dde302585df575a463c64077b802` | `5b157770e4facf3f519b5836ed3ac1f03530c0949800ca0c8c0cd53f50591b5f` | 151 |
| After (main squash) | `65f6c0117955b36accf62132076aabb1d0004645` | `0f85cd18c0516239643186c4ef1e0f11f63844b66e6de1e324af975548d86a14` | 156 |

Historical PR branch commit `3e1a653e8d4ce80a14db7c348ef771db841ef254`
(`3e1a653e`) has the same product tree and digest as the main-reachable squash
commit `65f6c011`; `3e1a653e` remains only as a historical provenance note and
is not a reproduction pin. Both commits are checked against the pinned
product-tree digest and phase-specific source markers before building: Before has no
`src/games/{snake,2048}/difficulty.ts` and no difficulty selector in either
view; After has both difficulty tables, the selector contract and the
preference wiring.

## Scenario

- Routes (READY overlay, initial state):
  - Snake: `#/games/snake?debug=1&food=11,10`
  - 2048: `#/games/2048?debug=1&seed=135`
- State: READY overlay (`吃掉果实，别撞墙` / `合并出 2048`), normal difficulty,
  zero score, initial board; the fixed debug seed keeps the opening board
  byte-identical between phases.
- Theme: dark, reduced motion, locale `zh-CN`, timezone `UTC`.
- Viewports: `1440x1000` and `320x640`, DPR 1, viewport screenshots.
- Desktop captures stay at `scrollY = 0`. The `320x640` captures scroll each
  game's side panel to the top (the same panel exists in both phases) so the
  After difficulty selector is inside the viewport while Before shows that
  panel without a selector.
- Fixed capture container: Playwright `v1.64.1-noble` on `linux/amd64`,
  Chromium `156.0.8078.80`, recorded in `capture-report.json`.

## Before / After

### Snake — desktop 1440×1000

Before (`3b556a49`):

![Snake before desktop 1440x1000](before-snake-difficulty-1440x1000.png)

After (`65f6c011`):

![Snake after desktop 1440x1000](after-snake-difficulty-1440x1000.png)

### Snake — phone 320×640

Before (`3b556a49`):

![Snake before 320x640](before-snake-difficulty-320x640.png)

After (`65f6c011`):

![Snake after 320x640](after-snake-difficulty-320x640.png)

### 2048 — desktop 1440×1000

Before (`3b556a49`):

![2048 before desktop 1440x1000](before-2048-difficulty-1440x1000.png)

After (`65f6c011`):

![2048 after desktop 1440x1000](after-2048-difficulty-1440x1000.png)

### 2048 — phone 320×640

Before (`3b556a49`):

![2048 before 320x640](before-2048-difficulty-320x640.png)

After (`65f6c011`):

![2048 after 320x640](after-2048-difficulty-320x640.png)

## Captures

All eight captures passed the capture script's READY-state, selector,
touch-target, no-overflow, PNG-dimension and console-error checks. The four
After captures render the selector with `简单 / 普通 / 困难`, normal pressed,
one `aria-pressed="true"` and 44px button heights; the four Before captures
render no selector. Both phases report zero horizontal overflow.

| Phase | Game | Viewport | File | PNG sha256 |
| --- | --- | --- | --- | --- |
| Before | snake | 1440x1000 | [`before-snake-difficulty-1440x1000.png`](before-snake-difficulty-1440x1000.png) | `24b8b617b0717693f4230f960c37378cd049306f9afe57ff44a5dbd3294f1773` |
| Before | snake | 320x640 | [`before-snake-difficulty-320x640.png`](before-snake-difficulty-320x640.png) | `e9b7257e7e79edbc9b4ea33ab44c0b171c7791531435252278ed360e28326f86` |
| Before | 2048 | 1440x1000 | [`before-2048-difficulty-1440x1000.png`](before-2048-difficulty-1440x1000.png) | `a1c0ac7724697e5cbf1c3a07d91a3c3788d05de0c9fcd191e3daec5a595a98d9` |
| Before | 2048 | 320x640 | [`before-2048-difficulty-320x640.png`](before-2048-difficulty-320x640.png) | `cde738883ae77e6a7cc061e5505edd935a97c9786fa3253c3a68f38b632b5481` |
| After | snake | 1440x1000 | [`after-snake-difficulty-1440x1000.png`](after-snake-difficulty-1440x1000.png) | `0e4d83c5453a2636ba231a6019dfb34104c5e73f524b0ddd26e25748adf48f76` |
| After | snake | 320x640 | [`after-snake-difficulty-320x640.png`](after-snake-difficulty-320x640.png) | `b2fa7da84878a0cacc7f362fa478720ee6a916e2a257c46a592adacb6a72d3cd` |
| After | 2048 | 1440x1000 | [`after-2048-difficulty-1440x1000.png`](after-2048-difficulty-1440x1000.png) | `004bdafbd0a3578dff65268e4a9fefaa7c23eb26ede5195499b669b00b380c34` |
| After | 2048 | 320x640 | [`after-2048-difficulty-320x640.png`](after-2048-difficulty-320x640.png) | `747c9fb5848a66f21a7327d4410cf719a349fa76bc9cd3b00bc5417e0f7e2164` |

## Reproduce

Prepare the two pinned product trees on the host (the trees live in the
gitignored `.plan/` directory):

```bash
mkdir -p .plan/plan-1268-difficulty-before .plan/plan-1268-difficulty-after
git archive 3b556a49ab49dde302585df575a463c64077b802 | tar -x -C .plan/plan-1268-difficulty-before
git archive 65f6c0117955b36accf62132076aabb1d0004645 | tar -x -C .plan/plan-1268-difficulty-after
```

Then run the fixed screenshot container entry from the repository root:

```bash
npm run screenshots:container -- evidence/plan-1268-difficulty/capture.mjs
```

The script builds each tree with its own Vite build plus PWA generation, serves
each build on its own local preview port, captures both games at both viewports
per phase, and rewrites `capture-report.json`. It fails closed on a stale tree,
a digest or source-marker mismatch, a missing selector or label, an unexpected
press state, a button below 44px, a selector outside the viewport, horizontal
overflow, a console/page error, or a non-READY state.
