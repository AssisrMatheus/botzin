# Classic controls and screen components

The classic menu composes Solid controls from `@botzin/ui`. The channel button, directory card, inventory, chat transcript, notices, settings groups, and round results have separate presentation components. The game shell supplies translated text, dispatches Rust menu actions, subscribes to the directory, and owns the 3D preview.

The [settings table](../modern-rendering/quality-tiers.md#the-settings) identifies each player setting's control. Slider bounds, steps and dropdown choices come from the graphics preset schema. The shared slider also supports an interval with two labelled handles. The current graphics settings each take one value.

A free profile starts with all ten bots in the original playable catalog. Select a bot in Avatar or cycle the selector. The same idle animation and drag-orbit preview appear in Avatar and the room. The [classic menu spec](../specs/ui/classic-menu.md) describes how these screens fit together.

The Portuguese lobby graphic starts its blue bot selector at x=108. Its arrow and name use that field, and the room title reserves space for the sandbox badge. The two-browser cycle checks those bounds at 640 × 480 and 800 × 600. The inventory labels use Ozone 9, and the four stat readings use 04B_03 8, as specified in the [original GUI profiles](../fonts/usage.md#display-fonts). The browser also measures every rendered gun stat against its original cell and checks fitted button captions in both languages. Local verification frames are in `work/fitted-normal/` and `work/fitted-sandbox/`.

The settings check in the two-browser cycle measures the rendered Recordings and Gravações text against the bevel of the original 67 × 19 tab. It checks label and field separation and the widths of selected dropdown values and slider readings.

Local player profiles now outlive the tab. The first free saved profile is claimed at boot, while separate open tabs get independent guests. The settings, guest UUID, nickname and Rust-owned avatar save are in that player's localStorage namespace. The profile browser check buys a missile, equips another bot and changes a setting before exercising reload, concurrent play and reopening the first player.

The top-bar nickname opens the compact, bilingual nickname editor. While in a room a change must reach the authenticated seat first, after which peers see the new roster name and Ready is cleared. Confirmed normal-match results persist separately from the original account points.

The nickname editor uses the original Add Buddy frame dimensions, title font and single nickname field. Its two action captions use the shared fitted label so Portuguese Cancelar fits the original button slot. The seven Storybook examples cover both languages, long names, saving and validation feedback.

The menu's recent news panel and the match HUD share a page-local MOTD. Both start empty.

Both localized pages open the classic menu. The earlier party lobby components remain available in Storybook. The running game retains the modern rendering pipeline and the shared Solid/ui-sdk presentation architecture.
