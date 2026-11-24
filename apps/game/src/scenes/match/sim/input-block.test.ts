import { encode } from '@botzin/codec/msgpack';
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import fixture from '../../../../../../packages/input-codec/fixtures/tick-inputs.json';
import {
  INPUT_LAYOUT_VERSION,
  INPUT_NO_SLOT,
  INPUT_RECORD_BYTES,
  writeInputs
} from './input-block.ts';
import { createInputSource } from './input-source.ts';
import { clientIdsOf, hotSeatSetup } from './match-setup.ts';
import { loadSimWasm, SimStepError } from './sim-wasm.ts';
import { type ClientInput, neutralInput } from './tick-inputs.ts';

// Built by `pnpm build` of `@botzin/sim`; the app's `test` task depends on `^build`.
const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const CELLS = 256 * 256;
const SETUP = hotSeatSetup('world_1', [1, 2]);
const CONTENT = JSON.stringify(content);

/** A flat `.ter` v3 file: every height 0, one material. */
const flatTerrain = () => {
  const bytes = new Uint8Array(1 + CELLS * 2 + CELLS + 11 + CELLS + 8);

  bytes[0] = 3;
  bytes.fill(0x80, 1 + CELLS * 2, 1 + CELLS * 3);
  bytes.set([3, 114, 111, 99], 1 + CELLS * 3);
  bytes.fill(255, 1 + CELLS * 3 + 11, 1 + CELLS * 4 + 11);

  return bytes;
};

/** Rounds to f32 and drops the sign of zero, as the old shell encoder did (`-0` is written as `0` by both codecs). */
const f32 = (value: number) => Math.fround(value) + 0;

/**
 * The retired shell encoder, kept here as the reference of the parity test only (ADR 0029): one `TickInputs` as the
 * MessagePack map `botzin-input-codec` decodes, keys in the Rust struct's order.
 */
const encodeTickInputs = (tick: number, inputs: readonly ClientInput[]) =>
  encode({
    /* eslint-disable perfectionist/sort-objects -- the key order is the wire order (the Rust struct's) */
    tick,
    inputs: inputs.map((input) => ({
      clientId: input.clientId,
      axes: input.axes.map(f32),
      yaw: f32(input.yaw),
      pitch: f32(input.pitch),
      fire: input.fire,
      jump: input.jump,
      equipSlot: input.equipSlot
    }))
    /* eslint-enable perfectionist/sort-objects */
  });

/** Hex of a byte array. */
const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/** Loads the module. */
const load = async () => {
  const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

  if (module instanceof Error) {
    throw module;
  }

  return module;
};

/** The documents of one match. */
const documents = () => ({
  content: CONTENT,
  setup: JSON.stringify(SETUP),
  terrain: flatTerrain()
});

/** Unwraps a session or a snapshot, failing the test on an error. */
const ok = <T>(value: T) => {
  if (value instanceof Error) {
    throw value;
  }

  return value as Exclude<T, Error>;
};

/** A zero device sample. */
const neutralSample = () => ({
  axes: [0, 0, 0] as [number, number, number],
  equipSlot: null as null | number,
  fire: false,
  jump: false,
  pitch: 0,
  yaw: 0
});

/** Inputs for `tick`: off-lattice axes, `-0`, equip, fire and jump now and then. */
const varied = (tick: number, clients: readonly number[]): ClientInput[] =>
  clients.map((clientId, n) => {
    const phase = tick + n * 7;

    return {
      axes: [
        ((phase % 33) - 16) / 16,
        phase % 11 === 0 ? -0 : ((Math.trunc(phase / 3) % 33) - 16) / 16,
        phase % 17 === 0 ? 0.3 : 0
      ],
      clientId,
      equipSlot: phase % 40 === 0 ? 0 : null,
      fire: phase % 90 < 12,
      jump: phase % 61 === 0,
      pitch: phase % 5 === 0 ? -0 : ((phase % 5) - 2) * 0.005,
      yaw: ((phase % 9) - 4) * 0.01
    };
  });

describe('the input block (ADR 0029)', () => {
  test('writes the layout the module reads: 32-byte little-endian records', () => {
    const view = new DataView(new ArrayBuffer(3 * INPUT_RECORD_BYTES));
    const written = writeInputs(view, INPUT_RECORD_BYTES, [
      {
        axes: [0.5, -1, 0],
        clientId: 3,
        equipSlot: 2,
        fire: true,
        jump: true,
        pitch: 0.25,
        yaw: -0.5
      },
      neutralInput(9)
    ]);

    expect(written).toBe(2);
    expect(INPUT_LAYOUT_VERSION).toBe(2);
    expect(
      Array.from({ length: 8 }, (_, word) =>
        view.getUint32(INPUT_RECORD_BYTES + word * 4, true)
      ).slice(0, 3)
    ).toEqual([3, 2, 3]);
    expect(view.getFloat32(INPUT_RECORD_BYTES + 12, true)).toBe(0.5);
    expect(view.getFloat32(INPUT_RECORD_BYTES + 16, true)).toBe(-1);
    expect(view.getFloat32(INPUT_RECORD_BYTES + 24, true)).toBe(-0.5);
    expect(view.getFloat32(INPUT_RECORD_BYTES + 28, true)).toBe(0.25);
    expect(view.getUint32(2 * INPUT_RECORD_BYTES, true)).toBe(9);
    expect(view.getUint32(2 * INPUT_RECORD_BYTES + 4, true)).toBe(
      INPUT_NO_SLOT
    );
    expect(view.getUint32(2 * INPUT_RECORD_BYTES + 8, true)).toBe(0);
  });

  test('the retired encoder still writes the Rust codec fixture bytes (INV-NET-004, the reference of the twin below)', () => {
    const cases = fixture.cases.slice(0, 60);

    expect(cases.length).toBeGreaterThan(0);

    for (const { hex: golden, name, tickInputs } of cases) {
      const encoded = encodeTickInputs(
        tickInputs.tick,
        tickInputs.inputs as unknown as readonly ClientInput[]
      );

      expect({ bytes: hex(encoded), name }).toEqual({ bytes: golden, name });
    }
  });

  test('the input source writes the same record bytes as the retired object pool did (values exact)', () => {
    const clients = [4, 9];
    let step = 0;
    let last = { ...neutralSample(), step };

    /** The next device sample: `-0`, off-lattice axes, equip, fire and jump now and then. */
    const sample = () => {
      step += 1;
      last = {
        axes: [
          step % 7 === 0 ? -0 : ((step % 33) - 16) / 16,
          ((step % 11) - 5) / 7,
          0.3
        ],
        equipSlot: step % 13 === 0 ? 2 : null,
        fire: step % 5 === 0,
        jump: step % 9 === 0,
        pitch: step % 4 === 0 ? -0 : Math.sin(step) * 0.01,
        step,
        yaw: Math.cos(step) * 0.01
      };

      return last;
    };
    /** The mouse look of a sample. */
    const routedLook = (
      _: unknown,
      sampled: { pitch: number; yaw: number }
    ) => ({
      pitch: sampled.pitch / 2,
      yaw: sampled.yaw / 3
    });
    /** The scripted look of this step. */
    const scriptLook = () => ({ pitch: 0.001 * Math.sin(step), yaw: 0.002 });
    /** The scripted equip of this step. */
    const scriptEquip = () => (step % 3 === 0 ? 1 : null);
    /** The scripted trigger of this step. */
    const scriptNext = () => step % 6 === 0;

    for (const variant of ['plain', 'routed', 'aimed'] as const) {
      const aim = variant === 'aimed';
      const source = createInputSource({
        clientIds: clients,
        controls: { sample },
        look: variant === 'plain' ? undefined : routedLook,
        script: aim
          ? { equip: scriptEquip, look: scriptLook, next: scriptNext }
          : undefined
      });

      for (let tick = 1; tick <= 400; tick += 1) {
        const snapshot = {
          hud: { turnClient: tick % 2 === 0 ? 4 : 9 }
        } as never;
        const batch = source(snapshot, tick);
        // The script's equip and trigger run before the sample, so they saw the step before it.
        const before = last.step - 1;
        const routed =
          variant === 'plain' ? undefined : routedLook(undefined, last);
        const aimed = aim ? scriptLook() : undefined;
        const equip = last.equipSlot ?? (aim && before % 3 === 0 ? 1 : null);
        const fire = (aim && before % 6 === 0) || last.fire;
        const reference: ClientInput[] = clients.map((clientId) => {
          const turn =
            !(routed !== undefined || aimed !== undefined || equip !== null) ||
            tick % 2 === (clientId === 4 ? 0 : 1);
          let { pitch, yaw } = last;

          if (routed !== undefined) {
            pitch = turn ? routed.pitch : 0;
            yaw = turn ? routed.yaw : 0;
          }

          if (aimed !== undefined && turn) {
            pitch = (routed?.pitch ?? 0) + aimed.pitch;
            yaw = (routed?.yaw ?? 0) + aimed.yaw;
          }

          return {
            axes: last.axes,
            clientId,
            equipSlot: equip !== null && turn ? equip : null,
            fire,
            jump: last.jump,
            pitch,
            yaw
          };
        });
        const expected = new DataView(
          new ArrayBuffer(clients.length * INPUT_RECORD_BYTES)
        );

        writeInputs(expected, 0, reference);
        expect({
          bytes: hex(batch.image ?? new Uint8Array()),
          tick,
          variant
        }).toEqual({
          bytes: hex(new Uint8Array(expected.buffer)),
          tick,
          variant
        });
        expect(batch.map((input) => input.clientId)).toEqual(clients);
      }
    }
  });

  test('twin sessions: MessagePack bytes and the block give equal snapshots on every tick, and the same error codes', async () => {
    const module = await load();
    const packed = ok(module.createSession(documents()));
    const blocked = ok(module.createSession(documents()));
    const clients = clientIdsOf(SETUP);

    for (let tick = 1; tick <= 2500; tick += 1) {
      const inputs = varied(tick, clients);

      expect(
        packed.stepEncoded(encodeTickInputs(tick, inputs))
      ).toBeUndefined();
      expect(blocked.step(tick, inputs)).toBeUndefined();
      expect(ok(blocked.snapshot(0.25))).toEqual(ok(packed.snapshot(0.25)));
    }

    // Error codes: a wrong tick (7), a client id of 256 and a NaN (6 each), a too-long list (6).
    const next = blocked.tick() + 1;
    const bad: readonly (readonly [string, readonly ClientInput[], number])[] =
      [
        ['wrong tick', varied(next, clients), 7],
        ['client id 256', [{ ...neutralInput(256) }], 6],
        ['NaN axis', [{ ...neutralInput(0), axes: [Number.NaN, 0, 0] }], 6],
        ['infinite yaw', [{ ...neutralInput(0), yaw: Infinity }], 6],
        ['equip slot 256', [{ ...neutralInput(0), equipSlot: 256 }], 6],
        ['257 inputs', Array.from({ length: 257 }, () => neutralInput(0)), 6]
      ];

    for (const [name, inputs, code] of bad) {
      const tick = name === 'wrong tick' ? next + 3 : next;
      const failure = blocked.step(tick, inputs);

      expect({
        name,
        reason: failure instanceof SimStepError ? failure.reason : 0
      }).toEqual({
        name,
        reason: code
      });

      if (name !== 'wrong tick' && name !== '257 inputs') {
        const encoded = packed.stepEncoded(encodeTickInputs(tick, inputs));

        expect({
          name,
          reason: encoded instanceof SimStepError ? encoded.reason : 0
        }).toEqual({
          name,
          reason: code
        });
      }
    }

    // The refused steps changed nothing: both sessions still agree and still run.
    const inputs = varied(next, clients);

    expect(packed.stepEncoded(encodeTickInputs(next, inputs))).toBeUndefined();
    expect(blocked.step(next, inputs)).toBeUndefined();
    expect(ok(blocked.snapshot(0))).toEqual(ok(packed.snapshot(0)));
  });

  test('a rollback session: the block step and the MessagePack step send the same bytes', async () => {
    const module = await load();
    const blockPair = [0, 1].map((local) =>
      ok(module.createNetSession(documents(), local))
    );
    const encodedPair = [0, 1].map((local) =>
      ok(module.createNetSession(documents(), local))
    );
    const sent: Uint8Array[][] = [[], []];

    for (let round = 0; round < 120; round += 1) {
      const tick = round + 1;

      for (const [index, session] of blockPair.entries()) {
        const own = varied(tick, [index]);
        const now = round * 16;
        const reference = encodedPair[index];

        expect(session.step(now, own)).not.toBeInstanceOf(Error);
        expect(
          reference?.stepEncoded(now, encodeTickInputs(tick, own))
        ).not.toBeInstanceOf(Error);

        const fromBlock = session.outgoing(now);
        const fromBytes = reference?.outgoing(now);

        expect(fromBlock).toEqual(fromBytes);

        if (fromBlock instanceof Uint8Array) {
          sent[index]?.push(fromBlock);
        }
      }
    }

    expect(sent[0]?.length).toBeGreaterThan(20);
    expect(sent[1]?.length).toBeGreaterThan(20);
  });
});
