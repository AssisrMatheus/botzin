# Levers in scenes

> **Status:** Planned. Page 16 of the [engine series](index.md). Depends on [`engine-and-scene.md`](engine-and-scene.md).
> Rules: INV-LEVERS-001, INV-LEVERS-002. How levers are built: [`architecture/levers.md`](../../../architecture/levers.md), ADR 0019.

How lever groups follow the lifetime of the scenes and kits they tune. This page adds only the lifecycle; the lever
contract, the registry and the console commands are on the levers page.

## Rules

- **The registry is engine-level**, and exists only in a debug build (`DEBUG_BUILD`). A production build contains no
  registry, no group and no command (INV-LEVERS-002).
- **Groups follow the active scene.** A scene's lever groups are bound when it **activates** and unbound when the next
  scene activates (the manager unbinds them just before `next.activate()`), and by its disposer in every other case.
  Only the active scene's levers are in the console, so two scenes alive during a transition never collide, and a
  scene that navigates to a new instance of itself hands its groups over cleanly. Engine groups (renderer, viewport)
  are bound once by the engine.
- **Group names stay as they are today.** Kit and engine groups keep their current names (`camera`, `fog`, `sky`,
  `lighting`, `output`, ADR 0019's L2 names), so existing `?levers=` URLs and `apps/game/e2e/levers.ts` keep working.
  Only a group that exists for one scene alone is prefixed with the scene's name (`customize.turntable`). Renaming the
  existing groups would need its own task and a migration of those URLs and checks.
- **Lever schemas are `<module>-params.ts`**, the convention the code follows today (`renderer/camera-params.ts`:
  `defineLevers('camera', …)`); ADR 0019 planned `*.levers.ts`, and the code chose `-params.ts`. A schema is pure data
  and may ship; the binding call sits behind the debug gate, so production code never reaches the registry.
- **Defaults are the source values.** A chosen value becomes permanent only by being written back into source
  (INV-LEVERS-001).
- **No lever changes what the simulation reads in a networked match** (INV-LEVERS-001). Sim content levers exist only in a
  local debug match scene.
