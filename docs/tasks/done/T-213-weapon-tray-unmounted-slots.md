# T-213: Weapon tray shows every inventory weapon, not only the mounted one

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when all of these hold:
  1. A Rust test in the sim (or snapshot bridge) gives, for named inventories of the controlled bot, the tray list
     the original's server sends in `setInv`: one entry per tray in the original's order, each `mounted`, item and
     ammo as `getInvString`/`Player::onInventory` build them (`script:base/server/player.cs`, the lines cited in the
     test), including a bot with two weapons, one mounted.
  2. TypeScript unit tests of the Classic HUD show, for a tray list of N entries, N slots: slot `i` at
     `x = 1 + i * 34` inside `InvDlg` (455,552 340x41 on the 800x600 canvas), slot label `i + 1` for `i < 9` and `0`
     after, the tray's ammo, the bitmap `weapons/<strlwr className>_d.png` for the mounted tray and
     `weapons/<strlwr className>_n.png` for every other one (`script:base/client/playGui.cs:53-96`;
     `PlayGuiItem` is a `GuiBitmapButtonCtrl` `ToggleButton`, `script:base/client/ui/dynamicObjectsGui.gui:583-596`,
     and the mounted tray gets `setValue(1)`), and no slot while the tray is hidden (`hideInv`, the existing
     `hasBot` rule).
  3. A port frame in the T-169 two-weapon state scores at least 95% with `tooling/frame-compare` (tolerance 24,
     shift 0) against the `work/t-169/frames/orig-*.png` frame whose tray shows two trays (rows 3 and 5 of
     `work/t-169/frames/hud-bottom.png`), scored on the tray region only: `InvDlg` scaled from 800x600 to the frame
     size (at 1024x768: (582,706)-(1017,758)), with everything else masked. The frame is saved under
     `work/t-213/frames/`.
- **Attempts:** 1/3
- **Depends on:** none (T-141 brought in the `_d` tray bitmap, T-171 added the hidden-tray rule)

## Objective

A player sees every weapon they carry in the bottom tray, as the original does: unmounted weapons in their normal
(`_n`) bitmap with slot number and ammo, the mounted one pressed (`_d`).

## Done when

- [ ] The sim exports the controlled bot's tray list (order, mounted flag, item, ammo) through the snapshot; tray
      order and contents are computed in Rust (INV-STRUCTURE-005), TypeScript only draws them
- [ ] The Classic HUD draws one slot per tray with the rules in the oracle
- [ ] `asset-pack` produces the `_n` and `_d` tray bitmaps of every weapon the content can put in a tray, each cited
      (`tooling/index.md` updated if its options change)
- [ ] The frame check passes; frames and the compare output are under `work/t-213/`
- [ ] `docs/research/play-gui.md` "Weapon, ammo" row updated (the slot number is no longer always 1)
- [ ] Task-completion line passes

## Notes / evidence

- Owner report (2026-11-11): players cannot tell which weapons they carry, because the HUD draws only the mounted
  one.
- Original captures: `work/t-169/frames/hud-bottom.png` rows 3 and 5 show slot 1 as an unmounted weapon in its blue
  `_n` bitmap with ammo 100, and slot 2 as the mounted SingleCannon in its green `_d` bitmap with ammo 4. Run
  provenance: `work/t-169/provenance.md` (`t169.txt` equips SingleCannon).
- Bitmaps: `work/assets/client/ui/weapons/<name>_{n,d,ch}.png`; today `tooling/asset-pack/src/hud.rs` packs only
  `singlecannon_d.png`.
- Today: `apps/game/src/shell/hud/PureClassicHud.tsx` (one hard-coded slot labelled `1`), `apps/game/src/match/match-hud.ts`
  (`weapon`, `ammo`), `packages/snapshot` (schema carries `mountedWeapon` only), sim inventory in
  `packages/sim/src/field_items.rs` and `action.rs` (`bot.inventory`).
- Out of scope: switching weapons (`equipItem`) and clicking a slot. File a task if the port lacks them.

## Questions

## Attempt log

### Attempt 1 (re-analyst, 2026-11-11): all three oracle parts pass

- Rule (scripts): `equipPlayer` sets each weapon to 1 then its ammo (`weapons/singlecannon.cs:145-148`); `setInventory` puts a Weapon in the first free slot (`inventory.cs:143-146`) and frees it at 0 (`:148-151`); `Player::getInvString` walks slots `0..maxTray` (10, `player.cs:733`), skips empty ones, per tray `mounted itemID ammo` with ammo `inv[item.image.ammo]` and mounted = pending else mounted image (`player.cs:1460-1495`); `onInventory` sends it as `setInv` only to the controlling client (`:1497-1505`). Port: `packages/sim/src/tray.rs`.
- Oracle 1: `packages/sim/src/tests/tray.rs` (two weapons one mounted, equip order, empty slot, snapshot HUD) and the frame round trip pass.
- Oracle 2: `apps/game/src/shell/hud/tray-slots.test.tsx` (N slots, x, labels, `_d`/`_n`, hidden tray, markup) passes.
- Oracle 3: `work/t-213/compare.txt`, 97.66% within 24 on 22620 tray px; frames `work/t-213/frames/` (`port-two-weapons.png` vs `work/t-169/frames/orig-T3.png`). Residual: port SingleCannon ammo 5 vs the original's 4 (no shot was fired in the port).
- Schema: `HudView.tray` (`TrayView`), snapshot layout 5 to 6 (tail only), frame layout 1 to 2 (tray records). Dev `?items=` added to reach the two-weapon state.
- Not done: weapon switching (`equipItem` by key works in the port, clicking a slot does not).

### Orchestrator review (2026-11-11)

- Diff reviewed; frames viewed (`work/t-213/frames/side.png`). Task-completion line passes (`work/t-213/orch-completion.log`);
  `test:e2e:mvp` 7/7 PASS (`orch-e2e-mvp.log`).
- `test:e2e` dev: one FAIL, `dev:allocation` real-clock rate 2.22 MB/s against the 2.2 bound (`orch-e2e.log`); three
  reruns of `--only dev:allocation` gave 2.18, 2.18, 2.20. The rate was already rising before T-213 (about 1.8 on
  2026-11-09, 2.14 to 2.16 on 2026-11-10); the tray adds no steady-state JS allocation in this test's one-weapon match
  (the reader reuses the tray list and names, the HUD layout is cached). Bound left as is for the owner.
