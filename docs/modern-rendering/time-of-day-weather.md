# Time of day and weather

> **Status:** Planned

The Modern preset's time of day (the sun's place for a match, held in the simulation's match state; for now the
original mission's own sun), the
sky, clouds and fog that follow it, what each sun-dependent bake of the other pages bakes for, each map's own weather
modernised (iceland's snow, swamp's and deadcolony's lightning, with flashes inside the clouds), cloud shadows, and
drift with the gameplay wind.

**The owner's direction (2026-11-10).** First: "best looking with best performance"; clouds drift "with gameplay
wind"; the clouds and sky "follow time of day, so for example if it's sunrise, clouds receive pink-ish light
underneath and gradient to blue hue at the top"; in-cloud lightning by "point lights inside the clouds that flash etc,
or whatever more performant multi dimensional shader compute parallel option is best for webgpu". Then, answering this
page's first draft:

1. "sun won't move in real time, but we might have a match where it's at X position and another match where it's at
   Y, for the same map": **the sun is fixed during a match**; its place can differ between matches on the same map.
2. "time doesn't pass in real time, it's developer set": **no clock**; the time of day is a developer-set value per
   match.
3. Weather: "each map's own like classic". No random weather.
4. Lightning: "some maps have lighting strikes, the goal is to: reproduce them on classic; improve their look and
   modernize them on modern". Classic's reproduction is T-203.
5. Thunder delay: "the original" (330 m/s).
6. "Reduce flashing" on by default: "no".
7. Sky library: "you decide which one based on the requirements: parallelism, webgpu, performant, no or little
   allocation". Decided in [ADR 0025](../adr/0025-modern-sky.md).

Then, on this page's second draft:

8. Where the sun travels: "simulation, a player must not be able to change their game to morning, while other players
   have it at night, to have a tactical advantage". **The sky state is part of the simulation's match setup and
   state**, equal on every peer and covered by the desync hash; game logic never reads it.
9. Presets: "for now, no presets, follow original map's look. Later, a dev will use inspector and levers available in
   it to define a look and write that down, but it will come at a later date". **No presets now**; Modern follows each
   map's original look.
10. "yes, flashes inside clouds for thunder as realism": storm maps also get in-cloud flashes between the original's
    strikes.

Then, on 2026-11-14 (revising answers 1 and 2; [`lighting-rebakes.md`](lighting-rebakes.md), ADR 0028):

11. "the per match bake is actally a per-change bake. In a match, things might still change, like, the sun position
    could change. BUT, it wont be per frame or on real time, but maybe, for gameplay purposes, an event might teleport
    the sun to make a map darker, or add a moon, etc. (...) its an event that might happen, which triggers those
    rebuilds on a debouncer(similar to if the dev are modifying levers/controls)". **The sun and the other lighting
    inputs change only through discrete events, any number per match, never on a clock**; each change runs a
    debounced, amortised rebake that blends in. Still no clock and no real-time motion.
12. The map never changes: no craters, no static changes (T-143).

The research and its sources are [`research/time-of-day-weather.md`](research/time-of-day-weather.md); source keys in
backticks (`patry-2021`) are rows of its register. The TypeScript reference functions were run under Bun in
`work/time-of-day/check.ts` (not in the app); every TSL sketch is a **reference sketch, not run**. Every number marked
**estimate** or **proposal** is this spec's, for the implementing task to measure and replace.

## Reasoning

**What the original has.** One `Sun` per mission, fixed (world_1 240/25, iceland 20/15, deadcolony 30/60;
`botzin-missions`); the gameplay wind, re-rolled every 2 to 5 minutes (`game-rules-wind`); snow on iceland
(`Precipitation(Rainz)`, `HeavyRain`), which the port draws since T-196 (`port-precip`); and a stock `Lightning`
object, `LightningStorm`, on swamp and deadcolony, with four thunder sounds (`tge-lightning`, `botzin-missions`),
which T-203 reproduces for Classic. Classic keeps all of it exactly.

**What stays true from the other pages, and what changed on 2026-11-14.** The sun never moves on a clock. It does
change, by event (answer 11): each sun-dependent bake runs at load and again after each lighting change event, through
one debounced scheduler ([`lighting-rebakes.md`](lighting-rebakes.md)). Where older wording on a page says "once per
match" or "at load", read "at load and on each lighting change". **Where the sun comes from:** the simulation's sky
state (D1), which today holds the mission's `Sun` unless `SetSky` (or, later, a gameplay event) changes it.
**Where the light's colours come from:** the sky model, not the mission's `Sun.color` and `Sun.ambient` directly.

**What is new.** A physically based sky that matches the original at the mission's sun and stays correct when a
developer's lever (or a later authored look) moves the sun to dawn, dusk or night; sun colours that change with
altitude relative to the mission's (so clouds glow pink while the ground is in the Earth's shadow); a night light; and
an exposure that is the original's at the mission's sun. Weather stays each map's own; Modern modernises it (white flakes with varied size and motion on
iceland; flashes inside the clouds and lit ground on swamp and deadcolony), following the strikes T-203 ports.

**One rule for flashes.** A lightning stroke lasts tens of milliseconds; the fog volume, probe GI, the High cloud map
and Ultra's reprojected clouds all keep history over many frames. Every flash term is added per frame, outside those
histories, through one 2D "flash map" and the existing light buffer.

## Decisions

Each is a **proposal** unless marked as the owner's or ADR 0025's.

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **The sky state is simulation state** (owner): an optional `sky` field of the match setup (sun azimuth and elevation, cloud coverage, wetness), copied into `MatchState`, hashed by the desync check, written to the frame for the renderer, never read by game logic. Absent, the default, means the mission's own sun and the map's own weather, as in Classic (section 1.1)                                                                                                                                                |
| D2  | **Everything sun-dependent bakes at load and again after each lighting change event** (owner answer 11; ADR 0028): the sky tables and cube, the sky SH, the cloud map's sun optical depth, the cloud shadow map, the static sun shadow, probe GI. One scheduler takes the events (the sky block's revision, `rebake` levers, settings), debounces them, runs the dependent entries in chunks under a frame budget into target copies, and blends them in ([`lighting-rebakes.md`](lighting-rebakes.md)). Never driven by time |
| D3  | **The sky is `@pmndrs/sky` 0.6.0**, baked at load at a fixed view height, aerial perspective off, its PMREM an unused but unavoidable load-time pass; a custom TSL Hillaire 2020 sky is the fallback ([ADR 0025](../adr/0025-modern-sky.md), accepted with conditions R1 to R9)                                                                                                                                                                                                                                               |
| D4  | **Colours are anchored to the original** (orchestrator, from the owner's "follow original map's look"): at the mission's sun the ground's sun colour and ambient are the mission's `Sun.color` and `Sun.ambient`, as Classic; the atmosphere supplies only relative variation (with altitude, with a lever-moved sun, between zenith and horizon)                                                                                                                                                                             |
| D5  | **Night uses the same one `DirectionalLight`** (ADR 0015 Decision 5) placed at the moon when the sun is below -6 degrees, with the sky library's stars and a readable night fill. No map's original sun is at night; this serves the levers and later looks                                                                                                                                                                                                                                                                   |
| D6  | **Exposure is set on the CPU at load and on each lighting change** from the ground's sun and sky illuminance, compressed so night reads darker than day; flashes are excluded                                                                                                                                                                                                                                                                                                                                                 |
| D7  | **Gameplay wind** drives clouds, rain slant and, on Ultra, the wave direction, through the cloud page's existing `easeWind` (owner: "with gameplay wind")                                                                                                                                                                                                                                                                                                                                                                     |
| D8  | **Weather is each map's own** (owner). Modern draws the map's rain and lightning with modern techniques; cloud coverage and overcast come from the map's cloud description; maps without weather have none                                                                                                                                                                                                                                                                                                                    |
| D9  | **Modern lightning follows T-203's strikes**: the same times, places and bolts, from the simulation's seed and clock (or from the simulation, if strikes affect the game). Modern adds the flash map in the clouds, the flash on the ground through the light buffer (Medium up) or an ambient lift (Low), and a modern bolt. Storm maps also get **in-cloud flashes between strikes** (owner), local glows scheduled from the same seed and clock (4.5). No `PointLight` is ever added                                       |
| D10 | **"Reduce flashing" is an accessibility option, off by default** (owner). The WCAG 2.3.1 cap (`wcag-231`) applies only when it is on, so the default look follows the original's strikes; the default schedule still keeps every one-second window at three flashes or fewer (4.5)                                                                                                                                                                                                                                            |
| D11 | **The sky levers are simulation debug commands** (`SetSky`), so the drawn sky always equals the hashed state; like every sim debug command they work in a local debug match only and are read-only against a peer (INV-LEVERS-001, `docs/architecture/levers.md`, "Simulation debug commands")                                                                                                                                                                                                                                |

## Conventions

As [`clouds.md`](clouds.md), "Conventions": scene axes y up, a Torque vector `(x, y, z)` is `(x, z, -y)` in the scene;
metres and seconds; every compute output write-only storage, sampled as a texture by the next step; 2D jobs in `8 x 8`
workgroups and 1D jobs in 64, guarded at the top; every compute node named `setName( 'sky: ...' )` or
`setName( 'weather: ...' )`; storage created once per match and disposed by the feature; nothing allocated per frame.
The module loads behind `DEBUG_BUILD` until the settings screen ships it; Classic never builds any of it.

### Files a code task creates

| File                                                   | Holds                                                                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `apps/game/src/renderer/features/sky-time-params.ts`   | The `sky` and `weather` lever groups (they send `SetSky`), exposure key, night fill                    |
| `apps/game/src/renderer/features/sky-time-math.ts`     | Sky state to sun, anchored colours, transmittance (the port's copy), exposure (pure, tested under Bun) |
| `apps/game/src/renderer/features/sky-time.ts`          | The sky (ADR 0025), the light, the sky cube and its SH, the sky entries of `LIGHTING_DEPENDENTS` (3.3) |
| `apps/game/src/renderer/features/weather-params.ts`    | The `weather` lever group (pure data)                                                                  |
| `apps/game/src/renderer/features/weather-math.ts`      | Flash envelope from a strike, the WCAG cap (pure)                                                      |
| `apps/game/src/renderer/features/weather-rain.ts`      | Rain compute, streak draw, splashes, ripple stamps, the Low composite                                  |
| `apps/game/src/renderer/features/weather-lightning.ts` | Flash map compute, the modern bolt, light-buffer and ambient hooks                                     |
| `apps/game/src/renderer/features/*.test.ts`            | Bun tests beside each                                                                                  |

## 1. Time of day

### 1.1 The sky state: in the simulation, the original's look by default

**Why in the simulation (owner).** "A player must not be able to change their game to morning, while other players
have it at night, to have a tactical advantage." The sun's place and the weather are therefore part of the match's
agreed setup and state, compared by the desync check like every other state field, though no rule reads them.

**The field** (proposal; it describes the change, no code is changed here):

| Where                      | What                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Setup document, TypeScript | `MatchSetup.sky?: { azimuthCdeg: number; elevationCdeg: number; coveragePermille: number; wetnessPermille: number }` beside `scenario` (`apps/game/src/match/match-setup.ts:8-28`). Absent by default                                                                                                                                                      |
| Setup document, Rust       | `Setup.sky: Option<SkySetting>` with `#[serde(default)]` in `packages/sim/src/ffi.rs:92-104` (the struct is `deny_unknown_fields`, so the field must be declared there), and `MatchConfig.sky` in `packages/sim/src/setup.rs:70-78`                                                                                                                        |
| Schema type                | `SkySetting` in `packages/game-schema/src/state.rs`: `azimuth_cdeg: u16` (0 to 35,999), `elevation_cdeg: i16` (-3,000 to 9,000), `coverage_permille: u16`, `wetness_permille: u16`. Integers, so `Eq` holds and the hash has no float edge cases                                                                                                           |
| State                      | `MatchState.sky: Option<SkySetting>` with `#[serde(default, skip_serializing_if = "Option::is_none")]`, set from the setup at match start; the same pattern as T-164's `scenario_wind` ("Absent in every match without a scenario, and then neither serialised nor hashed", `state.rs`), so a match without a sky field keeps today's exact state and hash |
| Desync check               | `state_hash` serialises the whole `MatchState` (`packages/sim/src/hash.rs:356`), so a present `sky` is hashed with no extra code; peers whose setups differ desync at the first hash exchange                                                                                                                                                              |
| Renderer                   | The fixed binary frame (ADR 0024, `packages/sim/src/frame.rs`) gains a 12-byte sky block after the HUD block: a present flag, the four values and a `skyRevision` (`u16`) the sim increments when the sky changes; layout `VERSION` 1 to 2. The shell reads it in place like the HUD, copy-on-change; a revision change runs section 3.3's registry        |

**Absent means the original's look.** For now there are no presets (owner, answer 9). With no `sky` field, Modern
takes everything from the original map's data:

| Look input                     | From the original map                                                                                                                                       |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sun direction                  | The mission's `Sun.azimuth`, `Sun.elevation` (`botzin-missions`; `sunDirectionFromAngles`, `port-sun`)                                                      |
| Sun colour and ambient targets | The mission's `Sun.color`, `Sun.ambient`: the sky model's look values are tuned so the ground's sun colour and ambient at that sun match them (section 1.4) |
| Fog colour and distance        | The mission's `Sky.fogColor`, `visibleDistance` and fog bans (`fog.md`)                                                                                     |
| Sky mood                       | The painted skybox's colours, the target the sky model's grade is tuned toward (ADR 0025)                                                                   |
| Weather                        | The map's own objects (section 4.1)                                                                                                                         |

The sky model's parameters are **look values per map**, tuned against the original's frames. A later task, where a
developer uses the Inspector and these levers to define looks and writes them down (owner: "it will come at a later
date"), may add named looks; until then the lobby never sets `sky`.

**The levers (D11).** `sky.azimuth`, `sky.elevation`, `weather.coverage` and `weather.wetness` send a `SetSky` debug
command (`DebugCommand` in `packages/game-schema/src/input.rs`, applied by `packages/sim/src/debug_commands.rs` after
the next tick, like T-183's commands). The sim writes `MatchState.sky` and increments `skyRevision`; the renderer sees
the revision in the next frame and re-runs the registry (section 3.3). **Why a sim command, not a local override:** a
local override would draw a sky the hashed state does not hold, which is the per-player difference the owner wants
impossible; a sim command keeps the drawing and the state equal, and replays re-apply it from the session's debug
log. Sim debug commands are refused in a match against a peer (code 12, INV-LEVERS-001), so in a networked debug
match the sky levers are read-only (they show the state). Production builds have no sender (INV-LEVERS-002).

**Authoring helper, not runtime.** For the later look work, a developer tool can place a dawn or dusk sun on a circle
of latitude `phi` and declination `delta` through the mission's sun (`check.ts` section 2: for world_1 at 240/25 with
`phi` -23.5 and `delta` 0, the afternoon anchor is 4.17 h after noon; one hour later the sun is at 233.3/11.4, two
hours later at 227.3/-2.4).

**Classic and Modern fairness (open question 1).** Classic draws the original's baked lighting whatever the `sky`
field says. If a later match ever carries a sun other than the mission's, a player could switch to Classic to see a
night match in daylight, the advantage the owner wants to prevent. A constraint for the later look work: any
non-mission sky must also change Classic's visibility (its fog or a darkening), or be disallowed in competitive
matches. Deferred (owner, 2026-11-10): "a problem for the future".

### 1.2 Night and the moon

No original mission's sun is at night, so this serves the sky levers and later looks.

- **The light (D5, ADR 0025 R5).** No light of the sky library enters the scene (its moon, moonlight, sun and ambient
  helpers each add a three.js light, and a changed light set rebuilds materials). A sun below -6 degrees (civil dusk,
  the library's night threshold, `pmndrs-sky-ambient`) places the port's one `DirectionalLight` at the moon (opposite
  the sun, a look value) with a stylised moonlight colour and intensity, a few percent of daylight after exposure, not
  the physical 1/400,000 (`pmndrs-sky-ambient`). Between 0 and -6 degrees the light stays at the sun with its intensity
  times `sunDiscVisible( elevation )` and the transmittance, which is 0 below the horizon: twilight is lit by the
  ambient and the night fill only.
- **The night fill** is the port's ambient, raised between 3 and -6 degrees of sun elevation (the library's values,
  copied), so a night stays readable for aiming.
- **Stars, the Milky Way and the sun disc** come from the library (sprites plus a baked glow, about 0.05 ms at 4K on
  its authors' hardware, `pmndrs-sky-roadmap`). The moon disc comes from the library only if it can be shown without
  its light (R5); otherwise the port draws it. The stars' twinkle reads `performance.now()` (`pmndrs-sky-luts`,
  `SkyStars.ts:280`): presentation only, so "nothing is driven by time" holds for the bakes, not for the twinkle.

### 1.3 Sun colour per altitude, anchored to the mission's sun

The atmosphere's transmittance toward the sun (`hillaire-2020`), in the same medium as the sky:

```text
T( h, mu ) = exp( - optical depth to the top of the atmosphere )     0 when mu < -sqrt( 1 - ( R / ( R + h ) )^2 )
mu         = sin( sun elevation )
```

with the Earth medium of `pmndrs-sky-params` (Rayleigh 0.005802, 0.013558, 0.0331 per km, scale height 8 km; Mie
0.00444 per km, 1.2 km; ozone 0.00065, 0.001881, 0.000085 per km in a tent around 25 km).

**Anchored colour (D4).** The atmosphere gives only the ratio; the mission gives the colour:

```text
sunColour( h, mu ) = missionSunColour x T( h, mu ) / T( 0, mu0 )        mu0 = sin( the mission's sun elevation )
```

At the mission's own sun (`mu = mu0`, the default and the only sky state today) the ground's sun colour is exactly
the mission's `Sun.color`, as Classic; the cloud base and top are brighter and less red by the atmosphere's ratio. The
denominator is the mission's anchor rather than the current `mu`, so a lever-moved sun dims and reddens relative to
the original, and the formula stays defined below the horizon where `T( 0, mu )` is 0. A later authored look may
replace `missionSunColour`.

**The function is the port's own (ADR 0025 R1).** `transmittanceToSun` is not exported by `@pmndrs/sky` 0.6.0, so
the port copies it (MIT; `core/sunTransmittance.ts:32-83` at `v0.6.0`, 40 steps, offset 0.3) into
`sky-time-math.ts`, fed from the library's atmosphere parameters, with a parity test against the table below and the
library's values. It runs at load and on a lighting change, at three heights: the ground (the `DirectionalLight`'s
colour), the cloud base and the cloud top (cloud uniforms). The raw transmittance:

| Sun elevation (deg) | Ground RGB        | 1.5 km base RGB   | 2.1 km top RGB    |
| ------------------- | ----------------- | ----------------- | ----------------- |
| 25                  | 0.884 0.746 0.578 | 0.902 0.778 0.636 | 0.908 0.789 0.657 |
| 5                   | 0.584 0.286 0.086 | 0.643 0.346 0.132 | 0.662 0.367 0.153 |
| 0                   | 0.123 0.012 0.000 | 0.216 0.031 0.001 | 0.248 0.040 0.001 |
| -1                  | 0                 | 0.068 0.004 0.000 | 0.097 0.006 0.000 |
| -1.3                | 0                 | 0                 | 0.053 0.002 0.000 |

(`check.ts` section 1.) A cloud at 1.5 km sees the sun's centre until 1.243 degrees below the horizontal, at 2.1 km
until 1.471 (`acos( R / ( R + h ) )`, about `sqrt( 2 h / R )`). A sun set by lever between ground sunset and that
depression lights the clouds with a deep red sun while the ground is in the Earth's shadow. For world_1 (elevation
25), the anchored cloud-base colour is the mission's `Sun.color` times 1.020, 1.043, 1.100 per channel (the table's
25-degree row, base over ground).

```ts
// Excerpt of work/time-of-day/check.ts (run under Bun, 2026-11-10); `ATM` holds the pmndrs-sky-params values.
/** Ozone tent: rises from 10 km to 25 km, falls to 40 km. */
const ozoneDensity = (hKm: number) =>
  Math.min(1, Math.max(0, hKm < 25 ? hKm / 15 - 2 / 3 : 8 / 3 - hKm / 15));

/** cos of the zenith angle of the geometric horizon seen from altitude h (0 on the ground, negative above). */
export const horizonCosZenith = (hKm: number) => {
  const k = ATM.bottom / (ATM.bottom + Math.max(hKm, 0));

  return -Math.sqrt(Math.max(0, 1 - k * k));
};

/** Transmittance from altitude hKm toward a sun at `elevationDeg`: RGB 0 to 1; 0 once the planet hides it. */
export const sunTransmittance = (
  hKm: number,
  elevationDeg: number,
  steps = 40
) => {
  const r = ATM.bottom + hKm;
  const mu = Math.sin(elevationDeg * DEG);

  if (mu < horizonCosZenith(hKm)) return [0, 0, 0] as const;

  const tMax =
    -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + ATM.top * ATM.top));
  const sinZ = Math.sqrt(1 - mu * mu);
  const od = [0, 0, 0];
  let previous = 0;

  for (let s = 0; s < steps; s += 1) {
    const t = (tMax * (s + 0.3)) / steps;
    const dt = t - previous;

    previous = t;
    const h = Math.hypot(t * sinZ, r + t * mu) - ATM.bottom;
    const dr = Math.exp(-h / ATM.rayleighScale);
    const dm = Math.exp(-h / ATM.mieScale);
    const dozone = ozoneDensity(h);

    for (let c = 0; c < 3; c += 1) {
      od[c]! +=
        (ATM.rayleigh[c]! * dr + ATM.mieExt[c]! * dm + ATM.ozone[c]! * dozone) *
        dt;
    }
  }

  return [Math.exp(-od[0]!), Math.exp(-od[1]!), Math.exp(-od[2]!)] as const;
};
```

### 1.4 The sky (ADR 0025, with its review's conditions)

`@pmndrs/sky` 0.6.0 draws the background (ADR 0025 compares it with r186 `SkyMesh` and a custom TSL Hillaire sky,
and keeps the custom sky as the fallback). Configured for this game, as the review's conditions require:

- **Construction:** `enableAerialPerspective: false` (R3: it defaults to true and would allocate its 32x32x32 volume
  and compile its compute even if never dispatched); the Modern fog owns distance.
- **One background mode** (R4), picked by the first task with its reason: the library's live sky mesh (a sky-view
  table tap per sky pixel, plus transmittance, the grade and the Milky Way at night), attached with
  `{ background: false, environment: false }` and the library cube at 16 per face; or the library's cube as
  `scene.background` (one cube tap per pixel).
- **The PMREM is unused but runs (R2).** The library always builds its PMREM and runs it after each of its cube bakes
  (about 1.1 ms on r186's atlas, `pmndrs-sky-pmrem`): a load-time pass, and again on a lighting change, never per
  frame. The port does not read it.
- **Bakes:** `setSunDirection` from the sky state (its azimuth is a compass bearing from the library's `north` unless
  `raw` is set: a unit test checks the sky's sun against the lighting seam's sun, R8), then
  `Sky.update( fixedHeightCamera, SHARED_OPTS )` at load and on a lighting change only (R6: a shared options object,
  since omitting it allocates one per call). The first bake renders all three tables (transmittance 256x64,
  multi-scattering 32x32, sky-view 192x108; `pmndrs-sky-luts`), the cube and the PMREM.
- **The view height is held fixed** at the map's mean terrain height through that stand-in camera: the library
  re-renders its sky-view table after `max( 1 m, 0.5% of altitude )` of height change and its cube after
  `max( 100 m, 2% of altitude )` (`SkyAtmosphereBaker.ts:424`, `:440`). A look comparison at the lowest and highest
  camera heights checks the `HYPOTHESIS` that the difference does not show (R8).
- **Per frame:** only `sky.stars.stars.update( gameplayCamera, pixelRatio )`, so the stars follow the real camera (R6)
  and nothing is allocated.
- **The port's sky cube** (64 to 128 per face, `reflections.md`) is rendered by the port at load from the sky plus the
  clouds (`clouds.md` section 9), then kept current for the wind as that section says. Its nine SH coefficients come
  from a 2D compute reduction over the six faces (6 x 64² texels, `sky: sh`), written to a storage buffer the ambient
  reads: no readback. It runs at load and on each lighting change (entry 8 of
  [`lighting-rebakes.md`](lighting-rebakes.md)); a wind-driven face update does not re-run it.
- **The sky dome's own colours** are look values tuned toward the map's original painted skybox (D4).
- Install exactly (`-E`), ship the MIT notice, and keep one `Sky` across restarts or pass the leak check (R9).

### 1.5 Fog follows the sky, anchored to the mission

The fog layers' colours (`fog.md`, "Parameters": `layers[k].ambient`, `layers[k].sunColor`) are look values tuned at
the mission's sun toward the original's fog (`Sky.fogColor`). The sky supplies only their change when a lever moves
the sun:

```text
layers[k].ambient   = ambient_k at the mission's sun x skyIrradiance( horizon, now ) / skyIrradiance( horizon, mission )
layers[k].sunColor  = sunColor_k at the mission's sun x T( layer height, mu ) / T( layer height, mu0 )
sky term at the horizon = the sky's own colour at the horizon (a look value tuned toward the painted skybox)
```

At the mission's sun both ratios are 1, so the fog is exactly its tuned look. Both are `live` parameters already: a
uniform write at load and on a lighting change, no rebuild.

### 1.6 Exposure per time of day

The reference sets exposure on the CPU (`port-tone`, `reference-frame.md`, "Tone and grade"); Tsushima's exposure is
illuminance-based (`patry-2021`). At load and on a lighting change:

```text
E        = luminance( sunColour( 0, mu ) ) x max( mu, 0 ) + luminance( ambient( up ) ) + moon and night fill
exposure = clamp( ( E_mission / E )^p, exposureMin, exposureMax )       p = 0.7 (proposal)
```

At the mission's sun the exposure is 1, so the anchored look is unchanged; a lever-moved sun near dusk or at night
reads darker than noon because `p` is below 1 (a partial adaptation). The result multiplies the existing
`tone.exposure` lever (`tone-params.ts`), which stays the artist's trim. Flashes, explosions and the sun's specular are
**not** in `E`: a flash should read as a flash. The Purkinje shift of `patry-2021` is an optional grade for night
looks, after ADR B.

## 2. Clouds and sky follow the time of day

Owner (2026-11-10): "if it's sunrise, clouds receive pink-ish light underneath and gradient to blue hue at the top".
Four changes to `clouds.md`, each per level, all computed at load and on each lighting change.

### 2.1 Sun colour at the cloud's altitude

The clouds' `sunColour` (today the mission's `Sun.color`, `clouds.md` section 1) becomes two uniforms set at load,
anchored to it (section 1.3): `sunColourBase = missionSunColour x T( base, mu ) / T( 0, mu0 )` and
`sunColourTop = missionSunColour x T( top, mu ) / T( 0, mu0 )`, interpolated by
the height fraction `f` in the cloud (0 base, 1 top). Medium, High and Ultra march and know `f` per sample. On Low
the view hits one height (the shell), so a true `f` does not exist; to keep the owner's base-to-top gradient visible
there, Low uses a **stand-in** (proposal): `f_low = ( 1 - G ) x ( 1 - |v.y| )^2`, with `G` the baked thickness
(0 to 1) and `v` the view direction. Thin edges of a cloud and clouds seen low over the horizon, where the eye sees
their sides and tops, take more of the top's light; thick centres seen from below keep the base's. One multiply-add,
no extra tap; its look is checked on the section 2.6 frames.

### 2.2 The sun below the cloud's horizon

When the sun's elevation `e` is below 0 but above `-acos( R / ( R + h ) )`, light reaches the cloud **from
below**.

| Level         | Sun optical depth with `l.y` below 0                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Low, Medium   | The load-time bake's march (`clouds.md` section 3, channel B) leaves the layer **through whichever face it reaches**: upward until it rises above the thickest column, downward until it falls below the base. It is baked from the mid-column. The shader scales it by height: `d( f ) = B x 2 ( 1 - f )` with the sun above, `B x 2 f` with the sun below (proposal), so bases are lit and tops self-shadowed when `l.y` is below 0 |
| Medium        | Its 8 to 16 live self-shadow steps (`clouds.md`, "Medium") march toward `l` whatever its sign, and stop at the base as at the top                                                                                                                                                                                                                                                                                                     |
| High, Ultra   | The slab march's sun samples go toward `l` and stop at either slab face; no special case                                                                                                                                                                                                                                                                                                                                              |
| Cloud shadows | Off when the sun is below the **ground's** horizon: the shadow term is `mix( 1, shadow, sunDiscVisible( e ) )`, so it fades with the sun's disc and the ground is lit only by the sky and the night fill                                                                                                                                                                                                                              |

Below `-acos( R / ( R + top ) )` every cloud is in the Earth's shadow and lit only by its ambient (section 2.3) and
the night fill.

### 2.3 Ambient by height in the cloud

The clouds' `ambientColour` (today `Sun.ambient`) becomes three irradiances set at load (section 1.4), whose **shape**
comes from the sky SH and whose **level** is the mission's (D4): `up` (normal +y, the zenith's blue), `side` (the mean
of four horizontal normals, the horizon's colour) and `down` (the terrain's mean albedo times the ground's sun and sky
irradiance: the ground bounce), each scaled per channel by

```text
k = missionAmbient / ( ( up_sh + side_sh + down_sh ) / 3 )            evaluated at the mission's sun
up = k x up_sh,  side = k x side_sh,  down = k x down_sh
ambient( f ) = mix( 0.5 x ( side + down ), up, smoothstep( 0, 1, f ) ) x ambientGain x A
```

so the three average to the mission's `Sun.ambient` while keeping the sky's blue-above, warm-below split. `k` is
computed at the mission's sun and kept when a lever moves the sun, so the ambient then changes with the sky. `A` is the
baked transmittance up through the column (`clouds.md` section 3), unchanged. At a low sun the top takes the zenith's
blue and the base the warm horizon and ground, which with section 2.1's red sun from below gives the owner's "pink-ish
underneath, blue at the top".

```ts
// Cloud lighting at height fraction `f` (reference sketch, not run; TSL from 'three/tsl').
const sunCol = mix(sunColourBase, sunColourTop, f);
const amb = mix(ambSide.add(ambDown).mul(0.5), ambUp, smoothstep(0, 1, f))
  .mul(ambientGain)
  .mul(tap.a);
const lit = sunCol
  .mul(sunGain)
  .mul(sunScatter(depthAt(f), cosTheta))
  .add(amb);
```

### 2.4 The sky and the horizon fog agree

The sky draws dawn, day, dusk or night from the same sun; the clouds' horizon blend (`clouds.md` section 6) takes its colour from the fog (section 1.5), whose horizon term is the sky's own horizon colour. Sky, clouds and
fog therefore agree at the horizon for every sun.

### 2.5 What the clouds bake, and when

| What                                                                 | Depends on                | When                                                                             |
| -------------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------- |
| R, G, A of the cloud map (density, thickness, ambient transmittance) | Shape, the map's coverage | At load (`clouds.md` section 3); again on a shape lever                          |
| B (sun optical depth)                                                | The sun                   | At load, in the same bake; again on a sun or coverage lever change (section 3.3) |
| Sun colours, ambient, fog colour                                     | The sun, sky              | At load, as uniforms; never baked into a texture                                 |
| High sky map slices                                                  | Shape, camera, wind       | As `clouds.md` (32 frames per map)                                               |
| Cloud shadow map (High, Ultra)                                       | Sun, shape                | At load; scrolled with the wind (section 5)                                      |

### 2.6 Oracle for the time-of-day clouds

In a fixed dawn frame (the sun set by the `sky` levers to the mission's azimuth at elevation 2 degrees, manual clock, wind 0, Clouds at each level), sampling cloud
pixels by their height fraction from the cloud depth: the mean R/B of cloud bases (`f` below 0.2) is at least 1.5
times that of cloud tops (`f` above 0.8), and the tops' R/B is lower than the same tops' with the sun at elevation
60 degrees). On Low, where `f_low` stands in, the same comparison holds on `f_low`'s bins, and the base R/B at dawn is
at least 2 times its noon value.

## 3. The bakes, per lighting change

### 3.1 What each sun-dependent bake does now

Every bake on the other pages runs at load and again on each lighting change event (D2,
[`lighting-rebakes.md`](lighting-rebakes.md)); its input comes from the simulation's sky state (the mission's `Sun` by
default), and its colours stay anchored to the mission's constants (D4).

| Bake (page)                                             | Input before                          | Input now                                                                                                  | When                                                    |
| ------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Static sun shadow (`lighting-shadows.md` 2)             | Mission `Sun` direction               | The sky state's sun direction                                                                              | At load; on a change with the `Sun` bit                 |
| Cascaded shadows (`lighting-shadows.md` 1)              | Mission `Sun` direction               | The sky state's sun (or moon) direction                                                                    | Every frame, as specified                               |
| Cached far cascade (`lighting-shadows.md` 1, "Caching") | Fixed sun                             | Fixed for the match                                                                                        | As specified                                            |
| Volumetric shadow map (`volumetrics.md`)                | Mission `Sun` direction               | The sky state's sun direction                                                                              | As specified                                            |
| Sun light colour (`lighting-shadows.md`)                | Mission `Sun.color`                   | Anchored: `Sun.color` at the mission's sun, `x T( 0, mu ) / T( 0, mu0 )` otherwise (1.3), or the moonlight | At load                                                 |
| Sky ambient (`global-illumination.md` 1)                | Skybox projected to SH, `Sun.ambient` | `Sun.ambient` level, the sky cube's SH shape (1.4, 2.3)                                                    | At load                                                 |
| Terrain sky visibility (`global-illumination.md` 2)     | Height grid                           | Static geometry (BVH); not the sun                                                                         | At load only (geometry-only)                            |
| Probe GI (`global-illumination.md` 3)                   | Mission sun, skybox misses            | The sky state's sun, anchored colour; misses read the new sky cube                                         | At load; on each lighting change (baked, not per frame) |
| Sky cube (`reflections.md`, `clouds.md` 9)              | The Classic skybox                    | The Modern sky plus clouds                                                                                 | At load; faces for the wind as `clouds.md`              |
| Cloud map B, cloud shadow map (`clouds.md` 3, 8)        | Mission `Sun`                         | The sky state's sun                                                                                        | At load                                                 |
| Fog colours (`fog.md`)                                  | Look colours                          | Tuned at the mission's sun, times the sky's ratio for a moved sun (1.5)                                    | At load                                                 |

### 3.2 Load-time cost

All **estimates** from texel and tap counts, host GPU (`frame.md`, "GPU budget"); measured by the first task, which
records them in the load profile.

| Bake                                                     | Work                                                                                                   | Estimate               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------- |
| Sky tables, the library's cube and its PMREM (R2)        | Tables 0.2 ms, cube 0.3 ms, PMREM about 1.1 ms on an M5 Pro (`pmndrs-sky-roadmap`, `pmndrs-sky-pmrem`) | under 2 ms             |
| Port's sky cube (6 faces of 128) and SH reduction        | 6 small renders, 98k texels reduced                                                                    | under 0.5 ms           |
| Static sun shadow (512², 8 rays to the sun disc)         | 2.1M BVH any-hit rays                                                                                  | to be measured (T-320) |
| Cloud map B (1024², 32 steps)                            | 33M taps                                                                                               | about 0.3 ms           |
| Cloud shadow map (512², 32 steps through the 3D density) | 8M 3D taps                                                                                             | about 0.1 ms           |
| Sun colours, exposure (CPU)                              | 3 marches of 40 steps                                                                                  | negligible             |

A few milliseconds of GPU at load, behind the loading screen, with the compute pipelines compiled by
`compileComputeAsync` before the first dispatch (as `clouds.md` section 3).

### 3.3 Changing the sun or the weather in a running match (developer levers)

Owner (2026-11-10): "a developer might run a console command to update the sun position in an existing match that
already calculated it before, that means that all the calculations must re-run. But again, it won't happen over time
as time passes, but only once each time we change the lever value, by either using the inspector, or a console
command."

**The levers** (debug and development builds only, INV-LEVERS-001 and INV-LEVERS-002; `docs/architecture/levers.md`).
Group `sky`: `sky.azimuth` (0 to 360) and `sky.elevation` (-30 to 90). Group `weather`: `weather.coverage` (0 to 1)
and `weather.wetness` (0 to 1). Each change sends the `SetSky` simulation debug command (section 1.1, D11), so the
sky lives in the hashed state; a local debug match only, read-only against a peer. The renderer starts the registry
when the frame's `skyRevision` changes. Set from the Inspector's panel or the console:

```js
// ?match&debug&preset=modern (add &inspector for the panel)
await window.botzin.levers.setMany({ 'sky.azimuth': 95, 'sky.elevation': 2 });
await window.botzin.levers.set('weather.coverage', 0.8);
```

Nothing moves over time: there is no clock and no per-frame motion. A value changes only when a developer sets it
or (owner answer 11) a gameplay event changes the sky state, and each change re-runs its dependents once.

**The scheduler, the dependency table, the debounce, the frame budget, the blend and the memory** moved to
[`lighting-rebakes.md`](lighting-rebakes.md) (ADR 0028). In short:

- `SKY_DEPENDENTS` is now `LIGHTING_DEPENDENTS`, which adds the static sun shadow, the cached static shadow maps,
  probe GI and the static light list to this page's entries.
- An Inspector drag or a burst of events is debounced (`rebake.debounceMs`, `rebake.maxWaitMs`), replacing this
  section's earlier coalescing rule.
- Every rebake runs in chunks under `rebake.frameBudgetMs` into target copies while the old result stays on screen,
  then crossfades over `rebake.blendMs`. This replaces both the earlier one-frame mode and the `sky.sliced` mode with
  its single swap.
- The target and previous copies exist in every build, because gameplay events can happen in production.
- Probe GI is a bake with fixed ray sets, so it needs no history reset and no settle: a rebake equals a fresh load.

**The weather levers** use the same command and scheduler: `weather.coverage` sets the `Coverage` bit and
`weather.wetness` the `Wetness` bit. On a map without rain, `weather.wetness` builds nothing (the resources do not
exist) and the lever is hidden.

## 4. Weather: each map's own, modernised

### 4.1 Which maps have what

| Map                                       | Original weather (`botzin-missions`)                                                                             | Classic       | Modern                                                                                                                                                                                  |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| iceland                                   | `Precipitation(Rainz)`, `HeavyRain`: 1,500 drops in a 50 m box, `dropSize 0.75`, splash texture, `doCollision 0` | Drawn (T-196) | White flakes with depth-tested contact (T-480), overcast cloud description                                                                                                              |
| swamp, deadcolony                         | `Lightning(LightBoltz)`, `LightningStorm`: 5 strikes per minute in a 500 or 400 m box, `chanceToHitTarget 1`     | T-203 (open)  | Flashes in the clouds and the fog, the ground lit, the modern bolt (4.4, 4.5); the map's own fog, seeded from its mission and breathing with the storm (4.6); a storm cloud description |
| world_1 to world_5, Islands, metalworld_2 | None                                                                                                             | None          | None; the map's cloud description only                                                                                                                                                  |

**Cloud coverage and overcast** follow the map's cloud description (`clouds.md` section 1), one per map, authored as
a look value: a rain or storm map's description is overcast, the others are what their designer sets. There is no
weather chain and no transition during a match.

### 4.2 Rain

**Options compared** (the most performant parallel option per level):

| Option                                                                 | Parallel shape                         | Cost (estimate, 1080p host)                                   | Look                                                    |
| ---------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------- |
| Screen-space composite: 3 scrolled layers at depths, depth-tested      | Fragment, full screen                  | about 0.02 ms (3 taps and one depth read a pixel)             | No parallax; reads as rain in motion (`tatarchuk-2006`) |
| Compute-simulated instanced streaks (`three-rain-r186`, `port-precip`) | 1D compute over drops, instanced quads | update 0.01 ms per 10k drops; draw fill-bound, 0.05 to 0.3 ms | Parallax, wind slant, lit by the sky; splashes possible |
| Both: near streaks, far layers                                         | as above                               | sum                                                           | Best                                                    |

**Per level** (the Weather setting): Low, the composite only; Medium, 8,000 streaks in a 40 m box around the camera,
no splashes; High, 20,000 streaks, a 1,024-splash pool; Ultra, 40,000 streaks plus the far composite layer, a
4,096-splash pool (proposal; Classic's `HeavyRain` is 1,500 drops in a 50 m box; the r186 example runs 50,000; AC4 up
to 320,000 on consoles, `wronski-ac4-2014`). The drops' size, speed range and texture start from `HeavyRain`'s values,
so Modern rain is the map's rain, denser and lit.

- **Simulation.** One 1D dispatch per frame over the pool (workgroup 64): `position += ( fall + wind x slant ) x dt`
  with `dt` the frame time (the r186 example adds a fixed velocity per frame, which breaks at 144 fps); the box wraps
  around the camera as the stock rule does (`port-precip`). Respawn from a hash of the drop index and its respawn
  count, as the Classic drops do.
- **Collision.** A drop below the terrain height (a bilinear read of the height grid copy the shell already uploads
  for sky visibility) or below the water plane respawns, and, with splashes on, claims a slot in the splash ring by
  `atomicAdd` on a counter modulo the pool size (fixed pool, oldest overwritten). Classic has no collision
  (`doCollision 0`); Modern's splashes use `HeavyRain`'s own `splashTexture` and `splashMS` 250.
- **Ripples.** A drop that hits water writes a stamp into the water's ripple simulation (`water.md`, section 11)
  through the same stamp buffer as other presentation events; at most `weather.rippleStampsPerFrame` per frame, the
  rest dropped. Where the Water level has no ripple simulation (Low), Lagarde's procedural ripple normal (four layers
  enabled by intensity, `lagarde-2013-rain`) is added to the water normal.
- **Draw.** One instanced mesh of thin quads aligned to their velocity, alpha-blended, no depth write, lit by the sky
  ambient; the streak length is the drop's motion over 1/60 s so it does not depend on the frame rate.
- **Rain slant** follows the eased gameplay wind (section 6).

### 4.3 Wet ground and fog (rain maps only)

- **Wetness** is constant for the match on a rain map (it rains from start to end): `w` = the map's rain intensity
  (1 at full intensity). Through a Modern material hook (as the water's hooks, `water.md` section 7), terrain and props take
  `albedo x mix( 1, 0.3, w x porosity )` and `roughness x mix( 1, 0.4, w )` (Lagarde's albedo and gloss factors,
  `lagarde-2013-rain`; the gloss factor 2.5 read as roughness 0.4, proposal). The materials are diffuse today; the
  roughness matters only where a specular term exists (the terrain's sun specular).
- **Puddles** (High, Ultra): where the terrain is concave (the sky-visibility texture's bent normal and a curvature
  term), a puddle mask blends to water: roughness 0, F0 0.02, flat normal, the sky cube and the screen reflection of
  `reflections.md`. Baked once at load from the height grid and the sky-visibility texture; the map never changes
  (T-143), so it is never re-run.
- **Fog.** The rain map's fog layers carry their own density (look values, seeded from the mission, section 4.6);
  the rain raises the density near the ground by the `weather.rainFogGain` lever (section 4.6). Nothing changes over
  the match.
- Maps without rain build none of this.

### 4.4 Thunder and lightning (swamp, deadcolony)

**Timing and places follow T-203 (D9).** T-203 ports the original's strike schedule (every `60 / strikesPerMinute`
seconds, a random point of the object's box or the highest damageable object within `strikeRadius`; `tge-lightning`
`:559-566`, `:717-830`) from the simulation's seed and clock, or into the simulation if strikes affect the game. Each
strike reaches the renderer as a presentation event with its time, ground point and bolt seed. Modern draws from the
same event:

- **Strokes.** The original builds three bolts per strike, each appearing after a random `renderTime` of 0 to 0.25 s
  and living 1 s with a 0.2 s fade (`tge-lightning` `:664-685`). Modern's flash envelope has one stroke per bolt at the
  same `renderTime`, each a 30 ms rise and a 60 ms fall (proposal), so the flashes flicker with the bolts the player
  sees.
- **Thunder** at `distance / 330` s after the strike (`tge-lightning` `:534`, owner: "the original"); the sound is the
  audio's job (T-203).
- **In-cloud flashes between strikes** (owner: "yes, flashes inside clouds for thunder as realism"): section 4.5.

```ts
// Excerpt of work/time-of-day/check.ts section 6 (run under Bun), there named `strikeEnvelope`.
/** The flash envelope at `t` seconds after a strike, from its bolts' render times (T-203); proposal shape. */
export const flashEnvelope = (
  renderTimes: readonly number[],
  t: number,
  rise = 0.03,
  decay = 0.06
) => {
  let sum = 0;

  for (const start of renderTimes) {
    const u = t - start;

    if (u >= 0)
      sum += Math.min(1, u / rise) * Math.exp(-Math.max(0, u - rise) / decay);
  }

  return Math.min(sum, 1.5);
};
```

**The options for lighting with a flash** (owner: point lights "or whatever more performant multi dimensional shader
compute parallel option is best for webgpu"):

| Option                                                                     | Where it lights                           | Cost (estimate, host 1080p)                                                                                                                                                                                                                             | Problem                                                                                                                                     |
| -------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) three.js `PointLight` per flash                                        | Lit materials                             | A light added or removed changes the lights node's cache key and rebuilds every lit material (`LightsNode.js:146-175`); a fixed pool at intensity 0 avoids the rebuild but every lit fragment pays every pooled light, about 0.05 ms per light at 1080p | Rebuild hitches, or a permanent per-fragment loop; does not light the clouds                                                                |
| (b) Clustered or tiled light list (`ClusteredLighting`, the light buffer)  | Lit materials, only where a light reaches | The Modern light buffer (`lighting-shadows.md` 5) already draws one screen rectangle per light: a flash is one more rectangle, which for a 1 km radius covers the screen: one full-screen additive pass at pre-pass scale, about 0.03 ms                | None for the ground; does not light the clouds                                                                                              |
| (c) Injection into volumes: a 2D cloud-space flash map, and the fog volume | Clouds, fog                               | Flash map: 256² texels, at most 4 flashes, 4 cloud-map taps per flash: 1M taps, about 0.01 ms, only while a flash is live. Fog volume: two distance terms per cell in the integrate pass, under 0.02 ms                                                 | Must stay out of every history (fog volume, High map, Ultra reprojection), so the flash is added per frame, never injected into the history |
| (d) Uniform lifts for Low                                                  | Sky, ambient, rain, clouds                | A few uniforms; zero per-fragment work beyond what already runs                                                                                                                                                                                         | No local falloff on the ground                                                                                                              |

**Chosen per level:**

| Level  | Clouds                                                                                            | Ground and props                                                   | Fog                                                                                               | Bolt                              |
| ------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | --------------------------------- |
| Off    | —                                                                                                 | —                                                                  | —                                                                                                 | The Classic bolt (T-203)          |
| Low    | (d) + an analytic glow in the cloud shader for at most 2 flashes (uniform array, sky pixels only) | (d) ambient lift: the hemisphere/SH ambient times `1 + lift x env` | (d) layer ambient lift, tinted by the flash colour, plus the closed form's directional glow (4.6) | Ribbons, no glow                  |
| Medium | (c) flash map 128²                                                                                | (b) one light-buffer rectangle per live flash, 2 reserved slots    | A point in-scatter term per step of the per-fragment march (Medium has no volume; 4.6)            | Ribbons with bloom                |
| High   | (c) flash map 256², composited after the High map (never into its slices)                         | (b) as Medium                                                      | (c) flash term in the volume's integrate                                                          | Ribbons with bloom, more branches |
| Ultra  | (c) flash map 512², composited after the per-pixel march (never into its reprojection)            | (b) as Medium                                                      | (c) as High                                                                                       | As High                           |

**The flash map.** For each texel of a cloud-space window over the `Lightning` object's box (centred on it, in the
cloud map's tile coordinates), the scalar in-cloud light from the live flashes:

```text
F( p ) = sum over flashes k of env_k( t ) x I_k x T( q_k -> p ) / ( |p - q_k|^2 + r0^2 )
T( q -> p ) = exp( -sigma x sum over 4 taps j of R( x_j ) x G( x_j ) x thickness x |p - q| / 4 / thickness_ref )
```

`q_k` is the flash point: the cloud layer's base above the strike's start point (the bolts start at the box's top
within `boltStartRadius` of the strike, `tge-lightning` `:664-675`), moved into the nearest dense column (R above 0.5);
`p` the texel's column at mid-height; the four taps of the cloud map (density R and thickness G) approximate the
optical depth between them; `r0` (100 m) keeps the peak finite. One `r16float` channel, because every flash has the
same colour (`weather.flashColour`, a look value, starting from `LightningStorm`'s `color`). The cloud draw adds
`flashColour x F x flashGain x alpha x phase` with an isotropic phase plus a mild forward lobe toward the camera,
since light inside a dense cloud is scattered many times.

```ts
// sky: the flash map, a 2D dispatch over the window (reference sketch, not run).
const flashes = uniformArray(new Array(4).fill(new Vector4()), 'vec4'); // xyz cloud point, w env x I; fixed size
const flashMap = Fn(() => {
  const cell = ivec2(globalId.xy);

  If(cell.x.greaterThanEqual(SIZE).or(cell.y.greaterThanEqual(SIZE)), () => {
    Return();
  });
  const p = windowToWorld(vec2(cell).add(0.5)); // metres, cloud mid-height
  const sum = float(0).toVar();
  Loop(4, ({ i }) => {
    const f = flashes.element(i);
    If(f.w.greaterThan(0), () => {
      const d = p.sub(f.xyz);
      const depth = float(0).toVar();
      Loop(4, ({ i: j }) => {
        const x = f.xyz.add(d.mul(float(j).add(0.5).div(4)));
        const c = texture(cloudMap, worldToTile(x.xz)).level(2); // R density, G thickness
        depth.addAssign(c.r.mul(c.g));
      });
      const t = exp(depth.mul(sigmaThicknessOver4).mul(length(d)).negate());
      sum.addAssign(f.w.mul(t).div(dot(d, d).add(R0_SQUARED)));
    });
  });
  textureStore(flashTexture, cell, vec4(sum)).toWriteOnly();
})()
  .compute([SIZE / 8, SIZE / 8], [8, 8])
  .setName('weather: flash map');
// Dispatched only on frames with a live flash; otherwise the texture is cleared once and the readers skip it.
```

**On the ground (Medium up).** Each live flash is one instance of the Modern light buffer at the flash point, with
intensity `env x I x T_down` (`T_down` the cloud map's transmittance from the flash to the base) and radii large
enough to reach the camera's view (`r1` 2 km). Two slots of the pool are reserved for flashes so they never steal an
explosion's light; the cost is one full-screen rectangle per live flash. No shadow: light from a broad cloud base is
soft. Strikes are 12 s apart at 5 per minute, so at most one strike's flashes are live at a time.

**The modern bolt.** From T-203's bolt (the original's three bolts of 10 major and 4 minor nodes with 30 and 15
degree limits, `strikeWidth`, `color` and `fadeColor`; `tge-lightning` `:664-685`), the same polyline drawn as
camera-facing ribbons at high radiance so bloom gives the glow, with extra fine branches on High and Ultra
(`tutsplus-lightning`). The vertex buffer is fixed (256 segments, proposal), filled when the strike starts; nothing
is allocated per strike.

**Exposure and bloom.** Flashes are excluded from the exposure (section 1.6), so they read as flashes; the tone curve
does not change.

**Photosensitivity (D10).** "Reduce flashing" is off by default (owner) and the WCAG 2.3.1 cap applies only when it is
on, so the default look follows the original's strikes. With it on: the strokes of a strike collapse into one smooth
pulse of at least 0.3 s, the full-screen terms (ambient lift, light-buffer flash, sky lift) are capped at 8% of
relative luminance, below the 10% general flash threshold (`wcag-231`; 200 seeded strikes gave 0 flashes per second at
a lift of 0.08, `check.ts` section 6), and bolts are drawn without flicker. With it off, the risk is bounded by the
original's rate and shape: strikes are 12 s apart, and one strike's three bolts start within 0.25 s, so its
full-screen flashes cannot exceed three; over 200 seeded strikes at a lift of 0.5 the worst one-second window held 3
flashes (`check.ts` section 6), which is WCAG 2.3.1's limit, not above it. The settings screen states that the option
exists. The in-cloud flashes between strikes share that window; section 4.5 schedules them so the count stays at 3
or below.

### 4.5 In-cloud flashes between strikes (swamp, deadcolony)

Owner (2026-11-10): "yes, flashes inside clouds for thunder as realism". The original has none; Modern adds them on
storm maps only.

- **What they are.** Local glows inside the cloud layer, written into the same flash map as the strikes' flashes
  (section 4.4) and composited the same way, and the same point's light in the fog around it (section 4.6). **No
  bolt, no ground light, no global ambient or sky lift**: they light the clouds and the fog near them only (owner,
  2026-11-10: "fog and volumetrics should also react to weather flashing"). On Low they use the analytic cloud glow
  and the fog's directional glow (two uniform slots shared with strikes).
- **Schedule** (proposal): a Poisson process at `weather.cloudFlashRate` 6 per minute over the `Lightning` object's
  box, from a counter-based stream of the simulation's seed (`state.rng.seed` with its own stream key, read only) and
  the simulation clock, so every peer sees the same flashes and nothing feeds the simulation. A candidate is dropped if
  it falls within 1 s before a strike or within 1 s after a strike's last bolt, or within 1 s of the previous
  in-cloud flash. Each flash has 1 or 2 strokes, 80 to 200 ms apart, with the strike's stroke shape (30 ms rise, 60 ms
  fall) and a gain of 0.3 to 0.6 of a strike's (look values). Its point is a seeded dense column (R above 0.5) inside
  the box, at mid-layer, so it lights the cloud around it from inside.
- **Combining with strikes.** Both write into the flash map's at most 4 slots; a strike takes priority over an
  in-cloud flash for a slot. The envelope of each slot is its own; the map sums the slots.
- **Photosensitivity.** In-cloud flashes are not full-screen lifts, but a glow 300 m across seen from 2 km subtends
  about 0.07 sr (`pi x 0.15^2`), more than WCAG's 0.006 sr area limit (`wcag-231`), so a visible one counts as a
  flash where it changes relative luminance by 10% or more. Lighting the fog (section 4.6) widens the lit area, up to
  the fog glow's radius around the flash point, and makes more of them count; it does not change the count below,
  which already treats every stroke as full-area. The schedule above keeps every one-second window at three
  flashes or fewer even counting every stroke, strikes' and in-cloud, as full-area: over five seeded 10-minute storms,
  about 39 in-cloud flashes per 10 minutes and a worst window of 3 (`check.ts` section 7; with a guard of only 0.5 s
  before a strike, the worst window was 4). With "Reduce flashing" on, an in-cloud flash is one smooth pulse
  whose glow changes the cloud's relative luminance by less than 10%.

### 4.6 Fog and volumetrics follow the map's weather

Owner (2026-11-10): "Fog and volumetrics should also react to weather flashing and color. Like thunder etc, swamp has
more foggy vibe etc." The mood comes from **the original's data, enhanced, not invented**.

**Each map's fog is seeded from its mission.** The `Sky` object of each mission
(`work/scripts/embedded/base/data/missions/<map>.mis`; `botzin-missions`):

| Map        | `fogDistance` | `visibleDistance` | `fogColor`     | `fogVolume1` (distance, min, max height) | `fogStorm1` | `fogVolumeColor1`             | Lines | Modern layers seeded                                                                                                            |
| ---------- | ------------- | ----------------- | -------------- | ---------------------------------------- | ----------- | ----------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------- |
| swamp      | 200           | 500               | 0.4 0.4 0.5    | 15 10 41                                 | 0           | 0.7 0.7 0.7, alpha garbage    | 34-45 | A distance layer in `fogColor`, and a dense ground-mist layer with floor 10 m and ceiling 41 m                                  |
| deadcolony | 55            | 800               | 0.43 0.43 0.35 | 700 0 700                                | 0           | 0.45 0.45 0.35 (yellowish), 1 | 33-44 | A thick yellow haze from 0 to 700 m in the volume's colour, from the haze start `fogDistance` 55 m (as `world-fog.ts` reads it) |
| world_1    | 300           | 500               | 0.82 grey      | 300 0 71                                 | 1           | 128 128 128, alpha garbage    | 35-46 | The distance layer only: a storm volume starts at percentage 0 and nothing raises it                                            |
| iceland    | 300           | 500               | 0.82 grey      | 300 0 71                                 | 1           | 128 128 128, alpha garbage    | 35-46 | As world_1                                                                                                                      |

- **Mapping.** `fog.md` ("Where it lives") already derives a map's default layer list from its Classic fog (colour
  and visible distance). This extends it: a live `fogVolume1` (`fogStorm1` 0, or a storm volume whose percentage is
  above 0) becomes a layer with `floor` and `ceiling` at its minimum and maximum height and a density from its
  visible distance (`fb.factor = 1 / ( visibleDistance x visFactor ) x percentage`, stock `sceneState.cc:784-789`);
  a storm volume at percentage 0 adds nothing, as `research/sky-water.md` ("Fog bans") records for world_1. The fog
  bans of `sky-state.ts` (`skyBans`) keep reading the same volume heights for the sky, so the bans and the layers
  agree.
- **Colours are anchored, as the light's are (D4).** A layer's colour at the mission's sun is the mission's
  `fogColor` or, for a volume layer, its `fogVolumeColor` RGB; the sky's ratios of section 1.5 apply only for a moved
  sun.
- **Reading `fogVolumeColor`.** Its fourth value is garbage in several missions (swamp's `-2.2e38`, `swamp.mis:43`).
  Stock Torque never uses it: the server sends only the red, green and blue (`unpackUpdate`, `sky.cc:364-366`), and
  the band list replaces the alpha with distance times factor (`sceneState.cc:853-861`). The port reads the RGB only
  and ignores the alpha. An RGB outside 0 to 1 (world_1's and iceland's `128`) is not a colour; the port then uses
  `fogColor` (proposal; those volumes are storm volumes at percentage 0 and draw nothing anyway). Answered
  (T-455): the original never reads a volume's RGB for drawing (`world-fog-volumes.ts` `FOG_VOLUME_COLOUR_USED`,
  `bin:0x5e00f0`, `bin:0x5df920`, `bin:0x5cd890`), so the seeded volume layers take `fogColor`
  ([`fog.md`](fog.md#the-modern-fog-as-built)).
- **Volumetrics add the richness** (High, Ultra, the fog volume; `volumetrics.md`): the swamp's mist layer carries
  the volume's drifting 3D noise (`layers[k].noise`), drifting with the eased gameplay wind (section 6); light shafts
  through it come from the volumetric shadow map as on every map. Low and Medium draw the same layers without noise.

**Lightning lights the fog** (strikes and in-cloud flashes, both):

| Level       | How                                                                                                                                                                                                                                     |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Low         | The closed-form fog (`fog.md`) adds, for at most 2 flashes (the cloud glow's uniform slots), a directional glow `flashFogColour x I x env x ( 1 - T ) x lobe( d . toFlash )`; a strike also lifts each layer's ambient (4.4). No volume |
| Medium      | The per-fragment march adds a point in-scatter per step, `sigma x flashFogColour x I x env / ( dist^2 + r0^2 )`, for at most 4 flashes. Medium has no fog volume (`quality-tiers.md`), and the march keeps no history                   |
| High, Ultra | The fog volume's integrate pass adds the same point term per cell, after the history blend, never into what the next frame reprojects (`volumetrics.md`, "Lights")                                                                      |

A distant flash lights the haze around it, and the fog between the camera and a strike glows. **Colour:** swamp's
`LightningStorm` instance has `color` 1 1 1 and `fadeColor` 0.1 0.1 1 (`swamp.mis:1439-1440`), so
`flashFogColour( t ) = mix( color, fadeColor, smoothstep( 0, 1, t / tFlash ) )`, white at the stroke and blue as the
envelope falls (`tFlash` the envelope's length, proposal). No term enters a history, so nothing trails.

**The fog breathes with the storm** (storm maps; levers, look values, small by default): a slow density breathing
`density x ( 1 + weather.fogBreath x sin( 2 pi t / weather.fogBreathPeriod + phase ) )` and a darkening of the
layers' colours by `weather.stormDarken`, with `t` the simulation clock and `phase` from the simulation's seed (the
in-cloud flashes' stream, section 4.5), so every peer sees the same fog and nothing is random per client. On liquid rain maps
the rain multiplies the lowest layer's density below `weather.rainFogHeight` by `weather.rainFogGain`. These are
uniform writes per frame (breathing) or at load (the gains), and they never feed the simulation.

**Photosensitivity.** The fog glow is part of each flash's lit area and is counted with it (section 4.5); with
"Reduce flashing" on, the fog term is capped with the other full-screen terms (section 4.4).

### Particles and weather as built (T-465)

Particle quality is one feature on the pipeline (`features/particles/particles.ts`), stepped once a frame at the
pipeline's top level before `pipeline.render()` (its compute, its light submissions, its uniforms). Nothing renders
from inside the scene pass: the weather's screen stage only samples the pre-pass the pipeline draws once a frame.
`classic` builds nothing and touches no material. The feature dresses the marked particle layer materials (lit, soft,
sparks) when a level is built and in a sweep of the scene every 60 frames, which finds layers added later. A match calls
`pipeline.dressParticles()` once its combat effects are in the scene and before its warm-up draws, so the warm-up
compiles the dressed programs that play draws (T-552). Above it:

| Part                          | `low`             | `medium`                  | `high`                    | `ultra`                               | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------- | ----------------- | ------------------------- | ------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Particle layers lit           | yes               | yes                       | yes                       | yes                                   | Inverse-alpha layers times `( ambient + sun x litSunShare ) / reference`, the reference taken at the mission's light when the level is built, so the mission's frame keeps the original's look and a lever-moved sun darkens or tints them                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Soft particles                | no                | 1 m                       | 1.5 m                     | 2 m                                   | Every marked layer's alpha times `clamp( ( scene z - particle z ) / d )` against the pre-pass depth (derived at 0.5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Fogged                        | yes               | yes                       | yes                       | yes                                   | T-455's mark, unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Bloom input                   | as built by T-463 |                           |                           |                                       | Emitting particle layers (`emits`) and the sparks reach MRT `emissive` through T-463's emissive output (`markEmittedColour`); no second path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Extra GPU particles           | 0                 | 256 a fire layer          | 512 a fire layer          | 1,024 a fire layer                    | Sparks strictly over additive `fire` layers (the layer's particle datablock class, `particleEmissionOf`, carried on its `ParticleMark` as `emission === 'fire'`; never smoke, mist, bubbles, plumes or trails, T-517): a 1D compute (workgroup 64) ages a fixed pool, respawns a dead slot at a hashed live record with source alpha > 0.05 at `emberRate`, decodes its sRGB tint with a warm ember tint weighted by source alpha, caps world radius to `emberMaxSize` and screen radius to `emberMaxPixels`, soft-fades against pre-pass depth, and caps MRT `emissive` by `emberEmissiveGain`/`emberEmissiveCap`; identical look across `medium..ultra` (`embers.ts`) |
| Liquid precipitation          | 3,000 streaks     | 8,000 streaks             | 20,000 streaks + splashes | 40,000 streaks + far sheet + splashes | Below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Wet ground                    | —                 | yes                       | yes                       | yes                                   | Weather stage, below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Puddles                       | —                 | —                         | `screen` (sky)            | `screen` (sky)                        | Weather stage, below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Rain fog gain                 | yes               | yes                       | yes                       | yes                                   | The Modern fog's layer density times `1 + rainFogGain` while Modern rain draws (every layer, not only the lowest: the layer fog has no per-layer gain yet)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Ripple stamps                 | —                 | 32                        | 64                        | 64                                    | Uniform in the 40 m box (`pipeline.liquids.stamp`) where the water has a ripple field; the match's water splashes (`effects/splash.ts`, projectiles crossing and bots entering) stamp too, through `features/liquids/ripple-events.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Lightning (swamp, deadcolony) | lift              | lift + map 128 + 2 lights | lift + map 256 + 2 lights | lift + map 512 + 2 lights             | Below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

**Bot water contact (T-483; off by default since T-517).** The owner's rule of 2026-12-01: a bot stepping in or landing on water shows the original's particles at every level, as Classic draws them. The Modern contact below is kept behind the lever `particles.playerSpray` (default off, read at match load). With the lever on and above Classic Particle quality, a water-only mission draws the five contact
emitters from `player.cs:295–478,637–648` with rounded analytic silhouettes in their own instanced layers.
The entry fires the velocity-oriented emitter for 14 emitter milliseconds and the low mist for 35, once at the crossing.
Each oriented drop rises and falls on an added vertex arc, scaled by its horizontal speed and remaining lifetime.
A surface-straddling moving bot kicks a short stream at the planted foot's decal offset on its run, back or strafe
sequence triggers. Its droplets inherit movement from the bot and shrink over their authored lifetime. Foam and submerged bubbles have separate widths and opacities.
The shader feathers each edge at screen-pixel scale and fades shallow intersections over a shorter distance than
smoke. `particles.playerSprayScale` adjusts silhouette size and `particles.playerImpactLift` sets the maximum added height in metres. Player water layers alpha-blend in the scene pass at scene resolution,
use the existing WASM records and skip the extra spark pool. Hazard missions keep their authored layers. The splash ring mesh and ripple stamps
follow the existing entry decision. The legacy debug `?preset=modern` selects the bloom preset independently of Particle quality.

**Snow (T-480).** Iceland's `Rainz` object uses the white dot atlas from `HeavyRain`
(`iceland.mis:640-657`, `environment.cs:1-8`). The renderer identifies flake art by the datablock’s pack-relative
`dropTexture` in [the authored snow atlas list](../../apps/game/src/render-kit/world/snow-atlases.json).
Other drop atlases use the liquid path. Classic draws the original atlas and velocity-oriented
quads. Modern uses the same 1,500 GPU drop records, mission speeds and masses. Both looks take the sky velocity from each
simulation tick's HUD direction times its raw speed (`game.cs:1483-1507`). The HUD arrow and projectile force
use the positive sky vector. The owner requested that snow travel with this same horizontal world vector. Liquid drops retain
the original precipitation sign (`bin:0x50c8f0`, `bin:0x50f5a0`).
Between draws, the renderer integrates each wind over its duration in 32 ms ticks, including fractional ticks.
The GPU adds the horizontal displacement divided by the flake's current mass to its stored position. A restart
resets the wind history. Torque positions become scene coordinates as `(x, z, -y)`. The Modern fragment shader
reconstructs the soft white spots from the four atlas rows' measured centres, widths and peak alpha.
The owner-requested Modern size spread and sway are artistic choices. Faster flakes draw larger and
wander less. Depth testing hides flakes behind bots and terrain, and levels with soft particles fade
them at the opaque surface. At every Modern level the same compute dispatch detects a crossing of the
map's checkerboard terrain triangles before the box wraps. It excludes holes and submerged ground.
Each landing leaves three depth-tested powder grains in a small wind-biased fan for 360 ms. Each grain
follows the underlying slope as it spreads. Classic releases the receiver and landing pool.
Restart clears the landing records before the first draw of the new match. The particle levers tune lifetime
(seconds), spread and peak lift (metres), initial grain radius (metres), drift per unit of wind, and opacity.

**Rain.** The streaks are the map's own `Precipitation` rule (`HeavyRain`: speeds, masses, wind, drop size) moved by
the stock rule's compute (`scenes/match/world/precipitation.ts`) with the level's count in a 40 m box; the scene builds
them through `RainHost.setMode` and hides the Classic drops while they draw. A streak is a thin soft quad along the
fall, as long as the drop's motion over 1/60 s and `rainWidth` of the drop size wide **but never wider than about one
pixel** (`0.6 x distance x pixelAngle`), and it fades out nearer than 3 m, so a near drop reads as a thin line and never
as a broad grey quad. `low` is the same with 3,000 drops. The composite (three camera-facing sheets of procedural
streaks at 6, 16 and 40 m, depth-tested by the hardware) is now only Ultra's far sheet and the `compute-unusable`
fallback. Splashes are a stateless instanced pool: each slot lives `splashMS` (250 ms) and is reborn at a hashed screen
point on the pre-pass depth (a `textureLoad`), only on a surface facing up and inside the box, and is **kept with
probability `( d / 40 )^2 / max( cos, 0.15 )`**, its ground footprint relative to the box's edge, so the rings are spread
evenly per square metre of ground and the near ground is not crowded.

**The weather stage** (`weather-stage.ts`): one full-screen pass in the `scene` slot after the scene stage, over the
pre-pass depth and normal. Wet ground darkens an upward surface's colour toward `wetAlbedo` (0.7) by `wetness`
(Lagarde's wet albedo, read as one factor for the port's mixed materials). Puddles: flat ground (normal y above 0.95)
under a world-space value noise (cells of 6 m, so puddles stay put) above `1 - puddleCoverage` becomes still water,
F0 0.02 by Schlick over the sky cube in the reflected ray (`skyCube` when the Modern clouds publish one, else the
horizon colour); no screen march is built for puddles, so `screen` and `sky` draw the same. The flash map's light is
added in the same pass.

**Lightning.** `renderer/lightning.ts` notes every strike it begins with its end point (`flash-events.ts`); the envelope
is `flashEnvelope` of 4.4 with three strokes at times hashed from the strike's index within 0.25 s (`HYPOTHESIS`: the
spread of the bolts' `renderTime`s, not their draws). Per frame, at the pipeline's top level:

- the lift `flashGain x envelope` raises the ambient light's intensity, the lit particles and the rain (every level);
- the **flash lights** (`weather.flashLights`, 2): each live strike is submitted to the T-463 local-light sink as a
  `lightning` light 150 m above its end point with a 2 km reach and intensity `envelope x flashLightIntensity`, into the
  two slots T-463 reserves (`LIGHTNING_SLOTS`), so it lights the ground through the light buffer at Shadow quality
  `medium` and up (`flash-lights-need-light-buffer` turns them off without it);
- the **flash map** (`flash-map.ts`, 128, 256, 512 by level): a half-float map over a 2 km window centred on the camera,
  `sum of I_k x r0^2 / ( d^2 + r0^2 )` over at most 4 strikes, one compute pass a texel while a flash is live (and once
  after, to clear); the weather stage lights the ground with it (`flashMapGain` times the surface's colour) and the
  sky where the view ray meets the cloud deck at 300 m (`skyGain`). The page's cloud-map attenuation is not applied (the
  Modern clouds do not expose their map), and the map is not read inside the clouds' own shader; the
  `flash-map-needs-modern-clouds` rule still turns it off over the Classic sky, as the table says;
- the flash in the fog volume is not built (there is no fog volume yet).

**Reduce flashing** (`particles.reduceFlashing`, off by default, D10): each strike becomes one smooth half-sine pulse
of 0.4 s, and the lift (with the map and the lights, scaled alike) is capped at 0.08; strikes stay 12 s apart, so the
rate stays far below three a second. **`particles.holdStrike`** (dev): holds the latest strike at its envelope's peak
(30 ms in) until released, so a capture catches the flash.

**GPU skinning.** Nothing on the CPU is left to move to the GPU for the Modern path: the bots are rigid DTS node
hierarchies (one `Object3D` per node, the pose composed per node by `animation/thread-pose.ts`, a few dozen matrices a
bot, as the original's `TSShapeInstance` does), so their vertices are never skinned on the CPU; the one skinned shape
(world_3's whale, a `SkinnedMesh`) is skinned in the vertex shader by three.js. MRT velocity covers both by r187 code
reading: rigid nodes through `VelocityNode`'s previous model matrix per object (`VelocityNode.js:113-115`), skinned
meshes through `positionPrevious` and the skeleton's previous bone matrices (`Skinning.js:164-183`, `:274-276`).
Particles, rain and sparks place their vertices in `positionNode` and have no velocity (`temporal-aa.md`, "Things
without velocity"). Not measured on a frame yet.

**Levers** (`particles` group, `particle-params.ts`): `emberEmissiveCap`, `emberEmissiveGain`, `emberGravity`, `emberLife`, `emberMaxPixels`, `emberMaxSize`, `emberRate`, `emberSize`, `emberSpeed`,
`flashGain`, `flashLightIntensity`, `flashMapGain`, `holdStrike`, `litSunShare`, `puddleCoverage`, `rainFogGain`,
`rainOpacity`, `rainWidth`, `reduceFlashing`, `snowPowderGrainSize`, `snowPowderLifetime`, `snowPowderLift`, `snowPowderOpacity`, `snowPowderSpread`, `snowPowderWindResponse`, `snowSizeSpread`, `snowSway`, `softDistance`, `strikeNow` (starts one flash envelope) and `wetness`.
Scene: `?feature=particles` (`&map=iceland` for its snow; `e2e/modern.ts --scenes feature:particles@iceland`); the
thunderstorm sink (`sink:swamp`) strikes through its `strike` lever.

## 5. Cloud shadows

- **Low and Medium** compute the shadow per fragment from the cloud map and the match's sun (`clouds.md` section 8);
  the offset `height / tan( elevation )` along the sun's azimuth is a uniform set at load. For a low sun the
  offset grows long (17 km at 5 degrees, `1500 / tan( 5 degrees )`), so the term fades to the overcast mean below 5
  degrees (proposal), and to none below the ground's horizon (section 2.2).
- **High and Ultra** bake the 512² sun-space transmittance map once at load for the match's sun (`clouds.md` section 8) and scroll it with the wind by the same wrapped offset as the clouds.

## 6. Gameplay wind

The cloud page already specifies the drift (owner: "with gameplay wind"): read `windDirection` and `windSpeed` from
the HUD view, ease angle and speed separately over `clouds.windEase` (12 s), integrate a wrapped offset per frame
(`clouds.md` section 5, `easeWind`). This page adds consumers of the **same** eased velocity:

1. **Rain slant** (section 4.2): streaks lean with the eased wind; the Low composite's layers scroll along it. Classic's
   drops keep their own rule (the sky's wind divided by the drop's mass, `port-precip`).
2. **Cloud shadows** scroll with it (section 5); the flash map's window stays on the `Lightning` box (the strikes do
   not drift).
3. **Waves (Ultra, optional):** the FFT spectrum's direction is set at initialisation (`water.md` section 1); a re-roll
   re-initialises a second spectrum in the background and cross-fades the two over the ease time. Off unless measured
   to be worth its CPU spectrum build.

An exact critically damped spring was compared (`holden-2021`): its distance integral is closed-form and the per-frame
sum matched it at 30, 60 and 144 fps (33.0544 over 10 s toward speed 7 with a 4 s half-life; `check.ts` section 3), but
a vector spring slows through zero on a reversal, which `easeWind` avoids. `easeWind` stays.

### 6.1 Foliage sway

Owner request (2026-11-30): under Modern, the maps' foliage and trees sway lightly with the gameplay wind, along its
direction and by its strength, on the GPU and for the eye only. The original draws them still (the stock
`fxFoliageReplicator` billboards and `TSStatic` shapes have no sway), so Classic keeps every vertex where the original
puts it: the sway's strength is 0 on any frame whose setup is Classic and that has no Modern sky.

- **What sways.** The `fxFoliageReplicator` billboards (world_1's grass, world_3's kelp) and the tree statics
  (`tree.dts`, `palmtree.dts`, `alientree.dts`). Rocks and every other shape stay still.
- **The wind.** The HUD's `windDirection` and `windSpeed` through the pipeline's sky frame, the same values the clouds
  read. Strength is `calm + (1 - calm) * windSpeed / 7 * windSway`: 7 is the top of the original's roll
  (`updateWind`, `getRandom("1", "7")`, `base/server/game.cs:1497`), `calm` keeps a light idle breeze with no wind, and
  `windSway` is the map's look row (`reference-frame.md` "Look calibration"; swamp's storm doubles it). Direction and
  strength ease over `foliageWind.ease` seconds, so a new roll turns the plants instead of snapping them.
- **The bend.** In the world, by the square of the vertex's height share of the plant, so the foot stays planted: a
  steady downwind lean plus a flutter whose crest travels downwind (`wavelength`) with a per-plant phase; the tip sinks
  by `d^2 / 2h` so a bent plant does not stretch. A tree's height is its shape's bounding height, and its mesh origin
  is taken as its foot (`HYPOTHESIS`). The shadow and pre-pass draws take the same `positionNode`.
- **Levers.** The `foliageWind` group (`calm`, `ease`, `lean`, `flutter`, `frequency`, `wavelength`, `grassBend`,
  `treeBend`), all look values.

## 7. Settings and parameters

The sky state is simulation state (D1) and weather is the map's (D8); neither is a quality setting. Quality uses
the existing settings plus one new **Weather** setting (Off, Low, Medium, High, Ultra), which matters only on maps
with weather. Every value is a **proposal**; `—` means off.

| Parameter                            | `low`        | `medium`  | `high`    | `ultra`       |
| ------------------------------------ | ------------ | --------- | --------- | ------------- |
| `weather.rain`                       | `composite`  | `streaks` | `streaks` | `streaks+far` |
| `weather.drops`                      | —            | 8,000     | 20,000    | 40,000        |
| `weather.splashes`                   | —            | —         | 1,024     | 4,096         |
| `weather.rippleStampsPerFrame`       | — (normal)   | 32        | 64        | 64            |
| `weather.puddles`                    | —            | —         | yes       | yes           |
| `weather.flashMap`                   | — (analytic) | 128       | 256       | 512           |
| `weather.flashLights` (light buffer) | —            | 2         | 2         | 2             |
| `weather.flashInFogVolume`           | —            | —         | yes       | yes           |

Look values, the same at every level: the sky model's parameters per map, the moon, `p`, the night fill, the moon's
colour, `flashColour`, `flashGain`, `cloudFlashRate` and in-cloud gains, the fog seeds and `fogBreath`,
`fogBreathPeriod`, `stormDarken`, `rainFogGain`, `rainFogHeight` (section 4.6), `windSlant`, the wetness factors, each map's cloud description. **Accessibility,
outside the levels:** "Reduce flashing", off by default (D10).

**Dependency rules** for the resolver (`quality-tiers.md`, "Dependencies and fallbacks"):

| Rule                                                                | Resolution                                   |
| ------------------------------------------------------------------- | -------------------------------------------- |
| `weather.flashLights` requires `lights.mode` `buffer`               | flash on the ground becomes the ambient lift |
| `weather.flashInFogVolume` requires `fog.volume`                    | layer ambient lift                           |
| `weather.rippleStampsPerFrame` requires the water ripple simulation | Lagarde's procedural ripple normal           |
| `weather.puddles` requires `reflections.water` beyond `sky`         | puddles reflect the sky cube only            |
| `weather.flashMap` requires Clouds above Off                        | analytic glow off; ambient lift only         |

## 8. Costs

All **estimates**, host GPU at 1080p, to be measured per level by `test:perf` (on minus off).

| Item                                  | Low                                             | Medium  | High    | Ultra   | Basis                                                                                |
| ------------------------------------- | ----------------------------------------------- | ------- | ------- | ------- | ------------------------------------------------------------------------------------ |
| Load-time bakes (once)                | about 3 to 4 ms in total, any level             |         |         |         | Section 3.2                                                                          |
| Sky per frame                         | one sky-view tap, sun disc, stars per sky pixel |         |         |         | ADR 0025; stars about 0.05 ms at 4K on the library's hardware (`pmndrs-sky-roadmap`) |
| Liquid rain                           | 0.02 ms                                         | 0.08 ms | 0.2 ms  | 0.35 ms | Section 4.2; AC4 0.4 to 4 ms for up to 320k on consoles (`wronski-ac4-2014`)         |
| Wet ground, puddles (liquid rain)     | 0.01 ms                                         | 0.01 ms | 0.03 ms | 0.03 ms | A few ALU and one mask read per fragment                                             |
| Flash, while live (swamp, deadcolony) | 0                                               | 0.04 ms | 0.06 ms | 0.08 ms | Flash map plus one light-buffer rectangle, plus the fog term                         |

A map without weather costs nothing here beyond the sky.

## 9. Pitfalls

- **A flash in a history buffer leaves a trail.** Never inject a flash into the fog volume's history, probe GI, the
  High map's slices or Ultra's reprojection; add it per frame after them.
- **Adding a light rebuilds materials** (`LightsNode.js:146-175`): no `PointLight` per flash, no change to the light
  set during a storm.
- **The sky follows the camera's height** unless told not to: the library re-renders its sky-view table after
  `max( 1 m, 0.5% of altitude )` and its cube (with its PMREM) after `max( 100 m, 2% of altitude )` of height change
  (`SkyAtmosphereBaker.ts:424`, `:440`); call `Sky.update` with a stand-in camera at a fixed height, at load and on a
  lever change only (ADR 0025 R6).
- **No library light** may enter the scene (ADR 0025 R5): a changed light set rebuilds materials.
- **The sky state must be equal on both peers.** It is in the hashed state (D1), so a setup that differs desyncs at the
  first hash exchange instead of drawing two skies.
- **A low sun** stretches cloud shadows over kilometres; fade them below 5 degrees (section 5).
- **Night readability.** Physical darkness hides bots and shells; the night fill and the exposure floor are gameplay
  values to check on frames, not physics.
- **Per-frame drop motion.** `position += velocity` per frame, as the r186 rain example does, makes rain three times
  faster at 144 fps than at 48; multiply by `dt`.
- **Strike times.** Flashes, bolts and thunder read T-203's strike events; anything that reads wall-clock time makes
  peers and captures disagree.

## 10. Oracles by level

Shared with every Modern feature: the feature contract, Classic to Modern to Classic memory, the Classic readback
unchanged, and `test:perf` per level (`frame.md`, "Oracles every feature task carries"). Specific:

1. **Sky state (all levels, Rust and Bun).** A setup without `sky` gives the same `MatchState` serialisation and
   `state_hash` as today (the T-164 pattern); a setup with `sky` changes the hash, and two peers with different `sky`
   values desync at the first hash exchange; the frame's sky block carries the state's values and `skyRevision`; a
   `SetSky` debug command is refused against a peer and, in a local debug match, replays from the debug log to the same
   hash; no rule reads `MatchState.sky` (a test runs a seeded match with two different skies and compares every field
   but `sky`). With no `sky`, the sun equals the mission's `Sun` for every map, and the ground's sun colour and
   ambient equal the mission's `Sun.color` and `Sun.ambient` exactly (D4).
2. **Transmittance (all levels, Bun).** The port's copy of `transmittanceToSun` (ADR 0025 R1) reproduces the section
   1.3 table and the library's values within 0.002 per channel; it is 0 on the ground below 0 degrees and positive at
   1.5 km down to -1.2 degrees. The anchored cloud-base colour for world_1 is `Sun.color` times 1.020, 1.043, 1.100.
3. **Bake once (all levels).** Over 600 frames of a match with a moving camera and no lever change, no sky table,
   cube face beyond the wind rule, horizon tile, cloud map or cloud shadow map is re-rendered (counted by the feature's
   own counters).
4. **Lever re-bake (each level, manual clock, both modes).** (i) _Complete:_ the registry test fails if a Modern
   feature creates a sun- or weather-dependent resource that `LIGHTING_DEPENDENTS` does not list; after a `sky.azimuth`
   change, every entry's run counter has risen by exactly one. (ii) _Fresh-load parity:_ the frame after the blend
   ends equals a fresh load of the same match at that sun within 1 LSB per channel. (iii) _There and
   back:_ setting the sun to B and back to A gives the frame of A before the change within 1 LSB. (iv) _No
   reallocation:_ after 100 changes, the renderer's texture and buffer counts and bytes (`renderer.info.memory`, the
   Inspector) equal those after load; after the match ends, they equal the pre-match baseline. (v) _Debounce:_ 100
   values set within `rebake.maxWaitMs` run at most two re-bakes, and the result equals the last value's. (vi) _Old
   result until the blend:_ every frame between the change and the blend's start equals the frame before the change;
   the blend itself passes [`lighting-rebakes.md`](lighting-rebakes.md) oracle 5 (no pop). (vii) _Never over time:_ with no lever change, 10,000 frames run no
   entry.
5. **Dawn clouds (each Clouds level).** Section 2.6.
6. **Liquid rain (Medium up).** The same seed and frame times give the same drop buffer; a run at 30 fps and one at
   144 fps after the same simulated second have the same drop count in a fixed box and mean fall distance within 1%;
   no allocation over a 10-minute match (memory returns to baseline after a match restart).
7. **Liquid rain (Low).** The composite's mean added luminance is within 10% of Medium's streaks on the same frame
   (look parity), and its cost is under 0.03 ms.
8. **Flash (each Weather level, swamp).** With a strike forced at a fixed point by T-203's debug lever and the manual
   clock: the mean cloud luminance within 300 m of the flash point rises and falls with `flashEnvelope` over the
   strike's three render times (correlation above 0.9) and returns to its pre-flash value within 1 LSB after it; the
   ground under the point is brighter only while the envelope is above 1% (Medium up: through the light buffer; Low:
   through the ambient lift); no material rebuild during the flash (the renderer's program count is unchanged); the
   fog volume's next frame after the flash matches a no-flash run (no trail); the thunder hook fires at `distance /
330` s.
9. **Follows T-203.** For a seeded 5-minute run, Modern's flash start times and ground points equal T-203's strike
   events one for one.
10. **In-cloud flashes (each Weather level, swamp).** Over a seeded 10-minute storm the in-cloud flash times and
    points are a pure function of the seed and the simulation clock (two runs, and two peers, equal); none falls within
    1 s of a strike's bolts or of another in-cloud flash; during one, the ground's mean luminance and the sky's mean
    outside the flash map's window and the fog glow's radius do not change (no scene lift); counting every stroke as full-area, no one-second
    window holds more than 3.
11. **Photosensitivity, option on.** Over a 60 s forced storm with "Reduce flashing" on, the mean frame luminance shows
    no rise of 8% or more; with it off, the look equals the default (a frame diff of zero against a run without the
    option).
12. **Wind.** The rain slant, cloud shadow offset and cloud offset all move by the same eased velocity: after a forced
    re-roll, their directions agree within 1 degree on every frame.
13. **No weather elsewhere.** On world_1 the Weather setting at Ultra builds no rain, wetness or flash resource (the
    feature contract's resource list is empty).
14. **Flash in the fog (each Weather level, swamp).** With a strike, then an in-cloud flash, forced at a fixed point
    and the manual clock: the fog's mean luminance within 300 m of the point rises during the envelope, and once the
    envelope ends the frame equals the frame before the flash within 1 LSB per channel (no history trail, Medium and
    up included); the flash's fog colour at the envelope's end is closer to `fadeColor` than to `color`.
15. **Fog seeded from the mission (Bun).** Swamp's default layer list has a layer with floor 10 m and ceiling 41 m
    from `fogVolume1` `15 10 41`; deadcolony's starts at 55 m in `fogVolumeColor1`'s RGB; world_1's and iceland's storm
    volume adds no layer; a `fogVolumeColor` alpha of `-2.2e38` changes nothing.
16. **Storm fog (each Weather level, swamp).** Two runs, and two peers, with the same seed give the same fog density
    and colour on every frame; with `weather.fogBreath` 0 and `weather.stormDarken` 0 the fog equals a map without a
    storm.

## Open questions

1. **Classic and Modern fairness** (section 1.1). **Deferred (owner, 2026-11-10):** "a problem for the future". If a later match carries a sun other than the mission's, Classic
   still draws the original's baked lighting, so a player could switch preset to see better at night, the advantage
   the owner wants to prevent. Should any non-mission sky also change Classic's visibility (fog, a darkening), or be
   disallowed in competitive matches?
2. **Whether T-203's strikes affect the game** decides whether Modern reads them from the simulation or from the
   seeded presentation schedule; Modern follows either.

## Changes to other pages

What the orchestrator should edit on each page. "The sun does not move during a match" was revised on 2026-11-14:
the sun never moves on a clock, but it may change by event (owner answer 11). Two
additions apply to every page below that bakes something from the sun or the weather: the sun comes from the
simulation's sky state (D1), the mission's `Sun` by default, and the resource is listed in the `SKY_DEPENDENTS`
registry, now `LIGHTING_DEPENDENTS` ([`lighting-rebakes.md`](lighting-rebakes.md)), and re-runs into the same storage
on each lighting change event (a developer's `sky` or `weather` lever, or later a gameplay event); "at load" becomes
"at load and on each lighting change".

**The first row comes first:** the clouds, lighting-shadows, global-illumination and fog edits already applied with
"colours from the sky model" must change to the anchored form of D4.

| Page                                                                                                                                           | Assumption or section that changes                                                                                                                                                                               | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`clouds.md`](clouds.md), [`lighting-shadows.md`](lighting-shadows.md), [`global-illumination.md`](global-illumination.md), [`fog.md`](fog.md) | Every place the applied edits say the sun colour, the ambient or the fog colours come "from the sky model"                                                                                                       | Replace with the anchored form (D4): at the mission's sun, the ground's sun colour and ambient are the mission's `Sun.color` and `Sun.ambient`, as Classic; the sky model gives only ratios: sun colour at height `h` is `missionSunColour x T( h, mu ) / T( 0, mu0 )` (1.3); the cloud ambient's `up`/`side`/`down` are the sky SH's shape scaled per channel so their mean is the mission's `Sun.ambient` (2.3); fog colours are look values tuned at the mission's sun, times the sky's ratio for a moved sun (1.5); exposure is 1 at the mission's sun (1.6). The sky dome's colours are look values tuned toward the map's painted skybox                                                                                                                 |
| [`clouds.md`](clouds.md)                                                                                                                       | "Reasoning" ("the sun does not move... baked once per match"); section 1 `CloudDescription` (`toSun`, `sunColour`, `ambientColour`); section 3 B; section 4 "Lighting"; section 8; section 9; "Open questions" 3 | `toSun` from the sky state; `sunColourBase`/`sunColourTop` anchored (2.1, with Low's `f_low`); `ambientColour` becomes the anchored `up`/`side`/`down` (2.3); the B march leaves through the base for a sun below horizontal and the shader scales depth by height (2.2); cloud shadows fade below 5 degrees and below the horizon (5); coverage from each map's cloud description, overcast on rain and storm maps, overridable by `weather.coverage` (4.1, 3.3); the flash-map composite after every level's cloud term on storm maps, for strikes and in-cloud flashes (4.4, 4.5); the dawn oracle (2.6); the sky cube is fed from the ADR 0025 sky; open question 3 is answered by ADR 0025                                                                |
| [`lighting-shadows.md`](lighting-shadows.md)                                                                                                   | "Reasoning" item 1 ("A mission has one `Sun` direction"); the light's colour; section 5 pool                                                                                                                     | Item 1: the sun is fixed for the match and comes from the simulation's sky state, the mission's `Sun` by default; bakes run at load and on a sky-state change. The `DirectionalLight`'s colour is the anchored ground colour, the mission's `Sun.color` at the mission's sun, or the moonlight below -6 degrees; no library light enters the scene (1.2, ADR 0025 R5). Reserve two light-buffer pool slots for strike flashes on storm maps; in-cloud flashes take none (4.4, 4.5)                                                                                                                                                                                                                                                                             |
| [`global-illumination.md`](global-illumination.md)                                                                                             | Section 1 "Sky ambient" (the skybox projected to SH, `Sun.ambient`); section 3 misses read the sky cube                                                                                                          | The ambient's level is the mission's `Sun.ambient`, its directional shape from the Modern sky cube's SH (compute reduction at load, 1.4 and 2.3); sky visibility unchanged; probe hits use the anchored sun colour; probe history resets and settles on a sky-state change (3.3); no flash in probe GI (9)                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| [`fog.md`](fog.md)                                                                                                                             | "Parameters": `layers[k].ambient`, `layers[k].sunColor`; the horizon "Sky" term                                                                                                                                  | Look values tuned at the mission's sun toward the original's fog; for a moved sun, times the sky's ratio (1.5); the horizon term is the sky's horizon colour, itself tuned toward the painted skybox. On storm maps, the strike's ambient lift on Low and Medium (4.4); in-cloud flashes do not touch the fog                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [`volumetrics.md`](volumetrics.md)                                                                                                             | "The volumetric shadow map" (the mission's sun); "Pitfalls" on short-lived lights                                                                                                                                | The sun is the sky state's. On storm maps the strike flash term is added in the integrate pass, outside the history (4.4); the pitfall stays for every other short light                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [`reflections.md`](reflections.md)                                                                                                             | "The sky cube": "rendered from the skybox once per map", PMREM mips                                                                                                                                              | Rendered by the port at load (and on a sky-state change) from the ADR 0025 sky plus the clouds, with box-filtered mips; the library's own PMREM runs at bake time but is not read (1.4, R2). Puddles on rain maps as a new consumer on High and Ultra (4.3)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| [`water.md`](water.md)                                                                                                                         | Section 11 stamps; section 1 spectrum direction; sun glint colour                                                                                                                                                | On rain maps, rain drops are a stamp source capped per frame, and Low adds Lagarde's procedural ripple normal (4.2); the glint takes the anchored sun colour and is a registry entry (3.3); optional Ultra spectrum cross-fade on a wind re-roll (6)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [`quality-tiers.md`](quality-tiers.md)                                                                                                         | "The settings" table; parameter tables; "Dependencies and fallbacks"; "The schema"                                                                                                                               | Add the **Weather** setting (Off to Ultra) with the section 7 rows and its five dependency rules; note that the sky state is simulation state and weather the map's, neither a level, and that there are no time presets for now; add "Reduce flashing" as an accessibility option outside the levels, off by default                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| [`frame.md`](frame.md)                                                                                                                         | "Pass order"; "GPU budget" shares; load-time work                                                                                                                                                                | Loading: the sky bake (tables, cube, unused PMREM), the port's sky cube and SH, and the sun-dependent bakes (3.2); on a sky-state change, the registry re-bake, one frame or time-sliced with one swap (3.3). Per frame on weather maps: the rain simulation and the flash map before the pre-pass; strike rectangles in the light buffer; rain streaks with the transparents after the water; the bolt additive after them. Per frame everywhere: the stars' update only. Add the section 8 costs                                                                                                                                                                                                                                                             |
| [`roadmap.md`](roadmap.md)                                                                                                                     | Build order and proposed tasks; "Decisions that need an ADR"; owner answers; open question 11                                                                                                                    | Add M-19 "The sky state in the simulation (setup field, state, hash, frame block, `SetSky`), the ADR 0025 sky with R1 to R9, anchored colours, night, exposure, load-time bakes and the registry" (after M-02, M-03, M-18) and M-20 "Modern weather: Iceland snowfall; storm flashes following T-203 and in-cloud flashes" (after M-11, M-17, M-18, T-203). ADR 0025 answers open question 11. Record the owner's answers of 2026-11-10 (fixed sun per match; the sky state in the simulation against a tactical advantage; no presets for now, follow the original's look; each map's own weather; strikes reproduced on Classic and modernised; in-cloud flashes; 330 m/s; "Reduce flashing" off by default) and add the fairness question (open question 1) |

Also, outside these pages: `packages/game-schema` (`SkySetting`, `MatchState.sky`, `DebugCommand::SetSky`),
`packages/sim` (`Setup.sky`, `MatchConfig.sky`, the frame's sky block and layout version 2), `match-setup.ts`
(`MatchSetup.sky`), `docs/architecture/levers.md` (the `sky` and `weather` groups as simulation debug commands), and
ADR 0024 (the frame layout version) are touched by M-19; `compute-and-threads.md`'s job table gains the sky SH
reduction, the rain simulation and the flash map; `references.md` gains this page's research note and ADR 0025.

## Covers

- `apps/game/src/render-kit/world/foliage-wind.ts` the Modern foliage and tree sway with the gameplay wind (6.1).
- `apps/game/src/scenes/match/world/snow-powder.ts` draws the Modern snow landings.

- `apps/game/src/scenes/match/world/snow-wind.ts` integrates match wind between draws.

- `apps/game/src/render-kit/stack/features/particles/particle-params.ts` Particle quality as data, the envelope, the `particles` levers (T-465)
- `apps/game/src/render-kit/stack/features/particles/particles.ts` the Modern particle path and weather feature (T-465)
- `apps/game/src/render-kit/stack/features/particles/particle-mark.ts` the particle layers' mark (T-465)
- `apps/game/src/render-kit/stack/features/particles/player-spray.ts` shapes the Modern bot water particles (T-483).
- `apps/game/src/render-kit/stack/features/particles/embers.ts` the extra GPU particles (T-465)
- `apps/game/src/render-kit/stack/features/particles/rain.ts` the rain composite and splashes (T-465)
- `apps/game/src/render-kit/stack/features/particles/flash-events.ts` the strikes the flash follows (T-465)
- `apps/game/src/render-kit/stack/features/particles/flash-map.ts` the lightning flash map (T-465)
- `apps/game/src/render-kit/stack/features/particles/weather-stage.ts` wet ground, puddles and the flash's light (T-465)
