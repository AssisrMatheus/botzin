// T-552: reads a stutter capture (`src/debug/stutter-capture.ts`, JSON lines) and lists, for each game event kind, the
// frames in the 500 ms after each occurrence, the worst of them and what ran inside it (long-animation-frame scripts,
// pipeline and shader creations, texture uploads, decodes, network requests, a JS heap drop as a collection), against
// the whole run's frame-time distribution. Pure functions; `stutter-analyse.ts` is the command line.
// spec: docs/specs/game/scenes/validation.md#measurement

/** One line of the capture. */
export type CaptureLine = Readonly<Record<string, unknown>> & {
  readonly k: string;
  readonly t: number;
};

/** A summary of a list of milliseconds. */
export type Distribution = {
  readonly count: number;
  readonly max: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
};

/** The per-kind result. */
export type EventKindReport = {
  /** Occurrences whose 500 ms window holds a long frame. */
  readonly hit: number;
  readonly kind: string;
  /** The median, over occurrences, of the worst frame interval in the window. */
  readonly medianWorst: number;
  readonly occurrences: number;
  /** The worst frame over all occurrences, with its cause. */
  readonly worst:
    | undefined
    | {
        readonly cause: FrameCause;
        readonly dt: number;
        readonly eventT: number;
        readonly frameT: number;
        readonly tick: unknown;
      };
  /** Each occurrence's worst interval, in order. */
  readonly worstPerOccurrence: readonly number[];
};

/** One frame: its start, interval since the previous frame, main-thread time and heap. */
export type Frame = {
  readonly cpu: number;
  readonly dt: number;
  readonly heap: number;
  readonly t: number;
};

/** What ran inside one frame's interval. */
export type FrameCause = {
  /** The JS heap fell by this many bytes across the interval (a collection), or 0. */
  readonly heapDrop: number;
  /** Records that overlap the interval, by kind, with their summed synchronous milliseconds. */
  readonly kinds: Readonly<Record<string, { count: number; ms: number }>>;
  /** The records themselves (shortened), for the report's log lines. */
  readonly samples: readonly string[];
  /** The long-animation-frame scripts that overlap the interval, longest first. */
  readonly scripts: readonly string[];
};

/** The window after an event the report looks at, in milliseconds. */
export const EVENT_WINDOW_MS = 500;

/** Nearest-rank percentile of sorted values. */
const percentile = (sorted: readonly number[], p: number) =>
  sorted.length === 0
    ? 0
    : (sorted[
        Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
      ] ?? 0);

/** The distribution of a list of milliseconds. */
export const distributionOf = (values: readonly number[]): Distribution => {
  const sorted = [...values].sort((a, b) => a - b);

  return {
    count: sorted.length,
    max: sorted.at(-1) ?? 0,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99)
  };
};

/** Parses JSON lines, skipping blank ones. */
export const parseCapture = (text: string): CaptureLine[] =>
  text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as CaptureLine);

/** The frames of a capture, oldest first. */
export const framesOf = (lines: readonly CaptureLine[]): Frame[] =>
  lines
    .filter((line) => line.k === 'frame')
    .map((line) => ({
      cpu: Number(line.cpu ?? 0),
      dt: Number(line.dt ?? 0),
      heap: Number(line.heap ?? 0),
      t: line.t
    }))
    .sort((a, b) => a.t - b.t);

/** The kinds that are context, not causes. */
const NOT_CAUSES = new Set(['event', 'frame', 'header', 'input', 'mark']);

/** A number or a string as text; anything else as an empty string. */
const text = (value: unknown) =>
  typeof value === 'number' || typeof value === 'string' ? String(value) : '';

/** One record shortened to a log line. */
const sampleOf = (line: CaptureLine) => {
  return JSON.stringify(line, (key, value: unknown) =>
    key === 'scripts' ? undefined : value
  ).slice(0, 240);
};

/** What overlaps the interval `[from, to]`. */
export const causeOf = (
  lines: readonly CaptureLine[],
  frames: readonly Frame[],
  from: number,
  to: number
): FrameCause => {
  const kinds: Record<string, { count: number; ms: number }> = {};
  const scripts: { ms: number; text: string }[] = [];
  const samples: string[] = [];

  for (const line of lines) {
    if (NOT_CAUSES.has(line.k)) continue;
    const ms = Number(line.ms ?? 0);
    const end = typeof line.endT === 'number' ? line.endT : line.t + ms;

    if (end < from || line.t > to) continue;
    const entry = (kinds[line.k] ??= { count: 0, ms: 0 });

    entry.count += 1;
    entry.ms += line.k === 'net' ? 0 : ms;
    if (samples.length < 12) samples.push(sampleOf(line));
    if (line.k === 'loaf' && Array.isArray(line.scripts)) {
      for (const script of line.scripts as Record<string, unknown>[]) {
        scripts.push({
          ms: Number(script.ms ?? 0),
          text: `${text(script.ms)}ms ${text(script.type)} ${text(script.invoker)} fn=${text(script.fn)} ${text(script.url)}:${text(script.pos)}`
        });
      }
    }
  }
  const inside = frames.filter(
    (frame) => frame.t >= from - 1 && frame.t <= to + 1 && frame.heap > 0
  );
  const first = inside[0]?.heap ?? 0;
  const last = inside.at(-1)?.heap ?? 0;

  return {
    heapDrop: first > 0 && last > 0 && last < first ? first - last : 0,
    kinds,
    samples,
    scripts: scripts.sort((a, b) => b.ms - a.ms).map((script) => script.text)
  };
};

/** The game events of a capture, by kind, in order. */
export const eventsByKind = (lines: readonly CaptureLine[]) => {
  const kinds = new Map<string, CaptureLine[]>();

  for (const line of lines) {
    if (line.k !== 'event') continue;
    const kind = text(line.kind);
    const list = kinds.get(kind) ?? [];

    list.push(line);
    kinds.set(kind, list);
  }

  return kinds;
};

/** A long frame: an interval above twice the run's median and above 25 ms (more than one and a half 60 Hz frames). */
export const longThreshold = (baseline: Distribution) =>
  Math.max(25, baseline.p50 * 2);

/** The report of one event kind. */
export const reportKind = (
  kind: string,
  events: readonly CaptureLine[],
  lines: readonly CaptureLine[],
  frames: readonly Frame[],
  threshold: number
): EventKindReport => {
  const worstPerOccurrence: number[] = [];
  let worst: EventKindReport['worst'];
  let hit = 0;

  for (const event of events) {
    // A frame whose interval ends within the window: the stall it measures happened after (or across) the event.
    const window = frames.filter(
      (frame) => frame.t > event.t && frame.t <= event.t + EVENT_WINDOW_MS
    );
    let local: Frame | undefined;

    for (const frame of window)
      if (local === undefined || frame.dt > local.dt) local = frame;
    worstPerOccurrence.push(local?.dt ?? 0);
    if (local !== undefined && local.dt >= threshold) hit += 1;
    if (local !== undefined && (worst === undefined || local.dt > worst.dt)) {
      worst = {
        cause: causeOf(lines, frames, local.t - local.dt, local.t),
        dt: local.dt,
        eventT: event.t,
        frameT: local.t,
        tick: event.tick
      };
    }
  }

  return {
    hit,
    kind,
    medianWorst: distributionOf(worstPerOccurrence).p50,
    occurrences: events.length,
    worst,
    worstPerOccurrence
  };
};

/** How often a random 500 ms window of the run holds a long frame (the baseline the per-event hit rates compare to). */
export const baselineHitRate = (
  frames: readonly Frame[],
  threshold: number
) => {
  if (frames.length < 2) return 0;
  const start = frames[0]?.t ?? 0;
  const end = frames.at(-1)?.t ?? 0;
  let windows = 0;
  let hits = 0;
  let index = 0;

  for (
    let from = start;
    from + EVENT_WINDOW_MS <= end;
    from += EVENT_WINDOW_MS
  ) {
    windows += 1;
    let long = false;

    while (
      index < frames.length &&
      (frames[index]?.t ?? 0) <= from + EVENT_WINDOW_MS
    ) {
      if ((frames[index]?.dt ?? 0) >= threshold) long = true;
      index += 1;
    }
    if (long) hits += 1;
  }

  return windows === 0 ? 0 : hits / windows;
};

/** The cause of one audited pipeline: material (type) on object, in pass. */
export const causeKey = (line: CaptureLine) =>
  line.kind === 'compute'
    ? `compute ${text(line.material)}`
    : `${text(line.material) || '(unnamed)'} (${text(line.materialType)}) on ${text(line.object) || text(line.objectType) || '?'} in ${text(line.pass)}${line.shadow === true ? ' [shadow]' : ''}${line.transparent === true ? ' [transparent]' : ''}`;

/** Counts of causes, most first. */
const countCauses = (lines: readonly CaptureLine[]) => {
  const counts = new Map<string, number>();

  for (const line of lines) {
    const key = causeKey(line);

    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return [...counts].sort((a, b) => b[1] - a[1]);
};

/**
 * The pipeline audit: every pipeline the backend created, split by phase; the play-phase ones grouped by cause, overall and
 * in the window after each event kind; and the materials compiled during loading that compiled again in play (a pass or
 * attachment layout the warm-up did not cover).
 */
export const pipelineAudit = (lines: readonly CaptureLine[]) => {
  const audit = lines.filter((line) => line.k === 'pipeline');
  const loading = audit.filter((line) => line.phase === 'loading');
  const play = audit.filter((line) => line.phase === 'play');
  const byEvent: Record<string, [string, number][]> = {};

  for (const [kind, events] of eventsByKind(lines)) {
    const after = play.filter((line) =>
      events.some(
        (event) => line.t >= event.t && line.t <= event.t + EVENT_WINDOW_MS
      )
    );

    if (after.length > 0) byEvent[kind] = countCauses(after);
  }
  const warmedPasses = new Map<number, Set<string>>();

  for (const line of loading) {
    const id = Number(line.materialId ?? -1);

    if (id < 0) continue;
    const passes = warmedPasses.get(id) ?? new Set<string>();

    passes.add(text(line.pass));
    warmedPasses.set(id, passes);
  }
  const again = play
    .filter((line) => warmedPasses.has(Number(line.materialId ?? -1)))
    .map((line) => ({
      cause: causeKey(line),
      loadingPasses: [...(warmedPasses.get(Number(line.materialId)) ?? [])],
      t: line.t
    }));

  return {
    again,
    byEvent,
    loading: loading.length,
    play: play.length,
    playCauses: countCauses(play)
  };
};

/** The whole analysis of a capture. */
export const analyseCapture = (lines: readonly CaptureLine[]) => {
  const frames = framesOf(lines);
  const baseline = distributionOf(
    frames.map((frame) => frame.dt).filter((dt) => dt > 0)
  );
  const threshold = longThreshold(baseline);
  const kinds = [...eventsByKind(lines)].map(([kind, events]) =>
    reportKind(kind, events, lines, frames, threshold)
  );
  const longFrames = frames
    .filter((frame) => frame.dt >= threshold)
    .sort((a, b) => b.dt - a.dt);
  const cpu = distributionOf(frames.map((frame) => frame.cpu));
  /** The kinds of record overlapping every long frame, summed: what long frames have in common. */
  const longCauses: Record<
    string,
    { count: number; frames: number; ms: number }
  > = {};

  for (const frame of longFrames) {
    const cause = causeOf(lines, frames, frame.t - frame.dt, frame.t);

    for (const [kind, entry] of Object.entries(cause.kinds)) {
      const sum = (longCauses[kind] ??= { count: 0, frames: 0, ms: 0 });

      sum.count += entry.count;
      sum.frames += 1;
      sum.ms += entry.ms;
    }
  }

  /** Pipelines and shader modules built again under a label seen before, with the first stack that did it. */
  const repeats: Record<string, { count: number; stack: string }> = {};

  for (const line of lines) {
    if (line.repeat !== true) continue;
    const key = `${line.k} ${text(line.label)}`;
    const entry = (repeats[key] ??= { count: 0, stack: text(line.stack) });

    entry.count += 1;
  }

  return {
    audit: pipelineAudit(lines),
    baseline,
    baselineHitRate: baselineHitRate(frames, threshold),
    cpu,
    kinds: kinds.sort((a, b) => b.medianWorst - a.medianWorst),
    longCauses,
    longFrames: longFrames.slice(0, 40).map((frame) => ({
      ...frame,
      before: lines
        .filter(
          (line) =>
            (line.k === 'event' || line.k === 'input' || line.k === 'mark') &&
            line.t <= frame.t &&
            line.t >= frame.t - frame.dt - EVENT_WINDOW_MS
        )
        .map((line) => sampleOf(line)),
      cause: causeOf(lines, frames, frame.t - frame.dt, frame.t)
    })),
    repeats,
    threshold
  };
};

/** The analysis: the success value of {@link analyseCapture}. */
export type CaptureAnalysis = ReturnType<typeof analyseCapture>;

/** Rounds for display. */
const fixed = (value: number) => value.toFixed(1);

/** The analysis as Markdown. */
export const markdownOf = (analysis: CaptureAnalysis) => {
  const { baseline, cpu, threshold } = analysis;
  const out: string[] = [
    `Frames: ${String(baseline.count)}; interval p50 ${fixed(baseline.p50)} ms, p95 ${fixed(baseline.p95)}, p99 ${fixed(baseline.p99)}, max ${fixed(baseline.max)}; CPU p50 ${fixed(cpu.p50)} ms, p99 ${fixed(cpu.p99)}, max ${fixed(cpu.max)}.`,
    `Long frame: interval >= ${fixed(threshold)} ms. A random ${String(EVENT_WINDOW_MS)} ms window holds one ${fixed(analysis.baselineHitRate * 100)}% of the time.`,
    '',
    '| Event | Occurrences | Hit (long frame within 500 ms) | Median worst ms | First occurrence worst ms | Later occurrences median worst ms | Worst ms | Worst frame: what overlapped |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |'
  ];

  for (const kind of analysis.kinds) {
    const kinds =
      kind.worst === undefined
        ? ''
        : Object.entries(kind.worst.cause.kinds)
            .map(
              ([name, entry]) =>
                `${name}×${String(entry.count)} (${fixed(entry.ms)} ms)`
            )
            .join(', ');
    const heap =
      kind.worst !== undefined && kind.worst.cause.heapDrop > 0
        ? `; heap -${fixed(kind.worst.cause.heapDrop / 1e6)} MB`
        : '';

    out.push(
      `| ${kind.kind} | ${String(kind.occurrences)} | ${String(kind.hit)} (${fixed((kind.hit / Math.max(1, kind.occurrences)) * 100)}%) | ${fixed(kind.medianWorst)} | ${fixed(kind.worstPerOccurrence[0] ?? 0)} | ${fixed(distributionOf(kind.worstPerOccurrence.slice(1)).p50)} | ${fixed(kind.worst?.dt ?? 0)} | ${kinds}${heap} |`
    );
  }
  out.push(
    '',
    '### What overlaps long frames, over the run',
    '',
    '| Record | Long frames it overlaps | Records | Summed sync ms |',
    '| --- | --- | --- | --- |'
  );
  for (const [kind, sum] of Object.entries(analysis.longCauses).sort(
    (a, b) => b[1].frames - a[1].frames
  ))
    out.push(
      `| ${kind} | ${String(sum.frames)} | ${String(sum.count)} | ${fixed(sum.ms)} |`
    );
  out.push('', '### Worst frame per event kind', '');
  for (const kind of analysis.kinds) {
    if (kind.worst === undefined) continue;
    out.push(
      `- **${kind.kind}** tick ${String(kind.worst.tick)}: frame at ${fixed(kind.worst.frameT)} ms, interval ${fixed(kind.worst.dt)} ms, ${fixed(kind.worst.frameT - kind.worst.eventT)} ms after the event${kind.worst.cause.heapDrop > 0 ? `, heap -${fixed(kind.worst.cause.heapDrop / 1e6)} MB` : ''}`
    );
    for (const script of kind.worst.cause.scripts.slice(0, 4))
      out.push(`  - script ${script}`);
    for (const sample of kind.worst.cause.samples.slice(0, 6))
      out.push(`  - \`${sample}\``);
  }
  const repeats = Object.entries(analysis.repeats).sort(
    (a, b) => b[1].count - a[1].count
  );

  if (repeats.length > 0) {
    out.push('', '### Built again (a label created before)', '');
    for (const [key, entry] of repeats.slice(0, 12)) {
      out.push(`- ${String(entry.count)}× ${key}`);
      for (const frame of entry.stack.split('\n').slice(1, 14))
        out.push(`  - \`${frame.trim()}\``);
    }
  }
  const { audit } = analysis;

  out.push(
    '',
    '### Pipeline audit',
    '',
    `Pipelines created during loading: ${String(audit.loading)}; during play: ${String(audit.play)}.`,
    '',
    'Created during play, by cause (material (type) on object in pass):',
    ''
  );
  for (const [cause, count] of audit.playCauses.slice(0, 60))
    out.push(`- ${String(count)}× ${cause}`);
  out.push('', 'Created during play within 500 ms after each event kind:', '');
  for (const [kind, causes] of Object.entries(audit.byEvent)) {
    out.push(`- **${kind}**`);
    for (const [cause, count] of causes.slice(0, 15))
      out.push(`  - ${String(count)}× ${cause}`);
  }
  out.push(
    '',
    `Compiled during loading and again during play (${String(audit.again.length)}):`,
    ''
  );
  for (const entry of audit.again.slice(0, 40))
    out.push(
      `- at ${fixed(entry.t)}: ${entry.cause}; loading passes: ${entry.loadingPasses.join(', ')}`
    );
  out.push('', '### Longest frames of the run', '');
  for (const frame of analysis.longFrames.slice(0, 20)) {
    out.push(
      `- ${fixed(frame.dt)} ms at ${fixed(frame.t)} (CPU ${fixed(frame.cpu)} ms${frame.cause.heapDrop > 0 ? `, heap -${fixed(frame.cause.heapDrop / 1e6)} MB` : ''}); before: ${frame.before.slice(-4).join(' ')}`
    );
    for (const script of frame.cause.scripts.slice(0, 3))
      out.push(`  - script ${script}`);
    for (const sample of frame.cause.samples.slice(0, 4))
      out.push(`  - \`${sample}\``);
  }

  return `${out.join('\n')}\n`;
};

/**
 * What marks a WebGPU fault in a console line: a validation, out-of-memory or internal error the device did not
 * capture, or a command buffer the queue refused. Any one fails the stutter run (T-552 round 2: a run passed with
 * 1,000 `local-lights` usage conflicts and 2,000 invalid command buffers, frames dropped rather than slow).
 */
export const WEBGPU_ERROR =
  /GPUValidationError|GPUOutOfMemoryError|GPUInternalError|Uncaptured WebGPU|Invalid CommandBuffer|Invalid (?:BindGroup|RenderPipeline|ComputePipeline|Texture|Buffer)\b/u;

/** The WebGPU faults among console messages: how many, and the first one's text. */
export const webgpuErrorsOf = (
  messages: readonly { readonly text?: unknown }[]
) => {
  let count = 0;
  let first: string | undefined;

  for (const message of messages) {
    const text = typeof message.text === 'string' ? message.text : '';

    if (!WEBGPU_ERROR.test(text)) continue;
    count += 1;
    first ??= text;
  }

  return { count, first };
};
