// The Modern local lights' pure part (T-463, lighting-shadows.md "5. Local lights", "Local lights as built"): the frame's
// submissions of short-lived lights (projectiles, explosions, item pulses, the storm's two reserved strike slots), the
// static emitters built at load (lava, hot rock), the steal rule that fills the level's slots from them, the packing the
// GPU reads, and the falloff both paths share. Nothing here allocates per frame and nothing imports three.js, so Bun
// tests run it without a GPU. Presentation only: nothing reads back into the simulation (INV-LEVERS-001).
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463

/** What made a light: the steal rule's order (a higher rank is never stolen by a lower one). */
export const LIGHT_KINDS = [
  'item',
  'projectile',
  'explosion',
  'lightning',
  'static'
] as const;

/** One kind of light. */
export type LightKind = (typeof LIGHT_KINDS)[number];

/** The kind's rank among the events: an explosion outranks a projectile, which outranks an item's pulse. */
const RANK: Readonly<Record<LightKind, number>> = {
  explosion: 2,
  item: 0,
  lightning: 3,
  projectile: 1,
  static: 0
};

/**
 * Slots the storm keeps for its strike flashes (lighting-shadows.md section 5, "The pool"): the weather phase of T-450
 * fills them; nothing else may take them, and a flash never takes an event's slot.
 */
export const LIGHTNING_SLOTS = 2;

/** The largest `lights.maxLocal` of the levels (`shadowQuality.json` `ultra`). */
export const MAX_EVENT_LIGHTS = 32;

/** The largest static emitter budget (`staticShare` of the largest level, rounded up). */
export const MAX_STATIC_LIGHTS = 16;

/** Every slot the packed buffer holds: events, static emitters and the reserved strike slots. */
export const MAX_PACKED_LIGHTS =
  MAX_EVENT_LIGHTS + MAX_STATIC_LIGHTS + LIGHTNING_SLOTS;

/** Floats per packed light: `( x, y, z, cutoff )`, `( r x i, g x i, b x i, kind rank )` in scene axes. */
export const FLOATS_PER_LIGHT = 8;

/** Submissions a frame may hold before the rest are dropped (far above any frame's events; no growth). */
export const SUBMISSION_CAPACITY = 128;

/** Floats per submission: x, y, z, cutoff, r, g, b, intensity. */
const FLOATS_PER_SUBMISSION = 8;

/**
 * The falloff of a local light, the same function on both paths: r187 `getDistanceAttenuation` (`LightUtils.js:13-25`,
 * Frostbite's windowed falloff), `max( d^decay, 0.01 )^-1 x saturate( 1 - ( d / cutoff )^4 )^2`, no window at a cutoff
 * of 0. The pool's `PointLight`s get it from three.js; the light buffer evaluates it in its fragment.
 */
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
export const distanceAttenuation = (
  distance: number,
  cutoff: number,
  decay: number
) => {
  const falloff = 1 / Math.max(distance ** decay, 0.01);

  if (cutoff <= 0) return falloff;

  const ratio = distance / cutoff;
  const window = Math.min(1, Math.max(0, 1 - ratio ** 4));

  return falloff * window * window;
};

/**
 * A field item's `PulsingLight` intensity at `ms` after it dropped (stock `Item::registerLights`,
 * `vendor/tge14/$HWNDPARENT/engine/game/item.cc:255-273`): `0.15 + 0.85 x ( 0.5 + 0.5 sin( pi t / lightTime ) )`, times
 * the fade. `HYPOTHESIS` for the binary (T-222 checks it); Modern draws it either way (emissives.md, owner answer 5).
 */
// spec: docs/modern-rendering/emissives.md#owner-answers-2026-11-11
export const pulsingLightIntensity = (
  ms: number,
  lightTimeMs: number,
  fade = 1
) => {
  const wave =
    0.5 + 0.5 * Math.sin((Math.PI * ms) / Math.max(1, lightTimeMs));

  return (0.15 + wave * 0.85) * fade;
};

/** A light's importance to the camera: intensity x luminance x cutoff^2 over the squared distance (section 5). */
export const lightScore = (
  intensity: number,
  r: number,
  g: number,
  b: number,
  cutoff: number,
  distanceSq: number
) =>
  (intensity * (0.2126 * r + 0.7152 * g + 0.0722 * b) * cutoff * cutoff) /
  Math.max(distanceSq, 1);

/**
 * The frame's light submissions: producers (the effects, the items, a feature scene) write here while drawing a frame,
 * and the feature reads them before the scene pass. `active` is the feature's: while it is false (every Shadow quality
 * `classic`), producers keep the Classic lights and submit nothing.
 */
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
export const createLocalLightSink = () => {
  const data = new Float32Array(SUBMISSION_CAPACITY * FLOATS_PER_SUBMISSION);
  const kinds = new Uint8Array(SUBMISSION_CAPACITY);
  let count = 0;
  let dropped = 0;

  return {
    /** Whether the Modern local lights consume submissions now (set by the feature, read by producers). */
    active: false,
    /** Empties the frame's list (the feature calls it after it has read them). */
    clear: () => {
      count = 0;
      dropped = 0;
    },
    /** Submissions this frame. */
    count: () => count,
    /** The raw submission floats (x, y, z, cutoff, r, g, b, intensity per entry). */
    data,
    /** Submissions dropped this frame because the list was full. */
    dropped: () => dropped,
    /** The kind rank per entry (an index into {@link LIGHT_KINDS}). */
    kinds,
    /**
     * Adds one light for this frame, in scene axes; returns false when the list is full. A light with no intensity or no
     * radius is skipped.
     */
    submit: (
      kind: LightKind,
      x: number,
      y: number,
      z: number,
      cutoff: number,
      r: number,
      g: number,
      b: number,
      intensity: number
    ) => {
      if (!(intensity > 0) || !(cutoff > 0)) return true;

      if (count >= SUBMISSION_CAPACITY) {
        dropped += 1;

        return false;
      }

      const at = count * FLOATS_PER_SUBMISSION;

      data[at] = x;
      data[at + 1] = y;
      data[at + 2] = z;
      data[at + 3] = cutoff;
      data[at + 4] = r;
      data[at + 5] = g;
      data[at + 6] = b;
      data[at + 7] = intensity;
      kinds[count] = LIGHT_KINDS.indexOf(kind);
      count += 1;

      return true;
    }
  };
};

/** The sink: the success value of {@link createLocalLightSink}. */
export type LocalLightSink = ReturnType<typeof createLocalLightSink>;

/** How many slots each list may fill this frame. */
export type SlotBudget = Readonly<{
  /** Events (projectiles, explosions, items): `lights.maxLocal`. */
  events: number;
  /** Strike flashes: {@link LIGHTNING_SLOTS} on storm maps, else 0. */
  lightning: number;
  /** Static emitters. */
  statics: number;
}>;

/** One static emitter, built at load from the data (emissives.md "The emissive pass", step 3). */
export type StaticEmitter = Readonly<{
  colour: readonly [number, number, number];
  cutoff: number;
  intensity: number;
  /** Scene axes. */
  position: readonly [number, number, number];
  /** The decision row it came from (`emissive-decisions.json`). */
  source: string;
}>;

/** The static emitter budget of a level: `share` of `maxLocal` (rounded), within {@link MAX_STATIC_LIGHTS}. */
export const staticBudgetOf = (maxLocal: number, share: number) =>
  Math.max(0, Math.min(MAX_STATIC_LIGHTS, Math.round(maxLocal * share)));

/** The lists {@link keepBest} reads: the strike flashes, the other event submissions, the static emitters. */
const FLASH_LIST = 0;
const EVENT_LIST = 1;
const STATIC_LIST = 2;

/**
 * Scratch of {@link selectLights}: made once, sized for every list. It also holds the call's inputs, so the selection
 * reads them through one object and no closure is made per call (T-466: the closures were about 0.6 KB a frame).
 */
export const createSelectionScratch = () => ({
  data: new Float32Array(0),
  eye: [0, 0, 0] as readonly [number, number, number],
  index: new Int32Array(Math.max(SUBMISSION_CAPACITY, MAX_STATIC_LIGHTS * 8)),
  kinds: new Uint8Array(0),
  lightning: 0,
  score: new Float64Array(Math.max(SUBMISSION_CAPACITY, MAX_STATIC_LIGHTS * 8)),
  statics: [] as readonly StaticEmitter[]
});

/** The scratch type. */
export type SelectionScratch = ReturnType<typeof createSelectionScratch>;

/** Whether `entry` of `list` is a candidate. */
const accepts = (scratch: SelectionScratch, list: number, entry: number) =>
  list === STATIC_LIST ||
  (list === FLASH_LIST) === (scratch.kinds[entry] === scratch.lightning);

/** A submission's rank: its kind's (an explosion beats any projectile). */
const submissionRank = (scratch: SelectionScratch, entry: number) =>
  RANK[LIGHT_KINDS[scratch.kinds[entry] ?? 0] ?? 'item'];

/** A submission's score: {@link lightScore} at its squared distance to the eye. */
const submissionScore = (scratch: SelectionScratch, entry: number) => {
  const { data, eye } = scratch;
  const at = entry * FLOATS_PER_SUBMISSION;
  const dx = (data[at] ?? 0) - eye[0];
  const dy = (data[at + 1] ?? 0) - eye[1];
  const dz = (data[at + 2] ?? 0) - eye[2];

  return lightScore(
    data[at + 7] ?? 0,
    data[at + 4] ?? 0,
    data[at + 5] ?? 0,
    data[at + 6] ?? 0,
    data[at + 3] ?? 0,
    dx * dx + dy * dy + dz * dz
  );
};

/** A static emitter's score: {@link lightScore} at its squared distance to the eye. */
const staticScore = (scratch: SelectionScratch, entry: number) => {
  const emitter = scratch.statics[entry];

  if (emitter === undefined) return 0;

  const { eye } = scratch;
  const dx = emitter.position[0] - eye[0];
  const dy = emitter.position[1] - eye[1];
  const dz = emitter.position[2] - eye[2];

  return lightScore(
    emitter.intensity,
    emitter.colour[0],
    emitter.colour[1],
    emitter.colour[2],
    emitter.cutoff,
    dx * dx + dy * dy + dz * dz
  );
};

/**
 * Keeps the `limit` best entries of `list` by (rank, score) in `scratch.index[0..n)`, highest first, by insertion: the
 * lists are a few dozen entries, so a sort without allocation is cheaper than one with. Returns how many were kept.
 */
const keepBest = (
  scratch: SelectionScratch,
  limit: number,
  candidates: number,
  list: number
) => {
  let kept = 0;

  if (limit <= 0) return 0;

  for (let entry = 0; entry < candidates; entry += 1) {
    if (!accepts(scratch, list, entry)) continue;

    // Rank dominates: an explosion beats any projectile whatever their scores.
    const key =
      list === STATIC_LIST
        ? Math.min(staticScore(scratch, entry), 1e11)
        : submissionRank(scratch, entry) * 1e12 +
          Math.min(submissionScore(scratch, entry), 1e11);

    if (kept === limit && key <= (scratch.score[kept - 1] ?? 0)) continue;

    let at = kept === limit ? limit - 1 : kept;

    while (at > 0 && (scratch.score[at - 1] ?? 0) < key) {
      scratch.score[at] = scratch.score[at - 1] ?? 0;
      scratch.index[at] = scratch.index[at - 1] ?? 0;
      at -= 1;
    }

    scratch.score[at] = key;
    scratch.index[at] = entry;
    if (kept < limit) kept += 1;
  }

  return kept;
};

/** Writes one packed light at `slot`. */
const pack = (
  out: Float32Array,
  slot: number,
  x: number,
  y: number,
  z: number,
  cutoff: number,
  r: number,
  g: number,
  b: number,
  intensity: number,
  rank: number
) => {
  const at = slot * FLOATS_PER_LIGHT;

  out[at] = x;
  out[at + 1] = y;
  out[at + 2] = z;
  out[at + 3] = cutoff;
  out[at + 4] = r * intensity;
  out[at + 5] = g * intensity;
  out[at + 6] = b * intensity;
  out[at + 7] = rank;
};

/** Copies the `kept` submissions of `scratch.index` into `out` from slot `written`; returns the next free slot. */
const emitSubmissions = (
  scratch: SelectionScratch,
  out: Float32Array,
  written: number,
  kept: number,
  gain: number
) => {
  const { data } = scratch;
  let slot = written;

  for (let k = 0; k < kept; k += 1) {
    const entry = scratch.index[k] ?? 0;
    const at = entry * FLOATS_PER_SUBMISSION;

    pack(
      out,
      slot,
      data[at] ?? 0,
      data[at + 1] ?? 0,
      data[at + 2] ?? 0,
      data[at + 3] ?? 0,
      data[at + 4] ?? 0,
      data[at + 5] ?? 0,
      data[at + 6] ?? 0,
      (data[at + 7] ?? 0) * gain,
      submissionRank(scratch, entry)
    );
    slot += 1;
  }

  return slot;
};

/**
 * Fills `out` with this frame's lights and returns how many it wrote: the strike flashes first (their reserved slots,
 * nothing else takes them), then the best events by kind then score (lighting-shadows.md "Pitfalls": the dimmest goes
 * first, and an explosion never loses its light to a projectile or an item), then the best static emitters within their
 * own budget, which events never steal. `gain` scales every intensity (the `lights.gain` lever).
 */
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
export const selectLights = (
  sink: Pick<LocalLightSink, 'count' | 'data' | 'kinds'>,
  statics: readonly StaticEmitter[],
  budget: SlotBudget,
  eye: readonly [number, number, number],
  gain: number,
  out: Float32Array,
  scratch: SelectionScratch
) => {
  const submitted = sink.count();

  scratch.data = sink.data;
  scratch.kinds = sink.kinds;
  scratch.eye = eye;
  scratch.statics = statics;
  scratch.lightning = LIGHT_KINDS.indexOf('lightning');

  let written = emitSubmissions(
    scratch,
    out,
    0,
    keepBest(
      scratch,
      Math.min(budget.lightning, LIGHTNING_SLOTS),
      submitted,
      FLASH_LIST
    ),
    gain
  );

  written = emitSubmissions(
    scratch,
    out,
    written,
    keepBest(
      scratch,
      Math.min(budget.events, MAX_EVENT_LIGHTS),
      submitted,
      EVENT_LIST
    ),
    gain
  );

  const keptStatic = keepBest(
    scratch,
    Math.min(budget.statics, MAX_STATIC_LIGHTS),
    statics.length,
    STATIC_LIST
  );

  for (let k = 0; k < keptStatic; k += 1) {
    const emitter = statics[scratch.index[k] ?? 0];

    if (emitter === undefined) continue;

    pack(
      out,
      written,
      emitter.position[0],
      emitter.position[1],
      emitter.position[2],
      emitter.cutoff,
      emitter.colour[0],
      emitter.colour[1],
      emitter.colour[2],
      emitter.intensity * gain,
      RANK.static
    );
    written += 1;
  }

  return written;
};
