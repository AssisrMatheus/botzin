// Original match action map: script:base/client/default.bind.cs:580-637. Physical WASD preserves the movement cluster.
import { defineAppHotkeys } from '@tanstack/hotkeys';

export const DEMO_RECORDING_SCOPE = 'demo-recording';
export const DEMO_PLAYBACK_SCOPE = 'demo-playback';

/** Stable command ids and defaults used by the match, shortcut editor and persisted overrides. */
export const appHotkeys = defineAppHotkeys({
  demoExit: {
    hotkey: 'Escape',
    meta: { name: 'port_demo_exit' },
    scope: DEMO_PLAYBACK_SCOPE
  },
  demoFaster: {
    hotkey: '[NumpadAdd]',
    meta: { name: 'port_demo_faster' },
    scope: DEMO_PLAYBACK_SCOPE
  },
  demoPause: {
    hotkey: '[NumpadEnter]',
    meta: { name: 'port_demo_pause' },
    scope: DEMO_PLAYBACK_SCOPE
  },
  demoResetSpeed: {
    hotkey: '[NumpadMultiply]',
    meta: { name: 'port_demo_reset_speed' },
    scope: DEMO_PLAYBACK_SCOPE
  },
  demoSlower: {
    hotkey: '[NumpadSubtract]',
    meta: { name: 'port_demo_slower' },
    scope: DEMO_PLAYBACK_SCOPE
  },
  demoStart: {
    hotkey: 'F3',
    meta: { name: 'port_demo_start' },
    scope: DEMO_RECORDING_SCOPE
  },
  demoStop: {
    hotkey: 'F4',
    meta: { name: 'port_demo_stop' },
    scope: DEMO_RECORDING_SCOPE
  },
  Digit0: { hotkey: '0', meta: { name: 'port_weapon_slot' } },
  Digit1: { hotkey: '1', meta: { name: 'port_weapon_slot' } },
  Digit2: { hotkey: '2', meta: { name: 'port_weapon_slot' } },
  Digit3: { hotkey: '3', meta: { name: 'port_weapon_slot' } },
  Digit4: { hotkey: '4', meta: { name: 'port_weapon_slot' } },
  Digit5: { hotkey: '5', meta: { name: 'port_weapon_slot' } },
  Digit6: { hotkey: '6', meta: { name: 'port_weapon_slot' } },
  Digit7: { hotkey: '7', meta: { name: 'port_weapon_slot' } },
  Digit8: { hotkey: '8', meta: { name: 'port_weapon_slot' } },
  Digit9: { hotkey: '9', meta: { name: 'port_weapon_slot' } },
  Escape: {
    hotkey: 'Escape',
    meta: { name: 'MsgGameHelpOptions' },
    scope: 'match'
  },
  F1: { hotkey: 'F1', meta: { name: 'MsgGameHelpTitle' } },
  F2: { hotkey: 'F2', meta: { name: 'KeyTogglePlayerList' } },
  F9: { hotkey: 'F9', meta: { name: 'port_debug_panels' } },
  fullscreen: { hotkey: 'Alt+Enter', meta: { name: 'port_fullscreen' } },
  gesture0: { hotkey: 'Mod+Shift+[Digit0]', meta: { name: 'port_gesture' } },
  gesture1: { hotkey: 'Mod+1', meta: { name: 'port_gesture' } },
  gesture2: { hotkey: 'Mod+2', meta: { name: 'port_gesture' } },
  gesture3: { hotkey: 'Mod+3', meta: { name: 'port_gesture' } },
  gesture4: { hotkey: 'Mod+4', meta: { name: 'port_gesture' } },
  gesture5: { hotkey: 'Mod+5', meta: { name: 'port_gesture' } },
  gesture6: { hotkey: 'Mod+6', meta: { name: 'port_gesture' } },
  gesture7: { hotkey: 'Mod+7', meta: { name: 'port_gesture' } },
  gesture8: { hotkey: 'Mod+8', meta: { name: 'port_gesture' } },
  gesture9: { hotkey: 'Mod+9', meta: { name: 'port_gesture' } },
  KeyA: { hotkey: '[KeyA]', meta: { name: 'KeyMoveLeft' } },
  KeyD: { hotkey: '[KeyD]', meta: { name: 'KeyMoveRight' } },
  KeyE: { hotkey: 'E', meta: { name: 'KeySetFirstPerson' } },
  KeyQ: { hotkey: 'Q', meta: { name: 'KeySetCameraBlimp' } },
  KeyR: { hotkey: 'R', meta: { name: 'KeyToggleZoomFOV' } },
  KeyS: { hotkey: '[KeyS]', meta: { name: 'KeyMoveBackward' } },
  KeyT: { hotkey: 'T', meta: { name: 'KeyToggleTrajectory' } },
  KeyU: { hotkey: 'U', meta: { name: 'KeyToggleMessageHud' } },
  KeyW: { hotkey: '[KeyW]', meta: { name: 'KeyMoveForward' } },
  KeyY: { hotkey: 'Y', meta: { name: 'KeyTeamMessageHud' } },
  KeyZ: { hotkey: 'Z', meta: { name: 'KeyToggleFreeLook' } },
  PageDown: { hotkey: 'PageDown', meta: { name: 'KeyPageMessageHudDown' } },
  PageUp: { hotkey: 'PageUp', meta: { name: 'KeyPageMessageHudUp' } },
  screenshot: { hotkey: 'Mod+S', meta: { name: 'port_screenshot' } },
  sheetTop: {
    hotkey: ['G', 'G'],
    meta: { name: 'port_shortcut_top' },
    scope: 'keyboard-dialog'
  },
  Space: { hotkey: 'Space', meta: { name: 'KeyJump' } },
  Tab: { hotkey: 'Tab', meta: { name: 'KeyTabPlayers' } }
});

/** A command of the shipped keyboard map. */
export type CommandId = keyof typeof appHotkeys;
