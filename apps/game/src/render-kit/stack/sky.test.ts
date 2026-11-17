// T-200: the fog bans blend the colour as `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` (`sky.cc:733`) and leave the frame's
// alpha alone. The original's back buffer has no alpha (`CreatePixelFormat`, `bin:0x5c9f30`: `cAlphaBits = 0`), and
// three's `renderOutput` unpremultiplies, encodes and premultiplies the frame (r186 `RenderOutputNode.js` `setup`), so a
// ban that lowered the alpha darkened the haze band (`work/t-200/frames/`).
import { describe, expect, test } from 'bun:test';
import {
  CustomBlending,
  type Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  Raycaster,
  SrcAlphaFactor,
  Texture,
  Vector2,
  ZeroFactor
} from 'three/webgpu';

import { WORLD_1_SKY } from '../../renderer/world-environment.ts';
import { createSky } from './sky.ts';

/** A sky over blank face textures with world_1's parameters. */
const skyOf = (textureSize = 512) =>
  createSky({
    faces: [
      new Texture(),
      new Texture(),
      new Texture(),
      new Texture(),
      new Texture()
    ],
    fog: [0.82, 0.82, 0.82],
    params: {
      fogVolumes: WORLD_1_SKY.fogVolumes,
      visibleDistance:
        WORLD_1_SKY.visibleDistance * WORLD_1_SKY.visibleDistanceMod
    },
    textureSize
  });

describe('sky fog bans (T-200)', () => {
  test('blend the fog colour over the box and keep the frame alpha', () => {
    const sky = skyOf();
    const bans = sky.group.getObjectByName('sky:bans') as Mesh | undefined;
    const material = bans?.material;

    expect(material).toBeDefined();
    if (material === undefined || Array.isArray(material)) return;
    expect(material.blending).toBe(CustomBlending);
    expect(material.blendSrc).toBe(SrcAlphaFactor);
    expect(material.blendDst).toBe(OneMinusSrcAlphaFactor);
    // The alpha term: the destination's alpha, times one, plus nothing from the ban.
    expect(material.blendSrcAlpha).toBe(ZeroFactor);
    expect(material.blendDstAlpha).toBe(OneFactor);
    expect(material.depthTest).toBe(false);
    expect(material.depthWrite).toBe(false);
    sky.dispose();
  });
});

// T-211 wall-angle-20, calls 19691872-19691876 and 19691957-19691965: 800x600, a 90 degree
// horizontal FOV, forward (0.707108, 0.707106, 0), and face 1's 256 px texture coordinates.
test('wall-angle-20 projects pixel (600, 150) onto sky_iceland face 1', () => {
  const sky = skyOf(256);
  const camera = new PerspectiveCamera(73.73979529168804, 800 / 600, 0.1, 500);
  camera.position.set(124.1957778930664, 61.27787780761719, 271.929443359375);
  camera.lookAt(124.90288597345352, 61.27787780761719, 271.2223378419876);
  camera.updateMatrixWorld();
  sky.follow(camera.position);
  sky.group.updateMatrixWorld(true);
  const box = sky.group.getObjectByName('sky:box');
  expect(box).toBeDefined();
  if (box === undefined) return;
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2(0.5, 0.5), camera);
  const hit = ray.intersectObject(box)[0];
  expect(hit?.faceIndex).toBe(2);
  expect(hit?.uv?.x).toBeCloseTo(0.666016, 5);
  expect(hit?.uv?.y).toBeCloseTo(0.32483, 5);
  sky.dispose();
});
