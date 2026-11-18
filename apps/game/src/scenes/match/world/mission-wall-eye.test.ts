// T-207: the mission wall measures from the control object's eye, not the render camera (`bin:0x4085f3`). The wall is a
// match scene object, so this check lives with the match's scene objects, not with the kit's wall view.
import { describe, expect, test } from 'bun:test';
import { type Mesh, PerspectiveCamera, Texture } from 'three/webgpu';

import { createMatchSceneObjects } from './match-scene-objects.ts';

/** iceland.mis:10 `Area = "-176 -408 320 320"`, `bottom 53`, `hardCeiling 300`. */
const ICELAND = {
  area: [-176, -408, 320, 320],
  bottom: 53,
  hardCeiling: 300,
  texture: 'base/data/textures/wire.png'
} as const;

// spec: docs/specs/game/scenes/match.md#the-scene
describe('wall distance from the control object eye (T-207)', () => {
  /** Scene objects with the wall, a camera near the x = 144 edge and an eye far from it (or the reverse). */
  const sides = (camera: [number, number], eye?: [number, number]) => {
    const objects = createMatchSceneObjects({
      wall: { map: new Texture(), mission: ICELAND }
    });
    const view = new PerspectiveCamera();

    // Torque (x, y) is scene (x, -y) on the ground axes.
    view.position.set(camera[0], 60, -camera[1]);
    objects.update(
      0,
      eye === undefined
        ? { camera: view, drawingWidth: 1024 }
        : {
            camera: view,
            drawingWidth: 1024,
            eye: { x: eye[0], z: -eye[1] }
          }
    );
    const wall = objects.group.getObjectByName('missionAreaWall') as
      Mesh | undefined;
    const fades = wall?.geometry.getAttribute('fade').array;
    const visible = [0, 1, 2, 3].map((side) => (fades?.[side * 4] ?? 0) > 0);

    objects.dispose();
    return visible;
  };

  test('the eye, not the camera, decides which sides show (bin:0x4085f3 reads the eye transform)', () => {
    // Camera 10 from the x-max edge (x = 144) but the eye 100 away: no side. The reverse: the eye near, the camera far.
    expect(sides([134, -250], [44, -250])).toEqual([
      false,
      false,
      false,
      false
    ]);
    expect(sides([44, -250], [134, -250])).toEqual([false, false, false, true]);
  });

  test('without an eye (a projectile or point camera) the camera is used', () => {
    expect(sides([134, -250])).toEqual([false, false, false, true]);
  });
});
