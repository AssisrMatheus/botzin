import { describe, expect, test } from 'bun:test';

import { loadHelloWasm } from './hello-wasm.ts';

// Built by `pnpm build` (`rust-gate build-wasm`); Turbo runs `build` before `test` in this package.
const WASM = new URL('../dist/botzin_hello_wasm.wasm', import.meta.url);

describe('loadHelloWasm', () => {
  test('calls the Rust exports from TypeScript', async () => {
    const api = await loadHelloWasm(await Bun.file(WASM).arrayBuffer());

    if (!('ok' in api)) {
      throw api;
    }

    expect(api.add(2, 3)).toBe(5);
    expect(api.add(2_147_483_647, 1)).toBe(-2_147_483_648);
    expect(api.greeting()).toBe('Olá do Botzin, em Rust!');
  });

  test('returns an error value for a module without the exports', async () => {
    // The smallest valid module: magic and version, no exports.
    const empty = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00
    ]);
    const api = await loadHelloWasm(empty);

    expect(api).toBeInstanceOf(Error);
    expect('ok' in api).toBe(false);
  });
});
