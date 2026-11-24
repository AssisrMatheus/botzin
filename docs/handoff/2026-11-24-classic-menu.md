# Classic menu and two-player browser cycle

The ordinary English and Portuguese pages enter the original guest menus. Each tab gets its own player. The Rust menu owns the free shop, equipment, navigation and lobby rules. The shell paints the original control layout with DOM elements. The match keeps the modern renderer. [Menu implementation and launch instructions](../specs/ui/classic-menu.md) · [Room discovery and transport](../specs/networking/classic-directory.md).

Two independent Chromium profiles on the RTX 3070 bought an item at zero credits, found and joined a room, changed all four settings, started two rounds, advanced the clock and confirmed rollback without desync. Both saw their localized score tables after Esc and returned to the room. Leaving removed it from discovery. [Run record](../../work/runs/db260842-d7410b14e4e6bc9d/classic-menu-cycle.result).

The original walkthrough covers both local OpenMASE and offline Proton operation. Its guest-join and multiplayer results branches use script evidence. [Walkthrough and original frames](../research/original-lobby-flow.md) · [Local OpenMASE](../research/openmase-local.md).

The single-host English room measured 88.08% against the original with the animated WebGPU preview visible. Nine of 192 cells exceeded the colour bound. The announcement, preview lighting and pose, scrollbars and typography still differ. Visual acceptance remains open. [Side by side](../../work/current-room-pair.jpg) · [Comparison](../../work/classic-host-compare.log) · [Acceptance task](../tasks/open/T-497-classic-menu-cycle.md).

The full lint, format, typecheck and test sequence passed. The direct P2P and relay tests also passed with a ShieldDrone in the guest loadout. Tests used two independent browsers on one host. Public deployment and cross-network connectivity remain unverified. [Repository checks](../../work/runs/db260842-db58b6e585f93759/classic-menu-completion.result) · [P2P](../../work/t496-direct-p2p-final.log) · [Relay](../../work/t496-direct-relay.log).
