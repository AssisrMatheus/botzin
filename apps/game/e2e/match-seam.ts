// The shape of the match's debug seam (`window.botzin.match` and `.net`), recorded before the match became a scene
// (T-379, risk R2 of the T-370 split plan): every harness and oracle reads through these names, so they must not move
// while the match's body is cut into the scene's modules. A child that adds or renames a seam member changes this list
// in the same commit and says why.

/**
 * The keys of `window.botzin.match`, sorted. T-538 added `footGround`, `simGround`, `groundDrop` and `groundDropTimed`
 * (the foot-ground harness reads them); `mapGeometry` was in the seam before and is recorded here with them. T-552
 * added `pipelineGraph`: the output graph's rebuild count and time, kept out of `pipeline()` so two page loads describe
 * the same pipeline (Classic row 10).
 */
export const MATCH_SEAM_KEYS: readonly string[] = [
  'advance',
  'ambientRead',
  'camera',
  'cameraState',
  'capture',
  'clips',
  'effects',
  'focus',
  'foliage',
  'footGround',
  'frames',
  'groundDrop',
  'groundDropTimed',
  'inspect',
  'interiors',
  'kitFrames',
  'lightning',
  'loadLut',
  'mapGeometry',
  'materialAudit',
  'maxItems',
  'memoryCensus',
  'performance',
  'performanceFrame',
  'performanceGpuCount',
  'pipeline',
  'pipelineGraph',
  'pipelineProbe',
  'placeFootprint',
  'plateName',
  'pose',
  'poseState',
  'precipitation',
  'preset',
  'rebakeState',
  'sceneObjects',
  'sceneTime',
  'screenOf',
  'shadowAtlas',
  'shadowLevers',
  'simGround',
  'snapshot',
  'statics',
  'strike',
  'trajectoryAid',
  'windArrowPose'
];

/** The keys of `window.botzin.net`, sorted. */
export const NET_SEAM_KEYS: readonly string[] = [
  'events',
  'hashes',
  'info',
  'limit',
  'stats',
  'status'
];

/** What differs between a seam's keys and the recorded list, as text; empty when they are equal. */
export const seamDifference = (
  recorded: readonly string[],
  found: readonly string[]
): string => {
  const missing = recorded.filter((key) => !found.includes(key));
  const extra = found.filter((key) => !recorded.includes(key));

  return [
    ...(missing.length === 0 ? [] : [`missing ${missing.join(', ')}`]),
    ...(extra.length === 0 ? [] : [`not recorded ${extra.join(', ')}`])
  ].join('; ');
};
