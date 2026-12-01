import { decode, encode } from '@botzin/codec/msgpack';
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';

// T-135 (ADR 0020, Decision 7, row C) under Bun: the `.wasm` validator entry accepts the replays the T-134 recorder
// exports, rejects the tamper set with the exact verdict code and tick, and runs at 100x real time or better.
// `pnpm test` first builds the sim and the validator (`rust-gate build-wasm`) and writes the fixtures
// (`sim-derive fixtures --synthetic`) into `work/t-135/synthetic`.

const ROOT = new URL('../../../', import.meta.url);
/** A file under the repository root. */
const file = (path: string) => Bun.file(new URL(path, ROOT));
const FIXTURES = process.env.VALIDATOR_FIXTURES ?? 'work/t-135/synthetic';
const TICK_MS = 32;
const MIN_SPEEDUP = 100;

type Case = {
  readonly code: number;
  readonly corruption: null | { readonly doc: string; readonly offset: number };
  readonly file: string;
  readonly name: string;
  readonly tick: number;
};

type Exports = {
  readonly botzin_validator_alloc: (length: number) => number;
  readonly botzin_validator_begin: (...arguments_: number[]) => number;
  readonly botzin_validator_build_len: () => number;
  readonly botzin_validator_build_ptr: () => number;
  readonly botzin_validator_dealloc: (pointer: number, length: number) => void;
  readonly botzin_validator_export: () => number;
  readonly botzin_validator_open: (...arguments_: number[]) => number;
  readonly botzin_validator_outcome_len: () => number;
  readonly botzin_validator_outcome_ptr: () => number;
  readonly botzin_validator_report_len: () => number;
  readonly botzin_validator_report_ptr: () => number;
  readonly botzin_validator_spent: () => number;
  readonly botzin_validator_state_len: () => number;
  readonly botzin_validator_state_ptr: () => number;
  readonly botzin_validator_step: (budget: number) => number;
  readonly botzin_validator_tick: () => number;
  readonly botzin_validator_validate: (...arguments_: number[]) => number;
  readonly botzin_validator_validate_ranked: (
    ...arguments_: number[]
  ) => number;
  readonly memory: WebAssembly.Memory;
};

type Verdict = {
  readonly code: number;
  readonly report: string;
  readonly seconds: number;
  readonly tick: number;
};

const wasm = await file(
  'packages/validator/dist/botzin_validator.wasm'
).bytes();
const module = new WebAssembly.Module(wasm);
const instance = new WebAssembly.Instance(module, {});
const exported = instance.exports as unknown as Exports;

/** Reads UTF-8 text out of the module's memory. */
const text = (pointer: number, length: number) =>
  new TextDecoder().decode(
    new Uint8Array(exported.memory.buffer, pointer, length)
  );

/** Re-simulates `replay` in the module and reads the verdict. */
const validate = (
  manifest: Uint8Array,
  documents: readonly Uint8Array[],
  replay: Uint8Array,
  ranked = false
): Verdict => {
  const buffers = [manifest, ...documents, replay].map((bytes) => {
    const pointer = exported.botzin_validator_alloc(bytes.length);

    new Uint8Array(exported.memory.buffer, pointer, bytes.length).set(bytes);

    return [pointer, bytes.length] as const;
  });
  const started = performance.now();
  const code = (
    ranked
      ? exported.botzin_validator_validate_ranked
      : exported.botzin_validator_validate
  )(...buffers.flat());
  const seconds = (performance.now() - started) / 1000;

  for (const [pointer, length] of buffers) {
    exported.botzin_validator_dealloc(pointer, length);
  }

  return {
    code,
    report: text(
      exported.botzin_validator_report_ptr(),
      exported.botzin_validator_report_len()
    ),
    seconds,
    tick: exported.botzin_validator_tick()
  };
};

/** The code the stepped exports return while ticks remain. */
const RUNNING = 0xff_ff_ff_ff;

/** Re-simulates `replay` with the stepped exports, at most `budget` ticks per call; counts the calls. */
const validateStepped = (
  manifest: Uint8Array,
  documents: readonly Uint8Array[],
  replay: Uint8Array,
  budget: number
) => {
  const buffers = [manifest, ...documents, replay].map((bytes) => {
    const pointer = exported.botzin_validator_alloc(bytes.length);

    new Uint8Array(exported.memory.buffer, pointer, bytes.length).set(bytes);

    return [pointer, bytes.length] as const;
  });
  // A u32 export comes back as a signed i32: `>>> 0` reads it unsigned.
  let code = exported.botzin_validator_begin(0, ...buffers.flat()) >>> 0;

  // The documents and the replay are released once the match is created.
  for (const [pointer, length] of buffers) {
    exported.botzin_validator_dealloc(pointer, length);
  }
  let steps = 0;

  while (code === RUNNING) {
    steps += 1;
    code = exported.botzin_validator_step(budget) >>> 0;
  }

  return {
    code,
    outcome: text(
      exported.botzin_validator_outcome_ptr(),
      exported.botzin_validator_outcome_len()
    ),
    report: text(
      exported.botzin_validator_report_ptr(),
      exported.botzin_validator_report_len()
    ),
    steps,
    tick: exported.botzin_validator_tick()
  };
};

/**
 * Re-simulates `replay` with `open` and steps of at most `budget` units, exporting the whole state after every step
 * (T-530). With `evict`, every step runs on a fresh instance of the module opened from the previous step's state, as a
 * Durable Object whose isolate was evicted before every step. Returns the verdict and every persisted state as hex.
 */
const validateResumed = (
  manifest: Uint8Array,
  documents: readonly Uint8Array[],
  replay: Uint8Array,
  budget: number,
  evict: boolean
) => {
  let module_ = new WebAssembly.Instance(module, {})
    .exports as unknown as Exports;
  /** Opens the validation on `module_`, from `state` when given. */
  const open = (state: Uint8Array) => {
    const buffers = [manifest, ...documents, replay, state].map((bytes) => {
      const pointer = module_.botzin_validator_alloc(bytes.length);

      new Uint8Array(module_.memory.buffer, pointer, bytes.length).set(bytes);

      return [pointer, bytes.length] as const;
    });
    const opened = module_.botzin_validator_open(1, ...buffers.flat()) >>> 0;

    for (const [pointer, length] of buffers) {
      module_.botzin_validator_dealloc(pointer, length);
    }

    return opened;
  };
  const states: string[] = [];
  let code = open(new Uint8Array(0));

  while (code === RUNNING) {
    code = module_.botzin_validator_step(budget) >>> 0;
    expect(module_.botzin_validator_spent()).toBeGreaterThan(0);
    if (code !== RUNNING) break;
    expect(module_.botzin_validator_export()).toBe(0);
    const state = new Uint8Array(
      module_.memory.buffer,
      module_.botzin_validator_state_ptr(),
      module_.botzin_validator_state_len()
    ).slice();

    states.push(Buffer.from(state).toString('hex'));
    if (evict) {
      module_ = new WebAssembly.Instance(module, {})
        .exports as unknown as Exports;
      expect(open(state)).toBe(RUNNING);
    }
  }
  /** Text out of the last instance. */
  const read = (pointer: number, length: number) =>
    new TextDecoder().decode(
      new Uint8Array(module_.memory.buffer, pointer, length)
    );

  return {
    code,
    outcome: read(
      module_.botzin_validator_outcome_ptr(),
      module_.botzin_validator_outcome_len()
    ),
    report: read(
      module_.botzin_validator_report_ptr(),
      module_.botzin_validator_report_len()
    ),
    states,
    tick: module_.botzin_validator_tick()
  };
};

/** Where `scripts/stage.ts` staged the documents the way the Durable Object reads them (T-530). */
const STAGED = process.env.VALIDATOR_STAGED ?? 'work/t-135/staged';

/** Step time a Workers Free alarm may spend, with the margin T-530 keeps under its 10 ms CPU limit. */
const STEP_BUDGET_MS = 8;

/** The step budget in units the Durable Object gives an alarm (`STEP_TICKS`, `apps/match-validator/wrangler.jsonc`). */
const STEP_TICKS = 1_000;

/** The source hashes a replay names, from its header. */
const named = (replay: Uint8Array) => {
  const decoded = decode(replay);

  if (decoded instanceof Error) throw decoded;
  const { build } = (
    decoded.value as {
      header: { build: { content: string; shapes: string; terrain: string } };
    }
  ).header;

  return build;
};

/**
 * The staged manifest and documents (content, terrain, shapes) for the source hashes `build` names, as
 * `apps/match-validator/src/documents.ts` builds them from the static assets; `null` when one is not staged.
 */
const staged = async (build: {
  content: string;
  shapes: string;
  terrain: string;
}) => {
  const entries: Record<string, { sha256: string; sourceSha256: string }> = {};
  const bytes: Uint8Array[] = [];

  for (const kind of ['content', 'terrain', 'shapes'] as const) {
    const entry = file(`${STAGED}/${kind}/${build[kind]}.json`);

    if (!(await entry.exists())) return null;
    entries[kind] = (await entry.json()) as {
      sha256: string;
      sourceSha256: string;
    };
    bytes.push(await file(`${STAGED}/blobs/${entries[kind].sha256}`).bytes());
  }

  return {
    documents: bytes,
    manifest: new TextEncoder().encode(
      JSON.stringify({
        content: entries.content,
        format: 'botzin-sim-docs',
        shapes: entries.shapes,
        terrain: entries.terrain,
        version: 1
      })
    )
  };
};

/**
 * Validates like a Durable Object on Workers Free whose isolate is evicted before every step (T-530): each step is a
 * fresh instance that opens from the state the step before exported, steps `budget` units and exports again. Returns
 * the verdict and each step's time (the instance, the open, the step and the export).
 */
const timedResumed = (
  manifest: Uint8Array,
  documents: readonly Uint8Array[],
  replay: Uint8Array,
  budget: number
) => {
  const steps: number[] = [];
  let state = new Uint8Array(0);

  for (;;) {
    const start = performance.now();
    const module_ = new WebAssembly.Instance(module, {})
      .exports as unknown as Exports;
    const buffers = [manifest, ...documents, replay, state].map((bytes) => {
      const pointer = module_.botzin_validator_alloc(bytes.length);

      new Uint8Array(module_.memory.buffer, pointer, bytes.length).set(bytes);

      return [pointer, bytes.length] as const;
    });
    let code = module_.botzin_validator_open(1, ...buffers.flat()) >>> 0;

    for (const [pointer, length] of buffers) {
      module_.botzin_validator_dealloc(pointer, length);
    }
    if (code === RUNNING) code = module_.botzin_validator_step(budget) >>> 0;
    if (code === RUNNING) {
      expect(module_.botzin_validator_export()).toBe(0);
      state = new Uint8Array(
        module_.memory.buffer,
        module_.botzin_validator_state_ptr(),
        module_.botzin_validator_state_len()
      ).slice();
    }
    steps.push(performance.now() - start);
    if (code !== RUNNING)
      return { code, steps, tick: module_.botzin_validator_tick() };
  }
};

/** The released deadcolony's derived manifest (git-ignored `work/`; its test is skipped without it). */
const DEADCOLONY = 'work/sim/dev/deadcolony/manifest.json';
const HAS_DEADCOLONY = await file(DEADCOLONY).exists();

const manifest = await file(`${FIXTURES}/docs/manifest.json`).bytes();
const content = await file(`${FIXTURES}/docs/content.json`).bytes();
const terrain = await file(`${FIXTURES}/docs/terrain.ter`).bytes();
const shapes = await file(`${FIXTURES}/docs/shapes.blob`).bytes();
const cases = (await file(`${FIXTURES}/cases.json`).json()) as Case[];
const DOCUMENTS: Record<string, Uint8Array> = { content, shapes, terrain };

describe('the validator .wasm entry', () => {
  test('embeds the build id of the shipped sim .wasm', async () => {
    const sim = await file('packages/sim/dist/botzin_sim.wasm').bytes();
    const id = text(
      exported.botzin_validator_build_ptr(),
      exported.botzin_validator_build_len()
    );

    expect(id).toBe(createHash('sha256').update(sim).digest('hex'));
  });

  for (const peer of [0, 1]) {
    test(`accepts the replay exported by peer ${String(peer)}`, async () => {
      const replay = await file(
        `${FIXTURES}/peer${String(peer)}.replay`
      ).bytes();
      const verdict = validate(manifest, [content, terrain, shapes], replay);

      expect(verdict.report).toStartWith('VALID ticks=');
      expect(verdict.code).toBe(0);
    });
  }

  test('rejects every case of the tamper set with the exact verdict and tick', async () => {
    expect(cases.length).toBeGreaterThanOrEqual(12);

    for (const tampered of cases) {
      const documents = { ...DOCUMENTS };

      if (tampered.corruption !== null) {
        const copy = new Uint8Array(documents[tampered.corruption.doc] ?? []);
        const at = tampered.corruption.offset % copy.length;

        copy[at] = (copy[at] ?? 0) ^ 1;
        documents[tampered.corruption.doc] = copy;
      }

      const replay = await file(`${FIXTURES}/${tampered.file}`).bytes();
      const verdict = validate(
        manifest,
        [
          documents.content ?? content,
          documents.terrain ?? terrain,
          documents.shapes ?? shapes
        ],
        replay
      );

      expect({
        code: verdict.code,
        name: tampered.name,
        tick: verdict.tick
      }).toEqual({
        code: tampered.code,
        name: tampered.name,
        tick: tampered.tick
      });
    }
  });

  // T-528: a Durable Object alarm runs the same validation in steps; every fixture and tamper case gives the one-shot
  // verdict, code, tick and report, and a valid verdict leaves its outcome as JSON.
  test('stepped validation gives the one-shot verdict for every fixture and tamper case', async () => {
    const replays = [
      ...['peer0.replay', 'peer1.replay'].map((name) => ({
        corruption: null,
        file: name
      })),
      ...cases
    ];

    for (const entry of replays) {
      const documents = { ...DOCUMENTS };

      if (entry.corruption !== null) {
        const copy = new Uint8Array(documents[entry.corruption.doc] ?? []);
        const at = entry.corruption.offset % copy.length;

        copy[at] = (copy[at] ?? 0) ^ 1;
        documents[entry.corruption.doc] = copy;
      }
      const replay = await file(`${FIXTURES}/${entry.file}`).bytes();
      const docs = [
        documents.content ?? content,
        documents.terrain ?? terrain,
        documents.shapes ?? shapes
      ];
      const once = validate(manifest, docs, replay);

      for (const budget of [30, 97, 1_000_000]) {
        const stepped = validateStepped(manifest, docs, replay, budget);

        expect({
          code: stepped.code,
          file: entry.file,
          report: stepped.report,
          tick: stepped.tick
        }).toEqual({
          code: once.code,
          file: entry.file,
          report: once.report,
          tick: once.tick
        });
        if (once.code === 0) {
          expect(stepped.steps).toBe(Math.ceil(once.tick / budget));
          const outcome = JSON.parse(stepped.outcome) as { ticks: number };
          expect(outcome.ticks).toBe(once.tick);
        } else {
          expect(stepped.outcome).toBe('');
        }
      }
    }
  });

  // T-530: a Durable Object on Workers Free persists the validator's whole state after every step and resumes it on a
  // fresh instance; evicted before every step, every fixture and tamper case still gives the one-shot ranked verdict,
  // code, tick, report and outcome, and every persisted state is byte for byte the state of an instance that kept
  // running.
  test('a validation resumed from its exported state before every step gives the one-shot verdict', async () => {
    const replays = [
      ...['peer0.replay', 'peer1.replay'].map((name) => ({
        corruption: null,
        file: name
      })),
      ...cases
    ];

    for (const entry of replays) {
      const documents = { ...DOCUMENTS };

      if (entry.corruption !== null) {
        const copy = new Uint8Array(documents[entry.corruption.doc] ?? []);
        const at = entry.corruption.offset % copy.length;

        copy[at] = (copy[at] ?? 0) ^ 1;
        documents[entry.corruption.doc] = copy;
      }
      const replay = await file(`${FIXTURES}/${entry.file}`).bytes();
      const docs = [
        documents.content ?? content,
        documents.terrain ?? terrain,
        documents.shapes ?? shapes
      ];
      const ranked = validate(manifest, docs, replay, true);
      const once = {
        code: ranked.code,
        outcome: text(
          exported.botzin_validator_outcome_ptr(),
          exported.botzin_validator_outcome_len()
        ),
        report: ranked.report,
        tick: ranked.tick
      };

      for (const budget of [700, 1_200]) {
        const kept = validateResumed(manifest, docs, replay, budget, false);
        const resumed = validateResumed(manifest, docs, replay, budget, true);

        for (const stepped of [kept, resumed]) {
          expect({
            code: stepped.code,
            file: entry.file,
            outcome: stepped.outcome,
            report: stepped.report,
            tick: stepped.tick
          }).toEqual({
            code: once.code,
            file: entry.file,
            outcome: once.outcome,
            report: once.report,
            tick: once.tick
          });
        }
        expect(resumed.states).toEqual(kept.states);
      }
    }
  });

  test('a step without a running validation answers 21', () => {
    expect(exported.botzin_validator_step(30)).toBe(21);
  });

  test('refuses a manifest that does not parse', () => {
    const verdict = validate(
      new TextEncoder().encode('{}'),
      [content, terrain, shapes],
      new Uint8Array(0)
    );

    expect(verdict.code).toBe(12);
    expect(verdict.report).toStartWith('INVALID tick=0 manifest');
  });

  // T-530: the Durable Object reads the staged documents (`sim-derive stage`): the content pack as its binary image and
  // every interior with its hull polygons baked. Resumed before every step from them, the fixtures give exactly the
  // verdicts, outcomes (final state hash included) and ticks of the derived documents in one go.
  test('the staged documents give the verdicts of the derived documents', async () => {
    for (const name of ['peer0.replay', 'peer1.replay']) {
      const replay = await file(`${FIXTURES}/${name}`).bytes();
      const stage = await staged(named(replay));

      expect(stage).not.toBeNull();
      if (!stage) return;
      expect(stage.documents[0]?.subarray(0, 4)).toEqual(
        new TextEncoder().encode('BZCP')
      );
      const once = validate(manifest, [content, terrain, shapes], replay, true);
      const outcome = text(
        exported.botzin_validator_outcome_ptr(),
        exported.botzin_validator_outcome_len()
      );
      const resumed = validateResumed(
        stage.manifest,
        stage.documents,
        replay,
        STEP_TICKS,
        true
      );

      expect({
        code: resumed.code,
        outcome: resumed.outcome,
        report: resumed.report,
        tick: resumed.tick
      }).toEqual({
        code: once.code,
        outcome,
        report: once.report,
        tick: once.tick
      });
    }
  });

  // T-530: on the heaviest released map, deadcolony (its interiors), every step of a validation evicted before every
  // step stays under the step budget: the checks, creating the match and a resume that creates it again. The replay is
  // the fixture's moved to deadcolony and unsigned; its first checkpoint (tick 30) no longer reproduces there, so it
  // ends at tick 30, after a resume in the re-simulation. Round 0 is discarded (the engine's first, unoptimised run).
  test.skipIf(!HAS_DEADCOLONY)(
    `on deadcolony every step stays under ${String(STEP_BUDGET_MS)} ms, evicted before every step`,
    async () => {
      const source = await file(`${FIXTURES}/peer0.replay`).bytes();
      const decoded = decode(source);

      if (decoded instanceof Error) throw decoded;
      const value = structuredClone(decoded.value) as {
        chunks: unknown[][];
        header: {
          build: Record<string, string>;
          start: { seats: unknown[]; setup: string };
        };
        signatures: unknown;
      };
      const map = (await file(DEADCOLONY).json()) as Record<
        string,
        { sourceSha256: string }
      >;
      const setup = JSON.parse(value.header.start.setup) as { mapId: string };

      setup.mapId = 'deadcolony';
      value.header.start.setup = JSON.stringify(setup);
      value.header.start.seats = [];
      value.signatures = null;
      for (const kind of ['content', 'terrain', 'shapes'])
        value.header.build[kind] = map[kind]?.sourceSha256 ?? '';
      for (const chunk of value.chunks) {
        chunk[1] = 0;
        chunk[3] = null;
      }
      const replay = encode(value);
      const stage = await staged(named(replay));

      expect(stage).not.toBeNull();
      if (!stage) return;
      const rounds: number[][] = [];

      for (let round = 0; round < 6; round += 1) {
        const run = timedResumed(
          stage.manifest,
          stage.documents,
          replay,
          STEP_TICKS
        );

        expect(run.tick).toBe(30);
        expect(run.code).toBe(
          validateResumed(
            stage.manifest,
            stage.documents,
            replay,
            STEP_TICKS,
            false
          ).code
        );
        if (round > 0) rounds.push(run.steps);
      }
      const medians = (rounds[0] ?? []).map((_, step) => {
        const times = rounds
          .map((steps) => steps[step] ?? Number.POSITIVE_INFINITY)
          .sort((a, b) => a - b);

        return times[times.length >> 1] ?? Number.POSITIVE_INFINITY;
      });

      console.log(
        `deadcolony, evicted before every step of ${String(STEP_TICKS)} units: ${medians.map((ms) => ms.toFixed(2)).join(', ')} ms`
      );
      expect(medians.length).toBeGreaterThan(2);
      for (const ms of medians) expect(ms).toBeLessThan(STEP_BUDGET_MS);
    }
  );

  test(`runs at ${String(MIN_SPEEDUP)}x real time or better`, async () => {
    const replay = await file(`${FIXTURES}/peer0.replay`).bytes();
    const runs: number[] = [];
    let ticks = 0;

    for (let run = 0; run < 5; run += 1) {
      const verdict = validate(manifest, [content, terrain, shapes], replay);

      expect(verdict.code).toBe(0);
      ticks = verdict.tick;
      runs.push(verdict.seconds);
    }

    runs.sort((a, b) => a - b);

    const median = runs[2] ?? Number.POSITIVE_INFINITY;
    const play = (ticks * TICK_MS) / 1000;

    console.log(
      `validator .wasm under Bun ${Bun.version}: ${String(ticks)} ticks (${play.toFixed(1)} s of play) in a median ${median.toFixed(3)} s = ${(play / median).toFixed(0)}x real time`
    );
    expect(play / median).toBeGreaterThanOrEqual(MIN_SPEEDUP);
  });
});
