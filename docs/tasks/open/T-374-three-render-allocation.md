# T-374: Cut the per-frame allocation three.js makes inside our render calls, without a rewrite

- **Goal:** G1
- **Agent:** re-analyst (re-architect validator)
- **Oracle:** PASS when all of these hold, on the real GPU, through `tooling/run-record`:
  1. The allocation gate's engine bytes (`ok RECURRING engine` entries, `bun run e2e/run.ts --mode dev --only allocation`
     from `apps/game`) fall from the baseline in `work/t-360/alloc/report.md` (about 58 KB/frame real clock, 42 KB
     manual) by every item below that lands, each measured on its own as a before and after pair, and no port-code site
     is added.
  2. Classic 10/10 with no re-bless, `test:e2e` (match mode) and MVP pass; frames unchanged.
- **Attempts:** 0/3
- **Depends on:** T-368

## Objective

The renderer triggers as little three.js per-frame allocation as it can without forking three.js or rewriting the
pipeline (owner, 2026-11-17: "try to avoid it without a big rewrite or workaround").

## Done when

- [ ] E2: three.js upgraded to r187 (PR #35120, "Bindings: avoid cache key allocations in `_update()`"), the AGENTS.md
      reference tag and `apps/game/package.json` moved with it, or a `pnpm patch` of that commit until the upgrade
- [ ] E1: the three overlays (radar, wind arrow, nameplates) re-render their scenes only when their input changed
      (`radar.ts:607` already computes `changed`), and, if the measurement says it pays, composite their targets as TSL
      samples in `render-kit/stack/features/output.ts` instead of six extra `renderer.render()` calls
- [ ] E5: the projected shadows render a slot only when it changed
- [ ] E3, measured first: a `BundleGroup` for the static world (statics, interiors), or merged draws per material, only
      if the frames stay equal and the change is small; otherwise recorded as not taken, with the numbers
- [ ] Each item's before and after engine bytes recorded in the Attempt log

## Notes / evidence

- Source: `work/t-360/alloc/report.md` (a) and (c) E1-E5; engine leaves `work/t-360/alloc/engine-real-cur1.txt`.
- Why three.js allocates per frame (r186 WebGPU renderer): each `renderer.render()` recomputes a per-scene cache key
  (`NodeManager`, `lightsNode.getCacheKey(true)`, walking the node graph with a new `Set`, arrays and
  `Object.getOwnPropertyNames` in `Node._getChildren`), builds a render pass descriptor in `beginRender`, and
  `Bindings._update` builds a cache-key string per binding per object per frame; the render list's sort uses work
  arrays. The node system finds out whether anything changed by recomputing string keys instead of tracking dirty
  flags, which is simple and correct for any scene but allocates. Upstream has started removing it (PR #35120 in r187).
- E4 (drawing the additive particles in the main pass) supersedes ADR 0022 and is not in this task.
- Owner, 2026-11-17 (Q-T360-engine): the gate keeps waiving three.js internals for now; reduce them where it is cheap.

- **Owner, 2026-11-17:** do the r187 upgrade and the overlays now. The orchestrator's plan: the upgrade first (it touches
  every render; Classic must show no frame change), then the overlays drawn into their own targets, composited in the
  output stage as texture samples and re-rendered only when their inputs change (change tracking is a few dozen
  number compares in a preallocated array; a skipped render saves ~4 KB and a render pass; savings come from frames
  where the camera is still).

## Questions

## Attempt log
