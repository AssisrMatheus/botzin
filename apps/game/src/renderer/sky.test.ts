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
  SrcAlphaFactor,
  Texture,
  ZeroFactor
} from 'three/webgpu';

import { createSky } from './sky.ts';
import { WORLD_1_SKY } from './world-environment.ts';

/** A sky over blank face textures with world_1's parameters. */
const skyOf = () =>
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
      fogVolumes: [WORLD_1_SKY.fogVolume],
      visibleDistance:
        WORLD_1_SKY.visibleDistance * WORLD_1_SKY.visibleDistanceMod
    },
    textureSize: 512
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
