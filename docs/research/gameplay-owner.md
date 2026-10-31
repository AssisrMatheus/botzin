# Gameplay as the owner describes it

> **Status:** Context only. Owner rule (2026-10-30): this description is never a source for implementation. Rules,
> values and behaviour are implemented only from the original game's scripts, data and engine code (cited
> `script:`/`bin:` evidence); this page only says where to look and what to check.
> After a rule is ported and its parity oracle passes, the ported code is the source of truth, not this page.

1. The game starts; **TAB** cycles through the existing bots.
2. The player selects a weapon.
3. **Aim with the mouse:** it sets both the elevation angle and the rotation (heading).
4. **Wind** blows with or against the shot, has a speed and a direction, and influences the projectile.
5. **Hold mouse button 1 (fire)** to charge the shot.
6. **Release** to fire. The camera follows the projectile's path; its speed and animation depend on the gun.
7. The shot lands and **damages and/or pushes** bots, depending on the gun and the type of shot.
8. The turn passes to the next bot or the next player.

Links: `game-rules.md` (turn phases, aiming limits, wind), `physics.md` (charge, flight), T-037, T-038, T-042.
