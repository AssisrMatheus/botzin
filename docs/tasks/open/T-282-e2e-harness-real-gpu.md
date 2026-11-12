# T-282: The e2e harness renders on the real GPU

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when `apps/game/e2e/browser.ts` launches agent-browser headed on the real display with the AGENTS.md
  "Jobs" GPU flags (`--mute-audio`, `--enable-unsafe-webgpu`, `--ozone-platform=wayland`, `--enable-features=Vulkan`,
  `--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding`,
  `--disable-background-timer-throttling`), never `--native`, and every run records its adapter; the adapter reported by
  `requestAdapter()` is the RTX 3070 (not `swiftshader`); three browser jobs run side by side at full frame rate while
  covered by other windows; Classic passes on goldens re-blessed on that adapter, kept apart from the SwiftShader
  goldens (the owner approves the re-bless); SwiftShader stays selectable by a flag and is recorded as the adapter when
  used.
- **Attempts:** 0/3
- **Depends on:** T-268 (parallel browser runs), T-281 (cleanup on every exit path)

## Objective

The e2e harness still launches SwiftShader; real-GPU headed sessions already work on this host (2026-11-12: three stacked
windows each at 160 fps, `work/fps-test/result3.log`). Move the harness onto the real GPU (AGENTS.md "Jobs", "GPU").

## Done when

- [ ] Harness launches headed on the real GPU with the AGENTS.md flags; adapter recorded per run
- [ ] Three side-by-side covered runs at full frame rate
- [ ] Per-adapter goldens; Classic passes on the real-GPU set (owner approves the re-bless)
- [ ] SwiftShader fallback by flag, recorded

## Notes / evidence

- Source of the oracle: `docs/architecture/orchestrator-prompt.md`, "Before the first session with this prompt".
- Goldens are per adapter: compare a frame only with a golden blessed on the same adapter (AGENTS.md "Jobs").

## Questions

## Attempt log
