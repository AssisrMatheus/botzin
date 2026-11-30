# Game specs

> **Status:** Built

| Page                                           | Covers                                                                                                                                 |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| [Classic menu](classic-menu.md)                | Guest navigation, shop, equipment and lobby settings in Rust/WASM.                                                                     |
| [Player attributes](player-attributes.md)      | The player's ST, DX, IQ and HT: a fixed budget set on Avatar, independent of the bot, validated by the directory and the sim           |
| [CPU players](cpu-players.md)                  | Seats the simulation plays by itself: the behaviour-tree engine, determinism rules, difficulties, loadout roll and room seats          |
| [`shell.md`](shell.md)                         | The app shell as built: host, canvas, Solid HUD, the shell bus, the match loop, animation, audio, pipeline                             |
| [`i18n.md`](i18n.md)                           | Localization: the messages package, compiling it, the `/en/` and `/br/` pages and the redirect of `/`                                  |
| [`engine/`](engine/index.md)                   | Planned: one engine per page, self-managing scenes, state, assets, the render kit, file layout                                         |
| [`scenes/match.md`](scenes/match.md)           | The match scene: its folders and, as T-370's children build it, its contract                                                           |
| [`scenes/validation.md`](scenes/validation.md) | The Modern milestone's validation scenes (kitchen sink, feature scenes), render-side sky levers, `window.botzin.perf`, `e2e/modern.ts` |
