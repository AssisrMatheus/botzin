# Classic team matches

Task T-499 extends the public Classic room flow to ten human seats. The original secure lobby assigns the smaller team, picks a random team on a tie, caps teams at five and checks both populations before launch. Three connected players wait for a fourth. Eight can start four against four. Sources are `base/server/gamelobby.cs:29–30,67–68,191–200,303–340` and `base/client/ui/creategameDlg.gui:159`.

Each player controls one or two copies of their selected bot. Teams shuffle independently, then alternate in the turn order. The simulation draws the side swap once and spawns each player’s bots at map spawn points using the existing scoring and fallback rules. The Rust setup tests cover three, eight and ten clients with one or two bots. The browser WASM test checks the full ten-player scoreboard and all twenty bot nameplates. Sources are `base/server/game.cs:437–456,508–538,1062–1163`.

A room’s slot order stays fixed for a launch. The host wraps a fresh round secret separately for every player. Restoring a browser profile recovers that same secret and slot. The directory stores a voluntarily departing player’s encrypted final input packet so players who temporarily lose contact can recover it. Older two-seat releases keep their room and key formats.

The independent setup and directory review identified four fixes covering stale kick targets, cross-release membership, host assignment and settings after host promotion. See [the Classic directory spec](../specs/networking/classic-directory.md) and [original lobby research](../research/original-lobby-flow.md).

Eight independent Chromium profiles on the RTX adapter passed the Classic menu cycle against a sealed build on local workerd using both WebRTC and the encrypted relay. Sixteen bot health rows became fourteen after one player left and the seven remaining players advanced ninety more confirmed ticks. The runs covered room admission with three players, readiness, refresh, temporary disconnection, chat and the sandbox. The public staging relay also carried ten independent WASM clients through tick 96 and nine through tick 180 with matching hashes. Run records and staging logs are under `work/teams/`.

An Escape request made during recovery persists across another reload. The page waits for all remaining seats to share their input history before publishing the departing player's final tick. The shell displays results after the departure is ready. A directory acknowledgement clears the saved request. If a needed peer stays offline, the recovering player keeps waiting for that peer.

On the public staging release `2026-11-25-0.4.0`, ten independent WASM clients joined the same encrypted relay, agreed at tick 96, restored all ten independent checkpoints to a matching hash, and the remaining nine agreed at tick 180 after an explicit exit.

Release `2026-11-25-0.16.1` passed the full eight-browser WebRTC test on local workerd. A restored Classic match mounts the Escape listener and reconnect notice before the first simulation frame. The test reloaded the exiting seat twice while a different seat was absent, observed the directory acknowledge its eventual departure, and checked the surviving seven clients and fourteen bots.
