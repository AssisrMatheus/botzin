# Logging

> **Status:** Built (T-040). TypeScript logger `@botzin/log`, Rust logger `botzin-log-rs`, shared fixture
> `packages/log/fixtures/log.json`. The Torque `Con::*` hook-up is planned (it needs the engine port).

One line format for every runtime: the TypeScript shell (browser console, Node/Bun terminal), Rust tools, and the
WebAssembly module, where Rust and C++ both log through the Rust crate. The approach follows odinlite's logger
(`packages/shared/src/log.ts`: levels, `[scope]` titles, a scope filter, ANSI in terminals and `%c` CSS in browsers).
We copy no code. Odinlite lacks a timestamp, a defined data dump, redaction, and tests of its coloured output; this
spec adds them. Logs are local output. Messages that leave the process stay MessagePack (INV-NET-004).

## Levels

`debug` (0) < `info` (1) < `warn` (2) < `error` (3). Odinlite's `log` level is dropped (it was an alias of `info`).
A line is _enabled_ when the [filter](#filter-grammar) lets its level through for its scope.

## Line format

One record is exactly one line. A record has a timestamp (integer milliseconds since the Unix epoch, UTC), a level,
an optional scope, a title and zero or more data values.

```text
<timestamp> [<level>] [<scope>] <title> <data>...
```

- `timestamp`: `YYYY-MM-DDTHH:mm:ss.mmmZ` (ISO 8601, UTC, always milliseconds).
- `[<level>]`: `[debug]`, `[info]`, `[warn]`, `[error]`, lower case, no padding.
- `[<scope>]`: omitted when the record has no scope. A scope name is lower-cased and every character outside
  `[a-z0-9_.-]` becomes `_` (so it can never carry a format specifier). Child scopes join with `.` (`net.rtc`).
- `<title>`: omitted when empty. A title and each top-level string value pass through [redaction](#redaction) and
  then control-character escaping: `\n`, `\r`, `\t` become the two characters `\n`, `\r`, `\t`; any other C0 control
  or DEL becomes `\u00xx` (lower-case hex, four digits). The result never contains a line break or an escape byte.
- Data values follow the title, each preceded by one space, rendered by the [dump](#data-dump).

Example (none mode): `2026-10-30T12:34:56.789Z [info] [net.rtc] peer joined {id: "ab12", rtt: 12.5}`

## Data dump

Each value renders on one line. A top-level string renders raw (redacted, control characters escaped, no quotes);
everything else renders as follows.

| Value                 | Output                                                                                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| null / undefined      | `null` / `undefined` (TS only)                                                                                                                               |
| boolean               | `true`, `false`                                                                                                                                              |
| integer, bigint       | decimal digits                                                                                                                                               |
| finite float          | `0` for `-0`; shortest round-trip decimal; exponent form `1.5e-7`, `1e21` (no `+`) when `abs >= 1e21` or `0 < abs < 1e-6`                                    |
| NaN, +/-infinity      | `NaN`, `Infinity`, `-Infinity`                                                                                                                               |
| nested string         | `"` + redacted text with `\"` `\\` `\n` `\r` `\t` and `\u00xx` escapes + `"`; other text unchanged                                                           |
| bytes (`Uint8Array`)  | `bytes(N)`, never the content                                                                                                                                |
| list                  | `[a, b, c]`, `[]` when empty                                                                                                                                 |
| map / plain object    | `{key: value, ...}`, `{}` when empty; keys sorted by Unicode code point; a key matching `[A-Za-z_][A-Za-z0-9_.-]*` prints bare, any other as a quoted string |
| container at depth 4  | `[…]` for a list, `{…}` for a map (the top-level value is depth 0)                                                                                           |
| `Error` (TS)          | `{message: "...", name: "TypeError"}`; no stack                                                                                                              |
| `Date` (TS)           | quoted ISO string                                                                                                                                            |
| cycle (TS)            | `[Circular]`                                                                                                                                                 |
| function, symbol (TS) | `[Function]`, `[Symbol]`                                                                                                                                     |

The two implementations must agree on everything in the fixture; values the Rust type `Value` cannot hold (undefined,
Date, Error, cycles) are TypeScript-only and are tested there.

## Redaction

Applied before escaping, to the title and to every string value, and to map values by key (INV-NET-003: the room
secret never reaches a log).

1. **Sensitive keys.** A map key is sensitive when, lower-cased with `_`, `-` and `.` removed, it contains any of
   `password`, `passwd`, `passphrase`, `secret`, `token`, `apikey`, `authorization`, `cookie`, `credential`,
   `privatekey`. Its value (any type, any depth) prints as `[redacted]`. False positives (`tokenCount`) are accepted.
2. **Fragments.** In a string, a `#` followed by a run of characters that are not space, tab, CR, LF or `#`, and
   that contains `=`, becomes `#[redacted]` (the room URL carries its secret in `#r=...&s=...`).
3. **Key/value text.** In a string, each `=` whose preceding key characters (`[A-Za-z0-9_-]`) form a sensitive key
   (rule 1) has the value after it replaced by `[redacted]`. The value ends at space, tab, CR, LF, `&`, `;`, `,`,
   `"`, `'` or `#`.

Callers still must not pass secrets on purpose; redaction is the safety net.

## Colour

Colours apply to the head only (timestamp, level, scope). Title and data are uncoloured. Three modes:

| Mode   | Where                                         | Output of `render`                                                               |
| ------ | --------------------------------------------- | -------------------------------------------------------------------------------- |
| `none` | pipes, files, `NO_COLOR`, tests               | the plain line                                                                   |
| `ansi` | a terminal (stderr is a TTY)                  | the plain line with ANSI escapes around each head piece                          |
| `css`  | browser console, and WebAssembly in a browser | a `%c` format string plus style arguments, for `console[level](format, ...args)` |

Head pieces, in order: timestamp, `[level]`, `[scope]`. Each is wrapped; pieces and the tail are joined by one space.

- `ansi`: `<start><text>\x1b[0m`. Timestamp start `\x1b[2m`. Level badge start: debug `\x1b[1;97;48;5;93m`, info
  `\x1b[1;97;44m`, warn `\x1b[1;30;43m`, error `\x1b[1;97;41m`. Scope start `\x1b[1;38;5;<n>m` with the palette below.
- `css`: format = each piece as `%c<text>%c`, joined by spaces, then ` %s` when the tail (title and data, joined by
  spaces) is not empty. Args = for each piece its style then the empty string `''` (reset), then the tail text. The
  tail is an argument, never part of the format, so `%` in user text is harmless.
  Timestamp style `color: #6b7280`. Level style `background-color: <hex>; color: <text>; padding: 2px 4px; border-radius: 2px`
  with debug `#8e4ec6`, info `#3b82f6`, warn `#e0a530`, error `#e5484d`; text `white`, except warn `#111827`. Scope
  style `color: <hex>; font-weight: bold`.
- Scope palette, picked by FNV-1a 32-bit (offset `0x811c9dc5`, prime `0x01000193`) over the UTF-8 bytes of the
  scope's first segment (before the first `.`), index = hash modulo 7: 0 cyan (`45`, `#3fb0d8`), 1 green (`41`,
  `#30a46c`), 2 magenta (`169`, `#d6409f`), 3 orange (`208`, `#f76b15`), 4 pink (`205`, `#ec4899`), 5 teal (`37`,
  `#12a594`), 6 lime (`154`, `#bdee63`). `net` and `net.rtc` therefore share a colour.
- Console method by level: debug, info, warn and error use the console method of the same name in a browser, and
  stderr in a terminal or Rust tool.

## Filter grammar

A comma-separated spec; tokens are trimmed and lower-cased; empty tokens and unknown tokens are ignored.

| Token                         | Meaning                                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ |
| `debug` `info` `warn` `error` | global floor: this level and above, for every scope and for unscoped records. Several: the lowest wins |
| `*`                           | everything (same as `debug`)                                                                           |
| `name`                        | scope `name` and its dot-children at every level (`net` covers `net.rtc`, not `network`)               |
| `name:level`                  | scope `name` and children at `level` and above                                                         |

With no level token the floor is `error`, so a spec that only names scopes still shows errors everywhere. The default
spec is `error`. A record is enabled when its level reaches the floor, or a `name` token matches its scope and its level
reaches that token's level. Examples: `warn` (warn and error); `error,net` (net at all levels, others error);
`warn,net.rtc:debug,physics:info`.

## Configuration

One variable name everywhere, `BOTZIN_LOG`, holding the filter spec.

| Runtime                     | Source, first match wins                                                       | Colour mode                                                              |
| --------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| Browser (TypeScript)        | `?log=<spec>` in the page URL, then `localStorage['botzin.log']`, else `error` | `css`                                                                    |
| Node / Bun (TypeScript)     | `process.env.BOTZIN_LOG`, else `error`                                         | `ansi` when stderr is a TTY and `NO_COLOR` is unset, else `none`         |
| Rust, native                | `BOTZIN_LOG`, else `error`; `botzin_log::configure(spec)` overrides            | same rule as Node                                                        |
| Rust and C++ in WebAssembly | the shell calls `botzin_log_configure(ptr, len)` with the browser's spec       | `css` by default; `botzin_log_set_color_mode(0\|1\|2)` for none/ansi/css |

## Rust crate and C ABI

`botzin-log-rs` (library `botzin_log`) renders with the same rules, with no dependency. Its API: `Level`, `Value`,
`Record`, `render(&Record, ColorMode) -> Rendered { format, args }`, `Filter`, a `Logger` (filter, colour mode and a
`Sink`; used directly in tests), and the process-wide functions in `botzin_log::logger`: `debug`, `info`, `warn`,
`error` (`scope, title, &[Value]`), `log`, `log_at`, `configure`, `set_color_mode`, `set_sink`. The process-wide
logger starts from `BOTZIN_LOG`. A simulation crate passes its own timestamp (`log_at`); it never reads a wall clock
for state. On `wasm32-unknown-unknown` with no host the timestamp
is `0` and the sink is stderr, which does nothing; tests call `render` directly.

On `wasm32-unknown-emscripten` the default sink calls the host import `botzin_log_host(level, format_ptr, format_len,
args_ptr, args_len)` (args joined by `\x1f`, which user text cannot contain). `packages/log-rs/host/log-host.js` is
the Emscripten `--js-library` that implements it with `console[level](format, ...args)`. C++ links the same module
and calls the exported C ABI (all names `botzin_log_*`, pointer plus length strings, levels as `0..3`):

| Export                                                                | Does                               |
| --------------------------------------------------------------------- | ---------------------------------- |
| `botzin_log_configure(spec_ptr, spec_len) -> i32`                     | sets the filter                    |
| `botzin_log_set_color_mode(mode) -> i32`                              | 0 none, 1 ansi, 2 css              |
| `botzin_log_enabled(level, scope_ptr, scope_len) -> i32`              | 1 when the record would be written |
| `botzin_log_write(level, scope_ptr, scope_len, title_ptr, title_len)` | writes one record, current time    |

`packages/log-rs/include/botzin_log.h` wraps these for C++. Torque's `Con::printf`, `Con::warnf` and `Con::errorf`
will call it as `info`, `warn` and `error` with scope `torque.console` once the engine is ported (planned).

## Tests

- `packages/log/fixtures/log.json`: records with the expected `none`, `ansi` and `css` output, and filter cases. Both
  `@botzin/log` (`bun test`) and `botzin-log-rs` (`cargo test`, native and WebAssembly) run it byte for byte.
- `packages/log-wasm-demo`: a Rust + C++ Emscripten module; `pnpm --filter @botzin/log-wasm-demo test:e2e` opens it
  under agent-browser (INV-PLATFORM-006), reads Chrome's console (`agent-browser console --json` returns each call's
  format and style arguments) and checks the lines against the TypeScript logger. Code behind `cfg(target_os =
"emscripten")` (`HostSink`) is not covered by `rust-gate`, which checks the host and `wasm32-unknown-unknown`; the demo's
  build and e2e cover it, and `cargo clippy --target wasm32-unknown-emscripten` passes on it.

## Using it

- TypeScript: `import { logger } from '@botzin/log/logger'`, `const log = logger.scope('net.rtc')`,
  `log.info('peer joined', { id })`. Example: `packages/transport/src/trystero.ts`.
- Rust: `botzin_log::logger::info("scope", "title", &[Value::from(1)])`. Example: `tooling/cite-check` (`BOTZIN_LOG=info`
  shows its progress on stderr).
- Never `console.log`, `println!` or `eprintln!` for diagnostics in new code (`clippy::print_stdout` already denies the
  Rust forms). A tool's own report output stays plain.

## Covers

- `packages/log/src/` the TypeScript logger
- `packages/log-rs/src/` the Rust logger
- `packages/log-rs/host/log-host.js` the WebAssembly host side
- `packages/log-rs/include/botzin_log.h` the C++ header
