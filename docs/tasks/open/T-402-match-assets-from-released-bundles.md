# T-402: The match loads its assets from released bundles on the CDN

- **Goal:** G5
- **Agent:** re-analyst; validator: re-architect
- **Oracle:** a release build of the client, served by `tooling/release serve` from `work/cdn` with no dev server,
  plays `?match` to tick N on the real GPU with the assets version it pins (no request to `/__dev/`), through
  `run-record`; Classic 10/10 on the dev build with no re-bless; `--mode restart --reload --strict` PASS
- **Attempts:** 0/3
- **Depends on:** T-401 (GPU cache keyed by content hash), T-364 (asset runtime), T-363 (bundles)

## Objective

The match reads every renderer, audio and HUD file through the asset scope from the released bundles its assets
version names, so a production page plays a match from the CDN.

## Done when

- [ ] `scenes/match/plan-assets.ts` returns the blocking and deferred bundles of the resolved map; every `/__dev/` URL in
      `scenes/match/` and `render-kit/world/` goes through the asset scope (the dev server keeps serving the same files)
- [ ] A production build plays a match from the local CDN (oracle); the Q17 boot stop remains for a host with no
      released assets
- [ ] asset-loading.md, asset-bundles.md and the match scene spec say so, with `## Covers`
- [ ] From T-424 (validator, 2026-11-20): on a production build's match, every HUD icon and the Score and RoundTimer
      digits draw from the released `ui/atlases` bundle, with no `/__dev/` request (T-424 proved the bundle loads on a
      production page and the glyph rows in stories; the HUD mounts only during a match, which needs this task)
- [ ] From T-427 (validator, 2026-11-20): the match's renderer, audio, terrain and GUI-font reads move from their
      `/__dev/` routes to the assets base (`PUBLIC_BOTZIN_ASSETS_BASE`, the app's `public/assets/` folder, ADR 0043),
      and the boot check's `/__dev/assets/dev/index.json` and the pushed `<assets base>/dev/index.json` become one
      `dev` index; a real CDN origin needs CORS headers (measured with a second local server)

## Notes / evidence

- Filed by the orchestrator, session 9 (2026-11-19), when closing T-360: T-360's Oracle line asks for "the match loads
  and plays from the local CDN (`work/cdn/`) with released versions, not `dev`". The released sim does
  (`e2e/versions.ts` case 13, PASS on `195b13d-621d61a1fa6992ea`), but every asset the match draws or plays still comes
  from the dev server's `/__dev/` routes (`plan-assets.ts` returns empty lanes; `scenes/match/driver.ts`,
  `singlecannon-effects.ts`, `hud.ts`, `audio.ts`, `render-kit/world/environment.ts`), so a production host stops at
  boot (owner answer Q17, T-370). Released bundles with per-file sha256 exist under `work/cdn/assets/<version>/`.
- **Reference (owner, 2026-11-19):** read how `../odinlite-game` loads its assets from a CDN, the CDN it is hosted on
  (`ssh server:~/dev/rag-assets`) and that CDN's nginx (`ssh server:~/dev/docker`) before designing the loader and the
  serving headers. Read-only references: copy no code; cite what you take as a pattern.
- Outside the session-9 job; recorded in `docs/research/open-questions.md`.

## Questions

## Attempt log
