# Modern look pass (T-517)

The owner called the Modern preset "a bit like slop": exaggerated bloom, a white speckle on high and ultra particles,
plastic and over-metallic surfaces. Wanted: clean, sharp, tasteful, stylized and still the original game; a colour mood
per map; liquid surfaces as the original draws them at every level. Task:
[T-517](../tasks/open/T-517-modern-look-pass.md). Gemini 4 Neon did the audit and parts A, C, D and E; Claude Opus did
parts B and G, finished F, and validated (Antigravity's quota ran out three times).

## State

- Built and committed, task still **open**: the independent validator failed the batch, part G fixed most of its list,
  and no second validator pass has run.
- Causes found and fixed: the scene was clamped to 0..1 before bloom and the tone curve; three.js bloom summed five
  mips unnormalised at threshold 0; an ember emitter sat on every additive layer, smoke included; terrain used the
  standard (GGX) material; reflections ignored roughness, cavities and occlusion; screen-space reflections marched onto
  rough plates at ultra; liquids replaced the original surface above the classic level; advertising signs lit the fog
  and the bots; the probe sky anchor was 3.5 times too bright.
- ADR 0051 Amendment 2 (Proposed): Khronos PBR Neutral, the unclamped Modern composite, a bounded procedural grade per
  map.
- Classic is byte-identical on the all-classic `feature:caster` frame.

## Still wrong

- Hue against the clean Classic frame: world_5's sky 24 to 28 degrees, iceland's medium sky 37.6 (the low and medium
  cloud model covers the sky box with grey), swamp's sky and mud about 25 each.
- Liquid region means against Classic: swamp 21 to 26, world_3's sea 24 to 27, iceland 43 to 45 (Modern fog on the
  surface), lava 16 to 22.
- Low and medium clouds are a different model from high and ultra; bots are softer at high and ultra (temporal
  anti-aliasing); waves read in a still only on world_3's open sea; world_3 has a faint pink and yellow band on the sea;
  world_4's shaded rock is darker than Classic's.
- `e2e/modern-match.ts --mode shots` measures a box the projectile has not left three steps after firing, from a
  different camera than its start frame; which map fails changes per run (the check is wrong, part F's log has the
  proposed change).

## Owner questions

- world_3 under water is dark navy where Classic is a cyan haze: the Modern underwater fog uses the colours chosen on
  2026-11-10 (`world-fog-layers.test.ts` pins them). Keep the original's cyan at every level, or keep the 2026-11-10
  fog?
- Wave height: taller or shorter swells would make the waves read in a still but move the waterline.
- Shore and open-water foam (T-482) left the surface under the 2026-11-29 rule. Say if any should stay.

## Where things are

Frames and sheets: `work/look-pass/` (`proposal.md` the audit; `g/final-clean/` and `sheet-g-clean.jpg` the current
look; `validate/` the validator's frames).

## Part H (same day, after the owner's answers)

Commit `5e6ed969`. The owner answered the three questions: world_3 under water is the original's cyan filter
(`fog.modernUnderwater` keeps the 2026-11-10 fog, off); wave height is the lever `liquids.heightScale` (default 1);
foam is back behind `liquids.foam`, off at every level. Every Modern liquid keeps the original's own haze, which
brought swamp and lava within about 10/255 of Classic.

Still open in T-517:

- world_3's sea (12 to 37) and iceland's water (about 42) miss the 10/255 liquid target because of the bed seen
  through the water, not the surface. Owner decision pending: measure the surface's own contribution only
  (recommended), or give geometry under a liquid the original's haze too.
- Sky hue against Classic, the cloud model difference between levels, bot softness at high and ultra, and the
  `modern-match` shots check are untouched.
- No second validator pass has run.
- Antigravity Neon's quota is exhausted until about 2026-12-03; Part H ran on Claude Opus.
