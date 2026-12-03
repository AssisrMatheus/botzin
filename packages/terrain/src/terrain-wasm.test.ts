import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadTerrainWasm,
  type TerrainData,
  type TerrainLod,
  TerrainParseError
} from './terrain-wasm.ts';

// Built by `pnpm build` (`rust-gate build-wasm`); Turbo runs `build` before `test` in this package.
const WASM = new URL('../dist/botzin_terrain.wasm', import.meta.url);
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** `rust-gate cargo` finds cargo in `$CARGO_HOME/bin` when it is not on PATH, on every OS. */
const RUST_GATE = join(ROOT, 'tooling/rust-gate/src/main.ts');
const MISSIONS = `${ROOT}work/assets/data/missions`;
const CELLS = 256 * 256;
/** Original game files are not redistributable, so their tests run only where they were extracted (spec: docs/architecture/reverse-engineering.md#safety). */
const hasAssets = existsSync(MISSIONS);

/** FNV-1a, 32 bit: the same function as `examples/digest.rs`. */
const fnv1a = (bytes: Uint8Array) => {
  let hash = 0x81_1c_9d_c5;

  for (const byte of bytes) {
    hash = Math.imul(hash ^ byte, 0x01_00_01_93) >>> 0;
  }

  return hash;
};

/** Loads the module under test, failing the test with the error value on a bad module. */
const load = async () => {
  const api = await loadTerrainWasm(await Bun.file(WASM).arrayBuffer());

  if (!('ok' in api)) {
    throw api;
  }

  return api;
};

/** Runs a command and returns its stdout, failing loudly on a non-zero exit. */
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

/** Builds a valid v3 file with a recognisable height and flag pattern and two materials. */
const fixture = () => {
  const heights = new Uint16Array(CELLS).map((_, index) => index % 4096);
  const names = ['a/b', 'c'];
  const header = [3];
  const nameBytes = names.flatMap((name) => [
    name.length,
    ...new TextEncoder().encode(name)
  ]);
  const bytes = [
    ...header,
    ...new Uint8Array(heights.buffer),
    ...new Uint8Array(CELLS).fill(0x81),
    ...nameBytes,
    ...new Array<number>(6).fill(0),
    ...new Uint8Array(CELLS).fill(255),
    ...new Uint8Array(CELLS).fill(7),
    ...new Array<number>(8).fill(0)
  ];

  return { bytes: new Uint8Array(bytes), heights, names };
};

describe('loadTerrainWasm', () => {
  test('reads a synthetic file through the Rust exports', async () => {
    const { loadTerrain } = await load();
    const { bytes, heights, names } = fixture();
    const terrain = loadTerrain(bytes);

    expect(terrain).not.toBeInstanceOf(Error);

    const data = terrain as TerrainData;

    expect(data.materials).toEqual(names);
    expect(data.heights).toEqual(heights);
    expect(data.heightMin).toBe(0);
    expect(data.heightMax).toBe(4095);
    expect(data.flags.every((flag) => flag === 0x81)).toBe(true);
    expect(data.alphaMaps.map((map) => map[0])).toEqual([255, 7]);
  });

  test('builds the level-of-detail triangles through the Rust exports (T-112)', async () => {
    const { loadTerrain } = await load();
    const { bytes } = fixture();
    const data = loadTerrain(bytes) as TerrainData;
    const lod = data.createLod?.(8);

    expect(lod).toBeDefined();
    expect(lod).not.toBeInstanceOf(Error);

    const state = lod as TerrainLod;

    // dglProjectRadius(1, 1) = 512 for 1024 pixels at 90 degrees: the pixel error is 4 / 512.
    expect(state.pixelError(4, 512)).toBeCloseTo(1 / 128, 9);

    const frame = state.update(1024, 1024, 100_000, state.pixelError(4, 512));
    const positions = new Float32Array(state.capacity.vertices * 3);
    const uvs = new Float32Array(state.capacity.vertices * 2);
    const normals = new Float32Array(state.capacity.vertices * 3);
    const indices = new Uint32Array(state.capacity.indices);

    state.copyTo(positions, uvs, normals, indices);
    expect(frame.vertexCount).toBeGreaterThan(0);
    expect(frame.vertexCount).toBeLessThanOrEqual(state.capacity.vertices);
    expect(frame.indexCount % 3).toBe(0);
    // Every index names a vertex of the frame.
    expect(
      indices.subarray(0, frame.indexCount).every((i) => i < frame.vertexCount)
    ).toBe(true);
    // The first vertex is the first chunk's top-left corner, (0, height, -4 squares).
    expect([positions[0], positions[2]]).toEqual([0, -32]);
    state.dispose();
  });

  test('updateBlock gives the arrays of update for the same camera, in the same bits (T-340)', async () => {
    const { loadTerrain } = await load();
    const { bytes } = fixture();
    const data = loadTerrain(bytes) as TerrainData;
    const byValue = data.createLod?.(8) as TerrainLod;
    const byBlock = data.createLod?.(8) as TerrainLod;
    /** Copies the first `count` vertices and indices a LOD state holds, for comparing two paths. */
    const take = (state: TerrainLod, count: number) => {
      const positions = new Float32Array(state.capacity.vertices * 3);
      const uvs = new Float32Array(state.capacity.vertices * 2);
      const normals = new Float32Array(state.capacity.vertices * 3);
      const indices = new Uint32Array(state.capacity.indices);

      state.copyTo(positions, uvs, normals, indices);

      return {
        indices: indices.slice(0, count),
        positions: positions.slice(0, 30),
        uvs: uvs.slice(0, 20)
      };
    };

    for (const [x, y, z, world] of [
      [1024, 1024, 100_000, 512],
      [37.25, 910.5, 220.125, 640.5],
      [-12.5, 4.75, 9.5, 300]
    ] as const) {
      const a = byValue.update(x, y, z, byValue.pixelError(4, world));
      const b = byBlock.updateBlock({
        screenError: 4,
        worldToScreen: world,
        x,
        y,
        z
      });

      expect(b.vertexCount).toBe(a.vertexCount);
      expect(b.indexCount).toBe(a.indexCount);
      expect(take(byBlock, b.indexCount)).toEqual(take(byValue, a.indexCount));
    }

    byValue.dispose();
    byBlock.dispose();
  });

  test('returns the parser error as a value', async () => {
    const { loadTerrain } = await load();
    const { bytes } = fixture();
    const truncated = loadTerrain(bytes.subarray(0, bytes.length - 1));
    const trailing = loadTerrain(new Uint8Array([...bytes, 0]));
    const version = loadTerrain(new Uint8Array([2, ...bytes.subarray(1)]));

    expect(truncated).toBeInstanceOf(TerrainParseError);
    expect((truncated as TerrainParseError).reason).toBe(1);
    expect((version as TerrainParseError).reason).toBe(2);
    expect((trailing as TerrainParseError).reason).toBe(4);
  });

  test('returns an error value for a module without the exports', async () => {
    // The smallest valid module: magic and version, no exports.
    const empty = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00
    ]);
    const api = await loadTerrainWasm(empty);

    expect(api).toBeInstanceOf(Error);
    expect('ok' in api).toBe(false);
  });
});

describe.skipIf(!hasAssets)('all nine original .ter files', () => {
  const files = hasAssets
    ? readdirSync(MISSIONS)
        .filter((name) => name.toLowerCase().endsWith('.ter'))
        .toSorted()
    : [];

  test('there are nine', () => {
    expect(files.length).toBe(9);
  });

  // Nine original .ter files through the WebAssembly decoder: 0.4 s alone, over Bun's 5 s default when the closing
  // suites share the machine (closing run at 324310e), so it gets a limit of its own.
  test('WebAssembly output equals the native digest', async () => {
    const { loadTerrain } = await load();
    const paths = files.map((name) => `work/assets/data/missions/${name}`);
    const native = (
      await run([
        process.execPath,
        RUST_GATE,
        'cargo',
        'run',
        '--quiet',
        '--offline',
        '-p',
        'botzin-terrain',
        '--example',
        'digest',
        '--',
        ...paths
      ])
    )
      .trim()
      .split('\n');

    expect(native.length).toBe(paths.length);

    for (const [index, path] of paths.entries()) {
      const [
        ,
        low = '',
        high = '',
        names = '',
        heights = '',
        flags = '',
        alphas = ''
      ] = (native[index] ?? '').split('\t');
      const terrain = loadTerrain(
        new Uint8Array(await Bun.file(`${ROOT}${path}`).arrayBuffer())
      );

      if (terrain instanceof Error) {
        throw terrain;
      }

      expect({
        alphas: terrain.alphaMaps.map((map) => String(fnv1a(map))).join(','),
        flags: String(fnv1a(terrain.flags)),
        heights: String(fnv1a(new Uint8Array(terrain.heights.buffer))),
        high: String(terrain.heightMax),
        low: String(terrain.heightMin),
        names: terrain.materials.join(',')
      }).toEqual({ alphas, flags, heights, high, low, names });
    }
  }, 30_000);

  test('range and materials equal what @botzin/asset-headers prints', async () => {
    const { loadTerrain } = await load();

    for (const name of files) {
      const path = `work/assets/data/missions/${name}`;
      const report = await run([
        'bun',
        'tooling/asset-headers/src/main.ts',
        'file',
        `${ROOT}${path}`
      ]);
      const terrain = loadTerrain(
        new Uint8Array(await Bun.file(`${ROOT}${path}`).arrayBuffer())
      );

      if (terrain instanceof Error) {
        throw terrain;
      }

      expect(report).toContain(
        `| heightRange | ${String(terrain.heightMin)}..${String(terrain.heightMax)} |`
      );
      expect(report).toContain(
        `| materials | ${terrain.materials.join(',')} |`
      );
    }
  });
});
