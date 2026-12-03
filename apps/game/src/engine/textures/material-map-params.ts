// spec: docs/specs/game/engine/scene-levers.md#generated-material-maps
import { defineLevers } from '@botzin/levers/schema';

import { cell } from '../lever-cell.ts';
import {
  DEFAULT_MATERIAL_MAP_SETTINGS,
  type MaterialMapSettings,
  materialMapTuning,
  readMaterialMapSettings,
  setMaterialMapSetting
} from './material-map-settings.ts';

const { height, normal, normalMethod, roughness } =
  DEFAULT_MATERIAL_MAP_SETTINGS;
const enableMaps = { height, normal, roughness };

/** Developer controls for comparing generated maps at runtime. */
export const materialMapLevers = defineLevers(
  'materialMaps',
  {
    normalMethod: {
      options: ['learned', 'sobel'],
      value: normalMethod
    },
    // setMany applies declaration order. Select the variant before enabling its first download.
    ...enableMaps,
    bumpScale: { number: [materialMapTuning.bumpScale, 0, 4, 0.05] },
    normalStrength: { number: [materialMapTuning.normalStrength, 0, 4, 0.05] },
    relief: { number: [materialMapTuning.relief, 0, 2, 0.05] },
    specular: { number: [materialMapTuning.specular, 0, 4, 0.05] }
  },
  { source: 'apps/game/src/engine/textures/material-map-settings.ts' }
);

/** Binds a registry key directly to the snapshot used by the renderer. */
const binding = <K extends keyof MaterialMapSettings>(key: K) => ({
  /** Reads the current renderer value. */
  read: () => readMaterialMapSettings()[key],
  /** Publishes the validated switch. */
  write: (value: MaterialMapSettings[K]) => {
    setMaterialMapSetting(key, value);
  }
});

/** Engine-level bindings shared by the Inspector, URL and console. */
export const materialMapBindings = {
  bumpScale: cell(materialMapTuning, 'bumpScale'),
  height: binding('height'),
  normal: binding('normal'),
  normalMethod: {
    /** Reads the selected normal variant. */
    read: () => readMaterialMapSettings().normalMethod,
    /** Narrows the registry's string select to the internal parameter type. */
    write: (value: string) => {
      if (value === 'learned' || value === 'sobel')
        setMaterialMapSetting('normalMethod', value);
    }
  },
  normalStrength: cell(materialMapTuning, 'normalStrength'),
  relief: cell(materialMapTuning, 'relief'),
  roughness: binding('roughness'),
  specular: cell(materialMapTuning, 'specular')
};
