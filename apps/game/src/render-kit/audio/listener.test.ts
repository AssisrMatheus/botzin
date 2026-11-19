import { expect, test } from 'bun:test';

import { createListenerBinding } from './listener.ts';

// T-387
test('the listener sets the up vector once and remembers an unchanged forward Y', () => {
  let value = 0;
  let writes = 0;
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
    upY: param(),
    upZ: param()
  };
  const audio = { listener } as unknown as AudioContext;
  const binding = createListenerBinding();
  binding.place(audio);
  binding.place(audio);
  expect(listener.upY.value).toBe(1);
  expect(writes).toBe(1);
});
