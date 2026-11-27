---
'@botzin/content-import': patch
'@botzin/game-schema': patch
'@botzin/sim': patch
---

Repair drones now heal the amount the original script computes, 2 for G1 and 4 for G2, at the end of every turn. The original passed an unassigned global and healed nothing; the port fixes that bug by owner decision.
