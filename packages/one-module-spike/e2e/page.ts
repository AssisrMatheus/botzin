/** The browser shell calls each direction, then deliberately triggers a Rust panic. */
type SpikeModule = {
  _botzin_spike_cpp_abi_selftest(): number;
  _botzin_spike_cpp_calls_rust(value: number): number;
  _botzin_spike_panic(): void;
  _botzin_spike_rust_abi_selftest(): number;
  _botzin_spike_rust_calls_cpp(value: number): number;
  _botzin_spike_rust_mix_i64(left: bigint, right: bigint): bigint;
  _botzin_spike_rust_scale_f64(value: number): number;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- Window requires declaration merging.
  interface Window {
    spike?: {
      cppAbi?: number;
      cppToRust?: number;
      jsF64?: number;
      jsI64?: string;
      message?: string;
      rustAbi?: number;
      rustToCpp?: number;
      state: string;
    };
  }
}

window.spike = { state: 'running' };

/** Instantiate the Emscripten loader and expose observed results to the browser runner. */
const run = async () => {
  const messages: string[] = [];
  const loaderPath = '/spike.mjs';
  const loader = (await import(loaderPath)) as {
    default: (options: object) => Promise<SpikeModule>;
  };
  const module = await loader.default({
    /** Capture the panic message emitted by the runtime. */
    printErr: (message: string) => messages.push(message)
  });
  const cppToRust = module._botzin_spike_cpp_calls_rust(20);
  const rustToCpp = module._botzin_spike_rust_calls_cpp(13);
  // ABI checks: each returns 0 or the number of the first failing step.
  const cppAbi = module._botzin_spike_cpp_abi_selftest();
  const rustAbi = module._botzin_spike_rust_abi_selftest();
  // 64-bit integers cross as BigInt, doubles as numbers.
  const jsI64 = module
    ._botzin_spike_rust_mix_i64(0x1234_5678_9abc_def0n, 5n)
    .toString(16);
  const jsF64 = module._botzin_spike_rust_scale_f64(10);
  try {
    module._botzin_spike_panic();
    window.spike = {
      cppAbi,
      cppToRust,
      jsF64,
      jsI64,
      message: messages.join('\n'),
      rustAbi,
      rustToCpp,
      state: 'panic returned'
    };
  } catch (error: unknown) {
    window.spike = {
      cppAbi,
      cppToRust,
      jsF64,
      jsI64,
      message: `${messages.join('\n')}\n${String(error)}`,
      rustAbi,
      rustToCpp,
      state: 'aborted'
    };
  }
};

run().catch((error: unknown) => {
  window.spike = { message: String(error), state: 'error' };
});

export {};
