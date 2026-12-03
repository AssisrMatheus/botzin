// Which asset bundles the match needs before it is created and which may arrive later. Pure, so a test checks a plan
// without a network.

import type { AssetPlan } from '../../engine/scenes/scope.ts';

/**
 * The match's asset plan. Both lanes are empty for every map: the match still fetches each file on its own from the
 * dev server's `/__dev/` routes (asset-bundles.md), so no bundle exists to wait for. The world boot (T-389) and the dev
 * assets index (T-392) make it a function of the resolved map.
 */
// spec: docs/specs/game/scenes/match.md#assets
export const planMatchAssets = (): AssetPlan => ({
  blocking: [],
  prefetch: []
});
