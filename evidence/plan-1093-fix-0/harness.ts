/**
 * Mount the production ghost-link action in its failure state for evidence.
 *
 * The settlement view does not call `createGhostLinkAction` yet, so this page
 * supplies the real `.zhen-sha-overlay-actions` group and lets the production
 * action append itself exactly as a later view will. The run fails contract
 * validation (`seed` is not a safe integer), which is one of the two stable
 * failure codes the action renders.
 */
import '../../src/styles/app.css';
import '../../src/games/zhen-sha/zhen-sha.css';
import { createGhostLinkAction } from '../../src/games/ghost-link-action';
import type { GhostRun } from '../../src/share/ghost-contract';

/** A recording the contract rejects: the seed must be a safe integer. */
const INVALID_RUN = {
  version: 1,
  seed: 1.5,
  firstTelegraphTicks: 180,
  inputs: [
    { action: 'block', tick: 180 },
    { action: 'block', tick: 180 },
  ],
  result: { status: 'lost', elapsedMs: 0, perfects: 0 },
} as unknown as GhostRun;

const actions = document.querySelector('[data-testid="evidence-actions"]');
if (!(actions instanceof HTMLElement)) {
  throw new Error('evidence harness: missing action group');
}

const action = createGhostLinkAction(INVALID_RUN, {
  clipboard: null,
  document,
  baseUrl: `${window.location.origin}/index.html`,
});
actions.append(action.element);

document.body.dataset.evidenceReady = 'true';
