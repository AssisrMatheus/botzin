import { isLevel } from '@botzin/graphics-presets/settings';
import { createRegistry } from '@botzin/levers/registry';
import { parseLeversParam } from '@botzin/levers/url';
import { createLogger } from '@botzin/log/logger';

// Installs the lever registry for a debug build opened with `?debug` (ADR 0019 Decisions 3-4; T-391): creates it, binds
// the engine's own groups and hands scenes a binder and the URL settings. The page mounts the
// Inspector panel after activation when `?inspector` asks for it. It returns the
// console commands for `window.botzin.levers`. The owner (`Game.tsx`) calls `dispose` on unmount. Reached only by
// `await import()` behind `DEBUG_BUILD && ?debug`, so it and the registry never enter a production bundle.
// spec: docs/specs/game/engine/scene-levers.md#rules
import type { EngineLevers } from '../engine/engine.ts';

import { cell } from '../engine/lever-cell.ts';
import { setDebugTextureQuality } from '../engine/player-graphics.ts';
import {
  materialMapBindings,
  materialMapLevers
} from '../engine/textures/material-map-params.ts';
import {
  materialMapTuning,
  readMaterialMapSettings,
  setMaterialMapSettings
} from '../engine/textures/material-map-settings.ts';
import { attachDebugOptions, detachDebugOptions } from './option-bindings.ts';
import { createTestState, testLevers } from './test-levers.ts';

const log = createLogger().scope('levers');

/** Resolves after the next animation frame, so a `set` resolves once the frame that shows its value was queued. */
const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });

/** Logs one lever warning. */
const warn = (message: string) => {
  log.warn(message);
};

/** Creates the registry, binds every group, applies the URL and mounts the panel on request. */
export const installLevers = ({
  inspector,
  search
}: {
  inspector: boolean;
  search: string;
}) => {
  // Apply `?levers={"graphics.textureQuality":...}` before the first scene loads textures (INV-LEVERS-002: debug only).
  const initialTextureQuality: unknown = Reflect.get(
    parseLeversParam(search).entries,
    'graphics.textureQuality'
  );
  if (isLevel(initialTextureQuality))
    setDebugTextureQuality(initialTextureQuality);

  // Content-scope groups (the `cpu` tuning, T-521) are bound by a local match only, so the registry offers them whenever
  // one is bound; a networked match binds none.
  /** Offers content-scope groups: only a local match binds one. */
  const contentAllowed = () => true;
  const registry = createRegistry({
    afterFrame: nextFrame,
    contentAllowed,
    warn
  });
  const state = createTestState();
  const previousTuning = { ...materialMapTuning };
  const previousMaps = readMaterialMapSettings();
  const unbind = [
    registry.bind(materialMapLevers, materialMapBindings),
    registry.bind(testLevers, {
      gain: cell(state, 'gain'),
      mode: cell(state, 'mode'),
      muted: cell(state, 'muted'),
      tint: cell(state, 'tint')
    })
  ];

  let unmount: (() => void) | undefined;

  let initial: Promise<void> | undefined;

  /** Applies the URL to the groups bound for this match. */
  const applyInitial = () => {
    initial = (async () => {
      await attachDebugOptions(registry.commands);
      await registry.applyUrl(search);
    })();

    return initial;
  };

  return {
    commands: registry.commands,
    /** Removes the panel's groups, unbinds every engine group and drops the registry. */
    dispose: () => {
      Object.assign(materialMapTuning, previousTuning);
      setMaterialMapSettings(previousMaps);
      setDebugTextureQuality(undefined);
      detachDebugOptions(registry.commands);
      unmount?.();

      for (const release of unbind) {
        release();
      }

      registry.dispose();
    },
    /** Lets scenes bind their groups and apply the starting settings. */
    levers: { applyInitial, bind: registry.bind } satisfies EngineLevers,
    /**
     * Mounts the panel after activation and applies the URL for scenes without a startup settings step.
     */
    ready: async () => {
      await (initial ?? applyInitial());

      unmount = inspector
        ? (await import('./lever-panel.ts')).mountLeverPanel(registry, {
            onMissing: warn
          })
        : undefined;
    }
  };
};
