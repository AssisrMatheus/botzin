import { createRegistry } from '@botzin/levers/registry';
import { createLogger } from '@botzin/log/logger';

// Installs the lever registry for a debug build opened with `?debug` (ADR 0019 Decisions 3-4; T-391): creates it, binds
// the engine's own groups (the `test` group), hands the scenes a binder for theirs (`levers`), and after the first scene
// has activated (`ready`) applies `?levers=` and mounts the Inspector panel when `?inspector` asks for it. It returns the
// console commands for `window.botzin.levers`. The owner (`Game.tsx`) calls `dispose` on unmount. Reached only by
// `await import()` behind `DEBUG_BUILD && ?debug`, so it and the registry never enter a production bundle.
// spec: docs/specs/game/engine/scene-levers.md#rules
import type { EngineLevers } from '../engine/engine.ts';

import { cell } from '../engine/lever-cell.ts';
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
  const registry = createRegistry({ afterFrame: nextFrame, warn });
  const state = createTestState();
  const unbind = [
    registry.bind(testLevers, {
      gain: cell(state, 'gain'),
      mode: cell(state, 'mode'),
      muted: cell(state, 'muted'),
      tint: cell(state, 'tint')
    })
  ];

  let unmount: (() => void) | undefined;

  return {
    commands: registry.commands,
    /** Removes the panel's groups, unbinds every engine group and drops the registry. */
    dispose: () => {
      unmount?.();

      for (const release of unbind) {
        release();
      }

      registry.dispose();
    },
    /** What the engine hands its scenes: they bind their own groups on this registry at `activate`. */
    levers: { bind: registry.bind } satisfies EngineLevers,
    /**
     * Applies `?levers=` and mounts the panel when `?inspector` asks. The page calls it once the first scene has
     * activated, so the scene's groups are bound and the URL's keys and the panel's controls find them.
     */
    ready: async () => {
      await registry.applyUrl(search);

      unmount = inspector
        ? (await import('./lever-panel.ts')).mountLeverPanel(registry, {
            onMissing: warn
          })
        : undefined;
    }
  };
};
