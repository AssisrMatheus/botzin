# T-499 Classic multiplayer teams

## Objective

Support the original room capacity, team admission, per-player bot count, turn order and spawn selection across the Classic browser, encrypted transports and rollback simulation.

## Oracle

Three people can share a room. An unbalanced room cannot start. Four versus four and five versus five yield distinct seats and one shared match with one or two bots per human. A transient connection loss or tab takeover preserves the seat and confirmed inputs. An explicit departure removes only the departing player's bots and the remaining team members keep playing. The full roster can return for a fresh round.

## Attempt log

- Inspected the original lobby, match setup and departure scripts. The secure build requires equal teams and the room admits ten players. Existing simulation rules already distribute the chosen bot count per connected client and pick spawn points from the selected map.
- Extended the Classic directory, seat assignment and group key distribution. Independent review of the larger-room setup and spawn parity passed 86 focused tests and identified issues with cross-release admission, kick targeting, initial host team and settings after host promotion.
- Eight independent browsers passed WebRTC and encrypted-relay play, reload, offline recovery and deliberate departure on a sealed build. Ten independent simulations on the public staging relay agreed on a single state hash and nine continued after an exit. Workspace lint, formatting, typechecking and tests passed. A follow-up covers an exit requested immediately after a crash restores an older checkpoint.
- An Escape request during restoration now survives a second reload. Regression tests check that a stale departure cannot roll back confirmed input. All ten clients on the public relay restored independent checkpoints before continuing to the same hash.
- Eight real browsers on release `2026-11-25-0.16.1` verified that Escape and the reconnect notice are available before the first simulation frame. A second reload retained the exit while a peer was absent. Once it returned, seven clients agreed for 90 more ticks with fourteen bots.
