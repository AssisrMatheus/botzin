import { expect, test } from 'bun:test';

import { createListenerBinding } from './listener.ts';

// spec: docs/specs/game/engine/audio.md#scene
// T-387
test('the listener sets the up vector once and remembers an unchanged forward Y', () => {
  let value = 0;
  let writes = 0;
  let up = 0;
  let upWrites = 0;
  const upY = {
    /** Test double. */
    get value() {
      return up;
    },
    /** Test double. */
    set value(next: number) {
      up = next;
      upWrites += 1;
    }
  };
  const forwardY = {
    /** Test double. */
    get value() {
      return value;
    },
    /** Test double. */
    set value(next: number) {
      value = next;
      writes += 1;
    }
  };
  /** Test double. */
  const param = () => ({ value: 0 });
  const listener = {
    forwardX: param(),
    forwardY,
    forwardZ: param(),
    positionX: param(),
    positionY: param(),
    positionZ: param(),
    upX: param(),
    upY,
    upZ: param()
  };
  const audio = { listener } as unknown as AudioContext;
  const binding = createListenerBinding();
  binding.place(audio);
  binding.place(audio);
  expect(listener.upY.value).toBe(1);
  expect(upWrites).toBe(1);
  expect(writes).toBe(1);
});
