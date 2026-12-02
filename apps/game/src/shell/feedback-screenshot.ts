// spec: docs/specs/ui/hud.md#anonymous-feedback
/** Chromium's tab identification API, outside TypeScript's DOM declarations. */
type CaptureDevices = Partial<MediaDevices> & {
  setCaptureHandleConfig?: (config: {
    handle?: string;
    permittedOrigins?: string[];
  }) => void;
};
/** Capture handle of the surface the player selected in the browser's picker. */
type CaptureTrack = MediaStreamTrack & {
  getCaptureHandle?: () => null | { handle: string };
};

const JPEG_PREFIX = 'data:image/jpeg;base64,';
const MAX_BYTES = 500 * 1024;
const FRAME_TIMEOUT_MS = 5000;

/** Captures this tab's composed pixels after the caller dismisses the dialog in the same click handler. */
export async function captureFeedbackScreenshot(): Promise<string> {
  const devices = (navigator as { mediaDevices?: CaptureDevices }).mediaDevices;
  if (!devices?.setCaptureHandleConfig || !devices.getDisplayMedia)
    throw new Error('Tab capture unavailable');

  const handle = crypto.randomUUID();
  devices.setCaptureHandleConfig({
    handle,
    permittedOrigins: [location.origin]
  });
  let stream: MediaStream | undefined;
  try {
    // The picker requires transient activation. Keep this call ahead of every await.
    const options = {
      audio: false,
      monitorTypeSurfaces: 'exclude',
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      surfaceSwitching: 'exclude',
      video: { displaySurface: 'browser' }
    };
    stream = await devices.getDisplayMedia(options);
    const track: CaptureTrack | undefined = stream.getVideoTracks()[0];
    if (
      track?.getSettings().displaySurface !== 'browser' ||
      track.getCaptureHandle?.()?.handle !== handle
    )
      throw new Error('Select the current game tab');
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    let callback = 0;
    let timeout: number | undefined;
    try {
      const frame = new Promise<void>((resolve, reject) => {
        timeout = window.setTimeout(() => {
          reject(new Error('Tab frame timed out'));
        }, FRAME_TIMEOUT_MS);
        callback = video.requestVideoFrameCallback(() => {
          resolve();
        });
        void video.play().catch(reject);
      });
      await frame;
      if (
        track.readyState !== 'live' ||
        track.getCaptureHandle()?.handle !== handle
      )
        throw new Error('Game tab capture ended');
      return encodeFrame(video);
    } finally {
      window.clearTimeout(timeout);
      video.cancelVideoFrameCallback(callback);
      video.pause();
      video.srcObject = null;
    }
  } finally {
    for (const track of stream?.getTracks() ?? []) track.stop();
    devices.setCaptureHandleConfig({});
  }
}

/** Encodes the frame at its original aspect ratio, using the smallest necessary downscale. */
function encodeFrame(video: HTMLVideoElement): string {
  if (!video.videoWidth || !video.videoHeight)
    throw new Error('Missing tab frame');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  let scale = Math.min(1, 1280 / video.videoWidth, 720 / video.videoHeight);
  for (let attempt = 0; attempt < 5; attempt++) {
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL('image/jpeg', 0.82);
    if (!image.startsWith(JPEG_PREFIX))
      throw new Error('JPEG encoding unavailable');
    if (image.length <= MAX_BYTES) return image;
    scale *= Math.min(0.85, Math.sqrt(MAX_BYTES / image.length));
  }
  throw new Error('Screenshot exceeds size limit');
}
