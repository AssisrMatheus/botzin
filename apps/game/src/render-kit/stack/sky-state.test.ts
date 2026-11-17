import { describe, expect, test } from 'bun:test';

import { WORLD_1_SKY } from '../../renderer/world-environment.ts';
import {
  BAN_VERTEX_CAPACITY,
  skyBanMesh,
  skyBanMeshInto,
  skyBans,
  skyBox,
  skyFaces
} from './sky-state.ts';

const params = {
  fogVolumes: WORLD_1_SKY.fogVolumes,
  visibleDistance: WORLD_1_SKY.visibleDistance * WORLD_1_SKY.visibleDistanceMod
};

describe('sky box', () => {
  test('radius is 0.95 of the visible distance and corners are radius over root three (sky.cc:1170)', () => {
    const box = skyBox(500);

    expect(box.radius).toBeCloseTo(475, 6);
    expect(box.half).toBeCloseTo(475 / Math.sqrt(3), 6);
    expect(box.sphereHeight).toBeCloseTo(box.half / Math.SQRT2, 6);
  });

  test('five faces of two triangles each, texture coordinates inside the clamp border', () => {
    const { half } = skyBox(500);
    const faces = skyFaces(half, 256);

    expect(faces.positions.length / 3).toBe(30);
    expect(new Set(faces.faces)).toEqual(new Set([0, 1, 2, 3, 4]));
    expect(Math.min(...faces.uvs)).toBeCloseTo(0.5 / 256, 6);
    // The bottom of a side runs to 2 half / floor(2 half), a hair past one.
    expect(Math.max(...faces.uvs)).toBeCloseTo(
      (2 * half) / Math.floor(2 * half),
      6
    );
  });

  test('side 0 spans P0 to P1 on the y = -half wall and the top lies at z = half', () => {
    const { half } = skyBox(500);
    const { positions, uvs } = skyFaces(half, 256);

    // First vertex of side 0 is P[0] = (-half, -half, half) with texture coordinate (lo, lo).
    expect([...positions.slice(0, 3)]).toEqual([
      Math.fround(-half),
      Math.fround(-half),
      Math.fround(half)
    ]);
    expect(uvs[0]).toBeCloseTo(0.5 / 256, 6);
    // The top face (vertices 24..29) is flat at z = half.
    for (let index = 24; index < 30; index += 1) {
      expect(positions[index * 3 + 2]).toBeCloseTo(half, 4);
    }
  });
});

describe('sky bans (Sky::render and calcAlphas_Heights)', () => {
  test('a camera above the fog line gets the default bans: 0 to 60, both alphas 0', () => {
    const bans = skyBans(params, 80);

    expect(bans).toMatchObject({
      alphaLower: 0,
      alphaUpper: 0,
      drawBans: true,
      drawBox: true,
      lower: 0,
      upper: 60
    });
    expect(bans.depthInFog).toBe(-9);
  });

  test('a camera inside the fog volume: the volume percentage is 0, so both heights collapse to 0 and 60', () => {
    // camera z 60, fog line 71: depthInFog 11. visDis = 500 (percentage 0). lower = half * 11 / sqrt(500^2 - 11^2).
    const { half, sphereHeight } = skyBox(500);
    const bans = skyBans(params, 60);
    const lowerRaw = (half * 11) / Math.sqrt(500 * 500 - 11 * 11);

    expect(bans.depthInFog).toBe(11);
    expect(bans.alphaLower).toBeCloseTo(lowerRaw / sphereHeight, 9);
    expect(bans.alphaUpper).toBe(0);
    expect(bans.lower).toBe(0);
    expect(bans.upper).toBe(60);
    expect(bans.drawBox).toBe(true);
  });

  test('with the volume at full strength the lower ban rises with depth and the sky box stays drawn', () => {
    const full = {
      ...params,
      fogVolumes: [{ ...WORLD_1_SKY.fogVolumes[0], percentage: 1 }]
    };
    const bans = skyBans(full, 60);

    expect(bans.lower).toBeGreaterThan(0);
    expect(bans.upper).toBeGreaterThanOrEqual(60);
    expect(bans.drawBox).toBe(true);
  });

  test('ban triangles fit the preallocated buffers and carry one alpha per vertex', () => {
    for (const z of [80, 60, 20, -40]) {
      const bans = skyBans(params, z);
      const mesh = skyBanMesh(params, bans);

      expect(mesh.positions.length / 3).toBe(mesh.alphas.length);
      expect(mesh.alphas.length).toBeLessThanOrEqual(BAN_VERTEX_CAPACITY);
      expect(mesh.alphas.every((alpha) => alpha >= 0 && alpha <= 1)).toBe(true);
    }
  });

  test('default ban ring: lower ring at height 0 is opaque, upper ring at 60 fades to alpha 0', () => {
    const mesh = skyBanMesh(params, skyBans(params, 80));
    const heights = new Map<number, number>();

    for (let index = 0; index < mesh.alphas.length; index += 1) {
      heights.set(mesh.positions[index * 3 + 2] ?? 0, mesh.alphas[index] ?? 0);
    }

    expect(heights.get(0)).toBe(1);
    expect(heights.get(60)).toBe(0);
  });

  test('skyBanMeshInto writes the same triangles as skyBanMesh, in three.js axes', () => {
    for (const z of [80, 60, 20, -40]) {
      const bans = skyBans(params, z);
      const mesh = skyBanMesh(params, bans);
      const positions = new Float32Array(BAN_VERTEX_CAPACITY * 3);
      const alphas = new Float32Array(BAN_VERTEX_CAPACITY);
      const count = skyBanMeshInto(params, bans, positions, alphas);

      expect(count).toBe(mesh.alphas.length);

      for (let index = 0; index < count; index += 1) {
        expect(positions[index * 3]).toBe(
          Math.fround(mesh.positions[index * 3] ?? 0)
        );
        expect(positions[index * 3 + 1]).toBe(
          Math.fround(mesh.positions[index * 3 + 2] ?? 0)
        );
        expect(positions[index * 3 + 2]).toBe(
          Math.fround(-(mesh.positions[index * 3 + 1] ?? 0))
        );
        expect(alphas[index]).toBe(Math.fround(mesh.alphas[index] ?? 0));
      }
    }
  });
});
