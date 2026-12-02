# Changelog audit: versions 1.00–1.10 rc2

Scope: supplied Portuguese release history, lines 492–776. These are historical claims, not a specification for the
1.17 executable. The references below are existing port implementations and their tests or evidence notes. This is
a static coverage audit, not a new test run. “Covered” means a relevant implementation exists; it does not mean
every historical failure has been reproduced and checked against it.

## 1.10 rc2 and 1.09 rc2 (lines 492–556)

| Lines             | Historical change                                                     | Port coverage / remaining uncertainty                                                                                                                                                                                                                                                                                                                                             |
| ----------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 498–499           | Advanced at 100,000 points, Pro at 1,000,000                          | Superseded: [accounts](../specs/networking/accounts.md#progression) deliberately uses 500 / 2,000 in the current port. Do not restore historical thresholds.                                                                                                                                                                                                                      |
| 500               | Firing at the end of the shot timer                                   | `sim/src/tests/turns.rs` has exact timed transition, trigger and lock tests; notably `a_trigger_held_through_the_clock_does_not_fire`. Distinguish holding through timeout from an accepted release immediately before expiry. Historical intermittent case not independently reproduced.                                                                                         |
| 501, 515          | Clan/guild information; monthly ranking upload                        | Live committed account ranking exists ([accounts](../specs/networking/accounts.md#progression)); not a monthly leaderboard. No clan implementation established by this audit; the note describes future work, not a released feature.                                                                                                                                             |
| 507–511           | Trajectory 80/60/40%; right mouse aim                                 | Historical rates superseded: `sim/src/tests/difficulty.rs::base_trajectory_is_one_half_zero_for_the_three_rooms_and_zero_otherwise`, IQ modifier and collision-path tests describe current recovered rule. [Controls](controls.md) documents mouse / E.                                                                                                                           |
| 512–514, 533      | HUD design, selected item name, lobby patente, uppercase names        | [HUD](../specs/ui/hud.md), `packages/ui/src/hud/inventory/Inventory.tsx::WeaponName`, [Classic menu](../specs/ui/classic-menu.md) (rank and room cards). Exact capitalization is a catalog/localization audit, not a missing HUD feature.                                                                                                                                         |
| 519               | Camera moved farther away                                             | [Camera evidence](camera.md) and [controls](controls.md); compare current camera to 1.17, not a 2004 distance.                                                                                                                                                                                                                                                                    |
| 520, 523          | Match ends at score gap; departing players' FRAG remains              | `sim/src/tests/rules.rs::verdict_ends_when_the_gap_exceeds_the_score_limit`; `score.rs::team_totals` sums all clients, including disconnected ones; `rules.rs::a_client_leaving_empties_its_team_and_ends_the_match` explicitly proves a departed team can win on its retained FRAG.                                                                                              |
| 521–522           | +200 account points/credits for kill, -500 for departure              | Account awards now use ranked replay validation and changed progression ([match report](../specs/networking/match-report.md), [accounts](../specs/networking/accounts.md)); these are not the in-match frag values. Historical economy is not a requirement for the current port.                                                                                                 |
| 524–532, 541      | Assault Rifle damage/radius, grenade/cannon radii and grenade physics | Current recovered item values and evidence are in [game rules](game-rules.md); flight tests in `sim/src/tests/weapon_flight.rs`. Compare to final data, do not replay balance history.                                                                                                                                                                                            |
| 534               | Shield Gun three shields                                              | Weapon data import and engineering implementation exist; verify final ammo against the actual content record if investigating a count discrepancy.                                                                                                                                                                                                                                |
| 538               | Respawn no longer renews weapons                                      | Covered in the final shipped Hide mode: `tooling/content-import/src/rules.rs::respawn` accepts only Hide; `sim/src/respawn.rs::take_parked` and `reset_bot` retain the inventory and reset health only (cited `bin:0x4a2ec0`). A dedicated ammo-depletion assertion across death would strengthen the existing respawn tests; a full mission restart intentionally restores ammo. |
| 539, 543, 548–549 | Start activation, kick while loading, kick color and reliability      | [Classic menu](../specs/game/classic-menu.md) documents ready and host gates. Kick race at the start boundary and exact dialog color are not established by that contract alone.                                                                                                                                                                                                  |
| 540, 542, 553     | Dedicated server crashes / zero player or shop IDs                    | Original transport replaced; authenticated directory and validated catalog operations ([directory](../specs/networking/classic-directory.md), [Classic menu](../specs/game/classic-menu.md)). Old server packet crashes are not port bugs by themselves.                                                                                                                          |
| 544–546           | Unreachable boxes; Arquipélago/Pântano bad spawns                     | `sim/src/tests/field_items.rs::items_spawn_in_a_drop_sphere_1_5_above_the_ground`; `sim/src/tests/spawning.rs` tests team spheres and scoring. These are generic oracles, not map-by-map proof of reachability. [All maps](all-maps.md) establishes map loading, not all spawn locations.                                                                                         |
| 547               | Smarty-F zero weight capacity                                         | Recovered bot roster ([bot roster](bot-roster.md)); current loadout-validator contract [Classic menu](../specs/game/classic-menu.md). Check exact bot data before declaring the specific historical capacity fixed.                                                                                                                                                               |
| 550–552           | Duplicate friend requests/contacts and zero-ID PM                     | `packages/classic-directory/src/contacts.ts::guestRequest` removes pending requests on accept, deduplicates both sides and validates target peer/contact/presence before PM. The in-match delivery path is not independently tested here.                                                                                                                                         |
| 554–556           | Map thumbnails and font/colors                                        | UI/menu coverage documented in [Classic menu UI](../specs/ui/classic-menu.md); specific per-map and per-control visual regressions need targeted evidence.                                                                                                                                                                                                                        |

## 1.08 rc1 (lines 558–584)

- Fonts, kick names/reliability, map preview and recordings (562–568): Classic menu and replay facilities exist;
  [Classic directory](../specs/networking/classic-directory.md) names its replay and room lifecycle harness.
  Specific presentation bugs remain unverified; buddy duplication is addressed by the idempotent accept/add paths
  above. [All maps](all-maps.md) covers Arquipélago loading.
- Grenade launcher physics (569): final recovered weapon data, not the earlier tuning ([game rules](game-rules.md)).
- Match ending, skipped/reordered turns, correct score attribution, ties, time and departures (570–579, 582–584):
  `sim/src/tests/rules.rs` covers enemy/team/environment/pusher attribution, departed killer, score and gap limits,
  round limit, empty team and tie-break chain; `sim/src/tests/turns.rs::tab_clients_walks_the_ring_and_counts_rounds`
  and `sim/src/tests/match_rules.rs::larger_matches_keep_all_client_slots_and_turn_order` cover turn order.
  The [match rules inventory](match-rules.md) cites the final script formulas; `rules.rs::the_client_holding_the_turn_can_leave` explicitly checks departure order. Negative invalid scores deserve a focused check if a regression is observed.
- Server listing correct level (580): [Classic directory](../specs/networking/classic-directory.md) validates the
  level via account tickets and channels; old server-list refresh is automatic.
- Power/energy bar getting stuck under lag (581): HUD and deterministic turn-clock tests exist; “90% less”
  is not a measurable oracle without the old reproduction.

## 1.07 rc1 (lines 586–667)

- New menus, communicator and server chat (590–593, 628, 637): [Classic menu](../specs/game/classic-menu.md) and
  [global lobby chat](../specs/networking/classic-directory.md#global-lobby-chat); directory friend operations above.
- Shopping, XP/inventory, loadout preselection, capacity (594–596, 605, 630–638): covered with deliberate changes.
  Free shop grants catalog bots/items, and [player attributes](../specs/game/player-attributes.md) replaces XP-derived
  attributes with a validated fixed 400-point allocation. The historical online economy/XP acquisition is not the
  port's current design. Loadout validation and ready locks survive.
- Arquipélago and new weapons (597–599): [all maps](all-maps.md), [game rules](game-rules.md); registered arsenal T-484.
- Power-ups (600, 660–663): `sim/src/tests/field_items.rs` tests health repair, double damage and booby-trap explosion.
- Respawn, frag, rounds, team spawn points, two bots and turn caps (601–603, 614–617, 642–659):
  [match rules](match-rules.md) audits all these against final scripts. `sim/src/tests/rules.rs` covers frag
  attribution (enemy, teammate, suicide) and score/round limits; `sim/src/tests/match_rules.rs` covers replacement
  on own turn and two slots, and `sim/src/tests/spawning.rs` covers team spheres. The 3/4/5/7/9 score limits
  are tested from the final formula.
- Cataclysm (604): **dead in shipped data**, not a port omission. [Match rules, Cataclysm](match-rules.md#cataclysm-row-63-dead-unchanged)
  cites `useCataclism = "0"` and the script's early return.
- Advanced/pro dedicated servers and three levels (606, 610–611): replacement networking and difficulty
  channels, not original dedicated hosting. Avatar is always available.
- Shield format, HUD, power calibration/marker (612–613, 618, 623): recovered weapon presentation, HUD and
  charge/aim paths; specific historical marker or shield-geometry defect not independently verified.
- Windows XP sound bug (624): obsolete runtime; browser Web Audio implementation in
  [Audio](../specs/game/engine/audio.md).
- F3/F4 recordings (629): [Controls](controls.md) traces original demo handling. Port has its own replay format;
  not claimed to support original Torque demo binary files.

## 1.06 and 1.05 (lines 669–726)

- Score and player list refresh (673–674, 702, 723): current match tally and account standings are distinct.
  See [HUD](../specs/ui/hud.md), [accounts](../specs/networking/accounts.md) and the match rule tests above.
- Wind, power, lava/acid/water and mission boundary (675–678, 687): `sim/src/tests/wind.rs` covers periodic
  rolls/off behavior; `sim/src/tests/hazards.rs` covers kill volumes and death attribution; match rules tests
  cover lava and non-damaging ocean water. [Mission area wall](mission-area-wall.md) documents boundary evidence.
- Rio Bravo, underwater arena, Pântano, Antártico (682, 688, 713), bot mouth/texture changes (714–715):
  current mission and bot asset imports ([all maps](all-maps.md), [bot roster](bot-roster.md)); no need to recreate
  pre-1.17 assets. Only bots 01/02 in 1.06 (683) was historical, not current roster scope.
- Enter/send button, accents, joined-started lobby, overlapping messages (694–699): chat UI, global directory and
  room admission state exist; original individual reproduction cases are not proven by existence. In particular
  late join during a round needs the admission/loading state-boundary oracle, not just a successful normal join.
- Shield-adjacent shot and equip when walking (698, 700): engineering tests and `sim/src/tests/image_moving.rs`
  establish relevant behavior, not every original collision placement.
- Engine, old domain/stats removal, beta strip (701, 706–709): historical non-feature changes. Right mouse and E
  remain part of [controls](controls.md).
- Auto listing refresh, 15/18/21 minutes, default lobby 15 seconds/1 bot/metal world (710–712):
  [Classic directory](../specs/networking/classic-directory.md) implements auto refresh; [match rules](match-rules.md)
  distinguishes per-turn clock options from round limits and cites one-bot default. Historical duration menu is
  not necessarily the final 1.17 menu.
- Sniper, R zoom, new bots, host kick (720–726): [game rules](game-rules.md), [controls](controls.md),
  [bot roster](bot-roster.md) and [Classic menu](../specs/game/classic-menu.md). Shield shape (716) is presentation,
  not a separate simulation feature.

## 1.04b–1.00 (lines 728–776)

- Bot identification, notices, damage amount, team-colored player list and numbered/shaded nameplates
  (730–738, 763–765): [HUD](../specs/ui/hud.md), [nameplates](nameplate-hud.md) and [damage counters](damage-counters.md).
- Radar, wind compass, wind on projectiles (739–741): `apps/game/src/scenes/match/hud/radar.ts`, HUD spec and
  wind/weapon flight tests above.
- Lighting, projectile appearance and effects (742–744): current renderer and asset presentation work, not old
  metal projectile visuals. No independent visual parity measurement for these historical changes.
- Missile launcher, energy wall, multi-projectiles, teleport and one-HP hologram (745–750), guided missile and
  double cannon (760), radius/ammo adjustments (762, 766): registered weapon data in [game rules](game-rules.md)
  and `sim/src/tests/engineering.rs` cover wall placement, teleport, refunds and decoy control/death; current
  weapon tests govern final values instead of 2004 ammunition.
- Spawn point counts/radius (751): mission data and `sim/src/tests/spawning.rs`; verify final mission spheres
  rather than assuming every map contains the historic 15 spheres of radius 50.
- 3D/music/volume (731, 752–754): [Audio](../specs/game/engine/audio.md) and T-500 menu music handoff.
- Solo demonstration (755): supported by [Classic menu UI](../specs/ui/classic-menu.md) (solo room start).
- F1 help and score calculation (761, 767): [Controls](controls.md), match-rule tests above. Versions 1.03/1.02/1.01
  unspecified bug fixes and 1.00 initial release contain no actionable individual check.

## Follow-up candidates

The historical notes identify useful focused regression oracles: accepted trigger release at the clock boundary,
respawn inventory conservation (implementation confirmed; add a direct test), start/kick/late-join state boundaries,
and map-specific spawn/drop reachability in Arquipélago and Pântano. These are hypotheses for further investigation,
not confirmed defects. Current progression, free shop, fixed attributes, rebuilt networking and disabled Cataclysm
must not be changed merely because the older changelog mentions different behavior.
