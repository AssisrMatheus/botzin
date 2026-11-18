// The demo scene: ground (the dev-only terrain, or a flat plane), light, and one object that moves on a circle
// with a label above it. It is the stand-in for a match scene that snapshots will drive.
import {
  Color,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  SphereGeometry
} from 'three/webgpu';

import { createWorldLabels } from '../scenes/match/hud/world-labels.ts';

/** Cyan; `frame-probe.ts` finds the object by this colour (`OBJECT_RGB`). */
const OBJECT_COLOUR = 0x00ffff;
const SKY = 0x7aa7d6;
const GROUND = 0x5c7a4a;

/** World size of the flat fallback ground: four terrain blocks wide, so its edge stays out of view. */
const FLAT_GROUND_SIZE = 8192;

/** Clearance of the object above the highest ground point. */
const CLEARANCE = 60;

/** Builds the scene. `terrain` is the dev-only mesh with the height of its highest point, when present. */
export const createDemoScene = (terrain?: {
  readonly heightMax: number;
  readonly mesh: Mesh;
}) => {
  const scene = new Scene();
  const camera = new PerspectiveCamera(55, 16 / 9, 1, 20_000);
  const sun = new DirectionalLight(0xffffff, 2.5);
  const object = new Mesh(
    new SphereGeometry(24, 24, 16),
    new MeshBasicNodeMaterial({ color: OBJECT_COLOUR })
  );
  const labels = createWorldLabels();

  sun.position.set(300, 800, 400);
  camera.position.set(0, 900, 1100);
  camera.lookAt(0, 0, -200);
  scene.background = new Color(SKY);
  scene.add(new HemisphereLight(0xffffff, 0x556677, 2), sun, object);

  if (terrain === undefined) {
    const ground = new Mesh(
      new PlaneGeometry(FLAT_GROUND_SIZE, FLAT_GROUND_SIZE),
      new MeshStandardNodeMaterial({ color: GROUND })
    );

    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, 0, -200);
    scene.add(ground);
  } else {
    scene.add(terrain.mesh);
  }

  labels.add('object', 'Botzin', object);

  return {
    camera,
    labels,
    object,
    objectHeight: (terrain?.heightMax ?? 0) + CLEARANCE,
    scene
  };
};
