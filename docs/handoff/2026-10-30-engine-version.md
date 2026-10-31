# 2026-10-30: Engine version

## Done

- Found that `vendor/Botzin!!!/Install/patch_install/botzin.patch.exe`, shipped with the 2026 community patch, is
  an unpacked `botzin.gll` (same PE timestamp, readable code). Copied to `work/bin/`.
- Identified the engine: older than TGE 1.4, most likely TGE 1.3, with the Synapse Lighting Pack added. Evidence in
  `research/engine-version.md`; T-002 attempt 1 logged. Q1 partly answered.
- No stock TGE 1.3 source is public that we found. Cloned the two closest trees into `vendor/`:
  `Torque-Marble-Blast-Gold` (TGE 1.2 base, edited) and `tge14` (stock 1.4 SDK). Neither has a licence. Added to
  `architecture/vendor.md`, `README.md` and `AGENTS.md`.

## Next

- T-001: run its oracle (Ghidra via REA) on `work/bin/botzin.patch.exe`; it may close without unpacking.
- T-002: settle 1.2 versus 1.3, then write the engine-base ADR.

## Uncertain

- 1.3 versus 1.2 rests on `GuiBitmapButtonTextCtrl` and on the Lighting Pack's target version.
- Who made `botzin.patch.exe` and whether it was changed beyond unpacking. It may carry patch fixes.
- The licence status of the two TGE trees: both are uploads of commercial GarageGames code.
- This session ran `strings` and `objdump` (read-only) on files under `vendor/` before copying them to `work/`.
