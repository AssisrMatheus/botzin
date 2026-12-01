import type { Material, Object3D, Scene } from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

import { HORIZON_LAYER } from '../horizon-layer.ts';
import {
  type FogSunLight,
  type FogVolumeLookup,
  layerFogNode,
  modernFogMarkOf
} from '../world-fog-layers-node.ts';
import { CLASSIC_FOG, type FogSetup, sameFog } from '../world-fog-layers.ts';
import { createWorldFogModel, type FogSky, installFog } from '../world-fog.ts';

/** What the fog reports: Classic's model alone, or the Modern layers with the evaluator drawn and the one asked for. */
export type FogDescription =
  | {
      readonly evaluator: 'closed-form' | 'march' | 'volume';
      /** Why the drawn evaluator differs from the requested one, when it does. */
      readonly fallback: null | string;
      readonly layers: number;
      readonly model: 'layers';
      readonly requested: FogSetup['requested'];
      readonly submerged: boolean;
    }
  | { readonly model: 'original' };

/** A material three.js may fog (every node material has `fog`; the base `Material` type does not declare it). */
type Foggable = Material & { fog?: boolean };

/** A marked material's Classic state, put back when the Modern fog goes. */
type Kept = { readonly fog: boolean; readonly visible: boolean };

/**
 * The one fog model (ADR 0015 Decision 6) and its scene attachment: Classic's original fog, or the Modern layer fog a
 * Volumetrics level above `classic` asks for (T-455, `setModel`).
 */
// spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
export const fogFeature = {
  apply: 'live',
  /**
   * Creates the original fog model from the map's sky (world_1's by default) and owns its scene attachment. The sky's
   * `fogStart` is the dev override the page read (a match param), never read from the URL here.
   */
  create: (sky?: FogSky) => {
    const model = createWorldFogModel(sky);
    let scene: Scene | undefined;
    /** Classic's node: kept while the Modern node is installed, so going back reinstalls the very same node. */
    let node: Scene['fogNode'] = null;
    let modernNode: Scene['fogNode'] = null;
    let setup: FogSetup = CLASSIC_FOG;
    /** The fog volume the installed node reads (T-462), when the level asks for it and one is built. */
    let volumeRead: FogVolumeLookup | undefined;
    const kept = new Map<Foggable, Kept>();
    /** Puts every marked material back to its Classic fog and visibility. */
    const restoreMarked = () => {
      for (const [material, state] of kept) {
        material.fog = state.fog;
        material.visible = state.visible;
        material.needsUpdate = true;
      }

      kept.clear();
    };
    /**
     * Fogs every marked material under `root` with the Modern node (or hides the Classic-only ones). Run on a level
     * change for the whole scene, and for each object added to the scene while the Modern fog is drawn (below), never
     * per frame.
     */
    const applyMarked = (root: Object3D) => {
      root.traverse((object) => {
        const owned = (object as { material?: Material | Material[] }).material;

        if (owned === undefined) return;

        for (const material of (Array.isArray(owned)
          ? owned
          : [owned]) as Foggable[]) {
          const mark = modernFogMarkOf(material);

          if (mark === undefined || kept.has(material)) continue;

          kept.set(material, {
            fog: material.fog === true,
            visible: material.visible
          });
          if (mark === 'classic-only') {
            material.visible = false;
          } else {
            if (mark === 'sky-backdrop') material.visible = true;
            material.fog = true;
            material.needsUpdate = true;
          }
        }
      });
    };
    // T-460 fix: a part built after the fog level (the Modern sky, made when a Clouds level above `classic` asks) is
    // marked as it joins the scene; before, it waited for the next fog-level change, so the drawn frame depended on
    // the order the settings were changed in (the sky unfogged when Clouds came after Volumetrics). A removed part stays
    // recorded: its material may be shared with parts still drawn, and Classic puts every recorded one back.
    /** Marks an object the scene gained while the Modern fog is drawn. */
    const onChildAdded = (event: { child: null | Object3D }) => {
      if (event.child !== null) applyMarked(event.child);
    };
    /** Follows the scene's direct children while the Modern fog is drawn. */
    const follow = (target: Scene | undefined, on: boolean) => {
      if (target === undefined) return;
      if (on) {
        target.addEventListener('childadded', onChildAdded);
      } else {
        target.removeEventListener('childadded', onChildAdded);
      }
    };
    /** Drops the Modern node, if any, and reinstalls Classic's. */
    const backToClassic = () => {
      const installed = modernNode;

      if (installed === null || installed === undefined) return;
      if (scene?.fogNode === installed) scene.fogNode = node;
      installed.dispose();
      modernNode = null;
      HORIZON_LAYER.unfogged.value = 1;
      follow(scene, false);
      restoreMarked();
      model.setClassicHaze(true);
    };
    /** Releases this feature's nodes without replacing another feature's fog. */
    const dispose = () => {
      backToClassic();
      node?.dispose();
      if (scene !== undefined && scene.fogNode === node) scene.fogNode = null;
      scene = undefined;
      node = null;
      setup = CLASSIC_FOG;
    };
    const feature = {
      /** Reports the fog drawn: `original`, or the layers with their evaluator and any fallback. */
      describe: (): FogDescription =>
        setup.model === 'original' || setup.evaluator === 'classic'
          ? { model: 'original' }
          : {
              evaluator:
                setup.evaluator === 'volume' && volumeRead === undefined
                  ? 'march'
                  : setup.evaluator,
              fallback:
                setup.requested === 'volume' && volumeRead === undefined
                  ? 'the fog volume is not built: the march draws the layers'
                  : null,
              layers: Math.min(setup.maxLayers, model.modern.layerSlots()),
              model: 'layers',
              requested: setup.requested,
              submerged: model.modern.submerged()
            },
      dispose,
      /** Installs this model into its scene after the match has created it. */
      install: (target: Scene) => {
        dispose();
        scene = target;
        installFog(target, model);
        node = target.fogNode;
      },
      model,
      /** Reports the attached nodes owned by this feature. */
      ownedResources: () =>
        (node === null ? 0 : 1) + (modernNode === null ? 0 : 1),
      /**
       * Draws the fog a resolved Volumetrics level asks for (`world-fog-layers.ts` `fogSetupOf`), at a frame boundary:
       * `original` is Classic's node and haze, exactly; `layers` installs the layer fog node with its evaluator and
       * layer cap over the scene lighting's sun, holds the Classic haze at 0 and fogs the marked materials. The same
       * setup changes nothing; a new one disposes the node it replaces.
       */
      // spec: docs/modern-rendering/fog.md#the-modern-fog-as-built
      setModel: (
        next: FogSetup,
        sun: FogSunLight,
        volume?: FogVolumeLookup
      ): Error | undefined => {
        if (scene === undefined)
          return new Error('the fog is not installed in a scene');

        const read = next.evaluator === 'volume' ? volume : undefined;

        if (sameFog(next, setup) && read === volumeRead) return undefined;

        if (next.model === 'original') {
          backToClassic();
          setup = next;
          volumeRead = undefined;

          return undefined;
        }

        const previous = modernNode;

        modernNode = layerFogNode(
          model.modern.uniforms,
          sun,
          next.evaluator === 'closed-form'
            ? 'closed-form'
            : read === undefined
              ? 'march'
              : 'volume',
          Math.min(next.maxLayers, model.modern.layerSlots()),
          read
        );
        volumeRead = read;
        scene.fogNode = modernNode;
        HORIZON_LAYER.unfogged.value = 0;
        previous?.dispose();
        model.setClassicHaze(false);
        applyMarked(scene);
        if (previous === null || previous === undefined) follow(scene, true);
        setup = next;

        return undefined;
      },
      /** The fog setup drawn now. */
      setup: () => setup,
      /** The fog parameters are applied through {@link setModel}. */
      update: (): Error | undefined => undefined
    };
    return feature satisfies FeatureInstance<{ readonly model: 'original' }>;
  },
  id: 'fog',
  seam: 'fog'
} satisfies GraphicsFeature<
  FogSky | undefined,
  { readonly model: 'original' },
  FeatureInstance<{ readonly model: 'original' }>
>;
