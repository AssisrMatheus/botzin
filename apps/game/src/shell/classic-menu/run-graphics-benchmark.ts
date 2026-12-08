// spec: docs/specs/ui/classic-menu.md#graphics-benchmark
import { CLASSIC_ONLY_FREE_SETTINGS } from '@botzin/graphics-presets/rules';

import { currentBackend } from '../../engine/backends/backend.ts';
import { calibrateGraphics } from '../../engine/graphics-benchmark.ts';
import {
  applyPlayerGraphicsSettings,
  playerGraphicsValue,
  playerVideoSettings,
  suspendPlayerRendering
} from '../../engine/player-graphics.ts';
import { gameLink } from '../../pages/_release-query.ts';

/** Owns the isolated local match frame, the user's input lock and the single final preference write. */
export async function runGraphicsBenchmark(
  iframe: HTMLIFrameElement,
  onProgress: (map: string, trial: number) => void,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const frame = iframe.contentWindow;
  if (!frame) throw new Error('Benchmark frame is unavailable');
  const guard = new AbortController();
  const options = { capture: true, passive: false, signal: guard.signal };
  for (const name of [
    'keydown',
    'keyup',
    'keypress',
    'beforeinput',
    'input',
    'pointerdown',
    'pointerup',
    'pointermove',
    'pointercancel',
    'mousedown',
    'mouseup',
    'mousemove',
    'click',
    'dblclick',
    'auxclick',
    'contextmenu',
    'wheel',
    'touchstart',
    'touchmove',
    'touchend',
    'dragstart',
    'drop'
  ])
    window.addEventListener(name, blockInput, options);
  const resume = suspendPlayerRendering();
  let map: string | undefined;
  let trial = 0;
  try {
    const initial = Object.fromEntries(
      playerVideoSettings.map(
        (setting) => [setting.id, playerGraphicsValue(setting)] as const
      )
    );
    // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
    // The WebGL 2 fallback draws Classic only: the run measures that look and tunes the frame cap, nothing else.
    const free =
      currentBackend() === 'webgl2' ? CLASSIC_ONLY_FREE_SETTINGS : undefined;
    const result = await calibrateGraphics(
      async (nextMap, settings, verification) => {
        signal.throwIfAborted();
        const id = ++trial;
        onProgress(nextMap, id);
        if (nextMap !== map) {
          const url = gameLink(location.href);
          url.search = new URLSearchParams({
            ...Object.fromEntries(url.searchParams),
            benchmarkScene: '1',
            map: nextMap,
            match: '',
            preset: 'modern',
            // The frame is its own page: a forced fallback (`?renderer=webgl2`) has to be handed to it.
            ...(free === undefined ? {} : { renderer: 'webgl2' })
          }).toString();
          await receive(
            frame,
            signal,
            (message) => message.type === 'benchmark-ready' || undefined,
            () => {
              frame.location.replace(url.href);
            }
          );
          map = nextMap;
        }
        return receive(
          frame,
          signal,
          (message) =>
            message.type === 'benchmark-unsupported' && message.id === id
              ? null
              : message.type === 'benchmark-sample' &&
                  message.id === id &&
                  Array.isArray(message.frames) &&
                  message.frames.every(
                    (ms: unknown) =>
                      typeof ms === 'number' && Number.isFinite(ms) && ms > 0
                  )
                ? (message.frames as number[])
                : undefined,
          () => {
            frame.postMessage(
              { id, settings, type: 'benchmark-trial', verification },
              location.origin
            );
          }
        );
      },
      initial,
      free
    );
    signal.throwIfAborted();
    // The saved look settings of a Classic-only page are kept for a later visit with WebGPU.
    const chosen =
      free === undefined
        ? result.settings
        : Object.fromEntries(
            Object.entries(result.settings).filter(([id]) => free.has(id))
          );
    if (!applyPlayerGraphicsSettings(chosen))
      throw new Error('The renderer rejected the benchmark settings');
    return result;
  } finally {
    guard.abort();
    iframe.src = 'about:blank';
    resume?.();
  }
}

/** Suppresses game and menu input while leaving tab and OS controls to the browser. */
function blockInput(event: Event) {
  event.stopImmediatePropagation();
  event.preventDefault();
}

/** Waits for this particular frame's response. Time in a hidden tab does not exhaust the watchdog. */
function receive<T>(
  frame: Window,
  signal: AbortSignal,
  decode: (message: Record<string, unknown>) => T | undefined,
  send: () => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const events = new AbortController();
    const options = { signal: events.signal };
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** Releases all listeners before delivering or rejecting a response. */
    const close = () => {
      clearTimeout(timer);
      events.abort();
    };
    /** Rejects an interrupted trial without saving a partial profile. */
    const fail = (error: unknown) => {
      close();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    /** A renderer which never boots or finishes a trial must release the input lock. */
    const watchdog = () => {
      clearTimeout(timer);
      if (!document.hidden)
        timer = setTimeout(() => {
          fail(new Error('Benchmark timed out'));
        }, 180_000);
    };
    signal.addEventListener(
      'abort',
      () => {
        fail(signal.reason);
      },
      options
    );
    document.addEventListener('visibilitychange', watchdog, options);
    window.addEventListener(
      'message',
      (event: MessageEvent<unknown>) => {
        if (
          event.origin !== location.origin ||
          event.source !== frame ||
          !event.data ||
          typeof event.data !== 'object'
        )
          return;
        const message = event.data as Record<string, unknown>;
        if (message.type === 'benchmark-error') {
          fail(new Error(String(message.message)));
          return;
        }
        const result = decode(message);
        if (result !== undefined) {
          close();
          resolve(result);
        }
      },
      options
    );
    watchdog();
    try {
      send();
    } catch (error) {
      fail(error);
    }
  });
}
