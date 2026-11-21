// script:base/client/default.bind.cs:635-637, screenshot.cs:68-93 and defaults.cs:41 (PNG).
/** Creates the screenshot action for this session, numbered as in doScreenShot. */
export const createScreenshot = (canvas: HTMLCanvasElement) => {
  let sequence = 0;
  let session = 0;
  return () => {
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
    const name =
      'screenshot_' +
      String(session).padStart(3, '0') +
      '-' +
      String(sequence++).padStart(5, '0') +
      '.png';
    requestAnimationFrame(() => {
      canvas.toBlob((blob) => {
        if (blob === null) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => {
          URL.revokeObjectURL(url);
        }, 1000);
      }, 'image/png');
    });
  };
};

/** Toggles the whole game stage, including its DOM HUD. */
export const toggleFullscreen = () => {
  if (!document.fullscreenEnabled) return;
  const action = document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
  void action.catch(() => undefined);
};
