// spec: docs/specs/game/shell.md#layers
/** Paints a repeating activity pulse on the overlay's transferred surface, on the worker's own animation clock. */
self.addEventListener(
  'message',
  (event: MessageEvent<OffscreenCanvas>) => {
    const canvas = event.data;
    // A tiny software-backed surface stays paintable while the game occupies the GPU with its first pipelines.
    const context = canvas.getContext('2d', { willReadFrequently: true });

    if (context === null || typeof self.requestAnimationFrame !== 'function')
      return;

    context.fillStyle = '#101418';
    /** Pulses three dots in sequence without consuming or predicting the asset progress fraction. */
    const draw = (time: number) => {
      context.clearRect(0, 0, canvas.width, canvas.height);
      for (let index = 0; index < 3; index += 1) {
        const phase = (time / 1200 - index / 3) * 2 * Math.PI;

        context.globalAlpha = 0.6 + 0.4 * Math.cos(phase);
        context.beginPath();
        context.arc(16 + 32 * index, 16, 9, 0, 2 * Math.PI);
        context.fill();
      }
      self.requestAnimationFrame(draw);
    };

    self.requestAnimationFrame(draw);
  },
  { once: true }
);
