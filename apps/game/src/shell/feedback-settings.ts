// spec: docs/specs/ui/hud.md#anonymous-feedback
import { isCustomHotkey, validateHotkey } from '@tanstack/hotkeys';

import { getLocale } from '../../__generated__/paraglide/runtime.js';
import { devicePreferences } from '../engine/device-preferences.ts';
import {
  playerGraphicsSettings,
  playerGraphicsValue
} from '../engine/player-graphics.ts';
import { readPlayerSettings } from '../engine/player-settings.ts';
import { DEFAULT_PAD_TUNING } from './input/pad-state.ts';
import { shortcutStore } from './shortcuts/bindings.ts';

/** Snapshots player-facing options and any writable debug controls at the time of submission. */
export async function feedbackSettings() {
  const device = devicePreferences();
  const { createTouchTuning } = await import('./touch/touch-tuning.ts');
  const touch = createTouchTuning();
  const keyboard: Record<string, string> = {};
  for (const action of Object.values(shortcutStore.appHotkeys)) {
    if (!isCustomHotkey(action)) continue;
    if (action.hotkey === null) {
      keyboard[action.id] = 'unbound';
      continue;
    }
    const check = validateHotkey(action.hotkey);
    if (check.valid && check.warnings.length === 0)
      keyboard[action.id] =
        typeof action.hotkey === 'string'
          ? action.hotkey
          : action.hotkey.join(' → ');
  }
  const settings = {
    device: {
      gamma: device.gamma,
      master: device.master,
      music: device.music,
      muted: device.muted,
      precision: device.precision,
      resolution: device.resolution,
      sensitivity: device.sensitivity,
      sim: device.sim
    },
    gamepad: { ...DEFAULT_PAD_TUNING },
    graphics: Object.fromEntries(
      playerGraphicsSettings.map((setting) => [
        setting.id,
        playerGraphicsValue(setting)
      ])
    ),
    keyboard,
    language: getLocale(),
    player: readPlayerSettings(),
    touch: {
      ...touch.recognizer,
      activeOpacity: touch.activeOpacity,
      fireSize: touch.fireSize,
      force: touch.force,
      idleOpacity: touch.idleOpacity,
      stick: touch.stick ? 'on' : 'off'
    }
  };
  const savedLevers = Object.fromEntries(
    Object.entries({
      device: settings.device,
      gamepad: settings.gamepad,
      graphics: settings.graphics,
      player: settings.player,
      touch: settings.touch
    }).flatMap(([group, values]) =>
      Object.entries(values).map(([field, value]) => [
        group + '.' + field,
        value
      ])
    )
  );
  // INV-LEVERS-002: a production build strips this import and never exposes the registry.
  if (
    (import.meta.env.DEV || import.meta.env.MODE === 'debug') &&
    new URLSearchParams(location.search).has('debug')
  ) {
    const { debugOptionRows, loadOptionCatalog } =
      await import('../debug/option-bindings.ts');
    if (!debugOptionRows().length) await loadOptionCatalog();
    const levers = Object.fromEntries(
      debugOptionRows()
        .filter((row) => row.kind !== 'readout')
        .map((row) => [row.path, row.value])
    );
    for (const [path, value] of Object.entries(levers)) {
      const [group, field] = path.split('.');
      if (
        field &&
        (group === 'gamepad' || group === 'touch') &&
        Object.hasOwn(settings[group], field)
      )
        Object.assign(settings[group], { [field]: value });
    }
    return { levers: { ...savedLevers, ...levers }, settings };
  }
  return { levers: savedLevers, settings };
}
