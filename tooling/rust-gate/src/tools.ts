import { runStep } from './run.ts';

/**
 * Cargo subcommands the gates need, pinned. `wasm-bindgen-cli` must match the `wasm-bindgen` version in
 * `Cargo.lock` exactly, or `wasm-bindgen-test-runner` refuses the test binary.
 */
export const PINNED_TOOLS = [
  { binary: 'cargo-deny', crate: 'cargo-deny', version: '0.20.2' },
  { binary: 'cargo-machete', crate: 'cargo-machete', version: '0.9.2' },
  {
    binary: 'wasm-bindgen-test-runner',
    crate: 'wasm-bindgen-cli',
    version: '0.2.130'
  }
] as const;

/** Reports the installed version line of one pinned tool, or why it could not be read. */
const installedVersion = (binary: string, cwd: string) => {
  const result = runStep({ args: ['--version'], command: binary }, cwd, {
    capture: true
  });

  return result.ok ? result.output.trim() : undefined;
};

/** Lists every pinned tool with whether the installed one matches its pin. */
export const inspectTools = (cwd: string) =>
  PINNED_TOOLS.map((tool) => {
    const found = installedVersion(tool.binary, cwd);

    return {
      ...tool,
      found: found ?? 'missing',
      ok: found?.includes(tool.version) ?? false
    };
  });

/** Installs every pinned tool that is missing or at another version, with `cargo install --locked`. */
export const installTools = (cwd: string) =>
  inspectTools(cwd).map((tool) => {
    if (tool.ok) {
      return { ...tool, action: 'kept' };
    }

    const result = runStep(
      {
        args: [
          'install',
          '--locked',
          '--force',
          `${tool.crate}@${tool.version}`
        ],
        command: 'cargo'
      },
      cwd,
      { capture: false }
    );

    return { ...tool, action: result.ok ? 'installed' : 'failed' };
  });
