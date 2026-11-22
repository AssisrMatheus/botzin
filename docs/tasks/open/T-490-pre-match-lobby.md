# T-490 Pre-match lobby

- **Goal:** G1 and G4
- **Agent:** main loop with independent implementation worktrees and validation
- **Oracle:** Open the localized site with background assets delayed. Use the menu with mouse and keyboard. Connect independent clients, form parties, change loadouts, veto maps, queue and cancel, then start a public and a private match. Verify that every participant controls its assigned bot on its assigned team in 1x1, 2x2 and 3x3. Check stories, settings persistence, disposal and repository suites.
- **Attempts:** 1/3

## Objective

Make the pre-match lobby the first interactive screen. Keep replay links, direct matches and engine diagnostics reachable.

## Done when

- [x] A stable camera on a randomly chosen map frames the whole animated party. The optional canvas never gates menu input.
- [x] Each Solid view has a controlled interface, a story, localized copy and visible keyboard focus.
- [ ] Presence, invitations, customization, multiple queue choices, vetoes, private codes, cancellation and disconnects work across independent clients.
- [ ] The match receives the agreed roster, map and teams. Lobby cosmetics stay in the lobby.
- [x] Graphics and volume settings affect the running application and survive a reload.
- [ ] Independent review and repository checks cover the integrated tree.

## Attempt log

- 2026-11-21. Split Solid presentation, WebGPU staging and lobby service into isolated worktrees. The integration worktree starts from the published playable roster and owns page entry, preferences, match bootstrap and verification. The existing rollback session requires exactly two clients.

- Integrated the renderer, directory, preferences and Solid views. Verified the bilingual static landing, a private two-browser match and 2–6-peer rollback in native tests. The independent multiplayer and repository gates are recorded in the integration handoff.
