// The `resolve` feature scene (T-456): the anti-aliasing worst cases against the sky. Thin dark wires and poles (sub-pixel
// at the far pose), bars at shallow angles (stair-stepped edges), a lattice, and two alpha-tested grilles (hard cut-outs
// MSAA does not smooth). Unlit, so every lighting level draws them alike and the contrast is the AA's alone. A pan lever
// (`resolveScene.panDegreesPerSecond`) turns the camera slowly about the vertical for the temporal family's motion; 0
// (the default) keeps the frame still for the edge measure. Scene axes are y up; poses are Torque axes (z up).
// spec: docs/specs/game/scenes/validation.md#feature-scenes
import { defineLevers } from '@botzin/levers/schema';
import { float, length, step, uv } from 'three/tsl';
import {
  BoxGeometry,
  CylinderGeometry,
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector3
} from 'three/webgpu';

import type { FeatureDefinition } from './registry.ts';

import { poseText } from '../poses.ts';

/** The lever group: the camera pan. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const resolveSceneLevers = defineLevers(
  'resolveScene',
  {
    panDegreesPerSecond: {
      apply: 'live',
      cite: 'T-456: a slow camera pan about the vertical for the temporal resolve (0 = a still frame for the edge measure)',
      number: [0, -20, 20, 0.5]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/scenes/match/validation/features/resolve.ts'
  }
);

/** The vertical axis the pan turns about. */
const UP = new Vector3(0, 1, 0);

/** The scene. */
// spec: docs/specs/game/scenes/validation.md#feature-scenes
export const feature: FeatureDefinition = {
  /** Adds the wires, bars, lattice and grilles; their geometry and materials are released with the scene. */
  build: ({ camera, disposer, levers, scene }) => {
    const dark = new MeshBasicNodeMaterial({ color: 0x101010 });
    const light = new MeshBasicNodeMaterial({ color: 0xf2f2f2 });
    const grille = new MeshBasicNodeMaterial({
      color: 0x182018,
      side: DoubleSide
    });
    // A grid of round holes: the cut-out is an alpha test, so its edge is one sample per pixel whatever the MSAA.
    const cell = uv().mul(14).fract().sub(0.5);

    grille.opacityNode = float(step(0.3, length(cell)));
    grille.alphaTest = 0.5;

    const wire = new CylinderGeometry(1, 1, 1, 8);
    const box = new BoxGeometry(1, 1, 1);
    const plane = new PlaneGeometry(1, 1);
    const meshes: Mesh[] = [];
    /** Adds one mesh at a position, rotation (z, radians) and scale. */
    const add = (
      geometry: BoxGeometry | CylinderGeometry | PlaneGeometry,
      material: MeshBasicNodeMaterial,
      [x, y, z]: readonly [number, number, number],
      [sx, sy, sz]: readonly [number, number, number],
      roll = 0
    ) => {
      const mesh = new Mesh(geometry, material);

      mesh.position.set(x, y, z);
      mesh.scale.set(sx, sy, sz);
      mesh.rotation.z = roll;
      mesh.name = `resolve: ${String(meshes.length)}`;
      meshes.push(mesh);
      scene.add(mesh);
    };

    // Two poles and twelve wires between them, 1 to 6 cm thick: at the far pose the thinnest are below a pixel.
    add(box, dark, [-11, 5, 0], [0.25, 10, 0.25]);
    add(box, dark, [11, 5, 0], [0.25, 10, 0.25]);
    for (let index = 0; index < 12; index += 1) {
      const radius = 0.005 + 0.005 * (index % 6);

      add(
        wire,
        dark,
        [0, 4 + index * 0.45, 0],
        [radius, 22, radius],
        Math.PI / 2 + 0.01 * index
      );
    }

    // Bars from 2 to 30 degrees off the horizontal: the classic staircase edges.
    for (let index = 0; index < 8; index += 1) {
      add(
        box,
        dark,
        [-6 + index * 1.7, 1.5, 1],
        [0.06, 4, 0.06],
        (Math.PI / 180) * (2 + index * 4) + Math.PI / 2
      );
    }

    // A lattice of light bars on the dark grille's left, for bright-on-dark edges too.
    for (let index = 0; index < 9; index += 1) {
      add(box, light, [-9 + index * 0.5, 11.5, -1], [0.04, 3, 0.04]);
      add(box, light, [-7, 10 + index * 0.35, -1], [4.5, 0.04, 0.04]);
    }

    // The alpha-tested grilles: one square to the view, one turned 45 degrees about the vertical.
    add(plane, grille, [4, 11.5, -1], [5, 3, 1]);
    const turned = meshes.length;

    add(plane, grille, [8.5, 7, -2], [4, 4, 1]);
    meshes[turned]?.rotateY(Math.PI / 4);

    let pan = 0;
    let lastSeconds = Number.NaN;
    const unbind = levers?.bind(resolveSceneLevers, {
      panDegreesPerSecond: {
        /** The pan rate now. */
        read: () => pan,
        /** Sets the pan rate. */
        write: (value: unknown) => {
          pan = Number(value);
        }
      }
    });

    disposer.add(() => {
      unbind?.();
      for (const mesh of meshes) mesh.removeFromParent();
      wire.dispose();
      box.dispose();
      plane.dispose();
      dark.dispose();
      light.dispose();
      grille.dispose();
    });

    return {
      /** The feature read-outs. */
      describe: () => ({ meshes: meshes.length, panDegreesPerSecond: pan }),
      poses: {
        far: poseText([0, -60, 7], [0, 0, 7]),
        front: poseText([0, -16, 7], [0, 0, 7]),
        grille: poseText([5, -7, 10], [6, 0, 10])
      },
      /** Turns the camera about the vertical at the pan rate. */
      update: (seconds: number) => {
        const delta = Number.isNaN(lastSeconds) ? 0 : seconds - lastSeconds;

        lastSeconds = seconds;
        if (pan !== 0 && delta > 0)
          camera.rotateOnWorldAxis(UP, (pan * Math.PI * delta) / 180);
      }
    };
  },
  description:
    'thin dark wires, shallow bars, a lattice and alpha-tested grilles against the sky, with a camera pan lever (T-456: anti-aliasing and resolve)'
};
