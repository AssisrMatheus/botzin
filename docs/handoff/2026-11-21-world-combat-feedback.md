# World-space combat feedback, 2026-11-21

> **Status:** Partial

T-343 adds the original's delayed damage numbers, immediate repair numbers and three pickup descriptions. The sim emits
the confirmed command with its fixed world anchor. One GPU glyph batch shares the nameplate pass. Its projected rise,
lifetime and fade follow the English build. [Original evidence](../research/damage-counters.md).

The RTX 3070 smoke in the scoped worktree showed `- 40` after a trap hit, then `+ 25` and `HEALTH` after a health
pack. The bot went from 100 to 60 to 85 HP. Captures are in `work/t-343/damage-port.png` and
`work/t-343/heal-port.png`. The native schema and sim tests passed, including the existing 10,000-tick rollback hash
and zero-allocation tick check. The focused shell tests passed 67 of 67. Classic passed 9 of 10 rows, including the unchanged readback and nameplate rows. The restart
memory row reported different material and render-object counters after restart. Repository lint stops on the existing
Markdown table in `docs/modern-rendering/clouds.md`.

T-343 stays open. The independent provider hit its quota before reviewing, and there is no matched original counter
frame for the visual comparison. The renderer refreshes world-ray occlusion for live anchors when the camera moves.
The local development atlas uses the original figures when installed. Missing figures and published builds use the
fallback glyphs. The PT-BR profile has not been recovered.
