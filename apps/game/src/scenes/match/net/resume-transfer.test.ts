import { decode } from '@botzin/codec/msgpack';
import { describe, expect, test } from 'bun:test';

import {
  createResumeAssembler,
  RESUME_PART_BYTES,
  resumeParts
} from './resume-transfer.ts';

/** The decoded value of a part frame. */
const value = (frame: Uint8Array) => {
  const decoded = decode(frame);

  if (!('ok' in decoded)) throw decoded;

  return decoded.value;
};

// spec: docs/specs/game/scenes/match.md#reconnecting
describe('the resume hand-over on the wire', () => {
  test('an authority checkpoint and its larger ranked proof travel together in capped ordered frames', () => {
    const bytes = Uint8Array.of(9, 6, 2);
    const proof = Uint8Array.from(
      { length: RESUME_PART_BYTES * 2 },
      (_, index) => index % 251
    );
    const frames = resumeParts(bytes, 5, true, 1, [], 0, undefined, proof);
    const assembler = createResumeAssembler();
    const complete = frames.map((frame) => assembler.add(value(frame))).at(-1);
    expect(frames.length).toBeGreaterThan(1);
    expect(frames.every((frame) => frame.length < 256 * 1024)).toBe(true);
    expect(complete?.bytes).toEqual(bytes);
    expect(complete?.proof).toEqual(proof);
  });
  test('a large hand-over splits into parts under the cap and comes back whole', () => {
    const bytes = Uint8Array.from(
      { length: RESUME_PART_BYTES * 2 + 5 },
      (_, index) => index % 251
    );
    const parts = resumeParts(bytes, 4);
    const assembler = createResumeAssembler();

    expect(parts).toHaveLength(3);
    expect(parts.every((part) => part.length < 256 * 1024)).toBe(true);
    expect(assembler.add(value(parts[0] ?? new Uint8Array()))).toBeUndefined();
    expect(assembler.add(value(parts[1] ?? new Uint8Array()))).toBeUndefined();
    expect(assembler.add(value(parts[2] ?? new Uint8Array()))).toEqual({
      bytes,
      id: 4,
      want: false
    });
  });

  test('an empty hand-over is one part; a newer transfer drops an unfinished one; a part out of order drops it', () => {
    const assembler = createResumeAssembler();
    const old = resumeParts(new Uint8Array(RESUME_PART_BYTES + 1), 1);
    const empty = resumeParts(new Uint8Array(0), 2);

    expect(empty).toHaveLength(1);
    assembler.add(value(old[0] ?? new Uint8Array()));
    expect(assembler.add(value(empty[0] ?? new Uint8Array()))?.bytes).toEqual(
      new Uint8Array(0)
    );
    expect(assembler.add(value(old[1] ?? new Uint8Array()))).toBeUndefined();
    expect(assembler.add({ b: 1, i: 0, id: 3, k: 'resume', n: 1 })).toBe(
      undefined
    );
  });
});
