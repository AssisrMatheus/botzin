// spec: docs/specs/ui/hud.md#anonymous-feedback
import { expect, mock, onTestFinished, test } from 'bun:test';

import { captureFeedbackScreenshot } from './feedback-screenshot.ts';

/** Installs a picker for this test and restores the browser's own descriptor afterwards. */
function mockDevices(devices: object) {
  const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: devices
  });
  onTestFinished(() => {
    if (original) Object.defineProperty(navigator, 'mediaDevices', original);
    else Reflect.deleteProperty(navigator, 'mediaDevices');
  });
}

test('a different tab is rejected and all sharing stops before any pixels are read', async () => {
  const stop = mock();
  const identify = mock();
  const track = {
    /** Identifies a different tab. */
    getCaptureHandle: () => ({ handle: 'another tab' }),
    /** Reports a browser tab. */
    getSettings: () => ({ displaySurface: 'browser' }),
    stop
  };
  mockDevices({
    /** Selects the unrelated tab. */
    getDisplayMedia: () =>
      Promise.resolve({
        /** Lists every sharing track. */
        getTracks: () => [track],
        /** Lists the video track. */
        getVideoTracks: () => [track]
      }),
    setCaptureHandleConfig: identify
  });
  const result: unknown = await captureFeedbackScreenshot().catch(
    (error: unknown) => error
  );
  expect(result).toEqual(new Error('Select the current game tab'));
  expect(stop).toHaveBeenCalledTimes(1);
  expect(identify.mock.calls.at(-1)).toEqual([{}]);
});

test('a game tab frame is fitted to 720p and recompressed until its JPEG URL fits', async () => {
  let handle = '';
  const stop = mock();
  const track = {
    /** Identifies this page after it registers its handle. */
    getCaptureHandle: () => ({ handle }),
    /** Reports a tab capture. */
    getSettings: () => ({ displaySurface: 'browser' }),
    readyState: 'live',
    stop
  };
  /** Returns the single game-tab track. */
  const tracks = () => [track];
  mockDevices({
    getDisplayMedia: mock(() =>
      Promise.resolve({
        getTracks: tracks,
        getVideoTracks: tracks
      })
    ),
    setCaptureHandleConfig: mock((config: { handle?: string }) => {
      handle = config.handle ?? '';
    })
  });
  const sizes: number[][] = [];
  const video = {
    cancelVideoFrameCallback: mock(),
    pause: mock(),
    play: mock(() => Promise.resolve()),
    requestVideoFrameCallback: mock((callback: () => void) => {
      queueMicrotask(callback);
      return 1;
    }),
    srcObject: null,
    videoHeight: 1440,
    videoWidth: 2560
  };
  const canvas = {
    getContext: mock(() => ({ drawImage: mock() })),
    height: 0,
    toDataURL: mock(() => {
      sizes.push([canvas.width, canvas.height]);
      return (
        'data:image/jpeg;base64,' +
        (sizes.length === 1 ? 'A'.repeat(512_000) : '/9j/')
      );
    }),
    width: 0
  };
  const original = Object.getOwnPropertyDescriptor(document, 'createElement');
  Object.defineProperty(document, 'createElement', {
    configurable: true,
    /** Supplies the decoder and encoder used by the capture. */
    value: (tag: string) => (tag === 'video' ? video : canvas)
  });
  onTestFinished(() => {
    if (original) Object.defineProperty(document, 'createElement', original);
    else Reflect.deleteProperty(document, 'createElement');
  });
  expect(await captureFeedbackScreenshot()).toBe('data:image/jpeg;base64,/9j/');
  expect(sizes).toEqual([
    [1280, 720],
    [1088, 612]
  ]);
  expect(handle).toBe('');
  expect(stop).toHaveBeenCalledTimes(1);
  expect(video.srcObject).toBeNull();
});
