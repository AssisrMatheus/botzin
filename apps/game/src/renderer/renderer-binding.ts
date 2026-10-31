// Connects the bus to what the renderer exposes, and nothing else: the engine never reads React, and the
// binding never imports three.js, so a test can drive it with a fake port.
import type { GameBus } from '../shell/game-bus.ts';

/** What the renderer lets the bus do to it. */
export type RendererPort = {
  readonly reset: () => void;
  readonly setLabelsVisible: (visible: boolean) => void;
  readonly setPaused: (paused: boolean) => void;
};

/**
 * Pushes the HUD's settings into the renderer on every change, plus once now, and runs `scene/reset` events.
 * Returns the function that detaches both.
 */
export const bindRenderer = (bus: GameBus, port: RendererPort) => {
  let { labels, paused } = bus.getState().settings;

  port.setLabelsVisible(labels);
  port.setPaused(paused);

  const stopState = bus.subscribe(() => {
    const next = bus.getState().settings;

    if (next.labels !== labels) {
      port.setLabelsVisible(next.labels);
    }

    if (next.paused !== paused) {
      port.setPaused(next.paused);
    }

    ({ labels, paused } = next);
  });
  const stopEvents = bus.onEvent((event) => {
    if (event.type === 'scene/reset') {
      port.reset();
    }
  });

  return () => {
    stopState();
    stopEvents();
  };
};
