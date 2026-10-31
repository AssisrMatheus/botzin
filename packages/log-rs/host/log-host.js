// Emscripten JS library (`--js-library`) that implements the `botzin_log_host` import of botzin-log-rs: the
// browser-console sink for Rust and C++ in one WebAssembly module (docs/architecture/logging.md).
// The Rust side renders the record in `css` mode; this only forwards it: `console[level](format, ...args)`.
addToLibrary({
  botzin_log_host__deps: ['$UTF8ToString'],
  botzin_log_host__sig: 'viiiii',
  botzin_log_host: (level, formatPtr, formatLength, argsPtr, argsLength) => {
    const methods = ['debug', 'info', 'warn', 'error'];
    const format = UTF8ToString(formatPtr, formatLength);
    const args =
      argsLength === 0 ? [] : UTF8ToString(argsPtr, argsLength).split('\x1f');
    console[methods[level] ?? 'log'](format, ...args);
  }
});
