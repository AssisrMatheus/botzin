# Texture and billboard comparison batch, 2026-12-02

> **Status:** Built

The batch launched against `originals/`. Its manifest lists 1,058 standalone PNGs, 51 JPEGs and 74 embedded DIF
images. Each has 17 export paths, for 20,111 expected PNGs across both language editions. See
[`texture-upscale`](../../tooling/index.md#texture-upscale) for the command, filenames and resume procedure.

The run writes to `work/texture-upscale/`. Its `status.log` records a published count every ten minutes and the
final PASS or FAIL. The complete source-to-export index is `manifest.json`.

## Completed run

The batch finished on 2026-12-02 at 18:39 EST (approximately eight hours after launch, including recovery
from stalled batches). The final `status.log` and `job.log` record `PASS 20111/20111 exports`. An independent
filesystem comparison against every path in `manifest.json` found 20,111 distinct PNGs, zero missing and zero
extra, with 1,183 outputs for each of the 17 methods. The tool validated PNG integrity and dimensions before
publication. The export directory occupies approximately 14 GiB on the HD volume.

During the run, completed chaiNNer invocations sometimes left backend processes behind, including processes
in desktop application scopes. These were cleaned up using the export logs, and stalled batches were resumed
from the same manifest. All published images were preserved.
