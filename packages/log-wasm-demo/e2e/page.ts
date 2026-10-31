/**
 * Browser half of the T-040 oracle: the TypeScript logger and the Rust + C++ module log the same records into
 * Chrome's console; `e2e/run.ts` reads them back through agent-browser.
 */
import { createLogger } from '@botzin/log/logger';

type DemoModule = {
  _botzin_demo_run: () => void;
  _botzin_log_configure: (pointer: number, length: number) => number;
  _free: (pointer: number) => void;
  _malloc: (length: number) => number;
  HEAPU8: Uint8Array;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- Window requires declaration merging.
  interface Window {
    logDemo?: { error?: string; state: string };
  }
}

/** Same timestamp as `DEMO_TIMESTAMP_MS` in `src/ffi.rs`. */
const DEMO_TIMESTAMP_MS = 1_793_363_696_789;

window.logDemo = { state: 'running' };

/** Copies text into module memory, calls `use` with its pointer and length, then frees it. */
const withText = <T>(
  module: DemoModule,
  text: string,
  use: (pointer: number, length: number) => T
) => {
  const bytes = new TextEncoder().encode(text);
  const pointer = module._malloc(bytes.length);

  module.HEAPU8.set(bytes, pointer);
  try {
    return use(pointer, bytes.length);
  } finally {
    module._free(pointer);
  }
};

/** Logs the four records `botzin_demo_run` logs from Rust, through the TypeScript logger. */
const logFromTypeScript = () => {
  const log = createLogger({
    colorMode: 'css',
    /** Fixed clock, so the Rust and TypeScript lines are byte-equal. */
    now: () => DEMO_TIMESTAMP_MS,
    spec: 'debug'
  });

  log.scope('demo.rust').info('peer joined', { id: 'ab12', rtt: 12.5 });
  log.scope('demo.rust').warn('retrying #r=room&s=hidden', {
    attempt: 2,
    roomSecret: 'hidden',
    url: 'https://x.test/#r=room&s=hidden'
  });
  log.scope('demo').error('boom', [1, 2, 3]);
  log.scope('demo.rust.deep').debug('nested', { a: { b: [null, true] } });
};

/** Loads the module, then logs from TypeScript and from Rust and C++ at two filter settings. */
const run = async () => {
  const loaderPath = '/log-demo.mjs';
  const loader = (await import(loaderPath)) as {
    default: (options: object) => Promise<DemoModule>;
  };
  const module = await loader.default({});
  /** Sets the module's filter, as the shell does from `?log=`. */
  const configure = (spec: string) =>
    withText(module, spec, (pointer, length) =>
      module._botzin_log_configure(pointer, length)
    );

  console.log('@@ typescript');
  logFromTypeScript();
  console.log('@@ wasm debug');
  configure('debug');
  module._botzin_demo_run();
  console.log('@@ wasm warn');
  configure('warn');
  module._botzin_demo_run();
  console.log('@@ end');
  window.logDemo = { state: 'done' };
};

run().catch((error: unknown) => {
  window.logDemo = { error: String(error), state: 'failed' };
});
