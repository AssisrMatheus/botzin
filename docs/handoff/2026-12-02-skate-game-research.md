# Shopify skate game research, 2026-12-02

The session read D. Beauchamp's thread on Shopify's BFCM 2026 browser skate game (three.js r187 WebGPU, the same
renderer base as ours), checked it against the game's production code, and wrote the findings as a research note.
Nothing was committed and no code changed.

## For the owner first

- Read the "Candidates for Botzin, in order of fit" table at the end of
  [`shopify-skate-game.md`](../modern-rendering/research/shopify-skate-game.md) and say which, if any, become tasks.
  None is filed yet.

## What landed

- Uncommitted: `docs/modern-rendering/research/shopify-skate-game.md`, with its rows in
  `docs/modern-rendering/research/index.md` and `docs/modern-rendering/references.md`. `doc-links check` passes.

## Still running or uncommitted

- The three files above, and this note with its row in `docs/handoff/index.md`.

## Open, in order

1. Owner picks candidates; each picked one gets a task with an oracle (a structural or library choice gets an ADR).
2. The thread's author promised deeper posts "over the coming weeks"; re-read the thread then and extend the note.

## Notes

- X shows a logged-out reader the whole thread but only some replies (87 reported, few visible). Team replies that
  were hidden are missing from the note.
- X returns 403 to a headless `agent-browser`; a headed session works.
- The evidence is under `work/skate-thread/` (thread text, resource list, downloaded and pretty-printed bundles, one
  frame). The site's file names carry content hashes, so a later download may not match the note's line numbers.
- A second WebGPU page in one `agent-browser` session lost its device once; reopening the session fixed it.
