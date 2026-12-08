import type { LeverValue } from '@botzin/levers/schema';

// spec: docs/specs/ui/classic-menu.md#options-access
import { CLASSIC_ONLY_FREE_SETTINGS } from '@botzin/graphics-presets/rules';
import { isBuilt, LEVELS } from '@botzin/graphics-presets/settings';

import type * as DebugBindings from '../../debug/option-bindings.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import {
  currentBackend,
  selectBackend
} from '../../engine/backends/backend.ts';
import {
  playerGraphicsSections,
  playerGraphicsSettings,
  playerGraphicsValue,
  setPlayerGraphics
} from '../../engine/player-graphics.ts';
import {
  readPlayerSettings,
  writePlayerSettings
} from '../../engine/player-settings.ts';

/** The original tabs can display the same row types as the renderer's live settings. */
export type OptionLeverControl = {
  choices?: readonly string[];
  id: string;
  kind: 'boolean' | 'color' | 'enum' | 'number';
  label: string;
  max?: number;
  min?: number;
  step?: number;
  value: LeverValue;
};
type OptionGroup = { controls: OptionLeverControl[]; name: string };
const groupNames = {
  display: m.menu_section_display,
  effects: m.menu_section_effects,
  environment: m.menu_section_environment,
  movement: m.menu_section_movement
} as const;
const labels: Record<string, () => string> = {
  antiAliasing: m.menu_video_anti_aliasing,
  aoQuality: m.menu_video_ao_quality,
  bloomIntensity: m.menu_video_bloom_intensity,
  cameraFov: m.menu_video_camera_fov,
  cameraShake: m.menu_video_camera_shake,
  chromaticAberration: m.menu_video_chromatic_aberration,
  cloudsQuality: m.menu_video_clouds_quality,
  dynamicResolution: m.menu_video_dynamic_resolution,
  geometryDetail: m.menu_video_geometry_detail,
  giQuality: m.menu_video_gi_quality,
  lensDistortion: m.menu_video_lens_distortion,
  limitFps: m.menu_video_limit_fps,
  liquidQuality: m.menu_video_liquid_quality,
  motionBlur: m.menu_video_motion_blur,
  particleQuality: m.menu_video_particle_quality,
  reflectionQuality: m.menu_video_reflection_quality,
  resampleSharpness: m.menu_video_resample_sharpness,
  shadowQuality: m.menu_video_shadow_quality,
  targetFps: m.menu_video_target_fps,
  targetResolution: m.menu_video_target_resolution,
  textureFiltering: m.menu_video_texture_filtering,
  textureQuality: m.menu_video_texture_quality,
  volumetricsQuality: m.menu_video_volumetrics_quality
};
let debug: typeof DebugBindings | undefined;
/** T-537: the Foot IK row's id; it writes the player settings the lobby drawer writes, not a lever. */
const FOOT_IK_ROW = 'player.footIk';
/** T-554: the Positional audio row's id; it writes the player settings, like Foot IK. */
const POSITIONAL_AUDIO_ROW = 'player.positionalAudio';

/**
 * Whether the page renders on the WebGL 2 fallback, which draws the Classic look only (ADR 0066): the Options screen
 * then shows a notice instead of the look settings.
 * @returns true on the WebGL 2 fallback
 */
// spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
export const optionsClassicOnly = () => currentBackend() === 'webgl2';

/** Asks for the page's backend; the production build discards the debug import regardless of the current URL. */
export async function loadOptionLevers() {
  await selectBackend();
  if (
    (import.meta.env.DEV || import.meta.env.MODE === 'debug') &&
    typeof location !== 'undefined' &&
    new URLSearchParams(location.search).has('debug')
  ) {
    debug = await import('../../debug/option-bindings.ts');
    await debug.loadOptionCatalog();
  }
}

/** Makes engine parameter names legible while the row retains its stable registry path. */
const parameterName = (name: string) => {
  const words = name.replace(/([a-z0-9])([A-Z])/gu, '$1 $2');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Names a player setting consistently in the options list and the benchmark results. */
export function graphicsSettingLabel(id: string, fallback = parameterName(id)) {
  return Object.hasOwn(labels, id) ? (labels[id]?.() ?? fallback) : fallback;
}

/** Lists validated player settings and, where available, the active scene's debug controls. */
export function optionLeverGroups(tab: number): OptionGroup[] {
  const groups: OptionGroup[] = [];
  for (const key of Object.keys(groupNames) as (keyof typeof groupNames)[]) {
    if (tab !== (key === 'movement' ? 3 : 0)) continue;
    const ids: readonly string[] = playerGraphicsSections[key];
    const controls = playerGraphicsSettings
      .filter((setting) => ids.includes(setting.id))
      // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
      // The Classic lock: a look setting cannot change on the WebGL 2 fallback, so its row is not offered.
      .filter(
        (setting) =>
          !optionsClassicOnly() || CLASSIC_ONLY_FREE_SETTINGS.has(setting.id)
      )
      .map((setting): OptionLeverControl => ({
        id: 'graphics.' + setting.id,
        kind:
          setting.control === 'toggle'
            ? 'boolean'
            : setting.control === 'slider'
              ? 'number'
              : 'enum',
        label: graphicsSettingLabel(setting.id, setting.label),
        value: playerGraphicsValue(
          setting,
          setting.id === 'bloomIntensity' &&
            (import.meta.env.DEV || import.meta.env.MODE === 'debug') &&
            typeof location !== 'undefined' &&
            new URLSearchParams(location.search).get('preset') !== 'classic'
            ? 'high'
            : 'classic'
        ),
        ...(setting.range ?? {}),
        ...(setting.control === 'dropdown'
          ? { choices: LEVELS.filter((level) => isBuilt(setting, level)) }
          : {})
      }));
    if (controls.length > 0) groups.push({ controls, name: groupNames[key]() });
  }
  // spec: docs/specs/ui/classic-menu.md#options-access
  // T-537: Foot IK, a player setting in every build (the `groundDrop` lever stays for development).
  if (tab === 0)
    groups.push({
      controls: [
        {
          id: FOOT_IK_ROW,
          kind: 'boolean',
          label: m.menu_video_foot_ik(),
          value: readPlayerSettings().footIk
        }
      ],
      name: m.menu_section_animation()
    });
  // T-554: Positional audio, a player setting in every build.
  if (tab === 0)
    groups.push({
      controls: [
        {
          id: POSITIONAL_AUDIO_ROW,
          kind: 'boolean',
          label: m.menu_audio_positional_audio(),
          value: readPlayerSettings().positionalAudio
        }
      ],
      name: m.menu_section_audio()
    });
  const extra = new Map<string, OptionLeverControl[]>();
  for (const row of debug?.debugOptionRows() ?? []) {
    const [group = '', field = ''] = row.path.split('.');
    if (
      row.kind === 'readout' ||
      (group === 'graphics' &&
        playerGraphicsSettings.some((s) => s.id === field))
    )
      continue;
    const misc = [
      'camera',
      'radar',
      'test',
      'trajectoryAid',
      'windArrow'
    ].includes(group);
    if (tab !== (misc ? 3 : 0)) continue;
    const controls = extra.get(group) ?? [];
    controls.push({
      id: row.path,
      kind:
        row.kind === 'select'
          ? 'enum'
          : row.kind === 'colour'
            ? 'color'
            : row.kind,
      label: parameterName(field),
      value: row.value,
      ...(row.min === undefined ? {} : { min: row.min }),
      ...(row.max === undefined ? {} : { max: row.max }),
      ...(row.step === undefined ? {} : { step: row.step }),
      ...(row.options ? { choices: row.options } : {})
    });
    extra.set(group, controls);
  }
  for (const [name, controls] of extra)
    groups.push({
      controls,
      name: m.menu_debug_group({ name: parameterName(name) })
    });
  return groups;
}

/** Returns whether the renderer or the deferred debug binding accepted the choice. */
export async function setOptionLever(id: string, value: LeverValue) {
  if (id === FOOT_IK_ROW) {
    if (typeof value !== 'boolean') return false;
    writePlayerSettings({ ...readPlayerSettings(), footIk: value });
    return true;
  }
  if (id === POSITIONAL_AUDIO_ROW) {
    if (typeof value !== 'boolean') return false;
    writePlayerSettings({ ...readPlayerSettings(), positionalAudio: value });
    return true;
  }
  const key = id.startsWith('graphics.') ? id.slice('graphics.'.length) : '';
  if (playerGraphicsSettings.some((s) => s.id === key))
    return setPlayerGraphics(key, value);
  return (await debug?.setDebugOption(id, value)) ?? false;
}
