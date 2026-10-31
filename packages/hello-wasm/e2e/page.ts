// Browser page for the T-023 oracle: the TypeScript shell loads the Rust module and publishes what it read.
import { loadHelloWasm } from '../src/hello-wasm.ts';

declare global {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- augmenting the DOM's Window needs declaration merging
  interface Window {
    botzin?: {
      add?: unknown;
      error?: string;
      greeting?: unknown;
      state: 'done' | 'error' | 'running';
    };
  }
}

window.botzin = { state: 'running' };

/** Fetches the module, calls it through the shell, and publishes the results for the runner. */
const run = async () => {
  const api = await loadHelloWasm(
    await (await fetch('/botzin_hello_wasm.wasm')).arrayBuffer()
  );

  window.botzin =
    'ok' in api
      ? { add: api.add(40, 2), greeting: api.greeting(), state: 'done' }
      : { error: api.message, state: 'error' };
};

run().catch((error: unknown) => {
  window.botzin = {
    error: error instanceof Error ? error.message : String(error),
    state: 'error'
  };
});
