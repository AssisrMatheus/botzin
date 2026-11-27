# T-500 Classic menu audio

## Objective

Use the original guest menu music, button cue and volume preview across the Classic menus.

## Oracle

The dev and release routes must resolve the original recordings. In a muted browser, entering Options preserves the looping theme, hovering and activating an enabled button plays the GUI sample, and changing the volume plays the test sound on the selected channel. The DOM regression checks match return, disabled controls, nested labels, gain and mute.

## Attempt log

- Gemini Neon traced the theme switch, GUI sound profile and Options preview to the original scripts. The main session implemented playback and checked both route resolvers against the extracted recordings.
- The focused DOM test passed. On the RTX 3070, the browser reported the playing theme at 0.6 volume, a 0.109-second button sample and a 2.970-second volume preview. Resource timing showed a single theme request through Options navigation.
- Independent validation by Claude Sonnet passed the original script citations, release routes, gain calculations and lifecycle review. The main session verified the focused test and live browser behavior.
