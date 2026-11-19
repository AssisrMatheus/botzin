import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { equalAsF32 } from './compare.ts';
import { EncodeError, loadSnapshotWasm } from './snapshot-wasm.ts';
import {
  contentKeys,
  createSnapshotReader,
  readSnapshot,
  SnapshotError
} from './snapshot.ts';

// The wasm is built by `pnpm build` (`rust-gate build-wasm`); Turbo runs `build` before `test` in this package.
const WASM = new URL('../dist/botzin_snapshot.wasm', import.meta.url);
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** `rust-gate cargo` finds cargo in `$CARGO_HOME/bin` when it is not on PATH, on every OS. */
const RUST_GATE = join(ROOT, 'tooling/rust-gate/src/main.ts');
const FIXTURES = join(ROOT, 'packages/game-schema/fixtures');
const CONTENT_FILE = join(FIXTURES, 'content.mvp.json');
const SNAPSHOT_FILE = join(FIXTURES, 'snapshot.mvp.json');
const CONTENT_TEXT = readFileSync(CONTENT_FILE, 'utf8');
const SNAPSHOT_TEXT = readFileSync(SNAPSHOT_FILE, 'utf8');
const EXPECTED: unknown = JSON.parse(SNAPSHOT_TEXT);
const KEYS = contentKeys(JSON.parse(CONTENT_TEXT) as never);

/** Runs a command at the repository root and returns its stdout, failing loudly on a non-zero exit. */
const run = async (command: string[]) => {
  const child = Bun.spawn(command, {
    cwd: ROOT,
    stderr: 'pipe',
    stdout: 'pipe'
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text()
  ]);

  if (code !== 0) {
    throw new Error(
      `${command.join(' ')} exited ${String(code)}: ${stderr} ${stdout}`
    );
  }

  return stdout;
};

/** Bytes the native Rust writer produces for the fixture (`examples/encode.rs`). */
const nativeBytes = async (...flags: string[]) => {
  const directory = mkdtempSync(join(tmpdir(), 'botzin-snapshot-'));
  const out = join(directory, 'snapshot.bin');

  try {
    await run([
      process.execPath,
      RUST_GATE,
      'cargo',
      'run',
      '--quiet',
      '-p',
      'botzin-snapshot',
      '--example',
      'encode',
      '--',
      CONTENT_FILE,
      SNAPSHOT_FILE,
      out,
      ...flags
    ]);

    return new Uint8Array(readFileSync(out));
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};

/** Loads the module under test, failing the test with the error value on a bad module. */
const load = async () => {
  const api = await loadSnapshotWasm(await Bun.file(WASM).arrayBuffer());

  if (!('ok' in api)) {
    throw api;
  }

  return api;
};

/** Encodes the fixture inside WebAssembly, failing the test on an encode error. */
const wasmBytes = async (skipTail = false) => {
  const bytes = (await load()).encodeJson(CONTENT_TEXT, SNAPSHOT_TEXT, {
    skipTail
  });

  if (!(bytes instanceof Uint8Array)) {
    throw bytes;
  }

  return bytes;
};

describe('T-050 snapshot reader', () => {
  test('the comparator is not vacuous: it sees a changed f32 and a changed key', () => {
    const changed = structuredClone(EXPECTED) as {
      entities: { curr: { yaw: number } }[];
    };
    const [first] = changed.entities;

    if (first === undefined) {
      throw new Error('fixture has no entities');
    }

    first.curr.yaw += 0.001;

    expect(equalAsF32(EXPECTED, EXPECTED)).toBe(true);
    expect(equalAsF32(changed, EXPECTED)).toBe(false);
    expect(equalAsF32({ ...(EXPECTED as object), extra: 1 }, EXPECTED)).toBe(
      false
    );
  });

  // These two tests run `cargo run` for the native writer, which waits on cargo's build-directory lock while another
  // cargo job builds (closing run at 195b13d: both hit Bun's 5 s default), so they get a limit of their own.
  test('decodes the fixture from bytes the native Rust writer produced', async () => {
    const snapshot = readSnapshot(await nativeBytes(), KEYS);

    expect(snapshot).not.toBeInstanceOf(SnapshotError);
    expect(equalAsF32(snapshot, EXPECTED)).toBe(true);
  }, 120_000);

  test('decodes the fixture from bytes written inside WebAssembly', async () => {
    const snapshot = readSnapshot(await wasmBytes(), KEYS);

    expect(snapshot).not.toBeInstanceOf(SnapshotError);
    expect(equalAsF32(snapshot, EXPECTED)).toBe(true);
  });

  // Runs `cargo run` twice: the same build-lock wait as above.
  test('WebAssembly and native Rust write identical bytes', async () => {
    expect(await wasmBytes()).toEqual(await nativeBytes());
    expect(await wasmBytes(true)).toEqual(await nativeBytes('--skip-tail'));
  }, 120_000);

  test('v2 carries each bot’s mounted weapon and image state', async () => {
    const snapshot = readSnapshot(await wasmBytes(), KEYS);

    if (snapshot instanceof SnapshotError) {
      throw snapshot;
    }

    expect(
      snapshot.entities.map(
        ({ imageState, kind, mountedWeapon }) =>
          `${kind}:${String(mountedWeapon)}:${String(imageState)}`
      )
    ).toEqual([
      'bot:SingleCannon:reload',
      'bot:SingleCannon:ready',
      'projectile:null:null'
    ]);
  });

  test('v3 carries each bot’s remaining health and its maximum, 0 for a projectile', async () => {
    const snapshot = readSnapshot(await wasmBytes(), KEYS);

    if (snapshot instanceof SnapshotError) {
      throw snapshot;
    }

    expect(
      snapshot.entities.map(({ health, maxHealth }) => [health, maxHealth])
    ).toEqual([
      [60, 100],
      [100, 100],
      [0, 0]
    ]);
  });

  test('v4 carries each bot’s shape name from the name pool, empty for a projectile', async () => {
    const snapshot = readSnapshot(await wasmBytes(), KEYS);

    if (snapshot instanceof SnapshotError) {
      throw snapshot;
    }

    expect(snapshot.entities.map(({ name }) => name)).toEqual([
      'Player (1)',
      'Player.1 (1)',
      ''
    ]);
  });

  test('v5 carries each bot’s body action thread, null for a projectile', async () => {
    const snapshot = readSnapshot(await wasmBytes(), KEYS);

    if (snapshot instanceof SnapshotError) {
      throw snapshot;
    }

    expect(
      snapshot.entities.map(
        ({ bodyBlend, bodyPosition, bodySequence, bodyTimeScale }) => [
          bodySequence,
          bodyPosition,
          bodyTimeScale,
          bodyBlend
        ]
      )
    ).toEqual([
      [2, 0.25, 1, 0.5],
      [26, 0.75, 1, 1],
      [null, 0, 0, 1]
    ]);
  });

  test('a skipped tail repeats the previous snapshot’s HUD, events and cancellations', async () => {
    const reader = createSnapshotReader(KEYS);
    const skipped = await wasmBytes(true);

    expect(reader.read(skipped)).toBeInstanceOf(SnapshotError);
    expect(equalAsF32(reader.read(await wasmBytes()), EXPECTED)).toBe(true);
    expect(equalAsF32(reader.read(skipped), EXPECTED)).toBe(true);
  });

  test('rejects bytes that are not a v5 snapshot', async () => {
    const good = await wasmBytes();
    /** Applies one edit to a copy of the good bytes and reads the result. */
    const corrupt = (edit: (copy: Uint8Array) => void) => {
      const copy = good.slice();

      edit(copy);

      return readSnapshot(copy, KEYS);
    };

    expect(corrupt((bytes) => (bytes[0] = 0))).toBeInstanceOf(SnapshotError);
    expect(corrupt((bytes) => (bytes[4] = 1))).toBeInstanceOf(SnapshotError);
    expect(corrupt((bytes) => (bytes[4] = 3))).toBeInstanceOf(SnapshotError);
    // A name that points past the pool (the first record's `nameLength`, offset 64).
    expect(corrupt((bytes) => (bytes[48 + 68] = 200))).toBeInstanceOf(
      SnapshotError
    );
    expect(corrupt((bytes) => (bytes[48 + 5] = 9))).toBeInstanceOf(
      SnapshotError
    );
    expect(corrupt((bytes) => (bytes[48 + 10] = 200))).toBeInstanceOf(
      SnapshotError
    );
    expect(corrupt((bytes) => (bytes[48 + 11] = 100))).toBeInstanceOf(
      SnapshotError
    );
    expect(corrupt((bytes) => (bytes[48 + 8] = 200))).toBeInstanceOf(
      SnapshotError
    );
    expect(corrupt((bytes) => (bytes[good.length - 1] = 0xc1))).toBeInstanceOf(
      SnapshotError
    );

    for (const cut of [0, 10, 48, 48 + 100, good.length - 1]) {
      expect(readSnapshot(good.subarray(0, cut), KEYS)).toBeInstanceOf(
        SnapshotError
      );
    }
  });

  test('reads at any byte offset of a larger buffer', async () => {
    const good = await wasmBytes();
    const padded = new Uint8Array(good.length + 3);

    padded.set(good, 3);

    expect(equalAsF32(readSnapshot(padded.subarray(3), KEYS), EXPECTED)).toBe(
      true
    );
  });

  test('the Rust writer reports a bad document as an error code', async () => {
    const api = await load();

    expect(api.encodeJson(CONTENT_TEXT, '{}')).toEqual(new EncodeError(2));
    expect(
      api.encodeJson(
        CONTENT_TEXT,
        SNAPSHOT_TEXT.replace('"schemaVersion": 6', '"schemaVersion": 1')
      )
    ).toEqual(new EncodeError(3));
  });
});
