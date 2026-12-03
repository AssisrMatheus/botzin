// spec: docs/specs/game/engine/asset-loading.md#required-and-deferred
import type { EventBus } from '../event-bus.ts';
import type { SceneEvent } from '../scenes/scene-definition.ts';
import type { WorldTextures } from './world-textures.ts';

/** The scheduling decision that led to a file request. */
export type TextureLane = 'deferred' | 'prefetch' | 'required';

/** Publishes file requests and decode outcomes on the owning scene, using the logical asset URL. */
export const observeTextureRequests = (
  textures: WorldTextures,
  events: EventBus<SceneEvent>,
  lane: () => TextureLane
): WorldTextures => {
  /** Starts one file request and preserves its return value or original error. */
  const request = async <T>(name: string, load: () => Promise<T>) => {
    events.emit({ lane: lane(), name, type: 'asset:request' });
    try {
      const asset = await load();
      events.emit({ name, type: 'asset:ready' });
      return asset;
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error));
      events.emit({ cause, name, type: 'asset:failed' });
      throw error;
    }
  };
  return {
    ...textures,
    /** Includes the raw data image's decode in file readiness. */
    loadData: (name) => request(name, () => textures.loadData(name)),
    /** Includes transcode and material creation in model readiness. */
    loadGltf: (name) => request(name, () => textures.loadGltf(name)),
    /** Includes the GPU texture's decode in file readiness. */
    loadTexture: (name, options) =>
      request(name, () => textures.loadTexture(name, options))
  };
};
