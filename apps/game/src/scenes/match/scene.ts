// The match scene's module. It exports the two hooks that exist so far, `resolve` and `planAssets`; `create` and the
// registered `scene` definition follow when the match runs through the scene manager (T-379). Until then
// `renderer/match-engine.ts` calls `resolve` itself and builds the match from its data.

export { planMatchAssets as planAssets } from './plan-assets.ts';
export {
  MatchInputError,
  planMatchTransport,
  resolveMatch as resolve,
  type MatchCapabilities,
  type MatchData
} from './resolve.ts';
