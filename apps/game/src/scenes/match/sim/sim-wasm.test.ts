import { expect, spyOn, test } from 'bun:test';

import { loadSimWasm } from './sim-wasm.ts';

test('identical WASM byte ranges share compilation and instantiate independently', async () => {
  const compile = spyOn(WebAssembly, 'compile');
  const instantiate = spyOn(WebAssembly, 'instantiate');
  // Empty WASM module, with an empty custom section to distinguish this fixture.
  const bytes = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 0, 1, 0);
  try {
    await Promise.all([loadSimWasm(bytes), loadSimWasm(bytes.slice())]);
    expect(compile).toHaveBeenCalledTimes(1);
    expect(instantiate).toHaveBeenCalledTimes(2);
    expect(await instantiate.mock.results[0]?.value).not.toBe(
      await instantiate.mock.results[1]?.value
    );
  } finally {
    compile.mockRestore();
    instantiate.mockRestore();
  }
});
