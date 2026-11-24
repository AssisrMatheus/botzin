import { devicePreferences } from '../../engine/device-preferences.ts';
// script:base/client/screenshot.cs:86-119 and defaults.cs:41 (PNG).
let sequence = 0;
let session = 0;

/** Downloads the current match output, including its GPU overlay layers, before presentation discards it. */
export const saveScreenshot = async (
  width: number,
  height: number,
  readFrame: (
    width: number,
    height: number,
    layers: number
  ) => Promise<Uint8Array>
) => {
  if (sequence === 0) {
    try {
      session =
        ((Number(localStorage.getItem('botzin.screenshot.session')) || 0) %
          999) +
        1;
      localStorage.setItem('botzin.screenshot.session', String(session));
    } catch {
      session = 1;
    }
  }
  sequence += 1;
  const jpeg = devicePreferences().jpeg;
  const name =
    'screenshot_' +
    String(session).padStart(3, '0') +
    '-' +
    String(sequence).padStart(5, '0') +
    (jpeg ? '.jpg' : '.png');
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Image encoder unavailable');
  // The first offscreen pass can still hold the previous target (scene-stats.ts).
  await readFrame(width, height, -1);
  const pixels = await readFrame(width, height, -1);
  const image = new ImageData(new Uint8ClampedArray(pixels), width, height);
  // The pipeline encodes the displayed colour in RGB. Its alpha is auxiliary and the screenshot is opaque.
  for (let offset = 3; offset < image.data.length; offset += 4)
    image.data[offset] = 255;
  context.putImageData(image, 0, 0);
  const blob = await canvas.convertToBlob({
    type: jpeg ? 'image/jpeg' : 'image/png'
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
};

/** Toggles the whole game stage, including its DOM HUD. */
export const toggleFullscreen = () => {
  if (!document.fullscreenEnabled) return;
  const action = document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
  void action.catch(() => undefined);
};
