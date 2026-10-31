/** Build the static library and link it with C++ using the pinned user-level emsdk. */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const sdk = process.env.EMSDK ?? join(homedir(), '.emsdk');
const cargo = join(
  process.env.CARGO_HOME ?? join(homedir(), '.cargo'),
  'bin',
  process.platform === 'win32' ? 'cargo.exe' : 'cargo'
);
const emcc = join(sdk, 'upstream', 'emscripten', 'emcc.py');
const env = { ...process.env, EMSDK: sdk };

/** Runs one command, propagating its exit status. */
const run = (command: string, args: string[]) => {
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' });
  if (result.error !== undefined || result.status !== 0) {
    throw new Error(
      `${command}: ${result.error?.message ?? String(result.status)}`
    );
  }
};

const python =
  process.env.EMSDK_PYTHON ??
  (process.platform === 'win32' ? 'python' : 'python3');
const version = spawnSync(python, [emcc, '--version'], {
  encoding: 'utf8',
  env
});
if (version.status !== 0 || !version.stdout.includes(' 6.0.13 ')) {
  throw new Error('emsdk 6.0.13 is required; check EMSDK and EMSDK_PYTHON');
}

mkdirSync(join(import.meta.dirname, 'dist'), { recursive: true });
run(cargo, [
  'build',
  '--release',
  '--lib',
  '--target',
  'wasm32-unknown-emscripten',
  '-p',
  'botzin-determinism-spike'
]);
run(python, [
  emcc,
  join(import.meta.dirname, 'src/step.cpp'),
  join(
    root,
    'target/wasm32-unknown-emscripten/release/libbotzin_determinism_spike.a'
  ),
  '-O2',
  // Torque's engine has no try/catch (checked in stock TGE 1.4); Rust panics abort via [profile.release].
  '-fno-exceptions',
  '-sMODULARIZE=1',
  '-sEXPORT_ES6=1',
  '-sENVIRONMENT=web',
  '-sASSERTIONS=1',
  '-sEXPORTED_FUNCTIONS=["_botzin_determinism_new","_botzin_determinism_step","_botzin_determinism_free"]',
  '-o',
  join(import.meta.dirname, 'dist/spike.mjs')
]);
