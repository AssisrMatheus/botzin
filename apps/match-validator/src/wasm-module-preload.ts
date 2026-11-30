import { plugin } from 'bun';

// Bun imports a `.wasm` file as its path; Wrangler imports it as a compiled `WebAssembly.Module`. Tests preload this
// plugin (`bunfig.toml`) so the worker code sees what it sees in production.
plugin({
  name: 'wasm-module',
  /** Compiles every imported `.wasm` file into a module. */
  setup(build) {
    build.onLoad({ filter: /\.wasm$/u }, async ({ path }) => ({
      exports: {
        default: new WebAssembly.Module(await Bun.file(path).bytes())
      },
      loader: 'object'
    }));
  }
});
