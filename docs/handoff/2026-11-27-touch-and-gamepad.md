# Touch and gamepad controls

> **Status:** Built

## Done

- Touch-only devices (hover none, coarse pointer, no fine pointer) get a touch layer in a match: a floating
  stick under the left thumb, drag to aim, hold-to-charge FIRE, double-tap jump, pinch zoom ladder, and taps on the
  existing HUD (tray, score, chat log). Only FIRE and MENU are buttons; no instruction text. Spec:
  [`specs/ui/touch.md`](../specs/ui/touch.md).
- Outside a match, very small touch-only landscape stages fit the Classic frame to the width and pan vertically;
  portrait stages under 480 px wide show a rotate hint. Desktop keeps `frameFit`
  ([`classic-menu.md`](../specs/ui/classic-menu.md)).
- Gamepads on every device: the last input used sets `html[data-input-mode]` (a pad connecting changes nothing).
  A Gamepad API poller runs only while a pad is connected; a `pad` seam drives the match; menus get geometric focus
  navigation, a Classic focus ring, press feedback, dialog traps and an on-screen keyboard. Spec:
  [`specs/ui/gamepad.md`](../specs/ui/gamepad.md).
- Designs, research, screenshots and validation reports: `work/mobile-touch/` (git-ignored).

## Next

- Remap tables for non-standard pads (Firefox DualSense and Switch Pro report other indices).
- An e2e `--mode touch` / `--mode gamepad` harness and an allocation profile with a held stick and pad.
- Real-device checks (iOS Safari keyboard, native pinch block, Android rumble).

## Uncertain

- The first pad press during a match can be missed while the lazy match-side pad chunk loads on first connect.
- The focus ring cannot draw over top-layer popups (dropdown lists); their own highlight shows focus there.
