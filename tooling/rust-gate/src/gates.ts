import { fileURLToPath } from 'node:url';

import { type Step } from './run.ts';

/** This CLI, run again by the gates for checks written in TypeScript (`licences`). */
const SELF: Step = {
  args: [fileURLToPath(new URL('main.ts', import.meta.url)), 'licences'],
  command: process.execPath
};

/** The WebAssembly target every crate is checked and tested on, besides the host (ADR 0007). */
export const WASM_TARGET = 'wasm32-unknown-unknown';

const LOCKED = '--locked';

/** Clippy over every target, with warnings as errors, for one compilation target or the host. */
const clippy = (target?: string): Step => ({
  args: [
    'clippy',
    '--all-targets',
    LOCKED,
    ...(target === undefined ? [] : ['--target', target]),
    '--',
    '-D',
    'warnings'
  ],
  command: 'cargo'
});

/** `cargo check` over every target, for one compilation target or the host. */
const check = (target?: string): Step => ({
  args: [
    'check',
    '--all-targets',
    LOCKED,
    ...(target === undefined ? [] : ['--target', target])
  ],
  command: 'cargo'
});

/**
 * The Rust half of each root command, run from a crate directory. Package scripts call these by name
 * (`rust-gate lint`), so every crate runs the same gates and the negative checks run exactly these steps.
 */
export const GATES = {
  /** rustfmt with the root `rustfmt.toml`, over every crate in the Cargo workspace. */
  format: [{ args: ['fmt', '--all'], command: 'cargo' }],
  /** rustfmt in check mode: a misformatted file fails. */
  'format-check': [{ args: ['fmt', '--all', '--check'], command: 'cargo' }],
  /**
   * Unused dependencies; every dependency declares a licence (any licence is allowed); advisories, bans and
   * sources; then clippy on the host and on WebAssembly.
   */
  lint: [
    { args: ['machete'], command: 'cargo' },
    SELF,
    {
      args: [
        'deny',
        '--log-level',
        'error',
        'check',
        'advisories',
        'bans',
        'sources'
      ],
      command: 'cargo'
    },
    clippy(),
    clippy(WASM_TARGET)
  ],
  /** Native tests, then the same tests compiled to WebAssembly and run by `wasm-bindgen-test-runner` in Node. */
  test: [
    { args: ['test', LOCKED], command: 'cargo' },
    {
      args: ['test', LOCKED, '--target', WASM_TARGET],
      command: 'cargo',
      env: {
        CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUNNER: 'wasm-bindgen-test-runner'
      }
    }
  ],
  /** Type and borrow checking on both targets, then rustdoc with every rustdoc warning denied. */
  typecheck: [
    check(),
    check(WASM_TARGET),
    {
      args: ['doc', '--no-deps', '--document-private-items', LOCKED],
      command: 'cargo',
      env: { RUSTDOCFLAGS: '-D warnings' }
    }
  ]
} as const satisfies Record<string, readonly Step[]>;

/** A gate name a package script may pass. */
export type GateName = keyof typeof GATES;

/** Narrows a command-line word to a gate name. */
export const isGateName = (value: string): value is GateName =>
  Object.hasOwn(GATES, value);
