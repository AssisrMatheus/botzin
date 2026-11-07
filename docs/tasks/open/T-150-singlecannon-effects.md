# T-150: SingleCannon's projectile, explosion and every sound of its own

- **Goal:** G1
- **Agent:** re-analyst
- **Oracle:** PASS when:
  1. `docs/research/singlecannon-effects.md` cites every visual and sound field of SingleCannon and its projectile, explosion, debris and emitters (`base/server/weapons/singlecannon.cs:1-316`, the referenced `fxdata.cs` datablocks, `weapon.cs:1-4`, `:51-52`). It covers the projectile shape, trail emitter, light, explosion shape, emitters, sub-explosions, debris, light, camera shake, water splash and its variant, and the fire, explosion and equip (`weapon_switch`) sounds, with each field's value and what the renderer or audio does with it.
  2. The renderer draws the projectile with `projectile.dts`, its trail and its light. It also draws the explosion (`shockwave.dts`, the fire, smoke and spark emitters, sub-explosions, light, and lifetimes from the datablock), the debris, the water splash, and the camera shake. All are GPU-first: storage-buffer particles in a TSL node material, reusing T-126's approach where it fits, and pooled. Nothing is allocated per frame, and each pool has an owner that disposes it. Every tunable value is in the lever group (INV-LEVERS-001), and missing particle textures are converted from the original (dev-only, INV-ORIGINALS-002).
  3. Audio plays `weapon_switch` exactly where `Weapon::onUse` would (state whether match-start mounting plays it, from the code), along with fire and explosion. Events the original plays nothing for stay silent. Bun tests cover each cue.
  4. Bun tests check each effect's parameters against the datablock values: counts, lifetimes, sizes, colours and timing. One e2e check shows that a shot creates the projectile mesh and an explosion that ends, with the pools back to their baseline (T-117 restart memory).
  5. `test:e2e`, `test:classic` 10/10 (re-bless row 1 only with a stated reason) and the completion line all pass.
- **Attempts:** 0/3
- **Depends on:** T-079, T-126

## Objective

SingleCannon, the MVP's only weapon, looks and sounds as in the original. Today the projectile is an orange sphere (`match-engine.ts:107`, `:549-553`), the explosion is only logged (`:659-666`), and `weapon_switch` is missing. Other weapons are out of scope (owner, 2026-11-07).

## Done when

- [ ] Oracle items 1-5

## Notes / evidence

The orchestrator's gap lookup, 2026-11-07:

- Converted shapes are in `work/converted/data/shapes/weapons/singlecannon/`, and `smoke5` is probably not converted yet.
- The datablocks define no muzzle emitter and no flight sound loop.
- `SingleCannonFireEmptySound` is defined but no state uses it.
- T-142 keeps the MVP's other sounds and drops SingleCannon's.

## Questions

## Attempt log
