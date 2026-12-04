// T-552: the stutter capture (`window.botzin.stutter`). Debug builds only: `shell/Game.tsx` installs it behind the literal
// build gate and `?debug`, before the engine creates its GPU device, and the match scene feeds it behind the same gate,
// so a production build holds none of it (INV-LEVERS-002). It records, between `start` and `stop`:
//
// - every frame's start, main-thread time and interval (the engine loop's frame metrics) and the JS heap size;
// - long frames with their script attribution (`long-animation-frame`, else `longtask`);
// - slow input events (`event` timing) and every key, pointer and wheel input, so a frame can be read against what the
//   player just did; the harness's own commands arrive as `mark` records;
// - each game event with its sim tick (the tick fan-out's tap), and care packages appearing and leaving the field;
// - network requests (`resource` timing: url, start, duration, bytes, cache hit);
// - GPU work that can hitch: pipeline and shader-module creation, texture creation, texture uploads, large buffer
//   writes, each with its synchronous duration; audio and image decodes with their start and end.
//
// Nothing is written to the console (the console costs main-thread time itself, owner 2026-12-04): records stay in
// memory (`stutter-log.ts`) until the harness reads them with `dump` after `stop`. The wrappers check one flag first, so
// a capture that is not recording adds a call and a branch to the wrapped GPU calls and nothing else.
// spec: docs/specs/game/scenes/validation.md#measurement
import type { EventView, RenderSnapshot } from '@botzin/snapshot/types';

import { createStutterLog, type StutterLog } from './stutter-log.ts';

/** Present only in this module, so the production bundle check can look for it (INV-LEVERS-002). */
export const STUTTER_CAPTURE_MARKER = 'botzin-stutter-capture';

/**
 * Buffer writes at least this large are recorded. Smaller ones are the per-frame uniform and instance buffers: at 64 KB
 * the match wrote about 500 a second (`work/stutter/trial`), which would make the capture allocate every frame itself.
 */
const LARGE_BUFFER_WRITE_BYTES = 1024 * 1024;

/** Event-timing entries at least this long are recorded (the API's own minimum is 16 ms). */
const EVENT_TIMING_THRESHOLD_MS = 16;

/** What the capture patches and observes: a window, or a test double with the same members. */
export type StutterHost = typeof globalThis;

/** A performance entry with the optional fields of the entry types the capture observes. */
type Entry = PerformanceEntry & {
  readonly blockingDuration?: number;
  readonly decodedBodySize?: number;
  readonly encodedBodySize?: number;
  readonly initiatorType?: string;
  readonly interactionId?: number;
  readonly processingEnd?: number;
  readonly processingStart?: number;
  readonly renderStart?: number;
  readonly responseStatus?: number;
  readonly scripts?: readonly LoafScript[];
  readonly styleAndLayoutStart?: number;
  readonly transferSize?: number;
};

/** One long-animation-frame script, as far as the capture reads it. */
type LoafScript = {
  readonly duration: number;
  readonly forcedStyleAndLayoutDuration?: number;
  readonly invoker?: string;
  readonly invokerType?: string;
  readonly pauseDuration?: number;
  readonly sourceCharPosition?: number;
  readonly sourceFunctionName?: string;
  readonly sourceURL?: string;
  readonly startTime: number;
};

/** A method a wrapper replaced, and how to put it back. */
type Restore = () => void;

/** Shortens a URL to its path and query, enough to name a file. */
const shortUrl = (url: string | undefined) => {
  if (url === undefined || url === '') return '';
  try {
    const parsed = new URL(url);

    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
};

/** The `[width, height, layers]` of a GPU extent (an array or a dictionary). */
const extentOf = (size: unknown): [number, number, number] => {
  if (Array.isArray(size)) {
    const list = size as number[];

    return [list[0] ?? 0, list[1] ?? 1, list[2] ?? 1];
  }
  const record = (size ?? {}) as Partial<
    Record<'depthOrArrayLayers' | 'height' | 'width', number>
  >;

  return [
    record.width ?? 0,
    record.height ?? 1,
    record.depthOrArrayLayers ?? 1
  ];
};

/** The byte length of a buffer source, or 0. */
const byteLengthOf = (data: unknown) =>
  data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? data.byteLength : 0;

/** The `label` of a descriptor, or an empty string. */
const labelOf = (descriptor: unknown) => {
  const label = (descriptor as undefined | { label?: unknown })?.label;

  return typeof label === 'string' ? label : '';
};

/** Replaces `name` on `target` with `wrap(original)`; returns how to put the original back. */
const patch = (
  target: object | undefined,
  name: string,
  wrap: (
    original: (...args: unknown[]) => unknown
  ) => (...args: unknown[]) => unknown
): Restore | undefined => {
  if (target === undefined) return undefined;
  const original = Reflect.get(target, name) as unknown;

  if (typeof original !== 'function') return undefined;
  Reflect.set(target, name, wrap(original as (...args: unknown[]) => unknown));

  return () => {
    Reflect.set(target, name, original);
  };
};

/** Wraps a synchronous call: records its duration and `fields(args)` under `kind` while recording. */
const timedSync =
  (
    log: StutterLog,
    now: () => number,
    kind: string,
    fields: (args: readonly unknown[]) => Record<string, unknown>
  ) =>
  (original: (...args: unknown[]) => unknown) =>
    function (this: unknown, ...args: unknown[]) {
      if (!log.recording()) return original.apply(this, args);
      const begin = now();
      const result = original.apply(this, args);
      const end = now();

      log.record(kind, { ...fields(args), ms: end - begin }, begin);

      return result;
    };

/** Wraps a promise-returning call: records the synchronous part and when the promise settled. */
const timedAsync =
  (
    log: StutterLog,
    now: () => number,
    kind: string,
    fields: (args: readonly unknown[]) => Record<string, unknown>
  ) =>
  (original: (...args: unknown[]) => unknown) =>
    function (this: unknown, ...args: unknown[]) {
      if (!log.recording()) return original.apply(this, args);
      const begin = now();
      const result = original.apply(this, args);
      const called = now();
      const described = fields(args);

      if (result instanceof Promise) {
        /** Records the call once its promise settles. */
        const settle = (ok: boolean) => {
          log.record(
            kind,
            { ...described, endT: now(), ms: called - begin, ok },
            begin
          );
        };

        result.then(
          () => {
            settle(true);
          },
          () => {
            settle(false);
          }
        );
      } else log.record(kind, { ...described, ms: called - begin }, begin);

      return result;
    };

/** How much of a call stack a repeat creation keeps. */
const STACK_CHARS = 6000;

/** How many call frames a repeat creation's stack holds. */
const STACK_FRAMES = 60;

/** Installs the GPU, decode and input wrappers; returns how to remove them. */
const installWrappers = (host: StutterHost, log: StutterLog) => {
  /** The page clock. */
  const now = () => host.performance.now();
  const restores: (Restore | undefined)[] = [];
  const device = Reflect.get(host, 'GPUDevice') as
    undefined | { prototype: object };
  const queue = Reflect.get(host, 'GPUQueue') as
    undefined | { prototype: object };
  const audio = Reflect.get(host, 'BaseAudioContext') as
    undefined | { prototype: object };
  const image = Reflect.get(host, 'HTMLImageElement') as
    undefined | { prototype: object };
  /** The labels created so far on this page, so a repeat creation (a pipeline built again) carries its stack. */
  const created = new Set<string>();
  /** The label of the first descriptor argument; a label seen before also gets the call stack that built it again. */
  const label = (args: readonly unknown[]) => {
    const name = labelOf(args[0]);

    if (name === '' || !created.has(name)) {
      created.add(name);

      return { label: name };
    }

    // V8 keeps 10 frames by default, which ends inside three.js's render loop: the caller that rebuilt is further out.
    const limit = Error.stackTraceLimit;

    Error.stackTraceLimit = STACK_FRAMES;
    const stack = (new Error('repeat').stack ?? '').slice(0, STACK_CHARS);

    Error.stackTraceLimit = limit;

    return { label: name, repeat: true, stack };
  };

  for (const name of ['createRenderPipeline', 'createComputePipeline']) {
    restores.push(
      patch(device?.prototype, name, timedSync(log, now, name, label))
    );
  }
  for (const name of [
    'createRenderPipelineAsync',
    'createComputePipelineAsync'
  ]) {
    restores.push(
      patch(device?.prototype, name, timedAsync(log, now, name, label))
    );
  }
  restores.push(
    patch(
      device?.prototype,
      'createShaderModule',
      timedSync(log, now, 'createShaderModule', (args) => {
        const code = (args[0] as undefined | { code?: unknown })?.code;

        return {
          chars: typeof code === 'string' ? code.length : 0,
          label: labelOf(args[0])
        };
      })
    ),
    patch(
      device?.prototype,
      'createTexture',
      timedSync(log, now, 'createTexture', (args) => {
        const descriptor = args[0] as
          | undefined
          | { format?: unknown; mipLevelCount?: unknown; size?: unknown };
        const [width, height, layers] = extentOf(descriptor?.size);

        return {
          format:
            typeof descriptor?.format === 'string' ? descriptor.format : '',
          height,
          label: labelOf(descriptor),
          layers,
          levels: Number(descriptor?.mipLevelCount ?? 1),
          width
        };
      })
    ),
    patch(
      queue?.prototype,
      'writeTexture',
      timedSync(log, now, 'writeTexture', (args) => {
        const [width, height, layers] = extentOf(args[3]);
        const destination = args[0] as undefined | { mipLevel?: unknown };

        return {
          bytes: byteLengthOf(args[1]),
          height,
          layers,
          level: Number(destination?.mipLevel ?? 0),
          width
        };
      })
    ),
    patch(
      queue?.prototype,
      'copyExternalImageToTexture',
      timedSync(log, now, 'copyExternalImageToTexture', (args) => {
        const [width, height] = extentOf(args[2]);
        const source = (args[0] as undefined | { source?: unknown })?.source;

        return {
          height,
          source:
            typeof source === 'object' && source !== null
              ? source.constructor.name
              : '',
          width
        };
      })
    ),
    patch(
      queue?.prototype,
      'writeBuffer',
      (original) =>
        function (this: unknown, ...args: unknown[]) {
          if (!log.recording()) return original.apply(this, args);
          const bytes =
            typeof args[4] === 'number' ? args[4] : byteLengthOf(args[2]);

          if (bytes < LARGE_BUFFER_WRITE_BYTES)
            return original.apply(this, args);
          const begin = now();
          const result = original.apply(this, args);

          log.record('writeBuffer', { bytes, ms: now() - begin }, begin);

          return result;
        }
    ),
    patch(
      audio?.prototype,
      'decodeAudioData',
      timedAsync(log, now, 'decodeAudioData', (args) => ({
        bytes: byteLengthOf(args[0])
      }))
    ),
    patch(
      image?.prototype,
      'decode',
      timedAsync(log, now, 'imageDecode', () => ({}))
    ),
    patch(
      host,
      'createImageBitmap',
      timedAsync(log, now, 'createImageBitmap', (args) => ({
        source:
          typeof args[0] === 'object' && args[0] !== null
            ? args[0].constructor.name
            : ''
      }))
    )
  );

  return () => {
    for (const restore of restores) restore?.();
  };
};

/** The PerformanceObserver entry types the capture asks for, in order of preference for long frames. */
const LONG_FRAME_TYPES = ['long-animation-frame', 'longtask'] as const;

/** Starts the performance observers; returns how to stop them. */
const observe = (host: StutterHost, log: StutterLog) => {
  const Observer = host.PerformanceObserver as
    typeof PerformanceObserver | undefined;

  if (Observer === undefined) return () => undefined;
  const supported = Observer.supportedEntryTypes;
  const observers: PerformanceObserver[] = [];
  const longType = LONG_FRAME_TYPES.find((type) => supported.includes(type));

  /** Records each long frame with its scripts. */
  const onLong = (list: PerformanceObserverEntryList) => {
    for (const entry of list.getEntries() as Entry[]) {
      log.record(
        entry.entryType === 'longtask' ? 'longtask' : 'loaf',
        {
          blocking: entry.blockingDuration ?? 0,
          ms: entry.duration,
          renderStart: entry.renderStart ?? 0,
          scripts: (entry.scripts ?? []).map((script) => ({
            fn: script.sourceFunctionName ?? '',
            forcedLayout: script.forcedStyleAndLayoutDuration ?? 0,
            invoker: script.invoker ?? '',
            ms: script.duration,
            pause: script.pauseDuration ?? 0,
            pos: script.sourceCharPosition ?? -1,
            t: script.startTime,
            type: script.invokerType ?? '',
            url: shortUrl(script.sourceURL)
          })),
          styleLayoutStart: entry.styleAndLayoutStart ?? 0
        },
        entry.startTime
      );
    }
  };
  /** Records each finished network request. */
  const onResource = (list: PerformanceObserverEntryList) => {
    for (const entry of list.getEntries() as Entry[]) {
      const transfer = entry.transferSize ?? 0;
      const decoded = entry.decodedBodySize ?? 0;

      log.record(
        'net',
        {
          cache: transfer === 0 && decoded > 0,
          decoded,
          encoded: entry.encodedBodySize ?? 0,
          initiator: entry.initiatorType ?? '',
          ms: entry.duration,
          status: entry.responseStatus ?? 0,
          transfer,
          url: shortUrl(entry.name)
        },
        entry.startTime
      );
    }
  };
  /** Records each slow input event with its processing span. */
  const onEvent = (list: PerformanceObserverEntryList) => {
    for (const entry of list.getEntries() as Entry[]) {
      log.record(
        'slowInput',
        {
          ms: entry.duration,
          name: entry.name,
          processing: (entry.processingEnd ?? 0) - (entry.processingStart ?? 0),
          wait: (entry.processingStart ?? entry.startTime) - entry.startTime
        },
        entry.startTime
      );
    }
  };

  if (longType !== undefined) {
    const observer = new Observer(onLong);

    observer.observe({ type: longType });
    observers.push(observer);
  }
  if (supported.includes('resource')) {
    const observer = new Observer(onResource);

    observer.observe({ type: 'resource' });
    observers.push(observer);
  }
  if (supported.includes('event')) {
    const observer = new Observer(onEvent);

    observer.observe({
      durationThreshold: EVENT_TIMING_THRESHOLD_MS,
      type: 'event'
    } as PerformanceObserverInit);
    observers.push(observer);
  }

  return () => {
    for (const observer of observers) {
      // Entries the browser queued but did not deliver yet still belong to the window.
      const left = observer.takeRecords();

      if (left.length > 0) {
        const list = {
          /** The entries taken from the observer's queue. */
          getEntries: () => left
        } as PerformanceObserverEntryList;
        const type = left[0]?.entryType;

        if (type === 'resource') onResource(list);
        else if (type === 'event') onEvent(list);
        else onLong(list);
      }
      observer.disconnect();
    }
  };
};

/** The input events the capture notes, so a frame can be read against what the player just did. */
const INPUT_EVENTS = [
  'keydown',
  'keyup',
  'pointerdown',
  'pointerup',
  'wheel'
] as const;

/** Listens to the player's inputs (passive, capture phase); returns how to stop. */
const listenInputs = (host: StutterHost, log: StutterLog) => {
  /** Records one input. */
  const onInput = (event: Event) => {
    const fields: Record<string, unknown> = { type: event.type };

    if (event instanceof KeyboardEvent) {
      fields.code = event.code;
      if (event.repeat) fields.repeat = true;
    } else if (event instanceof MouseEvent) fields.button = event.button;
    log.record('input', fields, event.timeStamp);
  };

  for (const type of INPUT_EVENTS)
    host.addEventListener(type, onInput, { capture: true, passive: true });

  return () => {
    for (const type of INPUT_EVENTS)
      host.removeEventListener(type, onInput, { capture: true });
  };
};

/** The heap reader: Chrome's `performance.memory`, exact with `--enable-precise-memory-info`; 0 elsewhere. */
const heapReader = (host: StutterHost) => {
  const memory = Reflect.get(host.performance, 'memory') as
    undefined | { readonly usedJSHeapSize: number };

  return memory === undefined ? () => 0 : () => memory.usedJSHeapSize;
};

/** The capture `installStutterCapture` returns. */
export type StutterCapture = ReturnType<typeof createCapture>;

/** Builds the capture over a host. */
const createCapture = (host: StutterHost) => {
  /** The page clock. */
  const now = () => host.performance.now();
  const log = createStutterLog({ now });
  const unwrap = installWrappers(host, log);
  const heap = heapReader(host);
  let stopObservers: (() => void) | undefined;
  let stopInputs: (() => void) | undefined;

  /** Stops recording and the observers. */
  const stop = () => {
    stopObservers?.();
    stopInputs?.();
    stopObservers = undefined;
    stopInputs = undefined;
    log.stop();

    return log.status();
  };

  return {
    /** The console seam: `window.botzin.stutter`. */
    commands: {
      /** A page of the JSON-lines log (call after `stop`): `{ lines, next, total }`. */
      dump: (from = 0, max = 20_000) => log.dump(from, max),
      /** Notes a harness or console command (or any happening) at this moment. */
      mark: (text: string, fields: Readonly<Record<string, unknown>> = {}) => {
        log.record('mark', { ...fields, text });
      },
      /** Forgets the previous capture and starts recording. */
      start: (label = '') => {
        stop();
        log.start(label);
        stopObservers = observe(host, log);
        stopInputs = listenInputs(host, log);

        return log.status();
      },
      /** The counts so far. */
      status: () => log.status(),
      stop
    },
    /** The match's feed: one frame of the engine loop. */
    frame: (cpuMs: number, intervalMs: number) => {
      if (!log.recording()) return;
      log.frame(now() - cpuMs, cpuMs, intervalMs, heap());
    },
    log,
    marker: STUTTER_CAPTURE_MARKER,
    /** Removes the wrappers and stops recording. */
    uninstall: () => {
      stop();
      unwrap();
    }
  };
};

let installed: StutterCapture | undefined;

/** Installs the capture once per page (before the GPU device exists, so every creation goes through the wrappers). */
// spec: docs/specs/game/scenes/validation.md#measurement
export const installStutterCapture = (host: StutterHost = globalThis) => {
  installed ??= createCapture(host);

  return installed;
};

/** The capture of this page, if the shell installed one. */
export const stutterCapture = () => installed;

/** The fields of a game event worth keeping beside its kind (ids and names, never arrays). */
const eventFields = (entry: EventView) => {
  const fields: Record<string, unknown> = {
    id: entry.id,
    kind: entry.event.kind,
    tick: entry.tick
  };

  for (const [key, value] of Object.entries(entry.event)) {
    if (
      key !== 'kind' &&
      (typeof value === 'number' || typeof value === 'string')
    )
      fields[key] = value;
  }

  return fields;
};

/** A three.js compute pipeline as far as the audit reads it (`ComputePipeline.js`). */
type AuditComputePipeline = {
  readonly cacheKey?: string;
  readonly computeProgram?: { readonly name?: string };
};

/** A three.js material as far as the audit reads it. */
type AuditMaterial =
  | undefined
  | {
      readonly id?: number;
      readonly isShadowPassMaterial?: boolean;
      readonly name?: string;
      readonly transparent?: boolean;
      readonly type?: string;
    };

/** A three.js object as far as the audit reads it. */
type AuditObject =
  | undefined
  | {
      readonly id?: number;
      readonly isMesh?: boolean;
      readonly name?: string;
      readonly parent?: AuditObject | null;
      readonly type?: string;
    };

/** A three.js render object as far as the audit reads it (`RenderObject.js`). */
type AuditRenderObject = {
  readonly context?: {
    readonly depth?: boolean;
    readonly renderTarget?: null | { readonly texture?: AuditTexture };
    readonly sampleCount?: number;
    readonly textures?: null | readonly AuditTexture[];
  };
  readonly material?: AuditMaterial;
  readonly object?: AuditObject;
  readonly scene?: AuditObject;
};

/** A three.js texture as far as the audit reads it. */
type AuditTexture = { readonly format?: unknown; readonly name?: string };

/** The names of an object and its first named ancestors, nearest first: which model a mesh belongs to. */
const ownerOf = (object: AuditObject) => {
  const names: string[] = [];

  for (
    let node: AuditObject | null = object;
    node !== undefined && node !== null && names.length < 4;
    node = node.parent
  ) {
    if (typeof node.name === 'string' && node.name !== '')
      names.push(node.name);
  }

  return names.join(' < ');
};

/** What caused a render pipeline: the object, its material and the pass (render target and attachments) it was built for. */
const renderCause = (renderObject: AuditRenderObject) => {
  const { context, material, object, scene } = renderObject;
  const target = context?.renderTarget;
  const textures = context?.textures ?? [];

  return {
    depth: context?.depth ?? false,
    formats: textures
      .map((texture) =>
        typeof texture.format === 'number' || typeof texture.format === 'string'
          ? String(texture.format)
          : ''
      )
      .join(','),
    material: material?.name ?? '',
    materialId: material?.id ?? -1,
    materialType: material?.type ?? '',
    object: ownerOf(object),
    objectType: object?.type ?? '',
    pass:
      target === null || target === undefined
        ? 'canvas'
        : (target.texture?.name ?? '') ||
          textures.map((texture) => texture.name ?? '').join('+') ||
          'render target',
    samples: context?.sampleCount ?? 1,
    scene: scene?.name ?? scene?.type ?? '',
    shadow: material?.isShadowPassMaterial === true,
    transparent: material?.transparent === true
  };
};

/** The renderer parts the audit wraps: the backend's pipeline creation (`WebGPUBackend.js` `createRenderPipeline`). */
type AuditRenderer = {
  readonly backend: object;
};

/**
 * Feeds the match into the page's capture: the loop's frames, each tick's events and field items, and the pipeline audit
 * (every render and compute pipeline the backend creates, with the object, material and pass that caused it, and whether
 * it came during loading or play; kept from the match's start whether or not the capture records). Returns `undefined`
 * when the shell installed no capture.
 */
// spec: docs/specs/game/scenes/validation.md#measurement
export const attachStutterMatch = ({
  events,
  loop,
  renderer
}: {
  readonly events?: {
    readonly on: (type: 'scene:ready', listener: () => void) => () => void;
  };
  readonly loop: {
    readonly onMetrics: (
      listener: (cpuMs: number, intervalMs: number) => void
    ) => () => void;
  };
  readonly renderer?: AuditRenderer;
}) => {
  const capture = installed;

  if (capture === undefined) return undefined;
  const items = new Map<number, string>();
  const seen = new Set<number>();
  const stopFrames = loop.onMetrics(capture.frame);
  let phase: 'loading' | 'play' = 'loading';
  const stopReady = events?.on('scene:ready', () => {
    phase = 'play';
    capture.log.keep('phase', { phase });
  });
  /** The page clock. */
  const now = () => performance.now();
  const backend = renderer?.backend;
  const unwrapRender = patch(
    backend,
    'createRenderPipeline',
    (original) =>
      function (this: unknown, ...args: unknown[]) {
        const begin = now();
        const result = original.apply(this, args);

        capture.log.keep(
          'pipeline',
          {
            ...renderCause(args[0] ?? {}),
            async: args[1] !== null && args[1] !== undefined,
            kind: 'render',
            ms: now() - begin,
            phase
          },
          begin
        );

        return result;
      }
  );
  const unwrapCompute = patch(
    backend,
    'createComputePipeline',
    (original) =>
      function (this: unknown, ...args: unknown[]) {
        const begin = now();
        const result = original.apply(this, args);
        const pipeline = (args[0] ?? {}) as AuditComputePipeline;

        capture.log.keep(
          'pipeline',
          {
            async: args[2] !== null && args[2] !== undefined,
            kind: 'compute',
            material: pipeline.computeProgram?.name ?? '',
            ms: now() - begin,
            pass: 'compute',
            phase
          },
          begin
        );

        return result;
      }
  );

  /** One tick's report: its events, and the field items that appeared or left since the previous tick. */
  const tap = (report: {
    events: readonly EventView[];
    snapshot: RenderSnapshot;
  }) => {
    if (!capture.log.recording()) return;
    const { log } = capture;
    const { snapshot } = report;

    for (const entry of report.events) log.record('event', eventFields(entry));
    seen.clear();
    for (const entity of snapshot.entities) {
      if (entity.kind !== 'item') continue;
      seen.add(entity.id);
      if (!items.has(entity.id)) {
        items.set(entity.id, entity.defId);
        log.record('event', {
          defId: entity.defId,
          itemId: entity.id,
          kind: 'itemAppeared',
          tick: snapshot.tick
        });
      }
    }
    for (const [id, defId] of items) {
      if (seen.has(id)) continue;
      items.delete(id);
      log.record('event', {
        defId,
        itemId: id,
        kind: 'itemLeft',
        tick: snapshot.tick
      });
    }
  };

  return {
    /** Stops the frames, the ready listener and the audit wrappers. */
    dispose: () => {
      stopFrames();
      stopReady?.();
      unwrapRender?.();
      unwrapCompute?.();
    },
    tap
  };
};
