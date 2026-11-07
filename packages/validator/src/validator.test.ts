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
  readonly botzin_validator_build_len: () => number;
  readonly botzin_validator_build_ptr: () => number;
  readonly botzin_validator_dealloc: (pointer: number, length: number) => void;
  readonly botzin_validator_report_len: () => number;
  readonly botzin_validator_report_ptr: () => number;
  readonly botzin_validator_tick: () => number;
  readonly botzin_validator_validate: (...arguments_: number[]) => number;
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
const { instance } = await WebAssembly.instantiate(wasm, {});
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
  replay: Uint8Array
): Verdict => {
  const buffers = [manifest, ...documents, replay].map((bytes) => {
    const pointer = exported.botzin_validator_alloc(bytes.length);

    new Uint8Array(exported.memory.buffer, pointer, bytes.length).set(bytes);

    return [pointer, bytes.length] as const;
  });
  const started = performance.now();
  const code = exported.botzin_validator_validate(...buffers.flat());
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

  test('refuses a manifest that does not parse', () => {
    const verdict = validate(
      new TextEncoder().encode('{}'),
      [content, terrain, shapes],
      new Uint8Array(0)
    );

    expect(verdict.code).toBe(12);
    expect(verdict.report).toStartWith('INVALID tick=0 manifest');
  });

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
