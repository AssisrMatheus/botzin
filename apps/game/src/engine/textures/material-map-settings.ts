// spec: docs/specs/game/engine/scene-levers.md#generated-material-maps

/** Renderer-only switches for generated maps on materials with free slots. */
export type MaterialMapSettings = Readonly<{
  height: boolean;
  normal: boolean;
  normalMethod: 'learned' | 'sobel';
  roughness: boolean;
}>;

/** Source defaults shared by the engine and its debug lever schema. */
export const DEFAULT_MATERIAL_MAP_SETTINGS: MaterialMapSettings = Object.freeze(
  {
    height: false,
    normal: false,
    normalMethod: 'learned',
    roughness: false
  }
);

let settings = DEFAULT_MATERIAL_MAP_SETTINGS;
const listeners = new Set<(next: MaterialMapSettings) => void>();

/** Returns the same immutable snapshot until a switch or the normal method changes. */
export const readMaterialMapSettings = () => settings;

/** Updates one renderer parameter and synchronously publishes changes. */
export function setMaterialMapSetting<K extends keyof MaterialMapSettings>(
  key: K,
  value: MaterialMapSettings[K]
) {
  if (settings[key] === value) return;
  setMaterialMapSettings({ ...settings, [key]: value });
}

/** Replaces the renderer parameters as one change, including when a debug session restores its starting values. */
export function setMaterialMapSettings(next: MaterialMapSettings) {
  if (
    settings.height === next.height &&
    settings.normal === next.normal &&
    settings.normalMethod === next.normalMethod &&
    settings.roughness === next.roughness
  )
    return;
  settings = Object.freeze({ ...next });
  for (const listener of listeners) listener(settings);
}

/** Observes subsequent changes until the owner releases its subscription. */
export function subscribeMaterialMapSettings(
  listener: (next: MaterialMapSettings) => void
) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The look values of the generated maps (debug levers may move them; read once a frame). */
export const materialMapTuning = {
  /** Bump strength: the height's screen-space gradient scale. */
  bumpScale: 1,
  /** Tangent-space normal strength (xy scale); 1 is the map as baked. */
  normalStrength: 1,
  /** How strongly the mapped normal re-shades the baked light (0: not at all). */
  relief: 1,
  /** The sun specular lobe's gain over the dielectric F0. */
  specular: 1
};
