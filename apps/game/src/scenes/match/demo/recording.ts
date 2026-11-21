// spec: docs/specs/game/scenes/match.md#recording-and-demo-playback
// The browser's demo storage uses the render frame ABI (ADR 0024).
import type { MatchParams } from '../../params.ts';

/** The browser demo format version, independent of the frame ABI. */
const DEMO_VERSION = 1;
/** A recording ends at this size so a long match cannot exhaust the tab's memory. */
const MAX_BYTES = 64 * 1024 * 1024;
const CAPACITY = 1000;

/** The bytes delivered by a match driver's existing frame reader. */
export type CaptureFrame = (
  memory: ArrayBufferLike,
  pointer: number,
  length: number,
  simMs: number
) => void;

/** The browser demo as saved in IndexedDB. */
export type Demo = {
  readonly frames: readonly DemoFrame[];
  readonly settings: DemoSettings;
  readonly version: typeof DEMO_VERSION;
};

/** A copied WASM frame, with its simulation time relative to the start of the capture. */
export type DemoFrame = { readonly bytes: ArrayBuffer; readonly ms: number };

/** Only local playback metadata is stored. Room and relay credentials never enter a demo. */
export type DemoSettings = Pick<MatchParams, 'map' | 'setup' | 'versions'> & {
  readonly localClient: null | number;
};

/** Formats the recording names in slot order (script:base/client/recordings.cs:115-128). */
export const demoName = (slot: number) =>
  `demo${String(slot).padStart(3, '0')}`;

/** Returns the first free slot, if the original's 1,000 slots are occupied only in part. */
export const nextDemoName = (names: readonly IDBValidKey[]) => {
  const used = new Set(names);

  for (let slot = 0; slot < CAPACITY; slot += 1) {
    const name = demoName(slot);

    if (!used.has(name)) return name;
  }

  return undefined;
};

/** Records independent frame tails from the match drivers, copying only while F3 recording is active. */
export const createDemoRecorder = (save: (demo: Demo) => void) => {
  let recording:
    | undefined
    | {
        bytes: number;
        frames: DemoFrame[];
        settings: DemoSettings;
        start: number;
      };

  /** Ends the current recording before handing ownership of its frames to storage. */
  const stop = () => {
    const finished = recording;

    recording = undefined;
    if (finished !== undefined && finished.frames.length > 0) {
      save({
        frames: finished.frames,
        settings: finished.settings,
        version: DEMO_VERSION
      });
    }
  };

  /** Begins a fresh capture. F3 finalizes a previous capture first. */
  const start = (settings: DemoSettings) => {
    stop();
    recording = { bytes: 0, frames: [], settings, start: -1 };
  };

  /** Captures a complete frame, including its HUD and event tail, before WASM reuses its memory. */
  const capture: CaptureFrame = (memory, pointer, length, simMs) => {
    if (recording === undefined) return;
    // ADR 0024: bit 0 at byte 6 marks the presence of a tail. A tail-less frame adds interpolation only.
    const bytes = new Uint8Array(memory, pointer, length);
    if (((bytes[6] ?? 0) & 1) === 0) return;
    if (recording.bytes + length > MAX_BYTES) {
      stop();

      return;
    }
    if (recording.start < 0) recording.start = simMs;
    const ms = simMs - recording.start;
    const last = recording.frames.at(-1);

    if (last !== undefined && ms < last.ms) {
      // A local match restart begins a new timeline.
      stop();

      return;
    }

    recording.frames.push({ bytes: bytes.slice().buffer, ms });
    recording.bytes += length;
  };

  return { capture, start, stop };
};

/** Opens the origin's database of browser demos. */
const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('botzin-demos', 1);

    /** Creates the demos store on the first visit. */
    request.onupgradeneeded = () => {
      request.result.createObjectStore('demos');
    };
    /** Reports why storage could not be accessed. */
    request.onerror = () => {
      reject(
        request.error ?? new Error('Could not access browser recordings.')
      );
    };
    /** Returns the database or the requested record. */
    request.onsuccess = () => {
      resolve(request.result);
    };
  });

/** Allocates a name and stores the demo in the same transaction, including when two tabs save concurrently. */
export const saveDemo = async (demo: Demo) => {
  const database = await open();

  try {
    return await new Promise<string>((resolve, reject) => {
      const transaction = database.transaction('demos', 'readwrite');
      const store = transaction.objectStore('demos');
      const keys = store.getAllKeys();
      let name: string | undefined;

      /** Reserves the first free slot while this write transaction owns the store. */
      keys.onsuccess = () => {
        name = nextDemoName(keys.result);
        if (name !== undefined) store.add(demo, name);
      };
      /** Reports a failed write, including quota exhaustion. */
      transaction.onabort = () => {
        reject(transaction.error ?? new Error('Could not save the recording.'));
      };
      /** Reports a saved demo only after the transaction commits. */
      transaction.oncomplete = () => {
        if (name === undefined)
          reject(new Error('All 1,000 recording slots are occupied.'));
        else resolve(name);
      };
    });
  } finally {
    database.close();
  }
};

/** Reads one value from the demo store and closes the connection. */
const read = async (key?: string) => {
  const database = await open();

  try {
    return await new Promise<unknown>((resolve, reject) => {
      const store = database.transaction('demos').objectStore('demos');
      const request = key === undefined ? store.getAllKeys() : store.get(key);

      /** Reports why storage could not be accessed. */
      request.onerror = () => {
        reject(
          request.error ?? new Error('Could not access browser recordings.')
        );
      };
      /** Returns the database or the requested record. */
      request.onsuccess = () => {
        resolve(request.result);
      };
    });
  } finally {
    database.close();
  }
};

/** Checks the version and frame envelope of a demo previously saved by this browser. */
const isDemo = (demo: unknown): demo is Demo => {
  if (
    typeof demo !== 'object' ||
    demo === null ||
    !('version' in demo) ||
    demo.version !== DEMO_VERSION ||
    !('frames' in demo) ||
    !Array.isArray(demo.frames) ||
    demo.frames.length === 0 ||
    !('settings' in demo) ||
    typeof demo.settings !== 'object' ||
    demo.settings === null ||
    !('localClient' in demo.settings) ||
    (demo.settings.localClient !== null &&
      (typeof demo.settings.localClient !== 'number' ||
        !Number.isSafeInteger(demo.settings.localClient) ||
        demo.settings.localClient < 0))
  )
    return false;

  let last = 0;
  let size = 0;

  const frames: readonly unknown[] = demo.frames;

  for (const frame of frames) {
    if (
      typeof frame !== 'object' ||
      frame === null ||
      !('bytes' in frame) ||
      !('ms' in frame) ||
      !(frame.bytes instanceof ArrayBuffer) ||
      frame.bytes.byteLength === 0 ||
      typeof frame.ms !== 'number' ||
      !Number.isSafeInteger(frame.ms) ||
      frame.ms < last
    )
      return false;

    last = frame.ms;
    size += frame.bytes.byteLength;
    if (size > MAX_BYTES) return false;
  }

  return true;
};

/** Loads a demo by its slot name. */
export const loadDemo = async (name: string) => {
  if (!/^demo\d{3}$/u.test(name)) return new Error('Invalid recording name.');

  try {
    const demo = await read(name);

    return isDemo(demo)
      ? demo
      : new Error(
          `Recording ${name} is missing or uses an unsupported browser demo format.`
        );
  } catch {
    return new Error('Could not open browser recordings.');
  }
};

/** Lists recording names in slot order. */
export const listDemos = async () => {
  const names = await read();

  return Array.isArray(names)
    ? names.filter(
        (name): name is string =>
          typeof name === 'string' && /^demo\d{3}$/u.test(name)
      )
    : [];
};
