// The loaders the match's driver asks for the field item and each weapon (T-390): they lease the shape from the engine's
// GPU content cache, so a match loaded again finds them built, and the template's `dispose` gives the lease back.
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

import type { GpuContentCache } from '../../engine/assets/gpu-cache.ts';
import type { GeometryDetail } from '../../render-kit/shapes/static-detail.ts';
import type { SceneLighting } from '../../render-kit/stack/scene-lighting.ts';
import type { ShapeLoaders } from './driver.ts';

import {
  loadDroneModel,
  loadItemModel,
  loadProjectileModel,
  loadWeaponModel
} from '../../render-kit/shapes/shape-template.ts';

/** What the loaders are built from. */
export type ShapeLoaderInputs = Readonly<{
  /** The match's live geometry detail scale, shared by its mounted shapes. */
  geometryDetail?: GeometryDetail;
  /** The engine's GPU content cache. */
  gpu: GpuContentCache;
  /** The engine's KTX2 loader. */
  ktx: KTX2Loader;
  /** The match's lighting, which the scene's copy of each template follows. */
  lighting: SceneLighting;
}>;

/** The template loaders: the real ones by default, fakes in a test. */
export type ShapeLoaderParts = Readonly<{
  loadDroneModel?: typeof loadDroneModel;
  loadItemModel: typeof loadItemModel;
  loadProjectileModel?: typeof loadProjectileModel;
  loadWeaponModel: typeof loadWeaponModel;
}>;

const REAL_PARTS: ShapeLoaderParts = {
  loadDroneModel,
  loadItemModel,
  loadProjectileModel,
  loadWeaponModel
};

/** The driver's item, projectile and weapon loaders over the engine's cache. */
// spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
export const createShapeLoaders = (
  { geometryDetail, gpu, ktx, lighting }: ShapeLoaderInputs,
  parts: ShapeLoaderParts = REAL_PARTS
): ShapeLoaders => ({
  /** Leases a drone's shape. */
  drone: (url) =>
    (parts.loadDroneModel ?? loadDroneModel)(url, ktx, lighting, gpu),
  /** Leases the field item's shape. */
  item: (url) => parts.loadItemModel(url, ktx, lighting, gpu),
  /** Leases a projectile's shape. */
  projectile: (url) =>
    (parts.loadProjectileModel ?? loadProjectileModel)(url, ktx, lighting, gpu),
  /** Leases a weapon's shape. */
  weapon: (url) =>
    parts.loadWeaponModel(url, ktx, lighting, gpu, undefined, geometryDetail)
});
