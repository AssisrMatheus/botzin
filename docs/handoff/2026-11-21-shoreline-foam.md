# Modern shoreline foam

> **Status:** Partial

T-481 on `modern/shoreline-foam` revises the Modern liquid shader and gives each wet map its own defaults for run-up, shore foam and offshore whitecaps. The [water specification](../modern-rendering/water.md#liquids-as-built-t-461) records the controls and settings.

The worker captured Swamp, Brave River and Islands from shore and gameplay cameras. Review `work/shoreline/gameplay.jpg`, `swamp-loop.mp4`, `islands-whitecaps.mp4` and `islands-off-on.jpg` in the scoped checkout. The worker reported 26 focused tests and 11 native-resolution GPU checks passing. The map inventory and reference notes are in `work/shoreline/`.

The repository completion command stopped on four ordering errors in the existing particle layer and world environment. Typechecking, doc-links and the full test suite passed (66/66 tasks after supplying the ignored T-183 fixture). Repository formatting also reports existing drift. Independent re-review passed all eight wet maps, the revised Islands cliff and the frozen offshore override comparison. See `work/shoreline/cliff-comparison.jpg` for the final Islands frames.
