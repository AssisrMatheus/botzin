# Main integration

> **Status:** Built

The merge keeps the December 3 deletion of the originals invariant. Current guidance for handling analysis copies lives in the [analysis safety rules](../architecture/reverse-engineering.md#safety). The [release staging spec](../specs/release/versions.md#static-release-staging) describes which assets the playable release ships.

Migration 0011 adds win and loss counters after the deployed feedback migrations. A validator that supplies the optional seat result updates the counters when the award first commits. Older awards retain their recorded totals.

The scenery comparison uses the derivation tool’s asset resolver and checks original and derived geometry on all ten maps. The axis-aligned projectile probes retain zero velocity on the perpendicular axes and cross the placement bounds. The reported gameplay trajectory remains an open investigation in T-540.
