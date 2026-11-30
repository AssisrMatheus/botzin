/** Wrangler bundles a `.wasm` import as a compiled module (`CompiledWasm` rule); the tests load it the same way (`src/wasm-module-preload.ts`). */
declare module '*.wasm' {
  const module: WebAssembly.Module;
  export default module;
}
