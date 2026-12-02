// spec: docs/specs/game/shell.md#layers
import { onSettled } from 'solid-js';

/** Draws the activity indicator independently while the main thread prepares the match. */
export const LoadingActivity = () => {
  let canvas: HTMLCanvasElement | undefined;

  onSettled(() => {
    if (
      canvas === undefined ||
      typeof Worker === 'undefined' ||
      typeof canvas.transferControlToOffscreen !== 'function' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return undefined;
    }

    let worker: undefined | Worker;

    try {
      worker = new Worker(
        new URL('./loading-activity.worker.ts', import.meta.url),
        {
          type: 'module'
        }
      );
      const surface = canvas.transferControlToOffscreen();

      worker.postMessage(surface, [surface]);
    } catch {
      // A browser or content policy may deny the worker. The status text and progress meter still work.
      worker?.terminate();

      return undefined;
    }

    return () => {
      worker.terminate();
    };
  });

  return (
    <canvas
      aria-hidden="true"
      class="loading-activity"
      height={32}
      ref={(node) => {
        canvas = node;
      }}
      width={96}
    />
  );
};
